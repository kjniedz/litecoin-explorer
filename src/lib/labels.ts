import type { Env, Label } from './types';
import { C } from './coin';
import { CATEGORIES } from './types';
import { slugify } from './format';
import { isAddress, normalizeAddress } from './address';

const now = () => Math.floor(Date.now() / 1000);
export const HIDE_SCORE = -3; // community labels at or below this score are hidden

const ORDER = `CASE status WHEN 'verified' THEN 0 ELSE 1 END,
  CASE category WHEN 'cluster' THEN 1 ELSE 0 END,
  CASE source WHEN 'admin' THEN 0 WHEN 'por' THEN 1 WHEN 'community' THEN 2 ELSE 3 END,
  score DESC, created_at ASC`;

export async function labelsFor(db: D1Database, addresses: string[]): Promise<Map<string, Label[]>> {
  const map = new Map<string, Label[]>();
  const uniq = [...new Set(addresses.filter(Boolean))];
  // D1 caps bound parameters at 100 per statement
  for (let i = 0; i < uniq.length; i += 90) {
    const chunk = uniq.slice(i, i + 90);
    const { results } = await db
      .prepare(
        `SELECT * FROM labels WHERE address IN (${chunk.map(() => '?').join(',')})
         AND status != 'hidden' AND score > ? ORDER BY ${ORDER}`,
      )
      .bind(...chunk, HIDE_SCORE)
      .all<Label>();
    for (const l of results) {
      const arr = map.get(l.address) ?? [];
      arr.push(l);
      map.set(l.address, arr);
    }
  }
  return map;
}

export async function allLabelsForAddress(db: D1Database, address: string): Promise<Label[]> {
  const { results } = await db.prepare(`SELECT * FROM labels WHERE address = ? AND status != 'hidden' ORDER BY ${ORDER}`).bind(address).all<Label>();
  return results;
}

export async function sha(s: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
}

/** Pseudonymous client id: hash of IP + UA + a daily-rotating salt is too weak for votes, so use IP + secret salt. */
export async function clientHash(req: Request, env: Env): Promise<string> {
  const ip = req.headers.get('cf-connecting-ip') ?? 'local';
  return sha(`${env.ADMIN_TOKEN ?? 'dev'}|${ip}`);
}

export async function rateLimit(db: D1Database, bucket: string, max: number, windowSec: number): Promise<boolean> {
  const t = now();
  const row = await db.prepare('SELECT n, reset_at FROM rate WHERE bucket = ?').bind(bucket).first<{ n: number; reset_at: number }>();
  if (!row || row.reset_at <= t) {
    await db
      .prepare('INSERT INTO rate (bucket, n, reset_at) VALUES (?, 1, ?) ON CONFLICT(bucket) DO UPDATE SET n = 1, reset_at = excluded.reset_at')
      .bind(bucket, t + windowSec)
      .run();
    return true;
  }
  if (row.n >= max) return false;
  await db.prepare('UPDATE rate SET n = n + 1 WHERE bucket = ?').bind(bucket).run();
  return true;
}

export interface SubmitInput {
  address: string;
  name: string;
  category: string;
  url?: string;
  note?: string;
  entity?: string;
  replaces?: number;
}

export function validate(input: SubmitInput): { ok: true; value: SubmitInput } | { ok: false; error: string } {
  const address = normalizeAddress(input.address ?? '');
  if (!isAddress(address)) return { ok: false, error: `That is not a valid ${C.name} address.` };
  const name = (input.name ?? '').replace(/\s+/g, ' ').trim();
  if (name.length < 2 || name.length > 60) return { ok: false, error: 'Label must be 2 to 60 characters.' };
  if (/https?:|www\.|<|>|\{|\}/i.test(name)) return { ok: false, error: 'Labels cannot contain links or markup. Put a source link in the URL field.' };
  const category = CATEGORIES[input.category] ? input.category : 'other';
  let url = (input.url ?? '').trim();
  if (url) {
    try {
      const u = new URL(url);
      if (u.protocol !== 'https:') return { ok: false, error: 'Source URL must start with https://' };
      url = u.toString().slice(0, 300);
    } catch {
      return { ok: false, error: 'Source URL is not a valid URL.' };
    }
  }
  const note = (input.note ?? '').replace(/[<>]/g, '').trim().slice(0, 280);
  const entity = slugify(input.entity?.trim() || name.replace(/\s*\(.*\)$/, '').replace(/\s+(cold|hot)\s*wallet.*$/i, ''));
  return { ok: true, value: { address, name, category, url: url || undefined, note: note || undefined, entity, replaces: input.replaces } };
}

