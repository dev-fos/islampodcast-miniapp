#!/usr/bin/env node
// فحص سلامة catalog.json وcatalog.config.json وsync-report.json (بدون أي حزم خارجية).
// الاستخدام: node scripts/check-catalog.mjs [--quiet]
// يخرج بالرمز 1 عند وجود أي خطأ، مع طباعة كل الأخطاء.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function isHttps(u) {
  return typeof u === 'string' && /^https:\/\//.test(u);
}

function isLocalAsset(u) {
  return typeof u === 'string' && /^assets\/[\w./-]+$/.test(u) && !u.includes('..');
}

export function checkCatalog(catalog, config) {
  const errors = [];
  const err = (m) => errors.push(m);
  if (!catalog || typeof catalog !== 'object') return ['catalog.json ليس كائن JSON صالح'];
  if (catalog.version !== 1) err(`version يجب أن يكون 1 (وجد ${catalog.version})`);
  if (typeof catalog.generatedAt !== 'string' || Number.isNaN(Date.parse(catalog.generatedAt))) err('generatedAt ليس تاريخًا صالحًا');

  const src = catalog.source;
  if (!src || typeof src !== 'object') err('source مفقود');
  else {
    for (const k of ['repo', 'branch', 'url', 'license']) if (typeof src[k] !== 'string' || !src[k]) err(`source.${k} مفقود`);
    if (config) {
      if (src.repo !== config.repo) err(`source.repo (${src.repo}) لا يطابق catalog.config.json (${config.repo})`);
      if (src.branch !== config.branch) err(`source.branch (${src.branch}) لا يطابق catalog.config.json (${config.branch})`);
    }
    if (src.treeSha != null && typeof src.treeSha !== 'string') err('source.treeSha ليس نصًا');
    if (src.url && !isHttps(src.url)) err('source.url يجب أن يبدأ بـ https://');
  }

  const ids = new Set();
  const addId = (id, where) => {
    if (typeof id !== 'string' || !id) { err(`${where}: id مفقود`); return; }
    if (ids.has(id)) err(`id مكرر: ${id} (${where})`);
    ids.add(id);
  };
  const checkPlaylist = (node, where) => {
    if (typeof node.title !== 'string' || !node.title.trim()) err(`${where}: عنوان فارغ`);
    if (!Number.isInteger(node.episodeCount) || node.episodeCount <= 0) err(`${where}: episodeCount يجب أن يكون عددًا صحيحًا موجبًا (وجد ${node.episodeCount})`);
    if (node.kind === 'quran' && node.durationSec === undefined) {
      // خلاصات القرآن لا تحمل مدة
    } else if (!Number.isInteger(node.durationSec) || node.durationSec < 0) err(`${where}: durationSec غير صالح (${node.durationSec})`);
    if (node.cover != null && !isHttps(node.cover)) err(`${where}: cover يجب أن يكون https (${node.cover})`);
    if (node.kind === 'feed') {
      if (typeof node.sha !== 'string' || !/^[0-9a-f]{40}$/.test(node.sha)) err(`${where}: sha ليس بصمة git صالحة (${node.sha})`);
    } else if (node.kind === 'quran') {
      if (!isHttps(node.feedUrl)) err(`${where}: feedUrl يجب أن يكون https`);
      if (typeof node.itemLabel !== 'string' || !node.itemLabel) err(`${where}: itemLabel مفقود`);
    } else err(`${where}: kind غير معروف (${node.kind})`);
  };

  const stats = catalog.stats;
  if (!stats || typeof stats !== 'object') err('stats مفقودة');
  const totals = { personalities: 0, playlists: 0, episodes: 0, durationSec: 0 };
  const seenPersonalityFolders = new Set();

  const walkCategory = (node, where, acc) => {
    if (!node || node.type !== 'category') { err(`${where}: عقدة تصنيف غير صالحة`); return; }
    addId(node.id, where);
    if (typeof node.name !== 'string' || !node.name.trim()) err(`${where}: اسم التصنيف فارغ`);
    if (!Array.isArray(node.children)) { err(`${where}: children مفقودة`); return; }
    const counts = { playlists: 0, episodes: 0, durationSec: 0 };
    node.children.forEach((c, i) => {
      const w = `${where}/${c && c.type === 'category' ? c.name || 'category' : (c && c.title) || 'playlist'}#${i}`;
      if (c.type === 'category') {
        const sub = walkCategory(c, w, acc);
        if (sub) { counts.playlists += sub.playlists; counts.episodes += sub.episodes; counts.durationSec += sub.durationSec; }
      } else if (c.type === 'playlist') {
        addId(c.id, w);
        checkPlaylist(c, w);
        counts.playlists += 1;
        counts.episodes += c.episodeCount || 0;
        counts.durationSec += c.durationSec || 0;
        acc.playlists += 1; acc.episodes += c.episodeCount || 0; acc.durationSec += c.durationSec || 0;
      } else err(`${w}: نوع عقدة غير معروف (${c && c.type})`);
    });
    if (node.counts && (node.counts.playlists !== counts.playlists || node.counts.episodes !== counts.episodes || Math.round(node.counts.durationSec) !== Math.round(counts.durationSec))) {
      err(`${where}: counts لا تطابق مجموع الأبناء`);
    }
    return counts;
  };

  if (!Array.isArray(catalog.personalities)) err('personalities يجب أن تكون مصفوفة');
  else catalog.personalities.forEach((s, si) => {
    const where = `personality[${si}]`;
    if (!s || s.type !== 'personality') { err(`${where}: نوع غير صالح`); return; }
    addId(s.id, where);
    if (typeof s.folder !== 'string' || !s.folder) err(`${where}: folder مفقود`);
    else if (seenPersonalityFolders.has(s.folder)) err(`مجلد شخصية مكرر: ${s.folder}`);
    else seenPersonalityFolders.add(s.folder);
    if (typeof s.name !== 'string' || !s.name.trim()) err(`${where}: name فارغ`);
    if (typeof s.shortName !== 'string' || !s.shortName.trim()) err(`${where}: shortName فارغ`);
    if (!(s.image === null || isHttps(s.image) || isLocalAsset(s.image))) err(`${where}: image غير صالح (${s.image})`);
    if (!Array.isArray(s.children)) { err(`${where}: children مفقودة`); return; }
    const acc = { playlists: 0, episodes: 0, durationSec: 0 };
    let playlists = 0, episodes = 0, durationSec = 0;
    const seenInPersonality = new Set();
    s.children.forEach((c, ci) => {
      if (!c || typeof c !== 'object') { err(`${where}/children[${ci}]: عقدة غير صالحة`); return; }
      if (c.type === 'category') {
        const sub = walkCategory(c, `${where}/${c.name || 'category'}#${ci}`, acc);
        if (sub) { playlists += sub.playlists; episodes += sub.episodes; durationSec += sub.durationSec; }
      } else if (c.type === 'playlist') {
        // مجلد الشخصية قد يحوي ملفات XML مباشرة بدون تصنيفات فرعية
        const w = `${where}/${c.title || 'playlist'}#${ci}`;
        addId(c.id, w);
        checkPlaylist(c, w);
        playlists += 1;
        episodes += c.episodeCount || 0;
        durationSec += c.durationSec || 0;
        acc.playlists += 1; acc.episodes += c.episodeCount || 0; acc.durationSec += c.durationSec || 0;
      } else { err(`${where}/children[${ci}]: نوع عقدة غير معروف (${c.type})`); return; }
      if (seenInPersonality.has(c.id)) err(`${where}: عقدة مكررة ${c.id}`);
      seenInPersonality.add(c.id);
    });
    const sums = { playlists, episodes, durationSec: Math.round(durationSec) };
    if (s.counts && (s.counts.playlists !== sums.playlists || s.counts.episodes !== sums.episodes || Math.round(s.counts.durationSec) !== sums.durationSec)) {
      err(`${where}: counts لا تطابق مجموع الأبناء`);
    }
    totals.personalities += 1;
    totals.playlists += acc.playlists;
    totals.episodes += acc.episodes;
    totals.durationSec += acc.durationSec;
  });

  let quranReaders = 0, quranSurahs = 0;
  if (catalog.quran != null) {
    const q = catalog.quran;
    if (q.type !== 'quran') err('quran.type يجب أن يكون quran');
    addId(q.id, 'quran');
    if (typeof q.name !== 'string' || !q.name.trim()) err('quran.name فارغ');
    if (!Array.isArray(q.children)) err('quran.children مفقودة');
    else {
      const seenSlugs = new Set();
      q.children.forEach((r, i) => {
        const where = `quran/${r.title || 'reader'}#${i}`;
        if (!r || r.type !== 'playlist' || r.kind !== 'quran') { err(`${where}: عقدة قارئ غير صالحة`); return; }
        addId(r.id, where);
        checkPlaylist(r, where);
        const slug = String(r.id).replace(/^quran:/, '');
        if (!/^[a-z0-9._-]+$/i.test(slug)) err(`${where}: slug غير لاتيني/آمن (${slug})`);
        if (seenSlugs.has(slug)) err(`slug قارئ مكرر: ${slug}`);
        seenSlugs.add(slug);
        quranReaders += 1;
        quranSurahs += r.episodeCount || 0;
      });
      if (q.counts && (q.counts.playlists !== quranReaders || q.counts.episodes !== quranSurahs)) err('quran.counts لا تطابق عدد القراء/السور');
    }
  }

  if (stats) {
    const expect = {
      personalities: totals.personalities,
      personalityPlaylists: totals.playlists,
      personalityEpisodes: totals.episodes,
      personalityDurationSec: totals.durationSec,
      quranReaders,
      quranSurahs,
    };
    for (const [k, v] of Object.entries(expect)) {
      if (stats[k] !== v) err(`stats.${k} = ${stats[k]} لكن المحسوب من الشجرة = ${v}`);
    }
    for (const k of Object.keys(stats)) if (!(k in expect)) err(`stats.${k} حقل غير معروف`);
  }
  return errors;
}

