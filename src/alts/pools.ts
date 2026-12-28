// Pool watch: which pool really merge-mines each aux chain, and the AuxPoW chain ID each chain uses.
//
// An AuxPoW block carries the parent (Litecoin) coinbase transaction as proof of work, and pools write
// their tag into that coinbase (/F2Pool/, Mined by AntPool, /ViaBTC/, /LP/ ...). Reading it tells us who
// found the aux block, which is the only way to check pool support claims against reality. The hourly job
// samples the newest blocks of every chain whose public API exposes the AuxPoW proof; Dogecoin pool shares
// come from SoChain (src/lib/daily.ts) instead. Bellscoin, Junkcoin and Shibacoin explorers strip the
// proof, so they are not covered.
//
// Chain IDs come from the version of the newest block (version >> 16), so the registry page shows what
// each chain uses today rather than what a README says.
import type { Run } from './http';

export type WatchId = 'pep' | 'dingo' | 'lky' | 'crc' | 'trmp' | 'soq';
type WatchSrc = { kind: 'iquidus-json' | 'iquidus-raw' | 'esplora-raw' | 'btcrpc'; base: string };

export const WATCH: Record<WatchId, WatchSrc> = {
  pep: { kind: 'iquidus-raw', base: 'https://pepeblocks.com' },
  dingo: { kind: 'iquidus-json', base: 'https://explorer.dingocoin.com' },
  lky: { kind: 'esplora-raw', base: 'https://luckyscan.org/api' },
  crc: { kind: 'esplora-raw', base: 'https://crc-api.s3na.xyz' },
  trmp: { kind: 'iquidus-json', base: 'https://explorer.trumpow.meme' },
  soq: { kind: 'btcrpc', base: 'https://xplorer.soqu.org/api' },
};
export const WATCH_IDS = Object.keys(WATCH) as WatchId[];

/** Newest blocks sampled per chain per hourly run (two requests each). */
const SAMPLE = 10;

