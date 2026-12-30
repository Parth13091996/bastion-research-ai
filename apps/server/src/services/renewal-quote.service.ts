import { supabase } from '../supabase';
import { checkoutAmount } from './core-checkout.service';
import { CORE_INTRO_PLAN_ID } from './premium-access.service';

/** CORE Annual: the plan members of the one-time 3-month CORE offer renew to. */
export const CORE_ANNUAL_PLAN_ID = 3;

export type RenewalQuote = {
  planId: number;
  planName: string | null;
  amount: number;
};

/**
 * The plan a member renews to: their current plan, except the one-time
 * introductory CORE plan, which can only be bought once and renews to CORE Annual.
 */
export function renewalPlanIdFor(currentPlanId: unknown): number | null {
  const id = Number(currentPlanId);
  if (!Number.isFinite(id) || id <= 0) return null;
  return id === CORE_INTRO_PLAN_ID ? CORE_ANNUAL_PLAN_ID : id;
}

/**
 * The amount the website would charge this member to renew today, without a
 * coupon, computed with the same code as checkout. Returns null when it cannot
 * be worked out; callers then leave the amount out rather than guess.
 */
export async function getRenewalQuote(user: {
  id: string;
  plan_id?: number | string | null;
  subscription_end_date?: string | null;
}): Promise<RenewalQuote | null> {
  try {
    const planId = renewalPlanIdFor(user.plan_id);
    if (!planId) return null;
    const { data: plan, error } = await supabase
      .from('membership_plans')
      .select('plan_id, plan_code, plan_name, price_amount')
      .eq('plan_id', planId)
      .maybeSingle();
    if (error || !plan) return null;
    const amount = await checkoutAmount(plan, user);
    if (!Number.isFinite(amount) || amount <= 0) return null;
    return { planId, planName: (plan as any).plan_name ?? null, amount };
  } catch (e: any) {
    console.error('[renewal-quote] failed for user', user?.id, e?.message || e);
    return null;
  }
}

export function formatInr(amount: number): string {
  return `₹${amount.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}
