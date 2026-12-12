// End-to-end check of the API against the throwaway test database.
// Run:  npm run test:api      (uses .env.test.local → database "hps_test")
// It wipes and refills that database, so it refuses to run against anything else.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { dbName } from './env.mjs';
import { getDb, closeDb } from '../server/db.js';
import { setAdminPassword } from '../server/auth.js';
import { handleRpc } from '../server/handler.js';
import { handleMedia } from '../server/media.js';
import { SITE_DEFAULTS } from '../shared/site-defaults.js';

if (!dbName.endsWith('_test')) {
  console.error(`Refusing to run: database "${dbName}" is not a test database. Use: npm run test:api`);
  process.exit(1);
}
const PASSWORD = process.env.TEST_ADMIN_PASSWORD;
assert.ok(PASSWORD, 'TEST_ADMIN_PASSWORD must be set in .env.test.local');

let cookie = '';
async function call(action, params = {}, { auth = true, headers = {} } = {}) {
  const res = await handleRpc(new Request('http://localhost:3100/api/rpc', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', host: 'localhost:3100', ...(auth && cookie ? { cookie } : {}), ...headers },
    body: JSON.stringify({ action, params }),
  }));
  const setCookie = res.headers.getSetCookie()[0];
  if (setCookie) cookie = setCookie.split(';')[0];
  const body = await res.json();
  return { status: res.status, data: body.data, error: body.error, setCookie };
}

let passed = 0;
async function step(name, fn) {
  await fn();
  passed += 1;
  console.log(`  ok  ${name}`);
}

