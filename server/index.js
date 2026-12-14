// Chess Arena server: REST API (accounts, leaderboard, profiles, game archive) + Socket.IO (matchmaking, live games)
import express from 'express';
import { createServer } from 'node:http';
import { Server } from 'socket.io';
import { scryptSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import * as db from './db.js';
import { Game, newId } from './game.js';
import { elo, tierOf, TIERS, TIME_CONTROLS, CATEGORIES, categoryOf } from './rating.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const app = express();
const http = createServer(app);
const io = new Server(http);
app.use(express.json({ limit: '200kb' }));
app.use(express.static(root + 'public'));
app.use('/vendor/chess.js', express.static(root + 'node_modules/chess.js/dist/esm/chess.js'));

// ---------- auth ----------
const hash = (pw, salt) => scryptSync(pw, salt, 64).toString('hex');
const USERNAME_RE = /^[A-Za-z0-9_-]{3,20}$/;
function issueSession(userId) {
  const token = randomBytes(24).toString('base64url');
  db.createSession(token, userId);
  return token;
}
function authUser(req) {
  const token = req.get('authorization')?.replace(/^Bearer /, '');
  const id = token && db.sessionUser(token);
  return id ? db.getUserById(id) : null;
}
function userPayload(u) {
  const ratings = db.getRatings(u.id);
  for (const r of Object.values(ratings)) {
    r.tier = tierOf(r.rating);
    r.rank = r.games > 0 ? db.rankOf(r.category, r.rating) : null;
  }
  return { id: u.id, username: u.username, createdAt: u.created_at, ratings };
}

app.post('/api/register', (req, res) => {
  const { username, password } = req.body || {};
  if (!USERNAME_RE.test(username || '')) return res.status(400).json({ error: 'Username must be 3–20 letters, digits, _ or -' });
  if (/^guest/i.test(username)) return res.status(400).json({ error: 'That username is reserved' });
  if (typeof password !== 'string' || password.length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters' });
  if (db.getUserByName(username)) return res.status(409).json({ error: 'Username already taken' });
  const salt = randomBytes(16).toString('hex');
  const id = db.createUser(username, hash(password, salt), salt);
  res.json({ token: issueSession(id), user: userPayload(db.getUserById(id)) });
});
app.post('/api/login', (req, res) => {
  const { username, password } = req.body || {};
  const u = username && db.getUserByName(String(username));
  const ok = u && typeof password === 'string' &&
    timingSafeEqual(Buffer.from(hash(password, u.salt), 'hex'), Buffer.from(u.pass_hash, 'hex'));
  if (!ok) return res.status(401).json({ error: 'Wrong username or password' });
  res.json({ token: issueSession(u.id), user: userPayload(u) });
});
app.post('/api/logout', (req, res) => {
  const token = req.get('authorization')?.replace(/^Bearer /, '');
  if (token) db.deleteSession(token);
  res.json({ ok: true });
});
app.get('/api/me', (req, res) => {
  const u = authUser(req);
  res.json({ user: u ? userPayload(u) : null });
});

// ---------- public data ----------
app.get('/api/meta', (_req, res) => res.json({ timeControls: Object.keys(TIME_CONTROLS).map((tc) => ({ tc, category: categoryOf(tc) })), tiers: TIERS, categories: CATEGORIES }));
app.get('/api/leaderboard/:cat', (req, res) => {
  if (!CATEGORIES.includes(req.params.cat)) return res.status(404).json({ error: 'Unknown category' });
  res.json({ players: db.leaderboard(req.params.cat).map((p, i) => ({ rank: i + 1, ...p, tier: tierOf(p.rating) })) });
});
app.get('/api/users/:name', (req, res) => {
  const u = db.getUserByName(req.params.name);
  if (!u) return res.status(404).json({ error: 'No such player' });
  const online = [...sockets.values()].some((s) => s.userId === u.id);
  res.json({ user: { ...userPayload(u), online }, games: db.userGames(u.id, 50) });
});
app.get('/api/games/:id', (req, res) => {
  const live = games.get(req.params.id);
  if (live) return res.json({ live: true, game: live.publicState() });
  const g = db.getGame(req.params.id);
  if (!g) return res.status(404).json({ error: 'Game not found' });
  res.json({ live: false, game: g });
});
app.get('/api/live', (_req, res) => res.json({ games: liveList(), stats: { ...db.siteStats(), online: io.engine.clientsCount, playing: games.size } }));
// Bot games are played in the browser; logged-in users can archive them (always unrated).
app.post('/api/botgame', (req, res) => {
  const u = authUser(req);
  if (!u) return res.status(401).json({ error: 'Log in to save bot games' });
  const { pgn, result, reason, botName, color } = req.body || {};
  if (typeof pgn !== 'string' || !['1-0', '0-1', '1/2-1/2'].includes(result)) return res.status(400).json({ error: 'Bad game' });
  const bot = `🤖 ${String(botName || 'Bot').slice(0, 30)}`;
  const id = newId();
  const now = Date.now();
  db.saveGame({ id, white_id: color === 'w' ? u.id : null, black_id: color === 'b' ? u.id : null,
    white_name: color === 'w' ? u.username : bot, black_name: color === 'b' ? u.username : bot,
    result, reason: String(reason || '').slice(0, 60), time_control: 'bot', rated: false, pgn: pgn.slice(0, 100_000), started_at: now, ended_at: now });
  res.json({ id });
});
app.get('*splat', (_req, res) => res.sendFile(root + 'public/index.html'));

// ---------- realtime ----------
const games = new Map();          // id -> Game (live only; removed some time after the end)
const sockets = new Map();        // socket.id -> { key, userId, name }
const queue = new Map();          // `${tc}|${rated}` -> [{ socketId, key, ... }]
const challenges = new Map();     // code -> { tc, rated, color, creator, createdAt }

function liveList() {
  return [...games.values()].filter((g) => !g.result).slice(0, 30).map((g) => ({
    id: g.id, tc: g.tc, rated: g.rated, white: g.white.name, black: g.black.name,
    whiteRating: g.white.rating, blackRating: g.black.rating, moves: g.ply,
  }));
}
const broadcastLobby = () => io.to('lobby').emit('lobby', { games: liveList(), online: io.engine.clientsCount, playing: games.size });

function identity(socket) {
  const { token, guestId } = socket.handshake.auth || {};
  const uid = token && db.sessionUser(token);
  if (uid) { const u = db.getUserById(uid); return { key: `u${u.id}`, userId: u.id, name: u.username }; }
  const gid = typeof guestId === 'string' && /^[A-Za-z0-9_-]{6,32}$/.test(guestId) ? guestId : newId(10);
  return { key: `g${gid}`, userId: null, name: `Guest-${gid.slice(0, 5)}` };
}
const keySockets = (key) => [...sockets.entries()].filter(([, s]) => s.key === key).map(([id]) => id);

function startGame(a, b, tc, rated, colorPref) {
  // colorPref is from a's perspective: 'w' | 'b' | 'random'
  const aWhite = colorPref === 'w' ? true : colorPref === 'b' ? false : Math.random() < 0.5;
  const seat = (p) => ({ key: p.key, userId: p.userId, name: p.name,
    rating: p.userId ? db.getRating(p.userId, categoryOf(tc)).rating : null });
  const g = new Game({
    white: seat(aWhite ? a : b), black: seat(aWhite ? b : a), tc, rated: rated && !!a.userId && !!b.userId,
    onUpdate: (game, move) => io.to(`game:${game.id}`).emit('game:update', { state: game.publicState(), move }),
    onEnd: endGame,
  });
  games.set(g.id, g);
  for (const p of [a, b]) for (const sid of keySockets(p.key)) io.to(sid).emit('game:start', { id: g.id });
  broadcastLobby();
  return g;
}

function endGame(g) {
  const { result, reason } = g.result;
  const out = { white_delta: null, black_delta: null };
  if (result !== '*') {
    if (g.rated) {
      const cat = g.category;
      const wr = db.getRating(g.white.userId, cat), br = db.getRating(g.black.userId, cat);
      const score = result === '1-0' ? 1 : result === '0-1' ? 0 : 0.5;
      const [nw, nb] = elo(wr, br, score);
      db.applyRating(g.white.userId, cat, nw, score);
      db.applyRating(g.black.userId, cat, nb, 1 - score);
      out.white_delta = nw - wr.rating; out.black_delta = nb - br.rating;
      g.ratingChange = { w: out.white_delta, b: out.black_delta, wNew: nw, bNew: nb };
    }
    db.saveGame({ id: g.id, white_id: g.white.userId, black_id: g.black.userId, white_name: g.white.name, black_name: g.black.name,
      white_rating: g.white.rating, black_rating: g.black.rating, ...out, result, reason, time_control: g.tc,
      category: g.category, rated: g.rated, pgn: g.pgn(), started_at: g.startedAt, ended_at: g.endedAt });
  }
  io.to(`game:${g.id}`).emit('game:update', { state: { ...g.publicState(), ratingChange: g.ratingChange || null } });
  broadcastLobby();
  setTimeout(() => { games.delete(g.id); }, 10 * 60_000); // keep around for rematch/spectators
}

io.on('connection', (socket) => {
  const me = identity(socket);
  sockets.set(socket.id, me);
  socket.emit('hello', { name: me.name, guest: !me.userId, key: me.key });
  socket.join('lobby');
  broadcastLobby();
  // Reconnect the user to any live game they're in
  const active = [...games.values()].find((g) => !g.result && g.colorOf(me.key));
  if (active) socket.emit('game:active', { id: active.id });

  const leaveQueues = () => {
    for (const [k, list] of queue) queue.set(k, list.filter((e) => e.key !== me.key));
    socket.emit('queue:status', { searching: false });
  };

  socket.on('queue:join', ({ tc, rated } = {}) => {
    if (!TIME_CONTROLS[tc]) return socket.emit('toast', 'Unknown time control');
    if (rated && !me.userId) return socket.emit('toast', 'Log in to play rated games');
    if ([...games.values()].some((g) => !g.result && g.colorOf(me.key))) return socket.emit('toast', 'Finish your current game first');
    leaveQueues();
    const qk = `${tc}|${!!rated}`;
    const list = queue.get(qk) || [];
    const myRating = me.userId ? db.getRating(me.userId, categoryOf(tc)).rating : 1200;
    // Pick the waiting player closest in rating (window grows with wait time)
    let best = null, bestDiff = Infinity;
    for (const e of list) {
      if (e.key === me.key) continue;
      const diff = Math.abs(e.rating - myRating);
      const window = 200 + (Date.now() - e.since) / 100; // +100 per 10s
      if (diff <= window && diff < bestDiff) { best = e; bestDiff = diff; }
    }
    if (best) {
      queue.set(qk, list.filter((e) => e !== best));
      io.to(best.socketId).emit('queue:status', { searching: false });
      startGame(best, me, tc, !!rated, 'random');
    } else {
      list.push({ ...me, socketId: socket.id, rating: myRating, since: Date.now() });
      queue.set(qk, list);
      socket.emit('queue:status', { searching: true, tc, rated: !!rated });
    }
  });
  socket.on('queue:leave', leaveQueues);

  socket.on('challenge:create', ({ tc, rated, color } = {}, ack) => {
    if (!TIME_CONTROLS[tc]) return ack?.({ error: 'Unknown time control' });
    if (rated && !me.userId) return ack?.({ error: 'Log in to create rated challenges' });
    const code = newId(6);
    challenges.set(code, { tc, rated: !!rated, color: ['w', 'b'].includes(color) ? color : 'random', creator: { ...me }, createdAt: Date.now() });
    ack?.({ code });
  });
  socket.on('challenge:info', ({ code } = {}, ack) => {
    const c = challenges.get(code);
    ack?.(c ? { tc: c.tc, rated: c.rated, color: c.color, creator: c.creator.name, mine: c.creator.key === me.key } : { error: 'Challenge not found or expired' });
  });
  socket.on('challenge:cancel', ({ code } = {}) => {
    if (challenges.get(code)?.creator.key === me.key) challenges.delete(code);
  });
  socket.on('challenge:accept', ({ code } = {}, ack) => {
    const c = challenges.get(code);
    if (!c) return ack?.({ error: 'Challenge not found or expired' });
    if (c.creator.key === me.key) return ack?.({ error: 'You cannot accept your own challenge' });
    if (c.rated && !me.userId) return ack?.({ error: 'Log in to accept a rated challenge' });
    if (!keySockets(c.creator.key).length) return ack?.({ error: 'The challenger is offline' });
    challenges.delete(code);
    const g = startGame(c.creator, me, c.tc, c.rated, c.color);
    ack?.({ id: g.id });
  });

  socket.on('game:watch', ({ id } = {}, ack) => {
    const g = games.get(id);
    if (!g) return ack?.({ error: 'not live' });
    socket.join(`game:${id}`);
    ack?.({ state: { ...g.publicState(), ratingChange: g.ratingChange || null }, color: g.colorOf(me.key) });
  });
  socket.on('game:unwatch', ({ id } = {}) => socket.leave(`game:${id}`));
  socket.on('game:move', ({ id, from, to, promotion } = {}, ack) => {
    const g = games.get(id);
    const err = g ? g.move(me.key, { from, to, promotion }) : 'Game not found';
    ack?.(err ? { error: err, state: g?.publicState() } : { ok: true });
  });
  socket.on('game:resign', ({ id } = {}) => games.get(id)?.resign(me.key));
  socket.on('game:draw', ({ id } = {}) => games.get(id)?.offerDraw(me.key));
  socket.on('game:decline', ({ id } = {}) => games.get(id)?.declineDraw(me.key));
  socket.on('game:flag', ({ id } = {}) => games.get(id)?.checkFlag());
  socket.on('game:chat', ({ id, text } = {}) => {
    const g = games.get(id);
    if (!g || typeof text !== 'string' || !text.trim()) return;
    const color = g.colorOf(me.key);
    const msg = { from: me.name, color, text: text.trim().slice(0, 200), at: Date.now() };
    g.chat.push(msg);
    if (g.chat.length > 200) g.chat.shift();
    io.to(`game:${id}`).emit('game:chat', msg);
  });
  socket.on('game:rematch', ({ id } = {}) => {
    const g = games.get(id);
    const color = g?.colorOf(me.key);
    if (!g || !g.result || !color || g.rematched) return;
    g.rematch.add(color);
    if (g.rematch.size === 2) {
      g.rematched = true;
      // swap colors: old black becomes white
      const toP = (s) => ({ key: s.key, userId: s.userId, name: s.name });
      startGame(toP(g.black), toP(g.white), g.tc, g.rated, 'w');
    } else io.to(`game:${id}`).emit('game:update', { state: { ...g.publicState(), ratingChange: g.ratingChange || null } });
  });

  socket.on('disconnect', () => {
    sockets.delete(socket.id);
    if (!keySockets(me.key).length) {
      for (const [k, list] of queue) queue.set(k, list.filter((e) => e.key !== me.key));
      for (const [code, c] of challenges) if (c.creator.key === me.key) challenges.delete(code);
    }
    broadcastLobby();
  });
});

// Expire stale challenges
setInterval(() => { for (const [code, c] of challenges) if (Date.now() - c.createdAt > 30 * 60_000) challenges.delete(code); }, 60_000).unref();

const PORT = Number(process.env.PORT) || 3000;
http.listen(PORT, () => console.log(`♞ Chess Arena running at http://localhost:${PORT}`));
export { http };
