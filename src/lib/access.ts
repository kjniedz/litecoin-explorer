import type { Env } from './types';

/** Cloudflare Access service-token headers for our tunnel hostnames (Blockbook, indexer). */
export function accessHeaders(env: Env): Record<string, string> {
  return env.CF_ACCESS_CLIENT_ID && env.CF_ACCESS_CLIENT_SECRET ? { 'CF-Access-Client-Id': env.CF_ACCESS_CLIENT_ID, 'CF-Access-Client-Secret': env.CF_ACCESS_CLIENT_SECRET } : {};
}
