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
      // Fail closed: standalone client-controlled amount orders are disabled for security.
      // Payable amount must always be derived server-side from a valid hackathon registration.
      if (!hackathonId) {
        throw new Error(
          "Standalone amount-based checkout is disabled. Please start payment from a hackathon registration so the server calculates the fee."
        );
      }

      // Call server-authoritative registration payment order (amount derived server-side from hackathonId)
      const order = await paymentsApi.createOrder(hackathonId);
      if ((order as any).alreadyPaid) {
        setVerified(true);
        toast((order as any).message || "Registration fee has already been paid.", "success");
        if (onSuccess) onSuccess(order);
        return;
      }

      const keyId =
        order.keyId ||
        order.key_id ||
        import.meta.env.VITE_RAZORPAY_KEY_ID ||
        "";
      if (!keyId) {
        throw new Error(
          "Razorpay payment gateway is not configured. Missing public key ID (configure a test key on the server or VITE_RAZORPAY_KEY_ID)."
        );
      }

      const orderId = order.orderId || order.order_id || "";
      if (!orderId) {
        throw new Error("Payment order could not be created by the server. Please try again.");
      }

      const amountPaiseForCheckout =
        order.amount > 0 && order.amount < 100
          ? Math.round(order.amount * 100)
          : order.amount;

      const response = await openRazorpayCheckout({
        key: keyId,
        amount: amountPaiseForCheckout,
        currency: order.currency || currency,
        name: "HackHub AI",
        description: `Registration fee for ₹${(amountPaiseForCheckout / 100).toFixed(2)}`,
        order_id: orderId,
        prefill: {
          name: prefillName,
          email: prefillEmail,
        },
        theme: {
          color: "#FF6B35",
        },
      });

      const verifyResult = await paymentsApi.verifyOnline({
        hackathonId,
        paymentId: order.paymentId,
        razorpayOrderId: response.razorpay_order_id,
        razorpayPaymentId: response.razorpay_payment_id,
        razorpaySignature: response.razorpay_signature,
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
