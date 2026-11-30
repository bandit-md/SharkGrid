import { scrypt, randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { get, run, track } from './db.js';
import { HttpError } from './http.js';
import { config } from './config.js';

const kdf = promisify(scrypt);
const OPTS = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const DAY = 86400_000;
const sha = t => createHash('sha256').update(t).digest('hex');

export async function hashPassword(pw) {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${(await kdf(pw, salt, 32, OPTS)).toString('hex')}`;
}
export async function checkPassword(pw, stored) {
  const [s, h] = stored.split(':');
  return timingSafeEqual(await kdf(pw, Buffer.from(s, 'hex'), 32, OPTS), Buffer.from(h, 'hex'));
}
const DUMMY = await hashPassword('timing-equaliser');

const cleanEmail = e => String(e || '').trim().toLowerCase();
export function checkNewPassword(p) {
  if (typeof p !== 'string' || p.length < 10 || p.length > 200) throw new HttpError(400, 'Password must be 10 to 200 characters.');
}

function cookie(value, maxAge) {
  return `sg_session=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${config.appUrl.startsWith('https:') ? '; Secure' : ''}`;
}
export function startSession(res, userId) {
  const token = randomBytes(32).toString('base64url');
  run('DELETE FROM sessions WHERE expires < ?', Date.now());
  run('INSERT INTO sessions(hash,user_id,expires) VALUES(?,?,?)', sha(token), userId, Date.now() + 30 * DAY);
  res.setHeader('Set-Cookie', cookie(token, 30 * 86400));
}
const tokenOf = req => /(?:^|;\s*)sg_session=([\w-]+)/.exec(req.headers.cookie || '')?.[1];
export function currentUser(req) {
  const t = tokenOf(req);
  return t ? get('SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.hash=? AND s.expires>?', sha(t), Date.now()) : undefined;
}
export function endSession(req, res) {
  const t = tokenOf(req);
  if (t) run('DELETE FROM sessions WHERE hash=?', sha(t));
  res.setHeader('Set-Cookie', cookie('', 0));
}

export async function register({ email, password, acceptRisk }) {
  email = cleanEmail(email);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 200) throw new HttpError(400, 'Enter a valid email address.');
  checkNewPassword(password);
  if (acceptRisk !== true) throw new HttpError(400, 'Please accept the risk disclosure to continue.');
  const pass = await hashPassword(password);
  try {
    const id = Number(run('INSERT INTO users(email,pass,created,risk_ack) VALUES(?,?,?,?)', email, pass, Date.now(), Date.now()).lastInsertRowid);
    track('signup', id);
    return id;
  } catch (e) {
    if (/UNIQUE/.test(e.message)) throw new HttpError(409, 'An account with that email already exists.');
    throw e;
  }
}
export async function login({ email, password }) {
  const u = get('SELECT * FROM users WHERE email=?', cleanEmail(email));
  const ok = await checkPassword(String(password || '').slice(0, 200), u?.pass || DUMMY);
  if (!u || !ok) throw new HttpError(401, 'Incorrect email or password.');
  return u.id;
}
