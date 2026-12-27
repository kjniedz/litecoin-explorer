import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type http from 'node:http';
import type pg from 'pg';
import { startPg, type TestPg } from './helpers/pg.ts';
import { startMockBlockbook, type MockBlockbook } from './helpers/mock-blockbook.ts';
import { buildChain, ADDR, c } from './helpers/fixture.ts';
import { testCoin, freshPool } from './helpers/env.ts';
import type { ChainBuilder } from './helpers/chain.ts';
import { Syncer } from '../src/sync.ts';
import { createApi } from '../src/api.ts';
import { takeSnapshot, utcDay } from '../src/analytics.ts';
import { satsToCoins, type AppConfig } from '../src/config.ts';

const TOKEN = 'test-token-123';
let pgc: TestPg;
let mock: MockBlockbook;
let pool: pg.Pool;
let server: http.Server;
let base: string;
let chain: ChainBuilder;
const day = (ago: number) => utcDay(new Date(Date.now() - ago * 86400_000));

before(async () => {
  pgc = await startPg();
  chain = buildChain('A');
  mock = await startMockBlockbook(chain, { pageCap: 3 });
  const coin = testCoin('ltc', mock.url);
  pool = await freshPool(pgc.url, [coin]);
  // history: snapshots at height 8 for 8 days ago and yesterday, then today at the tip
  mock.setBest(8);
  await new Syncer(pool, coin).run({ once: true });
  await takeSnapshot(pool, coin, day(8));
  await takeSnapshot(pool, coin, day(1));
  mock.setBest(null);
  await new Syncer(pool, coin).run({ once: true });
  await takeSnapshot(pool, coin, day(0));
  const cfg: AppConfig = { coins: [coin], databaseUrl: pgc.url, token: TOKEN, host: '127.0.0.1', port: 0 };
  server = createApi(pool, cfg);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  await new Promise((r) => server?.close(r));
  await pool?.end();
  await mock?.close();
  pgc?.stop();
});

async function get(path: string, token: string | null = TOKEN): Promise<{ status: number; body: any }> {
  const res = await fetch(base + path, { headers: token ? { 'x-indexer-token': token } : {} });
  return { status: res.status, body: await res.json() };
}

/** Expected rich list from the oracle: positive balance, real addresses + multisig, balance desc, address asc. */
function expectedRanking() {
  return [...chain.stats.entries()]
    .filter(([k, s]) => s.balance > 0n && (!k.startsWith('#') || k.startsWith('#multisig:')))
    .sort((a, b) => (a[1].balance === b[1].balance ? (a[0] < b[0] ? -1 : 1) : a[1].balance > b[1].balance ? -1 : 1));
}

test('auth: missing or wrong token is rejected', async () => {
  assert.equal((await get('/v1/ltc/status', null)).status, 401);
  assert.equal((await get('/v1/ltc/status', 'nope')).status, 401);
  assert.equal((await get('/v1/ltc/status')).status, 200);
  assert.equal((await get('/v1/zzz/status')).status, 404);
});

test('status', async () => {
  const { body } = await get('/v1/ltc/status');
  assert.equal(body.tip.height, 10);
  assert.equal(body.tip.hash, chain.blocks[10].hash);
  // 11 blocks * 50 subsidy = 550 created, 0.5 burned to OP_RETURN
  assert.equal(body.supply.circulating, '549.5');
  assert.equal(body.supply.op_return_burned, '0.5');
  assert.equal(body.aggregates['#mweb_hogaddr'].balance, '20');
  assert.equal(body.last_snapshot.day, day(0));
  assert.equal(body.rank_index_ready, true);
});

test('richlist: ordering, ranks, paging, limit cap, d1/d7 deltas', async () => {
  const exp = expectedRanking();
  const { body } = await get('/v1/ltc/richlist?limit=1000');
  assert.equal(body.items.length, exp.length);
  body.items.forEach((it: any, i: number) => {
    assert.equal(it.rank, i + 1);
    assert.equal(it.address, exp[i][0]);
    assert.equal(it.balance_sats, exp[i][1].balance.toString());
    assert.equal(it.tx_count, exp[i][1].txs.size);
  });
  const page2 = await get('/v1/ltc/richlist?offset=3&limit=2');
  assert.deepEqual(page2.body.items.map((x: any) => [x.rank, x.address]), [[4, exp[3][0]], [5, exp[4][0]]]);
  assert.equal((await get('/v1/ltc/richlist?limit=1001')).status, 400);
  assert.equal((await get('/v1/ltc/richlist?offset=-1')).status, 400);

  // Snapshot days: d1 = yesterday (height 8), d7 resolves to the 8 day old snapshot, d30 has none.
  assert.equal(body.snapshot_days.d1, day(1));
  assert.equal(body.snapshot_days.d7, day(8));
  assert.equal(body.snapshot_days.d30, null);
  const byAddr = new Map(body.items.map((x: any) => [x.address, x]));
  // G1 received 17.997 in block 9, after the snapshot: not in that snapshot, so delta unknown (null)
  assert.equal((byAddr.get(ADDR.G1) as any).d1, null);
  // M3 mined blocks 4-7 (4 x 50 + fees) by height 8, then block 9 (+50 + 0.001 fee)
  assert.equal((byAddr.get(ADDR.M3) as any).d1, satsToCoins(c(50.001), 8));
  assert.equal((byAddr.get(ADDR.M3) as any).d30, null);
});

