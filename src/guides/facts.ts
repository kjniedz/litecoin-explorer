// Chain parameters the guides quote. Every number here comes from the chain's own consensus code
// (checked 2026-12-27) or from this repo's address and coin config:
//   Litecoin   litecoin-project/litecoin src/chainparams.cpp, validation.cpp, policy/policy.h, wallet/wallet.h
//   Dogecoin   dogecoin/dogecoin src/dogecoin.cpp (GetDogecoinBlockSubsidy), chainparams.cpp, policy/policy.h
//   Bellscoin  BellsChain/bellscoin src/validation.cpp (GetBlockSubsidy), kernel/chainparams.cpp, policy/policy.h
//   Pepecoin   pepecoinppc/pepecoin src/pepecoin.cpp (GetPepecoinBlockSubsidy), chainparams.cpp, doc/FAQ.md
//   Dingocoin  dingocoin/dingocoin src/dingocoin.cpp (GetDingocoinBlockSubsidy), chainparams.cpp, policy/policy.h
// Change a number here only after checking it against that source.
export type GuideChain = 'ltc' | 'doge' | 'bells' | 'pep' | 'dingo';

export interface AddrType {
  start: string; // what the address starts with
  name: string;
  text: string;
}

export interface ChainFacts {
  id: GuideChain;
  name: string;
  ticker: string;
  site: string;
  /** Smallest unit name (1e-8 of a coin). */
  unit: string;
  blockMinutes: number;
  /** Blocks per day at the target spacing. */
  blocksPerDay: number;
  addr: AddrType[];
  segwit: boolean;
  /** How the fee is priced, in one sentence. */
  feeModel: string;
  /** Node relay and wallet defaults, from policy.h / wallet.h. */
  feeDefaults: string[];
  /** Block subsidy schedule rows: [blocks, reward]. */
  subsidy: [string, string][];
  /** One paragraph on supply: cap or tail emission. */
  supply: string;
  /** Coins issued per year once the schedule is final. */
  yearly?: string;
  difficulty: string;
  /** AuxPoW (merge mining) facts. */
  auxpow: string;
  /** Pages this site has, used for "where to look" links. */
  has: { richList: boolean; labels: boolean; whales: boolean; flows: boolean; topTxs: boolean; miners: boolean; stats: boolean; charts: boolean; mempool: boolean; inscriptions: boolean; mweb: boolean };
  /** Threshold the site calls a whale move, in coins (txs at or above it are indexed). */
  whale: string;
}

