// Talon server: serves the site, reports chain configuration, reads account activity, and (only when a
// courier key is configured) submits signed actions so users need no gas wallet. It never holds user keys:
// every action it forwards is already signed by the account's own post-quantum keys and checked on-chain.
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
import { createPublicClient, createWalletClient, http as transport, defineChain, decodeFunctionData, decodeEventLog, parseAbiItem, isAddress, getAddress } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { ACCOUNT_ABI, FACTORY_ABI } from '../lib/account.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = process.env, PORT = Number(env.PORT || 8380);
const RPC = env.RPC_URL || 'https://rpc.elysium.kinetiq.xyz', CHAIN_ID = Number(env.CHAIN_ID || 99901);
const EXPLORER = env.EXPLORER_URL || 'https://elysium.kinetiq.xyz/explorer';
const FACTORY = env.FACTORY_ADDR && isAddress(env.FACTORY_ADDR) ? getAddress(env.FACTORY_ADDR) : null;
const START_BLOCK = BigInt(env.START_BLOCK || 0);
const SITE_URL = env.SITE_URL || 'https://talonelysium.xyz', X_URL = env.X_URL || 'https://x.com/TALONElysium', GITHUB_URL = env.GITHUB_URL || 'https://github.com/TALONElysium/talon';
const TOKENS = (() => { try { return JSON.parse(env.TOKENS || '[]'); } catch { return []; } })();   // [{address, symbol, decimals}]
const chain = defineChain({ id: CHAIN_ID, name: 'Elysium', nativeCurrency: { name: 'HYPE', symbol: 'HYPE', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
const pub = createPublicClient({ chain, transport: transport(RPC) });
const courier = env.COURIER_KEY ? createWalletClient({ chain, account: privateKeyToAccount(env.COURIER_KEY), transport: transport(RPC) }) : null;

let verifier = null;
const facts = async () => { if (FACTORY && !verifier) { try { verifier = await pub.readContract({ address: FACTORY, abi: FACTORY_ABI, functionName: 'falcon' }); } catch {} } return verifier; };
const isAccount = async (a) => FACTORY && pub.readContract({ address: FACTORY, abi: FACTORY_ABI, functionName: 'isAccount', args: [a] });

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.json': 'application/json', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.mp4': 'video/mp4', '.txt': 'text/plain; charset=utf-8' };
const json = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(body, (_, v) => (typeof v === 'bigint' ? v.toString() : v))); };
const body = (req) => new Promise((ok, no) => { let s = ''; req.on('data', (d) => { s += d; if (s.length > 200_000) { no(new Error('too large')); req.destroy(); } }); req.on('end', () => { try { ok(JSON.parse(s || '{}')); } catch (e) { no(e); } }); });

// ---- courier: at most a few submissions per address per minute
const hits = new Map();
const limited = (ip) => { const now = Date.now(), a = (hits.get(ip) || []).filter((t) => now - t < 60_000); a.push(now); hits.set(ip, a); return a.length > 12; };
let queue = Promise.resolve();
async function relay(to, data) {
  if (!courier) throw Object.assign(new Error('no courier on this server'), { code: 503 });
  if (!isAddress(to) || typeof data !== 'string' || !/^0x[0-9a-f]*$/i.test(data)) throw Object.assign(new Error('bad request'), { code: 400 });
  to = getAddress(to);
  if (to === FACTORY) { const d = decodeFunctionData({ abi: FACTORY_ABI, data }); if (d.functionName !== 'createAccount') throw Object.assign(new Error('only createAccount is forwarded to the factory'), { code: 400 }); }
  else { if (!(await isAccount(to))) throw Object.assign(new Error('not a Talon account'), { code: 400 }); const d = decodeFunctionData({ abi: ACCOUNT_ABI, data }); if (d.functionName !== 'spend' && d.functionName !== 'vault') throw Object.assign(new Error('only signed actions are forwarded'), { code: 400 }); }
  // simulate first: a courier never pays for a transaction that would revert
  await pub.call({ account: courier.account.address, to, data });
  const run = queue.then(async () => { const gas = await pub.estimateGas({ account: courier.account.address, to, data }); return courier.sendTransaction({ to, data, gas: gas * 12n / 10n }); });
  queue = run.catch(() => {}); return run;
}

