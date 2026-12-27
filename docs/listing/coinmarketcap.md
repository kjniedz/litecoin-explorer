# CoinMarketCap: getting the explorers onto coin pages

Field values are in [explorers.md](explorers.md). Researched 2026-12-27; confirm the form names in
CoinMarketCap's support center before submitting.

## How CoinMarketCap takes changes (researched)

- CoinMarketCap's support article on listings and updates says the **online request form is the only
  route** for listing or update requests; requests by email or social media are sent back to the form.
  Its list of common request types includes **updating project details and URLs**, which is where explorer
  links belong. (https://support.coinmarketcap.com/hc/en-us/articles/360043659351; the page blocks
  automated fetches, so open it in a browser.)
- Eligibility for a listed project includes a **functional website and block explorer**, so explorers
  matter to them.
- Projects can also manage their page through the **Self-Reporting Dashboard (SRD)**
  (https://coinmarketcap.com/academy/article/onboard-your-project-to-the-self-reporting-dashboard-srd).
  Only the project team can onboard to it.
- Third-party guides say update requests should come from an email on the project's own domain. That is
  not confirmed by CoinMarketCap's own pages; treat it as likely.

**What this means for us:** as with CoinGecko, an explorer link on a coin page is normally changed by the
project team (through the request form or SRD). Kyle can submit an "update project info" request as a
third party if the form allows it, but expect it to be checked with the team. The most reliable route is
to send each project team the message in coingecko.md and let them add the link in their next update.

## Checklist

Same as the CoinGecko checklist (coingecko.md), plus:

- [ ] Pick the form option for updating an existing project's URLs (name may vary), one request per coin.
- [ ] State plainly that the requester runs the explorer and is not the project team.
- [ ] Never submit LitVMScan or the ScryptScan hub as a coin explorer (see explorers.md).

## Values per coin

| Coin | CoinMarketCap page | Explorer URL to add |
| --- | --- | --- |
| Litecoin | https://coinmarketcap.com/currencies/litecoin/ | https://litecoinscan.com |
| Dogecoin | https://coinmarketcap.com/currencies/dogecoin/ | https://dogecoinscan.com |
| Bellscoin | search "Bellscoin" on coinmarketcap.com (confirm the slug) | https://bellscoinscan.com |
| Pepecoin | search "Pepecoin" (PEP, the Scrypt chain, not the ERC-20 PEPE) | https://pepecoinscan.com |
| Dingocoin | search "Dingocoin" (confirm the slug) | https://dingocoinscan.com |

For each request also give: the address, tx and block URL patterns, the logo
(https://scryptscan.com/brand/mark-{id}.svg), the API docs URL and the short description, all from
explorers.md. CoinMarketCap shows explorers as plain links, so the explorer URL is the field that matters.
