// ============================================
// Houses page: live standings, points share, results, upcoming competitions
// ============================================

import { api } from '../../js/api.js';
import { banner } from '../layout.js';
import { esc, img, icon, sectionHead, imageUrl, initials, formatDate, pad2 } from '../util.js';
import { CATEGORIES, GENERAL_CATEGORY, GENERAL_LABEL } from '../../../shared/categories.js';

// Start loading the live data while the page frame is prepared.
const dataPromise = api('dashboard.get').catch(() => null);
const archivePromise = api('results.archive').catch(() => null);

const hex = (c) => (/^#[0-9a-f]{6}$/i.test(c || '') ? c : '#e9b949');
const houseByName = (houses, name) => houses.find((h) => h.name === name);

function standings(houses, adjustments = []) {
  if (!houses.length) return '<p class="hz-empty hz-empty--dark">The house standings will appear here soon.</p>';
  const max = Math.max(...houses.map((h) => Number(h.total_points) || 0), 0);
  return houses.map((h, i) => {
    const pts = Number(h.total_points) || 0;
    const logo = imageUrl(h.logo_url);
    const share = max ? Math.max(4, Math.round((pts / max) * 100)) : 4;
    const behind = i > 0 && max > pts ? `${(max - pts).toLocaleString('en-IN')} behind the leader` : '';
    const own = adjustments.filter((a) => a.house_id === h.id);
    const bonus = own.filter((a) => a.points > 0).reduce((t, a) => t + a.points, 0);
    const penalty = own.filter((a) => a.points < 0).reduce((t, a) => t - a.points, 0);
    return `
      <article class="hz-card${i === 0 && pts > 0 ? ' is-leader' : ''}" style="--hc:${hex(h.color_hex)}">
        <div class="hz-card-top">
          <span class="hz-rank">${pad2(i + 1)}</span>
          ${i === 0 && pts > 0 ? `<span class="hz-lead">${icon('Trophy')}Leading</span>` : ''}
        </div>
        <div class="hz-crest">${logo ? `<img src="${esc(logo)}" alt="">` : `<span>${esc((h.name || '?').charAt(0))}</span>`}</div>
        <h3 class="hz-name">${esc(h.name)}</h3>
        <p class="hz-motto">${esc(h.motto || '')}</p>
        <p class="hz-points"><strong data-count="${pts}">0</strong><span>points</span></p>
        <div class="hz-bar" aria-hidden="true"><span style="width:${share}%"></span></div>
        <p class="hz-behind">${behind || (i === 0 ? (pts > 0 ? 'Top of the table' : 'No points yet') : 'Level with the leader')}</p>
        ${bonus || penalty ? `<p class="hz-adj">${bonus ? `<span class="is-bonus">+${bonus} bonus</span>` : ''}${penalty ? `<span class="is-penalty">−${penalty} penalty</span>` : ''}</p>` : ''}
      </article>`;
  }).join('');
}

/** While the school keeps the scores hidden: the four houses only — no points, ranks or leader. */
function housesOnly(houses) {
  if (!houses.length) return '<p class="hz-empty hz-empty--dark">The houses will appear here soon.</p>';
  return houses.map((h) => {
    const logo = imageUrl(h.logo_url);
    return `
      <article class="hz-card hz-card--plain" style="--hc:${hex(h.color_hex)}">
        <div class="hz-crest">${logo ? `<img src="${esc(logo)}" alt="">` : `<span>${esc((h.name || '?').charAt(0))}</span>`}</div>
        <h3 class="hz-name">${esc(h.name)}</h3>
        <p class="hz-motto">${esc(h.motto || '')}</p>
      </article>`;
  }).join('');
}

function distribution(houses) {
  const total = houses.reduce((s, h) => s + (Number(h.total_points) || 0), 0);
  if (!total) {
    return `<div class="hz-share-empty">${icon('Trophy')}<p>No points have been awarded yet. The share of points appears here after the first competition results are entered.</p></div>`;
  }
  const rows = houses.map((h) => ({ h, pts: Number(h.total_points) || 0, pct: ((Number(h.total_points) || 0) / total) * 100 }));
  return `
    <div class="hz-share-bar" role="img" aria-label="${esc(rows.map((r) => `${r.h.name} ${Math.round(r.pct)}%`).join(', '))}">
      ${rows.filter((r) => r.pts).map((r) => `<span style="--hc:${hex(r.h.color_hex)};flex:${r.pts}" data-share>${r.pct >= 9 ? `${Math.round(r.pct)}%` : ''}</span>`).join('')}
    </div>
    <ul class="hz-legend">
      ${rows.map((r) => `
        <li style="--hc:${hex(r.h.color_hex)}">
          <i></i><span class="hz-legend-name">${esc(r.h.name)}</span>
          <strong>${r.pts.toLocaleString('en-IN')}</strong><em>${r.pct.toFixed(1)}%</em>
        </li>`).join('')}
    </ul>
    <p class="hz-total">${total.toLocaleString('en-IN')} points awarded in total</p>`;
}

const MEDALS = ['gold', 'silver', 'bronze'];

function place(w, i, houses) {
  const house = houseByName(houses, w.house);
  const color = hex(house?.color_hex);
  const pos = Number(w.position) || i + 1;
  if (w.house_entry) {
    const logo = imageUrl(house?.logo_url);
    return `
    <li class="hz-place hz-place--${MEDALS[pos - 1] || 'other'} hz-place--house" style="--hc:${color}">
      <span class="hz-medal" title="${esc(ordinal(pos))} place">${pos}</span>
      <span class="hz-avatar hz-avatar--house">${logo ? `<img src="${esc(logo)}" alt="">` : `<span>${esc((w.house || '?').charAt(0))}</span>`}</span>
      <span class="hz-who">
        <strong>${esc(w.house)} House</strong>
        <small><i></i>Whole house · team entry</small>
      </span>
      <span class="hz-gain">+${Number(w.points) || 0}</span>
    </li>`;
  }
  return `
    <li class="hz-place hz-place--${MEDALS[pos - 1] || 'other'}" style="--hc:${color}">
      <span class="hz-medal" title="${esc(ordinal(pos))} place">${pos}</span>
      <span class="hz-avatar">${w.photo_url ? img(w.photo_url, w.name) : `<span>${esc(initials(w.name))}</span>`}</span>
      <span class="hz-who">
        <strong>${esc(w.name)}</strong>
        <small><i></i>${esc(w.house || '')}${w.chest_number ? ` · Chest No. ${esc(w.chest_number)}` : ''}</small>
      </span>
      <span class="hz-gain">+${Number(w.points) || 0}</span>
    </li>`;
}

/**
 * A competition's winners side by side: one column per category (Sub Junior | Junior | Senior, plus Open
 * when used). Winners arrive ordered by category, then place.
 */
function categoryColumns(winners, houses) {
  if (!winners.length) return '<p class="hz-place-none">Results are being finalised.</p>';
  const byCat = new Map();
  for (const w of winners) {
    const key = w.category || '';
    if (!byCat.has(key)) byCat.set(key, []);
    byCat.get(key).push(w);
  }
  // Results saved before categories existed: one plain list.
  if (byCat.size === 1 && byCat.has('')) {
    return `<ol class="hz-podium hz-podium--plain">${winners.map((w, i) => place(w, i, houses)).join('')}</ol>`;
  }
  // The three class columns appear together whenever any class category has winners; General only when used.
  const anyClass = CATEGORIES.some((c) => byCat.has(c.name));
  const columns = [...CATEGORIES.map((c) => c.name), GENERAL_CATEGORY, 'Open', '']
    .filter((name) => byCat.has(name) || (anyClass && CATEGORIES.some((c) => c.name === name)));
  return `
    <div class="hz-cats hz-cats--${columns.length}">
      ${columns.map((name) => `
        <section class="hz-catcol">
          <p class="hz-cat${name === GENERAL_CATEGORY ? ' hz-cat--general' : ''}"><strong>${esc(name || 'Other')}</strong><span>${esc(classesOf(name))}</span></p>
          ${byCat.has(name)
            ? `<ol class="hz-podium">${byCat.get(name).map((w, i) => place(w, i, houses)).join('')}</ol>`
            : '<p class="hz-cat-none">No entries in this category</p>'}
        </section>`).join('')}
    </div>`;
}

function results(list, houses) {
  if (!list.length) {
    return `<div class="hz-empty">${icon('Award')}<p>No competition results yet — they appear here as soon as results are entered.</p></div>`;
  }
  return list.map((c, i) => `
    <article class="hz-result">
      <header class="hz-result-head">
        <div class="hz-result-title">
          <span class="hz-result-flag">${i === 0 ? 'Latest' : 'Previous'}</span>
          <h3>${esc(c.name)}</h3>
        </div>
        <div class="hz-result-meta">
          <span class="tag">${esc(c.type || 'Competition')}</span>
          ${c.competition_date ? `<time>${icon('Calendar')}${esc(formatDate(c.competition_date))}</time>` : ''}
        </div>
      </header>
      ${categoryColumns(c.winners || [], houses)}
    </article>`).join('');
}

// ── Bonus & penalty points given to houses (discipline etc.) ──

const ADJ_FIRST = 6;

function adjustmentRow(a, houses) {
  const color = hex(houseByName(houses, a.house)?.color_hex);
  const bonus = a.points > 0;
  return `
    <li class="hz-adj-item ${bonus ? 'is-bonus' : 'is-penalty'}" style="--hc:${color}">
      <span class="hz-adj-pts">${bonus ? '+' : '−'}${Math.abs(a.points)}</span>
      <span class="hz-adj-what">
        <strong>${bonus ? esc(a.reason) : 'Penalty points'}</strong>
        <small><i></i>${esc(a.house)} · ${bonus ? 'Bonus' : 'Penalty'}</small>
      </span>
      <time>${esc(formatDate(a.date))}</time>
    </li>`;
}

function adjustmentsBlock(list, houses) {
  if (!list.length) {
    return `<div class="hz-empty">${icon('Shield')}<p>No bonus or penalty points have been given yet.</p></div>`;
  }
  const totals = houses.map((h) => {
    const own = list.filter((a) => a.house === h.name);
    return {
      h,
      bonus: own.filter((a) => a.points > 0).reduce((t, a) => t + a.points, 0),
      penalty: own.filter((a) => a.points < 0).reduce((t, a) => t - a.points, 0),
    };
  });
  return `
    <ul class="hz-adj-totals">
      ${totals.map(({ h, bonus, penalty }) => `
        <li style="--hc:${hex(h.color_hex)}">
          <span class="hz-adj-house"><i></i>${esc(h.name)}</span>
          <span class="is-bonus">${bonus ? `+${bonus}` : '0'}</span>
          <span class="is-penalty">${penalty ? `−${penalty}` : '0'}</span>
          <strong>${bonus === penalty ? '0' : `${bonus > penalty ? '+' : '−'}${Math.abs(bonus - penalty)}`}</strong>
        </li>`).join('')}
    </ul>
    <ol class="hz-adj-list" id="hz-adj-list">${list.slice(0, ADJ_FIRST).map((a) => adjustmentRow(a, houses)).join('')}</ol>
    ${list.length > ADJ_FIRST ? `<button type="button" class="hz-arch-more" id="hz-adj-more">Show all ${list.length} entries</button>` : ''}`;
}

// ── Past results: every completed competition, searchable ──

const ARCHIVE_PAGE = 10;

function archiveItem(c, houses, open) {
  const count = (c.winners || []).length;
  return `
    <details class="hz-arch"${open ? ' open' : ''}>
      <summary>
        <span class="hz-arch-date">${c.competition_date ? esc(formatDate(c.competition_date)) : '—'}</span>
        <span class="hz-arch-name">${esc(c.name)}</span>
        <span class="tag">${esc(c.type || 'Competition')}</span>
        <span class="hz-arch-count">${count} winner${count === 1 ? '' : 's'}</span>
        <span class="hz-arch-chev" aria-hidden="true"></span>
      </summary>
      <div class="hz-arch-body">${categoryColumns(c.winners || [], houses)}</div>
    </details>`;
}

function mountArchive(root, all, latestIds, houses) {
  const listEl = root.querySelector('#hz-archive');
  const countEl = root.querySelector('#hz-archive-count');
  const search = root.querySelector('#hz-archive-search');
  const typeSel = root.querySelector('#hz-archive-type');
  const more = root.querySelector('#hz-archive-more');
  if (!all) {
    listEl.innerHTML = '<p class="hz-arch-empty">Past results are unavailable right now. Please try again shortly.</p>';
    return;
  }
  const hay = all.map((c) => [c.name, c.type, c.competition_date, formatDate(c.competition_date),
    ...(c.winners || []).flatMap((w) => [w.name, w.house, w.chest_number, w.category, w.class])].join(' ').toLowerCase());
  const winnerHay = all.map((c) => (c.winners || []).map((w) => `${w.name} ${w.chest_number}`).join(' ').toLowerCase());
  let shown = ARCHIVE_PAGE;

  const draw = () => {
    const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
    const type = typeSel.value;
    // Without a search the list starts after the two results shown above; a search covers everything.
    const matches = all
      .map((c, i) => ({ c, i }))
      .filter(({ c, i }) => (words.length || !latestIds.has(c.id))
        && (!type || c.type === type)
        && words.every((w) => hay[i].includes(w)));
    const page = matches.slice(0, shown);
    listEl.innerHTML = page.length
      ? page.map(({ c, i }) => archiveItem(c, houses, words.length > 0 && words.every((w) => winnerHay[i].includes(w)))).join('')
      : `<p class="hz-arch-empty">${words.length || type ? 'No results match your search.' : 'Earlier results will appear here as more competitions are completed.'}</p>`;
    countEl.textContent = matches.length
      ? `${words.length || type ? 'Found' : 'Showing'} ${matches.length} competition${matches.length === 1 ? '' : 's'}`
      : '';
    more.hidden = matches.length <= shown;
  };

  let timer;
  search.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => { shown = ARCHIVE_PAGE; draw(); }, 120); });
  typeSel.addEventListener('change', () => { shown = ARCHIVE_PAGE; draw(); });
  more.addEventListener('click', () => { shown += ARCHIVE_PAGE; draw(); });
  draw();
}

