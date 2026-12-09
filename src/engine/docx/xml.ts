/**
 * Small, targeted XML helpers. Web Workers have no DOMParser, and Office XML
 * is machine-written and regular, so we match the specific elements we need.
 * Every pattern here targets elements that do not nest inside themselves.
 */

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

export function escapeXml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Read an attribute from a single start tag string. */
export function attr(tag: string, name: string): string | null {
  const re = new RegExp(`\\s${name.replace(':', '\\:')}\\s*=\\s*("([^"]*)"|'([^']*)')`);
  const m = re.exec(tag);
  if (!m) return null;
  return decodeEntities(m[2] ?? m[3] ?? '');
}

/** Text content of a simple element like <dc:creator>Jane</dc:creator>. */
export function elementText(xml: string, qname: string): string {
  const q = qname.replace(':', '\\:');
  const m = new RegExp(`<${q}(?:\\s[^>]*)?>([\\s\\S]*?)</${q}>`).exec(xml);
  return m?.[1] ? decodeEntities(m[1]).trim() : '';
}

/** All start tags (including self-closing) of an element. */
export function startTags(xml: string, qname: string): string[] {
  const q = qname.replace(':', '\\:');
  return xml.match(new RegExp(`<${q}(?=[\\s/>])[^>]*>`, 'g')) ?? [];
}

/** Concatenate the text of every <w:t> (or other text element) in a fragment. */
export function textOf(xml: string, qname = 'w:t'): string {
  const q = qname.replace(':', '\\:');
  const out: string[] = [];
  for (const m of xml.matchAll(new RegExp(`<${q}(?:\\s[^>]*)?>([^<]*)</${q}>`, 'g'))) out.push(decodeEntities(m[1] ?? ''));
  return out.join('');
}

/** True if an on/off property like <w:vanish/> is switched on. */
export function isOn(rPr: string, qname: string): boolean {
  for (const tag of startTags(rPr, qname)) {
    const v = attr(tag, 'w:val');
    if (v === null || !['0', 'false', 'off'].includes(v.toLowerCase())) return true;
  }
  return false;
}
