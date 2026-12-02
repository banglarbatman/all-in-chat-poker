/* Integration test for the multiplayer server.
   node tests/net.js   — boots the server on a test port, drives real websockets. */
'use strict';
const { spawn } = require('child_process');
const path = require('path');
const WebSocket = require('ws');

const PORT = 8799;
const URL = `ws://127.0.0.1:${PORT}/pokerws`;
let fails = 0;
const ok = (c, m) => { console.log((c ? '  ok   ' : '  FAIL ') + m); if (!c) fails++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

function client(name) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(URL, { headers: { Origin: 'http://127.0.0.1:8099' } });
    const inbox = [];
    ws.on('message', b => { try { inbox.push(JSON.parse(b.toString())); } catch (e) {} });
    ws.on('open', () => resolve({ ws, inbox, name, send: o => ws.send(JSON.stringify(o)) }));
    ws.on('error', reject);
  });
}
const last = (c, t) => [...c.inbox].reverse().find(m => m.t === t);

(async () => {
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'server.js')], {
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', ORIGINS: '*', MAX_SEATS: '4', HUMAN_CLOCK: '900', DEBUG_SETTLE: '1' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let log = '';
  srv.stdout.on('data', d => { log += d; });
  srv.stderr.on('data', d => { log += d; });

  for (let i = 0; i < 40; i++) {
    await sleep(150);
    try { const r = await fetch(`http://127.0.0.1:${PORT}/health`); if (r.ok) break; } catch (e) {}
  }

  const a = await client('Ana');
  const b = await client('Ben');
  a.send({ t: 'join', name: 'Ana', token: 'tok-ana' });
  await sleep(400);
  ok(!!last(a, 'joined'), 'first player joins and is seated');
  const seatA = last(a, 'joined').you.seat;
  ok(seatA >= 0, 'seat assigned: ' + seatA);

  b.send({ t: 'join', name: 'Ben', token: 'tok-ben' });
  await sleep(500);
  const stB = last(b, 'state');
  ok(!!stB && stB.you.seat >= 0, 'second player seated as well');
  ok(stB.st.seats.filter(s => s.kind === 'human').length === 2, 'table shows two humans');

  /* privacy: no message to A may carry another seat's hole cards */
  const leak = a.inbox.some(m => m.t === 'state' && m.st.seats && m.st.seats.some(s => Array.isArray(s.hole)));
  const selfOnly = a.inbox.filter(m => m.t === 'state').every(m => !m.you || m.you.hole.length <= 2);
  ok(!leak, 'no opponent hole cards in any state message');
  ok(selfOnly, 'own cards only, at most two');

  /* chat both ways */
  a.send({ t: 'chat', text: 'hello table' });
  await sleep(600);
  const gotChat = b.inbox.some(m => m.t === 'chat' && m.m.text === 'hello table' && m.m.name === 'Ana');
  ok(gotChat, 'chat from Ana reaches Ben');

  /* act when it is our turn, using the legal shape the client gets */
  let acted = 0;
  const t0 = Date.now();
  while (Date.now() - t0 < 20000) {
    for (const c of [a, b]) {
      const st = last(c, 'state');
      if (!st || !st.legal || st.st.phase !== 'hand') continue;
      if (st.st.toAct !== st.you.seat) continue;
      c.send({ t: 'act', kind: st.legal.canCheck ? 'check' : 'call' });
      acted++;
      await sleep(220);
    }
    const s = last(a, 'state');
    if (s && s.st.handNo >= 2 && s.st.phase !== 'hand') break;
    await sleep(120);
  }
  ok(acted > 0, 'players could act on their turn (' + acted + ' actions)');
  ok(last(a, 'state').st.handNo >= 1, 'hands are being dealt');

  /* chips are conserved: stacks + pot equal the table total */
  const s = last(a, 'state').st;
  const total = s.seats.reduce((x, y) => x + y.stack, 0) + s.pot;
  ok(total === s.seats.length * 2000, 'chips conserved across the table: ' + total + ' ' +
     JSON.stringify({ phase: s.phase, street: s.street, pot: s.pot, stacks: s.seats.map(x => x.stack), committed: s.seats.map(x => x.committed) }));

  /* table limit */
  const cs = [];
  for (let i = 0; i < 3; i++) { const c = await client('C' + i); c.send({ t: 'join', name: 'C' + i, token: 'tok-c' + i }); cs.push(c); }
  await sleep(900);
  const seated = last(a, 'state').st.seats.filter(x => x.kind === 'human').length;
  ok(seated <= 4, 'never more humans than seats: ' + seated + '/4');

  /* leaving frees the seat */
  b.ws.close();
  await sleep(2600);
  const after = last(a, 'state');
  if (after) ok(after.st.seats.filter(x => x.kind === 'human').length <= 3, 'dropped player gives the seat back');

  console.log(fails ? `\nFAILED ${fails}` : '\nALL PASS');
  for (const c of [a, b, ...cs]) { try { c.ws.close(); } catch (e) {} }
  srv.kill('SIGTERM');
  if (fails) console.log(log.slice(-2500));
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