/** Coinbase tag patterns, checked in order. Unmatched tags are stored so the list can grow. */
const POOL_TAGS: [RegExp, string][] = [
  [/F2Pool/i, 'F2Pool'],
  [/AntPool/i, 'AntPool'],
  [/ViaBTC/i, 'ViaBTC'],
  [/\/LP\//, 'LitecoinPool.org'],
  [/LuxxPool/i, 'LuxxPool'],
  [/kupool/i, 'Kupool'],
  [/NiceHash/i, 'NiceHash'],
  [/LUXOR/i, 'Luxor'],
  [/binance/i, 'Binance Pool'],
  [/emcd/i, 'EMCD'],
  [/mining-?dutch/i, 'Mining Dutch'],
  [/solopool/i, 'solopool.org'],
  [/kryptex/i, 'Kryptex'],
  [/prohashing/i, 'Prohashing'],
  [/poolin/i, 'Poolin'],
  [/zsolo/i, 'zSolo'],
  [/unmineable/i, 'unMineable'],
  [/vipor/i, 'Vipor'],
  [/hash700/i, 'Hash700'],
  [/longpool/i, 'LongPool'],
];

export const UNKNOWN_POOL = 'Unknown';
export const DIRECT = 'Not merge-mined';

export function poolFromTag(tag: string): string {
  for (const [re, name] of POOL_TAGS) if (re.test(tag)) return name;
  return UNKNOWN_POOL;
}

/** Solo services: the finder is paid the whole block directly. Checked before the pool list. */
const SOLO_TAGS: [RegExp, string][] = [
  [/mining-?dutch.{0,4}solo/i, 'Mining-Dutch solo'],
  [/solopool\.org/i, 'solopool.org'],
  [/solopool\.eu/i, 'solopool.eu'],
  [/mysolopool/i, 'MySoloPool'],
  [/zsolo/i, 'zSolo'],
  [/solo\.?ckpool|ckpool/i, 'CKPool solo'],
  [/solo/i, 'Solo pool'],
];

/** Pools litecoinspace.org and our own list do not know yet. Their blocks are not solo. */
const EXTRA_POOLS: [RegExp, string][] = [
  [/honest\.money/i, 'honest.money'],
  [/stratumx/i, 'StratumX'],
  [/poolmine\.xyz/i, 'PoolMine.xyz'],
  [/nodestratum/i, 'nodeStratum'],
  [/fenixpool/i, 'FenixPool'],
  [/kraskuspool/i, 'KraskusPool'],
  [/hashpoolpro/i, 'HashPoolPro'],
  [/cyberpool/i, 'CyberPool'],
  [/dwarfminer/i, 'DwarfMiner'],
  [/hash2coin/i, 'hash2coin'],
  [/miners\.science/i, 'miners.science'],
  [/okminer/i, 'okminer'],
  [/MinersMe/i, 'MinersMe'],
  [/zergpool/i, 'zergpool'],
  [/zpool/i, 'zpool'],
  [/aikapool/i, 'AikaPool'],
  [/rplant/i, 'rplant'],
  [/dogegogo/i, 'dogegogo.com'],
  [/spiderpool/i, 'Spiderpool'],
  [/sbicrypto/i, 'SBI Crypto'],
  [/hashspace/i, 'Hash Space'],
  [/dxpool/i, 'DxPool'],
  [/k1pool/i, 'K1Pool'],
  [/molepool/i, 'molepool'],
  [/sigmapool/i, 'Sigmapool'],
  [/hash-?hut/i, 'hash-hut'],
  [/btc\.com/i, 'BTC.com'],
  [/lsoftware|ls-tech/i, 'LSoftware DMCC'],
];

export type Classified = { kind: 'solo'; via: string } | { kind: 'pool'; name: string } | { kind: 'unknown' };

export function classify(tag: string): Classified {
  for (const [re, via] of SOLO_TAGS) if (re.test(tag)) return { kind: 'solo', via };
  const p = poolFromTag(tag);
  if (p !== UNKNOWN_POOL) return { kind: 'pool', name: p };
  for (const [re, name] of EXTRA_POOLS) if (re.test(tag)) return { kind: 'pool', name };
  return { kind: 'unknown' };
}

/**
 * The human part of a coinbase tag: slash-delimited names (/F2Pool/), domains (solopool.org) and words of
 * six or more letters. Extranonce bytes that happen to be printable are dropped. Empty when nothing reads.
 */
export function cleanTag(tag: string | null | undefined): string {
  if (!tag) return '';
  const keep = tag
    .split(' ')
    .map((t) => {
      const m = t.match(/\/[A-Za-z0-9.\-_ ]{3,}\/(-?[A-Za-z]+)?/) ?? t.match(/[A-Za-z0-9-]{2,}\.(com|org|net|io|eu|pro|money|science|xyz|cc|me|info)\b/i) ?? t.match(/[A-Za-z][A-Za-z0-9]{5,}/);
      return m ? m[0] : '';
    })
    .filter((t) => t && !/^mm[A-Za-z0-9]{0,6}$/.test(t));
  if (!keep.length) {
    const words = tag.match(/[A-Za-z][A-Za-z ,.!']{7,}/);
    if (!words) return '';
    // "Made in USA, XBiV v": the words before a comma, when they are a phrase, drop the extranonce tail.
    const head = words[0].split(',')[0].trim();
    return (head.split(' ').length >= 2 ? head : words[0].trim().replace(/[ ,]+$/, '')).slice(0, 40);
  }
  return [...new Set(keep)].join(' ').slice(0, 40);
}

/** Printable runs of 3 or more characters, joined, at most 60 characters. */
export function tagText(b: Uint8Array, max = 60): string {
  const out: string[] = [];
  let cur = '';
  for (const c of b) {
    if (c >= 32 && c < 127) cur += String.fromCharCode(c);
    else {
      if (cur.length >= 3) out.push(cur);
      cur = '';
    }
  }
  if (cur.length >= 3) out.push(cur);
  return out.join(' ').slice(0, max);
}

const hexBytes = (h: string) => {
  const s = h.trim().replace(/^"|"$/g, '');
  if (!/^[0-9a-fA-F]*$/.test(s) || s.length % 2) throw new Error('not hex');
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16);
  return out;
};
const u32 = (b: Uint8Array, i: number) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;
function varint(b: Uint8Array, i: number): [number, number] {
  const n = b[i];
  if (n < 0xfd) return [n, i + 1];
  if (n === 0xfd) return [b[i + 1] | (b[i + 2] << 8), i + 3];
  if (n === 0xfe) return [u32(b, i + 1), i + 5];
  throw new Error('varint too large');
}

/**
 * Parent coinbase scriptSig from a raw serialized aux block, or null when the block is not AuxPoW
 * (version bit 0x100 clear, mined directly on the chain).
 */
export function parentCoinbase(raw: Uint8Array): { script: Uint8Array | null; version: number; time: number } {
  if (raw.length < 80) throw new Error('short block');
  const version = u32(raw, 0);
  const time = u32(raw, 68);
  if (!(version & 0x100)) return { script: null, version, time };
  let i = 80 + 4; // header, then the parent coinbase transaction's version
  let [n, j] = varint(raw, i);
  if (n === 0) [n, j] = varint(raw, j + 1); // segwit marker and flag
  i = j + 36; // first input's outpoint
  const [len, k] = varint(raw, i);
  if (k + len > raw.length) throw new Error('truncated coinbase');
  return { script: raw.slice(k, k + len), version, time };
}

interface Seen {
  height: number;
  time: number;
  pool: string;
  tag: string | null;
  version: number;
  /** Whole readable parent coinbase text, for the solo registry. */
  full: string | null;
}

async function tipOf(run: Run, s: WatchSrc): Promise<number> {
  const t = s.kind === 'esplora-raw' || s.kind === 'btcrpc' ? await run.get(`${s.base}/blocks/tip/height`) : await run.get(`${s.base}/api/getblockcount`);
  const n = Number(t.trim());
  if (!Number.isInteger(n) || n <= 0) throw new Error(`bad tip from ${s.base}`);
  return n;
}

async function readBlock(run: Run, s: WatchSrc, height: number): Promise<Seen> {
  let script: Uint8Array | null;
  let version: number;
  let time: number;
  if (s.kind === 'iquidus-json' || s.kind === 'btcrpc') {
    type J = { version: number; time: number; auxpow?: { tx?: { vin?: { coinbase?: string }[] } } };
    const d =
      s.kind === 'btcrpc'
        ? await run.json<J>(`${s.base}/block/${height}`)
        : await run.json<J>(`${s.base}/api/getblock?hash=${(await run.get(`${s.base}/api/getblockhash?index=${height}`)).trim().replace(/^"|"$/g, '')}`);
    version = d.version;
    time = d.time;
    const cb = d.auxpow?.tx?.vin?.[0]?.coinbase;
    script = cb ? hexBytes(cb) : null;
  } else {
    const hash = (await run.get(s.kind === 'esplora-raw' ? `${s.base}/block-height/${height}` : `${s.base}/api/getblockhash?index=${height}`)).trim().replace(/^"|"$/g, '');
    let raw: Uint8Array;
    if (s.kind === 'esplora-raw') raw = await run.bytes(`${s.base}/block/${hash}/raw`);
    else raw = hexBytes(await run.get(`${s.base}/api/getblock?hash=${hash}`));
    ({ script, version, time } = parentCoinbase(raw));
  }
  if (!script) return { height, time, pool: DIRECT, tag: null, version, full: null };
  const tag = tagText(script, 120);
  const c = classify(tag);
  const pool = c.kind === 'pool' ? c.name : c.kind === 'solo' ? c.via : UNKNOWN_POOL;
  return { height, time, pool, tag: c.kind === 'unknown' ? tag.slice(0, 60) : null, version, full: tag.slice(0, 100) || null };
}

/** Sample the newest blocks of every watched chain. Returns blocks stored per chain, or the error. */
export async function watchPools(db: D1Database, mkRun: () => Run): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  await Promise.all(
    WATCH_IDS.map(async (id) => {
      const s = WATCH[id];
      const run = mkRun();
      try {
        const tip = await tipOf(run, s);
        const lo = tip - SAMPLE + 1;
        const have = new Set(
          (await db.prepare('SELECT height FROM aux_blocks WHERE chain = ? AND height BETWEEN ? AND ?').bind(id, lo, tip).all<{ height: number }>()).results.map((r) => r.height),
        );
        const seen: Seen[] = [];
        for (let h = tip; h >= lo; h--) {
          if (have.has(h)) continue;
          try {
            seen.push(await readBlock(run, s, h));
          } catch (e) {
            if (!seen.length) throw e;
            break; // keep what we have; the next run fills the gap if it is still recent
          }
        }
        if (seen.length) {
          const put = db.prepare('INSERT OR REPLACE INTO aux_blocks (chain, height, time, pool, tag) VALUES (?, ?, ?, ?, ?)');
          const stmts = seen.map((b) => put.bind(id, b.height, b.time, b.pool, b.tag));
          const v = seen[0];
          // Solo registry: solo pool, unrecognised or mined directly (address not read for aux chains).
          const solo = db.prepare('INSERT OR REPLACE INTO solo_blocks (chain, height, time, hash, address, tag, kind, via, reward) VALUES (?, ?, ?, NULL, NULL, ?, ?, ?, NULL)');
          for (const b of seen) {
            const c = b.full ? classify(b.full) : null;
            if (b.pool === DIRECT) stmts.push(solo.bind(id, b.height, b.time, null, 'unknown', 'Mined directly'));
            else if (c && c.kind !== 'pool') stmts.push(solo.bind(id, b.height, b.time, b.full, c.kind, c.kind === 'solo' ? c.via : null));
          }
          stmts.push(db.prepare('INSERT OR REPLACE INTO aux_chain_ids (chain, chain_id, version, height, at) VALUES (?, ?, ?, ?, ?)').bind(id, v.version >>> 16, v.version, v.height, Math.floor(Date.now() / 1000)));
          await db.batch(stmts);
        }
        out[id] = { tip, stored: seen.length };
      } catch (e) {
        out[id] = { error: e instanceof Error ? e.message : String(e) };
      }
    }),
  );
  return out;
}

// ---------- chain IDs for chains the pool watch does not read ----------

type IdSrc = { kind: 'esplora'; url: string } | { kind: 'iquidus'; base: string };
const ID_SOURCES: Record<string, IdSrc> = {
  doge: { kind: 'esplora', url: 'https://doge-mainnet-api.nintondo.io/blocks' },
  bells: { kind: 'esplora', url: 'https://bells-mainnet-api.nintondo.io/blocks' },
  shic: { kind: 'esplora', url: 'https://explorer.shibapow.com/api/v1/blocks?limit=1' },
  jkc: { kind: 'iquidus', base: 'https://explorer.junk-coin.com' },
};

export async function refreshChainIds(db: D1Database, mkRun: () => Run): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  const t = Math.floor(Date.now() / 1000);
  await Promise.all(
    Object.entries(ID_SOURCES).map(async ([id, s]) => {
      const run = mkRun();
      try {
        let version: number;
        let height: number;
        if (s.kind === 'esplora') {
          const list = await run.json<{ height: number; version: number }[]>(s.url);
          ({ version, height } = list[0]);
        } else {
          height = Number((await run.get(`${s.base}/api/getblockcount`)).trim());
          const hash = (await run.get(`${s.base}/api/getblockhash?index=${height}`)).trim().replace(/^"|"$/g, '');
          ({ version } = await run.json<{ version: number }>(`${s.base}/api/getblock?hash=${hash}`));
        }
        if (!Number.isInteger(version) || !Number.isInteger(height)) throw new Error('bad block');
        await db.prepare('INSERT OR REPLACE INTO aux_chain_ids (chain, chain_id, version, height, at) VALUES (?, ?, ?, ?, ?)').bind(id, version >>> 16, version, height, t).run();
        out[id] = { chainId: version >>> 16, height };
      } catch (e) {
        out[id] = { error: e instanceof Error ? e.message : String(e) };
      }
    }),
  );
  return out;
}

