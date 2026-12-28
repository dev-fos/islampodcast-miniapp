#!/usr/bin/env node
// مولّد كتالوج «إسلام بودكاست».
// يقرأ شجرة مستودع dev-fos/islampodcast (بيانات برخصة MIT) ويبني catalog.json:
//   - شخصيات ← تصنيفات (مجلدات) ← قوائم تشغيل (ملفات XML) مع الأعداد والمدد
//   - بطاقات «القرآن الكريم» من OPML الرسمي (mp3quran.net)
//
// الاستخدام:
//   node scripts/build-catalog.mjs                # تحديث من GitHub (يقارن SHA ويتجاهل غير المتغيّر)
//   node scripts/build-catalog.mjs --fresh        # إعادة بناء كاملة من GitHub
//   node scripts/build-catalog.mjs --source DIR   # بناء من نسخة محلية من المستودع (بدون شبكة للـ XML)
//   node scripts/build-catalog.mjs --concurrency 10
//   node scripts/build-catalog.mjs --help        # عرض الخيارات
//
// المتغيّر GITHUB_TOKEN (اختياري) يرفع حد GitHub API ويُستخدم تلقائيًا في GitHub Actions.

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CONFIG_PATH = path.join(ROOT, 'catalog.config.json');
const CATALOG_PATH = path.join(ROOT, 'catalog.json');
const SEARCH_INDEX_PATH = path.join(ROOT, 'search-index.json');
const REPORT_PATH = path.join(ROOT, 'sync-report.json');

const USAGE = `الاستخدام: node scripts/build-catalog.mjs [خيارات]
  --fresh              إعادة بناء كاملة (تنزيل كل ملفات XML والخلاصات من جديد)
  --source DIR         بناء من نسخة محلية من مستودع البيانات (بدون GitHub API)
  --concurrency N      عدد الطلبات المتوازية (1–16، الافتراضي 8)
  --help, -h           عرض هذه المساعدة
يتطلب Node 18 أو أحدث. المتغيّر GITHUB_TOKEN اختياري لرفع حد GitHub API.`;

const NOW = new Date().toISOString();
const collator = new Intl.Collator('ar');

// تُضبط في main() قبل الاستخدام (تُترك فارغة عند استيراد الدوال للاختبارات)
let CONFIG = null;
let UA = '';
let FRESH = false;
let SOURCE_DIR = null;
let CONCURRENCY = 8;

// ---------- خيارات سطر الأوامر والإعدادات ----------

function parseArgs(args) {
  const opts = { help: false, fresh: false, sourceDir: null, concurrency: 8 };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    const eq = a.indexOf('=');
    const name = eq >= 0 ? a.slice(0, eq) : a;
    const inline = eq >= 0 ? a.slice(eq + 1) : undefined;
    const takeValue = () => {
      if (inline !== undefined) {
        if (!inline) throw new Error(`قيمة فارغة للخيار ${name}`);
        return inline;
      }
      const v = args[++i];
      if (v === undefined || v.startsWith('--')) throw new Error(`الخيار ${name} يحتاج قيمة`);
      return v;
    };
    if (name === '--help' || name === '-h') opts.help = true;
    else if (name === '--fresh') opts.fresh = true;
    else if (name === '--source') opts.sourceDir = takeValue();
    else if (name === '--concurrency') {
      const raw = takeValue();
      const n = Number(raw);
      if (!Number.isInteger(n) || n < 1) throw new Error(`قيمة غير صالحة لـ --concurrency: ${raw} (عدد صحيح من 1 إلى 16)`);
      opts.concurrency = Math.min(16, n);
    } else if (name.startsWith('-')) throw new Error(`خيار غير معروف: ${a}`);
    else throw new Error(`وسيط غير متوقع: ${a}`);
  }
  return opts;
}

function validateConfig(cfg) {
  if (!cfg || typeof cfg !== 'object') throw new Error('catalog.config.json غير صالح');
  for (const k of ['repo', 'branch', 'sourceUrl']) {
    if (typeof cfg[k] !== 'string' || !cfg[k].trim()) throw new Error(`catalog.config.json: الحقل "${k}" مطلوب`);
  }
  if (!/^[\w.-]+\/[\w.-]+$/.test(cfg.repo)) throw new Error('catalog.config.json: "repo" يجب أن يكون بصيغة owner/name');
  if (!Array.isArray(cfg.personalities) || !cfg.personalities.length || cfg.personalities.some((s) => typeof s !== 'string' || !s.trim())) {
    throw new Error('catalog.config.json: "personalities" يجب أن يكون مصفوفة أسماء مجلدات غير فارغة');
  }
  if (cfg.personalities.includes('*') && (!Array.isArray(cfg.excludeDirs) || cfg.excludeDirs.some((s) => typeof s !== 'string'))) {
    throw new Error('catalog.config.json: عند استخدام "personalities": ["*"] يجب ضبط "excludeDirs" كمصفوفة');
  }
  if (cfg.quran && cfg.quran.enabled && (typeof cfg.quran.opmlPath !== 'string' || !cfg.quran.opmlPath.trim())) {
    throw new Error('catalog.config.json: "quran.opmlPath" مطلوب عند تفعيل القرآن');
  }
  return cfg;
}

