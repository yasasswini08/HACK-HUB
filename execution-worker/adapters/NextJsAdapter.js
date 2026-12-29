// =============================================
//   HackHub AI Execution Worker — Next.js Adapter
// =============================================
const fs = require("fs").promises;
const path = require("path");
const BaseAdapter = require("./BaseAdapter");
const { runCommand, spawnLongRunning } = require("../security/processManager");
const { runNodeInstall, parseNodeTestMetrics, resolveAvailableNodeCommand, buildNodeScriptCommand, validateNodeManifests } = require("./nodePackageHelper");

class NextJsAdapter extends BaseAdapter {
  constructor() {
    super("NextJsAdapter", "JavaScript/TypeScript", "Next.js");
  }

  async _validateManifests(projectDir, options = {}) {
    return await validateNodeManifests(projectDir, options);
  }

  async detect(projectDir) {
    try {
      const pkgPath = path.join(projectDir, "package.json");
      const pkgContent = await fs.readFile(pkgPath, "utf-8");
      const pkg = JSON.parse(pkgContent);

      const allDeps = {
        ...(pkg.dependencies || {}),
        ...(pkg.devDependencies || {}),
      };

      return !!allDeps.next;
    } catch (e) {
      return false;
    }
  }

  async install(projectDir, options = {}) {
    return await runNodeInstall(projectDir, options);
  }

  async build(projectDir, options = {}) {
    const { onLog, jobId, sandboxEnv = {} } = options;
    if (onLog) onLog({ level: "info", stage: "BUILDING", message: "Running: npx --no-install next build" });

    const boundedBuildEnv = {
      ...sandboxEnv,
      NEXT_TELEMETRY_DISABLED: "1",
      UV_THREADPOOL_SIZE: sandboxEnv.UV_THREADPOOL_SIZE || "1",
      RAYON_NUM_THREADS: sandboxEnv.RAYON_NUM_THREADS || "1",
      NODE_OPTIONS: sandboxEnv.NODE_OPTIONS || "--v8-pool-size=1",
    };

    const res = await runCommand("npx", ["--no-install", "next", "build"], {
      cwd: projectDir,
      timeoutMs: 120000,
      jobId,
      onLog,
      stage: "BUILDING",
      env: boundedBuildEnv,
      _spawn: options._spawn,
      _execFile: options._execFile,
    });

    const isSuccess = res.exitCode === 0;
    return {
      status: isSuccess ? "passed" : "failed",
      command: "npx --no-install next build",
      durationMs: res.durationMs,
      exitCode: res.exitCode,
      outputSummary: isSuccess ? "Next.js build succeeded." : "Next.js build failed.",
      errors: isSuccess ? [] : [res.stderr || res.stdout || "Next.js build failed"],
      warnings: [],
    };
  }

  async test(projectDir, options = {}) {
    const { onLog, jobId, sandboxEnv = {} } = options;
    try {
      const pkg = JSON.parse(await fs.readFile(path.join(projectDir, "package.json"), "utf-8"));
      if (!pkg.scripts || !pkg.scripts.test || pkg.scripts.test.includes("no test specified")) {
        return {
          status: "no_tests_found",
          framework: "none",
          command: "",
          totalTests: 0,
          passedTests: 0,
          failedTests: 0,
          skippedTests: 0,
          durationMs: 0,
          exitCode: 0,
          failures: [],
        };
      }

      const pm = await resolveAvailableNodeCommand(projectDir, sandboxEnv);
      if (!pm.available) {
        return { status: "unsupported", framework: pm.manager, command: "", totalTests: 0, passedTests: 0, failedTests: 0, skippedTests: 0, durationMs: 0, exitCode: null, failures: [] };
      }
      const { cmd, args } = buildNodeScriptCommand(pm.manager, "test");
      if (onLog) onLog({ level: "info", stage: "RUNNING_TESTS", message: `Running: ${cmd} ${args.join(" ")}` });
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

      const parsed = parseNodeTestMetrics(`${res.stdout}\n${res.stderr}`, res.exitCode, "jest/playwright");
      return {
        ...parsed,
        command: `${cmd} ${args.join(" ")}`,
        durationMs: res.durationMs,
      };
    } catch (e) {
      return { status: "no_tests_found", framework: "none", command: "", totalTests: 0, passedTests: 0, failedTests: 0, skippedTests: 0, durationMs: 0, exitCode: 0, failures: [] };
    }
  }

  async start(projectDir, port, options = {}) {
    const { onLog, jobId, sandboxEnv = {} } = options;
    const args = ["--no-install", "next", "start", "-H", "127.0.0.1", "-p", String(port)];
    const proc = spawnLongRunning("npx", args, {
      cwd: projectDir,
      env: {
        ...sandboxEnv,
        PORT: port,
        NEXT_TELEMETRY_DISABLED: "1",
        UV_THREADPOOL_SIZE: sandboxEnv.UV_THREADPOOL_SIZE || "1",
        RAYON_NUM_THREADS: sandboxEnv.RAYON_NUM_THREADS || "1",
        NODE_OPTIONS: sandboxEnv.NODE_OPTIONS || "--v8-pool-size=1",
      },
      jobId,
      onLog,
      stage: "STARTING_APPLICATION",
      timeoutMs: options.timeoutMs || 120000,
      _spawn: options._spawn,
      _execFile: options._execFile,
    });

    if (onLog) onLog({ level: "info", stage: "STARTING_APPLICATION", message: `Started Next.js app (PID: ${proc.pid}) on port ${port}` });

    return {
      ...proc,
      port,
      reachabilityUrl: `http://127.0.0.1:${port}`,
      entryPoint: "next start",
    };
  }
}

module.exports = NextJsAdapter;
