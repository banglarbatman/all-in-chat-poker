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
6. **Screenshot files lie.** `capture_screenshot()` returned a cached frame from the previous state; grab
   `Page.captureScreenshot` directly when the exact moment matters.
