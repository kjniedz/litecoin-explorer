# Cloudflare Tunnel + Access for the scrypt server

The server has no public HTTP ports. `cloudflared` on the server dials out to Cloudflare,
and Cloudflare routes a few hostnames through that tunnel to loopback ports. Cloudflare
Access sits in front of every hostname and only lets in requests that carry a valid
service token (the Worker sends `CF-Access-Client-Id` and `CF-Access-Client-Secret`).

Everything here lives in the **personal** Cloudflare account (the one that owns the
`litecoin-explorer` / `dogecoin-explorer` Workers), not the Black Mountain account.

## 1. Pick hostnames (Kyle)

You need a zone (domain) that is active on the personal account. Suggested names, one
per upstream so each can have its own Access app and cache rules:

| Hostname | Origin on the server |
|---|---|
| `ltc-bb.<zone>` | `https://127.0.0.1:9134` (Blockbook Litecoin, self-signed TLS) |
| `doge-bb.<zone>` | `https://127.0.0.1:9138` (Blockbook Dogecoin, self-signed TLS) |
| `indexer.<zone>` | `http://127.0.0.1:8700` (rich-list indexer + health JSON) |
| `ltc-mempool.<zone>` | `http://127.0.0.1:8999` (optional, step 8) |

Unguessable names (for example `ltc-bb-7f3k.<zone>`) add nothing real once Access is on,
but they do keep scanners out of the logs.

## 2. Install cloudflared on the server

Official apt repository (from pkg.cloudflare.com, checked 2026-12-26):

```bash
sudo mkdir -p --mode=0755 /usr/share/keyrings
curl -fsSL https://pkg.cloudflare.com/cloudflare-main.gpg | sudo tee /usr/share/keyrings/cloudflare-main.gpg >/dev/null
echo 'deb [signed-by=/usr/share/keyrings/cloudflare-main.gpg] https://pkg.cloudflare.com/cloudflared any main' \
  | sudo tee /etc/apt/sources.list.d/cloudflared.list
sudo apt-get update && sudo apt-get install -y cloudflared
cloudflared --version
```

unattended-upgrades does not touch this repo by default. Upgrade it with the monthly
`sudo apt-get update && sudo apt-get upgrade` (see the main README, "Upgrades").

## 3. Create the tunnel (locally-managed, config in git)

Run the login step on your laptop (it opens a browser; pick the personal account and the
zone), then copy the credentials file to the server.

```bash
# laptop
brew install cloudflared
cloudflared tunnel login                     # writes ~/.cloudflared/cert.pem
cloudflared tunnel create scrypt-explorer    # prints the UUID, writes ~/.cloudflared/<UUID>.json
cloudflared tunnel route dns scrypt-explorer ltc-bb.<zone>
cloudflared tunnel route dns scrypt-explorer doge-bb.<zone>
cloudflared tunnel route dns scrypt-explorer indexer.<zone>
scp ~/.cloudflared/<UUID>.json kyle@<server>:/tmp/
```

```bash
# server
sudo install -d -m 0755 /etc/cloudflared
sudo install -m 0600 -o root -g root /tmp/<UUID>.json /etc/cloudflared/<UUID>.json && rm /tmp/<UUID>.json
sudo install -m 0644 config.yml /etc/cloudflared/config.yml
sudoedit /etc/cloudflared/config.yml          # replace every CHANGE-ME
sudo cloudflared tunnel --config /etc/cloudflared/config.yml ingress validate
sudo install -m 0644 cloudflared.service /etc/systemd/system/cloudflared.service
sudo systemctl daemon-reload
sudo systemctl enable --now cloudflared
journalctl -u cloudflared -f                  # expect "Registered tunnel connection" x4
```

The tunnel credentials JSON is a secret: anyone holding it can serve traffic for those
hostnames. Keep it at mode 0600 and out of git.

Alternative: create the tunnel in the dashboard (Zero Trust, Networks, Tunnels) and run
`sudo cloudflared service install <TOKEN>`. Then ingress rules live in the dashboard and
`config.yml` here is only documentation. Pick one model and stick to it.

## 4. Access application + service token (Kyle, dashboard)

1. Zero Trust dashboard, Access, Service Auth, Service Tokens: **Create service token**
   named `litecoin-explorer-worker`. Copy the Client ID and Client Secret now (the secret
   is shown once). Choose a duration (for example 1 year) and put the expiry in a calendar.
2. Access, Applications, **Add an application**, type **Self-hosted**.
   - Application domains: add every tunnel hostname (`ltc-bb.<zone>`, `doge-bb.<zone>`,
     `indexer.<zone>`, later the phase 2 and mempool names). One app covering all of them
     is fine; separate apps let you revoke per upstream.
   - Policy 1: action **Service Auth**, Include **Service Token** = `litecoin-explorer-worker`.
   - Policy 2 (optional, for browsing Blockbook's UI yourself): action **Allow**,
     Include **Emails** = your address, with a one-time PIN or your IdP.
   - No Bypass or Everyone rules.
3. Test from your laptop:
   ```bash
   curl -s -o /dev/null -w '%{http_code}\n' https://ltc-bb.<zone>/api/v2     # expect 302/403 (blocked)
   curl -s https://ltc-bb.<zone>/api/v2 \
     -H "CF-Access-Client-Id: <id>" -H "CF-Access-Client-Secret: <secret>" | jq .blockbook.bestHeight
   ```

## 5. Worker side

Store the token as Worker secrets on both explorer Workers (personal account wrangler
profile):

```bash
npx wrangler secret put CF_ACCESS_CLIENT_ID
npx wrangler secret put CF_ACCESS_CLIENT_SECRET
npx wrangler secret put CF_ACCESS_CLIENT_ID --env dogecoin
npx wrangler secret put CF_ACCESS_CLIENT_SECRET --env dogecoin
```

and send both headers on every fetch to a tunnel hostname. Note on Blockbook's built-in
per-client rate limiter (default 20 requests/minute): all Worker traffic reaches
Blockbook with the same Cloudflare-assigned client IP, so it must be disabled in
`/etc/blockbook/blockbook.env` (`LTC_REST_UI_RATE_LIMIT=0` etc., see
`../blockbook.env.example`). Access is the gate instead.

## Notes

- Blockbook's public port binds all interfaces (`:9134`), but ufw denies all inbound
  except SSH, so only cloudflared (loopback) reaches it.
- Rotating the service token: create a new token, add it to the Access policy, update
  the Worker secrets, deploy, then delete the old token.
- Tunnel metrics: `curl -s 127.0.0.1:20241/metrics` (cloudflared default metrics port on
  recent versions; check `journalctl -u cloudflared | grep -i metrics` for the actual one).
