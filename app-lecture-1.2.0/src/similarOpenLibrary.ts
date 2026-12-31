import { get } from './http';
import { isFrenchIsbn } from './isbn';
import { authorOf, coverById, DERIVED, firstIsbn, words, type OpenLibraryDoc } from './search';
import { seriesTitle } from './series';
import type { Book } from './types';

type Doc = OpenLibraryDoc & { subject?: string[]; readinglog_count?: number; publisher?: string[] };

const FIELDS =
  'key,title,author_name,author_alternative_name,subject,readinglog_count,cover_i,first_publish_year,editions,editions.title,editions.language,editions.cover_i,editions.isbn';
/** Au-delà, Open Library ralentit sans que les résultats s'améliorent. */
const MAX_SUBJECTS = 6;
const PARALLEL = 3;
/** Passé ce délai, on classe ce qu'on a trouvé au lieu d'attendre les réponses en retard. */
const PATIENCE_MS = 6000;
/** Un livre que presque personne ne suit est souvent un doublon ou une fiche mal remplie. */
const MIN_READERS = { fre: 1, eng: 10 };

function isFrench(book: Book): boolean {
  return /^\d{13}$/.test(book.id) && isFrenchIsbn(book.id);
}

async function search(q: string, limit: number, options = '', fields = FIELDS): Promise<{ total: number; docs: Doc[] }> {
  const data = JSON.parse(
    await get(`https://openlibrary.org/search.json?q=${encodeURIComponent(q)}&limit=${limit}&fields=${fields}${options}`),
  );
  return { total: data.numFound ?? 0, docs: data.docs ?? [] };
}

/** Les livres les plus suivis d'un sujet, dans la langue du livre de départ. */
function searchSubject(subject: string, french: boolean) {
  return search(
    `subject:"${subject.replace(/"/g, '')}" AND language:${french ? 'fre' : 'eng'}`,
    40,
    `&sort=readinglog&lang=${french ? 'fr' : 'en'}`,
  );
}

export async function similarOnOpenLibrary(book: Book): Promise<Book[]> {
  const subjects = await findSubjects(book);
  const wanted = [...subjects.keys()];
  // Un seul sujet (« romans ») ne dit rien du style.
  if (wanted.length < 2) return [];

  const french = isFrench(book);
  const totals = new Map<string, number>();
  const found = new Map<string, Doc>();
  const queue = chooseSubjects(wanted);
  let failures = 0;
  const asked = queue.length;
  async function worker() {
    while (queue.length > 0) {
      const subject = queue.shift()!;
      try {
        const { total, docs } = await searchSubject(subjects.get(subject)!, french);
        totals.set(subject, total);
        for (const doc of docs) found.set(doc.key, doc);
      } catch {
        failures++;
      }
    }
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      if (totals.size >= 2) resolve();
    }, PATIENCE_MS);
  });
  await Promise.race([late, Promise.all(Array.from({ length: PARALLEL }, worker))]);
  clearTimeout(timer);
  if (failures === asked) throw new Error('Open Library ne répond pas');
  const minimum = MIN_READERS[french ? 'fre' : 'eng'];
  const known = [...found.values()].filter((doc) => (doc.readinglog_count ?? 0) >= minimum);
  return rank(book, wanted, totals, known);
}

export async function popularByGenre(subject: string, book: Book): Promise<Book[]> {
  const { docs } = await searchSubject(subject, isFrench(book));
  return pick(book, docs);
}

/** Éditeurs de light novels et de romans web en anglais. */
const LIGHT_NOVEL_PUBLISHERS = /^(yen (on|press|audio)|ize press|j-novel|seven seas|airship|aethon|vault|webnovel|tentai|one peace books)/i;

/** Pour les romans web absents d'AniList (« Shadow Slave ») : l'éditeur trahit le style. */
export async function isLightNovel(book: Book): Promise<boolean> {
  if (/light novel/i.test(book.title)) return true;
  const title = words(seriesTitle(book.title)).join(' ');
  const author = words(book.author.split(',')[0]).join(' ');
  if (title === '' || author === '') return false;
  const { docs } = await search(`title:(${title}) AND author:(${author})`, 5, '', 'key,title,publisher');
  // Un classique a des dizaines d'éditeurs, dont parfois un éditeur de mangas.
  return docs.some(({ publisher = [] }) => publisher.length <= 8 && publisher.some((p) => LIGHT_NOVEL_PUBLISHERS.test(p)));
}

