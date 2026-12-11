/**
 * After a clean copy is made, it is checked again with the same rules.
 * This compares the two reports: every item the clean copy was meant to remove is either
 * confirmed gone, or reported as still there. Nothing is assumed.
 */
import type { Report } from './types';

export interface CleanCheck {
  /** Titles of items the clean copy was meant to remove and that are gone. */
  removed: string[];
  /** Titles of items the clean copy was meant to remove but that the new check still finds. */
  stillThere: string[];
  /** How many findings in the clean copy the user still has to fix by hand. */
  leftForYou: number;
}

export function compareAfterClean(before: Report, after: Report, acceptTrackedChanges: boolean): CleanCheck {
  const meantToGo = before.findings.filter((f) => f.fixable || (acceptTrackedChanges && f.id === 'docx.tracked-changes'));
  const afterIds = new Set(after.findings.map((f) => f.id));
  const meantIds = new Set(meantToGo.map((f) => f.id));
  return {
    removed: meantToGo.filter((f) => !afterIds.has(f.id)).map((f) => f.title),
    stillThere: meantToGo.filter((f) => afterIds.has(f.id)).map((f) => f.title),
    leftForYou: after.findings.filter((f) => !meantIds.has(f.id)).length,
  };
}
