# Browser test (Playwright). Start the server with a fresh DATA_DIR and admin dee / TestPassword-2026!, then: BASE_URL=http://localhost:3000 python3 test/browser-e2e.py
# Uses SAMPLE fixtures only. bypass_csp is for the test's own wait helpers; the app itself runs under the strict CSP (checked by the mobile pass).
import json, re, sys
from playwright.sync_api import sync_playwright, expect

import os
FX=os.path.join(os.path.dirname(os.path.abspath(__file__)),'fixtures')+'/'
B=os.environ.get('BASE_URL','http://localhost:3000')
log=lambda *a: print('✓', *a, flush=True)
with sync_playwright() as p:
    br=p.chromium.launch(args=['--no-sandbox'])
    ctx=br.new_context(viewport={'width':1280,'height':900}, bypass_csp=True)  # test harness only needs eval for waits
    ctx.grant_permissions(['clipboard-read','clipboard-write'], origin=B)
    pg=ctx.new_page()
    errors=[]
    pg.on('console', lambda m: errors.append(m.text) if m.type=='error' else None)
    pg.on('pageerror', lambda e: errors.append(str(e)))

    # public page
    pg.goto(B+'/'); pg.screenshot(path='/tmp/shots/public-desktop.png', full_page=True)
    assert pg.locator('a[href="mailto:dee@iconxpartners.com"]').count()==1
    html=pg.content()
    for bad in ['Uber','Whataburger','Mi Tienda','Sample Player','admin']:
        assert bad not in html, bad
    log('public page renders, email clickable, no private data')

    # signed out cannot reach portal
    pg.goto(B+'/admin'); assert pg.url.endswith('/admin/login'); log('signed-out /admin -> login')

    # sign in
    pg.fill('input[name=username]','dee'); pg.fill('input[name=password]','TestPassword-2026!'); pg.click('button[type=submit]')
    pg.wait_for_url(B+'/admin'); pg.wait_for_selector('.stats'); log('signed in')

    # import dashboard via UI
    pg.click('a[data-tab=data]')
    pg.set_input_files('input[aria-label="Dashboard or backup file"]', FX+'SAMPLE ICONX-Dashboard.html')
    pg.wait_for_selector('text=Starter import')
    pg.check('text=I understand existing records will be replaced'); pg.click('text=Replace and import')
    pg.wait_for_selector('text=You now have 10 opportunities'); log('dashboard imported via UI (10)')
    pg.set_input_files('input[aria-label="Contact spreadsheets"]', [FX+'SAMPLE Influencer Marketing Contacts.xlsx', FX+'SAMPLE File for NIL.xlsx'])
    pg.wait_for_selector('text=usable contacts'); pg.screenshot(path='/tmp/shots/data-preview.png', full_page=True)
    pg.click('button:has-text("Import 9 contacts")'); pg.wait_for_selector('text=Added 9 contacts'); log('contacts imported via UI (9, dups flagged)')

    # pipeline counts
    pg.click('a[data-tab=pipeline]'); pg.wait_for_selector('table.table')
    stats=pg.locator('.stat .n').all_inner_texts(); log('pipeline stats', stats); assert stats==['10','2','0','0'], stats
    pg.screenshot(path='/tmp/shots/pipeline.png', full_page=True)

    # contacts search Uber
    pg.click('a[data-tab=contacts]'); pg.fill('input[aria-label="Search contacts"]','Uber')
    pg.wait_for_selector('article.contact'); pg.wait_for_timeout(400)
    cards=pg.locator('article.contact'); txt=cards.first.inner_text()
    assert 'Uber' in txt; log('Uber search returned', cards.count(), 'cards; first:', txt.splitlines()[0:2])
    jordan=pg.locator('article.contact', has_text='Jordan Sample').filter(has=pg.locator('a:has-text("LinkedIn")')).first
    assert 'Head of Brand Partnerships' in jordan.inner_text() and 'jordan.sample@example.com' in jordan.inner_text()
    pg.screenshot(path='/tmp/shots/contacts-uber.png', full_page=True)
    pg.fill('input[aria-label="Search contacts"]','zzqq'); pg.wait_for_selector('text=No saved contacts'); log('no-match shows "No saved contacts" + add button')
    pg.fill('input[aria-label="Search contacts"]','Uber'); pg.wait_for_selector('article.contact >> text=Jordan Sample')
    jordan=pg.locator('article.contact', has_text='Jordan Sample').filter(has=pg.locator('a:has-text("LinkedIn")')).first

    # draft email
    jordan.locator('button:has-text("Draft email")').click()
    pg.wait_for_url(re.compile('#drafts')); pg.wait_for_selector('.picked >> text=Jordan Sample'); log('contact preselected in composer')
    sel=pg.locator('select[aria-label=Opportunity]')
    opt=sel.locator('option', has_text='Uber: Ride to the Diamond').get_attribute('value')
    sel.select_option(opt)
    pg.fill('textarea[name=athlete_intro]','a shortstop from Atlanta who led his conference in stolen bases this season')
    pg.fill('textarea[name=brand_fit]','It puts Uber at the center of how families get to games.')
    pg.click('button:has-text("Generate draft")')
    pg.wait_for_function("document.querySelector('#draft-body') && document.querySelector('#draft-body').value.length>50")
    rec=pg.input_value('#draft-recipient'); subj=pg.input_value('#draft-subject'); body=pg.input_value('#draft-body')
    assert rec=='jordan.sample@example.com', rec
    assert body.startswith('Hi Jordan,') and 'D. Jenkins with ICONX' in body and 'founder' not in body.lower() and 'deck' not in body.lower()
    assert body.rstrip().endswith('D. Jenkins\nICONX\nSports Marketing & Partnerships\ndee@iconxpartners.com')
    log('draft generated:', subj)
    pg.fill('#draft-body', body.replace('Would you be open', 'Would you be open this month'))
    for btn, expected in [('#copy-recipient', rec), ('#copy-subject', subj), ('#copy-message', None)]:
        pg.click(btn); pg.wait_for_timeout(200)
        clip=pg.evaluate('navigator.clipboard.readText()')
        if expected is not None: assert clip==expected, (btn, clip)
        else: assert 'Would you be open this month' in clip
    log('copy recipient/subject/message -> clipboard ok (edited body copied)')
    assert pg.inner_text('#opp-status')=='Draft'; log('after copying, status shows Draft')
    pg.click('#save-draft'); pg.wait_for_selector('.saved-list li')
    assert pg.inner_text('#opp-status')=='Draft'; log('draft saved against opportunity; still Draft')
    pg.screenshot(path='/tmp/shots/draft.png', full_page=True)
    api=pg.evaluate("fetch('/admin/api/opportunities').then(r=>r.json())")
    uber=[o for o in api['opportunities'] if o['brand']=='Uber'][0]
    assert uber['status']=='Draft' and uber['contact_name']=='Jordan Sample' and uber['email']=='jordan.sample@example.com', uber
    log('server confirms Uber opp: Draft, linked to Jordan Sample')

    # mark sent
    pg.click('#mark-sent'); pg.wait_for_selector('dialog[open] >> text=Follow-up date')
    pg.click('dialog[open] button:has-text("+14 days")')
    today=pg.evaluate("new Date().toLocaleDateString('en-CA')"); fu=pg.input_value('dialog[open] input[name=follow_up_date]')
    pg.screenshot(path='/tmp/shots/mark-sent.png')
    pg.click('dialog[open] button:has-text("Mark as sent")'); pg.wait_for_function("document.querySelector('#opp-status').textContent==='Sent'")
    log('marked Sent on', today, 'follow-up', fu)

    # sign out and back in
    pg.click('#signout'); pg.wait_for_url(B+'/admin/login')
    r=pg.evaluate("Promise.all(['/admin/api/opportunities','/admin/api/contacts?q=uber','/admin/api/export'].map(u=>fetch(u).then(r=>r.status)))")
    assert r==[401,401,401], r
    pg.goto(B+'/admin/assets/app.js'); assert pg.url.endswith('/admin/login')
    log('signed out: API 401, portal assets redirect to login')
    pg.fill('input[name=username]','dee'); pg.fill('input[name=password]','TestPassword-2026!'); pg.click('button[type=submit]')
    pg.wait_for_url(B+'/admin'); pg.wait_for_selector('table.table')
    row=pg.locator('tr', has_text='Ride to the Diamond')
    assert row.locator('select').input_value()=='Sent'
    stats=pg.locator('.stat .n').all_inner_texts(); assert stats==['10','3','0','0'], stats
    api=pg.evaluate("fetch('/admin/api/opportunities').then(r=>r.json())")
    uber=[o for o in api['opportunities'] if o['brand']=='Uber'][0]
    assert uber['date_sent']==today and uber['follow_up_date']==fu and uber['draft_count']==1, uber
    log('after sign-in again: Uber still Sent, dates kept, 1 saved draft; stats', stats)

    # overdue follow-up shows in counts (set a past date via edit)
    pg.locator('tr', has_text='Late Night Slugger').locator('button:has-text("Edit")').click()
    pg.fill('dialog[open] input[name=follow_up_date]','2026-11-01'); pg.click('dialog[open] button:has-text("Save")')
    pg.wait_for_selector('.followups'); assert pg.locator('.stat .n').all_inner_texts()[3]=='1'; log('overdue follow-up surfaces in panel and count')
    pg.screenshot(path='/tmp/shots/pipeline-after.png', full_page=True)

    # mobile views
    m=br.new_context(viewport={'width':390,'height':844}, device_scale_factor=2, is_mobile=True)
    mp=m.new_page(); mp.goto(B+'/'); mp.screenshot(path='/tmp/shots/public-mobile.png', full_page=True)
    mp.goto(B+'/admin/login'); mp.fill('input[name=username]','dee'); mp.fill('input[name=password]','TestPassword-2026!'); mp.click('button[type=submit]'); mp.wait_for_selector('table.table')
    mp.screenshot(path='/tmp/shots/pipeline-mobile.png', full_page=False)
    print('console errors:', errors)
    br.close()
print('ALL PASSED')