/** Les sujets du livre ; s'il n'en a pas, ceux des autres livres du même auteur. */
async function findSubjects(book: Book): Promise<Map<string, string>> {
  const work = book.id.match(/^ol-(OL\d+W)$/)?.[1];
  const surname = words(book.author.split(',')[0]).at(-1);
  const byId = work ? `key:"/works/${work}"` : /^\d{13}$/.test(book.id) ? `isbn:${book.id}` : null;
  const title = words(book.title.split(/\s*[:(\[]/)[0]);
  const byTitle = surname && title.length > 0 ? `title:(${title.join(' ')}) AND author:(${surname})` : null;
  const author = words(book.author.split(',')[0]).join(' ');
  const byAuthor = author.length > 3 ? `author:"${author}"` : null;

  let best = new Map<string, string>();
  let failed = 0;
  const steps = [byId, byTitle, byAuthor].filter((q) => q !== null);
  for (const q of steps) {
    try {
      const { docs } = await search(q, 5, q === byAuthor ? '&sort=readinglog' : '');
      const subjects = cleanSubjects(docs.flatMap((doc) => doc.subject ?? []));
      if (subjects.size > best.size) best = subjects;
    } catch {
      failed++;
    }
    if (best.size >= 4) return best;
  }
  if (best.size === 0 && failed > 0) throw new Error('Open Library ne répond pas');
  return best;
}

// --- Sujets ---

/** Étiquettes de catalogue qui ne disent rien du style. */
const NOISE =
  /^(fiction|general|literary|novel|novela|romans?|classics?|adventure|history|histoire|historia|english|french|drama|literature|families|family|england|life|specimens|facsimiles|long now.*|criticism.*|open.syllabus.*|.*(bestseller|award|staff pick|reading level|large type|reviewed|accessible|protected|in library|literature|translation|language|textbook|juvenile|children's|audience|fictional works|fictitious|imaginary|nouvelles|lectures|readers|laureate|amerikanisch|american fiction|english fiction|movie|film|media tie-in).*)$/;

/** « Fiction, fantasy, epic » -> « fantasy, epic » ; « Thieves -- Fiction » -> « thieves ». */
export function cleanSubjects(raw: string[]): Map<string, string> {
  const clean = new Map<string, string>();
  for (const subject of raw) {
    if (/^(?!genre:)[\w ]+:/.test(subject)) continue;
    const key = subject
      .toLowerCase()
      .replace(/^genre:/, '')
      .replace(/\s*(--|\/).*$/, '')
      .replace(/^(fiction|comics & graphic novels), /, '')
      .replace(/(, general|, fiction| fiction| in fiction|, etc\.?)$/, '')
      .replace('science-fiction', 'science fiction')
      .replace(/^science$/, 'science fiction')
      .trim();
    // Les autres alphabets et les mots accentués répètent des sujets déjà en anglais.
    if (!/^[a-z][a-z' ,&-]+$/.test(key) || NOISE.test(key) || clean.has(key)) continue;
    clean.set(key, subject.replace(/^genre:/, ''));
  }
  return clean;
}

const STYLES: [string, RegExp][] = [
  ['fantasy', /fantas|magic|wizard|dragon|mythical/],
  ['sf', /science fiction|sci-fi|space|astronaut|litrpg|extraterrestrial/],
  ['dystopia', /dystopi|totalitar|post-apocalyp|end of the world/],
  ['crime', /thriller|suspense|murder|detective|mystery|crime|police/],
  ['horror', /horror|ghost|vampire|occult/],
  ['romance', /romance|love stor|courtship/],
  ['historical', /historical/],
  ['comics', /comic|manga|graphic novel/],
  ['practical', /self-help|personal growth|self-actuali|business|success|habit/],
  ['ideas', /philosoph|psychology|civilization|economics|politic|essays|human beings/],
  ['true', /biograph|autobiograph|memoir/],
  ['young', /young adult|school/],
];

function stylesOf(subjects: string[]): Set<string> {
  return new Set(STYLES.filter(([, re]) => subjects.some((s) => re.test(s))).map(([name]) => name));
}

/** Moitié genres (« high fantasy »), moitié thèmes propres au livre (« thieves »). */
function chooseSubjects(subjects: string[]): string[] {
  const isStyle = (s: string) => STYLES.some(([, re]) => re.test(s));
  const styles = subjects.filter(isStyle);
  const themes = subjects.filter((s) => !isStyle(s));
  const count = Math.max(MAX_SUBJECTS / 2, MAX_SUBJECTS - themes.length);
  const chosen = styles.slice(0, count);
  return [...chosen, ...themes.slice(0, MAX_SUBJECTS - chosen.length)];
}

// --- Classement ---

export function rank(book: Book, wanted: string[], totals: Map<string, number>, docs: Doc[]): Book[] {
  const styles = stylesOf(wanted);
  // Un sujet rare rapproche plus deux livres qu'un sujet qui en compte 100 000.
  const weight = (s: string) => Math.log(3_000_000 / ((totals.get(s) ?? 50_000) + 50));
  const scored = docs.map((doc) => {
    const own = [...cleanSubjects(doc.subject ?? []).keys()];
    const shared = wanted.filter((s) => own.includes(s));
    const theirs = stylesOf(own);
    const common = [...styles].filter((s) => theirs.has(s)).length;
    const sameStyle = common === 0 ? 0 : common / Math.sqrt(styles.size * theirs.size);
    const readers = Math.log10(1 + (doc.readinglog_count ?? 0));
    const themes = shared.reduce((sum, s) => sum + weight(s), 0) / Math.sqrt(8 + own.length);
    return { doc, score: themes * (0.3 + sameStyle) * (0.3 + 0.5 * readers) };
  });
  return pick(book, scored.sort((a, b) => b.score - a.score).map((s) => s.doc));
}

/** Un livre par auteur, sans l'auteur de départ : on cherche des découvertes, pas la suite de la série. */
function pick(book: Book, docs: Doc[]): Book[] {
  const authors = new Set(book.author.split(',').map((a) => words(a).sort().join(' ')));
  const title = words(book.title.split(/\s*[:(\[]/)[0]).join(' ');
  const titles = new Set<string>();
  const books: Book[] = [];
  for (const doc of docs) {
    const candidate = toBook(doc, isFrench(book) ? 'fre' : 'eng');
    const name = words(candidate.title.split(/\s*[:(\[]/)[0]).join(' ');
    const names = (doc.author_name ?? []).concat(candidate.author).map((a) => words(a).sort().join(' '));
    if (candidate.author === '' || names.some((n) => n !== '' && authors.has(n))) continue;
    // Coffrets, guides de lecture, et livres qui parlent du livre de départ.
    if ((candidate.title.match(DERIVED) ?? []).length > 0) continue;
    if (title.length > 3 && ` ${words(candidate.title).join(' ')} `.includes(` ${title} `)) continue;
    if (titles.has(name)) continue;
    titles.add(name);
    names.forEach((n) => authors.add(n));
    books.push(candidate);
  }
  return books;
}

function toBook(doc: Doc, language: string): Book {
  const best = doc.editions?.docs?.[0];
  // Open Library renvoie parfois une édition dans une autre langue que celle demandée.
  const edition = best?.language && !best.language.includes(language) ? undefined : best;
  return {
    id: firstIsbn(edition?.isbn) ?? `ol-${doc.key.split('/').at(-1)}`,
    title: (edition?.title ?? doc.title).replace(/\s*\([^)]*(edition|édition)[^)]*\)/gi, '').trim(),
    author: authorOf(doc).split(', ')[0],
    coverUrl: coverById(edition?.cover_i ?? doc.cover_i),
    year: doc.first_publish_year ? String(doc.first_publish_year) : null,
  };
}