// ---- activity: the account's own events
const EVENTS = ACCOUNT_ABI.filter((x) => x.type === 'event');
async function activity(account) {
  const head = await pub.getBlockNumber(); let from = START_BLOCK;
  if (FACTORY) { try { const made = await pub.getLogs({ address: FACTORY, event: FACTORY_ABI.find((x) => x.name === 'AccountCreated'), args: { account }, fromBlock: START_BLOCK, toBlock: head }); if (made[0]) from = made[0].blockNumber; } catch {} }
  const out = []; const STEP = 50_000n;
  for (let a = head; a >= from && out.length < 60; a -= STEP) {
    const lo = a - STEP + 1n > from ? a - STEP + 1n : from;
    const logs = await pub.getLogs({ address: account, fromBlock: lo, toBlock: a });
    for (const l of logs.reverse()) { try { const e = decodeEventLog({ abi: EVENTS, data: l.data, topics: l.topics }); out.push({ event: e.eventName, args: e.args, block: l.blockNumber, tx: l.transactionHash }); } catch {} }
    if (lo === from) break;
  }
  return out.slice(0, 60);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x'), p = url.pathname;
  try {
    if (p === '/api/config') return json(res, 200, { chainId: CHAIN_ID, rpc: env.PUBLIC_RPC_URL || RPC, explorer: EXPLORER, factory: FACTORY, verifier: await facts(), courier: !!courier, courierAddress: courier?.account.address || null, tokens: TOKENS, site: SITE_URL, x: X_URL, github: GITHUB_URL, faucet: !!env.DEV_FAUCET });
    if (p === '/api/stats') { if (!FACTORY) return json(res, 200, { accounts: null }); return json(res, 200, { accounts: await pub.readContract({ address: FACTORY, abi: FACTORY_ABI, functionName: 'accountCount' }), block: await pub.getBlockNumber() }); }
    if (p === '/api/relay' && req.method === 'POST') { const ip = req.headers['x-forwarded-for']?.split(',')[0] || req.socket.remoteAddress; if (limited(ip)) return json(res, 429, { error: 'slow down' }); const b = await body(req); try { return json(res, 200, { hash: await relay(b.to, b.data) }); } catch (e) { return json(res, e.code || 400, { error: String(e.shortMessage || e.message).slice(0, 300), data: e.cause?.data || e.data || null }); } }
    if (p === '/api/faucet' && req.method === 'POST' && env.DEV_FAUCET && courier) { const b = await body(req); if (!isAddress(b.to)) return json(res, 400, { error: 'bad address' }); return json(res, 200, { hash: await courier.sendTransaction({ to: b.to, value: 5n * 10n ** 18n }) }); }
    if (p.startsWith('/api/activity/')) { const a = p.slice(14); if (!isAddress(a)) return json(res, 400, { error: 'bad address' }); return json(res, 200, { items: await activity(getAddress(a)) }); }
    if (p.startsWith('/api/')) return json(res, 404, { error: 'not found' });
    // static
    const clean = { '/': '/index.html', '/app': '/app.html', '/docs': '/docs.html' }[p] || p;
    const file = path.join(root, 'client', path.normalize(clean).replace(/^(\.\.[/\\])+/, ''));
    if (!file.startsWith(path.join(root, 'client')) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404, { 'content-type': 'text/plain' }); return res.end('not found'); }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': /dist|vendor/.test(file) ? 'public, max-age=300' : 'no-cache' });
    fs.createReadStream(file).pipe(res);
  } catch (e) { json(res, 500, { error: String(e.shortMessage || e.message).slice(0, 300) }); }
});
server.listen(PORT, () => console.log(`talon on :${PORT} · chain ${CHAIN_ID} · factory ${FACTORY || 'not set'} · courier ${courier ? courier.account.address : 'off'}`));
