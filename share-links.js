/* ==========================================================================
   روابط المشاركة وstartapp المشتركة بين التطبيق والاختبارات (بدون DOM)
   - روابط المشاركة تفتح التطبيق داخل تيليجرام عبر بوت @islampodcast_bot
   - القيم المدعومة: اسم OPML (شخصية)، quran، quran_<قارئ>، pl_<sha>،
     وروابط الملفات: quran_<قارئ>_<فهرس> و pl_<sha>_<فهرس>
   ========================================================================== */
(function (root) {
  'use strict';

  var BOT_USERNAME = 'islampodcast_bot';
  var STARTAPP_RE = /^[A-Za-z0-9_-]{1,64}$/;
  var SHA_RE = /^[0-9a-f]{40}$/;
  var MAX_INDEX = 99999;

  function validStartapp(param) {
    param = String(param == null ? '' : param);
    return STARTAPP_RE.test(param);
  }

  // رابط يفتح التطبيق داخل تيليجرام مباشرة على القيمة المطلوبة
  function tmeStartapp(param) {
    return 'https://t.me/' + BOT_USERNAME + '?startapp=' + encodeURIComponent(String(param || ''));
  }

  // رابط مشاركة تيليجرام: يعرض اختيار المحادثة ويرسل رابط التطبيق مع نص اختياري
  function shareUrl(param, text) {
    var url = tmeStartapp(param);
    var out = 'https://t.me/share/url?url=' + encodeURIComponent(url);
    if (text) out += '&text=' + encodeURIComponent(String(text));
    return out;
  }

  // قيمة startapp لقائمة تشغيل: قرآن عبر quran_<مفتاح>، وقائمة feed عبر pl_<sha>
  function playlistParam(id, sha) {
    id = String(id || '');
    if (id.indexOf('quran:') === 0) {
      var key = id.slice(6);
      var p = key ? 'quran_' + key : '';
      return p && validStartapp(p) ? p : '';
    }
    sha = String(sha || '').toLowerCase();
    if (!SHA_RE.test(sha)) return '';
    return 'pl_' + sha;
  }

  // قيمة startapp لملف داخل قائمة: نلحق الفهرس بعد الشرطة السفلية
  function episodeParam(id, sha, index) {
    var base = playlistParam(id, sha);
    var i = Math.floor(Number(index));
    if (!base || !isFinite(i) || i < 0 || i > MAX_INDEX) return '';
    var p = base + '_' + i;
    return validStartapp(p) ? p : '';
  }

  // يحوّل قيمة startapp إلى مسار داخلي + حلقة مؤجلة إن وُجدت.
  // ctx: { personalityFolder(keyLower)->folder، readerSlug(keyLower)->slug،
  //        feedPlaylistByShaPrefix(shaLower)->playlistId }
  // يعيد { hash, episode: { key, index, title } | null } أو null لقيمة غير معروفة/غير صالحة.
  function resolveStartappParam(param, ctx) {
    ctx = ctx || {};
    var p = String(param == null ? '' : param).trim();
    if (!p || p === 'home') return { hash: '#/', episode: null };
    if (!validStartapp(p)) return null;
    if (p === 'quran') return { hash: '#/quran', episode: null };
    if (p === 'favorites') return { hash: '#/favorites', episode: null };
    if (p === 'about') return { hash: '#/about', episode: null };

    if (p.indexOf('quran_') === 0) {
      var rest = p.slice(6).toLowerCase();
      if (!rest) return null;
      var exact = ctx.readerSlug ? ctx.readerSlug(rest) : '';
      if (exact) return { hash: '#/quran/' + encodeURIComponent(exact), episode: null };
      // قد يكون آخر جزء رقم الفهرس، واسم القارئ نفسه قد يحوي شرطة سفلية (مثل a_jbr)
      var mq = /^(.*)_(\d{1,6})$/.exec(rest);
      if (!mq || !mq[1]) return null;
      var slug = ctx.readerSlug ? ctx.readerSlug(mq[1]) : '';
      if (!slug) return null;
      var qIndex = Number(mq[2]);
      return {
        hash: '#/quran/' + encodeURIComponent(slug),
        episode: { key: 'quran:' + slug, index: qIndex, title: '' }
      };
    }

    if (p.indexOf('pl_') === 0 || p.indexOf('playlist_') === 0) {
      var r = p.replace(/^(pl_|playlist_)/, '');
      var mf = /^([0-9a-fA-F]{6,40})(?:_(\d{1,6}))?$/.exec(r);
      if (!mf) return null;
      var id = ctx.feedPlaylistByShaPrefix ? ctx.feedPlaylistByShaPrefix(mf[1].toLowerCase()) : '';
      if (!id) return null;
      var ep = mf[2] != null ? { key: id, index: Number(mf[2]), title: '' } : null;
      return { hash: '#/playlist/' + encodeURIComponent(id), episode: ep };
    }

    // اسم ملف OPML مباشرة بدون بادئة (مثل othmanalkhamees أو BelWahinhya)
    var folder = ctx.personalityFolder ? ctx.personalityFolder(p.toLowerCase()) : '';
    if (folder) return { hash: '#/personality/' + encodeURIComponent(folder), episode: null };
    return null;
  }

  var api = {
    BOT_USERNAME: BOT_USERNAME,
    STARTAPP_RE: STARTAPP_RE,
    validStartapp: validStartapp,
    tmeStartapp: tmeStartapp,
    shareUrl: shareUrl,
    playlistParam: playlistParam,
    episodeParam: episodeParam,
    resolveStartappParam: resolveStartappParam
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.IslamShareLinks = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
