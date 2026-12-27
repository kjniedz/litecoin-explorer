import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type pg from 'pg';
import { startPg, type TestPg } from './helpers/pg.ts';
import { startMockBlockbook, type MockBlockbook } from './helpers/mock-blockbook.ts';
import { buildChain, ADDR, c } from './helpers/fixture.ts';
import { testCoin, freshPool, assertMatchesOracle, balanceRows } from './helpers/env.ts';
import { Syncer, DeepReorgError } from '../src/sync.ts';
import { getTip } from '../src/db.ts';
import { verifyAddress, verifySupply, verifyTop } from '../src/verify.ts';

let pgc: TestPg;
let mock: MockBlockbook;

before(async () => {
  pgc = await startPg();
  mock = await startMockBlockbook(buildChain('A'), { pageCap: 3 });
});
after(async () => {
  await mock?.close();
  pgc?.stop();
});

async function syncOnce(pool: pg.Pool, coinId: string, extra = {}) {
  const coin = testCoin(coinId, mock.url, extra);
  await new Syncer(pool, coin).run({ once: true });
  return coin;
}

test('full sync matches the UTXO oracle, incl. multisig, nonstandard, OP_RETURN, MWEB, paging', async () => {
  const chainA = buildChain('A');
  mock.setChain(chainA);
  mock.setBest(null);
  const coin = testCoin('ltc', mock.url);
  const pool = await freshPool(pgc.url, [coin]);
  try {
    mock.requests.length = 0;
    await new Syncer(pool, coin).run({ once: true });
    await assertMatchesOracle(pool, 'ltc', chainA);

    const tip = await getTip(pool, coin);
    assert.equal(tip!.height, 10);
    assert.equal(tip!.hash, chainA.blocks[10].hash);

    // specific expectations, spelled out
    const rows = new Map((await balanceRows(pool, 'ltc')).map((r) => [r.address, r]));
    assert.equal(rows.get('#mweb_hogaddr').balance, c(20).toString(), 'HogAddr holds the MWEB total');
    assert.equal(rows.get('#mweb_pegin').balance, '0', 'peg-in swept in the same block');
    assert.equal(rows.get('#op_return').balance, c(0.5).toString(), 'burned value parked in #op_return');
    assert.equal(rows.get('#nonstandard').balance, '0', 'nonstandard output created then spent via script_outputs lookup');
    assert.equal(rows.get(`#multisig:${ADDR.X},${ADDR.Y}`).balance, '0');
    assert.equal(rows.get(`#multisig:${ADDR.X},${ADDR.Y}`).kind, 1);
    assert.equal(rows.get(ADDR.M2).balance, '0', 'P2PK coinbase spent, merged into the P2PKH string');
    assert.equal(rows.get(ADDR.C).tx_count, 3, 'self send counts once (tx2, tx3, tx7)');
    assert.equal(rows.get(ADDR.D).balance, c(0.7).toString());

    // paging and MWEB enrichment were exercised
    assert.ok(mock.requests.some((r) => r.includes('/api/v2/block/8?page=2')), 'block 8 fetched in 2 pages');
    assert.ok(mock.requests.some((r) => r.startsWith('GET /api/v2/tx/')), 'peg-in output without hex was enriched via /api/v2/tx');

    // undo data only within reorg depth
    const undo = await pool.query(`SELECT array_agg(DISTINCT height ORDER BY height) AS h FROM ltc.block_deltas`);
    assert.deepEqual(undo.rows[0].h, [7, 8, 9, 10]);
    const so = await pool.query(`SELECT key, count(*)::int AS n FROM ltc.script_outputs GROUP BY key ORDER BY key`);
    assert.deepEqual(so.rows, [{ key: '#mweb_hogaddr', n: 2 }, { key: '#mweb_pegin', n: 1 }, { key: '#nonstandard', n: 1 }]);
  } finally {
    await pool.end();
  }
});

test('verify and verify-supply agree with Blockbook and node RPC', async () => {
  const chainA = buildChain('A');
  mock.setChain(chainA);
  mock.setBest(null);
  const pool = await freshPool(pgc.url, [testCoin('ltc', mock.url)]);
  try {
    const coin = await syncOnce(pool, 'ltc');
    for (const a of [ADDR.A, ADDR.C, ADDR.D, ADDR.E, ADDR.M1, ADDR.M3, ADDR.GEN, ADDR.H[1]]) {
      const r = await verifyAddress(pool, coin, a);
      assert.ok(r.ok, `verify ${a}: ${JSON.stringify(r)}`);
    }
    const top = await verifyTop(pool, coin, 50);
    assert.ok(top.length > 10 && top.every((r) => r.ok));

    const sup = await verifySupply(pool, coin);
    assert.deepEqual((sup.internal as { ok: boolean }).ok, true);
    assert.equal(sup.genesis_coinbase, '50');
    assert.equal(sup.op_return_burned, '0.5');
    assert.deepEqual(sup.external, { ok: true, diff: '0', same_height: true });
  } finally {
    await pool.end();
  }
});

