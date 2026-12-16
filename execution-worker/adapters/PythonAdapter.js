// =============================================
//   HackHub AI Execution Worker — Python Adapter
// =============================================
const fs = require("fs").promises;
const path = require("path");
const { spawn } = require("child_process");
const BaseAdapter = require("./BaseAdapter");
const { runCommand, attachStreamLogging } = require("../security/processManager");
const { getSanitizedEnv } = require("../security/envSanitizer");

class PythonAdapter extends BaseAdapter {
  constructor() {
    super("PythonAdapter", "Python", "Python/FastAPI/Flask/Django");
    this.venvPython = null;
  }

  _getPythonBin() {
    return this.venvPython || "python3";
  }

  async detect(projectDir) {
    try {
      const files = await fs.readdir(projectDir);
      return (
        files.includes("requirements.txt") ||
        files.includes("pyproject.toml") ||
        files.includes("setup.py") ||
        files.includes("manage.py") ||
        files.some((f) => f.endsWith(".py"))
      );
    } catch (e) {
      return false;
    }
  }

  async install(projectDir, options = {}) {
    const { onLog, jobId, sandboxEnv = {} } = options;
    const files = await fs.readdir(projectDir);

    const hasReqs = files.includes("requirements.txt");
    const hasPyproject = files.includes("pyproject.toml") || files.includes("setup.py");
    if (!hasReqs && !hasPyproject) {
      return { exitCode: 0, durationMs: 0, output: "No Python dependency manifest found.", errors: [] };
    }

    // Create an isolated sandbox virtualenv so student deps never mutate host Python
    const venvDir = path.join(projectDir, ".venv_sandbox");
    const venvRes = await runCommand("python3", ["-m", "venv", venvDir], {
      cwd: projectDir,
      timeoutMs: 30000,
      jobId,
      stage: "INSTALLING_DEPENDENCIES",
      env: sandboxEnv,
    });

    if (venvRes.exitCode === 0) {
      this.venvPython = path.join(venvDir, process.platform === "win32" ? "Scripts" : "bin", "python");
      if (onLog) onLog({ level: "info", stage: "INSTALLING_DEPENDENCIES", message: "Created isolated Python virtualenv (.venv_sandbox)" });
    }

    const pyBin = this._getPythonBin();
    let installArgs = [];
    if (hasReqs) {
      const reqContent = await fs.readFile(path.join(projectDir, "requirements.txt"), "utf-8").catch(() => "");
      const nonCommentLines = reqContent.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
      if (nonCommentLines.length === 0) {
        return { exitCode: 0, durationMs: 0, output: "requirements.txt has no active packages.", errors: [] };
      }
      installArgs = ["-m", "pip", "install", "-r", "requirements.txt", "--no-cache-dir"];
    } else {
      installArgs = ["-m", "pip", "install", "-e", ".", "--no-cache-dir"];
    }

    if (onLog) {
      onLog({ level: "info", stage: "INSTALLING_DEPENDENCIES", message: `Running: ${pyBin} ${installArgs.join(" ")}` });
    }

    const res = await runCommand(pyBin, installArgs, {
      cwd: projectDir,
      timeoutMs: 120000,
      jobId,
      onLog,
      stage: "INSTALLING_DEPENDENCIES",
      env: sandboxEnv,
    });

    return {
      exitCode: res.exitCode,
      durationMs: res.durationMs,
      packageManager: "pip",
      output: res.stdout || res.stderr,
      errors: res.exitCode !== 0 ? [res.stderr || res.stdout || "pip install failed"] : [],
    };
  }

  async build(projectDir, options = {}) {
    const { onLog, jobId, sandboxEnv = {} } = options;
    if (onLog) onLog({ level: "info", stage: "BUILDING", message: "Running: python3 -m compileall ." });

    const res = await runCommand(this._getPythonBin(), ["-m", "compileall", "-q", "."], {
      cwd: projectDir,
      timeoutMs: 30000,
      jobId,
      onLog,
      stage: "BUILDING",
      env: sandboxEnv,
    });

    const isSuccess = res.exitCode === 0;
    return {
      status: isSuccess ? "passed" : "failed",
      command: "python3 -m compileall .",
      durationMs: res.durationMs,
      exitCode: res.exitCode,
      outputSummary: isSuccess ? "Python bytecode compilation passed." : "Python syntax errors encountered.",
      errors: isSuccess ? [] : [res.stderr || res.stdout || "Python syntax error"],
      warnings: [],
    };
  }

