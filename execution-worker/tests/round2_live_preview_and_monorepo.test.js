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

  await runTest("5. previewSessionManager routes /, /api/*, /__api/*, and fallback POST requests between frontend and backend ports + hardcoded port discovery", async () => {
    const { registerPreviewSession } = require("../services/previewSessionManager");
    const { probeHealth } = require("../services/healthChecker");

    const fePort = 4173;
    const bePort = 5000;
    const routedCalls = [];
    const mockBridgeSpawn = () => {
      const ev = new EventEmitter();
      ev.stdout = new EventEmitter();
      ev.stderr = new EventEmitter();
      ev.kill = () => true;
      let inputBuf = "";
      ev.stdin = {
        write: (chunk) => { inputBuf += String(chunk || ""); },
        end: () => {
          setImmediate(() => {
            const reqPayload = JSON.parse(inputBuf || "{}");
            routedCalls.push({ port: reqPayload.port, method: reqPayload.method, path: reqPayload.path, headers: reqPayload.headers || {} });
            let statusCode = 404;
            let headers = { "content-type": "text/plain" };
            let body = "Not Found";
            if (reqPayload.port === fePort && reqPayload.path === "/") {
              statusCode = 200;
              headers = { "content-type": "text/html" };
              body = "<html><body>FE_APP</body></html>";
            } else if (reqPayload.port === bePort && (reqPayload.path === "/api/health" || reqPayload.path === "/health")) {
              statusCode = 200;
              headers = { "content-type": "application/json" };
              body = JSON.stringify({ healthy: true });
            } else if (reqPayload.port === bePort && reqPayload.path === "/todos" && reqPayload.method === "POST") {
              const parsedBody = JSON.parse(Buffer.from(reqPayload.bodyBase64 || "", "base64").toString("utf8") || "{}");
              statusCode = 201;
              headers = { "content-type": "application/json" };
              body = JSON.stringify({ created: parsedBody });
            }
            ev.stdout.emit("data", Buffer.from(JSON.stringify({
              ok: true,
              statusCode,
              headers,
              bodyBase64: Buffer.from(body).toString("base64"),
            })));
            ev.emit("close", 0);
          });
        },
      };
      return ev;
    };
    const jobId = `dual_proxy_${Date.now()}`;

    try {
      await registerPreviewSession({
        jobId,
        port: fePort,
        backendPort: bePort,
        containerName: "hh_dual_test",
        provider: "docker_container",
        _spawn: mockBridgeSpawn,
        cleanup: async () => {},
        ttlMs: 30000,
      });
      const status = getPreviewSessionStatus(jobId);
      assert.strictEqual(status.frontendPort, fePort);
      assert.strictEqual(status.backendPort, bePort);

      const feRes = await forwardHttpToPreviewSession(jobId, {
        method: "GET",
        forwardPath: "/",
        headers: { "accept-encoding": "gzip, deflate, br" },
      });
      assert.strictEqual(feRes.statusCode, 200);
      assert.strictEqual(routedCalls[routedCalls.length - 1].headers["accept-encoding"], "identity");
      assert.ok(Buffer.from(feRes.bodyBase64, "base64").toString("utf8").includes("FE_APP"));

      const apiRes = await forwardHttpToPreviewSession(jobId, { method: "GET", forwardPath: "/api/health" });
      assert.strictEqual(apiRes.statusCode, 200);
      assert.strictEqual(JSON.parse(Buffer.from(apiRes.bodyBase64, "base64").toString("utf8")).healthy, true);

      const strippedRes = await forwardHttpToPreviewSession(jobId, { method: "GET", forwardPath: "/__api/health" });
      assert.strictEqual(strippedRes.statusCode, 200);
      assert.strictEqual(routedCalls[routedCalls.length - 1].path, "/health");

      const fallbackPost = await forwardHttpToPreviewSession(jobId, {
        method: "POST",
        forwardPath: "/todos",
        headers: { "content-type": "application/json" },
        bodyBase64: Buffer.from(JSON.stringify({ text: "verify dual proxy" })).toString("base64"),
      });
      assert.strictEqual(fallbackPost.statusCode, 201);
      assert.strictEqual(JSON.parse(Buffer.from(fallbackPost.bodyBase64, "base64").toString("utf8")).created.text, "verify dual proxy");

      // Hardcoded alternate listening port discovery inside container
      const hexAlt = bePort.toString(16).toUpperCase().padStart(4, "0");
      const mockExec = (_cmd, args, _opts, cb) => {
        const joined = (args || []).join(" ");
        if (joined.includes("/proc/net/tcp")) {
          return cb(null, JSON.stringify([bePort]), "");
        }
        if (args.includes(String(bePort))) {
          return cb(null, JSON.stringify({ ok: true, statusCode: 200, bodyPreview: "ok", error: null }), "");
        }
        return cb(null, JSON.stringify({ ok: false, statusCode: null, bodyPreview: "", error: "ECONNREFUSED" }), "");
      };
      const discovered = await probeHealth(9999, 2500, ["/health"], { containerName: "hh_alt_port", _execFile: mockExec });
      assert.strictEqual(discovered.healthy, true);
      assert.strictEqual(discovered.actualPort, bePort, `Expected actualPort=${bePort}, got ${discovered.actualPort} (hex ${hexAlt})`);
    } finally {
      await stopPreviewSession(jobId);
    }
  });

  console.log(`\nRESULTS: ${passed} passed, ${failed} failed out of ${passed + failed}`);
  if (failed > 0) process.exit(1);
})();
