import React, { useRef, useState, useEffect } from "react";
import { sendOtp } from "@/api/onboarding-apis";
import { Eye, EyeOff } from "lucide-react";
import { validateEmail } from "@/utils";

type RegisterField = "email" | "phone" | "password" | "confirmPassword";
type FieldErrors = Partial<Record<RegisterField, string>>;

const RegisterStep: React.FC<RegisterStepProps> = ({
  formData,
  showPassword,
  onTogglePassword,
  updateFormData,
  error,
  isLoading,
  setIsLoading,
  setError,
  nextStep,
}) => {
  const isSubmittingRef = useRef(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [cooldownSeconds, setCooldownSeconds] = useState<number | null>(() => {
    if (typeof window === "undefined") return null;
    try {
      const storedUntil = sessionStorage.getItem("bastion_otp_cooldown_until");
      if (storedUntil) {
        const remaining = Math.ceil((parseInt(storedUntil, 10) - Date.now()) / 1000);
        return remaining > 0 ? remaining : null;
      }
    } catch { }
    return null;
  });

  // Dynamic countdown timer for cooldown
  useEffect(() => {
    if (cooldownSeconds === null || cooldownSeconds <= 0) return;

    const timer = setInterval(() => {
      setCooldownSeconds((prev) => {
        if (prev === null || prev <= 1) {
          clearInterval(timer);
          try {
            sessionStorage.removeItem("bastion_otp_cooldown_until");
          } catch { }
          return null;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(timer);
  }, [cooldownSeconds !== null]);

  const validatePassword = (password: string): string | null => {
    if (password.length < 8) {
      return "Password must be at least 8 characters long.";
    }
    if (!/[A-Z]/.test(password)) {
      return "Password must contain at least 1 uppercase letter.";
    }
    if (!/[a-z]/.test(password)) {
      return "Password must contain at least 1 lowercase letter.";
    }
    if (!/[0-9]/.test(password)) {
      return "Password must contain at least 1 number.";
    }
    if (!/[!@#$%^&*(),.?":{}|<>_\-+=[\]\\/`~]/.test(password)) {
      return "Password must contain at least 1 special character.";
    }

    const weakPasswords = [
      "password",
      "password123",
      "12345678",
      "123456789",
      "admin123",
      "bastion123",
      "qwerty123",
      "pass1234",
      "abcdefgh",
    ];
    if (weakPasswords.includes(password.toLowerCase().trim())) {
      return "This password is too common or weak. Please choose a stronger password.";
    }

    return null;
  };

  const validatePhone = (rawPhone: string): string | null => {
    const cleanPhone = rawPhone.trim().replace(/\D/g, "").slice(-10);
    if (!cleanPhone) {
      return "Please enter phone.";
    }
    if (cleanPhone.length !== 10) {
      return "Mobile number must be exactly 10 digits.";
    }
    if (!/^[6-9]\d{9}$/.test(cleanPhone)) {
      return "Invalid phone number.";
    }
    if (/^(\d)\1{9}$/.test(cleanPhone)) {
      return "Invalid mobile number. Repeated digits are not allowed.";
    }
    const sequentialPatterns = ["1234567890", "0123456789", "9876543210"];
    if (sequentialPatterns.includes(cleanPhone)) {
      return "Invalid mobile number. Sequential digits are not allowed.";
    }
    return null;
  };

  const validateField = (
    field: RegisterField,
    value: string,
    values = formData
  ): string | undefined => {
    switch (field) {
      case "email":
        return validateEmail(value.trim()) || undefined;
      case "phone":
        return validatePhone(value) || undefined;
      case "password":
        if (!value.trim()) return "Please enter password.";
        return validatePassword(value) || undefined;
      case "confirmPassword":
        if (!value.trim()) return "Please enter confirm password.";
        if (values.password !== value) return "Passwords do not match.";
        return undefined;
    }
  };

  const handleFieldBlur = (field: RegisterField) => {
    const err = validateField(field, formData[field] || "");
    setFieldErrors((prev) => ({ ...prev, [field]: err }));
  };

  const handleFieldChange = (field: RegisterField, value: string) => {
    updateFormData(field, value);
    if (error) setError(null);
    setFieldErrors((prev) => {
      const next = { ...prev };
      if (prev[field]) {
        next[field] = validateField(field, value, { ...formData, [field]: value });
      }
      if (field === "password" && (formData.confirmPassword || prev.confirmPassword)) {
        next.confirmPassword = validateField("confirmPassword", formData.confirmPassword || "", {
          ...formData,
          password: value,
        });
      }
      return next;
    });
  };

  const handleRegister = async () => {
    if (isSubmittingRef.current || isLoading || cooldownSeconds !== null) return;
    setError(null);

    const trimmedEmail = formData.email.trim();
    const cleanPhone = formData.phone.trim().replace(/\D/g, "").slice(-10);

    const errors: FieldErrors = {
      email: validateField("email", trimmedEmail),
      phone: validateField("phone", cleanPhone),
      password: validateField("password", formData.password),
      confirmPassword: validateField("confirmPassword", formData.confirmPassword),
    };

    const hasFieldErrors = Object.values(errors).some(Boolean);
    if (hasFieldErrors) {
      setFieldErrors(errors);
      return;
    }
    setFieldErrors({});

    isSubmittingRef.current = true;
    setIsLoading(true);
    try {
      await sendOtp("+91" + cleanPhone, trimmedEmail);
      // Set a 30-second cooldown in sessionStorage upon successfully dispatching OTP
      const cooldownMs = 30000;
      try {
        sessionStorage.setItem(
          "bastion_otp_cooldown_until",
          String(Date.now() + cooldownMs)
        );
      } catch { }
      nextStep();
    } catch (err: any) {
      const remainingSeconds =
        err?.response?.data?.remainingSeconds ??
        err?.response?.data?.cooldown;

      const errorMessage =
        err?.response?.data?.message ||
        err?.message ||
        "An unexpected error occurred.";

      if (typeof remainingSeconds === "number" && remainingSeconds > 0) {
        setCooldownSeconds(remainingSeconds);
        try {
          sessionStorage.setItem(
            "bastion_otp_cooldown_until",
            String(Date.now() + remainingSeconds * 1000)
          );
        } catch { }
        setError(null);
      } else {
        const match =
          typeof errorMessage === "string"
            ? errorMessage.match(/(\d+)\s*second/i)
            : null;
        if (match && match[1]) {
          const secs = parseInt(match[1], 10);
          setCooldownSeconds(secs);
          try {
            sessionStorage.setItem(
              "bastion_otp_cooldown_until",
              String(Date.now() + secs * 1000)
            );
          } catch { }
          setError(null);
        } else {
          setError(errorMessage);
        }
      }
      console.error(err);
    } finally {
      setIsLoading(false);
      isSubmittingRef.current = false;
    }
  };
  return (
    <div className="space-y-6">
      <div className="text-center">
        <h2 className="text-xl font-semibold text-gray-900 mb-2">
          Start with Creating Your Free Account
        </h2>
      </div>

      <div className="space-y-4">
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">
            Email*
          </label>
          <input
            type="email"
            value={formData.email}
            onChange={(e) => handleFieldChange("email", e.target.value)}
            onBlur={() => handleFieldBlur("email")}
            className={`w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-red-500 focus:border-red-500 ${fieldErrors.email ? "border-red-500" : "border-gray-300"
              }`}
            placeholder="Enter your email"
          />
          {fieldErrors.email && (
            <p className="text-red-500 text-xs mt-1">{fieldErrors.email}</p>
          )}
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">
            Phone*
          </label>
          <div className="flex">
            <span
              className={`px-3 py-2 border rounded-l-lg bg-gray-50 ${fieldErrors.phone ? "border-red-500" : "border-gray-300"
                }`}
            >
              +91
            </span>
            <input
              type="tel"
              maxLength={10}
              value={formData.phone}
              onChange={(e) => {
                const digits = e.target.value.replace(/\D/g, "").slice(0, 10);
                handleFieldChange("phone", digits);
              }}
              onBlur={() => handleFieldBlur("phone")}
              className={`w-full flex-1 px-3 py-2 border-t border-r border-b rounded-r-lg focus:ring-2 focus:ring-red-500 focus:border-red-500 ${fieldErrors.phone ? "border-red-500" : "border-gray-300"
                }`}
              placeholder="Enter phone number"
            />
          </div>
          {fieldErrors.phone && (
            <p className="text-red-500 text-xs mt-1">{fieldErrors.phone}</p>
          )}
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">
            Password*
          </label>
          <div className="relative">
            <input
              type={showPassword ? "text" : "password"}
              value={formData.password}
              onChange={(e) => handleFieldChange("password", e.target.value)}
              onBlur={() => handleFieldBlur("password")}
              className={`w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-red-500 focus:border-red-500 pr-10 ${fieldErrors.password ? "border-red-500" : "border-gray-300"
                }`}
              placeholder="Create password"
            />
            <button
              type="button"
              onClick={onTogglePassword}
              className="absolute right-3 top-1/2 transform -translate-y-1/2"
            >
              {showPassword ? <EyeOff size={20} /> : <Eye size={20} />}
            </button>
          </div>
          {fieldErrors.password && (
            <p className="text-red-500 text-xs mt-1">{fieldErrors.password}</p>
          )}
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">
            Confirm Password*
          </label>
          <div className="relative">
            <input
              type={showConfirmPassword ? "text" : "password"}
              value={formData.confirmPassword}
              onChange={(e) => handleFieldChange("confirmPassword", e.target.value)}
              onBlur={() => handleFieldBlur("confirmPassword")}
              className={`w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-red-500 focus:border-red-500 pr-10 ${fieldErrors.confirmPassword ? "border-red-500" : "border-gray-300"
                }`}
              placeholder="Confirm password"
            />
            <button
              type="button"
              onClick={() => setShowConfirmPassword((prev) => !prev)}
              className="absolute right-3 top-1/2 transform -translate-y-1/2"
              aria-label={showConfirmPassword ? "Hide confirm password" : "Show confirm password"}
            >
              {showConfirmPassword ? <EyeOff size={20} /> : <Eye size={20} />}
            </button>
          </div>
          {fieldErrors.confirmPassword && (
            <p className="text-red-500 text-xs mt-1">{fieldErrors.confirmPassword}</p>
          )}
        </div>
      </div>
      {(cooldownSeconds !== null || error) && (
        <p className="text-red-500 text-sm text-center">
          {cooldownSeconds !== null
            ? `Please wait ${cooldownSeconds} second${cooldownSeconds === 1 ? "" : "s"} before requesting otp again.`
            : error}
        </p>
      )}
      <button
        onClick={handleRegister}
        disabled={isLoading || cooldownSeconds !== null}
        className="w-full bg-red-600 text-white py-2 px-4 rounded-lg hover:bg-red-700 transition-colors disabled:bg-gray-400"
      >
        {"Get OTP →"}
      </button>
    </div >
  );
};

export default RegisterStep;
