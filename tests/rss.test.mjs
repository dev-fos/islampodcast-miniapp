// اختبارات دوال rss.js النقية (التي لا تحتاج DOMParser).
import { test } from 'node:test';
import assert from 'node:assert/strict';

await import('../rss.js');
const { parseDuration, normalizeUrl, isHttpUrl, parseFeed } = globalThis.IslamRss || {};

test('rss.js يُسجّل واجهته على globalThis', () => {
  assert.equal(typeof parseDuration, 'function');
  assert.equal(typeof normalizeUrl, 'function');
  assert.equal(typeof isHttpUrl, 'function');
  assert.equal(typeof parseFeed, 'function');
});

test('parseDuration: صيغ المدة الشائعة', () => {
  assert.equal(parseDuration('10:00'), 600);
  assert.equal(parseDuration('1:02:03'), 3723);
  assert.equal(parseDuration('500'), 500);
  assert.equal(parseDuration('12.6'), 13);
  assert.equal(parseDuration(' 07:30 '), 450);
  assert.equal(parseDuration('abc'), 0);
  assert.equal(parseDuration(''), 0);
  assert.equal(parseDuration(null), 0);
  assert.equal(parseDuration(undefined), 0);
});

test('parseDuration: صيغة ISO 8601 (بودكاست Atom)', () => {
  assert.equal(parseDuration('PT1H2M3S'), 3723);
  assert.equal(parseDuration('PT45M'), 2700);
  assert.equal(parseDuration('PT1H'), 3600);
  assert.equal(parseDuration('P1DT2H'), 93600);
  assert.equal(parseDuration('PT30.5S'), 31);
  assert.equal(parseDuration('P'), 0);
  assert.equal(parseDuration('PT'), 0);
});

test('normalizeUrl: ترقية http إلى https فقط (بلا حساسية لحالة الأحرف)', () => {
  assert.equal(normalizeUrl('http://example.com/a.mp3'), 'https://example.com/a.mp3');
  assert.equal(normalizeUrl('HTTP://Example.com/a.mp3'), 'https://Example.com/a.mp3');
  assert.equal(normalizeUrl('https://example.com/a.mp3'), 'https://example.com/a.mp3');
  assert.equal(normalizeUrl('  http://example.com/a.mp3  '), 'https://example.com/a.mp3');
  assert.equal(normalizeUrl(''), '');
  assert.equal(normalizeUrl(null), '');
  assert.equal(normalizeUrl('javascript:alert(1)'), 'javascript:alert(1)');
  assert.equal(normalizeUrl('/media/a.mp3'), '/media/a.mp3');
  assert.equal(normalizeUrl('a.mp3', 'https://example.com/feed/rss.xml'), 'https://example.com/feed/a.mp3');
});

test('isHttpUrl: قائمة سماح http/https فقط', () => {
  assert.equal(isHttpUrl('https://example.com/a.mp3'), true);
  assert.equal(isHttpUrl('http://example.com/a.mp3'), true);
  assert.equal(isHttpUrl(' javascript:alert(1) '), false);
  assert.equal(isHttpUrl('data:audio/mpeg;base64,AAAA'), false);
  assert.equal(isHttpUrl('/media/a.mp3'), false);
  assert.equal(isHttpUrl('//cdn.example.com/a.mp3'), false);
  assert.equal(isHttpUrl(''), false);
  assert.equal(isHttpUrl(null), false);
});

test('parseFeed: مدخلات فارغة ترمي خطأ واضحًا قبل الوصول إلى DOMParser', () => {
  assert.throws(() => parseFeed(''), /فارغ/);
  assert.throws(() => parseFeed(null), /فارغ/);
});
