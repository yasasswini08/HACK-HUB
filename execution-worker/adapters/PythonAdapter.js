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
const { resolveWorkerPoolType } = require("../services/workerCapabilities");

const SCIENTIFIC_VENV_PROBE_SCRIPT = [
  "import importlib.metadata as m, json, os, site, sys",
  "venv='/opt/hackhub-sci-venv'",
  "exists=os.path.isdir(venv)",
  "sp=[p for p in (site.getsitepackages() if hasattr(site,'getsitepackages') else []) if venv in p]",
  "pyver=f'{sys.version_info.major}.{sys.version_info.minor}'",
  "pkgs={}",
  "if exists:",
  "  for d in m.distributions():",
  "    n=d.metadata.get('Name')",
  "    if n: pkgs[n.lower().replace('_','-')]=d.version",
  "print(json.dumps({'available': bool(exists and pkgs), 'venvDir': venv, 'sitePackages': sp[0] if sp else f'{venv}/lib/python{pyver}/site-packages', 'pyVer': pyver, 'packages': pkgs}))",
].join("\n");

function parsePep440Parts(ver) {
  const m = String(ver || "").trim().match(/^(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?/);
  if (!m) return null;
  return [Number(m[1] || 0), Number(m[2] || 0), Number(m[3] || 0), Number(m[4] || 0)];
}

function comparePep440Base(a, b) {
  const pa = parsePep440Parts(a);
  const pb = parsePep440Parts(b);
  if (!pa || !pb) return null;
  for (let i = 0; i < 4; i++) {
    if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  }
  return 0;
}

function evaluatePep440Clause(installedVer, op, reqVer) {
  const iv = String(installedVer || "").trim();
  const rv = String(reqVer || "").trim();
  if (!iv || !rv) return false;
  if (op === "===" || op === "==") {
    if (rv.endsWith(".*")) return iv.startsWith(rv.slice(0, -1));
    return iv === rv || comparePep440Base(iv, rv) === 0;
  }
  if (op === "!=") {
    if (rv.endsWith(".*")) return !iv.startsWith(rv.slice(0, -1));
    return iv !== rv && comparePep440Base(iv, rv) !== 0;
  }
  const cmp = comparePep440Base(iv, rv);
  if (cmp === null) return false;
  if (op === ">=") return cmp >= 0;
  if (op === "<=") return cmp <= 0;
  if (op === ">") return cmp > 0;
  if (op === "<") return cmp < 0;
  if (op === "~=") {
    const reqParts = rv.split(".").map((x) => Number(x));
    if (reqParts.some((n) => !Number.isFinite(n))) return false;
    const upper = reqParts.length >= 2
      ? [...reqParts.slice(0, -2), reqParts[reqParts.length - 2] + 1, 0, 0].slice(0, 4)
      : [reqParts[0] + 1, 0, 0, 0];
    const instParts = parsePep440Parts(iv);
    if (!instParts) return false;
    const lowerCmp = comparePep440Base(iv, rv);
    let upperCmp = 0;
    for (let i = 0; i < 4; i++) {
      const uv = upper[i] || 0;
      if (instParts[i] !== uv) {
        upperCmp = instParts[i] < uv ? -1 : 1;
        break;
      }
    }
    return lowerCmp >= 0 && upperCmp < 0;
  }
  return false;
}

function isSimpleReqSatisfiedByPreinstalled(rawLine, preinstalledMap) {
  const noComment = String(rawLine || "").split(/\s+#/)[0].trim();
  if (!noComment || noComment.startsWith("-")) return { status: "ignore" };
  if (noComment.includes(";") || noComment.includes("[") || noComment.includes("@") || noComment.includes("--hash")) {
    return { status: "missing", reason: "complex specifier/marker requires pip check" };
  }
  const m = noComment.match(/^([A-Za-z0-9][A-Za-z0-9._-]*)(.*)$/);
  if (!m) return { status: "missing", reason: "unparsed requirement" };
  const normName = m[1].toLowerCase().replace(/_/g, "-");
  const installedVer = preinstalledMap?.[normName];
  if (!installedVer) {
    return { status: "missing", pkgName: normName };
  }
  const rest = (m[2] || "").trim();
  if (!rest) {
    return { status: "satisfied", pkgName: normName, preinstalledVersion: installedVer };
  }
  const clauses = rest.split(",").map((c) => c.trim()).filter(Boolean);
  for (const clause of clauses) {
    const cm = clause.match(/^(===|==|~=|!=|>=|<=|>|<)\s*([A-Za-z0-9.*+_!-]+)$/);
    if (!cm) {
      return { status: "missing", pkgName: normName, reason: `unrecognized constraint '${clause}'` };
    }
    if (!evaluatePep440Clause(installedVer, cm[1], cm[2])) {
      return { status: "incompatible", pkgName: normName, spec: noComment, preinstalledVersion: installedVer };
    }
  }
  return { status: "satisfied", pkgName: normName, preinstalledVersion: installedVer };
}

class PythonAdapter extends BaseAdapter {
  constructor() {
    super("PythonAdapter", "Python", "Python/FastAPI/Flask/Django");
    this.venvPython = null;
  }

  async _validateManifests(projectDir, options = {}) {
    return await validatePythonConfigs(projectDir, options);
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
      } else if (parsed.unsafe) {
        return {
          exitCode: 1,
          durationMs: 0,
          packageManager: "pip",
          detectedManifest: "pyproject.toml",
          output: "",
          environmentLimitation: parsed.error,
          failureClassification: "malformed_manifest",
          errors: [parsed.error],
        };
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

    // Detect verified scientific image environment ONLY from verified worker config (never student env)
    const workerPool = String(
      sandboxEnv?.__DOCKER_CONFIG__?.workerPool ||
      options.workerPool ||
      resolveWorkerPoolType()
    ).trim().toLowerCase();
    const isDockerRun = Boolean(sandboxEnv?.__DOCKER_CONFIG__?.enabled);
    const isVerifiedScientificPool = workerPool === "scientific";

    let sciVenvInfo = { available: false, venvDir: "", sitePackages: "", pyVer: "", packages: {} };
    if (isVerifiedScientificPool && options._verifiedSciEnv && typeof options._verifiedSciEnv === "object") {
      sciVenvInfo = {
        available: Boolean(options._verifiedSciEnv.available),
        venvDir: String(options._verifiedSciEnv.venvDir || "/opt/hackhub-sci-venv"),
        sitePackages: String(options._verifiedSciEnv.sitePackages || ""),
        pyVer: String(options._verifiedSciEnv.pyVer || ""),
        packages: options._verifiedSciEnv.packages && typeof options._verifiedSciEnv.packages === "object"
          ? options._verifiedSciEnv.packages
          : {},
      };
    } else if (isVerifiedScientificPool && (isDockerRun || process.env.HACKHUB_SCI_VENV)) {
      const probeBin = isDockerRun
        ? "/opt/hackhub-sci-venv/bin/python3"
        : path.join(String(process.env.HACKHUB_SCI_VENV || "/opt/hackhub-sci-venv"), "bin", "python3");
      const probeRes = await runCommand(probeBin, ["-c", SCIENTIFIC_VENV_PROBE_SCRIPT], {
        cwd: projectDir,
        timeoutMs: 8000,
        jobId,
        stage: "INSTALLING_DEPENDENCIES",
        env: sandboxEnv,
        _spawn: options._spawn,
        _execFile: options._execFile,
      }).catch(() => ({ exitCode: 1, stdout: "" }));
      if (probeRes.exitCode === 0 && probeRes.stdout) {
        try {
          const parsedProbe = JSON.parse(String(probeRes.stdout).trim().split(/\r?\n/).pop() || "{}");
          if (parsedProbe && parsedProbe.available && parsedProbe.packages) {
            sciVenvInfo = parsedProbe;
          }
        } catch (_) {}
      }
    }

    let reqLinesForSciCheck = [];
    if (sciVenvInfo.available) {
      if (hasReqs) {
        const rawReqText = await readRequirementFileText(path.join(projectDir, "requirements.txt"));
        reqLinesForSciCheck = rawReqText
          .replace(/\\\r?\n/g, " ")
          .split("\n")
          .map((l) => l.trim())
          .filter((l) => l && !l.startsWith("#"));
      } else if (Array.isArray(declarativeDeps)) {
        reqLinesForSciCheck = declarativeDeps.map((d) => String(d || "").trim()).filter(Boolean);
      }
    }

    const satisfiedPreinstalled = new Set();
    const missingOrMismatchLines = [];
    const incompatibleItems = [];
    if (sciVenvInfo.available && reqLinesForSciCheck.length > 0) {
      for (const reqLine of reqLinesForSciCheck) {
        const check = isSimpleReqSatisfiedByPreinstalled(reqLine, sciVenvInfo.packages);
        if (check.status === "satisfied" && check.pkgName) {
          satisfiedPreinstalled.add(check.pkgName);
        } else if (check.status === "incompatible") {
          incompatibleItems.push(check);
          missingOrMismatchLines.push(reqLine);
        } else if (check.status === "missing") {
          missingOrMismatchLines.push(reqLine);
        }
      }
      for (const bad of incompatibleItems) {
        satisfiedPreinstalled.delete(bad.pkgName);
      }
    }

    // Defense-in-depth resource preflight before venv creation or pip downloads
    const repoIntel = options.repoIntel && typeof options.repoIntel === "object" ? options.repoIntel : {};
    const resourcePlan = await planExecutionResources(projectDir, repoIntel, {
      poolType: workerPool,
      satisfiedPreinstalled: sciVenvInfo.available ? satisfiedPreinstalled : undefined,
    });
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

    if (!hasReqs && Array.isArray(declarativeDeps) && declarativeDeps.length === 0) {
      return { exitCode: 0, durationMs: 0, output: "pyproject.toml declares no dependencies.", errors: [] };
    }

    // Create an isolated sandbox virtualenv so student deps never mutate host Python or base image venv
    const venvDir = path.join(projectDir, ".venv_sandbox");
    const venvArgs = sciVenvInfo.available
      ? ["-m", "venv", "--system-site-packages", venvDir]
      : ["-m", "venv", venvDir];
    const venvRes = await runCommand("python3", venvArgs, {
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
    const isMockedRunEarly = Boolean(options._spawn || options._execFile || sandboxEnv?.__DOCKER_CONFIG__?._spawn || sandboxEnv?.__DOCKER_CONFIG__?._execFile);
    if (sciVenvInfo.available && sciVenvInfo.sitePackages) {
      let linkedViaContainer = false;
      if (isDockerRun && !isMockedRunEarly) {
        const pyLinkScript = [
          "import os, site",
          `sp=${JSON.stringify(sciVenvInfo.sitePackages)}`,
          "targets=site.getsitepackages() if hasattr(site,'getsitepackages') else []",
          "dest=next((p for p in targets if '.venv_sandbox' in p), targets[0] if targets else '')",
          "assert dest, 'no venv site-packages'",
          "os.makedirs(dest, exist_ok=True)",
          "open(os.path.join(dest, '_hackhub_sci_base.pth'), 'w').write(sp + '\\n')",
        ].join("\n");
        const linkRes = await runCommand(this.venvPython, ["-c", pyLinkScript], {
          cwd: projectDir,
          timeoutMs: 8000,
          jobId,
          stage: "INSTALLING_DEPENDENCIES",
          env: sandboxEnv,
          _spawn: options._spawn,
          _execFile: options._execFile,
        }).catch(() => ({ exitCode: 1 }));
        linkedViaContainer = linkRes.exitCode === 0;
      }
      if (!linkedViaContainer) {
        try {
          const libBase = path.join(venvDir, "lib");
          const libEntries = await fs.readdir(libBase).catch(() => []);
          const pySubdir = libEntries.find((e) => /^python\d+\.\d+$/.test(e)) || (sciVenvInfo.pyVer ? `python${sciVenvInfo.pyVer}` : "");
          if (pySubdir) {
            const siteDir = path.join(libBase, pySubdir, "site-packages");
            const siteStat = await fs.lstat(siteDir).catch(() => null);
            if (siteStat && !siteStat.isSymbolicLink() && siteStat.isDirectory()) {
              const pthPath = path.join(siteDir, "_hackhub_sci_base.pth");
              await fs.writeFile(pthPath, `${sciVenvInfo.sitePackages}\n`, { mode: 0o660 });
              await fs.chmod(pthPath, 0o660).catch(() => {});
            }
          }
        } catch (_) {}
      }
      if (onLog) {
        onLog({
          level: "info",
          stage: "INSTALLING_DEPENDENCIES",
          message: `Linked verified read-only scientific environment (${sciVenvInfo.venvDir}) into isolated .venv_sandbox (--system-site-packages; ${satisfiedPreinstalled.size} compatible preinstalled package(s)).`,
        });
      }
    } else if (onLog) {
      onLog({ level: "info", stage: "INSTALLING_DEPENDENCIES", message: "Created isolated Python virtualenv (.venv_sandbox)" });
    }

    const scratchTmp = sandboxEnv?.__DOCKER_CONFIG__?.scratchTmpDir || "";
    const isInstallNet = Boolean(sandboxEnv?.__DOCKER_CONFIG__?.installNetwork);

    if (sciVenvInfo.available && (hasReqs || declarativeDeps)) {
      if (incompatibleItems.length > 0 && !isInstallNet) {
        const mismatchDetails = incompatibleItems
          .map((item) => `${item.pkgName} (required '${item.spec}', preinstalled '${item.preinstalledVersion}')`)
          .join("; ");
        const mismatchMsg = `Preinstalled scientific environment version mismatch and offline sandbox forbids silent downgrade/replacement: ${mismatchDetails}.`;
        if (onLog) onLog({ level: "error", stage: "INSTALLING_DEPENDENCIES", message: mismatchMsg });
        return {
          exitCode: 1,
          durationMs: 0,
          packageManager: "pip",
          detectedManifest: hasReqs ? "requirements.txt" : "pyproject.toml",
          output: mismatchMsg,
          failureClassification: "dependency_install_failed",
          errors: [mismatchMsg],
        };
      }
      if (missingOrMismatchLines.length === 0 && incompatibleItems.length === 0) {
        return {
          exitCode: 0,
          durationMs: 0,
          packageManager: "pip",
          detectedManifest: hasReqs ? "requirements.txt" : "pyproject.toml",
          installCommand: "verified read-only /opt/hackhub-sci-venv (offline prebuilt)",
          cacheHit: true,
          preinstalledSatisfied: true,
          output: `All ${satisfiedPreinstalled.size} declared Python dependency specs satisfied cleanly by verified ${sciVenvInfo.venvDir}.`,
          errors: [],
        };
      }
    }

    const pyBin = this._getPythonBin();
    let installArgs = [];
    let manifestContentForKey = "";
    let detectedManifest = "requirements.txt";
    let targetReqRel = "requirements.txt";
    let shouldEvaluateCache = false;

    if (hasReqs || declarativeDeps) {
      shouldEvaluateCache = true;
      if (sciVenvInfo.available && missingOrMismatchLines.length > 0) {
        detectedManifest = hasReqs ? "requirements.txt" : "pyproject.toml";
        manifestContentForKey = `${missingOrMismatchLines.join("\n")}\n`;
        const deltaReqPath = path.join(venvDir, "hh_sci_delta_requirements.txt");
        let wroteDelta = false;
        try {
          await fs.writeFile(deltaReqPath, manifestContentForKey, { mode: 0o660 });
          await fs.chmod(deltaReqPath, 0o660).catch(() => {});
          wroteDelta = true;
        } catch (_) {}
        if (!wroteDelta && isDockerRun && !isMockedRunEarly) {
          await runCommand(this.venvPython, ["-c", `open('.venv_sandbox/hh_sci_delta_requirements.txt','w').write(${JSON.stringify(manifestContentForKey)})`], {
            cwd: projectDir,
            timeoutMs: 5000,
            jobId,
            stage: "INSTALLING_DEPENDENCIES",
            env: sandboxEnv,
            _spawn: options._spawn,
            _execFile: options._execFile,
          });
        }
        targetReqRel = ".venv_sandbox/hh_sci_delta_requirements.txt";
        if (onLog) {
          onLog({
            level: "info",
            stage: "INSTALLING_DEPENDENCIES",
            message: `Installing ${missingOrMismatchLines.length} un-preinstalled/version-specific Python dependency spec(s) into isolated .venv_sandbox.`,
          });
        }
      } else if (hasReqs) {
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
      }, {
        poolType: workerPool,
        satisfiedPreinstalled: sciVenvInfo.available ? satisfiedPreinstalled : undefined,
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
      const ignoreInstalledFlag =
        sciVenvInfo.available && incompatibleItems.length > 0 ? ["--ignore-installed"] : [];
      installArgs = ["-m", "pip", "install", "-r", targetReqRel, ...ignoreInstalledFlag, ...pipCacheArgs, "--only-binary=:all:", "--index-url=https://pypi.org/simple"];
    } else {
      installArgs = ["-m", "pip", "install", "-e", ".", ...pipCacheArgs];
    }

    const isMockedRun = Boolean(options._spawn || options._execFile || sandboxEnv?.__DOCKER_CONFIG__?._spawn || sandboxEnv?.__DOCKER_CONFIG__?._execFile);
    let pipCacheKey = "";
    let pipCacheHit = false;
    if (!isMockedRun && usePipCache && manifestContentForKey && (isInstallNet || process.env.EXECUTION_DEPENDENCY_CACHE_OFFLINE_HYDRATION === "true")) {
      pipCacheKey = buildCacheKey({ ecosystem: "pip", lockfileContent: manifestContentForKey });
      const hydrated = await hydrateFromCache(pipCacheKey, path.join(scratchTmp, "pip"), {
        expectedNamespace: "pip",
      }).catch(() => ({ hit: false }));
      if (hydrated.hit) {
        pipCacheHit = true;
        if (onLog) {
          onLog({
            level: "info",
            stage: "INSTALLING_DEPENDENCIES",
            message: `Hydrated content-addressed Python wheel cache (${Math.round(hydrated.bytes / 1024)} KB) for key ${pipCacheKey.slice(0, 16)}...`,
          });
        }
      } else if (hydrated.corrupted && onLog) {
        onLog({
          level: "warn",
          stage: "INSTALLING_DEPENDENCIES",
          message: `Evicted corrupted Python wheel cache entry (${pipCacheKey.slice(0, 16)}...); reinstalling cleanly.`,
        });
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
