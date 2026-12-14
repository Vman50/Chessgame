/**
 * Chess bot engine for chess-arena.
 *
 * Pure ES module with no imports: it operates on a chess.js `Chess` instance
 * handed to `chooseMove`. The position is always restored before returning.
 *
 * Performance note
 * ----------------
 * chess.js's public `moves({verbose:true})` / `move()` build SAN strings and
 * two FENs per move, which is far too slow for a search. When the instance
 * exposes chess.js 1.x's internal fast primitives (`_moves`, `_makeMove`,
 * `_undoMove`, `_hash`, ...) the engine uses them (feature-detected). Otherwise
 * it transparently falls back to the public API, which is slower but correct.
 *
 * Search score conventions: centipawns, negamax (side-to-move relative),
 * mate = +/-(MATE - ply) so faster mates score higher.
 */

// ---------------------------------------------------------------------------
// Bot roster
// ---------------------------------------------------------------------------

export const BOTS = [
  { id: 'random', name: 'Randy', rating: 250, emoji: '🎲',
    description: 'Plays a completely random legal move. Has no idea what a chess piece is worth.' },
  { id: 'beginner', name: 'Pip', rating: 600, emoji: '🐣',
    description: 'Loves grabbing pieces and giving checks, but looks at nothing else and often blunders.' },
  { id: 'casual', name: 'Rook-ie', rating: 900, emoji: '🏰',
    description: 'Counts material one move ahead with a bit of fuzz. Will take anything you leave hanging.' },
  { id: 'intermediate', name: 'Knightly', rating: 1200, emoji: '🐴',
    description: 'Looks two moves ahead, knows good squares for its pieces and avoids simple tactics.' },
  { id: 'advanced', name: 'Bishop Bot', rating: 1600, emoji: '🧠',
    description: 'Searches three moves deep with sharp tactics and a solid sense of piece placement.' },
  { id: 'expert', name: 'Grandmaster Gus', rating: 2000, emoji: '👑',
    description: 'Knows opening theory and calculates deeply with iterative deepening. Hard to beat.' },
];

// Per-level search configuration (bots below "intermediate" do not search).
const LEVELS = {
  intermediate: { maxDepth: 2, timeMs: 3000, margin: 12, killers: false, history: false,
                  tt: false, checkExt: false, lmr: false, delta: false, soft: 0, book: false },
  advanced:     { maxDepth: 3, timeMs: 3000, margin: 4,  killers: true,  history: true,
                  tt: false, checkExt: false, lmr: false, delta: true,  soft: 0, book: false },
  expert:       { maxDepth: 40, timeMs: 2000, margin: 0, killers: true,  history: true,
                  tt: true,  checkExt: true,  lmr: true,  delta: true,  soft: 0.45, book: true },
};

// ---------------------------------------------------------------------------
// Constants and evaluation tables
// ---------------------------------------------------------------------------

const MATE = 30000;
const MATE_BOUND = MATE - 256; // scores beyond this are "mate in N"
const INF = 32000;
const MAXPLY = 64;

// internal move flag bits (same as chess.js BITS)
const F_CAPTURE = 2, F_EP = 8, F_PROMO = 16, F_KSIDE = 32, F_QSIDE = 64;

const PI = { p: 0, n: 1, b: 2, r: 3, q: 4, k: 5 };
const VAL = [100, 320, 330, 500, 900, 0];        // evaluation material
const PHASE_W = [0, 1, 1, 2, 4, 0];              // game-phase weights (24 total per side-pair)
const ORD = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 2000 }; // ordering values (king high for MVV-LVA)
const PROMO_IDX = { n: 1, b: 2, r: 3, q: 4 };

// Piece-square tables (white's point of view, rank 8 first: index 0 = a8).
const PST_PAWN = [
   0,  0,  0,  0,  0,  0,  0,  0,
  50, 50, 50, 50, 50, 50, 50, 50,
  10, 10, 20, 30, 30, 20, 10, 10,
   5,  5, 10, 25, 25, 10,  5,  5,
   0,  0,  0, 20, 20,  0,  0,  0,
   5, -5,-10,  0,  0,-10, -5,  5,
   5, 10, 10,-20,-20, 10, 10,  5,
   0,  0,  0,  0,  0,  0,  0,  0];
const PST_KNIGHT = [
 -50,-40,-30,-30,-30,-30,-40,-50,
 -40,-20,  0,  0,  0,  0,-20,-40,
 -30,  0, 10, 15, 15, 10,  0,-30,
 -30,  5, 15, 20, 20, 15,  5,-30,
 -30,  0, 15, 20, 20, 15,  0,-30,
 -30,  5, 10, 15, 15, 10,  5,-30,
 -40,-20,  0,  5,  5,  0,-20,-40,
 -50,-40,-30,-30,-30,-30,-40,-50];
