// =============================================
//   HackHub AI Execution Worker — Python Adapter
// =============================================
const fs = require("fs").promises;
const path = require("path");
const BaseAdapter = require("./BaseAdapter");
const { runCommand, spawnLongRunning } = require("../security/processManager");
const { validatePythonConfigs } = require("../security/packageManifestValidator");
const { extractDeclarativePyprojectDeps, classifyInstallFailure } = require("../services/dependencyResolver");
const {
  buildCacheKey,
  hydrateFromCache,
  storeInCache,
  getMaxCacheableEntryBytes,
  isCacheEnabled,
} = require("../services/dependencyCache");
const {
  inspectManifestFootprint,
  planExecutionResources,
  readRequirementFileText,
} = require("../services/resourcePlanner");

class PythonAdapter extends BaseAdapter {
  constructor() {
    super("PythonAdapter", "Python", "Python/FastAPI/Flask/Django");
    this.venvPython = null;
  }

  _getPythonBin() {
    return this.venvPython || "python3";
  }

  async _findEntrypoint(projectDir) {
    const candidates = [
      "manage.py",
      "main.py",
      "app.py",
      "server.py",
      "wsgi.py",
      "run.py",
      "src/main.py",
      "src/app.py",
    ];
    let rootReal;
    try {
      rootReal = await fs.realpath(projectDir);
    } catch (_) {
      return null;
    }

    for (const rel of candidates) {
      const full = path.join(projectDir, rel);
      try {
        const st = await fs.lstat(full);
        if (st.isSymbolicLink() || !st.isFile()) continue;
        // Also ensure parent dir (e.g. src/) is not a symlink escaping projectDir
        const parentRel = path.dirname(rel);
        if (parentRel && parentRel !== ".") {
          const parentSt = await fs.lstat(path.join(projectDir, parentRel));
          if (parentSt.isSymbolicLink() || !parentSt.isDirectory()) continue;
        }
        const real = await fs.realpath(full);
        if (real === rootReal || !real.startsWith(rootReal + path.sep)) continue;
        return { relEntry: rel, fullPath: full };
      } catch (_) {}
    }
    return null;
  }

  async detect(projectDir) {
    try {
      const files = await fs.readdir(projectDir);
      if (
        files.includes("requirements.txt") ||
        files.includes("pyproject.toml") ||
        files.includes("setup.py") ||
        files.includes("manage.py") ||
        files.some((f) => f.endsWith(".py"))
      ) {
        return true;
      }
      if (files.includes("src")) {
        const srcDir = path.join(projectDir, "src");
        const st = await fs.lstat(srcDir).catch(() => null);
        if (st && !st.isSymbolicLink() && st.isDirectory()) {
          const srcFiles = await fs.readdir(srcDir).catch(() => []);
          if (srcFiles.some((f) => f.endsWith(".py"))) return true;
        }
      }
      return false;
    } catch (e) {
      return false;
    }
  }

