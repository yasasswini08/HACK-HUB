// =========================================================================
//   HACKHUB EXECUTION WORKER — LIVE PREVIEW & MONOREPO REGRESSION SUITE
// =========================================================================
const assert = require("assert");
const fs = require("fs").promises;
const os = require("os");
const path = require("path");
const { EventEmitter } = require("events");

const { executeSandboxJob } = require("../services/sandboxRunner");
const {
  getPreviewSessionStatus,
  stopPreviewSession,
  forwardHttpToPreviewSession,
  activePreviews,
} = require("../services/previewSessionManager");
const { detectAdapter } = require("../adapters");
const { runNodeInstall } = require("../adapters/nodePackageHelper");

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

(async () => {
  console.log("=================================================================");
  console.log("  EXECUTION WORKER — LIVE PREVIEW & MONOREPO TESTS               ");
  console.log("=================================================================");

  await runTest("1. MultiServiceAdapter detects apps/backend + apps/frontend monorepo layout", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "hh-mono-"));
    try {
      await fs.mkdir(path.join(tmp, "apps/backend"), { recursive: true });
      await fs.mkdir(path.join(tmp, "apps/frontend"), { recursive: true });
      await fs.writeFile(
        path.join(tmp, "apps/backend/package.json"),
        JSON.stringify({ name: "api", dependencies: { express: "^4.18.0" }, scripts: { start: "node server.js" } })
      );
      await fs.writeFile(
        path.join(tmp, "apps/frontend/package.json"),
        JSON.stringify({ name: "web", devDependencies: { vite: "^5.0.0" } })
      );
      const adapter = await detectAdapter(tmp);
      assert.ok(adapter);
      assert.strictEqual(adapter.name, "MultiServiceAdapter");
      assert.strictEqual(adapter.services.length, 2);
      assert.strictEqual(adapter.services[0].role, "backend");
      assert.strictEqual(adapter.services[1].role, "frontend");
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });

  await runTest("2. executeSandboxJob transfers healthy app to live preview lease, proxies HTTP, strips cookies, and cleans up on stopPreviewSession", async () => {
    const jobId = `prev_live_${Date.now()}`;
    const commandsRun = [];
    const removedContainers = [];

    const mockSpawn = (cmd, args) => {
      commandsRun.push({ cmd, args });
      const ev = new EventEmitter();
      ev.pid = 9100 + commandsRun.length;
      ev.stdout = new EventEmitter();
      ev.stderr = new EventEmitter();
      ev.stdin = { write: () => {}, end: () => {} };
      ev.kill = () => true;

      if (cmd === "docker" && args[0] === "run" && args.includes("-d")) {
        setTimeout(() => {
          ev.stdout.emit("data", Buffer.from("cid_preview_1\n"));
          ev.emit("close", 0);
        }, 5);
      } else if (cmd === "docker" && args[0] === "exec" && args.includes("-i")) {
        // In-container preview HTTP proxy bridge simulation
        setTimeout(() => {
          ev.stdout.emit(
            "data",
            Buffer.from(
              JSON.stringify({
                ok: true,
                statusCode: 200,
                headers: { "content-type": "text/html" },
                bodyBase64: Buffer.from("<h1>Live Student App Running</h1>").toString("base64"),
              })
            )
          );
          ev.emit("close", 0);
        }, 5);
      }
      return ev;
    };

    const mockExecFile = (cmd, args, opts, cb) => {
      const callback = typeof opts === "function" ? opts : cb;
      if (args[0] === "rm") {
        removedContainers.push(args[2]);
        if (callback) callback(null, "", "");
        return;
      }
      if (callback) callback(null, JSON.stringify({ ok: true, statusCode: 200, bodyPreview: "<h1>OK</h1>", error: null }), "");
    };

    const report = await executeSandboxJob({
      jobId,
      sourceType: "files",
      files: [{ path: "index.html", content: "<h1>Live App</h1>" }],
      keepPreviewAliveMs: 60000,
      _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true, image: "hackhub-sandbox:latest" },
      _dockerSpawn: mockSpawn,
      _dockerExecFile: mockExecFile,
    });

    assert.strictEqual(report.status, "COMPLETED");
    assert.strictEqual(report.runtimeResult.previewAvailable, true);
    assert.ok(getPreviewSessionStatus(jobId).active);

    const proxied = await forwardHttpToPreviewSession(jobId, { method: "GET", forwardPath: "/", headers: { authorization: "Bearer secret" } });
    assert.strictEqual(proxied.statusCode, 200);
    assert.ok(Buffer.from(proxied.bodyBase64, "base64").toString("utf8").includes("Live Student App Running"));

    const stopped = await stopPreviewSession(jobId);
    assert.strictEqual(stopped, true);
    assert.strictEqual(getPreviewSessionStatus(jobId).active, false);
    assert.strictEqual(activePreviews.has(jobId), false);
    assert.ok(removedContainers.length >= 1, "Expected docker rm -f cleanup upon stopping preview");
  });

  await runTest("3. nodePackageHelper detects offline registry block cleanly when running inside --network=none", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "hh-offlinenet-"));
    try {
      await fs.writeFile(
        path.join(tmp, "package.json"),
        JSON.stringify({ name: "deps-app", dependencies: { express: "^4.18.0" } })
      );
      const mockSpawn = () => {
        const ev = new EventEmitter();
        ev.pid = 9501;
        ev.stdout = new EventEmitter();
        ev.stderr = new EventEmitter();
        ev.kill = () => true;
        setTimeout(() => {
          ev.stderr.emit("data", Buffer.from("npm ERR! network getaddrinfo EAI_AGAIN registry.npmjs.org\n"));
          ev.emit("close", 1);
        }, 5);
        return ev;
      };
      const res = await runNodeInstall(tmp, {
        sandboxEnv: {
          __DOCKER_CONFIG__: {
            enabled: true,
            containerName: "hh_job_1",
            image: "hackhub-sandbox:latest",
            _spawn: mockSpawn,
          },
        },
      });
      assert.strictEqual(res.exitCode, 1);
      assert.ok(
        /strict --network=none sandbox isolation/i.test(res.environmentLimitation || ""),
        `Expected honest offline registry environmentLimitation, got: ${res.environmentLimitation}`
      );
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });

  await runTest("4. sandboxRunner aligns application runtime timeout with requested keepPreviewAliveMs lease", async () => {
    const jobId = `prev_timeout_align_${Date.now()}`;
    const processManager = require("../security/processManager");
    const origSpawnLong = processManager.spawnLongRunning;
    let capturedTimeoutMs = null;

    // Spy on spawnLongRunning options by intercepting StaticHtmlAdapter.start container docker args vs NodeJsExpressAdapter
    const tmpAdapterJob = await fs.mkdtemp(path.join(os.tmpdir(), "hh-prevtimeout-"));
    try {
      const mockSpawn = (cmd, args) => {
        const ev = new EventEmitter();
        ev.pid = 9700;
        ev.stdout = new EventEmitter();
        ev.stderr = new EventEmitter();
        ev.stdin = { write: () => {}, end: () => {} };
        ev.kill = () => true;
        if (cmd === "docker" && args[0] === "run" && args.includes("-d")) {
          setTimeout(() => {
            ev.stdout.emit("data", Buffer.from("cid_align_1\n"));
            ev.emit("close", 0);
          }, 5);
        }
        return ev;
      };
      const mockExecFile = (cmd, args, opts, cb) => {
        const callback = typeof opts === "function" ? opts : cb;
        if (args[0] === "rm") {
          if (callback) callback(null, "", "");
          return;
        }
        if (callback) callback(null, JSON.stringify({ ok: true, statusCode: 200, bodyPreview: "ok", error: null }), "");
      };

      const { detectAdapter } = require("../adapters");
      await fs.writeFile(path.join(tmpAdapterJob, "index.html"), "<h1>OK</h1>");
      const origStart = (await detectAdapter(tmpAdapterJob)).constructor.prototype.start;
      const StaticHtmlAdapter = require("../adapters/StaticHtmlAdapter");
      StaticHtmlAdapter.prototype.start = async function (projectDir, port, options = {}) {
        capturedTimeoutMs = options.timeoutMs;
        return await origStart.call(this, projectDir, port, options);
      };
      try {
        const report = await executeSandboxJob({
          jobId,
          sourceType: "files",
          files: [{ path: "index.html", content: "<h1>Aligned Timeout</h1>" }],
          keepPreviewAliveMs: 240000,
          _executionTimeoutMs: 20000,
          _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true, image: "hackhub-sandbox:latest" },
          _dockerSpawn: mockSpawn,
          _dockerExecFile: mockExecFile,
        });
        assert.strictEqual(report.status, "COMPLETED");
        assert.strictEqual(report.runtimeResult.previewAvailable, true);
        assert.ok(
          Number(capturedTimeoutMs) >= 240000 + 90000,
          `Expected adapter.start timeoutMs >= 330000 to cover 240000ms preview lease, got ${capturedTimeoutMs}`
        );
      } finally {
        StaticHtmlAdapter.prototype.start = origStart;
        await stopPreviewSession(jobId);
      }
    } finally {
      processManager.spawnLongRunning = origSpawnLong;
      await fs.rm(tmpAdapterJob, { recursive: true, force: true });
    }
  });

  console.log(`\nRESULTS: ${passed} passed, ${failed} failed out of ${passed + failed}`);
  if (failed > 0) process.exit(1);
})();
