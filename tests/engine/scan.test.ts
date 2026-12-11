import { describe, expect, it } from 'vitest';
import {
  looksLikeCard,
  luhnValid,
  scanText,
  stripInvisible,
  validIban,
  validIrd,
  validNino,
  validPps,
  validSin,
  validSsn,
  validTfn,
} from '../../src/engine/text/scan';

/** Join parts at runtime so no full token sits in the source (keeps secret scanners on code hosts quiet). */
const j = (...parts: string[]) => parts.join('');

function ids(text: string): string[] {
  return scanText([{ text }]).map((f) => f.id);
}

function evidenceOf(text: string, id: string): string {
  return scanText([{ text }]).find((f) => f.id === id)?.evidence ?? '';
}

describe('validators', () => {
  it('Luhn', () => {
    expect(luhnValid('4111111111111111')).toBe(true);
    expect(luhnValid('4111111111111112')).toBe(false);
  });
  it('cards need a known prefix, length and checksum', () => {
    expect(looksLikeCard('4111111111111111')).toBe(true);
    expect(looksLikeCard('5555555555554444')).toBe(true);
    expect(looksLikeCard('378282246310005')).toBe(true);
    expect(looksLikeCard('0000000000000000')).toBe(false);
    expect(looksLikeCard('9111111111111110')).toBe(false); // passes Luhn, unknown prefix
  });
  it('SSN rules', () => {
    expect(validSsn('123', '45', '6789')).toBe(true);
    expect(validSsn('000', '45', '6789')).toBe(false);
    expect(validSsn('666', '45', '6789')).toBe(false);
    expect(validSsn('912', '45', '6789')).toBe(false);
    expect(validSsn('123', '00', '6789')).toBe(false);
    expect(validSsn('123', '45', '0000')).toBe(false);
  });
  it('UK NI prefixes', () => {
    expect(validNino('AB')).toBe(true);
    expect(validNino('QQ')).toBe(false); // used in official examples, never issued
    expect(validNino('GB')).toBe(false);
    expect(validNino('DA')).toBe(false);
  });
  it('Canadian SIN', () => {
    expect(validSin('130692544')).toBe(true);
    expect(validSin('046454286')).toBe(false); // starts with 0: not issued
    expect(validSin('130692545')).toBe(false);
  });
  it('Australian TFN', () => {
    expect(validTfn('123456782')).toBe(true);
    expect(validTfn('123456789')).toBe(false);
  });
  it('NZ IRD', () => {
    expect(validIrd('49091850')).toBe(true);
    expect(validIrd('49091851')).toBe(false);
    expect(validIrd('9125568')).toBe(false); // too short
  });
  it('Irish PPS', () => {
    expect(validPps('1234567', 'T', '')).toBe(true);
    expect(validPps('1234567', 'A', '')).toBe(false);
  });
});

describe('secret.private-key', () => {
  it('finds a PEM private key header', () => {
    expect(ids(j('-----BEGIN ', 'OPENSSH PRIVATE KEY-----\nabc\n'))).toContain('secret.private-key');
  });
  it('does not flag a public key or certificate', () => {
    expect(ids('-----BEGIN PUBLIC KEY-----\nabc\n-----BEGIN CERTIFICATE-----')).toEqual([]);
  });
});

