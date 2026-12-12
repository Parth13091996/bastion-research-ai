import { Request, Response } from "express";
import { supabase } from "../supabase";

export const getCoupons = async (_: any, res: Response) => {
  const { data, error } = await supabase.from("coupons").select("*");
  if (error) {
    return res.status(500).json({ error: error.message });
  }
  return res.status(200).json(data || []);
};

export const createCoupon = async (req: Request, res: Response) => {
  const { coupon_code, discount_type, discount_value, expiry_date, max_uses, active } = req.body;
  const normalizedCode =
    typeof coupon_code === "string" ? coupon_code.trim().toUpperCase() : coupon_code;
  const { data, error } = await supabase
    .from("coupons")
    .insert([{ coupon_code: normalizedCode, discount_type, discount_value, expiry_date, active, max_uses }])
    .select();

  if (error) {
    return res.status(500).json({ error: error.message });
  }
  res.status(201).json(data);
};

export const updateCoupon = async (req: Request, res: Response) => {
  const { id } = req.params;
  const { coupon_code, discount_type, discount_value, expiry_date, max_uses, active } = req.body;
  const normalizedCode =
    typeof coupon_code === "string" ? coupon_code.trim().toUpperCase() : coupon_code;
  const { data, error } = await supabase
    .from("coupons")
    .update({ coupon_code: normalizedCode, discount_type, discount_value, expiry_date, max_uses, active })
    .eq("coupon_id", id)
    .select();

  if (error) {
    return res.status(500).json({ error: error.message });
  }
  res.status(200).json(data);
};

export const createBulkCoupons = async (req: Request, res: Response) => {
  const { codes } = req.body as { codes?: string[] };

  if (!Array.isArray(codes) || codes.length === 0) {
    return res
      .status(400)
      .json({ error: "codes must be a non-empty array of strings" });
  }

  // Normalize: trim, uppercase (for PAN), remove blanks and duplicates
  const normalized = Array.from(
    new Set(
      codes
        .map((c) => (typeof c === "string" ? c.trim().toUpperCase() : ""))
        .filter((c) => c.length > 0)
    )
  );

  if (normalized.length === 0) {
    return res
      .status(400)
      .json({ error: "No valid coupon codes provided" });
  }

  const payload = normalized.map((coupon_code) => ({
    coupon_code,
    discount_type: "percentage",
    discount_value: 100,
    expiry_date: null,
    active: true,
    max_uses: 1,
  }));

  const { data, error } = await supabase
    .from("coupons")
    .insert(payload)
    .select();

  if (error) {
    return res.status(500).json({ error: error.message });
  }

  res.status(201).json(data);
};

export const deleteCoupon = async (req: Request, res: Response) => {
  const { id } = req.params;
  const { data, error } = await supabase
    .from("coupons")
    .delete()
    .eq("coupon_id", id)
    .select();

  if (error) {
    return res.status(500).json({ error: error.message });
  }
  res.status(200).json(data);
};

