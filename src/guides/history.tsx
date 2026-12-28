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
    related: ['scrypt-coins', 'what-is-merge-mining'],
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
          On 3 July 2026 F2Pool closed its Junkcoin, CraftCoin, Shibacoin and TrumPOW pools, and Binance Pool shut down entirely on 10 November 2026. As of December 2026 F2Pool merge-mines Dogecoin, Bellscoin, Pepecoin, Dingocoin, Luckycoin and the newest arrival, Soqucoin, alongside Litecoin. The lesson from fifteen years of Scrypt coins is simple: a chain lasts only as long as miners keep securing it.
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
