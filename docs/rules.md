# Rules as implemented

No-limit hold'em, 2-5 handed, one deck, no ante.

- **Blinds**: SB 25 / BB 50 (configurable). Button rotates to the next seat that can post; a short stack
  posts what it has and is all-in.
- **Preflop order**: first to act is the seat left of the big blind (heads-up: the button).
- **Postflop order**: first to act is the seat left of the button; the button acts last.
- **Minimum bet/raise**: the big blind preflop, the last full raise size afterwards.
- **Short all-in**: allowed below the minimum raise. It increases `currentBet` but does not increment
  `raiseSeq`, so players who already acted may call or fold but not re-raise.
- **Round ends** when every live, non-all-in seat has acted since the last full raise and matched
  `currentBet`.
- **No more betting possible** (one or zero seats able to act): the board is run out and the hand goes to
  showdown.
- **Uncontested**: last player standing takes the pot without showing.
- **Showdown**: best five of seven by category then kickers; ties split, odd chip to the first seat left
  of the button.
- **Timeout**: hero checks if it is free, otherwise folds. Announced in the thread.
