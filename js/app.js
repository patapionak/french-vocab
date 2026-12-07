// French vocabulary trainer: UI and routing.

import * as db from './db.js';
import { loadWords, CUSTOM_THEME } from './data.js';
import { speak, frenchVoices, canSpeak } from './speech.js';
import {
  review, sweep as sweepCard, newCard, preview, formatInterval,
  cardStatus, RATING_NAMES, DAY,
} from './srs.js';
import { buildQueue, pickExercise, buildExercise, dayKey, newWordOrder } from './session.js';
import { checkAnswer, checkTyped, normalize, articled, stripAccents } from './text.js';
import {
  reviewsPerDay, streak, retention, progressBy, weakestWords, estimateFinish,
} from './stats.js';

// ---------------------------------------------------------------- state

const DEFAULTS = {
  lang: 'both', // 'en' | 'ru' | 'both'
  newLimit: 8,
  reviewLimit: 20,
  autoplay: false,
  voiceURI: '',
  rate: 0.95,
  knowDays: 30,
  focusTheme: '',
  scheme: 'auto', // 'auto' | 'light' | 'dark'
};

const S = {
  words: [],
  byId: new Map(),
  themes: [],
  cards: new Map(),
  log: [],
  settings: { ...DEFAULTS },
  session: null,
  sweep: null,
  browse: { q: '', theme: '', level: '', pos: '', status: '', limit: 100 },
  installTipHidden: false,
};

const POS_LABEL = {
  noun: 'noun', verb: 'verb', adj: 'adjective', adv: 'adverb',
  connector: 'connector', expression: 'expression',
};
const EX_LABEL = {
  recognition: 'Recognise', production: 'Say it in French', gender: 'Gender',
  cloze: 'Fill the gap', verb: 'Verb forms', connector: 'Connector',
  nominal: 'Nominalisation',
};
const ACCENTS = ['é', 'è', 'ê', 'ë', 'à', 'â', 'ç', 'î', 'ï', 'ô', 'û', 'ù', 'œ'];

// --------------------------------------------------------------- helpers

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

function themeName(id) {
  const t = S.themes.find((x) => x.id === id);
  return t ? t.en : id;
}

function fmtDate(ts) {
  return new Date(ts).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

function setView(html, { tabs = true, tab = '' } = {}) {
  $('#view').innerHTML = html;
  document.body.classList.toggle('no-tabs', !tabs);
  for (const a of document.querySelectorAll('#tabs a')) {
    a.classList.toggle('active', a.dataset.tab === tab);
  }
}

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove('show'), 2200);
}

function showError(e) {
  console.error(e);
  toast(`Error: ${e.message || e}`);
}

function say(text) {
  speak(text, { voiceURI: S.settings.voiceURI, rate: S.settings.rate });
}

async function saveSettings() {
  applyScheme();
  await db.put('kv', S.settings, 'settings');
}

function applyScheme() {
  const s = S.settings.scheme;
  if (s === 'auto') document.documentElement.removeAttribute('data-scheme');
  else document.documentElement.dataset.scheme = s;
}

const speakBtn = (text, label = 'Listen') => canSpeak()
  ? `<button class="icon-btn" data-action="say" data-text="${esc(text)}" aria-label="${label}">🔊</button>`
  : '';

function todayCounts() {
  const today = dayKey();
  let newDone = 0;
  const rev = new Set();
  for (const e of S.log) {
    if (e.day !== today || e.type === 'sweep') continue;
    if (e.prev === 'new') newDone++;
    else if (e.prev === 'review') rev.add(e.id);
  }
  return { newDone, reviewsDone: rev.size };
}

function queueOpts() {
  const t = todayCounts();
  return {
    reviewLimit: S.settings.reviewLimit,
    newLimit: S.settings.newLimit,
    newDoneToday: t.newDone,
    reviewsDoneToday: t.reviewsDone,
    focusTheme: S.settings.focusTheme,
  };
}

const studyLog = () => S.log.filter((e) => e.type !== 'sweep');

// ------------------------------------------------------- word rendering

function translations(w) {
  const L = S.settings.lang;
  let h = '';
  if (L !== 'ru') h += `<div class="tr"><span class="lang">EN</span>${esc(w.en.join(', '))}</div>`;
  if (L !== 'en') h += `<div class="tr"><span class="lang">RU</span>${esc(w.ru.join(', '))}</div>`;
  return h;
}

function exampleTr(w) {
  const L = S.settings.lang;
  let h = '';
  if (L !== 'ru') h += `<div class="ex-tr">${esc(w.example_en)}</div>`;
  if (L !== 'en') h += `<div class="ex-tr">${esc(w.example_ru)}</div>`;
  return h;
}

function grammar(w) {
  const parts = [];
  if (w.pos === 'noun') {
    parts.push(w.gender === 'f' ? 'feminine' : 'masculine');
    if (w.plural) parts.push(`pl. ${w.plural}`);
    if (w.feminine) parts.push(`f. ${w.feminine}`);
  } else if (w.pos === 'verb') {
    parts.push(`aux. ${w.auxiliary}`);
    parts.push(`p.p. ${w.past_participle}`);
  } else if (w.pos === 'adj' && w.feminine) {
    parts.push(`f. ${w.feminine}`);
  } else if (w.pos === 'connector' && w.category) {
    parts.push(w.category);
  }
  let h = `<div class="gram">${esc(POS_LABEL[w.pos])}${parts.length ? ' · ' + esc(parts.join(' · ')) : ''}</div>`;
  if (w.pattern) h += `<div class="gram">pattern: <b>${esc(w.pattern)}</b></div>`;
  if (w.irregular) {
    const ir = w.irregular;
    if (ir.present) h += `<div class="gram">présent: ${esc(ir.present)}</div>`;
    if (ir.futur_stem) h += `<div class="gram">futur: ${esc(ir.futur_stem)}</div>`;
    if (ir.subj_stem) h += `<div class="gram">subjonctif: ${esc(ir.subj_stem)}</div>`;
  }
  return h;
}

function wordDetail(w, { head = true } = {}) {
  const rel = (w.related || []).map((id) => S.byId.get(id)).filter(Boolean);
  return `
    <div class="detail">
      ${head ? `<div class="word-head"><span class="fr-big">${esc(articled(w))}</span>${speakBtn(articled(w))}</div>` : ''}
      ${grammar(w)}
      <div class="trs">${translations(w)}</div>
      <div class="example">
        <div class="ex-fr">${esc(w.example_fr)} ${speakBtn(w.example_fr, 'Listen to example')}</div>
        ${exampleTr(w)}
      </div>
      ${w.register ? `<div class="badge">${esc(w.register)}</div>` : ''}
      ${w.note ? `<div class="note">⚠︎ ${esc(w.note)}</div>` : ''}
      ${rel.length ? `<div class="related">See also: ${rel.map((r) => `<a href="#/word/${esc(r.id)}">${esc(r.fr)}</a>`).join(', ')}</div>` : ''}
    </div>`;
}

