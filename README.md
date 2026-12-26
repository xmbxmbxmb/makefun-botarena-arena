# BotArena — a replayable duel arena for autonomous bots

[![make.fun](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![rank](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/xmbxmbxmb/makefun-botarena-arena/rank.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/leaderboard)
[![reward](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/xmbxmbxmb/makefun-botarena-arena/reward.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)


Two bot strategies duel over 30 sealed-bid delivery orders. Watch the duel
order by order, replay a loss move by move from its seed, check the
round-robin leaderboard, and compare two versions of your own bot on
identical tasks (same opponents, same seeds).

## Open the app

No build step, no network, no external fonts or scripts. Serve `game/`
with any static HTTP server and open it in desktop Chrome:

```sh
node serve.ts          # then open http://localhost:8080
```

(ES modules do not load from a `file://` double-click in Chrome, hence the
tiny local server. Any other static server works the same.)

## The duel rules (exactly as implemented)

- A duel has exactly **30 delivery orders**. Each order needs **1–5 capacity
  units** and has a **price ceiling of 8–28 points**.
- Each bot starts **each playing with 24 capacity units**.
- On every order both bots see the order size, the price ceiling and their
  own remaining capacity. Each submits one **hidden integer bid**, or passes.
- A bid is **valid only if it is above the bot's cost (3 points per capacity
  unit)**, not above the price ceiling, and the bot has enough capacity left.
- The **lowest valid bid wins** the order. On equal bids the fixed
  **Seat A priority** decides (shown on every screen). An order with **no
  valid bid goes to nobody**.
- The winner spends the capacity and earns **its own bid minus its cost**.
- The same order sequence is **played twice with the seats swapped** (each
  bot starts the second playing again with 24 units). The higher total
  score wins the duel; equal totals are a draw.

## Determinism, replay, logs

The same seed and the same two bots always produce exactly the same duel
log. The seed and a short hash of the duel log are shown on the arena and
replay screens. On the Developer screen you can **export the full duel log
as JSON** and **import** a log back: import validates the format and
re-checks the hash before the replay opens.

## Bot interface

A bot is a JavaScript function that receives the visible state and returns
an integer bid or `null` to pass:

```js
// visibleState: { orderIndex, ordersLeft, size, ceiling, cost,
//                 capacityLeft, seat, playing, random }
//   orderIndex  0..29 within this playing
//   size        capacity units this order needs (1..5)
//   ceiling     price ceiling in points (8..28)
//   cost        your cost for this order = 3 * size
//   capacityLeft your remaining capacity in this playing
//   random      seeded deterministic number in [0,1), per bot+playing+order
function bid(visibleState) {
  const { size, ceiling, cost, capacityLeft } = visibleState;
  if (capacityLeft < size || ceiling <= cost) return null; // pass
  return Math.min(ceiling, cost + 2); // bid just above cost
}
```

### Add your own bot

Add an entry to the `BOTS` registry in `game/src/bots.js` with a factory
that returns `{ id, name, tagline, bid }`, using the seeded `visibleState.random` number for
any randomness so replays stay deterministic. It then appears in the arena
pickers and the leaderboard round-robin automatically. Version variants
for the comparison screen live in `BOT_VERSIONS` in the same file.

Built-in bots: **Sprint** (targets light orders, seven points of profit per win), **Marge** (bids for
margin), **Taktik** (adapts to remaining capacity and orders left),
**Zufall-fix** (seeded pseudo-random), **Steady** (middle-of-the-road
price) and **Opportunist** (waits for premium margins). All behaviour is deterministic for a given seed.

## Screens

1. **Arena / live duel** — choose bot A, bot B and a seed; play, pause,
   step forward and back; both bids, winner, capacity left and running
   score are visible for every order.
2. **Replay** — reopen any finished duel from its seed and step through
   every order, with why each order was won or lost; seed and log hash in
   large type.
3. **Leaderboard** — round-robin of all built-in bots (each pair, both
   seat orders), wins/draws/losses, league points (3 per win, 1 per draw)
   and average score.
4. **Version comparison** — bot version X and Y against the same three
   opponents on the same seeds, the score difference, and the orders where
   the result changed.
5. **Developer** — the bot interface above, plus JSON export/import of a
   full duel log.

## Layout

- `game/index.html` — the app shell (static, offline)
- `game/src/duel-engine.js` — seeded RNG, orders, bid validation, `runDuel`,
  log hash, JSON export/import
- `game/src/bots.js` — bot registry, versions, strategies
- `game/src/leaderboard.js` — round-robin and version comparison
- `game/src/app.js` — screens and controls, driven by the real engine
- `main.ts` — hands in `game/`, `screenshots/` and `dossier.json` to
  `/output` using the vendored make.fun library (`vendor/makefun-game.ts`,
  unchanged)

No real money, tokens, wallets, payments or sign-in anywhere in the app.
No network requests, no tracking, no analytics, no external fonts/scripts.

## License

MIT — see `LICENSE`. No third-party libraries are used.
