# Google Search Console, Bing Webmaster Tools and Cloudflare Web Analytics runbook

All seven zones are on Kyle's **personal** Cloudflare account (account id in wrangler.jsonc), so DNS
records go there. Wrangler commands use `XDG_CONFIG_HOME=$HOME/.config/wrangler-personal`.

| Site id | Domain | Sitemap to submit |
| --- | --- | --- |
| HUB | scryptscan.com | https://scryptscan.com/sitemap.xml |
| LTC | litecoinscan.com | https://litecoinscan.com/sitemap.xml |
| DOGE | dogecoinscan.com | https://dogecoinscan.com/sitemap.xml |
| BELLS | bellscoinscan.com | https://bellscoinscan.com/sitemap.xml |
| PEP | pepecoinscan.com | https://pepecoinscan.com/sitemap.xml |
| DINGO | dingocoinscan.com | https://dingocoinscan.com/sitemap.xml |
| LITVM | litvmscan.com | https://litvmscan.com/sitemap.xml |

Every robots.txt already points at its sitemap, and www hosts 301 to the bare domain.

## 1. Google Search Console (DNS, preferred)

Use a **Domain property** per domain: it covers www, http and https at once.

1. https://search.google.com/search-console, "Add property", choose **Domain**, enter `litecoinscan.com`.
2. Google detects Cloudflare as the DNS provider. Either:
   - click **Start verification** in the Cloudflare flow and approve it in the Cloudflare dashboard (adds the
     TXT record for you), or
   - copy the `google-site-verification=...` string, then in Cloudflare: zone `litecoinscan.com`, DNS,
     Records, **Add record**: type `TXT`, name `@`, content the string, TTL Auto. Save, back in Search
     Console click **Verify**. Propagation is usually under a few minutes.
3. Sitemaps (left menu), submit `https://litecoinscan.com/sitemap.xml`.
4. Repeat for all seven domains.

### Fallback: meta tag

If DNS is not an option for a domain, use a **URL-prefix property** (`https://litecoinscan.com/`) with
the **HTML tag** method. Copy only the `content` value and set it on the Worker:

```
XDG_CONFIG_HOME=$HOME/.config/wrangler-personal npx wrangler secret put GSC_VERIFY_LTC
```

(or add `"GSC_VERIFY_LTC": "..."` to `vars` in wrangler.jsonc). The Worker then renders
`<meta name="google-site-verification" content="...">` in the head of every page on that domain only
(src/lib/security.ts, `verifyTags`). Names: `GSC_VERIFY_HUB`, `_LTC`, `_DOGE`, `_BELLS`, `_PEP`,
`_DINGO`, `_LITVM`. A secret takes effect without a deploy; a var needs `npm run deploy`. Keep the
tag in place after verifying: Google re-checks it.

## 2. Bing Webmaster Tools

1. https://www.bing.com/webmasters, sign in.
2. Fastest: **Import from Google Search Console**. It copies the verified sites and sitemaps once GSC is
   done. Done.
3. Otherwise add each site and pick a method:
   - **DNS (CNAME)**: Bing gives a code; in Cloudflare add type `CNAME`, name `<code>`, target
     `verify.bing.com`, **proxy off (DNS only)**.
   - **Meta tag**: copy the `content` of `msvalidate.01` into `BING_VERIFY_<SITE>` as above. The Worker
     renders `<meta name="msvalidate.01" content="...">`.
4. Sitemaps, submit the same sitemap URL per site.
5. Optional: Bing's IndexNow is not wired up; nothing to do.

## 3. Cloudflare Web Analytics (traffic numbers)

Cookieless, free, and allowed by the site's Content-Security-Policy.

1. Cloudflare dashboard (personal account), **Analytics & Logs**, **Web Analytics**, **Add a site**.
2. Enter the hostname, e.g. `scryptscan.com`. Pick the **manual JavaScript snippet** option (not
   automatic setup, or visits are counted twice). Copy the `token` value from the snippet
   (`data-cf-beacon='{"token": "..."}'`).
3. Set it on the Worker:
   ```
   XDG_CONFIG_HOME=$HOME/.config/wrangler-personal npx wrangler secret put CF_BEACON_TOKEN
   ```
   One token for everything works; to see each domain as its own site in the dashboard, add a site per
   hostname and set `CF_BEACON_TOKEN_LTC`, `CF_BEACON_TOKEN_DOGE`, ... (a per-site token wins over the
   shared one).
4. The beacon renders only when a token is set. /privacy switches its wording automatically.

If you prefer Cloudflare's automatic injection instead, leave `CF_BEACON_TOKEN` unset; the CSP already
allows `static.cloudflareinsights.com` and `cloudflareinsights.com`.

## 4. Contact email

Set `CONTACT_EMAIL` (secret or var) to the public address for /contact, /privacy and
/.well-known/security.txt. Unset, those pages fall back to GitHub issues and security advisories.

## 5. After verification

- Check Search Console "Pages" after a few days. Thin pages (search results, invoices, empty states) are
  noindex already; the 404 pages return a real 404 status.
- Watch https://scryptscan.com/status and Workers observability (logs are JSON lines: filter on
  `event = upstream_fail`, `event = cron`, `event = page_error`, `event = unhandled`; errors carry a
  `request_id` that the visitor sees on the error page).
