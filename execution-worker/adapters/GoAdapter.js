// =============================================
//   HackHub AI Execution Worker — Go Adapter
// =============================================
const fs = require("fs").promises;
const path = require("path");
const BaseAdapter = require("./BaseAdapter");
const { runCommand, spawnLongRunning } = require("../security/processManager");
const { validateGoConfigs } = require("../security/packageManifestValidator");
const { classifyInstallFailure } = require("../services/dependencyResolver");

class GoAdapter extends BaseAdapter {
  constructor() {
    super("GoAdapter", "Go", "Go");
    this.binaryRelPath = ".hh_go_bin";
  }

  async _validateManifests(projectDir, options = {}) {
    return await validateGoConfigs(projectDir, options);
  }

  async detect(projectDir) {
    try {
      const files = await fs.readdir(projectDir);
      const hasGoMod = files.includes("go.mod") || files.includes("go.work");
      const hasRootGo = files.some((f) => f.endsWith(".go") && !f.endsWith("_test.go"));
      if (!hasGoMod && !hasRootGo) return false;
      if (files.includes("go.mod")) {
        const modText = await fs.readFile(path.join(projectDir, "go.mod"), "utf-8").catch(() => "");
        if (/github\.com\/gin-gonic\/gin/i.test(modText)) this.framework = "Go/Gin";
        else if (/github\.com\/labstack\/echo/i.test(modText)) this.framework = "Go/Echo";
        else if (/github\.com\/gofiber\/fiber/i.test(modText)) this.framework = "Go/Fiber";
        else this.framework = "Go";
      }
      return true;
    } catch (_) {
      return false;
    }
  }

  _containerProjectDir(projectDir, sandboxEnv = {}) {
    const wsRoot = sandboxEnv?.__DOCKER_CONFIG__?.workspaceDir;
    if (wsRoot) {
      const rel = path.relative(wsRoot, projectDir).replace(/\\/g, "/");
      if (rel && !rel.startsWith("..") && !path.isAbsolute(rel)) {
        return `/workspace/${rel}`;
      }
    }
    return "/workspace";
  }

  _buildGoEnv(projectDir, sandboxEnv = {}) {
    const scratchTmp = sandboxEnv?.__DOCKER_CONFIG__?.scratchTmpDir;
    const inDocker = Boolean(sandboxEnv?.__DOCKER_CONFIG__?.enabled);
    const cDir = this._containerProjectDir(projectDir, sandboxEnv);
    return {
      ...sandboxEnv,
      GO111MODULE: "on",
      CGO_ENABLED: "0",
      GOPATH: inDocker ? "/var/cache/hh-job/gocache/gopath" : path.join(projectDir, ".hh_gopath"),
      GOMODCACHE: inDocker && scratchTmp ? "/var/cache/hh-job/gocache/mod" : path.join(projectDir, ".hh_gomodcache"),
      GOCACHE: inDocker && scratchTmp ? "/var/cache/hh-job/gocache/build" : path.join(projectDir, ".hh_gocache"),
      GOENV: inDocker && scratchTmp ? "/var/cache/hh-job/gocache/env" : path.join(projectDir, ".hh_goenv"),
      GOTMPDIR: inDocker ? `${cDir}/.hh_gotmp` : path.join(projectDir, ".hh_gotmp"),
    };
  }

  async _ensureGoTmpDir(projectDir) {
    const goTmp = path.join(projectDir, ".hh_gotmp");
    await fs.mkdir(goTmp, { recursive: true }).catch(() => {});
    await fs.chmod(goTmp, 0o2770).catch(() => {});
  }

