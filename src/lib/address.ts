// Litecoin mainnet address / id detection. Shape checks only; the chain API is the
// final authority (it 400s on a bad checksum and we show "not found").

const BASE58 = '[1-9A-HJ-NP-Za-km-z]';
const LEGACY = new RegExp(`^[LM3]${BASE58}{25,34}$`);
const BECH32 = /^ltc1[02-9ac-hj-np-z]{8,87}$/;
const MWEB = /^ltcmweb1[02-9ac-hj-np-z]{20,200}$/;
const HEX64 = /^[0-9a-fA-F]{64}$/;

export type QueryKind = 'address' | 'mweb' | 'tx-or-block' | 'height' | 'label' | 'empty';

export function isAddress(s: string): boolean {
  return LEGACY.test(s) || BECH32.test(s.toLowerCase());
}

export function normalizeAddress(s: string): string {
  const t = s.trim();
  return t.toLowerCase().startsWith('ltc1') ? t.toLowerCase() : t;
}

export function classify(q: string): QueryKind {
  const s = q.trim();
  if (!s) return 'empty';
  if (MWEB.test(s.toLowerCase())) return 'mweb';
  if (isAddress(s)) return 'address';
  if (HEX64.test(s)) return 'tx-or-block';
  if (/^\d{1,8}$/.test(s)) return 'height';
  return 'label';
}

export function isTxid(s: string): boolean {
  return HEX64.test(s);
}

export function addressType(a: string): string {
  if (a.startsWith('ltc1q')) return a.length > 50 ? 'P2WSH (SegWit)' : 'P2WPKH (SegWit)';
  if (a.startsWith('ltc1p')) return 'P2TR (Taproot)';
  if (a.startsWith('L')) return 'P2PKH (Legacy)';
  if (a.startsWith('M') || a.startsWith('3')) return 'P2SH';
  return 'Unknown';
}
