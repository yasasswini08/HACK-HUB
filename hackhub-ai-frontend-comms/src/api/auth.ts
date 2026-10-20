import apiClient from "./client";
import type { Role, User } from "@/types";

export interface AuthResponse {
  success: boolean;
  message: string;
  token: string;
  user: User;
}

export interface GithubAuthUrlResponse {
  success: boolean;
  authorizationUrl: string;
  stateToken: string;
  clientId: string;
  isLiveConfigured: boolean;
}

export interface GithubCallbackResponse {
  success: boolean;
  verificationTicket: string;
  githubUser: {
    id: string;
    username: string;
    avatarUrl: string;
    profileUrl: string;
    verified: boolean;
  };
}

export interface RegisterData {
  name: string;
  email: string;
  password: string;
  githubVerificationTicket: string;
  knownTechnologies?: string[];
  customTechnologies?: string[];
  experienceLevel?: "beginner" | "intermediate" | "advanced";
  preferredDomains?: string[];
  customDomains?: string[];
  interests?: string[];
  isGettingStarted?: boolean;
}

export const authApi = {
  register: (data: RegisterData) =>
    apiClient.post<AuthResponse>("/auth/register", data).then((r) => r.data),

  login: (data: { email: string; password: string }) =>
    apiClient.post<AuthResponse>("/auth/login", data).then((r) => r.data),

  me: () =>
    apiClient.get<{ success: boolean; user: User }>("/auth/me").then((r) => r.data),

  updateProfile: (data: Partial<User>) =>
    apiClient.put<{ success: boolean; message: string; user: User }>("/auth/profile", data).then((r) => r.data),

  getGithubAuthUrl: (intent = "register", redirectUri?: string) =>
    apiClient
      .get<GithubAuthUrlResponse>("/auth/github/url", { params: { intent, redirectUri } })
      .then((r) => r.data),

  handleGithubCallback: (code: string, state: string, redirectUri?: string) =>
    apiClient
      .post<GithubCallbackResponse>("/auth/github/callback", { code, state, redirectUri })
      .then((r) => r.data),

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
