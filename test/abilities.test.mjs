// Run with: node test/abilities.test.mjs
import { Chess } from 'chess.js';
import {
  ABILITIES, MAX_USES, createChaosState, legalMoves, gameStatus, makeMove,
  canUseAbility, targetOptions, useAbility, effectsView,
} from '../public/js/abilities.js';

let failures = 0;
const check = (cond, msg) => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${msg}`);
  if (!cond) failures++;
};
const setup = (fen) => ({ c: new Chess(fen), st: createChaosState() });
const use = (g, color, id, ...t) => useAbility(g.c, g.st, color, id, t);
const mv = (g, from, to, promotion) => makeMove(g.c, g.st, { from, to, promotion });
const has = (arr, ...xs) => xs.every((x) => arr.includes(x));
const fenLoads = (fen) => { try { new Chess(fen); return true; } catch { return false; } };
const KK = '4k3/8/8/8/8/8/8/4K3'; // bare kings helper prefix (ranks)

// ---- catalogue
{
  check(ABILITIES.map((a) => a.id).join() === 'reinforce,shield,sniper,freeze,swap,teleport,double,necro,decree,meteor', 'ability order');
  check(ABILITIES.filter((a) => a.premium).every((a) => a.unlock === null) && ABILITIES[0].unlock === 0, 'premium unlock is null, starter is free');
  check(MAX_USES === 3, 'MAX_USES is 3');
  const st = createChaosState();
  check(JSON.stringify(st) === '{"turn":0,"effects":[],"extraMove":null,"uses":{"w":0,"b":0},"lastUseTurn":{"w":-99,"b":-99}}', 'createChaosState shape');
}

// ---- generic rejections
{
  const g = setup('4k3/8/8/8/8/8/4P3/4K3 w - - 0 1');
  check(canUseAbility(g.c, g.st, 'b', 'reinforce') === 'Not your turn', 'wrong turn rejected');
  check(use(g, 'b', 'reinforce', 'a7').error, 'useAbility wrong turn error');
  check(canUseAbility(g.c, g.st, 'w', 'nope'), 'unknown ability rejected');
  check(canUseAbility(g.c, g.st, 'w', 'reinforce') === null, 'reinforce usable');
  g.st.uses.w = MAX_USES;
  check(/at most/.test(canUseAbility(g.c, g.st, 'w', 'reinforce')), 'MAX_USES rejected');
  check(use(g, 'w', 'reinforce', 'a2').error, 'useAbility MAX_USES error');
}
{
  // two abilities in one turn (free + free, free + ending)
  const g = setup('4k3/8/8/8/8/8/4P3/4K3 w - - 0 1');
  check(!use(g, 'w', 'shield', 'e2').error, 'shield used');
  check(canUseAbility(g.c, g.st, 'w', 'reinforce') === 'Only one ability per turn', 'second ability same turn rejected');
  check(use(g, 'w', 'reinforce', 'a2').error, 'useAbility second ability rejected');
  mv(g, 'e1', 'd1'); mv(g, 'e8', 'd8');
  check(canUseAbility(g.c, g.st, 'w', 'reinforce') === null, 'new turn allows ability again');
}

// ---- reinforce
{
  const g = setup('4k3/8/8/p7/8/8/8/4K3 w - - 0 1');
  const o = targetOptions(g.c, g.st, 'w', 'reinforce', []);
  check(o.length === 16 && o.includes('a2') && o.includes('h3') && !o.includes('a4') && !o.includes('a1'), 'reinforce white options ranks 2-3');
  check(targetOptions(g.c, g.st, 'w', 'reinforce', ['a2']).length === 0, 'no options after all picks');
  const r = use(g, 'w', 'reinforce', 'd3');
  check(!r.error && r.endsTurn && g.c.get('d3')?.type === 'p' && g.c.turn() === 'b' && g.st.turn === 1, 'reinforce places pawn, ends turn');
  check(fenLoads(r.fen) && g.st.uses.w === 1 && g.st.lastUseTurn.w === 0, 'reinforce bookkeeping');
  const o2 = targetOptions(g.c, g.st, 'b', 'reinforce', []);
  check(o2.length === 16 && o2.includes('a7') && o2.includes('h6') && !o2.includes('a5'), 'reinforce black options ranks 7,6');
  check(use(g, 'b', 'reinforce', 'a4').error, 'reinforce bad square rejected');
  const h = setup('4k3/8/8/8/8/8/3P4/4K3 w - - 0 1');
  check(use(h, 'w', 'reinforce', 'd2').error, 'reinforce on occupied square rejected');
  check(use(h, 'w', 'reinforce', 'a1').error, 'reinforce on rank 1 rejected');
}
{
  // reinforce may block a check
  const g = setup('4k3/8/8/8/8/4r3/8/4K3 w - - 0 1');
  check(use(g, 'w', 'reinforce', 'e2').error === undefined, 'reinforce blocks a rook check');
  const h = setup('4k3/8/8/8/8/8/8/r3K3 w - - 0 1');
  check(use(h, 'w', 'reinforce', 'e2').error, 'reinforce that does not resolve check is rejected');
}

// ---- shield
{
  const g = setup('4k3/8/8/3p4/8/8/3R4/4K3 w - - 0 1'); // white rook d2 (wait: pawn d5 black)
  check(has(targetOptions(g.c, g.st, 'w', 'shield', []), 'd2') && !targetOptions(g.c, g.st, 'w', 'shield', []).includes('e1'), 'shield options exclude king');
  check(use(g, 'w', 'shield', 'e1').error, 'shield king rejected');
  check(use(g, 'w', 'shield', 'd5').error, 'shield enemy piece rejected');
  // black pawn d5 shielded by black: need black's turn
  const h = setup('4k3/8/8/3p4/8/8/3R4/4K3 b - - 0 1');
  const r = use(h, 'b', 'shield', 'd5');
  check(!r.error && !r.endsTurn && h.c.turn() === 'b' && h.st.turn === 0, 'shield is free: turn unchanged');
  check(h.st.effects[0].until === 4 && JSON.stringify(effectsView(h.st)) === '[{"type":"shield","square":"d5","color":"b"}]', 'shield until T+4, effectsView');
  mv(h, 'e8', 'e7'); // T=1 white's turn
  check(!legalMoves(h.c, h.st).some((m) => m.to === 'd5'), 'shielded piece cannot be captured (white turn 1)');
  check(legalMoves(h.c, h.st).length > 0, 'white still has moves');
  mv(h, 'e1', 'f1'); // T=2 black
  mv(h, 'e7', 'e8'); // T=3 white
  check(!legalMoves(h.c, h.st).some((m) => m.to === 'd5'), 'shield still active on 2nd enemy turn (T=3)');
  check(h.st.effects.length === 1, 'effect still present at T=3');
  mv(h, 'f1', 'e1'); // T=4 black
  check(h.st.effects.length === 0, 'shield pruned at T=4');
  mv(h, 'e8', 'e7'); // T=5 white
  check(legalMoves(h.c, h.st).some((m) => m.to === 'd5'), 'capture possible after expiry');
}
{
  // en passant cannot capture a shielded pawn
  const g = setup('4k3/8/8/8/3Pp3/8/8/4K3 b - d3 0 1');
  const g2 = setup('4k3/8/8/8/4pP2/8/8/4K3 w - - 0 1');
  mv(g2, 'f4', 'f5'); // dummy
  const h = setup('4k3/3p4/8/4P3/8/8/8/4K3 b - - 0 1');
  use(h, 'b', 'shield', 'd7');
  mv(h, 'd7', 'd5');
  check(h.st.effects[0].square === 'd5', 'effect followed double push');
  // white pawn e5 may en passant d6 capturing d5 -> shielded, so not allowed
  check(h.c.moves({ verbose: true }).some((m) => m.to === 'd6') && !legalMoves(h.c, h.st).some((m) => m.to === 'd6'), 'en passant of shielded pawn blocked');
  void g;
}

// ---- sniper
{
  const g = setup('4k3/8/5n2/8/3p4/8/8/2B1K3 w - - 0 1'); // bishop c1; d2? no: diagonal c1-d2-e3-f4-g5-h6
  // put blockers on the diagonal: use c1 -> a3/b2; use other diagonal
  const h = setup('4k3/8/7p/8/8/4P3/8/2B1K3 w - - 0 1'); // diag c1-d2-e3(own pawn)-f4-g5-h6(black pawn)
  const o1 = targetOptions(h.c, h.st, 'w', 'sniper', []);
  check(o1.join() === 'c1', 'sniper first pick lists bishops with targets');
  const o2 = targetOptions(h.c, h.st, 'w', 'sniper', ['c1']);
  check(o2.join() === 'h6', 'sniper shoots through own blocker');
  const r = use(h, 'w', 'sniper', 'c1', 'h6');
  check(!r.error && r.text === '🎯 Sniper Bishop c1×h6' && h.c.get('c1')?.type === 'b' && !h.c.get('h6') && h.c.turn() === 'b' && r.endsTurn, 'sniper removes target, bishop stays');
  void g;
}
{
  const g = setup('4k3/8/8/8/8/2n5/3q4/2B1K3 w - - 0 1'); // c1 bishop: d2 queen adjacent (blocker), e3.. 
  const g1 = setup('4k3/8/6r1/8/4n3/8/3b4/2B1K3 w - - 0 1');
  // diag c1-d2-e3-f4-g5-h6: black bishop d2 (blocker), nothing else. Targets: d2
  check(targetOptions(g1.c, g1.st, 'w', 'sniper', ['c1']).join() === 'd2', 'sniper adjacent target');
  // through multiple blockers, kings excluded
  const h = setup('7k/8/8/6n1/5p2/4b3/3P4/2B1K3 w - - 0 1'); // diag c1 d2(own) e3(b) f4(p) g5(n) h6
  const t = targetOptions(h.c, h.st, 'w', 'sniper', ['c1']);
  check(has(t, 'e3', 'f4', 'g5') && t.length === 3, 'sniper through blockers hits all enemy pieces on the diagonal');
  const k = setup('4k3/8/8/8/8/8/8/B3K3 w - - 0 1'); // diag a1-h8 has only king e8? a1..h8 contains e5,... no king. use bishop a4-e8
  const k2 = setup('4k3/8/8/8/B7/8/8/4K3 w - - 0 1'); // a4-e8 diagonal contains black king e8
  check(targetOptions(k2.c, k2.st, 'w', 'sniper', []).length === 0 && canUseAbility(k2.c, k2.st, 'w', 'sniper'), 'sniper cannot target king');
  void k; void g;
}
{
  // shield blocks the sniper
  const g = setup('4k3/8/7p/8/8/8/8/2B1K3 b - - 0 1');
  use(g, 'b', 'shield', 'h6');
  mv(g, 'e8', 'e7');
  check(targetOptions(g.c, g.st, 'w', 'sniper', ['c1']).length === 0, 'shielded piece is not a sniper target');
  check(canUseAbility(g.c, g.st, 'w', 'sniper'), 'sniper unusable when only target is shielded');
  check(use(g, 'w', 'sniper', 'c1', 'h6').error, 'sniper on shielded rejected');
}
{
  // sniper while own king in check from an unrelated piece
  const g = setup('4k3/8/7p/8/8/8/4r3/2B1K3 w - - 0 1');
  check(use(g, 'w', 'sniper', 'c1', 'h6').error, 'sniper leaving own king in check rejected');
  const h = setup('4k3/8/7p/8/8/8/4r3/2B1K3 w - - 0 1');
  check(targetOptions(h.c, h.st, 'w', 'sniper', ['c1']).length === 0, 'sniper options exclude king-in-check results');
  // sniper that removes the checker is fine: bishop d1 vs bishop on h5 (checking e8? no) -> use rook checking on diag
  const k = setup('7k/8/8/8/8/4q3/8/2B1K3 w - - 0 1'); // black queen e3 attacks e1 (e-file): d.. c1-d2-e3 diag, remove queen
  check(!use(k, 'w', 'sniper', 'c1', 'e3').error, 'sniper removing the checking piece is allowed');
}

// ---- freeze
{
  const g = setup('4k3/8/8/8/8/8/3n4/R3K3 w - - 0 1');
  check(use(g, 'w', 'freeze', 'e1').error, 'freeze own piece rejected');
  check(use(g, 'w', 'freeze', 'e8').error, 'freeze king rejected');
  const r = use(g, 'w', 'freeze', 'd2');
  check(!r.error && !r.endsTurn && g.c.turn() === 'w' && g.st.effects[0].until === 2, 'freeze free action until T+2');
  mv(g, 'a1', 'a2'); // T=1 black
  check(!legalMoves(g.c, g.st).some((m) => m.from === 'd2') && legalMoves(g.c, g.st).length > 0, 'frozen piece cannot move on opponent next turn');
  mv(g, 'e8', 'e7'); // T=2
  check(g.st.effects.length === 0, 'freeze expired after the opponent turn');
  mv(g, 'a2', 'a1');
  check(legalMoves(g.c, g.st).some((m) => m.from === 'd2'), 'piece moves again afterwards');
}
{
  // no zero-legal-move freeze: black only has a knight that can move (king boxed in)
  const g = setup('7k/6pp/8/8/8/8/8/R3K2R w - - 0 1');
  // black: king h8 boxed by g8? g8 empty -> rook attack? use stalemate geometry
  const h = setup('k7/2K5/8/8/3B4/8/8/7n w - - 0 1');
  void g;
  // black king a8 trapped by Kb6 (a7,b7,b8 attacked) + Rg8? Rg1 covers g file only; make knight h1 sole mobile piece
  const o = targetOptions(h.c, h.st, 'w', 'freeze', []);
  check(!o.includes('h1'), 'freeze would leave opponent without legal moves: not a target');
  check(canUseAbility(h.c, h.st, 'w', 'freeze') !== null && use(h, 'w', 'freeze', 'h1').error, 'freeze rejected when it stalemates');
  const k = setup('k7/2K5/8/8/3B4/8/8/7n w - - 0 1');
  k.c.put({ type: 'p', color: 'b' }, 'h7');
  check(targetOptions(k.c, k.st, 'w', 'freeze', []).includes('h1'), 'freeze fine when opponent has another move');
}

// ---- swap
{
  const g = setup('4k3/8/8/8/8/8/P7/R3K1N1 w - - 0 1');
  const o = targetOptions(g.c, g.st, 'w', 'swap', []);
  check(o.includes('a1') && o.includes('g1') && !o.includes('e1'), 'swap first pick excludes king');
  // pawn on a2 swapped with rook a1 would put pawn on rank 1 -> invalid
  check(!targetOptions(g.c, g.st, 'w', 'swap', ['a1']).includes('a2'), 'swap would put pawn on rank 1: rejected');
  check(!targetOptions(g.c, g.st, 'w', 'swap', ['g1']).includes('a2'), 'pawn to rank 1 excluded from the other direction');
  check(use(g, 'w', 'swap', 'a1', 'a2').error, 'useAbility swap pawn onto rank 1 rejected');
  const r = use(g, 'w', 'swap', 'a1', 'g1');
  check(!r.error && g.c.get('a1').type === 'n' && g.c.get('g1').type === 'r' && g.c.turn() === 'b', 'swap rook and knight');
  const h = setup('4k3/8/8/8/8/8/RR6/4K3 w - - 0 1');
  check(h.c && use(h, 'w', 'swap', 'a2', 'b2').error, 'swap same type rejected');
  const k = setup('4k3/8/8/8/8/8/R7/4K3 w - - 0 1');
  check(use(k, 'w', 'swap', 'a2', 'e1').error, 'swap with king rejected');
  // effects follow swaps
  const s = setup('4k3/8/8/8/8/8/8/RN2K3 w - - 0 1');
  use(s, 'w', 'shield', 'a1');
  mv(s, 'e1', 'd1'); mv(s, 'e8', 'd8');
  use(s, 'w', 'swap', 'a1', 'b1');
  check(s.st.effects.length === 1 && s.st.effects[0].square === 'b1', 'shield effect follows swapped piece');
}
{
  // swap exposing own king: pinned bishop swapped with rook off the pin line
  const g = setup('4k3/8/8/8/8/8/4B3/4K2R w - - 0 1');
  const g2 = setup('4r1k1/8/8/8/8/8/4B3/4K2R w - - 0 1');
  check(use(g2, 'w', 'swap', 'e2', 'h1').error === undefined, 'swap keeping blocker on file is fine');
  const h = setup('4r1k1/8/8/8/8/8/4B3/4K2N w - - 0 1');
  // swapping bishop e2 and knight e1? e1 is king. Swap bishop with knight: knight lands e2 (still blocks)
  check(!use(h, 'w', 'swap', 'e2', 'h1').error, 'swap bishop/knight keeps block');
  void g;
}

// ---- teleport
{
  const g = setup('4k3/8/8/8/8/8/P3R3/4K3 w - - 0 1');
  const t = targetOptions(g.c, g.st, 'w', 'teleport', ['e2']);
  check(t.every((s) => Number(s[1]) <= 4) && has(t, 'a1', 'h4') && !t.includes('e2') && !t.includes('a2') && !t.includes('a5'), 'teleport destinations: empty squares ranks 1-4');
  const p = targetOptions(g.c, g.st, 'w', 'teleport', ['a2']);
  check(!p.includes('a1') && !p.includes('h1') && p.includes('a3'), 'teleport pawn cannot land on back rank');
  const r = use(g, 'w', 'teleport', 'e2', 'h4');
  check(!r.error && g.c.get('h4')?.type === 'r' && !g.c.get('e2') && g.c.turn() === 'b', 'teleport moves piece');
  const b = setup('4k3/p7/8/8/8/8/8/4K3 b - - 0 1');
  const bo = targetOptions(b.c, b.st, 'b', 'teleport', ['a7']);
  check(bo.every((s) => Number(s[1]) >= 5) && !bo.includes('a8') && bo.includes('h5'), 'black teleport own half ranks 5-8, no pawn on rank 8');
  check(use(g, 'b', 'teleport', 'e8', 'e7').error, 'cannot teleport king');
  const h = setup('4k3/8/8/8/8/8/P3R3/4K3 w - - 0 1');
  check(use(h, 'w', 'teleport', 'e2', 'e5').error, 'teleport to enemy half rejected');
  check(use(h, 'w', 'teleport', 'e2', 'a2').error, 'teleport to occupied square rejected');
}
{
  // pinned piece teleported => king in check => rejected
  const g = setup('4r1k1/8/8/8/8/8/4R3/4K3 w - - 0 1');
  check(use(g, 'w', 'teleport', 'e2', 'a3').error, 'teleporting a pinned piece rejected');
  check(targetOptions(g.c, g.st, 'w', 'teleport', ['e2']).sort().join() === 'e3,e4', 'pinned piece may only teleport along the pin line');
  check(!use(g, 'w', 'teleport', 'e2', 'e3').error, 'teleport that keeps the block is fine');
}
{
  // castling rights cleared after teleporting a rook
  const g = setup('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
  check(g.c.getCastlingRights('w').k, 'castling right present initially');
  const r = use(g, 'w', 'teleport', 'h1', 'h4');
  check(!r.error && !g.c.getCastlingRights('w').k && g.c.getCastlingRights('w').q, 'white kingside castling lost, queenside kept');
  check(g.c.getCastlingRights('b').k && g.c.getCastlingRights('b').q, 'black castling untouched');
  const g2 = setup('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
  use(g2, 'w', 'teleport', 'h1', 'h4');
  mv(g2, 'a8', 'a7');
  g2.c.setTurn; // no-op
  const h = setup('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
  use(h, 'w', 'teleport', 'h1', 'h4'); mv(h, 'e8', 'd8'); // black moves
  use(h, 'w', 'teleport', 'h4', 'h1'); // back home: right must not return
  check(!h.c.getCastlingRights('w').k, 'rook returning home does not restore castling');
  check(!legalMoves(h.c, h.st).some((m) => m.san === 'O-O'), 'no O-O after rook teleported away and back');
  // effect follows teleported piece
  const e = setup('4k3/8/8/8/8/8/4R3/4K3 w - - 0 1');
  use(e, 'w', 'shield', 'e2'); mv(e, 'e1', 'd1'); mv(e, 'e8', 'd8');
  use(e, 'w', 'teleport', 'e2', 'g3');
  check(e.st.effects[0].square === 'g3', 'effect follows teleported piece');
  // en passant cleared by ability
  const ep = setup('4k3/8/8/8/3Pp3/8/8/R3K3 b - d3 0 1');
  const bm = ep.c.moves({ verbose: true }).some((m) => m.flags.includes('e'));
  check(bm, 'ep available initially');
  use(ep, 'b', 'teleport', 'e8', 'e7') ; // king: rejected
  const ep2 = setup('4k3/8/8/8/3Pp3/8/8/R3K3 b - d3 0 1');
  const r2 = use(ep2, 'b', 'teleport', 'e4', 'e5');
  check(!r2.error && r2.fen.split(' ')[3] === '-', 'en passant cleared after ability');
}

// ---- double move
{
  const g = setup('4k3/8/8/8/8/8/PP6/4K3 w - - 0 1');
  const r = use(g, 'w', 'double');
  check(!r.error && !r.endsTurn && g.st.extraMove === 'w' && g.c.turn() === 'w', 'double armed, free action');
  check(canUseAbility(g.c, g.st, 'w', 'shield') !== null, 'no ability while extraMove pending');
  const m1 = mv(g, 'a2', 'a3');
  check(!m1.error && m1.extraMove === true && g.c.turn() === 'w' && g.st.extraMove === null, 'double: mover moves again');
  check(g.st.turn === 1, 'turn counter incremented per move');
  const m2 = mv(g, 'b2', 'b3');
  check(m2.extraMove === false && g.c.turn() === 'b', 'only two moves');
  check(canUseAbility(g.c, g.st, 'b', 'reinforce') === null, 'ability allowed for opponent');
}
{
  // double + gives check: no extra move, extraMove cleared
  const g = setup('4k3/8/8/8/8/8/R7/4K3 w - - 0 1');
  use(g, 'w', 'double');
  const m = mv(g, 'a2', 'a8');
  check(m.san === 'Ra8+' && m.extraMove === false && g.c.turn() === 'b' && g.st.extraMove === null, 'double move cancelled by check');
}
{
  // double + ends game (checkmate)
  const g = setup('6k1/5ppp/8/8/8/8/8/R3K3 w - - 0 1');
  use(g, 'w', 'double');
  const m = mv(g, 'a1', 'a8');
  check(m.extraMove === false && gameStatus(g.c, g.st)?.reason === 'checkmate' && g.st.extraMove === null, 'double move ends with checkmate');
}
{
  // en passant cleared on the extra move
  const g = setup('4k3/8/8/8/p7/8/1P6/4K3 w - - 0 1');
  use(g, 'w', 'double');
  mv(g, 'b2', 'b4'); // would allow ...axb3 e.p. but white moves again
  check(g.c.turn() === 'w' && g.c.fen().split(' ')[3] === '-', 'en passant cleared when side restored');
  const g2 = setup('4k3/8/8/8/8/8/p7/4K3 w - - 0 1');
  check(use(g2, 'w', 'double').error === undefined && use(g2, 'w', 'double').error, 'cannot arm double twice');
}

// ---- necromancy
{
  const g = setup('4k3/8/8/8/8/8/8/R3K3 w - - 0 1'); // missing: queen, rook, 2 bishops, 2 knights...
  check(targetOptions(g.c, g.st, 'w', 'necro', []).join() === 'b1,c1,d1,f1,g1,h1', 'necro options: empty back-rank squares');
  const r = use(g, 'w', 'necro', 'd1');
  check(!r.error && g.c.get('d1').type === 'q' && g.c.turn() === 'b' && /queen/.test(r.text), 'necro revives the queen first');
  const h = setup('4k3/8/8/8/8/8/8/R2QK3 w - - 0 1');
  use(h, 'w', 'necro', 'b1');
  check(h.c.get('b1').type === 'r', 'next: rook when queen present');
  const k = setup('4k3/8/8/8/8/8/8/RRQQK3 w - - 0 1');
  k.c.put({ type: 'q', color: 'w' }, 'a3'); // extra promoted queens are clamped
  use(k, 'w', 'necro', 'c2' === 'x' ? 'a1' : 'f1');
  check(k.c.get('f1').type === 'b', 'rooks complete -> bishop');
  const n = setup('4k3/8/8/8/8/8/8/1BBQKNN1 w - - 0 1'); // missing 2 rooks -> rook; let's craft: all but nothing missing except rook
  const full = setup('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPP1/1NBQKBNR w Kkq - 0 1'); // white lacks rook a1 and pawn h2? back rank a1 empty
  const f = use(full, 'w', 'necro', 'a1');
  check(!f.error && full.c.get('a1').type === 'r', 'necro revives rook on empty a1');
  check(canUseAbility(setup('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1').c, createChaosState(), 'w', 'necro'), 'necro unavailable with nothing captured');
  const pro = setup('4k3/8/8/8/8/8/8/RNBQKBNR w - - 0 1');
  pro.c.put({ type: 'q', color: 'w' }, 'a5');
  check(canUseAbility(pro.c, pro.st, 'w', 'necro'), 'promotions beyond the starting set clamp at 0: nothing to revive');
  // pawns never revived
  const pw = setup('4k3/8/8/8/8/8/8/RNBQKBNR w - - 0 1');
  check(canUseAbility(pw.c, pw.st, 'w', 'necro') !== null, 'missing pawns are not revived (no valid target: back rank full)');
  void n;
  // back rank full
  check(use(setup('4k3/8/8/8/8/8/8/RNBQKBNR w - - 0 1'), 'w', 'necro', 'a1').error, 'necro on occupied square rejected');
  // black revives on rank 8
  const b = setup('4k3/8/8/8/8/8/8/4K3 b - - 0 1');
  check(has(targetOptions(b.c, b.st, 'b', 'necro', []), 'a8', 'd8') && !targetOptions(b.c, b.st, 'b', 'necro', []).includes('e8'), 'black necro back rank is rank 8');
}
{
  // necro cannot leave king in check (rook on a1 revival irrelevant) and can block check
  const g = setup('r3k3/8/8/8/8/8/8/4K3 w - - 0 1');
  check(canUseAbility(g.c, g.st, 'w', 'necro') === null, 'necro usable normally');
  const h = setup('4k3/8/8/8/8/8/8/r3K3 w - - 0 1');
  check(use(h, 'w', 'necro', 'h1').error, 'necro not resolving check rejected');
}

// ---- decree
{
  const g = setup('4k3/8/8/8/8/8/P7/4K3 w - - 0 1');
  check(targetOptions(g.c, g.st, 'w', 'decree', []).join() === 'a2', 'decree options are own pawns');
  const r = use(g, 'w', 'decree', 'a2');
  check(!r.error && g.c.get('a2').type === 'q' && g.c.turn() === 'b' && /Royal Decree/.test(r.text), 'decree promotes pawn in place');
  check(canUseAbility(setup('4k3/8/8/8/8/8/8/4K3 w - - 0 1').c, createChaosState(), 'w', 'decree'), 'decree needs a pawn');
  check(use(setup('4k3/8/8/8/8/8/R7/4K3 w - - 0 1'), 'w', 'decree', 'a2').error, 'decree on non-pawn rejected');
  // effect stays with promoted piece
  const s = setup('4k3/8/8/8/8/8/P7/4K3 w - - 0 1');
  use(s, 'w', 'shield', 'a2'); mv(s, 'e1', 'd1'); mv(s, 'e8', 'd8');
  use(s, 'w', 'decree', 'a2');
  check(s.st.effects.length === 1 && s.st.effects[0].square === 'a2', 'shield kept after decree');
}

// ---- meteor
{
  const g = setup('4k3/8/8/3pp3/3PP3/8/8/4K3 w - - 0 1');
  const r = use(g, 'w', 'meteor', 'd4');
  check(!r.error, 'meteor used');
  check(!g.c.get('d4') && !g.c.get('e4') && !g.c.get('d5') && !g.c.get('e5') && g.c.get('e8') && g.c.get('e1'), 'meteor destroys both colors, kings survive outside');
  check(r.text.includes('☄️') && g.c.turn() === 'b', 'meteor text and turn');
  check(fenLoads(r.fen), 'meteor fen loads');
  // king in area
  const k = setup('4k3/8/8/3pp3/3PP3/8/8/4K3 w - - 0 1');
  check(use(k, 'w', 'meteor', 'e2').error, 'meteor with own king in area rejected');
  check(use(k, 'w', 'meteor', 'e7').error, 'meteor with enemy king in area rejected');
  check(!targetOptions(k.c, k.st, 'w', 'meteor', []).includes('e2'), 'meteor options exclude king areas');
  // nothing to destroy
  check(use(k, 'w', 'meteor', 'a6').error, 'meteor on empty area rejected');
  // edge center: clipped
  const e = setup('4k3/8/8/8/8/8/p7/4K3 w - - 0 1');
  check(!use(e, 'w', 'meteor', 'a3').error && !e.c.get('a2'), 'edge meteor clipped to board');
}
{
  // own blocker removed -> own king in check -> rejected
  const g = setup('4r1k1/8/8/8/8/8/4R3/4K3 w - - 0 1');
  check(use(g, 'w', 'meteor', 'e3').error && !targetOptions(g.c, g.st, 'w', 'meteor', []).includes('e3'), 'meteor removing own blocker rejected');
  check(targetOptions(g.c, g.st, 'w', 'meteor', []).includes('h8') === false, 'edge');
  // shielded pieces survive; and shield-only area is invalid
  const s = setup('4k3/8/8/3pp3/3PP3/8/8/4K3 w - - 0 1');
  use(s, 'w', 'shield', 'd4');
  mv(s, 'e1', 'd1'); mv(s, 'e8', 'd8');
  const r = use(s, 'w', 'meteor', 'd4');
  check(!r.error && s.c.get('d4') && !s.c.get('e4') && !s.c.get('d5'), 'shielded piece survives meteor');
  const t = setup('4k3/8/8/8/3P4/8/8/4K3 w - - 0 1');
  use(t, 'w', 'shield', 'd4'); mv(t, 'e1', 'd1'); mv(t, 'e8', 'd8');
  check(use(t, 'w', 'meteor', 'd4').error, 'meteor with only shielded pieces rejected');
  // effects dropped for destroyed pieces
  const d = setup('4k3/8/8/3p4/8/8/8/4K3 b - - 0 1');
  use(d, 'b', 'shield', 'd5'); // shielded survives; use freeze instead
  void d;
  const f = setup('4k3/8/8/3p4/8/8/8/R3K3 w - - 0 1');
  use(f, 'w', 'freeze', 'd5'); mv(f, 'a1', 'a2'); // black turn T=1, effect alive
  check(f.st.effects.length === 1, 'freeze alive');
  const f2 = setup('4k3/8/8/3p4/8/8/8/R3K3 b - - 0 1');
  void f2;
  const f3 = setup('4k3/8/8/3p4/8/8/8/R3K3 w - - 0 1');
  use(f3, 'w', 'freeze', 'd5');
  f3.st.lastUseTurn.w = -99; // simulate separate turn: meteor via a second ability not allowed same turn, so move on
  mv(f3, 'a1', 'a2'); mv(f3, 'e8', 'e7'); // freeze expired anyway
  check(f3.st.effects.length === 0, 'expired');
}
{
  // meteor delivers checkmate, detected by gameStatus
  const g = setup('R2n3k/6pp/8/8/8/8/8/4K3 w - - 0 1');
  check(gameStatus(g.c, g.st) === null, 'position not over before meteor');
  const r = use(g, 'w', 'meteor', 'd7');
  check(!r.error && !g.c.get('d8'), 'meteor removed the blocking knight');
  const s = gameStatus(g.c, g.st);
  check(s && s.result === '1-0' && s.reason === 'checkmate', 'meteor mate reported by gameStatus');
  check(canUseAbility(g.c, g.st, 'b', 'reinforce'), 'no abilities after the game is over');
  check(mv(g, 'h8', 'g8').error, 'no moves after the game is over');
}

// ---- effects follow pieces; captures remove effects; castling rook
{
  const g = setup('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
  use(g, 'w', 'shield', 'h1');
  const m = mv(g, 'e1', 'g1');
  check(!m.error && g.st.effects.length === 1 && g.st.effects[0].square === 'f1', 'shield follows the castling rook');
  const h = setup('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
  const e = createChaosState();
  void e;
  // capture removes effects: freeze black rook a8, then capture it
  use(h, 'w', 'freeze', 'a8');
  mv(h, 'a1', 'a8');
  check(h.st.effects.length === 0, 'captured piece loses its effects');
  // promotion carries shield, default queen
  const p = setup('4k3/P7/8/8/8/8/8/4K3 w - - 0 1');
  use(p, 'w', 'shield', 'a7');
  const pm = mv(p, 'a7', 'a8');
  check(!pm.error && p.c.get('a8').type === 'q' && p.st.effects[0].square === 'a8', 'promotion defaults to queen, shield follows');
  const p2 = setup('4k3/P7/8/8/8/8/8/4K3 w - - 0 1');
  check(mv(p2, 'a7', 'a8', 'n').san.startsWith('a8=N') && p2.c.get('a8').type === 'n', 'explicit promotion honored');
  check(mv(setup('4k3/P7/8/8/8/8/8/4K3 w - - 0 1'), 'a7', 'a8', 'k').error, 'bad promotion piece rejected');
  check(mv(setup('4k3/p7/8/8/8/8/8/4K3 w - - 0 1'), 'e1', 'e5').error === 'Illegal move', 'illegal move rejected');
  // en passant captured pawn effect removed
  const ep = setup('4k3/3p4/8/4P3/8/8/8/4K3 b - - 0 1');
  mv(ep, 'd7', 'd5');
  ep.st.effects.push({ type: 'freeze', square: 'd5', color: 'b', until: 99 });
  const em = mv(ep, 'e5', 'd6');
  check(!em.error && ep.st.effects.length === 0, 'en passant capture drops the victim effect');
}
{
  // makeMove result shape, gameStatus rules
  const g = setup();
  const r = mv(g, 'e2', 'e4');
  check(r.san === 'e4' && r.from === 'e2' && r.to === 'e4' && r.extraMove === false && fenLoads(r.fen), 'makeMove result shape');
  check(g.st.turn === 1, 'turn counter after a move');
  check(gameStatus(g.c, g.st) === null, 'no result mid-game');
  check(gameStatus(setup('4k3/8/8/8/8/8/8/4K3 w - - 0 1').c, createChaosState())?.reason === 'insufficient material', 'insufficient material');
  check(gameStatus(setup('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1').c, createChaosState())?.reason === 'stalemate', 'stalemate');
  check(gameStatus(setup('4k3/8/8/8/8/8/8/4K2R w - - 100 80').c, createChaosState())?.reason === 'fifty-move rule', 'fifty-move rule');
  const m = setup('7k/8/8/8/8/8/PPPPPPPP/RNBQKBNR w - - 0 1');
  void m;
  const rep = setup('4k3/8/8/8/8/8/8/R3K3 w - - 0 1');
  for (let i = 0; i < 2; i++) { mv(rep, 'a1', 'a2'); mv(rep, 'e8', 'd8'); mv(rep, 'a2', 'a1'); mv(rep, 'd8', 'e8'); }
  check(gameStatus(rep.c, rep.st)?.reason === 'threefold repetition', 'threefold repetition');
  const mate = setup();
  for (const [a, b] of [['f2', 'f3'], ['e7', 'e5'], ['g2', 'g4'], ['d8', 'h4']]) mv(mate, a, b);
  const gs = gameStatus(mate.c, mate.st);
  check(gs && gs.result === '0-1' && gs.reason === 'checkmate', "fool's mate: 0-1 checkmate");
}
{
  // shield-induced mate: white king h1 checked by rook a1 along rank?  king e1, rook a1(b) checking, white Qd2 could capture? use rook d1 adjacent shielded
  const g = setup('4k3/8/8/8/8/8/3q4/3rK3 b - - 0 1'); // black rook d1 (checks e1?), black queen d2
  void g;
  const h = setup('4k3/8/8/8/8/8/8/3rK3 b - - 0 1'); // king e1 in check from d1 - wait black to move, white in check impossible. Build with white to move:
  const k = setup('4k3/8/8/8/8/8/8/3rK3 w - - 0 1');
  check(legalMoves(k.c, k.st).some((m) => m.to === 'd1'), 'king can capture the unprotected rook');
  const kb = setup('4k3/8/8/8/8/8/8/3rK3 b - - 0 1'); // black to move; shield own rook d1, then black moves, white to move
  void h; void kb;
  const z = setup('4k3/8/8/8/8/8/8/3rK3 w - - 0 1');
  z.st.effects.push({ type: 'shield', square: 'd1', color: 'b', until: 99 });
  check(!legalMoves(z.c, z.st).some((m) => m.to === 'd1') && legalMoves(z.c, z.st).length > 0, 'king cannot capture shielded rook but can flee');
}

// ---- JSON round trip
{
  const g = setup('r3k2r/8/8/8/8/8/P7/R3K2R w KQkq - 0 1');
  use(g, 'w', 'shield', 'a1');
  mv(g, 'e1', 'd1'); mv(g, 'e8', 'd8');
  use(g, 'w', 'double');
  const st2 = JSON.parse(JSON.stringify(g.st));
  check(JSON.stringify(st2) === JSON.stringify(g.st), 'state survives JSON round trip');
  const g2 = { c: new Chess(g.c.fen()), st: st2 };
  check(mv(g2, 'a2', 'a3').extraMove === true, 'round-tripped state keeps extraMove behavior');
  check(effectsView(st2).length === 1 && effectsView(st2)[0].square === 'a1', 'effectsView after round trip');
}

// ---- random smoke: abilities never produce invalid positions or leave own king in check
{
  let seed = 12345;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  let used = 0, bad = 0;
  for (let game = 0; game < 40; game++) {
    const g = setup();
    for (let ply = 0; ply < 160 && !gameStatus(g.c, g.st); ply++) {
      const color = g.c.turn();
      if (rnd(3) === 0) {
        const ab = ABILITIES[rnd(ABILITIES.length)];
        if (canUseAbility(g.c, g.st, color, ab.id) === null) {
          const targets = [];
          for (let i = 0; i < ab.picks; i++) {
            const o = targetOptions(g.c, g.st, color, ab.id, targets);
            targets.push(o[rnd(o.length)]);
          }
          const r = useAbility(g.c, g.st, color, ab.id, targets);
          if (r.error) bad++; else {
            used++;
            if (!fenLoads(r.fen)) bad++;
            if (r.endsTurn && g.c.isAttacked(g.c.board().flat().find((p) => p && p.type === 'k' && p.color === color).square, g.c.turn())) bad++;
          }
          if (gameStatus(g.c, g.st)) break;
        }
      }
      const ms = legalMoves(g.c, g.st);
      const m = ms[rnd(ms.length)];
      const r = mv(g, m.from, m.to, m.promotion);
      if (r.error) { bad++; break; }
    }
  }
  check(used > 50 && bad === 0, `random smoke: ${used} abilities used, ${bad} problems`);
}

console.log(failures ? `\n${failures} FAILED` : '\nAll passed');
process.exit(failures ? 1 : 0);
