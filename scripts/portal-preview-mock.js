/* Preview mode only: answers the portal's API calls in the browser with SAMPLE data.
   Nothing is saved; reloading the page resets everything. The real portal uses the server. */
(function () {
  'use strict';
  var STAGES = ['Draft', 'Sent', 'Replied', 'Meeting', 'Negotiating', 'Won', 'Closed'];
  var now = function () { return new Date().toISOString().slice(0, 19).replace('T', ' '); };
  var nextId = { c: 100, o: 100, d: 100 };

  function contact(id, first, last, company, title, email, linkedin, phone, sheet, file, dupOf, reason) {
    return { id: id, first_name: first, last_name: last, company: company, title: title, email: email, linkedin: linkedin || '', phone: phone || '', notes: '',
      source_file: file || 'SAMPLE Influencer Marketing Contacts.xlsx', source_sheet: sheet, verified: 0, duplicate_of: dupOf || null, duplicate_reason: reason || '', created_at: now(), updated_at: now() };
  }
  var contacts = [
    contact(1, 'Sample', 'Person', 'Mi Tienda', 'Brand Manager', 'sample.person@example.com', 'https://linkedin.com/in/sample-person', '555-0100', 'Brands - Food'),
    contact(2, 'Alex', 'Tester', 'Whataburger', 'Partnerships Lead', 'alex.tester@example.com', '', '', 'Brands - Food'),
    contact(3, 'Jordan', 'Sample', 'Uber', 'Head of Brand Partnerships', 'jordan.sample@example.com', 'https://www.linkedin.com/in/jordan-sample', '', 'Tech & Delivery'),
    contact(4, 'Casey', 'Example', 'Uber Eats', 'Senior Marketing Manager', 'casey.example@example.com', 'https://linkedin.com/in/casey-example/', '555-0111', 'Tech & Delivery'),
    contact(5, 'Morgan', 'Placeholder', 'Uber', 'Sports Marketing Director', 'morgan.placeholder@example.com', 'https://linkedin.com/in/morgan-placeholder', '', 'NIL Brands', 'SAMPLE File for NIL.xlsx'),
    contact(6, 'Casey', 'Example', 'Uber Eats', 'Sr. Marketing Mgr', 'casey.example@example.com', '', '', 'NIL Brands', 'SAMPLE File for NIL.xlsx', 4, 'Same email'),
    contact(7, 'Pat', 'Coach', 'Sample Youth Baseball Camp', '', 'pat.coach@example.com', '', '555-0122', 'Camps', 'SAMPLE File for NIL.xlsx'),
  ];
  function opp(id, brand, campaign, athlete, idea, status) {
    return { id: id, brand: brand, campaign_name: campaign, athlete_event: athlete, campaign_idea: idea, athlete_intro: '', brand_fit: '', ask: '',
      contact_id: null, contact_name: '', email: '', status: status, date_sent: null, follow_up_date: null, next_action: '', notes: '', show_on_site: 0, created_at: now(), updated_at: now() };
  }
  var opps = [
    opp(1, 'Mi Tienda', 'Hometown Heroes', 'Sample Player A', 'Bilingual in-store campaign', 'Sent'),
    opp(2, 'Whataburger', 'Late Night Slugger', 'Sample Player B', 'Post-game meal series', 'Sent'),
    opp(3, 'Uber', 'Ride to the Diamond', 'Sample Player C', 'Rides for families heading to youth camps', 'Draft'),
    opp(4, 'Brand D', 'Campaign D', 'Sample Camp D', 'Idea D', 'Draft'),
    opp(5, 'Brand E', 'Campaign E', 'Sample Player E', 'Idea E', 'Draft'),
    opp(6, 'Brand F', 'Campaign F', 'Sample Player F', 'Idea F', 'Draft'),
    opp(7, 'Brand G', 'Campaign G', 'Sample Event G', 'Idea G', 'Draft'),
    opp(8, 'Brand H', 'Campaign H', 'Sample Player H', 'Idea H', 'Draft'),
    opp(9, 'Brand I', 'Campaign I', 'Sample Player I', 'Idea I', 'Draft'),
    opp(10, 'Brand J', 'Campaign J', 'Sample Player J', 'Idea J', 'Draft'),
  ];
  var drafts = [];

  var byId = function (list, id) { return list.find(function (x) { return x.id === Number(id); }); };
  function oppOut(o) {
    var c = o.contact_id ? byId(contacts, o.contact_id) : null;
    return Object.assign({}, o, { c_first: c ? c.first_name : null, c_last: c ? c.last_name : null, c_company: c ? c.company : null, c_title: c ? c.title : null,
      draft_count: drafts.filter(function (d) { return d.opportunity_id === o.id; }).length });
  }
  function contactOut(c) {
    var d = c.duplicate_of ? byId(contacts, c.duplicate_of) : null;
    return Object.assign({}, c, { dup_first: d ? d.first_name : null, dup_last: d ? d.last_name : null, dup_company: d ? d.company : null, dup_email: d ? d.email : null });
  }
  var OPP_FIELDS = ['brand', 'campaign_name', 'athlete_event', 'campaign_idea', 'athlete_intro', 'brand_fit', 'ask', 'contact_name', 'email', 'next_action', 'notes', 'status', 'date_sent', 'follow_up_date', 'contact_id', 'show_on_site'];
  var C_FIELDS = ['first_name', 'last_name', 'company', 'title', 'email', 'linkedin', 'phone', 'notes'];
  function applyOpp(o, b) {
    OPP_FIELDS.forEach(function (f) { if (b[f] !== undefined) o[f] = b[f] === '' && /date|contact_id/.test(f) ? null : b[f]; });
    if (STAGES.indexOf(o.status) < 0) o.status = 'Draft';
    o.contact_id = o.contact_id ? Number(o.contact_id) : null;
    o.show_on_site = o.status === 'Won' && (b.show_on_site === true || o.show_on_site === 1 && b.show_on_site !== false) ? 1 : 0;
    o.updated_at = now();
    return o;
  }

  function route(method, path, body) {
    var url = new URL(path, 'http://x');
    var p = url.pathname.replace('/admin/api', '');
    var q = url.searchParams;
    var m;
    if (p === '/session') return { username: 'preview', csrf: 'preview' };
    if (p === '/opportunities' && method === 'GET') return { opportunities: opps.map(oppOut), stages: STAGES };
    if (p === '/opportunities' && method === 'POST') { var o = applyOpp(opp(++nextId.o, '', '', '', '', 'Draft'), body); opps.push(o); return { opportunity: oppOut(o) }; }
    if ((m = p.match(/^\/opportunities\/(\d+)\/mark-sent$/))) {
      var ms = byId(opps, m[1]);
      applyOpp(ms, { status: 'Sent', date_sent: body.date_sent, follow_up_date: body.follow_up_date || null });
      if (body.follow_up_date) ms.next_action = 'Follow up';
      return { opportunity: oppOut(ms) };
    }
    if ((m = p.match(/^\/opportunities\/(\d+)$/))) {
      if (method === 'DELETE') { opps = opps.filter(function (x) { return x.id !== Number(m[1]); }); drafts = drafts.filter(function (d) { return d.opportunity_id !== Number(m[1]); }); return { ok: true }; }
      return { opportunity: oppOut(applyOpp(byId(opps, m[1]), body)) };
    }
    if (p === '/contacts' && method === 'GET') {
      var term = (q.get('q') || '').toLowerCase();
      var filter = q.get('filter') || '';
      var list = contacts.filter(function (c) {
        if (filter === 'unverified' && c.verified) return false;
        if (filter === 'duplicates' && !c.duplicate_reason) return false;
        if (!term) return true;
        return [c.company, c.title, c.email, c.first_name, c.last_name, c.first_name + ' ' + c.last_name, c.notes].join('\n').toLowerCase().indexOf(term) >= 0;
      }).sort(function (a, b) {
        var r = function (c) { var co = c.company.toLowerCase(); return co === term ? 0 : co.indexOf(term) === 0 ? 1 : co.indexOf(term) >= 0 ? 2 : 3; };
        return r(a) - r(b) || a.company.localeCompare(b.company);
      });
      return { contacts: list.map(contactOut), totals: { n: contacts.length, unverified: contacts.filter(function (c) { return !c.verified; }).length, dups: contacts.filter(function (c) { return c.duplicate_reason; }).length } };
    }
    if (p === '/contacts' && method === 'POST') {
      var nc = { id: ++nextId.c, verified: 1, duplicate_of: null, duplicate_reason: '', source_file: '', source_sheet: '', created_at: now(), updated_at: now() };
      C_FIELDS.forEach(function (f) { nc[f] = body[f] || ''; });
      contacts.push(nc);
      return { contact: nc };
    }
    if ((m = p.match(/^\/contacts\/(\d+)\/resolve-duplicate$/))) {
      var dc = byId(contacts, m[1]);
      if (body.action === 'keep') { dc.duplicate_of = null; dc.duplicate_reason = ''; }
      else if (body.action === 'merge') { var orig = byId(contacts, dc.duplicate_of); C_FIELDS.forEach(function (f) { orig[f] = orig[f] || dc[f]; }); contacts = contacts.filter(function (x) { return x !== dc; }); }
      else contacts = contacts.filter(function (x) { return x !== dc; });
      return { ok: true };
    }
    if ((m = p.match(/^\/contacts\/(\d+)\/link$/))) {
      var lc = byId(contacts, m[1]); var lo = byId(opps, body.opportunity_id);
      lo.contact_id = lc.id; lo.contact_name = (lc.first_name + ' ' + lc.last_name).trim(); lo.email = lc.email;
      return { opportunity: oppOut(lo) };
    }
    if ((m = p.match(/^\/contacts\/(\d+)$/))) {
      var c = byId(contacts, m[1]);
      if (method === 'GET') return { contact: c };
      if (method === 'DELETE') { contacts = contacts.filter(function (x) { return x !== c; }); return { ok: true }; }
      C_FIELDS.forEach(function (f) { if (body[f] !== undefined) c[f] = body[f]; });
      if (body.verified !== undefined) c.verified = body.verified ? 1 : 0;
      return { contact: c };
    }
    if (p === '/drafts' && method === 'GET') return { drafts: drafts.filter(function (d) { return d.opportunity_id === Number(q.get('opportunity_id')); }).slice().reverse() };
    if (p === '/drafts/generate') {
      var gc = body.contact_id ? byId(contacts, body.contact_id) : null;
      var go = Object.assign({}, body.opportunity_id ? byId(opps, body.opportunity_id) : {}, body.opportunity || {});
      var g = window.__generateDraft({ contact: gc, opportunity: go, includeDeck: !!body.include_deck });
      return { subject: g.subject, body: g.body, recipient: (gc && gc.email) || go.email || '' };
    }
    if (p === '/drafts' && method === 'POST') {
      var sc = body.contact_id ? byId(contacts, body.contact_id) : null;
      var so;
      if (!body.opportunity_id) {
        so = applyOpp(opp(++nextId.o, '', '', '', '', 'Draft'), Object.assign({}, body.opportunity, { status: 'Draft' }));
        if (!so.brand && sc) so.brand = sc.company;
        opps.push(so);
      } else {
        so = byId(opps, body.opportunity_id);
        ['athlete_event', 'athlete_intro', 'campaign_idea', 'brand_fit', 'ask', 'campaign_name'].forEach(function (f) { if (body.opportunity && typeof body.opportunity[f] === 'string') so[f] = body.opportunity[f]; });
      }
      if (sc) { so.contact_id = sc.id; so.contact_name = (sc.first_name + ' ' + sc.last_name).trim(); so.email = sc.email || so.email; }
      if (!so.email && body.recipient) so.email = body.recipient;
      var d = body.draft_id ? drafts.find(function (x) { return x.id === body.draft_id; }) : null;
      if (!d) { d = { id: ++nextId.d, opportunity_id: so.id, created_at: now() }; drafts.push(d); }
      Object.assign(d, { contact_id: sc ? sc.id : null, recipient: body.recipient, subject: body.subject, body: body.body, include_deck: body.include_deck ? 1 : 0, updated_at: now() });
      return { draft: d, opportunity: oppOut(so) };
    }
    if ((m = p.match(/^\/drafts\/(\d+)$/))) { drafts = drafts.filter(function (x) { return x.id !== Number(m[1]); }); return { ok: true }; }
    if (p.indexOf('/import/') === 0) throw { status: 400, error: 'Imports work in the live portal. This preview uses sample data only.' };
    throw { status: 404, error: 'Not available in the preview.' };
  }

  var realFetch = window.fetch.bind(window);
  window.fetch = function (input, opts) {
    var url = typeof input === 'string' ? input : input.url;
    if (url.indexOf('/admin/') !== 0) return realFetch(input, opts);
    opts = opts || {};
    var method = (opts.method || 'GET').toUpperCase();
    var body = opts.body ? JSON.parse(opts.body) : {};
    var res;
    try { res = { status: 200, json: url === '/admin/logout' ? { ok: true } : route(method, url, body) }; }
    catch (e) { res = { status: e.status || 500, json: { error: e.error || 'Preview error.' } }; }
    return new Promise(function (resolve) {
      setTimeout(function () { resolve(new Response(JSON.stringify(res.json), { status: res.status, headers: { 'Content-Type': 'application/json' } })); }, 60);
    });
  };

  // Backup download in the preview: export the sample data.
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[href="/admin/api/export"]');
    if (!a) return;
    e.preventDefault();
    var blob = new Blob([JSON.stringify({ app: 'iconx-portal', version: 1, preview: true, opportunities: opps, contacts: contacts, drafts: drafts }, null, 2)], { type: 'application/json' });
    var link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = 'ICONX-preview-backup.json';
    link.click();
  }, true);
})();
