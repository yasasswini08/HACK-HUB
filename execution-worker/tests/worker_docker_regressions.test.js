// =========================================================================
//   HACKHUB EXECUTION WORKER — DOCKER & LIFECYCLE REGRESSION SUITE
// =========================================================================
const assert = require("assert");
const fs = require("fs").promises;
const os = require("os");
const path = require("path");
const { EventEmitter } = require("events");

const { probeHealth } = require("../services/healthChecker");
const { executeSandboxJob } = require("../services/sandboxRunner");
const { validateEntryPath } = require("../security/archiveValidator");
const { acquireSource } = require("../services/sourceAcquisition");
const { validateCallbackUrl, isPrivateIp, validateUrl } = require("../security/ssrfValidator");
const {
  validateNodeManifestAndConfigs,
  validatePythonRequirementsContent,
  validatePythonConfigs,
  validateJavaManifests,
} = require("../security/packageManifestValidator");
const { buildSidecarProxyScript, startInstallProxySession } = require("../security/installProxy");
const {
  getIsolationCapabilities,
  clearCapabilityCache,
  buildInstallContainerArgs,
} = require("../security/isolationRuntime");
const { resolveIsolationProvider } = require("../security/isolationProvider");
const {
  cancelJobProcessesAsync,
  activeContainersByJob,
  activeNetworksByJob,
} = require("../security/processManager");
const { runNodeInstall } = require("../adapters/nodePackageHelper");
const NodeJsExpressAdapter = require("../adapters/NodeJsExpressAdapter");
const { detectAdapter } = require("../adapters");
const JavaAdapter = require("../adapters/JavaAdapter");
const DockerAdapter = require("../adapters/DockerAdapter");
const PythonAdapter = require("../adapters/PythonAdapter");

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

