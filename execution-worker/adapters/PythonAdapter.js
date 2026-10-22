// =============================================
//   HackHub AI Execution Worker — Python Adapter
// =============================================
const fs = require("fs").promises;
const path = require("path");
const { spawn } = require("child_process");
const BaseAdapter = require("./BaseAdapter");
const { runCommand } = require("../security/processManager");
const { getSanitizedEnv } = require("../security/envSanitizer");

class PythonAdapter extends BaseAdapter {
  constructor() {
    super("PythonAdapter", "Python", "Python/FastAPI/Flask");
  }

  async detect(projectDir) {
    try {
      const files = await fs.readdir(projectDir);
      return (
        files.includes("requirements.txt") ||
        files.includes("pyproject.toml") ||
        files.includes("setup.py") ||
        files.some((f) => f.endsWith(".py"))
      );
    } catch (e) {
      return false;
    }
  }

  async install(projectDir, options = {}) {
    const { onLog, jobId } = options;
    const files = await fs.readdir(projectDir);

    if (files.includes("requirements.txt")) {
      if (onLog) onLog({ level: "info", stage: "INSTALLING_DEPENDENCIES", message: "Running: pip install -r requirements.txt" });
      const res = await runCommand("python3", ["-m", "pip", "install", "-r", "requirements.txt", "--no-cache-dir"], {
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
        errors: res.exitCode !== 0 ? [res.stderr || "pip install failed"] : [],
      };
    }

    return { exitCode: 0, durationMs: 0, output: "No requirements.txt found.", errors: [] };
  }

  async build(projectDir, options = {}) {
    const { onLog, jobId } = options;
    if (onLog) onLog({ level: "info", stage: "BUILDING", message: "Running: python3 -m compileall ." });

    const res = await runCommand("python3", ["-m", "compileall", "-q", "."], {
      cwd: projectDir,
      timeoutMs: 30000,
      jobId,
      onLog,
      stage: "BUILDING",
    });

    const isSuccess = res.exitCode === 0;
    return {
      status: isSuccess ? "passed" : "failed",
      command: "python3 -m compileall .",
      durationMs: res.durationMs,
      exitCode: res.exitCode,
      outputSummary: isSuccess ? "Python syntax compilation passed." : "Compilation errors encountered.",
      errors: isSuccess ? [] : [res.stderr || "Python syntax error"],
      warnings: [],
    };
  }

  async test(projectDir, options = {}) {
    const { onLog, jobId } = options;
    const files = await fs.readdir(projectDir);

    const hasTests = files.some((f) => f.startsWith("test") || f.includes("test")) || files.includes("tests");
    if (!hasTests) {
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

    if (onLog) onLog({ level: "info", stage: "RUNNING_TESTS", message: "Running: pytest" });
    const res = await runCommand("pytest", ["-q"], {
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
      framework: "pytest",
      command: "pytest -q",
      totalTests: total,
      passedTests: passed,
      failedTests: failed,
      skippedTests: 0,
      durationMs: res.durationMs,
      exitCode: res.exitCode,
      failures: failed > 0 ? [{ name: "Pytest Suite", message: res.stderr.slice(0, 500), location: "tests" }] : [],
    };
  }

  async start(projectDir, port, options = {}) {
    const { onLog } = options;
    const sanitizedEnv = getSanitizedEnv({ PORT: port });
    const files = await fs.readdir(projectDir);

    let cmd = "python3";
    let args = ["app.py"];

    if (files.includes("main.py")) {
      const content = await fs.readFile(path.join(projectDir, "main.py"), "utf-8");
      if (content.includes("FastAPI(") || content.includes("from fastapi import")) {
        cmd = "uvicorn";
        args = ["main:app", "--host", "127.0.0.1", "--port", String(port)];
      } else {
        args = ["main.py"];
      }
    } else if (files.includes("app.py")) {
      args = ["app.py"];
    } else {
      return null;
    }

    const child = spawn(cmd, args, {
      cwd: projectDir,
      env: sanitizedEnv,
      detached: process.platform !== "win32",
      stdio: ["ignore", "pipe", "pipe"],
    });

    if (onLog) onLog({ level: "info", stage: "STARTING_APPLICATION", message: `Started Python application (${cmd} ${args.join(" ")}, PID: ${child.pid}) on port ${port}` });

    return {
      childProcess: child,
      pid: child.pid,
      port,
      reachabilityUrl: `http://127.0.0.1:${port}`,
      entryPoint: args[0],
    };
  }
}

module.exports = PythonAdapter;
