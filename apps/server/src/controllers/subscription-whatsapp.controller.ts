import { Response } from 'express'
import { AuthRequest } from '../middleware/auth.middleware'
import { sendAiSensyCampaign } from '../services/aisensy.service'
import { sendSubscriptionRenewalReminderEmail } from '../services/emailNotification.service'
import { formatInr, getRenewalQuote } from '../services/renewal-quote.service'
import { supabase } from '../supabase'

import { reminderDayDifference } from '../utils/reminder-date'

const inFlightReminders = new Set<string>()

import { getSubscriptionReminderCampaigns } from '../services/subscription-reminder-settings.service'
import { REMINDER_STAGES, renderReminderVariables, type SubscriptionReminderType } from '../utils/subscription-reminder-config'
export { type SubscriptionReminderType } from '../utils/subscription-reminder-config'
export const reminderConfigByType = REMINDER_STAGES

export type ReminderUserRow = {
  id: string
  email?: string | null
  username?: string | null
  first_name?: string | null
  last_name?: string | null
  phone?: string | null
  subscription_end_date?: string | null
  plan_id?: number | string | null
  membership_plans?: {
    plan_name?: string | null
  } | null
}

const isSubscriptionReminderType = (
  value: string
): value is SubscriptionReminderType => Object.prototype.hasOwnProperty.call(reminderConfigByType, value)
// const getDayDiffFromToday = (dateValue: string) => {
//   const date = new Date(dateValue)
//   if (Number.isNaN(date.getTime())) return null

//   const targetUtc = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())
//   const now = new Date()
//   const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())

//   return Math.round((targetUtc - todayUtc) / DAY_MS)
// }

// const isSubscriptionReminderType = (
//   value: string
// ): value is SubscriptionReminderType => value in reminderConfigByType

export const sendReminderForUser = async (
  user: ReminderUserRow,
  reminderType: SubscriptionReminderType,
  _legacyCampaignName?: string
) => {
  if (process.env.NODE_ENV !== 'production') {
    throw new Error('Subscription reminder delivery is disabled outside production; no developer-number redirects are allowed.')
  }
  const phone = String(user.phone || '').trim()
  const subscriptionEndDate = String(user.subscription_end_date || '').trim().slice(0, 10)
  if (!phone || reminderDayDifference(subscriptionEndDate) === null) {
    throw new Error('A valid phone and subscription_end_date are required')
  }
  const name = [user.first_name, user.last_name].filter(Boolean).join(' ').trim() || user.username || 'User'
  if (!Object.prototype.hasOwnProperty.call(reminderConfigByType, reminderType)) throw new Error('Invalid reminder type')
  const config = (await getSubscriptionReminderCampaigns())[reminderType]
  if (!config.enabled) return { whatsapp: { sent: false, skipped: true, reason: 'disabled' }, emailSent: false, skipped: true }
  // Campaign selection is server-side; legacy callers cannot override saved admin settings.
  const campaignName = config.campaignName
  const deliveryKey = `${user.id}:${reminderType}:${subscriptionEndDate}`
  if (inFlightReminders.has(deliveryKey)) throw new Error('Reminder already in progress')
  inFlightReminders.add(deliveryKey)
  try {
    const { data: previous, error: lookupError } = await supabase
      .from('subscription_reminder_logs')
      .select('id, campaign_name, whatsapp_sent, email_sent, whatsapp_result')
      .eq('user_id', user.id).eq('reminder_type', reminderType)
      .eq('subscription_end_date', subscriptionEndDate).maybeSingle()
    if (lookupError) throw new Error('Cannot verify reminder history; delivery stopped to prevent duplicates')

    let whatsappResult: any = previous?.whatsapp_sent
      ? previous.whatsapp_result || { sent: true, skipped: true, reason: 'already_accepted' }
      : { sent: false }
    let emailSent = !!previous?.email_sent
    let emailError: string | undefined
    let logId = previous?.id
    const persist = async () => {
      const record = {
        user_id: user.id, email: user.email || null, phone,
        reminder_type: reminderType, campaign_name: previous?.whatsapp_sent ? previous.campaign_name || campaignName : campaignName,
        subscription_end_date: subscriptionEndDate,
        whatsapp_sent: !!whatsappResult.sent, email_sent: emailSent,
        whatsapp_result: whatsappResult,
        email_result: emailSent ? { sent: true } : emailError ? { sent: false, error: emailError } : null,
      }
      if (logId) {
        const { error } = await supabase.from('subscription_reminder_logs').update(record).eq('id', logId)
        if (error) throw new Error('Failed to persist reminder delivery state')
      } else {
        const { data, error } = await supabase.from('subscription_reminder_logs').insert(record).select('id').single()
        if (error || !data) throw new Error('Failed to persist reminder delivery state')
        logId = data.id
      }
    }
    if (!previous?.whatsapp_sent) {
      whatsappResult = await sendAiSensyCampaign({
        destination: phone, userName: name, campaignName,
        source: 'subscription-expiry-reminder',
        templateParams: renderReminderVariables(config.templateParams, user, reminderType),
        tags: ['subscription-expiry-reminder', reminderType], media: config.mediaUrl ? { url: config.mediaUrl, filename: config.mediaFilename || 'reminder-image' } : undefined,
        attributes: { user_id: String(user.id), email: String(user.email || ''), reminder_type: reminderType, subscription_end_date: subscriptionEndDate },
      })
      // Record WhatsApp acceptance before email, so an SMTP failure cannot cause a resend.
      await persist()
    }
    if (user.email && !emailSent) {
      try {
        const quote = await getRenewalQuote({ id: String(user.id), plan_id: user.plan_id, subscription_end_date: subscriptionEndDate })
        await sendSubscriptionRenewalReminderEmail({
          to: user.email, firstName: user.first_name || undefined,
          planName: user.membership_plans?.plan_name || undefined, subscriptionEndDate, reminderType,
          renewalPlanName: quote?.planName ?? null,
          renewalAmountLabel: quote ? formatInr(quote.amount) : null,
        })
        emailSent = true
      } catch (error: any) {
        emailError = error?.message || 'Email reminder failed'
      }
      await persist()
    }
    return { whatsapp: whatsappResult, emailSent, emailError }
  } finally {
    inFlightReminders.delete(deliveryKey)
  }
}

