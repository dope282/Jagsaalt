// npm test — Sheet мөр хөрвүүлэлт, chatbot-ын дүрэм, AI tool-loop (хуурамч клиенттэй)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jg-test-'));
process.env.DATA_DIR = tmp;
process.env.DATA_SOURCE = 'json';
process.env.PUBLIC_BASE_URL = 'https://zar.test';

const SAMPLE = [
  { no: '1', deal: 'Худалдах', type: 'Орон сууц', status: 'Идэвхтэй', price: 190000000, area: 46, rooms: '2', district: 'Баянзүрх', project: 'Монгол хотхон', title: 'Монгол хотхонд 2 өрөө', image: 'https://img/1.jpg', listingId: '119009540-170', ref: '1000000001' },
  { no: '2', deal: 'Худалдах', type: 'Орон сууц', status: 'Идэвхтэй', price: 347215000, area: 63.13, rooms: '2', district: 'Хан-Уул', project: 'Singa town', title: 'Singa Town 2 өрөө', image: '', listingId: '119009540-145', ref: '' },
  { no: '3', deal: 'Түрээслэх', type: 'Үйлчилгээний талбай-жижиглэн', status: 'Идэвхтэй', price: 1350000, area: 25, rooms: '', district: 'Баянзүрх', project: '', title: 'Сансар 25м2 талбай түрээслүүлнэ', image: '', listingId: '119009540-173', ref: '' },
  { no: '4', deal: 'Худалдах', type: 'Газар', status: 'Зарагдсан', price: 15000000, area: 500, rooms: '', district: 'Сонгинохайрхан', project: '', title: 'СХД газар', image: '', listingId: '119009540-183', ref: '' }
];
fs.writeFileSync(path.join(tmp, 'listings.json'), JSON.stringify(SAMPLE));

const { listingToRow, rowToListing, sanitizeInput, isActive, publicView } = await import('../src/listings.js');
const { parseCriteria, applyCriteria, findById } = await import('../src/bot/rules.js');
const { store } = await import('../src/store.js');
const ai = await import('../src/bot/ai.js');

test('listingToRow: томьёо, текст хамгаалалт', () => {
  const row = listingToRow({ no: 7, deal: 'Худалдах', type: 'Орон сууц', status: 'Идэвхтэй', price: '185,000,000', area: '50', floor: '10+', khoroo: '11-р хороо', title: '=HACK()', image: 'https://x/a"b.jpg', listingId: '119009540-1', ref: '0012' }, 9);
  assert.equal(row.length, 18);
  assert.equal(row[0], 7);
  assert.equal(row[4], 185000000);
  assert.equal(row[6], '=IF(F9>0,E9/F9,"")');
  assert.equal(row[8], "'10+");
  assert.equal(row[13], "'=HACK()");
  assert.equal(row[14], '=HYPERLINK("https://x/a""b.jpg","Зураг")');
  assert.match(row[15], /^=HYPERLINK\(".*"&Q9,"Зар үзэх"\)$/);
  assert.equal(row[17], "'0012");
});

test('rowToListing: HYPERLINK-аас URL гаргана', () => {
  const vals = ['3', 'Худалдах', 'Газар', 'Идэвхтэй', 15000000, 500, 30000, '', '', 2026, 'СХД', '', '', 'Газар', 'Зураг', 'Зар үзэх', '119009540-183', ''];
  const forms = [...vals]; forms[14] = '=HYPERLINK("https://cdn/x.jpg","Зураг")'; forms[15] = '=HYPERLINK("https://www.remax.mn/mn-mn/листингүүд/x/x/x/"&Q4,"Зар үзэх")';
  const o = rowToListing(vals, forms, 4);
  assert.equal(o.image, 'https://cdn/x.jpg');
  assert.equal(o.link, 'https://www.remax.mn/mn-mn/листингүүд/x/x/x/119009540-183');
  assert.equal(o.year, '2026');
  assert.equal(o._row, 4);
});

