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
  CameraView: ({ onBarcodeScanned }: any) => {
    mockScan = (data) => onBarcodeScanned({ data, type: 'ean13' });
    return null;
  },
}));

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
  await fireEvent.press(await screen.findByText('Scanner un livre'));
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
  expect(fetch).toHaveBeenCalledTimes(1);
  await fireEvent.press(screen.getByText('Terminé'));
  expect(await screen.findByText('Ma bibliothèque')).toBeTruthy();
  expect(screen.getAllByText('J.R.R. Tolkien')).toHaveLength(1);

  await fireEvent.press(screen.getByText('Scanner un livre'));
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
