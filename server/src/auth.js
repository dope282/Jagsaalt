/**
 * Хэрэглэгч ба нэвтрэлт.
 *  - Хэрэглэгчид data/users.json-д (нууц үг scrypt-ээр hash хийгдсэн)
 *  - Session: HMAC-аар гарын үсэг зурсан httpOnly cookie
 *  - Эрх: "admin" (бүгд + хэрэглэгч удирдах), "agent" (зар удирдах)
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from './config.js';

const USERS_FILE = path.join(config.dataDir, 'users.json');
const COOKIE = 'jg_session';

const readUsers = () => { try { return JSON.parse(fs.readFileSync(USERS_FILE, 'utf8')); } catch { return []; } };
const writeUsers = u => { fs.writeFileSync(USERS_FILE + '.tmp', JSON.stringify(u, null, 2), { mode: 0o600 }); fs.renameSync(USERS_FILE + '.tmp', USERS_FILE); };

export function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pw, salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}
function verifyPassword(pw, stored) {
  const [alg, saltHex, hashHex] = String(stored || '').split('$');
  if (alg !== 'scrypt') return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = crypto.scryptSync(String(pw), Buffer.from(saltHex, 'hex'), expected.length);
  return crypto.timingSafeEqual(expected, actual);
}
// Хэрэглэгч олдоогүй үед ч ижил хугацаа зарцуулна (username тааварлахаас сэргийлэх)
const DUMMY_HASH = hashPassword(crypto.randomBytes(8).toString('hex'));

const pub = u => ({ username: u.username, name: u.name || '', phone: u.phone || '', role: u.role });

export function validatePassword(pw) {
  if (String(pw || '').length < 8) {
    throw Object.assign(new Error('Нууц үг хамгийн багадаа 8 тэмдэгт байна.'), { status: 400 });
  }
}

export function listUsers() { return readUsers().map(pub); }

export function upsertUser({ username, password, name, phone, role }, { create = false } = {}) {
  username = String(username || '').trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,32}$/.test(username)) {
    throw Object.assign(new Error('Нэвтрэх нэр 3–32 тэмдэгт, латин үсэг/тоо/._- байна.'), { status: 400 });
  }
  const users = readUsers();
  let u = users.find(x => x.username === username);
  if (create && u) throw Object.assign(new Error('Ийм нэртэй хэрэглэгч бүртгэлтэй байна.'), { status: 409 });
  if (!u) {
    if (!password) throw Object.assign(new Error('Нууц үг шаардлагатай.'), { status: 400 });
    u = { username, createdAt: new Date().toISOString() };
    users.push(u);
  }
  if (password) { validatePassword(password); u.hash = hashPassword(password); u.pwChangedAt = Date.now(); }
  if (name !== undefined) u.name = String(name).slice(0, 100);
  if (phone !== undefined) u.phone = String(phone).slice(0, 40);
  if (role !== undefined) u.role = role === 'admin' ? 'admin' : 'agent';
  if (!u.role) u.role = 'agent';
  writeUsers(users);
  return pub(u);
}

export function deleteUser(username) {
  const users = readUsers();
  const left = users.filter(u => u.username !== username);
  if (!left.some(u => u.role === 'admin')) throw Object.assign(new Error('Сүүлийн админыг устгах боломжгүй.'), { status: 400 });
  writeUsers(left);
}

/** Анх ажиллахад: хэрэглэгч байхгүй бол ADMIN_PASSWORD-оор админ үүсгэнэ */
export function bootstrapAdmin() {
  if (readUsers().length) return;
  if (!config.adminPassword) {
    console.warn('⚠️  Хэрэглэгч бүртгэлгүй байна. ADMIN_PASSWORD тохируулж эсвэл `npm run user -- add <нэр> --admin` ажиллуулна уу.');
    return;
  }
  upsertUser({ username: config.adminUsername, password: config.adminPassword, role: 'admin', name: config.agentName, phone: config.agentPhone });
  console.log(`✓ Анхны админ "${config.adminUsername}" үүслээ.`);
}

/* ------------------------------ session ------------------------------ */

const sign = s => crypto.createHmac('sha256', config.sessionSecret).update(s).digest('base64url');

function makeToken(u) {
  const payload = Buffer.from(JSON.stringify({ u: u.username, exp: Date.now() + config.sessionDays * 864e5, iat: Date.now() })).toString('base64url');
  return `${payload}.${sign(payload)}`;
}

function readToken(tok) {
  const [payload, sig] = String(tok || '').split('.');
  if (!payload || !sig) return null;
  const a = Buffer.from(sig), b = Buffer.from(sign(payload));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  let data;
  try { data = JSON.parse(Buffer.from(payload, 'base64url').toString()); } catch { return null; }
  if (!data.exp || data.exp < Date.now()) return null;
  const u = readUsers().find(x => x.username === data.u);
  // Нууц үг солигдсон бол хуучин session хүчингүй
  if (!u || (u.pwChangedAt && data.iat < u.pwChangedAt)) return null;
  return u;
}

const cookieOpts = req => ({
  httpOnly: true,
  sameSite: 'lax',
  secure: req.secure,
  path: '/',
  maxAge: config.sessionDays * 864e5
});

export function login(req, res, username, password) {
  const u = readUsers().find(x => x.username === String(username || '').trim().toLowerCase());
  const ok = verifyPassword(password, u ? u.hash : DUMMY_HASH) && u;
  if (!ok) throw Object.assign(new Error('Нэвтрэх нэр эсвэл нууц үг буруу байна.'), { status: 401 });
  res.cookie(COOKIE, makeToken(u), cookieOpts(req));
  return pub(u);
}

export function logout(req, res) { res.clearCookie(COOKIE, { ...cookieOpts(req), maxAge: undefined }); }

export function changeOwnPassword(username, current, next) {
  const u = readUsers().find(x => x.username === username);
  if (!u || !verifyPassword(current, u.hash)) throw Object.assign(new Error('Одоогийн нууц үг буруу байна.'), { status: 400 });
  return upsertUser({ username, password: next });
}

/** Middleware: нэвтэрсэн хэрэглэгч шаардана. Өөрчлөлт хийх хүсэлтэд CSRF header шалгана. */
export function requireAuth(role) {
  return (req, res, next) => {
    const u = readToken(req.cookies?.[COOKIE]);
    if (!u) return res.status(401).json({ error: 'Нэвтрэх шаардлагатай.' });
    if (role === 'admin' && u.role !== 'admin') return res.status(403).json({ error: 'Зөвхөн админ эрхтэй.' });
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.get('x-requested-with') !== 'fetch') {
      return res.status(403).json({ error: 'CSRF шалгалт амжилтгүй.' });
    }
    req.user = pub(u);
    next();
  };
}