const ordinal = (n) => {
  const v = n % 100;
  return n + (['th', 'st', 'nd', 'rd'][(v - 20) % 10] || ['th', 'st', 'nd', 'rd'][v] || 'th');
};
const classesOf = (category) => CATEGORIES.find((c) => c.name === category)?.classes
  || (category === GENERAL_CATEGORY ? GENERAL_LABEL : category === 'Open' ? 'All classes' : '');

/** "2026-11-15" → that day at local midnight (new Date("2026-11-15") would be UTC midnight). */
function localDate(dateStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr || '');
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(dateStr);
}

function relative(dateStr) {
  const d = localDate(dateStr);
  if (Number.isNaN(d.getTime())) return '';
  const days = Math.round((d - new Date().setHours(0, 0, 0, 0)) / 86400000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days > 1 && days <= 30) return `In ${days} days`;
  if (days < 0) return 'In progress';
  return '';
}

function upcoming(list) {
  if (!list.length) {
    return `<div class="hz-empty">${icon('Calendar')}<p>No upcoming competitions are scheduled right now.</p></div>`;
  }
  return list.map((c) => {
    const d = localDate(c.competition_date);
    const valid = !Number.isNaN(d.getTime());
    const when = relative(c.competition_date);
    return `
      <li class="hz-event">
        <div class="hz-date">
          <strong>${valid ? d.getDate() : '—'}</strong>
          <span>${valid ? d.toLocaleDateString('en-IN', { month: 'short' }) : ''}</span>
          <em>${valid ? d.getFullYear() : ''}</em>
        </div>
        <div class="hz-event-body">
          <div class="hz-event-meta">
            <span class="tag">${esc(c.type || 'Competition')}</span>
            ${when ? `<span class="hz-when">${esc(when)}</span>` : ''}
            ${c.status === 'ongoing' ? '<span class="hz-live"><i></i>Ongoing</span>' : ''}
          </div>
          <h3>${esc(c.name)}</h3>
          ${c.description ? `<p>${esc(c.description)}</p>` : ''}
        </div>
      </li>`;
  }).join('');
}

