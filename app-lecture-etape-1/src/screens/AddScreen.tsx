import { CameraView, useCameraPermissions } from 'expo-camera';
import { useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Linking,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { toIsbn13 } from '../isbn';
import { lookupBook } from '../lookup';
import type { Book } from '../types';
import { Button, Cover, colors } from '../ui';

type Step =
  | { name: 'scan' }
  | { name: 'isbn' }
  | { name: 'searching' }
  | { name: 'added'; book: Book; already: boolean }
  | { name: 'offline'; isbn: string }
  | { name: 'manual'; isbn: string | null };

type Props = {
  findBook: (id: string) => Promise<Book | null>;
  onAdd: (book: Book) => Promise<void>;
  onUndo: (book: Book) => Promise<void>;
  onClose: () => void;
};

export function AddScreen({ findBook, onAdd, onUndo, onClose }: Props) {
  const [step, setStep] = useState<Step>({ name: 'scan' });
  // La caméra envoie le même code plusieurs fois par seconde : on ne traite que le premier.
  const busy = useRef(false);

  async function search(isbn: string) {
    if (busy.current) return;
    busy.current = true;
    setStep({ name: 'searching' });
    try {
      const existing = await findBook(isbn);
      if (existing) {
        setStep({ name: 'added', book: existing, already: true });
        return;
      }
      const result = await lookupBook(isbn);
      if (result.status === 'found') {
        await add(result.book);
      } else if (result.status === 'offline') {
        setStep({ name: 'offline', isbn });
      } else {
        setStep({ name: 'manual', isbn });
      }
    } finally {
      busy.current = false;
    }
  }

  async function add(book: Book) {
    await onAdd(book);
    setStep({ name: 'added', book, already: false });
  }

  async function undo(book: Book) {
    await onUndo(book);
    setStep({ name: 'scan' });
  }

  switch (step.name) {
    case 'scan':
      return (
        <Scanner onIsbn={search} onType={() => setStep({ name: 'isbn' })} onClose={onClose} />
      );
    case 'isbn':
      return (
        <IsbnForm
          onIsbn={search}
          onNoIsbn={() => setStep({ name: 'manual', isbn: null })}
          onBack={() => setStep({ name: 'scan' })}
        />
      );
    case 'searching':
      return (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={colors.accent} />
          <Text style={styles.text}>Recherche du livre…</Text>
        </View>
      );
    case 'added':
      return (
        <ScrollView contentContainerStyle={styles.center}>
          <Text style={styles.text}>
            {step.already ? 'Déjà dans ta bibliothèque' : 'Ajouté à ta bibliothèque'}
          </Text>
          <Cover book={step.book} width={130} />
          <Text style={styles.title}>{step.book.title}</Text>
          {step.book.author !== '' && <Text style={styles.text}>{step.book.author}</Text>}
          <Button label="Terminé" onPress={onClose} />
          <Button
            label="Scanner un autre livre"
            kind="secondary"
            onPress={() => setStep({ name: 'scan' })}
          />
          {!step.already && (
            <Button label="Annuler l'ajout" kind="danger" onPress={() => undo(step.book)} />
          )}
        </ScrollView>
      );
    case 'offline':
      return (
        <View style={styles.center}>
          <Text style={styles.title}>Recherche impossible</Text>
          <Text style={styles.text}>Vérifie ta connexion internet, puis réessaie.</Text>
          <Button label="Réessayer" onPress={() => search(step.isbn)} />
          <Button label="Retour à la bibliothèque" kind="secondary" onPress={onClose} />
        </View>
      );
    case 'manual':
      return (
        <ManualForm isbn={step.isbn} onAdd={add} onBack={() => setStep({ name: 'scan' })} />
      );
  }
}

function Scanner(props: { onIsbn: (isbn: string) => void; onType: () => void; onClose: () => void }) {
  const [permission, requestPermission] = useCameraPermissions();
  const [torch, setTorch] = useState(false);
  const [notABook, setNotABook] = useState(false);

  if (!permission) return <View style={styles.flex} />;

  if (!permission.granted) {
    return (
      <View style={styles.center}>
        <Text style={styles.text}>L'app a besoin de l'appareil photo pour scanner tes livres.</Text>
        {permission.canAskAgain ? (
          <Button label="Autoriser l'appareil photo" onPress={requestPermission} />
        ) : (
          <Button label="Ouvrir les réglages" onPress={() => Linking.openSettings()} />
        )}
        <Button label="Taper l'ISBN" kind="secondary" onPress={props.onType} />
        <Button label="Retour à la bibliothèque" kind="secondary" onPress={props.onClose} />
      </View>
    );
  }

  return (
    <View style={styles.flex}>
      <CameraView
        style={styles.flex}
        facing="back"
        enableTorch={torch}
        barcodeScannerSettings={{ barcodeTypes: ['ean13', 'upc_a'] }}
        onBarcodeScanned={({ data }) => {
          const isbn = toIsbn13(data);
          if (isbn) props.onIsbn(isbn);
          else setNotABook(true);
        }}
      />
      <View style={styles.panel}>
        <Text style={styles.text}>
          {notABook
            ? "Ce code-barres n'est pas un ISBN. Cherche celui qui commence par 978 ou 979, ou tape l'ISBN."
            : 'Vise le code-barres au dos du livre.'}
        </Text>
        <View style={styles.actions}>
          <Button
            label={torch ? 'Éteindre la lampe' : 'Lampe'}
            kind="secondary"
            onPress={() => setTorch(!torch)}
          />
          <Button label="Taper l'ISBN" kind="secondary" onPress={props.onType} />
        </View>
        <Button label="Fermer" kind="secondary" onPress={props.onClose} />
      </View>
    </View>
  );
}

function IsbnForm(props: { onIsbn: (isbn: string) => void; onNoIsbn: () => void; onBack: () => void }) {
  const [value, setValue] = useState('');
  const [invalid, setInvalid] = useState(false);

  function submit() {
    const isbn = toIsbn13(value);
    if (isbn) props.onIsbn(isbn);
    else setInvalid(true);
  }

  return (
    <KeyboardAvoidingView style={styles.form} behavior="padding">
      <Text style={styles.title}>Taper l'ISBN</Text>
      <TextInput
        style={styles.input}
        value={value}
        onChangeText={(text) => {
          setValue(text);
          setInvalid(false);
        }}
        placeholder="978…"
        placeholderTextColor={colors.muted}
        autoCapitalize="characters"
        autoCorrect={false}
        autoFocus
        onSubmitEditing={submit}
      />
      {invalid && <Text style={styles.error}>Cet ISBN n'est pas valide. Vérifie les chiffres.</Text>}
      <Button label="Chercher" onPress={submit} />
      <Button label="Mon livre n'a pas d'ISBN" kind="secondary" onPress={props.onNoIsbn} />
      <Button label="Retour au scan" kind="secondary" onPress={props.onBack} />
    </KeyboardAvoidingView>
  );
}

function ManualForm(props: {
  isbn: string | null;
  onAdd: (book: Book) => Promise<void>;
  onBack: () => void;
}) {
  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');

  return (
    <KeyboardAvoidingView style={styles.form} behavior="padding">
      <Text style={styles.title}>{props.isbn ? 'Livre introuvable' : 'Ajouter un livre'}</Text>
      {props.isbn && (
        <Text style={styles.text}>
          Il n'est pas dans les catalogues gratuits. Tu peux l'ajouter toi-même.
        </Text>
      )}
      <TextInput
        style={styles.input}
        value={title}
        onChangeText={setTitle}
        placeholder="Titre"
        placeholderTextColor={colors.muted}
      />
      <TextInput
        style={styles.input}
        value={author}
        onChangeText={setAuthor}
        placeholder="Auteur (facultatif)"
        placeholderTextColor={colors.muted}
      />
      <Button
        label="Ajouter"
        disabled={title.trim() === ''}
        onPress={() =>
          props.onAdd({
            id: props.isbn ?? `manuel-${Date.now()}`,
            title: title.trim(),
            author: author.trim(),
            coverUrl: null,
            year: null,
          })
        }
      />
      <Button label="Retour au scan" kind="secondary" onPress={props.onBack} />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 14 },
  form: { flex: 1, padding: 24, gap: 14 },
  panel: { padding: 16, gap: 4 },
  actions: { flexDirection: 'row', justifyContent: 'center' },
  text: { fontSize: 16, lineHeight: 23, color: colors.muted, textAlign: 'center' },
  title: { fontSize: 22, fontWeight: '700', color: colors.text, textAlign: 'center' },
  error: { fontSize: 15, color: colors.danger },
  input: {
    minHeight: 50,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 10,
    paddingHorizontal: 14,
    fontSize: 17,
    color: colors.text,
    backgroundColor: '#fff',
  },
});
