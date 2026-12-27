/* Small static server for trying the app in a desktop browser: npm start
   It also starts the upload service, as TizenBrew does on the TV. */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');

require('../service.js');

const root = path.join(__dirname, '..');
const port = Number(process.env.PORT) || 8080;
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.png': 'image/png', '.mp3': 'audio/mpeg', '.woff2': 'font/woff2'
};

http.createServer((req, res) => {
  let file;
  try {
    file = path.normalize(path.join(root, decodeURIComponent(req.url.split('?')[0])));
  } catch (e) {
    file = '';
  }
  if (file.indexOf(root + path.sep) !== 0) { res.writeHead(404); res.end(); return; }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); res.end('Not found'); return; }
    res.writeHead(200, { 'Content-Type': types[path.extname(file).toLowerCase()] || 'application/octet-stream' });
    res.end(data);
  });
}).listen(port, '127.0.0.1', () => {
  console.log(`http://127.0.0.1:${port}/app/index.html`);
});
