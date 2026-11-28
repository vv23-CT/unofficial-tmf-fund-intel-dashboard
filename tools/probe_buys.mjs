// ONE-TIME PROBE (throwaway branch): what does the fund desk do after a bell? Read-only, public RPC. Output: probe_out.txt
import fs from 'node:fs';
const RPC = 'https://rpc.mainnet.chain.robinhood.com';
const DESK = '0xca50244f9135ed70add8d3cbd50ef6f6a76ba654';
const BELL_BLOCK = 124504955; // week 5 start (Fri Nov 20, 8 PM UTC bell), from chain.json
const sleep = ms => new Promise(r => setTimeout(r, ms));
const out = []; const P = (...a) => { const s = a.join(' '); console.log(s); out.push(s); };
function keccak(str) {
  const RC = [1n,0x8082n,0x800000000000808an,0x8000000080008000n,0x808bn,0x80000001n,0x8000000080008081n,0x8000000000008009n,0x8an,0x88n,0x80008009n,0x8000000an,0x8000808bn,0x800000000000008bn,0x8000000000008089n,0x8000000000008003n,0x8000000000008002n,0x8000000000000080n,0x800an,0x800000008000000an,0x8000000080008081n,0x8000000000008080n,0x80000001n,0x8000000080008008n];
  const r = [0,1,62,28,27,36,44,6,55,20,3,10,43,25,39,41,45,15,21,8,18,2,61,56,14]; const M = (1n << 64n) - 1n;
  const rot = (x, n) => n === 0 ? x : ((x << BigInt(n)) | (x >> BigInt(64 - n))) & M;
  const bytes = [...Buffer.from(str)]; bytes.push(1); while (bytes.length % 136) bytes.push(0); bytes[bytes.length - 1] |= 0x80;
  const s = Array(25).fill(0n);
  for (let o = 0; o < bytes.length; o += 136) { for (let i = 0; i < 17; i++) { let v = 0n; for (let b = 7; b >= 0; b--) v = (v << 8n) | BigInt(bytes[o + i * 8 + b]); s[i] ^= v; }
    for (let rd = 0; rd < 24; rd++) { const C = [0,1,2,3,4].map(x => s[x] ^ s[x+5] ^ s[x+10] ^ s[x+15] ^ s[x+20]); for (let x = 0; x < 5; x++) { const D = C[(x+4)%5] ^ rot(C[(x+1)%5], 1); for (let y = 0; y < 25; y += 5) s[x+y] ^= D; }
      const B = Array(25); for (let x = 0; x < 5; x++) for (let y = 0; y < 5; y++) B[y + ((2*x + 3*y) % 5) * 5] = rot(s[x + 5*y], r[x + 5*y]);
      for (let x = 0; x < 5; x++) for (let y = 0; y < 5; y++) s[x + 5*y] = B[x + 5*y] ^ (~B[(x+1)%5 + 5*y] & M & B[(x+2)%5 + 5*y]); s[0] ^= RC[rd]; } }
  let h = ''; for (let i = 0; i < 4; i++) { let v = s[i]; for (let b = 0; b < 8; b++) { h += (v & 0xffn).toString(16).padStart(2, '0'); v >>= 8n; } } return h;
}
const sel = sig => keccak(sig).slice(0, 8);
let id = 1;
async function rpc(method, params, soft = false) {
  for (let i = 0; i < 4; i++) {
    try { const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: id++, method, params }) });
      if (r.ok) { const j = await r.json(); if (j.result !== undefined) return j.result; if (soft) return { error: j.error }; throw new Error(JSON.stringify(j.error)); } } catch (e) { if (i === 3) throw e; }
    await sleep(1500 * (i + 1)); }
  throw new Error('RPC unavailable');
}
const pad = n => BigInt(n).toString(16).padStart(64, '0');
const call = (to, s, ...a) => rpc('eth_call', [{ to, data: '0x' + s + a.map(pad).join('') }, 'latest']);
const head = parseInt(await rpc('eth_blockNumber', []), 16);
P('head block', head, 'bell block', BELL_BLOCK, 'blocks since bell', head - BELL_BLOCK);
const n = Number(BigInt((await call(DESK, sel('registryCount()'))).slice(0, 66)));
const toks = {};
for (let i = 0; i < n; i++) { const a = '0x' + (await call(DESK, sel('registry(uint256)'), i)).slice(26, 66); let sym = '?', dec = 18;
  try { const h = await call(a, sel('symbol()')); const len = parseInt(h.slice(66, 130), 16); sym = Buffer.from(h.slice(130, 130 + len * 2), 'hex').toString(); } catch {}
  try { dec = Number(BigInt((await call(a, sel('decimals()'))).slice(0, 66))); } catch {}
  toks[a.toLowerCase()] = { sym, dec }; }
P('desk registry tokens:', Object.values(toks).map(t => t.sym).join(', '));
const tsCache = new Map(); const ts = async b => { if (!tsCache.has(b)) tsCache.set(b, parseInt((await rpc('eth_getBlockByNumber', ['0x' + b.toString(16), false])).timestamp, 16)); return tsCache.get(b); };
const iso = t => new Date(t * 1000).toISOString().replace('.000Z', 'Z');
async function logs(filter, from, to) { const all = []; let step = 200000, f = from;
  while (f <= to) { const t = Math.min(f + step - 1, to); const r = await rpc('eth_getLogs', [{ ...filter, fromBlock: '0x' + f.toString(16), toBlock: '0x' + t.toString(16) }], true);
    if (r.error) { if (step <= 500) { P('getLogs failed', JSON.stringify(r.error).slice(0, 200)); break; } step = Math.floor(step / 4); continue; } all.push(...r); f = t + 1; if (r.length < 2000 && step < 2_000_000) step *= 2; } return all; }
const from = BELL_BLOCK - 1000;
const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const deskTopic = '0x' + pad(DESK);
// 1) every event the desk itself emits since the bell
const dl = await logs({ address: DESK }, from, head);
P('\n== desk own events since bell:', dl.length);
const by = {}; for (const l of dl) (by[l.topics[0]] ||= []).push(l);
for (const [t, ls] of Object.entries(by)) { P('topic0', t, 'count', ls.length);
  for (const l of ls.slice(0, 6)) P('   block', parseInt(l.blockNumber, 16), iso(await ts(parseInt(l.blockNumber, 16))), 'tx', l.transactionHash, 'topics', l.topics.slice(1).join(','), 'data', l.data.slice(0, 194)); }
// 2) token transfers in and out of the desk (any token)
for (const [label, topics] of [['INTO desk', [TRANSFER, null, deskTopic]], ['OUT of desk', [TRANSFER, deskTopic]]]) {
  const tl = await logs({ topics }, from, head);
  P('\n== transfers', label, 'since bell:', tl.length);
  const agg = {}; for (const l of tl) { const t = toks[l.address.toLowerCase()]; const k = t ? t.sym : l.address; (agg[k] ||= []).push(l); }
  for (const [k, ls] of Object.entries(agg)) { P(k, 'transfers', ls.length);
    for (const l of ls.slice(0, 8)) { const b = parseInt(l.blockNumber, 16); const t = toks[l.address.toLowerCase()]; const amt = t ? Number(BigInt(l.data.slice(0, 66))) / 10 ** t.dec : l.data.slice(0, 66);
      P('   block', b, iso(await ts(b)), 'amount', amt, 'tx', l.transactionHash, 'counterparty', '0x' + (label === 'INTO desk' ? l.topics[1] : l.topics[2]).slice(26)); } } }
fs.writeFileSync('probe_out.txt', out.join('\n') + '\n');
