#!/usr/bin/env node
/* All In — multiplayer server.
   One authoritative hold'em table per room, bots filling empty seats, chat alongside.
   The rules engine is src/core.js loaded into a vm context, so the browser and the
   server run byte-identical poker logic while each room gets its own isolated state. */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

const CORE = fs.readFileSync(path.join(__dirname, '..', 'src', 'core.js'), 'utf8');
const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || '0.0.0.0';
const MAX_SEATS = Number(process.env.MAX_SEATS || 6);
const HUMAN_CLOCK = Number(process.env.HUMAN_CLOCK || 10000);
const START_STACK = Number(process.env.START_STACK || 2000);
const SB = 25;
const GATE_MS = Number(process.env.GATE_SEC || 40) * 1000;
const ORIGINS = (process.env.ORIGINS || 'https://banglarbatman.com,https://www.banglarbatman.com,https://staging.banglarbatman.com,http://127.0.0.1:8099,http://localhost:8099').split(',');

/* ---------- the engine, one vm context per room ---------- */
function newEngine(seats, stack, diff) {
  const noop = () => {};
  const sandbox = { Math, Date, JSON, console, parseInt, parseFloat, isNaN, setTimeout: noop, clearTimeout: noop };
  vm.createContext(sandbox);
  vm.runInContext(CORE, sandbox, { filename: 'core.js' });
  /* core.js carries the browser's sound module; on the server every method must be inert,
     and it must be inert *before* the first act(), which used to blow up halfway through a hand */
  if (sandbox.Snd && typeof sandbox.Snd === 'object') {
    for (const k of Object.keys(sandbox.Snd)) { try { sandbox.Snd[k] = noop; } catch (e) {} }
  }
  sandbox.seatTable('You', seats, stack);
  sandbox.state.diff = diff || 'sharp';
  sandbox.state.startStack = stack;
  return sandbox;
}

