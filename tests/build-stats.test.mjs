// اختبارات سكربت تجميع الإحصاءات: بدون شبكة (fetch مزيّف) + تحقق من stats.json الفعلي.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import '../stats-keys.js';
import {
  collectCandidates,
  createCounterClient,
  buildStats,
  STATS_NS,
  VISITS_TOTAL_KEY,
} from '../scripts/build-stats.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SK = globalThis.IslamStatsKeys;

// عميل وهمي يردّ بقيم من خريطة مفاتيح؛ غير الموجود = 0 مثل 404
function fakeClient(counts) {
  const seen = [];
  return {
    seen,
    get: async (key) => {
      seen.push(key);
      return counts[key] || 0;
    },
  };
}

function miniCandidates() {
  return {
    personalities: [
      { folder: 'a', name: 'الشخصية أ', shortName: 'أ' },
      { folder: 'b', name: 'الشخصية ب', shortName: 'ب' },
    ],
    playlists: [
      { id: 'a/p1.xml', kind: 'feed', title: 'قائمة 1', subtitle: 'أ', itemLabel: 'الحلقة', episodeCount: 3, titles: ['ح1', 'ح2', 'ح3'] },
      { id: 'a/p2.xml', kind: 'feed', title: 'قائمة 2', subtitle: 'أ', itemLabel: 'الحلقة', episodeCount: 2, titles: ['ع1', 'ع2'] },
      { id: 'quran:hafs', kind: 'quran', title: 'حفص', subtitle: 'القرآن الكريم', itemLabel: 'سورة', episodeCount: 1, titles: ['الفاتحة'] },
    ],
  };
}

test('stats.json الموجود صالح وبنيته كما يتوقع التطبيق', () => {
  const raw = fs.readFileSync(path.join(ROOT, 'stats.json'), 'utf8');
  const j = JSON.parse(raw);
  assert.equal(j.version, 1);
  assert.ok(typeof j === 'object');
  assert.ok(Array.isArray(j.personalities));
  assert.ok(Array.isArray(j.playlists));
  assert.ok(Array.isArray(j.files));
  if (j.generatedAt != null) assert.ok(!Number.isNaN(Date.parse(j.generatedAt)));
  for (const r of j.personalities) assert.ok(r.folder && typeof r.name === 'string' && Number.isFinite(r.count));
  for (const r of j.playlists) assert.ok(r.id && typeof r.title === 'string' && Number.isFinite(r.count));
  for (const r of j.files) assert.ok(r.playlistId && r.title && Number.isFinite(r.count));
});

test('collectCandidates: يجمع الشخصيات والقوائم من الكتالوج والفهرس (بما فيها القرآن)', () => {
  const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, 'catalog.json'), 'utf8'));
  const searchIndex = JSON.parse(fs.readFileSync(path.join(ROOT, 'search-index.json'), 'utf8'));
  const { personalities, playlists } = collectCandidates(catalog, searchIndex);
  assert.equal(personalities.length, 16);
  const ids = new Set(playlists.map((p) => p.id));
  assert.equal(ids.size, playlists.length, 'لا تكرار في معرّفات القوائم');
  assert.ok(playlists.length >= 800);
  assert.ok(playlists.some((p) => p.kind === 'quran' && p.id.startsWith('quran:') && p.subtitle === 'القرآن الكريم'));
  const feed = playlists.find((p) => p.kind === 'feed');
  assert.ok(feed && feed.subtitle && feed.itemLabel === 'الحلقة');
  assert.ok(feed.titles.length > 0, 'عناوين الحلقات من search-index');
  // كل قائمة لها مفتاح فريد
  const keys = new Set(playlists.map((p) => SK.playlistKey(p.id)));
  assert.equal(keys.size, playlists.length);
});

