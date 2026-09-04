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

create table if not exists public.training_logs (
  id uuid primary key,
  "rawInput" text not null,
  "predictedCategory" text not null,
  "predictedFolder" text,
  "predictedTags" jsonb not null default '[]'::jsonb,
  "predictedTargetDate" jsonb not null default '[]'::jsonb,
  "predictedConfidence" double precision,
  "finalCategory" text not null,
  "finalFolder" text,
  "finalTags" jsonb not null default '[]'::jsonb,
  "finalTargetDate" text not null,
  "userId" uuid not null,
  "diffFlags" jsonb not null default '{}'::jsonb,
  "timestamp" timestamptz not null default now()
);

create index if not exists training_logs_user_id_timestamp_idx
  on public.training_logs ("userId", "timestamp" desc);
