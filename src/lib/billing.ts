// API Pro: keys, rate limits and invoices paid in LTC or DOGE. No accounts: an invoice URL is the
// receipt and shows the key once paid. Payments are matched two ways:
//   1. automatically, by an exact amount (each open invoice gets a unique tail of a few satoshis)
//   2. by txid, pasted on the invoice page, for wallets or exchanges that round the amount
import type { Tx } from './chain';

export type PayCoin = 'ltc' | 'doge';
export const PAY_COINS: PayCoin[] = ['ltc', 'doge'];
export const COIN_LABEL: Record<PayCoin, { name: string; ticker: string; uri: string }> = {
  ltc: { name: 'Litecoin', ticker: 'LTC', uri: 'litecoin' },
  doge: { name: 'Dogecoin', ticker: 'DOGE', uri: 'dogecoin' },
};

// ---------- tiers ----------
// One Workers rate limiting binding per paid tier (wrangler.jsonc "ratelimits"); keep the per-minute numbers
// here in step with those bindings. Free also has a daily cap per IP, counted in D1 (api_usage).
export type Tier = 'free' | 'hobby' | 'builder' | 'business' | 'data';
export type PaidTier = Exclude<Tier, 'free'>;
export const PAID_TIERS: PaidTier[] = ['hobby', 'builder', 'business', 'data'];

export interface TierInfo {
  name: string;
  perMin: number;
  perDay: number | null; // null = no daily cap
  rows: number; // rich list and whale rows per call
  labels: number; // labels per call
  mcpPerMin: number;
  commercial: boolean; // commercial products may be built on the API service
  bulk: boolean; // CSV bulk exports under /api/v1/*.csv
  binding: 'RL_FREE' | 'RL_PRO' | 'RL_BUILDER' | 'RL_BUSINESS' | 'RL_DATA';
  /** Price in USD by months paid. */
  usd: Record<number, number> | null;
  pitch: string;
}

export const TIERS: Record<Tier, TierInfo> = {
  free: { name: 'Free', perMin: 60, perDay: 10_000, rows: 100, labels: 500, mcpPerMin: 120, commercial: false, bulk: false, binding: 'RL_FREE', usd: null, pitch: 'Try the API, small tools and personal dashboards.' },
  hobby: { name: 'Hobby', perMin: 600, perDay: null, rows: 1_000, labels: 5_000, mcpPerMin: 600, commercial: false, bulk: false, binding: 'RL_PRO', usd: { 1: 9, 3: 24, 12: 79 }, pitch: 'Bots, side projects, research and open source.' },
  builder: { name: 'Builder', perMin: 1_500, perDay: null, rows: 2_500, labels: 10_000, mcpPerMin: 1_500, commercial: false, bulk: false, binding: 'RL_BUILDER', usd: { 1: 29, 3: 78, 12: 249 }, pitch: 'Busy apps and dashboards that poll several chains.' },
  business: { name: 'Business', perMin: 3_000, perDay: null, rows: 5_000, labels: 25_000, mcpPerMin: 3_000, commercial: true, bulk: false, binding: 'RL_BUSINESS', usd: { 1: 99, 3: 267, 12: 849 }, pitch: 'Commercial products, wallets, exchanges and funds.' },
  data: { name: 'Data', perMin: 6_000, perDay: null, rows: 10_000, labels: 100_000, mcpPerMin: 6_000, commercial: true, bulk: true, binding: 'RL_DATA', usd: { 1: 299, 3: 807, 12: 2_549 }, pitch: 'Full rich lists, label and whale exports as CSV.' },
};

/** Old names kept for callers that only know free and paid: "pro" is the Hobby tier. */
export const LIMITS = { free: TIERS.free, pro: TIERS.hobby };

export const isPaidTier = (t: unknown): t is PaidTier => typeof t === 'string' && (PAID_TIERS as string[]).includes(t);
/** api_keys.plan to a tier: keys sold before tiers existed say 'pro' and are Hobby. */
export const tierOf = (plan: string | null | undefined): PaidTier => (isPaidTier(plan) ? plan : 'hobby');
export const limitsFor = (plan: string | null | undefined): TierInfo => (plan === 'free' || !plan ? TIERS.free : TIERS[tierOf(plan)]);