function loadConfig() {
  let cfg;
  try {
    cfg = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  } catch (e) {
    throw new Error(`تعذّر قراءة catalog.config.json: ${e.message}`);
  }
  return validateConfig(cfg);
}

// ---------- helpers ----------

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const round = (n, d = 0) => {
  const f = 10 ** d;
  return Math.round(n * f) / f;
};

function encodeSegment(s) {
  return encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
}

function rawUrl(p) {
  return `https://raw.githubusercontent.com/${CONFIG.repo}/${CONFIG.branch}/${p.split('/').map(encodeSegment).join('/')}`;
}

function blobSha(buf) {
  return crypto.createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');
}

// مفتاح ترتيب طبيعي للعناوين: يحوّل «الموسم الأول/الثاني…الحادي عشر» والأرقام إلى قيم مرقّمة
// حتى تأتي المواسم والأجزاء بالترتيب الصحيح (الأول ثم الثاني ثم الثالث…) بدل الترتيب الأبجدي.
const AR_ORDINALS = {
  'الحادي عشر': 11, 'الثاني عشر': 12, 'الأول': 1, 'الاول': 1, 'الثاني': 2, 'الثانى': 2,
  'الثالث': 3, 'الرابع': 4, 'الخامس': 5, 'السادس': 6, 'السابع': 7, 'الثامن': 8, 'التاسع': 9, 'العاشر': 10,
};
export function naturalTitleKey(title) {
  return String(title || '')
    .replace(/الحادي عشر|الثاني عشر|الأول|الاول|الثاني|الثانى|الثالث|الرابع|الخامس|السادس|السابع|الثامن|التاسع|العاشر/g, (m) => String(AR_ORDINALS[m]).padStart(2, '0'))
    .replace(/[\u0660-\u0669]/g, (d) => String('\u0660\u0661\u0662\u0663\u0664\u0665\u0666\u0667\u0668\u0669'.indexOf(d)))
    .replace(/[\u06F0-\u06F9]/g, (d) => String('\u06F0\u06F1\u06F2\u06F3\u06F4\u06F5\u06F6\u06F7\u06F8\u06F9'.indexOf(d)))
    .replace(/\d+/g, (n) => n.padStart(4, '0'));
}

