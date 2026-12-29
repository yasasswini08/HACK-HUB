// =============================================
//   HackHub AI Execution Worker — Node Package Helper
// =============================================
// Shared package manager detection, safe install, and test output parsing
// across Node.js adapters without duplicating logic.

const fs = require("fs").promises;
const path = require("path");
const { runCommand } = require("../security/processManager");
const { validateNodeManifestAndConfigs } = require("../security/packageManifestValidator");
const { buildCacheKey, hydrateFromCache, storeInCache } = require("../services/dependencyCache");
const { classifyInstallFailure } = require("../services/dependencyResolver");

async function detectNodePackageManager(projectDir) {
  try {
    const entries = await fs.readdir(projectDir);
    if (entries.includes("pnpm-lock.yaml")) {
      return { manager: "pnpm", lockfile: "pnpm-lock.yaml" };
    }
    if (entries.includes("yarn.lock")) {
      return { manager: "yarn", lockfile: "yarn.lock" };
    }
    if (entries.includes("package-lock.json")) {
      return { manager: "npm", lockfile: "package-lock.json" };
    }
  } catch (_) {}
  return { manager: "npm", lockfile: "" };
}

async function resolveAvailableNodeCommand(projectDir, sandboxEnv = {}, options = {}) {
  const { manager, lockfile } = await detectNodePackageManager(projectDir);
  if (manager === "pnpm") {
    const probe = await runCommand("pnpm", ["--version"], {
      cwd: projectDir,
      timeoutMs: 5000,
      env: sandboxEnv,
      _spawn: options._spawn,
      _execFile: options._execFile,
    });
    if (probe.exitCode === 0) {
      return { cmd: "pnpm", manager, lockfile, available: true };
    }
    return {
      cmd: "pnpm",
      manager,
      lockfile,
      available: false,
      environmentLimitation: "Repository uses pnpm-lock.yaml, but 'pnpm' is not installed in this execution worker environment.",
    };
  }
  if (manager === "yarn") {
    const probe = await runCommand("yarn", ["--version"], {
      cwd: projectDir,
      timeoutMs: 5000,
      env: sandboxEnv,
      _spawn: options._spawn,
      _execFile: options._execFile,
    });
    if (probe.exitCode === 0) {
      return { cmd: "yarn", manager, lockfile, available: true };
    }
    return {
      cmd: "yarn",
      manager,
      lockfile,
      available: false,
      environmentLimitation: "Repository uses yarn.lock, but 'yarn' is not installed in this execution worker environment.",
    };
  }
  return { cmd: "npm", manager: "npm", lockfile, available: true };
}

