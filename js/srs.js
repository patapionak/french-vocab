// FSRS-4.5 spaced-repetition engine (pure functions, no DOM).
// Reference: https://github.com/open-spaced-repetition/fsrs4anki/wiki
//
// A card: { id, state, due, stability, difficulty, reps, lapses, last }
//   state: 'new' | 'learning' | 'review' | 'relearning'
//   due / last: timestamps in ms; stability in days; difficulty 1..10.

export const RATING = { AGAIN: 1, HARD: 2, GOOD: 3, EASY: 4 };
export const RATING_NAMES = ['', 'Again', 'Hard', 'Good', 'Easy'];

export const DEFAULT_W = [
  0.4872, 1.4003, 3.7145, 13.8206, 5.1618, 1.2298, 0.8975, 0.031,
  1.6474, 0.1367, 1.0461, 2.1072, 0.0793, 0.3246, 1.587, 0.2272, 2.8755,
];

export const DAY = 86400000;
export const MINUTE = 60000;
export const MASTERED_STABILITY = 21; // days
const DECAY = -0.5;
const FACTOR = 19 / 81;

// Same-session steps for new / lapsed cards.
const AGAIN_STEP = 1 * MINUTE;
const HARD_STEP = 6 * MINUTE;

export function retrievability(elapsedDays, stability) {
  return Math.pow(1 + (FACTOR * elapsedDays) / stability, DECAY);
}

export function intervalDays(stability, retention = 0.9, maxDays = 36500) {
  const raw = (stability / FACTOR) * (Math.pow(retention, 1 / DECAY) - 1);
  return Math.min(maxDays, Math.max(1, Math.round(raw)));
}

const clampD = (d) => Math.min(10, Math.max(1, d));
const initD = (w, g) => clampD(w[4] - (g - 3) * w[5]);
const initS = (w, g) => Math.max(0.1, w[g - 1]);

function nextD(w, d, g) {
  const d1 = d - w[6] * (g - 3);
  return clampD(w[7] * initD(w, 3) + (1 - w[7]) * d1);
}

function recallS(w, d, s, r, g) {
  const hard = g === 2 ? w[15] : 1;
  const easy = g === 4 ? w[16] : 1;
  const inc = Math.exp(w[8]) * (11 - d) * Math.pow(s, -w[9]) *
    (Math.exp(w[10] * (1 - r)) - 1) * hard * easy;
  return s * (1 + inc);
}

function forgetS(w, d, s, r) {
  const f = w[11] * Math.pow(d, -w[12]) *
    (Math.pow(s + 1, w[13]) - 1) * Math.exp(w[14] * (1 - r));
  return Math.min(s, f);
}

export function newCard(id) {
  return {
    id, state: 'new', due: 0, stability: 0, difficulty: 0,
    reps: 0, lapses: 0, last: 0,
  };
}

// Apply a rating. Returns a NEW card object (input is not mutated).
export function review(card, rating, now = Date.now(), opts = {}) {
  const w = opts.w || DEFAULT_W;
  const ret = opts.retention || 0.9;
  const c = { ...newCard(card.id), ...card };
  const prev = c.state || 'new';
  const elapsed = c.last ? Math.max(0, (now - c.last) / DAY) : 0;

  if (prev === 'new') {
    c.difficulty = initD(w, rating);
    c.stability = initS(w, rating);
  } else if (prev === 'review' || elapsed >= 1) {
    // Proper spaced review (also for learning cards left overnight).
    const r = retrievability(elapsed, c.stability);
    c.stability = rating === 1
      ? forgetS(w, c.difficulty, c.stability, r)
      : recallS(w, c.difficulty, c.stability, r, rating);
    c.difficulty = nextD(w, c.difficulty, rating);
  } else {
    // Same-day step (learning / relearning): small adjustments only.
    c.difficulty = nextD(w, c.difficulty, rating);
    if (rating === 1) c.stability = Math.min(c.stability, w[0]);
    if (rating === 4) c.stability = Math.max(c.stability, w[2]);
  }

  c.reps += 1;
  c.last = now;

  if (rating === 1) {
    if (prev === 'review') c.lapses += 1;
    c.state = prev === 'review' || prev === 'relearning' ? 'relearning' : 'learning';
    c.due = now + AGAIN_STEP;
  } else if (rating === 2 && prev !== 'review') {
    c.state = prev === 'relearning' ? 'relearning' : 'learning';
    c.due = now + HARD_STEP;
  } else {
    let days = intervalDays(c.stability, ret);
    if (rating === 4 && prev !== 'review') days = Math.max(days, 4);
    c.state = 'review';
    c.due = now + days * DAY;
  }
  return c;
}

// Quick-sweep triage. verdict: 'know' | 'unsure' | 'forgot'.
export function sweep(card, verdict, now = Date.now(), opts = {}) {
  const w = opts.w || DEFAULT_W;
  const knowDays = opts.knowDays || 30;
  const c = { ...newCard(card.id), ...card, reps: 1, last: now, swept: true };
  if (verdict === 'know') {
    c.state = 'review';
    c.stability = knowDays;
    c.difficulty = initD(w, 4);
    c.due = now + knowDays * DAY;
  } else if (verdict === 'unsure') {
    c.state = 'review';
    c.stability = initS(w, 2);
    c.difficulty = initD(w, 2);
    c.due = now + DAY;
  } else {
    c.state = 'learning';
    c.stability = initS(w, 1);
    c.difficulty = initD(w, 1);
    c.due = now; // due in today's session
  }
  return c;
}

// For button labels: what would each rating do?
export function preview(card, now = Date.now(), opts = {}) {
  const out = {};
  for (const g of [1, 2, 3, 4]) out[g] = review(card, g, now, opts).due - now;
  return out;
}

export function formatInterval(ms) {
  if (ms < 60 * MINUTE) return `${Math.max(1, Math.round(ms / MINUTE))}m`;
  if (ms < DAY) return `${Math.round(ms / (60 * MINUTE))}h`;
  const d = ms / DAY;
  if (d < 30) return `${Math.round(d)}d`;
  if (d < 365) return `${Math.round(d / 30)}mo`;
  return `${(d / 365).toFixed(1)}y`;
}

export function cardStatus(card) {
  if (!card || card.state === 'new') return 'new';
  return card.stability >= MASTERED_STABILITY && card.state === 'review'
    ? 'mastered' : 'learning';
}
