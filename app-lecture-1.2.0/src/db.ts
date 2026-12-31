import type { SQLiteDatabase } from 'expo-sqlite';
import type { Book } from './types';

export async function initDb(db: SQLiteDatabase): Promise<void> {
  await db.execAsync(`
    CREATE TABLE IF NOT EXISTS books (
      id TEXT PRIMARY KEY NOT NULL,
      title TEXT NOT NULL,
      author TEXT NOT NULL,
      coverUrl TEXT,
      year TEXT,
      addedAt INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS similar (
      bookId TEXT PRIMARY KEY NOT NULL,
      genre TEXT,
      books TEXT NOT NULL
    );
  `);
}

export function listBooks(db: SQLiteDatabase): Promise<Book[]> {
  return db.getAllAsync<Book>(
    'SELECT id, title, author, coverUrl, year FROM books ORDER BY addedAt DESC, rowid DESC',
  );
}

export function getBook(db: SQLiteDatabase, id: string): Promise<Book | null> {
  return db.getFirstAsync<Book>(
    'SELECT id, title, author, coverUrl, year FROM books WHERE id = ?',
    id,
  );
}

export async function addBook(db: SQLiteDatabase, book: Book): Promise<void> {
  await db.runAsync(
    'INSERT OR IGNORE INTO books (id, title, author, coverUrl, year, addedAt) VALUES (?, ?, ?, ?, ?, ?)',
    book.id,
    book.title,
    book.author,
    book.coverUrl,
    book.year,
    Date.now(),
  );
}

export async function removeBook(db: SQLiteDatabase, id: string): Promise<void> {
  await db.runAsync('DELETE FROM books WHERE id = ?', id);
  await db.runAsync('DELETE FROM similar WHERE bookId = ?', id);
}

/** Suggestions déjà trouvées pour un livre : elles s'affichent sans refaire la recherche. */
export type SavedSimilar = { genre: string | null; books: Book[] };

export async function getSimilar(db: SQLiteDatabase, bookId: string): Promise<SavedSimilar | null> {
  const row = await db.getFirstAsync<{ genre: string | null; books: string }>(
    'SELECT genre, books FROM similar WHERE bookId = ?',
    bookId,
  );
  return row && { genre: row.genre, books: JSON.parse(row.books) };
}

export async function saveSimilar(db: SQLiteDatabase, bookId: string, similar: SavedSimilar): Promise<void> {
  // Le livre a pu être retiré pendant la recherche.
  await db.runAsync(
    'INSERT OR REPLACE INTO similar (bookId, genre, books) SELECT id, ?, ? FROM books WHERE id = ?',
    similar.genre,
    JSON.stringify(similar.books),
    bookId,
  );
}