  async install(projectDir, options = {}) {
    const { onLog, jobId, sandboxEnv = {} } = options;
    const files = await fs.readdir(projectDir);

    const hasReqs = files.includes("requirements.txt");
    const hasSetupPy = files.includes("setup.py");
    const hasPyprojectToml = files.includes("pyproject.toml");
    const hasPyproject = hasPyprojectToml || hasSetupPy;
    if (!hasReqs && !hasPyproject) {
      return { exitCode: 0, durationMs: 0, output: "No Python dependency manifest found.", errors: [] };
    }

    const pyConfigCheck = await validatePythonConfigs(projectDir);
    if (!pyConfigCheck.valid) {
      return {
        exitCode: 1,
        durationMs: 0,
        packageManager: "pip",
        detectedManifest: hasReqs ? "requirements.txt" : "pyproject.toml",
        output: "",
        environmentLimitation: pyConfigCheck.error,
        failureClassification: "malformed_manifest",
        errors: [pyConfigCheck.error],
      };
    }

    let declarativeDeps = null;
    if (!hasReqs && hasPyprojectToml && !hasSetupPy) {
      const tomlRaw = await readRequirementFileText(path.join(projectDir, "pyproject.toml"));
      const parsed = extractDeclarativePyprojectDeps(tomlRaw);
      if (parsed.ok) {
        declarativeDeps = parsed.deps;
      }
    }

    if (!hasReqs && !declarativeDeps && sandboxEnv?.__DOCKER_CONFIG__?.installNetwork) {
      const setupErr = "Refusing networked install for pyproject.toml/setup.py (arbitrary build hooks forbidden with network access).";
      return {
        exitCode: 1,
        durationMs: 0,
        packageManager: "pip",
        detectedManifest: hasSetupPy ? "setup.py" : "pyproject.toml",
        output: "",
        environmentLimitation: setupErr,
        failureClassification: "network_blocked",
        errors: [setupErr],
      };
    }

    // Defense-in-depth resource preflight before venv creation or pip downloads
    const repoIntel = options.repoIntel && typeof options.repoIntel === "object" ? options.repoIntel : {};
    const resourcePlan = await planExecutionResources(projectDir, repoIntel);
    if (!resourcePlan.feasible) {
      const limitMsg =
        resourcePlan.reason ||
        "Python dependencies exceed worker sandbox resource limits and cannot be installed.";
      if (onLog) {
        onLog({ level: "error", stage: "INSTALLING_DEPENDENCIES", message: limitMsg });
      }
      return {
        exitCode: 1,
        durationMs: 0,
        packageManager: "pip",
        detectedManifest: hasReqs ? "requirements.txt" : hasSetupPy ? "setup.py" : "pyproject.toml",
        output: limitMsg,
        failureClassification: "resource_limit_exceeded",
        errorCode: resourcePlan.errorCode || "RESOURCE_LIMIT_EXCEEDED",
        resourcePlan,
        errors: [limitMsg],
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

    const scratchTmp = sandboxEnv?.__DOCKER_CONFIG__?.scratchTmpDir || "";
    const isInstallNet = Boolean(sandboxEnv?.__DOCKER_CONFIG__?.installNetwork);

    const pyBin = this._getPythonBin();
    let installArgs = [];
    let manifestContentForKey = "";
    let detectedManifest = "requirements.txt";
    let targetReqRel = "requirements.txt";
    let shouldEvaluateCache = false;

    if (hasReqs || declarativeDeps) {
      shouldEvaluateCache = true;
      if (hasReqs) {
        manifestContentForKey = await readRequirementFileText(path.join(projectDir, "requirements.txt"));
        const logicalLines = manifestContentForKey.replace(/\\\r?\n/g, " ").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
        if (logicalLines.length === 0) {
          return { exitCode: 0, durationMs: 0, output: "requirements.txt has no active packages.", errors: [] };
        }
      } else {
        detectedManifest = "pyproject.toml";
        manifestContentForKey = `${declarativeDeps.join("\n")}\n`;
        const genReqPath = path.join(venvDir, "hh_requirements.txt");
        await fs.writeFile(genReqPath, manifestContentForKey, { mode: 0o660 });
        await fs.chmod(genReqPath, 0o660).catch(() => {});
        targetReqRel = ".venv_sandbox/hh_requirements.txt";
        if (onLog) {
          onLog({
            level: "info",
            stage: "INSTALLING_DEPENDENCIES",
            message: `Extracted ${declarativeDeps.length} declarative PEP 621 dependency specs from pyproject.toml (--only-binary=:all:).`,
          });
        }
      }
    } else if (process.env.ALLOW_SETUP_PY_INSTALL !== "true") {
      return {
        exitCode: 1,
        durationMs: 0,
        output: "",
        environmentLimitation: "pyproject.toml/setup.py installs require verified container isolation (ALLOW_SETUP_PY_INSTALL=true).",
        errors: ["Blocked arbitrary setup.py execution outside verified container sandbox."],
      };
    } else {
      detectedManifest = hasSetupPy ? "setup.py" : "pyproject.toml";
    }

    const maxCacheEntryBytes = getMaxCacheableEntryBytes();
    let estimatedArchiveBytes = 0;
    if (shouldEvaluateCache && manifestContentForKey) {
      const footprint = await inspectManifestFootprint(projectDir, {
        manifests: [detectedManifest === "pyproject.toml" ? "pyproject.toml" : "requirements.txt"],
      }).catch(() => null);
      estimatedArchiveBytes = Number(footprint?.estimatedArchiveMb || 0) * 1024 * 1024;
    }
    const oversizedForCache =
      !isCacheEnabled() ||
      (maxCacheEntryBytes > 0 && estimatedArchiveBytes > maxCacheEntryBytes);
    const usePipCache = Boolean(scratchTmp) && !oversizedForCache;
    const pipCacheArgs = usePipCache ? ["--cache-dir", "/var/cache/hh-job/pip"] : ["--no-cache-dir"];

    if (scratchTmp && oversizedForCache && isCacheEnabled() && onLog) {
      onLog({
        level: "info",
        stage: "INSTALLING_DEPENDENCIES",
        message: `Estimated Python wheels (~${Math.round(estimatedArchiveBytes / (1024 * 1024))} MB) exceed cache entry limit (${Math.round(maxCacheEntryBytes / (1024 * 1024))} MB); using --no-cache-dir to conserve scratch space.`,
      });
    }

    if (hasReqs || declarativeDeps) {
      installArgs = ["-m", "pip", "install", "-r", targetReqRel, ...pipCacheArgs, "--only-binary=:all:", "--index-url=https://pypi.org/simple"];
    } else {
      installArgs = ["-m", "pip", "install", "-e", ".", ...pipCacheArgs];
    }

    const isMockedRun = Boolean(options._spawn || options._execFile || sandboxEnv?.__DOCKER_CONFIG__?._spawn || sandboxEnv?.__DOCKER_CONFIG__?._execFile);
    let pipCacheKey = "";
    let pipCacheHit = false;
    if (!isMockedRun && usePipCache && manifestContentForKey && (isInstallNet || process.env.EXECUTION_DEPENDENCY_CACHE_OFFLINE_HYDRATION === "true")) {
      pipCacheKey = buildCacheKey({ ecosystem: "pip", lockfileContent: manifestContentForKey });
      const hydrated = await hydrateFromCache(pipCacheKey, path.join(scratchTmp, "pip")).catch(() => ({ hit: false }));
      if (hydrated.hit) {
        pipCacheHit = true;
        if (onLog) {
          onLog({
            level: "info",
            stage: "INSTALLING_DEPENDENCIES",
            message: `Hydrated content-addressed Python wheel cache (${Math.round(hydrated.bytes / 1024)} KB) for key ${pipCacheKey.slice(0, 16)}...`,
          });
        }
      }
    }

    if (onLog) {
      onLog({ level: "info", stage: "INSTALLING_DEPENDENCIES", message: `Running: ${pyBin} ${installArgs.join(" ")}` });
    }

    const res = await runCommand(pyBin, installArgs, {
      cwd: projectDir,
      timeoutMs: options.timeoutMs || 180000,
      jobId,
      onLog,
      stage: "INSTALLING_DEPENDENCIES",
      env: sandboxEnv,
      _spawn: options._spawn,
      _execFile: options._execFile,
    });

    if (!isMockedRun && res.exitCode === 0 && usePipCache && pipCacheKey && isInstallNet && !pipCacheHit && scratchTmp) {
      await storeInCache(pipCacheKey, path.join(scratchTmp, "pip")).catch(() => {});
    }

    const combinedErr = `${res.stderr || ""}\n${res.stdout || ""}`;
    const offlinePipErr =
      res.exitCode !== 0 &&
      /NewConnectionError|NameResolutionError|Temporary failure in name resolution|ConnectionError|Could not find a version/i.test(
        combinedErr
      ) &&
      Boolean(sandboxEnv?.__DOCKER_CONFIG__?.enabled && !sandboxEnv?.__DOCKER_CONFIG__?.installNetwork);
    const pipLimitation = offlinePipErr
      ? "PyPI package download blocked under strict --network=none sandbox isolation. Vendor wheels or enable EXECUTION_ALLOW_INSTALL_NETWORK=true for install stage."
      : "";

    return {
      exitCode: res.exitCode,
      durationMs: res.durationMs,
      packageManager: "pip",
      detectedManifest,
      installCommand: `${pyBin} ${installArgs.join(" ")}`,
      cacheHit: pipCacheHit,
      output: combinedErr.trim(),
      failureClassification: classifyInstallFailure({
        exitCode: res.exitCode,
        output: combinedErr,
        environmentLimitation: pipLimitation,
      }),
      ...(pipLimitation ? { environmentLimitation: pipLimitation } : {}),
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
    const entry = await this._findEntrypoint(projectDir);
    if (!entry) return null;

    const pyBin = this._getPythonBin();
    const modPath = entry.relEntry.replace(/\.py$/, "").replace(/\//g, ".");

    let reqText = "";
    try {
      const reqPath = path.join(projectDir, "requirements.txt");
      const reqStat = await fs.lstat(reqPath);
      if (!reqStat.isSymbolicLink() && reqStat.isFile()) {
        reqText = (await fs.readFile(reqPath, "utf-8")).toLowerCase();
      }
    } catch (_) {}

    const content = await fs.readFile(entry.fullPath, "utf-8").catch(() => "");
    let cmd = pyBin;
    let args = [];
    let extraRunEnv = {};

    if (entry.relEntry === "manage.py") {
      args = [entry.relEntry, "runserver", `127.0.0.1:${port}`, "--noreload"];
    } else if (
      /^\s*(?:import|from)\s+streamlit\b/m.test(content) ||
      (/(?:^|\n)\s*streamlit(?:[=<>!~\[]|\s|$)/im.test(reqText) && /\bst\./.test(content))
    ) {
      args = [
        "-m",
        "streamlit",
        "run",
        entry.relEntry,
        "--server.address=127.0.0.1",
        `--server.port=${port}`,
        "--server.headless=true",
        "--browser.gatherUsageStats=false",
      ];
    } else if (/^\s*(?:import|from)\s+gradio\b/m.test(content) || /\.launch\s*\(/.test(content)) {
      extraRunEnv = { GRADIO_SERVER_NAME: "127.0.0.1", GRADIO_SERVER_PORT: String(port) };
      args = [entry.relEntry];
    } else if (/^\s*(?:import|from)\s+dash\b/m.test(content) || /\bDash\s*\(/.test(content)) {
      args = [entry.relEntry];
    } else if (content.includes("FastAPI(") || /\bfrom\s+fastapi\s+import\b/.test(content)) {
      const varMatch = content.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*FastAPI\s*\(/m);
      const varName = varMatch ? varMatch[1] : "app";
      args = ["-m", "uvicorn", `${modPath}:${varName}`, "--host", "127.0.0.1", "--port", String(port)];
    } else if (
      (content.includes("Flask(") || /\bfrom\s+flask\s+import\b/.test(content)) &&
      !/os\.(?:environ|getenv)[^#\n]*\bPORT\b/.test(content)
    ) {
      const flaskVarMatch = content.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*Flask\s*\(/m);
      const flaskTarget = flaskVarMatch ? `${modPath}:${flaskVarMatch[1]}` : modPath;
      args = ["-m", "flask", "--app", flaskTarget, "run", "--host", "127.0.0.1", "--port", String(port), "--no-reload"];
    } else {
      args = [entry.relEntry];
    }

    const proc = spawnLongRunning(cmd, args, {
      cwd: projectDir,
      env: { ...sandboxEnv, ...extraRunEnv, PORT: port },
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