export const sendSubscriptionWhatsappReminder = async (
  req: AuthRequest,
  res: Response
) => {
  try {
    const reminderType = String(req.body?.reminderType || '').trim()
    const requestCampaignName = String(req.body?.campaignName || '').trim()

    if (!isSubscriptionReminderType(reminderType)) {
      return res.status(400).json({ message: 'Invalid reminderType' })
    }

    const reminderConfig = reminderConfigByType[reminderType]

    if (requestCampaignName !== reminderConfig.campaignName) {
      return res.status(400).json({ message: 'Invalid campaignName for reminderType' })
    }

    const { data, error } = await supabase
      .from('users')
      .select(
        `
        id,
        email,
        username,
        first_name,
        last_name,
        phone,
        subscription_end_date,
        plan_id,
        membership_plans (
          plan_name
        )
      `
      )
      .eq('id', req.user?.id)
      .maybeSingle()

    if (error || !data) {
      return res.status(404).json({ message: 'User not found' })
    }

    const user = data as ReminderUserRow
    const subscriptionEndDate = String(user?.subscription_end_date || '').trim()

    if (!user.phone || !subscriptionEndDate) {
      return res.status(400).json({
        message: 'User phone and subscription_end_date are required',
      })
    }

    const currentDayDiff = reminderDayDifference(subscriptionEndDate)
    // const currentDayDiff = getDayDiffFromToday(subscriptionEndDate)
    if (currentDayDiff !== reminderConfig.dayDiff) {
      return res.status(200).json({
        sent: false,
        skipped: true,
        reason: 'subscription_date_no_longer_matches_reminder',
      })
    }

    const result = await sendReminderForUser(user, reminderType)
    // const result = await sendReminderForUser(user, reminderType, requestCampaignName)
    return res.status(200).json(result)
  } catch (e: any) {
    return res
      .status(500)
      .json({ message: e?.message || 'Failed to send WhatsApp reminder' })
  }
}
