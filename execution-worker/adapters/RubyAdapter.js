// =============================================
//   HackHub AI Execution Worker — Ruby Adapter
// =============================================
const fs = require("fs").promises;
const path = require("path");
const BaseAdapter = require("./BaseAdapter");
const { runCommand, spawnLongRunning } = require("../security/processManager");
const { validateRubyConfigs } = require("../security/packageManifestValidator");
const { classifyInstallFailure } = require("../services/dependencyResolver");

class RubyAdapter extends BaseAdapter {
  constructor() {
    super("RubyAdapter", "Ruby", "Ruby");
    this.useBundler = false;
  }

  async _validateManifests(projectDir, options = {}) {
    return await validateRubyConfigs(projectDir, options);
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

  _buildBundleEnv(projectDir, sandboxEnv = {}) {
    const inDocker = Boolean(sandboxEnv?.__DOCKER_CONFIG__?.enabled);
    const scratchTmp = sandboxEnv?.__DOCKER_CONFIG__?.scratchTmpDir;
    const cDir = this._containerProjectDir(projectDir, sandboxEnv);
    return {
      ...sandboxEnv,
      BUNDLE_PATH: inDocker ? `${cDir}/.bundle_sandbox` : path.join(projectDir, ".bundle_sandbox"),
      BUNDLE_USER_HOME: inDocker && scratchTmp ? "/var/cache/hh-job/tmp" : path.join(projectDir, ".bundle_home"),
    };
  }

  async _findRubyEntry(projectDir) {
    for (const rel of ["config.ru", "app.rb", "server.rb", "main.rb"]) {
      const full = path.join(projectDir, rel);
      const st = await fs.lstat(full).catch(() => null);
      if (st && !st.isSymbolicLink() && st.isFile()) return rel;
    }
    return null;
  }

  async detect(projectDir) {
    try {
      const files = await fs.readdir(projectDir);
      if (files.includes("Gemfile")) {
        const gemText = await fs.readFile(path.join(projectDir, "Gemfile"), "utf-8").catch(() => "");
        if (/\brails\b/i.test(gemText)) this.framework = "Ruby on Rails";
        else if (/\bsinatra\b/i.test(gemText)) this.framework = "Ruby/Sinatra";
        else if (files.includes("config.ru")) this.framework = "Ruby/Rack";
        else this.framework = "Ruby";
        return true;
      }
      if (files.includes("config.ru")) {
        this.framework = "Ruby/Rack";
        return true;
      }
      if (files.some((f) => ["app.rb", "server.rb", "main.rb"].includes(f))) {
        this.framework = "Ruby";
        return true;
      }
      return false;
    } catch (_) {
      return false;
    }
  }

  async install(projectDir, options = {}) {
    const { onLog, jobId, sandboxEnv = {} } = options;
    const check = await validateRubyConfigs(projectDir);
    if (!check.valid) {
      return {
        exitCode: 1,
        durationMs: 0,
        packageManager: "bundler",
        detectedManifest: "Gemfile",
        output: "",
        environmentLimitation: check.error,
        failureClassification: "malformed_manifest",
        errors: [check.error],
      };
    }

    const files = await fs.readdir(projectDir).catch(() => []);
    if (!files.includes("Gemfile")) {
      return {
        exitCode: 0,
        durationMs: 0,
        packageManager: "ruby",
        detectedManifest: "stdlib",
        installCommand: "ruby stdlib (no Gemfile)",
        output: "No Gemfile present; skipping bundle install.",
        failureClassification: "ok",
        errors: [],
      };
    }

    const gemText = await fs.readFile(path.join(projectDir, "Gemfile"), "utf-8").catch(() => "");
    const hasGemLines = gemText
      .split(/\r?\n/)
      .some((l) => /^\s*gem\s+["']/.test(l.replace(/#.*$/, "")));
    if (!hasGemLines) {
      return {
        exitCode: 0,
        durationMs: 0,
        packageManager: "bundler",
        detectedManifest: "Gemfile",
        installCommand: "bundle install (zero gems declared)",
        output: "Gemfile declares zero external gems.",
        failureClassification: "ok",
        errors: [],
      };
    }

    const probe = await runCommand("bundle", ["--version"], {
      cwd: projectDir,
      timeoutMs: 8000,
      env: sandboxEnv,
      _spawn: options._spawn,
      _execFile: options._execFile,
    });
    if (probe.exitCode !== 0) {
      const msg = "Ruby Bundler ('bundle') is not installed in this sandbox container image.";
      return {
        exitCode: 1,
        durationMs: probe.durationMs || 0,
        packageManager: "bundler",
        detectedManifest: "Gemfile",
        output: "",
        environmentLimitation: msg,
        failureClassification: "tool_missing",
        errors: [msg],
      };
    }

    this.useBundler = true;
    const bundleEnv = this._buildBundleEnv(projectDir, sandboxEnv);
    const args = ["install", "--jobs=2", "--path", ".bundle_sandbox"];
    if (onLog) onLog({ level: "info", stage: "INSTALLING_DEPENDENCIES", message: `Running: bundle ${args.join(" ")}` });
    const res = await runCommand("bundle", args, {
      cwd: projectDir,
      timeoutMs: 120000,
      jobId,
      onLog,
      stage: "INSTALLING_DEPENDENCIES",
      env: bundleEnv,
      _spawn: options._spawn,
      _execFile: options._execFile,
    });

    const combined = `${res.stderr || ""}\n${res.stdout || ""}`;
    const isOfflineErr =
      res.exitCode !== 0 &&
      Boolean(sandboxEnv?.__DOCKER_CONFIG__?.enabled && !sandboxEnv?.__DOCKER_CONFIG__?.installNetwork) &&
      /Could not reach host|NetworkError|SocketError|Temporary failure|Net::HTTP/i.test(combined);

    return {
      exitCode: res.exitCode,
      durationMs: res.durationMs,
      packageManager: "bundler",
      detectedManifest: files.includes("Gemfile.lock") ? "Gemfile.lock" : "Gemfile",
      installCommand: `bundle ${args.join(" ")}`,
      output: combined.trim(),
      retryEligibleOfflineFailure: isOfflineErr,
      failureClassification: classifyInstallFailure({
        exitCode: res.exitCode,
        output: combined,
        environmentLimitation: isOfflineErr ? "RubyGems download blocked under --network=none." : "",
      }),
      ...(isOfflineErr
        ? {
            environmentLimitation:
              "RubyGems download blocked under strict --network=none sandbox isolation. Enable EXECUTION_ALLOW_INSTALL_NETWORK=true or vendor gems.",
          }
        : {}),
      errors: res.exitCode !== 0 ? [res.stderr || res.stdout || "bundle install failed"] : [],
    };
  }

  async build(projectDir, options = {}) {
    const { onLog, jobId, sandboxEnv = {} } = options;
    const probe = await runCommand("ruby", ["--version"], {
      cwd: projectDir,
      timeoutMs: 5000,
      env: sandboxEnv,
      _spawn: options._spawn,
      _execFile: options._execFile,
    });
    if (probe.exitCode !== 0) {
      return {
        status: "skipped",
        command: "",
        durationMs: 0,
        exitCode: null,
        outputSummary: "Ruby syntax check skipped: 'ruby' unavailable in container.",
        errors: [],
        warnings: ["Missing ruby runtime in sandbox container"],
      };
    }

    const entry = await this._findRubyEntry(projectDir);
    if (!entry || entry === "config.ru") {
      return { status: "not_applicable", command: "", durationMs: 0, exitCode: 0, outputSummary: "No standalone Ruby entrypoint requiring compile check.", errors: [], warnings: [] };
    }
    const res = await runCommand("ruby", ["-c", entry], {
      cwd: projectDir,
      timeoutMs: 20000,
      jobId,
      onLog,
      stage: "BUILDING",
      env: sandboxEnv,
      _spawn: options._spawn,
      _execFile: options._execFile,
    });
    return {
      status: res.exitCode === 0 ? "passed" : "failed",
      command: `ruby -c ${entry}`,
      durationMs: res.durationMs,
      exitCode: res.exitCode,
      outputSummary: res.exitCode === 0 ? `Ruby syntax check passed (${entry}).` : "Ruby syntax error detected.",
      errors: res.exitCode === 0 ? [] : [res.stderr || res.stdout || "ruby -c failed"],
      warnings: [],
    };
  }

  async test(projectDir, options = {}) {
    const { onLog, jobId, sandboxEnv = {} } = options;
    const hasSpec = await fs.access(path.join(projectDir, "spec")).then(() => true).catch(() => false);
    if (!hasSpec) {
      return { status: "no_tests_found", framework: "none", command: "", totalTests: 0, passedTests: 0, failedTests: 0, skippedTests: 0, durationMs: 0, exitCode: 0, failures: [] };
    }

    const cmd = this.useBundler ? "bundle" : "rspec";
    const args = this.useBundler ? ["exec", "rspec"] : [];
    const res = await runCommand(cmd, args, {
      cwd: projectDir,
      timeoutMs: 60000,
      jobId,
      onLog,
      stage: "RUNNING_TESTS",
      env: sandboxEnv,
      _spawn: options._spawn,
      _execFile: options._execFile,
    });
    const out = `${res.stdout || ""}\n${res.stderr || ""}`;
    const m = out.match(/(\d+)\s+examples?,\s*(\d+)\s+failures?/i);
    if (!m && res.exitCode === 0) {
      return { status: "no_tests_found", framework: "rspec", command: `${cmd} ${args.join(" ")}`.trim(), totalTests: 0, passedTests: 0, failedTests: 0, skippedTests: 0, durationMs: res.durationMs, exitCode: 0, failures: [] };
    }
    const total = m ? parseInt(m[1], 10) : 1;
    const failed = m ? parseInt(m[2], 10) : res.exitCode !== 0 ? 1 : 0;
    const passed = Math.max(0, total - failed);
    return {
      status: res.exitCode === 0 && failed === 0 ? "passed" : "failed",
      framework: "rspec",
      command: `${cmd} ${args.join(" ")}`.trim(),
      totalTests: total,
      passedTests: passed,
      failedTests: failed,
      skippedTests: 0,
      durationMs: res.durationMs,
      exitCode: res.exitCode,
      failures: res.exitCode !== 0 || failed > 0 ? [{ name: "RSpec Suite", message: out.slice(-800), location: "spec" }] : [],
    };
  }

  async start(projectDir, port, options = {}) {
    const { onLog, jobId, sandboxEnv = {} } = options;
    const files = await fs.readdir(projectDir).catch(() => []);
    let cmd = "ruby";
    let args = [];

    if (files.includes("config") && (await fs.access(path.join(projectDir, "config", "application.rb")).then(() => true).catch(() => false))) {
      cmd = "bundle";
      args = ["exec", "rails", "server", "-b", "127.0.0.1", "-p", String(port)];
    } else if (files.includes("config.ru")) {
      if (this.useBundler) {
        cmd = "bundle";
        args = ["exec", "rackup", "-o", "127.0.0.1", "-p", String(port)];
      } else {
        cmd = "rackup";
        args = ["-o", "127.0.0.1", "-p", String(port)];
      }
    } else {
      const entry = await this._findRubyEntry(projectDir);
      if (!entry) return null;
      args = [entry];
    }

    const bundleEnv = {
      ...this._buildBundleEnv(projectDir, sandboxEnv),
      PORT: String(port),
      HOST: "127.0.0.1",
      RACK_ENV: "production",
    };

    const proc = spawnLongRunning(cmd, args, {
      cwd: projectDir,
      env: bundleEnv,
      jobId,
      onLog,
      stage: "STARTING_APPLICATION",
      timeoutMs: options.timeoutMs || 120000,
      _spawn: options._spawn,
      _execFile: options._execFile,
    });

    if (onLog) {
      onLog({ level: "info", stage: "STARTING_APPLICATION", message: `Started Ruby server (${cmd} ${args.join(" ")}, PID: ${proc.pid}) on port ${port}` });
    }
    return {
      ...proc,
      port,
      reachabilityUrl: `http://127.0.0.1:${port}`,
      entryPoint: `${cmd} ${args.join(" ")}`,
    };
  }
}

module.exports = RubyAdapter;
