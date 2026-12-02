# Measured balance

`node tests/balance.js 800` — four bots, 60-200 BB deep, table resets on a bust.

| metric | value |
|---|---|
| actions per hand | 9.9 |
| raises as share of actions | 23% |
| folds as share of actions | 25% |
| preflop folds per hand | 1.96 |
| hands reaching showdown | 53% |
| median pot | 309 (6 BB) |
| chips | conserved exactly |

That is a friendly, loose table: half the hands get shown, the median pot is small, and nobody folds
their way to boredom. Tighter numbers (35% showdown) are one `price` bump away in `botDecide`, but the
chat reads better when hands actually get shown.

Personas: Ruby (aggr 0.9, traps), Dev (aggr 0.7, nit), Mishi (aggr 1.45, bluffs), plus a station profile
that calls wide. Difficulty multiplies aggression and skill globally.
