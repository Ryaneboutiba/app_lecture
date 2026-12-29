import { isFrenchIsbn, toIsbn13 } from '../isbn';

test('accepte un ISBN-13, avec ou sans tirets', () => {
  expect(toIsbn13('9780547928227')).toBe('9780547928227');
  expect(toIsbn13('978-2-07-061275-8')).toBe('9782070612758');
});

test('convertit un ISBN-10', () => {
  expect(toIsbn13('054792822X')).toBe('9780547928227');
  expect(toIsbn13('080442957X')).toBe('9780804429573');
});

test('refuse un mauvais chiffre de contrôle ou un produit qui n\'est pas un livre', () => {
  expect(toIsbn13('9780547928228')).toBeNull();
  expect(toIsbn13('0547928221')).toBeNull();
  expect(toIsbn13('3017620422003')).toBeNull();
  expect(toIsbn13('')).toBeNull();
});

test('reconnaît les livres francophones', () => {
  expect(isFrenchIsbn('9782070612758')).toBe(true);
  expect(isFrenchIsbn('9791032702390')).toBe(true);
  expect(isFrenchIsbn('9780547928227')).toBe(false);
});
