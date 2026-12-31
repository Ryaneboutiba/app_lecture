import { CameraView, useCameraPermissions } from 'expo-camera';
import { useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { toIsbn13 } from '../isbn';
import { lookupBook } from '../lookup';
import { canReadPhotos, readLines, type TextLine } from '../ocr';
import { SimilarBooks } from '../SimilarBooks';
import { sameBook, searchBooks, type Choice } from '../search';
import type { Book } from '../types';
import { Button, Cover, colors } from '../ui';

type Step =
  | { name: 'scan' }
  | { name: 'isbn' }
  | { name: 'title'; text: string; message: string | null }
  | { name: 'searching'; message: string }
  | { name: 'choose'; choices: Choice[]; text: string }
  | { name: 'added'; book: Book; already: boolean }
  | { name: 'offline'; retry: () => void }
  | { name: 'manual'; isbn: string | null };

type Props = {
  library: Book[];
  findBook: (id: string) => Promise<Book | null>;
  onAdd: (book: Book) => Promise<void>;
  onUndo: (book: Book) => Promise<void>;
  onClose: () => void;
};

export function AddScreen({ library, findBook, onAdd, onUndo, onClose }: Props) {
  const [step, setStep] = useState<Step>({ name: 'scan' });
  // La caméra envoie le même code plusieurs fois par seconde : on ne traite que le premier.
  const busy = useRef(false);

  async function search(isbn: string) {
    if (busy.current) return;
    busy.current = true;
    setStep({ name: 'searching', message: 'Recherche du livre…' });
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
        setStep({ name: 'offline', retry: () => search(isbn) });
      } else {
        setStep({ name: 'manual', isbn });
      }
    } finally {
      busy.current = false;
    }
  }

  /** `takePhoto` renvoie l'adresse de la photo. Le texte est lu sur le téléphone, rien n'est envoyé. */
  async function searchCover(takePhoto: () => Promise<string>) {
    if (busy.current) return;
    busy.current = true;
    let lines: TextLine[] = [];
    try {
      const uri = await takePhoto();
      setStep({ name: 'searching', message: 'Lecture de la couverture…' });
      lines = await readLines(uri);
    } catch {
      setStep({ name: 'title', text: '', message: "La photo n'a pas pu être lue. Tape le titre." });
      return;
    } finally {
      busy.current = false;
    }
    if (lines.length === 0) {
      setStep({
        name: 'title',
        text: '',
        message: "Je n'ai pas réussi à lire cette couverture. Tape le titre, ou reprends la photo.",
      });
      return;
    }
    await searchText(lines);
  }

  async function searchText(lines: TextLine[]) {
    if (busy.current) return;
    busy.current = true;
    setStep({ name: 'searching', message: 'Recherche du livre…' });
    try {
      const text = [...lines]
        .sort((a, b) => b.height - a.height)
        .slice(0, 3)
        .map((line) => line.text)
        .join(' ');
      const result = await searchBooks(lines);
      if (result.status === 'found') {
        setStep({ name: 'choose', choices: result.choices, text });
      } else if (result.status === 'offline') {
        setStep({ name: 'offline', retry: () => searchText(lines) });
      } else {
        setStep({
          name: 'title',
          text,
          message: 'Aucun livre trouvé avec ce texte. Corrige-le, ou ajoute le livre à la main.',
        });
      }
    } finally {
      busy.current = false;
    }
  }

  async function choose(book: Book) {
    if (busy.current) return;
    busy.current = true;
    try {
      const existing = await findBook(book.id);
      if (existing) setStep({ name: 'added', book: existing, already: true });
      else await add(book);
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
        <Scanner
          onIsbn={search}
          onPhoto={searchCover}
          onType={() => setStep({ name: 'isbn' })}
          onClose={onClose}
        />
      );
    case 'isbn':
      return (
        <IsbnForm
          onIsbn={search}
          onNoIsbn={() => setStep({ name: 'title', text: '', message: null })}
          onBack={() => setStep({ name: 'scan' })}
        />
      );
    case 'title':
      return (
        <TitleForm
          initialText={step.text}
          message={step.message}
          onSearch={(text) => searchText([{ text, height: 1 }])}
          onManual={() => setStep({ name: 'manual', isbn: null })}
          onBack={() => setStep({ name: 'scan' })}
        />
      );
    case 'choose':
      return (
        <ScrollView contentContainerStyle={styles.choices}>
          <Text style={styles.title}>Quel est ton livre ?</Text>
          <Text style={styles.text} numberOfLines={2}>
            Texte lu : {step.text}
          </Text>
          {step.choices.map(({ book, subtitle }) => (
            <Pressable
              key={book.id}
              style={({ pressed }) => [styles.choice, pressed && styles.pressed]}
              accessibilityRole="button"
              onPress={() => choose(book)}>
              <Cover book={book} width={56} />
              <View style={styles.flex}>
                <Text style={styles.choiceTitle} numberOfLines={2}>
                  {book.title}
                </Text>
                {subtitle && (
                  <Text style={styles.choiceDetail} numberOfLines={1}>
                    {subtitle}
                  </Text>
                )}
                {book.author !== '' && (
                  <Text style={styles.choiceDetail} numberOfLines={1}>
                    {book.author}
                  </Text>
                )}
                {library.some((owned) => sameBook(owned, book)) && (
                  <Text style={styles.owned}>Déjà dans ta bibliothèque</Text>
                )}
              </View>
            </Pressable>
          ))}
          <Button
            label="Aucun de ces livres, corriger le texte"
            kind="secondary"
            onPress={() => setStep({ name: 'title', text: step.text, message: null })}
          />
          <Button
            label="Reprendre la photo"
            kind="secondary"
            onPress={() => setStep({ name: 'scan' })}
          />
        </ScrollView>
      );
    case 'searching':
      return (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={colors.accent} />
          <Text style={styles.text}>{step.message}</Text>
        </View>
      );
    case 'added':
      return (
        <ScrollView contentContainerStyle={styles.added}>
          <Text style={styles.text}>
            {step.already ? 'Déjà dans ta bibliothèque' : 'Ajouté à ta bibliothèque'}
          </Text>
          <Cover book={step.book} width={90} />
          <Text style={styles.title}>{step.book.title}</Text>
          {step.book.author !== '' && <Text style={styles.text}>{step.book.author}</Text>}
          <Button label="Terminé" onPress={onClose} />
          <Button
            label="Ajouter un autre livre"
            kind="secondary"
            onPress={() => setStep({ name: 'scan' })}
          />
          {!step.already && (
            <Button label="Annuler l'ajout" kind="danger" onPress={() => undo(step.book)} />
          )}
          <SimilarBooks book={step.book} library={library} />
        </ScrollView>
      );
    case 'offline':
      return (
        <View style={styles.center}>
          <Text style={styles.title}>Recherche impossible</Text>
          <Text style={styles.text}>Vérifie ta connexion internet, puis réessaie.</Text>
          <Button label="Réessayer" onPress={step.retry} />
          <Button label="Retour à la bibliothèque" kind="secondary" onPress={onClose} />
        </View>
      );
    case 'manual':
      return (
        <ManualForm isbn={step.isbn} onAdd={add} onBack={() => setStep({ name: 'scan' })} />
      );
  }
}

