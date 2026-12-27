# CoinGecko: getting LitecoinScan, DogecoinScan, BellscoinScan, PepecoinScan and DingocoinScan listed as explorers

Field values (URLs, URL patterns, logos, descriptions) are in [explorers.md](explorers.md). This file
covers how CoinGecko takes the request and what to check first. Researched 2026-12-27; CoinGecko changes
its forms often, so re-read their help center before you submit.

## How CoinGecko takes changes (researched)

- Coin pages show an "Explorers" list. Changes to a coin page are a **Coin Update (CU)** request; new
  coins are **Coin Listing (CL)** requests.
- Requests go through the **CoinGecko Partners Platform**: bottom of coingecko.com, "Request Form", or
  the Partners Platform directly, then the **Request & Listing** tab and **+ New Request**. All fields
  marked with an asterisk are required.
- **Verification post (required).** Before filling in a CL or CU request you must publish a public post
  from an **official social account of the project that is linked from the project's website**, saying
  you intend to submit to CoinGecko. The post link goes into the "Public Verification Link" field (or the
  Additional Information box if that field is missing). After submitting you get a Request ID by email
  (starting with CU or CL) and must reply to your own post with that exact ID. CoinGecko checks the
  form, the post and the reply.
- Status shows in the Request & Listing tab; CoinGecko emails when the request is updated or rejected.

Sources: CoinGecko help center, "Token/Exchange Info Update" section
(https://support.coingecko.com/hc/en-us/sections/4499303782681-Token-Exchange-Info-Update), the listing
and update verification guide (https://support.coingecko.com/hc/en-us/articles/23725417857817) and the
supply update form guide
(https://support.coingecko.com/hc/en-us/articles/32227012396441-Guide-CoinGecko-Supply-Update-Form).

**What this means for us:** the verification post has to come from the coin project's own official
account (Litecoin, Dogecoin, Bellscoin, Pepecoin, Dingocoin). We are a third-party explorer and cannot make
that post. So the realistic route is to ask each project team to add our explorer in their next Coin
Update request, giving them the values below. Do not claim to be the project team in any form. I could not
confirm whether CoinGecko still accepts explorer suggestions from third parties through a general support
ticket; check the help center for a "suggest an edit" or support option before contacting anyone.

## Pre-submission checklist

Do these before asking any project team:

- [ ] Deployed and live on all five chain domains, with HTTPS and no errors on address, tx and block pages
      (open one of each from the URL patterns in explorers.md).
- [ ] https://scryptscan.com/status shows every probed source Operational for at least a few days.
- [ ] Terms, Privacy, Contact and Brand pages load on the hub and are linked from every footer.
- [ ] `CONTACT_EMAIL` is set (`wrangler secret put CONTACT_EMAIL` or a var), so /contact and
      security.txt show a real address. Reviewers and project teams look for one.
- [ ] Logos load: https://scryptscan.com/brand/mark-{ltc,doge,bells,pep,dingo}.svg and the
      icon-{id}-512.png files on each domain.
- [ ] Each site is verified in Google Search Console and Bing (see search-console.md), and the sitemaps
      are submitted. An indexed site with some traffic reads as a real explorer.
- [ ] Not-affiliated notice visible in every footer (already the case).

## Values to hand a project team (one per coin)

For each coin, copy its block from explorers.md. The fields CoinGecko's update form is known to ask for in
the explorer section are just the explorer URL; give the address, tx and block patterns too, since some
aggregators and wallets use them for deep links.

| Coin | CoinGecko page | Explorer URL to add |
| --- | --- | --- |
| Litecoin | https://www.coingecko.com/en/coins/litecoin | https://litecoinscan.com |
| Dogecoin | https://www.coingecko.com/en/coins/dogecoin | https://dogecoinscan.com |
| Bellscoin | https://www.coingecko.com/en/coins/bellscoin | https://bellscoinscan.com |
| Pepecoin | https://www.coingecko.com/en/coins/pepecoin-network | https://pepecoinscan.com |
| Dingocoin | https://www.coingecko.com/en/coins/dingocoin | https://dingocoinscan.com |

(The CoinGecko ids match the `gecko` ids in src/lib/aux.ts, which the site already uses for prices.)

## Short message for a project team

> Hi, we run DogecoinScan (https://dogecoinscan.com), a free independent Dogecoin explorer with address,
> transaction and block pages, a 10,000 address rich list and a free JSON API (docs:
> https://dogecoinscan.com/api, status: https://scryptscan.com/status). If you update your CoinGecko or
> CoinMarketCap listing, would you consider adding it to the explorer links? Address pages are
> https://dogecoinscan.com/address/{address}, transactions /tx/{txid}, blocks /block/{height}. We are not
> affiliated with the project and do not ask for an endorsement.

Swap the site, chain and links per coin. Kyle sends these; nothing here contacts anyone automatically.
