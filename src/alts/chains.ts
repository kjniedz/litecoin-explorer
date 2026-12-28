// Crawl adapters: block headers and full block transactions for each chain, normalized. Bellscoin and
// Pepecoin read Nintondo Esplora (/blocks/:height, /block/:hash/txs/:start with prevouts), Dingocoin
// reads the official Dingocoin explorer REST API. Base URLs and address versions come from
// src/esplora/config.ts so the explorer pages and the crawlers always agree.
import { CHAINS, type ChainConf } from '../esplora/config';
import { scriptToAddress } from './addr';
import { UpstreamError, type Run } from './http';

export type AltChain = 'bells' | 'pep' | 'dingo';
export const ALT_CHAINS: readonly AltChain[] = ['bells', 'pep', 'dingo'];
export const isAltChain = (s: string | null | undefined): s is AltChain => s === 'bells' || s === 'pep' || s === 'dingo';

export interface CBlock {
  height: number;
  hash: string;
  time: number;
  txCount: number;
  difficulty: number;
  /** All outputs in the block, coinbase included (Esplora only). */
  totalOut?: number;
}
export interface CIo {
  address?: string;
  value: number; // base units
}
export interface CTx {
  txid: string;
  coinbase: boolean;
  /** Spent outputs; value/address can be missing on Dingocoin, where the API leaves them out. */
  ins: { address?: string; value: number | null }[];
  outs: CIo[];
  fee: number | null;
}

export interface Adapter {
  chain: AltChain;
  conf: ChainConf;
  tip(run: Run): Promise<number>;
  /** Up to n blocks, newest first, starting at height `top`. */
  headers(run: Run, top: number, n: number, tip: number): Promise<CBlock[]>;
  /** Transactions of a block from index `start`; pageSize tells how far one call reaches. */
  txs(run: Run, b: CBlock, start: number): Promise<CTx[]>;
  pageSize: number;
  /** Headers per call. */
  headerPage: number;
}

const conf = (c: AltChain): ChainConf => CHAINS[c]!;

/** Try each base in turn on outages (a 404 is an answer, not an outage). */
async function getAny<T>(run: Run, bases: string[], path: string): Promise<T> {
  let last: unknown = null;
  for (const b of bases) {
    try {
      return await run.json<T>(b + path);
    } catch (e) {
      if (!(e instanceof UpstreamError)) throw e;
      last = e;
    }
  }
  throw last ?? new UpstreamError('no base');
}

/* eslint-disable @typescript-eslint/no-explicit-any */
function esplora(chain: AltChain): Adapter {
  const c = conf(chain);
  const addr = async (o: any): Promise<string | undefined> => o?.scriptpubkey_address ?? (o?.scriptpubkey_type === 'p2pk' ? await scriptToAddress(o.scriptpubkey, c) : undefined);
  return {
    chain,
    conf: c,
    pageSize: 25,
    headerPage: 10,
    async tip(run) {
      const t = Number((await run.get(c.bases[0] + '/blocks/tip/height')).trim());
      if (!Number.isFinite(t) || t <= 0) throw new UpstreamError(`bad tip from ${c.bases[0]}`);
      return t;
    },
    async headers(run, top) {
      const rows = await getAny<any[]>(run, c.bases, `/blocks/${top}`);
      return rows.map((b) => ({ height: b.height, hash: b.id, time: b.timestamp, txCount: b.tx_count, difficulty: Number(b.difficulty) || 0, totalOut: typeof b.total_value === 'number' ? b.total_value : undefined }));
    },
    async txs(run, b, start) {
      const rows = await getAny<any[]>(run, c.bases, `/block/${b.hash}/txs/${start}`);
      return Promise.all(
        rows.map(async (t): Promise<CTx> => {
          const coinbase = !!t.vin?.[0]?.is_coinbase;
          const ins = coinbase ? [] : await Promise.all((t.vin ?? []).map(async (v: any) => ({ address: await addr(v.prevout), value: typeof v.prevout?.value === 'number' ? v.prevout.value : null })));
          const outs = await Promise.all((t.vout ?? []).map(async (o: any) => ({ address: await addr(o), value: Number(o.value) || 0 })));
          return { txid: t.txid, coinbase, ins, outs, fee: coinbase ? 0 : typeof t.fee === 'number' ? t.fee : null };
        }),
      );
    },
  };
}

