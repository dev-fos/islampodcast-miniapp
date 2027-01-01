// اختبارات «قوقعة التطبيق دون اتصال» (sw.js): تثبيت القشرة الكاملة، الفتح دون اتصال من آخر نسخة،
// الشبكة أولًا للكتالوج وملفات الواجهة، الكاش أولًا للصور والخطوط، وعدم التدخّل في الطلبات الخارجية أو كاش الصوت.
// يشغّل العامل داخل Node عبر vm مع مخازن Cache وfetch وهمية (سلوك المتصفح الحقيقي يُختبر أيضًا في Playwright).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const swCode = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const appJs = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');

const ORIGIN = 'https://example.test';
const SCOPE = ORIGIN + '/app/';
const INDEX_URL = SCOPE + 'index.html';
const CATALOG_URL = SCOPE + 'catalog.json';
const SEARCH_URL = SCOPE + 'search-index.json';
const CACHE_NAME = 'islampodcast-shell-v1';
const SHELL = ['index.html', 'styles.css', 'theme.js', 'rss.js', 'stats-keys.js', 'share-links.js', 'app.js'];

function makeCache() {
  const map = new Map();
  return {
    map,
    async put(key, res) { map.set(String(key), res.clone()); },
    async match(key) {
      const r = map.get(String(key));
      return r ? r.clone() : undefined;
    },
  };
}

function makeCaches(initial) {
  const stores = new Map();
  if (initial) for (const [name, cache] of Object.entries(initial)) stores.set(name, cache);
  return {
    stores,
    async open(name) {
      if (!stores.has(name)) stores.set(name, makeCache());
      return stores.get(name);
    },
    async keys() { return Array.from(stores.keys()); },
    async delete(name) { return stores.delete(name); },
  };
}