// فهرس البحث في عناوين الحلقات: يجب أن يغطي كل قوائم الكتالوج بأطوال مطابقة ([] = غير مفهرس مؤقتًا)
export function checkSearchIndex(index, catalog) {
  const errors = [];
  if (!index || typeof index !== 'object' || Array.isArray(index)) return ['search-index.json ليس كائن JSON صالح'];
  if (index.version !== 1) errors.push(`search-index.json: version يجب أن يكون 1 (وجد ${index.version})`);
  if (typeof index.generatedAt !== 'string' || Number.isNaN(Date.parse(index.generatedAt))) errors.push('search-index.json: generatedAt ليس تاريخًا صالحًا');
  const tracks = index.tracks;
  if (!tracks || typeof tracks !== 'object' || Array.isArray(tracks)) {
    errors.push('search-index.json: tracks يجب أن يكون كائنًا');
    return errors;
  }
  const playlists = new Map();
  const visit = (n) => {
    if (!n || typeof n !== 'object') return;
    if (n.type === 'playlist' && typeof n.id === 'string') playlists.set(n.id, n);
    if (Array.isArray(n.children)) n.children.forEach(visit);
  };
  if (catalog) {
    (catalog.personalities || []).forEach(visit);
    if (catalog.quran) visit(catalog.quran);
  }
  for (const id of Object.keys(tracks)) {
    if (catalog && !playlists.has(id)) errors.push(`search-index.json: قائمة غير موجودة في الكتالوج (${id})`);
  }
  for (const [id, node] of playlists) {
    const arr = tracks[id];
    const where = `search-index.json[${id}]`;
    if (!Array.isArray(arr)) { errors.push(`${where}: عناوين مفقودة`); continue; }
    if (!arr.length) continue; // غير مفهرس مؤقتًا (تعذّر تحديث المصدر) — سيُجلب في التشغيل التالي
    if (arr.length !== node.episodeCount) errors.push(`${where}: عدد العناوين (${arr.length}) لا يطابق episodeCount (${node.episodeCount})`);
    for (let i = 0; i < arr.length; i++) {
      if (typeof arr[i] !== 'string' || !arr[i].trim()) errors.push(`${where}[${i}]: عنوان فارغ`);
    }
  }
  return errors;
}

