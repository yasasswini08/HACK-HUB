// =============================================
//   HackHub AI Execution Worker — Structured Error Taxonomy
// =============================================
// Maps low-level execution/sandbox failures into explicit diagnostic categories
// without altering existing top-level report.status or legacy report.errorCode contracts.

const ERROR_TAXONOMY = Object.freeze({
  SOURCE_CLONE_FAILED: {
    likelyCause: "The repository URL could not be cloned, branch/commit was not found, or Git credentials expired/were unauthorized.",
    recommendedNextAction: "Verify the repository is public (or reconnect GitHub OAuth), ensure the target branch/commit exists, and retry.",
  },
  REPOSITORY_INVALID: {
    likelyCause: "Submitted repository archive, files payload, or directory structure violates integrity or path rules.",
    recommendedNextAction: "Check for escaping symlinks, missing files, or malformed upload payloads and resubmit.",
  },
  UNSUPPORTED_STACK: {
    likelyCause: "No supported runtime manifest or executable entrypoint matched, or offline installation is disallowed for this ecosystem.",
    recommendedNextAction: "Ensure a valid project manifest (e.g. package.json, requirements.txt, pyproject.toml, pom.xml, build.gradle, go.mod, Cargo.toml, Gemfile, composer.json, index.html) sits at root or in standard monorepo subdirectories.",
  },
  MANIFEST_INVALID: {
    likelyCause: "A dependency manifest or package-manager config file has syntax errors or contains forbidden non-registry/unsafe directives.",
    recommendedNextAction: "Fix JSON/XML/TOML syntax errors and remove custom .npmrc/.pypirc/repository URLs pointing outside approved registries.",
  },
  DEPENDENCY_INSTALL_FAILED: {
    likelyCause: "Package resolution failed (missing package, lockfile mismatch, ERESOLVE conflict, missing compiled wheel, or filesystem error).",
    recommendedNextAction: "Regenerate the lockfile, align version constraints, or inspect the install log for the failing package.",
  },
  REGISTRY_UNAVAILABLE: {
    likelyCause: "Registry downloads are disabled under offline sandbox policy or the upstream registry/install proxy was unreachable.",
    recommendedNextAction: "Enable EXECUTION_ALLOW_INSTALL_NETWORK=true with approved registries or vendor dependencies offline.",
  },
  DEPENDENCY_TIMEOUT: {
    likelyCause: "Dependency resolution or package download exceeded the allocated installation timeout.",
    recommendedNextAction: "Trim unused heavy packages, provide a lockfile, or retry with a larger timeout budget.",
  },
  RESOURCE_LIMIT_EXCEEDED: {
    likelyCause: "Estimated or actual workspace storage, temporary download cache, RAM, CPU, or PID usage exceeded the worker's hard cap.",
    recommendedNextAction: "Remove bloated frameworks/datasets (e.g. CUDA PyTorch/TensorFlow wheels) or switch to lightweight/CPU-only dependencies.",
  },
  BUILD_FAILED: {
    likelyCause: "Application compilation, TypeScript/bundler step, or bytecode compilation exited with an error.",
    recommendedNextAction: "Fix the build error shown in buildResult.errors and verify the build script runs cleanly.",
  },
  STARTUP_FAILED: {
    likelyCause: "No runnable entrypoint was found, or the server process exited before listening cleanly.",
    recommendedNextAction: "Verify start scripts/entrypoints exist and honor the PORT environment variable on 127.0.0.1.",
  },
  PORT_DETECTION_FAILED: {
    likelyCause: "The process started but did not bind a discoverable HTTP listening socket in the container.",
    recommendedNextAction: "Bind the web server to 0.0.0.0 or 127.0.0.1 using process.env.PORT (or framework --port args).",
  },
  HEALTH_CHECK_FAILED: {
    likelyCause: "The server bound a port but failed to answer HTTP 2xx on /, /health, or /api/health within the readiness window.",
    recommendedNextAction: "Ensure at least one lightweight GET /, /health, or /api/health handler returns HTTP 200 without database blocking.",
  },
  PREVIEW_FAILED: {
    likelyCause: "Live preview lease expired, preview bridge timed out, or backend/frontend proxy forwarding failed.",
    recommendedNextAction: "Rerun execution to issue a fresh preview session and ensure HTTP handlers return non-empty responses.",
  },
  SECURITY_BLOCKED: {
    likelyCause: "Blocked by SSRF validation, symlink containment, path traversal guard, archive bounds, or disallowed hook/build config.",
    recommendedNextAction: "Remove private/internal IPs, escaping symlinks, unsafe URLs, or custom install hooks from the repository.",
  },
  EXECUTION_TIMEOUT: {
    likelyCause: "The execution job exceeded its maximum end-to-end runtime wall-clock timeout.",
    recommendedNextAction: "Check for infinite loops or long startup migrations and keep builds/startup under the job timeout.",
  },
  JOB_CANCELLED: {
    likelyCause: "Execution was cancelled by user/judge request or worker graceful shutdown.",
    recommendedNextAction: "Restart execution when ready.",
  },
});

