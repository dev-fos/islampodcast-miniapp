// اختبارات مولّد الكتالوج: دوال نقية + سيناريوهات تكامل على مستودع بيانات وهمي (بدون شبكة).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  parseArgs,
  validateConfig,
  decodeEntities,
  decodeXmlText,
  cleanTitle,
  filenameFallback,
  upgradeHttp,
  parseDurationToSeconds,
  parseFeedXml,
  parseOpmlOutlines,
  quranReaderName,
  collectOldCatalog,
  comparableCore,
  fromCodePointSafe,
  naturalTitleKey,
} from '../scripts/build-catalog.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BUILD_SCRIPT = path.join(REPO_ROOT, 'scripts', 'build-catalog.mjs');

function rss({ title, cover, items }) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
<channel>
<title>${title}</title>
${cover ? `<itunes:image href="${cover}"/>` : ''}
${items.map((it) => `<item><title>${it.title || 'حلقة'}</title><enclosure url="http://example.com/a.mp3"/><itunes:duration>${it.duration}</itunes:duration></item>`).join('\n')}
</channel>
</rss>`;
}

function makeFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'islam-build-test-'));
  fs.mkdirSync(path.join(root, 'scripts'), { recursive: true });
  fs.copyFileSync(BUILD_SCRIPT, path.join(root, 'scripts', 'build-catalog.mjs'));
  const config = {
    repo: 'example/data',
    branch: 'main',
    sourceUrl: 'https://github.com/example/data',
    sourceLicense: 'MIT',
    channelUrl: 'https://t.me/example',
    personalities: ['الشيخ'],
    personalityMeta: { الشيخ: { name: 'الشيخ التجريبي', shortName: 'التجريبي', tagline: 'تجربة', image: 'assets/x.jpg' } },
    excludeDirs: [],
    categoryNames: {},
    quran: { enabled: false },
  };
  fs.writeFileSync(path.join(root, 'catalog.config.json'), JSON.stringify(config, null, 2));
  const data = path.join(root, 'data');
  const dir = path.join(data, 'الشيخ', 'الدروس');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'lesson-one.xml'),
    rss({ title: 'عنوان القناة الكامل | الشيخ التجريبي', cover: 'http://cdn.example.com/cover.jpg?v=1', items: [{ duration: '10:00' }, { duration: '500' }] })
  );
  fs.writeFileSync(
    path.join(dir, 'lesson-two.xml'),
    rss({ title: 'الدرس الثاني', items: [{ duration: '1:00:00' }] })
  );
  return { root, data, dir };
}

function runBuild(root, args) {
  const res = spawnSync(process.execPath, [path.join(root, 'scripts', 'build-catalog.mjs'), ...args], { cwd: root, encoding: 'utf8' });
  return res;
}

function readJson(root, name) {
  return JSON.parse(fs.readFileSync(path.join(root, name), 'utf8'));
}

function findPlaylist(node, id) {
  if (!node || typeof node !== 'object') return null;
  if (node.type === 'playlist' && node.id === id) return node;
  for (const c of node.children || []) {
    const f = findPlaylist(c, id);
    if (f) return f;
  }
  return null;
}

const ID1 = 'الشيخ/الدروس/lesson-one.xml';
const ID2 = 'الشيخ/الدروس/lesson-two.xml';

// ---------- دوال نقية ----------

test('parseArgs: الخيارات الصحيحة والأخطاء', () => {
  assert.deepEqual(parseArgs([]), { help: false, fresh: false, sourceDir: null, concurrency: 8 });
  assert.deepEqual(parseArgs(['--fresh', '--source', 'dir', '--concurrency', '3']), { help: false, fresh: true, sourceDir: 'dir', concurrency: 3 });
  assert.deepEqual(parseArgs(['--source=dir', '--concurrency=99']), { help: false, fresh: false, sourceDir: 'dir', concurrency: 16 });
  assert.equal(parseArgs(['--help']).help, true);
  assert.equal(parseArgs(['-h']).help, true);
  assert.throws(() => parseArgs(['--bogus']), /غير معروف/);
  assert.throws(() => parseArgs(['--source']), /يحتاج قيمة/);
  assert.throws(() => parseArgs(['--source', '--fresh']), /يحتاج قيمة/);
  assert.throws(() => parseArgs(['--concurrency', 'abc']), /غير صالحة/);
  assert.throws(() => parseArgs(['--concurrency', '0']), /غير صالحة/);
  assert.throws(() => parseArgs(['--concurrency', '2.5']), /غير صالحة/);
  assert.throws(() => parseArgs(['extra']), /غير متوقع/);
});

test('validateConfig: يرفض الإعدادات الناقصة برسائل واضحة', () => {
  const good = { repo: 'a/b', branch: 'main', sourceUrl: 'https://x', personalities: ['s'], quran: { enabled: false } };
  assert.equal(validateConfig(good), good);
  assert.throws(() => validateConfig(null), /غير صالح/);
  assert.throws(() => validateConfig({ ...good, repo: '' }), /repo/);
  assert.throws(() => validateConfig({ ...good, repo: 'bad repo' }), /owner\/name/);
  assert.throws(() => validateConfig({ ...good, personalities: [] }), /personalities/);
  assert.throws(() => validateConfig({ ...good, personalities: ['*'] }), /excludeDirs/);
  assert.equal(validateConfig({ ...good, personalities: ['*'], excludeDirs: [] }).personalities[0], '*');
  assert.throws(() => validateConfig({ ...good, quran: { enabled: true } }), /opmlPath/);
});

test('decodeEntities و fromCodePointSafe: كيانات XML ورموز غير صالحة', () => {
  assert.equal(decodeEntities('a &amp; b &lt;c&gt; &quot;d&quot; &apos;e&apos;'), 'a & b <c> "d" \'e\'');
  assert.equal(decodeEntities('&#65;&#x62;&#x645;'), 'Abم');
  assert.equal(decodeEntities('<![CDATA[<b>نص</b> & كيان]]>'), '<b>نص</b> & كيان');
  assert.equal(decodeEntities('x&#x110000;y&#0;z&#55296;w'), 'xyzw');
  assert.equal(fromCodePointSafe(0x1f600), '😀');
  assert.equal(fromCodePointSafe(-1), '');
  assert.equal(decodeXmlText('<b>عنوان</b> &amp;  نص\n جديد'), 'عنوان & نص جديد');
});

test('parseFeedXml: خلاصة صحيحة، وحماية من HTML/الخلاصة الفارغة', () => {
  const parsed = parseFeedXml(rss({ title: 'قناة | الشيخ', cover: 'http://img/x.jpg', items: [{ duration: '10:00' }, { duration: '500' }] }));
  assert.equal(parsed.fullTitle, 'قناة | الشيخ');
  assert.equal(parsed.cover, 'https://img/x.jpg');
  assert.equal(parsed.episodeCount, 2);
  assert.equal(parsed.durationSec, 1100);
  assert.deepEqual(parsed.titles, ['حلقة', 'حلقة']);

  assert.throws(() => parseFeedXml('<!DOCTYPE html><html><body>502 Bad Gateway</body></html>'), /RSS/);
  assert.throws(() => parseFeedXml('{"message":"rate limited"}'), /RSS/);
  assert.throws(() => parseFeedXml('<rss version="2.0"><channel><title>x</title></channel></rss>'), /لا توجد حلقات/);
  assert.throws(() => parseFeedXml(''), /RSS/);
});

test('parseFeedXml: يستخرج عناوين الحلقات ويتجاهل ما بلا رابط صوت كما في rss.js', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd"><channel><title>قناة</title>
<item><title>الأولى &amp; المهمة</title><enclosure url="https://x/a.mp3"/><itunes:duration>10:00</itunes:duration></item>
<item><title>بلا رابط صوت</title><itunes:duration>5:00</itunes:duration></item>
<item><enclosure url="/rel/b.mp3"/><itunes:duration>30</itunes:duration></item>
<item><itunes:title>من itunes</itunes:title><media:content url="http://x/c.mp3"/><itunes:duration>1:00</itunes:duration></item>
</channel></rss>`;
  const parsed = parseFeedXml(xml);
  assert.equal(parsed.episodeCount, 3);
  assert.equal(parsed.durationSec, 690);
  assert.deepEqual(parsed.titles, ['الأولى & المهمة', 'الحلقة 2', 'من itunes']);
});