export async function submitLabel(
  env: Env,
  input: SubmitInput,
  submitter: string,
  source: 'community' | 'admin' = 'community',
): Promise<{ ok: true; id: number; merged: boolean } | { ok: false; error: string }> {
  const v = validate(input);
  if (!v.ok) return v;
  const l = v.value;
  const t = now();
  const existing = await env.DB.prepare('SELECT id, status FROM labels WHERE address = ? AND name = ? COLLATE NOCASE')
    .bind(l.address, l.name)
    .first<{ id: number; status: string }>();
  if (existing) {
    // Same label submitted again counts as an upvote from this submitter.
    if (existing.status !== 'hidden') await vote(env.DB, existing.id, submitter, 1);
    return { ok: true, id: existing.id, merged: true };
  }
  const r = await env.DB.prepare(
    `INSERT INTO labels (address, name, category, url, note, source, status, score, entity, replaces, submitter_hash, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)`,
  )
    .bind(l.address, l.name, l.category, l.url ?? null, l.note ?? null, source, source === 'admin' ? 'verified' : 'active', l.entity ?? null, l.replaces ?? null, submitter, t, t)
    .run();
  const id = Number(r.meta.last_row_id);
  await env.DB.prepare('INSERT OR IGNORE INTO label_votes (label_id, voter_hash, value, created_at) VALUES (?, ?, 1, ?)').bind(id, submitter, t).run();
  return { ok: true, id, merged: false };
}

export async function vote(db: D1Database, labelId: number, voter: string, value: 1 | -1): Promise<number | null> {
  const t = now();
  const lbl = await db.prepare('SELECT id FROM labels WHERE id = ?').bind(labelId).first();
  if (!lbl) return null;
  const prev = await db.prepare('SELECT value FROM label_votes WHERE label_id = ? AND voter_hash = ?').bind(labelId, voter).first<{ value: number }>();
  if (prev?.value === value) {
    // clicking the same arrow again removes the vote
    await db.batch([
      db.prepare('DELETE FROM label_votes WHERE label_id = ? AND voter_hash = ?').bind(labelId, voter),
      db.prepare('UPDATE labels SET score = score - ?, updated_at = ? WHERE id = ?').bind(value, t, labelId),
    ]);
  } else {
    const delta = value - (prev?.value ?? 0);
    await db.batch([
      db
        .prepare(
          'INSERT INTO label_votes (label_id, voter_hash, value, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(label_id, voter_hash) DO UPDATE SET value = excluded.value, created_at = excluded.created_at',
        )
        .bind(labelId, voter, value, t),
      db.prepare('UPDATE labels SET score = score + ?, updated_at = ? WHERE id = ?').bind(delta, t, labelId),
    ]);
  }
  const r = await db.prepare('SELECT score FROM labels WHERE id = ?').bind(labelId).first<{ score: number }>();
  return r?.score ?? null;
}

export async function myVotes(db: D1Database, voter: string, ids: number[]): Promise<Map<number, number>> {
  const m = new Map<number, number>();
  if (!ids.length) return m;
  const { results } = await db
    .prepare(`SELECT label_id, value FROM label_votes WHERE voter_hash = ? AND label_id IN (${ids.slice(0, 90).map(() => '?').join(',')})`)
    .bind(voter, ...ids.slice(0, 90))
    .all<{ label_id: number; value: number }>();
  for (const r of results) m.set(r.label_id, r.value);
  return m;
}

export async function verifyTurnstile(env: Env, token: string | undefined, ip: string | null): Promise<boolean> {
  if (!env.TURNSTILE_SECRET) return true;
  if (!token) return false;
  const body = new FormData();
  body.append('secret', env.TURNSTILE_SECRET);
  body.append('response', token);
  if (ip) body.append('remoteip', ip);
  const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body });
  const j = (await r.json()) as { success: boolean };
  return j.success;
}
