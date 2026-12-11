import { describe, expect, it } from 'vitest';
import { analyzeText } from '../../src/engine/text/analyze';
import { compareAfterClean } from '../../src/engine/verify';
import type { Finding, Report } from '../../src/engine/types';

const finding = (id: string, fixable: boolean): Finding => ({ id, severity: 'high', title: `${id} title`, explanation: '', fixable });
const report = (...findings: Finding[]): Report => ({ fileName: 'x', fileType: 'docx', checkedAt: '', notChecked: [], findings });

describe('compareAfterClean', () => {
  it('confirms removed items and reports what is still there', () => {
    const before = report(finding('docx.comments', true), finding('docx.metadata.author', true), finding('docx.hidden-text', false));
    const after = report(finding('docx.metadata.author', true), finding('docx.hidden-text', false));
    expect(compareAfterClean(before, after, false)).toEqual({
      removed: ['docx.comments title'],
      stillThere: ['docx.metadata.author title'],
      leftForYou: 1,
    });
  });
  it('counts tracked changes as meant to go only when the user accepted them', () => {
    const before = report(finding('docx.tracked-changes', false));
    const after = report();
    expect(compareAfterClean(before, after, true).removed).toEqual(['docx.tracked-changes title']);
    expect(compareAfterClean(before, after, false).removed).toEqual([]);
  });
  it('counts new findings in the copy as left for the user, not as removed', () => {
    const r = compareAfterClean(report(), report(finding('pdf.metadata.producer', true)), false);
    expect(r).toEqual({ removed: [], stillThere: [], leftForYou: 1 });
  });
});

describe('text files: invisible characters', () => {
  it('are fixable by the clean copy; secrets are not', () => {
    const r = analyzeText('token=Abc123xyz9\u200B and \u202Eexe', 'notes.txt');
    expect(r.findings.find((f) => f.id === 'text.hidden-characters')?.fixable).toBe(true);
    expect(r.findings.find((f) => f.id === 'text.hidden-control-characters')?.fixable).toBe(true);
    expect(r.findings.find((f) => f.id === 'secret.password')?.fixable).toBe(false);
  });
});
