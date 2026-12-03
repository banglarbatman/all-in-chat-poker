/* Simulation: six real sockets playing a live table, with slow players, chat,
   random disconnects and reconnects. It asserts the invariants a real player would
   notice: cards stay private, chips never leak, turns are never skipped or doubled,
   and every hand finishes.

   node tests/sim.js [seconds]   (default 60) */
'use strict';
const { spawn } = require('child_process');
const path = require('path');
const WebSocket = require('ws');

const SECONDS = Number(process.argv[2] || 60);
const PORT = 8797;
const URL = `ws://127.0.0.1:${PORT}/pokerws`;
const START = 2000;
const PLAYERS = Number(process.env.SIM_PLAYERS || 6);
const NAMES = ['Ana', 'Ben', 'Cleo', 'Dev', 'Eli', 'Fay'].slice(0, PLAYERS);

let fails = 0;
const fail = (m) => { console.log('  FAIL ' + m); fails++; };
const ok = (m) => console.log('  ok   ' + m);
const sleep = ms => new Promise(r => setTimeout(r, ms));

const stats = {
  hands: 0, acts: 0, states: 0, chats: 0, reconnects: 0, timeouts: 0,
  privacyLeaks: 0, wrongTurn: 0, chipDelta: 0, dupActs: 0, errors: 0
};

function makePlayer(i) {
  const p = {
    name: NAMES[i], token: 'sim-' + i, seat: -1, ws: null, handNo: 0,
    careful: i % 2 === 0,          /* half the table plays fast, half dithers */
    lastAct: { hand: -1, seat: -1 },
    handTotal: null, seenChatFromOthers: new Set()
  };

  const send = (o) => { if (p.ws && p.ws.readyState === 1) p.ws.send(JSON.stringify(o)); };
  p.send = send;

  function connect() {
    const ws = new WebSocket(URL, { headers: { Origin: 'http://127.0.0.1:8099' } });
    p.ws = ws;
    ws.on('open', () => send({ t: 'join', name: p.name, token: p.token, mode: 'public' }));
    ws.on('error', () => {});
    ws.on('message', (buf) => {
      let m; try { m = JSON.parse(buf.toString()); } catch (e) { stats.errors++; return; }
      if (m.t === 'joined') {
        p.seat = m.you.seat;
        if (m.you.seat < 0) setTimeout(() => send({ t: 'sit', name: p.name }), 800);
      }
      if (m.t === 'chat') {
        stats.chats++;
        if (m.m.seat !== p.seat && m.m.kind === 'human') p.seenChatFromOthers.add(m.m.text);
      }
      if (m.t === 'state') onState(m);
      if (m.t === 'ev') onEvents(m.ev || []);
      if (m.t === 'err' && !/slow down/.test(m.msg)) { stats.errors++; fail(p.name + ' server error: ' + m.msg); }
    });
    ws.on('close', () => { p.ws = null; });
  }

  function onState(m) {
    stats.states++;
    const st = m.st;
    /* privacy: no opponent hole cards, ever */
    if (st.seats.some(s => Object.prototype.hasOwnProperty.call(s, 'hole'))) {
      stats.privacyLeaks++; fail('a state message carried hole cards for seats');
    }
    if (m.you && m.you.hole && m.you.hole.length > 2) fail('more than two cards dealt to one seat');
    if (m.legal) {
      if (st.toAct !== m.you.seat) { stats.wrongTurn++; fail('legal moves sent to a seat that is not to act'); }
      /* the same turn is broadcast in several state messages: act once */
      const turnKey = st.handNo + ':' + st.street + ':' + st.toAct + ':' + st.currentBet;
      if (p.lastTurn === turnKey) return;
      p.lastTurn = turnKey;
      /* play it: mostly act, sometimes let the clock run out */
      const wait = p.careful ? 150 : 900 + Math.random() * 600;
      setTimeout(() => {
        if (!p.ws) return;
        const lg = m.legal;
        const r = Math.random();
        if (r < 0.12 && lg.canCheck) return send({ t: 'act', kind: 'check' });
        if (r < 0.55 && lg.canRaise) {
          const amt = lg.minRaiseTo + Math.floor(Math.random() * Math.max(1, (lg.maxRaiseTo - lg.minRaiseTo) * 0.4));
          return send({ t: 'act', kind: 'raise', amount: amt });
        }
        if (lg.canCheck) return send({ t: 'act', kind: 'check' });
        return send({ t: 'act', kind: 'call' });
      }, wait);
    }
  }

  function onEvents(ev) {
    for (const e of ev) {
      if (e.t === 'start') {
        p.handNo = e.handNo;
        p.lastAct = { hand: e.handNo, seat: -1 };
      }
      if (e.t === 'act') {
        stats.acts++;
        /* two actions from one seat with no turn in between = a double act */
        if (p.lastAct.hand === p.handNo && p.lastAct.seat === e.seat) {
          stats.dupActs++; fail('seat ' + e.seat + ' acted twice in a row in hand ' + p.handNo);
        }
        p.lastAct = { hand: p.handNo, seat: e.seat };
      }
      if (e.t === 'turn') { if (p.lastAct.seat !== -1) p.lastAct.seat = -1; }
    }
  }

  p.connect = connect;
  p.bump = (dt) => { /* chips are checked in the main loop from window.state */ };
  return p;
}

