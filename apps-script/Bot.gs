/**
 * Facebook Messenger chatbot
 * --------------------------
 * Хэрэглэгч бичихэд:
 *  - Зарын ID / лавлах дугаар / №  → тухайн зарын дэлгэрэнгүй
 *  - "2 өрөө Хан-Уул 200 сая" гэх мэт → шүүж карусел хэлбэрээр илгээнэ
 *  - Хотхон/төслийн нэр (ж: "Нисэх лессо") → тухайн төслийн зарууд
 *  - m.me/<page>?ref=<Зарын ID> линкээр орж ирвэл → шууд тухайн зарын дэлгэрэнгүй
 * Бүх лавлагааг "Лавлагаа" sheet-д бүртгэнэ.
 * Зөвхөн "Идэвхтэй" төлөвтэй заруудыг харуулна.
 */

var GRAPH = 'https://graph.facebook.com/v21.0/me/messages';
var MAX_CARDS = 10;

var DISTRICT_ALIASES = {
  'худ': 'Хан-Уул', 'бзд': 'Баянзүрх', 'сбд': 'Сүхбаатар', 'схд': 'Сонгинохайрхан',
  'бгд': 'Баянгол', 'чд': 'Чингэлтэй', 'нд': 'Налайх', 'бнд': 'Багануур', 'бхд': 'Багахангай'
};

var TYPE_KEYWORDS = [
  { re: /орон\s*сууц|байр|апартмент|апартамент|квартир/, type: 'Орон сууц' },
  { re: /газар|зуслан/, type: 'Газар' },
  { re: /зогсоол|гараж|паркинг/, type: 'Зогсоол' },
  { re: /үйлчилгээ|оффис|офис|дэлгүүр|лангуу|худалдааны талбай/, type: 'Үйлчилгээний талбай' },
  { re: /хашаа|байшин|house/, type: 'Хашаа байшин' },
  { re: /бизнес/, type: 'Бизнес' }
];

function handleWebhook_(body) {
  (body.entry || []).forEach(function (entry) {
    (entry.messaging || []).forEach(function (ev) {
      try { handleEvent_(ev); } catch (err) { console.error('event error: ' + err + '\n' + err.stack); }
    });
  });
}

function handleEvent_(ev) {
  var psid = ev.sender && ev.sender.id;
  if (!psid) return;
  if (ev.message && ev.message.is_echo) return;

  // Давхардсан хүргэлтээс сэргийлэх
  var mid = (ev.message && ev.message.mid) || (ev.postback && ev.postback.mid) || '';
  var dedupeKey = 'mid_' + (mid || (psid + '_' + ev.timestamp));
  var cache = CacheService.getScriptCache();
  if (cache.get(dedupeKey)) return;
  cache.put(dedupeKey, '1', 21600);

  var listings = readListings_().filter(isActive_);

  // m.me?ref=... линк эсвэл зарын referral
  var ref = (ev.referral && ev.referral.ref) || (ev.postback && ev.postback.referral && ev.postback.referral.ref);
  if (ref) {
    var hit = findById_(listings, ref);
    if (hit) { sendDetail_(psid, hit); logInquiry_(psid, '[ref] ' + ref, [hit.no]); return; }
  }

  if (ev.postback) {
    handlePayload_(psid, ev.postback.payload, listings, ev.postback.title);
    return;
  }
  if (ev.message && ev.message.quick_reply && ev.message.quick_reply.payload) {
    var p = ev.message.quick_reply.payload;
    if (p === 'NEW_SEARCH' || p === 'CONTACT' || p.indexOf('DETAIL:') === 0) {
      handlePayload_(psid, p, listings, ev.message.text);
      return;
    }
  }
  if (ev.message && ev.message.text) {
    handleText_(psid, ev.message.text, listings);
    return;
  }
  if (ev.message && ev.message.attachments) {
    sendText_(psid, 'Баярлалаа! Та сонирхож буй үл хөдлөхөө бичгээр бичээрэй. Жишээ нь: "2 өрөө байр Хан-Уул 200 сая"', mainQuickReplies_());
  }
}

