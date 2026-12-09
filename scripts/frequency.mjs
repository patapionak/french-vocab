// Fill frequency_rank in every data/themes/*.json from Lexique 3.83.
// Usage:  node scripts/frequency.mjs
//
// Rank = position of the lemma in Lexique sorted by lemma frequency
// (mean of freqlemfilms2 and freqlemlivres, per million words).
// 1 = most frequent. Multi-word entries get null, as do words
// that Lexique does not contain.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const CACHE = join(HERE, '.cache');
const TSV = join(CACHE, 'Lexique383.tsv');
const URL_TSV = 'https://www.lexique.org/databases/Lexique383/Lexique383.tsv';

const POS_TO_CGRAM = {
  noun: ['NOM'],
  verb: ['VER', 'AUX'],
  adj: ['ADJ'],
  adv: ['ADV'],
  connector: ['CON', 'ADV', 'PRE'],
};

async function download() {
  if (existsSync(TSV)) return;
  mkdirSync(CACHE, { recursive: true });
  console.log('Downloading Lexique 3.83 (~25 MB)…');
  const res = await fetch(URL_TSV);
  if (!res.ok) throw new Error(`Download failed: HTTP ${res.status}`);
  writeFileSync(TSV, Buffer.from(await res.arrayBuffer()));
}

// Returns { lemmas: Map(lemme -> Map(cgram -> freq)),
//           formToLemma: Map(ortho -> lemme), sorted: number[] desc }
export function parseLexique(text) {
  const lines = text.split('\n');
  const head = lines[0].split('\t');
  const col = (n) => head.indexOf(n);
  const iOrtho = col('ortho');
  const iLem = col('lemme');
  const iCg = col('cgram');
  const iFilms = col('freqlemfilms2');
  const iBooks = col('freqlemlivres');
  const iFormF = col('freqfilms2');
  const iFormB = col('freqlivres');
  const lemmas = new Map();
  const formToLemma = new Map();
  const formFreq = new Map();
  for (let n = 1; n < lines.length; n++) {
    const c = lines[n].split('\t');
    if (c.length < 10) continue;
    const lem = c[iLem];
    const cg = c[iCg].split(':')[0];
    const f = (parseFloat(c[iFilms]) + parseFloat(c[iBooks])) / 2;
    if (!lemmas.has(lem)) lemmas.set(lem, new Map());
    const m = lemmas.get(lem);
    m.set(cg, Math.max(m.get(cg) || 0, f));
    const ff = parseFloat(c[iFormF]) + parseFloat(c[iFormB]);
    if (!formFreq.has(c[iOrtho]) || formFreq.get(c[iOrtho]) < ff) {
      formFreq.set(c[iOrtho], ff);
      formToLemma.set(c[iOrtho], lem);
    }
  }
  const sorted = [...lemmas.values()]
    .map((m) => Math.max(...m.values()))
    .sort((a, b) => b - a);
  return { lemmas, formToLemma, sorted };
}

// Rank = 1 + number of lemmas strictly more frequent.
function rankOf(freq, sorted) {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] > freq) lo = mid + 1;
    else hi = mid;
  }
  return lo + 1;
}

export function lemmaKey(entry) {
  let fr = entry.fr.trim().toLowerCase().replace(/’/g, "'");
  if (entry.pos === 'verb') fr = fr.replace(/^(se |s')/, '');
  if (entry.pos === 'expression') return null;
  if (/\s/.test(fr)) return null; // multi-word
  return fr;
}

export function computeRank(entry, lex) {
  const key = lemmaKey(entry)?.replace(/œ/g, 'oe').replace(/æ/g, 'ae');
  if (!key) return null;
  let m = lex.lemmas.get(key);
  if (!m && lex.formToLemma.has(key)) m = lex.lemmas.get(lex.formToLemma.get(key));
  if (!m) return null;
  const want = POS_TO_CGRAM[entry.pos] || [];
  const hits = want.map((cg) => m.get(cg)).filter((v) => v !== undefined);
  const freq = hits.length ? Math.max(...hits) : Math.max(...m.values());
  return rankOf(freq, lex.sorted);
}

async function main() {
  await download();
  const { loadThemeFiles, THEMES_DIR } = await import('./validate.mjs');
  const lex = parseLexique(readFileSync(TSV, 'utf8'));
  console.log(`Lexique: ${lex.lemmas.size} lemmas`);
  for (const { name, data } of loadThemeFiles()) {
    let ranked = 0;
    const missing = [];
    data.words = data.words.map((w) => {
      const rank = computeRank(w, lex);
      if (rank) ranked++;
      else if (lemmaKey(w)) missing.push(w.fr);
      return { ...w, frequency_rank: rank };
    });
    writeFileSync(join(THEMES_DIR, name), JSON.stringify(data, null, 2) + '\n');
    console.log(`${name}: ${ranked}/${data.words.length} ranked`);
    if (missing.length) console.log(`  not in Lexique: ${missing.join(', ')}`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e.message); process.exit(1); });
}
