'use strict';
const ExcelJS = require('exceljs');
const JSON5 = require('json5');
const { Readable } = require('stream');
const { STAGES } = require('./db');

// ---------- small helpers ----------
const keyOf = (s) => String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]/g, '');
const clean = (s) => String(s == null ? '' : s).replace(/ /g, ' ').replace(/[ \t]+/g, ' ').trim();
const EMAIL_RE = /[A-Za-z0-9._%+'-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const EMAIL_RE_G = new RegExp(EMAIL_RE.source, 'g');
const LINKEDIN_RE = /(?:https?:\/\/)?(?:[a-z]{2,3}\.)?linkedin\.com\/[^\s,;"'<>]+/i;

function normLinkedIn(u) {
  const s = clean(u).toLowerCase().replace(/^https?:\/\//, '').replace(/^[a-z]{2,3}\.linkedin/, 'linkedin').replace(/^www\./, '');
  return s.split(/[?#]/)[0].replace(/\/+$/, '');
}
function fullLinkedIn(u) {
  const s = clean(u);
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) return s;
  if (/linkedin\.com/i.test(s)) return 'https://' + s.replace(/^\/+/, '');
  return s;
}
function normName(first, last) {
  return keyOf(`${first} ${last}`);
}
function normCompany(c) {
  return keyOf(String(c || '').replace(/\b(inc|llc|ltd|corp|corporation|co|company|the)\b\.?/gi, ''));
}

function toDate(v) {
  if (v == null || v === '') return null;
  if (v instanceof Date && !isNaN(v)) return v.toISOString().slice(0, 10);
  const s = clean(v);
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (m) {
    const y = m[3].length === 2 ? '20' + m[3] : m[3];
    return `${y}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  }
  return null; // unknown -> blank
}

function normStatus(v) {
  const s = clean(v).toLowerCase();
  if (!s) return 'Draft';
  const exact = STAGES.find((st) => st.toLowerCase() === s);
  if (exact) return exact;
  if (/won|signed|closed[\s-]*won|booked/.test(s)) return 'Won';
  if (/negotiat|proposal|terms|contract/.test(s)) return 'Negotiating';
  if (/meeting|call|scheduled/.test(s)) return 'Meeting';
  if (/repl|respond|response|interested/.test(s)) return 'Replied';
  if (/closed|lost|dead|pass|declin|no\b/.test(s)) return 'Closed';
  if (/sent|emailed|pitched|awaiting|outreach|contacted|follow/.test(s)) return 'Sent';
  return 'Draft';
}

// ---------- spreadsheets ----------
const HEADER_MAP = {
  first_name: ['firstname', 'first', 'fname', 'givenname', 'contactfirstname'],
  last_name: ['lastname', 'last', 'lname', 'surname', 'familyname', 'contactlastname'],
  full_name: ['name', 'fullname', 'contactname', 'contact', 'person', 'pointofcontact', 'poc', 'decisionmaker', 'influencername', 'athletename', 'player', 'playername'],
  company: ['company', 'companyname', 'organization', 'organisation', 'org', 'brand', 'brandname', 'account', 'accountname', 'employer', 'business', 'school', 'university', 'college', 'team', 'agency', 'sponsor'],
  title: ['title', 'jobtitle', 'position', 'role', 'designation', 'jobrole', 'jobfunction'],
  email: ['email', 'workemail', 'emailaddress', 'businessemail', 'email1', 'primaryemail', 'contactemail', 'emails', 'workemailaddress'],
  linkedin: ['linkedin', 'linkedinurl', 'linkedinprofile', 'linkedinlink', 'liurl', 'profileurl', 'personlinkedinurl', 'linkedinprofileurl'],
  phone: ['phone', 'phonenumber', 'mobile', 'mobilephone', 'cell', 'cellphone', 'directphone', 'workphone', 'telephone', 'tel', 'officephone', 'directdial'],
  notes: ['notes', 'note', 'comments', 'comment', 'remarks', 'details'],
};
const SECONDARY_EMAIL = ['personalemail', 'email2', 'secondaryemail', 'otheremail', 'altemail'];

function matchHeader(h) {
  const raw = clean(h);
  // Header labels are short words, never URLs, emails, or phone numbers.
  if (!raw || raw.length > 40 || /[@\/]|\.\w|\d{3}/.test(raw)) return null;
  const k = keyOf(raw);
  if (!k) return null;
  for (const [field, list] of Object.entries(HEADER_MAP)) if (list.includes(k)) return field;
  if (SECONDARY_EMAIL.includes(k)) return 'email2';
  // fuzzy fallbacks
  if (k.includes('linkedin')) return 'linkedin';
  if (k.includes('email')) return 'email';
  if (k.includes('phone') || k.includes('mobile')) return 'phone';
  if (k.includes('jobtitle')) return 'title';
  if (k.includes('company') || k.includes('organization')) return 'company';
  if (k.includes('firstname')) return 'first_name';
  if (k.includes('lastname')) return 'last_name';
  return null;
}

function cellText(cell) {
  let v = cell && cell.value;
  if (v == null) return { text: '', link: '' };
  let link = (cell.hyperlink && String(cell.hyperlink)) || '';
  if (typeof v === 'object' && !(v instanceof Date)) {
    if (v.hyperlink) link = String(v.hyperlink);
    if (Array.isArray(v.richText)) v = v.richText.map((r) => r.text).join('');
    else if ('text' in v) v = typeof v.text === 'object' && v.text && v.text.richText ? v.text.richText.map((r) => r.text).join('') : v.text;
    else if ('result' in v) v = v.result;
    else if ('error' in v) v = '';
  }
  if (v instanceof Date) return { text: v.toISOString().slice(0, 10), link };
  link = link.replace(/^mailto:/i, '');
  return { text: clean(v), link };
}

async function loadWorkbook(name, buffer) {
  const wb = new ExcelJS.Workbook();
  if (/\.csv$/i.test(name)) {
    await wb.csv.read(Readable.from(buffer.toString('utf8')));
  } else if (/\.xlsx$|\.xlsm$/i.test(name)) {
    await wb.xlsx.load(buffer);
  } else {
    throw new Error(`${name}: unsupported file type. Save it as .xlsx or .csv and try again.`);
  }
  return wb;
}

function sheetRows(ws) {
  const rows = [];
  ws.eachRow({ includeEmpty: false }, (row) => {
    const cells = [];
    for (let c = 1; c <= Math.max(row.cellCount, ws.columnCount || 0); c++) cells.push(cellText(row.getCell(c)));
    rows.push(cells);
  });
  return rows;
}

function findHeader(rows) {
  let best = { idx: -1, score: 0, map: [] };
  rows.slice(0, 15).forEach((cells, idx) => {
    const map = cells.map((c) => matchHeader(c.text));
    const score = new Set(map.filter(Boolean)).size;
    if (score > best.score) best = { idx, score, map };
  });
  return best.score >= 2 ? best : null;
}

function splitName(full) {
  let s = clean(full);
  if (!s) return ['', ''];
  if (s.includes(',') && s.split(',').length === 2) {
    const [last, first] = s.split(',').map(clean);
    if (first && last && !first.includes(' ')) return [first, last];
  }
  const parts = s.split(' ');
  return [parts[0], parts.slice(1).join(' ')];
}

function rowToContact(cells, header, headers) {
  const c = { first_name: '', last_name: '', full_name: '', company: '', title: '', email: '', linkedin: '', phone: '', notes: '' };
  const extra = [];
  const extraEmails = [];
  cells.forEach((cell, i) => {
    const field = header ? header.map[i] : null;
    const text = cell.text;
    if (!text && !cell.link) return;
    if (field === 'email' || field === 'email2') {
      const found = (text + ' ' + cell.link).match(EMAIL_RE_G) || [];
      const uniq = [...new Set(found.map((e) => e.toLowerCase()))];
      if (field === 'email' && !c.email && uniq.length) c.email = uniq.shift();
      extraEmails.push(...uniq.filter((e) => e !== c.email));
      if (!found.length && text) extra.push(`${headers[i] || 'Email'}: ${text}`);
    } else if (field === 'linkedin') {
      const url = LINKEDIN_RE.test(cell.link) ? cell.link : (LINKEDIN_RE.test(text) ? text.match(LINKEDIN_RE)[0] : (cell.link || text));
      if (!c.linkedin) c.linkedin = fullLinkedIn(url);
    } else if (field === 'notes') {
      c.notes = c.notes ? `${c.notes}\n${text}` : text;
    } else if (field && field in c) {
      if (!c[field]) c[field] = text;
      else extra.push(`${headers[i] || field}: ${text}`);
    } else {
      // Unmapped column: look for an email / LinkedIn, otherwise keep it in notes.
      if (!c.email && EMAIL_RE.test(text)) { c.email = text.match(EMAIL_RE)[0].toLowerCase(); return; }
      if (!c.linkedin && (LINKEDIN_RE.test(text) || LINKEDIN_RE.test(cell.link))) { c.linkedin = fullLinkedIn(LINKEDIN_RE.test(cell.link) ? cell.link : text.match(LINKEDIN_RE)[0]); return; }
      if (header) extra.push(`${headers[i] || `Column ${i + 1}`}: ${text}`);
      else extra.push(text);
    }
  });
  if (!c.first_name && !c.last_name && c.full_name) [c.first_name, c.last_name] = splitName(c.full_name);
  if (extraEmails.length) extra.unshift(`Other email: ${extraEmails.join(', ')}`);
  if (extra.length) c.notes = [c.notes, ...extra].filter(Boolean).join('\n');
  delete c.full_name;
  return c;
}

function isUsable(c) {
  const hasName = !!(c.first_name || c.last_name);
  if (c.email || c.linkedin || c.phone) return true;
  return hasName && !!(c.company || c.title);
}

function looksLikeHeaderRepeat(cells, headers) {
  if (!headers.length) return false;
  let same = 0;
  cells.forEach((c, i) => { if (c.text && headers[i] && keyOf(c.text) === keyOf(headers[i])) same++; });
  return same >= 2;
}

async function parseContactFiles(files) {
  const sheets = [];
  const contacts = [];
  for (const f of files) {
    const wb = await loadWorkbook(f.name, f.buffer);
    wb.eachSheet((ws) => {
      const rows = sheetRows(ws);
      const header = findHeader(rows);
      const headers = header ? rows[header.idx].map((c) => c.text) : [];
      const dataRows = header ? rows.slice(header.idx + 1) : rows;
      let usable = 0;
      let skipped = 0;
      for (const cells of dataRows) {
        if (!cells.some((c) => c.text || c.link)) continue;
        if (looksLikeHeaderRepeat(cells, headers)) { skipped++; continue; }
        const c = rowToContact(cells, header, headers);
        if (!isUsable(c)) { skipped++; continue; }
        c.source_file = f.name;
        c.source_sheet = ws.name;
        contacts.push(c);
        usable++;
      }
      sheets.push({ file: f.name, sheet: ws.name, header_found: !!header, usable, skipped });
    });
  }
  return { sheets, contacts };
}

// Flags likely duplicates against existing DB contacts and earlier rows in the same batch.
function flagDuplicates(incoming, existing) {
  const byEmail = new Map();
  const byLinkedIn = new Map();
  const byNameCo = new Map();
  const add = (c, ref) => {
    if (c.email) byEmail.set(c.email.toLowerCase(), ref);
    if (c.linkedin) byLinkedIn.set(normLinkedIn(c.linkedin), ref);
    const n = normName(c.first_name, c.last_name);
    if (n) byNameCo.set(`${n}|${normCompany(c.company)}`, ref);
  };
  existing.forEach((c) => add(c, { existingId: c.id, label: `${c.first_name} ${c.last_name}`.trim() || c.email }));
  incoming.forEach((c, i) => {
    let match = null;
    let reason = '';
    if (c.email && byEmail.has(c.email.toLowerCase())) { match = byEmail.get(c.email.toLowerCase()); reason = 'Same email'; }
    else if (c.linkedin && byLinkedIn.has(normLinkedIn(c.linkedin))) { match = byLinkedIn.get(normLinkedIn(c.linkedin)); reason = 'Same LinkedIn'; }
    else {
      const n = normName(c.first_name, c.last_name);
      const k = `${n}|${normCompany(c.company)}`;
      if (n && byNameCo.has(k)) { match = byNameCo.get(k); reason = 'Same name and company'; }
    }
    if (match) {
      c._dup = { reason, ...match };
    } else {
      add(c, { batchIndex: i, label: `${c.first_name} ${c.last_name}`.trim() || c.email });
    }
  });
  return incoming;
}

// ---------- dashboard / backups ----------
const OPP_MAP = {
  brand: ['brand', 'brandname', 'company', 'sponsor', 'partner', 'client', 'business', 'target', 'targetbrand'],
  campaign_name: ['campaign', 'campaignname', 'campaigntitle', 'title', 'project', 'campaignconcept', 'name'],
  athlete_event: ['athlete', 'athleteevent', 'athleteorevent', 'player', 'event', 'talent', 'camp', 'athletename', 'playername'],
  campaign_idea: ['idea', 'campaignidea', 'concept', 'pitch', 'hook', 'description', 'angle', 'summary', 'creative'],
  athlete_intro: ['athleteintro', 'intro', 'introduction', 'athletefacts', 'facts', 'bio', 'about'],
  brand_fit: ['fit', 'brandfit', 'whyfit', 'why', 'whyitfits', 'rationale'],
  ask: ['ask', 'cta', 'calltoaction', 'request'],
  contact_name: ['contact', 'contactname', 'poc', 'decisionmaker', 'person', 'recipient', 'recipientname'],
  email: ['email', 'contactemail', 'emailaddress', 'recipientemail', 'to'],
  status: ['status', 'stage', 'outreachstatus', 'pipeline', 'state'],
  date_sent: ['datesent', 'sent', 'sentdate', 'sentat', 'senddate', 'outreachdate', 'dateoutreach'],
  follow_up_date: ['followup', 'followupdate', 'followupon', 'nextfollowup', 'followupat', 'followupby', 'followupdue'],
  next_action: ['nextaction', 'nextstep', 'next', 'action', 'todo', 'nextsteps'],
  notes: ['notes', 'note', 'comments', 'comment'],
};

function mapOpportunity(raw) {
  const o = { brand: '', campaign_name: '', athlete_event: '', campaign_idea: '', athlete_intro: '', brand_fit: '', ask: '', contact_name: '', email: '', status: 'Draft', date_sent: null, follow_up_date: null, next_action: '', notes: '' };
  const leftovers = [];
  for (const [k, v] of Object.entries(raw || {})) {
    const kk = keyOf(k);
    let field = Object.keys(OPP_MAP).find((f) => OPP_MAP[f].includes(kk));
    if (kk === 'id' || kk === 'createdat' || kk === 'updatedat') continue;
    if (v && typeof v === 'object' && !Array.isArray(v) && (field === 'contact_name' || kk === 'contact')) {
      o.contact_name = clean(v.name || [v.firstName || v.first_name, v.lastName || v.last_name].filter(Boolean).join(' '));
      if (v.email) o.email = clean(v.email);
      continue;
    }
    if (Array.isArray(v)) {
      if (field === 'notes') o.notes = v.map((x) => (typeof x === 'object' ? clean(x.text || x.note || JSON.stringify(x)) : clean(x))).join('\n');
      continue;
    }
    if (!field) {
      if (v != null && v !== '' && typeof v !== 'object' && typeof v !== 'boolean') leftovers.push(`${k}: ${clean(v)}`);
      continue;
    }
    if (field === 'status') o.status = normStatus(v);
    else if (field === 'date_sent' || field === 'follow_up_date') o[field] = toDate(v);
    else if (!o[field]) o[field] = clean(v);
  }
  if (o.email) {
    const m = o.email.match(EMAIL_RE);
    o.email = m ? m[0].toLowerCase() : '';
  }
  if (leftovers.length) o.notes = [o.notes, ...leftovers].filter(Boolean).join('\n');
  return o;
}

function looksLikeOpportunities(arr) {
  if (!Array.isArray(arr) || !arr.length || !arr.every((x) => x && typeof x === 'object' && !Array.isArray(x))) return false;
  const keys = new Set(arr.flatMap((x) => Object.keys(x).map(keyOf)));
  return OPP_MAP.brand.some((k) => keys.has(k)) && [...OPP_MAP.campaign_name, ...OPP_MAP.athlete_event, ...OPP_MAP.campaign_idea, ...OPP_MAP.status].some((k) => keys.has(k));
}
function looksLikeContacts(arr) {
  if (!Array.isArray(arr) || !arr.length || !arr.every((x) => x && typeof x === 'object' && !Array.isArray(x))) return false;
  const keys = new Set(arr.flatMap((x) => Object.keys(x).map(keyOf)));
  return (keys.has('email') || keys.has('linkedin')) && !looksLikeOpportunities(arr);
}

function collectArrays(node, out = [], depth = 0) {
  if (depth > 6 || node == null) return out;
  if (Array.isArray(node)) {
    out.push(node);
    node.forEach((n) => collectArrays(n, out, depth + 1));
  } else if (typeof node === 'object') {
    Object.values(node).forEach((v) => collectArrays(typeof v === 'string' && /^\s*[[{]/.test(v) ? tryParse(v) : v, out, depth + 1));
  }
  return out;
}
function tryParse(s) {
  try { return JSON.parse(s); } catch { try { return JSON5.parse(s); } catch { return null; } }
}

// Find array literals of objects inside HTML/JS without executing any code.
function arraysFromScript(text) {
  const found = [];
  const re = /\[\s*\{/g;
  let m;
  while ((m = re.exec(text))) {
    const start = m.index;
    let depth = 0, i = start, quote = null;
    for (; i < text.length; i++) {
      const ch = text[i];
      if (quote) {
        if (ch === '\\') { i++; continue; }
        if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
      if (ch === '/' && text[i + 1] === '/') { const nl = text.indexOf('\n', i); i = nl < 0 ? text.length : nl; continue; }
      if (ch === '/' && text[i + 1] === '*') { const e = text.indexOf('*/', i + 2); i = e < 0 ? text.length : e + 1; continue; }
      if (ch === '[' || ch === '{') depth++;
      else if (ch === ']' || ch === '}') { depth--; if (depth === 0) break; }
    }
    const literal = text.slice(start, i + 1).replace(/`([^`$]*)`/g, (_, s) => JSON.stringify(s));
    const parsed = tryParse(literal);
    if (Array.isArray(parsed)) { found.push(parsed); re.lastIndex = i + 1; }
  }
  return found;
}

function mapContact(raw) {
  const c = { first_name: '', last_name: '', company: '', title: '', email: '', linkedin: '', phone: '', notes: '', source_file: '', source_sheet: '', verified: 0 };
  for (const [k, v] of Object.entries(raw || {})) {
    if (v == null || typeof v === 'object') continue;
    const field = matchHeader(k);
    const kk = keyOf(k);
    if (kk === 'verified') { c.verified = v === true || v === 1 || v === '1' || v === 'true' ? 1 : 0; continue; }
    if (kk === 'sourcesheet') { c.source_sheet = clean(v); continue; }
    if (kk === 'sourcefile') { c.source_file = clean(v); continue; }
    if (field === 'full_name') { if (!c.first_name && !c.last_name) [c.first_name, c.last_name] = splitName(v); }
    else if (field === 'email2') c.notes = [c.notes, `Other email: ${clean(v)}`].filter(Boolean).join('\n');
    else if (field && field in c && !c[field]) c[field] = field === 'linkedin' ? fullLinkedIn(v) : clean(v);
  }
  return c;
}

function parseDashboard(text, filename) {
  const name = String(filename || '');
  const trimmed = String(text || '').trim();
  let data = null;
  if (/^[[{]/.test(trimmed)) data = tryParse(trimmed);

  // Our own backup: exact restore.
  if (data && data.app === 'iconx-portal' && Array.isArray(data.opportunities)) {
    return {
      kind: 'iconx-backup',
      label: 'ICONX portal backup',
      opportunities: data.opportunities,
      contacts: Array.isArray(data.contacts) ? data.contacts : [],
      drafts: Array.isArray(data.drafts) ? data.drafts : [],
      outreach: Array.isArray(data.outreach) ? data.outreach : [],
    };
  }

  let arrays;
  let kind;
  if (data) { arrays = collectArrays(data); kind = 'dashboard-backup'; }
  else if (/<html|<script/i.test(trimmed) || /\.html?$/i.test(name)) { arrays = arraysFromScript(trimmed); kind = 'dashboard-html'; }
  else throw new Error('Could not read this file. Upload the ICONX-Dashboard.html file or a .json backup.');

  const oppArrays = arrays.filter(looksLikeOpportunities).sort((a, b) => b.length - a.length);
  const contactArrays = arrays.filter(looksLikeContacts).sort((a, b) => b.length - a.length);
  if (!oppArrays.length) throw new Error('No opportunities were found in this file.');

  let opportunities = oppArrays[0].map(mapOpportunity).filter((o) => o.brand || o.campaign_name || o.athlete_event);
  if (kind === 'dashboard-html') {
    // Starter rule: Mi Tienda and Whataburger are Sent; everything else Draft. Unknown dates stay blank.
    opportunities = opportunities.map((o) => ({ ...o, status: /mi\s*tienda|whataburger/i.test(o.brand) ? 'Sent' : 'Draft' }));
  }
  return {
    kind,
    label: kind === 'dashboard-html' ? 'Starter opportunities from dashboard HTML' : 'Original dashboard JSON backup',
    opportunities,
    contacts: contactArrays.length ? contactArrays[0].map(mapContact) : [],
    drafts: [],
  };
}

module.exports = { parseContactFiles, flagDuplicates, parseDashboard, mapOpportunity, normStatus, toDate, normLinkedIn };
