// Raw transaction decoder for Litecoin and Dogecoin (pure TypeScript, WebCrypto SHA-256).
// Parses the legacy and SegWit serializations, flags Litecoin MWEB transactions, classifies output
// scripts and derives addresses with each chain's version bytes and bech32 prefix.

export type DecodeCoin = 'ltc' | 'doge';

const NET: Record<DecodeCoin, { p2pkh: number; p2sh: number[]; hrp: string | null }> = {
  // Litecoin: L... (0x30), M... (0x32, the 3... prefix 0x05 is still valid), ltc1...
  ltc: { p2pkh: 0x30, p2sh: [0x32, 0x05], hrp: 'ltc' },
  // Dogecoin: D... (0x1e), 9.../A... (0x16); no SegWit.
  doge: { p2pkh: 0x1e, p2sh: [0x16], hrp: null },
};

export class DecodeError extends Error {}

// ---------- hashing ----------

export async function sha256(b: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', b));
}
export async function sha256d(b: Uint8Array): Promise<Uint8Array> {
  return sha256(await sha256(b));
}

/** RIPEMD-160 (for P2PK outputs, whose address is the hash of the public key). */
export function ripemd160(msg: Uint8Array): Uint8Array {
  const rl = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 7, 4, 13, 1, 10, 6, 15, 3, 12, 0, 9, 5, 2, 14, 11, 8, 3, 10, 14, 4, 9, 15, 8, 1, 2, 7, 0, 6, 13, 11, 5, 12, 1, 9, 11, 10, 0, 8, 12, 4, 13, 3, 7, 15, 14, 5, 6, 2, 4, 0, 5, 9, 7, 12, 2, 10, 14, 1, 3, 8, 11, 6, 15, 13];
  const rr = [5, 14, 7, 0, 9, 2, 11, 4, 13, 6, 15, 8, 1, 10, 3, 12, 6, 11, 3, 7, 0, 13, 5, 10, 14, 15, 8, 12, 4, 9, 1, 2, 15, 5, 1, 3, 7, 14, 6, 9, 11, 8, 12, 2, 10, 0, 4, 13, 8, 6, 4, 1, 3, 11, 15, 0, 5, 12, 2, 13, 9, 7, 10, 14, 12, 15, 10, 4, 1, 5, 8, 7, 6, 2, 13, 14, 0, 3, 9, 11];
  const sl = [11, 14, 15, 12, 5, 8, 7, 9, 11, 13, 14, 15, 6, 7, 9, 8, 7, 6, 8, 13, 11, 9, 7, 15, 7, 12, 15, 9, 11, 7, 13, 12, 11, 13, 6, 7, 14, 9, 13, 15, 14, 8, 13, 6, 5, 12, 7, 5, 11, 12, 14, 15, 14, 15, 9, 8, 9, 14, 5, 6, 8, 6, 5, 12, 9, 15, 5, 11, 6, 8, 13, 12, 5, 12, 13, 14, 11, 8, 5, 6];
  const sr = [8, 9, 9, 11, 13, 15, 15, 5, 7, 7, 8, 11, 14, 14, 12, 6, 9, 13, 15, 7, 12, 8, 9, 11, 7, 7, 12, 7, 6, 15, 13, 11, 9, 7, 15, 11, 8, 6, 6, 14, 12, 13, 5, 14, 13, 13, 7, 5, 15, 5, 8, 11, 14, 14, 6, 14, 6, 9, 12, 9, 12, 5, 15, 8, 8, 5, 12, 9, 12, 5, 14, 6, 8, 13, 6, 5, 15, 13, 11, 11];
  const kl = [0x00000000, 0x5a827999, 0x6ed9eba1, 0x8f1bbcdc, 0xa953fd4e];
  const kr = [0x50a28be6, 0x5c4dd124, 0x6d703ef3, 0x7a6d76e9, 0x00000000];
  const f = (j: number, x: number, y: number, z: number) =>
    j < 16 ? x ^ y ^ z : j < 32 ? (x & y) | (~x & z) : j < 48 ? (x | ~y) ^ z : j < 64 ? (x & z) | (y & ~z) : x ^ (y | ~z);
  const rotl = (x: number, n: number) => (x << n) | (x >>> (32 - n));
  const len = msg.length;
  const padLen = (len + 9 + 63) & ~63;
  const buf = new Uint8Array(padLen);
  buf.set(msg);
  buf[len] = 0x80;
  const bits = len * 8;
  const dv = new DataView(buf.buffer);
  dv.setUint32(padLen - 8, bits >>> 0, true);
  dv.setUint32(padLen - 4, Math.floor(bits / 2 ** 32), true);
  let h0 = 0x67452301, h1 = 0xefcdab89, h2 = 0x98badcfe, h3 = 0x10325476, h4 = 0xc3d2e1f0;
  const x = new Array<number>(16);
  for (let off = 0; off < padLen; off += 64) {
    for (let i = 0; i < 16; i++) x[i] = dv.getUint32(off + i * 4, true);
    let al = h0, bl = h1, cl = h2, dl = h3, el = h4;
    let ar = h0, br = h1, cr = h2, dr = h3, er = h4;
    for (let j = 0; j < 80; j++) {
      const r = j >> 4;
      let t = (rotl((al + f(j, bl, cl, dl) + x[rl[j]] + kl[r]) | 0, sl[j]) + el) | 0;
      al = el; el = dl; dl = rotl(cl, 10); cl = bl; bl = t;
      t = (rotl((ar + f(79 - j, br, cr, dr) + x[rr[j]] + kr[r]) | 0, sr[j]) + er) | 0;
      ar = er; er = dr; dr = rotl(cr, 10); cr = br; br = t;
    }
    const t = (h1 + cl + dr) | 0;
    h1 = (h2 + dl + er) | 0;
    h2 = (h3 + el + ar) | 0;
    h3 = (h4 + al + br) | 0;
    h4 = (h0 + bl + cr) | 0;
    h0 = t;
  }
  const out = new Uint8Array(20);
  const o = new DataView(out.buffer);
  [h0, h1, h2, h3, h4].forEach((h, i) => o.setUint32(i * 4, h, true));
  return out;
}