// ---------- reads ----------

export interface PoolShare {
  pool: string;
  blocks: number;
  share: number;
}
export interface ChainPools {
  chain: string;
  total: number;
  rows: PoolShare[];
  latest: number | null; // newest sampled block time
  unknownTags: string[];
}

/** Pool shares per watched chain over the last `days` days, largest first. */
export async function poolShares(db: D1Database, days = 7): Promise<ChainPools[]> {
  const since = Math.floor(Date.now() / 1000) - days * 86400;
  const [rows, latest, tags] = await Promise.all([
    db.prepare('SELECT chain, pool, COUNT(*) AS blocks FROM aux_blocks WHERE time >= ? GROUP BY chain, pool').bind(since).all<{ chain: string; pool: string; blocks: number }>(),
    db.prepare('SELECT chain, MAX(time) AS t FROM aux_blocks GROUP BY chain').all<{ chain: string; t: number }>(),
    db.prepare("SELECT chain, tag, COUNT(*) AS n FROM aux_blocks WHERE time >= ? AND tag IS NOT NULL AND chain != 'dgb' GROUP BY chain, tag ORDER BY n DESC LIMIT 40").bind(since).all<{ chain: string; tag: string; n: number }>(),
  ]).catch(() => [{ results: [] }, { results: [] }, { results: [] }] as never);
  return WATCH_IDS.map((chain) => {
    const mine = rows.results.filter((r) => r.chain === chain);
    const total = mine.reduce((a, r) => a + r.blocks, 0);
    return {
      chain,
      total,
      rows: mine.map((r) => ({ pool: r.pool, blocks: r.blocks, share: total ? r.blocks / total : 0 })).sort((a, b) => b.blocks - a.blocks),
      latest: latest.results.find((r) => r.chain === chain)?.t ?? null,
      unknownTags: tags.results.filter((r) => r.chain === chain).map((r) => r.tag).slice(0, 5),
    };
  });
}

export interface ChainIdSeen {
  chain: string;
  chainId: number;
  version: number;
  height: number;
  at: number;
}

export async function chainIdsSeen(db: D1Database): Promise<ChainIdSeen[]> {
  return (
    await db
      .prepare('SELECT chain, chain_id AS chainId, version, height, at FROM aux_chain_ids')
      .all<ChainIdSeen>()
      .catch(() => ({ results: [] as ChainIdSeen[] }))
  ).results;
}

export async function prunePools(db: D1Database): Promise<number> {
  const r = await db.prepare('DELETE FROM aux_blocks WHERE time < ?').bind(Math.floor(Date.now() / 1000) - 35 * 86400).run();
  return r.meta.changes;
}
