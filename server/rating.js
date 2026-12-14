// Elo rating + rank tiers
export const START_RATING = 1200;
export const CATEGORIES = ['bullet', 'blitz', 'rapid', 'chaos'];
export const MODES = ['classic', 'chaos'];

export const TIME_CONTROLS = {
  '1+0': { base: 60, inc: 0 }, '2+1': { base: 120, inc: 1 },
  '3+0': { base: 180, inc: 0 }, '3+2': { base: 180, inc: 2 }, '5+0': { base: 300, inc: 0 },
  '10+0': { base: 600, inc: 0 }, '15+10': { base: 900, inc: 10 },
};
export function categoryOf(tc, mode = 'classic') {
  if (mode === 'chaos') return 'chaos';
  const { base, inc } = TIME_CONTROLS[tc];
  const est = base + 40 * inc; // estimated game duration, like lichess
  return est < 180 ? 'bullet' : est < 480 ? 'blitz' : 'rapid';
}

/** K-factor: provisional players move faster. */
const kFactor = (games, rating) => (games < 20 ? 40 : rating >= 2200 ? 10 : 20);

/** score is from A's perspective: 1 win, 0.5 draw, 0 loss. Returns [newA, newB]. */
export function elo(a, b, score) {
  const expA = 1 / (1 + 10 ** ((b.rating - a.rating) / 400));
  const newA = Math.round(a.rating + kFactor(a.games, a.rating) * (score - expA));
  const newB = Math.round(b.rating + kFactor(b.games, b.rating) * ((1 - score) - (1 - expA)));
  return [Math.max(100, newA), Math.max(100, newB)];
}

export const TIERS = [
  { name: 'Bronze', min: 0 }, { name: 'Silver', min: 900 }, { name: 'Gold', min: 1200 },
  { name: 'Platinum', min: 1500 }, { name: 'Diamond', min: 1800 }, { name: 'Master', min: 2100 },
  { name: 'Grandmaster', min: 2400 },
];
export const tierOf = (r) => [...TIERS].reverse().find((t) => r >= t.min).name;
