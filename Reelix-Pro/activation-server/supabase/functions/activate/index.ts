// Reelix Pro activation server - Supabase Edge Function.
// POST { action: 'activate', key, machine, name, version } -> { ticket } | { error: 'revoked'|'limit', max }
// POST { action: 'release',  key, machine, ticket }          -> { ok: true }
// POST { action: 'ping' }                                    -> { ok: true }   (daily keep-alive)
// key = SHA-256 fingerprint of an installation key (the app only sends fingerprints of keys it already accepted).
// The signing key lives in public.app_secrets (service role only). MAX_PCS env var overrides the default of 2.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
const MAX_PCS = Number(Deno.env.get('MAX_PCS') || '2');
const HEX64 = /^[0-9a-f]{64}$/, MACHINE = /^[0-9a-f]{32}$/;

let signKey: CryptoKey | null = null;
async function key() {
  if (signKey) return signKey;
  const { data } = await db.from('app_secrets').select('value').eq('name', 'activation_private_key').single();
  const pem = String(data!.value).replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  signKey = await crypto.subtle.importKey('pkcs8', der, { name: 'Ed25519' }, false, ['sign']);
  return signKey;
}
async function sign(payload: string) {
  const sig = new Uint8Array(await crypto.subtle.sign('Ed25519', await key(), new TextEncoder().encode(payload)));
  return btoa(String.fromCharCode(...sig));
}
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'method' }, 405);
  let b: any; try { b = await req.json(); } catch { return json({ error: 'bad' }, 400); }
  if (b.action === 'ping') { await db.from('license_keys').select('hash').limit(1); return json({ ok: true }); }

  const k = String(b.key || ''), m = String(b.machine || '');
  if (!HEX64.test(k) || !MACHINE.test(m)) return json({ error: 'bad' }, 400);

  let { data: lic } = await db.from('license_keys').select('hash, revoked, max_pcs').eq('hash', k).maybeSingle();

  if (b.action === 'release') {
    const t = b.ticket || {};
    let p: any = {}; try { p = JSON.parse(t.payload); } catch { /* */ }
    // Ed25519 is deterministic: re-signing the payload must give the same signature
    if (p.key !== k || p.machine !== m || (await sign(t.payload)) !== t.sig) return json({ error: 'ticket' }, 403);
    await db.from('activations').delete().eq('key_hash', k).eq('machine', m);
    return json({ ok: true });
  }
  if (b.action !== 'activate') return json({ error: 'bad' }, 400);

  if (!lic) {   // first use of this key: register it
    await db.from('license_keys').upsert({ hash: k }, { onConflict: 'hash', ignoreDuplicates: true });
    lic = { hash: k, revoked: false, max_pcs: null };
  }
  if (lic.revoked) return json({ error: 'revoked' }, 403);

  const max = lic.max_pcs ?? MAX_PCS;
  const { data: rows } = await db.from('activations').select('machine').eq('key_hash', k);
  const known = (rows || []).some((r) => r.machine === m);
  if (!known && (rows || []).length >= max) return json({ error: 'limit', max }, 409);
  const name = String(b.name || '').slice(0, 80), version = String(b.version || '').slice(0, 20);
  if (known) await db.from('activations').update({ last_seen: new Date().toISOString(), name, version }).eq('key_hash', k).eq('machine', m);
  else await db.from('activations').insert({ key_hash: k, machine: m, name, version });

  const payload = JSON.stringify({ key: k, machine: m, iat: Date.now() });
  return json({ ticket: { payload, sig: await sign(payload) } });
});
