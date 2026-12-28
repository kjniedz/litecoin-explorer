// Issuance math for Litecoin and Dogecoin, taken from each chain's consensus code rather than
// from third-party pages:
//   Litecoin  (src/validation.cpp GetBlockSubsidy, chainparams nSubsidyHalvingInterval = 840,000):
//             50 LTC per block, the subsidy shifts right one bit every 840,000 blocks, 150 s target.
//   Dogecoin  (src/dogecoin.cpp GetDogecoinBlockSubsidy, nSubsidyHalvingInterval = 100,000):
//             random rewards up to block 144,999, then 500,000 >> (height / 100,000) DOGE until
//             block 599,999, then a flat 10,000 DOGE forever. 60 s target.
import { LITOSHI } from './format';
import { dogeSubsidy } from './chain';

export const LTC_HALVING_INTERVAL = 840_000;
export const LTC_BLOCK_SECONDS = 150;
export const DOGE_FLAT_FROM = 600_000;
export const DOGE_REWARD = 10_000;

/** Litecoin subsidy in litoshi at a height (integer right shift, as in consensus). */
export function ltcSubsidy(height: number): number {
  const halvings = Math.floor(height / LTC_HALVING_INTERVAL);
  if (halvings >= 64) return 0;
  // 50 * 1e8 fits in 33 bits: shift with BigInt so halvings above 31 stay exact.
  return Number(BigInt(50 * LITOSHI) >> BigInt(halvings));
}

/** Coins issued by blocks 1..height (the genesis output cannot be spent), in litoshi. */
export function ltcSupplyAt(height: number): number {
  let total = 0;
  for (let era = 0; era < 64; era++) {
    const start = era * LTC_HALVING_INTERVAL;
    if (start > height) break;
    const end = Math.min(height, start + LTC_HALVING_INTERVAL - 1);
    total += (end - start + 1) * ltcSubsidy(start);
  }
  return total - 50 * LITOSHI;
}

/** The hard cap reached when the subsidy hits zero (just under 84,000,000 LTC). */
export const LTC_MAX_SUPPLY = ltcSupplyAt(LTC_HALVING_INTERVAL * 64);

export interface Halving {
  n: number; // 0 = launch
  height: number;
  reward: number; // litoshi per block from this height
  supplyAt: number; // litoshi issued once the era before ends
}

/** Every reward era up to `upTo` halvings (launch included). */
export function ltcHalvings(upTo = 10): Halving[] {
  const out: Halving[] = [];
  for (let n = 0; n <= upTo; n++) {
    const h = n * LTC_HALVING_INTERVAL;
    out.push({ n, height: h, reward: ltcSubsidy(h), supplyAt: h ? ltcSupplyAt(h - 1) : 0 });
  }
  return out;
}

export function nextLtcHalving(height: number): Halving {
  const n = Math.floor(height / LTC_HALVING_INTERVAL) + 1;
  const h = n * LTC_HALVING_INTERVAL;
  return { n, height: h, reward: ltcSubsidy(h), supplyAt: ltcSupplyAt(h - 1) };
}

/** Average seconds per block over a list of blocks (newest first), or null with under 2. */
export function avgBlockSeconds(blocks: { height: number; timestamp: number }[]): number | null {
  if (blocks.length < 2) return null;
  const a = blocks[0], b = blocks[blocks.length - 1];
  const dh = a.height - b.height;
  if (dh <= 0) return null;
  const s = (a.timestamp - b.timestamp) / dh;
  return s > 0 ? s : null;
}

/** DOGE subsidy schedule for the reward table (koinu, null = random era). */
export const DOGE_ERAS: { from: number; to: number | null; reward: string; note: string }[] = [
  { from: 1, to: 99_999, reward: '1 to 1,000,000', note: 'Random reward per block, seeded from the previous block hash.' },
  { from: 100_000, to: 144_999, reward: '1 to 500,000', note: 'Random reward, half the old maximum.' },
  { from: 145_000, to: 199_999, reward: '250,000', note: 'Random rewards end; fixed rewards start at the same fork as DigiShield difficulty.' },
  { from: 200_000, to: 299_999, reward: '125,000', note: 'Halving.' },
  { from: 300_000, to: 399_999, reward: '62,500', note: 'Halving.' },
  { from: 400_000, to: 499_999, reward: '31,250', note: 'Halving.' },
  { from: 500_000, to: 599_999, reward: '15,625', note: 'Last halving.' },
  { from: 600_000, to: null, reward: '10,000', note: 'Flat reward forever: no further halvings, no supply cap.' },
];

export { dogeSubsidy };

/** Annual DOGE issuance at the flat reward for a measured block time. */
export function dogeYearIssuance(blockSeconds = 60): number {
  return (DOGE_REWARD * 365.25 * 86400) / blockSeconds;
}

// ---------- converter amounts ----------

/** Curated amounts with their own static page per coin (/convert/{amount}-{ticker}-to-usd). */
export const CONVERT_AMOUNTS: Record<'ltc' | 'doge', number[]> = {
  ltc: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 3, 5, 10, 20, 25, 50, 100, 250, 500, 1000, 5000, 10000, 100000],
  doge: [1, 10, 50, 100, 200, 420, 500, 1000, 2000, 5000, 10000, 25000, 50000, 69420, 100000, 250000, 500000, 1000000, 10000000, 1000000000],
};
/** URL slug for an amount: 0.5 -> "0.5", 1000000 -> "1000000". */
/** Plain decimal (never exponent notation), at most 8 decimals, the smallest unit. */
export const amountSlug = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(8).replace(/0+$/, '').replace(/\.$/, ''));

export function parseConvertSlug(slug: string, ticker: string): number | null {
  const m = slug.toLowerCase().match(new RegExp(`^(\\d+(?:\\.\\d+)?)-${ticker.toLowerCase()}-to-usd$`));
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n >= 1e-8 && n <= 1e15 ? n : null;
}

/** "1,000,000" / "0.25" with no trailing zeros. */
export function fmtAmount(n: number): string {
  return n.toLocaleString('en-US', { maximumFractionDigits: 8 });
}

/** USD with sensible precision for small and large values. */
export function fmtUsd(n: number): string {
  const a = Math.abs(n);
  const d = a >= 100 ? 2 : a >= 1 ? 2 : a >= 0.01 ? 4 : 6;
  return '$' + n.toLocaleString('en-US', { minimumFractionDigits: a >= 1 ? 2 : 0, maximumFractionDigits: d });
}

// ---------- typical transaction sizes ----------

/**
 * Virtual size of a typical payment (1 input, 2 outputs). Litecoin wallets default to native
 * SegWit (P2WPKH: about 141 vB); Dogecoin has no SegWit, so a P2PKH spend is about 226 bytes.
 */
export const TYPICAL_VB: Record<'ltc' | 'doge', number> = { ltc: 141, doge: 226 };
