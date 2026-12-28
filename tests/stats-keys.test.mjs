// اختبارات مفاتيح الإحصاءات المشتركة بين التطبيق وسكربت التجميع.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../stats-keys.js';

const esm = globalThis.IslamStatsKeys;

test('stats-keys: التحميل عبر ESM يضيف الواجهة على globalThis', () => {
  assert.ok(esm && typeof esm.playlistKey === 'function');
  for (const k of ['hashKey', 'personalityKey', 'playlistKey', 'fileKey', 'dayStamp', 'monthStamp', 'weekStamp', 'periodKeys', 'onlineKey', 'onlineKeys']) {
    assert.equal(typeof esm[k], 'function', k);
  }
});

test('stats-keys: المفاتيح مستقرة وقصيرة وتتجنّب محارف المسار', () => {
  const h = esm.hashKey('personality/playlist.xml');
  assert.match(h, /^[0-9a-z]{14}$/);
  assert.equal(h, esm.hashKey('personality/playlist.xml'));
  assert.notEqual(h, esm.hashKey('personality/playlist2.xml'));
  assert.match(esm.personalityKey('الشخصية فلان'), /^s_[0-9a-z]{14}$/);
  assert.match(esm.playlistKey('quran:hafs'), /^p_[0-9a-z]{14}$/);
  assert.match(esm.fileKey('quran:hafs', 3), /^f_[0-9a-z]{14}_3$/);
  assert.equal(esm.fileKey('quran:hafs', -5), esm.fileKey('quran:hafs', 0));
  assert.equal(esm.fileKey('quran:hafs', 'x'), esm.fileKey('quran:hafs', 0));
  // مفاتيح مختلفة لنوعي الشخصية والقائمة رغم تطابق النص
  assert.notEqual(esm.personalityKey('abc'), esm.playlistKey('abc'));
  // لا مسافات ولا رموز تُشوّه مسار Abacus
  for (const k of [esm.personalityKey('a/b c'), esm.playlistKey('a/b c'), esm.fileKey('a/b c', 12)]) {
    assert.doesNotMatch(k, /[\s/?#%&]/);
  }
});

test('stats-keys: اليوم والشهر بتوقيت UTC+3', () => {
  // 2026-12-27 21:30 UTC = 2026-12-28 00:30 بتوقيت مكة
  const ts = Date.UTC(2026, 11, 27, 21, 30);
  assert.equal(esm.dayStamp(ts), '20261228');
  assert.equal(esm.monthStamp(ts), '202612');
  // قبل منتصف الليل بقليل بتوقيت مكة
  const before = Date.UTC(2026, 11, 27, 20, 59);
  assert.equal(esm.dayStamp(before), '20261227');
  // انتقال السنة
  assert.equal(esm.dayStamp(Date.UTC(2026, 11, 31, 21, 0)), '20270101');
  assert.equal(esm.monthStamp(Date.UTC(2026, 11, 31, 21, 0)), '202701');
});

test('stats-keys: بداية الأسبوع يوم الاثنين بتوقيت مكة', () => {
  // 2026-12-27 يوم الأحد → الأسبوع يبدأ 2026-12-21 (الاثنين)
  assert.equal(new Date(Date.UTC(2026, 11, 27)).getUTCDay(), 0);
  assert.equal(esm.weekStamp(Date.UTC(2026, 11, 27, 9, 0)), '20261221');
  // الاثنين نفسه يبدأ أسبوعًا جديدًا
  assert.equal(esm.weekStamp(Date.UTC(2026, 11, 28, 9, 0)), '20261228');
  // الأحد 23:30 بتوقيت مكة (20:30 UTC) لا يزال في أسبوع 21
  assert.equal(esm.weekStamp(Date.UTC(2026, 11, 27, 20, 30)), '20261221');
  // الاثنين 00:30 بتوقيت مكة (الأحد 21:30 UTC) ينتقل إلى أسبوع 28
  assert.equal(esm.weekStamp(Date.UTC(2026, 11, 27, 21, 30)), '20261228');
  // الثلاثاء 00:30 بتوقيت مكة يبقى في أسبوع 28
  assert.equal(esm.weekStamp(Date.UTC(2026, 11, 28, 21, 30)), '20261228');
  // الأحد 23:40 بتوقيت مكة
  assert.equal(esm.weekStamp(Date.UTC(2026, 11, 27, 20, 40)), '20261221');
});

test('stats-keys: periodKeys و onlineKeys', () => {
  const ts = Date.UTC(2026, 11, 27, 9, 0);
  assert.deepEqual(esm.periodKeys(ts), {
    day: 'day_20261227',
    week: 'week_20261221',
    month: 'month_202612',
  });
  const keys = esm.onlineKeys(ts);
  assert.equal(keys.length, 3);
  assert.equal(new Set(keys).size, 3);
  assert.equal(keys[0], esm.onlineKey(ts));
  assert.ok(keys.every((k) => /^online_[0-9a-z]+$/.test(k)));
  // نفس النافذة خلال 5 دقائق
  assert.equal(esm.onlineKey(ts), esm.onlineKey(ts + 4 * 60 * 1000));
  // نافذة تالية
  assert.notEqual(esm.onlineKey(ts), esm.onlineKey(ts + 5 * 60 * 1000));
  assert.equal(esm.ONLINE_BUCKET_MS, 5 * 60 * 1000);
  assert.equal(esm.ONLINE_BUCKETS, 3);
});
