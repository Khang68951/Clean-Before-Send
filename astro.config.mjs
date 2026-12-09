// @ts-check
import { defineConfig } from 'astro/config';

// The production address. Canonical URLs, hreflang, structured data and the sitemap
// are all built from it. SITE_URL can override it (for example for a staging copy).
const SITE = 'https://cleanbeforesend.com';
const site = process.env.SITE_URL || SITE;
if (!/^https:\/\/[a-z0-9.-]+$/.test(site)) {
  throw new Error(`SITE_URL must be an https origin without a trailing slash, got "${site}".`);
}

export default defineConfig({
  site,
  output: 'static',
  // Tests build a second copy with ads turned on into another folder (scripts/build-ads-test.mjs).
  outDir: process.env.ASTRO_OUT_DIR ?? './dist',
  trailingSlash: 'never',
  build: { format: 'file' },
});
