// Single source of truth for the word-file schema.
// Used by validate.mjs (and its tests). Keep in sync with README.

export const POS = ['noun', 'verb', 'adj', 'adv', 'connector', 'expression'];
export const LEVELS = ['B1', 'B2'];
export const ARTICLES = ['le', 'la', "l'", 'les'];
export const GENDERS = ['m', 'f'];
export const AUXILIARIES = ['avoir', 'être'];
export const REGISTERS = ['familier', 'soutenu'];
export const IRREGULAR_KEYS = ['present', 'futur_stem', 'subj_stem'];

// Optional, for connectors: what the connector does.
export const CONNECTOR_CATEGORIES = [
  'cause', 'conséquence', 'opposition', 'concession', 'but',
  'addition', 'reformulation', 'conclusion', 'temps',
  'illustration', 'hypothèse', 'condition', 'comparaison',
];

export const FILE_KEYS = ['theme', 'theme_en', 'theme_ru', 'level', 'version', 'words'];

export const COMMON_KEYS = [
  'id', 'fr', 'pos', 'level', 'en', 'ru',
  'example_fr', 'example_en', 'example_ru',
  'note', 'register', 'related', 'theme', 'frequency_rank',
];

export const POS_KEYS = {
  noun: ['article', 'gender', 'plural', 'feminine'],
  verb: ['auxiliary', 'past_participle', 'irregular', 'pattern'],
  adj: ['feminine'],
  adv: [],
  connector: ['category', 'pattern'],
  expression: ['pattern'],
};

export const ID_RE = /^[a-z]{2,6}-\d{3,4}$/;
export const CYRILLIC_RE = /[Ѐ-ӿ]/;
export const VOWEL_START_RE = /^[aeiouyhàâäéèêëîïôöùûüœæ]/i;
export const LEADING_ARTICLE_RE = /^(le|la|les|un|une|des) /i;