const PST_BISHOP = [
 -20,-10,-10,-10,-10,-10,-10,-20,
 -10,  0,  0,  0,  0,  0,  0,-10,
 -10,  0,  5, 10, 10,  5,  0,-10,
 -10,  5,  5, 10, 10,  5,  5,-10,
 -10,  0, 10, 10, 10, 10,  0,-10,
 -10, 10, 10, 10, 10, 10, 10,-10,
 -10,  5,  0,  0,  0,  0,  5,-10,
 -20,-10,-10,-10,-10,-10,-10,-20];
const PST_ROOK = [
   0,  0,  0,  0,  0,  0,  0,  0,
   5, 10, 10, 10, 10, 10, 10,  5,
  -5,  0,  0,  0,  0,  0,  0, -5,
  -5,  0,  0,  0,  0,  0,  0, -5,
  -5,  0,  0,  0,  0,  0,  0, -5,
  -5,  0,  0,  0,  0,  0,  0, -5,
  -5,  0,  0,  0,  0,  0,  0, -5,
   0,  0,  0,  5,  5,  0,  0,  0];
const PST_QUEEN = [
 -20,-10,-10, -5, -5,-10,-10,-20,
 -10,  0,  0,  0,  0,  0,  0,-10,
 -10,  0,  5,  5,  5,  5,  0,-10,
  -5,  0,  5,  5,  5,  5,  0, -5,
   0,  0,  5,  5,  5,  5,  0, -5,
 -10,  5,  5,  5,  5,  5,  0,-10,
 -10,  0,  5,  0,  0,  0,  0,-10,
 -20,-10,-10, -5, -5,-10,-10,-20];
const PST_KING_MG = [
 -30,-40,-40,-50,-50,-40,-40,-30,
 -30,-40,-40,-50,-50,-40,-40,-30,
 -30,-40,-40,-50,-50,-40,-40,-30,
 -30,-40,-40,-50,-50,-40,-40,-30,
 -20,-30,-30,-40,-40,-30,-30,-20,
 -10,-20,-20,-20,-20,-20,-20,-10,
  20, 20,  0,  0,  0,  0, 20, 20,
  20, 30, 10,  0,  0, 10, 30, 20];
const PST_KING_EG = [
 -50,-40,-30,-20,-20,-30,-40,-50,
 -30,-20,-10,  0,  0,-10,-20,-30,
 -30,-10, 20, 30, 30, 20,-10,-30,
 -30,-10, 30, 40, 40, 30,-10,-30,
 -30,-10, 30, 40, 40, 30,-10,-30,
 -30,-10, 20, 30, 30, 20,-10,-30,
 -30,-30,  0,  0,  0,  0,-30,-30,
 -50,-30,-30,-30,-30,-30,-30,-50];
// Endgame pawns are worth more the further they have advanced.
const PST_PAWN_EG = PST_PAWN.map((v, i) => {
  const row = i >> 3;
  return row >= 1 && row <= 6 ? v + (6 - row) * 6 : v;
});

const PST_MG = [PST_PAWN, PST_KNIGHT, PST_BISHOP, PST_ROOK, PST_QUEEN, PST_KING_MG];
const PST_EG = [PST_PAWN_EG, PST_KNIGHT, PST_BISHOP, PST_ROOK, PST_QUEEN, PST_KING_EG];

// Signed (white +, black -) value tables indexed [(colorIdx*6 + pieceIdx)*128 + sq0x88],
// so a move's evaluation delta is a handful of array reads.
const MGT = new Int16Array(12 * 128);
const EGT = new Int16Array(12 * 128);
for (let ci = 0; ci < 2; ci++) {
  for (let p = 0; p < 6; p++) {
    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++) {
        const sq = row * 16 + col;
        const t = (ci === 0 ? row : 7 - row) * 8 + col; // black uses the mirrored table
        const sign = ci === 0 ? 1 : -1;
        MGT[(ci * 6 + p) * 128 + sq] = sign * (VAL[p] + PST_MG[p][t]);
        EGT[(ci * 6 + p) * 128 + sq] = sign * (VAL[p] + PST_EG[p][t]);
      }
    }
  }
}

// Incremental evaluation delta of a move, written to these globals by applyDelta().
let dMg = 0, dEg = 0, dPh = 0;