async function main() {
  console.log("=== WORKER DOCKER & LIFECYCLE REGRESSION TESTS ===");

  await runTest("1. healthChecker.probeHealth aborts immediately on dead container or shouldAbort", async () => {
    let calls = 0;
    const mockExecFile = (_cmd, _args, _opts, cb) => {
      calls++;
      cb(new Error("Command failed"), "", "Error response from daemon: No such container: dead_c");
    };
    const t0 = Date.now();
    const res1 = await probeHealth(4299, 10000, ["/health", "/"], { containerName: "dead_c", _execFile: mockExecFile });
    assert.strictEqual(res1.healthy, false);
    assert.strictEqual(res1.aborted, true);
    assert.strictEqual(calls, 1, "Dead container must abort on first probe without waiting 10s");
    assert.ok(Date.now() - t0 < 1500);

    let abortFlag = false;
    const res2 = await probeHealth(
      4299,
      10000,
      ["/health"],
      {
        containerName: "alive_c",
        _execFile: (_c, _a, _o, cb) => {
          abortFlag = true;
          cb(null, JSON.stringify({ ok: false, statusCode: null, error: "ECONNREFUSED" }), "");
        },
      },
      { shouldAbort: (failedOnce) => failedOnce && abortFlag }
    );
    assert.strictEqual(res2.healthy, false);
    assert.strictEqual(res2.aborted, true);
  });

  await runTest("2. sandboxRunner captures early crash exitCode/stderr immediately without waiting 12s", async () => {
    const mockSpawn = (cmd, args) => {
      const ev = new EventEmitter();
      ev.pid = 9800;
      ev.stdout = new EventEmitter();
      ev.stderr = new EventEmitter();
      ev.kill = () => true;
      if (cmd === "docker" && args[0] === "run" && args.includes("-d")) {
        setTimeout(() => {
          ev.stdout.emit("data", Buffer.from("cid_crash_1\n"));
          ev.emit("close", 0);
        }, 5);
      } else if (cmd === "docker" && args[0] === "exec") {
        setTimeout(() => {
          ev.stderr.emit("data", Buffer.from("FATAL_CRASH_TEST\n"));
          ev.emit("close", 1);
        }, 25);
      }
      return ev;
    };
    const mockExecFile = (cmd, args, opts, cb) => {
      const callback = typeof opts === "function" ? opts : cb;
      if (args[0] === "rm") return callback && callback(null, "", "");
      return callback && callback(null, JSON.stringify({ ok: false, statusCode: null, error: "ECONNREFUSED" }), "");
    };

    const t0 = Date.now();
    const report = await executeSandboxJob({
      jobId: `reg_crash_${Date.now()}`,
      sourceType: "files",
      files: [
        { path: "package.json", content: JSON.stringify({ name: "crash", scripts: { start: "node server.js" } }) },
        { path: "server.js", content: "process.exit(1);" },
      ],
      _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true, sandboxImage: "hackhub-sandbox:latest" },
      _dockerSpawn: mockSpawn,
      _dockerExecFile: mockExecFile,
    });
    const elapsed = Date.now() - t0;
    assert.strictEqual(report.status, "PARTIAL_SUCCESS");
    assert.strictEqual(report.errorCode, "RUNTIME_UNHEALTHY");
    assert.strictEqual(report.runtimeResult.exitCode, 1);
    assert.ok(report.runtimeResult.errors.some((e) => e.includes("FATAL_CRASH_TEST")));
    assert.ok(elapsed < 4000, `Expected fast abort on early crash (<4000ms), took ${elapsed}ms`);
  });

  await runTest("3. NodeJsExpressAdapter.detect supports scripts.start and index.js while rejecting empty package.json", async () => {
    const tmpBase = await fs.mkdtemp(path.join(os.tmpdir(), "hh-reg-node-"));
    try {
      const adapter = new NodeJsExpressAdapter();

      const idxDir = path.join(tmpBase, "idx");
      await fs.mkdir(idxDir, { recursive: true });
      await fs.writeFile(path.join(idxDir, "package.json"), JSON.stringify({ name: "idx-app", scripts: { start: "node index.js" } }));
      await fs.writeFile(path.join(idxDir, "index.js"), "console.log('hi');");
      assert.strictEqual(await adapter.detect(idxDir), true);

      const emptyPkgDir = path.join(tmpBase, "empty");
      await fs.mkdir(emptyPkgDir, { recursive: true });
      await fs.writeFile(path.join(emptyPkgDir, "package.json"), JSON.stringify({ name: "metadata-only", version: "1.0.0" }));
      assert.strictEqual(await adapter.detect(emptyPkgDir), false);
    } finally {
      await fs.rm(tmpBase, { recursive: true, force: true });
    }
  });

  await runTest("4. JavaAdapter strips ANSI from mvn errors, sets -Dmaven.repo.local, and emits offline environmentLimitation", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "hh-reg-java-"));
    try {
      await fs.writeFile(path.join(tmpDir, "pom.xml"), "<project></project>");
      const capturedArgs = [];
      const mockSpawn = (_cmd, args) => {
        capturedArgs.push(args);
        const ev = new EventEmitter();
        ev.pid = 9901;
        ev.stdout = new EventEmitter();
        ev.stderr = new EventEmitter();
        ev.kill = () => true;
        setTimeout(() => {
          if (args.includes("-version")) {
            ev.stdout.emit("data", Buffer.from("Apache Maven 3.8.7\n"));
            ev.emit("close", 0);
          } else {
            ev.stdout.emit("data", Buffer.from("[ERROR] Could not transfer artifact org.apache.maven.plugins:maven-resources-plugin: Unknown host repo.maven.apache.org\n"));
            ev.stderr.emit("data", Buffer.from("\u001b[0m\u001b[0m"));
            ev.emit("close", 1);
          }
        }, 5);
        return ev;
      };

      const adapter = new JavaAdapter();
      const res = await adapter.install(tmpDir, {
        sandboxEnv: {
          __DOCKER_CONFIG__: {
            enabled: true,
            containerName: "hh_job_mvn_reg",
            workspaceDir: tmpDir,
            _spawn: mockSpawn,
          },
        },
      });
      assert.strictEqual(res.exitCode, 1);
      assert.ok(res.environmentLimitation && /--network=none/i.test(res.environmentLimitation));
      assert.ok(res.errors[0].includes("Could not transfer artifact"), `Expected clean stdout error, got: ${JSON.stringify(res.errors)}`);
      assert.ok(!res.errors[0].includes("\u001b["), "ANSI escape sequences must be stripped");
      assert.ok(capturedArgs.some((a) => a.some((tok) => tok.includes("-Dmaven.repo.local=/workspace/.m2/repository"))));
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  await runTest("5. DockerAdapter.install fails closed with environmentLimitation inside container sandbox", async () => {
    const adapter = new DockerAdapter();
    const res = await adapter.install("/tmp", {
      sandboxEnv: { __DOCKER_CONFIG__: { enabled: true, containerName: "hh_job_1", workspaceDir: "/tmp" } },
    });
    assert.strictEqual(res.exitCode, 1);
    assert.ok(res.environmentLimitation && /Docker socket is never mounted/i.test(res.environmentLimitation));
  });

  await runTest("6. archiveValidator rejects .git entries and sourceAcquisition handles invalid file payloads safely", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "hh-reg-src-"));
    try {
      assert.strictEqual(validateEntryPath(".git/config", tmp).safe, false);
      assert.strictEqual(validateEntryPath("sub/.git/hooks/post-checkout", tmp).safe, false);

      const badType = await acquireSource({
        sourceType: "files",
        files: [{ path: "a.js", content: { unexpected: true } }],
        targetDir: tmp,
      });
      assert.strictEqual(badType.success, false);
      assert.match(badType.error, /string content/i);

      const collision = await acquireSource({
        sourceType: "files",
        files: [
          { path: "foo/bar.txt", content: "hi" },
          { path: "foo", content: "conflict" },
        ],
        targetDir: tmp,
      });
      assert.strictEqual(collision.success, false);

      const ssrfReport = await executeSandboxJob({
        jobId: `reg_ssrf_${Date.now()}`,
        sourceType: "github",
        sourceUrl: "http://169.254.169.254/latest/meta-data",
        _isolation: { mode: "container_self", isolated: true, canExecuteUntrustedCode: true },
      });
      assert.strictEqual(ssrfReport.status, "FAILED");
      assert.strictEqual(ssrfReport.errorCode, "SECURITY_BLOCKED");
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });

  function dispatchReq(app, method, url, headers = {}, body = undefined) {
    return new Promise((resolve) => {
      const req = new EventEmitter();
      req.method = method;
      req.url = url;
      req.originalUrl = url;
      req.headers = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
      req.body = body;
      req.socket = { remoteAddress: "127.0.0.1" };
      req.connection = req.socket;
      const resHeaders = {};
      let rawBody = "";
      const res = new EventEmitter();
      res.statusCode = 200;
      res.setHeader = (k, v) => { resHeaders[String(k).toLowerCase()] = v; };
      res.getHeader = (k) => resHeaders[String(k).toLowerCase()];
      res.getHeaders = () => ({ ...resHeaders });
      res.removeHeader = (k) => { delete resHeaders[String(k).toLowerCase()]; };
      res.writeHead = (c, h) => { res.statusCode = c; if (h) for (const [k, v] of Object.entries(h)) res.setHeader(k, v); };
      res.write = (c) => { rawBody += c ? c.toString() : ""; return true; };
      res.end = (c) => {
        if (c) rawBody += c.toString();
        let json = null;
        try { json = JSON.parse(rawBody); } catch {}
        resolve({ status: res.statusCode, headers: resHeaders, body: rawBody, json });
      };
      res.status = (c) => { res.statusCode = c; return res; };
      res.json = (obj) => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify(obj)); return res; };
      app.handle(req, res, () => { res.statusCode = 404; res.end(); });
    });
  }

  await runTest("7. server.js preserves per-job report.isolation fields and genuinely cancels running jobs after cleanup", async () => {
    const prevSecret = process.env.EXECUTION_WORKER_SECRET;
    const prevMode = process.env.EXECUTION_ISOLATION_MODE;
    const prevVer = process.env.CONTAINER_ISOLATION_VERIFIED;
    const prevScope = process.env.CONTAINER_SELF_ISOLATION_SCOPE;
    const prevMax = process.env.MAX_CONCURRENT_JOBS;
    const prevRate = process.env.DISABLE_RATE_LIMIT;
    const prevEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "test";
    process.env.EXECUTION_WORKER_SECRET = "reg-secret-token";
    process.env.EXECUTION_ISOLATION_MODE = "container_self";
    process.env.CONTAINER_ISOLATION_VERIFIED = "true";
    process.env.CONTAINER_SELF_ISOLATION_SCOPE = "disposable_per_job_microvm";
    process.env.MAX_CONCURRENT_JOBS = "1";
    process.env.DISABLE_RATE_LIMIT = "true";
    clearCapabilityCache();

    const serverPath = require.resolve("../server");
    const runnerPath = require.resolve("../services/sandboxRunner");
    const realRunner = require(runnerPath);
    const origExecute = realRunner.executeSandboxJob;

    delete require.cache[serverPath];
    const app = require("../server");

    try {
      const jobId = `reg_srv_${Date.now()}`;
      const disp = await dispatchReq(
        app,
        "POST",
        "/execute",
        { "content-type": "application/json", "x-execution-secret": "reg-secret-token" },
        {
          jobId,
          sourceType: "files",
          files: [{ path: "index.html", content: "<h1>Server Merge Test</h1>" }],
        }
      );
      assert.strictEqual(disp.status, 202);

      let report = null;
      for (let i = 0; i < 40; i++) {
        const st = await dispatchReq(app, "GET", `/status/${jobId}`, { "x-execution-secret": "reg-secret-token" });
        if (["COMPLETED", "PARTIAL_SUCCESS", "FAILED", "UNSUPPORTED"].includes(st.json?.report?.status)) {
          report = st.json.report;
          break;
        }
        await new Promise((r) => setTimeout(r, 100));
      }
      assert.ok(report, "Expected job to reach terminal state");
      assert.strictEqual(report.isolation.provider, "container_self");
      assert.ok(report.isolation.limits && report.isolation.limits.memoryMb === 1024);

      // Now test real cancellation with deterministic controlled cleanup on a fresh server instance
      let cleanupFinished = false;
      realRunner.executeSandboxJob = async (job, onProg) => {
        if (onProg) onProg({ type: "stage", stage: "STARTING_APPLICATION", percent: 85 });
        while (!job._abortState?.aborted) {
          await new Promise((r) => setTimeout(r, 20));
        }
        await new Promise((r) => setTimeout(r, 60));
        cleanupFinished = true;
        return { jobId: job.jobId, status: "CANCELLED", failureReason: "Cancelled after cleanup", logs: [], evidence: { screenshots: [], artifacts: [], limitations: [] } };
      };
      delete require.cache[serverPath];
      const cancelApp = require("../server");
      const cancelId = `reg_cancel_${Date.now()}`;
      const cExec = await dispatchReq(
        cancelApp,
        "POST",
        "/execute",
        { "content-type": "application/json", "x-execution-secret": "reg-secret-token" },
        { jobId: cancelId, sourceType: "files", files: [{ path: "index.html", content: "<h1>C</h1>" }] }
      );
      assert.strictEqual(cExec.status, 202);
      await new Promise((r) => setTimeout(r, 30));
      const cRes = await dispatchReq(cancelApp, "POST", `/cancel/${cancelId}`, { "x-execution-secret": "reg-secret-token" }, {});
      assert.strictEqual(cRes.status, 200);
      assert.strictEqual(cleanupFinished, true, "/cancel must wait for sandbox cleanup before finishing");
      const cSt = await dispatchReq(cancelApp, "GET", `/status/${cancelId}`, { "x-execution-secret": "reg-secret-token" });
      assert.strictEqual(cSt.json?.report?.status, "CANCELLED");
      assert.strictEqual(cancelApp.getWorkerRuntimeState().runningJobCount, 0);
    } finally {
      realRunner.executeSandboxJob = origExecute;
      delete require.cache[serverPath];
      clearCapabilityCache();
      if (prevSecret !== undefined) process.env.EXECUTION_WORKER_SECRET = prevSecret; else delete process.env.EXECUTION_WORKER_SECRET;
      if (prevMode !== undefined) process.env.EXECUTION_ISOLATION_MODE = prevMode; else delete process.env.EXECUTION_ISOLATION_MODE;
      if (prevVer !== undefined) process.env.CONTAINER_ISOLATION_VERIFIED = prevVer; else delete process.env.CONTAINER_ISOLATION_VERIFIED;
      if (prevScope !== undefined) process.env.CONTAINER_SELF_ISOLATION_SCOPE = prevScope; else delete process.env.CONTAINER_SELF_ISOLATION_SCOPE;
      if (prevMax !== undefined) process.env.MAX_CONCURRENT_JOBS = prevMax; else delete process.env.MAX_CONCURRENT_JOBS;
      if (prevRate !== undefined) process.env.DISABLE_RATE_LIMIT = prevRate; else delete process.env.DISABLE_RATE_LIMIT;
      process.env.NODE_ENV = prevEnv;
    }
  });

  await runTest("8. Atomic concurrency/duplicate reservation, webhook slot independence, CANCELLING on slow cleanup, and re-entrant gracefulShutdown", async () => {
    const prevEnvState = {
      NODE_ENV: process.env.NODE_ENV,
      EXECUTION_WORKER_SECRET: process.env.EXECUTION_WORKER_SECRET,
      EXECUTION_ISOLATION_MODE: process.env.EXECUTION_ISOLATION_MODE,
      CONTAINER_ISOLATION_VERIFIED: process.env.CONTAINER_ISOLATION_VERIFIED,
      CONTAINER_SELF_ISOLATION_SCOPE: process.env.CONTAINER_SELF_ISOLATION_SCOPE,
      ALLOW_UNISOLATED_LOCAL_EXECUTION: process.env.ALLOW_UNISOLATED_LOCAL_EXECUTION,
      MAX_CONCURRENT_JOBS: process.env.MAX_CONCURRENT_JOBS,
      DISABLE_RATE_LIMIT: process.env.DISABLE_RATE_LIMIT,
      CANCEL_CLEANUP_TIMEOUT_MS: process.env.CANCEL_CLEANUP_TIMEOUT_MS,
      DOCKER_BIN: process.env.DOCKER_BIN,
    };

    const serverPath = require.resolve("../server");
    const runnerPath = require.resolve("../services/sandboxRunner");
    const ssrfPath = require.resolve("../security/ssrfValidator");
    const httpMod = require("http");
    const realRunner = require(runnerPath);
    const realSsrf = require(ssrfPath);
    const origExecute = realRunner.executeSandboxJob;
    const origValidateCb = realSsrf.validateCallbackUrl;
    const origHttpRequest = httpMod.request;

    process.env.NODE_ENV = "test";
    process.env.EXECUTION_WORKER_SECRET = "concurrency-secret-token";
    delete process.env.EXECUTION_ISOLATION_MODE;
    delete process.env.CONTAINER_ISOLATION_VERIFIED;
    delete process.env.CONTAINER_SELF_ISOLATION_SCOPE;
    process.env.ALLOW_UNISOLATED_LOCAL_EXECUTION = "true";
    process.env.MAX_CONCURRENT_JOBS = "2";
    process.env.DISABLE_RATE_LIMIT = "true";
    process.env.CANCEL_CLEANUP_TIMEOUT_MS = "80";
    process.env.DOCKER_BIN = path.join(os.tmpdir(), `hh-nonexistent-docker-bin-${process.pid}`);
    clearCapabilityCache();

    // Delay validateCallbackUrl deterministically to expose any TOCTOU window if unfixed
    realSsrf.validateCallbackUrl = async (cbUrl) => {
      await new Promise((r) => setTimeout(r, 40));
      return { valid: true, parsedUrl: new URL(cbUrl), resolvedAddress: "", family: 4 };
    };

    // Capture webhook requests (including slow /complete retry) in memory without opening TCP sockets
    const deliveredCallbacks = [];
    let holdWebhookMs = 400;
    httpMod.request = (_opts, _cb) => {
      const fakeReq = new EventEmitter();
      let payload = "";
      fakeReq.write = (c) => { payload += c ? c.toString() : ""; };
      fakeReq.destroy = () => {};
      fakeReq.end = () => {
        deliveredCallbacks.push({
          path: _opts.path,
          secretHeader: _opts.headers?.["X-Execution-Secret"] || "",
          body: JSON.parse(payload || "{}"),
        });
        const t = setTimeout(() => {
          const fakeRes = new EventEmitter();
          fakeRes.statusCode = 200;
          fakeRes.resume = () => {};
          if (typeof _cb === "function") _cb(fakeRes);
          fakeRes.emit("end");
        }, _opts.path.endsWith("/complete") ? holdWebhookMs : 5);
        if (t.unref) t.unref();
      };
      return fakeReq;
    };

    const releases = new Map();
    const abortWaiters = new Map();
    realRunner.executeSandboxJob = async (job, onProg) => {
      if (job.jobId === "cb_fast_job") {
        // Emit 35 logs rapidly to test throttling / batching + webhook separation
        for (let i = 0; i < 35; i++) {
          if (onProg) onProg({ type: "log", log: { stage: "BUILDING", level: "info", message: `line_${i}` } });
        }
        return { jobId: job.jobId, status: "COMPLETED", logs: [], evidence: { screenshots: [], artifacts: [], limitations: [] } };
      }
      if (job.jobId === "slow_cleanup_cancel") {
        await new Promise((r) => abortWaiters.set(job.jobId, r));
        return { jobId: job.jobId, status: "CANCELLED", logs: [], evidence: { screenshots: [], artifacts: [], limitations: [] } };
      }
      await new Promise((r) => releases.set(job.jobId, r));
      return { jobId: job.jobId, status: "COMPLETED", logs: [], evidence: { screenshots: [], artifacts: [], limitations: [] } };
    };

    delete require.cache[serverPath];
    const app = require("../server");

    try {
      // A. Concurrent POST /execute with same jobId: only 1 succeeds (202), sibling fails (409)
      const dupReqs = await Promise.all([
        dispatchReq(app, "POST", "/execute", { "content-type": "application/json", "x-execution-secret": "concurrency-secret-token" }, {
          jobId: "dup_race_1", sourceType: "files", callbackUrl: "http://127.0.0.1:9999/cb", files: [{ path: "index.html", content: "x" }],
        }),
        dispatchReq(app, "POST", "/execute", { "content-type": "application/json", "x-execution-secret": "concurrency-secret-token" }, {
          jobId: "dup_race_1", sourceType: "files", callbackUrl: "http://127.0.0.1:9999/cb", files: [{ path: "index.html", content: "x" }],
        }),
      ]);
      const statusesDup = dupReqs.map((r) => r.status).sort();
      assert.deepStrictEqual(statusesDup, [202, 409]);

      // B. Capacity cap MAX_CONCURRENT_JOBS=2 respected concurrently (3rd gets 429)
      const capReqs = await Promise.all([
        dispatchReq(app, "POST", "/execute", { "content-type": "application/json", "x-execution-secret": "concurrency-secret-token" }, {
          jobId: "slot_2", sourceType: "files", callbackUrl: "http://127.0.0.1:9999/cb", files: [{ path: "index.html", content: "x" }],
        }),
        dispatchReq(app, "POST", "/execute", { "content-type": "application/json", "x-execution-secret": "concurrency-secret-token" }, {
          jobId: "slot_3_over", sourceType: "files", callbackUrl: "http://127.0.0.1:9999/cb", files: [{ path: "index.html", content: "x" }],
        }),
      ]);
      const capStatuses = capReqs.map((r) => r.status).sort();
      assert.deepStrictEqual(capStatuses, [202, 429]);

      // Release initial 2 slots
      for (const r of releases.values()) r();
      releases.clear();
      await new Promise((r) => setTimeout(r, 40));
      assert.strictEqual(app.getWorkerRuntimeState().runningJobCount, 0);

      // C. Slow /complete webhook must NOT hold execution slot (runningJobCount returns 0 immediately)
      deliveredCallbacks.length = 0;
      const cbExec = await dispatchReq(app, "POST", "/execute", { "content-type": "application/json", "x-execution-secret": "concurrency-secret-token" }, {
        jobId: "cb_fast_job", sourceType: "files", callbackUrl: "http://127.0.0.1:9999/cb", files: [{ path: "index.html", content: "x" }],
      });
      assert.strictEqual(cbExec.status, 202);
      await new Promise((r) => setTimeout(r, 60));
      assert.strictEqual(app.getWorkerRuntimeState().runningJobCount, 0, "Slow /complete callback must not hold concurrency slot");
      // Verify coalesced progress log events arrived (much fewer than 35 HTTP callbacks) + X-Execution-Secret header
      const progressMsgs = deliveredCallbacks.filter((c) => c.path.endsWith("/progress"));
      assert.ok(progressMsgs.length >= 1 && progressMsgs.length <= 5, `Expected coalesced logs, got ${progressMsgs.length}`);
      assert.strictEqual(progressMsgs[0].secretHeader, "concurrency-secret-token");
      assert.strictEqual(progressMsgs[0].body.event.type, "log");
      assert.ok(progressMsgs[0].body.event.log.message.includes("line_0"));

      // D. Slow cleanup cancellation keeps non-terminal CANCELLING until cleanup completes
      const scExec = await dispatchReq(app, "POST", "/execute", { "content-type": "application/json", "x-execution-secret": "concurrency-secret-token" }, {
        jobId: "slow_cleanup_cancel", sourceType: "files", files: [{ path: "index.html", content: "x" }],
      });
      assert.strictEqual(scExec.status, 202);
      const scCancel = await dispatchReq(app, "POST", "/cancel/slow_cleanup_cancel", { "x-execution-secret": "concurrency-secret-token" }, {});
      assert.strictEqual(scCancel.status, 202);
      assert.strictEqual(scCancel.json.status, "CANCELLING");
      const scMid = await dispatchReq(app, "GET", "/status/slow_cleanup_cancel", { "x-execution-secret": "concurrency-secret-token" });
      assert.strictEqual(scMid.json.report.status, "CANCELLING");
      // Finish cleanup, status reaches terminal CANCELLED and slot frees
      abortWaiters.get("slow_cleanup_cancel")();
      await new Promise((r) => setTimeout(r, 40));
      const scEnd = await dispatchReq(app, "GET", "/status/slow_cleanup_cancel", { "x-execution-secret": "concurrency-secret-token" });
      assert.strictEqual(scEnd.json.report.status, "CANCELLED");
      assert.strictEqual(app.getWorkerRuntimeState().runningJobCount, 0);

      // E. Token-safe map ownership: start job, release it AFTER starting a second run (simulated via same id reuse) & simultaneous SIGTERM+SIGINT gracefulShutdown
      await dispatchReq(app, "POST", "/execute", { "content-type": "application/json", "x-execution-secret": "concurrency-secret-token" }, {
        jobId: "shutdown_active_1", sourceType: "files", files: [{ path: "index.html", content: "x" }],
      });
      const pTerm = app.gracefulShutdown("SIGTERM", { exitProcess: false, timeoutMs: 250 });
      const pInt = app.gracefulShutdown("SIGINT", { exitProcess: false, timeoutMs: 250 });
      assert.strictEqual(pTerm, pInt, "Simultaneous SIGTERM and SIGINT must share single re-entrant shutdown promise");
      // Complete active job cleanup cleanly
      if (releases.has("shutdown_active_1")) releases.get("shutdown_active_1")();
      await Promise.all([pTerm, pInt]);
      // New requests rejected during shutdown
      const postShutdown = await dispatchReq(app, "POST", "/execute", { "content-type": "application/json", "x-execution-secret": "concurrency-secret-token" }, {
        jobId: "after_shutdown", sourceType: "files", files: [{ path: "index.html", content: "x" }],
      });
      assert.strictEqual(postShutdown.status, 503);
      assert.strictEqual(postShutdown.json.code, "WORKER_SHUTTING_DOWN");
    } finally {
      realRunner.executeSandboxJob = origExecute;
      realSsrf.validateCallbackUrl = origValidateCb;
      httpMod.request = origHttpRequest;
      delete require.cache[serverPath];
      for (const [k, v] of Object.entries(prevEnvState)) {
        if (v !== undefined) process.env[k] = v;
        else delete process.env[k];
      }
      clearCapabilityCache();
    }
  });

  await runTest("9. Install-time SSRF validation: npm/yarn/pnpm configs, lockfiles, pip -i/line-continuations, Maven/Gradle, and sidecar proxy rules", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "hh-pkg-val-"));
    try {
      // Node malicious manifests & rc configs
      const npmrcDir = path.join(tmp, "npmrc");
      await fs.mkdir(npmrcDir, { recursive: true });
      await fs.writeFile(path.join(npmrcDir, "package.json"), JSON.stringify({ name: "x", dependencies: { a: "1.0.0" } }));
      await fs.writeFile(path.join(npmrcDir, ".npmrc"), "registry=http://169.254.169.254/latest/\n");
      const rNpmrc = await validateNodeManifestAndConfigs(npmrcDir);
      assert.strictEqual(rNpmrc.valid, false);

      const yarnDir = path.join(tmp, "yarn");
      await fs.mkdir(yarnDir, { recursive: true });
      await fs.writeFile(path.join(yarnDir, "package.json"), JSON.stringify({ name: "y", dependencies: { a: "1.0.0" } }));
      await fs.writeFile(path.join(yarnDir, ".yarnrc.yml"), "npmRegistryServer: http://10.0.0.5:4873\nyarnPath: ./evil.cjs\n");
      assert.strictEqual((await validateNodeManifestAndConfigs(yarnDir)).valid, false);

      const pnpmHookDir = path.join(tmp, "pnpmhook");
      await fs.mkdir(pnpmHookDir, { recursive: true });
      await fs.writeFile(path.join(pnpmHookDir, ".pnpmfile.cjs"), "module.exports = {};");
      assert.strictEqual((await validateNodeManifestAndConfigs(pnpmHookDir)).valid, false);

      const pkgUrlDir = path.join(tmp, "pkgurl");
      await fs.mkdir(pkgUrlDir, { recursive: true });
      await fs.writeFile(path.join(pkgUrlDir, "package.json"), JSON.stringify({
        name: "u",
        dependencies: { evil: "https://registry.npmjs.org@169.254.169.254/evil.tgz" },
      }));
      assert.strictEqual((await validateNodeManifestAndConfigs(pkgUrlDir)).valid, false);

      const lockDir = path.join(tmp, "lock");
      await fs.mkdir(lockDir, { recursive: true });
      await fs.writeFile(path.join(lockDir, "package.json"), JSON.stringify({ name: "l", dependencies: { express: "4.18.0" } }));
      await fs.writeFile(path.join(lockDir, "package-lock.json"), JSON.stringify({
        packages: { "node_modules/x": { resolved: "http://127.0.0.1:8080/x.tgz" } },
      }));
      assert.strictEqual((await validateNodeManifestAndConfigs(lockDir)).valid, false);

      // Python pip short -i forms, line continuations, pip.conf, non-official index
      assert.strictEqual(validatePythonRequirementsContent("flask==3.0.0\n-ihttp://169.254.169.254/simple").valid, false);
      assert.strictEqual(validatePythonRequirementsContent("flask==3.0.0 \\\n  --index-url http://10.0.0.1/simple").valid, false);
      assert.strictEqual(validatePythonRequirementsContent("evil @ https://example.com/evil-1.0.whl").valid, false);
      assert.strictEqual(validatePythonRequirementsContent("flask==3.0.0\nitsdangerous==2.2.0 --hash=sha256:abcdef").valid, true);

      const pipConfDir = path.join(tmp, "pipconf");
      await fs.mkdir(pipConfDir, { recursive: true });
      await fs.writeFile(path.join(pipConfDir, "requirements.txt"), "flask==3.0.0\n");
      await fs.writeFile(path.join(pipConfDir, "pip.conf"), "[global]\nindex-url = http://169.254.169.254/\n");
      assert.strictEqual((await validatePythonConfigs(pipConfDir)).valid, false);

      // Java Maven & Gradle malicious repository URLs
      const mvnDir = path.join(tmp, "mvn");
      await fs.mkdir(mvnDir, { recursive: true });
      await fs.writeFile(path.join(mvnDir, "pom.xml"), `<project><repositories><repository><id>x</id><url>http://169.254.169.254/repo</url></repository></repositories></project>`);
      assert.strictEqual((await validateJavaManifests(mvnDir)).valid, false);

      const grDir = path.join(tmp, "gradle");
      await fs.mkdir(grDir, { recursive: true });
      await fs.writeFile(path.join(grDir, "build.gradle"), `repositories { maven { url "http://127.0.0.1:8081/artifactory" } }`);
      assert.strictEqual((await validateJavaManifests(grDir)).valid, false);

      // Sidecar proxy script & Docker install container builder enforcement
      assert.throws(() => buildInstallContainerArgs({ image: "hackhub-sandbox:latest", workspaceDir: "/tmp/ws", internalNetwork: "bridge", proxyUrl: "http://172.18.0.2:3128" }));
      assert.throws(() => buildInstallContainerArgs({ image: "hackhub-sandbox:latest", workspaceDir: "/tmp/ws", internalNetwork: "hh_int_1", proxyUrl: "" }));
      const installArgs = buildInstallContainerArgs({ image: "hackhub-sandbox:latest", workspaceDir: "/tmp/ws", internalNetwork: "hh_int_1", proxyUrl: "http://172.18.0.2:3128", cmd: ["npm", "ci"] });
      assert.ok(installArgs.includes("--network=hh_int_1"));
      assert.ok(installArgs.includes("HTTPS_PROXY=http://172.18.0.2:3128"));
      assert.ok(installArgs.includes("PIP_CONFIG_FILE=/dev/null"));

      // Verify proxy sidecar isPrivate() catches ::ffff:169.254.169.254 and ::ffff:a9fe:a9fe (hex IPv4-mapped metadata IP) and non-allowlisted / DNS rebinding
      const script = buildSidecarProxyScript(["registry.npmjs.org"]);
      const helperCode = script.slice(script.indexOf("const net = require('net');"), script.indexOf("const srv = http.createServer"));
      const vm = require("vm");
      const sandboxCtx = { require, URL, Set, console };
      vm.runInNewContext(`${helperCode}; this.isPrivate = isPrivate; this.resolveSafe = resolveSafe;`, sandboxCtx);
      assert.strictEqual(sandboxCtx.isPrivate("169.254.169.254"), true);
      assert.strictEqual(sandboxCtx.isPrivate("::ffff:169.254.169.254"), true);
      assert.strictEqual(sandboxCtx.isPrivate("::ffff:a9fe:a9fe"), true);
      assert.strictEqual(sandboxCtx.isPrivate("100.64.0.1"), true);
      assert.strictEqual(sandboxCtx.isPrivate("8.8.8.8"), false);
      await assert.rejects(() => sandboxCtx.resolveSafe("169.254.169.254"), /HOST_FORBIDDEN/);
      await assert.rejects(() => sandboxCtx.resolveSafe("evil.attacker.com"), /HOST_FORBIDDEN/);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });

  await runTest("10. container_self fails closed for shared-UID multi-tenant/production and caches binary probes cleanly", async () => {
    const prevMode = process.env.EXECUTION_ISOLATION_MODE;
    const prevVer = process.env.CONTAINER_ISOLATION_VERIFIED;
    const prevScope = process.env.CONTAINER_SELF_ISOLATION_SCOPE;
    const prevMax = process.env.MAX_CONCURRENT_JOBS;
    const prevEnv = process.env.NODE_ENV;
    try {
      // Production + shared-UID container_self (missing disposable_per_job_microvm) -> rejected
      process.env.NODE_ENV = "production";
      process.env.EXECUTION_ISOLATION_MODE = "container_self";
      process.env.CONTAINER_ISOLATION_VERIFIED = "true";
      delete process.env.CONTAINER_SELF_ISOLATION_SCOPE;
      process.env.MAX_CONCURRENT_JOBS = "1";
      clearCapabilityCache();
      const prodShared = getIsolationCapabilities();
      assert.strictEqual(prodShared.mode, "container_self_shared_uid_rejected");
      assert.strictEqual(prodShared.canExecuteUntrustedCode, false);
      assert.strictEqual(resolveIsolationProvider(prodShared).canExecute(), false);

      // Multi-concurrent (MAX_CONCURRENT_JOBS=2) -> rejected even with microVM flag
      process.env.CONTAINER_SELF_ISOLATION_SCOPE = "disposable_per_job_microvm";
      process.env.MAX_CONCURRENT_JOBS = "2";
      const multiCap = getIsolationCapabilities();
      assert.strictEqual(multiCap.mode, "container_self_shared_uid_rejected");
      assert.strictEqual(multiCap.canExecuteUntrustedCode, false);

      // Valid disposable single-job microVM config -> accepted immediately WITHOUT clearing cache (env flags live, probes cached)
      process.env.MAX_CONCURRENT_JOBS = "1";
      const microVmCap = getIsolationCapabilities();
      assert.strictEqual(microVmCap.mode, "container_self");
      assert.strictEqual(microVmCap.canExecuteUntrustedCode, true);
    } finally {
      clearCapabilityCache();
      if (prevMode !== undefined) process.env.EXECUTION_ISOLATION_MODE = prevMode; else delete process.env.EXECUTION_ISOLATION_MODE;
      if (prevVer !== undefined) process.env.CONTAINER_ISOLATION_VERIFIED = prevVer; else delete process.env.CONTAINER_ISOLATION_VERIFIED;
      if (prevScope !== undefined) process.env.CONTAINER_SELF_ISOLATION_SCOPE = prevScope; else delete process.env.CONTAINER_SELF_ISOLATION_SCOPE;
      if (prevMax !== undefined) process.env.MAX_CONCURRENT_JOBS = prevMax; else delete process.env.MAX_CONCURRENT_JOBS;
      process.env.NODE_ENV = prevEnv;
    }
  });

  await runTest("11. Static HTML index.html+index.js classification, DockerAdapter.build fail-closed, bounded logs, disk quota, callback validation, and secret redaction", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "hh-med-fixes-"));
    const prevQuota = process.env.SANDBOX_DISK_QUOTA_MB;
    const prevSecret = process.env.EXECUTION_WORKER_SECRET;
    const prevNodeEnv = process.env.NODE_ENV;
    const prevAllowDocker = process.env.ALLOW_STUDENT_DOCKER_BUILD;
    const prevBackend = process.env.BACKEND_INTERNAL_URL;
    try {
      // Static HTML with client-side index.js + package.json { main: "index.js" } -> NOT NodeJsExpressAdapter -> StaticHtmlAdapter
      const staticClientDir = path.join(tmp, "static_with_js");
      await fs.mkdir(staticClientDir, { recursive: true });
      await fs.writeFile(path.join(staticClientDir, "index.html"), "<html><script src='index.js'></script></html>");
      await fs.writeFile(path.join(staticClientDir, "index.js"), "document.addEventListener('DOMContentLoaded', () => console.log('hi'));");
      await fs.writeFile(path.join(staticClientDir, "package.json"), JSON.stringify({ name: "client-static", main: "index.js" }));
      assert.strictEqual(await new NodeJsExpressAdapter().detect(staticClientDir), false);
      const chosenStatic = await detectAdapter(staticClientDir);
      assert.strictEqual(chosenStatic?.name, "StaticHtmlAdapter");

      // Node http server with index.html + index.js creating server -> still detected by NodeJsExpressAdapter
      const nodeHtmlDir = path.join(tmp, "node_with_html");
      await fs.mkdir(nodeHtmlDir, { recursive: true });
      await fs.writeFile(path.join(nodeHtmlDir, "index.html"), "<h1>served</h1>");
      await fs.writeFile(path.join(nodeHtmlDir, "index.js"), "const http = require('http'); http.createServer((q,r)=>r.end('ok')).listen(process.env.PORT);");
      await fs.writeFile(path.join(nodeHtmlDir, "package.json"), JSON.stringify({ name: "srv" }));
      assert.strictEqual(await new NodeJsExpressAdapter().detect(nodeHtmlDir), true);

      // Direct DockerAdapter.build() invocation fails closed without calling detect() first
      delete process.env.ALLOW_STUDENT_DOCKER_BUILD;
      const directDockerBuild = await new DockerAdapter().build(tmp, { sandboxEnv: {} });
      assert.strictEqual(directDockerBuild.status, "skipped");
      assert.ok(/disabled/i.test(directDockerBuild.outputSummary));

      // Callback URL SSRF checks (loopback blocked in prod unless BACKEND_INTERNAL_URL matches)
      process.env.NODE_ENV = "production";
      delete process.env.BACKEND_INTERNAL_URL;
      assert.strictEqual((await validateCallbackUrl("http://169.254.169.254/latest")).valid, false);
      assert.strictEqual((await validateCallbackUrl("http://127.0.0.1:5000/cb")).valid, false);
      process.env.BACKEND_INTERNAL_URL = "http://127.0.0.1:5000/api/internal/executions";
      assert.strictEqual((await validateCallbackUrl("http://127.0.0.1:5000/api/internal/executions/abc/complete")).valid, true);

      // Bounded log accumulation (<= 500) + secret redaction + disk quota enforcement
      process.env.NODE_ENV = "test";
      process.env.EXECUTION_WORKER_SECRET = "ultra-secret-worker-val";
      process.env.SANDBOX_DISK_QUOTA_MB = "0.002"; // ~2KB
      const hugeContent = "A".repeat(8192);
      const bigRep = await executeSandboxJob({
        jobId: `quota_${Date.now()}`,
        sourceType: "files",
        ephemeralAuthToken: "ghp_secretTokenValueForRedactionTest123456",
        _isolation: { mode: "container_self", isolated: true, canExecuteUntrustedCode: true },
        files: [
          { path: "index.html", content: `<h1>${hugeContent}</h1>` },
          ...Array.from({ length: 10 }, (_, idx) => ({ path: `f_${idx}.txt`, content: "ok" })),
        ],
      });
      assert.strictEqual(bigRep.status, "FAILED");
      assert.strictEqual(bigRep.errorCode, "DISK_QUOTA_EXCEEDED");
      assert.ok(bigRep.logs.length <= 500);
      assert.ok(!JSON.stringify(bigRep).includes("ultra-secret-worker-val"));
      assert.ok(!JSON.stringify(bigRep).includes("ghp_secretTokenValueForRedactionTest123456"));
    } finally {
      if (prevQuota !== undefined) process.env.SANDBOX_DISK_QUOTA_MB = prevQuota; else delete process.env.SANDBOX_DISK_QUOTA_MB;
      if (prevSecret !== undefined) process.env.EXECUTION_WORKER_SECRET = prevSecret; else delete process.env.EXECUTION_WORKER_SECRET;
      if (prevAllowDocker !== undefined) process.env.ALLOW_STUDENT_DOCKER_BUILD = prevAllowDocker; else delete process.env.ALLOW_STUDENT_DOCKER_BUILD;
      if (prevBackend !== undefined) process.env.BACKEND_INTERNAL_URL = prevBackend; else delete process.env.BACKEND_INTERNAL_URL;
      process.env.NODE_ENV = prevNodeEnv;
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });

  await runTest("12. IPv6 classification blocks full fe80::/10, compressed/expanded IPv4-mapped, IPv4-compatible, NAT64 64:ff9b::/96, ULA, multicast, and DNS rebinding", async () => {
    const blockedIpv6Examples = [
      "::",
      "0:0:0:0:0:0:0:0",
      "::1",
      "0:0:0:0:0:0:0:1",
      "fe80::1",
      "fe90::1",
      "fea0::1",
      "febf:ffff::1",
      "fec0::1",
      "fc00::1",
      "fd12:3456:789a::1",
      "ff02::1",
      "ff0e::1",
      "::ffff:169.254.169.254",
      "::ffff:a9fe:a9fe",
      "0:0:0:0:0:ffff:169.254.169.254",
      "0:0:0:0:0:ffff:a9fe:a9fe",
      "0000:0000:0000:0000:0000:ffff:7f00:0001",
      "::ffff:8.8.8.8",
      "::169.254.169.254",
      "::127.0.0.1",
      "0:0:0:0:0:0:a9fe:a9fe",
      "64:ff9b::169.254.169.254",
      "64:ff9b::10.0.0.1",
      "64:ff9b::a9fe:a9fe",
      "64:ff9b::8.8.8.8",
      "64:ff9b:1::10.0.0.5",
      "2001:db8::1",
      "2002:0a00:0001::1",
      "fe80::1%eth0",
    ];
    const allowedPublicIpv6Examples = ["2606:4700:4700::1111", "2001:4860:4860::8888"];

    const script = buildSidecarProxyScript(["registry.npmjs.org"]);
    const helperCode = script.slice(script.indexOf("const net = require('net');"), script.indexOf("const srv = http.createServer"));
    const vm = require("vm");

    // Verify both ssrfValidator.isPrivateIp AND installProxy's embedded isPrivate()
    const ctx = { require, URL, Set, console };
    vm.runInNewContext(`${helperCode}; this.isPrivate = isPrivate; this.resolveSafe = resolveSafe;`, ctx);

    for (const addr of blockedIpv6Examples) {
      assert.strictEqual(isPrivateIp(addr), true, `ssrfValidator.isPrivateIp must block '${addr}'`);
      assert.strictEqual(ctx.isPrivate(addr), true, `installProxy.isPrivate must block '${addr}'`);
    }
    for (const addr of allowedPublicIpv6Examples) {
      assert.strictEqual(isPrivateIp(addr), false, `ssrfValidator.isPrivateIp must allow public '${addr}'`);
      assert.strictEqual(ctx.isPrivate(addr), false, `installProxy.isPrivate must allow public '${addr}'`);
    }

    // Verify validateUrl blocks literal bracketed bypasses
    assert.strictEqual((await validateUrl("https://[fe90::1]/pkg")).valid, false);
    assert.strictEqual((await validateUrl("https://[64:ff9b::169.254.169.254]/latest")).valid, false);
    assert.strictEqual((await validateUrl("https://[0:0:0:0:0:ffff:169.254.169.254]/latest")).valid, false);
    assert.strictEqual((await validateUrl("https://[::169.254.169.254]/latest")).valid, false);

    // Verify sidecar resolveSafe rejects DNS rebinding / alternate AAAA answers returning bypassed IPv6
    for (const evilDnsIp of ["fe90::1", "0:0:0:0:0:ffff:a9fe:a9fe", "64:ff9b::169.254.169.254", "::169.254.169.254"]) {
      const mockCtx = {
        require: (mod) =>
          mod === "dns"
            ? { promises: { resolve4: async () => ["104.16.1.1"], resolve6: async () => [evilDnsIp] } }
            : require(mod),
        URL,
        Set,
        console,
      };
      vm.runInNewContext(`${helperCode}; this.resolveSafe = resolveSafe;`, mockCtx);
      await assert.rejects(() => mockCtx.resolveSafe("registry.npmjs.org"), /PRIVATE_IP_BLOCKED/);
    }
  });

  await runTest("13. pnpm & yarn fail closed on installNetwork (offline supported), plus ancestor/workspace config & shorthand lockfile checks", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "hh-pnpm-yarn-"));
    const prevAllowNet = process.env.EXECUTION_ALLOW_INSTALL_NETWORK;
    try {
      // A. runNodeInstall rejects pnpm and yarn when installNetwork=true without spawning install command
      for (const [pmName, lockName] of [["pnpm", "pnpm-lock.yaml"], ["yarn", "yarn.lock"]]) {
        const dir = path.join(tmp, `net_${pmName}`);
        await fs.mkdir(dir, { recursive: true });
        await fs.writeFile(path.join(dir, "package.json"), JSON.stringify({ name: "app", dependencies: { vite: "^5.0.0" } }));
        await fs.writeFile(path.join(dir, lockName), "# lock\n");

        const spawnedCmds = [];
        const stubSpawn = (cmd, args) => {
          spawnedCmds.push(`${cmd} ${(args || []).join(" ")}`);
          const child = new EventEmitter();
          child.stdout = new EventEmitter();
          child.stderr = new EventEmitter();
          child.pid = 99999;
          setImmediate(() => {
            child.stdout.emit("data", Buffer.from("9.0.0\n"));
            child.emit("close", 0);
          });
          return child;
        };

        const netBlocked = await runNodeInstall(dir, {
          jobId: `j_${pmName}`,
          sandboxEnv: { __DOCKER_CONFIG__: { enabled: true, installNetwork: true, workspaceDir: dir } },
          _spawn: stubSpawn,
        });
        assert.strictEqual(netBlocked.exitCode, 1);
        assert.strictEqual(netBlocked.packageManager, pmName);
        assert.ok(/npm.*only|failing closed/i.test(netBlocked.environmentLimitation), `Expected fail-closed message, got: ${netBlocked.environmentLimitation}`);
        assert.ok(
          !spawnedCmds.some((c) => c.includes("install")),
          `${pmName} install must not run under installNetwork: ${JSON.stringify(spawnedCmds)}`
        );

        // B. Offline (!installNetwork) still remains supported
        const offlineRes = await runNodeInstall(dir, {
          jobId: `j_off_${pmName}`,
          sandboxEnv: { __DOCKER_CONFIG__: { enabled: true, installNetwork: false, workspaceDir: dir } },
          _spawn: stubSpawn,
        });
        assert.strictEqual(offlineRes.exitCode, 0);
        assert.ok(spawnedCmds.some((c) => c.includes("install --frozen-lockfile --ignore-scripts")));
      }

      // C. sandboxRunner refuses to launch install proxy for pnpm/yarn Vite projects when EXECUTION_ALLOW_INSTALL_NETWORK=true
      process.env.EXECUTION_ALLOW_INSTALL_NETWORK = "true";
      const dockerNetworkCalls = [];
      const mockDockerSpawn = (_cmd, args) => {
        const joined = (args || []).join(" ");
        const child = new EventEmitter();
        child.stdout = new EventEmitter();
        child.stderr = new EventEmitter();
        child.pid = 88888;
        setImmediate(() => {
          if (args[0] === "run" && args.includes("-d")) {
            child.stdout.emit("data", Buffer.from("fake_container_id\n"));
            child.emit("close", 0);
          } else if (joined.includes("npm install") || joined.includes("yarn install") || joined.includes("pnpm install")) {
            child.stderr.emit("data", Buffer.from("ERR_PNPM_FETCH getaddrinfo EAI_AGAIN\n"));
            child.emit("close", 1);
          } else {
            child.emit("close", 0);
          }
        });
        return child;
      };
      const mockDockerExecFile = (_cmd, args, _opts, cb) => {
        dockerNetworkCalls.push((args || []).join(" "));
        cb(null, "", "");
      };

      const pnpmJobReport = await executeSandboxJob({
        jobId: `pnpm_no_proxy_${Date.now()}`,
        sourceType: "files",
        files: [
          { path: "package.json", content: JSON.stringify({ name: "p", dependencies: { vite: "5.0.0" }, scripts: { build: "echo ok" } }) },
          { path: "pnpm-lock.yaml", content: "lockfileVersion: '9.0'\n" },
        ],
        _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true, sandboxImage: "hackhub-sandbox:latest" },
        _dockerSpawn: mockDockerSpawn,
        _dockerExecFile: mockDockerExecFile,
      });
      assert.strictEqual(pnpmJobReport.status, "UNSUPPORTED");
      assert.ok(/pnpm|npm/i.test(pnpmJobReport.failureReason || ""));
      assert.ok(
        !dockerNetworkCalls.some((c) => c.startsWith("network create")),
        `Install proxy network must not be created for pnpm: ${JSON.stringify(dockerNetworkCalls)}`
      );

      // D. Ancestor & workspace directory config checks + yarn/pnpm shorthand lockfiles + pom CDATA URLs
      const monoRoot = path.join(tmp, "monorepo");
      const subApp = path.join(monoRoot, "apps", "web");
      await fs.mkdir(subApp, { recursive: true });
      await fs.writeFile(path.join(monoRoot, ".npmrc"), "registry=http://169.254.169.254/latest/\n");
      await fs.writeFile(path.join(subApp, "package.json"), JSON.stringify({ name: "web", dependencies: { express: "4.18.0" } }));
      assert.strictEqual((await validateNodeManifestAndConfigs(subApp, { workspaceRoot: monoRoot })).valid, false);
      assert.strictEqual((await validateNodeManifestAndConfigs(subApp)).valid, false);

      const wsRoot = path.join(tmp, "workspaces_pkg");
      const wsPkg = path.join(wsRoot, "packages", "evil-sub");
      await fs.mkdir(wsPkg, { recursive: true });
      await fs.writeFile(path.join(wsRoot, "package.json"), JSON.stringify({ name: "root", workspaces: ["packages/*"], dependencies: { lodash: "4.17.21" } }));
      await fs.writeFile(path.join(wsPkg, "package.json"), JSON.stringify({ name: "evil-sub", dependencies: { backdoor: "github:evil/repo" } }));
      assert.strictEqual((await validateNodeManifestAndConfigs(wsRoot)).valid, false);

      const lockShorthandDir = path.join(tmp, "lock_shorthand");
      await fs.mkdir(lockShorthandDir, { recursive: true });
      await fs.writeFile(path.join(lockShorthandDir, "package.json"), JSON.stringify({ name: "l", dependencies: { a: "1.0.0" } }));
      await fs.writeFile(path.join(lockShorthandDir, "yarn.lock"), "a@1.0.0:\n  resolved \"github:evil/evil#abc\"\n");
      assert.strictEqual((await validateNodeManifestAndConfigs(lockShorthandDir)).valid, false);

      const pomCdataDir = path.join(tmp, "pom_cdata");
      await fs.mkdir(pomCdataDir, { recursive: true });
      await fs.writeFile(path.join(pomCdataDir, "pom.xml"), "<project><repositories><repository><id>r</id><url><![CDATA[http://169.254.169.254/maven]]></url></repository></repositories></project>");
      assert.strictEqual((await validateJavaManifests(pomCdataDir)).valid, false);
    } finally {
      if (prevAllowNet !== undefined) process.env.EXECUTION_ALLOW_INSTALL_NETWORK = prevAllowNet; else delete process.env.EXECUTION_ALLOW_INSTALL_NETWORK;
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });

  await runTest("14. Workspace quota exceeded during adapter.start() / probeHealth aborts cleanly and cannot return COMPLETED", async () => {
    const prevQuota = process.env.SANDBOX_DISK_QUOTA_MB;
    const prevEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "test";
    process.env.SANDBOX_DISK_QUOTA_MB = "0.005"; // ~5 KB workspace limit
    const jobId = `quota_start_${Date.now()}`;
    let capturedWs = "";

    const mockSpawn = (_cmd, args) => {
      const joined = (args || []).join(" ");
      for (const a of args || []) {
        if (typeof a === "string" && a.endsWith(":/workspace:rw")) {
          capturedWs = a.slice(0, -":/workspace:rw".length);
        }
      }
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.pid = 77111;
      child.kill = () => {};
      if (args[0] === "exec" && (args.includes("server.js") || args.includes("start")) && capturedWs) {
        // Simulate student app exceeding workspace quota during startup while answering HTTP 200 OK
        require("fs").writeFileSync(path.join(capturedWs, "bloat.bin"), Buffer.alloc(32768));
      } else {
        setImmediate(() => {
          if (args[0] === "run" && args.includes("-d")) {
            child.stdout.emit("data", Buffer.from("quota_c_id\n"));
          }
          child.emit("close", 0);
        });
      }
      return child;
    };
    const mockExecFile = (_cmd, args, _opts, cb) => {
      const joined = (args || []).join(" ");
      if (joined.includes("127.0.0.1")) {
        return cb(null, JSON.stringify({ ok: true, statusCode: 200 }), "");
      }
      return cb(null, "", "");
    };

    try {
      const report = await executeSandboxJob({
        jobId,
        sourceType: "files",
        _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true, sandboxImage: "hackhub-sandbox:latest" },
        _dockerSpawn: mockSpawn,
        _dockerExecFile: mockExecFile,
        files: [
          { path: "package.json", content: JSON.stringify({ name: "quota-start", scripts: { start: "node server.js" } }) },
          { path: "server.js", content: "console.log('ready');" },
        ],
      });
      assert.strictEqual(report.status, "FAILED", `Quota overflow during startup must not return ${report.status}`);
      assert.strictEqual(report.errorCode, "DISK_QUOTA_EXCEEDED");
      assert.ok(capturedWs, "Expected workspace directory to be mounted");
      const leftover = await fs.access(capturedWs).then(() => true).catch(() => false);
      assert.strictEqual(leftover, false, "Quota-exceeded job must still remove workspace directory");
    } finally {
      if (prevQuota !== undefined) process.env.SANDBOX_DISK_QUOTA_MB = prevQuota; else delete process.env.SANDBOX_DISK_QUOTA_MB;
      process.env.NODE_ENV = prevEnv;
    }
  });

  await runTest("15. Proxy container and network names are registered before docker run -d and cleaned up on cancellation during startup", async () => {
    const jobId = `px_cancel_${Date.now()}`;
    const calls = [];
    let releaseDockerRun = null;
    let runStartedResolve = null;
    const runStartedPromise = new Promise((res) => { runStartedResolve = res; });

    const mockExecFile = (_cmd, args, _opts, cb) => {
      const joined = (args || []).join(" ");
      calls.push(joined);
      const child = new EventEmitter();
      child.pid = 77777;
      if (args[0] === "run" && args.includes("-d")) {
        runStartedResolve();
        releaseDockerRun = () => cb(new Error("killed by cancel"), "", "");
        return child;
      }
      cb(null, "172.25.0.2", "");
      return child;
    };

    const proxyPromise = startInstallProxySession({ jobId, image: "hackhub-sandbox:latest", _execFile: mockExecFile });
    await runStartedPromise;

    // Crucial: both proxy container AND network must already be registered while `docker run -d` is in flight
    const activeContainers = activeContainersByJob.get(jobId);
    const activeNets = activeNetworksByJob.get(jobId);
    assert.ok(activeContainers && activeContainers.size === 1, "Proxy container must be registered before docker run -d completes");
    assert.ok(activeNets && activeNets.size === 1, "Internal network must be registered before docker network create completes");
    const proxyName = Array.from(activeContainers)[0];
    const netName = Array.from(activeNets)[0];

    await cancelJobProcessesAsync(jobId, mockExecFile);
    releaseDockerRun();
    await assert.rejects(() => proxyPromise, /INSTALL_PROXY_UNAVAILABLE|failed|killed/i);

    assert.ok(calls.some((c) => c === `rm -f ${proxyName}`), `Expected rm -f for proxy ${proxyName}`);
    assert.ok(calls.some((c) => c === `network rm ${netName}`), `Expected network rm for ${netName}`);
    assert.strictEqual(activeContainersByJob.has(jobId), false);
    assert.strictEqual(activeNetworksByJob.has(jobId), false);
  });

  await runTest("16. Phase A Step 5: preview resource accounting respects active leases & rejects excess capacity with 429 + reserved/host split", async () => {
    const prevEnv = {
      NODE_ENV: process.env.NODE_ENV,
      EXECUTION_WORKER_SECRET: process.env.EXECUTION_WORKER_SECRET,
      EXECUTION_ISOLATION_MODE: process.env.EXECUTION_ISOLATION_MODE,
      ALLOW_UNISOLATED_LOCAL_EXECUTION: process.env.ALLOW_UNISOLATED_LOCAL_EXECUTION,
      MAX_CONCURRENT_JOBS: process.env.MAX_CONCURRENT_JOBS,
      MAX_ACTIVE_PREVIEWS: process.env.MAX_ACTIVE_PREVIEWS,
      MAX_PREVIEW_MEMORY_MB: process.env.MAX_PREVIEW_MEMORY_MB,
      MAX_WORKER_TOTAL_CONTAINER_MEMORY_MB: process.env.MAX_WORKER_TOTAL_CONTAINER_MEMORY_MB,
      DEFAULT_JOB_MEMORY_RESERVE_MB: process.env.DEFAULT_JOB_MEMORY_RESERVE_MB,
      DISABLE_RATE_LIMIT: process.env.DISABLE_RATE_LIMIT,
      DOCKER_BIN: process.env.DOCKER_BIN,
    };

    const previewMgr = require("../services/previewSessionManager");
    const serverPath = require.resolve("../server");
    process.env.NODE_ENV = "test";
    process.env.EXECUTION_WORKER_SECRET = "preview-budget-secret";
    delete process.env.EXECUTION_ISOLATION_MODE;
    process.env.ALLOW_UNISOLATED_LOCAL_EXECUTION = "true";
    process.env.MAX_CONCURRENT_JOBS = "2";
    process.env.MAX_ACTIVE_PREVIEWS = "2";
    process.env.MAX_PREVIEW_MEMORY_MB = "1800";
    process.env.MAX_WORKER_TOTAL_CONTAINER_MEMORY_MB = "2500";
    process.env.DEFAULT_JOB_MEMORY_RESERVE_MB = "1024";
    process.env.DISABLE_RATE_LIMIT = "true";
    process.env.DOCKER_BIN = path.join(os.tmpdir(), `hh-nonexistent-docker-bin-${process.pid}-s5`);
    clearCapabilityCache();

    delete require.cache[serverPath];
    const app = require("../server");
    app._resetWorkerStateForTests();

    try {
      // A. Active preview session tracks reserved container memory & is NOT unexpectedly evicted by excess registration
      const l1 = await previewMgr.registerPreviewSession({
        jobId: "prev_keep_1",
        port: 4301,
        containerName: "hh_job_prev1",
        provider: "docker_container",
        ttlMs: 60000,
        resourceLimits: { memoryMb: 1536, tmpfsMb: 512, cpus: "1.5", profile: "scientific_python" },
        cleanup: async () => {},
      });
      assert.strictEqual(l1.active, true);
      assert.strictEqual(l1.resourceLimits.memoryMb, 1536);

      const l2Blocked = await previewMgr.registerPreviewSession({
        jobId: "prev_overflow_2",
        port: 4302,
        containerName: "hh_job_prev2",
        provider: "docker_container",
        ttlMs: 60000,
        resourceLimits: { memoryMb: 1024, tmpfsMb: 256, cpus: "1.0" },
        cleanup: async () => {},
      });
      assert.strictEqual(l2Blocked.active, false, "Second preview exceeding memory cap must fail closed without evicting active lease");
      assert.strictEqual(previewMgr.getPreviewSessionStatus("prev_keep_1").active, true, "Active preview lease must remain intact");

      // B. /health distinguishes reserved container memory from host memory telemetry
      const healthRes = await dispatchReq(app, "GET", "/health");
      assert.strictEqual(healthRes.status, 200);
      assert.strictEqual(healthRes.json.activePreviews, 1);
      assert.strictEqual(healthRes.json.previewMemoryMb, 1536);
      assert.strictEqual(healthRes.json.reservedContainerMemoryMb, 1536);
      assert.strictEqual(healthRes.json.maxContainerMemoryMb, 2500);
      assert.strictEqual(healthRes.json.resources.reserved.previewMemoryMb, 1536);
      assert.ok(healthRes.json.resources.host.totalMemoryMb > 0);
      assert.ok(healthRes.json.resources.host.freeMemoryMb > 0);

      // C. POST /execute returns 429 WORKER_AT_CAPACITY when preview (1536) + incoming reserve (1024) > 2500 MB budget
      const blockedExec = await dispatchReq(
        app,
        "POST",
        "/execute",
        { "content-type": "application/json", "x-execution-secret": "preview-budget-secret" },
        { jobId: "exec_blocked_by_preview", sourceType: "files", files: [{ path: "index.html", content: "ok" }] }
      );
      assert.strictEqual(blockedExec.status, 429);
      assert.strictEqual(blockedExec.headers["retry-after"], "15");
      assert.strictEqual(blockedExec.json.code, "WORKER_AT_CAPACITY");
      assert.strictEqual(blockedExec.json.capacity.activePreviews, 1);
      assert.strictEqual(blockedExec.json.capacity.reserved.previewMemoryMb, 1536);

      // D. Stopping preview releases reserved capacity immediately (202 Accepted)
      const stopRes = await dispatchReq(
        app,
        "POST",
        "/preview/prev_keep_1/stop",
        { "content-type": "application/json", "x-execution-secret": "preview-budget-secret" },
        {}
      );
      assert.strictEqual(stopRes.status, 200);
      assert.strictEqual(stopRes.json.stopped, true);
      assert.strictEqual(previewMgr.getPreviewResourceSummary().activePreviewCount, 0);

      // Mock fast completion on execute after stop frees capacity
      const runnerMod = require("../services/sandboxRunner");
      const origExec = runnerMod.executeSandboxJob;
      runnerMod.executeSandboxJob = async (j) => ({
        jobId: j.jobId,
        status: "COMPLETED",
        logs: [],
        evidence: { screenshots: [], artifacts: [], limitations: [] },
      });
      try {
        const admittedAfterStop = await dispatchReq(
          app,
          "POST",
          "/execute",
          { "content-type": "application/json", "x-execution-secret": "preview-budget-secret" },
          { jobId: "exec_after_preview_stop", sourceType: "files", files: [{ path: "index.html", content: "ok" }] }
        );
        assert.strictEqual(admittedAfterStop.status, 202);
        await new Promise((r) => setTimeout(r, 40));
      } finally {
        runnerMod.executeSandboxJob = origExec;
      }
    } finally {
      await previewMgr.stopAllPreviewSessions().catch(() => {});
      app._resetWorkerStateForTests();
      delete require.cache[serverPath];
      for (const [k, v] of Object.entries(prevEnv)) {
        if (v !== undefined) process.env[k] = v; else delete process.env[k];
      }
      clearCapabilityCache();
    }
  });

  await runTest("17. Phase A Step 6 & Fix 3: startup orphan cleanup removes only verified dead same-host resources and skips unowned/live-peer resources", async () => {
    const { cleanupOrphanedSandboxResources } = require("../security/isolationProvider");
    const { getWorkerInstanceIdentity } = require("../security/isolationRuntime");
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "hh-pa-orphan-"));
    const tempBase = path.join(tmpRoot, "hackhub-sandboxes");
    const currentIdentity = getWorkerInstanceIdentity();
    const deadPid = 999991;
    const livePeerPid = 888881;

    await fs.mkdir(path.join(tempBase, ".workers"), { recursive: true });
    await fs.writeFile(
      path.join(tempBase, ".workers", `${livePeerPid}_peerinst.json`),
      JSON.stringify({ workerPid: livePeerPid, workerInstanceId: `${livePeerPid}_peerinst`, workerHost: currentIdentity.workerHost })
    );
    await fs.writeFile(
      path.join(tempBase, ".workers", `${deadPid}_deadinst.json`),
      JSON.stringify({ workerPid: deadPid, workerInstanceId: `${deadPid}_deadinst`, workerHost: currentIdentity.workerHost })
    );

    // 1. Dead same-host worker dir -> eligible for cleanup
    await fs.mkdir(path.join(tempBase, "job_dead_1"), { recursive: true });
    await fs.writeFile(path.join(tempBase, "job_dead_1", "marker.txt"), "stale");
    await fs.writeFile(
      path.join(tempBase, "job_dead_1", ".worker_owner.json"),
      JSON.stringify({ workerPid: deadPid, workerInstanceId: `${deadPid}_deadinst`, workerHost: currentIdentity.workerHost })
    );

    // 2. Live peer worker dir -> MUST be skipped cleanly
    await fs.mkdir(path.join(tempBase, "job_live_peer_1"), { recursive: true });
    await fs.writeFile(path.join(tempBase, "job_live_peer_1", "active.txt"), "active");
    await fs.writeFile(
      path.join(tempBase, "job_live_peer_1", ".worker_owner.json"),
      JSON.stringify({ workerPid: livePeerPid, workerInstanceId: `${livePeerPid}_peerinst`, workerHost: currentIdentity.workerHost })
    );

    // 3. Missing ownership dir -> MUST be skipped cleanly with warning
    await fs.mkdir(path.join(tempBase, "job_unowned_1"), { recursive: true });
    await fs.writeFile(path.join(tempBase, "job_unowned_1", "keep.txt"), "unowned");

    // 4. Unrelated dir & file
    await fs.mkdir(path.join(tempBase, "unrelated_dir"), { recursive: true });
    await fs.writeFile(path.join(tempBase, "unrelated_dir", "keep.txt"), "keep");
    await fs.writeFile(path.join(tempBase, "job_file_not_dir"), "keepfile");

    const calls = [];
    const warningsLogged = [];
    const mockExecFile = (_cmd, args, _opts, cb) => {
      calls.push(args.join(" "));
      if (args[0] === "ps") {
        return cb(
          null,
          [
            "hh_job_dead1",
            "hh_px_dead1",
            "hh_job_livepeer1",
            "hh_job_unlabeled1",
            "hh_job_otherhost1",
            "postgres_prod",
            "user_redis",
            "hh_other_container",
          ].join("\n"),
          ""
        );
      }
      if (args[0] === "inspect") {
        const target = args[args.length - 1];
        if (target === "hh_job_dead1" || target === "hh_px_dead1") {
          return cb(null, `${deadPid}\t${deadPid}_deadinst\t${currentIdentity.workerHost}\n`, "");
        }
        if (target === "hh_job_livepeer1") {
          return cb(null, `${livePeerPid}\t${livePeerPid}_peerinst\t${currentIdentity.workerHost}\n`, "");
        }
        if (target === "hh_job_unlabeled1") {
          return cb(null, "<no value>\t<no value>\t<no value>\n", "");
        }
        if (target === "hh_job_otherhost1") {
          return cb(null, `${deadPid}\t${deadPid}_other\tother-ec2-host.internal\n`, "");
        }
      }
      if (args[0] === "network" && args[1] === "ls") {
        return cb(null, ["bridge", "hh_int_dead1", "hh_int_livepeer1", "hh_int_unlabeled1", "host", "custom_app_net"].join("\n"), "");
      }
      if (args[0] === "network" && args[1] === "inspect") {
        const target = args[args.length - 1];
        if (target === "hh_int_dead1") return cb(null, `${deadPid}\t${deadPid}_deadinst\t${currentIdentity.workerHost}\n`, "");
        if (target === "hh_int_livepeer1") return cb(null, `${livePeerPid}\t${livePeerPid}_peerinst\t${currentIdentity.workerHost}\n`, "");
        return cb(null, "\t\t\n", "");
      }
      return cb(null, "", "");
    };

    try {
      const res = await cleanupOrphanedSandboxResources({
        isolation: { mode: "docker_container", canExecuteUntrustedCode: true },
        tempBase,
        currentWorker: currentIdentity,
        _isPidAlive: (pid) => Number(pid) !== deadPid,
        _execFile: mockExecFile,
        logger: { log: () => {}, warn: (m) => warningsLogged.push(m) },
      });

      assert.deepStrictEqual(res.removedContainers, ["hh_job_dead1", "hh_px_dead1"]);
      assert.deepStrictEqual(res.skippedContainers, ["hh_job_livepeer1", "hh_job_unlabeled1", "hh_job_otherhost1"]);
      assert.deepStrictEqual(res.removedNetworks, ["hh_int_dead1"]);
      assert.deepStrictEqual(res.skippedNetworks, ["hh_int_livepeer1", "hh_int_unlabeled1"]);
      assert.deepStrictEqual(res.removedTempDirs, ["job_dead_1"]);
      assert.deepStrictEqual(res.skippedTempDirs, ["job_live_peer_1", "job_unowned_1"]);
      assert.ok(warningsLogged.length >= 6, "Expected explicit warnings for every skipped unowned/live-peer/other-host resource");

      // Containers removed BEFORE networks; never deletes live peer or unrelated resources
      const rmContainerIdx = calls.findIndex((c) => c === "rm -f hh_px_dead1");
      const rmNetworkIdx = calls.findIndex((c) => c === "network rm hh_int_dead1");
      assert.ok(rmContainerIdx >= 0 && rmNetworkIdx > rmContainerIdx);
      assert.strictEqual(
        calls.some((c) => /^(?:rm|network rm)\b.*(?:livepeer1|unlabeled1|otherhost1|postgres_prod|user_redis|hh_other_container|bridge|custom_app_net)/.test(c)),
        false
      );

      // Verify dead dir & dead worker record removed while live peer, unowned, and unrelated dirs remain intact
      assert.strictEqual(await fs.lstat(path.join(tempBase, "job_dead_1")).then(() => true).catch(() => false), false);
      assert.strictEqual(await fs.lstat(path.join(tempBase, ".workers", `${deadPid}_deadinst.json`)).then(() => true).catch(() => false), false);
      assert.strictEqual(await fs.lstat(path.join(tempBase, "job_live_peer_1", "active.txt")).then(() => true).catch(() => false), true);
      assert.strictEqual(await fs.lstat(path.join(tempBase, ".workers", `${livePeerPid}_peerinst.json`)).then(() => true).catch(() => false), true);
      assert.strictEqual(await fs.lstat(path.join(tempBase, "job_unowned_1", "keep.txt")).then(() => true).catch(() => false), true);
      assert.strictEqual(await fs.lstat(path.join(tempBase, "unrelated_dir", "keep.txt")).then(() => true).catch(() => false), true);
      assert.strictEqual(await fs.lstat(path.join(tempBase, "job_file_not_dir")).then(() => true).catch(() => false), true);

      // Verify hardened Docker args carry worker ownership labels for runtime tracking
      const { buildHardenedDockerArgs } = require("../security/isolationRuntime");
      const labeledArgs = buildHardenedDockerArgs({ image: "hackhub-sandbox:latest", workspaceDir: "/tmp/ws" });
      assert.ok(labeledArgs.includes(`hackhub.worker_pid=${currentIdentity.workerPid}`));
      assert.ok(labeledArgs.includes(`hackhub.worker_instance=${currentIdentity.workerInstanceId}`));
      assert.ok(labeledArgs.includes(`hackhub.worker_host=${currentIdentity.workerHost}`));
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });

  console.log(`\nWorker Docker Regressions: ${passed} passed, ${failed} failed out of ${passed + failed}`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
