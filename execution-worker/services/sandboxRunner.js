// =============================================
//   HackHub AI Execution Worker — Sandbox Runner
// =============================================
const fs = require("fs").promises;
const path = require("path");
const os = require("os");
const crypto = require("crypto");
const { acquireSource } = require("./sourceAcquisition");
const { inspectRepositoryWorkspace } = require("./repoIntelligence");
const { detectAdapter } = require("../adapters");
const { getAvailablePort } = require("./portManager");
const { probeHealth, probeApiEndpoints, runSafeSmokeTests } = require("./healthChecker");
const { captureBrowserEvidence } = require("./browserVerifier");
const { killProcessTree, cancelJobProcesses } = require("../security/processManager");
const { redactSecretValues } = require("../security/envSanitizer");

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
  } = jobData;

  const startTime = Date.now();
  const logs = [];
  const limitations = [];
  const secretList = ephemeralAuthToken ? [ephemeralAuthToken] : [];

  const addLog = (entry) => {
    const logItem = {
      timestamp: new Date(),
      stage: entry.stage || "GENERAL",
      level: entry.level || "info",
      message: redactSecretValues(entry.message || "", secretList),
    };
    logs.push(logItem);
    if (onProgress) {
      onProgress({ type: "log", log: logItem });
    }
  };

  const updateStage = (stage, percent) => {
    if (onProgress) {
      onProgress({ type: "stage", stage, percent });
    }
  };

  const tempBase = path.join(os.tmpdir(), "hackhub-sandboxes");
  await fs.mkdir(tempBase, { recursive: true });
  const safeId = String(jobId || "job").replace(/[^a-zA-Z0-9_-]/g, "");
  const jobRoot = path.join(tempBase, `job_${safeId}_${Date.now()}`);
  const sandboxDir = path.join(jobRoot, "repo");
  const sandboxHome = path.join(jobRoot, "home");
  const sandboxTmp = path.join(jobRoot, "tmp");
  await Promise.all([
    fs.mkdir(sandboxDir, { recursive: true }),
    fs.mkdir(sandboxHome, { recursive: true }),
    fs.mkdir(sandboxTmp, { recursive: true }),
  ]);

  const sandboxEnv = {
    __SANDBOX_HOME__: sandboxHome,
    __SANDBOX_TMP__: sandboxTmp,
  };

  let appHandle = null;
  let status = "COMPLETED";
  let failureReason = "";

  const report = {
    jobId,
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
      runtimeVersion: process.version,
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
      apiProbes: [],
      exitCode: null,
      errors: [],
    },
    repoIntelligence: null,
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
    // STAGE 1: PREPARING & CLONING SOURCE (PINNED COMMIT)
    // ----------------------------------------------------
    updateStage("PREPARING", 8);
    addLog({ stage: "PREPARING", message: "Initializing isolated disposable sandbox workspace..." });

    updateStage("CLONING_SOURCE", 16);
    const acq = await acquireSource(
      { sourceType, sourceUrl, branch, targetCommitSha, ephemeralAuthToken, files, targetDir: sandboxDir },
      { onLog: addLog, jobId, sandboxEnv }
    );

    if (!acq.success) {
      status = "FAILED";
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
    addLog({ stage: "VALIDATING_SOURCE", message: "Scanning repository structure, manifests, components, and security hygiene..." });

    const repoIntel = await inspectRepositoryWorkspace(sandboxDir);
    report.repoIntelligence = repoIntel;
    if (repoIntel.committedSecretFiles && repoIntel.committedSecretFiles.length > 0) {
      limitations.push(`Committed secret file(s) detected and skipped: ${repoIntel.committedSecretFiles.join(", ")}`);
    }

    updateStage("DETECTING_RUNTIME", 36);
    const adapter = await detectAdapter(sandboxDir);

    if (!adapter) {
      status = "UNSUPPORTED";
      failureReason = "Unsupported executable stack at workspace root: repository inspected statically, but no supported execution entrypoint/manifest was detected.";
      addLog({ stage: "DETECTING_RUNTIME", level: "warn", message: failureReason });
      limitations.push("Executable runtime not matched for automated launch; static code intelligence preserved.");
      return finalizeReport(status, failureReason);
    }

    report.detectedRuntime.language = adapter.language;
    report.detectedRuntime.framework = adapter.framework;
    report.detectedRuntime.runtimeAdapter = adapter.name;
    report.detectedRuntime.packageManager = (repoIntel.packageManagers || [])[0] || "";
    addLog({
      stage: "DETECTING_RUNTIME",
      message: `Detected runtime ecosystem: ${adapter.name} (${adapter.language} / ${adapter.framework})`,
    });

    // ----------------------------------------------------
    // STAGE 3: INSTALLING DEPENDENCIES
    // ----------------------------------------------------
    updateStage("INSTALLING_DEPENDENCIES", 48);
    const installRes = await adapter.install(sandboxDir, { onLog: addLog, jobId, sandboxEnv });
    report.installResult = {
      status: installRes.environmentLimitation
        ? "environment_limitation"
        : installRes.exitCode === 0
        ? "passed"
        : "failed",
      command: installRes.packageManager ? `${installRes.packageManager} install` : "",
      packageManager: installRes.packageManager || report.detectedRuntime.packageManager || "",
      durationMs: installRes.durationMs || 0,
      exitCode: installRes.exitCode,
      outputSummary: String(installRes.output || "").slice(0, 600),
      environmentLimitation: installRes.environmentLimitation || "",
      errors: Array.isArray(installRes.errors) ? installRes.errors : [],
    };
    if (installRes.packageManager) {
      report.detectedRuntime.packageManager = installRes.packageManager;
    }

    if (installRes.exitCode !== 0) {
      status = "PARTIAL_SUCCESS";
      failureReason = installRes.environmentLimitation || "Dependency installation exited with non-zero status.";
      addLog({ stage: "INSTALLING_DEPENDENCIES", level: "warn", message: failureReason });
      limitations.push(installRes.environmentLimitation || "Some dependencies could not be installed in the sandbox environment.");
    }

    // ----------------------------------------------------
    // STAGE 4: BUILDING PROJECT
    // ----------------------------------------------------
    updateStage("BUILDING", 62);
    const buildRes = await adapter.build(sandboxDir, { onLog: addLog, jobId, sandboxEnv });
    report.buildResult = buildRes;

    if (buildRes.status === "failed") {
      status = "PARTIAL_SUCCESS";
      failureReason = "Project compilation/build command failed.";
      addLog({ stage: "BUILDING", level: "error", message: `Build failed: ${buildRes.outputSummary}` });
    }

    // ----------------------------------------------------
    // STAGE 5: RUNNING TEAM AUTOMATED TESTS
    // ----------------------------------------------------
    updateStage("RUNNING_TESTS", 74);
    const testRes = await adapter.test(sandboxDir, { onLog: addLog, jobId, sandboxEnv });
    report.testResult = testRes;
    if (testRes.framework && testRes.framework !== "none") {
      report.detectedRuntime.testFramework = testRes.framework;
    }

    if (testRes.status === "failed") {
      if (status === "COMPLETED") status = "PARTIAL_SUCCESS";
      addLog({ stage: "RUNNING_TESTS", level: "warn", message: `Test failures detected: ${testRes.failedTests} failed.` });
    } else if (testRes.status === "no_tests_found") {
      addLog({ stage: "RUNNING_TESTS", message: "No team-authored test suite discovered in repository." });
    } else if (testRes.status === "passed") {
      addLog({ stage: "RUNNING_TESTS", message: `All ${testRes.totalTests} team tests passed cleanly!` });
    }

    // ----------------------------------------------------
    // STAGE 6: STARTING APPLICATION, HEALTH & API PROBES
    // ----------------------------------------------------
    updateStage("STARTING_APPLICATION", 84);
    const port = await getAvailablePort(4200);
    report.runtimeResult.port = port;

    if (buildRes.status === "failed" && adapter.name !== "StaticHtmlAdapter") {
      report.runtimeResult.status = "skipped_build_failed";
      report.runtimeResult.healthCheckStatus = "skipped";
      limitations.push("Runtime startup skipped because build stage failed.");
      addLog({ stage: "STARTING_APPLICATION", level: "warn", message: "Skipping server startup because build failed." });
    } else {
      try {
        appHandle = await adapter.start(sandboxDir, port, { onLog: addLog, jobId, sandboxEnv });
        if (appHandle) {
          report.runtimeResult.reachabilityUrl = appHandle.reachabilityUrl;
          report.detectedRuntime.entryPoint = appHandle.entryPoint;

          addLog({ stage: "STARTING_APPLICATION", message: `Probing HTTP health on http://127.0.0.1:${port}...` });
          const health = await probeHealth(port, 12000, ["/health", "/api/health", "/"]);

          if (health.healthy) {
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

            // Non-destructive endpoint probes + labeled smoke tests
            const apiProbes = await probeApiEndpoints(port, ["/health", "/api/health", "/api", "/"]);
            report.runtimeResult.apiProbes = apiProbes;
            report.smokeTestResult = await runSafeSmokeTests({ port, healthCheck: health, endpointProbes: apiProbes });

            // ----------------------------------------------------
            // STAGE 7: CAPTURING EVIDENCE (SCREENSHOT)
            // ----------------------------------------------------
            updateStage("CAPTURING_EVIDENCE", 92);
            const browserRes = await captureBrowserEvidence(appHandle.reachabilityUrl, {
              onLog: addLog,
              timeoutMs: 10000,
            });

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
          } else {
            report.runtimeResult.status = health.sandboxBlocked ? "sandbox_restricted" : "failed";
            report.runtimeResult.healthCheckStatus = health.sandboxBlocked ? "unverified_sandbox" : "failed";
            report.runtimeResult.errors.push(health.error);
            if (status === "COMPLETED") status = "PARTIAL_SUCCESS";
            addLog({ stage: "STARTING_APPLICATION", level: "warn", message: health.error });
            limitations.push(health.error);
          }
        } else {
          report.runtimeResult.status = "not_applicable";
          report.runtimeResult.healthCheckStatus = "skipped";
          addLog({ stage: "STARTING_APPLICATION", message: "Application does not expose an HTTP web server. Startup skipped." });
        }
      } catch (startErr) {
        report.runtimeResult.status = "failed";
        report.runtimeResult.healthCheckStatus = "failed";
        report.runtimeResult.errors.push(startErr.message);
        if (status === "COMPLETED") status = "PARTIAL_SUCCESS";
        addLog({ stage: "STARTING_APPLICATION", level: "warn", message: `Application startup failed: ${startErr.message}` });
        limitations.push(`Startup failed: ${startErr.message}`);
      }
    }

    updateStage("CAPTURING_EVIDENCE", 98);
    return finalizeReport(status, failureReason);
  } catch (uncaught) {
    status = "FAILED";
    failureReason = redactSecretValues(`Execution worker error: ${uncaught.message}`, secretList);
    addLog({ stage: "GENERAL", level: "error", message: failureReason });
    return finalizeReport(status, failureReason);
  } finally {
    // Graceful teardown of running student processes (including multi-service child handles)
    if (appHandle) {
      addLog({ stage: "CLEANUP", message: "Terminating student application process tree..." });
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
    cancelJobProcesses(jobId);

    // Clean up entire per-job root (repo + sandboxHome + sandboxTmp)
    try {
      await fs.rm(jobRoot, { recursive: true, force: true });
    } catch (e) {}
  }

  function finalizeReport(finalStatus, reason) {
    const durationMs = Date.now() - startTime;
    report.status = finalStatus;
    report.failureReason = reason;
    report.durationMs = durationMs;
    report.evidence.limitations = Array.from(new Set(limitations));
    report.evidence.integrity.verifiedAt = new Date();
    updateStage(finalStatus, 100);
    return report;
  }
}

module.exports = {
  executeSandboxJob,
};
