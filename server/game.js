// Live game state: rules (chess.js), server-authoritative clocks, draw offers, rematches.
import { Chess } from 'chess.js';
import { randomBytes } from 'node:crypto';
import { TIME_CONTROLS, categoryOf } from './rating.js';
import * as chaos from '../public/js/abilities.js';

export const newId = (n = 8) => randomBytes(n).toString('base64url').slice(0, n);

export class Game {
  /** white/black: { key, userId|null, name, rating|null } */
  constructor({ white, black, tc, rated, mode = 'classic', onEnd, onUpdate }) {
    this.id = newId();
    this.chess = new Chess();
    this.white = white; this.black = black;
    this.mode = mode;
    this.cs = mode === 'chaos' ? chaos.createChaosState() : null;
    this.log = [];   // { kind: 'move'|'ability', by, san|text, from, to, fen }
    this.plies = 0;  // turn-ending actions (moves + turn-ending abilities)
    this.tc = tc; this.rated = rated; this.category = categoryOf(tc, mode);
    const { base, inc } = TIME_CONTROLS[tc];
    this.inc = inc * 1000;
    this.clock = { w: base * 1000, b: base * 1000 };
    this.lastTick = Date.now();
    this.startedAt = Date.now();
    this.drawOffer = null; // 'w' | 'b'
    this.rematch = new Set();
    this.result = null; // { result, reason, winner }
    this.chat = [];
    this.onEnd = onEnd; this.onUpdate = onUpdate;
    this.armTimer();
  }
  get clockRunning() { return !this.result && this.plies >= 2; }
  colorOf(key) { return this.white.key === key ? 'w' : this.black.key === key ? 'b' : null; }
  player(color) { return color === 'w' ? this.white : this.black; }

  /** Clocks only run after both sides have moved; before that a 30s abort timer applies. */
  liveClock() {
    const c = { ...this.clock };
    if (this.clockRunning) c[this.chess.turn()] -= Date.now() - this.lastTick;
    return c;
  }
  armTimer() {
    clearTimeout(this.timer);
    if (this.result) return;
    if (!this.clockRunning) {
      this.timer = setTimeout(() => this.finish('*', 'aborted (no first move)'), 30_000);
      return;
    }
    const left = this.liveClock()[this.chess.turn()];
    this.timer = setTimeout(() => this.checkFlag(), Math.max(0, left) + 20);
  }
  checkFlag() {
    if (this.result) return;
    const turn = this.chess.turn();
    if (this.clockRunning && this.liveClock()[turn] <= 0) {
      this.clock[turn] = 0;
      const other = turn === 'w' ? 'b' : 'w';
      // Insufficient material for the side with time left => draw
      if (this.insufficientFor(other)) this.finish('1/2-1/2', 'timeout vs insufficient material');
      else this.finish(other === 'w' ? '1-0' : '0-1', 'timeout');
    } else this.armTimer();
  }
  insufficientFor(color) {
    const pieces = this.chess.board().flat().filter((p) => p && p.color === color && p.type !== 'k');
    return pieces.length === 0 || (pieces.length === 1 && (pieces[0].type === 'n' || pieces[0].type === 'b'));
  }

