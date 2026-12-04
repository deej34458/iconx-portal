/* ICONX admin portal — vanilla JS, no build step. All data comes from the authenticated API. */
(function () {
  'use strict';

  // ---------- utilities ----------
  var STAGES = ['Draft', 'Sent', 'Replied', 'Meeting', 'Negotiating', 'Won', 'Closed'];
  var ACTIVE = ['Replied', 'Meeting', 'Negotiating'];
  var CLOSED = ['Won', 'Closed'];
  var state = {
    csrf: '',
    opps: [],
    pipelineFilter: 'All',
    pipelineSearch: '',
    contactQuery: '',
    contactFilter: '',
    composer: freshComposer(),
  };

  function freshComposer() {
    return {
      contact: null, contactQuery: '', oppId: '', // '' = not chosen, 'new' = new opportunity
      fields: { brand: '', campaign_name: '', athlete_event: '', athlete_intro: '', campaign_idea: '', brand_fit: '', ask: '' },
      include_deck: false, recipient: '', subject: '', body: '', draftId: null, generated: false, dirty: false,
    };
  }

  function h(tag, attrs) {
    var el = document.createElement(tag);
    var kids = Array.prototype.slice.call(arguments, 2);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        var v = attrs[k];
        if (v == null || v === false) return;
        if (k === 'class') el.className = v;
        else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2).toLowerCase(), v);
        else if (k === 'value') el.value = v;
        else if (k === 'checked') el.checked = !!v;
        else if (k === 'text') el.textContent = v;
        else if (k === 'style') el.style.cssText = v; // CSSOM, allowed under the strict CSP
        else el.setAttribute(k, v === true ? '' : v);
      });
    }
    append(el, kids);
    return el;
  }
  function append(el, kids) {
    kids.forEach(function (k) {
      if (k == null || k === false) return;
      if (Array.isArray(k)) append(el, k);
      else el.appendChild(typeof k === 'string' || typeof k === 'number' ? document.createTextNode(String(k)) : k);
    });
  }
  function $(sel, root) { return (root || document).querySelector(sel); }

  // Dates are Eastern-time calendar days.
  function today() { return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); }
  function addDays(iso, n) {
    var p = iso.split('-').map(Number);
    return new Date(Date.UTC(p[0], p[1] - 1, p[2] + n)).toISOString().slice(0, 10);
  }
  var FOLLOW_UP_DAYS = 6;
  var METHODS = ['Email', 'Form submission', 'LinkedIn', 'Phone call', 'Text message', 'In person', 'Other'];
  function fmtDate(iso) {
    if (!iso) return '';
    var p = iso.split('-').map(Number);
    return new Date(p[0], p[1] - 1, p[2]).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  }
  function fullName(c) { return ((c.first_name || '') + ' ' + (c.last_name || '')).trim(); }
  // Only opportunities still waiting on a reply get flagged. Replied, Meeting, Negotiating, Won and Closed never do.
  function isDue(o) { return o.status === 'Sent' && !!o.follow_up_date && o.follow_up_date <= today(); }
  function oppLabel(o) {
    var main = [o.brand, o.campaign_name].filter(Boolean).join(': ');
    if (o.athlete_event) main = main ? main + ' (' + o.athlete_event + ')' : o.athlete_event;
    return main || ('Opportunity #' + o.id);
  }
  function roleLine(c) {
    if (c.title && c.company) return c.title + ' at ' + c.company;
    return c.title || c.company || '';
  }

  var toastTimer;
  function toast(msg, isError) {
    var t = $('#toast');
    t.textContent = msg;
    t.className = 'toast show' + (isError ? ' error' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.className = 'toast'; }, 2600);
  }

  function api(method, url, body) {
    var opts = { method: method, credentials: 'same-origin', headers: {} };
    if (method !== 'GET') opts.headers['X-CSRF-Token'] = state.csrf;
    if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
    return fetch('/admin/api' + url, opts).then(function (r) {
      if (r.status === 401) { window.location.href = '/admin/login'; throw new Error('Signed out'); }
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) throw new Error(j.error || ('Request failed (' + r.status + ')'));
        return j;
      });
    });
  }
  function fail(e) { if (e && e.message !== 'Signed out') toast(e.message || 'Something went wrong.', true); }

  function copyText(text, label) {
    function done() { toast(label + ' copied'); }
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text).then(done, function () { fallbackCopy(text) ? done() : toast('Copy didn\u2019t work. Select the text and copy it yourself.', true); });
    }
    if (fallbackCopy(text)) done(); else toast('Copy didn\u2019t work. Select the text and copy it yourself.', true);
    return Promise.resolve();
  }
  function fallbackCopy(text) {
    var ta = h('textarea', { style: 'position:fixed;top:-1000px;opacity:0' });
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    ta.remove();
    return ok;
  }

  function debounce(fn, ms) {
    var t;
    return function () { var a = arguments; clearTimeout(t); t = setTimeout(function () { fn.apply(null, a); }, ms); };
  }

  // ---------- modal ----------
  var modal = $('#modal');
  function openModal(title, content, foot) {
    var body = $('#modal-body');
    body.textContent = '';
    body.appendChild(h('div', { class: 'modal-inner' },
      h('div', { class: 'modal-head' }, h('h2', { style: 'margin:0' }, title),
        h('button', { class: 'btn ghost small', type: 'button', 'aria-label': 'Close', onclick: closeModal }, '✕')),
      content,
      foot ? h('div', { class: 'modal-foot' }, foot) : null));
    if (!modal.open) modal.showModal();
    var first = body.querySelector('input:not([type=hidden]):not([readonly]), select, textarea');
    if (first) first.focus();
  }
  function closeModal() { if (modal.open) modal.close(); }

  function field(label, name, value, opts) {
    opts = opts || {};
    var input;
    if (opts.type === 'textarea') input = h('textarea', { name: name, rows: opts.rows || 3, placeholder: opts.placeholder || '' });
    else if (opts.type === 'select') {
      input = h('select', { name: name }, opts.options.map(function (o) {
        var val = typeof o === 'object' ? o.value : o;
        var lab = typeof o === 'object' ? o.label : o;
        return h('option', { value: val, selected: String(val) === String(value) ? 'selected' : null }, lab);
      }));
    } else input = h('input', { name: name, type: opts.type || 'text', placeholder: opts.placeholder || '', readonly: opts.readonly || null, autocomplete: 'off' });
    if (opts.type !== 'select') input.value = value == null ? '' : value;
    if (opts.oninput) input.addEventListener('input', opts.oninput);
    if (opts.onchange) input.addEventListener('change', opts.onchange);
    return h('div', { class: 'field' + (opts.cls ? ' ' + opts.cls : '') },
      h('label', null, label, opts.optional ? h('span', { class: 'opt' }, ' (optional)') : null, input),
      opts.hint ? h('p', { class: 'hint' }, opts.hint) : null);
  }
  function formData(form) {
    var out = {};
    Array.prototype.forEach.call(form.elements, function (el) {
      if (!el.name) return;
      out[el.name] = el.type === 'checkbox' ? el.checked : el.value;
    });
    return out;
  }

  // ---------- routing ----------
  var view = $('#view');
  function route() {
    var tab = (location.hash || '#pipeline').slice(1);
    if (['pipeline', 'contacts', 'drafts', 'data'].indexOf(tab) < 0) tab = 'pipeline';
    document.querySelectorAll('.tabs a').forEach(function (a) {
      if (a.getAttribute('data-tab') === tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    view.textContent = '';
    ({ pipeline: renderPipeline, contacts: renderContacts, drafts: renderDrafts, data: renderData })[tab]();
  }
  function go(tab) {
    if (location.hash === '#' + tab) route(); else location.hash = tab;
    window.scrollTo(0, 0);
  }

  function loadOpps() {
    return api('GET', '/opportunities').then(function (j) { state.opps = j.opportunities; return j.opportunities; });
  }

  // =====================================================================
  // PIPELINE
  // =====================================================================
  function renderPipeline() {
    view.appendChild(h('div', { class: 'page-head' },
      h('h1', null, 'Pipeline'),
      h('div', { class: 'btn-row' }, h('button', { class: 'btn', type: 'button', onclick: function () { editOpp(null); } }, '+ Add opportunity'))));
    var stats = h('div', { class: 'stats' });
    var due = h('div');
    var chips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Filter by stage' });
    var search = h('input', { type: 'search', placeholder: 'Filter by brand, athlete, contact…', value: state.pipelineSearch, 'aria-label': 'Filter opportunities' });
    var list = h('div', { class: 'panel' });
    view.appendChild(stats); view.appendChild(due); view.appendChild(chips);
    view.appendChild(h('div', { class: 'searchbar' }, search));
    view.appendChild(list);
    search.addEventListener('input', function () { state.pipelineSearch = search.value; draw(); });

    function draw() {
      var opps = state.opps;
      var n = {
        total: opps.length,
        awaiting: opps.filter(function (o) { return o.status === 'Sent'; }).length,
        active: opps.filter(function (o) { return ACTIVE.indexOf(o.status) >= 0; }).length,
        due: opps.filter(isDue).length,
      };
      stats.textContent = '';
      [['All', n.total, 'Total opportunities'], ['Sent', n.awaiting, 'Awaiting reply'], ['Active', n.active, 'Active conversations'], ['Due', n.due, 'Follow-ups due']]
        .forEach(function (s) {
          stats.appendChild(h('button', {
            type: 'button', class: 'stat' + (state.pipelineFilter === s[0] ? ' active' : '') + (s[0] === 'Due' && s[1] ? ' warn' : ''),
            onclick: function () { state.pipelineFilter = s[0]; draw(); },
          }, h('div', { class: 'n' }, s[1]), h('div', { class: 'l' }, s[2])));
        });

      // Follow-ups due panel
      due.textContent = '';
      var dueList = opps.filter(isDue).sort(function (a, b) { return a.follow_up_date < b.follow_up_date ? -1 : 1; });
      if (dueList.length) {
        due.appendChild(h('div', { class: 'panel pad followups' },
          h('h2', null, 'Follow-ups due (' + dueList.length + ')'),
          h('ul', null, dueList.map(function (o) {
            var overdue = o.follow_up_date < today();
            var last = o.last_outreach_date || o.date_sent;
            return h('li', null,
              h('span', null, h('strong', null, o.brand || '—'), (o.athlete_event || o.campaign_name) ? ', ' + (o.athlete_event || o.campaign_name) : '', ' ',
                h('span', { class: 'badge ' + (overdue ? 'overdue' : 'due') }, overdue ? 'Overdue since ' + fmtDate(o.follow_up_date) : 'Due today'),
                last ? h('div', { class: 'muted small' }, 'Last outreach ' + fmtDate(last) + (o.last_method ? ' by ' + o.last_method.toLowerCase() : '') + ', no reply yet') : null),
              h('span', { class: 'btn-row' },
                h('button', { class: 'btn accent small', type: 'button', onclick: function () { logOutreach(o, { after: function () { draw(); } }); } }, 'Log follow-up'),
                h('button', { class: 'btn secondary small', type: 'button', onclick: function () { startDraftFromOpp(o); } }, 'Draft email'),
                h('button', { class: 'btn secondary small', type: 'button', onclick: function () { editOpp(o); } }, 'Edit')));
          }))));
      }

      // Chips
      chips.textContent = '';
      ['All'].concat(STAGES, ['Active', 'Due']).forEach(function (s) {
        var count = s === 'All' ? n.total : s === 'Active' ? n.active : s === 'Due' ? n.due : opps.filter(function (o) { return o.status === s; }).length;
        var label = s === 'Due' ? 'Follow-ups due' : s === 'Active' ? 'Active' : s;
        chips.appendChild(h('button', { type: 'button', class: 'chip', 'aria-pressed': String(state.pipelineFilter === s), onclick: function () { state.pipelineFilter = s; draw(); } },
          label, h('span', { class: 'c' }, count)));
      });

      // Table
      var f = state.pipelineFilter;
      var q = state.pipelineSearch.trim().toLowerCase();
      var rows = opps.filter(function (o) {
        if (f === 'Active') { if (ACTIVE.indexOf(o.status) < 0) return false; }
        else if (f === 'Due') { if (!isDue(o)) return false; }
        else if (f !== 'All' && o.status !== f) return false;
        if (!q) return true;
        return [o.brand, o.campaign_name, o.athlete_event, o.contact_name, o.email, o.next_action, o.notes].join(' ').toLowerCase().indexOf(q) >= 0;
      });
      list.textContent = '';
      if (!rows.length) {
        list.appendChild(h('div', { class: 'empty' }, opps.length ? 'No opportunities match this filter.' : 'No opportunities yet. Add one, or import your dashboard from the Data tab.'));
        return;
      }
      list.appendChild(h('table', { class: 'table' },
        h('thead', null, h('tr', null, ['Brand / campaign', 'Athlete or event', 'Contact', 'Status', 'Sent', 'Follow-up', 'Next action', ''].map(function (t) { return h('th', null, t); }))),
        h('tbody', null, rows.map(function (o) {
          var sel = h('select', { 'aria-label': 'Status for ' + (o.brand || 'opportunity') }, STAGES.map(function (s) { return h('option', { value: s, selected: o.status === s ? 'selected' : null }, s); }));
          sel.addEventListener('change', function () {
            if (sel.value === 'Sent' && !o.outreach_count) { sel.value = o.status; logOutreach(o, { after: function () { draw(); } }); return; }
            api('PUT', '/opportunities/' + o.id, { status: sel.value }).then(function (j) { replaceOpp(j.opportunity); toast('Status updated'); draw(); }).catch(fail);
          });
          var fu = null;
          if (o.follow_up_date) {
            var cls = isDue(o) ? (o.follow_up_date < today() ? 'overdue' : 'due') : '';
            fu = cls ? h('span', { class: 'badge ' + cls }, fmtDate(o.follow_up_date))
              : o.status === 'Sent' ? fmtDate(o.follow_up_date) : h('span', { class: 'muted', title: 'Not flagged: this opportunity is past the waiting-on-reply stage' }, fmtDate(o.follow_up_date));
          }
          return h('tr', null,
            h('td', { class: 'brand-cell', 'data-label': 'Brand' }, h('strong', null, o.brand || '—'), h('span', { class: 'muted small' }, o.campaign_name),
              o.show_on_site ? h('span', { class: 'badge Won', style: 'margin-top:4px' }, 'On website') : null),
            h('td', { 'data-label': 'Athlete/event' }, o.athlete_event),
            h('td', { 'data-label': 'Contact' }, o.contact_name || (o.contact_id ? fullName({ first_name: o.c_first, last_name: o.c_last }) : ''),
              o.email ? h('div', { class: 'muted small' }, o.email) : null),
            h('td', { 'data-label': 'Status' }, sel),
            h('td', { 'data-label': 'Sent' }, fmtDate(o.date_sent), o.last_method ? h('div', { class: 'muted small' }, o.last_method + (o.outreach_count > 1 ? ', ' + o.outreach_count + ' touches' : '')) : null),
            h('td', { 'data-label': 'Follow-up' }, fu),
            h('td', { 'data-label': 'Next' }, o.next_action),
            h('td', { class: 'cell-actions' }, h('div', { class: 'btn-row' },
              h('button', { class: 'btn secondary small', type: 'button', onclick: function () { startDraftFromOpp(o); } }, 'Draft email'),
              h('button', { class: 'btn secondary small', type: 'button', onclick: function () { logOutreach(o, { after: function () { draw(); } }); } }, o.outreach_count ? 'Log follow-up' : 'Log outreach'),
              h('button', { class: 'btn ghost small', type: 'button', onclick: function () { editOpp(o); } }, 'Edit'))));
        }))));
    }
    renderPipeline.redraw = draw;
    draw();
    loadOpps().then(draw).catch(fail);
  }

  function replaceOpp(o) {
    var i = state.opps.findIndex(function (x) { return x.id === o.id; });
    if (i >= 0) state.opps[i] = o; else state.opps.push(o);
  }

  function editOpp(o) {
    var isNew = !o;
    o = o || { status: 'Draft' };
    var contactBox = h('div');
    var historyBox = h('div', { class: 'field history' });
    var chosen = { id: o.contact_id || null };
    var form = h('form', { class: 'form' },
      h('div', { class: 'grid2' }, field('Brand', 'brand', o.brand), field('Campaign name', 'campaign_name', o.campaign_name)),
      field('Athlete or event', 'athlete_event', o.athlete_event),
      field('Campaign idea', 'campaign_idea', o.campaign_idea, { type: 'textarea' }),
      field('Athlete or event facts', 'athlete_intro', o.athlete_intro, { type: 'textarea', optional: true, hint: 'Only facts you’ve confirmed. Drafts use these to introduce the athlete.' }),
      field('Why it fits the brand', 'brand_fit', o.brand_fit, { type: 'textarea', rows: 2, optional: true }),
      field('What you want them to do', 'ask', o.ask, { optional: true, placeholder: 'Default: ask for a quick intro or the right contact' }),
      contactBox,
      h('div', { class: 'grid2' }, field('Contact name', 'contact_name', o.contact_name), field('Email', 'email', o.email, { type: 'email' })),
      h('div', { class: 'grid2' }, field('Status', 'status', o.status, { type: 'select', options: STAGES }), field('Next action', 'next_action', o.next_action)),
      h('div', { class: 'grid2' }, field('Date sent', 'date_sent', o.date_sent, { type: 'date' }), field('Follow-up date', 'follow_up_date', o.follow_up_date, { type: 'date' })),
      field('Notes', 'notes', o.notes, { type: 'textarea' }),
      isNew ? null : historyBox,
      h('div', { class: 'field' },
        h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'show_on_site', checked: !!o.show_on_site }), 'Show under \u201cRecent partnerships\u201d on iconxpartners.com'),
        h('p', { class: 'hint' }, 'Only works when the status is Won. The website shows the brand and the athlete or event name, nothing else.')));

    function drawContact() {
      contactBox.textContent = '';
      var label = h('div', { class: 'label', style: 'font-size:13px;font-weight:600;margin-bottom:4px' }, 'Linked contact');
      if (chosen.id) {
        var name = chosen.label || fullName({ first_name: o.c_first, last_name: o.c_last }) || o.contact_name || ('Contact #' + chosen.id);
        contactBox.appendChild(h('div', { class: 'field' }, label, h('div', { class: 'picked' }, h('span', null, name),
          h('button', { class: 'btn ghost small', type: 'button', onclick: function () { chosen = { id: null }; drawContact(); } }, 'Unlink'))));
      } else {
        var input = h('input', { type: 'search', placeholder: 'Search saved contacts by company, name, or title', 'aria-label': 'Search contacts to link' });
        var res = h('div', { class: 'mini-results' });
        input.addEventListener('input', debounce(function () {
          var q = input.value.trim();
          res.textContent = '';
          if (!q) return;
          api('GET', '/contacts?q=' + encodeURIComponent(q)).then(function (j) {
            res.textContent = '';
            if (!j.contacts.length) { res.appendChild(h('div', { class: 'muted small' }, 'No saved contacts')); return; }
            j.contacts.slice(0, 8).forEach(function (c) {
              res.appendChild(h('button', { type: 'button', class: 'mini', onclick: function () {
                chosen = { id: c.id, label: fullName(c) + (c.company ? ', ' + c.company : '') };
                if (!form.contact_name.value) form.contact_name.value = fullName(c);
                if (c.email) form.email.value = c.email;
                if (!form.brand.value && c.company) form.brand.value = c.company;
                drawContact();
              } }, h('div', { class: 't' }, fullName(c) || c.email || '(no name)'), h('div', { class: 's' }, roleLine(c))));
            });
          }).catch(fail);
        }, 200));
        contactBox.appendChild(h('div', { class: 'field' }, label, input, res));
      }
    }
    drawContact();
    if (!isNew) drawHistory(o, historyBox);

    var save = h('button', { class: 'btn', type: 'button', onclick: function () {
      var d = formData(form);
      d.contact_id = chosen.id;
      var p = isNew ? api('POST', '/opportunities', d) : api('PUT', '/opportunities/' + o.id, d);
      p.then(function (j) { replaceOpp(j.opportunity); closeModal(); toast(isNew ? 'Opportunity added' : 'Saved'); if (renderPipeline.redraw && location.hash !== '#drafts') renderPipeline.redraw(); }).catch(fail);
    } }, isNew ? 'Add opportunity' : 'Save');
    var del = isNew ? h('span') : h('button', { class: 'btn danger', type: 'button', onclick: function () {
      if (!confirm('Delete this opportunity and its saved drafts?')) return;
      api('DELETE', '/opportunities/' + o.id).then(function () {
        state.opps = state.opps.filter(function (x) { return x.id !== o.id; });
        closeModal(); toast('Deleted'); if (renderPipeline.redraw) renderPipeline.redraw();
      }).catch(fail);
    } }, 'Delete');
    form.addEventListener('submit', function (e) { e.preventDefault(); save.click(); });
    openModal(isNew ? 'New opportunity' : 'Edit opportunity', form, [del, h('div', { class: 'btn-row' }, h('button', { class: 'btn secondary', type: 'button', onclick: closeModal }, 'Cancel'), save)]);
  }

  // Outreach history inside the opportunity editor.
  function drawHistory(o, box) {
    box.textContent = '';
    box.appendChild(h('div', { class: 'history-head' }, h('span', { class: 'label' }, 'Outreach history'),
      h('button', { class: 'btn secondary small', type: 'button', onclick: function () { logOutreach(o, { after: refreshPipeline }); } }, 'Log outreach')));
    api('GET', '/opportunities/' + o.id + '/outreach').then(function (j) {
      if (!j.outreach.length) { box.appendChild(h('p', { class: 'hint' }, 'Nothing logged yet. Use Log outreach after you send an email or submit a form.')); return; }
      box.appendChild(h('ol', { class: 'history-list' }, j.outreach.slice().reverse().map(function (x) {
        return h('li', null,
          h('div', { class: 'history-top' },
            h('span', null, h('strong', null, fmtDate(x.sent_date)), ', ', (x.method || 'Method not recorded').toLowerCase(), x.kind === 'follow_up' ? ' (follow-up)' : ''),
            h('span', { class: 'btn-row' },
              h('button', { class: 'btn ghost small', type: 'button', onclick: function () { logOutreach(o, { entry: x, after: refreshPipeline }); } }, 'Edit'),
              h('button', { class: 'btn ghost small', type: 'button', onclick: function () {
                if (!confirm('Delete this outreach entry? The follow-up date will be recalculated from what’s left.')) return;
                api('DELETE', '/outreach/' + x.id).then(function (r) { if (r.opportunity) replaceOpp(r.opportunity); drawHistory(r.opportunity || o, box); refreshPipeline(); }).catch(fail);
              } }, 'Delete'))),
          x.recipient ? h('div', { class: 'small' }, 'To: ' + x.recipient) : null,
          x.subject ? h('div', { class: 'small' }, 'Subject: ' + x.subject) : null,
          x.follow_up_date ? h('div', { class: 'small muted' }, 'Follow-up set for ' + fmtDate(x.follow_up_date)) : null,
          x.notes ? h('div', { class: 'small muted' }, x.notes) : null,
          x.body ? h('details', null, h('summary', null, 'Message'), h('pre', { class: 'message' }, x.body)) : h('div', { class: 'small muted' }, 'Message not saved'));
      })));
    }).catch(fail);
  }
  function refreshPipeline() { loadOpps().then(function () { if (renderPipeline.redraw && (location.hash || '#pipeline') === '#pipeline') renderPipeline.redraw(); }).catch(fail); }

  // Mark as sent, log a form submission, or log a follow-up. Also edits an existing entry (opts.entry).
  function logOutreach(o, opts) {
    opts = opts || {};
    var x = opts.entry || null;
    var isFirst = !x && !o.outreach_count;
    var method = h('select', { name: 'method' }, METHODS.map(function (m) {
      var cur = x ? x.method : (o.last_method || 'Email');
      return h('option', { value: m, selected: m === cur ? 'selected' : null }, m);
    }));
    var sentInput = h('input', { type: 'date', name: 'sent_date', value: x ? x.sent_date : today() });
    var fuInput = h('input', { type: 'date', name: 'follow_up_date', value: x ? (x.follow_up_date || '') : addDays(today(), FOLLOW_UP_DAYS) });
    var fuTouched = !!x;
    fuInput.addEventListener('input', function () { fuTouched = true; });
    sentInput.addEventListener('input', function () { if (!fuTouched && sentInput.value) fuInput.value = addDays(sentInput.value, FOLLOW_UP_DAYS); });
    var quick = h('div', { class: 'btn-row', style: 'margin-top:6px' }, [3, 6, 14].map(function (n) {
      return h('button', { class: 'btn secondary small', type: 'button', onclick: function () { fuTouched = true; fuInput.value = addDays(sentInput.value || today(), n); } }, '+' + n + ' days');
    }).concat(h('button', { class: 'btn ghost small', type: 'button', onclick: function () { fuTouched = true; fuInput.value = ''; } }, 'No follow-up')));
    var recipient = h('input', { name: 'recipient', autocomplete: 'off', value: x ? x.recipient : (opts.recipient || o.last_recipient || o.email || '') });
    var subject = h('input', { name: 'subject', autocomplete: 'off', value: x ? x.subject : '' });
    var body = h('textarea', { name: 'body', rows: 8, 'aria-label': 'Message as sent', placeholder: 'Paste the email exactly as you sent it from Purelymail. Leave blank if you don’t have it.' });
    body.value = x ? x.body : '';
    var notes = h('textarea', { name: 'notes', rows: 2, placeholder: 'e.g. Proposal submitted with a proposed budget' });
    notes.value = x ? x.notes : '';
    var sentLabel = h('span', null, 'Date sent');
    var recLabel = h('span', null, 'Recipient');
    function relabel() {
      var form = method.value === 'Form submission';
      sentLabel.textContent = form ? 'Date submitted' : 'Date sent';
      recLabel.textContent = form ? 'Form name or recipient' : 'Recipient';
    }
    method.addEventListener('change', relabel); relabel();
    var useDraft = opts.draft ? h('button', { class: 'btn secondary small', type: 'button', onclick: function () {
      subject.value = opts.draft.subject || ''; body.value = opts.draft.body || ''; if (opts.draft.recipient) recipient.value = opts.draft.recipient;
    } }, 'Use my draft') : null;
    var content = h('div', { class: 'form' },
      h('p', { style: 'margin:0' }, x ? 'Edit this outreach entry.' : isFirst ? 'Log this after you’ve sent the email or submitted the form yourself.' : 'Log another touch. The next follow-up is counted from this one.'),
      h('div', { class: 'grid2' },
        h('div', { class: 'field' }, h('label', null, 'How you reached out', method)),
        h('div', { class: 'field' }, h('label', null, recLabel, recipient))),
      h('div', { class: 'grid2' },
        h('div', { class: 'field' }, h('label', null, sentLabel, sentInput)),
        h('div', { class: 'field' }, h('label', null, 'Follow-up date', fuInput), quick, h('p', { class: 'hint' }, 'Defaults to ' + FOLLOW_UP_DAYS + ' days later. Change it if you like.'))),
      h('div', { class: 'field' }, h('label', null, 'Subject', h('span', { class: 'opt' }, ' (optional)'), subject)),
      h('div', { class: 'field' }, h('div', { class: 'history-head' }, h('span', { class: 'label' }, 'Message as sent ', h('span', { class: 'opt' }, '(optional)')), useDraft), body),
      h('div', { class: 'field' }, h('label', null, 'Notes', h('span', { class: 'opt' }, ' (optional)'), notes)));
    var btn = h('button', { class: 'btn accent', type: 'button', onclick: function () {
      if (!sentInput.value) { toast('Enter the date you sent or submitted it.', true); return; }
      var payload = { method: method.value, sent_date: sentInput.value, follow_up_date: fuInput.value || null, recipient: recipient.value, subject: subject.value, body: body.value, notes: notes.value };
      var req = x ? api('PUT', '/outreach/' + x.id, payload) : api('POST', '/opportunities/' + o.id + '/outreach', payload);
      req.then(function (j) {
        replaceOpp(j.opportunity); closeModal();
        toast(x ? 'Outreach updated' : (j.opportunity.follow_up_date ? 'Logged. Follow up ' + fmtDate(j.opportunity.follow_up_date) : 'Logged'));
        if (opts.after) opts.after(j.opportunity);
      }).catch(fail);
    } }, x ? 'Save' : isFirst ? 'Mark as sent' : 'Log follow-up');
    var title = x ? 'Edit outreach' : (isFirst ? 'Mark as sent' : 'Log follow-up') + (o.brand ? ': ' + o.brand : '');
    openModal(title, content, [h('span'), h('div', { class: 'btn-row' }, h('button', { class: 'btn secondary', type: 'button', onclick: closeModal }, 'Cancel'), btn)]);
  }

  // =====================================================================
  // CONTACTS
  // =====================================================================
  function renderContacts() {
    view.appendChild(h('div', { class: 'page-head' }, h('h1', null, 'Contacts'),
      h('button', { class: 'btn', type: 'button', onclick: function () { editContact(null, { company: state.contactQuery }); } }, '+ Add contact')));
    var input = h('input', { type: 'search', placeholder: 'Search company, person, or job title (e.g. Uber)', value: state.contactQuery, 'aria-label': 'Search contacts', autofocus: true });
    var filter = h('select', { 'aria-label': 'Contact filter' },
      [['', 'All contacts'], ['unverified', 'Unverified'], ['duplicates', 'Possible duplicates']].map(function (o) {
        return h('option', { value: o[0], selected: state.contactFilter === o[0] ? 'selected' : null }, o[1]);
      }));
    var totals = h('p', { class: 'muted small', style: 'margin:0 0 12px' });
    var results = h('div', { class: 'results' });
    view.appendChild(h('div', { class: 'searchbar' }, input, filter));
    view.appendChild(totals);
    view.appendChild(results);

    function run() {
      state.contactQuery = input.value;
      state.contactFilter = filter.value;
      var q = input.value.trim();
      api('GET', '/contacts?q=' + encodeURIComponent(q) + '&filter=' + encodeURIComponent(filter.value)).then(function (j) {
        var t = j.totals || {};
        totals.textContent = (t.n || 0) + ' saved contacts, ' + (t.unverified || 0) + ' unverified, ' + (t.dups || 0) + ' possible duplicates.' +
          (q || filter.value ? ' Showing ' + j.contacts.length + (j.contacts.length === 300 ? ' (the first 300).' : '.') : '');
        results.textContent = '';
        if (!q && !filter.value) {
          results.appendChild(h('p', { class: 'muted' }, 'Type to search your saved contacts.'));
          return;
        }
        if (!j.contacts.length) {
          results.appendChild(h('div', { class: 'nomatch' }, h('p', null, 'No saved contacts'),
            h('button', { class: 'btn', type: 'button', onclick: function () { editContact(null, { company: q }); } }, '+ Add contact manually')));
          return;
        }
        j.contacts.forEach(function (c) { results.appendChild(contactCard(c, run)); });
      }).catch(fail);
    }
    input.addEventListener('input', debounce(run, 180));
    filter.addEventListener('change', run);
    run();
    input.focus();
  }

  function contactCard(c, refresh) {
    var lines = [];
    if (c.email) lines.push(h('span', null, c.email, ' ', h('button', { class: 'btn ghost small', type: 'button', onclick: function () { copyText(c.email, 'Email'); } }, 'Copy')));
    if (c.phone) lines.push(h('span', null, c.phone));
    if (c.linkedin) lines.push(h('a', { href: c.linkedin, target: '_blank', rel: 'noopener noreferrer' }, 'LinkedIn ↗'));
    var badges = [];
    if (!c.verified) badges.push(h('span', { class: 'badge unverified' }, 'Unverified'));
    if (c.source_sheet || c.source_file) badges.push(h('span', { class: 'badge source', title: c.source_file }, c.source_sheet || c.source_file));
    var dup = null;
    if (c.duplicate_reason) {
      var of = [fullName({ first_name: c.dup_first, last_name: c.dup_last }), c.dup_company, c.dup_email].filter(Boolean).join(', ');
      dup = h('div', { class: 'dupnote' }, h('span', { class: 'badge dup' }, 'Possible duplicate'),
        h('span', null, c.duplicate_reason + (of ? ' as ' + of : '') + '.'),
        h('span', { class: 'btn-row' },
          c.duplicate_of ? h('button', { class: 'btn secondary small', type: 'button', onclick: function () { resolveDup(c, 'merge', refresh); } }, 'Merge into original') : null,
          h('button', { class: 'btn secondary small', type: 'button', onclick: function () { resolveDup(c, 'keep', refresh); } }, 'Keep both'),
          h('button', { class: 'btn danger small', type: 'button', onclick: function () { resolveDup(c, 'delete', refresh); } }, 'Delete this one')));
    }
    return h('article', { class: 'contact' },
      h('div', null,
        h('div', { class: 'name' }, fullName(c) || c.email || '(no name)'),
        h('div', { class: 'meta' }, roleLine(c) || '—'),
        lines.length ? h('div', { class: 'lines' }, lines) : null,
        c.notes ? h('div', { class: 'muted small', style: 'margin-top:6px;white-space:pre-line' }, c.notes.length > 240 ? c.notes.slice(0, 240) + '…' : c.notes) : null,
        badges.length ? h('div', { class: 'badges' }, badges) : null),
      h('div', { class: 'actions' },
        h('button', { class: 'btn accent small', type: 'button', onclick: function () { startDraftFromContact(c); } }, 'Draft email'),
        h('button', { class: 'btn secondary small', type: 'button', onclick: function () { editContact(c, null, refresh); } }, 'Edit'),
        h('button', { class: 'btn secondary small', type: 'button', onclick: function () { linkContact(c); } }, 'Link to opportunity'),
        !c.verified ? h('button', { class: 'btn ghost small', type: 'button', onclick: function () {
          api('PUT', '/contacts/' + c.id, { verified: true }).then(function () { toast('Marked verified'); refresh(); }).catch(fail);
        } }, 'Mark verified') : null),
      dup);
  }

  function resolveDup(c, action, refresh) {
    if (action === 'delete' && !confirm('Delete this contact?')) return;
    api('POST', '/contacts/' + c.id + '/resolve-duplicate', { action: action }).then(function () {
      toast(action === 'merge' ? 'Merged' : action === 'keep' ? 'Kept both' : 'Deleted'); refresh();
    }).catch(fail);
  }

  function editContact(c, prefill, refresh) {
    var isNew = !c;
    c = c || Object.assign({ verified: 1 }, prefill || {});
    var form = h('form', { class: 'form' },
      h('div', { class: 'grid2' }, field('First name', 'first_name', c.first_name), field('Last name', 'last_name', c.last_name)),
      h('div', { class: 'grid2' }, field('Company or organization', 'company', c.company), field('Job title', 'title', c.title)),
      h('div', { class: 'grid2' }, field('Work email', 'email', c.email, { type: 'email' }), field('Phone', 'phone', c.phone, { type: 'tel' })),
      field('LinkedIn URL', 'linkedin', c.linkedin, { type: 'url', placeholder: 'https://www.linkedin.com/in/…' }),
      field('Notes', 'notes', c.notes, { type: 'textarea' }),
      isNew ? null : h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'verified', checked: !!c.verified }), 'Verified (I’ve confirmed these details)'),
      !isNew && (c.source_file || c.source_sheet) ? h('p', { class: 'hint' }, 'Imported from ' + [c.source_file, c.source_sheet].filter(Boolean).join(' › ')) : null);
    var save = h('button', { class: 'btn', type: 'button', onclick: function () {
      var d = formData(form);
      (isNew ? api('POST', '/contacts', d) : api('PUT', '/contacts/' + c.id, d)).then(function (j) {
        closeModal(); toast(isNew ? 'Contact added' : 'Saved');
        if (isNew && location.hash === '#contacts') {
          state.contactQuery = j.contact.company || fullName(j.contact);
          route();
        } else if (refresh) refresh();
        if (editContact.onSaved) { var cb = editContact.onSaved; editContact.onSaved = null; cb(j.contact); }
      }).catch(fail);
    } }, isNew ? 'Add contact' : 'Save');
    var del = isNew ? h('span') : h('button', { class: 'btn danger', type: 'button', onclick: function () {
      if (!confirm('Delete this contact? Linked opportunities stay, but lose the link.')) return;
      api('DELETE', '/contacts/' + c.id).then(function () { closeModal(); toast('Deleted'); if (refresh) refresh(); }).catch(fail);
    } }, 'Delete');
    form.addEventListener('submit', function (e) { e.preventDefault(); save.click(); });
    openModal(isNew ? 'Add contact' : 'Edit contact', form, [del, h('div', { class: 'btn-row' }, h('button', { class: 'btn secondary', type: 'button', onclick: closeModal }, 'Cancel'), save)]);
  }

  function linkContact(c) {
    loadOpps().then(function (opps) {
      var company = (c.company || '').toLowerCase();
      var sorted = opps.slice().sort(function (a, b) {
        var am = company && (a.brand || '').toLowerCase().indexOf(company) >= 0 ? 0 : 1;
        var bm = company && (b.brand || '').toLowerCase().indexOf(company) >= 0 ? 0 : 1;
        return am - bm || a.id - b.id;
      });
      var sel = h('select', { name: 'opportunity_id' }, h('option', { value: '' }, 'Choose an opportunity…'),
        sorted.map(function (o) { return h('option', { value: o.id }, oppLabel(o) + ', ' + o.status + (o.contact_name ? ', linked to ' + o.contact_name : '')); }));
      var content = h('div', { class: 'form' },
        h('p', { style: 'margin:0' }, 'Link ', h('strong', null, fullName(c) || c.email), ' to:'),
        h('div', { class: 'field' }, sel),
        h('p', { class: 'hint' }, 'Sets this person as the opportunity’s contact and uses their email. The status doesn’t change.'));
      var btn = h('button', { class: 'btn', type: 'button', onclick: function () {
        if (!sel.value) { toast('Choose an opportunity.', true); return; }
        api('POST', '/contacts/' + c.id + '/link', { opportunity_id: Number(sel.value) }).then(function (j) { replaceOpp(j.opportunity); closeModal(); toast('Linked to ' + (j.opportunity.brand || 'opportunity')); }).catch(fail);
      } }, 'Link contact');
      var newBtn = h('button', { class: 'btn secondary', type: 'button', onclick: function () { closeModal(); startDraftFromContact(c, true); } }, 'New opportunity instead');
      openModal('Link to opportunity', content, [newBtn, h('div', { class: 'btn-row' }, h('button', { class: 'btn secondary', type: 'button', onclick: closeModal }, 'Cancel'), btn)]);
    }).catch(fail);
  }

  // =====================================================================
  // EMAIL DRAFTS
  // =====================================================================
  function startDraftFromContact(c, forceNew) {
    var comp = freshComposer();
    comp.contact = c;
    comp.recipient = c.email || '';
    state.composer = comp;
    loadOpps().then(function () {
      // Preselect if exactly one opportunity is already linked to this contact.
      var linked = state.opps.filter(function (o) { return o.contact_id === c.id && CLOSED.indexOf(o.status) < 0; });
      if (!forceNew && linked.length === 1) pickOpp(String(linked[0].id));
      else if (forceNew) pickOpp('new');
      go('drafts');
    }).catch(fail);
  }

  function startDraftFromOpp(o) {
    var comp = freshComposer();
    state.composer = comp;
    var after = function () { pickOpp(String(o.id)); go('drafts'); };
    if (o.contact_id) {
      api('GET', '/contacts/' + o.contact_id).then(function (j) { comp.contact = j.contact; comp.recipient = j.contact.email || o.email || ''; after(); })
        .catch(function () { comp.recipient = o.email || ''; after(); });
    } else {
      comp.recipient = o.email || '';
      comp.contactQuery = o.brand || '';
      after();
    }
  }

  function pickOpp(val) {
    var comp = state.composer;
    comp.oppId = val;
    comp.draftId = null;
    var keys = Object.keys(comp.fields);
    if (val && val !== 'new') {
      var o = state.opps.find(function (x) { return String(x.id) === val; });
      if (o) keys.forEach(function (k) { comp.fields[k] = o[k] || ''; });
      if (o && !comp.recipient) comp.recipient = o.email || '';
    } else if (val === 'new') {
      keys.forEach(function (k) { comp.fields[k] = ''; });
      if (comp.contact) comp.fields.brand = comp.contact.company || '';
    }
  }

  function renderDrafts() {
    var comp = state.composer;
    view.appendChild(h('div', { class: 'page-head' }, h('h1', null, 'Email Drafts'),
      h('button', { class: 'btn secondary', type: 'button', onclick: function () {
        if (comp.dirty && !confirm('Start over? Unsaved edits to this draft will be lost.')) return;
        state.composer = freshComposer(); route();
      } }, 'Start a new draft')));
    var left = h('div');
    var right = h('div');
    view.appendChild(h('div', { class: 'composer' }, left, right));

    // ---- Step 1: contact ----
    var step1 = h('section', { class: 'panel pad step' + (comp.contact ? ' done' : '') });
    left.appendChild(step1);
    function drawStep1() {
      step1.textContent = '';
      step1.className = 'panel pad step' + (comp.contact ? ' done' : '');
      step1.appendChild(h('div', { class: 'step-title' }, h('span', { class: 'step-num' }, '1'), h('h2', { style: 'margin:0' }, 'Search company, select contact')));
      if (comp.contact) {
        var c = comp.contact;
        step1.appendChild(h('div', { class: 'picked' },
          h('div', null, h('strong', null, fullName(c) || c.email), h('div', { class: 'muted small' }, roleLine(c)),
            h('div', { class: 'small' }, c.email || h('span', { class: 'muted' }, 'No email saved')),
            !c.verified ? h('span', { class: 'badge unverified' }, 'Unverified') : null),
          h('button', { class: 'btn ghost small', type: 'button', onclick: function () { comp.contact = null; drawStep1(); } }, 'Change')));
        return;
      }
      var input = h('input', { type: 'search', placeholder: 'Company, person, or title', value: comp.contactQuery, 'aria-label': 'Search contacts' });
      var res = h('div', { class: 'mini-results' });
      var search = function () {
        comp.contactQuery = input.value;
        var q = input.value.trim();
        res.textContent = '';
        if (!q) return;
        api('GET', '/contacts?q=' + encodeURIComponent(q)).then(function (j) {
          res.textContent = '';
          if (!j.contacts.length) {
            res.appendChild(h('div', { class: 'nomatch', style: 'padding:16px' }, h('p', null, 'No saved contacts'),
              h('button', { class: 'btn small', type: 'button', onclick: function () {
                editContact.onSaved = function (nc) { comp.contact = nc; comp.recipient = nc.email || comp.recipient; if (comp.oppId === 'new' && !comp.fields.brand) comp.fields.brand = nc.company; route(); };
                editContact(null, { company: q });
              } }, '+ Add contact')));
            return;
          }
          j.contacts.slice(0, 25).forEach(function (c) {
            res.appendChild(h('button', { type: 'button', class: 'mini', onclick: function () {
              comp.contact = c;
              comp.recipient = c.email || comp.recipient;
              if (comp.oppId === 'new' && !comp.fields.brand) comp.fields.brand = c.company || '';
              route();
            } }, h('div', { class: 't' }, fullName(c) || c.email || '(no name)'),
              h('div', { class: 's' }, roleLine(c)),
              h('div', { class: 's' }, c.email || 'No email saved')));
          });
        }).catch(fail);
      };
      input.addEventListener('input', debounce(search, 180));
      step1.appendChild(input);
      step1.appendChild(res);
      step1.appendChild(h('p', { class: 'hint' }, 'You can also skip this and type the recipient below.'));
      if (comp.contactQuery) search();
      setTimeout(function () { input.focus(); }, 0);
    }
    drawStep1();

    // ---- Step 2: opportunity ----
    var step2 = h('section', { class: 'panel pad step' });
    left.appendChild(step2);
    function drawStep2() {
      step2.textContent = '';
      step2.className = 'panel pad step' + (comp.oppId ? ' done' : '');
      step2.appendChild(h('div', { class: 'step-title' }, h('span', { class: 'step-num' }, '2'), h('h2', { style: 'margin:0' }, 'Choose or create an opportunity')));
      var company = comp.contact && comp.contact.company ? comp.contact.company.toLowerCase() : '';
      var matching = state.opps.filter(function (o) { return company && (o.brand || '').toLowerCase() && (company.indexOf((o.brand || '').toLowerCase()) >= 0 || (o.brand || '').toLowerCase().indexOf(company) >= 0); });
      var others = state.opps.filter(function (o) { return matching.indexOf(o) < 0; });
      var sel = h('select', { 'aria-label': 'Opportunity' },
        h('option', { value: '' }, 'Choose…'),
        h('option', { value: 'new', selected: comp.oppId === 'new' ? 'selected' : null }, '+ Create a new opportunity'),
        matching.length ? h('optgroup', { label: 'Matching ' + comp.contact.company }, matching.map(optFor)) : null,
        others.length ? h('optgroup', { label: matching.length ? 'Other opportunities' : 'Opportunities' }, others.map(optFor)) : null);
      function optFor(o) { return h('option', { value: o.id, selected: String(o.id) === comp.oppId ? 'selected' : null }, oppLabel(o) + ', ' + o.status); }
      sel.addEventListener('change', function () { pickOpp(sel.value); comp.dirty = true; drawStep2(); drawOutput(); });
      step2.appendChild(h('div', { class: 'field' }, sel));
      if (!comp.oppId) return;

      var f = comp.fields;
      var on = function (k) { return function (e) { f[k] = e.target.value; comp.dirty = true; }; };
      var isNew = comp.oppId === 'new';
      step2.appendChild(h('div', { class: 'form', style: 'margin-top:12px' },
        isNew ? h('div', { class: 'grid2' }, field('Brand', 'brand', f.brand, { oninput: on('brand') }), field('Campaign name', 'campaign_name', f.campaign_name, { optional: true, oninput: on('campaign_name') })) : null,
        field('Athlete or event', 'athlete_event', f.athlete_event, { oninput: on('athlete_event'), placeholder: 'e.g. a player’s name or a camp' }),
        field('Short introduction', 'athlete_intro', f.athlete_intro, { type: 'textarea', rows: 3, oninput: on('athlete_intro'), placeholder: 'Facts you’ve confirmed: position, team, hometown, achievements…', hint: 'Drafts use only what you write here.' }),
        field('Campaign idea', 'campaign_idea', f.campaign_idea, { type: 'textarea', rows: 3, oninput: on('campaign_idea') }),
        field('Why it fits the brand', 'brand_fit', f.brand_fit, { type: 'textarea', rows: 2, optional: true, oninput: on('brand_fit') }),
        field('What you want them to do', 'ask', f.ask, { optional: true, oninput: on('ask'), placeholder: 'Default: a quick intro or the right person to contact' }),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: comp.include_deck, onchange: function (e) { comp.include_deck = e.target.checked; comp.dirty = true; } }), 'Mention an attached deck'),
        h('button', { class: 'btn accent', type: 'button', onclick: generate }, comp.generated ? 'Regenerate draft' : 'Generate draft'),
        !isNew ? h('p', { class: 'hint' }, 'Edits here are saved to the opportunity when you save the draft.') : null));
    }

    function generate() {
      var comp2 = state.composer;
      if (comp2.generated && comp2.dirty && comp2.body && !confirm('Replace the current subject and message with a new draft?')) return;
      var body = { contact_id: comp2.contact ? comp2.contact.id : null, opportunity_id: comp2.oppId && comp2.oppId !== 'new' ? Number(comp2.oppId) : null, opportunity: comp2.fields, include_deck: comp2.include_deck };
      api('POST', '/drafts/generate', body).then(function (j) {
        comp2.subject = j.subject; comp2.body = j.body;
        if (!comp2.recipient) comp2.recipient = j.recipient || '';
        comp2.generated = true; comp2.dirty = true;
        drawStep2(); drawOutput();
        var b = $('#draft-body'); if (b) b.focus();
      }).catch(fail);
    }

    // ---- Step 3: output ----
    var out = h('section', { class: 'panel pad output' });
    right.appendChild(out);
    var saved = h('section', { class: 'panel pad', style: 'margin-top:16px' });
    right.appendChild(saved);

    function currentOpp() { return comp.oppId && comp.oppId !== 'new' ? state.opps.find(function (o) { return String(o.id) === comp.oppId; }) : null; }

    function drawOutput() {
      out.textContent = '';
      out.appendChild(h('div', { class: 'step-title' }, h('span', { class: 'step-num' }, '3'), h('h2', { style: 'margin:0' }, 'Edit, copy into Purelymail')));
      var o = currentOpp();
      out.appendChild(h('div', { class: 'statusline', style: 'margin-bottom:12px' },
        h('span', null, 'Opportunity status:'),
        o ? h('span', { class: 'badge ' + o.status, id: 'opp-status' }, o.status) : h('span', { class: 'badge Draft', id: 'opp-status' }, comp.oppId === 'new' ? 'Draft (new, not saved yet)' : '—'),
        o && o.date_sent ? h('span', { class: 'muted small' }, 'Sent ' + fmtDate(o.date_sent)) : null,
        o && o.follow_up_date ? h('span', { class: 'muted small' }, 'Follow up ' + fmtDate(o.follow_up_date)) : null));

      var rec = h('input', { id: 'draft-recipient', type: 'email', value: comp.recipient, autocomplete: 'off' });
      var subj = h('input', { id: 'draft-subject', value: comp.subject, autocomplete: 'off' });
      var body = h('textarea', { id: 'draft-body', class: 'body', rows: 16 });
      body.value = comp.body;
      rec.addEventListener('input', function () { comp.recipient = rec.value; comp.dirty = true; });
      subj.addEventListener('input', function () { comp.subject = subj.value; comp.dirty = true; });
      body.addEventListener('input', function () { comp.body = body.value; comp.dirty = true; });

      out.appendChild(h('div', { class: 'form' },
        h('div', { class: 'field' }, h('label', null, 'Recipient', rec)),
        h('div', { class: 'field' }, h('label', null, 'Subject', subj)),
        h('div', { class: 'field' }, h('label', null, 'Message', body)),
        h('div', { class: 'copyrow' },
          h('button', { class: 'btn secondary', type: 'button', id: 'copy-recipient', onclick: function () { if (!rec.value) return toast('No recipient yet.', true); copyText(rec.value, 'Recipient'); } }, 'Copy recipient'),
          h('button', { class: 'btn secondary', type: 'button', id: 'copy-subject', onclick: function () { if (!subj.value) return toast('No subject yet.', true); copyText(subj.value, 'Subject'); } }, 'Copy subject'),
          h('button', { class: 'btn secondary', type: 'button', id: 'copy-message', onclick: function () { if (!body.value) return toast('No message yet.', true); copyText(body.value, 'Message'); } }, 'Copy message')),
        h('p', { class: 'hint', style: 'margin:0' }, 'Copying doesn’t change the status. Paste into Purelymail, send it yourself, then use Mark as sent to log it.'),
        h('div', { class: 'btn-row', style: 'justify-content:space-between;border-top:1px solid var(--line);padding-top:12px' },
          h('button', { class: 'btn', type: 'button', id: 'save-draft', onclick: function () { saveDraft().then(function () { toast('Draft saved'); }).catch(fail); } }, 'Save draft'),
          h('button', { class: 'btn accent', type: 'button', id: 'mark-sent', onclick: function () {
            var go2 = function (opp) { logOutreach(opp, { recipient: comp.recipient, draft: { subject: comp.subject, body: comp.body, recipient: comp.recipient }, after: function (updated) { replaceOpp(updated); drawOutput(); drawSaved(); } }); };
            if (comp.dirty || comp.oppId === 'new' || !currentOpp()) {
              if (!comp.oppId) { toast('Choose or create an opportunity first.', true); return; }
              saveDraft().then(function (j) { go2(j.opportunity); }).catch(fail);
            } else go2(currentOpp());
          } }, 'Mark as sent…'))));
    }

    function saveDraft() {
      if (!comp.oppId) return Promise.reject(new Error('Choose or create an opportunity first.'));
      if (!comp.subject && !comp.body) return Promise.reject(new Error('Generate or write a draft first.'));
      var payload = {
        opportunity_id: comp.oppId === 'new' ? null : Number(comp.oppId),
        opportunity: comp.fields,
        contact_id: comp.contact ? comp.contact.id : null,
        link_contact: !!comp.contact,
        recipient: comp.recipient, subject: comp.subject, body: comp.body,
        include_deck: comp.include_deck, draft_id: comp.draftId,
      };
      return api('POST', '/drafts', payload).then(function (j) {
        replaceOpp(j.opportunity);
        comp.oppId = String(j.opportunity.id);
        comp.draftId = j.draft.id;
        comp.dirty = false;
        drawStep2(); drawOutput(); drawSaved();
        return j;
      });
    }

    function drawSaved() {
      saved.textContent = '';
      var o = currentOpp();
      if (!o) { saved.style.display = 'none'; return; }
      saved.style.display = '';
      saved.appendChild(h('h3', null, 'Saved drafts for ' + (o.brand || 'this opportunity')));
      api('GET', '/drafts?opportunity_id=' + o.id).then(function (j) {
        if (!j.drafts.length) { saved.appendChild(h('p', { class: 'muted small', style: 'margin:0' }, 'None yet.')); return; }
        saved.appendChild(h('ul', { class: 'saved-list' }, j.drafts.map(function (d) {
          return h('li', null,
            h('span', null, h('strong', null, d.subject || '(no subject)'), h('div', { class: 'muted small' }, 'To ' + (d.recipient || 'no recipient') + ', saved ' + new Date(d.updated_at.replace(' ', 'T') + 'Z').toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })),
              d.id === comp.draftId ? h('span', { class: 'badge', style: 'margin-left:6px' }, 'Open') : null),
            h('span', { class: 'btn-row' },
              h('button', { class: 'btn secondary small', type: 'button', onclick: function () {
                if (comp.dirty && !confirm('Load this saved draft? Unsaved edits will be lost.')) return;
                comp.draftId = d.id; comp.subject = d.subject; comp.body = d.body; comp.recipient = d.recipient; comp.include_deck = !!d.include_deck; comp.generated = true; comp.dirty = false;
                drawStep2(); drawOutput(); drawSaved();
              } }, 'Load'),
              h('button', { class: 'btn ghost small', type: 'button', onclick: function () {
                if (!confirm('Delete this saved draft?')) return;
                api('DELETE', '/drafts/' + d.id).then(function () { if (comp.draftId === d.id) comp.draftId = null; drawSaved(); }).catch(fail);
              } }, 'Delete')));
        })));
      }).catch(fail);
    }

    var init = state.opps.length ? Promise.resolve() : loadOpps();
    init.then(function () { drawStep2(); drawOutput(); drawSaved(); }).catch(fail);
  }

  // =====================================================================
  // DATA
  // =====================================================================
  function readFile(file, asBase64) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(asBase64 ? String(r.result).split(',')[1] || '' : r.result); };
      r.onerror = function () { reject(new Error('Could not read ' + file.name)); };
      if (asBase64) r.readAsDataURL(file); else r.readAsText(file);
    });
  }

  function renderData() {
    view.appendChild(h('div', { class: 'page-head' }, h('h1', null, 'Data')));
    var grid = h('div', { class: 'data-grid' });
    view.appendChild(grid);

    // Export
    grid.appendChild(h('section', { class: 'panel pad' },
      h('h2', null, 'Export a backup'),
      h('p', { class: 'muted', style: 'margin-top:0' }, 'Downloads every opportunity, contact, and saved draft as one JSON file. Keep it somewhere private.'),
      h('a', { class: 'btn', href: '/admin/api/export', download: '' }, 'Download backup')));

    // Pipeline import
    var pFile = h('input', { type: 'file', accept: '.json,.html,.htm,application/json,text/html', 'aria-label': 'Dashboard or backup file' });
    var pPrev = h('div');
    grid.appendChild(h('section', { class: 'panel pad' },
      h('h2', null, 'Import pipeline'),
      h('p', { class: 'muted', style: 'margin-top:0' }, 'ICONX-Dashboard.html (starter opportunities), your original dashboard’s JSON backup, a backup exported here, or an “update or add” file. You’ll see exactly what will change before anything does.'),
      pFile, pPrev));
    pFile.addEventListener('change', function () {
      var f = pFile.files[0];
      pPrev.textContent = '';
      if (!f) return;
      readFile(f).then(function (text) { return api('POST', '/import/backup/preview', { filename: f.name, content: text }); }).then(function (j) {
        if (j.kind === 'pipeline-update') { previewUpdate(j); return; }
        var statusText = Object.keys(j.incoming.by_status).map(function (k) { return k + ' ' + j.incoming.by_status[k]; }).join(', ');
        var replaceContacts = h('input', { type: 'checkbox' });
        var ack = h('input', { type: 'checkbox' });
        var btn = h('button', { class: 'btn accent', type: 'button', disabled: true }, 'Replace and import');
        ack.addEventListener('change', function () { btn.disabled = !ack.checked; });
        btn.addEventListener('click', function () {
          btn.disabled = true;
          api('POST', '/import/backup/commit', { token: j.token, confirm: true, replace_contacts: replaceContacts.checked }).then(function (r) {
            pPrev.textContent = '';
            pPrev.appendChild(h('p', { class: 'preview' }, 'Imported. You now have ' + r.now.opportunities + ' opportunities, ' + r.now.contacts + ' contacts, and ' + r.now.drafts + ' saved drafts.'));
            pFile.value = '';
            state.opps = [];
            toast('Import complete');
          }).catch(function (e) { btn.disabled = false; fail(e); });
        });
        var isFull = j.kind === 'iconx-backup';
        pPrev.appendChild(h('div', { class: 'preview' },
          h('h3', null, j.label),
          h('table', null,
            h('tr', null, h('th', null, ''), h('th', null, 'In file'), h('th', null, 'Currently saved')),
            h('tr', null, h('td', null, 'Opportunities'), h('td', null, j.incoming.opportunities), h('td', null, j.existing.opportunities)),
            h('tr', null, h('td', null, 'Contacts'), h('td', null, j.incoming.contacts), h('td', null, j.existing.contacts)),
            h('tr', null, h('td', null, 'Saved drafts'), h('td', null, j.incoming.drafts), h('td', null, j.existing.drafts))),
          h('p', { class: 'small' }, 'Statuses in file: ', statusText || '—'),
          j.kind === 'dashboard-html' ? h('p', { class: 'small muted' }, 'Starter import: Mi Tienda and Whataburger are set to Sent; the rest are Draft. Unknown dates are left blank.') : null,
          j.sample.length ? h('table', null, h('tr', null, h('th', null, 'Brand'), h('th', null, 'Campaign'), h('th', null, 'Athlete/event'), h('th', null, 'Status')),
            j.sample.map(function (s) { return h('tr', null, h('td', null, s.brand), h('td', null, s.campaign_name), h('td', null, s.athlete_event), h('td', null, s.status)); })) : null,
          h('div', { class: 'warnbox' }, isFull
            ? 'This replaces ALL ' + j.existing.opportunities + ' opportunities, ' + j.existing.contacts + ' contacts, and ' + j.existing.drafts + ' saved drafts with the backup.'
            : 'This replaces all ' + j.existing.opportunities + ' existing opportunities and ' + j.existing.drafts + ' saved drafts. Contacts are kept' + (j.incoming.contacts ? ' unless you tick the box below.' : '.')),
          !isFull && j.incoming.contacts ? h('label', { class: 'check' }, replaceContacts, 'Also replace my ' + j.existing.contacts + ' contacts with the ' + j.incoming.contacts + ' in this file') : null,
          h('label', { class: 'check', style: 'margin:10px 0' }, ack, 'I understand existing records will be replaced'),
          btn));
      }).catch(function (e) { fail(e); pFile.value = ''; });
    });

    // "Update or add" files: nothing is replaced; matching opportunities are updated.
    function previewUpdate(j) {
      var btn = h('button', { class: 'btn accent', type: 'button' }, 'Update and add');
      btn.addEventListener('click', function () {
        btn.disabled = true;
        api('POST', '/import/backup/commit', { token: j.token, confirm: true }).then(function (r) {
          pPrev.textContent = '';
          var upd = r.results.filter(function (x) { return x.updated; }).length;
          var logged = r.results.reduce(function (a, x) { return a + x.logged; }, 0);
          var skipped = r.results.reduce(function (a, x) { return a + x.skipped; }, 0);
          pPrev.appendChild(h('p', { class: 'preview' }, 'Done. Updated ' + upd + ', added ' + (r.results.length - upd) + '. Logged ' + logged + ' outreach ' + (logged === 1 ? 'entry' : 'entries') +
            (skipped ? ' (' + skipped + ' already logged, skipped)' : '') + '. You now have ' + r.now.opportunities + ' opportunities.'));
          pFile.value = ''; state.opps = []; toast('Import complete');
        }).catch(function (e) { btn.disabled = false; fail(e); });
      });
      pPrev.appendChild(h('div', { class: 'preview' },
        h('h3', null, j.label),
        h('p', { class: 'small muted', style: 'margin-top:0' }, 'Nothing gets replaced or deleted. Matching opportunities are updated, new ones are added, and outreach already logged is skipped, so importing this file again won’t create duplicates.'),
        h('table', null, h('tr', null, h('th', null, 'Opportunity'), h('th', null, 'What happens'), h('th', null, 'Outreach')),
          j.items.map(function (it) {
            return h('tr', null,
              h('td', null, [it.brand, it.campaign_name].filter(Boolean).join(': '), it.athlete_event ? ' (' + it.athlete_event + ')' : ''),
              h('td', null, it.action === 'update' ? 'Update existing: ' + it.match_label + (it.ambiguous ? ' (several matched; this one is updated)' : '') : 'Add new'),
              h('td', null, (it.outreach_new ? it.outreach_new + ' to log' : 'none new') + (it.outreach_existing ? ', ' + it.outreach_existing + ' already logged' : '')));
          })),
        h('div', { style: 'margin-top:12px' }, btn)));
    }

    // Contacts import
    var cFile = h('input', { type: 'file', multiple: true, accept: '.xlsx,.xlsm,.csv', 'aria-label': 'Contact spreadsheets' });
    var cPrev = h('div');
    grid.appendChild(h('section', { class: 'panel pad', style: 'grid-column:1/-1' },
      h('h2', null, 'Import contacts from spreadsheets'),
      h('p', { class: 'muted', style: 'margin-top:0' }, 'Choose one or more .xlsx or .csv files (for example Influencer Marketing Contacts and File for NIL). Every worksheet is read. New contacts are added as Unverified, and likely duplicates are flagged for review. Nothing existing is replaced.'),
      cFile, cPrev));
    cFile.addEventListener('change', function () {
      var files = Array.prototype.slice.call(cFile.files);
      cPrev.textContent = '';
      if (!files.length) return;
      cPrev.appendChild(h('p', { class: 'muted' }, 'Reading…'));
      Promise.all(files.map(function (f) { return readFile(f, true).then(function (b) { return { name: f.name, base64: b }; }); }))
        .then(function (payload) { return api('POST', '/import/contacts/preview', { files: payload }); })
        .then(function (j) {
          cPrev.textContent = '';
          var skip = h('input', { type: 'checkbox' });
          var btn = h('button', { class: 'btn accent', type: 'button' }, 'Import ' + j.total + ' contacts');
          skip.addEventListener('change', function () { btn.textContent = 'Import ' + (skip.checked ? j.total - j.duplicates : j.total) + ' contacts'; });
          btn.addEventListener('click', function () {
            btn.disabled = true;
            api('POST', '/import/contacts/commit', { token: j.token, skip_duplicates: skip.checked }).then(function (r) {
              cPrev.textContent = '';
              cPrev.appendChild(h('p', { class: 'preview' }, 'Added ' + r.added + ' contacts (' + r.flagged + ' flagged as possible duplicates' + (r.skipped ? ', ' + r.skipped + ' skipped' : '') + '). You now have ' + r.now.contacts + ' contacts.'));
              cFile.value = '';
              toast('Contacts imported');
            }).catch(function (e) { btn.disabled = false; fail(e); });
          });
          cPrev.appendChild(h('div', { class: 'preview' },
            h('table', null, h('tr', null, h('th', null, 'File'), h('th', null, 'Worksheet'), h('th', null, 'Usable rows'), h('th', null, 'Skipped'), h('th', null, 'Header row')),
              j.sheets.map(function (s) { return h('tr', null, h('td', null, s.file), h('td', null, s.sheet), h('td', null, s.usable), h('td', null, s.skipped), h('td', null, s.header_found ? 'Found' : 'Not found, columns guessed')); })),
            h('p', null, h('strong', null, j.total + ' usable contacts'), ', including ' + j.duplicates + ' likely duplicates'),
            j.sample.length ? h('table', null, h('tr', null, h('th', null, 'Name'), h('th', null, 'Title'), h('th', null, 'Company'), h('th', null, 'Email'), h('th', null, 'Sheet'), h('th', null, '')),
              j.sample.map(function (s) { return h('tr', null, h('td', null, s.name), h('td', null, s.title), h('td', null, s.company), h('td', null, s.email), h('td', null, s.sheet), h('td', null, s.duplicate ? h('span', { class: 'badge dup' }, s.duplicate) : '')); })) : null,
            h('label', { class: 'check', style: 'margin:12px 0' }, skip, 'Skip likely duplicates instead of importing and flagging them'),
            btn));
        }).catch(function (e) { cPrev.textContent = ''; fail(e); cFile.value = ''; });
    });

    grid.appendChild(h('section', { class: 'panel pad', style: 'grid-column:1/-1' },
      h('h2', null, 'Admin account'),
      h('p', { class: 'muted', style: 'margin:0' }, 'There is one admin account and no public sign-up. To change the username or password, run ', h('code', null, 'npm run create-admin'), ' on the server. That signs out every device.')));
  }

  // ---------- boot ----------
  $('#signout').addEventListener('click', function () {
    fetch('/admin/logout', { method: 'POST', credentials: 'same-origin' }).finally(function () { window.location.href = '/admin/login'; });
  });
  window.addEventListener('hashchange', route);
  window.addEventListener('beforeunload', function (e) { if (state.composer.dirty && state.composer.body) { e.preventDefault(); e.returnValue = ''; } });

  api('GET', '/session').then(function (j) { state.csrf = j.csrf; route(); }).catch(fail);
})();
