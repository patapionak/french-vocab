import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  buildQueue, newWordOrder, pickExercise, buildExercise,
  availableExercises, rng, dayKey,
} from '../js/session.js';
import { newCard, review, sweep, DAY } from '../js/srs.js';
import { streak, retention, estimateFinish, progressBy } from '../js/stats.js';

const data = JSON.parse(readFileSync(new URL('../data/themes/logement.json', import.meta.url)));
const words = data.words;
const byId = new Map(words.map((w) => [w.id, w]));
const T0 = new Date(2026, 0, 10, 9).getTime();
const opts = { reviewLimit: 20, newLimit: 8 };

const fake = [
  { id: 'a', level: 'B2', frequency_rank: 5, theme: 't1' },
  { id: 'b', level: 'B1', frequency_rank: 900, theme: 't2' },
  { id: 'c', level: 'B1', frequency_rank: 10, theme: 't1' },
  { id: 'd', level: 'B1', frequency_rank: null, theme: 't2' },
];

test('new words: B1 first, then by frequency, nulls last', () => {
  assert.deepEqual(newWordOrder(fake).map((w) => w.id), ['c', 'b', 'd', 'a']);
});

test('focus theme comes first', () => {
  assert.deepEqual(newWordOrder(fake, 't2').map((w) => w.id), ['b', 'd', 'c', 'a']);
});

test('empty progress: queue has newLimit new words', () => {
  const q = buildQueue(words, new Map(), T0, opts);
  assert.equal(q.length, 8);
  assert.equal(q[0], 'log-072'); // se trouver: most frequent
});

test('due reviews are capped and new words interleaved', () => {
  const cards = new Map();
  for (const w of words.slice(0, 30)) {
    cards.set(w.id, { ...review(newCard(w.id), 3, T0 - 10 * DAY) });
  }
  const q = buildQueue(words, cards, T0, opts);
  assert.equal(q.length, 28);
  const newOnes = q.filter((id) => !cards.has(id));
  assert.equal(newOnes.length, 8);
  assert.ok(cards.has(q[0]), 'starts with a review');
});

test('limits respect what was already done today', () => {
  const q = buildQueue(words, new Map(), T0, { ...opts, newDoneToday: 6 });
  assert.equal(q.length, 2);
});

test('not-yet-due cards are not in the queue', () => {
  const cards = new Map([['log-001', sweep(newCard('log-001'), 'know', T0)]]);
  const q = buildQueue(words, cards, T0, { reviewLimit: 20, newLimit: 0 });
  assert.equal(q.length, 0);
});

test('new card always starts with recognition', () => {
  assert.equal(pickExercise(byId.get('log-001'), undefined, byId, rng(1)), 'recognition');
});

test('production weight grows with stability', () => {
  const w = byId.get('log-003');
  const count = (stab) => {
    const r = rng(42);
    let n = 0;
    const card = { id: w.id, state: 'review', stability: stab, reps: 3 };
    for (let i = 0; i < 2000; i++) if (pickExercise(w, card, byId, r) === 'production') n++;
    return n;
  };
  assert.ok(count(30) > count(1) * 2);
});

test('exercise availability per part of speech', () => {
  assert.ok(availableExercises(byId.get('log-003'), byId).includes('gender'));
  assert.ok(availableExercises(byId.get('log-055'), byId).includes('verb'));
  assert.ok(availableExercises(byId.get('log-055'), byId).includes('nominal'));
  assert.ok(availableExercises(byId.get('log-096'), byId).includes('connector'));
  assert.ok(!availableExercises(byId.get('log-096'), byId).includes('gender'));
});

test('built exercises contain the right answer among options', () => {
  const r = rng(7);
  for (const w of words) {
    for (const t of availableExercises(w, byId)) {
      const ex = buildExercise(t, w, words, byId, r);
      if (ex.options) {
        assert.ok(ex.options.includes(ex.answer), `${w.id} ${t}`);
        assert.equal(new Set(ex.options).size, ex.options.length, `${w.id} ${t} dupes`);
      }
      if (t === 'gender') assert.equal(ex.answer, w.gender === 'f' ? 'une' : 'un');
      if (t === 'nominal') assert.ok(ex.answer);
    }
  }
});

test('stats: streak, retention, estimate, progress', () => {
  const log = [];
  for (let i = 0; i < 3; i++) {
    const ts = T0 - i * DAY;
    log.push({ id: 'x', ts, day: dayKey(ts), rating: i === 0 ? 1 : 3, prev: 'review' });
  }
  assert.equal(streak(log, T0), 3);
  assert.equal(streak(log, T0 + DAY), 3); // today not done yet
  assert.equal(streak(log, T0 + 2 * DAY), 0);
  assert.ok(Math.abs(retention(log, 30, T0) - 2 / 3) < 1e-9);
  const est = estimateFinish(words, new Map(), [], 8, T0);
  assert.equal(est.remaining, 100);
  assert.equal(Math.round((est.date - T0) / DAY), 13);
  const p = progressBy(words, new Map(), 'level');
  assert.equal(p.B1.total, 100);
  assert.equal(p.B1.new, 100);
});
