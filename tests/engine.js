/* Engine tests — run: node tests/engine.js
   Loads src/core.js into a vm context and hammers the rules. */
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const code = fs.readFileSync(path.join(__dirname, '..', 'src', 'core.js'), 'utf8');
const ctx = { console, Math, Date, JSON, setTimeout: () => {}, clearTimeout: () => {} };
vm.createContext(ctx);
vm.runInContext(code, ctx);
const C = ctx;

let pass = 0, fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; }
  else { fail++; console.log('  FAIL ' + msg); }
}
function section(t) { console.log('\n== ' + t + ' =='); }

/* ---------- 1. exact 5-card category counts (known combinatorics) ---------- */
section('5-card category distribution over all 2,598,960 hands');
{
  const want = [1302540, 1098240, 123552, 54912, 10200, 5108, 3744, 624, 40];
  const got = new Array(9).fill(0);
  const d = C.mkDeck();
  let n = 0;
  for (let a = 0; a < 48; a++)
    for (let b = a + 1; b < 49; b++)
      for (let c = b + 1; c < 50; c++)
        for (let e = c + 1; e < 51; e++)
          for (let f = e + 1; f < 52; f++) {
            got[C.eval5(d[a], d[b], d[c], d[e], d[f]) === undefined ? 0 : 99] = 0;
            const h = C.eval5([d[a], d[b], d[c], d[e], d[f]]);
            got[h.cat]++; n++;
          }
  ok(n === 2598960, 'enumerated ' + n);
  for (let i = 0; i < 9; i++) ok(got[i] === want[i], 'cat ' + i + ' got ' + got[i] + ' want ' + want[i]);
  ok(got[8] === 40, '40 straight flushes including 4 royals');
}

/* ---------- 2. eval7 == best of 21 eval5 ---------- */
section('eval7 vs brute-force best of 21');
{
  function brute(cards) {
    let best = null;
    for (let a = 0; a < 3; a++) for (let b = a + 1; b < 4; b++) for (let c = b + 1; c < 5; c++)
      for (let e = c + 1; e < 6; e++) for (let f = e + 1; f < 7; f++) {
        const h = C.eval5([cards[a], cards[b], cards[c], cards[e], cards[f]]);
        if (!best || C.cmpHand(h, best) > 0) best = h;
      }
    return best;
  }
  let bad = 0;
  for (let t = 0; t < 20000; t++) {
    const d = C.shuffle(C.mkDeck()).slice(0, 7);
    const a = C.eval7(d), b = brute(d);
    if (C.cmpHand(a, b) !== 0) {
      bad++;
      if (bad < 4) console.log('   mismatch', d.map(C.cstr).join(' '), a.name, b.name);
    }
  }
  ok(bad === 0, '20000 random 7-card hands agree with brute force');
}

/* ---------- 3. named hands ---------- */
section('hand naming');
{
  const H = (s) => s.split(' ').map(x => {
    const r = x.slice(0, -1), su = x.slice(-1);
    const R = { A: 14, K: 13, Q: 12, J: 11, T: 10 }[r] || parseInt(r, 10);
    return (R - 2) * 4 + 'shdc'.indexOf(su);
  });
  const royal = C.eval7(H('As Ks Qs Js Ts 2h 3d'));
  ok(royal.cat === 8 && royal.name === 'Royal flush', 'royal: ' + royal.name);
  const wheel = C.eval7(H('As 2h 3d 4c 5s Kd Qh'));
  ok(wheel.cat === 4 && wheel.tie[0] === 5, 'wheel straight is five-high: ' + wheel.name);
  const steel = C.eval7(H('9s 8s 7s 6s 5s Ah 2d'));
  ok(steel.cat === 8 && steel.name === 'nine-high straight flush', steel.name);
  const boat = C.eval7(H('Kh Kd Kc 2s 2h 7d 8c'));
  ok(boat.cat === 6 && boat.name === 'Full house, kings over twos', boat.name);
  const threePair = C.eval7(H('Kh Kd 9c 9s 4h 4d As'));
  ok(threePair.cat === 2 && threePair.tie[0] === 13 && threePair.tie[1] === 9, 'three pair plays the top two');
  const quads = C.eval7(H('5h 5d 5c 5s Kd 2c 3h'));
  ok(quads.cat === 7 && quads.tie[1] === 13, 'quad kicker');
}

