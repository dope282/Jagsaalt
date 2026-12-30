/**
 * Өгөгдлийн давхарга.
 *  - SheetsStore: Google Sheets API (service account) — бодит өгөгдөл
 *  - JsonStore:   data/listings.json — Google холболтгүй локал туршилтад
 * Хоёулаа ижил интерфэйстэй: list / save / remove / logInquiry / inquiries / refresh
 */
import fs from 'node:fs';
import path from 'node:path';
import { google } from 'googleapis';
import { config } from './config.js';
import { NCOL, colLetter, rowToListing, listingToRow } from './listings.js';

const LOG_HEADER = ['Огноо', 'Messenger ID', 'Нэр', 'Мессеж', 'Илэрсэн №', 'Эх сурвалж', 'Утас'];

/** Нэг процесс доторх энгийн дараалал (зэрэг бичилтээс сэргийлэх) */
function makeMutex() {
  let tail = Promise.resolve();
  return fn => {
    const run = tail.then(fn, fn);
    tail = run.catch(() => {});
    return run;
  };
}

const notFound = no => Object.assign(new Error(`№${no} зар олдсонгүй (өөр хүн устгасан байж магадгүй).`), { status: 404 });
const nextNo = items => items.reduce((m, x) => Math.max(m, Number(x.no) || 0), 0) + 1;

/* ============================ Google Sheets ============================ */

class SheetsStore {
  constructor() {
    this.lock = makeMutex();
    this.cache = null;
    this.cacheAt = 0;
    this.sheetIds = null;
  }

  async api() {
    if (this._api) return this._api;
    let credentials;
    if (process.env.GOOGLE_SERVICE_ACCOUNT_JSON) credentials = JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT_JSON);
    else if (fs.existsSync(config.googleCredentialsFile)) credentials = JSON.parse(fs.readFileSync(config.googleCredentialsFile, 'utf8'));
    else throw new Error(`Google service account түлхүүр олдсонгүй: ${config.googleCredentialsFile}. README-ийн "Google Sheet холбох" хэсгийг үзнэ үү.`);
    const auth = new google.auth.JWT({ email: credentials.client_email, key: credentials.private_key, scopes: ['https://www.googleapis.com/auth/spreadsheets'] });
    this.serviceEmail = credentials.client_email;
    this._api = google.sheets({ version: 'v4', auth });
    return this._api;
  }

  range(sheet, a1) { return `'${sheet.replace(/'/g, "''")}'!${a1}`; }

  async sheetId(title) {
    if (!this.sheetIds) {
      const api = await this.api();
      const r = await api.spreadsheets.get({ spreadsheetId: config.sheetId, fields: 'sheets.properties(sheetId,title)' });
      this.sheetIds = Object.fromEntries(r.data.sheets.map(s => [s.properties.title, s.properties.sheetId]));
    }
    return this.sheetIds[title];
  }

  async readAll() {
    const api = await this.api();
    const rng = this.range(config.listSheet, `A2:${colLetter(NCOL - 1)}`);
    const [vals, forms] = await Promise.all([
      api.spreadsheets.values.get({ spreadsheetId: config.sheetId, range: rng, valueRenderOption: 'UNFORMATTED_VALUE', dateTimeRenderOption: 'FORMATTED_STRING' }),
      api.spreadsheets.values.get({ spreadsheetId: config.sheetId, range: rng, valueRenderOption: 'FORMULA' })
    ]);
    const V = vals.data.values || [], F = forms.data.values || [];
    const out = [];
    V.forEach((row, i) => {
      if (!row.some(c => c !== '' && c !== null)) return;
      out.push(rowToListing(row, F[i], i + 2));
    });
    this.lastRow = V.length + 1;
    return out;
  }

  async list({ fresh = false } = {}) {
    if (!fresh && this.cache && Date.now() - this.cacheAt < config.cacheSeconds * 1000) return this.cache;
    if (!fresh && this.pending) return this.pending;
    this.pending = this.readAll().then(r => { this.cache = r; this.cacheAt = Date.now(); return r; }).finally(() => { this.pending = null; });
    return this.pending;
  }

  refresh() { this.cache = null; return this.list({ fresh: true }); }

  save(item) {
    return this.lock(async () => {
      const api = await this.api();
      const all = await this.list({ fresh: true });
      let row;
      if (!item.no) {
        item.no = nextNo(all);
        row = this.lastRow + 1;
      } else {
        const found = all.find(x => String(x.no) === String(item.no));
        if (!found) throw notFound(item.no);
        row = found._row;
      }
      await api.spreadsheets.values.update({
        spreadsheetId: config.sheetId,
        range: this.range(config.listSheet, `A${row}:${colLetter(NCOL - 1)}${row}`),
        valueInputOption: 'USER_ENTERED',
        requestBody: { values: [listingToRow(item, row)] }
      });
      const fresh = await this.list({ fresh: true });
      return fresh.find(x => String(x.no) === String(item.no));
    });
  }

  remove(no) {
    return this.lock(async () => {
      const api = await this.api();
      const all = await this.list({ fresh: true });
      const found = all.find(x => String(x.no) === String(no));
      if (!found) throw notFound(no);
      await api.spreadsheets.batchUpdate({
        spreadsheetId: config.sheetId,
        requestBody: { requests: [{ deleteDimension: { range: { sheetId: await this.sheetId(config.listSheet), dimension: 'ROWS', startIndex: found._row - 1, endIndex: found._row } } }] }
      });
      await this.refresh();
      return { ok: true };
    });
  }

  async ensureLogSheet() {
    if (this.logReady) return;
    const api = await this.api();
    if ((await this.sheetId(config.logSheet)) === undefined) {
      await api.spreadsheets.batchUpdate({ spreadsheetId: config.sheetId, requestBody: { requests: [{ addSheet: { properties: { title: config.logSheet, gridProperties: { frozenRowCount: 1 } } } }] } });
      this.sheetIds = null;
    }
    // Хуучин 5 баганатай толгойг 7 болгож өргөтгөнө (өгөгдөлд нөлөөлөхгүй)
    await api.spreadsheets.values.update({
      spreadsheetId: config.sheetId, range: this.range(config.logSheet, 'A1:G1'),
      valueInputOption: 'RAW', requestBody: { values: [LOG_HEADER] }
    });
    this.logReady = true;
  }

  async logInquiry({ source = 'Messenger', psid = '', name = '', phone = '', message = '', nos = [] }) {
    try {
      await this.ensureLogSheet();
      const api = await this.api();
      const ts = new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Ulaanbaatar' });
      await api.spreadsheets.values.append({
        spreadsheetId: config.sheetId, range: this.range(config.logSheet, 'A:G'),
        valueInputOption: 'USER_ENTERED', insertDataOption: 'INSERT_ROWS',
        requestBody: { values: [[ts, psid ? `'${psid}` : '', `'${name}`.slice(0, 200), `'${message}`.slice(0, 3000), nos.join(', '), source, phone ? `'${phone}` : '']] }
      });
    } catch (e) { console.error('logInquiry:', e.message); }
  }

  async inquiries(limit = 300) {
    await this.ensureLogSheet();
    const api = await this.api();
    const r = await api.spreadsheets.values.get({ spreadsheetId: config.sheetId, range: this.range(config.logSheet, 'A2:G'), valueRenderOption: 'FORMATTED_VALUE' });
    return (r.data.values || []).reverse().slice(0, limit).map(v => ({
      time: v[0] || '', psid: v[1] || '', name: v[2] || '', message: v[3] || '', matches: v[4] || '', source: v[5] || 'Messenger', phone: v[6] || ''
    }));
  }

  async health() {
    const api = await this.api();
    const r = await api.spreadsheets.get({ spreadsheetId: config.sheetId, fields: 'properties.title' });
    return { source: 'sheets', title: r.data.properties.title, serviceAccount: this.serviceEmail };
  }
}

