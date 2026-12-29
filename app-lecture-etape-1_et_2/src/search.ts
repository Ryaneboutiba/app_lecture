import { get } from './http';
import { toIsbn13 } from './isbn';
import { coverByIsbn, findYear, parseBnf } from './lookup';
import type { TextLine } from './ocr';
import type { Book } from './types';

export type SearchResult =
  | { status: 'found'; books: Book[] }
  | { status: 'not-found' }
  | { status: 'offline' };

type Candidate = { book: Book; score: number };

const MAX_CHOICES = 5;
/** Au-delà, titre et auteur sont tous les deux lus sur la couverture : inutile de chercher plus. */
const SURE = 0.9;
/** En dessous, le livre n'a presque rien à voir avec la couverture. */
const PLAUSIBLE = 0.45;

/** Cherche les livres qui correspondent au texte lu sur une couverture, ou tapé à la main. */
export async function searchBooks(lines: TextLine[]): Promise<SearchResult> {
  const cover = usefulLines(lines);
  const seen = cover.flatMap((line) => words(line.text));
  if (seen.length === 0) return { status: 'not-found' };
  const biggest = groupBySize(cover)[0].flatMap((line) => words(line.text));

  let someoneAnswered = false;
  const candidates: Candidate[] = [];
  async function collect(search: Promise<Book[]>) {
    try {
      for (const book of await search) candidates.push({ book, score: score(book, seen, biggest) });
      someoneAnswered = true;
    } catch {
      // Source en panne ou quota dépassé : on continue avec les autres.
    }
  }
  const sure = () => candidates.some((c) => c.score >= SURE);

  for (const query of buildQueries(cover)) {
    await collect(searchOpenLibrary(query));
    if (sure()) break;
  }
  if (!sure()) {
    const text = seen.slice(0, 8).join(' ');
    await Promise.all([collect(searchBnf(text)), collect(searchGoogleBooks(text))]);
  }

  const books = best(candidates);
  if (books.length > 0) return { status: 'found', books };
  return { status: someoneAnswered ? 'not-found' : 'offline' };
}

// --- Du texte de la couverture aux requêtes ---

