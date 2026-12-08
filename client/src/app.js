// Talon wallet UI.
import * as T from './core.js';
const $ = (s, el = document) => el.querySelector(s), esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const root = $('#app'); let W = null, KEY = null, S = null, tab = 'send', busy = false, flash = null;
const link = (hash) => T.cfg.explorer ? `<a href="${T.cfg.explorer}/tx/${hash}" target="_blank" rel="noopener">${T.short(hash)}</a>` : T.short(hash);
const tokens = () => { const seen = new Set(), out = []; for (const t of [...(T.cfg.tokens || []), ...(W?.tokens || [])]) { const k = t.address.toLowerCase(); if (!seen.has(k)) { seen.add(k); out.push(t); } } return out; };
const say = (kind, html) => { flash = { kind, html }; render(); };
async function run(label, fn) { if (busy) return; busy = label; flash = null; render(); try { await fn(); } catch (e) { console.error(e); flash = { kind: 'err', html: esc(T.explain(e)) }; } busy = false; await refresh(); }
async function refresh() { if (W) { try { S = await T.accountState(W.address, tokens()); } catch (e) { console.error(e); } } render(); }

// ------------------------------------------------------------ modal helpers
function modal(title, tagText, bodyHtml, onOk, okLabel = 'Continue', red = false) {
  return new Promise((resolve) => {
    const m = document.createElement('div'); m.className = 'modal';
    m.innerHTML = `<div class="panel"><header><b>${title}</b><span>${tagText}</span></header><div class="body">${bodyHtml}<div class="note err hide" id="merr"></div><div class="acts"><button class="btn ${red ? 'red' : ''}" id="mok">${okLabel}</button><button class="btn line" id="mno">Cancel</button></div></div></div>`;
    document.body.append(m); const close = (v) => { m.remove(); resolve(v); };
    $('#mno', m).onclick = () => close(null); $('input,textarea', m)?.focus();
    const go = async () => { const b = $('#mok', m); b.disabled = true; b.innerHTML = '<i class="spin"></i>'; try { close(await onOk(m)); } catch (e) { b.disabled = false; b.textContent = okLabel; const er = $('#merr', m); er.textContent = T.explain(e); er.classList.remove('hide'); } };
    $('#mok', m).onclick = go; m.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') go(); if (e.key === 'Escape') close(null); });
  });
}
const askPhrase = (what) => modal('Vault key', 'one-time signature', `<p>${what}</p><p style="margin-top:10px;font-size:14.5px">Type the 24-word vault phrase. It signs this one action, burns one key, and is not stored on this device.</p><label class="f"><span>Vault phrase</span><textarea id="ph" autocomplete="off" spellcheck="false" placeholder="24 words"></textarea></label>`, (m) => T.seedFromPhrase($('#ph', m).value), 'Sign with the vault', true);
const askPassword = () => modal('Unlock', 'spending key', `<label class="f"><span>Password</span><input id="pw" type="password" autocomplete="current-password"></label>`, async (m) => T.unlock(W, $('#pw', m).value), 'Unlock');
async function needKey() { if (!KEY) KEY = await askPassword(); if (!KEY) throw new Error('Unlock the spending key first.'); return KEY; }

