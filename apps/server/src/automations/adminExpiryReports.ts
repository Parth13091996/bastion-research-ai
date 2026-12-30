import { supabase } from '../supabase'
import sendEmail, { getResolvedSmtpFromAddress } from '../utils/email'
import { config } from '../utils/config'
import { formatInr, getRenewalQuote } from '../services/renewal-quote.service'

/**
 * Admin emails listing CORE subscriptions that expire:
 *   - monthly: on the 1st, everything expiring that calendar month
 *   - weekly:  on Mondays, everything expiring Monday to Sunday
 *   - daily:   every day, everything expiring today (only sent when there is something)
 * All sent from 9:00 AM India time, once per period. Each send is recorded in
 * subscription_report_logs, so a restart never sends the same report twice.
 */

export type AdminReportType = 'monthly' | 'weekly' | 'daily'

export type AdminReportPeriod = {
  type: AdminReportType
  periodKey: string
  startDate: string // inclusive, YYYY-MM-DD
  endDate: string // inclusive, YYYY-MM-DD
  label: string
}

const REPORT_LOGS_TABLE = 'subscription_report_logs'
export const ADMIN_REPORT_SEND_HOUR_IST = 9
const DEFAULT_RECIPIENT = 'subscription@bastionresearch.in'

export const getAdminReportRecipient = () =>
  (process.env.SUBSCRIPTION_EXPIRY_REPORT_EMAIL ||
    process.env.MONTHLY_SUBSCRIPTION_EXPIRY_REPORT_EMAIL ||
    DEFAULT_RECIPIENT).trim()

// ---------------------------------------------------------------------------
// Dates (India time), pure and unit tested
// ---------------------------------------------------------------------------

/** Calendar date, weekday (0 = Sunday) and hour in India time. */
export function indiaClock(now: Date) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', hourCycle: 'h23', weekday: 'short',
  }).formatToParts(now)
  const get = (t: string) => parts.find((p) => p.type === t)!.value
  const date = `${get('year')}-${get('month')}-${get('day')}`
  const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday'))
  return { date, weekday, hour: Number(get('hour')), day: Number(get('day')) }
}

const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)

const lastDayOfMonth = (date: string) => {
  const [y, m] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)
}

export const formatReportDate = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString('en-IN', {
    day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
  })

/** The reports due at this moment (from 9 AM India time on their day). */
export function dueAdminReportPeriods(now: Date): AdminReportPeriod[] {
  const { date, weekday, hour, day } = indiaClock(now)
  if (hour < ADMIN_REPORT_SEND_HOUR_IST) return []
  const periods: AdminReportPeriod[] = []

  if (day === 1) {
    const monthName = new Date(`${date}T00:00:00Z`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' })
    periods.push({ type: 'monthly', periodKey: date.slice(0, 7), startDate: date, endDate: lastDayOfMonth(date), label: monthName })
  }
  if (weekday === 1) {
    const end = addDays(date, 6)
    periods.push({ type: 'weekly', periodKey: date, startDate: date, endDate: end, label: `${formatReportDate(date)} – ${formatReportDate(end)}` })
  }
  periods.push({ type: 'daily', periodKey: date, startDate: date, endDate: date, label: formatReportDate(date) })
  return periods
}

// ---------------------------------------------------------------------------
// Email
// ---------------------------------------------------------------------------

export type AdminReportEntry = {
  name: string
  email: string | null
  phone: string | null
  planName: string | null
  expiryDate: string
  renewalAmount: string | null
}

const esc = (v: unknown) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))

const TITLES: Record<AdminReportType, (label: string) => string> = {
  monthly: (l) => `CORE subscriptions expiring in ${l}`,
  weekly: (l) => `CORE subscriptions expiring this week (${l})`,
  daily: (l) => `CORE subscriptions expiring today (${l})`,
}

export function buildAdminExpiryReportEmail(period: AdminReportPeriod, entries: AdminReportEntry[]) {
  const title = TITLES[period.type](period.label)
  const subject = `${title}: ${entries.length}`
  const none = `No CORE subscriptions expire ${period.type === 'monthly' ? 'this month' : period.type === 'weekly' ? 'this week' : 'today'}.`
  const adminUrl = `${(config.app_url || 'https://bastionresearch.in').replace(/\/$/, '')}`

  const text = entries.length
    ? [title, `Total: ${entries.length}`, '', ...entries.map((e) =>
        `- ${e.name} | ${e.email ?? '-'} | ${e.phone ?? '-'} | ${e.planName ?? '-'} | expires ${formatReportDate(e.expiryDate)} | renewal ${e.renewalAmount ?? '-'}`)].join('\n')
    : `${title}\n\n${none}`

  const th = 'text-align:left;padding:8px;border-bottom:2px solid #0f172a;font-size:13px;'
  const td = 'padding:8px;border-bottom:1px solid #e2e8f0;font-size:13px;vertical-align:top;'
  const table = entries.length
    ? `<table style="width:100%;border-collapse:collapse;">
        <thead><tr><th style="${th}">Member</th><th style="${th}">Phone</th><th style="${th}">Plan</th><th style="${th}">Expiry</th><th style="${th}">Renewal</th></tr></thead>
        <tbody>${entries.map((e) => `<tr>
          <td style="${td}">${esc(e.name)}<br/><small>${esc(e.email ?? '')}</small></td>
          <td style="${td}">${esc(e.phone ?? '-')}</td>
          <td style="${td}">${esc(e.planName ?? '-')}</td>
          <td style="${td}white-space:nowrap;">${esc(formatReportDate(e.expiryDate))}</td>
          <td style="${td}white-space:nowrap;">${esc(e.renewalAmount ?? '-')}</td>
        </tr>`).join('')}</tbody></table>`
    : `<p style="margin:0;">${none}</p>`

  const html = `
    <div style="font-family:'Segoe UI',Arial,sans-serif;background:#f8fafc;padding:32px 16px;">
      <div style="max-width:760px;margin:0 auto;background:#fff;border-radius:14px;overflow:hidden;box-shadow:0 10px 35px rgba(15,23,42,0.12);">
        <div style="background:linear-gradient(135deg,#001e3c,#0f172a);color:#fff;padding:24px 28px;">
          <h1 style="margin:0;font-size:22px;">${esc(title)}</h1>
          <p style="margin:8px 0 0;font-size:15px;">Total: <strong>${entries.length}</strong></p>
        </div>
        <div style="padding:24px 28px;color:#0f172a;">${table}
          <p style="margin:20px 0 0;font-size:12px;color:#64748b;">Renewal = amount the website charges to renew today, before any coupon. Sent automatically by ${esc(adminUrl)}.</p>
        </div>
      </div>
    </div>`
  return { subject, text, html }
}