export const FACTS: Record<GuideChain, ChainFacts> = {
  ltc: {
    id: 'ltc',
    name: 'Litecoin',
    ticker: 'LTC',
    site: 'LitecoinScan',
    unit: 'litoshi',
    blockMinutes: 2.5,
    blocksPerDay: 576,
    addr: [
      { start: 'L', name: 'Legacy (P2PKH)', text: 'The original single-key address, version byte 48. Every wallet and exchange accepts it, but it pays the highest fees because its signatures are not segregated witness data.' },
      { start: 'M', name: 'Script hash (P2SH)', text: 'Version byte 50. Used for multisig and for wrapped SegWit (P2SH-P2WPKH) from older wallets. Litecoin originally shared the Bitcoin 3 prefix for P2SH; old 3 addresses are still valid and mean the same script type.' },
      { start: 'ltc1q', name: 'Native SegWit (bech32)', text: 'Witness version 0 addresses (P2WPKH and P2WSH). Lower fees than legacy, lowercase only and protected by a checksum that catches typos.' },
      { start: 'ltc1p', name: 'Taproot (bech32m)', text: 'Witness version 1 addresses, enabled by the Taproot soft fork (BIPs 340 to 342). Support varies by wallet and exchange.' },
      { start: 'ltcmweb1', name: 'MWEB stealth address', text: 'Addresses for the MimbleWimble Extension Block. Coins sent to one disappear from public view: the explorer can show the peg-in, never the balance.' },
    ],
    segwit: true,
    feeModel: 'Litecoin fees are priced per virtual byte (vbyte) of transaction size, in litoshi per vbyte. One litoshi is 0.00000001 LTC.',
    feeDefaults: [
      'Litecoin Core relays transactions paying at least 1 litoshi per vbyte (DEFAULT_MIN_RELAY_TX_FEE of 1,000 litoshi per 1,000 vbytes).',
      'The Litecoin Core wallet will not create a transaction below 10 litoshi per vbyte by default (DEFAULT_TRANSACTION_MINFEE of 10,000 litoshi per 1,000 vbytes).',
      'A typical one-input, two-output native SegWit payment is about 141 vbytes, so at 10 litoshi per vbyte it costs about 0.0000141 LTC.',
    ],
    subsidy: [
      ['0 to 839,999', '50 LTC'],
      ['840,000 to 1,679,999', '25 LTC'],
      ['1,680,000 to 2,519,999', '12.5 LTC'],
      ['2,520,000 to 3,359,999', '6.25 LTC'],
      ['3,360,000 to 4,199,999', '3.125 LTC'],
      ['4,200,000 onward', 'halves again every 840,000 blocks'],
    ],
    supply: 'The subsidy halves every 840,000 blocks (consensus.nSubsidyHalvingInterval), about every four years at 2.5 minutes per block. Summed over every halving the total approaches 84 million LTC, four times the Bitcoin limit.',
    difficulty: 'Difficulty retargets every 2,016 blocks (a 3.5 day target timespan) to keep blocks 2.5 minutes apart on average.',
    auxpow: 'Litecoin is the parent chain in Scrypt merge mining. It does not accept AuxPoW itself; instead pools put the hashes of Dogecoin, Bellscoin, Pepecoin, Dingocoin and other aux blocks into the Litecoin coinbase, so the same work counts on every chain.',
    has: { richList: true, labels: true, whales: true, flows: true, topTxs: false, miners: false, stats: false, charts: true, mempool: true, inscriptions: false, mweb: true },
    whale: '1,000 LTC',
  },
  doge: {
    id: 'doge',
    name: 'Dogecoin',
    ticker: 'DOGE',
    site: 'DogecoinScan',
    unit: 'koinu',
    blockMinutes: 1,
    blocksPerDay: 1440,
    addr: [
      { start: 'D', name: 'Standard (P2PKH)', text: 'Version byte 30. Almost every Dogecoin address you will see, including exchange deposit addresses. Dingocoin uses the same version byte, so a D address alone does not prove which chain it belongs to.' },
      { start: 'A or 9', name: 'Script hash (P2SH)', text: 'Version byte 22. Used for multisig wallets and some custodial setups. Pepecoin and Dingocoin P2SH addresses share this prefix.' },
    ],
    segwit: false,
    feeModel: 'Dogecoin fees are priced per 1,000 bytes (kB) of transaction size, in DOGE per kB. Dogecoin has no SegWit, so the size is the raw serialized size. One koinu is 0.00000001 DOGE.',
    feeDefaults: [
      'Dogecoin Core recommends at least 0.01 DOGE per kB (RECOMMENDED_MIN_TX_FEE) and its wallet uses that as the default minimum fee.',
      'Nodes relay transactions down to 0.001 DOGE per kB (DEFAULT_MIN_RELAY_TX_FEE, a tenth of the recommended fee).',
      'Outputs under 0.01 DOGE count as dust (DEFAULT_DUST_LIMIT); creating them costs an extra fee and many nodes will not relay them.',
    ],
    subsidy: [
      ['0 to 99,999', 'random, 1 to 1,000,000 DOGE'],
      ['100,000 to 144,999', 'random, 1 to 500,000 DOGE'],
      ['145,000 to 199,999', '250,000 DOGE'],
      ['200,000 to 299,999', '125,000 DOGE'],
      ['300,000 to 399,999', '62,500 DOGE'],
      ['400,000 to 499,999', '31,250 DOGE'],
      ['500,000 to 599,999', '15,625 DOGE'],
      ['600,000 onward', '10,000 DOGE, forever'],
    ],
    supply: 'Dogecoin has no supply cap. Since block 600,000 (early 2015) every block creates exactly 10,000 DOGE, which at one block a minute is about 5.256 billion DOGE a year. The amount is fixed while the supply grows, so the inflation rate falls every year: a little under 4% in the mid 2020s and lower each year after.',
    yearly: '5.256 billion DOGE',
    difficulty: 'DigiShield retargets difficulty every block since block 145,000, which lets Dogecoin absorb hashrate swings from multipools within minutes.',
    auxpow: 'Dogecoin accepts merge-mined (AuxPoW) blocks since block 371,337 in September 2014, with chain ID 98. Almost all Dogecoin hashrate now comes from Litecoin pools that merge-mine both coins.',
    has: { richList: true, labels: true, whales: true, flows: true, topTxs: false, miners: false, stats: false, charts: false, mempool: true, inscriptions: false, mweb: false },
    whale: '10,000,000 DOGE',
  },
  bells: {
    id: 'bells',
    name: 'Bellscoin',
    ticker: 'BELLS',
    site: 'BellscoinScan',
    unit: 'base unit',
    blockMinutes: 1,
    blocksPerDay: 1440,
    addr: [
      { start: 'B', name: 'Legacy (P2PKH)', text: 'Version byte 25. The classic single-key address from the original Bellscoin client.' },
      { start: 'D', name: 'Script hash (P2SH)', text: 'Version byte 30, the same byte Dogecoin uses for its normal addresses. A Bellscoin D address is a script (often multisig or wrapped SegWit), not a Dogecoin address.' },
      { start: 'bel1q', name: 'Native SegWit (bech32)', text: 'Witness version 0 addresses with the bel human readable part. SegWit is active from block 144,000.' },
      { start: 'bel1p', name: 'Taproot (bech32m)', text: 'Witness version 1 addresses. Taproot was deployed with a minimum activation height of 188,000.' },
    ],
    segwit: true,
    feeModel: 'Bellscoin runs a modern Bitcoin Core based node, so fees are priced per virtual byte in base units (0.00000001 BELLS) per vbyte.',
    feeDefaults: [
      'Nodes relay transactions paying at least 1 base unit per vbyte (DEFAULT_MIN_RELAY_TX_FEE of 1,000 per 1,000 vbytes).',
      'The Bellscoin Core wallet defaults to a minimum of 10 base units per vbyte (DEFAULT_TRANSACTION_MINFEE of 10,000).',
    ],
    subsidy: [
      ['0 to 100', '2 BELLS'],
      ['101 to 129,599', 'random: 50 (50% of blocks), 100, 250, 500, 1,000 or 10,000 BELLS (1%)'],
      ['129,600 to 259,199', 'random: 25 (50%), 50, 125, 250, 500 or 5,000 BELLS (1%)'],
      ['144,000 to 144,999', '2 BELLS (the first 1,000 blocks after AuxPoW started)'],
      ['259,200 to 518,399', 'random: 5 (50%), 10, 25, 50 or 500 BELLS (1%), about 15.9 on average'],
      ['518,400 onward', '2 BELLS, forever'],
    ],
    supply: 'Bellscoin has no hard cap. Its schedule is one of the old 2013 style random rewards: each block drew from a table that paid a small reward half the time and a jackpot one time in a hundred. From block 518,400 (reached in 2025) the random tiers end and every block pays a flat 2 BELLS, about 1.05 million BELLS a year.',
    yearly: 'about 1,051,200 BELLS',
    difficulty: 'Bellscoin Core sets a 1 minute block target; difficulty follows the merge-mined hashrate from Litecoin pools.',
    auxpow: 'Bellscoin accepts merge-mined blocks from block 144,000, with AuxPoW chain ID 16. Blocks 144,000 to 144,999 paid only 2 BELLS so the switch to merge mining could not be farmed.',
    has: { richList: false, labels: false, whales: false, flows: false, topTxs: true, miners: true, stats: true, charts: false, mempool: true, inscriptions: true, mweb: false },
    whale: 'the largest transactions of the day',
  },
  pep: {
    id: 'pep',
    name: 'Pepecoin',
    ticker: 'PEP',
    site: 'PepecoinScan',
    unit: 'base unit',
    blockMinutes: 1,
    blocksPerDay: 1440,
    addr: [
      { start: 'P', name: 'Standard (P2PKH)', text: 'Version byte 56. The normal Pepecoin address for wallets and exchanges.' },
      { start: 'A or 9', name: 'Script hash (P2SH)', text: 'Version byte 22, shared with Dogecoin and Dingocoin script addresses. Used for multisig wallets.' },
    ],
    segwit: false,
    feeModel: 'Pepecoin is a Dogecoin Core fork, so fees are priced per 1,000 bytes of raw transaction size, in PEP per kB.',
    feeDefaults: [
      'Pepecoin Core recommends at least 0.01 PEP per kB (RECOMMENDED_MIN_TX_FEE) and relays down to 0.001 PEP per kB.',
      'Outputs under 0.01 PEP count as dust (DEFAULT_DUST_LIMIT).',
    ],
    subsidy: [
      ['0 to 99,999', '500,000 PEP'],
      ['100,000 to 199,999', '250,000 PEP'],
      ['200,000 to 299,999', '125,000 PEP'],
      ['300,000 to 399,999', '62,500 PEP'],
      ['400,000 to 499,999', '31,250 PEP'],
      ['500,000 to 599,999', '15,625 PEP'],
      ['600,000 onward', '10,000 PEP, forever'],
    ],
    supply: 'Pepecoin copied the Dogecoin schedule without the random start: the reward halved every 100,000 blocks from 500,000 PEP, which issued about 100 billion PEP in the first 600,000 blocks. From block 600,000 (reached in 2025) every block pays a flat 10,000 PEP, about 5.256 billion PEP a year, and there is no cap.',
    yearly: '5.256 billion PEP',
    difficulty: 'DigiShield retargets every block from block 1,000.',
    auxpow: 'Pepecoin accepts merge-mined blocks from block 42,000, with AuxPoW chain ID 63.',
    has: { richList: true, labels: false, whales: false, flows: false, topTxs: true, miners: true, stats: true, charts: false, mempool: true, inscriptions: true, mweb: false },
    whale: 'the largest transactions of the day',
  },
  dingo: {
    id: 'dingo',
    name: 'Dingocoin',
    ticker: 'DINGO',
    site: 'DingocoinScan',
    unit: 'base unit',
    blockMinutes: 1,
    blocksPerDay: 1440,
    addr: [
      { start: 'D', name: 'Standard (P2PKH)', text: 'Version byte 30, exactly the same as Dogecoin. The same private key controls the same D address on both chains, so always check which network a D address was given for.' },
      { start: 'A or 9', name: 'Script hash (P2SH)', text: 'Version byte 22, also shared with Dogecoin and Pepecoin.' },
    ],
    segwit: false,
    feeModel: 'Dingocoin is a Dogecoin Core fork, so fees are priced per 1,000 bytes of raw transaction size, in DINGO per kB.',
    feeDefaults: [
      'Dingocoin Core recommends at least 1 DINGO per kB (RECOMMENDED_MIN_TX_FEE) and also relays from 1 DINGO per kB.',
      'The dust limit is 0.00001 DINGO (DEFAULT_DUST_LIMIT of 1,000 base units), far lower than Dogecoin.',
    ],
    subsidy: [
      ['0 to 4,999', 'random, 1 to 1,000,000 DINGO'],
      ['5,000 to 99,999', '500,000 DINGO'],
      ['100,000 to 199,999', '250,000 DINGO'],
      ['200,000 to 299,999', '125,000 DINGO'],
      ['300,000 to 399,999', '62,500 DINGO'],
      ['400,000 to 499,999', '31,250 DINGO'],
      ['500,000 to 599,999', '15,625 DINGO'],
      ['600,000 onward', '10,000 DINGO, forever'],
    ],
    supply: 'Dingocoin launched in 2021 with the Dogecoin code and schedule: random rewards for the first 5,000 blocks, then a fixed reward halving every 100,000 blocks. From block 600,000 every block pays a flat 10,000 DINGO, about 5.256 billion DINGO a year, with no cap.',
    yearly: '5.256 billion DINGO',
    difficulty: 'DigiShield retargets every block from block 5,000.',
    auxpow: 'Dingocoin accepts merge-mined blocks from block 7,500. It used AuxPoW chain ID 98 (the Dogecoin ID) until block 265,000 and chain ID 50 after, so the same work can no longer be submitted to both chains with one ID.',
    has: { richList: true, labels: false, whales: false, flows: false, topTxs: true, miners: true, stats: true, charts: false, mempool: true, inscriptions: false, mweb: false },
    whale: 'the largest transactions of the day',
  },
};
