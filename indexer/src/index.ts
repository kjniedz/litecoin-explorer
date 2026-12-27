#!/usr/bin/env node
/**
 * CLI entry.
 *   index.ts migrate <coin|all>
 *   index.ts sync <coin> [--once]
 *   index.ts api
 *   index.ts verify <coin> <address>      | verify <coin> --top N
 *   index.ts verify-supply <coin>
 *   index.ts snapshot <coin> [YYYY-MM-DD]
 *   index.ts status <coin>
 *   index.ts rollback <coin> <height>      (undo blocks above height while undo data exists)
 */
import { loadConfig, getCoin } from './config.ts';
import { createPool, migrate, getTip } from './db.ts';
import { Syncer, undoTip, DeepReorgError } from './sync.ts';
import { createApi } from './api.ts';
import { verifyAddress, verifyTop, verifySupply } from './verify.ts';
import { takeSnapshot, utcDay } from './analytics.ts';
import { log } from './log.ts';

const print = (v: unknown) => console.log(JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? x.toString() : x), 2));

async function main(argv: string[]): Promise<number> {
  const [cmd, ...args] = argv;
  if (!cmd || cmd === 'help' || cmd === '--help') {
    console.log('usage: index.ts <migrate|sync|api|verify|verify-supply|snapshot|status|rollback> ...');
    return cmd ? 0 : 1;
  }
  const cfg = loadConfig();
  const pool = createPool(cfg.databaseUrl, cmd === 'api' ? 20 : 6);
  try {
    switch (cmd) {
      case 'migrate': {
        const coins = args[0] === 'all' || !args[0] ? cfg.coins.filter((c) => c.enabled) : [getCoin(cfg, args[0])];
        for (const c of coins) {
          await migrate(pool, c);
          log('info', 'migrated', { coin: c.id });
        }
        return 0;
      }
      case 'sync': {
        const coin = getCoin(cfg, args[0]);
        await migrate(pool, coin);
        const ac = new AbortController();
        for (const sig of ['SIGINT', 'SIGTERM'] as const)
          process.once(sig, () => {
            log('info', 'stopping after current batch', { coin: coin.id, signal: sig });
            ac.abort();
          });
        try {
          await new Syncer(pool, coin).run({ once: args.includes('--once'), signal: ac.signal });
        } catch (e) {
          if (e instanceof DeepReorgError) {
            log('error', e.message, { coin: coin.id });
            return 2;
          }
          throw e;
        }
        return 0;
      }
      case 'api': {
        if (!cfg.token && process.env.INDEXER_ALLOW_NO_TOKEN !== '1') throw new Error('INDEXER_TOKEN is required');
        for (const c of cfg.coins.filter((x) => x.enabled)) await migrate(pool, c);
        const server = createApi(pool, cfg);
        await new Promise<void>((r) => server.listen(cfg.port, cfg.host, r));
        log('info', 'api listening', { host: cfg.host, port: cfg.port });
        await new Promise<void>((r) => {
          process.once('SIGTERM', r);
          process.once('SIGINT', r);
        });
        await new Promise((r) => server.close(r));
        return 0;
      }
      case 'verify': {
        const coin = getCoin(cfg, args[0]);
        if (args[1] === '--top') {
          const res = await verifyTop(pool, coin, Number(args[2] ?? 20));
          print({ checked: res.length, mismatches: res.filter((r) => !r.ok) });
          return res.every((r) => r.ok) ? 0 : 1;
        }
        const res = await verifyAddress(pool, coin, args[1]);
        print(res);
        return res.ok ? 0 : 1;
      }
      case 'verify-supply': {
        const res = await verifySupply(pool, getCoin(cfg, args[0]));
        print(res);
        const ok = (res.internal as { ok: boolean }).ok && (res.external as { ok: boolean | null }).ok !== false;
        return ok ? 0 : 1;
      }
      case 'snapshot': {
        const coin = getCoin(cfg, args[0]);
        await takeSnapshot(pool, coin, args[1] ?? utcDay(new Date()));
        return 0;
      }
      case 'status': {
        const coin = getCoin(cfg, args[0]);
        print({ coin: coin.id, tip: await getTip(pool, coin) });
        return 0;
      }
      case 'rollback': {
        const coin = getCoin(cfg, args[0]);
        const target = Number(args[1]);
        let tip = await getTip(pool, coin);
        while (tip && tip.height > target) tip = await undoTip(pool, coin);
        print({ coin: coin.id, tip });
        return 0;
      }
      default:
        console.error(`unknown command ${cmd}`);
        return 1;
    }
  } finally {
    await pool.end();
  }
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (e) => {
    log('error', 'fatal', { err: String(e), stack: (e as Error).stack });
    process.exit(1);
  },
);