// ------------------------------------------------------------ actions
async function vaultAction(what, call, done) {
  const seed = await askPhrase(what); if (!seed) return;
  await run('Signing with the vault key', async () => {
    const v = await T.buildVault(seed, W.address, call), rc = await T.submit(W.address, v.calldata);
    flash = T.vaultSucceeded(rc) ? { kind: 'ok', html: `${done} Vault key #${v.index} is burned. ${link(rc.transactionHash)}` } : { kind: 'err', html: `The vault signature was accepted and key #${v.index} is burned, but the call itself was rejected by the receiving contract. ${link(rc.transactionHash)}` };
  });
}
async function send() {
  const asset = $('#asset').value, to = $('#to').value.trim(), amt = $('#amt').value.trim();
  if (!T.isAddress(to)) return say('err', 'Enter a valid recipient address.');
  if (!(Number(amt) > 0)) return say('err', 'Enter an amount.');
  let call, within, label;
  if (asset === 'native') { const value = T.parseUnits(amt, 18); if (value > S.balance) return say('err', 'That is more HYPE than the account holds.'); call = { to: T.getAddress(to), value }; within = value <= S.remaining; label = `${amt} HYPE`; }
  else { const t = S.tokens.find((x) => x.address === asset), amount = T.parseUnits(amt, t.decimals); if (amount > t.balance) return say('err', `That is more ${t.symbol} than the account holds.`); call = { to: t.address, data: T.transferData(T.getAddress(to), amount) }; within = amount <= t.left; label = `${amt} ${t.symbol}`; }
  if (within) { const key = await needKey().catch(() => null); if (!key) return;
    await run('Signing with the spending key', async () => { const s = await T.buildSpend(key, W.address, call), rc = await T.submit(W.address, s.calldata); flash = { kind: 'ok', html: `Sent ${esc(label)} to ${T.short(to)} with the spending key. ${link(rc.transactionHash)}` }; }); }
  else await vaultAction(`Sending ${esc(label)} to ${T.short(to)} is above what the spending key may move today.`, call, `Sent ${esc(label)} to ${T.short(to)} with the vault key.`);
}
async function activate() { await run('Deploying the account', async () => { const rc = await T.submit(T.cfg.factory, T.createCalldata(W)); flash = { kind: 'ok', html: `Account deployed. ${link(rc.transactionHash)}` }; }); }
async function faucet() { await run('Asking the local faucet', async () => { const r = await fetch('/api/faucet', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ to: W.address }) }), j = await r.json(); if (!r.ok) throw new Error(j.error); await T.pub.waitForTransactionReceipt({ hash: j.hash }); flash = { kind: 'ok', html: '5 HYPE arrived from the local faucet.' }; }); }
async function setLimit() { const v = $('#newlimit').value.trim(); if (!(Number(v) >= 0) || v === '') return say('err', 'Enter a daily limit in HYPE.'); await vaultAction(`Change the spending key’s daily limit to ${esc(v)} HYPE.`, { to: W.address, data: T.setting('setDailyLimit', [T.parseUnits(v, 18)]) }, `Daily limit is now ${esc(v)} HYPE.`); }
async function setTokenLimit() {
  const a = $('#tok').value.trim(), v = $('#toklimit').value.trim(); if (!T.isAddress(a)) return say('err', 'Enter the token’s contract address.'); if (!(Number(v) >= 0) || v === '') return say('err', 'Enter a daily limit for the token.');
  let info; try { info = await T.tokenInfo(a); } catch { return say('err', 'That address does not answer as an ERC-20 token.'); }
  if (!tokens().some((t) => t.address.toLowerCase() === info.address.toLowerCase())) { W.tokens.push(info); T.save(W); }
  await vaultAction(`Let the spending key move up to ${esc(v)} ${esc(info.symbol)} per day.`, { to: W.address, data: T.setting('setTokenLimit', [info.address, T.parseUnits(v, info.decimals)]) }, `${esc(info.symbol)} daily limit is now ${esc(v)}.`);
}
async function setAllowed(on) { const a = $('#app-addr').value.trim(); if (!T.isAddress(a)) return say('err', 'Enter the contract address.'); await vaultAction(`${on ? 'Allow' : 'Stop allowing'} the spending key to call ${T.short(a)} with any instruction.`, { to: W.address, data: T.setting('setAllowedTarget', [T.getAddress(a), on]) }, `${T.short(a)} is ${on ? 'now allowed' : 'no longer allowed'}.`); }
async function rotate() {
  const pw = await modal('Replace the spending key', 'new Falcon-512 key', `<p>A new spending key is generated on this device and the vault installs it. The old key stops working at once.</p><label class="f"><span>Password for the new key</span><input id="pw" type="password" autocomplete="new-password"></label>`, (m) => { const v = $('#pw', m).value; if (v.length < 8) throw new Error('Use at least 8 characters.'); return v; }, 'Generate');
  if (!pw) return; const seed = await askPhrase('Install the new spending key.'); if (!seed) return;
  await run('Replacing the spending key', async () => {
    const secret = T.rand(32), key = T.spendKey(secret), enc = await T.encryptSecret(secret, pw);
    const v = await T.buildVault(seed, W.address, { to: W.address, data: T.setting('setSpendKey', [key.hash]) }), rc = await T.submit(W.address, v.calldata);
    W.spendEnc = enc; W.spendKeyHash = key.hash; T.save(W); KEY = key; flash = { kind: 'ok', html: `New spending key installed. Vault key #${v.index} is burned. ${link(rc.transactionHash)}` };
  });
}
async function bind() { await run('Binding your address', async () => { const rc = await T.submit(T.cfg.factory, T.encodeFunctionData({ abi: T.FACTORY_ABI, functionName: 'bind', args: [W.address] }), 'wallet'); flash = { kind: 'ok', html: `Your browser wallet’s address now names this account as its successor. ${link(rc.transactionHash)}` }; }); }
async function lookup() { const a = $('#look').value.trim(); if (!T.isAddress(a)) return say('err', 'Enter an address.'); const s = await T.read(T.cfg.factory, T.FACTORY_ABI, 'successor', [T.getAddress(a)]); $('#lookout').innerHTML = /^0x0+$/.test(s) ? `<div class="note">${T.short(a)} has not named a Talon account.</div>` : `<div class="note ok">${T.short(a)} → <b>${s}</b></div>`; }

