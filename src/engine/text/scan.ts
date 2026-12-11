/**
 * Rule-based scan for secrets and personal ID numbers in text.
 * Every pattern has a validator (checksum, known prefix or nearby label) to avoid false alarms.
 * Reports only show masked values.
 */
import type { Finding, FindingLocation, Severity } from '../types';
import { maskToken, shorten } from '../mask';

export interface TextChunk {
  text: string;
  location?: FindingLocation;
}

interface Match {
  /** Start and end in the chunk text, used to stop weaker patterns reporting the same digits twice. */
  start: number;
  end: number;
  /** What the report shows. Never the full value. */
  shown: string;
}

interface Detector {
  id: string;
  severity: Severity;
  title: string;
  explanation: string;
  find: (text: string) => Match[];
}

/** Scan at most this much text per file, so a huge file cannot freeze the checker. */
export const MAX_SCAN_CHARS = 5_000_000;
const MAX_EXAMPLES = 3;

// ---------- helpers ----------

export function digitsOf(s: string): string {
  return s.replace(/\D/g, '');
}

export function luhnValid(digits: string): boolean {
  if (!/^\d+$/.test(digits)) return false;
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = Number(digits[i]);
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
}

function allSame(digits: string): boolean {
  return /^(\d)\1*$/.test(digits);
}

/** True if a label like "TFN" appears shortly before the match. */
function labelBefore(text: string, index: number, label: RegExp, window = 40): boolean {
  const before = text.slice(Math.max(0, index - window), index);
  // Only the same line counts, so a label on the line above does not apply.
  return label.test(before.slice(before.lastIndexOf('\n') + 1));
}

function each(text: string, re: RegExp, fn: (m: RegExpExecArray) => Match | null): Match[] {
  const out: Match[] = [];
  for (const m of text.matchAll(re)) {
    const r = fn(m);
    if (r) out.push(r);
  }
  return out;
}

function span(m: RegExpExecArray, shown: string): Match {
  return { start: m.index, end: m.index + m[0].length, shown };
}

function lastDigits(digits: string, n: number): string {
  return `…${digits.slice(-n)}`;
}

// ---------- validators ----------

/** Card brands by prefix (IIN) and length. */
export function looksLikeCard(digits: string): boolean {
  const n = digits.length;
  if (n < 13 || n > 19 || allSame(digits) || !luhnValid(digits)) return false;
  const p2 = Number(digits.slice(0, 2));
  const p4 = Number(digits.slice(0, 4));
  if (digits[0] === '4') return n === 13 || n === 16 || n === 19; // Visa
  if (p2 >= 51 && p2 <= 55) return n === 16; // Mastercard
  if (p4 >= 2221 && p4 <= 2720) return n === 16; // Mastercard 2-series
  if (p2 === 34 || p2 === 37) return n === 15; // Amex
  if (p4 === 6011 || p2 === 65) return n >= 16; // Discover
  if (p2 === 35) return n >= 16; // JCB
  if (p2 === 36 || p2 === 38 || (p2 === 30 && Number(digits[2]) <= 5)) return n === 14 || n === 16; // Diners
  return false;
}

/** US SSN rules: area not 000, 666 or 900-999; group not 00; serial not 0000. */
export function validSsn(area: string, group: string, serial: string): boolean {
  const a = Number(area);
  return a !== 0 && a !== 666 && a < 900 && group !== '00' && serial !== '0000';
}

/** UK National Insurance number prefix rules (HMRC). */
export function validNino(prefix: string): boolean {
  if (!/^[A-CEGHJ-PR-TW-Z][A-CEGHJ-NPR-TW-Z]$/.test(prefix)) return false;
  return !['BG', 'GB', 'KN', 'NK', 'NT', 'TN', 'ZZ'].includes(prefix);
}

/** Canadian SIN: Luhn, and the first digit is never 0 or 8. */
export function validSin(digits: string): boolean {
  return digits.length === 9 && !['0', '8'].includes(digits[0] ?? '0') && luhnValid(digits);
}

