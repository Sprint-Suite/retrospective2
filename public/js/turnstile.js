// Loads Cloudflare Turnstile and renders the widget explicitly. A blocked or
// hung script, a missing site key and a widget error all report through
// onUnavailable.
const SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
const LOAD_TIMEOUT_MS = 10000;

// Checks the API, not the name: an element with id "turnstile" would also be window.turnstile.
const ready = () => typeof window.turnstile?.render === 'function';

function loadScript() {
  if (ready()) return Promise.resolve(window.turnstile);
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const timer = setTimeout(() => reject(new Error('turnstile timeout')), LOAD_TIMEOUT_MS);
    script.src = SCRIPT_SRC;
    script.async = true;
    script.addEventListener('load', () => {
      clearTimeout(timer);
      if (ready()) resolve(window.turnstile);
      else reject(new Error('turnstile missing'));
    });
    script.addEventListener('error', () => {
      clearTimeout(timer);
      reject(new Error('turnstile blocked'));
    });
    document.head.appendChild(script);
  });
}

async function fetchSiteKey() {
  const res = await fetch('/api/config');
  if (!res.ok) throw new Error('config unavailable');
  const { turnstileSiteKey } = await res.json();
  return turnstileSiteKey;
}

export async function mountTurnstile(container, { onToken, onExpired, onUnavailable }) {
  try {
    const [turnstile, sitekey] = await Promise.all([loadScript(), fetchSiteKey()]);
    const widgetId = turnstile.render(container, {
      sitekey,
      size: 'flexible',
      callback: onToken,
      'expired-callback': onExpired,
      'error-callback': () => {
        onUnavailable();
        return true;
      },
    });
    return { reset: () => turnstile.reset(widgetId) };
  } catch {
    onUnavailable();
    return { reset: () => {} };
  }
}
