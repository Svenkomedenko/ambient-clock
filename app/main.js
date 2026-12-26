/* Ambient Clock for TizenBrew. ES5 only: must run on Chromium 47 (Tizen 3.0). */
(function () {
  'use strict';

  var FADE_MS = 1800;
  var LOAD_TIMEOUT_MS = 45000;
  var RETRY_MS = 60000;
  var EXIT_WINDOW_MS = 3000;
  var SHIFT_MS = 120000;

  var KEY = {
    LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, ENTER: 13, BACK: 10009, GREEN: 404,
    /* Desktop stand-ins for testing: Esc = Back, G = Green. */
    ESC: 27, G: 71
  };

  var images = window.AMBIENT_IMAGES || [];
  var songs = window.AMBIENT_MUSIC || [];

  function $(id) { return document.getElementById(id); }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) { node.className = className; }
    if (text) { node.appendChild(document.createTextNode(text)); }
    return node;
  }

  function empty(node) {
    while (node.firstChild) { node.removeChild(node.firstChild); }
  }

  /* Encoded, so names with spaces, # or ? work. */
  function fileUrl(folder, name) { return folder + '/' + encodeURIComponent(name); }

  function pad(n) { return n < 10 ? '0' + n : String(n); }

  /* ------------------------------------------------------------------ *
   * Storage. Every TizenBrew app module is served from the same origin
   * (http://127.0.0.1:8081), so keys carry a prefix.
   * ------------------------------------------------------------------ */

  function load(key) {
    try {
      return JSON.parse(localStorage.getItem('ambientClock.' + key));
    } catch (e) {
      return null;
    }
  }

  function save(key, value) {
    try {
      localStorage.setItem('ambientClock.' + key, JSON.stringify(value));
    } catch (e) { /* storage full or blocked: keep running with defaults */ }
  }

  /* ------------------------------------------------------------------ *
   * Settings
   * ------------------------------------------------------------------ */

  var DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
    'August', 'September', 'October', 'November', 'December'];

  var DATE_FORMATS = {
    long: function (n) { return DAYS[n.weekday] + ', ' + n.day + ' ' + MONTHS[n.month]; },
    longUs: function (n) { return DAYS[n.weekday] + ', ' + MONTHS[n.month] + ' ' + n.day; },
    medium: function (n) { return n.day + ' ' + MONTHS[n.month] + ' ' + n.year; },
    short: function (n) {
      return DAYS[n.weekday].slice(0, 3) + ', ' + n.day + ' ' + MONTHS[n.month].slice(0, 3) + ' ' + n.year;
    },
    dots: function (n) { return pad(n.day) + '.' + pad(n.month + 1) + '.' + n.year; },
    slash: function (n) { return pad(n.month + 1) + '/' + pad(n.day) + '/' + n.year; },
    iso: function (n) { return n.year + '-' + pad(n.month + 1) + '-' + pad(n.day); }
  };

  var DEFAULTS = {
    clock: true, hour24: true, seconds: false, size: 190, color: '#ffffff',
    shadow: true, glass: true, position: 6,
    date: true, dateFormat: 'long',
    interval: 60, shuffle: false,
    music: true, volume: 40,
    shift: true
  };

  function clockOn() { return settings.clock; }
  function dateOn() { return settings.clock && settings.date; }
  function hasSongs() { return songs.length > 0; }
  function musicOn() { return settings.music && songs.length > 0; }

  /* type: toggle | choice (options are [value, label]) | position | action.
     stops: Left and Right stop at the ends instead of wrapping around. */
  var ROWS = [
    { section: 'Clock' },
    { key: 'clock', label: 'Show clock', type: 'toggle' },
    { key: 'hour24', label: '24-hour time', type: 'toggle', enabled: clockOn },
    { key: 'seconds', label: 'Show seconds', type: 'toggle', enabled: clockOn },
    { key: 'size', label: 'Size', type: 'choice', enabled: clockOn, options: [
      [96, 'Small'], [140, 'Medium'], [190, 'Large'], [250, 'Extra large'], [330, 'Huge']] },
    { key: 'color', label: 'Color', type: 'choice', enabled: clockOn, swatch: true, options: [
      ['#ffffff', 'White'], ['#ffe9c7', 'Cream'], ['#ffd166', 'Amber'], ['#ffb3a7', 'Coral'],
      ['#f7b8e0', 'Pink'], ['#c9c2ff', 'Lavender'], ['#a5dcff', 'Sky'], ['#b2f2d0', 'Mint'],
      ['#10131c', 'Black']] },
    { key: 'shadow', label: 'Text shadow', type: 'toggle', enabled: clockOn },
    { key: 'glass', label: 'Glass panel', type: 'toggle', enabled: clockOn },
    { key: 'position', label: 'Position', type: 'position', enabled: clockOn },
    { section: 'Date' },
    { key: 'date', label: 'Show date', type: 'toggle', enabled: clockOn },
    { key: 'dateFormat', label: 'Format', type: 'choice', enabled: dateOn, options: [
      ['long'], ['longUs'], ['medium'], ['short'], ['dots'], ['slash'], ['iso']] },
    { section: 'Wallpaper' },
    { key: 'interval', label: 'Change every', type: 'choice', options: [
      [10, '10 seconds'], [30, '30 seconds'], [60, '1 minute'], [300, '5 minutes'],
      [900, '15 minutes'], [1800, '30 minutes'], [3600, '1 hour'], [0, 'Only at launch']] },
    { key: 'shuffle', label: 'Shuffle', type: 'toggle' },
    { section: 'Music' },
    { key: 'music', label: 'Background music', type: 'toggle', enabled: hasSongs },
    { key: 'volume', label: 'Volume', type: 'choice', enabled: musicOn, stops: true, options: [
      [10, '10%'], [20, '20%'], [30, '30%'], [40, '40%'], [50, '50%'],
      [60, '60%'], [70, '70%'], [80, '80%'], [90, '90%'], [100, '100%']] },
    { section: 'Screen' },
    { key: 'shift', label: 'Burn-in protection', type: 'toggle', enabled: clockOn },
    { key: 'reset', label: 'Reset all settings', type: 'action' }
  ];

  function optionIndex(row, value) {
    var i;
    for (i = 0; i < row.options.length; i++) {
      if (row.options[i][0] === value) { return i; }
    }
    return -1;
  }

  /* Saved values are checked, so an old or damaged entry falls back safely. */
  function loadSettings() {
    var saved = load('settings') || {};
    var result = {};
    ROWS.forEach(function (row) {
      var v = saved[row.key];
      var ok;
      if (!row.key || row.type === 'action') { return; }
      if (row.type === 'toggle') {
        ok = typeof v === 'boolean';
      } else if (row.type === 'choice') {
        ok = optionIndex(row, v) !== -1;
      } else {
        ok = typeof v === 'number' && v >= 0 && v <= 8 && v % 1 === 0;
      }
      result[row.key] = ok ? v : DEFAULTS[row.key];
    });
    return result;
  }

  var settings = loadSettings();

  /* ------------------------------------------------------------------ *
   * Stage: everything is laid out for 1920 x 1080 and scaled by `unit`
   * ------------------------------------------------------------------ */

  var stageW, stageH, unit;

  function measureStage() {
    stageW = window.innerWidth;
    stageH = window.innerHeight;
    unit = stageW / 1920;
    document.documentElement.style.fontSize = (10 * unit) + 'px';
  }

  function rectOf(node) {
    return { x: node.offsetLeft, y: node.offsetTop, w: node.offsetWidth, h: node.offsetHeight };
  }

  /* ------------------------------------------------------------------ *
   * Keeping the screen on
   *
   * TizenBrew does not declare http://tizen.org/privilege/power, so the
   * power request is expected to be refused there. It is still tried first
   * in case a build adds it; the screensaver switch needs no privilege.
   * ------------------------------------------------------------------ */

  var awake = { power: false, saver: false };

  function setScreenSaver(off) {
    var api, state;
    try {
      api = window.webapis.appcommon;
      state = api.AppCommonScreenSaverState;
      api.setScreenSaver(off ? state.SCREEN_SAVER_OFF : state.SCREEN_SAVER_ON, function () {
        awake.saver = off;
        updateStatus();
      }, function () {
        awake.saver = false;
        updateStatus();
      });
    } catch (e) {
      awake.saver = false;
    }
  }

  function keepAwake() {
    try {
      window.tizen.power.request('SCREEN', 'SCREEN_NORMAL');
      awake.power = true;
    } catch (e) {
      awake.power = false;
    }
    setScreenSaver(true);
    updateStatus();
  }

  function releaseAwake() {
    if (awake.power) {
      try { window.tizen.power.release('SCREEN'); } catch (e) { /* leaving anyway */ }
      awake.power = false;
    }
    if (awake.saver) { setScreenSaver(false); }
  }

  function awakeText() {
    if (awake.power) { return 'Screen is kept on (Tizen power API).'; }
    if (awake.saver) { return 'TV screensaver is off while this app runs.'; }
    return 'This TV did not allow the app to turn its screensaver off.';
  }

  /* ------------------------------------------------------------------ *
   * Clock
   * ------------------------------------------------------------------ */

  var clockNode = $('clock');
  var clockBody = clockNode.querySelector('.clock-body');
  var clockPane = new Glass.Pane(clockNode);
  var clockText = '';
  var clockSize = '';
  var shiftStep = 0;
  /* Small loop of offsets (px at 1080p) so no pixel shows the same edge for days. */
  var SHIFTS = [[0, 0], [6, 3], [10, 8], [5, 12], [-2, 9], [-8, 5], [-10, -2], [-5, -8], [2, -10], [7, -5]];

  /* The TV's own clock is preferred: Date can ignore the TV's time zone setting. */
  function now() {
    var d;
    try { d = window.tizen.time.getCurrentDateTime(); } catch (e) { d = null; }
    if (!d) { d = new Date(); }
    return {
      hour: d.getHours(), minute: d.getMinutes(), second: d.getSeconds(),
      weekday: d.getDay(), day: d.getDate(), month: d.getMonth(), year: d.getFullYear()
    };
  }

  /* Fixed-width digit cells (slightly tightened) keep the time from wobbling as digits change. */
  function digits(text) {
    var html = '';
    var i, ch;
    for (i = 0; i < text.length; i++) {
      ch = text.charAt(i);
      html += ch === ':' ? '<i>:</i>' : '<b>' + ch + '</b>';
    }
    return html;
  }

  function setDigitWidth() {
    var ctx = document.createElement('canvas').getContext('2d');
    var widest = 0;
    var sheet = $('digit-width') || document.head.appendChild(el('style'));
    var i;
    ctx.font = '500 100px ' + window.getComputedStyle(document.body).fontFamily;
    for (i = 0; i < 10; i++) { widest = Math.max(widest, ctx.measureText(String(i)).width); }
    sheet.id = 'digit-width';
    sheet.textContent = '#hm b, #sec b { width: ' + (widest * 0.0094).toFixed(3) + 'em; }';
  }

  function writeClock() {
    var n = now();
    var hour = settings.hour24 ? pad(n.hour) : String(n.hour % 12 || 12);
    var ampm = settings.hour24 ? '' : (n.hour < 12 ? 'AM' : 'PM');
    var sec = settings.seconds ? pad(n.second) : '';
    var date = settings.date ? DATE_FORMATS[settings.dateFormat](n) : '';
    var text = [hour, n.minute, ampm, sec, date].join('|');
    var size;
    if (text === clockText) { return; }
    clockText = text;
    $('hm').innerHTML = digits(hour + ':' + pad(n.minute));
    $('ampm').textContent = ampm;
    $('sec').innerHTML = digits(sec);
    $('sec').style.display = sec ? '' : 'none';
    $('side').className = !ampm && !sec ? 'none' : (!ampm ? '' : (sec ? 'both' : 'only-ampm'));
    $('date').textContent = date;
    $('date').className = date ? '' : 'none';
    size = clockNode.offsetWidth + 'x' + clockNode.offsetHeight;
    if (size !== clockSize) { layoutClock(); }
  }

  function tick() {
    if (settings.clock) { writeClock(); }
    setTimeout(tick, 1000 - (Date.now() % 1000) + 15);
  }

  function clockGlass() {
    return {
      kind: 'clear', light: settings.color === '#10131c', maxLuma: 118, lift: 0.07,
      radius: parseFloat(clockBody.style.fontSize) * 0.36,
      bezel: 54 * unit, bend: 150 * unit, line: 2 * unit, budget: 60000
    };
  }

  function layoutClock() {
    var col = settings.position % 3;
    var row = Math.floor(settings.position / 3);
    var left = 96 * unit;
    var right = stageW - left;
    var top = 60 * unit;
    var bottom = stageH - top;
    var size = settings.size * unit;
    var shift = settings.shift ? SHIFTS[shiftStep] : SHIFTS[0];
    var ink = settings.color === '#10131c';
    var w, h, x, y;

    clockNode.className = 'pane ' + ['l', 'c', 'r'][col] +
      (settings.glass ? ' glass' : ' bare') +
      (settings.shadow ? ' shadow' : '') + (ink ? ' ink' : '') +
      (settings.clock && fontsReady ? ' on' : '');
    if (!settings.clock) { return; }

    /* While Settings is open the clock previews in the free part of the screen. */
    if (panelOpen) { right = settingsNode.offsetLeft - 48 * unit; }

    clockNode.style.color = settings.color;
    clockBody.style.fontSize = size + 'px';
    w = clockNode.offsetWidth;
    if (w > right - left) {
      clockBody.style.fontSize = (size * (right - left) / w) + 'px';
      w = clockNode.offsetWidth;
    }
    h = clockNode.offsetHeight;
    clockSize = w + 'x' + h;
    x = col === 0 ? left : (col === 2 ? right - w : (left + right - w) / 2);
    y = row === 0 ? top : (row === 2 ? bottom - h : (stageH - h) / 2);
    clockNode.style.left = Math.round(x + shift[0] * unit) + 'px';
    clockNode.style.top = Math.round(y + shift[1] * unit) + 'px';
    clockNode.style.borderRadius = Math.min(clockGlass().radius, h / 2) + 'px';
    paintClock(0);
  }

  function paintClock(fadeMs) {
    if (settings.clock && settings.glass) {
      clockPane.paint(backdrop, rectOf(clockNode), clockGlass(), fadeMs);
    }
  }

  function shiftClock() {
    shiftStep = (shiftStep + 1) % SHIFTS.length;
    if (settings.shift && settings.clock) { layoutClock(); }
  }

  /* ------------------------------------------------------------------ *
   * Slideshow
   * ------------------------------------------------------------------ */

  var wallpaper = $('wallpaper');
  var backdrop;            /* glass samples of the wallpaper on screen */
  var current = -1;
  var shownImage = null;
  var busy = false;
  var slideTimer = 0;
  var bad = {};            /* images that failed to load */
  var bag = [];            /* shuffled images still to come */
  var past = [];           /* shown before, for Left in shuffle mode */
  var planned = -1;        /* the image after this one */
  var prepared = null;     /* ...and its loaded slide */

  /* done(slide) or done(null). TizenBrew answers a missing file with status 200
     and a text body, so failure shows up as an image decode error. */
  function loadSlide(index, done) {
    var img = new Image();
    var timer;
    function finish(ok) {
      clearTimeout(timer);
      img.onload = img.onerror = null;
      if (!ok) {
        bad[index] = true;
        done(null);
        return;
      }
      done({ index: index, image: img, backdrop: new Glass.Backdrop(img, stageW, stageH) });
    }
    img.onload = function () { finish(img.naturalWidth > 0); };
    img.onerror = function () { finish(false); };
    timer = setTimeout(function () { finish(false); }, LOAD_TIMEOUT_MS);
    img.src = fileUrl('images', images[index]);
  }

  function shuffled(list) {
    var i, j, t;
    for (i = list.length - 1; i > 0; i--) {
      j = Math.floor(Math.random() * (i + 1));
      t = list[i];
      list[i] = list[j];
      list[j] = t;
    }
    return list;
  }

  function step(from, dir) {
    var n = images.length;
    var k, i;
    for (k = 1; k < n; k++) {
      i = (from + dir * k + n * k) % n;
      if (!bad[i]) { return i; }
    }
    return -1;
  }

  function planNext() {
    var i;
    if (!settings.shuffle) { return step(current, 1); }
    while (bag.length) {
      i = bag.pop();
      if (i !== current && !bad[i]) { return i; }
    }
    bag = shuffled(images.map(function (name, k) { return k; }).filter(function (k) {
      return k !== current && !bad[k];
    }));
    return bag.length ? bag.pop() : -1;
  }

  /* Windows-style start: one step past the image that was on screen last time. */
  function firstIndex() {
    var last = load('last') || {};
    var at = images.indexOf(last.name);
    var i;
    if (at === -1) { at = typeof last.index === 'number' ? last.index : -1; }
    if (at >= images.length) { at = -1; }
    if (settings.shuffle && images.length > 1) {
      do { i = Math.floor(Math.random() * images.length); } while (i === at);
      return i;
    }
    return (at + 1) % images.length;
  }

  function remember(index) { save('last', { index: index, name: images[index] }); }

  function prepareNext() {
    var index = planNext();
    planned = index;
    prepared = null;
    if (index === -1) { return; }
    loadSlide(index, function (slide) {
      if (planned !== index) { return; }
      if (!slide) { prepareNext(); return; }
      /* Blur now, while nothing moves, so the crossfade itself stays smooth. */
      slide.backdrop.map('clear');
      prepared = slide;
    });
  }

  function schedule() {
    clearTimeout(slideTimer);
    if (settings.interval && images.length > 1) {
      slideTimer = setTimeout(function () {
        /* Wait for a slow download instead of cutting to an empty screen. */
        if (prepared || planned === -1) { goNext(); } else { retrySoon(goNext); }
      }, settings.interval * 1000);
    }
  }

  function retrySoon(fn) {
    clearTimeout(slideTimer);
    slideTimer = setTimeout(function () {
      if (prepared || planned === -1) { fn(); } else { retrySoon(fn); }
    }, 1000);
  }

  function display(slide) {
    var old = shownImage;
    var img = slide.image;
    current = slide.index;
    remember(current);
    shownImage = img;
    backdrop = slide.backdrop;
    busy = true;
    wallpaper.appendChild(img);
    img.getBoundingClientRect();
    img.style.transition = 'opacity ' + FADE_MS + 'ms ease-in-out';
    img.style.opacity = 1;
    paintClock(FADE_MS);
    if (panelOpen) { paintSettings(FADE_MS); }
    if (toastOn) { paintToast(FADE_MS); }
    setTimeout(function () {
      if (old && old.parentNode) { old.parentNode.removeChild(old); }
      busy = false;
      prepareNext();
    }, FADE_MS + 100);
    schedule();
  }

  function showIndex(index) {
    busy = true;
    loadSlide(index, function (slide) {
      busy = false;
      if (slide) { display(slide); } else { recover(); }
    });
  }

  /* An image failed: try another one, or wait and start over if none load. */
  function recover() {
    var index = planNext();
    if (index !== -1) {
      showIndex(index);
      return;
    }
    clearTimeout(slideTimer);
    slideTimer = setTimeout(function () {
      bad = {};
      if (current === -1) { showIndex(firstIndex()); } else { prepareNext(); schedule(); }
    }, RETRY_MS);
  }

  function goNext() {
    var slide = prepared;
    if (busy || images.length < 2) { return; }
    if (planned === -1) { recover(); return; }
    past.push(current);
    if (past.length > 50) { past.shift(); }
    if (slide) {
      planned = -1;
      prepared = null;
      display(slide);
    } else {
      showIndex(planned);
      planned = -1;
    }
  }

  function goPrevious() {
    var index;
    if (busy || images.length < 2) { return; }
    index = settings.shuffle && past.length ? past.pop() : step(current, -1);
    if (index === -1 || bad[index]) { return; }
    planned = -1;
    prepared = null;
    showIndex(index);
  }

  /* ------------------------------------------------------------------ *
   * Music: songs play one after another, starting from a random one.
   * A plain <audio> streams through TizenBrew's proxy, which cannot seek,
   * so each song is loaded afresh rather than looped.
   * ------------------------------------------------------------------ */

  var MUSIC_FADE_MS = 1500;
  var MUSIC_STALL_MS = 30000;
  var audio = null;
  var song = -1;
  var songTimer = 0;
  var fadeTimer = 0;
  var songErrors = 0;       /* in a row */
  var musicBlocked = false; /* the browser wants a key press first */
  var leaving = false;
  var progress = { at: 0, since: 0 };

  /* Hearing is not linear: this makes the steps sound even. */
  function targetVolume() { return Math.pow(settings.volume / 100, 1.5); }

  function musicWanted() { return musicOn() && !document.hidden && !leaving; }

  function fadeTo(level, ms, done) {
    var from = audio.volume;
    var began = Date.now();
    clearInterval(fadeTimer);
    fadeTimer = setInterval(function () {
      var t = Math.min(1, (Date.now() - began) / ms);
      audio.volume = Math.max(0, Math.min(1, from + (level - from) * t));
      if (t === 1) {
        clearInterval(fadeTimer);
        if (done) { done(); }
      }
    }, 50);
  }

  function setBlocked(blocked) {
    musicBlocked = blocked;
    updateStatus();
  }

  /* play() returns nothing before Chromium 50 and a promise after it. */
  function playAudio() {
    var result;
    progress = { at: -1, since: Date.now() };
    try { result = audio.play(); } catch (e) { return; }
    if (result && result.then) {
      result.then(function () { setBlocked(false); }, function (e) {
        if (e && e.name === 'NotAllowedError') { setBlocked(true); }
      });
    }
  }

  function playSong(index) {
    clearTimeout(songTimer);
    song = index % songs.length;
    audio.src = fileUrl('music', songs[song]);
    if (musicWanted()) { playAudio(); }
  }

  function songFailed() {
    songErrors++;
    updateStatus();
    clearTimeout(songTimer);
    /* Skip a broken song at once, but wait when none of them load. */
    songTimer = setTimeout(function () { playSong(song + 1); },
      songErrors < songs.length ? 1000 : RETRY_MS);
  }

  function startMusic() {
    if (!musicWanted()) { return; }
    if (!audio) {
      audio = new Audio();
      audio.volume = 0;
      audio.addEventListener('ended', function () { playSong(song + 1); });
      audio.addEventListener('error', songFailed);
      audio.addEventListener('playing', function () {
        songErrors = 0;
        setBlocked(false);
      });
      playSong(Math.floor(Math.random() * songs.length));
    } else if (audio.paused && !audio.error) {
      playAudio();
    }
    fadeTo(targetVolume(), MUSIC_FADE_MS);
  }

  function stopMusic(ms) {
    if (!audio) { return; }
    if (ms) {
      fadeTo(0, ms, function () { audio.pause(); });
    } else {
      clearInterval(fadeTimer);
      audio.volume = 0;
      audio.pause();
    }
  }

  /* A dropped connection can leave a song waiting forever: move on. */
  function watchMusic() {
    if (!audio || !musicWanted() || audio.paused || audio.error ||
        audio.currentTime !== progress.at) {
      progress = { at: audio ? audio.currentTime : 0, since: Date.now() };
    } else if (Date.now() - progress.since > MUSIC_STALL_MS) {
      songFailed();
    }
  }

  function musicText() {
    if (!musicOn()) { return ''; }
    if (songErrors) { return ' The music could not be loaded.'; }
    if (musicBlocked) { return ' Press any key to start the music.'; }
    return '';
  }

  /* ------------------------------------------------------------------ *
   * Toast
   * ------------------------------------------------------------------ */

  var toastNode = $('toast');
  var toastPane = new Glass.Pane(toastNode);
  var toastOn = false;
  var toastTimer = 0;

  function paintToast(fadeMs) {
    toastPane.paint(backdrop, rectOf(toastNode), {
      kind: 'clear', light: false, maxLuma: 95, lift: 0.07, radius: toastNode.offsetHeight / 2,
      bezel: 28 * unit, bend: 60 * unit, line: 2 * unit, budget: 30000
    }, fadeMs);
  }

  /* parts: strings or [key name, meaning] pairs */
  function toast(parts, ms) {
    var body = toastNode.querySelector('.toast-body');
    var clockLow = settings.clock && settings.position > 5;
    empty(body);
    parts.forEach(function (part) {
      var span = el('span', '', typeof part === 'string' ? part : '');
      if (typeof part !== 'string') {
        if (part[0] === 'Green') { span.appendChild(el('i', 'dot')); }
        span.appendChild(el('b', '', part[0]));
        span.appendChild(document.createTextNode(part[1]));
      }
      body.appendChild(span);
    });
    toastNode.style.left = Math.round((stageW - toastNode.offsetWidth) / 2) + 'px';
    toastNode.style.top = Math.round(clockLow ? 60 * unit :
      stageH - 60 * unit - toastNode.offsetHeight) + 'px';
    paintToast(0);
    toastOn = true;
    toastNode.className = 'pane on';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, ms);
  }

  function hideToast() {
    clearTimeout(toastTimer);
    toastOn = false;
    toastNode.className = 'pane';
  }

  function showHints() {
    toast([['Green', 'Settings'], ['Left / Right', 'Change wallpaper'], ['Back', 'Exit']], 7000);
  }

  /* ------------------------------------------------------------------ *
   * Settings screen
   * ------------------------------------------------------------------ */

  var settingsNode = $('settings');
  var settingsPane = new Glass.Pane(settingsNode);
  var track = settingsNode.querySelector('.track');
  var focusNode = $('focus');
  var statusNode = el('p', 'status');
  var panelOpen = false;
  var focused = 0;           /* index into `items` */
  var items = [];            /* focusable rows */
  var placing = false;       /* arrows move the clock on the 3 x 3 map */
  var resetArmed = false;

  function paintSettings(fadeMs) {
    settingsPane.paint(backdrop, rectOf(settingsNode), {
      kind: 'frosted', light: false, maxLuma: 72, lift: 0.06, radius: 56 * unit,
      bezel: 46 * unit, bend: 120 * unit, line: 2 * unit, budget: 90000
    }, fadeMs);
  }

  function buildSettings() {
    ROWS.forEach(function (row) {
      var node, i, dot;
      if (row.section) {
        track.appendChild(el('h2', '', row.section));
        return;
      }
      node = el('div', 'row' + (row.type === 'position' ? ' tall' : ''));
      row.node = node;
      row.labelNode = node.appendChild(el('span', '', row.label));
      row.valueNode = node.appendChild(el('div', 'value'));
      if (row.type === 'toggle') {
        row.switchNode = row.valueNode.appendChild(el('div', 'switch'));
      } else if (row.type === 'choice') {
        row.valueNode.appendChild(el('i', 'arrow left'));
        if (row.swatch) { row.swatchNode = row.valueNode.appendChild(el('i', 'swatch')); }
        row.textNode = row.valueNode.appendChild(el('span'));
        row.valueNode.appendChild(el('i', 'arrow right'));
      } else if (row.type === 'position') {
        row.mapNode = row.valueNode.appendChild(el('div', 'map'));
        for (i = 0; i < 9; i++) {
          dot = row.mapNode.appendChild(el('i'));
          dot.style.left = [16, 50, 84][i % 3] + '%';
          dot.style.top = [20, 50, 80][Math.floor(i / 3)] + '%';
        }
      }
      track.appendChild(node);
      items.push(row);
    });
    track.appendChild(statusNode);
  }

  function updateStatus() {
    var n = images.length;
    statusNode.textContent = n + (n === 1 ? ' wallpaper. ' : ' wallpapers. ') + awakeText() +
      musicText();
  }

  function isEnabled(row) { return !row.enabled || row.enabled(); }

  function helpText(row) {
    if (placing) { return 'Arrows move the clock. Enter when done.'; }
    if (row.type === 'toggle') { return 'Enter turns this on or off. Back closes.'; }
    if (row.type === 'position') { return 'Enter to move the clock with the arrows.'; }
    if (row.type === 'action') { return 'Enter resets. Back closes.'; }
    return 'Left and Right change this. Back closes.';
  }

  function renderSettings() {
    var list = track.parentNode;
    var date = now();
    var row, scroll, max;

    items.forEach(function (item, i) {
      var value = settings[item.key];
      var option, dots, k;
      item.node.className = 'row' + (item.type === 'position' ? ' tall' : '') +
        (isEnabled(item) ? '' : ' off') + (i === focused ? ' focused' : '');
      if (item.type === 'toggle') {
        item.switchNode.className = 'switch' + (value ? ' on' : '');
      } else if (item.type === 'choice') {
        option = item.options[optionIndex(item, value)];
        item.textNode.textContent = option[1] || DATE_FORMATS[option[0]](date);
        if (item.swatch) { item.swatchNode.style.backgroundColor = value; }
      } else if (item.type === 'position') {
        item.mapNode.className = 'map' + (placing ? ' active' : '');
        dots = item.mapNode.children;
        for (k = 0; k < 9; k++) { dots[k].className = k === value ? 'on' : ''; }
      } else {
        item.labelNode.textContent = resetArmed ? 'Press Enter again to reset' : item.label;
      }
    });

    row = items[focused];
    focusNode.style.height = row.node.offsetHeight + 'px';
    focusNode.style.transform = 'translate3d(0,' + row.node.offsetTop + 'px,0)';
    max = Math.max(0, track.offsetHeight - list.offsetHeight);
    scroll = row.node.offsetTop + row.node.offsetHeight / 2 - list.offsetHeight / 2;
    /* The last row brings the status line below it into view. */
    scroll = focused === items.length - 1 ? max : Math.max(0, Math.min(max, scroll));
    track.style.transform = 'translate3d(0,' + (-Math.round(scroll)) + 'px,0)';
    $('help').textContent = helpText(row);
  }

  function openSettings() {
    hideToast();
    panelOpen = true;
    focused = 0;
    placing = false;
    resetArmed = false;
    paintSettings(0);
    renderSettings();
    settingsNode.className = 'pane on';
    layoutClock();
  }

  function closeSettings() {
    panelOpen = false;
    placing = false;
    settingsNode.className = 'pane';
    layoutClock();
  }

  function applySetting(key) {
    save('settings', settings);
    if (key === 'music') {
      if (settings.music) { startMusic(); } else { stopMusic(600); }
      updateStatus();
    } else if (key === 'volume') {
      if (audio && musicWanted()) { fadeTo(targetVolume(), 200); }
    } else if (key === 'interval') {
      if (!busy) { schedule(); }
    } else if (key === 'shuffle') {
      bag = [];
      past = [];
      if (!busy) { prepareNext(); }
    } else {
      clockText = '';
      writeClock();
      layoutClock();
    }
    renderSettings();
  }

  function changeValue(row, dir) {
    var i;
    if (row.type === 'toggle') {
      settings[row.key] = !settings[row.key];
    } else if (row.type === 'choice') {
      i = optionIndex(row, settings[row.key]) + dir;
      if (row.stops && (i < 0 || i >= row.options.length)) { return; }
      settings[row.key] = row.options[(i + row.options.length) % row.options.length][0];
    } else if (row.type === 'position') {
      settings.position = (settings.position + dir + 9) % 9;
    } else {
      return;
    }
    applySetting(row.key);
  }

  function resetSettings() {
    Object.keys(DEFAULTS).forEach(function (key) { settings[key] = DEFAULTS[key]; });
    resetArmed = false;
    applySetting('interval');
    applySetting('shuffle');
    applySetting('music');
    applySetting('clock');
  }

  function moveFocus(dir) {
    var i = focused + dir;
    while (i >= 0 && i < items.length && !isEnabled(items[i])) { i += dir; }
    if (i >= 0 && i < items.length) { focused = i; }
    resetArmed = false;
    renderSettings();
  }

  function placeClock(code) {
    var col = settings.position % 3;
    var row = Math.floor(settings.position / 3);
    if (code === KEY.LEFT) { col = Math.max(0, col - 1); }
    if (code === KEY.RIGHT) { col = Math.min(2, col + 1); }
    if (code === KEY.UP) { row = Math.max(0, row - 1); }
    if (code === KEY.DOWN) { row = Math.min(2, row + 1); }
    settings.position = row * 3 + col;
    applySetting('position');
  }

  function settingsKey(code) {
    var row = items[focused];
    if (code === KEY.GREEN) {
      closeSettings();
    } else if (placing) {
      if (code === KEY.ENTER || code === KEY.BACK) {
        placing = false;
        renderSettings();
      } else {
        placeClock(code);
      }
    } else if (code === KEY.BACK) {
      closeSettings();
    } else if (code === KEY.UP) {
      moveFocus(-1);
    } else if (code === KEY.DOWN) {
      moveFocus(1);
    } else if (code === KEY.LEFT) {
      changeValue(row, -1);
    } else if (code === KEY.RIGHT) {
      changeValue(row, 1);
    } else if (code === KEY.ENTER) {
      if (row.type === 'position') {
        placing = true;
        renderSettings();
      } else if (row.type !== 'action') {
        changeValue(row, 1);
      } else if (resetArmed) {
        resetSettings();
      } else {
        resetArmed = true;
        renderSettings();
      }
    }
  }

  /* ------------------------------------------------------------------ *
   * Remote control
   * ------------------------------------------------------------------ */

  var lastBack = 0;

  /* Back to TizenBrew if we came from it, otherwise close the TV app. */
  function exitApp() {
    leaving = true;
    stopMusic(0);
    releaseAwake();
    function quit() {
      try { window.tizen.application.getCurrentApplication().exit(); } catch (e) { /* desktop */ }
    }
    if (history.length > 1) {
      history.back();
      setTimeout(quit, 3000);
    } else {
      quit();
    }
  }

  function wallpaperKey(code) {
    if (code === KEY.GREEN) {
      openSettings();
    } else if (code === KEY.LEFT) {
      goPrevious();
    } else if (code === KEY.RIGHT) {
      goNext();
    } else if (code === KEY.BACK) {
      if (Date.now() - lastBack < EXIT_WINDOW_MS) {
        exitApp();
      } else {
        lastBack = Date.now();
        toast(['Press Back again to exit'], EXIT_WINDOW_MS);
      }
    } else {
      showHints();
    }
  }

  function onKey(e) {
    var code = e.keyCode;
    if (code === KEY.ESC) { code = KEY.BACK; }
    if (code === KEY.G) { code = KEY.GREEN; }
    if ([KEY.LEFT, KEY.UP, KEY.RIGHT, KEY.DOWN, KEY.ENTER, KEY.BACK, KEY.GREEN].indexOf(code) === -1) {
      return;
    }
    e.preventDefault();
    if (musicBlocked) { startMusic(); }
    if (panelOpen) { settingsKey(code); } else { wallpaperKey(code); }
  }

  /* TizenBrew registers the keys in package.json; this covers other launchers. */
  function registerKeys() {
    try { window.tizen.tvinputdevice.registerKey('ColorF1Green'); } catch (e) { /* not a TV */ }
  }

  /* ------------------------------------------------------------------ *
   * Start
   * ------------------------------------------------------------------ */

  var fontsReady = false;

  function onFonts() {
    if (fontsReady) { return; }
    fontsReady = true;
    setDigitWidth();
    clockText = '';
    if (settings.clock) { writeClock(); }
    layoutClock();
    showHints();
  }

  function start() {
    var index;
    measureStage();
    backdrop = new Glass.Backdrop(null, stageW, stageH);
    buildSettings();
    registerKeys();
    keepAwake();
    /* webapis.js arrives asynchronously, so ask again once it has loaded. */
    window.addEventListener('load', keepAwake);

    document.addEventListener('keydown', onKey);
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) {
        stopMusic(0);
        releaseAwake();
      } else {
        keepAwake();
        startMusic();
      }
    });
    window.addEventListener('pagehide', function () {
      leaving = true;
      stopMusic(0);
      releaseAwake();
    });
    window.addEventListener('resize', function () {
      measureStage();
      backdrop = new Glass.Backdrop(shownImage, stageW, stageH);
      layoutClock();
      if (panelOpen) { paintSettings(0); renderSettings(); }
    });

    if (document.fonts && document.fonts.load) {
      document.fonts.load('500 100px Figtree').then(onFonts, onFonts);
      document.fonts.load('600 100px Figtree');
    }
    setTimeout(onFonts, 2500);
    tick();
    setInterval(shiftClock, SHIFT_MS);
    startMusic();
    setInterval(watchMusic, 5000);

    if (images.length) {
      index = firstIndex();
      remember(index);
      showIndex(index);
    }
  }

  start();
}());
