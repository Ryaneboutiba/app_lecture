import { lookupBook } from '../lookup';

const EN = '9780547928227';
const FR = '9782070612758';

const openLibrary = JSON.stringify({
  [`ISBN:${EN}`]: {
    title: 'The Hobbit',
    authors: [{ name: 'J.R.R. Tolkien' }],
    publish_date: 'September 18, 2012',
    cover: { medium: 'https://covers.openlibrary.org/b/id/1-M.jpg' },
  },
});
const bnf = `<srw:searchRetrieveResponse><oai_dc:dc>
<dc:title>Le petit prince / Antoine de Saint-Exup&#233;ry ; avec des aquarelles de l'auteur</dc:title>
<dc:creator>Saint-Exupéry, Antoine de (1900-1944). Auteur du texte</dc:creator>
<dc:date>2007</dc:date></oai_dc:dc></srw:searchRetrieveResponse>`;
const bnfEmpty = '<srw:searchRetrieveResponse><srw:numberOfRecords>0</srw:numberOfRecords></srw:searchRetrieveResponse>';

let calls: string[];

/** Réponse par nom de site ; un site absent simule une panne réseau. */
function mockSites(sites: Record<string, string | number>) {
  calls = [];
  globalThis.fetch = jest.fn(async (url: string) => {
    const host = new URL(url).hostname;
    calls.push(host);
    const reply = sites[host];
    if (reply === undefined) throw new TypeError('Network request failed');
    if (typeof reply === 'number') return { ok: false, status: reply };
    return { ok: true, status: 200, text: async () => reply };
  }) as unknown as typeof fetch;
}

test('livre anglais : Open Library suffit', async () => {
  mockSites({ 'openlibrary.org': openLibrary });
  expect(await lookupBook(EN)).toEqual({
    status: 'found',
    book: {
      id: EN,
      title: 'The Hobbit',
      author: 'J.R.R. Tolkien',
      coverUrl: 'https://covers.openlibrary.org/b/id/1-M.jpg',
      year: '2012',
    },
  });
  expect(calls).toEqual(['openlibrary.org']);
});

test('livre français : la BnF passe en premier, titre et auteur nettoyés', async () => {
  mockSites({ 'catalogue.bnf.fr': bnf });
  const result = await lookupBook(FR);
  expect(result).toMatchObject({
    status: 'found',
    book: { title: 'Le petit prince', author: 'Antoine de Saint-Exupéry', year: '2007' },
  });
  expect(calls).toEqual(['catalogue.bnf.fr']);
});

test('Google Books prend le relais, puis son quota dépassé ne bloque pas', async () => {
  mockSites({
    'openlibrary.org': '{}',
    'www.googleapis.com': JSON.stringify({ items: [{ volumeInfo: { title: 'Dune', authors: ['Frank Herbert'] } }] }),
  });
  expect(await lookupBook(EN)).toMatchObject({ status: 'found', book: { title: 'Dune' } });

  mockSites({ 'openlibrary.org': '{}', 'www.googleapis.com': 429, 'catalogue.bnf.fr': bnfEmpty });
  expect(await lookupBook(EN)).toEqual({ status: 'not-found' });
});

test('sans réseau, on le dit au lieu de « introuvable »', async () => {
  mockSites({});
  expect(await lookupBook(EN)).toEqual({ status: 'offline' });
});
