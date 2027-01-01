/* ==========================================================================
   إسلام بودكاست — Service Worker لقوقعة التطبيق (App Shell) والعمل دون اتصال
   - يخزّن ملفات الواجهة الثابتة (HTML/CSS/JS/خطوط/صور) والكتالوج وآخر فهرس بحث ناجح.
   - عند تعذّر الوصول إلى GitHub Pages أو انقطاع الشبكة يفتح آخر نسخة محفوظة.
   - لا يتدخّل أبدًا في الطلبات الخارجية (تيليجرام، Abacus، الخلاصات، الصوت) ولا في stats.json،
     ولا يمسّ كاش الصوت المحفوظ للاستماع دون اتصال (islampodcast-audio-v1).
   - عند تغيير قائمة الملفات الأساسية أو حذف ملف منها ارفع CACHE_NAME (v1 → v2…).
   ========================================================================== */
'use strict';

var CACHE_PREFIX = 'islampodcast-shell-';
var CACHE_NAME = CACHE_PREFIX + 'v1';
var OFFLINE_HEADER = 'X-Islam-Offline';

var SCOPE = self.registration.scope;
var SCOPE_PATH = new URL(SCOPE).pathname;

function abs(rel) {
  return new URL(rel, SCOPE).href;
}

var INDEX_URL = abs('index.html');
var CATALOG_URL = abs('catalog.json');
var SEARCH_INDEX_URL = abs('search-index.json');

// ملفات القوقعة الأساسية: تُجلب عبر الشبكة أولًا (مع الرجوع للكاش عند الفشل/البطء)
// حتى يصل الجديد فورًا بعد كل نشر، وتبقى النسخة المحفوظة للعمل دون اتصال.
var SHELL_FILES = ['index.html', 'styles.css', 'theme.js', 'rss.js', 'stats-keys.js', 'share-links.js', 'app.js'];
var CORE_FILES = ['index.html', 'styles.css', 'app.js', 'catalog.json'];

var FONT_FILES = [
  'aref-ruqaa-400-arabic.woff2',
  'aref-ruqaa-700-arabic.woff2',
  'ibm-plex-sans-arabic-400-arabic.woff2',
  'ibm-plex-sans-arabic-400-latin.woff2',
  'ibm-plex-sans-arabic-500-arabic.woff2',
  'ibm-plex-sans-arabic-500-latin.woff2',
  'ibm-plex-sans-arabic-600-arabic.woff2',
  'ibm-plex-sans-arabic-600-latin.woff2',
  'ibm-plex-sans-arabic-700-arabic.woff2',
  'ibm-plex-sans-arabic-700-latin.woff2'
];

var IMAGE_FILES = [
  'abdulmohsen-al-qasim.jpg',
  'abdulrazzaq-al-badr.jpg',
  'ahmed-abdelmonem.jpg',
  'app-photo-640x360.jpg',
  'apple-touch-icon.png',
  'favicon-32.png',
  'hala-samir.jpg',
  'hazem-shouman.jpg',
  'ibn-baz.jpg',
  'khaled-al-sabt.jpg',
  'logo-mark.jpg',
  'logo.jpg',
  'meshari-al-kharaz.jpg',
  'mohamed-al-ghaliz.jpg',
  'mohamed-hussein-yaqoub.jpg',
  'mohamed-khairi.jpg',
  'osama-zidan.jpg',
  'othman-al-khamees.jpg',
  'ragheb-al-sargany.jpg',
  'saleh-al-osaimi.jpg',
  'sherif-taha-younes.jpg'
];

var PRECACHE = []
  .concat(SHELL_FILES.map(abs))
  .concat([CATALOG_URL])
  .concat(FONT_FILES.map(function (f) { return abs('fonts/' + f); }))
  .concat(IMAGE_FILES.map(function (f) { return abs('assets/' + f); }));

var CORE_URLS = Object.create(null);
CORE_FILES.forEach(function (f) { CORE_URLS[abs(f)] = true; });

// ---------- التثبيت: تجهيز نسخة كاملة من القوقعة قبل تفعيل العامل الجديد ----------

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      var jobs = PRECACHE.map(function (url) {
        // نتجاوز كاش المتصفح لضمان نسخة طازجة عند كل تثبيت/تحديث
        var req = new Request(url, { cache: 'reload', credentials: 'omit' });
        return fetch(req).then(function (res) {
          if (!res || !res.ok) throw new Error('HTTP ' + (res && res.status));
          return cache.put(url, res);
        }).then(function () {
          return { url: url, ok: true };
        }, function () {
          return { url: url, ok: false };
        });
      });
      return Promise.all(jobs).then(function (results) {
        // لا نفعّل نسخة ناقصة بلا ملفات أساسية؛ يبقى العامل السابق (إن وُجد) كما هو
        var coreOk = results.every(function (r) { return !CORE_URLS[r.url] || r.ok; });
        if (!coreOk) throw new Error('تعذّر تجهيز الملفات الأساسية للتطبيق دون اتصال');
        return self.skipWaiting();
      });
    })
  );
});

// ---------- التفعيل: حذف نسخ القوقعة القديمة فقط (لا نمسّ كاش الصوت) ----------

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (key) {
        if (key.indexOf(CACHE_PREFIX) === 0 && key !== CACHE_NAME) return caches.delete(key);
        return null;
      }));
    }).then(function () {
      return self.clients.claim();
    })
  );
});

// ---------- أدوات الجلب ----------

