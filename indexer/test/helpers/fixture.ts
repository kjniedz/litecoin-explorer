/**
 * The test chain. Variants share blocks 0..8 (or 0..4 for 'deep') and differ at the tip:
 *   0  genesis coinbase (unspendable in node UTXO set)
 *   1  coinbase P2PKH                     2  coinbase P2PK (rendered as P2PKH string, isAddress false)
 *   3  coinbase P2PKH
 *   4  spend, OP_RETURN (zero value)
 *   5  multi-input incl. P2PK prevout, bare multisig output, nonstandard output, OP_RETURN burn with value
 *   6  MWEB peg-in (no addresses, hex omitted in block JSON) swept by HogEx into HogAddr in the same block
 *   7  spend multisig + nonstandard (vin without addresses), HogEx moves HogAddr and pegs out, self send
 *   8  five txs (paged at 3 per page), spends of outputs created in the same block
 *   A: 9 spend, 10 empty        B: 9' 10' (second peg-in + HogEx) 11' 12'       deep: forks at 5
 */
import { createHash } from 'node:crypto';
import type { OutSpec, Ref } from './chain.ts';
import { ChainBuilder, p2pkh, p2pk, multisig, opReturn, nonstandard, mwebPegin, mwebHog } from './chain.ts';

export const c = (x: number) => BigInt(Math.round(x * 1e8));

export const ADDR = {
  GEN: 'Ler4HNAEfwYhBmGXcFP2Po1NpRUEiK8km2',
  M1: 'LTpYZG19YmfvY2bBDYtCKpunVRw7nVgRHW',
  M2: 'LKS5Tzqk6NeT8XXeCJHjALDNakFbCFNWBz',
  M3: 'LdP8Qox1VAhCzLJNqrr74YovaWYyNBUWvL',
  M4: 'LXyZsnGqpZsw1ioWnWwjE1Jk7Kbbn5p8DL',
  M5: 'LNb4A1kr6NeCsTyBkWUkTDBHyc1hfkPh38',
  M6: 'LVuDpNCSSj6pQ7t9Pv6d6sUkLKoqDEVUnJ',
  A: 'LhK2kQwiaAvhjWY799cZvMyYwnQAcxkarr',
  B: 'MQd1fJwqBJvwLuyhr17PhEFx1swiqDbPQS',
  C: 'ltc1qg82tnkyhe2pzgqg8gnv5vj0vx8sxgtq7hc5dz4',
  D: 'LZ2Mgi2YQbwGJbnWXYNZ7u6NmrhNCLcJ34',
  E: 'LUFcjA5zTzwQ2GVt35WvUPDuWm8wB4z2nN',
  F: 'ltc1qxh9v4fp4zfd4hdx9tu8ke3rjvq0w6x8ftfp8yx',
  G1: 'LYGd6VjkaqHVrXTDS2vXcaSmCKMyWz6FxN',
  G2: 'LcHKx1oJ3JT7vYbNQ7wnDGugUTwHmdHS8W',
  X: 'LMUhZeV2hZJkTbuYuYb6xAZ6wVUdUJDN5s',
  Y: 'LP3mJs9bHqnKtSq7EXxjJ8Mh5MjjqE6V6c',
  H: ['LH1aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1', 'LH2aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa2', 'LH3aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa3', 'LH4aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa4', 'LH5aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa5', 'LH6aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa6'],
};

const T2019 = 1546300800;
const T2022 = 1654041600;
const T2026 = 1780272000;

