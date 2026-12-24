/**
 * =========================================================================
 *   HACKHUB AI — ROUND 2 REPO VERIFICATION FRONTEND STATE & UI TESTS
 * =========================================================================
 * Executes compiled TypeScript verification state helpers + checks
 * Round2RepoSubmissionForm, client.ts, githubRepo.ts, and useGithub.ts
 * for all required states, loading/dedup guards, and secret/session safety.
 * =========================================================================
 */

import assert from "assert";
import fs from "fs";
import path from "path";
import vm from "vm";
import { createRequire } from "module";
import { fileURLToPath } from "url";

const require = createRequire(import.meta.url);
const ts = require("typescript");

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const srcDir = path.resolve(__dirname, "../src");

function loadTsModule(relPath) {
  const fullPath = path.join(srcDir, relPath);
  const tsCode = fs.readFileSync(fullPath, "utf8");
  const { outputText } = ts.transpileModule(tsCode, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  });
  const mod = { exports: {} };
  const fn = new Function("exports", "require", "module", outputText);
  fn(mod.exports, require, mod);
  return mod.exports;
}

const stateHelper = loadTsModule("components/student-workspace/round2RepoVerificationState.ts");

let passed = 0;
let failed = 0;

function runTest(name, fn) {
  try {
    fn();
    console.log(`  PASS  ${name}`);
    passed++;
  } catch (err) {
    console.error(`  FAIL  ${name}: ${err.stack || err.message}`);
    failed++;
  }
}

console.log("=========================================================================");
console.log("  HACKHUB AI — ROUND 2 REPOSITORY VERIFICATION FRONTEND SUITE            ");
console.log("=========================================================================");

runTest("1. classifyRepoVerificationError maps all error states and formats retry time cleanly", () => {
  const { classifyRepoVerificationError, formatRetryAfterLabel, sanitizeVerificationMessage } = stateHelper;

  // Invalid URL / SHA
  const inv = classifyRepoVerificationError({ errorCode: "INVALID_GITHUB_URL", status: 400, message: "Bad URL" });
  assert.strictEqual(inv.status, "invalid_repository");

  // Private auth required
  const priv = classifyRepoVerificationError({ errorCode: "REPO_PRIVATE_OAUTH_REQUIRED", status: 403, requiresOAuth: true });
  assert.strictEqual(priv.status, "private_auth_required");
  assert.strictEqual(priv.showConnectOAuth, true);

  // Branch not found
  const br = classifyRepoVerificationError({ errorCode: "BRANCH_NOT_FOUND", status: 400, message: "Branch 'dev' missing" });
  assert.strictEqual(br.status, "branch_not_found");

  // Rate limited with retryAfterSeconds + resetAt + OAuth CTA
  const resetIso = new Date(Date.now() + 90_000).toISOString();
  const rl = classifyRepoVerificationError({
    errorCode: "GITHUB_RATE_LIMIT",
    status: 429,
    retryAfterSeconds: 90,
    resetAt: resetIso,
    requiresOAuth: true,
    message: "GitHub API rate limit exceeded.",
  });
  assert.strictEqual(rl.status, "rate_limited");
  assert.ok(rl.retryHint && /~2 min|90s/.test(rl.retryHint), `Expected formatted retry hint, got: ${rl.retryHint}`);
  assert.strictEqual(rl.showConnectOAuth, true);

  // Auth expired (401)
  const exp = classifyRepoVerificationError({
    errorCode: "GITHUB_AUTH_EXPIRED",
    status: 401,
    authExpired: true,
    message: "Token expired",
  });
  assert.strictEqual(exp.status, "auth_expired");
  assert.strictEqual(exp.showReconnectOAuth, true);

  // OAuth not connected (401 GITHUB_OAUTH_NOT_CONNECTED must NOT be misclassified as auth_expired)
  const notConn = classifyRepoVerificationError({
    errorCode: "GITHUB_OAUTH_NOT_CONNECTED",
    status: 401,
    requiresOAuth: true,
    message: "Connect GitHub OAuth before verifying.",
  });
  assert.strictEqual(notConn.status, "oauth_not_connected");
  assert.strictEqual(notConn.showConnectOAuth, true);

  // Account mismatch (403 GITHUB_ACCOUNT_MISMATCH)
  const mismatch = classifyRepoVerificationError({
    errorCode: "GITHUB_ACCOUNT_MISMATCH",
    status: 403,
    requiresOAuth: true,
    message: "OAuth account mismatch",
  });
  assert.strictEqual(mismatch.status, "account_mismatch");
  assert.strictEqual(mismatch.showReconnectOAuth, true);

  // Insufficient OAuth scope (403 GITHUB_INSUFFICIENT_SCOPE)
  const scopeErr = classifyRepoVerificationError({
    errorCode: "GITHUB_INSUFFICIENT_SCOPE",
    status: 403,
    requiresOAuth: true,
    message: "Missing repo scope",
  });
  assert.strictEqual(scopeErr.status, "insufficient_scope");
  assert.strictEqual(scopeErr.showReconnectOAuth, true);

  // Team ownership mismatch
  const ownErr = classifyRepoVerificationError({
    errorCode: "GITHUB_OWNERSHIP_MISMATCH",
    status: 403,
    message: "Repo owner mismatch",
  });
  assert.strictEqual(ownErr.status, "ownership_mismatch");

  // Secondary rate limit vs Primary rate limit titles
  const secRl = classifyRepoVerificationError({
    errorCode: "GITHUB_RATE_LIMIT",
    status: 429,
    rateLimitType: "secondary",
    retryAfterSeconds: 30,
  });
  assert.strictEqual(secRl.status, "rate_limited");
  assert.match(secRl.title, /Secondary Rate Limit/i);
  assert.ok(secRl.retryHint && secRl.retryHint.includes("30s"));

  // Repository permission denied & 404
  const permErr = classifyRepoVerificationError({ errorCode: "REPO_PERMISSION_DENIED", status: 403, requiresOAuth: true });
  assert.strictEqual(permErr.status, "permission_denied");
  const notFoundErr = classifyRepoVerificationError({ errorCode: "REPO_NOT_FOUND", status: 404, requiresOAuth: true });
  assert.strictEqual(notFoundErr.status, "not_found");

  // Temporarily unavailable (503 / network)
  const unavail = classifyRepoVerificationError({ errorCode: "GITHUB_UNAVAILABLE", status: 503 });
  assert.strictEqual(unavail.status, "temporarily_unavailable");

  // Secret & stack trace sanitization
  const scrubbed = sanitizeVerificationMessage(
    "Failed Bearer gho_secret1234567890 at Object.<anonymous> (/app/server.js:10:5)",
    "Safe fallback"
  );
  assert.strictEqual(scrubbed, "Safe fallback");
  assert.ok(!sanitizeVerificationMessage("Token ghp_abcdefghij12345 invalid", "fallback").includes("ghp_abcdefghij12345"));
  assert.ok(formatRetryAfterLabel(45, null).includes("45s"));
});

