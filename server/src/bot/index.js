/**
 * Messenger webhook-ийн үйл явдлыг боловсруулна.
 *  - Товч (postback/quick reply), m.me?ref= линк, Зарын ID → дүрмээр шууд хариулна
 *  - Чөлөөт текст → Claude AI (ANTHROPIC_API_KEY байвал), эс бөгөөс дүрэмд суурилсан хайлт
 */
import { config, aiEnabled } from '../config.js';
import { store } from '../store.js';
import { isActive, detailText, norm } from '../listings.js';
import { findById, parseCriteria, applyCriteria, describeCrit, refineQuickReplies } from './rules.js';
import { sendText, sendCarousel, typing, mainQuickReplies, detailQuickReplies, userName } from './messenger.js';
import { aiReply, resetConvo, noteForAi } from './ai.js';

const MAX_CARDS = 10;

/* ---------- давхардал ба дараалал ---------- */
const seen = new Map();
function isDuplicate(key) {
  const now = Date.now();
  if (seen.has(key)) return true;
  seen.set(key, now);
  if (seen.size > 10000) for (const [k, t] of seen) { if (now - t > 6 * 3600e3) seen.delete(k); else break; }
  return false;
}
// Нэг хэрэглэгчийн мессежүүдийг дарааллаар боловсруулна
const queues = new Map();
function enqueue(psid, fn) {
  const prev = queues.get(psid) || Promise.resolve();
  const next = prev.then(fn).catch(e => console.error('[bot]', e)).finally(() => { if (queues.get(psid) === next) queues.delete(psid); });
  queues.set(psid, next);
}

/* ---------- дүрмийн горимын нөхцөл (30 мин) ---------- */
const ctxStore = new Map();
function mergeCtx(psid, crit) {
  const prevEntry = ctxStore.get(psid);
  const prev = prevEntry && Date.now() - prevEntry.t < 1800e3 ? prevEntry.c : {};
  const merged = crit.project ? crit : { ...prev, ...crit };
  if (crit.type && prev.type && crit.type !== prev.type) delete merged.rooms;
  ctxStore.set(psid, { c: merged, t: Date.now() });
  return merged;
}
const clearCtx = psid => { ctxStore.delete(psid); resetConvo(psid); };

export function handleWebhook(body) {
  for (const entry of body.entry || []) {
    for (const ev of entry.messaging || []) {
      const psid = ev.sender?.id;
      if (!psid || ev.message?.is_echo || ev.read || ev.delivery) continue;
      const mid = ev.message?.mid || ev.postback?.mid || `${psid}_${ev.timestamp}`;
      if (isDuplicate(mid)) continue;
      enqueue(psid, () => handleEvent(psid, ev));
    }
  }
}

async function handleEvent(psid, ev) {
  const listings = (await store.list()).filter(isActive);
  const name = await userName(psid);
  const log = (message, nos = []) => store.logInquiry({ psid, name, message, nos });

  // m.me/<page>?ref=<Зарын ID> линк
  const ref = ev.referral?.ref || ev.postback?.referral?.ref;
  if (ref) {
    const hit = findById(listings, ref) || listings.find(x => String(x.no) === String(ref).replace(/^no/i, ''));
    if (hit) {
      await sendDetail(psid, hit);
      noteForAi(psid, `хэрэглэгч №${hit.no} зарын линкээр орж ирсэн`);
      return log(`[ref] ${ref}`, [hit.no]);
    }
  }

  let payload = ev.postback?.payload || ev.message?.quick_reply?.payload || '';
  if (payload === 'GET_STARTED' || payload === 'NEW_SEARCH') {
    clearCtx(psid);
    return sendWelcome(psid);
  }
  if (payload === 'CONTACT') {
    await sendContact(psid);
    noteForAi(psid, 'хэрэглэгч "Холбогдох" товч дарсан');
    return log('[холбогдох]');
  }
  if (payload.startsWith('DETAIL:')) {
    const no = payload.slice(7);
    const it = listings.find(x => String(x.no) === no);
    if (!it) return sendText(psid, 'Уучлаарай, энэ зар идэвхгүй болсон байна.', mainQuickReplies(true));
    await sendDetail(psid, it);
    noteForAi(psid, `хэрэглэгч №${no} зарын дэлгэрэнгүйг үзсэн`);
    return log(`[дэлгэрэнгүй] №${no}`, [no]);
  }

  const text = ev.message?.text || (payload.startsWith('Q:') ? payload.slice(2) : ev.postback?.title) || '';
  if (!text) {
    if (ev.message?.attachments) {
      return sendText(psid, 'Баярлалаа! Та сонирхож буй үл хөдлөхөө бичгээр бичээрэй. Жишээ нь: "2 өрөө байр Хан-Уул 200 сая"', mainQuickReplies());
    }
    return;
  }

  // Зарын ID / лавлах дугаар шууд бичсэн бол
  const byId = findById(listings, text);
  if (byId) {
    await sendDetail(psid, byId);
    noteForAi(psid, `хэрэглэгч "${text}" гэж бичээд №${byId.no} зарын дэлгэрэнгүйг харсан`);
    return log(text, [byId.no]);
  }

  if (aiEnabled()) {
    try {
      typing(psid).catch(() => {});
      const r = await aiReply(psid, text, name);
      if (r.text) await sendText(psid, r.text, r.cards.length ? undefined : detailQuickReplies());
      if (r.cards.length) await sendCarousel(psid, r.cards, detailQuickReplies());
      return log(text, r.matched);
    } catch (e) {
      console.error('[ai] алдаа, дүрмийн горимд шилжив:', e.status || '', e.message);
    }
  }
  await ruleReply(psid, text, listings);
}

