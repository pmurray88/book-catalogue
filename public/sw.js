// Offline support and cover caching.
// - App shell: cached on install.
// - Covers: cache first, kept in their own cache with a cap, so they show instantly
//   after the first view and work offline.
// - Catalogue reads and page loads: network first, last response kept for offline browsing.
// - Writes, sign-in and ISBN lookups always go to the network.
const CACHE = "bc-v4";
// Asset responses carry "Vary: Origin", and module scripts are requested with an Origin
// header, so lookups must ignore Vary or cached scripts never match offline.
const MATCH = { ignoreVary: true };
const COVERS = "bc-covers-v1";
const MAX_COVERS = 2500; // roughly 50-100 MB at list-thumbnail sizes
const SHELL = ["/", "/manifest.webmanifest", "/icon.svg", "/icon-192.png"];

// Cache the shell plus the built JS/CSS that index.html points at. Without this, the
// app's code is only cached once a page the worker controls requests it, so the first
// offline open after an update could find the page but not its script.
async function precache() {
  const cache = await caches.open(CACHE);
  await cache.addAll(SHELL);
  const html = await (await cache.match("/")).text();
  const assets = [...new Set(html.match(/\/assets\/[^"']+\.(?:js|css)/g) || [])];
  await cache.addAll(assets);
}

self.addEventListener("install", (e) => {
  e.waitUntil(precache().then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== COVERS).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

async function trimCovers() {
  const cache = await caches.open(COVERS);
  const keys = await cache.keys(); // insertion order, oldest first
  for (let i = 0; i < keys.length - MAX_COVERS; i++) await cache.delete(keys[i]);
}

async function coverFirst(req) {
  const cache = await caches.open(COVERS);
  const hit = await cache.match(req, MATCH);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) {
    await cache.put(req, res.clone());
    trimCovers();
  }
  return res;
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  const p = url.pathname;
  if (p.startsWith("/api/v1/auth") || p.startsWith("/api/v1/lookup")) return;

  if (p === "/api/v1/cover-proxy" || p.startsWith("/api/v1/covers/")) {
    e.respondWith(coverFirst(req));
    return;
  }

  // Built assets have hashed names, so they never change: cache first. Shell files too.
  if (p.startsWith("/assets/") || SHELL.includes(p) && p !== "/") {
    e.respondWith(
      caches.match(req, MATCH).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            if (res.ok) caches.open(CACHE).then((c) => c.put(req, res.clone()));
            return res;
          }),
      ),
    );
    return;
  }

  if (p.startsWith("/api/") || req.mode === "navigate") {
    const key = req.mode === "navigate" ? "/" : req;
    // When the app shell changes (a new deploy), cache its new scripts in the background.
    if (req.mode === "navigate") e.waitUntil(new Promise((r) => setTimeout(r, 3000)).then(precache).catch(() => {}));
    e.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(key, copy));
          }
          return res;
        })
        .catch(() => caches.match(key, MATCH).then((hit) => hit || Response.error())),
    );
  }
});
