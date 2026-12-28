// Guides that only one site (or two) carries: MWEB on LitecoinScan, inscriptions on BellscoinScan and
// PepecoinScan, LitVM on LitVMScan, and the hub's merge mining primer and Scrypt coin directory.
import { FACTS } from './facts';
import type { Guide } from './types';

export function mwebGuide(): Guide {
  return {
    slug: 'mweb',
    title: 'Litecoin MWEB explained',
    seoTitle: 'Litecoin MWEB Explained: Private LTC Transactions',
    description: 'What MWEB (MimbleWimble Extension Blocks) is, how peg-ins and peg-outs work, what an explorer can and cannot see, and how to use ltcmweb1 addresses safely.',
    blurb: 'Private LTC with the MimbleWimble Extension Block: what is hidden and what is not.',
    related: ['address-types', 'how-to-read-a-transaction', 'fees'],
    faq: [
      ['Is MWEB mandatory?', 'No. MWEB is opt-in. Regular Litecoin addresses and transactions work exactly as before; only coins sent to an ltcmweb1 address enter MWEB.'],
      ['Can an explorer see my MWEB balance?', 'No. Amounts and owners inside MWEB are hidden. An explorer can only see coins entering (peg-in) and leaving (peg-out), the total held in MWEB, and kernel data such as fees.'],
      ['When did MWEB activate?', 'At Litecoin block 2,265,984 in May 2022, after miners signalled for the upgrade and it locked in at block 2,257,920.'],
    ],
    body: () => (
      <>
        <p class="lead">
          MWEB, the MimbleWimble Extension Block, is an optional privacy layer that runs alongside every Litecoin block. Coins inside it move with hidden amounts and no public addresses. It has been live since block 2,265,984 in May 2022.
        </p>
        <h2>Why an extension block</h2>
        <p>
          MimbleWimble is a different transaction format from the one Litecoin and Bitcoin use. Instead of changing the main chain, Litecoin added a second block that travels with each regular block and is validated by the same nodes. Upgraded nodes check both; old nodes still see a valid main chain, which is why MWEB could ship as a soft fork. It was specified in Litecoin Improvement Proposals LIP-0002, LIP-0003 and LIP-0004.
        </p>
        <h2>What is hidden</h2>
        <ul>
          <li>Amounts: every MWEB output is a Pedersen commitment. Nodes can check that inputs equal outputs plus fees without learning any amount.</li>
          <li>Addresses: MWEB uses stealth addresses (ltcmweb1). Each payment creates a one-time output that only the receiver can recognise, so the address you share never appears on chain.</li>
          <li>The link between transactions: spent outputs can be cut through, so the chain does not keep a full graph of who paid whom inside MWEB.</li>
        </ul>
        <h2>What stays public</h2>
        <ul>
          <li>Peg-ins: moving LTC from a normal address into MWEB is a regular transaction with a special peg-in output. The sending address and amount are public.</li>
          <li>Peg-outs: leaving MWEB pays a normal address in the HogEx (integrating) transaction at the end of the block. The receiving address and amount are public.</li>
          <li>The total: the HogEx output holds every coin in MWEB, so the total MWEB balance is always known, which is how {FACTS.ltc.site} shows it.</li>
          <li>Kernels: each MWEB transaction leaves a kernel with its fee and any peg-out, which proves it happened without revealing amounts.</li>
        </ul>
        <h2>How to read MWEB on LitecoinScan</h2>
        <p>
          The <a href="/mweb">MWEB page</a> shows coins held in MWEB over time, recent peg-ins and peg-outs by address, the largest flows and pending MWEB activity. A block page lists that block's peg-ins, peg-outs and kernel count. A transaction with a peg-in output shows the coins leaving public view; searching an ltcmweb1 address shows a notice instead of a balance, because there is nothing public to show.
        </p>
        <h2>Privacy tips</h2>
        <ul>
          <li>Amounts in, amounts out: pegging in 12.3456 LTC and pegging out 12.3456 LTC an hour later links the two. Leave coins in MWEB and pay from there.</li>
          <li>Timing: a peg-in followed immediately by a peg-out to an exchange tells observers the same story as a direct send.</li>
          <li>Wallet support: use a wallet with MWEB support, such as Litecoin Core 0.21.2 or later or another wallet that lists MWEB.</li>
          <li>Exchanges: most exchanges do not accept deposits from or withdrawals to ltcmweb1 addresses. Peg out to a normal address first.</li>
        </ul>
        <h2>Fees and limits</h2>
        <p>
          MWEB transactions pay fees by MWEB weight rather than by vbyte, and the extension block has its own weight limit, so heavy MWEB use does not crowd out regular transactions. Litecoin Core converts MWEB weight to an equivalent fee rate so wallets can price both together.
        </p>
        <p class="muted small">
          Related: <a href="/mweb">MWEB explorer</a> · <a href="/learn/address-types">Litecoin address types</a> · <a href="/learn">All Litecoin guides</a>
        </p>
      </>
    ),
  };
}

