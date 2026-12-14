const CLOUD_SITE = true;
if (CLOUD_SITE) importScripts("./cloud-worker.js");
const BASE = new URL(self.registration.scope);
const PREFIX = "audio-studio-shell:" + BASE.pathname + ":";
const SHELL = PREFIX + "v20";
const files = ["./", "style.css", "app.js", "percorsi.js", "manifest.webmanifest", "icon.svg", "icon-180.png", "icon-192.png", "icon-512.png"];
if (CLOUD_SITE) files.push("cloud.js", "cloud-worker.js", "cloud-config.js");
const ASSETS = files.map((name) => new URL(name, BASE).href);

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(SHELL).then((cache) => cache.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(
    keys.filter((key) => key.startsWith(PREFIX) && key !== SHELL).map((key) => caches.delete(key)),
  )).then(() => self.clients.claim()));
});

async function offlineStudy(request, url) {
  const data = await new Promise((resolve, reject) => {
    const open = indexedDB.open("audio-studio-percorsi-v1", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("file");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const op = db.transaction("file").objectStore("file").get(url.pathname);
      op.onsuccess = () => resolve(op.result);
      op.onerror = () => reject(op.error);
      db.close();
    };
  });
  if (!data) return new Response(null, {status: 404});
  const size = data.bytes.byteLength;
  const range = request.headers.get("Range");
  const match = range && /^bytes=(\d*)-(\d*)$/.exec(range);
  let start = 0, end = size - 1;
  if (range) {
    if (match?.[1]) {
      start = Number(match[1]);
      if (match[2]) end = Math.min(end, Number(match[2]));
    } else if (Number(match?.[2]) > 0) start = Math.max(0, size - Number(match[2]));
    else start = size;
    if (start > end) return new Response(null, {status: 416, headers: {"Content-Range": "bytes */" + size}});
  }
  const headers = new Headers({"Content-Type": "audio/mpeg", "Accept-Ranges": "bytes",
    "Content-Length": String(end - start + 1), "Cache-Control": "private, no-store"});
  if (range) headers.set("Content-Range", "bytes " + start + "-" + end + "/" + size);
  return new Response(request.method === "HEAD" ? null : data.bytes.slice(start, end + 1), {status: range ? 206 : 200, headers});
}

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== BASE.origin) return;
  if (url.searchParams.has("offline") && url.pathname.startsWith(BASE.pathname + (CLOUD_SITE ? "cloud-study/" : "study/"))
      && url.pathname.endsWith(".mp3") && ["GET", "HEAD"].includes(event.request.method)) {
    event.respondWith(offlineStudy(event.request, url));
    return;
  }
  if (CLOUD_SITE && ["GET", "HEAD"].includes(event.request.method) && url.pathname.startsWith(BASE.pathname + "cloud-audio/")) {
    event.respondWith(cloudAudio(event.request, BASE));
  } else if (event.request.method === "GET" && ASSETS.includes(url.origin + url.pathname)) {
    event.respondWith(fetch(event.request).catch(async () => (await caches.open(SHELL)).match(url.origin + url.pathname)));
  }
});
