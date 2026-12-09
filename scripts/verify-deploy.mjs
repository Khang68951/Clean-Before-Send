// Checks a live deploy. Usage: npm run verify:deploy -- https://your-domain.com
//
// It only reads public pages of the site you give it. Nothing else is sent anywhere.

const arg = process.argv[2];
if (!arg || !/^(https:\/\/|http:\/\/localhost[:/])/.test(arg)) {
  console.error('Usage: npm run verify:deploy -- https://your-domain.com');
  process.exit(2);
}
const BASE = new URL(arg).origin;
const HEADERS = { 'user-agent': 'clean-before-send-deploy-verify' };

let failed = 0;
let warned = 0;
const pass = (msg) => console.log(`  PASS  ${msg}`);
const fail = (msg) => { failed++; console.log(`  FAIL  ${msg}`); };
const warn = (msg) => { warned++; console.log(`  WARN  ${msg}`); };
const check = (ok, msg, detail = '') => (ok ? pass(msg) : fail(detail ? `${msg} (${detail})` : msg));

const get = (url, redirect = 'manual') => fetch(url, { redirect, headers: HEADERS });
const attr = (html, re) => html.match(re)?.[1];

console.log(`Checking ${BASE}\n`);

// 1. Home page and security headers
console.log('Home page and headers');
const home = await get(`${BASE}/`);
const homeHtml = await home.text();
check(home.status === 200, 'Home page returns 200', `got ${home.status}`);
const csp = home.headers.get('content-security-policy') ?? '';
const adsOn = /data-ad-client="/.test(homeHtml);
const connect = csp.match(/connect-src ([^;]*)/)?.[1] ?? '';
if (adsOn) check(/^'self'( https:\/\/[a-z0-9*.-]+)+$/.test(connect) && !/ https:( |$)/.test(connect), 'CSP is sent; requests can only go to this site and the listed Google ad hosts', csp ? `connect-src is ${connect}` : 'no CSP header: is dist/_headers deployed?');
else check(connect === "'self'", "CSP is sent and blocks uploads to other sites (connect-src 'self')", csp ? `connect-src is ${connect}` : 'no CSP header: is dist/_headers deployed?');
check(home.headers.get('x-content-type-options') === 'nosniff', 'X-Content-Type-Options: nosniff');
check(Boolean(home.headers.get('strict-transport-security')), 'Strict-Transport-Security is set');
const wantReferrer = adsOn ? 'strict-origin-when-cross-origin' : 'no-referrer';
check(home.headers.get('referrer-policy') === wantReferrer, `Referrer-Policy: ${wantReferrer}`);

