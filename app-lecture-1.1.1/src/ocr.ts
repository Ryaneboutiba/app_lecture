import { requireOptionalNativeModule } from 'expo';

/**
 * Ligne de texte lue sur une photo. `height` : hauteur des lettres, pour repérer le titre.
 * `block` : numéro du paragraphe, pour garder ensemble un titre écrit sur plusieurs lignes.
 */
export type TextLine = { text: string; height: number; block?: number };

type LectureTexte = { readLines: (uri: string) => Promise<TextLine[]> };

// Absent dans Expo Go, qui ne contient que les modules d'Expo.
const native = requireOptionalNativeModule<LectureTexte>('LectureTexte');

export const canReadPhotos = native !== null;

export async function readLines(uri: string): Promise<TextLine[]> {
  if (!native) throw new Error("La lecture de photo n'est pas disponible dans Expo Go.");
  return native.readLines(uri);
}