test('buildStats: يرتّب الأكثر استماعًا ويحترم الحدود ويحسب اليوم/الأسبوع/الشهر', async () => {
  const now = Date.UTC(2026, 11, 27, 9, 0); // أحد 12:00 بتوقيت مكة
  const pk = SK.periodKeys(now);
  const C = miniCandidates();
  const counts = {};
  counts[pk.day] = 12;
  counts[pk.week] = 80;
  counts[pk.month] = 300;
  counts[VISITS_TOTAL_KEY] = 4000;
  counts[SK.personalityKey('a')] = 5;
  counts[SK.personalityKey('b')] = 9;
  counts[SK.playlistKey('a/p1.xml')] = 7;
  counts[SK.playlistKey('a/p2.xml')] = 2;
  counts[SK.playlistKey('quran:hafs')] = 4;
  counts[SK.fileKey('a/p1.xml', 0)] = 1;
  counts[SK.fileKey('a/p1.xml', 2)] = 5;
  counts[SK.fileKey('a/p2.xml', 1)] = 6;
  counts[SK.fileKey('quran:hafs', 0)] = 3;

  const client = fakeClient(counts);
  const out = await buildStats({ candidates: C, client, now, top: 10, maxFilesPerPlaylist: 2, maxFilePlaylists: 10 });

  assert.equal(out.version, 1);
  assert.equal(out.generatedAt, new Date(now).toISOString());
  assert.deepEqual(out.totals, { today: 12, week: 80, month: 300, total: 4000 });

  // الشخصيات: الأكثر أولًا، ومن دون قيم صفرية
  assert.deepEqual(out.personalities.map((r) => [r.folder, r.count]), [['b', 9], ['a', 5]]);

  // القوائم: الأكثر أولًا
  assert.deepEqual(out.playlists.map((r) => [r.id, r.count]), [
    ['a/p1.xml', 7],
    ['quran:hafs', 4],
    ['a/p2.xml', 2],
  ]);
  assert.deepEqual(Object.keys(out.playlists[0]).sort(), ['count', 'id', 'itemLabel', 'kind', 'subtitle', 'title']);

  // الملفات: أول ملفين فقط من كل قائمة (لا يُطلب index 2)
  assert.ok(!client.seen.includes(SK.fileKey('a/p1.xml', 2)), 'لا نطلب ملفات تتجاوز حد كل قائمة');
  assert.ok(client.seen.includes(SK.fileKey('a/p1.xml', 0)));
  assert.ok(client.seen.includes(SK.fileKey('a/p1.xml', 1)));
  assert.ok(!client.seen.includes(SK.fileKey('a/p2.xml', 0)) === false);
  assert.deepEqual(out.files.map((r) => [r.playlistId, r.title, r.count]), [
    ['a/p2.xml', 'ع2', 6],
    ['a/p1.xml', 'ح1', 1],
    ['quran:hafs', 'الفاتحة', 3],
  ].sort((x, y) => y[2] - x[2]));

  // الترتيب للملفات: الأعلى أولًا
  assert.equal(out.files[0].count, 6);
  assert.equal(out.files[0].playlistTitle, 'قائمة 2');
  assert.equal(out.files[0].index, 1);
});

test('buildStats: يقتصر فحص الملفات على أكثر maxFilePlaylists قائمة ويحترم top', async () => {
  const now = Date.UTC(2026, 11, 27, 9, 0);
  const C = miniCandidates();
  const counts = {
    [SK.playlistKey('a/p1.xml')]: 7,
    [SK.playlistKey('a/p2.xml')]: 5,
    [SK.playlistKey('quran:hafs')]: 1,
    [SK.fileKey('a/p1.xml', 0)]: 2,
    [SK.fileKey('a/p2.xml', 0)]: 9,
    [SK.fileKey('quran:hafs', 0)]: 99,
  };
  const client = fakeClient(counts);
  const out = await buildStats({ candidates: C, client, now, top: 2, maxFilePlaylists: 1, maxFilesPerPlaylist: 3 });
  assert.equal(out.playlists.length, 2);
  assert.equal(out.personalities.length, 0, 'لا شخصيات بقيم موجبة');
  // قائمة واحدة فقط تفحص ملفاتها (a/p1.xml) ولا يظهر ملف quran:hafs
  assert.ok(client.seen.includes(SK.fileKey('a/p1.xml', 0)));
  assert.ok(!client.seen.includes(SK.fileKey('a/p2.xml', 0)));
  assert.ok(!client.seen.includes(SK.fileKey('quran:hafs', 0)));
  assert.deepEqual(out.files.map((r) => r.playlistId), ['a/p1.xml']);
});

