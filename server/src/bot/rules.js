/**
 * Дүрэмд суурилсан хайлт (AI-гүй горим, мөн AI-ийн search_listings хэрэгсэл үүнийг ашиглана).
 * Bot.gs-ийн логикийг шилжүүлсэн.
 */
import { norm, money } from '../listings.js';

export const DISTRICT_ALIASES = {
  'худ': 'Хан-Уул', 'бзд': 'Баянзүрх', 'сбд': 'Сүхбаатар', 'схд': 'Сонгинохайрхан',
  'бгд': 'Баянгол', 'чд': 'Чингэлтэй', 'нд': 'Налайх', 'бнд': 'Багануур', 'бхд': 'Багахангай'
};

export const TYPE_KEYWORDS = [
  { re: /орон\s*сууц|байр|апартмент|апартамент|квартир/, type: 'Орон сууц' },
  { re: /газар|зуслан/, type: 'Газар' },
  { re: /зогсоол|гараж|паркинг/, type: 'Зогсоол' },
  { re: /үйлчилгээ|оффис|офис|дэлгүүр|лангуу|худалдааны талбай/, type: 'Үйлчилгээний талбай' },
  { re: /хашаа|байшин|house/, type: 'Хашаа байшин' },
  { re: /бизнес/, type: 'Бизнес' }
];

export function findById(listings, text) {
  const t = String(text || '').trim().toLowerCase();
  const m = t.match(/\d{6,}-\d+/);
  if (m) {
    const a = listings.find(x => x.listingId.toLowerCase() === m[0]);
    if (a) return a;
  }
  const tn = t.replace(/\s/g, '');
  const b = listings.find(x =>
    (x.ref && x.ref.length >= 4 && tn.includes(x.ref.toLowerCase().replace(/\s/g, ''))) ||
    (x.listingId && tn === x.listingId.toLowerCase()));
  if (b) return b;
  const n = t.match(/(?:№|#|no\.?\s*|дугаар\s*)(\d{1,4})\b/);
  if (n) return listings.find(x => String(x.no) === n[1]) || null;
  return null;
}

export function parseCriteria(text, listings) {
  const t = norm(text);
  const c = {};
  if (/түрээс/.test(t)) c.deal = 'Түрээслэх';
  else if (/худалд|зарна|зарах|авна|авах|авмаар/.test(t)) c.deal = 'Худалдах';

  for (const k of TYPE_KEYWORDS) if (k.re.test(t)) { c.type = k.type; break; }

  const districts = {};
  listings.forEach(x => { if (x.district) districts[norm(x.district)] = x.district; });
  for (const d of Object.keys(districts)) if (t.includes(d)) c.district = districts[d];
  if (!c.district) {
    for (const a of Object.keys(DISTRICT_ALIASES)) {
      if (new RegExp('(^|\\s)' + a + '($|\\s|\\d)').test(t)) c.district = DISTRICT_ALIASES[a];
    }
  }

  const projects = {};
  listings.forEach(x => {
    const pn = norm(x.project);
    const generic = pn.length < 3 || /^(газар|обьект|объект|байр|орон сууц|талбай)$/.test(pn) ||
      TYPE_KEYWORDS.some(k => k.re.test(pn) && pn.split(' ').length === 1);
    if (!generic) projects[pn] = x.project;
  });
  for (const p of Object.keys(projects)) if (t.includes(p)) c.project = projects[p];

  const r = t.match(/(\d)\s*өрөө/);
  if (r) { c.rooms = r[1]; if (!c.type) c.type = 'Орон сууц'; }

  const pm = t.match(/(\d+(?:[.,]\d+)?)\s*(сая|тэрбум|тэр\b|мянга|k\b)/);
  if (pm) {
    const mult = { 'сая': 1e6, 'тэрбум': 1e9, 'тэр': 1e9, 'мянга': 1e3, 'k': 1e3 }[pm[2]];
    const val = parseFloat(pm[1].replace(',', '.')) * mult;
    const at = t.indexOf(pm[0]) + pm[0].length;
    const after = t.slice(at, at + 12);
    if (/дээш|илүү|аас|ээс/.test(after) && !/хүртэл|доош/.test(after)) c.minPrice = val;
    else if (/орчим|ойролцоо/.test(after)) { c.minPrice = val * 0.8; c.maxPrice = val * 1.2; }
    else c.maxPrice = val;
  }

  const am = t.match(/(\d+(?:[.,]\d+)?)\s*(м2|м²|мкв|кв|m2|метр)/);
  if (am) { const av = parseFloat(am[1].replace(',', '.')); c.minArea = av * 0.75; c.maxArea = av * 1.25; }

  return { crit: c, any: Object.keys(c).length > 0 };
}

export function applyCriteria(listings, c) {
  const words = c.query ? norm(c.query).split(' ').filter(w => w.length > 1) : [];
  return listings.filter(x => {
    if (c.deal && x.deal !== c.deal) return false;
    if (c.type && !norm(x.type).includes(norm(c.type))) return false;
    if (c.district && norm(x.district) !== norm(c.district)) return false;
    if (c.project && !norm(x.project).includes(norm(c.project))) return false;
    if (c.rooms && String(x.rooms) !== String(c.rooms)) return false;
    if (c.maxPrice && !(x.price <= c.maxPrice)) return false;
    if (c.minPrice && !(x.price >= c.minPrice)) return false;
    if (c.minArea && !(x.area >= c.minArea)) return false;
    if (c.maxArea && !(x.area <= c.maxArea)) return false;
    if (words.length) {
      const hay = norm([x.title, x.project, x.district, x.khoroo, x.type].join(' '));
      if (!words.some(w => hay.includes(w))) return false;
    }
    return true;
  });
}

export function describeCrit(c) {
  const p = [];
  if (c.deal) p.push(c.deal);
  if (c.type) p.push(c.type);
  if (c.rooms) p.push(c.rooms + ' өрөө');
  if (c.district) p.push(c.district);
  if (c.project) p.push(c.project);
  if (c.minPrice && c.maxPrice) p.push(money(c.minPrice) + '–' + money(c.maxPrice));
  else if (c.maxPrice) p.push(money(c.maxPrice) + ' хүртэл');
  else if (c.minPrice) p.push(money(c.minPrice) + '-с дээш');
  if (c.minArea) p.push('~' + Math.round((c.minArea + c.maxArea) / 2) + 'м²');
  return p.join(', ');
}

export function refineQuickReplies(c) {
  const q = [];
  if (!c.rooms && (!c.type || c.type === 'Орон сууц')) q.push('1 өрөө', '2 өрөө', '3 өрөө');
  if (!c.maxPrice) q.push('200 сая хүртэл', '500 сая хүртэл');
  if (!c.district) q.push('Хан-Уул', 'Баянзүрх');
  const out = q.slice(0, 8).map(t => ({ content_type: 'text', title: t, payload: 'Q:' + t }));
  out.push({ content_type: 'text', title: '🔄 Шинэ хайлт', payload: 'NEW_SEARCH' });
  return out;
}
