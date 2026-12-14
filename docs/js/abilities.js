// Chaos mode rules. Pure ES module, NO imports: used by both the Node server and the browser.
// Everything operates on a chess.js `Chess` instance plus a plain-JSON chaos state `st`.

export const MAX_USES = 3; // per player per game

export const ABILITIES = [
  { id: 'reinforce', name: 'Reinforcements', emoji: '🪖', tier: 'common', unlock: 0, premium: false, cost: 5, freeAction: false, picks: 1,
    description: 'Drop a fresh pawn onto an empty square on your 2nd or 3rd rank.' },
  { id: 'shield', name: 'Shield', emoji: '🛡️', tier: 'common', unlock: 60, premium: false, cost: 8, freeAction: true, picks: 1,
    description: 'One of your pieces cannot be captured for the next 2 enemy turns.' },
  { id: 'sniper', name: 'Sniper Bishop', emoji: '🎯', tier: 'rare', unlock: 150, premium: false, cost: 20, freeAction: false, picks: 2,
    description: 'Your bishop shoots any enemy piece on its diagonals, straight through blockers.' },
  { id: 'freeze', name: 'Freeze', emoji: '❄️', tier: 'rare', unlock: 120, premium: false, cost: 12, freeAction: true, picks: 1,
    description: 'An enemy piece is frozen solid and cannot move on their next turn.' },
  { id: 'swap', name: 'Swap', emoji: '🔄', tier: 'rare', unlock: 100, premium: false, cost: 12, freeAction: false, picks: 2,
    description: 'Trade places between two of your pieces of different types.' },
  { id: 'teleport', name: 'Teleport', emoji: '🌀', tier: 'epic', unlock: 250, premium: false, cost: 25, freeAction: false, picks: 2,
    description: 'Beam one of your pieces to any empty square in your half of the board.' },
  { id: 'double', name: 'Double Move', emoji: '⚡', tier: 'epic', unlock: 300, premium: false, cost: 30, freeAction: true, picks: 0,
    description: 'Move twice in a row, as long as your first move does not give check.' },
  { id: 'necro', name: 'Necromancy', emoji: '🧟', tier: 'epic', unlock: 350, premium: false, cost: 35, freeAction: false, picks: 1,
    description: 'Raise your most valuable captured piece back onto your home rank.' },
  { id: 'decree', name: 'Royal Decree', emoji: '👑', tier: 'legendary', unlock: null, premium: true, cost: 40, freeAction: false, picks: 1,
    description: 'Crown one of your pawns as a queen right where it stands.' },
  { id: 'meteor', name: 'Meteor Strike', emoji: '☄️', tier: 'legendary', unlock: null, premium: true, cost: 50, freeAction: false, picks: 1,
    description: 'Smash a 3x3 area and destroy every unshielded piece in it, friend or foe.' },
];

const BY_ID = Object.fromEntries(ABILITIES.map((a) => [a.id, a]));

export function createChaosState() {
  return { turn: 0, effects: [], extraMove: null, uses: { w: 0, b: 0 }, lastUseTurn: { w: -99, b: -99 } };
}

// ---------------------------------------------------------------- helpers

const FILES = 'abcdefgh';
const other = (c) => (c === 'w' ? 'b' : 'w');
const isSq = (s) => typeof s === 'string' && /^[a-h][1-8]$/.test(s);
const fileOf = (s) => s.charCodeAt(0) - 97; // 0..7
const rankOf = (s) => Number(s[1]) - 1; // 0..7
const sqName = (f, r) => FILES[f] + (r + 1);
const onBoard = (f, r) => f >= 0 && f < 8 && r >= 0 && r < 8;
const ALL_SQUARES = [];
for (let r = 7; r >= 0; r--) for (let f = 0; f < 8; f++) ALL_SQUARES.push(sqName(f, r));

function piecesOf(chess, color) {
  const out = [];
  const board = chess.board();
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const p = board[row][col];
      if (p && (!color || p.color === color)) out.push({ square: FILES[col] + (8 - row), type: p.type, color: p.color });
    }
  }
  return out;
}

