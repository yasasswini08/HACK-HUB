// =============================================
//   HackHub AI Execution Worker — Sandbox Runner
// =============================================
const fs = require("fs").promises;
const path = require("path");
const os = require("os");
const crypto = require("crypto");
const { acquireSource, computeDirectorySize } = require("./sourceAcquisition");
const { inspectRepositoryWorkspace } = require("./repoIntelligence");
const { detectAdapter } = require("../adapters");
const { detectNodePackageManager } = require("../adapters/nodePackageHelper");
const { getAvailablePort, releasePort } = require("./portManager");
const { probeHealth, probeApiEndpoints, runSafeSmokeTests } = require("./healthChecker");
const { captureBrowserEvidence } = require("./browserVerifier");
const {
  killProcessTree,
  cancelJobProcesses,
  cancelJobProcessesAsync,
  startContainerSession,
  stopContainerSession,
} = require("../security/processManager");
const { startInstallProxySession } = require("../security/installProxy");
const { redactSecretValues } = require("../security/envSanitizer");
const { resolveIsolationProvider } = require("../security/isolationProvider");
const { getWorkerInstanceIdentity } = require("../security/isolationRuntime");
const { registerPreviewSession, stopPreviewSession } = require("./previewSessionManager");
const { planExecutionResources, readRequirementFileText } = require("./resourcePlanner");
const { buildStructuredError } = require("./errorTaxonomy");
const { extractDeclarativePyprojectDeps, classifyInstallFailure } = require("./dependencyResolver");
const { inspectRuntimeMetadata } = require("./runtimeMetadata");
const {
  resolveWorkerId,
  resolveWorkerPoolType,
  probeGpuCapabilities,
  validateSandboxImageSelection,
} = require("./workerCapabilities");

/**
 * Executes a full code execution job in an isolated disposable sandbox.
 * Enforces Stage A (Repo Intelligence), Stage B (Env isolation),
 * Stage C (Dependency install), Stage D (Build & runtime health/API probes),
 * Stage E (Automated team tests & labeled safe smoke tests), and atomic teardown.
 */