function fromCodePointSafe(cp) {
  if (!Number.isInteger(cp) || cp <= 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return '';
  return String.fromCodePoint(cp);
}

function decodeEntities(s = '') {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => fromCodePointSafe(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => fromCodePointSafe(Number(d)))
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function decodeXmlText(s = '') {
  return decodeEntities(s).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

function upgradeHttp(url) {
  if (!url) return null;
  const u = decodeEntities(url).trim();
  if (u.startsWith('http://')) return 'https://' + u.slice(7);
  return u;
}

function cleanTitle(fullTitle, fallback) {
  let t = decodeXmlText(fullTitle || '');
  // قناة المستودع تلحق اسم الشخصية بعد " | " — نعرض عنوان القائمة فقط
  t = t.split(/\s+\|\s+/)[0].trim();
  return t || fallback || '';
}

function folderDisplayName(name) {
  return name.replace(/-/g, ' ').replace(/\s+/g, ' ').trim();
}

function filenameFallback(p) {
  return path.posix.basename(p).replace(/\.xml$/i, '').replace(/-/g, ' ').replace(/\s+/g, ' ').trim();
}

// ---------- parsing ----------

function parseDurationToSeconds(v) {
  if (v == null) return 0;
  const t = String(v).trim();
  if (!t) return 0;
  if (/^\d+(\.\d+)?$/.test(t)) return Math.round(parseFloat(t));
  const parts = t.split(':').map((x) => Number(x));
  if (parts.some((n) => !Number.isFinite(n))) return 0;
  if (parts.length === 3) return Math.round(parts[0] * 3600 + parts[1] * 60 + parts[2]);
  if (parts.length === 2) return Math.round(parts[0] * 60 + parts[1]);
  return 0;
}

// هل يحتوي العنصر على رابط صوت http/https (أو نسبي يُحلّ مقابل الخلاصة)؟ نفس شرط rss.js تقريبًا
function itemHasAudio(item) {
  let raw = '';
  const encTag = item.match(/<enclosure\b[^>]*>/i);
  if (encTag) {
    const um = encTag[0].match(/\burl\s*=\s*("([^"]*)"|'([^']*)')/i);
    if (um) raw = decodeEntities(um[2] ?? um[3] ?? '').trim();
  }
  if (!raw) {
    const mediaTag = item.match(/<media:content\b[^>]*>/i);
    if (mediaTag) {
      const um = mediaTag[0].match(/\burl\s*=\s*("([^"]*)"|'([^']*)')/i);
      if (um) raw = decodeEntities(um[2] ?? um[3] ?? '').trim();
    }
  }
  if (!raw) return false;
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) return /^https?:\/\//i.test(raw);
  return true; // رابط نسبي
}

function itemTitle(item, fallbackNo) {
  const tm = item.match(/<title(?:\s[^>]*)?>([\s\S]*?)<\/title>/i);
  let t = tm ? decodeXmlText(tm[1]) : '';
  if (!t) {
    const im = item.match(/<itunes:title(?:\s[^>]*)?>([\s\S]*?)<\/itunes:title>/i);
    t = im ? decodeXmlText(im[1]) : '';
  }
  return t || ('الحلقة ' + fallbackNo);
}

function parseFeedXml(xmlRaw) {
  const xml = String(xmlRaw || '').replace(/^\uFEFF/, '');
  // حماية من صفحات HTML/JSON التي تعيدها الخوادم بحالة 200 بدل خلاصة RSS
  if (!/<(rss|channel|feed)[\s>]/i.test(xml)) throw new Error('الاستجابة ليست خلاصة RSS/Atom صالحة');
  const itemRe = /<item[\s>][\s\S]*?<\/item>/gi;
  const items = xml.match(itemRe) || [];
  if (!items.length) throw new Error('لا توجد حلقات في الخلاصة');
  const firstItemAt = xml.search(/<item[\s>]/i);
  const channel = firstItemAt >= 0 ? xml.slice(0, firstItemAt) : xml;

  const titleMatch = channel.match(/<title(?:\s[^>]*)?>([\s\S]*?)<\/title>/i);
  const fullTitle = titleMatch ? decodeXmlText(titleMatch[1]) : '';

  const imgHref = channel.match(/<itunes:image[^>]*\bhref\s*=\s*["']([^"']+)["']/i);
  const imgUrl = channel.match(/<image[\s\S]*?<url>([\s\S]*?)<\/url>/i);
  const cover = upgradeHttp((imgHref && imgHref[1]) || (imgUrl && imgUrl[1]) || '');

  let durationSec = 0;
  const titles = [];
  for (const item of items) {
    if (!itemHasAudio(item)) continue; // نفس ما يتجاهله rss.js وقت التشغيل حتى تبقى فهارس العناوين متطابقة
    const dm = item.match(/<itunes:duration>([\s\S]*?)<\/itunes:duration>/i);
    if (dm) durationSec += parseDurationToSeconds(decodeXmlText(dm[1]));
    titles.push(itemTitle(item, titles.length + 1));
  }
  if (!titles.length) throw new Error('لا توجد حلقات صوتية في الخلاصة');
  return { fullTitle, cover, episodeCount: titles.length, durationSec, titles };
}

function parseOutlineAttrs(tag) {
  const attrs = {};
  const re = /([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
  let m;
  while ((m = re.exec(tag))) attrs[m[1].toLowerCase()] = decodeEntities(m[3] ?? m[4] ?? '');
  return attrs;
}

function parseOpmlOutlines(text) {
  const tags = text.match(/<outline\b[^>]*>/gi) || [];
  const out = [];
  for (const tag of tags) {
    const a = parseOutlineAttrs(tag);
    if (!a.xmlurl) continue;
    if (a.type && a.type.toLowerCase() !== 'rss') continue;
    out.push({ title: (a.text || a.title || '').trim(), feedUrl: a.xmlurl.trim(), htmlUrl: (a.htmlurl || '').trim() });
  }
  return out;
}

function quranReaderName(raw) {
  return decodeXmlText(raw || '')
    .replace(/\s*[-–—]\s*رواية.*$/u, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// ---------- fetching ----------

async function fetchWithRetry(url, { headers = {}, tries = 3, timeoutMs = 45000 } = {}) {
  let lastErr;
  for (let attempt = 1; attempt <= tries; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': UA, ...headers },
        signal: AbortSignal.timeout(timeoutMs),
        redirect: 'follow',
      });
      if (res.status === 304) return { status: 304, res };
      if (!res.ok) {
        const rateLimited = res.status === 429 || (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0');
        const retryable = rateLimited || res.status === 408 || res.status >= 500;
        const err = new Error(`HTTP ${res.status} ${res.statusText || ''}`.trim());
        err.status = res.status;
        err.retryable = retryable;
        const retryAfter = Number(res.headers.get('retry-after'));
        if (Number.isFinite(retryAfter) && retryAfter > 0) err.retryAfterMs = Math.min(retryAfter * 1000, 30000);
        throw err;
      }
      return { status: res.status, res };
    } catch (err) {
      lastErr = err;
      if (attempt < tries && err.retryable !== false) {
        await sleep(err.retryAfterMs || 400 * 2 ** (attempt - 1) + Math.floor(Math.random() * 250));
        continue;
      }
      break;
    }
  }
  throw lastErr;
}

async function fetchText(url, opts) {
  const { res } = await fetchWithRetry(url, opts);
  return await res.text();
}

async function runPool(items, worker, limit = CONCURRENCY) {
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const i = cursor++;
      if (i >= items.length) return;
      await worker(items[i], i);
    }
  });
  await Promise.all(runners);
}

// ---------- repo snapshot (remote via GitHub API or local clone) ----------

async function loadRemoteRepo() {
  const headers = { Accept: 'application/vnd.github+json' };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const api = `https://api.github.com/repos/${CONFIG.repo}/git/trees/${encodeURIComponent(CONFIG.branch)}?recursive=1`;
  const text = await fetchText(api, { headers });
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('GitHub API أعاد ردًا غير صالح');
  }
  if (!data.tree) throw new Error(data.message || 'تعذّر قراءة شجرة المستودع من GitHub');
  if (data.truncated) throw new Error('شجرة المستودع أكبر من أن يعيدها GitHub API كاملة (truncated)');
  const entries = data.tree
    .filter((e) => e.type === 'blob')
    .map((e) => ({ path: e.path, sha: e.sha, size: e.size }));
  return {
    mode: 'remote',
    sha: data.sha,
    entries,
    async readText(entry) {
      return await fetchText(rawUrl(entry.path), { tries: 4 });
    },
  };
}