test('parseDurationToSeconds / cleanTitle / filenameFallback / upgradeHttp / quranReaderName', () => {
  assert.equal(parseDurationToSeconds('10:00'), 600);
  assert.equal(parseDurationToSeconds('1:02:03'), 3723);
  assert.equal(parseDurationToSeconds('500'), 500);
  assert.equal(parseDurationToSeconds('12.4'), 12);
  assert.equal(parseDurationToSeconds('abc'), 0);
  assert.equal(parseDurationToSeconds(null), 0);

  assert.equal(cleanTitle('عنوان | الشيخ', 'ملف'), 'عنوان');
  assert.equal(cleanTitle('', 'ملف'), 'ملف');
  assert.equal(cleanTitle('<b>عنوان</b>', 'ملف'), 'عنوان');
  assert.equal(filenameFallback('a/b/lesson-391.xml'), 'lesson 391');
  assert.equal(upgradeHttp('http://x/y.mp3'), 'https://x/y.mp3');
  assert.equal(upgradeHttp('https://x/y.mp3'), 'https://x/y.mp3');
  assert.equal(upgradeHttp(''), null);
  assert.equal(quranReaderName('القارئ فلان - رواية حفص عن عاصم'), 'القارئ فلان');
});

test('parseOpmlOutlines: يستخرج روابط XML فقط', () => {
  const opml = `<opml><body>
    <outline text="القارئ الأول" type="rss" xmlurl="https://a.example/one.rss" htmlurl="https://a.example" />
    <outline text="بدون رابط" />
    <outline text="نوع آخر" type="link" xmlurl="https://a.example/skip" />
    <outline text="الثاني" xmlUrl="https://b.example/two.rss" />
  </body></opml>`;
  assert.deepEqual(parseOpmlOutlines(opml), [
    { title: 'القارئ الأول', feedUrl: 'https://a.example/one.rss', htmlUrl: 'https://a.example' },
    { title: 'الثاني', feedUrl: 'https://b.example/two.rss', htmlUrl: '' },
  ]);
});

