// =========================================================================
//   HACKHUB EXECUTION WORKER — PHASE 6 REGRESSION TESTS
// =========================================================================
const assert = require("assert");
const { getAvailablePort, releasePort } = require("../services/portManager");
const { spawnLongRunning, runCommand } = require("../security/processManager");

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
  console.log("=== PHASE 6 WORKER REGRESSIONS ===");

  await runTest("portManager: concurrent same-tick getAvailablePort allocates distinct ports", async () => {
    const ports = await Promise.all([
      getAvailablePort(4510),
      getAvailablePort(4510),
      getAvailablePort(4510),
      getAvailablePort(4510),
    ]);
    assert.strictEqual(new Set(ports).size, 4, `Expected 4 distinct ports, got ${ports.join(",")}`);
    for (const p of ports) releasePort(p);
  });

  await runTest("processManager: spawnLongRunning inside session container (isExec) does not remove shared container on kill", () => {
    const rmCalls = [];
    const mockChild = {
      pid: 999999,
      stdout: { on: () => {} },
      stderr: { on: () => {} },
      on: () => {},
      once: () => {},
      kill: () => true,
    };
    const launched = spawnLongRunning("node", ["server.js"], {
      cwd: "/tmp",
      jobId: "job_p6_shared",
      env: {
        __DOCKER_CONFIG__: {
          enabled: true,
          image: "hackhub-sandbox:latest",
          containerName: "hh_job_p6_shared",
          workspaceDir: "/tmp",
          workDir: "/workspace",
          _spawn: () => mockChild,
          _execFile: (cmd, args, cb) => {
            rmCalls.push([cmd, args]);
            if (cb) cb(null, "", "");
          },
        },
      },
    });
    launched.childProcess.kill("SIGTERM");
    const removedShared = rmCalls.some(([, args]) => Array.isArray(args) && args.includes("rm") && args.includes("hh_job_p6_shared"));
    assert.strictEqual(removedShared, false, "Session container must not be deleted by single child kill");
  });

  await runTest("processManager: runCommand inside session container (isExec) preserves container on timeout", async () => {
    const rmCalls = [];
    const handlers = {};
    const mockChild = {
      pid: 999998,
      stdout: { on: () => {} },
      stderr: { on: () => {} },
      on: (ev, fn) => { handlers[ev] = fn; },
      once: (ev, fn) => { handlers[`once_${ev}`] = fn; },
      kill: () => true,
    };
    const promise = runCommand("node", ["-e", "setTimeout(()=>{}, 5000)"], {
      cwd: "/tmp",
      timeoutMs: 30,
      jobId: "job_p6_timeout",
      env: {
        __DOCKER_CONFIG__: {
          enabled: true,
          image: "hackhub-sandbox:latest",
          containerName: "hh_job_p6_timeout",
          workspaceDir: "/tmp",
          workDir: "/workspace",
          _spawn: () => mockChild,
          _execFile: (cmd, args, cb) => {
            rmCalls.push([cmd, args]);
            if (cb) cb(null, "", "");
          },
        },
      },
    });
    await new Promise((r) => setTimeout(r, 60));
    if (handlers.close) handlers.close(124);
    const res = await promise;
    assert.strictEqual(res.timedOut, true);
    const removedShared = rmCalls.some(([, args]) => Array.isArray(args) && args.includes("rm") && args.includes("hh_job_p6_timeout"));
    assert.strictEqual(removedShared, false, "Timed-out docker exec command must not destroy shared job container");
  });

  console.log(`\nPhase 6 Worker Regressions: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