function fetchAndCache(request, cacheKey, cache) {
  return fetch(request).then(function (res) {
    if (res && res.ok) {
      var copy = res.clone();
      cache.put(cacheKey, copy).catch(function () {});
      return res;
    }
    return null;
  }).catch(function () { return null; });
}

// يضيف ترويسة تدل التطبيق على أن الاستجابة من النسخة المحفوظة (تعذّر الوصول للشبكة)
function markOfflineResponse(res) {
  try {
    var headers = new Headers(res.headers);
    headers.set(OFFLINE_HEADER, '1');
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers: headers });
  } catch (e) {
    return res;
  }
}

function serveCached(cache, cacheKey, markOffline) {
  return cache.match(cacheKey).then(function (res) {
    if (!res) return null;
    return markOffline ? markOfflineResponse(res) : res;
  });
}

function offlineResponse() {
  return new Response('', { status: 503, statusText: 'Offline' });
}

// الشبكة أولًا مع مهلة: إن نجحت الشبكة نحدّث الكاش ونعيد الرد الجديد،
// وإن فشلت أو تجاوزت المهلة نعيد النسخة المحفوظة ونُكمل تحديث الكاش في الخلفية.
function networkFirst(event, request, cacheKey, timeoutMs, markOffline) {
  return caches.open(CACHE_NAME).then(function (cache) {
    return cache.match(cacheKey).then(function (cached) {
      var networkP = fetchAndCache(request, cacheKey, cache);
      if (!cached) {
        return networkP.then(function (res) {
          return res || offlineResponse();
        });
      }
      return new Promise(function (resolve) {
        var settled = false;
        var timer = null;
        function finish(value) {
          if (settled) return;
          settled = true;
          if (timer) clearTimeout(timer);
          if (value) {
            resolve(value);
            return;
          }
          // نُبقي حدث الجلب حيًّا حتى يكتمل تحديث الكاش في الخلفية
          if (event && typeof event.waitUntil === 'function') {
            try { event.waitUntil(networkP); } catch (e) {}
          }
          serveCached(cache, cacheKey, markOffline).then(function (res) {
            resolve(res || offlineResponse());
          }, function () {
            resolve(offlineResponse());
          });
        }
        timer = setTimeout(function () { finish(null); }, timeoutMs);
        networkP.then(function (res) { finish(res); }, function () { finish(null); });
      });
    });
  });
}

// الوسائط الثابتة (الصور والخطوط): الكاش أولًا للسرعة، مع تحديث صامت في الخلفية عند توفر الشبكة
function cacheFirst(event, request, cacheKey) {
  return caches.open(CACHE_NAME).then(function (cache) {
    return cache.match(cacheKey).then(function (cached) {
      var networkP = fetchAndCache(request, cacheKey, cache);
      if (cached) {
        if (event && typeof event.waitUntil === 'function') {
          try { event.waitUntil(networkP); } catch (e) {}
        }
        return cached;
      }
      return networkP.then(function (res) {
        return res || offlineResponse();
      });
    });
  });
}

// ---------- اعتراض الطلبات: نطاق التطبيق فقط ونفس الأصل فقط ----------

self.addEventListener('fetch', function (event) {
  var request = event.request;
  if (!request || request.method !== 'GET') return;
  if (request.headers && request.headers.has('range')) return;

  var url;
  try { url = new URL(request.url); } catch (e) { return; }
  // الطلبات الخارجية (telegram.org، Abacus، الخلاصات، خوادم الصوت) تمرّ للشبكة كما هي
  if (url.origin !== self.location.origin) return;
  if (url.pathname.indexOf(SCOPE_PATH) !== 0) return;

  var rel = url.pathname.slice(SCOPE_PATH.length);
  var cacheKey = url.origin + url.pathname;

  // فتح التطبيق (أي تنقّل داخل نطاقه، مع أو بدون ?startapp=...) يعيد index.html المحفوظ عند تعذّر الشبكة
  if (request.mode === 'navigate') {
    event.respondWith(networkFirst(event, request, INDEX_URL, 4500, false));
    return;
  }

  if (rel === '' || rel === 'index.html') {
    event.respondWith(networkFirst(event, request, INDEX_URL, 4500, false));
    return;
  }
  if (rel === 'catalog.json') {
    event.respondWith(networkFirst(event, request, CATALOG_URL, 3500, true));
    return;
  }
  if (rel === 'search-index.json') {
    event.respondWith(networkFirst(event, request, SEARCH_INDEX_URL, 5000, false));
    return;
  }

  // الإحصاءات المجمّعة ديناميكية يوميًا ولا تُخزَّن هنا (التطبيق يعرض حالتها البديلة بنفسه)
  if (rel === 'stats.json' || rel === 'sync-report.json') return;

  // ملفات القوقعة الديناميكية (JS/CSS): الشبكة أولًا ثم المحفوظ
  if (SHELL_FILES.indexOf(rel) !== -1 && rel !== 'index.html') {
    event.respondWith(networkFirst(event, request, cacheKey, 3000, false));
    return;
  }

  // الصور والخطوط داخل assets/ وfonts/: المحفوظ أولًا مع تحديث في الخلفية
  if (rel.indexOf('assets/') === 0 || rel.indexOf('fonts/') === 0) {
    event.respondWith(cacheFirst(event, request, cacheKey));
    return;
  }

  // أي مسار آخر داخل النطاق يمرّ للشبكة دون يتدخّل العامل
});