async function loadLocalRepo(root) {
  const entries = [];
  async function walk(dir, rel) {
    const list = await fsp.readdir(dir, { withFileTypes: true });
    for (const ent of list) {
      if (ent.name === '.git') continue;
      const full = path.join(dir, ent.name);
      const relPath = rel ? `${rel}/${ent.name}` : ent.name;
      if (ent.isDirectory()) {
        await walk(full, relPath);
      } else if (ent.isFile()) {
        const low = ent.name.toLowerCase();
        const needSha = low.endsWith('.xml') || low.endsWith('.opml');
        let sha = '';
        let size = 0;
        if (needSha) {
          const buf = await fsp.readFile(full);
          sha = blobSha(buf);
          size = buf.length;
        }
        entries.push({ path: relPath, sha, size, localPath: full });
      }
    }
  }
  await walk(root, '');
  const rootSha = 'local:' + entries.filter((e) => e.sha).sort((a, b) => a.path.localeCompare(b.path)).reduce((h, e) => crypto.createHash('sha1').update(h + e.path + e.sha).digest('hex'), '').slice(0, 16);
  return {
    mode: 'local',
    sha: rootSha,
    entries,
    async readText(entry) {
      return await fsp.readFile(entry.localPath, 'utf8');
    },
  };
}

// ---------- old catalog cache helpers ----------

function collectOldCatalog(old) {
  const feeds = new Map();
  const quranFeeds = new Map();
  if (!old || old.version !== 1) return { feeds, quranFeeds };
  function walk(node) {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'playlist') {
      if (node.kind === 'feed' && node.id) {
        // نُعيد بناء الشكل الداخلي نفسه الذي ينتجه parseFeedXml حتى لا تفقد
        // إعادة الاستخدام العنوان الكامل أو الغلاف (وإلا عاد العنوان إلى اسم الملف)
        feeds.set(node.id, {
          sourcePath: node.id,
          sha: typeof node.sha === 'string' ? node.sha : '',
          fullTitle: typeof node.fullTitle === 'string' ? node.fullTitle : (node.title || ''),
          cover: node.cover || null,
          episodeCount: typeof node.episodeCount === 'number' ? node.episodeCount : 0,
          durationSec: typeof node.durationSec === 'number' ? node.durationSec : 0,
        });
      }
      if (node.kind === 'quran' && node.feedUrl) quranFeeds.set(node.feedUrl, node);
      return;
    }
    if (Array.isArray(node.children)) node.children.forEach(walk);
  }
  if (Array.isArray(old.personalities)) old.personalities.forEach(walk);
  if (old.quran) walk(old.quran);
  return { feeds, quranFeeds };
}

// يقارن محتوى الكتالوج مع تجاهل الطوابع الزمنية وشجرة المصدر (تتغير مع أي تعديل في المستودع
// حتى لو لم يتغير أي محتوى يخص التطبيق) حتى لا يُعاد نشر الموقع بلا داعٍ.
function comparableCore(core) {
  const c = JSON.parse(JSON.stringify(core));
  if (c.source) { delete c.source.treeSha; delete c.source.opmlSha; }
  return c;
}

