import type { Report } from '../types';
import { MAX_SCAN_CHARS, SCAN_NOT_CHECKED, scanText } from './scan';

export const TEXT_NOT_CHECKED = [
  SCAN_NOT_CHECKED,
  'Names, addresses and other personal details without a fixed format',
  'Whether the text itself is confidential',
];

/** Plain text files (.txt, .csv, .log, .json, .env, code): scan for secrets and ID numbers. */
export function analyzeText(text: string, fileName: string): Report {
  const report: Report = {
    fileName,
    fileType: 'text',
    findings: [],
    checkedAt: new Date().toISOString(),
    notChecked: [...TEXT_NOT_CHECKED],
  };
  if (text.length > MAX_SCAN_CHARS) report.notChecked.unshift(`Text after the first ${MAX_SCAN_CHARS.toLocaleString('en-US')} characters`);
  // In a text file, the clean copy can remove invisible characters (people cannot delete what they cannot see).
  report.findings.push(...scanText([{ text }]).map((f) => (f.id.startsWith('text.hidden-') ? { ...f, fixable: true } : f)));
  return report;
}
