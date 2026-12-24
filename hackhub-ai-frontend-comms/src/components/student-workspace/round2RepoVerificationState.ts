export type RepoVerificationUiStatus =
  | "idle"
  | "verifying"
  | "verified"
  | "oauth_not_connected"
  | "auth_expired"
  | "account_mismatch"
  | "insufficient_scope"
  | "ownership_mismatch"
  | "permission_denied"
  | "not_found"
  | "invalid_repository"
  | "private_auth_required"
  | "branch_not_found"
  | "rate_limited"
  | "temporarily_unavailable";

export interface RepoVerificationErrorView {
  status: Exclude<RepoVerificationUiStatus, "idle" | "verifying" | "verified">;
  title: string;
  message: string;
  retryHint?: string;
  showConnectOAuth?: boolean;
  showReconnectOAuth?: boolean;
}

export function sanitizeVerificationMessage(rawMessage: unknown, fallback: string): string {
  const raw = String(rawMessage || "").trim();
  if (!raw) return fallback;
  const firstLine = raw.split(/\r?\n/)[0].trim();
  const scrubbed = firstLine
    .replace(/\b(?:gh[pousr]_[A-Za-z0-9_]{8,}|github_pat_[A-Za-z0-9_]{8,})\b/g, "[redacted]")
    .replace(/Bearer\s+[A-Za-z0-9._-]{8,}/gi, "Bearer [redacted]");
  if (/at\s+\S+\s+\(\S+:\d+:\d+\)/i.test(scrubbed)) {
    return fallback;
  }
  return scrubbed.slice(0, 260) || fallback;
}

export function formatRetryAfterLabel(
  retryAfterSeconds?: number | null,
  resetAt?: string | null
): string {
  let seconds = typeof retryAfterSeconds === "number" && retryAfterSeconds > 0 ? Math.ceil(retryAfterSeconds) : null;
  let resetTimeText = "";

  if (resetAt) {
    const parsedReset = new Date(resetAt);
    if (!Number.isNaN(parsedReset.getTime())) {
      resetTimeText = parsedReset.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
      if (!seconds) {
        const diffSec = Math.ceil((parsedReset.getTime() - Date.now()) / 1000);
        if (diffSec > 0) seconds = diffSec;
      }
    }
  }

  if (seconds && seconds > 0) {
    const duration = seconds < 60 ? `${seconds}s` : `~${Math.ceil(seconds / 60)} min`;
    return resetTimeText
      ? `Try again in ${duration} (resets around ${resetTimeText}).`
      : `Try again in ${duration}.`;
  }
  if (resetTimeText) {
    return `Quota resets around ${resetTimeText}.`;
  }
  return "";
}

