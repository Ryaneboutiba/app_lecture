import { findByGenre, findSimilar, GENRES } from '../similar';
import { seriesTitle } from '../series';
import { cleanSubjects } from '../similarOpenLibrary';
import type { Book } from '../types';

const book = (title: string, author: string, id = 'ol-OL1W'): Book => ({ id, title, author, coverUrl: null, year: null });

const media = (title: string, extra = {}) => ({
  id: title.length, format: 'NOVEL', source: 'ORIGINAL', countryOfOrigin: 'JP', isAdult: false, popularity: 5000,
  title: { english: title, romaji: title }, coverImage: null, startDate: { year: 2015 }, synonyms: [],
  staff: { edges: [{ role: 'Story', node: { name: { full: 'Someone' } } }] },
  recommendations: { nodes: [] as object[] }, ...extra,
});
const by = (full: string, alternative: string[] = []) => ({ edges: [{ role: 'Original Story', node: { name: { full, alternative } } }] });
const liked = (...list: object[]) => ({ nodes: list.map((m) => ({ rating: 5, mediaRecommendation: m })) });

let requests: string[];
/** `null` : le catalogue ne répond pas. */
function mockWeb(aniList: object[] | null, openLibrary: (q: string) => object[] | null) {
  requests = [];
  globalThis.fetch = jest.fn(async (url: string) => {
    requests.push(url);
    const isAniList = url.includes('anilist');
    const list = isAniList ? aniList : openLibrary(new URL(url).searchParams.get('q')!);
    const body = isAniList
      ? { data: { Page: { media: list }, novels: { media: list }, korean: { media: [] }, chinese: { media: [] } } }
      : { numFound: 100, docs: list };
    return { ok: list !== null, status: list ? 200 : 503, text: async () => JSON.stringify(body) };
  }) as unknown as typeof fetch;
}
const titles = (r: Awaited<ReturnType<typeof findSimilar>>) => (r.status === 'found' ? r.books.map((b) => b.title) : r.status);

test('le titre de la série, sans le numéro ni l\'édition', () => {
  expect(seriesTitle('Lord of Mysteries, Vol. 1')).toBe('Lord of Mysteries');
  expect(seriesTitle('Mushoku Tensei: Jobless Reincarnation (Light Novel) Vol. 1')).toBe('Mushoku Tensei: Jobless Reincarnation');
  expect(seriesTitle('Sword Art Online 1: Aincrad (light novel)')).toBe('Sword Art Online');
  expect(seriesTitle("One piece. 1, À l'aube d'une grande aventure")).toBe('One piece');
  expect(seriesTitle('1984')).toBe('1984');
  expect(seriesTitle('Fahrenheit 451')).toBe('Fahrenheit 451');
});

test('roman web chinois : passe par son adaptation, et ne garde que les séries tirées d\'un roman', async () => {
  const web = { format: 'MANGA', source: 'WEB_NOVEL', countryOfOrigin: 'CN' };
  const recs = ['Reverend Insanity', 'Omniscient Reader', 'Devil Butler', 'Nebula', 'Undercover Professor'].map((t) => media(t, web));
  mockWeb(
    [media('Lord of the Mysteries', { ...web, synonyms: ['Lord of Mysteries'], staff: by('Ai Qianshui', ['Cuttlefish That Loves Diving']), recommendations: liked(...recs, media('Tower of God', { ...web, source: 'ORIGINAL' })) })],
    () => [],
  );
  expect(titles(await findSimilar(book('Lord of Mysteries, Vol. 1', 'Cuttlefish That Loves Diving')))).toEqual(recs.map((r) => r.title.english));
  expect(requests).toHaveLength(1);
});

test('un manga du même titre par un autre auteur est ignoré', async () => {
  mockWeb([media('Dune', { staff: by('Autre Personne'), recommendations: liked(...[1, 2, 3, 4, 5].map((n) => media(`Rien à voir ${n}x`))) })], () => []);
  expect(await findSimilar(book('Dune', 'Frank Herbert'))).toEqual({ status: 'unknown' });
});

const doc = (title: string, author: string, subject: string[], readinglog_count = 500) => ({
  key: `/works/${title.replace(/\W/g, '')}`, title, author_name: [author], subject, readinglog_count,
});

test('autres livres : les plus proches d\'abord, un par auteur, sans l\'auteur ni les guides', async () => {
  const subjects = ['High fantasy', 'Thieves', 'Magic', 'Nobility'];
  mockWeb([], (q) =>
    q.startsWith('subject:')
      ? [
          doc('Lointain', 'A A', ['Magic', 'Cooking'], 900),
          doc('Proche', 'B B', subjects),
          doc('Proche 2', 'B B', subjects),
          doc('Elantris', 'Brandon Sanderson', subjects),
          doc('Proche Summary', 'C C', subjects),
          doc('Inconnu', 'D D', subjects, 1),
        ]
      : [doc('Mistborn', 'Brandon Sanderson', subjects)],
  );
  expect(titles(await findSimilar(book('Mistborn', 'Brandon Sanderson')))).toEqual(['Proche', 'Lointain']);
});

test('panne et style inconnu ne sont pas confondus', async () => {
  mockWeb(null, () => null);
  expect((await findSimilar(book('Dune', 'Frank Herbert'))).status).toBe('offline');
  mockWeb([], () => []);
  expect((await findSimilar(book('Mon livre', ''))).status).toBe('unknown');
});

test('light novel absent d\'AniList : les plus populaires, annoncés comme tels', async () => {
  mockWeb([media('Overlord')], () => [{ key: '/works/OL1W', title: 'Shadow Slave', publisher: ['AETHON: Vault'] }]);
  expect(await findSimilar(book('Shadow Slave, Book 1', 'Guiltythree'))).toMatchObject({ status: 'found', genre: 'Light novel', books: [{ title: 'Overlord' }] });
});

test('style choisi à la main : livres français pour un livre français', async () => {
  mockWeb([], () => [doc('Le Trône de fer', 'George Martin', [])]);
  const fantasy = GENRES.find((g) => g.label === 'Fantasy')!;
  expect(titles(await findByGenre(fantasy, book('X', 'Y', '9782070360024')))).toEqual(['Le Trône de fer']);
  expect(decodeURIComponent(requests[0])).toContain('language:fre');
});

test('nettoyage des sujets', () => {
  expect([...cleanSubjects(['Fiction, fantasy, epic', 'Fiction', 'nyt:manga=2014', 'Thieves -- Fiction', 'New York Times bestseller', 'genre:high fantasy', 'Réincarnation']).keys()]).toEqual(['fantasy, epic', 'thieves', 'high fantasy']);
});
