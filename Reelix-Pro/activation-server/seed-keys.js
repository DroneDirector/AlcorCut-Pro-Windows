// Prints SQL that adds every key hash from ../src/license-hashes.json to the activation server.
// Run: node activation-server/seed-keys.js > seed.sql, then run seed.sql in the Supabase SQL editor.
// Safe to run again after `npm run keys` made new keys: existing hashes are skipped.
const hashes = require('../src/license-hashes.json');
const rows = hashes.map((h) => `('${h}')`);
for (let i = 0; i < rows.length; i += 500) console.log(`insert into public.license_keys (hash) values ${rows.slice(i, i + 500).join(',')} on conflict (hash) do nothing;`);