test('address: row and rank, aggregates unranked, 404', async () => {
  const exp = expectedRanking();
  for (const [i, [addr]] of exp.entries()) {
    const { status, body } = await get(`/v1/ltc/address/${encodeURIComponent(addr)}`);
    assert.equal(status, 200);
    assert.equal(body.rank, i + 1, `rank of ${addr}`);
  }
  const hog = await get(`/v1/ltc/address/${encodeURIComponent('#mweb_hogaddr')}`);
  assert.equal(hog.body.rank, null);
  assert.equal(hog.body.kind, 'aggregate');
  const spent = await get(`/v1/ltc/address/${ADDR.M2}`);
  assert.equal(spent.body.balance, '0');
  assert.equal(spent.body.rank, null);
  assert.equal((await get('/v1/ltc/address/LnotAnAddressXXXXXXXXXXXXXXXXXXXXX')).status, 404);
});

test('rank-of', async () => {
  const exp = expectedRanking();
  const { body } = await get('/v1/ltc/rank-of?balance=20');
  const above = exp.filter(([, s]) => s.balance > c(20)).length;
  assert.equal(body.rank, above + 1);
  assert.equal(body.addresses_above, above);
  const top = await get('/v1/ltc/rank-of?sats=99999999999999');
  assert.equal(top.body.rank, 1);
  assert.equal((await get('/v1/ltc/rank-of')).status, 400);
  assert.equal((await get('/v1/ltc/rank-of?balance=abc')).status, 400);
});

test('distribution bands cover every ranked address and sum to the ranked total', async () => {
  const exp = expectedRanking();
  const { body } = await get('/v1/ltc/distribution');
  assert.equal(body.addresses_with_balance, exp.length);
  assert.equal(body.bands.reduce((a: number, b: any) => a + b.addresses, 0), exp.length);
  assert.equal(body.bands.length, 11);
  assert.equal(body.bands[0].label, '0-0.001');
  assert.equal(body.bands.at(-1).label, '1000000+');
  const expected = new Map<string, number>();
  for (const [, s] of exp) {
    const coins = Number(s.balance) / 1e8;
    const edges = [0.001, 0.01, 0.1, 1, 10, 100, 1000, 10000, 100000, 1000000];
    let i = edges.findIndex((e) => coins < e);
    if (i === -1) i = edges.length;
    const label = body.bands[i].label;
    expected.set(label, (expected.get(label) ?? 0) + 1);
  }
  for (const b of body.bands) assert.equal(b.addresses, expected.get(b.label) ?? 0, b.label);
  const totalSats = exp.reduce((a, [, s]) => a + s.balance, 0n);
  assert.equal(body.total, satsToCoins(totalSats, 8));
});

test('dormancy uses tip time; 2019/2022 holders are dormant', async () => {
  const { body } = await get('/v1/ltc/dormancy');
  const [y1, y3, y5] = body.buckets;
  assert.equal(body.tip_height, 10);
  // genesis address (2019, never spent) and M1? M1 spent in block 4 (2026) so not dormant.
  // ranked addresses whose coalesce(last_out, first) is at or before each cutoff:
  const exp = expectedRanking();
  const tipTime = chain.blocks[10].time;
  for (const [bucket, years] of [[y1, 1], [y3, 3], [y5, 5]] as const) {
    const cutoffTime = Math.floor(tipTime - years * 365.25 * 86400);
    const cutoffHeight = Math.max(...chain.blocks.filter((b) => b.time <= cutoffTime).map((b) => b.height));
    const dormant = exp.filter(([, s]) => (s.lastOut ?? s.first) <= cutoffHeight);
    assert.equal(bucket.cutoff_height, cutoffHeight, `${years}y cutoff`);
    assert.equal(bucket.dormant_addresses, dormant.length, `${years}y count`);
    assert.equal(bucket.dormant_balance, satsToCoins(dormant.reduce((a, [, s]) => a + s.balance, 0n), 8));
  }
  assert.equal(y1.dormant_addresses, 1, 'only the genesis address');
  assert.equal(y5.dormant_addresses, 1, 'genesis is older than 5y');
});

test('snapshot endpoint', async () => {
  const { status, body } = await get(`/v1/ltc/snapshot/${day(1)}?limit=5`);
  assert.equal(status, 200);
  assert.equal(body.height, 8);
  assert.equal(body.items.length, 5);
  assert.equal(body.items[0].rank, 1);
  assert.ok(Array.isArray(body.bands) && body.bands.length === 11);
  assert.equal(body.concentration[0].top, 10);
  assert.equal((await get('/v1/ltc/snapshot/2001-01-01')).status, 404);
  assert.equal((await get('/v1/ltc/snapshot/bad')).status, 400);
});
