/**
 * Site-wide facts and the list of task pages. Used for navigation, related links,
 * the sitemap and structured data.
 */
import type { ProfileId } from '../engine/profiles';

export const SITE_NAME = 'Clean Before Send';

/** Date the page content was last checked by hand. */
export const CONTENT_UPDATED = '2026-12-12';

export interface ToolPageInfo {
  slug: string;
  /** Short name for links and breadcrumbs. */
  name: string;
  /** One line for "related tools" lists. */
  blurb: string;
  profile: ProfileId;
}

export const TOOL_PAGES: ToolPageInfo[] = [
  {
    slug: 'check-pdf-redaction',
    name: 'Check a PDF redaction',
    blurb: 'See if text under black boxes can still be copied.',
    profile: 'legal',
  },
  {
    slug: 'remove-pdf-metadata',
    name: 'Remove PDF metadata',
    blurb: 'Find and remove author names and hidden details in a PDF.',
    profile: 'general',
  },
  {
    slug: 'remove-tracked-changes-and-comments',
    name: 'Remove tracked changes and comments',
    blurb: 'Clean a Word file of edits, comments and author names.',
    profile: 'legal',
  },
  {
    slug: 'find-hidden-sheets-excel',
    name: 'Find hidden sheets in Excel',
    blurb: 'Find hidden sheets, rows, columns and links in a workbook.',
    profile: 'finance',
  },
  {
    slug: 'remove-location-from-photo',
    name: 'Remove location from a photo',
    blurb: 'Remove GPS, camera and other details from pictures.',
    profile: 'public',
  },
  {
    slug: 'remove-location-from-video',
    name: 'Remove location from a video',
    blurb: 'Remove GPS, camera and app details from MP4 and MOV videos.',
    profile: 'public',
  },
  {
    slug: 'scan-text-for-secrets',
    name: 'Scan text for secrets',
    blurb: 'Find passwords, API keys and ID numbers before you share.',
    profile: 'ai',
  },
];

export const INFO_PAGES = [
  { slug: 'how-it-works', name: 'How it works' },
  { slug: 'about', name: 'About' },
  { slug: 'privacy', name: 'Privacy' },
  { slug: 'terms', name: 'Terms' },
];

export function toolPage(slug: string): ToolPageInfo {
  const p = TOOL_PAGES.find((t) => t.slug === slug);
  if (!p) throw new Error(`Unknown tool page ${slug}`);
  return p;
}