const pick = arr => arr[Math.floor(Math.random() * arr.length)];
const now = () => Date.now();
const clean = s => String(s == null ? '' : s).replace(/[<>"'`&]/g, '').replace(/\s+/g, ' ').trim().slice(0, 16);
const cleanMsg = s => String(s == null ? '' : s).replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 240);

/* ---------- rooms ---------- */
let roomSeq = 0;

class Room {
  constructor(opts) {
    this.id = opts.id || ('r' + (++roomSeq));
    this.name = opts.name || 'The Room';
    this.private = !!opts.private;
    this.maxSeats = Math.max(2, Math.min(MAX_SEATS, opts.maxSeats || MAX_SEATS));
    this.sb = SB;
    this.bb = SB * 2;
    this.stack = opts.stack || START_STACK;
    this.diff = opts.diff || 'sharp';
    this.ctx = newEngine(this.maxSeats, this.stack, this.diff);
    this.members = [];          /* seat -> {kind:'bot'|'human', name, ws, token, connected, leaving} */
    this.clients = new Set();   /* spectators + seated sockets */
    this.chat = [];
    this.timers = new Set();
    this.running = false;
    this.deadline = 0;
    this.handSnapshot = null;
    this.gateUntil = 0;          /* public room: 40s window for other people to take a seat */
    this.everStarted = false;
    this.startTimer = null;
    this.lastActivity = now();
    this.createdAt = now();
    this.stats = { hands: 0, acts: 0, errors: 0, longestHand: 0, handsStartedAt: 0 };

    const defs = this.ctx.SEATS_DEF;
    for (let i = 0; i < this.maxSeats; i++) {
      const d = defs[i % defs.length];
      this.members.push({ kind: 'bot', name: d.name, bot: d, seat: i });
      this.ctx.state.seats[i].name = d.name;
      this.ctx.state.seats[i].isBot = true;
      this.ctx.state.seats[i].bot = { aggr: d.aggr, bluff: d.bluff, tight: d.tight, talk: d.talk, style: d.style };
    }
  }

  humans() { return this.members.filter(m => m.kind === 'human').length; }
  seated(m) { return this.members.indexOf(m); }

  broadcast(obj, except) {
    const s = JSON.stringify(obj);
    for (const ws of this.clients) {
      if (ws === except) continue;
      if (ws.readyState === 1) { try { ws.send(s); } catch (e) { /* gone */ } }
    }
  }

  say(m) {
    const msg = { t: 'chat', m: { id: crypto.randomUUID().slice(0, 8), name: m.name, text: m.text,
      at: now(), seat: m.seat == null ? -1 : m.seat, kind: m.kind || 'human' } };
    this.chat.push(msg.m);
    if (this.chat.length > 80) this.chat.shift();
    this.broadcast(msg);
  }

  sys(text) { this.broadcast({ t: 'sys', text }); }

  /* public table state: never any hole cards except the asking seat's own */
  pub() {
    const S = this.ctx.state;
    return {
      phase: S.phase, street: S.street, board: S.board.slice(), pot: S.pot, handNo: S.handNo,
      button: S.button, toAct: S.toAct, currentBet: S.currentBet, minRaise: S.minRaise,
      sb: S.sb, bb: S.bb, deadline: this.deadline, gate: this.gateUntil > now() ? this.gateUntil : 0,
      room: {
        id: this.id, name: this.name, maxSeats: this.maxSeats, private: this.private,
        humans: this.humans(), diff: this.diff
      },
      seats: S.seats.slice(0, this.maxSeats).map((s, i) => {
        const m = this.members[i];
        return {
          i, name: s.name, stack: s.stack, folded: s.folded, allin: s.allin,
          committed: s.committed, inHand: s.inHand, lastAction: s.lastAction,
          kind: m.kind, connected: m.kind === 'human' ? !!m.connected : true,
          av: m.kind === 'bot' ? (m.bot && m.bot.av) || '' : ''
        };
      })
    };
  }

  sendState(ws) {
    if (!ws) return;
    const m = this.members[this.seatOf(ws)];
    const st = this.pub();
    const mine = this.seatOf(ws);
    const payload = { t: 'state', st };
    if (mine >= 0) {
      payload.you = { seat: mine, hole: this.ctx.state.seats[mine].hole.slice() };
      if (this.ctx.state.toAct === mine && this.ctx.state.phase === 'hand') {
        payload.legal = this.ctx.legalFor(mine);
      }
    }
    try { ws.send(JSON.stringify(payload)); } catch (e) {}
  }

  seatOf(ws) { return this.members.findIndex(m => m.kind === 'human' && m.ws === ws); }

  greet(ws, token) {
    const seat = this.seatOf(ws);
    this.broadcastState();
    const msg = { t: 'joined', you: { id: ws.id, name: ws.name, seat }, token,
      room: this.pub().room, chat: this.chat.slice(-40), state: this.pub() };
    try { ws.send(JSON.stringify(msg)); } catch (e) {}
    this.sendState(ws);
    return seat;
  }

  broadcastState() {
    for (const ws of this.clients) if (ws.readyState === 1) this.sendState(ws);
  }

  later(fn, ms) {
    const id = setTimeout(() => { this.timers.delete(id); fn(); }, ms);
    this.timers.add(id);
    return id;
  }

  clearTimers() { for (const t of this.timers) clearTimeout(t); this.timers.clear(); }

  /* ---------- hand flow ---------- */
  kick() {
    this.running = true;
    if (this.ctx.state.phase === 'hand') return;
    if (!this.everStarted && !this.private && !this.gateUntil) {
      this.gateUntil = now() + GATE_MS;
      this.broadcast({ t: 'gate', until: this.gateUntil });
      this.broadcastState();
    }
    this.scheduleStart(this.gateUntil > now() ? this.gateUntil - now() : 1200);
  }

  startNow() {
    if (this.everStarted) return;
    this.gateUntil = 0;
    if (this.startTimer) { clearTimeout(this.startTimer); this.timers.delete(this.startTimer); this.startTimer = null; this.startPending = false; }
    this.broadcast({ t: 'gate', until: 0 });
    this.scheduleStart(900);
  }

  /* exactly one hand can be pending: two scheduleStart calls used to re-deal mid-hand
     and throw the live pot away (chips vanished appeared at 75, the blinds) */
  scheduleStart(ms) {
    if (process.env.DEBUG_HAND) console.log('scheduleStart', ms, 'pending', this.startPending, 'running', this.running);
    if (this.startPending) return;
    this.startPending = true;
    this.startTimer = this.later(() => {
      if (process.env.DEBUG_HAND) console.log('start timer fired, humans', this.humans());
      this.startPending = false; this.startTimer = null; this.startHand();
    }, ms);
  }

  startHand() {
    if (!this.running) return;
    const S = this.ctx.state;
    if (S.phase === 'hand') { if (process.env.DEBUG_HAND) console.log('startHand blocked: phase hand, toAct', S.toAct, 'hand', S.handNo); return; }
    if (this.humans() === 0) { this.running = false; return; }
    this.applyPending();
    this.refillBroke();
    this.everStarted = true;
    this.gateUntil = 0;
    this.handSnapshot = S.seats.slice(0, this.maxSeats).map(s => s.stack);
    this.stats.hands++; this.stats.handsStartedAt = now();
    const started = this.ctx.newHand();
    this.ctx.state.pot = this.ctx.potTotal();
    if (!started) {
      /* the engine will not deal when fewer than two seats can post: keep trying instead of
         killing the table for good (that is what made a long session go silent) */
      this.broadcastState();
      this.scheduleStart(3000);
      return;
    }

    const ev = [{ t: 'start', button: S.button, sb: S.sbSeat, bb: S.bbSeat, handNo: S.handNo }];
    this.broadcast({ t: 'ev', ev });
    this.broadcastState();
    this.drive();
  }

  drive() {
    const S = this.ctx.state;
    if (process.env.DEBUG_HAND) console.log('drive phase', S.phase, 'toAct', S.toAct, 'street', S.street);
    if (S.phase !== 'hand') return this.finishHand();
    const seat = S.toAct;
    if (seat < 0) return this.finishHand();
    const m = this.members[seat];

    if (m.kind === 'human' && m.connected) {
      this.deadline = now() + HUMAN_CLOCK;
      this.broadcastState();
      this.later(() => {
        if (this.ctx.state.toAct !== seat || this.ctx.state.phase !== 'hand') return;
        this.say({ name: 'table', kind: 'sys', seat, text: m.name + ' ran out of time' });
        this.autoAct(seat);
      }, HUMAN_CLOCK + 300);
    } else if (m.kind === 'human') {
      /* disconnected on their turn: fold, never stall the table */
      const lg = this.ctx.legalFor(seat);
      this.later(() => { if (this.ctx.state.toAct === seat) this.act(seat, lg.canCheck ? 'check' : 'fold'); }, 2500);
    } else {
      this.deadline = 0;
      this.broadcastState();
      this.later(() => {
        if (this.ctx.state.toAct !== seat || this.ctx.state.phase !== 'hand') return;
        let d;
        try { d = this.ctx.botDecide(seat); } catch (e) { d = { type: 'check' }; }
        try { this.act(seat, d.type, d.amount); } catch (e) {
          try { this.act(seat, 'check'); } catch (e2) { try { this.act(seat, 'fold'); } catch (e3) {} }
        }
      }, 330 + Math.floor(Math.random() * 420));
    }
  }

  /* out of time = play it straight, not suicidal: free check, cheap call, otherwise give it up */
  autoAct(seat) {
    const lg = this.ctx.legalFor(seat);
    const st = this.ctx.state.seats[seat];
    if (lg.canCheck) return this.act(seat, 'check');
    const pot = this.ctx.potTotal();
    const cap = Math.max(this.bb, Math.min(st.stack * 0.34, pot * 0.9));
    if (lg.toCall > 0 && lg.toCall <= cap && lg.toCall < st.stack) return this.act(seat, 'call');
    return this.act(seat, 'fold');
  }

  act(seat, kind, amount) {
    const S = this.ctx.state;
    if (S.phase !== 'hand' || S.toAct !== seat) return;
    let ev;
    this.stats.acts++;
    /* a client can be a beat behind the table: normalise its intent against the live rules
       instead of rejecting it. The player pressed an intent, not an exact figure. */
    const lg0 = this.ctx.legalFor(seat);
    if (kind === 'check' && !lg0.canCheck) kind = 'fold';
    else if (kind === 'call' && lg0.toCall === 0) kind = 'check';
    if (kind === 'raise' || kind === 'bet' || kind === 'allin') {
      const lg = this.ctx.legalFor(seat);
      let amt = Math.round(Number(amount) || 0);
      if (amt < lg.minRaiseTo) amt = lg.minRaiseTo;
      if (amt > lg.maxRaiseTo) amt = lg.maxRaiseTo;
      if (amt <= this.ctx.state.currentBet && !lg.canCheck) kind = 'call';
      amount = amt;
    }
    try { ev = this.ctx.act(seat, kind, amount); }
    catch (e) {
      this.stats.errors++;
      if (process.env.DEBUG_ACT) {
        console.log('ACT_ERR seat', seat, kind, amount, '|', e.message, '|', JSON.stringify(this.ctx.legalFor(seat)),
          '| phase', this.ctx.state.phase, 'toAct', this.ctx.state.toAct, 'bet', this.ctx.state.currentBet);
      }
      const lg = this.ctx.legalFor(seat);
      ev = this.ctx.act(seat, lg.canCheck ? 'check' : 'fold');
    }
    for (const e of ev) if (e.t === 'end') this.lastAwards = e.awards;
    this.broadcast({ t: 'ev', ev: this.scrub(ev) });
    this.broadcastState();
    this.talkFor(ev);
    if (S.phase === 'hand' && S.toAct >= 0) this.drive();
    else this.finishHand();
  }

  /* events are public, but cards are only public at showdown */
  scrub(ev) {
    return ev.map(e => {
      if (e.t === 'showdown') {
        return { t: 'showdown', board: e.board, hands: (e.hands || []).map(h => ({ seat: h.seat, name: h.name, cards: h.cards, hand: h.hand })) };
      }
      return e;
    });
  }

  finishHand() {
    const S = this.ctx.state;
    if (process.env.DEBUG_HAND) console.log('finishHand hand', S.handNo, 'phase', S.phase, 'toAct', S.toAct, 'street', S.street, 'live', this.ctx.liveSeats().length);
    if (this.stats.handsStartedAt) {
      this.stats.longestHand = Math.max(this.stats.longestHand, now() - this.stats.handsStartedAt);
      this.stats.handsStartedAt = 0;
    }
    this.deadline = 0;
    this.broadcastState();
    if (this.handSnapshot) {
      const deltas = S.seats.slice(0, this.maxSeats).map((s, i) => ({
        seat: i, name: s.name, kind: this.members[i].kind,
        delta: s.stack - this.handSnapshot[i], stack: s.stack
      }));
      if (process.env.DEBUG_SETTLE) {
        console.log('settle hand', S.handNo, JSON.stringify({
          snap: this.handSnapshot,
          stacks: S.seats.slice(0, this.maxSeats).map(x => x.stack),
          invested: S.seats.slice(0, this.maxSeats).map(x => x.invested),
          awards: this.lastAwards || S.lastAwards || null,
          sumSnap: this.handSnapshot.reduce((a, b) => a + b, 0),
          sumNow: S.seats.slice(0, this.maxSeats).reduce((a, x) => a + x.stack, 0)
        }));
      }
      this.onSettle(deltas);
      this.lastAwards = S.lastAwards || null;
      this.handSnapshot = null;
    }
    this.talkEnd();
    for (const m of this.members) {
      if (m.kind === 'human' && (m.leaving || !m.connected)) {
        this.sys(m.name + ' left the table');
        this.turnIntoBot(this.members.indexOf(m));
      }
    }
    if (this.pending && this.pending.length) {
      const q = this.pending; this.pending = [];
      for (const ws of q) {
        if (ws.readyState !== 1) continue;
        const got = this.sit(ws, ws.pendName || 'Player');
        if (got >= 0) { this.greet(ws, ws.token); if (this.announce) { this.sys(this.announce); this.announce = null; } }
      }
    }
    if (this.humans() > 0) this.scheduleStart(2200);
    else { this.running = false; }
  }

  /* dummy chips: a table must never go dead because everyone busted */
  refillBroke() {
    const S = this.ctx.state;
    for (let i = 0; i < this.maxSeats; i++) {
      const s = S.seats[i];
      if (s.stack < this.bb) { s.stack = this.stack; s.allin = false; }
    }
  }

  /* an empty public table goes back to a blank room, so the next group gets the 40s window */
  maybeReset() {
    if (this.humans() > 0) return;
    const stamp = Date.now();
    this.resetAt = stamp;
    setTimeout(() => {
      if (this.resetAt !== stamp || this.humans() > 0 || this.clients.size > 0) return;
      this.clearTimers();
      this.running = false; this.startPending = false; this.startTimer = null;
      this.gateUntil = 0; this.everStarted = false; this.deadline = 0;
      this.handSnapshot = null; this.lastAwards = null; this.pending = [];
      this.ctx = newEngine(this.maxSeats, this.stack, this.diff);
      this.members = [];
      const defs = this.ctx.SEATS_DEF;
      for (let i = 0; i < this.maxSeats; i++) {
        const d = defs[i % defs.length];
        this.members.push({ kind: 'bot', name: d.name, bot: d, seat: i });
        this.ctx.state.seats[i].name = d.name;
        this.ctx.state.seats[i].isBot = true;
        this.ctx.state.seats[i].bot = { aggr: d.aggr, bluff: d.bluff, tight: d.tight, talk: d.talk, style: d.style };
      }
      this.chat = [];
    }, 6000);
  }

  /* wallet seam: iNwe plugs in here later. Chips are dummy today. */
  onSettle(deltas) {
    if (typeof this.walletSink === 'function') {
      try { this.walletSink({ room: this.id, handNo: this.ctx.state.handNo, deltas }); } catch (e) {}
    }
  }

  /* ---------- seats ---------- */
  sit(ws, name) {
    let seat = this.seatOf(ws);
    if (seat >= 0) return seat;
    /* same browser coming back: reclaim the seat by token, cards included */
    if (ws.token) {
      const mine = this.members.findIndex(m => m.kind === 'human' && m.token && m.token === ws.token);
      if (mine >= 0) {
        const m = this.members[mine];
        /* one socket per seat: a duplicate tab must not act twice for the same player */
        if (m.ws && m.ws !== ws) {
          this.clients.delete(m.ws);
          try { m.ws.close(4001, 'seat taken over'); } catch (e) {}
        }
        m.ws = ws; m.connected = true; m.leaving = false;
        this.clients.add(ws);
        this.broadcastState();
        return mine;
      }
    }
    const open = [];
    for (let i = 0; i < this.maxSeats; i++) if (this.members[i].kind === 'bot') open.push(i);
    const midHand = this.ctx.state.phase === 'hand';
    /* a bot that is mid-hand is not free until the hand ends: queue instead of stealing its cards */
    const pickSeat = open.find(i => !midHand || !this.ctx.state.seats[i].inHand);
    if (pickSeat == null) {
      this.pending = this.pending || [];
      if (!this.pending.includes(ws)) { ws.pendName = clean(name); this.pending.push(ws); }
      return -2;
    }
    const m = this.members[pickSeat];
    m.kind = 'human'; m.name = clean(name) || ('Player ' + (this.humans() + 1));
    m.ws = ws; m.connected = true; m.leaving = false; m.bot = null; m.token = ws.token || null;
    const s = this.ctx.state.seats[pickSeat];
    s.name = m.name; s.bot = null; s.isBot = false;
    if (s.stack <= 0) s.stack = this.stack;   /* dummy chips: always a fresh stack */
    this.clients.add(ws);
    this.announce = m.name + ' sat down in seat ' + (pickSeat + 1);
    return pickSeat;
  }

  leave(m) {
    const seat = this.members.indexOf(m);
    if (seat < 0) return;
    if (this.ctx.state.phase === 'hand' && this.ctx.state.seats[seat].inHand) {
      m.leaving = true;              /* convert at hand end, keep them connected meanwhile */
      return;
    }
    this.turnIntoBot(seat);
    this.sys(m.name + ' left the table');
  }

  turnIntoBot(seat) {
    const m = this.members[seat];
    const used = new Set(this.members.map(x => x.name));
    const d = this.ctx.SEATS_DEF.find(x => !used.has(x.name)) || this.ctx.SEATS_DEF[0];
    m.kind = 'bot'; m.name = d.name; m.bot = d; m.ws = null; m.connected = true; m.leaving = false;
    const s = this.ctx.state.seats[seat];
    s.name = d.name; s.bot = { aggr: d.aggr, bluff: d.bluff, tight: d.tight, talk: d.talk, style: d.style };
    s.isBot = true;
    if (s.stack <= 0) s.stack = this.stack;
  }

  applyPending() {
    /* empty seats come back to life as bots between hands */
    for (let i = 0; i < this.maxSeats; i++) {
      const m = this.members[i];
      if (m.kind === 'human' && !m.connected && m.leaving) this.turnIntoBot(i);
    }
  }

  /* ---------- table talk ---------- */
  talkFor(ev) {
    if (this.diff === 'quiet') return;
    const L = this.ctx.CHAT_LINES;
    for (const e of ev) {
      if (e.t !== 'act' || e.kind === 'fold' || e.kind === 'check') continue;
      const m = this.members[e.seat];
      if (!m || m.kind !== 'bot' || !m.bot) continue;
      if (Math.random() > (m.bot.talk || 0.4) * 0.35) continue;
      const bag = e.kind === 'raise' || e.kind === 'bet' ? L.raise : L.raise;
      this.say({ name: m.name, text: pick(bag), seat: e.seat, kind: 'bot' });
    }
  }

  talkEnd() {
    const awards = this.lastAwards || {};
    for (let i = 0; i < this.maxSeats; i++) {
      const m = this.members[i];
      if (m.kind !== 'bot' || !m.bot) continue;
      if (Math.random() > 0.18) continue;
      const won = (awards[i] || 0) > 0;
      this.say({ name: m.name, text: pick(won ? this.ctx.CHAT_LINES.win : this.ctx.CHAT_LINES.lose), seat: i, kind: 'bot' });
    }
  }
}

const rooms = new Map();
function publicRoom() {
  let r = rooms.get('main');
  if (!r) {
    r = new Room({ id: 'main', name: 'The Room', maxSeats: MAX_SEATS });
    rooms.set('main', r);
  }
  return r;
}
function soloRoom(token) {
  const id = 'solo-' + token.slice(0, 8);
  let r = rooms.get(id);
  if (!r) {
    r = new Room({ id, name: 'Practice table', private: true, maxSeats: MAX_SEATS });
    rooms.set(id, r);
  }
  return r;
}

/* ---------- sockets ---------- */
const server = http.createServer((req, res) => {
  if (req.url === '/rooms' && process.env.DEBUG_ROOMS === '1') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify([...rooms.values()].map(r => ({
      id: r.id, humans: r.humans(), pending: (r.pending || []).length, phase: r.ctx.state.phase,
      toAct: r.ctx.state.toAct, street: r.ctx.state.street, handNo: r.ctx.state.handNo, deadline: r.deadline,
      pendingNames: (r.pending || []).map(w => w.pendName),
      members: r.members.map(m => ({ seat: m.seat, name: m.name, kind: m.kind, connected: m.connected, leaving: m.leaving, token: m.token ? m.token.slice(0, 6) : null, stack: r.ctx.state.seats[m.seat].stack }))
    }))));
  }
  if (req.url === '/stats') {
    const out = { rooms: 0, hands: 0, acts: 0, errors: 0, longestHand: 0, humans: 0, clients: 0 };
    for (const r of rooms.values()) {
      out.rooms++; out.hands += r.stats.hands; out.acts += r.stats.acts; out.errors += r.stats.errors;
      out.longestHand = Math.max(out.longestHand, r.stats.longestHand);
      out.humans += r.humans(); out.clients += r.clients.size;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify(out));
  }
  if (req.url === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ ok: true, rooms: rooms.size, uptime: Math.round(process.uptime()) }));
  }
  res.writeHead(404, { 'content-type': 'text/plain' });
  res.end('all-in poker server\n');
});

