// Remote MCP server over the explorer's own data for every Scrypt chain it serves.
// Streamable HTTP, stateless (a fresh server per request, JSON responses, no sessions), so it runs in
// the same Worker with no Durable Objects. Read-only: no tool submits labels, votes, broadcasts or
// touches admin paths. Every tool reads through the per-coin JSON API (/{coin}/api/v1/...) in-process,
// so the API, the pages and MCP clients always see the same numbers.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { absUrl } from './lib/sites';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { z } from 'zod';
import { COIN_IDS, COINS, type CoinId } from './lib/coin';

export const MCP_VERSION = '0.1.0';

/** In-process call to /{coin}/api/v1{path}. Supplied by worker.tsx (runs the per-coin app in its context). */
export type ApiCall = (coin: CoinId, path: string) => Promise<{ status: number; body: any }>;

const INSTRUCTIONS = `ScryptScan: rich lists, address labels and block explorer data for the Scrypt chains (${COIN_IDS.map((id) => `${COINS[id].name} = "${id}"`).join(', ')}).
Rules for using these numbers:
- Amounts are in whole coins (LTC, DOGE) unless a field name ends in _litoshi or _koinu (base units, 1 coin = 100,000,000).
- Rich list ranks 1-1,000 refresh hourly and 1,001-10,000 daily; rich_list.updated_at says when. Address balances from the address tool are live from the chain.
- Labels say who controls an address. source "por" means the exchange's own proof-of-reserves list (verified). "defillama" and "bitinfocharts" are sourced but unverified. "community" labels are user submitted and carry a vote score. Never present an unlabelled address as belonging to anyone, and never guess owners.
- category "cluster" labels are wallet-cluster ids, not owner names.
- null means unknown, not zero.
- MWEB (Litecoin only) is private: MWEB balances are not addresses. mweb_flows shows public addresses that pegged coins into or out of MWEB, nothing about what happened inside.
- Fee estimates and whale alerts exist for Litecoin and Dogecoin. Detailed mining data (pools by range, difficulty adjustment) and MWEB are Litecoin only.
Start with search when you have an address, txid, block or a name and do not know the chain.`;

type Result = { content: { type: 'text'; text: string }[]; isError?: boolean };
const ok = (data: unknown): Result => ({ content: [{ type: 'text', text: JSON.stringify(data) }] });
const fail = (message: string): Result => ({ content: [{ type: 'text', text: JSON.stringify({ error: message }) }], isError: true });
const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true } as const;
const now = () => Math.floor(Date.now() / 1000);

const chainArg = z.enum(COIN_IDS as [CoinId, ...CoinId[]]).describe(`Chain id: ${COIN_IDS.map((id) => `${id} (${COINS[id].name})`).join(', ')}`);
const HEX64 = /^[0-9a-fA-F]{64}$/;

function detectChain(address: string): CoinId | null {
  for (const id of COIN_IDS) if (COINS[id].isAddress(address.trim()) || COINS[id].isPrivate(address.trim())) return id;
  return null;
}

const COIN = 100_000_000;