/** Phrases publicitaires : elles ne sont pas dans les catalogues et feraient échouer la recherche. */
const ADVERT =
  /best-?\s?sell|new york times|sunday times|million|\bcopies\b|exemplaires|\bwinner\b|\bprize\b|\baward|laur[ée]at|^prix\b|\bauthor of\b|\bauteur de\b|\bautrice de\b|now a major|motion picture|\bnetflix\b|www\.|\.com\b|[«»“”"].{25,}/i;
/** Mentions isolées qui ne font pas partie du titre. */
const LABEL =
  /^(an?\s+)?(novel|roman|thriller|poche|folio|pocket|points|babel|penguin( books| classics)?|gallimard|(le )?livre de poche|j'ai lu|[ée]ditions?.*|texte int[ée]gral)$/i;

function usefulLines(lines: TextLine[]): TextLine[] {
  const withWords = lines.filter((line) => words(line.text).length > 0);
  const kept = withWords.filter((l) => !ADVERT.test(l.text) && !LABEL.test(l.text.trim()));
  return (kept.length > 0 ? kept : withWords).sort((a, b) => b.height - a.height).slice(0, 8);
}

/** Rassemble les lignes écrites à peu près dans la même taille, de la plus grande à la plus petite. */
function groupBySize(sorted: TextLine[]): TextLine[][] {
  const groups: TextLine[][] = [];
  for (const line of sorted) {
    const group = groups.at(-1);
    if (group && line.height >= group[0].height * 0.8) group.push(line);
    else groups.push([line]);
  }
  return groups;
}

/**
 * Open Library exige que tous les mots correspondent. On essaie donc plusieurs mélanges des plus
 * gros textes (en général le titre et l'auteur), puis une recherche qui tolère les fautes de lecture.
 */
export function buildQueries(cover: TextLine[]): string[] {
  const groups = groupBySize(cover).map((g) => g.flatMap((line) => words(line.text)));
  const [a, b, c] = groups;
  const mixes = [b && [...a, ...b], c && [...a, ...c], c && [...a, ...b, ...c], a];
  const exact = mixes.filter((m) => m !== undefined).map((m) => [...new Set(m)].slice(0, 8).join(' '));
  const longest = [...new Set(groups.slice(0, 3).flat())]
    .filter((w) => w.length >= 4)
    .sort((x, y) => y.length - x.length)
    .slice(0, 3);
  const fuzzy = longest.length > 0 ? [`(${longest.map((w) => `${w}~`).join(' OR ')})`] : [];
  return [...new Set([...exact, ...fuzzy])];
}

/** « L'Étranger » -> ["l", "etranger"] : minuscules, sans accents ni ponctuation. */
function words(text: string): string[] {
  return (
    text
      .replace(/œ/gi, 'oe')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .match(/[a-z0-9]+/g) ?? []
  );
}

// --- Classement des livres trouvés ---

/** De 0 à 1 : le titre et l'auteur du livre sont-ils sur la couverture, et en gros ? */
export function score(book: Book, seen: string[], biggest: string[]): number {
  // Le sous-titre est rarement lisible, ou absent de la couverture.
  const full = words(book.title);
  const short = words(book.title.split(/\s*[:(\[]/)[0]);
  const title = short.length > 0 ? short : full;
  const surname = words(book.author.split(',')[0]).at(-1);
  const authorSeen = surname !== undefined && share([surname], seen) === 1;
  const explained = share(biggest, [...full, ...words(book.author)]);
  return 0.5 * share(title, seen) + 0.25 * (authorSeen ? 1 : 0) + 0.25 * explained;
}

/** Part des mots de `wanted` présents dans `available`, à une faute de lecture près. */
function share(wanted: string[], available: string[]): number {
  if (wanted.length === 0) return 0;
  return wanted.filter((w) => available.some((a) => sameWord(w, a))).length / wanted.length;
}

function sameWord(a: string, b: string): boolean {
  if (a === b) return true;
  const allowed = Math.min(a.length, b.length) >= 8 ? 2 : Math.min(a.length, b.length) >= 5 ? 1 : 0;
  return allowed > 0 && Math.abs(a.length - b.length) <= allowed && distance(a, b) <= allowed;
}

/** Distance de Levenshtein : nombre de lettres à changer pour passer d'un mot à l'autre. */
function distance(a: string, b: string): number {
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

function best(candidates: Candidate[]): Book[] {
  const sorted = candidates
    .filter((c) => c.score >= PLAUSIBLE)
    .sort((a, b) => b.score - a.score)
    .map((c) => c.book);
  return sorted
    .filter((book, i) => sorted.findIndex((other) => sameBook(other, book)) === i)
    .slice(0, MAX_CHOICES);
}

// --- Catalogues ---

type OpenLibraryDoc = {
  key: string;
  title: string;
  author_name?: string[];
  cover_i?: number;
  first_publish_year?: number;
  editions?: { docs?: { title?: string; cover_i?: number; isbn?: string[] }[] };
};

async function searchOpenLibrary(query: string): Promise<Book[]> {
  const fields =
    'key,title,author_name,cover_i,first_publish_year,editions,editions.title,editions.cover_i,editions.isbn';
  const data = JSON.parse(
    await get(
      `https://openlibrary.org/search.json?q=${encodeURIComponent(query)}&limit=10&fields=${fields}`,
    ),
  );
  return (data.docs ?? []).map((doc: OpenLibraryDoc): Book => {
    // L'édition qui colle le mieux à la recherche : pour « L'ombre du vent », la française.
    const edition = doc.editions?.docs?.[0];
    const coverId = edition?.cover_i ?? doc.cover_i;
    return {
      id: firstIsbn(edition?.isbn) ?? `ol-${doc.key.split('/').at(-1)}`,
      title: edition?.title ?? doc.title,
      author: (doc.author_name ?? []).slice(0, 2).join(', '),
      coverUrl: coverId ? `https://covers.openlibrary.org/b/id/${coverId}-M.jpg` : null,
      year: doc.first_publish_year ? String(doc.first_publish_year) : null,
    };
  });
}

async function searchBnf(text: string): Promise<Book[]> {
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
      return book ? [book] : [];
    });
}

async function searchGoogleBooks(text: string): Promise<Book[]> {
  const data = JSON.parse(
    await get(`https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(text)}&maxResults=10`),
  );
  return (data.items ?? []).flatMap((item: any): Book[] => {
    const info = item.volumeInfo;
    const ids = (info?.industryIdentifiers ?? []).map((i: { identifier: string }) => i.identifier);
    const isbn = firstIsbn(ids);
    if (!info?.title || !isbn) return [];
    return [
      {
        id: isbn,
        title: info.title,
        author: (info.authors ?? []).join(', '),
        coverUrl: info.imageLinks?.thumbnail?.replace('http://', 'https://') ?? coverByIsbn(isbn),
        year: findYear(info.publishedDate),
      },
    ];
  });
}

function firstIsbn(codes: string[] | undefined): string | null {
  for (const code of codes ?? []) {
    const isbn = toIsbn13(code);
    if (isbn) return isbn;
  }
  return null;
}
