export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  SITE_NAME: string;
  SITE_URL: string;
  ADMIN_TOKEN?: string;
  BLOCKCHAIR_KEY?: string;
  SOCHAIN_KEY?: string;
  BLOCKBOOK_LTC?: string; // our own Blockbook (via Cloudflare Tunnel); unset = third-party sources
  BLOCKBOOK_DOGE?: string;
  INDEXER_URL?: string; // our rich-list indexer (indexer/), same tunnel
  INDEXER_TOKEN?: string;
  CF_ACCESS_CLIENT_ID?: string; // Cloudflare Access service token for the tunnel hostnames
  CF_ACCESS_CLIENT_SECRET?: string;
  CHAIN?: string; // ltc | doge
  SISTER_URL?: string; // the other coin's deployment
  SISTER_NAME?: string;
  COIN_LINKS?: { id: string; name: string; url: string; on: boolean }[]; // coin switcher, set by worker.tsx
  HUB_NAME?: string; // brand (ScryptScan)
  ROOT_URL?: string; // site root, set by worker.tsx (SITE_URL is the per-coin base)
  DONATE_LTC?: string; // footer donation addresses
  DONATE_DOGE?: string;
  PAY_LTC?: string; // API Pro payment addresses; unset = that coin is not offered
  PAY_DOGE?: string;
  API_PLAN?: 'free' | 'hobby' | 'builder' | 'business' | 'data'; // API tier, set per request by worker.tsx after the key check
  RL_FREE?: RateLimit; // Workers rate limiting bindings for the API, one per tier (src/lib/billing.ts TIERS)
  RL_PRO?: RateLimit; // Hobby (named before tiers existed)
  RL_BUILDER?: RateLimit;
  RL_BUSINESS?: RateLimit;
  RL_DATA?: RateLimit;
  HUB_DB?: D1Database; // the Litecoin database, home of billing and site config (promo slots); set by worker.tsx
  ADVERTISE_EMAIL?: string; // sponsor enquiries; empty hides the mailto on /advertise
  ALERT_MIN_USD?: string; // whale alert bots: smallest move posted, in USD (default 1000000)
  TELEGRAM_BOT_TOKEN?: string; // whale alert bot secrets (docs/bots.md); unset = that bot is off
  TELEGRAM_CHAT_ID?: string;
  LEADS_TELEGRAM_CHAT_ID?: string;
  /** LitVM mainnet Blockscout origin and chain ID; when set, litvmscan.com switches from testnet (src/lib/litvm.ts). */
  LITVM_MAINNET_EXPLORER?: string;
  LITVM_MAINNET_CHAIN_ID?: string; // private chat for new advertise quote requests (uses TELEGRAM_BOT_TOKEN); unset = no ping
  X_API_KEY?: string;
  X_API_SECRET?: string;
  X_ACCESS_TOKEN?: string;
  X_ACCESS_SECRET?: string;
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET?: string;
}

export type AppEnv = { Bindings: Env };

export interface RichRow {
  rank: number;
  address: string;
  balance: number;
  updated_at: number;
  tx_count: number | null;
  last_active: number | null;
  first_seen: number | null;
  d1: number | null; // balance 1 day ago
  d7: number | null;
  d30: number | null;
}

export interface Label {
  id: number;
  address: string;
  name: string;
  category: string;
  url: string | null;
  note: string | null;
  source: string;
  status: string;
  score: number;
  entity: string | null;
  replaces: number | null;
  created_at: number;
  updated_at: number;
}

export interface NetStats {
  height: number;
  price_usd: number;
  supply: number; // litoshis in circulation
  hashrate: number; // H/s
  difficulty: number;
  tx_24h: number;
  volume_24h: number;
  mempool_count: number;
  mempool_vsize: number;
  hodling_addresses: number;
  median_fee_24h: number;
  updated_at: number;
  estimated?: boolean; // volume_24h extrapolated from recent blocks
  tx_estimated?: boolean; // tx_24h extrapolated from recent blocks
}

export const CATEGORIES: Record<string, string> = {
  exchange: 'Exchange',
  custodian: 'Custodian',
  fund: 'Fund / ETF / Trust',
  miner: 'Miner / Pool',
  payments: 'Payment processor',
  bridge: 'Bridge / Wrapped',
  service: 'Service',
  gambling: 'Gambling',
  individual: 'Individual / Whale',
  hack: 'Hack / Scam / Seized',
  cluster: 'Wallet cluster',
  other: 'Other',
};

/** Where a label came from (labels.source). */
export const SOURCES: Record<string, string> = {
  community: 'community',
  admin: 'admin',
  por: 'exchange proof of reserves',
  defillama: 'DefiLlama reserves list',
  bitinfocharts: 'BitInfoCharts',
  heuristic: 'heuristic',
};
