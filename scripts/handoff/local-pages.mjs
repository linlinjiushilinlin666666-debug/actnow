// 测试专用：本地静态站 + Pages Functions 路由（把仓库里的 functions/api/*.js 原样加载执行）
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.ico': 'image/x-icon', '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8', '.webmanifest': 'application/manifest+json', '.xml': 'application/xml; charset=utf-8',
};
const ROUTES = {
  '/api/project-handoff': 'functions/api/project-handoff.js',
  '/api/project-handoff-chat': 'functions/api/project-handoff-chat.js',
  '/api/project-handoff-public': 'functions/api/project-handoff-public.js',
  '/api/auth': 'functions/api/auth.js',
  '/api/projects-backup': 'functions/api/projects-backup.js',
  '/api/projects-ai': 'functions/api/projects-ai.js',
  '/api/office/state': 'functions/api/office/state.js',
  '/api/office/action': 'functions/api/office/action.js',
  '/api/office/agent-inbox': 'functions/api/office/agent-inbox.js',
  '/api/office/coach-chat': 'functions/api/office/coach-chat.js',
};

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export async function startLocalPages(port, env) {
  const mods = new Map();
  async function load(route) {
    if (!mods.has(route)) mods.set(route, await import(pathToFileURL(path.join(ROOT, ROUTES[route])).href));
    return mods.get(route);
  }
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1:' + port);
      const pathname = decodeURIComponent(url.pathname);
      if (ROUTES[pathname]) {
        const mod = await load(pathname);
        const method = req.method.toUpperCase();
        const name = method === 'GET' ? 'onRequestGet' : method === 'POST' ? 'onRequestPost' : method === 'OPTIONS' ? 'onRequestOptions' : null;
        const fn = (name && mod[name]) || mod.onRequest || mod.onRequestPost;
        if (!fn) { res.writeHead(405, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: false, error: 'method' })); return; }
        const buf = method === 'GET' || method === 'HEAD' ? undefined : await readBody(req);
        const headers = {};
        for (const [k, v] of Object.entries(req.headers)) { if (v !== undefined) headers[k] = Array.isArray(v) ? v.join(', ') : String(v); }
        const request = new Request('http://127.0.0.1:' + port + req.url, { method, headers, body: buf && buf.length ? buf : undefined });
        const context = { request, env, params: {}, waitUntil() {}, next() { return new Response('not found', { status: 404 }); } };
        const response = await fn(context);
        const h = {};
        response.headers.forEach((v, k) => { h[k] = v; });
        res.writeHead(response.status, h);
        const ab = await response.arrayBuffer();
        res.end(Buffer.from(ab));
        return;
      }
      if (pathname.startsWith('/api/')) { res.writeHead(404, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: false, error: '接口不存在' })); return; }
      // 静态文件
      let rel = pathname === '/' ? '/index.html' : pathname;
      const file = path.normalize(path.join(ROOT, rel));
      if (!file.startsWith(ROOT)) { res.writeHead(403); res.end('forbidden'); return; }
      fs.stat(file, (err, st) => {
        if (err || !st.isFile()) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); res.end('Not found'); return; }
        const ext = path.extname(file).toLowerCase();
        res.writeHead(200, { 'content-type': MIME[ext] || 'application/octet-stream', 'cache-control': 'no-store' });
        fs.createReadStream(file).pipe(res);
      });
    } catch (e) {
      res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'local-pages error: ' + String((e && e.message) || e) }));
    }
  });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  return { url: 'http://127.0.0.1:' + port, port, close: () => new Promise((r) => server.close(r)) };
}