const scripts = [...homeHtml.matchAll(/<script[^>]*\bsrc="([^"]+)"/g)].map((m) => m[1]);
const foreign = scripts.filter((s) => /^(https?:)?\/\//.test(s) || s.includes('/cdn-cgi/'));
check(foreign.length === 0, 'No injected or third-party scripts (Cloudflare Web Analytics, Rocket Loader, email obfuscation are off)', foreign.join(', '));

const asset = attr(homeHtml, /(\/_astro\/[^"]+\.js)"/);
if (asset) {
  const res = await get(BASE + asset);
  check(/immutable/.test(res.headers.get('cache-control') ?? ''), 'Hashed assets in /_astro/ are cached as immutable', res.headers.get('cache-control') ?? 'no cache-control');
} else warn('Could not find an /_astro/ script on the home page to check caching');

// 1b. Ads (only if this build has AdSense settings)
const adClient = attr(homeHtml, /<meta name="google-adsense-account" content="([^"]+)"/);
if (adClient) {
  console.log('\nAdSense');
  const adsTxt = await get(`${BASE}/ads.txt`);
  const line = `google.com, ${adClient.replace(/^ca-/, '')}, DIRECT, f08c47fec0942fa0`;
  check(adsTxt.status === 200 && (await adsTxt.text()).includes(line), `ads.txt lists ${adClient}`, `got ${adsTxt.status}`);
  const units = /data-ad-client="/.test(homeHtml);
  if (units) check(csp.includes('https://pagead2.googlesyndication.com'), 'CSP allows Google ad code (ads are on)');
  else pass('Verify step: AdSense meta tag and ads.txt are present; no ad code is loaded yet');
}

// 2. Canonical address
console.log('\nOne address per page');
const http = await get(BASE.replace('https://', 'http://') + '/');
check([301, 302, 307, 308].includes(http.status) && (http.headers.get('location') ?? '').startsWith('https://'), 'http:// redirects to https://', `got ${http.status} ${http.headers.get('location') ?? ''}`);

const host = new URL(BASE).hostname;
const other = host.startsWith('www.') ? host.slice(4) : `www.${host}`;
try {
  const res = await get(`https://${other}/`);
  const to = res.headers.get('location') ?? '';
  check([301, 308].includes(res.status) && new URL(to, `https://${other}`).hostname === host, `https://${other} redirects permanently to ${host}`, `got ${res.status} ${to}`);
} catch {
  warn(`https://${other} does not answer. Fine if you never use it, but a redirect is safer.`);
}

const htmlUrl = await get(`${BASE}/about.html`);
const htmlTo = htmlUrl.headers.get('location') ?? '';
check([301, 308].includes(htmlUrl.status) && new URL(htmlTo, BASE).pathname === '/about', '/about.html redirects permanently to /about', `got ${htmlUrl.status} ${htmlTo}`);

const slash = await get(`${BASE}/about/`);
const slashTo = slash.headers.get('location') ?? '';
check([301, 308].includes(slash.status) && new URL(slashTo, BASE).pathname === '/about', '/about/ redirects permanently to /about', `got ${slash.status} ${slashTo}`);

// 3. Not-found pages
console.log('\nMissing pages');
const missing = await get(`${BASE}/this-page-does-not-exist-${Date.now()}`);
const missingHtml = await missing.text();
check(missing.status === 404, 'A missing page returns status 404', `got ${missing.status}`);
check(/<meta name="robots" content="noindex/.test(missingHtml), 'The 404 page is marked noindex');

// 4. robots.txt and sitemap
console.log('\nrobots.txt and sitemap');
const robots = await get(`${BASE}/robots.txt`);
const robotsText = await robots.text();
check(robots.status === 200, 'robots.txt returns 200');
check(robotsText.includes(`Sitemap: ${BASE}/sitemap.xml`), `robots.txt points to ${BASE}/sitemap.xml`, 'run this check on https://cleanbeforesend.com, the address in the code');
check(!/^Disallow:\s*\/\s*$/m.test(robotsText), 'robots.txt does not block the whole site');

const sitemap = await get(`${BASE}/sitemap.xml`);
const sitemapText = await sitemap.text();
const urls = [...sitemapText.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
check(sitemap.status === 200 && urls.length > 0, `sitemap.xml lists ${urls.length} pages`);
check(urls.every((u) => u.startsWith(`${BASE}/`) || u === BASE), 'Every sitemap URL is on this domain', urls.find((u) => !u.startsWith(BASE)) ?? '');

console.log('\nEvery page in the sitemap');
const offSite = urls.filter((u) => !(u.startsWith(`${BASE}/`) || u === BASE));
if (offSite.length > 0) console.log(`  SKIP  ${offSite.length} URL(s) are on another domain; run this script on that domain to check them.`);
for (const url of urls.filter((u) => !offSite.includes(u))) {
  const res = await get(url);
  const html = await res.text();
  const canonical = attr(html, /<link rel="canonical" href="([^"]+)"/);
  const problems = [];
  if (res.status !== 200) problems.push(`status ${res.status}`);
  if (canonical !== url) problems.push(`canonical is ${canonical ?? 'missing'}`);
  if (/<meta name="robots" content="[^"]*noindex/.test(html)) problems.push('noindex in HTML');
  if (/noindex/i.test(res.headers.get('x-robots-tag') ?? '')) problems.push('noindex in X-Robots-Tag');
  check(problems.length === 0, url, problems.join(', '));
}

console.log(`\n${failed === 0 ? 'All checks passed' : `${failed} check(s) failed`}${warned ? `, ${warned} warning(s)` : ''}.`);
process.exit(failed === 0 ? 0 : 1);
