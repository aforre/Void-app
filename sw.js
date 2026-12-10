// Void service worker: Void opens from the copy saved here.
// - A file the page downloaded from GitHub (the self-update) is marked, and always wins over the launcher's
//   folder: the folder is only the first installation, so it never brings an older version back.
// - Other files: the launcher first (Start Void.bat, when it's running), the saved copy when it isn't.
// It also builds the app manifest with the icon chosen in Settings.
// If you change this file, bump CACHE and the SW_CACHE constant in void.html together: the page then tells
// the owner that this one update needs the new files in the Void folder (the browser only takes sw.js from there).
const CACHE = "void-app-v4";
const FROM_GITHUB = "x-void-from-github";   // header on copies the self-update saved
const ICON_IDS = ["planet", "cube", "eclipse", "infinity", "portal", "halo", "rift", "vortex"];
const ICON_SIZES = [16, 24, 32, 48, 64, 96, 128, 192, 256, 512];
const CORE = ["void.html", "manifest.webmanifest"];
const EXTRA = ICON_IDS.flatMap(id => [...ICON_SIZES.map(n => `icons/${id}-${n}.png`), `icons/${id}-touch-180.png`]);

self.addEventListener("install", e => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await c.addAll(CORE);
    // icons one by one, so an older folder without some of them still installs (the page fetches missing ones)
    await Promise.all(EXTRA.map(p => c.add(p).catch(() => {})));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", e => {
  e.waitUntil((async () => {
    const keep = new Map();
    // carry the GitHub copies over from the previous helper, so an update is never lost
    for (const k of await caches.keys()) if (k !== CACHE && k.startsWith("void-app")){
      const old = await caches.open(k);
      for (const req of await old.keys()){ const r = await old.match(req); if (r && r.headers.get(FROM_GITHUB)) keep.set(req.url, r); }
    }
    const c = await caches.open(CACHE);
    for (const [url, r] of keep) await c.put(url, r);
    await Promise.all((await caches.keys()).filter(k => k !== CACHE).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

// The page itself is asked for as / or /void.html (with or without ?query)
const pageKey = url => (url.href.split(/[?#]/)[0] === self.registration.scope || url.pathname === "/" || url.pathname.endsWith("/void.html") || url.pathname.endsWith("/index.html")) ? new URL("void.html", self.registration.scope).href : null;
async function githubCopy(key){
  const hit = await caches.match(key, { ignoreSearch: true });
  return hit && hit.headers.get(FROM_GITHUB) ? hit : null;
}

async function baseManifest(){
  const gh = await githubCopy(new URL("manifest.webmanifest", self.registration.scope).href);
  if (gh) return gh.json();
  try {
    const res = await fetch("manifest.webmanifest", { cache: "no-store" });
    if (res.ok) { (await caches.open(CACHE)).put("manifest.webmanifest", res.clone()); return await res.json(); }
  } catch {}
  const hit = await caches.match("manifest.webmanifest");
  return hit ? hit.json() : null;
}

self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== self.location.origin) return; // market data and Claude go straight to the network

  if (url.pathname.endsWith("/manifest.webmanifest") && url.searchParams.has("icon")) {
    const id = ICON_IDS.includes(url.searchParams.get("icon")) ? url.searchParams.get("icon") : "planet";
    e.respondWith(baseManifest().then(m => {
      if (!m) return fetch(e.request);
      m.icons = ICON_SIZES.map(n => ({ src: `icons/${id}-${n}.png`, sizes: `${n}x${n}`, type: "image/png", purpose: "any" }));
      return new Response(JSON.stringify(m), { headers: { "content-type": "application/manifest+json" } });
    }));
    return;
  }

  const key = pageKey(url) || url.href;
  e.respondWith((async () => {
    const gh = await githubCopy(key);
    if (gh) return gh;
    try {
      const res = await fetch(e.request);
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(key, copy)); }
      return res;
    } catch {
      return (await caches.match(key, { ignoreSearch: true })) || caches.match(new URL("void.html", self.registration.scope).href);
    }
  })());
});
