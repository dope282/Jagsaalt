/**
 * Facebook Messenger Send API + webhook гарын үсэг шалгах.
 */
import crypto from 'node:crypto';
import { config } from '../config.js';
import { money, listingUrl } from '../listings.js';

const GRAPH = 'https://graph.facebook.com/v21.0/me/messages';

export function verifySignature(rawBody, header) {
  if (!config.fbAppSecret) return true; // App Secret тохируулаагүй бол шалгахгүй (README-д анхааруулсан)
  if (!header || !rawBody) return false;
  const expected = 'sha256=' + crypto.createHmac('sha256', config.fbAppSecret).update(rawBody).digest('hex');
  const a = Buffer.from(header), b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const truncate = (s, n) => { s = String(s || ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; };

async function callSend(payload) {
  if (!config.fbPageToken) {
    console.warn('[messenger] FB_PAGE_TOKEN тохируулаагүй:', JSON.stringify(payload).slice(0, 300));
    return;
  }
  const res = await fetch(`${GRAPH}?access_token=${encodeURIComponent(config.fbPageToken)}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload)
  });
  if (!res.ok) console.error(`[messenger] Send API ${res.status}: ${await res.text()}`);
}

export const typing = psid => callSend({ recipient: { id: psid }, sender_action: 'typing_on' });

export function sendText(psid, text, quickReplies) {
  const parts = [];
  let t = String(text || '').trim();
  // Messenger-ийн 2000 тэмдэгтийн хязгаараас урт бол хэд хэдэн мессеж болгоно
  while (t.length > 1900) {
    let cut = t.lastIndexOf('\n', 1900);
    if (cut < 1000) cut = 1900;
    parts.push(t.slice(0, cut)); t = t.slice(cut).trim();
  }
  parts.push(t);
  return parts.reduce((p, part, i) => p.then(() => {
    const msg = { text: part };
    if (i === parts.length - 1 && quickReplies?.length) msg.quick_replies = quickReplies.slice(0, 13);
    return callSend({ recipient: { id: psid }, messaging_type: 'RESPONSE', message: msg });
  }), Promise.resolve());
}

function card(x) {
  const subtitle = [money(x.price) + (x.deal === 'Түрээслэх' ? '/сар' : ''), x.area ? x.area + 'м²' : '', x.rooms ? x.rooms + ' өрөө' : '', x.district]
    .filter(Boolean).join(' · ');
  const url = listingUrl(x);
  const el = {
    title: truncate(x.title || x.type, 80),
    subtitle: truncate(subtitle, 80),
    default_action: { type: 'web_url', url },
    buttons: [
      { type: 'postback', title: 'Дэлгэрэнгүй', payload: 'DETAIL:' + x.no },
      { type: 'web_url', title: 'Зураг, байршил', url },
      { type: 'postback', title: '📞 Холбогдох', payload: 'CONTACT' }
    ]
  };
  if (x.image) el.image_url = x.image;
  return el;
}

export function sendCarousel(psid, items, quickReplies) {
  if (!items.length) return Promise.resolve();
  const message = { attachment: { type: 'template', payload: { template_type: 'generic', elements: items.slice(0, 10).map(card) } } };
  if (quickReplies?.length) message.quick_replies = quickReplies.slice(0, 13);
  return callSend({ recipient: { id: psid }, messaging_type: 'RESPONSE', message });
}

export function mainQuickReplies(withReset) {
  const q = ['Худалдах байр', 'Түрээсийн талбай', 'Газар', 'Хан-Уул', 'Баянзүрх', '📞 Холбогдох'];
  const out = q.map(t => ({ content_type: 'text', title: t, payload: t.includes('Холбогдох') ? 'CONTACT' : 'Q:' + t }));
  if (withReset) out.unshift({ content_type: 'text', title: '🔄 Шинэ хайлт', payload: 'NEW_SEARCH' });
  return out;
}

export const detailQuickReplies = () => [
  { content_type: 'text', title: '📞 Холбогдох', payload: 'CONTACT' },
  { content_type: 'text', title: '🔄 Шинэ хайлт', payload: 'NEW_SEARCH' }
];

/** Хэрэглэгчийн нэрийг Graph API-аас авна (лавлагааны бүртгэлд) */
const nameCache = new Map();
export async function userName(psid) {
  if (!config.fbPageToken) return '';
  if (nameCache.has(psid)) return nameCache.get(psid);
  try {
    const r = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(psid)}?fields=first_name,last_name&access_token=${encodeURIComponent(config.fbPageToken)}`);
    const j = r.ok ? await r.json() : {};
    const n = [j.last_name, j.first_name].filter(Boolean).join(' ');
    nameCache.set(psid, n);
    if (nameCache.size > 5000) nameCache.delete(nameCache.keys().next().value);
    return n;
  } catch { return ''; }
}
