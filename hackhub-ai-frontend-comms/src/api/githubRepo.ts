import apiClient from "./client";

export interface RepoInspectionPlan {
  language: string;
  framework: string;
  packageManager: string;
  isMonorepo: boolean;
  components: Array<{ path: string; role: string; manifests: string[] }>;
  hasDockerfile: boolean;
  hasCompose: boolean;
  commands: {
    installCommand: string;
    buildCommand: string;
    testCommand: string;
    startCommand: string;
  };
  defaultPort: number;
  healthPaths: string[];
  envVarNames: string[];
  committedSecretFiles: string[];
  warnings: string[];
  confidence: "high" | "medium" | "low";
}

export interface RepoRateLimitInfo {
  limit?: number | null;
  remaining?: number | null;
  used?: number | null;
  resource?: string | null;
  resetAt?: string | null;
  retryAfterSeconds?: number | null;
}

export interface RepoValidationResult {
  valid: boolean;
  canonicalUrl: string;
  owner: string;
  repoOwnerId?: string;
  repoOwnerType?: string;
  matchedTeamMemberGithubId?: string;
  repo: string;
  fullName: string;
  description: string;
  visibility: "public" | "private" | "unknown";
  defaultBranch: string;
  resolvedBranch: string;
  commitSha: string;
  verifiedAt?: string;
  permissions?: {
    admin?: boolean;
    push?: boolean;
    pull?: boolean;
  } | null;
  detectedProjectFiles: string[];
  inspectionPlan?: RepoInspectionPlan;
  requiredFilesPresent: boolean;
  ownershipVerified: boolean;
  ownershipNote: string;
  accessMethod: "public" | "oauth" | "unverified";
  language: string;
  hasReadme: boolean;
  recentCommits?: Array<{ sha: string; shortSha: string; message: string; author: string; date: string | null }>;
  rateLimit?: RepoRateLimitInfo | null;
}

export type RepoOAuthAuthStatus =
  | "not_connected"
  | "connected"
  | "needs_reconnect"
  | "account_mismatch"
  | "insufficient_scope"
  | "server_misconfigured";

export interface RepoAccessStatus {
  success: boolean;
  githubId?: string;
  githubVerified: boolean;
  githubUsername: string;
  oauthConnected?: boolean;
  hasPrivateRepoAccess: boolean;
  hasUsableOAuthToken?: boolean;
  tokenNeedsReconnect?: boolean;
  authStatus?: RepoOAuthAuthStatus;
  scope: string;
  scopes?: string[];
  tokenOwnerId?: string;
  updatedAt: string | null;
}

let inFlightAccessStatusRequest: Promise<RepoAccessStatus> | null = null;

export const githubRepoApi = {
  validateRepo: (payload: {
    githubUrl: string;
    branch?: string;
    commitSha?: string;
    hackathonId?: string;
    bypassCache?: boolean;
  }) =>
    apiClient
      .post<{
        success: boolean;
        correlationId?: string;
        validation: RepoValidationResult;
        oauthConnected?: boolean;
        hasPrivateRepoAccess: boolean;
        rateLimit?: RepoRateLimitInfo | null;
      }>("/github/validate", payload)
      .then((r) => r.data),

  getRepoAccessUrl: (redirectUri?: string) =>
    apiClient
      .get<{
        success: boolean;
        authorizationUrl: string;
        isLiveConfigured: boolean;
        error?: string;
      }>("/github/oauth/repo-access-url", {
        params: redirectUri ? { redirectUri } : undefined,
      })
      .then((r) => r.data),

  getRepoAccessStatus: (forceRefresh = false) => {
    if (inFlightAccessStatusRequest && !forceRefresh) {
      return inFlightAccessStatusRequest;
    }
    const req = apiClient
      .get<RepoAccessStatus>("/github/oauth/repo-access-status")
      .then((r) => r.data)
      .finally(() => {
        if (inFlightAccessStatusRequest === req) {
          inFlightAccessStatusRequest = null;
        }
      });
    inFlightAccessStatusRequest = req;
    return req;
  },

  revokeRepoAccess: () =>
    apiClient.delete<{ success: boolean; message: string }>("/github/oauth/repo-access").then((r) => r.data),
};