export const PERIODS = [
  { months: 1, label: '1 month' },
  { months: 3, label: '3 months' },
  { months: 12, label: '12 months' },
];
/** Hobby prices by period, for older pages that show one plan. */
export const PLANS = PERIODS.map((p) => ({ ...p, usd: TIERS.hobby.usd![p.months] }));
export const priceOf = (tier: PaidTier, months: number): number | null => TIERS[tier].usd?.[months] ?? null;

const DAY = 86400;
export const INVOICE_TTL = DAY; // matched for 24h after creation
const now = () => Math.floor(Date.now() / 1000);

export interface Invoice {
  id: string;
  coin: PayCoin;
  address: string;
  amount_sats: number;
  base_sats: number;
  usd: number;
  rate: number;
  months: number;
  plan: string; // paid tier (older rows: 'hobby')
  email: string | null; // optional, for renewal reminders
  key_hidden_at: number | null; // the buyer confirmed they saved the key and hid it
  status: 'pending' | 'paid' | 'expired';
  txid: string | null;
  seen_txid: string | null;
  key_id: number | null;
  key_plain: string | null;
  extend_key_id: number | null;
  created_at: number;
  paid_at: number | null;
  checked_at: number;
}

export interface BillingEnv {
  db: D1Database;
  pay: Partial<Record<PayCoin, string>>;
  /** Runs fn with the chain API switched to `coin`. */
  run: <T>(coin: PayCoin, fn: (api: { price(): Promise<number>; addressTxs(a: string): Promise<Tx[]>; tx(id: string): Promise<Tx> }) => Promise<T>) => Promise<T>;
}

