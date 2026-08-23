/* sw.js — Service Worker：离线缓存。仅在 https / localhost 下注册（file:// 属正常降级）。
 * 新增静态资源时，记得加入下方 ASSETS 列表，并递增 CACHE 名称（如 v2），
 * 以保证所有设备能更新缓存。 */
'use strict';

const CACHE = 'memory-drill-v3';

const ASSETS = [
  './index.html',
  './css/style.css',
  './js/core.js',
  './js/crypto.js',
  './js/storage.js',
  './js/ui.js',
  './js/app.js',
  './manifest.webmanifest',
  './icons/icon-32.png',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll(ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  e.respondWith(
    caches.match(req).then((cached) => {
      const network = fetch(req)
        .then((res) => {
          if (res && res.status === 200 && res.type === 'basic') {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() => cached);
      return cached || network;
    })
  );
});