// ---------- encodings ----------

export const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
export function fromHex(h: string): Uint8Array {
  if (h.length % 2 || /[^0-9a-fA-F]/.test(h)) throw new DecodeError('Not valid hex.');
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
}
const rev = (b: Uint8Array) => Uint8Array.from(b).reverse();

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
export async function base58check(version: number, payload: Uint8Array): Promise<string> {
  const body = new Uint8Array(payload.length + 1);
  body[0] = version;
  body.set(payload, 1);
  const chk = (await sha256d(body)).slice(0, 4);
  const full = new Uint8Array(body.length + 4);
  full.set(body);
  full.set(chk, body.length);
  let n = BigInt('0x' + (toHex(full) || '0'));
  let s = '';
  while (n > 0n) {
    s = B58[Number(n % 58n)] + s;
    n /= 58n;
  }
  for (const b of full) {
    if (b !== 0) break;
    s = '1' + s;
  }
  return s;
}

const BECH = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
function polymod(values: number[]): number {
  const G = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let chk = 1;
  for (const v of values) {
    const top = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) if ((top >>> i) & 1) chk ^= G[i];
  }
  return chk;
}
export function segwitAddress(hrp: string, version: number, program: Uint8Array): string {
  const data = [version];
  let acc = 0, bits = 0;
  for (const b of program) {
    acc = (acc << 8) | b;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      data.push((acc >>> bits) & 31);
    }
  }
  if (bits) data.push((acc << (5 - bits)) & 31);
  const exp = [...hrp].map((c) => c.charCodeAt(0) >> 5).concat([0], [...hrp].map((c) => c.charCodeAt(0) & 31));
  const constant = version === 0 ? 1 : 0x2bc830a3; // bech32 for v0, bech32m for v1+
  const mod = polymod([...exp, ...data, 0, 0, 0, 0, 0, 0]) ^ constant;
  const chk = Array.from({ length: 6 }, (_, i) => (mod >>> (5 * (5 - i))) & 31);
  return hrp + '1' + [...data, ...chk].map((d) => BECH[d]).join('');
}

