/**
 * Profiles: where the file is going. The checks are the same; the profile only changes
 * how serious each finding is, by fixed rules (no guessing).
 */
import type { Report, Severity } from './types';

export type ProfileId = 'general' | 'legal' | 'recruiting' | 'finance' | 'ai' | 'public';

export interface Profile {
  id: ProfileId;
  label: string;
  /** One sentence shown with the report. */
  focus: string;
  /** First matching rule wins. Findings with no rule keep their normal severity. */
  rules: [RegExp, Severity][];
}

const HIDDEN = /\.(tracked-changes|comments|speaker-notes|hidden-[a-z-]+|very-hidden-sheets|text-under-box|redaction-not-applied|white-text|invisible-text|tiny-text|off-slide|text-off-page)$/;
const CONTACT = /^pii\.(email|phone)$/;

export const PROFILES: Profile[] = [
  {
    id: 'general',
    label: 'General check',
    focus: 'Normal settings for any file.',
    rules: [],
  },
  {
    id: 'legal',
    label: 'Sending to opposing counsel or a court',
    focus: 'Hidden text, edit history, comments and personal ID numbers count as high risk.',
    rules: [
      [HIDDEN, 'high'],
      [/\.metadata\.custom$|embedded-files$|pivot-cache$|edit-history$/, 'high'],
      [CONTACT, 'medium'],
      [/\.metadata\.(author|company|template-path|title)$|folder-path$|local-links$|field-paths$|external-links$/, 'medium'],
    ],
  },
  {
    id: 'recruiting',
    label: 'Sending a candidate profile to a client',
    focus: 'Contact details count as high risk, so the client cannot reach the candidate without you. Comments and notes do too.',
    rules: [
      [CONTACT, 'high'],
      [HIDDEN, 'high'],
      [/\.metadata\.(title|custom)$/, 'medium'],
    ],
  },
  {
    id: 'finance',
    label: 'Sharing financials outside the company',
    focus: 'Hidden sheets, rows, source data, links to other files and comments count as high risk.',
    rules: [
      [HIDDEN, 'high'],
      [/pivot-cache$|external-links$|data-connections$|embedded-files$|hidden-slides$/, 'high'],
      [/named-ranges$|\.metadata\.custom$|folder-path$/, 'medium'],
    ],
  },
  {
    id: 'ai',
    label: 'Pasting into an AI chatbot',
    focus: 'AI tools read everything in the file, even hidden text, comments and notes. Secrets and personal details count as high risk.',
    rules: [
      [HIDDEN, 'high'],
      [/^(secret|pii)\.(?!email|phone)/, 'high'],
      [CONTACT, 'medium'],
    ],
  },
  {
    id: 'public',
    label: 'Posting publicly',
    focus: 'Anyone can download the file. Location, names, contact details and hidden content count as high risk.',
    rules: [
      [/^image\.(gps|place-names|thumbnail)$/, 'high'],
      [HIDDEN, 'high'],
      [/\.metadata\.author$|^image\.owner$/, 'high'],
      [CONTACT, 'medium'],
      [/^image\.device$|folder-path$|local-links$/, 'medium'],
    ],
  },
];

export function profileById(id: string | undefined): Profile {
  return PROFILES.find((p) => p.id === id) ?? (PROFILES[0] as Profile);
}

/** A copy of the report with severities set for the profile. The base report is not changed. */
export function applyProfile(base: Report, id: string | undefined): Report {
  const profile = profileById(id);
  return {
    ...base,
    profile: profile.id === 'general' ? undefined : profile.label,
    findings: base.findings.map((f) => {
      const rule = profile.rules.find(([re]) => re.test(f.id));
      return rule ? { ...f, severity: rule[1] } : { ...f };
    }),
  };
}
