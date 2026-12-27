-- 2026-12-27 – Free member WhatsApp welcome message (AiSensy)
--
-- Adds public.whatsapp_message_jobs: one persistent send record per member per campaign
-- (the unique (user_id, campaign_key) rule guarantees one message per member).
-- No change to existing tables or data.
--
-- Safe to run more than once. Run in the Supabase SQL editor of the production project
-- BEFORE deploying the backend that uses it.

begin;

-- Send records. user_id takes the same type as users.id (uuid or bigint), detected here.
do $$
declare
  user_id_type text;
begin
  select format_type(a.atttypid, a.atttypmod)
    into user_id_type
    from pg_attribute a
   where a.attrelid = 'public.users'::regclass
     and a.attname = 'id'
     and not a.attisdropped;

  execute format($sql$
    create table if not exists public.whatsapp_message_jobs (
      id                     uuid primary key default gen_random_uuid(),
      user_id                %s not null references public.users(id) on delete cascade,
      campaign_key           text not null,
      status                 text not null default 'queued'
                             check (status in ('queued', 'processing', 'retry', 'submitted',
                                               'skipped', 'failed', 'needs_review',
                                               'delivered', 'read')),
      scheduled_at           timestamptz not null,
      next_attempt_at        timestamptz not null,
      attempts               integer not null default 0,
      destination            text,
      skip_reason            text,
      last_error             text,
      aisensy_message_id     text,
      aisensy_response       jsonb,
      locked_at              timestamptz,
      submitted_at           timestamptz,
      created_at             timestamptz not null default now(),
      updated_at             timestamptz not null default now(),
      constraint whatsapp_message_jobs_user_campaign_key unique (user_id, campaign_key)
    )
  $sql$, user_id_type);
end
$$;

create index if not exists whatsapp_message_jobs_due_idx
  on public.whatsapp_message_jobs (status, next_attempt_at);

-- Only the server (service role key) reads or writes this table.
alter table public.whatsapp_message_jobs enable row level security;

commit;

-- ---------------------------------------------------------------------------
-- ROLLBACK (run only to undo this migration; deletes all send records)
-- ---------------------------------------------------------------------------
-- drop table if exists public.whatsapp_message_jobs;
