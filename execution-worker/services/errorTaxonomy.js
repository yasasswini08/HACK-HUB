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

const EXTENDED_ERROR_TAXONOMY = Object.freeze({
  UNSUPPORTED_FRAMEWORK: {
    retryable: false,
    likelyCause: "Detected project framework is unsupported by the sandbox execution adapters.",
    recommendedNextAction: "Submit a project built on a supported runtime/framework stack.",
  },
  MISSING_WORKER_CAPABILITY: {
    retryable: false,
    likelyCause: "No online execution worker provides the native system libraries or runtime capabilities required by this project.",
    recommendedNextAction: "Ensure a compatible worker pool (e.g. scientific pool with GDAL/GEOS/PROJ) is connected and retry.",
  },
  GPU_UNAVAILABLE: {
    retryable: false,
    likelyCause: "Project requires CUDA/NVIDIA GPU acceleration, and no GPU worker pool is currently available.",
    recommendedNextAction: "Route this repository to an enabled GPU worker pool or configure CPU-compatible dependencies.",
  },
  INSUFFICIENT_RAM: {
    retryable: true,
    likelyCause: "Available worker RAM is below the project's estimated memory requirement.",
    recommendedNextAction: "Retry when worker memory frees up or allocate a higher-memory worker pool.",
  },
  INSUFFICIENT_DISK: {
    retryable: true,
    likelyCause: "Available worker workspace/scratch disk space is insufficient for dependencies and build artifacts.",
    recommendedNextAction: "Trim heavy unused packages or schedule on a worker pool with sufficient disk capacity.",
  },
  NATIVE_LIBRARY_FAILURE: {
    retryable: false,
    likelyCause: "A required OS shared library (e.g. libgdal, libgeos, libproj, libGL, HDF5, NetCDF) is missing or incompatible.",
    recommendedNextAction: "Run on a scientific worker image providing compatible system libraries.",
  },
  CACHE_FAILURE: {
    retryable: true,
    likelyCause: "Dependency cache verification failed (checksum mismatch or expired entry); fallback install required.",
    recommendedNextAction: "Clear or bypass corrupted cache entry and reinstall dependencies cleanly.",
  },
  WORKER_UNAVAILABLE: {
    retryable: true,
    likelyCause: "Isolated execution worker is unreachable, unconfigured, or temporarily saturated.",
    recommendedNextAction: "Verify worker health and connectivity, then retry execution.",
  },
  QUEUE_TIMEOUT: {
    retryable: true,
    likelyCause: "Job waited too long in the execution queue without acquiring a healthy worker slot.",
    recommendedNextAction: "Retry when cluster execution slots become available.",
  },
  RESOURCE_RESERVATION_FAILURE: {
    retryable: true,
    likelyCause: "Atomic worker capacity reservation failed or conflicted with a duplicate dispatch.",
    recommendedNextAction: "Check existing job status before retrying.",
  },
  ISOLATION_FAILURE: {
    retryable: false,
    likelyCause: "Worker container isolation verification failed closed (no untrusted execution allowed without Docker/sandbox attestation).",
    recommendedNextAction: "Verify Docker daemon and hardened sandbox image availability on the execution worker.",
  },
  WORKER_HEARTBEAT_TIMEOUT: {
    retryable: true,
    likelyCause: "Assigned execution worker stopped sending healthy heartbeats before completion.",
    recommendedNextAction: "Check worker process health and reschedule onto a healthy worker.",
  },
  MULTI_SERVICE_STARTUP_FAILURE: {
    retryable: false,
    likelyCause: "One or more dependent services (backend, worker, backing service, or frontend) failed during startup or health verification.",
    recommendedNextAction: "Inspect per-service logs in runtimeResult.serviceHealth and verify service startup scripts and ports.",
  },
});

const DIAGNOSTIC_ERROR_CATALOG = Object.freeze({
  ...ERROR_TAXONOMY,
  ...EXTENDED_ERROR_TAXONOMY,
});

function mapLegacyToDiagnosticCode({ errorCode = "", status = "", stage = "", message = "" } = {}) {
  const ec = String(errorCode || "").toUpperCase();
  const st = String(status || "").toUpperCase();
  const msg = String(message || "");
  if (DIAGNOSTIC_ERROR_CATALOG[ec]) return ec;
  if (ec === "DISK_QUOTA_EXCEEDED" || ec === "RESOURCE_LIMIT_EXCEEDED") return "RESOURCE_LIMIT_EXCEEDED";
  if (/ENOSPC|\bErrno\s*28\b|No space left on device|disk quota exceeded/i.test(msg)) return "RESOURCE_LIMIT_EXCEEDED";
  if (/ENOMEM|Cannot allocate memory|OOMKilled/i.test(msg)) return "INSUFFICIENT_RAM";
  if (/cannot open shared object file|libgdal|libgeos|libproj|libhdf5|libnetcdf|libGL\.so/i.test(msg)) return "NATIVE_LIBRARY_FAILURE";
  if (ec === "COMMIT_VERIFICATION_FAILED" || ec === "REPOSITORY_ACCESS_FAILED") return "SOURCE_CLONE_FAILED";
  if (ec === "SANDBOX_INITIALIZATION_FAILED") return "ISOLATION_FAILURE";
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
    if (/tunnel|unreachable|stale|not configured/i.test(msg)) return "WORKER_UNAVAILABLE";
    return /network|offline|proxy|registry/i.test(msg) ? "REGISTRY_UNAVAILABLE" : "UNSUPPORTED_STACK";
  }
  if (ec === "UNSUPPORTED_STACK" || st === "UNSUPPORTED") return "UNSUPPORTED_STACK";
  if (ec === "BUILD_FAILED") return "BUILD_FAILED";
  if (ec === "STARTUP_FAILED") return "STARTUP_FAILED";
  if (ec === "RUNTIME_UNHEALTHY") {
    if (/multi-service|partial health|dependent service/i.test(msg)) return "MULTI_SERVICE_STARTUP_FAILURE";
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
  internalContext = null,
} = {}) {
  const effectiveLegacy = errorCode || legacyCode || "";
  const code = diagnosticCode && DIAGNOSTIC_ERROR_CATALOG[diagnosticCode]
    ? diagnosticCode
    : mapLegacyToDiagnosticCode({ errorCode: effectiveLegacy, status, stage, message });
  const meta = DIAGNOSTIC_ERROR_CATALOG[code] || ERROR_TAXONOMY.UNSUPPORTED_STACK;
  const retryable =
    typeof meta.retryable === "boolean"
      ? meta.retryable
      : ["REGISTRY_UNAVAILABLE", "DEPENDENCY_TIMEOUT", "PREVIEW_FAILED", "EXECUTION_TIMEOUT"].includes(code);
  const recentLogs = Array.isArray(logs)
    ? logs.slice(-8).map((l) => `[${l.stage || "GENERAL"}] ${l.message || ""}`).filter(Boolean)
    : [];
  return {
    code,
    diagnosticCode: code,
    legacyErrorCode: effectiveLegacy || code,
    stage: stage || "GENERAL",
    retryable,
    explanation: String(message || meta.likelyCause),
    recentLogs,
    likelyCause: meta.likelyCause,
    recommendedNextAction: meta.recommendedNextAction,
    ...(internalContext ? { internalContext } : {}),
  };
}

module.exports = {
  ERROR_TAXONOMY,
  EXTENDED_ERROR_TAXONOMY,
  DIAGNOSTIC_ERROR_CATALOG,
  mapLegacyToDiagnosticCode,
  buildStructuredError,
};
