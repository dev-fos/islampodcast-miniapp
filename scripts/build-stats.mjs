#!/usr/bin/env node
// تجميع الإحصاءات المجهولة من عدّادات Abacus إلى stats.json (بدون أي حزم خارجية).
// الاستخدام: node scripts/build-stats.mjs [--out=stats.json] [--base=https://abacus.jasoncameron.dev] [--spacing=350] [--quiet]
// - يقرأ catalog.json وsearch-index.json ليعرف الشخصيات والقوائم وعناوين الملفات.
// - يقرأ «كل» القوائم والشخصيات (GET فقط؛ المفتاح غير الموجود = 0)، ثم ملفات أكثر 10 قوائم استماعًا (أول 30 ملفًا لكل منها).
// - يرسل طلبًا واحدًا كل ~350ms، ويراقب ترويسة ratelimit-remaining: عند نفاد الحد (0) ينتظر ~10.5 ثانية
//   قبل الطلب التالي (لأن Abacus يحجب العنوان ~10 ثوانٍ بعد استهلاك آخر طلب في النافذة)، ويعيد المحاولة عند 429.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import '../stats-keys.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SK = globalThis.IslamStatsKeys;

export const STATS_NS = 'islampodcast-miniapp';
export const STATS_BASE = 'https://abacus.jasoncameron.dev';
export const STATS_VERSION = 1;
export const VISITS_TOTAL_KEY = 'visits_total';
export const TOP_N = 10;
export const MAX_FILE_PLAYLISTS = 10;
export const MAX_FILES_PER_PLAYLIST = 30;
export const DEFAULT_SPACING_MS = 350;
export const DEFAULT_RETRIES = 4;
export const RATE_PAUSE_MS = 10500;
export const MAX_CONSECUTIVE_ERRORS = 25;

// بناء قوائم المرشّحين من الكتالوج + فهرس البحث (عناوين الحلقات)
export function collectCandidates(catalog, searchIndex) {
  const personalities = [];
  const playlists = [];
  const personalityByFolder = new Map();
  for (const s of catalog.personalities || []) {
    if (!s || !s.folder) continue;
    personalityByFolder.set(s.folder, s);
    personalities.push({ folder: s.folder, name: s.name || s.shortName || s.folder, shortName: s.shortName || s.name || '' });
  }
  const quranName = (catalog.quran && catalog.quran.name) || 'القرآن الكريم';
  const walk = (node) => {
    if (!node) return;
    if (node.type === 'playlist') {
      if (!node.id) return;
      const isQuran = node.kind === 'quran';
      let subtitle = '';
      if (isQuran) subtitle = quranName;
      else {
        const sh = personalityByFolder.get(String(node.id).split('/')[0]);
        subtitle = sh ? (sh.shortName || sh.name || '') : '';
      }
      playlists.push({
        id: String(node.id),
        kind: isQuran ? 'quran' : 'feed',
        title: String(node.title || ''),
        subtitle,
        itemLabel: String(node.itemLabel || (isQuran ? 'سورة' : 'الحلقة')),
        episodeCount: Math.max(0, Math.floor(Number(node.episodeCount) || 0)),
      });
      return;
    }
    for (const c of node.children || []) walk(c);
  };
  for (const s of catalog.personalities || []) walk(s);
  if (catalog.quran && Array.isArray(catalog.quran.children)) {
    for (const q of catalog.quran.children) walk(q);
  }
  const tracks = (searchIndex && searchIndex.tracks) || {};
  for (const p of playlists) {
    const t = tracks[p.id];
    p.titles = Array.isArray(t) ? t : [];
  }
  return { personalities, playlists };
}

