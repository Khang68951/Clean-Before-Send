import { describe, expect, it } from 'vitest';
import type { Report } from '../../src/engine/types';

describe('Report type', () => {
  it('always carries a notChecked list', () => {
    const r: Report = { fileName: 'a.pdf', fileType: 'pdf', findings: [], checkedAt: new Date().toISOString(), notChecked: [] };
    expect(Array.isArray(r.notChecked)).toBe(true);
  });
});
