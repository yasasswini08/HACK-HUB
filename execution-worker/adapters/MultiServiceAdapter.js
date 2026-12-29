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
const { runNodeInstall } = require("./nodePackageHelper");
const { resolveWorkspaceSubdirs } = require("../security/packageManifestValidator");
const {
  inspectServiceDependencies,
  startEphemeralRedisIfAvailable,
  startBackgroundWorkerProcess,
} = require("../services/serviceOrchestrator");

const BACKEND_ADAPTER_NAMES = new Set([
  "NodeJsExpressAdapter",
  "PythonAdapter",
  "JavaAdapter",
  "GoAdapter",
  "RustAdapter",
  "RubyAdapter",
  "PhpAdapter",
]);
const FRONTEND_ADAPTER_NAMES = new Set(["NextJsAdapter", "NodeJsViteAdapter", "FrontendSpaAdapter", "StaticHtmlAdapter"]);
const IGNORED_SUBDIR_NAMES = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  "out",
  ".next",
  ".venv",
  ".venv_sandbox",
  "venv",
  "src",
  "public",
  "assets",
  "static",
  "styles",
  "components",
  "pages",
  "utils",
  "lib",
  "helpers",
  "config",
  "configs",
  "models",
  "controllers",
  "routes",
  "middleware",
  "services",
  "scripts",
  "tests",
  "test",
  "__tests__",
  "docs",
  "coverage",
]);

class MultiServiceAdapter extends BaseAdapter {
  constructor(singleAdapters = []) {
    super("MultiServiceAdapter", "Multi-Service", "Full-Stack Monorepo");
    this.singleAdapters = singleAdapters;
    this.services = [];
    this.hasRootWorkspaces = false;
    this.workspaceSubdirs = new Set();
  }

  _getSingleAdapters() {
    if (Array.isArray(this.singleAdapters) && this.singleAdapters.length > 0) {
      return this.singleAdapters;
    }
    const NextJsAdapter = require("./NextJsAdapter");
    const NodeJsViteAdapter = require("./NodeJsViteAdapter");
    const FrontendSpaAdapter = require("./FrontendSpaAdapter");
    const NodeJsExpressAdapter = require("./NodeJsExpressAdapter");
    const PythonAdapter = require("./PythonAdapter");
    const JavaAdapter = require("./JavaAdapter");
    const GoAdapter = require("./GoAdapter");
    const RustAdapter = require("./RustAdapter");
    const RubyAdapter = require("./RubyAdapter");
    const PhpAdapter = require("./PhpAdapter");
    const StaticHtmlAdapter = require("./StaticHtmlAdapter");
    this.singleAdapters = [
      new NextJsAdapter(),
      new NodeJsViteAdapter(),
      new FrontendSpaAdapter(),
      new NodeJsExpressAdapter(),
      new PythonAdapter(),
      new JavaAdapter(),
      new GoAdapter(),
      new RustAdapter(),
      new RubyAdapter(),
      new PhpAdapter(),
      new StaticHtmlAdapter(),
    ];
    return this.singleAdapters;
  }

