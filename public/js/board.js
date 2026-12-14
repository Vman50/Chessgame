// Interactive chessboard: click-to-move and drag-and-drop, legal-move hints, promotion picker.
import { Chess } from '../vendor/chess.js';

const GLYPH = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };
const FILES = 'abcdefgh';

export class Board {
  /**
   * opts.onMove(from, to, promotion) -> called for a legal user move
   * opts.canMove(color) -> whether the user may move pieces of `color` right now
   * opts.filterMoves(moves) -> optional extra rules (Chaos mode: frozen/shielded pieces)
   * opts.effects() -> optional [{ type: 'shield'|'freeze', square }] drawn as badges
   */
  constructor(el, opts = {}) {
    this.el = el; this.opts = opts;
    this.orientation = opts.orientation || 'w';
    this.chess = new Chess();
    this.selected = null; this.lastMove = null; this.premove = null;
    this.el.classList.add('board');
    this.el.addEventListener('pointerdown', (e) => this.onDown(e));
    window.addEventListener('pointermove', (this._mv = (e) => this.onDrag(e)));
    window.addEventListener('pointerup', (this._up = (e) => this.onUp(e)));
    this.render();
  }
  destroy() { window.removeEventListener('pointermove', this._mv); window.removeEventListener('pointerup', this._up); }
  setOrientation(c) { this.orientation = c; this.render(); }
  flip() { this.setOrientation(this.orientation === 'w' ? 'b' : 'w'); }
  /** fen: string; lastMove: {from,to}|null */
  setPosition(fen, lastMove = null) {
    this.chess.load(fen);
    this.lastMove = lastMove; this.selected = null;
    this.render();
  }
  squares() {
    const ranks = [8, 7, 6, 5, 4, 3, 2, 1], files = [...FILES];
    if (this.orientation === 'b') { ranks.reverse(); files.reverse(); }
    return ranks.flatMap((r) => files.map((f) => f + r));
  }
  legalFrom(sq) {
    const ms = this.chess.moves({ square: sq, verbose: true });
    return this.opts.filterMoves ? this.opts.filterMoves(ms, this.chess) : ms;
  }
  /** Targeting mode for abilities: highlight `squares`, call onPick(square) when one is clicked. */
  setTargets(squares, onPick, picked = []) {
    this.targeting = squares ? { squares: new Set(squares), onPick, picked: new Set(picked) } : null;
    this.selected = null;
    this.render();
  }
  movableColor() { return this.opts.canMove ? this.opts.canMove(this.chess.turn()) && this.chess.turn() : null; }

  render() {
    const board = this.chess;
    const targets = this.selected ? this.legalFrom(this.selected) : [];
    const kingInCheck = board.inCheck() ? this.findKing(board.turn()) : null;
    const fx = new Map();
    for (const e of this.opts.effects?.() || []) fx.set(e.square, [...(fx.get(e.square) || []), e.type]);
    const tg = this.targeting;
    this.el.classList.toggle('targeting', !!tg);
    const html = [];
    for (const sq of this.squares()) {
      const fi = FILES.indexOf(sq[0]), ri = +sq[1];
      const light = (fi + ri) % 2 === 1;
      const p = board.get(sq);
      const cls = ['sq', light ? 'light' : 'dark'];
      if (this.lastMove && (this.lastMove.from === sq || this.lastMove.to === sq)) cls.push('last');
      if (this.selected === sq) cls.push('sel');
      if (kingInCheck === sq) cls.push('check');
      if (tg?.squares.has(sq)) cls.push('target');
      if (tg?.picked.has(sq)) cls.push('picked');
      for (const t of fx.get(sq) || []) cls.push(`fx-${t}`);
      const t = targets.find((m) => m.to === sq);
      if (t) cls.push(p ? 'hint-cap' : 'hint');
      const showRank = sq[0] === (this.orientation === 'w' ? 'a' : 'h');
      const showFile = sq[1] === (this.orientation === 'w' ? '1' : '8');
      html.push(`<div class="${cls.join(' ')}" data-sq="${sq}">` +
        (showRank ? `<span class="coord r">${sq[1]}</span>` : '') +
        (showFile ? `<span class="coord f">${sq[0]}</span>` : '') +
        (p ? `<span class="pc ${p.color}">${GLYPH[p.type]}︎</span>` : '') +
        (fx.get(sq) || []).map((t) => `<span class="fx">${t === 'shield' ? '🛡️' : '❄️'}</span>`).join('') + '</div>');
    }
    this.el.innerHTML = html.join('');
  }
  findKing(color) {
    for (const row of this.chess.board()) for (const p of row) if (p && p.type === 'k' && p.color === color) return p.square;
  }
  sqAt(x, y) { return document.elementFromPoint(x, y)?.closest?.('.sq')?.dataset.sq; }

  onDown(e) {
    const sqEl = e.target.closest('.sq');
    if (!sqEl || e.button > 0) return;
    const sq = sqEl.dataset.sq;
    if (this.targeting) { if (this.targeting.squares.has(sq)) this.targeting.onPick(sq); return; }
    const p = this.chess.get(sq);
    const color = this.movableColor();
    // second click on a target square completes the move
    if (this.selected && this.legalFrom(this.selected).some((m) => m.to === sq)) {
      this.tryMove(this.selected, sq); return;
    }
    if (p && p.color === color) {
      this.selected = sq; this.render();
      const pc = this.el.querySelector(`[data-sq="${sq}"] .pc`);
      if (pc) {
        e.preventDefault();
        const r = this.el.getBoundingClientRect();
        this.drag = { from: sq, pc, size: r.width / 8, sx: e.clientX, sy: e.clientY, moved: false };
      }
    } else if (this.selected) { this.selected = null; this.render(); }
  }
  onDrag(e) {
    const d = this.drag; if (!d) return;
    if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 4) return;
    d.moved = true;
    d.pc.classList.add('dragging');
    const r = d.pc.parentElement.getBoundingClientRect();
    d.pc.style.transform = `translate(${e.clientX - r.left - r.width / 2}px, ${e.clientY - r.top - r.height / 2}px) scale(1.15)`;
  }
  onUp(e) {
    const d = this.drag; if (!d) return;
    this.drag = null;
    if (!d.moved) return; // treated as a click-select
    const to = this.sqAt(e.clientX, e.clientY);
    if (to && to !== d.from && this.legalFrom(d.from).some((m) => m.to === to)) this.tryMove(d.from, to);
    else { this.selected = null; this.render(); }
  }
  async tryMove(from, to) {
    const moves = this.legalFrom(from).filter((m) => m.to === to);
    if (!moves.length) return;
    let promotion;
    if (moves.some((m) => m.promotion)) {
      promotion = await this.pickPromotion(to, this.chess.turn());
      if (!promotion) { this.selected = null; this.render(); return; }
    }
    this.selected = null;
    const m = this.chess.move({ from, to, promotion });
    this.lastMove = { from, to };
    this.render();
    this.opts.onMove?.(from, to, promotion, m);
  }
  pickPromotion(to, color) {
    return new Promise((resolve) => {
      const ov = document.createElement('div');
      ov.className = 'promo';
      ov.innerHTML = ['q', 'r', 'b', 'n'].map((t) => `<button data-p="${t}" class="pc ${color}">${GLYPH[t]}︎</button>`).join('') +
        '<button data-p="" class="cancel">✕</button>';
      ov.addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; ov.remove(); resolve(b.dataset.p || null); });
      this.el.appendChild(ov);
    });
  }
}