test('collectOldCatalog و comparableCore: التطبيع وتجاهل بصمة الشجرة', () => {
  const old = {
    version: 1,
    source: { repo: 'a/b', treeSha: 'old-tree', opmlSha: 'old-opml' },
    personalities: [{ type: 'personality', children: [{ type: 'category', children: [{ type: 'playlist', kind: 'feed', id: 'f.xml', title: 'عنوان', cover: null, sha: 'a'.repeat(40), episodeCount: 3, durationSec: 90 }] }] }],
    quran: { type: 'quran', children: [{ type: 'playlist', kind: 'quran', id: 'quran:x', feedUrl: 'https://q/x.rss', title: 'قارئ', etag: '"e"' }] },
  };
  const { feeds, quranFeeds } = collectOldCatalog(old);
  assert.deepEqual(feeds.get('f.xml'), { sourcePath: 'f.xml', sha: 'a'.repeat(40), fullTitle: 'عنوان', cover: null, episodeCount: 3, durationSec: 90 });
  assert.equal(quranFeeds.get('https://q/x.rss').title, 'قارئ');
  assert.equal(collectOldCatalog(null).feeds.size, 0);
  assert.equal(collectOldCatalog({ version: 2 }).feeds.size, 0);

  const a = { version: 1, source: { repo: 'a/b', treeSha: 'x', opmlSha: 'y' }, stats: { n: 1 }, personalities: [], quran: null };
  const b = JSON.parse(JSON.stringify(a));
  b.source.treeSha = 'other';
  b.source.opmlSha = 'other2';
  assert.equal(JSON.stringify(comparableCore(a)), JSON.stringify(comparableCore(b)));
  b.stats.n = 2;
  assert.notEqual(JSON.stringify(comparableCore(a)), JSON.stringify(comparableCore(b)));
});

