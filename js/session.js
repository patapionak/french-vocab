// Daily session building and exercise selection (pure, no DOM).

import { cloze, patternPreposition, PREPOSITIONS } from './text.js';
import { DAY } from './srs.js';

export function dayKey(ts = Date.now()) {
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function endOfDay(ts = Date.now()) {
  const d = new Date(ts);
  d.setHours(23, 59, 59, 999);
  return d.getTime();
}

export function rng(seed = Date.now()) {
  // mulberry32: small seeded PRNG so tests are reproducible.
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle(arr, rand = Math.random) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const LEVEL_ORDER = { B1: 0, B2: 1 };

// Order of introduction for unseen words:
// focus theme first, then B1 before B2, then by frequency.
export function newWordOrder(words, focusTheme = '') {
  return [...words].sort((a, b) => {
    if (focusTheme) {
      const fa = a.theme === focusTheme ? 0 : 1;
      const fb = b.theme === focusTheme ? 0 : 1;
      if (fa !== fb) return fa - fb;
    }
    const la = LEVEL_ORDER[a.level] ?? 2;
    const lb = LEVEL_ORDER[b.level] ?? 2;
    if (la !== lb) return la - lb;
    const ra = a.frequency_rank ?? Infinity;
    const rb = b.frequency_rank ?? Infinity;
    if (ra !== rb) return ra - rb;
    return a.id < b.id ? -1 : 1;
  });
}

export function dueCards(cards, now = Date.now()) {
  const eod = endOfDay(now);
  return cards
    .filter((c) => c.state !== 'new' && (
      c.state === 'review' ? c.due <= eod : true
    ))
    .sort((a, b) => {
      // learning cards first, then most overdue reviews
      const la = a.state === 'review' ? 1 : 0;
      const lb = b.state === 'review' ? 1 : 0;
      return la - lb || a.due - b.due;
    });
}

// Build today's queue of word ids.
// opts: { reviewLimit, newLimit, newDoneToday, reviewsDoneToday, focusTheme }
export function buildQueue(words, cardsById, now, opts) {
  const byId = new Map(words.map((w) => [w.id, w]));
  const cards = [...cardsById.values()].filter((c) => byId.has(c.id));
  const due = dueCards(cards, now);
  const focus = opts.focusTheme || '';
  // Focus mode: due words of the focus theme go first.
  if (focus) due.sort((a, b) => (byId.get(a.id).theme === focus ? 0 : 1) - (byId.get(b.id).theme === focus ? 0 : 1));
  const reviewRoom = Math.max(0, opts.reviewLimit - (opts.reviewsDoneToday || 0));
  const reviews = due.slice(0, reviewRoom).map((c) => c.id);
  const newRoom = Math.max(0, opts.newLimit - (opts.newDoneToday || 0));
  const unseen = words.filter((w) => !cardsById.has(w.id) || cardsById.get(w.id).state === 'new');
  const fresh = newWordOrder(unseen, focus).slice(0, newRoom).map((w) => w.id);
  // Interleave: one new word after every few reviews.
  const out = [];
  const step = fresh.length ? Math.max(1, Math.floor(reviews.length / fresh.length)) : 0;
  let r = 0;
  for (const f of fresh) {
    for (let k = 0; k < step && r < reviews.length; k++) out.push(reviews[r++]);
    out.push(f);
  }
  while (r < reviews.length) out.push(reviews[r++]);
  return out;
}

// ---- Exercise choice ----------------------------------------------

export const EXERCISES = ['recognition', 'production', 'gender', 'cloze', 'verb', 'connector', 'nominal'];

export function nominalPartner(word, byId) {
  if (!word.related) return null;
  for (const id of word.related) {
    const o = byId.get(id);
    if (!o) continue;
    if ((word.pos === 'verb' && o.pos === 'noun') || (word.pos === 'noun' && o.pos === 'verb')) return o;
  }
  return null;
}

export function availableExercises(word, byId) {
  const out = ['recognition', 'production'];
  if (word.pos === 'noun' && word.gender) out.push('gender');
  if (word.pos === 'verb') out.push('verb');
  const cz = cloze(word.example_fr, word);
  if (word.pos === 'connector') {
    if (cz) out.push('connector');
  } else if (cz) out.push('cloze');
  if (nominalPartner(word, byId)) out.push('nominal');
  return out;
}

// Weights per stage. "Recognised reliably" = higher stability,
// so production gets more weight as stability grows.
const WEIGHTS = {
  early: { recognition: 4, production: 1, gender: 2, cloze: 2, verb: 1, connector: 3, nominal: 1 },
  mid: { recognition: 2, production: 3, gender: 1, cloze: 2, verb: 2, connector: 3, nominal: 2 },
  late: { recognition: 1, production: 5, gender: 1, cloze: 2, verb: 2, connector: 3, nominal: 3 },
};

export function stageOf(card) {
  if (!card || card.state === 'new') return 'new';
  if (card.stability < 3) return 'early';
  if (card.stability < 10) return 'mid';
  return 'late';
}

export function pickExercise(word, card, byId, rand = Math.random, lastType = '') {
  const stage = stageOf(card);
  // First exposure: always show the full card.
  if (stage === 'new') return 'recognition';
  const avail = availableExercises(word, byId);
  const w = WEIGHTS[stage];
  const pool = avail.map((t) => [t, t === lastType ? w[t] / 2 : w[t]]);
  const total = pool.reduce((s, [, v]) => s + v, 0);
  let x = rand() * total;
  for (const [t, v] of pool) {
    x -= v;
    if (x <= 0) return t;
  }
  return pool[pool.length - 1][0];
}

// ---- Exercise construction ----------------------------------------

const CONNECTOR_POOL = [
  'pourtant', 'donc', 'car', 'en revanche', 'cependant', 'alors que',
  'puisque', 'ainsi', 'par conséquent', 'en effet', 'néanmoins', 'de plus',
];

function distractors(word, words, n, rand, sameLevel = true) {
  const same = words.filter((w) => w.pos === word.pos && w.fr !== word.fr &&
    (!sameLevel || w.level === word.level));
  const pool = same.length >= n ? same : words.filter((w) => w.pos === word.pos && w.fr !== word.fr);
  const seen = new Set([word.fr]);
  const out = [];
  for (const w of shuffle(pool, rand)) {
    if (seen.has(w.fr)) continue;
    seen.add(w.fr);
    out.push(w.fr);
    if (out.length === n) break;
  }
  return out;
}

export function buildExercise(type, word, words, byId, rand = Math.random) {
  const ex = { type, id: word.id };
  if (type === 'gender') {
    ex.options = ['un', 'une'];
    ex.answer = word.gender === 'f' ? 'une' : 'un';
  } else if (type === 'cloze' || type === 'connector') {
    ex.cloze = cloze(word.example_fr, word);
    let others = distractors(word, words, 3, rand);
    if (type === 'connector' && others.length < 3) {
      const extra = shuffle(CONNECTOR_POOL, rand).filter((c) => c !== word.fr && !others.includes(c));
      others = [...others, ...extra].slice(0, 3);
    }
    ex.options = shuffle([word.fr, ...others], rand);
    ex.answer = word.fr;
  } else if (type === 'verb') {
    const kinds = ['aux', 'pp'];
    const prep = patternPreposition(word);
    if (prep) kinds.push('prep', 'prep');
    const kind = kinds[Math.floor(rand() * kinds.length)];
    ex.kind = kind;
    if (kind === 'aux') {
      ex.options = ['avoir', 'être'];
      ex.answer = word.auxiliary;
    } else if (kind === 'pp') {
      ex.answer = word.past_participle;
    } else {
      const others = shuffle(PREPOSITIONS.filter((p) => p !== prep), rand).slice(0, 2);
      ex.options = shuffle([prep, ...others], rand);
      ex.answer = prep;
    }
  } else if (type === 'nominal') {
    const partner = nominalPartner(word, byId);
    ex.given = word;
    ex.target = partner;
    ex.answer = partner.fr;
  }
  return ex;
}

export function daysBetween(a, b) {
  return Math.round((b - a) / DAY);
}