export function inscriptionsGuide(id: 'bells' | 'pep'): Guide {
  const f = FACTS[id];
  return {
    slug: 'inscriptions',
    title: `${f.name} inscriptions explained`,
    seoTitle: `${f.name} Inscriptions Explained: How ${f.ticker} NFTs Work`,
    description: `What ${f.name} inscriptions are, how inscription ids and numbers work, who owns an inscription, how transfers and collections work and how to avoid losing one by accident.`,
    blurb: `What inscriptions are, how ownership works and how not to spend one by accident.`,
    related: ['how-to-read-a-transaction', 'address-types', 'fees'],
    faq: [
      [`Where is a ${f.name} inscription stored?`, `On the ${f.name} blockchain itself, inside the transaction that created it. It does not depend on an outside server, though explorers and marketplaces use indexers to find and display it.`],
      ['Who owns an inscription?', 'Whoever controls the output it currently sits in. Sending that output to another address transfers the inscription.'],
      ['Can I lose an inscription?', 'Yes, if a wallet that does not track inscriptions spends the output as ordinary coins, for example as a fee input. Keep inscriptions in an inscription-aware wallet.'],
    ],
    body: () => (
      <>
        <p class="lead">
          An inscription is a file, such as an image, text or a small program, written permanently into a {f.name} transaction and tied to a specific output. Whoever holds that output holds the inscription. {f.site} shows inscriptions on their own pages, by holder address and by collection.
        </p>
        <h2>How an inscription is made</h2>
        <p>
          Inscribing takes two transactions. The first (commit) creates an output that commits to the data. The second (reveal) spends it and carries the file in its spending data, so the bytes are stored in the {f.name} blockchain forever. The inscription is then assigned to the first output of the reveal transaction. {f.name} {f.segwit ? 'supports SegWit, so the data can sit in the witness, where it costs a quarter of the fee of normal bytes.' : 'has no SegWit, so the data is pushed in the unlocking script of a script-hash spend and large files are split over several transactions.'}
        </p>
        <h2>Ids and numbers</h2>
        <p>
          Every inscription has an id made of the reveal txid, the letter i and an index, for example a 64-character txid followed by i0. The id never changes. Indexers also give each inscription a number in the order it was created, which is what you see as "Inscription #12,345". Numbers come from the indexer, so different indexers can disagree on edge cases; the id is the reliable reference.
        </p>
        <h2>Ownership and transfers</h2>
        <p>
          The node software does not know inscriptions exist: to {f.name} the inscribed output is just a small amount of {f.ticker}. Ownership is a convention followed by indexers: the inscription moves with that output. To transfer it, a wallet spends the output to the new owner's address. If a normal wallet spends it as change or fee, the inscription goes wherever the indexer's rules send it, often to the miner. That is why inscription holders keep them in dedicated wallets that lock inscribed outputs.
        </p>
        <h2>Content types</h2>
        <p>
          Most inscriptions are images (PNG, WebP, GIF, SVG) or text. Text inscriptions include token mints that follow JSON conventions agreed by the community; to the chain they are just text, and their balances are computed by off-chain indexers. HTML inscriptions can run code, so {f.site} shows them in a sandboxed frame.
        </p>
        <h2>Collections</h2>
        <p>
          A collection is a set of inscriptions that a creator or marketplace groups together. The grouping is metadata kept by indexers, not something the chain enforces. The <a href="/collections">collections page</a> lists known {f.name} collections with their supply and number of owners, and each collection page shows every item.
        </p>
        <h2>Fees and size</h2>
        <p>
          Inscribing costs normal {f.name} fees for the bytes written (see the <a href="/learn/fees">fees guide</a>). Bigger files cost more. Busy minting periods fill blocks and push fee rates up for everyone, which you can watch on the <a href="/mempool">mempool page</a>.
        </p>
        <h2>Finding inscriptions on {f.site}</h2>
        <ul>
          <li>Search an inscription id to open it directly.</li>
          <li>Open an address and choose its inscriptions to see everything it holds.</li>
          <li>The home page shows the latest inscriptions as they are created.</li>
        </ul>
        <p class="muted small">
          Inscription content is created by users and is not reviewed by {f.site}. Related: <a href="/collections">Collections</a> · <a href="/learn/how-to-read-a-transaction">How to read a transaction</a> · <a href="/learn">All {f.name} guides</a>
        </p>
      </>
    ),
  };
}

