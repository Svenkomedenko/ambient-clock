/*
 * Asks jsDelivr to drop its cached copies, so the TV gets a new version right
 * away instead of hours later. The GitHub Action runs this after each push.
 */
'use strict';

const { execFileSync } = require('child_process');

const repo = process.env.GITHUB_REPOSITORY;

async function main() {
  const files = execFileSync('git', ['ls-files', '-z', 'package.json', 'app'], { encoding: 'utf8' })
    .split('\0').filter(Boolean);
  for (const file of files) {
    const url = `https://purge.jsdelivr.net/gh/${repo}/${file.split('/').map(encodeURIComponent).join('/')}`;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
      console.log(res.status, file);
    } catch (e) {
      console.log(`not purged: ${file} (${e.message})`);
    }
  }
}

if (repo) { main(); } else { console.log('GITHUB_REPOSITORY is not set, nothing to do'); }
