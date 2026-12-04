'use strict';
const path = require('path');
const express = require('express');
const { openDb } = require('./db');
const { createAuth, setAdmin } = require('./auth');
const { buildApi } = require('./api');

function createApp(db) {
  const auth = createAuth(db);
  const app = express();
  app.disable('x-powered-by');
  if (process.env.TRUST_PROXY) app.set('trust proxy', Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY);

  const ROOT = path.join(__dirname, '..');
  const PUBLIC = path.join(ROOT, 'public');
  const ADMIN_ASSETS = path.join(ROOT, 'admin-assets');
  const VIEWS = path.join(ROOT, 'views');

  // Security headers on everything.
  app.use((req, res, next) => {
    res.setHeader('Content-Security-Policy',
      "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; font-src 'self'; " +
      "object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (process.env.NODE_ENV === 'production') res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    next();
  });

  // Optional: send www and other hosts to the canonical domain.
  const canonical = process.env.CANONICAL_HOST;
  if (canonical) {
    app.use((req, res, next) => {
      const host = (req.hostname || '').toLowerCase();
      if (host && host !== canonical && host === 'www.' + canonical) return res.redirect(301, `https://${canonical}${req.originalUrl}`);
      next();
    });
  }

  app.get('/healthz', (req, res) => res.type('text').send('ok'));

  // The only data the public site can read: Won deals you've chosen to show, brand and athlete/event name only.
  const publicPartnerships = db.prepare(`SELECT brand, athlete_event FROM opportunities
    WHERE status = 'Won' AND show_on_site = 1 AND brand <> '' ORDER BY updated_at DESC LIMIT 12`);
  app.get('/partnerships.json', (req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.json(publicPartnerships.all());
  });

  // Optional: when the public site is hosted elsewhere (e.g. Netlify), send "/" straight to the portal.
  if (process.env.PORTAL_ONLY === 'true') app.get('/', (req, res) => res.redirect(302, '/admin'));

  // ---------- public site ----------
  app.use(express.static(PUBLIC, { index: 'index.html', maxAge: '1h', dotfiles: 'ignore' }));

  // ---------- admin (everything below is private) ----------
  app.use('/admin', (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    next();
  });

  app.get('/admin/login', (req, res) => {
    if (auth.sessionFrom(req)) return res.redirect(302, '/admin');
    res.sendFile(path.join(VIEWS, 'login.html'));
  });

  const sameOrigin = (req) => {
    const origin = req.get('origin');
    if (!origin) return true; // same-origin form posts from some browsers omit Origin; cookie is SameSite=Strict anyway
    try { return new URL(origin).host === req.get('host'); } catch { return false; }
  };

  app.post('/admin/login', express.json({ limit: '10kb' }), (req, res) => {
    if (!sameOrigin(req)) return res.status(403).json({ error: 'Bad origin.' });
    const { username, password } = req.body || {};
    const result = auth.login(username, password, req.ip);
    if (result.error) return res.status(result.status).json({ error: result.error });
    auth.setCookie(res, result.token, result.expires);
    res.json({ ok: true });
  });

  app.post('/admin/logout', (req, res) => {
    if (!sameOrigin(req)) return res.status(403).json({ error: 'Bad origin.' });
    auth.logout(req);
    auth.clearCookie(res);
    res.json({ ok: true });
  });

  // Portal shell + its scripts/styles require a session.
  app.get(['/admin', '/admin/'], auth.requirePage, (req, res) => res.sendFile(path.join(VIEWS, 'admin.html')));
  app.use('/admin/assets', auth.requirePage, express.static(ADMIN_ASSETS, { dotfiles: 'ignore', fallthrough: false }));

  // JSON API: every request authenticated; writes need the CSRF token.
  app.use('/admin/api', auth.requireApi, express.json({ limit: '25mb' }));
  app.get('/admin/api/session', (req, res) => {
    const admin = db.prepare('SELECT username FROM admin WHERE id = 1').get();
    res.json({ username: admin ? admin.username : '', csrf: req.session.csrf });
  });
  app.use('/admin/api', buildApi(db));
  app.use('/admin/api', (req, res) => res.status(404).json({ error: 'Not found.' }));
  app.use('/admin', auth.requirePage, (req, res) => res.redirect(302, '/admin'));

  // 404 for anything else.
  app.use((req, res) => res.status(404).sendFile(path.join(PUBLIC, '404.html')));

  // Errors: never leak internals.
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'That file is too large.' });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Bad request.' });
    const code = err.status || err.statusCode;
    if (code >= 400 && code < 500) return res.status(code === 403 ? 404 : code).type('text').send('Not found.');
    console.error(err);
    if (req.path.startsWith('/admin/api')) return res.status(500).json({ error: 'Something went wrong. Nothing was changed.' });
    res.status(500).type('text').send('Something went wrong.');
  });

  return app;
}

function bootstrapAdmin(db) {
  const exists = db.prepare('SELECT 1 FROM admin WHERE id = 1').get();
  const { ADMIN_USERNAME, ADMIN_PASSWORD } = process.env;
  if (!exists && ADMIN_USERNAME && ADMIN_PASSWORD) {
    setAdmin(db, ADMIN_USERNAME, ADMIN_PASSWORD);
    console.log(`Admin account "${ADMIN_USERNAME}" created. You can now remove ADMIN_PASSWORD from the environment.`);
  } else if (!exists) {
    console.warn('No admin account yet. Set ADMIN_USERNAME and ADMIN_PASSWORD, or run: npm run create-admin');
  }
}

if (require.main === module) {
  const db = openDb();
  bootstrapAdmin(db);
  const app = createApp(db);
  const port = Number(process.env.PORT || 3000);
  app.listen(port, () => console.log(`ICONX running on http://localhost:${port}`));
}

module.exports = { createApp, bootstrapAdmin };
