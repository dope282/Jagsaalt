/**
 * Зарын өгөгдлийн загвар: Sheet-ийн A–R баганатай яг ижил дараалал.
 * Мөр ↔ объект хөрвүүлэлт, форматлах туслах функцууд.
 */
import { config } from './config.js';

export const COLS = [
  { key: 'no', label: '№' },
  { key: 'deal', label: 'Гүйлгээ' },
  { key: 'type', label: 'Төрөл' },
  { key: 'status', label: 'Төлөв' },
  { key: 'price', label: 'Үнэ (₮)' },
  { key: 'area', label: 'Талбай (м²)' },
  { key: 'ppm', label: '1 м² үнэ (₮)' },
  { key: 'rooms', label: 'Өрөө' },
  { key: 'floor', label: 'Давхар' },
  { key: 'year', label: 'Ашиглалтад орсон он' },
  { key: 'district', label: 'Дүүрэг / Сум' },
  { key: 'khoroo', label: 'Хороо' },
  { key: 'project', label: 'Хотхон / Төсөл' },
  { key: 'title', label: 'Гарчиг' },
  { key: 'image', label: 'Зураг' },
  { key: 'link', label: 'Зарын линк' },
  { key: 'listingId', label: 'Зарын ID' },
  { key: 'ref', label: 'Лавлах дугаар' }
];
export const NCOL = COLS.length;
export const colIdx = Object.fromEntries(COLS.map((c, i) => [c.key, i]));
export const colLetter = i => String.fromCharCode(65 + i);

const STR_KEYS = ['no', 'deal', 'type', 'status', 'rooms', 'floor', 'year', 'district', 'khoroo', 'project', 'title', 'listingId', 'ref'];
// Нийтэд харуулахгүй талбар (кадастр / гэрчилгээний дугаар)
const PRIVATE_KEYS = ['ref', '_row'];

export function num(v) {
  if (v === '' || v === null || v === undefined) return '';
  if (typeof v === 'number') return v;
  const n = Number(String(v).replace(/[,\s₮]/g, ''));
  return Number.isNaN(n) ? '' : n;
}

/** =HYPERLINK("url","текст") → url */
export function extractUrl(f) {
  if (!f) return '';
  const m = String(f).match(/HYPERLINK\(\s*"([^"]+)"/i);
  return m ? m[1] : '';
}

/**
 * Sheet-ийн нэг мөр (утга + томьёо) → объект
 * @param values  UNFORMATTED_VALUE мөр
 * @param formulas FORMULA мөр
 */
export function rowToListing(values, formulas, rowNumber) {
  const o = { _row: rowNumber };
  COLS.forEach((c, i) => { o[c.key] = values[i] ?? ''; });
  const fImg = formulas?.[colIdx.image];
  const fLink = formulas?.[colIdx.link];
  o.image = extractUrl(fImg) || (/^https?:/.test(o.image) ? String(o.image) : '');
  o.link = extractUrl(fLink) || (/^https?:/.test(o.link) ? String(o.link) : '');
  for (const k of STR_KEYS) o[k] = o[k] === null || o[k] === undefined ? '' : String(o[k]).trim();
  if (!o.link || o.link === config.listingUrlPrefix) o.link = o.listingId ? config.listingUrlPrefix + o.listingId : '';
  o.price = num(o.price);
  o.area = num(o.area);
  o.ppm = num(o.ppm);
  if (o.ppm === '' && o.price && o.area) o.ppm = o.price / o.area;
  return o;
}

