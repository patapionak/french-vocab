import test from 'node:test';
import assert from 'node:assert/strict';
import { validateFiles, loadThemeFiles } from '../scripts/validate.mjs';

test('all theme files pass validation', () => {
  const { errors } = validateFiles(loadThemeFiles());
  assert.deepEqual(errors, []);
});

const base = {
  id: 'tst-001', fr: 'maison', pos: 'noun', level: 'B1',
  article: 'la', gender: 'f', en: ['house'], ru: ['дом'],
  example_fr: 'Une maison.', example_en: 'A house.', example_ru: 'Дом.',
  theme: 'tst', frequency_rank: 1,
};
const file = (words) => [{ name: 'tst.json', data: { theme: 'tst', theme_en: 'T', theme_ru: 'Т', words } }];

test('validator catches common mistakes', () => {
  const bad = [
    { ...base, id: 'tst-002', fr: 'ami', article: 'le', gender: 'm' }, // le before vowel
    { ...base, id: 'tst-003', fr: 'chat', article: 'la', gender: 'm' }, // la + m
    { ...base, id: 'tst-004', fr: 'jardin', ru: ['garden'] }, // ru not Cyrillic
    { ...base, id: 'tst-005', fr: 'maison' }, // duplicate lemma
    { ...base, id: 'tst-001', fr: 'porte' }, // duplicate id
    { ...base, id: 'tst-006', fr: 'aller', pos: 'verb', article: undefined, gender: undefined },
    { ...base, id: 'tst-007', fr: 'arbre', article: "l'", gender: 'm', related: ['nope-001'] },
    { ...base, id: 'tst-009', fr: 'la maison' }, // article in lemma
    { ...base, id: 'tst-008', fr: 'se lever', pos: 'verb', auxiliary: 'avoir', past_participle: 'levé', article: undefined, gender: undefined },
  ].map((w) => JSON.parse(JSON.stringify(w)));
  const { errors } = validateFiles(file([base, ...bad]));
  const has = (s) => assert.ok(errors.some((e) => e.includes(s)), `expected: ${s}\n${errors.join('\n')}`);
  has("article 'le' before a vowel");
  has("article 'la' but gender is not f");
  has('ru translation without Cyrillic');
  has('duplicate lemma');
  has('duplicate id');
  has('auxiliary must be avoir or être');
  has("related id 'nope-001' not found");
  has('reflexive verb must use être');
  has('fr must be a lemma without article');
  const ok = { ...base, id: 'tst-010', fr: 'une fois que', pos: 'connector', article: undefined, gender: undefined };
  const r2 = validateFiles(file([JSON.parse(JSON.stringify(ok))]));
  assert.deepEqual(r2.errors, []);
});
