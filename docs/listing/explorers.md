# Explorer fact sheet (shared by coingecko.md and coinmarketcap.md)

Every value below is read from the code (src/lib/sites.ts, src/index.tsx, src/esplora/index.tsx,
src/esplora/config.ts, src/views/litvm.tsx) as of 2026-12-27. Re-check before pasting if the routes change.

All sites are one Cloudflare Worker. All are free, need no account, run on HTTPS with HSTS, and show the
not-affiliated notice in the footer and on the brand page.

Shared links for every form:

| Field | Value |
| --- | --- |
| Operator / brand | ScryptScan (independent, not affiliated with any coin project) |
| Source code | https://github.com/kjniedz/litecoin-explorer (MIT) |
| Terms | https://scryptscan.com/terms |
| Privacy | https://scryptscan.com/privacy |
| Contact | https://scryptscan.com/contact |
| Status | https://scryptscan.com/status (JSON: https://scryptscan.com/api/v1/status) |
| Brand kit | https://scryptscan.com/brand |
| security.txt | https://{domain}/.well-known/security.txt on every domain |
| MCP server | https://scryptscan.com/mcp |

## LitecoinScan (Litecoin, LTC)

| Field | Value |
| --- | --- |
| Explorer URL | https://litecoinscan.com |
| Address | https://litecoinscan.com/address/{address} |
| Transaction | https://litecoinscan.com/tx/{txid} |
| Block | https://litecoinscan.com/block/{height or hash} |
| Search | https://litecoinscan.com/search?q={query} |
| API docs | https://litecoinscan.com/api (all chains: https://scryptscan.com/developers) |
| Logo SVG | https://scryptscan.com/brand/mark-ltc.svg (dark background: mark-ltc-dark.svg) |
| Logo PNG 512 | https://litecoinscan.com/icon-ltc-512.png |
| Sitemap | https://litecoinscan.com/sitemap.xml |
| Extras | Rich list (top 10,000), whale alert, exchange flows, MWEB peg-in/peg-out tracking, mining pools, charts, open address labels (CC0), tx broadcast |

Description (short, 160 chars): Independent Litecoin block explorer with a 10,000 address rich list, whale alerts, MWEB tracking, open address labels and a free JSON API.

Description (long): LitecoinScan is a free, independent Litecoin block explorer. Look up addresses, transactions and blocks, follow the live mempool and fee estimates, and see who holds the most LTC on a rich list of the top 10,000 addresses with owner labels sourced from proof of reserves and the community. It also tracks MWEB peg-ins and peg-outs, mining pools and exchange flows, and offers a free JSON API and an MCP server. Not affiliated with the Litecoin Foundation or the Litecoin Project.

## DogecoinScan (Dogecoin, DOGE)

| Field | Value |
| --- | --- |
| Explorer URL | https://dogecoinscan.com |
| Address | https://dogecoinscan.com/address/{address} |
| Transaction | https://dogecoinscan.com/tx/{txid} |
| Block | https://dogecoinscan.com/block/{height or hash} |
| Search | https://dogecoinscan.com/search?q={query} |
| API docs | https://dogecoinscan.com/api |
| Logo SVG | https://scryptscan.com/brand/mark-doge.svg |
| Logo PNG 512 | https://dogecoinscan.com/icon-doge-512.png |
| Sitemap | https://dogecoinscan.com/sitemap.xml |

Description (short): Independent Dogecoin block explorer with a 10,000 address rich list, whale alerts, open address labels and a free JSON API.

Description (long): DogecoinScan is a free, independent Dogecoin block explorer. Search addresses, transactions and blocks, watch the mempool, and see the top 10,000 DOGE addresses with owner labels and balance changes over a day, a week and a month. Whale alerts flag large transfers, and a free JSON API and MCP server make the data available to apps and AI agents. Not affiliated with the Dogecoin Foundation or the Dogecoin Project.

