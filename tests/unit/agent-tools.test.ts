import { describe, expect, it } from 'vitest';
import { parseDestination, summarizeReport } from '../../src/scripts/agent-tools';
import type { Report } from '../../src/engine/types';

const REPORT: Report = {
  fileName: 'secret-plans.docx',
  fileType: 'docx',
  checkedAt: '2026-12-10T00:00:00Z',
  profile: 'Sending to opposing counsel or a court',
  notChecked: ['Text inside pictures'],
  findings: [
    { id: 'docx.tracked-changes', severity: 'high', title: '3 tracked changes', explanation: 'Deleted text is still in the file.', location: { page: 2 }, evidence: 'Cli… (20 characters)', fixable: false },
    { id: 'docx.metadata.author', severity: 'info', title: 'Author name', explanation: 'The file names its author.', fixable: true },
  ],
};

describe('summarizeReport', () => {
  it('keeps what an agent needs, counts severities and adds the honesty reminder', () => {
    const s = summarizeReport(REPORT);
    expect(s.counts).toEqual({ high: 1, medium: 0, info: 1 });
    expect(s.checkedFor).toBe('Sending to opposing counsel or a court');
    expect(s.findings[0]).toEqual({ id: 'docx.tracked-changes', severity: 'high', title: '3 tracked changes', explanation: 'Deleted text is still in the file.', where: 'Page 2', evidence: 'Cli… (20 characters)' });
    expect(s.findings[1]).not.toHaveProperty('where');
    expect(s.notChecked).toEqual(['Text inside pictures']);
    expect(s.reminder).toMatch(/cannot promise/);
  });

  it('never includes the file name', () => {
    expect(JSON.stringify(summarizeReport(REPORT))).not.toContain('secret-plans');
  });

  it('names the general profile when none was set', () => {
    expect(summarizeReport({ ...REPORT, profile: undefined }).checkedFor).toBe('General check');
  });
});

describe('parseDestination', () => {
  it('accepts known destinations and defaults to general', () => {
    expect(parseDestination('legal')).toBe('legal');
    expect(parseDestination(undefined)).toBe('general');
  });
  it('rejects anything else', () => {
    expect(parseDestination('moon')).toBeNull();
    expect(parseDestination(3)).toBeNull();
  });
});
