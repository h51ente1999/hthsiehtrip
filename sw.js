/* hthsieh.com 離線快取
   設計原則：
   1. 網頁一律先走網路、而且繞過瀏覽器自己的快取，所以線上時看到的永遠是最新版
      （這就是「主畫面捷徑永遠是舊版」的解法，不用手動清快取）。
   2. 連不上網才拿快取裡的那份，所以飛機上、沒訊號的地方照樣打得開。
   3. 字型、圖片、CDN 的函式庫走快取優先，背景再更新。
   4. Firestore、地圖 API、Worker 的 /s/ 短連結一律不碰。
   出問題時的逃生門：開 https://hthsieh.com/?sw=off 會解除註冊並清掉快取。
*/
var VERSION = "2026-12-13a";
var PAGES = "pages-" + VERSION;
var ASSETS = "assets-" + VERSION;
var KEEP = [PAGES, ASSETS];

/* 可以快取的外部資源 */
var CDN = [
  /^https:\/\/www\.gstatic\.com\/firebasejs\//,
  /^https:\/\/fonts\.googleapis\.com\//,
  /^https:\/\/fonts\.gstatic\.com\//,
  /^https:\/\/cdn\.jsdelivr\.net\/npm\/pptxgenjs@/
];
/* 同網域但其實是 Worker 在服務的路徑，不要攔 */
var BYPASS = /^\/(s|img|rate|api)(\/|$)/;
var ASSET_EXT = /\.(css|js|mjs|json|webmanifest|png|jpe?g|gif|svg|webp|avif|ico|woff2?|ttf|otf|mp4|webm)$/i;

self.addEventListener("install", function (e) {
  self.skipWaiting();
  e.waitUntil(
    caches.open(PAGES).then(function (c) {
      return c.addAll(["/index.html", "/manifest.webmanifest"]).catch(function () {});
    })
  );
});

self.addEventListener("activate", function (e) {
  e.waitUntil(
    caches.keys().then(function (ks) {
      return Promise.all(ks.map(function (k) { return KEEP.indexOf(k) < 0 ? caches.delete(k) : null; }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener("message", function (e) {
  var d = e.data || {};
  if (d.type === "version" && e.source) e.source.postMessage({ type: "version", version: VERSION });
  if (d.type === "clear") {
    e.waitUntil(caches.keys().then(function (ks) {
      return Promise.all(ks.map(function (k) { return caches.delete(k); }));
    }));
  }
});

function put(cacheName, req, res) {
  if (!res || !res.ok || res.type === "opaque") return res;
  var copy = res.clone();
  caches.open(cacheName).then(function (c) { c.put(req, copy); }).catch(function () {});
  return res;
}

/* 網頁：先網路（繞過瀏覽器快取），失敗才用快取 */
function pageFirst(req) {
  return fetch(req.url, { cache: "no-store", credentials: "same-origin" })
    .then(function (res) { return put(PAGES, req, res); })
    .catch(function () {
      return caches.match(req, { ignoreSearch: true }).then(function (hit) {
        return hit || new Response(
          '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
          '<title>離線</title><style>body{margin:0;display:grid;place-items:center;min-height:100vh;' +
          'font-family:system-ui,-apple-system,"PingFang TC",sans-serif;background:#f3f5fa;color:#232a3c;text-align:center;padding:24px}' +
          'p{color:#67708a;line-height:1.7}</style>' +
          '<div><h1>現在連不上網</h1><p>這一頁還沒在這台裝置上開過，所以沒有留下離線的版本。<br>' +
          '有網路時先開一次，之後沒訊號也打得開。</p></div>',
          { headers: { "Content-Type": "text/html; charset=utf-8" }, status: 503 }
        );
      });
    });
}

/* 靜態資源：先快取，背景更新 */
function cacheFirst(req, cacheName) {
  return caches.match(req).then(function (hit) {
    var net = fetch(req).then(function (res) { return put(cacheName, req, res); }).catch(function () { return hit; });
    return hit || net;
  });
}

self.addEventListener("fetch", function (e) {
  var req = e.request;
  if (req.method !== "GET") return;

  var url;
  try { url = new URL(req.url); } catch (_) { return; }

  if (url.origin === self.location.origin) {
    if (BYPASS.test(url.pathname)) return;                 /* Worker 的路由 */
    if (url.pathname === "/sw.js") return;
    if (req.mode === "navigate" || url.pathname === "/" || /\.html$/i.test(url.pathname)) {
      e.respondWith(pageFirst(req));
      return;
    }
    if (ASSET_EXT.test(url.pathname)) { e.respondWith(cacheFirst(req, ASSETS)); return; }
    return;
  }

  for (var i = 0; i < CDN.length; i++) {
    if (CDN[i].test(req.url)) { e.respondWith(cacheFirst(req, ASSETS)); return; }
  }
  /* 其餘（Firestore、地圖、Worker…）完全不碰 */
});
