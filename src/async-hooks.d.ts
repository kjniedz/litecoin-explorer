// Minimal typing for node:async_hooks (provided by the Workers runtime under nodejs_compat).
// Avoids pulling @types/node, whose globals clash with @cloudflare/workers-types.
declare module 'node:async_hooks' {
  export class AsyncLocalStorage<T> {
    getStore(): T | undefined;
    run<R>(store: T, fn: () => R): R;
  }
}
