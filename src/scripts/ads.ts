// Loads AdSense only after the checker is ready, and fills each ad box only
// when it is about to scroll into view. Does nothing when the page has no ad boxes.
//
// Our code never passes the file, its name or the report to the ad code.

declare global {
  interface Window { adsbygoogle?: unknown[] }
}

const AD_SCRIPT = 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js';
let started = false;

function whenToolReady(fn: () => void): void {
  const tool = document.querySelector<HTMLElement>('[data-tool]');
  if (!tool || tool.dataset.ready === 'true') return fn();
  const watch = new MutationObserver(() => {
    if (tool.dataset.ready !== 'true') return;
    watch.disconnect();
    fn();
  });
  watch.observe(tool, { attributes: true, attributeFilter: ['data-ready'] });
}

function whenIdle(fn: () => void): void {
  const go = () => ('requestIdleCallback' in window ? requestIdleCallback(fn, { timeout: 4000 }) : setTimeout(fn, 1000));
  if (document.readyState === 'complete') go();
  else window.addEventListener('load', go, { once: true });
}

export function startAds(): void {
  if (started) return;
  started = true;
  const units = [...document.querySelectorAll<HTMLElement>('ins.ad-unit[data-ad-client]')];
  const client = units[0]?.dataset.adClient;
  if (!client) return;

  whenIdle(() => whenToolReady(() => {
    const script = document.createElement('script');
    script.async = true;
    script.crossOrigin = 'anonymous';
    script.src = `${AD_SCRIPT}?client=${encodeURIComponent(client)}`;
    document.head.append(script);

    const seen = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const unit = entry.target as HTMLElement;
        if (!entry.isIntersecting || unit.offsetWidth === 0 || unit.dataset.requested) continue;
        unit.dataset.requested = 'true';
        seen.unobserve(unit);
        // AdSense fills the first unfilled ins.adsbygoogle, so the class is added only now.
        unit.classList.add('adsbygoogle');
        // Look up window.adsbygoogle each time: Google's script replaces it when it loads.
        (window.adsbygoogle = window.adsbygoogle ?? []).push({});
      }
    }, { rootMargin: '300px 0px' });
    for (const unit of units) seen.observe(unit);
  }));
}
