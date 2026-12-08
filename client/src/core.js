// Wallet core for the browser: configuration, chain reads, the encrypted keystore, and signing with both keys.
import { createPublicClient, http, defineChain, encodeFunctionData, decodeErrorResult, decodeEventLog, formatUnits, parseUnits, isAddress, getAddress, toHex, hexToBytes, keccak256 } from 'viem';
import { entropyToMnemonic, mnemonicToEntropy, validateMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import { spendKey, signSpend, signVault, vaultCommitAt, setting, ACCOUNT_ABI, FACTORY_ABI, ERC20_ABI, falcon, wots } from '../../lib/account.js';
export { encodeFunctionData, formatUnits, parseUnits, isAddress, getAddress, toHex, hexToBytes, keccak256, setting, falcon, wots, ACCOUNT_ABI, FACTORY_ABI, ERC20_ABI };

export let cfg = null, pub = null;
export async function loadConfig() {
  cfg = await (await fetch('/api/config')).json();
  const chain = defineChain({ id: cfg.chainId, name: 'Elysium', nativeCurrency: { name: 'HYPE', symbol: 'HYPE', decimals: 18 }, rpcUrls: { default: { http: [cfg.rpc] } } });
  pub = createPublicClient({ chain, transport: http(cfg.rpc) }); return cfg;
}
export const read = (address, abi, functionName, args = []) => pub.readContract({ address, abi, functionName, args });
export const short = (a) => a ? a.slice(0, 6) + '…' + a.slice(-4) : '';
export const fmt = (wei, dec = 18, dp = 4) => { const s = formatUnits(BigInt(wei), dec), [i, f = ''] = s.split('.'); const t = f.slice(0, dp).replace(/0+$/, ''); return Number(i).toLocaleString('en-US') + (t ? '.' + t : ''); };
export const rand = (n) => crypto.getRandomValues(new Uint8Array(n));

// ---------------------------------------------------------------- vault phrase (24 words = 32 bytes)
export const phraseFromSeed = (seed32) => entropyToMnemonic(seed32, wordlist);
export function seedFromPhrase(phrase) {
  const p = phrase.trim().toLowerCase().split(/\s+/).join(' ');
  if (p.split(' ').length !== 24 || !validateMnemonic(p, wordlist)) throw new Error('That is not a valid 24-word vault phrase.');
  return mnemonicToEntropy(p, wordlist);
}

// ---------------------------------------------------------------- keystore: the spending secret, encrypted with the password
const KEY = 'talon.wallet.v1';
const b64 = (u) => btoa(String.fromCharCode(...u)), unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function aesKey(password, salt) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 310000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
export async function encryptSecret(secret, password) { const salt = rand(16), iv = rand(12); const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(password, salt), secret)); return { salt: b64(salt), iv: b64(iv), ct: b64(ct) }; }
export async function decryptSecret(enc, password) { try { return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(enc.iv) }, await aesKey(password, unb64(enc.salt)), unb64(enc.ct))); } catch { throw new Error('Wrong password.'); } }
export const stored = () => { try { const w = JSON.parse(localStorage.getItem(KEY) || 'null'); return w && cfg && w.factory === cfg.factory && w.chainId === cfg.chainId ? w : null; } catch { return null; } };
export const save = (w) => localStorage.setItem(KEY, JSON.stringify(w));
export const forget = () => localStorage.removeItem(KEY);

// ---------------------------------------------------------------- creating and restoring
export const ZERO_SALT = '0x' + '00'.repeat(32);
/** New wallet: a spending key (kept here, encrypted) and a vault seed (returned once as a phrase, never stored). */
export async function createWallet(password, dailyLimitWei) {
  const secret = rand(32), vaultSeed = rand(32), key = spendKey(secret), commit0 = vaultCommitAt(vaultSeed, 0);
  const address = await read(cfg.factory, FACTORY_ABI, 'predict', [key.hash, commit0, dailyLimitWei, ZERO_SALT]);
  const w = { v: 1, chainId: cfg.chainId, factory: cfg.factory, address, spendEnc: await encryptSecret(secret, password), spendKeyHash: key.hash, commit0, limit: dailyLimitWei.toString(), created: Date.now(), tokens: [] };
  return { wallet: w, key, phrase: phraseFromSeed(vaultSeed) };
}
export const createCalldata = (w) => encodeFunctionData({ abi: FACTORY_ABI, functionName: 'createAccount', args: [w.spendKeyHash, w.commit0, BigInt(w.limit), ZERO_SALT] });
export async function unlock(w, password) { return spendKey(await decryptSecret(w.spendEnc, password)); }
/** Find an account from its vault phrase alone. */
export async function findByPhrase(phrase) {
  const seed = seedFromPhrase(phrase), address = await read(cfg.factory, FACTORY_ABI, 'byVaultCommit', [vaultCommitAt(seed, 0)]);
  if (!address || /^0x0+$/.test(address)) throw new Error('No Talon account was created with this phrase on this network.');
  return { seed, address };
}

