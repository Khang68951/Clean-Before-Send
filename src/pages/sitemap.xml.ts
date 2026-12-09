import type { APIRoute } from 'astro';
import { CONTENT_UPDATED, INFO_PAGES, TOOL_PAGES } from '../data/site';

/** Every indexable page. The 404 page is left out on purpose. */
export const GET: APIRoute = ({ site }) => {
  const paths = ['/', ...TOOL_PAGES.map((t) => `/${t.slug}`), ...INFO_PAGES.map((p) => `/${p.slug}`)];
  const urls = paths
    .map((p) => `  <url>\n    <loc>${new URL(p, site).href}</loc>\n    <lastmod>${CONTENT_UPDATED}</lastmod>\n  </url>`)
    .join('\n');
  const body = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
  return new Response(body, { headers: { 'Content-Type': 'application/xml; charset=utf-8' } });
};
