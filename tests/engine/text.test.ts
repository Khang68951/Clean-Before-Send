import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { decodeText } from '../../src/engine/detect';
import { analyzeText } from '../../src/engine/text/analyze';
import { applyProfile, PROFILES } from '../../src/engine/profiles';
import type { Report } from '../../src/engine/types';

const load = (n: string) => new Uint8Array(readFileSync(new URL(`../fixtures/${n}`, import.meta.url)));
const check = (n: string): Report => analyzeText(decodeText(load(n)) ?? '', n);
const ids = (r: Report) => r.findings.map((f) => f.id);

describe('text files: clean', () => {
  it.each(['text-clean.txt', 'text-clean-config.txt', 'text-clean-numbers.csv'])('%s has no findings', (n) => {
    expect(check(n).findings).toEqual([]);
  });
});

describe('text files: bad', () => {
  it.each([
    ['text-api-keys.txt', 'secret.api-key'],
    ['text-private-key.pem', 'secret.private-key'],
    ['text-password.txt', 'secret.password'],
    ['text-card.csv', 'pii.card'],
    ['text-jwt.log', 'secret.jwt'],
    ['text-contacts.txt', 'pii.email'],
  ])('%s -> %s', (n, id) => {
    expect(ids(check(n))).toContain(id);
  });
  it('finds every ID number type in one file', () => {
    expect(ids(check('text-ids.txt')).sort()).toEqual(['pii.au-tfn', 'pii.ca-sin', 'pii.ie-pps', 'pii.nz-ird', 'pii.uk-ni', 'pii.us-ssn']);
  });
});

describe('decodeText', () => {
  it('accepts UTF-8 and UTF-16, rejects binary', () => {
    expect(decodeText(new TextEncoder().encode('héllo'))).toBe('héllo');
    expect(decodeText(new Uint8Array([0xff, 0xfe, 0x68, 0, 0x69, 0]))).toBe('hi');
    expect(decodeText(new Uint8Array([0x68, 0, 0x01, 0xff]))).toBeNull();
    expect(decodeText(new Uint8Array([0xc3, 0x28]))).toBeNull();
  });
});

describe('profiles', () => {
  const base: Report = {
    fileName: 'x',
    fileType: 'docx',
    checkedAt: '',
    notChecked: [],
    findings: [
      { id: 'pii.email', severity: 'info', title: '', explanation: '', fixable: false },
      { id: 'docx.comments', severity: 'high', title: '', explanation: '', fixable: true },
      { id: 'xlsx.hidden-rows-cols', severity: 'medium', title: '', explanation: '', fixable: false },
      { id: 'image.device', severity: 'info', title: '', explanation: '', fixable: true },
    ],
  };
  const sev = (r: Report, id: string) => r.findings.find((f) => f.id === id)?.severity;

  it('general keeps the normal severities and sets no label', () => {
    const r = applyProfile(base, 'general');
    expect(r.findings).toEqual(base.findings);
    expect(r.profile).toBeUndefined();
  });
  it('recruiting makes contact details high risk', () => {
    expect(sev(applyProfile(base, 'recruiting'), 'pii.email')).toBe('high');
  });
  it('finance makes hidden rows high risk', () => {
    expect(sev(applyProfile(base, 'finance'), 'xlsx.hidden-rows-cols')).toBe('high');
  });
  it('posting publicly makes the camera model worth checking', () => {
    expect(sev(applyProfile(base, 'public'), 'image.device')).toBe('medium');
  });
  it('never changes the base report, and every profile has a label', () => {
    for (const p of PROFILES) {
      applyProfile(base, p.id);
      expect(p.label.length).toBeGreaterThan(5);
    }
    expect(sev(base, 'pii.email')).toBe('info');
  });
  it('an unknown profile falls back to general', () => {
    expect(applyProfile(base, 'nope').findings).toEqual(base.findings);
  });
});