// ---------- تكامل: بناء كامل ثم تحديث تدريجي ----------

test('بناء أولي ثم إعادة تشغيل بدون تغيير: الناتج مطابق تمامًا والعنوان لا يعود لاسم الملف', () => {
  const fx = makeFixture();
  try {
    let r = runBuild(fx.root, ['--source', fx.data]);
    assert.equal(r.status, 0, r.stderr);
    const firstBytes = fs.readFileSync(path.join(fx.root, 'catalog.json'), 'utf8');
    const cat = JSON.parse(firstBytes);
    const p1 = findPlaylist(cat.personalities[0], ID1);
    const p2 = findPlaylist(cat.personalities[0], ID2);
    assert.equal(p1.title, 'عنوان القناة الكامل');
    assert.equal(p1.cover, 'https://cdn.example.com/cover.jpg?v=1');
    assert.equal(p1.episodeCount, 2);
    assert.equal(p1.durationSec, 1100);
    assert.match(p1.sha, /^[0-9a-f]{40}$/);
    assert.equal(p1.sha, crypto.createHash('sha1').update(`blob ${Buffer.byteLength(rss({ title: 'عنوان القناة الكامل | الشيخ التجريبي', cover: 'http://cdn.example.com/cover.jpg?v=1', items: [{ duration: '10:00' }, { duration: '500' }] }))}\0`).update(rss({ title: 'عنوان القناة الكامل | الشيخ التجريبي', cover: 'http://cdn.example.com/cover.jpg?v=1', items: [{ duration: '10:00' }, { duration: '500' }] })).digest('hex'));
    assert.equal(p2.title, 'الدرس الثاني');
    assert.equal(p2.cover, null);
    assert.deepEqual(cat.stats, { personalities: 1, personalityPlaylists: 2, personalityEpisodes: 3, personalityDurationSec: 4700, quranReaders: 0, quranSurahs: 0 });
    assert.equal(cat.source.treeSha.startsWith('local:'), true);
    assert.equal(cat.generatedAt, readJson(fx.root, 'sync-report.json').catalogGeneratedAt);

    const firstIdxBytes = fs.readFileSync(path.join(fx.root, 'search-index.json'), 'utf8');
    const sIdx = JSON.parse(firstIdxBytes);
    assert.equal(sIdx.version, 1);
    assert.equal(sIdx.generatedAt, cat.generatedAt);
    assert.deepEqual(sIdx.tracks, { [ID1]: ['حلقة', 'حلقة'], [ID2]: ['حلقة'] });
    assert.deepEqual(readJson(fx.root, 'sync-report.json').searchIndex, { updated: true, generatedAt: sIdx.generatedAt, tracks: 2, titles: 3 });

    r = runBuild(fx.root, ['--source', fx.data]);
    assert.equal(r.status, 0, r.stderr);
    const secondBytes = fs.readFileSync(path.join(fx.root, 'catalog.json'), 'utf8');
    assert.equal(secondBytes, firstBytes, 'الإعادة التدريجية يجب أن تكون مطابقة (idempotent)');
    assert.equal(fs.readFileSync(path.join(fx.root, 'search-index.json'), 'utf8'), firstIdxBytes, 'فهرس البحث يجب أن يكون مطابقًا (idempotent)');
    const report = readJson(fx.root, 'sync-report.json');
    assert.equal(report.changed, false);
    assert.equal(report.searchIndex.updated, false);
    assert.equal(report.searchIndex.generatedAt, sIdx.generatedAt);
    assert.deepEqual(report.added, []);
    assert.deepEqual(report.updated, []);
    assert.deepEqual(report.removed, []);
    assert.deepEqual(report.failed, []);
  } finally {
    fs.rmSync(fx.root, { recursive: true, force: true });
  }
});

