export type Book = {
  /** ISBN-13, ou « manuel-… » pour un livre ajouté sans ISBN. */
  id: string;
  title: string;
  author: string;
  coverUrl: string | null;
  year: string | null;
};
