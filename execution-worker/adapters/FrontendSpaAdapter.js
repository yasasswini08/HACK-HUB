// =============================================
//   HackHub AI Execution Worker — Frontend SPA Adapter
// =============================================
// Handles Angular CLI, Create React App (react-scripts), and Vue CLI
// frontend applications via dependency install, production build, and
// isolated in-container static HTTP serving with SPA routing fallback.

const fs = require("fs").promises;
const path = require("path");
const BaseAdapter = require("./BaseAdapter");
const { runCommand, spawnLongRunning } = require("../security/processManager");
const {
  runNodeInstall,
  parseNodeTestMetrics,
  resolveAvailableNodeCommand,
  buildNodeScriptCommand,
  validateNodeManifests,
} = require("./nodePackageHelper");

const IN_CONTAINER_SPA_SERVER_SCRIPT = [
  "const http = require('http');",
  "const fs = require('fs').promises;",
  "const path = require('path');",
  "const distRoot = path.resolve(process.argv[1] || '/workspace/dist');",
  "const port = Number(process.argv[2]) || Number(process.env.PORT) || 3000;",
  "const mime = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.mjs': 'application/javascript; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };",
  "const server = http.createServer(async (req, res) => {",
  "  try {",
  "    const rawUrl = String(req.url || '/').split('?')[0];",
  "    const decoded = decodeURIComponent(rawUrl === '/' ? '/index.html' : rawUrl);",
  "    const norm = path.posix.normalize('/' + decoded).replace(/^\\/+/, '');",
  "    const realRoot = await fs.realpath(distRoot);",
  "    let candidate = path.resolve(realRoot, norm || 'index.html');",
  "    if (candidate !== realRoot && !candidate.startsWith(realRoot + path.sep)) { res.writeHead(403); return res.end('Forbidden'); }",
  "    let st = await fs.lstat(candidate).catch(() => null);",
  "    if (!st || st.isDirectory()) {",
  "      if (norm && !path.extname(norm)) {",
  "        candidate = path.join(realRoot, 'index.html');",
  "        st = await fs.lstat(candidate).catch(() => null);",
  "      }",
  "    }",
  "    if (!st || !st.isFile()) { res.writeHead(404); return res.end('Not Found'); }",
  "    const realTarget = await fs.realpath(candidate);",
  "    if (realTarget !== realRoot && !realTarget.startsWith(realRoot + path.sep)) { res.writeHead(403); return res.end('Forbidden'); }",
  "    if (st.size > 20 * 1024 * 1024) { res.writeHead(413); return res.end('File Too Large'); }",
  "    const data = await fs.readFile(realTarget);",
  "    res.writeHead(200, { 'Content-Type': mime[path.extname(realTarget).toLowerCase()] || 'application/octet-stream' });",
  "    res.end(data);",
  "  } catch (_) { res.writeHead(404); res.end('Not Found'); }",
  "});",
  "server.listen(port, '127.0.0.1', () => { console.log('SPA preview server listening on 127.0.0.1:' + port); });",
].join(" ");

class FrontendSpaAdapter extends BaseAdapter {
  constructor() {
    super("FrontendSpaAdapter", "JavaScript/TypeScript", "SPA (Angular/React/Vue)");
    this.detectedSpa = "";
  }

