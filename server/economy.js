// Credits economy: balances, ledger, ability unlocks, rewards, purchases.
import { db } from './db.js';
import { ABILITIES } from '../public/js/abilities.js';

export const PRODUCTS = {
  credits_s: { name: 'Pouch of Credits', credits: 500, cents: 99, emoji: '🪙' },
  credits_m: { name: 'Chest of Credits', credits: 1600, cents: 299, emoji: '💰', tag: '+7% bonus' },
  credits_l: { name: 'Vault of Credits', credits: 5500, cents: 799, emoji: '🏦', tag: '+37% bonus' },
  arena_pass: { name: 'Arena Pass', credits: 1000, cents: 499, emoji: '👑', premium: true,
    tag: 'Legendary abilities · 2× earnings · gold name · 1000 credits' },
};
export const STARTING_CREDITS = 100;
export const DAILY_BONUS = 25;
export const BOT_DAILY_CAP = 60;
const BOT_REWARD = { random: 1, beginner: 2, casual: 4, intermediate: 6, advanced: 10, expert: 20 };

const q = {
  user: db.prepare('SELECT id, credits, premium, last_daily FROM users WHERE id = ?'),
  add: db.prepare('UPDATE users SET credits = credits + ? WHERE id = ?'),
  spend: db.prepare('UPDATE users SET credits = credits - ? WHERE id = ? AND credits >= ?'),
  ledger: db.prepare('INSERT INTO ledger (user_id, delta, reason, at) VALUES (?, ?, ?, ?)'),
  history: db.prepare('SELECT delta, reason, at FROM ledger WHERE user_id = ? ORDER BY id DESC LIMIT ?'),
  sumSince: db.prepare('SELECT COALESCE(SUM(delta), 0) AS s FROM ledger WHERE user_id = ? AND reason LIKE ? AND at >= ?'),
  unlocks: db.prepare('SELECT ability_id FROM unlocks WHERE user_id = ?'),
  unlock: db.prepare('INSERT OR IGNORE INTO unlocks (user_id, ability_id, at) VALUES (?, ?, ?)'),
  setPremium: db.prepare('UPDATE users SET premium = 1 WHERE id = ?'),
  setDaily: db.prepare('UPDATE users SET last_daily = ? WHERE id = ? AND last_daily < ?'),
  insertPurchase: db.prepare('INSERT INTO purchases (id, user_id, product, amount_cents, provider, provider_ref, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'),
  purchase: db.prepare('SELECT * FROM purchases WHERE id = ?'),
  markPaid: db.prepare("UPDATE purchases SET status = 'paid', paid_at = ? WHERE id = ? AND status = 'pending'"),
  setRef: db.prepare('UPDATE purchases SET provider_ref = ? WHERE id = ?'),
};
const tx = (fn) => { db.exec('BEGIN'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } };
const startOfDay = () => { const d = new Date(); d.setUTCHours(0, 0, 0, 0); return d.getTime(); };

export const balance = (userId) => q.user.get(userId)?.credits ?? 0;
export const isPremium = (userId) => !!q.user.get(userId)?.premium;
export const history = (userId, limit = 30) => q.history.all(userId, limit);

export function grant(userId, amount, reason) {
  if (amount <= 0) return balance(userId);
  tx(() => { q.add.run(amount, userId); q.ledger.run(userId, amount, reason, Date.now()); });
  return balance(userId);
}
/** Atomically spend; returns new balance or null if insufficient. */
export function spend(userId, amount, reason) {
  return tx(() => {
    if (q.spend.run(amount, userId, amount).changes !== 1) return null;
    q.ledger.run(userId, -amount, reason, Date.now());
    return balance(userId);
  });
}

export function ownedAbilities(userId) {
  const set = new Set(q.unlocks.all(userId).map((r) => r.ability_id));
  const prem = isPremium(userId);
  return ABILITIES.filter((a) => a.unlock === 0 || set.has(a.id) || (a.premium && prem)).map((a) => a.id);
}
export const hasAbility = (userId, id) => ownedAbilities(userId).includes(id);

export function unlockAbility(userId, id) {
  const a = ABILITIES.find((x) => x.id === id);
  if (!a) return { error: 'Unknown ability' };
  if (hasAbility(userId, id)) return { error: 'Already unlocked' };
  if (a.premium) return { error: 'This legendary ability comes with the Arena Pass' };
  const left = spend(userId, a.unlock, `unlock ${a.name}`);
  if (left === null) return { error: `You need ${a.unlock} credits` };
  q.unlock.run(userId, id, Date.now());
  return { credits: left };
}

/** Credits for finishing an online game. outcome: 'win' | 'draw' | 'loss'. */
export function gameReward(userId, outcome, plies, mode) {
  if (plies < 10) return 0; // no farming via instant resignations
  let amt = 10 + (outcome === 'win' ? 15 : outcome === 'draw' ? 5 : 0);
  if (mode === 'chaos') amt += 5;
  if (isPremium(userId)) amt *= 2;
  grant(userId, amt, `game ${outcome}`);
  return amt;
}
/** Credits for beating a bot (client-reported, so small and capped per day). */
export function botReward(userId, botId) {
  let amt = BOT_REWARD[botId] || 0;
  if (!amt) return 0;
  if (isPremium(userId)) amt *= 2;
  const today = q.sumSince.get(userId, 'bot win%', startOfDay()).s;
  amt = Math.min(amt, Math.max(0, BOT_DAILY_CAP * (isPremium(userId) ? 2 : 1) - today));
  if (amt > 0) grant(userId, amt, `bot win vs ${botId}`);
  return amt;
}
export function claimDaily(userId) {
  const sod = startOfDay();
  if (q.setDaily.run(Date.now(), userId, sod).changes !== 1) return { error: 'Already claimed today — come back tomorrow' };
  const amt = DAILY_BONUS * (isPremium(userId) ? 2 : 1);
  return { amount: amt, credits: grant(userId, amt, 'daily bonus') };
}
export const dailyAvailable = (userId) => (q.user.get(userId)?.last_daily ?? 0) < startOfDay();

// ----- purchases -----
export function createPurchase(id, userId, product, provider) {
  const p = PRODUCTS[product];
  q.insertPurchase.run(id, userId, product, p.cents, provider, null, 'pending', Date.now());
}
export const getPurchase = (id) => q.purchase.get(id);
export const setPurchaseRef = (id, ref) => q.setRef.run(ref, id);
/** Idempotent: grants the product once. */
export function fulfill(purchaseId) {
  return tx(() => {
    const pur = q.purchase.get(purchaseId);
    if (!pur || q.markPaid.run(Date.now(), purchaseId).changes !== 1) return false;
    const p = PRODUCTS[pur.product];
    if (p.premium) q.setPremium.run(pur.user_id);
    q.add.run(p.credits, pur.user_id);
    q.ledger.run(pur.user_id, p.credits, `purchase ${p.name}`, Date.now());
    return true;
  });
}
