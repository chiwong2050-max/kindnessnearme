'use strict';

const crypto = require('crypto');

const COOKIE_NAME = 'knm_admin';

function secret() {
  return process.env.SESSION_SECRET || 'development-secret-change-me';
}

function sign(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const mac = crypto.createHmac('sha256', secret()).update(body).digest('base64url');
  return `${body}.${mac}`;
}

function verify(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [body, mac] = token.split('.');
  if (!body || !mac) return null;
  const expected = crypto.createHmac('sha256', secret()).update(body).digest('base64url');
  const a = Buffer.from(mac);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  let payload;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!payload || typeof payload.exp !== 'number' || Date.now() > payload.exp) return null;
  return payload;
}

/** Issue the admin session cookie. */
function issueSession(res, hours = 12) {
  const token = sign({ role: 'admin', exp: Date.now() + hours * 3600 * 1000 });
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: hours * 3600 * 1000,
    path: '/',
  });
}

function clearSession(res) {
  res.clearCookie(COOKIE_NAME, { path: '/' });
}

/** Express middleware: exposes req.isAdmin and res.locals.isAdmin. */
function sessionMiddleware(req, res, next) {
  const token = req.cookies ? req.cookies[COOKIE_NAME] : null;
  const payload = verify(token);
  req.isAdmin = Boolean(payload && payload.role === 'admin');
  res.locals.isAdmin = req.isAdmin;
  next();
}

function requireAdmin(req, res, next) {
  if (req.isAdmin) return next();
  return res.redirect('/admin/login');
}

/** Constant-time-ish password check against the ADMIN_PASSWORD env var. */
function checkPassword(candidate) {
  const expected = process.env.ADMIN_PASSWORD || '';
  if (!expected) return false;
  const a = Buffer.from(String(candidate || ''));
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function hashIp(ip) {
  const salt = secret();
  return crypto.createHash('sha256').update(`${salt}:${ip || 'unknown'}`).digest('hex').slice(0, 32);
}

module.exports = {
  COOKIE_NAME,
  sign,
  verify,
  issueSession,
  clearSession,
  sessionMiddleware,
  requireAdmin,
  checkPassword,
  hashIp,
};