function handlePayload_(psid, payload, listings, title) {
  payload = String(payload || '');
  if (payload.indexOf('DETAIL:') === 0) {
    var no = payload.slice(7);
    var it = listings.filter(function (x) { return String(x.no) === no; })[0];
    if (it) { sendDetail_(psid, it); logInquiry_(psid, '[дэлгэрэнгүй] №' + no, [no]); }
    else sendText_(psid, 'Уучлаарай, энэ зар идэвхгүй болсон байна.', mainQuickReplies_());
    return;
  }
  if (payload === 'CONTACT') { sendContact_(psid); logInquiry_(psid, '[холбогдох]', []); return; }
  if (payload === 'NEW_SEARCH' || payload === 'GET_STARTED') {
    clearCtx_(psid);
    sendWelcome_(psid);
    return;
  }
  handleText_(psid, title || payload, listings);
}

function handleText_(psid, text, listings) {
  var t = norm_(text);

  // 1) ID / лавлах дугаар / №
  var byId = findById_(listings, text);
  if (byId) {
    sendDetail_(psid, byId);
    logInquiry_(psid, text, [byId.no]);
    return;
  }

  // 2) Мэндчилгээ / шинэ хайлт
  if (/^(сайн|сн|hi|hello|hey|мэнд|байна уу|start|эхлэх|шинэ хайлт|дахин)/.test(t) && t.length < 25) {
    clearCtx_(psid);
    sendWelcome_(psid);
    logInquiry_(psid, text, []);
    return;
  }
  if (/холбогдох|утас|дугаар\s*(аа|өө)?$|залга/.test(t)) {
    sendContact_(psid);
    logInquiry_(psid, text, []);
    return;
  }

  // 3) Шүүлтүүр задлах (өмнөх ярианы нөхцөлтэй нэгтгэнэ)
  var parsed = parseCriteria_(t, listings);
  if (!parsed.any) {
    sendText_(psid,
      'Уучлаарай, ойлгосонгүй 🙏\nТа доорх сонголтоос сонгох эсвэл ингэж бичээрэй:\n' +
      '• "2 өрөө байр Хан-Уул"\n• "Газар 30 сая хүртэл"\n• "Түрээсийн талбай Баянзүрх"\n• Зарын ID (ж: 119009540-255)',
      mainQuickReplies_());
    logInquiry_(psid, text, []);
    return;
  }
  var crit = mergeCtx_(psid, parsed.crit);
  var results = applyCriteria_(listings, crit);

  if (results.length === 0) {
    sendText_(psid, '🔍 ' + describeCrit_(crit) + ' — тохирох зар олдсонгүй.\nӨөр нөхцөлөөр хайж үзэх үү?', mainQuickReplies_(true));
  } else if (results.length === 1) {
    sendDetail_(psid, results[0]);
  } else {
    results.sort(function (a, b) { return (a.price || 0) - (b.price || 0); });
    sendText_(psid, '🔍 ' + describeCrit_(crit) + ' — ' + results.length + ' зар олдлоо' +
      (results.length > MAX_CARDS ? ' (эхний ' + MAX_CARDS + '-г харуулж байна, нөхцөлөө нарийсгаж болно)' : '') + ':');
    sendCarousel_(psid, results.slice(0, MAX_CARDS));
    sendText_(psid, 'Аль нэгийг сонирхвол "Дэлгэрэнгүй" дарна уу.', refineQuickReplies_(crit));
  }
  logInquiry_(psid, text, results.slice(0, MAX_CARDS).map(function (x) { return x.no; }));
}

/* ---------------- parsing ---------------- */

function norm_(s) {
  return String(s || '').toLowerCase().replace(/[-–—_]/g, ' ').replace(/\s+/g, ' ').trim();
}

function isActive_(x) {
  return !x.status || norm_(x.status) === 'идэвхтэй';
}

