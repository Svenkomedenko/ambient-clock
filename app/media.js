/*
 * Talks to service.js on this TV (ES5). Knows the music and pictures the user
 * added, and draws the QR code that brings a phone to the upload page.
 */
(function (global) {
  'use strict';

  var BASE = 'http://127.0.0.1:8977';
  var POLL_MS = 3000;
  var START_POLL_MS = 1000;
  var START_POLLS = 20;

  var media = {
    online: false,          /* the service has answered */
    failed: false,          /* it did not answer for a while */
    storage: false,         /* it may write files */
    changes: 0,             /* how often the lists have changed */
    address: '',            /* what the phone opens, without http:// */
    songs: [], pictures: []
  };
  var changed = function () { /* set by start */ };
  var misses = 0;
  var revision = null;

  function request(method, path, body, done) {
    var xhr = new XMLHttpRequest();
    xhr.open(method, path);
    xhr.timeout = path.indexOf('/tv/link') === -1 ? 5000 : 180000;
    xhr.onload = function () {
      var value = null;
      if (xhr.status === 200) {
        try { value = JSON.parse(xhr.responseText); } catch (e) { value = xhr.responseText; }
      }
      done(value);
    };
    xhr.onerror = xhr.ontimeout = function () { done(null); };
    xhr.send(body);
  }

  function items(list) {
    return list.map(function (item) {
      return { key: item.id, name: item.name, url: item.link || BASE + '/file/' + item.id + '.' + item.ext, cors: !item.link };
    });
  }

  function sendPhonePage() {
    request('GET', 'phone.html', null, function (html) {
      /* TizenBrew answers a missing file with a text, not an error. */
      if (/<html/.test(html)) { request('POST', BASE + '/tv/page', html, function () { /* asked again if it failed */ }); }
    });
  }

  function poll() {
    request('GET', BASE + '/tv/state', null, function (state) {
      var before = [media.online, media.failed, media.address, revision].join('|');
      var songs = media.songs;
      var pictures = media.pictures;
      if (state && state.api) {
        misses = 0;
        media.online = true;
        media.failed = false;
        media.storage = state.storage;
        media.address = state.address ? state.address + '/' + state.token : '';
        if (state.revision !== revision) {
          revision = state.revision;
          media.changes++;
          media.songs = items(state.songs);
          media.pictures = items(state.pictures);
        }
        if (!state.page) { sendPhonePage(); }
      } else {
        misses++;
        /* The service needs a moment to start. After that, playing goes on from memory. */
        media.failed = misses >= START_POLLS;
      }
      setTimeout(poll, media.online || media.failed ? POLL_MS : START_POLL_MS);
      if ([media.online, media.failed, media.address, revision].join('|') !== before) { changed(songs, pictures); }
    });
  }

  media.start = function (onChange) {
    changed = onChange;
    sendPhonePage();
    poll();
  };

  /* done(error message or null, number added) */
  media.addLink = function (text, done) {
    request('POST', BASE + '/tv/link', text, function (result) {
      if (result) { done(result.error, result.added); } else { done('The address could not be added.', 0); }
    });
  };

  media.clear = function (kind) {
    request('POST', BASE + '/tv/clear/' + kind, '', function () { /* the next poll shows it */ });
  };

  /* Whole pixels per module keep the code sharp enough to scan from the sofa. */
  media.drawCode = function (canvas, text, size) {
    var code = global.qrcode(0, 'M');
    var ctx = canvas.getContext('2d');
    var count, cell, edge, row, col;
    code.addData(text);
    code.make();
    count = code.getModuleCount();
    cell = Math.max(1, Math.floor(size / (count + 8)));
    canvas.width = canvas.height = size;
    edge = Math.floor((size - cell * count) / 2);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = '#000';
    for (row = 0; row < count; row++) {
      for (col = 0; col < count; col++) {
        if (code.isDark(row, col)) { ctx.fillRect(edge + col * cell, edge + row * cell, cell, cell); }
      }
    }
  };

  global.Media = media;
}(window));