function jsonReadSafe(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

// ---------- build ----------

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (e) {
    e.usage = true;
    throw e;
  }
  if (opts.help) {
    console.log(USAGE);
    return;
  }
  FRESH = opts.fresh;
  SOURCE_DIR = opts.sourceDir;
  CONCURRENCY = opts.concurrency;
  CONFIG = loadConfig();
  UA = `IslamPodcastCatalog/1.0 (+${CONFIG.sourceUrl})`;

  const startedAt = Date.now();
  const oldCatalog = FRESH ? null : jsonReadSafe(CATALOG_PATH);
  const old = collectOldCatalog(oldCatalog);
  const oldSearchIndex = FRESH ? null : jsonReadSafe(SEARCH_INDEX_PATH);
  const oldTracks = (oldSearchIndex && oldSearchIndex.version === 1 && oldSearchIndex.tracks && typeof oldSearchIndex.tracks === 'object' && !Array.isArray(oldSearchIndex.tracks))
    ? oldSearchIndex.tracks
    : {};

  console.log(`[catalog] source=${SOURCE_DIR ? `local:${SOURCE_DIR}` : `github:${CONFIG.repo}@${CONFIG.branch}`} fresh=${FRESH} concurrency=${CONCURRENCY}`);
  const repo = SOURCE_DIR ? await loadLocalRepo(path.resolve(SOURCE_DIR)) : await loadRemoteRepo();
  console.log(`[catalog] tree ${repo.sha.slice(0, 12)} • ${repo.entries.length} ملف`);

  // ---- personality folders ----
  const personalityFolders = (() => {
    if (!CONFIG.personalities.includes('*')) return CONFIG.personalities.slice();
    const xmlFiles = repo.entries.filter((e) => e.path.toLowerCase().endsWith('.xml'));
    const set = new Set(xmlFiles.map((e) => e.path.split('/')[0]));
    const exclude = new Set(CONFIG.excludeDirs || []);
    for (const ex of exclude) set.delete(ex);
    return [...set].sort(collator.compare);
  })();

  const personalityEntries = new Map(); // folder -> xml entries
  const xmlEntries = [];
  for (const folder of personalityFolders) {
    const list = repo.entries
      .filter((e) => e.path.startsWith(folder + '/') && e.path.toLowerCase().endsWith('.xml'))
      .sort((a, b) => a.path.localeCompare(b.path));
    personalityEntries.set(folder, list);
    xmlEntries.push(...list);
  }
  console.log(`[catalog] personalities=${personalityFolders.length} xml=${xmlEntries.length}`);

  // ---- feeds: reuse unchanged by git blob SHA ----
  // نعيد استخدام عناوين الحلقات من search-index.json فقط إذا كان الملف لم يتغيّر (نفس sha) وعدد العناوين مطابق
  const prevTitlesFor = (id, count) => {
    const t = oldTracks[id];
    return Array.isArray(t) && t.length === count ? t : null;
  };
  const feedResults = new Map(); // path -> { data, reused }
  const toFetch = [];
  for (const entry of xmlEntries) {
    const prev = old.feeds.get(entry.path);
    const prevTitles = prev && typeof prev.episodeCount === 'number' ? prevTitlesFor(entry.path, prev.episodeCount) : null;
    if (!FRESH && prev && prev.sha && prev.sha === entry.sha && typeof prev.episodeCount === 'number' && prevTitles) {
      feedResults.set(entry.path, { data: { ...prev, titles: prevTitles }, reused: true });
    } else {
      toFetch.push(entry);
    }
  }

  const failed = [];
  let fetchedCount = 0;
  await runPool(toFetch, async (entry) => {
    try {
      const text = await repo.readText(entry);
      fetchedCount++;
      const parsed = parseFeedXml(text);
      feedResults.set(entry.path, {
        reused: false,
        data: {
          sourcePath: entry.path,
          sha: entry.sha,
          fullTitle: parsed.fullTitle,
          cover: parsed.cover,
          episodeCount: parsed.episodeCount,
          durationSec: parsed.durationSec,
          titles: parsed.titles,
        },
      });
      if (fetchedCount % 50 === 0) console.log(`[catalog] fetched ${fetchedCount}/${toFetch.length}`);
    } catch (err) {
      const prev = old.feeds.get(entry.path);
      if (prev) {
        // نحتفظ بالنسخة السابقة لكن ببصمةsha القديمة حتى تُعاد المحاولة في الفحص التالي
        console.warn(`[catalog] تحذير: فشل تحديث ${entry.path} (${err.message}) — الاحتفاظ بالنسخة السابقة`);
        feedResults.set(entry.path, { data: { ...prev, titles: prevTitlesFor(entry.path, prev.episodeCount) || [] }, reused: true, stale: true });
        failed.push({ path: entry.path, error: err.message });
      } else {
        failed.push({ path: entry.path, error: err.message });
        feedResults.set(entry.path, { error: err, missing: true });
      }
    }
  });

  const fatal = [...feedResults.entries()].filter(([, r]) => r.missing);
  if (fatal.length) {
    console.error(`[catalog] فشل جلب ${fatal.length} ملف XML جديد (مثال: ${fatal[0][0]}: ${fatal[0][1].error.message})`);
    process.exit(1);
  }

  // ---- build personality nodes ----
  const personalityNodes = [];
  for (const folder of personalityFolders) {
    const meta = CONFIG.personalityMeta?.[folder] || {};
    const portrait = repo.entries.find((e) => {
      const rel = e.path.slice(folder.length + 1);
      return e.path.startsWith(folder + '/') && !rel.includes('/') && /\.(jpe?g|png|webp)$/i.test(e.path);
    });
    const personality = {
      type: 'personality',
      id: `personality:${folder}`,
      folder,
      name: meta.name || folderDisplayName(folder),
      shortName: meta.shortName || meta.name || folderDisplayName(folder),
      tagline: meta.tagline || '',
      image: upgradeHttp(meta.image) || (portrait ? rawUrl(portrait.path) : null),
      imageSource: meta.imageSource || null,
      children: [],
    };

    const dirNodes = new Map(); // repo-relative dir path -> category node
    const ensureCategory = (dirPath) => {
      if (dirNodes.has(dirPath)) return dirNodes.get(dirPath);
      const rel = dirPath.slice(folder.length + 1);
      const parts = rel.split('/');
      const node = {
        type: 'category',
        id: `folder:${dirPath}`,
        name: CONFIG.categoryNames?.[rel] || CONFIG.categoryNames?.[dirPath] || folderDisplayName(parts[parts.length - 1]),
        children: [],
      };
      dirNodes.set(dirPath, node);
      if (dirPath === folder) return node; // virtual root
      const parentPath = parts.length > 1 ? folder + '/' + parts.slice(0, -1).join('/') : folder;
      const parent = ensureCategory(parentPath);
      parent.children.push(node);
      return node;
    };
    ensureCategory(folder);

    for (const entry of personalityEntries.get(folder)) {
      const r = feedResults.get(entry.path).data;
      const dirPath = path.posix.dirname(entry.path);
      const parent = ensureCategory(dirPath);
      const fullTitle = r.fullTitle || '';
      const cover = upgradeHttp(r.cover);
      parent.children.push({
        type: 'playlist',
        kind: 'feed',
        id: entry.path,
        title: cleanTitle(fullTitle, filenameFallback(entry.path)),
        cover: cover && cover !== personality.image ? cover : null,
        sha: r.sha || entry.sha,
        episodeCount: r.episodeCount,
        durationSec: r.durationSec,
      });
    }

    const virtualRoot = dirNodes.get(folder);
    personality.children = virtualRoot.children;

    function finalize(node) {
      const cats = node.children.filter((c) => c.type === 'category').sort((a, b) => collator.compare(a.name, b.name));
      const plays = node.children.filter((c) => c.type === 'playlist').sort((a, b) => collator.compare(naturalTitleKey(a.title), naturalTitleKey(b.title)) || collator.compare(a.title, b.title));
      cats.forEach(finalize);
      node.children = [...cats, ...plays];
      const counts = { playlists: 0, episodes: 0, durationSec: 0 };
      for (const c of node.children) {
        if (c.type === 'category') {
          counts.playlists += c.counts.playlists;
          counts.episodes += c.counts.episodes;
          counts.durationSec += c.counts.durationSec;
        } else {
          counts.playlists += 1;
          counts.episodes += c.episodeCount || 0;
          counts.durationSec += c.durationSec || 0;
        }
      }
      counts.durationSec = round(counts.durationSec, 0);
      node.counts = counts;
    }
    finalize(personality);
    personalityNodes.push(personality);
  }

  // ---- Quran (OPML -> mp3quran RSS feeds) ----
  let quranNode = null;
  const readerTitles = new Map(); // quran:<slug> -> عناوين السور/التلاوات بالترتيب الأصلي
  const quranReport = { readers: [], updated: 0, unchanged: 0, failed: [] };
  if (CONFIG.quran?.enabled) {
    const qcfg = CONFIG.quran;
    const opmlEntry = repo.entries.find((e) => e.path === qcfg.opmlPath);
    if (!opmlEntry) throw new Error(`ملف OPML غير موجود في المستودع: ${qcfg.opmlPath}`);
    const opmlText = await repo.readText(opmlEntry);
    const outlines = parseOpmlOutlines(opmlText);
    if (!outlines.length) throw new Error('لم يُقرأ أي قارئ من ملف OPML');

    const readers = [];
    await runPool(outlines, async (outline) => {
      const prev = old.quranFeeds.get(outline.feedUrl);
      const title = quranReaderName(outline.title);
      const slug = (outline.feedUrl.match(/\/([^/]+?)(?:\.rss)?(?:[?#]|$)/i)?.[1] || title).replace(/[^\w.-]+/g, '-');
      const qid = `quran:${slug}`;
      const prevTitles = prev ? prevTitlesFor(qid, prev.episodeCount) : null;
      const headers = { Accept: 'application/rss+xml, application/xml;q=0.9, */*;q=0.5' };
      // لا نرسل If-None-Match إن كنا لا نملك عناوين سابقة لهذا القارئ حتى نجلبها كاملة
      if (!FRESH && prev?.etag && prevTitles) headers['If-None-Match'] = prev.etag;
      try {
        const { status, res } = await fetchWithRetry(outline.feedUrl, { headers, tries: 3, timeoutMs: 30000 });
        if (status === 304 && prev && prevTitles) {
          readers.push({ ...prev, title, etag: prev.etag });
          readerTitles.set(qid, prevTitles);
          quranReport.unchanged++;
          return;
        }
        const text = await res.text();
        const parsed = parseFeedXml(text);
        if (!parsed.episodeCount) throw new Error('الخلاصة فارغة');
        const changed = !prev || prev.episodeCount !== parsed.episodeCount || (!FRESH && prev.etag !== (res.headers.get('etag') || prev.etag));
        if (!prev || changed) quranReport.updated++;
        else quranReport.unchanged++;
        readerTitles.set(qid, parsed.titles);
        readers.push({
          type: 'playlist',
          kind: 'quran',
          id: qid,
          title,
          feedUrl: outline.feedUrl,
          episodeCount: parsed.episodeCount,
          itemLabel: qcfg.itemLabel || 'سورة',
          etag: res.headers.get('etag') || null,
        });
      } catch (err) {
        if (prev) {
          console.warn(`[catalog] تحذير: فشل تحديث خلاصة القرآن ${outline.feedUrl} (${err.message}) — الاحتفاظ بالنسخة السابقة`);
          readers.push({ ...prev, title });
          readerTitles.set(qid, prevTitles || []);
          failed.push({ path: outline.feedUrl, error: err.message });
          quranReport.failed.push({ url: outline.feedUrl, error: err.message });
        } else {
          failed.push({ path: outline.feedUrl, error: err.message });
          quranReport.failed.push({ url: outline.feedUrl, error: err.message });
          readers.push({ error: err, feedUrl: outline.feedUrl });
        }
      }
    });
    if (readers.some((r) => r.error)) {
      console.error('[catalog] فشل جلب خلاصات القرآن الجديدة');
      process.exit(1);
    }
    readers.sort((a, b) => collator.compare(a.title, b.title));
    quranReport.readers = readers.map((r) => r.title);
    quranNode = {
      type: 'quran',
      id: 'quran:root',
      name: qcfg.title || 'القرآن الكريم',
      subtitle: qcfg.subtitle || '',
      children: readers,
      counts: {
        playlists: readers.length,
        episodes: readers.reduce((s, r) => s + (r.episodeCount || 0), 0),
        durationSec: 0,
      },
    };
  }

  // ---- stats & core ----
  const stats = {
    personalities: personalityNodes.length,
    personalityPlaylists: personalityNodes.reduce((s, n) => s + n.counts.playlists, 0),
    personalityEpisodes: personalityNodes.reduce((s, n) => s + n.counts.episodes, 0),
    personalityDurationSec: personalityNodes.reduce((s, n) => s + n.counts.durationSec, 0),
    quranReaders: quranNode ? quranNode.counts.playlists : 0,
    quranSurahs: quranNode ? quranNode.counts.episodes : 0,
  };

  const core = {
    version: 1,
    source: {
      repo: CONFIG.repo,
      branch: CONFIG.branch,
      url: CONFIG.sourceUrl,
      license: CONFIG.sourceLicense,
      channelUrl: CONFIG.channelUrl,
      treeSha: repo.sha,
      opmlSha: CONFIG.quran?.enabled ? repo.entries.find((e) => e.path === CONFIG.quran.opmlPath)?.sha || null : null,
    },
    stats,
    personalities: personalityNodes,
    quran: quranNode,
  };

  const oldCore = oldCatalog ? (({ generatedAt, ...rest }) => rest)(oldCatalog) : null;
  const changed = !oldCore || JSON.stringify(comparableCore(oldCore)) !== JSON.stringify(comparableCore(core));
  const nextCatalog = { version: 1, generatedAt: changed ? NOW : oldCatalog.generatedAt, ...core };
  if (changed) {
    await fsp.writeFile(CATALOG_PATH + '.tmp', JSON.stringify(nextCatalog, null, 2) + '\n', 'utf8');
    await fsp.rename(CATALOG_PATH + '.tmp', CATALOG_PATH);
  }

  // ---- فهرس البحث في عناوين الحلقات (ملف منفصل يُحمَّل عند أول بحث حتى يبقى الكتالوج خفيفًا) ----
  // tracks: معرّف القائمة -> عناوين الحلقات بالترتيب الأصلي نفسه الذي يعرضه التطبيق.
  // [] تعني أن العناوين غير متاحة مؤقتًا (فشل تحديث الخلاصة) وستُجلب في الفحص التالي.
  const tracks = {};
  const addTrack = (id, titles, episodeCount) => {
    const ok = Array.isArray(titles) && titles.length === episodeCount && titles.every((t) => typeof t === 'string' && t.length > 0);
    tracks[id] = ok ? titles : [];
  };
  const collectTracks = (node) => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'playlist' && node.id) {
      const count = node.episodeCount || 0;
      if (node.kind === 'quran') addTrack(node.id, readerTitles.get(node.id) || oldTracks[node.id], count);
      else {
        const r = feedResults.get(node.id);
        addTrack(node.id, (r && r.data && r.data.titles) || oldTracks[node.id], count);
      }
      return;
    }
    if (Array.isArray(node.children)) node.children.forEach(collectTracks);
  };
  personalityNodes.forEach(collectTracks);
  if (quranNode) collectTracks(quranNode);
  const searchIndexSame = !!(oldSearchIndex && oldSearchIndex.version === 1 && oldSearchIndex.tracks && JSON.stringify(oldSearchIndex.tracks) === JSON.stringify(tracks));
  const nextSearchIndex = { version: 1, generatedAt: searchIndexSame ? oldSearchIndex.generatedAt : NOW, tracks };
  if (!searchIndexSame) {
    await fsp.writeFile(SEARCH_INDEX_PATH + '.tmp', JSON.stringify(nextSearchIndex) + '\n', 'utf8');
    await fsp.rename(SEARCH_INDEX_PATH + '.tmp', SEARCH_INDEX_PATH);
  }
  const trackIds = Object.keys(tracks);
  const indexedTracks = trackIds.filter((id) => tracks[id].length > 0).length;
  const indexedTitles = trackIds.reduce((s, id) => s + tracks[id].length, 0);

  // ---- report ----
  const byPath = (a, b) => a.localeCompare(b);
  const currentPaths = new Set(xmlEntries.map((e) => e.path));
  const newPaths = [...feedResults.entries()].filter(([, r]) => !r.reused).map(([p]) => p).sort(byPath);
  const added = newPaths.filter((p) => !old.feeds.has(p));
  const updated = newPaths.filter((p) => old.feeds.has(p));
  const removed = [...old.feeds.keys()].filter((p) => !currentPaths.has(p)).sort(byPath);
  const report = {
    checkedAt: NOW,
    mode: repo.mode,
    sourceTreeSha: repo.sha,
    changed,
    catalogGeneratedAt: nextCatalog.generatedAt,
    xmlCount: xmlEntries.length,
    added,
    updated,
    removed,
    quran: quranReport,
    failed,
    totals: stats,
    searchIndex: {
      updated: !searchIndexSame,
      generatedAt: nextSearchIndex.generatedAt,
      tracks: indexedTracks,
      titles: indexedTitles,
    },
    durationMs: Date.now() - startedAt,
  };
  await fsp.writeFile(REPORT_PATH + '.tmp', JSON.stringify(report, null, 2) + '\n', 'utf8');
  await fsp.rename(REPORT_PATH + '.tmp', REPORT_PATH);

  console.log(
    `[catalog] ${changed ? 'تم تحديث catalog.json' : 'لا تغييرات في الكتالوج'} • ${stats.personalities} شخصية • ${stats.personalityPlaylists} قائمة • ${stats.personalityEpisodes} ملفًا • ${stats.quranReaders} قارئًا للقرآن • ${round(stats.personalityDurationSec / 3600, 1)} ساعة • أضيف ${added.length} / تغيّر ${updated.length} / حُذف ${removed.length}${failed.length ? ` / فشل ${failed.length}` : ''} • فهرس البحث: ${indexedTitles} عنوانًا في ${indexedTracks}/${trackIds.length} قائمة${searchIndexSame ? '' : ' (حُدِّث)'} • ${((Date.now() - startedAt) / 1000).toFixed(1)}ث`,
  );
}

export {
  parseArgs,
  validateConfig,
  decodeEntities,
  decodeXmlText,
  cleanTitle,
  filenameFallback,
  upgradeHttp,
  parseDurationToSeconds,
  parseFeedXml,
  parseOpmlOutlines,
  quranReaderName,
  collectOldCatalog,
  comparableCore,
  fromCodePointSafe,
};

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  main().catch((err) => {
    if (err && err.usage) {
      console.error(`[catalog] ${err.message}\n`);
      console.error(USAGE);
      process.exit(2);
    }
    console.error('[catalog] خطأ:', err?.stack || err);
    process.exit(1);
  });
}