/** Keep transactions small: labelled and largest inputs/outputs first, capped. */
function compactTx(tx: any, site: string, coin: CoinId, cap = 25) {
  const io = (xs: any[], kind: 'in' | 'out') =>
    xs
      .map((x) => {
        const p = kind === 'in' ? x.prevout : x;
        return {
          address: p?.scriptpubkey_address ?? null,
          type: p?.scriptpubkey_type ?? (x.is_coinbase ? 'coinbase' : null),
          value: p ? p.value / COIN : null,
          labels: x.labels?.length ? x.labels : undefined,
          ...(kind === 'in' && x.is_coinbase ? { coinbase: true } : {}),
        };
      })
      .sort((a, b) => (b.labels ? 1 : 0) - (a.labels ? 1 : 0) || (b.value ?? 0) - (a.value ?? 0));
  const vin = io(tx.vin ?? [], 'in'), vout = io(tx.vout ?? [], 'out');
  return {
    txid: tx.txid,
    confirmed: tx.status?.confirmed ?? false,
    block_height: tx.status?.block_height ?? null,
    block_time: tx.status?.block_time ?? null,
    fee: tx.fee != null ? tx.fee / COIN : null,
    fee_rate: tx.fee != null && tx.weight ? Math.round((tx.fee / (tx.weight / 4)) * 100) / 100 : null,
    size: tx.size,
    total_out: vout.reduce((s, o) => s + (o.value ?? 0), 0),
    inputs: vin.length,
    outputs: vout.length,
    vin: vin.slice(0, cap),
    vout: vout.slice(0, cap),
    truncated: vin.length > cap || vout.length > cap,
    url: absUrl(`/${coin}/tx/${tx.txid}`, site),
  };
}

export interface McpContext {
  site: string;
  api: ApiCall;
}

