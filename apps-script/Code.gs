/**
 * Үл хөдлөх агентын туслах — Google Apps Script backend
 * ------------------------------------------------------
 * Энэ скрипт нь:
 *  1) Вэб сайтыг (index.html) үйлчилнэ
 *  2) "Жагсаалт" sheet-тэй шууд уншиж / нэмж / засаж / устгана
 *  3) Facebook Messenger webhook-ийг хүлээн авч chatbot-оор хариулна (Bot.gs)
 *
 * Тохиргоо (Project Settings → Script Properties):
 *   ADMIN_PIN        — вэб сайтад нэвтрэх PIN код (заавал солих!)
 *   FB_PAGE_TOKEN    — Facebook Page access token
 *   FB_VERIFY_TOKEN  — Webhook баталгаажуулах дурын нууц үг
 *   FB_PAGE_USERNAME — Page-ийн username (m.me линк үүсгэхэд), ж: remax.bayarjavkhlan
 *   AGENT_NAME       — Агентын нэр (chatbot-д харагдана)
 *   AGENT_PHONE      — Холбогдох утас (chatbot-д харагдана)
 */

var SHEET_ID = '1QrWDoKArU3WQC1xnc4ZHBTKY3d9YCpkBWtoLe9_YbWg';
var LIST_SHEET = 'Жагсаалт';
var LOG_SHEET = 'Лавлагаа';
var LISTING_URL_PREFIX = 'https://www.remax.mn/mn-mn/листингүүд/x/x/x/';

// Баганын дараалал (A..R) — sheet-ийн толгойтой яг ижил
var COLS = [
  { key: 'no',       label: '№' },
  { key: 'deal',     label: 'Гүйлгээ' },
  { key: 'type',     label: 'Төрөл' },
  { key: 'status',   label: 'Төлөв' },
  { key: 'price',    label: 'Үнэ (₮)' },
  { key: 'area',     label: 'Талбай (м²)' },
  { key: 'ppm',      label: '1 м² үнэ (₮)' },
  { key: 'rooms',    label: 'Өрөө' },
  { key: 'floor',    label: 'Давхар' },
  { key: 'year',     label: 'Ашиглалтад орсон он' },
  { key: 'district', label: 'Дүүрэг / Сум' },
  { key: 'khoroo',   label: 'Хороо' },
  { key: 'project',  label: 'Хотхон / Төсөл' },
  { key: 'title',    label: 'Гарчиг' },
  { key: 'image',    label: 'Зураг' },
  { key: 'link',     label: 'Зарын линк' },
  { key: 'listingId',label: 'Зарын ID' },
  { key: 'ref',      label: 'Лавлах дугаар' }
];
var NCOL = COLS.length;

/* ======================= Web entry points ======================= */

function doGet(e) {
  var p = (e && e.parameter) || {};

  // Facebook webhook баталгаажуулалт
  if (p['hub.mode'] === 'subscribe') {
    var expected = prop_('FB_VERIFY_TOKEN');
    if (expected && p['hub.verify_token'] === expected) {
      return ContentService.createTextOutput(p['hub.challenge']);
    }
    return ContentService.createTextOutput('Verification failed');
  }

  return HtmlService.createTemplateFromFile('index')
    .evaluate()
    .setTitle('Үл хөдлөхийн туслах')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
}

function doPost(e) {
  // Facebook Messenger webhook (Bot.gs)
  try {
    var body = JSON.parse(e.postData.contents);
    if (body.object === 'page') handleWebhook_(body);
  } catch (err) {
    console.error('doPost error: ' + err + '\n' + (err.stack || ''));
  }
  return ContentService.createTextOutput('EVENT_RECEIVED');
}

/* ======================= API (google.script.run) ======================= */

function apiLogin(pin) {
  checkPin_(pin);
  return {
    ok: true,
    pageUsername: prop_('FB_PAGE_USERNAME') || '',
    agentName: prop_('AGENT_NAME') || '',
    agentPhone: prop_('AGENT_PHONE') || ''
  };
}

function apiList(pin) {
  checkPin_(pin);
  return readListings_();
}

