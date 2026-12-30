/**
 * Тохиргоо — бүгд environment хувьсагчаас (.env файл эсвэл docker-compose).
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

// .env файлыг энгийнээр уншина (dotenv хамаарал шаардлагагүй)
function loadDotEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m || line.trim().startsWith('#')) continue;
    let v = m[2];
    if (/^".*"$|^'.*'$/.test(v)) v = v.slice(1, -1);
    if (process.env[m[1]] === undefined) process.env[m[1]] = v;
  }
}
loadDotEnv(path.resolve(process.cwd(), '.env'));

const env = (k, d = '') => (process.env[k] ?? d).trim();

const DATA_DIR = path.resolve(env('DATA_DIR', './data'));
fs.mkdirSync(path.join(DATA_DIR, 'uploads'), { recursive: true });

// SESSION_SECRET өгөөгүй бол data/ дотор нэг удаа үүсгэж хадгална
function sessionSecret() {
  const fromEnv = env('SESSION_SECRET');
  if (fromEnv) return fromEnv;
  const f = path.join(DATA_DIR, '.session-secret');
  if (!fs.existsSync(f)) fs.writeFileSync(f, crypto.randomBytes(48).toString('hex'), { mode: 0o600 });
  return fs.readFileSync(f, 'utf8').trim();
}

export const config = {
  port: Number(env('PORT', '8080')),
  publicBaseUrl: env('PUBLIC_BASE_URL', 'http://localhost:8080').replace(/\/+$/, ''),
  dataDir: DATA_DIR,
  uploadsDir: path.join(DATA_DIR, 'uploads'),
  sessionSecret: sessionSecret(),
  sessionDays: Number(env('SESSION_DAYS', '14')),

  // Өгөгдлийн эх сурвалж: "sheets" (Google Sheet) эсвэл "json" (локал файл, туршилтад)
  dataSource: env('DATA_SOURCE', 'sheets'),
  sheetId: env('SHEET_ID', '1QrWDoKArU3WQC1xnc4ZHBTKY3d9YCpkBWtoLe9_YbWg'),
  listSheet: env('LIST_SHEET', 'Жагсаалт'),
  logSheet: env('LOG_SHEET', 'Лавлагаа'),
  googleCredentialsFile: env('GOOGLE_APPLICATION_CREDENTIALS', path.join(DATA_DIR, 'google-service-account.json')),
  cacheSeconds: Number(env('CACHE_SECONDS', '60')),

  agentName: env('AGENT_NAME', ''),
  agentPhone: env('AGENT_PHONE', ''),
  siteTitle: env('SITE_TITLE', 'Үл хөдлөхийн зарууд'),

  // Анхны админ (хэрэглэгч байхгүй үед автоматаар үүснэ)
  adminUsername: env('ADMIN_USERNAME', 'admin'),
  adminPassword: env('ADMIN_PASSWORD', ''),

  // Facebook Messenger
  fbPageToken: env('FB_PAGE_TOKEN'),
  fbVerifyToken: env('FB_VERIFY_TOKEN'),
  fbAppSecret: env('FB_APP_SECRET'),
  fbPageUsername: env('FB_PAGE_USERNAME'),

  // Claude AI (байхгүй бол chatbot дүрэмд суурилсан горимоор ажиллана)
  anthropicKey: env('ANTHROPIC_API_KEY'),
  claudeModel: env('AI_MODEL', 'claude-opus-5-5'),
  claudeEffort: env('AI_EFFORT', 'low'),

  listingUrlPrefix: 'https://www.remax.mn/mn-mn/листингүүд/x/x/x/'
};

export const aiEnabled = () => Boolean(config.anthropicKey);
