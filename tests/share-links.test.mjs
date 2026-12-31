// اختبارات مشاركة الروابط وstartapp (بلا شبكة): بناء الروابط، تحليل القيم، والتحقق مع الكتالوج الفعلي.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import '../share-links.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SL = globalThis.IslamShareLinks;
const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, 'catalog.json'), 'utf8'));

const OPML_BY_FOLDER = {
  'عثمان-الخميس': 'othmanalkhamees',
  'مشاري-الخراز': 'mesharialkharaz',
  'هالة-سمير': 'halasamir',
  'شريف-طه-يونس': 'belwahinhya',
  'أسامة-زيدان': 'drosamazidan',
  'أحمد-عبدالمنعم': 'itsthequran',
  'ابن-باز': 'binbaz',
  'حازم-شومان': 'drhazemshouman',
  'خالد-السبت': 'khaledalsabt',
  'راغب-السرجاني': 'raghebelsergany',
  'صالح-العصيمي': 'al-osyme',
  'عبدالرزاق-البدر': 'al-badr',
  'عبدالمحسن-القاسم': 'a-alqasim',
  'محمد-الغليظ': 'mohelghaleez',
  'محمد-حسين-يعقوب': 'yaqob',
  'محمد-خيري': 'ayatqurancenter',
};

function catalogCtx() {
  const byFolder = {};
  for (const [folder, key] of Object.entries(OPML_BY_FOLDER)) byFolder[key] = folder;
  const readers = (catalog.quran && catalog.quran.children) || [];
  return {
    personalityFolder: (key) => byFolder[key] || '',
    readerSlug: (key) => {
      for (const r of readers) {
        const id = String(r.id || '');
        if (id.startsWith('quran:') && id.slice(6).toLowerCase() === key) return id.slice(6);
      }
      return '';
    },
    feedPlaylistByShaPrefix: (sha) => {
      const matches = [];
      const walk = (node) => {
        for (const c of (node && node.children) || []) {
          if (c.type === 'playlist' && c.kind === 'feed' && c.sha && String(c.sha).toLowerCase().startsWith(sha)) matches.push(c.id);
          else if (c.type === 'category') walk(c);
        }
      };
      for (const p of catalog.personalities || []) walk(p);
      return matches.length === 1 ? matches[0] : '';
    },
  };
}

function firstFeedPlaylist() {
  let found = null;
  const walk = (node) => {
    for (const c of (node && node.children) || []) {
      if (found) return;
      if (c.type === 'playlist' && c.kind === 'feed' && c.sha) found = c;
      else if (c.type === 'category') walk(c);
    }
  };
  for (const p of catalog.personalities || []) walk(p);
  return found;
}

test('share-links: روابط t.me تستخدم بوت التطبيق والقيمة الصحيحة', () => {
  assert.equal(SL.BOT_USERNAME, 'islampodcast_bot');
  assert.equal(SL.tmeStartapp('quran'), 'https://t.me/islampodcast_bot?startapp=quran');
  const sha = 'ba0e1473c763753854c7e2460fff3fa72e2a2818';
  const u = new URL(SL.shareUrl('pl_' + sha, 'عنوان — إسلام بودكاست'));
  assert.equal(u.origin + u.pathname, 'https://t.me/share/url');
  assert.equal(u.searchParams.get('url'), 'https://t.me/islampodcast_bot?startapp=pl_' + sha);
  assert.equal(u.searchParams.get('text'), 'عنوان — إسلام بودكاست');
  // القيم المرمّزة تبقى ضمن الشكل الذي يقبله تيليجرام
  for (const p of ['pl_' + sha, 'quran_a_jbr_12', 'belwahinhya']) assert.ok(SL.validStartapp(p), p);
  assert.equal(SL.validStartapp('a'.repeat(65)), false);
  assert.equal(SL.validStartapp('قيمة عربية'), false);
});