  async _matchDir(dirPath) {
    for (const adapter of this._getSingleAdapters()) {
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

      // Only trigger if root doesn't already declare a single cohesive framework/app manifest
      let rootPkg = null;
      const rootHasPkgJson = entries.some((e) => e.isFile() && e.name === "package.json");
      if (rootHasPkgJson) {
        rootPkg = await fs.readFile(path.join(projectDir, "package.json"), "utf-8").then((s) => JSON.parse(s)).catch(() => null);
      }
      const rootDeps = rootPkg ? { ...(rootPkg.dependencies || {}), ...(rootPkg.devDependencies || {}) } : {};
      const rootBuildScript = String(rootPkg?.scripts?.build || "");
      const hasFrameworkDep = Boolean(
        rootDeps.next ||
        rootDeps.vite ||
        rootDeps["@angular/core"] ||
        rootDeps["@angular/cli"] ||
        rootDeps["react-scripts"] ||
        rootDeps["@vue/cli-service"] ||
        rootDeps.express ||
        rootDeps.koa ||
        rootDeps.fastify ||
        rootDeps["@nestjs/core"] ||
        rootDeps["@hapi/hapi"] ||
        rootDeps.restify ||
        rootDeps.nuxt ||
        rootDeps.astro ||
        rootDeps["@remix-run/node"] ||
        /\b(?:next|vite|ng|react-scripts|vue-cli-service|nuxt|astro|remix)\s+build\b/.test(rootBuildScript)
      );
      const hasRootServerOrStaticFile = entries.some(
        (e) =>
          e.isFile() &&
          (e.name === "requirements.txt" ||
            e.name === "pyproject.toml" ||
            e.name === "main.py" ||
            e.name === "app.py" ||
            e.name === "pom.xml" ||
            e.name === "build.gradle" ||
            e.name === "build.gradle.kts" ||
            e.name === "go.mod" ||
            e.name === "go.work" ||
            e.name === "Cargo.toml" ||
            e.name === "Gemfile" ||
            e.name === "composer.json" ||
            e.name === "index.html" ||
            e.name === "server.js" ||
            e.name === "app.js" ||
            e.name === "index.js")
      );
      const rootHasPkg = hasRootServerOrStaticFile || hasFrameworkDep;
      const backendNames = new Set(["backend", "server", "api"]);
      const frontendNames = new Set(["frontend", "client", "web", "ui"]);

      this.hasRootWorkspaces = Boolean(rootPkg && rootPkg.workspaces);
      this.workspaceSubdirs = new Set();
      const wsRealDirs = this.hasRootWorkspaces
        ? (await resolveWorkspaceSubdirs(projectDir, rootPkg.workspaces)).filter(Boolean)
        : [];
      for (const d of wsRealDirs) this.workspaceSubdirs.add(d);

      const candidateDirs = [];
      const seenDirs = new Set();
      const pushCandidate = async (role, name, dirPath) => {
        const canonical = await fs.realpath(dirPath).catch(() => path.resolve(dirPath));
        if (seenDirs.has(canonical)) return;
        seenDirs.add(canonical);
        candidateDirs.push({ role, name, dir: canonical });
      };

      for (const e of entries) {
        if (!e.isDirectory() || e.isSymbolicLink()) continue;
        const lower = e.name.toLowerCase();
        if (backendNames.has(lower)) {
          await pushCandidate("backend", e.name, path.join(projectDir, e.name));
        } else if (frontendNames.has(lower)) {
          await pushCandidate("frontend", e.name, path.join(projectDir, e.name));
        } else if ((lower === "apps" || lower === "services" || lower === "packages") && (!rootHasPkg || this.hasRootWorkspaces)) {
          const nested = await fs.readdir(path.join(projectDir, e.name), { withFileTypes: true }).catch(() => []);
          for (const ne of nested) {
            if (!ne.isDirectory() || ne.isSymbolicLink()) continue;
            const nLower = ne.name.toLowerCase();
            if (backendNames.has(nLower) || frontendNames.has(nLower)) {
              await pushCandidate(
                backendNames.has(nLower) ? "backend" : "frontend",
                `${e.name}/${ne.name}`,
                path.join(projectDir, e.name, ne.name)
              );
            }
          }
        }
      }

      // Inspect declared workspace subdirs or non-standard child directories (e.g. client-app/ + api-server/)
      if (this.hasRootWorkspaces) {
        for (const wsDir of wsRealDirs) {
          const canonWs = await fs.realpath(wsDir).catch(() => path.resolve(wsDir));
          if (!seenDirs.has(canonWs)) {
            const matched = await this._matchDir(canonWs);
            if (matched) {
              const role = FRONTEND_ADAPTER_NAMES.has(matched.name) ? "frontend" : "backend";
              await pushCandidate(role, path.relative(projectDir, canonWs).replace(/\\/g, "/"), canonWs);
            }
          }
        }
      }

      const hasExplicitNamedBackend = candidateDirs.some((c) => c.role === "backend");
      if (candidateDirs.length < 2 && (!rootHasPkg || hasExplicitNamedBackend || this.hasRootWorkspaces)) {
        for (const e of entries) {
          if (!e.isDirectory() || e.isSymbolicLink()) continue;
          const lower = e.name.toLowerCase();
          const full = path.join(projectDir, e.name);
          const canonFull = await fs.realpath(full).catch(() => path.resolve(full));
          if (IGNORED_SUBDIR_NAMES.has(lower) || seenDirs.has(canonFull)) continue;
          const matched = await this._matchDir(canonFull);
          if (!matched) continue;
          const role = BACKEND_ADAPTER_NAMES.has(matched.name)
            ? "backend"
            : FRONTEND_ADAPTER_NAMES.has(matched.name)
              ? "frontend"
              : "";
          if (role) await pushCandidate(role, e.name, canonFull);
        }
      }

      if (candidateDirs.length === 0) return false;
      const hasBackend = candidateDirs.some((c) => c.role === "backend");
      if (rootHasPkg && !hasBackend && !this.hasRootWorkspaces) return false;
      // Avoid splitting a single subdirectory without explicit monorepo naming unless multiple services exist
      const hasNamedMonorepoDir = candidateDirs.some((c) => backendNames.has(c.name.toLowerCase()) || frontendNames.has(c.name.toLowerCase()));
      if (candidateDirs.length === 1 && !hasNamedMonorepoDir && !this.hasRootWorkspaces) return false;

      // Order backend before frontend cleanly
      const orderedCandidates = [
        ...candidateDirs.filter((c) => c.role === "backend"),
        ...candidateDirs.filter((c) => c.role === "frontend"),
      ];

      const discovered = [];
      for (const cand of orderedCandidates) {
        const AdapterClassOrInst = await this._matchDir(cand.dir);
        if (AdapterClassOrInst) {
          const role = BACKEND_ADAPTER_NAMES.has(AdapterClassOrInst.name)
            ? "backend"
            : FRONTEND_ADAPTER_NAMES.has(AdapterClassOrInst.name)
              ? "frontend"
              : cand.role;
          discovered.push({
            role,
            name: cand.name,
            dir: cand.dir,
            adapter: AdapterClassOrInst,
          });
        }
      }

      if (discovered.length === 0) return false;
      this.services = [
        ...discovered.filter((s) => s.role === "backend"),
        ...discovered.filter((s) => s.role !== "backend"),
      ];
      this.framework = this.services.map((s) => `${s.name}:${s.adapter.framework}`).join(" + ");
      return true;
    } catch (_) {
      return false;
    }
  }

