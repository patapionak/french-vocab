// Progress statistics (pure functions).

import { cardStatus } from './srs.js';
import { dayKey } from './session.js';

const DAY = 86400000;

// log entries: { id, ts, day, rating, type, prev }  (prev = card state before)

export function reviewsPerDay(log, days = 30, now = Date.now()) {
  const counts = new Map();
  for (const e of log) counts.set(e.day, (counts.get(e.day) || 0) + 1);
  const out = [];
  for (let i = days - 1; i >= 0; i--) {
    const k = dayKey(now - i * DAY);
    out.push({ day: k, count: counts.get(k) || 0 });
  }
  return out;
}

export function streak(log, now = Date.now()) {
  const days = new Set(log.map((e) => e.day));
  let n = 0;
  let t = now;
  if (!days.has(dayKey(t))) t -= DAY; // today not done yet: count up to yesterday
  while (days.has(dayKey(t))) {
    n++;
    t -= DAY;
  }
  return n;
}

// Share of reviews of already-learned cards that were not "Again".
export function retention(log, days = 30, now = Date.now()) {
  const since = now - days * DAY;
  const rel = log.filter((e) => e.ts >= since && e.prev === 'review');
  if (!rel.length) return null;
  return rel.filter((e) => e.rating > 1).length / rel.length;
}

export function progressBy(words, cardsById, key) {
  const out = {};
  for (const w of words) {
    const k = w[key];
    if (!out[k]) out[k] = { total: 0, mastered: 0, learning: 0, new: 0 };
    out[k].total++;
    out[k][cardStatus(cardsById.get(w.id))]++;
  }
  return out;
}

export function weakestWords(words, cardsById, n = 15) {
  const byId = new Map(words.map((w) => [w.id, w]));
  return [...cardsById.values()]
    .filter((c) => c.reps > 1 && byId.has(c.id) && cardStatus(c) !== 'mastered')
    .sort((a, b) => b.lapses - a.lapses || b.difficulty - a.difficulty || a.stability - b.stability)
    .slice(0, n)
    .map((c) => ({ word: byId.get(c.id), card: c }));
}

// Estimated date when every word has been introduced.
// pace = new words per day over the last 14 active days window;
// falls back to the daily new-word limit.
export function estimateFinish(words, cardsById, log, newLimit, now = Date.now()) {
  const remaining = words.filter((w) => {
    const c = cardsById.get(w.id);
    return !c || c.state === 'new';
  }).length;
  if (remaining === 0) return { remaining, date: now, pace: 0 };
  const since = now - 14 * DAY;
  const recent = log.filter((e) => e.ts >= since && e.prev === 'new');
  const first = log.length ? Math.min(...log.map((e) => e.ts)) : now;
  const span = Math.max(1, Math.min(14, Math.ceil((now - Math.max(first, since)) / DAY) || 1));
  let pace = recent.length / span;
  if (pace < 0.5) pace = newLimit;
  return { remaining, pace, date: now + Math.ceil(remaining / pace) * DAY };
}