test('تغيير خلاصة واحدة: يتغير ملف واحد فقط ويُحفظ العنوان من إعادة الاستخدام', () => {
  const fx = makeFixture();
  try {
    assert.equal(runBuild(fx.root, ['--source', fx.data]).status, 0);
    fs.writeFileSync(
      path.join(fx.dir, 'lesson-one.xml'),
      rss({ title: 'عنوان القناة الكامل | الشيخ التجريبي', cover: 'http://cdn.example.com/cover.jpg?v=2', items: [{ duration: '10:00' }, { duration: '500' }, { duration: '1:00' }] })
    );
    const r = runBuild(fx.root, ['--source', fx.data]);
    assert.equal(r.status, 0, r.stderr);
    const cat = readJson(fx.root, 'catalog.json');
    const p1 = findPlaylist(cat.personalities[0], ID1);
    const p2 = findPlaylist(cat.personalities[0], ID2);
    assert.equal(p1.episodeCount, 3);
    assert.equal(p1.durationSec, 1160);
    assert.equal(p1.cover, 'https://cdn.example.com/cover.jpg?v=2');
    assert.equal(p1.title, 'عنوان القناة الكامل');
    assert.equal(p2.title, 'الدرس الثاني');
    assert.deepEqual(readJson(fx.root, 'search-index.json').tracks, { [ID1]: ['حلقة', 'حلقة', 'حلقة'], [ID2]: ['حلقة'] });
    const report = readJson(fx.root, 'sync-report.json');
    assert.equal(report.changed, true);
    assert.equal(report.searchIndex.updated, true);
    assert.equal(report.searchIndex.titles, 4);
    assert.deepEqual(report.updated, [ID1]);
    assert.deepEqual(report.added, []);
    assert.deepEqual(report.removed, []);
    assert.equal(cat.stats.personalityEpisodes, 4);
  } finally {
    fs.rmSync(fx.root, { recursive: true, force: true });
  }
});

test('فشل تحديث خلاصة قائمة: يحتفظ بالنسخة القديمة وببصمتها ثم يتعافى في التشغيل التالي', () => {
  const fx = makeFixture();
  try {
    assert.equal(runBuild(fx.root, ['--source', fx.data]).status, 0);
    const before = readJson(fx.root, 'catalog.json');
    const beforeP1 = findPlaylist(before.personalities[0], ID1);

    // الخادم يعيد صفحة HTML بدل RSS
    fs.writeFileSync(path.join(fx.dir, 'lesson-one.xml'), '<!DOCTYPE html><html><body>502 Bad Gateway</body></html>');
    let r = runBuild(fx.root, ['--source', fx.data]);
    assert.equal(r.status, 0, r.stderr);
    let cat = readJson(fx.root, 'catalog.json');
    assert.equal(cat.generatedAt, before.generatedAt);
    let p1 = findPlaylist(cat.personalities[0], ID1);
    assert.equal(p1.episodeCount, beforeP1.episodeCount);
    assert.equal(p1.title, beforeP1.title);
    assert.equal(p1.sha, beforeP1.sha, 'يجب الاحتفاظ ببصمة القديمة حتى لا تُعتبر النسخة البائتة محدثة');
    let report = readJson(fx.root, 'sync-report.json');
    assert.equal(report.changed, false);
    assert.deepEqual(report.failed.map((f) => f.path), [ID1]);
    assert.deepEqual(readJson(fx.root, 'search-index.json').tracks[ID1], ['حلقة', 'حلقة'], 'تبقى العناوين القديمة عند فشل التحديث');
    assert.equal(report.searchIndex.updated, false);

    // عودة الخلاصة بمحتوى جديد
    fs.writeFileSync(
      path.join(fx.dir, 'lesson-one.xml'),
      rss({ title: 'عنوان القناة الكامل | الشيخ التجريبي', items: [{ duration: '10:00' }, { duration: '500' }, { duration: '60' }, { duration: '60' }] })
    );
    r = runBuild(fx.root, ['--source', fx.data]);
    assert.equal(r.status, 0, r.stderr);
    cat = readJson(fx.root, 'catalog.json');
    p1 = findPlaylist(cat.personalities[0], ID1);
    assert.equal(p1.episodeCount, 4);
    assert.equal(p1.title, 'عنوان القناة الكامل');
    report = readJson(fx.root, 'sync-report.json');
    assert.equal(report.changed, true);
    assert.deepEqual(report.updated, [ID1]);
    assert.deepEqual(report.failed, []);
    assert.notEqual(p1.sha, beforeP1.sha);
    assert.deepEqual(readJson(fx.root, 'search-index.json').tracks[ID1], ['حلقة', 'حلقة', 'حلقة', 'حلقة']);
  } finally {
    fs.rmSync(fx.root, { recursive: true, force: true });
  }
});

