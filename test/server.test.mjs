// End-to-end server test: accounts, matchmaking, rated game, Elo update, leaderboard, archive, challenge links, clocks.
import assert from 'node:assert/strict';
import { io } from 'socket.io-client';
process.env.DB_FILE = ':memory:';
process.env.PORT = '3999';
const { http } = await import('../server/index.js');
const base = 'http://localhost:3999';
const post = (p, body, token) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) }).then((r) => r.json());
const get = (p) => fetch(base + p).then((r) => r.json());
const once = (s, ev, pred = () => true) => new Promise((res) => { const h = (d) => { if (pred(d)) { s.off(ev, h); res(d); } }; s.on(ev, h); });
const emit = (s, ev, d) => new Promise((res) => s.emit(ev, d, res));

const alice = await post('/api/register', { username: 'alice', password: 'secret1' });
const bob = await post('/api/register', { username: 'bob', password: 'secret2' });
assert.ok(alice.token && bob.token, 'register');
assert.equal((await post('/api/register', { username: 'ALICE', password: 'secret1' })).error, 'Username already taken');
assert.ok((await post('/api/login', { username: 'alice', password: 'wrong' })).error);
assert.ok((await post('/api/login', { username: 'alice', password: 'secret1' })).token);

const A = io(base, { auth: { token: alice.token } }), B = io(base, { auth: { token: bob.token } });
await Promise.all([once(A, 'hello'), once(B, 'hello')]);

// --- rated matchmaking + fool's mate
const startA = once(A, 'game:start'), startB = once(B, 'game:start');
A.emit('queue:join', { tc: '3+0', rated: true });
await once(A, 'queue:status', (s) => s.searching);
B.emit('queue:join', { tc: '3+0', rated: true });
const { id } = await startA; assert.equal((await startB).id, id);
const wa = await emit(A, 'game:watch', { id }); const wb = await emit(B, 'game:watch', { id });
const [W, Bk] = wa.color === 'w' ? [A, B] : [B, A];
assert.notEqual(wa.color, wb.color);
assert.equal((await emit(Bk, 'game:move', { id, from: 'e7', to: 'e5' })).error, 'Not your turn');
assert.equal((await emit(W, 'game:move', { id, from: 'e2', to: 'e5' })).error, 'Illegal move');
for (const [s, from, to] of [[W, 'f2', 'f3'], [Bk, 'e7', 'e5'], [W, 'g2', 'g4']]) assert.ok((await emit(s, 'game:move', { id, from, to })).ok);
const ended = once(A, 'game:update', (u) => u.state.result);
assert.ok((await emit(Bk, 'game:move', { id, from: 'd8', to: 'h4' })).ok);
const fin = (await ended).state;
assert.equal(fin.result.result, '0-1'); assert.equal(fin.result.reason, 'checkmate');
assert.ok(fin.ratingChange.b > 0 && fin.ratingChange.w < 0, 'elo moved');
console.log('✓ rated game, checkmate, rating change', fin.ratingChange);

const lb = await get('/api/leaderboard/blitz');
assert.equal(lb.players.length, 2); assert.ok(lb.players[0].rating > 1200);
const winner = lb.players[0].username;
const prof = await get(`/api/users/${winner}`);
assert.equal(prof.games.length, 1); assert.equal(prof.user.ratings.blitz.wins, 1); assert.equal(prof.user.ratings.blitz.rank, 1);
const arch = await get(`/api/games/${id}`);
assert.ok(arch.live === true || arch.game.pgn.includes('Qh4#'));
console.log('✓ leaderboard, profile, archive');

// --- rematch (colors swap)
const reA = once(A, 'game:start'); A.emit('game:rematch', { id }); B.emit('game:rematch', { id });
const { id: id2 } = await reA;
const r2 = await emit(A, 'game:watch', { id: id2 });
assert.notEqual(r2.color, wa.color, 'colors swapped');
// abort before both moved: no rating change, not archived
const ab = once(A, 'game:update', (u) => u.state.result);
A.emit('game:resign', { id: id2 });
assert.equal((await ab).state.result.result, '*');
console.log('✓ rematch with swapped colors, abort');

// --- draw by agreement in a casual challenge game with a guest
const G = io(base, { auth: { guestId: 'guestABCDEF' } }); await once(G, 'hello');
const ch = await emit(A, 'challenge:create', { tc: '1+0', color: 'w' });
assert.ok(ch.code);
assert.ok((await emit(G, 'challenge:info', { code: ch.code })).creator === 'alice');
const gs = once(G, 'game:start');
const acc = await emit(G, 'challenge:accept', { code: ch.code });
const id3 = acc.id; assert.equal((await gs).id, id3);
await emit(A, 'game:watch', { id: id3 }); await emit(G, 'game:watch', { id: id3 });
await emit(A, 'game:move', { id: id3, from: 'e2', to: 'e4' });
await emit(G, 'game:move', { id: id3, from: 'e7', to: 'e5' });
A.emit('game:draw', { id: id3 });
await once(G, 'game:update', (u) => u.state.drawOffer === 'w');
const dr = once(A, 'game:update', (u) => u.state.result);
G.emit('game:draw', { id: id3 });
const d = (await dr).state;
assert.equal(d.result.result, '1/2-1/2'); assert.equal(d.rated, false);
console.log('✓ challenge link vs guest, draw by agreement');

// --- guests cannot queue rated
const t = once(G, 'toast'); G.emit('queue:join', { tc: '1+0', rated: true });
assert.match(await t, /Log in/);

// --- timeout with a fast clock: patch base time via a tiny 1+0 game and fake the clock
const ch2 = await emit(A, 'challenge:create', { tc: '1+0', color: 'w' });
const id4 = (await emit(B, 'challenge:accept', { code: ch2.code })).id;
await emit(A, 'game:move', { id: id4, from: 'e2', to: 'e4' });
await emit(B, 'game:move', { id: id4, from: 'e7', to: 'e5' });
const { state: s4 } = await emit(A, 'game:watch', { id: id4 });
assert.equal(s4.clockRunning, true);
assert.ok(s4.clock.w <= 60000 && s4.clock.w > 59000);
console.log('✓ clocks start after both first moves');

// --- flag: white runs out of time
const { Game } = await import('../server/game.js');
const flagged = await new Promise((resolve) => {
  const g = new Game({ white: { key: 'x', name: 'x' }, black: { key: 'y', name: 'y' }, tc: '1+0', rated: false, onUpdate() {}, onEnd: resolve });
  g.move('x', { from: 'e2', to: 'e4' }); g.move('y', { from: 'e7', to: 'e5' });
  g.clock.w = 50; g.armTimer();
});
assert.equal(flagged.result.result, '0-1'); assert.equal(flagged.result.reason, 'timeout');
console.log('✓ flag on timeout');

for (const s of [A, B, G]) s.close();
http.close(); console.log('All server tests passed'); process.exit(0);
