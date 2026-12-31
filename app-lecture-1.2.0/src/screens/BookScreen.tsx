import { Alert, ScrollView, StyleSheet, Text } from 'react-native';
import type { Book } from '../types';
import { SimilarBooks } from '../SimilarBooks';
import { Button, Cover, colors } from '../ui';

type Props = {
  book: Book;
  library: Book[];
  onRemove: (book: Book) => void;
  onBack: () => void;
};

export function BookScreen({ book, library, onRemove, onBack }: Props) {
  function confirmRemove() {
    Alert.alert('Retirer ce livre ?', book.title, [
      { text: 'Annuler', style: 'cancel' },
      { text: 'Retirer', style: 'destructive', onPress: () => onRemove(book) },
    ]);
  }

  return (
    <ScrollView contentContainerStyle={styles.content}>
      <Cover book={book} width={150} />
      <Text style={styles.title}>{book.title}</Text>
      {book.author !== '' && <Text style={styles.detail}>{book.author}</Text>}
      {book.year && <Text style={styles.detail}>{book.year}</Text>}
      <Button label="Retour à la bibliothèque" onPress={onBack} />
      <Button label="Retirer de la bibliothèque" kind="danger" onPress={confirmRemove} />
      <SimilarBooks book={book} library={library} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { alignItems: 'center', padding: 24, gap: 12 },
  title: { fontSize: 22, fontWeight: '700', color: colors.text, textAlign: 'center' },
  detail: { fontSize: 16, color: colors.muted, textAlign: 'center' },
});