  async detect(projectDir) {
    try {
      const files = await fs.readdir(projectDir);
      const hasAngularJson = files.includes("angular.json");
      let pkg = {};
      if (files.some((f) => f.startsWith("nuxt.config."))) {
        this.detectedSpa = "Nuxt";
        this.framework = "Nuxt";
        return true;
      }
      if (files.some((f) => f.startsWith("astro.config."))) {
        this.detectedSpa = "Astro";
        this.framework = "Astro";
        return true;
      }
      if (files.includes("package.json")) {
        pkg = JSON.parse(await fs.readFile(path.join(projectDir, "package.json"), "utf-8"));
      }
      const allDeps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
      const buildScript = String(pkg.scripts?.build || "");
      if (allDeps.next || allDeps.vite) return false;
      if (allDeps.nuxt || /\bnuxt\b/i.test(buildScript)) {
        this.detectedSpa = "Nuxt";
        this.framework = "Nuxt";
        return true;
      }
      if (allDeps.astro || /\bastro build\b/i.test(buildScript)) {
        this.detectedSpa = "Astro";
        this.framework = "Astro";
        return true;
      }
      if (allDeps["@remix-run/node"] || allDeps["@remix-run/serve"] || /\bremix (?:vite:)?build\b/i.test(buildScript)) {
        this.detectedSpa = "Remix";
        this.framework = "Remix";
        return true;
      }
      if (hasAngularJson || allDeps["@angular/core"] || allDeps["@angular/cli"] || /\bng build\b/i.test(buildScript)) {
        this.detectedSpa = "Angular";
        this.framework = "Angular";
        return true;
      }
      if (allDeps["react-scripts"] || /\breact-scripts build\b/i.test(buildScript)) {
        this.detectedSpa = "Create React App";
        this.framework = "React (CRA)";
        return true;
      }
      if (allDeps["@vue/cli-service"] || /\bvue-cli-service build\b/i.test(buildScript)) {
        this.detectedSpa = "Vue CLI";
        this.framework = "Vue CLI";
        return true;
      }
      const hasBackendFramework = Boolean(
        allDeps.express || allDeps.fastify || allDeps.koa || allDeps["@nestjs/core"] || allDeps["@hapi/hapi"] || allDeps.restify
      );
      if (!hasBackendFramework && allDeps.react && allDeps["react-dom"] && buildScript) {
        this.detectedSpa = "React";
        this.framework = allDeps.webpack ? "React (Webpack)" : "React";
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  async _validateManifests(projectDir, options = {}) {
    return await validateNodeManifests(projectDir, options);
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
        outputSummary: "No 'build' script found in package.json.",
        errors: [],
        warnings: [],
      };
    }

    const pm = await resolveAvailableNodeCommand(projectDir, sandboxEnv);
    if (!pm.available) {
      return {
        status: "skipped",
        command: "",
        durationMs: 0,
        exitCode: null,
        outputSummary: pm.environmentLimitation,
        errors: [],
        warnings: [pm.environmentLimitation],
      };
    }

    const { cmd, args } = buildNodeScriptCommand(pm.manager, "build");
    if (onLog) onLog({ level: "info", stage: "BUILDING", message: `Running: ${cmd} ${args.join(" ")}` });

    const res = await runCommand(cmd, args, {
      cwd: projectDir,
      timeoutMs: 120000,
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
        ? `${this.framework} build completed successfully in ${(res.durationMs / 1000).toFixed(1)}s`
        : `${this.framework} build failed with exit code ${res.exitCode}`,
      errors: isSuccess ? [] : [res.stderr || res.stdout || "Build failed"],
      warnings: [],
    };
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
      const parsed = parseNodeTestMetrics(`${res.stdout}\n${res.stderr}`, res.exitCode, "jest/karma/vitest");
      return { ...parsed, command: `${cmd} ${args.join(" ")}`, durationMs: res.durationMs };
    } catch {
      return { status: "no_tests_found", framework: "none", command: "", totalTests: 0, passedTests: 0, failedTests: 0, skippedTests: 0, durationMs: 0, exitCode: 0, failures: [] };
    }
  }

  async _resolveBuiltOutputDir(projectDir) {
    const directCandidates = ["build", "dist", "out", ".output/public"];
    for (const rel of directCandidates) {
      const p = path.join(projectDir, rel);
      const hasIdx = await fs.access(path.join(p, "index.html")).then(() => true).catch(() => false);
      if (hasIdx) return p;
    }
    const distDir = path.join(projectDir, "dist");
    const subEntries = await fs.readdir(distDir, { withFileTypes: true }).catch(() => []);
    for (const entry of subEntries) {
      if (!entry.isDirectory()) continue;
      const browserPath = path.join(distDir, entry.name, "browser");
      if (await fs.access(path.join(browserPath, "index.html")).then(() => true).catch(() => false)) {
        return browserPath;
      }
      const appPath = path.join(distDir, entry.name);
      if (await fs.access(path.join(appPath, "index.html")).then(() => true).catch(() => false)) {
        return appPath;
      }
    }
    return distDir;
  }

  async start(projectDir, port, options = {}) {
    const { onLog, jobId, sandboxEnv = {} } = options;

    // SSR output for Nuxt (.output/server/index.mjs) or Remix (remix-serve)
    const nuxtServerEntry = path.join(projectDir, ".output", "server", "index.mjs");
    if (await fs.access(nuxtServerEntry).then(() => true).catch(() => false)) {
      const proc = spawnLongRunning("node", [".output/server/index.mjs"], {
        cwd: projectDir,
        env: { ...sandboxEnv, PORT: port, NITRO_PORT: String(port), NITRO_HOST: "127.0.0.1", HOST: "127.0.0.1" },
        jobId,
        onLog,
        stage: "STARTING_APPLICATION",
        timeoutMs: options.timeoutMs || 120000,
        _spawn: options._spawn,
        _execFile: options._execFile,
      });
      if (onLog) {
        onLog({ level: "info", stage: "STARTING_APPLICATION", message: `Started Nuxt SSR server (PID: ${proc.pid}) on port ${port}` });
      }
      return { ...proc, port, reachabilityUrl: `http://127.0.0.1:${port}`, entryPoint: ".output/server/index.mjs" };
    }

    const remixBuild = ["build/server/index.js", "build/index.js"];
    if (this.detectedSpa === "Remix") {
      for (const rel of remixBuild) {
        if (await fs.access(path.join(projectDir, rel)).then(() => true).catch(() => false)) {
          const proc = spawnLongRunning("npx", ["--no-install", "remix-serve", rel], {
            cwd: projectDir,
            env: { ...sandboxEnv, PORT: port, HOST: "127.0.0.1" },
            jobId,
            onLog,
            stage: "STARTING_APPLICATION",
            timeoutMs: options.timeoutMs || 120000,
            _spawn: options._spawn,
            _execFile: options._execFile,
          });
          if (onLog) {
            onLog({ level: "info", stage: "STARTING_APPLICATION", message: `Started Remix server (${rel}, PID: ${proc.pid}) on port ${port}` });
          }
          return { ...proc, port, reachabilityUrl: `http://127.0.0.1:${port}`, entryPoint: `remix-serve ${rel}` };
        }
      }
    }

    const distDir = await this._resolveBuiltOutputDir(projectDir);
    const hasIndex = await fs.access(path.join(distDir, "index.html")).then(() => true).catch(() => false);
    if (!hasIndex) {
      throw new Error("Could not find built SPA output directory (expected index.html in build/ or dist/).");
    }

    const relDistDir = path.relative(projectDir, distDir).split(path.sep).join("/") || ".";
    const proc = spawnLongRunning("node", ["-e", IN_CONTAINER_SPA_SERVER_SCRIPT, relDistDir, String(port)], {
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
      onLog({
        level: "info",
        stage: "STARTING_APPLICATION",
        message: `Started ${this.framework} built static server (PID: ${proc.pid}) on port ${port}`,
      });
    }

    return {
      ...proc,
      port,
      reachabilityUrl: `http://127.0.0.1:${port}`,
      entryPoint: `${relDistDir}/index.html`,
    };
  }
}

module.exports = FrontendSpaAdapter;
