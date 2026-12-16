/* عامل الخدمة: يجعل «المحفّظ» يعمل بلا إنترنت بعد أول فتح.
   ملفات الواجهة: تُخدَم من المخزَّن فورًا وتُحدَّث في الخلفية.
   نموذج المحرك ومرجعه: يحفظهما المحرك نفسه، فلا يُخزَّنان هنا مرتين. */
const VERSION = "__BUILD__";
const CACHE = "muhaffiz-shell";
const CORE = ["./", "index.html", "app.js", "matcher.js", "suras.js", "engine.js", "quran.json", "hafs.woff2", "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CORE.map((u) => new Request(u, { cache: "reload" })))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => { e.waitUntil(self.clients.claim()); });

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;                       // الخطوط الخارجية وغيرها: شأن المتصفح
  if (/\/tilawa\/v3\/(models|reference)\//.test(url.pathname)) return; // يحفظها المحرك
  const immutable = /\/tilawa\/v3\/runtime\//.test(url.pathname);
  e.respondWith(caches.open(CACHE).then(async (cache) => {
    const hit = await cache.match(req, { ignoreSearch: true });
    const refresh = () => fetch(req).then((res) => { if (res.ok) cache.put(req, res.clone()); return res; });
    if (hit) { if (!immutable) e.waitUntil(refresh().catch(() => {})); return hit; }
    return refresh();
  }));
});