  move(key, mv) {
    if (this.result) return 'Game is over';
    const color = this.colorOf(key);
    if (!color) return 'You are not playing';
    if (color !== this.chess.turn()) return 'Not your turn';
    if (this.clockRunning && this.liveClock()[color] <= 0) { this.checkFlag(); return 'Out of time'; }
    let made;
    if (this.cs) {
      const r = chaos.makeMove(this.chess, this.cs, mv);
      if (r.error) return r.error;
      made = r;
    } else {
      try { made = this.chess.move({ from: mv.from, to: mv.to, promotion: mv.promotion || 'q' }); } catch { return 'Illegal move'; }
    }
    this.plies++;
    this.log.push({ kind: 'move', by: color, san: made.san, from: made.from, to: made.to, fen: this.chess.fen(), extra: !!made.extraMove });
    this.afterAction(color, true);
    this.onUpdate(this, { san: made.san, from: made.from, to: made.to });
    return null;
  }
  /** Clock bookkeeping + end-of-game detection after a move or ability. */
  afterAction(color, endsTurn) {
    const now = Date.now();
    if (endsTurn && this.plies > 2) this.clock[color] += this.inc - (now - this.lastTick);
    else if (this.plies > 2) this.clock[color] -= now - this.lastTick;
    if (this.plies >= 2) this.lastTick = now;
    if (this.drawOffer && this.drawOffer !== color) this.drawOffer = null; // acting declines an offer
    const st = this.cs ? chaos.gameStatus(this.chess, this.cs) : this.classicStatus();
    if (st) this.finish(st.result, st.reason);
    else this.armTimer();
  }
  classicStatus() {
    const c = this.chess, mover = c.turn() === 'w' ? 'b' : 'w';
    if (c.isCheckmate()) return { result: mover === 'w' ? '1-0' : '0-1', reason: 'checkmate' };
    if (c.isStalemate()) return { result: '1/2-1/2', reason: 'stalemate' };
    if (c.isInsufficientMaterial()) return { result: '1/2-1/2', reason: 'insufficient material' };
    if (c.isThreefoldRepetition()) return { result: '1/2-1/2', reason: 'threefold repetition' };
    if (c.isDraw()) return { result: '1/2-1/2', reason: '50-move rule' };
    return null;
  }
  /** Validate an ability without changing anything. */
  checkAbility(key, abilityId, targets) {
    if (this.result) return 'Game is over';
    if (!this.cs) return 'Abilities are only available in Chaos mode';
    const color = this.colorOf(key);
    if (!color) return 'You are not playing';
    if (this.clockRunning && this.liveClock()[color] <= 0) return 'Out of time';
    const err = chaos.canUseAbility(this.chess, this.cs, color, abilityId);
    if (err) return err;
    // dry-run on copies so credits are only charged for a valid use
    const c2 = new Chess(this.chess.fen());
    const r = chaos.useAbility(c2, structuredClone(this.cs), color, abilityId, targets || []);
    return r.error || null;
  }
  useAbility(key, abilityId, targets) {
    const err = this.checkAbility(key, abilityId, targets);
    if (err) return err;
    const color = this.colorOf(key);
    const r = chaos.useAbility(this.chess, this.cs, color, abilityId, targets || []);
    if (r.error) return r.error;
    if (r.endsTurn) this.plies++;
    this.log.push({ kind: 'ability', by: color, text: r.text, ability: abilityId, targets, fen: this.chess.fen() });
    this.afterAction(color, r.endsTurn);
    this.onUpdate(this, { ability: abilityId, text: r.text, by: color });
    return null;
  }
  resign(key) {
    const color = this.colorOf(key);
    if (!color || this.result) return;
    if (this.plies < 2) return this.finish('*', 'aborted');
    this.finish(color === 'w' ? '0-1' : '1-0', 'resignation');
  }
  offerDraw(key) {
    const color = this.colorOf(key);
    if (!color || this.result || this.plies < 2) return;
    if (this.drawOffer && this.drawOffer !== color) return this.finish('1/2-1/2', 'agreement');
    this.drawOffer = color;
    this.onUpdate(this);
  }
  declineDraw(key) {
    const color = this.colorOf(key);
    if (color && this.drawOffer && this.drawOffer !== color) { this.drawOffer = null; this.onUpdate(this); }
  }
  finish(result, reason) {
    if (this.result) return;
    if (this.clockRunning) this.clock = this.liveClock();
    clearTimeout(this.timer);
    this.result = { result, reason };
    this.endedAt = Date.now();
    this.onEnd(this);
  }
  pgn() {
    if (this.cs) return this.chaosPgn();
    this.chess.setHeader('Event', `Chess Arena ${this.rated ? 'rated' : 'casual'} ${this.tc}`);
    this.chess.setHeader('Site', 'Chess Arena');
    this.chess.setHeader('Date', new Date(this.startedAt).toISOString().slice(0, 10).replace(/-/g, '.'));
    this.chess.setHeader('White', this.white.name);
    this.chess.setHeader('Black', this.black.name);
    this.chess.setHeader('Result', this.result?.result || '*');
    this.chess.setHeader('TimeControl', this.tc.replace('+', '*60+').replace(/^(\d+)\*60/, (_, m) => String(m * 60)));
    return this.chess.pgn();
  }
  /** Chaos games can't be replayed as standard PGN; abilities are written as comments. */
  chaosPgn() {
    const head = [['Event', `Chess Arena chaos ${this.tc}`], ['Site', 'Chess Arena'], ['White', this.white.name], ['Black', this.black.name],
      ['Result', this.result?.result || '*'], ['Variant', 'Chaos (abilities)']].map(([k, v]) => `[${k} "${String(v).replace(/"/g, '')}"]`).join('\n');
    const body = this.log.map((e) => (e.kind === 'move' ? e.san : `{${e.by === 'w' ? 'White' : 'Black'}: ${e.text}}`)).join(' ');
    return `${head}\n\n${body} ${this.result?.result || '*'}`;
  }
  publicState() {
    return {
      id: this.id, tc: this.tc, rated: this.rated, category: this.category,
      white: { name: this.white.name, rating: this.white.rating, guest: !this.white.userId },
      black: { name: this.black.name, rating: this.black.rating, guest: !this.black.userId },
      mode: this.mode, moves: this.log,
      chaos: this.cs ? { state: this.cs, effects: chaos.effectsView(this.cs) } : null,
      fen: this.chess.fen(), turn: this.chess.turn(), clock: this.liveClock(), clockRunning: this.clockRunning,
      drawOffer: this.drawOffer, result: this.result, rematch: [...this.rematch], chat: this.chat.slice(-50),
      check: this.chess.inCheck(), serverTime: Date.now(),
    };
  }
}
