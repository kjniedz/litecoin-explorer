// Response hardening and per-site head tags, applied in src/worker.tsx to every Worker response.
//
//   Security headers   CSP (inline scripts allowed only by hash, the beacon by nonce), HSTS, nosniff, Referrer-Policy,
//                      Permissions-Policy. Pages may only be framed under /embed/*.
//   Head tags          Google Search Console and Bing Webmaster verification metas from
//                      GSC_VERIFY_<SITE> / BING_VERIFY_<SITE> (SITE = HUB, LTC, DOGE, BELLS, PEP,
//                      DINGO, LITVM), rendered only when set.
//   Analytics          Cloudflare Web Analytics beacon when CF_BEACON_TOKEN (or a per-site
//                      CF_BEACON_TOKEN_<SITE>) is set. No cookies.
//
// Static files in public/ are served by the assets layer before the Worker runs; public/_headers gives
// them the same non-CSP headers.
import { SITES, type SiteId } from './sites';

/** Inscription content hosts: framed (sandboxed) and used as media sources on Bellscoin and Pepecoin. */
const INSC_HOSTS = ['https://bells-mainnet-content.nintondo.io', 'https://pepe-mainnet-content.nintondo.io'];
const TURNSTILE = 'https://challenges.cloudflare.com';
const BEACON_SRC = 'https://static.cloudflareinsights.com/beacon.min.js';

// ---------- inline scripts allowed by hash ----------
// Every inline script the templates render is registered here at module load (inlineScript), and the CSP
// lists its sha256. Anything else inline, an injected script included, has no hash and does not run.
const INLINE = new Set<string>();
let hashes: Promise<string> | null = null;

/** Register `js` as an allowed inline script and return the script tag for raw() output. */
export function inlineScript(js: string): string {
  INLINE.add(js);
  hashes = null;
  return `<script>${js}</script>`;
}

/** CSP source list of the registered inline script hashes, computed once per isolate. */
export function scriptHashes(): Promise<string> {
  return (hashes ??= Promise.all(
    [...INLINE].map(async (js) => {
      const d = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(js)));
      return `'sha256-${btoa(String.fromCharCode(...d))}'`;
    }),
  ).then((a) => a.join(' ')));
}

export function nonce(): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return btoa(String.fromCharCode(...b));
}

const isLocal = (host: string) => host === 'localhost' || host === '127.0.0.1' || host.endsWith('.localhost');

/** Every family origin, so forms and links can post across sites (chain site search goes to the hub). */
function familyOrigins(host: string): string[] {
  const o = Object.values(SITES).map((s) => `https://${s.host}`);
  return isLocal(host) ? [...o, 'http://localhost:*', 'http://*.localhost:*'] : o;
}

export function csp(opts: { nonce: string; host: string; embed: boolean; hashes?: string }): string {
  const local = isLocal(opts.host);
  const d: [string, string][] = [
    ['default-src', "'self'"],
    ['script-src', `'self' 'nonce-${opts.nonce}' ${opts.hashes ? opts.hashes + ' ' : ''}${TURNSTILE} https://static.cloudflareinsights.com`],
    ['style-src', "'self' 'unsafe-inline'"],
    ['img-src', "'self' data: blob: https:"],
    ['font-src', "'self' data:"],
    ['media-src', `'self' ${INSC_HOSTS.join(' ')}`],
    // Untrusted inscription markup only ever renders in a sandboxed frame from Nintondo's content host.
    ['frame-src', `${TURNSTILE} ${INSC_HOSTS.join(' ')} ${familyOrigins(opts.host).join(' ')}`], // family origins: the /widgets live previews
    ['connect-src', "'self' https://cloudflareinsights.com"],
    ['manifest-src', "'self'"],
    ['worker-src', "'self'"],
    ['object-src', "'none'"],
    ['base-uri', "'self'"],
    ['form-action', `'self' ${familyOrigins(opts.host).join(' ')}`],
    ['frame-ancestors', opts.embed ? '*' : "'none'"],
  ];
  if (!local) d.push(['upgrade-insecure-requests', '']);
  return d.map(([k, v]) => (v ? `${k} ${v}` : k)).join('; ');
}

const PERMISSIONS = 'accelerometer=(), autoplay=(), camera=(), display-capture=(), geolocation=(), gyroscope=(), hid=(), magnetometer=(), microphone=(), midi=(), payment=(), serial=(), usb=()';

/** Add the security headers to a response (a fresh, mutable copy). */
export function secure(res: Response, url: URL, n: string, hashes?: string): Response {
  const out = new Response(res.body, res);
  const h = out.headers;
  const embed = url.pathname.startsWith('/embed/');
  const html = (h.get('content-type') ?? '').includes('text/html');
  h.set('content-security-policy', html ? csp({ nonce: n, host: url.hostname, embed, hashes }) : `default-src 'none'; frame-ancestors ${embed ? '*' : "'none'"}`);
  if (!embed) h.set('x-frame-options', 'DENY');
  h.set('x-content-type-options', 'nosniff');
  if (!h.has('referrer-policy')) h.set('referrer-policy', 'strict-origin-when-cross-origin');
  h.set('permissions-policy', PERMISSIONS);
  h.set('cross-origin-opener-policy', 'same-origin');
  if (url.protocol === 'https:' && !isLocal(url.hostname)) h.set('strict-transport-security', 'max-age=31536000');
  return out;
}

// ---------- head tags ----------

export type TagEnv = Record<string, unknown>;

const attr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
/** Verification tokens are short alphanumeric strings; anything else is ignored rather than echoed. */
const token = (v: unknown): string | null => (typeof v === 'string' && /^[A-Za-z0-9_\-.=+/]{6,200}$/.test(v.trim()) ? v.trim() : null);

/** Search engine verification metas for site `id`, from GSC_VERIFY_<ID> and BING_VERIFY_<ID>. */
export function verifyTags(env: TagEnv, id: SiteId): string {
  const k = id.toUpperCase();
  const gsc = token(env[`GSC_VERIFY_${k}`]);
  const bing = token(env[`BING_VERIFY_${k}`]);
  return (gsc ? `<meta name="google-site-verification" content="${attr(gsc)}">` : '') + (bing ? `<meta name="msvalidate.01" content="${attr(bing)}">` : '');
}

/** Cloudflare Web Analytics beacon: CF_BEACON_TOKEN_<SITE> when set, else the shared CF_BEACON_TOKEN. */
export function beaconTag(env: TagEnv, id: SiteId, n: string): string {
  const t = token(env[`CF_BEACON_TOKEN_${id.toUpperCase()}`]) ?? token(env.CF_BEACON_TOKEN);
  return t ? `<script defer src="${BEACON_SRC}" data-cf-beacon='${attr(JSON.stringify({ token: t }))}' nonce="${n}"></script>` : '';
}

/** HTMLRewriter handlers: verification metas in head, beacon (with the nonce) before </body>. */
export function headHandlers(env: TagEnv, id: SiteId, n: string) {
  const head = verifyTags(env, id);
  const beacon = beaconTag(env, id, n);
  return {
    head: { element: (el: Element) => void (head ? el.append(head, { html: true }) : null) },
    body: { element: (el: Element) => void (beacon ? el.append(beacon, { html: true }) : null) },
  };
}
