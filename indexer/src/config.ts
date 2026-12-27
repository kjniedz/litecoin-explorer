import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

export interface RpcConfig {
  url: string;
  user?: string;
  password?: string;
}

export interface CoinConfig {
  /** Short id used in URLs and as the Postgres schema name (lowercase letters, digits, underscore). */
  id: string;
  name: string;
  /** Blockbook base URL, without trailing slash, e.g. http://127.0.0.1:9134 */
  blockbook: string;
  decimals: number;
  /** How many blocks below the Blockbook tip keep undo data (block_deltas). */
  reorgDepth: number;
  /** Litecoin MWEB handling (witness v8 HogAddr and v9 peg-in outputs). */
  mweb: boolean;
  /** Bech32 human readable parts used for witness v8/v9 address strings, if Blockbook renders them. */
  mwebHrps: string[];
  /** Balance band upper thresholds in whole coins, ascending. A final open band is added. */
  bands: string[];
  /** Optional node JSON-RPC for verify-supply (gettxoutsetinfo). */
  rpc?: RpcConfig;
  enabled: boolean;
  /** Blocks per batch when far from the tip. */
  batchBlocks: number;
  /** Flush a batch early once this many transactions are buffered. */
  batchMaxTxs: number;
  /** Heights fetched in parallel. */
  concurrency: number;
  /** Poll interval when at tip, milliseconds. */
  pollMs: number;
  /** Drop the rank index while more than this many blocks behind, rebuild when caught up. 0 disables. */
  bulkIndexDropGap: number;
  /** Take the daily top 10,000 snapshot automatically when caught up. */
  autoSnapshot: boolean;
  snapshotSize: number;
}

export interface AppConfig {
  coins: CoinConfig[];
  databaseUrl: string;
  token: string;
  host: string;
  port: number;
}

const DEFAULT_BANDS = ['0.001', '0.01', '0.1', '1', '10', '100', '1000', '10000', '100000', '1000000'];

export function normalizeCoin(raw: Partial<CoinConfig> & { id: string; blockbook: string }): CoinConfig {
  if (!/^[a-z][a-z0-9_]{0,30}$/.test(raw.id)) throw new Error(`invalid coin id ${raw.id}`);
  const envUrl = process.env[`BLOCKBOOK_${raw.id.toUpperCase()}`];
  return {
    id: raw.id,
    name: raw.name ?? raw.id,
    blockbook: (envUrl ?? raw.blockbook).replace(/\/+$/, ''),
    decimals: raw.decimals ?? 8,
    reorgDepth: raw.reorgDepth ?? 100,
    mweb: raw.mweb ?? false,
    mwebHrps: raw.mwebHrps ?? ['ltc', 'tltc', 'rltc'],
    bands: raw.bands ?? DEFAULT_BANDS,
    rpc: raw.rpc,
    enabled: raw.enabled ?? true,
    batchBlocks: raw.batchBlocks ?? 500,
    batchMaxTxs: raw.batchMaxTxs ?? 100_000,
    concurrency: raw.concurrency ?? 8,
    pollMs: raw.pollMs ?? 5000,
    bulkIndexDropGap: raw.bulkIndexDropGap ?? 200_000,
    autoSnapshot: raw.autoSnapshot ?? true,
    snapshotSize: raw.snapshotSize ?? 10_000,
  };
}

export function loadConfig(path?: string): AppConfig {
  const file = resolve(path ?? process.env.INDEXER_CONFIG ?? 'config.json');
  if (!existsSync(file)) throw new Error(`config file not found: ${file} (set INDEXER_CONFIG)`);
  const json = JSON.parse(readFileSync(file, 'utf8')) as { coins: Array<Partial<CoinConfig> & { id: string; blockbook: string }> };
  return {
    coins: json.coins.map(normalizeCoin),
    databaseUrl: process.env.DATABASE_URL ?? 'postgres:///scrypt',
    token: process.env.INDEXER_TOKEN ?? '',
    host: process.env.INDEXER_HOST ?? '127.0.0.1',
    port: Number(process.env.INDEXER_PORT ?? 8700),
  };
}

export function getCoin(cfg: AppConfig, id: string): CoinConfig {
  const c = cfg.coins.find((x) => x.id === id);
  if (!c) throw new Error(`unknown coin ${id}`);
  return c;
}

/** Parse a decimal coin amount ("1.5") into base units as bigint. */
export function coinsToSats(amount: string, decimals: number): bigint {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(amount.trim());
  if (!m) throw new Error(`invalid amount ${amount}`);
  const frac = (m[2] ?? '').padEnd(decimals, '0');
  if (frac.length > decimals) throw new Error(`too many decimals in ${amount}`);
  return BigInt(m[1]) * 10n ** BigInt(decimals) + BigInt(frac || '0');
}

/** Format base units as a decimal string without float rounding. */
export function satsToCoins(sats: bigint | string, decimals: number): string {
  let v = BigInt(sats);
  const neg = v < 0n;
  if (neg) v = -v;
  const base = 10n ** BigInt(decimals);
  const whole = v / base;
  const frac = (v % base).toString().padStart(decimals, '0').replace(/0+$/, '');
  return `${neg ? '-' : ''}${whole}${frac ? '.' + frac : ''}`;
}
