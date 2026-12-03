# Multiplayer

The game is one table with six seats. Bots fill every empty seat, so the page is never empty; a human
who joins takes a bot's seat and the bot stands up. `MAX_SEATS` is the hard cap (6 today) and it is
enforced on the server, not in the browser.

```
browser (static page on WordPress.com)  ──wss──▶  staging.banglarbatman.com/pokerws  ──▶  Caddy (docker)
                                                                                      └─▶ node server.js :8787 on docker0
```

## Where it runs

| piece | where | notes |
|---|---|---|
| page | https://banglarbatman.com/poker/ (WP page 598) | unchanged one-file build, plus `net.js` |
| socket | `wss://staging.banglarbatman.com/pokerws` | Caddy in the `staging-caddy-1` container |
| server | OVH VPS `51.79.241.193`, systemd unit `allin-poker` | `~/allin-poker`, node 22 in `~/node` |
| state | memory only | one process, one room map; restarting clears tables |

Deploy:

```bash
scp src/core.js ubuntu@vps:~/allin-poker/src/
scp server/server.js ubuntu@vps:~/allin-poker/server/
ssh ubuntu@vps 'sudo systemctl restart allin-poker && curl -s http://172.17.0.1:8787/health'
```

Caddy route lives in `/opt/banglarbatman/staging/Caddyfile` (bind-mounted read-only into the container):

```
  handle /pokerws* {
    reverse_proxy 172.17.0.1:8787
  }
```

Two host details that are easy to lose an hour to:

* the file is a **read-only bind mount**, so `docker cp` fails with `device or resource busy` — edit the
  host file and `docker exec staging-caddy-1 caddy reload --config /etc/caddy/Caddyfile`;
* ufw denies the bridge by default, so Caddy cannot reach the host until
  `ufw allow from 172.16.0.0/12 to 172.17.0.1 port 8787 proto tcp`. The server binds `172.17.0.1` only,
  so port 8787 is not exposed to the internet.

## Protocol (JSON over one socket)

Client → server: `join {name, token, mode:'public'|'solo'}`, `watch`, `sit`, `stand`, `act {kind, amount}`,
`chat {text}`, `state`, `ping`.

Server → client: `joined {you, room, chat[], state}`, `state {st, you:{seat,hole}, legal?}`,
`ev {ev:[…]}` (the engine's own events: act / street / showdown / uncontested / end),
`chat {m}`, `sys {text}`, `queued`, `err`, `pong`.

Rules of the wire:

* `state` is public: seat names, stacks, fold/all-in flags, the board, the pot, whose turn, the deadline.
  **Hole cards are only ever sent to their owner**, unless the engine has already gone to showdown.
* `legal` (call / check / raise bounds) is attached only for the seat that is to act.
* One socket per seat: a second tab with the same token takes the seat and the old socket is closed with
  code 4001, which the client shows as "your seat is open in another window".
* A human gets `HUMAN_CLOCK` (10 s) to act. Then the server plays the hand **straight, not suicidal**:
  free check first, otherwise call if the call is at most `min(34% of stack, 90% of pot)`, otherwise fold.
  It says "ran out of time" in the thread so nobody wonders why their chips moved. A dropped socket folds
  rather than freezing the table.

## Starting a game

The page opens on a **blank room**: felt, one gold chip in the middle, nothing else. Tapping the chip opens
the start sheet — name, **Play bots**, **Play with people**. No room code, no join step.

* Bots: private table, first hand in ~1 s.
* People: the shared table opens a **40 second window** (`gate`) so other people can take a seat before
  the first deal — the header counts down, and the chips offer **Invite** (copies the page link) and
  **Deal now**. The window only exists before the room's first hand; later joiners are seated as usual
  (or queued if every seat is mid-hand).
* When the last human leaves, the public room clears itself after ~6 s, so the next group always starts
  from a blank room with a fresh 40 second window.

## Seats and joining

* A joiner takes a bot seat that is **not in the current hand**. If every empty seat is mid-hand they are
  queued (`queued`), shown "waiting for a seat", and seated automatically when that hand ends.
* Leaving mid-hand keeps the seat until the hand ends, then the seat turns back into a bot.
* Tokens live in `localStorage`; a reconnect within the hand reclaims the same seat with the same cards.
* `mode:'solo'` creates a private room keyed by token — the "play bots" button. Nobody can join it.

## Testing it

`node tests/sim.js [seconds]` boots the server on a test port and sits six real sockets down: fast players,
slow players, chat, two reconnects. `SIM_PLAYERS=4 SIM_CLOCK=800 node tests/sim.js 120` mixes humans with
bots and runs the clock hot. It fails on any of: hole cards on the wire, a seat acting twice in a row,
legal moves sent to the wrong seat, chips disappearing inside a hand, a street with the wrong number of
cards, a duplicate card, a deal gap over 20 s, or a single engine error.

Bugs this harness caught that eyeballing did not:

* `core.js` carries the browser's sound module, and the server's vm sandbox had no `setTimeout` — the first
  big pot threw `setTimeout is not defined` mid-hand and the table went silent. All `Snd` methods are now
  stubbed before the first act.
* a busted seat left the engine refusing to deal (`live < 2`) and killing `running`, so a long session went
  dead for good. Broke seats are now topped up before every hand.
* a stale raise was rejected as an error; it is now clamped into the live range, and a stale check becomes
  a fold, so a player one beat behind still gets to act.

## Wallet seam (for the iNwe handover, not built)

Chips are dummy and unlimited; a busted seat is simply refilled to the starting stack. Every hand end
calls `Room.onSettle(deltas)` with `[{seat, name, kind, delta, stack}]`. That is the single place a real
wallet would be debited or credited — the engine never touches money, and no other code path invents or
destroys chips. Wire it there, keep the ledger outside the game process, and disable the stack refill
(`sit()`'s `s.stack <= 0` top-up) when settlement is real.
