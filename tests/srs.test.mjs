import test from 'node:test';
import assert from 'node:assert/strict';
import {
  newCard, review, sweep, preview, intervalDays, retrievability,
  cardStatus, formatInterval, DAY, MINUTE, RATING,
} from '../js/srs.js';

const T0 = Date.UTC(2026, 0, 1, 9);

test('retrievability is 0.9 after S days and interval(S)=S at 90%', () => {
  assert.ok(Math.abs(retrievability(10, 10) - 0.9) < 1e-9);
  assert.equal(intervalDays(10), 10);
  assert.equal(intervalDays(0.2), 1); // never below 1 day
});

test('new card: Again/Hard stay in session, Good/Easy graduate', () => {
  const c = newCard('x');
  const again = review(c, RATING.AGAIN, T0);
  assert.equal(again.state, 'learning');
  assert.equal(again.due - T0, 1 * MINUTE);
  const hard = review(c, RATING.HARD, T0);
  assert.equal(hard.state, 'learning');
  assert.ok(hard.due - T0 < DAY);
  const good = review(c, RATING.GOOD, T0);
  assert.equal(good.state, 'review');
  assert.equal(good.due - T0, 4 * DAY); // round(3.7145)
  const easy = review(c, RATING.EASY, T0);
  assert.equal(easy.due - T0, 14 * DAY);
});

test('does not mutate the input card', () => {
  const c = newCard('x');
  const copy = { ...c };
  review(c, RATING.GOOD, T0);
  assert.deepEqual(c, copy);
});

test('intervals grow with successful reviews and order Hard<Good<Easy', () => {
  let c = review(newCard('x'), RATING.GOOD, T0);
  let prevIvl = c.due - T0;
  let t = c.due;
  for (let i = 0; i < 4; i++) {
    const p = preview(c, t);
    assert.ok(p[2] < p[3] && p[3] < p[4], `ordering at step ${i}`);
    c = review(c, RATING.GOOD, t);
    const ivl = c.due - t;
    assert.ok(ivl > prevIvl, `interval grows at step ${i}`);
    prevIvl = ivl;
    t = c.due;
  }
  assert.equal(c.reps, 5);
});

test('lapse: Again on a review card -> relearning, lapses+1, stability drops', () => {
  let c = review(newCard('x'), RATING.GOOD, T0);
  c = review(c, RATING.GOOD, c.due);
  const s = c.stability;
  const l = review(c, RATING.AGAIN, c.due);
  assert.equal(l.state, 'relearning');
  assert.equal(l.lapses, 1);
  assert.ok(l.stability < s);
  const back = review(l, RATING.GOOD, l.due);
  assert.equal(back.state, 'review');
});

test('difficulty stays within 1..10', () => {
  let c = newCard('x');
  let t = T0;
  for (let i = 0; i < 30; i++) {
    c = review(c, RATING.AGAIN, t);
    t += DAY;
  }
  assert.ok(c.difficulty <= 10 && c.difficulty >= 1);
  for (let i = 0; i < 30; i++) {
    c = review(c, RATING.EASY, t);
    t = c.due;
  }
  assert.ok(c.difficulty <= 10 && c.difficulty >= 1);
});

test('sweep: know gives a long interval and counts as mastered', () => {
  const k = sweep(newCard('x'), 'know', T0, { knowDays: 30 });
  assert.equal(k.state, 'review');
  assert.equal(k.due - T0, 30 * DAY);
  assert.equal(cardStatus(k), 'mastered');
  const u = sweep(newCard('x'), 'unsure', T0);
  assert.equal(u.due - T0, DAY);
  assert.equal(cardStatus(u), 'learning');
  const f = sweep(newCard('x'), 'forgot', T0);
  assert.equal(f.state, 'learning');
  assert.ok(f.due <= T0);
});

test('cardStatus and formatInterval', () => {
  assert.equal(cardStatus(undefined), 'new');
  assert.equal(cardStatus(newCard('x')), 'new');
  assert.equal(formatInterval(5 * MINUTE), '5m');
  assert.equal(formatInterval(3 * DAY), '3d');
  assert.equal(formatInterval(90 * DAY), '3mo');
});