/** Australian TFN: weighted sum mod 11 (8 or 9 digits). */
export function validTfn(digits: string): boolean {
  const weights = digits.length === 9 ? [1, 4, 3, 7, 5, 8, 6, 9, 10] : digits.length === 8 ? [10, 7, 8, 4, 6, 3, 5, 1] : null;
  if (!weights || allSame(digits)) return false;
  const sum = weights.reduce((s, w, i) => s + w * Number(digits[i]), 0);
  return sum % 11 === 0;
}

/** New Zealand IRD number check digit (Inland Revenue algorithm). */
export function validIrd(raw: string): boolean {
  const d = raw.length === 8 ? `0${raw}` : raw;
  if (!/^\d{9}$/.test(d)) return false;
  const n = Number(d);
  if (n <= 10_000_000 || n >= 150_000_000) return false;
  const base = d.slice(0, 8).split('').map(Number);
  const check = Number(d[8]);
  const calc = (w: number[]): number => {
    const r = base.reduce((s, x, i) => s + x * (w[i] ?? 0), 0) % 11;
    return r === 0 ? 0 : 11 - r;
  };
  let c = calc([3, 2, 7, 6, 5, 4, 3, 2]);
  if (c === 10) c = calc([7, 4, 3, 2, 5, 2, 7, 6]);
  return c !== 10 && c === check;
}

/** Irish PPS number: 7 digits, a check letter, and an optional second letter. */
export function validPps(digits: string, check: string, second: string): boolean {
  if (allSame(digits)) return false;
  let sum = digits.split('').reduce((s, x, i) => s + Number(x) * (8 - i), 0);
  if (second && second !== 'W') sum += (second.charCodeAt(0) - 64) * 9;
  const r = sum % 23;
  return check === (r === 0 ? 'W' : String.fromCharCode(64 + r));
}

/** IBAN length per country (SWIFT IBAN registry). Unknown countries are not reported. */
const IBAN_LENGTHS: Record<string, number> = {
  AD: 24, AE: 23, AL: 28, AT: 20, AZ: 28, BA: 20, BE: 16, BG: 22, BH: 22, BR: 29, BY: 28, CH: 21, CR: 22, CY: 28,
  CZ: 24, DE: 22, DK: 18, DO: 28, EE: 20, EG: 29, ES: 24, FI: 18, FO: 18, FR: 27, GB: 22, GE: 22, GI: 23, GL: 18,
  GR: 27, GT: 28, HR: 21, HU: 28, IE: 22, IL: 23, IQ: 23, IS: 26, IT: 27, JO: 30, KW: 30, KZ: 20, LB: 28, LC: 32,
  LI: 21, LT: 20, LU: 20, LV: 21, MC: 27, MD: 24, ME: 22, MK: 19, MR: 27, MT: 31, MU: 30, NL: 18, NO: 15, PK: 24,
  PL: 28, PS: 29, PT: 25, QA: 29, RO: 24, RS: 22, SA: 24, SC: 31, SE: 24, SI: 19, SK: 24, SM: 27, ST: 25, SV: 28,
  TL: 23, TN: 24, TR: 26, UA: 29, VA: 22, VG: 24, XK: 20,
};

/** IBAN check: known country and length, and the ISO 7064 MOD 97-10 checksum. Input has no spaces. */
export function validIban(iban: string): boolean {
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]+$/.test(iban) || IBAN_LENGTHS[iban.slice(0, 2)] !== iban.length) return false;
  let rest = 0;
  for (const ch of iban.slice(4) + iban.slice(0, 4)) {
    const v = ch <= '9' ? ch : String(ch.charCodeAt(0) - 55);
    for (const d of v) rest = (rest * 10 + Number(d)) % 97;
  }
  return rest === 1;
}