test('sanitizeInput: заавал талбар, URL шалгалт', () => {
  assert.throws(() => sanitizeInput({ title: 'a' }), /Гүйлгээ/);
  assert.throws(() => sanitizeInput({ title: 'a', deal: 'Худалдах', type: 'x', price: 1, image: 'javascript:alert(1)' }), /Зургийн линк/);
  assert.equal(sanitizeInput({ title: 'a', deal: 'Худалдах', type: 'x', price: '1,000' }).price, 1000);
});

test('publicView нь лавлах дугаарыг нууна', () => {
  assert.equal('ref' in publicView(SAMPLE[0]), false);
});

test('дүрмийн хайлт', async () => {
  const active = (await store.list()).filter(isActive);
  assert.equal(active.length, 3);
  const p = parseCriteria('2 өрөө байр БЗД 200 сая хүртэл', active);
  assert.deepEqual({ ...p.crit }, { type: 'Орон сууц', district: 'Баянзүрх', rooms: '2', maxPrice: 200e6 });
  assert.deepEqual(applyCriteria(active, p.crit).map(x => x.no), ['1']);
  assert.equal(parseCriteria('түрээсийн талбай', active).crit.deal, 'Түрээслэх');
  assert.equal(findById(active, 'энэ 119009540-145 байр').no, '2');
  assert.equal(findById(active, '1000000001').no, '1');
});

test('AI tool-loop: хайх → карт харуулах → lead бүртгэх → текст', async () => {
  const calls = [];
  const script = [
    { stop_reason: 'tool_use', content: [{ type: 'thinking', thinking: '', signature: 's' }, { type: 'tool_use', id: 't1', name: 'search_listings', input: { deal: 'Худалдах', type: 'Орон сууц', max_price: 400e6 } }] },
    { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't2', name: 'show_listings', input: { nos: ['1', '2', '4'] } }, { type: 'tool_use', id: 't3', name: 'save_lead', input: { phone: '9911 2233', note: 'үзлэг' } }] },
    { stop_reason: 'end_turn', content: [{ type: 'text', text: '2 зар олдлоо.' }] }
  ];
  ai.__setClient({ beta: { messages: { create: async params => { calls.push(structuredClone(params)); return script.shift(); } } } });

  const r = await ai.aiReply('psid-1', '400 сая хүртэл байр', 'Бат');
  assert.equal(r.text, '2 зар олдлоо.');
  assert.deepEqual(r.cards.map(x => x.no), ['1', '2']); // зарагдсан №4 харагдахгүй
  assert.equal(r.lead, true);
  assert.equal(calls.length, 3);
  // Хүсэлтийн хэлбэр
  assert.equal(calls[0].model, 'claude-opus-5-5');
  assert.equal(calls[0].fallbacks, 'default');
  assert.deepEqual(calls[0].betas, ['server-side-fallback-2026-07-01']);
  assert.equal(calls[0].output_config.effort, 'low');
  assert.equal(calls[0].temperature, undefined);
  // Хэрэгслийн үр дүн нэг user мессежид буцсан, түүх append-only
  const last = calls[2].messages;
  assert.equal(last.at(-1).role, 'user');
  assert.equal(last.at(-1).content.length, 2);
  assert.equal(last[1].content[0].type, 'thinking');
  const search = JSON.parse(calls[1].messages.at(-1).content[0].content);
  assert.deepEqual(search.results.map(x => x.no), ['1', '2']);
  const log = await store.inquiries();
  assert.equal(log[0].phone, '9911 2233');
  assert.equal(log[0].source, 'Messenger lead');

  // Дараагийн мессеж өмнөх түүхтэй үргэлжилнэ
  script.push({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Тийм.' }] });
  await ai.aiReply('psid-1', 'Баярлалаа');
  assert.equal(calls[3].messages.length, 7);
});

test('AI: refusal үед эелдэг хариулж түүхийг цэвэрлэнэ', async () => {
  ai.__setClient({ beta: { messages: { create: async () => ({ stop_reason: 'refusal', content: [] }) } } });
  const r = await ai.aiReply('psid-2', '...');
  assert.match(r.text, /Уучлаарай/);
  assert.equal(r.cards.length, 0);
});
