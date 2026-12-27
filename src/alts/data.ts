// Read side of src/alts: small typed queries for the explorer pages. All functions take the DB_ALTS
// binding and a chain, never throw on an empty table (they return empty lists or null), and do bounded
// work (indexed lookups, LIMITs) so they are safe on every page view.
import { ALT_CHAINS, type AltChain } from './chains';
import type { DistTier } from './jobs';

const now = () => Math.floor(Date.now() / 1000);
const dayOf = (ts: number) => new Date(ts * 1000).toISOString().slice(0, 10);
const safe = <T>(p: Promise<T>, fallback: T): Promise<T> => p.catch((e) => (console.error('alts read', String(e)), fallback));

export interface RichRow {
  rank: number;
  address: string;
  balance: number; // base units (1e-8 coin); rounded past 2^53, use balanceStr for exact values
  balanceStr: string; // exact base units (Dingocoin balances pass 2^53)
  txCount: number | null;
  /** Balance in the snapshot 1 and 7 days ago, null when the address was not in that day's list. */
  balance1d: number | null;
  balance7d: number | null;
  /** Rank 1 day ago, null when not ranked then. */
  rank1d: number | null;
}
export interface RichPage {
  rows: RichRow[];
  page: number;
  pageSize: number;
  total: number; // rows in the current list
  pages: number;
  updatedAt: number | null; // unix seconds
}

/** One page of the current rich list (Dingocoin top 500, Pepecoin top 1000 once the backfill is done). */
export async function richList(db: D1Database, chain: AltChain, page = 1, pageSize = 100): Promise<RichPage> {
  const size = Math.min(500, Math.max(1, Math.floor(pageSize) || 100));
  const pg = Math.max(1, Math.floor(page) || 1);
  const t = now();
  const [rows, count] = await Promise.all([
    safe(
      db
        .prepare(
          `SELECT r.rank, r.address, r.balance, CAST(r.balance AS TEXT) AS bs, r.tx_count, r.updated_at, d1.balance AS b1, d1.rank AS k1, d7.balance AS b7
           FROM rich_list r
           LEFT JOIN rich_daily d1 ON d1.chain = r.chain AND d1.day = ?2 AND d1.address = r.address
           LEFT JOIN rich_daily d7 ON d7.chain = r.chain AND d7.day = ?3 AND d7.address = r.address
           WHERE r.chain = ?1 AND r.rank > ?4 ORDER BY r.rank LIMIT ?5`,
        )
        .bind(chain, dayOf(t - 86400), dayOf(t - 7 * 86400), (pg - 1) * size, size)
        .all<{ rank: number; address: string; balance: number; bs: string; tx_count: number | null; updated_at: number; b1: number | null; k1: number | null; b7: number | null }>()
        .then((r) => r.results),
      [],
    ),
    safe(db.prepare('SELECT COUNT(*) AS n, MAX(updated_at) AS at FROM rich_list WHERE chain = ?').bind(chain).first<{ n: number; at: number | null }>(), null),
  ]);
  const total = count?.n ?? 0;
  return {
    rows: rows.map((r) => ({ rank: r.rank, address: r.address, balance: r.balance, balanceStr: String(r.bs ?? r.balance), txCount: r.tx_count, balance1d: r.b1, balance7d: r.b7, rank1d: r.k1 })),
    page: pg,
    pageSize: size,
    total,
    pages: Math.max(1, Math.ceil(total / size)),
    updatedAt: count?.at ?? null,
  };
}

export interface RichMeta {
  source: 'dingo-explorer' | 'backfill' | 'backfill-partial' | string;
  supplyCoins: number | null; // coins, not base units
  dist: DistTier[] | null; // holder bands with their share of supply
  at: number; // unix seconds
}

export async function richMeta(db: D1Database, chain: AltChain): Promise<RichMeta | null> {
  const r = await safe(db.prepare('SELECT source, supply, dist_json, at FROM rich_meta WHERE chain = ?').bind(chain).first<{ source: string; supply: number | null; dist_json: string | null; at: number }>(), null);
  if (!r) return null;
  let dist: DistTier[] | null = null;
  try {
    dist = r.dist_json ? (JSON.parse(r.dist_json) as DistTier[]) : null;
  } catch {
    dist = null;
  }
  return { source: r.source, supplyCoins: r.supply, dist, at: r.at };
}

