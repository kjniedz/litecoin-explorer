// Signed message verification (the "Sign Message" format of Litecoin Core, Dogecoin Core and
// Electrum-style wallets). The 65-byte base64 signature carries a recovery header; we recover the
// public key, derive every address type it could stand for and compare with the claimed address.
import { secp256k1 } from '@noble/curves/secp256k1';
import { DecodeCoin, base58check, ripemd160, segwitAddress, sha256, sha256d } from './txdecode';

const MAGIC: Record<DecodeCoin, string> = {
  ltc: 'Litecoin Signed Message:\n',
  doge: 'Dogecoin Signed Message:\n',
};
const NET: Record<DecodeCoin, { p2pkh: number; p2sh: number[]; hrp: string | null }> = {
  ltc: { p2pkh: 0x30, p2sh: [0x32, 0x05], hrp: 'ltc' },
  doge: { p2pkh: 0x1e, p2sh: [0x16], hrp: null },
};

export type VerifyResult = { ok: true; type: string } | { ok: false; reason: string };

function varint(n: number): Uint8Array {
  if (n < 0xfd) return Uint8Array.of(n);
  if (n <= 0xffff) return Uint8Array.of(0xfd, n & 0xff, n >> 8);
  return Uint8Array.of(0xfe, n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >>> 24) & 0xff);
}

export async function messageHash(message: string, coin: DecodeCoin): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const magic = enc.encode(MAGIC[coin]);
  const msg = enc.encode(message);
  const parts = [varint(magic.length), magic, varint(msg.length), msg];
  const buf = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) {
    buf.set(p, o);
    o += p.length;
  }
  return sha256d(buf);
}

function b64(s: string): Uint8Array | null {
  try {
    const bin = atob(s.trim());
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

export async function verifyMessage(address: string, message: string, signature: string, coin: DecodeCoin): Promise<VerifyResult> {
  const addr = address.trim();
  if (!addr) return { ok: false, reason: 'Enter the address that signed the message.' };
  const sig = b64(signature);
  if (!sig || sig.length !== 65) return { ok: false, reason: 'The signature should be 65 bytes of base64 (88 characters, usually ending in =).' };
  const header = sig[0];
  if (header < 27 || header > 42) return { ok: false, reason: 'The signature header byte is not one wallets produce.' };
  const rec = (header - 27) & 3;
  const compressed = header >= 31;
  let pub: Uint8Array;
  try {
    const point = secp256k1.Signature.fromCompact(sig.slice(1)).addRecoveryBit(rec).recoverPublicKey(await messageHash(message, coin));
    pub = point.toRawBytes(compressed);
  } catch {
    return { ok: false, reason: 'The signature is malformed: no public key can be recovered from it.' };
  }
  const net = NET[coin];
  const h160 = ripemd160(await sha256(pub));
  const candidates: [string, string][] = [[await base58check(net.p2pkh, h160), 'P2PKH (Legacy)']];
  if (compressed) {
    const redeem = new Uint8Array(22);
    redeem[1] = 0x14;
    redeem.set(h160, 2);
    const sh = ripemd160(await sha256(redeem));
    for (const v of net.p2sh) candidates.push([await base58check(v, sh), 'P2SH-P2WPKH (wrapped SegWit)']);
    if (net.hrp) candidates.push([segwitAddress(net.hrp, 0, h160), 'P2WPKH (SegWit)']);
  }
  const norm = addr.toLowerCase().startsWith((net.hrp ?? '\0') + '1') ? addr.toLowerCase() : addr;
  const hit = candidates.find(([a]) => a === norm);
  if (hit) return { ok: true, type: hit[1] };
  return { ok: false, reason: 'The signature is valid for some key, but not for this address and message. Check that the message matches exactly, including spaces and line breaks.' };
}
