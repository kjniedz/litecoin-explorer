# History of the scrypt merge-mined coins

Researched 2026-12-27. Genesis and block 1 times were read directly from each chain's explorer API (UTC). Other facts are marked **C** (primary source seen: code, ANN thread, chain data, pool post) or **R** (secondary source only). Never sourced from Scrypt Labs or scryptwallet.

## On-chain launch data

| Coin | Genesis timestamp | Block 1 mined | Note |
|---|---|---|---|
| Litecoin (LTC) | 2011-10-07 07:31:05 | 2011-10-08 06:29:19 | Public mining from block 3, 2011-10-13 02:59 |
| Junkcoin (JKC) | 2013-05-01 07:41:04 | 2024-11-01 09:36:32 | 2013 chain lost, re-mined from genesis in 2024 |
| Luckycoin (LKY) | 2013-05-22 05:18:08 | 2013-05-24 16:38:23 | Only revival that continued the original chain |
| CraftCoin (CRC) | 2013-06-12 15:43:10 | 2024-12-03 14:51:39 | Re-mined from genesis in 2024 |
| Bellscoin (BELLS) | 2013-11-03 20:12:10 | 2023-12-06 21:19:58 | Re-mined from genesis ten years later |
| Dogecoin (DOGE) | 2013-12-06 10:25:40 | 2013-12-08 03:55:27 | "Dec 6 launch" is only the genesis time |
| Dingocoin (DINGO) | 2013-12-06 10:25:40 | 2021-04-02 21:59:02 | Reuses Dogecoin's exact genesis block |
| Pepecoin (PEP) | 2024-01-23 02:00:00 | 2024-01-30 11:09:43 | |
| Shibacoin (SHIC) | 2024-12-16 01:36:12 | 2024-12-21 00:44:40 | |
| TrumPOW (TRMP) | 2025-07-16 01:14:04 | 2025-07-16 04:40:05 | |
| Soqucoin (SOQ) | not checked | 2026-10-13 (scheduled, R) | Not in our coin list yet |

## Timeline

