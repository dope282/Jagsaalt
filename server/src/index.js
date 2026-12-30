/**
 * Үл хөдлөхийн туслах — сервер
 *   /              нийтэд нээлттэй каталог
 *   /l/:no         зарын хуудас (Facebook-т хуваалцахад зурагтай preview гарна)
 *   /admin         агентын удирдлагын хэсэг (нэвтрэлттэй)
 *   /webhook       Facebook Messenger webhook
 *   /api/...       JSON API
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import { config, aiEnabled } from './config.js';
import { store } from './store.js';
import { isActive, publicView, sanitizeInput } from './listings.js';
import * as auth from './auth.js';
import { uploadMiddleware, saveImage } from './uploads.js';
import { handleWebhook } from './bot/index.js';
import { verifySignature } from './bot/messenger.js';
import { listingPage, notFoundPage, sitemap } from './pages.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(here, '..', 'public');

const app = express();
app.disable('x-powered-by');
// Cloudflare Tunnel / reverse proxy-ийн ард ажиллана (Docker сүлжээ, localhost)
app.set('trust proxy', process.env.TRUST_PROXY || 'loopback, linklocal, uniquelocal');

app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: true,
    directives: {
      'script-src': ["'self'", "'unsafe-inline'"],
      'script-src-attr': ["'unsafe-inline'"],
      'style-src': ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      'font-src': ["'self'", 'https://fonts.gstatic.com'],
      'img-src': ["'self'", 'data:', 'blob:', 'https:'],
      'connect-src': ["'self'"],
      'upgrade-insecure-requests': null
    }
  },
  crossOriginEmbedderPolicy: false
}));
app.use(cookieParser());

const clientIp = req => ipKeyGenerator(req.get('cf-connecting-ip') || req.ip || '');
const limiter = (windowMin, limit) => rateLimit({ windowMs: windowMin * 60e3, limit, keyGenerator: clientIp, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'Хэт олон хүсэлт. Түр хүлээгээд дахин оролдоно уу.' } });

/* ============================ Messenger webhook ============================ */

app.get('/webhook', (req, res) => {
  if (req.query['hub.mode'] === 'subscribe' && config.fbVerifyToken && req.query['hub.verify_token'] === config.fbVerifyToken) {
    return res.type('text').send(String(req.query['hub.challenge'] || ''));
  }
  res.status(403).send('Verification failed');
});

app.post('/webhook', express.raw({ type: '*/*', limit: '2mb' }), (req, res) => {
  if (!verifySignature(req.body, req.get('x-hub-signature-256'))) return res.sendStatus(403);
  let body;
  try { body = JSON.parse(req.body.toString('utf8')); } catch { return res.sendStatus(400); }
  // Facebook 20 сек дотор хариу хүлээдэг тул шууд 200 буцаагаад, ард нь боловсруулна
  res.status(200).send('EVENT_RECEIVED');
  if (body.object === 'page') handleWebhook(body);
});

app.use(express.json({ limit: '1mb' }));

/* ============================ Нийтийн API ============================ */

const publicConfig = () => ({
  siteTitle: config.siteTitle,
  agentName: config.agentName,
  agentPhone: config.agentPhone,
  pageUsername: config.fbPageUsername
});

app.get('/api/public/config', (req, res) => res.json(publicConfig()));

app.get('/api/public/listings', async (req, res) => {
  const items = (await store.list()).filter(isActive).map(publicView);
  res.set('Cache-Control', 'public, max-age=30').json(items);
});

app.post('/api/public/inquiry', limiter(60, 10), async (req, res) => {
  const name = String(req.body?.name || '').trim().slice(0, 100);
  const phone = String(req.body?.phone || '').replace(/[^\d+ -]/g, '').trim().slice(0, 30);
  const message = String(req.body?.message || '').trim().slice(0, 1500);
  const no = String(req.body?.no || '').trim().slice(0, 10);
  if (req.body?.website) return res.json({ ok: true }); // honeypot — бот
  if (phone.replace(/\D/g, '').length < 8) return res.status(400).json({ error: 'Утасны дугаараа зөв оруулна уу.' });
  await store.logInquiry({ source: 'Вэб', name, phone, message: message || '(мессежгүй)', nos: no ? [no] : [] });
  res.json({ ok: true });
});

/* ============================ Нэвтрэлт ============================ */

app.post('/api/auth/login', limiter(15, 20), (req, res) => {
  const user = auth.login(req, res, req.body?.username, req.body?.password);
  res.json({ user });
});
app.post('/api/auth/logout', (req, res) => { auth.logout(req, res); res.json({ ok: true }); });

const agent = auth.requireAuth();
const admin = auth.requireAuth('admin');

app.get('/api/auth/me', agent, (req, res) => res.json({ user: req.user, config: { ...publicConfig(), aiEnabled: aiEnabled(), publicBaseUrl: config.publicBaseUrl, sheetId: config.dataSource === 'sheets' ? config.sheetId : '' } }));