function mapLegacyToDiagnosticCode({ errorCode = "", status = "", stage = "", message = "" } = {}) {
  const ec = String(errorCode || "").toUpperCase();
  const st = String(status || "").toUpperCase();
  const msg = String(message || "");
  if (ERROR_TAXONOMY[ec]) return ec;
  if (ec === "DISK_QUOTA_EXCEEDED" || ec === "RESOURCE_LIMIT_EXCEEDED") return "RESOURCE_LIMIT_EXCEEDED";
  if (/ENOSPC|\bErrno\s*28\b|No space left on device|disk quota exceeded/i.test(msg)) return "RESOURCE_LIMIT_EXCEEDED";
  if (ec === "COMMIT_VERIFICATION_FAILED" || ec === "REPOSITORY_ACCESS_FAILED") return "SOURCE_CLONE_FAILED";
  if (ec === "SANDBOX_INITIALIZATION_FAILED") return "STARTUP_FAILED";
  if (ec === "EXECUTION_TIMEOUT" || st === "TIMED_OUT") return "EXECUTION_TIMEOUT";
  if (st === "CANCELLED") return "JOB_CANCELLED";
  if (ec === "SECURITY_BLOCKED") return "SECURITY_BLOCKED";
  if (ec === "INSTALLATION_FAILED") {
    if (/timed out/i.test(msg)) return "DEPENDENCY_TIMEOUT";
    if (/malformed|unsafe|blocked custom|rejected/i.test(msg)) return "MANIFEST_INVALID";
    if (/network|--network=none|ENETUNREACH|EAI_AGAIN|REGISTRY_UNAVAILABLE/i.test(msg)) return "REGISTRY_UNAVAILABLE";
    return "DEPENDENCY_INSTALL_FAILED";
  }
  if (ec === "ENVIRONMENT_UNAVAILABLE" || (st === "UNSUPPORTED" && /network|offline|proxy|unavailable/i.test(msg))) {
    return /network|offline|proxy|registry/i.test(msg) ? "REGISTRY_UNAVAILABLE" : "UNSUPPORTED_STACK";
  }
  if (ec === "UNSUPPORTED_STACK" || st === "UNSUPPORTED") return "UNSUPPORTED_STACK";
  if (ec === "BUILD_FAILED") return "BUILD_FAILED";
  if (ec === "STARTUP_FAILED") return "STARTUP_FAILED";
  if (ec === "RUNTIME_UNHEALTHY") {
    if (/listen|port/i.test(msg)) return "PORT_DETECTION_FAILED";
    return "HEALTH_CHECK_FAILED";
  }
  if (stage === "CLONING_SOURCE") return "SOURCE_CLONE_FAILED";
  if (stage === "INSTALLING_DEPENDENCIES") return "DEPENDENCY_INSTALL_FAILED";
  if (stage === "BUILDING") return "BUILD_FAILED";
  if (stage === "STARTING_APPLICATION") return "STARTUP_FAILED";
  return "UNSUPPORTED_STACK";
}

function buildStructuredError({
  errorCode = "",
  legacyCode = "",
  diagnosticCode = "",
  status = "",
  stage = "GENERAL",
  message = "",
  logs = [],
} = {}) {
  const effectiveLegacy = errorCode || legacyCode || "";
  const code = diagnosticCode && ERROR_TAXONOMY[diagnosticCode]
    ? diagnosticCode
    : mapLegacyToDiagnosticCode({ errorCode: effectiveLegacy, status, stage, message });
  const meta = ERROR_TAXONOMY[code] || ERROR_TAXONOMY.UNSUPPORTED_STACK;
  const recentLogs = Array.isArray(logs)
    ? logs.slice(-8).map((l) => `[${l.stage || "GENERAL"}] ${l.message || ""}`).filter(Boolean)
    : [];
  return {
    code,
    diagnosticCode: code,
    legacyErrorCode: effectiveLegacy || code,
    stage: stage || "GENERAL",
    explanation: String(message || meta.likelyCause),
    recentLogs,
    likelyCause: meta.likelyCause,
    recommendedNextAction: meta.recommendedNextAction,
  };
}

module.exports = {
  ERROR_TAXONOMY,
  mapLegacyToDiagnosticCode,
  buildStructuredError,
};
