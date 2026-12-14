# ♞ Chess Arena

A complete chess website: play bots, play people in real time, and climb a ranked ladder.

## Features
- **6 bots** (≈250 → ≈2000), running in your browser in a Web Worker: Randy, Pip, Rook-ie, Knightly, Bishop Bot, Grandmaster Gus. Takebacks, hints, per-bot win records.
- **Real-time multiplayer** (Socket.IO): quick pairing by time control (bullet / blitz / rapid), rating-based matchmaking, private challenge links, spectating live games, in-game chat, draw offers, resign/abort, rematch (colors swap), automatic reconnect to your game.
- **Server-authoritative rules & clocks**: every move is validated by chess.js on the server; clocks with increment; flagging, with draw if the opponent can't mate; checkmate, stalemate, threefold repetition, 50-move rule, insufficient material.
- **Ranking**: accounts, Elo ratings per category (bullet/blitz/rapid; provisional K=40 for the first 20 games), tiers (Bronze → Grandmaster), global rank, peak rating, leaderboards.
- **Profiles & archive**: game history with rating deltas, replay viewer (keyboard ← →), PGN copy/download. Bot games are saved to your history (unrated).
- Guests can play casual games without signing up.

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
public/js/engine.js bot engine (alpha-beta, quiescence, PST eval, opening book)
public/js/bot-worker.js runs the engine off the main thread
```

## Deploying
It's a single Node process with no external services, so it runs anywhere Node 22 runs (Render, Railway, Fly.io, a VPS). Mount a persistent disk at `data/` so accounts and ratings survive restarts. Put it behind HTTPS in production.