test('ملف XML جديد غير صالح يفشل البناء دون كتابة الكتالوج', () => {
  const fx = makeFixture();
  try {
    assert.equal(runBuild(fx.root, ['--source', fx.data]).status, 0);
    const before = fs.readFileSync(path.join(fx.root, 'catalog.json'), 'utf8');
    fs.writeFileSync(path.join(fx.dir, 'broken.xml'), '<html>not a feed</html>');
    const r = runBuild(fx.root, ['--source', fx.data]);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /فشل جلب/);
    assert.equal(fs.readFileSync(path.join(fx.root, 'catalog.json'), 'utf8'), before);
  } finally {
    fs.rmSync(fx.root, { recursive: true, force: true });
  }
});

test('حذف خلاصة وإضافتها: التقارير مرتبة وحسابات الإجماليات صحيحة', () => {
  const fx = makeFixture();
  try {
    assert.equal(runBuild(fx.root, ['--source', fx.data]).status, 0);
    fs.unlinkSync(path.join(fx.dir, 'lesson-two.xml'));
    fs.writeFileSync(path.join(fx.dir, 'z-new.xml'), rss({ title: 'جديد', items: [{ duration: '30' }] }));
    fs.writeFileSync(path.join(fx.dir, 'a-new.xml'), rss({ title: 'أحدث', items: [{ duration: '40' }] }));
    const r = runBuild(fx.root, ['--source', fx.data]);
    assert.equal(r.status, 0, r.stderr);
    const report = readJson(fx.root, 'sync-report.json');
    assert.deepEqual(report.added, ['الشيخ/الدروس/a-new.xml', 'الشيخ/الدروس/z-new.xml']);
    assert.deepEqual(report.removed, [ID2]);
    assert.deepEqual(report.updated, []);
    const cat = readJson(fx.root, 'catalog.json');
    assert.equal(cat.stats.personalityPlaylists, 3);
    assert.equal(cat.stats.personalityEpisodes, 4);
    assert.equal(findPlaylist(cat.personalities[0], ID2), null);
    assert.equal(findPlaylist(cat.personalities[0], 'الشيخ/الدروس/z-new.xml').title, 'جديد');
    assert.equal(findPlaylist(cat.personalities[0], 'الشيخ/الدروس/a-new.xml').title, 'أحدث');
    const sTracks = readJson(fx.root, 'search-index.json').tracks;
    assert.deepEqual(Object.keys(sTracks).sort(), [ID1, 'الشيخ/الدروس/a-new.xml', 'الشيخ/الدروس/z-new.xml'].sort());
    assert.equal(sTracks[ID2], undefined);
  } finally {
    fs.rmSync(fx.root, { recursive: true, force: true });
  }
});

test('تغيّر source.treeSha وحده لا يُعد تغييرًا في المحتوى', () => {
  const fx = makeFixture();
  try {
    assert.equal(runBuild(fx.root, ['--source', fx.data]).status, 0);
    const catPath = path.join(fx.root, 'catalog.json');
    const cat = JSON.parse(fs.readFileSync(catPath, 'utf8'));
    cat.source.treeSha = '0'.repeat(40);
    cat.source.opmlSha = '1'.repeat(40);
    const mutated = JSON.stringify(cat, null, 2) + '\n';
    fs.writeFileSync(catPath, mutated);
    const r = runBuild(fx.root, ['--source', fx.data]);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(fs.readFileSync(catPath, 'utf8'), mutated);
    assert.equal(readJson(fx.root, 'sync-report.json').changed, false);
  } finally {
    fs.rmSync(fx.root, { recursive: true, force: true });
  }
});

