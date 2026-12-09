// Builds the Content-Security-Policy. Shared by write-headers.mjs and the tests.

/**
 * Google ad hosts. AdSense loads scripts, frames, images and beacons from these.
 * If an ad slot stays empty on the live site, look in the browser console for a
 * "Content Security Policy" message and add the blocked host here.
 */
export const AD_HOSTS = [
  'https://pagead2.googlesyndication.com',
  'https://*.googlesyndication.com',
  'https://*.doubleclick.net',
  'https://*.google.com',
  'https://*.googleadservices.com',
  'https://*.gstatic.com',
  'https://*.adtrafficquality.google',
];

/**
 * @param {{ styleHashes: string[], ads: boolean }} options
 * @returns {string}
 */
export function buildCsp({ styleHashes, ads }) {
  const hosts = ads ? ` ${AD_HOSTS.join(' ')}` : '';
  return [
    "default-src 'none'",
    // wasm-unsafe-eval: pdf.js decodes some images (JBIG2, JPEG 2000) with WebAssembly.
    `script-src 'self' 'wasm-unsafe-eval'${hosts}`,
    // Ad code writes style="" attributes, which only 'unsafe-inline' allows (and hashes would switch it off).
    ads ? "style-src 'self' 'unsafe-inline'" : `style-src 'self' ${[...styleHashes].sort().join(' ')}`.trim(),
    `img-src 'self' blob: data:${ads ? ' https:' : ''}`,
    "font-src 'self'",
    // Without ads, nothing can be sent anywhere but this site.
    `connect-src 'self'${hosts}`,
    "worker-src 'self'",
    "manifest-src 'self'",
    ads ? `frame-src${hosts}` : "frame-src 'none'",
    ...(ads ? [`fenced-frame-src${hosts}`] : []),
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
    'upgrade-insecure-requests',
  ].join('; ');
}
