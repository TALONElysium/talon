// What the two keys sign, and how actions are encoded for TalonAccount.
import { encodeAbiParameters, encodeFunctionData, keccak256, toBytes, toHex, hexToBytes } from 'viem';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import * as falcon from './falcon.js';
import * as wots from './wots.js';

export const SPEND_TAG = keccak256(toBytes('Talon.spend.v1')), VAULT_TAG = keccak256(toBytes('Talon.vault.v1'));

export const ACCOUNT_ABI = [
  { type: 'function', name: 'spend', stateMutability: 'nonpayable', inputs: [{ name: 'to', type: 'address' }, { name: 'value', type: 'uint256' }, { name: 'data', type: 'bytes' }, { name: 'pkNtt', type: 'bytes' }, { name: 'salt', type: 'bytes' }, { name: 's2', type: 'bytes' }], outputs: [] },
  { type: 'function', name: 'vault', stateMutability: 'nonpayable', inputs: [{ name: 'to', type: 'address' }, { name: 'value', type: 'uint256' }, { name: 'data', type: 'bytes' }, { name: 'nextCommit', type: 'bytes32' }, { name: 'seed', type: 'bytes32' }, { name: 'sig', type: 'bytes' }], outputs: [] },
  { type: 'function', name: 'spendDigest', stateMutability: 'view', inputs: [{ name: 'to', type: 'address' }, { name: 'value', type: 'uint256' }, { name: 'data', type: 'bytes' }], outputs: [{ type: 'bytes32' }] },
  { type: 'function', name: 'vaultDigest', stateMutability: 'view', inputs: [{ name: 'to', type: 'address' }, { name: 'value', type: 'uint256' }, { name: 'data', type: 'bytes' }, { name: 'nextCommit', type: 'bytes32' }], outputs: [{ type: 'bytes32' }] },
  { type: 'function', name: 'spendKeyHash', stateMutability: 'view', inputs: [], outputs: [{ type: 'bytes32' }] },
  { type: 'function', name: 'vaultCommit', stateMutability: 'view', inputs: [], outputs: [{ type: 'bytes32' }] },
  { type: 'function', name: 'vaultIndex', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint64' }] },
  { type: 'function', name: 'nonce', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint64' }] },
  { type: 'function', name: 'dailyLimit', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
  { type: 'function', name: 'remainingToday', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
  { type: 'function', name: 'tokenRemainingToday', stateMutability: 'view', inputs: [{ name: 'token', type: 'address' }], outputs: [{ type: 'uint256' }] },
  { type: 'function', name: 'tokenLimits', stateMutability: 'view', inputs: [{ name: 'token', type: 'address' }], outputs: [{ name: 'daily', type: 'uint256' }, { name: 'spent', type: 'uint256' }, { name: 'day', type: 'uint64' }] },
  { type: 'function', name: 'allowedTarget', stateMutability: 'view', inputs: [{ name: 'target', type: 'address' }], outputs: [{ type: 'bool' }] },
  { type: 'function', name: 'setSpendKey', stateMutability: 'nonpayable', inputs: [{ name: 'spendKeyHash_', type: 'bytes32' }], outputs: [] },
  { type: 'function', name: 'setDailyLimit', stateMutability: 'nonpayable', inputs: [{ name: 'dailyLimit_', type: 'uint256' }], outputs: [] },
  { type: 'function', name: 'setTokenLimit', stateMutability: 'nonpayable', inputs: [{ name: 'token', type: 'address' }, { name: 'daily', type: 'uint256' }], outputs: [] },
  { type: 'function', name: 'setAllowedTarget', stateMutability: 'nonpayable', inputs: [{ name: 'target', type: 'address' }, { name: 'allowed', type: 'bool' }], outputs: [] },
  { type: 'event', name: 'Spent', inputs: [{ name: 'nonce', type: 'uint64', indexed: true }, { name: 'to', type: 'address', indexed: true }, { name: 'value', type: 'uint256' }, { name: 'data', type: 'bytes' }] },
  { type: 'event', name: 'VaultUsed', inputs: [{ name: 'index', type: 'uint64', indexed: true }, { name: 'to', type: 'address', indexed: true }, { name: 'value', type: 'uint256' }, { name: 'data', type: 'bytes' }, { name: 'success', type: 'bool' }, { name: 'nextCommit', type: 'bytes32' }] },
  { type: 'event', name: 'Received', inputs: [{ name: 'from', type: 'address', indexed: true }, { name: 'value', type: 'uint256' }] },
  { type: 'event', name: 'SpendKeyChanged', inputs: [{ name: 'spendKeyHash', type: 'bytes32' }] },
  { type: 'event', name: 'DailyLimitChanged', inputs: [{ name: 'dailyLimit', type: 'uint256' }] },
  { type: 'event', name: 'TokenLimitChanged', inputs: [{ name: 'token', type: 'address', indexed: true }, { name: 'daily', type: 'uint256' }] },
  { type: 'event', name: 'AllowedTargetChanged', inputs: [{ name: 'target', type: 'address', indexed: true }, { name: 'allowed', type: 'bool' }] },
  { type: 'error', name: 'BadSpendKey', inputs: [] }, { type: 'error', name: 'BadSignature', inputs: [] }, { type: 'error', name: 'NeedsVault', inputs: [] },
  { type: 'error', name: 'OverLimit', inputs: [] }, { type: 'error', name: 'OnlySelf', inputs: [] }, { type: 'error', name: 'AlreadyInitialized', inputs: [] },
  { type: 'error', name: 'CallFailed', inputs: [{ name: 'reason', type: 'bytes' }] },
];
export const FACTORY_ABI = [
  { type: 'function', name: 'createAccount', stateMutability: 'nonpayable', inputs: [{ name: 'spendKeyHash', type: 'bytes32' }, { name: 'vaultCommit', type: 'bytes32' }, { name: 'dailyLimit', type: 'uint256' }, { name: 'userSalt', type: 'bytes32' }], outputs: [{ name: 'account', type: 'address' }] },
  { type: 'function', name: 'predict', stateMutability: 'view', inputs: [{ name: 'spendKeyHash', type: 'bytes32' }, { name: 'vaultCommit', type: 'bytes32' }, { name: 'dailyLimit', type: 'uint256' }, { name: 'userSalt', type: 'bytes32' }], outputs: [{ type: 'address' }] },
  { type: 'function', name: 'bind', stateMutability: 'nonpayable', inputs: [{ name: 'account', type: 'address' }], outputs: [] },
  { type: 'function', name: 'successor', stateMutability: 'view', inputs: [{ name: '', type: 'address' }], outputs: [{ type: 'address' }] },
  { type: 'function', name: 'byVaultCommit', stateMutability: 'view', inputs: [{ name: '', type: 'bytes32' }], outputs: [{ type: 'address' }] },
  { type: 'function', name: 'isAccount', stateMutability: 'view', inputs: [{ name: '', type: 'address' }], outputs: [{ type: 'bool' }] },
  { type: 'function', name: 'accountCount', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
  { type: 'function', name: 'accounts', stateMutability: 'view', inputs: [{ name: '', type: 'uint256' }], outputs: [{ type: 'address' }] },
  { type: 'function', name: 'falcon', stateMutability: 'view', inputs: [], outputs: [{ type: 'address' }] },
  { type: 'function', name: 'implementation', stateMutability: 'view', inputs: [], outputs: [{ type: 'address' }] },
  { type: 'event', name: 'AccountCreated', inputs: [{ name: 'account', type: 'address', indexed: true }, { name: 'spendKeyHash', type: 'bytes32', indexed: true }, { name: 'vaultCommit', type: 'bytes32' }, { name: 'dailyLimit', type: 'uint256' }] },
  { type: 'event', name: 'Bound', inputs: [{ name: 'from', type: 'address', indexed: true }, { name: 'account', type: 'address', indexed: true }] },
  { type: 'error', name: 'NotAnAccount', inputs: [] },
];
export const VERIFIER_ABI = [{ type: 'function', name: 'verify', stateMutability: 'pure', inputs: [{ name: 'pkNtt', type: 'bytes' }, { name: 'digest', type: 'bytes32' }, { name: 'nonce', type: 'bytes' }, { name: 's2', type: 'bytes' }], outputs: [{ type: 'bool' }] }];
export const ERC20_ABI = [
  { type: 'function', name: 'transfer', stateMutability: 'nonpayable', inputs: [{ name: 'to', type: 'address' }, { name: 'amount', type: 'uint256' }], outputs: [{ type: 'bool' }] },
  { type: 'function', name: 'balanceOf', stateMutability: 'view', inputs: [{ name: 'a', type: 'address' }], outputs: [{ type: 'uint256' }] },
  { type: 'function', name: 'decimals', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint8' }] },
  { type: 'function', name: 'symbol', stateMutability: 'view', inputs: [], outputs: [{ type: 'string' }] },
];

const T = (types, values) => keccak256(encodeAbiParameters(types.map((type) => ({ type })), values));
export const spendDigest = ({ chainId, account, nonce, to, value, data }) =>
  T(['bytes32', 'uint256', 'address', 'uint64', 'address', 'uint256', 'bytes32'], [SPEND_TAG, BigInt(chainId), account, BigInt(nonce), to, BigInt(value), keccak256(data || '0x')]);
export const vaultDigest = ({ chainId, account, index, to, value, data, nextCommit }) =>
  T(['bytes32', 'uint256', 'address', 'uint64', 'address', 'uint256', 'bytes32', 'bytes32'], [VAULT_TAG, BigInt(chainId), account, BigInt(index), to, BigInt(value), keccak256(data || '0x'), nextCommit]);

/** A spending key from its 32-byte secret. */
export function spendKey(secret32) {
  const seed = hkdf(sha256, secret32, undefined, new TextEncoder().encode('talon/spend/falcon512'), 48);
  const { publicKey, secretKey } = falcon.keygen(seed), pkNtt = falcon.publicKeyNtt(publicKey);
  return { publicKey, secretKey, pkNtt, pkNttHex: toHex(pkNtt), hash: keccak256(pkNtt) };
}
/** Calldata for TalonAccount.spend, signed by the spending key. */
export function signSpend(key, { chainId, account, nonce, to, value = 0n, data = '0x' }) {
  const digest = spendDigest({ chainId, account, nonce, to, value, data }), { salt, s2 } = falcon.sign(hexToBytes(digest), key.secretKey);
  return { digest, calldata: encodeFunctionData({ abi: ACCOUNT_ABI, functionName: 'spend', args: [to, BigInt(value), data, key.pkNttHex, toHex(salt), toHex(s2)] }) };
}
export const vaultCommitAt = (vaultSeed, index) => toHex(wots.commitmentAt(vaultSeed, index));
/** Calldata for TalonAccount.vault, signed by one-time key `index`; commits to key index + 1. */
export function signVault(vaultSeed, { chainId, account, index, to, value = 0n, data = '0x' }) {
  const key = wots.deriveKey(vaultSeed, Number(index)), nextCommit = vaultCommitAt(vaultSeed, Number(index) + 1);
  const digest = vaultDigest({ chainId, account, index, to, value, data, nextCommit }), sig = wots.sign(key, hexToBytes(digest));
  return { digest, nextCommit, calldata: encodeFunctionData({ abi: ACCOUNT_ABI, functionName: 'vault', args: [to, BigInt(value), data, nextCommit, toHex(key.seed), toHex(sig)] }) };
}
export const setting = (functionName, args) => encodeFunctionData({ abi: ACCOUNT_ABI, functionName, args });
export { falcon, wots };