test('share-links: playlistParam و episodeParam للقرآن وقوائم feed والتحقق من الحدود', () => {
  assert.equal(SL.playlistParam('quran:ajm'), 'quran_ajm');
  assert.equal(SL.playlistParam('quran:a_jbr'), 'quran_a_jbr');
  const sha = 'BA0E1473C763753854C7E2460FFF3FA72E2A2818';
  assert.equal(SL.playlistParam('folder/list.xml', sha), 'pl_' + sha.toLowerCase());
  assert.equal(SL.playlistParam('folder/list.xml', 'short'), '');
  assert.equal(SL.playlistParam('quran:', ''), '');
  assert.equal(SL.episodeParam('quran:ajm', '', 3), 'quran_ajm_3');
  assert.equal(SL.episodeParam('quran:a_jbr', '', 12), 'quran_a_jbr_12');
  assert.equal(SL.episodeParam('folder/list.xml', sha, 0), 'pl_' + sha.toLowerCase() + '_0');
  assert.equal(SL.episodeParam('folder/list.xml', sha, -1), '');
  assert.equal(SL.episodeParam('folder/list.xml', sha, 100000), '');
  assert.equal(SL.episodeParam('folder/list.xml', 'bad', 2), '');
  assert.ok(SL.episodeParam('quran:ajm', '', 99999).length <= 64);
});

test('share-links: resolveStartappParam يحلل كل القيم المدعومة ويرفض غير المعروف', () => {
  const ctx = catalogCtx();
  const sha = 'ba0e1473c763753854c7e2460fff3fa72e2a2818';
  assert.deepEqual(SL.resolveStartappParam('', ctx), { hash: '#/', episode: null });
  assert.deepEqual(SL.resolveStartappParam('home', ctx), { hash: '#/', episode: null });
  assert.deepEqual(SL.resolveStartappParam('quran', ctx), { hash: '#/quran', episode: null });
  assert.deepEqual(SL.resolveStartappParam('favorites', ctx), { hash: '#/favorites', episode: null });
  assert.deepEqual(SL.resolveStartappParam('about', ctx), { hash: '#/about', episode: null });
  assert.equal(SL.resolveStartappParam('othmanalkhamees', ctx).hash, '#/personality/' + encodeURIComponent('عثمان-الخميس'));
  assert.equal(SL.resolveStartappParam('BelWahinhya', ctx).hash, '#/personality/' + encodeURIComponent('شريف-طه-يونس'));
  assert.equal(SL.resolveStartappParam('quran_Aamer', ctx).hash, '#/quran/Aamer');
  // اسم قارئ يحوي شرطة سفلية: المطابقة الكاملة أولًا ثم تقسيم الفهرس
  assert.deepEqual(SL.resolveStartappParam('quran_a_jbr', ctx), { hash: '#/quran/a_jbr', episode: null });
  assert.deepEqual(SL.resolveStartappParam('quran_a_jbr_7', ctx), {
    hash: '#/quran/a_jbr',
    episode: { key: 'quran:a_jbr', index: 7, title: '' },
  });
  assert.deepEqual(SL.resolveStartappParam('quran_ajm_0', ctx), {
    hash: '#/quran/ajm',
    episode: { key: 'quran:ajm', index: 0, title: '' },
  });
  assert.deepEqual(SL.resolveStartappParam('pl_' + sha.slice(0, 8), ctx), {
    hash: '#/playlist/' + encodeURIComponent(firstFeedPlaylist().id),
    episode: null,
  });
  assert.deepEqual(SL.resolveStartappParam('pl_' + sha.slice(0, 8) + '_4', ctx), {
    hash: '#/playlist/' + encodeURIComponent(firstFeedPlaylist().id),
    episode: { key: firstFeedPlaylist().id, index: 4, title: '' },
  });
  // قيم غير صالحة أو غير موجودة
  for (const bad of ['unknown-opml', 'pl_zzzz', 'pl_abcdef', 'quran_', 'quran_unknown_2', 'no pe', 'x'.repeat(65), '<script>']) {
    assert.equal(SL.resolveStartappParam(bad, ctx), null, bad);
  }
});