/** Compute the (mg, eg, phase) change caused by internal move `m`. */
function applyDelta(m) {
  const ci = m.color === 'w' ? 0 : 1;
  const oi = 1 - ci;
  const pi = PI[m.piece];
  const np = m.promotion ? PI[m.promotion] : pi;
  const fromIdx = (ci * 6 + pi) * 128 + m.from;
  const toIdx = (ci * 6 + np) * 128 + m.to;
  let mg = MGT[toIdx] - MGT[fromIdx];
  let eg = EGT[toIdx] - EGT[fromIdx];
  let ph = 0;
  if (m.captured) {
    const cp = PI[m.captured];
    const csq = (m.flags & F_EP) ? (ci === 0 ? m.to + 16 : m.to - 16) : m.to;
    const ci2 = (oi * 6 + cp) * 128 + csq;
    mg -= MGT[ci2];
    eg -= EGT[ci2];
    ph -= PHASE_W[cp];
  }
  if (m.promotion) ph += PHASE_W[np];
  if (m.flags & (F_KSIDE | F_QSIDE)) {
    // the rook hops over the king
    const rf = (m.flags & F_KSIDE) ? m.to + 1 : m.to - 2;
    const rt = (m.flags & F_KSIDE) ? m.to - 1 : m.to + 1;
    const rb = (ci * 6 + 3) * 128;
    mg += MGT[rb + rt] - MGT[rb + rf];
    eg += EGT[rb + rt] - EGT[rb + rf];
  }
  dMg = mg; dEg = eg; dPh = ph;
}

/** Full evaluation components of a position (white-relative mg, eg and phase). */
function rootEval(chess) {
  let mg = 0, eg = 0, ph = 0;
  const board = chess.board(); // rows from rank 8 down to rank 1
  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      const p = board[r][f];
      if (!p) continue;
      const pi = PI[p.type];
      const idx = ((p.color === 'w' ? 0 : 6) + pi) * 128 + r * 16 + f;
      mg += MGT[idx]; eg += EGT[idx]; ph += PHASE_W[pi];
    }
  }
  return [mg, eg, ph];
}

// ---------------------------------------------------------------------------
// Position adapter: fast path (chess.js internals) with public-API fallback
// ---------------------------------------------------------------------------

const alg = (sq) => 'abcdefgh'[sq & 15] + (8 - (sq >> 4));
const sq0x88 = (s) => (8 - (s.charCodeAt(1) - 48)) * 16 + (s.charCodeAt(0) - 97);

/**
 * Normalised move shape used throughout the engine (chess.js internal format):
 * { color, piece, from, to (0x88 numbers), captured?, promotion?, flags (bits) }
 */
class Pos {
  constructor(chess, allowFast = true) {
    this.c = chess;
    this.fast = allowFast &&
      typeof chess._moves === 'function' && typeof chess._makeMove === 'function' &&
      typeof chess._undoMove === 'function' && typeof chess._isKingAttacked === 'function' &&
      typeof chess._getPositionCount === 'function' &&
      typeof chess._hash === 'bigint' && Array.isArray(chess._history);
  }

  /** All legal moves. */
  moves() {
    if (this.fast) return this.c._moves();
    return this.c.moves({ verbose: true }).map(normalizeVerbose);
  }

  /** Capture / queen-promotion moves for quiescence (pseudo-legal on the fast path). */
  qMoves() {
    const list = this.fast ? this.c._moves({ legal: false }) : this.moves();
    const out = [];
    for (let i = 0; i < list.length; i++) {
      const m = list[i];
      if (m.captured || m.promotion === 'q') out.push(m);
    }
    return out;
  }

  make(m) {
    if (this.fast) this.c._makeMove(m);
    else this.c.move({ from: m._v.from, to: m._v.to, promotion: m._v.promotion });
  }
  undo() { if (this.fast) this.c._undoMove(); else this.c.undo(); }

  /** True if the side that just moved (`color`) left its own king attacked (pseudo-legal check). */
  illegal(color) { return this.fast ? this.c._isKingAttacked(color) : false; }
  inCheck() { return this.c.isCheck(); }
  turn() { return this.c.turn(); }
  insufficient() { return this.c.isInsufficientMaterial(); }

  /** 52-bit numeric position key (zobrist hash from chess.js). */
  key() {
    return this.fast ? Number(BigInt.asUintN(52, this.c._hash))
                     : parseInt(this.c.hash().slice(-13), 16);
  }