- **2009-05-08** scrypt 1.0 released by Colin Percival for Tarsnap; paper presented at BSDCan 2009-05-09. C, https://www.tarsnap.com/scrypt.html
- **2011-09-26** Tenebrix ANN by Lolcust, the first scrypt coin, with an admitted 7M premine (Coblee says 7.7M). Authorship widely attributed to ArtForz (R). C, https://bitcointalk.org/index.php?topic=45667.0
- **2011-10-02** Coblee (Charlie Lee) relaunches Fairbrix without the premine; it is 51% attacked within a day. C, https://bitcointalk.org/index.php?topic=46528.0
- **2011-10-07** Litecoin genesis ("NY Times 05/Oct/2011 Steve Jobs..."). ANN posted 10-09, public mining 10-13 03:00 GMT. 150 LTC premined in blocks 0 to 2. C, https://bitcointalk.org/index.php?topic=47417.0
- **2013-05-04** Junkcoin ANN by js2082. Openly premined 1M JKC (100 blocks x 10,000). C, https://bitcointalk.org/index.php?topic=194756.0
- **2013-05-24** Luckycoin ANN by LuckyC. Code is almost a copy of Junkcoin's. Original chain stalls at block 81,743 on 2013-11-25. C, https://bitcointalk.org/index.php?topic=214614.0
- **2013-07-05** CraftCoin ANN by Blindfolded, "Portable Minecraft Game Currency", plain Litecoin clone. C, https://bitcointalk.org/index.php?topic=250343.0
- **2013-11-28** Bellscoin ANN by billym2k (Billy Markus), Animal Crossing theme, random rewards, genesis string "Nintondo". C, https://bitcointalk.org/index.php?topic=349695.0
- **2013-12-08** Dogecoin ANN and block 1 (Billy Markus, Jackson Palmer). Same "Nintondo" genesis string and 88 coin genesis reward as Bells. Code lineage: Litecoin > Junkcoin > Luckycoin > Bells > Dogecoin (inferred from code). C, https://bitcointalk.org/index.php?topic=361813.0
- **2014-03-17** Dogecoin block 145,000: DigiShield, random rewards removed. C
- **2014-09-11** Dogecoin AuxPoW live at block 371,337 (19:42 UTC); LitecoinPool.org starts merge-mining DOGE at 21:52 UTC. This is the start of LTC/DOGE merge mining. C, https://www.litecoinpool.org/news?id=59
- **2015-02-25** Dogecoin block 600,000: flat 10,000 DOGE forever. C
- **2015-08-25** First Litecoin halving (block 840,000). Later halvings 2019-08-05 and 2023-08-02. C
- **2017-05-10** Litecoin SegWit (block 1,201,536); first mainnet Lightning payment within hours. C
- **2021-04-02** Dingocoin block 1 (Farsider350, Dogecoin fork). Merge-mining chain ID switch at block 265,000 on 2021-10-17. C
- **2022-05-20** Litecoin MWEB activates (block 2,265,984). C
- **2023-12-06** Bellscoin revived (Adam McBride, Luke Wright, R) by re-mining from the 2013 genesis. C
- **2024-01-30** Pepecoin launches (FatherPPC, Dogecoin fork). AuxPoW at block 42,000 on 2024-05-17. C, https://bitcointalk.org/index.php?topic=5483505.0
- **2024-08-17** Bells AuxPoW at block 144,000; F2Pool merge-mines BELLS from 2024-08-23. C
- **2024-08-25** Luckycoin revived from a 2013 backup, continuing at block 81,744; revival changed halvings to every 100,000 blocks. AuxPoW 2024-11-11; F2Pool 2024-12-05. C
- **2024-11-01** Junkcoin revived (re-mined). AuxPoW 2024-11-24; F2Pool 2024-12-09. A 20% dev fund starts at block 365,000 (2025-03-29). C
- **2024-12-03** CraftCoin revived (re-mined). AuxPoW 2024-12-14; F2Pool 2025-03-24. C
- **2024-12-21** Shibacoin block 1 (Pepecoin-style Dogecoin fork). AuxPoW 2025-01-08; F2Pool 2025-03-11. C
- **2025-03-07** F2Pool adds Dingocoin (ViaBTC 2025-03-06, R). C, https://t.me/f2poolreal/402
- **2025-06-05** LitVM announced (Lunar Digital Assets). Testnet LiteForge 2026-04. LitVM V2 (Arbitrum Orbit) 2026-10-27. Mainnet not launched as of 2026-12-27. C, https://www.litvm.com/blog
- **2025-07-16** TrumPOW launches. AuxPoW at block 60,000 (2025-09-06); F2Pool 2025-11-05. C
- **2026-07-03** **F2Pool closes its JKC, CRC, SHIC and TRMP pools.** C, https://t.me/f2poolreal/528
- **2026-10-13** Soqucoin (SOQ) launches with AuxPoW from block 1; F2Pool adds it 2026-12-10. C, https://bitcointalk.org/index.php?topic=5596543.0
- **2026-11-10** **Binance Pool shuts down.** R, https://crypto.news/binance-to-shut-down-its-crypto-mining-pool-on-nov-10/
- **2026-12-10** F2Pool LTC merged set: LTC, DOGE, BELLS, LKY, PEP, DINGO, SOQ. C, https://t.me/f2poolreal/579

## Things our site currently states that are now wrong

1. `src/lib/aux.ts` F2Pool text lists JKC, SHIC, TRMP, CRC as paid aux coins (closed 2026-07-03), and omits SOQ.
2. `src/lib/aux.ts` and `src/views/mining-hub.tsx` (lines 241, 611) list Binance Pool, which closed 2026-11-10.
3. `src/views/mining-hub.tsx:240` FAQ says F2Pool merge-mines Junkcoin, Shibacoin, TrumPOW and CraftCoin.

## Open gaps

- No original ANN threads found for Dingocoin, Shibacoin, TrumPOW.
- Which nine coins Kryptex added to LTC merged mining in 2026-05.
- Soqucoin genesis not read on-chain.