const db = await getDb();
try {
  for (const c of await db.listCollections().toArray()) await db.collection(c.name).drop();
  execFileSync(process.execPath, ['scripts/setup-db.mjs', '--mode=test', '--houses'], { stdio: 'inherit' });
  await setAdminPassword(db, PASSWORD);

  let houses, orion, titans, s1, s2, s3, comp;

  await step('public: houses list has the 4 starter houses', async () => {
    const r = await call('houses.list', {}, { auth: false });
    assert.equal(r.status, 200);
    houses = r.data;
    assert.deepEqual(houses.map((h) => h.name).sort(), ['Orion', 'Phoenix', 'Spartans', 'Titans']);
    assert.ok(houses.every((h) => typeof h.id === 'string' && h._id === undefined));
    orion = houses.find((h) => h.name === 'Orion');
    titans = houses.find((h) => h.name === 'Titans');
  });

  await step('public: admin actions are refused without a session', async () => {
    for (const action of ['students.list', 'students.add', 'competitions.list', 'results.save', 'settings.update', 'houses.update', 'stats.get']) {
      assert.equal((await call(action, {}, { auth: false })).status, 401, action);
    }
  });

  await step('rejects unknown actions, non-JSON, and other websites', async () => {
    assert.equal((await call('constructor')).status, 404);
    assert.equal((await call('nope.nope')).status, 404);
    assert.equal((await call('houses.list', {}, { headers: { origin: 'https://evil.example' } })).status, 403);
    assert.equal((await call('houses.list', {}, { headers: { origin: 'http://localhost:3100' } })).status, 200);
    const bad = await handleRpc(new Request('http://localhost:3100/api/rpc', { method: 'POST', body: '{oops' }));
    assert.equal(bad.status, 400);
    const get = await handleRpc(new Request('http://localhost:3100/api/rpc'));
    assert.equal(get.status, 405);
  });

  await step('login: wrong password fails, right password sets an HttpOnly cookie', async () => {
    assert.equal((await call('auth.session')).data.loggedIn, false);
    const wrong = await call('auth.login', { password: 'definitely-wrong' });
    assert.equal(wrong.status, 401);
    assert.equal((await call('auth.login', { password: { $ne: null } })).status, 401);
    const ok = await call('auth.login', { password: PASSWORD });
    assert.equal(ok.status, 200);
    assert.match(ok.setCookie, /HttpOnly/);
    assert.match(ok.setCookie, /SameSite=Strict/);
    assert.equal((await call('auth.session')).data.loggedIn, true);
  });

  await step('login: a tampered cookie is rejected', async () => {
    const good = cookie;
    cookie = good.slice(0, -2) + (good.endsWith('aa') ? 'bb' : 'aa');
    assert.equal((await call('stats.get')).status, 401);
    cookie = good;
    assert.equal((await call('stats.get')).status, 200);
  });

  await step('students: add, validate, duplicate, update, search, filter', async () => {
    s1 = (await call('students.add', { student: { name: 'Test Asha', class: '10-A', roll_number: 1, house_id: orion.id, contact_number: '9000000001' } })).data;
    s2 = (await call('students.add', { student: { name: 'Test Bikram', class: '10-A', roll_number: 2, house_id: titans.id } })).data;
    s3 = (await call('students.add', { student: { name: 'Test Chitra', class: '9-B', roll_number: 1, house_id: orion.id } })).data;
    assert.ok(s1.id && s2.id && s3.id);

    const dup = await call('students.add', { student: { name: 'Dup', class: '10-A', roll_number: 1, house_id: orion.id } });
    assert.equal(dup.status, 409);
    assert.equal((await call('students.add', { student: { name: '', class: '1', roll_number: 1, house_id: orion.id } })).status, 400);
    assert.equal((await call('students.add', { student: { name: 'X', class: '1', roll_number: 'abc', house_id: orion.id } })).status, 400);
    assert.equal((await call('students.add', { student: { name: 'X', class: '1', roll_number: 5, house_id: 'no-such-house' } })).status, 400);
    assert.equal((await call('students.add', { student: { name: 'X', class: '1', roll_number: 5, house_id: { $ne: '' } } })).status, 400);

    assert.equal((await call('students.update', { id: s2.id, updates: { name: 'Test Bikram Das', contact_number: null } })).status, 200);

    const all = (await call('students.list')).data;
    assert.deepEqual(all.map((s) => s.name), ['Test Asha', 'Test Bikram Das', 'Test Chitra']); // class, then roll
    assert.deepEqual(all[0].houses, { name: 'Orion', color_hex: '#f0c244' });
    assert.equal((await call('students.list', { search: 'bikram' })).data.length, 1);
    assert.equal((await call('students.list', { search: '.*' })).data.length, 0); // treated as plain text
    assert.equal((await call('students.list', { house_id: orion.id })).data.length, 2);
  });

  await step('competitions: add, validate, update, list newest first', async () => {
    comp = (await call('competitions.add', { competition: { name: 'Test Quiz', type: 'Academic', competition_date: '2026-11-01', status: 'upcoming', description: null } })).data;
    const later = (await call('competitions.add', { competition: { name: 'Test Race', type: 'Sports', competition_date: '2026-12-15', status: 'upcoming' } })).data;
    assert.ok(comp.id && later.id);
    assert.equal((await call('competitions.add', { competition: { name: 'Bad', competition_date: '15/12/2026' } })).status, 400);
    assert.equal((await call('competitions.add', { competition: { name: 'Bad', competition_date: '2026-12-15', status: 'done' } })).status, 400);
    assert.equal((await call('competitions.update', { id: later.id, updates: { status: 'ongoing' } })).status, 200);
    assert.deepEqual((await call('competitions.list')).data.map((c) => c.name), ['Test Race', 'Test Quiz']);
  });

  await step('results: save, house points recalculated, competition completed', async () => {
    const twice = await call('results.save', { competition_id: comp.id, results: [{ student_id: s1.id, position: 1, points_earned: 10 }, { student_id: s1.id, position: 2, points_earned: 5 }] });
    assert.equal(twice.status, 400);

    const saved = await call('results.save', { competition_id: comp.id, results: [
      { student_id: s2.id, position: 2, points_earned: 30 },
      { student_id: s1.id, position: 1, points_earned: 50 },
      { student_id: s3.id, position: null, points_earned: 5 },
    ] });
    assert.equal(saved.status, 200);

    const byName = Object.fromEntries((await call('houses.list')).data.map((h) => [h.name, h.total_points]));
    assert.deepEqual(byName, { Orion: 55, Titans: 30, Phoenix: 0, Spartans: 0 });

    const entries = (await call('participation.list', { competition_id: comp.id })).data;
    assert.deepEqual(entries.map((e) => e.position), [1, 2, null]); // empty position sorts last
    assert.equal(entries[0].students.name, 'Test Asha');
    assert.equal(entries[1].houses.name, 'Titans'); // house taken from the student record

    assert.equal((await call('competitions.list')).data.find((c) => c.id === comp.id).status, 'completed');
  });

  await step('results: saving again replaces the old results', async () => {
    await call('results.save', { competition_id: comp.id, results: [{ student_id: s2.id, position: 1, points_earned: 40 }] });
    const byName = Object.fromEntries((await call('houses.list')).data.map((h) => [h.name, h.total_points]));
    assert.deepEqual(byName, { Orion: 0, Titans: 40, Phoenix: 0, Spartans: 0 });
    await call('results.save', { competition_id: comp.id, results: [
      { student_id: s1.id, position: 1, points_earned: 50 }, { student_id: s2.id, position: 2, points_earned: 30 },
    ] });
  });

  await step('public dashboard: leaderboard, winners and upcoming — no contact numbers', async () => {
    const r = await call('dashboard.get', {}, { auth: false });
    assert.equal(r.status, 200);
    assert.deepEqual(r.data.houses.map((h) => h.name).slice(0, 2), ['Orion', 'Titans']);
    assert.equal(r.data.results.length, 1);
    assert.deepEqual(r.data.results[0].winners.map((w) => [w.name, w.house, w.position, w.points]), [
      ['Test Asha', 'Orion', 1, 50], ['Test Bikram Das', 'Titans', 2, 30],
    ]);
    assert.deepEqual(r.data.upcoming.map((c) => c.name), ['Test Race']);
    assert.ok(!JSON.stringify(r.data).includes('9000000001'));
  });

  await step('houses + settings: update and read back', async () => {
    assert.equal((await call('houses.update', { id: orion.id, updates: { motto: 'New motto', logo_url: '', total_points: 60 } })).status, 200);
    const o = (await call('houses.list')).data.find((h) => h.id === orion.id);
    assert.equal(o.motto, 'New motto');
    assert.equal(o.total_points, 60);
    assert.equal((await call('houses.update', { id: orion.id, updates: { total_points: -5 } })).status, 400);

    await call('settings.update', { school_logo_url: 'https://example.com/logo.png' });
    assert.equal((await call('settings.get', {}, { auth: false })).data.school_logo_url, 'https://example.com/logo.png');
    assert.deepEqual((await call('stats.get')).data, { students: 3, competitions: 2, newEnquiries: 0 });
  });

  await step('students: delete hides the student but keeps past results', async () => {
    await call('students.delete', { id: s3.id });
    assert.equal((await call('students.list')).data.length, 2);
    assert.equal((await call('stats.get')).data.students, 2);
    // the freed class/roll can be reused
    assert.equal((await call('students.add', { student: { name: 'Test Dev', class: '9-B', roll_number: 1, house_id: titans.id } })).status, 200);
  });

  await step('competitions: delete removes its results', async () => {
    await call('competitions.delete', { id: comp.id });
    assert.equal((await call('participation.list', { competition_id: comp.id })).data.length, 0);
    assert.equal((await call('dashboard.get', {}, { auth: false })).data.results.length, 0);
  });

  await step('password: change signs out old sessions; logout clears the cookie', async () => {
    const oldCookie = cookie;
    const next = PASSWORD + '-changed';
    assert.equal((await call('auth.changePassword', { current: 'wrong', next })).status, 400);
    assert.equal((await call('auth.changePassword', { current: PASSWORD, next: 'short' })).status, 400);
    assert.equal((await call('auth.changePassword', { current: PASSWORD, next })).status, 200);
    const newCookie = cookie;
    assert.equal((await call('stats.get')).status, 200); // this browser stays signed in
    cookie = oldCookie;
    assert.equal((await call('stats.get')).status, 401); // the old session is dead
    cookie = newCookie;
    await call('auth.logout');
    assert.equal(cookie.split('=')[1], '');
    cookie = '';
    assert.equal((await call('auth.login', { password: PASSWORD })).status, 401);
    assert.equal((await call('auth.login', { password: next })).status, 200);
    await setAdminPassword(db, PASSWORD); // restore for the browser test
  });

  await step('login: locked after 10 failed attempts from one address', async () => {
    await db.collection('login_attempts').deleteMany({});
    const headers = { 'x-forwarded-for': '203.0.113.9' };
    for (let i = 0; i < 10; i += 1) {
      assert.equal((await call('auth.login', { password: 'nope' }, { auth: false, headers })).status, 401);
    }
    assert.equal((await call('auth.login', { password: PASSWORD }, { auth: false, headers })).status, 429);
    // a different address is unaffected
    assert.equal((await call('auth.login', { password: PASSWORD }, { auth: false, headers: { 'x-forwarded-for': '203.0.113.10' } })).status, 200);
    await db.collection('login_attempts').deleteMany({});
  });

  await step('website: public read returns the defaults; editing needs a signed-in admin', async () => {
    const saved = cookie;
    cookie = '';
    const site = (await call('site.get', {}, { auth: false })).data;
    assert.deepEqual(Object.keys(site).sort(), Object.keys(SITE_DEFAULTS).sort());
    assert.equal(site.general.name, 'Howly Public School');
    for (const action of ['site.update', 'site.reset', 'media.upload', 'enquiries.list', 'enquiries.update', 'enquiries.delete']) {
      assert.equal((await call(action, { section: 'notice', data: {} }, { auth: false })).status, 401, action);
    }
    cookie = saved;
  });

  await step('website: save, clean up input, reject unsafe links, restore original', async () => {
    const r = await call('site.update', { section: 'notice', data: { enabled: 'yes', text: '  Exams start 5 Dec  ', sneaky: 'dropped' } });
    assert.equal(r.status, 200);
    assert.deepEqual(r.data.data, { enabled: 'yes', text: 'Exams start 5 Dec' });
    assert.equal((await call('site.get', {}, { auth: false })).data.notice.text, 'Exams start 5 Dec');

    const people = [{ name: 'New Teacher', role: 'Assistant Teacher', photo: 'https://example.com/a.jpg' }];
    const fac = await call('site.update', { section: 'faculty', data: { ...SITE_DEFAULTS.faculty, items: people } });
    assert.equal(fac.status, 200);
    assert.deepEqual(fac.data.data.items[0], { name: 'New Teacher', role: 'Assistant Teacher', qualification: '', experience: '', photo: 'https://example.com/a.jpg' });

    assert.equal((await call('site.update', { section: 'faculty', data: { ...SITE_DEFAULTS.faculty, items: [{ name: 'X', photo: 'javascript:alert(1)' }] } })).status, 400);
    assert.equal((await call('site.update', { section: 'general', data: { ...SITE_DEFAULTS.general, facebook_url: 'data:text/html,hi' } })).status, 400);
    assert.equal((await call('site.update', { section: 'hero', data: { ...SITE_DEFAULTS.hero, title: { $ne: 1 } } })).status, 400);
    assert.equal((await call('site.update', { section: 'nope', data: {} })).status, 400);
    assert.equal((await call('site.update', { section: '__proto__', data: {} })).status, 400);
    assert.equal((await call('site.update', { section: 'news', data: { ...SITE_DEFAULTS.news, items: 'not a list' } })).status, 400);

    assert.equal((await call('site.reset', { section: 'notice' })).status, 200);
    assert.equal((await call('site.reset', { section: 'faculty' })).status, 200);
    const back = (await call('site.get', {}, { auth: false })).data;
    assert.deepEqual(back.notice, SITE_DEFAULTS.notice);
    assert.equal(back.faculty.items.length, SITE_DEFAULTS.faculty.items.length);
  });

  await step('photos: upload is checked, stored and served with long caching', async () => {
    // 1×1 PNG
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const up = await call('media.upload', { data_url: `data:image/png;base64,${png}` });
    assert.equal(up.status, 200);
    assert.match(up.data.url, /^\/api\/media\?id=[0-9a-f-]{36}$/);

    const res = await handleMedia(new Request(`http://localhost:3100${up.data.url}`));
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'image/png');
    assert.match(res.headers.get('cache-control'), /immutable/);
    assert.equal(Buffer.from(await res.arrayBuffer()).toString('base64'), png);

    assert.equal((await handleMedia(new Request('http://localhost:3100/api/media?id=../../etc'))).status, 404);
    assert.equal((await handleMedia(new Request(`http://localhost:3100/api/media?id=${crypto.randomUUID()}`))).status, 404);
    assert.equal((await call('media.upload', { data_url: `data:image/jpeg;base64,${png}` })).status, 400); // not really a JPEG
    assert.equal((await call('media.upload', { data_url: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' })).status, 400);
    assert.equal((await call('media.upload', { data_url: 'https://example.com/x.png' })).status, 400);
  });

  await step('enquiries: visitors can send, admin can read, mark and delete', async () => {
    const visitor = { auth: false, headers: { 'x-forwarded-for': '198.51.100.7' } };
    assert.equal((await call('enquiry.submit', { kind: 'admission', name: 'Parent One', phone: '+91 98765 43210', student_class: 'Class II', student_name: 'Kid' }, visitor)).status, 200);
    assert.equal((await call('enquiry.submit', { kind: 'general', name: 'Visitor', phone: '9876543210', message: 'When is the office open?' }, visitor)).status, 200);
    assert.equal((await call('enquiry.submit', { kind: 'general', name: 'Visitor', phone: '9876543210' }, visitor)).status, 400); // message required
    assert.equal((await call('enquiry.submit', { name: 'Bad', phone: 'call me maybe' }, visitor)).status, 400);
    assert.equal((await call('enquiry.submit', { name: 'Bad', phone: '9876543210', email: 'not-an-email' }, visitor)).status, 400);
    // honeypot: looks successful, stores nothing
    assert.equal((await call('enquiry.submit', { name: 'Bot', phone: '9876543210', message: 'spam', website: 'http://spam' }, visitor)).status, 200);

    const list = (await call('enquiries.list')).data;
    assert.equal(list.length, 2);
    assert.ok(list.every((e) => e.status === 'new' && e.ip_hash === undefined));
    assert.equal((await call('stats.get')).data.newEnquiries, 2);
    const admission = list.find((e) => e.kind === 'admission');
    assert.equal(admission.student_class, 'Class II');

    assert.equal((await call('enquiries.update', { id: admission.id, status: 'done' })).status, 200);
    assert.equal((await call('enquiries.update', { id: admission.id, status: 'archived' })).status, 400);
    assert.equal((await call('stats.get')).data.newEnquiries, 1);
    assert.equal((await call('enquiries.delete', { id: admission.id })).status, 200);
    assert.equal((await call('enquiries.list')).data.length, 1);

    // a 6th message from the same address within an hour is refused
    for (let i = 0; i < 3; i += 1) await call('enquiry.submit', { name: 'Again', phone: '9876543210', message: `hi ${i}` }, visitor);
    assert.equal((await call('enquiry.submit', { name: 'Again', phone: '9876543210', message: 'one more' }, visitor)).status, 429);
    assert.equal((await call('enquiry.submit', { name: 'Other', phone: '9876543210', message: 'hi' }, { auth: false, headers: { 'x-forwarded-for': '198.51.100.8' } })).status, 200);
  });

  await step('chest numbers: saved, unique among current students, shown with winners', async () => {
    const a = await call('students.add', { student: { name: 'Chest One', class: '7-A', roll_number: 1, house_id: orion.id, chest_number: 501 } });
    assert.equal(a.status, 200);
    assert.equal(a.data.chest_number, '501');
    const dup = await call('students.add', { student: { name: 'Chest Two', class: '7-A', roll_number: 2, house_id: titans.id, chest_number: '501' } });
    assert.equal(dup.status, 409);
    assert.match(dup.error, /chest number/i);
    const b = await call('students.add', { student: { name: 'Chest Two', class: '7-A', roll_number: 2, house_id: titans.id, chest_number: '502' } });
    assert.equal(b.status, 200);
    assert.equal((await call('students.update', { id: b.data.id, updates: { chest_number: '501' } })).status, 409);
    assert.equal((await call('students.add', { student: { name: 'Bad photo', class: '7-A', roll_number: 3, house_id: titans.id, photo_url: 'javascript:alert(1)' } })).status, 400);
    // a removed student's chest number can be reused
    await call('students.delete', { id: b.data.id });
    assert.equal((await call('students.add', { student: { name: 'Chest Three', class: '7-A', roll_number: 4, house_id: titans.id, chest_number: '502' } })).status, 200);

    const comp = (await call('competitions.add', { competition: { name: 'Chest Race', type: 'Sports', competition_date: '2026-11-02', status: 'upcoming' } })).data;
    await call('results.save', { competition_id: comp.id, results: [{ student_id: a.data.id, position: 1, points_earned: 10 }] });
    const winner = (await call('dashboard.get', {}, { auth: false })).data.results.find((r) => r.id === comp.id).winners[0];
    assert.equal(winner.chest_number, '501');
    assert.equal((await call('participation.list', { competition_id: comp.id })).data[0].students.chest_number, '501');
    await call('competitions.delete', { id: comp.id });
  });

  await step('excel import: all-or-nothing checks, then adds new and updates matching students', async () => {
    assert.equal((await call('students.import', { rows: [] })).status, 400);
    assert.equal((await call('students.import', { rows: [{ name: 'X', class: '1', roll_number: '1', house: 'Orion' }] }, { auth: false })).status, 401);

    const before = (await call('students.list')).data.length;
    const bad = await call('students.import', { rows: [
      { __row: 2, name: 'Good Kid', class: 'Class V', roll_number: '1', house: 'orion', chest_number: '601' },
      { __row: 3, name: 'Nowhere Kid', class: 'Class V', roll_number: '2', house: 'Atlantis' },
      { __row: 4, name: '', class: 'Class V', roll_number: '3', house: 'Titans' },
      { __row: 5, name: 'Twin', class: 'Class V', roll_number: '1', house: 'Titans' },
      { __row: 6, name: 'Same Chest', class: 'Class V', roll_number: '6', house: 'Titans', chest_number: '601' },
      { __row: 7, name: 'Bad roll', class: 'Class V', roll_number: 'abc', house: 'Titans' },
    ] });
    assert.equal(bad.status, 200);
    assert.equal(bad.data.imported, false);
    const msgs = bad.data.errors.join('\n');
    assert.equal(bad.data.errorCount, 6, msgs);
    assert.match(msgs, /Row 3: House "Atlantis" not found/);
    assert.match(msgs, /Row 5: Roll no\. 1 in class Class V is also given to row 2/);
    assert.match(msgs, /Row 2: Roll no\. 1 in class Class V is also given to row 5/);
    assert.match(msgs, /Row 6: Chest number 601 is also on row 2/);
    assert.equal((await call('students.list')).data.length, before, 'nothing saved when any row is wrong');

    const ok = await call('students.import', { rows: [
      { __row: 2, name: 'Import Kid', class: 'Class V', roll_number: '1', house: 'orion', chest_number: '601', contact_number: '9876543210' },
      { __row: 3, name: 'Import Kid Two', class: 'Class V', roll_number: '2', house: 'Spartans' },
      // same chest number as the saved "Chest One" → updates that student (rename, new house)
      { __row: 4, name: 'Chest One Renamed', class: '7-A', roll_number: '1', house: 'Phoenix', chest_number: '501' },
    ] });
    assert.equal(ok.status, 200);
    assert.deepEqual({ imported: ok.data.imported, added: ok.data.added, updated: ok.data.updated }, { imported: true, added: 2, updated: 1 });
    const list = (await call('students.list')).data;
    assert.equal(list.length, before + 2);
    const renamed = list.find((s) => s.chest_number === '501');
    assert.equal(renamed.name, 'Chest One Renamed');
    assert.equal(renamed.houses.name, 'Phoenix');
    assert.equal(list.find((s) => s.name === 'Import Kid').chest_number, '601');
  });

  await step('excel import: class-wise roll numbers can be re-set and swapped; name + class matches too', async () => {
    const before = (await call('students.list')).data.length;
    // swap roll numbers 1 and 2 in Class V (matched by chest no. and by name + class)
    const swap = await call('students.import', { rows: [
      { __row: 2, name: 'Import Kid', class: 'Class V', roll_number: '2', house: 'Orion', chest_number: '601' },
      { __row: 3, name: 'Import Kid Two', class: 'Class V', roll_number: '1', house: 'Spartans', chest_number: '602' },
    ] });
    assert.equal(swap.status, 200, JSON.stringify(swap));
    assert.deepEqual({ imported: swap.data.imported, added: swap.data.added, updated: swap.data.updated }, { imported: true, added: 0, updated: 2 });
    let list = (await call('students.list')).data;
    assert.equal(list.length, before);
    assert.equal(list.find((s) => s.chest_number === '601').roll_number, 2);
    const two = list.find((s) => s.name === 'Import Kid Two');
    assert.equal(two.roll_number, 1);
    assert.equal(two.chest_number, '602', 'chest number added to the student matched by name + class');

    // promote a student to another class by chest number (no duplicate created)
    const moved = await call('students.import', { rows: [{ __row: 2, name: 'Import Kid', class: 'Class VI', roll_number: '1', house: 'Orion', chest_number: '601' }] });
    assert.equal(moved.data.updated, 1);
    list = (await call('students.list')).data;
    assert.equal(list.length, before);
    assert.equal(list.find((s) => s.chest_number === '601').class, 'Class VI');

    // a roll number held by a saved student who is not in the sheet is refused
    const clash = await call('students.import', { rows: [{ __row: 2, name: 'Newcomer', class: 'Class V', roll_number: '1', house: 'Titans' }] });
    assert.equal(clash.data.imported, false);
    assert.match(clash.data.errors[0], /Row 2: Roll no\. 1 in class Class V is also given to Import Kid Two \(already saved\)/);
  });

  await step('competition results: 1st, 2nd, 3rd entered per category (Sub Junior / Junior / Senior)', async () => {
    const { categoryOf, inCategory } = await import('../shared/categories.js');
    assert.deepEqual(['2', 'Class IV', 'V', '7-A', 'Class VIII', 'X', '10-B', 'Nursery', 'KG', '1'].map(categoryOf),
      ['Sub Junior', 'Sub Junior', 'Junior', 'Junior', 'Senior', 'Senior', 'Senior', '', '', '']);
    assert.equal(inCategory('Class IX', 'Senior'), true);
    assert.equal(inCategory('Class IX', 'Junior'), false);
    assert.equal(inCategory('Nursery', 'General'), true);

    // One competition for everyone; results are entered 1st/2nd/3rd per category.
    const add = async (name, cls, roll) => (await call('students.add', { student: { name, class: cls, roll_number: roll, house_id: orion.id } })).data;
    const sj = [await add('Cat SJ One', '3', 91), await add('Cat SJ Two', '4', 91)];
    const jr = [await add('Cat JR One', '6', 91), await add('Cat JR Two', '6', 92), await add('Cat JR Four', '7', 91)];
    const sr = await add('Cat SR One', '9', 91);
    const c = (await call('competitions.add', { competition: { name: 'Sports Day Sprint', type: 'Sports', competition_date: '2026-11-03' } })).data;
    assert.equal((await call('results.save', { competition_id: c.id, results: [
      { student_id: sr.id, category: 'Super Senior', position: 1, points_earned: 10 },
    ] })).status, 400, 'unknown category refused');
    const saved = await call('results.save', { competition_id: c.id, results: [
      { student_id: sr.id, category: 'Senior', position: 1, points_earned: 10 },
      { student_id: jr[2].id, category: 'Junior', position: 4, points_earned: 0 },
      { student_id: jr[1].id, category: 'Junior', position: 2, points_earned: 7 },
      { student_id: jr[0].id, category: 'Junior', position: 1, points_earned: 10 },
      { student_id: sj[1].id, category: 'Sub Junior', position: 2, points_earned: 7 },
      { student_id: sj[0].id, category: 'Sub Junior', position: 1, points_earned: 10 },
    ] });
    assert.equal(saved.status, 200, JSON.stringify(saved));
    const entries = (await call('participation.list', { competition_id: c.id })).data;
    assert.equal(entries.find((e) => e.student_id === jr[1].id).category, 'Junior');
    // Public results: grouped Sub Junior → Junior → Senior, top three places of each only.
    const result = (await call('dashboard.get', {}, { auth: false })).data.results.find((r) => r.id === c.id);
    assert.deepEqual(result.winners.map((w) => [w.category, w.position, w.name]), [
      ['Sub Junior', 1, 'Cat SJ One'], ['Sub Junior', 2, 'Cat SJ Two'],
      ['Junior', 1, 'Cat JR One'], ['Junior', 2, 'Cat JR Two'],
      ['Senior', 1, 'Cat SR One'],
    ]);
    // The Houses page shows the latest two in full; every completed result is in the public archive.
    const dash = (await call('dashboard.get', {}, { auth: false })).data;
    assert.ok(dash.results.length <= 2);
    const archive = await call('results.archive', {}, { auth: false });
    assert.equal(archive.status, 200);
    const inArchive = archive.data.find((r) => r.id === c.id);
    assert.deepEqual(inArchive.winners.map((w) => w.name), result.winners.map((w) => w.name));
    assert.equal(JSON.stringify(archive.data).includes('contact_number'), false, 'no contact numbers in the archive');
    await call('competitions.delete', { id: c.id });
    for (const s of [...sj, ...jr, sr]) await call('students.delete', { id: s.id });
  });

  await step('General (house) competitions: whole houses win places; bonus and penalty points count', async () => {
    const pointsOf = async () => Object.fromEntries((await call('houses.list', {}, { auth: false })).data.map((h) => [h.name, h.total_points]));
    const solo = (await call('students.add', { student: { name: 'Choir Solo', class: '1', roll_number: 93, house_id: orion.id } })).data;
    const c = (await call('competitions.add', { competition: { name: 'House Choir', type: 'Cultural', format: 'general', competition_date: '2026-11-04' } })).data;
    assert.equal(c.format, 'general');
    await call('results.save', { competition_id: c.id, results: [] }); // recalculates every house total
    const before = await pointsOf();
    assert.equal((await call('competitions.add', { competition: { name: 'Bad', format: 'mixed', competition_date: '2026-11-04' } })).status, 400);
    // a whole house only fits the General category, and only once
    assert.equal((await call('results.save', { competition_id: c.id, results: [{ house_entry: true, house_id: orion.id, category: 'Junior', position: 1, points_earned: 10 }] })).status, 400);
    assert.equal((await call('results.save', { competition_id: c.id, results: [
      { house_entry: true, house_id: orion.id, category: 'General', position: 1, points_earned: 10 },
      { house_entry: true, house_id: orion.id, category: 'General', position: 2, points_earned: 7 },
    ] })).status, 400);
    const saved = await call('results.save', { competition_id: c.id, results: [
      { house_entry: true, house_id: titans.id, category: 'General', position: 1, points_earned: 20 },
      { house_entry: true, house_id: orion.id, category: 'General', position: 2, points_earned: 15 },
      { student_id: solo.id, category: 'General', position: 3, points_earned: 5 },
    ] });
    assert.equal(saved.status, 200, JSON.stringify(saved));
    const winners = (await call('dashboard.get', {}, { auth: false })).data.results.find((r) => r.id === c.id).winners;
    assert.deepEqual(winners.map((w) => [w.category, w.position, w.name, Boolean(w.house_entry)]), [
      ['General', 1, 'Titans', true], ['General', 2, 'Orion', true], ['General', 3, 'Choir Solo', false],
    ]);
    let now = await pointsOf();
    assert.equal(now.Titans - before.Titans, 20);
    assert.equal(now.Orion - before.Orion, 20, `15 for the house place + 5 for its student: ${JSON.stringify({ before, now })}`);

    // bonus and penalty points
    assert.equal((await call('points.add', { adjustment: { house_id: orion.id, points: 5, reason: 'Discipline', date: '2026-11-05' } }, { auth: false })).status, 401);
    assert.equal((await call('points.add', { adjustment: { house_id: orion.id, points: 0, reason: 'x', date: '2026-11-05' } })).status, 400);
    assert.equal((await call('points.add', { adjustment: { house_id: orion.id, points: 5, reason: '', date: '2026-11-05' } })).status, 400);
    const bonus = await call('points.add', { adjustment: { house_id: orion.id, points: 5, reason: 'Discipline in assembly', date: '2026-11-05' } });
    const penalty = await call('points.add', { adjustment: { house_id: titans.id, points: -3, reason: 'Late coming', date: '2026-11-06' } });
    assert.equal(bonus.status, 200);
    now = await pointsOf();
    assert.equal(now.Orion - before.Orion, 25);
    assert.equal(now.Titans - before.Titans, 17);
    const pub = (await call('dashboard.get', {}, { auth: false })).data.adjustments;
    // A penalty's reason (it may name a student) is never sent to visitors; the admin still gets it.
    assert.deepEqual(pub.slice(0, 2).map((a) => [a.house, a.points, a.reason]), [['Titans', -3, undefined], ['Orion', 5, 'Discipline in assembly']]);
    const pubList = (await call('points.list', {}, { auth: false })).data;
    assert.equal(pubList.length, pub.length);
    assert.ok(pubList.every((a) => a.points > 0 || !('reason' in a)));
    assert.ok((await call('points.list', { all: true }, { auth: false })).data.every((a) => a.points > 0 || !('reason' in a)));
    assert.equal((await call('points.list', { all: true })).data.find((a) => a.id === penalty.data.id).reason, 'Late coming');

    await call('points.delete', { id: bonus.data.id });
    await call('points.delete', { id: penalty.data.id });
    await call('competitions.delete', { id: c.id });
    await call('students.delete', { id: solo.id });
    assert.deepEqual(await pointsOf(), before, 'totals back where they were');
  });

  await step('slideshow (/slide): settings are public to read, admin-only to change, and kept in range', async () => {
    const first = await call('slideshow.get', {}, { auth: false });
    assert.equal(first.status, 200);
    assert.equal(first.data.slides.length, 9);
    const slides = first.data.slides.map((s) => ({ ...s, enabled: s.key === 'leaderboard' || s.key === 'notices' }));
    slides.find((s) => s.key === 'leaderboard').countdown = 5;
    slides.find((s) => s.key === 'leaderboard').seconds = 9999; // too long → kept at 600
    assert.equal((await call('slideshow.update', { settings: { slides } }, { auth: false })).status, 401);
    assert.equal((await call('slideshow.update', { settings: { slides: slides.map((s) => ({ ...s, enabled: false })) } })).status, 400, 'at least one slide');
    const saved = await call('slideshow.update', { settings: { transition: 'zoom', show_ticker: false, slides: [{ key: 'nope' }, ...slides.reverse()] } });
    assert.equal(saved.status, 200, JSON.stringify(saved));
    const read = (await call('slideshow.get', {}, { auth: false })).data;
    assert.equal(read.transition, 'zoom');
    assert.equal(read.show_ticker, false);
    assert.ok(read.updated_at);
    assert.deepEqual(read.slides.filter((s) => s.enabled).map((s) => s.key), ['leaderboard', 'notices'], 'order kept as sent');
    const board = read.slides.find((s) => s.key === 'leaderboard');
    assert.deepEqual([board.countdown, board.seconds], [5, 600]);
    assert.equal(read.slides.some((s) => s.key === 'nope'), false);
    await call('slideshow.update', { settings: { slides: first.data.slides } });
  });

  await step('slideshow: Latest results can show the latest N or chosen competitions in order', async () => {
    const first = (await call('slideshow.get', {}, { auth: false })).data;
    assert.deepEqual(first.results, { mode: 'latest', count: 1, ids: [] });
    const a = (await call('competitions.add', { competition: { name: 'Screen A', type: 'Sports', competition_date: '2026-10-01', status: 'completed' } })).data;
    const b = (await call('competitions.add', { competition: { name: 'Screen B', type: 'Cultural', competition_date: '2026-10-02', status: 'ongoing' } })).data;
    const c = (await call('competitions.add', { competition: { name: 'Screen C', type: 'Cultural', competition_date: '2026-10-03', status: 'upcoming' } })).data;
    const kid = (await call('students.add', { student: { name: 'Screen Kid', class: '5-A', roll_number: 77, house_id: orion.id } })).data;
    for (const comp of [a, b]) {
      assert.equal((await call('results.save', { competition_id: comp.id, results: [{ student_id: kid.id, position: 1, points_earned: 5, category: 'Junior' }] })).status, 200);
    }
    assert.equal((await call('slideshow.choices', {}, { auth: false })).status, 401);
    const choices = (await call('slideshow.choices')).data;
    assert.equal(choices.find((x) => x.id === b.id).results, 1);
    assert.equal(choices.find((x) => x.id === c.id).results, 0);

    // Chosen, in the admin's order: B (going on) before A; C has no results so it is skipped; junk ids are dropped.
    const saved = await call('slideshow.update', { settings: { ...first, results: { mode: 'chosen', count: 99, ids: [b.id, c.id, a.id, b.id, '$bad id', 'no-such'] } } });
    assert.equal(saved.status, 200);
    assert.deepEqual(saved.data.results, { mode: 'chosen', count: 1, ids: [b.id, c.id, a.id, 'no-such'] });
    const shown = (await call('slideshow.results', {}, { auth: false })).data;
    assert.deepEqual(shown.map((x) => x.name), ['Screen B', 'Screen A']);
    assert.equal(shown[0].winners[0].name, 'Screen Kid');

    // Latest N: newest completed first.
    await call('slideshow.update', { settings: { ...first, results: { mode: 'latest', count: 2, ids: [] } } });
    const latest = (await call('slideshow.results', {}, { auth: false })).data;
    assert.ok(latest.length >= 1 && latest.length <= 2);
    assert.ok(latest.every((x) => x.status === 'completed'));

    await call('slideshow.update', { settings: first });
    for (const comp of [a, b, c]) await call('competitions.delete', { id: comp.id });
    await call('students.delete', { id: kid.id });
  });

  await step('awards: admin-only, worked out from points, ties go to more 1st/2nd/3rd places, groups can be chosen', async () => {
    assert.equal((await call('awards.get', {}, { auth: false })).status, 401);
    assert.equal((await call('awards.settings', { settings: {} }, { auth: false })).status, 401);
    const add = async (name, cls, roll) => (await call('students.add', { student: { name, class: cls, roll_number: roll, house_id: orion.id } })).data;
    const w1 = await add('Award Writer One', '6', 81);
    const w2 = await add('Award Writer Two', '7', 81);
    const s1 = await add('Award Senior One', '9', 81);
    const comp = async (name, type) => (await call('competitions.add', { competition: { name, type, competition_date: '2026-10-05' } })).data;
    const poem = await comp('Award Poem Writing', 'Cultural');
    const essay = await comp('Award Essay Writing', 'Cultural');
    const sprint = await comp('Award Sprint', 'Sports');
    const later = await comp('Award Not Yet Held', 'Cultural');
    const save = async (c, results) => assert.equal((await call('results.save', { competition_id: c.id, results })).status, 200);
    await save(poem, [{ student_id: w1.id, category: 'Junior', position: 1, points_earned: 400 }, { student_id: w2.id, category: 'Junior', position: 2, points_earned: 300 }]);
    await save(essay, [{ student_id: w2.id, category: 'Junior', position: 1, points_earned: 200 }, { student_id: w1.id, category: 'Junior', position: 3, points_earned: 100 }]);
    await save(sprint, [{ student_id: s1.id, category: 'Senior', position: 1, points_earned: 600 }]);

    const { autoInGroup } = await import('../shared/awards.js');
    const isWriting = (name) => autoInGroup('writing', { name, type: 'Cultural' });
    assert.deepEqual(['Handwriting (Hindi)', 'Essay Writing (English)', 'Short Story', 'Story Completion', 'News Reporting', 'Newspaper', 'Caption Writing', 'Poem Writing'].filter((n) => !isWriting(n)), []);
    assert.deepEqual(['READING (English)', 'Pencil Drawing', 'Painting (Sub-Junior)', 'Quiz', 'Drama', 'Assamese Poem Recitation'].filter(isWriting), []);
    const award = (data, key) => data.awards.find((a) => a.key === key);
    let data = (await call('awards.get')).data;
    assert.equal(data.awards.length, 8);
    assert.ok(data.progress.waiting.some((c) => c.name === 'Award Not Yet Held'));
    // W1 and W2 both have 500 points and one 1st place — W2 wins on more 2nd places.
    const writing = award(data, 'writing-junior');
    assert.deepEqual(writing.winners.map((w) => [w.name, w.points, w.firsts, w.seconds, w.thirds]), [['Award Writer Two', 500, 1, 1, 0]]);
    assert.match(writing.tie_note, /2nd places/);
    assert.equal(writing.runners_up[0].name, 'Award Writer One');
    assert.equal(award(data, 'merit-junior').winners[0].name, 'Award Writer Two');
    assert.deepEqual(award(data, 'talent').winners.map((w) => w.name), ['Award Senior One']);
    assert.deepEqual(award(data, 'sports').winners.map((w) => w.name), ['Award Senior One']);
    assert.equal(award(data, 'merit-senior').winners[0].entries[0].competition, 'Award Sprint');
    assert.equal(award(data, 'writing-senior').winners.some((w) => w.name === 'Award Senior One'), false, 'sports do not count for writing');
    assert.equal(data.groups.writing.competitions.find((c) => c.id === poem.id).suggested, true);
    assert.equal(data.groups.sports.competitions.find((c) => c.id === poem.id).counted, false);

    // The admin picks which competitions count: only the poem for writing, nothing for sports.
    const saved = await call('awards.settings', { settings: { event_name: '  Test Fest  ', writing_ids: [poem.id, '$bad', poem.id], sports_ids: [] } });
    assert.equal(saved.status, 200, JSON.stringify(saved));
    data = saved.data;
    assert.deepEqual(data.settings, { event_name: 'Test Fest', writing_ids: [poem.id], sports_ids: [] });
    assert.deepEqual(award(data, 'writing-junior').winners.map((w) => w.name), ['Award Writer One']);
    assert.equal(award(data, 'writing-junior').tie_note, '');
    assert.equal(award(data, 'sports').winners.length, 0);
    assert.equal(data.groups.sports.automatic, false);

    // Joint winners when level on points and on 1st, 2nd and 3rd places.
    await save(essay, [{ student_id: w2.id, category: 'Junior', position: 1, points_earned: 200 }, { student_id: w1.id, category: 'Junior', position: 2, points_earned: 100 }]);
    await save(poem, [{ student_id: w1.id, category: 'Junior', position: 1, points_earned: 400 }, { student_id: w2.id, category: 'Junior', position: 2, points_earned: 300 }]);
    await call('awards.settings', { settings: { writing_ids: null, sports_ids: null } });
    data = (await call('awards.get')).data;
    assert.equal(data.event_name, 'Galactica 2k26', 'back to the default name');
    const joint = award(data, 'writing-junior');
    assert.deepEqual(joint.winners.map((w) => w.name).sort(), ['Award Writer One', 'Award Writer Two']);
    assert.equal(joint.joint, true);
    assert.equal((await call('awards.settings', { settings: 'nope' })).status, 400);

    await db.collection('admin_settings').deleteOne({ _id: 'awards' });
    for (const c of [poem, essay, sprint, later]) await call('competitions.delete', { id: c.id });
    for (const s of [w1, w2, s1]) await call('students.delete', { id: s.id });
  });

  await step('live points switch: hides points, ranks, results and bonus/penalty from the website; admin panel still sees all', async () => {
    assert.equal((await call('scores.visibility', {}, { auth: false })).status, 401);
    assert.equal((await call('scores.setVisibility', { show: false }, { auth: false })).status, 401);
    assert.equal((await call('scores.visibility')).data.show, true, 'shown until the admin hides them');
    assert.equal((await call('scores.setVisibility', { show: 'no' })).status, 400);
    const adj = (await call('points.add', { adjustment: { house_id: orion.id, points: 5, reason: 'Switch test', date: '2026-10-01' } })).data;
    assert.ok((await call('houses.list', {}, { auth: false })).data.every((h) => typeof h.total_points === 'number'));
    assert.ok((await call('points.list', {}, { auth: false })).data.length > 0);

    assert.equal((await call('scores.setVisibility', { show: false })).data.show, false);
    assert.equal((await call('scores.visibility')).data.show, false);
    const hiddenHouses = (list) => {
      assert.equal(list.length, 4);
      assert.ok(list.every((h) => !('total_points' in h) && h.scores_hidden === true && h.name));
      assert.deepEqual(list.map((h) => h.name), list.map((h) => h.name).sort((a, b) => a.localeCompare(b)), 'name order, no ranking');
    };
    // Visitors — and a signed-in admin browsing the website — see no points.
    for (const auth of [false, true]) {
      hiddenHouses((await call('houses.list', {}, { auth })).data);
      const dash = (await call('dashboard.get', {}, { auth })).data;
      assert.equal(dash.scores_hidden, true);
      hiddenHouses(dash.houses);
      assert.deepEqual([dash.results, dash.adjustments], [[], []]);
      assert.ok(Array.isArray(dash.upcoming));
      assert.deepEqual((await call('results.archive', {}, { auth })).data, []);
      assert.deepEqual((await call('slideshow.results', {}, { auth })).data, []);
      assert.deepEqual((await call('points.list', {}, { auth })).data, []);
    }
    // Asking for everything only works with an admin session.
    hiddenHouses((await call('houses.list', { all: true }, { auth: false })).data);
    assert.deepEqual((await call('points.list', { all: true }, { auth: false })).data, []);
    assert.ok((await call('houses.list', { all: true })).data.every((h) => typeof h.total_points === 'number'));
    assert.ok((await call('points.list', { all: true })).data.some((a) => a.id === adj.id));
    assert.ok((await call('dashboard.get', { all: true })).data.houses.every((h) => typeof h.total_points === 'number'));

    await call('scores.setVisibility', { show: true });
    assert.ok((await call('houses.list', {}, { auth: false })).data.every((h) => typeof h.total_points === 'number'));
    assert.equal((await call('dashboard.get', {}, { auth: false })).data.scores_hidden, undefined);
    await call('points.delete', { id: adj.id });
    await db.collection('admin_settings').deleteOne({ _id: 'public_scores' });
  });

  await step('page banners: editable, unsafe links refused', async () => {
    assert.equal(SITE_DEFAULTS.banners.news_image.startsWith('/images/'), true);
    const saved = await call('site.update', { section: 'banners', data: { ...SITE_DEFAULTS.banners, news_image: 'https://example.com/n.jpg' } });
    assert.equal(saved.status, 200);
    assert.equal((await call('site.get', {}, { auth: false })).data.banners.news_image, 'https://example.com/n.jpg');
    assert.equal((await call('site.update', { section: 'banners', data: { ...SITE_DEFAULTS.banners, about_image: 'javascript:alert(1)' } })).status, 400);
    await call('site.reset', { section: 'banners' });
  });

  await step('gallery: removed photos are deleted from storage unless still used elsewhere', async () => {
    const webp = (n) => `data:image/webp;base64,${Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 '), Buffer.alloc(16, n)]).toString('base64')}`;
    const a = (await call('media.upload', { data_url: webp(1) })).data;
    const b = (await call('media.upload', { data_url: webp(2) })).data;
    const photo = (url) => ({ image: url, title: '', category: 'Test Bulk', text: '' });
    const base = SITE_DEFAULTS.gallery;
    const usage0 = (await call('media.usage')).data;
    assert.ok(usage0.count >= 2 && usage0.bytes > 0);
    assert.equal((await call('media.usage', {}, { auth: false })).status, 401);

    let r = await call('site.update', { section: 'gallery', data: { ...base, items: [photo(a.url), photo(b.url), ...base.items] } });
    assert.equal(r.status, 200);
    assert.equal(r.data.freed, 0);
    // Photo A is also used as a page banner, so taking it out of the gallery must keep it.
    await call('site.update', { section: 'banners', data: { ...SITE_DEFAULTS.banners, news_image: a.url } });
    r = await call('site.update', { section: 'gallery', data: { ...base, items: base.items } });
    assert.equal(r.data.freed, 1); // B only
    assert.equal(await db.collection('media').countDocuments({ _id: { $in: [a.id, b.id] } }), 1);
    r = await call('site.reset', { section: 'banners' });
    assert.equal(r.data.freed, 1); // A is now unused everywhere
    assert.equal(await db.collection('media').countDocuments({ _id: { $in: [a.id, b.id] } }), 0);
    await call('site.reset', { section: 'gallery' });
    assert.equal((await call('site.update', { section: 'gallery', data: { ...base, items: Array(601).fill(photo('/images/x.jpg')) } })).status, 400);
  });

  await step("local password reset: refused unless it is the owner's own computer", async () => {
    cookie = '';
    const next = PASSWORD + '-local';
    const local = { headers: { 'x-hps-local': '1' } };
    assert.equal((await call('auth.session')).data.canLocalReset, false);
    assert.equal((await call('auth.localReset', { password: next })).status, 403); // ordinary visitor
    process.env.VERCEL = '1'; // on the live site, even a forged marker is refused
    assert.equal((await call('auth.localReset', { password: next }, local)).status, 403);
    assert.equal((await call('auth.session', {}, local)).data.canLocalReset, false);
    delete process.env.VERCEL;
    assert.equal((await call('auth.login', { password: next })).status, 401); // nothing changed so far
    assert.equal((await call('auth.session', {}, local)).data.canLocalReset, true);
    assert.equal((await call('auth.localReset', { password: 'short' }, local)).status, 400);
    assert.equal((await call('auth.localReset', { password: next }, local)).status, 200);
    assert.equal((await call('stats.get')).status, 200); // signed in straight away
    cookie = '';
    assert.equal((await call('auth.login', { password: PASSWORD })).status, 401);
    assert.equal((await call('auth.login', { password: next })).status, 200);
    await setAdminPassword(db, PASSWORD);
    await db.collection('login_attempts').deleteMany({});
  });

  console.log(`\nAll ${passed} checks passed against database "${dbName}".`);
} catch (err) {
  console.error(`\nFAILED after ${passed} passing checks:\n`, err);
  process.exitCode = 1;
} finally {
  await closeDb();
}
