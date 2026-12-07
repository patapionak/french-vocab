// Validate every word file in data/themes/.
// Usage:  node scripts/validate.mjs [file.json ...]
// Exit code 1 if any error is found.

import { readFileSync, readdirSync } from 'node:fs';
import { join, basename, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as S from './schema.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const THEMES_DIR = join(ROOT, 'data', 'themes');

const isStr = (v) => typeof v === 'string' && v.trim() !== '';

function checkTranslations(w, key, err) {
  const arr = w[key];
  if (!Array.isArray(arr) || arr.length < 1 || arr.length > 3) {
    err(`${key} must be an array of 1–3 translations`);
    return;
  }
  for (const t of arr) {
    if (!isStr(t)) err(`${key} contains an empty translation`);
  }
  const hasCyr = arr.some((t) => S.CYRILLIC_RE.test(t));
  if (key === 'ru' && !arr.every((t) => S.CYRILLIC_RE.test(t))) {
    err('ru translation without Cyrillic text');
  }
  if (key === 'en' && hasCyr) err('en translation contains Cyrillic');
}

function checkNoun(w, err, warn) {
  if (!S.ARTICLES.includes(w.article)) err(`article must be one of ${S.ARTICLES.join(' / ')}`);
  if (!S.GENDERS.includes(w.gender)) err('gender must be m or f');
  const vowel = S.VOWEL_START_RE.test(w.fr);
  if (w.article === 'le' && w.gender !== 'm') err("article 'le' but gender is not m");
  if (w.article === 'la' && w.gender !== 'f') err("article 'la' but gender is not f");
  if (w.article === "l'" && !vowel) err("article l' but word starts with a consonant");
  if ((w.article === 'le' || w.article === 'la') && vowel && !/^h/i.test(w.fr)) {
    err(`article '${w.article}' before a vowel (should be l')`);
  }
  if (w.article === 'les' && !isStr(w.plural)) warn("article 'les' without a plural note");
  if (w.feminine !== undefined && !isStr(w.feminine)) err('feminine must be a string');
}

function checkVerb(w, err) {
  if (!S.AUXILIARIES.includes(w.auxiliary)) err('auxiliary must be avoir or être');
  if (!isStr(w.past_participle)) err('past_participle missing');
  if (/^(se |s')/i.test(w.fr) && w.auxiliary !== 'être') err('reflexive verb must use être');
  if (w.irregular !== undefined) {
    if (typeof w.irregular !== 'object' || w.irregular === null) err('irregular must be an object');
    else {
      for (const k of Object.keys(w.irregular)) {
        if (!S.IRREGULAR_KEYS.includes(k)) err(`irregular has unknown key '${k}'`);
        else if (!isStr(w.irregular[k])) err(`irregular.${k} is empty`);
      }
    }
  }
}

export function validateEntry(w, file, err, warn) {
  for (const k of ['id', 'fr', 'example_fr', 'example_en', 'example_ru']) {
    if (!isStr(w[k])) err(`missing ${k}`);
  }
  if (isStr(w.id) && !S.ID_RE.test(w.id)) err(`bad id format '${w.id}'`);
  if (!S.POS.includes(w.pos)) err(`bad pos '${w.pos}'`);
  const level = w.level ?? file.level;
  if (!S.LEVELS.includes(level)) err(`bad or missing level '${level}'`);
  if (w.level === undefined) warn('level not set on entry (inherited from file)');
  if (w.theme !== file.theme) err(`theme '${w.theme}' ≠ file theme '${file.theme}'`);
  if (isStr(w.fr) && w.pos === 'noun' && S.LEADING_ARTICLE_RE.test(w.fr)) err('fr must be a lemma without article');
  if (isStr(w.fr) && /^l'/i.test(w.fr) && w.pos === 'noun') err("fr must not start with l'");
  checkTranslations(w, 'en', err);
  checkTranslations(w, 'ru', err);
  if (isStr(w.example_ru) && !S.CYRILLIC_RE.test(w.example_ru)) err('example_ru is not Russian');
  if (isStr(w.example_en) && S.CYRILLIC_RE.test(w.example_en)) err('example_en contains Cyrillic');
  if (w.note !== undefined && !isStr(w.note)) err('note must be a non-empty string');
  if (w.register !== undefined && !S.REGISTERS.includes(w.register)) err('bad register');
  if (w.related !== undefined) {
    if (!Array.isArray(w.related)) err('related must be an array of ids');
    else if (w.related.includes(w.id)) err('related points to itself');
  }
  const fr = w.frequency_rank;
  if (fr === undefined) warn('frequency_rank missing (run: npm run freq)');
  else if (fr !== null && !(Number.isInteger(fr) && fr > 0)) err('frequency_rank must be a positive integer or null');
  if (w.pos === 'noun') checkNoun(w, err, warn);
  if (w.pos === 'verb') checkVerb(w, err);
  if (w.pos === 'adj' && w.feminine !== undefined && !isStr(w.feminine)) err('feminine must be a string');
  if (w.pos === 'connector' && w.category !== undefined && !S.CONNECTOR_CATEGORIES.includes(w.category)) {
    err(`bad connector category '${w.category}'`);
  }
  const allowed = new Set([...S.COMMON_KEYS, ...(S.POS_KEYS[w.pos] || [])]);
  for (const k of Object.keys(w)) {
    if (!allowed.has(k)) err(`unexpected field '${k}' for pos ${w.pos}`);
  }
}

// files: [{ name, data }]. Returns { errors, warnings, stats }.
export function validateFiles(files) {
  const errors = [];
  const warnings = [];
  const ids = new Map();
  const lemmas = new Map();
  const stats = {};
  for (const { name, data } of files) {
    const fileErr = (m) => errors.push(`${name}: ${m}`);
    for (const k of Object.keys(data)) {
      if (!S.FILE_KEYS.includes(k)) fileErr(`unexpected top-level field '${k}'`);
    }
    for (const k of ['theme', 'theme_en', 'theme_ru']) {
      if (!isStr(data[k])) fileErr(`missing ${k}`);
    }
    if (`${data.theme}.json` !== name) fileErr(`file name should be ${data.theme}.json`);
    if (!Array.isArray(data.words)) { fileErr('words must be an array'); continue; }
    const st = { total: 0, pos: {}, level: {} };
    stats[name] = st;
    for (const w of data.words) {
      const tag = `${name} ${w.id || '?'} (${w.fr || '?'})`;
      const err = (m) => errors.push(`${tag}: ${m}`);
      const warn = (m) => warnings.push(`${tag}: ${m}`);
      validateEntry(w, data, err, warn);
      st.total++;
      st.pos[w.pos] = (st.pos[w.pos] || 0) + 1;
      const lv = w.level ?? data.level;
      st.level[lv] = (st.level[lv] || 0) + 1;
      if (ids.has(w.id)) err(`duplicate id (also in ${ids.get(w.id)})`);
      else ids.set(w.id, name);
      const lk = `${String(w.fr).toLowerCase()}|${w.pos}`;
      if (lemmas.has(lk)) err(`duplicate lemma (also ${lemmas.get(lk)})`);
      else lemmas.set(lk, `${name} ${w.id}`);
    }
  }
  // Cross-file: related ids must exist.
  for (const { name, data } of files) {
    for (const w of data.words || []) {
      for (const r of w.related || []) {
        if (!ids.has(r)) errors.push(`${name} ${w.id}: related id '${r}' not found`);
      }
    }
  }
  return { errors, warnings, stats };
}

export function loadThemeFiles(dir = THEMES_DIR) {
  return readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => ({ name: f, data: JSON.parse(readFileSync(join(dir, f), 'utf8')) }));
}

function printStats(stats) {
  for (const [name, st] of Object.entries(stats)) {
    const pos = Object.entries(st.pos).map(([k, v]) => `${k} ${v}`).join(', ');
    const lv = Object.entries(st.level).map(([k, v]) => `${k} ${v}`).join(', ');
    console.log(`  ${name}: ${st.total} entries | ${lv} | ${pos}`);
  }
}

function main() {
  const args = process.argv.slice(2);
  // Always validate all files together (ids/lemmas are global);
  // the arguments only limit which files are reported.
  const files = loadThemeFiles();
  const only = args.map((a) => basename(a));
  const { errors, warnings, stats } = validateFiles(files);
  const keep = (m) => only.length === 0 || only.some((o) => m.startsWith(o));
  const E = errors.filter(keep);
  const W = warnings.filter(keep);
  for (const w of W) console.log(`warn  ${w}`);
  for (const e of E) console.log(`ERROR ${e}`);
  console.log('\nFiles:');
  printStats(stats);
  const total = Object.values(stats).reduce((a, s) => a + s.total, 0);
  console.log(`\n${total} entries, ${E.length} errors, ${W.length} warnings`);
  process.exit(E.length ? 1 : 0);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
