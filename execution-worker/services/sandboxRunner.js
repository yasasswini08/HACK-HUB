// =============================================
//   HackHub AI Execution Worker — Sandbox Runner
// =============================================
const fs = require("fs").promises;
const path = require("path");
const os = require("os");
const crypto = require("crypto");
const { acquireSource } = require("./sourceAcquisition");
const { detectAdapter } = require("../adapters");
const { getAvailablePort } = require("./portManager");
const { probeHealth } = require("./healthChecker");
const { captureBrowserEvidence } = require("./browserVerifier");
const { killProcessTree, cancelJobProcesses } = require("../security/processManager");

/**
 * Executes a full code execution job in an isolated disposable sandbox.
 * @param {object} jobData
 * @param {function} onProgress - Callback for stage and log events
 * @returns {Promise<object>} Complete execution report
 */
async function executeSandboxJob(jobData, onProgress = null) {
  const {
    jobId,
    sourceType = "github",
    sourceUrl = "",
    files = [],
    roundNumber = 2,
    teamId = "",
    hackathonId = "",
  } = jobData;

  const startTime = Date.now();
  const logs = [];
  const limitations = [];

  const addLog = (entry) => {
    const logItem = {
      timestamp: new Date(),
      stage: entry.stage || "GENERAL",
      level: entry.level || "info",
      message: entry.message || "",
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
  const sandboxDir = path.join(tempBase, `job_${jobId}_${Date.now()}`);

  let appHandle = null;
  let status = "COMPLETED";
  let failureReason = "";

  const report = {
    jobId,
    sourceRevision: "",
    detectedRuntime: {
      language: "",
      framework: "",
      packageManager: "npm",
      runtimeVersion: process.version,
      buildSystem: "",
      testFramework: "",
      entryPoint: "",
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
    runtimeResult: {
      status: "pending",
      port: null,
      startupDurationMs: 0,
      healthCheckStatus: "pending",
      reachabilityUrl: "",
      exitCode: null,
      errors: [],
    },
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
    // STAGE 1: PREPARING & CLONING SOURCE
    // ----------------------------------------------------
    updateStage("PREPARING", 10);
    addLog({ stage: "PREPARING", message: `Initializing disposable workspace: ${sandboxDir}` });

    updateStage("CLONING_SOURCE", 20);
    const acq = await acquireSource(
      { sourceType, sourceUrl, files, targetDir: sandboxDir },
      { onLog: addLog, jobId }
    );

    if (!acq.success) {
      status = "FAILED";
      failureReason = `Source acquisition failed: ${acq.error}`;
      addLog({ stage: "CLONING_SOURCE", level: "error", message: failureReason });
      return finalizeReport(status, failureReason);
    }

    report.sourceRevision = acq.revision;
    report.evidence.integrity.sourceFingerprint = crypto
      .createHash("sha256")
      .update(acq.revision || `${jobId}-${Date.now()}`)
      .digest("hex");

    // ----------------------------------------------------
    // STAGE 2: VALIDATING SOURCE & DETECTING RUNTIME
    // ----------------------------------------------------
    updateStage("VALIDATING_SOURCE", 30);
    addLog({ stage: "VALIDATING_SOURCE", message: "Validating directory structure and security manifests..." });

    updateStage("DETECTING_RUNTIME", 40);
    const adapter = await detectAdapter(sandboxDir);

    if (!adapter) {
      status = "UNSUPPORTED";
      failureReason = "Unsupported project format: No matching runtime adapter detected (missing package.json, requirements.txt, or index.html).";
      addLog({ stage: "DETECTING_RUNTIME", level: "warn", message: failureReason });
      limitations.push("Project structure is unsupported for automated execution.");
      return finalizeReport(status, failureReason);
    }

    report.detectedRuntime.language = adapter.language;
    report.detectedRuntime.framework = adapter.framework;
    report.detectedRuntime.runtimeAdapter = adapter.name;
    addLog({
      stage: "DETECTING_RUNTIME",
      message: `Detected runtime ecosystem: ${adapter.name} (${adapter.language} / ${adapter.framework})`,
    });

    // ----------------------------------------------------
    // STAGE 3: INSTALLING DEPENDENCIES
    // ----------------------------------------------------
    updateStage("INSTALLING_DEPENDENCIES", 50);
    const installRes = await adapter.install(sandboxDir, { onLog: addLog, jobId });
    if (installRes.exitCode !== 0) {
      status = "PARTIAL_SUCCESS";
      failureReason = "Dependency installation exited with non-zero status.";
      addLog({ stage: "INSTALLING_DEPENDENCIES", level: "warn", message: failureReason });
      limitations.push("Some dependencies could not be resolved from package registries.");
    }

    // ----------------------------------------------------
    // STAGE 4: BUILDING PROJECT
    // ----------------------------------------------------
    updateStage("BUILDING", 65);
    const buildRes = await adapter.build(sandboxDir, { onLog: addLog, jobId });
    report.buildResult = buildRes;

    if (buildRes.status === "failed") {
      status = "PARTIAL_SUCCESS";
      failureReason = "Project compilation/build command failed.";
      addLog({ stage: "BUILDING", level: "error", message: `Build failed: ${buildRes.outputSummary}` });
    }

    // ----------------------------------------------------
    // STAGE 5: RUNNING TESTS
    // ----------------------------------------------------
    updateStage("RUNNING_TESTS", 75);
    const testRes = await adapter.test(sandboxDir, { onLog: addLog, jobId });
    report.testResult = testRes;

    if (testRes.status === "failed") {
      if (status === "COMPLETED") status = "PARTIAL_SUCCESS";
      addLog({ stage: "RUNNING_TESTS", level: "warn", message: `Test failures detected: ${testRes.failedTests} failed.` });
    } else if (testRes.status === "no_tests_found") {
      addLog({ stage: "RUNNING_TESTS", message: "No automated test suite discovered in project repository." });
    } else if (testRes.status === "passed") {
      addLog({ stage: "RUNNING_TESTS", message: `All ${testRes.totalTests} tests passed cleanly!` });
    }

    // ----------------------------------------------------
    // STAGE 6: STARTING APPLICATION & HEALTH PROBE
    // ----------------------------------------------------
    updateStage("STARTING_APPLICATION", 85);
    const port = await getAvailablePort(4200);
    report.runtimeResult.port = port;

    try {
      appHandle = await adapter.start(sandboxDir, port, { onLog: addLog, jobId });
      if (appHandle) {
        report.runtimeResult.reachabilityUrl = appHandle.reachabilityUrl;
        report.detectedRuntime.entryPoint = appHandle.entryPoint;

        addLog({ stage: "STARTING_APPLICATION", message: `Probing HTTP health on http://127.0.0.1:${port}...` });
        const health = await probeHealth(port, 12000);

        if (health.healthy) {
          report.runtimeResult.status = "healthy";
          report.runtimeResult.healthCheckStatus = "passed";
          report.runtimeResult.startupDurationMs = health.durationMs;
          if (health.sandboxNote) {
            limitations.push(health.sandboxNote);
            addLog({ stage: "STARTING_APPLICATION", message: health.sandboxNote });
          } else {
            addLog({ stage: "STARTING_APPLICATION", message: `HTTP health check passed in ${(health.durationMs / 1000).toFixed(1)}s (HTTP ${health.statusCode}).` });
          }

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
          report.runtimeResult.status = "failed";
          report.runtimeResult.healthCheckStatus = "failed";
          report.runtimeResult.errors.push(health.error);
          addLog({ stage: "STARTING_APPLICATION", level: "warn", message: health.error });
          limitations.push("Application did not respond to local HTTP probe within timeout.");
        }
      } else {
        report.runtimeResult.status = "not_applicable";
        report.runtimeResult.healthCheckStatus = "skipped";
        addLog({ stage: "STARTING_APPLICATION", message: "Application does not expose a runnable web server. Startup skipped." });
      }
    } catch (startErr) {
      report.runtimeResult.status = "failed";
      report.runtimeResult.healthCheckStatus = "failed";
      report.runtimeResult.errors.push(startErr.message);
      addLog({ stage: "STARTING_APPLICATION", level: "warn", message: `Application startup failed: ${startErr.message}` });
      limitations.push(`Startup failed: ${startErr.message}`);
    }

    updateStage("CAPTURING_EVIDENCE", 98);
    return finalizeReport(status, failureReason);
  } catch (uncaught) {
    status = "FAILED";
    failureReason = `Execution worker error: ${uncaught.message}`;
    addLog({ stage: "GENERAL", level: "error", message: failureReason });
    return finalizeReport(status, failureReason);
  } finally {
    // Graceful teardown of running student processes
    if (appHandle && appHandle.childProcess) {
      addLog({ stage: "CLEANUP", message: "Terminating student application process tree..." });
      try {
        if (typeof appHandle.childProcess.kill === "function") {
          appHandle.childProcess.kill();
        }
        if (appHandle.pid) {
          killProcessTree(appHandle.pid);
        }
      } catch (e) {}
    }
    cancelJobProcesses(jobId);

    // Clean up temporary workspace directory
    try {
      await fs.rm(sandboxDir, { recursive: true, force: true });
    } catch (e) {}
  }

  function finalizeReport(finalStatus, reason) {
    const durationMs = Date.now() - startTime;
    report.status = finalStatus;
    report.failureReason = reason;
    report.durationMs = durationMs;
    report.evidence.limitations = limitations;
    report.evidence.integrity.verifiedAt = new Date();
    updateStage(finalStatus, 100);
    return report;
  }
}

module.exports = {
  executeSandboxJob,
};
