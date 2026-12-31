import { get } from './http';
import { toIsbn13 } from './isbn';
import { coverByIsbn, findYear, parseBnf } from './lookup';
import type { TextLine } from './ocr';
import type { Book } from './types';

/** Livre proposé. Le sous-titre aide à choisir le bon volume, il n'est pas enregistré. */
export type Choice = {
  book: Book;
  subtitle: string | null;
  /** Œuvre chez Open Library : la même peut revenir sous plusieurs titres (éditions, traductions). */
  work?: string;
};

export type SearchResult =
  | { status: 'found'; choices: Choice[] }
  | { status: 'not-found' }
  | { status: 'offline' };

const MAX_CHOICES = 5;
const MAX_QUERIES = 11;
/** Passé ce délai, on montre ce qu'on a trouvé au lieu de chercher encore. */
const PATIENCE_MS = 9000;
const PARALLEL = 4;
/** En dessous, le livre n'a presque rien à voir avec la couverture : mieux vaut ne pas le proposer. */
const PLAUSIBLE = 0.47;

/** Cherche les livres qui correspondent au texte lu sur une couverture, ou tapé à la main. */
export async function searchBooks(lines: TextLine[]): Promise<SearchResult> {
  const cover = readCover(lines);
  if (cover.length === 0) return { status: 'not-found' };

  let someoneAnswered = false;
  const candidates: ({ choice: Choice } & Rating)[] = [];
  let stop = () => {};
  const enough = new Promise<void>((resolve) => (stop = resolve));
  let done = false;
  let late = false;
  function check() {
    if (candidates.some((c) => c.sure || (late && c.plausible))) {
      done = true;
      stop();
    }
  }
  async function collect(search: Promise<Choice[]>) {
    try {
      for (const choice of await search) candidates.push({ choice, ...rate(choice, cover) });
      someoneAnswered = true;
      check();
    } catch {
      // Source en panne ou quota dépassé : on continue avec les autres.
    }
  }

  const queries = buildQueries(cover);
  const searches = queries.map((q) => () => collect(searchOpenLibrary(q)));
  // Si les premières recherches ne suffisent pas, on demande aussi aux autres catalogues.
  searches.splice(
    3,
    0,
    () => collect(searchBnf(queries[0])),
    () => collect(searchGoogleBooks(queries[0])),
  );
  async function worker() {
    while (!done && searches.length > 0) await searches.shift()!();
  }
  const timer = setTimeout(() => {
    late = true;
    check();
  }, PATIENCE_MS);
  // Dès qu'un livre correspond à coup sûr, on n'attend pas les réponses en retard.
  await Promise.race([enough, Promise.all(Array.from({ length: PARALLEL }, worker))]);
  clearTimeout(timer);

  const choices = best(candidates.filter((c) => c.plausible));
  if (choices.length > 0) return { status: 'found', choices };
  return { status: someoneAnswered ? 'not-found' : 'offline' };
}

// --- Du texte de la couverture aux requêtes ---

