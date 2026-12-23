/**
 * Languages offered in the app: English (the source text) plus every language
 * whose catalogue has been reviewed. To switch a language on after its review,
 * set "status": "APPROVED" and the reviewer in src/renderer/i18n/<code>.json.
 */
export function reviewedLangs<T extends { code: string }>(all: T[], statusOf: (code: string) => string): T[] {
  return all.filter((l) => l.code === 'en' || statusOf(l.code) === 'APPROVED');
}
