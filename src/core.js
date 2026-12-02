/* ============================================================
   core — cards, evaluator, betting engine, side pots, personas
   No DOM in this file: tests/engine.js runs it under node.
   ============================================================ */
var rnd = Math.random;
var pickOne = function(a){ return a[Math.floor(rnd() * a.length)]; };
var wait = function(ms){ return new Promise(function(r){ setTimeout(r, ms); }); };
var clamp = function(v, lo, hi){ return Math.max(lo, Math.min(hi, v)); };

/* ---------- cards: int 0..51, rank = (c>>2)+2, suit = c&3 ---------- */
var SUIT = ['\u2660', '\u2665', '\u2666', '\u2663'];
var SUITNAME = ['spades', 'hearts', 'diamonds', 'clubs'];
var RNAME = { 2:'2', 3:'3', 4:'4', 5:'5', 6:'6', 7:'7', 8:'8', 9:'9', 10:'10', 11:'J', 12:'Q', 13:'K', 14:'A' };
var RWORD = { 2:'two', 3:'three', 4:'four', 5:'five', 6:'six', 7:'seven', 8:'eight', 9:'nine',
              10:'ten', 11:'jack', 12:'queen', 13:'king', 14:'ace' };
var RPLUR = { 2:'twos', 3:'threes', 4:'fours', 5:'fives', 6:'sixes', 7:'sevens', 8:'eights', 9:'nines',
              10:'tens', 11:'jacks', 12:'queens', 13:'kings', 14:'aces' };

function rk(c){ return (c >> 2) + 2; }
function st(c){ return c & 3; }
function cstr(c){ return RNAME[rk(c)] + SUIT[st(c)]; }
function isRed(c){ return st(c) === 1 || st(c) === 2; }

function mkDeck(){
  var d = [], i;
  for(i = 0; i < 52; i++) d.push(i);
  return d;
}
function shuffle(d){
  for(var i = d.length - 1; i > 0; i--){
    var j = Math.floor(rnd() * (i + 1));
    var t = d[i]; d[i] = d[j]; d[j] = t;
  }
  return d;
}

/* ---------- 7-card evaluator ----------
   cat 8 straight flush, 7 quads, 6 full house, 5 flush,
       4 straight, 3 trips, 2 two pair, 1 pair, 0 high card
   tie = tiebreak ranks, compared lexicographically            */
function straightHigh(mask){
  /* ace can play low: duplicate the ace bit at position 1 */
  if(mask & (1 << 14)) mask |= 1 << 1;
  for(var hi = 14; hi >= 5; hi--){
    if(((mask >> (hi - 4)) & 31) === 31) return hi;
  }
  return 0;
}
function topRanks(mask, n){
  var out = [];
  for(var r = 14; r >= 2 && out.length < n; r--) if(mask & (1 << r)) out.push(r);
  return out;
}

