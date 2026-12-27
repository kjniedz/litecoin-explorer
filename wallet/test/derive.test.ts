// Derivation test vectors (BIP39 "abandon ... about"). Run: npm run wallet:test
import { deriveFromSeed, deriveAt, detectAddress, parseXpub, branchesFromXpub, encodeAddress } from '../src/derive';
import { CHAINS } from '../src/chains';
const M = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const L = CHAINS.ltc;
const btc = { ...L, p2pkh: 0, p2sh: [5], hrp: 'bc' } as any;
declare const process: { exitCode?: number };
const chk = (name: string, got: string, want: string) => (got !== want && (process.exitCode = 1), console.log(got === want ? 'OK  ' : 'FAIL', name, got, want === got ? '' : 'want ' + want));
let b = deriveFromSeed({ mnemonic: M, passphrase: '', chain: 'ltc', items: [{ path: "m/44'/2'/0'/0", enc: 'p2pkh' }, { path: "m/49'/2'/0'/0", enc: 'p2sh-p2wpkh' }, { path: "m/84'/2'/0'/0", enc: 'p2wpkh' }, { path: "m/86'/0'/0'/0", enc: 'p2tr' }, { path: "m/84'/0'/0'/0", enc: 'p2wpkh' }, { path: "m/44'/0'/0'/0", enc: 'p2pkh' }] });
chk('LTC BIP44', deriveAt(b[0], 0, 0, L).address, 'LUWPbpM43E2p7ZSh8cyTBEkvpHmr3cB8Ez');
chk('LTC BIP49', deriveAt(b[1], 1, 0, L).address, 'M7wtsL7wSHDBJVMWWhtQfTMSYYkyooAAXM');
chk('LTC BIP84', deriveAt(b[2], 2, 0, L).address, 'ltc1qjmxnz78nmc8nq77wuxh25n2es7rzm5c2rkk4wh');
chk('BTC BIP86', deriveAt(b[3], 3, 0, btc).address, 'bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr');
chk('BTC BIP84', deriveAt(b[4], 4, 0, btc).address, 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu');
chk('BTC BIP44', deriveAt(b[5], 5, 0, btc).address, '1LqBGSKuX5yYUonjxT5qGfpUsXKYYWeabA');
for (const a of ['LUWPbpM43E2p7ZSh8cyTBEkvpHmr3cB8Ez','M7wtsL7wSHDBJVMWWhtQfTMSYYkyooAAXM','ltc1qjmxnz78nmc8nq77wuxh25n2es7rzm5c2rkk4wh','DKw2aRR6bpqZkVinW7VPAKVKHUsChBeabw','BTYcomSvNrMNqhczbFxvx3Fvs6moQ1sypz','PnBFXec7tVQvndqktsVnkfJGwy63GFnwoo','3P14159f73E4gFr7JterCCQh9QjiTjiZrG']) { try { console.log(a, JSON.stringify(detectAddress(a))); } catch (e) { console.log(a, 'ERR', (e as Error).message); } }
// Nintondo preset BELLS
const n = deriveFromSeed({ mnemonic: M, passphrase: 'bells', chain: 'bells', items: [{ path: "m/44'/0'/0'/0", enc: 'p2pkh', includeSelf: true }, { path: "m/84'/0'/0'/0", enc: 'p2wpkh' }, { path: "m/86'/0'/0'/0", enc: 'p2tr' }] });
console.log('nintondo', deriveAt(n[0],0,-1,CHAINS.bells).address, deriveAt(n[0],0,0,CHAINS.bells).address, deriveAt(n[1],1,0,CHAINS.bells).address, deriveAt(n[2],2,0,CHAINS.bells).address);
for (const id of ['doge','pep','bells'] as const) { const c = CHAINS[id]; const x = deriveFromSeed({ mnemonic: M, passphrase: '', chain: id, items: [{ path: `m/44'/${c.coinType}'/0'/0`, enc: 'p2pkh' }] }); console.log(id, deriveAt(x[0],0,0,c).address); }
{ const x = deriveFromSeed({ mnemonic: M, passphrase: '', chain: 'doge', items: [{ path: "m/44'/3'/0'/0", enc: 'p2pkh' }] }); chk('DOGE BIP44', deriveAt(x[0], 0, 0, CHAINS.doge).address, 'DBus3bamQjgJULBJtYXpEzDWQRwF5iwxgC'); }
// xpub: BIP84 zpub test vector
const p = parseXpub('zpub6rFR7y4Q2AijBEqTUquhVz398htDFrtymD9xYYfG1m4wAcvPhXNfE3EfH1r1ADqtfSdVCToUG868RvUUkgDKf31mGDtKsAYz2oz2AGutZYs');
console.log(p.name, p.depth, deriveAt(branchesFromXpub(p, p.enc)[0], 0, 0, btc).address);
try { parseXpub('xprv9s21ZrQH143K3QTDL4LXw2F7HEK3wJUD2nW2nRk4stbPy6cq3jPPqjiChkVvvNKmPGJxWUtg6LnF5kejMRNNU3TGtRBeJgk33yuGBxrMPHi'); } catch (e) { console.log('xprv rejected:', (e as Error).message.slice(0,30)); }
