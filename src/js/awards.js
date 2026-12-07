// ============================================
// Admin → Awards: the house champion and the event awards, worked out live from the results.
// Only admins see this page, so the winners can be checked before they are announced.
// ============================================

import { api } from './api.js';
import { showToast, escapeHtml as esc } from './utils.js';
import { imageUrl } from '../site/util.js';

const hex = (c) => (/^#[0-9a-f]{6}$/i.test(c || '') ? c : '#e9b949');
const initials = (name) => String(name || '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
const ordinal = (n) => (n === 1 ? '1st' : n === 2 ? '2nd' : n === 3 ? '3rd' : `${n}th`);
const signed = (n) => (n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : '0');
const medals = (r) => [r.firsts && `<span class="aw-m aw-m--1" title="1st places">${r.firsts}</span>`, r.seconds && `<span class="aw-m aw-m--2" title="2nd places">${r.seconds}</span>`, r.thirds && `<span class="aw-m aw-m--3" title="3rd places">${r.thirds}</span>`].filter(Boolean).join('');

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
        draw(container);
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
  if (btn) { btn.disabled = false; btn.textContent = 'Save and work out again •'; }
}

function person(w, { big = false } = {}) {
  const photo = imageUrl(w.photo_url);
  return `
    <div class="aw-person${big ? ' aw-person--big' : ''}" style="--hc:${hex(w.house_color)}">
      <span class="aw-avatar">${photo ? `<img src="${esc(photo)}" alt="">` : esc(initials(w.name))}</span>
      <span class="aw-who">
        <strong>${esc(w.name)}</strong>
        <small>${esc([w.class ? `Class ${w.class}` : '', w.chest_number ? `Chest No. ${w.chest_number}` : ''].filter(Boolean).join(' · '))}</small>
        <em><i></i>${esc(w.house || 'No house')}</em>
      </span>
      <span class="aw-pts"><b>${w.points}</b><small>points</small><span class="aw-medals">${medals(w)}</span></span>
    </div>`;
}

function breakdown(w) {
  return `
    <details class="aw-how">
      <summary>How ${esc(w.name)} earned ${w.points} points · ${w.entries.length} result${w.entries.length === 1 ? '' : 's'}</summary>
      <table>
        <tbody>${w.entries.map((e) => `<tr><td>${esc(e.competition)}</td><td>${esc(e.category)}</td><td>${e.position ? ordinal(e.position) : '—'}</td><td>+${e.points}</td></tr>`).join('')}</tbody>
      </table>
    </details>`;
}

function awardCard(a, alsoWins) {
  const pending = a.competitions_waiting.length;
  return `
    <article class="aw-card${a.winners.length ? '' : ' is-empty'}">
      <header>
        <p>${esc(a.title)}</p>
        <h3>${esc(a.subtitle)}</h3>
      </header>
      ${a.winners.length ? `
        <div class="aw-winners">${a.winners.map((w) => person(w, { big: true })).join('')}</div>
        ${a.tie_note ? `<p class="aw-note${a.joint ? ' is-joint' : ''}">${esc(a.tie_note)}</p>` : ''}
        ${a.winners.map((w) => (alsoWins.get(w.id)?.filter((x) => x !== a.key).length ? `<p class="aw-also">${esc(w.name)} also wins: ${esc(alsoWins.get(w.id).filter((x) => x !== a.key).map((k) => data.awards.find((y) => y.key === k).subtitle).join(', '))}</p>` : '')).join('')}
        ${a.winners.map(breakdown).join('')}
        ${a.runners_up.length ? `
          <div class="aw-next">
            <p>Next in line</p>
            <ol start="${a.winners.length + 1}">${a.runners_up.map((r) => `<li style="--hc:${hex(r.house_color)}"><span><strong>${esc(r.name)}</strong><small>${esc([r.class && `Class ${r.class}`, r.house].filter(Boolean).join(' · '))}</small></span><span class="aw-medals">${medals(r)}</span><b>${r.points}</b></li>`).join('')}</ol>
          </div>` : ''}` : '<p class="aw-none">No points yet in these competitions.</p>'}
      <footer>${a.students_counted} student${a.students_counted === 1 ? '' : 's'} scored · ${a.competitions_counted} competition${a.competitions_counted === 1 ? '' : 's'} counted${pending ? ` · <span class="aw-wait">${pending} still without results</span>` : ''}</footer>
    </article>`;
}

function draw(container) {
  const { houses, progress, awards } = data;
  const top = houses.standings[0];
  const second = houses.standings[1];
  const champ = houses.champions;
  const allIn = progress.with_results === progress.total;
  const crest = (h) => (imageUrl(h.logo_url) ? `<img src="${esc(imageUrl(h.logo_url))}" alt="">` : `<b>${esc((h.name || '?')[0])}</b>`);

  // Students who win more than one award (shown on each card so it can be decided whether that is wanted).
  const alsoWins = new Map();
  for (const a of awards) for (const w of a.winners) alsoWins.set(w.id, [...(alsoWins.get(w.id) || []), a.key]);

  container.innerHTML = `
    <div class="aw-top">
      <p class="aw-lead">Worked out from the results entered so far — it changes by itself as more results come in. <strong>Only admins can see this page.</strong></p>
      <div class="aw-actions">
        <button type="button" class="btn btn-secondary btn-sm" id="aw-refresh">↻ Refresh</button>
        <button type="button" class="btn btn-secondary btn-sm" id="aw-print">Print / PDF</button>
      </div>
    </div>

    <div class="aw-progress${allIn ? ' is-done' : ''}">
      <div class="aw-progress-bar"><i style="width:${progress.total ? (progress.with_results / progress.total) * 100 : 0}%"></i></div>
      <p><strong>${progress.with_results} of ${progress.total}</strong> competitions have results.
        ${allIn ? 'All results are in — the winners below are final unless results change.' : `<span>These winners are <b>provisional</b> until the rest are entered:</span>`}</p>
      ${allIn ? '' : `<div class="aw-waiting">${progress.waiting.map((c) => `<span>${esc(c.name)}</span>`).join('')}</div>`}
    </div>

    <section class="aw-champion" style="--hc:${hex(top?.color_hex)}">
      <div class="aw-champ-main">
        <p class="aw-kicker">House Champion · ${esc(data.event_name)}</p>
        ${champ.length > 1 ? `
          <h2>Joint champions</h2>
          <div class="aw-champ-joint">${champ.map((h) => `<span class="aw-crest" style="--hc:${hex(h.color_hex)}">${crest(h)}</span><strong>${esc(h.name)}</strong>`).join('')}</div>
          <p class="aw-champ-meta">Level on ${top.total} points</p>`
        : top ? `
          <div class="aw-champ-name"><span class="aw-crest aw-crest--lg">${crest(top)}</span><div><h2>${esc(top.name)}</h2>${top.motto ? `<p class="aw-motto">${esc(top.motto)}</p>` : ''}</div></div>
          <p class="aw-champ-meta"><b>${top.total}</b> points${second ? ` · ${top.total - second.total === 0 ? 'level with' : `ahead of ${esc(second.name)} by <b>${top.total - second.total}</b>`}` : ''}</p>
          ${second && top.total - second.total <= 20 && !allIn ? '<p class="aw-close">Very close — the remaining results can still change the champion.</p>' : ''}` : '<h2>No houses yet</h2>'}
      </div>
      <table class="aw-standings">
        <thead><tr><th></th><th>House</th><th>Competitions</th><th>Bonus</th><th>Penalty</th><th>Total</th></tr></thead>
        <tbody>${houses.standings.map((h, i) => `
          <tr style="--hc:${hex(h.color_hex)}">
            <td class="aw-rank">${i + 1}</td>
            <td><span class="aw-house"><span class="aw-crest aw-crest--sm">${crest(h)}</span>${esc(h.name)}</span></td>
            <td>${h.competitions}</td>
            <td class="is-bonus">${h.bonus ? signed(h.bonus) : '—'}</td>
            <td class="is-penalty">${h.penalty ? signed(h.penalty) : '—'}</td>
            <td class="aw-total">${h.total}</td>
          </tr>`).join('')}</tbody>
      </table>
    </section>

    <div class="aw-grid">${awards.map((a) => awardCard(a, alsoWins)).join('')}</div>

    <section class="aw-settings" id="aw-settings"></section>`;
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
          ${chosen ? `<button type="button" class="se-text-btn" data-auto="${g}">Use the automatic list</button>` : '<span class="aw-auto">Automatic</span>'}
        </div>
        <p>${esc(info.text)} ${g === 'sports' ? 'Automatically: every competition of type Sports.' : 'Automatically: every writing competition (poem, essay, story, caption, handwriting, news reporting, newspaper…).'}</p>
        <ul>${list.map((c) => `
          <li><label><input type="checkbox" data-group="${g}" value="${esc(c.id)}"${counted(c) ? ' checked' : ''}>
            <span>${esc(c.name)}</span><small>${esc(c.type)}${c.results ? '' : ' · no results yet'}</small></label></li>`).join('')}</ul>
      </div>`;
  };
  box.innerHTML = `
    <header>
      <h3>Which competitions count</h3>
      <p>Tick or untick competitions to change which ones count for the Creative Writing and Sports awards. The Talent Memento and Category Toppers always count every competition.</p>
    </header>
    <div class="form-group aw-event">
      <label class="form-label" for="aw-event">Event name</label>
      <input class="form-input" id="aw-event" maxlength="60" value="${esc(d.event_name)}">
    </div>
    <div class="aw-groups">${group('writing')}${group('sports')}</div>
    <button type="button" class="btn btn-primary" id="aw-save"${dirty ? '' : ' disabled'}>${dirty ? 'Save and work out again •' : 'Saved'}</button>`;
}
