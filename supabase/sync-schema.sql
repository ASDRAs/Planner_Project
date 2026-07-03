-- Memo sync metadata required by the planner web app.
-- Run this once in the Supabase SQL editor before deploying the sync changes.

alter table public.memos
  add column if not exists "updatedAt" bigint,
  add column if not exists "deletedAt" bigint;

update public.memos
set "updatedAt" = coalesce(
  "updatedAt",
  "createdAt",
  floor(extract(epoch from now()) * 1000)::bigint
)
where "updatedAt" is null;

create index if not exists memos_user_id_updated_at_idx
  on public.memos ("userId", "updatedAt");
