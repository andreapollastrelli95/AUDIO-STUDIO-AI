const CLOUD_SITE = true;
if (CLOUD_SITE) importScripts("./cloud-worker.js");
const BASE = new URL(self.registration.scope);
const PREFIX = "audio-studio-shell:" + BASE.pathname + ":";
const SHELL = PREFIX + "v17";
const files = ["./", "style.css", "app.js", "manifest.webmanifest", "icon.svg", "icon-180.png", "icon-192.png", "icon-512.png"];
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

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== BASE.origin) return;
  if (CLOUD_SITE && ["GET", "HEAD"].includes(event.request.method) && url.pathname.startsWith(BASE.pathname + "cloud-audio/")) {
    event.respondWith(cloudAudio(event.request, BASE));
  } else if (event.request.method === "GET" && ASSETS.includes(url.origin + url.pathname)) {
    event.respondWith(fetch(event.request).catch(async () => (await caches.open(SHELL)).match(url.origin + url.pathname)));
  }
});
