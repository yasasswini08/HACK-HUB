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

export interface RepoValidationResult {
  valid: boolean;
  canonicalUrl: string;
  owner: string;
  repoOwnerId?: string;
  repoOwnerType?: string;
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
}

export interface RepoAccessStatus {
  success: boolean;
  githubId?: string;
  githubVerified: boolean;
  githubUsername: string;
  hasPrivateRepoAccess: boolean;
  scope: string;
  updatedAt: string | null;
}

let inFlightAccessStatusRequest: Promise<RepoAccessStatus> | null = null;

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

  getRepoAccessStatus: () => {
    if (inFlightAccessStatusRequest) {
      return inFlightAccessStatusRequest;
    }
    inFlightAccessStatusRequest = apiClient
      .get<RepoAccessStatus>("/github/oauth/repo-access-status")
      .then((r) => r.data)
      .finally(() => {
        inFlightAccessStatusRequest = null;
      });
    return inFlightAccessStatusRequest;
  },

  revokeRepoAccess: () =>
    apiClient.delete<{ success: boolean; message: string }>("/github/oauth/repo-access").then((r) => r.data),
};
