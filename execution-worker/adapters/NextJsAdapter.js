// =============================================
//   HackHub AI Execution Worker — Next.js Adapter
// =============================================
const fs = require("fs").promises;
const path = require("path");
const { spawn } = require("child_process");
const BaseAdapter = require("./BaseAdapter");
const { runCommand, attachStreamLogging } = require("../security/processManager");
const { getSanitizedEnv } = require("../security/envSanitizer");
const { runNodeInstall, parseNodeTestMetrics } = require("./nodePackageHelper");

class NextJsAdapter extends BaseAdapter {
  constructor() {
    super("NextJsAdapter", "JavaScript/TypeScript", "Next.js");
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
    if (onLog) onLog({ level: "info", stage: "BUILDING", message: "Running: npx next build" });

    const res = await runCommand("npx", ["next", "build"], {
      cwd: projectDir,
      timeoutMs: 120000,
      jobId,
      onLog,
      stage: "BUILDING",
      env: sandboxEnv,
    });

    const isSuccess = res.exitCode === 0;
    return {
      status: isSuccess ? "passed" : "failed",
      command: "npx next build",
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

      if (onLog) onLog({ level: "info", stage: "RUNNING_TESTS", message: "Running: npm test" });
      const res = await runCommand("npm", ["test"], {
        cwd: projectDir,
        timeoutMs: 60000,
        jobId,
        onLog,
        stage: "RUNNING_TESTS",
        env: sandboxEnv,
      });

      const parsed = parseNodeTestMetrics(`${res.stdout}\n${res.stderr}`, res.exitCode, "jest/playwright");
      return {
        ...parsed,
        command: "npm test",
        durationMs: res.durationMs,
      };
    } catch (e) {
      return { status: "no_tests_found", framework: "none", command: "", totalTests: 0, passedTests: 0, failedTests: 0, skippedTests: 0, durationMs: 0, exitCode: 0, failures: [] };
    }
  }

  async start(projectDir, port, options = {}) {
    const { onLog, jobId, sandboxEnv = {} } = options;
    const sanitizedEnv = getSanitizedEnv({ ...sandboxEnv, PORT: port });

    const child = spawn("npx", ["next", "start", "-p", String(port)], {
      cwd: projectDir,
      env: sanitizedEnv,
      detached: process.platform !== "win32",
      stdio: ["ignore", "pipe", "pipe"],
    });
    attachStreamLogging(child, { jobId, stage: "STARTING_APPLICATION", onLog });

    if (onLog) onLog({ level: "info", stage: "STARTING_APPLICATION", message: `Started Next.js app (PID: ${child.pid}) on port ${port}` });

    return {
      childProcess: child,
      pid: child.pid,
      port,
      reachabilityUrl: `http://127.0.0.1:${port}`,
      entryPoint: "next start",
    };
  }
}

module.exports = NextJsAdapter;
