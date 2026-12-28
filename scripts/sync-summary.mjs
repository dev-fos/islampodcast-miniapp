#!/usr/bin/env node
// يقرأ sync-report.json ويطبع ملخصًا لمخرجات GitHub Actions (STEP_SUMMARY + تحذيرات).
// لا يفشل أبدًا من تلقاء نفسه؛ فشل المزامنة يُبلَّغ عنه في خطوة لاحقة في سير العمل.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPORT_PATH = path.join(ROOT, 'sync-report.json');

function oneLine(s) {
  return String(s == null ? '' : s).replace(/[\r\n]+/g, ' ').slice(0, 300);
}

function main() {
  let report;
  try {
    report = JSON.parse(fs.readFileSync(REPORT_PATH, 'utf8'));
  } catch (e) {
    console.error(`[summary] تعذّر قراءة sync-report.json: ${e.message}`);
    return;
  }
  const failed = Array.isArray(report.failed) ? report.failed : [];
  const lines = [];
  lines.push('## ملخص مزامنة الكتالوج');
  lines.push('');
  lines.push(`- الحالة: ${report.changed ? 'تم تحديث الكتالوج' : 'لا تغييرات في المحتوى'}`);
  lines.push(`- وقت الفحص: ${oneLine(report.checkedAt)} (${oneLine(report.mode)})`);
  lines.push(`- عدد الملفات المفحوصة: ${Number(report.xmlCount) || 0}`);
  lines.push(`- أضيف: ${(report.added || []).length} • تغيّر: ${(report.updated || []).length} • حُذف: ${(report.removed || []).length}`);
  const t = report.totals || {};
  lines.push(`- الإجماليات: ${t.personalities ?? 0} شخصية • ${t.personalityPlaylists ?? 0} قائمة • ${t.personalityEpisodes ?? 0} ملفًا • ${t.quranReaders ?? 0} قارئًا • ${t.quranSurahs ?? 0} سورة`);
  const q = report.quran || {};
  lines.push(`- القرآن: تغيّر ${q.updated ?? 0} • بلا تغيير ${q.unchanged ?? 0} • فشل ${(q.failed || []).length}`);
  const si = report.searchIndex || {};
  if (si.titles != null) lines.push(`- فهرس البحث: ${Number(si.titles) || 0} عنوانًا في ${Number(si.tracks) || 0} قائمة${si.updated ? ' (حُدِّث)' : ''}`);
  lines.push(`- الفشل: ${failed.length}`);
  if (failed.length) {
    lines.push('');
    lines.push('| المصدر | الخطأ |');
    lines.push('|---|---|');
    for (const f of failed.slice(0, 50)) lines.push(`| \`${oneLine(f.path).replace(/\|/g, '\\|')}\` | ${oneLine(f.error).replace(/\|/g, '\\|')} |`);
    if (failed.length > 50) lines.push(`| … | و${failed.length - 50} أخرى |`);
  }
  const md = lines.join('\n') + '\n';
  if (process.env.GITHUB_STEP_SUMMARY) {
    try { fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md, 'utf8'); } catch (e) { console.error(`[summary] ${e.message}`); }
  }
  console.log(md);
  for (const f of failed) console.log(`::warning title=فشل تحديث مصدر::${oneLine(f.path)} — ${oneLine(f.error)}`);
}

main();
