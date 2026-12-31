import { postJson } from './http';
import { isFrenchIsbn } from './isbn';
import { distance, words } from './search';
import { seriesTitle } from './series';
import type { Book } from './types';

// AniList : gratuit et sans clé pour un usage non commercial, 30 requêtes par minute.
const URL = 'https://graphql.anilist.co';

type Media = {
  id: number;
  format: string | null;
  source: string | null;
  countryOfOrigin: string;
  isAdult: boolean;
  popularity: number;
  title: { english: string | null; romaji: string | null; native?: string | null };
  coverImage: { large: string | null } | null;
  startDate: { year: number | null } | null;
  staff: {
    edges: { role: string; node: { name: { full: string; native?: string | null; alternative?: string[] } } }[];
  };
};
type Match = Media & {
  synonyms: string[];
  recommendations: { nodes: { rating: number; mediaRecommendation: Media | null }[] };
};

const FIELDS = `id format source(version: 3) countryOfOrigin isAdult popularity
  title { english romaji native } coverImage { large } startDate { year }`;
const STAFF = 'staff(perPage: 4, sort: RELEVANCE) { edges { role node { name { full } } } }';

const SEARCH = `query ($search: String) {
  Page(perPage: 8) {
    media(search: $search, type: MANGA) {
      ${FIELDS} synonyms
      staff(perPage: 8, sort: RELEVANCE) { edges { role node { name { full native alternative } } } }
      recommendations(sort: RATING_DESC, perPage: 25) {
        nodes { rating mediaRecommendation { ${FIELDS} ${STAFF} } }
      }
    }
  }
}`;

const POPULAR = `query {
  novels: Page(perPage: 14) {
    media(type: MANGA, format: NOVEL, isAdult: false, sort: POPULARITY_DESC) { ${FIELDS} ${STAFF} }
  }
  korean: Page(perPage: 10) {
    media(type: MANGA, countryOfOrigin: KR, source_in: [WEB_NOVEL, LIGHT_NOVEL], isAdult: false, sort: POPULARITY_DESC) { ${FIELDS} ${STAFF} }
  }
  chinese: Page(perPage: 10) {
    media(type: MANGA, countryOfOrigin: CN, source_in: [WEB_NOVEL, LIGHT_NOVEL], isAdult: false, sort: POPULARITY_DESC) { ${FIELDS} ${STAFF} }
  }
}`;

async function query(text: string, variables = {}): Promise<any> {
  const { data } = JSON.parse(await postJson(URL, { query: text, variables }));
  if (!data) throw new Error('Réponse AniList inattendue');
  return data;
}

/** Livres recommandés par les lecteurs ; liste vide si ce n'est ni un light novel ni un manga connu. */
export async function similarOnAniList(book: Book): Promise<Book[]> {
  const base = seriesTitle(book.title);
  if (words(base).length === 0) return [];
  const data = await query(SEARCH, { search: base });
  const match = pickMatch(book, data.Page.media);
  return match ? recommended(book, match) : [];
}

export async function popularLightNovels(): Promise<Book[]> {
  const { novels, korean, chinese } = await query(POPULAR);
  const mixed: Media[] = [];
  for (let i = 0; i < 14; i++) {
    for (const list of [novels.media, korean.media, chinese.media]) if (list[i]) mixed.push(list[i]);
  }
  return uniqueSeries(mixed.filter((m) => m.title.english)).map(toBook);
}

const COMIC = /\b(manga|comic|manhwa|manhua|webtoon|graphic novel)\b/i;

export function pickMatch(book: Book, media: Match[]): Match | null {
  const matches = media.filter((m) => !m.isAdult && sameTitle(book, m) && sameAuthor(book, m));
  // Sans indication, un livre français est plus souvent un manga ; sinon on préfère le roman.
  const comic = COMIC.test(book.title) || (/^\d{13}$/.test(book.id) && isFrenchIsbn(book.id) && !/light novel/i.test(book.title));
  const rank = (m: Match) => ((m.format === 'NOVEL') !== comic ? 1000 : 0) + m.recommendations.nodes.length;
  return matches.sort((a, b) => rank(b) - rank(a))[0] ?? null;
}

