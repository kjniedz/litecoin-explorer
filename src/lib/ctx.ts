// Per-request coin context. One Worker serves every coin under /{coin}/..., so the active
// coin and its D1 database live in AsyncLocalStorage instead of module globals.
import { AsyncLocalStorage } from 'node:async_hooks';

export interface CoinCtx {
  coin: string; // coin id (ltc | doge | ...)
  db: D1Database;
}

export const coinStore = new AsyncLocalStorage<CoinCtx>();

export function runAs<T>(c: CoinCtx, fn: () => T): T {
  return coinStore.run(c, fn);
}
