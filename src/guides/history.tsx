// /learn/scrypt-history on the hub: when each Scrypt coin was created, from the chain data.
// Genesis and block 1 times were read from each chain's explorer API on 2026-12-27; sources for the
// rest are listed in docs/research/scrypt-history.md.
import type { Guide } from './types';

type Launch = [href: string | null, name: string, genesis: string, block1: string, note: string];

const LAUNCHES: Launch[] = [
  ['/ltc', 'Litecoin (LTC)', '2011-10-07', '2011-10-08', 'Public mining opened on 13 October 2011 at block 3.'],
  [null, 'Junkcoin (JKC)', '2013-05-01', '2024-11-01', 'The 2013 chain was lost. The revival mined a new block 1 on the old genesis.'],
  [null, 'Luckycoin (LKY)', '2013-05-22', '2013-05-24', 'Stalled at block 81,743 in November 2013 and resumed at block 81,744 in August 2024.'],
  [null, 'CraftCoin (CRC)', '2013-06-12', '2024-12-03', 'Relaunched in 2024 from the 2013 genesis block.'],
  ['/bells', 'Bellscoin (BELLS)', '2013-11-03', '2023-12-06', 'Block 1 came ten years after the genesis block.'],
  ['/doge', 'Dogecoin (DOGE)', '2013-12-06', '2013-12-08', 'The famous 6 December date is the genesis timestamp. Mining began two days later.'],
  ['/dingo', 'Dingocoin (DINGO)', '2013-12-06', '2021-04-02', "Reuses Dogecoin's exact genesis block."],
  ['/pep', 'Pepecoin (PEP)', '2024-01-23', '2024-01-30', 'A Dogecoin Core fork launched in January 2024.'],
  [null, 'Shibacoin (SHIC)', '2024-12-16', '2024-12-21', 'A Pepecoin-style Dogecoin fork.'],
  [null, 'TrumPOW (TRMP)', '2025-07-16', '2025-07-16', 'Mined its first block three hours after the genesis timestamp.'],
];

