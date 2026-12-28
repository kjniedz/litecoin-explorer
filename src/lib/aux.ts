// Merge-mining data for the hub: the Scrypt merge-mining family (Litecoin as the parent chain plus
// the aux chains F2Pool pays out), live price, difficulty and block reward per chain, the
// profitability formula, and payout address lookups for the tracker.
//
// Sources (all public, no key):
//   prices      CoinGecko simple/price (free tier), CoinPaprika for anything it misses
//   LTC         litecoinspace.org Esplora
//   DOGE        doge-mainnet-api.nintondo.io Esplora
//   BELLS, PEP  bells- / pepe-mainnet-api.nintondo.io Esplora
//   LKY         luckyscan.org Esplora
//   SHIC        explorer.shibapow.com /api/v1 (documented free API)
//   DINGO, JKC, TRMP  eIquidus explorers (explorer.dingocoin.com, explorer.junk-coin.com, explorer.trumpow.meme)
//   CRC         no public explorer found: price only
// The dashboard snapshot is kept in D1 kv for 5 minutes and refreshed in the background, so a page
// view never waits on nine upstreams once the first snapshot exists.
import { cachedFetch, NotFound, type Ctx } from './chain';
import { kvGet, kvSet } from './kv';
import type { SiteId } from './sites';

export type AuxId = 'ltc' | 'doge' | 'bells' | 'pep' | 'dingo' | 'lky' | 'jkc' | 'shic' | 'trmp' | 'crc' | 'soq';

type Source = { kind: 'esplora'; base: string } | { kind: 'iquidus'; base: string } | { kind: 'shic'; base: string } | { kind: 'btcrpc'; base: string } | null;

export interface AuxCoin {
  id: AuxId;
  name: string;
  ticker: string;
  gecko: string; // CoinGecko id
  /** Target block time in seconds (documented), null when unknown. */
  blockSeconds: number | null;
  /** Documented block subsidy, used when the live coinbase cannot be read. */
  reward: number | null;
  /** Live reward is computed from the subsidy schedule rather than read from the tip coinbase. */
  fixedReward?: (height: number) => number;
  source: Source;
  /** Our own explorer for the chain, when it has one. */
  site?: SiteId;
  /** Third-party explorer to link when we have none. */
  explorer?: string;
  parent?: boolean;
  /** A major pool (F2Pool) pays this aux coin out today. Checked 2026-12-27. */
  bigPool?: boolean;
}

/**
 * Junkcoin miners' share of the base reward (junkcoin.cpp schedule; random bonus blocks ignored): 20% of the
 * base goes to the development fund for heights above 365,000 up to 3,547,800, enforced by consensus.
 */
function jkcMinerReward(h: number): number {
  const base = h < 1_182_600 ? 6.25 : h < 1_971_000 ? 3.125 : h < 2_759_400 ? 1.5625 : h < 3_547_800 ? 0.78125 : 0.390625;
  return h > 365_000 && h <= 3_547_800 ? base * 0.8 : base;
}