export function classifyRepoVerificationError(err: any): RepoVerificationErrorView {
  const data = err?.response?.data || {};
  const errorCode = String(err?.errorCode || data?.errorCode || "").trim();
  const status = Number(err?.status || err?.response?.status || 0);
  const rawMessage = err?.response?.data?.message || err?.message || "";
  const requiresOAuth = Boolean(err?.requiresOAuth ?? data?.requiresOAuth);
  const rateLimitType = String(err?.rateLimitType ?? data?.rateLimitType ?? "").trim();
  const retryAfterSeconds = err?.retryAfterSeconds ?? data?.retryAfterSeconds ?? data?.rateLimit?.retryAfterSeconds ?? null;
  const resetAt = err?.resetAt ?? data?.resetAt ?? data?.rateLimit?.resetAt ?? null;

  if (errorCode === "GITHUB_OAUTH_NOT_CONNECTED") {
    return {
      status: "oauth_not_connected",
      title: "GitHub OAuth Not Connected",
      message: sanitizeVerificationMessage(
        rawMessage,
        "Connect GitHub OAuth before verifying repositories so requests use your personal 5,000 req/hr quota."
      ),
      showConnectOAuth: true,
    };
  }

  if (
    errorCode === "GITHUB_ACCOUNT_MISMATCH" ||
    Boolean(err?.accountMismatch ?? data?.accountMismatch)
  ) {
    return {
      status: "account_mismatch",
      title: "GitHub Account Mismatch",
      message: sanitizeVerificationMessage(
        rawMessage,
        "Your connected GitHub OAuth token belongs to a different GitHub account than your linked identity. Reconnect GitHub OAuth using your linked account."
      ),
      showReconnectOAuth: true,
    };
  }

  if (
    errorCode === "GITHUB_INSUFFICIENT_SCOPE" ||
    Boolean(err?.insufficientScope ?? data?.insufficientScope)
  ) {
    return {
      status: "insufficient_scope",
      title: "Insufficient GitHub OAuth Permissions",
      message: sanitizeVerificationMessage(
        rawMessage,
        "Your GitHub OAuth session lacks repository verification scope. Reconnect GitHub OAuth to authorize repository access."
      ),
      showReconnectOAuth: true,
    };
  }

  if (
    errorCode === "GITHUB_AUTH_EXPIRED" ||
    Boolean(err?.authExpired ?? data?.authExpired) ||
    status === 401
  ) {
    return {
      status: "auth_expired",
      title: "GitHub OAuth Session Expired",
      message: sanitizeVerificationMessage(
        rawMessage,
        "Your connected GitHub OAuth token has expired or was revoked. Please reconnect GitHub OAuth."
      ),
      showReconnectOAuth: true,
    };
  }

  if (errorCode === "GITHUB_RATE_LIMIT" || status === 429) {
    const retryHint = formatRetryAfterLabel(retryAfterSeconds, resetAt);
    const isSecondary = rateLimitType === "secondary";
    return {
      status: "rate_limited",
      title: isSecondary
        ? "GitHub Secondary Rate Limit Reached"
        : "GitHub Primary Rate Limit Exceeded",
      message: sanitizeVerificationMessage(
        rawMessage,
        isSecondary
          ? "GitHub temporarily throttled verification requests."
          : "GitHub API rate limit exceeded for verification requests."
      ),
      retryHint: retryHint || undefined,
      showConnectOAuth: requiresOAuth,
    };
  }

  if (errorCode === "GITHUB_OWNERSHIP_MISMATCH" || Boolean(err?.ownershipMismatch ?? data?.ownershipMismatch)) {
    return {
      status: "ownership_mismatch",
      title: "Team Repository Ownership Mismatch",
      message: sanitizeVerificationMessage(
        rawMessage,
        "The repository owner must match one of your verified team members' linked GitHub accounts."
      ),
    };
  }

  if (errorCode === "ROUND2_PERMISSION_DENIED" || errorCode === "TEAM_REQUIRED") {
    return {
      status: "permission_denied",
      title: "Round 2 Editing Permission Required",
      message: sanitizeVerificationMessage(
        rawMessage,
        "You must be the Team Leader or hold delegated Round 2 submission access to verify repositories for this team."
      ),
    };
  }

  if (errorCode === "BRANCH_NOT_FOUND" || errorCode === "COMMIT_NOT_FOUND") {
    return {
      status: "branch_not_found",
      title: errorCode === "COMMIT_NOT_FOUND" ? "Commit Not Found" : "Branch Not Found",
      message: sanitizeVerificationMessage(
        rawMessage,
        "The specified branch or commit SHA could not be found in this repository."
      ),
    };
  }

  if (
    errorCode === "INVALID_GITHUB_URL" ||
    errorCode === "INVALID_BRANCH_NAME" ||
    errorCode === "INVALID_COMMIT_SHA" ||
    errorCode === "EMPTY_REPOSITORY"
  ) {
    return {
      status: "invalid_repository",
      title: "Invalid Repository Details",
      message: sanitizeVerificationMessage(
        rawMessage,
        "Enter a valid GitHub repository URL (https://github.com/owner/repo)."
      ),
    };
  }

  if (errorCode === "REPO_PERMISSION_DENIED") {
    return {
      status: "permission_denied",
      title: "Repository Access Denied",
      message: sanitizeVerificationMessage(
        rawMessage,
        "Your GitHub account lacks permission to access this repository (verify collaborator access, OAuth scope, or org SSO)."
      ),
      showReconnectOAuth: requiresOAuth,
    };
  }

  if (errorCode === "REPO_NOT_FOUND") {
    return {
      status: "not_found",
      title: "Repository Not Found",
      message: sanitizeVerificationMessage(
        rawMessage,
        "Repository, branch, or commit was not found or your GitHub account lacks access to it."
      ),
      showReconnectOAuth: requiresOAuth,
    };
  }

  if (
    errorCode === "REPO_PRIVATE_OAUTH_REQUIRED" ||
    errorCode === "REPO_NOT_FOUND_OR_PRIVATE" ||
    status === 403 ||
    status === 404
  ) {
    return {
      status: "private_auth_required",
      title: "Repository Not Accessible or Private",
      message: sanitizeVerificationMessage(
        rawMessage,
        "Repository not found or requires GitHub OAuth authorization for access."
      ),
      showConnectOAuth: true,
    };
  }

  if (
    errorCode === "GITHUB_UNAVAILABLE" ||
    errorCode === "REPO_UNREACHABLE" ||
    status >= 500 ||
    status === 0
  ) {
    return {
      status: "temporarily_unavailable",
      title: "GitHub Temporarily Unavailable",
      message: sanitizeVerificationMessage(
        rawMessage,
        "GitHub API is temporarily unavailable due to a network or upstream error. Please try again shortly."
      ),
    };
  }

  return {
    status: "invalid_repository",
    title: "Repository Verification Failed",
    message: sanitizeVerificationMessage(
      rawMessage,
      "Repository validation failed. Verify the URL and access permissions."
    ),
  };
}