  async install(projectDir, options = {}) {
    const start = Date.now();
    const errors = [];
    const outputs = [];
    const serviceResults = [];
    let finalExit = 0;
    let detectedPm = "";
    let failureClassification = "";
    let fatalErrorCode = "";
    let fatalResourcePlan = null;
    const envLimitationNotes = [];
    let retryEligibleOfflineFailure = false;

    let rootWorkspaceCovered = new Set();
    if (this.hasRootWorkspaces && this.workspaceSubdirs.size > 0) {
      if (options.onLog) {
        options.onLog({ level: "info", stage: "INSTALLING_DEPENDENCIES", message: "[workspace-root] Installing hoisted workspace dependencies..." });
      }
      const wsRes = await runNodeInstall(projectDir, options);
      if (wsRes.packageManager) detectedPm = wsRes.packageManager;
      if (wsRes.output) outputs.push(`[workspace-root] ${wsRes.output}`);
      if (wsRes.environmentLimitation) envLimitationNotes.push(`[workspace-root] ${String(wsRes.environmentLimitation)}`);
      if (wsRes.retryEligibleOfflineFailure) retryEligibleOfflineFailure = true;
      if (wsRes.exitCode !== 0) {
        finalExit = wsRes.exitCode;
        if (wsRes.failureClassification === "resource_limit_exceeded" || (!failureClassification && wsRes.failureClassification)) {
          failureClassification = wsRes.failureClassification;
        }
        errors.push(...(wsRes.errors || []).map((e) => `[workspace-root] ${e}`));
        if (wsRes.failureClassification === "resource_limit_exceeded" || wsRes.errorCode === "RESOURCE_LIMIT_EXCEEDED") {
          failureClassification = "resource_limit_exceeded";
          fatalErrorCode = "RESOURCE_LIMIT_EXCEEDED";
          if (wsRes.resourcePlan) fatalResourcePlan = wsRes.resourcePlan;
          return {
            exitCode: finalExit,
            durationMs: Date.now() - start,
            packageManager: detectedPm,
            output: outputs.join("\n"),
            errors,
            services: serviceResults,
            failureClassification: "resource_limit_exceeded",
            errorCode: fatalErrorCode,
            ...(fatalResourcePlan ? { resourcePlan: fatalResourcePlan } : {}),
            ...(envLimitationNotes.length > 0 ? { environmentLimitation: envLimitationNotes.join(" | ") } : {}),
          };
        }
      } else {
        for (const wsReal of this.workspaceSubdirs) {
          rootWorkspaceCovered.add(wsReal);
        }
      }
    }

    for (const svc of this.services) {
      const svcReal = await fs.realpath(svc.dir).catch(() => path.resolve(svc.dir));
      const isNodeService = ["NextJsAdapter", "NodeJsViteAdapter", "FrontendSpaAdapter", "NodeJsExpressAdapter"].includes(svc.adapter.name);
      const hasOwnLockfile = await fs
        .access(path.join(svc.dir, "package-lock.json"))
        .then(() => true)
        .catch(async () =>
          fs.access(path.join(svc.dir, "pnpm-lock.yaml")).then(() => true).catch(async () =>
            fs.access(path.join(svc.dir, "yarn.lock")).then(() => true).catch(() => false)
          )
        );
      if (isNodeService && rootWorkspaceCovered.has(svcReal) && !hasOwnLockfile) {
        outputs.push(`[${svc.name}] Dependencies installed via root npm workspaces.`);
        serviceResults.push({ name: svc.name, role: svc.role, exitCode: 0, status: "passed", packageManager: detectedPm || "npm" });
        continue;
      }

      if (options.onLog) {
        options.onLog({ level: "info", stage: "INSTALLING_DEPENDENCIES", message: `[${svc.name}] Installing dependencies...` });
      }
      const res = await svc.adapter.install(svc.dir, options);
      if (!detectedPm && res.packageManager) detectedPm = res.packageManager;
      if (res.output) outputs.push(`[${svc.name}] ${res.output}`);
      if (res.environmentLimitation) {
        envLimitationNotes.push(`[${svc.name}] ${String(res.environmentLimitation)}`);
      }
      if (res.retryEligibleOfflineFailure) {
        retryEligibleOfflineFailure = true;
      }
      serviceResults.push({
        name: svc.name,
        role: svc.role,
        exitCode: res.exitCode,
        status: res.environmentLimitation ? "environment_limitation" : res.exitCode === 0 ? "passed" : "failed",
        packageManager: res.packageManager || "",
      });
      if (res.exitCode !== 0) {
        finalExit = res.exitCode;
        if (res.failureClassification === "resource_limit_exceeded" || (!failureClassification && res.failureClassification)) {
          failureClassification = res.failureClassification;
        }
        errors.push(...(res.errors || []).map((e) => `[${svc.name}] ${e}`));
        if (res.failureClassification === "resource_limit_exceeded" || res.errorCode === "RESOURCE_LIMIT_EXCEEDED") {
          failureClassification = "resource_limit_exceeded";
          fatalErrorCode = "RESOURCE_LIMIT_EXCEEDED";
          if (res.resourcePlan) fatalResourcePlan = res.resourcePlan;
          if (options.onLog) {
            options.onLog({
              level: "error",
              stage: "INSTALLING_DEPENDENCIES",
              message: `[${svc.name}] Resource limit exceeded; skipping remaining services.`,
            });
          }
          break;
        }
      }
    }

    return {
      exitCode: finalExit,
      durationMs: Date.now() - start,
      packageManager: detectedPm,
      output: outputs.join("\n"),
      errors,
      services: serviceResults,
      ...(failureClassification ? { failureClassification } : {}),
      ...(fatalErrorCode ? { errorCode: fatalErrorCode } : {}),
      ...(fatalResourcePlan ? { resourcePlan: fatalResourcePlan } : {}),
      ...(retryEligibleOfflineFailure ? { retryEligibleOfflineFailure: true } : {}),
      ...(envLimitationNotes.length > 0 ? { environmentLimitation: envLimitationNotes.join(" | ") } : {}),
    };
  }

