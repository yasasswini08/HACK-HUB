// =============================================
//   HackHub AI Execution Worker — NodeJs Vite Adapter
// =============================================
const fs = require("fs").promises;
const path = require("path");
const BaseAdapter = require("./BaseAdapter");
const { runCommand, spawnLongRunning } = require("../security/processManager");
const { runNodeInstall, parseNodeTestMetrics, resolveAvailableNodeCommand, buildNodeScriptCommand, validateNodeManifests } = require("./nodePackageHelper");

class NodeJsViteAdapter extends BaseAdapter {
  constructor() {
    super("NodeJsViteAdapter", "JavaScript/TypeScript", "React/Vite");
  }

  async _validateManifests(projectDir, options = {}) {
    return await validateNodeManifests(projectDir, options);
  }

  async detect(projectDir) {
    try {
      const files = await fs.readdir(projectDir);
      const hasViteConfig = files.some((f) => f.startsWith("vite.config."));
      if (!files.includes("package.json")) {
        return hasViteConfig;
      }
      const pkgContent = await fs.readFile(path.join(projectDir, "package.json"), "utf-8");
      const pkg = JSON.parse(pkgContent);

      const allDeps = {
        ...(pkg.dependencies || {}),
        ...(pkg.devDependencies || {}),
      };

      if (allDeps["@sveltejs/kit"]) {
        this.framework = "SvelteKit";
        return true;
      }
      if (allDeps["@vitejs/plugin-vue"]) {
        this.framework = "Vue/Vite";
        return true;
      }
      if (allDeps["@sveltejs/vite-plugin-svelte"] || (allDeps.svelte && (allDeps.vite || hasViteConfig))) {
        this.framework = "Svelte/Vite";
        return true;
      }
      if (hasViteConfig || allDeps.vite || allDeps["@vitejs/plugin-react"]) {
        return true;
      }
      return false;
    } catch (e) {
      return false;
    }
  }

  async install(projectDir, options = {}) {
    return await runNodeInstall(projectDir, options);
  }

  async build(projectDir, options = {}) {
    const { onLog, jobId, sandboxEnv = {} } = options;
    let pkg;
    try {
      pkg = JSON.parse(await fs.readFile(path.join(projectDir, "package.json"), "utf-8"));
    } catch (err) {
      return {
        status: "failed",
        command: "",
        durationMs: 0,
        exitCode: 1,
        outputSummary: `Invalid or missing package.json: ${err.message}`,
        errors: [err.message],
        warnings: [],
      };
    }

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

    const pm = await resolveAvailableNodeCommand(projectDir, sandboxEnv);
    if (!pm.available) {
      return { status: "skipped", command: "", durationMs: 0, exitCode: null, outputSummary: pm.environmentLimitation, errors: [], warnings: [pm.environmentLimitation] };
    }
    const { cmd, args } = buildNodeScriptCommand(pm.manager, "build");
    if (onLog) onLog({ level: "info", stage: "BUILDING", message: `Running: ${cmd} ${args.join(" ")}` });

    const res = await runCommand(cmd, args, {
      cwd: projectDir,
      timeoutMs: 90000,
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
      command: `${cmd} ${args.join(" ")}`,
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
    let pkg;
    try {
      pkg = JSON.parse(await fs.readFile(path.join(projectDir, "package.json"), "utf-8"));
    } catch {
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

    const pm = await resolveAvailableNodeCommand(projectDir, sandboxEnv);
    if (!pm.available) {
      return { status: "unsupported", framework: pm.manager, command: "", totalTests: 0, passedTests: 0, failedTests: 0, skippedTests: 0, durationMs: 0, exitCode: null, failures: [] };
    }
    const allDeps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
    const isVitest = Boolean(allDeps.vitest) || /\bvitest\b/i.test(String(pkg.scripts.test || ""));
    const { cmd, args: testArgs } = buildNodeScriptCommand(pm.manager, "test", isVitest ? ["--run", "--reporter=verbose"] : []);
    if (onLog) onLog({ level: "info", stage: "RUNNING_TESTS", message: `Running: ${cmd} ${testArgs.join(" ")}` });

    const res = await runCommand(cmd, testArgs, {
      cwd: projectDir,
      timeoutMs: 60000,
      jobId,
      onLog,
      stage: "RUNNING_TESTS",
      env: sandboxEnv,
      _spawn: options._spawn,
      _execFile: options._execFile,
    });

    const parsed = parseNodeTestMetrics(`${res.stdout}\n${res.stderr}`, res.exitCode, isVitest ? "vitest" : "jest/mocha/node:test");
    return {
      ...parsed,
      command: `${cmd} ${testArgs.join(" ")}`,
      durationMs: res.durationMs,
    };
  }

  async start(projectDir, port, options = {}) {
    const { onLog, jobId, sandboxEnv = {} } = options;
    const args = ["--no-install", "vite", "preview", "--port", String(port), "--host", "127.0.0.1"];
    const proc = spawnLongRunning("npx", args, {
      cwd: projectDir,
      env: { ...sandboxEnv, PORT: port },
      jobId,
      onLog,
      stage: "STARTING_APPLICATION",
      timeoutMs: options.timeoutMs || 120000,
      _spawn: options._spawn,
      _execFile: options._execFile,
    });

    if (onLog) onLog({ level: "info", stage: "STARTING_APPLICATION", message: `Started Vite preview process (PID: ${proc.pid}) on port ${port}` });

    return {
      ...proc,
      port,
      reachabilityUrl: `http://127.0.0.1:${port}`,
      entryPoint: "vite preview",
    };
  }
}

module.exports = NodeJsViteAdapter;
