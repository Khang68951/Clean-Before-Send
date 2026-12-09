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
];

/** Run every detector over the text chunks. One finding per kind, with a count and masked examples. */
export function scanText(chunks: TextChunk[]): Finding[] {
  let budget = MAX_SCAN_CHARS;
  const hits = new Map<string, { count: number; examples: string[]; location?: FindingLocation }>();

  for (const chunk of chunks) {
    if (budget <= 0) break;
    const text = chunk.text.length > budget ? chunk.text.slice(0, budget) : chunk.text;
    budget -= text.length;
    if (!/[\d@-]/.test(text)) continue;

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