// ------------------------------------------------------------ onboarding
let draft = null;
async function create() {
  const pw = $('#pw1').value, lim = $('#lim').value.trim();
  if (pw.length < 8) return say('err', 'Use a password of at least 8 characters.'); if (pw !== $('#pw2').value) return say('err', 'The two passwords do not match.'); if (!(Number(lim) >= 0) || lim === '') return say('err', 'Enter a daily limit in HYPE.');
  busy = 'Generating a Falcon-512 key and the vault'; flash = null; render(); await new Promise((r) => setTimeout(r, 60));
  try { draft = await T.createWallet(pw, T.parseUnits(lim, 18)); } catch (e) { flash = { kind: 'err', html: esc(T.explain(e)) }; } busy = false; render();
}
function confirmDraft() { if (!$('#saved').checked) return say('err', 'Confirm that the vault phrase is written down.'); W = draft.wallet; KEY = draft.key; draft = null; T.save(W); flash = { kind: 'ok', html: 'Wallet saved on this device. Fund the address, then deploy the account.' }; refresh(); }
function downloadPhrase() { const blob = new Blob([`TALON vault phrase\nAccount: ${draft.wallet.address}\nNetwork: Elysium (${T.cfg.chainId})\n\n${draft.phrase}\n\nAnyone with these words controls the account. Keep this offline.\n`], { type: 'text/plain' }); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'talon-vault-' + draft.wallet.address.slice(2, 8) + '.txt'; a.click(); }
async function restore() {
  const pw = $('#rpw').value; if (pw.length < 8) return say('err', 'Use a password of at least 8 characters.');
  await run('Finding the account', async () => {
    const { seed, address } = await T.findByPhrase($('#rph').value), st = await T.accountState(address);
    const secret = T.rand(32), key = T.spendKey(secret), enc = await T.encryptSecret(secret, pw);
    const w = { v: 1, chainId: T.cfg.chainId, factory: T.cfg.factory, address, spendEnc: enc, spendKeyHash: key.hash, commit0: T.vaultCommitAt(seed, 0), limit: st.dailyLimit.toString(), created: Date.now(), tokens: [] };
    busy = 'Installing a new spending key with the vault'; render();
    const v = await T.buildVault(seed, address, { to: address, data: T.setting('setSpendKey', [key.hash]) }), rc = await T.submit(address, v.calldata);
    W = w; KEY = key; T.save(W); mode = null; flash = { kind: 'ok', html: `Account ${T.short(address)} restored with a new spending key. Vault key #${v.index} is burned. ${link(rc.transactionHash)}` };
  });
}
let mode = null, acts = [];
async function loadActivity() { try { acts = (await (await fetch('/api/activity/' + W.address)).json()).items || []; } catch { acts = []; } render(); }

