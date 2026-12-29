// =============================================
//   HackHub AI Execution Worker — Rust (Cargo) Adapter
// =============================================
const fs = require("fs").promises;
const path = require("path");
const BaseAdapter = require("./BaseAdapter");
const { runCommand, spawnLongRunning } = require("../security/processManager");
const { validateCargoConfigs } = require("../security/packageManifestValidator");
const { classifyInstallFailure } = require("../services/dependencyResolver");

class RustAdapter extends BaseAdapter {
  constructor() {
    super("RustAdapter", "Rust", "Rust/Cargo");
    this.packageName = "app";
  }

  async _validateManifests(projectDir, options = {}) {
    return await validateCargoConfigs(projectDir, options);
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

  _buildCargoEnv(projectDir, sandboxEnv = {}) {
    const inDocker = Boolean(sandboxEnv?.__DOCKER_CONFIG__?.enabled);
    const scratchTmp = sandboxEnv?.__DOCKER_CONFIG__?.scratchTmpDir;
    const cDir = this._containerProjectDir(projectDir, sandboxEnv);
    return {
      ...sandboxEnv,
      CARGO_TARGET_DIR: inDocker ? `${cDir}/.hh_cargo_target` : path.join(projectDir, ".hh_cargo_target"),
      CARGO_HOME: inDocker && scratchTmp ? "/var/cache/hh-job/cargo" : path.join(projectDir, ".hh_cargo_home"),
    };
  }

  _parseCargoPackageName(toml) {
    const pkgBlock = String(toml || "").match(/\[package\]([\s\S]*?)(?:\n\[|$)/i);
    if (!pkgBlock) return "app";
    const nameMatch = pkgBlock[1].match(/^\s*name\s*=\s*["']([^"']+)["']/m);
    return nameMatch ? nameMatch[1].trim() : "app";
  }

  _hasExternalCargoDeps(toml) {
    const text = String(toml || "");
    const depBlock = text.match(/\[dependencies\]([\s\S]*?)(?:\n\[|$)/i);
    if (!depBlock) return false;
    return depBlock[1]
      .split(/\r?\n/)
      .some((l) => {
        const clean = l.replace(/#.*$/, "").trim();
        return Boolean(clean && clean.includes("="));
      });
  }

  async detect(projectDir) {
    try {
      const files = await fs.readdir(projectDir);
      if (!files.includes("Cargo.toml")) return false;
      const toml = await fs.readFile(path.join(projectDir, "Cargo.toml"), "utf-8").catch(() => "");
      this.packageName = this._parseCargoPackageName(toml);
      if (/\bactix-web\b/i.test(toml)) this.framework = "Rust/Actix";
      else if (/\baxum\b/i.test(toml)) this.framework = "Rust/Axum";
      else if (/\brocket\b/i.test(toml)) this.framework = "Rust/Rocket";
      else this.framework = "Rust/Cargo";
      return true;
    } catch (_) {
      return false;
    }
  }

  async install(projectDir, options = {}) {
    const { onLog, jobId, sandboxEnv = {} } = options;
    const check = await validateCargoConfigs(projectDir);
    if (!check.valid) {
      return {
        exitCode: 1,
        durationMs: 0,
        packageManager: "cargo",
        detectedManifest: "Cargo.toml",
        output: "",
        environmentLimitation: check.error,
        failureClassification: "malformed_manifest",
        errors: [check.error],
      };
    }

    const toml = await fs.readFile(path.join(projectDir, "Cargo.toml"), "utf-8").catch(() => "");
    this.packageName = this._parseCargoPackageName(toml);
    if (!this._hasExternalCargoDeps(toml)) {
      return {
        exitCode: 0,
        durationMs: 0,
        packageManager: "cargo",
        detectedManifest: "Cargo.toml",
        installCommand: "cargo fetch (skipped: zero external crates)",
        output: "Zero external Rust crates declared in Cargo.toml.",
        failureClassification: "ok",
        errors: [],
      };
    }

    const cargoEnv = this._buildCargoEnv(projectDir, sandboxEnv);
    const probe = await runCommand("cargo", ["--version"], {
      cwd: projectDir,
      timeoutMs: 8000,
      env: cargoEnv,
      _spawn: options._spawn,
      _execFile: options._execFile,
    });
    if (probe.exitCode !== 0) {
      const msg = "Rust toolchain ('cargo') is not installed in this sandbox container image.";
      return {
        exitCode: 1,
        durationMs: probe.durationMs || 0,
        packageManager: "cargo",
        detectedManifest: "Cargo.toml",
        output: "",
        environmentLimitation: msg,
        failureClassification: "tool_missing",
        errors: [msg],
      };
    }

    const files = await fs.readdir(projectDir).catch(() => []);
    const hasLock = files.includes("Cargo.lock");
    const fetchArgs = hasLock ? ["fetch", "--locked"] : ["fetch"];
    if (!sandboxEnv?.__DOCKER_CONFIG__?.installNetwork && sandboxEnv?.__DOCKER_CONFIG__?.enabled) {
      fetchArgs.push("--offline");
    }

    if (onLog) onLog({ level: "info", stage: "INSTALLING_DEPENDENCIES", message: `Running: cargo ${fetchArgs.join(" ")}` });
    const res = await runCommand("cargo", fetchArgs, {
      cwd: projectDir,
      timeoutMs: 180000,
      jobId,
      onLog,
      stage: "INSTALLING_DEPENDENCIES",
      env: cargoEnv,
      _spawn: options._spawn,
      _execFile: options._execFile,
    });

    const combined = `${res.stderr || ""}\n${res.stdout || ""}`;
    const isOfflineErr =
      res.exitCode !== 0 &&
      Boolean(sandboxEnv?.__DOCKER_CONFIG__?.enabled && !sandboxEnv?.__DOCKER_CONFIG__?.installNetwork) &&
      /could not resolve|failed to download|no matching package|attempting to make an HTTP request.*--offline|offline mode/i.test(combined);

    return {
      exitCode: res.exitCode,
      durationMs: res.durationMs,
      packageManager: "cargo",
      detectedManifest: hasLock ? "Cargo.lock" : "Cargo.toml",
      installCommand: `cargo ${fetchArgs.join(" ")}`,
      output: combined.trim(),
      retryEligibleOfflineFailure: isOfflineErr,
      failureClassification: classifyInstallFailure({
        exitCode: res.exitCode,
        output: combined,
        environmentLimitation: isOfflineErr ? "Cargo crate download blocked under --network=none." : "",
      }),
      ...(isOfflineErr
        ? {
            environmentLimitation:
              "Cargo crate download blocked under strict --network=none sandbox isolation. Enable EXECUTION_ALLOW_INSTALL_NETWORK=true or vendor crates.",
          }
        : {}),
      errors: res.exitCode !== 0 ? [res.stderr || res.stdout || "cargo fetch failed"] : [],
    };
  }

  async build(projectDir, options = {}) {
    const { onLog, jobId, sandboxEnv = {} } = options;
    const cargoEnv = this._buildCargoEnv(projectDir, sandboxEnv);
    const probe = await runCommand("cargo", ["--version"], {
      cwd: projectDir,
      timeoutMs: 8000,
      env: cargoEnv,
      _spawn: options._spawn,
      _execFile: options._execFile,
    });
    if (probe.exitCode !== 0) {
      return {
        status: "skipped",
        command: "",
        durationMs: 0,
        exitCode: null,
        outputSummary: "Rust build skipped: 'cargo' binary unavailable in container.",
        errors: [],
        warnings: ["Missing cargo toolchain in sandbox container"],
      };
    }

    const args = ["build"];
    if (sandboxEnv?.__DOCKER_CONFIG__?.enabled) args.push("--offline");
    if (onLog) onLog({ level: "info", stage: "BUILDING", message: `Running: cargo ${args.join(" ")}` });
    const res = await runCommand("cargo", args, {
      cwd: projectDir,
      timeoutMs: 180000,
      jobId,
      onLog,
      stage: "BUILDING",
      env: cargoEnv,
      _spawn: options._spawn,
      _execFile: options._execFile,
    });

    return {
      status: res.exitCode === 0 ? "passed" : "failed",
      command: `cargo ${args.join(" ")}`,
      durationMs: res.durationMs,
      exitCode: res.exitCode,
      outputSummary: res.exitCode === 0 ? "Rust Cargo build succeeded." : "Rust Cargo build failed.",
      errors: res.exitCode === 0 ? [] : [res.stderr || res.stdout || "cargo build failed"],
      warnings: [],
    };
  }

  async test(projectDir, options = {}) {
    const { onLog, jobId, sandboxEnv = {} } = options;
    const cargoEnv = this._buildCargoEnv(projectDir, sandboxEnv);
    const probe = await runCommand("cargo", ["--version"], {
      cwd: projectDir,
      timeoutMs: 8000,
      env: cargoEnv,
      _spawn: options._spawn,
      _execFile: options._execFile,
    });
    if (probe.exitCode !== 0) {
      return { status: "unsupported", framework: "cargo test", command: "", totalTests: 0, passedTests: 0, failedTests: 0, skippedTests: 0, durationMs: 0, exitCode: null, failures: [] };
    }

    const args = sandboxEnv?.__DOCKER_CONFIG__?.enabled ? ["test", "--offline"] : ["test"];
    if (onLog) onLog({ level: "info", stage: "RUNNING_TESTS", message: `Running: cargo ${args.join(" ")}` });
    const res = await runCommand("cargo", args, {
      cwd: projectDir,
      timeoutMs: 120000,
      jobId,
      onLog,
      stage: "RUNNING_TESTS",
      env: cargoEnv,
      _spawn: options._spawn,
      _execFile: options._execFile,
    });

    const out = `${res.stdout || ""}\n${res.stderr || ""}`;
    let passed = 0;
    let failed = 0;
    let ignored = 0;
    for (const m of out.matchAll(/test result:\s*(?:ok|FAILED)\.\s*(\d+)\s+passed;\s*(\d+)\s+failed;\s*(\d+)\s+ignored/gi)) {
      passed += parseInt(m[1], 10);
      failed += parseInt(m[2], 10);
      ignored += parseInt(m[3], 10);
    }
    const total = passed + failed + ignored;
    if (total === 0 && res.exitCode === 0) {
      return {
        status: "no_tests_found",
        framework: "cargo test",
        command: `cargo ${args.join(" ")}`,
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
      status: res.exitCode === 0 && failed === 0 ? "passed" : "failed",
      framework: "cargo test",
      command: `cargo ${args.join(" ")}`,
      totalTests: total || (res.exitCode !== 0 ? 1 : 0),
      passedTests: passed,
      failedTests: failed || (total === 0 && res.exitCode !== 0 ? 1 : 0),
      skippedTests: ignored,
      durationMs: res.durationMs,
      exitCode: res.exitCode,
      failures: res.exitCode !== 0 || failed > 0 ? [{ name: "Cargo Test Suite", message: out.slice(-800), location: "cargo test" }] : [],
    };
  }

  async start(projectDir, port, options = {}) {
    const { onLog, jobId, sandboxEnv = {} } = options;
    const toml = await fs.readFile(path.join(projectDir, "Cargo.toml"), "utf-8").catch(() => "");
    const pkgName = this._parseCargoPackageName(toml);
    const binRel = path.join(".hh_cargo_target", "debug", pkgName);
    const absBin = path.join(projectDir, binRel);
    const hasBin = await fs.access(absBin).then(() => true).catch(() => false);
    if (!hasBin) return null;

    const cargoEnv = this._buildCargoEnv(projectDir, sandboxEnv);
    const proc = spawnLongRunning(`./${binRel.replace(/\\/g, "/")}`, [], {
      cwd: projectDir,
      env: {
        ...cargoEnv,
        PORT: String(port),
        HOST: "127.0.0.1",
        ROCKET_ADDRESS: "127.0.0.1",
        ROCKET_PORT: String(port),
      },
      jobId,
      onLog,
      stage: "STARTING_APPLICATION",
      timeoutMs: options.timeoutMs || 120000,
      _spawn: options._spawn,
      _execFile: options._execFile,
    });

    if (onLog) {
      onLog({ level: "info", stage: "STARTING_APPLICATION", message: `Started Rust binary (${binRel}, PID: ${proc.pid}) on port ${port}` });
    }
    return {
      ...proc,
      port,
      reachabilityUrl: `http://127.0.0.1:${port}`,
      entryPoint: binRel,
    };
  }
}

module.exports = RustAdapter;
