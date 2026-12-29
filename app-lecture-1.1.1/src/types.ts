export type Book = {
  /** ISBN-13 ; sans ISBN : « ol-… » (Open Library) ou « manuel-… » (ajouté à la main). */
  id: string;
  title: string;
  author: string;
  coverUrl: string | null;
  year: string | null;
};