export function litvmGuide(): Guide {
  return {
    slug: 'what-is-litvm',
    title: 'What is LitVM?',
    seoTitle: 'What Is LitVM? The Litecoin Smart Contract Layer 2',
    description: 'LitVM is an EVM layer 2 for Litecoin with zkLTC as gas, rebuilt in late 2026 on Arbitrum Orbit. How it works, the zkLTC bridge, the LiteForge testnet and mainnet status.',
    blurb: 'The smart contract layer 2 for Litecoin, its zkLTC bridge and the testnet.',
    faq: [
      ['Is LitVM live?', 'LitVM runs a public testnet, LiteForge (chain ID 4441). Its mainnet chain ID and RPC had not been published when this guide was updated in December 2026, and testnet coins have no value.'],
      ['What is zkLTC?', 'The gas token of LitVM: a representation of LTC brought over from the Litecoin chain through the Charms bridge.'],
      ['What is LitVM built on?', 'Since LitVM V2 (October 2026) it is an Arbitrum Orbit chain running Nitro, settling on Ethereum, with Succinct for proving and Espresso for sequencing. The first design, shown in 2025, used Polygon CDK and BitcoinOS.'],
      ['Is LitVM part of Litecoin Core?', 'No. LitVM is a separate network. Litecoin itself does not change and does not need an upgrade for it.'],
    ],
    body: () => (
      <>
        <p class="lead">
          LitVM is a layer 2 network for Litecoin: a separate chain that runs Ethereum-style smart contracts and uses zkLTC, LTC brought over from Litecoin, to pay for gas. Its public testnet runs today; mainnet is still to come.
        </p>
        <h2>Why a layer 2</h2>
        <p>
          Litecoin's base layer deliberately keeps a small scripting language, like Bitcoin. That keeps it simple and robust but rules out general smart contracts such as lending markets, exchanges or tokens with complex rules. A layer 2 adds those on a separate chain while LTC stays the asset people use.
        </p>
        <h2>How it is built (LitVM V2)</h2>
        <p>
          According to the LitVM documentation, LitVM V2 is an Arbitrum Orbit chain that runs Arbitrum's Nitro execution engine and settles on Ethereum. Value travels from Litecoin through Charms, which issues zkLTC, then via Ethereum and Arbitrum to LitVM. Succinct provides the zero-knowledge proving and Espresso the sequencing. Because the chain is EVM compatible, MetaMask, Solidity contracts and the usual Ethereum tools work after adding the network.
        </p>
        <h2>How it got here</h2>
        <ul>
          <li>May to June 2025: Lunar Digital Assets presents LitVM at the Litecoin Summit, with the Litecoin Foundation's backing. The first design used Polygon's Chain Development Kit and the BitcoinOS bridge.</li>
          <li>April 2026: the public testnet, LiteForge, goes live.</li>
          <li>27 October 2026: LitVM V2 is announced, moving the chain to Arbitrum Orbit with Charms for the Litecoin link.</li>
          <li>11 November 2026: the testnet infrastructure moves from Caldera to Zeeve, keeping chain ID 4441 and zkLTC as gas.</li>
        </ul>
        <h2>zkLTC and the bridge</h2>
        <p>
          zkLTC is the gas token and the form LTC takes on LitVM. Moving back releases LTC on Litecoin. As with any bridge, the safety of the locked coins depends on how the bridge is built and who can act on it, so read the bridge documentation before moving real value.
        </p>
        <h2>The LiteForge testnet</h2>
        <p>
          LiteForge uses chain ID 4441 with zkLTC as gas; testnet zkLTC comes from the official faucet and has no value. <a href="/">LitVMScan</a> already reads it: <a href="/blocks">latest blocks</a>, and every block, transaction and address page, so the explorer is ready on mainnet day.
        </p>
        <h2>What LitVMScan shows</h2>
        <ul>
          <li>Blocks, transactions, addresses, token balances and contracts, today on testnet and from the first mainnet block.</li>
          <li>Later: bridge flows between Litecoin and LitVM, matched with the Litecoin side on LitecoinScan, plus the same free API and address labels as the rest of the ScryptScan family.</li>
        </ul>
        <h2>Staying safe before mainnet</h2>
        <ul>
          <li>Testnet coins have no value. Anyone selling testnet zkLTC or "early access" is not legitimate.</li>
          <li>Take network settings only from official LitVM documentation, never from links in direct messages.</li>
          <li>LitVMScan is independent and not affiliated with LitVM, the Litecoin Foundation or the bridge operators.</li>
        </ul>
        <p class="muted small">
          Related: <a href="/">LitVMScan</a> · <a href="/ltc/learn">Litecoin guides on LitecoinScan</a> · <a href="/ltc/learn/mweb">Litecoin MWEB explained</a>
        </p>
      </>
    ),
  };
}

