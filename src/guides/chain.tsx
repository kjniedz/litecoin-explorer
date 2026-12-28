// The seven guides every chain site carries, written once and filled with that chain's parameters
// from facts.ts. Chain-specific paragraphs branch on the facts (SegWit or not, fixed tail reward or
// halvings, inscriptions, MWEB) so each site reads as its own guide, not a template.
import type { Child } from 'hono/jsx';
import { FACTS, type ChainFacts, type GuideChain } from './facts';
import type { Guide } from './types';

const num = (n: number) => n.toLocaleString('en-US');

function SubsidyTable(props: { f: ChainFacts }) {
  return (
    <div class="table-wrap">
      <table class="tbl">
        <thead>
          <tr>
            <th>Block heights</th>
            <th>Reward per block</th>
          </tr>
        </thead>
        <tbody>
          {props.f.subsidy.map(([h, r]) => (
            <tr>
              <td class="num">{h}</td>
              <td>{r}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function AddrTable(props: { f: ChainFacts }) {
  return (
    <div class="table-wrap">
      <table class="tbl">
        <thead>
          <tr>
            <th>Starts with</th>
            <th>Type</th>
            <th>What it is</th>
          </tr>
        </thead>
        <tbody>
          {props.f.addr.map((a) => (
            <tr>
              <td class="mono nowrap">{a.start}</td>
              <td class="nowrap">{a.name}</td>
              <td>{a.text}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Where on this site to look for big holders and big moves. */
function whereToLook(f: ChainFacts): Child {
  const items: Child[] = [];
  if (f.has.richList) items.push(<li><a href="/rich-list">Rich list</a>: the largest {f.ticker} addresses ranked by balance{f.has.labels ? ', with owner labels' : ''} and their recent change.</li>);
  if (f.has.whales) items.push(<li><a href="/whales">Whale alerts</a>: every transaction moving at least {f.whale}, with the labelled sender and receiver.</li>);
  if (f.has.flows) items.push(<li><a href="/flows">Exchange flows</a>: daily {f.ticker} moving into and out of labelled exchange wallets.</li>);
  if (f.has.topTxs) items.push(<li><a href="/top-txs">Largest transactions</a>: the biggest {f.name} transactions of the last 24 hours and 7 days.</li>);
  if (f.has.labels) items.push(<li><a href="/labels">Address labels</a>: the open registry of exchange, pool, fund and project wallets.</li>);
  if (f.has.miners) items.push(<li><a href="/miners">Miners</a>: which payout addresses find {f.name} blocks.</li>);
  return <ul>{items}</ul>;
}

/** Pages that only exist on the hub (data-root sends them there from a chain domain). */
const HUB_PATHS = new Set(['/merge-mining', '/calculator', '/tracker']);

function Related(props: { links: [string, string][] }) {
  return (
    <p class="muted small">
      {props.links.map(([href, text], i) => (
        <>
          {i ? ' · ' : ''}
          {HUB_PATHS.has(href) ? (
            <a href={href} data-root>
              {text}
            </a>
          ) : (
            <a href={href}>{text}</a>
          )}
        </>
      ))}
    </p>
  );
}

// ---------- 1. reading a transaction ----------

function readTx(f: ChainFacts): Guide {
  const conf = f.blockMinutes === 1 ? 'about a minute' : `about ${f.blockMinutes} minutes`;
  return {
    slug: 'how-to-read-a-transaction',
    title: `How to read a ${f.name} transaction`,
    seoTitle: `How to Read a ${f.name} Transaction on a Block Explorer`,
    description: `What every field on a ${f.name} transaction page means: inputs, outputs, change, fees, confirmations and block height, explained with how ${f.site} shows them.`,
    blurb: `Inputs, outputs, change, fee and confirmations, field by field.`,
    related: ['address-types', 'fees', 'exchange-deposits'],
    body: () => (
      <>
        <p class="lead">
          A {f.name} transaction is a short signed message that spends earlier outputs and creates new ones. Once you know the handful of fields that matter, any transaction page on {f.site} or any other explorer reads the same way.
        </p>
        <h2>What the explorer shows</h2>
        <p>
          {f.site} reads the public {f.name} blockchain and shows every block, transaction and address on it. Nothing here is private to the explorer: the same data is on every full node. What the explorer adds is organization{f.has.labels ? ', community labels for known wallets such as exchanges and pools,' : ''} and history, so a raw transaction becomes something you can check in a few seconds.
        </p>
        <h2>The transaction id</h2>
        <p>
          The 64-character hex string at the top is the txid, the double SHA-256 hash of the transaction. It is how wallets, exchanges and support desks refer to a payment. Paste it into the search box to open the page. If an exchange gives you a txid that {f.site} cannot find, check that it is a {f.name} txid and not one from a different network.
        </p>
        <h2>Inputs: where the coins came from</h2>
        <p>
          {f.name} works like Bitcoin: there are no account balances on chain, only unspent transaction outputs (UTXOs). Each input points to an output of an earlier transaction and proves the right to spend it with a signature. The explorer shows the address and amount of that earlier output, so you can see whose coins are being spent. A wallet usually combines several small inputs to pay one larger amount, which is why a simple payment can show many inputs from the same address.
        </p>
        <p>
          The first transaction of every block is the coinbase. It has no real inputs: it creates the block reward out of nothing and pays it to the miner or pool.{f.id === 'ltc' ? '' : ` On ${f.name} that coinbase also carries the merge-mining proof linking the block to a Litecoin block header.`}
        </p>
        <h2>Outputs: where the coins went</h2>
        <p>
          Outputs are the new coins the transaction creates, each locked to an address. An input must be spent in full, so most payments have two outputs: the amount sent to the recipient and the change returned to the sender. Change usually goes back to a fresh address of the same wallet, so a two-output transaction rarely means two different people were paid. A common hint: the round number is the payment and the odd remainder is the change.
        </p>
        <h2>Fee</h2>
        <p>
          The fee is not written anywhere in the transaction. It is simply the total of the inputs minus the total of the outputs, and the miner who includes the transaction keeps it. {f.feeModel} The explorer shows both the total fee and the rate, so you can compare it with what other transactions in the same block paid. The <a href="/learn/fees">fees guide</a> explains how to pick a rate.
        </p>
        <h2>Confirmations and block height</h2>
        <p>
          An unconfirmed transaction sits in the mempool, waiting for a miner. Once it is in a block, the explorer shows the block height and time, and the confirmation count: one for the block that holds it, plus one for every block mined on top. {f.name} targets one block every {f.blockMinutes === 1 ? 'minute' : `${f.blockMinutes} minutes`} ({num(f.blocksPerDay)} blocks a day), so each confirmation takes {conf} on average. Every new block makes the transaction harder to reverse, which is why exchanges wait for several before crediting a deposit.
        </p>
        <h2>Size{f.segwit ? ', weight' : ''} and other details</h2>
        <p>
          {f.segwit
            ? `The size in bytes, the weight and the virtual size (weight divided by four) describe how much block space the transaction used. SegWit inputs put their signatures in the witness, which counts at a quarter of its bytes, so the virtual size is what fees are priced on.`
            : `The size in bytes is how much block space the transaction used. ${f.name} has no SegWit, so the raw size is what the fee is priced on, and every extra input adds roughly 150 bytes.`}{' '}
          Lock time and sequence numbers are rarely set by normal wallets; a non-zero lock time means the transaction could not be mined before that height or time.
        </p>
        {f.has.mweb ? (
          <>
            <h2>MWEB peg-ins and peg-outs</h2>
            <p>
              Some Litecoin transactions move coins into or out of the MimbleWimble Extension Block. A peg-in output shows a special script instead of an address and the coins then disappear from public view; a peg-out shows coins leaving MWEB in the HogEx transaction at the end of the block. The <a href="/learn/mweb">MWEB guide</a> explains what can and cannot be seen.
            </p>
          </>
        ) : null}
        {f.has.inscriptions ? (
          <>
            <h2>Inscriptions inside transactions</h2>
            <p>
              Some {f.name} transactions carry an inscription: a file written into the input data and assigned to the first output. {f.site} shows the inscription on its own page and on the holder address. The <a href="/learn/inscriptions">inscriptions guide</a> covers how they work.
            </p>
          </>
        ) : null}
        <h2>A quick checklist</h2>
        <ul>
          <li>Right network: the address formats match {f.name} (see <a href="/learn/address-types">address types</a>).</li>
          <li>Right recipient: one output pays the address you expected, with the amount you expected.</li>
          <li>Confirmed: a block height is shown and the confirmation count is going up.</li>
          <li>Fee rate: in line with other transactions in the same block.</li>
        </ul>
        <Related links={[['/blocks', `Latest ${f.name} blocks`], ['/mempool', 'Mempool'], ['/learn', `All ${f.name} guides`]]} />
      </>
    ),
  };
}

// ---------- 2. address types ----------

function addressTypes(f: ChainFacts): Guide {
  return {
    slug: 'address-types',
    title: `${f.name} address types and formats`,
    seoTitle: `${f.name} Address Types: What Each Prefix Means`,
    description: `Every ${f.name} address format and what its first characters mean: ${f.addr.map((a) => a.start).join(', ')}. Which ones exchanges accept and how to avoid sending to the wrong chain.`,
    blurb: `What ${f.addr.map((a) => a.start).slice(0, 3).join(', ')} and the other prefixes mean.`,
    related: ['how-to-read-a-transaction', 'exchange-deposits', 'fees'],
    body: () => (
      <>
        <p class="lead">
          A {f.name} address is an encoding of a locking script: who can spend the coins and how. The first characters tell you the script type, and they are the quickest way to check you have a {f.name} address and not one from a look-alike chain.
        </p>
        <h2>The formats</h2>
        <AddrTable f={f} />
        <h2>How the prefix is decided</h2>
        <p>
          Base58 addresses start with a version byte that each chain picks in its consensus code. {f.name} uses byte {f.addr[0].start === 'L' ? '48' : f.id === 'doge' || f.id === 'dingo' ? '30' : f.id === 'pep' ? '56' : '25'} for single-key addresses, which is why they start with {f.addr[0].start}. The rest of the address is the hash of the public key or script plus a four byte checksum, so a mistyped character is almost always caught by the wallet before anything is sent.
        </p>
        {f.segwit ? (
          <p>
            SegWit addresses use bech32 (and bech32m for Taproot) instead of base58. They start with a human readable part that names the chain, then the separator 1. They are case insensitive, avoid look-alike characters, and their checksum can point to the exact position of a typo. Because witness data is discounted, spending from them costs less.
          </p>
        ) : (
          <p>
            {f.name} has no SegWit, so there are no bech32 addresses. Every address is base58 and either a single-key (P2PKH) or script (P2SH) address. Exchanges that accept {f.ticker} accept both, though a few still reject script addresses for withdrawals.
          </p>
        )}
        <h2>Shared prefixes across the Scrypt chains</h2>
        <p>
          Many Scrypt coins are forks of Litecoin or Dogecoin and kept their version bytes. Dogecoin and Dingocoin use the same byte for normal addresses, so the same D address exists on both chains, controlled by the same key. Bellscoin script addresses also start with D, and Dogecoin, Pepecoin and Dingocoin all share A and 9 for script addresses. An address that looks valid is not proof of the network.
        </p>
        <p>
          {f.site} only reads the {f.name} chain. If an address shows no activity here, it may belong to a sibling chain; the <a href="/" data-root>ScryptScan</a> search checks every chain in the family at once.
        </p>
        <h2>Which one should you use?</h2>
        <ul>
          {f.segwit ? <li>Receiving from an exchange or another person: a native SegWit address ({f.addr.find((a) => a.name.startsWith('Native'))?.start}) is cheapest to spend from later and widely accepted.</li> : <li>Receiving: the standard {f.addr[0].start} address from any {f.name} wallet works everywhere.</li>}
          <li>Shared custody: a script address (multisig) needs the agreed number of keys to spend.</li>
          <li>Old paper wallets and exchange accounts: legacy addresses stay valid forever; nothing forces you to move.</li>
          {f.has.mweb ? <li>Privacy: an ltcmweb1 address keeps the amount and the next owner off the public chain.</li> : null}
        </ul>
        <h2>Checking an address before you send</h2>
        <p>
          Wallets verify the checksum, so a random typo is rejected. What a checksum cannot catch is a valid address for the wrong network or the wrong person. Before a large payment, compare the first and last six characters with what the recipient sent you through a second channel, and search the address here: an exchange deposit address usually shows a history of many incoming payments, while a brand new address shows none. Both are normal, but the answer should match what you expect.
        </p>
        <h2>Reusing addresses</h2>
        <p>
          Nothing stops you from receiving many payments on one address, but every payment to it is publicly linked. Wallets create a new receiving address each time to keep payments apart, and the old ones keep working. If you publish an address for donations, expect anyone to see every gift it receives and every coin it spends.
        </p>
        <h2>What an address page tells you</h2>
        <p>
          The address page on {f.site} shows the current balance, the total received and sent, the number of transactions and every transaction in order{f.has.richList ? ', plus its rank on the rich list when it holds enough to be listed' : ''}{f.has.labels ? ' and any community label naming its owner' : ''}. An address is reusable, but a wallet normally generates a fresh one for every payment, so one person usually owns many.
        </p>
        <Related links={[['/learn/how-to-read-a-transaction', 'How to read a transaction'], ['/learn/exchange-deposits', 'Exchange deposit FAQ'], ['/learn', `All ${f.name} guides`]]} />
      </>
    ),
  };
}

// ---------- 3. fees ----------

function fees(f: ChainFacts): Guide {
  return {
    slug: 'fees',
    title: `${f.name} transaction fees explained`,
    seoTitle: `${f.name} Fees: How ${f.ticker} Transaction Fees Work`,
    description: `How ${f.name} fees are calculated, the minimum fee nodes relay, what a normal ${f.ticker} payment costs and how to get a stuck transaction confirmed.`,
    blurb: `How fees are priced, the minimums, and what to do when a payment is stuck.`,
    related: ['how-to-read-a-transaction', 'exchange-deposits', 'mining'],
    body: () => (
      <>
        <p class="lead">
          Every {f.name} transaction pays a small fee to the miner who includes it. The fee is not a percentage of the amount: it depends only on how much block space the transaction takes and how quickly you want it confirmed.
        </p>
        <h2>How the fee is calculated</h2>
        <p>
          {f.feeModel} The fee itself is implicit: the inputs add up to more than the outputs and the miner collects the difference. So a transaction moving one million {f.ticker} and one moving one {f.ticker} pay the same fee if they have the same shape.
        </p>
        <p>
          Size grows with the number of inputs and outputs. A wallet that has received many small payments has to spend many inputs to send one large amount, and pays more for it. {f.segwit ? 'SegWit inputs are cheaper because their signatures count at a quarter of their bytes.' : `${f.name} has no SegWit discount, so the only way to pay less is to spend fewer inputs.`}
        </p>
        <h2>The defaults in the node software</h2>
        <ul>
          {f.feeDefaults.map((t) => (
            <li>{t}</li>
          ))}
        </ul>
        <p>
          These are relay and wallet policies, not consensus rules: a miner may include anything, but transactions below the relay minimum usually never reach a miner because nodes will not pass them on.
        </p>
        <h2>Choosing a fee</h2>
        <p>
          Miners fill blocks with the highest paying transactions first. When blocks have spare room, the minimum fee confirms in the next block. When there is a backlog, transactions at the bottom wait. {f.name} produces a block every {f.blockMinutes === 1 ? 'minute' : `${f.blockMinutes} minutes`}, so backlogs on this chain usually clear quickly. The <a href="/mempool">mempool page</a> shows what is waiting right now{f.id === 'ltc' ? ', the projected next blocks and the fee rate needed to get into each' : ''}.
        </p>
        <h2>A transaction is stuck</h2>
        <ul>
          <li>Wait. A transaction that relayed will usually confirm once demand drops, and nodes forget unconfirmed transactions after about two weeks, which returns the coins to your wallet.</li>
          {f.id === 'ltc' || f.id === 'bells' ? <li>Replace it. If your wallet marked it replaceable (RBF), send a replacement paying a higher fee.</li> : null}
          <li>Child pays for parent. Spend the unconfirmed change output with a high fee; miners take both to collect the combined fee.</li>
          <li>Check it relayed at all. If the explorer cannot find the txid, the transaction never left your wallet, often because its fee was below the relay minimum.</li>
        </ul>
        <h2>Paying less over time</h2>
        <p>
          The cheapest habit is consolidation: when fees are at the minimum, send many small outputs from your own wallet to yourself in one transaction. You pay for those inputs once, at the lowest rate, instead of again every time you make a payment. Businesses that pay many people at once save the same way by batching several outputs into one transaction, which is why exchange withdrawals often share a txid.
        </p>
        <h2>Exchange withdrawal fees are different</h2>
        <p>
          The withdrawal fee an exchange charges is its own price, set by the exchange. It is usually far higher than the network fee it actually pays, because exchanges batch many withdrawals into one transaction. You can see the real network fee on the transaction page once the withdrawal is broadcast.
        </p>
        <h2>Where fees go</h2>
        <p>
          Fees go to the miner of the block, on top of the block subsidy. {f.yearly ? `With a fixed subsidy of ${f.subsidy[f.subsidy.length - 1][1].replace(', forever', '')} per block, fees are a small part of ${f.name} miner income.` : 'As the Litecoin subsidy halves every four years, fees become a larger share of what keeps miners securing the chain.'} See the <a href="/learn/mining">mining guide</a> for the rest of miner income.
        </p>
        <Related links={[['/mempool', 'Mempool and fees'], ['/learn/how-to-read-a-transaction', 'How to read a transaction'], ['/learn', `All ${f.name} guides`]]} />
      </>
    ),
  };
}

// ---------- 4. supply ----------

function supply(f: ChainFacts): Guide {
  const halving = f.id === 'ltc';
  return {
    slug: halving ? 'halving-and-supply' : 'supply-and-emission',
    title: halving ? 'Litecoin halving and supply schedule' : `${f.name} supply and block reward schedule`,
    seoTitle: halving ? 'Litecoin Halving and Supply: Every Halving Height' : f.id === 'doge' ? 'Does Dogecoin Halve? DOGE Supply and Reward Schedule' : `${f.name} Supply: ${f.ticker} Block Reward Schedule`,
    description: halving
      ? 'Litecoin halves its block reward every 840,000 blocks: 50, 25, 12.5, 6.25 and next 3.125 LTC at block 3,360,000. The full schedule and why supply approaches 84 million LTC.'
      : `${f.name} block reward by height, from launch to the permanent ${f.subsidy[f.subsidy.length - 1][1].replace(', forever', '')} per block, how many ${f.ticker} are created each year and why there is no cap.`,
    blurb: halving ? 'Every halving height, the 84 million limit and the next halving.' : `The reward by block height and how many ${f.ticker} are created each year.`,
    related: ['mining', 'fees', 'how-to-read-a-transaction'],
    faq: halving
      ? [
          ['When is the next Litecoin halving?', 'At block 3,360,000, when the reward drops from 6.25 LTC to 3.125 LTC. At 2.5 minutes per block that is expected in mid 2027; the exact date depends on how fast blocks arrive.'],
          ['How many Litecoin will ever exist?', 'Just under 84 million LTC. The subsidy halves every 840,000 blocks, so the total approaches 84 million without reaching it.'],
          ['How often does Litecoin halve?', 'Every 840,000 blocks, which is about every four years at the 2.5 minute block target.'],
        ]
      : [
          [`Does ${f.name} have a halving?`, f.id === 'bells' ? 'Not in the Bitcoin sense. Bellscoin stepped its random rewards down at blocks 129,600, 259,200 and 518,400; since block 518,400 every block pays 2 BELLS, forever.' : `Its reward halved every 100,000 blocks early on, but since block 600,000 every block pays a flat ${f.subsidy[f.subsidy.length - 1][1].replace(', forever', '')}. There are no more halvings.`],
          [`Is there a maximum supply of ${f.ticker}?`, `No. ${f.name} has a permanent fixed block reward, so new coins are created forever at about ${f.yearly} a year.`],
          [`Is ${f.name} inflationary?`, `Yes, but at a falling rate: the number of new coins per year is fixed while the supply keeps growing, so the percentage drops every year.`],
        ],
    body: () => (
      <>
        <p class="lead">
          {halving
            ? 'Litecoin creates new coins with every block and cuts that amount in half every 840,000 blocks. The schedule is fixed in the consensus code, so anyone can work out exactly how many LTC will exist at any height.'
            : `${f.name} creates new coins with every block. The amount is set by the consensus code, so the supply at any height is known in advance.`}
        </p>
        <h2>The reward by block height</h2>
        <SubsidyTable f={f} />
        <p class="muted small">From the block subsidy function in the {f.name} Core source code. The reward a miner actually receives is this subsidy plus the fees of the transactions in the block.</p>
        <h2>{halving ? 'The 84 million limit' : 'No cap, a fixed tail'}</h2>
        <p>{f.supply}</p>
        {halving ? (
          <>
            <p>
              Halvings so far: block 840,000 (August 2015, 50 to 25 LTC), block 1,680,000 (August 2019, 25 to 12.5 LTC) and block 2,520,000 (August 2023, 12.5 to 6.25 LTC). The next is at block 3,360,000, when the reward drops to 3.125 LTC. Each halving cuts new supply from {num(576 * 6.25)} LTC a day to {num(576 * 3.125)} LTC a day at the 576 block daily target.
            </p>
            <h2>Supply at each halving</h2>
            <p>
              Each era issues half the coins of the one before. By block 840,000 the chain had created 42 million LTC; by 1,680,000 about 63 million; by 2,520,000 about 73.5 million; and by block 3,360,000 it will reach about 78.75 million. The remaining 5.25 million LTC will take more than a century to issue. These are coins created by the schedule; the circulating figure is slightly lower because the 50 LTC genesis reward can never be spent and some coins are lost for good.
            </p>
            <h2>Why halvings matter</h2>
            <p>
              A halving does not change how Litecoin works for users. It halves the new coins miners earn, so miner revenue in LTC drops overnight while their costs do not. Less efficient hashrate tends to switch off around a halving, blocks slow for a few days until the next difficulty retarget, and fees become a larger share of income. For holders, halvings slow the rate at which new LTC reaches the market.
            </p>
            <h2>Coins that are not circulating</h2>
            <p>
              Supply counts every coin created, including coins sent to lost keys and coins held in MWEB. The <a href="/rich-list">rich list</a> shows where the visible supply sits, and the <a href="/mweb">MWEB page</a> shows how much LTC is held privately.
            </p>
          </>
        ) : (
          <>
            {f.id === 'doge' ? (
              <>
                <h2>Does Dogecoin halve?</h2>
                <p>
                  Not any more. In its first 14 months the Dogecoin reward halved every 100,000 blocks, with random rewards before block 145,000 and fixed rewards after. The plan in the original code was a hard limit around 100 billion DOGE, but the developers changed it before the last step so that mining would keep paying once the halvings ended. Since block 600,000 the reward has been 10,000 DOGE per block and it will stay there.
                </p>
              </>
            ) : null}
            <h2>Issuance in numbers</h2>
            <p>
              At the target of {num(f.blocksPerDay)} blocks a day, the permanent reward of {f.subsidy[f.subsidy.length - 1][1].replace(', forever', '')} adds {f.subsidy[f.subsidy.length - 1][1].replace(', forever', '').replace(/^([\d,.]+) .*$/, (_m, v: string) => num(Number(v.replace(/,/g, '')) * f.blocksPerDay))} {f.ticker} a day, {f.yearly} a year. Real issuance runs slightly above or below that, because blocks arrive a little faster when hashrate grows and slower when it drops, and difficulty only catches up afterwards. Fees are not new coins: they move existing {f.ticker} from senders to miners.
            </p>
            <h2>What a fixed reward means</h2>
            <p>
              A fixed number of new coins each year means the inflation rate falls over time. In the first year after the schedule ended it was relatively high; every year after, the same {f.yearly} is a smaller share of a larger supply. A permanent reward also means miners are always paid to secure the chain, rather than relying on fees alone once a cap is reached.
            </p>
            <p>
              Part of the supply is lost forever in wallets whose keys are gone, so the coins that can actually move are fewer than the coins created. {f.has.richList ? <>The <a href="/rich-list">rich list</a> shows how the visible supply is distributed between holders.</> : null}
            </p>
          </>
        )}
        <h2>Supply figures on price sites</h2>
        <p>
          Market data sites publish a circulating supply for {f.ticker}, and their numbers often differ by a few percent. Some count every coin created, some subtract coins they consider lost or locked, and some update less often than the chain moves. The schedule above is the one number that is not open to interpretation: it is what every node enforces.
        </p>
        <h2>How the explorer checks the schedule</h2>
        <p>
          The coinbase transaction of every block shows exactly what the miner claimed. Open any block on <a href="/blocks">the blocks page</a> and its first transaction: the outputs equal the subsidy for that height plus the fees in the block. A block claiming more would be rejected by every node.
        </p>
        <Related links={[['/learn/mining', 'Mining and merge mining'], ['/blocks', 'Latest blocks'], ['/learn', `All ${f.name} guides`]]} />
      </>
    ),
  };
}

// ---------- 5. mining ----------

function mining(f: ChainFacts): Guide {
  const parent = f.id === 'ltc';
  return {
    slug: 'mining',
    title: parent ? 'Litecoin mining and merge mining' : `${f.name} mining and merge mining`,
    seoTitle: parent ? 'Litecoin Mining and Merge Mining Explained' : `${f.name} Mining: How ${f.ticker} Is Merge-Mined`,
    description: parent
      ? 'How Litecoin mining works: Scrypt, difficulty every 2,016 blocks, pools, and how Litecoin miners earn Dogecoin, Bellscoin, Pepecoin and Dingocoin at the same time.'
      : `How ${f.name} is mined: Scrypt proof of work, merge mining with Litecoin since block ${f.auxpow.match(/block ([\d,]+)/)?.[1] ?? 'activation'}, difficulty, and how to tell which pool found a block.`,
    blurb: parent ? 'Scrypt, pools, difficulty and earning the aux coins at no extra cost.' : `Scrypt proof of work and merge mining with Litecoin.`,
    related: ['halving-and-supply', 'supply-and-emission', 'fees', 'how-to-read-a-transaction'],
    body: () => (
      <>
        <p class="lead">
          {f.name} is secured by proof of work with the Scrypt hash function. Miners race to find a block header whose hash is below a target; the winner earns the block reward and the fees.{parent ? '' : ` Today nearly all of that work comes from Litecoin miners, through merge mining.`}
        </p>
        <h2>Scrypt</h2>
        <p>
          Scrypt was chosen by Litecoin in 2011 because it needs memory as well as computation, which was meant to keep mining on consumer hardware. Dedicated Scrypt ASICs arrived in 2014 and now do all meaningful mining. Every chain in this family uses Scrypt, which is what makes merge mining between them possible.
        </p>
        <h2>Difficulty and block time</h2>
        <p>
          {f.difficulty} The target spacing is {f.blockMinutes === 1 ? 'one minute' : `${f.blockMinutes} minutes`}, or {num(f.blocksPerDay)} blocks a day. If hashrate rises, blocks come faster until the next retarget raises difficulty; if it falls, blocks slow until difficulty drops.
        </p>
        <h2>Merge mining</h2>
        <p>{f.auxpow}</p>
        <p>
          Merge mining (auxiliary proof of work, AuxPoW) works because a hash that meets the Litecoin target, or the much easier target of an aux chain, can prove work for both. The pool commits to a hash of each aux block in the Litecoin coinbase. When a share meets an aux chain's difficulty, the pool submits the Litecoin header, the coinbase and a Merkle proof to that chain, and earns its reward. No extra power is spent: the same hashes are checked against every chain.
        </p>
        {parent ? (
          <p>
            For a Litecoin miner this means extra income for free: Dogecoin often pays as much as Litecoin itself, and the smaller chains add a little more. The pool decides which aux coins it mines and how it pays them, so the choice of pool matters. The hub's <a href="/merge-mining" data-root>merge-mining dashboard</a> and <a href="/calculator" data-root>calculator</a> show what each chain pays today.
          </p>
        ) : (
          <p>
            For {f.name} it means security borrowed from the Litecoin network: attacking the chain requires a share of Litecoin-scale Scrypt hashrate rather than whatever a standalone {f.name} network could attract. The flip side is that a few large Litecoin pools find most blocks.
          </p>
        )}
        <h2>Hardware</h2>
        <p>
          Scrypt mining today means dedicated ASIC machines rated in megahashes or gigahashes per second, drawing from a few hundred watts to several kilowatts. Graphics cards and CPUs still work but earn far less than their power costs. What decides profit is the machine's efficiency (joules per megahash), the price of electricity and the combined value of every coin the pool pays for the same work.
        </p>
        <h2>Pools</h2>
        <p>
          Almost all miners join a pool, which splits the reward by contributed work so payouts are steady. Pools differ in fees and in what they do with aux coins: some pay every merge-mined coin to an address you set, some credit an exchange account, and some convert everything into one coin. Coins a pool mines for you with no payout address set may be forfeited, so check its settings.
        </p>
        <h2>Seeing who mined a block</h2>
        <p>
          The coinbase transaction of each block pays the pool or miner and often carries a text tag. {parent ? <>The <a href="/mining">mining page</a> ranks pools by blocks found, and <a href="/graphs/dominance">pool dominance</a> shows how that share changes over time.</> : f.has.miners ? <>The <a href="/miners">miners page</a> ranks the payout addresses that found {f.name} blocks over the last 7 and 30 days.</> : null}
        </p>
        <h2>Mining revenue</h2>
        <p>
          A miner's expected coins per day are hashrate divided by (difficulty times 2^32), times 86,400 seconds, times the block reward. Luck, pool fees, stale shares and price all move the real result. The <a href="/calculator" data-root>merge-mining calculator</a> runs this for every chain at live difficulty and price.
        </p>
        <Related links={[[parent ? '/mining' : '/blocks', parent ? 'Litecoin mining dashboard' : `Latest ${f.name} blocks`], ['/merge-mining', 'Merge-mining dashboard'], ['/learn', `All ${f.name} guides`]]} />
      </>
    ),
  };
}

// ---------- 6. whales ----------

function whales(f: ChainFacts): Guide {
  return {
    slug: 'whales',
    title: `How to spot ${f.name} whales`,
    seoTitle: `${f.name} Whales: How to Track Big ${f.ticker} Holders`,
    description: `How to find and follow the largest ${f.name} holders and transfers: the rich list, big transactions, change outputs, exchange wallets and what a whale move does and does not mean.`,
    blurb: `Find the largest holders and transfers and read what they mean.`,
    related: ['exchange-deposits', 'how-to-read-a-transaction', 'address-types'],
    body: () => (
      <>
        <p class="lead">
          A whale is an address or owner holding a large share of a coin. On {f.name} every balance and transfer is public, so you can follow the biggest holders yourself. The trick is knowing which big numbers are real moves and which are just wallets shuffling their own coins.
        </p>
        <h2>Where to look on {f.site}</h2>
        {whereToLook(f)}
        <h2>The biggest addresses are rarely one person</h2>
        <p>
          The top of any rich list is dominated by exchanges. A single exchange cold wallet can hold the coins of millions of customers, so it looks like a whale but behaves like a bank vault. {f.has.labels ? 'Labels on the rich list name the known exchange, custodian and fund wallets, so the unlabelled addresses are where individual whales hide.' : 'Large addresses that receive many small deposits and send a few large withdrawals are usually exchanges, even without a label.'}
        </p>
        <h2>Reading a big transaction</h2>
        <p>
          A transaction that moves a huge amount is not necessarily a transfer between people. Because inputs are spent in full, a wallet that holds 10 million coins in one output and pays 1,000 to someone shows 10 million in and roughly 10 million out, almost all of it change. Look at the outputs: if one output goes back to the sending wallet (or to a new address that later behaves like it), only the other outputs actually moved.
        </p>
        <ul>
          <li>Exchange to exchange: often rebalancing between hot and cold wallets of the same company.</li>
          <li>Unknown to exchange: a possible deposit to sell, though it can also be collateral or a custody move.</li>
          <li>Exchange to unknown: a withdrawal to self custody, often read as holding rather than selling.</li>
          <li>Unknown to unknown: a holder reorganizing wallets, an OTC trade or a payment you cannot classify without more context.</li>
        </ul>
        <h2>Dormant coins waking up</h2>
        <p>
          Coins that have not moved for years attract attention when they do. Old outputs from the early days of {f.name} can belong to early miners or to lost wallets, so a spend from an old address is worth watching. The address page shows when an address was first and last active.
        </p>
        <h2>Following a whale over time</h2>
        <p>
          {f.has.richList
            ? `The rich list keeps daily snapshots, so each address shows its balance change over 24 hours, 7 days and 30 days. A steady climb in an unlabelled address is accumulation; sudden drops followed by deposits to labelled exchange addresses suggest selling.`
            : `Bookmark the addresses you care about and check their history page: every transaction is listed newest first with the balance after it.`}{' '}
          Remember that a careful whale spreads coins over many addresses, so one address shrinking may only mean coins moved to another address of the same owner.
        </p>
        <h2>Building your own watch list</h2>
        <p>
          Pick a handful of addresses that matter to you: the largest unlabelled holders, a project treasury, an exchange cold wallet. Check their pages regularly{f.has.whales ? ', or follow the whale alert feed, which lists every large move as it is mined' : ''}. The free {f.site} API returns the same data as JSON, so a short script can alert you when a balance changes. Look for patterns over weeks rather than reacting to one transaction.
        </p>
        <h2>What whale watching cannot tell you</h2>
        <p>
          On-chain data shows movement, not intent. A deposit to an exchange may be sold, lent or simply stored. Labels are community submitted and can be wrong. Treat whale alerts as one signal among many, and never as financial advice.
        </p>
        <Related links={[[f.has.richList ? '/rich-list' : '/top-txs', f.has.richList ? `${f.name} rich list` : `Largest ${f.name} transactions`], ['/learn/exchange-deposits', 'Exchange deposit FAQ'], ['/learn', `All ${f.name} guides`]]} />
      </>
    ),
  };
}

// ---------- 7. exchange deposits ----------

function deposits(f: ChainFacts): Guide {
  const faq: [string, string][] = [
    [`Why has my ${f.ticker} deposit not arrived?`, `Most often it is still confirming. Open the txid on ${f.site}: if it shows fewer confirmations than your exchange requires, wait. If it has plenty and the exchange still shows nothing, contact the exchange with the txid.`],
    ['How many confirmations do exchanges need?', `Each exchange sets its own number and shows it on the deposit page. ${f.name} makes a block every ${f.blockMinutes === 1 ? 'minute' : `${f.blockMinutes} minutes`}, so you can estimate the wait from the count.`],
    ['The explorer cannot find my txid. What now?', `The transaction was never broadcast to the ${f.name} network, or it was sent on another chain. Check the network the sender used and ask them for the txid of the withdrawal.`],
    [`Can I send ${f.ticker} from a different network?`, `No. Coins must be sent on the ${f.name} network to a ${f.name} address. Sending a wrapped token on another chain to a ${f.ticker} deposit address usually means a manual recovery by the exchange, if it is possible at all.`],
    ['Can a confirmed transaction be reversed?', 'No. Once confirmed, only the receiver can send the coins back. That is why you should double check the address and send a small test amount first for large transfers.'],
    ['Do I need a memo or tag?', `Not for ${f.name} itself: deposits are identified by address. If your exchange shows a memo for ${f.ticker}, follow its instructions exactly.`],
  ];
  return {
    slug: 'exchange-deposits',
    title: `${f.name} exchange deposits: FAQ`,
    seoTitle: `${f.ticker} Deposit Not Showing? ${f.name} Exchange Deposit FAQ`,
    description: `Why a ${f.name} deposit to an exchange has not arrived, how to check it with the txid, confirmations, wrong network sends and what to tell support.`,
    blurb: 'Deposit not showing, confirmations, wrong network and what to tell support.',
    related: ['how-to-read-a-transaction', 'fees', 'address-types'],
    faq,
    body: () => (
      <>
        <p class="lead">
          Most worries about a missing {f.ticker} deposit can be settled in a minute with the transaction id. Here is how to check where your coins are, what the exchange is waiting for and when to contact support.
        </p>
        <h2>Step 1: get the txid</h2>
        <p>
          The sending wallet or exchange shows a transaction id (txid) for every withdrawal, a 64-character hex string. Paste it into the search box on {f.site}. If you only have the deposit address, search for that instead and look for the incoming transaction.
        </p>
        <h2>Step 2: read the status</h2>
        <ul>
          <li>Not found: the transaction was never broadcast on {f.name}. The sender has not sent it yet, or sent it on another network.</li>
          <li>Unconfirmed: it is in the mempool waiting for a block. Check its fee rate against the <a href="/mempool">mempool</a>; a very low fee can wait a long time.</li>
          <li>Confirmed: it is in a block. Compare the confirmation count with what your exchange requires.</li>
        </ul>
        <h2>Step 3: check the output</h2>
        <p>
          On the transaction page, find the output paying your deposit address and confirm the amount. If the address differs from the one your exchange shows now, you may have used an old deposit address: many exchanges still credit old addresses, but some rotate them. Support will ask for the txid and the address.
        </p>
        <h2>Confirmations</h2>
        <p>
          Exchanges credit a deposit after a set number of confirmations to protect against chain reorganizations. {f.name} targets one block every {f.blockMinutes === 1 ? 'minute' : `${f.blockMinutes} minutes`}, so the wait is roughly that times the number required. Blocks are random, so a few slow blocks in a row are normal.
        </p>
        <h2>Wrong network</h2>
        <p>
          Many exchanges offer {f.ticker} withdrawals on several networks, including wrapped tokens on other chains. Only the {f.name} network can deliver to a {f.name} address. Because several Scrypt chains share address prefixes (see <a href="/learn/address-types">address types</a>), an address that looks right is not proof that the sender used the right chain. If the txid shows on another chain's explorer, the coins went there: only the receiving exchange can recover them, and only if it controls the same key on that chain.
        </p>
        <h2>Large or first-time transfers</h2>
        <p>
          Send a small test amount first, wait for it to be credited, then send the rest. Paste addresses instead of typing them, and check the first and last characters after pasting: clipboard malware that swaps addresses exists.
        </p>
        <Related links={[['/learn/how-to-read-a-transaction', 'How to read a transaction'], ['/learn/fees', `${f.name} fees`], ['/learn', `All ${f.name} guides`]]} />
      </>
    ),
  };
}

/** The seven core guides for one chain, in hub order. */
export function chainGuides(id: GuideChain): Guide[] {
  const f = FACTS[id];
  return [readTx(f), addressTypes(f), fees(f), supply(f), mining(f), whales(f), deposits(f)];
}
