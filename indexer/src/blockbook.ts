/**
 * Minimal Blockbook API v2 client. Field names follow trezor/blockbook openapi.yaml
 * (components.schemas Block, Tx, Vin, Vout, Address and examples Status, BlockHash).
 */
import { log } from './log.ts';

export interface BBVin {
  txid?: string;
  vout?: number;
  sequence?: number;
  n: number;
  addresses?: string[] | null;
  isAddress: boolean;
  value?: string;
  hex?: string;
  coinbase?: string;
}

export interface BBVout {
  value?: string;
  n: number;
  hex?: string;
  addresses?: string[] | null;
  isAddress: boolean;
  spent?: boolean;
  type?: string;
}

export interface BBTx {
  txid: string;
  vin: BBVin[];
  vout: BBVout[];
  blockHash?: string;
  blockHeight: number;
  blockTime?: number;
  value?: string;
  valueIn?: string;
  fees?: string;
}

export interface BBBlock {
  page: number;
  totalPages: number;
  itemsOnPage: number;
  hash: string;
  previousBlockHash?: string;
  nextBlockHash?: string;
  height: number;
  time: number;
  txCount: number;
  txs: BBTx[];
}

export interface BBStatus {
  blockbook: { coin?: string; bestHeight: number; inSync?: boolean; decimals?: number };
  backend: { chain?: string; blocks: number; bestBlockHash?: string };
}

export interface BBAddress {
  address: string;
  balance: string;
  totalReceived: string;
  totalSent: string;
  txs: number;
}

export class BlockbookError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class Blockbook {
  base: string;
  retries: number;
  timeoutMs: number;
  constructor(base: string, opts: { retries?: number; timeoutMs?: number } = {}) {
    this.base = base.replace(/\/+$/, '');
    this.retries = opts.retries ?? 6;
    this.timeoutMs = opts.timeoutMs ?? 60_000;
  }

  async get<T>(path: string): Promise<T> {
    let lastErr: unknown;
    for (let attempt = 0; attempt <= this.retries; attempt++) {
      try {
        const res = await fetch(this.base + path, {
          headers: { accept: 'application/json' },
          signal: AbortSignal.timeout(this.timeoutMs),
        });
        const text = await res.text();
        if (!res.ok) {
          // 4xx other than 429 are not retried (bad height, unknown address).
          const err = new BlockbookError(`blockbook ${res.status} ${path}: ${text.slice(0, 200)}`, res.status);
          if (res.status >= 400 && res.status < 500 && res.status !== 429) throw err;
          lastErr = err;
        } else {
          return JSON.parse(text) as T;
        }
      } catch (e) {
        if (e instanceof BlockbookError && e.status < 500 && e.status !== 429) throw e;
        lastErr = e;
      }
      const wait = Math.min(30_000, 250 * 2 ** attempt);
      log('warn', 'blockbook request failed, retrying', { path, attempt, wait, err: String(lastErr) });
      await sleep(wait);
    }
    throw lastErr;
  }

  status(): Promise<BBStatus> {
    return this.get<BBStatus>('/api');
  }

  async blockHash(height: number): Promise<string> {
    const r = await this.get<{ blockHash: string }>(`/api/v2/block-index/${height}`);
    return r.blockHash;
  }

  address(addr: string): Promise<BBAddress> {
    return this.get<BBAddress>(`/api/v2/address/${encodeURIComponent(addr)}?details=basic`);
  }

  tx(txid: string): Promise<BBTx> {
    return this.get<BBTx>(`/api/v2/tx/${txid}`);
  }

  /**
   * Fetch all pages of a block by height and merge txs. All pages must report the same hash,
   * otherwise the chain moved underneath us and the whole block is refetched.
   */
  async block(height: number, opts: { enrichScripts?: boolean } = {}): Promise<BBBlock> {
    for (let attempt = 0; attempt < 5; attempt++) {
      const first = await this.get<BBBlock>(`/api/v2/block/${height}?page=1&pageSize=1000`);
      const pages: BBBlock[] = [first];
      if (first.totalPages > 1) {
        const rest = await Promise.all(
          Array.from({ length: first.totalPages - 1 }, (_, i) =>
            this.get<BBBlock>(`/api/v2/block/${height}?page=${i + 2}&pageSize=1000`),
          ),
        );
        pages.push(...rest);
      }
      if (pages.some((p) => p.hash !== first.hash)) {
        log('warn', 'block pages disagree on hash (reorg during fetch), refetching', { height });
        continue;
      }
      const txs = pages.flatMap((p) => p.txs ?? []);
      if (txs.length !== first.txCount) {
        throw new Error(`block ${height}: got ${txs.length} txs, header says ${first.txCount}`);
      }
      for (const tx of txs) {
        if (!Array.isArray(tx.vin) || !Array.isArray(tx.vout)) {
          throw new Error(`block ${height}: tx ${tx.txid} has no vin/vout details (Blockbook returned txids only)`);
        }
      }
      const block: BBBlock = { ...first, page: 1, totalPages: 1, txs };
      if (opts.enrichScripts) await this.enrichScripts(block);
      return block;
    }
    throw new Error(`block ${height}: could not get a consistent set of pages`);
  }

  /**
   * Outputs with value but neither addresses nor script hex cannot be classified (MWEB HogAddr and
   * peg-in outputs look like this when Blockbook omits hex in block responses). Fetch the full tx,
   * which carries vout hex, for those transactions only. Roughly one extra request per LTC block
   * after MWEB activation.
   */
  async enrichScripts(block: BBBlock): Promise<void> {
    for (const tx of block.txs) {
      const missing = tx.vout.filter((o) => (!o.addresses || o.addresses.length === 0) && !o.hex && o.value && o.value !== '0');
      if (missing.length === 0) continue;
      const full = await this.tx(tx.txid);
      for (const o of missing) {
        const f = full.vout.find((x) => x.n === o.n);
        if (f?.hex) o.hex = f.hex;
      }
    }
  }
}
