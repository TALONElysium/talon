// Local stack: anvil as Elysium (chain 99901), the Talon contracts, a test token, and the site with a courier.
import { spawn } from 'node:child_process'; import path from 'node:path';
import { build, startAnvil, clients, deploy, deployTalon, DEV_KEYS, root } from './chain.mjs';
const PORT = process.env.PORT || 8380, ANVIL = 8580;
build();
const { proc, rpc } = await startAnvil(ANVIL), c = clients(rpc), { factory } = await deployTalon(c), token = await deploy(c, 'TestToken', [], 'TestToken'), target = await deploy(c, 'TestTarget', [], 'TestToken');
console.log('factory', factory.address, 'token', token.address, 'target', target.address);
const srv = spawn(process.execPath, [path.join(root, 'server/index.mjs')], { stdio: 'inherit', env: { ...process.env, PORT, RPC_URL: rpc, FACTORY_ADDR: factory.address, COURIER_KEY: DEV_KEYS[1], DEV_FAUCET: '1', EXPLORER_URL: '', TOKENS: JSON.stringify([{ address: token.address, symbol: 'tUSD', decimals: 6 }]) } });
const stop = () => { srv.kill(); proc.kill(); process.exit(0); };
process.on('SIGINT', stop); process.on('SIGTERM', stop); srv.on('exit', stop);