/** Find an IBAN at the start of a match that may run on into the next word, e.g. "DE89 3704 … 00 BIC". */
function ibanSpan(raw: string): { iban: string; length: number } | null {
  const want = IBAN_LENGTHS[raw.slice(0, 2)];
  if (!want) return null;
  let iban = '';
  let i = 0;
  for (; i < raw.length && iban.length < want; i++) if (raw[i] !== ' ') iban += raw[i];
  if (iban.length !== want || !validIban(iban)) return null;
  // The IBAN must end at a word edge, not in the middle of the next group.
  if (/[A-Z0-9]/.test(raw[i] ?? '')) return null;
  return { iban, length: i };
}

/** Characters that change how text looks or hide text: right-to-left overrides and Unicode "tag" letters. */
const CONTROL_CHARS = /[\u202A-\u202E\u2066-\u2069]|[\u{E0000}-\u{E007F}]/gu;
/** Characters with no width: zero-width space, word joiner, invisible separator, Mongolian vowel separator, BOM inside text. */
const ZERO_WIDTH = /[\u200B\u2060-\u2064\u180E]|(?<!^)\uFEFF/gu;
/** Flag emoji for England, Scotland and Wales use tag letters on purpose. */
const TAG_FLAG = /\u{1F3F4}[\u{E0020}-\u{E007E}]+\u{E007F}/gu;
const ANY_INVISIBLE = /[\u200B\u2060-\u2064\u180E\uFEFF\u202A-\u202E\u2066-\u2069]|[\u{E0000}-\u{E007F}]/u;

const CHAR_NAMES: Record<number, string> = {
  0x200b: 'zero-width space', 0x2060: 'word joiner', 0x2061: 'invisible function', 0x2062: 'invisible times',
  0x2063: 'invisible separator', 0x2064: 'invisible plus', 0x180e: 'Mongolian vowel separator', 0xfeff: 'zero-width no-break space',
  0x202a: 'left-to-right embedding', 0x202b: 'right-to-left embedding', 0x202c: 'pop directional formatting',
  0x202d: 'left-to-right override', 0x202e: 'right-to-left override', 0x2066: 'left-to-right isolate',
  0x2067: 'right-to-left isolate', 0x2068: 'first strong isolate', 0x2069: 'pop directional isolate',
};

function charName(ch: string): string {
  const cp = ch.codePointAt(0) ?? 0;
  const hex = `U+${cp.toString(16).toUpperCase().padStart(4, '0')}`;
  if (cp >= 0xe0000 && cp <= 0xe007f) return `hidden tag letter (U+E00xx)`;
  return `${CHAR_NAMES[cp] ?? 'invisible character'} (${hex})`;
}

function invisibleMatches(text: string, re: RegExp): Match[] {
  // Blank out flag emoji (same length, so positions stay right) before looking for tag letters.
  const t = text.replace(TAG_FLAG, (m) => ' '.repeat(m.length));
  return [...t.matchAll(re)].map((m) => ({ start: m.index, end: m.index + m[0].length, shown: charName(m[0]) }));
}

/** Remove every invisible character the scan reports, keeping flag emoji intact. Used for clean copies of text files. */
export function stripInvisible(text: string): string {
  const re = new RegExp(`(${TAG_FLAG.source})|${CONTROL_CHARS.source}|${ZERO_WIDTH.source}`, 'gu');
  return text.replace(re, (m, flag: string | undefined) => flag ?? '');
}

function isJwt(token: string): boolean {
  const head = token.split('.')[0] ?? '';
  try {
    const json = atob(head.replace(/-/g, '+').replace(/_/g, '/'));
    return /"alg"\s*:/.test(json);
  } catch {
    return false;
  }
}

