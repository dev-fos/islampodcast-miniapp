// اختبارات عقد «الاستماع دون اتصال»: تتحقق من ثوابت التخزين والواجهة والرسائل والأمان في الملفات المنشورة.
// (سلوك المتصفح الكامل — Cache Storage وblob: — يُختبر في اختبار Playwright الخارجي islam-offline.mjs.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const js = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');

function fnBody(src, startMarker, endMarker) {
  const start = src.indexOf(startMarker);
  assert.ok(start >= 0, 'لم يُعثر على ' + startMarker);
  const end = src.indexOf(endMarker, start + startMarker.length);
  assert.ok(end > start, 'لم يُعثر على نهاية ' + startMarker);
  return src.slice(start, end);
}

test('offline-cache: أيقونات SVG وقسم الإعدادات وعناصر ورقة المشغّل في index.html', () => {
  for (const id of ['i-offline', 'i-check', 'i-trash']) {
    assert.match(html, new RegExp('<symbol id="' + id + '" viewBox="0 0 24 24">'), 'رمز مفقود: ' + id);
  }
  for (const id of ['sheetOfflineBtn', 'sheetOfflineLabel', 'offlineTitle', 'offlineSummary', 'offlineList', 'offlineClearAll']) {
    assert.match(html, new RegExp('id="' + id + '"'), 'عنصر مفقود: ' + id);
  }
  // قسم «الاستماع دون اتصال» يسبق قسم الإحصاءات داخل ورقة الإعدادات
  const iOffline = html.indexOf('id="offlineTitle"');
  const iStats = html.indexOf('class="stats-section"');
  assert.ok(iOffline > 0 && iStats > iOffline, 'قسم الاستماع دون اتصال يجب أن يسبق قسم الإحصاءات');
  // زر التأكيد يبدأ مخفيًا
  assert.match(html, /id="offlineClearAll"[^>]*hidden/);
  // CSP يسمح بتشغيل blob: في <audio> وبلا eval
  const csp = (html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/) || [])[1] || '';
  assert.match(csp, /media-src 'self' https: http: blob:/);
  assert.doesNotMatch(csp, /unsafe-eval/);
});

test('offline-cache: ثوابت التخزين والجلب الآمن في app.js', () => {
  assert.ok(js.includes("var OFFLINE_CACHE = 'islampodcast-audio-v1'"));
  assert.ok(js.includes("var OFFLINE_KEY = 'islampodcast_offline_v1'"));
  assert.ok(js.includes('var MAX_OFFLINE = 1000'));
  assert.ok(js.includes('var OFFLINE_IDLE_MS = 60000'));
  // الجلب بلا كوكيز ومع CORS صريح
  const fetchFn = fnBody(js, 'function fetchAudioBlob(', 'function offlineSaveItem(');
  assert.ok(fetchFn.includes("mode: 'cors'"));
  assert.ok(fetchFn.includes("credentials: 'omit'"));
  assert.ok(fetchFn.includes('AbortController'));
  assert.ok(fetchFn.includes('res.ok'));
  assert.ok(js.includes('cache.put(url, new Response(blob, {'));
});

test('offline-cache: كل حالات الخطأ لها رسالة عربية واضحة', () => {
  const errFn = fnBody(js, 'function offlineErrorMessage(', 'function fetchAudioBlob(');
  const expected = [
    'الحفظ للاستماع دون اتصال غير مدعوم في هذا المتصفح',
    'لا يوجد رابط صوتي لهذا الملف',
    'هذا الملف قيد الحفظ بالفعل',
    'بلغت الحد الأقصى لعدد الملفات المحفوظة',
    'تعذّر حفظ الملف — الخادم ردّ بخطأ',
    'انتهت مهلة حفظ الملف — تحقّق من اتصالك',
    'المساحة المتاحة على الجهاز لا تكفي لحفظ الملف',
    'الملف الصوتي فارغ — لم يُحفظ',
    'أُلغي حفظ الملف',
    'تعذّر حفظ الملف للاستماع دون اتصال؛ قد لا يسمح الخادم بذلك أو تحقّق من اتصالك'
  ];
  for (const msg of expected) assert.ok(errFn.includes(msg), 'رسالة مفقودة: ' + msg);
  // QuotaExceededError وAbortError يُصنَّفان صحيحًا
  const reasonFn = fnBody(js, 'function offlineReasonFromError(', 'function offlineErrorMessage(');
  assert.ok(reasonFn.includes('/quota/i.test(name)'));
  assert.ok(reasonFn.includes('quota'));
  const fetchFn = fnBody(js, 'function fetchAudioBlob(', 'function offlineSaveItem(');
  assert.ok(fetchFn.includes("err.name === 'AbortError'"));
  assert.ok(fetchFn.includes("offlineReason = timedOut ? 'timeout' : 'aborted'"));
  assert.ok(fetchFn.includes("en.offlineReason = 'cors'"));
});

