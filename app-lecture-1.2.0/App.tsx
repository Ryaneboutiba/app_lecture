import { SQLiteProvider, useSQLiteContext } from 'expo-sqlite';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useState } from 'react';
import { BackHandler, StyleSheet } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { addBook, getBook, initDb, listBooks, removeBook } from './src/db';
import { AddScreen } from './src/screens/AddScreen';
import { BookScreen } from './src/screens/BookScreen';
import { LibraryScreen } from './src/screens/LibraryScreen';
import type { Book } from './src/types';
import { colors } from './src/ui';

type Screen = { name: 'library' } | { name: 'add' } | { name: 'book'; book: Book };

export default function App() {
  return (
    <SafeAreaProvider>
      <SafeAreaView style={styles.app}>
        <StatusBar style="dark" />
        <SQLiteProvider databaseName="bibliotheque.db" onInit={initDb}>
          <Main />
        </SQLiteProvider>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

function Main() {
  const db = useSQLiteContext();
  const [screen, setScreen] = useState<Screen>({ name: 'library' });
  const [books, setBooks] = useState<Book[] | null>(null);

  const refresh = useCallback(async () => setBooks(await listBooks(db)), [db]);
  const goHome = useCallback(() => setScreen({ name: 'library' }), []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // Bouton « retour » d'Android : revient à la bibliothèque au lieu de quitter l'app.
  useEffect(() => {
    if (screen.name === 'library') return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      goHome();
      return true;
    });
    return () => subscription.remove();
  }, [screen.name, goHome]);

  async function add(book: Book) {
    await addBook(db, book);
    await refresh();
  }

  async function remove(book: Book) {
    await removeBook(db, book.id);
    await refresh();
  }

  if (screen.name === 'add') {
    return (
      <AddScreen
        library={books ?? []}
        findBook={(id) => getBook(db, id)}
        onAdd={add}
        onUndo={remove}
        onClose={goHome}
      />
    );
  }
  if (screen.name === 'book') {
    return (
      <BookScreen
        book={screen.book}
        library={books ?? []}
        onBack={goHome}
        onRemove={async (book) => {
          await remove(book);
          goHome();
        }}
      />
    );
  }
  if (!books) return null;
  return (
    <LibraryScreen
      books={books}
      onScan={() => setScreen({ name: 'add' })}
      onOpen={(book) => setScreen({ name: 'book', book })}
    />
  );
}

const styles = StyleSheet.create({
  app: { flex: 1, backgroundColor: colors.background },
});
