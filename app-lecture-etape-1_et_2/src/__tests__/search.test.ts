import { buildQueries, sameBook, score, searchBooks } from '../search';
import type { Book } from '../types';

const book = (title: string, author: string, id = title): Book => ({ id, title, author, coverUrl: null, year: null });

function mockFetch(reply: (url: string) => string | null) {
  const fetched: string[] = [];
  globalThis.fetch = jest.fn(async (url: string) => {
    fetched.push(decodeURIComponent(url));
    const text = reply(url);
    if (text === null) return { ok: false, status: 503 };
    return { ok: true, status: 200, text: async () => text };
  }) as unknown as typeof fetch;
  return fetched;
}

const doc = (title: string, author: string, isbn?: string) => ({
  key: `/works/${title}`,
  title: 'Titre original',
  author_name: [author],
  editions: { docs: [{ title, isbn: isbn ? [isbn] : [] }] },
});

test('les publicités et mentions de collection sont ignorées', async () => {
  const fetched = mockFetch(() => JSON.stringify({ docs: [doc('Dune', 'Frank Herbert')] }));
  await searchBooks([
    { text: 'The #1 New York Times bestseller', height: 40 },
    { text: 'DUNE', height: 200 },
    { text: 'Frank Herbert', height: 60 },
    { text: 'roman', height: 30 },
  ]);
  expect(fetched).toHaveLength(1);
  expect(fetched[0]).toContain('q=dune frank herbert&');
});

test('un mot mal lu : une recherche plus souple prend le relais', async () => {
  const fetched = mockFetch((url) => {
    if (url.includes('bnf.fr')) return '<searchRetrieveResponse/>';
    if (url.includes('googleapis')) return null;
    return JSON.stringify({ docs: decodeURIComponent(url).includes('~') ? [doc('Mistborn', 'Brandon Sanderson')] : [] });
  });
  const result = await searchBooks([
    { text: 'MISTBORN', height: 100 },
    { text: 'BRANDON SANDERSEN', height: 50 },
  ]);
  expect(result).toMatchObject({ status: 'found', books: [{ title: 'Mistborn', id: 'ol-Mistborn' }] });
  expect(fetched.some((u) => u.includes('(sandersen~ OR mistborn~ OR brandon~)'))).toBe(true);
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
    books: [{ id: '9782070453177', title: "L'étranger", author: 'Albert Camus' }],
  });
});

test('livres sans rapport écartés, éditions en double regroupées, cinq choix au plus', async () => {
  const docs = [
    doc('Cuisine facile', 'Jean Martin'),
    doc('Dune', 'Frank Herbert', '9780441013593'),
    doc('DUNE', 'Frank Herbert', '9780425038918'),
    ...['Messiah', 'Heretics', 'Children', 'Emperor', 'Chapterhouse', 'Road'].map((t) => doc(`Dune ${t}`, 'Frank Herbert')),
  ];
  mockFetch(() => JSON.stringify({ docs }));
  const result = await searchBooks([{ text: 'DUNE', height: 200 }, { text: 'Frank Herbert', height: 60 }]);
  const titles = result.status === 'found' ? result.books.map((b) => b.title) : [];
  expect(titles[0]).toBe('Dune');
  expect(titles).toHaveLength(5);
  expect(titles).not.toContain('Cuisine facile');
  expect(titles).not.toContain('DUNE');
});

test('panne partout = hors ligne ; aucun texte = rien trouvé', async () => {
  mockFetch(() => null);
  expect(await searchBooks([{ text: 'Dune', height: 1 }])).toEqual({ status: 'offline' });
  expect(await searchBooks([{ text: '***', height: 1 }])).toEqual({ status: 'not-found' });
});

test('le livre passe devant une étude sur ce livre', () => {
  const seen = ['l', 'etranger', 'albert', 'camus'];
  const novel = score(book("L'étranger", 'Albert Camus'), seen, ['l', 'etranger']);
  expect(novel).toBeGreaterThan(score(book("L'Etranger, Camus", 'Pierre Louis Rey'), seen, ['l', 'etranger']));
  expect(novel).toBe(1);
});

test('même livre malgré une autre édition, mais pas un autre tome', () => {
  expect(sameBook(book("L’Étranger", 'Albert Camus', '1'), book("L'etranger", 'Camus', '2'))).toBe(true);
  expect(sameBook(book('Naruto 1', 'Kishimoto', '1'), book('Naruto 2', 'Kishimoto', '2'))).toBe(false);
});

test('une seule taille de texte : une requête simple', () => {
  expect(buildQueries([{ text: 'dune herbert', height: 1 }])[0]).toBe('dune herbert');
});
