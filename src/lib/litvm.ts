// LitVM network config and a small Blockscout v2 client for litvmscan.com.
//
// LitVMScan reads the public Blockscout API of whichever LitVM network is live. Until mainnet it reads
// the LiteForge testnet. On mainnet day set two Worker variables and nothing else changes:
//   LITVM_MAINNET_EXPLORER   the mainnet Blockscout origin, e.g. https://explorer.litvm.com
//   LITVM_MAINNET_CHAIN_ID   the mainnet EVM chain ID
// (wrangler secret put, or vars in wrangler.jsonc). Testnet pages are noindex; mainnet pages are indexed.
import { tfetch } from './health';
import type { Ctx } from './chain';

export interface LitvmNet {
  mainnet: boolean;
  name: string;
  chainId: number | null;
  explorer: string;
}

export const LITVM_TESTNET: LitvmNet = { mainnet: false, name: 'LiteForge testnet', chainId: 4441, explorer: 'https://explorer.testnet.liteforge.zeeve.net' };

export interface LitvmEnv {
  explorer?: string;
  chainId?: string;
}

export function litvmNet(env: LitvmEnv | undefined): LitvmNet {
  const ex = env?.explorer?.trim().replace(/\/+$/, '');
  if (ex && /^https:\/\/[a-z0-9.-]+$/i.test(ex)) {
    const id = Number(env?.chainId);
    return { mainnet: true, name: 'LitVM mainnet', chainId: Number.isInteger(id) && id > 0 ? id : null, explorer: ex };
  }
  return LITVM_TESTNET;
}

export class BsNotFound extends Error {}

/** GET a Blockscout v2 path, edge cached for `ttl` seconds. Throws BsNotFound on 404/422, Error otherwise. */
export async function bs<T>(net: LitvmNet, path: string, ttl: number, ctx: Ctx): Promise<T> {
  const url = `${net.explorer}/api/v2${path}`;
  const cache = caches.default;
  const key = new Request(url);
  const hit = await cache.match(key).catch(() => undefined);
  if (hit) return hit.json<T>();
  const r = await tfetch(url, { headers: { accept: 'application/json', 'user-agent': 'scryptscan/1.0 (+https://litvmscan.com)' }, signal: AbortSignal.timeout(8000) });
  if (r.status === 404 || r.status === 422 || r.status === 400) {
    await r.body?.cancel().catch(() => {});
    throw new BsNotFound(path);
  }
  if (!r.ok) throw new Error(`blockscout ${r.status} ${path}`);
  const body = await r.text();
  ctx.waitUntil(cache.put(key, new Response(body, { headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${ttl}` } })).catch(() => {}));
  return JSON.parse(body) as T;
}

// ---------- shapes (only the fields we use) ----------

export interface BsAddrRef {
  hash: string;
  name?: string | null;
  is_contract?: boolean;
  is_verified?: boolean;
}
export interface BsBlock {
  height: number;
  hash: string;
  parent_hash?: string;
  timestamp: string;
  transactions_count?: number;
  gas_used?: string;
  gas_limit?: string;
  size?: number;
  base_fee_per_gas?: string | null;
  miner?: BsAddrRef;
}
export interface BsToken {
  address_hash?: string;
  address?: string;
  name?: string | null;
  symbol?: string | null;
  decimals?: string | null;
  type?: string;
  holders_count?: string | null;
  total_supply?: string | null;
}
export interface BsTransfer {
  from: BsAddrRef;
  to: BsAddrRef;
  token: BsToken;
  total?: { decimals?: string | null; value?: string; token_id?: string };
  token_type?: string;
}
export interface BsTx {
  hash: string;
  block_number: number | null;
  timestamp: string | null;
  status?: string | null;
  result?: string;
  value: string;
  fee?: { value: string } | null;
  gas_used?: string | null;
  gas_limit?: string;
  gas_price?: string | null;
  nonce?: number;
  method?: string | null;
  from: BsAddrRef;
  to: BsAddrRef | null;
  created_contract?: BsAddrRef | null;
  confirmations?: number;
  token_transfers?: BsTransfer[] | null;
  revert_reason?: unknown;
}
export interface BsAddress {
  hash: string;
  coin_balance: string | null;
  is_contract?: boolean;
  is_verified?: boolean;
  name?: string | null;
  token?: BsToken | null;
  creation_transaction_hash?: string | null;
  creator_address_hash?: string | null;
}
export interface BsCounters {
  transactions_count?: string;
  token_transfers_count?: string;
}
export interface BsTokenBalance {
  token: BsToken;
  value: string;
}
export interface BsPage<T> {
  items: T[];
  next_page_params?: Record<string, string | number> | null;
}
export interface BsStats {
  total_blocks?: string;
  total_transactions?: string;
  total_addresses?: string;
  transactions_today?: string;
  average_block_time?: number;
  gas_prices?: { average?: number } | null;
}

// ---------- formatting ----------

/** A base-unit integer string as a decimal with at most `dp` fraction digits (trailing zeros dropped). */
export function units(raw: string | null | undefined, decimals = 18, dp = 6): string {
  if (raw == null || raw === '' || !/^\d+$/.test(raw)) return '0';
  const d = BigInt(10) ** BigInt(decimals);
  const v = BigInt(raw);
  const whole = v / d;
  let frac = (v % d).toString().padStart(decimals, '0').slice(0, dp).replace(/0+$/, '');
  if (!frac && v > 0n && whole === 0n) return `<${dp ? `0.${'0'.repeat(dp - 1)}1` : '1'}`;
  return whole.toLocaleString('en-US') + (frac ? `.${frac}` : '');
}

export const isTxHash = (s: string) => /^0x[0-9a-fA-F]{64}$/.test(s);
export const isAddr = (s: string) => /^0x[0-9a-fA-F]{40}$/.test(s);
export const isHeight = (s: string) => /^\d{1,12}$/.test(s);
export const short = (h: string, n = 8) => (h.length > n * 2 + 3 ? `${h.slice(0, n + 2)}...${h.slice(-n)}` : h);
