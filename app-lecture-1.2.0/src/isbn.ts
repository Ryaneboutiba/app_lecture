/** Vérifie un code scanné ou tapé et le renvoie en ISBN-13, ou null si ce n'est pas un livre. */
export function toIsbn13(raw: string): string | null {
  const code = raw.replace(/[\s-]/g, '').toUpperCase();
  if (/^97[89]\d{10}$/.test(code)) {
    return checkDigit13(code.slice(0, 12)) === code[12] ? code : null;
  }
  if (/^\d{9}[\dX]$/.test(code)) {
    const sum = [...code].reduce((acc, c, i) => acc + (c === 'X' ? 10 : Number(c)) * (10 - i), 0);
    if (sum % 11 !== 0) return null;
    const body = '978' + code.slice(0, 9);
    return body + checkDigit13(body);
  }
  return null;
}

/** Livre publié en zone francophone (préfixes 978-2 et 979-10). */
export function isFrenchIsbn(isbn13: string): boolean {
  return isbn13.startsWith('9782') || isbn13.startsWith('97910');
}

function checkDigit13(first12: string): string {
  const sum = [...first12].reduce((acc, c, i) => acc + Number(c) * (i % 2 ? 3 : 1), 0);
  return String((10 - (sum % 10)) % 10);
}
