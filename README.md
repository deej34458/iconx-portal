# ICONX: public site and private portal

- **Public site:** `https://iconxpartners.com`. One page with the wordmark, specialties, and a clickable email. It holds no athlete names, campaigns, contacts, or deal activity.
- **Recent partnerships (opt-in):** the public page stays free of deal activity by default. To show a finished deal the way big agencies do ("Athlete with Brand"), set an opportunity to **Won**, open **Edit**, and tick **Show under "Recent partnerships"**. Only the brand and athlete or event name go public, through `/partnerships.json`. Move the deal out of Won, or untick the box, and it disappears.
- **Private portal:** `https://iconxpartners.com/admin`. One admin account, no sign-up, and three sections: **Pipeline**, **Contacts**, and **Email Drafts**, plus a **Data** tab for imports and backups.

## Stack

| Part | Choice | Why |
|---|---|---|
| Server | Node.js 22 + Express 5 | One small app, no build step |
| Database | SQLite (one file on a persistent disk) | Nothing extra to host. Every change is saved on the server, so any device sees the same data |
| Front end | Plain HTML, CSS, and JS | Portal scripts are served only to a signed-in session |
| Type | Big Shoulders Display (headlines) and Archivo (text), self-hosted in `public/fonts` | Both are open-source (SIL Open Font License; license files included) and load from your own domain |
| Hosting | Railway (Docker + a volume for the database) | Simple deploys, automatic HTTPS, custom domains |

The project has three dependencies: `express`, `better-sqlite3`, and `exceljs` for reading .xlsx files. It also uses `json5`, which reads the dashboard's starter data without executing any of its code.

## How it's secured

- **Server-side sign-in.** Every `/admin` page, every portal script, and every `/admin/api/*` request is checked on the server.
  - Signed-out page requests are redirected to `/admin/login`.
  - Signed-out API calls get `401`.
- **Session cookie.** The session lives in an `HttpOnly`, `Secure`, `SameSite=Strict` cookie (`__Host-iconx_session`). It lasts 14 days. Only a hash of the token is stored.
- **Write protection.** Every change also needs a per-session CSRF token.
- **Password storage.** The password is hashed with scrypt. After 8 failed sign-ins, that IP is locked out for 15 minutes.
- **Single account.** There is one admin account. Running `npm run create-admin` again replaces it and signs out every device.
- **Strict headers.** These include a strict Content-Security-Policy, HSTS, `X-Frame-Options: DENY`, and `noindex` on `/admin`.
- **Private files stay off the public site.** Spreadsheets, backups, the database, and credentials are never in `public/`.
  - `.gitignore` and `.dockerignore` block `*.xlsx`, `*.csv`, `*.db`, `.env`, and backup files.
  - Secrets live only in environment variables.
- **One public data endpoint.** `/partnerships.json` returns only the brand and athlete or event name for Won deals you've switched on. It's empty otherwise.
- **No email sending.** No automatic sender is connected. You copy drafts into Purelymail and send them yourself.

## Run it on your computer (optional)

```bash
npm install
npm run create-admin          # asks for a username and password (12+ characters)
npm run dev                   # http://localhost:3000 and http://localhost:3000/admin
npm test                      # automated workflow test (uses fake SAMPLE data in memory)
```

The database is created at `data/iconx.db`. Set `DATA_DIR` to put it elsewhere.

---

## Deploy to Railway

You'll need a GitHub account and a Railway account on a paid plan. Railway's paid plan is what gives you a persistent volume.

1. **Put the code on GitHub.** Create a **private** repository and push this folder to it. `.gitignore` keeps out `node_modules`, `data`, and any spreadsheets or backups.
2. **Create the service.** In Railway, choose **New Project → Deploy from GitHub repo** and pick the repository. Railway sees `railway.json` and builds with the `Dockerfile`.
3. **Add a volume.** Right-click the service, or use the command palette, then choose **Add Volume**. Set the mount path to **`/data`**. This is where the database lives, and it survives redeploys.
4. **Set the variables** under the service's **Variables** tab:

   | Variable | Value |
   |---|---|
   | `NODE_ENV` | `production` |
   | `DATA_DIR` | `/data` |
   | `TRUST_PROXY` | `1` |
   | `CANONICAL_HOST` | `iconxpartners.com` |
   | `TZ` | `America/New_York` |
   | `ADMIN_USERNAME` | your username, e.g. `dee` |
   | `ADMIN_PASSWORD` | a long, unique password (12+ characters) |

   Don't set `PORT`. Railway provides it.
