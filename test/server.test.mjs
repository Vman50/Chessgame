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

// --- economy: starting credits, unlock, demo purchase, daily bonus
const auth = (t) => ({ authorization: `Bearer ${t}`, 'content-type': 'application/json' });
const me = async (t) => (await fetch(base + '/api/me', { headers: auth(t) }).then((r) => r.json())).user.wallet;
let wal = await me(bob.token);
assert.ok(wal.owned.includes('reinforce') && !wal.owned.includes('shield'));
const bobStart = wal.credits;
assert.ok(bobStart >= 100);
assert.ok((await post('/api/abilities/meteor/unlock', {}, bob.token)).error, 'premium ability needs pass');
assert.ok((await post('/api/abilities/teleport/unlock', {}, bob.token)).error, 'too expensive');
const ul = await post('/api/abilities/shield/unlock', {}, bob.token);
assert.equal(ul.wallet.credits, bobStart - 60); assert.ok(ul.wallet.owned.includes('shield'));
const daily = await post('/api/daily', {}, bob.token);
assert.equal(daily.amount, 25);
assert.ok((await post('/api/daily', {}, bob.token)).error, 'daily only once');
const co = await post('/api/checkout', { product: 'arena_pass' }, bob.token);
assert.ok(co.demo && co.id);
const conf = await post(`/api/purchases/${co.id}/demo-confirm`, {}, bob.token);
assert.equal(conf.wallet.premium, true); assert.ok(conf.wallet.owned.includes('meteor'));
await post(`/api/purchases/${co.id}/demo-confirm`, {}, bob.token);
assert.equal((await me(bob.token)).credits, bobStart - 60 + 25 + 1000, 'purchase fulfilled exactly once');
assert.ok((await post('/api/checkout', { product: 'arena_pass' }, bob.token)).error, 'pass only once');
assert.equal((await fetch(base + '/api/stripe/webhook', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 400);
console.log('✓ credits, unlocks, daily bonus, demo purchase, webhook rejects unsigned');

// --- chaos game over sockets: abilities charge credits, are validated, and are logged
const ch3 = await emit(A, 'challenge:create', { tc: '10+0', color: 'w', mode: 'chaos' });
const gch = once(A, 'game:start');
const id5 = (await emit(B, 'challenge:accept', { code: ch3.code })).id;
await gch;
const w5 = await emit(A, 'game:watch', { id: id5 }); await emit(B, 'game:watch', { id: id5 });
assert.equal(w5.state.mode, 'chaos'); assert.equal(w5.color, 'w');
const aliceBefore = (await me(alice.token)).credits;
assert.match((await emit(A, 'game:ability', { id: id5, ability: 'shield', targets: ['d1'] })).error, /not unlocked/);
assert.ok((await emit(A, 'game:ability', { id: id5, ability: 'reinforce', targets: ['e4'] })).error, 'occupied/invalid square rejected');
assert.equal((await me(alice.token)).credits, aliceBefore, 'no charge for invalid use');
const upd = once(B, 'game:update', (u) => u.move?.ability);
assert.ok((await emit(A, 'game:ability', { id: id5, ability: 'reinforce', targets: ['a3'] })).ok);
const u5 = (await upd).state;
assert.equal(u5.turn, 'b'); assert.equal(u5.moves.at(-1).kind, 'ability');
assert.equal((await me(alice.token)).credits, aliceBefore - 5);
// bob (premium) shields a piece as a free action, then still moves
assert.ok((await emit(B, 'game:ability', { id: id5, ability: 'shield', targets: ['e7'] })).ok);
assert.equal((await emit(B, 'game:ability', { id: id5, ability: 'meteor', targets: ['d5'] })).error !== undefined, true, 'one ability per turn');
const { state: s5 } = await emit(B, 'game:watch', { id: id5 });
assert.equal(s5.turn, 'b'); assert.ok(s5.chaos.effects.some((e) => e.type === 'shield' && e.square === 'e7'));
// play to 10+ plies then resign for rewards
const seq = [[B, 'e7', 'e5'], [A, 'e2', 'e4'], [B, 'd7', 'd5'], [A, 'd2', 'd4'], [B, 'c7', 'c5'], [A, 'c2', 'c4'], [B, 'a7', 'a5'], [A, 'h2', 'h4'], [B, 'h7', 'h5']];
for (const [sk, from, to] of seq) { const r = await emit(sk, 'game:move', { id: id5, from, to }); assert.ok(r.ok, `${from}-${to}: ${r.error}`); }
const end5 = once(A, 'game:update', (u) => u.state.result);
A.emit('game:resign', { id: id5 });
const e5 = (await end5).state;
assert.equal(e5.result.result, '0-1'); assert.equal(e5.rewards.w, 15); assert.equal(e5.rewards.b, 60, 'premium doubles 30');
const arch5 = await get(`/api/games/${id5}`);
assert.ok(arch5.live || Array.isArray(arch5.game.log));
assert.ok((await get('/api/leaderboard/chaos')).players.length === 0, 'casual chaos game is unrated');
console.log('✓ chaos game: ability validation, charging, free actions, rewards', e5.rewards);

// --- bot win rewards are capped per day
let total = 0;
for (let i = 0; i < 5; i++) total += (await post('/api/botgame', { pgn: '1. e4 *', result: '1-0', reason: 'checkmate', botName: 'Gus', botId: 'expert', color: 'w' }, alice.token)).earned;
assert.equal(total, 60);
console.log('✓ bot rewards capped at 60/day');

for (const s of [A, B, G]) s.close();
http.close(); console.log('All server tests passed'); process.exit(0);
