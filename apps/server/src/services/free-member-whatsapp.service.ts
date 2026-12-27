import axios from "axios";
import { supabase } from "../supabase";
import { config } from "../utils/config";

/**
 * WhatsApp welcome/support message for new free members, sent through AiSensy
 * 30 minutes after a first-time free registration.
 *
 * Settings (server environment):
 *   AISENSY_API_KEY                      existing AiSensy project API key (reused)
 *   FREE_MEMBER_WHATSAPP_ENABLED         "true" to queue and send; anything else = off
 *   FREE_MEMBER_WHATSAPP_TEST_NUMBERS    optional comma-separated numbers; when set, ONLY these are queued
 *   FREE_MEMBER_WHATSAPP_DELAY_MINUTES   optional, default 30
 *   FREE_MEMBER_WHATSAPP_START_DATE      required when enabled, e.g. 2027-01-05 or 2027-01-05T10:00:00+05:30;
 *                                        accounts created before it never get the message
 *
 * Consent: accepting the Terms at signup counts as consent (no separate opt-in).
 */

export const FREE_MEMBER_CAMPAIGN_KEY = "free_member_registration_support";
export const FREE_MEMBER_CAMPAIGN_NAME = "Free Member Registration Support";
export const FREE_MEMBER_TAG = "Bastion Free Members";
export const FREE_MEMBER_SOURCE = "Bastion Research Website";

const JOBS_TABLE = "whatsapp_message_jobs";
const MAX_ATTEMPTS = 5;
const RETRY_DELAYS_MINUTES = [1, 5, 15, 60];
/** A queued message older than this is no longer a "welcome" and is skipped. */
const MAX_LATENESS_MS = 24 * 60 * 60 * 1000;
/** A row stuck in "processing" this long means the server stopped mid-send. */
const STALE_PROCESSING_MS = 10 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 15_000;

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export function isFreeMemberWhatsappEnabled(): boolean {
  return String(process.env.FREE_MEMBER_WHATSAPP_ENABLED || "").trim().toLowerCase() === "true";
}

export function getDelayMinutes(): number {
  const n = Number(process.env.FREE_MEMBER_WHATSAPP_DELAY_MINUTES);
  return Number.isFinite(n) && n >= 0 ? n : 30;
}