export function mergeMiningGuide(): Guide {
  return {
    slug: 'what-is-merge-mining',
    title: 'What is merge mining?',
    seoTitle: 'What Is Merge Mining? AuxPoW and the Scrypt Coins',
    description: 'Merge mining (AuxPoW) lets one Scrypt miner earn Litecoin, Dogecoin, Bellscoin, Pepecoin and Dingocoin at once with no extra power. How it works, its history and its trade-offs.',
    blurb: 'How one Scrypt miner earns Litecoin, Dogecoin and the aux coins at once.',
    related: ['scrypt-coins', 'scrypt-history'],
    faq: [
      ['Does merge mining use more electricity?', 'No. The same hashes are checked against every chain, so a merge-mining rig uses exactly the power it would use mining Litecoin alone.'],
      ['Which coins are merge-mined with Litecoin?', 'Dogecoin is the largest. Bellscoin, Pepecoin, Dingocoin and several smaller Scrypt coins accept Litecoin merge-mined blocks too, depending on the pool.'],
      ['Is a merge-mined chain less secure?', 'Usually more secure than it would be alone, because attacking it needs a large share of the shared Scrypt hashrate. The trade-off is that a few large pools find most blocks on every chain at once.'],
    ],
    body: () => (
      <>
        <p class="lead">
          Merge mining lets one miner secure several blockchains with the same work. In the Scrypt world, Litecoin is the parent chain and Dogecoin, Bellscoin, Pepecoin, Dingocoin and others are auxiliary chains that accept Litecoin's proof of work as their own.
        </p>
        <h2>The problem it solves</h2>
        <p>
          A proof of work chain is only as secure as the hashrate it can attract. A small coin mined alone can be attacked by anyone who rents a fraction of the hashrate of a big coin using the same algorithm. Merge mining turns that around: the small chain borrows the security of the big one, and miners have no reason to choose between them.
        </p>
        <h2>How AuxPoW works</h2>
        <p>
          Auxiliary proof of work (AuxPoW) was first used by Namecoin with Bitcoin in 2011. The pool builds a Merkle tree of the block hashes of every aux chain it mines and puts the root into the coinbase transaction of the parent block. Then it hashes as usual. Each share is checked against every target:
        </p>
        <ul>
          <li>If it meets the Litecoin target, it is a Litecoin block.</li>
          <li>If it meets an aux chain's (usually much easier) target, the pool sends that chain the Litecoin header, the coinbase and the Merkle branch as proof. The aux chain checks that the work commits to its block and accepts it.</li>
        </ul>
        <p>
          Each aux chain has its own AuxPoW chain ID so that one piece of work cannot be counted twice on the same chain, and its own difficulty that adjusts to the hashrate merge-mining it.
        </p>
        <h2>History in the Scrypt family</h2>
        <ul>
          <li>Dogecoin: AuxPoW from block {'371,337'} in September 2014, chain ID 98. It ended a period when Dogecoin hashrate swung wildly with multipools, and today almost all Dogecoin hashrate comes through Litecoin pools.</li>
          <li>Dingocoin: AuxPoW from block 7,500. It used Dogecoin's chain ID 98 until block 265,000, then moved to its own ID 50.</li>
          <li>Pepecoin: AuxPoW from block 42,000, chain ID 63.</li>
          <li>Bellscoin: AuxPoW from block 144,000, chain ID 16, with the first 1,000 merge-mined blocks paying only 2 BELLS.</li>
        </ul>
        <p class="muted small">Heights and chain IDs from each chain's consensus code (chainparams.cpp).</p>
        <h2>What it means for miners</h2>
        <p>
          A Litecoin miner can collect several coins for the same electricity. The pool chooses which aux chains to mine and how to pay them: per-coin payout addresses, credit to an exchange account, or automatic conversion. Coins mined with no payout set can be forfeited, so the pool settings matter as much as the hashrate. The <a href="/merge-mining">merge-mining dashboard</a> shows what each chain pays per unit of hashrate today, and the <a href="/calculator">calculator</a> runs your own numbers.
        </p>
        <h2>Trade-offs</h2>
        <ul>
          <li>Pool concentration: the same few pools find most blocks on every merge-mined chain, so a pool outage or policy change hits all of them at once.</li>
          <li>Dependence: an aux chain that loses support from the big pools loses most of its security overnight.</li>
          <li>Price signals: because the extra coins are free to mine, miners keep securing small chains even when their price is low, which is good for security and means hashrate says little about demand.</li>
        </ul>
        <h2>Explore each chain</h2>
        <p>
          Every chain in the family has its own explorer here: <a href="/ltc">LitecoinScan</a>, <a href="/doge">DogecoinScan</a>, <a href="/bells">BellscoinScan</a>, <a href="/pep">PepecoinScan</a> and <a href="/dingo">DingocoinScan</a>, each with a guide to how that chain is mined.
        </p>
      </>
    ),
  };
}