test('buildStats: الإجمالي لا يقلّ عن أكبر فترة (اليوم/الأسبوع/الشهر) عند تأخّر visits_total', async () => {
  const now = Date.UTC(2026, 11, 29, 9, 0);
  const pk = SK.periodKeys(now);
  const C = miniCandidates();
  // الحالة المرصودة: الشهر 11 والإجمالي 9 (نبضة visits_total ضاعت)
  const counts = { [pk.day]: 2, [pk.week]: 7, [pk.month]: 11, [VISITS_TOTAL_KEY]: 9 };
  const out = await buildStats({ candidates: C, client: fakeClient(counts), now, top: 10, maxFilePlaylists: 0 });
  assert.deepEqual(out.totals, { today: 2, week: 7, month: 11, total: 11 });
  // الإجمالي الأكبر يبقى كما هو
  counts[VISITS_TOTAL_KEY] = 4000;
  const out2 = await buildStats({ candidates: C, client: fakeClient(counts), now, top: 10, maxFilePlaylists: 0 });
  assert.equal(out2.totals.total, 4000);
});

test('stats fix: نبضات الزيارة تُرسل فورًا وبالتوازي مع keepalive ولا تُعرض فترة أكبر من الإجمالي', () => {
  const src = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
  const fn = (start, end) => {
    const a = src.indexOf(start);
    assert.ok(a >= 0, 'لم يُعثر على ' + start);
    const b = src.indexOf(end, a + start.length);
    assert.ok(b > a, 'لم يُعثر على نهاية ' + start);
    return src.slice(a, b);
  };
  const sendHit = fn('function statsSendHit(', '// طابور إرسال متسلسل');
  assert.ok(sendHit.includes('keepalive: true'), 'statsSendHit يستخدم keepalive');
  assert.ok(sendHit.includes('res.status === 429 || res.status >= 500'), 'يعيد المحاولة عند 429/5xx');
  assert.ok(sendHit.includes('STATS_HIT_RETRY_MS * attempt'), 'تراجع زمني بين المحاولات');
  const visit = fn('function statsRecordVisit(', 'function normalizeVisitTotals(');
  assert.ok(visit.includes('[p.day, p.week, p.month, \'visits_total\']'), 'الزيارة ترسل المفاتيح الأربعة');
  assert.ok(visit.includes('statsSendHit(visitKeys[i])'), 'إرسال فوري متوازٍ لكل نبضة زيارة');
  assert.ok(!visit.includes('statsHit('), 'لم تعد الزيارة تمرّ على الطابور المتسلسل');
  const norm = fn('function normalizeVisitTotals(', '// نبضة «متصل الآن»');
  assert.ok(norm.includes('Math.max(Number(t.total) || 0, floor)'), 'رفع الإجمالي إلى أكبر فترة');
  assert.ok(src.includes('normalizeVisitTotals(live);'));
  assert.ok(src.includes('if (remote && remote.totals) normalizeVisitTotals(remote.totals);'));
});

