// Offline / static-hosting mode (e.g. GitHub Pages): there is no server, so the credits API is
// emulated in localStorage and online features report that they need the server.
import { ABILITIES } from './abilities.js';

/** True when the Socket.IO client failed to load, i.e. no Chess Arena server behind this page. */
export const STATIC = typeof window.io === 'undefined';

const KEY = 'offlineWallet';
const BOT_REWARD = { random: 1, beginner: 2, casual: 4, intermediate: 6, advanced: 10, expert: 20 };
const BOT_DAILY_CAP = 60, DAILY_BONUS = 25;
const today = () => new Date().toISOString().slice(0, 10);

function load() {
  const w = JSON.parse(localStorage.getItem(KEY) || 'null') || { credits: 100, unlocked: [], lastDaily: '', ledger: [], botDay: '', botEarned: 0 };
  return w;
}
function save(w) { localStorage.setItem(KEY, JSON.stringify(w)); }
function add(w, delta, reason) {
  w.credits += delta;
  w.ledger.unshift({ delta, reason, at: Date.now() });
  w.ledger.length = Math.min(w.ledger.length, 30);
}
function walletPayload(w = load()) {
  return {
    credits: w.credits, premium: false, dailyAvailable: w.lastDaily !== today(),
    owned: ABILITIES.filter((a) => a.unlock === 0 || w.unlocked.includes(a.id)).map((a) => a.id),
  };
}
export function localUser() {
  const r = { rating: '—', games: 0 };
  return { username: 'You', offline: true, ratings: { bullet: r, blitz: r, rapid: r, chaos: r }, wallet: walletPayload() };
}

const NEEDS_SERVER = 'This needs the online server — the GitHub Pages version is offline-only.';
/** Mirrors the server routes the offline UI uses. */
export async function localApi(path, opts = {}) {
  const method = (opts.method || 'GET').toUpperCase();
  const body = opts.body ? JSON.parse(opts.body) : {};
  const w = load();
  let m;
  if (path === '/api/me') return { user: localUser() };
  if (path === '/api/shop') return { abilities: ABILITIES, products: [], paymentMode: 'offline', wallet: walletPayload(w), history: w.ledger };
  if ((m = path.match(/^\/api\/abilities\/(\w+)\/(unlock|spend)$/)) && method === 'POST') {
    const a = ABILITIES.find((x) => x.id === m[1]);
    if (!a) throw new Error('Unknown ability');
    if (m[2] === 'unlock') {
      if (a.premium) throw new Error('Legendary abilities need the Arena Pass (online version only)');
      if (w.unlocked.includes(a.id) || a.unlock === 0) throw new Error('Already unlocked');
      if (w.credits < a.unlock) throw new Error(`You need ${a.unlock} credits`);
      add(w, -a.unlock, `unlock ${a.name}`); w.unlocked.push(a.id); save(w);
      return { wallet: walletPayload(w) };
    }
    if (!walletPayload(w).owned.includes(a.id)) throw new Error('You have not unlocked this ability');
    if (w.credits < a.cost) throw new Error(`Not enough credits (${a.cost} needed)`);
    add(w, -a.cost, `used ${a.name} vs bot`); save(w);
    return { credits: w.credits };
  }
  if (path === '/api/daily' && method === 'POST') {
    if (w.lastDaily === today()) throw new Error('Already claimed today — come back tomorrow');
    w.lastDaily = today(); add(w, DAILY_BONUS, 'daily bonus'); save(w);
    return { amount: DAILY_BONUS, credits: w.credits };
  }
  if (path === '/api/botgame' && method === 'POST') {
    const won = (body.result === '1-0' && body.color === 'w') || (body.result === '0-1' && body.color === 'b');
    if (w.botDay !== today()) { w.botDay = today(); w.botEarned = 0; }
    const earned = won ? Math.min(BOT_REWARD[body.botId] || 0, Math.max(0, BOT_DAILY_CAP - w.botEarned)) : 0;
    if (earned) { w.botEarned += earned; add(w, earned, `bot win vs ${body.botId}`); }
    save(w);
    return { earned };
  }
  if (path === '/api/live') return { games: [], stats: { online: 1, playing: 0 } };
  throw new Error(NEEDS_SERVER);
}

/** A stand-in for the Socket.IO client: listeners never fire, requests answer with an error. */
export const offlineSocket = {
  on() {}, off() {}, disconnect() {},
  emit(_ev, _data, ack) { if (typeof ack === 'function') ack({ error: NEEDS_SERVER }); },
};
