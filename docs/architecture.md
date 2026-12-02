# Architecture

Four files, concatenated into one inline script at build time. No framework, no network, no server:
the deal, the bots and the chat all run in the page.

```
core.js   ints 0..51 cards → eval7 → betting engine → pots → equity → botDecide
table.js  canvas 800x300, painted from `state`; no game logic
game.js   timers and orchestration: newHand → turn → act → events → chat
ui.js     DOM: thread, action dock, raise sheet, setup, composer
```

## State
`state` is the whole game: `seats[]` (stack, hole, folded, allin, committed, invested, actedSeq),
`board`, `deck`, `pot`, `currentBet`, `minRaise`, `raiseSeq`, `street`, `toAct`, `hero`, `button`.

Two counters keep betting legal:
- `actedSeq` — the `raiseSeq` value when the seat last acted.
- `raiseSeq` — increments on every **full** raise only.

A seat must act when `actedSeq < raiseSeq || committed < currentBet`; it may raise only when
`actedSeq < raiseSeq`. That single pair of rules gives you the big-blind option and stops a short all-in
from reopening the betting, without a special case anywhere.

## Money
`invested` is cumulative chips put in this hand. `buildPots()` sorts the distinct contribution levels and
carves a pot per layer; eligibility requires a live, non-folded seat that reached that level. The main pot
is level 0; each further layer is a side pot. A layer with no eligible seat is refunded pro-rata (this can
only happen with dead money from a folded player, but silent evaporation is worse than an edge case).

## Bots
`equity()` is Monte Carlo, 200 samples, against N random hands. `botDecide()` discounts that equity by
0.035 per extra opponent and compares it to pot odds plus a persona's aggression. Equity is cached per
street (`eq` cleared in `dealStreet`) so a bot cannot act on preflop numbers on the river.
