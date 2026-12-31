/** « Lord of Mysteries, Vol. 1 (light novel) » -> « Lord of Mysteries » */
export function seriesTitle(title: string): string {
  const cut = title
    .replace(/\s*[([][^)\]]*[)\]]?/g, ' ')
    .replace(/[\s,.:;–-]*\b(vol(ume)?|tome|t|book|part|partie|livre)\b\.?\s*\d+.*$/i, '')
    .replace(/[\s,.:;–-]+\d{1,2}(\s*[:.,–-].*|\s*)$/, '')
    .trim();
  return cut || title.trim();
}
