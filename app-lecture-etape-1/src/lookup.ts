import { isFrenchIsbn } from './isbn';
import type { Book } from './types';

export type LookupResult =
  | { status: 'found'; book: Book }
  | { status: 'not-found' }
  | { status: 'offline' };

type Source = (isbn: string) => Promise<Book | null>;

const TIMEOUT_MS = 8000;

/** Cherche un livre dans des catalogues gratuits et sans clé, l'un après l'autre. */
export async function lookupBook(isbn: string): Promise<LookupResult> {
  const sources: Source[] = isFrenchIsbn(isbn)
    ? [fromBnf, fromOpenLibrary, fromGoogleBooks]
    : [fromOpenLibrary, fromGoogleBooks, fromBnf];

  let someoneAnswered = false;
  for (const source of sources) {
    try {
      const book = await source(isbn);
      if (book) return { status: 'found', book };
      someoneAnswered = true;
    } catch {
      // Source en panne ou quota dépassé : on essaie la suivante.
    }
  }
  return { status: someoneAnswered ? 'not-found' : 'offline' };
}

async function get(url: string): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

/** Couverture par ISBN. `default=false` renvoie une erreur 404 s'il n'y en a pas. */
function coverByIsbn(isbn: string): string {
  return `https://covers.openlibrary.org/b/isbn/${isbn}-M.jpg?default=false`;
}

function findYear(text: string | undefined): string | null {
  return text?.match(/\b(1[5-9]|20)\d{2}\b/)?.[0] ?? null;
}

// --- Open Library ---

async function fromOpenLibrary(isbn: string): Promise<Book | null> {
  const key = `ISBN:${isbn}`;
  const data = JSON.parse(
    await get(`https://openlibrary.org/api/books?bibkeys=${key}&jscmd=data&format=json`),
  );
  const item = data[key];
  if (!item?.title) return null;
  return {
    id: isbn,
    title: item.title,
    author: (item.authors ?? []).map((a: { name: string }) => a.name).join(', '),
    coverUrl: item.cover?.medium ?? null,
    year: findYear(item.publish_date),
  };
}

// --- Google Books (sans clé : quota partagé, donc souvent indisponible) ---

async function fromGoogleBooks(isbn: string): Promise<Book | null> {
  const data = JSON.parse(await get(`https://www.googleapis.com/books/v1/volumes?q=isbn:${isbn}`));
  const info = data.items?.[0]?.volumeInfo;
  if (!info?.title) return null;
  return {
    id: isbn,
    title: info.title,
    author: (info.authors ?? []).join(', '),
    coverUrl: info.imageLinks?.thumbnail?.replace('http://', 'https://') ?? coverByIsbn(isbn),
    year: findYear(info.publishedDate),
  };
}

// --- Bibliothèque nationale de France ---

async function fromBnf(isbn: string): Promise<Book | null> {
  const query = encodeURIComponent(`bib.isbn adj "${isbn}"`);
  const xml = await get(
    `https://catalogue.bnf.fr/api/SRU?version=1.2&operation=searchRetrieve&query=${query}&recordSchema=dublincore&maximumRecords=1`,
  );
  if (!xml.includes('searchRetrieveResponse')) throw new Error('Réponse BnF inattendue');
  return parseBnf(xml, isbn);
}

export function parseBnf(xml: string, isbn: string): Book | null {
  const rawTitle = dcField(xml, 'title');
  if (!rawTitle) return null;
  const creator = dcField(xml, 'creator');
  return {
    id: isbn,
    // « Le petit prince / Antoine de Saint-Exupéry » : l'auteur est répété après le « / ».
    title: rawTitle.split(' / ')[0].trim(),
    author: creator ? cleanBnfAuthor(creator) : '',
    coverUrl: coverByIsbn(isbn),
    year: findYear(dcField(xml, 'date')),
  };
}

function dcField(xml: string, name: string): string | undefined {
  const match = xml.match(new RegExp(`<dc:${name}[^>]*>([\\s\\S]*?)</dc:${name}>`));
  return match ? decodeXml(match[1]).trim() : undefined;
}

/** « Saint-Exupéry, Antoine de (1900-1944). Auteur du texte » -> « Antoine de Saint-Exupéry » */
function cleanBnfAuthor(raw: string): string {
  const name = raw.replace(/\s*\(.*$/, '').replace(/\.\s.*$/, (m) => (/\.\s(Auteur|Traducteur|Illustrateur|Éditeur)/.test(m) ? '' : m));
  const [last, first] = name.split(/,\s*/);
  return first ? `${first} ${last}`.trim() : last.trim();
}

function decodeXml(text: string): string {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}
