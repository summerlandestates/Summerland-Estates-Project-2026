-- Members-only jobs (spec Section D.3): flagged jobs hide even the summary
-- until the visitor signs in. Admin-settable.
alter table public.job_postings
  add column if not exists members_only boolean not null default false;

notify pgrst, 'reload schema';