describe('secret.api-key', () => {
  const keys = [
    j('AKIA', 'ABCDEFGHIJ7Q2X3Z'),
    j('ghp_', 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8'),
    j('xoxb-', '1234567890-abcdefghij'),
    j('sk_live_', 'abcdefghijklmnop1234'),
    j('AIza', 'SyA1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q'),
    j('sk-ant-', 'api03-abcdefghijklmnopqrstuvwxyz'),
    j('sk-proj-', 'abcdefghijklmnopqrstuvwxyz0123456789'),
    j('npm_', 'abcdefghijklmnopqrstuvwxyz0123456789'),
  ];
  it.each(keys)('finds %s and shows it masked', (key) => {
    const f = scanText([{ text: `config: ${key}` }]).find((x) => x.id === 'secret.api-key');
    expect(f?.severity).toBe('high');
    expect(f?.evidence).not.toContain(key);
    expect(f?.evidence).toContain('…');
  });
  it('does not flag test keys, short look-alikes or normal words', () => {
    expect(ids(j('sk_test_', 'abcdefghijklmnop1234'))).toEqual([]);
    expect(ids('AKIA123 and ghp_short and the risk-analysis doc')).toEqual([]);
  });
});

describe('secret.jwt', () => {
  const jwt = j('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9', '.', 'eyJzdWIiOiIxMjM0NTY3ODkwIn0', '.', 'c2lnbmF0dXJlLWZvci10ZXN0cw');
  it('finds a JWT with a real header', () => {
    expect(ids(`Bearer ${jwt}`)).toContain('secret.jwt');
    expect(evidenceOf(`Bearer ${jwt}`, 'secret.jwt')).not.toContain(jwt);
  });
  it('does not flag dotted strings that only look like one', () => {
    expect(ids('eyJub3QiOiJhIHRva2VuIn0.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghij')).toEqual([]);
  });
});

describe('secret.password', () => {
  it('finds passwords next to their name', () => {
    expect(ids('password: Summer2024!')).toContain('secret.password');
    expect(ids('DB_PASSWORD="hunter2-prod"')).toContain('secret.password');
    expect(ids('The Wi-Fi password is Tr0ub4dor&3')).toContain('secret.password');
    expect(evidenceOf('password: Summer2024!', 'secret.password')).not.toContain('Summer2024');
  });
  it('does not flag placeholders, env references or prose', () => {
    expect(ids('PASSWORD=<your password>\nAPI_KEY=xxxxxxxx\nDB_PASSWORD=${DB_PASSWORD}\ntoken: changeme')).toEqual([]);
    expect(ids('The password must have 8 characters. Reset your password: click the link.')).toEqual([]);
    expect(ids('password = process.env.DB_PASSWORD')).toEqual([]);
  });
});

describe('pii.card', () => {
  it('finds card numbers with or without spaces, showing only the last 4', () => {
    expect(ids('Card 4111 1111 1111 1111 exp 12/27')).toContain('pii.card');
    expect(ids('5555-5555-5555-4444')).toContain('pii.card');
    expect(evidenceOf('4111111111111111', 'pii.card')).toBe('card ending 1111');
  });
  it('does not flag numbers that fail the checksum or have no card prefix', () => {
    expect(ids('Order 4111111111111112, tracking 1234567890123456')).toEqual([]);
  });
});

describe('ID numbers', () => {
  it.each([
    ['pii.us-ssn', 'SSN 123-45-6789'],
    ['pii.us-ssn', 'Social Security number: 123456789'],
    ['pii.uk-ni', 'NI: AB 12 34 56 C'],
    ['pii.ca-sin', 'SIN 130 692 544'],
    ['pii.ca-sin', '130-692-544'],
    ['pii.au-tfn', 'TFN: 123 456 782'],
    ['pii.nz-ird', 'IRD number 49-091-850'],
    ['pii.ie-pps', 'PPS 1234567T'],
  ])('%s in "%s"', (id, text) => {
    const found = scanText([{ text }]);
    expect(found.map((f) => f.id)).toContain(id);
    const digits = text.replace(/\D/g, '');
    for (const f of found) expect(f.evidence?.replace(/\D/g, '')).not.toBe(digits);
  });

  it.each([
    ['SSN rules', 'Invoice 000-12-3456 and 666-12-3456 and 900-12-3456'],
    ['NI example prefix', 'Example: QQ 12 34 56 C'],
    ['SIN with spaces needs a label', 'Weight 130 692 544 grams'],
    ['TFN needs a label', 'Batch 123 456 782'],
    ['IRD needs a label', 'Part 49-091-850'],
    ['PPS checksum', 'Code 1234567A'],
    ['dates and times', '2024-01-02 03:04:05, 12/27, 10:30'],
  ])('no false alarm: %s', (_name, text) => {
    expect(ids(text)).toEqual([]);
  });
});

describe('contact details', () => {
  it('finds emails and phone numbers as "good to know", masked', () => {
    const r = scanText([{ text: 'Jane, jane.example@example.com, +1 415 555 0182, (212) 555-0147' }]);
    const email = r.find((f) => f.id === 'pii.email');
    const phone = r.find((f) => f.id === 'pii.phone');
    expect(email?.severity).toBe('info');
    expect(email?.evidence).toBe('j…@example.com');
    expect(phone?.title).toContain('(2)');
    expect(phone?.evidence).not.toContain('0182');
  });
  it('does not flag prices, versions or plain number runs', () => {
    expect(ids('Price $1,250.00, version 2.4.1, 1 234 567 units, ISBN 978-3-16-148410-0')).toEqual([]);
  });
});

describe('scanText', () => {
  it('counts matches and keeps the first location', () => {
    const r = scanText([
      { text: 'nothing here', location: { page: 1 } },
      { text: 'SSN 123-45-6789 and 234-56-7890', location: { page: 2 } },
    ]);
    const f = r.find((x) => x.id === 'pii.us-ssn');
    expect(f?.title).toContain('(2)');
    expect(f?.location?.page).toBe(2);
  });
  it('does not report a card number as a phone number too', () => {
    expect(ids('4111-1111-1111-1111')).toEqual(['pii.card']);
  });
});

describe('labels', () => {
  it('a label only counts on the same line', () => {
    expect(ids('Canada SIN: 130-692-544\nBatch 123 456 782')).toEqual(['pii.ca-sin']);
  });
});

describe('pii.iban', () => {
  it('validates country length and the MOD-97 checksum', () => {
    expect(validIban('DE89370400440532013000')).toBe(true);
    expect(validIban('GB29NWBK60161331926819')).toBe(true);
    expect(validIban('FR1420041010050500013M02606')).toBe(true);
    expect(validIban('DE89370400440532013001')).toBe(false); // checksum
    expect(validIban('DE8937040044053201300')).toBe(false); // too short for DE
    expect(validIban('ZZ89370400440532013000')).toBe(false); // unknown country
  });
  it('finds IBANs with or without spaces and shows only the country and last 4', () => {
    const f = scanText([{ text: 'Pay to DE89 3704 0044 0532 0130 00 BIC COBADEFFXXX' }]).find((x) => x.id === 'pii.iban');
    expect(f?.severity).toBe('medium');
    expect(f?.evidence).toBe('DE…3000');
    expect(f?.evidence).not.toContain('0532');
  });
  it('finds two IBANs on one line', () => {
    const f = scanText([{ text: 'DE89 3704 0044 0532 0130 00 or GB29 NWBK 6016 1331 9268 19' }]).find((x) => x.id === 'pii.iban');
    expect(f?.title).toContain('(2)');
  });
  it('does not flag look-alikes', () => {
    expect(ids('Ref DE89370400440532013001, part AB12 3456 7890 1234, order US12345678901234567')).not.toContain('pii.iban');
  });
});

describe('invisible characters', () => {
  it('finds zero-width characters, named, as info', () => {
    const f = scanText([{ text: 'Hello\u200Bworld and more\u200B text' }]).find((x) => x.id === 'text.hidden-characters');
    expect(f?.severity).toBe('info');
    expect(f?.title).toContain('(2)');
    expect(f?.evidence).toBe('zero-width space (U+200B)');
  });
  it('finds right-to-left overrides and hidden tag letters as "check this"', () => {
    const hidden = [...'ignore'].map((c) => String.fromCodePoint(0xe0000 + c.charCodeAt(0))).join('');
    const f = scanText([{ text: `invoice\u202Efdp.exe and note${hidden}` }]).find((x) => x.id === 'text.hidden-control-characters');
    expect(f?.severity).toBe('medium');
    expect(f?.evidence).toContain('right-to-left override (U+202E)');
    expect(f?.evidence).toContain('hidden tag letter');
  });
  it('does not flag normal text, a BOM at the start, emoji joiners or flag emoji', () => {
    const england = '\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}';
    expect(ids(`\uFEFFPlain text. Family \u{1F468}\u200D\u{1F469}\u200D\u{1F467}, flag ${england}, caf\u00E9.`)).toEqual([]);
  });
  it('stripInvisible removes what the scan reports and keeps flags', () => {
    const england = '\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}';
    expect(stripInvisible(`a\u200Bb\u202Ec\u{E0041}d ${england}`)).toBe(`abcd ${england}`);
  });
});
