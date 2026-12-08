// Local Elysium: an anvil node with Elysium's chain id, and deployment of the Talon contracts from forge's artifacts.
import { spawn, execSync } from 'node:child_process'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
import { createPublicClient, createWalletClient, http, defineChain } from 'viem'; import { privateKeyToAccount } from 'viem/accounts';
export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// anvil's well-known development keys: public, never used on a real chain
export const DEV_KEYS = ['0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80', '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d', '0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a'];
export const chainFor = (rpc, id = 99901) => defineChain({ id, name: 'Elysium', nativeCurrency: { name: 'HYPE', symbol: 'HYPE', decimals: 18 }, rpcUrls: { default: { http: [rpc] } } });
export const artifact = (name, file = name) => JSON.parse(fs.readFileSync(path.join(root, 'contracts/out', file + '.sol', name + '.json'), 'utf8'));
// Foundry is often installed in ~/.foundry/bin without being on PATH
const bin = (name) => { const p = path.join(os.homedir(), '.foundry', 'bin', name + (process.platform === 'win32' ? '.exe' : '')); return fs.existsSync(p) ? p : name; };
export function build() { execSync(`"${bin('forge')}" build --silent`, { cwd: path.join(root, 'contracts'), stdio: 'inherit' }); }

export async function startAnvil(port) {
  const proc = spawn(bin('anvil'), ['--port', String(port), '--chain-id', '99901', '--silent'], { stdio: 'ignore' });
  const rpc = `http://127.0.0.1:${port}`, pub = createPublicClient({ transport: http(rpc) });
  for (let i = 0; i < 80; i++) { try { await pub.getChainId(); return { proc, rpc }; } catch { await new Promise((r) => setTimeout(r, 150)); } }
  proc.kill(); throw new Error('anvil did not start on ' + port);
}
export function clients(rpc, key = DEV_KEYS[0]) {
  const chain = chainFor(rpc), account = privateKeyToAccount(key);
  return { chain, account, pub: createPublicClient({ chain, transport: http(rpc) }), wallet: createWalletClient({ chain, account, transport: http(rpc) }) };
}
export async function deploy({ pub, wallet }, name, args = [], file = name) {
  const a = artifact(name, file), hash = await wallet.deployContract({ abi: a.abi, bytecode: a.bytecode.object, args });
  const rc = await pub.waitForTransactionReceipt({ hash }); if (rc.status !== 'success') throw new Error('deploy failed: ' + name);
  return { address: rc.contractAddress, abi: a.abi, gasUsed: rc.gasUsed };
}
export async function deployTalon(c) {
  const verifier = await deploy(c, 'FalconVerifier'), factory = await deploy(c, 'TalonFactory', [verifier.address]);
  return { verifier, factory };
}