function fenWithTurn(fen, color) {
  const parts = fen.split(' ');
  parts[1] = color;
  parts[3] = '-';
  return parts.join(' ');
}

function pruneEffects(st) {
  st.effects = st.effects.filter((e) => st.turn < e.until);
}

/** Move effects between squares and drop effects on destroyed squares. pairs: [[from,to],...] applied simultaneously. */
function relocateEffects(st, pairs, drops) {
  const map = new Map(pairs);
  const keep = [];
  const moved = [];
  for (const e of st.effects) {
    if (drops.includes(e.square)) continue;
    if (map.has(e.square)) moved.push({ ...e, square: map.get(e.square) });
    else keep.push(e);
  }
  st.effects = keep.concat(moved);
}

function hasEffect(effects, type, square) {
  return effects.some((e) => e.type === type && e.square === square);
}

/** Filter verbose moves by freeze/shield effects for the side `turn`. */
function filterMoves(moves, effects, turn) {
  if (!effects.length) return moves;
  return moves.filter((m) => {
    if (effects.some((e) => e.type === 'freeze' && e.square === m.from && e.color === turn)) return false;
    let cap = null;
    if (m.flags.includes('e')) cap = m.to[0] + m.from[1];
    else if (m.captured) cap = m.to;
    if (cap && effects.some((e) => e.type === 'shield' && e.square === cap && e.color !== turn)) return false;
    return true;
  });
}

// ---------------------------------------------------------------- moves & status

export function legalMoves(chess, st) {
  return filterMoves(chess.moves({ verbose: true }), st.effects, chess.turn());
}

export function gameStatus(chess, st) {
  if (legalMoves(chess, st).length === 0) {
    if (chess.inCheck()) return { result: chess.turn() === 'w' ? '0-1' : '1-0', reason: 'checkmate' };
    return { result: '1/2-1/2', reason: 'stalemate' };
  }
  if (chess.isInsufficientMaterial()) return { result: '1/2-1/2', reason: 'insufficient material' };
  if (chess.isThreefoldRepetition()) return { result: '1/2-1/2', reason: 'threefold repetition' };
  if (Number(chess.fen().split(' ')[4]) >= 100) return { result: '1/2-1/2', reason: 'fifty-move rule' };
  return null;
}

export function makeMove(chess, st, { from, to, promotion } = {}) {
  if (gameStatus(chess, st)) return { error: 'The game is over' };
  const mover = chess.turn();
  const m = legalMoves(chess, st).find(
    (x) => x.from === from && x.to === to && (!x.promotion || x.promotion === (promotion || 'q')),
  );
  if (!m) return { error: 'Illegal move' };

  const drops = [];
  if (m.flags.includes('e')) drops.push(m.to[0] + m.from[1]);
  else if (m.captured) drops.push(m.to);
  const pairs = [[m.from, m.to]];
  if (m.flags.includes('k')) pairs.push([`h${m.from[1]}`, `f${m.from[1]}`]);
  if (m.flags.includes('q')) pairs.push([`a${m.from[1]}`, `d${m.from[1]}`]);

  const res = chess.move({ from: m.from, to: m.to, promotion: m.promotion });
  relocateEffects(st, pairs, drops);
  st.turn += 1;
  pruneEffects(st);

  let extra = false;
  if (st.extraMove === mover) {
    st.extraMove = null;
    if (!chess.inCheck() && !gameStatus(chess, st)) {
      chess.setTurn(mover); // null move: also clears en passant
      if (legalMoves(chess, st).length === 0) chess.undo(); // nothing to play: just pass the turn normally
      else extra = true;
    }
  }
  return { san: res.san, from: m.from, to: m.to, fen: chess.fen(), extraMove: extra };
}

// ---------------------------------------------------------------- ability machinery

