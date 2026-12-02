# All In — chat poker

No-limit Texas hold'em you play against three bots who talk while they take your chips. One HTML file,
one screen: felt on top, chat underneath, actions in thumb reach.

https://banglarbatman.com/poker/

## The shape
- **4-handed hold'em**, 25/50 blinds, 2,000 chips, button rotates.
- **Three regulars** with different styles (Ruby the trapper, Dev the nit, Mishi the maniac), each with a
  chat personality. They react to the hand they are actually in — a raise from Mishi while she is holding
  air is not an accident.
- **Chat is not a side panel.** The thread carries the table talk, the action log and the showdown, and
  your message box stays live while you are facing a bet.
- **Mobile-first overlay**: fixed to the viewport, felt collapses to a strip with one tap.

## Build
```bash
python3 src/build.py              # -> dist/game.html
python3 src/build.py --publish    # -> POST to WordPress page (WP_PAGE_ID, default from build.py)
node tests/engine.js              # 46 checks: evaluator, rules, chips
node tests/balance.js 800         # how the table actually plays
```

## Verified, not assumed
- Every 5-card hand in the deck (2,598,960) produces the textbook category counts.
- `eval7` matches a brute-force best-of-21 reference on 20,000 random 7-card boards.
- 4,000 hands of random legal play: no illegal action, no stuck state, **chips conserved exactly**.
- 800 hands of bot-vs-bot: ~9.9 actions/hand, 23% raises, 53% of hands to showdown, median pot 6 BB.

## Files
```
src/core.js    cards, evaluator, betting engine, side pots, equity, bots
src/table.js   canvas felt: plates, board, cards, dealer button, winner glow
src/game.js    hand loop, bot turns, chat triggers, clock, rebuy
src/ui.js      thread, dock, raise sheet, setup, composer
src/build.py   single-file build + WordPress publisher
tests/         engine gate and balance measurement
```
