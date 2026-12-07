// ============================================
// Event awards (Galactica): which awards there are and which competitions count for each.
// Used by the server (to work out the winners and check settings) and the admin panel.
// ============================================

export const DEFAULT_EVENT_NAME = 'Galactica 2k26';

/**
 * group: which competitions count — 'all', 'writing' (creative writing) or 'sports'.
 * category: only students of that class category ('' = every student).
 */
export const AWARDS = [
  { key: 'writing-junior', title: 'Literary Contributor Award', subtitle: 'Creative Writing — Junior', group: 'writing', category: 'Junior' },
  { key: 'writing-senior', title: 'Literary Contributor Award', subtitle: 'Creative Writing — Senior', group: 'writing', category: 'Senior' },
  { key: 'writing-subjunior', title: 'Literary Contributor Award', subtitle: 'Creative Writing — Sub-Junior', group: 'writing', category: 'Sub Junior' },
  { key: 'talent', title: 'HPS Talent Memento', subtitle: 'Highest points in the whole event', group: 'all', category: '' },
  { key: 'merit-senior', title: 'Category Toppers', subtitle: 'Merit Award — Senior', group: 'all', category: 'Senior' },
  { key: 'merit-junior', title: 'Category Toppers', subtitle: 'Merit Award — Junior', group: 'all', category: 'Junior' },
  { key: 'merit-subjunior', title: 'Category Toppers', subtitle: 'Merit Award — Sub-Junior', group: 'all', category: 'Sub Junior' },
  { key: 'sports', title: 'Sports Excellence Award', subtitle: 'Athletic Honour', group: 'sports', category: '' },
];

export const GROUPS = {
  writing: { name: 'Creative Writing', text: 'Competitions that count for the Literary Contributor Awards.' },
  sports: { name: 'Sports', text: 'Competitions that count for the Sports Excellence Award.' },
};

// Suggested until the admin picks the competitions by hand.
const WRITING_WORDS = /\b(poem\w*|poetry|essays?|story|stories|captions?|news ?report\w*|report writing|creative writing|articles?|letter writing|slogans?|composition)\b/i;
const NOT_WRITING = /handwriting|reading|drawing|painting/i;

/** Whether a competition belongs to a group when the admin has not chosen the list. */
export function autoInGroup(group, comp) {
  if (group === 'sports') return comp.type === 'Sports';
  if (group === 'writing') return WRITING_WORDS.test(comp.name || '') && !NOT_WRITING.test(comp.name || '');
  return true;
}

const cleanIds = (ids) => (Array.isArray(ids)
  ? [...new Set(ids.filter((id) => typeof id === 'string' && /^[\w-]{1,64}$/.test(id)))].slice(0, 500)
  : null);

/** Stored or submitted settings → safe settings. A group's ids of null means "suggest automatically". */
export function normalizeAwardSettings(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const name = typeof src.event_name === 'string' ? src.event_name.trim().slice(0, 60) : '';
  return {
    event_name: name || DEFAULT_EVENT_NAME,
    writing_ids: cleanIds(src.writing_ids),
    sports_ids: cleanIds(src.sports_ids),
  };
}
