/* find all-in showdowns that leave a pot layer with nobody to pay */
const fs = require('fs'), vm = require('vm');
const ctx = { console, Math, Date, JSON, setTimeout: () => {}, clearTimeout: () => {} };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(__dirname + '/../src/core.js', 'utf8'), ctx);
const C = ctx;
C.state.debugDead = true;
C.seatTable('Hero', 4, 2000);
let hands = 0;
for (let h = 0; h < 5000; h++) {
  if (C.state.seats.filter(s => s.stack > 0).length < 2) C.state.seats.forEach(s => s.stack = 2000);
  if (!C.newHand()) continue;
  hands++;
  let guard = 0;
  while (C.state.phase === 'hand' && guard++ < 200) {
    const i = C.state.toAct; if (i < 0) break;
    const lg = C.legalFor(i);
    const d = C.botDecide(i);
    try { C.act(i, d.type, d.amount); } catch (e) { console.log('illegal', d.type, e.message); break; }
  }
}
console.log('hands', hands, 'deadPots', C.state.deadPots || 0);