  async build(projectDir, options = {}) {
    const start = Date.now();
    const errors = [];
    const warnings = [];
    const summaries = [];
    const serviceResults = [];
    let failed = false;
    let passedAny = false;

    for (const svc of this.services) {
      const res = await svc.adapter.build(svc.dir, options);
      summaries.push(`${svc.name}: ${res.status}`);
      serviceResults.push({
        name: svc.name,
        role: svc.role,
        status: res.status,
        command: res.command || "",
        exitCode: res.exitCode ?? null,
      });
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
      services: serviceResults,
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
    // Dependency order: backing ephemeral services -> backends -> background workers -> frontends
    const ordered = [
      ...this.services.filter((s) => s.role === "backend"),
      ...this.services.filter((s) => s.role !== "backend"),
    ];
    const depGraph = await inspectServiceDependencies(projectDir, this.services).catch(() => ({
      requiresRedis: false,
      backgroundWorkers: [],
      dependencyOrder: ordered.map((s) => `${s.role}:${s.name}`),
    }));

    const startedHandles = [];
    const allocatedPorts = [];
    const claimedPorts = [];
    const serviceHealth = [];
    const serviceUrlsEnv = {};
    let redisUrl = "";
    let backendUrl = "";
    let backendPort = null;
    let mainHandle = null;

    if (depGraph.requiresRedis && !options._spawn && !options._execFile) {
      const redisRes = await startEphemeralRedisIfAvailable(projectDir, options).catch(() => ({ started: false }));
      if (redisRes.started && redisRes.handle) {
        startedHandles.push(redisRes.handle);
        allocatedPorts.push(redisRes.port);
        claimedPorts.push(redisRes.port);
        redisUrl = redisRes.redisUrl;
        serviceUrlsEnv.REDIS_URL = redisUrl;
        serviceHealth.push({ name: "redis", role: "cache", port: redisRes.port, healthy: true, ephemeral: true });
      } else if (redisRes.limitation && options.onLog) {
        options.onLog({ level: "warn", stage: "STARTING_APPLICATION", message: redisRes.limitation });
      }
    }

    for (let i = 0; i < ordered.length; i++) {
      const svc = ordered[i];
      let port = primaryPort;
      if (i > 0) {
        port = await getAvailablePort(primaryPort + 1 + i);
        allocatedPorts.push(port);
      }
      const childSandboxEnv = {
        ...(options.sandboxEnv || {}),
        ...serviceUrlsEnv,
        ...(backendUrl ? { API_URL: backendUrl, VITE_API_URL: backendUrl, NEXT_PUBLIC_API_URL: backendUrl, BACKEND_URL: backendUrl } : {}),
      };

      const handle = await svc.adapter.start(svc.dir, port, { ...options, sandboxEnv: childSandboxEnv });
      if (handle) {
        handle.serviceRole = svc.role;
        handle.serviceName = svc.name;
        startedHandles.push(handle);
        const svcExitState = { exited: false };
        if (handle.childProcess && typeof handle.childProcess.on === "function") {
          handle.childProcess.on("close", () => { svcExitState.exited = true; });
        }
        const containerName = handle.containerName || childSandboxEnv.__DOCKER_CONFIG__?.containerName || "";
        const probeOpts = containerName ? { containerName, _execFile: options._execFile || childSandboxEnv.__DOCKER_CONFIG__?._execFile } : null;
        const health = await probeHealth(port, 6000, ["/health", "/api/health", "/"], probeOpts, {
          excludePorts: claimedPorts,
          shouldAbort: (failedOnce) => Boolean((options.shouldAbort && options.shouldAbort()) || (failedOnce && svcExitState.exited)),
        });
        const resolvedPort = health.actualPort || port;
        if (resolvedPort !== port) {
          port = resolvedPort;
          handle.port = resolvedPort;
          handle.reachabilityUrl = `http://127.0.0.1:${resolvedPort}`;
        }
        claimedPorts.push(port);
        serviceHealth.push({ name: svc.name, role: svc.role, port, ...health });
        if (options.onLog) {
          options.onLog({
            level: health.healthy ? "info" : "warn",
            stage: "STARTING_APPLICATION",
            message: `[${svc.name}] Health check on port ${port}: ${health.healthy ? "healthy" : health.error || "failed"}`,
          });
        }
        if (svc.role === "backend") {
          const svcEnvKey = `SERVICE_${String(svc.name || "backend").toUpperCase().replace(/[^A-Z0-9]+/g, "_")}_URL`;
          serviceUrlsEnv[svcEnvKey] = handle.reachabilityUrl;
          if (!backendUrl) {
            backendUrl = handle.reachabilityUrl;
            backendPort = port;
          } else {
            // Retain primary backendUrl while still passing secondary service URLs to sibling services
            serviceUrlsEnv.SECONDARY_BACKEND_URL = handle.reachabilityUrl;
          }
        }
        if (!mainHandle) mainHandle = handle;
      }
    }

    // Launch safe declared background workers cleanly inside the isolated container if present
    if (Array.isArray(depGraph.backgroundWorkers) && depGraph.backgroundWorkers.length > 0 && !options._spawn && !options._execFile) {
      for (const workerSpec of depGraph.backgroundWorkers.slice(0, 2)) {
        const wHandle = startBackgroundWorkerProcess(
          workerSpec,
          { ...(options.sandboxEnv || {}), ...serviceUrlsEnv, ...(backendUrl ? { API_URL: backendUrl, BACKEND_URL: backendUrl } : {}) },
          options
        );
        startedHandles.push(wHandle);
      }
    }

    if (!mainHandle) {
      return allocatedPorts.length > 0 ? { childProcess: { kill: () => {} }, pid: null, port: primaryPort, allocatedPorts, noMainHandle: true } : null;
    }

    const primaryUiHandle =
      startedHandles.find((h) => h.serviceRole === "frontend" && h.reachabilityUrl) ||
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
      frontendPort: primaryUiHandle.serviceRole === "frontend" ? primaryUiHandle.port : null,
      backendPort: backendPort || null,
      reachabilityUrl: primaryUiHandle.reachabilityUrl,
      apiReachabilityUrl: backendUrl || mainHandle.reachabilityUrl,
      entryPoint: startedHandles.map((h) => h.entryPoint).join(" + "),
      allHandles: startedHandles,
      allocatedPorts,
      containerName: mainHandle.containerName || options.sandboxEnv?.__DOCKER_CONFIG__?.containerName || "",
      networkIsolatedInContainer: startedHandles.some((h) => Boolean(h.networkIsolatedInContainer)),
      serviceHealth,
      dependencyOrder: depGraph.dependencyOrder || [],
      detectedDatabases: depGraph.detectedDatabases || [],
    };
  }