  async _findMainTarget(projectDir) {
    const files = await fs.readdir(projectDir).catch(() => []);
    for (const f of files) {
      if (f.endsWith(".go") && !f.endsWith("_test.go")) {
        const content = await fs.readFile(path.join(projectDir, f), "utf-8").catch(() => "");
        if (/^\s*package\s+main\b/m.test(content) && /\bfunc\s+main\s*\(/.test(content)) {
          return ".";
        }
      }
    }
    const cmdDir = path.join(projectDir, "cmd");
    const cmdSt = await fs.lstat(cmdDir).catch(() => null);
    if (cmdSt && !cmdSt.isSymbolicLink() && cmdSt.isDirectory()) {
      const subdirs = await fs.readdir(cmdDir, { withFileTypes: true }).catch(() => []);
      for (const sd of subdirs) {
        if (!sd.isDirectory() || sd.isSymbolicLink()) continue;
        const inner = await fs.readdir(path.join(cmdDir, sd.name)).catch(() => []);
        if (inner.some((f) => f.endsWith(".go") && !f.endsWith("_test.go"))) {
          return `./cmd/${sd.name}`;
        }
      }
    }
    return ".";
  }

  async install(projectDir, options = {}) {
    const { onLog, jobId, sandboxEnv = {} } = options;
    const check = await validateGoConfigs(projectDir);
    if (!check.valid) {
      return {
        exitCode: 1,
        durationMs: 0,
        packageManager: "go",
        detectedManifest: "go.mod",
        output: "",
        environmentLimitation: check.error,
        failureClassification: "malformed_manifest",
        errors: [check.error],
      };
    }

    const files = await fs.readdir(projectDir).catch(() => []);
    const hasGoMod = files.includes("go.mod");
    const modText = hasGoMod ? await fs.readFile(path.join(projectDir, "go.mod"), "utf-8").catch(() => "") : "";
    const hasExternalReqs = /\brequire\s*(?:\(|[^\s]+\s+v\d)/m.test(modText);
    const hasVendor = files.includes("vendor");
    if (!hasGoMod || !hasExternalReqs || hasVendor) {
      return {
        exitCode: 0,
        durationMs: 0,
        packageManager: "go",
        detectedManifest: hasGoMod ? "go.mod" : "main.go",
        installCommand: "go mod download (skipped: zero external deps)",
        output: hasVendor ? "Using vendored Go dependencies." : "Zero external Go module dependencies required.",
        failureClassification: "ok",
        errors: [],
      };
    }

    const goEnv = this._buildGoEnv(projectDir, sandboxEnv);
    const probe = await runCommand("go", ["version"], {
      cwd: projectDir,
      timeoutMs: 8000,
      env: goEnv,
      _spawn: options._spawn,
      _execFile: options._execFile,
    });
    if (probe.exitCode !== 0) {
      const msg = "Go toolchain ('go') is not installed in this sandbox container image.";
      return {
        exitCode: 1,
        durationMs: probe.durationMs || 0,
        packageManager: "go",
        detectedManifest: "go.mod",
        output: "",
        environmentLimitation: msg,
        failureClassification: "tool_missing",
        errors: [msg],
      };
    }

    if (onLog) onLog({ level: "info", stage: "INSTALLING_DEPENDENCIES", message: "Running: go mod download" });
    const res = await runCommand("go", ["mod", "download"], {
      cwd: projectDir,
      timeoutMs: 120000,
      jobId,
      onLog,
      stage: "INSTALLING_DEPENDENCIES",
      env: goEnv,
      _spawn: options._spawn,
      _execFile: options._execFile,
    });

    const combined = `${res.stderr || ""}\n${res.stdout || ""}`;
    const isOfflineErr =
      res.exitCode !== 0 &&
      Boolean(sandboxEnv?.__DOCKER_CONFIG__?.enabled && !sandboxEnv?.__DOCKER_CONFIG__?.installNetwork) &&
      /dial tcp|lookup |Temporary failure|no such host|connect: network is unreachable|i\/o timeout/i.test(combined);

    return {
      exitCode: res.exitCode,
      durationMs: res.durationMs,
      packageManager: "go",
      detectedManifest: "go.mod",
      installCommand: "go mod download",
      output: combined.trim(),
      retryEligibleOfflineFailure: isOfflineErr,
      failureClassification: classifyInstallFailure({
        exitCode: res.exitCode,
        output: combined,
        environmentLimitation: isOfflineErr ? "Go module download blocked under --network=none." : "",
      }),
      ...(isOfflineErr
        ? {
            environmentLimitation:
              "Go module download blocked under strict --network=none sandbox isolation. Enable EXECUTION_ALLOW_INSTALL_NETWORK=true or vendor modules.",
          }
        : {}),
      errors: res.exitCode !== 0 ? [res.stderr || res.stdout || "go mod download failed"] : [],
    };
  }

  async build(projectDir, options = {}) {
    const { onLog, jobId, sandboxEnv = {} } = options;
    await this._ensureGoTmpDir(projectDir);
    const goEnv = this._buildGoEnv(projectDir, sandboxEnv);
    const probe = await runCommand("go", ["version"], {
      cwd: projectDir,
      timeoutMs: 8000,
      env: goEnv,
      _spawn: options._spawn,
      _execFile: options._execFile,
    });
    if (probe.exitCode !== 0) {
      return {
        status: "skipped",
        command: "",
        durationMs: 0,
        exitCode: null,
        outputSummary: "Go build skipped: 'go' binary unavailable in container.",
        errors: [],
        warnings: ["Missing go toolchain in sandbox container"],
      };
    }

    const target = await this._findMainTarget(projectDir);
    const args = ["build", "-o", this.binaryRelPath, target];
    if (onLog) onLog({ level: "info", stage: "BUILDING", message: `Running: go ${args.join(" ")}` });
    const res = await runCommand("go", args, {
      cwd: projectDir,
      timeoutMs: 120000,
      jobId,
      onLog,
      stage: "BUILDING",
      env: goEnv,
      _spawn: options._spawn,
      _execFile: options._execFile,
    });
    if (res.exitCode === 0) {
      await fs.chmod(path.join(projectDir, this.binaryRelPath), 0o750).catch(() => {});
    }

    return {
      status: res.exitCode === 0 ? "passed" : "failed",
      command: `go ${args.join(" ")}`,
      durationMs: res.durationMs,
      exitCode: res.exitCode,
      outputSummary: res.exitCode === 0 ? "Go binary built cleanly on workspace." : "Go compilation failed.",
      errors: res.exitCode === 0 ? [] : [res.stderr || res.stdout || "go build failed"],
      warnings: [],
    };
  }

  async test(projectDir, options = {}) {
    const { onLog, jobId, sandboxEnv = {} } = options;
    await this._ensureGoTmpDir(projectDir);
    const goEnv = this._buildGoEnv(projectDir, sandboxEnv);
    const probe = await runCommand("go", ["version"], {
      cwd: projectDir,
      timeoutMs: 8000,
      env: goEnv,
      _spawn: options._spawn,
      _execFile: options._execFile,
    });
    if (probe.exitCode !== 0) {
      return { status: "unsupported", framework: "go test", command: "", totalTests: 0, passedTests: 0, failedTests: 0, skippedTests: 0, durationMs: 0, exitCode: null, failures: [] };
    }

    if (onLog) onLog({ level: "info", stage: "RUNNING_TESTS", message: "Running: go test -v ./..." });
    const res = await runCommand("go", ["test", "-v", "./..."], {
      cwd: projectDir,
      timeoutMs: 90000,
      jobId,
      onLog,
      stage: "RUNNING_TESTS",
      env: goEnv,
      _spawn: options._spawn,
      _execFile: options._execFile,
    });

    const out = `${res.stdout || ""}\n${res.stderr || ""}`;
    const passCount = (out.match(/--- PASS:/g) || []).length;
    const failCount = (out.match(/--- FAIL:/g) || []).length;
    const skipCount = (out.match(/--- SKIP:/g) || []).length;
    const total = passCount + failCount + skipCount;

    if (total === 0 && res.exitCode === 0) {
      return {
        status: "no_tests_found",
        framework: "go test",
        command: "go test -v ./...",
        totalTests: 0,
        passedTests: 0,
        failedTests: 0,
        skippedTests: 0,
        durationMs: res.durationMs,
        exitCode: 0,
        failures: [],
      };
    }

    return {
      status: res.exitCode === 0 && failCount === 0 ? "passed" : "failed",
      framework: "go test",
      command: "go test -v ./...",
      totalTests: total || (res.exitCode !== 0 ? 1 : 0),
      passedTests: passCount,
      failedTests: failCount || (total === 0 && res.exitCode !== 0 ? 1 : 0),
      skippedTests: skipCount,
      durationMs: res.durationMs,
      exitCode: res.exitCode,
      failures: res.exitCode !== 0 || failCount > 0 ? [{ name: "Go Test Suite", message: out.slice(-800), location: "go test" }] : [],
    };
  }

  async start(projectDir, port, options = {}) {
    const { onLog, jobId, sandboxEnv = {} } = options;
    const binPath = path.join(projectDir, this.binaryRelPath);
    const hasBin = await fs.access(binPath).then(() => true).catch(() => false);
    if (!hasBin) return null;

    const proc = spawnLongRunning(`./${this.binaryRelPath}`, [], {
      cwd: projectDir,
      env: { ...sandboxEnv, PORT: String(port), HOST: "127.0.0.1", GIN_MODE: "release" },
      jobId,
      onLog,
      stage: "STARTING_APPLICATION",
      timeoutMs: options.timeoutMs || 120000,
      _spawn: options._spawn,
      _execFile: options._execFile,
    });

    if (onLog) {
      onLog({ level: "info", stage: "STARTING_APPLICATION", message: `Started Go server binary (./${this.binaryRelPath}, PID: ${proc.pid}) on port ${port}` });
    }
    return {
      ...proc,
      port,
      reachabilityUrl: `http://127.0.0.1:${port}`,
      entryPoint: `./${this.binaryRelPath}`,
    };
  }
}

module.exports = GoAdapter;
