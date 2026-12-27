// TEMPORARY STUB, branch-only. The real data layer for Bellscoin, Pepecoin and Dingocoin (DB_ALTS:
// rich lists, big txs, miners, daily stats, collections) is built on another branch and replaces this
// file at integration. Every function here answers "no data yet" so the pages render their empty
// states. Keep the exported names and shapes in step with the agreed interface.

export type AltChain = 'bells' | 'pep' | 'dingo';

export interface AltRichRow {
  rank: number;
  address: string;
  balance: number; // base units (1 coin = 100,000,000)
  tx_count: number | null;
}

export interface AltDist {
  tiers?: { n: number; bal: number }[];
  bands?: { min: number; max: number | null; n: number; bal: number }[];
}

export interface AltBigTx {
  txid: string;
  height: number;
  time: number;
  value: number;
  fee: number | null;
  top_address: string | null;
}

export interface AltMiner {
  address: string;
  blocks: number;
  share: number;
}

export interface AltDay {
  day: string | number; // 'YYYY-MM-DD' or unix seconds
  txs: number | null;
  volume: number | null;
  difficulty: number | null;
  hashrate: number | null;
  blocks: number | null;
}

export interface AltCollection {
  slug: string;
  name: string;
  supply: number | null;
  owners: number | null;
  icon: string | null; // image URL or inscription id
}

export async function richList(_db: D1Database, _chain: AltChain, _page: number): Promise<{ rows: AltRichRow[]; total: number; updated_at: number | null }> {
  return { rows: [], total: 0, updated_at: null };
}

export async function richMeta(_db: D1Database, _chain: AltChain): Promise<{ source: string; supply: number | null; dist: AltDist | null; at: number } | null> {
  return null;
}

export async function bigTxs(_db: D1Database, _chain: AltChain, _hours: number): Promise<AltBigTx[]> {
  return [];
}

export async function miners(_db: D1Database, _chain: AltChain, _days: number): Promise<AltMiner[]> {
  return [];
}

export async function statsDaily(_db: D1Database, _chain: AltChain, _days: number): Promise<AltDay[]> {
  return [];
}

export async function collections(_db: D1Database, _chain: AltChain): Promise<AltCollection[]> {
  return [];
}

export async function addressRank(_db: D1Database, _chain: AltChain, _address: string): Promise<{ rank: number; balance: number } | null> {
  return null;
}

export async function backfillProgress(_db: D1Database, _chain: AltChain): Promise<{ height: number; tip: number; pct: number } | null> {
  return null;
}