function makeCtx(chess, st, color) {
  const ctx = { chess, st, color, opp: other(color), _scratch: null, _king: null };
  ctx.scratch = () => (ctx._scratch ||= new chess.constructor(chess.fen()));
  ctx.kingSq = () => {
    if (!ctx._king) ctx._king = piecesOf(chess, color).find((p) => p.type === 'k')?.square || null;
    return ctx._king;
  };
  /** Apply ops on the scratch board and report whether the user's king is safe; always reverts. */
  ctx.safe = (ops) => {
    const s = ctx.scratch();
    const king = ctx.kingSq();
    if (!king) return false;
    const undo = applyOps(s, ops);
    const ok = !s.isAttacked(king, ctx.opp);
    for (let i = undo.length - 1; i >= 0; i--) {
      const u = undo[i];
      if (u.prev) s.put(u.prev, u.sq);
      else s.remove(u.sq);
    }
    return ok;
  };
  return ctx;
}

/** ops: [{sq, piece: {type,color} | null}]. Returns an undo list. */
function applyOps(c, ops) {
  const undo = [];
  for (const op of ops) {
    undo.push({ sq: op.sq, prev: c.get(op.sq) || null });
    if (op.piece) c.put(op.piece, op.sq);
    else c.remove(op.sq);
  }
  return undo;
}

const backRank = (color) => (color === 'w' ? 0 : 7);
const ownHalf = (color, r) => (color === 'w' ? r <= 3 : r >= 4);

const ownNonKing = (ctx) => piecesOf(ctx.chess, ctx.color).filter((p) => p.type !== 'k');

const DIAGS = [[1, 1], [1, -1], [-1, 1], [-1, -1]];

function sniperTargets(ctx, bishopSq) {
  const out = [];
  for (const [df, dr] of DIAGS) {
    let f = fileOf(bishopSq) + df;
    let r = rankOf(bishopSq) + dr;
    while (onBoard(f, r)) {
      const sq = sqName(f, r);
      const p = ctx.chess.get(sq);
      if (p && p.color !== ctx.color && p.type !== 'k' && !hasEffect(ctx.st.effects, 'shield', sq)) out.push(sq);
      f += df;
      r += dr;
    }
  }
  return out;
}

function meteorArea(center) {
  const out = [];
  for (let df = -1; df <= 1; df++) {
    for (let dr = -1; dr <= 1; dr++) {
      const f = fileOf(center) + df;
      const r = rankOf(center) + dr;
      if (onBoard(f, r)) out.push(sqName(f, r));
    }
  }
  return out;
}

const START_COUNT = { q: 1, r: 2, b: 2, n: 2 };
function necroPiece(ctx) {
  const have = {};
  for (const p of piecesOf(ctx.chess, ctx.color)) have[p.type] = (have[p.type] || 0) + 1;
  for (const t of ['q', 'r', 'b', 'n']) if (Math.max(0, START_COUNT[t] - (have[t] || 0)) > 0) return t;
  return null;
}

const NAMES = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };

/**
 * Each impl: cand(ctx, picked) -> squares for the next pick (before completion checks),
 * plan(ctx, picked) -> null | { ops, drops, pairs, add, arm, text } for a complete pick list.
 */
