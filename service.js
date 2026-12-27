/*
 * Ambient Clock upload service. TizenBrew runs it with Node.js on the TV
 * ("serviceFile" in package.json) and keeps it running after the app closes.
 *
 * A phone on the same Wi-Fi scans the QR code in the app and sends music and
 * pictures straight to the TV. Nothing goes through the internet.
 *
 * Plain ES5 and only built-in modules: Tizen 3.0 has Node.js 4.4. An uncaught
 * error here would take TizenBrew down, so every stream has an error handler.
 */
(function () {
  'use strict';

  var http = require('http');
  var https = require('https');
  var url = require('url');
  var fs = require('fs');
  var path = require('path');
  var os = require('os');
  var crypto = require('crypto');

  var PORT = Number(process.env.AMBIENT_CLOCK_PORT) || 8977;
  var MB = 1024 * 1024;
  var MAX = { song: 60 * MB, picture: 15 * MB };
  var MAX_TOTAL = 400 * MB;
  var MAX_ITEMS = 300;
  var OPEN_MS = 20000;        /* phones are let in while the app is on screen */
  var LINK_TIMEOUT_MS = 20000;

  var MIME = {
    jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', mp3: 'audio/mpeg',
    m4a: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', wav: 'audio/wav', flac: 'audio/flac'
  };

  /* ---------- storage ---------- */

  function findFolder() {
    var places = [process.env.AMBIENT_CLOCK_DIR, '/home/owner/share', os.tmpdir()];
    var i, folder;
    for (i = 0; i < places.length; i++) {
      if (!places[i]) { continue; }
      folder = path.join(places[i], 'ambient-clock');
      try {
        if (!fs.existsSync(folder)) { fs.mkdirSync(folder); }
        fs.writeFileSync(path.join(folder, 'test'), 'ok');
        fs.unlinkSync(path.join(folder, 'test'));
        return folder;
      } catch (e) { /* try the next place */ }
    }
    return null;
  }

  var folder = findFolder();
  var library = readLibrary();
  var revision = Date.now();
  var phonePage = null;       /* handed over by the app, so both have the same version */
  var lastSeen = 0;           /* when the app last asked for the state */

  function randomText(length) {
    /* No letters or digits that look alike: the address may be typed by hand. */
    var letters = 'abcdefghjkmnpqrstuvwxyz23456789';
    var bytes = crypto.randomBytes(length);
    var text = '';
    var i;
    for (i = 0; i < length; i++) { text += letters.charAt(bytes[i] % letters.length); }
    return text;
  }

  function fileOf(item) { return path.join(folder, item.id + '.' + item.ext); }

  function readLibrary() {
    var saved, items;
    try { saved = JSON.parse(fs.readFileSync(path.join(folder, 'library.json'), 'utf8')); } catch (e) { saved = null; }
    saved = saved || {};
    items = (Array.isArray(saved.items) ? saved.items : []).filter(function (item) {
      return item && /^[a-z0-9]+$/.test(item.id) && MAX[item.kind] &&
        (item.link ? /^https?:/i.test(item.link) : MIME[item.ext] && fs.existsSync(fileOf(item)));
    });
    return { token: /^[a-z0-9]{6}$/.test(saved.token) ? saved.token : randomText(6), items: items };
  }

  /* Removes what an interrupted upload left behind. */
  function tidy() {
    var known = library.items.map(function (item) { return item.id + '.' + item.ext; }).concat('library.json');
    fs.readdirSync(folder).forEach(function (name) {
      if (known.indexOf(name) === -1) { fs.unlinkSync(path.join(folder, name)); }
    });
  }

  function saveLibrary() {
    var file = path.join(folder, 'library.json');
    revision++;
    fs.writeFileSync(file + '.new', JSON.stringify(library));
    fs.renameSync(file + '.new', file);
  }

  function usedBytes() {
    return library.items.reduce(function (sum, item) { return sum + (item.size || 0); }, 0);
  }

  function cleanName(text, fallback) {
    text = String(text || '').replace(/[\x00-\x1f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
    return text || fallback;
  }

  function addItem(item) {
    library.items.push(item);
    try {
      saveLibrary();
      return true;
    } catch (e) {
      library.items.pop();
      return false;
    }
  }

  function removeItems(test) {
    var gone = library.items.filter(test);
    if (!gone.length) { return; }
    library.items = library.items.filter(function (item) { return gone.indexOf(item) === -1; });
    try { saveLibrary(); } catch (e) { /* the files go anyway */ }
    gone.forEach(function (item) {
      if (!item.link) { fs.unlink(fileOf(item), function () { /* already gone */ }); }
    });
  }

  /* The first bytes decide the type, whatever the name says. */
  function sniff(b) {
    var text = b.toString('binary', 0, 16);
    if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) { return 'jpg'; }
    if (text.slice(1, 4) === 'PNG') { return 'png'; }
    if (text.slice(0, 4) === 'RIFF') {
      return { WEBP: 'webp', WAVE: 'wav' }[text.slice(8, 12)] || null;
    }
    if (text.slice(0, 3) === 'ID3') { return 'mp3'; }
    if (text.slice(4, 8) === 'ftyp') { return /^(M4A|M4B|mp4|isom|iso2|dash|MSNV)/.test(text.slice(8, 12)) ? 'm4a' : null; }
    if (text.slice(0, 4) === 'OggS') { return 'ogg'; }
    if (text.slice(0, 4) === 'fLaC') { return 'flac'; }
    if (b[0] === 0xff && (b[1] & 0xf6) === 0xf0) { return 'aac'; }
    if (b[0] === 0xff && (b[1] & 0xe0) === 0xe0) { return 'mp3'; }
    return null;
  }

  function kindOf(ext) { return /^image/.test(MIME[ext] || '') ? 'picture' : (MIME[ext] ? 'song' : null); }

  /* Node.js 4 also says "aborted" when everything has arrived but is not read yet. */
  function onLost(stream, lost) {
    stream.on('aborted', function () { if (!stream.complete) { lost(); } });
  }

  /* Stores a stream as a new item. kind may be null: then the content decides. */
  function store(stream, kind, name, done) {
    var id = Date.now().toString(36) + randomText(4);
    var part = path.join(folder || '', id + '.part');
    var head = [];
    var size = 0;
    var room = MAX_TOTAL - usedBytes();
    var ext = null;
    var out = null;
    var over = false;

    function fail(message) {
      if (over) { return; }
      over = true;
      if (out) { out.end(); }
      fs.unlink(part, function () { /* may not exist */ });
      stream.resume();
      done(message);
    }

    function begin(first) {
      var found;
      ext = sniff(first);
      found = kindOf(ext);
      if (!found || (kind && found !== kind)) {
        fail(kind === 'picture' ? 'This is not a JPG, PNG or WebP picture.' :
          (kind === 'song' ? 'This is not music the TV can play. Use MP3 or M4A.' : 'The TV cannot use this kind of file.'));
        return;
      }
      kind = found;
      out = fs.createWriteStream(part);
      out.on('error', function () { fail('The TV has no room left.'); });
      out.on('drain', function () { stream.resume(); });
      out.write(first);
    }

    if (!folder) { fail('The TV does not let the app store files.'); return; }
    if (library.items.length >= MAX_ITEMS) { fail('There are already ' + MAX_ITEMS + ' items. Remove some first.'); return; }

    stream.on('data', function (chunk) {
      if (over) { return; }
      size += chunk.length;
      if (out) {
        if (out.write(chunk) === false) { stream.pause(); }
      } else {
        head.push(chunk);
        if (size >= 16) { begin(Buffer.concat(head)); }
      }
      if (!over && kind && size > MAX[kind]) { fail('Too large: the limit is ' + MAX[kind] / MB + ' MB.'); }
      if (!over && size > room) { fail('Your files would take more than ' + MAX_TOTAL / MB + ' MB. Remove some first.'); }
    });
    onLost(stream, function () { fail('The connection was lost.'); });
    stream.on('error', function () { fail('The connection was lost.'); });
    stream.on('end', function () {
      if (over) { return; }
      if (!out) { fail('This file is empty.'); return; }
      out.end(function () {
        var item = { id: id, kind: kind, name: cleanName(name, kind === 'song' ? 'Music' : 'Picture'), ext: ext, size: size };
        if (over) { return; }
        fs.rename(part, fileOf(item), function (error) {
          if (over) { return; }
          if (error || !addItem(item)) { fail('The TV could not store this file.'); return; }
          over = true;
          done(null, item);
        });
      });
    });
  }

  /* ---------- links: a song, a radio stream, a picture, or a page with them ---------- */

  var SONG_LINK = /\.(mp3|m4a|aac|ogg|wav|flac)$/i;
  var LIST_LINK = /\.(m3u|pls)$/i;
  var PICTURE_LINK = /\.(jpe?g|png|webp)$/i;

  function pathOf(address) { return url.parse(address).pathname || '/'; }

  function nameFrom(address) {
    var name = pathOf(address).split('/').pop();
    try { name = decodeURIComponent(name); } catch (e) { /* keep it as it is */ }
    return cleanName(name.replace(/\.[a-z0-9]{2,4}$/i, '').replace(/[_+]/g, ' '), url.parse(address).hostname);
  }

  function addLinkItem(kind, address, name) {
    var known = library.items.some(function (item) { return item.link === address; });
    if (known) { return true; }
    if (!folder || library.items.length >= MAX_ITEMS) { return false; }
    return addItem({ id: Date.now().toString(36) + randomText(4), kind: kind, name: cleanName(name, 'Link'), link: address });
  }

  function readText(res, done) {
    var parts = [];
    var size = 0;
    var over = false;
    function finish() {
      if (over) { return; }
      over = true;
      done(Buffer.concat(parts).toString('utf8'));
    }
    res.on('data', function (chunk) {
      if (over) { return; }
      parts.push(chunk);
      size += chunk.length;
      if (size > 2 * MB) { finish(); res.destroy(); }
    });
    res.on('end', finish);
    onLost(res, finish);
    res.on('error', finish);
  }

  function unique(list) { return list.filter(function (x, i) { return list.indexOf(x) === i; }); }

  function linksIn(html, base) {
    var found = { songs: [], lists: [], pictures: [] };
    var link = /(?:href|src|content)\s*=\s*(?:"([^"]+)"|'([^']+)')/gi;
    var match, address, file;
    while ((match = link.exec(html))) {
      address = url.resolve(base, (match[1] || match[2]).replace(/&amp;/g, '&').trim());
      if (!/^https?:/i.test(address)) { continue; }
      file = pathOf(address);
      if (SONG_LINK.test(file)) { found.songs.push(address); }
      if (LIST_LINK.test(file)) { found.lists.push(address); }
      /* Not every <img>: those are mostly icons and small previews. */
      if (PICTURE_LINK.test(file) && !/^src/i.test(match[0])) { found.pictures.push(address); }
    }
    found.songs = unique(found.songs).slice(0, 30);
    found.lists = unique(found.lists).slice(0, 5);
    found.pictures = unique(found.pictures).slice(0, 12);
    return found;
  }

  /* done(error message or null, number of items added) */
  function addLink(address, depth, done) {
    var over = false;
    var target = url.parse(address);
    var file = target.pathname || '/';
    var request;

    function finish(error, count) {
      if (over) { return; }
      over = true;
      done(error, count || 0);
    }

    /* Old TVs do not know the certificates of some sites, but the browser may. */
    function leaveToBrowser() {
      if (over) { return; }
      if (SONG_LINK.test(file) && addLinkItem('song', address, nameFrom(address))) { finish(null, 1); return; }
      if (PICTURE_LINK.test(file) && addLinkItem('picture', address, nameFrom(address))) { finish(null, 1); return; }
      finish('This address could not be opened. Check it and try again.');
    }

    function addAll(list) {
      var count = 0;
      var problem = null;
      (function next(i) {
        if (i === list.length) {
          finish(count ? null : problem, count);
          return;
        }
        addLink(list[i], depth + 1, function (error, n) { count += n; problem = problem || error; next(i + 1); });
      }(0));
    }

    if (depth > 6 || !/^https?:$/.test(target.protocol || '') || !target.hostname ||
        /^(localhost|127\.|0\.|\[?::1)/i.test(target.hostname)) {
      finish('This is not a web address.');
      return;
    }

    try {
      request = (target.protocol === 'https:' ? https : http).get({
        protocol: target.protocol, hostname: target.hostname, port: target.port, path: target.path,
        headers: { 'User-Agent': 'Mozilla/5.0 (AmbientClock)', Accept: '*/*' }, agent: false
      }, function (res) {
        var type = String(res.headers['content-type'] || '').toLowerCase();
        var isAudio = /^(audio\/|application\/ogg)/.test(type) && !/mpegurl|scpls/.test(type);
        var isList = /mpegurl|scpls/.test(type) || LIST_LINK.test(file);
        res.on('error', leaveToBrowser);

        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          addLink(url.resolve(address, res.headers.location), depth + 1, finish);
        } else if (res.statusCode !== 200) {
          res.resume();
          finish('The website answered with error ' + res.statusCode + '.');
        } else if (isList) {
          readText(res, function (text) {
            var first = /(?:^|=)\s*(https?:\/\/\S+)/im.exec(text);
            if (/#EXT-X-/.test(text)) {
              finish(addLinkItem('song', address, nameFrom(address)) ? null : 'The TV could not store this link.', 1);
            } else if (first) {
              addLink(first[1], depth + 1, finish);
            } else {
              finish('This playlist is empty.');
            }
          });
        } else if (isAudio && (res.headers['icy-name'] || !res.headers['content-length'])) {
          /* Radio has no end, so it is played from its address. */
          res.destroy();
          finish(addLinkItem('song', address, cleanName(res.headers['icy-name'], nameFrom(address))) ?
            null : 'The TV could not store this link.', 1);
        } else if (/^text\/html|xhtml/.test(type)) {
          readText(res, function (html) {
            var found = linksIn(html, address);
            var count = 0;
            if (depth > 2 || !(found.songs.length + found.lists.length + found.pictures.length)) {
              finish('There is no music or picture on this page that the TV can use. ' +
                'YouTube and Spotify do not allow it.');
              return;
            }
            found.songs.forEach(function (song) { if (addLinkItem('song', song, nameFrom(song))) { count++; } });
            if (count) { finish(null, count); return; }
            /* Pages inside pages are not searched. */
            depth = Math.max(depth, 2);
            addAll(found.lists.length ? found.lists : found.pictures);
          });
        } else {
          store(res, null, nameFrom(address), function (error) { finish(error, error ? 0 : 1); });
        }
      });
      request.on('error', leaveToBrowser);
      request.setTimeout(LINK_TIMEOUT_MS, function () { request.abort(); });
    } catch (e) {
      leaveToBrowser();
    }
  }

  function addTypedLink(text, done) {
    text = String(text || '').trim();
    if (text && !/^[a-z]+:\/\//i.test(text)) { text = 'http://' + text; }
    /* A space is fine in a file name, but not in the name of a website. */
    if (/^[^:]*:\/\/[^\/]*\s/.test(text) || text.length > 2000) { done('This is not a web address.', 0); return; }
    /* Percent-encodes letters such as č, which old Node.js refuses in a path. */
    try { text = encodeURI(decodeURI(text)); } catch (e) { /* use it as typed */ }
    addLink(text, 0, done);
  }

  /* ---------- web server ---------- */

  function tvAddress() {
    var all = os.networkInterfaces();
    var found = [];
    Object.keys(all).forEach(function (name) {
      all[name].forEach(function (a) {
        if ((a.family === 'IPv4' || a.family === 4) && !a.internal && !/^169\.254\./.test(a.address)) {
          found.push({ address: a.address, rank: /^(eth|wlan|en|wl)/.test(name) ? 0 : 1 });
        }
      });
    });
    found.sort(function (a, b) { return a.rank - b.rank; });
    return found.length ? found[0].address + ':' + PORT : '';
  }

  function list(kind) {
    return library.items.filter(function (item) { return item.kind === kind; }).map(function (item) {
      return { id: item.id, name: item.name, ext: item.ext, link: item.link, size: item.size || 0 };
    });
  }

  function send(res, status, type, body) {
    res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    res.end(body);
  }

  function json(res, value) { send(res, 200, 'application/json; charset=utf-8', JSON.stringify(value)); }

  function answer(res) {
    return function (error, added) { json(res, { error: error || null, added: added && added.id ? 1 : added || 0 }); };
  }

  function sendFile(req, res, name) {
    var item = library.items.filter(function (i) { return !i.link && i.id + '.' + i.ext === name; })[0];
    if (!item) { send(res, 404, 'text/plain', 'Not found'); return; }
    fs.stat(fileOf(item), function (error, info) {
      var range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
      var from = 0;
      var to, stream;
      if (error) { send(res, 404, 'text/plain', 'Not found'); return; }
      to = info.size - 1;
      if (range) {
        from = Number(range[1]);
        if (range[2]) { to = Math.min(to, Number(range[2])); }
        if (from > to) { res.writeHead(416, { 'Content-Range': 'bytes */' + info.size }); res.end(); return; }
        res.setHeader('Content-Range', 'bytes ' + from + '-' + to + '/' + info.size);
      }
      res.writeHead(range ? 206 : 200, {
        'Content-Type': MIME[item.ext], 'Content-Length': to - from + 1, 'Accept-Ranges': 'bytes',
        'Cache-Control': 'max-age=31536000'
      });
      if (req.method === 'HEAD') { res.end(); return; }
      stream = fs.createReadStream(fileOf(item), { start: from, end: to });
      stream.on('error', function () { res.destroy(); });
      res.on('close', function () { stream.destroy(); });
      stream.pipe(res);
    });
  }

  /* Only the app on this TV: not the network, and not other websites open on the TV. */
  function fromApp(req) {
    var local = /^(127\.0\.0\.1|::1|::ffff:127\.0\.0\.1)$/.test(req.socket.remoteAddress || '');
    var host = /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host || '');
    var origin = req.headers.origin;
    return local && host && (!origin || /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin));
  }

  function appRequest(req, res, parts) {
    if (req.headers.origin) { res.setHeader('Access-Control-Allow-Origin', req.headers.origin); }
    if (parts[1] === 'file') {
      sendFile(req, res, parts[2]);
    } else if (parts[2] === 'state') {
      lastSeen = Date.now();
      json(res, {
        api: 1, revision: revision, page: phonePage !== null, storage: folder !== null,
        address: tvAddress(), token: library.token, songs: list('song'), pictures: list('picture')
      });
    } else if (req.method !== 'POST') {
      send(res, 404, 'text/plain', 'Not found');
    } else if (parts[2] === 'page') {
      readText(req, function (html) { phonePage = html; json(res, {}); });
    } else if (parts[2] === 'link') {
      readText(req, function (text) { addTypedLink(text, answer(res)); });
    } else if (parts[2] === 'clear' && MAX[parts[3]]) {
      req.resume();
      removeItems(function (item) { return item.kind === parts[3]; });
      json(res, {});
    } else {
      send(res, 404, 'text/plain', 'Not found');
    }
  }

  /* The picture inside the phone page, for the icon on the home screen. */
  function sendIcon(res) {
    var found = /data:image\/jpeg;base64,([A-Za-z0-9+\/=]+)/.exec(phonePage || '');
    if (!found) { send(res, 404, 'text/plain', 'Not found'); return; }
    /* Node.js 4.4 has no Buffer.from for this, newer versions warn about new Buffer. */
    send(res, 200, 'image/jpeg', Buffer.from && Buffer.from !== Uint8Array.from ?
      Buffer.from(found[1], 'base64') : new Buffer(found[1], 'base64'));
  }

  function phoneRequest(req, res, parts, query) {
    var open = Date.now() - lastSeen < OPEN_MS;
    if (!parts[2]) {
      /* The page itself waits until the app is open. */
      if (phonePage) {
        send(res, 200, 'text/html; charset=utf-8', phonePage);
      } else {
        send(res, 503, 'text/html; charset=utf-8', '<title>Ambient Clock</title>' +
          '<meta name=viewport content="width=device-width"><meta http-equiv=refresh content=3>' +
          '<body style="font:18px sans-serif;margin:2em">Open Ambient Clock on the TV. This page continues by itself.');
      }
    } else if (parts[2] === 'icon.jpg') {
      sendIcon(res);
    } else if (!open) {
      req.resume();
      json(res, { error: 'Open Ambient Clock on the TV first.', closed: true });
    } else if (parts[2] === 'list') {
      json(res, { songs: list('song'), pictures: list('picture'), used: usedBytes(), total: MAX_TOTAL, max: MAX });
    } else if (parts[2] === 'picture') {
      sendFile(req, res, parts[3]);
    } else if (req.method !== 'POST') {
      send(res, 404, 'text/plain', 'Not found');
    } else if (parts[2] === 'upload' && MAX[query.kind]) {
      store(req, query.kind, query.name, answer(res));
    } else if (parts[2] === 'link') {
      readText(req, function (text) { addTypedLink(text, answer(res)); });
    } else if (parts[2] === 'remove') {
      req.resume();
      removeItems(function (item) { return item.id === query.id; });
      json(res, {});
    } else {
      send(res, 404, 'text/plain', 'Not found');
    }
  }

  function onRequest(req, res) {
    var target = url.parse(req.url, true);
    var parts = (target.pathname || '/').split('/');
    req.on('error', function () { /* handled where the body is read */ });
    res.on('error', function () { /* the other side went away */ });
    try {
      if (parts[1] === 'tv' || parts[1] === 'file') {
        if (fromApp(req)) { appRequest(req, res, parts); } else { send(res, 403, 'text/plain', 'Forbidden'); }
      } else if (parts[1] === library.token) {
        phoneRequest(req, res, parts, target.query);
      } else {
        send(res, 404, 'text/html; charset=utf-8', '<meta name=viewport content="width=device-width">' +
          '<body style="font:18px sans-serif;margin:2em">Press the yellow button in Ambient Clock and scan the code on the TV.');
      }
    } catch (e) {
      try { send(res, 500, 'text/plain', 'Error'); } catch (e2) { res.destroy(); }
    }
  }

  var server = http.createServer(onRequest);
  server.on('clientError', function (error, socket) { if (socket && socket.destroy) { socket.destroy(); } });
  /* The port is taken when this already runs under another module address (with
     and without @main, say). Then that one is used and this one touches nothing. */
  server.on('error', function () { /* nothing else to do */ });
  server.timeout = 0;
  if (server.requestTimeout) { server.requestTimeout = 0; }
  server.listen(PORT, '0.0.0.0', function () {
    if (!folder) { return; }
    try { tidy(); saveLibrary(); } catch (e) { /* reported when something is added */ }
  });
}());