runTest("2. Round2RepoSubmissionForm supports all verification states, member OAuth access, duplicate submit guard, and auto-pin preservation", () => {
  const formCode = fs.readFileSync(
    path.join(srcDir, "components/student-workspace/Round2RepoSubmissionForm.tsx"),
    "utf8"
  );
  assert.ok(formCode.includes("inFlightValidateRef"), "Must guard duplicate rapid Verify clicks synchronously");
  assert.ok(formCode.includes("lastAutoPinnedShaRef"), "Must track auto-pinned SHA cleanly");
  assert.ok(formCode.includes("disabled={disableFields || validating || !form.githubLink.trim()}"), "Verify button must disable while verifying");
  assert.ok(formCode.includes('verificationStatus === "verifying"'));
  assert.ok(formCode.includes('verificationStatus === "verified"'));
  assert.ok(formCode.includes('setVerificationStatus("ownership_mismatch")'));
  assert.ok(formCode.includes("verificationErrorView"));
  assert.ok(formCode.includes("Reconnect GitHub OAuth"));
  assert.ok(formCode.includes("Connect GitHub OAuth"));
  assert.ok(formCode.includes("validationResult.verifiedAt"));
  assert.ok(formCode.includes("loadRepoAccessStatus(true)"), "Must force-refresh OAuth status after callback");
  assert.ok(!formCode.includes("ready for public repositories"), "Must not show contradictory public-ready message without OAuth token");
  assert.ok(!/\{isLeader\s*&&[\s\S]{0,180}Connect GitHub OAuth/.test(formCode), "Connect GitHub OAuth must be available to authorized team members too, not gated behind isLeader");
});

runTest("3. client.ts exempts /github/ 401 errors from wiping HackHub JWT session and attaches errorCode/rateLimit", () => {
  const clientCode = fs.readFileSync(path.join(srcDir, "api/client.ts"), "utf8");
  assert.ok(clientCode.includes('url.includes("/github/")'), "GitHub 401 must not wipe user HackHub session");
  assert.ok(clientCode.includes('errorCode === "GITHUB_AUTH_EXPIRED"'));
  assert.ok(clientCode.includes("retryAfterSeconds: data?.retryAfterSeconds"));
  assert.ok(clientCode.includes("resetAt: data?.resetAt"));
});

runTest("4. githubRepo.ts deduplicates getRepoAccessStatus and useGithub.ts debounces without retrying 4xx/429", () => {
  const repoApiCode = fs.readFileSync(path.join(srcDir, "api/githubRepo.ts"), "utf8");
  assert.ok(repoApiCode.includes("inFlightAccessStatusRequest"), "Must deduplicate concurrent getRepoAccessStatus calls");

  const hookCode = fs.readFileSync(path.join(srcDir, "hooks/useGithub.ts"), "utf8");
  assert.ok(hookCode.includes("setTimeout"), "useGithubAnalysis must debounce URL changes");
  assert.ok(hookCode.includes("retry: false"), "useGithubAnalysis must not retry rate-limited/failed responses");
  assert.ok(hookCode.includes("FULL_GITHUB_REPO_RE"), "useGithubAnalysis must wait for complete owner/repo URL");
});

console.log(`\nRESULTS: ${passed} passed, ${failed} failed out of ${passed + failed}`);
if (failed > 0) process.exit(1);
