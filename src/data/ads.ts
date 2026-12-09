// Ad settings come from build-time environment variables (Cloudflare Pages):
//
//   PUBLIC_ADSENSE_CLIENT        ca-pub-1234567890123456
//   PUBLIC_ADSENSE_SLOT_REPORT   ad unit id for the slot under the report
//   PUBLIC_ADSENSE_SLOT_CONTENT  ad unit id for the slot at the end of guide pages
//
// Nothing set          → no ads; the site loads nothing from other servers.
// Only the client set  → "verify" step: the AdSense meta tag and ads.txt are added
//                        so Google can review the site, but no ad code is loaded.
// All three set        → ads are shown.

export interface AdsConfig {
  client: string;
  /** null while the site is only being verified. */
  slots: { report: string; content: string } | null;
}

export type AdPlace = 'report' | 'content';

type Env = Record<string, string | boolean | undefined>;

const CLIENT = /^ca-pub-\d{16}$/;
const SLOT = /^\d{6,12}$/;

/** Returns the ad settings, null when ads are off, and throws when they are malformed. */
export function adsConfig(env: Env): AdsConfig | null {
  const client = String(env.PUBLIC_ADSENSE_CLIENT ?? '').trim();
  const report = String(env.PUBLIC_ADSENSE_SLOT_REPORT ?? '').trim();
  const content = String(env.PUBLIC_ADSENSE_SLOT_CONTENT ?? '').trim();
  if (!client && !report && !content) return null;

  const problems: string[] = [];
  if (!CLIENT.test(client)) problems.push('PUBLIC_ADSENSE_CLIENT must look like ca-pub-1234567890123456');
  if (report || content) {
    if (!SLOT.test(report)) problems.push('PUBLIC_ADSENSE_SLOT_REPORT must be the numeric ad unit id');
    if (!SLOT.test(content)) problems.push('PUBLIC_ADSENSE_SLOT_CONTENT must be the numeric ad unit id');
  }
  if (problems.length) throw new Error(`Ad settings are wrong: ${problems.join('; ')}.`);
  return { client, slots: report ? { report, content } : null };
}

export const ADS = adsConfig(import.meta.env);

/** True only when ad units are actually shown (not during the verify step). */
export const SHOW_ADS = Boolean(ADS?.slots);

/** Google's page that every AdSense site must link from its privacy policy. */
export const GOOGLE_PARTNER_SITES = 'https://policies.google.com/technologies/partner-sites';
