// Safety lock for installation keys: every key that has ever been valid stays valid in every new version.
// Fails the build if any key hash that was ever in src/license-hashes.json (in any earlier commit) is missing now.
'use strict';
const { execSync } = require('child_process');
const path = require('path');
const fs = require('fs');
const rel = 'Reelix-Pro/src/license-hashes.json';
const now = new Set(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'src', 'license-hashes.json'), 'utf8')));
const commits = execSync(`git log --format=%H -- ${rel}`, { cwd: path.join(__dirname, '..', '..') }).toString().trim().split('\n').filter(Boolean);
let missing = 0, seen = new Set();
for (const c of commits) {
  let list = []; try { list = JSON.parse(execSync(`git show ${c}:${rel}`, { cwd: path.join(__dirname, '..', '..'), maxBuffer: 64 * 1024 * 1024 }).toString()); } catch (_) { continue; }
  for (const h of list) { if (seen.has(h)) continue; seen.add(h); if (!now.has(h)) missing++; }
}
if (missing) { console.error(`Installation keys check FAILED: ${missing} key(s) that were valid before are missing. Keys must never be removed.`); process.exit(1); }
console.log(`Installation keys check passed: all ${seen.size} keys ever issued are still valid (${now.size} in this version).`);
