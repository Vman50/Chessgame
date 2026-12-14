// Live game state: rules (chess.js), server-authoritative clocks, draw offers, rematches.
import { Chess } from 'chess.js';
import { randomBytes } from 'node:crypto';
import { TIME_CONTROLS, categoryOf } from './rating.js';

export const newId = (n = 8) => randomBytes(n).toString('base64url').slice(0, n);

export class Game {
  /** white/black: { key, userId|null, name, rating|null } */
  constructor({ white, black, tc, rated, onEnd, onUpdate }) {
    this.id = newId();
    this.chess = new Chess();
    this.white = white; this.black = black;
    this.tc = tc; this.rated = rated; this.category = categoryOf(tc);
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
  get ply() { return this.chess.history().length; }
  get clockRunning() { return !this.result && this.ply >= 2; }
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
    try { made = this.chess.move({ from: mv.from, to: mv.to, promotion: mv.promotion || 'q' }); } catch { return 'Illegal move'; }
    const now = Date.now();
    if (this.ply > 2) this.clock[color] -= now - this.lastTick;
    if (this.ply > 2) this.clock[color] += this.inc;
    this.lastTick = now;
    if (this.drawOffer && this.drawOffer !== color) this.drawOffer = null; // moving declines an offer
    const c = this.chess;
    if (c.isCheckmate()) this.finish(color === 'w' ? '1-0' : '0-1', 'checkmate');
    else if (c.isStalemate()) this.finish('1/2-1/2', 'stalemate');
    else if (c.isInsufficientMaterial()) this.finish('1/2-1/2', 'insufficient material');
    else if (c.isThreefoldRepetition()) this.finish('1/2-1/2', 'threefold repetition');
    else if (c.isDraw()) this.finish('1/2-1/2', '50-move rule');
    else this.armTimer();
    this.onUpdate(this, { san: made.san, from: made.from, to: made.to });
    return null;
  }
  resign(key) {
    const color = this.colorOf(key);
    if (!color || this.result) return;
    if (this.ply < 2) return this.finish('*', 'aborted');
    this.finish(color === 'w' ? '0-1' : '1-0', 'resignation');
  }
  offerDraw(key) {
    const color = this.colorOf(key);
    if (!color || this.result || this.ply < 2) return;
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
    this.chess.setHeader('Event', `Chess Arena ${this.rated ? 'rated' : 'casual'} ${this.tc}`);
    this.chess.setHeader('Site', 'Chess Arena');
    this.chess.setHeader('Date', new Date(this.startedAt).toISOString().slice(0, 10).replace(/-/g, '.'));
    this.chess.setHeader('White', this.white.name);
    this.chess.setHeader('Black', this.black.name);
    this.chess.setHeader('Result', this.result?.result || '*');
    this.chess.setHeader('TimeControl', this.tc.replace('+', '*60+').replace(/^(\d+)\*60/, (_, m) => String(m * 60)));
    return this.chess.pgn();
  }
  publicState() {
    return {
      id: this.id, tc: this.tc, rated: this.rated, category: this.category,
      white: { name: this.white.name, rating: this.white.rating, guest: !this.white.userId },
      black: { name: this.black.name, rating: this.black.rating, guest: !this.black.userId },
      moves: this.chess.history({ verbose: true }).map((m) => ({ san: m.san, from: m.from, to: m.to })),
      fen: this.chess.fen(), turn: this.chess.turn(), clock: this.liveClock(), clockRunning: this.clockRunning,
      drawOffer: this.drawOffer, result: this.result, rematch: [...this.rematch], chat: this.chat.slice(-50),
      check: this.chess.inCheck(), serverTime: Date.now(),
    };
  }
}
