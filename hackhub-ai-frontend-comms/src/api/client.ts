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
    if (error.response?.status === 401) {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(USER_KEY);
      onUnauthorized?.();
    }

    // Extract exact backend message if available
    const backendMessage = error.response?.data?.message;
    if (backendMessage) {
      return Promise.reject(new Error(backendMessage));
    }

    // Handle network unavailability, CORS blocks, or connection refused
    if (!error.response) {
      if (error.code === "ERR_NETWORK" || error.message === "Network Error") {
        return Promise.reject(
          new Error("Unable to connect to HackHub AI server. Please check your internet connection or backend server status.")
        );
      }
      return Promise.reject(new Error(error.message || "Network request failed."));
    }

    // HTTP status-based user-friendly messages
    if (error.response.status >= 500) {
      return Promise.reject(new Error("HackHub AI server encountered an error. Please try again shortly."));
    }

    const message = error.response.statusText || error.message || "Something went wrong. Please try again.";
    return Promise.reject(new Error(message));
  }
);

export default apiClient;