export const AUX: AuxCoin[] = [
  { id: 'ltc', name: 'Litecoin', ticker: 'LTC', gecko: 'litecoin', blockSeconds: 150, reward: 6.25, fixedReward: (h) => 50 / 2 ** Math.floor(h / 840_000), source: { kind: 'esplora', base: 'https://litecoinspace.org/api' }, site: 'ltc', parent: true },
  { id: 'doge', name: 'Dogecoin', ticker: 'DOGE', gecko: 'dogecoin', blockSeconds: 60, reward: 10_000, fixedReward: () => 10_000, source: { kind: 'esplora', base: 'https://doge-mainnet-api.nintondo.io' }, site: 'doge', bigPool: true },
  { id: 'bells', name: 'Bellscoin', ticker: 'BELLS', gecko: 'bellscoin', blockSeconds: 60, reward: 2, source: { kind: 'esplora', base: 'https://bells-mainnet-api.nintondo.io' }, site: 'bells', bigPool: true },
  { id: 'pep', name: 'Pepecoin', ticker: 'PEP', gecko: 'pepecoin-network', blockSeconds: 60, reward: 10_000, source: { kind: 'esplora', base: 'https://pepe-mainnet-api.nintondo.io' }, site: 'pep', bigPool: true },
  { id: 'dingo', name: 'Dingocoin', ticker: 'DINGO', gecko: 'dingocoin', blockSeconds: 60, reward: 10_000, source: { kind: 'iquidus', base: 'https://explorer.dingocoin.com' }, site: 'dingo', bigPool: true },
  { id: 'lky', name: 'Luckycoin', ticker: 'LKY', gecko: 'luckycoin', blockSeconds: 60, reward: 1.375, source: { kind: 'esplora', base: 'https://luckyscan.org/api' }, explorer: 'https://luckyscan.org/', bigPool: true },
  { id: 'jkc', name: 'Junkcoin', ticker: 'JKC', gecko: 'junkcoin', blockSeconds: 60, reward: 2.5, fixedReward: jkcMinerReward, source: { kind: 'iquidus', base: 'https://explorer.junk-coin.com' }, explorer: 'https://explorer.junk-coin.com/' },
  { id: 'shic', name: 'Shibacoin', ticker: 'SHIC', gecko: 'shibacoin', blockSeconds: 60, reward: 10_000, source: { kind: 'shic', base: 'https://explorer.shibapow.com/api/v1' }, explorer: 'https://explorer.shibapow.com/' },
  { id: 'trmp', name: 'TrumPOW', ticker: 'TRMP', gecko: 'trumpow', blockSeconds: 60, reward: 10_000, source: { kind: 'iquidus', base: 'https://explorer.trumpow.meme' }, explorer: 'https://explorer.trumpow.meme/' },
  { id: 'crc', name: 'CraftCoin', ticker: 'CRC', gecko: 'craftcoin', blockSeconds: null, reward: 2, fixedReward: () => 2, source: { kind: 'esplora', base: 'https://crc-api.s3na.xyz' }, explorer: 'https://crc-api.s3na.xyz/' },
  { id: 'soq', name: 'Soqucoin', ticker: 'SOQ', gecko: 'soqucoin', blockSeconds: 60, reward: 100_000, fixedReward: (h) => (h >= 1_000_000 ? 2_500 : 100_000 / 2 ** Math.floor(h / 250_000)), source: { kind: 'btcrpc', base: 'https://xplorer.soqu.org/api' }, explorer: 'https://xplorer.soqu.org/', bigPool: true },
];

export const AUX_BY_ID = Object.fromEntries(AUX.map((c) => [c.id, c])) as Record<AuxId, AuxCoin>;

export interface AuxStat {
  id: AuxId;
  price: number | null;
  difficulty: number | null;
  reward: number | null;
  /** true when the reward came from the chain (tip coinbase or subsidy schedule at the live height). */
  rewardLive: boolean;
  height: number | null;
}

export interface AuxDash {
  coins: AuxStat[];
  updated: number; // unix seconds
}

const TTL = 300;
const KV_KEY = 'aux:dash:v1';
const UA = { 'user-agent': 'scryptscan/1.0 (+https://scryptscan.com)' };

async function getJson<T>(url: string, ttl = TTL, ctx?: Ctx, timeout = 8000): Promise<T> {
  return JSON.parse(await cachedFetch(url, { ttl, ctx, headers: UA, timeout })) as T;
}
async function getText(url: string, ttl = TTL, ctx?: Ctx, timeout = 8000): Promise<string> {
  return cachedFetch(url, { ttl, ctx, headers: UA, text: true, timeout });
}

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const finite = (n: unknown): number | null => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : null);

