// =============================================
//   HackHub AI Execution Worker — PHP / Composer Adapter
// =============================================
const fs = require("fs").promises;
const path = require("path");
const BaseAdapter = require("./BaseAdapter");
const { runCommand, spawnLongRunning } = require("../security/processManager");
const { validateComposerConfigs } = require("../security/packageManifestValidator");
const { classifyInstallFailure } = require("../services/dependencyResolver");

class PhpAdapter extends BaseAdapter {
  constructor() {
    super("PhpAdapter", "PHP", "PHP");
  }

  async _validateManifests(projectDir, options = {}) {
    return await validateComposerConfigs(projectDir, options);
  }

  async detect(projectDir) {
    try {
      const files = await fs.readdir(projectDir);
      const hasPublicIndex = await fs.access(path.join(projectDir, "public", "index.php")).then(() => true).catch(() => false);
      const hasComposer = files.includes("composer.json");
      const hasPhpRoot = files.includes("index.php") || files.includes("artisan") || files.some((f) => f.endsWith(".php"));
      if (!hasComposer && !hasPhpRoot && !hasPublicIndex) return false;
      if (files.includes("artisan")) this.framework = "PHP/Laravel";
      else if (hasComposer) {
        const compText = await fs.readFile(path.join(projectDir, "composer.json"), "utf-8").catch(() => "");
        if (/laravel\/framework/i.test(compText)) this.framework = "PHP/Laravel";
        else if (/symfony\/framework-bundle/i.test(compText)) this.framework = "PHP/Symfony";
        else this.framework = "PHP/Composer";
      }
      return true;
    } catch (_) {
      return false;
    }
  }

  async install(projectDir, options = {}) {
    const { onLog, jobId, sandboxEnv = {} } = options;
    const check = await validateComposerConfigs(projectDir);
    if (!check.valid) {
      return {
        exitCode: 1,
        durationMs: 0,
        packageManager: "composer",
        detectedManifest: "composer.json",
        output: "",
        environmentLimitation: check.malformedManifest ? "" : check.error,
        failureClassification: check.malformedManifest ? "malformed_manifest" : "malformed_manifest",
        errors: [check.error],
      };
    }

    const compPath = path.join(projectDir, "composer.json");
    const hasComposer = await fs.access(compPath).then(() => true).catch(() => false);
    if (!hasComposer) {
      return {
        exitCode: 0,
        durationMs: 0,
        packageManager: "php",
        detectedManifest: "index.php",
        installCommand: "php built-in (no composer.json)",
        output: "No composer.json present; zero external PHP packages required.",
        failureClassification: "ok",
        errors: [],
      };
    }

    let comp = {};
    try {
      comp = JSON.parse(await fs.readFile(compPath, "utf-8"));
    } catch (_) {}
    const reqPkgs = Object.keys({ ...(comp.require || {}), ...(comp["require-dev"] || {}) }).filter(
      (k) => k !== "php" && !k.startsWith("ext-") && !k.startsWith("lib-")
    );
    if (reqPkgs.length === 0) {
      return {
        exitCode: 0,
        durationMs: 0,
        packageManager: "composer",
        detectedManifest: "composer.json",
        installCommand: "composer install (skipped: zero external packages)",
        output: "Zero third-party Composer packages declared.",
        failureClassification: "ok",
        errors: [],
      };
    }

    const probe = await runCommand("composer", ["--version"], {
      cwd: projectDir,
      timeoutMs: 8000,
      env: sandboxEnv,
      _spawn: options._spawn,
      _execFile: options._execFile,
    });
    if (probe.exitCode !== 0) {
      const msg = "PHP Composer ('composer') is not installed in this sandbox container image.";
      return {
        exitCode: 1,
        durationMs: probe.durationMs || 0,
        packageManager: "composer",
        detectedManifest: "composer.json",
        output: "",
        environmentLimitation: msg,
        failureClassification: "tool_missing",
        errors: [msg],
      };
    }

    const scratchTmp = sandboxEnv?.__DOCKER_CONFIG__?.scratchTmpDir;
    const composerEnv = {
      ...sandboxEnv,
      COMPOSER_CACHE_DIR:
        sandboxEnv?.__DOCKER_CONFIG__?.enabled && scratchTmp
          ? "/var/cache/hh-job/composer"
          : path.join(projectDir, ".hh_composer_cache"),
      COMPOSER_HOME:
        sandboxEnv?.__DOCKER_CONFIG__?.enabled && scratchTmp
          ? "/var/cache/hh-job/composer"
          : path.join(projectDir, ".hh_composer_home"),
      COMPOSER_ALLOW_SUPERUSER: "0",
    };

    const args = ["install", "--no-interaction", "--no-scripts", "--no-plugins", "--prefer-dist"];
    if (onLog) onLog({ level: "info", stage: "INSTALLING_DEPENDENCIES", message: `Running: composer ${args.join(" ")}` });
    const res = await runCommand("composer", args, {
      cwd: projectDir,
      timeoutMs: 120000,
      jobId,
      onLog,
      stage: "INSTALLING_DEPENDENCIES",
      env: composerEnv,
      _spawn: options._spawn,
      _execFile: options._execFile,
    });

    const combined = `${res.stderr || ""}\n${res.stdout || ""}`;
    const isOfflineErr =
      res.exitCode !== 0 &&
      Boolean(sandboxEnv?.__DOCKER_CONFIG__?.enabled && !sandboxEnv?.__DOCKER_CONFIG__?.installNetwork) &&
      /curl error|Could not resolve host|failed to open stream|Network is unreachable|Temporary failure/i.test(combined);

    return {
      exitCode: res.exitCode,
      durationMs: res.durationMs,
      packageManager: "composer",
      detectedManifest: (await fs.access(path.join(projectDir, "composer.lock")).then(() => true).catch(() => false))
        ? "composer.lock"
        : "composer.json",
      installCommand: `composer ${args.join(" ")}`,
      output: combined.trim(),
      retryEligibleOfflineFailure: isOfflineErr,
      failureClassification: classifyInstallFailure({
        exitCode: res.exitCode,
        output: combined,
        environmentLimitation: isOfflineErr ? "Composer package download blocked under --network=none." : "",
      }),
      ...(isOfflineErr
        ? {
            environmentLimitation:
              "Composer package download blocked under strict --network=none sandbox isolation. Enable EXECUTION_ALLOW_INSTALL_NETWORK=true or vendor packages.",
          }
        : {}),
      errors: res.exitCode !== 0 ? [res.stderr || res.stdout || "composer install failed"] : [],
    };
  }

