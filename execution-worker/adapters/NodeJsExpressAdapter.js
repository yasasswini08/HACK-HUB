// =============================================
//   HackHub AI Execution Worker — NodeJs Express Adapter
// =============================================
const fs = require("fs").promises;
const path = require("path");
const BaseAdapter = require("./BaseAdapter");
const { runCommand, spawnLongRunning } = require("../security/processManager");
const { runNodeInstall, parseNodeTestMetrics, resolveAvailableNodeCommand, buildNodeScriptCommand, validateNodeManifests } = require("./nodePackageHelper");

class NodeJsExpressAdapter extends BaseAdapter {
  constructor() {
    super("NodeJsExpressAdapter", "JavaScript/TypeScript", "Node.js/Express");
  }

  async _validateManifests(projectDir, options = {}) {
    return await validateNodeManifests(projectDir, options);
  }

  async detect(projectDir) {
    try {
      const pkgPath = path.join(projectDir, "package.json");
      const pkgContent = await fs.readFile(pkgPath, "utf-8");
      let pkg;
      try {
        pkg = JSON.parse(pkgContent);
      } catch (parseErr) {
        // Claim malformed package.json so runNodeInstall rejects it explicitly as INSTALLATION_FAILED
        return true;
      }

      const allDeps = {
        ...(pkg.dependencies || {}),
        ...(pkg.devDependencies || {}),
      };

      if (allDeps.express || allDeps.koa || allDeps.fastify || allDeps["@nestjs/core"] || allDeps["@hapi/hapi"] || allDeps.restify) {
        if (allDeps["@nestjs/core"]) this.framework = "NestJS";
        else if (allDeps.fastify) this.framework = "Fastify";
        else if (allDeps.koa) this.framework = "Koa";
        else if (allDeps["@hapi/hapi"]) this.framework = "Hapi";
        else if (allDeps.restify) this.framework = "Restify";
        else this.framework = "Node.js/Express";
        return true;
      }

      if (
        allDeps.vite ||
        allDeps.next ||
        allDeps.nuxt ||
        allDeps.astro ||
        allDeps["@remix-run/node"] ||
        allDeps["@angular/core"] ||
        allDeps["@angular/cli"] ||
        allDeps["react-scripts"] ||
        allDeps["@vue/cli-service"]
      ) {
        return false;
      }

      if (pkg.scripts && typeof pkg.scripts.start === "string" && pkg.scripts.start.trim()) {
        return true;
      }

      // Check standard server entrypoints and declared pkg.main (without breaking empty package.json UNSUPPORTED detection
      // or misclassifying static HTML projects that contain index.html + client-side index.js).
      const files = await fs.readdir(projectDir);
      if (files.includes("server.js") || files.includes("app.js")) {
        return true;
      }
      const hasRootIndexHtml = files.includes("index.html");
      const candidatePaths = hasRootIndexHtml
        ? ["src/server.js", "src/app.js", "dist/server.js"]
        : ["index.js", "src/server.js", "src/app.js", "src/index.js", "dist/server.js", "dist/index.js"];
      if (pkg.main && typeof pkg.main === "string") {
        const normMain = pkg.main.replace(/^\.\//, "");
        if (!hasRootIndexHtml || (normMain !== "index.js" && normMain !== "index.html")) {
          candidatePaths.push(pkg.main);
        }
      }
      for (const rel of candidatePaths) {
        if (!rel || typeof rel !== "string") continue;
        const resolved = path.resolve(projectDir, rel);
        if (!resolved.startsWith(path.resolve(projectDir) + path.sep)) continue;
        const exists = await fs.access(resolved).then(() => true).catch(() => false);
        if (exists) return true;
      }
      if (hasRootIndexHtml && files.includes("index.js")) {
        const indexJsContent = await fs.readFile(path.join(projectDir, "index.js"), "utf-8").catch(() => "");
        if (/\b(?:http|https|net)\.createServer\s*\(|app\.listen\s*\(|server\.listen\s*\(/i.test(indexJsContent)) {
          return true;
        }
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
    try {
      const pkg = JSON.parse(await fs.readFile(path.join(projectDir, "package.json"), "utf-8"));
      if (!pkg.scripts || !pkg.scripts.build) {
        return {
          status: "not_applicable",
          command: "",
          durationMs: 0,
          exitCode: 0,
          outputSummary: "No build step required for Node.js server.",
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
        outputSummary: isSuccess ? "Build succeeded." : "Build failed.",
        errors: isSuccess ? [] : [res.stderr || res.stdout || "Build failed"],
        warnings: [],
      };
    } catch (e) {
      return { status: "not_applicable", command: "", durationMs: 0, exitCode: 0, outputSummary: e.message, errors: [], warnings: [] };
    }
  }

  async test(projectDir, options = {}) {
    const { onLog, jobId, sandboxEnv = {} } = options;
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

      const pm = await resolveAvailableNodeCommand(projectDir, sandboxEnv);
      if (!pm.available) {
        return { status: "unsupported", framework: pm.manager, command: "", totalTests: 0, passedTests: 0, failedTests: 0, skippedTests: 0, durationMs: 0, exitCode: null, failures: [] };
      }
      const { cmd, args } = buildNodeScriptCommand(pm.manager, "test");
      if (onLog) onLog({ level: "info", stage: "RUNNING_TESTS", message: `Running: ${cmd} ${args.join(" ")}` });
      const res = await runCommand(cmd, args, {
        cwd: projectDir,
        timeoutMs: 60000,
        jobId,
        onLog,
        stage: "RUNNING_TESTS",
        env: sandboxEnv,
        _spawn: options._spawn,
        _execFile: options._execFile,
      });

      const parsed = parseNodeTestMetrics(`${res.stdout}\n${res.stderr}`, res.exitCode, "jest/mocha/node:test");
      return {
        ...parsed,
        command: `${cmd} ${args.join(" ")}`,
        durationMs: res.durationMs,
      };
    } catch (e) {
      return { status: "unsupported", framework: "none", command: "", totalTests: 0, passedTests: 0, failedTests: 0, skippedTests: 0, durationMs: 0, exitCode: 1, failures: [] };
    }
  }

  async start(projectDir, port, options = {}) {
    const { onLog, jobId, sandboxEnv = {} } = options;

    // Determine entry point safely (scripts.start -> common paths -> pkg.main)
    const rootResolved = path.resolve(projectDir);
    let spawnCmd = "node";
    let spawnArgs = [];
    let entryLabel = "";

    const exists = async (rel) => {
      const abs = path.resolve(rootResolved, rel);
      if (!abs.startsWith(rootResolved + path.sep)) return false;
      try {
        const real = await fs.realpath(abs);
        const realRoot = await fs.realpath(rootResolved);
        if (!real.startsWith(realRoot + path.sep)) return false;
        return true;
      } catch (_) {
        return false;
      }
    };

    try {
      const pkg = JSON.parse(await fs.readFile(path.join(projectDir, "package.json"), "utf-8"));
      const startScript = String(pkg?.scripts?.start || "").trim();
      const nodeStartMatch = startScript.match(/^node\s+([A-Za-z0-9_./-]+)$/);
      const unsafeStartFlag = /(?:[;&|`$<>]|--require\b|\s-r\s|--loader\b|--import\b|--eval\b|\s-e\s)/i.test(startScript);
      if (nodeStartMatch && await exists(nodeStartMatch[1])) {
        spawnArgs = [nodeStartMatch[1]];
        entryLabel = nodeStartMatch[1];
      } else if (startScript && !unsafeStartFlag) {
        const pm = await resolveAvailableNodeCommand(projectDir, sandboxEnv);
        if (pm.available) {
          spawnCmd = pm.cmd;
          spawnArgs = ["start"];
          entryLabel = `${pm.cmd} start (${startScript})`;
        }
      } else {
        const candidates = [
          "dist/main.js",
          "dist/src/main.js",
          "server.js",
          "src/server.js",
          "dist/server.js",
          "index.js",
          "src/index.js",
          "dist/index.js",
          "app.js",
          "src/app.js",
          pkg.main,
        ].filter(Boolean);
        for (const cand of candidates) {
          if (await exists(cand)) {
            spawnArgs = [cand];
            entryLabel = cand;
            break;
          }
        }
      }
    } catch (_) {}

    if (spawnArgs.length === 0) {
      throw new Error("Could not resolve a Node.js server entrypoint (checked scripts.start, server.js, src/server.js, dist/server.js, index.js, app.js, package.json main).");
    }

    const proc = spawnLongRunning(spawnCmd, spawnArgs, {
      cwd: projectDir,
      env: { ...sandboxEnv, PORT: port },
      jobId,
      onLog,
      stage: "STARTING_APPLICATION",
      timeoutMs: options.timeoutMs || 120000,
      _spawn: options._spawn,
      _execFile: options._execFile,
    });

    if (onLog) onLog({ level: "info", stage: "STARTING_APPLICATION", message: `Started Node.js process (${spawnCmd} ${spawnArgs.join(" ")}, PID: ${proc.pid}) on port ${port}` });

    return {
      ...proc,
      port,
      reachabilityUrl: `http://127.0.0.1:${port}`,
      entryPoint: entryLabel,
    };
  }
}

module.exports = NodeJsExpressAdapter;
