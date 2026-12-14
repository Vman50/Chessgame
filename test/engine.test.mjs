// Run with: node test/engine.test.mjs
import { Chess } from 'chess.js';
import { BOTS, chooseMove, bookSize } from '../public/js/engine.js';

let failures = 0;
const check = (cond, msg) => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${msg}`);
  if (!cond) failures++;
};
const ids = BOTS.map((b) => b.id);
const SEARCH_BOTS = ['intermediate', 'advanced', 'expert'];

const MIDDLEGAMES = [
  'r1bq1rk1/ppp2ppp/2np1n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 0 7',
  'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1', // Kiwipete
  'r2q1rk1/pp2bppp/2n1pn2/3p4/3P1B2/2NBPN2/PP3PPP/R2Q1RK1 b - - 0 9',
  'r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10',
];

/** Run a bot and verify the move is legal and the board is untouched. Returns the move. */
function legalMove(fen, botId, opts) {
  const c = fen ? new Chess(fen) : new Chess();
  const before = c.fen();
  const m = chooseMove(c, botId, opts);
  if (c.fen() !== before) throw new Error(`${botId} mutated the position`);
  if (!m) return null;
  const probe = new Chess(before);
  probe.move(m); // throws if illegal
  return m;
}

// 1. Roster
check(ids.join() === 'random,beginner,casual,intermediate,advanced,expert', 'BOTS roster in strength order');
check(BOTS.every((b, i) => i === 0 || b.rating > BOTS[i - 1].rating), 'BOTS ratings strictly increase');

// 2. Legality from the start position and middlegames
for (const id of ids) {
  let ok = true;
  try {
    for (const fen of [undefined, ...MIDDLEGAMES]) {
      const m = legalMove(fen, id, { timeMs: 300 });
      if (!m) ok = false;
    }
  } catch (e) { console.log('  ', String(e)); ok = false; }
  check(ok, `${id}: legal moves from start + ${MIDDLEGAMES.length} middlegames, position unchanged`);
}

// 3. Game over -> null
{
  const mated = new Chess('R5k1/5ppp/8/8/8/8/5PPP/6K1 b - - 0 1');
  check(chooseMove(mated, 'advanced') === null, 'returns null when the game is over (checkmate)');
  const stale = new Chess('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1');
  check(chooseMove(stale, 'random') === null, 'returns null when the game is over (stalemate)');
}

// 4. Mate in 1 (back rank) and mate in 1 that must avoid stalemate
for (const id of SEARCH_BOTS) {
  const m = legalMove('6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1', id, { timeMs: 500 });
  check(m && m.from === 'a1' && m.to === 'a8', `${id}: finds Ra8# (got ${m && m.from + m.to})`);
  const c = new Chess('7k/5Q2/6K1/8/8/8/8/8 w - - 0 1');
  c.move(legalMove(c.fen(), id, { timeMs: 500 }));
  check(c.isCheckmate(), `${id}: delivers mate and avoids stalemate in KQ vs K`);
  const cb = new Chess('r5k1/5ppp/8/8/8/8/5PPP/6K1 b - - 0 1'); // black to move: Ra1#
  cb.move(legalMove(cb.fen(), id, { timeMs: 500 }));
  check(cb.isCheckmate(), `${id}: finds mate in 1 as black`);
}

// 5. Faster mate preferred: Qh7# (mate in 1) exists alongside slower wins
for (const id of SEARCH_BOTS) {
  const c = new Chess('6k1/5p1p/6p1/8/8/8/1Q6/K1R5 w - - 0 1'); // Qb8# / Rc8# are mate in 1
  const mv = legalMove(c.fen(), id, { timeMs: 800 });
  c.move(mv);
  check(c.isCheckmate(), `${id}: prefers mate in 1 over slower wins (${mv.from}${mv.to})`);
}