test('createCounterClient: 404=0، ويتعامل مع 429 والقيم غير الصالحة، ويوقف عند فشل متكرر', async () => {
  const calls = [];
  const waits = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    const key = decodeURIComponent(String(url).split('/').pop());
    if (key === 'missing') return { ok: false, status: 404, json: async () => ({}) };
    if (key === 'busy1' || key === 'busy2') {
      if (calls.filter((u) => u.endsWith('/' + key)).length === 1) {
        return { ok: false, status: 429, headers: { get: (h) => (h === 'retry-after' ? '1' : null) }, json: async () => ({}) };
      }
      return { ok: true, status: 200, json: async () => ({ value: 5 }) };
    }
    if (key === 'weird') return { ok: true, status: 200, json: async () => ({ value: 'abc' }) };
    if (key === 'down') throw new Error('network');
    return { ok: true, status: 200, json: async () => ({ value: 42 }) };
  };
  const client = createCounterClient({
    base: 'https://example.test/',
    ns: 'ns-test',
    spacingMs: 0,
    fetchImpl,
    sleep: async (ms) => { waits.push(ms); },
  });
  assert.equal(await client.get('ok'), 42);
  assert.ok(calls.at(-1).startsWith('https://example.test/get/ns-test/ok'));
  assert.equal(await client.get('missing'), 0);
  assert.equal(await client.get('busy1'), 5);
  assert.ok(waits.some((w) => w === 1000), 'يحترم Retry-After بالثواني');
  assert.equal(await client.get('weird'), 0);
  // فشل اتصال عابر مرة واحدة = 0 بلا رمي
  assert.equal(await client.get('down'), 0);
  const st = client.stats();
  assert.ok(st.requests >= 7);
  assert.ok(st.retries >= 1);

  // فشل متكرر يوقف التجميع بدل إنتاج أصفار كاذبة
  const alwaysDown = createCounterClient({
    base: 'https://example.test', ns: 'ns', spacingMs: 0,
    fetchImpl: async () => { throw new Error('down'); },
    sleep: async () => {},
    maxConsecutiveErrors: 2,
  });
  assert.equal(await alwaysDown.get('x'), 0);
  await assert.rejects(() => alwaysDown.get('y'), /Abacus/);
});

test('createCounterClient: ينتظر بعد نفاد ratelimit-remaining، ويستخدم ratelimit-reset عند 429، ويفشل بدل أصفار كاذبة', async () => {
  const headersOf = (obj) => ({ get: (h) => (h in obj ? obj[h] : null) });
  const waits = [];
  let reset429Calls = 0;
  const client = createCounterClient({
    base: 'https://example.test', ns: 'ns', spacingMs: 0, maxRetries: 2,
    sleep: async (ms) => { waits.push(ms); },
    fetchImpl: async (url) => {
      const key = String(url).split('/').pop();
      if (key === 'last') return { ok: true, status: 200, headers: headersOf({ 'ratelimit-remaining': '0' }), json: async () => ({ value: 3 }) };
      if (key === 'reset429') {
        reset429Calls++;
        if (reset429Calls === 1) return { ok: false, status: 429, headers: headersOf({ 'ratelimit-remaining': '0', 'ratelimit-reset': String(Math.floor(Date.now() / 1000) + 5) }), json: async () => ({}) };
        return { ok: true, status: 200, headers: headersOf({ 'ratelimit-remaining': '29' }), json: async () => ({ value: 7 }) };
      }
      if (key === 'always429') return { ok: false, status: 429, headers: headersOf({ 'ratelimit-remaining': '0' }), json: async () => ({}) };
      return { ok: true, status: 200, headers: headersOf({ 'ratelimit-remaining': '20' }), json: async () => ({ value: 1 }) };
    },
  });
  assert.equal(await client.get('last'), 3);
  assert.equal(await client.get('next'), 1);
  const pause = waits.find((w) => w >= 9000 && w <= 12000);
  assert.ok(pause, 'ينتظر ~10.5 ثانية بعد remaining=0');

  waits.length = 0;
  // بعد انتهاء المهلة يعمل 429 مع reset: ينتظر قيمة موجبة معقولة ثم ينجح
  assert.equal(await client.get('reset429'), 7);
  assert.ok(waits.some((w) => w >= 500 && w <= 20000), 'يحترم ratelimit-reset عند غياب Retry-After');

  // 429 مستمر: يرمي خطأ بدل إرجاع 0 (حتى لا تُكتب أصفار كاذبة)
  await assert.rejects(() => client.get('always429'), /429/);
});

test('stats-keys وSTATS_NS متطابقة مع ثوابت التطبيق', () => {
  const src = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
  assert.equal(STATS_NS, 'islampodcast-miniapp');
  assert.ok(src.includes("var STATS_NS = 'islampodcast-miniapp'"));
  assert.ok(src.includes("var STATS_BASE = 'https://abacus.jasoncameron.dev'"));
  assert.ok(src.includes("'stats-keys.js'") || fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').includes('stats-keys.js'));
});