  async test(projectDir, options = {}) {
    const { onLog, jobId, sandboxEnv = {} } = options;
    const files = await fs.readdir(projectDir);

    const hasTests = files.some((f) => f.startsWith("test") && f.endsWith(".py")) || files.includes("tests") || files.includes("test");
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

    const pyBin = this._getPythonBin();
    // Try pytest inside venv/system first; fall back to python3 -m unittest cleanly if pytest isn't installed
    const pytestProbe = await runCommand(pyBin, ["-m", "pytest", "--version"], {
      cwd: projectDir,
      timeoutMs: 5000,
      env: sandboxEnv,
    });

    const usePytest = pytestProbe.exitCode === 0;
    const cmdArgs = usePytest ? ["-m", "pytest", "-q"] : ["-m", "unittest", "discover", "-v"];
    const framework = usePytest ? "pytest" : "unittest";

    if (onLog) onLog({ level: "info", stage: "RUNNING_TESTS", message: `Running: ${pyBin} ${cmdArgs.join(" ")}` });
    const res = await runCommand(pyBin, cmdArgs, {
      cwd: projectDir,
      timeoutMs: 60000,
      jobId,
      onLog,
      stage: "RUNNING_TESTS",
      env: sandboxEnv,
    });

    const output = `${res.stdout}\n${res.stderr}`;
    let total = 0;
    let passed = 0;
    let failed = 0;
    let skipped = 0;

    if (usePytest) {
      const passMatch = output.match(/(\d+)\s+passed/i);
      const failMatch = output.match(/(\d+)\s+(?:failed|error)/i);
      const skipMatch = output.match(/(\d+)\s+skipped/i);
      if (passMatch) passed = parseInt(passMatch[1], 10);
      if (failMatch) failed = parseInt(failMatch[1], 10);
      if (skipMatch) skipped = parseInt(skipMatch[1], 10);
      total = passed + failed + skipped;
      if (output.toLowerCase().includes("no tests ran")) {
        return {
          status: "no_tests_found",
          framework: "pytest",
          command: "pytest -q",
          totalTests: 0,
          passedTests: 0,
          failedTests: 0,
          skippedTests: 0,
          durationMs: res.durationMs,
          exitCode: res.exitCode,
          failures: [],
        };
      }
    } else {
      const ranMatch = output.match(/Ran\s+(\d+)\s+test/i);
      if (ranMatch) {
        total = parseInt(ranMatch[1], 10);
        const failMatch = output.match(/FAILED\s*\(([^)]+)\)/i);
        if (failMatch) {
          const fNum = failMatch[1].match(/failures=(\d+)/i);
          const eNum = failMatch[1].match(/errors=(\d+)/i);
          failed = (fNum ? parseInt(fNum[1], 10) : 0) + (eNum ? parseInt(eNum[1], 10) : 0);
          passed = Math.max(0, total - failed);
        } else if (res.exitCode === 0 && total > 0) {
          passed = total;
        }
      }
    }

    if (total === 0 && res.exitCode === 0 && !output.includes("NO tests")) {
      passed = 1;
      total = 1;
    }

    return {
      status: res.exitCode === 0 && failed === 0 ? "passed" : "failed",
      framework,
      command: `${usePytest ? "pytest -q" : "python3 -m unittest discover"}`,
      totalTests: total,
      passedTests: passed,
      failedTests: failed,
      skippedTests: skipped,
      durationMs: res.durationMs,
      exitCode: res.exitCode,
      failures: res.exitCode !== 0 || failed > 0
        ? [{ name: `${framework} Suite`, message: output.slice(-800), location: "tests" }]
        : [],
    };
  }

  async start(projectDir, port, options = {}) {
    const { onLog, jobId, sandboxEnv = {} } = options;
    const sanitizedEnv = getSanitizedEnv({ ...sandboxEnv, PORT: port });
    const files = await fs.readdir(projectDir);
    const pyBin = this._getPythonBin();

    let cmd = pyBin;
    let args = [];

    if (files.includes("main.py")) {
      const content = await fs.readFile(path.join(projectDir, "main.py"), "utf-8");
      if (content.includes("FastAPI(") || content.includes("from fastapi import")) {
        args = ["-m", "uvicorn", "main:app", "--host", "127.0.0.1", "--port", String(port)];
      } else {
        args = ["main.py"];
      }
    } else if (files.includes("app.py")) {
      const content = await fs.readFile(path.join(projectDir, "app.py"), "utf-8");
      if (content.includes("FastAPI(") || content.includes("from fastapi import")) {
        args = ["-m", "uvicorn", "app:app", "--host", "127.0.0.1", "--port", String(port)];
      } else {
        args = ["app.py"];
      }
    } else if (files.includes("manage.py")) {
      args = ["manage.py", "runserver", `127.0.0.1:${port}`, "--noreload"];
    } else {
      return null;
    }

    const child = spawn(cmd, args, {
      cwd: projectDir,
      env: sanitizedEnv,
      detached: process.platform !== "win32",
      stdio: ["ignore", "pipe", "pipe"],
    });
    attachStreamLogging(child, { jobId, stage: "STARTING_APPLICATION", onLog });

    if (onLog) {
      onLog({ level: "info", stage: "STARTING_APPLICATION", message: `Started Python application (${path.basename(cmd)} ${args.join(" ")}, PID: ${child.pid}) on port ${port}` });
    }

    return {
      childProcess: child,
      pid: child.pid,
      port,
      reachabilityUrl: `http://127.0.0.1:${port}`,
      entryPoint: args.join(" "),
    };
  }
}

module.exports = PythonAdapter;