/** Difficulty (mean of the last blocks, aux chains swing block to block), height and reward. */
async function chainStat(c: AuxCoin, ctx?: Ctx): Promise<Omit<AuxStat, 'id' | 'price'>> {
  const s = c.source;
  const none = { difficulty: null, reward: c.reward, rewardLive: false, height: null };
  if (!s) return none;
  if (s.kind === 'esplora') {
    const blocks = await getJson<{ id: string; height: number; difficulty: number; total_fees?: number }[]>(`${s.base}/blocks`, TTL, ctx);
    const tip = blocks[0];
    const difficulty = finite(avg(blocks.map((b) => b.difficulty)));
    if (c.fixedReward) return { difficulty, reward: c.fixedReward(tip.height), rewardLive: true, height: tip.height };
    const cb = await getJson<{ vout: { value: number }[] }[]>(`${s.base}/block/${tip.id}/txs/0`, 3600, ctx).catch(() => null);
    const out = cb?.[0] ? cb[0].vout.reduce((a, o) => a + o.value, 0) - (tip.total_fees ?? 0) : 0;
    return { difficulty, reward: out > 0 ? out / 1e8 : c.reward, rewardLive: out > 0, height: tip.height };
  }
  if (s.kind === 'shic') {
    const blocks = await getJson<{ id: string; height: number; difficulty: number }[]>(`${s.base}/blocks?limit=10`, TTL, ctx);
    const tip = blocks[0];
    const difficulty = finite(avg(blocks.map((b) => b.difficulty)));
    const cb = await getJson<{ vin: { is_coinbase?: boolean }[]; vout: { value: number }[] }[]>(`${s.base}/block/${tip.id}/txs?limit=1`, 3600, ctx).catch(() => null);
    const out = cb?.[0]?.vin[0]?.is_coinbase ? cb[0].vout.reduce((a, o) => a + o.value, 0) : 0;
    return { difficulty, reward: out > 0 ? out / 1e8 : c.reward, rewardLive: out > 0, height: Number(tip.height) };
  }
  if (s.kind === 'btcrpc') {
    // BTC RPC Explorer: the tip block JSON carries difficulty and the subsidy in whole coins.
    const h = Number((await getText(`${s.base}/blocks/tip/height`, TTL, ctx)).trim());
    const blk = await getJson<{ height: number; difficulty: number; subsidy?: number }>(`${s.base}/block/${h}`, TTL, ctx);
    const reward = c.fixedReward ? c.fixedReward(blk.height) : finite(blk.subsidy) ?? c.reward;
    return { difficulty: finite(blk.difficulty), reward, rewardLive: true, height: blk.height };
  }
  // eIquidus
  const [d, h] = await Promise.all([getText(`${s.base}/api/getdifficulty`, TTL, ctx), getText(`${s.base}/api/getblockcount`, TTL, ctx)]);
  const difficulty = finite(Number(d));
  const height = finite(Number(h));
  if (c.fixedReward && height) return { difficulty, reward: c.fixedReward(height), rewardLive: true, height };
  let reward = c.reward;
  let rewardLive = false;
  if (height) {
    try {
      const hash = await getText(`${s.base}/api/getblockhash?index=${height}`, 3600, ctx);
      const blk = await getJson<{ tx: string[] }>(`${s.base}/api/getblock?hash=${hash}`, 3600, ctx);
      const tx = await getJson<{ vout: { value: number }[] }>(`${s.base}/api/getrawtransaction?txid=${blk.tx[0]}&decrypt=1`, 3600, ctx);
      const out = tx.vout.reduce((a, o) => a + o.value, 0);
      // Blocks with fee-paying txs add a little on top of the subsidy: round to the subsidy when close.
      if (out > 0) {
        reward = c.reward && out >= c.reward && out < c.reward * 1.01 ? c.reward : out;
        rewardLive = true;
      }
    } catch {
      /* keep the documented reward */
    }
  }
  return { difficulty, reward, rewardLive, height };
}

async function prices(ctx?: Ctx): Promise<Record<string, number>> {
  const ids = AUX.map((c) => c.gecko).join(',');
  const j = await getJson<Record<string, { usd?: number }>>(`https://api.coingecko.com/api/v3/simple/price?ids=${ids}&vs_currencies=usd`, TTL, ctx);
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(j)) if (typeof v.usd === 'number') out[k] = v.usd;
  return out;
}

/** CoinPaprika ids, the fallback when CoinGecko rate-limits Cloudflare's shared egress IPs. */
const PAPRIKA: Record<string, string> = {
  litecoin: 'ltc-litecoin',
  dogecoin: 'doge-dogecoin',
};

/** NonKYC tickers (one keyless call): where most small aux coins trade. */
const NONKYC: Record<string, string> = {
  bellscoin: 'BELLS_USDT',
  'pepecoin-network': 'PEP_USDT',
  luckycoin: 'LKY_USDT',
  junkcoin: 'JKC_USDT',
  shibacoin: 'SHIC_USDT',
  trumpow: 'TRMP_USDT',
  craftcoin: 'CRC_USDT',
  soqucoin: 'SOQ_USDT',
};

/**
 * Prices: CoinGecko first; it throttles Cloudflare's shared egress IPs, so fill the gaps from the
 * NonKYC ticker list, CoinPaprika (free tier covers the large caps only) and the Dingocoin explorer.
 */