/** Accounts created before this are never messaged. Null when unset or invalid. */
export function getStartDate(): Date | null {
  const raw = String(process.env.FREE_MEMBER_WHATSAPP_START_DATE || "").trim();
  if (!raw) return null;
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T00:00:00+05:30` : raw);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function getTestNumbers(): Set<string> {
  const raw = process.env.FREE_MEMBER_WHATSAPP_TEST_NUMBERS || "";
  const out = new Set<string>();
  for (const part of raw.split(",")) {
    const n = normalizeMobileToE164(part);
    if (n) out.add(n);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Pure helpers (unit tested)
// ---------------------------------------------------------------------------

/**
 * Returns the number in E.164 form ("+919876543210") or null when it is not a
 * valid mobile number with a country code. Signup only collects Indian
 * numbers, so 10-digit numbers (optionally prefixed with 0 or 91) are read as
 * Indian mobiles. Other countries are accepted only when written with "+".
 */
export function normalizeMobileToE164(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const trimmed = input.trim();
  if (!trimmed) return null;
  const hasPlus = trimmed.startsWith("+");
  const digits = trimmed.replace(/\D/g, "");
  if (!digits) return null;

  let national: string | null = null;
  if (digits.length === 10) national = digits;
  else if (digits.length === 11 && digits.startsWith("0")) national = digits.slice(1);
  else if (digits.length === 12 && digits.startsWith("91")) national = digits.slice(2);

  if (national !== null) {
    return /^[6-9]\d{9}$/.test(national) ? `+91${national}` : null;
  }
  if (hasPlus && /^[1-9]\d{7,14}$/.test(digits) && !digits.startsWith("91")) {
    return `+${digits}`;
  }
  return null;
}

export type MemberForWhatsapp = {
  id: string;
  first_name?: string | null;
  last_name?: string | null;
  phone?: string | null;
  role?: string | null;
  status?: string | null;
  created_at?: string | null;
};

export type Eligibility =
  | { eligible: true; destination: string; firstName: string; fullName: string }
  | { eligible: false; reason: string };

/** Checks made at send time: still an active free member, new since the start date, valid number. */
export function checkEligibility(member: MemberForWhatsapp | null | undefined, startDate: Date | null = getStartDate()): Eligibility {
  if (!member) return { eligible: false, reason: "member_not_found" };
  if (member.role !== "free_subscriber") return { eligible: false, reason: `not_free_member:${member.role ?? "none"}` };
  if (member.status !== "active") return { eligible: false, reason: `not_active:${member.status ?? "none"}` };
  if (!startDate) return { eligible: false, reason: "start_date_not_set" };
  const createdAt = member.created_at ? new Date(member.created_at) : null;
  if (!createdAt || Number.isNaN(createdAt.getTime()) || createdAt < startDate) {
    return { eligible: false, reason: "created_before_start_date" };
  }
  const destination = normalizeMobileToE164(member.phone ?? "");
  if (!destination) return { eligible: false, reason: "invalid_mobile_number" };

  const firstName = String(member.first_name ?? "").trim() || "there";
  const fullName =
    [member.first_name, member.last_name].map((s) => String(s ?? "").trim()).filter(Boolean).join(" ") || firstName;
  return { eligible: true, destination, firstName, fullName };
}

export function buildAiSensyPayload(apiKey: string, e: { destination: string; firstName: string; fullName: string }) {
  return {
    apiKey,
    campaignName: FREE_MEMBER_CAMPAIGN_NAME,
    destination: e.destination,
    userName: e.fullName,
    templateParams: [e.firstName],
    source: FREE_MEMBER_SOURCE,
    tags: [FREE_MEMBER_TAG],
  };
}

export type SendOutcome =
  | { kind: "submitted"; messageId: string | null; response: unknown }
  /** Safe to try again later (the request was not accepted). */
  | { kind: "retry"; error: string; response?: unknown }
  /** Will not succeed by retrying: invalid number, opted out, bad request, rejected. */
  | { kind: "failed"; error: string; response?: unknown }
  /** Request may have been accepted: never resend automatically. */
  | { kind: "needs_review"; error: string };

const NOT_SENT_NETWORK_CODES = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "EHOSTUNREACH", "ENETUNREACH"]);
const TIMEOUT_CODES = new Set(["ECONNABORTED", "ETIMEDOUT", "ECONNRESET", "ESOCKETTIMEDOUT", "EPIPE"]);

/** Classifies an AiSensy response or axios error. */
export function classifySendResult(input: { status?: number; data?: any; errorCode?: string; errorMessage?: string }): SendOutcome {
  const { status, data, errorCode, errorMessage } = input;

  if (status === undefined) {
    const code = errorCode || "";
    if (NOT_SENT_NETWORK_CODES.has(code)) return { kind: "retry", error: `${code}: ${errorMessage || "connection failed"}` };
    if (TIMEOUT_CODES.has(code) || /timeout/i.test(errorMessage || "")) {
      return { kind: "needs_review", error: `${code || "TIMEOUT"}: ${errorMessage || "no response from AiSensy"}` };
    }
    // Unknown failure after the request may have left: treat as ambiguous.
    return { kind: "needs_review", error: `${code || "UNKNOWN"}: ${errorMessage || "request failed"}` };
  }

  const message = typeof data === "object" && data ? String(data.message ?? data.error ?? data.errorMessage ?? "") : String(data ?? "");

  if (status >= 200 && status < 300) {
    if (String(data?.success).toLowerCase() === "false") {
      return { kind: "failed", error: message || "AiSensy rejected the request", response: data };
    }
    const messageId = data?.submitted_message_id ?? data?.submittedMessageId ?? data?.messageId ?? data?.id ?? null;
    return { kind: "submitted", messageId: messageId ? String(messageId) : null, response: data };
  }
  if (status === 429 || status >= 500) {
    return { kind: "retry", error: `HTTP ${status}${message ? `: ${message}` : ""}`, response: data };
  }
  return { kind: "failed", error: `HTTP ${status}${message ? `: ${message}` : ""}`, response: data };
}

export function nextRetryAt(attemptsMade: number, from: Date = new Date()): Date | null {
  if (attemptsMade >= MAX_ATTEMPTS) return null;
  const idx = Math.min(Math.max(attemptsMade - 1, 0), RETRY_DELAYS_MINUTES.length - 1);
  return new Date(from.getTime() + RETRY_DELAYS_MINUTES[idx] * 60_000);
}

function maskNumber(n: string | null | undefined) {
  const s = String(n ?? "");
  return s.length > 4 ? `${"*".repeat(s.length - 4)}${s.slice(-4)}` : "****";
}

// ---------------------------------------------------------------------------
// Queueing (called from registration; never throws)
// ---------------------------------------------------------------------------

/**
 * Queues the welcome message for a member who has just completed a first-time
 * free registration. Never throws: a failure here must not affect signup.
 */
export async function queueFreeMemberWhatsapp(userId: string | null | undefined, phone?: string | null): Promise<void> {
  try {
    if (!userId || !isFreeMemberWhatsappEnabled()) return;
    if (!getStartDate()) {
      console.warn("[free-member-whatsapp] FREE_MEMBER_WHATSAPP_START_DATE is not set; nothing queued");
      return;
    }

    const testNumbers = getTestNumbers();
    if (testNumbers.size > 0) {
      const normalized = normalizeMobileToE164(phone ?? "");
      if (!normalized || !testNumbers.has(normalized)) return; // test mode: only designated numbers
    }

    const scheduledAt = new Date(Date.now() + getDelayMinutes() * 60_000).toISOString();
    const { error } = await supabase.from(JOBS_TABLE).upsert(
      {
        user_id: userId,
        campaign_key: FREE_MEMBER_CAMPAIGN_KEY,
        status: "queued",
        scheduled_at: scheduledAt,
        next_attempt_at: scheduledAt,
      },
      { onConflict: "user_id,campaign_key", ignoreDuplicates: true },
    );
    if (error) console.error("[free-member-whatsapp] queue failed:", error.message);
  } catch (e: any) {
    console.error("[free-member-whatsapp] queue failed:", e?.message || e);
  }
}

// ---------------------------------------------------------------------------
// Sending (background job)
// ---------------------------------------------------------------------------

async function updateJob(id: string, fields: Record<string, unknown>) {
  const { error } = await supabase
    .from(JOBS_TABLE)
    .update({ ...fields, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) console.error("[free-member-whatsapp] job update failed:", id, error.message);
}

async function sendToAiSensy(payload: ReturnType<typeof buildAiSensyPayload>): Promise<SendOutcome> {
  try {
    const res = await axios.post(config.aisensy_endpoint, payload, {
      timeout: REQUEST_TIMEOUT_MS,
      headers: { "Content-Type": "application/json" },
      validateStatus: () => true,
    });
    return classifySendResult({ status: res.status, data: res.data });
  } catch (e: any) {
    return classifySendResult({ errorCode: e?.code, errorMessage: e?.message });
  }
}

async function processJob(job: any): Promise<void> {
  // Claim the row so no other run sends it.
  const attempts = Number(job.attempts || 0) + 1;
  const { data: claimed, error: claimErr } = await supabase
    .from(JOBS_TABLE)
    .update({ status: "processing", locked_at: new Date().toISOString(), attempts, updated_at: new Date().toISOString() })
    .eq("id", job.id)
    .eq("status", job.status)
    .select("id")
    .maybeSingle();
  if (claimErr || !claimed) return;

  if (Date.now() - new Date(job.scheduled_at).getTime() > MAX_LATENESS_MS) {
    await updateJob(job.id, { status: "skipped", skip_reason: "too_late", locked_at: null });
    return;
  }

  const { data: member, error: memberErr } = await supabase
    .from("users")
    .select("id, first_name, last_name, phone, role, status, created_at")
    .eq("id", job.user_id)
    .maybeSingle();
  if (memberErr) {
    const retryAt = nextRetryAt(attempts);
    await updateJob(job.id, retryAt
      ? { status: "retry", next_attempt_at: retryAt.toISOString(), last_error: `member lookup: ${memberErr.message}`, locked_at: null }
      : { status: "failed", last_error: `member lookup: ${memberErr.message}`, locked_at: null });
    return;
  }

  const eligibility = checkEligibility(member as MemberForWhatsapp | null);
  if (!eligibility.eligible) {
    await updateJob(job.id, { status: "skipped", skip_reason: eligibility.reason, locked_at: null });
    return;
  }

  const apiKey = process.env.AISENSY_API_KEY;
  if (!apiKey) {
    await updateJob(job.id, { status: "retry", next_attempt_at: new Date(Date.now() + 60 * 60_000).toISOString(), last_error: "AISENSY_API_KEY is not set", attempts: attempts - 1, locked_at: null });
    return;
  }

  const outcome = await sendToAiSensy(buildAiSensyPayload(apiKey, eligibility));
  const base = { destination: eligibility.destination, locked_at: null };

  switch (outcome.kind) {
    case "submitted":
      await updateJob(job.id, { ...base, status: "submitted", aisensy_message_id: outcome.messageId, aisensy_response: outcome.response ?? null, submitted_at: new Date().toISOString(), last_error: null });
      console.log(`[free-member-whatsapp] submitted for user ${job.user_id} (${maskNumber(eligibility.destination)})`);
      return;
    case "retry": {
      const retryAt = nextRetryAt(attempts);
      await updateJob(job.id, retryAt
        ? { ...base, status: "retry", next_attempt_at: retryAt.toISOString(), last_error: outcome.error, aisensy_response: (outcome.response as any) ?? null }
        : { ...base, status: "failed", last_error: outcome.error, aisensy_response: (outcome.response as any) ?? null });
      return;
    }
    case "failed":
      await updateJob(job.id, { ...base, status: "failed", last_error: outcome.error, aisensy_response: (outcome.response as any) ?? null });
      console.warn(`[free-member-whatsapp] failed for user ${job.user_id}: ${outcome.error}`);
      return;
    case "needs_review":
      await updateJob(job.id, { ...base, status: "needs_review", last_error: outcome.error });
      console.warn(`[free-member-whatsapp] needs review for user ${job.user_id}: ${outcome.error}`);
      return;
  }
}

/** Rows left in "processing" by a stopped server may already have been sent: flag them, never resend. */
async function flagStaleProcessingJobs() {
  const cutoff = new Date(Date.now() - STALE_PROCESSING_MS).toISOString();
  const { error } = await supabase
    .from(JOBS_TABLE)
    .update({ status: "needs_review", last_error: "server stopped while sending; check AiSensy report before resending", locked_at: null, updated_at: new Date().toISOString() })
    .eq("status", "processing")
    .lt("locked_at", cutoff);
  if (error) console.error("[free-member-whatsapp] stale check failed:", error.message);
}

export async function processDueFreeMemberWhatsappJobs(limit = 20): Promise<void> {
  await flagStaleProcessingJobs();
  const { data: jobs, error } = await supabase
    .from(JOBS_TABLE)
    .select("id, user_id, status, attempts, scheduled_at")
    .eq("campaign_key", FREE_MEMBER_CAMPAIGN_KEY)
    .in("status", ["queued", "retry"])
    .lte("next_attempt_at", new Date().toISOString())
    .order("next_attempt_at", { ascending: true })
    .limit(limit);
  if (error) {
    console.error("[free-member-whatsapp] fetch due jobs failed:", error.message);
    return;
  }
  for (const job of jobs || []) {
    try {
      await processJob(job);
    } catch (e: any) {
      console.error("[free-member-whatsapp] job error:", job.id, e?.message || e);
    }
  }
}

let running = false;
let started = false;

/** Starts the once-a-minute sender. Does nothing unless FREE_MEMBER_WHATSAPP_ENABLED=true. */
export function startFreeMemberWhatsappJob(): void {
  if (started) return;
  started = true;
  const tick = async () => {
    if (running || !isFreeMemberWhatsappEnabled()) return;
    running = true;
    try {
      await processDueFreeMemberWhatsappJobs();
    } catch (e: any) {
      console.error("[free-member-whatsapp] run failed:", e?.message || e);
    } finally {
      running = false;
    }
  };
  setInterval(tick, 60_000);
  void tick();
}
