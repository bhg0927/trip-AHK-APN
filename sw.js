/* 오프라인 저장 담당 (서비스 워커)
   - 페이지 본문: 인터넷 먼저 시도 → 안 되면 저장본 (수정 사항이 바로 반영되도록)
   - 페이지 부속 파일(Leaflet·아이콘): 저장본 먼저, 뒤에서 새 버전 갱신
   - 사진(위키미디어): 처음에 미리 저장 · 이후 저장본 사용
   - 지도 바탕(OpenStreetMap): 한 번 본 부분만 저장 (최대 400장) */
const VER = "trip-v11";
const CORE = "core-" + VER, PHOTO = "photo-v1", TILE = "tile-v1";
const CORE_FILES = ["./", "index.html", "manifest.webmanifest", "vendor/leaflet/leaflet.js", "vendor/leaflet/leaflet.css",
  "icons/icon-180.png", "icons/icon-192.png", "icons/icon-512.png"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CORE).then(c => c.addAll(CORE_FILES)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith("core-") && k !== CORE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// 페이지가 사진 주소 목록을 보내면 미리 저장
self.addEventListener("message", e => {
  if (e.data && e.data.type === "photos") {
    e.waitUntil(caches.open(PHOTO).then(async c => {
      for (const u of e.data.urls) {
        if (await c.match(u)) continue;
        try { const r = await fetch(u, { mode: "no-cors" }); await c.put(u, r); } catch (err) {}
      }
    }));
  }
});

async function trimTiles(c, max) {
  const ks = await c.keys(); for (let i = 0; i < ks.length - max; i++) await c.delete(ks[i]);
}

self.addEventListener("fetch", e => {
  const req = e.request; if (req.method !== "GET") return;
  const url = new URL(req.url);

  // 1) 페이지 본문: 인터넷 먼저(4초 제한) → 저장본
  if (req.mode === "navigate") {
    e.respondWith((async () => {
      const c = await caches.open(CORE);
      try {
        const r = await Promise.race([fetch(req), new Promise((_, rej) => setTimeout(() => rej("timeout"), 4000))]);
        if (r && r.ok) c.put("index.html", r.clone());
        return r;
      } catch (err) {
        return (await c.match("index.html")) || (await c.match("./")) || Response.error();
      }
    })());
    return;
  }
  // 2-0) 저장소 안의 사진: 미리 저장한 사진 보관함부터 확인
  if (url.origin === self.location.origin && url.pathname.includes("/photos/")) {
    e.respondWith(caches.open(PHOTO).then(async c => (await c.match(req.url)) ||
      fetch(req).then(r => { if (r.ok) c.put(req.url, r.clone()); return r; })));
    return;
  }
  // 2) 같은 사이트 파일: 저장본 먼저 + 뒤에서 갱신
  if (url.origin === self.location.origin) {
    e.respondWith((async () => {
      const c = await caches.open(CORE); const hit = await c.match(req, { ignoreSearch: true });
      const net = fetch(req).then(r => { if (r.ok) c.put(req, r.clone()); return r; }).catch(() => hit);
      return hit || net;
    })());
    return;
  }
  // 3) 사진
  if (/wikimedia\.org$/.test(url.hostname)) {
    e.respondWith(caches.open(PHOTO).then(async c => (await c.match(req.url)) ||
      fetch(req).then(r => { c.put(req.url, r.clone()); return r; })));
    return;
  }
  // 4) 지도 바탕: 본 부분만 저장
  if (/tile\.openstreetmap\.org$/.test(url.hostname)) {
    e.respondWith(caches.open(TILE).then(async c => {
      const hit = await c.match(req.url);
      const net = fetch(req).then(r => { if (r.ok || r.type === "opaque") { c.put(req.url, r.clone()); trimTiles(c, 400); } return r; }).catch(() => hit);
      return hit || net;
    }));
  }
});
