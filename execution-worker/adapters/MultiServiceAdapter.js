// =============================================
//   HackHub AI Execution Worker — Multi-Service Monorepo Adapter
// =============================================
// Coordinates monorepos containing backend + frontend subdirectories
// (e.g., server/ + client/, backend/ + frontend/, api/ + web/) in dependency order.

const fs = require("fs").promises;
const path = require("path");
const BaseAdapter = require("./BaseAdapter");
const { getAvailablePort } = require("../services/portManager");
const { probeHealth } = require("../services/healthChecker");

class MultiServiceAdapter extends BaseAdapter {
  constructor(singleAdapters = []) {
    super("MultiServiceAdapter", "Multi-Service", "Full-Stack Monorepo");
    this.singleAdapters = singleAdapters;
    this.services = [];
  }

  async _matchDir(dirPath) {
    for (const adapter of this.singleAdapters) {
      try {
        if (await adapter.detect(dirPath)) {
          if (adapter.name === "DockerAdapter") {
            return new adapter.constructor(adapter.innerAdapterResolver);
          }
          return typeof adapter.constructor === "function" ? new adapter.constructor() : adapter;
        }
      } catch (_) {}
    }
    return null;
  }

  async detect(projectDir) {
    try {
      const entries = await fs.readdir(projectDir, { withFileTypes: true });
      const dirNames = new Set(entries.filter((e) => e.isDirectory()).map((e) => e.name.toLowerCase()));

      // Only trigger if root doesn't already declare a single cohesive app manifest
      const rootHasPkg = entries.some((e) => e.isFile() && (e.name === "package.json" || e.name === "requirements.txt" || e.name === "main.py"));
      const backendNames = new Set(["backend", "server", "api"]);
      const frontendNames = new Set(["frontend", "client", "web", "ui"]);

      const candidateDirs = [];
      for (const e of entries) {
        if (!e.isDirectory()) continue;
        const lower = e.name.toLowerCase();
        if (backendNames.has(lower)) {
          candidateDirs.push({ role: "backend", name: e.name, dir: path.join(projectDir, e.name) });
        } else if (frontendNames.has(lower)) {
          candidateDirs.push({ role: "frontend", name: e.name, dir: path.join(projectDir, e.name) });
        } else if ((lower === "apps" || lower === "services" || lower === "packages") && !rootHasPkg) {
          const nested = await fs.readdir(path.join(projectDir, e.name), { withFileTypes: true }).catch(() => []);
          for (const ne of nested) {
            if (!ne.isDirectory()) continue;
            const nLower = ne.name.toLowerCase();
            if (backendNames.has(nLower) || frontendNames.has(nLower)) {
              candidateDirs.push({
                role: backendNames.has(nLower) ? "backend" : "frontend",
                name: `${e.name}/${ne.name}`,
                dir: path.join(projectDir, e.name, ne.name),
              });
            }
          }
        }
      }

      if (candidateDirs.length === 0) return false;
      const hasBackend = candidateDirs.some((c) => c.role === "backend");
      if (rootHasPkg && !hasBackend) return false;

      // Order backend before frontend cleanly
      const orderedCandidates = [
        ...candidateDirs.filter((c) => c.role === "backend"),
        ...candidateDirs.filter((c) => c.role === "frontend"),
      ];

      const discovered = [];
      for (const cand of orderedCandidates) {
        const AdapterClassOrInst = await this._matchDir(cand.dir);
        if (AdapterClassOrInst) {
          discovered.push({
            role: cand.role,
            name: cand.name,
            dir: cand.dir,
            adapter: AdapterClassOrInst,
          });
        }
      }

      if (discovered.length === 0) return false;
      this.services = discovered;
      this.framework = discovered.map((s) => `${s.name}:${s.adapter.framework}`).join(" + ");
      return true;
    } catch (_) {
      return false;
    }
  }

  async install(projectDir, options = {}) {
    const start = Date.now();
    const errors = [];
    const outputs = [];
    let finalExit = 0;
    const envLimitationNotes = [];

    for (const svc of this.services) {
      if (options.onLog) {
        options.onLog({ level: "info", stage: "INSTALLING_DEPENDENCIES", message: `[${svc.name}] Installing dependencies...` });
      }
      const res = await svc.adapter.install(svc.dir, options);
      if (res.output) outputs.push(`[${svc.name}] ${res.output}`);
      if (res.environmentLimitation) {
        envLimitationNotes.push(`[${svc.name}] ${String(res.environmentLimitation)}`);
      }
      if (res.exitCode !== 0) {
        finalExit = res.exitCode;
        errors.push(...(res.errors || []).map((e) => `[${svc.name}] ${e}`));
      }
    }

    return {
      exitCode: finalExit,
      durationMs: Date.now() - start,
      output: outputs.join("\n"),
      errors,
      ...(envLimitationNotes.length > 0 ? { environmentLimitation: envLimitationNotes.join(" | ") } : {}),
    };
  }

  async build(projectDir, options = {}) {
    const start = Date.now();
    const errors = [];
    const warnings = [];
    const summaries = [];
    let failed = false;
    let passedAny = false;

    for (const svc of this.services) {
      const res = await svc.adapter.build(svc.dir, options);
      summaries.push(`${svc.name}: ${res.status}`);
      if (res.status === "failed") failed = true;
      if (res.status === "passed") passedAny = true;
      if (res.errors) errors.push(...res.errors.map((e) => `[${svc.name}] ${e}`));
      if (res.warnings) warnings.push(...res.warnings.map((w) => `[${svc.name}] ${w}`));
    }

    return {
      status: failed ? "failed" : passedAny ? "passed" : "not_applicable",
      command: this.services.map((s) => `${s.name}:build`).join(" && "),
      durationMs: Date.now() - start,
      exitCode: failed ? 1 : 0,
      outputSummary: summaries.join(" | "),
      errors,
      warnings,
    };
  }

