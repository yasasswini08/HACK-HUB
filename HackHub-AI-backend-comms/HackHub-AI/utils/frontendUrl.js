// =============================================
//   HackHub AI — Canonical Frontend URL Resolver
// =============================================
// Centralized, production-tested utility for resolving
// public frontend URLs across email services, auth controllers,
// judge invitations, team links, and CORS policies.
// =============================================

// Canonical production frontend deployment domain on Vercel
const CANONICAL_PRODUCTION_FRONTEND = "https://hack-hub-gules.vercel.app";

// Known dead or non-existent deployment domains that throw Vercel DEPLOYMENT_NOT_FOUND
const KNOWN_INVALID_DOMAINS = [
  "hackhub-ai.vercel.app",
];

let hasWarnedAboutDeadDomain = false;

/**
 * Resolves the canonical base frontend URL.
 * Honors `process.env.FRONTEND_URL` if set and valid.
 * Automatically intercepts known dead domains (such as hackhub-ai.vercel.app)
 * that cause Vercel 404 DEPLOYMENT_NOT_FOUND, falling back to the canonical deployment.
 *
 * @returns {string} Sanitized base URL without trailing slash (e.g. "https://hack-hub-gules.vercel.app")
 */
function getFrontendUrl() {
  let configuredUrl = (process.env.FRONTEND_URL || "").trim();

  // If not configured, pick default based on environment
  if (!configuredUrl) {
    if (process.env.NODE_ENV === "production") {
      return CANONICAL_PRODUCTION_FRONTEND;
    }
    return "http://localhost:5173";
  }

  // Check if configured domain is the known invalid domain
  const hostMatch = configuredUrl.replace(/^https?:\/\//i, "").split("/")[0].toLowerCase();
  if (KNOWN_INVALID_DOMAINS.includes(hostMatch)) {
    if (!hasWarnedAboutDeadDomain) {
      console.warn(
        `[frontendUrl] WARNING: FRONTEND_URL is configured to '${hostMatch}', which has no active Vercel deployment and triggers '404 DEPLOYMENT_NOT_FOUND'. Auto-resolving to canonical production frontend: ${CANONICAL_PRODUCTION_FRONTEND}`
      );
      hasWarnedAboutDeadDomain = true;
    }
    return CANONICAL_PRODUCTION_FRONTEND;
  }

  // Ensure protocol is present
  if (!/^https?:\/\//i.test(configuredUrl)) {
    const isProd = process.env.NODE_ENV === "production";
    configuredUrl = (isProd ? "https://" : "http://") + configuredUrl;
  }

  // In production, ensure HTTPS unless it is an explicit local test
  if (
    process.env.NODE_ENV === "production" &&
    configuredUrl.startsWith("http://") &&
    !configuredUrl.includes("localhost") &&
    !configuredUrl.includes("127.0.0.1")
  ) {
    configuredUrl = "https://" + configuredUrl.slice("http://".length);
  }

  // Strip trailing slashes
  return configuredUrl.replace(/\/+$/, "");
}

/**
 * Builds the activation URL for a judge invitation.
 * Encodes the token safely and uses the canonical frontend domain and route.
 *
 * @param {string} rawToken - The unhashed activation token
 * @returns {string} Fully qualified activation URL
 */
function buildJudgeActivationUrl(rawToken) {
  if (!rawToken) {
    throw new Error("Cannot generate judge activation URL: token is required");
  }
  const base = getFrontendUrl();
  const encodedToken = encodeURIComponent(String(rawToken).trim());
  // Standard activation route with query parameter for maximum browser & client-side routing compatibility
  return `${base}/judge/activate?token=${encodedToken}`;
}

/**
 * Builds the direct Judge Workspace URL.
 *
 * @returns {string} Fully qualified workspace URL
 */
function buildJudgeWorkspaceUrl() {
  return `${getFrontendUrl()}/judge`;
}

/**
 * Validates frontend environment configuration at server startup.
 * Logs status without exposing tokens, passwords, or secret keys.
 */
function validateEnvironment() {
  const resolved = getFrontendUrl();
  const raw = (process.env.FRONTEND_URL || "").trim();
  const isProd = process.env.NODE_ENV === "production";

  if (!raw && isProd) {
    console.warn(`[frontendUrl] Note: FRONTEND_URL is unset. Using canonical production domain: ${CANONICAL_PRODUCTION_FRONTEND}`);
  } else {
    console.log(`[frontendUrl] Base Frontend URL resolved to: ${resolved}`);
  }
}

module.exports = {
  CANONICAL_PRODUCTION_FRONTEND,
  getFrontendUrl,
  buildJudgeActivationUrl,
  buildJudgeWorkspaceUrl,
  validateEnvironment,
};