test('فقدان search-index.json: يُعاد توليده دون اعتبار الكتالوج متغيّرًا ودون إعادة تنزيل الخلاصات', () => {
  const fx = makeFixture();
  try {
    assert.equal(runBuild(fx.root, ['--source', fx.data]).status, 0);
    const catBytes = fs.readFileSync(path.join(fx.root, 'catalog.json'), 'utf8');
    const idx = readJson(fx.root, 'search-index.json');
    fs.unlinkSync(path.join(fx.root, 'search-index.json'));
    const r = runBuild(fx.root, ['--source', fx.data]);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(fs.readFileSync(path.join(fx.root, 'catalog.json'), 'utf8'), catBytes);
    const report = readJson(fx.root, 'sync-report.json');
    assert.equal(report.changed, false);
    assert.equal(report.searchIndex.updated, true);
    assert.deepEqual(readJson(fx.root, 'search-index.json').tracks, idx.tracks);
  } finally {
    fs.rmSync(fx.root, { recursive: true, force: true });
  }
});

test('سطر الأوامر: --help والإعدادات غير الصالحة', () => {
  const fx = makeFixture();
  try {
    let r = runBuild(fx.root, ['--help']);
    assert.equal(r.status, 0);
    assert.match(r.stdout, /الاستخدام/);
    r = runBuild(fx.root, ['--nope']);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /غير معروف/);
    r = runBuild(fx.root, ['--concurrency', 'x']);
    assert.equal(r.status, 2);
    r = runBuild(fx.root, ['--source']);
    assert.equal(r.status, 2);

    fs.writeFileSync(path.join(fx.root, 'catalog.config.json'), JSON.stringify({ repo: 'example/data', branch: 'main', sourceUrl: 'https://x' }));
    r = runBuild(fx.root, ['--source', fx.data]);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /personalities/);
    assert.equal(fs.existsSync(path.join(fx.root, 'catalog.json')), false);
  } finally {
    fs.rmSync(fx.root, { recursive: true, force: true });
  }
});

test('إعداد personalities: ["*"] مع excludeDirs يشمل المجلدات غير المستثناة', () => {
  const fx = makeFixture();
  try {
    const cfg = readJson(fx.root, 'catalog.config.json');
    cfg.personalities = ['*'];
    cfg.excludeDirs = ['مستثنى'];
    fs.writeFileSync(path.join(fx.root, 'catalog.config.json'), JSON.stringify(cfg, null, 2));
    fs.mkdirSync(path.join(fx.data, 'مستثنى'), { recursive: true });
    fs.writeFileSync(path.join(fx.data, 'مستثنى', 'x.xml'), rss({ title: 'x', items: [{ duration: '5' }] }));
    const r = runBuild(fx.root, ['--source', fx.data]);
    assert.equal(r.status, 0, r.stderr);
    const cat = readJson(fx.root, 'catalog.json');
    assert.equal(cat.stats.personalities, 1);
    assert.equal(cat.stats.personalityPlaylists, 2);
  } finally {
    fs.rmSync(fx.root, { recursive: true, force: true });
  }
});

test('naturalTitleKey: ترتيب المواسم والأجزاء والأرقام ترتيبًا طبيعيًا', () => {
  const titles = ['بيوت منورة - الموسم الثالث', 'بيوت منورة - الموسم الأول', 'بيوت منورة - الموسم العاشر', 'بيوت منورة - الموسم الثاني'];
  const sorted = titles.slice().sort((a, b) => naturalTitleKey(a).localeCompare(naturalTitleKey(b), 'ar'));
  assert.deepEqual(sorted, ['بيوت منورة - الموسم الأول', 'بيوت منورة - الموسم الثاني', 'بيوت منورة - الموسم الثالث', 'بيوت منورة - الموسم العاشر']);
  assert.ok(naturalTitleKey('الجزء الثاني') < naturalTitleKey('الجزء الحادي عشر'));
  assert.ok(naturalTitleKey('حلقة 2') < naturalTitleKey('حلقة 10'));
  assert.equal(naturalTitleKey(''), '');
});
