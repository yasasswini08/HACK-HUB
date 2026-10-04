import apiClient from "./client";
import type { Role, User } from "@/types";

export interface AuthResponse {
  success: boolean;
  message: string;
  token: string;
  user: { id: string; name: string; email: string; role: Role };
}

export const authApi = {
  register: (data: { name: string; email: string; password: string }) =>
    apiClient.post<AuthResponse>("/auth/register", data).then((r) => r.data),

  login: (data: { email: string; password: string }) =>
    apiClient.post<AuthResponse>("/auth/login", data).then((r) => r.data),

  me: () =>
    apiClient.get<{ success: boolean; user: User }>("/auth/me").then((r) => r.data),

  validateActivationToken: (token: string) =>
    apiClient
      .get<{ success: boolean; user: { name: string; email: string } }>(`/auth/activate/${token}`)
      .then((r) => r.data),

  activateAccount: (token: string, password: string, confirmPassword: string) =>
    apiClient
      .post<{ success: boolean; message: string; token: string; user: { id: string; name: string; email: string; role: string } }>(
        `/auth/activate/${token}`,
        { password, confirmPassword }
      )
      .then((r) => r.data),
};
