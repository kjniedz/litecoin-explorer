# Whale alert bots (Telegram and X)

`src/lib/bots.ts` posts large confirmed moves found by the whales job (`src/lib/whales.ts`) for Litecoin and
Dogecoin. It runs right after each whale scan in the 5 minute cron (`src/lib/jobs.ts`). Each bot is off
until its secrets exist; with none set, the job returns immediately and touches no table.

## What gets posted

- Moves in `whale_tx` from the last two hours worth at least `ALERT_MIN_USD` (a var in `wrangler.jsonc`,
  default `1000000`). The two hour window means switching a bot on never posts a backlog.
- Text: `Litecoin whale alert: 25,000 LTC ($2.1M) moved from Binance to unknown wallet.` plus the
  transaction link on litecoinscan.com or dogecoinscan.com. X posts add `#Litecoin #LTC` style tags.
- Biggest first when there are more new moves than the budget allows.

## Limits and dedupe

| Channel  | Per run | Per hour | Per day |
|----------|---------|----------|---------|
| Telegram | 5       | 20       | 150     |
| X        | 1       | 3        | 12      |

The X caps stay under the free API tier (about 17 posts a day). Every attempt is recorded in `bot_posts`
(one row per channel and txid, in each chain's database: `migrations/0009_revenue.sql`,
`migrations-doge/0006_bot_posts.sql`), so a move is posted once per channel. HTTP 400 (the platform refused
that message) is recorded and not retried; auth errors, 429 and outages stop the channel for that run and
it tries again on the next one. Rows older than 7 days are deleted.

## Setup

Apply the migrations first (`npm run db:migrate:remote` and `npm run db:migrate:remote:doge`).

### Telegram

1. Talk to @BotFather, `/newbot`, copy the token.
2. Create a channel, add the bot as an administrator with permission to post.
3. Chat id: `@yourchannelname` for a public channel, or the numeric id (starts with `-100`) for a private
   one (forward a channel message to @userinfobot, or call `getUpdates` after posting once).
4. Set the secrets:

```
XDG_CONFIG_HOME=$HOME/.config/wrangler-personal npx wrangler secret put TELEGRAM_BOT_TOKEN
XDG_CONFIG_HOME=$HOME/.config/wrangler-personal npx wrangler secret put TELEGRAM_CHAT_ID
```

### X

1. In the X developer portal create a project and app, set app permissions to Read and Write.
2. Generate the API key and secret (consumer keys) and an access token and secret for the posting account
   (generate them after switching to Read and Write, or they stay read only).
3. Set the four secrets:

```
XDG_CONFIG_HOME=$HOME/.config/wrangler-personal npx wrangler secret put X_API_KEY
XDG_CONFIG_HOME=$HOME/.config/wrangler-personal npx wrangler secret put X_API_SECRET
XDG_CONFIG_HOME=$HOME/.config/wrangler-personal npx wrangler secret put X_ACCESS_TOKEN
XDG_CONFIG_HOME=$HOME/.config/wrangler-personal npx wrangler secret put X_ACCESS_SECRET
```

Posts use `POST https://api.x.com/2/tweets` with OAuth 1.0a user context (HMAC-SHA1, signed in the Worker).

## Turning a bot off

Delete its secrets (`wrangler secret delete ...`). To raise or lower the threshold, change `ALERT_MIN_USD`
and deploy. Watch the cron logs for `whale bots {"telegram":n,"x":n}` lines and `telegram`/`x` errors.
