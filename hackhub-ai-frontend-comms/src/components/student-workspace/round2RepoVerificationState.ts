export type RepoVerificationUiStatus =
  | "idle"
  | "verifying"
  | "verified"
  | "invalid_repository"
  | "private_auth_required"
  | "branch_not_found"
  | "rate_limited"
  | "auth_expired"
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
  const retryAfterSeconds = err?.retryAfterSeconds ?? data?.retryAfterSeconds ?? data?.rateLimit?.retryAfterSeconds ?? null;
  const resetAt = err?.resetAt ?? data?.resetAt ?? data?.rateLimit?.resetAt ?? null;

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
    return {
      status: "rate_limited",
      title: "GitHub API Rate Limit Reached",
      message: sanitizeVerificationMessage(
        rawMessage,
        "GitHub temporarily rate-limited repository verification requests."
      ),
      retryHint: retryHint || undefined,
      showConnectOAuth: requiresOAuth,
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

  if (
    errorCode === "REPO_PRIVATE_OAUTH_REQUIRED" ||
    errorCode === "REPO_NOT_FOUND_OR_PRIVATE" ||
    errorCode === "REPO_PERMISSION_DENIED" ||
    errorCode === "REPO_NOT_FOUND" ||
    status === 403 ||
    status === 404
  ) {
    return {
      status: "private_auth_required",
      title:
        errorCode === "REPO_PERMISSION_DENIED"
          ? "Repository Permission Denied"
          : "Repository Not Accessible or Private",
      message: sanitizeVerificationMessage(
        rawMessage,
        "Repository not found or requires GitHub OAuth authorization for private access."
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
        "GitHub API is temporarily unavailable. Please try again shortly."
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