async function pricesWithFallback(ctx?: Ctx): Promise<Record<string, number>> {
  const out = await prices(ctx).catch(() => ({}) as Record<string, number>);
  const need = () => AUX.map((c) => c.gecko).filter((g) => out[g] == null);
  if (need().some((g) => NONKYC[g])) {
    const list = await getJson<{ ticker_id: string; last_price: string }[]>('https://api.nonkyc.io/api/v2/tickers', 600, ctx).catch((e) => {
      console.error('nonkyc', String(e));
      return [];
    });
    const by = new Map(list.map((t) => [t.ticker_id, Number(t.last_price)]));
    for (const g of need()) {
      const px = NONKYC[g] ? by.get(NONKYC[g]) : undefined;
      if (px && Number.isFinite(px) && px > 0) out[g] = px;
    }
  }
  if (out.dingocoin == null) {
    const d = await getJson<{ data?: { priceUsd?: string } }>('https://explorer.dingocoin.com/api/stats', 600, ctx).catch(() => null);
    const px = Number(d?.data?.priceUsd);
    if (px > 0) out.dingocoin = px;
  }
  // One at a time: CoinPaprika throttles bursts from shared IPs.
  for (const g of need().filter((g) => PAPRIKA[g])) {
    const t = await getJson<{ quotes?: { USD?: { price?: number } } }>(`https://api.coinpaprika.com/v1/tickers/${PAPRIKA[g]}?quotes=USD`, 1800, ctx).catch(() => null);
    const px = t?.quotes?.USD?.price;
    if (typeof px === 'number' && px > 0) out[g] = px;
  }
  return out;
}

async function buildDash(prev: AuxDash | null, ctx?: Ctx): Promise<AuxDash> {
  const [px, stats] = await Promise.all([pricesWithFallback(ctx), Promise.allSettled(AUX.map((c) => chainStat(c, ctx)))]);
  const coins = AUX.map((c, i): AuxStat => {
    const old = prev?.coins.find((x) => x.id === c.id);
    const r = stats[i];
    const st = r.status === 'fulfilled' ? r.value : null;
    return {
      id: c.id,
      price: px[c.gecko] ?? old?.price ?? null,
      difficulty: st?.difficulty ?? old?.difficulty ?? null,
      reward: st?.reward ?? old?.reward ?? c.reward,
      rewardLive: st?.rewardLive ?? old?.rewardLive ?? false,
      height: st?.height ?? old?.height ?? null,
    };
  });
  return { coins, updated: Math.floor(Date.now() / 1000) };
}

/** The merge-mining dashboard: from D1 when fresh, refreshed in the background when stale. */
export async function auxDash(db: D1Database, ctx: Ctx): Promise<AuxDash> {
  const hit = await kvGet<AuxDash>(db, KV_KEY).catch(() => null);
  const now = Math.floor(Date.now() / 1000);
  if (hit && now - hit.updated_at < TTL) return hit.v;
  const refresh = buildDash(hit?.v ?? null, ctx).then(async (d) => {
    await kvSet(db, KV_KEY, d).catch(() => {});
    return d;
  });
  if (hit) {
    ctx.waitUntil(refresh.catch((e) => console.error('aux refresh', String(e))));
    return hit.v;
  }
  return refresh;
}

/**
 * One coin's USD price from the merge-mining dashboard (the same number /merge-mining and
 * /calculator show), so the hub tiles and chain homes never disagree with them. Bounded by a
 * short timeout: a slow price feed gives null (no price tile) instead of delaying the page.
 */