const sats = (v: unknown): number | null => (v === null || v === undefined || v === '' ? null : Math.round(Number(v) * 1e8));

function dingo(): Adapter {
  const c = conf('dingo');
  const base = c.bases[0];
  const dj = async <T>(run: Run, path: string): Promise<T> => {
    const r = await run.json<{ success: boolean; data: T; error?: string }>(base + path);
    if (!r.success || r.data === null || r.data === undefined) throw new UpstreamError(r.error ?? `no data from ${path}`);
    return r.data;
  };
  return {
    chain: 'dingo',
    conf: c,
    pageSize: 100,
    headerPage: 50,
    async tip(run) {
      const s = await dj<any>(run, '/stats');
      const t = Number(s.height);
      if (!Number.isFinite(t) || t <= 0) throw new UpstreamError('bad Dingocoin tip');
      return t;
    },
    async headers(run, top, n, tip) {
      // The offset counts from the explorer's tip at request time; ask for a few extra in case it moved.
      const d = await dj<{ blocks: any[] }>(run, `/blocks?limit=${Math.min(100, n + 10)}&offset=${Math.max(0, tip - top)}`);
      return d.blocks.map((b) => ({ height: b.height, hash: b.hash, time: b.time, txCount: Array.isArray(b.tx) ? b.tx.length : (b.nTx ?? 0), difficulty: Number(b.difficulty) || 0 }));
    },
    async txs(run, b, start) {
      const d = await dj<{ transactions: any[] }>(run, `/blocks/${b.hash}/transactions?limit=100&offset=${start}`);
      return Promise.all(
        d.transactions.map(async (t): Promise<CTx> => {
          const coinbase = !t.vin?.[0]?.txid || (typeof t.vin?.[0]?.coinbase === 'string' && t.vin[0].coinbase.length > 0);
          const ins = coinbase ? [] : (t.vin ?? []).map((v: any) => ({ address: v.address ?? undefined, value: sats(v.value) }));
          const outs = await Promise.all(
            (t.vout ?? []).map(async (o: any) => ({
              address: o.scriptPubKey?.addresses?.[0] ?? o.scriptPubKey?.address ?? (await scriptToAddress(o.scriptPubKey?.hex, c)),
              value: o.valueSat !== undefined ? Number(o.valueSat) : (sats(o.value) ?? 0),
            })),
          );
          const known = ins.every((i: { value: number | null }) => i.value !== null);
          const fee = coinbase ? 0 : known ? ins.reduce((s: number, i: { value: number | null }) => s + (i.value ?? 0), 0) - outs.reduce((s, o) => s + o.value, 0) : null;
          return { txid: t.txid, coinbase, ins, outs, fee: fee !== null && fee >= 0 ? fee : null };
        }),
      );
    },
  };
}

const ADAPTERS: Record<AltChain, Adapter> = { bells: esplora('bells'), pep: esplora('pep'), dingo: dingo() };
export const adapter = (c: AltChain) => ADAPTERS[c];

/** Hosts and their [requests per second, concurrency] for a crawl run. */
export const RATES: Record<string, [number, number]> = {
  'pepe-mainnet-api.nintondo.io': [4, 4],
  'bells-mainnet-api.nintondo.io': [3, 3],
  'bells.quark.blue': [1, 1],
  'explorer.dingocoin.com': [2, 2],
  'pepe-mainnet-search.nintondo.io': [2, 2],
  'bells-mainnet-search.nintondo.io': [2, 2],
  // Pool watch and chain ID reads (src/alts/pools.ts), hourly and light.
  'pepeblocks.com': [0.5, 1],
  'luckyscan.org': [1, 1],
  'crc-api.s3na.xyz': [1, 1],
  'explorer.trumpow.meme': [1, 1],
  'explorer.junk-coin.com': [1, 1],
  'explorer.shibapow.com': [1, 1],
  'xplorer.soqu.org': [1, 1],
  'doge-mainnet-api.nintondo.io': [2, 2],
  // Solo block registry (src/alts/solo.ts), hourly.
  'digiexplorer.info': [3, 3],
  'litecoinspace.org': [1, 1],
  'api.coingecko.com': [1, 1],
  'api.coinpaprika.com': [1, 1],
};
