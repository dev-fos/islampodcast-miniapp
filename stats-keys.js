/* ==========================================================================
   مفاتيح الإحصاءات المشتركة بين التطبيق (المتصفح) وسكربت التجميع (Node)
   أسماء ثابتة ومختصرة تعمل داخل مسار Abacus دون تبعيات خارجية.
   ========================================================================== */
(function (root) {
  'use strict';

  function pad(str, len) {
    str = String(str);
    while (str.length < len) str = '0' + str;
    return str;
  }

  // بصمة مستقرة 64 بت (FNV-1a + خلط ثانٍ) بصيغة base36 — 14 حرفًا
  function hashKey(str) {
    var s = String(str == null ? '' : str);
    var h1 = 0x811c9dc5, h2 = 0x9e3779b9;
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
      h2 = Math.imul(h2 ^ c, 0x85ebca6b) >>> 0;
    }
    return pad(h1.toString(36), 7) + pad(h2.toString(36), 7);
  }

  function personalityKey(folder) {
    return 's_' + hashKey(String(folder || ''));
  }

  function playlistKey(id) {
    return 'p_' + hashKey(String(id || ''));
  }

  function fileKey(id, index) {
    var ix = Math.max(0, Math.floor(Number(index) || 0));
    return 'f_' + hashKey(String(id || '')) + '_' + ix;
  }

  // التوقيت المرجعي للتقارير اليومية/الأسبوعية/الشهرية: UTC+3 (توقيت مكة)
  var TZ_MS = 3 * 60 * 60 * 1000;
  var DAY_MS = 24 * 60 * 60 * 1000;

  function dayStamp(ts) {
    var d = new Date(Number(ts) + TZ_MS);
    return d.getUTCFullYear() + pad(d.getUTCMonth() + 1, 2) + pad(d.getUTCDate(), 2);
  }

  function monthStamp(ts) {
    var d = new Date(Number(ts) + TZ_MS);
    return d.getUTCFullYear() + pad(d.getUTCMonth() + 1, 2);
  }

  // بداية الأسبوع (الاثنين) بتوقيت UTC+3
  function weekStamp(ts) {
    var shifted = Number(ts) + TZ_MS;
    var dayStart = Math.floor(shifted / DAY_MS) * DAY_MS;
    var dow = new Date(dayStart).getUTCDay(); // 0 الأحد … 6 السبت
    var back = (dow + 6) % 7;
    return dayStamp(dayStart - back * DAY_MS - TZ_MS); // تاريخ الاثنين بتوقيت UTC+3
  }

  function periodKeys(ts) {
    ts = Number(ts) || Date.now();
    return {
      day: 'day_' + dayStamp(ts),
      week: 'week_' + weekStamp(ts),
      month: 'month_' + monthStamp(ts)
    };
  }

  var ONLINE_BUCKET_MS = 5 * 60 * 1000;
  var ONLINE_BUCKETS = 3; // آخر 15 دقيقة

  function onlineKey(ts) {
    var b = Math.floor((Number(ts) || Date.now()) / ONLINE_BUCKET_MS);
    return 'online_' + b.toString(36);
  }

  function onlineKeys(ts) {
    var b = Math.floor((Number(ts) || Date.now()) / ONLINE_BUCKET_MS);
    var out = [];
    for (var i = 0; i < ONLINE_BUCKETS; i++) out.push('online_' + (b - i).toString(36));
    return out;
  }

  var api = {
    hashKey: hashKey,
    personalityKey: personalityKey,
    playlistKey: playlistKey,
    fileKey: fileKey,
    dayStamp: dayStamp,
    monthStamp: monthStamp,
    weekStamp: weekStamp,
    periodKeys: periodKeys,
    onlineKey: onlineKey,
    onlineKeys: onlineKeys,
    ONLINE_BUCKET_MS: ONLINE_BUCKET_MS,
    ONLINE_BUCKETS: ONLINE_BUCKETS
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.IslamStatsKeys = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