export function render(site) {
  const { houses, gallery } = site;
  const image = site.banners?.houses_image || (gallery.items || []).find((x) => /house/i.test(x.title))?.image || site.hero.image;

  return `
    ${banner({ kicker: 'The house system', title: houses.heading, text: houses.text, image, crumb: 'Houses' })}

    <section class="blk blk--ink hz-board" id="leaderboard">
      <div class="wrap">
        <div class="split-head">
          ${sectionHead({ kicker: 'Live standings', title: 'House leaderboard', text: 'Points update the moment results are entered — who will lift the House Cup this year?', light: true })}
        </div>
        <div class="hz-standings" id="hz-standings" data-stagger>${standings([])}</div>
      </div>
    </section>

    <section class="blk hz-share">
      <div class="wrap hz-share-grid">
        ${sectionHead({ kicker: 'Points distribution', title: 'How the points are spread', text: 'Each house’s share of every point awarded so far this year.' })}
        <div class="hz-share-card" id="hz-share" data-reveal></div>
      </div>
    </section>

    <section class="blk blk--cream" id="results">
      <div class="wrap">
        ${sectionHead({ kicker: 'Results', title: 'Latest competition results', text: 'The top three of every category — Sub Junior, Junior and Senior — in the two most recent inter-house competitions.' })}
        <div class="hz-results" id="hz-results" data-stagger></div>
      </div>
    </section>

    <section class="blk hz-adjs" id="bonus-penalty">
      <div class="wrap">
        ${sectionHead({ kicker: 'Bonus & penalty', title: 'Points for conduct', text: 'Bonus points reward houses for discipline, cleanliness and good conduct; penalty points are taken away for rule-breaking. Both count in the house totals.' })}
        <div id="hz-adjustments"></div>
      </div>
    </section>

    <section class="blk blk--cream hz-past" id="past-results">
      <div class="wrap">
        ${sectionHead({ kicker: 'Archive', title: 'Past results', text: 'Look up any earlier competition — search by competition, student name, chest number or house.' })}
        <div class="hz-arch-tools" data-reveal>
          <label class="hz-arch-search">${icon('Search')}
            <input type="search" id="hz-archive-search" placeholder="Search competition, student, chest no. or house…" aria-label="Search past results" autocomplete="off">
          </label>
          <select id="hz-archive-type" aria-label="Competition type">
            <option value="">All types</option><option>Sports</option><option>Academic</option><option>Cultural</option><option>Other</option>
          </select>
        </div>
        <p class="hz-arch-found" id="hz-archive-count" aria-live="polite"></p>
        <div class="hz-arch-list" id="hz-archive"><p class="hz-arch-empty">Loading past results…</p></div>
        <button type="button" class="hz-arch-more" id="hz-archive-more" hidden>Show more</button>
      </div>
    </section>

    <section class="blk" id="upcoming">
      <div class="wrap narrow">
        ${sectionHead({ kicker: 'Coming up', title: 'Upcoming competitions', text: 'Mark your calendars for these events.', align: 'center' })}
        <ol class="hz-events" id="hz-upcoming" data-stagger></ol>
      </div>
    </section>`;
}

