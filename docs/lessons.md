# Lessons that cost time

1. **A stale equity cache is a cheating bot.** `s.eq` was computed preflop and never cleared, so bots
   shoved the river holding preflop numbers. Nine hands produced a 149,000-chip stack. Fixed by clearing
   `eq` in `dealStreet()`.
2. **Test the money, not the picture.** The evaluator passing 2.6M hands says nothing about side pots.
   The 4,000-hand fuzz with a chips-conserved assertion caught the layer accounting in minutes.
3. **A "dead" pot layer can silently eat chips.** Build layers from all contributions, but refund a layer
   with no eligible winner instead of skipping it. `state.deadPots` must stay 0.
4. **The dock steals the thread.** Showing the action bar shrinks the thread, so the newest message ends up
   under the fold. Re-scroll after the dock appears, not only when a message is appended.
5. **Vision review finds what the console cannot** — truncated hand names, a hero plate hidden behind its
   own cards, presets under the 44px tap target. Render, screenshot, look, fix.
6. **A boot that wraps itself in `<script>` fails silently.** `shell.html` already contains
   `<script>/*__JS__*/</script>`; injecting a boot string that also opens `<script>` produced
   `<script><script>…` and the page threw `Unexpected token '<'` with no markup rendered. The boot must be
   the *body* of the existing tag. The published HTML is the only place this shows up — the local
   `dist/game.html` ships plain JS and works either way.
7. **Long CDP soaks drop the socket.** Polling a page for minutes returns `no close frame received or
   sent` and the tab resets to `about:blank`. Keep each browser call under ~60 s and re-open the tab
   rather than assuming the app broke.
8. **Screenshot files lie.** `capture_screenshot()` returned a cached frame from the previous state; grab
   `Page.captureScreenshot` directly when the exact moment matters.
9. **The canvas only paints when something happens.** The deal animation's alpha (0.25 → 1 over 120 ms) froze
   at its first frame because nothing repainted afterwards — the flop looked permanently translucent.
   `markBoard()` now drives a 240 ms rAF loop. Same class of bug: the header status lagged the felt by the
   260 ms turn delay, so the felt highlighted Ruby while the bar said "Dev to act". Set both in the same tick.
10. **"You calls 50" is a bug you only see in the thread.** The action line is generated for bots third
   person. Second person needs its own verb table, keyed off the hero seat.