/* ---------- дүрэмд суурилсан хариулт ---------- */

async function ruleReply(psid, text, listings) {
  const name = await userName(psid);
  const log = (nos = []) => store.logInquiry({ psid, name, message: text, nos });
  const t = norm(text);

  if (/^(сайн|сн|hi|hello|hey|мэнд|байна уу|start|эхлэх|шинэ хайлт|дахин)/.test(t) && t.length < 25) {
    clearCtx(psid);
    await sendWelcome(psid);
    return log();
  }
  if (/холбогдох|утас|дугаар\s*(аа|өө)?$|залга/.test(t)) {
    await sendContact(psid);
    return log();
  }

  const parsed = parseCriteria(text, listings);
  if (!parsed.any) {
    await sendText(psid,
      'Уучлаарай, ойлгосонгүй 🙏\nТа доорх сонголтоос сонгох эсвэл ингэж бичээрэй:\n' +
      '• "2 өрөө байр Хан-Уул"\n• "Газар 30 сая хүртэл"\n• "Түрээсийн талбай Баянзүрх"\n• Зарын ID (ж: 119009540-255)',
      mainQuickReplies());
    return log();
  }
  const crit = mergeCtx(psid, parsed.crit);
  const results = applyCriteria(listings, crit).sort((a, b) => (a.price || 0) - (b.price || 0));

  if (!results.length) {
    await sendText(psid, `🔍 ${describeCrit(crit)} — тохирох зар олдсонгүй.\nӨөр нөхцөлөөр хайж үзэх үү?`, mainQuickReplies(true));
  } else if (results.length === 1) {
    await sendDetail(psid, results[0]);
  } else {
    await sendText(psid, `🔍 ${describeCrit(crit)} — ${results.length} зар олдлоо` +
      (results.length > MAX_CARDS ? ` (эхний ${MAX_CARDS}-г харуулж байна, нөхцөлөө нарийсгаж болно)` : '') + ':');
    await sendCarousel(psid, results.slice(0, MAX_CARDS), refineQuickReplies(crit));
  }
  return log(results.slice(0, MAX_CARDS).map(x => x.no));
}

function sendWelcome(psid) {
  const n = config.agentName;
  return sendText(psid,
    `Сайн байна уу! 👋 ${n ? n + '-ийн ' : ''}үл хөдлөхийн туслах байна.\n\n` +
    'Та сонирхож буй үл хөдлөхөө бичээрэй, жишээ нь:\n• "2 өрөө байр Хан-Уул 200 сая хүртэл"\n• "Түрээсийн талбай Баянзүрх"\n• Зарын ID (ж: 119009540-255)',
    mainQuickReplies());
}

function sendContact(psid) {
  const { agentPhone: phone, agentName: name } = config;
  return sendText(psid, phone
    ? `📞 ${name ? name + ': ' : ''}${phone}\nЗалгах эсвэл энд утасны дугаараа үлдээвэл агент тантай удахгүй холбогдоно.`
    : 'Агент тантай удахгүй холбогдоно. Утасны дугаараа үлдээгээрэй 🙏',
    mainQuickReplies(true));
}

async function sendDetail(psid, x) {
  await sendCarousel(psid, [x]);
  await sendText(psid, detailText(x), detailQuickReplies());
}
