// End-to-end on a local Elysium (anvil, chain 99901): real Falcon-512 and one-time signatures against the deployed contracts.
import { randomBytes } from 'node:crypto';
import { parseEther, toHex, keccak256, encodeFunctionData, decodeEventLog, zeroAddress } from 'viem';
import { build, startAnvil, clients, deploy, deployTalon, artifact, DEV_KEYS } from '../_dev/chain.mjs';
import { spendKey, signSpend, signVault, vaultCommitAt, setting, ACCOUNT_ABI, FACTORY_ABI, VERIFIER_ABI, ERC20_ABI, falcon } from '../lib/account.js';

let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? '  ok  ' : '  FAIL ') + m); };
build();
const { proc, rpc } = await startAnvil(8589);
try {
  const c = clients(rpc), courier = clients(rpc, DEV_KEYS[1]), { pub } = c, chainId = 99901;
  const { verifier, factory } = await deployTalon(c);
  const token = await deploy(c, 'TestToken', [], 'TestToken'), target = await deploy(c, 'TestTarget', [], 'TestToken');
  console.log(`  verifier ${verifier.address} (deploy ${verifier.gasUsed} gas) · factory ${factory.address} (deploy ${factory.gasUsed} gas)`);
  const read = (address, abi, functionName, args = []) => pub.readContract({ address, abi, functionName, args });
  const send = async (from, to, data, value = 0n) => { const hash = await from.wallet.sendTransaction({ to, data, value, gas: 6_000_000n }); return pub.waitForTransactionReceipt({ hash }); };
  const errName = async (from, to, data) => { try { await pub.call({ account: from.account.address, to, data, gas: 6_000_000n }); return null; } catch (e) { const s = String(e.shortMessage || e.message) + ' ' + String(e.details || '') + ' ' + JSON.stringify(e.cause?.data || '') + String(e.cause?.cause?.data || ''); const raw = (s.match(/0x[0-9a-f]{8,}/i) || [])[0] || ''; for (const item of ACCOUNT_ABI.concat(FACTORY_ABI)) if (item.type === 'error') { const sel = keccak256(toHex(item.name + '(' + item.inputs.map((i) => i.type).join(',') + ')')).slice(0, 10); if (raw.startsWith(sel) || s.includes(sel)) return item.name; } return 'reverted'; } };
  const rnd32 = () => new Uint8Array(randomBytes(32));

  // ---- the verifier on its own
  const key = spendKey(rnd32());
  let good = 0, gas = 0n; const N = 6;
  for (let i = 0; i < N; i++) { const d = rnd32(), s = falcon.sign(d, key.secretKey), args = [key.pkNttHex, toHex(d), toHex(s.salt), toHex(s.s2)];
    if (await read(verifier.address, VERIFIER_ABI, 'verify', args)) good++;
    gas = await pub.estimateContractGas({ address: verifier.address, abi: VERIFIER_ABI, functionName: 'verify', args }); }
  ok(good === N, `${N} Falcon-512 signatures from the reference signer verify on-chain`);
  console.log(`       verify costs about ${gas} gas`);
  { const d = rnd32(), s = falcon.sign(d, key.secretKey), other = spendKey(rnd32()), t = s.s2.slice(); t[101] ^= 4;
    ok(!(await read(verifier.address, VERIFIER_ABI, 'verify', [key.pkNttHex, toHex(rnd32()), toHex(s.salt), toHex(s.s2)])), 'wrong message is rejected');
    ok(!(await read(verifier.address, VERIFIER_ABI, 'verify', [key.pkNttHex, toHex(d), toHex(s.salt), toHex(t)])), 'tampered signature is rejected');
    ok(!(await read(verifier.address, VERIFIER_ABI, 'verify', [other.pkNttHex, toHex(d), toHex(s.salt), toHex(s.s2)])), 'another key is rejected');
    const ns = s.salt.slice(); ns[0] ^= 1; ok(!(await read(verifier.address, VERIFIER_ABI, 'verify', [key.pkNttHex, toHex(d), toHex(ns), toHex(s.s2)])), 'changed salt is rejected');
    ok(!(await read(verifier.address, VERIFIER_ABI, 'verify', [key.pkNttHex, toHex(d), toHex(s.salt), toHex(new Uint8Array(1024))])) , 'all-zero signature is rejected');
    ok(!(await read(verifier.address, VERIFIER_ABI, 'verify', [key.pkNttHex, toHex(d), toHex(s.salt.slice(0, 39)), toHex(s.s2)])), 'short salt is rejected'); }

  // ---- account creation
  const vaultSeed = rnd32(), limit = parseEther('1'), salt = toHex(new Uint8Array(32)), commit0 = vaultCommitAt(vaultSeed, 0);
  const args = [key.hash, commit0, limit, salt], account = await read(factory.address, FACTORY_ABI, 'predict', args);
  await send(c, account, '0x', parseEther('10'));   // fund the address before it exists
  const rcCreate = await send(courier, factory.address, encodeFunctionData({ abi: FACTORY_ABI, functionName: 'createAccount', args }));
  ok((await pub.getCode({ address: account }))?.length > 2 && await read(factory.address, FACTORY_ABI, 'isAccount', [account]), `account deployed at its predicted address (${rcCreate.gasUsed} gas)`);
  ok(await pub.getBalance({ address: account }) === parseEther('10'), 'funds sent before deployment are there');
  ok(await read(account, ACCOUNT_ABI, 'spendKeyHash') === key.hash && await read(account, ACCOUNT_ABI, 'vaultCommit') === commit0, 'both keys are set');
  await send(courier, factory.address, encodeFunctionData({ abi: FACTORY_ABI, functionName: 'createAccount', args }));
  ok(await read(factory.address, FACTORY_ABI, 'byVaultCommit', [commit0]) === account, 'the account can be found from its first vault commitment');
  ok(await read(factory.address, FACTORY_ABI, 'accountCount') === 1n, 'creating the same account twice is a no-op');
  ok(await errName(c, account, encodeFunctionData({ abi: artifact('TalonAccount').abi, functionName: 'initialize', args: [key.hash, commit0, 0n] })) === 'AlreadyInitialized', 'an account cannot be initialised twice');
  ok(await errName(c, await read(factory.address, FACTORY_ABI, 'implementation'), encodeFunctionData({ abi: artifact('TalonAccount').abi, functionName: 'initialize', args: [key.hash, commit0, 0n] })) === 'AlreadyInitialized', 'the implementation cannot be initialised');

  // ---- spending key
  const nonce = () => read(account, ACCOUNT_ABI, 'nonce'), bob = '0x00000000000000000000000000000000000b0b01';
  const spend = async (k, o) => signSpend(k, { chainId, account, nonce: await nonce(), ...o });
  let s = await spend(key, { to: bob, value: parseEther('0.4') });
  const rcSpend = await send(courier, account, s.calldata);
  ok(rcSpend.status === 'success' && await pub.getBalance({ address: bob }) === parseEther('0.4'), `spending key sends 0.4 HYPE, submitted by an unrelated address (${rcSpend.gasUsed} gas)`);
  ok(await nonce() === 1n, 'nonce advanced');
  ok(await errName(courier, account, s.calldata) === 'BadSignature', 'the same signed action cannot be replayed');
  s = await spend(key, { to: bob, value: parseEther('0.7') });
  ok(await errName(courier, account, s.calldata) === 'OverLimit', 'a send above what is left of the daily limit is refused');
  ok(await read(account, ACCOUNT_ABI, 'remainingToday') === parseEther('0.6'), '0.6 HYPE left today');
  s = await spend(key, { to: token.address, data: encodeFunctionData({ abi: ERC20_ABI, functionName: 'transfer', args: [bob, 1n] }) });
  ok(await errName(courier, account, s.calldata) === 'NeedsVault', 'a token with no limit set needs the vault');
  s = await spend(key, { to: target.address, data: encodeFunctionData({ abi: target.abi, functionName: 'ping' }) });
  ok(await errName(courier, account, s.calldata) === 'NeedsVault', 'a contract call to a target that is not allowed needs the vault');
  s = await spend(key, { to: account, data: setting('setDailyLimit', [parseEther('1000')]) });
  ok(await errName(courier, account, s.calldata) === 'NeedsVault', 'the spending key cannot change its own limit');
  { const other = spendKey(rnd32()), o = await spend(other, { to: bob, value: 1n }); ok(await errName(courier, account, o.calldata) === 'BadSpendKey', 'another Falcon key is refused'); }
  ok(await errName(c, account, setting('setDailyLimit', [parseEther('1000')])) === 'OnlySelf', 'settings cannot be called from outside');

  // ---- vault key
  const vidx = () => read(account, ACCOUNT_ABI, 'vaultIndex');
  const vault = async (o, seed = vaultSeed, index) => signVault(seed, { chainId, account, index: index ?? await vidx(), ...o });
  let v = await vault({ to: bob, value: parseEther('5') });
  const rcVault = await send(courier, account, v.calldata);
  ok(rcVault.status === 'success' && await pub.getBalance({ address: bob }) === parseEther('5.4'), `vault key sends 5 HYPE, above the limit (${rcVault.gasUsed} gas)`);
  ok(await vidx() === 1n && await read(account, ACCOUNT_ABI, 'vaultCommit') === vaultCommitAt(vaultSeed, 1), 'the one-time key is burned and the next is committed');
  ok(await errName(courier, account, v.calldata) === 'BadSignature', 'a burned key cannot sign again');
  ok(await errName(courier, account, (await vault({ to: bob, value: 1n }, rnd32())).calldata) === 'BadSignature', 'a different vault seed is refused');
  ok(await errName(courier, account, (await vault({ to: bob, value: 1n }, vaultSeed, 2n)).calldata) === 'BadSignature', 'a key ahead of the chain is refused');
  ok(await read(account, ACCOUNT_ABI, 'remainingToday') === parseEther('0.6'), 'a vault send does not use the spending limit');

  await send(courier, account, (await vault({ to: account, data: setting('setTokenLimit', [token.address, 100_000000n]) })).calldata);
  await send(c, token.address, encodeFunctionData({ abi: token.abi, functionName: 'mint', args: [account, 1000_000000n] }));
  s = await spend(key, { to: token.address, data: encodeFunctionData({ abi: ERC20_ABI, functionName: 'transfer', args: [bob, 60_000000n] }) });
  await send(courier, account, s.calldata);
  ok(await read(token.address, ERC20_ABI, 'balanceOf', [bob]) === 60_000000n, 'after the vault sets a token limit, the spending key sends 60 tUSD');
  s = await spend(key, { to: token.address, data: encodeFunctionData({ abi: ERC20_ABI, functionName: 'transfer', args: [bob, 50_000000n] }) });
  ok(await errName(courier, account, s.calldata) === 'OverLimit', 'the token limit holds');
  s = await spend(key, { to: token.address, data: encodeFunctionData({ abi: token.abi, functionName: 'approve', args: [bob, 1n] }) });
  ok(await errName(courier, account, s.calldata) === 'NeedsVault', 'the spending key cannot approve a token');

  await send(courier, account, (await vault({ to: account, data: setting('setAllowedTarget', [target.address, true]) })).calldata);
  s = await spend(key, { to: target.address, value: parseEther('0.1'), data: encodeFunctionData({ abi: target.abi, functionName: 'ping' }) });
  await send(courier, account, s.calldata);
  ok(await read(target.address, target.abi, 'pings') === 1n && await read(account, ACCOUNT_ABI, 'remainingToday') === parseEther('0.5'), 'an allowed target can be called, and value sent counts against the limit');

  const before = await vidx(); v = await vault({ to: target.address, data: encodeFunctionData({ abi: target.abi, functionName: 'fail' }) });
  const rcFail = await send(courier, account, v.calldata), ev = rcFail.logs.map((l) => { try { return decodeEventLog({ abi: ACCOUNT_ABI, ...l }); } catch { return null; } }).find((e) => e?.eventName === 'VaultUsed');
  ok(rcFail.status === 'success' && ev?.args.success === false && await vidx() === before + 1n, 'a vault action whose call fails still burns its key');

  const key2 = spendKey(rnd32());
  await send(courier, account, (await vault({ to: account, data: setting('setSpendKey', [key2.hash]) })).calldata);
  ok(await errName(courier, account, (await spend(key, { to: bob, value: 1n })).calldata) === 'BadSpendKey', 'after rotation the old spending key is dead');
  const rcNew = await send(courier, account, (await spend(key2, { to: bob, value: parseEther('0.1') })).calldata);
  ok(rcNew.status === 'success', 'the new spending key works');
  await send(courier, account, (await vault({ to: account, data: setting('setDailyLimit', [parseEther('3')]) })).calldata);
  ok(await read(account, ACCOUNT_ABI, 'dailyLimit') === parseEther('3'), 'the vault changes the daily limit');

  // ---- a new day
  await pub.request({ method: 'evm_increaseTime', params: [86400] }); await pub.request({ method: 'evm_mine', params: [] });
  ok(await read(account, ACCOUNT_ABI, 'remainingToday') === parseEther('3') && await read(account, ACCOUNT_ABI, 'tokenRemainingToday', [token.address]) === 100_000000n, 'limits reset the next day');

  // ---- registry
  await send(c, factory.address, encodeFunctionData({ abi: FACTORY_ABI, functionName: 'bind', args: [account] }));
  ok(await read(factory.address, FACTORY_ABI, 'successor', [c.account.address]) === account, 'an existing address names its Talon account');
  ok(await errName(c, factory.address, encodeFunctionData({ abi: FACTORY_ABI, functionName: 'bind', args: [bob] })) === 'NotAnAccount', 'it cannot name an address that is not a Talon account');
  ok(await read(factory.address, FACTORY_ABI, 'successor', [courier.account.address]) === zeroAddress, 'an unbound address has no successor');
} catch (e) { fail++; console.log('  FAIL threw: ' + (e.stack || e)); }
proc.kill();
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