const wss = new WebSocketServer({ server, path: '/pokerws', maxPayload: 4096 });

wss.on('connection', (ws, req) => {
  const origin = req.headers.origin || '';
  if (!ORIGINS.includes('*') && ORIGINS.length && !ORIGINS.includes(origin) && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) {
    try { ws.close(1008, 'origin'); } catch (e) {}
    return;
  }
  ws.id = crypto.randomUUID().slice(0, 8);
  ws.name = '';
  ws.room = null;
  ws.lastChat = 0;
  ws.isAlive = true;

  ws.on('pong', () => { ws.isAlive = true; });

  const send = (o) => { if (ws.readyState === 1) { try { ws.send(JSON.stringify(o)); } catch (e) {} } };

  ws.on('message', (buf) => {
    let msg;
    try { msg = JSON.parse(buf.toString()); } catch (e) { return; }
    if (!msg || typeof msg.t !== 'string') return;

    if (msg.t === 'join') {
      const token = clean(msg.token) || crypto.randomUUID();
      ws.token = token;
      ws.name = clean(msg.name) || 'Player';
      const mode = msg.mode === 'solo' ? 'solo' : 'public';
      const room = mode === 'solo' ? soloRoom(token) : publicRoom();
      if (ws.room) ws.room.clients.delete(ws);
      ws.room = room;
      room.clients.add(ws);
      const seat = room.sit(ws, ws.name);
      room.greet(ws, token);
      if (room.announce) { room.sys(room.announce); room.announce = null; }
      if (seat >= 0) room.kick();
    }

    else if (msg.t === 'watch') {
      ws.name = clean(msg.name) || 'Guest';
      const room = publicRoom();
      if (ws.room && ws.room !== room) ws.room.clients.delete(ws);
      ws.room = room;
      room.clients.add(ws);
      send({ t: 'joined', you: { id: ws.id, name: ws.name, seat: -1, watching: true },
        room: room.pub().room, chat: room.chat.slice(-40), state: room.pub() });
      room.sendState(ws);
    }

    else if (msg.t === 'sit') {
      const room = ws.room;
      if (!room) return;
      ws.name = clean(msg.name) || ws.name || 'Player';
      const seat = room.sit(ws, ws.name);
      if (seat === -2) return send({ t: 'queued', msg: 'a seat opens when this hand ends' });
      if (seat < 0) return send({ t: 'err', msg: 'table full' });
      room.broadcastState();
      room.kick();
    }

    else if (msg.t === 'stand') {
      const room = ws.room;
      if (!room) return;
      const seat = room.seatOf(ws);
      if (seat >= 0) room.leave(room.members[seat]);
      room.broadcastState();
      room.maybeReset();
    }

    else if (msg.t === 'act') {
      const room = ws.room;
      if (!room) return;
      const seat = room.seatOf(ws);
      if (seat < 0) return;
      if (room.ctx.state.toAct !== seat) return;
      room.act(seat, String(msg.kind || ''), Math.round(Number(msg.amount) || 0));
    }

    else if (msg.t === 'now') {
      if (ws.room) ws.room.startNow();
    }

    else if (msg.t === 'state') {
      if (ws.room) ws.room.sendState(ws);
    }

    else if (msg.t === 'chat') {
      const room = ws.room;
      if (!room) return;
      const text = cleanMsg(msg.text);
      if (!text) return;
      const gap = now() - ws.lastChat;
      if (gap < 1100) return send({ t: 'err', msg: 'slow down' });
      ws.lastChat = now();
      const seat = room.seatOf(ws);
      room.say({ name: ws.name || 'Guest', text, seat, kind: 'human' });
      /* one of the regulars may answer */
      if (Math.random() < 0.35) {
        const bots = room.members.filter(m => m.kind === 'bot');
        if (bots.length) {
          const b = pick(bots);
          setTimeout(() => room.say({ name: b.name, text: pick(room.ctx.CHAT_LINES.reply), seat: room.members.indexOf(b), kind: 'bot' }), 900 + Math.random() * 2200);
        }
      }
    }

    else if (msg.t === 'ping') send({ t: 'pong', at: now() });
  });

  ws.on('close', () => {
    const room = ws.room;
    if (!room) return;
    room.clients.delete(ws);
    const seat = room.seatOf(ws);
    if (seat >= 0) {
      const m = room.members[seat];
      if (room.ctx.state.phase === 'hand' && room.ctx.state.seats[seat].inHand) {
        m.connected = false; m.leaving = true;   /* converted at hand end */
        room.sys(m.name + ' lost connection');
        if (room.ctx.state.toAct === seat) room.drive();
      } else {
        room.leave(m);
      }
      room.broadcastState();
      room.maybeReset();
    }
  });
});

/* reap quiet private rooms */
setInterval(() => {
  for (const [id, r] of rooms) {
    if (id === 'main') continue;
    if (r.clients.size === 0 && now() - r.lastActivity > 20 * 60 * 1000) {
      r.clearTimers(); rooms.delete(id);
    }
  }
}, 60000).unref();

setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) { try { ws.terminate(); } catch (e) {} continue; }
    ws.isAlive = false;
    try { ws.ping(); } catch (e) {}
  }
}, 30000).unref();

server.listen(PORT, HOST, () => {
  console.log('all-in poker on http://' + HOST + ':' + PORT + '  (ws path /pokerws)');
});

process.on('SIGTERM', () => { for (const r of rooms.values()) r.clearTimers(); process.exit(0); });
