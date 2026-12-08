// Deploys FalconVerifier and TalonFactory. DEPLOYER_KEY and RPC_URL come from the environment.
//   DEPLOYER_KEY=0x… RPC_URL=https://rpc.elysium.kinetiq.xyz node tools/deploy.mjs
import { build, clients, deployTalon } from '../_dev/chain.mjs';
const key = process.env.DEPLOYER_KEY, rpc = process.env.RPC_URL || 'https://rpc.elysium.kinetiq.xyz';
if (!/^0x[0-9a-fA-F]{64}$/.test(key || '')) { console.error('Set DEPLOYER_KEY to a funded key (about 0.002 HYPE covers both contracts).'); process.exit(1); }
build();
const c = clients(rpc, key), start = await c.pub.getBlockNumber();
const { verifier, factory } = await deployTalon(c);
console.log('FalconVerifier', verifier.address);
console.log('TalonFactory  ', factory.address);
console.log(`\nSet on the server:\nFACTORY_ADDR=${factory.address}\nSTART_BLOCK=${start}`);
