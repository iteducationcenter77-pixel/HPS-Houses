// ============================================
// Admin → Awards: the house champion and the event awards, worked out live from the results.
// Only admins see this page, so the winners can be checked before they are announced.
// ============================================

import { api } from './api.js';
import { showToast, escapeHtml as esc } from './utils.js';
import { imageUrl } from '../site/util.js';

const hex = (c) => (/^#[0-9a-f]{6}$/i.test(c || '') ? c : '#e9b949');
const initials = (name) => String(name || '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
const ordinal = (n) => (n === 1 ? '1st' : n === 2 ? '2nd' : n === 3 ? '3rd' : n ? `${n}th` : '—');
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const places = (r) => [r.firsts && `${r.firsts} × 1st`, r.seconds && `${r.seconds} × 2nd`, r.thirds && `${r.thirds} × 3rd`].filter(Boolean).join(' · ');
const classHouse = (r) => [r.class && `Class ${r.class}`, r.house].filter(Boolean).join(' · ');

// The order the awards are shown in: sections, and Senior → Junior → Sub-Junior inside each.
const SECTIONS = [
  { title: 'Literary Contributor Award', note: 'Creative Writing', keys: ['writing-senior', 'writing-junior', 'writing-subjunior'] },
  { title: 'HPS Talent Memento', note: 'Highest points in the whole event', keys: ['talent'] },
  { title: 'Category Toppers', note: 'Merit Award', keys: ['merit-senior', 'merit-junior', 'merit-subjunior'] },
  { title: 'Sports Excellence Award', note: 'Athletic Honour', keys: ['sports'] },
];
const LABELS = { 'Sub Junior': 'Sub-Junior', Junior: 'Junior', Senior: 'Senior' };
const labelOf = (a) => (a.category ? LABELS[a.category] : 'All students');

let data = null;
let draft = null; // { event_name, writing_ids, sports_ids } while the admin edits which competitions count

export async function renderAwardsPage(container) {
  container.innerHTML = '<div class="spinner"></div>';
  try {
    data = await api('awards.get');
  } catch (err) {
    container.innerHTML = `<div class="empty-state"><p>${esc(err.message || 'Could not work out the awards')}</p></div>`;
    return;
  }
  draft = null;
  draw(container);

  container.onclick = async (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.id === 'aw-refresh') { renderAwardsPage(container); return; }
    if (t.id === 'aw-print') { window.print(); return; }
    if (t.dataset.auto) {
      draftOf()[`${t.dataset.auto}_ids`] = null;
      drawSettings(container);
      return;
    }
    if (t.id === 'aw-save') {
      t.disabled = true;
      try {
        data = await api('awards.settings', { settings: draftOf() });
        draft = null;
        draw(container, { settingsOpen: true });
        showToast('Saved — the awards are worked out again', 'success');
      } catch (err) {
        showToast(err.message || 'Could not save', 'error');
        t.disabled = false;
      }
    }
  };
  container.onchange = (e) => {
    const box = e.target.closest('[data-group]');
    if (box) {
      const g = box.dataset.group;
      const d = draftOf();
      const ids = new Set(d[`${g}_ids`] ?? data.groups[g].competitions.filter((c) => c.counted).map((c) => c.id));
      if (box.checked) ids.add(box.value); else ids.delete(box.value);
      d[`${g}_ids`] = [...ids];
      drawSettings(container);
      return;
    }
    if (e.target.id === 'aw-event') { draftOf().event_name = e.target.value; markDirty(container); }
  };
}

const draftOf = () => {
  if (!draft) draft = { ...data.settings };
  return draft;
};

function markDirty(container) {
  const btn = container.querySelector('#aw-save');
  if (btn) { btn.disabled = false; btn.textContent = 'Save changes'; }
}

const crest = (h, cls = '') => `<span class="aw-crest ${cls}" style="--hc:${hex(h.color_hex)}">${imageUrl(h.logo_url) ? `<img src="${esc(imageUrl(h.logo_url))}" alt="">` : esc((h.name || '?')[0])}</span>`;

function winnerLine(w) {
  const photo = imageUrl(w.photo_url);
  return `
    <span class="aw-person">
      <span class="aw-av" style="--hc:${hex(w.house_color)}">${photo ? `<img src="${esc(photo)}" alt="">` : esc(initials(w.name))}</span>
      <span class="aw-who"><strong>${esc(w.name)}</strong><small>${esc(classHouse(w))}</small></span>
    </span>`;
}

function breakdown(a, w, alsoWins) {
  const other = (alsoWins.get(w.id) || []).filter((k) => k !== a.key).map((k) => {
    const x = data.awards.find((y) => y.key === k);
    return `${x.title} (${labelOf(x)})`;
  });
  return `
    <div class="aw-detail">
      <p class="aw-detail-head"><strong>${esc(w.name)}</strong>${w.chest_number ? ` · Chest No. ${esc(w.chest_number)}` : ''}${places(w) ? ` · ${places(w)}` : ''}</p>
      ${other.length ? `<p class="aw-flag">Also wins: ${esc(other.join(', '))}</p>` : ''}
      <table class="aw-points"><tbody>${w.entries.map((e) => `<tr><td>${esc(e.competition)}</td><td>${ordinal(e.position)}</td><td>+${e.points}</td></tr>`).join('')}</tbody>
        <tfoot><tr><td>Total</td><td></td><td>${w.points}</td></tr></tfoot></table>
    </div>`;
}

function awardRow(a, alsoWins) {
  const top = a.winners[0];
  if (!top) {
    return `<div class="aw-row is-empty"><div class="aw-row-main"><span class="aw-label">${esc(labelOf(a))}</span><span class="aw-muted">No points yet</span></div></div>`;
  }
  return `
    <details class="aw-row">
      <summary class="aw-row-main">
        <span class="aw-label">${esc(labelOf(a))}${a.joint ? '<em>Joint</em>' : ''}</span>
        <span class="aw-winners">${a.winners.map(winnerLine).join('')}</span>
        <span class="aw-score"><b>${top.points}</b><small>pts</small></span>
        <span class="aw-chev" aria-hidden="true"></span>
      </summary>
      <div class="aw-row-body">
        ${a.joint ? '<p class="aw-tag">Joint winners — level on points and on 1st, 2nd and 3rd places.</p>' : a.tie_note ? `<p class="aw-tag">${esc(a.tie_note)}.</p>` : ''}
        ${a.winners.map((w) => breakdown(a, w, alsoWins)).join('')}
        ${a.runners_up.length ? `
          <div class="aw-next">
            <p>Next in line</p>
            <ol>${a.runners_up.map((r) => `<li><span>${esc(r.name)} <small>${esc(classHouse(r))}</small></span><b>${r.points}</b></li>`).join('')}</ol>
          </div>` : ''}
        ${a.competitions_waiting.length ? `<p class="aw-muted">${plural(a.competitions_waiting.length, 'competition')} counted here still without results.</p>` : ''}
      </div>
    </details>`;
}

function draw(container, { settingsOpen = false } = {}) {
  const { houses, progress, awards } = data;
  const top = houses.standings[0];
  const second = houses.standings[1];
  const champ = houses.champions;
  const allIn = progress.with_results === progress.total;
  const lead = top && second ? top.total - second.total : 0;

  // Students who win more than one award (shown in their details, so it can be decided whether that is wanted).
  const alsoWins = new Map();
  for (const a of awards) for (const w of a.winners) alsoWins.set(w.id, [...(alsoWins.get(w.id) || []), a.key]);
  const byKey = new Map(awards.map((a) => [a.key, a]));

  container.innerHTML = `
    <div class="aw">
      <div class="aw-bar">
        <p class="aw-status${allIn ? ' is-done' : ''}"><span class="aw-dot"></span>
          <span>${allIn ? 'All results are in — these are the final winners' : `Live · ${progress.with_results} of ${progress.total} competitions have results · <em>provisional</em>`}</span></p>
        <div class="aw-actions">
          <button type="button" class="aw-btn" id="aw-refresh">Refresh</button>
          <button type="button" class="aw-btn" id="aw-print">Print</button>
        </div>
      </div>
      <div class="aw-meter"><i style="width:${progress.total ? (progress.with_results / progress.total) * 100 : 0}%"></i></div>

      <section class="aw-hero" style="--hc:${hex(top?.color_hex)}">
        <div class="aw-hero-main">
          <p class="aw-kicker">House Champion · ${esc(data.event_name)}</p>
          ${champ.length > 1 ? `
            <h2 class="aw-champ">${champ.map((h) => esc(h.name)).join(' & ')}</h2>
            <p class="aw-sub">Joint champions, level on <b>${top.total}</b> points</p>`
          : top ? `
            <div class="aw-champ-row">${crest(top, 'aw-crest--lg')}<h2 class="aw-champ">${esc(top.name)}</h2></div>
            <p class="aw-sub"><b>${top.total}</b> points${second ? ` · ${lead ? `${lead} ahead of ${esc(second.name)}` : `level with ${esc(second.name)}`}` : ''}</p>
            ${second && lead <= 20 && !allIn ? '<p class="aw-warn">Close race — the remaining results can still change this.</p>' : ''}` : '<h2 class="aw-champ">No houses yet</h2>'}
        </div>
        <ol class="aw-houses">${houses.standings.map((h, i) => `
          <li style="--hc:${hex(h.color_hex)}">
            <span class="aw-rank">${i + 1}</span>
            ${crest(h, 'aw-crest--sm')}
            <span class="aw-house"><strong>${esc(h.name)}</strong>
              <small>${h.competitions} from results${h.bonus ? ` · +${h.bonus} bonus` : ''}${h.penalty ? ` · −${Math.abs(h.penalty)} penalty` : ''}</small></span>
            <b class="aw-total">${h.total}</b>
          </li>`).join('')}</ol>
      </section>

      ${SECTIONS.map((s) => `
        <section class="aw-section">
          <header><h3>${esc(s.title)}</h3><p>${esc(s.note)}</p></header>
          <div class="aw-list">${s.keys.map((k) => byKey.get(k)).filter(Boolean).map((a) => awardRow(a, alsoWins)).join('')}</div>
        </section>`).join('')}

      <p class="aw-hint">Click an award to see how the points were earned. Same points? The student with more 1st places wins, then more 2nd, then more 3rd.</p>

      ${allIn ? '' : `
        <details class="aw-fold">
          <summary>Waiting for results <span>${progress.waiting.length}</span></summary>
          <div class="aw-waiting">${progress.waiting.map((c) => `<span>${esc(c.name)}</span>`).join('')}</div>
        </details>`}

      <details class="aw-fold"${settingsOpen ? ' open' : ''}>
        <summary>Which competitions count</summary>
        <div class="aw-settings" id="aw-settings"></div>
      </details>
    </div>`;
  drawSettings(container);
}

function drawSettings(container) {
  const box = container.querySelector('#aw-settings');
  if (!box) return;
  const d = draft || data.settings;
  const dirty = Boolean(draft) && JSON.stringify(draft) !== JSON.stringify(data.settings);
  const group = (g) => {
    const info = data.groups[g];
    const chosen = d[`${g}_ids`];
    const counted = (c) => (chosen ? chosen.includes(c.id) : c.suggested);
    const list = [...info.competitions].sort((a, b) => Number(counted(b)) - Number(counted(a)) || a.name.localeCompare(b.name));
    return `
      <div class="aw-group">
        <div class="aw-group-head">
          <h4>${esc(info.name)} <span>${list.filter(counted).length} counted</span></h4>
          ${chosen ? `<button type="button" class="aw-link" data-auto="${g}">Back to automatic</button>` : '<span class="aw-auto">Automatic</span>'}
        </div>
        <p>${g === 'sports' ? 'Automatically: every competition of type Sports.' : 'Automatically: every writing competition — poem, essay, story, caption, handwriting, news reporting, newspaper.'}</p>
        <ul>${list.map((c) => `
          <li><label><input type="checkbox" data-group="${g}" value="${esc(c.id)}"${counted(c) ? ' checked' : ''}>
            <span>${esc(c.name)}</span>${c.results ? '' : '<small>no results yet</small>'}</label></li>`).join('')}</ul>
      </div>`;
  };
  box.innerHTML = `
    <p class="aw-muted">Tick or untick to change what counts for Creative Writing and Sports. The Talent Memento and Category Toppers always count every competition.</p>
    <div class="form-group aw-event">
      <label class="form-label" for="aw-event">Event name</label>
      <input class="form-input" id="aw-event" maxlength="60" value="${esc(d.event_name)}">
    </div>
    <div class="aw-groups">${group('writing')}${group('sports')}</div>
    <button type="button" class="btn btn-primary" id="aw-save"${dirty ? '' : ' disabled'}>${dirty ? 'Save changes' : 'Saved'}</button>`;
}