async function sha256(s: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function randHex(bytes: number) {
  return [...crypto.getRandomValues(new Uint8Array(bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ---------- keys ----------

export function keyFrom(req: Request): string | null {
  const h = req.headers.get('x-api-key') ?? req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? new URL(req.url).searchParams.get('api_key');
  const k = h?.trim();
  return k && /^ssk_[0-9a-f]{32}$/.test(k) ? k : k ? 'invalid' : null;
}

type KeyInfo = { id: number; plan: PaidTier; expires_at: number } | null;
const keyCache = new Map<string, { v: KeyInfo; at: number }>();

export async function lookupKey(db: D1Database, key: string): Promise<KeyInfo> {
  const hash = await sha256(key);
  const hit = keyCache.get(hash);
  if (hit && Date.now() - hit.at < 60_000) return hit.v;
  const row = await db.prepare('SELECT id, plan, expires_at FROM api_keys WHERE key_hash = ?').bind(hash).first<{ id: number; plan: string; expires_at: number }>();
  const v = row ? { id: row.id, plan: tierOf(row.plan), expires_at: row.expires_at } : null;
  keyCache.set(hash, { v, at: Date.now() });
  if (keyCache.size > 5000) keyCache.clear();
  return v;
}

export async function keyById(db: D1Database, id: number): Promise<{ id: number; plan: PaidTier; expires_at: number } | null> {
  const r = await db.prepare('SELECT id, plan, expires_at FROM api_keys WHERE id = ?').bind(id).first<{ id: number; plan: string; expires_at: number }>();
  return r ? { id: r.id, plan: tierOf(r.plan), expires_at: r.expires_at } : null;
}

export async function mintKey(db: D1Database, months: number, note: string | null, plan: PaidTier = 'hobby'): Promise<{ id: number; key: string; plan: PaidTier; expires_at: number }> {
  const key = `ssk_${randHex(16)}`;
  const exp = now() + months * 30 * DAY;
  const r = await db.prepare('INSERT INTO api_keys (key_hash, plan, expires_at, created_at, note) VALUES (?, ?, ?, ?, ?) RETURNING id').bind(await sha256(key), plan, exp, now(), note).first<{ id: number }>();
  return { id: r!.id, key, plan, expires_at: exp };
}

/**
 * Add paid time to a key. Switching tier converts the unused time at the old tier's monthly price into
 * time at the new one (unused Hobby time is worth less Business time and the other way round), so an
 * upgrade never buys a year of a higher tier for one month's price.
 */
async function extendKey(db: D1Database, id: number, months: number, plan: PaidTier) {
  const k = await keyById(db, id);
  if (!k) return;
  const t = now();
  let left = Math.max(0, k.expires_at - t);
  if (k.plan !== plan && left) left = Math.round((left * priceOf(k.plan, 1)!) / priceOf(plan, 1)!);
  await db.prepare('UPDATE api_keys SET expires_at = ?, plan = ? WHERE id = ?').bind(t + left + months * 30 * DAY, plan, id).run();
  keyCache.clear();
}

// ---------- daily usage (free tier cap) ----------
// Each isolate counts calls per bucket and folds them into D1 in batches (every 25 calls or 30 seconds),
// so a busy IP costs one D1 write per batch instead of one per call. The count read back from the upsert
// includes every isolate's batches; the cap is enforced against it plus this isolate's unflushed calls.
const usage = new Map<string, { day: string; base: number; pending: number; synced: number; busy: boolean }>();
const utcDay = (t = Date.now()) => new Date(t).toISOString().slice(0, 10);

async function flushUsage(db: D1Database, bucket: string) {
  const u = usage.get(bucket);
  if (!u || u.busy || !u.pending) return;
  const n = u.pending;
  u.pending = 0;
  u.busy = true;
  u.synced = Date.now();
  try {
    const r = await db
      .prepare('INSERT INTO api_usage (bucket, day, n) VALUES (?, ?, ?) ON CONFLICT(bucket, day) DO UPDATE SET n = n + excluded.n RETURNING n')
      .bind(bucket, u.day, n)
      .first<{ n: number }>();
    if (r && usage.get(bucket) === u) u.base = r.n;
  } catch (e) {
    console.error('usage flush', String(e));
    u.pending += n; // try again with the next batch
  } finally {
    u.busy = false;
  }
}

/** Count one call for bucket today. Returns the calls known so far today, this one included. */
export function countCall(db: D1Database, bucket: string, ctx?: { waitUntil(p: Promise<unknown>): void }): number {
  const day = utcDay();
  let u = usage.get(bucket);
  if (!u || u.day !== day) {
    if (usage.size > 20_000) usage.clear();
    u = { day, base: 0, pending: 0, synced: 0, busy: false };
    usage.set(bucket, u);
  }
  u.pending++;
  const total = u.base + u.pending;
  if (u.pending >= 25 || Date.now() - u.synced > 30_000) {
    const p = flushUsage(db, bucket);
    if (ctx) ctx.waitUntil(p);
  }
  return total;
}

/** Calls counted today for bucket (D1 plus this isolate's unflushed calls). */
export async function usageToday(db: D1Database, bucket: string): Promise<number> {
  const r = await db.prepare('SELECT n FROM api_usage WHERE bucket = ? AND day = ?').bind(bucket, utcDay()).first<{ n: number }>().catch(() => null);
  const u = usage.get(bucket);
  return (r?.n ?? 0) + (u && u.day === utcDay() ? u.pending : 0);
}

export async function pruneUsage(db: D1Database) {
  await db.prepare('DELETE FROM api_usage WHERE day < ?').bind(utcDay(Date.now() - 7 * DAY * 1000)).run();
}

const secondsToUtcMidnight = () => 86400 - (Math.floor(Date.now() / 1000) % 86400);

export type RateLimits = Partial<Record<TierInfo['binding'], RateLimit>>;

/** API gate: which tier this request gets, or a response to send instead. */
export async function gate(
  req: Request,
  db: D1Database,
  rl: RateLimits,
  root: string,
  ctx?: { waitUntil(p: Promise<unknown>): void },
  salt = 'dev',
): Promise<{ plan: Tier; res?: Response; headers: Record<string, string> }> {
  const key = keyFrom(req);
  const json = (status: number, body: object, extra: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*', ...extra } });
  let plan: Tier = 'free';
  // The daily counter is stored in D1, so the IP goes in only as a salted hash (see /privacy).
  let bucket = '';
  if (key === 'invalid') return { plan, headers: {}, res: json(401, { error: 'Malformed API key. Keys look like ssk_ followed by 32 hex characters.', docs: `${root}/developers` }) };
  if (key) {
    const k = await lookupKey(db, key);
    if (!k) return { plan, headers: {}, res: json(401, { error: 'Unknown API key.', docs: `${root}/developers` }) };
    if (k.expires_at < now()) return { plan, headers: {}, res: json(402, { error: 'API key expired. Renew it to keep your plan limits.', renew: `${root}/pricing` }) };
    plan = k.plan;
    bucket = `key:${k.id}`;
  }
  if (!bucket) bucket = `ip:${(await sha256(`${salt}|usage|${req.headers.get('cf-connecting-ip') ?? 'local'}`)).slice(0, 32)}`;
  const t = TIERS[plan];
  const limiter = rl[t.binding];
  const headers: Record<string, string> = { 'x-api-plan': plan, 'x-ratelimit-limit': String(t.perMin) };
  if (req.method === 'OPTIONS') return { plan, headers };
  if (t.perDay) {
    const used = countCall(db, bucket, ctx);
    headers['x-ratelimit-daily-limit'] = String(t.perDay);
    headers['x-ratelimit-daily-remaining'] = String(Math.max(0, t.perDay - used));
    if (used > t.perDay) {
      return {
        plan,
        headers,
        res: json(
          429,
          { error: `Daily limit reached: the free API allows ${t.perDay.toLocaleString('en-US')} calls a day per IP. It resets at 00:00 UTC. Paid plans have no daily cap.`, upgrade: `${root}/pricing` },
          { ...headers, 'retry-after': String(secondsToUtcMidnight()) },
        ),
      };
    }
  }
  if (limiter) {
    const { success } = await limiter.limit({ key: bucket });
    if (!success) {
      return {
        plan,
        headers,
        res: json(
          429,
          plan === 'free'
            ? { error: `Rate limited: the free API allows ${t.perMin} requests a minute per IP. Paid plans start at ${TIERS.hobby.perMin} a minute.`, upgrade: `${root}/pricing` }
            : { error: `Rate limited: the ${t.name} plan allows ${t.perMin.toLocaleString('en-US')} requests a minute.`, upgrade: `${root}/pricing` },
          { ...headers, 'retry-after': '60' },
        ),
      };
    }
  }
  return { plan, headers };
}

// ---------- invoices ----------

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,24}$/i;

export interface InvoiceRequest {
  coin: PayCoin;
  plan: string;
  months: number;
  /** Renew this key (plain text, from the form). */
  extendKey?: string | null;
  /** Renew the key of this paid invoice (the renewal form on an invoice page). */
  fromInvoice?: string | null;
  email?: string | null;
}

export async function createInvoice(b: BillingEnv, r: InvoiceRequest): Promise<{ id?: string; error?: string }> {
  const { coin, months } = r;
  const address = b.pay[coin];
  if (!address) return { error: `${COIN_LABEL[coin].name} payments are not available yet.` };
  if (!isPaidTier(r.plan)) return { error: 'Pick a plan.' };
  const usd = priceOf(r.plan, months);
  if (!usd) return { error: 'Pick a plan length.' };
  const email = (r.email ?? '').trim().slice(0, 254) || null;
  if (email && !EMAIL.test(email)) return { error: 'That email address does not look right. Leave it empty if you prefer.' };
  let extendId: number | null = null;
  if (r.fromInvoice) {
    const prev = await getInvoice(b.db, r.fromInvoice);
    if (!prev || prev.status !== 'paid' || !prev.key_id) return { error: 'That invoice has no key to renew.' };
    extendId = prev.key_id;
  } else if (r.extendKey) {
    const k = /^ssk_[0-9a-f]{32}$/.test(r.extendKey) ? await lookupKey(b.db, r.extendKey) : null;
    if (!k) return { error: 'That API key was not found. Leave the field empty to get a new key.' };
    extendId = k.id;
  }
  const rate = await b.run(coin, (api) => api.price());
  if (!(rate > 0)) return { error: 'Price feed unavailable. Try again in a minute.' };
  // Round the price up to 0.0001 coin, then add a unique tail of 1 to 9,999 satoshis.
  const base = Math.ceil(((usd / rate) * 1e8) / 1e4) * 1e4;
  let amount = 0;
  for (let i = 0; i < 12 && !amount; i++) {
    const tail = 1 + (crypto.getRandomValues(new Uint32Array(1))[0] % 9999);
    const clash = await b.db.prepare(`SELECT 1 FROM invoices WHERE coin = ? AND amount_sats = ? AND status = 'pending'`).bind(coin, base + tail).first();
    if (!clash) amount = base + tail;
  }
  if (!amount) return { error: 'Busy, try again.' };
  const id = randHex(16);
  await b.db
    .prepare('INSERT INTO invoices (id, coin, address, amount_sats, base_sats, usd, rate, months, plan, email, extend_key_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(id, coin, address, amount, base, usd, rate, months, r.plan, email, extendId, now())
    .run();
  return { id };
}

/** The buyer saved their key: drop the plain text copy so the invoice link no longer reveals it. */
export async function hideKey(db: D1Database, inv: Invoice): Promise<void> {
  if (inv.status !== 'paid' || !inv.key_plain) return;
  await db.prepare('UPDATE invoices SET key_plain = NULL, key_hidden_at = ? WHERE id = ?').bind(now(), inv.id).run();
}

/** Store or clear the renewal reminder email on an invoice. */
export async function setInvoiceEmail(db: D1Database, inv: Invoice, email: string): Promise<string | null> {
  const e = email.trim().slice(0, 254);
  if (e && !EMAIL.test(e)) return 'That email address does not look right.';
  await db.prepare('UPDATE invoices SET email = ? WHERE id = ?').bind(e || null, inv.id).run();
  return null;
}

export async function getInvoice(db: D1Database, id: string): Promise<Invoice | null> {
  if (!/^[0-9a-f]{32}$/.test(id)) return null;
  return db.prepare('SELECT * FROM invoices WHERE id = ?').bind(id).first<Invoice>();
}

function paysTo(tx: Tx, address: string): number {
  return tx.vout.filter((o) => o.scriptpubkey_address === address).reduce((s, o) => s + o.value, 0);
}

async function markPaid(b: BillingEnv, inv: Invoice, txid: string): Promise<Invoice> {
  // Claim the invoice first. The UNIQUE txid column stops one payment from settling two invoices,
  // and the status guard stops two concurrent checks from minting two keys.
  let claimed = 0;
  try {
    const r = await b.db.prepare(`UPDATE invoices SET status = 'paid', txid = ?, paid_at = ? WHERE id = ? AND status = 'pending'`).bind(txid, now(), inv.id).run();
    claimed = r.meta.changes ?? 0;
  } catch {
    return inv; // txid already settled another invoice
  }
  if (!claimed) return (await getInvoice(b.db, inv.id)) ?? inv;
  let keyId = inv.extend_key_id;
  let plain: string | null = null;
  const plan = tierOf(inv.plan);
  if (keyId) await extendKey(b.db, keyId, inv.months, plan);
  else {
    const k = await mintKey(b.db, inv.months, `invoice ${inv.id}`, plan);
    keyId = k.id;
    plain = k.key;
  }
  await b.db.prepare('UPDATE invoices SET key_id = ?, key_plain = ? WHERE id = ?').bind(keyId, plain, inv.id).run();
  return (await getInvoice(b.db, inv.id))!;
}

/** Look for an exact-amount payment. Throttled to one upstream check per invoice every 20s. */
export async function checkInvoice(b: BillingEnv, inv: Invoice, force = false): Promise<Invoice> {
  if (inv.status !== 'pending') return inv;
  const t = now();
  if (t - inv.created_at > INVOICE_TTL && !inv.seen_txid) {
    await b.db.prepare(`UPDATE invoices SET status = 'expired' WHERE id = ? AND status = 'pending'`).bind(inv.id).run();
    return { ...inv, status: 'expired' };
  }
  if (!force && t - inv.checked_at < 20) return inv;
  await b.db.prepare('UPDATE invoices SET checked_at = ? WHERE id = ?').bind(t, inv.id).run();
  const txs = await b.run(inv.coin, (api) => api.addressTxs(inv.address)).catch(() => [] as Tx[]);
  for (const tx of txs) {
    if (paysTo(tx, inv.address) !== inv.amount_sats) continue;
    if (tx.status.confirmed && (tx.status.block_time ?? t) < inv.created_at - 600) continue; // older than the invoice
    if (tx.status.confirmed) return markPaid(b, inv, tx.txid);
    if (inv.seen_txid !== tx.txid) await b.db.prepare('UPDATE invoices SET seen_txid = ? WHERE id = ?').bind(tx.txid, inv.id).run();
    return { ...inv, seen_txid: tx.txid };
  }
  return inv;
}

/** Settle by a pasted txid. The unique amount tail ties a payment to one invoice, so the amount must match
 *  exactly, or overpay without matching any other invoice's amount. */
export async function claimInvoice(b: BillingEnv, inv: Invoice, txid: string): Promise<{ inv: Invoice; error?: string }> {
  if (inv.status === 'paid') return { inv };
  if (!/^[0-9a-f]{64}$/.test(txid)) return { inv, error: 'A transaction id is 64 hex characters.' };
  const used = await b.db.prepare('SELECT id FROM invoices WHERE txid = ?').bind(txid).first();
  if (used) return { inv, error: 'That transaction already paid another invoice.' };
  const tx = await b.run(inv.coin, (api) => api.tx(txid)).catch(() => null);
  if (!tx) return { inv, error: `Transaction not found on ${COIN_LABEL[inv.coin].name}.` };
  const paid = paysTo(tx, inv.address);
  if (!paid) return { inv, error: 'That transaction does not pay the invoice address.' };
  if (paid !== inv.amount_sats) {
    if (paid < inv.amount_sats) return { inv, error: `That transaction pays ${(paid / 1e8).toFixed(8)} ${COIN_LABEL[inv.coin].ticker}, less than the ${(inv.amount_sats / 1e8).toFixed(8).replace(/0+$/, '')} due.` };
    const other = await b.db.prepare('SELECT 1 FROM invoices WHERE coin = ? AND amount_sats = ? AND id != ?').bind(inv.coin, paid, inv.id).first();
    if (other) return { inv, error: 'That transaction matches a different invoice.' };
  }
  if (paid < inv.base_sats) return { inv, error: `That transaction pays ${(paid / 1e8).toFixed(8)} ${COIN_LABEL[inv.coin].ticker}, less than the ${(inv.base_sats / 1e8).toFixed(8).replace(/0+$/, '')} due.` };
  if (tx.status.confirmed && (tx.status.block_time ?? 0) < inv.created_at - 600) return { inv, error: 'That transaction is older than this invoice.' };
  if (!tx.status.confirmed) {
    await b.db.prepare('UPDATE invoices SET seen_txid = ? WHERE id = ?').bind(txid, inv.id).run();
    return { inv: { ...inv, seen_txid: txid }, error: 'Found it. It needs one confirmation; this page updates on its own.' };
  }
  return { inv: await markPaid(b, inv, txid) };
}

/** Cron: settle open invoices (seen ones by their txid, others by exact amount), expire old ones. */
export async function sweepInvoices(b: BillingEnv): Promise<number> {
  const { results } = await b.db.prepare(`SELECT * FROM invoices WHERE status = 'pending' ORDER BY created_at DESC LIMIT 25`).all<Invoice>();
  let paid = 0;
  for (const inv of results) {
    const r = inv.seen_txid ? (await claimInvoice(b, inv, inv.seen_txid)).inv : await checkInvoice(b, inv, true);
    if (r.status === 'paid') paid++;
  }
  return paid;
}