// ---------------------------------------------------------------- reading an account
export async function accountState(address, tokens = []) {
  const code = await pub.getCode({ address }), deployed = !!code && code.length > 2, balance = await pub.getBalance({ address });
  const s = { address, deployed, balance, tokens: [] };
  if (deployed) {
    const [nonce, vaultIndex, vaultCommit, dailyLimit, remaining, spendKeyHash] = await Promise.all(['nonce', 'vaultIndex', 'vaultCommit', 'dailyLimit', 'remainingToday', 'spendKeyHash'].map((f) => read(address, ACCOUNT_ABI, f)));
    Object.assign(s, { nonce, vaultIndex, vaultCommit, dailyLimit, remaining, spendKeyHash });
  }
  for (const t of tokens) {
    try { const bal = await read(t.address, ERC20_ABI, 'balanceOf', [address]); let daily = 0n, left = 0n;
      if (deployed) { daily = (await read(address, ACCOUNT_ABI, 'tokenLimits', [t.address]))[0]; left = await read(address, ACCOUNT_ABI, 'tokenRemainingToday', [t.address]); }
      s.tokens.push({ ...t, balance: bal, daily, left }); } catch {}
  }
  return s;
}
export async function tokenInfo(address) { const [symbol, decimals] = await Promise.all([read(address, ERC20_ABI, 'symbol'), read(address, ERC20_ABI, 'decimals')]); return { address: getAddress(address), symbol, decimals: Number(decimals) }; }

// ---------------------------------------------------------------- signing
export async function buildSpend(key, account, { to, value = 0n, data = '0x' }) {
  const nonce = await read(account, ACCOUNT_ABI, 'nonce');
  return signSpend(key, { chainId: cfg.chainId, account, nonce, to, value, data });
}
/** Sign with the vault's current one-time key. Refuses to sign a second, different message with the same key. */
export async function buildVault(vaultSeed, account, { to, value = 0n, data = '0x' }) {
  const [index, commit] = await Promise.all([read(account, ACCOUNT_ABI, 'vaultIndex'), read(account, ACCOUNT_ABI, 'vaultCommit')]);
  if (vaultCommitAt(vaultSeed, Number(index)) !== commit) throw new Error('This vault phrase does not match the account’s current vault key.');
  const out = signVault(vaultSeed, { chainId: cfg.chainId, account, index, to, value, data });
  const guard = `talon.vaultSigned.${account}.${index}`, prev = localStorage.getItem(guard);
  if (prev && prev !== out.digest) throw new Error('Vault key #' + index + ' already signed a different action that has not landed yet. Submit that one first, or wait for it to fail.');
  localStorage.setItem(guard, out.digest);
  return { ...out, index };
}
export const transferData = (to, amount) => encodeFunctionData({ abi: ERC20_ABI, functionName: 'transfer', args: [to, amount] });

// ---------------------------------------------------------------- submitting: the courier only pays gas
const ERRORS = { BadSpendKey: 'The spending key on this device is not the account’s current one.', BadSignature: 'The signature was rejected by the contract.', NeedsVault: 'This action is outside what the spending key may do. Use the vault key.', OverLimit: 'This is above what is left of today’s limit. Use the vault key.', CallFailed: 'The call ran but the receiving contract rejected it.' };
export function explain(e) {
  const raw = [e?.data, e?.cause?.data, e?.cause?.cause?.data, (String(e?.message || e).match(/0x[0-9a-f]{8,}/i) || [])[0]].find((x) => typeof x === 'string' && x.startsWith('0x'));
  if (raw) { try { const d = decodeErrorResult({ abi: ACCOUNT_ABI.concat(FACTORY_ABI), data: raw }); if (ERRORS[d.errorName]) return ERRORS[d.errorName]; } catch {} }
  const m = String(e?.shortMessage || e?.message || e); for (const k in ERRORS) if (m.includes(k)) return ERRORS[k];
  return m.length > 220 ? m.slice(0, 220) + '…' : m;
}
export async function injected() {
  if (!window.ethereum) throw new Error('No courier is running on this site and no browser wallet was found to pay the gas.');
  const [from] = await window.ethereum.request({ method: 'eth_requestAccounts' }), hexId = '0x' + cfg.chainId.toString(16);
  try { await window.ethereum.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: hexId }] }); }
  catch (e) { if (e.code === 4902 || /unrecognized|not been added/i.test(e.message || '')) await window.ethereum.request({ method: 'wallet_addEthereumChain', params: [{ chainId: hexId, chainName: 'Elysium', nativeCurrency: { name: 'HYPE', symbol: 'HYPE', decimals: 18 }, rpcUrls: [cfg.rpc], blockExplorerUrls: cfg.explorer ? [cfg.explorer] : [] }] }); else throw e; }
  return from;
}
/** Send already-signed calldata. `via`: 'courier' (the site pays), 'wallet' (a browser wallet pays), default: courier if there is one. */
export async function submit(to, data, via) {
  let hash;
  if ((via || (cfg.courier ? 'courier' : 'wallet')) === 'courier') {
    const r = await fetch('/api/relay', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ to, data }) }), j = await r.json();
    if (!r.ok) throw Object.assign(new Error(j.error || 'The courier refused this action.'), { data: j.data }); hash = j.hash;
  } else { const from = await injected(); hash = await window.ethereum.request({ method: 'eth_sendTransaction', params: [{ from, to, data }] }); }
  const rc = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
  if (rc.status !== 'success') throw new Error('The transaction was mined but reverted.');
  return rc;
}
export { spendKey, vaultCommitAt };
/** Did the inner call of a vault action succeed? (The key is burned either way.) */
export function vaultSucceeded(rc) { for (const l of rc.logs) { try { const e = decodeEventLog({ abi: ACCOUNT_ABI, data: l.data, topics: l.topics }); if (e.eventName === 'VaultUsed') return e.args.success; } catch {} } return true; }
