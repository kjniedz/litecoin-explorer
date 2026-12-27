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

export const LIMITS = {
  free: { perMin: 60, rows: 100, labels: 500, mcpPerMin: 120 },
  pro: { perMin: 600, rows: 1000, labels: 5000, mcpPerMin: 600 },
};

export const PLANS = [
  { months: 1, usd: 9, label: '1 month' },
  { months: 3, usd: 24, label: '3 months' },
  { months: 12, usd: 79, label: '12 months' },
];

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

type KeyInfo = { id: number; plan: 'pro'; expires_at: number } | null;
const keyCache = new Map<string, { v: KeyInfo; at: number }>();

export async function lookupKey(db: D1Database, key: string): Promise<KeyInfo> {
  const hash = await sha256(key);
  const hit = keyCache.get(hash);
  if (hit && Date.now() - hit.at < 60_000) return hit.v;
  const row = await db.prepare('SELECT id, plan, expires_at FROM api_keys WHERE key_hash = ?').bind(hash).first<{ id: number; plan: 'pro'; expires_at: number }>();
  const v = row ?? null;
  keyCache.set(hash, { v, at: Date.now() });
  if (keyCache.size > 5000) keyCache.clear();
  return v;
}

export async function mintKey(db: D1Database, months: number, note: string | null): Promise<{ id: number; key: string; expires_at: number }> {
  const key = `ssk_${randHex(16)}`;
  const exp = now() + months * 30 * DAY;
  const r = await db.prepare('INSERT INTO api_keys (key_hash, plan, expires_at, created_at, note) VALUES (?, ?, ?, ?, ?) RETURNING id').bind(await sha256(key), 'pro', exp, now(), note).first<{ id: number }>();
  return { id: r!.id, key, expires_at: exp };
}

async function extendKey(db: D1Database, id: number, months: number) {
  await db.prepare('UPDATE api_keys SET expires_at = MAX(expires_at, ?) + ? WHERE id = ?').bind(now(), months * 30 * DAY, id).run();
  keyCache.clear();
}

/** API gate: which plan this request gets, or a response to send instead. */
export async function gate(
  req: Request,
  db: D1Database,
  rl: { free?: RateLimit; pro?: RateLimit },
  root: string,
): Promise<{ plan: 'free' | 'pro'; res?: Response; headers: Record<string, string> }> {
  const key = keyFrom(req);
  const json = (status: number, body: object, extra: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*', ...extra } });
  let plan: 'free' | 'pro' = 'free';
  let bucket = `ip:${req.headers.get('cf-connecting-ip') ?? 'local'}`;
  if (key === 'invalid') return { plan, headers: {}, res: json(401, { error: 'Malformed API key. Keys look like ssk_ followed by 32 hex characters.', docs: `${root}/developers` }) };
  if (key) {
    const k = await lookupKey(db, key);
    if (!k) return { plan, headers: {}, res: json(401, { error: 'Unknown API key.', docs: `${root}/developers` }) };
    if (k.expires_at < now()) return { plan, headers: {}, res: json(402, { error: 'API key expired. Renew it to keep Pro limits.', renew: `${root}/pricing` }) };
    plan = 'pro';
    bucket = `key:${k.id}`;
  }
  const limiter = plan === 'pro' ? rl.pro : rl.free;
  const headers = { 'x-api-plan': plan, 'x-ratelimit-limit': String(LIMITS[plan].perMin) };
  if (limiter && req.method !== 'OPTIONS') {
    const { success } = await limiter.limit({ key: bucket });
    if (!success) {
      return {
        plan,
        headers,
        res: json(
          429,
          plan === 'pro'
            ? { error: `Rate limited: Pro keys allow ${LIMITS.pro.perMin} requests a minute.` }
            : { error: `Rate limited: the free API allows ${LIMITS.free.perMin} requests a minute per IP. API Pro raises this to ${LIMITS.pro.perMin}.`, upgrade: `${root}/pricing` },
          { ...headers, 'retry-after': '60' },
        ),
      };
    }
  }
  return { plan, headers };
}

// ---------- invoices ----------

export async function createInvoice(b: BillingEnv, coin: PayCoin, months: number, extendKey: string | null): Promise<{ id?: string; error?: string }> {
  const address = b.pay[coin];
  if (!address) return { error: `${COIN_LABEL[coin].name} payments are not available yet.` };
  const plan = PLANS.find((p) => p.months === months);
  if (!plan) return { error: 'Pick a plan.' };
  let extendId: number | null = null;
  if (extendKey) {
    const k = /^ssk_[0-9a-f]{32}$/.test(extendKey) ? await lookupKey(b.db, extendKey) : null;
    if (!k) return { error: 'That API key was not found. Leave the field empty to get a new key.' };
    extendId = k.id;
  }
  const rate = await b.run(coin, (api) => api.price());
  if (!(rate > 0)) return { error: 'Price feed unavailable. Try again in a minute.' };
  // Round the price up to 0.0001 coin, then add a unique tail of 1 to 9,999 satoshis.
  const base = Math.ceil(((plan.usd / rate) * 1e8) / 1e4) * 1e4;
  let amount = 0;
  for (let i = 0; i < 12 && !amount; i++) {
    const tail = 1 + (crypto.getRandomValues(new Uint32Array(1))[0] % 9999);
    const clash = await b.db.prepare(`SELECT 1 FROM invoices WHERE coin = ? AND amount_sats = ? AND status = 'pending'`).bind(coin, base + tail).first();
    if (!clash) amount = base + tail;
  }
  if (!amount) return { error: 'Busy, try again.' };
  const id = randHex(16);
  await b.db
    .prepare('INSERT INTO invoices (id, coin, address, amount_sats, base_sats, usd, rate, months, extend_key_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(id, coin, address, amount, base, plan.usd, rate, months, extendId, now())
    .run();
  return { id };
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
  if (keyId) await extendKey(b.db, keyId, inv.months);
  else {
    const k = await mintKey(b.db, inv.months, `invoice ${inv.id}`);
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
