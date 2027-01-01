/* ==========================================================================
   إسلام بودكاست — تطبيق الويب (بدون إطار عمل)
   كتالوج ثابت (catalog.json) + قراءة خلاصات XML/OPML عند الطلب + مشغّل صوتي واحد
   ========================================================================== */
(function () {
  'use strict';

  window.IslamBooted = true;

  var TG = (window.Telegram && window.Telegram.WebApp) ? window.Telegram.WebApp : null;

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  var view = $('#view');
  var app = $('#app');
  var audio = $('#audio');
  var miniPlayer = $('#miniPlayer');
  var playerSheet = $('#playerSheet');
  var settingsSheet = $('#settingsSheet');
  var sheetBackdrop = $('#sheetBackdrop');
  var toastEl = $('#toast');

  // إخفاء أي صورة غلاف تفشل تحميلها (بدون onerror مضمّن حتى يعمل مع سياسة CSP الصارمة)
  document.addEventListener('error', function (e) {
    var t = e.target;
    if (t && t.tagName === 'IMG' && t.hasAttribute('data-fallback')) t.remove();
  }, true);

  var THEME_KEY = 'islampodcast_theme_v1';
  var FAVS_KEY = 'islampodcast_favs_v1';
  var RESUME_KEY = 'islampodcast_resume_v1';
  var PREFS_KEY = 'islampodcast_prefs_v1';
  var CLOUD_META = 'islampodcast_v1_meta';
  var CLOUD_PART = 'islampodcast_v1_part_';
  var CLOUD_CHUNK = 3500;
  var APP_VERSION = '2.0';
  var SPEEDS = [1, 1.1, 1.2, 1.25, 1.3];
  var HOME_TITLE = 'إسلام بودكاست';
  var LOGO_SRC = 'assets/logo-mark.jpg';
  var CARD_MODES = ['large', 'medium', 'list'];
  // الاستماع دون اتصال: Cache Storage للصوت + فهرس محلي في localStorage (لا يُزامن سحابيًا)
  var OFFLINE_CACHE = 'islampodcast-audio-v1';
  var OFFLINE_KEY = 'islampodcast_offline_v1';
  var MAX_OFFLINE = 1000;
  var OFFLINE_IDLE_MS = 60000;
  // قوقعة التطبيق دون اتصال (sw.js): هذه الترويسة تعني أن الكتالوج جاء من النسخة المحفوظة لتعذّر الشبكة
  var SHELL_OFFLINE_HEADER = 'X-Islam-Offline';
  // إحصاءات مجهولة عبر عدّادات Abacus (بدون حسابات أو معرّفات شخصية)
  var STATS_NS = 'islampodcast-miniapp';
  var STATS_BASE = 'https://abacus.jasoncameron.dev';
  var STATS_ONLINE_MS = 15 * 60 * 1000;
  var STATS_CACHE_MS = 60000;
  // مفاتيح startapp هي نفس أسماء ملفات OPML في مستودع المصدر (بدون الامتداد، بحروف صغيرة لأن المطابقة غير حسّاسة لحالة الأحرف)
  var STARTAPP_PERSONALITIES = {
    othmanalkhamees: 'عثمان-الخميس',
    mesharialkharaz: 'مشاري-الخراز',
    halasamir: 'هالة-سمير',
    belwahinhya: 'شريف-طه-يونس',
    drosamazidan: 'أسامة-زيدان',
    itsthequran: 'أحمد-عبدالمنعم',
    binbaz: 'ابن-باز',
    drhazemshouman: 'حازم-شومان',
    khaledalsabt: 'خالد-السبت',
    raghebelsergany: 'راغب-السرجاني',
    'al-osyme': 'صالح-العصيمي',
    'al-badr': 'عبدالرزاق-البدر',
    'a-alqasim': 'عبدالمحسن-القاسم',
    mohelghaleez: 'محمد-الغليظ',
    yaqob: 'محمد-حسين-يعقوب',
    ayatqurancenter: 'محمد-خيري'
  };

  var state = {
    catalog: null,
    route: null,
    routeToken: 0,
    navDepth: 0,             // عمق التنقّل الداخلي في history لزر الرجوع
    booted: false,
    offlineCatalog: false,   // الكتالوج المعروض من آخر نسخة محفوظة (تعذّر الوصول للشبكة)
    catalogRefreshing: false,
    feeds: new Map(),        // مفتاح القائمة -> Promise<{items}>
    episodes: null,          // { key, node, kind, items, status, error }
    queue: [],
    queueKey: null,
    queueKind: null,
    queueTitle: '',
    queueSubtitle: '',
    queueCover: null,
    queueItemLabel: 'الحلقة',
    qIndex: -1,
    playing: false,
    loading: false,
    error: false,
    seeking: false,
    sheetOpen: false,
    settingsOpen: false,
    lastFocus: null,
    settingsLastFocus: null,
    toastTimer: null,
    mediaKey: null,
    // التفضيلات المحفوظة
    speed: 1,
    repeat: 'off',
    shuffle: false,
    timerEnd: 0,
    timerMin: 0,
    showImages: true,        // عرض صور الشخصيات (عند الإيقاف: شعار التطبيق)
    cardMode: 'large',       // طريقة عرض الشخصيات في الرئيسية: large | medium | list
    // المفضلة والاستئناف
    favs: [],
    favMap: Object.create(null),
    favPersonalities: [],          // شخصيات مفضّلة: [{ folder, addedAt }]
    favPersonalitiesAt: 0,
    favPersonalitySet: Object.create(null),
    favPlaylists: [],        // قوائم تشغيل مفضّلة: [{ id, kind, title, ... }]
    favPlaylistsAt: 0,
    favPlaylistMap: Object.create(null),
    resumes: [],             // قائمة «أكمل الإستماع» (الأحدث أولًا)
    resumesAt: 0,            // وقت آخر تعديل على القائمة (لدمج السحابة)
    resumeReq: 0,
    resumeDismissed: '',     // ملف حُذف من القائمة أثناء تشغيله فلا يُعاد حفظه
    pendingSeek: null,
    shufflePlayed: new Set(),
    updatedAt: 0,
    // البحث
    search: { q: '', limit: 40, epIndex: null, epLoading: false, epFailed: false, epPromise: null },
    pendingEpisode: null,
    searchIndex: null,
    lastResumeSaveAt: 0,
    // الاستماع دون اتصال
    offlineItems: [],        // [{ url, title, playlistId, playlistKind, playlistTitle, index, size, mime, savedAt }]
    offlineMap: Object.create(null),
    offlineSaving: Object.create(null), // url -> true أثناء الحفظ
    offlineAbort: Object.create(null),  // url -> دالة إلغاء الطلب الجاري
    offlineEpoch: 0,         // يزيد عند حذف الكل لإبطال الحفظ الجاري
    offlineJob: null,        // مهمة حفظ قائمة: { playlistId, token, cancel, done, total, failed, failReason, abortCurrent }
    offlinePlayUrl: '',      // blob URL الحالي المستخدم في المشغّل
    offlineEstRev: 0,
    offlineClearTimer: null,
    offlineClearArmed: false,
    playSeq: 0,
    // الإحصاءات
    statsStatus: 'idle',     // idle | loading | ready | error
    statsReq: 0,
    statsAt: 0,
    statsLive: null,
    statsRemote: null,
    statsError: null,
    statsCounted: Object.create(null)   // مفاتيح عُدّت في هذه الجلسة (مرة واحدة لكل جلسة)
  };

  // ---------- أدوات مساعدة ----------

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function safeDecode(s) {
    try { return decodeURIComponent(s); } catch (e) { return s; }
  }

  function fmtInt(n) {
    var v = Number(n);
    if (!isFinite(v)) v = 0;
    return Math.round(v).toLocaleString('en-US');
  }

  function fmtHours(sec) {
    sec = Number(sec) || 0;
    if (sec <= 0) return '';
    var h = sec / 3600;
    if (h >= 100) return fmtInt(Math.round(h)) + ' ساعة';
    var r = h >= 10 ? Math.round(h) : Math.round(h * 10) / 10;
    return fmtInt(r) + ' ساعة';
  }

  function fmtClock(sec) {
    sec = Math.max(0, Math.floor(Number(sec) || 0));
    var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    var mm = (h > 0 && m < 10 ? '0' : '') + m;
    var ss = (s < 10 ? '0' : '') + s;
    return h > 0 ? h + ':' + mm + ':' + ss : mm + ':' + ss;
  }

  function fmtBytes(n) {
    n = Math.max(0, Number(n) || 0);
    if (n < 1024) return fmtInt(Math.round(n)) + ' بايت';
    var kb = n / 1024;
    if (kb < 1024) return (Math.round(kb * 10) / 10).toLocaleString('en-US') + ' ك.ب';
    var mb = kb / 1024;
    if (mb < 1024) return (Math.round(mb * 10) / 10).toLocaleString('en-US') + ' م.ب';
    var gb = mb / 1024;
    return (Math.round(gb * 100) / 100).toLocaleString('en-US') + ' ج.ب';
  }

  // ترقية http إلى https (بدون حساسية لحالة الأحرف) — الترقية محاولة أولى فقط، والرابط الأصلي يُجرَّب عند الفشل
  function normalizeUrl(url) {
    if (!url) return '';
    var u = String(url).trim();
    var m = /^http:\/\/(.+)$/i.exec(u);
    return m ? 'https://' + m[1] : u;
  }

  // قائمة سماح للمخططات: لا نقبل إلا http/https في الروابط القادمة من الخلاصات أو التخزين المحلي
  function isHttpUrl(url) {
    return /^https?:\/\//i.test(String(url || '').trim());
  }

  function encodeSegment(s) {
    return encodeURIComponent(s).replace(/[!'()*]/g, function (c) {
      return '%' + c.charCodeAt(0).toString(16).toUpperCase();
    });
  }

  function rawUrl(path) {
    var src = state.catalog.source;
    return 'https://raw.githubusercontent.com/' + src.repo + '/' + src.branch + '/' +
      String(path).split('/').map(encodeSegment).join('/');
  }

  function blobUrl(path) {
    var src = state.catalog.source;
    return 'https://github.com/' + src.repo + '/blob/' + src.branch + '/' +
      String(path).split('/').map(encodeSegment).join('/');
  }

  function icon(name, cls) {
    return '<svg class="icon' + (cls ? ' ' + cls : '') + '" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-' + name + '"></use></svg>';
  }

  function openExternal(url) {
    url = normalizeUrl(url);
    if (!isHttpUrl(url)) return;
    try {
      if (TG && typeof TG.openLink === 'function') { TG.openLink(url, { try_instant_view: false }); return; }
    } catch (e) {}
    try { window.open(url, '_blank', 'noopener,noreferrer'); } catch (e2) {}
  }

  function haptic(kind) {
    try {
      if (!TG || !TG.HapticFeedback) return;
      if (kind === 'error') TG.HapticFeedback.notificationOccurred('error');
      else if (kind === 'success') TG.HapticFeedback.notificationOccurred('success');
      else if (kind === 'select') TG.HapticFeedback.selectionChanged();
      else TG.HapticFeedback.impactOccurred('light');
    } catch (e) {}
  }

  function showToast(msg) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.hidden = false;
    // إعادة تشغيل الحركة
    toastEl.style.animation = 'none';
    void toastEl.offsetWidth;
    toastEl.style.animation = '';
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(function () { toastEl.hidden = true; }, 3600);
  }

  // ---------- الثيم ----------

  function currentTheme() {
    return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
  }

  function applyTheme(theme, persist) {
    theme = theme === 'light' ? 'light' : 'dark';
    document.documentElement.dataset.theme = theme;
    var meta = document.querySelector('meta[name="theme-color"]');
    var bg = theme === 'light' ? '#f6f0e1' : '#06140f';
    if (meta) meta.setAttribute('content', bg);
    var btn = $('#themeToggle');
    if (btn) btn.setAttribute('aria-label', theme === 'dark' ? 'التبديل إلى الوضع الفاتح' : 'التبديل إلى الوضع الداكن');
    if (persist) { try { localStorage.setItem(THEME_KEY, theme); } catch (e) {} }
    try {
      if (TG) {
        if (typeof TG.setHeaderColor === 'function') TG.setHeaderColor(bg);
        if (typeof TG.setBackgroundColor === 'function') TG.setBackgroundColor(bg);
        if (typeof TG.setBottomBarColor === 'function') TG.setBottomBarColor(bg);
      }
    } catch (e) {}
  }

  function initTheme() {
    var saved = null;
    try { saved = localStorage.getItem(THEME_KEY); } catch (e) {}
    // الافتراضي داكن دائمًا، والفاتح اختيار صريح يُحفظ
    applyTheme(saved === 'light' ? 'light' : 'dark', false);
  }

  // ==========================================================================
  // التخزين المحلي (الإعدادات + المفضلة + الاستئناف + المؤقّت)
  // ==========================================================================

  var MAX_FAVS = 500;
  var MAX_RESUMES = 50;
  var MAX_FAV_PERSONALITIES = 100;
  var MAX_FAV_PLAYLISTS = 500;
  var VISIT_KEY = 'islampodcast_visit_v1';
  var VISIT_DEDUPE_MS = 30 * 60 * 1000;

  function readJson(key) {
    try { var raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : null; } catch (e) { return null; }
  }

  function writeJson(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) {}
  }

  function normalizeFav(f) {
    if (!f || typeof f !== 'object') return null;
    var url = normalizeUrl(f.url || '');
    if (!/^https?:\/\//i.test(url)) return null;
    return {
      url: url,
      title: String(f.title || 'حلقة'),
      source: normalizeUrl(f.source || url),
      durationSec: Number(f.durationSec) || 0,
      playlistId: f.playlistId ? String(f.playlistId) : '',
      playlistKind: f.playlistKind === 'quran' ? 'quran' : 'feed',
      playlistTitle: f.playlistTitle ? String(f.playlistTitle) : '',
      playlistSubtitle: f.playlistSubtitle ? String(f.playlistSubtitle) : '',
      itemLabel: f.itemLabel ? String(f.itemLabel) : 'الحلقة',
      cover: f.cover ? String(f.cover) : null,
      itemIndex: Math.max(0, Number(f.itemIndex) || 0),
      addedAt: Number(f.addedAt) || Date.now()
    };
  }

  function normalizeResume(x) {
    if (!x || typeof x !== 'object') return null;
    var url = normalizeUrl(x.url || '');
    if (!/^https?:\/\//i.test(url)) return null;
    var pos = Math.max(0, Number(x.position) || 0);
    if (!isFinite(pos)) pos = 0;
    return {
      url: url,
      title: String(x.title || 'حلقة'),
      source: normalizeUrl(x.source || url),
      playlistId: x.playlistId ? String(x.playlistId) : '',
      playlistKind: x.playlistKind === 'quran' ? 'quran' : 'feed',
      playlistTitle: x.playlistTitle ? String(x.playlistTitle) : '',
      playlistSubtitle: x.playlistSubtitle ? String(x.playlistSubtitle) : '',
      cover: x.cover ? String(x.cover) : null,
      itemLabel: x.itemLabel ? String(x.itemLabel) : '',
      favUrl: x.favUrl ? normalizeUrl(x.favUrl) : '',
      index: Math.max(0, Number(x.index) || 0),
      position: pos,
      duration: Math.max(0, Number(x.duration) || 0),
      ts: Number(x.ts) || 0
    };
  }

  function resumeKeyOf(r) {
    return r && r.url ? String(r.url) : '';
  }

  // ترتيب القائمة بالأحدث ثم إزالة التكرار حسب الرابط (نُبقي الأحدث)
  function normalizeResumeList(arr) {
    var items = [];
    if (Array.isArray(arr)) {
      for (var i = 0; i < arr.length; i++) {
        var r = normalizeResume(arr[i]);
        if (r) items.push(r);
      }
    }
    items.sort(function (a, b) { return (Number(b.ts) || 0) - (Number(a.ts) || 0); });
    var out = [], seen = Object.create(null);
    for (var j = 0; j < items.length && out.length < MAX_RESUMES; j++) {
      var key = resumeKeyOf(items[j]);
      if (!key || seen[key]) continue;
      seen[key] = true;
      out.push(items[j]);
    }
    return out;
  }

  function resumeCountLabel(n) {
    if (n === 1) return 'ملف واحد';
    if (n === 2) return 'ملفان';
    if (n >= 3 && n <= 10) return n + ' ملفات';
    return n + ' ملفًا';
  }

  function normalizeFavPersonality(x) {
    if (!x || typeof x !== 'object') return null;
    var folder = String(x.folder || '').trim();
    if (!folder) return null;
    return { folder: folder, addedAt: Number(x.addedAt) || 0 };
  }

  function normalizeFavPlaylist(x) {
    if (!x || typeof x !== 'object') return null;
    var id = String(x.id || '').trim();
    if (!id) return null;
    var kind = id.indexOf('quran:') === 0 ? 'quran' : 'feed';
    return {
      id: id,
      kind: kind,
      title: String(x.title || ''),
      subtitle: String(x.subtitle || ''),
      itemLabel: String(x.itemLabel || (kind === 'quran' ? 'سورة' : 'الحلقة')),
      addedAt: Number(x.addedAt) || 0
    };
  }

  function normalizeFavPersonalityList(arr) {
    var items = [];
    if (Array.isArray(arr)) {
      for (var i = 0; i < arr.length; i++) {
        var x = normalizeFavPersonality(arr[i]);
        if (x) items.push(x);
      }
    }
    items.sort(function (a, b) { return (Number(b.addedAt) || 0) - (Number(a.addedAt) || 0); });
    var out = [], seen = Object.create(null);
    for (var j = 0; j < items.length && out.length < MAX_FAV_PERSONALITIES; j++) {
      if (seen[items[j].folder]) continue;
      seen[items[j].folder] = true;
      out.push(items[j]);
    }
    return out;
  }

  function normalizeFavPlaylistList(arr) {
    var items = [];
    if (Array.isArray(arr)) {
      for (var i = 0; i < arr.length; i++) {
        var x = normalizeFavPlaylist(arr[i]);
        if (x) items.push(x);
      }
    }
    items.sort(function (a, b) { return (Number(b.addedAt) || 0) - (Number(a.addedAt) || 0); });
    var out = [], seen = Object.create(null);
    for (var j = 0; j < items.length && out.length < MAX_FAV_PLAYLISTS; j++) {
      if (seen[items[j].id]) continue;
      seen[items[j].id] = true;
      out.push(items[j]);
    }
    return out;
  }

  function maxAddedAt(list) {
    var m = 0;
    for (var i = 0; i < list.length; i++) if ((Number(list[i].addedAt) || 0) > m) m = Number(list[i].addedAt) || 0;
    return m;
  }

  function setFavPersonalities(list) {
    state.favPersonalities = normalizeFavPersonalityList(list);
    state.favPersonalitySet = Object.create(null);
    for (var i = 0; i < state.favPersonalities.length; i++) state.favPersonalitySet[state.favPersonalities[i].folder] = state.favPersonalities[i];
  }

  function setFavPlaylists(list) {
    state.favPlaylists = normalizeFavPlaylistList(list);
    state.favPlaylistMap = Object.create(null);
    for (var i = 0; i < state.favPlaylists.length; i++) state.favPlaylistMap[state.favPlaylists[i].id] = state.favPlaylists[i];
  }

  function buildPrefs() {
    return {
      v: 2,
      speed: state.speed,
      repeat: state.repeat,
      shuffle: !!state.shuffle,
      favs: state.favs,
      favPersonalities: state.favPersonalities,
      favPersonalitiesAt: state.favPersonalitiesAt || 0,
      favPlaylists: state.favPlaylists,
      favPlaylistsAt: state.favPlaylistsAt || 0,
      showImages: state.showImages !== false,
      cardMode: CARD_MODES.indexOf(state.cardMode) >= 0 ? state.cardMode : 'large',
      updatedAt: state.updatedAt || 0
    };
  }

  function saveResumeLocal() {
    writeJson(RESUME_KEY, {
      v: 2,
      resumes: state.resumes,
      resume: state.resumes[0] || null, // للتوافق مع الإصدارات الأقدم
      resumesAt: state.resumesAt || 0,
      timerEnd: state.timerEnd || 0,
      timerMin: state.timerMin || 0
    });
  }

  function saveLocalPrefs() {
    writeJson(PREFS_KEY, buildPrefs());
    saveResumeLocal();
  }

  // حفظ الإعدادات/المفضلة ثم جدولة المزامنة السحابية
  function persistPrefs() {
    state.updatedAt = Date.now();
    saveLocalPrefs();
    scheduleCloudSave(1200);
  }

  function loadLocalData() {
    var p = readJson(PREFS_KEY);
    if (p) {
      if (SPEEDS.indexOf(Number(p.speed)) >= 0) state.speed = Number(p.speed);
      if (p.repeat === 'off' || p.repeat === 'all' || p.repeat === 'one') state.repeat = p.repeat;
      state.shuffle = !!p.shuffle;
      state.showImages = p.showImages !== false;
      state.cardMode = CARD_MODES.indexOf(p.cardMode) >= 0 ? p.cardMode : 'large';
      state.updatedAt = Number(p.updatedAt) || 0;
      var list = Array.isArray(p.favs) ? p.favs : [];
      for (var i = 0; i < list.length && state.favs.length < MAX_FAVS; i++) {
        var f = normalizeFav(list[i]);
        if (f && !state.favMap[f.url]) { state.favMap[f.url] = f; state.favs.push(f); }
      }
      // توافق مع الحقول القديمة: نقرأ الاسم السابق إن لم توجد الحقول الجديدة
      var rawFavP = p.favPersonalities != null ? p.favPersonalities : p.favSheikhs;
      var rawFavPAt = p.favPersonalitiesAt != null ? p.favPersonalitiesAt : p.favSheikhsAt;
      setFavPersonalities(rawFavP);
      state.favPersonalitiesAt = Number(rawFavPAt) || maxAddedAt(state.favPersonalities);
      setFavPlaylists(p.favPlaylists);
      state.favPlaylistsAt = Number(p.favPlaylistsAt) || maxAddedAt(state.favPlaylists);
    }
    var r = readJson(RESUME_KEY);
    if (r) {
      if (Number(r.timerEnd) > Date.now()) {
        state.timerEnd = Number(r.timerEnd);
        state.timerMin = Number(r.timerMin) || 0;
      }
      var list = Array.isArray(r.resumes) ? r.resumes : (r.resume ? [r.resume] : []);
      state.resumes = normalizeResumeList(list);
      state.resumesAt = Number(r.resumesAt) || 0;
      if (!state.resumesAt && state.resumes.length) {
        for (var ri = 0; ri < state.resumes.length; ri++) {
          if ((Number(state.resumes[ri].ts) || 0) > state.resumesAt) state.resumesAt = Number(state.resumes[ri].ts) || 0;
        }
      }
    }
    loadOfflineIndex();
  }

  // ==========================================================================
  // المزامنة السحابية عبر Telegram CloudStorage (تقسيم القيمة إلى أجزاء)
  // ==========================================================================

  var cloud = (TG && TG.initData && TG.CloudStorage) ? TG.CloudStorage : null;
  var cloudTimer = null;
  var cloudSaving = false;
  var cloudDirty = false;
  var cloudBusy = false; // أثناء قراءة/دمج السحابة عند الإقلاع نؤجل أي كتابة
  var CLOUD_PART_PREFIX = 'islampodcast_v1_p_';
  var CLOUD_MAX_PARTS = 300;

  function cloudGet(key) {
    return new Promise(function (resolve) {
      try { cloud.getItem(key, function (err, value) { resolve(err ? null : value); }); } catch (e) { resolve(null); }
    });
  }

  function cloudSet(key, value) {
    return new Promise(function (resolve) {
      try { cloud.setItem(key, value, function (err, ok) { resolve(!err && ok !== false); }); } catch (e) { resolve(false); }
    });
  }

  function cloudDel(key) {
    return new Promise(function (resolve) {
      try { cloud.removeItem(key, function (err, ok) { resolve(!err && ok !== false); }); } catch (e) { resolve(false); }
    });
  }

  // مفتاح جزء داخل جيل معيّن: gen فارغ = التنسيق القديم (islampodcast_v1_part_i) للقراءة فقط
  function cloudPartKey(gen, i) {
    return gen ? CLOUD_PART_PREFIX + gen + '_' + i : CLOUD_PART + i;
  }

  // تنظيف أي أجزاء يتيمة (جيل قديم أو كتابة فاشلة سابقة) بعد نجاح كتابة جيل جديد
  function cloudPruneParts(keepGen) {
    if (typeof cloud.getKeys !== 'function') return Promise.resolve();
    return new Promise(function (resolve) {
      var done = false;
      function finish() { if (!done) { done = true; resolve(); } }
      try {
        cloud.getKeys(function (err, keys) {
          if (err || !Array.isArray(keys)) { finish(); return; }
          (async function () {
            for (var i = 0; i < keys.length; i++) {
              var k = String(keys[i] || '');
              var isNew = k.indexOf(CLOUD_PART_PREFIX) === 0;
              var isLegacy = k.indexOf(CLOUD_PART) === 0;
              if (!isNew && !isLegacy) continue;
              if (isNew) {
                var rest = k.slice(CLOUD_PART_PREFIX.length);
                var us = rest.lastIndexOf('_');
                if (us > 0 && rest.slice(0, us) === keepGen) continue;
              }
              await cloudDel(k);
            }
          })().then(finish, finish);
        });
      } catch (e) { finish(); }
    });
  }

  // قراءة عدة مفاتيح دفعة واحدة إن توفّر getItems (أسرع من نداء متسلسل)، وإلا قراءة متسلسلة
  function cloudGetMany(keys) {
    if (typeof cloud.getItems === 'function') {
      return new Promise(function (resolve) {
        var done = false;
        function finish(arr) { if (!done) { done = true; resolve(arr); } }
        try {
          cloud.getItems(keys, function (err, values) {
            if (!err && Array.isArray(values) && values.length === keys.length) finish(values);
            else Promise.all(keys.map(cloudGet)).then(finish);
          });
        } catch (e) { Promise.all(keys.map(cloudGet)).then(finish); }
      });
    }
    return Promise.all(keys.map(cloudGet));
  }

  function scheduleCloudSave(delay) {
    if (!cloud) return;
    clearTimeout(cloudTimer);
    cloudTimer = setTimeout(function () { cloudSaveNow(); }, typeof delay === 'number' ? delay : 1400);
  }

  function newCloudGen() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  function isCloudGen(v) {
    return typeof v === 'string' && /^[a-z0-9]{4,40}$/i.test(v);
  }

  async function cloudSaveNow() {
    if (!cloud) return;
    if (cloudBusy || cloudSaving) { cloudDirty = true; return; }
    cloudSaving = true;
    try {
      var payload = encodeURIComponent(JSON.stringify({
        v: 2,
        speed: state.speed,
        repeat: state.repeat,
        shuffle: !!state.shuffle,
        favs: state.favs,
        favPersonalities: state.favPersonalities,
        favPersonalitiesAt: state.favPersonalitiesAt || 0,
        favPlaylists: state.favPlaylists,
        favPlaylistsAt: state.favPlaylistsAt || 0,
        showImages: state.showImages !== false,
        cardMode: CARD_MODES.indexOf(state.cardMode) >= 0 ? state.cardMode : 'large',
        resumes: state.resumes,
        resumesAt: state.resumesAt || 0,
        resume: state.resumes[0] || null, // للتوافق مع الإصدارات الأقدم
        updatedAt: state.updatedAt || 0
      }));
      var chunks = [];
      for (var i = 0; i < payload.length; i += CLOUD_CHUNK) chunks.push(payload.slice(i, i + CLOUD_CHUNK));
      if (chunks.length > CLOUD_MAX_PARTS) return;
      var prevGen = '', prevN = 0;
      var rawMeta = await cloudGet(CLOUD_META);
      if (rawMeta) { try { var pm = JSON.parse(rawMeta); prevN = Number(pm.n) || 0; prevGen = isCloudGen(pm.gen) ? pm.gen : ''; } catch (e) {} }
      // كتابة بنسخة جديدة: أجزاء الجيل الجديد بمفاتيح خاصة به ثم تُكتب meta أخيرًا،
      // فإن فشلت كتابة جزئية تبقى النسخة القديمة سليمة ومقروءة (لا خلط بين جيلين)
      var gen = newCloudGen();
      var ok = true;
      for (var k = 0; k < chunks.length && ok; k++) ok = await cloudSet(cloudPartKey(gen, k), chunks[k]);
      if (ok) ok = await cloudSet(CLOUD_META, JSON.stringify({ n: chunks.length, updatedAt: state.updatedAt || 0, gen: gen }));
      if (ok) {
        // حذف أجزاء النسخة السابقة بعد نجاح الجديدة
        for (var j = 0; j < prevN; j++) {
          var oldKey = cloudPartKey(prevGen, j);
          if (j < chunks.length && oldKey === cloudPartKey(gen, j)) continue;
          await cloudDel(oldKey);
        }
        await cloudPruneParts(gen);
      }
    } catch (e) {}
    cloudSaving = false;
    if (cloudDirty) { cloudDirty = false; scheduleCloudSave(600); }
  }

  // تحديث الشاشة الحالية بعد دمج بيانات السحابة دون إعادة بناء الرئيسية (حتى لا نفقد تركيز البحث والكتابة)
  function applyCloudUpdateInPlace(favsChanged, prefsChanged) {
    if (!state.booted || !state.route) { updatePlayerUI(); return; }
    syncFavLink();
    refreshResumeCard();
    updateModeUI();
    updatePlayerUI();
    syncSettingsUi();
    applySettingsToDom();
    if (prefsChanged) rerenderForDisplayPrefs();
    if (favsChanged) {
      syncFavButtons();
      if (state.route.name === 'favorites') renderFavorites();
    }
  }

  async function initCloud() {
    if (!cloud) return;
    cloudBusy = true;
    try {
      var metaRaw = await cloudGet(CLOUD_META);
      var localAt = Number(state.updatedAt) || 0;
      var hasLocal = !!(localAt || state.favs.length || state.resumes.length || state.resumesAt ||
        state.favPersonalities.length || state.favPersonalitiesAt || state.favPlaylists.length || state.favPlaylistsAt ||
        state.showImages === false || state.cardMode !== 'large');
      if (!metaRaw) {
        if (hasLocal) scheduleCloudSave(800);
        return;
      }
      var meta = null;
      try { meta = JSON.parse(metaRaw); } catch (e) { meta = null; }
      var corrupt = !meta || !(Number(meta.n) >= 1) || Number(meta.n) > CLOUD_MAX_PARTS;
      var gen = (meta && isCloudGen(meta.gen)) ? meta.gen : '';
      var parts = [];
      if (!corrupt) {
        var keys = [];
        for (var i = 0; i < Number(meta.n); i++) keys.push(cloudPartKey(gen, i));
        parts = await cloudGetMany(keys);
        for (var p = 0; p < parts.length; p++) {
          if (typeof parts[p] !== 'string' || parts[p].length > CLOUD_CHUNK) { corrupt = true; break; }
        }
      }
      var remote = null;
      if (!corrupt) {
        try { remote = JSON.parse(decodeURIComponent(parts.join(''))); } catch (e) { remote = null; }
        if (!remote || typeof remote !== 'object') corrupt = true;
      }
      if (corrupt || !remote) {
        // بيانات سحابية تالفة/ناقصة: نعيد رفع نسختنا المحلية لإصلاحها (إن وُجد ما يُرفع)
        if (hasLocal) scheduleCloudSave(1200);
        return;
      }

      var remoteAt = Number(remote.updatedAt) || 0;
      var needPush = false, changed = false, favsChanged = false, prefsChanged = false;

      // 1) المفضلة: دمج القائمتين بلا تكرار
      if (Array.isArray(remote.favs)) {
        for (var r = 0; r < remote.favs.length && state.favs.length < MAX_FAVS; r++) {
          var rf = normalizeFav(remote.favs[r]);
          if (!rf || state.favMap[rf.url]) continue;
          state.favMap[rf.url] = rf;
          state.favs.push(rf);
          changed = true;
          favsChanged = true;
          needPush = true;
        }
      }
      // 1ب) الشخصيات المفضّلة: قائمة موقّتة، الأحدث تعديلًا يفوز (لينتشر الحذف)
      // توافق مع الحمولات السحابية القديمة التي كانت تستخدم favSheikhs/favSheikhsAt
      var remoteFavP = remote.favPersonalities != null ? remote.favPersonalities : remote.favSheikhs;
      var remoteFavPAt = remote.favPersonalitiesAt != null ? remote.favPersonalitiesAt : remote.favSheikhsAt;
      var remotePersonalities = normalizeFavPersonalityList(remoteFavP);
      var remotePersonalitiesAt = Number(remoteFavPAt) || maxAddedAt(remotePersonalities);
      var localPersonalitiesAt = Number(state.favPersonalitiesAt) || 0;
      if (remotePersonalitiesAt > localPersonalitiesAt) {
        setFavPersonalities(remotePersonalities);
        state.favPersonalitiesAt = remotePersonalitiesAt;
        changed = true;
        favsChanged = true;
        needPush = true;
      } else if (localPersonalitiesAt > remotePersonalitiesAt) {
        needPush = true;
      }
      // 1ج) قوائم التشغيل المفضّلة: مثلها، الأحدث تعديلًا يفوز
      var remotePlaylists = normalizeFavPlaylistList(remote.favPlaylists);
      var remotePlaylistsAt = Number(remote.favPlaylistsAt) || maxAddedAt(remotePlaylists);
      var localPlaylistsAt = Number(state.favPlaylistsAt) || 0;
      if (remotePlaylistsAt > localPlaylistsAt) {
        setFavPlaylists(remotePlaylists);
        state.favPlaylistsAt = remotePlaylistsAt;
        changed = true;
        favsChanged = true;
        needPush = true;
      } else if (localPlaylistsAt > remotePlaylistsAt) {
        needPush = true;
      }
      // 2) الإعدادات: الأحدث تعديلًا يفوز
      if (remoteAt > localAt) {
        var newSpeed = SPEEDS.indexOf(Number(remote.speed)) >= 0 ? Number(remote.speed) : 1;
        var newRepeat = (remote.repeat === 'all' || remote.repeat === 'one') ? remote.repeat : 'off';
        var newShuffle = !!remote.shuffle;
        var newShowImages = remote.showImages !== false;
        var newCardMode = CARD_MODES.indexOf(remote.cardMode) >= 0 ? remote.cardMode : 'large';
        if (newSpeed !== state.speed || newRepeat !== state.repeat || newShuffle !== state.shuffle) prefsChanged = true;
        if (newShowImages !== state.showImages || newCardMode !== state.cardMode) { prefsChanged = true; changed = true; }
        state.speed = newSpeed;
        state.repeat = newRepeat;
        state.shuffle = newShuffle;
        state.showImages = newShowImages;
        state.cardMode = newCardMode;
        state.updatedAt = remoteAt;
      } else if (localAt > remoteAt) {
        needPush = true;
      }
      // 3) قائمة «أكمل الإستماع»: الأحدث تعديلًا للقائمة كلها يفوز (حتى ينتشر الحذف بين الأجهزة)
      var remoteList = Array.isArray(remote.resumes) ? remote.resumes : (remote.resume ? [remote.resume] : []);
      remoteList = normalizeResumeList(remoteList);
      var remoteResumesAt = Number(remote.resumesAt) || 0;
      if (!remoteResumesAt && remoteList.length) {
        for (var rri = 0; rri < remoteList.length; rri++) {
          if ((Number(remoteList[rri].ts) || 0) > remoteResumesAt) remoteResumesAt = Number(remoteList[rri].ts) || 0;
        }
      }
      var localResumesAt = Number(state.resumesAt) || 0;
      if (remoteResumesAt > localResumesAt) {
        state.resumes = remoteList;
        state.resumesAt = remoteResumesAt;
        changed = true;
      } else if (localResumesAt > remoteResumesAt) {
        needPush = true;
      }

      if (changed) {
        saveLocalPrefs();
        try { audio.playbackRate = state.speed; } catch (e) {}
        applyCloudUpdateInPlace(favsChanged, prefsChanged);
      }
      if (needPush) scheduleCloudSave(900);
    } catch (e) {
      // فشل غير متوقع أثناء القراءة: نعيد المحاولة لاحقًا إن كان لدينا ما يُرفع
      if (state.favs.length || state.resumes.length || state.resumesAt || state.updatedAt) scheduleCloudSave(2500);
    } finally {
      cloudBusy = false;
      if (cloudDirty) { cloudDirty = false; scheduleCloudSave(900); }
    }
  }

  // ==========================================================================
  // التنزيل (تحميل الحلقة)
  // ==========================================================================

  function safeFileName(title, url) {
    var ext = '.mp3', u = null;
    try { u = new URL(url, location.href); } catch (e) {}
    if (u) {
      var m = /\.(m4a|mp3|ogg|wav|aac|opus|mp4)$/i.exec(u.pathname || '');
      if (m) ext = '.' + m[1].toLowerCase();
    }
    var base = String(title || '')
      .replace(/[\u0000-\u001f\u007f]/g, ' ')
      .replace(/[\\/:*?"<>|]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 90)
      .trim();
    if (!base) base = 'islampodcast-episode';
    return base + ext;
  }

  function downloadEpisode(item) {
    if (!item) return;
    var url = normalizeUrl(item.url || '');
    if (!/^https?:\/\//i.test(url)) { showToast('لا يوجد رابط تحميل لهذا الملف'); haptic('error'); return; }
    var name = safeFileName(item.title, url);
    var canTg = TG && typeof TG.downloadFile === 'function' &&
      (typeof TG.isVersionAtLeast !== 'function' || TG.isVersionAtLeast('8.0'));
    if (canTg) {
      var settled = false;
      var fallbackTimer = null;
      var fallback = function () {
        if (settled) return;
        settled = true;
        if (fallbackTimer) { clearTimeout(fallbackTimer); fallbackTimer = null; }
        showToast('لم يبدأ التحميل داخل تيليجرام — نفتح الرابط في المتصفح');
        openExternal(url);
      };
      try {
        haptic('select');
        showToast('جارٍ بدء التحميل…');
        TG.downloadFile({ url: url, file_name: name }, function (err, ok) {
          if (settled) return;
          if (err || ok === false) { fallback(); return; }
          settled = true;
          if (fallbackTimer) { clearTimeout(fallbackTimer); fallbackTimer = null; }
        });
        // بعض إصدارات تيليجرام لا تنادي رد النداء أبدًا — لا نترك المستخدم بانتظار رسالة «جارٍ بدء التحميل…»
        fallbackTimer = setTimeout(fallback, 12000);
        return;
      } catch (e) { if (fallbackTimer) { clearTimeout(fallbackTimer); fallbackTimer = null; } }
    }
    haptic('select');
    openExternal(url);
    showToast('فُتح رابط التحميل في المتصفح');
  }

  // ==========================================================================
  // الاستماع دون اتصال (Cache Storage + فهرس محلي في localStorage)
  // ==========================================================================

  function offlineSupported() {
    return typeof window.caches !== 'undefined' && typeof window.Response === 'function' &&
      typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function';
  }

  function offlineNormalizeItem(x) {
    if (!x || typeof x !== 'object') return null;
    var url = normalizeUrl(x.url || '');
    if (!isHttpUrl(url)) return null;
    return {
      url: url,
      title: String(x.title || 'ملف صوتي'),
      playlistId: x.playlistId ? String(x.playlistId) : '',
      playlistKind: x.playlistKind === 'quran' ? 'quran' : 'feed',
      playlistTitle: x.playlistTitle ? String(x.playlistTitle) : '',
      index: Math.max(0, Number(x.index) || 0),
      size: Math.max(0, Number(x.size) || 0),
      mime: x.mime ? String(x.mime) : '',
      savedAt: Number(x.savedAt) || 0
    };
  }

  function offlineRebuildMap() {
    state.offlineMap = Object.create(null);
    for (var i = 0; i < state.offlineItems.length; i++) state.offlineMap[state.offlineItems[i].url] = state.offlineItems[i];
  }

  function loadOfflineIndex() {
    var arr = readJson(OFFLINE_KEY);
    var items = [], seen = Object.create(null);
    if (Array.isArray(arr)) {
      for (var i = 0; i < arr.length && items.length < MAX_OFFLINE; i++) {
        var it = offlineNormalizeItem(arr[i]);
        if (!it || seen[it.url]) continue;
        seen[it.url] = true;
        items.push(it);
      }
    }
    items.sort(function (a, b) { return (Number(b.savedAt) || 0) - (Number(a.savedAt) || 0); });
    state.offlineItems = items;
    offlineRebuildMap();
  }

  function saveOfflineIndex() {
    writeJson(OFFLINE_KEY, state.offlineItems);
  }

  function isOfflineCached(url) {
    url = normalizeUrl(url);
    return !!(url && state.offlineMap[url]);
  }

  function offlineTotalBytes() {
    var total = 0;
    for (var i = 0; i < state.offlineItems.length; i++) total += Number(state.offlineItems[i].size) || 0;
    return total;
  }

  function offlineOpenCache() {
    return window.caches.open(OFFLINE_CACHE);
  }

  function offlineGetBlob(url) {
    url = normalizeUrl(url);
    if (!offlineSupported() || !state.offlineMap[url]) return Promise.resolve(null);
    return offlineOpenCache().then(function (cache) {
      return cache.match(url);
    }).then(function (res) {
      if (!res) {
        // الفهرس يشير إلى ملف غير موجود في الكاش (حذفه المتصفح مثلًا) — ننظّف الفهرس
        if (state.offlineMap[url]) {
          state.offlineItems = state.offlineItems.filter(function (x) { return x.url !== url; });
          offlineRebuildMap();
          saveOfflineIndex();
          syncOfflineButtons();
          syncOfflineSettings();
        }
        return null;
      }
      return res.blob();
    }).catch(function () { return null; });
  }

  function offlineReasonFromError(err) {
    if (!err) return 'network';
    if (err.offlineReason) return err.offlineReason;
    var name = String(err.name || '');
    var msg = String(err.message || '');
    if (/quota/i.test(name) || /quota/i.test(msg) || /storage/i.test(msg)) return 'quota';
    return 'network';
  }

  function offlineErrorMessage(reason) {
    if (reason === 'unsupported') return 'الحفظ للاستماع دون اتصال غير مدعوم في هذا المتصفح';
    if (reason === 'invalid') return 'لا يوجد رابط صوتي لهذا الملف';
    if (reason === 'busy') return 'هذا الملف قيد الحفظ بالفعل';
    if (reason === 'limit') return 'بلغت الحد الأقصى لعدد الملفات المحفوظة';
    if (reason === 'http') return 'تعذّر حفظ الملف — الخادم ردّ بخطأ';
    if (reason === 'timeout') return 'انتهت مهلة حفظ الملف — تحقّق من اتصالك';
    if (reason === 'quota') return 'المساحة المتاحة على الجهاز لا تكفي لحفظ الملف';
    if (reason === 'empty') return 'الملف الصوتي فارغ — لم يُحفظ';
    if (reason === 'aborted') return 'أُلغي حفظ الملف';
    return 'تعذّر حفظ الملف للاستماع دون اتصال؛ قد لا يسمح الخادم بذلك أو تحقّق من اتصالك';
  }

  // جلب الصوت كـ Blob مع مهلة خمول (تُجدَّد مع كل جزء يصل) وإمكان الإلغاء
  function fetchAudioBlob(url, onProgress, registerAbort) {
    var ctrl = (typeof AbortController === 'function') ? new AbortController() : null;
    var timedOut = false, timer = null;
    function clearTimer() { if (timer) { clearTimeout(timer); timer = null; } }
    function armTimer() {
      clearTimer();
      if (!ctrl) return;
      timer = setTimeout(function () { timedOut = true; try { ctrl.abort(); } catch (e) {} }, OFFLINE_IDLE_MS);
    }
    if (ctrl) {
      armTimer();
      if (typeof registerAbort === 'function') {
        registerAbort(function () { try { ctrl.abort(); } catch (e) {} });
      }
    }
    var opts = { mode: 'cors', credentials: 'omit' };
    if (ctrl) opts.signal = ctrl.signal;
    return fetch(url, opts).then(function (res) {
      if (!res.ok) {
        var eh = new Error('HTTP ' + res.status);
        eh.offlineReason = 'http';
        throw eh;
      }
      var type = res.headers.get('content-type') || 'audio/mpeg';
      var total = Number(res.headers.get('content-length')) || 0;
      if (res.body && typeof res.body.getReader === 'function' && total > 0 && typeof onProgress === 'function') {
        var reader = res.body.getReader();
        var chunks = [], loaded = 0;
        armTimer();
        function pump() {
          return reader.read().then(function (r) {
            if (r.done) return new Blob(chunks, { type: type });
            chunks.push(r.value);
            loaded += (r.value && r.value.byteLength) || 0;
            armTimer();
            try { onProgress(loaded, total); } catch (e) {}
            return pump();
          });
        }
        return pump();
      }
      return res.blob().then(function (b) {
        return (b && b.type) ? b : new Blob([b], { type: type });
      });
    }).then(function (blob) {
      clearTimer();
      if (!blob || !blob.size) {
        var ee = new Error('empty');
        ee.offlineReason = 'empty';
        throw ee;
      }
      return blob;
    }).catch(function (err) {
      clearTimer();
      if (err && err.offlineReason) throw err;
      if (err && err.name === 'AbortError') {
        var ea = new Error(timedOut ? 'timeout' : 'aborted');
        ea.offlineReason = timedOut ? 'timeout' : 'aborted';
        throw ea;
      }
      var en = new Error((err && err.message) || 'network');
      en.offlineReason = 'cors';
      throw en;
    });
  }

  function offlineSaveItem(item, opts) {
    opts = opts || {};
    var url = normalizeUrl((item && item.url) || '');
    function fail(reason) {
      if (!opts.silent) {
        showToast(offlineErrorMessage(reason));
        haptic('error');
      }
      return { ok: false, reason: reason };
    }
    if (!offlineSupported()) return Promise.resolve(fail('unsupported'));
    if (!isHttpUrl(url)) return Promise.resolve(fail('invalid'));
    if (isOfflineCached(url)) return Promise.resolve({ ok: true, cached: true });
    if (state.offlineSaving[url]) return Promise.resolve({ ok: false, reason: 'busy' });
    if (state.offlineItems.length >= MAX_OFFLINE) return Promise.resolve(fail('limit'));
    var epoch = state.offlineEpoch;
    state.offlineSaving[url] = true;
    syncOfflineButtons();
    syncOfflineSettings();
    function cleanup() {
      delete state.offlineSaving[url];
      delete state.offlineAbort[url];
    }
    var registerAbort = function (fn) {
      state.offlineAbort[url] = fn;
      if (typeof opts.registerAbort === 'function') opts.registerAbort(fn);
    };
    return fetchAudioBlob(url, opts.onProgress, registerAbort).then(function (blob) {
      if ((opts.isCancelled && opts.isCancelled()) || state.offlineEpoch !== epoch) {
        var ec = new Error('aborted');
        ec.offlineReason = 'aborted';
        throw ec;
      }
      var mime = blob.type || 'audio/mpeg';
      return offlineOpenCache().then(function (cache) {
        return cache.put(url, new Response(blob, {
          status: 200,
          headers: { 'Content-Type': mime, 'Content-Length': String(blob.size) }
        })).then(function () { return cache; });
      }).then(function (cache) {
        if (state.offlineEpoch !== epoch) {
          try { cache.delete(url); } catch (e3) {}
          var ex = new Error('aborted');
          ex.offlineReason = 'aborted';
          throw ex;
        }
        var meta = offlineNormalizeItem({
          url: url,
          title: (item && item.title) || 'ملف صوتي',
          playlistId: (item && item.playlistId) || '',
          playlistKind: (item && item.playlistKind) || 'feed',
          playlistTitle: (item && item.playlistTitle) || '',
          index: (item && item.index) || 0,
          size: blob.size,
          mime: blob.type || '',
          savedAt: Date.now()
        });
        state.offlineItems = state.offlineItems.filter(function (x) { return x.url !== url; });
        if (meta) state.offlineItems.unshift(meta);
        if (state.offlineItems.length > MAX_OFFLINE) state.offlineItems.length = MAX_OFFLINE;
        offlineRebuildMap();
        saveOfflineIndex();
        cleanup();
        syncOfflineButtons();
        syncOfflineSettings();
        return { ok: true };
      });
    }).catch(function (err) {
      cleanup();
      var reason = offlineReasonFromError(err);
      if (offlineSupported() && reason !== 'aborted') {
        try { offlineOpenCache().then(function (c) { return c.delete(url); }).catch(function () {}); } catch (e4) {}
      }
      syncOfflineButtons();
      syncOfflineSettings();
      return fail(reason);
    });
  }

  function offlineDelete(url, opts) {
    opts = opts || {};
    url = normalizeUrl(url);
    var existed = isOfflineCached(url);
    if (state.offlineAbort[url]) { try { state.offlineAbort[url](); } catch (e) {} }
    state.offlineItems = state.offlineItems.filter(function (x) { return x.url !== url; });
    offlineRebuildMap();
    saveOfflineIndex();
    var p = offlineSupported() ? offlineOpenCache().then(function (c) { return c.delete(url); }).catch(function () { return false; }) : Promise.resolve(false);
    return p.then(function () {
      syncOfflineButtons();
      syncOfflineSettings();
      if (existed && !opts.silent) showToast('حُذف الملف من الاستماع دون اتصال');
      return existed;
    });
  }

  function offlineDeleteAll(opts) {
    opts = opts || {};
    state.offlineEpoch = (state.offlineEpoch || 0) + 1;
    if (state.offlineJob) {
      state.offlineJob.cancel = true;
      if (state.offlineJob.abortCurrent) { try { state.offlineJob.abortCurrent(); } catch (e) {} }
    }
    var keys = Object.keys(state.offlineAbort);
    for (var i = 0; i < keys.length; i++) {
      try { state.offlineAbort[keys[i]](); } catch (e2) {}
    }
    state.offlineItems = [];
    offlineRebuildMap();
    saveOfflineIndex();
    var p = offlineSupported() ? window.caches.delete(OFFLINE_CACHE).catch(function () { return false; }) : Promise.resolve(false);
    return p.then(function () {
      syncOfflineButtons();
      syncOfflineSettings();
      if (!opts.silent) showToast('حُذفت كل الملفات المحفوظة');
    });
  }

  function offlinePlaylistEntries(ep) {
    var out = [];
    if (!ep || ep.status !== 'ready' || !ep.items) return out;
    for (var i = 0; i < ep.items.length; i++) {
      var it = ep.items[i];
      var u = normalizeUrl((it && it.url) || '');
      if (!isHttpUrl(u)) continue;
      out.push({
        url: u,
        title: it.title || ('الحلقة ' + (i + 1)),
        playlistId: ep.key || '',
        playlistKind: ep.kind === 'quran' ? 'quran' : 'feed',
        playlistTitle: (ep.node && ep.node.title) || '',
        index: i
      });
    }
    return out;
  }

  function offlineTogglePlaylist() {
    var ep = state.episodes;
    if (!ep || ep.status !== 'ready' || !ep.items || !ep.items.length) return;
    var existing = state.offlineJob;
    if (existing && !existing.finished) {
      if (existing.playlistId === ep.key) {
        existing.cancel = true;
        if (existing.abortCurrent) { try { existing.abortCurrent(); } catch (e) {} }
        showToast('جارٍ إيقاف الحفظ…');
        syncOfflineButtons();
        return;
      }
      showToast('هناك حفظ جارٍ لقائمة أخرى — أوقفه أولًا');
      return;
    }
    if (!offlineSupported()) {
      showToast(offlineErrorMessage('unsupported'));
      haptic('error');
      return;
    }
    var entries = offlinePlaylistEntries(ep);
    var todo = entries.filter(function (x) { return !isOfflineCached(x.url); });
    if (!todo.length) {
      showToast('كل حلقات القائمة محفوظة للاستماع دون اتصال');
      return;
    }
    var job = {
      playlistId: ep.key,
      title: (ep.node && ep.node.title) || '',
      total: entries.length,
      done: entries.length - todo.length,
      failed: 0,
      failReason: '',
      cancel: false,
      finished: false,
      abortCurrent: null
    };
    state.offlineJob = job;
    syncOfflineButtons();
    syncOfflineSettings();
    haptic('select');
    var pos = 0;
    function finish() {
      if (job.finished) return;
      job.finished = true;
      job.abortCurrent = null;
      if (state.offlineJob === job) state.offlineJob = null;
      syncOfflineButtons();
      syncOfflineSettings();
      if (job.cancel) {
        showToast('أُوقف الحفظ — حُفظ ' + fmtInt(job.done) + ' من ' + fmtInt(job.total));
      } else if (job.failed) {
        showToast('حُفظ ' + fmtInt(job.done) + ' من ' + fmtInt(job.total) + ' — ' + offlineErrorMessage(job.failReason || 'network'));
      } else {
        showToast('حُفظت القائمة للاستماع دون اتصال (' + resumeCountLabel(job.done) + ')');
      }
      haptic(job.failed || job.cancel ? 'error' : 'success');
    }
    function next() {
      if (job.finished) return;
      if (job.cancel) { finish(); return; }
      if (pos >= todo.length) { finish(); return; }
      var entry = todo[pos++];
      syncOfflineButtons();
      offlineSaveItem(entry, {
        silent: true,
        isCancelled: function () { return job.cancel; },
        registerAbort: function (fn) { job.abortCurrent = fn; }
      }).then(function (res) {
        if (job.finished) return;
        job.abortCurrent = null;
        if (job.cancel) { finish(); return; }
        if (res && res.ok) job.done++;
        else {
          job.failed++;
          if (!job.failReason && res && res.reason) job.failReason = res.reason;
        }
        syncOfflineButtons();
        syncOfflineSettings();
        next();
      });
    }
    next();
  }

  function updateSheetOffline() {
    var btn = $('#sheetOfflineBtn'), label = $('#sheetOfflineLabel');
    if (!btn) return;
    var item = currentItem();
    var supported = offlineSupported();
    var url = item ? normalizeUrl(item.url || '') : '';
    var cached = !!(url && isOfflineCached(url));
    var saving = !!(url && state.offlineSaving[url]);
    btn.hidden = !supported;
    btn.disabled = !item || !supported;
    btn.setAttribute('aria-pressed', cached ? 'true' : 'false');
    btn.classList.toggle('is-on', cached);
    btn.classList.toggle('is-saving', saving);
    btn.setAttribute('aria-label', saving ? 'جارٍ حفظ الملف للاستماع دون اتصال' : cached ? 'حذف الملف الحالي من الاستماع دون اتصال' : 'حفظ الملف الحالي للاستماع دون اتصال');
    if (label) label.textContent = saving ? 'جارٍ الحفظ…' : cached ? 'محفوظ دون اتصال' : 'حفظ دون اتصال';
  }

  function syncOfflineButtons() {
    var supported = offlineSupported();
    if (state.episodes && state.episodes.status === 'ready' && state.episodes.items) {
      var rows = $$('.ep-row[data-ep-index]', view);
      for (var i = 0; i < rows.length; i++) {
        var btn = $('.ep-offline', rows[i]);
        if (!btn) continue;
        var idx = Number(rows[i].getAttribute('data-ep-index'));
        var it = state.episodes.items[idx];
        if (!it) continue;
        var u = normalizeUrl(it.url || '');
        var cached = !!u && isOfflineCached(u);
        var saving = !!u && !!state.offlineSaving[u];
        var sig = (cached ? '1' : '0') + (saving ? 's' : '');
        if (btn.getAttribute('data-offline-state') === sig) continue;
        btn.setAttribute('data-offline-state', sig);
        btn.setAttribute('aria-pressed', cached ? 'true' : 'false');
        btn.classList.toggle('is-saving', saving);
        btn.setAttribute('aria-label', (saving ? 'جارٍ حفظ الملف للاستماع دون اتصال: ' : cached ? 'حذف من الاستماع دون اتصال: ' : 'حفظ للاستماع دون اتصال: ') + (it.title || ''));
        btn.setAttribute('title', saving ? 'جارٍ الحفظ…' : cached ? 'محفوظ للاستماع دون اتصال — اضغط للحذف' : 'حفظ للاستماع دون اتصال');
      }
    }
    var plBtn = $('#offlinePlaylistBtn');
    if (plBtn) {
      var label = $('.offline-btn-label', plBtn);
      var ep = state.episodes;
      var entries = offlinePlaylistEntries(ep);
      var total = entries.length;
      var cachedN = 0;
      for (var k = 0; k < entries.length; k++) if (isOfflineCached(entries[k].url)) cachedN++;
      var job = state.offlineJob;
      var active = !!(job && !job.finished && ep && job.playlistId === ep.key);
      var stateName = 'idle', text = 'حفظ للاستماع دون اتصال', disabled = !supported || !total;
      if (!supported) text = 'غير مدعوم';
      else if (!ep || ep.status !== 'ready' || !total) text = 'حفظ للاستماع دون اتصال';
      else if (active) { stateName = 'saving'; text = 'إيقاف الحفظ (' + fmtInt(Math.min(job.done, job.total)) + '/' + fmtInt(job.total) + ')'; }
      else if (cachedN >= total && total > 0) { stateName = 'cached'; text = 'محفوظة دون اتصال'; }
      else if (cachedN > 0) { stateName = 'partial'; text = 'إكمال الحفظ (' + fmtInt(cachedN) + '/' + fmtInt(total) + ')'; }
      plBtn.disabled = disabled;
      plBtn.setAttribute('aria-pressed', stateName === 'cached' ? 'true' : 'false');
      plBtn.setAttribute('data-offline-state', stateName);
      plBtn.classList.toggle('is-on', stateName === 'cached');
      plBtn.classList.toggle('is-saving', stateName === 'saving');
      if (label) label.textContent = text;
      plBtn.setAttribute('aria-label', stateName === 'saving' ? 'إيقاف حفظ القائمة للاستماع دون اتصال' : stateName === 'cached' ? 'القائمة محفوظة للاستماع دون اتصال' : 'حفظ القائمة للاستماع دون اتصال');
    }
    updateSheetOffline();
  }

  function syncOfflineSettings() {
    if (!settingsSheet) return;
    var supported = offlineSupported();
    var summaryEl = $('#offlineSummary', settingsSheet);
    var listEl = $('#offlineList', settingsSheet);
    var clearBtn = $('#offlineClearAll', settingsSheet);
    var items = state.offlineItems || [];
    if (summaryEl) {
      if (!supported) {
        summaryEl.textContent = 'الاستماع دون اتصال غير مدعوم في هذا المتصفح.';
      } else if (!items.length) {
        summaryEl.textContent = 'لا توجد ملفات محفوظة. افتح قائمة أو حلقة ثم اضغط «حفظ للاستماع دون اتصال» — تُحفظ على هذا الجهاز فقط.';
      } else {
        var total = offlineTotalBytes();
        var baseText = fmtInt(items.length) + ' ملف محفوظ • الحجم ' + fmtBytes(total);
        summaryEl.textContent = baseText;
        if (navigator.storage && typeof navigator.storage.estimate === 'function') {
          var rev = ++state.offlineEstRev;
          navigator.storage.estimate().then(function (est) {
            if (rev !== state.offlineEstRev) return;
            if (!est) return;
            var usage = Number(est.usage) || 0, quota = Number(est.quota) || 0;
            if (usage > 0) {
              summaryEl.textContent = baseText + ' • مستخدم من التخزين ' + fmtBytes(usage) + (quota > 0 ? ' من ' + fmtBytes(quota) : '');
            }
          }).catch(function () {});
        }
      }
    }
    if (clearBtn) {
      clearBtn.hidden = !supported || !items.length;
      clearBtn.disabled = !items.length;
      clearBtn.textContent = state.offlineClearArmed ? 'تأكيد الحذف؟' : 'حذف الكل';
      clearBtn.classList.toggle('is-danger', state.offlineClearArmed);
    }
    if (listEl) {
      if (!items.length) {
        listEl.innerHTML = supported ? '' : '<p class="offline-empty">استخدم متصفحًا أو إصدارًا أحدث من تيليجرام لدعم الحفظ دون اتصال.</p>';
      } else {
        listEl.innerHTML = items.map(function (m) {
          var parts = [];
          if (m.playlistTitle) parts.push(m.playlistTitle);
          if (m.size > 0) parts.push(fmtBytes(m.size));
          var sub = parts.join(' • ');
          return '<div class="offline-item" data-offline-url="' + esc(m.url) + '">' +
            '<span class="offline-item-icon" aria-hidden="true">' + icon('offline') + '</span>' +
            '<span class="offline-item-text">' +
              '<b class="offline-item-title">' + esc(m.title) + '</b>' +
              (sub ? '<small class="offline-item-sub">' + esc(sub) + '</small>' : '') +
            '</span>' +
            '<button class="ep-act offline-item-del" type="button" data-action="offline-delete" data-offline-url="' + esc(m.url) + '" aria-label="' + esc('حذف من الاستماع دون اتصال: ' + m.title) + '" title="حذف الملف المحفوظ">' + icon('trash') + '</button>' +
          '</div>';
        }).join('');
      }
    }
  }

  function offlineClearClick() {
    var btn = $('#offlineClearAll');
    if (!btn) return;
    if (!state.offlineClearArmed) {
      state.offlineClearArmed = true;
      clearTimeout(state.offlineClearTimer);
      state.offlineClearTimer = setTimeout(function () {
        state.offlineClearArmed = false;
        syncOfflineSettings();
      }, 4000);
      syncOfflineSettings();
      return;
    }
    state.offlineClearArmed = false;
    clearTimeout(state.offlineClearTimer);
    offlineDeleteAll();
  }

  // ==========================================================================
  // البحث في المكتبة (شخصيات + أقسام + قوائم + قرّاء القرآن)
  // ==========================================================================

  function normalizeAr(s) {
    return String(s == null ? '' : s).toLowerCase()
      .replace(/[\u0617-\u061A\u064B-\u0652\u0670\u0640\u06D6-\u06ED]/g, '')
      .replace(/[أإآٱ]/g, 'ا')
      .replace(/ى/g, 'ي')
      .replace(/ة/g, 'ه')
      .replace(/ؤ/g, 'و')
      .replace(/ئ/g, 'ي');
  }

  function buildSearchIndex() {
    if (state.searchIndex) return state.searchIndex;
    var idx = [];
    var c = state.catalog;
    (c.personalities || []).forEach(function (s) {
      idx.push({
        type: 'personality', title: s.name,
        sub: (s.tagline ? s.tagline + ' • ' : '') + fmtInt(s.counts.playlists) + ' قائمة',
        href: '#/personality/' + encodeURIComponent(s.folder), icon: 'book', nTitle: normalizeAr(s.name)
      });
      (function walk(node, personality) {
        (node.children || []).forEach(function (ch) {
          if (ch.type === 'category') {
            var sub = (personality.shortName || personality.name) + ' • ' + fmtInt(ch.counts.playlists) + ' قائمة • ' + fmtInt(ch.counts.episodes) + ' حلقة';
            idx.push({
              type: 'category', title: ch.name, sub: sub,
              href: '#/category/' + encodeURIComponent(ch.id.indexOf('folder:') === 0 ? ch.id.slice(7) : ch.id),
              icon: 'book', nTitle: normalizeAr(ch.name), nSub: normalizeAr(sub)
            });
            walk(ch, personality);
          } else if (ch.type === 'playlist') {
            var psub = (personality.shortName || personality.name) + ' • ' + fmtInt(ch.episodeCount) + ' حلقة';
            idx.push({
              type: 'playlist', title: ch.title, sub: psub,
              href: '#/playlist/' + encodeURIComponent(ch.id),
              icon: 'play', nTitle: normalizeAr(ch.title), nSub: normalizeAr(psub)
            });
          }
        });
      })(s, s);
    });
    if (c.quran) {
      var q = c.quran;
      idx.push({
        type: 'personality', title: q.name,
        sub: (q.subtitle ? q.subtitle + ' • ' : '') + fmtInt(q.counts.episodes) + ' تلاوة',
        href: '#/quran', icon: 'rub', nTitle: normalizeAr(q.name)
      });
      (q.children || []).forEach(function (ch) {
        var qsub = q.name + ' • ' + fmtInt(ch.episodeCount) + ' ' + (ch.itemLabel || 'سورة');
        idx.push({
          type: 'playlist', title: ch.title, sub: qsub,
          href: '#/quran/' + encodeURIComponent(ch.id.indexOf('quran:') === 0 ? ch.id.slice(6) : ch.id),
          icon: 'rub', nTitle: normalizeAr(ch.title), nSub: normalizeAr(qsub)
        });
      });
    }
    state.searchIndex = idx;
    return idx;
  }

  function runSearch(q) {
    var nq = normalizeAr(q).trim();
    if (!nq) return [];
    var tokens = nq.split(/\s+/).filter(Boolean);
    var idx = buildSearchIndex();
    var out = [];
    for (var i = 0; i < idx.length; i++) {
      var e = idx[i];
      var hay = e.nTitle + ' ' + (e.nSub || '');
      var all = true;
      for (var t = 0; t < tokens.length; t++) {
        if (hay.indexOf(tokens[t]) < 0) { all = false; break; }
      }
      if (!all) continue;
      var score = 0;
      if (e.nTitle === nq) score += 14;
      else if (e.nTitle.indexOf(tokens[0]) === 0) score += 8;
      else if (e.nTitle.indexOf(tokens[0]) >= 0) score += 5;
      if (e.nTitle.indexOf(nq) >= 0) score += 4;
      if (e.type === 'personality') score += 2;
      else if (e.type === 'category') score += 1;
      out.push({ e: e, score: score, i: i });
    }
    out.sort(function (a, b) { return b.score - a.score || a.i - b.i; });
    return out.map(function (x) { return x.e; });
  }

  // ---------- البحث في عناوين الحلقات (فهرس منفصل search-index.json يُحمَّل عند أول بحث) ----------

  function episodeOwnerMeta(pid) {
    if (pid.indexOf('quran:') === 0) {
      var qn = findQuranPlaylist(pid.slice(6));
      var q = state.catalog && state.catalog.quran;
      if (!qn) return null;
      return {
        ownerKey: 'quran', owner: q ? q.name : 'القرآن الكريم', playlist: qn.title, icon: 'rub',
        href: '#/quran/' + encodeURIComponent(pid.slice(6))
      };
    }
    var node = findFeedPlaylist(pid);
    if (!node) return null;
    var sh = personalityOfFeed(pid);
    return {
      ownerKey: 'personality:' + (sh ? sh.folder || sh.id : ''), owner: sh ? (sh.shortName || sh.name) : '', playlist: node.title, icon: 'play',
      href: '#/playlist/' + encodeURIComponent(pid)
    };
  }

  function ensureEpisodeIndex() {
    if (state.search.epIndex) return Promise.resolve(state.search.epIndex);
    if (state.search.epPromise) return state.search.epPromise;
    state.search.epLoading = true;
    state.search.epFailed = false;
    var p = fetch('search-index.json', { headers: { Accept: 'application/json' } }).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    }).then(function (data) {
      if (!data || data.version !== 1 || !data.tracks || typeof data.tracks !== 'object' || Array.isArray(data.tracks)) {
        throw new Error('صيغة فهرس البحث غير صالحة');
      }
      var list = [];
      var keys = Object.keys(data.tracks);
      for (var k = 0; k < keys.length; k++) {
        var pid = keys[k];
        var titles = data.tracks[pid];
        if (!Array.isArray(titles) || !titles.length) continue;
        var meta = episodeOwnerMeta(pid);
        if (!meta) continue;
        var sub = meta.owner ? (meta.owner + ' • ' + meta.playlist) : meta.playlist;
        for (var i = 0; i < titles.length; i++) {
          var t = titles[i];
          if (typeof t !== 'string' || !t) continue;
          list.push({
            type: 'episode', title: t, sub: sub, playlistId: pid, epIndex: i, href: meta.href, icon: meta.icon,
            ownerKey: meta.ownerKey, nTitle: normalizeAr(t)
          });
        }
      }
      state.search.epIndex = list;
      state.search.epLoading = false;
      state.search.epFailed = false;
      return list;
    }).catch(function () {
      state.search.epLoading = false;
      state.search.epFailed = true;
      state.search.epPromise = null;
      return null;
    });
    state.search.epPromise = p;
    return p;
  }

  function runEpisodeSearch(q) {
    var list = state.search.epIndex;
    if (!list || !list.length) return [];
    var nq = normalizeAr(q).trim();
    if (!nq) return [];
    var tokens = nq.split(/\s+/).filter(Boolean);
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var e = list[i];
      var hay = e.nTitle;
      var all = true;
      for (var t = 0; t < tokens.length; t++) {
        if (hay.indexOf(tokens[t]) < 0) { all = false; break; }
      }
      if (!all) continue;
      var score = 0;
      if (hay === nq) score += 16;
      else if (hay.indexOf(nq) === 0) score += 12;
      else if (hay.indexOf(nq) >= 0) score += 8;
      if (e.nTitle.indexOf(tokens[0]) >= 0) score += 2;
      out.push({ e: e, score: score, i: i });
    }
    out.sort(function (a, b) { return b.score - a.score || a.i - b.i; });
    // في كل درجة أهمية نتناوب بين الشخصيات/القرّاء حتى لا تحتكر قائمة أو شخصية واحدة أول النتائج
    var ordered = [];
    var p = 0;
    while (p < out.length) {
      var sc = out[p].score;
      var pe = p;
      while (pe < out.length && out[pe].score === sc) pe++;
      var groups = [];
      var gmap = Object.create(null);
      for (var k = p; k < pe; k++) {
        var g = out[k].e.ownerKey;
        if (!gmap[g]) { gmap[g] = []; groups.push(gmap[g]); }
        gmap[g].push(out[k].e);
      }
      for (var pos = 0; ; pos++) {
        var any = false;
        for (var gi = 0; gi < groups.length; gi++) {
          if (pos < groups[gi].length) { ordered.push(groups[gi][pos]); any = true; }
        }
        if (!any) break;
      }
      p = pe;
    }
    return ordered;
  }

  function searchRowHtml(e) {
    return '<a class="pl-row sr-row" data-kind="' + (e.type === 'playlist' ? 'feed' : e.type) + '" href="' + e.href + '" role="listitem">' +
      '<span class="pl-icon" aria-hidden="true">' + icon(e.icon) + '</span>' +
      '<span class="pl-text">' +
        '<span class="pl-row-title">' + esc(e.title) + '</span>' +
        '<span class="pl-row-meta">' + esc(e.sub) + '</span>' +
      '</span>' +
      icon('chevron', 'chev icon-dir') +
    '</a>';
  }

  function episodeRowHtml(e) {
    return '<a class="pl-row sr-row sr-ep" href="' + e.href + '" role="listitem" data-ep-key="' + esc(e.playlistId) + '" data-ep-index="' + e.epIndex + '" data-ep-title="' + esc(e.title) + '">' +
      '<span class="pl-icon" aria-hidden="true">' + icon(e.icon) + '</span>' +
      '<span class="pl-text">' +
        '<span class="pl-row-title">' + esc(e.title) + '</span>' +
        '<span class="pl-row-meta">' + esc(e.sub) + '</span>' +
      '</span>' +
      icon('chevron', 'chev icon-dir') +
    '</a>';
  }

  function searchPanelHtml() {
    var q = state.search.q.trim();
    if (!q) return '';
    var catRes = runSearch(q);
    var epRes = runEpisodeSearch(q);
    var loading = state.search.epLoading && !state.search.epIndex;
    var failed = state.search.epFailed && !state.search.epIndex;
    var total = catRes.length + epRes.length;
    var limit = Math.max(20, state.search.limit || 40);
    var shownCat = catRes.slice(0, limit);
    var shownEp = epRes.slice(0, limit);
    var html = '<div class="search-head"><h2 class="search-title">نتائج البحث</h2><span class="search-count"><span class="num">' + fmtInt(total) + '</span> نتيجة</span></div>';
    if (!total) {
      if (loading) {
        return html + '<div class="loading-line" role="status"><span class="spinner" aria-hidden="true"></span><span>جارٍ البحث في عناوين الحلقات…</span></div>';
      }
      return html + '<div class="state-box">' +
        '<span class="state-icon" aria-hidden="true">' + icon('search') + '</span>' +
        '<h3>لا توجد نتائج</h3>' +
        '<p>جرّب كلمة أقصر أو جزءًا من عنوان حلقة أو درس أو قسم أو قارئ.</p>' +
        (failed ? '<div class="state-actions"><button class="btn btn-gold btn-small" type="button" data-action="search-ep-retry">' + icon('refresh') + '<span>إعادة محاولة البحث في الحلقات</span></button></div>' : '') +
        '</div>';
    }
    if (shownCat.length) {
      html += '<div class="row-list" role="list">' + shownCat.map(searchRowHtml).join('') + '</div>';
    }
    if (shownEp.length) {
      html += '<div class="search-subhead"><h3 class="search-subtitle">حلقات مطابقة</h3><span class="search-count"><span class="num">' + fmtInt(epRes.length) + '</span> حلقة</span></div>';
      html += '<div class="row-list" role="list">' + shownEp.map(episodeRowHtml).join('') + '</div>';
    } else if (loading) {
      html += '<div class="loading-line" role="status"><span class="spinner" aria-hidden="true"></span><span>جارٍ البحث في عناوين الحلقات…</span></div>';
    } else if (failed) {
      html += '<div class="search-note" role="status"><span>تعذّر تحميل فهرس الحلقات الآن — النتائج أعلاه من أسماء الشخصيات والأقسام والقوائم فقط.</span><button class="btn btn-ghost btn-small" type="button" data-action="search-ep-retry">' + icon('refresh') + '<span>إعادة المحاولة</span></button></div>';
    }
    var shown = shownCat.length + shownEp.length;
    if (total > shown) {
      html += '<button class="btn btn-ghost btn-small search-more" type="button" data-action="search-more">عرض المزيد (<span class="num">' + fmtInt(total - shown) + '</span>)</button>';
    }
    return html;
  }

  function updateSearchView() {
    var panel = $('#searchPanel'), body = $('#homeBody'), clear = $('#searchClear'), input = $('#searchInput');
    if (!panel || !body) return;
    var q = state.search.q.trim();
    if (clear) clear.hidden = !q;
    if (!q) {
      panel.hidden = true;
      panel.innerHTML = '';
      body.hidden = false;
      return;
    }
    body.hidden = true;
    panel.hidden = false;
    panel.innerHTML = searchPanelHtml();
    if (input && input.value !== state.search.q) input.value = state.search.q;
  }

  function refreshSearchAfterIndex(pending) {
    if (!pending) return;
    pending.then(function () {
      if (state.search.q.trim()) updateSearchView();
    });
  }

  function clearSearch() {
    state.search.q = '';
    state.search.limit = 40;
    var input = $('#searchInput');
    if (input) input.value = '';
    updateSearchView();
    if (input) { try { input.focus({ preventScroll: true }); } catch (e) {} }
  }

  // ==========================================================================
  // المفضلة
  // ==========================================================================

  function isFav(url) {
    var u = normalizeUrl(url || '');
    return !!(u && state.favMap[u]);
  }

  function isFavPersonality(folder) {
    folder = String(folder || '');
    return !!(folder && state.favPersonalitySet[folder]);
  }

  function isFavPlaylist(id) {
    id = String(id || '');
    return !!(id && state.favPlaylistMap[id]);
  }

  function favHeartsHtml() {
    return '<svg class="icon ic-heart" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-heart"></use></svg>' +
      '<svg class="icon ic-heart-on" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-heart-fill"></use></svg>';
  }

  function syncFavToggleBtn(btn, on, addLabel, removeLabel) {
    if (!btn) return;
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.setAttribute('aria-label', on ? removeLabel : addLabel);
    btn.classList.toggle('is-on', !!on);
    var lab = btn.querySelector('.fav-btn-label');
    if (lab) lab.textContent = on ? 'في المفضلة' : 'المفضلة';
  }

  function syncFavButtons() {
    if (state.episodes && state.episodes.status === 'ready' && state.episodes.items) {
      var rows = $$('.ep-row[data-ep-index]', view);
      for (var i = 0; i < rows.length; i++) {
        var btn = $('.ep-fav', rows[i]);
        if (!btn) continue;
        var idx = Number(rows[i].getAttribute('data-ep-index'));
        var it = state.episodes.items[idx];
        if (!it) continue;
        var on = isFav(it.url);
        var sig = on ? '1' : '0';
        if (btn.getAttribute('data-fav-state') === sig) continue;
        btn.setAttribute('data-fav-state', sig);
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
        btn.setAttribute('aria-label', (on ? 'إزالة من المفضلة: ' : 'إضافة إلى المفضلة: ') + it.title);
      }
    }
    var sb = view.querySelector('[data-action="toggle-fav-personality"]');
    if (sb) {
      var folder = sb.getAttribute('data-folder') || '';
      var s = findPersonality(folder);
      syncFavToggleBtn(sb, isFavPersonality(folder), 'إضافة الشخصية إلى المفضلة', 'إزالة الشخصية من المفضلة');
      if (s) sb.setAttribute('title', isFavPersonality(folder) ? 'إزالة ' + s.name + ' من المفضلة' : 'إضافة ' + s.name + ' إلى المفضلة');
    }
    var pbtns = $$('[data-action="toggle-fav-playlist"]', view);
    for (var pi = 0; pi < pbtns.length; pi++) {
      var pb = pbtns[pi];
      var pid = pb.getAttribute('data-playlist-id') || '';
      var pOn = isFavPlaylist(pid);
      syncFavToggleBtn(pb, pOn, 'إضافة قائمة التشغيل إلى المفضلة', 'إزالة قائمة التشغيل من المفضلة');
      pb.setAttribute('title', pOn ? 'إزالة قائمة التشغيل من المفضلة' : 'إضافة قائمة التشغيل إلى المفضلة');
    }
  }

  function updateSheetFav() {
    var btn = $('#sheetFavBtn'), label = $('#sheetFavLabel');
    if (!btn) return;
    var item = currentItem();
    var on = !!(item && isFav(item.url));
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.setAttribute('aria-label', on ? 'إزالة الحلقة الحالية من المفضلة' : 'إضافة الحلقة الحالية إلى المفضلة');
    if (label) label.textContent = on ? 'في المفضلة' : 'المفضلة';
  }

  function afterFavoriteChange() {
    syncFavButtons();
    updateSheetFav();
    if (state.route && state.route.name === 'favorites') renderFavorites();
  }

  function toggleFavPersonality(folder) {
    var s = findPersonality(folder);
    if (!s) return false;
    var on = isFavPersonality(folder);
    if (on) {
      setFavPersonalities(state.favPersonalities.filter(function (x) { return x.folder !== folder; }));
    } else {
      var list = state.favPersonalities.slice();
      list.unshift({ folder: folder, addedAt: Date.now() });
      setFavPersonalities(list);
    }
    state.favPersonalitiesAt = Math.max(Date.now(), (state.favPersonalitiesAt || 0) + 1);
    persistPrefs();
    afterFavoriteChange();
    haptic(on ? 'select' : 'success');
    showToast(on ? 'أُزيلت الشخصية من المفضلة' : 'أُضيفت الشخصية إلى المفضلة');
    return !on;
  }

  function favPlaylistEntryForNode(node) {
    if (!node || !node.id) return null;
    var isQ = node.kind === 'quran' || String(node.id).indexOf('quran:') === 0;
    var subtitle = '';
    if (isQ) {
      var q = state.catalog && state.catalog.quran;
      subtitle = q ? (q.name || 'القرآن الكريم') : 'القرآن الكريم';
    } else {
      var sh = personalityOfFeed(node.id);
      subtitle = sh ? (sh.shortName || sh.name) : '';
    }
    return {
      id: String(node.id),
      kind: isQ ? 'quran' : 'feed',
      title: String(node.title || ''),
      subtitle: subtitle,
      itemLabel: String(node.itemLabel || (isQ ? 'سورة' : 'الحلقة'))
    };
  }

  function toggleFavPlaylist(id) {
    id = String(id || '');
    if (!id) return false;
    var isQ = id.indexOf('quran:') === 0;
    var node = isQ ? findQuranPlaylist(id.slice(6)) : findFeedPlaylist(id);
    if (!node) return false;
    var on = isFavPlaylist(id);
    if (on) {
      setFavPlaylists(state.favPlaylists.filter(function (x) { return x.id !== id; }));
    } else {
      var entry = favPlaylistEntryForNode(node);
      if (!entry) return false;
      entry.addedAt = Date.now();
      var list = state.favPlaylists.slice();
      list.unshift(entry);
      setFavPlaylists(list);
    }
    state.favPlaylistsAt = Math.max(Date.now(), (state.favPlaylistsAt || 0) + 1);
    persistPrefs();
    afterFavoriteChange();
    haptic(on ? 'select' : 'success');
    showToast(on ? 'أُزيلت القائمة من المفضلة' : 'أُضيفت القائمة إلى المفضلة');
    return !on;
  }

  function favEntryForEpisode(epState, idx) {
    if (!epState || !epState.items) return null;
    var it = epState.items[idx];
    if (!it) return null;
    var isQ = epState.kind === 'quran';
    var meta = playlistMeta(epState);
    return {
      url: it.url, title: it.title, source: epState.playlistSource || it.url, durationSec: it.durationSec || 0,
      playlistId: epState.key, playlistKind: isQ ? 'quran' : 'feed', playlistTitle: epState.node.title || '',
      playlistSubtitle: meta.subtitle || '', cover: meta.cover || null, itemLabel: meta.itemLabel || 'الحلقة', itemIndex: idx
    };
  }

  function favEntryForCurrent() {
    var item = currentItem();
    if (!item) return null;
    if (item._fav) {
      // نُعيد البيانات الأصلية للحلقة عند إعادة حفظها من قائمة المفضلة
      var f = item._fav;
      return {
        url: f.url, title: f.title, source: f.source || f.url, durationSec: f.durationSec || 0,
        playlistId: f.playlistId || '', playlistKind: f.playlistKind || 'feed', playlistTitle: f.playlistTitle || '',
        playlistSubtitle: f.playlistSubtitle || '', cover: f.cover || null, itemLabel: f.itemLabel || 'الحلقة',
        itemIndex: f.itemIndex || 0, addedAt: f.addedAt || 0
      };
    }
    return {
      url: item.url, title: item.title, source: item.source || item.url, durationSec: item.durationSec || 0,
      playlistId: state.queuePlaylistId || '', playlistKind: state.queueKind || 'feed',
      playlistTitle: state.queueTitle || '', playlistSubtitle: state.queueSubtitle || '',
      cover: state.queueCover || null, itemLabel: state.queueItemLabel || 'الحلقة',
      itemIndex: (item._epIndex != null && state.queuePlaylistId) ? item._epIndex : Math.max(0, state.qIndex)
    };
  }

  function toggleFavorite(entry) {
    if (!entry) return false;
    var f = normalizeFav(entry);
    if (!f) return false;
    if (state.favMap[f.url]) {
      delete state.favMap[f.url];
      state.favs = state.favs.filter(function (x) { return x.url !== f.url; });
      persistPrefs();
      afterFavoriteChange();
      haptic('select');
      showToast('أُزيلت من المفضلة');
      return false;
    }
    f.addedAt = Date.now();
    state.favs.unshift(f);
    state.favMap[f.url] = f;
    while (state.favs.length > MAX_FAVS) {
      var old = state.favs.pop();
      if (old) delete state.favMap[old.url];
    }
    persistPrefs();
    afterFavoriteChange();
    haptic('success');
    showToast('أُضيفت إلى المفضلة');
    return true;
  }

  function favoritesListHtml() {
    return state.favs.map(function (f, i) {
      var dur = f.durationSec > 0 ? fmtClock(f.durationSec) : '';
      var sub = [f.playlistTitle, dur].filter(Boolean).join(' • ');
      var favShare = shareParamForFavorite(f);
      return '<div class="ep-row fav-row" role="listitem" data-fav-index="' + i + '" data-fav-url="' + esc(f.url) + '">' +
        '<button class="ep-main" type="button" data-action="play-fav" data-fav-index="' + i + '" aria-label="' + esc('تشغيل: ' + f.title) + '">' +
          '<span class="ep-index num" aria-hidden="true">' + fmtInt(i + 1) + '</span>' +
          '<span class="ep-text">' +
            '<span class="ep-title">' + esc(f.title) + '</span>' +
            (sub ? '<span class="ep-dur fav-sub">' + esc(sub) + '</span>' : '') +
          '</span>' +
          '<span class="ep-state" aria-hidden="true">' +
            '<svg class="icon icon-play" viewBox="0 0 24 24"><use href="#i-play"></use></svg>' +
            '<span class="eq"><i></i><i></i><i></i><i></i></span>' +
          '</span>' +
        '</button>' +
        (favShare ? '<button class="ep-act ep-share" type="button" data-action="share-fav" data-fav-index="' + i + '" aria-label="' + esc('مشاركة: ' + f.title) + '" title="مشاركة الحلقة">' + icon('share') + '</button>' : '') +
        '<button class="ep-act ep-dl" type="button" data-action="download-fav" data-fav-index="' + i + '" aria-label="' + esc('تحميل: ' + f.title) + '" title="تحميل الحلقة">' + icon('download') + '</button>' +
        '<button class="ep-act ep-fav" type="button" data-action="unfav" data-fav-index="' + i + '" aria-pressed="true" aria-label="' + esc('إزالة من المفضلة: ' + f.title) + '" title="إزالة من المفضلة">' +
          '<svg class="icon ic-heart" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-heart"></use></svg>' +
          '<svg class="icon ic-heart-on" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-heart-fill"></use></svg>' +
        '</button>' +
      '</div>';
    }).join('');
  }

  function favPersonalitiesSectionHtml() {
    var items = [];
    for (var i = 0; i < state.favPersonalities.length; i++) {
      var s = findPersonality(state.favPersonalities[i].folder);
      if (s) items.push(s);
    }
    if (!items.length) return '';
    var rows = items.map(function (s) {
      var art = (state.showImages && s.image)
        ? '<img src="' + esc(s.image) + '" alt="" referrerpolicy="no-referrer" data-fallback="1">'
        : '<img src="' + LOGO_SRC + '" alt="" class="is-logo">';
      return '<div class="fav-entity-row">' +
        '<a class="pl-row fav-entity-link" href="#/personality/' + encodeURIComponent(s.folder) + '">' +
          '<span class="fav-entity-art" aria-hidden="true">' + art + '</span>' +
          '<span class="pl-text">' +
            '<span class="pl-row-title">' + esc(s.name) + '</span>' +
            '<span class="pl-row-meta"><span class="num">' + fmtInt(s.counts.playlists) + '</span> قائمة <span class="dot" aria-hidden="true">•</span> <span class="num">' + fmtInt(s.counts.episodes) + '</span> حلقة</span>' +
          '</span>' +
          icon('chevron', 'chev icon-dir') +
        '</a>' +
        '<button class="ep-act ep-fav" type="button" data-action="unfav-personality" data-folder="' + esc(s.folder) + '" aria-pressed="true" aria-label="' + esc('إزالة من المفضلة: ' + s.name) + '" title="إزالة من المفضلة">' + favHeartsHtml() + '</button>' +
      '</div>';
    }).join('');
    return '<section class="fav-section" aria-labelledby="favPersonalitiesTitle">' +
      '<div class="section-head"><h2 class="section-title" id="favPersonalitiesTitle">الشخصيات</h2><span class="section-meta"><span class="num">' + fmtInt(items.length) + '</span></span></div>' +
      '<div class="row-list fav-entity-list">' + rows + '</div>' +
    '</section>';
  }

  function favPlaylistsSectionHtml() {
    var rows = [];
    for (var i = 0; i < state.favPlaylists.length; i++) {
      var f = state.favPlaylists[i];
      var isQ = f.kind === 'quran' || f.id.indexOf('quran:') === 0;
      var node = isQ ? findQuranPlaylist(f.id.slice(6)) : findFeedPlaylist(f.id);
      if (!node) continue;
      var href = isQ ? '#/quran/' + encodeURIComponent(f.id.slice(6)) : '#/playlist/' + encodeURIComponent(f.id);
      var info = favPlaylistEntryForNode(node) || f;
      var sub = info.subtitle ? esc(info.subtitle) + ' <span class="dot" aria-hidden="true">•</span> ' : '';
      var meta = sub + '<span class="num">' + fmtInt(node.episodeCount || 0) + '</span> ' + esc(isQ ? (node.itemLabel || 'سورة') : 'حلقة');
      rows.push('<div class="fav-entity-row">' +
        '<a class="pl-row fav-entity-link" href="' + href + '">' +
          '<span class="pl-icon" aria-hidden="true">' + icon(isQ ? 'rub' : 'play') + '</span>' +
          '<span class="pl-text">' +
            '<span class="pl-row-title">' + esc(node.title || f.title || 'قائمة تشغيل') + '</span>' +
            '<span class="pl-row-meta">' + meta + '</span>' +
          '</span>' +
          icon('chevron', 'chev icon-dir') +
        '</a>' +
        '<button class="ep-act ep-fav" type="button" data-action="unfav-playlist" data-playlist-id="' + esc(f.id) + '" aria-pressed="true" aria-label="' + esc('إزالة من المفضلة: ' + (node.title || f.title || '')) + '" title="إزالة من المفضلة">' + favHeartsHtml() + '</button>' +
      '</div>');
    }
    if (!rows.length) return '';
    return '<section class="fav-section" aria-labelledby="favPlaylistsTitle">' +
      '<div class="section-head"><h2 class="section-title" id="favPlaylistsTitle">قوائم التشغيل</h2><span class="section-meta"><span class="num">' + fmtInt(rows.length) + '</span></span></div>' +
      '<div class="row-list fav-entity-list">' + rows.join('') + '</div>' +
    '</section>';
  }

  function renderFavorites() {
    var favs = state.favs;
    var favPersonalityCount = 0;
    for (var si = 0; si < state.favPersonalities.length; si++) if (findPersonality(state.favPersonalities[si].folder)) favPersonalityCount++;
    var totalDur = 0;
    favs.forEach(function (f) { totalDur += Number(f.durationSec) || 0; });
    var chips = '<span class="chip">' + icon('book') + '<span><span class="num">' + fmtInt(favPersonalityCount) + '</span> شخصية</span></span>' +
      '<span class="chip">' + icon('play') + '<span><span class="num">' + fmtInt(state.favPlaylists.length) + '</span> قائمة</span></span>' +
      '<span class="chip">' + icon('heart') + '<span><span class="num">' + fmtInt(favs.length) + '</span> حلقة</span></span>' +
      (totalDur > 0 ? '<span class="chip">' + icon('clock') + '<span><span class="num">' + esc(fmtHours(totalDur)) + '</span></span></span>' : '');
    var html = '<div>' +
      '<header class="pl-head fav-head">' +
        '<div class="pl-kicker">' + icon('heart') + '<span>مكتبتك الخاصة</span></div>' +
        '<h1 class="pl-title">المفضلة</h1>' +
        '<div class="pl-meta-row">' + chips + '</div>' +
      '</header>';
    var body = '';
    if (favPersonalityCount) body += favPersonalitiesSectionHtml();
    if (state.favPlaylists.length) body += favPlaylistsSectionHtml();
    if (favs.length) {
      body += '<section class="fav-section" aria-labelledby="favEpsTitle">' +
        '<div class="section-head"><h2 class="section-title" id="favEpsTitle">الحلقات</h2><span class="section-meta"><span class="num">' + fmtInt(favs.length) + '</span> حلقة</span></div>' +
        '<div class="ep-list">' + favoritesListHtml() + '</div>' +
      '</section>';
    }
    if (!body) {
      html += '<div class="state-box">' +
        '<span class="state-icon" aria-hidden="true">' + icon('heart') + '</span>' +
        '<h3>لا توجد مفضلة بعد</h3>' +
        '<p>أضف أي شخصية أو قائمة تشغيل أو حلقة إلى المفضلة لتجدها هنا بسرعة.</p>' +
        '<div class="state-actions"><a class="btn btn-gold btn-small" href="#/">' + icon('book') + '<span>تصفّح المكتبة</span></a></div>' +
        '</div>';
    } else {
      html += body;
    }
    html += '</div>';
    setView(html);
    syncEpisodeHighlight();
  }

  // ========================================================================
  // «أكمل الإستماع»: شريط أفقي بكل الملفات التي فُتحت وتوقفت عند موضع
  // ========================================================================

  function resumePct(r) {
    if (!r || !(r.duration > 0)) return 0;
    return Math.max(0, Math.min(100, (r.position / r.duration) * 100));
  }

  function resumePosText(r) {
    if (!r) return '';
    if (r.position >= 1) return fmtClock(r.position) + (r.duration > 0 ? ' من ' + fmtClock(r.duration) : '');
    return 'من البداية';
  }

  function resumeMetaLine(r) {
    if (!r) return '';
    return [r.playlistTitle, resumePosText(r)].filter(Boolean).join(' • ');
  }

  function resumeCardHtml(r) {
    var key = resumeKeyOf(r);
    var aria = 'أكمل الإستماع: ' + r.title + ' — ' + resumePosText(r);
    return '<article class="resume-card" data-resume-key="' + esc(key) + '">' +
      '<button class="resume-main" type="button" data-action="resume" data-resume-key="' + esc(key) + '" aria-label="' + esc(aria) + '">' +
        '<span class="resume-art" aria-hidden="true">' +
          (r.cover ? '<img src="' + esc(r.cover) + '" alt="" referrerpolicy="no-referrer" data-fallback="1">' : icon(r.playlistKind === 'quran' ? 'rub' : 'book')) +
          '<span class="resume-play">' + icon('play') + '</span>' +
        '</span>' +
        '<span class="resume-body">' +
          '<span class="resume-title">' + esc(r.title) + '</span>' +
          '<span class="resume-sub" data-resume-sub>' + esc(resumeMetaLine(r)) + '</span>' +
          '<span class="resume-bar" aria-hidden="true"><i data-resume-bar style="width:' + resumePct(r).toFixed(1) + '%"></i></span>' +
        '</span>' +
      '</button>' +
      '<button class="resume-del" type="button" data-action="resume-remove" data-resume-key="' + esc(key) + '" aria-label="' + esc('إزالة ' + r.title + ' من أكمل الإستماع') + '" title="إزالة من أكمل الإستماع">' + icon('close') + '</button>' +
    '</article>';
  }

  function resumeStripHtml() {
    if (!state.resumes.length) return '';
    var cards = '';
    for (var i = 0; i < state.resumes.length; i++) cards += resumeCardHtml(state.resumes[i]);
    return '<section class="resume-strip" aria-label="أكمل الإستماع">' +
      '<div class="resume-head">' +
        '<span class="resume-kicker">' + icon('play') + 'أكمل الإستماع</span>' +
        '<span class="resume-count">' + esc(resumeCountLabel(state.resumes.length)) + '</span>' +
      '</div>' +
      '<div class="resume-scroller" id="resumeScroller">' + cards + '</div>' +
    '</section>';
  }

  function refreshResumeCard() {
    var slot = document.getElementById('homeResume');
    if (!slot) return;
    if (!state.resumes.length) { slot.innerHTML = ''; return; }
    var cards = slot.querySelectorAll('.resume-card');
    var same = cards.length === state.resumes.length;
    if (same) {
      for (var i = 0; i < cards.length; i++) {
        if (cards[i].getAttribute('data-resume-key') !== resumeKeyOf(state.resumes[i])) { same = false; break; }
      }
    }
    if (!same) { slot.innerHTML = resumeStripHtml(); return; }
    // تحديث المواضع مباشرة دون إعادة بناء الصف (حتى لا يقفز التمرير الأفقي)
    for (var j = 0; j < cards.length; j++) {
      var r = state.resumes[j];
      var sub = cards[j].querySelector('[data-resume-sub]');
      if (sub) sub.textContent = resumeMetaLine(r);
      var bar = cards[j].querySelector('[data-resume-bar]');
      if (bar) bar.style.width = resumePct(r).toFixed(1) + '%';
    }
  }

  // ---------- تيليجرام ----------

  function initTelegram() {
    if (!TG) return;
    try {
      TG.ready();
      TG.expand();
      applyTheme(currentTheme(), false);
      if (TG.BackButton && typeof TG.BackButton.onClick === 'function') TG.BackButton.onClick(onSystemBack);
    } catch (e) {}
  }

  function anySheetOpen() {
    return !!(state.sheetOpen || state.settingsOpen);
  }

  function syncTelegramBack() {
    if (!TG || !TG.BackButton) return;
    try {
      var show = anySheetOpen() || (state.route && state.route.name !== 'home');
      if (show) TG.BackButton.show(); else TG.BackButton.hide();
    } catch (e) {}
  }

  function onSystemBack() {
    if (state.settingsOpen) { closeSettings(); return; }
    if (state.sheetOpen) { closeSheet(); return; }
    goBack();
  }

  function goBack() {
    if (state.settingsOpen) { closeSettings(); return; }
    if (state.sheetOpen) { closeSheet(); return; }
    if (state.route && state.route.name === 'home') return;
    if (state.navDepth > 0) window.history.back();
    else location.hash = '#/';
  }

  // ---------- روابط startapp (الواجهة الرئيسية للتطبيق في تيليجرام) ----------

  // start_param في initDataUnsafe، أو tgWebAppStartParam في الاستعلام/الهاش، أو startapp في متصفح المعاينة
  function readStartapp() {
    var val = '';
    try {
      if (TG && TG.initDataUnsafe && TG.initDataUnsafe.start_param) val = String(TG.initDataUnsafe.start_param);
    } catch (e) {}
    if (!val) {
      try {
        var q = new URLSearchParams(location.search);
        val = q.get('tgWebAppStartParam') || q.get('startapp') || '';
      } catch (e) {}
    }
    if (!val) {
      var m = /(?:^|[#?&])tgWebAppStartParam=([^&]+)/.exec(location.hash || '');
      if (m) { try { val = decodeURIComponent(m[1]); } catch (e) { val = m[1]; } }
    }
    val = String(val || '').trim();
    // نفس قيود تيليجرام: أحرف لاتينية وأرقام و _ - فقط، وبطول 64 على الأكثر
    return /^[A-Za-z0-9_-]{1,64}$/.test(val) ? val : '';
  }

  function findFeedPlaylistsByShaPrefix(prefix) {
    var matches = [];
    function walk(node) {
      var kids = node && node.children;
      if (!kids) return;
      for (var i = 0; i < kids.length; i++) {
        var c = kids[i];
        if (c.type === 'playlist' && c.kind === 'feed' && c.sha && String(c.sha).toLowerCase().indexOf(prefix) === 0) matches.push(c);
        else if (c.type === 'category') walk(c);
      }
    }
    var personalities = state.catalog.personalities || [];
    for (var j = 0; j < personalities.length; j++) walk(personalities[j]);
    return matches;
  }

  function shareLinks() {
    return window.IslamShareLinks || null;
  }

  // يعيد مسار hash الداخلي المناسب أو '' إن كانت القيمة غير معروفة (فتُفتح الرئيسية)
  // قيم الملفات مثل pl_<sha>_<index> وquran_<قارئ>_<index> تفتح القائمة وتشغّل الحلقة تلقائيًا
  function resolveStartapp(param) {
    var SL = shareLinks();
    if (!SL || !state.catalog) return '';
    var res = SL.resolveStartappParam(param, {
      personalityFolder: function (key) {
        if (!Object.prototype.hasOwnProperty.call(STARTAPP_PERSONALITIES, key)) return '';
        var folder = STARTAPP_PERSONALITIES[key];
        return (folder && findPersonality(folder)) ? folder : '';
      },
      readerSlug: function (key) {
        var readers = (state.catalog.quran && state.catalog.quran.children) || [];
        for (var i = 0; i < readers.length; i++) {
          var id = String(readers[i].id || '');
          if (id.indexOf('quran:') === 0 && id.slice(6).toLowerCase() === key) return id.slice(6);
        }
        return '';
      },
      feedPlaylistByShaPrefix: function (sha) {
        var matches = findFeedPlaylistsByShaPrefix(sha);
        return matches.length === 1 ? matches[0].id : '';
      }
    });
    if (!res) return '';
    if (res.episode) state.pendingEpisode = res.episode;
    return res.hash || '';
  }

  // ---------- المشاركة (روابط تفتح التطبيق داخل تيليجرام) ----------

  function shareParamForPersonality(folder) {
    folder = String(folder || '');
    if (!folder) return '';
    for (var k in STARTAPP_PERSONALITIES) {
      if (Object.prototype.hasOwnProperty.call(STARTAPP_PERSONALITIES, k) && STARTAPP_PERSONALITIES[k] === folder) return k;
    }
    return '';
  }

  function playlistNodeById(id) {
    if (!id) return null;
    id = String(id);
    if (id.indexOf('quran:') === 0) return findQuranPlaylist(id.slice(6));
    return findFeedPlaylist(id);
  }

  function shareParamForPlaylistNode(node) {
    var SL = shareLinks();
    if (!SL || !node) return '';
    return SL.playlistParam(node.id, node.sha);
  }

  function shareParamForEpisode(node, index) {
    var SL = shareLinks();
    if (!SL || !node) return '';
    return SL.episodeParam(node.id, node.sha, index);
  }

  function shareParamForFavorite(f) {
    if (!f || !f.playlistId) return '';
    var node = playlistNodeById(f.playlistId);
    if (!node) return '';
    return shareParamForEpisode(node, f.itemIndex);
  }

  function shareSheetUrl(param, title) {
    var SL = shareLinks();
    if (!SL || !param) return '';
    var text = title ? (String(title).trim() + ' — إسلام بودكاست') : 'إسلام بودكاست';
    return SL.shareUrl(param, text);
  }

  // يفتح اختيار محادثة تيليجرام ويرسل رابط التطبيق (t.me/islampodcast_bot?startapp=...)
  function openShare(param, title) {
    var url = shareSheetUrl(param, title);
    if (!url) { showToast('رابط المشاركة غير متاح لهذا العنصر'); return; }
    haptic('select');
    try {
      if (TG && typeof TG.openTelegramLink === 'function') { TG.openTelegramLink(url); return; }
    } catch (e) {}
    try { window.open(url, '_blank', 'noopener,noreferrer'); } catch (e2) {}
  }

  function shareEpisode(epState, index) {
    if (!epState || !epState.node) return;
    var it = epState.items && epState.items[index];
    openShare(shareParamForEpisode(epState.node, index), (it && it.title) || epState.node.title || '');
  }

  // ---------- البحث في الكتالوج ----------

  function findPersonality(folder) {
    var list = state.catalog.personalities || [];
    for (var i = 0; i < list.length; i++) if (list[i].folder === folder) return list[i];
    return null;
  }

  function findCategoryIn(node, id) {
    if (!node || !node.children) return null;
    for (var i = 0; i < node.children.length; i++) {
      var c = node.children[i];
      if (c.type === 'category') {
        if (c.id === id) return c;
        var found = findCategoryIn(c, id);
        if (found) return found;
      }
    }
    return null;
  }

  function findCategoryById(id) {
    var personalities = state.catalog.personalities || [];
    for (var i = 0; i < personalities.length; i++) {
      var found = findCategoryIn(personalities[i], id);
      if (found) return found;
    }
    return null;
  }

  function findFeedPlaylist(id) {
    var personalities = state.catalog.personalities || [];
    function walk(node) {
      if (!node || !node.children) return null;
      for (var i = 0; i < node.children.length; i++) {
        var c = node.children[i];
        if (c.type === 'playlist' && c.kind === 'feed' && c.id === id) return c;
        if (c.type === 'category') { var f = walk(c); if (f) return f; }
      }
      return null;
    }
    for (var j = 0; j < personalities.length; j++) { var r = walk(personalities[j]); if (r) return r; }
    return null;
  }

  function findQuranPlaylist(slug) {
    var q = state.catalog.quran;
    if (!q || !q.children) return null;
    for (var i = 0; i < q.children.length; i++) {
      if (q.children[i].id === 'quran:' + slug) return q.children[i];
    }
    return null;
  }

  function parentCategoryOfFeed(id) {
    var idx = id.lastIndexOf('/');
    if (idx <= 0) return null;
    var dirPath = id.slice(0, idx);
    for (var i = 0; i < state.catalog.personalities.length; i++) {
      var f = findCategoryIn(state.catalog.personalities[i], 'folder:' + dirPath);
      if (f) return f;
    }
    return null;
  }

  function personalityOfFeed(id) {
    var folder = id.split('/')[0];
    return findPersonality(folder);
  }

  // ---------- الخلاصات (XML/OPML) ----------

  function feedUrlFor(node) {
    return node.kind === 'quran' ? node.feedUrl : rawUrl(node.id);
  }

  function getFeed(key, url) {
    if (state.feeds.has(key)) return state.feeds.get(key);
    var ctrl = (typeof AbortController === 'function') ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, 20000) : null;
    var opts = { mode: 'cors', credentials: 'omit', cache: 'no-cache' };
    if (ctrl) opts.signal = ctrl.signal;
    var p = fetch(url, opts).then(function (res) {
      if (!res.ok) throw new Error('تعذّر تحميل القائمة (HTTP ' + res.status + ')');
      return res.text();
    }).then(function (text) {
      var parsed = window.IslamRss.parseFeed(text, url);
      if (!parsed.items || !parsed.items.length) throw new Error('لا توجد حلقات في هذه القائمة');
      return parsed;
    }).catch(function (err) {
      if (err && err.name === 'AbortError') throw new Error('انتهت مهلة تحميل القائمة — تحقّق من الاتصال');
      throw err;
    });
    if (timer) {
      var clear = function () { clearTimeout(timer); timer = null; };
      p = p.then(function (v) { clear(); return v; }, function (e) { clear(); throw e; });
    }
    state.feeds.set(key, p);
    p.catch(function () { if (state.feeds.get(key) === p) state.feeds.delete(key); });
    return p;
  }

  // ---------- المسارات ----------

  function parseHash() {
    var raw = location.hash || '';
    // Telegram يضع بيانات الإقلاع بعد # عند أول فتح (tgWebAppData=...) — ليست مسارًا
    if (raw && raw.indexOf('#/') !== 0) return { name: 'home' };
    var h = raw.replace(/^#/, '');
    if (!h || h === '/') return { name: 'home' };
    var parts = h.replace(/^\/+/, '').split('/');
    var head = parts[0];
    // نقبل المسار القديم #/sheikh/ من الروابط المحفوظة قبل إعادة التسمية
    if ((head === 'personality' || head === 'sheikh') && parts[1]) return { name: 'personality', folder: safeDecode(parts.slice(1).join('/')) };
    if (head === 'category' && parts[1]) return { name: 'category', id: 'folder:' + safeDecode(parts.slice(1).join('/')) };
    if (head === 'playlist' && parts[1]) return { name: 'playlist', id: safeDecode(parts.slice(1).join('/')) };
    if (head === 'quran') {
      if (parts[1]) return { name: 'quranPlaylist', slug: safeDecode(parts.slice(1).join('/')) };
      return { name: 'quran' };
    }
    if (head === 'favorites') return { name: 'favorites' };
    if (head === 'about') return { name: 'about' };
    return { name: 'notfound' };
  }

  function route() {
    if (!state.catalog) return;
    state.routeToken++;
    var r = parseHash();
    if (state.pendingEpisode) {
      var pk = r.name === 'playlist' ? r.id : (r.name === 'quranPlaylist' ? 'quran:' + r.slug : '');
      if (!pk || pk !== state.pendingEpisode.key) state.pendingEpisode = null;
    }
    if (r.name !== 'home' && state.search.q) { state.search.q = ''; state.search.limit = 40; }
    state.route = r;
    state.episodes = null;
    runRoute(state.route, state.routeToken);
  }

  function runRoute(r, token) {
    if (r.name === 'home') { renderHome(); afterRender('الرئيسية'); }
    else if (r.name === 'personality') { renderPersonality(r); afterRender(); }
    else if (r.name === 'category') { renderCategory(r); afterRender(); }
    else if (r.name === 'quran') { renderQuranRoot(); afterRender('القرآن الكريم'); }
    else if (r.name === 'playlist') { renderFeedPlaylist(r, token); afterRender(); }
    else if (r.name === 'quranPlaylist') { renderQuranPlaylist(r, token); afterRender(); }
    else if (r.name === 'favorites') { renderFavorites(); afterRender('المفضلة'); }
    else if (r.name === 'about') { renderAbout(); afterRender('عن التطبيق'); }
    else { renderNotFound(); afterRender('غير موجود'); }
  }

  function syncFavLink() {
    var fl = $('#favLink');
    if (!fl) return;
    var on = !!(state.route && state.route.name === 'favorites');
    fl.classList.toggle('is-on', on);
    if (on) fl.setAttribute('aria-current', 'page'); else fl.removeAttribute('aria-current');
  }

  function afterRender(title) {
    var frag = title ? title + ' — ' + HOME_TITLE : null;
    var h1 = view.querySelector('.home-title, .entity-name, .pl-title, .section-title');
    if (!frag) frag = h1 ? (h1.textContent.trim() + ' — ' + HOME_TITLE) : HOME_TITLE;
    document.title = frag || HOME_TITLE;
    var backBtn = $('#backBtn');
    if (backBtn) backBtn.hidden = state.route.name === 'home';
    syncFavLink();
    syncTelegramBack();
    if (state.booted) {
      try { view.focus({ preventScroll: true }); } catch (e) {}
    }
  }

  function setView(html, mode) {
    view.innerHTML = html;
    if (mode !== 'instant') {
      var wrap = view.firstElementChild;
      if (wrap) wrap.classList.add('view-enter');
    }
  }

  function statChips(parts) {
    return '<div class="entity-stats">' + parts.map(function (p) {
      return '<span class="stat"><b class="num">' + esc(p[0]) + '</b> ' + esc(p[1]) + '</span>';
    }).join('') + '</div>';
  }

  // ---------- الشاشات: الرئيسية ----------

  function renderHome() {
    var cards = homeCardsHtml();

    var intro = '<div class="home-intro">' +
      '<h1 class="home-kicker">إسلام بودكاست</h1>' +
      '<p class="home-lead">استمع لمحتوى متنوع من قرآن ودروس ومحاضرات وخُطب ولقاءات لشخصيات متنوعة.</p>' +
      '</div>';

    var searchBox = '<div class="search-box" role="search">' +
      icon('search') +
      '<input id="searchInput" class="search-input" type="search" inputmode="search" enterkeyhint="search" ' +
        'placeholder="ابحث عن حلقة أو درس أو شخصية أو قارئ…" aria-label="البحث في المكتبة" autocomplete="off" ' +
        'value="' + esc(state.search.q) + '">' +
      '<button id="searchClear" class="search-clear" type="button" data-action="search-clear" aria-label="مسح البحث"' + (state.search.q.trim() ? '' : ' hidden') + '>' +
        '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-close"></use></svg>' +
      '</button>' +
    '</div>';

    var hasQuery = !!state.search.q.trim();
    var homeBody = '<div id="homeBody" class="home-body"' + (hasQuery ? ' hidden' : '') + '>' +
      '<div id="homeResume">' + resumeStripHtml() + '</div>' +
      (cards ? '<div class="home-grid mode-' + state.cardMode + '">' + cards + '</div>' : '') +
    '</div>';

    var note = '<div class="home-note">' +
      '<span>المحتوى الصوتي من مستودع <span dir="ltr" class="num">dev-fos/islampodcast</span> برخصة <span dir="ltr" class="num">MIT</span>.</span>' +
      '<span class="home-note-links">' +
        '<a href="#/about">' + icon('info') + 'عن التطبيق</a>' +
        '<a href="https://t.me/islampodcast1" data-external target="_blank" rel="noopener">قناة التيليجرام ' + icon('external') + '</a>' +
      '</span>' +
      '</div>';

    setView('<div class="home">' + intro +
      searchBox +
      '<div id="searchPanel" class="search-panel" role="region" aria-label="نتائج البحث"' + (hasQuery ? '' : ' hidden') + '></div>' +
      homeBody +
      note + '</div>');
    if (hasQuery) {
      refreshSearchAfterIndex(state.search.epIndex ? null : ensureEpisodeIndex());
      updateSearchView();
    }
  }

  function personalityCardHtml(s) {
    var showPhoto = !!(state.showImages && s.image);
    if (state.cardMode === 'list') {
      var rowArt = showPhoto
        ? '<img src="' + esc(s.image) + '" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" data-fallback="1">'
        : '<img src="' + LOGO_SRC + '" alt="" class="is-logo" loading="lazy" decoding="async">';
      return '<a class="personality-row" href="#/personality/' + encodeURIComponent(s.folder) + '">' +
        '<span class="personality-row-art' + (showPhoto ? '' : ' is-logo') + '" aria-hidden="true">' + rowArt + '</span>' +
        '<span class="personality-row-name">' + esc(s.name) + '</span>' +
        icon('chevron', 'chev icon-dir') +
      '</a>';
    }
    var stats = '<span><b class="num">' + fmtInt(s.counts.playlists) + '</b> قائمة</span>' +
      '<span><b class="num">' + fmtInt(s.counts.episodes) + '</b> حلقة</span>' +
      (s.counts.durationSec ? '<span><b class="num">' + esc(fmtHours(s.counts.durationSec)) + '</b></span>' : '');
    var media = showPhoto
      ? '<img src="' + esc(s.image) + '" alt="صورة ' + esc(s.name) + '" loading="eager" decoding="async" referrerpolicy="no-referrer" data-fallback="1">'
      : '<img src="' + LOGO_SRC + '" alt="" class="is-logo" loading="eager" decoding="async">';
    return '<a class="personality-card' + (showPhoto ? '' : ' is-logo') + '" href="#/personality/' + encodeURIComponent(s.folder) + '">' +
      '<span class="personality-media" aria-hidden="true">' + media + '</span>' +
      '<span class="personality-shade" aria-hidden="true"></span>' +
      '<span class="personality-body">' +
        '<span class="personality-tag">' + icon('book') + esc(s.tagline || 'دروس ومحاضرات صوتية') + '</span>' +
        '<span class="personality-name">' + esc(s.name) + '</span>' +
        '<span class="personality-cta">' +
          '<span class="personality-stats">' + stats + '</span>' +
          '<span class="go-circle" aria-hidden="true">' + icon('chevron', 'icon-dir') + '</span>' +
        '</span>' +
      '</span>' +
    '</a>';
  }

  function quranCardHtml(q) {
    if (state.cardMode === 'list') {
      return '<a class="personality-row quran-row" href="#/quran">' +
        '<span class="personality-row-art quran-row-art" aria-hidden="true">' + icon('rub') + '</span>' +
        '<span class="personality-row-name">' + esc(q.name) + '</span>' +
        icon('chevron', 'chev icon-dir') +
      '</a>';
    }
    return '<a class="quran-card" href="#/quran">' +
      '<span class="quran-pattern" aria-hidden="true"></span>' +
      '<span class="quran-top">' +
        '<span class="quran-emblem" aria-hidden="true">' + icon('rub') + '</span>' +
        '<span class="quran-count"><span class="num">' + fmtInt(q.counts.episodes) + '</span> تلاوة</span>' +
      '</span>' +
      '<span class="quran-body">' +
        '<span class="quran-name">' + esc(q.name) + '</span>' +
        '<span class="quran-sub">' + esc(q.subtitle || '') + (q.subtitle ? ' • ' : '') + '<span class="num">' + fmtInt(q.counts.playlists) + '</span> قارئًا</span>' +
      '</span>' +
      '<span class="quran-foot">' +
        '<span>استمع لكل سورة بصوت نخبة من القرّاء</span>' +
        '<span class="go-circle" aria-hidden="true">' + icon('chevron', 'icon-dir') + '</span>' +
      '</span>' +
    '</a>';
  }

  // ---------- الشاشات: الشخصية ----------

  function renderPersonality(r) {
    var s = findPersonality(r.folder);
    if (!s) { renderNotFound(); return; }
    var cats = (s.children || []).filter(function (c) { return c.type === 'category'; });
    var lists = (s.children || []).filter(function (c) { return c.type === 'playlist'; });
    var showHeroImg = !!(state.showImages && s.image);
    var isFavS = isFavPersonality(s.folder);
    var shareP = shareParamForPersonality(s.folder);

    var html = '<div>' +
      '<section class="entity-hero' + (showHeroImg ? '' : ' no-photo') + '">' +
        (showHeroImg
          ? '<span class="entity-hero-bg" aria-hidden="true"><img src="' + esc(s.image) + '" alt="" referrerpolicy="no-referrer" data-fallback="1"></span>'
          : '<span class="entity-hero-logo" aria-hidden="true"><img src="' + LOGO_SRC + '" alt=""></span>') +
        '<span class="entity-hero-shade" aria-hidden="true"></span>' +
        '<div class="hero-tools">' +
          (shareP ? '<button class="hero-fav hero-share" type="button" data-action="share-personality" data-folder="' + esc(s.folder) + '" aria-label="' + esc('مشاركة الشخصية: ' + s.name) + '" title="مشاركة">' +
            icon('share') + '<span class="fav-btn-label">مشاركة</span>' +
          '</button>' : '') +
          '<button class="hero-fav' + (isFavS ? ' is-on' : '') + '" type="button" data-action="toggle-fav-personality" data-folder="' + esc(s.folder) + '" aria-pressed="' + (isFavS ? 'true' : 'false') + '" aria-label="' + esc(isFavS ? 'إزالة الشخصية من المفضلة' : 'إضافة الشخصية إلى المفضلة') + '" title="المفضلة">' +
            favHeartsHtml() + '<span class="fav-btn-label">' + (isFavS ? 'في المفضلة' : 'المفضلة') + '</span>' +
          '</button>' +
        '</div>' +
        '<div class="entity-hero-body">' +
          '<span class="entity-kicker">' + icon('book') + 'دروس ومحاضرات صوتية</span>' +
          '<h1 class="entity-name">' + esc(s.name) + '</h1>' +
          (s.tagline ? '<p class="entity-tagline">' + esc(s.tagline) + '</p>' : '') +
          statChips([
            [fmtInt(s.counts.playlists), 'قائمة'],
            [fmtInt(s.counts.episodes), 'حلقة'],
            [fmtHours(s.counts.durationSec) || '0', 'ساعة']
          ]) +
        '</div>' +
      '</section>';

    if (cats.length) {
      html += '<section aria-labelledby="catsTitle">' +
        '<div class="section-head"><h2 class="section-title" id="catsTitle">الأقسام</h2>' +
        '<span class="section-meta"><span class="num">' + fmtInt(cats.length) + '</span> قسمًا</span></div>' +
        '<div class="cat-grid">' + cats.map(catCardHtml).join('') + '</div>' +
      '</section>';
    }
    if (lists.length) {
      html += '<section aria-labelledby="listsTitle" style="margin-top:24px">' +
        '<div class="section-head"><h2 class="section-title" id="listsTitle">قوائم التشغيل</h2>' +
        '<span class="section-meta"><span class="num">' + fmtInt(lists.length) + '</span> قائمة</span></div>' +
        '<div class="row-list">' + lists.map(plRowHtml).join('') + '</div>' +
      '</section>';
    }
    html += '</div>';
    setView(html);
  }

  function catCardHtml(c) {
    var rel = c.id.indexOf('folder:') === 0 ? c.id.slice(7) : c.id;
    var href = c.id.indexOf('folder:') === 0
      ? '#/category/' + encodeURIComponent(rel)
      : '#/personality/' + encodeURIComponent(c.folderName || '');
    return '<a class="cat-card" href="' + href + '">' +
      '<span class="cat-icon" aria-hidden="true">' + icon('book') + '</span>' +
      '<span class="cat-text">' +
        '<span class="cat-name">' + esc(c.name) + '</span>' +
        '<span class="cat-meta"><span><span class="num">' + fmtInt(c.counts.playlists) + '</span> قائمة</span><span class="dot" aria-hidden="true"></span><span><span class="num">' + fmtInt(c.counts.episodes) + '</span> حلقة</span></span>' +
      '</span>' +
      icon('chevron', 'chev icon-dir') +
    '</a>';
  }

  function plRowHtml(p) {
    var isQuran = p.kind === 'quran';
    var href = isQuran
      ? '#/quran/' + encodeURIComponent(p.id.slice('quran:'.length))
      : '#/playlist/' + encodeURIComponent(p.id);
    var meta = '';
    if (isQuran) {
      meta = '<span class="num">' + fmtInt(p.episodeCount) + '</span> ' + esc(p.itemLabel || 'سورة');
    } else {
      meta = '<span class="num">' + fmtInt(p.episodeCount) + '</span> حلقة' + (p.durationSec ? ' • <span class="num">' + esc(fmtHours(p.durationSec)) + '</span>' : '');
    }
    var favOn = isFavPlaylist(p.id);
    return '<div class="pl-row-wrap">' +
      '<a class="pl-row" data-kind="' + (isQuran ? 'quran' : 'feed') + '" href="' + href + '">' +
        '<span class="pl-icon" aria-hidden="true">' + icon(isQuran ? 'rub' : 'play') + '</span>' +
        '<span class="pl-text">' +
          '<span class="pl-row-title">' + esc(p.title) + '</span>' +
          '<span class="pl-row-meta">' + meta + '</span>' +
        '</span>' +
        icon('chevron', 'chev icon-dir') +
      '</a>' +
      '<button class="ep-act ep-fav pl-row-fav" type="button" data-action="toggle-fav-playlist" data-playlist-id="' + esc(p.id) + '" aria-pressed="' + (favOn ? 'true' : 'false') + '" aria-label="' + esc(favOn ? 'إزالة قائمة التشغيل من المفضلة' : 'إضافة قائمة التشغيل إلى المفضلة') + '" title="' + esc(favOn ? 'إزالة قائمة التشغيل من المفضلة' : 'إضافة قائمة التشغيل إلى المفضلة') + '">' + favHeartsHtml() + '</button>' +
    '</div>';
  }

  // ---------- الشاشات: التصنيف ----------

  function renderCategory(r) {
    var cat = findCategoryById(r.id);
    if (!cat) { renderNotFound(); return; }
    var personality = findPersonality(cat.folderName || '') || null;
    // البحث عن الشخصية صاحبة المجلد إن لم يكن الحقل موجودًا
    if (!personality) {
      var dirPath = cat.id.slice(7);
      var folder = dirPath.split('/')[0];
      personality = findPersonality(folder);
    }
    var cats = (cat.children || []).filter(function (c) { return c.type === 'category'; });
    var lists = (cat.children || []).filter(function (c) { return c.type === 'playlist'; });

    var chips = '<span class="chip">' + icon('book') + '<span><span class="num">' + fmtInt(cat.counts.playlists) + '</span> قائمة</span></span>' +
      '<span class="chip">' + icon('play') + '<span><span class="num">' + fmtInt(cat.counts.episodes) + '</span> حلقة</span></span>' +
      (cat.counts.durationSec ? '<span class="chip">' + icon('clock') + '<span><span class="num">' + esc(fmtHours(cat.counts.durationSec)) + '</span></span></span>' : '');

    var html = '<div>' +
      '<header class="pl-head">' +
        '<div class="pl-kicker">' + (personality ? esc(personality.shortName || personality.name) : 'القسم') + '</div>' +
        '<h1 class="pl-title">' + esc(cat.name) + '</h1>' +
        '<div class="pl-meta-row">' + chips + '</div>' +
      '</header>';

    if (cats.length) {
      html += '<section aria-labelledby="subCatsTitle" style="margin-bottom:24px">' +
        '<div class="section-head"><h2 class="section-title" id="subCatsTitle">الأقسام الفرعية</h2>' +
        '<span class="section-meta"><span class="num">' + fmtInt(cats.length) + '</span> قسمًا</span></div>' +
        '<div class="cat-grid">' + cats.map(catCardHtml).join('') + '</div>' +
      '</section>';
    }
    if (lists.length) {
      html += '<section aria-labelledby="plsTitle">' +
        '<div class="section-head"><h2 class="section-title" id="plsTitle">قوائم التشغيل</h2>' +
        '<span class="section-meta"><span class="num">' + fmtInt(lists.length) + '</span> قائمة</span></div>' +
        '<div class="row-list">' + lists.map(plRowHtml).join('') + '</div>' +
      '</section>';
    }
    if (!cats.length && !lists.length) {
      html += emptyState('book', 'لا توجد عناصر في هذا القسم بعد', 'سيظهر هنا كل ما يُضاف إلى هذا القسم في المصدر.');
    }
    html += '</div>';
    setView(html);
  }

  // ---------- الشاشات: القرآن ----------

  function renderQuranRoot() {
    var q = state.catalog.quran;
    if (!q) { renderNotFound(); return; }
    var readers = q.children || [];
    var html = '<div>' +
      '<section class="entity-hero is-quran">' +
        '<span class="entity-hero-shade" aria-hidden="true"></span>' +
        '<div class="entity-hero-body">' +
          '<span class="entity-kicker">' + icon('rub') + 'تلاوات خاشعة بصوت نخبة من القرّاء</span>' +
          '<h1 class="entity-name">' + esc(q.name) + '</h1>' +
          (q.subtitle ? '<p class="entity-tagline">' + esc(q.subtitle) + '</p>' : '') +
          statChips([
            [fmtInt(q.counts.playlists), 'قارئًا'],
            [fmtInt(q.counts.episodes), 'تلاوة']
          ]) +
        '</div>' +
      '</section>' +
      '<section aria-labelledby="readersTitle">' +
        '<div class="section-head"><h2 class="section-title" id="readersTitle">اختر القارئ</h2>' +
        '<span class="section-meta"><span class="num">' + fmtInt(readers.length) + '</span> قارئًا</span></div>' +
        '<div class="row-list">' + readers.map(plRowHtml).join('') + '</div>' +
      '</section>' +
    '</div>';
    setView(html);
  }

  // ---------- الشاشات: قائمة التشغيل ----------

  function playlistHeadHtml(opts) {
    // opts: kicker, title, chipsHtml, primaryAttr, sourceUrl, favId
    var actions = '';
    if (opts.favId) {
      var favOn = isFavPlaylist(opts.favId);
      actions += '<button class="btn btn-ghost btn-small pl-fav-btn' + (favOn ? ' is-on' : '') + '" type="button" data-action="toggle-fav-playlist" data-playlist-id="' + esc(opts.favId) + '" aria-pressed="' + (favOn ? 'true' : 'false') + '" aria-label="' + esc(favOn ? 'إزالة قائمة التشغيل من المفضلة' : 'إضافة قائمة التشغيل إلى المفضلة') + '">' +
        favHeartsHtml() + '<span class="fav-btn-label">' + (favOn ? 'في المفضلة' : 'المفضلة') + '</span></button>';
    }
    if (opts.shareParam) {
      actions += '<button class="btn btn-ghost btn-small pl-share-btn" type="button" data-action="share-playlist" data-share-param="' + esc(opts.shareParam) + '" aria-label="مشاركة قائمة التشغيل" title="مشاركة">' +
        icon('share') + '<span>مشاركة</span></button>';
    }
    actions += '<button id="playAllBtn" class="btn btn-gold" type="button" data-action="play-all" disabled>' + icon('play') + '<span>تشغيل الكل</span></button>';
    if (opts.offline) {
      actions += '<button id="offlinePlaylistBtn" class="btn btn-ghost btn-small pl-offline-btn" type="button" data-action="offline-playlist" aria-pressed="false" disabled>' +
        '<svg class="icon ic-offline" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-offline"></use></svg>' +
        '<svg class="icon ic-offline-on" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-check"></use></svg>' +
        '<span class="offline-btn-label">حفظ للاستماع دون اتصال</span></button>';
    }
    if (opts.sourceUrl) {
      actions += '<a class="btn btn-ghost btn-small" href="' + esc(opts.sourceUrl) + '" data-external target="_blank" rel="noopener">' + icon('external') + '<span>' + esc(opts.sourceLabel || 'المصدر') + '</span></a>';
    }
    if (opts.pageLink) {
      // يظهر بعد تحميل XML إن وُجد وسم <link> لصفحة قائمة التشغيل في المصدر الأصلي
      actions += '<a id="playlistPageLink" class="btn btn-ghost btn-small" href="#" data-external target="_blank" rel="noopener" aria-label="فتح صفحة قائمة التشغيل على الموقع الأصلي" hidden>' + icon('external') + '<span>صفحة القائمة</span></a>';
    }
    return '<header class="pl-head">' +
      '<div class="pl-kicker">' + opts.kickerHtml + '</div>' +
      '<h1 class="pl-title" id="playlistTitle">' + esc(opts.title) + '</h1>' +
      '<p class="pl-desc" id="playlistDesc" hidden></p>' +
      '<div class="pl-meta-row">' + opts.chipsHtml + '</div>' +
      '<div class="pl-actions">' + actions + '</div>' +
    '</header>';
  }

  function skeletonHtml() {
    var rows = '';
    for (var i = 0; i < 7; i++) rows += '<div class="sk-row" aria-hidden="true"></div>';
    return '<div class="loading-line" role="status"><span class="spinner" aria-hidden="true"></span><span>جارٍ تحميل الحلقات…</span></div><div class="skeleton-list">' + rows + '</div>';
  }

  function renderFeedPlaylist(r, token) {
    var node = findFeedPlaylist(r.id);
    if (!node) { renderNotFound(); return; }
    var personality = personalityOfFeed(node.id);
    var cat = parentCategoryOfFeed(node.id);
    var kicker = [];
    if (personality) kicker.push('<span>' + esc(personality.shortName || personality.name) + '</span>');
    if (cat) kicker.push('<span>' + esc(cat.name) + '</span>');
    if (!kicker.length) kicker.push('<span>قائمة تشغيل</span>');

    var chips = '<span class="chip">' + icon('play') + '<span><span class="num">' + fmtInt(node.episodeCount) + '</span> حلقة</span></span>' +
      (node.durationSec ? '<span class="chip">' + icon('clock') + '<span><span class="num">' + esc(fmtHours(node.durationSec)) + '</span></span></span>' : '');

    var html = '<div>' + playlistHeadHtml({
      kickerHtml: kicker.join('<span aria-hidden="true">•</span>'),
      title: node.title,
      chipsHtml: chips,
      sourceUrl: blobUrl(node.id),
      sourceLabel: 'الملف الأصلي',
      pageLink: true,
      favId: node.id,
      shareParam: shareParamForPlaylistNode(node),
      offline: true
    }) + '<section aria-labelledby="epsTitle">' +
      '<div class="section-head"><h2 class="section-title" id="epsTitle">الحلقات</h2>' +
      '<span class="section-meta">بالترتيب الأصلي من 1 إلى <span class="num">' + fmtInt(node.episodeCount) + '</span></span></div>' +
      '<div id="episodes" aria-live="polite">' + skeletonHtml() + '</div></section></div>';
    setView(html, 'instant');

    var epState = {
      key: node.id, node: node, kind: 'feed', items: null, status: 'loading', error: null,
      playlistSource: blobUrl(node.id)
    };
    state.episodes = epState;
    loadEpisodes(epState, token);
  }

  function renderQuranPlaylist(r, token) {
    var node = findQuranPlaylist(r.slug);
    if (!node) { renderNotFound(); return; }
    var q = state.catalog.quran;
    var chips = '<span class="chip">' + icon('book') + '<span><span class="num">' + fmtInt(node.episodeCount) + '</span> ' + esc(node.itemLabel || 'سورة') + '</span></span>';

    var html = '<div>' + playlistHeadHtml({
      kickerHtml: '<span>' + esc(q.name) + '</span><span aria-hidden="true">•</span><span>تلاوة كاملة</span>',
      title: node.title,
      chipsHtml: chips,
      sourceUrl: node.feedUrl,
      sourceLabel: 'المصدر',
      favId: node.id,
      shareParam: shareParamForPlaylistNode(node),
      offline: true
    }) + '<section aria-labelledby="epsTitle">' +
      '<div class="section-head"><h2 class="section-title" id="epsTitle">السور</h2>' +
      '<span class="section-meta">اضغط على أي سورة للاستماع</span></div>' +
      '<div id="episodes" aria-live="polite">' + skeletonHtml() + '</div></section></div>';
    setView(html, 'instant');

    var epState = {
      key: node.id, node: node, kind: 'quran', items: null, status: 'loading', error: null,
      playlistSource: node.feedUrl
    };
    state.episodes = epState;
    loadEpisodes(epState, token);
  }

  function syncPlaylistDescription(epState) {
    var el = document.getElementById('playlistDesc');
    if (!el) return;
    var desc = epState ? String(epState.description || '').trim() : '';
    el.textContent = desc;
    el.hidden = !desc;
  }

  function syncPlaylistPageLink(epState) {
    var a = $('#playlistPageLink');
    if (!a) return;
    var raw = (epState && epState.kind === 'feed') ? String(epState.link || '').trim() : '';
    if (/^https?:\/\//i.test(raw)) {
      a.href = raw;
      a.hidden = false;
    } else {
      a.hidden = true;
      a.removeAttribute('href');
    }
  }

  function loadEpisodes(epState, token) {
    var url = feedUrlFor(epState.node);
    getFeed(epState.key, url).then(function (parsed) {
      if (token !== state.routeToken || state.episodes !== epState) return;
      epState.items = parsed.items;
      epState.link = parsed.link || '';
      epState.description = parsed.description || '';
      epState.status = 'ready';
      epState.error = null;
      var box = $('#episodes');
      if (!box) return;
      box.innerHTML = episodesListHtml(epState);
      var playAll = $('#playAllBtn');
      if (playAll) playAll.disabled = false;
      syncPlaylistDescription(epState);
      syncPlaylistPageLink(epState);
      syncEpisodeHighlight();
      syncOfflineButtons();
      applyPendingEpisode(epState);
    }).catch(function (err) {
      if (token !== state.routeToken || state.episodes !== epState) return;
      epState.status = 'error';
      epState.error = err;
      epState.link = '';
      epState.description = '';
      syncPlaylistDescription(epState);
      syncPlaylistPageLink(epState);
      syncOfflineButtons();
      var box = $('#episodes');
      if (!box) return;
      var name = epState.node.kind === 'quran' ? 'خلاصة القارئ' : 'ملف القائمة';
      box.innerHTML = '<div class="state-box" role="alert">' +
        '<span class="state-icon" aria-hidden="true">' + icon('alert') + '</span>' +
        '<h3>تعذّر تحميل الحلقات</h3>' +
        '<p>لم نتمكن من قراءة ' + name + '. تحقق من اتصالك ثم أعد المحاولة، أو افتح المصدر مباشرة.</p>' +
        '<div class="state-actions">' +
          '<button class="btn btn-gold btn-small" type="button" data-action="retry-episodes">' + icon('refresh') + '<span>إعادة المحاولة</span></button>' +
          '<a class="btn btn-ghost btn-small" href="' + esc(epState.kind === 'quran' ? epState.node.feedUrl : blobUrl(epState.node.id)) + '" data-external target="_blank" rel="noopener">' + icon('external') + '<span>افتح المصدر</span></a>' +
        '</div></div>';
    });
  }

  // بعد فتح قائمة من نتيجة بحث: ننتقل إلى الحلقة ونشغّلها (ونطابق العنوان احتياطيًا لو تغيّر ترتيب الخلاصة)
  function applyPendingEpisode(epState) {
    var p = state.pendingEpisode;
    if (!p || !epState || epState.key !== p.key || epState.status !== 'ready' || !epState.items) return;
    state.pendingEpisode = null;
    var i = p.index;
    if (!epState.items[i] || (p.title && epState.items[i].title !== p.title)) {
      i = -1;
      for (var k = 0; k < epState.items.length; k++) {
        if (epState.items[k].title === p.title) { i = k; break; }
      }
    }
    if (i < 0 || i >= epState.items.length) return;
    var row = view.querySelector('.ep-row[data-ep-index="' + i + '"]');
    if (row && row.scrollIntoView) {
      try { row.scrollIntoView({ block: 'center' }); } catch (e) { row.scrollIntoView(); }
    }
    playFromEpisodes(epState, i);
  }

  function episodesListHtml(epState) {
    var items = epState.items;
    var rows = [];
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      var dur = it.durationSec > 0 ? fmtClock(it.durationSec) : '';
      var on = isFav(it.url);
      var shParam = shareParamForEpisode(epState.node, i);
      rows.push('<div class="ep-row" role="listitem" data-ep-index="' + i + '">' +
        '<button class="ep-main" type="button" aria-label="' + esc('تشغيل: ' + it.title) + '">' +
          '<span class="ep-index num" aria-hidden="true">' + fmtInt(i + 1) + '</span>' +
          '<span class="ep-text">' +
            '<span class="ep-title">' + esc(it.title) + '</span>' +
            (dur ? '<span class="ep-dur">' + icon('clock') + '<span class="num">' + dur + '</span></span>' : '') +
          '</span>' +
          '<span class="ep-state" aria-hidden="true">' +
            '<svg class="icon icon-play" viewBox="0 0 24 24"><use href="#i-play"></use></svg>' +
            '<span class="eq"><i></i><i></i><i></i><i></i></span>' +
          '</span>' +
        '</button>' +
        (shParam ? '<button class="ep-act ep-share" type="button" data-action="share-episode" data-ep-index="' + i + '" aria-label="' + esc('مشاركة: ' + it.title) + '" title="مشاركة الحلقة">' + icon('share') + '</button>' : '') +
        (offlineSupported() ? '<button class="ep-act ep-offline" type="button" data-action="offline-episode" data-ep-index="' + i + '" aria-pressed="false" aria-label="' + esc('حفظ للاستماع دون اتصال: ' + it.title) + '" title="حفظ للاستماع دون اتصال">' +
          icon('offline', 'ic-offline') + icon('check', 'ic-offline-on') +
        '</button>' : '') +
        '<button class="ep-act ep-dl" type="button" data-action="download-episode" data-ep-index="' + i + '" aria-label="' + esc('تحميل: ' + it.title) + '" title="تحميل الحلقة">' + icon('download') + '</button>' +
        '<button class="ep-act ep-fav" type="button" data-action="toggle-fav" data-ep-index="' + i + '" aria-pressed="' + (on ? 'true' : 'false') + '" aria-label="' + esc((on ? 'إزالة من المفضلة: ' : 'إضافة إلى المفضلة: ') + it.title) + '" title="المفضلة">' +
          '<svg class="icon ic-heart" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-heart"></use></svg>' +
          '<svg class="icon ic-heart-on" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-heart-fill"></use></svg>' +
        '</button>' +
      '</div>');
    }
    return '<div class="ep-list" role="list">' + rows.join('') + '</div>';
  }

  function emptyState(iconName, title, text) {
    return '<div class="state-box"><span class="state-icon" aria-hidden="true">' + icon(iconName) + '</span><h3>' + esc(title) + '</h3><p>' + esc(text) + '</p></div>';
  }

  function renderNotFound() {
    setView('<div class="state-box" style="margin-top:24px">' +
      '<span class="state-icon" aria-hidden="true">' + icon('alert') + '</span>' +
      '<h3>لم نعثر على هذه الصفحة</h3>' +
      '<p>قد يكون الرابط قديمًا أو أن القسم لم يعد موجودًا في المكتبة.</p>' +
      '<div class="state-actions"><a class="btn btn-gold btn-small" href="#/">' + icon('back', 'icon-dir') + '<span>العودة للرئيسية</span></a></div>' +
      '</div>');
  }

  // ---------- الشاشات: عن التطبيق ----------

  function renderAbout() {
    var c = state.catalog;
    var source = (c && c.source) || {};
    var repo = source.repo || 'dev-fos/islampodcast';
    var html = '<div class="about">' +
      '<header class="pl-head">' +
        '<div class="pl-kicker">' + icon('info') + '<span>إسلام بودكاست</span></div>' +
        '<h1 class="pl-title">عن التطبيق</h1>' +
        '<p class="about-lead">تطبيق صوتي خفيف داخل تيليجرام يجمع محتوى متنوعًا من القرآن الكريم والدروس والمحاضرات والخُطب واللقاءات لشخصيات متنوعة، ويعمل بالكامل من ملفات ثابتة بدون خادم أو حسابات.</p>' +
      '</header>' +
      '<section class="about-section"><h2 class="section-title">المحتوى والمصدر</h2><ul class="about-list">' +
        '<li>المحتوى الصوتي من مستودع <a class="inline-link" dir="ltr" href="https://github.com/' + esc(repo) + '" data-external target="_blank" rel="noopener">' + esc(repo) + '</a> برخصة <b>MIT</b>، ويُحدَّث الكتالوج يوميًا.</li>' +
        '<li>القوائم تُقرأ مباشرة من ملفات XML الأصلية، مع الحفاظ على ترتيب الحلقات كما وردت فيها.</li>' +
        '<li>الدروس والمحاضرات تُشغَّل من خوادمها الأصلية (مثل <span dir="ltr">othmanalkhamees.com</span>)، وتلاوات القرآن من <span dir="ltr">mp3quran.net</span>.</li>' +
      '</ul></section>' +
      '<section class="about-section"><h2 class="section-title">ماذا تجد هنا؟</h2><ul class="about-list">' +
        '<li><b>بحث فوري</b> في عناوين الحلقات والأقسام والقوائم والقرّاء.</li>' +
        '<li><b>أكمل الإستماع</b> لاستئناف أي ملف فتحته من حيث توقفت، مع إمكانية حذف ما لا تريد إكماله.</li>' +
        '<li><b>المفضلة</b> للشخصيات وقوائم التشغيل والحلقات، ومزامنتها بين أجهزتك عبر التخزين السحابي في تيليجرام.</li>' +
        '<li><b>الاستماع دون اتصال</b>: احفظ قائمة كاملة أو حلقة واحدة على جهازك لتشغيلها دون إنترنت، مع عرضها وحذفها من الإعدادات.</li>' +
        '<li><b>الإعدادات</b>: صور الشخصيات أو الشعار بدلًا منها، طريقة العرض (كبيرة أو متوسطة أو قائمة)، الملفات المحفوظة دون اتصال، وإحصاءات الاستخدام.</li>' +
        '<li><b>مشغّل كامل</b>: سرعات <span class="num">1×</span>–<span class="num">1.3×</span>، مؤقّت نوم، تكرار، تشغيل عشوائي، وتحميل الحلقات.</li>' +
      '</ul></section>' +
      '<section class="about-section"><h2 class="section-title">الخصوصية</h2><ul class="about-list">' +
        '<li>لا نطلب تسجيل دخول ولا حسابات، ولا نجمع بيانات شخصية؛ المفضلة والإعدادات و«أكمل الإستماع» تُحفظ على جهازك وفي <span dir="ltr">Telegram CloudStorage</span> إن توفر.</li>' +
        '<li>الملفات المحفوظة للاستماع دون اتصال تبقى على جهازك فقط ولا تُرفع إلى أي خادم أو إلى التخزين السحابي، ويمكنك حذفها في أي وقت من الإعدادات.</li>' +
        '<li>لأغراض الإحصاء فقط نرسل عدّادات مجهولة بلا معرّفات شخصية (فتح التطبيق، ومرات تشغيل الشخصية والقائمة والملف) إلى خدمة <span dir="ltr">Abacus</span> العامة، وتظهر مجمّعة في «الإعدادات». المكتبة تعمل كاملة حتى لو تعذّر الاتصال بها.</li>' +
      '</ul></section>' +
      '<section class="about-section"><h2 class="section-title">تواصل</h2>' +
        '<div class="pl-actions">' +
          '<a class="btn btn-gold btn-small" href="https://t.me/islampodcast1" data-external target="_blank" rel="noopener">' + icon('external') + '<span>قناة التيليجرام</span></a>' +
          '<a class="btn btn-ghost btn-small" href="https://github.com/' + esc(repo) + '" data-external target="_blank" rel="noopener">' + icon('external') + '<span>المستودع على GitHub</span></a>' +
        '</div>' +
        '<p class="about-version">الإصدار <b class="num" dir="ltr">' + esc(APP_VERSION) + '</b></p>' +
      '</section>' +
    '</div>';
    setView(html);
  }

  // ========================================================================
  // المشغّل الصوتي
  // ========================================================================

  function currentItem() {
    return (state.qIndex >= 0 && state.qIndex < state.queue.length) ? state.queue[state.qIndex] : null;
  }

  function formatSpeed(s) {
    return String(Math.round(s * 100) / 100) + '×';
  }

  // ---------- بناء قائمة الانتظار ----------

  function setQueue(queue, meta) {
    state.queue = queue;
    state.queueKey = meta.key || null;
    state.queuePlaylistId = meta.playlistId || '';
    state.queueKind = meta.kind === 'quran' ? 'quran' : 'feed';
    state.queueTitle = meta.title || '';
    state.queueSubtitle = meta.subtitle || '';
    state.queueCover = meta.cover || null;
    state.queueItemLabel = meta.itemLabel || 'الحلقة';
    state.mediaKey = null;
    state.shufflePlayed = new Set();
    state.resumeReq++;
    state.resumeDismissed = '';
  }

  function playlistMeta(epState) {
    var isQ = epState.kind === 'quran';
    if (isQ) {
      var q = state.catalog.quran;
      return {
        subtitle: (q ? q.name : 'القرآن الكريم') + (q && q.subtitle ? ' • ' + q.subtitle : ''),
        cover: null,
        itemLabel: epState.node.itemLabel || 'سورة'
      };
    }
    var sh = personalityOfFeed(epState.node.id);
    return {
      subtitle: sh ? (sh.shortName || sh.name) : '',
      cover: sh && sh.image ? sh.image : null,
      itemLabel: 'الحلقة'
    };
  }

  function playFromEpisodes(epState, index, opts) {
    if (!epState || epState.status !== 'ready' || !epState.items || !epState.items.length) return;
    var i = Math.max(0, Math.min(epState.items.length - 1, Number(index) || 0));
    if (!opts && state.queueKey === epState.key && state.qIndex >= 0) {
      var curItem = currentItem();
      if (curItem && curItem._epIndex === i) { togglePlay(); return; }
    }
    var isQ = epState.kind === 'quran';
    var playlistSource = epState.playlistSource || '';
    var queue = [];
    var startPos = -1;
    for (var k = 0; k < epState.items.length; k++) {
      var it = epState.items[k];
      var rawUrl = String(it.url || '').trim();
      var link = normalizeUrl(it.link || '');
      var url = normalizeUrl(rawUrl);
      if (!isHttpUrl(url)) continue;
      var source;
      if (isQ) source = url;
      else source = (isHttpUrl(link) && link !== normalizeUrl(playlistSource)) ? link : playlistSource;
      if (k === i) startPos = queue.length;
      queue.push({
        title: it.title || ('الحلقة ' + (k + 1)),
        url: url,
        httpUrl: /^http:\/\//i.test(rawUrl) ? rawUrl : (it.httpUrl || ''),
        durationSec: it.durationSec || 0,
        source: isHttpUrl(source) ? source : url,
        _epIndex: k
      });
    }
    if (!queue.length) { showToast('لا توجد ملفات صوتية قابلة للتشغيل'); return; }

    var meta = playlistMeta(epState);
    setQueue(queue, { key: epState.key, playlistId: epState.key, kind: isQ ? 'quran' : 'feed', title: epState.node.title || '', subtitle: meta.subtitle, cover: meta.cover, itemLabel: meta.itemLabel });
    playIndex(startPos >= 0 ? startPos : Math.min(i, queue.length - 1), opts ? opts.startAt : 0);
  }

  // جلب حالة قائمة (من الكاش أو الشبكة) بدون تغيير الشاشة — للاستئناف
  function loadPlaylistState(node, kind) {
    var key = node.id;
    var url = feedUrlFor(node);
    return getFeed(key, url).then(function (parsed) {
      if (!parsed.items || !parsed.items.length) throw new Error('empty');
      return {
        key: key, node: node, kind: kind, items: parsed.items, link: parsed.link || '',
        status: 'ready', error: null,
        playlistSource: kind === 'quran' ? node.feedUrl : blobUrl(key)
      };
    });
  }

  function findNodeForResume(rs) {
    if (!rs || !rs.playlistId) return null;
    if (rs.playlistKind === 'quran') {
      if (rs.playlistId.indexOf('quran:') !== 0) return null;
      return findQuranPlaylist(rs.playlistId.slice(6));
    }
    return findFeedPlaylist(rs.playlistId);
  }

  function playFavoritesAt(index, startAt) {
    if (!state.favs.length) return;
    var wantedIndex = Math.max(0, Number(index) || 0);
    var wantedUrl = normalizeUrl((state.favs[wantedIndex] || {}).url || '');
    var queue = [];
    var i = -1;
    state.favs.forEach(function (f) {
      var u = normalizeUrl(f.url);
      if (!isHttpUrl(u)) return;
      if (u === wantedUrl && i < 0) i = queue.length;
      queue.push({
        title: f.title, url: u, durationSec: f.durationSec || 0,
        source: isHttpUrl(f.source) ? normalizeUrl(f.source) : u, _favUrl: u, _fav: f
      });
    });
    if (!queue.length) { showToast('لا توجد حلقات قابلة للتشغيل في المفضلة'); return; }
    if (i < 0) i = 0;
    if (startAt == null && state.queueKey === 'favs' && state.qIndex >= 0) {
      var cur = currentItem();
      if (cur && cur._favUrl === queue[i].url) { togglePlay(); return; }
    }
    setQueue(queue, { key: 'favs', playlistId: '', kind: 'feed', title: 'المفضلة', subtitle: 'الحلقات المحفوظة', cover: null, itemLabel: 'الحلقة' });
    playIndex(i, startAt || 0);
  }

  function playSingleFromResume(rs) {
    if (!rs || !isHttpUrl(rs.url)) return;
    var queue = [{
      title: rs.title, url: normalizeUrl(rs.url), durationSec: rs.duration || 0,
      source: isHttpUrl(rs.source) ? normalizeUrl(rs.source) : normalizeUrl(rs.url), _favUrl: rs.favUrl || normalizeUrl(rs.url),
      _playlistId: rs.playlistId || '', _playlistKind: rs.playlistKind === 'quran' ? 'quran' : 'feed',
      _epIndex: rs.index != null ? Number(rs.index) : -1
    }];
    setQueue(queue, {
      key: 'single', playlistId: '', kind: rs.playlistKind === 'quran' ? 'quran' : 'feed',
      title: rs.playlistTitle || 'إسلام بودكاست', subtitle: rs.playlistSubtitle || '', cover: rs.cover || null,
      itemLabel: rs.itemLabel || (rs.playlistKind === 'quran' ? 'سورة' : 'الحلقة')
    });
    playIndex(0, rs.position || 0);
  }

  function findResumeByKey(key) {
    if (!key) return null;
    for (var i = 0; i < state.resumes.length; i++) {
      if (resumeKeyOf(state.resumes[i]) === key) return state.resumes[i];
    }
    return null;
  }

  function resumePlayback(key) {
    var rs = key ? findResumeByKey(key) : (state.resumes[0] || null);
    if (!rs || !rs.url) return;
    haptic('light');
    showToast('نُكمل من حيث توقفت');
    // 1) قائمة مفضلة محفوظة
    if (!rs.playlistId && rs.favUrl) {
      for (var i = 0; i < state.favs.length; i++) {
        if (state.favs[i].url === rs.favUrl) { playFavoritesAt(i, rs.position || 0); return; }
      }
    }
    // 2) قائمة تشغيل من الكتالوج (نُعيد بناء قائمة الانتظار كاملة)
    var node = findNodeForResume(rs);
    if (node) {
      var kind = rs.playlistKind === 'quran' ? 'quran' : 'feed';
      var req = ++state.resumeReq;
      var wantedKey = resumeKeyOf(rs);
      loadPlaylistState(node, kind).then(function (st) {
        if (req !== state.resumeReq || !findResumeByKey(wantedKey)) return;
        playFromEpisodes(st, rs.index || 0, { startAt: rs.position || 0 });
      }).catch(function () {
        if (req !== state.resumeReq || !findResumeByKey(wantedKey)) return;
        playSingleFromResume(rs);
      });
      return;
    }
    // 3) تشغيل الحلقة وحدها من الموضع المحفوظ
    playSingleFromResume(rs);
  }

  function removeResume(key) {
    var idx = -1;
    for (var i = 0; i < state.resumes.length; i++) {
      if (resumeKeyOf(state.resumes[i]) === key) { idx = i; break; }
    }
    if (idx < 0) return;
    var cur = currentItem();
    // إن كان الملف المحذوف هو قيد التشغيل الآن: لا نُعيد إضافته تلقائيًا بعد الحذف
    if (cur && cur.url === key) state.resumeDismissed = key;
    state.resumes.splice(idx, 1);
    state.resumesAt = Math.max(Date.now(), (state.resumesAt || 0) + 1);
    state.resumeReq++;
    var sc = document.querySelector('#homeResume .resume-scroller');
    var oldLeft = sc ? sc.scrollLeft : 0;
    saveResumeLocal();
    refreshResumeCard();
    var sc2 = document.querySelector('#homeResume .resume-scroller');
    if (sc && sc2) sc2.scrollLeft = oldLeft;
    scheduleResumeCloud(true);
    haptic('light');
    showToast('أُزيل من أكمل الإستماع');
  }

  // ---------- الاستئناف: حفظ مواضع الملفات ----------

  function scheduleResumeCloud(force) {
    if (!cloud) return;
    var now = Date.now();
    if (force || now - state.lastResumeCloudAt > 15000) {
      state.lastResumeCloudAt = now;
      scheduleCloudSave(force ? 900 : 2000);
    }
  }

  function writeResume(position, force) {
    var item = currentItem();
    if (!item || state.qIndex < 0) return;
    // لا نكتب استئنافًا لحلقة فشل تشغيلها — حتى لا يمحو الخطأ مواضع سليمة
    if (state.error) return;
    var key = item.url;
    if (key === state.resumeDismissed) return;
    var d = audio.duration;
    var dur = (isFinite(d) && d > 0) ? d : (item.durationSec || 0);
    var pos = Math.max(0, Number(position) || 0);
    if (pos < 0.2) pos = 0;
    if (dur > 0 && pos >= dur - 0.8) pos = 0;
    // في قائمة المفضلة نحتفظ ببيانات الحلقة الأصلية (القائمة، الصورة، رابط الدرس)
    var fav = (state.queueKey === 'favs' && item._fav) ? item._fav : null;
    var existingIdx = -1;
    for (var i = 0; i < state.resumes.length; i++) {
      if (resumeKeyOf(state.resumes[i]) === key) { existingIdx = i; break; }
    }
    var prev = existingIdx >= 0 ? state.resumes[existingIdx] : null;
    var rs = {
      url: key,
      title: item.title,
      source: (fav && fav.source) || item.source || item.url,
      playlistId: state.queuePlaylistId || '',
      playlistKind: (fav ? fav.playlistKind : state.queueKind) === 'quran' ? 'quran' : 'feed',
      playlistTitle: (fav && fav.playlistTitle) || state.queueTitle || '',
      playlistSubtitle: (fav && fav.playlistSubtitle) || state.queueSubtitle || '',
      cover: (fav && fav.cover) || state.queueCover || null,
      itemLabel: (fav && fav.itemLabel) || state.queueItemLabel || 'الحلقة',
      favUrl: item._favUrl || '',
      index: (item._epIndex != null && state.queuePlaylistId) ? item._epIndex : state.qIndex,
      position: Math.round(pos * 10) / 10,
      duration: Math.round(dur),
      ts: Date.now()
    };
    if (prev && existingIdx === 0 &&
        prev.position === rs.position && prev.index === rs.index && prev.duration === rs.duration &&
        prev.playlistId === rs.playlistId && prev.playlistKind === rs.playlistKind &&
        prev.title === rs.title && prev.cover === rs.cover && prev.playlistTitle === rs.playlistTitle) {
      // لا تغيير يُذكر — نحدّث الوقت فقط للاستئناف السحابي عند الحاجة
      return;
    }
    var topTs = state.resumes.length ? (Number(state.resumes[0].ts) || 0) : 0;
    if (rs.ts <= topTs) rs.ts = topTs + 1;
    if (existingIdx >= 0) state.resumes.splice(existingIdx, 1);
    state.resumes.unshift(rs);
    if (state.resumes.length > MAX_RESUMES) state.resumes.length = MAX_RESUMES;
    state.resumesAt = Math.max(Date.now(), (state.resumesAt || 0) + 1);
    saveResumeLocal();
    refreshResumeCard();
    scheduleResumeCloud(force);
  }

  function saveResumeThrottled() {
    if (state.qIndex < 0 || !currentItem()) return;
    var now = Date.now();
    if (now - state.lastResumeSaveAt < 3000) return;
    state.lastResumeSaveAt = now;
    writeResume(audio.currentTime || 0, false);
  }

  // ---------- التشغيل ----------

  function revokeOfflinePlayUrl() {
    if (state.offlinePlayUrl) {
      try { URL.revokeObjectURL(state.offlinePlayUrl); } catch (e) {}
      state.offlinePlayUrl = '';
    }
  }

  // تعيين مصدر الصوت مع الإبقاء على الرابط الأصلي في dataset.src (للاستئناف وإعادة المحاولة)
  function setAudioSource(src, datasetSrc) {
    var oldBlob = state.offlinePlayUrl;
    audio.dataset.src = datasetSrc;
    audio.src = src;
    if (src !== datasetSrc) state.offlinePlayUrl = src;
    else state.offlinePlayUrl = '';
    if (oldBlob && oldBlob !== src) {
      try { URL.revokeObjectURL(oldBlob); } catch (e) {}
    }
  }

  function playIndex(i, startAt) {
    if (i < 0 || i >= state.queue.length) return;
    var item = state.queue[i];
    if (!item) return;
    if (item.url !== state.resumeDismissed) state.resumeDismissed = '';
    var wasSameSrc = audio.dataset.src === item.url && !audio.error;
    var seq = ++state.playSeq;
    state.qIndex = i;
    statsRecordPlay(item);
    state.error = false;
    state.loading = true;
    state.playing = false;
    state.seeking = false;
    state.httpTried = false;
    var start = Number(startAt);
    // موضع البداية يُطبَّق عند معرفة المدة (applyPendingSeek) بلا إسقاطه إن لم تكن المدة معروفة بعد
    state.lastStartAt = (isFinite(start) && start > 1) ? start : 0;
    state.pendingSeek = state.lastStartAt;
    try { audio.playbackRate = state.speed; } catch (e) {}
    state.shufflePlayed.add(i);
    state.lastResumeSaveAt = Date.now();
    // لا نكتب الاستئناف هنا: يُكتب فقط بعد نجاح التشغيل فعليًا (timeupdate / pause / إيقاف يدوي)
    haptic('light');
    if (wasSameSrc) {
      if (state.pendingSeek > 0) {
        try { audio.currentTime = state.pendingSeek; } catch (e) {}
        state.pendingSeek = 0;
      } else if (audio.ended) {
        try { audio.currentTime = 0; } catch (e) {}
      }
      updatePlayerUI();
      attemptPlay(i);
      return;
    }
    if (isOfflineCached(item.url)) {
      // التشغيل من النسخة المحفوظة محليًا (يعمل دون اتصال)
      updatePlayerUI();
      offlineGetBlob(item.url).then(function (blob) {
        if (seq !== state.playSeq || state.qIndex !== i) return;
        var blobUrl = '';
        if (blob) { try { blobUrl = URL.createObjectURL(blob); } catch (e) { blobUrl = ''; } }
        if (!blobUrl) {
          setAudioSource(item.url, item.url);
          try { audio.playbackRate = state.speed; } catch (e2) {}
          updatePlayerUI();
          attemptPlay(i);
          return;
        }
        setAudioSource(blobUrl, item.url);
        try { audio.playbackRate = state.speed; } catch (e3) {}
        if (state.pendingSeek > 0) {
          try { audio.currentTime = state.pendingSeek; } catch (e4) {}
        }
        updatePlayerUI();
        attemptPlay(i);
      }).catch(function () {
        if (seq !== state.playSeq || state.qIndex !== i) return;
        setAudioSource(item.url, item.url);
        updatePlayerUI();
        attemptPlay(i);
      });
      return;
    }
    setAudioSource(item.url, item.url);
    updatePlayerUI();
    attemptPlay(i);
  }

  function attemptPlay(idx) {
    var p;
    try { p = audio.play(); } catch (e) { handlePlayRejection(e, idx); return; }
    if (p && typeof p.then === 'function') {
      p.then(function () {
        if (idx !== state.qIndex) return;
        state.loading = false;
        state.playing = true;
        state.error = false;
        updatePlayerUI();
      }).catch(function (err) {
        handlePlayRejection(err, idx);
      });
    }
  }

  function handlePlayRejection(err, idx) {
    if (idx !== state.qIndex) return;
    if (err && err.name === 'AbortError') return;
    state.loading = false;
    state.playing = false;
    if (err && err.name === 'NotAllowedError') {
      // المتصفح منع التشغيل التلقائي فقط — المستخدم يضغط تشغيل (مثلًا بعد استئناف غير مباشر على iOS)
      showToast('اضغط زر التشغيل للمتابعة');
      updatePlayerUI();
      return;
    }
    if (audio.error || (err && err.name === 'NotSupportedError')) markPlaybackError();
    else updatePlayerUI();
  }

  function togglePlay() {
    if (state.qIndex < 0 || !currentItem()) return;
    if (state.error) { playIndex(state.qIndex); return; }
    if (audio.paused) {
      if (!audio.dataset.src) { playIndex(state.qIndex); return; }
      state.loading = true;
      state.playing = false;
      try { audio.playbackRate = state.speed; } catch (e) {}
      updatePlayerUI();
      attemptPlay(state.qIndex);
    } else {
      state.loading = false;
      state.playing = false;
      writeResume(audio.currentTime || 0, true);
      audio.pause();
      updatePlayerUI();
    }
    haptic('light');
  }

  // ---------- التكرار / العشوائي / التالي والسابق ----------

  function pickNextIndex(auto) {
    var n = state.queue.length;
    if (!n || state.qIndex < 0) return -1;
    if (state.shuffle) {
      var pool = [];
      for (var k = 0; k < n; k++) {
        if (k !== state.qIndex && !state.shufflePlayed.has(k)) pool.push(k);
      }
      if (pool.length) return pool[Math.floor(Math.random() * pool.length)];
      if (auto && state.repeat !== 'all') return -1;
      // إعادة خلط الدورة: نبدأ من جديد بكل الحلقات ما عدا الحالية
      state.shufflePlayed.clear();
      state.shufflePlayed.add(state.qIndex);
      var others = [];
      for (var j = 0; j < n; j++) if (j !== state.qIndex) others.push(j);
      if (!others.length) return -1;
      return others[Math.floor(Math.random() * others.length)];
    }
    var next = state.qIndex + 1;
    if (next < n) return next;
    if (state.repeat === 'all') return 0;
    return -1;
  }

  function prevDisabled() {
    if (state.qIndex < 0) return true;
    if (state.shuffle) return state.queue.length <= 1;
    if (state.qIndex > 0) return false;
    return !(state.repeat === 'all' && state.queue.length > 1);
  }

  function nextDisabled() {
    if (state.qIndex < 0) return true;
    if (state.shuffle) return state.queue.length <= 1;
    if (state.qIndex < state.queue.length - 1) return false;
    return !(state.repeat === 'all' && state.queue.length > 1);
  }

  function goNext() {
    var idx = pickNextIndex(false);
    if (idx >= 0) playIndex(idx);
  }

  function goPrev() {
    if (state.qIndex < 0 || !currentItem()) return;
    if (!state.error && (audio.currentTime || 0) > 3) {
      try { audio.currentTime = 0; } catch (e) {}
      updateProgress();
      writeResume(0, true);
      haptic('light');
      return;
    }
    if (state.shuffle) {
      var n = state.queue.length;
      if (n <= 1) return;
      var cur = state.qIndex, r = cur;
      for (var g = 0; g < 20 && r === cur; g++) r = Math.floor(Math.random() * n);
      if (r !== cur) playIndex(r);
      return;
    }
    if (state.qIndex > 0) playIndex(state.qIndex - 1);
    else if (state.repeat === 'all' && state.queue.length > 1) playIndex(state.queue.length - 1);
  }

  var REPEAT_LABELS = { off: 'مقفول', all: 'الكل', one: 'الحلقة' };
  var REPEAT_ARIA = { off: 'وضع التكرار: مقفول', all: 'وضع التكرار: تكرار كل الحلقات', one: 'وضع التكرار: تكرار الحلقة الحالية' };

  function updateModeUI() {
    var rBtn = $('#repeatBtn'), rLabel = $('#repeatLabel'), sBtn = $('#shuffleBtn');
    if (rBtn) {
      rBtn.setAttribute('aria-pressed', state.repeat !== 'off' ? 'true' : 'false');
      rBtn.classList.toggle('is-on', state.repeat !== 'off');
      rBtn.classList.toggle('is-one', state.repeat === 'one');
      rBtn.setAttribute('aria-label', REPEAT_ARIA[state.repeat] || REPEAT_ARIA.off);
      rBtn.setAttribute('title', REPEAT_ARIA[state.repeat] || REPEAT_ARIA.off);
    }
    if (rLabel) rLabel.textContent = REPEAT_LABELS[state.repeat] || REPEAT_LABELS.off;
    if (sBtn) {
      sBtn.setAttribute('aria-pressed', state.shuffle ? 'true' : 'false');
      sBtn.classList.toggle('is-on', !!state.shuffle);
      sBtn.setAttribute('aria-label', state.shuffle ? 'التشغيل العشوائي: مفعّل' : 'التشغيل العشوائي: متوقف');
    }
  }

  function cycleRepeat() {
    state.repeat = state.repeat === 'off' ? 'all' : (state.repeat === 'all' ? 'one' : 'off');
    updateModeUI();
    updatePlayerUI();
    persistPrefs();
    haptic('select');
    showToast(state.repeat === 'off' ? 'التكرار: مقفول' : (state.repeat === 'all' ? 'تكرار كل الحلقات' : 'تكرار الحلقة الحالية'));
  }

  function toggleShuffle() {
    state.shuffle = !state.shuffle;
    if (state.shuffle && state.qIndex >= 0) {
      state.shufflePlayed = new Set([state.qIndex]);
    }
    updateModeUI();
    updatePlayerUI();
    persistPrefs();
    haptic('select');
    showToast(state.shuffle ? 'التشغيل العشوائي مفعّل' : 'التشغيل العشوائي متوقف');
  }

  // ---------- مؤقّت النوم ----------

  function fmtCountdown(ms) {
    var total = Math.max(0, Math.ceil(ms / 1000));
    var h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), s = total % 60;
    return (h > 0 ? h + ':' + (m < 10 ? '0' : '') + m : String(m)) + ':' + (s < 10 ? '0' : '') + s;
  }

  function timerActive() {
    return state.timerEnd > Date.now();
  }

  function updateTimerUI() {
    var active = timerActive();
    var text = active ? fmtCountdown(state.timerEnd - Date.now()) : '';
    // لا نلمس DOM إلا عند تغيّر النص/الحالة (مرة كل ثانية بدل كل 500ms) حتى لا نُرهق قارئ الشاشة
    var sig = (active ? '1' : '0') + '|' + state.timerMin + '|' + text;
    if (state._timerSig === sig) return;
    state._timerSig = sig;
    var tBtn = $('#timerBtn'), tLabel = $('#timerLabel');
    if (tLabel) tLabel.textContent = text;
    if (tBtn) {
      tBtn.classList.toggle('is-on', active);
      tBtn.setAttribute('aria-label', active ? 'مؤقّت النوم: يتبقى ' + text : 'مؤقّت النوم');
    }
    var chips = $$('#timerRow .timer-chip');
    for (var i = 0; i < chips.length; i++) {
      var v = Number(chips[i].getAttribute('data-timer'));
      if (v === 0) { chips[i].hidden = !active; continue; }
      var on = active && state.timerMin === v;
      chips[i].classList.toggle('is-on', on);
      chips[i].setAttribute('aria-pressed', on ? 'true' : 'false');
    }
  }

  function setSleepTimer(min) {
    min = Number(min) || 0;
    if (!min) {
      state.timerEnd = 0;
      state.timerMin = 0;
      saveResumeLocal();
      updateTimerUI();
      haptic('select');
      showToast('أُلغي مؤقّت النوم');
      return;
    }
    state.timerEnd = Date.now() + min * 60000;
    state.timerMin = min;
    saveResumeLocal();
    updateTimerUI();
    haptic('success');
    showToast('سيتوقف التشغيل بعد ' + min + ' دقيقة');
  }

  function expireTimer() {
    state.timerEnd = 0;
    state.timerMin = 0;
    saveResumeLocal();
    updateTimerUI();
    if (state.qIndex >= 0 && currentItem()) writeResume(audio.currentTime || 0, true);
    if (!audio.paused) {
      state.loading = false;
      state.playing = false;
      try { audio.pause(); } catch (e) {}
    }
    updatePlayerUI();
    haptic('select');
    showToast('انتهى مؤقّت النوم — تصبح على خير 🌙');
  }

  function tickTimer() {
    if (!state.timerEnd) return;
    if (state.timerEnd <= Date.now()) expireTimer();
    else updateTimerUI();
  }

  function startClock() {
    setInterval(tickTimer, 1000);
  }

  // ---------- إغلاق الملف الحالي ----------

  function clearMediaSession() {
    var ms = navigator.mediaSession;
    if (!ms) return;
    try { ms.metadata = null; ms.playbackState = 'none'; } catch (e) {}
  }

  function stopPlayback() {
    if (state.qIndex < 0 && !state.queue.length) return;
    // نحفظ آخر موضع قبل المسح حتى يعمل شريط «أكمل الإستماع»
    if (state.qIndex >= 0 && currentItem()) writeResume(audio.currentTime || 0, true);
    state.playSeq++;
    state.qIndex = -1;
    state.queue = [];
    state.queueKey = null;
    state.queuePlaylistId = '';
    state.queueKind = null;
    state.queueTitle = '';
    state.queueSubtitle = '';
    state.queueCover = null;
    state.queueItemLabel = 'الحلقة';
    state.resumeReq++;
    state.resumeDismissed = '';
    state.error = false;
    state.loading = false;
    state.playing = false;
    state.seeking = false;
    state.pendingSeek = 0;
    state.mediaKey = null;
    state._artKey = null;
    state.shufflePlayed = new Set();
    try { audio.pause(); } catch (e) {}
    audio.removeAttribute('src');
    try { delete audio.dataset.src; } catch (e) { audio.dataset.src = ''; }
    try { audio.load(); } catch (e) {}
    revokeOfflinePlayUrl();
    clearMediaSession();
    updatePlayerUI();
    haptic('light');
    showToast('أُغلق الملف الحالي');
  }

  function markPlaybackError() {
    if (state.qIndex < 0) return;
    state.error = true;
    state.loading = false;
    state.playing = false;
    haptic('error');
    openSheet();
    updatePlayerUI();
  }

  function cycleSpeed() {
    var i = SPEEDS.indexOf(state.speed);
    if (i < 0) i = SPEEDS.indexOf(1);
    state.speed = SPEEDS[(i + 1) % SPEEDS.length];
    try { audio.playbackRate = state.speed; } catch (e) {}
    updatePlayerUI();
    persistPrefs();
    haptic('select');
    showToast('سرعة التشغيل ' + formatSpeed(state.speed));
  }

  function mediaDuration() {
    var d = audio.duration;
    if (isFinite(d) && d > 0) return d;
    var item = currentItem();
    return (item && item.durationSec > 0) ? item.durationSec : 0;
  }

  function seekableDuration() {
    var d = audio.duration;
    return (isFinite(d) && d > 0) ? d : 0;
  }

  function updateProgress() {
    if (state.seeking) return;
    var dur = seekableDuration();
    var shownDur = mediaDuration();
    var cur = audio.currentTime || 0;
    var pct = dur ? Math.max(0, Math.min(100, (cur / dur) * 100)) : 0;
    var sb = $('#seekBar');
    if (sb) {
      sb.value = String(Math.round(pct * 10));
      sb.style.setProperty('--p', pct.toFixed(2) + '%');
      sb.disabled = !dur;
      sb.setAttribute('aria-valuetext', fmtClock(cur) + ' من ' + fmtClock(shownDur));
    }
    var tc = $('#timeCurrent'), tt = $('#timeTotal');
    if (tc) tc.textContent = fmtClock(cur);
    if (tt) tt.textContent = fmtClock(shownDur);
    var fill = $('#miniProgressFill');
    if (fill) fill.style.width = pct.toFixed(2) + '%';
    updateMediaPosition();
  }

  function updateMediaPosition() {
    var ms = navigator.mediaSession;
    if (!ms || typeof ms.setPositionState !== 'function') return;
    var dur = seekableDuration();
    if (!dur) return;
    var now = Date.now();
    if (state._lastPosAt && now - state._lastPosAt < 900) return;
    state._lastPosAt = now;
    try {
      var cur = Math.min(Math.max(0, audio.currentTime || 0), Math.max(0, dur - 0.05));
      ms.setPositionState({ duration: dur, playbackRate: state.speed || 1, position: cur });
    } catch (e) {}
  }

  function updateMediaMetadata(item) {
    var ms = navigator.mediaSession;
    if (!ms) return;
    var key = state.queueKey + '|' + state.qIndex + '|' + item.url;
    if (state.mediaKey !== key) {
      state.mediaKey = key;
      state._lastPosAt = 0;
      try {
        if (typeof MediaMetadata === 'function') {
          var art = [];
          if (state.queueCover) { try { art = [{ src: new URL(state.queueCover, location.href).href, sizes: '512x512', type: 'image/jpeg' }]; } catch (e) {} }
          ms.metadata = new MediaMetadata({
            title: item.title,
            artist: state.queueSubtitle || 'إسلام بودكاست',
            album: state.queueTitle || 'إسلام بودكاست',
            artwork: art
          });
        }
      } catch (e) {}
    }
    try { ms.playbackState = state.playing ? 'playing' : (state.loading ? 'playing' : 'paused'); } catch (e) {}
  }

  function setupMediaSession() {
    var ms = navigator.mediaSession;
    if (!ms || typeof ms.setActionHandler !== 'function') return;
    function safe(action, fn) { try { ms.setActionHandler(action, fn); } catch (e) {} }
    safe('play', function () { if (!state.playing) togglePlay(); });
    safe('pause', function () { if (!audio.paused) { state.loading = false; state.playing = false; audio.pause(); updatePlayerUI(); } });
    safe('stop', function () { stopPlayback(); });
    safe('previoustrack', function () { goPrev(); });
    safe('nexttrack', function () { goNext(); });
    safe('seekto', function (d) {
      var dur = seekableDuration();
      var t = d ? Number(d.seekTime) : NaN;
      if (!dur || !isFinite(t)) return;
      try { audio.currentTime = Math.min(Math.max(0, t), Math.max(0, dur - 0.05)); } catch (e) {}
    });
    safe('seekbackward', function (d) {
      if (!seekableDuration()) return;
      var off = (d && d.seekOffset) || 10;
      try { audio.currentTime = Math.max(0, (audio.currentTime || 0) - off); } catch (e) {}
    });
    safe('seekforward', function (d) {
      if (!seekableDuration()) return;
      var off = (d && d.seekOffset) || 30;
      try { audio.currentTime = Math.min(seekableDuration(), (audio.currentTime || 0) + off); } catch (e) {}
    });
  }

  function highlightRow(prev, target, active) {
    if (prev && prev !== target) {
      prev.classList.remove('is-current', 'is-playing');
      prev.removeAttribute('aria-current');
    }
    if (target) {
      target.classList.add('is-current');
      target.classList.toggle('is-playing', !!active);
      target.setAttribute('aria-current', 'true');
    }
    return target;
  }

  // نُحدّث الصف الحالي والصف السابق فقط بدل مسح كل صفوف القائمة عند كل تغيير حالة
  function syncEpisodeHighlight() {
    if (state.episodes) {
      var mine = state.queueKey === state.episodes.key && state.qIndex >= 0;
      var target = mine ? view.querySelector('.ep-row[data-ep-index="' + state.qIndex + '"]') : null;
      state._hlEpRow = highlightRow(state._hlEpRow, target, state.playing && !state.loading && !state.error);
      syncFavButtons();
    }
    var curItem = currentItem();
    var favOn = state.queueKey === 'favs' && state.qIndex >= 0 && !!(curItem && curItem._favUrl);
    var favTarget = favOn ? view.querySelector('.fav-row[data-fav-index="' + state.qIndex + '"]') : null;
    state._hlFavRow = highlightRow(state._hlFavRow, favTarget, state.playing && !state.loading && !state.error);
  }

  function artHtml(extraClass, cover, kind) {
    var c = cover !== undefined ? cover : state.queueCover;
    var k = kind !== undefined ? kind : state.queueKind;
    if (c) {
      var cu = String(c).trim();
      // صور الأغلفة: مسار محلي تحت assets/ أو رابط http/https فقط (لا مخططات أخرى من بيانات السحابة/الخلاصات)
      var okImg = /^https?:\/\//i.test(cu) || /^assets\/[A-Za-z0-9._\-\/]+$/.test(cu);
      if (okImg) return '<img src="' + esc(cu) + '" alt="" referrerpolicy="no-referrer" data-fallback="1">';
    }
    return icon(k === 'quran' ? 'rub' : 'book', extraClass || '');
  }

  function updatePlayerUI() {
    var has = state.queue.length > 0 && state.qIndex >= 0;
    app.classList.toggle('is-playing', !!(has && state.playing));
    app.classList.toggle('is-loading', !!(has && state.loading));

    var miniPlay = $('#miniPlay'), playBtn = $('#playBtn');
    var label = state.playing ? 'إيقاف مؤقت' : 'تشغيل';
    if (miniPlay) miniPlay.setAttribute('aria-label', label);
    if (playBtn) playBtn.setAttribute('aria-label', state.playing ? 'إيقاف مؤقت' : (state.error ? 'إعادة المحاولة' : 'تشغيل'));

    if (!has) {
      miniPlayer.hidden = true;
      document.body.classList.remove('has-player');
      if (state.sheetOpen) closeSheet();
      syncEpisodeHighlight();
      updateSheetFav();
      updateSheetOffline();
      updateModeUI();
      updateTimerUI();
      return;
    }
    var item = currentItem();
    miniPlayer.hidden = false;
    document.body.classList.add('has-player');

    var favItem = (state.queueKey === 'favs' && item._fav) ? item._fav : null;
    var artCover = (favItem && favItem.cover) || state.queueCover || null;
    var artKind = (favItem && favItem.playlistKind) || state.queueKind || '';
    var artKey = (artCover || 'icon') + '|' + artKind;
    if (state._artKey !== artKey) {
      state._artKey = artKey;
      $('#miniArt').innerHTML = artHtml('', artCover, artKind);
      $('#sheetArt').innerHTML = artHtml('icon-art', artCover, artKind);
    }
    $('#sheetArt').classList.toggle('is-playing', !!(state.playing && !state.error));

    $('#miniTitle').textContent = item.title;
    $('#miniSub').textContent = state.error
      ? 'تعذّر التشغيل — اضغط للتفاصيل'
      : state.queueTitle + ' • ' + fmtInt(state.qIndex + 1) + ' من ' + fmtInt(state.queue.length);
    $('#miniNext').disabled = nextDisabled();

    $('#sheetSeries').textContent = state.queueTitle;
    $('#sheetTitle').textContent = item.title;
    $('#sheetSubtitle').textContent = state.queueSubtitle || '';
    $('#queuePos').textContent = state.queueItemLabel + ' ' + fmtInt(state.qIndex + 1) + ' من ' + fmtInt(state.queue.length);
    $('#prevBtn').disabled = prevDisabled();
    $('#nextBtn').disabled = nextDisabled();
    $('#playerError').hidden = !state.error;

    var speedBtn = $('#speedBtn');
    $('#speedLabel').textContent = formatSpeed(state.speed);
    if (speedBtn) {
      speedBtn.setAttribute('aria-label', 'سرعة التشغيل ' + formatSpeed(state.speed) + ' — اضغط للتغيير');
      speedBtn.setAttribute('title', 'تغيير سرعة التشغيل');
    }

    updateProgress();
    updateMediaMetadata(item);
    syncEpisodeHighlight();
    updateModeUI();
    updateTimerUI();
    updateSheetFav();
    updateSheetOffline();
  }

  // ---------- الإعدادات: طريقة العرض وصور الشخصيات ----------

  function modeLabel(mode) {
    return mode === 'medium' ? 'متوسطة' : mode === 'list' ? 'قائمة' : 'كبيرة';
  }

  // بطاقات الرئيسية (الشخصيات + القرآن) — مشتركة بين البناء الكامل وتحديث الشبكة فقط
  function homeCardsHtml() {
    var c = state.catalog;
    var cards = (c.personalities || []).map(personalityCardHtml).join('');
    if (c.quran) cards += quranCardHtml(c.quran);
    return cards;
  }

  // تحديث شبكة الرئيسية وحدها دون إعادة بناء مربع البحث (يحافظ على التركيز أثناء الكتابة)
  function refreshHomeGrid() {
    var body = $('#homeBody');
    if (!body) return false;
    var cards = homeCardsHtml();
    var grid = body.querySelector('.home-grid');
    if (!cards) { if (grid) grid.remove(); return false; }
    if (!grid) {
      grid = document.createElement('div');
      body.appendChild(grid);
    }
    grid.className = 'home-grid mode-' + state.cardMode;
    grid.innerHTML = cards;
    return true;
  }

  // عكس الإعدادات المحفوظة على عناصر ورقة الإعدادات
  function syncSettingsUi() {
    if (!settingsSheet) return;
    var modes = $$('[data-card-mode]', settingsSheet);
    for (var i = 0; i < modes.length; i++) {
      var on = modes[i].getAttribute('data-card-mode') === state.cardMode;
      modes[i].setAttribute('aria-checked', on ? 'true' : 'false');
      modes[i].tabIndex = on ? 0 : -1;
    }
    var sw = $('#showImagesToggle', settingsSheet);
    if (sw) sw.setAttribute('aria-checked', state.showImages !== false ? 'true' : 'false');
    var row = $('.setting-row', settingsSheet);
    if (row) row.classList.toggle('is-off', state.showImages === false);
  }

  function applySettingsToDom() {
    syncSettingsUi();
  }

  // إعادة رسم الشاشة الحالية بعد تغيير «طريقة العرض» أو «صور الشخصيات»
  function rerenderForDisplayPrefs() {
    if (!state.booted || !state.route) return;
    var n = state.route.name;
    if (n === 'home') refreshHomeGrid();
    else if (n === 'favorites') { renderFavorites(); syncEpisodeHighlight(); }
    else if (n === 'personality') renderPersonality(state.route);
    syncFavButtons();
  }

  function setCardMode(mode) {
    mode = String(mode || '');
    if (CARD_MODES.indexOf(mode) < 0 || state.cardMode === mode) return;
    state.cardMode = mode;
    persistPrefs();
    haptic('select');
    syncSettingsUi();
    rerenderForDisplayPrefs();
    showToast('طريقة العرض: ' + modeLabel(mode));
  }

  function setShowImages(on) {
    on = !!on;
    if ((state.showImages !== false) === on) return;
    state.showImages = on;
    persistPrefs();
    haptic('select');
    syncSettingsUi();
    rerenderForDisplayPrefs();
    showToast(on ? 'تظهر صور الشخصيات' : 'يظهر شعار التطبيق بدل صور الشخصيات');
  }

  // ---------- الأوراق السفلية (المشغّل والإعدادات) ----------

  function activeSheetEl() {
    return state.settingsOpen ? settingsSheet : (state.sheetOpen ? playerSheet : null);
  }

  // تعطيل ما خلف الورقة المفتوحة للمتصفحات الحديثة (inert) — يكمّل حصر التركيز بالأسفل للمتصفحات الأقدم
  function setBackgroundInert(on) {
    var active = activeSheetEl();
    var els = [$('#topbar'), view, miniPlayer, playerSheet, settingsSheet];
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      if (!el) continue;
      try {
        if (on && el === active) { el.removeAttribute('inert'); el.removeAttribute('aria-hidden'); continue; }
        if (on) { el.setAttribute('inert', ''); el.setAttribute('aria-hidden', 'true'); }
        else { el.removeAttribute('inert'); el.removeAttribute('aria-hidden'); }
      } catch (e) {}
    }
  }

  function sheetFocusables(sheet) {
    if (!sheet) return [];
    var nodes = sheet.querySelectorAll('button:not([disabled]):not([tabindex="-1"]), a[href], input:not([disabled]), [tabindex]:not([tabindex="-1"])');
    var out = [];
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      if (n.hidden || n.closest('[hidden]')) continue;
      if (n.getClientRects().length === 0) continue;
      out.push(n);
    }
    return out;
  }

  function trapSheetFocus(e) {
    var sheet = activeSheetEl();
    var list = sheetFocusables(sheet);
    if (!list.length) { e.preventDefault(); return; }
    var first = list[0], last = list[list.length - 1];
    var active = document.activeElement;
    var inside = sheet.contains(active);
    if (e.shiftKey) {
      if (!inside || active === first) { e.preventDefault(); last.focus(); }
    } else if (!inside || active === last) {
      e.preventDefault(); first.focus();
    }
  }

  function openSheet() {
    if (state.sheetOpen || state.settingsOpen) return;
    if (!(state.queue.length > 0 && state.qIndex >= 0)) return;
    state.sheetOpen = true;
    state.lastFocus = document.activeElement;
    sheetBackdrop.hidden = false;
    playerSheet.hidden = false;
    document.body.classList.add('sheet-open');
    setBackgroundInert(true);
    try { if (TG && typeof TG.disableVerticalSwipes === 'function') TG.disableVerticalSwipes(); } catch (e) {}
    syncTelegramBack();
    updatePlayerUI();
    setTimeout(function () {
      try { $('#sheetClose').focus({ preventScroll: true }); } catch (e) {}
    }, 80);
  }

  function closeSheet() {
    if (!state.sheetOpen) return;
    state.sheetOpen = false;
    playerSheet.hidden = true;
    sheetBackdrop.hidden = true;
    document.body.classList.remove('sheet-open');
    setBackgroundInert(false);
    try { if (TG && typeof TG.enableVerticalSwipes === 'function') TG.enableVerticalSwipes(); } catch (e) {}
    syncTelegramBack();
    try {
      if (state.lastFocus && typeof state.lastFocus.focus === 'function' && document.contains(state.lastFocus)) {
        state.lastFocus.focus({ preventScroll: true });
      }
    } catch (e) {}
  }

  function openSettings() {
    if (state.settingsOpen) return;
    if (state.sheetOpen) closeSheet();
    state.settingsOpen = true;
    state.settingsLastFocus = document.activeElement;
    syncSettingsUi();
    syncOfflineSettings();
    sheetBackdrop.hidden = false;
    settingsSheet.hidden = false;
    document.body.classList.add('sheet-open');
    setBackgroundInert(true);
    try { if (TG && typeof TG.disableVerticalSwipes === 'function') TG.disableVerticalSwipes(); } catch (e) {}
    syncTelegramBack();
    loadStats(false);
    setTimeout(function () {
      if (!state.settingsOpen) return;
      try { $('#settingsClose').focus({ preventScroll: true }); } catch (e) {}
    }, 80);
  }

  function closeSettings() {
    if (!state.settingsOpen) return;
    state.settingsOpen = false;
    settingsSheet.hidden = true;
    if (!state.sheetOpen) {
      sheetBackdrop.hidden = true;
      document.body.classList.remove('sheet-open');
      setBackgroundInert(false);
      try { if (TG && typeof TG.enableVerticalSwipes === 'function') TG.enableVerticalSwipes(); } catch (e) {}
    }
    syncTelegramBack();
    try {
      if (state.settingsLastFocus && typeof state.settingsLastFocus.focus === 'function' && document.contains(state.settingsLastFocus)) {
        state.settingsLastFocus.focus({ preventScroll: true });
      }
    } catch (e) {}
  }

  function retryEpisodes() {
    var ep = state.episodes;
    if (!ep) return;
    state.feeds.delete(ep.key);
    ep.status = 'loading';
    ep.error = null;
    var box = $('#episodes');
    if (box) box.innerHTML = skeletonHtml();
    var btn = $('#playAllBtn');
    if (btn) btn.disabled = true;
    loadEpisodes(ep, state.routeToken);
  }

  // ---------- ربط أحداث المشغّل ----------

  // تطبيق موضع الاستئناف المؤجَّل عند معرفة المدة/بدء إمكان القراءة.
  // البثّ المقسّم قد يبلّغ duration = Infinity؛ نجرّب الضبط مباشرة بدل إسقاط الموضع.
  function applyPendingSeek() {
    var ps = state.pendingSeek;
    if (!(ps > 1)) return;
    var d = audio.duration;
    var target = ps;
    if (isFinite(d) && d > 0) {
      if (ps >= d - 1) { state.pendingSeek = 0; return; }
      target = Math.min(ps, d - 1);
    }
    try {
      audio.currentTime = target;
      state.pendingSeek = 0;
    } catch (e) {}
  }

  // فشل تحميل https بعد ترقية رابط http: نُعيد المحاولة مرة واحدة بالرابط الأصلي (بعض المضيفين بلا TLS)
  function retryViaHttpIfNeeded() {
    if (state.httpTried || state.qIndex < 0) return false;
    var item = currentItem();
    if (!item || !item.httpUrl || !isHttpUrl(item.httpUrl) || item.httpUrl === item.url) return false;
    state.httpTried = true;
    state.loading = true;
    state.error = false;
    state.pendingSeek = state.pendingSeek || state.lastStartAt || 0;
    try { setAudioSource(item.httpUrl, item.url); } catch (e) { return false; }
    try { audio.playbackRate = state.speed; } catch (e2) {}
    updatePlayerUI();
    attemptPlay(state.qIndex);
    return true;
  }

  function bindAudio() {
    audio.addEventListener('playing', function () {
      state.loading = false;
      state.playing = true;
      state.error = false;
      updatePlayerUI();
    });
    audio.addEventListener('play', function () {
      state.playing = true;
      updatePlayerUI();
    });
    audio.addEventListener('pause', function () {
      state.playing = false;
      if (state.error) state.loading = false;
      // لا نكتب استئنافًا لملف لم يبدأ فعليًا (currentTime = 0) مثل محاولة فاشلة أو تبديل مصدر
      if (state.qIndex >= 0 && currentItem() && !state.error && (audio.currentTime || 0) >= 0.2) writeResume(audio.currentTime || 0, true);
      updatePlayerUI();
    });
    audio.addEventListener('waiting', function () {
      if (state.error || state.qIndex < 0) return;
      state.loading = true;
      updatePlayerUI();
    });
    audio.addEventListener('timeupdate', function () {
      updateProgress();
      saveResumeThrottled();
    });
    audio.addEventListener('durationchange', function () { applyPendingSeek(); updateProgress(); });
    audio.addEventListener('loadedmetadata', function () { applyPendingSeek(); updateProgress(); });
    audio.addEventListener('canplay', function () { applyPendingSeek(); });
    audio.addEventListener('ended', function () {
      state.playing = false;
      state.loading = false;
      if (state.error || state.qIndex < 0) { updatePlayerUI(); return; }
      // تكرار الحلقة الواحدة: نُعيدها من البداية
      if (state.repeat === 'one') {
        state.loading = true;
        state.playing = false;
        try { audio.currentTime = 0; } catch (e) {}
        state.pendingSeek = 0;
        writeResume(0, true);
        updatePlayerUI();
        attemptPlay(state.qIndex);
        return;
      }
      var next = pickNextIndex(true);
      if (next >= 0) {
        playIndex(next);
      } else {
        // نهاية القائمة: نمسح موضع الاستئناف حتى تبدأ من جديد
        state.pendingSeek = 0;
        writeResume(0, true);
        try { audio.currentTime = 0; } catch (e) {}
        updatePlayerUI();
      }
    });
    audio.addEventListener('error', function () {
      if (!audio.dataset.src || state.qIndex < 0) return;
      // فشل تشغيل النسخة المحفوظة: نعود للشبكة بنفس الرابط
      if (state.offlinePlayUrl && audio.src === state.offlinePlayUrl) {
        var net = audio.dataset.src;
        var idx = state.qIndex;
        state.playSeq++;
        state.loading = true;
        state.error = false;
        try { setAudioSource(net, net); } catch (e) {}
        try { audio.playbackRate = state.speed; } catch (e2) {}
        updatePlayerUI();
        attemptPlay(idx);
        return;
      }
      if (retryViaHttpIfNeeded()) return;
      markPlaybackError();
    });
  }

  function bindUi() {
    var themeToggle = $('#themeToggle');
    if (themeToggle) themeToggle.addEventListener('click', function () {
      var next = currentTheme() === 'dark' ? 'light' : 'dark';
      applyTheme(next, true);
      haptic('select');
      showToast(next === 'light' ? 'الوضع الفاتح' : 'الوضع الداكن');
    });

    var backBtn = $('#backBtn');
    if (backBtn) backBtn.addEventListener('click', goBack);

    // ورقة الإعدادات: فتح/إغلاق + طريقة العرض + صور الشخصيات + الإحصاءات (عبر التفويض داخل الورقة)
    var settingsBtn = $('#settingsBtn');
    if (settingsBtn) settingsBtn.addEventListener('click', openSettings);
    var settingsClose = $('#settingsClose');
    if (settingsClose) settingsClose.addEventListener('click', closeSettings);
    if (settingsSheet) {
      settingsSheet.addEventListener('click', function (e) {
        var t = e.target;
        if (!t || !t.closest) return;
        var modeBtn = t.closest('[data-card-mode]');
        if (modeBtn) { setCardMode(modeBtn.getAttribute('data-card-mode')); return; }
        if (t.closest('#showImagesToggle')) { setShowImages(state.showImages === false); return; }
        if (t.closest('#offlineClearAll')) { offlineClearClick(); return; }
        var offDel = t.closest('[data-action="offline-delete"]');
        if (offDel) { offlineDelete(offDel.getAttribute('data-offline-url') || ''); haptic('select'); return; }
        if (t.closest('#statsRefresh') || t.closest('[data-stats-retry]')) { loadStats(true); return; }
      });
      // تنقّل لوحة المفاتيح داخل مجموعة أزرار طريقة العرض (radiogroup) — RTL: اليسار للأمام
      settingsSheet.addEventListener('keydown', function (e) {
        var t = e.target;
        var modeBtn = t && t.closest ? t.closest('[data-card-mode]') : null;
        if (!modeBtn) return;
        var dir = 0;
        if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') dir = 1;
        else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') dir = -1;
        else if (e.key === 'Home') dir = -2;
        else if (e.key === 'End') dir = 2;
        if (!dir) return;
        e.preventDefault();
        var idx = CARD_MODES.indexOf(state.cardMode);
        if (dir === -2) idx = 0;
        else if (dir === 2) idx = CARD_MODES.length - 1;
        else idx = (idx + dir + CARD_MODES.length) % CARD_MODES.length;
        var next = CARD_MODES[idx];
        setCardMode(next);
        var nb = settingsSheet.querySelector('[data-card-mode="' + next + '"]');
        if (nb) nb.focus();
      });
    }

    $('#miniOpen').addEventListener('click', openSheet);
    $('#miniPlay').addEventListener('click', function () { togglePlay(); });
    $('#miniNext').addEventListener('click', function () { goNext(); });
    var miniStop = $('#miniStop');
    if (miniStop) miniStop.addEventListener('click', stopPlayback);
    $('#sheetClose').addEventListener('click', closeSheet);
    sheetBackdrop.addEventListener('click', function () {
      if (state.settingsOpen) closeSettings(); else closeSheet();
    });
    $('#playBtn').addEventListener('click', function () { togglePlay(); });
    $('#prevBtn').addEventListener('click', function () { goPrev(); });
    $('#nextBtn').addEventListener('click', function () { goNext(); });
    $('#speedBtn').addEventListener('click', cycleSpeed);
    var repeatBtn = $('#repeatBtn');
    if (repeatBtn) repeatBtn.addEventListener('click', cycleRepeat);
    var shuffleBtn = $('#shuffleBtn');
    if (shuffleBtn) shuffleBtn.addEventListener('click', toggleShuffle);
    var timerBtn = $('#timerBtn'), timerRow = $('#timerRow');
    if (timerBtn && timerRow) {
      timerBtn.addEventListener('click', function () {
        var open = timerRow.hidden;
        timerRow.hidden = !open;
        timerBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
        haptic('select');
      });
      timerRow.addEventListener('click', function (e) {
        var chip = e.target && e.target.closest ? e.target.closest('.timer-chip') : null;
        if (!chip) return;
        setSleepTimer(Number(chip.getAttribute('data-timer')) || 0);
      });
    }
    var sheetFavBtn = $('#sheetFavBtn');
    if (sheetFavBtn) sheetFavBtn.addEventListener('click', function () {
      var favEntry = favEntryForCurrent();
      if (favEntry) toggleFavorite(favEntry);
    });
    var sheetDl = $('#sheetDownloadBtn');
    if (sheetDl) sheetDl.addEventListener('click', function () { downloadEpisode(currentItem()); });
    var sheetOff = $('#sheetOfflineBtn');
    if (sheetOff) sheetOff.addEventListener('click', function () {
      var item = currentItem();
      if (!item) return;
      var u = normalizeUrl(item.url || '');
      if (isOfflineCached(u)) { haptic('select'); offlineDelete(u); return; }
      if (state.offlineSaving[u]) { showToast('هذا الملف قيد الحفظ بالفعل'); return; }
      haptic('select');
      var fe = favEntryForCurrent() || {};
      var entry = {
        url: u, title: item.title || 'ملف صوتي',
        playlistId: fe.playlistId || '',
        playlistKind: fe.playlistKind === 'quran' ? 'quran' : 'feed',
        playlistTitle: fe.playlistTitle || '',
        index: Number(fe.itemIndex) || 0
      };
      offlineSaveItem(entry).then(function (res) {
        if (res && res.ok) { haptic('success'); showToast('حُفظ للاستماع دون اتصال'); }
      });
    });
    var sheetStop = $('#sheetStopBtn');
    if (sheetStop) sheetStop.addEventListener('click', stopPlayback);
    $('#errorSourceBtn').addEventListener('click', function () {
      var item = currentItem();
      if (item && item.source) openExternal(item.source);
    });

    // شاشة البحث تُبنى ديناميكيًا مع الرئيسية — نربط عبر التفويض
    var onSearchInput = function (e) {
      var el = e.target;
      if (!el || el.id !== 'searchInput') return;
      state.search.q = el.value || '';
      state.search.limit = 40;
      var pending = (state.search.q.trim() && !state.search.epIndex) ? ensureEpisodeIndex() : null;
      updateSearchView();
      refreshSearchAfterIndex(pending);
    };
    document.addEventListener('input', onSearchInput, true);
    document.addEventListener('search', onSearchInput, true);

    var seekBar = $('#seekBar');
    seekBar.addEventListener('input', function () {
      if (!seekableDuration()) return;
      state.seeking = true;
      var pct = Number(seekBar.value) / 10;
      seekBar.style.setProperty('--p', pct.toFixed(2) + '%');
      var t = seekableDuration() * pct / 100;
      var tc = $('#timeCurrent');
      if (tc) tc.textContent = fmtClock(t);
      var fill = $('#miniProgressFill');
      if (fill) fill.style.width = pct.toFixed(2) + '%';
    });
    function commitSeek() {
      if (!state.seeking) return;
      state.seeking = false;
      var dur = seekableDuration();
      if (dur) {
        try { audio.currentTime = dur * (Number(seekBar.value) / 1000); } catch (e) {}
        haptic('select');
      }
      updateProgress();
    }
    seekBar.addEventListener('change', commitSeek);
    seekBar.addEventListener('pointerup', commitSeek);

    document.addEventListener('click', function (e) {
      var ext = e.target && e.target.closest ? e.target.closest('a[data-external]') : null;
      if (ext) {
        e.preventDefault();
        var url = ext.getAttribute('href') || '';
        var item = currentItem();
        openExternal(url || (item && item.source) || '');
        return;
      }
    });

    // عودة التطبيق للواجهة: نتحقق من مؤقّت النوم فورًا (قد يكون المؤقّت تأخّر أثناء خلفية النظام)
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) { tickTimer(); statsHeartbeat(); }
    });

    view.addEventListener('click', function (e) {
      var t = e.target;
      if (!t || !t.closest) return;
      var act = t.closest('[data-action]');
      if (act) {
        var action = act.getAttribute('data-action');
        if (action === 'play-all') {
          if (state.episodes && state.episodes.status === 'ready') playFromEpisodes(state.episodes, 0);
        } else if (action === 'retry-episodes') {
          retryEpisodes();
        } else if (action === 'resume') {
          resumePlayback(act.getAttribute('data-resume-key') || '');
        } else if (action === 'resume-remove') {
          removeResume(act.getAttribute('data-resume-key') || '');
        } else if (action === 'search-clear') {
          clearSearch();
        } else if (action === 'search-more') {
          state.search.limit = (state.search.limit || 40) + 40;
          updateSearchView();
        } else if (action === 'search-ep-retry') {
          var retryP = ensureEpisodeIndex();
          updateSearchView();
          refreshSearchAfterIndex(retryP);
        } else if (action === 'share-personality') {
          var spf = act.getAttribute('data-folder') || '';
          var sps = spf ? findPersonality(spf) : null;
          openShare(shareParamForPersonality(spf), sps ? sps.name : '');
        } else if (action === 'share-playlist') {
          var spl = state.episodes && state.episodes.node;
          var spt = document.getElementById('playlistTitle');
          openShare(act.getAttribute('data-share-param') || '', spl ? (spl.title || '') : (spt ? spt.textContent : ''));
        } else if (action === 'share-episode') {
          if (state.episodes && state.episodes.status === 'ready') {
            shareEpisode(state.episodes, Number(act.getAttribute('data-ep-index')));
          }
        } else if (action === 'share-fav') {
          var sfv = state.favs[Number(act.getAttribute('data-fav-index'))];
          if (sfv) {
            var sfvNode = playlistNodeById(sfv.playlistId);
            openShare(sfvNode ? shareParamForEpisode(sfvNode, sfv.itemIndex) : '', sfv.title || '');
          }
        } else if (action === 'download-episode') {
          var di = Number(act.getAttribute('data-ep-index'));
          if (state.episodes && state.episodes.status === 'ready') downloadEpisode(state.episodes.items[di]);
        } else if (action === 'offline-episode') {
          var ofi = Number(act.getAttribute('data-ep-index'));
          var ofEp = state.episodes;
          if (ofEp && ofEp.status === 'ready' && ofEp.items && ofEp.items[ofi]) {
            var ofIt = ofEp.items[ofi];
            var ofU = normalizeUrl(ofIt.url || '');
            if (isOfflineCached(ofU)) {
              haptic('select');
              offlineDelete(ofU);
            } else if (state.offlineSaving[ofU]) {
              showToast('هذا الملف قيد الحفظ بالفعل');
            } else {
              haptic('select');
              offlineSaveItem({
                url: ofU, title: ofIt.title || ('الحلقة ' + (ofi + 1)),
                playlistId: ofEp.key || '',
                playlistKind: ofEp.kind === 'quran' ? 'quran' : 'feed',
                playlistTitle: (ofEp.node && ofEp.node.title) || '',
                index: ofi
              }).then(function (res) {
                if (res && res.ok) { haptic('success'); showToast('حُفظ للاستماع دون اتصال'); }
              });
            }
          }
        } else if (action === 'offline-playlist') {
          offlineTogglePlaylist();
        } else if (action === 'toggle-fav') {
          var ti = Number(act.getAttribute('data-ep-index'));
          if (state.episodes && state.episodes.status === 'ready') toggleFavorite(favEntryForEpisode(state.episodes, ti));
        } else if (action === 'play-fav') {
          playFavoritesAt(Number(act.getAttribute('data-fav-index')));
        } else if (action === 'download-fav') {
          downloadEpisode(state.favs[Number(act.getAttribute('data-fav-index'))]);
        } else if (action === 'unfav') {
          toggleFavorite(state.favs[Number(act.getAttribute('data-fav-index'))]);
        } else if (action === 'toggle-fav-personality') {
          var fsf = act.getAttribute('data-folder') || '';
          if (fsf) toggleFavPersonality(fsf);
        } else if (action === 'toggle-fav-playlist') {
          var fsp = act.getAttribute('data-playlist-id') || '';
          if (fsp) toggleFavPlaylist(fsp);
        } else if (action === 'unfav-personality') {
          var usf = act.getAttribute('data-folder') || '';
          if (usf && isFavPersonality(usf)) toggleFavPersonality(usf);
        } else if (action === 'unfav-playlist') {
          var usp = act.getAttribute('data-playlist-id') || '';
          if (usp && isFavPlaylist(usp)) toggleFavPlaylist(usp);
        }
        return;
      }
      var srEp = t.closest('a.sr-ep');
      if (srEp) {
        // نترك الرابط يغيّر المسار إلى القائمة، ونحفظ الحلقة المطلوبة لفتحها وتشغيلها بعد تحميل الخلاصة
        state.pendingEpisode = {
          key: srEp.getAttribute('data-ep-key') || '',
          index: Number(srEp.getAttribute('data-ep-index')) || 0,
          title: srEp.getAttribute('data-ep-title') || ''
        };
        return;
      }
      var epRow = t.closest('.ep-row[data-ep-index]');
      if (epRow) {
        var idx = Number(epRow.getAttribute('data-ep-index'));
        if (state.episodes && state.episodes.status === 'ready') playFromEpisodes(state.episodes, idx);
      }
    });

    document.addEventListener('keydown', function (e) {
      if (!anySheetOpen()) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        if (state.settingsOpen) closeSettings(); else closeSheet();
        return;
      }
      if (e.key === 'Tab') trapSheetFocus(e);
    });
  }

  // ---------- تلميح الضغط المطوّل على الأزرار الأيقونية ----------

  function initLongPressTips() {
    if (!window.PointerEvent) return;
    var LONGPRESS_MS = 450;
    var tipEl = null, hideTimer = null, pressTimer = null, press = null;
    var activeEl = null, suppressEl = null, suppressUntil = 0;

    function ensureTip() {
      if (tipEl) return tipEl;
      tipEl = document.createElement('div');
      tipEl.className = 'longpress-tip';
      tipEl.setAttribute('role', 'tooltip');
      tipEl.setAttribute('aria-hidden', 'true');
      document.body.appendChild(tipEl);
      return tipEl;
    }

    function hideTip() {
      clearTimeout(hideTimer);
      hideTimer = null;
      activeEl = null;
      if (tipEl) tipEl.classList.remove('is-on');
    }

    function cancelPress() {
      clearTimeout(pressTimer);
      pressTimer = null;
      press = null;
    }

    // التلميح للأزرار الأيقونية فقط (بلا نص ظاهر) ويأخذ اسمه من aria-label أو title
    function tipLabelFor(btn) {
      if (!btn || btn.disabled) return '';
      var label = String(btn.getAttribute('aria-label') || btn.getAttribute('title') || '').trim();
      if (!label) return '';
      if (String(btn.textContent || '').trim() !== '') return '';
      return label;
    }

    function showTip(btn, label) {
      var tip = ensureTip();
      tip.textContent = label;
      tip.classList.add('is-on');
      tip.style.left = '0px';
      tip.style.top = '0px';
      var r = btn.getBoundingClientRect();
      var tw = tip.offsetWidth || 0;
      var th = tip.offsetHeight || 0;
      var vw = window.innerWidth || document.documentElement.clientWidth || 360;
      var vh = window.innerHeight || document.documentElement.clientHeight || 640;
      var left = r.left + r.width / 2 - tw / 2;
      left = Math.max(8, Math.min(Math.max(8, vw - tw - 8), left));
      var top = r.top - th - 10;
      if (top < 8) top = Math.min(Math.max(8, vh - th - 8), r.bottom + 10);
      tip.style.left = Math.round(left) + 'px';
      tip.style.top = Math.round(top) + 'px';
      activeEl = btn;
      clearTimeout(hideTimer);
      hideTimer = setTimeout(hideTip, 2400);
    }

    document.addEventListener('pointerdown', function (e) {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      hideTip();
      var target = e.target && e.target.closest ? e.target.closest('button, a') : null;
      if (!target) return;
      var label = tipLabelFor(target);
      if (!label) return;
      cancelPress();
      var pid = e.pointerId;
      press = { el: target, id: pid, x: e.clientX, y: e.clientY };
      pressTimer = setTimeout(function () {
        var cur = press;
        pressTimer = null;
        if (!cur || cur.id !== pid || !cur.el || !cur.el.isConnected) return;
        press = null;
        showTip(cur.el, label);
        // نمنع النقرة التالية من تنفيذ إجراء الزر بعد ظهور التلميح
        suppressEl = cur.el;
        suppressUntil = Date.now() + 700;
        haptic('select');
      }, LONGPRESS_MS);
    }, { passive: true });

    document.addEventListener('pointermove', function (e) {
      if (!press || e.pointerId !== press.id) return;
      if (Math.abs(e.clientX - press.x) > 12 || Math.abs(e.clientY - press.y) > 12) cancelPress();
    }, { passive: true });

    document.addEventListener('pointerup', function (e) {
      if (press && e.pointerId === press.id) cancelPress();
      if (activeEl) {
        var t = e.target && e.target.closest ? e.target.closest('button, a') : null;
        if (t === activeEl) { suppressEl = activeEl; suppressUntil = Date.now() + 600; }
      }
    }, { passive: true });

    document.addEventListener('pointercancel', function (e) {
      if (press && e.pointerId === press.id) cancelPress();
    }, { passive: true });

    window.addEventListener('scroll', function () { cancelPress(); hideTip(); }, { passive: true, capture: true });

    document.addEventListener('click', function (e) {
      if (suppressEl && Date.now() < suppressUntil) {
        var t = e.target && e.target.closest ? e.target.closest('button, a') : null;
        if (t === suppressEl) {
          e.preventDefault();
          e.stopPropagation();
          if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
          suppressEl = null;
          suppressUntil = 0;
          return;
        }
      }
      suppressEl = null;
    }, true);

    document.addEventListener('contextmenu', function (e) {
      if (press || (activeEl && tipEl && tipEl.classList.contains('is-on'))) {
        e.preventDefault();
        e.stopPropagation();
      }
    }, true);
  }

  // ---------- الإحصاءات: زيارات و«متصل الآن» مباشرة + قوائم الأكثر استماعًا من stats.json ----------

  var STATS_HIT_DELAY = 220;
  var STATS_HIT_QUEUE = [];
  var STATS_HIT_BUSY = false;
  var STATS_ONLINE_LAST = '';
  var STATS_HIT_RETRY_MS = 1200;
  var STATS_HIT_RETRIES = 2;

  function statsKeys() {
    return window.IslamStatsKeys || null;
  }

  function statsHitUrl(key) {
    return STATS_BASE + '/hit/' + encodeURIComponent(STATS_NS) + '/' + encodeURIComponent(key);
  }

  // إرسال نبضة واحدة فورًا مع keepalive حتى تكتمل لو أغلق المستخدم التطبيق سريعًا،
  // وإعادة محاولة محدودة عند فشل الشبكة أو 429/5xx بدل إسقاط النبضة بصمت
  function statsSendHit(key, retries) {
    retries = (retries == null) ? STATS_HIT_RETRIES : retries;
    var attempt = 0;
    function send() {
      var p;
      try {
        p = fetch(statsHitUrl(key), { cache: 'no-store', keepalive: true });
      } catch (e) {
        p = Promise.reject(e);
      }
      return p.then(function (res) {
        if (res && res.ok) return true;
        if (res && (res.status === 429 || res.status >= 500) && attempt < retries) {
          attempt++;
          return new Promise(function (resolve) { setTimeout(resolve, STATS_HIT_RETRY_MS * attempt); }).then(send);
        }
        return false;
      }, function () {
        if (attempt < retries) {
          attempt++;
          return new Promise(function (resolve) { setTimeout(resolve, STATS_HIT_RETRY_MS * attempt); }).then(send);
        }
        return false;
      });
    }
    return send();
  }

  // طابور إرسال متسلسل (طلب واحد كل ~220ms) لنبضات الاتصال والاستماع حتى لا نتجاوز حدّ Abacus (30 طلبًا/10ث لكل IP)
  function statsFlushHits() {
    if (STATS_HIT_BUSY || !STATS_HIT_QUEUE.length) return;
    STATS_HIT_BUSY = true;
    var key = STATS_HIT_QUEUE.shift();
    var done = function () {
      STATS_HIT_BUSY = false;
      if (STATS_HIT_QUEUE.length) setTimeout(statsFlushHits, STATS_HIT_DELAY);
    };
    try {
      fetch(statsHitUrl(key), { cache: 'no-store', keepalive: true }).then(function (res) {
        try { return res.text(); } catch (e) { return ''; }
      }).then(done, done);
    } catch (e) { done(); }
  }

  function statsHit(key) {
    if (!key) return;
    key = String(key);
    if (STATS_HIT_QUEUE.indexOf(key) >= 0) return;
    STATS_HIT_QUEUE.push(key);
    // سقف بسيط للطابور حتى لا يتراكم إن كانت الشبكة بطيئة
    if (STATS_HIT_QUEUE.length > 24) STATS_HIT_QUEUE.shift();
    statsFlushHits();
  }

  function statsGet(key) {
    var url = STATS_BASE + '/get/' + encodeURIComponent(STATS_NS) + '/' + encodeURIComponent(key);
    return fetch(url, { cache: 'no-store' }).then(function (res) {
      if (res.status === 404) return 0;
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json().then(function (j) {
        var v = Number(j && j.value);
        return isFinite(v) ? v : 0;
      });
    });
  }

  // زيارة واحدة كل 30 دقيقة لكل جهاز (تُحتسب لليوم/الأسبوع/الشهر/الإجمالي)
  function statsRecordVisit() {
    var keys = statsKeys();
    if (!keys) return;
    var now = Date.now();
    var last = 0;
    try { last = Number(localStorage.getItem(VISIT_KEY)) || 0; } catch (e) {}
    if (last && now - last >= 0 && now - last < VISIT_DEDUPE_MS) return;
    try { localStorage.setItem(VISIT_KEY, String(now)); } catch (e) {}
    var p = keys.periodKeys(now);
    // نرسل نبضات الزيارة الأربع فورًا وبالتوازي (بدل طابور متسلسل كان يُسقط visits_total آخرًا عند الإغلاق السريع)
    var visitKeys = [p.day, p.week, p.month, 'visits_total'];
    for (var i = 0; i < visitKeys.length; i++) statsSendHit(visitKeys[i]);
  }

  // الإجمالي لا يمكن أن يقلّ عن أي فترة أحدث منه؛ نرفع الإجمالي المعروض إلى أكبر قيمة بين اليوم/الأسبوع/الشهر
  // حتى لا تظهر «زيارات الشهر» أكبر من «إجمالي الزيارات» بسبب تأخّر/ضياع نبضة سابقة
  function normalizeVisitTotals(t) {
    if (!t) return t;
    var floor = 0;
    if (t.today != null) floor = Math.max(floor, Number(t.today) || 0);
    if (t.week != null) floor = Math.max(floor, Number(t.week) || 0);
    if (t.month != null) floor = Math.max(floor, Number(t.month) || 0);
    if (t.total != null) t.total = Math.max(Number(t.total) || 0, floor);
    return t;
  }

  // نبضة «متصل الآن»: عدّاد لكل نافذة 5 دقائق، ويُجمع آخر 3 نوافذ (15 دقيقة) عند العرض
  function statsHeartbeat() {
    var keys = statsKeys();
    if (!keys) return;
    var key = keys.onlineKey(Date.now());
    if (STATS_ONLINE_LAST === key) return;
    STATS_ONLINE_LAST = key;
    statsHit(key);
  }

  function statsBoot() {
    // نبضة الاتصال أولًا في الطابور حتى يظهر «متصل الآن» صحيحًا عند فتح الإعدادات فور الإقلاع
    statsHeartbeat();
    statsRecordVisit();
    setInterval(function () { if (!document.hidden) statsHeartbeat(); }, 4 * 60 * 1000);
  }

  // عدّ ملفًا عند بدء تشغيله: القائمة + الشخصية (لغير القرآن) + الملف — مرة واحدة لكل جلسة
  function statsHitOnce(key) {
    if (!key || state.statsCounted[key]) return;
    state.statsCounted[key] = 1;
    statsHit(key);
  }

  function statsRecordPlay(item) {
    if (!item) return;
    var keys = statsKeys();
    if (!keys) return;
    var pid = (item._playlistId != null && item._playlistId !== '') ? String(item._playlistId) : String(state.queuePlaylistId || '');
    var kind = item._playlistKind || state.queueKind || 'feed';
    var eidx = (item._epIndex != null && item._epIndex !== '') ? Number(item._epIndex) : -1;
    if (!pid && item._fav) {
      pid = String(item._fav.playlistId || '');
      kind = item._fav.playlistKind || kind;
      eidx = item._fav.itemIndex != null ? Number(item._fav.itemIndex) : -1;
    }
    if (!pid) return;
    statsHitOnce(keys.playlistKey(pid));
    if (kind !== 'quran') {
      var folder = pid.split('/')[0];
      if (folder && findPersonality(folder)) statsHitOnce(keys.personalityKey(folder));
    }
    if (eidx >= 0 && isFinite(eidx)) statsHitOnce(keys.fileKey(pid, eidx));
  }

  function loadStats(force) {
    if (state.statsStatus === 'loading') return;
    var now = Date.now();
    if (!force && state.statsStatus === 'ready' && now - state.statsAt < STATS_CACHE_MS) {
      renderStats();
      return;
    }
    var keys = statsKeys();
    if (!keys) {
      state.statsStatus = 'error';
      state.statsError = 'unavailable';
      state.statsAt = 0;
      renderStats();
      return;
    }
    var req = ++state.statsReq;
    state.statsStatus = 'loading';
    state.statsError = null;
    renderStats();
    var pk = keys.periodKeys(now);
    var online = keys.onlineKeys(now);
    var safeGet = function (key) { return statsGet(key).catch(function () { return null; }); };
    var liveP = Promise.all([pk.day, pk.week, pk.month, 'visits_total'].concat(online).map(safeGet)).then(function (vals) {
      return { today: vals[0], week: vals[1], month: vals[2], total: vals[3], online: vals.slice(4) };
    });
    var remoteP = fetch('stats.json', { cache: 'no-store' }).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    }).then(function (j) {
      if (!j || typeof j !== 'object' || !Array.isArray(j.personalities || j.sheikhs) || !Array.isArray(j.playlists) || !Array.isArray(j.files)) {
        throw new Error('bad stats');
      }
      // توافق مؤقت مع stats.json قديم قبل إعادة تسمية الحقل
      if (!Array.isArray(j.personalities)) j.personalities = j.sheikhs;
      return j;
    }).catch(function () { return null; });
    Promise.all([liveP, remoteP]).then(function (out) {
      if (req !== state.statsReq) return;
      var live = out[0], remote = out[1];
      normalizeVisitTotals(live);
      if (remote && remote.totals) normalizeVisitTotals(remote.totals);
      var onParts = live.online.filter(function (v) { return v != null; });
      live.now = onParts.length ? onParts.reduce(function (a, b) { return a + b; }, 0) : null;
      var hasLive = live.today != null || live.week != null || live.month != null || live.total != null || live.now != null;
      state.statsLive = hasLive ? live : null;
      state.statsRemote = remote;
      state.statsAt = Date.now();
      if (!hasLive && !remote) {
        state.statsStatus = 'error';
        state.statsError = 'network';
      } else {
        state.statsStatus = 'ready';
        state.statsError = null;
      }
      renderStats();
    });
  }

  function pad2(v) { return (v < 10 ? '0' : '') + v; }

  // وقت تجميع الإحصاءات بتوقيت مكة (UTC+3) بصيغة لاتينية واضحة
  function fmtStatsTime(iso) {
    var d = new Date(iso);
    if (!iso || isNaN(d.getTime())) return '';
    var t = new Date(d.getTime() + 3 * 60 * 60 * 1000);
    return t.getUTCFullYear() + '/' + pad2(t.getUTCMonth() + 1) + '/' + pad2(t.getUTCDate()) + ' ' + pad2(t.getUTCHours()) + ':' + pad2(t.getUTCMinutes());
  }

  function statsCardHtml(label, value, small, cls) {
    return '<div class="stats-card' + (cls ? ' ' + cls : '') + '" role="listitem">' +
      '<span class="stats-card-label">' + esc(label) + '</span>' +
      '<b class="num">' + (value == null ? '—' : fmtInt(value)) + '</b>' +
      (small ? '<small>' + esc(small) + '</small>' : '') +
    '</div>';
  }

  function statsRankHtml(title, iconName, rows, emptyText) {
    var head = '<h4 class="stats-block-title">' + icon(iconName) + esc(title) + '</h4>';
    if (!rows || !rows.length) {
      return '<div class="stats-block">' + head + '<p class="stats-empty">' + esc(emptyText) + '</p></div>';
    }
    var items = rows.slice(0, 10).map(function (r, i) {
      return '<li>' +
        '<span class="stats-rank num" aria-hidden="true">' + fmtInt(i + 1) + '</span>' +
        '<span class="stats-item-text">' +
          '<span class="stats-item-title">' + esc(r.title) + '</span>' +
          (r.sub ? '<span class="stats-item-sub">' + esc(r.sub) + '</span>' : '') +
        '</span>' +
        '<b class="stats-count num">' + fmtInt(r.count) + '</b>' +
      '</li>';
    }).join('');
    return '<div class="stats-block">' + head + '<ol class="stats-list">' + items + '</ol></div>';
  }

  function renderStats() {
    var box = $('#statsBody');
    var refreshBtn = $('#statsRefresh');
    if (!box) return;
    if (refreshBtn) {
      refreshBtn.classList.toggle('is-busy', state.statsStatus === 'loading');
      refreshBtn.disabled = state.statsStatus === 'loading';
    }
    if (state.statsStatus === 'loading' || state.statsStatus === 'idle') {
      box.innerHTML = '<div class="stats-loading" role="status"><span class="spinner" aria-hidden="true"></span><span>جارٍ تحميل الإحصاءات…</span></div>';
      return;
    }
    if (state.statsStatus === 'error') {
      box.innerHTML = '<div class="stats-error-box" role="alert">' +
        '<p>تعذّر تحميل الإحصاءات الآن. قد يكون الاتصال ضعيفًا أو خدمة العدّادات غير متاحة مؤقتًا.</p>' +
        '<button class="btn btn-ghost btn-small" type="button" data-stats-retry>' + icon('refresh') + '<span>إعادة المحاولة</span></button>' +
      '</div>';
      return;
    }
    var live = state.statsLive;
    var remote = state.statsRemote;
    var html = '';
    // بطاقات الزيارات (مباشرة من العدّادات، وإن تعذّر فمن آخر تجميع)
    var cards = '';
    if (live) {
      cards += statsCardHtml('متصل الآن', live.now, 'آخر 15 دقيقة', 'is-live');
      cards += statsCardHtml('زوار اليوم', live.today);
      cards += statsCardHtml('زوار الأسبوع', live.week);
      cards += statsCardHtml('زوار الشهر', live.month);
      cards += statsCardHtml('إجمالي الزيارات', live.total);
    } else if (remote && remote.totals) {
      cards += statsCardHtml('زوار اليوم', remote.totals.today);
      cards += statsCardHtml('زوار الأسبوع', remote.totals.week);
      cards += statsCardHtml('زوار الشهر', remote.totals.month);
      cards += statsCardHtml('إجمالي الزيارات', remote.totals.total);
    }
    if (cards) {
      html += '<div class="stats-cards" role="list" aria-label="الزيارات">' + cards + '</div>';
      if (!live) html += '<p class="stats-note">الأرقام المجمّعة من آخر تحديث دوري؛ تعذّر الاتصال المباشر بالعدّادات الآن.</p>';
    }
    // قوائم الأكثر استماعًا (من stats.json المجمّع)
    if (remote) {
      html += '<div class="stats-rankings">' +
        statsRankHtml('الأكثر استماعًا من الشخصيات', 'book', (remote.personalities || []).map(function (r) {
          return { title: r.name || r.shortName || r.folder || '', sub: '', count: Number(r.count) || 0 };
        }).filter(function (r) { return r.title; }), 'لا توجد استماعات مسجّلة للشخصيات بعد.') +
        statsRankHtml('الأكثر استماعًا من قوائم التشغيل', 'play', (remote.playlists || []).map(function (r) {
          return { title: r.title || '', sub: r.subtitle || '', count: Number(r.count) || 0 };
        }).filter(function (r) { return r.title; }), 'لا توجد استماعات مسجّلة لقوائم التشغيل بعد.') +
        statsRankHtml('الأكثر استماعًا من الملفات', 'list', (remote.files || []).map(function (r) {
          return { title: r.title || '', sub: r.playlistTitle || '', count: Number(r.count) || 0 };
        }).filter(function (r) { return r.title; }), 'لا توجد استماعات مسجّلة للملفات بعد.') +
      '</div>';
      var when = fmtStatsTime(remote.generatedAt);
      if (when) {
        html += '<p class="stats-updated">آخر تجميع لقوائم الأكثر استماعًا: <span class="num">' + esc(when) + '</span> <span class="stats-tz">(بتوقيت مكة)</span></p>';
      }
    } else {
      html += '<p class="stats-note">تعذّر تحميل قوائم الأكثر استماعًا الآن؛ الأرقام أعلاه مباشرة من العدّادات.</p>';
    }
    box.innerHTML = html;
  }

  // ---------- الإقلاع ----------

  function bindHash() {
    window.addEventListener('hashchange', function () {
      // كل دخول داخلي جديد (state فارغ) يأخذ عمقًا أكبر؛ والرجوع/التقدّم يستعيد العمق المخزَّن
      var st = null;
      try { st = history.state; } catch (e) {}
      if (st && typeof st.ipDepth === 'number') {
        state.navDepth = st.ipDepth;
      } else {
        state.navDepth++;
        try { history.replaceState({ ipDepth: state.navDepth }, '', location.href); } catch (e) {}
      }
      route();
    });
  }

  // ---------- قوقعة التطبيق دون اتصال (Service Worker + الكتالوج المحفوظ) ----------

  function registerShellWorker() {
    if (!('serviceWorker' in navigator)) return;
    if (location.protocol !== 'https:' && location.protocol !== 'http:') return;
    try {
      navigator.serviceWorker.register('sw.js', { scope: './' }).catch(function () {});
    } catch (e) {}
  }

  function networkBannerEls() {
    return { box: $('#offlineBanner'), text: $('#offlineBannerText'), retry: $('#offlineRetry') };
  }

  // mode: 'stale' (تعذّر تحديث المكتبة) | 'offline' (انقطع الاتصال بعد الإقلاع) | 'retrying' | '' (إخفاء)
  function setNetworkBanner(mode) {
    var els = networkBannerEls();
    if (!els.box) return;
    if (!mode) { els.box.hidden = true; return; }
    var msg = 'تعذّر تحديث المكتبة — تُعرض آخر نسخة محفوظة على جهازك.';
    if (mode === 'offline') msg = 'انقطع الاتصال بالإنترنت — سيُعاد التحديث تلقائيًا عند عودته.';
    else if (mode === 'retrying') msg = 'جارٍ تحديث المكتبة…';
    if (els.text) els.text.textContent = msg;
    els.box.hidden = false;
  }

  function normalizeCatalog(cat) {
    if (!cat || typeof cat !== 'object') throw new Error('ملف الكتالوج غير مكتمل');
    // توافق مؤقت مع كتالوج قديم قبل إعادة تسمية البنية
    if (!Array.isArray(cat.personalities) && Array.isArray(cat.sheikhs)) {
      cat.personalities = cat.sheikhs.map(function (n) {
        if (n && n.type === 'sheikh') n.type = 'personality';
        if (n && typeof n.id === 'string' && n.id.indexOf('sheikh:') === 0) n.id = 'personality:' + n.id.slice(7);
        return n;
      });
    }
    if (!Array.isArray(cat.personalities)) throw new Error('ملف الكتالوج غير مكتمل');
    return cat;
  }

  // يعيد { cat, fromCache }؛ fromCache=true عندما يخدم Service Worker النسخة المحفوظة لتعذّر الشبكة
  function fetchCatalog() {
    return fetch('catalog.json', { cache: 'no-cache' }).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      var fromCache = false;
      try { fromCache = res.headers.get(SHELL_OFFLINE_HEADER) === '1'; } catch (e) {}
      return res.json().then(function (cat) {
        return { cat: normalizeCatalog(cat), fromCache: fromCache };
      });
    });
  }

  // عند عودة الشبكة أو ضغط «إعادة المحاولة» في شريط النسخة المحفوظة: نجلب الكتالوج من الشبكة ونخفي الشريط عند النجاح فقط
  function refreshCatalog() {
    if (state.catalogRefreshing || !state.booted) return Promise.resolve(false);
    state.catalogRefreshing = true;
    var els = networkBannerEls();
    if (els.retry) els.retry.disabled = true;
    setNetworkBanner('retrying');
    return fetchCatalog().then(function (res) {
      if (res.fromCache) {
        // ما زال الرابط غير قابل للوصول: نُبقي النسخة المحفوظة وشريط التنبيه
        state.offlineCatalog = true;
        setNetworkBanner('stale');
        return false;
      }
      state.catalog = res.cat;
      state.offlineCatalog = false;
      setNetworkBanner('');
      showToast('تم تحديث المكتبة');
      // إعادة رسم الرئيسية فقط إن لم يكن المستخدم يكتب في البحث
      var ae = document.activeElement;
      if (state.route && state.route.name === 'home' && !(ae && ae.id === 'searchInput')) route();
      return true;
    }).catch(function () {
      setNetworkBanner(state.offlineCatalog ? 'stale' : (navigator.onLine === false ? 'offline' : 'stale'));
      return false;
    }).then(function (ok) {
      state.catalogRefreshing = false;
      if (els.retry) els.retry.disabled = false;
      return ok;
    });
  }

  function bindNetworkBanner() {
    var els = networkBannerEls();
    if (els.retry) {
      els.retry.addEventListener('click', function () { refreshCatalog(); });
    }
    window.addEventListener('online', function () {
      if (state.catalogRefreshing || !state.booted) return;
      if (state.offlineCatalog || (els.box && !els.box.hidden)) refreshCatalog();
    });
    window.addEventListener('offline', function () {
      if (!state.booted || state.catalogRefreshing) return;
      setNetworkBanner(state.offlineCatalog ? 'stale' : 'offline');
    });
  }

  function boot() {
    initTheme();
    try {
      var mem = navigator.deviceMemory;
      var cores = navigator.hardwareConcurrency;
      if ((typeof mem === 'number' && mem <= 2) || (typeof cores === 'number' && cores <= 2)) {
        document.documentElement.classList.add('low-fx');
      }
    } catch (e) {}
    initTelegram();
    // يُقرأ startapp قبل تنظيف الهاش لأنه قد يأتي ضمن بيانات إقلاع تيليجرام
    var startapp = readStartapp();
    var hadRouteHash = /^#\//.test(location.hash || '');
    // تنظيف بيانات إقلاع تيليجرام من العنوان بعد أن قرأها telegram-web-app.js
    try {
      if (location.hash && location.hash.indexOf('#/') !== 0) {
        history.replaceState({ ipDepth: 0 }, '', location.pathname + location.search + '#/');
      } else {
        history.replaceState({ ipDepth: 0 }, '', location.href);
      }
    } catch (e) {}
    state.navDepth = 0;
    bindAudio();
    bindUi();
    initLongPressTips();
    setupMediaSession();
    bindHash();
    loadLocalData();
    try { audio.playbackRate = state.speed; } catch (e) {}
    updatePlayerUI();
    startClock();
    initCloud();
    statsBoot();
    bindNetworkBanner();
    registerShellWorker();

    fetchCatalog().then(function (res) {
      state.catalog = res.cat;
      state.booted = true;
      state.offlineCatalog = !!res.fromCache;
      // كتالوج من النسخة المحفوظة بسبب تعذّر الشبكة: نُظهر شريطًا واضحًا بدل الإيهام بأن البيانات لايف
      if (state.offlineCatalog) setNetworkBanner('stale');
      else setNetworkBanner('');
      // رابط startapp يُطبَّق مرة واحدة عند الإقلاع ما لم يفتح المستخدم مسارًا داخليًا صريحًا (#/...)
      if (startapp && !hadRouteHash) {
        var startHash = resolveStartapp(startapp);
        if (startHash && startHash !== '#/') {
          try { history.replaceState({ ipDepth: 0 }, '', location.pathname + location.search + startHash); } catch (e) {}
        }
      }
      route();
    }).catch(function (err) {
      view.innerHTML = '<div class="boot-error" role="alert">' +
        '<span class="state-icon" aria-hidden="true">' + icon('alert') + '</span>' +
        '<h1>تعذّر تحميل مكتبة إسلام بودكاست</h1>' +
        '<p>لم نتمكن من الوصول إلى المكتبة ولا توجد نسخة محفوظة على هذا الجهاز بعد. تأكد من اتصالك بالإنترنت ثم أعد المحاولة. (' + esc(err && err.message ? err.message : 'خطأ غير معروف') + ')</p>' +
        '<button class="btn btn-gold" type="button" id="bootRetry">' + icon('refresh') + '<span>إعادة المحاولة</span></button>' +
      '</div>';
      var b = $('#bootRetry');
      if (b) b.addEventListener('click', function () { location.reload(); });
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