  /** Fifty-move rule, or the position already occurred in the real game history. */
  drawByRule() {
    const c = this.c;
    return this.fast ? (c._halfMoves >= 100 || c._getPositionCount(c._hash) >= 1)
                     : (c.isDrawByFiftyMoves() || c.isThreefoldRepetition());
  }

  depth() { return this.fast ? this.c._history.length : this.c.history().length; }
  toMove(m) {
    const out = this.fast ? { from: alg(m.from), to: alg(m.to) } : { from: m._v.from, to: m._v.to };
    if (m.promotion) out.promotion = m.promotion;
    return out;
  }
}

const FLAG_BITS = { c: 2, b: 4, e: 8, p: 16, k: 32, q: 64 };
function normalizeVerbose(v) {
  let flags = 0;
  for (const ch of v.flags) flags |= FLAG_BITS[ch] || 1;
  return { color: v.color, piece: v.piece, from: sq0x88(v.from), to: sq0x88(v.to),
           captured: v.captured, promotion: v.promotion, flags, _v: v };
}

// ---------------------------------------------------------------------------
// Transposition table (module-level so it survives between moves)
// ---------------------------------------------------------------------------

const TT_SIZE = 1 << 20;
let TT_KEY = null, TT_SCORE = null, TT_DEPTH = null, TT_FLAG = null, TT_MOVE = null;
function ensureTT() {
  if (TT_KEY) return;
  TT_KEY = new Float64Array(TT_SIZE);
  TT_SCORE = new Int16Array(TT_SIZE);
  TT_DEPTH = new Int8Array(TT_SIZE);
  TT_FLAG = new Int8Array(TT_SIZE); // 0 exact, 1 lower bound, 2 upper bound
  TT_MOVE = new Int32Array(TT_SIZE);
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

// ---------------------------------------------------------------------------
// Searcher
// ---------------------------------------------------------------------------

class Searcher {
  constructor(pos, cfg, deadline, rng, margin) {
    this.pos = pos;
    this.cfg = cfg;
    this.deadline = deadline;
    this.rng = rng;
    this.margin = margin;
    this.nodes = 0;
    this.stopped = false;
    this.path = new Float64Array(MAXPLY + 4);        // zobrist keys along the current line
    this.killers = new Int32Array((MAXPLY + 4) * 2);
    this.hist = new Int32Array(2 * 128 * 128);
    this.sign = pos.turn() === 'w' ? 1 : -1;         // root side-to-move sign
    this.rootIdx = this.sign === 1 ? 0 : 1;
    if (cfg.tt) ensureTT();
  }

  tick() {
    if ((++this.nodes & 511) === 0 && now() > this.deadline) this.stopped = true;
    return this.stopped;
  }

  /** Static eval from the point of view of the side to move at `ply`. */
  evalStatic(mg, eg, ph, ply) {
    if (ph > 24) ph = 24;
    const v = ((mg * ph + eg * (24 - ph)) / 24) | 0;
    return (ply & 1) ? -v * this.sign : v * this.sign;
  }

  /** Assign ordering keys/scores and sort best-first. */
  order(moves, ply, ttMove, quiet) {
    const killers = this.killers, hist = this.hist, cfg = this.cfg;
    const k0 = killers[ply * 2], k1 = killers[ply * 2 + 1];
    const side = ((ply & 1) ? 1 - this.rootIdx : this.rootIdx) * 16384;
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      m.k = (((m.from << 7) | m.to) << 3) | (m.promotion ? PROMO_IDX[m.promotion] : 0);
      let s;
      if (m.k === ttMove) s = 20000000;
      else if (m.captured) s = 1000000 + ORD[m.captured] * 10 - ((ORD[m.piece] / 10) | 0); // MVV-LVA
      else if (m.promotion) s = 900000 + ORD[m.promotion];
      else if (quiet) s = 0;
      else if (cfg.killers && m.k === k0) s = 800000;
      else if (cfg.killers && m.k === k1) s = 799999;
      else if (cfg.history) s = Math.min(hist[side + ((m.from << 7) | m.to)], 700000);
      else s = 0;
      m.s = s;
    }
    moves.sort((a, b) => b.s - a.s);
  }

  quiesce(alpha, beta, ply, mg, eg, ph) {
    if (this.tick()) return 0;
    const pos = this.pos;
    if (ply >= MAXPLY) return this.evalStatic(mg, eg, ph, ply);

    const inCheck = pos.inCheck();
    let moves, best, stand = -INF;
    if (inCheck) {
      // No stand-pat while in check: search every evasion.
      moves = pos.moves();
      if (moves.length === 0) return -MATE + ply;
      best = -INF;
    } else {
      stand = this.evalStatic(mg, eg, ph, ply);
      if (stand >= beta) return stand;
      if (stand > alpha) alpha = stand;
      best = stand;
      moves = pos.qMoves();
    }
    this.order(moves, ply, 0, true);

    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      // Delta pruning: even winning the victim cannot lift us to alpha.
      if (this.cfg.delta && !inCheck && !m.promotion && stand + ORD[m.captured] + 200 <= alpha) continue;
      applyDelta(m);
      const nmg = mg + dMg, neg = eg + dEg, nph = ph + dPh;
      pos.make(m);
      if (!inCheck && pos.illegal(m.color)) { pos.undo(); continue; }
      const score = -this.quiesce(-beta, -alpha, ply + 1, nmg, neg, nph);
      pos.undo();
      if (this.stopped) return 0;
      if (score > best) {
        best = score;
        if (score > alpha) {
          alpha = score;
          if (alpha >= beta) break;
        }
      }
    }
    return best;
  }

  negamax(depth, alpha, beta, ply, mg, eg, ph) {
    if (this.tick()) return 0;
    const pos = this.pos, cfg = this.cfg;
    const key = pos.key();

    // Draws: fifty-move / repetition of the real game, or a repeat inside the search line.
    if (pos.drawByRule()) return 0;
    const path = this.path;
    for (let i = ply - 2; i >= 0; i -= 2) if (path[i] === key) return 0;
    path[ply] = key;
    if (ph <= 1 && pos.insufficient()) return 0;
    if (ply >= MAXPLY) return this.evalStatic(mg, eg, ph, ply);

    const inCheck = pos.inCheck();
    if (inCheck && cfg.checkExt && ply < MAXPLY - 8) depth++;
    if (depth <= 0) return this.quiesce(alpha, beta, ply, mg, eg, ph);

    // Transposition table probe
    const origAlpha = alpha;
    let ttMove = 0, ttIdx = 0;
    const k1 = key + 1; // so that an empty slot (0) never matches
    if (cfg.tt) {
      ttIdx = key % TT_SIZE;
      if (TT_KEY[ttIdx] === k1) {
        ttMove = TT_MOVE[ttIdx];
        if (TT_DEPTH[ttIdx] >= depth) {
          let s = TT_SCORE[ttIdx];
          if (s > MATE_BOUND) s -= ply; else if (s < -MATE_BOUND) s += ply;
          const f = TT_FLAG[ttIdx];
          if (f === 0) return s;
          if (f === 1) { if (s > alpha) alpha = s; } else if (s < beta) beta = s;
          if (alpha >= beta) return s;
        }
      }
    }

    const moves = pos.moves();
    if (moves.length === 0) return inCheck ? -MATE + ply : 0; // mate (sooner = worse) or stalemate
    this.order(moves, ply, ttMove, false);

    const sideBase = ((ply & 1) ? 1 - this.rootIdx : this.rootIdx) * 16384;
    let best = -INF, bestKey = 0;
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      applyDelta(m);
      const nmg = mg + dMg, neg = eg + dEg, nph = ph + dPh;
      pos.make(m);
      let score;
      if (cfg.lmr && i >= 3 && depth >= 3 && !inCheck && !m.captured && !m.promotion &&
          m.s < 700000 && !pos.inCheck()) {
        // Late move reduction: search quiet late moves shallower with a null window first.
        score = -this.negamax(depth - 2, -alpha - 1, -alpha, ply + 1, nmg, neg, nph);
        if (score > alpha && !this.stopped) {
          score = -this.negamax(depth - 1, -beta, -alpha, ply + 1, nmg, neg, nph);
        }
      } else {
        score = -this.negamax(depth - 1, -beta, -alpha, ply + 1, nmg, neg, nph);
      }
      pos.undo();
      if (this.stopped) return 0;
      if (score > best) {
        best = score; bestKey = m.k;
        if (score > alpha) {
          alpha = score;
          if (alpha >= beta) {
            if (!m.captured && !m.promotion) { // quiet cutoff: remember it
              if (cfg.killers && this.killers[ply * 2] !== m.k) {
                this.killers[ply * 2 + 1] = this.killers[ply * 2];
                this.killers[ply * 2] = m.k;
              }
              if (cfg.history) this.hist[sideBase + ((m.from << 7) | m.to)] += depth * depth;
            }
            break;
          }
        }
      }
    }

    if (cfg.tt && !this.stopped) {
      if (TT_KEY[ttIdx] !== k1 || depth >= TT_DEPTH[ttIdx]) {
        let s = best;
        if (s > MATE_BOUND) s += ply; else if (s < -MATE_BOUND) s -= ply;
        TT_KEY[ttIdx] = k1;
        TT_SCORE[ttIdx] = s;
        TT_DEPTH[ttIdx] = depth;
        TT_FLAG[ttIdx] = best <= origAlpha ? 2 : (best >= beta ? 1 : 0);
        TT_MOVE[ttIdx] = bestKey;
      }
    }
    return best;
  }

  /**
   * Search every root move to `depth`. Moves within `margin` of the best get an
   * exact score so the caller can pick randomly among near-equal moves.
   * Returns null when the search was aborted by the deadline.
   */
  rootIteration(depth, moves, rootEval0) {
    const pos = this.pos;
    let best = -INF;
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      const margin = (best > MATE_BOUND || best < -MATE_BOUND) ? 0 : this.margin;
      const a = i === 0 ? -INF : best - margin;
      applyDelta(m);
      const nmg = rootEval0[0] + dMg, neg = rootEval0[1] + dEg, nph = rootEval0[2] + dPh;
      pos.make(m);
      const score = -this.negamax(depth - 1, -INF, -a, 1, nmg, neg, nph);
      pos.undo();
      if (this.stopped) return null;
      m.rs = score;
      m.exact = i === 0 || score > a;
      if (score > best) best = score;
    }
    const margin = (best > MATE_BOUND || best < -MATE_BOUND) ? 0 : this.margin;
    const candidates = moves.filter((m) => m.exact && m.rs >= best - margin);
    return { best, candidates };
  }

  /** Iterative deepening driver. Returns the chosen internal move. */
  run(rootMoves) {
    const pos = this.pos, cfg = this.cfg;
    const start = now();
    const budget = this.deadline - start;
    const eval0 = rootEval(pos.c);
    this.path[0] = pos.key();
    this.order(rootMoves, 0, 0, false);

    let result = null;
    for (let depth = 1; depth <= cfg.maxDepth; depth++) {
      // Do not begin an iteration that is unlikely to finish.
      if (depth > 1 && cfg.soft && now() - start > budget * cfg.soft) break;
      const it = this.rootIteration(depth, rootMoves, eval0);
      if (!it) break; // timed out: keep the last completed iteration
      result = it;
      rootMoves.sort((a, b) => b.rs - a.rs); // best-first for the next iteration
      if (it.best > MATE_BOUND) break;       // forced mate found
    }
    if (!result) return rootMoves[0];        // out of time before depth 1 finished
    // Quiescence sees an unstoppable promotion as "already happening", so delaying it can
    // look equal; when a queen promotion is among the near-equal moves, just play it.
    let pool = result.candidates;
    const promos = pool.filter((m) => m.promotion === 'q');
    if (promos.length) pool = promos;
    return pool[(this.rng() * pool.length) | 0];
  }
}

