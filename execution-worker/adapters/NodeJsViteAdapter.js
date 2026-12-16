// =============================================
//   HackHub AI Execution Worker — NodeJs Vite Adapter
// =============================================
const fs = require("fs").promises;
const path = require("path");
const { spawn } = require("child_process");
const BaseAdapter = require("./BaseAdapter");
const { runCommand, attachStreamLogging } = require("../security/processManager");
const { getSanitizedEnv } = require("../security/envSanitizer");
const { runNodeInstall, parseNodeTestMetrics } = require("./nodePackageHelper");

class NodeJsViteAdapter extends BaseAdapter {
  constructor() {
    super("NodeJsViteAdapter", "JavaScript/TypeScript", "React/Vite");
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

      if (allDeps.vite || allDeps["@vitejs/plugin-react"] || allDeps["@vitejs/plugin-vue"]) {
        return true;
      }

      // Check for vite.config files
      const files = await fs.readdir(projectDir);
      return files.some((f) => f.startsWith("vite.config."));
    } catch (e) {
      return false;
    }
  }

  async install(projectDir, options = {}) {
    return await runNodeInstall(projectDir, options);
  }

  async build(projectDir, options = {}) {
    const { onLog, jobId, sandboxEnv = {} } = options;
    const pkg = JSON.parse(await fs.readFile(path.join(projectDir, "package.json"), "utf-8"));

    if (!pkg.scripts || !pkg.scripts.build) {
      return {
        status: "skipped",
        command: "npm run build (none defined)",
        durationMs: 0,
        exitCode: 0,
        outputSummary: "No 'build' script found in package.json. Skipping build step.",
        errors: [],
        warnings: [],
      };
    }

    if (onLog) onLog({ level: "info", stage: "BUILDING", message: "Running: npm run build" });

    const res = await runCommand("npm", ["run", "build"], {
      cwd: projectDir,
      timeoutMs: 90000,
      jobId,
      onLog,
      stage: "BUILDING",
      env: sandboxEnv,
    });

    const isSuccess = res.exitCode === 0;
    return {
      status: isSuccess ? "passed" : "failed",
      command: "npm run build",
      durationMs: res.durationMs,
      exitCode: res.exitCode,
      outputSummary: isSuccess
        ? `Vite build completed successfully in ${(res.durationMs / 1000).toFixed(1)}s`
        : `Vite build failed with exit code ${res.exitCode}`,
      errors: isSuccess ? [] : [res.stderr || res.stdout || "Build failed"],
      warnings: [],
    };
  }

  async test(projectDir, options = {}) {
    const { onLog, jobId, sandboxEnv = {} } = options;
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

    const res = await runCommand("npm", ["test", "--", "--run", "--reporter=verbose"], {
      cwd: projectDir,
      timeoutMs: 60000,
      jobId,
      onLog,
      stage: "RUNNING_TESTS",
      env: sandboxEnv,
    });

    const parsed = parseNodeTestMetrics(`${res.stdout}\n${res.stderr}`, res.exitCode, "vitest/jest");
    return {
      ...parsed,
      command: "npm test",
      durationMs: res.durationMs,
    };
  }

  async start(projectDir, port, options = {}) {
    const { onLog, jobId, sandboxEnv = {} } = options;
    const sanitizedEnv = getSanitizedEnv({ ...sandboxEnv, PORT: port });

    const child = spawn("npx", ["vite", "preview", "--port", String(port), "--host", "127.0.0.1"], {
      cwd: projectDir,
      env: sanitizedEnv,
      detached: process.platform !== "win32",
      stdio: ["ignore", "pipe", "pipe"],
    });
    attachStreamLogging(child, { jobId, stage: "STARTING_APPLICATION", onLog });

    if (onLog) onLog({ level: "info", stage: "STARTING_APPLICATION", message: `Started Vite preview process (PID: ${child.pid}) on port ${port}` });

    return {
      childProcess: child,
      pid: child.pid,
      port,
      reachabilityUrl: `http://127.0.0.1:${port}`,
      entryPoint: "vite preview",
    };
  }
}

module.exports = NodeJsViteAdapter;