function eval7(cards){
  var rc = [0,0,0,0,0,0,0,0,0,0,0,0,0,0,0];
  var sc = [0,0,0,0], sm = [0,0,0,0];
  var rankMask = 0, i, c, r, s;
  for(i = 0; i < cards.length; i++){
    c = cards[i]; r = rk(c); s = st(c);
    rc[r]++; sc[s]++; sm[s] |= 1 << r; rankMask |= 1 << r;
  }

  /* straight flush */
  for(s = 0; s < 4; s++){
    if(sc[s] >= 5){
      var sh = straightHigh(sm[s]);
      if(sh) return { cat: 8, tie: [sh], name: sh === 14 ? 'Royal flush' : RWORD[sh] + '-high straight flush' };
    }
  }

  var quad = 0, trips = [], pairs = [], singles = [];
  for(r = 14; r >= 2; r--){
    if(rc[r] === 4) quad = quad || r;
    else if(rc[r] === 3) trips.push(r);
    else if(rc[r] === 2) pairs.push(r);
    else if(rc[r] === 1) singles.push(r);
  }

  if(quad){
    var qk = rc[quad] === 4 ? topRanks(rankMask & ~(1 << quad), 1)[0] : 0;
    return { cat: 7, tie: [quad, qk], name: 'Four ' + RPLUR[quad] };
  }

  if(trips.length >= 2){
    var t1 = trips[0], t2 = trips[1];
    return { cat: 6, tie: [t1, t2], name: 'Full house, ' + RPLUR[t1] + ' over ' + RPLUR[t2] };
  }
  if(trips.length === 1 && pairs.length >= 1){
    return { cat: 6, tie: [trips[0], pairs[0]], name: 'Full house, ' + RPLUR[trips[0]] + ' over ' + RPLUR[pairs[0]] };
  }

  /* flush */
  for(s = 0; s < 4; s++){
    if(sc[s] >= 5){
      var fm = topRanks(sm[s], 5);
      return { cat: 5, tie: fm, name: RWORD[fm[0]] + '-high flush' };
    }
  }

  var st7 = straightHigh(rankMask);
  if(st7) return { cat: 4, tie: [st7], name: RWORD[st7] + '-high straight' };

  if(trips.length === 1){
    var kk = topRanks(rankMask & ~(1 << trips[0]), 2);
    return { cat: 3, tie: [trips[0]].concat(kk), name: 'Three ' + RPLUR[trips[0]] + ' \u00b7 ' + RNAME[kk[0]] + ' kicker' };
  }

  if(pairs.length >= 2){
    var p1 = pairs[0], p2 = pairs[1];
    var kick = topRanks(rankMask & ~(1 << p1) & ~(1 << p2), 1)[0];
    return { cat: 2, tie: [p1, p2, kick], name: 'Two pair, ' + RPLUR[p1] + ' and ' + RPLUR[p2] + ' \u00b7 ' + RNAME[kick] + ' kicker' };
  }

  if(pairs.length === 1){
    var pk = topRanks(rankMask & ~(1 << pairs[0]), 3);
    return { cat: 1, tie: [pairs[0]].concat(pk), name: 'Pair of ' + RPLUR[pairs[0]] + ' \u00b7 ' + RNAME[pk[0]] + ' kicker' };
  }

  var hi5 = topRanks(rankMask, 5);
  return { cat: 0, tie: hi5, name: RWORD[hi5[0]] + '-high' };
}

function cmpHand(a, b){
  if(a.cat !== b.cat) return a.cat - b.cat;
  for(var i = 0; i < Math.max(a.tie.length, b.tie.length); i++){
    var x = a.tie[i] || 0, y = b.tie[i] || 0;
    if(x !== y) return x - y;
  }
  return 0;
}
/* 5-card helper, used by the reference test */
function eval5(cs){ return eval7(cs); }

/* ---------- personas ---------- */
var SEATS_DEF = [
  { name:'Ruby',   av:'\uD83E\uDD8A', aggr:1.10, bluff:0.16, tight:0.92, talk:0.55, style:'tricky' },
  { name:'Dev',    av:'\uD83E\uDD16', aggr:0.72, bluff:0.05, tight:1.10, talk:0.30, style:'nit' },
  { name:'Mishi',  av:'\uD83D\uDC31', aggr:1.45, bluff:0.30, tight:0.72, talk:0.80, style:'maniac' },
  { name:'Anwar',  av:'\uD83E\uDDD4', aggr:0.95, bluff:0.12, tight:1.00, talk:0.45, style:'station' },
  { name:'Kaz',    av:'\uD83D\uDC3A', aggr:1.25, bluff:0.22, tight:0.84, talk:0.66, style:'maniac' },
  { name:'Nell',   av:'\uD83E\uDD8A', aggr:0.68, bluff:0.06, tight:1.04, talk:0.38, style:'nit' }
];

var DIFFS = {
  friendly: { name:'Friendly', note:'loose bots, forgiving', aggr:0.80, bluff:0.10, skill:0.55 },
  sharp:    { name:'Sharp',    note:'balanced, thinks about odds', aggr:1.00, bluff:0.18, skill:0.85 },
  shark:    { name:'Shark',    note:'pressure every street', aggr:1.25, bluff:0.26, skill:1.00 }
};

