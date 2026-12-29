import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import type { Book } from '../types';
import { Button, Cover, colors } from '../ui';

type Props = {
  books: Book[];
  onScan: () => void;
  onOpen: (book: Book) => void;
};

export function LibraryScreen({ books, onScan, onOpen }: Props) {
  return (
    <View style={styles.screen}>
      <Text style={styles.heading}>Ma bibliothèque</Text>
      <FlatList
        style={styles.list}
        data={books}
        keyExtractor={(book) => book.id}
        ListEmptyComponent={
          <Text style={styles.empty}>
            Aucun livre pour l'instant.{'\n'}Scanne le code-barres au dos d'un livre pour l'ajouter.
          </Text>
        }
        renderItem={({ item }) => (
          <Pressable style={styles.row} onPress={() => onOpen(item)} accessibilityRole="button">
            <Cover book={item} width={48} />
            <View style={styles.rowText}>
              <Text style={styles.title} numberOfLines={2}>
                {item.title}
              </Text>
              {item.author !== '' && (
                <Text style={styles.author} numberOfLines={1}>
                  {item.author}
                </Text>
              )}
            </View>
          </Pressable>
        )}
      />
      <View style={styles.footer}>
        <Button label="Scanner un livre" onPress={onScan} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  heading: { fontSize: 26, fontWeight: '700', color: colors.text, padding: 20, paddingBottom: 12 },
  list: { flex: 1 },
  empty: { color: colors.muted, fontSize: 16, lineHeight: 24, textAlign: 'center', padding: 40 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    marginHorizontal: 20,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  rowText: { flex: 1, gap: 2 },
  title: { fontSize: 16, fontWeight: '600', color: colors.text },
  author: { fontSize: 14, color: colors.muted },
  footer: { padding: 20 },
});