export function buildServer(ctx: McpContext): McpServer {
  const { site, api } = ctx;
  const server = new McpServer({ name: 'scryptscan', title: 'ScryptScan', version: MCP_VERSION, websiteUrl: site }, { instructions: INSTRUCTIONS });

  const tool = <S extends z.ZodRawShape>(name: string, title: string, description: string, inputSchema: S, fn: (args: z.infer<z.ZodObject<S>>) => Promise<Result>) =>
    server.registerTool(name, { title, description, inputSchema, annotations: { title, ...READ } }, (async (args: z.infer<z.ZodObject<S>>) => {
      const t0 = Date.now();
      let res: Result;
      try {
        res = await fn(args);
      } catch (e) {
        console.log(JSON.stringify({ mcp: name, ok: false, ms: Date.now() - t0, err: String(e).slice(0, 200) }));
        res = fail('The explorer could not complete this request (a chain data source may be busy). Try again shortly.');
      }
      console.log(JSON.stringify({ mcp: name, ok: !res.isError, ms: Date.now() - t0 }));
      return res;
    }) as never);

  /** API call that turns 4xx into a tool error with the API's message. */
  const get = async (coin: CoinId, path: string) => {
    const r = await api(coin, path);
    if (r.status === 404) return { err: r.body?.error === 'not found' ? 'Not found on this chain.' : String(r.body?.error ?? 'Not found.') };
    if (r.status >= 400) return { err: String(r.body?.error ?? `Request failed (${r.status}).`) };
    return { data: r.body };
  };

  // ---- discovery -----------------------------------------------------------------------------------

  tool('list_chains', 'List chains', 'Every chain this explorer serves, with price, block height, circulating supply, 24h transactions and rich-list concentration.', {}, async () => {
    const out = await Promise.all(
      COIN_IDS.map(async (id) => {
        const r = await get(id, '/stats');
        const s = r.data ?? {};
        const supply = s.supply_coins ?? (s.supply ? Number(s.supply) / COIN : null);
        return {
          chain: id,
          name: COINS[id].name,
          ticker: COINS[id].ticker,
          price_usd: s.price_usd ?? null,
          height: s.height ?? null,
          supply,
          max_supply: COINS[id].maxSupply,
          tx_24h: s.tx_24h ?? null,
          top100_share_pct: supply && s.distribution?.top100_coins ? Math.round((s.distribution.top100_coins / supply) * 10000) / 100 : null,
          features: ['rich_list', 'labels', 'explorer', 'fees', 'whale_alerts', ...(id === 'ltc' ? ['mweb', 'mining'] : [])],
          url: absUrl(`/${id}`, site),
          as_of: s.updated_at ?? null,
        };
      }),
    );
    return ok({ chains: out, as_of: now() });
  });

  tool(
    'search',
    'Search all chains',
    'Resolve an address, transaction id, block height or hash, or an owner name (exchange, fund, entity) across every chain. Use this first when you do not know which chain something is on.',
    { query: z.string().min(2).max(120).describe('Address, txid, block height or hash, or a name like "Binance"') },
    async ({ query }) => {
      const q = query.trim();
      const chainFor = detectChain(q);
      if (chainFor) return ok({ query: q, kind: 'address', chain: chainFor, address: COINS[chainFor].normalize(q), url: absUrl(`/${chainFor}/address/${COINS[chainFor].normalize(q)}`, site), next: 'Call address with this chain and address.' });
      if (HEX64.test(q)) {
        const id = q.toLowerCase();
        const hits = (
          await Promise.all(
            COIN_IDS.flatMap((c) => [
              api(c, `/tx/${id}`).then((r) => (r.status === 200 ? { chain: c, kind: 'transaction', url: absUrl(`/${c}/tx/${id}`, site) } : null), () => null),
              api(c, `/block/${id}`).then((r) => (r.status === 200 ? { chain: c, kind: 'block', height: r.body?.height, url: absUrl(`/${c}/block/${id}`, site) } : null), () => null),
            ]),
          )
        ).filter(Boolean);
        return ok({ query: q, results: hits, note: hits.length ? undefined : 'No chain has a transaction or block with this id.' });
      }
      if (/^\d{1,8}$/.test(q)) return ok({ query: q, kind: 'block_height', results: COIN_IDS.map((c) => ({ chain: c, url: absUrl(`/${c}/block/${q}`, site) })), next: 'Call block with the chain you mean.' });
      const per = await Promise.all(COIN_IDS.map(async (c) => ({ chain: c, r: await get(c, `/search?q=${encodeURIComponent(q)}`) })));
      const results = per.flatMap(({ chain, r }) => (r.data?.data ?? []).slice(0, 25).map((l: any) => ({ chain, address: l.address, name: l.name, entity: l.entity, category: l.category, source: l.source, verified: l.verified, rank: l.rank, balance: l.balance })));
      return ok({ query: q, kind: 'labels', count: results.length, results, note: results.length ? 'Use entity for every address of one owner.' : 'No label matched.' });
    },
  );

  // ---- chain state ---------------------------------------------------------------------------------

  tool('network_stats', 'Network stats', 'Price, block height, circulating supply, hashrate, difficulty, 24h transactions and volume, mempool size, and how much the top 10/100/1,000/10,000 addresses hold.', { chain: chainArg }, async ({ chain }) => {
    const r = await get(chain, '/stats');
    if (r.err) return fail(r.err);
    const s = r.data;
    // Coin-denominated fields: Dogecoin's base-unit fields are strings (they exceed 2^53).
    const sup = s.supply_coins || 0;
    const dist = s.distribution ?? {};
    const share = (v?: number) => (sup && v ? Math.round((v / sup) * 10000) / 100 : null);
    return ok({
      chain,
      price_usd: s.price_usd ?? null,
      height: s.height ?? null,
      supply: sup || null,
      hashrate_hs: s.hashrate ?? null,
      difficulty: s.difficulty ?? null,
      tx_24h: s.tx_24h ?? null,
      tx_24h_estimated: !!s.tx_estimated,
      volume_24h: s.volume_24h_coins || null,
      volume_24h_estimated: !!s.estimated,
      mempool_txs: s.mempool_count ?? null,
      mempool_vsize: s.mempool_vsize ?? null,
      concentration_pct: s.distribution ? { top10: share(dist.top10_coins), top100: share(dist.top100_coins), top1000: share(dist.top1000_coins), top10000: share(dist.top10000_coins) } : null,
      as_of: s.updated_at ?? null,
      url: absUrl(`/${chain}`, site),
    });
  });

  tool(
    'rich_list',
    'Rich list',
    'Largest addresses by balance with owner labels, 24h and 7d balance change, tx count and last activity. Ranks 1 to 10,000.',
    { chain: chainArg, offset: z.number().int().min(0).max(9999).default(0).describe('0 = start at rank 1'), limit: z.number().int().min(1).max(200).default(25) },
    async ({ chain, offset, limit }) => {
      const r = await get(chain, `/rich-list?offset=${offset}&limit=${limit}`);
      if (r.err) return fail(r.err);
      return ok({
        chain,
        updated_at: r.data.updated_at,
        source: r.data.source,
        rows: r.data.data.map((x: any) => ({ rank: x.rank, address: x.address, balance: x.balance, change_24h: x.change_24h, change_7d: x.change_7d, tx_count: x.tx_count, last_active: x.last_active, labels: x.labels.map((l: any) => ({ name: l.name, category: l.category, entity: l.entity, source: l.source, verified: l.verified })) })),
        url: absUrl(`/${chain}/rich-list`, site),
      });
    },
  );

  tool(
    'address',
    'Address',
    'Live balance, total received and sent, tx count, rich-list rank and owner labels for one address. The chain is detected from the address format when omitted. Litecoin addresses also return MWEB peg flows.',
    { address: z.string().min(20).max(120), chain: chainArg.optional() },
    async ({ address, chain }) => {
      const c = chain ?? detectChain(address);
      if (!c) return fail('That does not look like an address on any supported chain.');
      const a = COINS[c].normalize(address);
      if (COINS[c].isPrivate(a)) return ok({ chain: c, address: a, private: true, note: 'MWEB addresses have no public balance or history.' });
      const [r, f] = await Promise.all([get(c, `/address/${encodeURIComponent(a)}`), c === 'ltc' ? get(c, `/mweb/flows/${encodeURIComponent(a)}?limit=10`) : Promise.resolve(null)]);
      if (r.err) return fail(r.err);
      const d = r.data;
      return ok({
        chain: c,
        address: d.address,
        balance: d.balance,
        unconfirmed: d.unconfirmed,
        received: d.received,
        sent: d.sent,
        tx_count: d.tx_count,
        rich_list_rank: d.rank,
        labels: d.labels.map((l: any) => ({ name: l.name, category: l.category, entity: l.entity, source: l.source, verified: l.verified, score: l.score, url: l.url, note: l.note })),
        mweb_flows: f?.data ? { pegged_in: f.data.pegged_in, pegged_out_to: f.data.pegged_out_to, recent: f.data.data.slice(0, 10) } : undefined,
        url: absUrl(`/${c}/address/${d.address}`, site),
        as_of: now(),
      });
    },
  );

  tool('transaction', 'Transaction', 'One transaction: fee and fee rate, confirmation, inputs and outputs with addresses, amounts and owner labels (largest and labelled first, capped at 25 each side).', { chain: chainArg, txid: z.string().regex(HEX64, '64 hex characters') }, async ({ chain, txid }) => {
    const r = await get(chain, `/tx/${txid.toLowerCase()}`);
    if (r.err) return fail(r.err);
    return ok({ chain, ...compactTx(r.data, site, chain) });
  });

  tool('block', 'Block', 'One block by height or hash: time, tx count, size, difficulty, and for Litecoin the mining pool, reward, fees and median fee rate.', { chain: chainArg, id: z.string().min(1).max(64).describe('Height or block hash') }, async ({ chain, id }) => {
    const r = await get(chain, `/block/${encodeURIComponent(id)}`);
    if (r.err) return fail(r.err);
    const b = r.data;
    const x = b.extras ?? {};
    return ok({
      chain,
      height: b.height,
      hash: b.id,
      time: b.timestamp,
      tx_count: b.tx_count,
      size: b.size,
      weight: b.weight,
      difficulty: b.difficulty,
      pool: x.pool?.name ?? null,
      reward: x.reward != null ? x.reward / COIN : null,
      total_fees: x.totalFees != null ? x.totalFees / COIN : null,
      median_fee_rate: x.medianFee ?? null,
      url: absUrl(`/${chain}/block/${b.height}`, site),
    });
  });

  tool('recent_blocks', 'Recent blocks', 'The latest blocks (or blocks below a given height) with time, tx count, size and, for Litecoin, pool and fees.', { chain: chainArg, below_height: z.number().int().min(0).optional() }, async ({ chain, below_height }) => {
    const r = await get(chain, below_height === undefined ? '/blocks' : `/blocks?from=${below_height}`);
    if (r.err) return fail(r.err);
    return ok({ chain, blocks: r.data.data.map((b: any) => ({ height: b.height, hash: b.id, time: b.timestamp, tx_count: b.tx_count, size: b.size, pool: b.extras?.pool?.name ?? null, total_fees: b.extras?.totalFees != null ? b.extras.totalFees / COIN : null })) });
  });

  // ---- labels --------------------------------------------------------------------------------------

  tool(
    'entity',
    'Entity',
    'Every labelled address of one owner (for example an exchange) on a chain, with each address rich-list rank and balance and their total. Entity slugs come from search or labels (e.g. "binance").',
    { chain: chainArg, entity: z.string().min(1).max(60).describe('Entity slug, e.g. binance') },
    async ({ chain, entity }) => {
      const r = await get(chain, `/entity/${encodeURIComponent(entity.toLowerCase())}`);
      if (r.err) return fail(r.err);
      const d = r.data;
      if (!d.data.length) return fail(`No addresses labelled with entity "${entity}" on ${COINS[chain].name}. Use search to find the slug.`);
      return ok({ chain, entity: d.entity, addresses: d.data.length, rich_list_addresses: d.rich_list_addresses, rich_list_balance: d.rich_list_balance, data: d.data.slice(0, 200).map((l: any) => ({ address: l.address, name: l.name, category: l.category, source: l.source, verified: l.verified, rank: l.rank, balance: l.balance })), url: absUrl(`/${chain}/entity/${d.entity}`, site) });
    },
  );

  // ---- Litecoin network ----------------------------------------------------------------------------

  tool('fees', 'Fees and mempool', 'Current fee rates for Litecoin or Dogecoin and what a typical payment costs. Litecoin: recommended rates (fastest, 30 min, 1 hour, economy), projected next blocks and mempool size. Dogecoin: rates recent blocks actually paid (10th, 25th, 50th and 75th percentile medians), a typical 226-byte payment in DOGE and USD, and the mempool.', { chain: chainArg.default('ltc') }, async ({ chain }) => {
    const r = await get(chain, '/fees');
    if (r.err) return fail(r.err);
    const d = r.data;
    if (chain === 'doge')
      return ok({ chain, unit: d.unit, method: d.method, recommended: { high: d.recommended.fastestFee, standard: d.recommended.halfHourFee, economy: d.recommended.hourFee, low: d.recommended.economyFee }, typical_tx: d.typical_tx, mempool: d.mempool, recent_blocks: (d.blocks ?? []).slice(0, 6), url: absUrl(`/doge/fees`, site), as_of: now() });
    return ok({ chain, unit: d.unit, recommended: d.recommended, mempool: d.mempool, projected_blocks: (d.projected_blocks ?? []).slice(0, 4).map((b: any) => ({ txs: b.nTx, vsize: b.blockVSize, median_fee: b.medianFee, fee_range: b.feeRange && [b.feeRange[0], b.feeRange[b.feeRange.length - 1]] })), url: absUrl(`/ltc/fees`, site), as_of: now() });
  });

  tool(
    'whale_alerts',
    'Whale alerts',
    'Recent large transfers on Litecoin (1,000+ LTC) or Dogecoin (10,000,000+ DOGE), newest first, with both sides resolved to labelled entities and a type: inflow (to an exchange), outflow (from an exchange), internal (between exchanges), whale (between large holders) or unknown. Filter by type, minimum amount or entity slug.',
    {
      chain: chainArg,
      type: z.enum(['inflow', 'outflow', 'internal', 'whale', 'unknown']).optional().describe('Transfer type filter'),
      min: z.number().positive().optional().describe('Minimum amount in whole coins (above the chain threshold)'),
      entity: z.string().min(1).max(60).optional().describe('Entity slug, e.g. binance'),
      limit: z.number().int().min(1).max(100).default(20),
    },
    async ({ chain, type, min, entity, limit }) => {
      const q = new URLSearchParams({ limit: String(limit) });
      if (type) q.set('type', type);
      if (min) q.set('min', String(min));
      if (entity) q.set('entity', entity.toLowerCase());
      const r = await get(chain, `/whales?${q}`);
      if (r.err) return fail(r.err);
      const d = r.data;
      return ok({
        chain,
        threshold: d.threshold,
        coverage: d.coverage,
        transfers: d.data.map((x: any) => ({ txid: x.txid, time: x.time, height: x.height, type: x.type, amount: x.amount, usd: x.usd, from: x.from, to: x.to, title: x.title })),
        note: d.data.length ? undefined : 'No transfers match these filters in the stored window (90 days).',
        url: absUrl(`/${chain}/whales`, site),
        as_of: now(),
      });
    },
  );

  tool(
    'mining',
    'Mining',
    'Hashrate, difficulty, next difficulty adjustment estimate, recent reward stats, and mining pool shares over a range. Litecoin only for now.',
    { range: z.enum(['24h', '3d', '1w', '1m', '3m', '6m', '1y', '2y', '3y', 'all']).default('1w') },
    async ({ range }) => {
      const r = await get('ltc', `/mining?range=${range}`);
      if (r.err) return fail(r.err);
      return ok({ chain: 'ltc', ...r.data, url: absUrl(`/ltc/mining`, site), as_of: now() });
    },
  );

  tool('mweb', 'MWEB summary', 'Litecoin MWEB: coins held in MWEB and the last 24h of peg-ins, peg-outs, kernels and fees.', {}, async () => {
    const r = await get('ltc', '/mweb');
    if (r.err) return fail(r.err);
    return ok({ chain: 'ltc', ...r.data, url: absUrl(`/ltc/mweb`, site), as_of: now() });
  });

  return server;
}

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
  'access-control-allow-headers': 'content-type, accept, authorization, mcp-session-id, mcp-protocol-version, last-event-id',
  'access-control-expose-headers': 'mcp-session-id, mcp-protocol-version',
};

