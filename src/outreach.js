'use strict';
// Outreach history and follow-up rules.
// - Every email, form submission, or other touch is one row in `outreach`.
// - Follow-up defaults to 6 calendar days after the outreach date (dates are plain Eastern-time calendar days).
// - The opportunity's follow-up date always comes from its latest outreach, so logging a new follow-up
//   moves the next reminder forward from that latest touch.
// - Only opportunities still waiting on a reply (status "Sent") are flagged as due; history is never deleted.

const FOLLOW_UP_DAYS = 6;
const METHODS = ['Email', 'Form submission', 'LinkedIn', 'Phone call', 'Text message', 'In person', 'Other'];
const ACTIVE_OR_DONE = ['Replied', 'Meeting', 'Negotiating', 'Won', 'Closed'];

function isoDate(v) {
  const s = String(v == null ? '' : v).trim();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] ? s : null;
}

// Calendar-day math on the date itself, so daylight-saving changes can't shift it.
function addDays(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

function todayEastern() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

function normMethod(v) {
  const s = String(v || '').trim().toLowerCase();
  if (!s) return '';
  const hit = METHODS.find((m) => m.toLowerCase() === s);
  if (hit) return hit;
  if (/form/.test(s)) return 'Form submission';
  if (/mail/.test(s)) return 'Email';
  if (/linked/.test(s)) return 'LinkedIn';
  if (/phone|call/.test(s)) return 'Phone call';
  if (/text|sms/.test(s)) return 'Text message';
  if (/person|meet/.test(s)) return 'In person';
  return 'Other';
}

const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const parts = (s) => String(s || '').split(/[\/|]/).map(norm).filter(Boolean);
function overlaps(a, b) {
  return a.some((x) => b.some((y) => x === y || (x.length >= 3 && y.length >= 3 && (x.includes(y) || y.includes(x)))));
}

function createOutreach(db) {
  const str = (v, max = 20000) => String(v == null ? '' : v).slice(0, max).trim();

  const listFor = db.prepare('SELECT * FROM outreach WHERE opportunity_id = ? ORDER BY sent_date, id');
  const getOne = db.prepare('SELECT * FROM outreach WHERE id = ?');

  // Bring the opportunity's dates and status in line with its outreach history.
  function recompute(oppId) {
    const rows = listFor.all(oppId);
    if (!rows.length) return;
    const first = rows[0];
    const latest = rows[rows.length - 1];
    const opp = db.prepare('SELECT status, next_action FROM opportunities WHERE id = ?').get(oppId);
    const status = opp.status === 'Draft' ? 'Sent' : opp.status;
    const nextAction = latest.follow_up_date && (!opp.next_action || opp.next_action === 'Follow up') ? 'Follow up' : opp.next_action;
    db.prepare(`UPDATE opportunities SET date_sent = ?, follow_up_date = ?, status = ?, next_action = ?, updated_at = datetime('now') WHERE id = ?`)
      .run(first.sent_date, latest.follow_up_date || null, status, nextAction, oppId);
  }

  function cleanEntry(body, existing) {
    const src = { ...(existing || {}), ...(body || {}) };
    const sent = isoDate(src.sent_date);
    if (!sent) throw Object.assign(new Error('Enter the date you sent or submitted it.'), { status: 400 });
    let follow;
    // follow_up_date: missing -> default 6 days later; empty/null -> no follow-up; a date -> that date.
    if (body && Object.prototype.hasOwnProperty.call(body, 'follow_up_date')) {
      follow = body.follow_up_date === null || body.follow_up_date === '' ? null : isoDate(body.follow_up_date);
      if (body.follow_up_date && !follow) throw Object.assign(new Error('The follow-up date is not a valid date.'), { status: 400 });
    } else if (existing) {
      follow = existing.follow_up_date;
    } else {
      follow = addDays(sent, FOLLOW_UP_DAYS);
    }
    if (follow && follow < sent) throw Object.assign(new Error('The follow-up date can’t be before the outreach date.'), { status: 400 });
    return {
      method: normMethod(src.method),
      sent_date: sent,
      follow_up_date: follow,
      recipient: str(src.recipient, 320),
      subject: str(src.subject, 500),
      body: str(src.body, 50000),
      notes: str(src.notes, 5000),
    };
  }

  function log(oppId, body) {
    const e = cleanEntry(body);
    const count = db.prepare('SELECT COUNT(*) n FROM outreach WHERE opportunity_id = ?').get(oppId).n;
    const kind = body && (body.kind === 'initial' || body.kind === 'follow_up') ? body.kind : (count ? 'follow_up' : 'initial');
    const id = db.prepare(`INSERT INTO outreach (opportunity_id, kind, method, sent_date, follow_up_date, recipient, subject, body, notes)
      VALUES (@opportunity_id, @kind, @method, @sent_date, @follow_up_date, @recipient, @subject, @body, @notes)`)
      .run({ ...e, kind, opportunity_id: oppId }).lastInsertRowid;
    recompute(oppId);
    return getOne.get(id);
  }

  function update(id, body) {
    const existing = getOne.get(id);
    if (!existing) throw Object.assign(new Error('Outreach entry not found.'), { status: 404 });
    const e = cleanEntry(body, existing);
    const kind = body.kind === 'initial' || body.kind === 'follow_up' ? body.kind : existing.kind;
    db.prepare(`UPDATE outreach SET kind=@kind, method=@method, sent_date=@sent_date, follow_up_date=@follow_up_date, recipient=@recipient,
        subject=@subject, body=@body, notes=@notes, updated_at=datetime('now') WHERE id=@id`).run({ ...e, kind, id });
    recompute(existing.opportunity_id);
    return getOne.get(id);
  }

  function remove(id) {
    const existing = getOne.get(id);
    if (!existing) return;
    db.prepare('DELETE FROM outreach WHERE id = ?').run(id);
    recompute(existing.opportunity_id);
  }

  // ---------- "update or add" pipeline import ----------
  // File format: { "format": "iconx-pipeline-update", "version": 1, "updates": [ { "match": {...}, "set": {...}, "outreach": [...] } ] }
  // Nesting the fields under "set" means older versions of the portal reject this file instead of treating it as a full replacement.
  function findMatch(match, set) {
    const brands = [...parts(set.brand), ...(match.brands || []).flatMap(parts)];
    const athlete = norm(match.athlete_event || set.athlete_event);
    const campaigns = [...parts(set.campaign_name), ...(match.campaigns || []).flatMap(parts)];
    let c = db.prepare('SELECT * FROM opportunities ORDER BY id').all().filter((o) => brands.length && overlaps(parts(o.brand), brands));
    // "strict": the campaign must match too (or be blank), so a different campaign for the same brand is never overwritten.
    if (match.strict && campaigns.length) c = c.filter((o) => !o.campaign_name || overlaps(parts(o.campaign_name), campaigns));
    // Same brand = same opportunity. If a brand has several, prefer the same athlete, then the same campaign.
    if (c.length > 1 && athlete) {
      const sameAthlete = c.filter((o) => { const a = norm(o.athlete_event); return a && (a.includes(athlete) || athlete.includes(a)); });
      if (sameAthlete.length) c = sameAthlete;
    }
    if (c.length > 1 && campaigns.length) {
      const byCampaign = c.filter((o) => overlaps(parts(o.campaign_name), campaigns));
      if (byCampaign.length) c = byCampaign;
    }
    return { match: c[0] || null, ambiguous: c.length > 1 };
  }

  const ORDER = ['Draft', 'Sent', 'Replied', 'Meeting', 'Negotiating', 'Won', 'Closed'];

  function planUpdates(updates) {
    return updates.map((u) => {
      const set = u.set || {};
      const { match, ambiguous } = findMatch(u.match || {}, set);
      const existingOutreach = match ? listFor.all(match.id) : [];
      const outreach = (u.outreach || []).map((o) => {
        const key = `${isoDate(o.sent_date)}|${normMethod(o.method)}|${norm(o.recipient)}`;
        const dup = existingOutreach.find((x) => `${x.sent_date}|${x.method}|${norm(x.recipient)}` === key);
        return { entry: o, duplicateOf: dup ? dup.id : null };
      });
      return { set, match, ambiguous, outreach, notes_add: str(u.notes_add, 5000) };
    });
  }

  function applyUpdates(updates) {
    const results = [];
    db.transaction(() => {
      for (const p of planUpdates(updates)) {
        const s = p.set;
        let oppId;
        if (p.match) {
          const o = p.match;
          const nextStatus = s.status && ORDER.indexOf(s.status) > ORDER.indexOf(o.status) ? s.status : o.status; // never move backwards
          db.prepare(`UPDATE opportunities SET brand=@brand, campaign_name=@campaign_name, athlete_event=@athlete_event,
              contact_name=@contact_name, email=@email, status=@status, updated_at=datetime('now') WHERE id=@id`).run({
            id: o.id,
            brand: str(s.brand, 500) || o.brand,
            campaign_name: str(s.campaign_name, 500) || o.campaign_name,
            athlete_event: str(s.athlete_event, 500) || o.athlete_event,
            contact_name: s.contact_name !== undefined ? str(s.contact_name, 500) : o.contact_name,
            email: s.email !== undefined ? str(s.email, 320).toLowerCase() : o.email,
            status: nextStatus,
          });
          oppId = o.id;
        } else {
          oppId = db.prepare(`INSERT INTO opportunities (brand, campaign_name, athlete_event, contact_name, email, status)
              VALUES (?, ?, ?, ?, ?, ?)`).run(str(s.brand, 500), str(s.campaign_name, 500), str(s.athlete_event, 500),
            str(s.contact_name, 500), str(s.email, 320).toLowerCase(), ORDER.includes(s.status) ? s.status : 'Draft').lastInsertRowid;
        }
        if (p.notes_add) {
          const cur = db.prepare('SELECT notes FROM opportunities WHERE id = ?').get(oppId).notes;
          if (!cur.includes(p.notes_add)) {
            db.prepare(`UPDATE opportunities SET notes = ? WHERE id = ?`).run(cur ? `${cur}\n${p.notes_add}` : p.notes_add, oppId);
          }
        }
        // Link a saved contact with the same email, if the opportunity has none yet.
        const opp = db.prepare('SELECT contact_id, email FROM opportunities WHERE id = ?').get(oppId);
        if (!opp.contact_id && opp.email) {
          const c = db.prepare('SELECT id FROM contacts WHERE email = ? COLLATE NOCASE ORDER BY verified DESC, id LIMIT 1').get(opp.email);
          if (c) db.prepare('UPDATE opportunities SET contact_id = ? WHERE id = ?').run(c.id, oppId);
        }
        let logged = 0;
        let skipped = 0;
        for (const item of p.outreach) {
          if (item.duplicateOf) {
            // Already logged: only fill in subject/body if they were blank and the file has them.
            const x = getOne.get(item.duplicateOf);
            if ((!x.subject && item.entry.subject) || (!x.body && item.entry.body)) {
              db.prepare('UPDATE outreach SET subject = ?, body = ? WHERE id = ?').run(x.subject || str(item.entry.subject, 500), x.body || str(item.entry.body, 50000), x.id);
            }
            skipped++;
            continue;
          }
          log(oppId, item.entry);
          logged++;
        }
        if (s.next_action && !db.prepare('SELECT next_action FROM opportunities WHERE id = ?').get(oppId).next_action) {
          db.prepare('UPDATE opportunities SET next_action = ? WHERE id = ?').run(str(s.next_action, 500), oppId);
        }
        results.push({ id: oppId, updated: !!p.match, logged, skipped });
      }
    })();
    return results;
  }

  return { log, update, remove, recompute, listFor: (id) => listFor.all(id), getOne: (id) => getOne.get(id), planUpdates, applyUpdates };
}

module.exports = { createOutreach, addDays, todayEastern, isoDate, normMethod, METHODS, FOLLOW_UP_DAYS, ACTIVE_OR_DONE };