5. **Deploy.** The logs should show `Admin account "dee" created`.
6. **Remove the password variable.** Delete `ADMIN_PASSWORD` from Variables and let the service redeploy. The account stays in the database, hashed, so the plain-text password no longer sits in your settings.
7. **Test it.** Open the Railway URL (`https://<something>.up.railway.app/admin`) and sign in.

**Change the password later.** Open the service's shell (**⋯ → Shell**, or run `railway ssh` from the Railway CLI) and run `npm run create-admin`. As an alternative, set both `ADMIN_USERNAME` and `ADMIN_PASSWORD`, then run `ADMIN_USERNAME=… ADMIN_PASSWORD=… npm run create-admin` in that shell.

### First things to do in the portal

1. **Data → Import pipeline.** Choose `ICONX-Dashboard.html`. The preview shows 10 opportunities.
   - Mi Tienda and Whataburger are set to **Sent**. The rest are **Draft**.
   - Unknown sent and follow-up dates stay blank.
   - Confirm the import.
   - If you also have your original dashboard's **JSON backup** with newer statuses, import it afterward. The preview shows its counts and statuses before anything is replaced.
2. **Data → Import contacts.** Choose **both** spreadsheets at once: `Influencer Marketing Contacts` and `File for NIL`.
   - Every worksheet is read.
   - The preview lists usable rows and skipped rows for each sheet, plus how many likely duplicates it found.
   - Imported contacts are marked **Unverified**.
   - Likely duplicates are flagged, based on the same email, the same LinkedIn, or the same name and company.
3. **Contacts.** Use **Filter → Possible duplicates** to review flagged contacts. You can **Merge into original**, **Keep both**, or **Delete this one**.
4. **Data → Download backup.** Do this regularly, for example weekly. Keep the file somewhere private.

The importers accept `.xlsx`, `.xlsm`, and `.csv`. If a spreadsheet is the older `.xls` format, open it in Excel or Google Sheets and save it as `.xlsx` first.

---

## Connect iconxpartners.com in Namecheap, keeping Purelymail email working

Purelymail needs your **MX, SPF, DKIM, DMARC, and ownership-verification** records. Leave all of them alone. You'll only touch the records for the website: `@` (ALIAS) and `www` (CNAME).

### 0. Take a snapshot first

In Namecheap, go to **Domain List → Manage (iconxpartners.com) → Advanced DNS** and screenshot the whole page. Your mail records will look roughly like this. Exact values come from your Purelymail settings.

| Type | Host | Value (typical Purelymail) | Touch it? |
|---|---|---|---|
| MX (under **Mail Settings → Custom MX**) | `@` | `mailserver.purelymail.com` | **No** |
| TXT | `@` | `v=spf1 include:_spf.purelymail.com ~all` | **No** |
| TXT | `@` | `purelymail_ownership_proof=…` | **No** |
| CNAME | `purelymail1._domainkey` (and 2, 3) | `key1.dkimroot.purelymail.com` (etc.) | **No** |
| CNAME or TXT | `_dmarc` | `dmarcroot.purelymail.com` or `v=DMARC1; …` | **No** |

> ⚠️ Keep **Mail Settings** on **Custom MX**. If you switch it to another option (Email Forwarding, Private Email, No Email Service), Namecheap removes your MX records and Purelymail mail stops arriving.

### 1. Add the domains in Railway

In the service, open **Settings → Networking → Custom Domain**. Add **`iconxpartners.com`**, then add **`www.iconxpartners.com`**.

Railway shows a target for each, like `abc123.up.railway.app`. It may also show a **TXT verification record**. Keep that page open.

### 2. Remove only the default parking records in Namecheap

Under **Host Records**, delete these if they exist:

- `URL Redirect Record` with host `@` (often pointing to `http://www.iconxpartners.com`)
- `CNAME` with host `www` pointing to `parkingpage.namecheap.com`
- Any `A` or `AAAA` record with host `@` or `www` that points to old hosting

Don't delete any **TXT**, **MX**, `_domainkey`, or `_dmarc` record.

### 3. Add the website records

| Type | Host | Value | TTL |
|---|---|---|---|
| **ALIAS Record** | `@` | the Railway target for `iconxpartners.com` (e.g. `abc123.up.railway.app`) | Automatic |
| **CNAME Record** | `www` | the Railway target for `www.iconxpartners.com` | Automatic |
| TXT Record *(only if Railway shows one)* | exactly what Railway shows (e.g. `_railway-verify`) | exactly what Railway shows | Automatic |

