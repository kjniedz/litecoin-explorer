// Read-only data from public Esplora style APIs (litecoinspace.org for Litecoin, Nintondo for
// Dogecoin, Bellscoin and Pepecoin) plus CoinGecko prices. Nothing about the user is sent
// anywhere except the public addresses being looked up.

import { CHAINS, CHAIN_IDS, type Chain, type ChainId } from './chains';

export interface AddrSummary {
  txCount: number;
  confirmed: number; // sats
  unconfirmed: number; // sats, can be negative
  inscribedCount?: number; // Nintondo /stats: outputs holding inscriptions
  inscribedValue?: number;
  ts: number;
}

export interface Tx {
  txid: string;
  status: { confirmed: boolean; block_height?: number; block_time?: number };
  fee?: number;
  vin: { txid: string; vout: number; prevout?: { scriptpubkey_address?: string; value: number } | null; is_coinbase?: boolean }[];
  vout: { scriptpubkey_address?: string; value: number }[];
}

export interface Utxo {
  txid: string;
  vout: number;
  value: number;
  status?: { confirmed: boolean };
  confirmed?: boolean;
}

export interface InscriptionItem {
  number: number;
  id: string;
  file_type: string;
  created: number;
}

export interface InscriptionInfo extends InscriptionItem {
  mime?: string;
  file_size?: number;
  creation_block?: number;
  protocol?: { name: string; valid: boolean } | null;
  collection?: { name?: string } | string | null;
}

export interface InscriptionLocation {
  owner: string;
  txid: string;
  vout: number;
  offset: string;
  value: number;
}

const TIMEOUT = 15000;

async function getJson<T>(url: string): Promise<T> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), TIMEOUT);
  try {
    const r = await fetch(url, { signal: ctl.signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!r.ok) throw new Error(`${new URL(url).host} answered ${r.status}`);
    return (await r.json()) as T;
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw new Error(`${new URL(url).host} timed out`);
    throw e;
  } finally {
    clearTimeout(t);
  }
}

/** Run tasks with at most n in flight. */
export async function pool<T, R>(items: T[], n: number, fn: (x: T, i: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  return out;
}

// ---------- address data ----------

const memo = new Map<string, { ts: number; p: Promise<unknown> }>();
const TTL = 60_000;

function cached<T>(key: string, fn: () => Promise<T>, ttl = TTL, force = false): Promise<T> {
  const hit = memo.get(key);
  if (!force && hit && Date.now() - hit.ts < ttl) return hit.p as Promise<T>;
  const p = fn();
  memo.set(key, { ts: Date.now(), p });
  p.catch(() => memo.delete(key));
  return p;
}

interface EsploraAddr {
  chain_stats: { tx_count: number; funded_txo_sum: number; spent_txo_sum: number };
  mempool_stats: { tx_count: number; funded_txo_sum: number; spent_txo_sum: number };
}

export function addrSummary(c: Chain, a: string, force = false): Promise<AddrSummary> {
  return cached(
    `s:${c.id}:${a}`,
    async () => {
      const d = await getJson<EsploraAddr>(`${c.api}/address/${a}`);
      const s: AddrSummary = {
        txCount: d.chain_stats.tx_count + d.mempool_stats.tx_count,
        confirmed: d.chain_stats.funded_txo_sum - d.chain_stats.spent_txo_sum,
        unconfirmed: d.mempool_stats.funded_txo_sum - d.mempool_stats.spent_txo_sum,
        ts: Date.now(),
      };
      if (c.nintondo && s.txCount > 0) {
        try {
          const st = await getJson<{ amount: number; count: number; balance: number }>(`${c.api}/address/${a}/stats`);
          s.inscribedCount = st.count;
          s.inscribedValue = st.amount;
        } catch {
          /* stats are optional */
        }
      }
      return s;
    },
    TTL,
    force,
  );
}

export function addrTxs(c: Chain, a: string, force = false): Promise<Tx[]> {
  return cached(`t:${c.id}:${a}`, () => getJson<Tx[]>(`${c.api}/address/${a}/txs`), TTL, force);
}

export function addrUtxos(c: Chain, a: string, force = false): Promise<Utxo[]> {
  return cached(`u:${c.id}:${a}`, () => getJson<Utxo[]>(`${c.api}/address/${a}/utxo`), TTL, force);
}

// ---------- inscriptions (Nintondo) ----------

export function inscriptions(c: Chain, a: string, page: number): Promise<{ pages: number; count: number; inscriptions: InscriptionItem[] }> {
  if (!c.search) return Promise.resolve({ pages: 0, count: 0, inscriptions: [] });
  return cached(`i:${c.id}:${a}:${page}`, () => getJson(`${c.search}/search?account=${encodeURIComponent(a)}&page_size=24&page=${page}`), 5 * TTL);
}

export function inscriptionInfo(c: Chain, id: string): Promise<InscriptionInfo> {
  return cached(`ii:${c.id}:${id}`, () => getJson(`${c.search}/${encodeURIComponent(id)}/info`), 60 * TTL);
}

/** Where an inscription sits now. Nintondo returns location as txid i vout i offset i number. */
export function inscriptionLocation(c: Chain, id: string): Promise<InscriptionLocation> {
  return cached(`il:${c.id}:${id}`, async () => {
    const d = await getJson<{ owner: string; location: string; value: number }>(`${c.api}/location/${encodeURIComponent(id)}`);
    const [txid, vout, offset] = d.location.split('i');
    return { owner: d.owner, txid, vout: Number(vout), offset, value: d.value };
  }, 5 * TTL);
}

export function previewUrl(c: Chain, id: string): string {
  return `${c.content}/preview/${encodeURIComponent(id)}`;
}

export const isInscriptionId = (s: string) => /^[0-9a-f]{64}i\d+$/.test(s);

// ---------- prices ----------

export interface Price {
  usd: number;
  change: number | null;
}

const PRICE_KEY = 'ssw:prices';
const PRICE_TTL = 5 * 60_000;

export function cachedPrices(): { ts: number; data: Partial<Record<ChainId, Price>> } | null {
  try {
    return JSON.parse(localStorage.getItem(PRICE_KEY) || 'null');
  } catch {
    return null;
  }
}

export async function prices(force = false): Promise<Partial<Record<ChainId, Price>>> {
  const c = cachedPrices();
  if (!force && c && Date.now() - c.ts < PRICE_TTL) return c.data;
  try {
    const ids = CHAIN_IDS.map((id) => CHAINS[id].gecko).join(',');
    const d = await getJson<Record<string, { usd: number; usd_24h_change?: number }>>(`https://api.coingecko.com/api/v3/simple/price?ids=${ids}&vs_currencies=usd&include_24hr_change=true`);
    const data: Partial<Record<ChainId, Price>> = {};
    for (const id of CHAIN_IDS) {
      const p = d[CHAINS[id].gecko];
      if (p && typeof p.usd === 'number') data[id] = { usd: p.usd, change: p.usd_24h_change ?? null };
    }
    localStorage.setItem(PRICE_KEY, JSON.stringify({ ts: Date.now(), data }));
    return data;
  } catch {
    return c?.data ?? {};
  }
}
