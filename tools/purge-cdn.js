/*
 * Makes jsDelivr serve the new version to the TV right away instead of hours
 * later. The GitHub Action runs this after each push.
 *
 * One purge is not enough: jsDelivr has several layers, and one can refill
 * itself with the old copy from another. So every file is fetched back and
 * compared, and purged again until the new content has arrived. The address with
 * @main has its own cache. It is the one to use on the TV, so it goes first.
 */
'use strict';

const { execFileSync } = require('child_process');
const fs = require('fs');

const repo = process.env.GITHUB_REPOSITORY;
const ROUNDS = 8;
const PROBES = 4;
const PAUSE_MS = 10000;

const ADDRESSES = ['@main', ''];

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const get = (url) => fetch(url, { signal: AbortSignal.timeout(30000), headers: { connection: 'close' } });

const encoded = (file) => file.split('/').map(encodeURIComponent).join('/');

/* True when every copy that could be reached equals the local file. */
async function isFresh(file, ref) {
  const wanted = fs.readFileSync(file);
  const url = `https://cdn.jsdelivr.net/gh/${repo}${ref}/${encoded(file)}`;
  const same = await Promise.all(Array.from({ length: PROBES }, async () => {
    try {
      const res = await get(url);
      return res.ok && wanted.equals(Buffer.from(await res.arrayBuffer()));
    } catch (e) {
      return false;
    }
  }));
  return same.every(Boolean);
}

async function outdated(files, ref) {
  const old = [];
  for (const file of files) {
    if (!(await isFresh(file, ref))) { old.push(file); }
  }
  return old;
}

async function purge(file, ref) {
  const url = `https://purge.jsdelivr.net/gh/${repo}${ref}/${encoded(file)}`;
  try {
    const path = Object.values((await (await get(url)).json()).paths)[0];
    if (path.throttled) { console.log(`  throttled: ${file}`); }
  } catch (e) {
    console.log(`  not purged: ${file} (${e.message})`);
  }
}

async function refresh(ref) {
  const name = ref || 'without @main';
  let files = execFileSync('git', ['ls-files', '-z', 'package.json', 'service.js', 'app'], { encoding: 'utf8' })
    .split('\0').filter(Boolean);
  /* Purge everything once: a layer this machine cannot see may still be old. */
  await Promise.all(files.map((file) => purge(file, ref)));
  for (let round = 1; round <= ROUNDS; round++) {
    await sleep(PAUSE_MS);
    files = await outdated(files, ref);
    if (!files.length) {
      console.log(`${name}: jsDelivr serves the new version.`);
      return;
    }
    console.log(`${name}: round ${round}, still old: ${files.join(', ')}`);
    await Promise.all(files.map((file) => purge(file, ref)));
  }
  console.log('::warning::' + name + ': jsDelivr still serves some old files. They expire within 12 hours.');
}

async function main() {
  for (const ref of ADDRESSES) { await refresh(ref); }
}

if (repo) { main(); } else { console.log('GITHUB_REPOSITORY is not set, nothing to do'); }
