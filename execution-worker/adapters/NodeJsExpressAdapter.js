// =============================================
//   HackHub AI Execution Worker — NodeJs Express Adapter
// =============================================
const fs = require("fs").promises;
const path = require("path");
const { spawn } = require("child_process");
const BaseAdapter = require("./BaseAdapter");
const { runCommand } = require("../security/processManager");
const { getSanitizedEnv } = require("../security/envSanitizer");

class NodeJsExpressAdapter extends BaseAdapter {
  constructor() {
    super("NodeJsExpressAdapter", "JavaScript/TypeScript", "Node.js/Express");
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

      if (allDeps.express || allDeps.koa || allDeps.fastify || allDeps["@nestjs/core"]) {
        return true;
      }

      // Check if entry point is server.js or app.js and not Vite
      const files = await fs.readdir(projectDir);
      return (files.includes("server.js") || files.includes("app.js")) && !allDeps.vite && !allDeps.next;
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
    try {
      const pkg = JSON.parse(await fs.readFile(path.join(projectDir, "package.json"), "utf-8"));
      if (!pkg.scripts || !pkg.scripts.build) {
        return {
          status: "not_applicable",
          command: "",
          durationMs: 0,
          exitCode: 0,
          outputSummary: "No build step required for Node.js Express server.",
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
      });

      const isSuccess = res.exitCode === 0;
      return {
        status: isSuccess ? "passed" : "failed",
        command: "npm run build",
        durationMs: res.durationMs,
        exitCode: res.exitCode,
        outputSummary: isSuccess ? "Build succeeded." : "Build failed.",
        errors: isSuccess ? [] : [res.stderr || "Build failed"],
        warnings: [],
      };
    } catch (e) {
      return { status: "not_applicable", command: "", durationMs: 0, exitCode: 0, outputSummary: e.message, errors: [], warnings: [] };
    }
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

      const output = `${res.stdout}\n${res.stderr}`;
      let total = 0;
      let passed = 0;
      let failed = 0;

      const passMatch = output.match(/(\d+)\s+passed/i);
      const failMatch = output.match(/(\d+)\s+failed/i);
      if (passMatch) passed = parseInt(passMatch[1], 10);
      if (failMatch) failed = parseInt(failMatch[1], 10);
      total = passed + failed;

      if (total === 0 && res.exitCode === 0) {
        passed = 1;
        total = 1;
      }

      return {
        status: res.exitCode === 0 && failed === 0 ? "passed" : "failed",
        framework: "jest/mocha",
        command: "npm test",
        totalTests: total,
        passedTests: passed,
        failedTests: failed,
        skippedTests: 0,
        durationMs: res.durationMs,
        exitCode: res.exitCode,
        failures: failed > 0 ? [{ name: "Test Suite", message: res.stderr.slice(0, 500), location: "test" }] : [],
      };
    } catch (e) {
      return { status: "unsupported", framework: "none", command: "", totalTests: 0, passedTests: 0, failedTests: 0, skippedTests: 0, durationMs: 0, exitCode: 1, failures: [] };
    }
  }

  async start(projectDir, port, options = {}) {
    const { onLog } = options;
    const sanitizedEnv = getSanitizedEnv({ PORT: port });

    // Determine entry point
    let entryFile = "server.js";
    try {
      const files = await fs.readdir(projectDir);
      if (files.includes("server.js")) entryFile = "server.js";
      else if (files.includes("index.js")) entryFile = "index.js";
      else if (files.includes("app.js")) entryFile = "app.js";
      else {
        const pkg = JSON.parse(await fs.readFile(path.join(projectDir, "package.json"), "utf-8"));
        if (pkg.main) entryFile = pkg.main;
      }
    } catch (e) {}

    const child = spawn("node", [entryFile], {
      cwd: projectDir,
      env: sanitizedEnv,
      detached: process.platform !== "win32",
      stdio: ["ignore", "pipe", "pipe"],
    });

    if (onLog) onLog({ level: "info", stage: "STARTING_APPLICATION", message: `Started Node.js process (node ${entryFile}, PID: ${child.pid}) on port ${port}` });

    return {
      childProcess: child,
      pid: child.pid,
      port,
      reachabilityUrl: `http://127.0.0.1:${port}`,
      entryPoint: entryFile,
    };
  }
}

module.exports = NodeJsExpressAdapter;
