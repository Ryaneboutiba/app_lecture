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
}