  async test(projectDir, options = {}) {
    const start = Date.now();
    let total = 0;
    let passed = 0;
    let failed = 0;
    let skipped = 0;
    const failures = [];
    const frameworks = [];
    let anySuiteRan = false;

    for (const svc of this.services) {
      const res = await svc.adapter.test(svc.dir, options);
      if (res.status !== "no_tests_found" && res.status !== "unsupported") {
        anySuiteRan = true;
        if (res.framework) frameworks.push(`${svc.name}:${res.framework}`);
        total += res.totalTests || 0;
        passed += res.passedTests || 0;
        failed += res.failedTests || 0;
        skipped += res.skippedTests || 0;
        if (Array.isArray(res.failures)) failures.push(...res.failures);
      }
    }

    if (!anySuiteRan) {
      return {
        status: "no_tests_found",
        framework: "none",
        command: "",
        totalTests: 0,
        passedTests: 0,
        failedTests: 0,
        skippedTests: 0,
        durationMs: Date.now() - start,
        exitCode: 0,
        failures: [],
      };
    }

    return {
      status: failed === 0 ? "passed" : "failed",
      framework: frameworks.join(", ") || "multi-service",
      command: "monorepo tests",
      totalTests: total,
      passedTests: passed,
      failedTests: failed,
      skippedTests: skipped,
      durationMs: Date.now() - start,
      exitCode: failed > 0 ? 1 : 0,
      failures,
    };
  }

  async start(projectDir, primaryPort, options = {}) {
    // Dependency order: backend first, then frontend pointing to backend URL
    const ordered = [
      ...this.services.filter((s) => s.role === "backend"),
      ...this.services.filter((s) => s.role !== "backend"),
    ];

    const startedHandles = [];
    const allocatedPorts = [];
    const serviceHealth = [];
    let backendUrl = "";
    let mainHandle = null;

    for (let i = 0; i < ordered.length; i++) {
      const svc = ordered[i];
      let port = primaryPort;
      if (i > 0) {
        port = await getAvailablePort(primaryPort + 1 + i);
        allocatedPorts.push(port);
      }
      const childSandboxEnv = {
        ...(options.sandboxEnv || {}),
        ...(backendUrl ? { API_URL: backendUrl, VITE_API_URL: backendUrl, NEXT_PUBLIC_API_URL: backendUrl } : {}),
      };

      const handle = await svc.adapter.start(svc.dir, port, { ...options, sandboxEnv: childSandboxEnv });
      if (handle) {
        startedHandles.push(handle);
        const svcExitState = { exited: false };
        if (handle.childProcess && typeof handle.childProcess.on === "function") {
          handle.childProcess.on("close", () => { svcExitState.exited = true; });
        }
        const containerName = handle.containerName || childSandboxEnv.__DOCKER_CONFIG__?.containerName || "";
        const probeOpts = containerName ? { containerName, _execFile: options._execFile || childSandboxEnv.__DOCKER_CONFIG__?._execFile } : null;
        const health = await probeHealth(port, 6000, ["/health", "/api/health", "/"], probeOpts, {
          shouldAbort: (failedOnce) => Boolean((options.shouldAbort && options.shouldAbort()) || (failedOnce && svcExitState.exited)),
        });
        serviceHealth.push({ name: svc.name, role: svc.role, port, ...health });
        if (options.onLog) {
          options.onLog({
            level: health.healthy ? "info" : "warn",
            stage: "STARTING_APPLICATION",
            message: `[${svc.name}] Health check on port ${port}: ${health.healthy ? "healthy" : health.error || "failed"}`,
          });
        }
        if (svc.role === "backend") {
          backendUrl = handle.reachabilityUrl;
        }
        if (!mainHandle) mainHandle = handle;
      }
    }

    if (!mainHandle) {
      return allocatedPorts.length > 0 ? { childProcess: { kill: () => {} }, pid: null, port: primaryPort, allocatedPorts, noMainHandle: true } : null;
    }

    const primaryUiHandle =
      startedHandles.find((h) => ordered.some((s) => s.role === "frontend" && s.adapter && h.reachabilityUrl && h.port !== primaryPort)) ||
      mainHandle;

    return {
      childProcess: {
        kill: () => {
          for (const h of startedHandles) {
            try {
              if (h.childProcess && typeof h.childProcess.kill === "function") h.childProcess.kill();
            } catch (_) {}
          }
        },
      },
      pid: mainHandle.pid,
      port: primaryUiHandle.port,
      reachabilityUrl: primaryUiHandle.reachabilityUrl,
      apiReachabilityUrl: backendUrl || mainHandle.reachabilityUrl,
      entryPoint: startedHandles.map((h) => h.entryPoint).join(" + "),
      allHandles: startedHandles,
      allocatedPorts,
      containerName: mainHandle.containerName || options.sandboxEnv?.__DOCKER_CONFIG__?.containerName || "",
      networkIsolatedInContainer: startedHandles.some((h) => Boolean(h.networkIsolatedInContainer)),
      serviceHealth,
    };
  }
}

module.exports = MultiServiceAdapter;