function apiSave(pin, item) {
  checkPin_(pin);
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var sh = listSheet_();
    var all = readListings_();
    var isNew = !item.no;
    var row;
    if (isNew) {
      var maxNo = all.reduce(function (m, x) { return Math.max(m, Number(x.no) || 0); }, 0);
      item.no = maxNo + 1;
      row = sh.getLastRow() + 1;
    } else {
      var found = all.filter(function (x) { return String(x.no) === String(item.no); })[0];
      if (!found) throw new Error('№' + item.no + ' мөр олдсонгүй (өөр хүн устгасан байж магадгүй).');
      row = found._row;
    }
    // Текст байх ёстой баганууд (тэг алдагдах, огноо болох зэргээс сэргийлэх)
    ['floor', 'khoroo', 'listingId', 'ref'].forEach(function (k) {
      sh.getRange(row, colIndex_(k)).setNumberFormat('@');
    });
    sh.getRange(row, 1, 1, NCOL).setValues([toRow_(item, row)]);
    SpreadsheetApp.flush();
    return readListings_().filter(function (x) { return String(x.no) === String(item.no); })[0];
  } finally {
    lock.releaseLock();
  }
}

function apiDelete(pin, no) {
  checkPin_(pin);
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var found = readListings_().filter(function (x) { return String(x.no) === String(no); })[0];
    if (!found) throw new Error('№' + no + ' мөр олдсонгүй.');
    listSheet_().deleteRow(found._row);
    return { ok: true };
  } finally {
    lock.releaseLock();
  }
}

function apiInquiries(pin) {
  checkPin_(pin);
  var sh = logSheet_();
  var last = sh.getLastRow();
  if (last < 2) return [];
  var vals = sh.getRange(2, 1, last - 1, 5).getValues();
  return vals.reverse().slice(0, 300).map(function (r) {
    return {
      time: r[0] instanceof Date ? r[0].toISOString() : String(r[0]),
      psid: String(r[1]),
      name: String(r[2]),
      message: String(r[3]),
      matches: String(r[4])
    };
  });
}

/* ======================= Sheet helpers ======================= */

function listSheet_() {
  var sh = SpreadsheetApp.openById(SHEET_ID).getSheetByName(LIST_SHEET);
  if (!sh) throw new Error('"' + LIST_SHEET + '" sheet олдсонгүй.');
  return sh;
}

function logSheet_() {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sh = ss.getSheetByName(LOG_SHEET);
  if (!sh) {
    sh = ss.insertSheet(LOG_SHEET);
    sh.appendRow(['Огноо', 'Messenger ID', 'Нэр', 'Мессеж', 'Илэрсэн №']);
    sh.setFrozenRows(1);
    sh.getRange('A1:E1').setFontWeight('bold');
  }
  return sh;
}

function colIndex_(key) {
  for (var i = 0; i < NCOL; i++) if (COLS[i].key === key) return i + 1;
  throw new Error('Unknown column ' + key);
}

/** Sheet-ийн бүх мөрийг объект болгон уншина */
function readListings_() {
  var sh = listSheet_();
  var last = sh.getLastRow();
  if (last < 2) return [];
  var rng = sh.getRange(2, 1, last - 1, NCOL);
  var vals = rng.getValues();
  var formulas = rng.getFormulas();
  var out = [];
  for (var i = 0; i < vals.length; i++) {
    var v = vals[i];
    if (v.join('') === '') continue;
    var o = { _row: i + 2 };
    for (var c = 0; c < NCOL; c++) {
      var val = v[c];
      if (val instanceof Date) val = Utilities.formatDate(val, 'Asia/Ulaanbaatar', 'yyyy-MM-dd');
      o[COLS[c].key] = val;
    }
    o.image = extractUrl_(formulas[i][colIndex_('image') - 1]) || (/^https?:/.test(o.image) ? o.image : '');
    o.link = extractUrl_(formulas[i][colIndex_('link') - 1]) ||
             (o.listingId ? LISTING_URL_PREFIX + o.listingId : (/^https?:/.test(o.link) ? o.link : ''));
    // =HYPERLINK("prefix"&Q2, ...) хэлбэрийн томьёонд зөвхөн prefix гарч ирнэ
    if (o.link === LISTING_URL_PREFIX) o.link = o.listingId ? LISTING_URL_PREFIX + o.listingId : '';
    o.price = num_(o.price);
    o.area = num_(o.area);
    o.ppm = num_(o.ppm);
    ['no','deal','type','status','rooms','floor','year','district','khoroo','project','title','listingId','ref']
      .forEach(function (k) { o[k] = o[k] === null || o[k] === undefined ? '' : String(o[k]).trim(); });
    out.push(o);
  }
  return out;
}