export interface BigTx {
  txid: string;
  height: number;
  time: number;
  value: number; // base units
  fee: number | null;
  topAddress: string | null;
}
export type TxWindow = '24h' | '7d' | '30d';
const WINDOW: Record<TxWindow, number> = { '24h': 86400, '7d': 7 * 86400, '30d': 30 * 86400 };

/** Largest transactions by output value in the window, biggest first. */
export async function bigTxs(db: D1Database, chain: AltChain, window: TxWindow = '24h', limit = 25): Promise<BigTx[]> {
  const n = Math.min(100, Math.max(1, Math.floor(limit) || 25));
  const rows = await safe(
    db
      .prepare('SELECT txid, height, time, value, fee, top_address FROM big_txs WHERE chain = ? AND time >= ? ORDER BY value DESC LIMIT ?')
      .bind(chain, now() - (Object.hasOwn(WINDOW, window) ? WINDOW[window] : WINDOW['24h']), n)
      .all<{ txid: string; height: number; time: number; value: number; fee: number | null; top_address: string | null }>()
      .then((r) => r.results),
    [],
  );
  return rows.map((r) => ({ txid: r.txid, height: r.height, time: r.time, value: r.value, fee: r.fee, topAddress: r.top_address }));
}

export interface MinerRow {
  address: string; // '?' = coinbase paid no decodable address
  blocks: number;
  share: number; // 0..1 of blocks in the window
}
export interface MinerStats {
  days: number;
  totalBlocks: number;
  rows: MinerRow[];
}

/** Coinbase payout addresses by blocks found over the last `days` UTC days (today included). */
export async function miners(db: D1Database, chain: AltChain, days = 7, limit = 25): Promise<MinerStats> {
  const d = Math.min(365, Math.max(1, Math.floor(days) || 7));
  const since = dayOf(now() - (d - 1) * 86400);
  const rows = await safe(
    db
      .prepare('SELECT address, SUM(blocks) AS blocks FROM miners WHERE chain = ? AND day >= ? GROUP BY address ORDER BY blocks DESC')
      .bind(chain, since)
      .all<{ address: string; blocks: number }>()
      .then((r) => r.results),
    [],
  );
  const total = rows.reduce((s, r) => s + r.blocks, 0);
  return { days: d, totalBlocks: total, rows: rows.slice(0, Math.max(1, limit)).map((r) => ({ address: r.address, blocks: r.blocks, share: total ? r.blocks / total : 0 })) };
}

export interface StatsDay {
  day: string; // YYYY-MM-DD (UTC); the last row is today so far
  txs: number;
  volume: number; // base units; rounded past 2^53, use volumeStr for exact values
  volumeStr: string; // exact base units
  difficulty: number | null;
  hashrate: number | null; // H/s (estimated from difficulty on Bellscoin and Pepecoin)
  blocks: number;
}

/** Daily stats for the last `days` days, oldest first. */
export async function statsDaily(db: D1Database, chain: AltChain, days = 30): Promise<StatsDay[]> {
  const d = Math.min(730, Math.max(1, Math.floor(days) || 30));
  return safe(
    db
      .prepare('SELECT day, txs, volume, CAST(volume AS TEXT) AS volumeStr, difficulty, hashrate, blocks FROM stats_daily WHERE chain = ? AND day >= ? ORDER BY day')
      .bind(chain, dayOf(now() - (d - 1) * 86400))
      .all<StatsDay>()
      .then((r) => r.results),
    [],
  );
}

export interface Collection {
  slug: string;
  name: string;
  supply: number;
  owners: number;
  icon: string | null; // inscription id; thumbnail at {insc.content}/preview/{icon}
  created: number | null;
  updatedAt: number;
}
export type CollectionSort = 'owners' | 'supply' | 'new' | 'name';
const COLL_ORDER: Record<CollectionSort, string> = { owners: 'owners DESC, supply DESC', supply: 'supply DESC', new: 'created DESC', name: 'name COLLATE NOCASE' };

