// Address encoding, address detection, extended public keys and view-only seed import.
// Everything here runs in the browser. Seeds and private keys never leave this module.

import { HDKey } from '@scure/bip32';
import { mnemonicToSeedSync, validateMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english';
import { base58check as b58c, bech32, bech32m } from '@scure/base';
import { sha256 } from '@noble/hashes/sha256';
import { ripemd160 } from '@noble/hashes/ripemd160';
import { schnorr, secp256k1 } from '@noble/curves/secp256k1';
import { CHAINS, type Chain, type ChainId, type Enc } from './chains';

const b58 = b58c(sha256);
const hash160 = (b: Uint8Array) => ripemd160(sha256(b));
const concat = (...a: Uint8Array[]) => {
  const out = new Uint8Array(a.reduce((n, x) => n + x.length, 0));
  let o = 0;
  for (const x of a) {
    out.set(x, o);
    o += x.length;
  }
  return out;
};

// ---------- encoding ----------

function taprootOutputKey(pub: Uint8Array): Uint8Array {
  const P = secp256k1.ProjectivePoint.fromHex(pub);
  const x = P.toRawBytes(true).slice(1);
  const even = schnorr.utils.lift_x(bytesToBig(x));
  const t = bytesToBig(schnorr.utils.taggedHash('TapTweak', x));
  const Q = even.add(secp256k1.ProjectivePoint.BASE.multiply(t));
  return Q.toRawBytes(true).slice(1);
}

function bytesToBig(b: Uint8Array): bigint {
  let n = 0n;
  for (const x of b) n = (n << 8n) | BigInt(x);
  return n;
}

/** Encode a compressed public key as an address of `enc` on chain `c`. */
export function encodeAddress(pub: Uint8Array, enc: Enc, c: Chain): string {
  switch (enc) {
    case 'p2pkh':
      return b58.encode(concat(Uint8Array.of(c.p2pkh), hash160(pub)));
    case 'p2sh-p2wpkh': {
      if (!c.hrp) throw new Error(`${c.name} has no SegWit`);
      const redeem = concat(Uint8Array.of(0x00, 0x14), hash160(pub));
      return b58.encode(concat(Uint8Array.of(c.p2sh[0]), hash160(redeem)));
    }
    case 'p2wpkh':
      if (!c.hrp) throw new Error(`${c.name} has no SegWit`);
      return bech32.encode(c.hrp, [0, ...bech32.toWords(hash160(pub))]);
    case 'p2tr':
      if (!c.hrp || !c.taproot) throw new Error(`${c.name} has no Taproot`);
      return bech32m.encode(c.hrp, [1, ...bech32m.toWords(taprootOutputKey(pub))]);
  }
}

// ---------- detection ----------

export interface Detected {
  address: string;
  chains: ChainId[]; // more than one when the version byte is shared (D = DOGE P2PKH or BELLS P2SH)
  type: string;
}

/** Work out which chain(s) an address belongs to, or throw with a readable reason. */
export function detectAddress(input: string): Detected {
  const a = input.trim();
  if (!a) throw new Error('Empty address');
  if (/^ltcmweb1/i.test(a)) throw new Error('MWEB addresses are private and cannot be watched');
  const lower = a.toLowerCase();
  const sep = lower.lastIndexOf('1');
  if (sep > 0 && (lower.startsWith('ltc1') || lower.startsWith('bel1'))) {
    if (a !== lower && a !== a.toUpperCase()) throw new Error('Mixed case bech32 address');
    const hrp = lower.slice(0, sep);
    const id = (Object.values(CHAINS).find((c) => c.hrp === hrp)?.id) as ChainId | undefined;
    if (!id) throw new Error('Unknown bech32 prefix');
    let words: number[];
    try {
      const d = lower[sep + 1] === 'q' ? bech32.decode(lower as `${string}1${string}`, 120) : bech32m.decode(lower as `${string}1${string}`, 120);
      words = d.words;
    } catch {
      throw new Error('Invalid bech32 checksum');
    }
    const v = words[0];
    const prog = bech32.fromWords(words.slice(1));
    const type = v === 0 ? (prog.length === 20 ? 'P2WPKH' : 'P2WSH') : v === 1 ? 'P2TR' : `Witness v${v}`;
    return { address: lower, chains: [id], type };
  }
  let raw: Uint8Array;
  try {
    raw = b58.decode(a);
  } catch {
    throw new Error('Not a valid address (checksum failed)');
  }
  if (raw.length !== 21) throw new Error('Not a valid address');
  const ver = raw[0];
  const out: { id: ChainId; type: string }[] = [];
  for (const c of Object.values(CHAINS)) {
    if (c.p2pkh === ver) out.push({ id: c.id, type: 'P2PKH' });
    if (c.p2sh.includes(ver)) out.push({ id: c.id, type: 'P2SH' });
  }
  if (!out.length) throw new Error(`Unsupported address version ${ver}. Supported: Litecoin, Dogecoin, Bellscoin, Pepecoin`);
  return { address: a, chains: out.map((x) => x.id), type: out[0].type };
}

// ---------- extended public keys ----------

const XPUB = 0x0488b21e;
/** Known public version bytes. enc is the address type the version implies. */
const XPUB_VERSIONS: Record<number, { name: string; enc: Enc; chain?: ChainId }> = {
  0x0488b21e: { name: 'xpub', enc: 'p2pkh' },
  0x049d7cb2: { name: 'ypub', enc: 'p2sh-p2wpkh' },
  0x04b24746: { name: 'zpub', enc: 'p2wpkh' },
  0x019da462: { name: 'Ltub', enc: 'p2pkh', chain: 'ltc' },
  0x01b26ef6: { name: 'Mtub', enc: 'p2sh-p2wpkh', chain: 'ltc' },
  0x02facafd: { name: 'dgub', enc: 'p2pkh', chain: 'doge' },
};
const XPRV_PREFIXES = /^(xprv|yprv|zprv|Ltpv|Mtpv|dgpv|tprv)/;

export interface ParsedXpub {
  xpub: string; // normalised to bitcoin xpub version bytes
  name: string;
  enc: Enc;
  chain?: ChainId;
  depth: number;
}

export function parseXpub(input: string): ParsedXpub {
  const s = input.trim();
  if (XPRV_PREFIXES.test(s)) throw new Error('That is a PRIVATE key. Never paste it anywhere. Paste the public key (xpub, Ltub, dgub...) instead.');
  let raw: Uint8Array;
  try {
    raw = b58.decode(s);
  } catch {
    throw new Error('Not a valid extended public key');
  }
  if (raw.length !== 78) throw new Error('Not a valid extended public key');
  const ver = ((raw[0] << 24) | (raw[1] << 16) | (raw[2] << 8) | raw[3]) >>> 0;
  const known = XPUB_VERSIONS[ver];
  if (!known) throw new Error(`Unknown extended key version 0x${ver.toString(16)}`);
  const norm = raw.slice();
  norm.set([0x04, 0x88, 0xb2, 0x1e], 0);
  const xpub = b58.encode(norm);
  HDKey.fromExtendedKey(xpub); // validates the point
  return { xpub, name: known.name, enc: known.enc, chain: known.chain, depth: raw[4] };
}

/** A key node to derive addresses from: node/i (and the node itself when includeSelf). */
export interface Branch {
  xpub: string;
  enc: Enc;
  path: string; // display path of the node, e.g. m/44'/2'/0'/0
  includeSelf?: boolean; // Nintondo "root" account: the chain node itself is an address
  change?: boolean;
}

export interface Derived {
  address: string;
  path: string;
  branch: number;
  index: number; // -1 for the node itself
}

const nodeCache = new Map<string, HDKey>();
function node(xpub: string): HDKey {
  let n = nodeCache.get(xpub);
  if (!n) {
    n = HDKey.fromExtendedKey(xpub);
    nodeCache.set(xpub, n);
  }
  return n;
}

export function deriveAt(b: Branch, bi: number, index: number, c: Chain): Derived {
  const n = node(b.xpub);
  const k = index < 0 ? n : n.deriveChild(index);
  return { address: encodeAddress(k.publicKey!, b.enc, c), path: index < 0 ? b.path : `${b.path}/${index}`, branch: bi, index };
}

/** Branches for an extended public key: account level keys get receive (/0) and change (/1). */
export function branchesFromXpub(p: ParsedXpub, enc: Enc, basePath = 'xpub'): Branch[] {
  if (p.depth <= 3) {
    const n = node(p.xpub);
    return [
      { xpub: n.deriveChild(0).publicExtendedKey, enc, path: `${basePath}/0` },
      { xpub: n.deriveChild(1).publicExtendedKey, enc, path: `${basePath}/1`, change: true },
    ];
  }
  return [{ xpub: p.xpub, enc, path: basePath }];
}

// ---------- seed import (view-only) ----------

export interface SeedPreset {
  id: string;
  label: string;
  note: string;
  passphrase?: string; // forced passphrase (Nintondo uses "bells")
  chains: ChainId[];
  /** Branches to derive: chain level node path (receive) and encoding. Change paths are added for BIP44 style presets. */
  paths: (c: Chain) => { path: string; enc: Enc; includeSelf?: boolean; change?: boolean }[];
}

const std = (purpose: number, enc: Enc) => (c: Chain) => [
  { path: `m/${purpose}'/${c.coinType}'/0'/0`, enc },
  { path: `m/${purpose}'/${c.coinType}'/0'/1`, enc, change: true },
];

export const SEED_PRESETS: SeedPreset[] = [
  {
    id: 'nintondo',
    label: 'Nintondo wallet (Bellscoin)',
    note: 'Nintondo uses the BIP39 passphrase "bells" and Bitcoin coin type 0. Scans m/44\'/0\'/0\'/0 (and its first key) as Legacy, Native SegWit and Taproot, plus m/84\'/0\'/0\'/0 and m/86\'/0\'/0\'/0.',
    passphrase: 'bells',
    chains: ['bells'],
    paths: () => [
      { path: "m/44'/0'/0'/0", enc: 'p2pkh', includeSelf: true },
      { path: "m/44'/0'/0'/0", enc: 'p2wpkh', includeSelf: true },
      { path: "m/44'/0'/0'/0", enc: 'p2tr', includeSelf: true },
      { path: "m/84'/0'/0'/0", enc: 'p2wpkh' },
      { path: "m/86'/0'/0'/0", enc: 'p2tr' },
    ],
  },
  {
    id: 'bip44',
    label: 'Standard BIP44 (Legacy)',
    note: "m/44'/coin'/0' with coin types LTC 2, DOGE 3, BELLS 762, PEP 3434.",
    chains: ['ltc', 'doge', 'bells', 'pep'],
    paths: std(44, 'p2pkh'),
  },
  {
    id: 'bip84',
    label: 'Litecoin BIP84 (Native SegWit, ltc1)',
    note: "m/84'/2'/0', used by most modern Litecoin wallets.",
    chains: ['ltc'],
    paths: std(84, 'p2wpkh'),
  },
  {
    id: 'bip49',
    label: 'Litecoin BIP49 (Nested SegWit, M...)',
    note: "m/49'/2'/0'.",
    chains: ['ltc'],
    paths: std(49, 'p2sh-p2wpkh'),
  },
];

export function isValidMnemonic(m: string): boolean {
  return validateMnemonic(normalizeMnemonic(m), wordlist);
}

export function normalizeMnemonic(m: string): string {
  return m.trim().toLowerCase().split(/\s+/).join(' ');
}

const PATH_RE = /^m(\/\d+'?)+$/;

export interface SeedRequest {
  mnemonic: string;
  passphrase: string;
  chain: ChainId;
  items: { path: string; enc: Enc; includeSelf?: boolean; change?: boolean }[];
}

/**
 * Derive public branch keys from a mnemonic. Returns only public extended keys. The seed bytes
 * and every private node are wiped before returning. (JS strings cannot be wiped, so callers
 * must drop their references to the mnemonic and clear the input as soon as this returns.)
 */
export function deriveFromSeed(req: SeedRequest): Branch[] {
  const m = normalizeMnemonic(req.mnemonic);
  if (!validateMnemonic(m, wordlist)) throw new Error('Not a valid BIP39 English seed phrase (check the words and their order)');
  const seed = mnemonicToSeedSync(m, req.passphrase);
  const master = HDKey.fromMasterSeed(seed);
  const out: Branch[] = [];
  try {
    for (const it of req.items) {
      if (!PATH_RE.test(it.path)) throw new Error(`Bad derivation path ${it.path}`);
      const n = master.derive(it.path);
      out.push({ xpub: n.publicExtendedKey, enc: it.enc, path: it.path, includeSelf: it.includeSelf, change: it.change });
      n.wipePrivateData();
    }
  } finally {
    master.wipePrivateData();
    seed.fill(0);
  }
  return out;
}

export { XPUB };