// ---------- scripts ----------

const OPS: Record<number, string> = {
  0x00: 'OP_0', 0x4c: 'OP_PUSHDATA1', 0x4d: 'OP_PUSHDATA2', 0x4e: 'OP_PUSHDATA4', 0x4f: 'OP_1NEGATE', 0x61: 'OP_NOP', 0x63: 'OP_IF', 0x64: 'OP_NOTIF',
  0x67: 'OP_ELSE', 0x68: 'OP_ENDIF', 0x69: 'OP_VERIFY', 0x6a: 'OP_RETURN', 0x75: 'OP_DROP', 0x76: 'OP_DUP', 0x7c: 'OP_SWAP', 0x82: 'OP_SIZE', 0x87: 'OP_EQUAL',
  0x88: 'OP_EQUALVERIFY', 0xa6: 'OP_RIPEMD160', 0xa7: 'OP_SHA1', 0xa8: 'OP_SHA256', 0xa9: 'OP_HASH160', 0xaa: 'OP_HASH256', 0xac: 'OP_CHECKSIG',
  0xad: 'OP_CHECKSIGVERIFY', 0xae: 'OP_CHECKMULTISIG', 0xaf: 'OP_CHECKMULTISIGVERIFY', 0xb1: 'OP_CHECKLOCKTIMEVERIFY', 0xb2: 'OP_CHECKSEQUENCEVERIFY', 0xba: 'OP_CHECKSIGADD',
};
for (let i = 1; i <= 16; i++) OPS[0x50 + i] = `OP_${i}`;

export function asm(script: Uint8Array): string {
  const out: string[] = [];
  let i = 0;
  while (i < script.length) {
    const op = script[i++];
    let n = -1;
    if (op >= 0x01 && op <= 0x4b) n = op;
    else if (op === 0x4c) n = script[i++];
    else if (op === 0x4d) (n = script[i] | (script[i + 1] << 8)), (i += 2);
    else if (op === 0x4e) (n = script[i] | (script[i + 1] << 8) | (script[i + 2] << 16) | (script[i + 3] << 24)), (i += 4);
    if (n >= 0) {
      if (i + n > script.length) {
        out.push('[error: push past end]');
        break;
      }
      out.push(toHex(script.slice(i, i + n)));
      i += n;
    } else out.push(OPS[op] ?? `OP_UNKNOWN_0x${op.toString(16)}`);
  }
  return out.join(' ');
}

export interface ScriptInfo {
  type: string;
  address: string | null;
  note?: string;
}

export async function classifyScript(s: Uint8Array, coin: DecodeCoin): Promise<ScriptInfo> {
  const net = NET[coin];
  const n = s.length;
  if (n === 25 && s[0] === 0x76 && s[1] === 0xa9 && s[2] === 0x14 && s[23] === 0x88 && s[24] === 0xac) return { type: 'P2PKH', address: await base58check(net.p2pkh, s.slice(3, 23)) };
  if (n === 23 && s[0] === 0xa9 && s[1] === 0x14 && s[22] === 0x87) return { type: 'P2SH', address: await base58check(net.p2sh[0], s.slice(2, 22)) };
  if ((n === 35 && s[0] === 0x21 && s[34] === 0xac) || (n === 67 && s[0] === 0x41 && s[66] === 0xac)) {
    const pk = s.slice(1, n - 1);
    return { type: 'P2PK', address: await base58check(net.p2pkh, ripemd160(await sha256(pk))), note: 'Pays a bare public key; the address shown is its P2PKH form.' };
  }
  if (n > 0 && s[0] === 0x6a) return { type: 'OP_RETURN', address: null, note: dataNote(s) };
  // Witness programs: OP_n <2..40 bytes>
  if (n >= 4 && n <= 42 && (s[0] === 0x00 || (s[0] >= 0x51 && s[0] <= 0x60)) && s[1] === n - 2) {
    const v = s[0] === 0 ? 0 : s[0] - 0x50;
    const prog = s.slice(2);
    if (coin === 'ltc' && v === 9 && prog.length === 32) return { type: 'MWEB peg-in', address: null, note: 'Moves coins into MWEB; the program is the MWEB kernel id.' };
    if (coin === 'ltc' && v === 8 && prog.length === 32) return { type: 'MWEB HogAddr', address: null, note: 'The HogEx output that holds every coin inside MWEB.' };
    const type = v === 0 && prog.length === 20 ? 'P2WPKH' : v === 0 && prog.length === 32 ? 'P2WSH' : v === 1 && prog.length === 32 ? 'P2TR' : `Witness v${v}`;
    return { type, address: net.hrp ? segwitAddress(net.hrp, v, prog) : null };
  }
  if (n > 3 && s[n - 1] === 0xae && s[0] >= 0x51 && s[0] <= 0x60) return { type: 'Bare multisig', address: null, note: `${s[0] - 0x50} of ${s[n - 2] - 0x50}` };
  return { type: 'Non-standard', address: null };
}

