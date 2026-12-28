// Polite upstream access for the crawlers: a per-host pacer (requests per second + concurrency), a
// per-run request budget (Workers cap subrequests per invocation), a wall-clock deadline, timeouts and
// backoff on 429 / 5xx. No edge cache here: crawl responses are read once.
import { tfetch } from '../lib/health';

export class OutOfBudget extends Error {
  constructor() {
    super('request budget or time used up');
  }
}
export class RateLimited extends Error {
  constructor(public retryAfter: number) {
    super(`upstream asked us to back off for ${retryAfter}s`);
  }
}
export class UpstreamError extends Error {}
export class UpstreamNotFound extends Error {}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Spaces request starts at least 1000/rps ms apart and caps how many are in flight. */
export class Pacer {
  private next = 0;
  private active = 0;
  private waiters: (() => void)[] = [];
  constructor(private rps: number, private concurrency: number) {}

  async run<T>(fn: () => Promise<T>): Promise<T> {
    while (this.active >= this.concurrency) await new Promise<void>((r) => this.waiters.push(r));
    this.active++;
    try {
      const now = Date.now();
      const at = Math.max(now, this.next);
      this.next = at + 1000 / this.rps;
      if (at > now) await sleep(at - now);
      return await fn();
    } finally {
      this.active--;
      this.waiters.shift()?.();
    }
  }
}

/** Pacers by host. Share one between jobs that run side by side so a host sees their combined rate. */
export class Hosts {
  private pacers = new Map<string, Pacer>();
  constructor(private rates: Record<string, [number, number]> = {}) {}
  pacer(host: string): Pacer {
    let p = this.pacers.get(host);
    if (!p) {
      const [rps, conc] = this.rates[host] ?? [2, 2];
      p = new Pacer(rps, conc);
      this.pacers.set(host, p);
    }
    return p;
  }
}

/** One job's limits: a request budget and a deadline, over a shared set of host pacers. */
export class Run {
  used = 0;
  constructor(
    public budget: number,
    public deadline: number, // epoch ms
    private hosts: Hosts,
  ) {}

  left(): number {
    return Date.now() >= this.deadline ? 0 : this.budget - this.used;
  }

  /** GET a URL (text), with up to 3 attempts. Throws OutOfBudget, RateLimited, UpstreamNotFound or UpstreamError. */
  async get(url: string, timeout = 15_000): Promise<string> {
    return (await this.ok(url, timeout)).text();
  }

  /** GET a URL as bytes, same rules as get(). */
  async bytes(url: string, timeout = 15_000): Promise<Uint8Array> {
    return new Uint8Array(await (await this.ok(url, timeout)).arrayBuffer());
  }

  private async ok(url: string, timeout: number): Promise<Response> {
    const host = new URL(url).host;
    let lastErr = '';
    for (let attempt = 0; attempt < 3; attempt++) {
      if (this.left() <= 0) throw new OutOfBudget();
      this.used++;
      const res = await this.hosts.pacer(host)
        .run(() => tfetch(url, { headers: { accept: 'application/json, text/plain', 'user-agent': 'scryptscan/1.0 (+https://scryptscan.com)' }, signal: AbortSignal.timeout(timeout) }))
        .catch((e: unknown) => {
          lastErr = String(e);
          return null;
        });
      if (res) {
        if (res.ok) return res;
        await res.body?.cancel().catch(() => {});
        if (res.status === 404 || res.status === 400) throw new UpstreamNotFound(`${res.status} ${url}`);
        lastErr = `HTTP ${res.status}`;
        if (res.status === 429) {
          const ra = Number(res.headers.get('retry-after'));
          const wait = Number.isFinite(ra) && ra > 0 ? ra : 60;
          // A short ask we can honour inside this run; a long one ends the run for this host.
          if (wait > 10 || attempt === 2) throw new RateLimited(Math.min(wait, 3600));
          await sleep(wait * 1000);
          continue;
        }
        if (res.status < 500) throw new UpstreamError(`${lastErr} ${url}`);
      }
      await sleep(1000 * 2 ** attempt + Math.random() * 500);
    }
    throw new UpstreamError(`${lastErr} ${url}`);
  }

  async json<T>(url: string, timeout?: number): Promise<T> {
    const t = await this.get(url, timeout);
    try {
      return JSON.parse(t) as T;
    } catch {
      throw new UpstreamError(`bad JSON from ${url}: ${t.slice(0, 120)}`);
    }
  }
}

/** Limited-concurrency map that keeps results in input order. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (x: T, i: number) => Promise<R>): Promise<PromiseSettledResult<R>[]> {
  const out: PromiseSettledResult<R>[] = new Array(items.length);
  let i = 0;
  const worker = async () => {
    while (i < items.length) {
      const k = i++;
      try {
        out[k] = { status: 'fulfilled', value: await fn(items[k], k) };
      } catch (reason) {
        out[k] = { status: 'rejected', reason };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}
