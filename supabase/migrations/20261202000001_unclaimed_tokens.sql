-- Unclaimed-profile claim/delete flow (spec Section C).
-- Tokens prove the requester controls the email/phone on file. Service-role
-- only — no public RLS policies; all access goes through /api/unclaimed/*.

create table if not exists public.unclaimed_tokens (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references public.listings(id) on delete cascade,
  token text not null unique,
  action text not null default 'claim',        -- 'claim' | 'remove'
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.unclaimed_tokens enable row level security;
-- Intentionally no policies: only the service role (API) touches this table.

create index if not exists unclaimed_tokens_token_idx on public.unclaimed_tokens(token);
create index if not exists unclaimed_tokens_listing_idx on public.unclaimed_tokens(listing_id);

-- Deletion lifecycle on listings: hidden immediately (approved=false),
-- restorable for 7 days (delete_undo_until), hard-purged after 30 days
-- (enforced lazily by the API — delete_requested_at + 30d).
alter table public.listings
  add column if not exists delete_requested_at timestamptz,
  add column if not exists delete_undo_until timestamptz;

notify pgrst, 'reload schema';
