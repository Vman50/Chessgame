// SQLite persistence (node:sqlite, built into Node 22+)
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { CATEGORIES, START_RATING } from './rating.js';

const file = process.env.DB_FILE || new URL('../data/chess.db', import.meta.url).pathname;
if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
export const db = new DatabaseSync(file);
db.exec(`
PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  pass_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS ratings (
  user_id INTEGER NOT NULL,
  category TEXT NOT NULL,
  rating INTEGER NOT NULL,
  peak INTEGER NOT NULL,
  games INTEGER NOT NULL DEFAULT 0,
  wins INTEGER NOT NULL DEFAULT 0,
  losses INTEGER NOT NULL DEFAULT 0,
  draws INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, category)
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS games (
  id TEXT PRIMARY KEY,
  white_id INTEGER, black_id INTEGER,
  white_name TEXT NOT NULL, black_name TEXT NOT NULL,
  white_rating INTEGER, black_rating INTEGER,
  white_delta INTEGER, black_delta INTEGER,
  result TEXT NOT NULL,          -- '1-0' | '0-1' | '1/2-1/2' | '*'
  reason TEXT NOT NULL,
  time_control TEXT NOT NULL,    -- e.g. '5+0' or 'bot'
  category TEXT,
  rated INTEGER NOT NULL DEFAULT 0,
  pgn TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  ended_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS unlocks (
  user_id INTEGER NOT NULL, ability_id TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (user_id, ability_id)
);
CREATE TABLE IF NOT EXISTS ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, delta INTEGER NOT NULL, reason TEXT NOT NULL, at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS ledger_user ON ledger(user_id, at);
CREATE TABLE IF NOT EXISTS purchases (
  id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, product TEXT NOT NULL, amount_cents INTEGER NOT NULL,
  provider TEXT NOT NULL, provider_ref TEXT, status TEXT NOT NULL, created_at INTEGER NOT NULL, paid_at INTEGER
);
CREATE INDEX IF NOT EXISTS games_white ON games(white_id, ended_at);
CREATE INDEX IF NOT EXISTS games_black ON games(black_id, ended_at);
`);

// Lightweight migrations for databases created by earlier versions
function addColumn(table, col, def) {
  if (!db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
}
addColumn('users', 'credits', 'INTEGER NOT NULL DEFAULT 100');
addColumn('users', 'premium', 'INTEGER NOT NULL DEFAULT 0');
addColumn('users', 'last_daily', 'INTEGER NOT NULL DEFAULT 0');
addColumn('games', 'mode', "TEXT NOT NULL DEFAULT 'classic'");
addColumn('games', 'log', 'TEXT');

const q = {
  insertUser: db.prepare('INSERT INTO users (username, pass_hash, salt, created_at) VALUES (?, ?, ?, ?)'),
  userByName: db.prepare('SELECT * FROM users WHERE username = ?'),
  userById: db.prepare('SELECT id, username, created_at, credits, premium, last_daily FROM users WHERE id = ?'),
  insertRating: db.prepare('INSERT OR IGNORE INTO ratings (user_id, category, rating, peak) VALUES (?, ?, ?, ?)'),
  ratings: db.prepare('SELECT category, rating, peak, games, wins, losses, draws FROM ratings WHERE user_id = ?'),
  rating: db.prepare('SELECT * FROM ratings WHERE user_id = ? AND category = ?'),
  updateRating: db.prepare(`UPDATE ratings SET rating = ?, peak = MAX(peak, ?), games = games + 1,
      wins = wins + ?, losses = losses + ?, draws = draws + ? WHERE user_id = ? AND category = ?`),
  insertSession: db.prepare('INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)'),
  session: db.prepare('SELECT user_id FROM sessions WHERE token = ?'),
  deleteSession: db.prepare('DELETE FROM sessions WHERE token = ?'),
  insertGame: db.prepare(`INSERT INTO games (id, white_id, black_id, white_name, black_name, white_rating, black_rating,
      white_delta, black_delta, result, reason, time_control, category, rated, pgn, started_at, ended_at, mode, log)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
  game: db.prepare('SELECT * FROM games WHERE id = ?'),
  userGames: db.prepare(`SELECT id, white_name, black_name, white_rating, black_rating, white_delta, black_delta, result, reason,
      time_control, rated, ended_at, white_id, black_id, mode FROM games WHERE white_id = ? OR black_id = ? ORDER BY ended_at DESC LIMIT ?`),
  leaderboard: db.prepare(`SELECT u.username, r.rating, r.peak, r.games, r.wins, r.losses, r.draws FROM ratings r
      JOIN users u ON u.id = r.user_id WHERE r.category = ? AND r.games > 0 ORDER BY r.rating DESC LIMIT ?`),
  rankOf: db.prepare('SELECT COUNT(*) + 1 AS rank FROM ratings WHERE category = ? AND games > 0 AND rating > ?'),
  stats: db.prepare('SELECT (SELECT COUNT(*) FROM users) AS users, (SELECT COUNT(*) FROM games) AS games'),
};

export function createUser(username, passHash, salt) {
  const { lastInsertRowid } = q.insertUser.run(username, passHash, salt, Date.now());
  const id = Number(lastInsertRowid);
  for (const c of CATEGORIES) q.insertRating.run(id, c, START_RATING, START_RATING);
  return id;
}
export const getUserByName = (name) => q.userByName.get(name);
export const getUserById = (id) => q.userById.get(id);
export function getRatings(userId) {
  const out = {};
  for (const r of q.ratings.all(userId)) out[r.category] = { ...r };
  for (const c of CATEGORIES) out[c] ??= { category: c, rating: START_RATING, peak: START_RATING, games: 0, wins: 0, losses: 0, draws: 0 };
  return out;
}
export const getRating = (userId, cat) => q.rating.get(userId, cat) || { rating: START_RATING, games: 0 };
export function applyRating(userId, cat, newRating, score) {
  q.insertRating.run(userId, cat, START_RATING, START_RATING); // categories added after signup
  q.updateRating.run(newRating, newRating, score === 1 ? 1 : 0, score === 0 ? 1 : 0, score === 0.5 ? 1 : 0, userId, cat);
}
export const createSession = (token, userId) => q.insertSession.run(token, userId, Date.now());
export const sessionUser = (token) => q.session.get(token)?.user_id;
export const deleteSession = (token) => q.deleteSession.run(token);
export function saveGame(g) {
  q.insertGame.run(g.id, g.white_id ?? null, g.black_id ?? null, g.white_name, g.black_name, g.white_rating ?? null,
    g.black_rating ?? null, g.white_delta ?? null, g.black_delta ?? null, g.result, g.reason, g.time_control,
    g.category ?? null, g.rated ? 1 : 0, g.pgn, g.started_at, g.ended_at, g.mode || 'classic', g.log ? JSON.stringify(g.log) : null);
}
export function getGame(id) {
  const g = q.game.get(id);
  if (g?.log) g.log = JSON.parse(g.log);
  return g;
}
export const userGames = (userId, limit = 30) => q.userGames.all(userId, userId, limit);
export const leaderboard = (cat, limit = 100) => q.leaderboard.all(cat, limit);
export const rankOf = (cat, rating) => q.rankOf.get(cat, rating).rank;
export const siteStats = () => q.stats.get();