// ---------------------------------------------------------------------------
// Opening book (expert only): lines in SAN, keyed by the first four FEN fields
// ---------------------------------------------------------------------------

const BOOK_LINES = [
  'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 d6 c3 O-O h3',
  'e4 e5 Nf3 Nc6 Bb5 Nf6 O-O Nxe4 d4 Nd6 Bxc6 dxc6 dxe5 Nf5 Qxd8+ Kxd8',
  'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Nxe4 d4 b5 Bb3 d5 dxe5 Be6',
  'e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3 d6 O-O O-O',
  'e4 e5 Nf3 Nc6 Bc4 Nf6 d4 exd4 O-O Nxe4 Re1 d5 Bxd5 Qxd5 Nc3 Qa5',
  'e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Nf6 Nc3 Bb4 Nxc6 bxc6 Bd3 d5 exd5 cxd5',
  'e4 e5 Nf3 Nc6 Nc3 Nf6 Bb5 Bb4 O-O O-O d3 d6 Bg5 Bxc3 bxc3 Qe7',
  'e4 e5 Nf3 Nf6 Nxe5 d6 Nf3 Nxe4 d4 d5 Bd3 Nc6 O-O Be7',
  'e4 e5 Nf3 d6 d4 Nf6 Nc3 Nbd7 Bc4 Be7',
  'e4 e5 Nc3 Nc6 Bc4 Nf6 d3 Bc5 Nf3 d6',
  'e4 e5 f4 exf4 Nf3 g5 h4 g4 Ne5 Nf6 Bc4 d5 exd5 Bd6',
  'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be3 e5 Nb3 Be6 f3 Be7',
  'e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 Nf6 Nc3 d6 Bg5 e6 Qd2 Be7 O-O-O O-O',
  'e4 c5 Nf3 e6 d4 cxd4 Nxd4 Nc6 Nc3 Qc7 Be3 a6 Be2 Nf6',
  'e4 c5 Nf3 Nc6 Bb5 g6 O-O Bg7 Re1 Nf6 c3 O-O d4 cxd4 cxd4 d5',
  'e4 c5 c3 d5 exd5 Qxd5 d4 Nf6 Nf3 e6 Be2 Nc6',
  'e4 c5 Nc3 Nc6 g3 g6 Bg2 Bg7 d3 d6 Be3 e6',
  'e4 e6 d4 d5 Nc3 Nf6 Bg5 Be7 e5 Nfd7 Bxe7 Qxe7',
  'e4 e6 d4 d5 Nc3 Bb4 e5 c5 a3 Bxc3+ bxc3 Ne7',
  'e4 e6 d4 d5 Nd2 Nf6 e5 Nfd7 Bd3 c5 c3 Nc6 Ne2',
  'e4 c6 d4 d5 Nc3 dxe4 Nxe4 Bf5 Ng3 Bg6 h4 h6 Nf3 Nd7',
  'e4 c6 d4 d5 e5 Bf5 Nf3 e6 Be2 c5 O-O Nc6',
  'e4 d5 exd5 Qxd5 Nc3 Qa5 d4 Nf6 Nf3 c6 Bc4 Bf5',
  'e4 g6 d4 Bg7 Nc3 d6 Nf3 Nf6 Be2 O-O O-O',
  'e4 d6 d4 Nf6 Nc3 g6 Nf3 Bg7 Be2 O-O O-O Bg4',
  'e4 Nf6 e5 Nd5 d4 d6 Nf3 dxe5 Nxe5 c6',
  'd4 d5 c4 e6 Nc3 Nf6 Bg5 Be7 e3 O-O Nf3 h6 Bh4 b6',
  'd4 d5 c4 c6 Nf3 Nf6 Nc3 dxc4 a4 Bf5 e3 e6 Bxc4 Bb4',
  'd4 d5 c4 dxc4 Nf3 Nf6 e3 e6 Bxc4 c5 O-O a6',
  'd4 d5 Nf3 Nf6 Bf4 e6 e3 c5 c3 Nc6 Nbd2 Bd6 Bg3 O-O',
  'd4 d5 c4 e6 Nf3 Nf6 Nc3 Be7 Bf4 O-O e3 Nbd7',
  'd4 Nf6 c4 e6 Nc3 Bb4 e3 O-O Bd3 d5 Nf3 c5 O-O Nc6',
  'd4 Nf6 c4 e6 Nf3 b6 g3 Bb7 Bg2 Be7 O-O O-O Nc3 Ne4',
  'd4 Nf6 c4 e6 g3 d5 Bg2 Be7 Nf3 O-O O-O dxc4',
  'd4 Nf6 c4 g6 Nc3 Bg7 e4 d6 Nf3 O-O Be2 e5 O-O Nc6',
  'd4 Nf6 c4 g6 Nc3 d5 cxd5 Nxd5 e4 Nxc3 bxc3 Bg7 Nf3 c5',
  'd4 Nf6 Nf3 g6 g3 Bg7 Bg2 O-O O-O d6 c4 Nbd7 Nc3 e5',
  'd4 Nf6 Bg5 Ne4 Bf4 c5 f3 Qa5+ c3 Nf6 d5 Qb6',
  'd4 d6 Nf3 Nf6 c4 Nbd7 Nc3 e5 e4 Be7',
  'd4 f5 g3 Nf6 Bg2 g6 Nf3 Bg7 O-O O-O c4 d6',
  'c4 e5 Nc3 Nf6 Nf3 Nc6 g3 d5 cxd5 Nxd5 Bg2 Nb6 O-O Be7',
  'c4 c5 Nf3 Nf6 Nc3 Nc6 g3 g6 Bg2 Bg7 O-O O-O',
  'Nf3 d5 g3 Nf6 Bg2 e6 O-O Be7 d3 O-O Nbd2 c5 e4 Nc6',
  'Nf3 Nf6 c4 g6 Nc3 Bg7 e4 d6 d4 O-O Be2 e5 O-O Nc6',
  'Nf3 d5 d4 Nf6 c4 e6 Nc3 Be7 Bf4 O-O e3 c5 dxc5 Bxc5',
  'b3 e5 Bb2 Nc6 e3 d5 Bb5 Bd6',
];

