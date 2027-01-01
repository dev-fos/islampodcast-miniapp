// سيرفر ثابت صغير لمعاينة «إسلام بودكاست» محليًا: node serve.mjs [port]
// ليس جزءًا من التطبيق المنشور؛ GitHub Pages يقدّم الملفات الثابتة مباشرة.
// يقدّم فقط ملفات الواجهة المنشورة (قائمة سماح) ولا يخدم المستندات أو .git أو السكربتات.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fs.realpathSync(path.dirname(fileURLToPath(import.meta.url)));
const PORT = (() => {
  const raw = process.argv[2];
  if (raw === undefined) return 8090;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0 || n > 65535) {
    console.error(`منفذ غير صالح: ${raw} (استخدم رقمًا من 0 إلى 65535)`);
    process.exit(1);
  }
  return n;
})();

// نفس سياسة المحتوى في <meta> داخل index.html + رؤوس أمان إضافية للمعاينة المحلية
// (ملاحظة: GitHub Pages لا يسمح برؤوس مخصصة، لذا meta هي الأساس في الإنتاج)
const CSP = "default-src 'self'; script-src 'self' https://telegram.org; style-src 'self' 'unsafe-inline'; img-src 'self' https: http: data: blob:; media-src 'self' https: http: blob:; connect-src 'self' https: http:; worker-src 'self'; font-src 'self'; frame-src https://telegram.org blob:; child-src https://telegram.org blob:; object-src 'none'; base-uri 'self'; form-action 'none'";

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};

// الملفات المنشورة في جذر التطبيق + المجلدان العامان assets/ وfonts/
const ROOT_FILES = new Set(['index.html', 'app.js', 'rss.js', 'theme.js', 'styles.css', 'sw.js', 'catalog.json', 'search-index.json', 'stats.json', 'stats-keys.js', 'share-links.js']);
const PUBLIC_DIRS = new Set(['assets', 'fonts']);

function resolvePublicPath(rawUrl) {
  const rawPath = String(rawUrl || '/').split('?')[0].split('#')[0];
  if (!rawPath.startsWith('/')) return null;
  let decoded;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch (_) {
    return { bad: true };
  }
  if (decoded.includes('\0')) return { bad: true };
  const rel = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
  const parts = rel.split('/');
  if (parts.some((p) => !p || p === '.' || p === '..' || p.startsWith('.'))) return null;
  const allowed = parts.length === 1 ? ROOT_FILES.has(parts[0]) : PUBLIC_DIRS.has(parts[0]);
  if (!allowed) return null;
  const filePath = path.join(ROOT, ...parts);
  if (!filePath.startsWith(ROOT + path.sep)) return null;
  return { filePath };
}

function send(res, status, body, extra) {
  const headers = Object.assign({ 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }, extra || {});
  res.writeHead(status, headers);
  res.end(body);
}

const server = http.createServer((req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    send(res, 405, 'Method not allowed', { Allow: 'GET, HEAD' });
    return;
  }
  const resolved = resolvePublicPath(req.url);
  if (!resolved) {
    send(res, 404, 'Not found');
    return;
  }
  if (resolved.bad) {
    send(res, 400, 'Bad request');
    return;
  }
  fs.realpath(resolved.filePath, (err, real) => {
    // نرفض الروابط الرمزية التي تخرج خارج جذر المشروع
    if (err || !real.startsWith(ROOT + path.sep)) {
      send(res, 404, 'Not found');
      return;
    }
    fs.stat(real, (err2, stat) => {
      if (err2 || !stat.isFile()) {
        send(res, 404, 'Not found');
        return;
      }
      const ext = path.extname(real).toLowerCase();
      const headers = {
        'Content-Type': TYPES[ext] || 'application/octet-stream',
        'Content-Length': stat.size,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
      };
      if (ext === '.html') headers['Content-Security-Policy'] = CSP;
      res.writeHead(200, headers);
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      const stream = fs.createReadStream(real);
      stream.on('error', () => res.destroy());
      res.on('close', () => stream.destroy());
      stream.pipe(res);
    });
  });
});

server.on('clientError', (err, socket) => {
  if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
  else socket.destroy();
});

server.on('error', (err) => {
  if (err && err.code === 'EADDRINUSE') {
    console.error(`المنفذ ${PORT} مشغول بالفعل — جرّب منفذًا آخر: node serve.mjs ${PORT + 1}`);
  } else {
    console.error('تعذّر تشغيل السيرفر المحلي:', err && err.message ? err.message : err);
  }
  process.exit(1);
});

server.listen(PORT, '127.0.0.1', () => {
  const actual = server.address().port;
  console.log(`إسلام بودكاست — معاينة محلية على http://localhost:${actual}`);
});