var CHAT_LINES = {
  hello: ['gl all', 'evening', 'deal me in', 'good luck folks', 'let\u2019s play'],
  bluffBrag: ['I love this flop', 'you should probably fold', 'I have it, honest', 'feeling lucky',
              'this one is mine'],
  weakTalk: ['I should fold this', 'not my hand', 'meh', 'I\u2019ll let you have it\u2026 maybe',
             'cheap flop, cheap life'],
  win: ['ship it', 'thank you kindly', 'that\u2019ll do', 'easy game', 'run it'],
  lose: ['nice hand', 'fair enough', 'you got me', 'ugh', 'called it wrong'],
  bigPot: ['oh boy', 'that\u2019s a pot', 'no pressure', 'here we go'],
  fold: ['I\u2019m out', 'take it', 'not worth it', 'fold'],
  raise: ['let\u2019s build it', 'raise', 'your turn to sweat', 'come along'],
  reply: ['haha', 'true', 'nice one', 'we\u2019ll see', 'chat later, cards now', 'you talk, I stack']
};

/* ---------- sound ---------- */
var Snd = (function(){
  var ctx = null;
  function ac(){
    if(ctx) return ctx;
    try { ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch(e){ ctx = null; }
    return ctx;
  }
  function beep(freq, dur, type, gain){
    var c = ac(); if(!c) return;
    var o = c.createOscillator(), g = c.createGain();
    o.type = type || 'sine';
    o.frequency.value = freq;
    g.gain.value = gain == null ? 0.06 : gain;
    o.connect(g); g.connect(c.destination);
    var t = c.currentTime;
    g.gain.setValueAtTime(g.gain.value, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.start(t); o.stop(t + dur + 0.02);
  }
  return {
    deal:  function(){ beep(520, 0.05, 'triangle', 0.04); },
    chip:  function(){ beep(880, 0.04, 'square', 0.03); setTimeout(function(){ beep(1140, 0.05, 'square', 0.025); }, 45); },
    check: function(){ beep(300, 0.06, 'sine', 0.04); },
    fold:  function(){ beep(190, 0.10, 'sine', 0.05); },
    win:   function(){ [523, 659, 784, 1046].forEach(function(f, i){ setTimeout(function(){ beep(f, 0.16, 'triangle', 0.05); }, i * 90); }); },
    lose:  function(){ [392, 330, 262].forEach(function(f, i){ setTimeout(function(){ beep(f, 0.18, 'sine', 0.045); }, i * 110); }); },
    flip:  function(){ beep(660, 0.03, 'square', 0.02); }
  };
})();

/* ============================================================
   ENGINE
   ============================================================ */
var state = {
  phase: 'idle',          /* idle | hand | over */
  seats: [], hero: 0, button: 0, handNo: 0,
  sb: 25, bb: 50, startStack: 2000,
  street: 'pre', board: [], deck: [], burn: [],
  pot: 0, currentBet: 0, minRaise: 50, lastRaise: 50, raiseSeq: 0,
  toAct: -1, gen: 0, diff: 'sharp', talk: true, sound: true,
  lastAggressor: -1, result: null
};

function seatName(i){ return state.seats[i] ? state.seats[i].name : '—'; }
function liveSeats(){
  var out = [];
  for(var i = 0; i < state.seats.length; i++) if(!state.seats[i].folded) out.push(i);
  return out;
}
function activeSeats(){ /* can still act this street */
  var out = [];
  for(var i = 0; i < state.seats.length; i++){
    var s = state.seats[i];
    if(!s.folded && !s.allin && s.inHand) out.push(i);
  }
  return out;
}
function inHandSeats(){
  var out = [];
  for(var i = 0; i < state.seats.length; i++) if(state.seats[i].inHand) out.push(i);
  return out;
}
function potTotal(){
  var t = 0;
  for(var i = 0; i < state.seats.length; i++) t += state.seats[i].invested;
  return t;
}

/* ---------- seating ---------- */
function seatTable(heroName, playerCount, startStack){
  var names = SEATS_DEF.slice(0, Math.max(1, Math.min(5, (playerCount || 4) - 1)));
  state.seats = [];
  state.seats.push({
    id: 0, name: heroName || 'You', hero: true, stack: startStack || state.startStack,
    hole: [], folded: true, allin: false, committed: 0, invested: 0,
    inHand: false, actedSeq: -1, lastAction: null, bot: null
  });
  for(var i = 0; i < names.length; i++){
    state.seats.push({
      id: i + 1, name: names[i].name, av: names[i].av, stack: startStack || state.startStack,
      hole: [], folded: true, allin: false, committed: 0, invested: 0,
      inHand: false, actedSeq: -1, lastAction: null,
      bot: { aggr: names[i].aggr, bluff: names[i].bluff, tight: names[i].tight,
             talk: names[i].talk, style: names[i].style }
    });
  }
  state.hero = 0;
  state.deadPots = 0;
  state.button = state.seats.length - 1;     /* first hand: hero is not button awkwardly */
  state.handNo = 0;
  return state.seats;
}

/* ---------- hand lifecycle ---------- */
function postBlind(i, amt){
  var s = state.seats[i];
  var pay = Math.min(amt, s.stack);
  s.stack -= pay; s.committed += pay; s.invested += pay;
  if(s.stack === 0) s.allin = true;
  return pay;
}

function newHand(){
  var seats = state.seats, n = seats.length, i;
  state.gen++;
  state.handNo++;
  state.phase = 'hand';
  state.street = 'pre';
  state.board = [];
  state.burn = [];
  state.deck = shuffle(mkDeck());
  state.result = null;
  state.raiseSeq = 0;
  state.lastAggressor = -1;

  /* button moves to the next seat that can afford a blind */
  for(i = 0; i < n; i++){
    state.button = (state.button + 1) % n;
    if(seats[state.button].stack >= state.sb) break;
  }
  var live = 0;
  for(i = 0; i < n; i++){
    var s = seats[i];
    s.hole = []; s.folded = false; s.allin = false;
    s.committed = 0; s.invested = 0; s.actedSeq = -1; s.lastAction = null; s.eq = null;
    s.inHand = s.stack > 0;
    if(s.inHand) live++;
  }
  if(live < 2){ state.phase = 'idle'; state.toAct = -1; return null; }

  var order = [];
  for(i = 1; i <= n; i++) order.push((state.button + i) % n);
  var sbSeat = order[0], bbSeat = order[1];
  /* heads-up: the button is the small blind */
  if(live === 2){
    sbSeat = state.button;
    bbSeat = order.find(function(x){ return x !== sbSeat && seats[x].inHand; });
  }
  state.sbSeat = sbSeat; state.bbSeat = bbSeat;
  postBlind(sbSeat, state.sb);
  postBlind(bbSeat, state.bb);
  state.currentBet = Math.max(state.sb, Math.max(seats[sbSeat].committed, seats[bbSeat].committed));
  state.minRaise = state.bb;
  state.lastRaise = state.bb;

  /* deal two each, starting left of the button */
  for(var round = 0; round < 2; round++){
    for(i = 1; i <= n; i++){
      var idx = (state.button + i) % n;
      if(seats[idx].inHand) seats[idx].hole.push(state.deck.pop());
    }
  }
  state.pot = potTotal();
  state.toAct = nextToAct(bbSeat);
  return { type: 'start', button: state.button, sb: sbSeat, bb: bbSeat };
}

/* first seat after `from` that still has a decision */
function nextToAct(from){
  var n = state.seats.length, i, idx;
  for(i = 1; i <= n; i++){
    idx = (from + i) % n;
    var s = state.seats[idx];
    if(!s.inHand || s.folded || s.allin) continue;
    if(s.actedSeq < state.raiseSeq || s.committed < state.currentBet) return idx;
  }
  return -1;
}
function nextToActStrict(from){ /* every live hand gets a turn, used after a street opens */
  var n = state.seats.length, i, idx;
  for(i = 1; i <= n; i++){
    idx = (from + i) % n;
    var s = state.seats[idx];
    if(s.inHand && !s.folded && !s.allin) return idx;
  }
  return -1;
}

function legalFor(i){
  var s = state.seats[i];
  var toCall = Math.max(0, state.currentBet - s.committed);
  var maxTo = s.committed + s.stack;                     /* all-in total for this street */
  var minTo = Math.min(maxTo, state.currentBet + Math.max(state.minRaise, state.bb));
  var canRaise = s.stack > toCall && s.actedSeq < state.raiseSeq;
  return {
    toCall: Math.min(toCall, s.stack),
    canCheck: toCall === 0,
    canRaise: canRaise && maxTo > state.currentBet,
    minRaiseTo: minTo,
    maxRaiseTo: maxTo,
    allin: s.stack <= toCall
  };
}

function roundComplete(){
  var live = liveSeats();
  if(live.length <= 1) return true;
  for(var i = 0; i < state.seats.length; i++){
    var s = state.seats[i];
    if(s.inHand && !s.folded && !s.allin){
      if(s.actedSeq < state.raiseSeq || s.committed < state.currentBet) return false;
    }
  }
  return true;
}

/* returns events describing what happened */
function act(i, type, amount){
  var s = state.seats[i], ev = [];
  if(state.phase !== 'hand' || i !== state.toAct) throw new Error('not your turn: ' + i + ' vs ' + state.toAct);
  var lg = legalFor(i);

  if(type === 'fold'){
    s.folded = true; s.lastAction = 'fold'; s.actedSeq = state.raiseSeq;
    ev.push({ t:'act', seat:i, kind:'fold', amount:0, text:s.name + ' folds' });
  } else if(type === 'check'){
    if(!lg.canCheck) throw new Error('cannot check facing ' + lg.toCall);
    s.lastAction = 'check'; s.actedSeq = state.raiseSeq;
    ev.push({ t:'act', seat:i, kind:'check', amount:0, text:s.name + ' checks' });
  } else if(type === 'call'){
    var pay = Math.min(lg.toCall, s.stack);
    s.stack -= pay; s.committed += pay; s.invested += pay;
    if(s.stack === 0) s.allin = true;
    s.lastAction = s.allin ? 'allin' : 'call'; s.actedSeq = state.raiseSeq;
    ev.push({ t:'act', seat:i, kind: s.allin ? 'allin' : 'call', amount:pay,
              text:s.name + ' calls ' + pay + (s.allin ? ' (all in)' : '') });
  } else if(type === 'bet' || type === 'raise'){
    var to = Math.round(amount || 0);
    var isBet = state.currentBet === 0;
    if(to <= state.currentBet && !isBet) throw new Error('raise must beat ' + state.currentBet);
    if(to < lg.minRaiseTo && to < lg.maxRaiseTo) throw new Error('raise below minimum ' + lg.minRaiseTo);
    if(to > lg.maxRaiseTo) throw new Error('raise above stack ' + lg.maxRaiseTo);
    if(!lg.canRaise) throw new Error('raising is closed for seat ' + i);
    var add = to - s.committed;
    s.stack -= add; s.committed += add; s.invested += add;
    if(s.stack === 0) s.allin = true;
    var prev = state.currentBet;
    var inc = to - prev;
    state.currentBet = to;
    if(inc >= state.minRaise){ state.minRaise = inc; state.raiseSeq++; }
    else if(isBet){ state.minRaise = to; state.raiseSeq++; }
    state.lastRaise = Math.max(1, inc);
    state.lastAggressor = i;
    s.lastAction = isBet ? 'bet' : 'raise'; s.actedSeq = state.raiseSeq;
    ev.push({ t:'act', seat:i, kind: isBet ? 'bet' : 'raise', amount:to, allin: s.allin,
              text: s.name + (isBet ? ' bets ' : ' raises to ') + to + (s.allin ? ' (all in)' : '') });
  } else if(type === 'allin'){
    var target = s.committed + s.stack;
    if(target <= state.currentBet) return act(i, 'call');
    return act(i, state.currentBet === 0 ? 'bet' : 'raise', target);
  } else throw new Error('unknown action ' + type);

  if(Snd && state.sound){
    if(type === 'fold') Snd.fold();
    else if(type === 'check') Snd.check();
    else Snd.chip();
  }
  state.pot = potTotal();
  return finishStep(ev, i);
}

function finishStep(ev, actor){
  /* everyone folded to one player */
  if(liveSeats().length === 1){
    return ev.concat(endHandEarly(liveSeats()[0]));
  }
  if(roundComplete()){
    return ev.concat(advanceStreet());
  }
  state.toAct = nextToAct(actor);
  ev.push({ t:'turn', seat: state.toAct });
  return ev;
}

function advanceStreet(){
  var ev = [];
  var live = liveSeats();
  var canAct = activeSeats();
  var i;

  /* collect the street */
  for(i = 0; i < state.seats.length; i++){
    state.seats[i].committed = 0;
    state.seats[i].actedSeq = -1;
    state.seats[i].lastAction = null;
  }
  state.currentBet = 0;
  state.minRaise = state.bb;
  state.lastRaise = state.bb;
  state.raiseSeq = 0;
  state.lastAggressor = -1;

  if(canAct.length <= 1){
    /* no more betting possible: run the board out, then show */
    while(state.street !== 'showdown') dealStreet(ev);
    return ev.concat(showdown());
  }

  dealStreet(ev);
  if(state.street === 'showdown') return ev.concat(showdown());
  state.toAct = nextToActStrict(state.button);
  ev.push({ t:'turn', seat: state.toAct });
  return ev;
}

function dealStreet(ev, keepGoing){
  var deck = state.deck;
  if(state.street === 'pre'){
    state.burn.push(deck.pop());
    state.board.push(deck.pop(), deck.pop(), deck.pop());
    state.street = 'flop';
    ev.push({ t:'street', name:'flop', board: state.board.slice(), cards:[state.board[0], state.board[1], state.board[2]] });
  } else if(state.street === 'flop'){
    state.burn.push(deck.pop());
    state.board.push(deck.pop());
    state.street = 'turn';
    ev.push({ t:'street', name:'turn', board: state.board.slice(), cards:[state.board[3]] });
  } else if(state.street === 'turn'){
    state.burn.push(deck.pop());
    state.board.push(deck.pop());
    state.street = 'river';
    ev.push({ t:'street', name:'river', board: state.board.slice(), cards:[state.board[4]] });
  } else if(state.street === 'river'){
    state.street = 'showdown';
  }
  /* a new street is a new estimate: never let a bot act on stale equity */
  for(var q = 0; q < state.seats.length; q++) state.seats[q].eq = null;
  if(Snd && state.sound) Snd.deal();
  return ev;
}

/* ---------- pots ---------- */
function buildPots(){
  var contrib = [], i, s;
  for(i = 0; i < state.seats.length; i++){
    s = state.seats[i];
    contrib.push({ i:i, amt: Math.round(s.invested), folded: s.folded, inHand: s.inHand });
  }
  var levels = [];
  for(i = 0; i < contrib.length; i++) if(contrib[i].amt > 0) levels.push(contrib[i].amt);
  levels = levels.filter(function(v, idx){ return levels.indexOf(v) === idx; }).sort(function(a, b){ return a - b; });
  var pots = [], prev = 0;
  for(var li = 0; li < levels.length; li++){
    var lvl = levels[li], amount = 0, eligible = [];
    for(i = 0; i < contrib.length; i++){
      var c = contrib[i];
      amount += Math.max(0, Math.min(c.amt, lvl) - prev);
      if(!c.folded && c.inHand && c.amt >= lvl) eligible.push(c.i);
    }
    if(amount > 0) pots.push({ amount: amount, eligible: eligible, level: lvl });
    prev = lvl;
  }
  return pots;
}

function seatOrderFromButton(){
  var out = [], n = state.seats.length;
  for(var i = 1; i <= n; i++) out.push((state.button + i) % n);
  return out;
}

function showdown(){
  var ev = [], i, s;
  state.street = 'showdown';
  state.toAct = -1;
  for(i = 0; i < state.seats.length; i++){
    s = state.seats[i];
    if(s.inHand && !s.folded) s.hand = eval7(s.hole.concat(state.board));
  }
  var pots = buildPots();
  var order = seatOrderFromButton();
  var awards = {};   /* seat -> total won */
  var detail = [];

  for(var p = 0; p < pots.length; p++){
    var pot = pots[p];
    var best = null, winners = [];
    for(var k = 0; k < pot.eligible.length; k++){
      var si = pot.eligible[k];
      var h = state.seats[si].hand;
      if(!h) continue;
      if(!best || cmpHand(h, best) > 0){ best = h; winners = [si]; }
      else if(cmpHand(h, best) === 0) winners.push(si);
    }
    if(!winners.length){    /* dead layer: give it back where it came from */
      state.deadPots = (state.deadPots || 0) + 1;
      if(state.debugDead) console.log('DEAD LAYER', JSON.stringify({ level: pot.level, amount: pot.amount,
        seats: state.seats.map(function(x){ return { n:x.name, inv:x.invested, fold:x.folded, in:x.inHand, hasHand:!!x.hand }; }) }));
      var back = 0;
      var prevLvl = p > 0 ? pots[p - 1].level : 0;
      for(var bi = 0; bi < state.seats.length; bi++){
        var inv = Math.round(state.seats[bi].invested);
        var part = Math.max(0, Math.min(inv, pot.level) - prevLvl);
        if(part > 0){ state.seats[bi].stack += part; back += part; }
      }
      detail.push({ pot: back, winners: [], hand: null, side: true, refund: true });
      continue;
    }
    winners.sort(function(a, b){ return order.indexOf(a) - order.indexOf(b); });
    var share = Math.floor(pot.amount / winners.length);
    var odd = pot.amount - share * winners.length;
    for(var w = 0; w < winners.length; w++){
      var amt = share + (w < odd ? 1 : 0);   /* odd chip to first seat left of the button */
      state.seats[winners[w]].stack += amt;
      awards[winners[w]] = (awards[winners[w]] || 0) + amt;
    }
    detail.push({ pot: pot.amount, winners: winners.slice(), hand: best, side: p > 0 });
  }

  ev.push({ t:'showdown', board: state.board.slice(),
            hands: state.seats.map(function(x){ return x.inHand && !x.folded ? { seat:x.id, name:x.name, hole:x.hole, hand:x.hand } : null; }).filter(Boolean),
            pots: pots, detail: detail });
  ev.push({ t:'end', awards: awards, handNo: state.handNo });
  state.phase = 'over';
  state.pot = 0;
  state.result = { awards: awards, detail: detail };
  return ev;
}

function endHandEarly(winner){
  var ev = [];
  var amount = potTotal();
  state.seats[winner].stack += amount;
  var awards = {}; awards[winner] = amount;
  ev.push({ t:'uncontested', seat: winner, amount: amount });
  ev.push({ t:'end', awards: awards, handNo: state.handNo });
  state.phase = 'over';
  state.pot = 0;
  state.result = { awards: awards, detail: [] };
  return ev;
}

/* ---------- bot equity: monte carlo vs n random hands ---------- */
function equity(hole, board, nOpp, iters){
  iters = iters || 220;
  var used = (hole || []).concat(board || []);
  var base = mkDeck().filter(function(c){ return used.indexOf(c) < 0; });
  var needBoard = 5 - (board || []).length;
  var wins = 0, ties = 0;
  for(var it = 0; it < iters; it++){
    /* partial shuffle: copy the deck, draw what we need */
    var d = base.slice();
    var take = 2 * nOpp + needBoard;
    for(var j = 0; j < take; j++){
      var k2 = j + Math.floor(rnd() * (d.length - j));
      var tmp = d[j]; d[j] = d[k2]; d[k2] = tmp;
    }
    var full = (board || []).concat(d.slice(0, needBoard));
    var mine = eval7(hole.concat(full));
    var bestOpp = null;
    for(var o = 0; o < nOpp; o++){
      var oh = d.slice(needBoard + o * 2, needBoard + o * 2 + 2);
      var hh = eval7(oh.concat(full));
      if(!bestOpp || cmpHand(hh, bestOpp) > 0) bestOpp = hh;
    }
    var c = bestOpp ? cmpHand(mine, bestOpp) : 1;
    if(c > 0) wins++;
    else if(c === 0) ties++;
  }
  return (wins + ties * 0.5) / iters;
}

/* ---------- bot decision ----------
   Equity is measured against random hands, but the players still in the pot are
   not random: they are the ones who liked their cards. So we discount raw equity
   by opponent count and by street before it touches a threshold. Without that
   discount the table turns into a shove-fest. */
function rangeAdj(eq, opp, street){
  var d = 0.035 * Math.max(0, opp - 1);
  if(street === 'flop') d += 0.015;
  else if(street === 'turn') d += 0.03;
  else if(street === 'river') d += 0.045;
  return Math.max(0.02, Math.min(0.98, eq - d));
}

function botDecide(i){
  var s = state.seats[i], lg = legalFor(i);
  var diff = DIFFS[state.diff] || DIFFS.sharp;
  var opp = Math.max(1, activeSeats().length - 1);
  if(s.eq == null) s.eq = equity(s.hole, state.board, opp, 220);
  var eq = rangeAdj(s.eq, opp, state.street);
  var pot = potTotal();
  var odds = lg.toCall > 0 ? lg.toCall / (pot + lg.toCall) : 0;
  var style = s.bot || { aggr: 1, bluff: 0.12, tight: 1 };
  var aggr = style.aggr * diff.aggr;
  var skill = diff.skill;
  var noise = (rnd() - 0.5) * 0.06;

  /* --- preflop: tight out of position, looser when it is cheap --- */
  if(state.street === 'pre'){
    var cost = lg.toCall / Math.max(1, s.stack);
    var need = 0.30 - 0.10 * style.tight + Math.min(0.12, cost * 0.9);
    if(lg.toCall > 0 && eq < need && rnd() > style.bluff * 0.5) return { type: 'fold' };
    var raiseAt = 0.56 + (opp - 1) * 0.05 - (aggr - 1) * 0.08 - (skill - 1) * 0.03;
    if(lg.canRaise && eq + noise > raiseAt && rnd() < 0.55 + 0.2 * aggr){
      var p1 = sizeBet(s, lg, pot, eq, aggr);
      if(p1 > 0) return { type: lg.toCall === 0 ? 'bet' : 'raise', amount: p1 };
    }
    if(lg.toCall === 0) return { type: 'check' };
    if(eq > odds + 0.05) return { type: 'call' };
    return { type: 'fold' };
  }

  /* --- postflop --- */
  var bluffing = rnd() < style.bluff * skill * (lg.toCall === 0 ? 1 : 0.45);
  var valueRaise = eq + noise > 0.62 + (opp - 1) * 0.04 - (aggr - 1) * 0.06;
  if(lg.canRaise && (valueRaise || bluffing) && rnd() < 0.62 + 0.18 * aggr){
    var p2 = sizeBet(s, lg, pot, eq, aggr);
    if(p2 > 0) return { type: lg.toCall === 0 ? 'bet' : 'raise', amount: p2 };
  }

  if(lg.toCall === 0) return { type: 'check' };

  /* calling: price it honestly, with a station tax for the loose seats */
  var price = odds + 0.085 / (style.tight * skill);
  if(eq > price) return { type: 'call' };
  if(style.style === 'station' && eq > odds * 0.95 && rnd() < 0.35) return { type: 'call' };
  /* never fold for almost nothing when the hand has some life */
  if(lg.toCall <= state.bb * 0.6 && eq > 0.24) return { type: 'call' };
  return { type: 'fold' };
}

function sizeBet(s, lg, pot, eq, aggr){
  var frac = 0.4 + rnd() * 0.3;
  if(eq > 0.75) frac = 0.55 + rnd() * 0.35;       /* value bets bigger */
  if(eq < 0.35) frac = 0.4 + rnd() * 0.2;         /* bluffs stay small */
  var target = state.currentBet + Math.round((pot + (lg.toCall || 0)) * frac);
  target = Math.max(target, lg.minRaiseTo);
  target = Math.min(target, lg.maxRaiseTo);
  /* shove only when the stack is short enough that it is the normal play */
  if(eq > 0.88 && s.stack < pot * 1.6 && rnd() < 0.5) target = lg.maxRaiseTo;
  if(target <= state.currentBet) return 0;
  return target;
}
