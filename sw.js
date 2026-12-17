const CLOUD_SITE = true;
if (CLOUD_SITE) importScripts("./cloud-worker.js");
const BASE = new URL(self.registration.scope);
const PREFIX = "audio-studio-shell:" + BASE.pathname + ":";
const SHELL = PREFIX + "v29";
const files = ["./", "style.css", "app.js", "percorsi.js", "palazzo.js", "palazzo.css", "tavole.js", "tavole.css", "atrio.webp", "manifest.webmanifest", "icon.svg", "icon-180.png", "icon-192.png", "icon-512.png"];
if (CLOUD_SITE) files.push("stanze.bin", "palazzo.bin", "cloud.js", "cloud-worker.js", "cloud-config.js");
const ASSETS = files.map((name) => new URL(name, BASE).href);

function shellDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(PREFIX + "riserva", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("file");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}

async function saveShell() {
  const cache = await caches.open(SHELL);
  const entries = await Promise.all(ASSETS.map(async url => {
    const response = await fetch(new Request(url, {cache: "reload"}));
    if (!response.ok) throw new Error("File dell’app non disponibile");
    const bytes = await response.arrayBuffer();
    const type = response.headers.get("Content-Type");
    await cache.put(url, new Response(bytes, {headers: {"Content-Type": type}}));
    return [url, {bytes, type}];
  }));
  if (!self.indexedDB) return;
  const db = await shellDatabase();
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction("file", "readwrite");
      for (const [url, data] of entries) tx.objectStore("file").put(data, SHELL + url);
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}

async function shellResponse(url, request) {
  const cached = await (await caches.open(SHELL)).match(url);
  if (cached) return cached;
  if (self.indexedDB) {
    const db = await shellDatabase();
    try {
      const data = await new Promise((resolve, reject) => {
        const get = db.transaction("file").objectStore("file").get(SHELL + url);
        get.onsuccess = () => resolve(get.result);
        get.onerror = () => reject(get.error);
      });
      if (data) return new Response(data.bytes, {headers: {"Content-Type": data.type}});
    } finally { db.close(); }
  }
  return fetch(request);
}

self.addEventListener("install", (event) => {
  event.waitUntil(saveShell().then(() => self.skipWaiting()));
});

async function pruneShell() {
  if (!self.indexedDB) return;
  const db = await shellDatabase();
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction("file", "readwrite");
      const cursor = tx.objectStore("file").openCursor();
      cursor.onsuccess = () => {
        const entry = cursor.result;
        if (!entry) return;
        if (entry.key.startsWith(PREFIX) && !entry.key.startsWith(SHELL + BASE.origin)) entry.delete();
        entry.continue();
      };
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}

self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(
    keys.filter((key) => key.startsWith(PREFIX) && key !== SHELL).map((key) => caches.delete(key)),
   )).then(() => pruneShell().catch(() => {})).then(() => self.clients.claim()));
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
  if (url.searchParams.has("offline") && (CLOUD_SITE ? ["cloud-study/", "cloud-audio/"] : ["study/", "media/"]).some(prefix => url.pathname.startsWith(BASE.pathname + prefix))
      && url.pathname.endsWith(".mp3") && ["GET", "HEAD"].includes(event.request.method)) {
    event.respondWith(offlineStudy(event.request, url));
    return;
  }
  if (CLOUD_SITE && ["GET", "HEAD"].includes(event.request.method) && url.pathname.startsWith(BASE.pathname + "cloud-audio/")) {
    event.respondWith(cloudAudio(event.request, BASE));
  } else if (event.request.method === "GET") {
    const path = url.origin + url.pathname;
    const home = event.request.mode === "navigate" &&
      (url.pathname === BASE.pathname || url.pathname === BASE.pathname + "index.html");
    const asset = home ? BASE.href : path;
    if (CLOUD_SITE && /^tavola-[1-5]\.bin$/.test(url.pathname.slice(BASE.pathname.length)) && url.pathname.startsWith(BASE.pathname)) {
      // Una copia cifrata per tavola visitata. Le anteprime restano disponibili nella shell.
      event.respondWith((async () => {
        const cache = await caches.open(SHELL);
        const saved = await cache.match(asset);
        if (saved) return saved;
        const response = await fetch(event.request, {cache:"reload"});
        if (response.ok) await cache.put(asset, response.clone()).catch(()=>{});
        return response;
      })());
    } else if (ASSETS.includes(asset)) {
      event.respondWith(shellResponse(asset, event.request));
    }
  }
});