// ------------------------------------------------------------ views
const flashHtml = () => (busy ? `<div class="note"><i class="spin"></i>&nbsp; ${esc(busy)}…</div>` : '') + (flash ? `<div class="note ${flash.kind}">${flash.html}</div>` : '');
function viewNoFactory() { return `<h1>Wallet</h1><div class="center"><div class="note va">The Talon contracts are not published on Elysium yet. The wallet opens here the moment the factory address is set. Until then the <a href="/#lab">lab on the front page</a> runs the same signatures in your browser.</div></div>`; }
function viewStart() {
  if (draft) return `<h1>Write this down</h1><div class="center"><div class="panel"><header><b>Vault phrase</b><span>shown once</span></header><div class="body">
    <p>These 24 words are your vault key. They move anything, change the limits and replace a lost spending key. They are not saved on this device.</p>
    <div class="phrase">${draft.phrase.split(' ').map((w) => `<span>${w}</span>`).join('')}</div>
    <div class="acts"><button class="btn sm line" id="dl">Download as a file</button><button class="btn sm line" id="cp">Copy</button></div>
    <label style="display:flex;gap:10px;align-items:flex-start;margin-top:18px;font-size:15px"><input type="checkbox" id="saved" style="width:22px;height:22px;flex:none"> I have written the phrase down and stored it offline.</label>
    ${flashHtml()}<div class="acts"><button class="btn" id="ok">Continue</button></div></div></div></div>`;
  if (mode === 'restore') return `<h1>Restore</h1><div class="center"><div class="panel"><header><b>From the vault phrase</b><span>new spending key</span></header><div class="body">
    <p>The vault phrase finds your account and installs a fresh spending key on this device. The old spending key stops working.</p>
    <label class="f"><span>Vault phrase</span><textarea id="rph" spellcheck="false" autocomplete="off" placeholder="24 words"></textarea></label>
    <label class="f"><span>New password for this device</span><input id="rpw" type="password" autocomplete="new-password"></label>
    ${flashHtml()}<div class="acts"><button class="btn red" id="rgo">Restore</button><button class="btn line" id="back">Back</button></div></div></div></div>`;
  return `<h1>New wallet</h1><div class="center"><div class="panel"><header><b>Two keys</b><span>Falcon-512 + one-time vault</span></header><div class="body">
    <p>The spending key stays on this device, encrypted with your password. The vault key is a 24-word phrase you keep offline.</p>
    <label class="f"><span>Password</span><input id="pw1" type="password" autocomplete="new-password"></label>
    <label class="f"><span>Repeat password</span><input id="pw2" type="password" autocomplete="new-password"></label>
    <label class="f"><span>Daily limit for the spending key, in HYPE</span><input id="lim" inputmode="decimal" value="5"></label>
    ${flashHtml()}<div class="acts"><button class="btn" id="mk">Create wallet</button><button class="btn line" id="rs">Restore from a vault phrase</button></div></div></div></div>`;
}
function viewMain() {
  const s = S; if (!s) return `<h1>Wallet</h1><div class="note"><i class="spin"></i>&nbsp; Reading the account…</div>`;
  const used = s.deployed && s.dailyLimit > 0n ? Number((s.dailyLimit - s.remaining) * 24n / s.dailyLimit) : 0;
  const side = `<div><div class="acct"><div class="lbl">Talon account · Elysium</div><div class="addr"><span id="addr">${s.address}</span><button class="chip" id="copy">copy</button></div>
    <div class="bal">${T.fmt(s.balance)}<small>HYPE</small></div>
    ${s.deployed ? `<div class="meter"><div class="lbl">Spending key · today</div><div class="bar">${Array.from({ length: 24 }, (_, i) => `<i class="${i < 24 - used ? '' : 'off'}"></i>`).join('')}</div><div class="cap"><span>${T.fmt(s.remaining)} left</span><span>of ${T.fmt(s.dailyLimit)} HYPE</span></div></div>` : ''}
    <dl class="kv">${s.deployed ? `<div><dt>Spending key</dt><dd>${KEY ? '<span class="chip k">unlocked</span>' : '<button class="chip" id="unlock">locked · unlock</button>'}</dd></div><div><dt>Vault keys burned</dt><dd>${s.vaultIndex}</dd></div><div><dt>Actions signed</dt><dd>${s.nonce}</dd></div>` : `<div><dt>Status</dt><dd><span class="chip r">not deployed</span></dd></div>`}
    ${s.tokens.map((t) => `<div><dt>${esc(t.symbol)}</dt><dd>${T.fmt(t.balance, t.decimals)}${s.deployed ? ` · ${t.daily > 0n ? T.fmt(t.left, t.decimals) + ' left today' : 'vault only'}` : ''}</dd></div>`).join('')}</dl>
    <div class="acts">${T.cfg.faucet ? '<button class="btn sm line" id="faucet">Local faucet</button>' : ''}<button class="btn sm line" id="lock">Lock</button><button class="btn sm line" id="forget">Remove from device</button></div></div></div>`;
  let main;
  if (!s.deployed) main = `<div class="panel"><header><b>Deploy the account</b><span>one transaction</span></header><div class="body"><p>This address is already yours: it is fixed by your two keys, and it can receive funds now. Deploying puts the contract there so the keys can sign.</p>
      <dl class="rows" style="margin-top:14px"><div><dt>Daily limit</dt><dd>${T.fmt(W.limit)} HYPE</dd></div><div><dt>Gas paid by</dt><dd>${T.cfg.courier ? 'the site’s courier' : 'your browser wallet'}</dd></div></dl>${flashHtml()}<div class="acts"><button class="btn" id="activate">Deploy account</button></div></div></div>`;
  else {
    const T_ = { send: 'Send', vault: 'Vault', registry: 'Registry', activity: 'Activity' };
    const body = {
      send: () => `<label class="f"><span>Asset</span><select id="asset"><option value="native">HYPE</option>${s.tokens.map((t) => `<option value="${t.address}">${esc(t.symbol)}</option>`).join('')}</select></label>
        <div class="row2"><label class="f"><span>To</span><input id="to" placeholder="0x…" spellcheck="false" autocomplete="off"></label><label class="f"><span>Amount</span><input id="amt" inputmode="decimal" placeholder="0.0" autocomplete="off"></label></div>
        <div id="which"></div>${flashHtml()}<div class="acts"><button class="btn" id="send">Send</button></div>`,
      vault: () => `<p>Everything here is signed by the vault phrase. Each action burns one one-time key; ${s.vaultIndex} burned so far.</p>
        <h3 class="wide" style="font-size:13px;margin-top:22px">Daily limit</h3><div class="row2"><label class="f"><span>HYPE per day for the spending key</span><input id="newlimit" inputmode="decimal" value="${T.formatUnits(s.dailyLimit, 18)}"></label><label class="f"><span>&nbsp;</span><button class="btn sm red" id="setlimit" style="width:100%;min-height:52px">Set</button></label></div>
        <h3 class="wide" style="font-size:13px;margin-top:26px">Token limit</h3><div class="row2"><label class="f"><span>Token contract</span><input id="tok" placeholder="0x…" spellcheck="false" value="${s.tokens[0]?.address || ''}"></label><label class="f"><span>Per day</span><input id="toklimit" inputmode="decimal" placeholder="0"></label></div><div class="acts"><button class="btn sm red" id="settok">Set token limit</button></div>
        <h3 class="wide" style="font-size:13px;margin-top:26px">Allowed apps</h3><label class="f"><span>Contract the spending key may call</span><input id="app-addr" placeholder="0x…" spellcheck="false"></label><div class="acts"><button class="btn sm red" id="allow">Allow</button><button class="btn sm line" id="disallow">Remove</button></div>
        <h3 class="wide" style="font-size:13px;margin-top:26px">Spending key</h3><p style="font-size:15px;margin-top:8px">Lost or exposed the device? Replace the Falcon key. The account address does not change.</p><div class="acts"><button class="btn sm red" id="rotate">Replace spending key</button></div>${flashHtml()}`,
      registry: () => `<p>Name this account as the successor of an address you already use. It is one transaction from that address, and it can be read by any contract on Elysium.</p><div class="acts"><button class="btn sm" id="bind">Bind my browser wallet’s address</button></div>
        <h3 class="wide" style="font-size:13px;margin-top:26px">Look up an address</h3><div class="row2"><label class="f"><span>Address</span><input id="look" placeholder="0x…" spellcheck="false"></label><label class="f"><span>&nbsp;</span><button class="btn sm line" id="lookgo" style="width:100%;min-height:52px">Look up</button></label></div><div id="lookout"></div>${flashHtml()}`,
      activity: () => `<div class="list">${acts.length ? acts.map((a) => { const A = a.args, map = { Spent: ['Spending key', A.data && A.data !== '0x' ? `call to ${T.short(A.to)}` : `${T.fmt(A.value || 0)} HYPE to ${T.short(A.to)}`], VaultUsed: ['Vault key #' + A.index, (A.to?.toLowerCase() === W.address.toLowerCase() ? 'settings change' : A.data && A.data !== '0x' ? `call to ${T.short(A.to)}` : `${T.fmt(A.value || 0)} HYPE to ${T.short(A.to)}`) + (A.success === false ? ' · call failed' : '')], Received: ['Received', `${T.fmt(A.value || 0)} HYPE from ${T.short(A.from)}`], SpendKeyChanged: ['Settings', 'spending key replaced'], DailyLimitChanged: ['Settings', `daily limit ${T.fmt(A.dailyLimit || 0)} HYPE`], TokenLimitChanged: ['Settings', `token limit for ${T.short(A.token)}`], AllowedTargetChanged: ['Settings', `${T.short(A.target)} ${A.allowed ? 'allowed' : 'removed'}`] }[a.event] || [a.event, '']; return `<div class="it"><b class="mono">${map[0]}</b><span>${map[1]}</span><small>${link(a.tx)}</small></div>`; }).join('') : '<div class="it"><span></span><span>Nothing yet.</span><span></span></div>'}</div>`,
    };
    main = `<div class="panel"><div class="tabs" role="tablist">${Object.entries(T_).map(([k, v]) => `<button role="tab" aria-selected="${tab === k}" data-tab="${k}">${v}</button>`).join('')}</div><div class="body">${body[tab]()}</div></div>`;
  }
  return `<h1>Wallet</h1><div class="grid">${side}${main}</div>`;
}
function render() {
  const keep = {}; root.querySelectorAll('input,select,textarea').forEach((e) => { if (e.id && e.type !== 'password') keep[e.id] = e.type === 'checkbox' ? e.checked : e.value; });
  root.innerHTML = !T.cfg ? '' : !T.cfg.factory ? viewNoFactory() : W ? viewMain() : viewStart();
  for (const id in keep) { const e = document.getElementById(id); if (e) { if (e.type === 'checkbox') e.checked = keep[id]; else if (keep[id] !== '') e.value = keep[id]; } }
  const on = (id, fn) => { const e = document.getElementById(id); if (e) e.onclick = fn; };
  on('mk', create); on('rs', () => { mode = 'restore'; flash = null; render(); }); on('back', () => { mode = null; flash = null; render(); }); on('rgo', restore);
  on('ok', confirmDraft); on('dl', downloadPhrase); on('cp', () => navigator.clipboard.writeText(draft.phrase));
  on('activate', activate); on('faucet', faucet); on('send', send); on('setlimit', setLimit); on('settok', setTokenLimit); on('allow', () => setAllowed(true)); on('disallow', () => setAllowed(false)); on('rotate', rotate); on('bind', bind); on('lookgo', lookup);
  on('copy', () => { navigator.clipboard.writeText(W.address); document.getElementById('copy').textContent = 'copied'; });
  on('unlock', async () => { try { await needKey(); } catch {} render(); }); on('lock', () => { KEY = null; render(); });
  on('forget', async () => { const ok = await modal('Remove from this device', 'the account stays on-chain', '<p>This deletes the encrypted spending key from this browser. The account and its funds are untouched; the vault phrase restores access.</p>', () => true, 'Remove', true); if (ok) { T.forget(); W = null; KEY = null; S = null; render(); } });
  root.querySelectorAll('[data-tab]').forEach((b) => b.onclick = () => { tab = b.dataset.tab; flash = null; render(); if (tab === 'activity') loadActivity(); });
  const which = document.getElementById('which'); if (which && S?.deployed) { const upd = () => { const asset = $('#asset').value, amt = $('#amt').value.trim(); if (!(Number(amt) > 0)) { which.innerHTML = ''; return; } let within; try { if (asset === 'native') within = T.parseUnits(amt, 18) <= S.remaining; else { const t = S.tokens.find((x) => x.address === asset); within = T.parseUnits(amt, t.decimals) <= t.left; } } catch { which.innerHTML = ''; return; } which.innerHTML = within ? '<div class="note sp">Inside today’s limit. Signs with the <b>spending key</b> on this device.</div>' : '<div class="note va">Above today’s limit. Signs with the <b>vault phrase</b> and burns one one-time key.</div>'; }; $('#asset').onchange = upd; $('#amt').oninput = upd; upd(); }
}
(async () => { try { await T.loadConfig(); } catch (e) { root.innerHTML = '<div class="note err">Could not reach the server.</div>'; return; } W = T.stored(); render(); if (W) refresh(); setInterval(() => { if (W && !busy && !document.querySelector('.modal') && document.activeElement?.tagName !== 'INPUT' && document.activeElement?.tagName !== 'TEXTAREA') refresh(); }, 12000); })();
