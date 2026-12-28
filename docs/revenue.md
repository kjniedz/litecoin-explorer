# Revenue features

Phase 4 of `docs/audit/2026-12-27-swarm.md`. Everything below lives in the Litecoin database (`DB_LTC`),
which already holds billing for every chain. Migration: `migrations/0009_revenue.sql`.

## API plans

Defined once in `TIERS` (`src/lib/billing.ts`); the pricing page, developers page, terms, `/api/key` and the
API gate read from it.

| Plan     | $/month (3 mo, 12 mo) | Req/min | Daily cap      | Rows | Labels    | Commercial |
|----------|-----------------------|---------|----------------|------|-----------|------------|
| Free     | 0                     | 60/IP   | 10,000 per IP  | 100  | 500       | no         |
| Hobby    | 9 (24, 79)            | 600     | none           | 1,000 | 5,000    | no         |
| Builder  | 29 (78, 249)          | 1,500   | none           | 2,500 | 10,000   | no         |
| Business | 99 (267, 849)         | 3,000   | none           | 5,000 | 25,000   | yes        |
| Data     | 299 (807, 2,549)      | 6,000   | none           | 10,000 | all     | yes        |

- Per minute limits are Workers rate limiting bindings, one per tier (`wrangler.jsonc`: `RL_FREE` 4401,
  `RL_PRO` 4402 = Hobby, `RL_BUILDER` 4403, `RL_BUSINESS` 4404, `RL_DATA` 4405).
- The free daily cap is counted in `api_usage` (bucket per IP per UTC day). Each isolate batches its count
  and flushes every 25 calls or 30 seconds, so the cap can overshoot by a few dozen calls. Pruned hourly
  after 7 days. Responses carry `x-ratelimit-daily-limit` and `x-ratelimit-daily-remaining`.
- Keys sold before plans existed were `plan = 'pro'`; the migration renames them `hobby` and the code also
  reads `pro` as Hobby, so they keep working unchanged.
- Renewing with a different plan converts the unused time at the two monthly prices (an upgrade does not
  buy a year of Business for one month's price).
- CSV exports are free for everyone and never sold (Kyle's call, 2026-12-27): `/rich-list.csv`,
  `/api/v1/rich-list.csv`, `/api/v1/labels.csv`, `/api/v1/whales.csv?days=30` on litecoinscan.com and
  dogecoinscan.com. Edge cached 10 minutes; normal API rate limits apply.
- Admin: `POST /admin/keys?months=12&plan=business&note=...` with `x-admin-token` mints a key.

## Invoices and receipts

- The invoice page shows a new key with a "Save this key now" box, a key file download and an "I saved it,
  hide the key" button (`POST /pay/{id}/hide` clears `key_plain`; only the hash stays).
- `GET /pay/{id}/receipt.txt` downloads a plain text receipt (masked key).
- Optional email (checkout form or the invoice page) is stored in `invoices.email`. There is no email
  transport in this repo, so nothing is sent; the page says so and shows a renewal banner with a renew form
  from 14 days before expiry. When a transport exists, a cron can select paid invoices whose key expires in
  14 days and has an email.

## Sponsor slot and affiliate links

One JSON document in `kv` (key `promo`), editable without a deploy:

```
curl -X PUT https://scryptscan.com/admin/promo -H "x-admin-token: $ADMIN_TOKEN" -H 'content-type: application/json' -d '{
  "sponsors": { "ltc": { "name": "Acme Wallet", "url": "https://acme.example/?ref=scan", "text": "Self-custody for LTC and MWEB.", "cta": "Try Acme", "until": 1767225600 } },
  "affiliates": { "ltc": [ { "name": "SomeSwap", "url": "https://someswap.example/?ref=ID", "kind": "swap" } ] }
}'
curl https://scryptscan.com/admin/promo -H "x-admin-token: $ADMIN_TOKEN"   # read it back
```

- Site keys: `ltc`, `doge`, `bells`, `pep`, `dingo`, `litvm`. URLs must be https. Text up to 140 characters,
  `until` (unix seconds) optional. A PUT replaces the whole document.
- Placement: home page (under the stat tiles) and address pages (sidebar on LTC/DOGE, under the header on
  Bells/PEP/Dingo), labelled "Sponsored", links `rel="sponsored noopener"`.
- Empty slot: a house ad "Advertise on <Site>" linking to `/advertise` on the hub.
- Affiliates render nothing until set, then a "Buy or swap <TICKER>" card with an affiliate disclosure.
- Changes show within about a minute (per isolate cache) plus the 30 second edge cache on alt home pages.

## /advertise

Audience, placements and indicative rate ranges. Set `ADVERTISE_EMAIL` in `wrangler.jsonc` vars to show a
mailto; while it is empty the page shows a quote request form that stores emails in `signups` with
`site = 'advertise'`. Paid alerts interest on `/pricing` goes to `signups` with `site = 'alerts'`.

## Share cards

`/card/{address}.png` and `.svg` on every chain site with a rich list: rank, top x% (LTC/DOGE, from the
Blockchair count of addresses with a balance), balance, USD value and label, rendered in the Worker by
`src/lib/card.ts` (Inter outlines from `src/lib/glyphs.ts`, regenerate with `node brand/glyphs.mjs`),
cached at the edge for an hour. Ranked address pages use it as `og:image` (with `?v=<rank>` so previews
refresh when the rank moves) and show a share box. Unranked addresses redirect to the site's default card.

## Widgets

`/embed/price`, `/embed/whales`, `/embed/richlist` on each chain domain (`src/embeds.tsx`), `?theme=` and
`?limit=3..10`, `frame-ancestors *`, edge cached for 60 seconds, "Powered by" backlink. Snippets and live
previews on `/widgets` (hub).
