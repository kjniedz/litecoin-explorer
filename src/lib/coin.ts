// Per-coin config. One Worker serves every scrypt-family chain under /{coin}/...; the active
// coin for a request or scheduled run comes from the AsyncLocalStorage context (lib/ctx.ts).
// setCoin() remains as the fallback for single-coin code paths and tests.
import { coinStore } from './ctx';

const BASE58 = '[1-9A-HJ-NP-Za-km-z]';

export interface Coin {
  id: 'ltc' | 'doge';
  name: string; // Litecoin
  ticker: string; // LTC
  small: string; // lit (fee rate unit prefix, e.g. lit/vB)
  slug: string; // blockchair slug
  sochain: string; // SoChain network code
  accent: string;
  maxSupply: number | null; // whole coins
  blockSeconds: number;
  whale: number; // whole coins for the auto whale tag
  whaleText: string;
  placeholder: string;
  sources: string;
  isAddress(s: string): boolean;
  normalize(s: string): string;
  isPrivate(s: string): boolean; // MWEB-style addresses with no public history
  addressType(a: string): string;
}

const ltc: Coin = {
  id: 'ltc',
  name: 'Litecoin',
  ticker: 'LTC',
  small: 'lit',
  slug: 'litecoin',
  sochain: 'LTC',
  accent: '#345d9d',
  maxSupply: 84e6,
  blockSeconds: 150,
  whale: 100_000,
  whaleText: '100K+',
  placeholder: 'L..., M..., ltc1...',
  sources: 'litecoinspace.org, SoChain, Blockchair',
  isAddress: (s) => new RegExp(`^[LM3]${BASE58}{25,34}$`).test(s) || /^ltc1[02-9ac-hj-np-z]{8,87}$/.test(s.toLowerCase()),
  normalize: (s) => (s.trim().toLowerCase().startsWith('ltc1') ? s.trim().toLowerCase() : s.trim()),
  isPrivate: (s) => /^ltcmweb1[02-9ac-hj-np-z]{20,200}$/.test(s.trim().toLowerCase()),
  addressType: (a) => {
    if (a.startsWith('ltc1q')) return a.length > 50 ? 'P2WSH (SegWit)' : 'P2WPKH (SegWit)';
    if (a.startsWith('ltc1p')) return 'P2TR (Taproot)';
    if (a.startsWith('L')) return 'P2PKH (Legacy)';
    if (a.startsWith('M') || a.startsWith('3')) return 'P2SH';
    return 'Unknown';
  },
};

const doge: Coin = {
  id: 'doge',
  name: 'Dogecoin',
  ticker: 'DOGE',
  small: 'koinu',
  slug: 'dogecoin',
  sochain: 'DOGE',
  accent: '#b8962e',
  maxSupply: null,
  blockSeconds: 60,
  whale: 1_000_000_000,
  whaleText: '1B+',
  placeholder: 'D..., A..., 9...',
  sources: 'Nintondo, SoChain, Blockchair',
  isAddress: (s) => new RegExp(`^[DA9]${BASE58}{33}$`).test(s),
  normalize: (s) => s.trim(),
  isPrivate: () => false,
  addressType: (a) => {
    if (a.startsWith('D')) return 'P2PKH';
    if (a.startsWith('A') || a.startsWith('9')) return 'P2SH';
    return 'Unknown';
  },
};

export const COINS = { ltc, doge };

let current: Coin = ltc;
export function setCoin(id: string | undefined) {
  current = id === 'doge' ? doge : ltc;
}
/** Active coin for this request. */
export const C = new Proxy({} as Coin, { get: (_t, k) => (coinById(coinStore.getStore()?.coin) ?? current as any)[k] });

export type CoinId = keyof typeof COINS;
export const COIN_IDS = Object.keys(COINS) as CoinId[];
export function coinById(id: string | undefined): Coin | undefined {
  return id && id in COINS ? COINS[id as CoinId] : undefined;
}
