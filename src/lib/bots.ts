// Whale alert bots: post large confirmed moves from the whales job to a Telegram channel and to X.
// Each bot is off until its secrets are set (docs/bots.md):
//   Telegram  TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID
//   X         X_API_KEY, X_API_SECRET, X_ACCESS_TOKEN, X_ACCESS_SECRET (OAuth 1.0a user context)
// Only moves worth at least ALERT_MIN_USD (default $1,000,000) from the last two hours are posted, so
// switching a bot on never floods the channel with old moves. bot_posts dedupes per channel and txid,
// and the per-run, hourly and daily caps below keep both channels inside the platforms' limits.
import type { Env } from './types';
import { C } from './coin';
import type { WhaleRow } from './whales';
import { whaleTitle } from '../views/whales';
import { origin, SITES, type SiteId } from './sites';

type Channel = 'telegram' | 'x';

/** Posts allowed per cron run, per rolling hour and per rolling day. X's free tier allows about 17 a day. */
const CAPS: Record<Channel, { run: number; hour: number; day: number }> = {
  telegram: { run: 5, hour: 20, day: 150 },
  x: { run: 1, hour: 3, day: 12 },
};
const WINDOW = 2 * 3600;

const now = () => Math.floor(Date.now() / 1000);

export function botChannels(env: Env): Channel[] {
  const out: Channel[] = [];
  if (env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) out.push('telegram');
  if (env.X_API_KEY && env.X_API_SECRET && env.X_ACCESS_TOKEN && env.X_ACCESS_SECRET) out.push('x');
  return out;
}

function message(r: WhaleRow, ch: Channel): string {
  const site = SITES[C.id as SiteId];
  const link = `${origin(site.id)}/tx/${r.txid}`;
  const title = whaleTitle(r, 0);
  const tag = ch === 'x' ? ` #${site.chain} #${site.ticker}` : '';
  return `${site.chain} whale alert: ${title}.${tag}\n${link}`;
}

async function sendTelegram(env: Env, text: string): Promise<'ok' | 'refused' | 'retry'> {
  const r = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text, link_preview_options: { is_disabled: true } }),
    signal: AbortSignal.timeout(8000),
  }).catch(() => null);
  if (!r) return 'retry';
  if (r.ok) return 'ok';
  console.error('telegram', r.status, (await r.text().catch(() => '')).slice(0, 200));
  // 400 means this message was refused (a duplicate, say); auth errors, 429 and outages are retried next run.
  return r.status === 400 ? 'refused' : 'retry';
}

// ---------- X (OAuth 1.0a, HMAC-SHA1) ----------

const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());

async function hmacSha1(key: string, data: string): Promise<string> {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(key), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(data)));
  return btoa(String.fromCharCode(...sig));
}

/** Authorization header for a JSON request (a JSON body is not part of the OAuth 1.0a signature). */
export async function oauthHeader(method: string, url: string, creds: { key: string; secret: string; token: string; tokenSecret: string }, nonce?: string, ts?: number): Promise<string> {
  const p: Record<string, string> = {
    oauth_consumer_key: creds.key,
    oauth_nonce: nonce ?? [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join(''),
    oauth_signature_method: 'HMAC-SHA1',
    oauth_timestamp: String(ts ?? now()),
    oauth_token: creds.token,
    oauth_version: '1.0',
  };
  const u = new URL(url);
  const all: [string, string][] = [...Object.entries(p), ...[...u.searchParams.entries()]];
  const norm = all
    .map(([k, v]) => [enc(k), enc(v)])
    .sort(([a, x], [b, y]) => (a === b ? (x < y ? -1 : 1) : a < b ? -1 : 1))
    .map(([k, v]) => `${k}=${v}`)
    .join('&');
  const base = `${method.toUpperCase()}&${enc(u.origin + u.pathname)}&${enc(norm)}`;
  p.oauth_signature = await hmacSha1(`${enc(creds.secret)}&${enc(creds.tokenSecret)}`, base);
  return 'OAuth ' + Object.entries(p).map(([k, v]) => `${enc(k)}="${enc(v)}"`).join(', ');
}

async function sendX(env: Env, text: string): Promise<'ok' | 'refused' | 'retry'> {
  const url = 'https://api.x.com/2/tweets';
  const auth = await oauthHeader('POST', url, { key: env.X_API_KEY!, secret: env.X_API_SECRET!, token: env.X_ACCESS_TOKEN!, tokenSecret: env.X_ACCESS_SECRET! });
  const r = await fetch(url, { method: 'POST', headers: { authorization: auth, 'content-type': 'application/json' }, body: JSON.stringify({ text }), signal: AbortSignal.timeout(8000) }).catch(() => null);
  if (!r) return 'retry';
  if (r.ok) return 'ok';
  console.error('x', r.status, (await r.text().catch(() => '')).slice(0, 200));
  // 400 means this message was refused (a duplicate, say); auth errors, 429 and outages are retried next run.
  return r.status === 400 ? 'refused' : 'retry';
}

// ---------- entry point ----------

/** Called after each whale scan for the active coin. Does nothing (and touches no table) without secrets. */
export async function postWhaleAlerts(env: Env): Promise<Partial<Record<Channel, number>> | null> {
  const channels = botChannels(env);
  if (!channels.length) return null;
  const db = env.DB;
  const t = now();
  const minUsd = Number(env.ALERT_MIN_USD) > 0 ? Number(env.ALERT_MIN_USD) : 1_000_000;
  const { results: rows } = await db
    .prepare('SELECT * FROM whale_tx WHERE time >= ? AND usd >= ? ORDER BY time ASC LIMIT 25')
    .bind(t - WINDOW, minUsd)
    .all<WhaleRow>();
  const out: Partial<Record<Channel, number>> = {};
  if (!rows.length) return out;
  for (const ch of channels) {
    out[ch] = 0;
    const counts = await db
      .prepare('SELECT COALESCE(SUM(posted_at >= ?), 0) AS hour, COUNT(*) AS day FROM bot_posts WHERE channel = ? AND posted_at >= ? AND ok = 1')
      .bind(t - 3600, ch, t - 86400)
      .first<{ hour: number; day: number }>();
    let budget = Math.min(CAPS[ch].run, CAPS[ch].hour - (counts?.hour ?? 0), CAPS[ch].day - (counts?.day ?? 0));
    if (budget <= 0) continue;
    const { results: done } = await db
      .prepare(`SELECT txid FROM bot_posts WHERE channel = ? AND txid IN (${rows.map(() => '?').join(',')})`)
      .bind(ch, ...rows.map((r) => r.txid))
      .all<{ txid: string }>();
    const seen = new Set(done.map((d) => d.txid));
    // Biggest first when the budget cannot cover every new move.
    const todo = rows.filter((r) => !seen.has(r.txid)).sort((a, b) => (b.usd ?? 0) - (a.usd ?? 0));
    for (const r of todo) {
      if (budget <= 0) break;
      const res = ch === 'telegram' ? await sendTelegram(env, message(r, ch)) : await sendX(env, message(r, ch));
      if (res === 'retry') break; // rate limited or down: try again next run
      await db.prepare('INSERT OR IGNORE INTO bot_posts (channel, txid, posted_at, ok) VALUES (?, ?, ?, ?)').bind(ch, r.txid, now(), res === 'ok' ? 1 : 0).run();
      if (res === 'ok') {
        out[ch]!++;
        budget--;
      }
    }
  }
  // Keep the dedupe table small: anything older than the scan window can never be posted again.
  await db.prepare('DELETE FROM bot_posts WHERE posted_at < ?').bind(t - 7 * 86400).run().catch(() => {});
  return out;
}