const IMPL = {
  reinforce: {
    none: 'No free square on your 2nd or 3rd rank',
    cand: (ctx) => {
      const ranks = ctx.color === 'w' ? [1, 2] : [6, 5];
      return ALL_SQUARES.filter((s) => ranks.includes(rankOf(s)) && !ctx.chess.get(s));
    },
    plan: (ctx, [sq]) => ({ ops: [{ sq, piece: { type: 'p', color: ctx.color } }], text: `🪖 Reinforcements pawn on ${sq}` }),
  },
  shield: {
    none: 'No piece to shield',
    cand: (ctx) => ownNonKing(ctx).filter((p) => !hasEffect(ctx.st.effects, 'shield', p.square)).map((p) => p.square),
    plan: (ctx, [sq]) => ({
      ops: [],
      add: [{ type: 'shield', square: sq, color: ctx.color, until: ctx.st.turn + 4 }],
      text: `🛡️ Shield on ${sq}`,
    }),
  },
  sniper: {
    none: 'No bishop has a target on its diagonals',
    cand: (ctx, picked) => {
      if (picked.length === 0) return ownNonKing(ctx).filter((p) => p.type === 'b').map((p) => p.square);
      const b = ctx.chess.get(picked[0]);
      if (!b || b.type !== 'b' || b.color !== ctx.color) return [];
      return sniperTargets(ctx, picked[0]);
    },
    plan: (ctx, [from, target]) => ({
      ops: [{ sq: target, piece: null }], drops: [target], text: `🎯 Sniper Bishop ${from}×${target}`,
    }),
  },
  freeze: {
    none: 'No enemy piece can be frozen',
    cand: (ctx) => piecesOf(ctx.chess, ctx.opp)
      .filter((p) => p.type !== 'k' && !hasEffect(ctx.st.effects, 'freeze', p.square)).map((p) => p.square),
    plan: (ctx, [sq]) => {
      const eff = { type: 'freeze', square: sq, color: ctx.opp, until: ctx.st.turn + 2 };
      // Effects still alive when the opponent is to move (after our own move bumps the counter).
      const live = ctx.st.effects.filter((e) => e.until > ctx.st.turn + 1).concat(eff);
      const hyp = new ctx.chess.constructor(fenWithTurn(ctx.chess.fen(), ctx.opp));
      if (filterMoves(hyp.moves({ verbose: true }), live, ctx.opp).length === 0) return null;
      return { ops: [], add: [eff], text: `❄️ Freeze on ${sq}` };
    },
  },
  swap: {
    none: 'No two of your pieces can be swapped',
    cand: (ctx, picked) => {
      const mine = ownNonKing(ctx);
      if (picked.length === 0) return mine.map((p) => p.square);
      const a = mine.find((p) => p.square === picked[0]);
      if (!a) return [];
      return mine.filter((p) => p.type !== a.type).map((p) => p.square);
    },
    plan: (ctx, [a, b]) => {
      const pa = ctx.chess.get(a);
      const pb = ctx.chess.get(b);
      if (!pa || !pb || pa.type === pb.type) return null;
      return {
        ops: [{ sq: a, piece: { type: pb.type, color: ctx.color } }, { sq: b, piece: { type: pa.type, color: ctx.color } }],
        pairs: [[a, b], [b, a]], text: `🔄 Swap ${a}↔${b}`,
      };
    },
  },
  teleport: {
    none: 'No piece can be teleported',
    cand: (ctx, picked) => {
      if (picked.length === 0) return ownNonKing(ctx).map((p) => p.square);
      if (!ownNonKing(ctx).some((p) => p.square === picked[0])) return [];
      return ALL_SQUARES.filter((s) => ownHalf(ctx.color, rankOf(s)) && !ctx.chess.get(s));
    },
    plan: (ctx, [from, to]) => {
      const p = ctx.chess.get(from);
      if (!p || ctx.chess.get(to)) return null;
      return { ops: [{ sq: from, piece: null }, { sq: to, piece: { type: p.type, color: p.color } }], pairs: [[from, to]], text: `🌀 Teleport ${from}→${to}` };
    },
  },
  double: {
    none: 'Not available',
    cand: () => [],
    plan: (ctx) => ({ ops: [], arm: true, text: '⚡ Double Move armed' }),
  },
  necro: {
    none: 'No captured piece to revive, or no free square on your back rank',
    cand: (ctx) => {
      if (!necroPiece(ctx)) return [];
      const r = backRank(ctx.color);
      return FILES.split('').map((f) => f + (r + 1)).filter((s) => !ctx.chess.get(s));
    },
    plan: (ctx, [sq]) => {
      const t = necroPiece(ctx);
      if (!t) return null;
      return { ops: [{ sq, piece: { type: t, color: ctx.color } }], text: `🧟 Necromancy: ${NAMES[t]} risen on ${sq}` };
    },
  },
  decree: {
    none: 'You have no pawn to crown',
    cand: (ctx) => ownNonKing(ctx).filter((p) => p.type === 'p').map((p) => p.square),
    plan: (ctx, [sq]) => ({ ops: [{ sq, piece: { type: 'q', color: ctx.color } }], text: `👑 Royal Decree on ${sq}` }),
  },
  meteor: {
    none: 'No valid impact site',
    cand: () => ALL_SQUARES,
    plan: (ctx, [center]) => {
      const area = meteorArea(center);
      const doomed = [];
      for (const sq of area) {
        const p = ctx.chess.get(sq);
        if (!p) continue;
        if (p.type === 'k') return null;
        if (!hasEffect(ctx.st.effects, 'shield', sq)) doomed.push(sq);
      }
      if (!doomed.length) return null;
      return { ops: doomed.map((sq) => ({ sq, piece: null })), drops: doomed, text: `☄️ Meteor Strike on ${center} (${doomed.length} destroyed)` };
    },
  },
};

