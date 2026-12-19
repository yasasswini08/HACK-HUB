// =============================================
//   HackHub AI Execution Worker — Env Sanitizer
// =============================================
// Strips host secrets, database connection strings,
// API keys, and deployment credentials before spawning student processes.

const path = require("path");
const os = require("os");

const SENSITIVE_KEY_PATTERNS = [
  /SECRET/i,
  /KEY/i,
  /TOKEN/i,
  /PASSWORD/i,
  /PASSWD/i,
  /CREDENTIAL/i,
  /AUTH/i,
  /COOKIE/i,
  /SESSION/i,
  /DATABASE/i,
  /MONGO/i,
  /REDIS/i,
  /POSTGRES/i,
  /SQL/i,
  /AWS/i,
  /GCP/i,
  /AZURE/i,
  /RENDER/i,
  /VERCEL/i,
  /RAZORPAY/i,
  /STRIPE/i,
  /GITHUB/i,
  /GITLAB/i,
  /SSH/i,
  /PRIVATE/i,
  /CERT/i,
  /SIGNING/i,
  /PYTHON_AI/i,
  /EXECUTION_WORKER/i,
  /BACKEND_INTERNAL/i,
];

/**
 * Returns a sanitized environment dictionary for child process execution.
 * Never leaks host secrets or real host $HOME dotfiles (~/.ssh, ~/.npmrc, ~/.aws).
 * @param {object} customEnv - Safe custom environment variables to inject (e.g. PORT)
 * @returns {object}
 */
function getSanitizedEnv(customEnv = {}) {
  const sanitized = {};

  // Preserve essential non-sensitive system binary paths and locale
  const safeKeysToPreserve = [
    "PATH",
    "NODE_PATH",
    "PYTHONPATH",
    "LANG",
    "LC_ALL",
    "TERM",
    "JAVA_HOME",
  ];

  for (const key of safeKeysToPreserve) {
    if (process.env[key]) {
      sanitized[key] = process.env[key];
    }
  }

  const sandboxHome = customEnv.__SANDBOX_HOME__ || path.join(os.tmpdir(), "hackhub-sandbox-home");
  const sandboxTmp = customEnv.__SANDBOX_TMP__ || path.join(os.tmpdir(), "hackhub-sandbox-tmp");

  sanitized.HOME = sandboxHome;
  sanitized.TMPDIR = sandboxTmp;
  sanitized.TEMP = sandboxTmp;
  sanitized.TMP = sandboxTmp;
  sanitized.USER = "hackhub-sandbox";
  sanitized.LOGNAME = "hackhub-sandbox";

  // Set standard safe defaults & isolate package caches inside sandbox temp
  sanitized.CI = "true";
  sanitized.NODE_ENV = "development";
  sanitized.NPM_CONFIG_UPDATE_NOTIFIER = "false";
  sanitized.NPM_CONFIG_FUND = "false";
  sanitized.NPM_CONFIG_AUDIT = "false";
  sanitized.NPM_CONFIG_CACHE = path.join(sandboxTmp, "npm-cache");
  sanitized.PIP_CACHE_DIR = path.join(sandboxTmp, "pip-cache");
  sanitized.PIP_NO_INPUT = "1";
  sanitized.PYTHONDONTWRITEBYTECODE = "1";
  sanitized.PYTHONUNBUFFERED = "1";
  sanitized.GIT_TERMINAL_PROMPT = "0";

  // Merge safe custom variables (e.g. PORT, HOST)
  for (const [k, v] of Object.entries(customEnv)) {
    if (k.startsWith("__SANDBOX_") || k.startsWith("__DOCKER_")) continue;
    const isSensitive = SENSITIVE_KEY_PATTERNS.some((pat) => pat.test(k));
    if (!isSensitive && v !== undefined && v !== null) {
      sanitized[k] = String(v);
    }
  }

  return sanitized;
}

/**
 * Redacts known secret strings and high-entropy credential patterns from logs/errors.
 */
function redactSecretValues(text, extraSecrets = []) {
  if (!text) return "";
  let out = String(text);
  for (const sec of extraSecrets) {
    if (sec && typeof sec === "string" && sec.length >= 6) {
      out = out.split(sec).join("[REDACTED]");
    }
  }
  out = out.replace(/(AUTHORIZATION:\s*(?:Basic|Bearer)\s+)[^\s"']+/gi, "$1[REDACTED]");
  out = out.replace(/https?:\/\/[^/\s@]+:[^/\s@]+@/gi, "https://[REDACTED]@");
  out = out.replace(/(gh[pousr]_[A-Za-z0-9_]{12,}|github_pat_[A-Za-z0-9_]{12,})/g, "[REDACTED_GITHUB_TOKEN]");
  out = out.replace(/\b(sk-(?:proj-|ant-|live_|test_)?[A-Za-z0-9_-]{16,}|xai-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{20,}|AKIA[0-9A-Z]{16})\b/g, "[REDACTED_API_KEY]");
  return out;
}

module.exports = {
  getSanitizedEnv,
  redactSecretValues,
  SENSITIVE_KEY_PATTERNS,
};
