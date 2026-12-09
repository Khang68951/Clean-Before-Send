// @ts-check
import { defineConfig } from 'astro/config';

// SITE_URL is the production origin, e.g. https://example.org. Canonical URLs, hreflang,
// structured data and the sitemap are all built from it. Until the domain exists we fall
// back to a placeholder, and a deploy build (DEPLOY=1) refuses to run without it.
const site = process.env.SITE_URL;
if (!site) {
  if (process.env.DEPLOY === '1') {
    throw new Error('SITE_URL must be set for a deploy build. Canonical URLs and the sitemap depend on it.');
  }
  console.warn('[pre-send-check] SITE_URL is not set: canonical URLs and the sitemap will use https://example.com.');
}

export default defineConfig({
  site: site ?? 'https://example.com',
  output: 'static',
  // Tests build a second copy with ads turned on into another folder (scripts/build-ads-test.mjs).
  outDir: process.env.ASTRO_OUT_DIR ?? './dist',
  trailingSlash: 'never',
  build: { format: 'file' },
});