async function runNodeInstall(projectDir, options = {}) {
  const { onLog, jobId, sandboxEnv = {} } = options;
  const manifestValidation = await validateNodeManifestAndConfigs(projectDir, {
    workspaceRoot: sandboxEnv?.__DOCKER_CONFIG__?.workspaceDir || "",
  });
  if (!manifestValidation.valid) {
    if (onLog) {
      onLog({ level: "warn", stage: "INSTALLING_DEPENDENCIES", message: manifestValidation.error });
    }
    return {
      exitCode: 1,
      durationMs: 0,
      packageManager: "npm",
      output: manifestValidation.malformedManifest ? manifestValidation.error : "",
      ...(manifestValidation.malformedManifest ? {} : { environmentLimitation: manifestValidation.error }),
      errors: [manifestValidation.error],
    };
  }

  const pkgPath = path.join(projectDir, "package.json");
  let pkg = {};
  try {
    const rawPkg = await fs.readFile(pkgPath, "utf-8");
    try {
      pkg = JSON.parse(rawPkg);
    } catch (parseErr) {
      const msg = `Malformed package.json: ${parseErr.message}`;
      return { exitCode: 1, durationMs: 0, packageManager: "npm", output: msg, errors: [msg] };
    }
  } catch (e) {
    return { exitCode: 0, durationMs: 0, output: "No package.json present.", errors: [] };
  }

  const depsCount =
    Object.keys(pkg.dependencies || {}).length +
    Object.keys(pkg.devDependencies || {}).length +
    Object.keys(pkg.optionalDependencies || {}).length;
  const hasWorkspaces = Boolean(pkg.workspaces);
  if (depsCount === 0 && !hasWorkspaces) {
    return { exitCode: 0, durationMs: 0, output: "Zero dependencies declared; install skipped.", errors: [] };
  }

  const detectedPm = await detectNodePackageManager(projectDir);
  const isInstallNetwork = Boolean(sandboxEnv?.__DOCKER_CONFIG__?.installNetwork);
  const allowPnpmYarnNetwork = process.env.EXECUTION_ALLOW_PNPM_YARN_NETWORK === "true";
  if (isInstallNetwork && (detectedPm.manager === "pnpm" || detectedPm.manager === "yarn") && !allowPnpmYarnNetwork) {
    const unsupportedPmMsg = `SSRF-filtered network installation currently enforces registry and userconfig isolation only for npm (failing closed for '${detectedPm.manager}' under EXECUTION_ALLOW_INSTALL_NETWORK=true). Vendor dependencies offline or use package-lock.json / npm.`;
    if (onLog) {
      onLog({ level: "warn", stage: "INSTALLING_DEPENDENCIES", message: unsupportedPmMsg });
    }
    return {
      exitCode: 1,
      durationMs: 0,
      packageManager: detectedPm.manager,
      detectedManifest: detectedPm.lockfile || "package.json",
      output: "",
      environmentLimitation: unsupportedPmMsg,
      failureClassification: "network_blocked",
      errors: [unsupportedPmMsg],
    };
  }

  const resolved = await resolveAvailableNodeCommand(projectDir, sandboxEnv, options);
  if (!resolved.available) {
    if (onLog) {
      onLog({ level: "warn", stage: "INSTALLING_DEPENDENCIES", message: resolved.environmentLimitation });
    }
    return {
      exitCode: 1,
      durationMs: 0,
      packageManager: resolved.manager,
      detectedManifest: resolved.lockfile || "package.json",
      output: "",
      environmentLimitation: resolved.environmentLimitation,
      failureClassification: "tool_missing",
      errors: [resolved.environmentLimitation],
    };
  }

  const { cmd, manager, lockfile } = resolved;
  const isOfflineNetwork = Boolean(sandboxEnv?.__DOCKER_CONFIG__?.enabled && !isInstallNetwork);
  const netFlags = isOfflineNetwork ? ["--fetch-retries=0", "--fetch-timeout=4000"] : [];
  const pnpmNetFlags = isOfflineNetwork
    ? ["--config.fetch-retries=0", "--config.fetch-timeout=4000"]
    : ["--registry=https://registry.npmjs.org"];
  const yarnFlags = isOfflineNetwork
    ? ["--frozen-lockfile", "--ignore-scripts", "--non-interactive", "--offline"]
    : ["--frozen-lockfile", "--ignore-scripts", "--non-interactive", "--registry=https://registry.yarnpkg.com"];
  const npmRegistryFlags = ["--registry=https://registry.npmjs.org", "--userconfig=/dev/null"];

  // Optional content-addressed host cache hydration into this job's isolated scratch/<pm> dir
  const scratchTmp = sandboxEnv?.__DOCKER_CONFIG__?.scratchTmpDir || "";
  const isMockedRun = Boolean(
    options._spawn ||
    options._execFile ||
    sandboxEnv?.__DOCKER_CONFIG__?._spawn ||
    sandboxEnv?.__DOCKER_CONFIG__?._execFile
  );
  const supportedLockByManager = {
    npm: "package-lock.json",
    pnpm: "pnpm-lock.yaml",
    yarn: "yarn.lock",
  };
  const targetCacheSubdir = manager === "pnpm" ? "pnpm" : manager === "yarn" ? "yarn" : "npm";
  let lockCacheKey = "";
  let depCacheHit = false;
  if (
    !isMockedRun &&
    supportedLockByManager[manager] &&
    lockfile === supportedLockByManager[manager] &&
    scratchTmp &&
    (isInstallNetwork || process.env.EXECUTION_DEPENDENCY_CACHE_OFFLINE_HYDRATION === "true")
  ) {
    const lockRaw = await fs.readFile(path.join(projectDir, lockfile), "utf-8").catch(() => "");
    if (lockRaw) {
      lockCacheKey = buildCacheKey({ ecosystem: manager, packageManager: manager, lockfileContent: lockRaw });
      const hydrated = await hydrateFromCache(lockCacheKey, path.join(scratchTmp, targetCacheSubdir), {
        expectedNamespace: manager,
      }).catch(() => ({ hit: false }));
      if (hydrated.hit) {
        depCacheHit = true;
        if (onLog) {
          onLog({
            level: "info",
            stage: "INSTALLING_DEPENDENCIES",
            message: `Hydrated content-addressed ${manager} cache (${Math.round(hydrated.bytes / 1024)} KB) for lockfile key ${lockCacheKey.slice(0, 16)}...`,
          });
        }
      } else if (hydrated.corrupted && onLog) {
        onLog({
          level: "warn",
          stage: "INSTALLING_DEPENDENCIES",
          message: `Evicted corrupted ${manager} dependency cache entry (${lockCacheKey.slice(0, 16)}...); reinstalling cleanly.`,
        });
      }
    }
  }

  const containerCacheDir = sandboxEnv?.__DOCKER_CONFIG__?.enabled && scratchTmp
    ? `/var/cache/hh-job/${targetCacheSubdir}`
    : scratchTmp
    ? path.join(scratchTmp, targetCacheSubdir)
    : "";
  const pnpmStoreArgs = manager === "pnpm" && containerCacheDir ? ["--store-dir", containerCacheDir] : [];
  const yarnCacheArgs = manager === "yarn" && containerCacheDir ? ["--cache-folder", containerCacheDir] : [];

  const args =
    manager === "pnpm"
      ? ["install", "--frozen-lockfile", "--ignore-scripts", ...pnpmStoreArgs, ...(depCacheHit ? ["--offline"] : []), ...pnpmNetFlags]
      : manager === "yarn"
        ? ["install", ...yarnCacheArgs, ...yarnFlags]
        : lockfile === "package-lock.json"
          ? ["ci", "--ignore-scripts", "--no-audit", "--no-fund", ...(depCacheHit ? ["--prefer-offline"] : []), ...npmRegistryFlags, ...netFlags]
          : ["install", "--ignore-scripts", "--no-audit", "--no-fund", ...npmRegistryFlags, ...netFlags];

  if (onLog) {
    onLog({ level: "info", stage: "INSTALLING_DEPENDENCIES", message: `Running: ${cmd} ${args.join(" ")}` });
  }

async function verifyDeclaredDepsInstalled(projectDir, pkg, workspaceRoot = "") {
  const requiredDeps = {
    ...(pkg?.dependencies || {}),
    ...(pkg?.devDependencies || {}),
  };
  const depEntries = Object.entries(requiredDeps).filter(
    ([name, spec]) => Boolean(name) && !String(spec || "").trim().startsWith("npm:")
  );
  if (depEntries.length === 0 || pkg?.workspaces) {
    return { ok: true };
  }

  const realRoot = workspaceRoot
    ? await fs.realpath(path.resolve(workspaceRoot)).catch(() => path.resolve(workspaceRoot))
    : "";
  let curDir = await fs.realpath(path.resolve(projectDir)).catch(() => path.resolve(projectDir));
  const candidateNmDirs = [];
  while (curDir) {
    candidateNmDirs.push(path.join(curDir, "node_modules"));
    if (!realRoot || curDir === realRoot) break;
    const parent = path.dirname(curDir);
    if (parent === curDir) break;
    curDir = parent;
  }

  const missing = [];
  for (const [depName] of depEntries) {
    let found = false;
    for (const nmDir of candidateNmDirs) {
      const manifestPath = path.join(nmDir, depName, "package.json");
      const exists = await fs.access(manifestPath).then(() => true).catch(() => false);
      if (exists) {
        found = true;
        break;
      }
    }
    if (!found) {
      missing.push(depName);
    }
  }

  if (missing.length > 0) {
    return {
      ok: false,
      error: `Installed node_modules is missing ${missing.length} declared package(s): ${missing.slice(0, 6).join(", ")}${missing.length > 6 ? "..." : ""}`,
    };
  }
  return { ok: true };
}

  const res = await runCommand(cmd, args, {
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
  const isNpmInternalCrash = /Exit handler never called!|This is an error with npm itself/i.test(combinedErr);
  let effectiveExitCode = res.exitCode === 0 && isNpmInternalCrash ? 1 : res.exitCode;
  let missingPkgVerificationMsg = "";

  const isMockedRunner = Boolean(
    options._spawn ||
    options._execFile ||
    sandboxEnv?.__DOCKER_CONFIG__?._spawn ||
    sandboxEnv?.__DOCKER_CONFIG__?._execFile
  );
  if (effectiveExitCode === 0 && !isMockedRunner && !hasWorkspaces) {
    const diskCheck = await verifyDeclaredDepsInstalled(
      projectDir,
      pkg,
      sandboxEnv?.__DOCKER_CONFIG__?.workspaceDir || ""
    );
    if (!diskCheck.ok) {
      effectiveExitCode = 1;
      missingPkgVerificationMsg = diskCheck.error;
    }
  }

  const isPermissionErr = effectiveExitCode !== 0 && /\b(?:EACCES|EPERM)\b|permission denied/i.test(combinedErr);
  const isMissingPkgErr = effectiveExitCode !== 0 && /\b(?:E404|ETARGET|notarget)\b|404 Not Found/i.test(combinedErr);
  const isResolveConflictErr = effectiveExitCode !== 0 && /\bERESOLVE\b|unable to resolve dependency tree/i.test(combinedErr);
  const isLockSyncErr =
    effectiveExitCode !== 0 &&
    /can only install packages when your package\.json and package-lock\.json/i.test(combinedErr);
  const offlineRegistryErr =
    effectiveExitCode !== 0 &&
    !isPermissionErr &&
    !isMissingPkgErr &&
    !isResolveConflictErr &&
    !isLockSyncErr &&
    /ENETUNREACH|EAI_AGAIN|ENOTFOUND|EHOSTUNREACH|ECONNREFUSED|getaddrinfo|network request to .* failed|request to https?:\/\/.* failed|FetchError|ERR_PNPM_FETCH|ENOTCACHED|Can't make a request in offline mode/i.test(
      combinedErr
    );
  const isOfflineInternalCrash = Boolean(
    effectiveExitCode !== 0 &&
    isOfflineNetwork &&
    isNpmInternalCrash &&
    !isPermissionErr &&
    !isMissingPkgErr &&
    !isResolveConflictErr &&
    !isLockSyncErr
  );
  const retryEligibleOfflineFailure = Boolean(
    effectiveExitCode !== 0 &&
    isOfflineNetwork &&
    (offlineRegistryErr ||
      isOfflineInternalCrash ||
      (missingPkgVerificationMsg && !isPermissionErr && !isMissingPkgErr && !isResolveConflictErr && !isLockSyncErr))
  );

  const diagnosticPrefix = isPermissionErr
    ? `Filesystem permission error during ${cmd} install (EACCES/EPERM)`
    : isMissingPkgErr
      ? `Missing or unresolvable package on registry during ${cmd} install (404/ETARGET)`
      : isResolveConflictErr
        ? `Dependency version resolution conflict (ERESOLVE) during ${cmd} install`
        : isLockSyncErr
          ? `package.json and package-lock.json are out of sync for ${cmd} ci`
          : isNpmInternalCrash
            ? `${cmd} exited abnormally with internal exit-handler error ('Exit handler never called!')`
            : missingPkgVerificationMsg
              ? `Dependency verification failed after ${cmd} install`
              : "";
  const rawErr = missingPkgVerificationMsg || res.stderr || res.stdout || `${cmd} install failed`;

  if (!isMockedRun && effectiveExitCode === 0 && lockCacheKey && isInstallNetwork && !depCacheHit && scratchTmp) {
    await storeInCache(lockCacheKey, path.join(scratchTmp, targetCacheSubdir)).catch(() => {});
  }

  const normalizedEnvLimitation = offlineRegistryErr
    ? "Dependency registry download was blocked under strict --network=none sandbox isolation. Vendor dependencies cleanly or enable EXECUTION_ALLOW_INSTALL_NETWORK=true for isolated install."
    : isOfflineInternalCrash
      ? "npm terminated abnormally ('Exit handler never called!') during offline (--network=none) preflight before dependencies were installed. Enable EXECUTION_ALLOW_INSTALL_NETWORK=true or update sandbox npm."
      : "";
  const combinedOutText = res.stderr ? `${res.stdout ? `${res.stdout}\n` : ""}${res.stderr}`.trim() : res.stdout || "";

  return {
    exitCode: effectiveExitCode,
    durationMs: res.durationMs,
    packageManager: cmd,
    detectedManifest: lockfile || "package.json",
    cacheHit: depCacheHit,
    installCommand: `${cmd} ${args.join(" ")}`,
    output: combinedOutText,
    failureClassification: classifyInstallFailure({
      exitCode: effectiveExitCode,
      output: combinedOutText,
      environmentLimitation: normalizedEnvLimitation,
    }),
    ...(retryEligibleOfflineFailure ? { retryEligibleOfflineFailure: true } : {}),
    ...(normalizedEnvLimitation ? { environmentLimitation: normalizedEnvLimitation } : {}),
    errors: effectiveExitCode !== 0 ? [diagnosticPrefix ? `${diagnosticPrefix}: ${rawErr}` : rawErr] : [],
  };
}

function buildNodeScriptCommand(manager, scriptName, extraArgs = []) {
  if (scriptName === "test") {
    if (manager === "pnpm") return { cmd: "pnpm", args: ["test", ...extraArgs] };
    if (manager === "yarn") return { cmd: "yarn", args: ["test", ...extraArgs] };
    return { cmd: "npm", args: extraArgs.length > 0 ? ["test", "--", ...extraArgs] : ["test"] };
  }
  if (manager === "pnpm") return { cmd: "pnpm", args: ["run", scriptName, ...extraArgs] };
  if (manager === "yarn") return { cmd: "yarn", args: ["run", scriptName, ...extraArgs] };
  return { cmd: "npm", args: extraArgs.length > 0 ? ["run", scriptName, "--", ...extraArgs] : ["run", scriptName] };
}

function parseNodeTestMetrics(output, exitCode, fallbackFramework = "jest/vitest/mocha") {
  const clean = String(output || "");
  let passed = 0;
  let failed = 0;
  let skipped = 0;

  // Strip Vitest "Test Files ..." / "Suites ..." summary lines so we match individual test counts, not file counts.
  const testOnlyLines = clean
    .split(/\r?\n/)
    .filter((line) => !/^\s*(?:Test Files|Suites|Spec Files)\b/i.test(line))
    .join("\n");

  const vitestLine = testOnlyLines.match(/^\s*Tests\s{1,}([^\n]+)/im);
  const target = vitestLine ? vitestLine[1] : testOnlyLines;

  // Match Jest / Vitest / Node test runner / Mocha patterns cleanly
  const jestPass =
    target.match(/(\d+)\s+passed/i) ||
    testOnlyLines.match(/Tests:\s+(?:.*?)(\d+)\s+passed/i) ||
    testOnlyLines.match(/ℹ\s+pass\s+(\d+)/i) ||
    testOnlyLines.match(/^\s*#\s*pass\s+(\d+)/im) ||
    testOnlyLines.match(/(\d+)\s+passing/i);
  const jestFail =
    target.match(/(\d+)\s+failed/i) ||
    testOnlyLines.match(/Tests:\s+(?:.*?)(\d+)\s+failed/i) ||
    testOnlyLines.match(/ℹ\s+fail\s+(\d+)/i) ||
    testOnlyLines.match(/^\s*#\s*fail\s+(\d+)/im) ||
    testOnlyLines.match(/(\d+)\s+failing/i);
  const jestSkip =
    target.match(/(\d+)\s+skipped/i) ||
    testOnlyLines.match(/(\d+)\s+pending/i) ||
    testOnlyLines.match(/ℹ\s+skipped\s+(\d+)/i) ||
    testOnlyLines.match(/^\s*#\s*skipped\s+(\d+)/im);

  if (jestPass) passed = parseInt(jestPass[1], 10);
  if (jestFail) failed = parseInt(jestFail[1], 10);
  if (jestSkip) skipped = parseInt(jestSkip[1], 10);

  let total = passed + failed + skipped;
  if (total === 0 && exitCode === 0) {
    return {
      status: "no_tests_found",
      framework: fallbackFramework,
      totalTests: 0,
      passedTests: 0,
      failedTests: 0,
      skippedTests: 0,
      exitCode,
      failures: [],
    };
  }
  if (total === 0 && exitCode !== 0) {
    failed = 1;
    total = 1;
  }

  return {
    status: exitCode === 0 && failed === 0 ? "passed" : "failed",
    framework: fallbackFramework,
    totalTests: total,
    passedTests: passed,
    failedTests: failed,
    skippedTests: skipped,
    exitCode,
    failures: exitCode !== 0 || failed > 0
      ? [{ name: "Test Suite", message: clean.slice(-800), location: "test runner" }]
      : [],
  };
}

module.exports = {
  detectNodePackageManager,
  resolveAvailableNodeCommand,
  buildNodeScriptCommand,
  runNodeInstall,
  parseNodeTestMetrics,
  validateNodeManifests: validateNodeManifestAndConfigs,
};
