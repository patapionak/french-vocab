// Load built-in theme files listed in data/index.json.

export async function loadIndex() {
  const res = await fetch('data/index.json');
  if (!res.ok) throw new Error('Cannot load data/index.json');
  return res.json();
}

export async function loadWords() {
  const index = await loadIndex();
  const files = await Promise.all(index.themes.map(async (t) => {
    const res = await fetch(`data/themes/${t.file}`);
    if (!res.ok) throw new Error(`Cannot load ${t.file}`);
    return res.json();
  }));
  const themes = [];
  const words = [];
  for (const f of files) {
    themes.push({ id: f.theme, en: f.theme_en, ru: f.theme_ru, level: f.level });
    for (const w of f.words) {
      words.push({ ...w, level: w.level || f.level, theme: w.theme || f.theme });
    }
  }
  return { themes, words };
}

export const CUSTOM_THEME = { id: 'mes-mots', en: 'My words', ru: 'Мои слова' };
