-- Reelix Pro activation server (Supabase / Postgres)
-- Only SHA-256 hashes of keys are stored, never the keys themselves.
create table if not exists public.license_keys (
  hash        text primary key,
  revoked     boolean not null default false,
  max_pcs     integer,                       -- null = use the MAX_PCS default of the function
  note        text,
  created_at  timestamptz not null default now()
);
create table if not exists public.activations (
  key_hash     text not null references public.license_keys(hash) on delete cascade,
  machine      text not null,
  name         text,
  version      text,
  activated_at timestamptz not null default now(),
  last_seen    timestamptz not null default now(),
  primary key (key_hash, machine)
);
-- no public access at all: only the activate function (service role) reads and writes these tables
alter table public.license_keys enable row level security;
alter table public.activations  enable row level security;
