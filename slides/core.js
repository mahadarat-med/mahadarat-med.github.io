/* ============================================================
   Medoria Slides — core
   Frame signatures, slide-change detection, clustering, PDF writer.
   Pure JS, no DOM. Runs in the browser and in Node (for testing).

   How it decides:
   - each frame is drawn at 64x36 and reduced to an edge map
   - two frames are compared with a shift-tolerant correlation of
     their edge maps, so scrolling a page does not read as a new page
   - a correlation below CHANGE means the slide changed
   - frames that correlate above SAME are the same slide
   ============================================================ */
(function (root) {
  'use strict';

  var GRID_W = 64, GRID_H = 36;

  var CHANGE = 0.945;   // below this the picture is a different slide
  var SAME = 0.955;     // at or above this it is the same slide
  var SAME_HAMM = 8;
  var MAX_SHIFT = 3;    // rows of 36: about 8% of the frame height

  /* ---------- signatures ---------- */

  function lumaFromRGBA(rgba, w, h) {
    var out = new Float32Array(w * h);
    for (var i = 0, p = 0; i < out.length; i++, p += 4) {
      out[i] = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
    }
    return out;
  }

  function resample(src, w, h, ow, oh) {
    var out = new Float32Array(ow * oh);
    var fx = w / ow, fy = h / oh;
    for (var y = 0; y < oh; y++) {
      var y0 = Math.floor(y * fy), y1 = Math.max(y0 + 1, Math.floor((y + 1) * fy));
      for (var x = 0; x < ow; x++) {
        var x0 = Math.floor(x * fx), x1 = Math.max(x0 + 1, Math.floor((x + 1) * fx));
        var s = 0, n = 0;
        for (var yy = y0; yy < y1 && yy < h; yy++) {
          for (var xx = x0; xx < x1 && xx < w; xx++) { s += src[yy * w + xx]; n++; }
        }
        out[y * ow + x] = n ? s / n : 0;
      }
    }
    return out;
  }

  // edge map: text and diagrams survive, flat backgrounds do not
  function gradient(luma, w, h) {
    w = w || GRID_W; h = h || GRID_H;
    var g = new Float32Array(w * h);
    for (var y = 1; y < h - 1; y++) {
      for (var x = 1; x < w - 1; x++) {
        var i = y * w + x;
        g[i] = Math.abs(4 * luma[i] - luma[i - 1] - luma[i + 1] - luma[i - w] - luma[i + w]);
      }
    }
    return g;
  }

  function dhash(luma) {
    var g = resample(luma, GRID_W, GRID_H, 9, 8);
    var hi = 0, lo = 0, bit = 0;
    for (var y = 0; y < 8; y++) {
      for (var x = 0; x < 8; x++) {
        var v = g[y * 9 + x] > g[y * 9 + x + 1] ? 1 : 0;
        if (bit < 32) hi = (hi << 1) | v; else lo = (lo << 1) | v;
        bit++;
      }
    }
    return [hi >>> 0, lo >>> 0];
  }

  function popcount32(v) {
    v = v - ((v >> 1) & 0x55555555);
    v = (v & 0x33333333) + ((v >> 2) & 0x33333333);
    v = (v + (v >> 4)) & 0x0f0f0f0f;
    return (v * 0x01010101) >> 24;
  }

  function hamming(a, b) { return popcount32(a[0] ^ b[0]) + popcount32(a[1] ^ b[1]); }

  // normalized cross-correlation, best over vertical shifts (absorbs scrolling)
  function corrShift(a, b, w, h, maxShift) {
    w = w || GRID_W; h = h || GRID_H; maxShift = (maxShift === undefined) ? MAX_SHIFT : maxShift;
    var best = -2;
    for (var dy = -maxShift; dy <= maxShift; dy++) {
      var n = 0, sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
      for (var y = 1; y < h - 1; y++) {
        var yb = y + dy;
        if (yb < 1 || yb >= h - 1) continue;
        var ra = y * w, rb = yb * w;
        for (var x = 1; x < w - 1; x++) {
          var va = a[ra + x], vb = b[rb + x];
          sa += va; sb += vb; saa += va * va; sbb += vb * vb; sab += va * vb; n++;
        }
      }
      if (!n) continue;
      var cov = sab / n - (sa / n) * (sb / n);
      var va2 = saa / n - (sa / n) * (sa / n);
      var vb2 = sbb / n - (sb / n) * (sb / n);
      var r;
      if (va2 < 1e-4 && vb2 < 1e-4) r = 1;
      else if (va2 < 1e-4 || vb2 < 1e-4) r = 0;
      else r = cov / Math.sqrt(va2 * vb2);
      if (r > best) best = r;
    }
    return best;
  }

  // Laplacian variance: high = crisp text, low = blur / cross-fade
  function sharpness(luma, w, h) {
    w = w || GRID_W; h = h || GRID_H;
    var s = 0, s2 = 0, n = 0;
    for (var y = 1; y < h - 1; y++) {
      for (var x = 1; x < w - 1; x++) {
        var i = y * w + x;
        var v = 4 * luma[i] - luma[i - 1] - luma[i + 1] - luma[i - w] - luma[i + w];
        s += v; s2 += v * v; n++;
      }
    }
    var m = s / n;
    return s2 / n - m * m;
  }

  function stats(luma) {
    var s = 0, s2 = 0;
    for (var i = 0; i < luma.length; i++) { s += luma[i]; s2 += luma[i] * luma[i]; }
    var n = luma.length, m = s / n;
    return { mean: m, sd: Math.sqrt(Math.max(0, s2 / n - m * m)) };
  }

  function isBlank(luma) {
    var st = stats(luma);
    return st.mean < 14 && st.sd < 8;
  }

  function sig(luma) {
    return {
      g: gradient(luma),
      d: dhash(luma),
      sharp: sharpness(luma),
      mean: stats(luma).mean
    };
  }

  /* ---------- sampling plan ---------- */

  function plan(duration) {
    // Step grows while the slide holds still, so a slide left on screen for
    // two minutes costs a handful of seeks. It never grows past 1.6s, so a
    // slide shown for two seconds is still seen.
    var base = duration <= 900 ? 0.6 : duration <= 1800 ? 0.8 : 1.0;
    return { base: base, max: 1.6, growth: 1.4, maxSamples: 2400 };
  }

  /* ---------- pass 1: segments between slide changes ---------- */

  async function scan(o) {
    var duration = o.duration, probe = o.probe;
    var isCancelled = o.cancel || function () { return false; };
    var p = plan(duration);
    var segs = [];
    var prev = null, prevT = 0, t = 0, step = p.base, samples = 0;
    var cur = null;

    while (t < duration - 0.05) {
      if (isCancelled()) throw new Error('cancelled');
      var luma;
      try { luma = await probe(t); } catch (e) { t += step; continue; }
      samples++;
      var s = sig(luma);

      if (isBlank(luma)) {
        if (cur) { cur.end = prevT; segs.push(cur); cur = null; }
        prev = s; prevT = t;
        step = Math.min(step * p.growth, p.max);
        t += step;
        if (o.onProgress) o.onProgress(t / duration, samples);
        continue;
      }

      if (!prev) {
        cur = { start: 0, end: 0, sigs: [s], rep: s };
        prev = s; prevT = t;
      } else {
        var r = corrShift(prev.g, s.g);
        if (r < CHANGE) {
          if (cur) { cur.end = prevT; segs.push(cur); }
          cur = { start: prevT, end: t, sigs: [s], rep: s };
          step = p.base;
        } else {
          if (!cur) cur = { start: prevT, end: t, sigs: [s], rep: s };
          cur.sigs.push(s);
          if (s.sharp > cur.rep.sharp) cur.rep = s;
          cur.end = t;
          step = Math.min(step * p.growth, p.max);
        }
        prev = s; prevT = t;
      }

      if (o.onProgress) o.onProgress(t / duration, samples);
      if (samples >= p.maxSamples) break;
      t += step;
    }
    if (cur) { cur.end = Math.max(cur.end, prevT); segs.push(cur); }

    var kept = segs.filter(function (s) { return (s.end - s.start) >= 0.3; });
    return { segments: kept.length ? kept : segs, samples: samples, plan: p };
  }

  /* ---------- pass 2: best frame per segment ---------- */

  async function pickBest(segs, capture, o) {
    o = o || {};
    var out = [];
    for (var i = 0; i < segs.length; i++) {
      if (o.cancel && o.cancel()) throw new Error('cancelled');
      var seg = segs[i];
      var len = Math.max(0.4, seg.end - seg.start);
      // stay away from the first moments after a change (half-drawn slides)
      var fr = len < 1.2 ? [0.7] : len < 3 ? [0.55, 0.85] : [0.4, 0.65, 0.88];
      var best = null;
      for (var k = 0; k < fr.length; k++) {
        var tt = Math.min(seg.start + len * fr[k], Math.max(seg.start, seg.end - 0.05));
        var lum;
        try { lum = await capture(tt); } catch (e) { continue; }
        if (!lum) continue;
        if (isBlank(lum)) continue;
        var sc = sharpness(lum);
        var rr = corrShift(seg.rep.g, gradient(lum));
        var score = sc * (0.3 + 0.7 * Math.max(0, rr));
        if (!best || score > best.score) best = { score: score, sharp: sc, corr: rr, t: tt };
      }
      if (best) {
        var g = null;
        try { g = await o.grab(best.t); } catch (e) { g = null; }
        if (g && g.jpeg && g.jpeg.length) {
          best.jpeg = g.jpeg; best.w = g.w; best.h = g.h;
          best.seg = i; best.start = seg.start; best.end = seg.end; best.rep = seg.rep;
          out.push(best);
        }
      }
      if (o.onProgress) o.onProgress((i + 1) / segs.length);
    }
    return out;
  }

  // drop frames that are clearly softer than the rest: cross-fades, motion blur
  function dropBlurry(frames) {
    if (frames.length < 4) return frames;
    var xs = frames.map(function (f) { return f.sharp; }).sort(function (a, b) { return a - b; });
    var median = xs[Math.floor(xs.length / 2)];
    var floor = median * 0.4;
    var kept = frames.filter(function (f) { return f.sharp >= floor; });
    return kept.length >= Math.min(3, frames.length) ? kept : frames;
  }

  /* ---------- cluster: same slide, different moment ---------- */

  function cluster(frames) {
    var n = frames.length, parent = [];
    for (var i = 0; i < n; i++) parent[i] = i;
    function find(a) { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; }
    function union(a, b) { a = find(a); b = find(b); if (a !== b) parent[b] = a; }

    for (var i2 = 0; i2 < n; i2++) {
      for (var j = i2 + 1; j < n; j++) {
        var a = frames[i2], b = frames[j];
        // document slides all look alike in a coarse hash, so the edge-map
        // correlation is what decides; the hash only skips obvious pairs
        var hm = hamming(a.rep.d, b.rep.d);
        if (hm > 30) continue;
        if (corrShift(a.rep.g, b.rep.g) >= SAME) union(i2, j);
      }
    }

    var groups = new Map();
    for (var k = 0; k < n; k++) {
      var r = find(k);
      if (!groups.has(r)) groups.set(r, []);
      groups.get(r).push(k);
    }

    var out = [];
    groups.forEach(function (idx) {
      var best = idx[0], first = idx[0];
      for (var m = 1; m < idx.length; m++) {
        var c = idx[m];
        if (frames[c].score > frames[best].score * 1.02) best = c;
        else if (Math.abs(frames[c].score - frames[best].score) <= frames[best].score * 0.02 &&
                 frames[c].start < frames[best].start) best = c;
        if (frames[c].start < frames[first].start) first = c;
      }
      out.push({ frame: frames[best], firstStart: frames[first].start, members: idx.length });
    });

    out.sort(function (a, b) { return a.firstStart - b.firstStart; });
    return out;
  }

  /* ---------- PDF (JPEG pages, no dependencies) ---------- */

  function n2(x) { return (Math.round(x * 100) / 100).toString(); }

  function buildPdf(pages, meta) {
    meta = meta || {};
    var chunks = [], len = 0;
    function push(u8) { chunks.push(u8); len += u8.length; }
    function bin(s) {
      var a = new Uint8Array(s.length);
      for (var i = 0; i < s.length; i++) a[i] = s.charCodeAt(i) & 0xff;
      return a;
    }
    function str(s) { push(bin(s)); }
    var offsets = [0];

    str('%PDF-1.4\n%\u00E2\u00E3\u00CF\u00D3\n');

    var N = pages.length;
    var kids = [];
    for (var i = 0; i < N; i++) kids.push((3 + i * 3) + ' 0 R');

    offsets[1] = len;
    str('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
    offsets[2] = len;
    str('2 0 obj\n<< /Type /Pages /Count ' + N + ' /Kids [' + kids.join(' ') + '] >>\nendobj\n');

    for (var p = 0; p < N; p++) {
      var pg = pages[p];
      var landscape = pg.w >= pg.h;
      var PW = landscape ? 842 : 595, PH = landscape ? 595 : 842;
      var s = Math.min(PW / pg.w, PH / pg.h);
      var iw = pg.w * s, ih = pg.h * s;
      var x = (PW - iw) / 2, y = (PH - ih) / 2;

      var pageObj = 3 + p * 3, contentObj = pageObj + 1, imgObj = pageObj + 2;

      offsets[pageObj] = len;
      str(pageObj + ' 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + PW + ' ' + PH +
          '] /Resources << /XObject << /Im0 ' + imgObj + ' 0 R >> /ProcSet [/PDF /ImageC] >> /Contents ' +
          contentObj + ' 0 R >>\nendobj\n');

      var cs = 'q ' + n2(iw) + ' 0 0 ' + n2(ih) + ' ' + n2(x) + ' ' + n2(y) + ' cm /Im0 Do Q\n';
      offsets[contentObj] = len;
      str(contentObj + ' 0 obj\n<< /Length ' + cs.length + ' >>\nstream\n' + cs + 'endstream\nendobj\n');

      var jpg = pg.jpeg;
      offsets[imgObj] = len;
      str(imgObj + ' 0 obj\n<< /Type /XObject /Subtype /Image /Width ' + pg.w + ' /Height ' + pg.h +
          ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + jpg.length + ' >>\nstream\n');
      push(jpg);
      str('\nendstream\nendobj\n');
    }

    var xrefAt = len;
    var size = 3 + N * 3;
    var xref = 'xref\n0 ' + size + '\n0000000000 65535 f \n';
    for (var o = 1; o < size; o++) {
      var off = String(offsets[o] || 0);
      while (off.length < 10) off = '0' + off;
      xref += off + ' 00000 n \n';
    }
    str(xref);
    str('trailer\n<< /Size ' + size + ' /Root 1 0 R' +
        (meta.title ? ' /Info << /Title (' + String(meta.title).replace(/[()\\]/g, '') + ') /Producer (Medoria Slides) >>' : '') +
        ' >>\nstartxref\n' + xrefAt + '\n%%EOF\n');

    var out = new Uint8Array(len), pos = 0;
    for (var c = 0; c < chunks.length; c++) { out.set(chunks[c], pos); pos += chunks[c].length; }
    return out;
  }

  var api = {
    GRID_W: GRID_W, GRID_H: GRID_H,
    lumaFromRGBA: lumaFromRGBA, resample: resample, gradient: gradient, dhash: dhash,
    hamming: hamming, corrShift: corrShift, sharpness: sharpness, stats: stats,
    isBlank: isBlank, sig: sig, plan: plan, scan: scan, pickBest: pickBest,
    dropBlurry: dropBlurry, cluster: cluster, buildPdf: buildPdf,
    thresholds: { CHANGE: CHANGE, SAME: SAME, SAME_HAMM: SAME_HAMM }
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SlideCore = api;
})(typeof self !== 'undefined' ? self : this);