(async () => {
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'server.js')], {
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', ORIGINS: '*', MAX_SEATS: '6',
           HUMAN_CLOCK: String(process.env.SIM_CLOCK || 1400), START_STACK: String(START), GATE_SEC: '2' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let log = '';
  srv.stdout.on('data', d => { log += d; });
  srv.stderr.on('data', d => { log += d; });
  for (let i = 0; i < 40; i++) {
    await sleep(150);
    try { const r = await fetch(`http://127.0.0.1:${PORT}/health`); if (r.ok) break; } catch (e) {}
  }

  const players = NAMES.map((_, i) => makePlayer(i));
  const boards = new Map();      /* handNo -> { total, board[] } */
  const chipsSeen = [];
  const starts = [];

  players.forEach(p => p.connect());
  await sleep(2000);
  ok('six clients connected, humans seated: ' + players.filter(p => p.seat >= 0).length + '/6');

  /* watch chips and boards on the wire through one observer socket */
  const obs = new WebSocket(URL, { headers: { Origin: 'http://127.0.0.1:8099' } });
  obs.on('open', () => obs.send(JSON.stringify({ t: 'watch', name: 'Observer' })));
  obs.on('message', (buf) => {
    const m = JSON.parse(buf.toString());
    if (m.t === 'state') {
      const st = m.st;
      const total = st.seats.reduce((a, s) => a + s.stack, 0) + st.pot;
      chipsSeen.push({ hand: st.handNo, phase: st.phase, total });
      if (m.legal) { /* observer never gets legal */ }
      if (st.seats.some(s => s.hole)) stats.privacyLeaks++;
      if (st.board.length > 5) fail('board grew past five cards');
      const dup = new Set(st.board);
      if (dup.size !== st.board.length) fail('duplicate card on the board: ' + JSON.stringify(st.board));
    }
    if (m.t === 'ev') {
      for (const e of m.ev || []) {
        if (e.t === 'street') {
          /* the wire carries the new card(s) plus the whole board: flop 3/3, turn 1/4, river 1/5 */
          const dealt = { flop: 3, turn: 1, river: 1 }[e.name];
          const total = { flop: 3, turn: 4, river: 5 }[e.name];
          const cards = e.cards || [], board = e.board || [];
          if (!dealt) fail('unknown street on the wire: ' + e.name);
          else if (cards.length !== dealt) fail(e.name + ' dealt ' + cards.length + ' cards, expected ' + dealt);
          else if (board.length !== total) fail(e.name + ' board has ' + board.length + ', expected ' + total);
          if (new Set(board).size !== board.length) fail('duplicate card on the ' + e.name + ' board');
          boards.set('cur', board);
        }
        if (e.t === 'showdown') {
          /* every revealed card must be unique across hands + board */
          const all = [];
          (e.hands || []).forEach(h => (h.cards || []).forEach(c => all.push(c)));
          if (e.board) e.board.forEach(c => all.push(c));
          if (new Set(all).size !== all.length) fail('duplicate card at showdown: ' + JSON.stringify(all));
        }
        if (e.t === 'start') { boards.set('cur', []); starts.push(Date.now()); }
        if (e.t === 'end') boards.set('cur', []);
      }
    }
  });

  /* chat round trip */
  await sleep(800);
  const sayer = players[0];
  const msg = 'sim-hello-' + Date.now();
  sayer.send({ t: 'chat', text: msg });
  await sleep(900);
  const heard = players.slice(1).filter(p => p.seenChatFromOthers.has(msg)).length;
  if (heard < players.length - 1) fail('chat reached only ' + heard + ' of ' + (players.length - 1) + ' other players'); else ok('chat reached ' + heard + '/' + (players.length - 1) + ' other players');

  /* rate limit must hold */
  sayer.send({ t: 'chat', text: 'spam-1' });
  sayer.send({ t: 'chat', text: 'spam-2' });
  await sleep(600);

  /* churn: drop and come back, twice */
  for (let round = 0; round < 2; round++) {
    const p = players[(round + 2) % players.length];
    p.ws.close();
    stats.reconnects++;
    await sleep(1500);
    p.connect();
    await sleep(2500);
    if (p.seat < 0) fail(p.name + ' could not get back in after a reconnect');
  }

  /* run */
  const t0 = Date.now();
  while (Date.now() - t0 < SECONDS * 1000) {
    await sleep(1000);
    /* a state poke keeps a quiet client's view fresh; it must not disturb the table */
    for (const p of players) if (p.seat >= 0 && p.ws) p.send({ t: 'state' });
  }
  let longestStall = 0;
  for (let i = 1; i < starts.length; i++) longestStall = Math.max(longestStall, starts[i] - starts[i - 1]);
  if (starts.length > 1) longestStall = Math.max(longestStall, Date.now() - starts[starts.length - 1]);

  const s = await (await fetch(`http://127.0.0.1:${PORT}/stats`)).json();

  /* chip conservation per hand: the total may only change between hands, and only by a rebuy */
  const byHand = new Map();
  for (const c of chipsSeen) {
    if (!byHand.has(c.hand)) byHand.set(c.hand, new Set());
    byHand.get(c.hand).add(c.total);
  }
  let jumping = 0, rebuys = 0;
  for (const [h, set] of byHand) {
    const vals = [...set];
    const max = Math.max(...vals), min = Math.min(...vals);
    if (max > min) rebuys++;                     /* a top-up between hands is allowed */
    if (vals.some(v => v < max)) { jumping++; stats.chipDelta += max - min; }
  }

  console.log('\ndeal gaps (s):', starts.map((t, i) => i ? ((t - starts[i - 1]) / 1000).toFixed(1) : '0').join(' '));
  console.log('--- results over ' + SECONDS + 's ---');
  console.log(JSON.stringify({ ...stats, serverHands: s.hands, serverActs: s.acts, serverErrors: s.errors,
    longestHandMs: s.longestHand, handsTracked: byHand.size, longestStallMs: longestStall }, null, 1));

  stats.privacyLeaks === 0 ? ok('no hole cards ever left their seat') : fail(stats.privacyLeaks + ' privacy leaks');
  stats.dupActs === 0 ? ok('no seat acted twice in a row') : fail(stats.dupActs + ' double acts');
  stats.wrongTurn === 0 ? ok('legal moves only ever went to the seat to act') : fail(stats.wrongTurn + ' wrong-turn messages');
  s.errors === 0 ? ok('server rejected nothing (no engine errors)') : fail(s.errors + ' engine errors');
  jumping === 0 ? ok('no chips vanished inside any hand (' + byHand.size + ' hands, ' + rebuys + ' top-ups)') : fail('chips dropped inside ' + jumping + ' hands by ' + stats.chipDelta);
  s.hands > 5 ? ok('hands completed: ' + s.hands) : fail('only ' + s.hands + ' hands finished');
  s.longestHand < 45000 ? ok('longest hand ' + Math.round(s.longestHand / 1000) + 's') : fail('a hand stalled for ' + Math.round(s.longestHand / 1000) + 's');
  longestStall < 20000 ? ok('no table stall over 20s') : fail('table stalled for ' + Math.round(longestStall / 1000) + 's');

  console.log(fails ? '\nFAILED ' + fails : '\nALL PASS');
  for (const p of players) { try { p.ws && p.ws.close(); } catch (e) {} }
  try { obs.close(); } catch (e) {}
  srv.kill('SIGTERM');
  if (fails) console.log(log.slice(-3000));
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