/* ============================ Локал JSON ============================ */

class JsonStore {
  constructor() {
    this.file = path.join(config.dataDir, 'listings.json');
    this.logFile = path.join(config.dataDir, 'inquiries.json');
    this.lock = makeMutex();
  }
  read(f, d) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } }
  write(f, v) { fs.writeFileSync(f + '.tmp', JSON.stringify(v, null, 1)); fs.renameSync(f + '.tmp', f); }
  async list() {
    return this.read(this.file, []).map((x, i) => ({ ...x, _row: i + 2, ppm: x.price && x.area ? x.price / x.area : '', link: x.link || (x.listingId ? config.listingUrlPrefix + x.listingId : '') }));
  }
  refresh() { return this.list(); }
  save(item) {
    return this.lock(async () => {
      const all = this.read(this.file, []);
      if (!item.no) { item.no = String(nextNo(all)); all.push(item); }
      else {
        const i = all.findIndex(x => String(x.no) === String(item.no));
        if (i < 0) throw notFound(item.no);
        all[i] = { ...item, no: String(item.no) };
      }
      this.write(this.file, all);
      return (await this.list()).find(x => String(x.no) === String(item.no));
    });
  }
  remove(no) {
    return this.lock(async () => {
      const all = this.read(this.file, []);
      if (!all.some(x => String(x.no) === String(no))) throw notFound(no);
      this.write(this.file, all.filter(x => String(x.no) !== String(no)));
      return { ok: true };
    });
  }
  async logInquiry({ source = 'Messenger', psid = '', name = '', phone = '', message = '', nos = [] }) {
    const all = this.read(this.logFile, []);
    all.push({ time: new Date().toISOString(), psid, name, phone, message, matches: nos.join(', '), source });
    this.write(this.logFile, all.slice(-5000));
  }
  async inquiries(limit = 300) { return this.read(this.logFile, []).reverse().slice(0, limit); }
  async health() { return { source: 'json', file: this.file }; }
}

export const store = config.dataSource === 'json' ? new JsonStore() : new SheetsStore();