export async function auxPrice(db: D1Database, ctx: Ctx, id: AuxId, ms = 1500): Promise<number | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((res) => (timer = setTimeout(() => res(null), ms)));
  try {
    const dash = auxDash(db, ctx);
    // If the timeout wins, let the build finish and store, so the next page has the price.
    ctx.waitUntil(dash.catch(() => null));
    const d = await Promise.race([dash, late]);
    return d?.coins.find((c) => c.id === id)?.price ?? null;
  } catch {
    return null;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

// ---------- profitability ----------

export const TWO32 = 2 ** 32;

/** Coins per day for `hashrate` H/s on a chain: hashrate / (difficulty * 2^32) * 86400 * reward. */
export function coinsPerDay(hashrate: number, difficulty: number, reward: number): number {
  return (hashrate / (difficulty * TWO32)) * 86400 * reward;
}

export interface Rig {
  id: string;
  name: string;
  hash: number; // H/s
  watts: number;
}

/** Nominal manufacturer specs. Real units vary by a few percent with firmware and temperature. */
export const RIGS: Rig[] = [
  { id: 'l9', name: 'Antminer L9 (16 GH/s, 3360 W)', hash: 16e9, watts: 3360 },
  { id: 'dg1plus', name: 'Elphapex DG1+ (14 GH/s, 3950 W)', hash: 14e9, watts: 3950 },
  { id: 'dg1', name: 'Elphapex DG1 (11 GH/s, 3420 W)', hash: 11e9, watts: 3420 },
  { id: 'l7', name: 'Antminer L7 (9.5 GH/s, 3425 W)', hash: 9.5e9, watts: 3425 },
  { id: 'lt6', name: 'Goldshell LT6 (3.35 GH/s, 3200 W)', hash: 3.35e9, watts: 3200 },
  { id: 'dghome1', name: 'Elphapex DG Home 1 (2.1 GH/s, 630 W)', hash: 2.1e9, watts: 630 },
  { id: 'minidoge3plus', name: 'Goldshell Mini-DOGE III+ (810 MH/s, 500 W)', hash: 810e6, watts: 500 },
];

// ---------- pools ----------

export interface PoolNote {
  name: string;
  url: string;
  aux: string;
}

export const POOLS: PoolNote[] = [
  { name: 'F2Pool', url: 'https://www.f2pool.com/', aux: 'Merge-mines DOGE, BELLS, PEP, DINGO, LKY and, since December 2026, Soqucoin (SOQ), paid only to a payout address you set per coin. Aux coins mined while no address is set are forfeited. It closed its JKC, CRC, SHIC and TRMP pools on 3 July 2026.' },
  { name: 'ViaBTC', url: 'https://www.viabtc.com/', aux: 'Credits merge-mined coins to the pool account automatically. You withdraw each coin from there.' },
  { name: 'LitecoinPool.org', url: 'https://www.litecoinpool.org/', aux: 'Keeps the smaller aux coins and pays a higher LTC plus DOGE PPS rate instead, so there is nothing extra to track.' },
  { name: 'Kryptex', url: 'https://pool.kryptex.com/', aux: 'Converts merge-mined coins to LTC automatically and pays in LTC.' },
  // Binance Pool shut down on 10 November 2026, so it is no longer listed.
];

// ---------- payout tracker ----------

export type TrackId = 'ltc' | 'doge' | 'bells' | 'pep' | 'dingo';
export const TRACK_IDS: TrackId[] = ['ltc', 'doge', 'bells', 'pep', 'dingo'];
export const MAX_ADDRESSES = 6;

const B58 = '[1-9A-HJ-NP-Za-km-z]';
const FORMATS: Record<TrackId, RegExp[]> = {
  ltc: [new RegExp(`^[LM3]${B58}{25,34}$`), /^ltc1[02-9ac-hj-np-z]{8,87}$/],
  doge: [new RegExp(`^[DA9]${B58}{25,34}$`)],
  bells: [new RegExp(`^[B]${B58}{25,34}$`), /^bel1[02-9ac-hj-np-z]{8,87}$/],
  pep: [new RegExp(`^[P]${B58}{25,34}$`)],
  // Dingocoin uses the same address prefixes as Dogecoin, so it cannot be told apart by format.
  dingo: [new RegExp(`^[DA9]${B58}{25,34}$`)],
};

export function normAddr(a: string): string {
  const t = a.trim();
  return /^(ltc1|bel1)/i.test(t) ? t.toLowerCase() : t;
}

export function validFor(id: TrackId, a: string): boolean {
  return FORMATS[id].some((r) => r.test(a));
}

/** Best guess for an address pasted without a chain. D/A/9 addresses are Dogecoin unless put in the Dingocoin box. */
export function detectChain(a: string): TrackId | null {
  for (const id of ['ltc', 'bells', 'pep', 'doge'] as TrackId[]) if (validFor(id, a)) return id;
  return null;
}

export interface Payment {
  txid: string;
  time: number | null; // unix seconds, null while unconfirmed
  amount: number; // coins, net into the address
}

export interface AddrReport {
  coin: TrackId;
  address: string;
  balance: number | null;
  received: number | null; // all time
  payments: Payment[]; // incoming in the last 30 days, newest first
  in30: number;
  complete: boolean; // false when history was cut short (page cap or slow upstream)
  error?: string;
}

const ESPLORA: Partial<Record<TrackId, string>> = {
  ltc: 'https://litecoinspace.org/api',
  doge: 'https://doge-mainnet-api.nintondo.io',
  bells: 'https://bells-mainnet-api.nintondo.io',
  pep: 'https://pepe-mainnet-api.nintondo.io',
};

interface ETx {
  txid: string;
  status: { confirmed: boolean; block_time?: number };
  vin: { prevout: { scriptpubkey_address?: string; value: number } | null }[];
  vout: { scriptpubkey_address?: string; value: number }[];
}

const DAY30 = 30 * 86400;

async function esploraReport(coin: TrackId, base: string, a: string, ctx?: Ctx): Promise<AddrReport> {
  const st = await getJson<{ chain_stats: { funded_txo_sum: number; spent_txo_sum: number }; mempool_stats: { funded_txo_sum: number; spent_txo_sum: number } }>(`${base}/address/${a}`, 120, ctx);
  const balance = (st.chain_stats.funded_txo_sum - st.chain_stats.spent_txo_sum + st.mempool_stats.funded_txo_sum - st.mempool_stats.spent_txo_sum) / 1e8;
  const received = st.chain_stats.funded_txo_sum / 1e8;
  const since = Date.now() / 1000 - DAY30;
  const payments: Payment[] = [];
  let complete = true;
  let page = await getJson<ETx[]>(`${base}/address/${a}/txs`, 120, ctx);
  // Up to 4 pages (about 100 txs) per address keeps a busy pool address from fanning out.
  for (let i = 0; ; i++) {
    let older = false;
    for (const t of page) {
      const time = t.status.confirmed ? (t.status.block_time ?? null) : null;
      if (time !== null && time < since) {
        older = true;
        continue;
      }
      const inn = t.vout.reduce((s, o) => s + (o.scriptpubkey_address === a ? o.value : 0), 0);
      const out = t.vin.reduce((s, v) => s + (v.prevout?.scriptpubkey_address === a ? v.prevout.value : 0), 0);
      if (inn - out > 0) payments.push({ txid: t.txid, time, amount: (inn - out) / 1e8 });
    }
    const confirmed = page.filter((t) => t.status.confirmed);
    if (older || confirmed.length < 25) break;
    if (i >= 3) {
      complete = false;
      break;
    }
    page = await getJson<ETx[]>(`${base}/address/${a}/txs/chain/${confirmed[confirmed.length - 1].txid}`, 300, ctx);
  }
  return { coin, address: a, balance, received, payments, in30: payments.reduce((s, p) => s + p.amount, 0), complete };
}

async function dingoReport(a: string, ctx?: Ctx): Promise<AddrReport> {
  const base = 'https://explorer.dingocoin.com';
  const s = await getJson<{ balance?: string | number; received?: number; error?: string }>(`${base}/ext/getaddress/${a}`, 120, ctx);
  if (s.error || s.balance === undefined) return { coin: 'dingo', address: a, balance: 0, received: 0, payments: [], in30: 0, complete: true, error: s.error ? 'Address not found on Dingocoin (no transactions yet).' : undefined };
  const balance = Number(s.balance);
  const received = Number(s.received ?? 0);
  // The history endpoint is slow on big addresses: show the balance even when it times out.
  try {
    const txs = await getJson<{ timestamp: string; txid: string; sent: number; received: number }[]>(`${base}/ext/getaddresstxs/${a}/0/50`, 300, ctx, 7000);
    const since = Date.now() / 1000 - DAY30;
    const payments: Payment[] = [];
    let older = false;
    for (const t of txs) {
      const time = Number(t.timestamp);
      if (time < since) {
        older = true;
        continue;
      }
      const net = Number(t.received) - Number(t.sent);
      if (net > 0) payments.push({ txid: t.txid, time, amount: net });
    }
    return { coin: 'dingo', address: a, balance, received, payments, in30: payments.reduce((x, p) => x + p.amount, 0), complete: older || txs.length < 50 };
  } catch {
    return { coin: 'dingo', address: a, balance, received, payments: [], in30: 0, complete: false, error: 'The Dingocoin explorer did not return this address history in time. Balance is current.' };
  }
}

export async function addrReport(coin: TrackId, a: string, ctx?: Ctx): Promise<AddrReport> {
  try {
    if (coin === 'dingo') return await dingoReport(a, ctx);
    return await esploraReport(coin, ESPLORA[coin]!, a, ctx);
  } catch (e) {
    const nf = e instanceof NotFound;
    return { coin, address: a, balance: null, received: null, payments: [], in30: 0, complete: false, error: nf ? 'The chain API did not recognise this address.' : 'The chain API did not answer. Try again in a minute.' };
  }
}