- **Use ALIAS for `@`, not CNAME.** A CNAME on the bare domain conflicts with the MX and TXT records on that name and can break email. Namecheap's ALIAS can sit alongside them.
- **Add the TXT as a new record.** If Railway gives you a TXT record, add it as a **new** record. Never edit or replace your SPF or Purelymail TXT records.
- **Save each record** with the green check mark.

### 4. Wait, then confirm

DNS usually updates within 5 to 30 minutes. Railway then issues the HTTPS certificate on its own.

- **The `@` row in Railway may stay yellow.** Railway may keep showing the CNAME row for `@` as not verified even when everything works. That's expected with ALIAS (flattening), as long as the site loads over HTTPS.
- **www redirects to the bare domain.** `CANONICAL_HOST` makes `https://www.iconxpartners.com` redirect to `https://iconxpartners.com`.

Check that the website records are live and the mail records are unchanged:

```bash
dig +short iconxpartners.com A              # Railway edge IPs (from the ALIAS)
dig +short www.iconxpartners.com CNAME      # your Railway target
dig +short iconxpartners.com MX             # still Purelymail
dig +short iconxpartners.com TXT            # SPF + purelymail ownership proof still present
dig +short purelymail1._domainkey.iconxpartners.com CNAME
dig +short _dmarc.iconxpartners.com
```

Then send yourself a test email to and from `dee@iconxpartners.com`. In Purelymail's domain settings, confirm the DNS checks still show green.

---

## Using the portal

- **Pipeline**
  - The counts at the top are Total, Awaiting reply (Sent), Active conversations (Replied, Meeting, Negotiating), and Follow-ups due (follow-up date today or earlier, not Won or Closed).
  - Filter by any stage, or by follow-ups due. Overdue follow-ups are listed at the top.
  - Add or edit opportunities. Change the status inline.
  - Picking **Sent** for something with no sent date opens the **Mark as sent** dialog.
- **Contacts**
  - Search by partial company, name, title, or email. For example, `Uber` shows every Uber contact with title, email, and LinkedIn.
  - No match shows **No saved contacts** with an **Add contact** button.
  - Each result has **Draft email**, **Edit**, **Link to opportunity**, and **Mark verified**.
- **Email Drafts.** The flow is search company → select contact → choose or create an opportunity → **Generate draft** → edit → **Copy recipient / Copy subject / Copy message** → paste into Purelymail.
  - Drafts use only the facts you enter. They never call you the founder, and they mention a deck only if you tick **Mention an attached deck**.
  - **Save draft** stores it against the opportunity.
  - Copying or saving never changes the status. **Mark as sent…** records the sent date and lets you pick a follow-up date (+3, +7, +14, a specific date, or none).
- **Outreach and follow-ups.** **Mark as sent**, **Log outreach**, and **Log follow-up** record how you reached out (email, form submission, and others), the actual date, the recipient or form, the subject, and the message exactly as sent (paste it from Purelymail, or leave it blank).
  - The follow-up date defaults to 6 calendar days later, Eastern time, and you can change it.
  - Each new touch moves the next follow-up forward from that latest outreach.
  - Only opportunities still in **Sent** (waiting on a reply) are flagged as due. Moving one to Replied, Meeting, Negotiating, Won, or Closed stops the flag and keeps the history, which you can see under **Edit**.
- **Data.** Import the dashboard HTML or a JSON backup (with a preview and confirmation before replacing), import contact spreadsheets, and download a backup.

## "Update or add" import files

A file with `"format": "iconx-pipeline-update"` updates matching opportunities and adds the rest. Nothing is replaced or deleted.
- **Matching.** Opportunities match by brand. If a brand has several, the same athlete wins, then the same campaign.
- **Status.** Status only moves forward, so a deal you've moved to Replied stays Replied.
- **No duplicates.** Outreach already logged (same date, method, and recipient) is skipped, so importing the same file twice changes nothing.
- **Older portal versions.** They reject these files instead of treating them as a full replacement.

## Files

```
src/server.js        routes, security headers, auth gates
src/auth.js          password hashing, sessions, CSRF, login throttle
src/api.js           pipeline, contacts, drafts, import/export API
src/importers.js     spreadsheet + dashboard/backup parsing, duplicate detection
src/drafts.js        email draft builder (template, no AI, no invented facts)
src/db.js            SQLite schema
public/              the public site (only these files are public)
views/, admin-assets/  portal shell and scripts, served only to a signed-in session
scripts/create-admin.js
test/portal.test.js  automated end-to-end API test (SAMPLE data only)
```
