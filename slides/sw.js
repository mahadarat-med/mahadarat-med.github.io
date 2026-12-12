/* Medoria Slides — service worker
   - receives the Android share-sheet POST (Telegram video -> this app)
   - keeps the shell cached so the tool opens with no data
*/
var CACHE = 'medoria-slides-v1';
var SHELL = [
  './',
  './index.html',
  './core.js',
  './app.js',
  './manifest.webmanifest',
  '/mahadarat/icons/icon-192.png',
  '/mahadarat/fonts/plex-arabic-400.woff2',
  '/mahadarat/fonts/plex-arabic-700.woff2'
];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) {
    return Promise.all(SHELL.map(function (u) {
      return c.add(new Request(u, { cache: 'reload' })).catch(function () {});
    }));
  }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (ks) {
    return Promise.all(ks.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

/* ---- share target ---- */
function idbOpen() {
  return new Promise(function (res, rej) {
    var r = indexedDB.open('medoria-slides', 1);
    r.onupgradeneeded = function () { r.result.createObjectStore('files'); };
    r.onsuccess = function () { res(r.result); };
    r.onerror = function () { rej(r.error); };
  });
}
function idbPut(k, v) {
  return idbOpen().then(function (db) {
    return new Promise(function (res, rej) {
      var tx = db.transaction('files', 'readwrite');
      tx.objectStore('files').put(v, k);
      tx.oncomplete = function () { res(); };
      tx.onerror = function () { rej(tx.error); };
    });
  });
}

async function handleShare(request) {
  try {
    var form = await request.formData();
    var file = form.get('video') || form.get('file') || form.get('media') || null;
    if (!file || typeof file === 'string') {
      var it = form.values(), v, found = null;
      while (!(v = it.next()).done) {
        if (v.value && typeof v.value !== 'string' && v.value.size) { found = v.value; break; }
      }
      file = found;
    }
    var target = new URL('./?share=1', self.registration.scope).href;
    if (file) {
      await idbPut('pending', file);
      return Response.redirect(target, 303);
    }
    return Response.redirect(new URL('./?sharenone=1', self.registration.scope).href, 303);
  } catch (e) {
    return Response.redirect(new URL('./', self.registration.scope).href, 303);
  }
}

self.addEventListener('fetch', function (event) {
  var req = event.request;
  var url = new URL(req.url);

  if (req.method === 'POST' && url.pathname.replace(/\/$/, '').endsWith('/share')) {
    event.respondWith(handleShare(req));
    return;
  }
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;

  // app shell: network first (so updates land), cache when offline
  event.respondWith(
    fetch(req).then(function (res) {
      if (res && res.status === 200 && res.type === 'basic') {
        var copy = res.clone();
        caches.open(CACHE).then(function (c) { c.put(req, copy); });
      }
      return res;
    }).catch(function () {
      return caches.match(req).then(function (hit) {
        return hit || caches.match('./index.html');
      });
    })
  );
});