export function buildChain(variant: 'A' | 'B' | 'deep'): ChainBuilder {
  const ch = new ChainBuilder();
  ch.block(T2019, (v) => p2pkh(ADDR.GEN, v), []);
  const b1 = ch.block(T2019 + 150, (v) => p2pkh(ADDR.M1, v), []);
  const b2 = ch.block(T2022, (v) => p2pk(ADDR.M2, v), []);
  ch.block(T2022 + 150, (v) => p2pkh(ADDR.M1, v), []);
  const b4 = ch.block(T2026 + 4 * 150, (v) => p2pkh(ADDR.M3, v), [
    { ins: [{ txid: b1.txids[0], n: 0 }], outs: [p2pkh(ADDR.A, c(10)), p2pkh(ADDR.B, c(20)), p2pkh(ADDR.M1, c(19.999)), opReturn('68656c6c6f')] },
  ]);
  const tx1 = b4.txids[1];
  if (variant === 'deep') {
    ch.block(T2026 + 5 * 150, (v) => p2pkh(ADDR.M6, v), [{ ins: [{ txid: tx1, n: 0 }], outs: [p2pkh(ADDR.G2, c(9.99))] }], 'deep5');
    for (let h = 6; h <= 11; h++) ch.block(T2026 + h * 150, (v) => p2pkh(ADDR.M6, v), [], 'deep' + h);
    return ch;
  }
  const b5 = ch.block(T2026 + 5 * 150, (v) => p2pkh(ADDR.M3, v), [
    {
      ins: [{ txid: tx1, n: 0 }, { txid: tx1, n: 1 }, { txid: b2.txids[0], n: 0 }],
      outs: [p2pkh(ADDR.C, c(40)), multisig(ADDR.X, ADDR.Y, c(15)), nonstandard('51', c(3)), opReturn('dead', c(0.5)), p2pkh(ADDR.A, c(21.499))],
    },
  ]);
  const tx2 = b5.txids[1];
  const pegin1 = [mwebPegin('pegin-1', c(25)), p2pkh(ADDR.C, c(14.999))];
  const tx3 = predictTxid(ch, 6, [{ txid: tx2, n: 0 }], pegin1);
  const b6b = ch.block(T2026 + 6 * 150, (v) => p2pkh(ADDR.M3, v), [
    { ins: [{ txid: tx2, n: 0 }], outs: pegin1 },
    { ins: [{ txid: tx3, n: 0 }], outs: [mwebHog('hog-1', c(25))] },
  ]);
  if (b6b.txids[1] !== tx3) throw new Error('txid prediction drifted');
  const tx4 = b6b.txids[2];
  const b7 = ch.block(T2026 + 7 * 150, (v) => p2pkh(ADDR.M3, v), [
    { ins: [{ txid: tx2, n: 1 }, { txid: tx2, n: 2 }], outs: [p2pkh(ADDR.D, c(17.998))] },
    { ins: [{ txid: tx4, n: 0 }], outs: [mwebHog('hog-2', c(20)), p2pkh(ADDR.E, c(5))] },
    { ins: [{ txid: tx3, n: 1 }], outs: [p2pkh(ADDR.C, c(4)), p2pkh(ADDR.F, c(10.998))] },
  ]);
  const [, tx5, tx6] = b7.txids;
  const tx8 = predictTxid(ch, 8, [{ txid: tx6, n: 1 }], [...ADDR.H.map((h) => p2pkh(h, c(0.8))), p2pkh(ADDR.E, c(0.199))]);
  ch.block(T2026 + 8 * 150, (v) => p2pkh(ADDR.M1, v), [
    { ins: [{ txid: tx6, n: 1 }], outs: [...ADDR.H.map((h) => p2pkh(h, c(0.8))), p2pkh(ADDR.E, c(0.199))] },
    { ins: [{ txid: tx8, n: 0 }], outs: [p2pkh(ADDR.H[1], c(0.799))] },
    { ins: [{ txid: tx8, n: 6 }], outs: [p2pkh(ADDR.E, c(0.198))] },
    { ins: [{ txid: tx8, n: 1 }], outs: [p2pkh(ADDR.D, c(0.7)), p2pkh(ADDR.H[2], c(0.099))] },
  ]);
  if (variant === 'A') {
    ch.block(T2026 + 9 * 150, (v) => p2pkh(ADDR.M3, v), [{ ins: [{ txid: tx5, n: 0 }], outs: [p2pkh(ADDR.G1, c(17.997))] }]);
    ch.block(T2026 + 10 * 150, (v) => p2pkh(ADDR.M4, v), []);
    return ch;
  }
  const b9 = ch.block(T2026 + 9 * 150, (v) => p2pkh(ADDR.M5, v), [{ ins: [{ txid: tx5, n: 0 }], outs: [p2pkh(ADDR.G2, c(10)), p2pkh(ADDR.D, c(7.997))] }], 'b9');
  const pegOuts = [mwebPegin('pegin-2', c(5)), p2pkh(ADDR.G2, c(4.999))];
  const pegTx = predictTxid(ch, 10, [{ txid: b9.txids[1], n: 0 }], pegOuts);
  ch.block(T2026 + 10 * 150, (v) => p2pkh(ADDR.M5, v), [
    { ins: [{ txid: b9.txids[1], n: 0 }], outs: pegOuts },
    { ins: [{ txid: tx6, n: 0 }, { txid: pegTx, n: 0 }], outs: [mwebHog('hog-3', c(25))] },
  ], 'b10');
  ch.block(T2026 + 11 * 150, (v) => p2pkh(ADDR.M6, v), [], 'b11');
  ch.block(T2026 + 12 * 150, (v) => p2pkh(ADDR.M6, v), [], 'b12');
  return ch;
}

/** Txid ChainBuilder will assign (same formula as ChainBuilder.block). */
function predictTxid(ch: ChainBuilder, height: number, ins: Ref[], outs: OutSpec[]): string {
  return createHash('sha256').update(ch.salt + JSON.stringify({ ins, outs: outs.map((o) => [o.hex, o.value.toString()]), height })).digest('hex');
}