function dataNote(s: Uint8Array): string | undefined {
  const parts = asm(s).split(' ').slice(1);
  const hex = parts.join('');
  if (!hex || !/^[0-9a-f]+$/.test(hex)) return undefined;
  const bytes = fromHex(hex);
  const text = Array.from(bytes, (b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : '')).join('');
  return text.length >= Math.max(4, bytes.length * 0.8) ? `Data as text: ${text.slice(0, 120)}` : `${bytes.length} bytes of data`;
}

// ---------- transaction ----------

export interface DecodedInput {
  txid: string;
  vout: number;
  coinbase: boolean;
  scriptSig: string;
  scriptSigAsm: string;
  sequence: number;
  witness: string[];
  rbf: boolean;
}
export interface DecodedOutput {
  n: number;
  value: bigint; // base units (exact: Dogecoin outputs can exceed 2^53 koinu)
  script: string;
  asm: string;
  type: string;
  address: string | null;
  note?: string;
}
export interface DecodedTx {
  txid: string;
  wtxid: string;
  version: number;
  locktime: number;
  segwit: boolean;
  mweb: boolean;
  /** LTC MWEB serialization flag set without MWEB data: the block's integrating (HogEx) transaction. */
  hogex: boolean;
  size: number;
  weight: number;
  vsize: number;
  inputs: DecodedInput[];
  outputs: DecodedOutput[];
  totalOut: bigint;
  warnings: string[];
}

class Reader {
  i = 0;
  constructor(public b: Uint8Array) {}
  need(n: number) {
    if (this.i + n > this.b.length) throw new DecodeError(`Unexpected end of data at byte ${this.i} (needed ${n} more).`);
  }
  u8() {
    this.need(1);
    return this.b[this.i++];
  }
  u32() {
    this.need(4);
    const v = new DataView(this.b.buffer, this.b.byteOffset + this.i, 4).getUint32(0, true);
    this.i += 4;
    return v;
  }
  u64(): bigint {
    this.need(8);
    const v = new DataView(this.b.buffer, this.b.byteOffset + this.i, 8).getBigUint64(0, true);
    this.i += 8;
    return v;
  }
  varint(): number {
    const f = this.u8();
    if (f < 0xfd) return f;
    if (f === 0xfd) {
      this.need(2);
      const v = this.b[this.i] | (this.b[this.i + 1] << 8);
      this.i += 2;
      return v;
    }
    if (f === 0xfe) return this.u32();
    const v = this.u64();
    if (v > BigInt(this.b.length)) throw new DecodeError('Count larger than the transaction.');
    return Number(v);
  }
  bytes(n: number) {
    this.need(n);
    const v = this.b.slice(this.i, this.i + n);
    this.i += n;
    return v;
  }
}

const MAX_BYTES = 200_000;

