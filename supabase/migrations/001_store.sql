-- AI Lead Machine store — Supabase migration 001
-- Run this in a NEW Supabase project for the store (or a separate schema).
-- DO NOT run against the live Ceyo production database.
-- Product: "AI Lead Machine for Freelancers", $49 one-time (launch $29).
-- Tables: store_leads (email capture) and store_orders (paid orders).

-- ---------------------------------------------------------------------------
-- store_leads: people who asked for the free starter pack / joined the waitlist
-- ---------------------------------------------------------------------------
create table if not exists public.store_leads (
  id          uuid primary key default gen_random_uuid(),
  email       text not null,
  name        text,
  source      text not null default 'storefront', -- storefront | waitlist | gumroad | shopify
  created_at  timestamptz not null default now(),
  constraint store_leads_email_check check (email ~* '^[^\s@]+@[^\s@]+\.[^\s@]+$')
);

-- One row per email per source (a person can join the waitlist AND the free pack).
create unique index if not exists store_leads_email_source_idx
  on public.store_leads (lower(email), source);

-- ---------------------------------------------------------------------------
-- store_orders: paid orders, written ONLY from a verified payment webhook
-- (Dodo Payments or Kashier). Never trust the browser redirect.
-- ---------------------------------------------------------------------------
create table if not exists public.store_orders (
  id               uuid primary key default gen_random_uuid(),
  email            text not null,
  product          text not null default 'ai-lead-machine',
  amount_cents     integer not null check (amount_cents > 0), -- 4900 ($49) or 2900 ($29 launch)
  currency         text not null default 'USD',               -- USD (Dodo) or EGP (Kashier)
  payment_provider text not null,                             -- 'dodo' | 'kashier' | 'gumroad' | 'shopify'
  payment_id       text,                                      -- provider's payment/order id
  status           text not null default 'pending'
                   check (status in ('pending', 'paid', 'refunded', 'failed')),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

-- Idempotency: one order per provider payment id (webhooks retry).
create unique index if not exists store_orders_provider_payment_idx
  on public.store_orders (payment_provider, payment_id)
  where payment_id is not null;

create index if not exists store_orders_email_idx on public.store_orders (lower(email));
create index if not exists store_orders_status_idx on public.store_orders (status);

-- Keep updated_at fresh.
create or replace function public.store_orders_touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists store_orders_touch_updated_at on public.store_orders;
create trigger store_orders_touch_updated_at
  before update on public.store_orders
  for each row execute function public.store_orders_touch_updated_at();

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
alter table public.store_leads enable row level security;
alter table public.store_orders enable row level security;

-- Public (anon) may INSERT leads only — the email form writes here.
-- Reads and deletes are service-role only.
drop policy if exists "anon can insert leads" on public.store_leads;
create policy "anon can insert leads"
  on public.store_leads for insert
  to anon
  with check (true);

-- Nobody may read/write orders from the client. Only the service role
-- (serverless functions / webhooks, using SUPABASE_SERVICE_KEY) touches them.
-- No permissive policy = anon/authenticated get nothing by default.
-- Service role bypasses RLS, so webhook functions keep working.
