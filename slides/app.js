/* Medoria Slides — app shell: file intake, video seeking, progress, PDF. */
(function () {
  'use strict';
  var C = window.SlideCore;
  var $ = function (id) { return document.getElementById(id); };

  var state = {
    file: null, url: null, video: null, duration: 0, vw: 0, vh: 0,
    cancel: false, busy: false, pdf: null, pages: [], urls: [], t0: 0
  };

  /* ---------- tiny IndexedDB (share target handoff) ---------- */
  function idb() {
    return new Promise(function (res, rej) {
      var r = indexedDB.open('medoria-slides', 1);
      r.onupgradeneeded = function () { r.result.createObjectStore('files'); };
      r.onsuccess = function () { res(r.result); };
      r.onerror = function () { rej(r.error); };
    });
  }
  function idbPut(k, v) {
    return idb().then(function (db) {
      return new Promise(function (res, rej) {
        var tx = db.transaction('files', 'readwrite');
        tx.objectStore('files').put(v, k);
        tx.oncomplete = function () { res(); };
        tx.onerror = function () { rej(tx.error); };
      });
    });
  }
  function idbGet(k) {
    return idb().then(function (db) {
      return new Promise(function (res, rej) {
        var tx = db.transaction('files', 'readonly');
        var rq = tx.objectStore('files').get(k);
        rq.onsuccess = function () { res(rq.result || null); };
        rq.onerror = function () { rej(rq.error); };
      });
    });
  }
  function idbDel(k) {
    return idb().then(function (db) {
      return new Promise(function (res) {
        var tx = db.transaction('files', 'readwrite');
        tx.objectStore('files').delete(k);
        tx.oncomplete = function () { res(); };
        tx.onerror = function () { res(); };
      });
    });
  }

  /* ---------- ui ---------- */
  function show(id) {
    ['pick', 'run', 'done', 'errBox'].forEach(function (k) { $(k).hidden = (k !== id); });
  }
  function fail(msg) {
    $('errMsg').textContent = msg;
    show('errBox');
    state.busy = false;
  }
  function fmtMB(bytes) { return (bytes / (1024 * 1024)).toFixed(bytes > 100 * 1024 * 1024 ? 0 : 1); }
  function fmtTime(s) {
    if (!isFinite(s) || s < 0) s = 0;
    var m = Math.floor(s / 60), ss = Math.floor(s % 60);
    return m + ':' + (ss < 10 ? '0' : '') + ss;
  }

  /* ---------- file intake ---------- */
  function setFile(f) {
    if (!f) return;
    if (!/^video\//.test(f.type) && !/\.(mp4|mkv|webm|mov|m4v|3gp|avi)$/i.test(f.name || '')) {
      fail('دا مش فيديو. اختار ملف فيديو من التلفون.');
      return;
    }
    if (state.url) URL.revokeObjectURL(state.url);
    state.file = f;
    state.url = URL.createObjectURL(f);
    $('fname').textContent = f.name || 'فيديو';
    $('fmeta').textContent = fmtMB(f.size) + ' ميجا' + (f.type ? ' · ' + f.type : '');
    $('picked').hidden = false;
    $('startRow').hidden = false;
    show('pick');
  }

  $('pickBtn').addEventListener('click', function () { $('file').click(); });
  $('file').addEventListener('change', function (e) {
    if (e.target.files && e.target.files[0]) setFile(e.target.files[0]);
  });
  $('resetBtn').addEventListener('click', function () {
    state.file = null;
    $('picked').hidden = true;
    $('startRow').hidden = true;
    $('file').value = '';
  });

  var drop = $('drop');
  ['dragenter', 'dragover'].forEach(function (ev) {
    drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add('over'); });
  });
  ['dragleave', 'drop'].forEach(function (ev) {
    drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.remove('over'); });
  });
  drop.addEventListener('drop', function (e) {
    var dt = e.dataTransfer;
    if (dt && dt.files && dt.files[0]) setFile(dt.files[0]);
  });
  window.addEventListener('dragover', function (e) { e.preventDefault(); });
  window.addEventListener('drop', function (e) { e.preventDefault(); });

  /* ---------- video plumbing ---------- */
  function makeVideo(url) {
    var v = document.createElement('video');
    v.preload = 'auto';
    v.muted = true;
    v.defaultMuted = true;
    v.playsInline = true;
    v.setAttribute('playsinline', '');
    v.setAttribute('webkit-playsinline', '');
    v.style.cssText = 'position:fixed;left:-4px;top:-4px;width:2px;height:2px;opacity:.01;pointer-events:none';
    v.src = url;
    document.body.appendChild(v);
    return v;
  }

  function waitMeta(v) {
    return new Promise(function (res, rej) {
      var done = false;
      var to = setTimeout(function () { if (!done) { done = true; rej(new Error('meta-timeout')); } }, 30000);
      v.addEventListener('loadedmetadata', function () {
        if (done) return; done = true; clearTimeout(to); res();
      });
      v.addEventListener('error', function () {
        if (done) return; done = true; clearTimeout(to);
        rej(new Error('decode'));
      });
    });
  }

  function seek(v, t) {
    return new Promise(function (res) {
      if (Math.abs(v.currentTime - t) < 0.0005 && v.readyState >= 2) { res(); return; }
      var done = false;
      function finish() {
        if (done) return; done = true;
        clearTimeout(to);
        v.removeEventListener('seeked', finish);
        res();
      }
      var to = setTimeout(finish, 6000);
      v.addEventListener('seeked', finish);
      try { v.currentTime = t; } catch (e) { finish(); }
    });
  }

  var c64 = document.createElement('canvas'); c64.width = 64; c64.height = 36;
  var x64 = c64.getContext('2d', { willReadFrequently: true });
  var big = document.createElement('canvas');
  var xbig = big.getContext('2d');

  function lumaAt(v, t) {
    return seek(v, t).then(function () {
      x64.drawImage(v, 0, 0, 64, 36);
      var d = x64.getImageData(0, 0, 64, 36);
      return C.lumaFromRGBA(d.data, 64, 36);
    });
  }

  function grabAt(v, t) {
    return seek(v, t).then(function () {
      var w = v.videoWidth || state.vw, h = v.videoHeight || state.vh;
      var scale = Math.min(1, 1600 / w);
      var W = Math.max(2, Math.round(w * scale)), H = Math.max(2, Math.round(h * scale));
      big.width = W; big.height = H;
      xbig.drawImage(v, 0, 0, W, H);
      return new Promise(function (res, rej) {
        big.toBlob(function (b) {
          if (!b) { rej(new Error('encode')); return; }
          b.arrayBuffer().then(function (ab) {
            res({ jpeg: new Uint8Array(ab), w: W, h: H });
          }, rej);
        }, 'image/jpeg', 0.82);
      });
    });
  }

  /* ---------- progress ---------- */
  var wakeLock = null;
  function setProgress(pct, label, eta) {
    var p = Math.max(0, Math.min(100, pct));
    $('bar').style.width = p.toFixed(1) + '%';
    $('pct').textContent = Math.round(p) + '%';
    if (label) $('stepLabel').textContent = label;
    $('eta').textContent = eta || '';
  }

  /* ---------- the run ---------- */
  async function run() {
    if (!state.file || state.busy) return;
    state.busy = true;
    state.cancel = false;
    state.t0 = Date.now();
    state.pages = [];
    state.pdf = null;
    $('cancelBtn').disabled = false;
    show('run');
    setProgress(1, 'بنفتح الفيديو…', '');

    try { if (navigator.wakeLock) wakeLock = await navigator.wakeLock.request('screen').catch(function () { return null; }); } catch (e) {}

    var v = makeVideo(state.url);
    state.video = v;

    try {
      await waitMeta(v);
      state.duration = v.duration;
      state.vw = v.videoWidth;
      state.vh = v.videoHeight;
      if (!isFinite(state.duration) || state.duration <= 0) throw new Error('duration');

      // warm up: first seek can be slow on a phone
      setProgress(2, 'بنقرا الفيديو…', '');
      await lumaAt(v, Math.min(0.2, state.duration * 0.05));

      var scan = await C.scan({
        duration: state.duration,
        probe: function (t) { return lumaAt(v, t); },
        cancel: function () { return state.cancel; },
        onProgress: function (f, n) {
          var pct = 2 + f * 66;
          var el = (Date.now() - state.t0) / 1000;
          var eta = f > 0.04 ? fmtTime(el / f - el) : '';
          setProgress(pct, 'بنلقط الشرائح… (' + n + ' لقطة)', eta ? 'الباقي ' + eta : '');
        }
      });

      if (!scan.segments.length) throw new Error('noslides');

      var frames = await C.pickBest(scan.segments, function (t) { return lumaAt(v, t); }, {
        cancel: function () { return state.cancel; },
        grab: function (t) { return grabAt(v, t); },
        onProgress: function (f) { setProgress(68 + f * 22, 'بنختار أحسن لقطة لكل شريحة…', ''); }
      });

      if (!frames.length) throw new Error('noslides');
      frames = C.dropBlurry(frames);

      setProgress(91, 'بنحذف المكرر…', '');
      var clusters = C.cluster(frames);

      setProgress(94, 'بنجهز الـPDF…', '');
      var pages = clusters.map(function (c) {
        return { jpeg: c.frame.jpeg, w: c.frame.w, h: c.frame.h };
      });
      var pdf = C.buildPdf(pages, { title: (state.file.name || 'slides').replace(/\.\w+$/, '') });

      setProgress(100, 'خلص', '');
      state.pdf = pdf;
      state.pages = clusters;
      render(clusters, frames.length, pdf.length);

    } catch (e) {
      if (e && e.message === 'cancelled' || state.cancel) {
        show('pick');
        $('startRow').hidden = !state.file;
      } else if (e && e.message === 'decode') {
        fail('التلفون ما قدر يفتح الفيديو دا. جرّب فيديو MP4، أو حوّلو من التلفون الأول.');
      } else if (e && e.message === 'noslides') {
        fail('ما لقينا شرائح في الفيديو. تأكد إنو فيه شرائح باينة، مش صوت بس.');
      } else if (e && e.message === 'meta-timeout') {
        fail('الفيديو أخد وقت طويل في الفتح. جرّب ملف أصغر.');
      } else {
        fail('حصلت مشكلة: ' + (e && e.message ? e.message : 'ما عرفناها'));
      }
    } finally {
      state.busy = false;
      if (wakeLock) { try { wakeLock.release(); } catch (e) {} wakeLock = null; }
    }
  }

  function render(clusters, rawCount, pdfBytes) {
    $('nSlides').textContent = clusters.length;
    $('nDropped').textContent = Math.max(0, rawCount - clusters.length);
    $('nSize').textContent = fmtMB(pdfBytes);

    var grid = $('grid');
    grid.innerHTML = '';
    state.urls.forEach(function (u) { URL.revokeObjectURL(u); });
    state.urls = [];
    clusters.slice(0, 60).forEach(function (c, i) {
      var u = URL.createObjectURL(new Blob([c.frame.jpeg], { type: 'image/jpeg' }));
      state.urls.push(u);
      var fig = document.createElement('figure');
      var img = document.createElement('img');
      img.src = u; img.loading = 'lazy'; img.alt = 'شريحة ' + (i + 1);
      var cap = document.createElement('figcaption');
      cap.textContent = (i + 1);
      fig.appendChild(img); fig.appendChild(cap);
      grid.appendChild(fig);
    });

    $('shareBtn').hidden = !(navigator.canShare);
    show('done');
  }

  function download() {
    if (!state.pdf) return;
    var name = ((state.file && state.file.name) || 'lecture').replace(/\.\w+$/, '') + ' - شرائح.pdf';
    var blob = new Blob([state.pdf], { type: 'application/pdf' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 8000);
  }

  async function sharePdf() {
    if (!state.pdf) return;
    var name = ((state.file && state.file.name) || 'lecture').replace(/\.\w+$/, '') + ' - شرائح.pdf';
    var f = new File([new Blob([state.pdf], { type: 'application/pdf' })], name, { type: 'application/pdf' });
    try {
      if (navigator.canShare && navigator.canShare({ files: [f] })) await navigator.share({ files: [f], title: name });
      else download();
    } catch (e) {}
  }

  function again() {
    state.pages = [];
    state.pdf = null;
    state.urls.forEach(function (u) { URL.revokeObjectURL(u); });
    state.urls = [];
    $('grid').innerHTML = '';
    if (state.video) { try { state.video.remove(); } catch (e) {} state.video = null; }
    if (state.url) URL.revokeObjectURL(state.url);
    state.file = null; state.url = null;
    $('picked').hidden = true;
    $('startRow').hidden = true;
    $('file').value = '';
    show('pick');
  }

  $('startBtn').addEventListener('click', run);
  $('cancelBtn').addEventListener('click', function () {
    state.cancel = true;
    $('cancelBtn').disabled = true;
    $('stepLabel').textContent = 'بنوقف…';
  });
  $('dlBtn').addEventListener('click', download);
  $('shareBtn').addEventListener('click', sharePdf);
  $('againBtn').addEventListener('click', again);
  $('errAgain').addEventListener('click', function () { again(); });

  /* ---------- share target handoff ---------- */
  async function intake() {
    var q = new URLSearchParams(location.search);

    // launched from the Android wrapper with a video shared into it
    if (q.get('native') === '1') {
      var size = parseInt(q.get('size') || '0', 10) || 0;
      var nm = q.get('name') || 'video.mp4';
      state.file = { name: nm, size: size, type: 'video/mp4' };
      state.url = 'https://mahadarat-med.github.io/slides/__shared.mp4';
      $('fname').textContent = nm;
      $('fmeta').textContent = (size ? fmtMB(size) + ' ميجا · فيديو' : 'فيديو مشارك');
      $('picked').hidden = false;
      $('startRow').hidden = false;
      history.replaceState(null, '', location.pathname);
      run();
      return;
    }

    if (q.get('share') !== '1') return;
    try {
      var f = await idbGet('pending');
      if (f) {
        await idbDel('pending');
        setFile(f);
        history.replaceState(null, '', location.pathname);
        run();
      } else {
        history.replaceState(null, '', location.pathname);
      }
    } catch (e) {}
  }

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('sw.js').catch(function () {});
    });
  }

  /* install button: one tap instead of hunting Chrome's menu */
  var deferredPrompt = null;
  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    deferredPrompt = e;
    var b = document.getElementById('installBtn');
    if (b) b.hidden = false;
  });
  window.addEventListener('appinstalled', function () {
    var b = document.getElementById('installBtn');
    if (b) b.hidden = true;
  });
  var ib = document.getElementById('installBtn');
  if (ib) ib.addEventListener('click', function () {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    var p = deferredPrompt;
    deferredPrompt = null;
    ib.hidden = true;
    p.userChoice.then(function () {}).catch(function () {});
  });
  intake();
})();