function loadWorker(opts = {}) {
  const handlers = {};
  const caches = makeCaches(opts.initial);
  const calls = [];
  const networkBodies = opts.networkBodies || {};
  const missing = new Set(opts.missing || []);
  let online = opts.online !== false;
  let skipWaitingCalls = 0;
  let claimCalls = 0;

  async function fakeFetch(input) {
    const url = typeof input === 'string' ? input : input.url;
    calls.push({ url, cache: input && input.cache, credentials: input && input.credentials });
    if (missing.has(url) || missing.has(new URL(url).pathname)) throw new TypeError('Failed to fetch');
    if (!online) throw new TypeError('Failed to fetch');
    const u = new URL(url);
    if (networkBodies[url] != null) {
      return new Response(networkBodies[url], { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
    }
    if (u.origin === ORIGIN && u.pathname.startsWith('/app/')) {
      const rel = u.pathname.slice('/app/'.length);
      if (rel === '' || rel === 'index.html') {
        return new Response('<!doctype html><html lang="ar"><body>cached-app-shell</body></html>', { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      }
      if (rel === 'catalog.json') {
        return new Response('{"version":1,"personalities":[]}', { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (rel === 'search-index.json') {
        return new Response('{"version":1,"tracks":{}}', { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (SHELL.includes(rel)) {
        return new Response('/* ' + rel + ' */', { status: 200, headers: { 'Content-Type': rel === 'styles.css' ? 'text/css' : 'text/javascript' } });
      }
      if (rel.startsWith('assets/') || rel.startsWith('fonts/')) {
        return new Response('bin:' + rel, { status: 200, headers: { 'Content-Type': 'application/octet-stream' } });
      }
      return new Response('not found', { status: 404 });
    }
    return new Response('external', { status: 200 });
  }

  const self = {
    registration: { scope: SCOPE },
    location: { origin: ORIGIN, href: SCOPE + 'sw.js' },
    addEventListener(type, fn) { handlers[type] = fn; },
    async skipWaiting() { skipWaitingCalls++; },
    clients: { async claim() { claimCalls++; } },
  };
  const context = vm.createContext({
    self, caches, fetch: fakeFetch, URL, Request, Response, Headers, Promise, setTimeout, clearTimeout,
  });
  vm.runInContext(swCode, context, { filename: 'sw.js' });

  return {
    handlers, caches, calls,
    setOnline(v) { online = v; },
    get skipWaitingCalls() { return skipWaitingCalls; },
    get claimCalls() { return claimCalls; },
  };
}

async function runInstall(w) {
  let p = null;
  w.handlers.install({ waitUntil: (x) => { p = x; } });
  assert.ok(p, 'install لم يسجّل waitUntil');
  return p;
}

async function runActivate(w) {
  let p = null;
  w.handlers.activate({ waitUntil: (x) => { p = x; } });
  assert.ok(p, 'activate لم يسجّل waitUntil');
  return p;
}

async function dispatch(w, url, { mode = 'cors', headers = {} } = {}) {
  let p = null;
  const waits = [];
  w.handlers.fetch({
    request: { url, method: 'GET', headers: new Headers(headers || {}), mode },
    respondWith: (x) => { p = x; },
    waitUntil: (x) => { waits.push(x); },
  });
  if (!p) return { intercepted: false };
  const response = await p;
  const pending = [];
  // قد يُسجَّل waitUntil أثناء انتظار respondWith
  for (const x of waits) pending.push(Promise.resolve(x).catch(() => {}));
  await Promise.all(pending);
  return { intercepted: true, response };
}

test('shell-cache: العقد الثابت — CSP وService Worker وشريط النسخة المحفوظة', () => {
  assert.ok(swCode.includes("var CACHE_PREFIX = 'islampodcast-shell-'"));
  assert.ok(swCode.includes("var OFFLINE_HEADER = 'X-Islam-Offline'"));
  assert.ok(swCode.includes('if (url.origin !== self.location.origin) return;'));
  assert.ok(swCode.includes('self.skipWaiting()'));
  assert.ok(swCode.includes('self.clients.claim()'));
  // حذف النسخ القديمة محصور في بادئة قوقعة التطبيق فقط (لا يمسّ islampodcast-audio-v1)
  assert.ok(swCode.includes("if (key.indexOf(CACHE_PREFIX) === 0 && key !== CACHE_NAME) return caches.delete(key);"));
  assert.ok(!/caches\.delete\(\s*['"]islampodcast-audio/.test(swCode));

  const csp = (html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/) || [])[1] || '';
  assert.match(csp, /worker-src 'self'/);
  for (const id of ['offlineBanner', 'offlineBannerText', 'offlineRetry']) {
    assert.match(html, new RegExp('id="' + id + '"'), 'عنصر مفقود: ' + id);
  }
  assert.match(html, /id="offlineBanner"[^>]*\bhidden\b/);
  assert.ok(css.includes('.offline-banner'));
  assert.ok(css.includes('.offline-banner-text'));

  // التطبيق: تسجيل العامل، قراءة ترويسة الكاش، تحديث عند عودة الاتصال، وعدم إخفاء التنبيه قبل نجاح الجلب
  assert.ok(appJs.includes("navigator.serviceWorker.register('sw.js', { scope: './' })"));
  assert.ok(appJs.includes("var SHELL_OFFLINE_HEADER = 'X-Islam-Offline'"));
  assert.ok(appJs.includes('res.headers.get(SHELL_OFFLINE_HEADER)'));
  assert.ok(appJs.includes("window.addEventListener('online'"));
  assert.ok(appJs.includes('state.offlineCatalog'));
  assert.ok(appJs.includes('function refreshCatalog()'));
  assert.ok(appJs.includes("showToast('تم تحديث المكتبة')"));
  // لا سكربت مضمّن لتسجيل العامل
  assert.equal(/serviceWorker\.register/.test(html), false);
});

test('shell-cache: التثبيت يحفظ كل ملفات القوقعة وكل الخطوط والصور المنشورة', async () => {
  const w = loadWorker();
  await runInstall(w);
  assert.equal(w.skipWaitingCalls, 1);
  const cache = w.caches.stores.get(CACHE_NAME);
  assert.ok(cache, 'كاش القوقعة غير موجود');
  const keys = new Set(cache.map.keys());

  for (const rel of SHELL) {
    assert.ok(keys.has(SCOPE + rel), 'ملف قوقعة غير محفوظ: ' + rel);
  }
  assert.ok(keys.has(CATALOG_URL), 'catalog.json غير محفوظ');
  // لا يُحفظ فهرس البحث مسبقًا (كبير ويُخزَّن عند أول بحث ناجح)
  assert.equal(keys.has(SEARCH_URL), false);

  const fonts = fs.readdirSync(path.join(ROOT, 'fonts')).filter((f) => f.endsWith('.woff2'));
  assert.ok(fonts.length >= 10);
  for (const f of fonts) assert.ok(keys.has(SCOPE + 'fonts/' + f), 'خط غير محفوظ: ' + f);

  const images = fs.readdirSync(path.join(ROOT, 'assets')).filter((f) => /\.(jpe?g|png|webp|svg|ico)$/i.test(f));
  assert.ok(images.length >= 20);
  for (const f of images) assert.ok(keys.has(SCOPE + 'assets/' + f), 'صورة غير محفوظة: ' + f);

  // جلب التثبيت يتجاوز كاش المتصفح وبلا كوكيز
  const pre = w.calls.filter((c) => c.url.startsWith(SCOPE));
  assert.ok(pre.length >= keys.size);
  assert.ok(pre.every((c) => c.cache === 'reload' && c.credentials === 'omit'));
  // لا جلب لأي مصدر خارجي أثناء التثبيت
  assert.ok(w.calls.every((c) => c.url.startsWith(SCOPE)));
});

test('shell-cache: فشل ملف أساسي يُفشل التثبيت ولا يفعّل نسخة ناقصة', async () => {
  const w = loadWorker({ missing: [SCOPE + 'app.js'] });
  await assert.rejects(runInstall(w), /الملفات الأساسية/);
  assert.equal(w.skipWaitingCalls, 0);
});

test('shell-cache: التفعيل يحذف نسخ القوقعة القديمة فقط ويُبقي كاش الصوت', async () => {
  const audioCache = makeCache();
  audioCache.map.set('https://server11.mp3quran.net/a_jbr/004.mp3', new Response('audio'));
  const w = loadWorker({
    initial: {
      'islampodcast-shell-v0': makeCache(),
      'islampodcast-shell-v1': makeCache(),
      'islampodcast-audio-v1': audioCache,
      'other-cache': makeCache(),
    },
  });
  await runActivate(w);
  assert.equal(w.caches.stores.has('islampodcast-shell-v0'), false);
  assert.equal(w.caches.stores.has('islampodcast-shell-v1'), true);
  assert.equal(w.caches.stores.has('islampodcast-audio-v1'), true);
  assert.equal(w.caches.stores.get('islampodcast-audio-v1').map.size, 1);
  assert.equal(w.caches.stores.has('other-cache'), true);
  assert.equal(w.claimCalls, 1);
});

test('shell-cache: بلا إنترنت يفتح التطبيق من القوقعة المحفوظة ويعرض الكتالوج المحفوظ بترويسة واضحة', async () => {
  const w = loadWorker();
  await runInstall(w);
  w.setOnline(false);

  const nav = await dispatch(w, SCOPE + '?startapp=quran', { mode: 'navigate' });
  assert.equal(nav.intercepted, true);
  assert.equal(nav.response.status, 200);
  assert.match(await nav.response.text(), /cached-app-shell/);

  const nav2 = await dispatch(w, INDEX_URL, { mode: 'navigate' });
  assert.equal(nav2.intercepted, true);
  assert.match(await nav2.response.text(), /cached-app-shell/);

  const cat = await dispatch(w, CATALOG_URL);
  assert.equal(cat.intercepted, true);
  assert.equal(cat.response.status, 200);
  assert.equal(cat.response.headers.get('x-islam-offline'), '1');
  assert.match(await cat.response.text(), /"personalities"/);

  // فهرس البحث ليس محفوظًا بعد (لم يُجلب سابقًا) ⇒ 503 بدل خطأ غير معالج
  const search = await dispatch(w, SEARCH_URL);
  assert.equal(search.intercepted, true);
  assert.equal(search.response.status, 503);
});

test('shell-cache: الكتالوج شبكة أولًا — يُحدَّث عند الاتصال ويُقدَّم من الكاش عند الانقطاع', async () => {
  const freshBody = '{"version":1,"personalities":[{"id":"fresh"}]}';
  const w = loadWorker({ networkBodies: { [CATALOG_URL]: freshBody } });
  await runInstall(w);

  const onlineRes = await dispatch(w, CATALOG_URL);
  assert.equal(onlineRes.response.status, 200);
  assert.equal(onlineRes.response.headers.get('x-islam-offline'), null);
  assert.equal(await onlineRes.response.text(), freshBody);
  await new Promise((r) => setTimeout(r, 0));

  w.setOnline(false);
  const offlineRes = await dispatch(w, CATALOG_URL);
  assert.equal(offlineRes.response.headers.get('x-islam-offline'), '1');
  assert.equal(await offlineRes.response.text(), freshBody);

  // عودة الشبكة: استجابة جديدة بلا ترويسة الكاش
  w.setOnline(true);
  const again = await dispatch(w, CATALOG_URL);
  assert.equal(again.response.headers.get('x-islam-offline'), null);
  assert.equal(await again.response.text(), freshBody);
});

test('shell-cache: لا يتدخّل في الطلبات الخارجية ولا stats.json ولا طلبات Range', async () => {
  const w = loadWorker();
  await runInstall(w);

  for (const url of [
    'https://telegram.org/js/telegram-web-app.js?65',
    'https://abacus.jasoncameron.dev/hit/ns/key',
    'https://server11.mp3quran.net/a_jbr/004.mp3',
    'https://raw.githubusercontent.com/dev-fos/islampodcast/main/x.xml',
    'https://other.example/app/index.html',
  ]) {
    const r = await dispatch(w, url);
    assert.equal(r.intercepted, false, 'يجب ألا يتدخّل: ' + url);
  }
  const stats = await dispatch(w, SCOPE + 'stats.json');
  assert.equal(stats.intercepted, false, 'stats.json يجب أن يمر للشبكة');
  const syncReport = await dispatch(w, SCOPE + 'sync-report.json');
  assert.equal(syncReport.intercepted, false);

  // طلب Range (مثل صوت محلي) يمر دون اعتراض
  const range = await dispatch(w, INDEX_URL, { headers: { range: 'bytes=0-99' } });
  assert.equal(range.intercepted, false);
});

test('shell-cache: الصور والخطوط من الكاش أولًا، والصور الجديدة تُحفظ تلقائيًا عند أول جلب', async () => {
  const w = loadWorker();
  await runInstall(w);
  w.setOnline(false);

  const logo = await dispatch(w, SCOPE + 'assets/logo-mark.jpg');
  assert.equal(logo.intercepted, true);
  assert.equal(logo.response.status, 200);
  assert.match(await logo.response.text(), /^bin:assets\/logo-mark\.jpg$/);

  // صورة لم تكن في قائمة التثبيت
  const miss = await dispatch(w, SCOPE + 'assets/new-person.jpg');
  assert.equal(miss.response.status, 503);

  w.setOnline(true);
  const fresh = await dispatch(w, SCOPE + 'assets/new-person.jpg');
  assert.equal(fresh.response.status, 200);
  assert.match(await fresh.response.text(), /^bin:assets\/new-person\.jpg$/);
  await new Promise((r) => setTimeout(r, 0));

  w.setOnline(false);
  const cached = await dispatch(w, SCOPE + 'assets/new-person.jpg');
  assert.equal(cached.response.status, 200);
  assert.match(await cached.response.text(), /^bin:assets\/new-person\.jpg$/);
});

test('shell-cache: ملفات الواجهة (app.js وشقيقاتها) شبكة أولًا ثم الكاش عند الانقطاع', async () => {
  const w = loadWorker();
  await runInstall(w);

  const onlineJs = await dispatch(w, SCOPE + 'app.js');
  assert.equal(onlineJs.response.status, 200);
  assert.equal(await onlineJs.response.text(), '/* app.js */');

  w.setOnline(false);
  const offlineJs = await dispatch(w, SCOPE + 'app.js');
  assert.equal(offlineJs.response.status, 200);
  assert.equal(await offlineJs.response.text(), '/* app.js */');

  const offlineCss = await dispatch(w, SCOPE + 'styles.css');
  assert.equal(offlineCss.response.status, 200);
  assert.equal(await offlineCss.response.text(), '/* styles.css */');
});
