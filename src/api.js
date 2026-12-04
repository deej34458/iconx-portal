'use strict';
const express = require('express');
const crypto = require('crypto');
const { STAGES } = require('./db');
const { generateDraft } = require('./drafts');
const { parseContactFiles, flagDuplicates, parseDashboard, normStatus, toDate } = require('./importers');
const { createOutreach, METHODS } = require('./outreach');

const CONTACT_FIELDS = ['first_name', 'last_name', 'company', 'title', 'email', 'linkedin', 'phone', 'notes', 'source_file', 'source_sheet'];
const OPP_FIELDS = ['brand', 'campaign_name', 'athlete_event', 'campaign_idea', 'athlete_intro', 'brand_fit', 'ask', 'contact_name', 'email', 'next_action', 'notes'];

const str = (v, max = 5000) => String(v == null ? '' : v).slice(0, max).trim();
const intOrNull = (v) => (v === '' || v == null ? null : Number.isInteger(Number(v)) ? Number(v) : null);

function buildApi(db) {
  const r = express.Router();
  const outreach = createOutreach(db);

  // ---------- contacts ----------
  const contactById = db.prepare('SELECT * FROM contacts WHERE id = ?');

  function cleanContact(body) {
    const c = {};
    for (const f of CONTACT_FIELDS) c[f] = str(body[f], f === 'notes' ? 10000 : 500);
    c.email = c.email.toLowerCase();
    if (c.linkedin && !/^https?:\/\//i.test(c.linkedin) && /linkedin\.com/i.test(c.linkedin)) c.linkedin = 'https://' + c.linkedin;
    if (c.linkedin && !/^https?:\/\//i.test(c.linkedin)) c.linkedin = '';
    return c;
  }

  r.get('/contacts', (req, res) => {
    const q = str(req.query.q, 200);
    const filter = str(req.query.filter, 20);
    const where = [];
    const params = {};
    if (q) {
      params.q = `%${q.replace(/[\\%_]/g, (m) => '\\' + m)}%`;
      where.push(`(company LIKE @q ESCAPE '\\' OR title LIKE @q ESCAPE '\\' OR email LIKE @q ESCAPE '\\'
              OR first_name LIKE @q ESCAPE '\\' OR last_name LIKE @q ESCAPE '\\'
              OR (first_name || ' ' || last_name) LIKE @q ESCAPE '\\' OR notes LIKE @q ESCAPE '\\')`);
    }
    if (filter === 'unverified') where.push('verified = 0');
    if (filter === 'duplicates') where.push("duplicate_reason <> ''");
    params.starts = q ? `${q}%` : '';
    params.exact = q;
    const sql = `SELECT c.*, d.first_name AS dup_first, d.last_name AS dup_last, d.company AS dup_company, d.email AS dup_email
      FROM contacts c LEFT JOIN contacts d ON d.id = c.duplicate_of
      ${where.length ? 'WHERE ' + where.map((w) => w.replace(/\b(company|title|email|first_name|last_name|notes|verified|duplicate_reason)\b/g, 'c.$1')).join(' AND ') : ''}
      ORDER BY
        CASE WHEN @exact <> '' AND c.company = @exact COLLATE NOCASE THEN 0
             WHEN @starts <> '' AND c.company LIKE @starts THEN 1
             WHEN @exact <> '' AND c.company LIKE '%' || @exact || '%' THEN 2 ELSE 3 END,
        c.company COLLATE NOCASE, c.last_name COLLATE NOCASE, c.first_name COLLATE NOCASE
      LIMIT 300`;
    const rows = db.prepare(sql).all(params);
    const total = db.prepare('SELECT COUNT(*) n, SUM(verified = 0) unverified, SUM(duplicate_reason <> \'\') dups FROM contacts').get();
    res.json({ contacts: rows, totals: total });
  });

  r.get('/contacts/:id', (req, res) => {
    const c = contactById.get(req.params.id);
    if (!c) return res.status(404).json({ error: 'Contact not found.' });
    res.json({ contact: c });
  });

  r.post('/contacts', (req, res) => {
    const c = cleanContact(req.body || {});
    if (!c.first_name && !c.last_name && !c.email && !c.company) return res.status(400).json({ error: 'Add at least a name, company, or email.' });
    const info = db.prepare(`INSERT INTO contacts (${CONTACT_FIELDS.join(',')}, verified)
      VALUES (${CONTACT_FIELDS.map((f) => '@' + f).join(',')}, 1)`).run(c);
    res.status(201).json({ contact: contactById.get(info.lastInsertRowid) });
  });

  r.put('/contacts/:id', (req, res) => {
    const existing = contactById.get(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Contact not found.' });
    const c = cleanContact({ ...existing, ...req.body });
    const verified = req.body.verified === undefined ? existing.verified : (req.body.verified ? 1 : 0);
    db.prepare(`UPDATE contacts SET ${CONTACT_FIELDS.map((f) => `${f} = @${f}`).join(', ')}, verified = @verified, updated_at = datetime('now') WHERE id = @id`)
      .run({ ...c, verified, id: existing.id });
    // Keep the email on linked opportunities in sync when it was blank or matched the old email.
    db.prepare(`UPDATE opportunities SET email = @email, updated_at = datetime('now') WHERE contact_id = @id AND (email = '' OR email = @old)`)
      .run({ email: c.email, id: existing.id, old: existing.email });
    res.json({ contact: contactById.get(existing.id) });
  });

  r.delete('/contacts/:id', (req, res) => {
    db.prepare('DELETE FROM contacts WHERE id = ?').run(req.params.id);
    res.json({ ok: true });
  });

  r.post('/contacts/:id/resolve-duplicate', (req, res) => {
    const c = contactById.get(req.params.id);
    if (!c) return res.status(404).json({ error: 'Contact not found.' });
    const action = str(req.body.action, 10);
    if (action === 'keep') {
      db.prepare("UPDATE contacts SET duplicate_of = NULL, duplicate_reason = '', updated_at = datetime('now') WHERE id = ?").run(c.id);
      return res.json({ ok: true });
    }
    if (action === 'merge') {
      const orig = c.duplicate_of && contactById.get(c.duplicate_of);
      if (!orig) return res.status(400).json({ error: 'The original contact no longer exists. Choose Keep both instead.' });
      db.transaction(() => {
        const merged = {};
        for (const f of CONTACT_FIELDS) merged[f] = orig[f] || c[f];
        if (c.notes && orig.notes && !orig.notes.includes(c.notes)) merged.notes = `${orig.notes}\n${c.notes}`;
        if (c.source_sheet && orig.source_sheet && orig.source_sheet !== c.source_sheet) merged.source_sheet = `${orig.source_sheet}; ${c.source_sheet}`;
        db.prepare(`UPDATE contacts SET ${CONTACT_FIELDS.map((f) => `${f} = @${f}`).join(', ')}, updated_at = datetime('now') WHERE id = @id`).run({ ...merged, id: orig.id });
        db.prepare('UPDATE opportunities SET contact_id = ? WHERE contact_id = ?').run(orig.id, c.id);
        db.prepare('UPDATE drafts SET contact_id = ? WHERE contact_id = ?').run(orig.id, c.id);
        db.prepare('DELETE FROM contacts WHERE id = ?').run(c.id);
      })();
      return res.json({ ok: true, merged_into: orig.id });
    }
    if (action === 'delete') {
      db.prepare('DELETE FROM contacts WHERE id = ?').run(c.id);
      return res.json({ ok: true });
    }
    res.status(400).json({ error: 'Unknown action.' });
  });

  r.post('/contacts/:id/link', (req, res) => {
    const c = contactById.get(req.params.id);
    const oppId = intOrNull(req.body.opportunity_id);
    const o = oppId && oppById.get(oppId);
    if (!c || !o) return res.status(404).json({ error: 'Contact or opportunity not found.' });
    db.prepare(`UPDATE opportunities SET contact_id = ?, contact_name = ?, email = ?, updated_at = datetime('now') WHERE id = ?`)
      .run(c.id, `${c.first_name} ${c.last_name}`.trim(), c.email, o.id);
    res.json({ opportunity: oppRow(o.id) });
  });

  // ---------- opportunities ----------
  const oppById = db.prepare('SELECT * FROM opportunities WHERE id = ?');
  const oppSelect = `SELECT o.*, c.first_name AS c_first, c.last_name AS c_last, c.company AS c_company, c.title AS c_title,
      (SELECT COUNT(*) FROM drafts d WHERE d.opportunity_id = o.id) AS draft_count,
      (SELECT COUNT(*) FROM outreach x WHERE x.opportunity_id = o.id) AS outreach_count,
      (SELECT x.method FROM outreach x WHERE x.opportunity_id = o.id ORDER BY x.sent_date DESC, x.id DESC LIMIT 1) AS last_method,
      (SELECT x.sent_date FROM outreach x WHERE x.opportunity_id = o.id ORDER BY x.sent_date DESC, x.id DESC LIMIT 1) AS last_outreach_date,
      (SELECT x.recipient FROM outreach x WHERE x.opportunity_id = o.id ORDER BY x.sent_date DESC, x.id DESC LIMIT 1) AS last_recipient
      FROM opportunities o LEFT JOIN contacts c ON c.id = o.contact_id`;
  const oppRow = (id) => db.prepare(`${oppSelect} WHERE o.id = ?`).get(id);

  function cleanOpp(body) {
    const o = {};
    for (const f of OPP_FIELDS) o[f] = str(body[f], ['notes', 'campaign_idea', 'athlete_intro', 'brand_fit'].includes(f) ? 10000 : 500);
    o.email = o.email.toLowerCase();
    o.status = STAGES.includes(body.status) ? body.status : normStatus(body.status);
    o.date_sent = toDate(body.date_sent);
    o.follow_up_date = toDate(body.follow_up_date);
    o.contact_id = intOrNull(body.contact_id);
    if (o.contact_id && !contactById.get(o.contact_id)) o.contact_id = null;
    // Only Won deals can appear on the public site, and only when switched on.
    o.show_on_site = o.status === 'Won' && (body.show_on_site === true || body.show_on_site === 1 || body.show_on_site === '1') ? 1 : 0;
    return o;
  }
  const ALL_OPP = [...OPP_FIELDS, 'status', 'date_sent', 'follow_up_date', 'contact_id', 'show_on_site'];
  const insertOpp = db.prepare(`INSERT INTO opportunities (${ALL_OPP.join(',')}) VALUES (${ALL_OPP.map((f) => '@' + f).join(',')})`);

  r.get('/opportunities', (req, res) => {
    res.json({ opportunities: db.prepare(`${oppSelect} ORDER BY o.id`).all(), stages: STAGES });
  });

  r.post('/opportunities', (req, res) => {
    const o = cleanOpp(req.body || {});
    if (!o.brand && !o.athlete_event && !o.campaign_name) return res.status(400).json({ error: 'Add a brand, campaign, or athlete/event.' });
    const info = insertOpp.run(o);
    res.status(201).json({ opportunity: oppRow(info.lastInsertRowid) });
  });

  r.put('/opportunities/:id', (req, res) => {
    const existing = oppById.get(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Opportunity not found.' });
    const o = cleanOpp({ ...existing, ...req.body });
    db.prepare(`UPDATE opportunities SET ${ALL_OPP.map((f) => `${f} = @${f}`).join(', ')}, updated_at = datetime('now') WHERE id = @id`)
      .run({ ...o, id: existing.id });
    res.json({ opportunity: oppRow(existing.id) });
  });

  r.delete('/opportunities/:id', (req, res) => {
    db.prepare('DELETE FROM opportunities WHERE id = ?').run(req.params.id);
    res.json({ ok: true });
  });

  // Mark as sent / log a form submission / log a follow-up: all create an outreach entry.
  const sendErr = (res, e) => res.status(e.status || 500).json({ error: e.status ? e.message : 'Could not save that.' });
  r.post(['/opportunities/:id/mark-sent', '/opportunities/:id/outreach'], (req, res) => {
    const o = oppById.get(req.params.id);
    if (!o) return res.status(404).json({ error: 'Opportunity not found.' });
    try {
      const b = { ...(req.body || {}) };
      if (!b.sent_date && b.date_sent) b.sent_date = b.date_sent; // older clients
      const entry = db.transaction(() => outreach.log(o.id, b))();
      res.json({ outreach: entry, opportunity: oppRow(o.id) });
    } catch (e) { sendErr(res, e); }
  });
  r.get('/opportunities/:id/outreach', (req, res) => {
    res.json({ outreach: outreach.listFor(req.params.id), methods: METHODS });
  });
  r.put('/outreach/:id', (req, res) => {
    try {
      const entry = db.transaction(() => outreach.update(req.params.id, req.body || {}))();
      res.json({ outreach: entry, opportunity: oppRow(entry.opportunity_id) });
    } catch (e) { sendErr(res, e); }
  });
  r.delete('/outreach/:id', (req, res) => {
    const entry = outreach.getOne(req.params.id);
    if (!entry) return res.json({ ok: true });
    db.transaction(() => outreach.remove(entry.id))();
    res.json({ ok: true, opportunity: oppRow(entry.opportunity_id) });
  });

  // ---------- drafts ----------
  r.get('/drafts', (req, res) => {
    const oppId = intOrNull(req.query.opportunity_id);
    const rows = oppId
      ? db.prepare('SELECT * FROM drafts WHERE opportunity_id = ? ORDER BY updated_at DESC, id DESC').all(oppId)
      : db.prepare(`SELECT d.*, o.brand, o.athlete_event FROM drafts d JOIN opportunities o ON o.id = d.opportunity_id ORDER BY d.updated_at DESC, d.id DESC LIMIT 100`).all();
    res.json({ drafts: rows });
  });

  r.post('/drafts/generate', (req, res) => {
    const b = req.body || {};
    const contact = intOrNull(b.contact_id) ? contactById.get(intOrNull(b.contact_id)) : null;
    let opp = intOrNull(b.opportunity_id) ? oppById.get(intOrNull(b.opportunity_id)) : null;
    // Unsaved edits from the form win over stored values.
    opp = { ...(opp || {}), ...(b.opportunity || {}) };
    const draft = generateDraft({ contact, opportunity: opp, includeDeck: !!b.include_deck });
    const recipient = (contact && contact.email) || str(opp.email) || '';
    res.json({ ...draft, recipient });
  });

  r.post('/drafts', (req, res) => {
    const b = req.body || {};
    const contactId = intOrNull(b.contact_id);
    const contact = contactId ? contactById.get(contactId) : null;
    let oppId = intOrNull(b.opportunity_id);
    const result = db.transaction(() => {
      if (!oppId) {
        // Create the opportunity from the inline form; it starts in Draft.
        const o = cleanOpp({ ...(b.opportunity || {}), status: 'Draft', contact_id: contactId });
        if (!o.brand && contact) o.brand = contact.company;
        if (!o.email) o.email = str(b.recipient).toLowerCase();
        if (contact && !o.contact_name) o.contact_name = `${contact.first_name} ${contact.last_name}`.trim();
        if (!o.brand && !o.athlete_event && !o.campaign_name) throw Object.assign(new Error('Add a brand or athlete/event for the new opportunity.'), { status: 400 });
        oppId = insertOpp.run(o).lastInsertRowid;
      } else {
        const existing = oppById.get(oppId);
        if (!existing) throw Object.assign(new Error('Opportunity not found.'), { status: 404 });
        // Save any edited pitch details back to the opportunity, and link the contact if none is linked. Status is untouched.
        const patch = { ...existing };
        for (const f of ['athlete_event', 'athlete_intro', 'campaign_idea', 'brand_fit', 'ask', 'campaign_name']) {
          if (b.opportunity && typeof b.opportunity[f] === 'string') patch[f] = str(b.opportunity[f], 10000);
        }
        if (contact && (!existing.contact_id || b.link_contact)) {
          patch.contact_id = contact.id;
          patch.contact_name = `${contact.first_name} ${contact.last_name}`.trim();
          patch.email = contact.email || existing.email;
        }
        if (!patch.email && b.recipient) patch.email = str(b.recipient).toLowerCase();
        db.prepare(`UPDATE opportunities SET athlete_event=@athlete_event, athlete_intro=@athlete_intro, campaign_idea=@campaign_idea,
            brand_fit=@brand_fit, ask=@ask, campaign_name=@campaign_name, contact_id=@contact_id, contact_name=@contact_name, email=@email,
            updated_at = datetime('now') WHERE id=@id`).run(patch);
      }
      const draftId = intOrNull(b.draft_id);
      const row = { opportunity_id: oppId, contact_id: contact ? contact.id : null, recipient: str(b.recipient, 320), subject: str(b.subject, 300), body: str(b.body, 20000), include_deck: b.include_deck ? 1 : 0 };
      let id;
      if (draftId && db.prepare('SELECT id FROM drafts WHERE id = ? AND opportunity_id = ?').get(draftId, oppId)) {
        db.prepare(`UPDATE drafts SET contact_id=@contact_id, recipient=@recipient, subject=@subject, body=@body, include_deck=@include_deck, updated_at=datetime('now') WHERE id=@id`).run({ ...row, id: draftId });
        id = draftId;
      } else {
        id = db.prepare(`INSERT INTO drafts (opportunity_id, contact_id, recipient, subject, body, include_deck) VALUES (@opportunity_id, @contact_id, @recipient, @subject, @body, @include_deck)`).run(row).lastInsertRowid;
      }
      return { draft: db.prepare('SELECT * FROM drafts WHERE id = ?').get(id), opportunity: oppRow(oppId) };
    });
    try {
      res.json(result());
    } catch (e) {
      res.status(e.status || 500).json({ error: e.status ? e.message : 'Could not save the draft.' });
    }
  });

  r.delete('/drafts/:id', (req, res) => {
    db.prepare('DELETE FROM drafts WHERE id = ?').run(req.params.id);
    res.json({ ok: true });
  });

  // ---------- backup export / import ----------
  r.get('/export', (req, res) => {
    const payload = {
      app: 'iconx-portal',
      version: 1,
      exported_at: new Date().toISOString(),
      opportunities: db.prepare('SELECT * FROM opportunities ORDER BY id').all(),
      contacts: db.prepare('SELECT * FROM contacts ORDER BY id').all(),
      drafts: db.prepare('SELECT * FROM drafts ORDER BY id').all(),
      outreach: db.prepare('SELECT * FROM outreach ORDER BY id').all(),
    };
    const stamp = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Disposition', `attachment; filename="ICONX-backup-${stamp}.json"`);
    res.type('application/json').send(JSON.stringify(payload, null, 2));
  });

  // Parsed uploads wait here until confirmed (30 min).
  const pending = new Map();
  function stash(data) {
    for (const [k, v] of pending) if (Date.now() - v.at > 30 * 60000) pending.delete(k);
    const token = crypto.randomBytes(16).toString('hex');
    pending.set(token, { at: Date.now(), data });
    return token;
  }

  const counts = () => db.prepare(`SELECT (SELECT COUNT(*) FROM opportunities) opportunities, (SELECT COUNT(*) FROM contacts) contacts, (SELECT COUNT(*) FROM drafts) drafts, (SELECT COUNT(*) FROM outreach) outreach`).get();

  r.post('/import/backup/preview', (req, res) => {
    // "Update or add" files never replace anything.
    let maybe = null;
    try { maybe = JSON.parse(String(req.body.content || '')); } catch { /* not JSON */ }
    if (maybe && maybe.format === 'iconx-pipeline-update' && Array.isArray(maybe.updates)) {
      const plan = outreach.planUpdates(maybe.updates);
      const token = stash({ kind: 'pipeline-update', updates: maybe.updates });
      return res.json({
        token,
        kind: 'pipeline-update',
        label: 'Update or add opportunities',
        existing: counts(),
        items: plan.map((p) => ({
          brand: p.set.brand, campaign_name: p.set.campaign_name, athlete_event: p.set.athlete_event, status: p.set.status || '',
          action: p.match ? 'update' : 'add', match_id: p.match ? p.match.id : null,
          match_label: p.match ? [p.match.brand, p.match.campaign_name, p.match.athlete_event].filter(Boolean).join(', ') : '',
          ambiguous: p.ambiguous,
          outreach_new: p.outreach.filter((x) => !x.duplicateOf).length,
          outreach_existing: p.outreach.filter((x) => x.duplicateOf).length,
        })),
      });
    }
    try {
      const parsed = parseDashboard(str(req.body.content, 20 * 1024 * 1024), str(req.body.filename, 200));
      const token = stash(parsed);
      const byStatus = {};
      parsed.opportunities.forEach((o) => { const s = normStatus(o.status); byStatus[s] = (byStatus[s] || 0) + 1; });
      res.json({
        token,
        kind: parsed.kind,
        label: parsed.label,
        incoming: { opportunities: parsed.opportunities.length, contacts: parsed.contacts.length, drafts: parsed.drafts.length, outreach: (parsed.outreach || []).length, by_status: byStatus },
        existing: counts(),
        sample: parsed.opportunities.slice(0, 12).map((o) => ({ brand: o.brand, campaign_name: o.campaign_name, athlete_event: o.athlete_event, status: normStatus(o.status) })),
      });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  r.post('/import/backup/commit', (req, res) => {
    const item = pending.get(str(req.body.token, 64));
    if (!item) return res.status(400).json({ error: 'This preview expired. Choose the file again.' });
    if (req.body.confirm !== true) return res.status(400).json({ error: 'Confirmation required.' });
    if (item.data.kind === 'pipeline-update') {
      const results = outreach.applyUpdates(item.data.updates);
      pending.delete(str(req.body.token, 64));
      return res.json({ ok: true, results, now: counts() });
    }
    const parsed = item.data;
    const replaceContacts = parsed.kind === 'iconx-backup' || (parsed.contacts.length > 0 && req.body.replace_contacts === true);
    db.transaction(() => {
      if (parsed.kind === 'iconx-backup') {
        db.prepare('DELETE FROM outreach').run();
        db.prepare('DELETE FROM drafts').run();
        db.prepare('DELETE FROM opportunities').run();
        db.prepare('DELETE FROM contacts').run();
        const cCols = ['id', ...CONTACT_FIELDS, 'verified', 'duplicate_of', 'duplicate_reason', 'created_at', 'updated_at'];
        const insC = db.prepare(`INSERT INTO contacts (${cCols.join(',')}) VALUES (${cCols.map((c) => '@' + c).join(',')})`);
        parsed.contacts.map((c) => ({ ...c, duplicate_of: null })).forEach((c) => insC.run(Object.fromEntries(cCols.map((k) => [k, c[k] ?? (['duplicate_of', 'id'].includes(k) ? null : ['verified'].includes(k) ? 0 : ['created_at', 'updated_at'].includes(k) ? new Date().toISOString() : '')]))));
        const setDup = db.prepare('UPDATE contacts SET duplicate_of = ? WHERE id = ? AND EXISTS (SELECT 1 FROM contacts WHERE id = ?)');
        parsed.contacts.filter((c) => c.duplicate_of && c.id).forEach((c) => setDup.run(c.duplicate_of, c.id, c.duplicate_of));
        const oCols = ['id', ...ALL_OPP, 'created_at', 'updated_at'];
        const insO = db.prepare(`INSERT INTO opportunities (${oCols.join(',')}) VALUES (${oCols.map((c) => '@' + c).join(',')})`);
        parsed.opportunities.forEach((o) => {
          const clean = cleanOpp(o);
          insO.run({ ...clean, id: o.id ?? null, created_at: o.created_at || new Date().toISOString(), updated_at: o.updated_at || new Date().toISOString() });
        });
        const dCols = ['id', 'opportunity_id', 'contact_id', 'recipient', 'subject', 'body', 'include_deck', 'created_at', 'updated_at'];
        const insD = db.prepare(`INSERT INTO drafts (${dCols.join(',')}) VALUES (${dCols.map((c) => '@' + c).join(',')})`);
        const oppIds = new Set(db.prepare('SELECT id FROM opportunities').all().map((x) => x.id));
        const contactIds = new Set(db.prepare('SELECT id FROM contacts').all().map((x) => x.id));
        const xCols = ['id', 'opportunity_id', 'kind', 'method', 'sent_date', 'follow_up_date', 'recipient', 'subject', 'body', 'notes', 'created_at', 'updated_at'];
        const insX = db.prepare(`INSERT INTO outreach (${xCols.join(',')}) VALUES (${xCols.map((c) => '@' + c).join(',')})`);
        (parsed.outreach || []).filter((x) => oppIds.has(x.opportunity_id) && x.sent_date)
          .forEach((x) => insX.run(Object.fromEntries(xCols.map((k) => [k, x[k] ?? (['id', 'follow_up_date'].includes(k) ? null : k === 'kind' ? 'initial' : ['created_at', 'updated_at'].includes(k) ? new Date().toISOString() : '')]))));
        parsed.drafts.filter((d) => oppIds.has(d.opportunity_id)).map((d) => ({ ...d, contact_id: contactIds.has(d.contact_id) ? d.contact_id : null })).forEach((d) => insD.run(Object.fromEntries(dCols.map((k) => [k, d[k] ?? (['id', 'contact_id'].includes(k) ? null : k === 'include_deck' ? 0 : '')]))));
      } else {
        // Original dashboard (HTML starter data or its JSON backup): replace the pipeline.
        db.prepare('DELETE FROM outreach').run();
        db.prepare('DELETE FROM drafts').run();
        db.prepare('DELETE FROM opportunities').run();
        if (replaceContacts) db.prepare('DELETE FROM contacts').run();
        const contactsByEmail = new Map(db.prepare("SELECT id, email FROM contacts WHERE email <> ''").all().map((c) => [c.email.toLowerCase(), c.id]));
        if (parsed.contacts.length && replaceContacts) {
          const insC = db.prepare(`INSERT INTO contacts (${CONTACT_FIELDS.join(',')}, verified) VALUES (${CONTACT_FIELDS.map((f) => '@' + f).join(',')}, @verified)`);
          parsed.contacts.forEach((c) => {
            const id = insC.run({ ...cleanContact(c), source_file: c.source_file || 'Dashboard backup', verified: c.verified ? 1 : 0 }).lastInsertRowid;
            if (c.email) contactsByEmail.set(c.email.toLowerCase(), id);
          });
        }
        parsed.opportunities.forEach((o) => {
          const clean = cleanOpp(o);
          if (clean.email && contactsByEmail.has(clean.email)) clean.contact_id = contactsByEmail.get(clean.email);
          insertOpp.run(clean);
        });
      }
    })();
    pending.delete(str(req.body.token, 64));
    res.json({ ok: true, now: counts() });
  });

  r.post('/import/contacts/preview', async (req, res) => {
    try {
      const files = (Array.isArray(req.body.files) ? req.body.files : []).slice(0, 10).map((f) => ({
        name: str(f.name, 200).replace(/[^\w .()-]/g, ''),
        buffer: Buffer.from(String(f.base64 || ''), 'base64'),
      }));
      if (!files.length) return res.status(400).json({ error: 'Choose at least one .xlsx or .csv file.' });
      const { sheets, contacts } = await parseContactFiles(files);
      const existing = db.prepare('SELECT * FROM contacts').all();
      flagDuplicates(contacts, existing);
      const token = stash({ contacts });
      res.json({
        token,
        sheets,
        total: contacts.length,
        duplicates: contacts.filter((c) => c._dup).length,
        sample: contacts.slice(0, 8).map((c) => ({ name: `${c.first_name} ${c.last_name}`.trim(), company: c.company, title: c.title, email: c.email, sheet: c.source_sheet, duplicate: c._dup ? c._dup.reason : '' })),
      });
    } catch (e) {
      res.status(400).json({ error: e.message || 'Could not read that file.' });
    }
  });

  r.post('/import/contacts/commit', (req, res) => {
    const item = pending.get(str(req.body.token, 64));
    if (!item || !item.data.contacts) return res.status(400).json({ error: 'This preview expired. Choose the files again.' });
    const skipDupes = req.body.skip_duplicates === true;
    let added = 0, flagged = 0, skipped = 0;
    db.transaction(() => {
      const ins = db.prepare(`INSERT INTO contacts (${CONTACT_FIELDS.join(',')}, verified, duplicate_of, duplicate_reason)
        VALUES (${CONTACT_FIELDS.map((f) => '@' + f).join(',')}, 0, @duplicate_of, @duplicate_reason)`);
      const idsByIndex = new Map();
      item.data.contacts.forEach((c, i) => {
        if (c._dup && skipDupes) { skipped++; return; }
        let dupOf = null;
        if (c._dup) {
          dupOf = c._dup.existingId != null ? c._dup.existingId : idsByIndex.get(c._dup.batchIndex) ?? null;
          flagged++;
        }
        const row = {};
        for (const f of CONTACT_FIELDS) row[f] = str(c[f], f === 'notes' ? 10000 : 500);
        row.email = row.email.toLowerCase();
        const id = ins.run({ ...row, duplicate_of: dupOf, duplicate_reason: c._dup ? c._dup.reason : '' }).lastInsertRowid;
        idsByIndex.set(i, id);
        added++;
      });
    })();
    pending.delete(str(req.body.token, 64));
    res.json({ ok: true, added, flagged, skipped, now: counts() });
  });

  return r;
}

module.exports = { buildApi };
