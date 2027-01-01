// اختبارات سيرفر المعاينة المحلي: الملفات المسموحة، الحماية من الخروج عن الجذر، والمناهج.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SERVE = path.join(ROOT, 'serve.mjs');

function startServer() {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SERVE, '0'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error('serve.mjs لم يبدأ خلال 5 ثوانٍ')); }, 5000);
    child.stdout.on('data', (chunk) => {
      out += chunk.toString();
      const m = out.match(/http:\/\/localhost:(\d+)/);
      if (m) { clearTimeout(timer); resolve({ child, base: `http://127.0.0.1:${m[1]}` }); }
    });
    child.stderr.on('data', (chunk) => { out += chunk.toString(); });
    child.on('exit', (code) => { clearTimeout(timer); reject(new Error(`serve.mjs خرج مبكرًا (${code}): ${out}`)); });
  });
}

test('serve.mjs: يخدم الملفات المنشورة فقط ويحمي البقية', async () => {
  const { child, base } = await startServer();
  try {
    const get = async (p, opts) => {
      const res = await fetch(base + p, opts);
      const text = await res.text();
      return { status: res.status, text, headers: res.headers };
    };

    for (const p of ['/', '/index.html', '/app.js', '/share-links.js', '/sw.js', '/rss.js', '/theme.js', '/styles.css', '/catalog.json', '/search-index.json', '/assets/logo-mark.jpg', '/fonts/aref-ruqaa-700-arabic.woff2']) {
      const r = await get(p);
      assert.equal(r.status, 200, p);
      assert.equal(r.headers.get('x-content-type-options'), 'nosniff', p);
    }
    const html = await get('/');
    assert.match(html.headers.get('content-type'), /text\/html/);
    assert.match(html.text, /إسلام بودكاست/);
    assert.match(html.headers.get('content-security-policy') || '', /default-src 'self'/);
    assert.match(html.headers.get('content-security-policy') || '', /script-src 'self' https:\/\/telegram\.org/);
    assert.match(html.headers.get('content-security-policy') || '', /worker-src 'self'/);
    assert.match((await get('/sw.js')).headers.get('content-type'), /javascript/);
    assert.equal(html.headers.get('referrer-policy'), 'no-referrer');
    // سياسة CSP في meta تطابق رأس السيرفر، ولا توجد سكربتات أو معالجات أحداث مضمّنة
    assert.equal(html.text.includes('http-equiv="Content-Security-Policy"'), true);
    assert.equal(/<script(?![^>]*\bsrc=)[^>]*>/.test(html.text), false, 'لا سكربت مضمّن');
    assert.equal(/\son[a-z]+\s*=\s*"/i.test(html.text.replace(/<script[\s\S]*?<\/script>/gi, '')), false, 'لا معالجات أحداث مضمّنة');
    const cspMeta = (html.text.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/) || [])[1];
    assert.equal(cspMeta, html.headers.get('content-security-policy'), 'CSP في meta يطابق رأس السيرفر');
    assert.match((await get('/app.js')).headers.get('content-type'), /javascript/);
    assert.match((await get('/fonts/aref-ruqaa-700-arabic.woff2')).headers.get('content-type'), /font\/woff2/);

    // ملفات غير منشورة أو حساسة
    for (const p of [
      '/.git/config',
      '/.gitignore',
      '/scripts/build-catalog.mjs',
      '/catalog.config.json',
      '/serve.mjs',
      '/package.json',
      '/README.md',
      '/.github/workflows/update-catalog.yml',
      '/tests/serve.test.mjs',
      '/assets/..%2fscripts%2fbuild-catalog.mjs',
      '/assets/../package.json',
      '/%2e%2e/package.json',
      '/assets//logo-mark.jpg',
      '/assets/does-not-exist.png',
      '/nope',
    ]) {
      const r = await get(p);
      assert.ok(r.status === 404 || r.status === 400, `${p} → ${r.status}`);
      assert.ok(!r.text.includes('dev-fos'), `${p} لا يجب أن يكشف محتوى`);
    }

    assert.equal((await get('/%00')).status, 400);
    assert.equal((await get('/assets/%00')).status, 400);

    const head = await fetch(base + '/app.js', { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(await head.text(), '');
    assert.ok(Number(head.headers.get('content-length')) > 1000);

    const post = await fetch(base + '/', { method: 'POST', body: 'x' });
    assert.equal(post.status, 405);
    assert.equal(post.headers.get('allow'), 'GET, HEAD');

    const missing = await fetch(base + '/assets/..%2f..%2fetc%2fpasswd');
    assert.ok(missing.status === 404 || missing.status === 403 || missing.status === 400);
  } finally {
    child.kill();
  }
});

test('serve.mjs: منفذ غير صالح يخرج برسالة واضحة', async () => {
  const res = await new Promise((resolve) => {
    const child = spawn(process.execPath, [SERVE, '99999'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '';
    child.stderr.on('data', (c) => { err += c.toString(); });
    child.on('exit', (code) => resolve({ code, err }));
  });
  assert.equal(res.code, 1);
  assert.match(res.err, /منفذ غير صالح/);
});
