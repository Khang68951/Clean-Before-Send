/**
 * Masking helpers. Reports must never show a full sensitive value.
 */

/** Mask a secret-like token: keep a few characters at each end. "AKIAABCDEFGH7Q2X" -> "AKIA…7Q2X". */
export function maskToken(value: string, keep = 4): string {
  const v = value.trim();
  if (v.length <= 4) return '•'.repeat(Math.max(v.length, 3));
  if (v.length <= keep * 2 + 2) return `${v.slice(0, 1)}…${v.slice(-1)}`;
  return `${v.slice(0, keep)}…${v.slice(-keep)}`;
}

/** Mask hidden prose (e.g. text under a black box): show the first few letters and the length. */
export function maskText(value: string): string {
  const v = value.replace(/\s+/g, ' ').trim();
  const n = [...v].length;
  if (n === 0) return '';
  if (n <= 3) return `${'•'.repeat(n)} (${n} characters)`;
  const head = [...v].slice(0, Math.min(3, Math.floor(n / 3))).join('');
  return `${head}… (${n} characters)`;
}

/** Shorten a non-secret descriptive value (metadata, file names) for display. */
export function shorten(value: string, max = 60): string {
  const v = value.replace(/\s+/g, ' ').trim();
  return [...v].length > max ? `${[...v].slice(0, max - 1).join('')}…` : v;
}
