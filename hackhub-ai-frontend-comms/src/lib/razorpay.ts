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

const RAZORPAY_CHECKOUT_URL = "https://checkout.razorpay.com/v1/checkout.js";
let razorpayLoadPromise: Promise<boolean> | null = null;

/**
 * Dynamically loads the official Razorpay checkout script only when payment checkout is initiated.
 * Deduplicates concurrent requests and cleans up failed script elements so retries succeed cleanly.
 */
export function loadRazorpayScript(): Promise<boolean> {
  if (typeof window === "undefined") {
    return Promise.resolve(false);
  }
  if ((window as any).Razorpay) {
    return Promise.resolve(true);
  }
  if (razorpayLoadPromise) {
    return razorpayLoadPromise;
  }

  razorpayLoadPromise = new Promise<boolean>((resolve) => {
    const existing = document.querySelector(`script[src="${RAZORPAY_CHECKOUT_URL}"]`);
    if (existing) {
      if (existing.getAttribute("data-load-failed") === "true") {
        existing.remove();
      } else {
        const cleanup = () => {
          existing.removeEventListener("load", onLoad);
          existing.removeEventListener("error", onError);
        };
        const onLoad = () => {
          cleanup();
          const loaded = Boolean((window as any).Razorpay);
          if (!loaded) {
            razorpayLoadPromise = null;
          }
          resolve(loaded);
        };
        const onError = () => {
          cleanup();
          razorpayLoadPromise = null;
          existing.remove();
          resolve(false);
        };
        existing.addEventListener("load", onLoad);
        existing.addEventListener("error", onError);
        return;
      }
    }

    const script = document.createElement("script");
    script.src = RAZORPAY_CHECKOUT_URL;
    script.async = true;
    script.onload = () => {
      const loaded = Boolean((window as any).Razorpay);
      if (!loaded) {
        razorpayLoadPromise = null;
        script.remove();
      }
      resolve(loaded);
    };
    script.onerror = () => {
      razorpayLoadPromise = null;
      script.setAttribute("data-load-failed", "true");
      script.remove();
      resolve(false);
    };
    document.body.appendChild(script);
  });

  return razorpayLoadPromise;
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
