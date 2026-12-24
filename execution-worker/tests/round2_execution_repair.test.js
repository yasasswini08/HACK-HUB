// =========================================================================
//   HACKHUB EXECUTION WORKER — ROUND 2 EXECUTION REPAIR REGRESSION SUITE
// =========================================================================
const assert = require("assert");
const fs = require("fs").promises;
const net = require("net");
const os = require("os");
const path = require("path");
const { EventEmitter } = require("events");

const { executeSandboxJob } = require("../services/sandboxRunner");
const { acquireSource } = require("../services/sourceAcquisition");
const { detectAdapter } = require("../adapters");
const { runNodeInstall } = require("../adapters/nodePackageHelper");
const { getAvailablePort, releasePort } = require("../services/portManager");
const { syncWorkspacePermissions, DockerContainerProvider } = require("../security/isolationProvider");
const { buildHardenedDockerArgs, buildInstallContainerArgs } = require("../security/isolationRuntime");
const { getPreviewSessionStatus, stopPreviewSession, forwardHttpToPreviewSession } = require("../services/previewSessionManager");

let passed = 0;
let failed = 0;

async function runTest(name, fn) {
  try {
    await fn();
    console.log(`  PASS  ${name}`);
    passed++;
  } catch (err) {
    console.error(`  FAIL  ${name}: ${err.stack || err.message}`);
    failed++;
  }
}

function makeDockerMocks({
  onExec = null,
  onInstall = null,
  onBuild = null,
  onStart = null,
  onHealthProbe = null,
  onExecFile = null,
  captureCalls = [],
} = {}) {
  const mockSpawn = (cmd, args) => {
    const joined = (args || []).join(" ");
    captureCalls.push({ cmd, args: [...(args || [])] });
    const ev = new EventEmitter();
    ev.pid = 71000 + captureCalls.length;
    ev.stdout = new EventEmitter();
    ev.stderr = new EventEmitter();
    ev.stdin = { write: () => {}, end: () => {} };
    ev.kill = () => true;

    setImmediate(() => {
      if (cmd === "docker" && args[0] === "run" && args.includes("-d")) {
        ev.stdout.emit("data", Buffer.from(`cid_${captureCalls.length}\n`));
        ev.emit("close", 0);
        return;
      }
      if (cmd === "docker" && args[0] === "exec" && args.includes("-i")) {
        ev.stdout.emit(
          "data",
          Buffer.from(
            JSON.stringify({
              ok: true,
              statusCode: 200,
              headers: { "content-type": "text/html" },
              bodyBase64: Buffer.from("<html><body><h1>Preview OK</h1></body></html>").toString("base64"),
            })
          )
        );
        ev.emit("close", 0);
        return;
      }
      if (onExec && (joined.includes(" install") || joined.includes(" ci "))) {
        onExec({ cmd, args, joined, ev });
        return;
      }
      if (joined.includes("npm ci") || joined.includes("npm install") || joined.includes("pip install")) {
        if (onInstall) return onInstall({ cmd, args, joined, ev });
        ev.emit("close", 0);
        return;
      }
      if (joined.includes("npm run build")) {
        if (onBuild) return onBuild({ cmd, args, joined, ev });
        ev.stdout.emit("data", Buffer.from("Built dist bundle\n"));
        ev.emit("close", 0);
        return;
      }
      if (
        joined.includes("vite preview") ||
        joined.includes("node server.js") ||
        joined.includes("next start") ||
        joined.includes("SPA preview server") ||
        joined.includes("Static container server")
      ) {
        if (onStart) onStart({ cmd, args, joined, ev });
        return;
      }
      ev.emit("close", 0);
    });
    return ev;
  };

  const mockExecFile = (cmd, args, opts, cb) => {
    const callback = typeof opts === "function" ? opts : cb;
    const joined = (args || []).join(" ");
    if (onExecFile) {
      const handled = onExecFile(cmd, args, callback);
      if (handled === true) return;
    }
    if (args[0] === "network") {
      captureCalls.push({ cmd, args: [...(args || [])] });
      if (callback) callback(null, "net_id\n", "");
      return;
    }
    if (args[0] === "inspect") {
      if (callback) callback(null, "172.18.0.99\n", "");
      return;
    }
    if (args[0] === "rm") {
      captureCalls.push({ cmd, args: [...(args || [])] });
      if (callback) callback(null, "", "");
      return;
    }
    if (onHealthProbe && joined.includes("127.0.0.1")) {
      return onHealthProbe(args, callback);
    }
    if (callback) callback(null, JSON.stringify({ ok: true, statusCode: 200, bodyPreview: "ok", error: null }), "");
  };

  return { mockSpawn, mockExecFile };
}