// ---------------------------------------------------------------------------
// Running
// ---------------------------------------------------------------------------

async function loadEntries(period: AdminReportPeriod): Promise<AdminReportEntry[]> {
  const { data, error } = await supabase
    .from('users')
    .select('id, email, first_name, last_name, username, phone, plan_id, subscription_end_date, membership_plans ( plan_name )')
    .gte('subscription_end_date', period.startDate)
    .lte('subscription_end_date', period.endDate)
    .eq('status', 'active')
    .eq('role', config.roles.core_subscriber)
    .order('subscription_end_date', { ascending: true })
  if (error) throw new Error(`Failed to load expiring subscriptions: ${error.message}`)

  const entries: AdminReportEntry[] = []
  for (const row of (data ?? []) as any[]) {
    const quote = await getRenewalQuote({ id: String(row.id), plan_id: row.plan_id, subscription_end_date: row.subscription_end_date })
    entries.push({
      name: [row.first_name, row.last_name].filter(Boolean).join(' ').trim() || row.username || row.email || 'Member',
      email: row.email ?? null,
      phone: row.phone ?? null,
      planName: row.membership_plans?.plan_name ?? null,
      expiryDate: String(row.subscription_end_date).slice(0, 10),
      renewalAmount: quote ? formatInr(quote.amount) : null,
    })
  }
  return entries
}

/** Claims the period so only one process sends it. False if already claimed. */
async function claimPeriod(period: AdminReportPeriod, recipient: string): Promise<boolean> {
  const { error } = await supabase.from(REPORT_LOGS_TABLE).insert({
    report_type: period.type,
    period_key: period.periodKey,
    recipient,
    status: 'sending',
  })
  if (!error) return true
  if ((error as any).code === '23505') return false // already sent or being sent
  throw new Error(`Cannot record admin report: ${error.message}`)
}

async function finishPeriod(period: AdminReportPeriod, fields: Record<string, unknown>) {
  const { error } = await supabase
    .from(REPORT_LOGS_TABLE)
    .update({ ...fields, updated_at: new Date().toISOString() })
    .eq('report_type', period.type)
    .eq('period_key', period.periodKey)
  if (error) console.error('[admin-expiry-report] failed to update log', period.type, period.periodKey, error.message)
}

/** Releases a claim after a failed send, so the next run retries. */
async function releasePeriod(period: AdminReportPeriod) {
  const { error } = await supabase
    .from(REPORT_LOGS_TABLE)
    .delete()
    .eq('report_type', period.type)
    .eq('period_key', period.periodKey)
    .eq('status', 'sending')
  if (error) console.error('[admin-expiry-report] failed to release claim', period.type, period.periodKey, error.message)
}

export async function runAdminExpiryReports(now: Date = new Date()): Promise<void> {
  const periods = dueAdminReportPeriods(now)
  if (!periods.length) return
  const recipient = getAdminReportRecipient()
  const sender = getResolvedSmtpFromAddress()
  if (!sender) {
    console.warn('[admin-expiry-report] SMTP sender is not configured; reports not sent (will retry)')
    return
  }

  for (const period of periods) {
    try {
      // Check before doing any work, then claim right before sending.
      const { data: existing, error: readError } = await supabase
        .from(REPORT_LOGS_TABLE)
        .select('id')
        .eq('report_type', period.type)
        .eq('period_key', period.periodKey)
        .maybeSingle()
      if (readError) throw new Error(`Cannot read admin report log: ${readError.message}`)
      if (existing) continue

      const entries = await loadEntries(period)
      if (!(await claimPeriod(period, recipient))) continue

      if (period.type === 'daily' && entries.length === 0) {
        await finishPeriod(period, { status: 'skipped_empty', entry_count: 0 })
        continue
      }

      const { subject, text, html } = buildAdminExpiryReportEmail(period, entries)
      try {
        await sendEmail({ to: recipient, from: sender, subject, text, html })
      } catch (e: any) {
        await releasePeriod(period)
        throw new Error(`Email failed: ${e?.message || e}`)
      }
      await finishPeriod(period, { status: 'sent', entry_count: entries.length, sent_at: new Date().toISOString() })
      console.log(`[admin-expiry-report] ${period.type} ${period.periodKey} sent (${entries.length} entries)`)
    } catch (e: any) {
      console.error(`[admin-expiry-report] ${period.type} ${period.periodKey} failed (will retry):`, e?.message || e)
    }
  }
}
