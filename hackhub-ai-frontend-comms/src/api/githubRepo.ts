import apiClient from "./client";

export interface RepoValidationResult {
  valid: boolean;
  canonicalUrl: string;
  owner: string;
  repo: string;
  fullName: string;
  description: string;
  visibility: "public" | "private" | "unknown";
  defaultBranch: string;
  resolvedBranch: string;
  commitSha: string;
  detectedProjectFiles: string[];
  requiredFilesPresent: boolean;
  ownershipVerified: boolean;
  ownershipNote: string;
  accessMethod: "public" | "oauth" | "unverified";
  language: string;
  hasReadme: boolean;
  recentCommits?: Array<{ sha: string; shortSha: string; message: string; author: string; date: string | null }>;
}

export interface RepoAccessStatus {
  success: boolean;
  githubVerified: boolean;
  githubUsername: string;
  hasPrivateRepoAccess: boolean;
  scope: string;
  updatedAt: string | null;
}

export const githubRepoApi = {
  validateRepo: (payload: {
    githubUrl: string;
    branch?: string;
    commitSha?: string;
    hackathonId?: string;
  }) =>
    apiClient
      .post<{
        success: boolean;
        validation: RepoValidationResult;
        hasPrivateRepoAccess: boolean;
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

  getRepoAccessStatus: () =>
    apiClient.get<RepoAccessStatus>("/github/oauth/repo-access-status").then((r) => r.data),

  revokeRepoAccess: () =>
    apiClient.delete<{ success: boolean; message: string }>("/github/oauth/repo-access").then((r) => r.data),
};
