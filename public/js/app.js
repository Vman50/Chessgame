// Chess Arena single-page app
import { Chess } from '../vendor/chess.js';
import { Board } from './board.js';
import { sound } from './sound.js';
import { BOTS } from './engine.js';
import * as chaos from './abilities.js';
import { STATIC, localApi, localUser, offlineSocket } from './offline.js';
const ABIL = Object.fromEntries(chaos.ABILITIES.map((a) => [a.id, a]));

// ---------- helpers ----------
const $ = (s, el = document) => el.querySelector(s);
const view = $('#view');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const TIER_ICON = { Bronze: '🥉', Silver: '🥈', Gold: '🥇', Platinum: '💠', Diamond: '💎', Master: '👑', Grandmaster: '🏆' };
const tierOf = (r) => (r >= 2400 ? 'Grandmaster' : r >= 2100 ? 'Master' : r >= 1800 ? 'Diamond' : r >= 1500 ? 'Platinum' : r >= 1200 ? 'Gold' : r >= 900 ? 'Silver' : 'Bronze');
const tierBadge = (r) => { const t = tierOf(r); return `<span class="tier tier-${t}" title="${t}">${TIER_ICON[t]} ${t}</span>`; };
const fmtClock = (ms) => {
  ms = Math.max(0, ms);
  if (ms < 10_000) return (ms / 1000).toFixed(1);
  const s = Math.ceil(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
const ago = (t) => { const s = (Date.now() - t) / 1000; return s < 60 ? 'just now' : s < 3600 ? `${~~(s / 60)}m ago` : s < 86400 ? `${~~(s / 3600)}h ago` : `${~~(s / 86400)}d ago`; };
function toast(msg, kind = '') {
  const t = document.createElement('div');
  t.className = `toast ${kind}`; t.textContent = msg;
  $('#toasts').appendChild(t);
  setTimeout(() => t.remove(), 3500);
}

// ---------- session ----------
const state = { token: localStorage.getItem('token'), user: null, guestId: localStorage.getItem('guestId') };
if (!state.guestId) { state.guestId = crypto.randomUUID().replace(/-/g, '').slice(0, 12); localStorage.setItem('guestId', state.guestId); }
async function api(path, opts = {}) {
  if (STATIC) return localApi(path, opts);
  const res = await fetch(path, { ...opts, headers: { 'content-type': 'application/json', ...(state.token ? { authorization: `Bearer ${state.token}` } : {}) } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}
let socket;
function connectSocket() {
  socket?.disconnect();
  if (STATIC) { socket = offlineSocket; return; }
  socket = io({ auth: { token: state.token, guestId: state.guestId } });
  socket.on('hello', (h) => { state.me = h; });
  socket.on('toast', (m) => toast(m, 'err'));
  socket.on('game:start', ({ id }) => { sound.start(); location.hash = `#/game/${id}`; });
  socket.on('game:active', ({ id }) => { if (!location.hash.startsWith('#/game/')) toast('You have a game in progress — rejoining'), (location.hash = `#/game/${id}`); });
  socket.on('queue:status', (s) => { state.queue = s.searching ? s : null; renderQueueBar(); });
  socket.on('wallet', (w) => { if (state.user) { state.user.wallet = w; renderAccount(); currentGame?.renderAbilities?.(); if (currentPage === 'shop') renderShopWallet(); } });
  socket.on('lobby', (l) => { state.lobby = l; if (currentPage === 'lobby') renderLiveList(); });
  socket.on('connect', () => { if (currentGame?.online) currentGame.watch(); });
}
async function loadMe() {
  if (STATIC) { state.user = localUser(); renderAccount(); return; }
  if (state.token) {
    try { state.user = (await api('/api/me')).user; } catch { state.user = null; }
    if (!state.user) { state.token = null; localStorage.removeItem('token'); }
  }
  renderAccount();
}
function renderAccount() {
  const u = state.user;
  if (STATIC) {
    $('#account').innerHTML = `<a href="#/shop" class="credits-pill" title="Your credits (saved in this browser)">🪙 ${u.wallet.credits}</a> <span class="tier" title="Static GitHub Pages build: bots and pass & play work; online play needs the server">📴 Offline</span>`;
    return;
  }
  $('#account').innerHTML = u
    ? `<a href="#/shop" class="credits-pill" title="Your credits">🪙 ${u.wallet?.credits ?? 0}</a>
       <a href="#/u/${esc(u.username)}" class="me ${u.wallet?.premium ? 'gold-name' : ''}">${u.wallet?.premium ? '👑 ' : ''}${esc(u.username)} <small>${u.ratings.blitz.rating}</small></a> <button class="btn ghost sm" id="logout">Log out</button>`
    : `<a class="btn sm" href="#/login">Log in</a> <a class="btn primary sm" href="#/register">Sign up</a>`;
  $('#logout')?.addEventListener('click', async () => {
    await api('/api/logout', { method: 'POST' }).catch(() => {});
    state.token = null; state.user = null; localStorage.removeItem('token');
    renderAccount(); connectSocket(); location.hash = '#/';
  });
}
$('#soundBtn').addEventListener('click', () => {
  const off = localStorage.getItem('sound') !== 'off';
  localStorage.setItem('sound', off ? 'off' : 'on');
  $('#soundBtn').textContent = off ? '🔇' : '🔊';
});
$('#soundBtn').textContent = localStorage.getItem('sound') === 'off' ? '🔇' : '🔊';

// ---------- router ----------
let currentPage = null, currentGame = null;
const routes = [
  [/^#?\/?$/, pageLobby, 'lobby'],
  [/^#\/bots$/, pageBots, 'bots'],
  [/^#\/bot\/(\w+)\/([wbr])(?:\/(chaos))?$/, pageBotGame, 'bots'],
  [/^#\/local\/(classic|chaos)$/, pageLocal, 'lobby'],
  [/^#\/shop(?:\?purchase=([\w-]+))?$/, pageShop, 'shop'],
  [/^#\/game\/([\w-]+)$/, pageGame, 'game'],
  [/^#\/c\/([\w-]+)$/, pageChallenge, 'lobby'],
  [/^#\/leaderboard\/(\w+)$/, pageLeaderboard, 'leaderboard'],
  [/^#\/u\/([\w-]+)$/, pageProfile, 'profile'],
  [/^#\/(login|register)$/, pageAuth, 'auth'],
];
function route() {
  currentGame?.destroy(); currentGame = null;
  view.onclick = null;
  const h = location.hash || '#/';
  for (const [re, fn, name] of routes) {
    const m = h.match(re);
    if (m) {
      currentPage = name;
      document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('active', a.dataset.nav === name));
      fn(...m.slice(1));
      return;
    }
  }
  view.innerHTML = '<div class="card center"><h2>Page not found</h2><a href="#/">Back to lobby</a></div>';
}
window.addEventListener('hashchange', route);

// ---------- lobby ----------
const TCS = [['1+0', 'Bullet'], ['2+1', 'Bullet'], ['3+0', 'Blitz'], ['3+2', 'Blitz'], ['5+0', 'Blitz'], ['10+0', 'Rapid'], ['15+10', 'Rapid']];
function pageLobby() {
  const rated = localStorage.getItem('rated') !== 'false' && !!state.user;
  const mode = getMode();
  const daily = state.user?.wallet?.dailyAvailable;
  view.innerHTML = `
  ${daily ? `<div class="daily"><span>🎁 <b>Daily bonus ready!</b> Claim your free credits.</span><button class="btn primary sm" id="claimDaily">Claim</button></div>` : ''}
  <div class="lobby">
    ${STATIC ? `<section class="card">
      <div class="row between"><div class="row"><h2 style="margin:0">Play</h2>
        <div class="mode-tabs"><button data-mode="classic" class="${mode === 'classic' ? 'active' : ''}">♟ Classic</button><button data-mode="chaos" class="chaos ${mode === 'chaos' ? 'active' : ''}">⚡ Chaos</button></div></div></div>
      <div class="tc-grid offline-grid">
        <a class="tc" href="#/local/${mode}"><b>👥 Pass & play</b><span>Two players, one device${mode === 'chaos' ? ' · all abilities free' : ''}</span></a>
        <a class="tc" href="#/bots"><b>🤖 vs Computer</b><span>6 bots · earn credits</span></a>
        <a class="tc" href="#/shop"><b>⚡ Abilities</b><span>Unlock with credits</span></a></div>
      ${mode === 'chaos' ? `<p class="chaos-note">⚡ <b>Chaos mode:</b> abilities mid-game — snipe with bishops, freeze pieces, teleport, call down meteors. Up to ${chaos.MAX_USES} per player per game.</p>` : ''}
      <p class="muted">📴 This is the offline version hosted on GitHub Pages: your credits and unlocks are saved in this browser. Online matchmaking, accounts, ratings and the leaderboard need the Chess Arena server — see the <a href="https://github.com/Vman50/chessgame#run">README</a> to run it.</p>
    </section>` : `<section class="card">
      <div class="row between"><div class="row"><h2 style="margin:0">Quick pairing</h2>
        <div class="mode-tabs"><button data-mode="classic" class="${mode === 'classic' ? 'active' : ''}">♟ Classic</button><button data-mode="chaos" class="chaos ${mode === 'chaos' ? 'active' : ''}">⚡ Chaos</button></div></div>
        <label class="toggle ${state.user ? '' : 'disabled'}" title="${state.user ? '' : 'Log in to play rated games'}">
          <input type="checkbox" id="rated" ${rated ? 'checked' : ''} ${state.user ? '' : 'disabled'}> Rated</label></div>
      <div class="tc-grid">${TCS.map(([tc, cat]) => `<button class="tc" data-tc="${tc}"><b>${tc}</b><span>${cat}</span></button>`).join('')}
        <button class="tc alt" id="customBtn"><b>Friend</b><span>Challenge link</span></button></div>
      ${mode === 'chaos' ? `<p class="chaos-note">⚡ <b>Chaos mode:</b> spend credits on abilities mid-game — snipe with bishops, freeze pieces, teleport, call down meteors. Up to ${chaos.MAX_USES} abilities per game. Separate <b>Chaos</b> rating. <a href="#/shop">Unlock abilities →</a></p>` : ''}
      <div id="queueBar"></div>
      ${state.user ? '' : '<p class="muted">Playing as a guest. <a href="#/register">Create an account</a> to play rated games, climb the leaderboard and keep your game history.</p>'}
      <p class="muted">Sitting next to your opponent? <a href="#/local/${mode}">👥 Pass & play on this device</a></p>
    </section>`}
    <section class="card">
      <div class="row between"><h2>Play the computer</h2><a href="#/bots">All bots →</a></div>
      <div class="bot-strip">${BOTS.map((b) => ` <a class="bot-chip" href="#/bot/${b.id}/r${mode === 'chaos' ? '/chaos' : ''}" title="${esc(b.description)}"><span class="emoji">${b.emoji}</span><b>${esc(b.name)}</b><small>${b.rating}</small></a>`).join('')}</div>
    </section>
    ${STATIC ? '' : `<section class="card">
      <div class="row between"><h2>Live games</h2><span class="muted" id="onlineCount"></span></div>
      <div id="liveList" class="live-list"><p class="muted">Loading…</p></div>
    </section>
    ${state.user ? `<section class="card">${myRatingsHtml(state.user)}</section>` : ''}`}
  </div>`;
  $('#rated')?.addEventListener('change', (e) => localStorage.setItem('rated', e.target.checked));
  view.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => { localStorage.setItem('mode', b.dataset.mode); pageLobby(); }));
  $('#claimDaily')?.addEventListener('click', async () => {
    try { const r = await api('/api/daily', { method: 'POST' }); toast(`+${r.amount} credits! 🪙`); state.user.wallet.dailyAvailable = false; state.user.wallet.credits = r.credits; renderAccount(); $('.daily')?.remove(); }
    catch (e) { toast(e.message, 'err'); }
  });
  view.querySelectorAll('.tc[data-tc]').forEach((b) => b.addEventListener('click', () => {
    if (state.queue?.tc === b.dataset.tc) return socket.emit('queue:leave');
    if (getMode() === 'chaos' && !state.user) return toast('Log in to play Chaos mode', 'err');
    socket.emit('queue:join', { tc: b.dataset.tc, rated: !!$('#rated')?.checked, mode: getMode() });
  }));
  $('#customBtn')?.addEventListener('click', challengeDialog);
  renderQueueBar();
  if (!STATIC) api('/api/live').then((d) => { state.lobby = { games: d.games, online: d.stats.online, playing: d.stats.playing }; state.stats = d.stats; renderLiveList(); });
}
const getMode = () => (localStorage.getItem('mode') === 'chaos' ? 'chaos' : 'classic');
function myRatingsHtml(u) {
  return `<h2>Your ratings</h2><div class="rating-cards">${Object.values(u.ratings).map((r) => `
    <div class="rating-card"><span class="cat">${r.category}</span><b>${r.rating}${r.games < 20 ? '<sup title="Provisional">?</sup>' : ''}</b>${tierBadge(r.rating)}
    <small>${r.games} game${r.games === 1 ? "" : "s"}${r.rank ? ` · #${r.rank}` : ''}</small></div>`).join('')}</div>`;
}
function renderQueueBar() {
  const el = $('#queueBar'); if (!el) return;
  view.querySelectorAll('.tc').forEach((b) => b.classList.toggle('searching', state.queue?.tc === b.dataset.tc));
  el.innerHTML = state.queue ? `<div class="queue"><span class="spinner"></span> Searching for a ${state.queue.rated ? 'rated' : 'casual'} ${state.queue.mode === 'chaos' ? '⚡ Chaos ' : ''}${state.queue.tc} opponent… <button class="btn ghost sm" id="cancelQ">Cancel</button></div>` : '';
  $('#cancelQ')?.addEventListener('click', () => socket.emit('queue:leave'));
}
function renderLiveList() {
  const l = state.lobby; const el = $('#liveList'); if (!el || !l) return;
  $('#onlineCount').textContent = `${l.online} online · ${l.playing} games`;
  el.innerHTML = l.games.length ? l.games.map((g) => `
    <a class="live-game" href="#/game/${g.id}"><span>${esc(g.white)} ${g.whiteRating ? `<small>${g.whiteRating}</small>` : ''}</span>
    <span class="vs">vs</span><span>${esc(g.black)} ${g.blackRating ? `<small>${g.blackRating}</small>` : ''}</span>
    <span class="muted">${g.mode === 'chaos' ? '<span class="tag-chaos">⚡ chaos</span> ' : ''}${g.tc}${g.rated ? ' · rated' : ''} · move ${Math.ceil(g.moves / 2)}</span><span class="watch">👁 Watch</span></a>`).join('')
    : '<p class="muted">No games right now — start one!</p>';
}
function challengeDialog() {
  const dlg = document.createElement('dialog');
  dlg.innerHTML = `<form method="dialog" class="dlg"><h3>Challenge a friend</h3>
    <label>Time control <select name="tc">${TCS.map(([tc, c]) => `<option ${tc === '5+0' ? 'selected' : ''}>${tc}</option>`).join('')}</select></label>
    <label>Mode <select name="mode"><option value="classic">♟ Classic</option><option value="chaos" ${getMode() === 'chaos' ? 'selected' : ''}>⚡ Chaos (abilities)</option></select></label>
    <label>Your color <select name="color"><option value="random">Random</option><option value="w">White</option><option value="b">Black</option></select></label>
    <label class="toggle ${state.user ? '' : 'disabled'}"><input type="checkbox" name="rated" ${state.user ? '' : 'disabled'}> Rated</label>
    <div class="row end"><button class="btn ghost" value="cancel">Cancel</button><button class="btn primary" value="ok">Create link</button></div></form>`;
  document.body.appendChild(dlg); dlg.showModal();
  dlg.addEventListener('close', () => {
    const f = dlg.querySelector('form');
    if (dlg.returnValue === 'ok') socket.emit('challenge:create', { tc: f.tc.value, color: f.color.value, rated: f.rated.checked, mode: f.mode.value }, (r) => {
      if (r.error) return toast(r.error, 'err');
      location.hash = `#/c/${r.code}`;
    });
    dlg.remove();
  });
}
function pageChallenge(code) {
  view.innerHTML = '<div class="card center"><span class="spinner"></span></div>';
  socket.emit('challenge:info', { code }, (c) => {
    if (c.error) { view.innerHTML = `<div class="card center"><h2>${esc(c.error)}</h2><a href="#/">Back to lobby</a></div>`; return; }
    const url = `${location.origin}/#/c/${code}`;
    view.innerHTML = c.mine ? `
      <div class="card center narrow"><h2>Challenge created</h2><p>${c.mode === 'chaos' ? '⚡ Chaos · ' : ''}${c.tc} · ${c.rated ? 'Rated' : 'Casual'} · you play ${c.color === 'random' ? 'a random color' : c.color === 'w' ? 'White' : 'Black'}</p>
      <p>Send this link to your opponent. The game starts as soon as they open it and accept.</p>
      <div class="copy"><input readonly value="${url}" id="cl"><button class="btn primary" id="copy">Copy</button></div>
      <p class="muted"><span class="spinner"></span> Waiting for opponent… (keep this tab open)</p>
      <button class="btn ghost" id="cancel">Cancel challenge</button></div>`
      : `<div class="card center narrow"><h2>${esc(c.creator)} challenges you!</h2><p>${c.mode === 'chaos' ? '⚡ Chaos · ' : ''}${c.tc} · ${c.rated ? 'Rated' : 'Casual'}</p>
      <button class="btn primary big" id="accept">Accept & play</button></div>`;
    $('#copy')?.addEventListener('click', () => { navigator.clipboard?.writeText(url); $('#cl').select(); toast('Link copied'); });
    $('#cancel')?.addEventListener('click', () => { socket.emit('challenge:cancel', { code }); location.hash = '#/'; });
    $('#accept')?.addEventListener('click', () => socket.emit('challenge:accept', { code }, (r) => r.error && toast(r.error, 'err')));
  });
}

// ---------- shared game view ----------
class GameView {
  constructor({ online }) {
    this.online = online;
    view.innerHTML = `
    <div class="game-layout">
      <div class="board-col">
        <div class="player top" id="pTop"></div>
        <div class="board-wrap"><div id="board"></div><div id="overlay"></div></div>
        <div class="player bottom" id="pBottom"></div>
        <div id="abilityPanel"></div>
      </div>
      <aside class="side">
        <div class="card moves-card">
          <div class="meta" id="meta"></div>
          <div class="moves" id="moves"></div>
          <div class="nav-btns">
            <button data-n="first" title="First">⏮</button><button data-n="prev" title="Previous">◀</button>
            <button data-n="next" title="Next">▶</button><button data-n="last" title="Latest">⏭</button>
            <button data-n="flip" title="Flip board">⇅</button></div>
          <div class="controls" id="controls"></div>
          <div id="banner"></div>
        </div>
        <div class="card chat-card" id="chatCard" hidden>
          <div class="chat" id="chat"></div>
          <form id="chatForm"><input id="chatInput" maxlength="200" placeholder="Say something nice…" autocomplete="off"></form>
        </div>
      </aside>
    </div>`;
    this.board = new Board($('#board'), {
      canMove: (turn) => this.canMove(turn),
      onMove: (from, to, promo, m) => this.userMove(from, to, promo, m),
      filterMoves: (ms, c) => {
        const st = this.chaosState?.();
        if (!st) return ms;
        const legal = chaos.legalMoves(c, st);
        return ms.filter((m) => legal.some((l) => l.from === m.from && l.to === m.to));
      },
      effects: () => (this.viewPly === null ? this.chaosEffects?.() || [] : []),
    });
    this.viewPly = null; // null = live
    view.querySelector('.nav-btns').addEventListener('click', (e) => {
      const n = e.target.closest('button')?.dataset.n; if (!n) return;
      const total = this.moves().length;
      if (n === 'flip') { this.board.flip(); this.renderPlayers(); return; }
      let p = this.viewPly ?? total;
      p = n === 'first' ? 0 : n === 'prev' ? p - 1 : n === 'next' ? p + 1 : total;
      this.goto(Math.max(0, Math.min(total, p)));
    });
    this._key = (e) => {
      if (e.target.tagName === 'INPUT') return;
      if (e.key === 'Escape' && this.targeting) { this.cancelTargeting(); return; }
      const map = { ArrowLeft: 'prev', ArrowRight: 'next', ArrowUp: 'first', ArrowDown: 'last', f: 'flip' };
      const n = map[e.key]; if (n) { e.preventDefault(); view.querySelector(`[data-n="${n}"]`)?.click(); }
    };
    window.addEventListener('keydown', this._key);
    view.onclick = (e) => { if (e.target.id === 'abCancel') { e.preventDefault(); this.cancelTargeting(); } };
    $('#moves').addEventListener('click', (e) => { const p = e.target.dataset.ply; if (p) this.goto(+p); });
  }
  destroy() { this.board.destroy(); window.removeEventListener('keydown', this._key); clearInterval(this.tick); }
  goto(ply) {
    const total = this.moves().length;
    this.cancelTargeting?.();
    this.viewPly = ply >= total ? null : ply;
    const mv = this.moves();
    const e = mv[ply - 1];
    const fen = ply === 0 ? new Chess().fen() : e.fen || e.after;
    this.board.setPosition(fen, e?.from ? e : null);
    this.renderMoves();
    this.renderAbilities?.();
  }
  renderMoves() {
    const mv = this.moves(); const cur = this.viewPly ?? mv.length;
    let h = '';
    if (mv.some((m) => m.kind === 'ability' || m.extra) || this.isChaos) {
      let n = 0;
      mv.forEach((m, i) => {
        if (m.kind === 'ability') h += `<span data-ply="${i + 1}" class="ab ${cur === i + 1 ? 'cur' : ''}">${esc(m.text)}</span>`;
        else {
          if (m.by === 'w' || (m.by === 'b' && i === 0)) h += `<span class="num">${++n}.</span>`;
          h += `<span data-ply="${i + 1}" class="${cur === i + 1 ? 'cur' : ''}">${m.san}${m.extra ? '⚡' : ''}</span>`;
        }
      });
      const el = $('#moves'); el.classList.add('flat'); el.innerHTML = h || '<p class="muted">No moves yet</p>';
      if (this.viewPly === null) el.scrollTop = el.scrollHeight;
      return;
    }
    for (let i = 0; i < mv.length; i += 2) {
      h += `<div class="mrow"><span class="num">${i / 2 + 1}.</span>` +
        `<span data-ply="${i + 1}" class="${cur === i + 1 ? 'cur' : ''}">${mv[i].san}</span>` +
        (mv[i + 1] ? `<span data-ply="${i + 2}" class="${cur === i + 2 ? 'cur' : ''}">${mv[i + 1].san}</span>` : '<span></span>') + '</div>';
    }
    const el = $('#moves'); el.innerHTML = h || '<p class="muted">No moves yet</p>';
    if (this.viewPly === null) el.scrollTop = el.scrollHeight;
  }
  playerHtml(p, color, clockMs, active) {
    const capt = this.captured(color);
    return `<div class="pinfo"><span class="dot ${color}"></span>
      ${p.link ? `<a href="#/u/${esc(p.name)}">${esc(p.name)}</a>` : `<span>${esc(p.name)}</span>`}
      ${p.rating ? `<small>${p.rating}</small>` : ''}${p.extra || ''}
      <span class="captured">${capt}</span></div>
      ${clockMs != null ? `<div class="clock ${active ? 'active' : ''} ${clockMs < 20000 ? 'low' : ''}">${fmtClock(clockMs)}</div>` : ''}`;
  }
  // ----- Chaos abilities (shared by online and bot games) -----
  // Subclasses provide: chaosState(), liveChess(), myColor(), abilitiesBlocked() -> reason|null, sendAbility(id, targets)
  renderAbilities() {
    const el = $('#abilityPanel'); if (!el) return;
    if (!this.isChaos || !this.myColor()) { el.innerHTML = ''; return; }
    const w = this.abilityWallet ? this.abilityWallet() : state.user?.wallet;
    if (!w) { el.innerHTML = '<div class="card ability-panel"><a href="#/login">Log in</a> to use abilities.</div>'; return; }
    const st = this.chaosState(), color = this.myColor(), chess = this.liveChess();
    const blocked = this.abilitiesBlocked();
    const used = st.uses[color];
    el.innerHTML = `<div class="card ability-panel"><div class="head"><span>⚡ Abilities · ${used}/${chaos.MAX_USES} used</span><span class="reward">${w.free ? 'free in pass & play' : `🪙 ${w.credits}`}</span></div>
      <div class="ability-bar">${chaos.ABILITIES.map((a) => {
        const owned = w.owned.includes(a.id);
        const why = !owned ? (a.premium ? 'Arena Pass ability — see the shop' : `Locked — unlock for ${a.unlock} credits in the shop`)
          : w.credits < a.cost ? `Need ${a.cost} credits` : blocked || chaos.canUseAbility(chess, st, color, a.id);
        return `<button class="ability-btn ${owned ? '' : 'locked'} ${this.targeting?.id === a.id ? 'active' : ''}" data-ab="${a.id}" ${why && this.targeting?.id !== a.id ? 'disabled' : ''}
          title="${esc(a.name)} (${a.cost} credits)${a.freeAction ? ' · free action' : ''}\n${esc(a.description)}${why ? `\n⛔ ${esc(why)}` : ''}">
          <span class="c">${w.free ? '' : a.cost}</span><span class="e">${a.emoji}</span><span class="n">${esc(a.name)}</span></button>`;
      }).join('')}</div><div class="ability-hint" id="abHint">${this.targeting ? this.targetHint() : ''}</div></div>`;
    el.querySelectorAll('[data-ab]').forEach((b) => b.addEventListener('click', () => this.startAbility(b.dataset.ab)));
  }
  startAbility(id) {
    if (this.targeting?.id === id) return this.cancelTargeting();
    const a = ABIL[id];
    this.targeting = { id, picked: [] };
    if (a.picks === 0) {
      if (confirm(`Use ${a.emoji} ${a.name} for ${a.cost} credits?\n${a.description}`)) this.finishAbility();
      else this.cancelTargeting();
      return;
    }
    this.nextTarget();
  }
  nextTarget() {
    const t = this.targeting;
    const opts = chaos.targetOptions(this.liveChess(), this.chaosState(), this.myColor(), t.id, t.picked);
    if (!opts.length) { toast('No valid targets', 'err'); return this.cancelTargeting(); }
    this.board.setTargets(opts, (sq) => {
      t.picked.push(sq);
      if (t.picked.length >= ABIL[t.id].picks) this.finishAbility();
      else this.nextTarget();
    }, t.picked);
    this.renderAbilities();
  }
  targetHint() {
    const a = ABIL[this.targeting.id];
    return `${a.emoji} <b>${esc(a.name)}</b>: ${a.picks ? `pick square ${this.targeting.picked.length + 1} of ${a.picks}` : ''} — ${esc(a.description)} <a href="#" id="abCancel">cancel (Esc)</a>`;
  }
  finishAbility() {
    const { id, picked } = this.targeting;
    this.cancelTargeting();
    this.sendAbility(id, picked);
  }
  cancelTargeting() {
    if (!this.targeting) return;
    this.targeting = null;
    this.board.setTargets(null);
    this.renderAbilities();
  }

  /** pieces captured BY `color`, plus material lead */
  captured(color) {
    const val = { p: 1, n: 3, b: 3, r: 5, q: 9 }, glyph = { p: '♟', n: '♞', b: '♝', r: '♜', q: '♛' };
    const start = { p: 8, n: 2, b: 2, r: 2, q: 1 };
    const count = { w: { p: 0, n: 0, b: 0, r: 0, q: 0 }, b: { p: 0, n: 0, b: 0, r: 0, q: 0 } };
    for (const row of this.board.chess.board()) for (const p of row) if (p && p.type !== 'k') count[p.color][p.type]++;
    const opp = color === 'w' ? 'b' : 'w';
    let s = '', mat = 0;
    for (const t of ['q', 'r', 'b', 'n', 'p']) {
      s += glyph[t].repeat(Math.max(0, start[t] - count[opp][t]));
      mat += val[t] * (count[color][t] - count[opp][t]);
    }
    return `<span class="${opp}">${s}</span>${mat > 0 ? ` <b>+${mat}</b>` : ''}`;
  }
}

// ---------- online game ----------
class OnlineGame extends GameView {
  constructor(id) {
    super({ online: true });
    this.id = id;
    $('#chatCard').hidden = false;
    $('#chatForm').addEventListener('submit', (e) => {
      e.preventDefault(); const t = $('#chatInput').value; $('#chatInput').value = '';
      socket.emit('game:chat', { id, text: t });
    });
    this.onUpdate = ({ state: s, move }) => {
      if (s.id !== this.id) return;
      const wasOver = !!this.s?.result;
      this.apply(s);
      if (move?.ability) { sound.ability(); if (move.by !== this.color) toast(`Opponent used ${move.text}`); }
      else if (move) sound.forSan(move.san);
      if (s.result && !wasOver) sound.end();
    };
    this.onChat = (m) => this.addChat(m);
    socket.on('game:update', this.onUpdate);
    socket.on('game:chat', this.onChat);
    this.watch();
    this.tick = setInterval(() => this.renderPlayers(), 100);
  }
  destroy() { super.destroy(); socket.off('game:update', this.onUpdate); socket.off('game:chat', this.onChat); socket.emit('game:unwatch', { id: this.id }); }
  watch() {
    socket.emit('game:watch', { id: this.id }, (r) => {
      if (r.error) { this.destroy(); currentGame = null; return showArchived(this.id); }
      this.color = r.color;
      if (this.color && this.board.orientation !== this.color) this.board.setOrientation(this.color);
      $('#chat').innerHTML = ''; r.state.chat.forEach((m) => this.addChat(m));
      this.apply(r.state);
    });
  }
  moves() { return this.s?.moves || []; }
  canMove(turn) { return !!this.color && !this.s?.result && this.viewPly === null && !this.targeting && turn === this.color; }
  get isChaos() { return this.s?.mode === 'chaos'; }
  chaosState() { return this.s?.chaos?.state || null; }
  chaosEffects() { return this.s?.chaos?.effects || []; }
  liveChess() { return new Chess(this.s.fen); }
  myColor() { return this.color; }
  abilitiesBlocked() {
    if (this.s.result) return 'Game over';
    if (this.viewPly !== null) return 'Go to the latest move first';
    if (this.s.turn !== this.color) return 'Wait for your turn';
    return null;
  }
  sendAbility(id, targets) {
    socket.emit('game:ability', { id: this.id, ability: id, targets }, (r) => r.error && toast(r.error, 'err'));
  }
  apply(s) {
    this.s = s; this.recvAt = Date.now();
    if (this.targeting && (s.turn !== this.color || s.result)) this.cancelTargeting();
    if (this.viewPly === null) { const last = s.moves.at(-1); this.board.setPosition(s.fen, last?.from ? last : null); }
    this.renderMoves(); this.renderPlayers(); this.renderControls(); this.renderAbilities();
  }
  clockNow(c) {
    const s = this.s; const ms = s.clock[c];
    return s.clockRunning && !s.result && s.turn === c ? ms - (Date.now() - this.recvAt) : ms;
  }
  renderPlayers() {
    const s = this.s; if (!s) return;
    const bottom = this.board.orientation, top = bottom === 'w' ? 'b' : 'w';
    const info = (c) => {
      const p = c === 'w' ? s.white : s.black;
      const delta = s.ratingChange?.[c];
      return { name: p.name, rating: p.rating, link: !p.guest,
        extra: delta != null ? ` <span class="delta ${delta >= 0 ? 'up' : 'down'}">${delta >= 0 ? '+' : ''}${delta}</span>` : '' };
    };
    $('#pTop').innerHTML = this.playerHtml(info(top), top, this.clockNow(top), s.clockRunning && !s.result && s.turn === top);
    $('#pBottom').innerHTML = this.playerHtml(info(bottom), bottom, this.clockNow(bottom), s.clockRunning && !s.result && s.turn === bottom);
    // ask server to check flag if a clock hits zero
    if (s.clockRunning && !s.result && this.clockNow(s.turn) < -300 && !this.flagAsked) { this.flagAsked = true; socket.emit('game:flag', { id: this.id }); setTimeout(() => (this.flagAsked = false), 1000); }
  }
  renderControls() {
    const s = this.s, c = this.color;
    $('#meta').innerHTML = `${s.mode === 'chaos' ? '<span class="tag-chaos">⚡ chaos</span> ' : ''}${s.tc} · ${s.rated ? 'Rated' : 'Casual'} ${s.category}${c ? '' : ' · <span class="muted">spectating</span>'}`;
    let ctr = '';
    if (c && !s.result) {
      const early = s.moves.length < 2;
      ctr = `<button class="btn ghost" id="resign">${early ? '✕ Abort' : '🏳 Resign'}</button>`;
      if (!early) ctr += s.drawOffer === c ? '<span class="muted">Draw offered…</span>' : `<button class="btn ghost" id="draw">½ Offer draw</button>`;
    }
    $('#controls').innerHTML = ctr;
    $('#resign')?.addEventListener('click', () => { if (s.moves.length < 2 || confirm('Resign this game?')) socket.emit('game:resign', { id: this.id }); });
    $('#draw')?.addEventListener('click', () => socket.emit('game:draw', { id: this.id }));
    let banner = '';
    if (c && !s.result && s.drawOffer && s.drawOffer !== c) {
      banner = `<div class="banner"><b>Your opponent offers a draw</b><div class="row"><button class="btn primary sm" id="acc">Accept</button><button class="btn ghost sm" id="dec">Decline</button></div></div>`;
    }
    if (s.result) {
      const { result, reason } = s.result;
      const head = result === '*' ? 'Game aborted' : result === '1/2-1/2' ? 'Draw' : `${result === '1-0' ? 'White' : 'Black'} wins`;
      const youWon = c && ((result === '1-0' && c === 'w') || (result === '0-1' && c === 'b'));
      const youLost = c && ((result === '1-0' && c === 'b') || (result === '0-1' && c === 'w'));
      const rc = s.ratingChange && c ? s.ratingChange[c] : null;
      const opp = c === 'w' ? 'b' : 'w';
      banner = `<div class="banner result ${youWon ? 'win' : youLost ? 'loss' : ''}"><div class="res">${result !== '*' ? result : ''}</div><b>${head}</b><span>${reason}</span>
        ${c && s.rewards?.[c] ? `<span class="reward">+${s.rewards[c]} 🪙 credits</span>` : ''}
        ${rc != null ? `<span>Rating: ${s.ratingChange[c + 'New']} (<span class="delta ${rc >= 0 ? 'up' : 'down'}">${rc >= 0 ? '+' : ''}${rc}</span>)</span>` : ''}
        <div class="row">${c && result !== '*' ? `<button class="btn primary sm" id="rematch" ${s.rematch.includes(c) ? 'disabled' : ''}>${s.rematch.includes(c) ? 'Rematch sent' : s.rematch.includes(opp) ? 'Accept rematch' : 'Rematch'}</button>` : ''}
        <a class="btn ghost sm" href="#/">New game</a></div></div>`;
    }
    $('#banner').innerHTML = banner;
    $('#acc')?.addEventListener('click', () => socket.emit('game:draw', { id: this.id }));
    $('#dec')?.addEventListener('click', () => socket.emit('game:decline', { id: this.id }));
    $('#rematch')?.addEventListener('click', () => socket.emit('game:rematch', { id: this.id }));
  }
  userMove(from, to, promotion, m) {
    sound.forSan(m.san);
    socket.emit('game:move', { id: this.id, from, to, promotion }, (r) => {
      if (r.error) { toast(r.error, 'err'); if (r.state) this.apply(r.state); }
    });
  }
  addChat(m) {
    const el = $('#chat'); if (!el) return;
    el.insertAdjacentHTML('beforeend', `<div class="msg"><b class="${m.color || 'spec'}">${esc(m.from)}</b> ${esc(m.text)}</div>`);
    el.scrollTop = el.scrollHeight;
  }
}
function pageGame(id) { currentGame = new OnlineGame(id); }

// Finished game from the archive (replay viewer)
class ArchivedGame extends GameView {
  constructor(g) {
    super({ online: false });
    this.g = g;
    if (g.log) { this.mv = g.log; this.isChaos = true; }
    else { const c = new Chess(); c.loadPgn(g.pgn); this.mv = c.history({ verbose: true }); }
    this.goto(this.mv.length);
    const pl = (side) => ({ name: g[`${side}_name`], rating: g[`${side}_rating`], link: !!g[`${side}_id`],
      extra: g[`${side}_delta`] != null ? ` <span class="delta ${g[`${side}_delta`] >= 0 ? 'up' : 'down'}">${g[`${side}_delta`] >= 0 ? '+' : ''}${g[`${side}_delta`]}</span>` : '' });
    this.renderPlayers = () => {
      const bottom = this.board.orientation, top = bottom === 'w' ? 'b' : 'w';
      const side = (x) => (x === 'w' ? 'white' : 'black');
      $('#pTop').innerHTML = this.playerHtml(pl(side(top)), top, null);
      $('#pBottom').innerHTML = this.playerHtml(pl(side(bottom)), bottom, null);
    };
    this.renderPlayers();
    $('#meta').innerHTML = `${g.mode === 'chaos' ? '<span class="tag-chaos">⚡ chaos</span> ' : ''}${g.time_control === 'bot' ? 'vs computer' : g.time_control} · ${g.rated ? 'Rated' : 'Casual'} · ${new Date(g.ended_at).toLocaleString()}`;
    $('#banner').innerHTML = `<div class="banner result"><div class="res">${g.result}</div><span>${esc(g.reason)}</span>
      <div class="row"><button class="btn ghost sm" id="pgnBtn">Copy PGN</button><button class="btn ghost sm" id="dlBtn">Download</button></div></div>`;
    $('#pgnBtn').addEventListener('click', () => { navigator.clipboard?.writeText(g.pgn); toast('PGN copied'); });
    $('#dlBtn').addEventListener('click', () => {
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([g.pgn], { type: 'application/x-chess-pgn' }));
      a.download = `chess-arena-${g.id}.pgn`; a.click();
    });
  }
  moves() { return this.mv; }
  canMove() { return false; }
}
async function showArchived(id) {
  try {
    const d = await api(`/api/games/${id}`);
    if (d.live) { currentGame = new OnlineGame(id); return; }
    currentGame = new ArchivedGame(d.game);
  } catch (e) { view.innerHTML = `<div class="card center"><h2>${esc(e.message)}</h2><a href="#/">Back to lobby</a></div>`; }
}

// ---------- bots ----------
const botStats = () => JSON.parse(localStorage.getItem('botStats') || '{}');
function pageBots() {
  const st = botStats();
  const mode = getMode();
  view.innerHTML = `<div class="card"><div class="row between"><h2 style="margin:0">Play the computer</h2>
    <div class="mode-tabs"><button data-mode="classic" class="${mode === 'classic' ? 'active' : ''}">♟ Classic</button><button data-mode="chaos" class="chaos ${mode === 'chaos' ? 'active' : ''}">⚡ Chaos</button></div></div>
    <p class="muted">Bots run right in your browser. Beat them to earn credits${state.user ? '' : ' (log in first)'}.${mode === 'chaos' ? ' In Chaos mode <b>you</b> get abilities — the bots just have to deal with it.' : ''}</p>
    <div class="bot-grid">${BOTS.map((b) => {
      const s = st[b.id] || { w: 0, l: 0, d: 0 };
      return `<div class="bot-card"><div class="emoji">${b.emoji}</div><h3>${esc(b.name)} ${s.w ? '<span title="You have beaten this bot">✅</span>' : ''}</h3>
      <div class="rating">≈ ${b.rating} ${tierBadge(b.rating)}</div><p>${esc(b.description)}</p>
      <small class="muted">Your record: ${s.w}W ${s.l}L ${s.d}D</small>
      <div class="row">${['w', 'r', 'b'].map((c) => `<a class="btn ${c === 'r' ? 'primary' : ''} sm" href="#/bot/${b.id}/${c}${mode === 'chaos' ? '/chaos' : ''}">${{ w: '♔ White', r: 'Random', b: '♚ Black' }[c]}</a>`).join('')}</div></div>`;
    }).join('')}</div></div>`;
  view.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => { localStorage.setItem('mode', b.dataset.mode); pageBots(); }));
}
let worker, reqId = 0;
function askBot(fen, botId, timeMs) {
  worker ||= new Worker(new URL('./bot-worker.js', import.meta.url), { type: 'module' });
  const id = ++reqId;
  return new Promise((resolve, reject) => {
    const h = (e) => { if (e.data.id !== id) return; worker.removeEventListener('message', h); e.data.error ? reject(new Error(e.data.error)) : resolve(e.data.move); };
    worker.addEventListener('message', h);
    worker.postMessage({ id, fen, botId, timeMs });
  });
}
class BotGame extends GameView {
  constructor(bot, color, mode) {
    super({ online: false });
    this.bot = bot; this.color = color; this.chess = new Chess(); this.over = null;
    this.isChaos = mode === 'chaos';
    this.cs = this.isChaos ? chaos.createChaosState() : null;
    this.log = []; // chaos games: { kind, by, san|text, from, to, fen, extra }
    this.board.setOrientation(color);
    $('#meta').innerHTML = `${this.isChaos ? '<span class="tag-chaos">⚡ chaos</span> ' : ''}vs ${bot.emoji} ${esc(bot.name)} (≈${bot.rating}) · unrated`;
    $('#controls').innerHTML = `${this.isChaos ? '' : '<button class="btn ghost" id="undo">↶ Takeback</button>'}<button class="btn ghost" id="hint">💡 Hint</button><button class="btn ghost" id="resign">🏳 Resign</button>`;
    $('#undo')?.addEventListener('click', () => this.takeback());
    $('#hint').addEventListener('click', () => this.hint());
    $('#resign').addEventListener('click', () => !this.over && confirm('Resign?') && this.end(color === 'w' ? '0-1' : '1-0', 'resignation'));
    this.sync();
    sound.start();
    if (color === 'b') this.botMove();
  }
  moves() { return this.isChaos ? this.log : this.chess.history({ verbose: true }); }
  canMove(turn) { return !this.over && !this.thinking && !this.targeting && this.viewPly === null && turn === this.color; }
  // chaos hooks
  chaosState() { return this.cs; }
  chaosEffects() { return this.cs ? chaos.effectsView(this.cs) : []; }
  liveChess() { return new Chess(this.chess.fen()); }
  myColor() { return this.isChaos ? this.color : null; }
  abilitiesBlocked() {
    if (this.over) return 'Game over';
    if (this.thinking || this.chess.turn() !== this.color) return 'Wait for your turn';
    if (this.viewPly !== null) return 'Go to the latest move first';
    return null;
  }
  async sendAbility(id, targets) {
    // validate locally first so credits are only charged for a valid use
    const dry = chaos.useAbility(new Chess(this.chess.fen()), structuredClone(this.cs), this.color, id, targets);
    if (dry.error) return toast(dry.error, 'err');
    try {
      const r = await api(`/api/abilities/${id}/spend`, { method: 'POST' });
      state.user.wallet.credits = r.credits; renderAccount();
    } catch (e) { return toast(e.message, 'err'); }
    const res = chaos.useAbility(this.chess, this.cs, this.color, id, targets);
    if (res.error) return toast(res.error, 'err');
    sound.ability();
    this.log.push({ kind: 'ability', by: this.color, text: res.text, fen: this.chess.fen() });
    this.sync();
    if (!this.checkEnd() && res.endsTurn) this.botMove();
  }
  renderPlayers() {
    const bottom = this.board.orientation, top = bottom === 'w' ? 'b' : 'w';
    const info = (c) => c === this.color
      ? { name: state.user?.username || 'You', rating: state.user?.ratings.blitz.rating, link: !!state.user }
      : { name: `${this.bot.emoji} ${this.bot.name}`, rating: this.bot.rating, extra: this.thinking ? ' <span class="thinking">thinking…</span>' : '' };
    $('#pTop').innerHTML = this.playerHtml(info(top), top, null);
    $('#pBottom').innerHTML = this.playerHtml(info(bottom), bottom, null);
  }
  sync() {
    this.viewPly = null;
    const last = this.moves().at(-1);
    this.board.setPosition(this.chess.fen(), last?.from ? last : null);
    this.renderMoves(); this.renderPlayers(); this.renderAbilities();
  }
  /** Apply a move to the real game; returns the move record or null. */
  play(mv, by) {
    if (this.isChaos) {
      const r = chaos.makeMove(this.chess, this.cs, mv);
      if (r.error) { toast(r.error, 'err'); return null; }
      this.log.push({ kind: 'move', by, san: r.san, from: r.from, to: r.to, fen: this.chess.fen(), extra: !!r.extraMove });
      return r;
    }
    return this.chess.move(mv);
  }
  userMove(from, to, promotion) {
    const m = this.play({ from, to, promotion }, this.color);
    if (!m) return this.sync();
    sound.forSan(m.san); this.sync();
    if (this.checkEnd()) return;
    if (this.chess.turn() === this.color) { toast('⚡ Double move — go again!'); return; }
    this.botMove();
  }
  async botMove() {
    this.thinking = true; this.renderPlayers(); this.renderAbilities();
    const started = Date.now();
    const fen = this.chess.fen(), token = (this.token = {});
    let mv;
    try { mv = await askBot(fen, this.bot.id); } catch (e) { toast('Bot error: ' + e.message, 'err'); }
    await new Promise((r) => setTimeout(r, Math.max(0, 350 - (Date.now() - started)))); // feel natural
    if (token !== this.token || this.over || !currentGame || currentGame !== this) return;
    this.thinking = false;
    if (this.isChaos) {
      // the engine doesn't know about frozen/shielded pieces; fall back to a legal alternative
      const legal = chaos.legalMoves(this.chess, this.cs);
      if (!mv || !legal.some((l) => l.from === mv.from && l.to === mv.to)) {
        const caps = legal.filter((l) => l.captured);
        const pool = caps.length ? caps : legal;
        mv = pool[Math.floor(Math.random() * pool.length)];
      }
    }
    if (mv) { const m = this.play({ from: mv.from, to: mv.to, promotion: mv.promotion }, this.color === 'w' ? 'b' : 'w'); if (m) sound.forSan(m.san); }
    this.sync();
    if (!this.checkEnd() && this.chess.turn() !== this.color) this.botMove();
  }
  async hint() {
    if (this.over || this.thinking || this.chess.turn() !== this.color) return;
    $('#hint').disabled = true;
    const mv = await askBot(this.chess.fen(), 'advanced', 1200).catch(() => null);
    $('#hint').disabled = false;
    if (!mv) return;
    const sqs = [mv.from, mv.to].map((s) => this.board.el.querySelector(`[data-sq="${s}"]`));
    sqs.forEach((e) => e?.classList.add('hinted'));
    setTimeout(() => sqs.forEach((e) => e?.classList.remove('hinted')), 2000);
  }
  takeback() {
    if (this.over || this.isChaos) return;
    this.token = null; this.thinking = false;
    this.chess.undo();
    if (this.chess.turn() !== this.color) this.chess.undo();
    this.sync();
  }
  checkEnd() {
    const c = this.chess;
    if (this.isChaos) {
      const st = chaos.gameStatus(c, this.cs);
      if (st) this.end(st.result, st.reason);
      return !!st;
    }
    if (!c.isGameOver()) return false;
    if (c.isCheckmate()) this.end(c.turn() === 'w' ? '0-1' : '1-0', 'checkmate');
    else this.end('1/2-1/2', c.isStalemate() ? 'stalemate' : c.isInsufficientMaterial() ? 'insufficient material' : c.isThreefoldRepetition() ? 'threefold repetition' : '50-move rule');
    return true;
  }
  pgn(result) {
    const me = state.user?.username || 'You';
    const [W, B] = this.color === 'w' ? [me, this.bot.name] : [this.bot.name, me];
    if (!this.isChaos) { this.chess.setHeader('White', W); this.chess.setHeader('Black', B); this.chess.setHeader('Result', result); return this.chess.pgn(); }
    const body = this.log.map((e) => (e.kind === 'move' ? e.san : `{${e.by === 'w' ? 'White' : 'Black'}: ${e.text}}`)).join(' ');
    return `[White "${W}"]\n[Black "${B}"]\n[Result "${result}"]\n[Variant "Chaos (abilities)"]\n\n${body} ${result}`;
  }
  async end(result, reason) {
    this.over = { result, reason }; this.token = null; this.thinking = false;
    this.cancelTargeting();
    sound.end();
    const won = (result === '1-0' && this.color === 'w') || (result === '0-1' && this.color === 'b');
    const draw = result === '1/2-1/2';
    const st = botStats(); const s = (st[this.bot.id] ||= { w: 0, l: 0, d: 0 });
    s[won ? 'w' : draw ? 'd' : 'l']++; localStorage.setItem('botStats', JSON.stringify(st));
    $('#controls').innerHTML = '';
    const again = `#/bot/${this.bot.id}/${this.color === 'w' ? 'b' : 'w'}${this.isChaos ? '/chaos' : ''}`;
    $('#banner').innerHTML = `<div class="banner result ${won ? 'win' : draw ? '' : 'loss'}"><div class="res">${result}</div><b>${won ? 'You win! 🎉' : draw ? 'Draw' : `${esc(this.bot.name)} wins`}</b><span>${reason}</span>
      <span id="earned"></span>
      <div class="row"><a class="btn primary sm" href="${again}">Play again</a><a class="btn ghost sm" href="#/bots">Other bots</a></div></div>`;
    this.renderPlayers(); this.renderAbilities();
    if (state.user) {
      try {
        const r = await api('/api/botgame', { method: 'POST', body: JSON.stringify({ pgn: this.pgn(result), result, reason, botName: this.bot.name, botId: this.bot.id, color: this.color, mode: this.isChaos ? 'chaos' : 'classic', log: this.isChaos ? this.log : undefined }) });
        if (STATIC) { state.user = localUser(); renderAccount(); }
        if (r.earned && $('#earned')) $('#earned').innerHTML = `<span class="reward">+${r.earned} 🪙 credits</span>`;
        else if (won && $('#earned')) $('#earned').innerHTML = '<small>Daily bot-credit limit reached</small>';
      } catch {}
    } else if (won && $('#earned')) $('#earned').innerHTML = '<small><a href="#/register">Sign up</a> to earn credits for wins</small>';
  }
  destroy() { super.destroy(); this.token = null; }
}
function pageBotGame(botId, color, mode) {
  const bot = BOTS.find((b) => b.id === botId);
  if (!bot) { location.hash = '#/bots'; return; }
  currentGame = new BotGame(bot, color === 'r' ? (Math.random() < 0.5 ? 'w' : 'b') : color, mode);
}

// ---------- pass & play (two humans, one device) ----------
class LocalGame extends GameView {
  constructor(mode) {
    super({ online: false });
    this.isChaos = mode === 'chaos';
    this.chess = new Chess(); this.over = null;
    this.cs = this.isChaos ? chaos.createChaosState() : null;
    this.log = [];
    this.autoFlip = localStorage.getItem('autoFlip') === 'on';
    $('#meta').innerHTML = `${this.isChaos ? '<span class="tag-chaos">⚡ chaos</span> ' : ''}Pass & play · unrated`;
    $('#controls').innerHTML = `<label class="toggle"><input type="checkbox" id="autoFlip" ${this.autoFlip ? 'checked' : ''}> Flip board each turn</label>
      <button class="btn ghost" id="resign">🏳 Resign</button><a class="btn ghost" href="#/local/${mode}" id="restart">↻ New game</a>`;
    $('#autoFlip').addEventListener('change', (e) => { this.autoFlip = e.target.checked; localStorage.setItem('autoFlip', this.autoFlip ? 'on' : 'off'); this.sync(); });
    $('#resign').addEventListener('click', () => {
      if (this.over) return;
      const side = this.chess.turn() === 'w' ? 'White' : 'Black';
      if (confirm(`${side} resigns?`)) this.end(this.chess.turn() === 'w' ? '0-1' : '1-0', `${side.toLowerCase()} resigned`);
    });
    $('#restart').addEventListener('click', (e) => { e.preventDefault(); if (confirm('Start a new game?')) route(); });
    this.sync(); sound.start();
  }
  moves() { return this.isChaos ? this.log : this.chess.history({ verbose: true }); }
  canMove() { return !this.over && !this.targeting && this.viewPly === null; }
  chaosState() { return this.cs; }
  chaosEffects() { return this.cs ? chaos.effectsView(this.cs) : []; }
  liveChess() { return new Chess(this.chess.fen()); }
  myColor() { return this.isChaos ? this.chess.turn() : null; }
  abilityWallet() { return { free: true, credits: Infinity, owned: chaos.ABILITIES.map((a) => a.id) }; }
  abilitiesBlocked() { return this.over ? 'Game over' : this.viewPly !== null ? 'Go to the latest move first' : null; }
  sendAbility(id, targets) {
    const color = this.chess.turn();
    const r = chaos.useAbility(this.chess, this.cs, color, id, targets);
    if (r.error) return toast(r.error, 'err');
    sound.ability();
    this.log.push({ kind: 'ability', by: color, text: r.text, fen: this.chess.fen() });
    this.sync(); this.checkEnd();
  }
  renderPlayers() {
    const bottom = this.board.orientation, top = bottom === 'w' ? 'b' : 'w';
    const info = (c) => ({ name: c === 'w' ? 'White' : 'Black', extra: !this.over && this.chess.turn() === c ? ' <span class="thinking">to move</span>' : '' });
    $('#pTop').innerHTML = this.playerHtml(info(top), top, null);
    $('#pBottom').innerHTML = this.playerHtml(info(bottom), bottom, null);
  }
  sync() {
    this.viewPly = null;
    if (this.autoFlip && !this.over) this.board.orientation = this.chess.turn();
    const last = this.moves().at(-1);
    this.board.setPosition(this.chess.fen(), last?.from ? last : null);
    this.renderMoves(); this.renderPlayers(); this.renderAbilities();
  }
  userMove(from, to, promotion) {
    const by = this.chess.turn();
    let m;
    if (this.isChaos) {
      m = chaos.makeMove(this.chess, this.cs, { from, to, promotion });
      if (m.error) { toast(m.error, 'err'); return this.sync(); }
      this.log.push({ kind: 'move', by, san: m.san, from: m.from, to: m.to, fen: this.chess.fen(), extra: !!m.extraMove });
      if (m.extraMove) toast('⚡ Double move — go again!');
    } else m = this.chess.move({ from, to, promotion });
    sound.forSan(m.san);
    this.sync(); this.checkEnd();
  }
  checkEnd() {
    const c = this.chess;
    let st = null;
    if (this.isChaos) st = chaos.gameStatus(c, this.cs);
    else if (c.isGameOver()) st = c.isCheckmate() ? { result: c.turn() === 'w' ? '0-1' : '1-0', reason: 'checkmate' }
      : { result: '1/2-1/2', reason: c.isStalemate() ? 'stalemate' : c.isInsufficientMaterial() ? 'insufficient material' : c.isThreefoldRepetition() ? 'threefold repetition' : '50-move rule' };
    if (st) this.end(st.result, st.reason);
    return !!st;
  }
  end(result, reason) {
    this.over = { result, reason };
    this.cancelTargeting(); sound.end();
    const head = result === '1/2-1/2' ? 'Draw' : `${result === '1-0' ? 'White' : 'Black'} wins`;
    $('#banner').innerHTML = `<div class="banner result"><div class="res">${result}</div><b>${head}</b><span>${esc(reason)}</span>
      <div class="row"><a class="btn primary sm" href="#/local/${this.isChaos ? 'chaos' : 'classic'}" id="again">Play again</a><a class="btn ghost sm" href="#/">Home</a></div></div>`;
    $('#again').addEventListener('click', (e) => { e.preventDefault(); route(); });
    this.renderPlayers(); this.renderAbilities();
  }
}
function pageLocal(mode) { currentGame = new LocalGame(mode); }
function needsServer() {
  view.innerHTML = `<div class="card narrow center"><h2>📴 Needs the online server</h2>
    <p>Accounts, ratings and the leaderboard live on the Chess Arena server, which GitHub Pages can't run.</p>
    <p class="muted">Bots, pass & play and abilities work right here. To host the full site with multiplayer, run the Node server — see the <a href="https://github.com/Vman50/chessgame#run">README</a>.</p>
    <div class="row" style="justify-content:center"><a class="btn primary" href="#/bots">Play a bot</a><a class="btn" href="#/local/classic">Pass & play</a></div></div>`;
}

// ---------- shop ----------
const TIER_ORDER = { common: 0, rare: 1, epic: 2, legendary: 3 };
async function pageShop(purchaseId) {
  view.innerHTML = '<div class="card center"><span class="spinner"></span></div>';
  let shop;
  try { shop = await api('/api/shop'); } catch (e) { view.innerHTML = `<div class="card">${esc(e.message)}</div>`; return; }
  if (purchaseId && state.user) pollPurchase(purchaseId);
  const w = shop.wallet;
  if (w && state.user) state.user.wallet = w;
  view.innerHTML = `
    <div class="card"><div class="row between"><h2 style="margin:0">⚡ Abilities</h2><span id="shopWallet"></span></div>
      <p class="muted">Unlock abilities with credits, then spend credits each time you use one in a <b>Chaos</b> game (max ${chaos.MAX_USES} per game). Earn credits by playing: +10 per finished game, +15 per win, +5 extra in Chaos, daily bonus, and beating bots.</p>
      <div class="shop-grid" id="abilityGrid"></div></div>
    ${STATIC ? '<div class="card"><h2>💎 Get more credits</h2><p class="muted">Earn credits by beating bots and claiming the daily bonus. Credit packs and the Arena Pass (legendary abilities) are only sold in the online version.</p></div>' : `<div class="card"><h2>💎 Get more credits</h2>
      ${shop.paymentMode === 'demo' ? '<div class="demo-banner">🧪 <b>Demo mode:</b> payments are simulated and no money is charged. Set <code>STRIPE_SECRET_KEY</code> on the server to take real payments.</div>' : ''}
      <div class="shop-grid">${shop.products.map((p) => `
        <div class="shop-card product ${p.premium ? 'pass' : ''}"><div class="emoji">${p.emoji}</div><h3>${esc(p.name)}</h3>
          <div class="amt">${p.premium ? '' : `${p.credits.toLocaleString()} 🪙`}</div>${p.tag ? `<p>${esc(p.tag)}</p>` : '<p></p>'}
          <button class="btn primary" data-buy="${p.id}" ${p.premium && w?.premium ? 'disabled' : ''}>${p.premium && w?.premium ? 'Owned ✓' : `$${(p.cents / 100).toFixed(2)}`}</button></div>`).join('')}</div></div>`}
    ${state.user ? `<div class="card"><h2>History</h2>${shop.history.length ? `<table class="table ledger"><tbody>${shop.history.map((h) => `<tr><td class="${h.delta > 0 ? 'pos' : 'neg'}">${h.delta > 0 ? '+' : ''}${h.delta}</td><td>${esc(h.reason)}</td><td class="muted">${ago(h.at)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">Nothing yet.</p>'}</div>` : ''}`;
  const renderGrid = () => {
    const w = state.user?.wallet;
    $('#abilityGrid').innerHTML = [...shop.abilities].sort((a, b) => TIER_ORDER[a.tier] - TIER_ORDER[b.tier]).map((a) => {
      const owned = w?.owned.includes(a.id);
      const action = owned ? '<span class="btn sm" style="cursor:default">✓ Unlocked</span>'
        : a.premium ? (STATIC ? '<span class="btn sm" style="cursor:default">👑 Online only</span>' : '<button class="btn sm" data-buy="arena_pass">👑 Arena Pass</button>')
        : `<button class="btn primary sm" data-unlock="${a.id}" ${!w || w.credits < a.unlock ? 'disabled' : ''}>Unlock · ${a.unlock} 🪙</button>`;
      return `<div class="shop-card ${owned ? 'owned' : ''} ${a.tier}"><div class="emoji">${a.emoji}</div><h3>${esc(a.name)}</h3>
        <small class="tier-${a.tier}" style="text-transform:uppercase;font-weight:700">${a.tier}${a.freeAction ? ' · free action' : ''}</small>
        <p>${esc(a.description)}</p><div class="row between"><span class="price">${a.cost} 🪙 / use</span>${action}</div></div>`;
    }).join('');
    renderShopWallet();
  };
  renderGrid();
  view.onclick = async (e) => {
    const un = e.target.closest('[data-unlock]'), buy = e.target.closest('[data-buy]');
    if (un) {
      if (!state.user) return (location.hash = '#/login');
      try { const r = await api(`/api/abilities/${un.dataset.unlock}/unlock`, { method: 'POST' }); state.user.wallet = r.wallet; renderAccount(); renderGrid(); sound.ability(); toast(`${ABIL[un.dataset.unlock].emoji} ${ABIL[un.dataset.unlock].name} unlocked!`); }
      catch (err) { toast(err.message, 'err'); }
    }
    if (buy) {
      if (!state.user) return (location.hash = '#/login');
      try {
        const r = await api('/api/checkout', { method: 'POST', body: JSON.stringify({ product: buy.dataset.buy }) });
        if (r.url) location.href = r.url; // Stripe Checkout
        else if (r.demo) demoCheckout(r.id, shop.products.find((p) => p.id === buy.dataset.buy));
      } catch (err) { toast(err.message, 'err'); }
    }
  };
}
function renderShopWallet() {
  const el = $('#shopWallet'); if (!el) return;
  const w = state.user?.wallet;
  el.innerHTML = w ? `<span class="credits-pill">🪙 ${w.credits}</span>${w.premium ? ' <span class="tier tier-Gold">👑 Arena Pass</span>' : ''}` : '<a href="#/login">Log in</a> to earn and spend credits';
}
function demoCheckout(id, p) {
  const dlg = document.createElement('dialog');
  dlg.innerHTML = `<form method="dialog" class="checkout"><h3>${p.emoji} ${esc(p.name)} — $${(p.cents / 100).toFixed(2)}</h3>
    <div class="demo-banner">🧪 Demo checkout — this is a simulation and <b>no real payment is taken</b>.</div>
    <div class="fake-card">•••• •••• •••• 4242 &nbsp; 12/34 &nbsp; 123</div>
    <div class="row end"><button class="btn ghost" value="cancel">Cancel</button><button class="btn primary" value="ok">Pay (demo)</button></div></form>`;
  document.body.appendChild(dlg); dlg.showModal();
  dlg.addEventListener('close', async () => {
    dlg.remove();
    if (dlg.returnValue !== 'ok') return;
    try {
      const r = await api(`/api/purchases/${id}/demo-confirm`, { method: 'POST' });
      state.user.wallet = r.wallet; renderAccount(); sound.start();
      toast(`Purchase complete! ${p.premium ? '👑 Welcome to the Arena Pass' : `+${p.credits} 🪙`}`);
      pageShop();
    } catch (e) { toast(e.message, 'err'); }
  });
}
async function pollPurchase(id) {
  for (let i = 0; i < 15; i++) {
    try {
      const r = await api(`/api/purchases/${id}`);
      if (r.status === 'paid') { state.user.wallet = r.wallet; renderAccount(); toast('Payment received — thank you! 🎉'); return; }
    } catch { return; }
    await new Promise((res) => setTimeout(res, 2000));
  }
  toast('Payment is still processing — your credits will appear shortly.');
}

// ---------- leaderboard ----------
async function pageLeaderboard(cat) {
  if (STATIC) return needsServer();
  const cats = ['bullet', 'blitz', 'rapid', 'chaos'];
  view.innerHTML = `<div class="card"><div class="row between"><h2>Leaderboard</h2>
    <div class="tabs">${cats.map((c) => `<a href="#/leaderboard/${c}" class="${c === cat ? 'active' : ''}">${c === 'chaos' ? '⚡ chaos' : c}</a>`).join('')}</div></div>
    <div id="lb"><span class="spinner"></span></div>
    <details class="tiers"><summary>Rank tiers</summary><div class="tier-list">${[0, 900, 1200, 1500, 1800, 2100, 2400].map((r) => `<div>${tierBadge(r)} <small>${r}+</small></div>`).join('')}</div></details></div>`;
  try {
    const { players } = await api(`/api/leaderboard/${cat}`);
    $('#lb').innerHTML = players.length ? `<table class="table"><thead><tr><th>#</th><th>Player</th><th>Rating</th><th>Tier</th><th>Games</th><th>W / L / D</th><th>Peak</th></tr></thead><tbody>
      ${players.map((p) => `<tr class="${p.username === state.user?.username ? 'me' : ''}"><td>${p.rank <= 3 ? ['🥇', '🥈', '🥉'][p.rank - 1] : p.rank}</td>
      <td><a href="#/u/${esc(p.username)}">${esc(p.username)}</a></td><td><b>${p.rating}</b>${p.games < 20 ? '<sup>?</sup>' : ''}</td><td>${tierBadge(p.rating)}</td>
      <td>${p.games}</td><td>${p.wins} / ${p.losses} / ${p.draws}</td><td>${p.peak}</td></tr>`).join('')}</tbody></table>`
      : `<p class="muted">No rated ${cat} games yet. Be the first on the board!</p>`;
  } catch (e) { $('#lb').textContent = e.message; }
}

// ---------- profile ----------
async function pageProfile(name) {
  if (STATIC) return needsServer();
  view.innerHTML = '<div class="card center"><span class="spinner"></span></div>';
  try {
    const { user: u, games } = await api(`/api/users/${encodeURIComponent(name)}`);
    const resultFor = (g) => {
      const white = g.white_id === u.id;
      if (g.result === '1/2-1/2') return ['½', 'draw'];
      return (g.result === '1-0') === white ? ['W', 'win'] : ['L', 'loss'];
    };
    view.innerHTML = `<div class="profile">
      <div class="card"><h2>${esc(u.username)} ${u.online ? '<span class="online">● online</span>' : ''}</h2><p class="muted">Member since ${new Date(u.createdAt).toLocaleDateString()}</p>${myRatingsHtml(u).replace('Your ratings', 'Ratings')}</div>
      <div class="card"><h2>Recent games</h2>${games.length ? `<table class="table"><thead><tr><th></th><th>White</th><th>Black</th><th>Result</th><th>Type</th><th>When</th></tr></thead><tbody>
      ${games.map((g) => { const [r, cls] = resultFor(g); const d = g.white_id === u.id ? g.white_delta : g.black_delta; return `<tr class="click" data-id="${g.id}">
        <td><span class="res-badge ${cls}">${r}</span></td><td>${esc(g.white_name)}${g.white_rating ? ` <small>${g.white_rating}</small>` : ''}</td>
        <td>${esc(g.black_name)}${g.black_rating ? ` <small>${g.black_rating}</small>` : ''}</td>
        <td>${g.result} <small class="muted">${esc(g.reason)}</small></td>
        <td>${g.time_control === 'bot' ? 'bot' : g.time_control}${g.rated ? ` · rated ${d != null ? `<span class="delta ${d >= 0 ? 'up' : 'down'}">${d >= 0 ? '+' : ''}${d}</span>` : ''}` : ''}</td>
        <td class="muted">${ago(g.ended_at)}</td></tr>`; }).join('')}</tbody></table>` : '<p class="muted">No games yet.</p>'}</div></div>`;
    view.querySelectorAll('tr.click').forEach((tr) => tr.addEventListener('click', () => (location.hash = `#/game/${tr.dataset.id}`)));
  } catch (e) { view.innerHTML = `<div class="card center"><h2>${esc(e.message)}</h2></div>`; }
}

// ---------- auth ----------
function pageAuth(mode) {
  if (STATIC) return needsServer();
  const reg = mode === 'register';
  view.innerHTML = `<div class="card narrow center"><h2>${reg ? 'Create your account' : 'Welcome back'}</h2>
    <form id="authForm" class="form"><input name="username" placeholder="Username" autocomplete="username" required minlength="3" maxlength="20">
    <input name="password" type="password" placeholder="Password" autocomplete="${reg ? 'new-password' : 'current-password'}" required minlength="6">
    <button class="btn primary big">${reg ? 'Sign up' : 'Log in'}</button><p class="err" id="authErr"></p></form>
    <p class="muted">${reg ? 'Already have an account? <a href="#/login">Log in</a>' : 'New here? <a href="#/register">Create an account</a>'}</p></div>`;
  $('#authForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    try {
      const d = await api(`/api/${reg ? 'register' : 'login'}`, { method: 'POST', body: JSON.stringify({ username: f.username.value.trim(), password: f.password.value }) });
      state.token = d.token; state.user = d.user; localStorage.setItem('token', d.token);
      renderAccount(); connectSocket(); toast(reg ? `Welcome, ${d.user.username}!` : 'Logged in'); location.hash = '#/';
    } catch (err) { $('#authErr').textContent = err.message; }
  });
}

window.addEventListener('hashchange', () => { if (state.user && (currentPage === 'lobby' || currentPage === 'profile')) loadMe(); });

if (STATIC) document.querySelectorAll('.online-only').forEach((e) => e.remove());
await loadMe();
connectSocket();
route();
