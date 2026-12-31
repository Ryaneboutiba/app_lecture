import { buildQueries, rate, sameBook, searchBooks, words, type SearchResult } from '../search';
import type { Book } from '../types';

const book = (title: string, author: string, id = title): Book => ({ id, title, author, coverUrl: null, year: null });
const titles = (r: SearchResult) => (r.status === 'found' ? r.choices.map((c) => c.book.title) : []);
const cover = (...groups: string[]) => groups.map((g) => words(g).map((word) => ({ word, size: 1 })));

function mockFetch(reply: (url: string) => string | null) {
  const fetched: string[] = [];
  globalThis.fetch = jest.fn(async (url: string) => {
    fetched.push(decodeURIComponent(url));
    const text = reply(decodeURIComponent(url));
    if (text === null) return { ok: false, status: 503 };
    return { ok: true, status: 200, text: async () => text };
  }) as unknown as typeof fetch;
  return fetched;
}

/** Catalogue qui se comporte comme Open Library : tous les mots demandés doivent être présents. */
function mockOpenLibrary(docs: ReturnType<typeof doc>[]) {
  return mockFetch((url) => {
    if (url.includes('bnf.fr')) return '<searchRetrieveResponse/>';
    if (url.includes('googleapis')) return null;
    const query = url.match(/q=([^&]*)/)![1];
    if (query.includes('~')) return '{"docs":[]}';
    return JSON.stringify({
      docs: docs.filter((d) => words(query).every((w) => words(JSON.stringify(d)).includes(w))),
    });
  });
}

const doc = (title: string, author: string, isbn?: string, subtitle?: string) => ({
  key: `/works/${title}`,
  title: 'Titre original',
  author_name: [author],
  editions: { docs: [{ title, subtitle, isbn: isbn ? [isbn] : [] }] },
});

const CUTTLEFISH = 'Cuttlefish That Loves Diving';
const mysteries = [
  doc('Clown', 'Heinrich Böll'),
  doc('Lord of Mysteries, Vol. 3', CUTTLEFISH, '9798855414288', 'The Clown, Part 3'),
  doc('Lord of Mysteries, Vol. 2', CUTTLEFISH, '9798855414271', 'The Clown, Part II'),
  doc('Lord of Mysteries, Vol. 1', CUTTLEFISH, '9798855413779', 'The Clown Part 1'),
];

test.each([
  ['titre lu', 'LORD OF MYSTERIES'],
  ['titre stylisé mal lu', 'LQRD MVSTFRES'],
])('Lord of Mysteries, %s : le volume 1 est proposé en premier', async (_, title) => {
  mockOpenLibrary(mysteries);
  const result = await searchBooks([
    { text: title, height: 150, block: 0 },
    { text: 'THE CLOWN', height: 50, block: 1 },
    { text: 'PART I', height: 45, block: 1 },
    { text: 'CUTTLEFISH THAT LOVES DIVING', height: 35, block: 2 },
  ]);
  expect(titles(result)[0]).toBe('Lord of Mysteries, Vol. 1');
  expect(titles(result)).not.toContain('Clown');
});

test('auteur seul lisible : on ne propose pas ses autres livres au hasard', async () => {
  mockOpenLibrary([doc('Kafka on the Shore', 'Haruki Murakami')]);
  expect(
    await searchBooks([{ text: 'Tk pq', height: 200 }, { text: 'HARUKI MURAKAMI', height: 70 }]),
  ).toEqual({ status: 'not-found' });
});

test('auteur rangé sous son nom japonais : son nom en lettres latines est utilisé', async () => {
  const onePiece = { ...doc('One Piece, Vol. 12', '尾田栄一郎'), author_alternative_name: ['尾田', 'Eiichirō Oda'] };
  mockOpenLibrary([onePiece]);
  const result = await searchBooks([
    { text: 'ONE PIECE', height: 150 },
    { text: 'VOL. 12', height: 40 },
    { text: 'EIICHIRO ODA', height: 40 },
  ]);
  expect(result).toMatchObject({ choices: [{ book: { author: 'Eiichirō Oda' } }] });
});