// 6. Hanging queen
for (const id of SEARCH_BOTS) {
  const m = legalMove('4k3/8/8/3q4/8/8/8/3RK3 w - - 0 1', id, { timeMs: 500 });
  check(m.from === 'd1' && m.to === 'd5', `${id}: captures hanging queen (Rxd5)`);
  const m2 = legalMove('rnb1kbnr/pppp1ppp/8/4p3/4P2q/5N2/PPPP1PPP/RNBQKB1R w KQkq - 0 1', id, { timeMs: 500 });
  check(m2.from === 'f3' && m2.to === 'h4', `${id}: Nxh4 wins the queen`);
}

// 7. Promotion
for (const id of ids) {
  const m = legalMove('8/P6k/8/8/8/8/8/K7 w - - 0 1', id, { timeMs: 300 });
  const isPromo = m && m.from === 'a7' && m.to === 'a8' && 'qrbn'.includes(m.promotion);
  if (SEARCH_BOTS.includes(id) || id === 'advanced') check(isPromo && m.promotion === 'q', `${id}: promotes a7-a8=Q`);
  else check(!!m, `${id}: legal move in a promotion position (${m.from}${m.to}${m.promotion || ''})`);
}
{
  // promotion with capture + en passant + castling stay legal
  const m = legalMove('1r5k/P7/8/8/8/8/8/K7 w - - 0 1', 'advanced', { timeMs: 300 });
  check(m.promotion === 'q', `advanced: promotes (maybe with capture) ${m.from}${m.to}=${m.promotion}`);
  const ep = legalMove('rnbqkbnr/ppp1p1pp/8/3pPp2/8/8/PPPP1PPP/RNBQKBNR w KQkq f6 0 3', 'intermediate', { timeMs: 300 });
  check(!!ep, `en passant position handled (${ep.from}${ep.to})`);
}

// 8. Opening book (expert)
{
  const c = new Chess();
  check(bookSize(c) >= 40, `opening book has ${bookSize(c)} positions`);
  const m = chooseMove(c, 'expert');
  check(['e2e4', 'd2d4', 'c2c4', 'g1f3', 'b2b3'].includes(m.from + m.to), `expert plays a book move first (${m.from}${m.to})`);
}

// 9. Timing report
console.log('\nTimings (default budgets, book disabled for expert):');
const timingFens = [['start', undefined], ['italian', MIDDLEGAMES[0]], ['kiwipete', MIDDLEGAMES[1]], ['mid-3', MIDDLEGAMES[3]]];
for (const id of ids) {
  const row = timingFens.map(([name, fen]) => {
    const t = performance.now();
    legalMove(fen, id, { book: false });
    return `${name}: ${(performance.now() - t).toFixed(0)}ms`;
  });
  console.log(`  ${id.padEnd(13)} ${row.join('   ')}`);
}

// 10. Sanity match: advanced vs casual, 2 games (colours swapped)
console.log('\nMatch: advanced vs casual');
function playGame(whiteBot, blackBot, maxPlies = 120) {
  const c = new Chess();
  let plies = 0;
  while (!c.isGameOver() && plies < maxPlies) {
    const bot = c.turn() === 'w' ? whiteBot : blackBot;
    const m = chooseMove(c, bot, { timeMs: 250 });
    c.move(m);
    plies++;
  }
  let result;
  if (c.isCheckmate()) result = c.turn() === 'w' ? 'black' : 'white'; // side to move is mated
  else result = 'draw';
  return { result, plies, reason: c.isCheckmate() ? 'checkmate' : c.isGameOver() ? 'draw rule' : 'ply limit' };
}
let advancedLosses = 0, advancedPoints = 0;
for (const [w, b] of [['advanced', 'casual'], ['casual', 'advanced']]) {
  const g = playGame(w, b);
  const adv = g.result === 'draw' ? 0.5 : (g.result === 'white') === (w === 'advanced') ? 1 : 0;
  if (adv === 0) advancedLosses++;
  advancedPoints += adv;
  console.log(`  ${w} (white) vs ${b} (black): ${g.result} by ${g.reason} after ${g.plies} plies`);
}
check(advancedLosses === 0, `advanced did not lose (score ${advancedPoints}/2)`);

console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