## BellscoinScan (Bellscoin, BELLS)

| Field | Value |
| --- | --- |
| Explorer URL | https://bellscoinscan.com |
| Address | https://bellscoinscan.com/address/{address} |
| Transaction | https://bellscoinscan.com/tx/{txid} |
| Block | https://bellscoinscan.com/block/{height or hash} |
| Inscription | https://bellscoinscan.com/inscription/{inscription id} |
| API docs | https://bellscoinscan.com/api |
| Logo SVG | https://scryptscan.com/brand/mark-bells.svg |
| Logo PNG 512 | https://bellscoinscan.com/icon-bells-512.png |
| Sitemap | https://bellscoinscan.com/sitemap.xml |

Description (short): Independent Bellscoin block explorer: BELLS addresses, transactions, blocks, inscriptions and collections, with a free JSON API.

Description (long): BellscoinScan is a free, independent explorer for Bellscoin. It shows BELLS address balances and history, transactions, blocks, inscriptions by owner and collections, the largest transactions of the day and the top miners, with a free JSON API. Data comes from Nintondo's public Esplora and inscription APIs with bells.quark.blue as a fallback. Not affiliated with the Bellscoin project, Nintondo or any Bells wallet.

## PepecoinScan (Pepecoin, PEP)

| Field | Value |
| --- | --- |
| Explorer URL | https://pepecoinscan.com |
| Address | https://pepecoinscan.com/address/{address} |
| Transaction | https://pepecoinscan.com/tx/{txid} |
| Block | https://pepecoinscan.com/block/{height or hash} |
| Inscription | https://pepecoinscan.com/inscription/{inscription id} |
| API docs | https://pepecoinscan.com/api |
| Logo SVG | https://scryptscan.com/brand/mark-pep.svg |
| Logo PNG 512 | https://pepecoinscan.com/icon-pep-512.png |
| Sitemap | https://pepecoinscan.com/sitemap.xml |

Description (short): Independent Pepecoin block explorer: PEP addresses, transactions, blocks and inscriptions, with a free JSON API.

Description (long): PepecoinScan is a free, independent explorer for Pepecoin. Look up PEP addresses, transactions and blocks, browse inscriptions and collections, and follow the largest transactions and top miners, with a free JSON API. Data comes from Nintondo's public Esplora and inscription APIs. Not affiliated with the Pepecoin project or any Pepecoin wallet.

## DingocoinScan (Dingocoin, DINGO)

| Field | Value |
| --- | --- |
| Explorer URL | https://dingocoinscan.com |
| Address | https://dingocoinscan.com/address/{address} |
| Transaction | https://dingocoinscan.com/tx/{txid} |
| Block | https://dingocoinscan.com/block/{height or hash} |
| API docs | https://dingocoinscan.com/api |
| Logo SVG | https://scryptscan.com/brand/mark-dingo.svg |
| Logo PNG 512 | https://dingocoinscan.com/icon-dingo-512.png |
| Sitemap | https://dingocoinscan.com/sitemap.xml |

Description (short): Independent Dingocoin block explorer: DINGO addresses, transactions, blocks, a rich list and a free JSON API.

Description (long): DingocoinScan is a free, independent explorer for Dingocoin. It shows DINGO address balances and history, transactions, blocks, a top 500 rich list with distribution, the largest transactions and the top miners, with a free JSON API. Data comes from the public API of the Dingocoin Explorer (explorer.dingocoin.com). Not affiliated with the Dingocoin project or any Dingocoin wallet.

## LitVMScan (LitVM)

Not listable yet. litvmscan.com is a coming-soon page with testnet stats; there are no address, tx or
block pages and LitVM has no mainnet. Do not submit it until it has real explorer pages.

## ScryptScan (hub)

Not a single-chain explorer, so it is not an explorer link on a coin page. Use it as the operator site
and for the API docs (https://scryptscan.com/developers), status, terms and brand kit.
