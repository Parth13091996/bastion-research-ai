# Release notes – `Parth_Changes`

Newest release first. Each push to `Parth_Changes` adds an entry at the top, using the template at the bottom of this file.

---

## 2026-12-30 – Subscription expiry emails: client reminder fixes and admin expiry lists

**Summary**
- Client renewal reminder emails (CORE only) now include a **Renew now** link and the **renewal amount**. A failed email is recorded as failed and retried.
- New admin emails to `subscription@bastionresearch.in`: CORE subscriptions expiring this month (on the 1st), this week (on Mondays) and today (daily). All at 9 AM India time.

**What changed and why**
- **Client reminders.** Still sent at 7 days before, on the expiry day, 7 days after and 15 days after expiry, to CORE members only. Research Ally members get none, as before. The WhatsApp messages are unchanged.
  - **Renewal link:** a "Renew now" button and link to `/user/app/account/subscription` (the page with the Renew button). Previously the email only linked to the homepage.
  - **Renewal amount:** worked out with the same server code as checkout (`checkoutAmount`), before any coupon.
    - CORE Annual members in the renewal window (7 days before to 30 days after expiry) see ₹15,000.
    - Members of the one-time 3-month CORE offer see the CORE Annual price, the plan they must renew to.
    - If the amount can't be worked out, the line is left out.
  - **Failed emails:** previously a failed email, or a missing email sender, was swallowed and the reminder log said `email_sent = true`. Now the failure is recorded (`email_sent = false` with the error) and the email alone is retried on the next 15-minute run that day. The WhatsApp message is not sent again.
- **Admin expiry lists**, to `subscription@bastionresearch.in`, from 9:00 AM India time:
  - **1st of each month:** CORE subscriptions expiring that calendar month.
  - **Every Monday:** CORE subscriptions expiring Monday to Sunday.
  - **Every day:** CORE subscriptions expiring today. Only sent when there are any.
  - Monthly and weekly are sent even when empty ("No CORE subscriptions expire…").
  - Each lists name, email, phone, plan, expiry date and renewal amount.
  - Each report is recorded in `subscription_report_logs`, so restarts never send it twice. A failed send is retried every 15 minutes.
- **Old monthly summary replaced.** It never actually sent: its "1st of the month" check used UTC while the day's run starts at India midnight.
- **Website: return after login.** A member who opens a member page while logged out (e.g. the renewal link) is returned to that page after logging in, instead of the dashboard. Only `/user/app/…` paths are accepted.

**Files and areas affected**
- `apps/server/src/services/emailNotification.service.ts`: client renewal email (link, amount, throws on failure)
- `apps/server/src/services/renewal-quote.service.ts` (new): renewal amount using checkout pricing
- `apps/server/src/controllers/subscription-whatsapp.controller.ts`: passes the amount, records email failures
- `apps/server/src/automations/adminExpiryReports.ts` (new): admin monthly, weekly and daily lists
- `apps/server/src/automations/subscriptionReminder.scheduler.ts`: runs the admin lists; old monthly summary call removed; `plan_id` selected for reminders
- `apps/web/src/components/UserAdminRoute.tsx`, `apps/web/src/pages/Login/index.tsx`: return to the requested page after login
- `apps/server/tests/subscription-expiry-emails.test.mjs` (new)
- `migrations/2026-12-30_subscription_report_logs.sql` (new)

**Database migration:** new table `public.subscription_report_logs`; existing tables are not changed. Run it **before** deploying the backend. Also saved as `migrations/2026-12-30_subscription_report_logs.sql`.

```sql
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
```

Rollback:

```sql
drop table if exists public.subscription_report_logs;
```

