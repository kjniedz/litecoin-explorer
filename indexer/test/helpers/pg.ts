/**
 * Throwaway Postgres cluster for tests: initdb into a fresh temp dir, listen only on a unix
 * socket in that dir plus a free port number (no TCP), drop everything on stop.
 * Never touches an existing local cluster.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { createServer } from 'node:net';

const BIN = process.env.PG_BIN ?? (existsSync('/opt/homebrew/bin/pg_ctl') ? '/opt/homebrew/bin' : '/usr/lib/postgresql/16/bin');

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const port = (s.address() as { port: number }).port;
      s.close(() => resolve(port));
    });
  });
}

export interface TestPg {
  url: string;
  stop(): void;
}

export async function startPg(): Promise<TestPg> {
  // Short path: unix socket paths are limited to ~103 bytes on macOS.
  const dir = mkdtempSync('/tmp/idxpg-');
  const data = `${dir}/data`;
  const port = await freePort();
  const run = (cmd: string, args: string[]) => execFileSync(`${BIN}/${cmd}`, args, { stdio: 'pipe' });
  run('initdb', ['-D', data, '-U', 'postgres', '--auth=trust', '-E', 'UTF8', '--no-locale', '--no-sync']);
  run('pg_ctl', ['-D', data, '-l', `${dir}/log`, '-w', '-o', `-p ${port} -k ${dir} -c listen_addresses='' -c fsync=off -c synchronous_commit=off -c full_page_writes=off`, 'start']);
  run('psql', ['-h', dir, '-p', String(port), '-U', 'postgres', '-d', 'postgres', '-qc', 'CREATE DATABASE scrypt']);
  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    try {
      run('pg_ctl', ['-D', data, '-m', 'immediate', '-w', 'stop']);
    } catch {
      /* already down */
    }
    rmSync(dir, { recursive: true, force: true });
  };
  process.once('exit', stop);
  return { url: `postgresql://postgres@localhost:${port}/scrypt?host=${encodeURIComponent(dir)}`, stop };
}