test('offline-cache: الملفات المحفوظة محلية فقط ولا تُرفع إلى التخزين السحابي', () => {
  const cloudSave = fnBody(js, 'async function cloudSaveNow()', 'function applyCloudUpdateInPlace');
  assert.ok(cloudSave.includes('v: 2'));
  assert.doesNotMatch(cloudSave, /offline/i, 'حمولة السحابة يجب ألا تحمل أي حقل للاستماع دون اتصال');
  // لا يُستخدم window.confirm في حذف الكل (تأكيد خطوتين داخل الزر)
  assert.doesNotMatch(js, /window\.confirm|\bconfirm\(/);
  assert.ok(js.includes('state.offlineClearArmed ? \'تأكيد الحذف؟\' : \'حذف الكل\''));
  // موضع إلغاء الحفظ الجاري يبطله ولا يكتب بعده
  assert.ok(js.includes('if ((opts.isCancelled && opts.isCancelled()) || state.offlineEpoch !== epoch)'));
});

test('offline-cache: التشغيل من الكاش عبر blob: مع تحرير الروابط والعودة للشبكة', () => {
  assert.ok(js.includes('function revokeOfflinePlayUrl()'));
  assert.ok(js.includes('function setAudioSource(src, datasetSrc)'));
  assert.ok(js.includes('URL.revokeObjectURL'));
  assert.ok(js.includes('URL.createObjectURL(blob)'));
  const playFn = fnBody(js, 'function playIndex(i, startAt)', 'function attemptPlay(');
  assert.ok(playFn.includes('isOfflineCached(item.url)'));
  assert.ok(playFn.includes('offlineGetBlob(item.url)'));
  assert.ok(playFn.includes('seq !== state.playSeq'));
  assert.ok(playFn.includes('setAudioSource(blobUrl, item.url)'));
  // إغلاق الملف يحرّر رابط الكاش
  const stopFn = fnBody(js, 'function stopPlayback()', 'function markPlaybackError()');
  assert.ok(stopFn.includes('revokeOfflinePlayUrl()'));
  // فشل تشغيل النسخة المحفوظة يعود لرابط الشبكة قبل مسار http
  assert.ok(js.includes('state.offlinePlayUrl && audio.src === state.offlinePlayUrl'));
  // زر القائمة وحالاته
  assert.ok(js.includes('id="offlinePlaylistBtn"'));
  assert.ok(js.includes("text = 'إيقاف الحفظ ('"));
  assert.ok(js.includes("text = 'محفوظة دون اتصال'"));
  assert.ok(js.includes("text = 'إكمال الحفظ ('"));
  assert.ok(js.includes('class="ep-act ep-offline"'));
  assert.ok(js.includes('data-action="offline-episode"'));
  assert.ok(js.includes('data-action="offline-playlist"'));
});

test('offline-cache: أنماط CSS للأزرار والحالات وقسم الإعدادات', () => {
  for (const sel of ['.ep-offline', '.pl-offline-btn', '#sheetOfflineBtn', '.offline-section', '.offline-summary', '.offline-clear', '.offline-list', '.offline-item', '.offline-item-del']) {
    assert.ok(css.includes(sel), 'نمط مفقود: ' + sel);
  }
  assert.ok(css.includes('.offline-clear.is-danger'));
  assert.ok(css.includes('.pl-offline-btn[aria-pressed=\'true\']'));
});
