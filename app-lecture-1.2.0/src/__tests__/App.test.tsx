import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Alert, BackHandler } from 'react-native';
import App from '../../App';

jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);

// Vraie base SQLite (celle de Node) derrière la même interface que expo-sqlite.
jest.mock('expo-sqlite', () => {
  const { DatabaseSync } = require('node:sqlite');
  const React = require('react');
  const Ctx = React.createContext(null);
  let raw = new DatabaseSync(':memory:');
  const db = {
    execAsync: async (sql: string) => raw.exec(sql),
    getAllAsync: async (sql: string, ...p: unknown[]) => raw.prepare(sql).all(...p).map((r: object) => ({ ...r })),
    getFirstAsync: async (sql: string, ...p: unknown[]) => raw.prepare(sql).get(...p) ?? null,
    runAsync: async (sql: string, ...p: unknown[]) => raw.prepare(sql).run(...p),
  };
  return {
    __reset: () => {
      raw = new DatabaseSync(':memory:');
    },
    useSQLiteContext: () => React.useContext(Ctx),
    SQLiteProvider: ({ children, onInit }: any) => {
      const [ready, setReady] = React.useState(false);
      React.useEffect(() => {
        onInit(db).then(() => setReady(true));
      }, []);
      return ready ? React.createElement(Ctx.Provider, { value: db }, children) : null;
    },
  };
});

let mockScan: (code: string) => void;
let mockPermission: { granted: boolean; canAskAgain: boolean };
jest.mock('expo-camera', () => ({
  useCameraPermissions: () => [mockPermission, jest.fn()],
  CameraView: ({ onBarcodeScanned, onCameraReady, ref }: any) => {
    const React = require('react');
    mockScan = (data) => onBarcodeScanned({ data, type: 'ean13' });
    React.useImperativeHandle(ref, () => ({ takePictureAsync: async () => ({ uri: 'file:///photo.jpg' }) }));
    React.useEffect(() => onCameraReady(), []);
    return null;
  },
}));

let mockLines: () => Promise<{ text: string; height: number }[]>;
jest.mock('../ocr', () => ({ canReadPhotos: true, readLines: () => mockLines() }));

const HOBBIT = '9780547928227';

function mockCatalogue(found: boolean) {
  globalThis.fetch = jest.fn(async (url: string) => ({
    ok: true,
    status: 200,
    text: async () => {
      if (url.includes('bnf.fr')) return '<searchRetrieveResponse/>';
      if (!found || !url.includes('openlibrary.org')) return '{}';
      return JSON.stringify({ [`ISBN:${HOBBIT}`]: { title: 'The Hobbit', authors: [{ name: 'J.R.R. Tolkien' }] } });
    },
  })) as unknown as typeof fetch;
}

beforeEach(() => {
  jest.requireMock('expo-sqlite').__reset();
  mockPermission = { granted: true, canAskAgain: true };
  mockCatalogue(true);
});

async function openScanner() {
  await render(<App />);
  await fireEvent.press(await screen.findByText('Ajouter un livre'));
}

async function scan(code: string, times = 1) {
  await act(async () => {
    for (let i = 0; i < times; i++) mockScan(code);
  });
}

test('scanner un livre l\'ajoute une seule fois à la bibliothèque', async () => {
  await openScanner();
  await scan(HOBBIT, 5);
  expect(await screen.findByText('Ajouté à ta bibliothèque')).toBeTruthy();
  const lookups = jest.mocked(fetch).mock.calls.filter(([url]) => String(url).includes('api/books'));
  expect(lookups).toHaveLength(1);
  await fireEvent.press(screen.getByText('Terminé'));
  expect(await screen.findByText('Ma bibliothèque')).toBeTruthy();
  expect(screen.getAllByText('J.R.R. Tolkien')).toHaveLength(1);

  await fireEvent.press(screen.getByText('Ajouter un livre'));
  await scan(HOBBIT);
  expect(await screen.findByText('Déjà dans ta bibliothèque')).toBeTruthy();
});

test('annuler l\'ajout retire le livre', async () => {
  await openScanner();
  await scan(HOBBIT);
  await fireEvent.press(await screen.findByText("Annuler l'ajout"));
  await fireEvent.press(await screen.findByText('Fermer'));
  expect(await screen.findByText(/Aucun livre/)).toBeTruthy();
});