export async function mount(root) {
  const data = await Promise.race([dataPromise, new Promise((r) => setTimeout(() => r(null), 6000))]);
  const houses = data?.houses || [];
  const adjustments = data?.adjustments || [];
  if (data?.scores_hidden) {
    // Points and results are hidden until the school announces them: show the houses and what is coming up.
    root.querySelector('#leaderboard .split-head').innerHTML = sectionHead({
      kicker: 'The four houses', title: 'Points are hidden for now', light: true,
      text: 'The house standings and competition results will be announced soon. Stay tuned!',
    });
    root.querySelector('#hz-standings').innerHTML = housesOnly(houses);
    for (const sel of ['.hz-share', '#results', '#bonus-penalty', '#past-results']) root.querySelector(sel).hidden = true;
    root.querySelector('#hz-upcoming').innerHTML = upcoming(data.upcoming || []);
    return;
  }
  root.querySelector('#hz-standings').innerHTML = data ? standings(houses, adjustments) : '<p class="hz-empty hz-empty--dark">The leaderboard is unavailable right now. Please try again shortly.</p>';
  root.querySelector('#hz-share').innerHTML = distribution(houses);
  root.querySelector('#hz-results').innerHTML = results(data?.results || [], houses);
  root.querySelector('#hz-adjustments').innerHTML = adjustmentsBlock(adjustments, houses);
  root.querySelector('#hz-adj-more')?.addEventListener('click', (e) => {
    root.querySelector('#hz-adj-list').innerHTML = adjustments.map((a) => adjustmentRow(a, houses)).join('');
    e.currentTarget.remove();
  });
  root.querySelector('#hz-upcoming').innerHTML = upcoming(data?.upcoming || []);
  const latestIds = new Set((data?.results || []).map((c) => c.id));
  archivePromise.then((all) => mountArchive(root, all, latestIds, houses));
}
