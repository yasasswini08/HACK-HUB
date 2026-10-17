import React, { useState } from "react";
import { CreditCard, CheckCircle2, AlertCircle, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { paymentsApi } from "@/api/payments";
import { openRazorpayCheckout } from "@/lib/razorpay";
import { useToast } from "@/hooks/useToast";

export interface RazorpayCheckoutButtonProps {
  amountInRupees: number;
  currency?: string;
  receipt?: string;
  notes?: Record<string, string>;
  prefillName?: string;
  prefillEmail?: string;
  hackathonId?: string;
  onSuccess?: (verificationResult: any) => void;
  onError?: (error: Error) => void;
  buttonText?: string;
  className?: string;
  variant?: "primary" | "secondary" | "outline" | "ghost" | "danger";
  size?: "sm" | "md" | "lg";
}

export const RazorpayCheckoutButton: React.FC<RazorpayCheckoutButtonProps> = ({
  amountInRupees,
  currency = "INR",
  receipt,
  notes,
  prefillName = "",
  prefillEmail = "",
  hackathonId,
  onSuccess,
  onError,
  buttonText,
  className = "",
  variant = "primary",
  size = "md",
}) => {
  const [loading, setLoading] = useState(false);
  const [verified, setVerified] = useState(false);
  const { toast } = useToast();

  const handleCheckout = async () => {
    setLoading(true);
    setVerified(false);

    try {
      // 1. Calculate amount in paise (minimum 100 paise = 1 INR)
      const amountPaise = Math.round(amountInRupees * 100);
      if (amountPaise < 100) {
        throw new Error("Amount must be at least ₹1.00 (100 paise)");
      }

      // 2. Call backend to create Razorpay Order
      const order = await paymentsApi.createStandardOrder({
        amount: amountPaise,
        currency,
        receipt,
        notes,
        hackathonId,
      });

      const keyId =
        order.key_id ||
        order.keyId ||
        import.meta.env.VITE_RAZORPAY_KEY_ID ||
        "";

      // 3. Open Razorpay Checkout modal
      const response = await openRazorpayCheckout({
        key: keyId,
        amount: order.amount,
        currency: order.currency || currency,
        name: "HackHub AI",
        description: `Payment for ₹${amountInRupees.toFixed(2)}`,
        order_id: order.order_id || order.orderId || "",
        prefill: {
          name: prefillName,
          email: prefillEmail,
        },
        theme: {
          color: "#FF6B35",
        },
      });

      // 4. Send payment details to backend for HMAC SHA256 signature verification
      const verifyResult = await paymentsApi.verifyStandardPayment({
        order_id: response.razorpay_order_id,
        razorpay_order_id: response.razorpay_order_id,
        razorpay_payment_id: response.razorpay_payment_id,
        razorpay_signature: response.razorpay_signature,
        hackathonId,
        paymentId: order.paymentId,
      });

      setVerified(true);
      toast("Payment verified successfully via Razorpay!", "success");
      if (onSuccess) {
        onSuccess(verifyResult);
      }
    } catch (err: any) {
      const errorObj = err instanceof Error ? err : new Error(String(err?.message || "Checkout failed"));
      if (errorObj.message.toLowerCase().includes("cancelled")) {
        toast("Payment cancelled by user.", "info");
      } else {
        toast(errorObj.message, "error");
      }
      if (onError) {
        onError(errorObj);
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <Button
      type="button"
      variant={variant}
      size={size}
      disabled={loading || amountInRupees <= 0}
      onClick={handleCheckout}
      className={`relative inline-flex items-center justify-center gap-2 font-semibold transition-all ${className}`}
    >
      {loading ? (
        <>
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>Processing Checkout...</span>
        </>
      ) : verified ? (
        <>
          <CheckCircle2 className="h-4 w-4 text-emerald-400" />
          <span>Payment Verified</span>
        </>
      ) : (
        <>
          <CreditCard className="h-4 w-4" />
          <span>{buttonText || `Pay ₹${amountInRupees.toLocaleString("en-IN")}`}</span>
        </>
      )}
    </Button>
  );
};
