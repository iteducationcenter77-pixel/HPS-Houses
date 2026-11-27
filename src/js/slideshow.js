// ============================================
// Admin → Slideshow: controls the corridor notice screen at /slide
// ============================================

import { api } from './api.js';
import { showToast, escapeHtml } from './utils.js';
import { SLIDE_TYPES, TRANSITIONS, COUNTDOWN_CHOICES, DEFAULT_COUNTDOWN_LABEL, DEFAULT_SLIDESHOW, RESULT_COUNTS, MAX_CHOSEN_RESULTS, normalizeSlideshow } from '../../shared/slideshow.js';

const typeOf = (key) => SLIDE_TYPES.find((t) => t.key === key);
const duration = (s) => (s >= 60 ? `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ''}` : `${s} s`);
const SCREEN_URL = `${location.origin}/slide`;

let dirty = false;
export const hasUnsavedSlideshowChanges = () => dirty;

export async function renderSlideshowPage(container) {
  container.innerHTML = '<div class="spinner"></div>';
  let settings;
  let choices = []; // competitions to pick from for the Latest results slide
  try {
    const [saved, comps] = await Promise.all([api('slideshow.get'), api('slideshow.choices').catch(() => [])]);
    settings = normalizeSlideshow(saved);
    choices = comps;
  } catch (err) {
    container.innerHTML = `<div class="empty-state"><p>${escapeHtml(err.message || 'Could not load the slideshow settings')}</p></div>`;
    return;
  }
  dirty = false;

  container.innerHTML = `
    <div class="ss-intro">
      <div>
        <h2>Corridor notice screen</h2>
        <p>Open <strong>${escapeHtml(SCREEN_URL.replace(/^https?:\/\//, ''))}</strong> in the TV’s browser and press <strong>F</strong> for full screen. It plays the slides below on a loop with live school data. Changes you save here reach the screen within 30 seconds — nobody needs to touch the TV.</p>
      </div>
      <div class="ss-intro-actions">
        <a class="btn btn-primary" href="/slide" target="_blank" rel="noopener">Open the screen ↗</a>
        <button type="button" class="btn btn-secondary" id="ss-copy">Copy link</button>
      </div>
    </div>

    <div class="ss-grid">
      <section class="ss-list-wrap">
        <div class="ss-list-head">
          <h3>Slides</h3>
          <span id="ss-loop"></span>
        </div>
        <p class="ss-help">Switch slides on or off, set how long each stays, and change the order with the arrows. Turn on just one slide to keep a single page on the screen. A <strong>countdown</strong> counts down on its slide; a few seconds before the end the screen jumps to that slide, counts 10 … 1, then loads the latest data and animates the change — perfect for house points.</p>
        <ol class="ss-list" id="ss-list"></ol>
      </section>

      <aside class="ss-side">
        <div class="ss-card">
          <h3>Look</h3>
          <div class="form-group">
            <label class="form-label" for="ss-transition">Change between slides</label>
            <select class="form-select" id="ss-transition">
              ${TRANSITIONS.map((t) => `<option value="${t.key}">${escapeHtml(t.name)}</option>`).join('')}
            </select>
          </div>
          <label class="ss-check"><input type="checkbox" id="ss-clock"> Show the clock and date</label>
          <label class="ss-check"><input type="checkbox" id="ss-ticker"> Show the notice ticker at the bottom</label>
        </div>
        <div class="ss-card">
          <h3>Quick set-ups</h3>
          <p class="ss-help">Fills the list for you — press Save to use it.</p>
          <div class="ss-presets">
            <button type="button" class="btn btn-secondary btn-sm" data-preset="all">Everything</button>
            <button type="button" class="btn btn-secondary btn-sm" data-preset="points">House points only, 5-min countdown</button>
            <button type="button" class="btn btn-secondary btn-sm" data-preset="houses">House system slides</button>
            <button type="button" class="btn btn-secondary btn-sm" data-preset="notices">Notices only</button>
          </div>
        </div>
        <button type="button" class="btn btn-primary ss-save" id="ss-save">Save slideshow</button>
        <p class="ss-saved" id="ss-saved"></p>
      </aside>
    </div>`;

  const list = container.querySelector('#ss-list');
  const saveBtn = container.querySelector('#ss-save');

  const markDirty = (on = true) => {
    dirty = on;
    saveBtn.textContent = on ? 'Save slideshow •' : 'Save slideshow';
    saveBtn.classList.toggle('is-dirty', on);
  };

  const STATUS = { completed: 'Completed', ongoing: 'Going on', upcoming: 'Upcoming' };
  const compById = (id) => choices.find((c) => c.id === id);
  const shortDate = (d) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d || '');
    return m ? new Date(+m[1], +m[2] - 1, +m[3]).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '';
  };
  /** How many competitions the Latest results slide will go through. */
  const resultTurns = () => {
    const r = settings.results;
    if (r.mode === 'chosen' && r.ids.length) return r.ids.filter((id) => (compById(id)?.results ?? 1) > 0).length || 1;
    return Math.max(1, Math.min(r.count, choices.filter((c) => c.status === 'completed' && c.results > 0).length || r.count));
  };

  function resultsPanel() {
    const r = settings.results;
    const chosen = r.mode === 'chosen';
    const picked = r.ids.map((id) => compById(id) || { id, name: 'Deleted competition', results: 0, missing: true });
    return `
      <div class="ss-results">
        <div class="ss-res-modes" role="radiogroup" aria-label="Which results to show">
          <label class="ss-res-mode${chosen ? '' : ' is-on'}"><input type="radio" name="ss-res-mode" value="latest" data-resmode${chosen ? '' : ' checked'}>
            <span><strong>Latest results</strong><small>Newest completed competitions</small></span></label>
          <label class="ss-res-mode${chosen ? ' is-on' : ''}"><input type="radio" name="ss-res-mode" value="chosen" data-resmode${chosen ? ' checked' : ''}>
            <span><strong>Choose competitions</strong><small>Pick exactly which ones, in your order</small></span></label>
        </div>
        ${chosen ? `
          <div class="ss-res-pick">
            <div class="ss-res-chosen">
              <p class="ss-res-title">On the screen, in this order <b>${picked.length}/${MAX_CHOSEN_RESULTS}</b></p>
              ${picked.length ? `<ol>${picked.map((c, i) => `
                <li class="${c.missing || !c.results ? 'is-empty' : ''}">
                  <span class="ss-res-no">${i + 1}</span>
                  <span class="ss-res-name"><strong>${escapeHtml(c.name)}</strong><small>${c.missing ? 'No longer exists — will be skipped' : c.results ? `${escapeHtml(STATUS[c.status] || '')} · ${c.results} result${c.results === 1 ? '' : 's'}` : 'No results yet — skipped until results are entered'}</small></span>
                  <button type="button" class="ss-arrow" data-resup="${i}" ${i === 0 ? 'disabled' : ''} aria-label="Move up">▲</button>
                  <button type="button" class="ss-arrow" data-resdown="${i}" ${i === picked.length - 1 ? 'disabled' : ''} aria-label="Move down">▼</button>
                  <button type="button" class="ss-arrow ss-res-x" data-resdrop="${i}" aria-label="Remove ${escapeHtml(c.name)}">✕</button>
                </li>`).join('')}</ol>` : '<p class="ss-res-none">Tick competitions on the right. Until you do, the latest result is shown.</p>'}
            </div>
            <div class="ss-res-all">
              <input class="form-input" type="search" placeholder="Search competitions…" data-ressearch aria-label="Search competitions">
              <ul>${choices.length ? choices.map((c) => `
                <li data-resname="${escapeHtml(c.name.toLowerCase())}">
                  <label class="${c.results ? '' : 'is-empty'}">
                    <input type="checkbox" data-respick="${escapeHtml(c.id)}"${r.ids.includes(c.id) ? ' checked' : ''}>
                    <span><strong>${escapeHtml(c.name)}</strong><small>${escapeHtml([shortDate(c.date), STATUS[c.status], c.results ? `${c.results} result${c.results === 1 ? '' : 's'}` : 'no results yet'].filter(Boolean).join(' · '))}</small></span>
                  </label>
                </li>`).join('') : '<li class="ss-res-none">No competitions yet.</li>'}</ul>
            </div>
          </div>` : `
          <label class="ss-res-count">Show the latest
            <select class="form-select" data-rescount>${RESULT_COUNTS.map((n) => `<option value="${n}"${n === r.count ? ' selected' : ''}>${n}</option>`).join('')}</select>
            competition${r.count === 1 ? '' : 's'}, one after another
          </label>`}
        <p class="ss-res-help">Each competition gets its own turn on the screen for the “Stays for” time, with all its categories (Sub Junior, Junior, Senior, General). Results being entered for a competition that is still going on can be shown too.</p>
      </div>`;
  }

  function drawList() {
    list.innerHTML = settings.slides.map((s, i) => {
      const t = typeOf(s.key);
      return `
        <li class="ss-item${s.enabled ? '' : ' is-off'}" data-i="${i}">
          <div class="ss-move">
            <button type="button" class="ss-arrow" data-up="${i}" ${i === 0 ? 'disabled' : ''} aria-label="Move ${escapeHtml(t.name)} up">▲</button>
            <button type="button" class="ss-arrow" data-down="${i}" ${i === settings.slides.length - 1 ? 'disabled' : ''} aria-label="Move ${escapeHtml(t.name)} down">▼</button>
          </div>
          <label class="ss-switch" title="Show this slide">
            <input type="checkbox" data-on="${i}" ${s.enabled ? 'checked' : ''} aria-label="Show ${escapeHtml(t.name)}"><span></span>
          </label>
          <div class="ss-name">
            <strong>${escapeHtml(t.name)}</strong>
            <small>${escapeHtml(t.text)}</small>
          </div>
          <label class="ss-field"><span>${s.key === 'results' ? 'Each result' : 'Stays for'}</span>
            <span class="ss-secs"><input class="form-input" type="number" min="5" max="600" data-secs="${i}" value="${s.seconds}"><em>sec</em></span>
          </label>
          <label class="ss-field"><span>Countdown</span>
            <select class="form-select" data-cd="${i}">
              ${COUNTDOWN_CHOICES.map((m) => `<option value="${m}"${m === s.countdown ? ' selected' : ''}>${m ? `${m} min` : 'Off'}</option>`).join('')}
            </select>
          </label>
          <a class="ss-preview" href="/slide?slide=${s.key}" target="_blank" rel="noopener" title="Preview only this slide">Preview ↗</a>
          ${s.countdown ? `
            <label class="ss-cd-label"><span>Countdown text</span>
              <input class="form-input" maxlength="60" data-cdlabel="${i}" value="${escapeHtml(s.countdown_label)}" placeholder="${escapeHtml(DEFAULT_COUNTDOWN_LABEL)}">
            </label>` : ''}
          ${s.key === 'results' && s.enabled ? resultsPanel() : ''}
        </li>`;
    }).join('');
    const on = settings.slides.filter((s) => s.enabled);
    container.querySelector('#ss-loop').textContent = on.length === 1
      ? 'One slide stays on screen'
      : `${on.length} slides on · one loop ≈ ${duration(on.reduce((t, s) => t + s.seconds * (s.key === 'results' ? resultTurns() : 1), 0))}`;
  }

  function drawSide() {
    container.querySelector('#ss-transition').value = settings.transition;
    container.querySelector('#ss-clock').checked = settings.show_clock;
    container.querySelector('#ss-ticker').checked = settings.show_ticker;
  }

  list.addEventListener('click', (e) => {
    const move = e.target.closest('[data-resup], [data-resdown], [data-resdrop]');
    if (move) {
      const ids = settings.results.ids;
      const { resup, resdown, resdrop } = move.dataset;
      if (resdrop !== undefined) ids.splice(Number(resdrop), 1);
      else {
        const i = Number(resup ?? resdown);
        const j = resup !== undefined ? i - 1 : i + 1;
        if (j < 0 || j >= ids.length) return;
        [ids[i], ids[j]] = [ids[j], ids[i]];
      }
      drawList();
      markDirty();
      return;
    }
    const up = e.target.closest('[data-up]');
    const down = e.target.closest('[data-down]');
    const i = Number((up || down)?.dataset.up ?? (up || down)?.dataset.down);
    if (!up && !down) return;
    const j = up ? i - 1 : i + 1;
    if (j < 0 || j >= settings.slides.length) return;
    [settings.slides[i], settings.slides[j]] = [settings.slides[j], settings.slides[i]];
    drawList();
    markDirty();
    list.querySelector(`[data-${up ? 'up' : 'down'}="${j}"]`)?.focus();
  });

  list.addEventListener('change', (e) => {
    const t = e.target;
    if (t.dataset.resmode !== undefined) { settings.results.mode = t.value; drawList(); markDirty(); return; }
    if (t.dataset.rescount !== undefined) { settings.results.count = Number(t.value); drawList(); markDirty(); return; }
    if (t.dataset.respick !== undefined) {
      const ids = settings.results.ids;
      const id = t.dataset.respick;
      if (t.checked && !ids.includes(id)) {
        if (ids.length >= MAX_CHOSEN_RESULTS) { t.checked = false; showToast(`Up to ${MAX_CHOSEN_RESULTS} competitions`, 'error'); return; }
        ids.push(id);
      }
      if (!t.checked) settings.results.ids = ids.filter((x) => x !== id);
      const scroll = list.querySelector('.ss-res-all ul')?.scrollTop || 0;
      const query = list.querySelector('[data-ressearch]')?.value || '';
      drawList();
      const box = list.querySelector('[data-ressearch]');
      if (box && query) { box.value = query; box.dispatchEvent(new Event('input', { bubbles: true })); }
      const ul = list.querySelector('.ss-res-all ul');
      if (ul) ul.scrollTop = scroll;
      markDirty();
      return;
    }
    if (t.dataset.on !== undefined) {
      settings.slides[t.dataset.on].enabled = t.checked;
      drawList();
    }
    if (t.dataset.cd !== undefined) {
      settings.slides[t.dataset.cd].countdown = Number(t.value);
      drawList();
    }
    if (t.dataset.secs !== undefined) {
      const v = Math.min(600, Math.max(5, parseInt(t.value, 10) || 5));
      settings.slides[t.dataset.secs].seconds = v;
      t.value = v;
      drawList();
    }
    markDirty();
  });

  list.addEventListener('input', (e) => {
    if (e.target.dataset.ressearch !== undefined) {
      const q = e.target.value.trim().toLowerCase();
      list.querySelectorAll('.ss-res-all li[data-resname]').forEach((li) => { li.hidden = Boolean(q) && !li.dataset.resname.includes(q); });
      return;
    }
    if (e.target.dataset.cdlabel !== undefined) {
      settings.slides[e.target.dataset.cdlabel].countdown_label = e.target.value;
      markDirty();
    }
  });

  container.querySelector('#ss-transition').addEventListener('change', (e) => { settings.transition = e.target.value; markDirty(); });
  container.querySelector('#ss-clock').addEventListener('change', (e) => { settings.show_clock = e.target.checked; markDirty(); });
  container.querySelector('#ss-ticker').addEventListener('change', (e) => { settings.show_ticker = e.target.checked; markDirty(); });

  container.querySelector('.ss-presets').addEventListener('click', (e) => {
    const p = e.target.closest('[data-preset]')?.dataset.preset;
    if (!p) return;
    const only = (keys, extra = {}) => {
      // Chosen slides first, in the given order, then the rest switched off.
      const byKey = new Map(settings.slides.map((s) => [s.key, s]));
      const chosen = keys.map((k) => ({ ...byKey.get(k), enabled: true, ...(extra[k] || {}) }));
      const rest = settings.slides.filter((s) => !keys.includes(s.key)).map((s) => ({ ...s, enabled: false }));
      settings.slides = [...chosen, ...rest];
    };
    if (p === 'all') settings.slides = DEFAULT_SLIDESHOW.slides.map((d) => ({ ...d, ...settings.slides.find((s) => s.key === d.key), enabled: true }));
    if (p === 'points') only(['leaderboard'], { leaderboard: { countdown: 5 } });
    if (p === 'houses') only(['leaderboard', 'results', 'houses', 'distribution', 'conduct', 'upcoming']);
    if (p === 'notices') only(['notices']);
    drawList();
    markDirty();
    showToast('Set-up filled in — press Save to use it', 'info');
  });

  container.querySelector('#ss-copy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(SCREEN_URL); showToast('Link copied', 'success'); } catch { showToast(SCREEN_URL, 'info'); }
  });

  saveBtn.addEventListener('click', async () => {
    if (!settings.slides.some((s) => s.enabled)) return showToast('Switch on at least one slide', 'error');
    saveBtn.disabled = true;
    try {
      const saved = await api('slideshow.update', { settings });
      settings = normalizeSlideshow(saved);
      drawList();
      markDirty(false);
      container.querySelector('#ss-saved').textContent = `Saved at ${new Date().toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })} — the screen updates within 30 seconds.`;
      showToast('Slideshow saved', 'success');
    } catch (err) {
      showToast(err.message || 'Could not save', 'error');
    } finally {
      saveBtn.disabled = false;
    }
  });

  drawList();
  drawSide();
}