/* ---------- 4. chip conservation + termination fuzz ---------- */
section('random-play fuzz: conservation, legality, termination');
{
  C.seatTable('Hero', 4, 2000);
  C.sb = 25; C.bb = 50;
  const total0 = C.state.seats.reduce((a, s) => a + s.stack, 0);
  let hands = 0, steps = 0, bad = 0, bust = 0, illegal = 0, longest = 0;
  for (let h = 0; h < 4000; h++) {
    if (C.state.seats.filter(s => s.stack > 0).length < 2) {
      /* rebuy everyone so the fuzz keeps going; conservation is checked per hand */
      C.state.seats.forEach(s => { s.stack = 2000; });
    }
    const before = C.state.seats.reduce((a, s) => a + s.stack, 0);
    if (!C.newHand()) continue;
    hands++;
    let guard = 0;
    while (C.state.phase === 'hand' && guard++ < 300) {
      const i = C.state.toAct;
      if (i < 0) { bad++; break; }
      const lg = C.legalFor(i);
      const opts = ['fold'];
      if (lg.canCheck) opts.push('check'); else opts.push('call');
      if (lg.canRaise) opts.push('raise');
      const pick = opts[Math.floor(Math.random() * opts.length)];
      try {
        if (pick === 'raise') {
          const to = lg.minRaiseTo + Math.floor(Math.random() * Math.max(1, lg.maxRaiseTo - lg.minRaiseTo));
          C.act(i, to >= lg.maxRaiseTo ? 'allin' : 'raise', Math.min(to, lg.maxRaiseTo));
        } else C.act(i, pick);
      } catch (e) { illegal++; console.log('   illegal:', pick, e.message); break; }
      steps++;
    }
    longest = Math.max(longest, guard);
    if (guard >= 300) { bad++; console.log('   hand did not terminate'); }
    const after = C.state.seats.reduce((a, s) => a + s.stack, 0) + C.state.seats.reduce((a, s) => a + (s.invested || 0), 0) - C.state.seats.reduce((a, s) => a + (s.invested || 0), 0);
    const afterStacks = C.state.seats.reduce((a, s) => a + s.stack, 0);
    if (afterStacks !== before && C.state.phase === 'over') bad++;
    if (C.state.seats.some(s => s.stack < 0)) { bust++; bad++; }
    if (afterStacks !== before) { /* only legal if a pot was refunded incorrectly */ bad++; }
  }
  console.log('   hands ' + hands + ' steps ' + steps + ' longest ' + longest + ' illegal ' + illegal + ' bad ' + bad);
  ok(hands > 3900, 'ran ' + hands + ' hands');
  ok(illegal === 0, 'no illegal action produced by legalFor');
  ok(bad === 0, 'chips conserved and every hand terminated');
}

/* ---------- 5. side pots, scripted ---------- */
section('side pots');
{
  /* clean state: 100 / 300 / 1000 stacks, seat 3 folds, no blinds */
  C.seatTable('Hero', 4, 2000);
  const S = C.state;
  S.phase = 'hand'; S.street = 'pre'; S.board = []; S.deck = C.mkDeck(); S.burn = [];
  S.button = 0; S.raiseSeq = 0; S.currentBet = 0; S.minRaise = C.state.bb; S.handNo = 1;
  S.seats.forEach((s, i) => {
    s.stack = [100, 300, 1000, 1000][i]; s.committed = 0; s.invested = 0;
    s.folded = false; s.allin = false; s.inHand = i < 3; s.actedSeq = -1;
    s.hole = [C.mkDeck()[i * 2], C.mkDeck()[i * 2 + 1]];
  });
  S.toAct = 0;
  C.act(0, 'allin');
  C.act(1, 'allin');
  C.act(2, 'allin');
  ok(C.state.phase === 'over', 'hand ran to showdown: ' + C.state.phase);
  const pot = C.buildPots();
  ok(pot[0].amount === 300 && pot[0].eligible.length === 3, 'main pot 300, 3 eligible: ' + JSON.stringify(pot));
  ok(pot[1].amount === 400 && pot[1].eligible.length === 2, 'side pot 400, 2 eligible');
  ok(pot[2].amount === 700 && pot[2].eligible.length === 1, 'third layer 700, 1 eligible');
  const sum = pot.reduce((x, p) => x + p.amount, 0);
  ok(sum === 1400, 'pots sum to 1400: ' + sum);
  ok(!C.state.deadPots, 'no dead pot layers');
}

/* ---------- 5b. deterministic showdown money ---------- */
section('showdown pays each layer to its winner');
{
  C.seatTable('Hero', 4, 2000);
  const S = C.state;
  S.phase = 'hand'; S.street = 'river'; S.board = [3, 20, 30, 37, 4]; /* 2c 7s 9d Jh 3s */
  S.seats.forEach((s, i) => {
    s.stack = 0; s.committed = 0; s.invested = [100, 300, 1000, 0][i];
    s.folded = i === 3; s.allin = true; s.inHand = i < 3;
    s.hole = [[48, 49], [44, 45], [40, 41]][i] || [0, 1];  /* AA, KK, QQ */
  });
  S.button = 0;
  C.showdown();
  const st = S.seats.map(s => s.stack);
  ok(st[0] === 300, 'AA takes the main pot: ' + st[0]);
  ok(st[1] === 400, 'KK takes the side pot: ' + st[1]);
  ok(st[2] === 700, 'QQ takes the uncontested layer back: ' + st[2]);
}