// العميل: GET فقط مع تنظيم للطلبات وإعادة محاولة عند 429/انقطاع عابر
export function createCounterClient(opts = {}) {
  const base = String(opts.base || STATS_BASE).replace(/\/+$/, '');
  const ns = opts.ns || STATS_NS;
  const spacingMs = Math.max(0, Number(opts.spacingMs ?? DEFAULT_SPACING_MS));
  const fetchImpl = opts.fetchImpl || globalThis.fetch;
  const sleep = opts.sleep || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const log = opts.log || (() => {});
  const maxRetries = Math.max(0, Number(opts.maxRetries ?? DEFAULT_RETRIES));
  const maxConsecutiveErrors = Math.max(1, Number(opts.maxConsecutiveErrors ?? MAX_CONSECUTIVE_ERRORS));
  let lastAt = 0;
  let cooldownUntil = 0;
  let requests = 0;
  let failed = 0;
  let retries = 0;
  let consecutiveErrors = 0;

  async function pace() {
    const wait = Math.max(lastAt + spacingMs, cooldownUntil) - Date.now();
    if (wait > 0) await sleep(wait);
    lastAt = Date.now();
  }

  function header(res, name) {
    try {
      return res && res.headers && typeof res.headers.get === 'function' ? res.headers.get(name) : null;
    } catch (_) { return null; }
  }

  // بعد استهلاك آخر طلب في النافذة (remaining=0) يحجب Abacus العنوان ~10 ثوانٍ ثم يصفّر العدّاد
  function noteRemaining(res) {
    const rem = header(res, 'ratelimit-remaining');
    if (rem != null && rem !== '' && Number(rem) <= 0) cooldownUntil = Math.max(cooldownUntil, Date.now() + RATE_PAUSE_MS);
  }

  function retryAfterMs(res) {
    let waitMs = RATE_PAUSE_MS;
    const h = header(res, 'retry-after');
    if (h != null && h !== '') {
      const n = Number(h);
      if (Number.isFinite(n) && n >= 0) return Math.min(15000, Math.max(400, n > 100 ? n : n * 1000));
    }
    const reset = Number(header(res, 'ratelimit-reset'));
    if (Number.isFinite(reset) && reset > 0) {
      const until = reset * 1000 + 500 - Date.now();
      if (until >= 500) waitMs = Math.min(20000, until);
    }
    return waitMs;
  }

  async function get(key) {
    const url = `${base}/get/${encodeURIComponent(ns)}/${encodeURIComponent(key)}`;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      await pace();
      requests++;
      let res = null;
      try {
        res = await fetchImpl(url, { headers: { accept: 'application/json' }, cache: 'no-store' });
      } catch (_) {
        res = null;
      }
      if (!res) {
        // انقطاع عابر: محاولتان إضافيتان على الأقل قبل اعتباره فشلًا
        if (attempt < Math.min(2, maxRetries)) { retries++; continue; }
        consecutiveErrors++;
        failed++;
        log(`تعذّر الاتصال (${key})`);
        if (consecutiveErrors >= maxConsecutiveErrors) throw new Error('Abacus غير متاح: فشل متكرر في الاتصال');
        return 0;
      }
      if (res.status === 404) { noteRemaining(res); consecutiveErrors = 0; return 0; }
      if (res.status === 429) {
        const waitMs = retryAfterMs(res);
        retries++;
        log(`429 — انتظار ${waitMs}ms ثم إعادة المحاولة (${key})`);
        await sleep(waitMs);
        cooldownUntil = Math.max(cooldownUntil, Date.now() + Math.min(waitMs, 1500));
        continue;
      }
      if (!res.ok) {
        noteRemaining(res);
        consecutiveErrors++;
        failed++;
        log(`HTTP ${res.status} (${key})`);
        if (consecutiveErrors >= maxConsecutiveErrors) throw new Error(`Abacus غير متاح: HTTP ${res.status}`);
        return 0;
      }
      noteRemaining(res);
      consecutiveErrors = 0;
      let data = null;
      try { data = await res.json(); } catch (_) { data = null; }
      const v = Number(data && data.value);
      if (!Number.isFinite(v) || v < 0) { failed++; log(`قيمة غير صالحة (${key})`); return 0; }
      return Math.round(v);
    }
    // لا نعيد 0 صامتًا هنا حتى لا تُكتب أصفار كاذبة في stats.json: نفشل التشغيل ويبقى الملف السابق
    failed++;
    log(`تجاوز حد المحاولات (${key})`);
    throw new Error(`Abacus: تجاوز حد الطلبات (429) للمفتاح ${key} بعد ${maxRetries + 1} محاولات`);
  }

  return { get, stats: () => ({ requests, failed, retries }) };
}

function topWithCount(rows, top) {
  return rows
    .filter((r) => r.count > 0)
    .sort((a, b) => b.count - a.count || a.order - b.order)
    .slice(0, top);
}

