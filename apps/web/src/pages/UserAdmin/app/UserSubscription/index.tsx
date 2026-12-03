import {
  createCashfreeOrder,
  fetchPlans,
  updateUser,
  verifyPan,
} from "@/api/onboarding-apis";
import Modal from "@/components/core/Modal";
import { useAuth } from "@/contexts/AuthContext";
import { useLoader } from "@/hooks/use-loader";
import { useSubscription } from "@/hooks/use-subscription";
import AgreementStep from "@/pages/Register/Steps/AgreementStep";
import PaymentStep from "@/pages/Register/Steps/PaymentStep";
import { PAN_REGEX, getFeatureKey } from "@/utils";
import { Config } from "@/utils/config";
import { load } from "@cashfreepayments/cashfree-js";
import { Sparkles } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import KycStep from "./SubscriptionKYCStep";
import CurrentPlanCard from "./CurrentPlanCard";
import PlansGrid from "./PlansGrid";

const Subscription = () => {
  const { user, refetchUser, isAuthenticated, isLoading } = useAuth();
  const {
    data: subscription,
    isLoading: isSubscriptionLoading,
    isError: isSubscriptionError,
  } = useSubscription() as { data: (SubscriptionData & { can_purchase_core: boolean }) | undefined } & {
    isLoading: boolean;
    isError: boolean;
  };
  const loader = useLoader();
  const navigate = useNavigate();
  // Redirect if not authenticated
  useEffect(() => {
    if (!isAuthenticated && !isLoading) {
      navigate("/");
    }
  }, [isAuthenticated, isLoading, navigate]);

  const [isPlansLoading, setIsPlansLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [checkingOut, setCheckingOut] = useState<string | null>(null);

  const [kycModalOpen, setKycModalOpen] = useState(false);
  const [kycStep, setKycStep] = useState<"kyc" | "agreement" | "payment">("kyc");
  const [kycError, setKycError] = useState<string | null>(null);
  const [kycSubmitting, setKycSubmitting] = useState(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [paymentLoading, setPaymentLoading] = useState(false);
  const [pendingPlan, setPendingPlan] = useState<Plan | null>(null);
  const [kycVerification, setKycVerification] =
    useState<PanVerificationSummary | null>(null);

  const userPan = (user?.pan_card_number || "").toUpperCase();
  const hasSignedAgreement =
    user?.status === "agreement_signed" ||
    user?.status === "active" ||
    Boolean((user as any)?.agreement_signed_at);
  const hasDigioDocuments = Array.isArray((user as any)?.digio_documents)
    ? (user as any).digio_documents.length > 0
    : false;
  const [upgradeForm, setUpgradeForm] = useState<UpgradeFormState>({
    panCard: userPan,
    agreeToTerms: false,
    agreementSignatureUrl: undefined,
    agreementSignaturePath: undefined,
    agreementSignedAt: undefined,
  });


  const currentPlanCode =
    subscription?.subscription?.plan_code || "freemium"
  useEffect(() => {
    const loadPlans = async () => {
      setIsPlansLoading(true);
      setError(null);
      try {
        const apiPlans = await fetchPlans();
        setPlans(apiPlans || []);
      } catch (e: any) {
        setError(e?.response?.data?.message || "Failed to load plans");
      } finally {
        setIsPlansLoading(false);
      }
    };
    loadPlans();
  }, []);

  useEffect(() => {
    setUpgradeForm((prev) => ({ ...prev, panCard: userPan }));
  }, [userPan]);

  const planMatchesCurrent = (plan: string) => {
    return plan === currentPlanCode;
  };


  const expireNextRenewal =
    subscription?.subscription?.expireNextRenewal ||
    user?.subscription_end_date ||
    null;

  const isExpired = useMemo(() => {
    if (!expireNextRenewal) return false;
    const exp = new Date(expireNextRenewal);
    if (isNaN(exp.getTime())) return false;
    return exp.getTime() < new Date().setHours(0, 0, 0, 0);
  }, [expireNextRenewal]);

  const renewalEligible = useMemo(() => {
    if (!expireNextRenewal) return false;

    const exp = new Date(expireNextRenewal);
    if (isNaN(exp.getTime())) return false;

    const today = new Date();
    const msLeft = exp.getTime() - today.getTime();
    const daysLeft = Math.ceil(msLeft / (1000 * 60 * 60 * 24));
    return daysLeft <= 30;
  }, [expireNextRenewal]);

  const discountRenewalEligible = useMemo(() => {
    if (!expireNextRenewal) return false;

    const exp = new Date(expireNextRenewal);
    if (isNaN(exp.getTime())) return false;

    const today = new Date();
    const msLeft = exp.getTime() - today.getTime();
    const daysLeft = Math.ceil(msLeft / (1000 * 60 * 60 * 24));
    return daysLeft <= 7 && daysLeft >= -30;
  }, [expireNextRenewal]);

  const availablePlans = useMemo(() => {
    if (!plans.length) return [];
    return plans.filter((plan) => {
      const planCode = (plan.plan_code || "").toLowerCase();
      const isFree = String(plan.amount) === "0" || planCode === "freemium";
      if (isFree) return false;
      const featureKey = getFeatureKey(plan);

      // If user's plan is expired, or they already have/had CORE or CORE Annual,
      // hide the one-time CORE plan so only the Annual plan is shown.
      const hasOrHadCore =
        currentPlanCode === "core" ||
        currentPlanCode === "core_annual" ||
        user?.membership_plans?.plan_code === "core" ||
        user?.membership_plans?.plan_code === "core_annual" ||
        (Array.isArray(user?.membership_plans) &&
          user?.membership_plans.some(
            (p: any) =>
              p?.plan_code === "core" || p?.plan_code === "core_annual"
          ));

      if (
        featureKey === "core" &&
        (isExpired || hasOrHadCore || currentPlanCode === "core_annual")
      ) {
        return false;
      }

      return true;
    });
  }, [plans, hasSignedAgreement, currentPlanCode, user, isExpired]);

  const startUpgradeFlow = (plan: Plan) => {
    setPendingPlan(plan);
    if (typeof window !== "undefined") {
      try {
        localStorage.setItem("selectedPlan", String(plan.code || plan.plan_id || ""));
        if (plan.plan_code) {
          localStorage.setItem("selectedPlanCode", String(plan.plan_code));
        }
      } catch { }
    }
    setUpgradeForm((prev) => ({
      ...prev,
      panCard: userPan,
      agreeToTerms: false,
      agreementSignatureUrl: undefined,
      agreementSignaturePath: undefined,
      agreementSignedAt: undefined,
    }));
    setKycVerification(null);
    setKycStep("kyc");
    setKycError(null);
    setKycSubmitting(false);
    setPaymentError(null);
    setPaymentLoading(false);
    setKycModalOpen(true);
  };

  const handleKycModalClose = () => {
    setKycModalOpen(false);
    setKycStep("kyc");
    setKycError(null);
    setKycSubmitting(false);
    setPaymentError(null);
    setPaymentLoading(false);
    setUpgradeForm((prev) => ({
      ...prev,
      agreeToTerms: false,
      panCard: userPan,
      agreementSignatureUrl: undefined,
      agreementSignaturePath: undefined,
      agreementSignedAt: undefined,
    }));
    setKycVerification(null);
    setPendingPlan(null);
  };

  const handleKycSubmit = async () => {
    const pan = upgradeForm.panCard.trim().toUpperCase();
    if (!PAN_REGEX.test(pan)) {
      setKycError("Please enter a valid PAN (e.g. ABCDE1234F)");
      return;
    }
    if (!user?.id) {
      setKycError("User details not available. Please re-login and try again.");
      return;
    }
    const fullName = `${user?.first_name || ""} ${user?.last_name || ""}`
      .trim()
      .replace(/\s+/g, " ");
    if (!fullName) {
      setKycError("Please update your name in the profile before proceeding.");
      return;
    }

    setKycSubmitting(true);
    setKycError(null);
    try {
      const data = await verifyPan({
        pan,
        name: fullName,
      });

      const verification: PanVerificationSummary = {
        referenceId: data.referenceId,
        valid: Boolean(data.valid),
        status: data.status,
        registeredName: data.registeredName,
        nameMatchScore: data.nameMatchScore,
        message: data.message,
        checkedAt: new Date().toISOString(),
      };
      setKycVerification(verification);

      if (!verification.valid) {
        setKycError(
          verification.message ||
          "We could not verify this PAN. Please double-check the details."
        );
        return;
      }

      toast.success("PAN verified successfully");

      if (pendingPlan && typeof window !== "undefined") {
        try {
          localStorage.setItem("selectedPlan", String(pendingPlan.code || pendingPlan.plan_id || ""));
          if (pendingPlan.plan_code) {
            localStorage.setItem("selectedPlanCode", String(pendingPlan.plan_code));
          }
        } catch { }
      }

      await updateUser(String(user.id), {
        pan_card_number: pan,
      });
      setUpgradeForm((prev) => ({ ...prev, panCard: pan }));
      await refetchUser();
      setKycStep("payment");
    } catch (err: any) {
      const message =
        err?.response?.data?.error || err?.message || "Failed to update PAN";
      setKycError(message);
    } finally {
      setKycSubmitting(false);
    }
  };

  const handleAgreementBack = () => {
    setKycStep("kyc");
    setUpgradeForm((prev) => ({
      ...prev,
      agreeToTerms: false,
      agreementSignatureUrl: undefined,
      agreementSignaturePath: undefined,
      agreementSignedAt: undefined,
    }));
    setKycError(null);
  };

  const handleAgreementComplete = () => {
    setKycStep("payment");
    setKycError(null);
  };

  const handlePaymentBack = () => {
    setPaymentError(null);
    setKycStep("kyc");
  };

  const handlePaymentClose = () => {
    setKycModalOpen(false);
    setKycStep("kyc");
    setKycError(null);
    setPaymentError(null);
    setPaymentLoading(false);
    setUpgradeForm((prev) => ({
      ...prev,
      agreeToTerms: false,
      agreementSignatureUrl: undefined,
      agreementSignaturePath: undefined,
      agreementSignedAt: undefined,
    }));
    setPendingPlan(null);
    setKycVerification(null);
  };

  const handleSubscribe = async (
    code: string,
    amountOverride?: number,
    opts?: {
      bypassKyc?: boolean;
      panVerification?: PanVerificationSummary | null;
    }
  ) => {
    if (!user) return;
    const selectedPlan = availablePlans.find((p) => p.code === code);
    if (!selectedPlan) return;

    const hasKyc = PAN_REGEX.test(userPan);
    const isPaidPlan =
      selectedPlan.amount > 0 && selectedPlan.plan_code !== "freemium";

    if (isPaidPlan) {
      setPendingPlan(selectedPlan);
      if (typeof window !== "undefined") {
        try {
          localStorage.setItem("selectedPlan", String(selectedPlan.code || selectedPlan.plan_id || ""));
          if (selectedPlan.plan_code) {
            localStorage.setItem("selectedPlanCode", String(selectedPlan.plan_code));
          }
        } catch { }
      }
      setPaymentError(null);
      setPaymentLoading(false);
      setKycError(null);
      setKycSubmitting(false);

      if (!hasKyc && !opts?.bypassKyc) {
        startUpgradeFlow(selectedPlan);
        return;
      }

      setKycStep("payment");
      setKycModalOpen(true);
      return;
    }

    try {
      setCheckingOut(selectedPlan.code);
      const orderResponse = await loader.withLoader(
        createCashfreeOrder({
          plan: selectedPlan.code,
          customer_id: String(user.id),
          customer_email: user.email,
          customer_phone: user.phone,
          return_url: `${window.location.origin}/payment/success?order_id={order_id}`,
          // Let the server compose return_url with order_id for reconciliation
          source: "subscription",
          discount_amount:
            typeof amountOverride === "number" ? amountOverride : selectedPlan.amount,
          metadata: opts?.panVerification
            ? {
              panReference: opts?.panVerification?.referenceId || null,
              panStatus: opts?.panVerification?.status || null,
            }
            : undefined,
        })
      );

      const cashfree = await load({ mode: Config.cashfree_environment });
      const paymentSessionId = (orderResponse as any)?.order
        ?.payment_session_id;
      if (!paymentSessionId) throw new Error("Payment session not created");
      await cashfree.checkout({
        paymentSessionId,
        redirectTarget: "_self",
      });
    } catch (e: any) {
      setError(
        e?.response?.data?.message || e?.message || "Failed to start checkout"
      );
    } finally {
      setCheckingOut(null);
    }
  };

  const onFreePlan =
    currentPlanCode === "freemium" ||
    user?.membership_plans?.plan_code === "freemium";

  const hasAnyPlan = Boolean(currentPlanCode);

  if (!isAuthenticated) {
    return null;
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-red-50 via-white to-rose-50 p-3 sm:p-4 lg:p-6">
      <div className="max-w-6xl mx-auto">
        <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center mb-6 sm:mb-8 gap-4">
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight flex items-center gap-2">
              <Sparkles className="h-5 w-5 sm:h-6 sm:w-6 text-red-500" /> Plans
              & Pricing
            </h1>
            <p className="text-sm sm:text-base text-muted-foreground mt-2">
              Choose the plan that fits you best
            </p>
          </div>
        </div>

        {/* Current Plan */}
        <CurrentPlanCard
          isLoading={isSubscriptionLoading}
          isError={isSubscriptionError}
          subscription={subscription}
          hasAnyPlan={hasAnyPlan}
          onFreePlan={onFreePlan}
          currentPlanCode={currentPlanCode}
          isExpired={isExpired}
        />

        {/* Plans Grid */}
        <PlansGrid
          availablePlans={availablePlans}
          isPlansLoading={isPlansLoading}
          error={error}
          planMatchesCurrent={planMatchesCurrent}
          renewalEligible={renewalEligible}
          discountRenewalEligible={discountRenewalEligible}
          checkingOut={checkingOut}
          handleSubscribe={handleSubscribe}
          isExpired={isExpired}
          currentPlanCode={currentPlanCode}
        />
      </div>

      <Modal
        open={kycModalOpen}
        onOpenChange={(open) => {
          if (!open) handlePaymentClose();
          else setKycModalOpen(true);
        }}
        title={
          kycStep === "kyc"
            ? "Complete KYC to upgrade"
            : kycStep === "payment"
              ? "Complete payment"
              : undefined
        }
        className={kycStep === "kyc" ? "sm:max-w-lg" : "sm:max-w-3xl"}
        onOpenAutoFocus={(e) => {
          if (kycStep === "payment" && window.innerWidth < 768) {
            e.preventDefault();
          }
        }}
      >
        {kycStep === "kyc" ? (
          <KycStep
            upgradeForm={upgradeForm}
            setUpgradeForm={setUpgradeForm}
            kycVerification={kycVerification}
            kycError={kycError}
            kycSubmitting={kycSubmitting}
            setKycVerification={setKycVerification}
            setKycError={setKycError}
            handleKycModalClose={handleKycModalClose}
            handleKycSubmit={handleKycSubmit}
          />
        ) : kycStep === "agreement" ? (
          <AgreementStep
            agreeToTerms={upgradeForm.agreeToTerms}
            formData={user}
            onBack={handleAgreementBack}
            onNext={handleAgreementComplete}
            updateFormData={(field, value) =>
              setUpgradeForm((prev) => ({ ...prev, [field]: value }))
            }
          />
        ) : (
          <PaymentStep
            plans={availablePlans}
            selectedPlan={pendingPlan?.code || ""}
            isLoading={paymentLoading}
            error={paymentError}
            formData={{
              email: user?.email || "",
              phone: user?.phone || "",
              password: "",
              confirmPassword: "",
              otp: [],
              firstName: user?.first_name || "",
              lastName: user?.last_name || "",
              dateOfBirth: user?.date_of_birth || "",
              address1: user?.address_1 || "",
              address2: user?.address_2 || "",
              state: user?.state || "",
              city: user?.city || "",
              pinCode: user?.pin_code || "",
              company: user?.company || "",
              panCard: upgradeForm.panCard || userPan,
              panVerification:
                kycVerification ||
                (PAN_REGEX.test(upgradeForm.panCard || userPan)
                  ? { valid: true }
                  : null),
              agreeToTerms: true,
              selectedPlan: pendingPlan?.code || "",
              role: user?.role,
            }}
            onBack={handlePaymentBack}
            onClose={handlePaymentClose}
            setError={setPaymentError as any}
            setIsLoading={setPaymentLoading}
          />
        )}
      </Modal>
    </div>
  );
};

export default Subscription;
