# Reelix Pro activation server

Limits how many PCs one installation key can be used on (default 2). Runs on a free Supabase project
(`reelix-pro-activation`, https://nztvepxayxybcbnktvja.supabase.co/functions/v1/activate).

- Keys register themselves on first activation (only their SHA-256 fingerprints are stored), so new key batches need no server change.
- If the server can't be reached, the app activates anyway and registers the PC the next time it starts with internet.
- `.github/workflows/reelix-activation-keepalive.yml` pings the server daily so the free project isn't paused for inactivity.
- The signing key is stored in the `app_secrets` table (service role only); a local copy is in `keys/` (not in git).

Block a key: `update license_keys set revoked = true where hash = '<hash>';`
Give one key more PCs: `update license_keys set max_pcs = 5 where hash = '<hash>';`
See a key's PCs: `select * from activations where key_hash = '<hash>';`
Change the default for all keys: set the function secret `MAX_PCS`.
