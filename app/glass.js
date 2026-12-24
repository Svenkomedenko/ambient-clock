/*
 * Liquid glass for old TV browsers (ES5, canvas 2D only).
 *
 * backdrop-filter only arrived in Chromium 76, so Tizen 3.0-5.5 cannot use it.
 * Instead the lens is computed here: a pane samples a small copy of the
 * wallpaper behind it, bends the samples near its rounded edge, splits the
 * colours slightly and adds a highlight. That happens once per wallpaper (or
 * when the pane moves), so nothing is recalculated while the picture is still.
 */
(function (global) {
  'use strict';

  /* ---------- wallpaper samples ---------- */

  function makeCanvas(w, h) {
    var c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  }

  /* One box blur pass along rows (stepX) or columns, on RGBA bytes. */
  function boxBlur(src, dst, w, h, r, vertical) {
    var lines = vertical ? w : h;
    var len = vertical ? h : w;
    var step = vertical ? w * 4 : 4;
    var lineStep = vertical ? 4 : w * 4;
    var norm = 1 / (2 * r + 1);
    var line, ch, i, sum, base, add, sub;
    for (line = 0; line < lines; line++) {
      for (ch = 0; ch < 3; ch++) {
        base = line * lineStep + ch;
        sum = src[base] * (r + 1);
        for (i = 1; i <= r; i++) {
          sum += src[base + Math.min(i, len - 1) * step];
        }
        for (i = 0; i < len; i++) {
          dst[base + i * step] = sum * norm;
          add = i + r + 1;
          sub = i - r;
          sum += src[base + (add < len ? add : len - 1) * step] -
                 src[base + (sub > 0 ? sub : 0) * step];
        }
      }
    }
  }

  function readBlurred(canvas, radius) {
    var w = canvas.width;
    var h = canvas.height;
    var data = canvas.getContext('2d').getImageData(0, 0, w, h).data;
    var tmp = new Uint8ClampedArray(data.length);
    var pass;
    for (pass = 0; pass < 2; pass++) {
      boxBlur(data, tmp, w, h, radius, false);
      boxBlur(tmp, data, w, h, radius, true);
    }
    return { data: data, w: w, h: h };
  }

  /*
   * Small blurred copies of a wallpaper, cropped the way object-fit: cover
   * crops it. "clear" is lightly frosted, "frosted" is for text-heavy panes.
   */
  function Backdrop(image, stageW, stageH) {
    var iw = image ? image.naturalWidth : 0;
    var ih = image ? image.naturalHeight : 0;
    var half = makeCanvas(960, Math.max(1, Math.round(960 * stageH / stageW)));
    var ctx = half.getContext('2d');
    var scale, sw, sh, g;
    if (iw && ih) {
      scale = Math.max(stageW / iw, stageH / ih);
      sw = stageW / scale;
      sh = stageH / scale;
      ctx.drawImage(image, (iw - sw) / 2, (ih - sh) / 2, sw, sh, 0, 0, half.width, half.height);
    } else {
      g = ctx.createLinearGradient(0, 0, half.width, half.height);
      g.addColorStop(0, '#1b2a4a');
      g.addColorStop(1, '#0b1020');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, half.width, half.height);
    }
    this.stageW = stageW;
    this.stageH = stageH;
    this.canvas = this.shrink(half);
    this.small = null;
    this.maps = {};
  }

  Backdrop.prototype.shrink = function (from) {
    var c = makeCanvas(Math.round(from.width / 2), Math.max(1, Math.round(from.height / 2)));
    c.getContext('2d').drawImage(from, 0, 0, c.width, c.height);
    return c;
  };

  /* Returns null when the pixels may not be read (page opened from file://). */
  Backdrop.prototype.map = function (kind) {
    if (this.maps[kind] === undefined) {
      try {
        if (kind === 'frosted') {
          this.small = this.small || this.shrink(this.canvas);
          this.maps[kind] = readBlurred(this.small, 4);
        } else {
          this.maps[kind] = readBlurred(this.canvas, 1);
        }
      } catch (e) {
        this.maps[kind] = null;
      }
    }
    return this.maps[kind];
  };

  /* ---------- the lens ---------- */

  function averageLuma(map, x0, y0, x1, y1) {
    var d = map.data;
    var sum = 0;
    var n = 0;
    var x, y, i;
    x0 = Math.max(0, Math.floor(x0));
    y0 = Math.max(0, Math.floor(y0));
    x1 = Math.min(map.w, Math.ceil(x1));
    y1 = Math.min(map.h, Math.ceil(y1));
    for (y = y0; y < y1; y += 2) {
      for (x = x0; x < x1; x += 2) {
        i = (y * map.w + x) * 4;
        sum += d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
        n++;
      }
    }
    return n ? sum / n : 0;
  }

  /* Bilinear sample of one channel. */
  function sample(map, x, y, ch) {
    var maxX = map.w - 1;
    var maxY = map.h - 1;
    var x0, y0, i, fx, fy, d, right, down;
    x = x < 0 ? 0 : (x > maxX ? maxX : x);
    y = y < 0 ? 0 : (y > maxY ? maxY : y);
    x0 = x | 0;
    y0 = y | 0;
    fx = x - x0;
    fy = y - y0;
    d = map.data;
    i = (y0 * map.w + x0) * 4 + ch;
    right = x0 < maxX ? 4 : 0;
    down = y0 < maxY ? map.w * 4 : 0;
    return (d[i] * (1 - fx) + d[i + right] * fx) * (1 - fy) +
           (d[i + down] * (1 - fx) + d[i + down + right] * fx) * fy;
  }

  /*
   * rect: pane position on the stage in CSS px. opt.radius, opt.bezel and
   * opt.bend are CSS px too. opt.light is true when the text on it is dark.
   */
  function renderLens(canvas, map, rect, stageW, opt) {
    var s = Math.min(0.5, Math.sqrt(opt.budget / (rect.w * rect.h)));
    var w = Math.max(1, Math.round(rect.w * s));
    var h = Math.max(1, Math.round(rect.h * s));
    var ctx, img, out, k, hx, hy, R, B, bend, luma, gain, lift, knee, slope;
    var x, y, px, py, ax, ay, qx, qy, len, dist, nx, ny, t, f, o, sx, sy, lit, glow, alpha;
    var r, g, b, grey, sat;

    canvas.width = w;
    canvas.height = h;
    ctx = canvas.getContext('2d');
    img = ctx.createImageData(w, h);
    out = img.data;

    k = map.w / stageW;
    hx = rect.w / 2;
    hy = rect.h / 2;
    R = Math.min(opt.radius, hx, hy);
    B = opt.bezel;
    bend = opt.bend;
    sat = 1.25;
    /* Small text on frosted panes needs calmer highlights than big digits. */
    slope = opt.kind === 'frosted' ? 0.25 : 0.75;

    /* Keep the text readable on any photo: dim bright areas, lift dark ones. */
    luma = averageLuma(map, rect.x * k, rect.y * k, (rect.x + rect.w) * k, (rect.y + rect.h) * k);
    if (opt.light) {
      lift = Math.max(0.28, Math.min(0.72, (185 - luma) / 185));
      gain = 1;
      knee = 255;
    } else {
      gain = Math.min(1, opt.maxLuma / Math.max(1, luma));
      lift = opt.lift;
      knee = opt.maxLuma * 1.25;
    }

    o = 0;
    for (y = 0; y < h; y++) {
      py = (y + 0.5) / s - hy;
      ay = py < 0 ? -py : py;
      qy = ay - (hy - R);
      for (x = 0; x < w; x++, o += 4) {
        px = (x + 0.5) / s - hx;
        ax = px < 0 ? -px : px;
        qx = ax - (hx - R);

        /* Distance to the rounded edge (positive inside) and its normal. */
        if (qx > 0 && qy > 0) {
          len = Math.sqrt(qx * qx + qy * qy);
          dist = R - len;
          nx = len ? qx / len : 0;
          ny = len ? qy / len : 0;
        } else if (qx > qy) {
          dist = R - qx;
          nx = 1;
          ny = 0;
        } else {
          dist = R - qy;
          nx = 0;
          ny = 1;
        }
        alpha = dist * s + 0.5;
        if (alpha <= 0) { continue; }
        if (px < 0) { nx = -nx; }
        if (py < 0) { ny = -ny; }

        sx = (rect.x + hx + px) * k;
        sy = (rect.y + hy + py) * k;
        glow = 0;
        if (dist < B) {
          /* Edge profile of a rounded slab: flat inside, steep at the rim. */
          t = 1 - (dist > 0 ? dist : 0) / B;
          f = (1 - Math.sqrt(1 - t * t)) * bend * k;
          r = sample(map, sx - nx * f * 0.86, sy - ny * f * 0.86, 0);
          g = sample(map, sx - nx * f, sy - ny * f, 1);
          b = sample(map, sx - nx * f * 1.14, sy - ny * f * 1.14, 2);
          lit = nx * -0.5 + ny * -0.866;
          glow = t * t * t * (lit > 0 ? lit * lit * 0.42 : lit * lit * 0.2);
        } else {
          r = sample(map, sx, sy, 0);
          g = sample(map, sx, sy, 1);
          b = sample(map, sx, sy, 2);
        }

        grey = r * 0.299 + g * 0.587 + b * 0.114;
        r = (grey + (r - grey) * sat) * gain;
        g = (grey + (g - grey) * sat) * gain;
        b = (grey + (b - grey) * sat) * gain;
        /* Hold back highlights (a sun, a lamp) that would swallow white text. */
        if (grey * gain > knee) {
          f = (knee + (grey * gain - knee) * slope) / (grey * gain);
          r *= f;
          g *= f;
          b *= f;
        }
        glow += lift * (1 - 0.35 * (y / h));
        out[o] = r + (255 - r) * glow;
        out[o + 1] = g + (255 - g) * glow;
        out[o + 2] = b + (255 - b) * glow;
        out[o + 3] = alpha >= 1 ? 255 : alpha * 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  /* Without pixel access: plain frosted copy of the area, no bending. */
  function renderPlain(canvas, backdrop, rect, opt) {
    var ctx, k, r;
    canvas.width = Math.max(1, Math.round(rect.w / 2));
    canvas.height = Math.max(1, Math.round(rect.h / 2));
    ctx = canvas.getContext('2d');
    k = backdrop.canvas.width / backdrop.stageW;
    r = Math.min(opt.radius, rect.w / 2, rect.h / 2) / 2;
    roundRect(ctx, 0, 0, canvas.width, canvas.height, r);
    ctx.clip();
    ctx.drawImage(backdrop.canvas, rect.x * k, rect.y * k, rect.w * k, rect.h * k,
      0, 0, canvas.width, canvas.height);
    ctx.fillStyle = opt.light ? 'rgba(255,255,255,0.45)' : 'rgba(10,14,28,0.38)';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  /* Crisp bright rim, strongest where the light hits (top left, bottom right). */
  function renderRim(canvas, rect, opt) {
    var w = Math.max(1, Math.round(rect.w));
    var h = Math.max(1, Math.round(rect.h));
    var ctx, g, line, r, d;
    canvas.width = w;
    canvas.height = h;
    ctx = canvas.getContext('2d');
    line = Math.max(1, opt.line);
    r = Math.min(opt.radius, w / 2, h / 2) - line / 2;
    d = Math.min(w, h);
    g = ctx.createLinearGradient(w / 2 - d / 2, 0, w / 2 + d / 2, h);
    g.addColorStop(0, 'rgba(255,255,255,0.85)');
    g.addColorStop(0.35, 'rgba(255,255,255,0.22)');
    g.addColorStop(0.65, 'rgba(255,255,255,0.12)');
    g.addColorStop(1, 'rgba(255,255,255,0.6)');
    ctx.strokeStyle = g;
    ctx.lineWidth = line;
    roundRect(ctx, line / 2, line / 2, w - line, h - line, r);
    ctx.stroke();
  }

  /* ---------- a pane: two lens canvases that crossfade, plus the rim ---------- */

  function Pane(host) {
    var i, c;
    this.host = host;
    this.front = 0;
    this.lens = [];
    for (i = 0; i < 2; i++) {
      c = makeCanvas(1, 1);
      c.className = 'lens';
      host.insertBefore(c, host.firstChild);
      this.lens.push(c);
    }
    this.rim = makeCanvas(1, 1);
    this.rim.className = 'rim';
    host.insertBefore(this.rim, this.lens[0].nextSibling);
  }

  /* fadeMs > 0 crossfades from the previous lens, in step with the wallpaper. */
  Pane.prototype.paint = function (backdrop, rect, opt, fadeMs) {
    var next = fadeMs ? 1 - this.front : this.front;
    var top = this.lens[next];
    var under = this.lens[1 - next];
    var map = backdrop.map(opt.kind);

    top.style.transition = 'none';
    top.style.zIndex = 1;
    under.style.zIndex = 0;
    if (map) {
      renderLens(top, map, rect, backdrop.stageW, opt);
    } else {
      renderPlain(top, backdrop, rect, opt);
    }
    renderRim(this.rim, rect, opt);
    if (fadeMs) {
      top.style.opacity = 0;
      top.getBoundingClientRect();
      top.style.transition = 'opacity ' + fadeMs + 'ms ease-in-out';
    } else {
      /* The other lens may belong to an old size or position. */
      under.style.transition = 'none';
      under.style.opacity = 0;
    }
    top.style.opacity = 1;
    this.front = next;
  };

  global.Glass = { Backdrop: Backdrop, Pane: Pane };
}(window));
