import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  stripAccents, checkAnswer, cloze, patternPreposition, levenshtein,
} from '../js/text.js';

const data = JSON.parse(readFileSync(new URL('../data/themes/logement.json', import.meta.url)));
const W = Object.fromEntries(data.words.map((w) => [w.fr, w]));

test('stripAccents', () => {
  assert.equal(stripAccents('école'), 'ecole');
  assert.equal(stripAccents('cœur'), 'coeur');
  assert.equal(stripAccents('ça'), 'ca');
});

test('levenshtein', () => {
  assert.equal(levenshtein('maison', 'maisson'), 1);
  assert.equal(levenshtein('abc', 'abc'), 0);
});

test('typed answers: exact, article, accents, typo, wrong', () => {
  const etage = W['étage'];
  assert.equal(checkAnswer('étage', etage).result, 'correct');
  assert.equal(checkAnswer("l'étage", etage).result, 'correct');
  assert.equal(checkAnswer('L’étage ', etage).result, 'correct');
  const r = checkAnswer('etage', etage);
  assert.equal(r.result, 'accent');
  assert.equal(r.expected, 'étage');
  assert.equal(checkAnswer('appartemant', W['appartement']).result, 'typo');
  assert.equal(checkAnswer('maison', etage).result, 'wrong');
  assert.equal(checkAnswer('', etage).result, 'wrong');
});

test('feminine forms are accepted', () => {
  assert.equal(checkAnswer('voisine', W['voisin']).result, 'correct');
  assert.equal(checkAnswer('lumineuse', W['lumineux']).result, 'correct');
});

test('cloze finds inflected forms', () => {
  const c1 = cloze(W['immeuble'].example_fr, W['immeuble']);
  assert.equal(c1.answer, 'immeuble');
  assert.equal(c1.before, "L'");
  const c2 = cloze(W['habiter'].example_fr, W['habiter']);
  assert.equal(c2.answer, 'habitons');
  const c3 = cloze(W['s\'installer'].example_fr, W['s\'installer']);
  assert.equal(c3.answer, 'installée');
  const c4 = cloze(W['rideau'].example_fr, W['rideau']);
  assert.equal(c4.answer, 'rideaux');
  const c5 = cloze(W['pourtant'].example_fr, W['pourtant']);
  assert.equal(c5.answer, 'pourtant');
});

test('every logement entry either clozes or returns null cleanly', () => {
  let ok = 0;
  for (const w of data.words) {
    const c = cloze(w.example_fr, w);
    if (c) {
      ok++;
      assert.equal(c.before + c.answer + c.after, w.example_fr);
    }
  }
  assert.ok(ok >= 85, `only ${ok} clozes`);
});

test('pattern preposition extraction', () => {
  assert.equal(patternPreposition(W['emménager']), 'dans');
  assert.equal(patternPreposition(W['habiter']), null); // optional (à)
  assert.equal(patternPreposition(W['partager']), null); // qqch avec…
  assert.equal(patternPreposition({ fr: "s'intéresser", pattern: "s'intéresser à" }), 'à');
});