export function checkReport(report) {
  const errors = [];
  if (!report || typeof report !== 'object') return ['sync-report.json ليس كائن JSON صالح'];
  for (const k of ['checkedAt', 'mode', 'sourceTreeSha', 'changed', 'catalogGeneratedAt', 'xmlCount', 'added', 'updated', 'removed', 'quran', 'failed', 'totals', 'durationMs']) {
    if (!(k in report)) errors.push(`sync-report.json: الحقل "${k}" مفقود`);
  }
  if (typeof report.changed !== 'boolean') errors.push('sync-report.json: changed يجب أن يكون منطقيًا');
  for (const k of ['added', 'updated', 'removed', 'failed']) if (!Array.isArray(report[k])) errors.push(`sync-report.json: ${k} يجب أن يكون مصفوفة`);
  return errors;
}

function main() {
  const quiet = process.argv.includes('--quiet');
  const errors = [];
  let catalog = null, config = null;
  try {
    config = JSON.parse(fs.readFileSync(path.join(ROOT, 'catalog.config.json'), 'utf8'));
  } catch (e) { errors.push(`تعذّر قراءة catalog.config.json: ${e.message}`); }
  try {
    catalog = JSON.parse(fs.readFileSync(path.join(ROOT, 'catalog.json'), 'utf8'));
  } catch (e) { errors.push(`تعذّر قراءة catalog.json: ${e.message}`); }
  if (catalog) errors.push(...checkCatalog(catalog, config));
  let searchIndex = null;
  try {
    searchIndex = JSON.parse(fs.readFileSync(path.join(ROOT, 'search-index.json'), 'utf8'));
    errors.push(...checkSearchIndex(searchIndex, catalog));
  } catch (e) { errors.push(`تعذّر قراءة search-index.json: ${e.message}`); }
  try {
    const report = JSON.parse(fs.readFileSync(path.join(ROOT, 'sync-report.json'), 'utf8'));
    errors.push(...checkReport(report));
    if (catalog && report.totals && JSON.stringify(report.totals) !== JSON.stringify(catalog.stats)) {
      errors.push('sync-report.json: totals لا تطابق catalog.stats (التقرير قديم؟)');
    }
  } catch (e) { errors.push(`تعذّر قراءة sync-report.json: ${e.message}`); }

  const idsCount = catalog ? 'catalog.json' : '';
  if (errors.length) {
    console.error(`فشل فحص الكتالوج (${errors.length} خطأ):`);
    for (const e of errors) console.error(' - ' + e);
    process.exit(1);
  }
  if (!quiet) {
    const s = catalog.stats;
    const tracks = (searchIndex && searchIndex.tracks) || {};
    const ids = Object.keys(tracks);
    const titles = ids.reduce((n, id) => n + (Array.isArray(tracks[id]) ? tracks[id].length : 0), 0);
    const missing = ids.filter((id) => !tracks[id].length).length;
    console.log(`OK ${idsCount}: ${s.personalities} شخصية • ${s.personalityPlaylists} قائمة • ${s.personalityEpisodes} ملفًا • ${s.quranReaders} قارئًا • ${s.quranSurahs} سورة • فهرس البحث: ${titles} عنوانًا${missing ? ` (${missing} قائمة بلا عناوين)` : ''}`);
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) main();
