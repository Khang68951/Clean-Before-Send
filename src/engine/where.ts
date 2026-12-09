import type { FindingLocation } from './types';

/** "Page 2", "Slide 3", "Sheet Budget": where a finding is, in plain words. */
export function whereText(loc: FindingLocation | undefined): string {
  if (!loc) return '';
  return [loc.page ? `Page ${loc.page}` : '', loc.slide ? `Slide ${loc.slide}` : '', loc.sheet ? `Sheet "${loc.sheet}"` : ''].filter(Boolean).join(', ');
}