export function scryptHistoryGuide(): Guide {
  return {
    slug: 'scrypt-history',
    title: 'A history of the Scrypt coins',
    seoTitle: 'Scrypt Coin History: Litecoin, Dogecoin and the Rest',
    description: 'When every Scrypt coin was really created, read from each chain: Tenebrix, Litecoin, Junkcoin, Luckycoin, Bellscoin, Dogecoin and the merge-mined coins up to 2026.',
    blurb: 'From Tenebrix in 2011 to the 2026 merge-mining lineup, with dates read from each chain.',
    related: ['scrypt-coins', 'dead-scrypt-coins', 'what-is-merge-mining'],
    faq: [
      ['What was the first Scrypt coin?', 'Tenebrix, announced on 26 September 2011. It carried a large premine and faded quickly. Litecoin, launched two weeks later by Charlie Lee, was the first Scrypt coin to last.'],
      ['When did Dogecoin launch?', 'The Dogecoin genesis block is timestamped 6 December 2013, but block 1 was mined on 8 December 2013 UTC, the same minute the launch announcement went up.'],
      ['Is Dogecoin a fork of Litecoin?', 'Indirectly. The 2013 code runs Litecoin to Junkcoin to Luckycoin to Bellscoin to Dogecoin. Bellscoin and Dogecoin were both written by Billy Markus and share the genesis message Nintondo.'],
      ['When did Litecoin and Dogecoin start merge mining?', 'On 11 September 2014. Dogecoin accepted merge-mined blocks from block 371,337, and LitecoinPool.org began merge mining about two hours later.'],
      ['Are Bellscoin, Junkcoin and CraftCoin really from 2013?', 'Their genesis blocks are. Their original chains did not survive, so the revived networks mined a new block 1 on the old genesis in 2023 and 2024. Luckycoin is the only revival that continued its original chain.'],
    ],
    body: () => (
      <>
        <p class="lead">
          Every Scrypt coin carries its birth date in its first block. Below is the history of the family, with launch dates read from the chains themselves rather than repeated from other sites. Some well known dates turn out to be wrong.
        </p>
        <h2>Launch dates from the chain data</h2>
        <p>
          The genesis block is hard-coded and can be timestamped whenever the developer likes. Block 1 is the first block actually mined, so it marks when a network really started. When the two are years apart, the chain was relaunched.
        </p>
        <div class="table-wrap">
          <table class="tbl sc-coins sc-hist">
            <thead>
              <tr>
                <th>Coin</th>
                <th>Genesis</th>
                <th>Block 1</th>
                <th>Notes</th>
              </tr>
            </thead>
            <tbody>
              {LAUNCHES.map(([href, name, g, b, note]) => (
                <tr>
                  <td>{href ? <a href={href}>{name}</a> : name}</td>
                  <td class="num nowrap" data-l="Genesis">{g}</td>
                  <td class="num nowrap" data-l="Block 1">{b}</td>
                  <td>{note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p class="muted small">Dates are UTC, read from each chain's explorer API in December 2026.</p>

        <h2>Before Litecoin: scrypt, Tenebrix and Fairbrix (2009 to 2011)</h2>
        <p>
          Colin Percival designed scrypt in 2009 to protect passwords for his Tarsnap backup service. He presented it at BSDCan in May 2009. Scrypt needs a lot of memory as well as computation, which made it expensive to speed up on the GPUs that were taking over Bitcoin mining.
        </p>
        <p>
          On 26 September 2011 a developer posting as Lolcust announced Tenebrix, the first coin to use scrypt for proof of work, billed as CPU-friendly and GPU-hostile. The announcement admitted a premine of about 7 million coins, and the work is widely credited to ArtForz. On 2 October 2011 Charlie Lee, posting as coblee, relaunched a Tenebrix spinoff called Fairbrix without the premine. It had too little hashrate, and an attacker rewrote its chain within a day.
        </p>

        <h2>Litecoin (October 2011)</h2>
        <p>
          Charlie Lee took the lessons from Fairbrix into Litecoin. Its genesis block is timestamped 7 October 2011 and quotes a New York Times headline on the death of Steve Jobs. He mined blocks 1 and 2, the 150 LTC premine he disclosed, then opened mining to everyone on 13 October 2011. Litecoin used 2.5 minute blocks and an 84 million supply, four times Bitcoin on both counts.
        </p>
        <p>
          It went on to activate SegWit on 10 May 2017, which made it the first chain to carry a Lightning Network payment within hours. MWEB, its optional privacy layer, followed on 20 May 2022. The block reward halved on 25 August 2015, 5 August 2019 and 2 August 2023.
        </p>

        <h2>The 2013 coin rush</h2>
        <p>
          By 2013 forking Litecoin was the fastest way to launch a coin, and dozens appeared. Four of them matter here because they are still mined with Litecoin today.
        </p>
        <ul>
          <li>Junkcoin, announced 4 May 2013, with an openly declared premine of 1 million JKC in its first 100 blocks and random bonus blocks.</li>
          <li>Luckycoin, announced 24 May 2013. Its code is almost a line for line copy of Junkcoin, with 88 coin rewards and lucky jackpot blocks. The chain went quiet in November 2013.</li>
          <li>CraftCoin, announced 5 July 2013 as a currency for Minecraft servers, a plain Litecoin clone with fixed rewards.</li>
          <li>Bellscoin, announced 28 November 2013 by Billy Markus and named after the money in Animal Crossing. Its genesis message reads Nintondo.</li>
        </ul>

        <h2>Dogecoin and the start of merge mining (2013 to 2015)</h2>
        <p>
          Billy Markus reused his Bellscoin code for Dogecoin, with Jackson Palmer. The genesis message is the same Nintondo and the genesis reward the same 88 coins, a trait inherited from Luckycoin. So the real family line is Litecoin to Junkcoin to Luckycoin to Bellscoin to Dogecoin. Dogecoin's genesis block is timestamped 6 December 2013, and block 1 was mined on 8 December, the minute the launch announcement went up.
        </p>
        <p>
          Random rewards drew multipools that jumped in and out, so at block 145,000 in March 2014 Dogecoin switched to fixed rewards and the DigiShield difficulty adjustment. On 11 September 2014, at block 371,337, it began accepting merge-mined blocks. LitecoinPool.org started merge mining two hours later, and the Litecoin and Dogecoin hashrate has been shared ever since. From block 600,000 in February 2015 every Dogecoin block pays a flat 10,000 DOGE.
        </p>

        <h2>The second wave (2021 to 2025)</h2>
        <p>
          Merge mining made a new Scrypt coin cheap to secure: if the large Litecoin pools add it, it inherits their hashrate at no extra cost. That started a second wave.
        </p>
        <ul>
          <li>Dingocoin mined its first block on 2 April 2021 on top of Dogecoin's own genesis block. It took its own merge-mining chain ID at block 265,000 in October 2021.</li>
          <li>Bellscoin was revived in December 2023 by mining a new block 1 on the 2013 genesis. It added merge mining at block 144,000 in August 2024.</li>
          <li>Pepecoin launched on 30 January 2024 as a Dogecoin Core fork. Merge mining began at block 42,000 in May 2024.</li>
          <li>Luckycoin was revived from a 2013 backup in August 2024, picking up at block 81,744, though the revival changed its old reward schedule.</li>
          <li>Junkcoin (November 2024) and CraftCoin (December 2024) relaunched on their old genesis blocks. The revived Junkcoin later added a 20% development fund.</li>
          <li>Shibacoin (December 2024) and TrumPOW (July 2025) launched as Pepecoin-style forks with merge mining built in.</li>
        </ul>
        <p>
          F2Pool, the largest pool to pay out these coins, added them one by one between August 2024 and November 2025.
        </p>

        <h2>2026: the shakeout</h2>
        <p>
          On 3 July 2026 F2Pool closed its public Junkcoin, CraftCoin, Shibacoin and TrumPOW pools, and Binance Pool shut down entirely on 10 November 2026. The chains tell a subtler story: the <a href="/pools">pool watch</a> still finds F2Pool's tag on most TrumPOW and CraftCoin blocks, so it keeps mining them without paying its miners for them. As of December 2026 F2Pool merge-mines Dogecoin, Bellscoin, Pepecoin, Dingocoin, Luckycoin and the newest arrival, Soqucoin, alongside Litecoin. The lesson from fifteen years of Scrypt coins is simple: a chain lasts only as long as miners keep securing it.
        </p>

        <h2>What comes next</h2>
        <p>
          The next chapter may not be a new coin at all. LitVM brings smart contracts to Litecoin, and its testnet has been running since April 2026 with mainnet still pending. Follow it on <a href="/litvm">LitVMScan</a>, see what every chain pays today on the <a href="/merge-mining">merge-mining dashboard</a> and compare them in the <a href="/learn/scrypt-coins">Scrypt coins directory</a>.
        </p>
        <p class="muted small">ScryptScan is independent and not affiliated with any of these projects. Dates are from chain data, project code, announcement threads and pool notices.</p>
      </>
    ),
  };
}

export function deadCoinsGuide(): Guide {
  return {
    slug: 'dead-scrypt-coins',
    title: 'The Scrypt coin graveyard',
    seoTitle: 'Dead Scrypt Coins: Tenebrix, Fairbrix and the Lost Chains',
    description: 'The Scrypt coins that died or left Scrypt: Tenebrix, Fairbrix, the lost 2013 chains of Bellscoin, Junkcoin and CraftCoin, Coinye, Franko, Feathercoin and more.',
    blurb: 'Tenebrix, Fairbrix, the lost 2013 chains and the coins that left Scrypt.',
    related: ['scrypt-history', 'scrypt-coins'],
    faq: [
      ['What was the first Scrypt coin to die?', 'Fairbrix. Charlie Lee relaunched it without a premine on 2 October 2011, an attacker with more hashrate rewrote the chain within a day, and he moved on to Litecoin days later.'],
      ['Can a dead coin come back?', 'Several did. Luckycoin resumed its 2013 chain in 2024. Bellscoin, Junkcoin and CraftCoin came back on their old genesis blocks, but their original 2013 blocks were lost, so the revived chains started again from block 1.'],
      ['Why do Scrypt coins die?', 'Mostly for lack of hashrate. A small chain mined alone can be attacked cheaply or simply stops when miners leave. Merge mining with Litecoin is what keeps today\'s small Scrypt coins alive.'],
    ],
    body: () => (
      <>
        <p class="lead">
          For every Scrypt coin still producing blocks, dozens are gone. Some were attacked, some abandoned, some sued out of existence, and a few switched to other algorithms. These are the ones that shaped the family.
        </p>
        <h2>The founders that failed (2011)</h2>
        <h3>Tenebrix</h3>
        <p>
          Announced on 26 September 2011 as the first Scrypt coin, CPU-friendly and GPU-hostile, with an admitted premine of about 7 million coins. It was relaunched on Litecoin's code at the end of October 2011, but the premine never stopped costing it trust, and its code was last updated in May 2013.
        </p>
        <h3>Fairbrix</h3>
        <p>
          Charlie Lee relaunched a Tenebrix spinoff without the premine on 2 October 2011. It had too little hashrate, and someone with far more rewrote its chain within a day. Two days later he locked in his last checkpoint and turned to the project that worked: Litecoin, launched on 7 October.
        </p>
        <h2>The lost 2013 chains</h2>
        <p>Four 2013 coins are mined again today, but only one kept its history.</p>
        <ul>
          <li>Luckycoin stalled at block 81,743 in November 2013. In August 2024 a community team restarted it from a 2013 backup at block 81,744, so its original blocks survive.</li>
          <li>Bellscoin, Billy Markus's coin from November 2013, died around late 2014. The 2023 revival mined a new block 1 on the old genesis block; the 2013 blocks are gone.</li>
          <li>Junkcoin, from May 2013 with an openly declared 1 million JKC premine, faded in the following years. Its 2024 revival also restarted from block 1.</li>
          <li>CraftCoin, a 2013 currency for Minecraft servers, stopped being tracked by mining sites in June 2014 and was relaunched from its genesis block in December 2024.</li>
        </ul>
        <h2>Gone for good</h2>
        <ul>
          <li>Coinye (January 2014): a Scrypt coin built around Kanye West's name. His lawyers sued over the trademark and the developers abandoned it within weeks.</li>
          <li>Franko (May 2013): a fast 30-second Scrypt coin, retired from mining trackers in 2017.</li>
          <li>Infinitecoin (June 2013): a Litecoin fork with 30-second blocks and a supply of about 90.6 billion coins, now gone from mining trackers.</li>
          <li>Megacoin (June 2013): a 42 million coin Scrypt chain that is still online but effectively dormant, with almost no trading.</li>
        </ul>
        <h2>Coins that left Scrypt</h2>
        <p>Not every exit was a death. Some coins switched algorithms when Scrypt ASICs arrived in 2014.</p>
        <ul>
          <li>Feathercoin moved to NeoScrypt in October 2014, at block 432,000.</li>
          <li>Elacoin moved to an adaptive Scrypt-N in September 2014.</li>
          <li>Anoncoin, launched in June 2013 with built-in I2P support, hard forked to the GOST hash at block 871,111 in 2018.</li>
          <li>Verge, one of whose five algorithms is Scrypt, plans to switch to proof of stake at block 9,780,000, expected in early 2027.</li>
        </ul>
        <h2>The lesson</h2>
        <p>
          A proof of work chain is only as alive as the hashrate behind it. Almost every Scrypt coin still running today survives because Litecoin pools merge-mine it, and the <a href="/pools">pool watch</a> shows which of them still have that support. Even that can change: in July 2026 F2Pool closed its public pools for four small coins.
        </p>
        <p class="muted small">
          Sources: the original bitcointalk announcements, project code on GitHub, chain data and mining trackers; a few details (Coinye's lawsuit, when Bellscoin and Junkcoin went quiet) come from press reports. ScryptScan is independent and not affiliated with any of these projects.
        </p>
      </>
    ),
  };
}

export function otherScryptGuide(): Guide {
  const rows: [string, string, string, string][] = [
    ['DigiByte (DGB)', 'January 2014', 'One of five algorithms since block 145,000', '15-second blocks shared across the algorithms. Scrypt miners can mine DigiByte directly, but not merge-mine it.'],
    ['Verge (XVG)', 'October 2014', 'One of five algorithms', 'The proof of work subsidy has run out, so miners earn fees only; a switch to proof of stake is planned at block 9,780,000.'],
    ['Auroracoin (AUR)', 'January 2014', 'One of five algorithms since block 225,000', "Iceland's 2014 airdrop coin, still producing blocks."],
    ['FLO (Florincoin)', 'June 2013', 'Scrypt only', '40-second blocks, used for data publishing; still producing blocks.'],
    ['Worldcoin (WDC)', '2013', 'Scrypt only', 'Still producing blocks. Not related to the newer Worldcoin (WLD) token.'],
    ['Novacoin (NVC)', 'February 2013', 'Scrypt proof of work plus proof of stake', 'Still producing blocks and releasing software.'],
    ['Viacoin (VIA)', 'July 2014', 'Scrypt with AuxPoW, chain ID 0x0056', 'Still releasing software; block production looked irregular in December 2026.'],
    ['Myriad (XMY)', '2014', 'One of five algorithms, AuxPoW chain ID 0x005a', 'Development quiet since 2021.'],
  ];
  return {
    slug: 'other-scrypt-chains',
    title: 'Scrypt chains beyond Litecoin merge mining',
    seoTitle: 'Other Scrypt Coins: DigiByte, Verge, FLO and More',
    description: 'Scrypt proof of work chains that are not merge-mined with Litecoin: DigiByte, Verge, Auroracoin, FLO, Worldcoin, Novacoin, Viacoin and Myriad, and which ones left Scrypt.',
    blurb: 'DigiByte, Verge, FLO and the other Scrypt chains outside the merge-mining family.',
    related: ['scrypt-coins', 'dead-scrypt-coins'],
    faq: [
      ['Can I mine DigiByte with a Litecoin miner?', 'Yes. Scrypt is one of DigiByte\'s five algorithms, so a Scrypt ASIC can mine it directly. It cannot merge-mine DigiByte with Litecoin, because DigiByte does not accept AuxPoW, so the hashrate goes to one or the other.'],
      ['Which Scrypt coins are not on this list?', 'Feathercoin (NeoScrypt since 2014), Syscoin (SHA-256) and Monacoin (Lyra2REv2) are often listed as Scrypt coins but no longer use it, and never did in the last two cases.'],
    ],
    body: () => (
      <>
        <p class="lead">
          The merge-mining family around Litecoin is the biggest group of Scrypt chains, but not the only one. These chains also use Scrypt proof of work, alone or alongside other algorithms, without being merge-mined with Litecoin.
        </p>
        <div class="table-wrap">
          <table class="tbl sc-coins">
            <thead>
              <tr>
                <th>Chain</th>
                <th>Since</th>
                <th>Scrypt role</th>
                <th>Notes</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(([n, since, role, note]) => (
                <tr>
                  <td>{n}</td>
                  <td class="nowrap">{since}</td>
                  <td>{role}</td>
                  <td>{note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p class="muted small">Checked against each project's code and public block explorers in December 2026.</p>
        <h2>Multi-algorithm chains</h2>
        <p>
          DigiByte, Verge, Auroracoin and Myriad split their blocks between several algorithms so no single kind of hardware dominates. For a Scrypt miner that means a share of the blocks, not all of them: DigiByte aims for an even split, and in a December 2026 sample of its last 1,010 blocks Scrypt found 101, about 10%.
        </p>
        <h2>Small Scrypt-only chains still running</h2>
        <p>
          GoldCoin, Catcoin, NewYorkCoin, Smileycoin, e-Gulden, Mooncoin, SexCoin, Bitmark, VirtaCoin and Canada eCoin were all still producing blocks in December 2026. Most are small, mined alone, and so more exposed to hashrate attacks than the merge-mined coins.
        </p>
        <h2>Often listed, but not Scrypt</h2>
        <ul>
          <li>Feathercoin switched to NeoScrypt in October 2014.</li>
          <li>Syscoin is merge-mined with Bitcoin on SHA-256.</li>
          <li>Monacoin uses Lyra2REv2.</li>
        </ul>
        <p>
          For the chains that do merge-mine with Litecoin, see the <a href="/learn/scrypt-coins">Scrypt coins directory</a>, the <a href="/merge-mining">merge-mining dashboard</a> and the <a href="/auxpow-chain-ids">AuxPoW chain ID registry</a>. Coins that stopped altogether are in the <a href="/learn/dead-scrypt-coins">Scrypt coin graveyard</a>.
        </p>
        <p class="muted small">ScryptScan is independent and not affiliated with any of these projects.</p>
      </>
    ),
  };
}