function Scanner(props: {
  onIsbn: (isbn: string) => void;
  onPhoto: (takePhoto: () => Promise<string>) => Promise<void>;
  onType: () => void;
  onClose: () => void;
}) {
  const camera = useRef<CameraView>(null);
  const [ready, setReady] = useState(false);
  const [shooting, setShooting] = useState(false);
  const [permission, requestPermission] = useCameraPermissions();
  const [torch, setTorch] = useState(false);
  const [notABook, setNotABook] = useState(false);

  async function photograph() {
    setShooting(true);
    await props.onPhoto(async () => {
      const photo = await camera.current?.takePictureAsync({ quality: 0.8 });
      if (!photo) throw new Error('Pas de photo');
      return photo.uri;
    });
  }

  if (!permission) return <View style={styles.flex} />;

  if (!permission.granted) {
    return (
      <View style={styles.center}>
        <Text style={styles.text}>L'app a besoin de l'appareil photo pour reconnaître tes livres.</Text>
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
        ref={camera}
        onCameraReady={() => setReady(true)}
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
            : canReadPhotos
              ? 'Vise le code-barres au dos, ou photographie la couverture bien en face.'
              : 'Vise le code-barres au dos du livre.'}
        </Text>
        {canReadPhotos && (
          <Button
            label={shooting ? 'Photo en cours…' : 'Photographier la couverture'}
            disabled={!ready || shooting}
            onPress={photograph}
          />
        )}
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
      <Button label="Retour à l'appareil photo" kind="secondary" onPress={props.onBack} />
    </KeyboardAvoidingView>
  );
}

function TitleForm(props: {
  initialText: string;
  message: string | null;
  onSearch: (text: string) => void;
  onManual: () => void;
  onBack: () => void;
}) {
  const [text, setText] = useState(props.initialText);
  const empty = !/[\p{L}\p{N}]/u.test(text);

  return (
    <KeyboardAvoidingView style={styles.form} behavior="padding">
      <Text style={styles.title}>Chercher par titre</Text>
      {props.message && <Text style={styles.text}>{props.message}</Text>}
      <TextInput
        style={styles.input}
        value={text}
        onChangeText={setText}
        placeholder="Titre et auteur"
        placeholderTextColor={colors.muted}
        autoCorrect={false}
        onSubmitEditing={() => !empty && props.onSearch(text)}
      />
      <Button label="Chercher" disabled={empty} onPress={() => props.onSearch(text)} />
      <Button label="Ajouter à la main" kind="secondary" onPress={props.onManual} />
      <Button label="Retour à l'appareil photo" kind="secondary" onPress={props.onBack} />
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
      <Button label="Retour à l'appareil photo" kind="secondary" onPress={props.onBack} />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 14 },
  added: { alignItems: 'center', padding: 24, gap: 8 },
  form: { flex: 1, padding: 24, gap: 14 },
  pressed: { opacity: 0.6 },
  choices: { padding: 20, gap: 8 },
  choice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  choiceTitle: { fontSize: 16, fontWeight: '600', color: colors.text },
  choiceDetail: { fontSize: 14, color: colors.muted },
  owned: { fontSize: 13, color: colors.accent, marginTop: 2 },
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
