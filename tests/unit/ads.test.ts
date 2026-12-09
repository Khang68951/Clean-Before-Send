import { describe, expect, it } from 'vitest';
import { adsConfig } from '../../src/data/ads';
import { AD_HOSTS, buildCsp } from '../../scripts/csp.mjs';

const FULL = {
  PUBLIC_ADSENSE_CLIENT: 'ca-pub-1234567890123456',
  PUBLIC_ADSENSE_SLOT_REPORT: '1111111111',
  PUBLIC_ADSENSE_SLOT_CONTENT: '2222222222',
};

describe('adsConfig', () => {
  it('is off when nothing is set', () => {
    expect(adsConfig({})).toBeNull();
    expect(adsConfig({ PUBLIC_ADSENSE_CLIENT: '  ' })).toBeNull();
  });

  it('reads a complete, valid setup', () => {
    expect(adsConfig(FULL)).toEqual({ client: 'ca-pub-1234567890123456', slots: { report: '1111111111', content: '2222222222' } });
  });

  it('with only the client id, the site is verified but shows no ads', () => {
    expect(adsConfig({ PUBLIC_ADSENSE_CLIENT: FULL.PUBLIC_ADSENSE_CLIENT })).toEqual({ client: FULL.PUBLIC_ADSENSE_CLIENT, slots: null });
  });

  it('refuses a half-finished setup instead of silently showing fewer ads', () => {
    expect(() => adsConfig({ ...FULL, PUBLIC_ADSENSE_SLOT_CONTENT: '' })).toThrow(/SLOT_CONTENT/);
    expect(() => adsConfig({ PUBLIC_ADSENSE_SLOT_REPORT: '1111111111', PUBLIC_ADSENSE_SLOT_CONTENT: '2222222222' })).toThrow(/CLIENT/);
  });

  it('refuses malformed ids', () => {
    expect(() => adsConfig({ ...FULL, PUBLIC_ADSENSE_CLIENT: 'pub-1234567890123456' })).toThrow(/ca-pub-/);
    expect(() => adsConfig({ ...FULL, PUBLIC_ADSENSE_SLOT_CONTENT: '22<script>' })).toThrow(/SLOT_CONTENT/);
  });
});

describe('buildCsp', () => {
  it('without ads, nothing can be sent or loaded from other sites', () => {
    const csp = buildCsp({ styleHashes: ["'sha256-abc'"], ads: false });
    expect(csp).toContain("connect-src 'self';");
    expect(csp).toContain("script-src 'self' 'wasm-unsafe-eval';");
    expect(csp).toContain("frame-src 'none'");
    expect(csp).toContain("style-src 'self' 'sha256-abc'");
    expect(csp).not.toMatch(/https:/);
    expect(csp).not.toContain('unsafe-inline');
  });

  it('with ads, only Google ad hosts are added, and eval stays off', () => {
    const csp = buildCsp({ styleHashes: ["'sha256-abc'"], ads: true });
    for (const host of AD_HOSTS) expect(csp).toContain(host);
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("form-action 'none'");
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-(eval|inline)'/);
    expect(csp).not.toMatch(/connect-src[^;]* https:(;| )/);
  });
});
