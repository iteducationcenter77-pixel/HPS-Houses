// ============================================
// Event awards: worked out live from the results entered, so they change as results come in.
// ============================================

import { AWARDS, GROUPS, autoInGroup, normalizeAwardSettings } from '../shared/awards.js';
import { categoryOf } from '../shared/categories.js';

const isHouseEntry = (e) => e.house_entry || String(e.student_id || '').startsWith('house:');

/** Points first; a tie goes to more 1st places, then 2nd, then 3rd. */
const compare = (a, b) => b.points - a.points || b.firsts - a.firsts || b.seconds - a.seconds || b.thirds - a.thirds;
const sameScore = (a, b) => compare(a, b) === 0;

function tieNote(top, next) {
  if (!next || next.points !== top.points) return '';
  if (top.firsts !== next.firsts) return `Tied on ${top.points} points — decided by more 1st places`;
  if (top.seconds !== next.seconds) return `Tied on ${top.points} points and 1st places — decided by more 2nd places`;
  return `Tied on ${top.points} points and 1st/2nd places — decided by more 3rd places`;
}

export async function computeAwards(db) {
  const [settingsDoc, comps, entries, students, houses, adjustments] = await Promise.all([
    db.collection('admin_settings').findOne({ _id: 'awards' }),
    db.collection('competitions').find({}, { projection: { name: 1, type: 1, status: 1, competition_date: 1 } }).sort({ competition_date: 1, name: 1 }).toArray(),
    db.collection('participation').find().toArray(),
    db.collection('students').find({}, { projection: { name: 1, class: 1, chest_number: 1, house_id: 1, photo_url: 1 } }).toArray(),
    db.collection('houses').find().toArray(),
    db.collection('point_adjustments').find({}, { projection: { house_id: 1, points: 1 } }).toArray(),
  ]);
  const settings = normalizeAwardSettings(settingsDoc?.settings);
  const compById = new Map(comps.map((c) => [c._id, c]));
  const studentById = new Map(students.map((s) => [s._id, s]));
  const houseById = new Map(houses.map((h) => [h._id, h]));
  const resultCount = new Map();
  for (const e of entries) resultCount.set(e.competition_id, (resultCount.get(e.competition_id) || 0) + 1);

  // Which competitions count for each group (the admin's list, or the suggestion).
  const groupIds = {};
  for (const g of Object.keys(GROUPS)) {
    const chosen = settings[`${g}_ids`];
    groupIds[g] = new Set(chosen ?? comps.filter((c) => autoInGroup(g, c)).map((c) => c._id));
  }

  // ── House champion ──
  const housePts = new Map();
  const bump = (id, key, n) => {
    const h = housePts.get(id) || { competitions: 0, bonus: 0, penalty: 0 };
    h[key] += n;
    housePts.set(id, h);
  };
  for (const e of entries) bump(e.house_id, 'competitions', Number(e.points_earned) || 0);
  for (const a of adjustments) bump(a.house_id, a.points > 0 ? 'bonus' : 'penalty', Number(a.points) || 0);
  const standings = houses.map((h) => {
    const p = housePts.get(h._id) || { competitions: 0, bonus: 0, penalty: 0 };
    return { id: h._id, name: h.name, color_hex: h.color_hex, logo_url: h.logo_url || '', motto: h.motto || '', ...p, total: p.competitions + p.bonus + p.penalty };
  }).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  const champions = standings.filter((h) => standings[0] && h.total === standings[0].total && h.total > 0);

  // ── Student awards ──
  const studentEntries = entries.filter((e) => !isHouseEntry(e) && compById.has(e.competition_id));
  const awards = AWARDS.map((award) => {
    const scores = new Map();
    for (const e of studentEntries) {
      if (award.group !== 'all' && !groupIds[award.group].has(e.competition_id)) continue;
      const s = studentById.get(e.student_id);
      // A student's category comes from their class; the entry's category is the fallback.
      const cat = categoryOf(s?.class) || (e.category !== 'General' ? e.category : '') || '';
      if (award.category && cat !== award.category) continue;
      const pts = Number(e.points_earned) || 0;
      let row = scores.get(e.student_id);
      if (!row) {
        const house = houseById.get(s?.house_id || e.house_id);
        row = {
          id: e.student_id, name: s?.name || 'Unknown student', class: s?.class || '', chest_number: s?.chest_number || '',
          photo_url: s?.photo_url || '', category: cat, house: house?.name || '', house_color: house?.color_hex || '',
          points: 0, firsts: 0, seconds: 0, thirds: 0, entries: [],
        };
        scores.set(e.student_id, row);
      }
      row.points += pts;
      const pos = Number(e.position);
      if (pos === 1) row.firsts += 1;
      if (pos === 2) row.seconds += 1;
      if (pos === 3) row.thirds += 1;
      const comp = compById.get(e.competition_id);
      row.entries.push({ competition: comp.name, type: comp.type || '', date: comp.competition_date || '', position: pos, points: pts, category: e.category || '' });
    }
    const ranked = [...scores.values()].filter((r) => r.points > 0).sort(compare);
    ranked.forEach((r) => r.entries.sort((a, b) => b.points - a.points || a.position - b.position));
    const winners = ranked.length ? ranked.filter((r) => sameScore(r, ranked[0])) : [];
    const rest = ranked.slice(winners.length);
    const counted = award.group === 'all' ? comps : comps.filter((c) => groupIds[award.group].has(c._id));
    return {
      ...award,
      winners,
      joint: winners.length > 1,
      tie_note: winners.length === 1 ? tieNote(winners[0], rest[0]) : winners.length > 1 ? `Joint winners — level on ${winners[0].points} points and on 1st, 2nd and 3rd places` : '',
      runners_up: rest.slice(0, 4),
      students_counted: ranked.length,
      competitions_counted: counted.length,
      competitions_waiting: counted.filter((c) => !resultCount.get(c._id)).map((c) => c.name),
    };
  });

  const waiting = comps.filter((c) => !resultCount.get(c._id));
  return {
    settings,
    event_name: settings.event_name,
    progress: { total: comps.length, with_results: comps.length - waiting.length, waiting: waiting.map((c) => ({ name: c.name, type: c.type || '', status: c.status })) },
    houses: { standings, champions },
    awards,
    groups: Object.fromEntries(Object.entries(GROUPS).map(([g, info]) => [g, {
      ...info,
      automatic: settings[`${g}_ids`] === null,
      competitions: comps.map((c) => ({ id: c._id, name: c.name, type: c.type || '', results: resultCount.get(c._id) || 0, counted: groupIds[g].has(c._id), suggested: autoInGroup(g, c) })),
    }])),
    updated_at: new Date().toISOString(),
  };
}