let bookMap = null;
const fenKey = (fen) => fen.split(' ').slice(0, 4).join(' ');

/** Build the book lazily by replaying each line on a fresh board of the same class. */
function buildBook(chess) {
  bookMap = new Map();
  const Ctor = chess.constructor;
  for (const line of BOOK_LINES) {
    try {
      const c = new Ctor();
      for (const san of line.split(' ')) {
        const key = fenKey(c.fen());
        const mv = c.move(san);
        let arr = bookMap.get(key);
        if (!arr) bookMap.set(key, (arr = []));
        arr.push({ from: mv.from, to: mv.to, promotion: mv.promotion });
      }
    } catch (e) { /* skip the broken tail of a line */ }
  }
}

function bookMove(chess, pos, rootMoves, rng) {
  if (!bookMap) buildBook(chess);
  const entries = bookMap.get(fenKey(chess.fen()));
  if (!entries) return null;
  // Only play entries that are legal here (duplicates act as weights).
  const legal = entries.filter((e) => rootMoves.some((m) => {
    const t = pos.toMove(m);
    return t.from === e.from && t.to === e.to && t.promotion === e.promotion;
  }));
  if (!legal.length) return null;
  const e = legal[(rng() * legal.length) | 0];
  return e.promotion ? { from: e.from, to: e.to, promotion: e.promotion } : { from: e.from, to: e.to };
}

