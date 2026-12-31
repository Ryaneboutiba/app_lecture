import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { getSimilar, saveSimilar } from './db';
import { sameBook, words } from './search';
import { seriesTitle } from './series';
import { findByGenre, findSimilar, GENRES, type SimilarResult } from './similar';
import type { Book } from './types';
import { Button, Cover, colors } from './ui';

type State = SimilarResult | { status: 'loading' } | { status: 'choosing' };

const FIRST = 5;
const MAX = 10;

/** Livres du même style : 5 d'abord, 5 de plus si on les demande. */
export function SimilarBooks({ book, library }: { book: Book; library: Book[] }) {
  const db = useSQLiteContext();
  const [state, setState] = useState<State>({ status: 'loading' });
  const [count, setCount] = useState(FIRST);
  // Une réponse en retard ne doit pas remplacer une recherche plus récente.
  const latest = useRef(0);

  async function load(search: () => Promise<SimilarResult>) {
    const request = ++latest.current;
    setState({ status: 'loading' });
    setCount(FIRST);
    const result = await search();
    if (result.status === 'found') await saveSimilar(db, book.id, { genre: result.genre, books: result.books });
    if (request === latest.current) setState(result);
  }

  async function savedOrSearch(): Promise<SimilarResult> {
    const saved = await getSimilar(db, book.id);
    return saved ? { status: 'found', ...saved } : findSimilar(book);
  }

  useEffect(() => {
    load(savedOrSearch);
    return () => {
      latest.current++;
    };
  }, [book.id]);

  switch (state.status) {
    case 'loading':
      return (
        <View style={styles.section}>
          <Text style={styles.heading}>Du même style</Text>
          <ActivityIndicator color={colors.accent} />
          <Text style={styles.text}>Recherche de livres proches…</Text>
        </View>
      );
    case 'offline':
      return (
        <View style={styles.section}>
          <Text style={styles.heading}>Du même style</Text>
          <Text style={styles.text}>La recherche n'a pas abouti. Vérifie ta connexion, puis réessaie.</Text>
          <Button label="Réessayer" kind="secondary" onPress={() => load(savedOrSearch)} />
        </View>
      );
    case 'unknown':
    case 'choosing':
      return (
        <View style={styles.section}>
          <Text style={styles.heading}>Quel est son style ?</Text>
          {state.status === 'unknown' && (
            <Text style={styles.text}>Les catalogues ne le disent pas pour ce livre.</Text>
          )}
          <View style={styles.genres}>
            {GENRES.map((genre) => (
              <Button
                key={genre.label}
                label={genre.label}
                kind="secondary"
                onPress={() => load(() => findByGenre(genre, book))}
              />
            ))}
          </View>
        </View>
      );
    case 'found': {
      const books = state.books.filter((b) => !library.some((owned) => isOwned(owned, b))).slice(0, MAX);
      return (
        <View style={styles.section}>
          <Text style={styles.heading}>{state.genre ? `Populaires : ${state.genre}` : 'Du même style'}</Text>
          {books.length === 0 && <Text style={styles.text}>Tu as déjà tous les livres trouvés.</Text>}
          {books.slice(0, count).map((b) => (
            <View key={b.id} style={styles.row}>
              <Cover book={b} width={48} />
              <View style={styles.rowText}>
                <Text style={styles.title} numberOfLines={2}>
                  {b.title}
                </Text>
                {b.author !== '' && (
                  <Text style={styles.author} numberOfLines={1}>
                    {b.author}
                  </Text>
                )}
              </View>
            </View>
          ))}
          {books.length > count && (
            <Button label="En voir plus" kind="secondary" onPress={() => setCount(MAX)} />
          )}
          <Button label="Choisir un autre style" kind="secondary" onPress={() => setState({ status: 'choosing' })} />
        </View>
      );
    }
  }
}

/** Posséder un tome d'une série suffit pour ne plus la proposer. */
function isOwned(owned: Book, suggestion: Book): boolean {
  if (sameBook(owned, suggestion)) return true;
  const series = words(seriesTitle(owned.title)).join(' ');
  return suggestion.id.startsWith('al-') && series !== '' && series === words(suggestion.title).join(' ');
}

const styles = StyleSheet.create({
  section: { alignSelf: 'stretch', gap: 4, marginTop: 16, paddingTop: 20, borderTopWidth: 1, borderTopColor: colors.line },
  heading: { fontSize: 20, fontWeight: '700', color: colors.text, marginBottom: 6 },
  text: { fontSize: 15, lineHeight: 22, color: colors.muted },
  genres: { flexDirection: 'row', flexWrap: 'wrap' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 8 },
  rowText: { flex: 1, gap: 2 },
  title: { fontSize: 16, fontWeight: '600', color: colors.text },
  author: { fontSize: 14, color: colors.muted },
});
