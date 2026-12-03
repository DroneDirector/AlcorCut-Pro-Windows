// Make a new batch of Reelix Pro installation keys.
//   npm run keys -- 500        -> 500 new keys
// Writes the keys to keys/Reelix-Pro-Keys-<date>-<n>.txt (git-ignored, never committed)
// and adds their hashes to src/license-hashes.json. Publish a new version so
// existing installs learn the new keys through a delta update.
'use strict';
const fs = require('fs');
const path = require('path');
const { generate, normalize, hashKey } = require('../src/license');

const count = Math.max(1, parseInt(process.argv[2] || '1000', 10));
const hashFile = path.join(__dirname, '..', 'src', 'license-hashes.json');
const hashes = fs.existsSync(hashFile) ? JSON.parse(fs.readFileSync(hashFile, 'utf8')) : [];
const known = new Set(hashes);

const keys = [];
while (keys.length < count) {
  const k = generate();
  const h = hashKey(normalize(k));
  if (known.has(h)) continue;
  known.add(h); hashes.push(h); keys.push(k);
}
fs.writeFileSync(hashFile, JSON.stringify(hashes));

const dir = path.join(__dirname, '..', 'keys');
fs.mkdirSync(dir, { recursive: true });
const stamp = new Date().toISOString().slice(0, 10);
const batch = fs.readdirSync(dir).filter((f) => f.endsWith('.txt')).length + 1;
const out = path.join(dir, `Reelix-Pro-Keys-${stamp}-batch${batch}.txt`);
const head = [
  'Reelix Pro - installation keys',
  `Batch ${batch} - ${keys.length} keys - created ${stamp}`,
  `Valid keys in the app after this batch: ${hashes.length}`,
  'Keep this file private. Each key activates Reelix Pro (one key per customer).',
  ''.padEnd(60, '-'), ''
];
fs.writeFileSync(out, head.join('\r\n') + keys.map((k, i) => `${String(i + 1).padStart(4, ' ')}  ${k}`).join('\r\n') + '\r\n');
console.log(`Created ${keys.length} keys -> ${out}`);
console.log(`Total valid keys: ${hashes.length}. Bump the version and publish so existing installs get them.`);
