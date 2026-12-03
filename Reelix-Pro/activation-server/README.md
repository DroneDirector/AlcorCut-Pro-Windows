# Reelix Pro activation server

Limits how many PCs one installation key can be used on (default 2). Runs as a free Supabase project.

1. Create a Supabase project. In the SQL editor run `schema.sql`, then the output of `node activation-server/seed-keys.js`.
2. Deploy the function: `supabase functions deploy activate --no-verify-jwt`.
3. Set secrets: `ACTIVATION_PRIVATE_KEY` = contents of `keys/activation-private.pem` (kept out of git), optional `MAX_PCS`.
4. Put the function URL in `ACTIVATION_URL` in `src/license.js` and release an update.

Block a key: `update license_keys set revoked = true where hash = '<hash>';`
Give one key more PCs: `update license_keys set max_pcs = 5 where hash = '<hash>';`
See a key's PCs: `select * from activations where key_hash = '<hash>';`
After `npm run keys -- N`, run `seed-keys.js` again so the new keys work online.
