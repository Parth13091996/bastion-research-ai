-- 2026-12-30 – Admin subscription expiry emails (monthly / weekly / daily)
--
-- Adds public.subscription_report_logs: one row per admin report per period, so each
-- report is sent once even if the server restarts. No change to existing tables or data.
--
-- Safe to run more than once. Run in the Supabase SQL editor of the production project
-- BEFORE deploying the backend that uses it.

begin;

create table if not exists public.subscription_report_logs (
  id           uuid primary key default gen_random_uuid(),
  report_type  text not null check (report_type in ('monthly', 'weekly', 'daily')),
  period_key   text not null,          -- monthly: YYYY-MM, weekly: Monday's date, daily: the date
  recipient    text not null,
  status       text not null default 'sending'
               check (status in ('sending', 'sent', 'skipped_empty')),
  entry_count  integer,
  sent_at      timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint subscription_report_logs_type_period_key unique (report_type, period_key)
);

-- Only the server (service role key) reads or writes this table.
alter table public.subscription_report_logs enable row level security;

commit;

-- ---------------------------------------------------------------------------
-- ROLLBACK (run only to undo this migration; deletes the report history)
-- ---------------------------------------------------------------------------
-- drop table if exists public.subscription_report_logs;