/** Phrases publicitaires : elles ne sont pas dans les catalogues et feraient échouer la recherche. */
const ADVERT =
  /best-?\s?sell|new york times|sunday times|million|\bcopies\b|exemplaires|\bwinner\b|\bprize\b|\baward|laur[ée]at|^prix\b|\bauthor of\b|\bauteur de\b|\bautrice de\b|now a major|motion picture|original series|\bnetflix\b|\bhbo\b|anniversary|foreword|introduction by|pr[ée]face d|www\.|\.com\b|[«»“”"].{25,}/i;
/** Mentions isolées qui ne font pas partie du titre. */
const LABEL =
  /^(an?\s+)?(novel|roman|thriller|manga|poche|folio( sf| junior)?|pocket|points|babel|penguin( books| classics)?|yen( on| press)?|on|gallimard( jeunesse)?|bloomsbury|scholastic|carlsen|puffin|bragelonne|(le )?livre de poche|j'ai lu|[ée]ditions?.*|texte int[ée]gral)$/i;
/** Mots trop courants pour reconnaître un livre. */
const COMMON = new Set(
  ('a an and at by for from in is it its of on or that the this to with vol volume part book tome ' +
    'au aux avec ce d dans de des du en et l la le les livre par partie pour qu que qui s sur t un une').split(' '),
);

/** Mot lu, avec la taille de son texte (1 = le plus gros de la couverture). */
type Seen = { word: string; size: number };
/** Lignes écrites ensemble : souvent le titre, l'auteur ou le sous-titre en entier. */
type Group = Seen[];

function readCover(lines: TextLine[]): Group[] {
  const withWords = lines.filter((line) => words(line.text).length > 0);
  const kept = withWords.filter((l) => !ADVERT.test(l.text) && !LABEL.test(l.text.trim()));
  const useful = (kept.length > 0 ? kept : withWords).sort((a, b) => b.height - a.height).slice(0, 12);
  const biggest = useful[0]?.height || 1;

  const groups = new Map<number, Group>();
  useful.forEach((line, i) => {
    const key = line.block ?? -1 - i;
    const seen = words(line.text).map((word) => ({ word, size: line.height / biggest }));
    groups.set(key, [...(groups.get(key) ?? []), ...seen]);
  });
  return [...groups.values()];
}

/**
 * Open Library exige que tous les mots d'une requête correspondent : un seul mot mal lu et elle ne
 * trouve rien. On cherche donc le titre et l'auteur ensemble, puis chaque groupe de texte à part
 * (l'auteur suffit souvent quand le titre est illisible), puis en tolérant les fautes de lecture.
 */
export function buildQueries(cover: Group[]): string[] {
  const groups = cover.map(keywords).filter((g) => g.length > 0);
  if (groups.length === 0) return [cover.flat().map((s) => s.word).slice(0, 8).join(' ')];
  const query = (list: string[]) => [...new Set(list)].slice(0, 8).join(' ');
  const letters = (g: string[]) => g.join('').length;

  const [first, ...others] = groups;
  // Un mot seul (« clown ») ramène des centaines de livres sans rapport.
  const alone = groups.filter((g) => g.length > 1).sort((a, b) => letters(b) - letters(a));
  // Un mot important, avec au moins un des autres, et une ou deux lettres fausses tolérées.
  const top = cover
    .flat()
    .filter((s) => s.word.length >= 4 && !COMMON.has(s.word) && !isNumber(s.word))
    .sort((a, b) => value(b) - value(a))
    .map((s) => s.word)
    .filter((w, i, all) => all.indexOf(w) === i)
    .slice(0, 6);
  const tolerant = top.length < 2 ? [] : top.slice(0, 4).map((word) => {
    const others = top.filter((w) => w !== word).map((w) => `${w}~`);
    return `(${word}~ AND (${others.join(' OR ')}))`;
  });
  // Série : sans le numéro, le bon volume peut être noyé parmi cent autres.
  const volume = cover.flat().find((s) => isVolume(s.word))?.word;
  const queries = [
    query(groups.slice(0, 2).flat()),
    volume ? `${query(first)} ${volume}` : '',
    ...alone.slice(0, 1).map(query),
    ...tolerant.slice(0, 2),
    ...alone.slice(1, 2).map(query),
    ...tolerant.slice(2),
    ...others.slice(1, 3).map((g) => query([...first, ...g])),
    query(groups.flat()),
    query(first),
    top.length > 1 ? `(${top.slice(0, 3).map((w) => `${w}~`).join(' OR ')})` : '',
  ];
  return [...new Set(queries.filter((q) => q !== ''))].slice(0, MAX_QUERIES);
}

function keywords(group: Group): string[] {
  const useful = group.map((s) => s.word).filter((w) => !COMMON.has(w) && !isNumber(w));
  // Les mots de une ou deux lettres sont le plus souvent des erreurs de lecture.
  const long = useful.filter((w) => w.length > 2);
  return long.length > 0 ? long : useful.filter((w) => w.length > 1);
}

const ROMAN = ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x'];

/** « L'Étranger » -> ["l", "etranger"], « Part II » -> ["part", "2"]. */
export function words(text: string): string[] {
  return (
    text
      .replace(/œ/gi, 'oe')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(
        /\b(part|partie|vol|volume|book|tome|livre)\b\.?\s*([ivx]+)\b/g,
        (all, label, roman) => (ROMAN.includes(roman) ? `${label} ${ROMAN.indexOf(roman) + 1}` : all),
      )
      .match(/[a-z0-9]+/g) ?? []
  ).map((w) => {
    if (/^\d+$/.test(w)) return String(Number(w));
    // « MISTB0RN » : un zéro au milieu des lettres est un O mal lu.
    return /^[a-z0]{4,}$/.test(w) ? w.replace(/0/g, 'o') : w;
  });
}

function isNumber(word: string): boolean {
  return /^\d+$/.test(word);
}

/** « 1984 » est un titre ou une date, pas un numéro de volume. */
function isVolume(word: string): boolean {
  return isNumber(word) && word.length <= 3;
}

// --- Classement des livres trouvés ---

type Rating = { score: number; plausible: boolean; sure: boolean };

/** Note de 0 à 1 : le livre est-il sur la couverture, et explique-t-il ce qu'on y lit ? */
export function rate(choice: Choice, cover: Group[]): Rating {
  const seen = cover.flat();
  const seenWords = seen.map((s) => s.word);
  const authors = words(choice.book.author);
  const surname = words(choice.book.author.split(',')[0]).at(-1);
  // « The Book of Frank Herbert » : lire le nom de l'auteur ne veut pas dire qu'on a lu le titre.
  const withoutAuthor = (list: string[]) => list.filter((w) => !authors.includes(w));
  const title = words(choice.book.title);
  // Un sous-titre écrit dans le titre est rarement lisible, ou absent de la couverture.
  const shortTitle = words(choice.book.title.split(/\s*[:(\[]/)[0]);
  const subtitle = words(choice.subtitle ?? '');

  const fullSeen = shareTogether(withoutAuthor(title), cover);
  const shortSeen = shareTogether(withoutAuthor(shortTitle), cover);
  const titleSeen = Math.max(fullSeen, 0.75 * shortSeen + 0.25 * fullSeen);
  // Titre illisible mais sous-titre lu : ça compte aussi, un peu moins.
  const nameSeen = Math.max(titleSeen, 0.6 * shareTogether(withoutAuthor(subtitle), cover));
  const authorSeen = surname !== undefined && seenWords.some((w) => sameWord(surname, w));
  // Auteur inconnu du catalogue : ni pour, ni contre.
  const authorScore = authorSeen ? 1 : surname === undefined ? 0.5 : 0;
  const all = [...title, ...subtitle, ...authors];
  let total = 0;
  let explained = 0;
  for (const s of seen) {
    total += value(s);
    if (all.some((w) => sameWord(w, s.word))) explained += value(s);
  }
  const covered = total > 0 ? explained / total : 0;

  // Séries : le bon volume d'abord.
  const volumes = [...title, ...subtitle].filter(isVolume);
  const seenVolumes = seenWords.filter(isVolume);
  const comparable = volumes.length > 0 && seenVolumes.length > 0;
  const wrongVolume = comparable && !volumes.every((v) => seenVolumes.includes(v));
  const volumeBonus = !comparable ? 0 : wrongVolume ? -0.3 : 0.1;

  const fullName = `${choice.book.title} ${choice.subtitle ?? ''}`;
  const derived =
    PARTIAL.test(fullName) ||
    (fullName.match(DERIVED) ?? []).some((label) => share(words(label), seenWords) === 0);
  const unseen = 1 - share(withoutAuthor([...title, ...subtitle]), seenWords);

  const score =
    0.35 * nameSeen +
    0.25 * authorScore +
    0.4 * covered +
    volumeBonus -
    0.1 * unseen -
    (derived ? 0.15 : 0);
  return {
    score,
    // L'auteur seul ne suffit pas : on proposerait ses autres livres.
    plausible: score >= PLAUSIBLE && nameSeen >= 0.5,
    sure:
      shortSeen >= 0.9 &&
      (authorSeen || (comparable && authorScore > 0)) &&
      covered >= 0.75 &&
      !wrongVolume &&
      !derived,
  };
}

/** Coffrets, résumés et guides : à éviter, sauf si la couverture le dit aussi. */
export const DERIVED =
  /\b(box(ed)?|sets?|coffret|int[ée]grale|collection|complete|trilogy|saga|series|summary|r[ée]sum[ée]|guide|notes|companion|workbook|interpretation\w*|graphic|coloring)(?!\w)/gi;

/** « Books 1-3 », « 2/3 » : plusieurs livres, ou un morceau. */
const PARTIAL = /\b(books?|vols?|tomes?)\.? \d+ ?- ?\d+|\b\d\/\d\b/i;

/** Un mot long et rare en dit plus qu'un petit mot courant. */
function weight(word: string): number {
  if (COMMON.has(word)) return 0.05;
  return isNumber(word) ? 0.1 : Math.min(word.length, 8) / 8;
}

/** Importance d'un mot lu : les gros textes comptent plus. */
function value(seen: Seen): number {
  return weight(seen.word) * Math.sqrt(seen.size);
}

/** Part des mots de `wanted` présents dans `available`, à une faute de lecture près. */
function share(wanted: string[], available: string[]): number {
  let total = 0;
  let found = 0;
  for (const word of wanted) {
    total += weight(word);
    if (available.some((a) => sameWord(word, a))) found += weight(word);
  }
  return total > 0 ? found / total : 0;
}

/** Un titre lu d'un bloc vaut mieux que ses mots éparpillés sur la couverture. */
function shareTogether(wanted: string[], cover: Group[]): number {
  const together = cover.map((group) => share(wanted, group.map((s) => s.word)));
  return Math.max(...together, 0.9 * share(wanted, cover.flat().map((s) => s.word)));
}

function sameWord(a: string, b: string): boolean {
  if (a === b) return true;
  if (isNumber(a) || isNumber(b)) return false;
  const allowed = Math.min(a.length, b.length) >= 8 ? 2 : Math.min(a.length, b.length) >= 4 ? 1 : 0;
  return allowed > 0 && Math.abs(a.length - b.length) <= allowed && distance(a, b) <= allowed;
}

/** Distance de Levenshtein : nombre de lettres à changer pour passer d'un mot à l'autre. */
export function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return row[b.length];
}

/** Même titre et même auteur, sans tenir compte de l'édition. */
export function sameBook(a: Book, b: Book): boolean {
  return a.id === b.id || bookKey(a) === bookKey(b);
}

function bookKey(book: Book): string {
  return `${words(book.title).join(' ')}|${words(book.author.split(',')[0]).at(-1) ?? ''}`;
}

function best(candidates: { choice: Choice; score: number }[]): Choice[] {
  const sorted = candidates.sort((a, b) => b.score - a.score).map((c) => c.choice);
  return sorted
    .filter((c, i) => sorted.findIndex((o) => sameBook(o.book, c.book) || (o.work && o.work === c.work)) === i)
    .slice(0, MAX_CHOICES);
}

// --- Catalogues ---

export type OpenLibraryDoc = {
  key: string;
  title: string;
  author_name?: string[];
  author_alternative_name?: string[];
  cover_i?: number;
  first_publish_year?: number;
  editions?: { docs?: { title?: string; subtitle?: string; cover_i?: number; isbn?: string[]; language?: string[] }[] };
};

async function searchOpenLibrary(query: string): Promise<Choice[]> {
  const fields =
    'key,title,author_name,author_alternative_name,cover_i,first_publish_year,editions,editions.title,editions.subtitle,editions.cover_i,editions.isbn';
  const data = JSON.parse(
    await get(
      `https://openlibrary.org/search.json?q=${encodeURIComponent(query)}&limit=20&fields=${fields}`,
    ),
  );
  return (data.docs ?? []).flatMap((doc: OpenLibraryDoc): Choice[] => {
    // L'édition qui colle le mieux à la recherche : pour « L'ombre du vent », la française.
    const edition = doc.editions?.docs?.[0];
    const coverId = edition?.cover_i ?? doc.cover_i;
    const work = doc.key.split('/').at(-1)!;
    const common = {
      author: authorOf(doc),
      year: doc.first_publish_year ? String(doc.first_publish_year) : null,
    };
    const byWork: Choice = {
      book: { ...common, id: `ol-${work}`, title: doc.title, coverUrl: coverById(doc.cover_i ?? coverId) },
      subtitle: null,
      work,
    };
    if (!edition?.title) return [byWork];
    const byEdition: Choice = {
      book: {
        ...common,
        id: firstIsbn(edition.isbn) ?? `ol-${work}`,
        title: edition.title,
        coverUrl: coverById(coverId),
      },
      subtitle: edition.subtitle ?? null,
      work,
    };
    // Le titre de l'œuvre sert quand l'édition trouvée est dans une autre langue.
    return words(edition.title).join() === words(doc.title).join() ? [byEdition] : [byEdition, byWork];
  });
}

export function coverById(id: number | undefined): string | null {
  return id ? `https://covers.openlibrary.org/b/id/${id}-M.jpg` : null;
}

/** Open Library range certains mangas sous le nom japonais : « 尾田栄一郎 » devient « Eiichiro Oda ». */
export function authorOf(doc: OpenLibraryDoc): string {
  const names = doc.author_name ?? [];
  const latin = names.filter((name) => words(name).length > 0);
  if (latin.length > 0) return latin.slice(0, 2).join(', ');
  const other = doc.author_alternative_name?.find((name) => words(name).length > 1 && !name.includes(','));
  return other ?? names.slice(0, 2).join(', ');
}

async function searchBnf(text: string): Promise<Choice[]> {
  const query = encodeURIComponent(`bib.anywhere all "${text}"`);
  const xml = await get(
    `https://catalogue.bnf.fr/api/SRU?version=1.2&operation=searchRetrieve&query=${query}&recordSchema=dublincore&maximumRecords=10`,
  );
  if (!xml.includes('searchRetrieveResponse')) throw new Error('Réponse BnF inattendue');
  return xml
    .split('<srw:record>')
    .slice(1)
    .filter((record) => record.includes('printed text'))
    .flatMap((record) => {
      const isbn = firstIsbn([...record.matchAll(/ISBN ([\dX-]+)/g)].map((m) => m[1]));
      const book = isbn && parseBnf(record, isbn);
      return book ? [{ book, subtitle: null }] : [];
    });
}

async function searchGoogleBooks(text: string): Promise<Choice[]> {
  const data = JSON.parse(
    await get(`https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(text)}&maxResults=10`),
  );
  return (data.items ?? []).flatMap((item: any): Choice[] => {
    const info = item.volumeInfo;
    const ids = (info?.industryIdentifiers ?? []).map((i: { identifier: string }) => i.identifier);
    const isbn = firstIsbn(ids);
    if (!info?.title || !isbn) return [];
    return [
      {
        book: {
          id: isbn,
          title: info.title,
          author: (info.authors ?? []).join(', '),
          coverUrl: info.imageLinks?.thumbnail?.replace('http://', 'https://') ?? coverByIsbn(isbn),
          year: findYear(info.publishedDate),
        },
        subtitle: info.subtitle ?? null,
      },
    ];
  });
}

export function firstIsbn(codes: string[] | undefined): string | null {
  for (const code of codes ?? []) {
    const isbn = toIsbn13(code);
    if (isbn) return isbn;
  }
  return null;
}