/** Number of distinct book positions (useful for tests/diagnostics). */
export function bookSize(chess) {
  if (!bookMap) buildBook(chess);
  return bookMap.size;
}

// ---------------------------------------------------------------------------
// Non-searching bots
// ---------------------------------------------------------------------------

/** Pip: greedy for captures/checks, noisy, and blunders now and then. */
function pickBeginner(pos, moves, rng) {
  if (rng() < 0.2) return moves[(rng() * moves.length) | 0]; // pure random move
  let best = null, bestScore = -Infinity;
  for (const m of moves) {
    let s = rng() * 60;
    if (m.captured) s += ORD[m.captured] / 8;
    if (m.promotion === 'q') s += 60;
    pos.make(m);
    if (pos.inCheck()) s += 20;
    pos.undo();
    if (s > bestScore) { bestScore = s; best = m; }
  }
  return best;
}

/** Rook-ie: one-ply material evaluation plus noise. */
function pickCasual(pos, moves, rng) {
  let best = null, bestScore = -Infinity;
  for (const m of moves) {
    let s = (m.captured ? VAL[PI[m.captured]] : 0) + (m.promotion ? VAL[PI[m.promotion]] - 100 : 0);
    s += (rng() - 0.5) * 240; // +/- 120 cp of noise
    pos.make(m);
    if (pos.c.isCheckmate()) s += 10000;
    else if (pos.inCheck()) s += 15;
    pos.undo();
    if (s > bestScore) { bestScore = s; best = m; }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Pick a move for the side to move in `chess`.
 *
 * @param {object} chess  chess.js Chess instance (restored before returning)
 * @param {string} botId  one of BOTS[].id
 * @param {object} [opts] { timeMs, rng, useInternals }
 * @returns {{from:string,to:string,promotion?:string}|null} null if the game is over
 */
export function chooseMove(chess, botId, opts = {}) {
  if (!BOTS.some((b) => b.id === botId)) throw new Error(`Unknown bot: ${botId}`);
  if (chess.isGameOver()) return null;

  const rng = opts.rng || Math.random;
  const pos = new Pos(chess, opts.useInternals !== false);
  const baseDepth = pos.depth();
  try {
    const rootMoves = pos.moves();
    if (rootMoves.length === 0) return null;
    if (rootMoves.length === 1) return pos.toMove(rootMoves[0]);

    let chosen;
    if (botId === 'random') {
      chosen = rootMoves[(rng() * rootMoves.length) | 0];
    } else if (botId === 'beginner') {
      chosen = pickBeginner(pos, rootMoves, rng);
    } else if (botId === 'casual') {
      chosen = pickCasual(pos, rootMoves, rng);
    } else {
      const cfg = LEVELS[botId];
      if (cfg.book && opts.book !== false) {
        const b = bookMove(chess, pos, rootMoves, rng);
        if (b) return b;
      }
      const timeMs = opts.timeMs > 0 ? opts.timeMs : cfg.timeMs;
      const searcher = new Searcher(pos, cfg, now() + timeMs, rng, cfg.margin);
      chosen = searcher.run(rootMoves);
    }
    return pos.toMove(chosen);
  } finally {
    // Guarantee the caller's position is untouched even on errors.
    while (pos.depth() > baseDepth) pos.undo();
  }
}
