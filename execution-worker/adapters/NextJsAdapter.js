// =============================================
//   HackHub AI Execution Worker — Next.js Adapter
// =============================================
const fs = require("fs").promises;
const path = require("path");
const { spawn } = require("child_process");
const BaseAdapter = require("./BaseAdapter");
const { runCommand } = require("../security/processManager");
const { getSanitizedEnv } = require("../security/envSanitizer");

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
    const { onLog, jobId } = options;
    if (onLog) onLog({ level: "info", stage: "INSTALLING_DEPENDENCIES", message: "Running: npm install --ignore-scripts --no-audit" });

    const res = await runCommand("npm", ["install", "--ignore-scripts", "--no-audit", "--no-fund"], {
      cwd: projectDir,
      timeoutMs: 120000,
      jobId,
      onLog,
      stage: "INSTALLING_DEPENDENCIES",
    });

    return {
      exitCode: res.exitCode,
      durationMs: res.durationMs,
      output: res.stdout || res.stderr,
      errors: res.exitCode !== 0 ? [res.stderr || "npm install failed"] : [],
    };
  }

  async build(projectDir, options = {}) {
    const { onLog, jobId } = options;
    if (onLog) onLog({ level: "info", stage: "BUILDING", message: "Running: npx next build" });

    const res = await runCommand("npx", ["next", "build"], {
      cwd: projectDir,
      timeoutMs: 120000,
      jobId,
      onLog,
      stage: "BUILDING",
    });

    const isSuccess = res.exitCode === 0;
    return {
      status: isSuccess ? "passed" : "failed",
      command: "npx next build",
      durationMs: res.durationMs,
      exitCode: res.exitCode,
      outputSummary: isSuccess ? "Next.js build succeeded." : "Next.js build failed.",
      errors: isSuccess ? [] : [res.stderr || "Next.js build failed"],
      warnings: [],
    };
  }

  async test(projectDir, options = {}) {
    const { onLog, jobId } = options;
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
      });

      return {
        status: res.exitCode === 0 ? "passed" : "failed",
        framework: "jest/playwright",
        command: "npm test",
        totalTests: res.exitCode === 0 ? 1 : 0,
        passedTests: res.exitCode === 0 ? 1 : 0,
        failedTests: res.exitCode === 0 ? 0 : 1,
        skippedTests: 0,
        durationMs: res.durationMs,
        exitCode: res.exitCode,
        failures: res.exitCode !== 0 ? [{ name: "Next.js Test Suite", message: res.stderr.slice(0, 500), location: "test" }] : [],
      };
    } catch (e) {
      return { status: "no_tests_found", framework: "none", command: "", totalTests: 0, passedTests: 0, failedTests: 0, skippedTests: 0, durationMs: 0, exitCode: 0, failures: [] };
    }
  }

  async start(projectDir, port, options = {}) {
    const { onLog } = options;
    const sanitizedEnv = getSanitizedEnv({ PORT: port });

    const child = spawn("npx", ["next", "start", "-p", String(port)], {
      cwd: projectDir,
      env: sanitizedEnv,
      detached: process.platform !== "win32",
      stdio: ["ignore", "pipe", "pipe"],
    });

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