/** Inscription collections (Bellscoin, Pepecoin; Dingocoin has none). */
export async function collections(db: D1Database, chain: AltChain, sort: CollectionSort = 'owners'): Promise<Collection[]> {
  const rows = await safe(
    db
      .prepare(`SELECT slug, name, supply, owners, icon, created, updated_at FROM collections WHERE chain = ? ORDER BY ${Object.hasOwn(COLL_ORDER, sort) ? COLL_ORDER[sort] : COLL_ORDER.owners} LIMIT 500`)
      .bind(chain)
      .all<{ slug: string; name: string; supply: number | null; owners: number | null; icon: string | null; created: number | null; updated_at: number }>()
      .then((r) => r.results),
    [],
  );
  return rows.map((r) => ({ slug: r.slug, name: r.name, supply: r.supply ?? 0, owners: r.owners ?? 0, icon: r.icon, created: r.created, updatedAt: r.updated_at }));
}

export interface AddressRank {
  rank: number | null; // null = below the counted range
  balance: number; // base units
  /** How the rank was found: the published rich list, or counted from backfill balances. */
  source: 'rich_list' | 'balances';
  /** rank is exact up to this many places; beyond it rank is null. */
  of: number;
}

const RANK_COUNT_CAP = 100_000;

/** Rank of an address on its chain, or null when we hold no balance data for it. */
export async function addressRank(db: D1Database, chain: AltChain, address: string): Promise<AddressRank | null> {
  if (!address || address.length > 100) return null;
  const r = await safe(db.prepare('SELECT rank, balance FROM rich_list WHERE chain = ? AND address = ?').bind(chain, address).first<{ rank: number; balance: number }>(), null);
  const listed = await safe(db.prepare('SELECT COUNT(*) AS n FROM rich_list WHERE chain = ?').bind(chain).first<{ n: number }>(), null);
  if (r) return { rank: r.rank, balance: r.balance, source: 'rich_list', of: listed?.n ?? r.rank };
  // Pepecoin: every address has a balance row once the backfill passes it. Count richer addresses,
  // capped so a dust address costs a bounded index range scan.
  const b = await safe(db.prepare('SELECT balance FROM balances WHERE chain = ? AND address = ?').bind(chain, address).first<{ balance: number }>(), null);
  if (!b) return null;
  if (b.balance <= 0) return { rank: null, balance: b.balance, source: 'balances', of: RANK_COUNT_CAP };
  const c = await safe(
    db.prepare('SELECT COUNT(*) AS n FROM (SELECT 1 FROM balances WHERE chain = ? AND balance > ? LIMIT ?)').bind(chain, b.balance, RANK_COUNT_CAP).first<{ n: number }>(),
    null,
  );
  if (!c) return null;
  return { rank: c.n >= RANK_COUNT_CAP ? null : c.n + 1, balance: b.balance, source: 'balances', of: RANK_COUNT_CAP };
}

export interface BackfillProgress {
  height: number; // last block folded into balances (0 = not started past genesis)
  tip: number | null; // chain tip on the last run
  pct: number; // 0..100, two decimals
  done: boolean; // within 20 blocks of the tip: the rich list is built from balances
  updatedAt: number;
  /** Days left at the average pace since the crawl started (null when unknown or done). */
  etaDays: number | null;
  paused: boolean; // upstream asked us to back off
}

/** Pepecoin full-history backfill progress; null for chains without a backfill or before it starts. */
export async function backfillProgress(db: D1Database, chain: AltChain): Promise<BackfillProgress | null> {
  const r = await safe(
    db
      .prepare("SELECT height, tip, updated_at, started_at, retry_at FROM crawl_cursor WHERE chain = ? AND kind = 'backfill'")
      .bind(chain)
      .first<{ height: number; tip: number | null; updated_at: number; started_at: number | null; retry_at: number | null }>(),
    null,
  );
  if (!r || r.height < 0) return null;
  const pct = r.tip ? Math.min(100, Math.floor((r.height / r.tip) * 10000) / 100) : 0;
  const done = r.tip !== null && r.height >= r.tip - 20;
  let etaDays: number | null = null;
  if (!done && r.started_at && r.tip && r.height > 0 && r.updated_at > r.started_at) {
    const perDay = r.height / ((r.updated_at - r.started_at) / 86400);
    if (perDay > 0) etaDays = Math.round(((r.tip - r.height) / perDay) * 10) / 10;
  }
  return { height: r.height, tip: r.tip, pct: done ? 100 : pct, done, updatedAt: r.updated_at, etaDays, paused: !!r.retry_at && r.retry_at > now() };
}

export { ALT_CHAINS };