test('les publicités et mentions de collection sont ignorées', async () => {
  const fetched = mockFetch(() => JSON.stringify({ docs: [doc('Dune', 'Frank Herbert')] }));
  await searchBooks([
    { text: 'The #1 New York Times bestseller', height: 40 },
    { text: 'DUNE', height: 200 },
    { text: 'Frank Herbert', height: 60 },
    { text: 'roman', height: 30 },
  ]);
  expect(fetched[0]).toContain('q=dune frank herbert&');
  expect(fetched.join()).not.toMatch(/bestseller|york|roman/);
});

test('un mot mal lu : une recherche plus souple prend le relais', async () => {
  const fetched = mockFetch((url) => {
    if (url.includes('bnf.fr')) return '<searchRetrieveResponse/>';
    if (url.includes('googleapis')) return null;
    return JSON.stringify({ docs: url.includes('~') ? [doc('Mistborn', 'Brandon Sanderson')] : [] });
  });
  const result = await searchBooks([
    { text: 'MISTBORN', height: 100 },
    { text: 'BRANDON SANDERSEN', height: 50 },
  ]);
  expect(result).toMatchObject({ status: 'found', choices: [{ book: { title: 'Mistborn', id: 'ol-Mistborn' } }] });
  expect(fetched.some((u) => u.includes('(mistborn~ AND (sandersen~ OR brandon~))'))).toBe(true);
});

test('livre français trouvé à la BnF quand Open Library ne l\'a pas', async () => {
  mockFetch((url) => {
    if (url.includes('openlibrary')) return '{"docs":[]}';
    if (url.includes('googleapis')) return null;
    return `<srw:searchRetrieveResponse><srw:record><dc:title>L'étranger ([Éd. pour le] centenaire) Albert Camus</dc:title>
<dc:creator>Camus, Albert (1913-1960). Auteur du texte / Autrice du texte</dc:creator><dc:date>2013</dc:date>
<dc:identifier>ISBN 9782070453177</dc:identifier><dc:type>printed text</dc:type></srw:record></srw:searchRetrieveResponse>`;
  });
  expect(await searchBooks([{ text: "L'ÉTRANGER", height: 90 }, { text: 'Albert Camus', height: 50 }])).toMatchObject({
    status: 'found',
    choices: [{ book: { id: '9782070453177', title: "L'étranger", author: 'Albert Camus' } }],
  });
});

test('livres sans rapport écartés, éditions en double regroupées, cinq choix au plus', async () => {
  const docs = [
    doc('Cuisine facile', 'Jean Martin'),
    doc('Dune', 'Frank Herbert', '9780441013593'),
    doc('DUNE', 'Frank Herbert', '9780425038918'),
    ...['Messiah', 'Heretics', 'Children', 'Emperor', 'Chapterhouse'].map((t) => doc(`Dune: ${t}`, 'Frank Herbert')),
  ];
  mockFetch(() => JSON.stringify({ docs }));
  const result = await searchBooks([{ text: 'DUNE', height: 200 }, { text: 'Frank Herbert', height: 60 }]);
  expect(titles(result)[0]).toBe('Dune');
  expect(titles(result)).toHaveLength(5);
  expect(titles(result)).not.toContain('Cuisine facile');
  expect(titles(result)).not.toContain('DUNE');
});

test('panne partout = hors ligne ; aucun texte = rien trouvé', async () => {
  mockFetch(() => null);
  expect(await searchBooks([{ text: 'Dune', height: 1 }])).toEqual({ status: 'offline' });
  expect(await searchBooks([{ text: '***', height: 1 }])).toEqual({ status: 'not-found' });
});

test('le livre passe devant une étude sur ce livre', () => {
  const seen = cover("L'ÉTRANGER", 'Albert Camus');
  const novel = rate({ book: book("L'étranger", 'Albert Camus'), subtitle: null }, seen);
  const study = rate({ book: book("L'Etranger, Camus", 'Pierre Louis Rey'), subtitle: null }, seen);
  expect(novel.sure).toBe(true);
  expect(novel.score).toBeGreaterThan(study.score);
});

test('même livre malgré une autre édition, mais pas un autre tome', () => {
  expect(sameBook(book("L’Étranger", 'Albert Camus', '1'), book("L'etranger", 'Camus', '2'))).toBe(true);
  expect(sameBook(book('Naruto 1', 'Kishimoto', '1'), book('Naruto 2', 'Kishimoto', '2'))).toBe(false);
});

test('une seule taille de texte : une requête simple', () => {
  expect(buildQueries(cover('dune herbert'))[0]).toBe('dune herbert');
});
