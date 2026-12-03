# AGENTS.md — read before touching the code

A live no-limit hold'em table with three talking regulars. Same spine as `super-over-chat-cricket`:
one HTML file, chat thread first, canvas band, bots, base64 publishing to WordPress.

## 1. Build, never hand-write the page
`src/build.py` concatenates `core.js → table.js → game.js → ui.js`, runs `node --check`, scopes the CSS
under `#allinpoker`, base64-encodes the JS and POSTs it. Hand-editing the WordPress page corrupts the
script. `python3 build.py` writes `dist/game.html`; `--publish` ships it.

## 2. Prove the rules, don't eyeball them
`node tests/engine.js` is the gate: exact 5-card category counts over all 2,598,960 hands, `eval7` vs a
brute-force best-of-21 reference, scripted side pots, blind/min-raise/short-all-in cases, and a 4,000-hand
random-play fuzz that asserts **chips are conserved**. Any change to `core.js` must keep it green.

`node tests/sim.js 60` is the multiplayer gate: six real sockets, slow players, chat, random reconnects,
and then the invariants — no hole cards on the wire, no double acts, legal moves only to the seat to act,
chips constant inside every hand, no deal gap over 20 s, zero engine errors. Run it before every deploy
that touches `server/`.

## 3. Chips in = chips out, every hand
`invested` is the single source of truth for pots; `buildPots()` layers it, showdown pays it, and
`state.deadPots` must stay 0. If a layer has no eligible winner the engine refunds pro-rata instead of
vaporising chips. The fuzz catches regressions that a play-test never would.

## 4. Equity is per street, per seat
`state.seats[i].eq` is cached inside a street and cleared by `dealStreet()`. Forgetting the clear makes
bots shove the flop holding preflop equity — that bug was live for an hour and produced a 149k stack.

## 5. Fairness lives in one function
`botDecide()`: Monte Carlo equity vs random hands, discounted 0.035 per extra opponent (they are not
random, they stayed), compared against pot odds and a persona's aggression. Balance changes are measured
with `node tests/balance.js 800`, never a single hand.

## 6. Timeouts must be deterministic
The human clock is 10 s. On expiry the table plays the hand straight: free check, else call when the call
is at most `min(34% of stack, 90% of pot)`, else fold. It is announced in the thread ("ran out of time").
Never auto-pick a random action on the player's behalf, and never fold a hand the player would have
checked for free.

## 7. Escape at the boundary
Names are stripped to 16 chars and HTML-escaped (`esc()`); `UI.*` builds nodes with `textContent` where it
can. Chat input is user text — it never reaches `innerHTML` unescaped.

## 8. Mobile owns the viewport
`#allinpoker{position:fixed;inset:0;z-index:2147483000;margin:0!important;max-width:none!important}`.
The theme applies `margin:0 280px;max-width:720px` to content blocks; without the override the felt slides
off-centre and the sidebar eats taps.

## 9. The test hook is the product
`window.__poker` exposes `state`, `Game`, `legalFor`, `act`, `botDecide`, `eval7`. It is how 800 hands get
sampled without 8,000 clicks, and how the live page is verified after every publish.

## 10. Verify with a real browser, never an HTTP 200
CDP at 390×844, dpr 3. Assert `typeof window.__poker === "object"`, tap with coordinates, check
`elementFromPoint`, and drive to showdown. The theme overlay can swallow taps that `.click()` accepts.
