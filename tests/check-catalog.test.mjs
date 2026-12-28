// اختبارات مدقّق الكتالوج: الملف الحقيقي سليم، وأي خلل مصطنع يُكتشف.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkCatalog, checkReport, checkSearchIndex } from '../scripts/check-catalog.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, 'catalog.json'), 'utf8'));
const config = JSON.parse(fs.readFileSync(path.join(ROOT, 'catalog.config.json'), 'utf8'));
const report = JSON.parse(fs.readFileSync(path.join(ROOT, 'sync-report.json'), 'utf8'));
const searchIndex = JSON.parse(fs.readFileSync(path.join(ROOT, 'search-index.json'), 'utf8'));
const clone = (v) => JSON.parse(JSON.stringify(v));

test('catalog.json الحقيقي يجتاز كل الفحوص', () => {
  assert.deepEqual(checkCatalog(catalog, config), []);
  assert.deepEqual(checkReport(report), []);
  assert.deepEqual(checkSearchIndex(searchIndex, catalog), []);
  // كل قوائم الكتالوج مفهرسة بعناوين حلقاتها
  let total = 0;
  const walk = (n) => {
    if (!n || typeof n !== 'object') return;
    if (n.type === 'playlist') { total += 1; assert.equal(searchIndex.tracks[n.id].length, n.episodeCount, n.id); }
    (n.children || []).forEach(walk);
  };
  catalog.personalities.forEach(walk);
  if (catalog.quran) walk(catalog.quran);
  assert.equal(Object.keys(searchIndex.tracks).length, total);
});

test('يكتشف إحصائيات خاطئة وversion خاطئًا', () => {
  const c = clone(catalog);
  c.version = 2;
  c.stats.personalityEpisodes += 1;
  const errs = checkCatalog(c, config);
  assert.ok(errs.some((e) => e.includes('version')));
  assert.ok(errs.some((e) => e.includes('stats.personalityEpisodes')));
});

test('يكتشف id مكررًا وحلقة بقائمة فارغة ورابط http', () => {
  const c = clone(catalog);
  const cat = c.personalities[0].children.find((x) => x.type === 'category');
  cat.children.push(clone(cat.children[0]));
  const p = cat.children.find((x) => x.type === 'playlist');
  p.episodeCount = 0;
  p.cover = 'http://insecure.example/x.jpg';
  p.sha = 'xyz';
  const errs = checkCatalog(c, config);
  assert.ok(errs.some((e) => e.includes('id مكرر')));
  assert.ok(errs.some((e) => e.includes('episodeCount')));
  assert.ok(errs.some((e) => e.includes('cover')));
  assert.ok(errs.some((e) => e.includes('sha')));
});

test('يكتشف عدم تطابق repo مع الإعدادات', () => {
  const c = clone(catalog);
  c.source.repo = 'other/repo';
  const errs = checkCatalog(c, config);
  assert.ok(errs.some((e) => e.includes('source.repo')));
});

test('يكتشف تقرير مزامنة ناقص الحقول', () => {
  const r = clone(report);
  delete r.failed;
  r.changed = 'yes';
  const errs = checkReport(r);
  assert.ok(errs.some((e) => e.includes('failed')));
  assert.ok(errs.some((e) => e.includes('changed')));
});

test('checkSearchIndex: يكتشف النواقص والأطوال الخاطئة والقوائم الغريبة', () => {
  const ok = clone(searchIndex);
  const firstId = Object.keys(ok.tracks).find((id) => ok.tracks[id].length > 1);
  const base = clone(catalog);
  // فهرس سليم مبسّط لقائمة واحدة
  const one = { type: 'playlist', id: 'x.xml', episodeCount: 2 };
  const miniCat = { personalities: [{ type: 'personality', children: [one] }], quran: null };
  assert.deepEqual(checkSearchIndex({ version: 1, generatedAt: new Date().toISOString(), tracks: { 'x.xml': ['أ', 'ب'] } }, miniCat), []);
  // [] مسموحة (غير مفهرس مؤقتًا)
  assert.deepEqual(checkSearchIndex({ version: 1, generatedAt: new Date().toISOString(), tracks: { 'x.xml': [] } }, miniCat), []);

  assert.ok(checkSearchIndex(null, miniCat).length);
  assert.ok(checkSearchIndex({ version: 2, generatedAt: 'x', tracks: {} }, miniCat).some((e) => e.includes('version')));
  assert.ok(checkSearchIndex({ version: 1, generatedAt: 'not-a-date', tracks: {} }, miniCat).some((e) => e.includes('generatedAt')));
  assert.ok(checkSearchIndex({ version: 1, generatedAt: new Date().toISOString(), tracks: [] }, miniCat).some((e) => e.includes('tracks')));

  const missing = checkSearchIndex({ version: 1, generatedAt: new Date().toISOString(), tracks: {} }, miniCat);
  assert.ok(missing.some((e) => e.includes('عناوين مفقودة')));
  const wrongLen = checkSearchIndex({ version: 1, generatedAt: new Date().toISOString(), tracks: { 'x.xml': ['أ'] } }, miniCat);
  assert.ok(wrongLen.some((e) => e.includes('episodeCount')));
  const emptyTitle = checkSearchIndex({ version: 1, generatedAt: new Date().toISOString(), tracks: { 'x.xml': ['أ', '  '] } }, miniCat);
  assert.ok(emptyTitle.some((e) => e.includes('عنوان فارغ')));
  const unknown = checkSearchIndex({ version: 1, generatedAt: new Date().toISOString(), tracks: { 'x.xml': ['أ', 'ب'], 'ghost.xml': ['ج'] } }, miniCat);
  assert.ok(unknown.some((e) => e.includes('غير موجودة في الكتالوج')));

  // سلامة الفهرس الحقيقي عند إفساده
  const bad = clone(ok);
  bad.tracks[firstId] = bad.tracks[firstId].slice(0, -1);
  const badErrs = checkSearchIndex(bad, base);
  assert.ok(badErrs.some((e) => e.includes(firstId)));
  delete bad.tracks[firstId];
  assert.ok(checkSearchIndex(bad, base).some((e) => e.includes('عناوين مفقودة')));
});
