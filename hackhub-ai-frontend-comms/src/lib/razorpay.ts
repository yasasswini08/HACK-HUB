/**
 * Razorpay Standard Web Checkout Client SDK Helper
 */

export interface RazorpaySuccessResponse {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
}

export interface RazorpayOptions {
  key: string;
  amount: number; // in paise
  currency: string;
  name: string;
  description?: string;
  image?: string;
  order_id: string;
  prefill?: {
    name?: string;
    email?: string;
    contact?: string;
  };
  notes?: Record<string, string>;
  theme?: {
    color?: string;
    backdrop_color?: string;
  };
  modal?: {
    ondismiss?: () => void;
    escape?: boolean;
    backdropclose?: boolean;
  };
  handler?: (response: RazorpaySuccessResponse) => void;
}

/**
 * Dynamically loads the official Razorpay checkout script if not already present.
 */
export function loadRazorpayScript(): Promise<boolean> {
  return new Promise((resolve) => {
    if (typeof window === "undefined") {
      resolve(false);
      return;
    }
    if ((window as any).Razorpay) {
      resolve(true);
      return;
    }
    const existing = document.querySelector('script[src="https://checkout.razorpay.com/v1/checkout.js"]');
    if (existing) {
      existing.addEventListener("load", () => resolve(true));
      existing.addEventListener("error", () => resolve(false));
      return;
    }
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.async = true;
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

/**
 * Opens the Razorpay Standard Checkout modal and returns a Promise
 * that resolves on payment success or rejects on modal dismiss / failure.
 */
export async function openRazorpayCheckout(
  options: Omit<RazorpayOptions, "handler">
): Promise<RazorpaySuccessResponse> {
  const loaded = await loadRazorpayScript();
  if (!loaded || !(window as any).Razorpay) {
    throw new Error("Unable to load Razorpay checkout script. Please check your internet connection.");
  }

  return new Promise((resolve, reject) => {
    let resolved = false;

    const checkoutOptions: RazorpayOptions = {
      ...options,
      handler: (response: RazorpaySuccessResponse) => {
        resolved = true;
        resolve(response);
      },
      modal: {
        ...(options.modal || {}),
        ondismiss: () => {
          if (options.modal?.ondismiss) {
            options.modal.ondismiss();
          }
          if (!resolved) {
            reject(new Error("Payment cancelled by user."));
          }
        },
      },
    };

    const rzp = new (window as any).Razorpay(checkoutOptions);

    rzp.on("payment.failed", (errorData: any) => {
      const desc =
        errorData?.error?.description ||
        errorData?.error?.reason ||
        errorData?.error?.source ||
        "Payment failed at gateway.";
      const code = errorData?.error?.code ? ` (${errorData.error.code})` : "";
      reject(new Error(`Payment failed at gateway: ${desc}${code}`));
    });

    rzp.open();
  });
}
