// @ts-check
import { defineConfig } from 'astro/config';

// SITE_URL is a placeholder until the user buys a domain (see PROGRESS.md).
export default defineConfig({
  site: process.env.SITE_URL ?? 'https://example.com',
  output: 'static',
  trailingSlash: 'never',
  build: { format: 'file' },
});
