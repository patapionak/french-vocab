// Text helpers: accent-tolerant answer checking and cloze extraction.

export function stripAccents(s) {
  return s
    .replace(/œ/g, 'oe').replace(/Œ/g, 'OE')
    .replace(/æ/g, 'ae').replace(/Æ/g, 'AE')
    .normalize('NFD').replace(/[̀-ͯ]/g, '');
}

export function normalize(s) {
  return String(s)
    .toLowerCase()
    .replace(/[’`´]/g, "'")
    .replace(/\s+/g, ' ')
    .replace(/[.!?;:,]+$/g, '')
    .trim();
}

const ARTICLE_RE = /^(le |la |les |l'|un |une |des )/;

export function levenshtein(a, b) {
  if (a === b) return 0;
  const m = a.length;
  const n = b.length;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
    }
    prev = cur;
  }
  return prev[n];
}

// All forms we accept for a word (lemma, with article, feminine).
export function acceptedForms(entry) {
  const forms = new Set([normalize(entry.fr)]);
  if (entry.article) forms.add(normalize(articled(entry)));
  if (entry.feminine) {
    const fem = normalize(entry.feminine);
    forms.add(fem);
    forms.add(fem.replace(ARTICLE_RE, ''));
  }
  return [...forms];
}

export function articled(entry) {
  if (!entry.article) return entry.fr;
  return entry.article === "l'" ? `l'${entry.fr}` : `${entry.article} ${entry.fr}`;
}

// Compare a typed answer with a list of correct forms.
// result: 'correct' | 'accent' (only accents differ) |
//         'typo' (one letter off) | 'wrong'
export function checkTyped(input, forms) {
  const a = normalize(input);
  if (!a) return { result: 'wrong', expected: forms[0] };
  const bare = a.replace(ARTICLE_RE, '');
  for (const f of forms) {
    if (a === f || bare === f) return { result: 'correct', expected: f };
  }
  for (const f of forms) {
    const sf = stripAccents(f);
    if (stripAccents(a) === sf || stripAccents(bare) === sf) {
      return { result: 'accent', expected: f };
    }
  }
  for (const f of forms) {
    const sf = stripAccents(f);
    if (sf.length >= 5 && levenshtein(stripAccents(bare), sf) <= 1) {
      return { result: 'typo', expected: f };
    }
  }
  return { result: 'wrong', expected: forms[0] };
}

export function checkAnswer(input, entry) {
  return checkTyped(input, acceptedForms(entry));
}

// ---- Cloze ---------------------------------------------------------

const ELISION_RE = /^(l|d|j|qu|s|n|c|m|t|jusqu|lorsqu|puisqu)['’]/i;
const WORD_RE = /[\p{L}\p{M}'’-]+/gu;

function tokens(sentence) {
  const out = [];
  for (const m of sentence.matchAll(WORD_RE)) {
    let start = m.index;
    let text = m[0];
    const el = text.match(ELISION_RE);
    if (el && el[0].length < text.length) {
      start += el[0].length;
      text = text.slice(el[0].length);
    }
    out.push({ start, end: start + text.length, text, low: text.toLowerCase() });
  }
  return out;
}

function lastWord(s) {
  const parts = s.trim().split(/\s+/);
  return parts[parts.length - 1].replace(/[()]/g, '').toLowerCase();
}

function candidateForms(entry) {
  const core = entry.fr.toLowerCase().replace(/^(se |s')/, '');
  const forms = new Set([core]);
  if (entry.pos === 'noun' || entry.pos === 'adj') {
    forms.add(core + 's');
    forms.add(core + 'x');
    if (entry.plural && !/only|invariable|meaning/.test(entry.plural)) {
      forms.add(entry.plural.toLowerCase());
    }
    if (entry.feminine) {
      const f = entry.feminine.toLowerCase().replace(ARTICLE_RE, '');
      forms.add(f);
      forms.add(f + 's');
    }
  }
  if (entry.pos === 'verb') {
    if (entry.past_participle) {
      const pp = entry.past_participle.toLowerCase();
      for (const e of ['', 'e', 's', 'es']) forms.add(pp + e);
    }
    const pres = entry.irregular?.present;
    if (pres) for (const p of pres.split(',')) forms.add(lastWord(p));
  }
  return forms;
}

function verbStem(core) {
  const m = core.match(/^(.*?)(er|ir|re|oir)$/);
  return m && m[1].length >= 3 ? m[1] : null;
}

// Returns { before, answer, after } or null if the word can't be found.
export function cloze(sentence, entry) {
  if (!sentence || !entry?.fr) return null;
  const core = entry.fr.toLowerCase().replace(/^(se |s')/, '');
  // Multi-word: exact phrase only.
  if (/\s/.test(core)) {
    const i = sentence.toLowerCase().indexOf(core);
    if (i < 0) return null;
    return {
      before: sentence.slice(0, i),
      answer: sentence.slice(i, i + core.length),
      after: sentence.slice(i + core.length),
    };
  }
  const toks = tokens(sentence);
  const forms = candidateForms(entry);
  let hit = toks.find((t) => forms.has(t.low));
  if (!hit && entry.pos === 'verb') {
    const stem = verbStem(core);
    if (stem) hit = toks.find((t) => t.low.startsWith(stem));
  }
  if (!hit) return null;
  return {
    before: sentence.slice(0, hit.start),
    answer: sentence.slice(hit.start, hit.end),
    after: sentence.slice(hit.end),
  };
}

// Prepositions/structures we can drill from a verb "pattern".
export const PREPOSITIONS = ['à', 'de', 'pour', 'sur', 'dans', 'avec', 'en', 'par', 'contre', 'chez'];

export function patternPreposition(entry) {
  if (!entry.pattern) return null;
  const core = entry.fr.toLowerCase().replace(/^(se |s')/, '');
  const rest = entry.pattern.toLowerCase().replace(/^(se |s')/, '');
  if (!rest.startsWith(core)) return null;
  const tail = rest.slice(core.length).trim();
  const m = tail.match(/^\(?([a-zà]+)/);
  if (!m || !PREPOSITIONS.includes(m[1])) return null;
  if (tail.startsWith('(')) return null; // optional preposition
  return m[1];
}