**Environment variables / keys** (backend `.env` on the VPS; no secret values here)
- `SUBSCRIPTION_EXPIRY_REPORT_EMAIL` (new, optional): recipient of the admin lists. Default `subscription@bastionresearch.in`.
- `MONTHLY_SUBSCRIPTION_EXPIRY_REPORT_EMAIL` (existing): if set and the new one is not, it is used for all three admin lists. If it is set on the VPS, check it is `subscription@bastionresearch.in`.
- Unchanged and still required:
  - SMTP settings (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_FROM`)
  - `FRONTEND_URL` (used for the renewal link)
  - the scheduler: `ENABLE_REMINDER_SCHEDULER` unset or `true` in production, and `ENABLE_SUBSCRIPTION_REPORTS` not `false`

**How to test**
- From `apps/server`, these pass:
  - `node tests/subscription-expiry-emails.test.mjs`
  - `node_modules/.bin/tsc --noEmit -p .`
  - the other server tests, except `tests/premium-access.test.mjs`, which already fails on unchanged `prod_01_dec_26`
- `cd apps/web && VITE_API_BASE_URL=https://dev-api.bastionresearch.in pnpm build` succeeds.
- After deploying:
  1. Next 9 AM India time: check `select * from subscription_report_logs order by created_at desc;` and the `subscription@bastionresearch.in` inbox.
  2. Client reminders: `select reminder_type, subscription_end_date, whatsapp_sent, email_sent, email_result from subscription_reminder_logs order by created_at desc limit 20;`. Failed emails now show `email_sent = false` with the error.
  3. Log out, open `https://bastionresearch.in/user/app/account/subscription`, log in: you should land on the subscription page.

**Deployment**
1. Run the SQL migration in the production Supabase project.
2. Deploy the backend from `Parth_Changes` and restart it.
3. Rebuild the website with `VITE_API_BASE_URL=https://dev-api.bastionresearch.in pnpm build` and upload `apps/web/dist` to `public_html` (for the return-after-login fix).

---

## 2026-12-30 – Re-applied: WhatsApp welcome message for new free members (AiSensy)

**Summary**
Re-adds the WhatsApp welcome message (first released 27 Dec, see that entry below) on top of the code aligned with `prod_01_dec_26`. The code is the same as commit `7fb2268`, and it is **switched off** until the server settings below are set.

**What changed and why**
- New free members get the AiSensy campaign "Free Member Registration Support" (template `new_member_registration_support`, tag "Bastion Free Members") 30 minutes after they first become free members:
  - choosing the free plan at signup
  - the first ₹0 freemium checkout
  - the first login after an abandoned paid signup
- At send time it checks again:
  - still an active free member
  - account created on or after the start date
  - valid mobile number
- One message per member ever, guaranteed by the database.
- Brief outages are retried after 1, 5, 15 and 60 minutes. Invalid numbers and opted-out contacts are not retried. Timeouts are marked for review and never resent automatically.
- Accepting the Terms counts as consent. Registration can never be blocked by a WhatsApp problem.
- Checked against the aligned code: applies cleanly, including alongside the 21 Dec checkout fix.

**Files and areas affected**
- `apps/server/src/services/free-member-whatsapp.service.ts` (new)
- `apps/server/src/controllers/auth.controller.ts`: queue calls at free signup, ₹0 checkout and the two login conversion points
- `apps/server/src/index.ts`: starts the sender
- `apps/server/.env.example`: new settings
- `apps/server/tests/free-member-whatsapp.test.mjs` (new)
- `migrations/2026-12-27_free_member_whatsapp.sql` (new)
- Frontend, payment and webinar automations: not affected

**Database migration:** new table `public.whatsapp_message_jobs`; existing tables are not changed. Run it before deploying the backend.

```sql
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
```

Rollback:

```sql
drop table if exists public.whatsapp_message_jobs;
```

**Environment variables / keys** (backend `.env` on the VPS; no secret values here)
- `AISENSY_API_KEY`: already exists, reused. Do not regenerate it.
- `FREE_MEMBER_WHATSAPP_ENABLED` (new): `true` to turn the feature on.
- `FREE_MEMBER_WHATSAPP_START_DATE` (new, required when on): go-live date. Accounts created earlier are never messaged.
- `FREE_MEMBER_WHATSAPP_TEST_NUMBERS` (new, optional): while set, only these numbers are queued.
- `FREE_MEMBER_WHATSAPP_DELAY_MINUTES` (new, optional): default 30.

**How to test**
- From `apps/server`, all of these pass:
  - `node tests/free-member-whatsapp.test.mjs`
  - `node_modules/.bin/tsc --noEmit -p .`
  - `tests/reminders.test.mjs`
  - `tests/portfolio-dashboard.test.mjs`
- `tests/premium-access.test.mjs` also fails on unchanged `prod_01_dec_26`, so the failure is unrelated to this change.
- Live test on the designated number: follow the "How to test" steps in the 27 Dec entry below.

**Deployment**
1. Run the SQL migration in the production Supabase project.
2. Deploy the backend from `Parth_Changes` and restart it. Without the new settings the feature stays off.
3. Add the test settings, verify, then switch on for everyone.
4. Frontend: no rebuild needed.

---

## 2026-12-30 – Aligned `Parth_Changes` with the deployed code (`prod_01_dec_26`)

**Summary**
All code on `Parth_Changes` is now identical to `prod_01_dec_26` (commit `2b8a02f`), the code deployed on the website and API. Only `CLAUDE.md` and `RELEASE_NOTES.md` differ.

**What changed and why**
- The branch now matches the live code exactly before any new work. A file-by-file comparison with `prod_01_dec_26` shows no difference apart from the two document files.
- Brought in from `prod_01_dec_26` (Abhi3110200, 21 Dec 2026): `apps/server/src/services/core-checkout.service.ts`. The CORE introductory checkout now runs only when `CORE_INTRO_RESERVATIONS_VERIFIED=true`.
- Removed for now: the WhatsApp welcome message for new free members (27 Dec entry below). It is still in the branch history (commit `7fb2268`) and will be re-applied separately, with approval.
- History was not rewritten and nothing was force-pushed.

**Files and areas affected**
- `apps/server/src/services/core-checkout.service.ts` (now as on prod)
- Back to the prod versions: `apps/server/src/controllers/auth.controller.ts`, `apps/server/src/index.ts`, `apps/server/.env.example`
- Removed: `apps/server/src/services/free-member-whatsapp.service.ts`, `apps/server/tests/free-member-whatsapp.test.mjs`, `migrations/2026-12-27_free_member_whatsapp.sql`
- `CLAUDE.md`: re-apply list updated

**Database migration:** None. The WhatsApp migration was never run in production, so there is nothing to undo.

**Environment variables / keys:** None new. `CORE_INTRO_RESERVATIONS_VERIFIED` is already read by the deployed code.

**How to test**
- `git diff origin/prod_01_dec_26 origin/Parth_Changes --stat` lists only `CLAUDE.md` and `RELEASE_NOTES.md`.

**Deployment:** None. This branch now matches what is already deployed.

---

## 2026-12-27 – WhatsApp welcome message for new free members (AiSensy)

**Summary**
New free members get the AiSensy WhatsApp message `new_member_registration_support` (campaign "Free Member Registration Support", tag "Bastion Free Members") 30 minutes after they become free members. Built in but **switched off** until the settings below are set on the server.

**What changed and why**
- New background sender, checking once a minute inside the API server. The queue is a database table, so nothing is lost on a restart.
- A message is queued when someone first becomes a free member:
  - chooses the free plan at signup
  - completes a ₹0 freemium checkout (first activation only)
  - first logs in after abandoning a paid signup (the existing login step that moves them to the free plan)
  - Later logins, renewals, imports and tag updates never queue anything.
- At send time it checks again: still an active free member, account created on or after the start date, valid +91 mobile number. Otherwise the record is marked skipped with the reason.
- Sends exactly the agreed payload to `https://backend.aisensy.com/campaign/t1/api/v2`: name, first name as `{{1}}`, source "Bastion Research Website", tag "Bastion Free Members". The existing AiSensy helper used by reminders and webinars is unchanged.
- One message per member ever: a unique (member, campaign) rule in the database.
- Records status, attempts, AiSensy's submitted message ID and errors.
- Errors:
  - Network errors, AiSensy 5xx and rate limits are retried after 1, 5, 15 and 60 minutes.
  - Invalid numbers, opted-out contacts and other rejections are marked failed and not retried.
  - Timeouts are marked `needs_review` and never resent automatically; check the AiSensy campaign report first.
- Consent: accepting the Terms at signup counts as consent. No form change.
- Queueing can never fail or slow down registration.

**Files and areas affected**
- `apps/server/src/services/free-member-whatsapp.service.ts` (new)
- `apps/server/src/controllers/auth.controller.ts`: queue calls in signup, ₹0 checkout and the two login conversion points
- `apps/server/src/index.ts`: starts the sender
- `apps/server/.env.example`: new settings documented
- `apps/server/tests/free-member-whatsapp.test.mjs` (new)
- `migrations/2026-12-27_free_member_whatsapp.sql` (new)
- Website (frontend): not affected. Payment and webinar automations: not affected.

**Database migration:** new table `public.whatsapp_message_jobs`. Existing tables and data are not changed. Run it **before** deploying the backend. Also saved as `migrations/2026-12-27_free_member_whatsapp.sql`.

```sql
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
```

Rollback (deletes all send records):

```sql
drop table if exists public.whatsapp_message_jobs;
```

**Environment variables / keys** (backend `.env` on the VPS, `apps/server/.env`; no secret values here)
- `AISENSY_API_KEY`: **already exists**, reused as is. Do not regenerate it.
- `FREE_MEMBER_WHATSAPP_ENABLED` (new): `true` to turn the feature on. Off when missing.
- `FREE_MEMBER_WHATSAPP_START_DATE` (new, required when on): accounts created before this are never messaged, e.g. `2027-01-05` (read as IST midnight). Set it to the go-live day.
- `FREE_MEMBER_WHATSAPP_TEST_NUMBERS` (new, optional): comma-separated numbers. While set, only these numbers are queued.
- `FREE_MEMBER_WHATSAPP_DELAY_MINUTES` (new, optional): default 30.

**How to test**
- Automated, from `apps/server`: `node tests/free-member-whatsapp.test.mjs` (all pass), and `node_modules/.bin/tsc --noEmit -p .` (passes). `tests/premium-access.test.mjs` already failed before this change and is unrelated.
- Live test on the designated number:
  1. Set `FREE_MEMBER_WHATSAPP_ENABLED=true`, `FREE_MEMBER_WHATSAPP_START_DATE=<today>`, `FREE_MEMBER_WHATSAPP_TEST_NUMBERS=<your number>` and optionally `FREE_MEMBER_WHATSAPP_DELAY_MINUTES=2`, then restart the API.
  2. Register a new free account with that number. In Supabase, `select * from whatsapp_message_jobs order by created_at desc;` shows `queued`, then `submitted` with an `aisensy_message_id`.
  3. Confirm one WhatsApp message arrives and the contact has the tag "Bastion Free Members" in AiSensy.
  4. Exclusions:
     - registering again with the same details creates no second row
     - an account created before the start date is marked `skipped` / `created_before_start_date`
     - a member upgraded before send time is marked `skipped` / `not_free_member`
- Go live: remove `FREE_MEMBER_WHATSAPP_TEST_NUMBERS`, set the delay back to 30 (or remove it), keep the start date as the go-live day, and restart the API.

**Deployment**
1. Run the SQL migration above in the production Supabase project.
2. Deploy the backend from `Parth_Changes` to the VPS and restart it (`tmux at`, `./upstream-server.sh`). Without the new settings the feature stays off.
3. Add the settings for the test, verify, then switch on for everyone as described above.
4. Frontend: no rebuild needed.

---

## 2026-12-19 – Working rules for Claude and release notes

**Summary**
Adds repository rules for Claude and this release-notes file. No application code changed.

**What changed and why**
- `CLAUDE.md`: rules that Claude follows in every session on this branch:
  - restate each requested change and wait for approval before starting
  - ask before every push; work only on `Parth_Changes`
  - include release notes with every push, with migration scripts for database changes and the names of any new environment variables or keys
- `RELEASE_NOTES.md`: this file, to keep a history of what each push changed.

**Files and areas affected**
- `CLAUDE.md` (updated)
- `RELEASE_NOTES.md` (new)
- Website, backend and database: not affected.

**Database migration:** None

**Environment variables / keys:** None

**How to test:** Nothing to test; documentation only.

**Deployment:** Not needed. Nothing changes on the live site or API.

---

## 2026-12-19 – Branch created from live code

**Summary**
`Parth_Changes` created from the code that is live on bastionresearch.in and the API (commit `1d1a4e7`, same as `prod_01_dec_26`). `CLAUDE.md` added with branch and push rules (commit `93a9eab`).

**Known gap:** the coupon / Cashfree payment fixes made 12–18 Dec 2026 in `developer-dwebbox/bastiondwb_monorepo` are not on this branch yet.

**Database migration:** None · **Environment variables / keys:** None · **Deployment:** Not needed.

---

<!--
## YYYY-MM-DD – Short title

**Summary**
One or two sentences.

**What changed and why**
- ...

**Files and areas affected**
- ...

**Database migration**
None — or the full SQL (also saved in migrations/YYYY-MM-DD_name.sql):
```sql
-- migration
```
Rollback:
```sql
-- rollback
```

**Environment variables / keys**
None — or: NAME – purpose – where to set it (never the value)

**How to test**
- ...

**Deployment**
- Frontend: build with VITE_API_BASE_URL=https://dev-api.bastionresearch.in and upload / not needed
- Backend: restart needed / not needed
-->
