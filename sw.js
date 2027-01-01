// ActNow PWA service worker：基础缓存让站点像 app 一样从主屏幕打开。
// 注意：这不提供推送。国内安卓无 Google 服务，Web Push 不可靠；
// 推送靠 ntfy app，PWA 只负责打开待发布队列复制。
const CACHE = "actnow-shell-v11";
const SHELL = ["/", "/index.html", "/styles.css", "/app.js", "/manifest.json", "/icon-192.png", "/icon-512.png", "/auth-gate.css", "/auth-gate.js"];
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return; // 接口数据永不缓存，保证行情/情报新鲜
  // 页面与静态资源：网络优先，断网时用缓存兜底打开
  e.respondWith(
    fetch(e.request).then((r) => {
      // 只缓存成功响应，且静态资源不缓存 HTML 兜底页，防止部署间隙把 index.html
      // 缓存到 .css/.js 地址上造成样式崩坏
      const type = r.headers.get("content-type") || "";
      const isAsset = /\.(css|js)$/.test(url.pathname);
      if (r.ok && !(isAsset && type.includes("text/html"))) {
        const copy = r.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
      }
      return r;
    }).catch(() => caches.match(e.request).then((m) => m || (e.request.mode === "navigate" ? caches.match("/index.html") : Response.error())))
  );
});
