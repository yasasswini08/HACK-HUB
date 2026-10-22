// =============================================
//   HackHub AI Execution Worker — Env Sanitizer
// =============================================
// Strips host secrets, database connection strings,
// API keys, and deployment credentials before spawning student processes.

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
];

/**
 * Returns a sanitized environment dictionary for child process execution.
 * @param {object} customEnv - Safe custom environment variables to inject (e.g. PORT)
 * @returns {object}
 */
function getSanitizedEnv(customEnv = {}) {
  const sanitized = {};

  // Preserve essential system paths
  const safeKeysToPreserve = [
    "PATH",
    "NODE_PATH",
    "PYTHONPATH",
    "USER",
    "LOGNAME",
    "HOME",
    "SHELL",
    "LANG",
    "LC_ALL",
    "TERM",
    "TMPDIR",
  ];

  for (const key of safeKeysToPreserve) {
    if (process.env[key]) {
      sanitized[key] = process.env[key];
    }
  }

  // Set standard safe defaults
  sanitized.CI = "true";
  sanitized.NODE_ENV = "development";
  sanitized.NPM_CONFIG_UPDATE_NOTIFIER = "false";
  sanitized.NPM_CONFIG_FUND = "false";
  sanitized.NPM_CONFIG_AUDIT = "false";
  sanitized.PYTHONDONTWRITEBYTECODE = "1";
  sanitized.PYTHONUNBUFFERED = "1";

  // Merge safe custom variables (e.g. PORT)
  for (const [k, v] of Object.entries(customEnv)) {
    const isSensitive = SENSITIVE_KEY_PATTERNS.some((pat) => pat.test(k));
    if (!isSensitive && v !== undefined && v !== null) {
      sanitized[k] = String(v);
    }
  }

  return sanitized;
}

module.exports = {
  getSanitizedEnv,
  SENSITIVE_KEY_PATTERNS,
};