app.post('/api/auth/password', agent, (req, res) => {
  auth.changeOwnPassword(req.user.username, req.body?.current, req.body?.next);
  auth.login(req, res, req.user.username, req.body?.next); // шинэ session
  res.json({ ok: true });
});

/* ============================ Зар удирдах ============================ */

app.get('/api/listings', agent, async (req, res) => res.json(await store.list({ fresh: req.query.fresh === '1' })));

app.post('/api/listings', agent, async (req, res) => {
  const item = sanitizeInput(req.body);
  delete item.no;
  res.json(await store.save(item));
});

app.put('/api/listings/:no', agent, async (req, res) => {
  const item = sanitizeInput(req.body);
  item.no = req.params.no;
  res.json(await store.save(item));
});

app.delete('/api/listings/:no', agent, async (req, res) => res.json(await store.remove(req.params.no)));

app.post('/api/upload', agent, limiter(10, 60), uploadMiddleware, async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Файл сонгоогүй байна.' });
  res.json(await saveImage(req.file.buffer));
});

app.get('/api/inquiries', agent, async (req, res) => res.json(await store.inquiries()));

/* ============================ Хэрэглэгчид (админ) ============================ */

app.get('/api/users', admin, (req, res) => res.json(auth.listUsers()));
app.post('/api/users', admin, (req, res) => res.json(auth.upsertUser(req.body || {}, { create: true })));
app.put('/api/users/:username', admin, (req, res) => {
  const { password, name, phone, role } = req.body || {};
  if (req.params.username === req.user.username && role && role !== 'admin') {
    return res.status(400).json({ error: 'Өөрийн админ эрхийг хасах боломжгүй.' });
  }
  res.json(auth.upsertUser({ username: req.params.username, password: password || undefined, name, phone, role }));
});
app.delete('/api/users/:username', admin, (req, res) => {
  if (req.params.username === req.user.username) return res.status(400).json({ error: 'Өөрийгөө устгах боломжгүй.' });
  auth.deleteUser(req.params.username);
  res.json({ ok: true });
});

app.get('/api/status', admin, async (req, res) => {
  let data;
  try { data = { ok: true, ...(await store.health()) }; } catch (e) { data = { ok: false, error: e.message }; }
  res.json({
    data,
    ai: { enabled: aiEnabled(), model: aiEnabled() ? config.claudeModel : null },
    messenger: { pageToken: Boolean(config.fbPageToken), verifyToken: Boolean(config.fbVerifyToken), appSecret: Boolean(config.fbAppSecret), webhookUrl: `${config.publicBaseUrl}/webhook` },
    publicBaseUrl: config.publicBaseUrl
  });
});

/* ============================ Хуудсууд ============================ */

app.get('/healthz', (req, res) => res.json({ ok: true }));
app.get('/robots.txt', (req, res) => res.type('text').send(`User-agent: *\nDisallow: /admin\nDisallow: /api/\nSitemap: ${config.publicBaseUrl}/sitemap.xml\n`));
app.get('/sitemap.xml', async (req, res) => res.type('application/xml').send(sitemap((await store.list()).filter(isActive))));

app.get('/l/:no', async (req, res) => {
  const x = (await store.list()).find(l => String(l.no) === req.params.no);
  if (!x || !isActive(x)) return res.status(404).send(notFoundPage(publicConfig()));
  res.send(listingPage(publicView(x), publicConfig()));
});

app.get('/admin', (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'admin.html')));
app.use('/uploads', express.static(config.uploadsDir, { maxAge: '365d', immutable: true, fallthrough: false }));
app.use(express.static(PUBLIC_DIR, { index: 'index.html', maxAge: '5m' }));

/* ============================ Алдаа ============================ */

app.use('/api', (req, res) => res.status(404).json({ error: 'Олдсонгүй' }));
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  const status = err.status || err.statusCode || (err.code === 'LIMIT_FILE_SIZE' ? 413 : 500);
  if (status >= 500) console.error(`[${req.method} ${req.path}]`, err);
  const msg = err.code === 'LIMIT_FILE_SIZE' ? 'Зураг хэт том байна (15MB хүртэл).' : status >= 500 ? 'Серверийн алдаа: ' + err.message : err.message;
  if (req.path.startsWith('/api')) res.status(status).json({ error: msg });
  else res.status(status).type('text').send(msg);
});

auth.bootstrapAdmin();
app.listen(config.port, () => {
  console.log(`✓ Сервер ажиллаж байна: http://localhost:${config.port}  (нийтийн хаяг: ${config.publicBaseUrl})`);
  console.log(`  Өгөгдөл: ${config.dataSource === 'sheets' ? 'Google Sheet ' + config.sheetId : 'локал JSON'} · AI chatbot: ${aiEnabled() ? config.claudeModel : 'идэвхгүй (дүрмийн горим)'}`);
  store.list().then(l => console.log(`  ${l.length} зар уншлаа.`)).catch(e => console.error('  ⚠️ Өгөгдөл уншиж чадсангүй:', e.message));
});