const PLACEHOLDER = /^(<.*>|\{\{.*\}\}|\$\{.*\}|%.*%|\*+|x+|•+|\.{2,}|_+|-+|null|none|undefined|required|optional|example|placeholder|redacted|hidden|changeme|password|secret|your.*|process\.env.*|os\.environ.*|env\(.*)$/i;

function strongValue(v: string): boolean {
  if (v.length < 6 || PLACEHOLDER.test(v)) return false;
  return /\d/.test(v) || /[^A-Za-z0-9]/.test(v) || (/[a-z]/.test(v) && /[A-Z]/.test(v));
}

// ---------- detectors ----------

const API_KEYS: { name: string; re: RegExp }[] = [
  { name: 'AWS access key', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { name: 'GitHub token', re: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})\b/g },
  { name: 'Slack token', re: /\bxox[abprs]-[A-Za-z0-9-]{10,}/g },
  { name: 'Stripe key', re: /\b[rs]k_live_[A-Za-z0-9]{16,}\b/g },
  { name: 'Google API key', re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { name: 'Anthropic key', re: /\bsk-ant-[A-Za-z0-9_-]{20,}/g },
  { name: 'OpenAI key', re: /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{32,}/g },
  { name: 'npm token', re: /\bnpm_[A-Za-z0-9]{36}\b/g },
  { name: 'SendGrid key', re: /\bSG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}\b/g },
];

