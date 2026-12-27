import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { BBBlock, BBTx } from '../src/blockbook.ts';
import { buildBatch, keyFromAddresses, keyFromScriptHex, voutKey, keyKind, OP_RETURN, MWEB_HOGADDR, MWEB_PEGIN, NONSTANDARD } from '../src/parse.ts';
import { coinsToSats, satsToCoins } from '../src/config.ts';
import { rpcAmountToSats } from '../src/verify.ts';

const LTC = { mweb: true, mwebHrps: ['ltc', 'tltc', 'rltc'] };
const DOGE = { mweb: false, mwebHrps: [] };
const fixture = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));

test('real Blockbook block example (openapi.yaml components.examples.Block) parses', () => {
  const block = fixture('blockbook-openapi-block-example.json') as BBBlock;
  const batch = buildBatch([block], DOGE, new Map());
  assert.equal(batch.txs, 1);
  const d = batch.deltas.get('D6ravJL6Fgxtgp8k2XZZt1QfUmwwGuLwQJ')!;
  assert.equal(d.delta, 1000100000000n);
  assert.equal(d.received, 1000100000000n);
  assert.equal(d.txCount, 1);
  assert.equal(d.firstHeight, 2648059);
  assert.equal(d.lastOutHeight, null);
  assert.equal(batch.deltas.size, 1, 'coinbase vin {n, isAddress:false, value:"0"} credits nobody');
  assert.equal(batch.blocks[0].supplyDelta, 1000100000000n);
  assert.equal(batch.blocks[0].previousBlockHash, '786a1f9f38493d32fd9f9c104d748490a070bc74a83809103bcadd93ae98288f');
});

test('real Blockbook tx example (BitcoinTransactionConfirmed) parses, fee leaves supply', () => {
  const tx = fixture('blockbook-openapi-tx-example.json') as BBTx;
  const block = { page: 1, totalPages: 1, itemsOnPage: 1000, hash: tx.blockHash!, height: tx.blockHeight, time: tx.blockTime!, txCount: 1, txs: [tx] } as BBBlock;
  const batch = buildBatch([block], DOGE, new Map());
  assert.equal(batch.deltas.get('bc1qmgwnfjlda4ns3g6g3yz74w6scnn9yu2ts82yyc')!.delta, -10106300n);
  assert.equal(batch.deltas.get('bc1qmgwnfjlda4ns3g6g3yz74w6scnn9yu2ts82yyc')!.lastOutHeight, 860730);
  assert.equal(batch.deltas.get('1Nb1ykSD7J5k4RFjJQGsrD9gxBE6jzfNa9')!.delta, 175000n);
  assert.equal(batch.blocks[0].supplyDelta, -43200n, 'fee is claimed by a coinbase, not in this tx');
});

test('key rules', () => {
  assert.equal(keyFromAddresses(['OP_RETURN 68656c6c6f'], LTC), OP_RETURN);
  assert.equal(keyFromAddresses(['LTpYZG19YmfvY2bBDYtCKpunVRw7nVgRHW'], LTC), 'LTpYZG19YmfvY2bBDYtCKpunVRw7nVgRHW');
  assert.equal(keyFromAddresses(['La', 'Lb'], LTC), '#multisig:La,Lb');
  assert.equal(keyFromAddresses([], LTC), null);
  assert.equal(keyFromAddresses(null, LTC), null);
  assert.equal(keyFromAddresses(['ltc1gxyz'], LTC), MWEB_HOGADDR);
  assert.equal(keyFromAddresses(['ltc1fxyz'], LTC), MWEB_PEGIN);
  assert.equal(keyFromAddresses(['ltc1gxyz'], DOGE), 'ltc1gxyz');
  assert.equal(keyFromScriptHex('5820' + 'ab'.repeat(32), LTC), MWEB_HOGADDR);
  assert.equal(keyFromScriptHex('5920' + 'ab'.repeat(32), LTC), MWEB_PEGIN);
  assert.equal(keyFromScriptHex('5920' + 'ab'.repeat(32), DOGE), null);
  assert.equal(keyFromScriptHex('6a0568656c6c6f', DOGE), OP_RETURN);
  assert.deepEqual(voutKey({ n: 0, isAddress: false, addresses: null, hex: '51', value: '1' }, LTC), { key: NONSTANDARD, scriptKeyed: true });
  assert.deepEqual(voutKey({ n: 0, isAddress: false, addresses: [], value: '1' }, LTC), { key: NONSTANDARD, scriptKeyed: true });
  assert.equal(keyKind('Lx'), 0);
  assert.equal(keyKind('#multisig:a,b'), 1);
  assert.equal(keyKind(OP_RETURN), 2);
});

test('tx_count counts an address once per tx even if in vin and vout', () => {
  const block = {
    page: 1, totalPages: 1, itemsOnPage: 1000, hash: 'aa', height: 5, time: 1, txCount: 1,
    txs: [{ txid: 't', blockHeight: 5, vin: [{ txid: 'p', vout: 0, n: 0, addresses: ['A'], isAddress: true, value: '100' }], vout: [{ n: 0, addresses: ['A'], isAddress: true, value: '40' }, { n: 1, addresses: ['B'], isAddress: true, value: '59' }] }],
  } as BBBlock;
  const b = buildBatch([block], DOGE, new Map());
  assert.equal(b.deltas.get('A')!.txCount, 1);
  assert.equal(b.deltas.get('A')!.delta, -60n);
  assert.equal(b.deltas.get('A')!.sent, 100n);
  assert.equal(b.deltas.get('A')!.received, 40n);
});

test('amount helpers are exact', () => {
  assert.equal(coinsToSats('1.5', 8), 150000000n);
  assert.equal(coinsToSats('0.00000001', 8), 1n);
  assert.equal(satsToCoins(150000000n, 8), '1.5');
  assert.equal(satsToCoins(-1n, 8), '-0.00000001');
  assert.equal(satsToCoins(0n, 8), '0');
  assert.equal(rpcAmountToSats(84000000.12345678, 8), 8400000012345678n);
  assert.throws(() => coinsToSats('1.123456789', 8));
});
