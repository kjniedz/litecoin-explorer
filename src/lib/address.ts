// Address / id detection for the active coin. Shape checks only; the chain API is the
// final authority (it rejects a bad checksum and we show "not found").
import { C } from './coin';

const HEX64 = /^[0-9a-fA-F]{64}$/;

export type QueryKind = 'address' | 'mweb' | 'tx-or-block' | 'height' | 'label' | 'empty';

export const isAddress = (s: string) => C.isAddress(s);
export const normalizeAddress = (s: string) => C.normalize(s);
export const addressType = (a: string) => C.addressType(a);

export function classify(q: string): QueryKind {
  const s = q.trim();
  if (!s) return 'empty';
  if (C.isPrivate(s)) return 'mweb';
  if (isAddress(s)) return 'address';
  if (HEX64.test(s)) return 'tx-or-block';
  if (/^\d{1,8}$/.test(s)) return 'height';
  return 'label';
}

export function isTxid(s: string): boolean {
  return HEX64.test(s);
}