// التجميع نفسه: client كائن فيه get(key) → Promise<number>
export async function buildStats(opts) {
  const { candidates, client } = opts || {};
  if (!candidates || !client || typeof client.get !== 'function') throw new Error('buildStats يحتاج candidates وclient');
  const top = Math.max(1, Number(opts.top ?? TOP_N));
  const maxFilePlaylists = Math.max(0, Number(opts.maxFilePlaylists ?? MAX_FILE_PLAYLISTS));
  const maxFilesPerPlaylist = Math.max(0, Number(opts.maxFilesPerPlaylist ?? MAX_FILES_PER_PLAYLIST));
  const now = Number(opts.now) || Date.now();
  const pk = SK.periodKeys(now);

  const totals = {
    today: await client.get(pk.day),
    week: await client.get(pk.week),
    month: await client.get(pk.month),
    total: await client.get(VISITS_TOTAL_KEY),
  };

  const personalityRows = [];
  for (let i = 0; i < candidates.personalities.length; i++) {
    const s = candidates.personalities[i];
    const count = await client.get(SK.personalityKey(s.folder));
    personalityRows.push({ order: i, folder: s.folder, name: s.name, shortName: s.shortName, count });
  }
  const personalities = topWithCount(personalityRows, top).map((r) => ({ folder: r.folder, name: r.name, count: r.count }));

  const playlistRows = [];
  for (let i = 0; i < candidates.playlists.length; i++) {
    const p = candidates.playlists[i];
    const count = await client.get(SK.playlistKey(p.id));
    playlistRows.push({ order: i, id: p.id, kind: p.kind, title: p.title, subtitle: p.subtitle, itemLabel: p.itemLabel, episodeCount: p.episodeCount, titles: p.titles, count });
  }
  const rankedPlaylists = playlistRows.slice().sort((a, b) => b.count - a.count || a.order - b.order);
  const playlists = rankedPlaylists
    .filter((r) => r.count > 0)
    .slice(0, top)
    .map((r) => ({ id: r.id, kind: r.kind, title: r.title, subtitle: r.subtitle, itemLabel: r.itemLabel, count: r.count }));

  // الملفات: نفحص أول maxFilesPerPlaylist ملفًا من أكثر القوائم استماعًا فقط (لتوفير الطلبات)
  const fileRows = [];
  let fileOrder = 0;
  const filePlaylists = rankedPlaylists.filter((r) => r.count > 0).slice(0, maxFilePlaylists);
  for (const p of filePlaylists) {
    const limit = Math.min(p.episodeCount, maxFilesPerPlaylist);
    for (let i = 0; i < limit; i++) {
      const count = await client.get(SK.fileKey(p.id, i));
      if (count > 0) {
        fileRows.push({
          order: fileOrder++,
          playlistId: p.id,
          index: i,
          title: p.titles[i] || `${p.title} — ${i + 1}`,
          playlistTitle: p.title,
          count,
        });
      }
    }
  }
  const files = topWithCount(fileRows, top).map((r) => ({ playlistId: r.playlistId, index: r.index, title: r.title, playlistTitle: r.playlistTitle, count: r.count }));

  // الإجمالي يجب ألا يقلّ عن أي فترة أحدث منه (ضوضاء/تأخّر في نبضة visits_total قد تجعل الشهر أكبر منه)
  const totalsOut = {
    today: Math.round(totals.today || 0),
    week: Math.round(totals.week || 0),
    month: Math.round(totals.month || 0),
    total: Math.round(totals.total || 0),
  };
  totalsOut.total = Math.max(totalsOut.total, totalsOut.today, totalsOut.week, totalsOut.month);

  return {
    version: STATS_VERSION,
    generatedAt: new Date(now).toISOString(),
    totals: totalsOut,
    personalities,
    playlists,
    files,
  };
}

function parseArgs(argv) {
  const out = { out: path.join(ROOT, 'stats.json'), base: STATS_BASE, ns: STATS_NS, spacing: DEFAULT_SPACING_MS, quiet: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--quiet') out.quiet = true;
    else if (a === '--out') out.out = path.resolve(argv[++i] || '');
    else if (a.startsWith('--out=')) out.out = path.resolve(a.slice(6));
    else if (a.startsWith('--base=')) out.base = a.slice(7);
    else if (a.startsWith('--ns=')) out.ns = a.slice(5);
    else if (a.startsWith('--spacing=')) out.spacing = Number(a.slice(10));
    else throw new Error(`وسيط غير معروف: ${a}`);
  }
  return out;
}

export async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, 'catalog.json'), 'utf8'));
  const searchIndex = JSON.parse(fs.readFileSync(path.join(ROOT, 'search-index.json'), 'utf8'));
  const candidates = collectCandidates(catalog, searchIndex);
  const log = args.quiet ? () => {} : (m) => console.log(m);
  const client = createCounterClient({ base: args.base, ns: args.ns, spacingMs: args.spacing, log });
  const startedAt = Date.now();
  const result = await buildStats({ candidates, client, now: startedAt });
  const tmp = args.out + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(result, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, args.out);
  const st = client.stats();
  console.log(`stats.json: طلبات=${st.requests} فشل=${st.failed} إعادات=${st.retries} مدة=${Math.round((Date.now() - startedAt) / 1000)}ث`);
  console.log(`الزيارات: اليوم=${result.totals.today} الأسبوع=${result.totals.week} الشهر=${result.totals.month} الإجمالي=${result.totals.total}`);
  console.log(`الأكثر استماعًا: شخصيات=${result.personalities.length} قوائم=${result.playlists.length} ملفات=${result.files.length}`);
  return result;
}

const isDirect = !!(process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url);
if (isDirect) {
  main().catch((err) => {
    console.error('فشل تجميع الإحصاءات: ' + (err && err.message ? err.message : err));
    process.exit(1);
  });
}