async function executeSandboxJob(jobData, onProgress = null) {
  const {
    jobId,
    sourceType = "github",
    sourceUrl = "",
    branch = "",
    targetCommitSha = "",
    ephemeralAuthToken = "",
    files = [],
    roundNumber = 2,
    teamId = "",
    hackathonId = "",
    keepPreviewAliveMs = 0,
    selectedWorkerPool = "",
    workerId = "",
    approvedSandboxImage = "",
    routingDecision = null,
    _abortState = null,
    _isolation = null,
    _dockerSpawn = undefined,
    _dockerExecFile = undefined,
    _executionTimeoutMs = null,
  } = jobData;

  const isAborted = () => Boolean(_abortState && _abortState.aborted);

  const startTime = Date.now();
  const MAX_REPORT_LOGS = Math.max(50, Number(process.env.MAX_REPORT_LOGS) || 500);
  const MAX_EXECUTION_EVENTS = 100;
  const effectiveWorkerPool = selectedWorkerPool || resolveWorkerPoolType();
  const effectiveWorkerId = workerId || resolveWorkerId();
  const logs = [];
  const executionEvents = [];
  const limitations = [];
  const secretList = [ephemeralAuthToken, process.env.EXECUTION_WORKER_SECRET].filter(Boolean);

  const emitEvent = (eventType, details = {}) => {
    const evt = {
      eventType,
      timestamp: new Date().toISOString(),
      jobId: String(jobId || ""),
      selectedPool: details.selectedPool || effectiveWorkerPool,
      workerId: effectiveWorkerId,
      runtime: details.runtime || report?.detectedRuntime?.language || "",
      framework: details.framework || report?.detectedRuntime?.framework || "",
      stage: details.stage || eventType,
      durationMs: Date.now() - startTime,
      ...(details.errorCode ? { errorCode: details.errorCode } : {}),
      ...(details.retryStatus ? { retryStatus: details.retryStatus } : {}),
      ...(details.detail ? { detail: redactSecretValues(String(details.detail), secretList).slice(0, 300) } : {}),
    };
    if (executionEvents.length < MAX_EXECUTION_EVENTS) {
      executionEvents.push(evt);
    }
    if (onProgress) {
      onProgress({ type: "event", event: evt });
    }
  };

  const addLog = (entry) => {
    const logItem = {
      timestamp: new Date(),
      stage: entry.stage || "GENERAL",
      level: entry.level || "info",
      message: redactSecretValues(entry.message || "", secretList),
    };
    if (logs.length < MAX_REPORT_LOGS) {
      logs.push(logItem);
      if (onProgress) {
        onProgress({ type: "log", log: logItem });
      }
    } else if (logs.length === MAX_REPORT_LOGS && logs[MAX_REPORT_LOGS - 1]?.stage !== "TRUNCATED") {
      const truncItem = {
        timestamp: new Date(),
        stage: "TRUNCATED",
        level: "warn",
        message: `Log buffer reached limit (${MAX_REPORT_LOGS} entries); further verbose log entries suppressed.`,
      };
      logs[MAX_REPORT_LOGS - 1] = truncItem;
      if (onProgress) {
        onProgress({ type: "log", log: truncItem });
      }
    }
  };

  const updateStage = (stage, percent) => {
    if (onProgress) {
      onProgress({ type: "stage", stage, percent });
    }
  };

  const provider = resolveIsolationProvider(_isolation);
  const tempBase = path.join(os.tmpdir(), "hackhub-sandboxes");
  await fs.mkdir(tempBase, { recursive: true });
  const safeId = String(jobId || "job").replace(/[^a-zA-Z0-9_-]/g, "");
  const jobRoot = path.join(tempBase, `job_${safeId}_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`);
  let sandboxDir = path.join(jobRoot, "repo");
  let sandboxHome = path.join(jobRoot, "home");
  let sandboxTmp = path.join(jobRoot, "tmp");
  let envFilePath = "";

  const sandboxEnv = {
    __SANDBOX_HOME__: sandboxHome,
    __SANDBOX_TMP__: sandboxTmp,
  };

  let appHandle = null;
  let allocatedPort = null;
  let dockerSession = null;
  let activeInstallProxy = null;
  let deadlineTimer = null;
  let diskQuotaTimer = null;
  let timedOut = false;
  let diskQuotaExceeded = false;
  let status = "COMPLETED";
  let errorCode = "";
  let failureReason = "";
  let previewLeaseRegistered = false;
  let cleanupDone = false;

  const report = {
    jobId,
    errorCode: "",
    sourceRevision: "",
    gitProvenance: {
      commitSha: targetCommitSha || "",
      commitShortSha: (targetCommitSha || "").slice(0, 7),
      branch: branch || "",
      commitAuthor: "",
      committedAt: "",
      commitMessage: "",
    },
    detectedRuntime: {
      language: "",
      framework: "",
      packageManager: "",
      runtimeAdapter: "",
      runtimeVersion: "",
      buildSystem: "",
      testFramework: "",
      entryPoint: "",
    },
    installResult: {
      status: "pending",
      command: "",
      packageManager: "",
      durationMs: 0,
      exitCode: null,
      outputSummary: "",
      environmentLimitation: "",
      errors: [],
    },
    buildResult: {
      status: "pending",
      command: "",
      durationMs: 0,
      exitCode: null,
      outputSummary: "",
      errors: [],
      warnings: [],
    },
    testResult: {
      status: "pending",
      framework: "none",
      command: "",
      totalTests: 0,
      passedTests: 0,
      failedTests: 0,
      skippedTests: 0,
      durationMs: 0,
      exitCode: null,
      failures: [],
    },
    smokeTestResult: {
      source: "hackhub_smoke_probe",
      status: "skipped",
      total: 0,
      passed: 0,
      failed: 0,
      checks: [],
    },
    runtimeResult: {
      status: "pending",
      port: null,
      startupDurationMs: 0,
      healthCheckStatus: "pending",
      reachabilityUrl: "",
      previewAvailable: false,
      previewExpiresAt: null,
      apiProbes: [],
      consoleErrors: [],
      exitCode: null,
      errors: [],
    },
    isolation: _isolation || null,
    repoIntelligence: null,
    projectProfile: null,
    selectedWorkerPool: effectiveWorkerPool,
    routingDecision: routingDecision || null,
    executionEvents,
    resourcePlan: null,
    structuredError: null,
    evidence: {
      screenshots: [],
      artifacts: [],
      limitations: [],
      integrity: {
        sourceFingerprint: "",
        verifiedAt: new Date(),
      },
    },
    logs,
  };

  try {
    // ----------------------------------------------------
    // FAIL-CLOSED ISOLATION PROVIDER GATE (Never execute on unverified host)
    // ----------------------------------------------------
    let prepared;
    try {
      prepared = await provider.prepareJob({ jobRoot });
    } catch (isoErr) {
      const isoMsg = isoErr.message || "ENVIRONMENT_UNAVAILABLE: Verified OS/container isolation runtime is required.";
      status = "UNSUPPORTED";
      errorCode = "ENVIRONMENT_UNAVAILABLE";
      failureReason = isoMsg;
      limitations.push(isoMsg);
      addLog({ stage: "PREPARING", level: "error", message: isoMsg });
      return finalizeReport(status, failureReason);
    }
    sandboxDir = prepared.sandboxDir;
    sandboxHome = prepared.sandboxHome;
    sandboxTmp = prepared.sandboxTmp;
    envFilePath = prepared.envFilePath || "";
    const ownerMetaPath = path.join(jobRoot, ".worker_owner.json");
    await fs
      .writeFile(
        ownerMetaPath,
        JSON.stringify({ ...getWorkerInstanceIdentity(), jobId: String(jobId || ""), createdAt: Date.now() }),
        { mode: 0o600 }
      )
      .catch(() => {});
    sandboxEnv.__SANDBOX_HOME__ = sandboxHome;
    sandboxEnv.__SANDBOX_TMP__ = sandboxTmp;
    if (prepared.provider === "docker_container") {
      const targetImage = approvedSandboxImage || prepared.image || process.env.SANDBOX_CONTAINER_IMAGE || "hackhub-sandbox:latest";
      const imageCheck = approvedSandboxImage
        ? { allowed: true, image: approvedSandboxImage }
        : validateSandboxImageSelection(targetImage, {
            ..._isolation,
            mode: prepared.mode,
            sandboxImage: targetImage,
            _dockerExecFile,
            _dockerSpawn,
          });
      if (!imageCheck.allowed) {
        status = "FAILED";
        errorCode = "SANDBOX_INITIALIZATION_FAILED";
        failureReason = imageCheck.error || "Sandbox container image failed allowlist/digest validation.";
        addLog({ stage: "PREPARING", level: "error", message: failureReason });
        return finalizeReport(status, failureReason);
      }
      sandboxEnv.__DOCKER_CONFIG__ = {
        enabled: true,
        image: imageCheck.image,
        workerPool: effectiveWorkerPool,
        workspaceDir: sandboxDir,
        scratchTmpDir: prepared.scratchTmpDir || sandboxTmp,
        envFilePath,
        jobId,
        cpus: prepared.limits?.cpus,
        memoryMb: prepared.limits?.memoryMb,
        pidsLimit: prepared.limits?.pidsLimit,
        tmpfsMb: prepared.limits?.tmpfsMb,
        _spawn: _dockerSpawn,
        _execFile: _dockerExecFile,
      };
    }
    report.isolation = {
      ...(report.isolation || {}),
      provider: prepared.provider,
      mode: prepared.mode,
      isolated: prepared.isolated,
      limits: prepared.limits,
    };

    let effectiveTimeoutMs =
      Number(_executionTimeoutMs) > 0
        ? Number(_executionTimeoutMs)
        : Number(prepared.limits?.executionTimeoutMs) || 180000;

    const triggerTimeout = () => {
      if (timedOut) return;
      timedOut = true;
      status = "TIMED_OUT";
      errorCode = "EXECUTION_TIMEOUT";
      failureReason = `Execution exceeded maximum timeout (${Math.round(effectiveTimeoutMs / 1000)}s) and sandbox was terminated.`;
      addLog({ stage: "GENERAL", level: "error", message: failureReason });
      if (appHandle) {
        try {
          if (Array.isArray(appHandle.allHandles)) {
            for (const h of appHandle.allHandles) {
              if (h.childProcess && typeof h.childProcess.kill === "function") h.childProcess.kill();
            }
          } else if (appHandle.childProcess && typeof appHandle.childProcess.kill === "function") {
            appHandle.childProcess.kill();
          }
        } catch (_) {}
      }
      cancelJobProcesses(jobId, _dockerExecFile);
      if (dockerSession?.containerName) {
        stopContainerSession({ containerName: dockerSession.containerName, jobId, _execFile: _dockerExecFile }).catch(() => {});
      }
    };
    deadlineTimer = setTimeout(triggerTimeout, effectiveTimeoutMs);
    if (typeof deadlineTimer.unref === "function") deadlineTimer.unref();

    const defaultQuotaMb = Number(prepared.limits?.diskQuotaMb) || 250;
    const defaultScratchQuotaMb = Number(prepared.limits?.scratchQuotaMb) || defaultQuotaMb;
    const requestedQuotaMb = Number(process.env.SANDBOX_DISK_QUOTA_MB);
    let effectiveWorkspaceQuotaMb =
      requestedQuotaMb > 0 ? Math.min(requestedQuotaMb, defaultQuotaMb) : defaultQuotaMb;
    let effectiveScratchQuotaMb =
      requestedQuotaMb > 0 ? Math.min(requestedQuotaMb, defaultScratchQuotaMb) : defaultScratchQuotaMb;
    let maxWorkspaceBytes = Math.max(1024, Math.floor(effectiveWorkspaceQuotaMb * 1024 * 1024));
    let maxScratchBytes = Math.max(1024, Math.floor(effectiveScratchQuotaMb * 1024 * 1024));

    const stopInstallProxy = async () => {
      if (!activeInstallProxy) return;
      const px = activeInstallProxy;
      activeInstallProxy = null;
      await px.stop().catch(() => {});
    };

    const enforceDiskQuota = async () => {
      if (diskQuotaExceeded || !sandboxDir) return true;
      const workspaceBytes = await computeDirectorySize(sandboxDir, maxWorkspaceBytes);
      const scratchBytes = sandboxTmp ? await computeDirectorySize(sandboxTmp, maxScratchBytes) : 0;
      const workspaceExceeded = workspaceBytes > maxWorkspaceBytes;
      const scratchExceeded = scratchBytes > maxScratchBytes;
      if (workspaceExceeded || scratchExceeded) {
        diskQuotaExceeded = true;
        status = "FAILED";
        errorCode = "DISK_QUOTA_EXCEEDED";
        failureReason = workspaceExceeded
          ? `Workspace disk quota exceeded (${effectiveWorkspaceQuotaMb} MB workspace limit); terminating execution sandbox.`
          : `Scratch disk quota exceeded (${effectiveScratchQuotaMb} MB scratch limit); terminating execution sandbox.`;
        addLog({ stage: "GENERAL", level: "error", message: failureReason });
        limitations.push(failureReason);
        if (appHandle) {
          try {
            if (Array.isArray(appHandle.allHandles)) {
              for (const h of appHandle.allHandles) {
                if (h.childProcess && typeof h.childProcess.kill === "function") h.childProcess.kill();
              }
            } else if (appHandle.childProcess && typeof appHandle.childProcess.kill === "function") {
              appHandle.childProcess.kill();
            }
          } catch (_) {}
        }
        cancelJobProcesses(jobId, _dockerExecFile);
        stopInstallProxy().catch(() => {});
        if (dockerSession?.containerName) {
          stopContainerSession({ containerName: dockerSession.containerName, jobId, _execFile: _dockerExecFile }).catch(() => {});
        }
        return false;
      }
      return true;
    };

    diskQuotaTimer = setInterval(() => {
      enforceDiskQuota().catch(() => {});
    }, 500);
    if (typeof diskQuotaTimer.unref === "function") diskQuotaTimer.unref();

    // ----------------------------------------------------
    // STAGE 1: PREPARING & CLONING SOURCE (PINNED COMMIT)
    // ----------------------------------------------------
    emitEvent("PROJECT_RECEIVED", { stage: "QUEUED" });
    updateStage("PREPARING", 8);
    emitEvent("PREPARING", { stage: "PREPARING" });
    addLog({ stage: "PREPARING", message: "Initializing isolated disposable sandbox workspace..." });

    if (timedOut) return finalizeReport("TIMED_OUT", failureReason);
    if (isAborted()) return finalizeReport("CANCELLED", "Job cancelled before source acquisition.");

    updateStage("CLONING_SOURCE", 16);
    const acq = await acquireSource(
      { sourceType, sourceUrl, branch, targetCommitSha, ephemeralAuthToken, files, targetDir: sandboxDir },
      { onLog: addLog, jobId, sandboxEnv }
    );

    if (timedOut) return finalizeReport("TIMED_OUT", failureReason);
    if (isAborted()) return finalizeReport("CANCELLED", "Job cancelled during source acquisition.");

    if (!acq.success) {
      status = "FAILED";
      errorCode = /commit|sha/i.test(acq.error || "")
        ? "COMMIT_VERIFICATION_FAILED"
        : /security|blocked|ssrf|symlink|traversal|forbidden|private\/reserved|internal host|credentials are not allowed|unsupported protocol|unsafe/i.test(acq.error || "")
        ? "SECURITY_BLOCKED"
        : "REPOSITORY_ACCESS_FAILED";
      failureReason = redactSecretValues(`Source acquisition failed: ${acq.error}`, secretList);
      addLog({ stage: "CLONING_SOURCE", level: "error", message: failureReason });
      return finalizeReport(status, failureReason);
    }

    report.sourceRevision = acq.revision;
    if (acq.gitProvenance) {
      report.gitProvenance = { ...report.gitProvenance, ...acq.gitProvenance };
    }
    report.evidence.integrity.sourceFingerprint = crypto
      .createHash("sha256")
      .update(acq.revision || `${jobId}-${Date.now()}`)
      .digest("hex");

    // ----------------------------------------------------
    // STAGE 2: STAGE A — REPOSITORY INTELLIGENCE & VALIDATION
    // ----------------------------------------------------
    updateStage("VALIDATING_SOURCE", 26);
    emitEvent("PROJECT_ANALYZING", { stage: "VALIDATING_SOURCE" });
    addLog({ stage: "VALIDATING_SOURCE", message: "Scanning repository structure, manifests, components, and security hygiene..." });

    const repoIntel = await inspectRepositoryWorkspace(sandboxDir);
    report.repoIntelligence = repoIntel;
    report.projectProfile = repoIntel.projectProfile || null;
    if (repoIntel.committedSecretFiles && repoIntel.committedSecretFiles.length > 0) {
      limitations.push(`Committed secret file(s) detected and skipped: ${repoIntel.committedSecretFiles.join(", ")}`);
    }

    const gpuCap = probeGpuCapabilities();
    const isGpuVerifiedWorker =
      effectiveWorkerPool === "gpu" &&
      (gpuCap.available || Boolean(_isolation && _isolation.gpu?.available && _isolation.gpu?.verified !== false));
    if (repoIntel.projectProfile?.requiresGPU && !isGpuVerifiedWorker) {
      const resourcePlanGpu = await planExecutionResources(sandboxDir, repoIntel, { poolType: effectiveWorkerPool }).catch(() => null);
      if (resourcePlanGpu) report.resourcePlan = resourcePlanGpu;
      status = "UNSUPPORTED";
      errorCode = "GPU_UNAVAILABLE";
      failureReason = `Project requires NVIDIA/CUDA GPU acceleration (${(repoIntel.projectProfile.gpuReasons || []).join("; ") || "CUDA runtime detected"}), but GPU hardware is unavailable on this '${effectiveWorkerPool}' worker.`;
      addLog({ stage: "VALIDATING_SOURCE", level: "error", message: failureReason });
      limitations.push(failureReason);
      report.runtimeResult.status = "unsupported";
      report.runtimeResult.healthCheckStatus = "skipped";
      return finalizeReport(status, failureReason);
    }

    emitEvent("PROJECT_VALIDATED", {
      stage: "VALIDATING_SOURCE",
      detail: repoIntel.projectProfile ? `type=${repoIntel.projectProfile.projectType}, pool=${repoIntel.projectProfile.recommendedWorkerPool}` : "validated",
    });

    const resourcePlan = await planExecutionResources(sandboxDir, repoIntel, { poolType: effectiveWorkerPool });
    report.resourcePlan = resourcePlan;
    emitEvent("RESOURCE_ESTIMATED", {
      stage: "VALIDATING_SOURCE",
      detail: `profile=${resourcePlan.profile}, mem=${resourcePlan.limits?.memoryMb}MB, disk=${resourcePlan.limits?.workspaceQuotaMb}MB`,
    });
    if (!resourcePlan.feasible) {
      status = "UNSUPPORTED";
      errorCode = resourcePlan.errorCode || "RESOURCE_LIMIT_EXCEEDED";
      failureReason = resourcePlan.reason;
      addLog({ stage: "VALIDATING_SOURCE", level: "error", message: failureReason });
      limitations.push(failureReason);
      report.runtimeResult.status = "unsupported";
      report.runtimeResult.healthCheckStatus = "skipped";
      return finalizeReport(status, failureReason);
    }

    const plannedWorkspaceMb = Number(resourcePlan.limits?.workspaceQuotaMb);
    const plannedScratchMb = Number(resourcePlan.limits?.scratchQuotaMb);
    if (plannedWorkspaceMb > 0) {
      effectiveWorkspaceQuotaMb =
        requestedQuotaMb > 0 ? Math.min(requestedQuotaMb, plannedWorkspaceMb) : plannedWorkspaceMb;
      maxWorkspaceBytes = Math.max(1024, Math.floor(effectiveWorkspaceQuotaMb * 1024 * 1024));
    }
    if (plannedScratchMb > 0) {
      effectiveScratchQuotaMb =
        requestedQuotaMb > 0 ? Math.min(requestedQuotaMb, plannedScratchMb) : plannedScratchMb;
      maxScratchBytes = Math.max(1024, Math.floor(effectiveScratchQuotaMb * 1024 * 1024));
    }
    if (!(Number(_executionTimeoutMs) > 0) && resourcePlan.limits?.executionTimeoutMs > effectiveTimeoutMs) {
      effectiveTimeoutMs = Number(resourcePlan.limits.executionTimeoutMs);
      const remainingTimeoutMs = Math.max(1000, effectiveTimeoutMs - (Date.now() - startTime));
      if (deadlineTimer) clearTimeout(deadlineTimer);
      deadlineTimer = setTimeout(triggerTimeout, remainingTimeoutMs);
      if (typeof deadlineTimer.unref === "function") deadlineTimer.unref();
    }
    if (sandboxEnv.__DOCKER_CONFIG__ && resourcePlan.limits) {
      sandboxEnv.__DOCKER_CONFIG__.cpus = resourcePlan.limits.cpus;
      sandboxEnv.__DOCKER_CONFIG__.memoryMb = resourcePlan.limits.memoryMb;
      sandboxEnv.__DOCKER_CONFIG__.pidsLimit = resourcePlan.limits.pidsLimit;
      sandboxEnv.__DOCKER_CONFIG__.tmpfsMb = resourcePlan.limits.tmpfsMb;
    }
    report.isolation.limits = {
      ...(report.isolation.limits || {}),
      ...(resourcePlan.limits || {}),
      diskQuotaMb: effectiveWorkspaceQuotaMb,
      workspaceQuotaMb: effectiveWorkspaceQuotaMb,
      scratchQuotaMb: effectiveScratchQuotaMb,
      executionTimeoutMs: effectiveTimeoutMs,
      resourceProfile: resourcePlan.profile,
    };
    if (onProgress) {
      onProgress({ type: "limits", limits: report.isolation.limits });
    }
    addLog({
      stage: "VALIDATING_SOURCE",
      message: `Resource plan '${resourcePlan.profile}' allocated (${resourcePlan.limits.cpus} vCPU, ${resourcePlan.limits.memoryMb}MB RAM, pids=${resourcePlan.limits.pidsLimit}, tmpfs=${resourcePlan.limits.tmpfsMb}MB, scratch=/var/cache/hh-job).`,
    });

    if (prepared.provider === "docker_container") {
      if (typeof provider.syncWorkspacePermissions === "function") {
        try {
          await provider.syncWorkspacePermissions(sandboxDir);
        } catch (permErr) {
          status = "FAILED";
          errorCode = "SECURITY_BLOCKED";
          failureReason = redactSecretValues(`Workspace permission verification failed: ${permErr.message}`, secretList);
          addLog({ stage: "CLONING_SOURCE", level: "error", message: failureReason });
          return finalizeReport(status, failureReason);
        }
      }
      try {
        const enableGpuPassthrough = Boolean(repoIntel.projectProfile?.requiresGPU && isGpuVerifiedWorker);
        dockerSession = await startContainerSession({
          image: sandboxEnv.__DOCKER_CONFIG__.image,
          workspaceDir: sandboxDir,
          scratchTmpDir: sandboxEnv.__DOCKER_CONFIG__.scratchTmpDir,
          envFilePath,
          jobId,
          cpus: sandboxEnv.__DOCKER_CONFIG__.cpus,
          memoryMb: sandboxEnv.__DOCKER_CONFIG__.memoryMb,
          pidsLimit: sandboxEnv.__DOCKER_CONFIG__.pidsLimit,
          tmpfsMb: sandboxEnv.__DOCKER_CONFIG__.tmpfsMb,
          poolType: effectiveWorkerPool,
          enableGpu: enableGpuPassthrough,
          gpuDevices: enableGpuPassthrough ? String(process.env.WORKER_GPU_DEVICES || "all") : "",
          _spawn: _dockerSpawn,
          _execFile: _dockerExecFile,
        });
        sandboxEnv.__DOCKER_CONFIG__.containerName = dockerSession.containerName;
        report.isolation = {
          ...(report.isolation || {}),
          containerName: dockerSession.containerName,
          containerId: dockerSession.containerId || "",
          networkMode: "none",
        };
        addLog({
          stage: "PREPARING",
          message: `Started isolated --network=none per-job container (${dockerSession.containerName}).`,
        });
      } catch (initErr) {
        status = "FAILED";
        errorCode = "SANDBOX_INITIALIZATION_FAILED";
        failureReason = redactSecretValues(initErr.message || "SANDBOX_INITIALIZATION_FAILED", secretList);
        limitations.push(failureReason);
        addLog({ stage: "PREPARING", level: "error", message: failureReason });
        return finalizeReport(status, failureReason);
      }
    }

    updateStage("DETECTING_RUNTIME", 36);
    const adapter = await detectAdapter(sandboxDir);

    if (!adapter) {
      status = "UNSUPPORTED";
      errorCode = "UNSUPPORTED_STACK";
      const langs = Array.isArray(repoIntel.languages)
        ? repoIntel.languages.join(", ")
        : Object.keys(repoIntel.languages || {}).join(", ");
      const manifests = Array.isArray(repoIntel.manifests) ? repoIntel.manifests.join(", ") : "";
      failureReason = `Unsupported executable stack at workspace root: repository inspected statically (${langs || "no code languages"}${manifests ? `; manifests: ${manifests}` : ""}), but no supported execution entrypoint/manifest was detected.`;
      addLog({ stage: "DETECTING_RUNTIME", level: "warn", message: failureReason });
      limitations.push("Executable runtime not matched for automated launch; static code intelligence preserved.");
      report.runtimeResult.status = "unsupported";
      report.runtimeResult.healthCheckStatus = "skipped";
      return finalizeReport(status, failureReason);
    }

    const runtimeMeta = await inspectRuntimeMetadata(sandboxDir, adapter).catch(() => ({}));
    report.detectedRuntime.language = adapter.language;
    report.detectedRuntime.framework = runtimeMeta.framework || adapter.framework;
    report.detectedRuntime.runtimeAdapter = adapter.name;
    report.detectedRuntime.packageManager = (repoIntel.packageManagers || [])[0] || "";
    report.detectedRuntime.runtimeVersion = runtimeMeta.runtimeVersion || "";
    report.detectedRuntime.buildSystem = runtimeMeta.buildSystem || "";
    addLog({
      stage: "DETECTING_RUNTIME",
      message: `Detected runtime ecosystem: ${adapter.name} (${adapter.language} / ${report.detectedRuntime.framework}${report.detectedRuntime.buildSystem ? `, build: ${report.detectedRuntime.buildSystem}` : ""}${report.detectedRuntime.runtimeVersion ? `, ${report.detectedRuntime.runtimeVersion}` : ""})`,
    });
    emitEvent("WORKER_SELECTED", {
      stage: "DETECTING_RUNTIME",
      selectedPool: report.routingDecision?.selectedPool || effectiveWorkerPool,
      runtime: report.detectedRuntime.language,
      framework: report.detectedRuntime.framework,
    });

    // ----------------------------------------------------
    // STAGE 3: INSTALLING DEPENDENCIES
    // ----------------------------------------------------
    if (timedOut) return finalizeReport("TIMED_OUT", failureReason);
    if (isAborted()) return finalizeReport("CANCELLED", "Job cancelled before dependency installation.");
    updateStage("INSTALLING_DEPENDENCIES", 48);
    emitEvent("DEPENDENCIES_INSTALLING", {
      stage: "INSTALLING_DEPENDENCIES",
      runtime: report.detectedRuntime.language,
      framework: report.detectedRuntime.framework,
    });
    const adapterOpts = {
      onLog: addLog,
      jobId,
      sandboxEnv,
      workerPool: effectiveWorkerPool,
      timeoutMs: effectiveTimeoutMs,
      _spawn: _dockerSpawn,
      _execFile: _dockerExecFile,
    };
    let installRes = await adapter.install(sandboxDir, adapterOpts);
    // Optional opt-in isolated registry install retry ONLY when --network=none blocked dependency fetch
    // and operator explicitly enabled EXECUTION_ALLOW_INSTALL_NETWORK=true.
    // Always routes through an ephemeral Docker `--internal` network + SSRF-filtered CONNECT proxy sidecar.
    if (
      prepared.provider === "docker_container" &&
      process.env.EXECUTION_ALLOW_INSTALL_NETWORK === "true" &&
      installRes?.exitCode !== 0 &&
      !diskQuotaExceeded &&
      !timedOut &&
      !isAborted() &&
      (
        Boolean(installRes?.retryEligibleOfflineFailure) ||
        /network|--network=none|ENETUNREACH|EAI_AGAIN|ENOTFOUND|EHOSTUNREACH|ECONNREFUSED|getaddrinfo|request to https?:\/\/.* failed|FetchError|ERR_PNPM_FETCH|Can't make a request in offline mode|Temporary failure|Could not transfer|Unknown host|No plugin found for prefix|Could not resolve/i.test(
          `${installRes.environmentLimitation || ""} ${installRes.output || ""} ${(installRes.errors || []).join(" ")}`
        )
      )
    ) {
      const hasRequirementsTxt =
        adapter.name === "PythonAdapter" &&
        (await fs.access(path.join(sandboxDir, "requirements.txt")).then(() => true).catch(() => false));
      let hasDeclarativePyproject = false;
      if (adapter.name === "PythonAdapter" && !hasRequirementsTxt) {
        const hasSetupPy = await fs.access(path.join(sandboxDir, "setup.py")).then(() => true).catch(() => false);
        const pyprojRaw = !hasSetupPy
          ? await readRequirementFileText(path.join(sandboxDir, "pyproject.toml"))
          : "";
        if (pyprojRaw) {
          hasDeclarativePyproject = extractDeclarativePyprojectDeps(pyprojRaw).ok;
        }
      }
      const isNodeSingleAdapter =
        adapter.name === "NodeJsViteAdapter" ||
        adapter.name === "NextJsAdapter" ||
        adapter.name === "FrontendSpaAdapter" ||
        adapter.name === "NodeJsExpressAdapter";
      let nodeManager = "npm";
      if (isNodeSingleAdapter) {
        nodeManager = (await detectNodePackageManager(sandboxDir)).manager;
      }
      const allowPnpmYarn = process.env.EXECUTION_ALLOW_PNPM_YARN_NETWORK === "true";
      const allowJavaHostFetch =
        adapter.name === "JavaAdapter" &&
        process.env.EXECUTION_ALLOW_JAVA_MAVEN_INSTALL === "true" &&
        (await fs.access(path.join(sandboxDir, "pom.xml")).then(() => true).catch(() => false));
      const isUniversalNativeAdapter =
        adapter.name === "GoAdapter" ||
        adapter.name === "RustAdapter" ||
        adapter.name === "RubyAdapter" ||
        adapter.name === "PhpAdapter";
      const isProxySupportedAdapter =
        (isNodeSingleAdapter && (nodeManager === "npm" || allowPnpmYarn)) ||
        adapter.name === "MultiServiceAdapter" ||
        (adapter.name === "PythonAdapter" && (hasRequirementsTxt || hasDeclarativePyproject) && process.env.ALLOW_SETUP_PY_INSTALL !== "true") ||
        isUniversalNativeAdapter;

      if (allowJavaHostFetch) {
        const javaNetEnv = {
          ...sandboxEnv,
          __DOCKER_CONFIG__: {
            ...sandboxEnv.__DOCKER_CONFIG__,
            installNetwork: true,
          },
        };
        installRes = await adapter.install(sandboxDir, { ...adapterOpts, sandboxEnv: javaNetEnv });
      } else if (!isProxySupportedAdapter) {
        const reasonDetail = isNodeSingleAdapter && nodeManager !== "npm" ? `${adapter.name}/${nodeManager}` : adapter.name;
        const unsupportedProxyMsg = `SSRF-filtered install proxy currently supports npm and Python requirements.txt (--only-binary=:all:) only; failing closed for '${reasonDetail}'. Vendor dependencies offline or configure offline cache.`;
        installRes = {
          ...installRes,
          exitCode: 1,
          environmentLimitation: unsupportedProxyMsg,
          errors: [unsupportedProxyMsg],
        };
      } else {
        addLog({
          stage: "INSTALLING_DEPENDENCIES",
          message: "Retrying dependency install inside ephemeral --internal container routed through SSRF-filtered registry proxy before returning to --network=none runtime.",
        });
        try {
          activeInstallProxy = await startInstallProxySession({
            jobId,
            image: sandboxEnv.__DOCKER_CONFIG__.image,
            shouldAbort: () => timedOut || diskQuotaExceeded || isAborted(),
            _execFile: _dockerExecFile,
          });
          const installEnv = {
            ...sandboxEnv,
            __DOCKER_CONFIG__: {
              ...sandboxEnv.__DOCKER_CONFIG__,
              containerName: "",
              installNetwork: true,
              internalNetwork: activeInstallProxy.networkName,
              proxyUrl: activeInstallProxy.proxyUrl,
            },
          };
          installRes = await adapter.install(sandboxDir, { ...adapterOpts, sandboxEnv: installEnv });
        } catch (proxyErr) {
          const proxyFailMsg = redactSecretValues(
            proxyErr?.message || "SSRF-filtered install proxy unavailable; failing closed.",
            secretList
          );
          installRes = {
            exitCode: 1,
            durationMs: installRes?.durationMs || 0,
            packageManager: installRes?.packageManager || adapter.name,
            output: "",
            environmentLimitation: proxyFailMsg,
            errors: [proxyFailMsg],
          };
        } finally {
          await stopInstallProxy();
        }
      }
    }
    report.installResult = {
      status: installRes.environmentLimitation
        ? "environment_limitation"
        : installRes.exitCode === 0
        ? "passed"
        : "failed",
      command: installRes.installCommand || (installRes.packageManager ? `${installRes.packageManager} install` : ""),
      packageManager: installRes.packageManager || report.detectedRuntime.packageManager || "",
      detectedManifest: installRes.detectedManifest || "",
      cacheHit: Boolean(installRes.cacheHit),
      failureClassification:
        installRes.failureClassification ||
        classifyInstallFailure({
          exitCode: installRes.exitCode,
          output: [installRes.output, ...(Array.isArray(installRes.errors) ? installRes.errors : [])].filter(Boolean).join("\n"),
          environmentLimitation: installRes.environmentLimitation || "",
        }),
      durationMs: installRes.durationMs || 0,
      exitCode: installRes.exitCode,
      outputSummary: redactSecretValues(String(installRes.output || "").slice(0, 600), secretList),
      environmentLimitation: redactSecretValues(installRes.environmentLimitation || "", secretList),
      ...(Array.isArray(installRes.services) ? { services: installRes.services } : {}),
      errors: Array.isArray(installRes.errors) ? installRes.errors.map((e) => redactSecretValues(String(e), secretList)) : [],
    };
    if (installRes.packageManager) {
      report.detectedRuntime.packageManager = installRes.packageManager;
    }

    if (diskQuotaExceeded || !(await enforceDiskQuota())) return finalizeReport("FAILED", failureReason);
    if (timedOut) return finalizeReport("TIMED_OUT", failureReason);
    if (isAborted()) return finalizeReport("CANCELLED", "Job cancelled during dependency installation.");

    if (installRes.exitCode !== 0) {
      status = installRes.environmentLimitation ? "UNSUPPORTED" : "FAILED";
      if (!installRes.environmentLimitation) {
        errorCode = errorCode || (report.installResult.failureClassification === "resource_limit_exceeded" ? "RESOURCE_LIMIT_EXCEEDED" : "INSTALLATION_FAILED");
      }
      failureReason = redactSecretValues(
        installRes.environmentLimitation ||
          (report.installResult.errors && report.installResult.errors[0]) ||
          "Dependency installation exited with non-zero status.",
        secretList
      );
      addLog({ stage: "INSTALLING_DEPENDENCIES", level: installRes.environmentLimitation ? "warn" : "error", message: failureReason });
      limitations.push(failureReason);
      if (installRes.environmentLimitation) {
        report.buildResult.status = "skipped";
        report.testResult.status = "skipped";
        report.runtimeResult.status = "unsupported";
        report.runtimeResult.healthCheckStatus = "skipped";
        return finalizeReport("UNSUPPORTED", failureReason);
      }
      report.buildResult = {
        status: "skipped_install_failed",
        command: "",
        durationMs: 0,
        exitCode: null,
        outputSummary: "Build skipped because dependency installation failed.",
        errors: report.installResult.errors.slice(0, 5),
        warnings: [],
      };
      report.testResult.status = "skipped";
      report.runtimeResult.status = "skipped";
      report.runtimeResult.healthCheckStatus = "skipped";
      return finalizeReport("FAILED", failureReason);
    }

    // ----------------------------------------------------
    // STAGE 4: BUILDING PROJECT
    // ----------------------------------------------------
    if (timedOut) return finalizeReport("TIMED_OUT", failureReason);
    if (isAborted()) return finalizeReport("CANCELLED", "Job cancelled before build.");
    updateStage("BUILDING", 62);
    emitEvent("BUILDING", {
      stage: "BUILDING",
      runtime: report.detectedRuntime.language,
      framework: report.detectedRuntime.framework,
    });
    const buildRes = await adapter.build(sandboxDir, adapterOpts);
    report.buildResult = {
      ...buildRes,
      outputSummary: redactSecretValues(String(buildRes.outputSummary || ""), secretList),
      errors: Array.isArray(buildRes.errors) ? buildRes.errors.map((e) => redactSecretValues(String(e), secretList)) : [],
    };

    if (diskQuotaExceeded || !(await enforceDiskQuota())) return finalizeReport("FAILED", failureReason);
    if (timedOut) return finalizeReport("TIMED_OUT", failureReason);
    if (isAborted()) return finalizeReport("CANCELLED", "Job cancelled during build.");

    if (buildRes.status === "failed") {
      status = "PARTIAL_SUCCESS";
      errorCode = errorCode || "BUILD_FAILED";
      failureReason = "Project compilation/build command failed.";
      addLog({ stage: "BUILDING", level: "error", message: `Build failed: ${report.buildResult.outputSummary}` });
    }

    // ----------------------------------------------------
    // STAGE 5: RUNNING TEAM AUTOMATED TESTS
    // ----------------------------------------------------
    if (timedOut) return finalizeReport("TIMED_OUT", failureReason);
    if (isAborted()) return finalizeReport("CANCELLED", "Job cancelled before tests.");
    updateStage("RUNNING_TESTS", 74);
    emitEvent("TESTING", {
      stage: "RUNNING_TESTS",
      runtime: report.detectedRuntime.language,
      framework: report.detectedRuntime.framework,
    });
    const testRes = await adapter.test(sandboxDir, adapterOpts);
    report.testResult = testRes;
    if (testRes.framework && testRes.framework !== "none") {
      report.detectedRuntime.testFramework = testRes.framework;
    }

    if (diskQuotaExceeded || !(await enforceDiskQuota())) return finalizeReport("FAILED", failureReason);
    if (timedOut) return finalizeReport("TIMED_OUT", failureReason);
    if (isAborted()) return finalizeReport("CANCELLED", "Job cancelled during tests.");

    if (testRes.status === "failed") {
      if (status === "COMPLETED") status = "PARTIAL_SUCCESS";
      errorCode = errorCode || "TESTS_FAILED";
      addLog({ stage: "RUNNING_TESTS", level: "warn", message: `Test failures detected: ${testRes.failedTests} failed.` });
    } else if (testRes.status === "no_tests_found") {
      addLog({ stage: "RUNNING_TESTS", message: "No team-authored test suite discovered in repository." });
    } else if (testRes.status === "passed") {
      addLog({ stage: "RUNNING_TESTS", message: `All ${testRes.totalTests} team tests passed cleanly!` });
    }

    // ----------------------------------------------------
    // STAGE 6: STARTING APPLICATION, HEALTH & API PROBES
    // ----------------------------------------------------
    if (timedOut) return finalizeReport("TIMED_OUT", failureReason);
    if (isAborted()) return finalizeReport("CANCELLED", "Job cancelled before application startup.");
    updateStage("STARTING_APPLICATION", 84);
    emitEvent("STARTING", {
      stage: "STARTING_APPLICATION",
      runtime: report.detectedRuntime.language,
      framework: report.detectedRuntime.framework,
    });
    const port = await getAvailablePort(4200);
    allocatedPort = port;
    report.runtimeResult.port = port;

    const requestedPreviewMs = Math.min(300000, Math.max(0, Number(keepPreviewAliveMs) || 0));
    const runtimeTimeoutMs =
      requestedPreviewMs > 0
        ? Math.max(effectiveTimeoutMs, requestedPreviewMs + 90000)
        : effectiveTimeoutMs;
    const runtimeStartOpts = {
      ...adapterOpts,
      timeoutMs: runtimeTimeoutMs,
      shouldAbort: () => timedOut || diskQuotaExceeded || isAborted(),
    };

    if (buildRes.status === "failed" && adapter.name !== "StaticHtmlAdapter") {
      report.runtimeResult.status = "skipped_build_failed";
      report.runtimeResult.healthCheckStatus = "skipped";
      limitations.push("Runtime startup skipped because build stage failed.");
      addLog({ stage: "STARTING_APPLICATION", level: "warn", message: "Skipping server startup because build failed." });
    } else {
      try {
        appHandle = await adapter.start(sandboxDir, port, runtimeStartOpts);
        if (diskQuotaExceeded || !(await enforceDiskQuota())) return finalizeReport("FAILED", failureReason);
        if (appHandle && !appHandle.noMainHandle) {
          let runtimePort = appHandle.port || port;
          report.runtimeResult.port = runtimePort;
          if (appHandle.backendPort) {
            report.runtimeResult.backendPort = appHandle.backendPort;
          }
          report.runtimeResult.reachabilityUrl = appHandle.reachabilityUrl;
          report.detectedRuntime.entryPoint = appHandle.entryPoint;

          const appExitState = { exited: false, exitCode: null, stderrTail: "" };
          if (appHandle.childProcess && typeof appHandle.childProcess.on === "function") {
            if (appHandle.childProcess.stderr && typeof appHandle.childProcess.stderr.on === "function") {
              appHandle.childProcess.stderr.on("data", (chunk) => {
                const text = redactSecretValues(chunk.toString(), secretList);
                appExitState.stderrTail = (appExitState.stderrTail + text).slice(-1200);
              });
            }
            appHandle.childProcess.on("close", (code) => {
              appExitState.exited = true;
              appExitState.exitCode = code ?? 1;
            });
          }

          const activeContainerName = appHandle.containerName || dockerSession?.containerName || "";
          const isContainerIsolated = Boolean(appHandle.networkIsolatedInContainer || prepared.provider === "docker_container");
          const probeOpts = activeContainerName ? { containerName: activeContainerName, _execFile: _dockerExecFile } : null;

          addLog({
            stage: "STARTING_APPLICATION",
            message: probeOpts
              ? `Probing HTTP health inside isolated container ${activeContainerName} on 127.0.0.1:${runtimePort}...`
              : `Probing HTTP health on http://127.0.0.1:${runtimePort}...`,
          });
          const health = await probeHealth(runtimePort, 12000, ["/health", "/api/health", "/"], probeOpts, {
            excludePorts: appHandle.backendPort && appHandle.backendPort !== runtimePort ? [appHandle.backendPort] : [],
            shouldAbort: (failedOnce) => timedOut || diskQuotaExceeded || isAborted() || (failedOnce && appExitState.exited),
          });
          emitEvent("HEALTH_CHECKING", {
            stage: "STARTING_APPLICATION",
            runtime: report.detectedRuntime.language,
            framework: report.detectedRuntime.framework,
            detail: health.healthy ? `healthy:${runtimePort}` : (health.error || "failed"),
          });
          if (health.actualPort && health.actualPort !== runtimePort) {
            runtimePort = health.actualPort;
            appHandle.port = runtimePort;
            appHandle.reachabilityUrl = `http://127.0.0.1:${runtimePort}`;
            report.runtimeResult.port = runtimePort;
            report.runtimeResult.reachabilityUrl = appHandle.reachabilityUrl;
            addLog({ stage: "STARTING_APPLICATION", message: `Detected application listening on port ${runtimePort}.` });
          }
          if (diskQuotaExceeded || !(await enforceDiskQuota())) return finalizeReport("FAILED", failureReason);
          if (timedOut) return finalizeReport("TIMED_OUT", failureReason);
          if (isAborted()) return finalizeReport("CANCELLED", "Job cancelled while verifying application health.");
          const multiSvcUnhealthy = Array.isArray(appHandle.serviceHealth)
            ? appHandle.serviceHealth.filter((s) => !s.healthy)
            : [];
          if (multiSvcUnhealthy.length > 0) {
            report.runtimeResult.serviceHealth = appHandle.serviceHealth;
            const badList = multiSvcUnhealthy.map((s) => `${s.name}(${s.error || s.statusCode || "down"})`).join(", ");
            limitations.push(`Multi-service partial health: unhealthy service(s) — ${badList}`);
          }

          if (health.healthy && multiSvcUnhealthy.length === 0) {
            report.runtimeResult.status = "healthy";
            report.runtimeResult.healthCheckStatus = "passed";
            report.runtimeResult.startupDurationMs = health.durationMs;
            if (health.sandboxNote) {
              limitations.push(health.sandboxNote);
              addLog({ stage: "STARTING_APPLICATION", message: health.sandboxNote });
            } else {
              addLog({
                stage: "STARTING_APPLICATION",
                message: `HTTP health check passed in ${(health.durationMs / 1000).toFixed(1)}s (HTTP ${health.statusCode} on ${health.checkedPath}).`,
              });
            }

            // Non-destructive endpoint probes + labeled smoke tests (include discovered literal GET paths)
            const discoveredPaths = new Set(["/health", "/api/health", "/api", "/"]);
            for (const f of repoIntel.selectedFiles || []) {
              const matches = String(f.content || "").matchAll(/\.(?:get)\(\s*["'](\/[a-zA-Z0-9/_-]{1,50})["']/g);
              for (const m of matches) {
                if (!m[1].includes(":") && !/delete|logout|admin|reset|seed/i.test(m[1])) {
                  discoveredPaths.add(m[1]);
                }
              }
            }
            const apiProbePort = appHandle.backendPort || runtimePort;
            const apiProbes = await probeApiEndpoints(apiProbePort, Array.from(discoveredPaths).slice(0, 8), probeOpts);
            report.runtimeResult.apiProbes = apiProbes;
            report.smokeTestResult = await runSafeSmokeTests({ port: runtimePort, healthCheck: health, endpointProbes: apiProbes });

            // ----------------------------------------------------
            // STAGE 7: CAPTURING EVIDENCE (SCREENSHOT)
            // ----------------------------------------------------
            updateStage("CAPTURING_EVIDENCE", 92);
            if (isContainerIsolated) {
              const isoScreenshotMsg =
                "Headless browser screenshot skipped: application executes inside strict --network=none container without host port forwarding; HTTP health and API probes ran inside the container namespace.";
              limitations.push(isoScreenshotMsg);
              addLog({ stage: "CAPTURING_EVIDENCE", message: isoScreenshotMsg });
            } else {
              const browserRes = await captureBrowserEvidence(appHandle.reachabilityUrl, {
                onLog: addLog,
                timeoutMs: 10000,
              });
              if (Array.isArray(browserRes.consoleErrors) && browserRes.consoleErrors.length > 0) {
                report.runtimeResult.consoleErrors = browserRes.consoleErrors.slice(0, 20);
              }

              if (browserRes.success && browserRes.screenshotBase64) {
                report.evidence.screenshots.push({
                  id: `snap_${Date.now()}`,
                  name: "Application UI Preview",
                  url: appHandle.reachabilityUrl,
                  dataBase64: browserRes.screenshotBase64,
                  caption: `Captured on port ${port} at ${new Date().toISOString()}`,
                  capturedAt: new Date(),
                });
              }
              if (browserRes.limitations && browserRes.limitations.length > 0) {
                limitations.push(...browserRes.limitations);
              }
            }
          } else if (health.healthy && multiSvcUnhealthy.length > 0) {
            report.runtimeResult.status = "degraded";
            report.runtimeResult.healthCheckStatus = "partial";
            report.runtimeResult.startupDurationMs = health.durationMs;
            if (status === "COMPLETED") status = "PARTIAL_SUCCESS";
            errorCode = errorCode || "MULTI_SERVICE_STARTUP_FAILURE";
            if (!failureReason) {
              failureReason = `Multi-service startup partially failed: unhealthy service(s) (${multiSvcUnhealthy.map((s) => s.name).join(", ")}).`;
            }
            addLog({ stage: "STARTING_APPLICATION", level: "warn", message: "Primary service healthy, but one or more dependent services failed health checks." });
          } else {
            report.runtimeResult.status = health.sandboxBlocked ? "sandbox_restricted" : "failed";
            report.runtimeResult.healthCheckStatus = health.sandboxBlocked ? "unverified_sandbox" : "failed";
            if (appExitState.exited) {
              report.runtimeResult.exitCode = appExitState.exitCode;
              const cleanStderr = appExitState.stderrTail.trim();
              const exitMsg = `Application process exited prematurely (code ${appExitState.exitCode})${cleanStderr ? `: ${cleanStderr.slice(0, 400)}` : ""}`;
              report.runtimeResult.errors.push(exitMsg);
              if (!failureReason) failureReason = exitMsg;
              addLog({ stage: "STARTING_APPLICATION", level: "warn", message: exitMsg });
              limitations.push(exitMsg);
            } else {
              report.runtimeResult.errors.push(health.error);
              if (!failureReason && health.error) failureReason = health.error;
              addLog({ stage: "STARTING_APPLICATION", level: "warn", message: health.error });
              limitations.push(health.error);
            }
            if (status === "COMPLETED") status = "PARTIAL_SUCCESS";
            errorCode = errorCode || (multiSvcUnhealthy.length > 0 ? "MULTI_SERVICE_STARTUP_FAILURE" : "RUNTIME_UNHEALTHY");
          }
        } else {
          report.runtimeResult.status = "not_applicable";
          report.runtimeResult.healthCheckStatus = "skipped";
          addLog({ stage: "STARTING_APPLICATION", message: "Application does not expose an HTTP web server. Startup skipped." });
        }
      } catch (startErr) {
        if (diskQuotaExceeded) return finalizeReport("FAILED", failureReason);
        if (timedOut) return finalizeReport("TIMED_OUT", failureReason);
        if (isAborted()) return finalizeReport("CANCELLED", "Job cancelled during application startup.");
        const cleanStartErr = redactSecretValues(startErr.message || "Startup error", secretList);
        report.runtimeResult.status = "failed";
        report.runtimeResult.healthCheckStatus = "failed";
        report.runtimeResult.errors.push(cleanStartErr);
        if (status === "COMPLETED") status = "PARTIAL_SUCCESS";
        errorCode = errorCode || "STARTUP_FAILED";
        addLog({ stage: "STARTING_APPLICATION", level: "warn", message: `Application startup failed: ${cleanStartErr}` });
        limitations.push(`Startup failed: ${cleanStartErr}`);
      }
    }

    if (diskQuotaExceeded || !(await enforceDiskQuota())) return finalizeReport("FAILED", failureReason);
    if (timedOut) return finalizeReport("TIMED_OUT", failureReason);
    if (isAborted()) return finalizeReport("CANCELLED", "Job cancelled before completion.");

    if (
      requestedPreviewMs > 0 &&
      report.runtimeResult.status === "healthy" &&
      appHandle &&
      !appHandle.noMainHandle &&
      appHandle.port
    ) {
      const lease = await registerPreviewSession({
        jobId,
        port: appHandle.port,
        backendPort: appHandle.backendPort || null,
        containerName: appHandle.containerName || dockerSession?.containerName || "",
        provider: prepared.provider,
        ttlMs: requestedPreviewMs,
        resourceLimits: {
          memoryMb: sandboxEnv.__DOCKER_CONFIG__?.memoryMb || resourcePlan?.limits?.memoryMb || prepared.limits?.memoryMb || 1024,
          tmpfsMb: sandboxEnv.__DOCKER_CONFIG__?.tmpfsMb || resourcePlan?.limits?.tmpfsMb || prepared.limits?.tmpfsMb || 256,
          cpus: sandboxEnv.__DOCKER_CONFIG__?.cpus || resourcePlan?.limits?.cpus || prepared.limits?.cpus || "1.0",
          workspaceQuotaMb: effectiveWorkspaceQuotaMb,
          profile: resourcePlan?.profile || "small_web",
        },
        _spawn: _dockerSpawn,
        cleanup: cleanupAllResources,
      });
      if (lease && lease.active) {
        previewLeaseRegistered = true;
        report.runtimeResult.previewAvailable = true;
        report.runtimeResult.previewExpiresAt = lease.expiresAt;
        if (lease.previewRouting) {
          report.runtimeResult.previewRouting = lease.previewRouting;
        }
        emitEvent("PREVIEW_READY", {
          stage: "CAPTURING_EVIDENCE",
          runtime: report.detectedRuntime.language,
          framework: report.detectedRuntime.framework,
        });
        addLog({
          stage: "CAPTURING_EVIDENCE",
          message: `Live interactive preview lease active until ${lease.expiresAt} (isolated on 127.0.0.1:${appHandle.port}).`,
        });
      } else if (lease && lease.reason) {
        limitations.push(lease.reason);
        addLog({
          stage: "CAPTURING_EVIDENCE",
          level: "warn",
          message: lease.reason,
        });
      }
    }

    updateStage("CAPTURING_EVIDENCE", 98);
    return finalizeReport(status, failureReason);
  } catch (uncaught) {
    if (diskQuotaExceeded) {
      return finalizeReport("FAILED", failureReason);
    }
    if (timedOut) {
      return finalizeReport("TIMED_OUT", failureReason);
    }
    if (isAborted()) {
      return finalizeReport("CANCELLED", "Job cancelled while executing.");
    }
    status = "FAILED";
    failureReason = redactSecretValues(`Execution worker error: ${uncaught.message}`, secretList);
    addLog({ stage: "GENERAL", level: "error", message: failureReason });
    return finalizeReport(status, failureReason);
  } finally {
    if (deadlineTimer) clearTimeout(deadlineTimer);
    if (diskQuotaTimer) clearInterval(diskQuotaTimer);
    if (previewLeaseRegistered && !timedOut && !diskQuotaExceeded && !isAborted() && report.status !== "FAILED") {
      // Container & workspace cleanup transferred to previewSessionManager TTL/stop/shutdown lifecycle
    } else {
      await stopPreviewSession(jobId).catch(() => {});
      await cleanupAllResources();
    }
  }

  async function cleanupAllResources() {
    if (cleanupDone) return;
    cleanupDone = true;
    emitEvent("CLEANING_UP", { stage: "GENERAL" });
    // Graceful teardown of running student processes (including multi-service child handles)
    if (appHandle) {
      try {
        if (Array.isArray(appHandle.allHandles)) {
          for (const h of appHandle.allHandles) {
            if (h.childProcess && typeof h.childProcess.kill === "function") h.childProcess.kill();
            if (h.pid) killProcessTree(h.pid);
          }
        } else {
          if (appHandle.childProcess && typeof appHandle.childProcess.kill === "function") {
            appHandle.childProcess.kill();
          }
          if (appHandle.pid) {
            killProcessTree(appHandle.pid);
          }
        }
      } catch (e) {}
    }
    if (activeInstallProxy) {
      const px = activeInstallProxy;
      activeInstallProxy = null;
      await px.stop().catch(() => {});
    }
    await cancelJobProcessesAsync(jobId, _dockerExecFile);
    await stopContainerSession({ containerName: dockerSession?.containerName, jobId, _execFile: _dockerExecFile });

    // Give child processes sufficient grace window for killProcessTree SIGKILL fallback when running host process
    if (appHandle && appHandle.pid && !dockerSession) {
      await new Promise((r) => setTimeout(r, 1600));
    }

    // Clean up all allocated ports and entire per-job root (repo + sandboxHome + sandboxTmp + ephemeral envFile)
    const portsToRelease = new Set();
    if (allocatedPort) portsToRelease.add(allocatedPort);
    if (Array.isArray(appHandle?.allocatedPorts)) {
      for (const p of appHandle.allocatedPorts) {
        if (p) portsToRelease.add(p);
      }
    }
    if (Array.isArray(appHandle?.allHandles)) {
      for (const h of appHandle.allHandles) {
        if (h?.port) portsToRelease.add(h.port);
      }
    }
    for (const p of portsToRelease) releasePort(p);
    const cleanupWarnings = [];
    const cleanupRes = await provider.teardownJob({
      jobRoot,
      envFilePath,
      sandboxDir,
      scratchTmpDir: sandboxTmp,
      _execFile: _dockerExecFile,
      onWarning: (msg) => {
        const cleanMsg = redactSecretValues(String(msg || ""), secretList);
        cleanupWarnings.push(cleanMsg);
        addLog({ stage: "GENERAL", level: "warn", message: cleanMsg });
      },
    });
    if (cleanupRes && Array.isArray(cleanupRes.errors) && cleanupRes.errors.length > 0) {
      const mergedWarnings = Array.from(
        new Set([...cleanupWarnings, ...cleanupRes.errors.map((e) => redactSecretValues(String(e || ""), secretList))])
      ).filter(Boolean);
      report.cleanupWarnings = mergedWarnings;
      if (report.evidence && Array.isArray(report.evidence.limitations)) {
        for (const w of mergedWarnings) {
          if (!report.evidence.limitations.includes(w)) {
            report.evidence.limitations.push(w);
          }
        }
      }
    }
  }

  function finalizeReport(finalStatus, reason) {
    const durationMs = Date.now() - startTime;
    const enforcedStatus = diskQuotaExceeded ? "FAILED" : finalStatus;
    report.status = enforcedStatus;
    report.errorCode = diskQuotaExceeded
      ? "DISK_QUOTA_EXCEEDED"
      : errorCode || (enforcedStatus === "TIMED_OUT" ? "EXECUTION_TIMEOUT" : "");
    report.failureReason = diskQuotaExceeded ? (failureReason || reason) : reason;
    report.durationMs = durationMs;
    report.evidence.limitations = Array.from(new Set(limitations));
    report.evidence.integrity.verifiedAt = new Date();
    if (enforcedStatus !== "COMPLETED") {
      report.structuredError = buildStructuredError({
        errorCode: report.errorCode || (enforcedStatus === "CANCELLED" ? "JOB_CANCELLED" : ""),
        status: enforcedStatus,
        stage: logs[logs.length - 1]?.stage || "GENERAL",
        message: report.failureReason || report.buildResult?.outputSummary || report.installResult?.outputSummary || "",
        logs,
        internalContext: {
          workerId: effectiveWorkerId,
          workerPool: effectiveWorkerPool,
          sandboxProvider: report.isolation?.provider || "",
          sandboxImage: sandboxEnv?.__DOCKER_CONFIG__?.image || "",
        },
      });
    } else {
      report.structuredError = null;
    }
    emitEvent(enforcedStatus === "COMPLETED" || enforcedStatus === "PARTIAL_SUCCESS" ? "COMPLETED" : "FAILED", {
      stage: enforcedStatus,
      errorCode: report.errorCode || "",
    });
    updateStage(enforcedStatus, 100);
    return report;
  }
}

module.exports = {
  executeSandboxJob,
};