export async function decodeTx(hex: string, coin: DecodeCoin): Promise<DecodedTx> {
  const clean = hex.replace(/\s+/g, '');
  if (!clean) throw new DecodeError('Paste a raw transaction in hex.');
  if (clean.length > MAX_BYTES * 2) throw new DecodeError(`Transactions over ${MAX_BYTES.toLocaleString('en-US')} bytes are not decoded here.`);
  const raw = fromHex(clean);
  const r = new Reader(raw);
  const warnings: string[] = [];
  const version = r.u32() | 0;
  let segwit = false;
  let flags = 0;
  if (raw[r.i] === 0x00 && raw.length > r.i + 1 && raw[r.i + 1] !== 0x00) {
    r.i++;
    flags = r.u8();
    segwit = (flags & 1) !== 0;
    if (flags & ~0x09) throw new DecodeError(`Unknown serialization flags 0x${flags.toString(16)}.`);
    if (coin === 'doge') throw new DecodeError('This looks like a SegWit transaction, which Dogecoin does not support. Check you picked the right chain.');
  }
  const mwebFlag = coin === 'ltc' && (flags & 8) !== 0;
  const bodyStart = r.i;
  const nIn = r.varint();
  const inputs: DecodedInput[] = [];
  for (let k = 0; k < nIn; k++) {
    const prev = r.bytes(32);
    const vout = r.u32();
    const ss = r.bytes(r.varint());
    const sequence = r.u32();
    const coinbase = prev.every((b) => b === 0) && vout === 0xffffffff;
    inputs.push({ txid: toHex(rev(prev)), vout, coinbase, scriptSig: toHex(ss), scriptSigAsm: coinbase ? '' : asm(ss), sequence, witness: [], rbf: sequence < 0xfffffffe });
  }
  const nOut = r.varint();
  const outputs: DecodedOutput[] = [];
  for (let k = 0; k < nOut; k++) {
    const value = r.u64();
    const script = r.bytes(r.varint());
    const info = await classifyScript(script, coin);
    outputs.push({ n: k, value, script: toHex(script), asm: asm(script), type: info.type, address: info.address, note: info.note });
  }
  const bodyEnd = r.i;
  if (segwit) for (const inp of inputs) {
    const items = r.varint();
    for (let k = 0; k < items; k++) inp.witness.push(toHex(r.bytes(r.varint())));
  }
  let mweb = false;
  let locktime: number;
  if (mwebFlag) {
    const hasMweb = r.u8();
    if (hasMweb) {
      // The MWEB body (kernels, inputs, outputs) is not decoded; locktime is always the last 4 bytes.
      mweb = true;
      warnings.push('This transaction carries MWEB data (inputs, outputs and kernels inside the extension block). The MWEB part is private and is not decoded here.');
      r.i = raw.length - 4;
    }
    locktime = r.u32();
  } else locktime = r.u32();
  if (r.i !== raw.length) throw new DecodeError(`${raw.length - r.i} unexpected bytes after the locktime. The hex may be truncated, doubled or not a transaction.`);
  if (!inputs.length && !mweb) warnings.push('No inputs.');
  if (!outputs.length && !mweb) warnings.push('No outputs.');
  // txid: hash of version + inputs + outputs + locktime, without the marker, flag, witness or MWEB part.
  const base = new Uint8Array(4 + (bodyEnd - bodyStart) + 4);
  base.set(raw.slice(0, 4), 0);
  base.set(raw.slice(bodyStart, bodyEnd), 4);
  base.set(raw.slice(raw.length - 4), 4 + (bodyEnd - bodyStart));
  const txid = toHex(rev(await sha256d(base)));
  const wtxid = segwit || mweb ? toHex(rev(await sha256d(raw))) : txid;
  const weight = base.length * 3 + raw.length;
  const totalOut = outputs.reduce((s, o) => s + o.value, 0n);
  for (const o of outputs) if (o.value === 0n && o.type !== 'OP_RETURN') warnings.push(`Output ${o.n} has a zero value.`);
  return { txid, wtxid, version, locktime, segwit, mweb, hogex: mwebFlag && !mweb, size: raw.length, weight, vsize: Math.ceil(weight / 4), inputs, outputs, totalOut, warnings };
}

/** Base units as a decimal coin string, exact (BigInt). */
export function coinStr(v: bigint): string {
  const neg = v < 0n;
  const a = neg ? -v : v;
  const whole = a / 100_000_000n;
  const frac = (a % 100_000_000n).toString().padStart(8, '0').replace(/0+$/, '');
  return (neg ? '-' : '') + whole.toLocaleString('en-US') + (frac ? '.' + frac : '');
}