export const DETECTORS: Detector[] = [
  {
    id: 'secret.private-key',
    severity: 'high',
    title: 'A private key',
    explanation: 'A private key works like a master password. Anyone who has it can log in or sign as you. Remove it and make a new key.',
    find: (t) => each(t, /-----BEGIN ((?:RSA|EC|DSA|OPENSSH|PGP|ENCRYPTED) )?PRIVATE KEY(?: BLOCK)?-----/g, (m) => span(m, m[0])),
  },
  {
    id: 'secret.api-key',
    severity: 'high',
    title: 'API keys or access tokens',
    explanation: 'These keys give access to paid services or private data. Remove them, and turn the key off in the service, because it may already be copied.',
    find: (t) => API_KEYS.flatMap((k) => each(t, k.re, (m) => span(m, `${k.name} ${maskToken(m[0])}`))),
  },
  {
    id: 'secret.jwt',
    severity: 'high',
    title: 'A login token (JWT)',
    explanation: 'This looks like a login token. While it is valid, anyone who has it can act as the user it belongs to.',
    find: (t) => each(t, /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, (m) => (isJwt(m[0]) ? span(m, maskToken(m[0])) : null)),
  },
  {
    id: 'secret.password',
    severity: 'high',
    title: 'A password written in the text',
    explanation: 'The text has a password or secret written next to its name. Remove it and change the password.',
    find: (t) =>
      each(
        t,
        /(?<![A-Za-z0-9])([A-Za-z0-9_.-]*(?:password|passwd|passcode|pwd|secret|token|api[_-]?key|apikey)[A-Za-z0-9_.-]*)["']?[ \t]*(?:[:=]|\bis\b)[ \t]*["']?([^\s"'<>,;]{6,})/gi,
        (m) => {
          const name = m[1] ?? '';
          const value = m[2] ?? '';
          if (!strongValue(value)) return null;
          return span(m, `${shorten(name, 24)}: ${value.slice(0, 1)}… (${[...value].length} characters)`);
        },
      ),
  },
  {
    id: 'pii.card',
    severity: 'high',
    title: 'Payment card numbers',
    explanation: 'This looks like a real card number (it passes the card checksum). Remove it or keep only the last 4 digits.',
    find: (t) =>
      each(t, /(?<![\d-])\d(?:[ -]?\d){12,18}(?![\d-])/g, (m) => {
        const d = digitsOf(m[0]);
        return looksLikeCard(d) ? span(m, `card ending ${d.slice(-4)}`) : null;
      }),
  },
  {
    id: 'pii.iban',
    severity: 'medium',
    title: 'Bank account numbers (IBAN)',
    explanation: 'An IBAN points to one bank account. Sharing it with someone who pays you is normal, but it should not be in a file that goes to many people.',
    find: (t) =>
      // Lookahead, so a long match that runs into the next word cannot swallow a second IBAN.
      each(t, /(?<![A-Z0-9])(?=([A-Z]{2}\d{2}(?: ?[A-Z0-9]){11,34}))/g, (m) => {
        const hit = ibanSpan(m[1] ?? '');
        return hit ? { start: m.index, end: m.index + hit.length, shown: `${hit.iban.slice(0, 2)}…${hit.iban.slice(-4)}` } : null;
      }),
  },
  {
    id: 'pii.us-ssn',
    severity: 'high',
    title: 'US Social Security numbers',
    explanation: 'Social Security numbers can be used for identity theft. Courts and most companies require them to be removed.',
    find: (t) => [
      ...each(t, /(?<![\d-])(\d{3})-(\d{2})-(\d{4})(?![\d-])/g, (m) =>
        validSsn(m[1] ?? '', m[2] ?? '', m[3] ?? '') ? span(m, `•••-••-${m[3] ?? ''}`) : null,
      ),
      ...each(t, /\b(?:SSN|social security(?: number| no\.?)?)\W{0,5}(\d{9})\b/gi, (m) => {
        const d = m[1] ?? '';
        return validSsn(d.slice(0, 3), d.slice(3, 5), d.slice(5)) ? span(m, `•••••${d.slice(-4)}`) : null;
      }),
    ],
  },
  {
    id: 'pii.uk-ni',
    severity: 'high',
    title: 'UK National Insurance numbers',
    explanation: 'National Insurance numbers are personal ID numbers. Remove them unless the person agreed to share them.',
    find: (t) =>
      each(t, /\b([A-Z]{2}) ?(\d{2}) ?(\d{2}) ?(\d{2}) ?([A-D])\b/g, (m) => (validNino(m[1] ?? '') ? span(m, `${m[1] ?? ''}••••${(m[4] ?? '').slice(-2)}${m[5] ?? ''}`) : null)),
  },
  {
    id: 'pii.ca-sin',
    severity: 'high',
    title: 'Canadian Social Insurance numbers',
    explanation: 'Social Insurance numbers are personal ID numbers. Remove them unless you must share them.',
    find: (t) =>
      each(t, /(?<![\d-])(\d{3})([ -])(\d{3})\2(\d{3})(?![\d-])/g, (m) => {
        const d = `${m[1] ?? ''}${m[3] ?? ''}${m[4] ?? ''}`;
        if (!validSin(d)) return null;
        // Numbers with spaces look like other numbers too, so they need a label nearby.
        if (m[2] === ' ' && !labelBefore(t, m.index, /\b(SIN|social insurance)\b/i)) return null;
        return span(m, lastDigits(d, 3));
      }),
  },
  {
    id: 'pii.au-tfn',
    severity: 'high',
    title: 'Australian Tax File Numbers',
    explanation: 'Tax File Numbers are protected by law in Australia. Remove them unless you must share them.',
    find: (t) =>
      each(t, /(?<![\d-])(\d{3}[ -]?\d{3}[ -]?\d{2,3})(?![\d-])/g, (m) => {
        const d = digitsOf(m[0]);
        return validTfn(d) && labelBefore(t, m.index, /\b(TFN|tax file)\b/i) ? span(m, lastDigits(d, 3)) : null;
      }),
  },
  {
    id: 'pii.nz-ird',
    severity: 'high',
    title: 'New Zealand IRD numbers',
    explanation: 'IRD numbers are tax ID numbers. Remove them unless you must share them.',
    find: (t) =>
      each(t, /(?<![\d-])(\d{2,3}[ -]?\d{3}[ -]?\d{3})(?![\d-])/g, (m) => {
        const d = digitsOf(m[0]);
        return validIrd(d) && labelBefore(t, m.index, /\b(IRD|inland revenue)\b/i) ? span(m, lastDigits(d, 3)) : null;
      }),
  },
  {
    id: 'pii.ie-pps',
    severity: 'high',
    title: 'Irish PPS numbers',
    explanation: 'PPS numbers are personal ID numbers. Remove them unless you must share them.',
    find: (t) =>
      each(t, /\b(\d{7})([A-W])([A-IW]?)\b/g, (m) => (validPps(m[1] ?? '', m[2] ?? '', m[3] ?? '') ? span(m, `•••••${(m[1] ?? '').slice(-2)}${m[2] ?? ''}${m[3] ?? ''}`) : null)),
  },
  {
    id: 'pii.email',
    severity: 'info',
    title: 'Email addresses',
    explanation: 'The text has email addresses. Check that each person is fine with you sharing theirs.',
    find: (t) =>
      each(t, /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,24}\b/g, (m) => {
        const [local = '', domain = ''] = m[0].split('@');
        return span(m, `${local.slice(0, 1)}…@${domain}`);
      }),
  },
  {
    id: 'pii.phone',
    severity: 'info',
    title: 'Phone numbers',
    explanation: 'The text has phone numbers. Check that each person is fine with you sharing theirs.',
    find: (t) =>
      each(t, /(?<![\w+-])(?:\+\d{1,3}[ .-]?(?:\(\d{1,4}\)[ .-]?)?\d{1,4}(?:[ .-]\d{2,4}){1,4}|\(\d{3}\) ?\d{3}[ .-]\d{4}|\d{3}[.-]\d{3}[.-]\d{4})(?![\w-])/g, (m) => {
        const d = digitsOf(m[0]);
        return d.length >= 9 && d.length <= 15 ? span(m, lastDigits(d, 3)) : null;
      }),
  },
  {
    id: 'text.hidden-control-characters',
    severity: 'medium',
    title: 'Characters that hide or reorder text',
    explanation: 'The text has invisible characters that can change the order letters are shown in, or carry hidden words that people cannot see but computers and AI tools read.',
    find: (t) => invisibleMatches(t, CONTROL_CHARS),
  },
  {
    id: 'text.hidden-characters',
    severity: 'info',
    title: 'Invisible characters',
    explanation: 'The text has characters with no width. They often come from copying text from the web, but they can also be a hidden mark that shows where a copy came from.',
    find: (t) => invisibleMatches(t, ZERO_WIDTH),
  },
];