test('resumable: stop part way, continue later, same result', async () => {
  const chainA = buildChain('A');
  mock.setChain(chainA);
  const pool = await freshPool(pgc.url, [testCoin('ltc', mock.url)]);
  try {
    mock.setBest(4);
    await syncOnce(pool, 'ltc');
    assert.equal((await getTip(pool, testCoin('ltc', mock.url)))!.height, 4);
    mock.setBest(null);
    await syncOnce(pool, 'ltc');
    await assertMatchesOracle(pool, 'ltc', chainA);
  } finally {
    await pool.end();
  }
});

test('reorg at the tip: undo 2 blocks, follow the new branch, equals a fresh sync of that branch', async () => {
  const chainA = buildChain('A');
  const chainB = buildChain('B');
  assert.equal(chainA.blocks[8].hash, chainB.blocks[8].hash);
  assert.notEqual(chainA.blocks[9].hash, chainB.blocks[9].hash);
  mock.setChain(chainA);
  mock.setBest(null);
  const pool = await freshPool(pgc.url, [testCoin('ltc', mock.url), testCoin('ltcb', mock.url)]);
  try {
    await syncOnce(pool, 'ltc');
    await assertMatchesOracle(pool, 'ltc', chainA);

    mock.setChain(chainB);
    await syncOnce(pool, 'ltc');
    await assertMatchesOracle(pool, 'ltc', chainB);
    const tip = await getTip(pool, testCoin('ltc', mock.url));
    assert.equal(tip!.hash, chainB.blocks[12].hash);

    // fresh sync of B into another schema must be identical row for row
    await syncOnce(pool, 'ltcb');
    assert.deepEqual(await balanceRows(pool, 'ltc'), await balanceRows(pool, 'ltcb'));
    const supA = await pool.query(`SELECT supply::text FROM ltc.blocks WHERE height = 12`);
    const supB = await pool.query(`SELECT supply::text FROM ltcb.blocks WHERE height = 12`);
    assert.equal(supA.rows[0].supply, supB.rows[0].supply);
    const rows = new Map((await balanceRows(pool, 'ltc')).map((r) => [r.address, r]));
    assert.equal(rows.get(ADDR.G1), undefined, 'address only on the orphaned branch is removed');
    assert.equal(rows.get('#mweb_hogaddr').balance, c(25).toString());
    const so = await pool.query(`SELECT count(*)::int AS n FROM ltc.script_outputs`);
    const sob = await pool.query(`SELECT count(*)::int AS n FROM ltcb.script_outputs`);
    assert.equal(so.rows[0].n, sob.rows[0].n);
  } finally {
    await pool.end();
  }
});

test('reorg deeper than reorgDepth stops with DeepReorgError', async () => {
  mock.setChain(buildChain('A'));
  mock.setBest(null);
  const pool = await freshPool(pgc.url, [testCoin('ltc', mock.url)]);
  try {
    await syncOnce(pool, 'ltc');
    mock.setChain(buildChain('deep'));
    await assert.rejects(new Syncer(pool, testCoin('ltc', mock.url)).run({ once: true }), DeepReorgError);
    // blocks 7..10 were undone, 6 is kept and untouched
    assert.equal((await getTip(pool, testCoin('ltc', mock.url)))!.height, 6);
  } finally {
    await pool.end();
  }
});

test('bulk mode drops the rank index and rebuilds it at the tip', async () => {
  const chainA = buildChain('A');
  mock.setChain(chainA);
  mock.setBest(null);
  const coin = testCoin('ltc', mock.url, { bulkIndexDropGap: 2 });
  const pool = await freshPool(pgc.url, [coin]);
  try {
    const syncer = new Syncer(pool, coin);
    await syncer.step(); // first bulk step drops the index
    let idx = await pool.query(`SELECT 1 FROM pg_indexes WHERE schemaname = 'ltc' AND indexname = 'balances_rank_idx'`);
    assert.equal(idx.rowCount, 0);
    await syncer.run({ once: true });
    idx = await pool.query(`SELECT 1 FROM pg_indexes WHERE schemaname = 'ltc' AND indexname = 'balances_rank_idx'`);
    assert.equal(idx.rowCount, 1);
    await assertMatchesOracle(pool, 'ltc', chainA);
  } finally {
    await pool.end();
  }
});
