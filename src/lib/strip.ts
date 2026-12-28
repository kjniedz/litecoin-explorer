// The hub's block strip: every block on Litecoin and three merge-mined chains in the last 30 minutes, on
// one time axis, so the page shows the family mining side by side. Litecoin from litecoinspace.org (with
// the pool that found each block), Dogecoin, Bellscoin and Pepecoin from the Nintondo esplora APIs.
import { cachedFetch, type Ctx } from './chain';

export const STRIP_SECONDS = 30 * 60;

export interface StripBlock {
  h: number;
  t: number;
  pool?: string;
}
export interface StripLane {
  id: 'ltc' | 'doge' | 'bells' | 'pep';
  name: string;
  ticker: string;
  height: number | null;
  blocks: StripBlock[];
}
export interface Strip {
  to: number;
  lanes: StripLane[];
}

const ESPLORA: Record<'doge' | 'bells' | 'pep', string> = {
  doge: 'https://doge-mainnet-api.nintondo.io',
  bells: 'https://bells-mainnet-api.nintondo.io',
  pep: 'https://pepe-mainnet-api.nintondo.io',
};

const get = async <T>(url: string, ttl: number, ctx?: Ctx): Promise<T> => JSON.parse(await cachedFetch(url, { ttl, ctx, timeout: 4000 })) as T;

async function ltcLane(ctx?: Ctx): Promise<StripLane> {
  const list = await get<{ height: number; timestamp: number; extras?: { pool?: { name?: string } } }[]>('https://litecoinspace.org/api/v1/blocks', 30, ctx);
  return { id: 'ltc', name: 'Litecoin', ticker: 'LTC', height: list[0]?.height ?? null, blocks: list.map((b) => ({ h: b.height, t: b.timestamp, pool: b.extras?.pool?.name })) };
}

async function esploraLane(id: 'doge' | 'bells' | 'pep', name: string, ticker: string, since: number, ctx?: Ctx): Promise<StripLane> {
  const base = ESPLORA[id];
  const first = await get<{ height: number; timestamp: number }[]>(`${base}/blocks`, 30, ctx);
  const blocks = [...first];
  // Older pages never change, so they cache for longer. Stop once the window is covered.
  for (let i = 0; i < 4 && blocks.length && blocks[blocks.length - 1].timestamp > since; i++) {
    const next = blocks[blocks.length - 1].height - 1;
    const page = await get<{ height: number; timestamp: number }[]>(`${base}/blocks/${next}`, 900, ctx).catch(() => []);
    if (!page.length) break;
    blocks.push(...page);
  }
  return { id, name, ticker, height: first[0]?.height ?? null, blocks: blocks.map((b) => ({ h: b.height, t: b.timestamp })) };
}

export async function blockStrip(ctx?: Ctx): Promise<Strip> {
  const to = Math.floor(Date.now() / 1000);
  const since = to - STRIP_SECONDS;
  const empty = (id: StripLane['id'], name: string, ticker: string): StripLane => ({ id, name, ticker, height: null, blocks: [] });
  const lanes = await Promise.all([
    ltcLane(ctx).catch(() => empty('ltc', 'Litecoin', 'LTC')),
    esploraLane('doge', 'Dogecoin', 'DOGE', since, ctx).catch(() => empty('doge', 'Dogecoin', 'DOGE')),
    esploraLane('bells', 'Bellscoin', 'BELLS', since, ctx).catch(() => empty('bells', 'Bellscoin', 'BELLS')),
    esploraLane('pep', 'Pepecoin', 'PEP', since, ctx).catch(() => empty('pep', 'Pepecoin', 'PEP')),
  ]);
  for (const l of lanes) l.blocks = l.blocks.filter((b) => b.t >= since - 60 && b.t <= to + 7200);
  return { to, lanes };
}
