import axios, { AxiosError } from "axios";

export const TOKEN_KEY = "hackhub_token";
export const USER_KEY = "hackhub_user";

// Normalize raw base URL from environment or production/local fallback
function resolveBaseUrl(): string {
  const envUrl = (import.meta.env.VITE_API_BASE_URL || "").trim();
  const fallback = import.meta.env.PROD
    ? "https://hack-hub-0ort.onrender.com/api"
    : "http://localhost:5000/api";

  const rawUrl = envUrl || fallback;
  // Strip trailing slashes
  const sanitized = rawUrl.replace(/\/+$/, "");
  // Ensure /api suffix is present without doubling (e.g. /api/api)
  if (sanitized.endsWith("/api")) {
    return sanitized;
  }
  return `${sanitized}/api`;
}

export const apiClient = axios.create({
  baseURL: resolveBaseUrl(),
  headers: {
    "Content-Type": "application/json",
  },
});

// ---------------------------------------------
// Request interceptor — attach JWT if present
// ---------------------------------------------
apiClient.interceptors.request.use((config) => {
  const token = localStorage.getItem(TOKEN_KEY);
  if (token && config.headers) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// ---------------------------------------------
// Response interceptor — normalize errors,
// handle 401 globally, and provide friendly
// actionable error messages on network errors.
// ---------------------------------------------
let onUnauthorized: (() => void) | null = null;
export function registerUnauthorizedHandler(fn: () => void) {
  onUnauthorized = fn;
}

apiClient.interceptors.response.use(
  (response) => response,
  (error: AxiosError<{ message?: string }>) => {
    const responseData: any = error.response?.data;
    if (error.response?.status === 401) {
      const backendMessage = String(responseData?.message || "");
      const url = String(error.config?.url || "");
      const errorCode = String(responseData?.errorCode || "");

      // Only treat this as an expired HackHub user session if the 401 is an authentic user session failure
      const isUserSessionExpired =
        url.includes("/auth/") ||
        backendMessage.includes("Not authorized") ||
        backendMessage.includes("Token failed") ||
        backendMessage.includes("jwt");

      // Payment gateway errors or external GitHub OAuth token errors must NEVER wipe user session!
      const isExternalServiceError =
        url.includes("/payments/") ||
        url.includes("/create-order") ||
        url.includes("/verify") ||
        url.includes("/github/") ||
        errorCode === "GITHUB_AUTH_EXPIRED" ||
        backendMessage.toLowerCase().includes("gateway") ||
        backendMessage.toLowerCase().includes("razorpay");

      if (isUserSessionExpired && !isExternalServiceError) {
        localStorage.removeItem(TOKEN_KEY);
        localStorage.removeItem(USER_KEY);
        onUnauthorized?.();
      }
    }

    const attachAxiosMetadata = (err: Error): Error => {
      const data: any = error.response?.data;
      return Object.assign(err, {
        response: error.response,
        status: error.response?.status,
        code: data?.code ?? error.code,
        errorCode: data?.errorCode,
        requiresOAuth: data?.requiresOAuth,
        authExpired: data?.authExpired,
        rateLimitType: data?.rateLimitType,
        retryAfterSeconds: data?.retryAfterSeconds,
        resetAt: data?.resetAt,
        rateLimit: data?.rateLimit,
        requiresConfirmation: data?.requiresConfirmation,
        invalidTeams: data?.invalidTeams,
        details: data?.details,
      });
    };

    // Extract exact backend message if available
    const backendMessage = error.response?.data?.message || (error.response?.data as any)?.detail;
    if (backendMessage) {
      return Promise.reject(
        attachAxiosMetadata(
          new Error(typeof backendMessage === "string" ? backendMessage : JSON.stringify(backendMessage))
        )
      );
    }

    // Handle network unavailability, CORS blocks, or connection refused
    if (!error.response) {
      if (error.code === "ERR_NETWORK" || error.message === "Network Error") {
        return Promise.reject(
          attachAxiosMetadata(
            new Error("Unable to connect to HackHub AI server. Please check your internet connection or backend server status.")
          )
        );
      }
      return Promise.reject(attachAxiosMetadata(new Error(error.message || "Network request failed.")));
    }

    // HTTP status-based user-friendly messages
    if (error.response.status >= 500) {
      return Promise.reject(
        attachAxiosMetadata(new Error("HackHub AI server encountered an error. Please try again shortly."))
      );
    }

    const message = error.response.statusText || error.message || "Something went wrong. Please try again.";
    return Promise.reject(attachAxiosMetadata(new Error(message)));
  }
);

export default apiClient;