/* ---------- 5c. betting structure ---------- */
section('blinds, big-blind option, min raise, short all-in');
{
  C.seatTable('Hero', 4, 2000);
  const S = C.state;
  S.bb = 50; S.sb = 25; S.handNo = 0;   /* seatTable leaves button at 3, newHand moves it to 0 */
  C.newHand();
  ok(S.sbSeat === 1 && S.bbSeat === 2, 'blinds left of button: sb ' + S.sbSeat + ' bb ' + S.bbSeat);
  ok(S.toAct === 3, 'UTG (button) acts first preflop: ' + S.toAct);
  const lg0 = C.legalFor(3);
  ok(lg0.toCall === 50 && lg0.minRaiseTo === 100, 'open min is 100: ' + JSON.stringify(lg0));
  C.act(3, 'call'); C.act(0, 'call'); C.act(1, 'call');
  ok(S.toAct === 2, 'big blind still has the option: ' + S.toAct);
  const lgB = C.legalFor(2);
  ok(lgB.canCheck && lgB.canRaise, 'BB can check or raise');
  C.act(2, 'raise', 150);
  ok(S.street === 'pre' && S.toAct === 3, 'a raise reopens preflop: ' + S.toAct);
  ok(S.minRaise === 100, 'min raise size tracked: ' + S.minRaise);

  /* short all-in does not reopen raising for players who already acted */
  C.seatTable('Hero', 4, 2000);
  const T = C.state;
  T.bb = 50; T.sb = 25; T.handNo = 0;
  C.newHand();                       /* button 0, sb 1, bb 2, UTG 3 */
  T.seats[1].stack = 175;            /* sb posts 25, has 175 behind: all-in to 200 */
  T.seats[1].committed = 25; T.seats[1].invested = 25;
  C.act(3, 'raise', 150);            /* UTG raises, min raise size 100 */
  C.act(0, 'call');                  /* button calls 150 */
  C.act(1, 'allin');                 /* sb all-in to 200: +50, still a full raise? */
  const lgUTG = C.legalFor(3), lgBtn = C.legalFor(0), lgBB = C.legalFor(2);
  console.log('   short all-in: UTG raise ' + lgUTG.canRaise + ' button raise ' + lgBtn.canRaise + ' BB raise ' + lgBB.canRaise);
  ok(lgBB.canRaise === true, 'a player who has not acted may still raise');
  ok(lgUTG.canRaise === false && lgBtn.canRaise === false, 'players who already acted cannot re-raise');
  ok(lgBB.toCall === 150, 'BB owes 150 more: ' + lgBB.toCall);
}

/* ---------- 6. bot decisions are legal and sane ---------- */
section('bot decisions under the whole engine');
{
  C.seatTable('Hero', 4, 2000);
  C.state.diff = 'sharp';
  let actions = 0, bad = 0, folds = 0, raises = 0;
  for (let h = 0; h < 400; h++) {
    if (C.state.seats.filter(s => s.stack > 0).length < 2) C.state.seats.forEach(s => { s.stack = 2000; });
    if (!C.newHand()) continue;
    let guard = 0;
    while (C.state.phase === 'hand' && guard++ < 200) {
      const i = C.state.toAct;
      if (i < 0) break;
      const d = C.botDecide(i);
      try {
        C.act(i, d.type, d.amount);
        actions++;
        if (d.type === 'fold') folds++;
        if (d.type === 'raise' || d.type === 'bet' || d.type === 'allin') raises++;
      } catch (e) { bad++; console.log('   bot illegal: ' + d.type + ' ' + (d.amount || '') + ' — ' + e.message); break; }
    }
  }
  console.log('   actions ' + actions + ' folds ' + folds + ' raises ' + raises);
  ok(bad === 0, 'every bot action was legal');
  ok(folds > 0 && raises > 0, 'bots both fold and raise');
  ok(folds / actions < 0.8, 'bots are not folding everything');
}

/* ---------- 7. equity sanity ---------- */
section('monte carlo equity');
{
  const AA = [C.cstr ? 0 : 0];
  const two = (s) => s.split(' ').map(x => {
    const r = x.slice(0, -1), su = x.slice(-1);
    const R = { A: 14, K: 13, Q: 12, J: 11, T: 10 }[r] || parseInt(r, 10);
    return (R - 2) * 4 + 'shdc'.indexOf(su);
  });
  const aces = C.equity(two('As Ah'), [], 1, 1500);
  const junk = C.equity(two('7c 2d'), [], 1, 1500);
  const aces3 = C.equity(two('As Ah'), [], 3, 1500);
  console.log('   AA hu ' + aces.toFixed(3) + ' · 72o hu ' + junk.toFixed(3) + ' · AA 3-way ' + aces3.toFixed(3));
  ok(aces > 0.80 && aces < 0.90, 'AA heads-up ≈ 85%');
  ok(junk > 0.30 && junk < 0.42, '72o heads-up ≈ 35%');
  ok(aces3 < aces && aces3 > 0.60, 'AA loses equity three-way');
}

console.log('\n' + (fail ? 'FAILED ' + fail : 'ALL PASS') + ' — ' + pass + ' checks');
process.exit(fail ? 1 : 0);