function sameTitle(book: Book, media: Match): boolean {
  const wanted = words(seriesTitle(book.title)).join(' ');
  return [media.title.english, media.title.romaji, media.title.native, ...media.synonyms].some((t) => {
    if (!t) return false;
    const other = words(seriesTitle(t)).join(' ');
    if (other === '' || wanted === '') return false;
    if (other === wanted) return true;
    const [short, long] = other.length < wanted.length ? [other, wanted] : [wanted, other];
    return short.includes(' ') && long.startsWith(`${short} `);
  });
}

function sameAuthor(book: Book, media: Match): boolean {
  if (book.author === '') return words(seriesTitle(book.title)).length >= 3 && media.popularity >= 1000;
  const names = media.staff.edges.flatMap(({ node: { name } }) => [name.full, name.native, ...(name.alternative ?? [])]);
  return book.author.split(',').some((author) =>
    names.some((name) => {
      if (!name) return false;
      if (name.replace(/\s/g, '') === author.replace(/\s/g, '')) return true;
      // « Chugong » et « Chu-Gong », « Sing Shong » et « Singsyong », « Oda Eiichiro » et « Eiichiro Oda ».
      const [a, b] = [words(author).sort().join(''), words(name).sort().join('')];
      const [c, d] = [words(author).join(''), words(name).join('')];
      const allowed = Math.min(c.length, d.length) >= 8 ? 2 : 0;
      return c.length >= 3 && d.length >= 3 && Math.min(distance(a, b), distance(c, d)) <= allowed;
    }),
  );
}

function recommended(book: Book, match: Match): Book[] {
  // Les romans web chinois et coréens n'ont pas de fiche : on part de leur adaptation en bande
  // dessinée, et on ne garde que les séries qui sont, elles aussi, tirées d'un roman.
  const webNovel = match.countryOfOrigin !== 'JP' && fromNovel(match) && !COMIC.test(book.title);
  const isNovel = match.format === 'NOVEL' || webNovel;
  const liked = match.recommendations.nodes
    .filter((n) => n.rating > 0 && n.mediaRecommendation && !n.mediaRecommendation.isAdult)
    .map((n) => n.mediaRecommendation!)
    .filter((m) => !isNovel || m.format === 'NOVEL' || (m.countryOfOrigin !== 'JP' && fromNovel(m)));
  const own = words(seriesTitle(book.title)).join(' ');
  const others = uniqueSeries(liked).filter((m) => !seriesKey(m).startsWith(own));
  // Sans titre anglais, la série n'est en général pas traduite.
  const translated = others.filter((m) => m.title.english);
  return (translated.length >= 5 ? translated : others).map(toBook);
}

function fromNovel(media: Media): boolean {
  return media.format === 'NOVEL' || /NOVEL/.test(media.source ?? '');
}

function seriesKey(media: Media): string {
  return words(seriesTitle(media.title.english ?? media.title.romaji ?? '')).join(' ');
}

/** Une série découpée en plusieurs parties n'apparaît qu'une fois. */
function uniqueSeries(media: Media[]): Media[] {
  return media.filter((m, i) => media.findIndex((o) => seriesKey(o) === seriesKey(m)) === i);
}

function toBook(media: Media): Book {
  const { edges } = media.staff;
  const writer = edges.find((e) => /original (story|creator)/i.test(e.role)) ?? edges.find((e) => /story/i.test(e.role));
  return {
    id: `al-${media.id}`,
    title: seriesTitle(media.title.english ?? media.title.romaji ?? ''),
    author: writer?.node.name.full ?? '',
    coverUrl: media.coverImage?.large ?? null,
    year: media.startDate?.year ? String(media.startDate.year) : null,
  };
}
