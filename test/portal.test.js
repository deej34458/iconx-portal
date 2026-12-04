'use strict';
// Run: npm test   (uses an in-memory database and the SAMPLE fixtures; never touches real data)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { openDb } = require('../src/db');
const { setAdmin } = require('../src/auth');
const { createApp } = require('../src/server');

const FX = path.join(__dirname, 'fixtures');
const PASSWORD = 'Test-Password-1234';

test('full workflow', async (t) => {
  const db = openDb(':memory:');
  setAdmin(db, 'dee', PASSWORD);
  const server = createApp(db).listen(0);
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  let cookie = '';
  let csrf = '';
  const call = async (method, url, body) => {
    const r = await fetch(base + url, { method, redirect: 'manual', headers: { cookie, 'content-type': 'application/json', 'x-csrf-token': csrf }, body: body && JSON.stringify(body) });
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* not json */ }
    return { status: r.status, json, text, headers: r.headers };
  };
  const signIn = async () => {
    const r = await call('POST', '/admin/login', { username: 'dee', password: PASSWORD });
    assert.equal(r.status, 200);
    cookie = r.headers.get('set-cookie').split(';')[0];
    csrf = (await call('GET', '/admin/api/session')).json.csrf;
  };

  await t.test('public page has no private data', async () => {
    const r = await call('GET', '/');
    assert.equal(r.status, 200);
    assert.match(r.text, /mailto:dee@iconxpartners\.com/);
  });

  await t.test('signed-out visitors are blocked', async () => {
    assert.equal((await call('GET', '/admin')).status, 302);
    assert.equal((await call('GET', '/admin/assets/app.js')).status, 302);
    for (const u of ['/admin/api/opportunities', '/admin/api/contacts?q=uber', '/admin/api/export']) assert.equal((await call('GET', u)).status, 401);
    assert.equal((await call('POST', '/admin/login', { username: 'dee', password: 'nope' })).status, 401);
  });

  await signIn();

  await t.test('writes need the CSRF token', async () => {
    const saved = csrf;
    csrf = 'wrong';
    assert.equal((await call('POST', '/admin/api/opportunities', { brand: 'X' })).status, 403);
    csrf = saved;
  });

  await t.test('imports starter dashboard and contacts', async () => {
    const html = fs.readFileSync(path.join(FX, 'SAMPLE ICONX-Dashboard.html'), 'utf8');
    const p = await call('POST', '/admin/api/import/backup/preview', { filename: 'ICONX-Dashboard.html', content: html });
    assert.equal(p.json.incoming.opportunities, 10);
    assert.deepEqual(p.json.incoming.by_status, { Sent: 2, Draft: 8 });
    assert.equal((await call('POST', '/admin/api/import/backup/commit', { token: p.json.token })).status, 400, 'needs confirm');
    assert.equal((await call('POST', '/admin/api/import/backup/commit', { token: p.json.token, confirm: true })).status, 200);
    const files = ['SAMPLE Influencer Marketing Contacts.xlsx', 'SAMPLE File for NIL.xlsx'].map((n) => ({ name: n, base64: fs.readFileSync(path.join(FX, n)).toString('base64') }));
    const cp = await call('POST', '/admin/api/import/contacts/preview', { files });
    assert.equal(cp.json.total, 9);
    assert.equal(cp.json.duplicates, 2);
    const cc = await call('POST', '/admin/api/import/contacts/commit', { token: cp.json.token });
    assert.equal(cc.json.added, 9);
  });

  let uberOpp;
  let jordan;
  await t.test('search Uber, draft, copy leaves Draft, mark Sent', async () => {
    const s = await call('GET', '/admin/api/contacts?q=Uber');
    jordan = s.json.contacts.find((c) => c.first_name === 'Jordan' && c.linkedin);
    assert.ok(jordan && jordan.title && jordan.email && jordan.linkedin);
    assert.equal(jordan.verified, 0);
    uberOpp = (await call('GET', '/admin/api/opportunities')).json.opportunities.find((o) => o.brand === 'Uber');
    assert.equal(uberOpp.status, 'Draft');
    const g = await call('POST', '/admin/api/drafts/generate', { contact_id: jordan.id, opportunity_id: uberOpp.id, opportunity: { athlete_intro: 'a shortstop from Atlanta' } });
    assert.match(g.json.body, /^Hi Jordan,/);
    assert.match(g.json.body, /D\. Jenkins with ICONX/);
    assert.doesNotMatch(g.json.body, /founder|deck|attached/i);
    assert.equal(g.json.recipient, jordan.email);
    const saved = await call('POST', '/admin/api/drafts', { opportunity_id: uberOpp.id, contact_id: jordan.id, link_contact: true, recipient: g.json.recipient, subject: g.json.subject, body: g.json.body });
    assert.equal(saved.json.opportunity.status, 'Draft');
    assert.equal(saved.json.opportunity.contact_id, jordan.id);
    const m = await call('POST', `/admin/api/opportunities/${uberOpp.id}/mark-sent`, { date_sent: '2026-12-03', follow_up_date: '2026-12-10' });
    assert.equal(m.json.opportunity.status, 'Sent');
  });

  await t.test('changes survive sign-out and sign-in', async () => {
    assert.equal((await call('POST', '/admin/logout')).status, 200);
    assert.equal((await call('GET', '/admin/api/opportunities')).status, 401);
    await signIn();
    const o = (await call('GET', '/admin/api/opportunities')).json.opportunities.find((x) => x.id === uberOpp.id);
    assert.equal(o.status, 'Sent');
    assert.equal(o.date_sent, '2026-12-03');
    assert.equal(o.follow_up_date, '2026-12-10');
    assert.equal(o.draft_count, 1);
  });

  await t.test('only Won deals switched on reach the public site', async () => {
    assert.deepEqual((await (await fetch(base + '/partnerships.json')).json()), []);
    await call('PUT', `/admin/api/opportunities/${uberOpp.id}`, { show_on_site: true }); // still Sent: must stay private
    assert.deepEqual((await (await fetch(base + '/partnerships.json')).json()), []);
    await call('PUT', `/admin/api/opportunities/${uberOpp.id}`, { status: 'Won', show_on_site: true });
    const pub = await (await fetch(base + '/partnerships.json')).json();
    assert.deepEqual(pub, [{ brand: 'Uber', athlete_event: 'Sample Player C' }]);
    await call('PUT', `/admin/api/opportunities/${uberOpp.id}`, { status: 'Sent' });
    assert.deepEqual((await (await fetch(base + '/partnerships.json')).json()), []);
  });

  await t.test('outreach: Dec 3 creates a Dec 9 follow-up; later touches move it; history is kept', async () => {
    const o = (await call('POST', '/admin/api/opportunities', { brand: 'Test Brand', athlete_event: 'Test Athlete' })).json.opportunity;
    let r = await call('POST', `/admin/api/opportunities/${o.id}/outreach`, { method: 'Email', sent_date: '2026-12-03', recipient: 'a@example.com' });
    assert.equal(r.status, 200);
    assert.equal(r.json.opportunity.follow_up_date, '2026-12-09');
    assert.equal(r.json.opportunity.date_sent, '2026-12-03');
    assert.equal(r.json.opportunity.status, 'Sent');
    assert.equal(r.json.outreach.kind, 'initial');
    // Mark as sent (older endpoint name) behaves the same.
    const o2 = (await call('POST', '/admin/api/opportunities', { brand: 'Other Brand' })).json.opportunity;
    r = await call('POST', `/admin/api/opportunities/${o2.id}/mark-sent`, { date_sent: '2026-12-03' });
    assert.equal(r.json.opportunity.follow_up_date, '2026-12-09');
    // Across month and year ends.
    r = await call('POST', `/admin/api/opportunities/${o2.id}/outreach`, { method: 'Email', sent_date: '2026-12-28' });
    assert.equal(r.json.opportunity.follow_up_date, '2027-01-03');
    // A follow-up while still waiting: next date counts from the latest touch.
    r = await call('POST', `/admin/api/opportunities/${o.id}/outreach`, { method: 'Email', sent_date: '2026-12-10' });
    assert.equal(r.json.outreach.kind, 'follow_up');
    assert.equal(r.json.opportunity.follow_up_date, '2026-12-16');
    assert.equal(r.json.opportunity.date_sent, '2026-12-03');
    assert.equal(r.json.opportunity.outreach_count, 2);
    const latestId = r.json.outreach.id;
    // Editable follow-up date, and no follow-up at all.
    r = await call('PUT', `/admin/api/outreach/${latestId}`, { follow_up_date: '2026-12-18' });
    assert.equal(r.json.opportunity.follow_up_date, '2026-12-18');
    assert.equal((await call('POST', `/admin/api/opportunities/${o.id}/outreach`, { sent_date: '2026-12-11', follow_up_date: '2026-12-01' })).status, 400);
    // Deleting the latest touch falls back to the previous one.
    r = await call('DELETE', `/admin/api/outreach/${latestId}`);
    assert.equal(r.json.opportunity.follow_up_date, '2026-12-09');
    // A reply ends the unanswered-outreach stage; the history stays.
    r = await call('PUT', `/admin/api/opportunities/${o.id}`, { status: 'Replied' });
    assert.equal(r.json.opportunity.status, 'Replied');
    assert.equal(r.json.opportunity.outreach_count, 1);
    // Logging again while Replied keeps Replied (no going back to Sent).
    r = await call('POST', `/admin/api/opportunities/${o.id}/outreach`, { method: 'Email', sent_date: '2026-12-12' });
    assert.equal(r.json.opportunity.status, 'Replied');
    // Pasted message is stored exactly.
    const msg = 'Hi Lisa,\n\nLine two.\n\nThanks,\nD. Jenkins';
    r = await call('POST', `/admin/api/opportunities/${o.id}/outreach`, { method: 'Email', sent_date: '2026-12-13', subject: 'Hello', body: msg });
    assert.equal(r.json.outreach.body, msg);
  });

  await t.test('update-or-add import: run twice, no duplicates; older portals reject the file', async () => {
    const file = fs.readFileSync(path.join(FX, 'SAMPLE pipeline-update.json'), 'utf8');
    const { parseDashboard } = require('../src/importers');
    assert.throws(() => parseDashboard(file.replace('iconx-pipeline-update', 'x'), 'x.json'), /No opportunities/);
    const before = (await call('GET', '/admin/api/opportunities')).json.opportunities.length;
    const run = async () => {
      const p = await call('POST', '/admin/api/import/backup/preview', { filename: 'u.json', content: file });
      assert.equal(p.json.kind, 'pipeline-update');
      const c = await call('POST', '/admin/api/import/backup/commit', { token: p.json.token, confirm: true });
      return { preview: p.json, commit: c.json };
    };
    const first = await run();
    assert.deepEqual(first.preview.items.map((i) => i.action), ['update', 'update', 'add']); // Mi Tienda + Whataburger exist; T-Mobile is new
    const afterFirst = (await call('GET', '/admin/api/opportunities')).json.opportunities;
    assert.equal(afterFirst.length, before + 1);
    const second = await run();
    assert.deepEqual(second.preview.items.map((i) => i.action), ['update', 'update', 'update']);
    assert.deepEqual(second.preview.items.map((i) => i.outreach_new), [0, 0, 0]);
    const afterSecond = (await call('GET', '/admin/api/opportunities')).json.opportunities;
    assert.equal(afterSecond.length, before + 1);
    for (const brand of ['H-E-B / Mi Tienda', 'Whataburger', 'T-Mobile']) {
      const o = afterSecond.filter((x) => x.brand === brand);
      assert.equal(o.length, 1, brand);
      assert.equal(o[0].status, 'Sent');
      assert.equal(o[0].date_sent, '2026-12-03');
      assert.equal(o[0].follow_up_date, '2026-12-09');
      assert.equal(o[0].outreach_count, 1, brand);
      assert.equal(o[0].athlete_event, 'Yordan Álvarez');
    }
    const tm = afterSecond.find((x) => x.brand === 'T-Mobile');
    assert.equal(tm.last_method, 'Form submission');
    assert.equal(tm.notes.split('$100,000').length - 1, 1);
    const heb = afterSecond.find((x) => x.brand === 'H-E-B / Mi Tienda');
    assert.equal(heb.contact_name, 'Sample Contact');
    assert.equal(heb.campaign_name, 'A Taste of Home');
  });

  await t.test('strict import adds a new campaign instead of overwriting another one for the same brand', async () => {
    const file = fs.readFileSync(path.join(FX, 'SAMPLE pipeline-update-2.json'), 'utf8');
    const before = (await call('GET', '/admin/api/opportunities')).json.opportunities;
    const oldUber = before.find((o) => o.brand === 'Uber');
    const run = async () => {
      const p = await call('POST', '/admin/api/import/backup/preview', { filename: 'u2.json', content: file });
      await call('POST', '/admin/api/import/backup/commit', { token: p.json.token, confirm: true });
      return p.json.items.map((i) => i.action);
    };
    assert.deepEqual(await run(), ['add', 'add', 'add', 'add']);
    assert.deepEqual(await run(), ['update', 'update', 'update', 'update']);
    const after = (await call('GET', '/admin/api/opportunities')).json.opportunities;
    assert.equal(after.length, before.length + 4);
    const ubers = after.filter((o) => o.brand === 'Uber');
    assert.equal(ubers.length, 2);
    const keptOld = ubers.find((o) => o.id === oldUber.id);
    assert.equal(keptOld.campaign_name, oldUber.campaign_name);
    const newUber = ubers.find((o) => o.id !== oldUber.id);
    assert.equal(newUber.campaign_name, 'Who Drove You?');
    assert.equal(newUber.athlete_event, 'Mike Cameron, Daz Cameron, and Yordan Álvarez');
    for (const o of after.filter((x) => ['Invisalign', 'Edible Arrangements', 'United Airlines'].includes(x.brand)).concat(newUber)) {
      assert.equal(o.status, 'Sent');
      assert.equal(o.date_sent, '2026-12-03');
      assert.equal(o.follow_up_date, '2026-12-09');
      assert.equal(o.outreach_count, 1);
    }
  });

  await t.test('backup export round-trips', async () => {
    const e = await call('GET', '/admin/api/export');
    assert.equal(e.json.app, 'iconx-portal');
    const p = await call('POST', '/admin/api/import/backup/preview', { filename: 'b.json', content: e.text });
    assert.equal(p.json.kind, 'iconx-backup');
    await call('POST', '/admin/api/import/backup/commit', { token: p.json.token, confirm: true });
    const after = (await call('GET', '/admin/api/export')).json;
    assert.deepEqual(after.opportunities, e.json.opportunities);
    assert.deepEqual(after.contacts, e.json.contacts);
    assert.deepEqual(after.drafts, e.json.drafts);
    assert.deepEqual(after.outreach, e.json.outreach);
    assert.ok(e.json.outreach.length > 0);
  });
});
