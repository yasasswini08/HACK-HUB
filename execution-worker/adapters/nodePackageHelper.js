// =============================================
//   HackHub AI Execution Worker — Node Package Helper
// =============================================
// Shared package manager detection, safe install, and test output parsing
// across Node.js adapters without duplicating logic.

const fs = require("fs").promises;
const path = require("path");
const { runCommand } = require("../security/processManager");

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

async function runNodeInstall(projectDir, options = {}) {
  const { onLog, jobId, sandboxEnv = {} } = options;
  const pkgPath = path.join(projectDir, "package.json");
  let pkg = {};
  try {
    pkg = JSON.parse(await fs.readFile(pkgPath, "utf-8"));
  } catch (e) {
    return { exitCode: 0, durationMs: 0, output: "No package.json present.", errors: [] };
  }

  const depsCount = Object.keys(pkg.dependencies || {}).length + Object.keys(pkg.devDependencies || {}).length;
  if (depsCount === 0) {
    return { exitCode: 0, durationMs: 0, output: "Zero dependencies declared; install skipped.", errors: [] };
  }

  const { manager, lockfile } = await detectNodePackageManager(projectDir);
  let cmd = "npm";
  let args = lockfile === "package-lock.json"
    ? ["ci", "--ignore-scripts", "--no-audit", "--no-fund"]
    : ["install", "--ignore-scripts", "--no-audit", "--no-fund"];

  if (manager === "pnpm") {
    const probe = await runCommand("pnpm", ["--version"], { cwd: projectDir, timeoutMs: 5000, env: sandboxEnv });
    if (probe.exitCode === 0) {
      cmd = "pnpm";
      args = ["install", "--frozen-lockfile", "--ignore-scripts"];
    }
  } else if (manager === "yarn") {
    const probe = await runCommand("yarn", ["--version"], { cwd: projectDir, timeoutMs: 5000, env: sandboxEnv });
    if (probe.exitCode === 0) {
      cmd = "yarn";
      args = ["install", "--ignore-scripts", "--non-interactive"];
    }
  }

  if (onLog) {
    onLog({ level: "info", stage: "INSTALLING_DEPENDENCIES", message: `Running: ${cmd} ${args.join(" ")}` });
  }

  const res = await runCommand(cmd, args, {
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
    packageManager: cmd,
    output: res.stdout || res.stderr,
    errors: res.exitCode !== 0 ? [res.stderr || res.stdout || `${cmd} install failed`] : [],
  };
}

function parseNodeTestMetrics(output, exitCode, fallbackFramework = "jest/vitest/mocha") {
  const clean = String(output || "");
  let passed = 0;
  let failed = 0;
  let skipped = 0;

  // Match Jest / Vitest / Node test runner / Mocha patterns cleanly
  const jestPass = clean.match(/Tests:\s+(?:.*?)(\d+)\s+passed/i) || clean.match(/(\d+)\s+passed/i) || clean.match(/ℹ\s+pass\s+(\d+)/i) || clean.match(/(\d+)\s+passing/i);
  const jestFail = clean.match(/Tests:\s+(?:.*?)(\d+)\s+failed/i) || clean.match(/(\d+)\s+failed/i) || clean.match(/ℹ\s+fail\s+(\d+)/i) || clean.match(/(\d+)\s+failing/i);
  const jestSkip = clean.match(/(\d+)\s+skipped/i) || clean.match(/(\d+)\s+pending/i) || clean.match(/ℹ\s+skipped\s+(\d+)/i);

  if (jestPass) passed = parseInt(jestPass[1], 10);
  if (jestFail) failed = parseInt(jestFail[1], 10);
  if (jestSkip) skipped = parseInt(jestSkip[1], 10);

  let total = passed + failed + skipped;
  if (total === 0 && exitCode === 0) {
    passed = 1;
    total = 1;
  } else if (total === 0 && exitCode !== 0) {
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
  runNodeInstall,
  parseNodeTestMetrics,
};
