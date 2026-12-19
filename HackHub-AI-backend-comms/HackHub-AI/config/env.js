// =============================================
//   HackHub AI — Environment Loading & Hardening
// =============================================
// Ensures NODE_ENV=staging:
//   - Loads ONLY `.env.staging` (never falls back to `.env`)
//   - Applies production-equivalent security hardening checks
//   - Rejects literal `<REPLACE_...>` placeholder secrets and unsafe flags
//   - Never prints secrets, tokens, passwords, or full URIs
// =============================================

const fs = require("fs");
const path = require("path");
const dotenv = require("dotenv");

const PLACEHOLDER_RE = /<[^>\s]{3,}>/;

const SECRET_ENV_KEYS = [
  "JWT_SECRET",
  "GITHUB_TOKEN_ENCRYPTION_KEY",
  "PYTHON_AI_SERVICE_KEY",
  "EXECUTION_WORKER_SECRET",
  "RAZORPAY_KEY_ID",
  "RAZORPAY_KEY_SECRET",
  "RAZORPAY_WEBHOOK_SECRET",
  "MONGODB_URI",
  "TIGRIS_BUCKET",
  "TIGRIS_ACCESS_KEY_ID",
  "TIGRIS_SECRET_ACCESS_KEY",
  "GEMINI_API_KEY",
  "GROK_API_KEY",
  "XAI_API_KEY",
  "BREVO_API_KEY",
  "RESEND_API_KEY",
  "SENDGRID_API_KEY",
  "EMAIL_API_KEY",
  "SMTP_PASS",
  "GITHUB_CLIENT_ID",
  "GITHUB_CLIENT_SECRET",
  "GITHUB_TOKEN",
];

function getNodeEnv(env = process.env) {
  return String(env.NODE_ENV || "development").trim().toLowerCase();
}

function isProduction(env = process.env) {
  return getNodeEnv(env) === "production";
}

function isStaging(env = process.env) {
  return getNodeEnv(env) === "staging";
}

function isHardenedEnv(env = process.env) {
  const mode = getNodeEnv(env);
  return mode === "production" || mode === "staging";
}

function isPlaceholderValue(value) {
  if (typeof value !== "string") return false;
  return PLACEHOLDER_RE.test(value.trim());
}

/**
 * Loads environment variables strictly according to NODE_ENV.
 * - In staging: loads ONLY `.env.staging` (fails closed if missing; NEVER reads `.env`).
 * - Otherwise: preserves standard `.env` loading behavior.
 */
function loadBackendEnv({ env = process.env, baseDir = path.resolve(__dirname, "..") } = {}) {
  if (isStaging(env)) {
    const stagingPath = path.join(baseDir, ".env.staging");
    if (!fs.existsSync(stagingPath)) {
      throw new Error(`Staging startup aborted: required env file not found at ${stagingPath}.`);
    }
    const result = dotenv.config({
      path: stagingPath,
      processEnv: env,
      override: false,
    });
    if (result.error) {
      throw new Error(`Staging startup aborted: failed to parse .env.staging (${result.error.message}).`);
    }
    return { mode: "staging", envFile: stagingPath, loadedFromDotenv: false };
  }

  const defaultPath = path.join(baseDir, ".env");
  dotenv.config({ path: defaultPath, processEnv: env });
  return { mode: getNodeEnv(env), envFile: defaultPath, loadedFromDotenv: true };
}

/**
 * Validates staging safety invariants before connecting to DB or binding a port.
 * Never logs or includes secret values in error messages.
 */
function assertSafeStagingConfig(env = process.env) {
  if (!isStaging(env)) {
    return { ok: true, checked: false };
  }

  const errors = [];

  if (String(env.ALLOW_DEV_SIMULATION || "").trim().toLowerCase() === "true") {
    errors.push("ALLOW_DEV_SIMULATION must be false in staging.");
  }
  if (String(env.ALLOW_UNAUTH_LOCAL_DEV || "").trim().toLowerCase() === "true") {
    errors.push("ALLOW_UNAUTH_LOCAL_DEV must be false in staging.");
  }
  if (String(env.ALLOW_OFFLINE_REPO_SUBMIT || "").trim().toLowerCase() === "true") {
    errors.push("ALLOW_OFFLINE_REPO_SUBMIT must be false in staging.");
  }
  if (String(env.ALLOW_STANDALONE_PAYMENT_DEMO || "").trim().toLowerCase() === "true") {
    errors.push("ALLOW_STANDALONE_PAYMENT_DEMO must be false in staging.");
  }
  if (String(env.DISABLE_RATE_LIMIT || "").trim().toLowerCase() === "true") {
    errors.push("DISABLE_RATE_LIMIT must be false in staging.");
  }

  const rzpKey = String(env.RAZORPAY_KEY_ID || "").trim();
  if (rzpKey.startsWith("rzp_live_")) {
    errors.push("LIVE Razorpay credentials are forbidden in staging (use rzp_test_* or leave empty).");
  }

  const dbName = String(env.MONGODB_DB_NAME || "").trim().toLowerCase();
  if (dbName === "test" || /^(hackhub[_-]?prod|prod|production)$/i.test(dbName)) {
    errors.push(`Refusing to run staging against database "${dbName}".`);
  }

  const placeholderKeys = SECRET_ENV_KEYS.filter((key) => isPlaceholderValue(env[key]));
  if (placeholderKeys.length > 0) {
    errors.push(
      `Placeholder values detected for: ${placeholderKeys.join(", ")}. Replace with real staging values or leave empty.`
    );
  }

  if (errors.length > 0) {
    throw new Error(`Staging safety check failed: ${errors.join(" ")}`);
  }

  return { ok: true, checked: true };
}

module.exports = {
  SECRET_ENV_KEYS,
  getNodeEnv,
  isProduction,
  isStaging,
  isHardenedEnv,
  isPlaceholderValue,
  loadBackendEnv,
  assertSafeStagingConfig,
};