const q = s => String(s).replace(/"/g, '""');
// Томьёо оруулахаас сэргийлэх
const safe = s => {
  s = s === null || s === undefined ? '' : String(s).trim();
  return /^[=+@-]/.test(s) && !/^-?\d/.test(s) ? "'" + s : s;
};
// USER_ENTERED горимд текст хэвээр үлдэх ёстой утгууд (тэг алдагдах, огноо болохоос сэргийлэх)
const asText = s => { s = safe(s); return s && !s.startsWith("'") ? "'" + s : s; };

/** Объект → Sheet-ийн мөр (USER_ENTERED, томьёотой) */
export function listingToRow(it, row) {
  const image = String(it.image || '').trim();
  const listingId = String(it.listingId || '').trim();
  const link = String(it.link || '').trim();
  const L = colLetter;
  let linkCell = '';
  if (listingId && (!link || link === config.listingUrlPrefix + listingId)) {
    linkCell = `=HYPERLINK("${config.listingUrlPrefix}"&${L(colIdx.listingId)}${row},"Зар үзэх")`;
  } else if (link) {
    linkCell = `=HYPERLINK("${q(link)}","Зар үзэх")`;
  }
  const n = v => (num(v) === '' ? safe(v) : num(v));
  return [
    Number(it.no),
    safe(it.deal),
    safe(it.type),
    safe(it.status),
    num(it.price),
    num(it.area),
    `=IF(${L(colIdx.area)}${row}>0,${L(colIdx.price)}${row}/${L(colIdx.area)}${row},"")`,
    n(it.rooms),
    asText(it.floor),
    n(it.year),
    safe(it.district),
    asText(it.khoroo),
    safe(it.project),
    safe(it.title),
    image ? `=HYPERLINK("${q(image)}","Зураг")` : '',
    linkCell,
    asText(listingId),
    asText(it.ref)
  ];
}

/** Хэрэглэгчээс ирсэн зарыг шалгаж цэвэрлэнэ */
export function sanitizeInput(body) {
  const it = {};
  for (const c of COLS) {
    if (c.key === 'ppm') continue;
    let v = body?.[c.key];
    if (v === undefined || v === null) v = '';
    it[c.key] = typeof v === 'number' ? v : String(v).trim().slice(0, 500);
  }
  it.price = num(it.price);
  it.area = num(it.area);
  const errors = [];
  if (!it.title) errors.push('Гарчиг');
  if (!it.deal) errors.push('Гүйлгээ');
  if (!it.type) errors.push('Төрөл');
  if (it.price === '') errors.push('Үнэ');
  for (const k of ['image', 'link']) {
    if (it[k] && !/^https?:\/\//i.test(it[k])) errors.push(k === 'image' ? 'Зургийн линк' : 'Зарын линк');
  }
  if (errors.length) {
    const e = new Error('Дараах талбаруудыг зөв бөглөнө үү: ' + errors.join(', '));
    e.status = 400;
    throw e;
  }
  return it;
}

export const isActive = x => !x.status || norm(x.status) === 'идэвхтэй';

export function publicView(x) {
  const o = { ...x };
  for (const k of PRIVATE_KEYS) delete o[k];
  return o;
}

export function norm(s) {
  return String(s || '').toLowerCase().replace(/[-–—_]/g, ' ').replace(/\s+/g, ' ').trim();
}

export function money(n) {
  n = Number(n);
  if (!n) return '';
  if (n >= 1e9) return Math.round(n / 1e7) / 100 + ' тэрбум₮';
  if (n >= 1e6) return Math.round(n / 1e5) / 10 + ' сая₮';
  return n.toLocaleString('en-US') + '₮';
}
export const fullMoney = n => (n ? Math.round(Number(n)).toLocaleString('en-US') + '₮' : '—');

export const listingUrl = x => `${config.publicBaseUrl}/l/${encodeURIComponent(x.no)}`;

/** Messenger / чатад илгээх бэлэн текст */
export function detailText(x) {
  const L = [`🏠 ${x.title}`, '', `📌 ${x.deal} · ${x.type}`, `💰 Үнэ: ${fullMoney(x.price)}${x.deal === 'Түрээслэх' ? ' / сар' : ''}`];
  if (x.area) L.push(`📐 Талбай: ${x.area} м²${x.ppm ? `  (1м² = ${fullMoney(x.ppm)})` : ''}`);
  if (x.rooms) L.push(`🚪 Өрөө: ${x.rooms}`);
  if (x.floor) L.push(`🏢 Давхар: ${x.floor}`);
  if (x.year) L.push(`📅 Ашиглалтад орсон: ${x.year}`);
  const loc = [x.district, x.khoroo].filter(Boolean).join(', ');
  if (loc) L.push(`📍 Байршил: ${loc}`);
  if (x.project) L.push(`🏘 Хотхон/Төсөл: ${x.project}`);
  if (x.listingId) L.push(`🆔 Зарын ID: ${x.listingId}`);
  L.push(`🔗 ${listingUrl(x)}`);
  if (config.agentPhone) L.push('', `📞 Холбогдох: ${config.agentPhone}${config.agentName ? ` (${config.agentName})` : ''}`);
  return L.join('\n');
}
