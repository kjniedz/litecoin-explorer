// Sponsor slots and affiliate links, set without a deploy. The config is one JSON document in the kv table
// of the Litecoin database (key "promo"), written through PUT /admin/promo with the admin token:
//
//   {
//     "sponsors": {
//       "ltc": { "name": "Acme Wallet", "url": "https://acme.example/?ref=ltc", "text": "Self-custody for LTC and MWEB.", "cta": "Try Acme", "until": 1767225600 }
//     },
//     "affiliates": {
//       "ltc": [ { "name": "SomeSwap", "url": "https://someswap.example/?ref=ID&to=ltc", "kind": "swap" } ]
//     }
//   }
//
// Keys are site ids (ltc, doge, bells, pep, dingo, litvm). A sponsor shows in the "Sponsored" slot on that
// site's home and address pages until `until` (unix seconds, optional). With no sponsor the slot shows a
// house ad for /advertise. Affiliate links render nothing until at least one is set for the site.
// See docs/revenue.md.
import { kvGet, kvSet } from './kv';
import type { SiteId } from './sites';

export interface Sponsor {
  name: string;
  url: string;
  text: string;
  cta?: string;
  until?: number;
}
export interface Affiliate {
  name: string;
  url: string;
  kind: 'swap' | 'exchange' | 'wallet';
}
export interface PromoConfig {
  sponsors: Partial<Record<SiteId, Sponsor>>;
  affiliates: Partial<Record<SiteId, Affiliate[]>>;
}

const KEY = 'promo';
const EMPTY: PromoConfig = { sponsors: {}, affiliates: {} };
const SLOT_SITES: SiteId[] = ['ltc', 'doge', 'bells', 'pep', 'dingo', 'litvm'];

let cache: { v: PromoConfig; at: number } | null = null;

/** The live config, cached per isolate for a minute. A missing table or bad JSON reads as empty. */
export async function getPromo(db: D1Database | undefined): Promise<PromoConfig> {
  if (!db) return EMPTY;
  if (cache && Date.now() - cache.at < 60_000) return cache.v;
  const v = await kvGet<PromoConfig>(db, KEY)
    .then((r) => clean(r?.v).value ?? EMPTY)
    .catch(() => EMPTY);
  cache = { v, at: Date.now() };
  return v;
}

export async function promoFor(db: D1Database | undefined, site: SiteId): Promise<{ sponsor: Sponsor | null; affiliates: Affiliate[] }> {
  const p = await getPromo(db);
  const s = p.sponsors[site];
  const live = s && (!s.until || s.until > Date.now() / 1000) ? s : null;
  return { sponsor: live, affiliates: p.affiliates[site] ?? [] };
}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
function httpsUrl(v: unknown): string | null {
  const s = str(v, 500);
  try {
    const u = new URL(s);
    return u.protocol === 'https:' ? u.toString() : null;
  } catch {
    return null;
  }
}

/** Validate a config document. Unknown sites and fields are dropped; a bad entry is an error. */
export function clean(input: unknown): { value?: PromoConfig; error?: string } {
  if (!input || typeof input !== 'object') return { error: 'Expected a JSON object with sponsors and affiliates.' };
  const o = input as Record<string, unknown>;
  const out: PromoConfig = { sponsors: {}, affiliates: {} };
  const sp = (o.sponsors ?? {}) as Record<string, unknown>;
  for (const [site, raw] of Object.entries(sp)) {
    if (!SLOT_SITES.includes(site as SiteId)) return { error: `Unknown site "${site}". Use ${SLOT_SITES.join(', ')}.` };
    if (raw === null) continue;
    const r = raw as Record<string, unknown>;
    const url = httpsUrl(r.url);
    const name = str(r.name, 60);
    const text = str(r.text, 140);
    if (!name || !url || !text) return { error: `sponsors.${site} needs name, an https url and text (140 characters at most).` };
    const until = typeof r.until === 'number' && r.until > 0 ? Math.floor(r.until) : undefined;
    out.sponsors[site as SiteId] = { name, url, text, cta: str(r.cta, 30) || undefined, until };
  }
  const af = (o.affiliates ?? {}) as Record<string, unknown>;
  for (const [site, raw] of Object.entries(af)) {
    if (!SLOT_SITES.includes(site as SiteId)) return { error: `Unknown site "${site}". Use ${SLOT_SITES.join(', ')}.` };
    if (!Array.isArray(raw)) return { error: `affiliates.${site} must be a list.` };
    const list: Affiliate[] = [];
    for (const a of raw.slice(0, 4) as Record<string, unknown>[]) {
      const url = httpsUrl(a?.url);
      const name = str(a?.name, 40);
      const kind = a?.kind === 'exchange' || a?.kind === 'wallet' ? a.kind : 'swap';
      if (!name || !url) return { error: `affiliates.${site} entries need a name and an https url.` };
      list.push({ name, url, kind });
    }
    if (list.length) out.affiliates[site as SiteId] = list;
  }
  return { value: out };
}

export async function setPromo(db: D1Database, input: unknown): Promise<{ value?: PromoConfig; error?: string }> {
  const r = clean(input);
  if (r.value) {
    await kvSet(db, KEY, r.value);
    cache = { v: r.value, at: Date.now() };
  }
  return r;
}

/** GET / PUT /admin/promo behind ADMIN_TOKEN (x-admin-token header). */
export async function promoAdmin(req: Request, db: D1Database, token: string | undefined): Promise<Response> {
  if (!token || req.headers.get('x-admin-token') !== token) return new Response('forbidden', { status: 403 });
  if (req.method === 'GET') {
    cache = null;
    return Response.json(await getPromo(db));
  }
  if (req.method === 'PUT' || req.method === 'POST') {
    const body = await req.json().catch(() => null);
    const r = await setPromo(db, body);
    return r.error ? Response.json({ error: r.error }, { status: 400 }) : Response.json(r.value);
  }
  return new Response('method not allowed', { status: 405, headers: { allow: 'GET, PUT' } });
}
