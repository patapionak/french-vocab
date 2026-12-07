// Append a batch of entries to a theme file.
// Usage:  node scripts/add-batch.mjs batch.json
//
// batch.json:
// { "theme": "vie-quotidienne", "theme_en": "...", "theme_ru": "...",
//   "level": "B1", "prefix": "vq", "words": [ {entry without id}, ... ] }
//
// Gives each entry the next free id (<prefix>-NNN), the theme and
// the level (unless set), puts fields in the standard order, and
// writes data/themes/<theme>.json (created if missing).
// Then run:  npm run freq  and  npm run validate

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const ORDER = [
  'id', 'fr', 'article', 'pos', 'level', 'category', 'gender', 'plural',
  'feminine', 'auxiliary', 'past_participle', 'irregular', 'pattern',
  'en', 'ru', 'example_fr', 'example_en', 'example_ru',
  'note', 'register', 'related', 'theme', 'frequency_rank',
];

function ordered(w) {
  const o = {};
  for (const k of ORDER) if (w[k] !== undefined) o[k] = w[k];
  for (const k of Object.keys(w)) if (!(k in o)) o[k] = w[k];
  return o;
}

const batch = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const file = join(ROOT, 'data', 'themes', `${batch.theme}.json`);
const data = existsSync(file)
  ? JSON.parse(readFileSync(file, 'utf8'))
  : {
    theme: batch.theme,
    theme_en: batch.theme_en,
    theme_ru: batch.theme_ru,
    ...(batch.level ? { level: batch.level } : {}),
    version: 1,
    words: [],
  };

let n = data.words
  .map((w) => parseInt(w.id.split('-')[1], 10))
  .reduce((a, b) => Math.max(a, b), 0);

for (const w of batch.words) {
  n++;
  data.words.push(ordered({
    id: `${batch.prefix}-${String(n).padStart(3, '0')}`,
    level: batch.level,
    ...w,
    theme: batch.theme,
  }));
}

writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
console.log(`${batch.theme}.json: +${batch.words.length} → ${data.words.length} entries`);
