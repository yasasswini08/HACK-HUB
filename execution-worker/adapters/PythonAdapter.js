// =============================================
//   HackHub AI Execution Worker — Python Adapter
// =============================================
const fs = require("fs").promises;
const path = require("path");
const BaseAdapter = require("./BaseAdapter");
const { runCommand, spawnLongRunning } = require("../security/processManager");
const { validatePythonConfigs } = require("../security/packageManifestValidator");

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

    const pyConfigCheck = await validatePythonConfigs(projectDir);
    if (!pyConfigCheck.valid) {
      return {
        exitCode: 1,
        durationMs: 0,
        packageManager: "pip",
        output: "",
        environmentLimitation: pyConfigCheck.error,
        errors: [pyConfigCheck.error],
      };
    }

    if (!hasReqs && sandboxEnv?.__DOCKER_CONFIG__?.installNetwork) {
      const setupErr = "Refusing networked install for pyproject.toml/setup.py (arbitrary build hooks forbidden with network access).";
      return {
        exitCode: 1,
        durationMs: 0,
        packageManager: "pip",
        output: "",
        environmentLimitation: setupErr,
        errors: [setupErr],
      };
    }

    // Create an isolated sandbox virtualenv so student deps never mutate host Python
    const venvDir = path.join(projectDir, ".venv_sandbox");
    const venvRes = await runCommand("python3", ["-m", "venv", venvDir], {
      cwd: projectDir,
      timeoutMs: 30000,
      jobId,
      stage: "INSTALLING_DEPENDENCIES",
      env: sandboxEnv,
      _spawn: options._spawn,
      _execFile: options._execFile,
    });

    if (venvRes.exitCode !== 0) {
      // NEVER fall back to host Python — prevents mutating host environment with untrusted packages!
      return {
        exitCode: 1,
        durationMs: venvRes.durationMs || 0,
        output: venvRes.stderr || venvRes.stdout || "",
        environmentLimitation: "Isolated Python virtual environment (python3 -m venv) could not be created; refusing to install packages into host Python.",
        errors: [venvRes.stderr || "venv creation failed"],
      };
    }
    this.venvPython = path.join(venvDir, process.platform === "win32" ? "Scripts" : "bin", "python");
    if (onLog) onLog({ level: "info", stage: "INSTALLING_DEPENDENCIES", message: "Created isolated Python virtualenv (.venv_sandbox)" });

    const pyBin = this._getPythonBin();
    let installArgs = [];
    if (hasReqs) {
      const reqContent = await fs.readFile(path.join(projectDir, "requirements.txt"), "utf-8").catch(() => "");
      const logicalLines = reqContent.replace(/\\\r?\n/g, " ").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
      if (logicalLines.length === 0) {
        return { exitCode: 0, durationMs: 0, output: "requirements.txt has no active packages.", errors: [] };
      }
      installArgs = ["-m", "pip", "install", "-r", "requirements.txt", "--no-cache-dir", "--only-binary=:all:", "--index-url=https://pypi.org/simple"];
    } else if (process.env.ALLOW_SETUP_PY_INSTALL === "true") {
      installArgs = ["-m", "pip", "install", "-e", ".", "--no-cache-dir"];
    } else {
      return {
        exitCode: 1,
        durationMs: 0,
        output: "",
        environmentLimitation: "pyproject.toml/setup.py installs require verified container isolation (ALLOW_SETUP_PY_INSTALL=true).",
        errors: ["Blocked arbitrary setup.py execution outside verified container sandbox."],
      };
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
      _spawn: options._spawn,
      _execFile: options._execFile,
    });

    const combinedErr = `${res.stderr || ""}\n${res.stdout || ""}`;
    const offlinePipErr =
      res.exitCode !== 0 &&
      /NewConnectionError|NameResolutionError|Temporary failure in name resolution|ConnectionError|Could not find a version/i.test(
        combinedErr
      ) &&
      Boolean(sandboxEnv?.__DOCKER_CONFIG__?.enabled && !sandboxEnv?.__DOCKER_CONFIG__?.installNetwork);

    return {
      exitCode: res.exitCode,
      durationMs: res.durationMs,
      packageManager: "pip",
      output: res.stdout || res.stderr,
      ...(offlinePipErr
        ? {
            environmentLimitation:
              "PyPI package download blocked under strict --network=none sandbox isolation. Vendor wheels or enable EXECUTION_ALLOW_INSTALL_NETWORK=true for install stage.",
          }
        : {}),
      errors: res.exitCode !== 0 ? [res.stderr || res.stdout || "pip install failed"] : [],
    };
  }

  async build(projectDir, options = {}) {
    const { onLog, jobId, sandboxEnv = {} } = options;
    if (onLog) onLog({ level: "info", stage: "BUILDING", message: "Running: python3 -m compileall -x .venv_sandbox ." });

    const res = await runCommand(this._getPythonBin(), ["-m", "compileall", "-q", "-x", "[\\\\/]\\.venv_sandbox([\\\\/]|$)", "."], {
      cwd: projectDir,
      timeoutMs: 30000,
      jobId,
      onLog,
      stage: "BUILDING",
      env: sandboxEnv,
      _spawn: options._spawn,
      _execFile: options._execFile,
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

  async _hasPythonTests(projectDir, depth = 0) {
    if (depth > 4) return false;
    let entries = [];
    try {
      entries = await fs.readdir(projectDir, { withFileTypes: true });
    } catch {
      return false;
    }
    for (const e of entries) {
      if (e.name === ".venv_sandbox" || e.name === "node_modules" || e.name === ".git" || e.name === "__pycache__") continue;
      if (e.isFile() && (/^test_.*\.py$/i.test(e.name) || /_test\.py$/i.test(e.name))) return true;
      if (e.isDirectory() && (e.name === "tests" || e.name === "test" || await this._hasPythonTests(path.join(projectDir, e.name), depth + 1))) {
        return true;
      }
    }
    return false;
  }

  async test(projectDir, options = {}) {
    const { onLog, jobId, sandboxEnv = {} } = options;
    const hasTests = await this._hasPythonTests(projectDir, 0);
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
      _spawn: options._spawn,
      _execFile: options._execFile,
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
      _spawn: options._spawn,
      _execFile: options._execFile,
    });

    const output = `${res.stdout}\n${res.stderr}`;
    let total = 0;
    let passed = 0;
    let failed = 0;
    let skipped = 0;

    if (usePytest) {
      const passMatch = output.match(/(\d+)\s+passed/i);
      const failMatch = output.match(/(\d+)\s+failed/i);
      const errMatch = output.match(/(\d+)\s+errors?/i);
      const skipMatch = output.match(/(\d+)\s+skipped/i);
      if (passMatch) passed = parseInt(passMatch[1], 10);
      failed = (failMatch ? parseInt(failMatch[1], 10) : 0) + (errMatch ? parseInt(errMatch[1], 10) : 0);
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

    if (total === 0 && res.exitCode === 0) {
      return {
        status: "no_tests_found",
        framework,
        command: `${pyBin} ${cmdArgs.join(" ")}`,
        totalTests: 0,
        passedTests: 0,
        failedTests: 0,
        skippedTests: 0,
        durationMs: res.durationMs,
        exitCode: res.exitCode,
        failures: [],
      };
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

    const proc = spawnLongRunning(cmd, args, {
      cwd: projectDir,
      env: { ...sandboxEnv, PORT: port },
      jobId,
      onLog,
      stage: "STARTING_APPLICATION",
      timeoutMs: options.timeoutMs || 120000,
      _spawn: options._spawn,
      _execFile: options._execFile,
    });

    if (onLog) {
      onLog({ level: "info", stage: "STARTING_APPLICATION", message: `Started Python application (${path.basename(cmd)} ${args.join(" ")}, PID: ${proc.pid}) on port ${port}` });
    }

    return {
      ...proc,
      port,
      reachabilityUrl: `http://127.0.0.1:${port}`,
      entryPoint: args.join(" "),
    };
  }
}

module.exports = PythonAdapter;