  async build(projectDir, options = {}) {
    const { onLog, jobId, sandboxEnv = {} } = options;
    const probe = await runCommand("php", ["--version"], {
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
        outputSummary: "PHP syntax check skipped: 'php' binary unavailable in container.",
        errors: [],
        warnings: ["Missing php CLI in sandbox container"],
      };
    }

    const targets = [];
    for (const rel of ["index.php", "public/index.php", "server.php"]) {
      const full = path.join(projectDir, rel);
      const st = await fs.lstat(full).catch(() => null);
      if (st && !st.isSymbolicLink() && st.isFile()) targets.push(rel);
    }
    if (targets.length === 0) {
      return { status: "not_applicable", command: "", durationMs: 0, exitCode: 0, outputSummary: "No root index.php to syntax-check.", errors: [], warnings: [] };
    }

    const res = await runCommand("php", ["-l", targets[0]], {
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
      command: `php -l ${targets[0]}`,
      durationMs: res.durationMs,
      exitCode: res.exitCode,
      outputSummary: res.exitCode === 0 ? `PHP syntax check passed (${targets[0]}).` : "PHP syntax error detected.",
      errors: res.exitCode === 0 ? [] : [res.stderr || res.stdout || "php -l failed"],
      warnings: [],
    };
  }

  async test(projectDir, options = {}) {
    const { onLog, jobId, sandboxEnv = {} } = options;
    const phpunitBin = path.join(projectDir, "vendor", "bin", "phpunit");
    const hasPhpunit = await fs.access(phpunitBin).then(() => true).catch(() => false);
    if (!hasPhpunit) {
      return { status: "no_tests_found", framework: "none", command: "", totalTests: 0, passedTests: 0, failedTests: 0, skippedTests: 0, durationMs: 0, exitCode: 0, failures: [] };
    }

    const res = await runCommand("php", ["vendor/bin/phpunit"], {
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
    const okM = out.match(/OK\s*\((\d+)\s+tests?/i);
    const failM = out.match(/Tests:\s*(\d+).*?Failures:\s*(\d+)/i);
    const total = okM ? parseInt(okM[1], 10) : failM ? parseInt(failM[1], 10) : 1;
    const failed = failM ? parseInt(failM[2], 10) : res.exitCode !== 0 ? 1 : 0;
    const passed = Math.max(0, total - failed);
    return {
      status: res.exitCode === 0 && failed === 0 ? "passed" : "failed",
      framework: "phpunit",
      command: "php vendor/bin/phpunit",
      totalTests: total,
      passedTests: passed,
      failedTests: failed,
      skippedTests: 0,
      durationMs: res.durationMs,
      exitCode: res.exitCode,
      failures: res.exitCode !== 0 || failed > 0 ? [{ name: "PHPUnit Suite", message: out.slice(-800), location: "phpunit" }] : [],
    };
  }

  async start(projectDir, port, options = {}) {
    const { onLog, jobId, sandboxEnv = {} } = options;
    const files = await fs.readdir(projectDir).catch(() => []);
    const hasPublicIndex = await fs.access(path.join(projectDir, "public", "index.php")).then(() => true).catch(() => false);
    const docRoot = hasPublicIndex ? "public" : ".";

    let args;
    if (files.includes("artisan") && hasPublicIndex) {
      args = ["artisan", "serve", `--host=127.0.0.1`, `--port=${port}`];
    } else if (hasPublicIndex || files.includes("index.php")) {
      args = ["-S", `127.0.0.1:${port}`, "-t", docRoot];
    } else {
      return null;
    }

    const proc = spawnLongRunning("php", args, {
      cwd: projectDir,
      env: { ...sandboxEnv, PORT: String(port) },
      jobId,
      onLog,
      stage: "STARTING_APPLICATION",
      timeoutMs: options.timeoutMs || 120000,
      _spawn: options._spawn,
      _execFile: options._execFile,
    });

    if (onLog) {
      onLog({ level: "info", stage: "STARTING_APPLICATION", message: `Started PHP server (php ${args.join(" ")}, PID: ${proc.pid}) on port ${port}` });
    }
    return {
      ...proc,
      port,
      reachabilityUrl: `http://127.0.0.1:${port}`,
      entryPoint: `php ${args.join(" ")}`,
    };
  }
}

module.exports = PhpAdapter;