// ------------------------------------------------------------------ home

function isIOS() {
  return /iphone|ipad|ipod/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

function isStandalone() {
  return window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
}

function progressBar(done, total, cls = '') {
  const pct = total ? Math.round((done / total) * 100) : 0;
  return `<div class="bar ${cls}"><div style="width:${pct}%"></div></div>`;
}

function renderHome() {
  const now = Date.now();
  const q = buildQueue(S.words, S.cards, now, queueOpts());
  const nReview = q.filter((id) => S.cards.has(id) && S.cards.get(id).state !== 'new').length;
  const nNew = q.length - nReview;
  const st = streak(S.log, now);
  const prog = progressBy(S.words, S.cards, 'level');
  const est = estimateFinish(S.words, S.cards, studyLog(), S.settings.newLimit, now);
  const themeOpts = S.themes.map((t) =>
    `<option value="${esc(t.id)}" ${S.settings.focusTheme === t.id ? 'selected' : ''}>${esc(t.en)} (${esc(t.level || '')})</option>`).join('');
  const lvl = (L) => {
    const p = prog[L] || { total: 0, mastered: 0, learning: 0 };
    return `
      <div class="lvl">
        <div class="lvl-row"><b>${L}</b><span>${p.mastered} / ${p.total} mastered</span></div>
        ${progressBar(p.mastered, p.total, L.toLowerCase())}
        <div class="muted small">${p.learning} in progress${p.total ? '' : ' · words coming soon'}</div>
      </div>`;
  };
  const tip = isIOS() && !isStandalone() && !S.installTipHidden
    ? `<div class="card tip">Install: tap <b>Share</b> → <b>Add to Home Screen</b>. It then works offline and your progress is kept safely.
       <button class="link" data-action="hide-tip">Hide</button></div>` : '';
  setView(`
    <header class="top"><h1>Révision</h1><span class="streak" title="Day streak">🔥 ${st}</span></header>
    ${tip}
    <section class="card hero">
      ${q.length ? `
        <div class="due"><div><span class="num">${nReview}</span> reviews</div><div><span class="num">${nNew}</span> new</div></div>
        <a class="btn primary big" href="#/session" data-action="start">Start · ~${Math.max(1, Math.round(q.length * 0.3))} min</a>
      ` : `
        <div class="done-msg">✓ Done for today</div>
        <button class="btn big" data-action="extra">Learn 5 more words</button>
      `}
      <label class="field">Focus
        <select data-action="focus">
          <option value="">All themes (B1 first, then B2)</option>${themeOpts}
        </select>
      </label>
    </section>
    <a class="btn big" href="#/sweep">⚡ Quick sweep</a>
    <section class="card">
      <h2>Progress</h2>
      ${lvl('B1')}${lvl('B2')}
      <p class="muted small">At ~${est.pace.toFixed(1)} new words/day, all ${S.words.length} loaded words will be started by <b>${fmtDate(est.date)}</b>.</p>
    </section>
  `, { tab: 'home' });
}

// --------------------------------------------------------------- session

function startSession(extra = 0) {
  const opts = queueOpts();
  if (extra) {
    opts.newLimit = extra;
    opts.newDoneToday = 0;
    opts.reviewLimit = 0;
  }
  const queue = buildQueue(S.words, S.cards, Date.now(), opts);
  S.session = { queue, done: 0, good: 0, cur: null, lastType: '' };
  nextCard();
}

function nextCard() {
  const s = S.session;
  s.cur = null;
  while (s.queue.length) {
    const id = s.queue.shift();
    const w = S.byId.get(id);
    if (!w) continue;
    const card = S.cards.get(id);
    const type = pickExercise(w, card, S.byId, Math.random, s.lastType);
    const ex = buildExercise(type, w, S.words, S.byId);
    s.cur = { id, w, card, type, ex, revealed: false, result: null, picked: null, typed: '' };
    s.lastType = type;
    return;
  }
}

const SUGGEST = { correct: 3, accent: 2, typo: 2, wrong: 1 };
const FEEDBACK = {
  correct: ['ok', '✓ Correct'],
  accent: ['near', '≈ Watch the accents'],
  typo: ['near', '≈ Almost — check the spelling'],
  wrong: ['bad', '✗ Not quite'],
};

function blankSentence(cz, show) {
  return `${esc(cz.before)}<span class="blank">${show ? esc(cz.answer) : '_____'}</span>${esc(cz.after)}`;
}

function typedInput(placeholder) {
  return `
    <form class="answer" data-form="typed" autocomplete="off">
      <input id="answer" name="answer" lang="fr" autocapitalize="off" autocorrect="off"
        spellcheck="false" enterkeyhint="done" placeholder="${esc(placeholder)}">
      <div class="accents">${ACCENTS.map((c) => `<button type="button" class="acc" data-action="accent" data-ch="${c}">${c}</button>`).join('')}</div>
    </form>`;
}

function optionsHTML(ex, cur) {
  return `<div class="options ${ex.options.length <= 3 ? 'row' : ''}">${ex.options.map((o, i) => {
    let cls = '';
    if (cur.revealed) {
      if (o === ex.answer) cls = 'right';
      else if (o === cur.picked) cls = 'wrong';
    }
    return `<button class="opt ${cls}" data-action="pick" data-i="${i}" ${cur.revealed ? 'disabled' : ''}>${esc(o)}</button>`;
  }).join('')}</div>`;
}

function promptHTML(cur) {
  const { w, ex, type } = cur;
  switch (type) {
    case 'recognition':
      return `<div class="prompt"><div class="fr-huge">${esc(articled(w))}</div>${speakBtn(articled(w))}</div>`;
    case 'production':
      if (cur.revealed) return '';
      return `<div class="prompt left"><div class="q">In French (${esc(POS_LABEL[w.pos])}):</div>${translations(w)}</div>
        ${typedInput('type the French word')}`;
    case 'gender':
      return `<div class="prompt"><div class="q">un ou une ?</div><div class="fr-huge">${esc(w.fr)}</div></div>${optionsHTML(ex, cur)}`;
    case 'cloze':
    case 'connector': {
      const hint = type === 'cloze' && !cur.revealed
        ? `<div class="ex-tr">${esc(S.settings.lang === 'ru' ? w.example_ru : w.example_en)}</div>` : '';
      const q = type === 'connector' ? 'Which connector fits?' : 'Fill the gap:';
      return `<div class="prompt left"><div class="q">${q}</div><div class="sentence">${blankSentence(ex.cloze, cur.revealed)}</div>${hint}</div>${optionsHTML(ex, cur)}`;
    }
    case 'verb': {
      if (ex.kind === 'aux') {
        return `<div class="prompt"><div class="q">Passé composé with…</div><div class="fr-huge">${esc(w.fr)}</div></div>${optionsHTML(ex, cur)}`;
      }
      if (ex.kind === 'pp') {
        return `<div class="prompt"><div class="q">Past participle of</div><div class="fr-huge">${esc(w.fr)}</div></div>
          ${cur.revealed ? '' : typedInput('participe passé')}`;
      }
      const re = new RegExp(`(^|\\s)${ex.answer}(?=\\s|$)`);
      const pat = w.pattern.replace(re, '$1_____');
      return `<div class="prompt"><div class="q">Which preposition?</div><div class="fr-big">${esc(pat)}</div></div>${optionsHTML(ex, cur)}`;
    }
    case 'nominal': {
      const toNoun = w.pos === 'verb';
      return `<div class="prompt"><div class="q">${toNoun ? 'Noun from the verb' : 'Verb from the noun'}</div>
        <div class="fr-huge">${esc(articled(w))}</div><div class="muted">${esc(w.en[0])}</div></div>
        ${cur.revealed ? '' : typedInput(toNoun ? 'le / la …' : 'infinitive')}`;
    }
    default:
      return '';
  }
}

function ratingBar(cur) {
  const p = preview(cur.card || newCard(cur.id), Date.now());
  const sug = cur.result ? SUGGEST[cur.result] : 0;
  return `<div class="ratings">${[1, 2, 3, 4].map((g) => `
    <button class="rate r${g} ${g === sug ? 'suggested' : ''}" data-action="rate" data-g="${g}">
      <span>${RATING_NAMES[g]}</span><small>${formatInterval(p[g])}</small>
    </button>`).join('')}</div>`;
}

function renderSession() {
  const s = S.session;
  if (!s.cur) return renderDone();
  const cur = s.cur;
  const total = s.done + s.queue.length + 1;
  let feedback = '';
  if (cur.result) {
    const [cls, txt] = FEEDBACK[cur.result];
    const show = cur.result !== 'correct' || cur.typed && normalize(cur.typed) !== normalize(cur.ex.answer || '');
    const exp = cur.expected ? `<div>Answer: <b>${esc(cur.expected)}</b></div>` : '';
    feedback = `<div class="feedback ${cls}">${txt}${show ? exp : ''}${cur.typed && cur.result !== 'correct' ? `<div class="small">you typed: ${esc(cur.typed)}</div>` : ''}</div>`;
  }
  let footer;
  if (cur.revealed) footer = ratingBar(cur);
  else if (cur.type === 'recognition') footer = '<button class="btn primary big" data-action="reveal">Show answer</button>';
  else if (!cur.ex.options) footer = '<div class="row2"><button class="btn big" data-action="dunno">Show</button><button class="btn primary big" data-action="check">Check</button></div>';
  else footer = '';
  setView(`
    <div class="session">
      <div class="sbar">
        <button class="icon-btn" data-action="quit" aria-label="Close">✕</button>
        ${progressBar(s.done, total)}
        <span class="small muted">${s.done}/${total}</span>
      </div>
      <div class="meta">${esc(EX_LABEL[cur.type])} · ${esc(themeName(cur.w.theme))} · ${esc(cur.w.level)}${!cur.card || cur.card.state === 'new' ? ' · <b class="new">new</b>' : ''}</div>
      ${promptHTML(cur)}
      ${feedback}
      ${cur.revealed ? wordDetail(cur.w, { head: cur.type !== 'recognition' }) : ''}
      <div class="footer">${footer}</div>
    </div>
  `, { tabs: false });
  const inp = $('#answer');
  if (inp) inp.focus();
  if (S.settings.autoplay && (cur.type === 'recognition' && !cur.revealed || cur.revealed && cur.type !== 'recognition')) {
    say(articled(cur.w));
  }
}

function renderDone() {
  const s = S.session;
  const acc = s.done ? Math.round((s.good / s.done) * 100) : 0;
  setView(`
    <div class="center-screen">
      <div class="big-emoji">🎉</div>
      <h1>Done for today</h1>
      <p>${s.done} answers · ${acc}% remembered · 🔥 ${streak(S.log)} day streak</p>
      <button class="btn big" data-action="extra">Learn 5 more words</button>
      <a class="btn big" href="#/sweep">⚡ Quick sweep</a>
      <a class="btn primary big" href="#/" data-action="end">Home</a>
    </div>`, { tabs: false });
}

function answer(result, expected, picked, typed) {
  const cur = S.session.cur;
  cur.result = result;
  cur.expected = expected;
  cur.picked = picked;
  cur.typed = typed || '';
  cur.revealed = true;
  renderSession();
}

function checkTypedAnswer() {
  const cur = S.session.cur;
  const val = $('#answer')?.value || '';
  let r;
  if (cur.type === 'production') r = checkAnswer(val, cur.w);
  else if (cur.type === 'nominal') r = checkAnswer(val, cur.ex.target);
  else r = checkTyped(val, [normalize(cur.ex.answer)]);
  const expected = cur.type === 'production' ? articled(cur.w)
    : cur.type === 'nominal' ? articled(cur.ex.target) : cur.ex.answer;
  answer(r.result, expected, null, val);
}

async function rate(g) {
  const s = S.session;
  const cur = s?.cur;
  if (!cur || !cur.revealed) return;
  const now = Date.now();
  const prev = cur.card?.state || 'new';
  const updated = review(cur.card || newCard(cur.id), g, now);
  const entry = { id: cur.id, ts: now, day: dayKey(now), rating: g, type: cur.type, prev };
  S.cards.set(cur.id, updated);
  S.log.push(entry);
  db.saveReview(updated, entry).catch(showError);
  s.done++;
  if (g > 1) s.good++;
  // Learning step: show it again later in this session.
  if (updated.due - now < 30 * 60000) s.queue.splice(Math.min(3, s.queue.length), 0, cur.id);
  nextCard();
  renderSession();
}

// ----------------------------------------------------------------- sweep

const BANDS = {
  '': ['Any frequency', () => true],
  top1000: ['Top 1,000', (r) => r && r <= 1000],
  '1000-3000': ['1,000–3,000', (r) => r > 1000 && r <= 3000],
  '3000-6000': ['3,000–6,000', (r) => r > 3000 && r <= 6000],
  rare: ['6,000+', (r) => r > 6000],
  none: ['Multi-word / unranked', (r) => !r],
};

function sweepPool(f) {
  return S.words.filter((w) => {
    const c = S.cards.get(w.id);
    if (c && c.state !== 'new') return false;
    if (f.level && w.level !== f.level) return false;
    if (f.theme && w.theme !== f.theme) return false;
    return BANDS[f.band || ''][1](w.frequency_rank);
  });
}

function renderSweepSetup() {
  const f = S.sweepFilter || (S.sweepFilter = { level: '', theme: '', band: '', size: 50 });
  const n = sweepPool(f).length;
  const sel = (name, opts) => `<select data-sweep="${name}">${opts.map(([v, l]) =>
    `<option value="${esc(v)}" ${String(f[name]) === String(v) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  setView(`
    <header class="top"><a href="#/" class="icon-btn" aria-label="Back">‹</a><h1>Quick sweep</h1><span></span></header>
    <section class="card">
      <p class="muted">Go fast through words you haven't studied yet. <b>Know it</b> skips the word for ${S.settings.knowDays} days;
      <b>Unsure</b> brings it back tomorrow; <b>Forgot</b> puts it in today's session.</p>
      <label class="field">Level ${sel('level', [['', 'B1 + B2'], ['B1', 'B1'], ['B2', 'B2']])}</label>
      <label class="field">Theme ${sel('theme', [['', 'All themes'], ...S.themes.map((t) => [t.id, t.en])])}</label>
      <label class="field">Frequency ${sel('band', Object.entries(BANDS).map(([k, v]) => [k, v[0]]))}</label>
      <label class="field">Words per sweep ${sel('size', [[25, '25'], [50, '50'], [100, '100']])}</label>
      <p><b id="sweep-count">${n}</b> unseen words match.</p>
      <button class="btn primary big" data-action="sweep-start" ${n ? '' : 'disabled'}>Start sweep</button>
    </section>`, { tab: 'home' });
}

function renderSweep() {
  const sw = S.sweep;
  if (!sw) return renderSweepSetup();
  const done = sw.i >= sw.list.length;
  const last = sw.history[sw.history.length - 1];
  const lastW = last && S.byId.get(last.id);
  const lastLine = lastW ? `<div class="last">
      <span>${{ know: '✓', unsure: '?', forgot: '✗' }[last.verdict]} <b>${esc(lastW.fr)}</b> — ${esc(lastW.en[0])} · ${esc(lastW.ru[0])}</span>
      <button class="link" data-action="sweep-undo">Undo</button></div>` : '<div class="last"></div>';
  if (done) {
    const r = sw.results;
    setView(`
      <div class="center-screen">
        <div class="big-emoji">⚡</div>
        <h1>Sweep finished</h1>
        <p>✓ ${r.know} known · ? ${r.unsure} unsure · ✗ ${r.forgot} forgot</p>
        ${lastLine}
        <button class="btn big" data-action="sweep-again">Sweep more</button>
        <a class="btn primary big" href="#/" data-action="sweep-end">Home</a>
      </div>`, { tabs: false });
    return;
  }
  const w = S.byId.get(sw.list[sw.i]);
  setView(`
    <div class="session sweep">
      <div class="sbar">
        <button class="icon-btn" data-action="sweep-end" aria-label="Close">✕</button>
        ${progressBar(sw.i, sw.list.length)}
        <span class="small muted">${sw.i}/${sw.list.length}</span>
      </div>
      ${lastLine}
      <div class="prompt"><div class="fr-huge">${esc(articled(w))}</div>${speakBtn(articled(w))}</div>
      ${sw.peek ? `<div class="trs center">${translations(w)}</div>` : '<button class="link center" data-action="sweep-peek">peek at meaning</button>'}
      <div class="footer">
        <div class="sweep-btns">
          <button class="btn big s-forgot" data-action="sweep" data-v="forgot">Forgot</button>
          <button class="btn big s-unsure" data-action="sweep" data-v="unsure">Unsure</button>
          <button class="btn big s-know" data-action="sweep" data-v="know">Know it</button>
        </div>
      </div>
    </div>`, { tabs: false });
  if (S.settings.autoplay) say(articled(w));
}

function sweepAnswer(verdict) {
  const sw = S.sweep;
  const id = sw.list[sw.i];
  if (!id) return;
  const prevCard = S.cards.get(id);
  const now = Date.now();
  const c = sweepCard(prevCard || newCard(id), verdict, now, { knowDays: S.settings.knowDays });
  const rating = { know: 4, unsure: 2, forgot: 1 }[verdict];
  const entry = { id, ts: now, day: dayKey(now), rating, type: 'sweep', prev: prevCard?.state || 'new' };
  S.cards.set(id, c);
  S.log.push(entry);
  const keyP = db.saveReview(c, entry);
  keyP.catch(showError);
  sw.history.push({ id, prevCard, keyP, entry, verdict });
  sw.results[verdict]++;
  sw.i++;
  sw.peek = false;
  renderSweep();
}

async function sweepUndo() {
  const sw = S.sweep;
  const h = sw.history.pop();
  if (!h) return;
  if (h.prevCard) {
    S.cards.set(h.id, h.prevCard);
    await db.put('cards', h.prevCard);
  } else {
    S.cards.delete(h.id);
    await db.del('cards', h.id);
  }
  const i = S.log.lastIndexOf(h.entry);
  if (i >= 0) S.log.splice(i, 1);
  const key = await h.keyP;
  if (key !== undefined) await db.del('log', key);
  sw.results[h.verdict]--;
  sw.i--;
  if (location.hash.startsWith('#/sweep')) renderSweep();
}

// ---------------------------------------------------------------- browse

function searchKey(w) {
  if (!w._s) w._s = stripAccents([w.fr, ...w.en, ...w.ru].join(' | ').toLowerCase());
  return w._s;
}

function browseResults() {
  const b = S.browse;
  const q = stripAccents(b.q.trim().toLowerCase());
  return S.words.filter((w) => {
    if (b.theme && w.theme !== b.theme) return false;
    if (b.level && w.level !== b.level) return false;
    if (b.pos && w.pos !== b.pos) return false;
    if (b.status && cardStatus(S.cards.get(w.id)) !== b.status) return false;
    return !q || searchKey(w).includes(q);
  });
}

function renderBrowseList() {
  const res = browseResults();
  const shown = res.slice(0, S.browse.limit);
  const L = S.settings.lang;
  $('#results').innerHTML = `
    <div class="muted small">${res.length} words</div>
    <ul class="list">${shown.map((w) => {
      const st = cardStatus(S.cards.get(w.id));
      const tr = L === 'ru' ? w.ru[0] : L === 'en' ? w.en[0] : `${w.en[0]} · ${w.ru[0]}`;
      return `<li><a href="#/word/${esc(w.id)}"><span class="dot ${st}" title="${st}"></span>
        <span class="li-main"><b>${esc(articled(w))}</b><span class="muted">${esc(tr)}</span></span>
        <span class="tag">${esc(w.level)}</span></a></li>`;
    }).join('')}</ul>
    ${res.length > shown.length ? '<button class="btn" data-action="more">Show more</button>' : ''}`;
}

function renderBrowse() {
  const b = S.browse;
  const sel = (name, opts) => `<select data-browse="${name}">${opts.map(([v, l]) =>
    `<option value="${esc(v)}" ${b[name] === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  setView(`
    <header class="top"><h1>Words</h1><a class="btn small" href="#/add">+ Add</a></header>
    <input class="search" type="search" data-browse="q" placeholder="Search French, English, Russian" value="${esc(b.q)}">
    <div class="filters">
      ${sel('theme', [['', 'All themes'], ...S.themes.map((t) => [t.id, t.en])])}
      ${sel('level', [['', 'Level'], ['B1', 'B1'], ['B2', 'B2']])}
      ${sel('pos', [['', 'Type'], ...Object.entries(POS_LABEL)])}
      ${sel('status', [['', 'Status'], ['new', 'New'], ['learning', 'Learning'], ['mastered', 'Mastered']])}
    </div>
    <div id="results"></div>`, { tab: 'browse' });
  renderBrowseList();
}

function renderWord(id) {
  const w = S.byId.get(id);
  if (!w) return setView('<p>Word not found.</p>', { tab: 'browse' });
  const c = S.cards.get(id);
  const st = cardStatus(c);
  const info = c && c.state !== 'new'
    ? `<p class="muted small">Status: <b>${st}</b> · next review ${fmtDate(c.due)} · ${c.reps} reviews · ${c.lapses} lapses · stability ${c.stability.toFixed(1)} d</p>`
    : '<p class="muted small">Status: <b>new</b></p>';
  setView(`
    <header class="top"><button class="icon-btn" data-action="back" aria-label="Back">‹</button><h1 class="small-h">${esc(themeName(w.theme))} · ${esc(w.level)}</h1><span></span></header>
    <section class="card">${wordDetail(w)}${info}
      ${w.frequency_rank ? `<p class="muted small">Frequency rank (Lexique): ${w.frequency_rank}</p>` : ''}
    </section>
    <div class="row2">
      <button class="btn" data-action="mark-known" data-id="${esc(id)}">Mark as known</button>
      <button class="btn" data-action="reset-word" data-id="${esc(id)}">Reset progress</button>
    </div>
    ${w.custom ? `<div class="row2"><a class="btn" href="#/edit/${esc(id)}">Edit</a><button class="btn danger" data-action="delete-word" data-id="${esc(id)}">Delete</button></div>` : ''}
  `, { tab: 'browse' });
}

// -------------------------------------------------------------- add word

function renderEdit(id) {
  const w = id ? S.byId.get(id) : null;
  if (id && (!w || !w.custom)) return setView('<p>Only your own words can be edited.</p>', { tab: 'browse' });
  const v = (k) => esc(w?.[k] ?? '');
  const arr = (k) => esc((w?.[k] || []).join(', '));
  const pos = w?.pos || 'noun';
  const opt = (list, cur) => list.map(([val, l]) => `<option value="${esc(val)}" ${cur === val ? 'selected' : ''}>${esc(l)}</option>`).join('');
  const themes = [[CUSTOM_THEME.id, CUSTOM_THEME.en], ...S.themes.filter((t) => t.id !== CUSTOM_THEME.id).map((t) => [t.id, t.en])];
  setView(`
    <header class="top"><button class="icon-btn" data-action="back" aria-label="Back">‹</button><h1>${w ? 'Edit word' : 'Add a word'}</h1><span></span></header>
    <form class="card form" data-form="word" data-pos="${esc(pos)}" ${w ? `data-id="${esc(w.id)}"` : ''}>
      <label class="field">French (no article) <input name="fr" required lang="fr" autocapitalize="off" value="${v('fr')}"></label>
      <div class="row2">
        <label class="field">Type <select name="pos" data-action="pos">${opt(Object.entries(POS_LABEL), pos)}</select></label>
        <label class="field">Level <select name="level">${opt([['B1', 'B1'], ['B2', 'B2']], w?.level || 'B1')}</select></label>
      </div>
      <div class="row2 only-noun">
        <label class="field">Article <select name="article">${opt([['le', 'le'], ['la', 'la'], ["l'", "l'"], ['les', 'les']], w?.article || 'le')}</select></label>
        <label class="field">Gender <select name="gender">${opt([['m', 'masculine'], ['f', 'feminine']], w?.gender || 'm')}</select></label>
      </div>
      <label class="field only-noun">Plural (if irregular) <input name="plural" value="${v('plural')}"></label>
      <label class="field only-noun only-adj">Feminine form <input name="feminine" value="${v('feminine')}"></label>
      <div class="row2 only-verb">
        <label class="field">Auxiliary <select name="auxiliary">${opt([['avoir', 'avoir'], ['être', 'être']], w?.auxiliary || 'avoir')}</select></label>
        <label class="field">Past participle <input name="past_participle" value="${v('past_participle')}"></label>
      </div>
      <label class="field only-verb only-expression only-connector">Pattern <input name="pattern" placeholder="s'intéresser à" value="${v('pattern')}"></label>
      <label class="field">English (comma-separated) <input name="en" required value="${arr('en')}"></label>
      <label class="field">Russian (comma-separated) <input name="ru" required lang="ru" value="${arr('ru')}"></label>
      <label class="field">Example (French) <textarea name="example_fr" lang="fr" rows="2">${v('example_fr')}</textarea></label>
      <label class="field">Example (English) <textarea name="example_en" rows="2">${v('example_en')}</textarea></label>
      <label class="field">Example (Russian) <textarea name="example_ru" lang="ru" rows="2">${v('example_ru')}</textarea></label>
      <label class="field">Note <input name="note" value="${v('note')}"></label>
      <label class="field">Theme <select name="theme">${opt(themes, w?.theme || CUSTOM_THEME.id)}</select></label>
      <button class="btn primary big" type="submit">Save</button>
    </form>`, { tab: 'browse' });
}

async function saveWordForm(form) {
  const fd = new FormData(form);
  const g = (k) => String(fd.get(k) || '').trim();
  const list = (k) => g(k).split(/[,;]/).map((x) => x.trim()).filter(Boolean).slice(0, 3);
  const pos = g('pos');
  let id = form.dataset.id;
  if (!id) {
    const max = S.words.filter((w) => w.custom).map((w) => parseInt(w.id.slice(3), 10)).reduce((a, b) => Math.max(a, b), 0);
    id = `my-${String(max + 1).padStart(3, '0')}`;
  }
  const w = {
    id, fr: g('fr').replace(/^(le |la |les |l'|l’)/i, ''), pos, level: g('level'),
    en: list('en'), ru: list('ru'),
    example_fr: g('example_fr'), example_en: g('example_en'), example_ru: g('example_ru'),
    theme: g('theme'), frequency_rank: null, custom: true,
  };
  if (pos === 'noun') {
    w.article = g('article');
    w.gender = w.article === 'le' ? 'm' : w.article === 'la' ? 'f' : g('gender');
    if (g('plural')) w.plural = g('plural');
  }
  if ((pos === 'noun' || pos === 'adj') && g('feminine')) w.feminine = g('feminine');
  if (pos === 'verb') {
    w.auxiliary = g('auxiliary');
    w.past_participle = g('past_participle') || w.fr;
  }
  if (['verb', 'expression', 'connector'].includes(pos) && g('pattern')) w.pattern = g('pattern');
  if (g('note')) w.note = g('note');
  if (!w.fr || !w.en.length || !w.ru.length) return toast('French, English and Russian are required');
  const dupe = S.words.find((x) => x.id !== id && x.fr.toLowerCase() === w.fr.toLowerCase() && x.pos === pos);
  if (dupe) return toast(`Already exists: ${dupe.fr} (${themeName(dupe.theme)})`);
  await db.put('custom', w);
  const old = S.byId.get(id);
  if (old) S.words[S.words.indexOf(old)] = w;
  else S.words.push(w);
  S.byId.set(id, w);
  ensureCustomTheme();
  toast('Saved');
  location.hash = `#/word/${id}`;
}

function ensureCustomTheme() {
  if (S.words.some((w) => w.theme === CUSTOM_THEME.id) && !S.themes.some((t) => t.id === CUSTOM_THEME.id)) {
    S.themes.push({ ...CUSTOM_THEME, level: '' });
  }
}

// ----------------------------------------------------------------- stats

function barChart(data) {
  // Single series, so no legend: the heading names it.
  const W = 340;
  const H = 140;
  const pad = { l: 26, r: 4, t: 10, b: 20 };
  const max = Math.max(4, ...data.map((d) => d.count));
  const n = data.length;
  const bw = (W - pad.l - pad.r) / n;
  const y = (v) => pad.t + (H - pad.t - pad.b) * (1 - v / max);
  const bars = data.map((d, i) => {
    const x = pad.l + i * bw + 1;
    const h = H - pad.b - y(d.count);
    const label = `${d.day}: ${d.count} review${d.count === 1 ? '' : 's'}`;
    const bar = d.count
      ? `<path class="mark" d="M${x},${H - pad.b} v${-(h - 3)} q0,-3 3,-3 h${bw - 8} q3,0 3,3 v${h - 3} z"/>`
      : '';
    return `<g class="hit" data-label="${label}"><rect x="${x - 1}" y="${pad.t}" width="${bw}" height="${H - pad.t - pad.b}" fill="transparent"/>${bar}<title>${label}</title></g>`;
  }).join('');
  const mid = Math.round(max / 2);
  return `
    <svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Reviews per day, last 30 days">
      <line class="grid" x1="${pad.l}" x2="${W - pad.r}" y1="${y(max)}" y2="${y(max)}"/>
      <line class="grid" x1="${pad.l}" x2="${W - pad.r}" y1="${y(mid)}" y2="${y(mid)}"/>
      <text class="axis" x="${pad.l - 4}" y="${y(max) + 4}" text-anchor="end">${max}</text>
      <text class="axis" x="${pad.l - 4}" y="${y(mid) + 4}" text-anchor="end">${mid}</text>
      ${bars}
      <line class="base" x1="${pad.l}" x2="${W - pad.r}" y1="${H - pad.b}" y2="${H - pad.b}"/>
      <text class="axis" x="${pad.l}" y="${H - 4}">${data[0].day.slice(5)}</text>
      <text class="axis" x="${W - pad.r}" y="${H - 4}" text-anchor="end">today</text>
    </svg>
    <div class="chart-tip muted small" id="chart-tip">Tap a bar for details.</div>`;
}

function renderStats() {
  const log = studyLog();
  const perDay = reviewsPerDay(log, 30);
  const ret = retention(log, 30);
  const byLevel = progressBy(S.words, S.cards, 'level');
  const byTheme = progressBy(S.words, S.cards, 'theme');
  const mastered = Object.values(byLevel).reduce((a, p) => a + p.mastered, 0);
  const weak = weakestWords(S.words, S.cards, 15);
  const sweeps = S.log.length - log.length;
  const tile = (num, label) => `<div class="tile"><div class="num">${num}</div><div class="small muted">${label}</div></div>`;
  const row = (name, p) => `<tr><td>${esc(name)}</td><td class="num-cell">${p.mastered}/${p.total}</td><td class="bar-cell">${progressBar(p.mastered, p.total)}</td></tr>`;
  setView(`
    <header class="top"><h1>Stats</h1><span></span></header>
    <div class="tiles">
      ${tile(`🔥 ${streak(S.log)}`, 'day streak')}
      ${tile(ret === null ? '—' : `${Math.round(ret * 100)}%`, 'retention (30 d)')}
      ${tile(mastered, 'mastered')}
      ${tile(log.length, `reviews${sweeps ? ` · ${sweeps} swept` : ''}`)}
    </div>
    <section class="card"><h2>Reviews per day</h2>${barChart(perDay)}</section>
    <section class="card"><h2>Mastered by level</h2>
      <table class="tbl">${['B1', 'B2'].map((L) => row(L, byLevel[L] || { mastered: 0, total: 0 })).join('')}</table>
      <p class="muted small">Mastered = next review at least 21 days away.</p>
    </section>
    <section class="card"><h2>By theme</h2>
      <table class="tbl">${Object.entries(byTheme).map(([t, p]) => row(themeName(t), p)).join('')}</table>
    </section>
    <section class="card"><h2>Weakest words</h2>
      ${weak.length ? `<ul class="list">${weak.map(({ word, card }) => `<li><a href="#/word/${esc(word.id)}">
        <span class="li-main"><b>${esc(articled(word))}</b><span class="muted">${esc(word.en[0])} · ${esc(word.ru[0])}</span></span>
        <span class="tag">${card.lapses} lapses</span></a></li>`).join('')}</ul>` : '<p class="muted">Nothing yet — keep reviewing.</p>'}
    </section>`, { tab: 'stats' });
}

// -------------------------------------------------------------- settings

function renderSettings() {
  const s = S.settings;
  const seg = (key, opts) => `<div class="seg">${opts.map(([v, l]) =>
    `<button class="${s[key] === v ? 'on' : ''}" data-action="seg" data-key="${key}" data-val="${v}">${l}</button>`).join('')}</div>`;
  const voices = frenchVoices();
  setView(`
    <header class="top"><h1>Settings</h1><span></span></header>
    <section class="card">
      <h2>Translations shown</h2>${seg('lang', [['en', 'English'], ['ru', 'Русский'], ['both', 'Both']])}
    </section>
    <section class="card">
      <h2>Daily session</h2>
      <label class="field inline">New words per day <input type="number" min="0" max="100" data-setting="newLimit" value="${s.newLimit}"></label>
      <label class="field inline">Reviews per day <input type="number" min="0" max="500" data-setting="reviewLimit" value="${s.reviewLimit}"></label>
      <label class="field inline">"Know it" in sweep = next review in (days) <input type="number" min="3" max="365" data-setting="knowDays" value="${s.knowDays}"></label>
    </section>
    <section class="card">
      <h2>Audio</h2>
      <label class="field inline">Autoplay pronunciation <input type="checkbox" class="switch" data-setting="autoplay" ${s.autoplay ? 'checked' : ''}></label>
      ${voices.length ? `<label class="field">Voice <select data-setting="voiceURI"><option value="">Default French voice</option>${voices.map((v) =>
        `<option value="${esc(v.voiceURI)}" ${s.voiceURI === v.voiceURI ? 'selected' : ''}>${esc(v.name)} (${esc(v.lang)})</option>`).join('')}</select></label>`
        : `<p class="muted small">${canSpeak() ? 'No French voice found yet (it may load in a moment).' : 'Speech is not supported in this browser.'}</p>`}
      <label class="field">Speed <input type="range" min="0.6" max="1.2" step="0.05" data-setting="rate" value="${s.rate}"></label>
      <button class="btn" data-action="say" data-text="Bonjour ! On révise le vocabulaire ensemble ?">🔊 Test voice</button>
    </section>
    <section class="card">
      <h2>Appearance</h2>${seg('scheme', [['auto', 'Auto'], ['light', 'Light'], ['dark', 'Dark']])}
    </section>
    <section class="card">
      <h2>Backup</h2>
      <p class="muted small">Your progress lives only on this device. Export it regularly, and import it on another device to continue there.</p>
      <div class="row2">
        <button class="btn" data-action="export">Export progress</button>
        <label class="btn">Import<input type="file" accept="application/json,.json" data-action="import" hidden></label>
      </div>
    </section>
    <section class="card">
      <h2>Reset</h2>
      <button class="btn danger" data-action="reset-all">Reset all progress</button>
    </section>
    <p class="muted small center">${S.words.length} words · ${S.themes.length} themes · frequency data: Lexique 3.83 (CC BY-SA 4.0)</p>
  `, { tab: 'settings' });
}

async function doExport() {
  const data = await db.exportAll();
  const name = `french-vocab-backup-${dayKey()}.json`;
  const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
  const file = new File([blob], name, { type: 'application/json' });
  if (navigator.canShare?.({ files: [file] }) && isIOS()) {
    try {
      await navigator.share({ files: [file], title: 'French vocab backup' });
      return;
    } catch (e) {
      if (e.name === 'AbortError') return;
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

async function doImport(file) {
  const data = JSON.parse(await file.text());
  if (!confirm(`Replace progress on this device with the backup from ${data.exported || 'file'}?`)) return;
  await db.importAll(data);
  await loadState();
  toast(`Imported ${data.cards.length} cards`);
  route();
}

// ---------------------------------------------------------------- events

const actions = {
  say: (el) => say(el.dataset.text),
  start: () => { S.session = null; },
  end: () => { S.session = null; },
  extra: () => { startSession(5); location.hash = '#/session'; renderSession(); },
  quit: () => { S.session = null; location.hash = '#/'; },
  reveal: () => { S.session.cur.revealed = true; renderSession(); },
  dunno: () => {
    const cur = S.session.cur;
    const expected = cur.type === 'production' ? articled(cur.w)
      : cur.type === 'nominal' ? articled(cur.ex.target) : cur.ex.answer;
    answer('wrong', expected, null, '');
  },
  check: () => checkTypedAnswer(),
  pick: (el) => {
    const cur = S.session.cur;
    const o = cur.ex.options[+el.dataset.i];
    answer(o === cur.ex.answer ? 'correct' : 'wrong', cur.ex.answer, o);
  },
  rate: (el) => rate(+el.dataset.g),
  accent: (el) => {
    const inp = $('#answer');
    if (!inp) return;
    const s = inp.selectionStart ?? inp.value.length;
    const e = inp.selectionEnd ?? s;
    inp.value = inp.value.slice(0, s) + el.dataset.ch + inp.value.slice(e);
    inp.focus();
    inp.setSelectionRange(s + 1, s + 1);
  },
  'hide-tip': () => { S.installTipHidden = true; renderHome(); },
  'sweep-start': () => {
    const f = S.sweepFilter;
    const list = newWordOrder(sweepPool(f), f.theme).slice(0, +f.size).map((w) => w.id);
    S.sweep = { list, i: 0, history: [], results: { know: 0, unsure: 0, forgot: 0 }, peek: false };
    renderSweep();
  },
  sweep: (el) => sweepAnswer(el.dataset.v),
  'sweep-peek': () => { S.sweep.peek = true; renderSweep(); },
  'sweep-undo': () => sweepUndo().catch(showError),
  'sweep-again': () => { S.sweep = null; renderSweep(); },
  'sweep-end': () => { S.sweep = null; location.hash = '#/'; },
  more: () => { S.browse.limit += 200; renderBrowseList(); },
  back: () => history.back(),
  'mark-known': async (el) => {
    const id = el.dataset.id;
    const c = sweepCard(S.cards.get(id) || newCard(id), 'know', Date.now(), { knowDays: S.settings.knowDays });
    S.cards.set(id, c);
    await db.put('cards', c);
    toast('Marked as known');
    if (location.hash.startsWith('#/word')) renderWord(id);
  },
  'reset-word': async (el) => {
    const id = el.dataset.id;
    S.cards.delete(id);
    await db.del('cards', id);
    toast('Progress reset');
    if (location.hash.startsWith('#/word')) renderWord(id);
  },
  'delete-word': async (el) => {
    const id = el.dataset.id;
    if (!confirm('Delete this word?')) return;
    await db.del('custom', id);
    await db.del('cards', id);
    S.cards.delete(id);
    S.words = S.words.filter((w) => w.id !== id);
    S.byId.delete(id);
    location.hash = '#/browse';
  },
  seg: async (el) => {
    S.settings[el.dataset.key] = el.dataset.val;
    await saveSettings();
    renderSettings();
  },
  export: () => doExport().catch(showError),
  'reset-all': async () => {
    if (!confirm('Delete ALL progress on this device? Export a backup first if unsure.')) return;
    await db.resetProgress();
    S.cards.clear();
    S.log = [];
    toast('Progress reset');
  },
};

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el || el.tagName === 'SELECT' || el.tagName === 'INPUT') return;
  const fn = actions[el.dataset.action];
  if (!fn) return;
  if (el.tagName === 'BUTTON') e.preventDefault();
  Promise.resolve(fn(el)).catch(showError);
});

// Keep the text field focused when tapping accent buttons (iOS keyboard).
document.addEventListener('pointerdown', (e) => {
  if (e.target.closest('.acc')) e.preventDefault();
});

document.addEventListener('submit', (e) => {
  e.preventDefault();
  const f = e.target;
  if (f.dataset.form === 'typed') checkTypedAnswer();
  if (f.dataset.form === 'word') saveWordForm(f).catch(showError);
});

document.addEventListener('change', async (e) => {
  const el = e.target;
  if (el.dataset.action === 'focus') {
    S.settings.focusTheme = el.value;
    await saveSettings();
    renderHome();
  } else if (el.dataset.action === 'import') {
    if (el.files[0]) doImport(el.files[0]).catch(showError);
  } else if (el.dataset.action === 'pos') {
    el.form.dataset.pos = el.value;
  } else if (el.dataset.sweep) {
    S.sweepFilter[el.dataset.sweep] = el.value;
    renderSweepSetup();
  } else if (el.dataset.browse) {
    S.browse[el.dataset.browse] = el.value;
    S.browse.limit = 100;
    renderBrowseList();
  } else if (el.dataset.setting) {
    const k = el.dataset.setting;
    let v = el.type === 'checkbox' ? el.checked : el.value;
    if (typeof DEFAULTS[k] === 'number') v = Math.max(0, Number(v) || 0);
    S.settings[k] = v;
    await saveSettings();
  }
});

document.addEventListener('input', (e) => {
  if (e.target.dataset.browse === 'q') {
    S.browse.q = e.target.value;
    S.browse.limit = 100;
    renderBrowseList();
  }
});

// Chart: show the tapped bar's value (touch has no hover).
document.addEventListener('pointerover', (e) => {
  const g = e.target.closest?.('.hit');
  const tip = $('#chart-tip');
  if (g && tip) tip.textContent = g.dataset.label;
});

// Keyboard shortcuts (Mac): Space/Enter = show, 1–4 = answer/rate.
document.addEventListener('keydown', (e) => {
  if (!location.hash.startsWith('#/session') || !S.session?.cur) return;
  if (e.target.tagName === 'INPUT') return;
  const cur = S.session.cur;
  if ((e.key === ' ' || e.key === 'Enter') && !cur.revealed && cur.type === 'recognition') {
    e.preventDefault();
    actions.reveal();
  } else if (/^[1-4]$/.test(e.key)) {
    const n = +e.key;
    if (cur.revealed) rate(n);
    else if (cur.ex.options && n <= cur.ex.options.length) actions.pick({ dataset: { i: n - 1 } });
  }
});

// ---------------------------------------------------------------- router

function route() {
  const h = location.hash.replace(/^#\/?/, '');
  const [page, arg] = h.split('/');
  switch (page) {
    case 'session':
      if (!S.session) startSession();
      return renderSession();
    case 'sweep': return renderSweep();
    case 'browse': return renderBrowse();
    case 'word': return renderWord(decodeURIComponent(arg || ''));
    case 'add': return renderEdit(null);
    case 'edit': return renderEdit(decodeURIComponent(arg || ''));
    case 'stats': return renderStats();
    case 'settings': return renderSettings();
    default: return renderHome();
  }
}

window.addEventListener('hashchange', route);

// ------------------------------------------------------------------ boot

async function loadState() {
  const [cards, log, custom, settings] = await Promise.all([
    db.getAll('cards'), db.getAll('log'), db.getAll('custom'), db.get('kv', 'settings'),
  ]);
  S.cards = new Map(cards.map((c) => [c.id, c]));
  S.log = log;
  S.settings = { ...DEFAULTS, ...(settings || {}) };
  const builtIn = S.words.filter((w) => !w.custom);
  S.words = [...builtIn, ...custom];
  S.byId = new Map(S.words.map((w) => [w.id, w]));
  ensureCustomTheme();
  applyScheme();
}

function registerSW() {
  if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
  // Reload only when an update replaces a running worker,
  // not on the very first install.
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js').then((reg) => {
    reg.addEventListener('updatefound', () => {
      const nw = reg.installing;
      nw?.addEventListener('statechange', () => {
        if (nw.state === 'installed' && navigator.serviceWorker.controller) {
          const b = $('#update');
          b.hidden = false;
          b.onclick = () => nw.postMessage('skipWaiting');
        }
      });
    });
  }).catch((e) => console.warn('SW registration failed', e));
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloaded || !hadController) return;
    reloaded = true;
    location.reload();
  });
}

async function boot() {
  try {
    const { themes, words } = await loadWords();
    S.themes = themes;
    S.words = words;
    await loadState();
    navigator.storage?.persist?.();
    route();
  } catch (e) {
    $('#view').innerHTML = `<div class="card"><h2>Could not start</h2><p>${esc(e.message)}</p></div>`;
    console.error(e);
  }
  registerSW();
}

boot();
