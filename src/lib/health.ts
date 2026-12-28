// Health instrumentation for /status and /api/v1/status.
//
// Three signals, all stored in the kv table of DB_LTC:
//   health:ok:<host> / health:fail:<host>   last success / failure of an upstream data source. Written
//                                           by tfetch() (every real upstream call, flushed in batches)
//                                           and by the active probes that run on the 5 minute cron.
//   health:cron:<job>                       last run of each scheduled job, its outcome and duration.
// Database reachability is checked live when the status is read (SELECT 1 on each binding).
//
// Writes are throttled per isolate (a success at most every 5 minutes per host, a failure at most every
// minute) so busy pages do not turn into a D1 write per request. Rows only move forward in time, so two
// isolates flushing out of order cannot roll a newer event back.
import type { SiteId } from './sites';

// ---------- structured logs ----------

/** One JSON line per event, so Workers Logs can filter on fields (event, host, status, job). */
export function logEvent(event: string, fields: Record<string, unknown> = {}, level: 'info' | 'warn' | 'error' = 'info') {
  const line = JSON.stringify({ event, level, ...fields });
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

/** Request id: the Cloudflare ray id when there is one (it matches Cloudflare's own logs), else random. */
export function requestId(req: Request): string {
  const ray = req.headers.get('cf-ray');
  if (ray) return ray.split('-')[0];
  return crypto.randomUUID().replace(/-/g, '').slice(0, 16);
}

/** URL without query string or credentials, safe to log (API keys travel in query strings). */
export function safeUrl(u: string): string {
  try {
    const x = new URL(u);
    return x.host + x.pathname;
  } catch {
    return u.split('?')[0];
  }
}

// ---------- data source catalog ----------

export interface SourceDef {
  host: string;
  name: string;
  /** Sites that read this source ('hub' = the merge mining dashboard and hub tiles). */
  sites: SiteId[];
  role: string;
  /** Per-site role text where one source does different jobs on different sites. */
  roles?: Partial<Record<SiteId, string>>;
  /** Cheap GET the 5 minute cron uses as an active probe. No probe = recorded from real traffic only. */
  probe?: string;
}

export const SOURCES: SourceDef[] = [
  { host: 'litecoinspace.org', name: 'litecoinspace.org', sites: ['ltc', 'hub'], role: 'Litecoin blocks, transactions, addresses, mempool, fees, MWEB and price', probe: 'https://litecoinspace.org/api/blocks/tip/height' },
  { host: 'sochain.com', name: 'SoChain', sites: ['ltc', 'doge'], role: 'Address and transaction fallback, rich list pages', roles: { ltc: 'Litecoin rich list pages', doge: 'Dogecoin addresses, transactions, rich list and daily history' } },
  { host: 'api.blockchair.com', name: 'Blockchair', sites: ['ltc', 'doge'], role: 'Network stats and deep rich list ranks', roles: { ltc: 'Litecoin network stats and deep rich list ranks', doge: 'Dogecoin network stats, deep rich list ranks and fallbacks' } },
  { host: 'doge-mainnet-api.nintondo.io', name: 'Nintondo Dogecoin API', sites: ['doge', 'hub'], role: 'Dogecoin blocks, transactions and addresses (primary source)', roles: { hub: 'Dogecoin blocks for merge mining data' }, probe: 'https://doge-mainnet-api.nintondo.io/blocks/tip/height' },
  { host: 'bells-mainnet-api.nintondo.io', name: 'Nintondo Bellscoin API', sites: ['bells', 'hub'], role: 'Bellscoin blocks, transactions and addresses', probe: 'https://bells-mainnet-api.nintondo.io/blocks/tip/height' },
  { host: 'bells.quark.blue', name: 'bells.quark.blue', sites: ['bells'], role: 'Bellscoin fallback API', probe: 'https://bells.quark.blue/api/blocks/tip/height' },
  { host: 'bells-mainnet-search.nintondo.io', name: 'Nintondo Bellscoin inscriptions', sites: ['bells'], role: 'Bellscoin inscriptions and collections' },
  { host: 'pepe-mainnet-api.nintondo.io', name: 'Nintondo Pepecoin API', sites: ['pep', 'hub'], role: 'Pepecoin blocks, transactions and addresses', probe: 'https://pepe-mainnet-api.nintondo.io/blocks/tip/height' },
  { host: 'pepe-mainnet-search.nintondo.io', name: 'Nintondo Pepecoin inscriptions', sites: ['pep'], role: 'Pepecoin inscriptions' },
  { host: 'explorer.dingocoin.com', name: 'Dingocoin Explorer API', sites: ['dingo', 'hub'], role: 'Dingocoin blocks, transactions, addresses and rich list', probe: 'https://explorer.dingocoin.com/api/stats' },
  { host: 'explorer.testnet.liteforge.zeeve.net', name: 'LitVM testnet explorer', sites: ['litvm'], role: 'LitVM testnet stats and blocks' },
  { host: 'luckyscan.org', name: 'LuckyScan', sites: ['hub'], role: 'Luckycoin blocks for the merge mining dashboard' },
  { host: 'explorer.junk-coin.com', name: 'Junkcoin Explorer', sites: ['hub'], role: 'Junkcoin blocks for the merge mining dashboard' },
  { host: 'explorer.shibapow.com', name: 'Shibacoin Explorer', sites: ['hub'], role: 'Shibacoin blocks for the merge mining dashboard' },
  { host: 'explorer.trumpow.meme', name: 'TrumPOW Explorer', sites: ['hub'], role: 'TrumPOW blocks for the merge mining dashboard' },
  { host: 'api.coingecko.com', name: 'CoinGecko', sites: ['hub'], role: 'USD prices for the merge mining dashboard' },
  { host: 'api.coinpaprika.com', name: 'Coinpaprika', sites: ['hub'], role: 'Fallback USD prices' },
  { host: 'api.nonkyc.io', name: 'NonKYC', sites: ['hub'], role: 'Fallback prices for small merge-mined coins' },
];

const KNOWN = new Set(SOURCES.map((s) => s.host));

// ---------- passive recording ----------

interface OkEv { at: number; ms: number }
interface FailEv { at: number; ms: number; status?: number; error: string }

const pending = new Map<string, { ok?: OkEv; fail?: FailEv }>();
const flushed = new Map<string, { ok: number; fail: number }>();
const OK_EVERY = 300;
const FAIL_EVERY = 60;

const nowSec = () => Math.floor(Date.now() / 1000);

function hostOf(u: string): string | null {
  try {
    return new URL(u).host;
  } catch {
    return null;
  }
}

/** Record one upstream outcome (in memory until flushHealth). Internal cache keys are ignored. */
export function noteUpstream(url: string, ok: boolean, info: { ms: number; status?: number; error?: string }) {
  const host = hostOf(url);
  if (!host || host.endsWith('.internal')) return;
  const p = pending.get(host) ?? {};
  if (ok) p.ok = { at: nowSec(), ms: info.ms };
  else {
    p.fail = { at: nowSec(), ms: info.ms, status: info.status, error: (info.error ?? `HTTP ${info.status}`).slice(0, 200) };
    logEvent('upstream_fail', { host, url: safeUrl(url), status: info.status ?? null, ms: info.ms, error: p.fail.error }, 'warn');
  }
  pending.set(host, p);
}

/**
 * fetch() that records the outcome for /status. 400 and 404 count as a working source (the chain
 * answered "no such thing"); 429, 5xx, timeouts and network errors count as failures.
 */
export async function tfetch(url: string, init?: RequestInit): Promise<Response> {
  const t0 = Date.now();
  try {
    const res = await fetch(url, init);
    const ok = res.ok || res.status === 400 || res.status === 404;
    noteUpstream(url, ok, { ms: Date.now() - t0, status: res.status });
    return res;
  } catch (e) {
    noteUpstream(url, false, { ms: Date.now() - t0, error: String(e) });
    throw e;
  }
}

export const hasPendingHealth = () => pending.size > 0;

const UPSERT = 'INSERT INTO kv (k, v, updated_at) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, updated_at = excluded.updated_at WHERE excluded.updated_at >= kv.updated_at';

/** Write throttled health events to D1. Safe to call on every request (no-op when nothing is due). */
export async function flushHealth(db: D1Database, force = false): Promise<void> {
  if (!pending.size) return;
  const t = nowSec();
  const stmts: D1PreparedStatement[] = [];
  for (const [host, p] of pending) {
    const f = flushed.get(host) ?? { ok: 0, fail: 0 };
    if (p.ok && (force || t - f.ok >= OK_EVERY)) {
      stmts.push(db.prepare(UPSERT).bind(`health:ok:${host}`, JSON.stringify(p.ok), p.ok.at));
      f.ok = t;
      delete p.ok;
    }
    if (p.fail && (force || t - f.fail >= FAIL_EVERY)) {
      stmts.push(db.prepare(UPSERT).bind(`health:fail:${host}`, JSON.stringify(p.fail), p.fail.at));
      f.fail = t;
      delete p.fail;
    }
    flushed.set(host, f);
    if (!p.ok && !p.fail) pending.delete(host);
  }
  if (!stmts.length) return;
  await db.batch(stmts).catch((e) => logEvent('health_flush_fail', { error: String(e) }, 'error'));
}

// ---------- active probes ----------

/** GET every probe URL once (5 minute cron) so /status is fresh even when nobody is browsing. */
export async function runProbes(db: D1Database): Promise<{ ok: number; failed: string[] }> {
  const probes = SOURCES.filter((s) => s.probe);
  const results = await Promise.all(
    probes.map(async (s) => {
      try {
        const res = await tfetch(s.probe!, { headers: { accept: 'application/json, text/plain', 'user-agent': 'scryptscan-status/1.0 (+https://scryptscan.com/status)' }, signal: AbortSignal.timeout(8000) });
        await res.body?.cancel().catch(() => {});
        return res.ok ? null : s.host;
      } catch {
        return s.host;
      }
    }),
  );
  await flushHealth(db, true);
  const failed = results.filter((x): x is string => !!x);
  return { ok: probes.length - failed.length, failed };
}

// ---------- scheduled jobs ----------

export interface CronRecord {
  last_run: number;
  ms: number;
  ok: boolean;
  error: string | null;
  last_ok: number | null;
  last_fail: number | null;
}

/** Jobs /status expects, with how often each should run (seconds). */
export const CRON_JOBS: { id: string; name: string; every: number }[] = [
  { id: 'probes', name: 'Data source probes', every: 300 },
  { id: 'ltc-5min', name: 'Litecoin stats and address enrichment', every: 300 },
  { id: 'doge-5min', name: 'Dogecoin stats and address enrichment', every: 300 },
  { id: 'invoices', name: 'API Pro invoice sweep', every: 300 },
  { id: 'ltc-hourly', name: 'Litecoin rich list refresh', every: 3600 },
  { id: 'doge-hourly', name: 'Dogecoin rich list refresh', every: 3600 },
  { id: 'alts-crawl', name: 'Bellscoin, Pepecoin, Dingocoin block crawl', every: 300 },
  { id: 'alts-hourly', name: 'Bellscoin, Pepecoin, Dingocoin hourly jobs', every: 3600 },
];

/** Run a scheduled job and record its outcome. Rethrows so callers keep their own error handling. */
export async function cronJob<T>(db: D1Database, id: string, fn: () => Promise<T>): Promise<T> {
  const t0 = Date.now();
  let ok = true;
  let error: string | null = null;
  try {
    return await fn();
  } catch (e) {
    ok = false;
    error = String(e).slice(0, 300);
    throw e;
  } finally {
    const ms = Date.now() - t0;
    const t = nowSec();
    logEvent('cron', { job: id, ok, ms, error }, ok ? 'info' : 'error');
    try {
      const prev = await db.prepare('SELECT v FROM kv WHERE k = ?').bind(`health:cron:${id}`).first<{ v: string }>();
      const p = prev ? (JSON.parse(prev.v) as CronRecord) : null;
      const rec: CronRecord = { last_run: t, ms, ok, error, last_ok: ok ? t : (p?.last_ok ?? null), last_fail: ok ? (p?.last_fail ?? null) : t };
      await db.prepare(UPSERT).bind(`health:cron:${id}`, JSON.stringify(rec), t).run();
    } catch (e) {
      logEvent('health_cron_write_fail', { job: id, error: String(e) }, 'error');
    }
  }
}

// ---------- reading ----------

export type Level = 'ok' | 'degraded' | 'down' | 'unknown';

export interface SourceStatus {
  host: string;
  name: string;
  sites: SiteId[];
  role: string;
  roles?: Partial<Record<SiteId, string>>;
  probed: boolean;
  status: Level;
  last_ok: number | null;
  last_ok_ms: number | null;
  last_fail: number | null;
  last_error: string | null;
}

export interface CronStatus extends Partial<CronRecord> {
  id: string;
  name: string;
  every: number;
  status: Level;
}

export interface DbStatus {
  binding: string;
  label: string;
  status: Level;
  ms: number | null;
  error: string | null;
}

export interface StatusReport {
  status: Level;
  generated_at: number;
  sources: SourceStatus[];
  crons: CronStatus[];
  databases: DbStatus[];
}

/** Source level: a success in the last hour that is newer than the last failure is up. */
function sourceLevel(ok: number | null, fail: number | null, t: number): Level {
  if (!ok && !fail) return 'unknown';
  const fresh = ok !== null && t - ok < 3600;
  if (ok !== null && (fail === null || ok >= fail)) return fresh ? 'ok' : 'unknown';
  return fresh ? 'degraded' : 'down';
}

function cronLevel(r: CronRecord | null, every: number, t: number): Level {
  if (!r) return 'unknown';
  if (t - r.last_run > every * 3 + 120) return 'down';
  return r.ok ? 'ok' : 'degraded';
}

async function ping(db: D1Database | undefined, binding: string, label: string): Promise<DbStatus> {
  if (!db) return { binding, label, status: 'down', ms: null, error: 'binding missing' };
  const t0 = Date.now();
  try {
    await Promise.race([db.prepare('SELECT 1 AS one').first(), new Promise((_, r) => setTimeout(() => r(new Error('timeout after 3s')), 3000))]);
    return { binding, label, status: 'ok', ms: Date.now() - t0, error: null };
  } catch (e) {
    return { binding, label, status: 'down', ms: Date.now() - t0, error: String(e).slice(0, 200) };
  }
}

export async function readStatus(dbs: { ltc: D1Database; doge?: D1Database; alts?: D1Database }): Promise<StatusReport> {
  const t = nowSec();
  const [rows, databases] = await Promise.all([
    dbs.ltc
      .prepare("SELECT k, v FROM kv WHERE k LIKE 'health:%'")
      .all<{ k: string; v: string }>()
      .then((r) => r.results)
      .catch(() => [] as { k: string; v: string }[]),
    Promise.all([ping(dbs.ltc, 'DB_LTC', 'Litecoin, labels, API keys'), ping(dbs.doge, 'DB_DOGE', 'Dogecoin'), ping(dbs.alts, 'DB_ALTS', 'Bellscoin, Pepecoin, Dingocoin')]),
  ]);
  const kv = new Map(rows.map((r) => [r.k, JSON.parse(r.v)]));
  const extra = [...new Set(rows.filter((r) => r.k.startsWith('health:ok:') || r.k.startsWith('health:fail:')).map((r) => r.k.split(':').slice(2).join(':')))].filter((h) => !KNOWN.has(h));
  const defs: SourceDef[] = [...SOURCES, ...extra.map((h) => ({ host: h, name: h, sites: [] as SiteId[], role: 'Other upstream' }))];
  const sources = defs.map((s): SourceStatus => {
    const ok = kv.get(`health:ok:${s.host}`) as OkEv | undefined;
    const fail = kv.get(`health:fail:${s.host}`) as FailEv | undefined;
    return {
      host: s.host,
      name: s.name,
      sites: s.sites,
      role: s.role,
      roles: s.roles,
      probed: !!s.probe,
      status: sourceLevel(ok?.at ?? null, fail?.at ?? null, t),
      last_ok: ok?.at ?? null,
      last_ok_ms: ok?.ms ?? null,
      last_fail: fail?.at ?? null,
      last_error: fail?.error ?? null,
    };
  });
  const crons = CRON_JOBS.map((j): CronStatus => {
    const r = (kv.get(`health:cron:${j.id}`) as CronRecord | undefined) ?? null;
    return { ...j, ...(r ?? {}), status: cronLevel(r, j.every, t) };
  });
  // Overall: a database down is an outage. A probed source failing, a job late or failing, or a
  // traffic-only source with no success in the last hour is degraded. A traffic-only source that
  // failed once but has succeeded since stays a per-row note (rate limits come and go).
  const bad = (l: Level) => l === 'down' || l === 'degraded';
  let status: Level = 'ok';
  if (databases.some((d) => d.status === 'down')) status = 'down';
  else if (sources.some((s) => (s.probed ? bad(s.status) : s.status === 'down')) || crons.some((c) => bad(c.status))) status = 'degraded';
  return { status, generated_at: t, sources, crons, databases };
}

/** JSON shape for /api/v1/status: unix seconds plus ISO strings. */
export function statusJson(r: StatusReport, root: string) {
  const iso = (s: number | null | undefined) => (s ? new Date(s * 1000).toISOString() : null);
  return {
    status: r.status,
    generated_at: iso(r.generated_at),
    page: `${root}/status`,
    databases: r.databases,
    sources: r.sources.map((s) => ({ ...s, last_ok_at: iso(s.last_ok), last_fail_at: iso(s.last_fail) })),
    crons: r.crons.map((c) => ({ id: c.id, name: c.name, every_seconds: c.every, status: c.status, ok: c.ok ?? null, error: c.error ?? null, duration_ms: c.ms ?? null, last_run_at: iso(c.last_run), last_ok_at: iso(c.last_ok), last_fail_at: iso(c.last_fail) })),
  };
}