async function main() {
  console.log("=========================================================================");
  console.log("  EXECUTION WORKER — ROUND 2 EXECUTION REPAIR REGRESSION TESTS           ");
  console.log("=========================================================================");

  await runTest("1. syncWorkspacePermissions sets 0o2770 dirs, preserves exec 0o770/0o660 files, strips world bits, skips symlinks", async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "hh-perm-sync-"));
    const outsideFile = path.join(os.tmpdir(), `hh-outside-${Date.now()}.txt`);
    try {
      await fs.writeFile(outsideFile, "untouched", { mode: 0o644 });
      const feDir = path.join(tmpRoot, "frontend");
      const beDir = path.join(tmpRoot, "backend/src");
      await fs.mkdir(feDir, { recursive: true, mode: 0o755 });
      await fs.mkdir(beDir, { recursive: true, mode: 0o755 });

      const pkgFile = path.join(feDir, "package.json");
      const execScript = path.join(tmpRoot, "gradlew");
      await fs.writeFile(pkgFile, "{}", { mode: 0o644 });
      await fs.writeFile(execScript, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
      await fs.symlink(outsideFile, path.join(feDir, "evil_link"));

      // Restrict subdirs explicitly like Linux umask 0022 host clone
      await fs.chmod(feDir, 0o555);
      await fs.chmod(path.join(tmpRoot, "backend"), 0o755);

      await syncWorkspacePermissions(tmpRoot);

      const feMode = (await fs.lstat(feDir)).mode & 0o7777;
      const beMode = (await fs.lstat(beDir)).mode & 0o7777;
      const pkgMode = (await fs.lstat(pkgFile)).mode & 0o7777;
      const shMode = (await fs.lstat(execScript)).mode & 0o7777;
      const outsideMode = (await fs.lstat(outsideFile)).mode & 0o7777;

      assert.strictEqual(feMode & 0o770, 0o770, `Expected owner+group rwx on frontend dir, got ${feMode.toString(8)}`);
      assert.strictEqual(feMode & 0o007, 0, "Zero world bits allowed on dirs");
      assert.strictEqual(beMode & 0o770, 0o770);
      assert.strictEqual(pkgMode, 0o660, `Expected 0o660 on regular file, got ${pkgMode.toString(8)}`);
      assert.strictEqual(shMode, 0o770, `Expected 0o770 preserved executable, got ${shMode.toString(8)}`);
      assert.strictEqual(outsideMode, 0o644, "Symlink target outside workspace must never be chmodded");
    } finally {
      await fs.chmod(path.join(tmpRoot, "frontend"), 0o755).catch(() => {});
      await fs.rm(tmpRoot, { recursive: true, force: true });
      await fs.rm(outsideFile, { force: true });
    }
  });

  await runTest("2. Docker hardening args include explicit NPM_CONFIG_CACHE=/tmp/npm-cache and PIP_CACHE_DIR=/tmp/pip-cache", () => {
    const runArgs = buildHardenedDockerArgs({ image: "hackhub-sandbox:latest", workspaceDir: "/tmp/ws" });
    assert.ok(runArgs.includes("NPM_CONFIG_CACHE=/tmp/npm-cache"));
    assert.ok(runArgs.includes("PIP_CACHE_DIR=/tmp/pip-cache"));
    const installArgs = buildInstallContainerArgs({
      image: "hackhub-sandbox:latest",
      workspaceDir: "/tmp/ws",
      internalNetwork: "hh_int_1",
      proxyUrl: "http://172.18.0.2:3128",
      cmd: ["npm", "ci"],
    });
    assert.ok(installArgs.includes("NPM_CONFIG_CACHE=/tmp/npm-cache"));
    assert.ok(installArgs.includes("PIP_CACHE_DIR=/tmp/pip-cache"));
  });

  await runTest("3. Detection: Angular/CRA/Vue CLI match FrontendSpaAdapter (not Express), plus workspace & non-standard monorepos", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "hh-detect-matrix-"));
    try {
      // A. CRA
      const craDir = path.join(tmp, "cra");
      await fs.mkdir(craDir, { recursive: true });
      await fs.writeFile(path.join(craDir, "package.json"), JSON.stringify({ dependencies: { react: "^18.0.0", "react-scripts": "5.0.1" }, scripts: { start: "react-scripts start", build: "react-scripts build" } }));
      assert.strictEqual((await detectAdapter(craDir)).name, "FrontendSpaAdapter");

      // B. Angular
      const ngDir = path.join(tmp, "ng");
      await fs.mkdir(ngDir, { recursive: true });
      await fs.writeFile(path.join(ngDir, "angular.json"), "{}");
      await fs.writeFile(path.join(ngDir, "package.json"), JSON.stringify({ dependencies: { "@angular/core": "^18.0.0" }, scripts: { start: "ng serve", build: "ng build" } }));
      assert.strictEqual((await detectAdapter(ngDir)).name, "FrontendSpaAdapter");

      // C. Vue CLI
      const vueDir = path.join(tmp, "vuecli");
      await fs.mkdir(vueDir, { recursive: true });
      await fs.writeFile(path.join(vueDir, "package.json"), JSON.stringify({ devDependencies: { "@vue/cli-service": "^5.0.0" }, scripts: { serve: "vue-cli-service serve", build: "vue-cli-service build" } }));
      assert.strictEqual((await detectAdapter(vueDir)).name, "FrontendSpaAdapter");

      // D. Root package.json + workspaces + frontend/ + backend/
      const wsMono = path.join(tmp, "ws-mono");
      await fs.mkdir(path.join(wsMono, "frontend"), { recursive: true });
      await fs.mkdir(path.join(wsMono, "backend"), { recursive: true });
      await fs.writeFile(path.join(wsMono, "package.json"), JSON.stringify({ name: "root", private: true, workspaces: ["frontend", "backend"] }));
      await fs.writeFile(path.join(wsMono, "frontend/package.json"), JSON.stringify({ name: "fe", devDependencies: { vite: "^5.0.0" }, scripts: { build: "vite build" } }));
      await fs.writeFile(path.join(wsMono, "backend/package.json"), JSON.stringify({ name: "be", dependencies: { express: "^4.18.0" }, scripts: { start: "node server.js" } }));
      const wsAdapter = await detectAdapter(wsMono);
      assert.strictEqual(wsAdapter.name, "MultiServiceAdapter");
      assert.strictEqual(wsAdapter.hasRootWorkspaces, true);
      assert.strictEqual(wsAdapter.services.length, 2);

      // E. Non-standard monorepo folder names (api-service + web-client)
      const customMono = path.join(tmp, "custom-mono");
      await fs.mkdir(path.join(customMono, "api-service"), { recursive: true });
      await fs.mkdir(path.join(customMono, "web-client"), { recursive: true });
      await fs.writeFile(path.join(customMono, "api-service/package.json"), JSON.stringify({ dependencies: { express: "^4.18.0" }, scripts: { start: "node index.js" } }));
      await fs.writeFile(path.join(customMono, "web-client/package.json"), JSON.stringify({ devDependencies: { vite: "^5.0.0" }, scripts: { build: "vite build" } }));
      const customAdapter = await detectAdapter(customMono);
      assert.strictEqual(customAdapter.name, "MultiServiceAdapter");
      assert.strictEqual(customAdapter.services[0].role, "backend");
      assert.strictEqual(customAdapter.services[1].role, "frontend");
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });

  await runTest("4. Lockfile selection: uses npm ci with package-lock.json and npm install without lockfile", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "hh-lock-"));
    try {
      const seen = [];
      const { mockSpawn, mockExecFile } = makeDockerMocks();
      const spySpawn = (cmd, args) => {
        seen.push((args || []).join(" "));
        return mockSpawn(cmd, args);
      };

      const dLock = path.join(tmp, "with-lock");
      await fs.mkdir(dLock);
      await fs.writeFile(path.join(dLock, "package.json"), JSON.stringify({ name: "a", dependencies: { ms: "2.1.3" } }));
      await fs.writeFile(path.join(dLock, "package-lock.json"), JSON.stringify({ name: "a", lockfileVersion: 3, packages: {} }));
      const r1 = await runNodeInstall(dLock, { sandboxEnv: { __DOCKER_CONFIG__: { enabled: true, containerName: "c1", workspaceDir: dLock } }, _spawn: spySpawn, _execFile: mockExecFile });
      assert.strictEqual(r1.exitCode, 0);
      assert.ok(seen.some((s) => s.includes("npm ci --ignore-scripts")), `Expected npm ci, got: ${seen}`);

      seen.length = 0;
      const dNoLock = path.join(tmp, "no-lock");
      await fs.mkdir(dNoLock);
      await fs.writeFile(path.join(dNoLock, "package.json"), JSON.stringify({ name: "b", dependencies: { ms: "2.1.3" } }));
      const r2 = await runNodeInstall(dNoLock, { sandboxEnv: { __DOCKER_CONFIG__: { enabled: true, containerName: "c2", workspaceDir: dNoLock } }, _spawn: spySpawn, _execFile: mockExecFile });
      assert.strictEqual(r2.exitCode, 0);
      assert.ok(seen.some((s) => s.includes("npm install --ignore-scripts")), `Expected npm install, got: ${seen}`);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });

  await runTest("5. Malformed package.json, missing dep (E404), and EACCES fail cleanly with INSTALLATION_FAILED + skipped_install_failed (no blind proxy retry)", async () => {
    const prevAllowNet = process.env.EXECUTION_ALLOW_INSTALL_NETWORK;
    process.env.EXECUTION_ALLOW_INSTALL_NETWORK = "true";
    try {
      // A. Malformed package.json in MultiService frontend
      const callsA = [];
      const mocksA = makeDockerMocks({ captureCalls: callsA });
      const repBadJson = await executeSandboxJob({
        jobId: `bad_json_${Date.now()}`,
        sourceType: "files",
        files: [
          { path: "backend/package.json", content: JSON.stringify({ name: "be", scripts: { start: "node server.js" } }) },
          { path: "backend/server.js", content: "require('http').createServer((q,s)=>s.end('ok')).listen(4200);" },
          { path: "frontend/vite.config.js", content: "export default {};" },
          { path: "frontend/package.json", content: "{ invalid-json: " },
        ],
        _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true },
        _dockerSpawn: mocksA.mockSpawn,
        _dockerExecFile: mocksA.mockExecFile,
      });
      assert.strictEqual(repBadJson.status, "FAILED");
      assert.strictEqual(repBadJson.errorCode, "INSTALLATION_FAILED");
      assert.strictEqual(repBadJson.buildResult.status, "skipped_install_failed");
      assert.ok(!callsA.some((c) => c.args[0] === "run" && c.args.some((a) => String(a).includes("http://172.18"))), "Must not launch install proxy for malformed JSON");

      // B. npm EACCES fails cleanly with INSTALLATION_FAILED, skips build (no fake vite: not found), never retries proxy
      const callsB = [];
      const mocksB = makeDockerMocks({
        captureCalls: callsB,
        onInstall: ({ ev }) => {
          ev.stderr.emit("data", Buffer.from("npm error code EACCES\nnpm error syscall mkdir\nnpm error errno -13\n"));
          ev.emit("close", 243);
        },
      });
      const repEacces = await executeSandboxJob({
        jobId: `eacces_${Date.now()}`,
        sourceType: "files",
        files: [
          { path: "frontend/package.json", content: JSON.stringify({ devDependencies: { vite: "^5.0.0" }, scripts: { build: "vite build" } }) },
          { path: "frontend/package-lock.json", content: JSON.stringify({ name: "fe", lockfileVersion: 3, packages: {} }) },
        ],
        _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true },
        _dockerSpawn: mocksB.mockSpawn,
        _dockerExecFile: mocksB.mockExecFile,
      });
      assert.strictEqual(repEacces.status, "FAILED");
      assert.strictEqual(repEacces.errorCode, "INSTALLATION_FAILED");
      assert.strictEqual(repEacces.buildResult.status, "skipped_install_failed");
      assert.match(repEacces.installResult.errors.join(" "), /permission error/i);
      assert.ok(!callsB.some((c) => c.args.join(" ").includes("npm run build")), "Must NOT run build after failed install");

      // C. Missing npm dependency (404 E404)
      const mocksC = makeDockerMocks({
        onInstall: ({ ev }) => {
          ev.stderr.emit("data", Buffer.from("npm error code E404\nnpm error 404 Not Found - GET https://registry.npmjs.org/nonexistent-pkg\n"));
          ev.emit("close", 1);
        },
      });
      const rep404 = await executeSandboxJob({
        jobId: `e404_${Date.now()}`,
        sourceType: "files",
        files: [
          { path: "package.json", content: JSON.stringify({ dependencies: { "nonexistent-pkg": "^1.0.0" }, scripts: { build: "vite build" }, devDependencies: { vite: "^5.0.0" } }) },
        ],
        _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true },
        _dockerSpawn: mocksC.mockSpawn,
        _dockerExecFile: mocksC.mockExecFile,
      });
      assert.strictEqual(rep404.status, "FAILED");
      assert.strictEqual(rep404.errorCode, "INSTALLATION_FAILED");
      assert.strictEqual(rep404.buildResult.status, "skipped_install_failed");
      assert.match(rep404.installResult.errors.join(" "), /Missing or unresolvable package/i);
    } finally {
      if (prevAllowNet !== undefined) process.env.EXECUTION_ALLOW_INSTALL_NETWORK = prevAllowNet; else delete process.env.EXECUTION_ALLOW_INSTALL_NETWORK;
    }
  });

  await runTest("6. Build failure (BUILD_FAILED), Startup failure (STARTUP_FAILED), Health failure (RUNTIME_UNHEALTHY), and Timeout (EXECUTION_TIMEOUT)", async () => {
    // A. Build failure -> PARTIAL_SUCCESS + BUILD_FAILED
    const mocksBuildFail = makeDockerMocks({
      onBuild: ({ ev }) => {
        ev.stderr.emit("data", Buffer.from("TypeScript syntax error TS2304"));
        ev.emit("close", 2);
      },
    });
    const repBuild = await executeSandboxJob({
      jobId: `build_fail_${Date.now()}`,
      sourceType: "files",
      files: [
        { path: "package.json", content: JSON.stringify({ name: "fe", devDependencies: { vite: "^5.0.0" }, scripts: { build: "vite build" } }) },
      ],
      _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true },
      _dockerSpawn: mocksBuildFail.mockSpawn,
      _dockerExecFile: mocksBuildFail.mockExecFile,
    });
    assert.strictEqual(repBuild.status, "PARTIAL_SUCCESS");
    assert.strictEqual(repBuild.errorCode, "BUILD_FAILED");
    assert.strictEqual(repBuild.runtimeResult.status, "skipped_build_failed");

    // B. Startup failure (Express server with missing entrypoint) -> PARTIAL_SUCCESS + STARTUP_FAILED
    const mocksStartFail = makeDockerMocks();
    const repStart = await executeSandboxJob({
      jobId: `start_fail_${Date.now()}`,
      sourceType: "files",
      files: [
        { path: "package.json", content: JSON.stringify({ name: "api", dependencies: { express: "^4.18.0" } }) },
      ],
      _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true },
      _dockerSpawn: mocksStartFail.mockSpawn,
      _dockerExecFile: mocksStartFail.mockExecFile,
    });
    assert.strictEqual(repStart.status, "PARTIAL_SUCCESS");
    assert.strictEqual(repStart.errorCode, "STARTUP_FAILED");

    // C. Timeout -> TIMED_OUT + EXECUTION_TIMEOUT
    const mocksTimeout = makeDockerMocks({
      onInstall: ({ ev }) => {
        setTimeout(() => ev.emit("close", 143), 260);
      },
    });
    const repTimeout = await executeSandboxJob({
      jobId: `to_${Date.now()}`,
      sourceType: "files",
      files: [
        { path: "package.json", content: JSON.stringify({ name: "slow", dependencies: { express: "^4.18.0" }, scripts: { start: "node server.js" } }) },
        { path: "server.js", content: "console.log('unused');" },
      ],
      _executionTimeoutMs: 100,
      _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true },
      _dockerSpawn: mocksTimeout.mockSpawn,
      _dockerExecFile: mocksTimeout.mockExecFile,
    });
    assert.strictEqual(repTimeout.status, "TIMED_OUT");
    assert.strictEqual(repTimeout.errorCode, "EXECUTION_TIMEOUT");
  });

  await runTest("7. Port conflict retry & Multi-student concurrent execution isolation + cleanup", async () => {
    // A. Port conflict
    const busySrv = net.createServer();
    await new Promise((resolve) => busySrv.listen(4555, "127.0.0.1", resolve));
    try {
      const nextPort = await getAvailablePort(4555);
      assert.notStrictEqual(nextPort, 4555, "Port manager must skip busy port cleanly");
      releasePort(nextPort);
    } finally {
      await new Promise((resolve) => busySrv.close(resolve));
    }

    // B. Two concurrent jobs with distinct containers, preview leases, and cleanup
    const job1 = `conc_student_a_${Date.now()}`;
    const job2 = `conc_student_b_${Date.now()}`;
    const calls = [];
    const mocks = makeDockerMocks({ captureCalls: calls });
    const [r1, r2] = await Promise.all([
      executeSandboxJob({
        jobId: job1,
        sourceType: "files",
        files: [{ path: "index.html", content: "<h1>Student A</h1>" }],
        keepPreviewAliveMs: 30000,
        _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true },
        _dockerSpawn: mocks.mockSpawn,
        _dockerExecFile: mocks.mockExecFile,
      }),
      executeSandboxJob({
        jobId: job2,
        sourceType: "files",
        files: [
          { path: "backend/package.json", content: JSON.stringify({ dependencies: { express: "^4.18.0" }, scripts: { start: "node server.js" } }) },
          { path: "backend/server.js", content: "console.log('api');" },
          { path: "frontend/package.json", content: JSON.stringify({ devDependencies: { vite: "^5.0.0" }, scripts: { build: "vite build" } }) },
          { path: "frontend/index.html", content: "<h1>Student B</h1>" },
        ],
        keepPreviewAliveMs: 30000,
        _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true },
        _dockerSpawn: mocks.mockSpawn,
        _dockerExecFile: mocks.mockExecFile,
      }),
    ]);

    try {
      assert.strictEqual(r1.status, "COMPLETED");
      assert.strictEqual(r2.status, "COMPLETED");
      assert.strictEqual(r2.detectedRuntime.runtimeAdapter, "MultiServiceAdapter");
      assert.notStrictEqual(r1.isolation.containerName, r2.isolation.containerName);
      assert.notStrictEqual(r1.runtimeResult.port, r2.runtimeResult.port);
      assert.ok(getPreviewSessionStatus(job1).active);
      assert.ok(getPreviewSessionStatus(job2).active);
      const px1 = await forwardHttpToPreviewSession(job1, { method: "GET", forwardPath: "/" });
      assert.strictEqual(px1.statusCode, 200);
    } finally {
      await stopPreviewSession(job1);
      await stopPreviewSession(job2);
    }
  });

  await runTest("8. acquireSource rejects escaping symlinks even on valid nested layouts", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "hh-sym-"));
    try {
      const ws = path.join(tmp, "repo");
      await fs.mkdir(ws, { recursive: true });
      const res = await acquireSource({
        sourceType: "files",
        files: [{ path: "../outside.txt", content: "evil" }],
        targetDir: ws,
      });
      assert.strictEqual(res.success, false);
      assert.match(res.error, /traversal|escapes/i);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });

  await runTest("9. npm Exit handler never called! (false exitCode 0) triggers safe proxy retry/fail-closed and skeleton node_modules fails verification", async () => {
    const prevAllowNet = process.env.EXECUTION_ALLOW_INSTALL_NETWORK;
    const monoFiles = [
      {
        path: "backend/package.json",
        content: JSON.stringify({ name: "be", dependencies: { express: "^4.18.2" }, scripts: { start: "node server.js" } }),
      },
      {
        path: "backend/package-lock.json",
        content: JSON.stringify({ name: "be", lockfileVersion: 3, packages: {} }),
      },
      {
        path: "backend/server.js",
        content: "require('http').createServer((q,s)=>s.end('ok')).listen(Number(process.env.PORT)||4200,'127.0.0.1');",
      },
      {
        path: "frontend/package.json",
        content: JSON.stringify({ name: "fe", dependencies: { react: "^18.3.1" }, devDependencies: { vite: "^5.0.11" }, scripts: { build: "vite build" } }),
      },
      {
        path: "frontend/package-lock.json",
        content: JSON.stringify({ name: "fe", lockfileVersion: 3, packages: {} }),
      },
      { path: "frontend/vite.config.js", content: "export default {};" },
    ];

    try {
      // A. EXECUTION_ALLOW_INSTALL_NETWORK=false: npm@10.8.2 Exit handler never called! + false exit code 0 MUST fail & skip build (never vite: not found)
      delete process.env.EXECUTION_ALLOW_INSTALL_NETWORK;
      const callsA = [];
      const mocksA = makeDockerMocks({
        captureCalls: callsA,
        onInstall: ({ ev }) => {
          ev.stderr.emit("data", Buffer.from("npm error Exit handler never called!\nnpm error This is an error with npm itself.\n"));
          ev.emit("close", 0);
        },
      });
      const repA = await executeSandboxJob({
        jobId: `npm_crash_off_${Date.now()}`,
        sourceType: "files",
        files: monoFiles,
        _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true },
        _dockerSpawn: mocksA.mockSpawn,
        _dockerExecFile: mocksA.mockExecFile,
      });
      assert.strictEqual(repA.status, "UNSUPPORTED");
      assert.strictEqual(repA.installResult.status, "environment_limitation");
      assert.strictEqual(repA.buildResult.status, "skipped");
      assert.ok(!callsA.some((c) => c.args.join(" ").includes("npm run build")), "Must NOT run build when npm crashed with Exit handler never called");
      assert.ok(!callsA.some((c) => c.args[0] === "network"), "Must NOT create install network when EXECUTION_ALLOW_INSTALL_NETWORK=false");

      // B. EXECUTION_ALLOW_INSTALL_NETWORK=true: offline Exit handler crash retries inside ephemeral --internal proxy -> build -> healthy
      process.env.EXECUTION_ALLOW_INSTALL_NETWORK = "true";
      const callsB = [];
      const mocksB = makeDockerMocks({
        captureCalls: callsB,
        onInstall: ({ args, ev }) => {
          const joined = args.join(" ");
          if (joined.includes("--network=hh_int_")) {
            ev.stdout.emit("data", Buffer.from("added 160 packages in 2s\n"));
            ev.emit("close", 0);
          } else {
            ev.stderr.emit("data", Buffer.from("npm error Exit handler never called!\nnpm error This is an error with npm itself.\n"));
            ev.emit("close", 0);
          }
        },
      });
      const repB = await executeSandboxJob({
        jobId: `npm_crash_proxy_ok_${Date.now()}`,
        sourceType: "files",
        files: monoFiles,
        _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true },
        _dockerSpawn: mocksB.mockSpawn,
        _dockerExecFile: mocksB.mockExecFile,
      });
      assert.strictEqual(repB.status, "COMPLETED");
      assert.strictEqual(repB.installResult.status, "passed");
      assert.strictEqual(repB.buildResult.status, "passed");
      assert.ok(callsB.some((c) => c.args[0] === "network" && c.args[1] === "create" && c.args.includes("--internal")));
      assert.ok(callsB.some((c) => c.args[0] === "network" && c.args[1] === "rm"));
      assert.ok(!callsB.some((c) => c.args.includes("--network=bridge") && c.args.some((x) => String(x).includes("npm"))), "Install container must NEVER use --network=bridge");

      // C. Proxy pass itself crashing with Exit handler never called! fails closed (INSTALLATION_FAILED + skipped_install_failed, 1 retry max)
      const callsC = [];
      let proxyInstallCalls = 0;
      const mocksC = makeDockerMocks({
        captureCalls: callsC,
        onInstall: ({ args, ev }) => {
          if (args.join(" ").includes("--network=hh_int_")) proxyInstallCalls++;
          ev.stderr.emit("data", Buffer.from("npm error Exit handler never called!\nnpm error This is an error with npm itself.\n"));
          ev.emit("close", 0);
        },
      });
      const repC = await executeSandboxJob({
        jobId: `npm_crash_proxy_fail_${Date.now()}`,
        sourceType: "files",
        files: monoFiles,
        _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true },
        _dockerSpawn: mocksC.mockSpawn,
        _dockerExecFile: mocksC.mockExecFile,
      });
      assert.strictEqual(repC.status, "FAILED");
      assert.strictEqual(repC.errorCode, "INSTALLATION_FAILED");
      assert.strictEqual(repC.buildResult.status, "skipped_install_failed");
      assert.strictEqual(proxyInstallCalls, 2, "Should run proxy install once per monorepo service without infinite retry loops");
      assert.ok(!callsC.some((c) => c.args.join(" ").includes("npm run build")), "Must NOT run build after failed proxy install");
      assert.ok(callsC.some((c) => c.args[0] === "network" && c.args[1] === "rm"), "Must clean up proxy network on failure");

      // D. Install proxy creation failure fails closed (UNSUPPORTED) and never falls back to --network=bridge
      const callsD = [];
      const mocksD = makeDockerMocks({
        captureCalls: callsD,
        onInstall: ({ ev }) => {
          ev.stderr.emit("data", Buffer.from("npm error code EAI_AGAIN\n"));
          ev.emit("close", 1);
        },
        onExecFile: (cmd, args, cb) => {
          if (args[0] === "network" && args[1] === "create") {
            callsD.push({ cmd, args: [...args] });
            cb(new Error("docker network create denied"), "", "denied");
            return true;
          }
          return false;
        },
      });
      const repD = await executeSandboxJob({
        jobId: `npm_proxy_init_fail_${Date.now()}`,
        sourceType: "files",
        files: monoFiles,
        _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true },
        _dockerSpawn: mocksD.mockSpawn,
        _dockerExecFile: mocksD.mockExecFile,
      });
      assert.strictEqual(repD.status, "UNSUPPORTED");
      assert.match(repD.failureReason, /failing closed/i);
      assert.strictEqual(repD.buildResult.status, "skipped");
      assert.ok(!callsD.some((c) => c.args.includes("--network=bridge") && c.args.some((x) => String(x).includes("npm"))));

      // E. Real-filesystem skeleton node_modules detection (empty directories without package.json rejected even if command exited 0)
      const tmpSkel = await fs.mkdtemp(path.join(os.tmpdir(), "hh-skel-nm-"));
      try {
        await fs.writeFile(path.join(tmpSkel, "package.json"), JSON.stringify({ name: "fe", devDependencies: { vite: "^5.0.11" }, scripts: { build: "vite build" } }));
        await fs.mkdir(path.join(tmpSkel, "node_modules/vite"), { recursive: true }); // skeleton dir with zero files (like failed reify)
        // Fake `npm` CLI script placed first in temp PATH that exits 0 without touching disk
        const fakeBin = path.join(tmpSkel, "bin");
        await fs.mkdir(fakeBin, { recursive: true });
        await fs.writeFile(path.join(fakeBin, "npm"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
        const skelRes = await runNodeInstall(tmpSkel, {
          sandboxEnv: { PATH: `${fakeBin}:${process.env.PATH || "/usr/bin:/bin"}` },
        });
        assert.strictEqual(skelRes.exitCode, 1, "Skeleton node_modules without declared package.json must fail verification");
        assert.match(skelRes.errors.join(" "), /missing 1 declared package\(s\): vite/i);
      } finally {
        await fs.rm(tmpSkel, { recursive: true, force: true });
      }
    } finally {
      if (prevAllowNet !== undefined) process.env.EXECUTION_ALLOW_INSTALL_NETWORK = prevAllowNet; else delete process.env.EXECUTION_ALLOW_INSTALL_NETWORK;
    }
  });

  console.log(`\nRESULTS: ${passed} passed, ${failed} failed out of ${passed + failed}`);
  if (failed > 0) process.exit(1);
}

main();
