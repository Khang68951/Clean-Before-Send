// Plain text fixtures: at least 5 that must be flagged and 3 that must not.
// All keys and numbers here are made up. Card and ID numbers are well-known test values
// that pass their checksums.
import { save } from './common.mjs';

const t = (s) => Buffer.from(s, 'utf8');

export async function textFixtures() {
  // ---- Clean ----
  await save(
    'text-clean.txt',
    t('Meeting notes, 2 January 2024.\nWe sold 1,250 units at $19.99. Revenue was $24,987.50.\nNext review: 2024-03-15 at 10:30.\nRoom 4B, building 12.\n'),
  );
  await save(
    'text-clean-config.txt',
    t('# Example settings. Fill these in yourself.\nPASSWORD=<your password>\nAPI_KEY=xxxxxxxx\nDB_PASSWORD=${DB_PASSWORD}\ntoken: changeme\nThe password must have at least 8 characters.\n'),
  );
  await save(
    'text-clean-numbers.csv',
    t('order_id,invoice,amount,date\n4111111111111112,INV-2024-000123,120.00,2024-01-02\n1234567890123456,INV-2024-000124,99.50,2024-01-03\nWeight 123 456 789 g,,,\n'),
  );

  // ---- Bad ----
  await save('text-api-keys.txt', t('aws_access_key_id = AKIAABCDEFGHIJ7Q2X3Z\nGoogle maps: AIzaSyA1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q\n'));
  await save('text-private-key.pem', t('-----BEGIN RSA PRIVATE KEY-----\nTHIS-IS-A-FAKE-KEY-FOR-TESTS\n-----END RSA PRIVATE KEY-----\n'));
  await save('text-password.txt', t('Wi-Fi for the office\nnetwork: ACME-Guest\npassword: Summer2024!\n'));
  await save('text-card.csv', t('name,card,expiry\nJane Example,4111 1111 1111 1111,12/27\n'));
  await save(
    'text-ids.txt',
    t(
      [
        'US SSN: 123-45-6789',
        'UK NI number: AB 12 34 56 C',
        'Canada SIN: 130-692-544',
        'Australia TFN: 123 456 782',
        'New Zealand IRD: 49-091-850',
        'Ireland PPS: 1234567T',
      ].join('\n') + '\n',
    ),
  );
  await save(
    'text-jwt.log',
    t('2024-01-02 03:04:05 GET /api Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkphbmUifQ.c2lnbmF0dXJlLWZvci10ZXN0cw\n'),
  );
  await save('text-contacts.txt', t('Jane Example, jane.example@example.com, +1 415 555 0182\nBob, (212) 555-0147\n'));
}