  async _validateManifests(projectDir, options = {}) {
    if (this.services.length === 0) {
      await this.detect(projectDir);
    }
    if (this.services.length === 0) {
      return { valid: false, error: "No supported services detected in multi-service repository." };
    }
    for (const svc of this.services) {
      if (typeof svc.adapter?.validate === "function") {
        const res = await svc.adapter.validate(svc.dir, { ...options, workspaceRoot: projectDir });
        if (!res.valid) {
          return {
            valid: false,
            error: `[${svc.name}] ${(res.errors && res.errors[0]) || "Manifest validation failed"}`,
            malformedManifest: res.malformedManifest,
          };
        }
      }
    }
    return { valid: true };
  }

  async preview(projectDir, appHandle, options = {}) {
    const base = await super.preview(projectDir, appHandle, options);
    return {
      ...base,
      serviceHealth: Array.isArray(appHandle?.serviceHealth) ? appHandle.serviceHealth : [],
    };
  }

  async cleanup(projectDir, options = {}) {
    const baseRes = await super.cleanup(projectDir, options);
    const errors = [...baseRes.errors];
    for (const svc of this.services) {
      if (typeof svc.adapter?.cleanup === "function") {
        const res = await svc.adapter.cleanup(svc.dir, { ...options, appHandle: null });
        if (res && Array.isArray(res.errors)) errors.push(...res.errors);
      }
    }
    return { cleaned: errors.length === 0, errors };
  }
}

module.exports = MultiServiceAdapter;
