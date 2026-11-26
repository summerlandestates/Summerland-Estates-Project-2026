-- Unclaimed / imported directory profiles (profile-import spec).
alter table public.listings
  add column if not exists contact_name text,
  add column if not exists city text,
  add column if not exists state text,
  add column if not exists do_not_email boolean not null default false,
  add column if not exists claimed boolean not null default true,
  add column if not exists import_source text,
  add column if not exists source_url text,
  add column if not exists imported_at timestamptz;

-- Imported rows must be publicly visible in the directory.
create index if not exists listings_city_idx on public.listings (city, state);
create index if not exists listings_unclaimed_idx on public.listings (claimed) where claimed = false;

-- Permanent do-not-import suppression list: a business that removes its
-- listing can never be re-imported (spec section 5).
create table if not exists public.import_suppressions (
  id uuid primary key default gen_random_uuid(),
  business_name text not null,
  domain text,
  city text,
  state text,
  reason text default 'owner-removal',
  removed_at timestamptz not null default now(),
  created_by text
);

alter table public.import_suppressions enable row level security;
create policy "admin manages suppressions" on public.import_suppressions
  for all using (true) with check (true);

notify pgrst, 'reload schema';

-- Profile pages look up by slug; directory queries filter approved+claimed.
create index if not exists listings_slug_idx on public.listings (slug);
create index if not exists listings_approved_idx on public.listings (approved) where approved = true;
create index if not exists listings_category_city_idx on public.listings (category, city, state);
