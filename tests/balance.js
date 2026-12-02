/* balance — how does the table actually play? node tests/balance.js [hands]
   Every seat is driven by botDecide, so this measures the table, not the player. */
const fs = require('fs'), vm = require('vm');
const ctx = { console, Math, Date, JSON, setTimeout: () => {}, clearTimeout: () => {} };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(__dirname + '/../src/core.js', 'utf8'), ctx);
const C = ctx;

const N = parseInt(process.argv[2] || '500', 10);
C.seatTable('Hero', 4, 10000);
C.state.diff = process.env.DIFF || 'sharp';
const S = C.state;

let hands = 0, showdowns = 0, pots = [], actions = 0, raises = 0, folds = 0, preFolds = 0, allins = 0;
const total0 = S.seats.reduce((a, s) => a + s.stack, 0);

while (hands < N) {
  if (S.seats.some(s => s.stack <= 0)) S.seats.forEach(s => { s.stack = 10000; });  /* table reset, keeps the sample going */
  if (!C.newHand()) break;
  hands++;
  let guard = 0;
  while (S.phase === 'hand' && guard++ < 400) {
    const i = S.toAct;
    if (i < 0) break;
    const d = C.botDecide(i);
    actions++;
    if (d.type === 'raise' || d.type === 'bet') raises++;
    if (d.type === 'fold') { folds++; if (S.street === 'pre') preFolds++; }
    if (d.type === 'call' && S.seats[i].stack === 0) allins++;
    if (process.env.DEBUG && hands <= 3) console.log('h' + hands, S.street, S.seats[i].name, d.type, d.amount || '', 'toCall', C.legalFor(i).toCall, 'pot', S.seats.reduce((a, s) => a + s.invested, 0), 'stack', S.seats[i].stack);
    C.act(i, d.type, d.amount);
  }
  if (S.street === 'showdown') showdowns++;
  const pot = S.seats.reduce((a, s) => a + s.invested, 0) + 0;
  pots.push(pot);
}

pots.sort((a, b) => a - b);
const sum = pots.reduce((a, b) => a + b, 0);
const med = pots[Math.floor(pots.length / 2)];
const p90 = pots[Math.floor(pots.length * 0.9)];
console.log(JSON.stringify({
  hands,
  actionsPerHand: +(actions / hands).toFixed(2),
  raiseShare: +(raises / actions).toFixed(2),
  foldShare: +(folds / actions).toFixed(2),
  preflopFoldShare: +(preFolds / hands).toFixed(2),
  allinCallsPerHand: +(allins / hands).toFixed(2),
  showdownShare: +(showdowns / hands).toFixed(2),
  avgPot: Math.round(sum / pots.length),
  medianPot: med,
  p90Pot: p90,
  chips: total0 + ' -> ' + S.seats.reduce((a, s) => a + s.stack, 0),
  stacks: S.seats.map(s => s.stack)
}, null, 1));