export function scryptCoinsGuide(): Guide {
  const rows: [string, string, string, string, string][] = [
    ['/ltc', 'Litecoin', 'LTC', '2.5 min', 'Parent chain; reward halves every 840,000 blocks toward 84 million LTC. MWEB privacy since 2022.'],
    ['/doge', 'Dogecoin', 'DOGE', '1 min', 'Merge-mined since block 371,337 (2014). Fixed 10,000 DOGE per block, no cap.'],
    ['/bells', 'Bellscoin', 'BELLS', '1 min', 'Merge-mined since block 144,000. Random rewards ended at block 518,400; now 2 BELLS per block. Inscriptions.'],
    ['/pep', 'Pepecoin', 'PEP', '1 min', 'Merge-mined since block 42,000. Fixed 10,000 PEP per block since block 600,000. Inscriptions.'],
    ['/dingo', 'Dingocoin', 'DINGO', '1 min', 'Merge-mined since block 7,500. Fixed 10,000 DINGO per block since block 600,000.'],
  ];
  return {
    slug: 'scrypt-coins',
    title: 'Scrypt coins directory',
    seoTitle: 'Scrypt Coins Directory: Litecoin and Merge-Mined Chains',
    description: 'The main Scrypt proof of work coins in one table: Litecoin, Dogecoin, Bellscoin, Pepecoin and Dingocoin, with block time, reward schedule, merge-mining start and explorer links.',
    blurb: 'Litecoin and the chains merge-mined with it, side by side.',
    related: ['what-is-merge-mining', 'scrypt-history', 'other-scrypt-chains'],
    body: () => (
      <>
        <p class="lead">
          Scrypt is the proof of work algorithm Litecoin introduced in 2011. A family of coins grew around it, and today most of them are merge-mined with Litecoin. Here are the chains ScryptScan runs explorers for, with the parameters that set them apart.
        </p>
        <div class="table-wrap">
          <table class="tbl sc-coins">
            <thead>
              <tr>
                <th>Coin</th>
                <th>Ticker</th>
                <th>Block time</th>
                <th>Notes</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(([href, name, t, bt, note]) => (
                <tr>
                  <td>
                    <a href={href}>{name}</a>
                  </td>
                  <td class="mono">{t}</td>
                  <td class="nowrap">{bt}</td>
                  <td>{note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p class="muted small">Parameters from each chain's consensus code, checked December 2026.</p>
        <h2>Litecoin</h2>
        <p>
          Created by Charlie Lee in 2011 as a lighter companion to Bitcoin: four times the block rate, four times the supply and Scrypt instead of SHA-256. It is the parent chain for merge mining and the largest Scrypt network by hashrate. Since 2022 it has an optional privacy layer, MWEB. Explorer: <a href="/ltc">LitecoinScan</a>.
        </p>
        <h2>Dogecoin</h2>
        <p>
          Launched in December 2013 as a joke and became one of the most widely held coins. Billy Markus built it from his own Bellscoin code, which descends from Luckycoin, Junkcoin and Litecoin, with random block rewards, then moved to fixed rewards and, from block 600,000, a permanent 10,000 DOGE per block. Explorer: <a href="/doge">DogecoinScan</a>.
        </p>
        <h2>Bellscoin</h2>
        <p>
          One of the 2013 Scrypt coins, named after the currency in Animal Crossing. Its modern client is based on recent Bitcoin Core code with SegWit and Taproot, and it is popular for inscriptions. Explorer: <a href="/bells">BellscoinScan</a>.
        </p>
        <h2>Pepecoin</h2>
        <p>
          A Dogecoin Core fork with the Dogecoin reward schedule minus the random start: 500,000 PEP per block halving every 100,000 blocks, then 10,000 PEP forever from block 600,000. Explorer: <a href="/pep">PepecoinScan</a>.
        </p>
        <h2>Dingocoin</h2>
        <p>
          A 2021 Dogecoin Core fork that kept the Dogecoin address format, so D addresses look the same on both chains. Explorer: <a href="/dingo">DingocoinScan</a>.
        </p>
        <h2>Using this directory</h2>
        <p>
          Each explorer link goes to a site that reads that chain directly: blocks, transactions, addresses and, where the data exists, rich lists and the largest transfers. Every chain site also has its own guides, so you can check its reward schedule, address formats and fees in one place before you mine, buy or accept it.
        </p>
        <h2>Other merge-mined Scrypt coins</h2>
        <p>
          F2Pool also pays Luckycoin and, since December 2026, Soqucoin alongside Litecoin. Junkcoin, Shibacoin, TrumPOW and CraftCoin still accept merge-mined blocks but lost F2Pool's public pools in July 2026 (the <a href="/pools">pool watch</a> shows who still mines them). Scrypt chains outside this family, such as DigiByte, are in <a href="/learn/other-scrypt-chains">other Scrypt chains</a>. ScryptScan tracks their price and difficulty on the <a href="/merge-mining">merge-mining dashboard</a> but does not run explorers for them.
        </p>
        <h2>How these chains relate</h2>
        <p>
          The family tree is short. Litecoin forked Bitcoin. The 2013 code runs from Litecoin to Junkcoin to Luckycoin to Bellscoin to Dogecoin, and Pepecoin and Dingocoin forked Dogecoin Core. Bellscoin later moved to a modern Bitcoin Core base. The <a href="/learn/scrypt-history">history of the Scrypt coins</a> has the dates. Shared ancestry is why their address formats overlap, why their explorers look alike and why one Scrypt ASIC can mine all of them at once. Each is still a separate chain with its own nodes, coins and history: coins never move between them on their own.
        </p>
        <h2>And LitVM</h2>
        <p>
          LitVM is not a Scrypt coin but a smart contract layer 2 for Litecoin, with zkLTC as gas. <a href="/litvm">LitVMScan</a> tracks its testnet and will index mainnet.
        </p>
        <p class="muted small">
          ScryptScan is independent and not affiliated with any of these projects. Related: <a href="/learn/what-is-merge-mining">What is merge mining?</a>
        </p>
      </>
    ),
  };
}