test('share-links: جولة كاملة مع كتالوج التطبيق لكل الشخصيات والقوائم والقرّاء', () => {
  const ctx = catalogCtx();
  // الشخصيات الست عشرة
  assert.equal((catalog.personalities || []).length, 16);
  for (const s of catalog.personalities) {
    const key = OPML_BY_FOLDER[s.folder];
    assert.ok(key, 'لا يوجد مفتاح OPML لـ ' + s.folder);
    const res = SL.resolveStartappParam(key, ctx);
    assert.equal(res.hash, '#/personality/' + encodeURIComponent(s.folder));
    assert.equal(res.episode, null);
  }
  // كل القرّاء: قائمة + حلقة
  const readers = catalog.quran.children;
  assert.equal(readers.length, 14);
  for (const r of readers) {
    const slug = r.id.slice('quran:'.length);
    const p = SL.playlistParam(r.id, r.sha);
    assert.equal(p, 'quran_' + slug);
    assert.deepEqual(SL.resolveStartappParam(p, ctx), { hash: '#/quran/' + encodeURIComponent(slug), episode: null });
    const e = SL.episodeParam(r.id, r.sha, 17);
    assert.deepEqual(SL.resolveStartappParam(e, ctx), {
      hash: '#/quran/' + encodeURIComponent(slug),
      episode: { key: r.id, index: 17, title: '' },
    });
  }
  // عيّنة واسعة من قوائم feed: قائمة + حلقة
  const feeds = [];
  const walk = (node) => {
    for (const c of (node && node.children) || []) {
      if (c.type === 'playlist' && c.kind === 'feed') feeds.push(c);
      else if (c.type === 'category') walk(c);
    }
  };
  for (const s of catalog.personalities) walk(s);
  assert.ok(feeds.length >= 800);
  for (const node of feeds) {
    const p = SL.playlistParam(node.id, node.sha);
    assert.equal(p, 'pl_' + node.sha);
    assert.ok(SL.validStartapp(p));
    const ep = SL.episodeParam(node.id, node.sha, 2);
    assert.ok(SL.validStartapp(ep));
  }
  for (const node of feeds.filter((_, i) => i % 37 === 0)) {
    const res = SL.resolveStartappParam(SL.episodeParam(node.id, node.sha, 2), ctx);
    assert.deepEqual(res, {
      hash: '#/playlist/' + encodeURIComponent(node.id),
      episode: { key: node.id, index: 2, title: '' },
    });
  }
});

test('share-links: التطبيق يستخدم الوحدة في المشاركة وروابط startapp ويحمّل الملف', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const js = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');
  assert.match(html, /<script src="share-links\.js" defer><\/script>/);
  assert.match(html, /<symbol id="i-share" viewBox="0 0 24 24">/);
  assert.ok(html.indexOf('src="share-links.js"') < html.indexOf('src="app.js"'), 'يُحمَّل قبل app.js');
  for (const marker of [
    'window.IslamShareLinks',
    'SL.resolveStartappParam',
    'SL.shareUrl',
    'function openShare(',
    'data-action="share-personality"',
    'data-action="share-playlist"',
    'data-action="share-episode"',
    'data-action="share-fav"',
    'TG.openTelegramLink(url)',
    'state.pendingEpisode = res.episode',
  ]) assert.ok(js.includes(marker), 'ناقص في app.js: ' + marker);
  for (const sel of ['.hero-tools', '.ep-share', '.longpress-tip', '.longpress-tip.is-on']) {
    assert.ok(css.includes(sel), 'نمط مفقود: ' + sel);
  }
  // التلميح للأزرار الأيقونية: aria-label/title + لا نص ظاهر + منع النقر بعد الضغط المطوّل
  for (const marker of [
    'function initLongPressTips(',
    "btn.getAttribute('aria-label') || btn.getAttribute('title')",
    "String(btn.textContent || '').trim() !== ''",
    'suppressUntil',
    "document.addEventListener('contextmenu'",
    'initLongPressTips();',
  ]) assert.ok(js.includes(marker), 'ناقص للتلميح: ' + marker);
  // ملف المشاركة ضمن قائمة سماح السيرفر المحلي
  const serve = fs.readFileSync(path.join(ROOT, 'serve.mjs'), 'utf8');
  assert.ok(serve.includes("'share-links.js'"));
});