function findById_(listings, text) {
  var raw = String(text || '').trim();
  var t = raw.toLowerCase();
  var m = t.match(/\d{6,}-\d+/);
  if (m) {
    var a = listings.filter(function (x) { return x.listingId.toLowerCase() === m[0]; })[0];
    if (a) return a;
  }
  var tn = t.replace(/\s/g, '');
  var b = listings.filter(function (x) {
    return (x.ref && tn.indexOf(x.ref.toLowerCase().replace(/\s/g, '')) > -1 && x.ref.length >= 4) ||
           (x.listingId && tn === x.listingId.toLowerCase());
  })[0];
  if (b) return b;
  var n = t.match(/(?:№|#|no\.?\s*|дугаар\s*)(\d{1,4})\b/);
  if (n) return listings.filter(function (x) { return String(x.no) === n[1]; })[0] || null;
  return null;
}

function parseCriteria_(t, listings) {
  var c = {};
  if (/түрээс/.test(t)) c.deal = 'Түрээслэх';
  else if (/худалд|зарна|зарах|авна|авах|авмаар/.test(t)) c.deal = 'Худалдах';

  for (var i = 0; i < TYPE_KEYWORDS.length; i++) {
    if (TYPE_KEYWORDS[i].re.test(t)) { c.type = TYPE_KEYWORDS[i].type; break; }
  }

  // дүүрэг/сум
  var districts = {};
  listings.forEach(function (x) { if (x.district) districts[norm_(x.district)] = x.district; });
  Object.keys(districts).forEach(function (d) { if (t.indexOf(d) > -1) c.district = districts[d]; });
  if (!c.district) {
    Object.keys(DISTRICT_ALIASES).forEach(function (a) {
      if (new RegExp('(^|\\s)' + a + '($|\\s|\\d)').test(t)) c.district = DISTRICT_ALIASES[a];
    });
  }

  // хотхон/төсөл
  var projects = {};
  listings.forEach(function (x) {
    var pn = norm_(x.project);
    // "Газар", "Обьект" гэх мэт ерөнхий үгийг төслийн нэр гэж үзэхгүй
    var generic = pn.length < 3 || /^(газар|обьект|объект|байр|орон сууц|талбай)$/.test(pn) ||
      TYPE_KEYWORDS.some(function (k) { return k.re.test(pn) && pn.split(' ').length === 1; });
    if (!generic) projects[pn] = x.project;
  });
  Object.keys(projects).forEach(function (p) { if (t.indexOf(p) > -1) c.project = projects[p]; });

  var r = t.match(/(\d)\s*өрөө/);
  if (r) { c.rooms = r[1]; if (!c.type) c.type = 'Орон сууц'; }

  // үнэ: "200 сая", "1.5 тэрбум", "200сая хүртэл", "100 саяас дээш"
  var pm = t.match(/(\d+(?:[.,]\d+)?)\s*(сая|тэрбум|тэр\b|мянга|k\b)/);
  if (pm) {
    var mult = { 'сая': 1e6, 'тэрбум': 1e9, 'тэр': 1e9, 'мянга': 1e3, 'k': 1e3 }[pm[2]];
    var val = parseFloat(pm[1].replace(',', '.')) * mult;
    var after = t.slice(t.indexOf(pm[0]) + pm[0].length, t.indexOf(pm[0]) + pm[0].length + 12);
    if (/дээш|илүү|аас|ээс/.test(after) && !/хүртэл|доош/.test(after)) c.minPrice = val;
    else if (/орчим|ойролцоо/.test(after)) { c.minPrice = val * 0.8; c.maxPrice = val * 1.2; }
    else c.maxPrice = val;
  }

  var am = t.match(/(\d+(?:[.,]\d+)?)\s*(м2|м²|мкв|кв|m2|метр)/);
  if (am) { var av = parseFloat(am[1].replace(',', '.')); c.minArea = av * 0.75; c.maxArea = av * 1.25; }

  return { crit: c, any: Object.keys(c).length > 0 };
}

function applyCriteria_(listings, c) {
  return listings.filter(function (x) {
    if (c.deal && x.deal !== c.deal) return false;
    if (c.type && x.type.indexOf(c.type) === -1) return false;
    if (c.district && x.district !== c.district) return false;
    if (c.project && x.project !== c.project) return false;
    if (c.rooms && String(x.rooms) !== String(c.rooms)) return false;
    if (c.maxPrice && !(x.price <= c.maxPrice)) return false;
    if (c.minPrice && !(x.price >= c.minPrice)) return false;
    if (c.minArea && !(x.area >= c.minArea)) return false;
    if (c.maxArea && !(x.area <= c.maxArea)) return false;
    return true;
  });
}

function describeCrit_(c) {
  var p = [];
  if (c.deal) p.push(c.deal);
  if (c.type) p.push(c.type);
  if (c.rooms) p.push(c.rooms + ' өрөө');
  if (c.district) p.push(c.district);
  if (c.project) p.push(c.project);
  if (c.minPrice && c.maxPrice) p.push(money_(c.minPrice) + '–' + money_(c.maxPrice));
  else if (c.maxPrice) p.push(money_(c.maxPrice) + ' хүртэл');
  else if (c.minPrice) p.push(money_(c.minPrice) + '-с дээш');
  if (c.minArea) p.push('~' + Math.round((c.minArea + c.maxArea) / 2) + 'м²');
  return p.join(', ');
}

/* ---------------- conversation context ---------------- */

function mergeCtx_(psid, crit) {
  var cache = CacheService.getScriptCache();
  var key = 'ctx_' + psid;
  var prev = {};
  try { prev = JSON.parse(cache.get(key) || '{}'); } catch (e) {}
  // ID-тай адил тодорхой төсөл асуувал өмнөх нөхцөлийг хаяна
  var merged = crit.project ? crit : Object.assign({}, prev, crit);
  if (crit.type && prev.type && crit.type !== prev.type) delete merged.rooms;
  cache.put(key, JSON.stringify(merged), 1800);
  return merged;
}

function clearCtx_(psid) { CacheService.getScriptCache().remove('ctx_' + psid); }

/* ---------------- formatting ---------------- */

function money_(n) {
  n = Number(n);
  if (!n) return '';
  if (n >= 1e9) return (Math.round(n / 1e7) / 100) + ' тэрбум₮';
  if (n >= 1e6) return (Math.round(n / 1e5) / 10) + ' сая₮';
  return n.toLocaleString('en-US') + '₮';
}

function fullMoney_(n) { return n ? Number(n).toLocaleString('en-US') + '₮' : '—'; }

function detailText_(x) {
  var L = [];
  L.push('🏠 ' + x.title);
  L.push('');
  L.push('📌 ' + x.deal + ' · ' + x.type);
  L.push('💰 Үнэ: ' + fullMoney_(x.price) + (x.deal === 'Түрээслэх' ? ' / сар' : ''));
  if (x.area) L.push('📐 Талбай: ' + x.area + ' м²' + (x.ppm ? '  (1м² = ' + fullMoney_(Math.round(x.ppm)) + ')' : ''));
  if (x.rooms) L.push('🚪 Өрөө: ' + x.rooms);
  if (x.floor) L.push('🏢 Давхар: ' + x.floor);
  if (x.year) L.push('📅 Ашиглалтад орсон: ' + x.year);
  var loc = [x.district, x.khoroo].filter(String).join(', ');
  if (loc) L.push('📍 Байршил: ' + loc);
  if (x.project) L.push('🏘 Хотхон/Төсөл: ' + x.project);
  if (x.listingId) L.push('🆔 Зарын ID: ' + x.listingId);
  if (x.link) L.push('🔗 ' + x.link);
  var phone = prop_('AGENT_PHONE');
  if (phone) L.push('', '📞 Холбогдох: ' + phone + (prop_('AGENT_NAME') ? ' (' + prop_('AGENT_NAME') + ')' : ''));
  return L.join('\n');
}

function card_(x) {
  var subtitle = [money_(x.price) + (x.deal === 'Түрээслэх' ? '/сар' : ''),
                  x.area ? x.area + 'м²' : '', x.rooms ? x.rooms + ' өрөө' : '',
                  x.district].filter(String).join(' · ');
  var el = {
    title: truncate_(x.title || x.type, 80),
    subtitle: truncate_(subtitle, 80),
    buttons: [{ type: 'postback', title: 'Дэлгэрэнгүй', payload: 'DETAIL:' + x.no }]
  };
  if (x.image) el.image_url = x.image;
  if (x.link) {
    el.default_action = { type: 'web_url', url: x.link };
    el.buttons.push({ type: 'web_url', title: 'Зар үзэх', url: x.link });
  }
  el.buttons.push({ type: 'postback', title: '📞 Холбогдох', payload: 'CONTACT' });
  return el;
}

function truncate_(s, n) { s = String(s || ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; }

function mainQuickReplies_(withReset) {
  var q = ['Худалдах байр', 'Түрээсийн талбай', 'Газар', 'Хан-Уул', 'Баянзүрх', '📞 Холбогдох'];
  var out = q.map(function (t) {
    return { content_type: 'text', title: t, payload: t.indexOf('Холбогдох') > -1 ? 'CONTACT' : 'Q:' + t };
  });
  if (withReset) out.unshift({ content_type: 'text', title: '🔄 Шинэ хайлт', payload: 'NEW_SEARCH' });
  return out;
}

function refineQuickReplies_(c) {
  var q = [];
  if (!c.rooms && (!c.type || c.type === 'Орон сууц')) q.push('1 өрөө', '2 өрөө', '3 өрөө');
  if (!c.maxPrice) q.push('200 сая хүртэл', '500 сая хүртэл');
  if (!c.district) q.push('Хан-Уул', 'Баянзүрх');
  var out = q.slice(0, 8).map(function (t) { return { content_type: 'text', title: t, payload: 'Q:' + t }; });
  out.push({ content_type: 'text', title: '🔄 Шинэ хайлт', payload: 'NEW_SEARCH' });
  return out;
}

/* ---------------- send ---------------- */

function sendWelcome_(psid) {
  var name = prop_('AGENT_NAME');
  sendText_(psid,
    'Сайн байна уу! 👋 ' + (name ? name + '-ийн ' : '') + 'үл хөдлөхийн туслах байна.\n\n' +
    'Та сонирхож буй үл хөдлөхөө бичээрэй, жишээ нь:\n• "2 өрөө байр Хан-Уул 200 сая хүртэл"\n• "Түрээсийн талбай Баянзүрх"\n• Зарын ID (ж: 119009540-255)',
    mainQuickReplies_());
}

function sendContact_(psid) {
  var phone = prop_('AGENT_PHONE');
  var name = prop_('AGENT_NAME');
  sendText_(psid, phone
    ? '📞 ' + (name ? name + ': ' : '') + phone + '\nЗалгах эсвэл энд мессеж үлдээвэл агент тантай удахгүй холбогдоно.'
    : 'Агент тантай удахгүй холбогдоно. Утасны дугаараа үлдээгээрэй 🙏',
    mainQuickReplies_(true));
}

function sendDetail_(psid, x) {
  sendCarousel_(psid, [x]);
  sendText_(psid, detailText_(x), [
    { content_type: 'text', title: '📞 Холбогдох', payload: 'CONTACT' },
    { content_type: 'text', title: '🔄 Шинэ хайлт', payload: 'NEW_SEARCH' }
  ]);
}

function sendText_(psid, text, quickReplies) {
  // Messenger текстийн хязгаар 2000 тэмдэгт
  var msg = { text: truncate_(text, 2000) };
  if (quickReplies && quickReplies.length) msg.quick_replies = quickReplies.slice(0, 13);
  return callSend_({ recipient: { id: psid }, messaging_type: 'RESPONSE', message: msg });
}

function sendCarousel_(psid, items) {
  return callSend_({
    recipient: { id: psid },
    messaging_type: 'RESPONSE',
    message: { attachment: { type: 'template', payload: { template_type: 'generic', elements: items.map(card_) } } }
  });
}

function callSend_(payload) {
  var token = prop_('FB_PAGE_TOKEN');
  if (!token) { console.warn('FB_PAGE_TOKEN тохируулаагүй: ' + JSON.stringify(payload).slice(0, 300)); return; }
  var res = UrlFetchApp.fetch(GRAPH + '?access_token=' + encodeURIComponent(token), {
    method: 'post', contentType: 'application/json', payload: JSON.stringify(payload), muteHttpExceptions: true
  });
  if (res.getResponseCode() !== 200) console.error('Send API ' + res.getResponseCode() + ': ' + res.getContentText());
  return res;
}

function logInquiry_(psid, message, nos) {
  try {
    logSheet_().appendRow([new Date(), "'" + psid, '', message, (nos || []).join(', ')]);
  } catch (e) { console.error('log error ' + e); }
}

/* ---------------- Тест (редактороос ажиллуулна) ---------------- */

function testBot() {
  var listings = readListings_().filter(isActive_);
  ['2 өрөө байр Хан-Уул 200 сая хүртэл', 'Түрээсийн талбай Баянзүрх', 'газар 30 сая хүртэл',
   'нисэх лессо', '119009540-255', 'СХД газар', '50м2 оффис'].forEach(function (q) {
    var p = parseCriteria_(norm_(q), listings);
    var byId = findById_(listings, q);
    var r = byId ? [byId] : applyCriteria_(listings, p.crit);
    console.log(q + '  →  ' + JSON.stringify(p.crit) + '  →  ' + r.length + ' илэрц: ' +
      r.slice(0, 5).map(function (x) { return '№' + x.no; }).join(', '));
  });
}
