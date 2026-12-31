import { similarOnAniList, popularLightNovels } from './similarAniList';
import { isLightNovel, popularByGenre, similarOnOpenLibrary } from './similarOpenLibrary';
import { sameBook } from './search';
import type { Book } from './types';

export type SimilarResult =
  /** `genre` : faute de livres proches, ce sont les plus populaires de ce genre. */
  | { status: 'found'; books: Book[]; genre: string | null }
  /** Aucun catalogue ne connaît le style de ce livre : on demande à l'utilisateur. */
  | { status: 'unknown' }
  | { status: 'offline' };

/** On en garde plus que les 10 affichés : certains sont peut-être déjà dans la bibliothèque. */
export const KEPT = 20;

export const GENRES = [
  { label: 'Light novel', subject: null },
  { label: 'Fantasy', subject: 'fantasy' },
  { label: 'Science-fiction', subject: 'science fiction' },
  { label: 'Policier, thriller', subject: 'thrillers' },
  { label: 'Horreur', subject: 'horror' },
  { label: 'Romance', subject: 'romance' },
  { label: 'Roman historique', subject: 'historical fiction' },
  { label: 'Développement personnel', subject: 'self-help' },
] as const;

export type Genre = (typeof GENRES)[number];

/**
 * Light novels et mangas : recommandations des lecteurs d'AniList.
 * Autres livres : ceux qui partagent le plus de sujets chez Open Library.
 */
export async function findSimilar(book: Book): Promise<SimilarResult> {
  let failed = false;
  async function ask<T>(question: Promise<T>, otherwise: T): Promise<T> {
    try {
      return await question;
    } catch {
      failed = true;
      return otherwise;
    }
  }
  const byReaders = await ask(similarOnAniList(book), []);
  if (byReaders.length >= ENOUGH) return found(byReaders);
  if (await ask(isLightNovel(book), false)) {
    if (byReaders.length > 0) return found(byReaders);
    // Erreur passagère d'AniList : mieux vaut réessayer que d'enregistrer une liste générale.
    return failed ? { status: 'offline' } : findByGenre(GENRES[0], book);
  }
  const bySubject = await ask(similarOnOpenLibrary(book), []);
  // Peu de recommandations : souvent l'adaptation en manga d'un roman (« Orgueil et préjugés »).
  const books = bySubject.length >= ENOUGH ? bySubject : [...byReaders, ...bySubject];
  if (books.length > 0) return found(books);
  return { status: failed ? 'offline' : 'unknown' };
}

const ENOUGH = 5;

function found(books: Book[], genre: string | null = null): SimilarResult {
  return { status: 'found', books: books.slice(0, KEPT), genre };
}

export async function findByGenre(genre: Genre, book: Book): Promise<SimilarResult> {
  try {
    const books = genre.subject ? await popularByGenre(genre.subject, book) : await popularLightNovels();
    const others = books.filter((b) => !sameBook(b, book));
    return others.length > 0 ? found(others, genre.label) : { status: 'unknown' };
  } catch {
    return { status: 'offline' };
  }
}
