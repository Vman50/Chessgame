# ♞ Chess Arena

A complete chess website: play bots, play people in real time, and climb a ranked ladder.

## Features
- **6 bots** (≈250 → ≈2000), running in your browser in a Web Worker: Randy, Pip, Rook-ie, Knightly, Bishop Bot, Grandmaster Gus. Takebacks, hints, per-bot win records.
- **Real-time multiplayer** (Socket.IO): quick pairing by time control (bullet / blitz / rapid), rating-based matchmaking, private challenge links, spectating live games, in-game chat, draw offers, resign/abort, rematch (colors swap), automatic reconnect to your game.
- **Server-authoritative rules & clocks**: every move is validated by chess.js on the server; clocks with increment; flagging, with draw if the opponent can't mate; checkmate, stalemate, threefold repetition, 50-move rule, insufficient material.
- **Ranking**: accounts, Elo ratings per category (bullet/blitz/rapid; provisional K=40 for the first 20 games), tiers (Bronze → Grandmaster), global rank, peak rating, leaderboards.
- **Profiles & archive**: game history with rating deltas, replay viewer (keyboard ← →), PGN copy/download. Bot games are saved to your history (unrated).
- Guests can play casual games without signing up.
- **Pass & play**: two people on one device, classic or Chaos (all abilities free).

## ⚡ Chaos mode, credits & shop
- **Credits** 🪙: 100 to start, +10 per finished game (10+ moves), +15 for a win / +5 for a draw, +5 extra in Chaos, +25 daily bonus, and 1–20 for beating bots (capped at 60/day).
- **Chaos mode** (online, against bots or friends) with its own rating ladder. Spend credits on up to 3 abilities per game:

| Ability | Tier | Unlock | Per use | Effect |
|---|---|---|---|---|
| 🪖 Reinforcements | common | free | 5 | drop a pawn on your 2nd/3rd rank |
| 🛡️ Shield | common | 60 | 8 | piece can't be captured for 2 enemy turns (free action) |
| 🎯 Sniper Bishop | rare | 150 | 20 | bishop shoots any enemy piece on its diagonals, through blockers |
| ❄️ Freeze | rare | 120 | 12 | enemy piece can't move next turn (free action) |
| 🔄 Swap | rare | 100 | 12 | swap two of your pieces |
| 🌀 Teleport | epic | 250 | 25 | move a piece anywhere in your half |
| ⚡ Double Move | epic | 300 | 30 | move twice (free action) |
| 🧟 Necromancy | epic | 350 | 35 | revive your best captured piece |
| 👑 Royal Decree | legendary | Arena Pass | 40 | promote a pawn on the spot |
| ☄️ Meteor Strike | legendary | Arena Pass | 50 | wipe out a 3×3 area |

- **Shop**: credit packs ($0.99 / $2.99 / $7.99) and the **Arena Pass** ($4.99: legendary abilities, 2× credit earnings, gold name, 1000 credits).
- **Payments**: without configuration the shop runs in **demo mode** (simulated checkout, no money moves). For real payments set `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`, and point a Stripe webhook for `checkout.session.completed` at `/api/stripe/webhook`. Set `DISABLE_DEMO_PAYMENTS=1` to turn the shop off entirely.

## Run
```bash
npm install
npm start            # http://localhost:3000   (PORT=8080 npm start to change)
npm test             # engine tests + server end-to-end tests
```
Requires Node 22+ (uses the built-in `node:sqlite`). Data is stored in `data/chess.db` (override with `DB_FILE`).

## Layout
```
server/index.js    HTTP API + Socket.IO (auth, matchmaking, challenges, games)
server/game.js     live game: rules, clocks, draw offers, flagging
server/rating.js   Elo, time-control categories, rank tiers
server/db.js       SQLite schema & queries
public/js/app.js   single-page app (lobby, game, bots, leaderboard, profile, auth)
public/js/board.js chessboard (drag & drop / click, promotion picker)
public/js/abilities.js Chaos-mode rules (shared by server and browser)
server/economy.js  credits, unlocks, rewards, purchases
server/payments.js Stripe Checkout / demo checkout
public/js/engine.js bot engine (alpha-beta, quiescence, PST eval, opening book)
public/js/bot-worker.js runs the engine off the main thread
```

## GitHub Pages (offline version)
`docs/` holds a static build that runs with no server: **bots, pass & play (two players on one device), and Chaos abilities**, with credits and unlocks saved in the browser's localStorage. Online matchmaking, accounts, ratings, the leaderboard and purchases need the Node server.

- Live at **https://vman50.github.io/Chessgame/** once Pages is enabled: *Settings → Pages → Build and deployment → Deploy from a branch → `main` / `/docs`*.
- After changing anything in `public/`, rebuild with `npm run build:pages` and commit `docs/`.

## Deploying the full site
It's a single Node process with no external services, so it runs anywhere Node 22 runs (Render, Railway, Fly.io, a VPS). Mount a persistent disk at `data/` so accounts and ratings survive restarts. Put it behind HTTPS in production.