/** Complete plan if the pick list is fully valid (rules + own-king safety), else null. */
function fullPlan(ctx, id, picked) {
  const p = IMPL[id].plan(ctx, picked);
  if (!p) return null;
  for (const op of p.ops) {
    if (op.piece && op.piece.type === 'p' && (rankOf(op.sq) === 0 || rankOf(op.sq) === 7)) return null;
  }
  if (p.ops.length && !ctx.safe(p.ops)) return null;
  return p;
}

function completes(ctx, id, picked) {
  if (picked.length === BY_ID[id].picks) return !!fullPlan(ctx, id, picked);
  return IMPL[id].cand(ctx, picked).some((s) => completes(ctx, id, [...picked, s]));
}

function optionsWithCtx(ctx, id, picked) {
  if (!BY_ID[id] || !Array.isArray(picked) || picked.length >= BY_ID[id].picks) return [];
  if (!picked.every(isSq)) return [];
  const out = [];
  for (const s of new Set(IMPL[id].cand(ctx, picked))) {
    if (completes(ctx, id, [...picked, s])) out.push(s);
  }
  return out;
}

export function targetOptions(chess, st, color, id, picked = []) {
  return optionsWithCtx(makeCtx(chess, st, color), id, picked);
}

function usableWithCtx(ctx, id) {
  const { chess, st, color } = ctx;
  const ab = BY_ID[id];
  if (!ab) return 'Unknown ability';
  if (color !== 'w' && color !== 'b') return 'Bad color';
  if (chess.turn() !== color) return 'Not your turn';
  if (gameStatus(chess, st)) return 'The game is over';
  if (st.uses[color] >= MAX_USES) return `You can use at most ${MAX_USES} abilities per game`;
  if (st.lastUseTurn[color] === st.turn) return 'Only one ability per turn';
  if (st.extraMove) return 'Double Move is already pending';
  if (ab.picks === 0) return null;
  if (optionsWithCtx(ctx, id, []).length === 0) return IMPL[id].none;
  return null;
}

export function canUseAbility(chess, st, color, id) {
  return usableWithCtx(makeCtx(chess, st, color), id);
}

export function useAbility(chess, st, color, id, targets = []) {
  const ctx = makeCtx(chess, st, color);
  const err = usableWithCtx(ctx, id);
  if (err) return { error: err };
  const ab = BY_ID[id];
  if (!Array.isArray(targets) || targets.length !== ab.picks) return { error: `Expected ${ab.picks} target square(s)` };
  for (let i = 0; i < targets.length; i++) {
    if (!optionsWithCtx(ctx, id, targets.slice(0, i)).includes(targets[i])) return { error: `Invalid target ${targets[i]}` };
  }
  const plan = fullPlan(ctx, id, targets);
  if (!plan) return { error: 'Invalid target' };

  if (plan.ops.length) {
    // Dry run: the resulting position must load in chess.js.
    try {
      const s = new chess.constructor(chess.fen());
      applyOps(s, plan.ops);
      new chess.constructor(fenWithTurn(s.fen(), ctx.opp));
    } catch {
      return { error: 'That would create an invalid position' };
    }
    applyOps(chess, plan.ops);
  }
  relocateEffects(st, plan.pairs || [], plan.drops || []);
  if (plan.add) st.effects.push(...plan.add);
  if (plan.arm) st.extraMove = color;

  st.uses[color] += 1;
  st.lastUseTurn[color] = st.turn;
  if (!ab.freeAction) {
    chess.setTurn(ctx.opp); // null move: flips side to move and clears en passant
    st.turn += 1;
    pruneEffects(st);
  }
  return { text: plan.text, fen: chess.fen(), endsTurn: !ab.freeAction };
}

export function effectsView(st) {
  return st.effects.map((e) => ({ type: e.type, square: e.square, color: e.color }));
}