/** Run every detector over the text chunks. One finding per kind, with a count and masked examples. */
export function scanText(chunks: TextChunk[]): Finding[] {
  let budget = MAX_SCAN_CHARS;
  const hits = new Map<string, { count: number; examples: string[]; location?: FindingLocation }>();

  for (const chunk of chunks) {
    if (budget <= 0) break;
    const text = chunk.text.length > budget ? chunk.text.slice(0, budget) : chunk.text;
    budget -= text.length;
    if (!/[\d@-]/.test(text) && !ANY_INVISIBLE.test(text)) continue;

    // Stronger patterns claim their characters first, so a card is not also a phone number.
    const claimed: [number, number][] = [];
    for (const d of DETECTORS) {
      for (const m of d.find(text)) {
        if (claimed.some(([s, e]) => m.start < e && m.end > s)) continue;
        if (d.id !== 'secret.password') claimed.push([m.start, m.end]);
        const h = hits.get(d.id) ?? { count: 0, examples: [], location: chunk.location };
        h.count++;
        if (h.examples.length < MAX_EXAMPLES && !h.examples.includes(m.shown)) h.examples.push(m.shown);
        hits.set(d.id, h);
      }
    }
  }

  const out: Finding[] = [];
  for (const d of DETECTORS) {
    const h = hits.get(d.id);
    if (!h) continue;
    out.push({
      id: d.id,
      severity: d.severity,
      title: `${d.title} (${h.count})`,
      explanation: d.explanation,
      location: h.location,
      evidence: h.examples.join(' · '),
      fixable: false,
    });
  }
  return out;
}

export const SCAN_NOT_CHECKED = 'Secrets and ID numbers written in a format we do not know';
