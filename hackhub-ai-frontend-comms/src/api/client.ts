import axios, { AxiosError } from "axios";

export const TOKEN_KEY = "hackhub_token";
export const USER_KEY = "hackhub_user";

const baseURL = import.meta.env.VITE_API_BASE_URL || "http://localhost:5000/api";

export const apiClient = axios.create({
  baseURL,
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
// handle 401 (invalid/expired token) globally.
// The backend issues a single 7-day JWT with no
// refresh-token endpoint, so on 401 we simply
// clear the session and let the app route back
// to the login screen.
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
    const message =
      error.response?.data?.message ||
      error.message ||
      "Something went wrong. Please try again.";
    return Promise.reject(new Error(message));
  }
);

export default apiClient;