const rpcError = (status: number, message: string, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message }, id: null }), { status, headers: { ...CORS, ...extra, 'content-type': 'application/json' } });

export interface ToolInfo {
  name: string;
  title?: string;
  description?: string;
  inputSchema: { properties?: Record<string, Record<string, unknown>>; required?: string[] };
}

/** The server's own tools/list answer, for the docs page. */
export async function toolList(ctx: McpContext): Promise<ToolInfo[]> {
  const server = buildServer(ctx);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'scrypt-docs', version: MCP_VERSION });
  await Promise.all([server.connect(a), client.connect(b)]);
  const { tools } = await client.listTools();
  await client.close();
  return tools as ToolInfo[];
}

/** One HTTP request to /mcp. Stateless: GET (server-initiated stream) and DELETE are 405. */
export async function handleMcp(req: Request, ctx: McpContext, allow: () => Promise<boolean>): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'POST') return rpcError(405, 'Method not allowed. This MCP server is stateless: POST JSON-RPC to this URL.', { allow: 'POST, OPTIONS' });
  if (!(await allow())) return rpcError(429, 'Rate limited: too many requests from this client. Retry in a minute.', { 'retry-after': '60' });
  const body = (await req.clone().json().catch(() => null)) as unknown;
  const server = buildServer(ctx);
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  const res = await transport.handleRequest(req, body != null ? { parsedBody: body } : undefined);
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(CORS)) headers.set(k, v);
  return new Response(res.body, { status: res.status, headers });
}