export const validateCoupon = async (req: Request, res: Response) => {
  const { code } = req.query;

  if (!code || typeof code !== "string" || !code.trim()) {
    return res.status(400).json({ error: "Coupon code is required" });
  }

  const normalized = code.trim().toUpperCase();

  let { data, error } = await supabase
    .from("coupons")
    .select("*")
    .ilike("coupon_code", normalized)
    .maybeSingle();

  // If query string had an unencoded '+' (decoded by Express as space), also check '+'
  if (!error && !data && normalized.includes(" ")) {
    const plusVariant = normalized.replace(/ /g, "+");
    const retry = await supabase
      .from("coupons")
      .select("*")
      .ilike("coupon_code", plusVariant)
      .maybeSingle();
    data = retry.data;
    error = retry.error;
  }

  // Fallback for coupons stored with leading/trailing or multiple spaces in DB
  if (!error && !data) {
    const collapsed = normalized.replace(/\s+/g, " ");
    const pattern = `%${collapsed.split(" ").join("%")}%`;
    const { data: candidates, error: candError } = await supabase
      .from("coupons")
      .select("*")
      .ilike("coupon_code", pattern)
      .limit(20);
    if (candError) {
      error = candError;
    } else if (Array.isArray(candidates)) {
      data =
        candidates.find(
          (row: any) =>
            String(row?.coupon_code || "")
              .trim()
              .replace(/\s+/g, " ")
              .toUpperCase() === collapsed
        ) || null;
    }
  }

  if (error) {
    return res.status(500).json({ error: error.message });
  }

  if (!data) {
    return res.status(404).json({ error: "Invalid coupon code" });
  }

  // Check if coupon usage limit reached
  const maxUses = typeof data.max_uses === "number" ? data.max_uses : null;
  const usedCount = typeof data.used_count === "number" ? data.used_count : 0;

  if (maxUses !== null && usedCount >= maxUses) {
    // Auto-deactivate coupon if it reached max uses
    if (data.active) {
      await supabase
        .from("coupons")
        .update({ active: false })
        .eq("coupon_id", data.coupon_id);
    }
    return res.status(400).json({ error: "Coupon usage limit reached" });
  }

  if (!data.active) {
    return res.status(400).json({ error: "Coupon is no longer active" });
  }

  // Check if coupon is expired
  if (data.expiry_date && new Date(data.expiry_date) < new Date()) {
    return res.status(400).json({ error: "Coupon has expired" });
  }

  res.status(200).json(data);
};

export const claimCouponUsage = async (couponCode: string) => {
  if (!couponCode || !couponCode.trim()) return null;
  const normalized = couponCode.trim().toUpperCase();

  for (let attempt = 0; attempt < 5; attempt++) {
    const { data: coupon, error: fetchError } = await supabase
      .from("coupons")
      .select("coupon_id, coupon_code, used_count, max_uses, active, expiry_date")
      .ilike("coupon_code", normalized)
      .maybeSingle();

    if (fetchError) {
      throw new Error(`Failed to fetch coupon: ${fetchError.message}`);
    }
    if (!coupon) {
      throw new Error("Invalid coupon code");
    }
    if (!coupon.active) {
      throw new Error("Coupon is no longer active");
    }
    if (coupon.expiry_date && new Date(coupon.expiry_date) < new Date()) {
      throw new Error("Coupon has expired");
    }

    const currentCount = typeof coupon.used_count === "number" ? coupon.used_count : 0;
    const maxUses = typeof coupon.max_uses === "number" ? coupon.max_uses : null;

    if (maxUses !== null && currentCount >= maxUses) {
      await supabase
        .from("coupons")
        .update({ active: false, updated_at: new Date().toISOString() })
        .eq("coupon_id", coupon.coupon_id)
        .eq("active", true);
      throw new Error("Coupon usage limit reached");
    }

    const newUsedCount = currentCount + 1;
    const shouldDeactivate = maxUses !== null && newUsedCount >= maxUses;

    // Atomic compare-and-swap update so concurrent redemptions cannot exceed max_uses
    let updateQuery = supabase
      .from("coupons")
      .update({
        used_count: newUsedCount,
        active: shouldDeactivate ? false : true,
        updated_at: new Date().toISOString(),
      })
      .eq("coupon_id", coupon.coupon_id)
      .eq("active", true);

    if (typeof coupon.used_count === "number") {
      updateQuery = updateQuery.eq("used_count", coupon.used_count);
    } else {
      updateQuery = updateQuery.is("used_count", null);
    }

    const { data: updated, error: updateError } = await updateQuery
      .select("coupon_id, coupon_code, used_count, max_uses, active")
      .maybeSingle();

    if (updateError) {
      throw new Error(`Failed to update coupon usage: ${updateError.message}`);
    }

    if (updated) {
      return updated;
    }
  }

  throw new Error("Coupon usage limit reached. Please try another coupon.");
};

export const incrementCouponUsage = async (couponCode: string) => {
  if (!couponCode || !couponCode.trim()) return;
  try {
    await claimCouponUsage(couponCode);
  } catch (err: any) {
    console.warn(`Coupon ${couponCode} usage increment skipped:`, err?.message || err);
    throw err;
  }
};
