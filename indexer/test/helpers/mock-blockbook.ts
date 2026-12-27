/**
 * Mock Blockbook (API v2 subset) plus a mock node JSON-RPC (gettxoutsetinfo) on one port.
 * Serves whatever ChainBuilder is currently installed, so tests can swap chains to simulate a reorg.
 */
import http from 'node:http';
import type { ChainBuilder } from './chain.ts';
import { COIN } from './chain.ts';

export interface MockBlockbook {
  url: string;
  setChain(c: ChainBuilder): void;
  /** Pretend Blockbook has only indexed up to this height (null = full chain). */
  setBest(h: number | null): void;
  requests: string[];
  close(): Promise<void>;
}

function fmtCoins(sats: bigint): number {
  return Number(sats / COIN) + Number(sats % COIN) / 1e8;
}

export async function startMockBlockbook(initial: ChainBuilder, opts: { pageCap?: number } = {}): Promise<MockBlockbook> {
  let chain = initial;
  let best: number | null = null;
  const requests: string[] = [];
  const pageCap = opts.pageCap ?? 1000;
  const tipHeight = () => (best === null ? chain.height : Math.min(best, chain.height));

  const server = http.createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://x');
    requests.push(`${req.method} ${u.pathname}${u.search}`);
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (req.method === 'POST') {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        const rpc = JSON.parse(body);
        if (rpc.method !== 'gettxoutsetinfo') return json(200, { result: null, error: { code: -32601, message: 'Method not found' }, id: rpc.id });
        json(200, { result: { height: tipHeight(), txouts: chain.utxos.size, total_amount: fmtCoins(chain.utxoTotal()) }, error: null, id: rpc.id });
      });
      return;
    }
    const p = u.pathname;
    if (p === '/api' || p === '/api/') {
      const h = tipHeight();
      return json(200, {
        blockbook: { coin: 'Litecoin', bestHeight: h, inSync: true, decimals: 8, initialSync: false },
        backend: { chain: 'main', blocks: h, headers: h, bestBlockHash: chain.blocks[h].hash },
      });
    }
    let m = /^\/api\/v2\/block-index\/(\d+)$/.exec(p);
    if (m) {
      const h = Number(m[1]);
      if (h > tipHeight()) return json(400, { error: 'Block not found' });
      return json(200, { blockHash: chain.blocks[h].hash });
    }
    m = /^\/api\/v2\/block\/(\d+)$/.exec(p);
    if (m) {
      const h = Number(m[1]);
      if (h > tipHeight()) return json(400, { error: 'Block not found' });
      const b = chain.blocks[h];
      const size = Math.min(pageCap, Number(u.searchParams.get('pageSize') ?? 1000));
      const page = Number(u.searchParams.get('page') ?? 1);
      const totalPages = Math.max(1, Math.ceil(b.txs.length / size));
      return json(200, { ...b, page, totalPages, itemsOnPage: size, txs: b.txs.slice((page - 1) * size, page * size) });
    }
    m = /^\/api\/v2\/tx\/([0-9a-f]{64})$/.exec(p);
    if (m) {
      const tx = chain.fullTxs.get(m[1]);
      return tx ? json(200, tx) : json(400, { error: `Transaction '${m[1]}' not found` });
    }
    m = /^\/api\/v2\/address\/([^/]+)$/.exec(p);
    if (m) {
      const addr = decodeURIComponent(m[1]);
      const s = chain.stats.get(addr);
      return json(200, {
        page: 1,
        totalPages: 1,
        itemsOnPage: 1000,
        address: addr,
        balance: (s?.balance ?? 0n).toString(),
        totalReceived: (s?.received ?? 0n).toString(),
        totalSent: (s?.sent ?? 0n).toString(),
        unconfirmedBalance: '0',
        unconfirmedTxs: 0,
        txs: s?.txs.size ?? 0,
      });
    }
    json(404, { error: 'not found' });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as { port: number }).port;
  return {
    url: `http://127.0.0.1:${port}`,
    setChain: (c) => (chain = c),
    setBest: (h) => (best = h),
    requests,
    close: () => new Promise((r) => server.close(() => r())),
  };
}
