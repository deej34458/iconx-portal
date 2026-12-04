'use strict';
const crypto = require('crypto');

const SESSION_DAYS = Number(process.env.SESSION_DAYS || 14);
const SCRYPT = { N: 32768, r: 8, p: 1, keylen: 64 };

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, SCRYPT.keylen, {
    N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p, maxmem: 128 * 1024 * 1024,
  });
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64'), hash.toString('base64')].join('$');
}

function verifyPassword(password, stored) {
  try {
    const [alg, N, r, p, saltB64, hashB64] = String(stored).split('$');
    if (alg !== 'scrypt') return false;
    const expected = Buffer.from(hashB64, 'base64');
    const actual = crypto.scryptSync(password, Buffer.from(saltB64, 'base64'), expected.length, {
      N: Number(N), r: Number(r), p: Number(p), maxmem: 128 * 1024 * 1024,
    });
    return crypto.timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

// A fixed dummy hash so a wrong username costs the same time as a wrong password.
const DUMMY_HASH = hashPassword(crypto.randomBytes(16).toString('hex'));

function sha256(s) {
  return crypto.createHash('sha256').update(s).digest('hex');
}

function cookieName() {
  return isSecureCookies() ? '__Host-iconx_session' : 'iconx_session';
}

function isSecureCookies() {
  if (process.env.COOKIE_SECURE === 'false') return false;
  if (process.env.COOKIE_SECURE === 'true') return true;
  return process.env.NODE_ENV === 'production';
}

function parseCookies(header) {
  const out = {};
  String(header || '').split(';').forEach((part) => {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  });
  return out;
}

function createAuth(db) {
  const getAdmin = db.prepare('SELECT * FROM admin WHERE id = 1');
  const insertSession = db.prepare('INSERT INTO sessions (token_hash, csrf, expires_at) VALUES (?, ?, ?)');
  const findSession = db.prepare('SELECT * FROM sessions WHERE token_hash = ?');
  const deleteSession = db.prepare('DELETE FROM sessions WHERE token_hash = ?');
  const purgeSessions = db.prepare('DELETE FROM sessions WHERE expires_at < ?');

  // Simple in-memory login throttle: 8 failed attempts per IP per 15 minutes.
  const attempts = new Map();
  const WINDOW = 15 * 60 * 1000;
  const MAX = 8;
  function throttled(ip) {
    const a = attempts.get(ip);
    if (!a || Date.now() - a.first > WINDOW) return false;
    return a.count >= MAX;
  }
  function recordFailure(ip) {
    const a = attempts.get(ip);
    if (!a || Date.now() - a.first > WINDOW) attempts.set(ip, { first: Date.now(), count: 1 });
    else a.count += 1;
  }

  function login(username, password, ip) {
    if (throttled(ip)) return { error: 'Too many attempts. Try again in 15 minutes.', status: 429 };
    const admin = getAdmin.get();
    const userOk = admin && typeof username === 'string' &&
      crypto.timingSafeEqual(Buffer.from(sha256(username.trim().toLowerCase())), Buffer.from(sha256(admin.username.toLowerCase())));
    const passOk = verifyPassword(String(password || ''), admin ? admin.password_hash : DUMMY_HASH);
    if (!admin || !userOk || !passOk) {
      recordFailure(ip);
      return { error: 'Incorrect username or password.', status: 401 };
    }
    attempts.delete(ip);
    purgeSessions.run(Date.now());
    const token = crypto.randomBytes(32).toString('base64url');
    const csrf = crypto.randomBytes(24).toString('base64url');
    const expires = Date.now() + SESSION_DAYS * 86400000;
    insertSession.run(sha256(token), csrf, expires);
    return { token, expires };
  }

  function sessionFrom(req) {
    const token = parseCookies(req.headers.cookie)[cookieName()];
    if (!token) return null;
    const s = findSession.get(sha256(token));
    if (!s) return null;
    if (s.expires_at < Date.now()) {
      deleteSession.run(s.token_hash);
      return null;
    }
    return s;
  }

  function setCookie(res, token, expires) {
    const parts = [
      `${cookieName()}=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Strict',
      `Expires=${new Date(expires).toUTCString()}`,
    ];
    if (isSecureCookies()) parts.push('Secure');
    res.setHeader('Set-Cookie', parts.join('; '));
  }

  function clearCookie(res) {
    const parts = [`${cookieName()}=`, 'Path=/', 'HttpOnly', 'SameSite=Strict', 'Expires=Thu, 01 Jan 1970 00:00:00 GMT'];
    if (isSecureCookies()) parts.push('Secure');
    res.setHeader('Set-Cookie', parts.join('; '));
  }

  function logout(req) {
    const s = sessionFrom(req);
    if (s) deleteSession.run(s.token_hash);
  }

  // For HTML pages: redirect to the login page.
  function requirePage(req, res, next) {
    const s = sessionFrom(req);
    if (!s) return res.redirect(302, '/admin/login');
    req.session = s;
    next();
  }

  // For API calls: 401 JSON; also enforce CSRF token on any state-changing request.
  function requireApi(req, res, next) {
    const s = sessionFrom(req);
    if (!s) return res.status(401).json({ error: 'Not signed in.' });
    req.session = s;
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      const sent = String(req.get('x-csrf-token') || '');
      if (sent.length !== s.csrf.length || !crypto.timingSafeEqual(Buffer.from(sent), Buffer.from(s.csrf))) {
        return res.status(403).json({ error: 'Invalid request token. Reload the page.' });
      }
    }
    next();
  }

  return { login, logout, sessionFrom, setCookie, clearCookie, requirePage, requireApi };
}

function setAdmin(db, username, password) {
  if (!username || !/^[A-Za-z0-9._@-]{3,64}$/.test(username)) throw new Error('Username must be 3-64 characters: letters, numbers, . _ @ -');
  if (!password || password.length < 12) throw new Error('Password must be at least 12 characters.');
  const hash = hashPassword(password);
  db.prepare(`INSERT INTO admin (id, username, password_hash) VALUES (1, ?, ?)
              ON CONFLICT(id) DO UPDATE SET username = excluded.username, password_hash = excluded.password_hash, updated_at = datetime('now')`)
    .run(username.trim().toLowerCase(), hash);
  // Changing credentials signs out every device.
  db.prepare('DELETE FROM sessions').run();
}

module.exports = { createAuth, setAdmin, hashPassword, verifyPassword };