/** =HYPERLINK("url","текст") → url */
function extractUrl_(f) {
  if (!f) return '';
  var m = String(f).match(/HYPERLINK\(\s*"([^"]+)"/i);
  return m ? m[1] : '';
}

function num_(v) {
  if (v === '' || v === null || v === undefined) return '';
  if (typeof v === 'number') return v;
  var n = Number(String(v).replace(/[,\s₮]/g, ''));
  return isNaN(n) ? '' : n;
}

function q_(s) { return String(s).replace(/"/g, '""'); }

/** Объектыг sheet-ийн мөр болгоно (томьёонуудтай) */
function toRow_(it, row) {
  var image = String(it.image || '').trim();
  var listingId = String(it.listingId || '').trim();
  var link = String(it.link || '').trim();
  var linkCell;
  if (listingId && (!link || link === LISTING_URL_PREFIX + listingId)) {
    linkCell = '=HYPERLINK("' + LISTING_URL_PREFIX + '"&Q' + row + ',"Зар үзэх")';
  } else if (link) {
    linkCell = '=HYPERLINK("' + q_(link) + '","Зар үзэх")';
  } else {
    linkCell = '';
  }
  var safe = function (s) {
    s = s === null || s === undefined ? '' : String(s).trim();
    return /^[=+@]/.test(s) ? "'" + s : s; // томьёо оруулахаас сэргийлэх
  };
  return [
    Number(it.no),
    safe(it.deal),
    safe(it.type),
    safe(it.status),
    num_(it.price),
    num_(it.area),
    '=IF(F' + row + '>0,E' + row + '/F' + row + ',"")',
    num_(it.rooms) === '' ? safe(it.rooms) : num_(it.rooms),
    safe(it.floor),
    num_(it.year) === '' ? safe(it.year) : num_(it.year),
    safe(it.district),
    safe(it.khoroo),
    safe(it.project),
    safe(it.title),
    image ? '=HYPERLINK("' + q_(image) + '","Зураг")' : '',
    linkCell,
    safe(listingId),
    safe(it.ref)
  ];
}

/* ======================= Misc ======================= */

function prop_(k) {
  return PropertiesService.getScriptProperties().getProperty(k);
}

function checkPin_(pin) {
  var expected = prop_('ADMIN_PIN');
  if (!expected) throw new Error('ADMIN_PIN тохируулаагүй байна. Apps Script-д setup() функцийг ажиллуулна уу.');
  if (String(pin || '') !== String(expected)) throw new Error('PIN буруу байна.');
}

/**
 * Анх нэг удаа редактороос ажиллуулна: үндсэн тохиргоог үүсгэж, эрх олгоно.
 * Дараа нь Project Settings → Script Properties-оос утгуудыг өөрчилнө.
 */
function setup() {
  var props = PropertiesService.getScriptProperties();
  var defaults = {
    ADMIN_PIN: '1234',
    FB_VERIFY_TOKEN: 'verify-' + Utilities.getUuid().slice(0, 8),
    FB_PAGE_TOKEN: '',
    FB_PAGE_USERNAME: '',
    AGENT_NAME: 'Bayarjavkhlan Lkhasuren (RE/MAX)',
    AGENT_PHONE: ''
  };
  Object.keys(defaults).forEach(function (k) {
    if (props.getProperty(k) === null) props.setProperty(k, defaults[k]);
  });
  logSheet_();
  readListings_();
  console.log('Тохиргоо бэлэн. Script Properties:\n' + JSON.stringify(props.getProperties(), null, 2));
}