test('un code-barres qui n\'est pas un livre affiche une explication', async () => {
  await openScanner();
  await scan('3017620422003');
  expect(await screen.findByText(/n'est pas un ISBN/)).toBeTruthy();
  expect(fetch).not.toHaveBeenCalled();
});

test('livre introuvable : ajout à la main', async () => {
  mockCatalogue(false);
  await openScanner();
  await scan(HOBBIT);
  expect(await screen.findByText('Livre introuvable')).toBeTruthy();
  await fireEvent.changeText(screen.getByPlaceholderText('Titre'), '  Mon livre ');
  await fireEvent.press(screen.getByText('Ajouter'));
  await fireEvent.press(await screen.findByText('Terminé'));
  expect((await screen.findAllByText('Mon livre')).length).toBeGreaterThan(0);
});

test('sans caméra autorisée, on peut taper l\'ISBN', async () => {
  mockPermission = { granted: false, canAskAgain: false };
  await openScanner();
  expect(await screen.findByText('Ouvrir les réglages')).toBeTruthy();
  await fireEvent.press(screen.getByText("Taper l'ISBN"));
  await fireEvent.changeText(screen.getByPlaceholderText('978…'), '123');
  await fireEvent.press(screen.getByText('Chercher'));
  expect(await screen.findByText(/n'est pas valide/)).toBeTruthy();
  await fireEvent.changeText(screen.getByPlaceholderText('978…'), '0-547-92822-x');
  await fireEvent.press(screen.getByText('Chercher'));
  expect(await screen.findByText('Ajouté à ta bibliothèque')).toBeTruthy();
});

test('ouvrir puis retirer un livre, après confirmation', async () => {
  await openScanner();
  await scan(HOBBIT);
  await fireEvent.press(await screen.findByText('Terminé'));
  await fireEvent.press(await screen.findByText('J.R.R. Tolkien'));
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await fireEvent.press(await screen.findByText('Retirer de la bibliothèque'));
  await act(async () => alert.mock.calls[0][2]![1].onPress!());
  expect(await screen.findByText(/Aucun livre/)).toBeTruthy();
});

test('le bouton retour d\'Android ramène à la bibliothèque', async () => {
  const add = jest.spyOn(BackHandler, 'addEventListener');
  await openScanner();
  await waitFor(() => expect(add).toHaveBeenCalled());
  const handler = add.mock.calls.at(-1)![1];
  await act(async () => {
    expect(handler({} as never)).toBe(true);
  });
  expect(await screen.findByText(/Aucun livre/)).toBeTruthy();
});

const DUNE = '9780441013593';
const COVER = async () => [
  { text: 'FRANK HERBERT', height: 60 },
  { text: 'DUNE', height: 200 },
];

/** Catalogue par titre : Open Library renvoie ces livres, les autres sites rien. */
function mockSearch(docs: object[]) {
  globalThis.fetch = jest.fn(async (url: string) => ({
    ok: true,
    status: 200,
    text: async () =>
      url.includes('bnf.fr')
        ? '<searchRetrieveResponse/>'
        : url.includes('search.json')
          ? JSON.stringify({ docs })
          : '{}',
  })) as unknown as typeof fetch;
}

const duneDocs = [
  { key: '/works/OL2W', title: 'Dune Messiah', author_name: ['Frank Herbert'] },
  {
    key: '/works/OL1W',
    title: 'Dune',
    author_name: ['Frank Herbert'],
    editions: { docs: [{ title: 'Dune', isbn: [DUNE] }] },
  },
];

async function photograph() {
  await openScanner();
  await fireEvent.press(await screen.findByText('Photographier la couverture'));
}

test('photographier une couverture : je choisis le livre, il est ajouté', async () => {
  mockSearch(duneDocs);
  mockLines = COVER;
  await photograph();
  expect(await screen.findByText('Quel est ton livre ?')).toBeTruthy();
  // Le meilleur résultat vient en premier (son titre apparaît aussi sur la couverture de secours).
  expect(screen.getAllByText(/^Dune/)[0]).toHaveTextContent('Dune');
  await fireEvent.press(screen.getAllByText('Dune')[0]);
  expect(await screen.findByText('Ajouté à ta bibliothèque')).toBeTruthy();

  await fireEvent.press(screen.getByText('Ajouter un autre livre'));
  await fireEvent.press(await screen.findByText('Photographier la couverture'));
  expect(await screen.findByText('Déjà dans ta bibliothèque')).toBeTruthy();
  await fireEvent.press(screen.getAllByText('Dune')[0]);
  expect(await screen.findByText('Terminé')).toBeTruthy();
  expect(screen.queryByText("Annuler l'ajout")).toBeNull();
});

test('couverture illisible : on peut taper le titre', async () => {
  mockSearch(duneDocs);
  mockLines = async () => [];
  await photograph();
  expect(await screen.findByText(/pas réussi à lire/)).toBeTruthy();
  await fireEvent.changeText(screen.getByPlaceholderText('Titre et auteur'), 'dune herbert');
  await fireEvent.press(screen.getByText('Chercher'));
  expect(await screen.findByText('Quel est ton livre ?')).toBeTruthy();
});

test('photo en échec : pas de blocage, on peut continuer', async () => {
  mockLines = async () => {
    throw new Error('ML Kit');
  };
  await photograph();
  expect(await screen.findByText(/n'a pas pu être lue/)).toBeTruthy();
  await fireEvent.press(screen.getByText("Retour à l'appareil photo"));
  await scan(HOBBIT);
  expect(await screen.findByText('Ajouté à ta bibliothèque')).toBeTruthy();
});

test('livre absent des catalogues : le texte lu est proposé, puis ajout à la main', async () => {
  mockSearch([]);
  mockLines = COVER;
  await photograph();
  expect(await screen.findByText(/Aucun livre trouvé/)).toBeTruthy();
  expect(screen.getByDisplayValue('DUNE FRANK HERBERT')).toBeTruthy();
  await fireEvent.press(screen.getByText('Ajouter à la main'));
  expect(await screen.findByPlaceholderText('Titre')).toBeTruthy();
});

test('sans réseau après la photo : réessayer relance la recherche sans reprendre la photo', async () => {
  globalThis.fetch = jest.fn(async () => {
    throw new TypeError('Network request failed');
  }) as unknown as typeof fetch;
  mockLines = COVER;
  await photograph();
  expect(await screen.findByText('Recherche impossible')).toBeTruthy();
  mockSearch(duneDocs);
  await fireEvent.press(screen.getByText('Réessayer'));
  expect(await screen.findByText('Quel est ton livre ?')).toBeTruthy();
});

// --- Livres du même style ---

/** Le Hobbit par code-barres, puis `count` livres proches chez Open Library. */
function mockSimilar(count: number) {
  const subject = ['High fantasy', 'Dragons', 'Quests', 'Dwarves'];
  const docs = Array.from({ length: count }, (_, i) => ({
    key: `/works/OL9${i}W`, title: `Proche ${i + 1}`, author_name: [`Auteur Numero${i + 1}`], subject, readinglog_count: 900 - i,
  }));
  globalThis.fetch = jest.fn(async (url: string) => ({
    ok: true,
    status: 200,
    text: async () => {
      if (url.includes('anilist')) return JSON.stringify({ data: { Page: { media: [] } } });
      if (url.includes('api/books')) return JSON.stringify({ [`ISBN:${HOBBIT}`]: { title: 'The Hobbit', authors: [{ name: 'J.R.R. Tolkien' }] } });
      if (url.includes('subject%3A')) return JSON.stringify({ numFound: 500, docs });
      return JSON.stringify({ docs: count ? [{ key: '/works/OL1W', title: 'The Hobbit', subject }] : [] });
    },
  })) as unknown as typeof fetch;
}

const suggestions = () => new Set(screen.queryAllByText(/^Auteur Numero/).map((e) => e.props.children)).size;

test('après l\'ajout : 5 livres proches, puis 10, et gardés sur la fiche sans nouvelle recherche', async () => {
  mockSimilar(12);
  await openScanner();
  await scan(HOBBIT);
  expect(await screen.findByText('Auteur Numero1')).toBeTruthy();
  expect(suggestions()).toBe(5);
  await fireEvent.press(screen.getByText('En voir plus'));
  expect(suggestions()).toBe(10);
  expect(screen.queryByText('En voir plus')).toBeNull();

  await fireEvent.press(screen.getByText('Terminé'));
  jest.mocked(fetch).mockClear();
  await fireEvent.press(await screen.findByText('J.R.R. Tolkien'));
  expect(await screen.findByText('Auteur Numero1')).toBeTruthy();
  expect(fetch).not.toHaveBeenCalled();
});

test('style inconnu : je le choisis moi-même', async () => {
  mockSimilar(0);
  await openScanner();
  await scan(HOBBIT);
  expect(await screen.findByText('Quel est son style ?')).toBeTruthy();
  mockSimilar(3);
  await fireEvent.press(screen.getByText('Fantasy'));
  expect(await screen.findByText('Populaires : Fantasy')).toBeTruthy();
  expect(suggestions()).toBe(3);
});

test('mise à jour depuis la version 1.1.1 : la bibliothèque est conservée', async () => {
  const { DatabaseSync } = jest.requireActual('node:sqlite');
  const { initDb, listBooks, getSimilar } = jest.requireActual('../db');
  const old = new DatabaseSync(':memory:');
  old.exec(`CREATE TABLE books (id TEXT PRIMARY KEY NOT NULL, title TEXT NOT NULL, author TEXT NOT NULL,
    coverUrl TEXT, year TEXT, addedAt INTEGER NOT NULL);
    INSERT INTO books VALUES ('ol-OL42451220W', 'Lord of Mysteries, Vol. 1', 'Cuttlefish', NULL, '2025', 1);`);
  const db = {
    execAsync: async (sql: string) => old.exec(sql),
    getAllAsync: async (sql: string) => old.prepare(sql).all(),
    getFirstAsync: async (sql: string, ...p: unknown[]) => old.prepare(sql).get(...p) ?? null,
  };
  await initDb(db);
  expect(await listBooks(db)).toMatchObject([{ title: 'Lord of Mysteries, Vol. 1' }]);
  expect(await getSimilar(db, 'ol-OL42451220W')).toBeNull();
});
