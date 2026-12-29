// =========================================================================
//   HACKHUB AI — PHASE 2 SCHEDULER, WORKER POOLS & SECURITY TEST SUITE
// =========================================================================
// Covers:
//   B. Intelligent Scheduler routing (standard, scientific, gpu), missing
//      capabilities, RAM/disk exhaustion, stale heartbeats, concurrent slot
//      reservations, duplicate dispatch guard, rollback & release on failure
//   D. Signed worker authentication, replay protection (nonce & timestamp),
//      impersonation/forged GPU rejection, judge RBAC on /pools, and
//      student privacy stripping (zero workerId or internalContext leakage)

const assert = require("assert");
const http = require("http");
const crypto = require("crypto");
const mongoose = require("mongoose");

process.env.NODE_ENV = "test";
process.env.JWT_SECRET = process.env.JWT_SECRET || "phase2_sched_jwt_secret_1234567890";
process.env.EXECUTION_WORKER_SECRET = process.env.EXECUTION_WORKER_SECRET || "phase2_sched_worker_secret_abcdef";

const jwt = require("jsonwebtoken");
const { app } = require("../server");
const workerRegistry = require("../services/workerRegistryService");
const executionScheduler = require("../services/executionSchedulerService");
const executionService = require("../services/executionService");
const githubService = require("../services/githubService");
const githubApiClient = require("../services/githubApiClient");
const projectClassifierService = require("../services/projectClassifierService");
const ExecutionJob = require("../models/ExecutionJob");
const User = require("../models/User");
const Submission = require("../models/Submission");
const Team = require("../models/Team");
const ReviewRound = require("../models/ReviewRound");
const Hackathon = require("../models/Hackathon");
const JudgeAssignment = require("../models/JudgeAssignment");

const oid = () => new mongoose.Types.ObjectId();

let passed = 0;
let failed = 0;

async function runTest(name, fn) {
  try {
    await fn();
    console.log(`✅ PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`❌ FAIL: ${name}\n  `, err && err.stack ? err.stack : err);
    failed++;
  }
}

function signHmacHeaders(bodyObj, secret = process.env.EXECUTION_WORKER_SECRET, override = {}) {
  const ts = override.timestamp || String(Date.now());
  const nonce = override.nonce || crypto.randomBytes(12).toString("hex");
  const raw = JSON.stringify(bodyObj);
  const sig = override.signature || crypto.createHmac("sha256", secret).update(`${ts}.${nonce}.${raw}`).digest("hex");
  return {
    "Content-Type": "application/json",
    "X-Execution-Secret": override.secret ?? secret,
    "X-Worker-Timestamp": ts,
    "X-Worker-Nonce": nonce,
    "X-Worker-Signature": sig,
  };
}

function makeWorkerPayload(overrides = {}) {
  return {
    workerId: overrides.workerId || "worker_std_1",
    poolType: overrides.poolType || "standard",
    internalUrl: overrides.internalUrl || "http://127.0.0.1:5051",
    availableRuntimes: ["node", "python", "java", "go", "rust"],
    supportedFrameworks: ["React/Vite", "Express", "Flask", "FastAPI"],
    systemLibraries: overrides.systemLibraries || [],
    resources: {
      cpus: 2,
      totalMemoryMb: 3800,
      freeMemoryMb: 2800,
      availableDiskMb: 5000,
      maxConcurrency: 2,
      activeJobs: 0,
      maxContainerMemoryMb: 2048,
      ...(overrides.resources || {}),
    },
    gpu: overrides.gpu || { available: false, model: "", cudaVersion: "", count: 0 },
    healthStatus: overrides.healthStatus || "healthy",
    isolation: {
      mode: "docker_container",
      isolated: true,
      canExecuteUntrustedCode: true,
      realDockerVerified: true,
      sandboxImage: "hackhub-sandbox:latest",
      ...(overrides.isolation || {}),
    },
    timestamp: overrides.timestamp || new Date().toISOString(),
  };
}

async function main() {
  await runTest("1. Scheduler routes standard -> standard, GDAL/scientific -> scientific, GPU -> gpu strictly", async () => {
    workerRegistry.clearWorkerRegistryForTests();
    try {
      workerRegistry.registerWorker(makeWorkerPayload({ workerId: "w_std_1", poolType: "standard", internalUrl: "http://127.0.0.1:5051" }));
      workerRegistry.registerWorker(
        makeWorkerPayload({
          workerId: "w_sci_1",
          poolType: "scientific",
          internalUrl: "http://127.0.0.1:5052",
          systemLibraries: ["GDAL", "GEOS", "PROJ", "HDF5", "NetCDF", "OpenBLAS", "LAPACK", "GFortran"],
          resources: { freeMemoryMb: 3200, availableDiskMb: 8000, maxConcurrency: 2, maxContainerMemoryMb: 3072 },
        })
      );
      workerRegistry.registerWorker(
        makeWorkerPayload({
          workerId: "w_gpu_1",
          poolType: "gpu",
          internalUrl: "http://127.0.0.1:5053",
          systemLibraries: ["OpenBLAS", "LAPACK"],
          gpu: { available: true, model: "NVIDIA T4", cudaVersion: "12.1", count: 1 },
          resources: { freeMemoryMb: 8192, availableDiskMb: 20000, maxConcurrency: 1, maxContainerMemoryMb: 6144 },
        })
      );

      // React/Vite web app -> standard pool
      const rStd = executionScheduler.selectAndReserveWorker({
        jobId: "job_std_1",
        projectProfile: {
          projectType: "web_application",
          recommendedWorkerPool: "standard",
          requiresGPU: false,
          systemLibraries: [],
          estimatedResources: { memoryMb: 1024, workspaceMb: 250 },
        },
      });
      assert.strictEqual(rStd.scheduled, true);
      assert.strictEqual(rStd.poolType, "standard");
      assert.strictEqual(rStd.workerId, "w_std_1");
      assert.strictEqual(rStd.routingDecision.selectedPool, "standard");

      // FastAPI + GeoPandas + Rasterio -> scientific pool (even though standard has free capacity)
      const rSci = executionScheduler.selectAndReserveWorker({
        jobId: "job_sci_1",
        projectProfile: {
          projectType: "scientific_geospatial",
          recommendedWorkerPool: "scientific",
          requiresGPU: false,
          systemLibraries: ["GDAL", "GEOS", "PROJ"],
          estimatedResources: { memoryMb: 1536, workspaceMb: 600 },
        },
      });
      assert.strictEqual(rSci.scheduled, true);
      assert.strictEqual(rSci.poolType, "scientific");
      assert.strictEqual(rSci.workerId, "w_sci_1");

      // CUDA PyTorch -> gpu pool exclusively
      const rGpu = executionScheduler.selectAndReserveWorker({
        jobId: "job_gpu_1",
        projectProfile: {
          projectType: "ai_ml_gpu",
          recommendedWorkerPool: "gpu",
          requiresGPU: true,
          gpuReasons: ["Explicit CUDA usage detected"],
          systemLibraries: [],
          estimatedResources: { memoryMb: 2048, workspaceMb: 2500 },
        },
      });
      assert.strictEqual(rGpu.scheduled, true);
      assert.strictEqual(rGpu.poolType, "gpu");
      assert.strictEqual(rGpu.workerId, "w_gpu_1");

      // Duplicate jobId reservation blocked cleanly
      const dup = executionScheduler.selectAndReserveWorker({
        jobId: "job_std_1",
        projectProfile: { projectType: "web_application", recommendedWorkerPool: "standard" },
      });
      assert.strictEqual(dup.scheduled, false);
      assert.strictEqual(dup.errorCode, "RESOURCE_RESERVATION_FAILURE");
    } finally {
      workerRegistry.clearWorkerRegistryForTests();
    }
  });

  await runTest("2. Scheduler rejects missing GPU/GDAL capabilities, RAM/disk insufficiency, stale heartbeats & unisolated workers", async () => {
    workerRegistry.clearWorkerRegistryForTests();
    try {
      // Register ONLY standard worker with 1 slot, 1200MB RAM, 400MB disk
      workerRegistry.registerWorker(
        makeWorkerPayload({
          workerId: "w_only_std",
          poolType: "standard",
          resources: { cpus: 2, totalMemoryMb: 2048, freeMemoryMb: 1200, availableDiskMb: 400, maxConcurrency: 2, maxContainerMemoryMb: 1200 },
        })
      );

      // GPU project must NEVER fall back to standard worker
      const noGpu = executionScheduler.selectAndReserveWorker({
        jobId: "job_nogpu",
        projectProfile: { recommendedWorkerPool: "gpu", requiresGPU: true, estimatedResources: { memoryMb: 1024, workspaceMb: 250 } },
      });
      assert.strictEqual(noGpu.scheduled, false);
      assert.strictEqual(noGpu.errorCode, "GPU_UNAVAILABLE");
      assert.strictEqual(noGpu.retryable, false);

      // Geospatial GDAL project must NOT fall back to standard worker lacking GDAL
      const noGdal = executionScheduler.selectAndReserveWorker({
        jobId: "job_nogdal",
        projectProfile: { recommendedWorkerPool: "scientific", requiresGPU: false, systemLibraries: ["GDAL", "PROJ"], estimatedResources: { memoryMb: 1024, workspaceMb: 300 } },
      });
      assert.strictEqual(noGdal.scheduled, false);
      assert.strictEqual(noGdal.errorCode, "MISSING_WORKER_CAPABILITY");

      // Insufficient RAM rejected upfront
      const noRam = executionScheduler.selectAndReserveWorker({
        jobId: "job_noram",
        projectProfile: { recommendedWorkerPool: "standard", estimatedResources: { memoryMb: 2048, workspaceMb: 250 } },
      });
      assert.strictEqual(noRam.scheduled, false);
      assert.strictEqual(noRam.errorCode, "INSUFFICIENT_RAM");

      // Insufficient Disk rejected upfront
      const noDisk = executionScheduler.selectAndReserveWorker({
        jobId: "job_nodisk",
        projectProfile: { recommendedWorkerPool: "standard", estimatedResources: { memoryMb: 512, workspaceMb: 800 } },
      });
      assert.strictEqual(noDisk.scheduled, false);
      assert.strictEqual(noDisk.errorCode, "INSUFFICIENT_DISK");

      // Stale heartbeat worker rejected as WORKER_HEARTBEAT_TIMEOUT
      const rec = workerRegistry._getInternalWorkerRecord("w_only_std");
      rec.lastHeartbeatAt = Date.now() - 120000;
      const staleRes = executionScheduler.selectAndReserveWorker({
        jobId: "job_stale",
        projectProfile: { recommendedWorkerPool: "standard", estimatedResources: { memoryMb: 512, workspaceMb: 250 } },
      });
      assert.strictEqual(staleRes.scheduled, false);
      assert.strictEqual(staleRes.errorCode, "WORKER_HEARTBEAT_TIMEOUT");

      // Unisolated worker rejected as ISOLATION_FAILURE
      workerRegistry.clearWorkerRegistryForTests();
      workerRegistry.registerWorker(
        makeWorkerPayload({
          workerId: "w_uniso",
          poolType: "standard",
          isolation: { mode: "unavailable", isolated: false, canExecuteUntrustedCode: false },
        })
      );
      const unisoRes = executionScheduler.selectAndReserveWorker({
        jobId: "job_uniso",
        projectProfile: { recommendedWorkerPool: "standard", estimatedResources: { memoryMb: 512, workspaceMb: 250 } },
      });
      assert.strictEqual(unisoRes.scheduled, false);
      assert.strictEqual(unisoRes.errorCode, "ISOLATION_FAILURE");
    } finally {
      workerRegistry.clearWorkerRegistryForTests();
    }
  });

  await runTest("3. Capacity reservation exhaustion & automatic release on rollback/completion", async () => {
    workerRegistry.clearWorkerRegistryForTests();
    try {
      workerRegistry.registerWorker(
        makeWorkerPayload({
          workerId: "w_cap_1",
          poolType: "standard",
          resources: { cpus: 2, totalMemoryMb: 4096, freeMemoryMb: 4096, availableDiskMb: 8000, maxConcurrency: 2, maxContainerMemoryMb: 4096 },
        })
      );
      const a = executionScheduler.selectAndReserveWorker({ jobId: "c1", projectProfile: { recommendedWorkerPool: "standard", estimatedResources: { memoryMb: 1024, workspaceMb: 250 } } });
      const b = executionScheduler.selectAndReserveWorker({ jobId: "c2", projectProfile: { recommendedWorkerPool: "standard", estimatedResources: { memoryMb: 1024, workspaceMb: 250 } } });
      assert.strictEqual(a.scheduled, true);
      assert.strictEqual(b.scheduled, true);
      assert.strictEqual(workerRegistry._getReservationCount(), 2);

      // Third concurrent job hits capacity
      const c = executionScheduler.selectAndReserveWorker({ jobId: "c3", projectProfile: { recommendedWorkerPool: "standard", estimatedResources: { memoryMb: 1024, workspaceMb: 250 } } });
      assert.strictEqual(c.scheduled, false);
      assert.strictEqual(c.errorCode, "WORKER_AT_CAPACITY");
      assert.strictEqual(c.retryable, true);

      // Release c1 -> third job now succeeds cleanly
      assert.strictEqual(workerRegistry.releaseWorkerReservation("c1"), true);
      assert.strictEqual(workerRegistry._getReservationCount(), 1);
      const cRetry = executionScheduler.selectAndReserveWorker({ jobId: "c3", projectProfile: { recommendedWorkerPool: "standard", estimatedResources: { memoryMb: 1024, workspaceMb: 250 } } });
      assert.strictEqual(cRetry.scheduled, true);
    } finally {
      workerRegistry.clearWorkerRegistryForTests();
    }
  });

  await runTest("4. Worker Auth, Replay Protection, /pools RBAC & Student Privacy Stripping over real Express routes", async () => {
    workerRegistry.clearWorkerRegistryForTests();
    const server = http.createServer(app);
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const port = server.address().port;

    const judgeId = oid().toString();
    const studentUserId = oid().toString();
    const judgeTok = jwt.sign({ id: judgeId, role: "judge" }, process.env.JWT_SECRET);
    const studentTok = jwt.sign({ id: studentUserId, role: "student" }, process.env.JWT_SECRET);

    const patches = [];
    const patch = (obj, k, v) => {
      patches.push([obj, k, obj[k]]);
      obj[k] = v;
    };
    patch(User, "findById", (id) => ({
      select: () => ({
        lean: async () => {
          if (String(id) === judgeId) return { _id: judgeId, role: "judge", name: "Judge", accountStatus: "active" };
          if (String(id) === studentUserId) return { _id: studentUserId, role: "student", name: "Student", accountStatus: "active" };
          return null;
        },
      }),
    }));

    try {
      // Unauthorized worker register rejected (401)
      const unauth = await fetch(`http://127.0.0.1:${port}/api/internal/executions/workers/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Execution-Secret": "wrong" },
        body: JSON.stringify(makeWorkerPayload({ workerId: "w_bad" })),
      });
      assert.strictEqual(unauth.status, 401);

      // Stale timestamp rejected (401)
      const regPayload = makeWorkerPayload({ workerId: "w_auth_sci", poolType: "scientific", systemLibraries: ["GDAL", "PROJ"] });
      const staleHdrs = signHmacHeaders(regPayload, process.env.EXECUTION_WORKER_SECRET, {
        timestamp: String(Date.now() - 5 * 60 * 1000),
      });
      const staleRes = await fetch(`http://127.0.0.1:${port}/api/internal/executions/workers/register`, {
        method: "POST",
        headers: staleHdrs,
        body: JSON.stringify(regPayload),
      });
      assert.strictEqual(staleRes.status, 401);

      // Valid signed register (200)
      const validNonce = crypto.randomBytes(12).toString("hex");
      const validHdrs = signHmacHeaders(regPayload, process.env.EXECUTION_WORKER_SECRET, { nonce: validNonce });
      const okReg = await fetch(`http://127.0.0.1:${port}/api/internal/executions/workers/register`, {
        method: "POST",
        headers: validHdrs,
        body: JSON.stringify(regPayload),
      });
      assert.strictEqual(okReg.status, 200);

      // Replayed nonce rejected (401)
      const replayRes = await fetch(`http://127.0.0.1:${port}/api/internal/executions/workers/register`, {
        method: "POST",
        headers: validHdrs,
        body: JSON.stringify(regPayload),
      });
      assert.strictEqual(replayRes.status, 401);

      // Forged GPU availability without gpu.model rejected (400)
      const forgedGpu = makeWorkerPayload({ workerId: "w_forged_gpu", poolType: "gpu", gpu: { available: true, model: "" } });
      const forgedRes = await fetch(`http://127.0.0.1:${port}/api/internal/executions/workers/register`, {
        method: "POST",
        headers: signHmacHeaders(forgedGpu),
        body: JSON.stringify(forgedGpu),
      });
      assert.strictEqual(forgedRes.status, 400);

      // Heartbeat updates activeJobs & rejects out-of-order timestamp
      const hbFresh = {
        workerId: "w_auth_sci",
        resources: { activeJobs: 1, freeMemoryMb: 1800, availableDiskMb: 4200 },
        timestamp: new Date(Date.now() + 2000).toISOString(),
      };
      const hbRes = await fetch(`http://127.0.0.1:${port}/api/internal/executions/workers/heartbeat`, {
        method: "POST",
        headers: signHmacHeaders(hbFresh),
        body: JSON.stringify(hbFresh),
      });
      assert.strictEqual(hbRes.status, 200);

      const hbStaleTs = {
        workerId: "w_auth_sci",
        resources: { activeJobs: 0 },
        timestamp: new Date(Date.now() - 60000).toISOString(),
      };
      const hbOldRes = await fetch(`http://127.0.0.1:${port}/api/internal/executions/workers/heartbeat`, {
        method: "POST",
        headers: signHmacHeaders(hbStaleTs),
        body: JSON.stringify(hbStaleTs),
      });
      assert.strictEqual(hbOldRes.status, 409);

      // Judge can inspect /api/judge/executions/pools; student gets 403
      const jPools = await fetch(`http://127.0.0.1:${port}/api/judge/executions/pools`, {
        headers: { Authorization: `Bearer ${judgeTok}` },
      });
      assert.strictEqual(jPools.status, 200);
      const jPoolsJson = await jPools.json();
      assert.strictEqual(jPoolsJson.pools.scientific.healthyWorkers, 1);
      assert.ok(jPoolsJson.pools.scientific.systemLibraries.includes("GDAL"));
      assert.strictEqual(JSON.stringify(jPoolsJson).includes("http://127.0.0.1:5051"), false, "Internal URL must not leak in pool summary");

      const sPools = await fetch(`http://127.0.0.1:${port}/api/judge/executions/pools`, {
        headers: { Authorization: `Bearer ${studentTok}` },
      });
      assert.strictEqual(sPools.status, 403);

      // Student execution status view strips selectedWorkerId, structuredError.internalContext & executionEvents[].workerId
      const hackId = oid();
      const teamId = oid();
      const subId = oid();
      patch(Team, "findById", () => ({
        select: () => ({
          lean: async () => ({ _id: teamId, hackathon: hackId, leader: studentUserId, members: [], disqualified: false }),
        }),
      }));
      const mockJobDoc = {
        _id: oid(),
        jobId: "exec_priv_1",
        hackathon: hackId,
        team: teamId,
        submission: subId,
        status: "FAILED",
        errorCode: "GPU_UNAVAILABLE",
        selectedWorkerPool: "gpu",
        selectedWorkerId: "secret_internal_ec2_node_99",
        structuredError: {
          code: "GPU_UNAVAILABLE",
          retryable: false,
          likelyCause: "GPU required",
          internalContext: { workerId: "secret_internal_ec2_node_99", sandboxImage: "hackhub-gpu:internal" },
        },
        executionEvents: [
          { eventType: "PROJECT_RECEIVED", workerId: "secret_internal_ec2_node_99", selectedPool: "gpu", stage: "QUEUED" },
        ],
      };
      const makeChainQuery = (val) => {
        const q = {
          populate: () => q,
          select: () => q,
          sort: () => q,
          lean: async () => val,
          then: (res, rej) => Promise.resolve(val).then(res, rej),
          catch: (rej) => Promise.resolve(val).catch(rej),
        };
        return q;
      };
      patch(ExecutionJob, "findOne", () => makeChainQuery(mockJobDoc));
      const stuStatus = await executionService.getExecutionStatus("exec_priv_1", { _id: studentUserId, role: "student" });
      assert.strictEqual(stuStatus.selectedWorkerId, undefined);
      assert.strictEqual(stuStatus.selectedWorkerUrl, undefined);
      assert.strictEqual(stuStatus.structuredError.internalContext, undefined);
      assert.strictEqual(stuStatus.executionEvents[0].workerId, undefined);
      assert.strictEqual(stuStatus.selectedWorkerPool, "gpu");
    } finally {
      for (const [o, k, orig] of patches.reverse()) o[k] = orig;
      workerRegistry.clearWorkerRegistryForTests();
      await new Promise((r) => server.close(r));
    }
  });

  await runTest("5. Fix 5: Strict HMAC enforced in hardened env, active workerId hijack blocked, non-GPU/standard forging blocked, nonce cache bounded", async () => {
    workerRegistry.clearWorkerRegistryForTests();
    const prevNodeEnv = process.env.NODE_ENV;
    const prevStrict = process.env.STRICT_WORKER_HMAC;
    try {
      // Production ALWAYS enforces HMAC even if STRICT_WORKER_HMAC=false
      process.env.NODE_ENV = "production";
      process.env.STRICT_WORKER_HMAC = "false";
      const missingHmac = workerRegistry.verifyWorkerAuthAndReplay({
        headers: { "x-execution-secret": process.env.EXECUTION_WORKER_SECRET },
        bodyObj: { workerId: "w1" },
      });
      assert.strictEqual(missingHmac.ok, false);
      assert.strictEqual(missingHmac.statusCode, 401);

      process.env.NODE_ENV = "test";
      delete process.env.STRICT_WORKER_HMAC;

      // SSRF metadata internalUrl blocked
      assert.throws(
        () => workerRegistry.registerWorker(makeWorkerPayload({ workerId: "w_ssrf", internalUrl: "http://169.254.169.254/latest/meta-data" })),
        /metadata/i
      );

      // Standard worker cannot claim GDAL/NetCDF or gpu.available=true
      assert.throws(
        () => workerRegistry.registerWorker(makeWorkerPayload({ workerId: "w_fake_sci", poolType: "standard", systemLibraries: ["GDAL"] })),
        /scientific native library/i
      );
      assert.throws(
        () => workerRegistry.registerWorker(makeWorkerPayload({ workerId: "w_fake_gpu", poolType: "scientific", gpu: { available: true, model: "A100", cudaVersion: "12.2", count: 1 } })),
        /Only 'gpu' pool workers/i
      );
      assert.throws(
        () => workerRegistry.registerWorker(makeWorkerPayload({ workerId: "w_nover_gpu", poolType: "gpu", gpu: { available: true, model: "FakeGPU", cudaVersion: "", count: 1 } })),
        /cudaVersion or verified/i
      );

      // Register active worker with instanceId; active replacement/hijack blocked (409)
      workerRegistry.registerWorker({
        ...makeWorkerPayload({ workerId: "w_pinned", poolType: "scientific", internalUrl: "http://127.0.0.1:5061", systemLibraries: ["GDAL"] }),
        instanceId: "inst_owner_1",
      });
      assert.throws(
        () => workerRegistry.registerWorker({
          ...makeWorkerPayload({ workerId: "w_pinned", poolType: "scientific", internalUrl: "http://127.0.0.1:5999", systemLibraries: ["GDAL"] }),
          instanceId: "inst_attacker_2",
        }),
        /already actively registered/i
      );

      // Heartbeat cannot mutate internalUrl, poolType, instanceId, or escalate GPU
      assert.throws(
        () => workerRegistry.recordWorkerHeartbeat({ workerId: "w_pinned", internalUrl: "http://127.0.0.1:5999", resources: { activeJobs: 0 } }),
        /alter registered internalUrl/i
      );
      assert.throws(
        () => workerRegistry.recordWorkerHeartbeat({ workerId: "w_pinned", instanceId: "inst_attacker_2", resources: { activeJobs: 0 } }),
        /instanceId mismatch/i
      );
      assert.throws(
        () => workerRegistry.recordWorkerHeartbeat({ workerId: "w_pinned", gpu: { available: true, model: "T4", cudaVersion: "12.1", count: 1 }, resources: { activeJobs: 0 } }),
        /escalate/i
      );

      // Bounding nonce cache: 5000 valid nonces within window triggers fail-closed 429 instead of evicting unexpired nonces
      workerRegistry.clearWorkerRegistryForTests();
      const firstNonce = "nonce_first_pinned_01";
      const firstRes = workerRegistry.verifyWorkerAuthAndReplay({
        headers: signHmacHeaders({ ping: 1 }, process.env.EXECUTION_WORKER_SECRET, { nonce: firstNonce }),
        bodyObj: { ping: 1 },
      });
      assert.strictEqual(firstRes.ok, true);
      for (let i = 0; i < 4999; i++) {
        const res = workerRegistry.verifyWorkerAuthAndReplay({
          headers: signHmacHeaders({ ping: i }, process.env.EXECUTION_WORKER_SECRET, { nonce: `nonce_burst_${String(i).padStart(6, "0")}` }),
          bodyObj: { ping: i },
        });
        assert.strictEqual(res.ok, true);
      }
      // Next distinct nonce hits 5000 cap -> 429
      const satRes = workerRegistry.verifyWorkerAuthAndReplay({
        headers: signHmacHeaders({ ping: "overflow" }, process.env.EXECUTION_WORKER_SECRET, { nonce: "nonce_overflow_999999" }),
        bodyObj: { ping: "overflow" },
      });
      assert.strictEqual(satRes.ok, false);
      assert.strictEqual(satRes.statusCode, 429);
      // Original unexpired nonce STILL rejected as replay (not evicted)
      const replayCheck = workerRegistry.verifyWorkerAuthAndReplay({
        headers: signHmacHeaders({ ping: 1 }, process.env.EXECUTION_WORKER_SECRET, { nonce: firstNonce }),
        bodyObj: { ping: 1 },
      });
      assert.strictEqual(replayCheck.ok, false);
      assert.strictEqual(replayCheck.statusCode, 401);
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
      if (prevStrict !== undefined) process.env.STRICT_WORKER_HMAC = prevStrict; else delete process.env.STRICT_WORKER_HMAC;
      workerRegistry.clearWorkerRegistryForTests();
    }
  });

  await runTest("6. Fix 1 & 6: Multi-worker URL resolver targets assigned worker across sync/cancel/preview & never leaks reservations across terminal paths", async () => {
    workerRegistry.clearWorkerRegistryForTests();
    const prevEnvWorker = process.env.EXECUTION_WORKER_URL;
    process.env.EXECUTION_WORKER_URL = "http://127.0.0.1:5991";
    const calls = { std: [], sci: [] };
    const origFetch = global.fetch;
    const patches = [];
    const patch = (o, k, v) => { patches.push([o, k, o[k]]); o[k] = v; };

    try {
      workerRegistry.registerWorker(makeWorkerPayload({ workerId: "w_std_route", poolType: "standard", internalUrl: "http://127.0.0.1:5991" }));
      workerRegistry.registerWorker(makeWorkerPayload({
        workerId: "w_sci_route",
        poolType: "scientific",
        internalUrl: "http://127.0.0.1:5992",
        systemLibraries: ["GDAL", "GEOS", "PROJ"],
        resources: { freeMemoryMb: 4096, availableDiskMb: 8000, maxConcurrency: 5, maxContainerMemoryMb: 4096 },
      }));

      // Verify resolver enforces exact assigned worker and never falls back to a different worker
      const goodResolved = executionService.resolveAssignedWorkerForJob({ selectedWorkerId: "w_sci_route", selectedWorkerUrl: "http://127.0.0.1:5992" });
      assert.strictEqual(goodResolved.ok, true);
      assert.strictEqual(goodResolved.workerUrl, "http://127.0.0.1:5992");

      const missingAssigned = executionService.resolveAssignedWorkerForJob({ selectedWorkerId: "w_vanished_node", selectedWorkerUrl: "" });
      assert.strictEqual(missingAssigned.ok, false);
      assert.strictEqual(missingAssigned.errorCode, "WORKER_UNAVAILABLE");

      // Reject metadata SSRF URL in persisted selectedWorkerUrl
      const ssrfResolved = executionService.resolveAssignedWorkerForJob({ selectedWorkerId: "", selectedWorkerUrl: "http://169.254.169.254/latest/meta-data" });
      assert.strictEqual(ssrfResolved.ok, false);

      const hackId = oid();
      const teamId = oid();
      const judgeId = oid();
      const sciJob = {
        _id: oid(),
        jobId: "exec_multi_route_1",
        hackathon: hackId,
        team: teamId,
        submission: oid(),
        status: "STARTING_APPLICATION",
        progressStage: "STARTING_APPLICATION",
        selectedWorkerId: "w_sci_route",
        selectedWorkerUrl: "http://127.0.0.1:5992",
        selectedWorkerPool: "scientific",
        logs: [],
        updatedAt: new Date(Date.now() - 25000),
        startedAt: new Date(Date.now() - 25000),
        save: async () => sciJob,
        toObject: () => ({ ...sciJob }),
      };

      patch(Hackathon, "findById", () => ({ _id: hackId, organizer: judgeId, assignedJudges: [judgeId] }));
      patch(JudgeAssignment, "findOne", async () => null);
      patch(JudgeAssignment, "exists", async () => false);
      patch(User, "findById", () => ({ select: () => ({ lean: async () => ({ _id: judgeId, role: "judge", accountStatus: "active" }) }) }));
      const makeChain = (val) => {
        const q = { populate: () => q, select: () => q, lean: async () => val, then: (r, e) => Promise.resolve(val).then(r, e), catch: (e) => Promise.resolve(val).catch(e) };
        return q;
      };
      patch(ExecutionJob, "findOne", () => makeChain(sciJob));
      patch(ExecutionJob, "updateOne", async () => ({ acknowledged: true }));
      patch(ExecutionJob, "findOneAndUpdate", (_f, upd) => {
        if (upd?.$set) Object.assign(sciJob, upd.$set);
        return makeChain(sciJob);
      });

      global.fetch = async (url, opts = {}) => {
        const u = String(url);
        if (u.startsWith("http://127.0.0.1:5991")) calls.std.push(u);
        if (u.startsWith("http://127.0.0.1:5992")) calls.sci.push(u);
        if (u.includes("/status/")) return { ok: true, status: 200, json: async () => ({ status: "STARTING_APPLICATION", progressPercent: 85 }) };
        if (u.includes("/preview/") && u.endsWith("/status")) return { ok: true, status: 200, json: async () => ({ active: true, expiresAt: new Date(Date.now() + 60000).toISOString() }) };
        if (u.includes("/preview/") && u.endsWith("/request")) return { ok: true, status: 200, text: async () => JSON.stringify({ statusCode: 200, headers: { "content-type": "text/plain" }, bodyBase64: Buffer.from("sci-ok").toString("base64") }) };
        if (u.includes("/preview/") && u.endsWith("/stop")) return { ok: true, status: 200, json: async () => ({ stopped: true }) };
        if (u.includes("/cancel/")) return { ok: true, status: 200, json: async () => ({ cancelled: true }) };
        throw new Error(`Unexpected fetch URL: ${u}`);
      };

      const judgeActor = { _id: judgeId, role: "judge", name: "Judge" };
      // sync, preview session, proxy, stop, cancel must ALL hit :5992 (scientific), NEVER :5991 (standard)
      await executionService.getExecutionStatus(sciJob.jobId, judgeActor);
      const sess = await executionService.issuePreviewSession(sciJob.jobId, judgeActor);
      assert.strictEqual(sess.active, true);
      const proxied = await executionService.proxyPreviewRequest(sciJob.jobId, { bearerToken: jwt.sign({ id: judgeId.toString(), role: "judge" }, process.env.JWT_SECRET) }, { forwardPath: "/" });
      assert.strictEqual(proxied.body.toString("utf8"), "sci-ok");
      const stopped = await executionService.stopPreviewSessionForJob(sciJob.jobId, judgeActor);
      assert.strictEqual(stopped.stopped, true);
      const cancelled = await executionService.cancelExecution(sciJob.jobId, judgeActor);
      assert.strictEqual(cancelled.status, "CANCELLED");

      assert.strictEqual(calls.std.length, 0, `Standard worker should receive 0 calls, got ${calls.std.join(", ")}`);
      assert.ok(calls.sci.length >= 5, "Scientific worker must handle sync, preview session, proxy, stop, and cancel");

      // Student role must ALSO route preview, stop, and cancel to assigned worker :5992 while stripping internal fields
      const stuId = oid();
      const stuActor = { _id: stuId, role: "student", name: "Student" };
      patch(Team, "findById", () => ({
        select: () => ({
          lean: async () => ({ _id: teamId, hackathon: hackId, leader: stuId, members: [], disqualified: false }),
        }),
      }));
      patch(User, "findById", (id) => ({
        select: () => ({
          lean: async () => {
            if (String(id) === String(stuId)) return { _id: stuId, role: "student", accountStatus: "active" };
            return { _id: judgeId, role: "judge", accountStatus: "active" };
          },
        }),
      }));
      sciJob.status = "STARTING_APPLICATION";
      calls.sci.length = 0;
      const stuStatus = await executionService.getExecutionStatus(sciJob.jobId, stuActor);
      assert.strictEqual(stuStatus.selectedWorkerId, undefined);
      assert.strictEqual(stuStatus.selectedWorkerUrl, undefined);
      const stuSess = await executionService.issuePreviewSession(sciJob.jobId, stuActor);
      assert.strictEqual(stuSess.active, true);
      const stuStop = await executionService.stopPreviewSessionForJob(sciJob.jobId, stuActor);
      assert.strictEqual(stuStop.stopped, true);
      const stuCancel = await executionService.cancelExecution(sciJob.jobId, stuActor);
      assert.strictEqual(stuCancel.status, "CANCELLED");
      assert.strictEqual(stuCancel.selectedWorkerId, undefined);
      assert.strictEqual(stuCancel.selectedWorkerUrl, undefined);
      assert.strictEqual(calls.std.length, 0, "Student actions must never leak to default standard worker");
      assert.ok(calls.sci.length >= 4, "Student sync, preview session, stop, and cancel must hit assigned scientific worker");
      sciJob.status = "STARTING_APPLICATION";

      // Fix 6: Idempotent release & leak verification across reapStaleExecutionJobs, pollWorkerUntilComplete timeout, sync 404
      workerRegistry.reserveWorkerCapacity("w_sci_route", { jobId: "leak_reap_1", estimatedMemoryMb: 512, estimatedDiskMb: 200 });
      workerRegistry.reserveWorkerCapacity("w_sci_route", { jobId: "leak_poll_1", estimatedMemoryMb: 512, estimatedDiskMb: 200 });
      workerRegistry.reserveWorkerCapacity("w_sci_route", { jobId: "leak_404_1", estimatedMemoryMb: 512, estimatedDiskMb: 200 });
      assert.strictEqual(workerRegistry._getReservationCount(), 3);

      // Idempotent double-release returns true then false cleanly
      assert.strictEqual(workerRegistry.releaseWorkerReservation("leak_reap_1"), true);
      assert.strictEqual(workerRegistry.releaseWorkerReservation("leak_reap_1"), false);

      // Re-reserve leak_reap_1 and reap via reapStaleExecutionJobs
      workerRegistry.reserveWorkerCapacity("w_sci_route", { jobId: "leak_reap_1", estimatedMemoryMb: 512, estimatedDiskMb: 200 });
      patch(ExecutionJob, "find", () => ({ select: () => ({ lean: async () => [{ jobId: "leak_reap_1" }] }) }));
      patch(ExecutionJob, "updateMany", async () => ({ modifiedCount: 1 }));
      await executionService.reapStaleExecutionJobs(oid(), 2);
      assert.strictEqual(workerRegistry._getReservationCount(), 2);

      // pollWorkerUntilComplete timeout releases reservation
      patch(ExecutionJob, "findOne", () => makeChain({ status: "PREPARING", completedAt: null, aiAnalysis: null }));
      await executionService.pollWorkerUntilComplete("http://127.0.0.1:5992", "", "leak_poll_1", 10, { pollIntervalMs: 5 });
      assert.strictEqual(workerRegistry._getReservationCount(), 1);

      // sync 404 stale cleanup releases reservation
      global.fetch = async () => ({ ok: false, status: 404 });
      const lostJob = { jobId: "leak_404_1", selectedWorkerId: "w_sci_route", selectedWorkerUrl: "http://127.0.0.1:5992", status: "BUILDING", hackathon: hackId, team: teamId, updatedAt: new Date(Date.now() - 30000), logs: [] };
      patch(ExecutionJob, "findOne", () => makeChain(lostJob));
      patch(ExecutionJob, "findOneAndUpdate", () => makeChain(lostJob));
      await executionService.getExecutionStatus("leak_404_1", judgeActor);
      assert.strictEqual(workerRegistry._getReservationCount(), 0);
    } finally {
      global.fetch = origFetch;
      for (const [o, k, orig] of patches.reverse()) o[k] = orig;
      if (prevEnvWorker !== undefined) process.env.EXECUTION_WORKER_URL = prevEnvWorker; else delete process.env.EXECUTION_WORKER_URL;
      workerRegistry.clearWorkerRegistryForTests();
    }
  });

  await runTest("7. Fix 2: Pre-dispatch projectClassifierService & resolvePreDispatchProjectProfile classify stacks & fail closed on malicious/timeout multi-pool", async () => {
    workerRegistry.clearWorkerRegistryForTests();
    const patches = [];
    const patch = (o, k, v) => { patches.push([o, k, o[k]]); o[k] = v; };
    try {
      const reactProf = projectClassifierService.classifyProjectFromInlineFiles([
        { path: "package.json", content: JSON.stringify({ dependencies: { react: "^18.2.0" }, devDependencies: { vite: "^5.0.0" } }) },
      ]);
      assert.strictEqual(reactProf.recommendedWorkerPool, "standard");

      const fastApiProf = projectClassifierService.classifyProjectFromInlineFiles([
        { path: "requirements.txt", content: "fastapi==0.115.0\nuvicorn==0.30.0\n" },
        { path: "main.py", content: "from fastapi import FastAPI\napp = FastAPI()\n" },
      ]);
      assert.strictEqual(fastApiProf.recommendedWorkerPool, "standard");
      assert.ok(fastApiProf.frameworks.includes("FastAPI"));

      const geoProf = projectClassifierService.classifyProjectFromInlineFiles([
        { path: "requirements.txt", content: "geopandas==1.0.1\nrasterio==1.4.3\n" },
      ]);
      assert.strictEqual(geoProf.recommendedWorkerPool, "scientific");
      assert.ok(geoProf.systemLibraries.includes("GDAL"));

      const cpuTorchProf = projectClassifierService.classifyProjectFromInlineFiles([
        { path: "requirements.txt", content: "--extra-index-url https://download.pytorch.org/whl/cpu\ntorch==2.5.1\n" },
      ]);
      assert.strictEqual(cpuTorchProf.recommendedWorkerPool, "scientific");
      assert.strictEqual(cpuTorchProf.requiresGPU, false);

      const cudaTorchProf = projectClassifierService.classifyProjectFromInlineFiles([
        { path: "requirements.txt", content: "torch==2.5.1\nnvidia-cublas-cu12\n" },
        { path: "train.py", content: "import torch\nx = torch.tensor([1]).cuda()\n" },
      ]);
      assert.strictEqual(cudaTorchProf.recommendedWorkerPool, "gpu");
      assert.strictEqual(cudaTorchProf.requiresGPU, true);

      const monoProf = projectClassifierService.classifyProjectFromInlineFiles([
        { path: "backend/requirements.txt", content: "fastapi\nnumpy\n" },
        { path: "frontend/package.json", content: JSON.stringify({ dependencies: { react: "^18.0.0" } }) },
        { path: "compose.yaml", content: "services:\n  redis:\n    image: redis:7\n" },
      ]);
      assert.ok(monoProf.databases.includes("Redis"));

      // Mock GitHub inspectRepositoryManifests for real GitHub URL path tests
      workerRegistry.registerWorker(makeWorkerPayload({ workerId: "w_multi_sci", poolType: "scientific", internalUrl: "http://127.0.0.1:5072", systemLibraries: ["GDAL"] }));
      const baseJob = { jobId: "pre_1", sourceType: "github", sourceUrl: "https://github.com/org/repo", sourceBranch: "main", targetCommitSha: "" };

      // Missing manifests handled cleanly
      patch(githubService, "inspectRepositoryManifests", async () => ({
        ok: true,
        missingManifests: true,
        files: [{ path: "README.md", content: "# Hello" }],
      }));
      const missingRes = await executionService.resolvePreDispatchProjectProfile({ ...baseJob }, {});
      assert.strictEqual(missingRes.ok, true);
      assert.strictEqual(missingRes.projectProfile.classificationStatus, "no_manifests");

      // Malicious manifest path blocked upfront
      patch(githubService, "inspectRepositoryManifests", async () => ({
        ok: false,
        securityViolation: true,
        errorCode: "SECURITY_BLOCKED",
        error: "Rejected symlink manifest requirements.txt",
        files: [],
      }));
      const malRes = await executionService.resolvePreDispatchProjectProfile({ ...baseJob }, {});
      assert.strictEqual(malRes.ok, false);
      assert.strictEqual(malRes.errorCode, "SECURITY_BLOCKED");

      // Timeout refuses silent standard routing when worker pools exist
      patch(githubService, "inspectRepositoryManifests", async () => ({
        ok: false,
        timedOut: true,
        errorCode: "PRE_DISPATCH_TIMEOUT",
        error: "Pre-dispatch manifest inspection timed out after 6000ms.",
        files: [],
      }));
      const timeoutRes = await executionService.resolvePreDispatchProjectProfile({ ...baseJob }, {});
      assert.strictEqual(timeoutRes.ok, false);
      assert.strictEqual(timeoutRes.errorCode, "QUEUE_TIMEOUT");
      assert.match(timeoutRes.failureReason, /refusing to silently route/i);

      // Direct githubService.inspectRepositoryManifests verification (branch/commit pinning, depth-1 monorepo, symlink/traversal rejection, timeout)
      for (const [o, k, orig] of patches.reverse()) o[k] = orig;
      patches.length = 0;

      const requestedPaths = [];
      patch(githubApiClient, "request", async (reqPath, opts = {}) => {
        requestedPaths.push({ reqPath, opts });
        if (reqPath === "/repos/team/geo-app") {
          return { data: { default_branch: "main", private: false } };
        }
        if (reqPath.startsWith("/repos/team/geo-app/git/trees/deadbeef")) {
          return {
            data: {
              tree: [
                { path: "../evil/package.json", mode: "100644", type: "blob", size: 50 },
                { path: "requirements.txt", mode: "120000", type: "blob", size: 20 },
                { path: "backend/requirements.txt", mode: "100644", type: "blob", size: 64 },
                { path: "frontend/package.json", mode: "100644", type: "blob", size: 64 },
                { path: "very/deep/nested/dir/requirements.txt", mode: "100644", type: "blob", size: 20 },
              ],
            },
          };
        }
        if (reqPath.includes("/contents/backend/requirements.txt?ref=deadbeef")) {
          return {
            data: {
              type: "file",
              encoding: "base64",
              content: Buffer.from("fastapi==0.115.0\ngeopandas==1.0.1\n").toString("base64"),
            },
          };
        }
        if (reqPath.includes("/contents/frontend/package.json?ref=deadbeef")) {
          return {
            data: {
              type: "file",
              encoding: "base64",
              content: Buffer.from(JSON.stringify({ dependencies: { react: "^18.2.0" } })).toString("base64"),
            },
          };
        }
        throw new Error(`Unexpected GitHub path: ${reqPath}`);
      });

      const directInsp = await githubService.inspectRepositoryManifests("https://github.com/team/geo-app", {
        branch: "feature-x",
        commitSha: "deadbeef",
        authToken: "gho_secret_token_never_expose",
      });
      assert.strictEqual(directInsp.ok, true);
      assert.strictEqual(directInsp.resolvedBranch, "feature-x");
      assert.strictEqual(directInsp.commitSha, "deadbeef");
      assert.strictEqual(directInsp.files.length, 2);
      assert.strictEqual(directInsp.files.some((f) => f.path.includes("..") || f.path.includes("deep")), false);
      assert.strictEqual(directInsp.unsafeManifestPaths.length, 2);
      const clsDirect = projectClassifierService.classifyProjectFromInlineFiles(directInsp.files);
      assert.strictEqual(clsDirect.recommendedWorkerPool, "scientific");
      assert.ok(clsDirect.systemLibraries.includes("GDAL"));

      // Direct timeout enforcement inside inspectRepositoryManifests (also verifies authToken never leaks)
      patch(githubApiClient, "request", async () => {
        await new Promise((r) => setTimeout(r, 700));
        return { data: {} };
      });
      const timedOutInsp = await githubService.inspectRepositoryManifests("https://github.com/team/slow-repo", {
        timeoutMs: 500,
        authToken: "gho_secret_token_never_expose",
      });
      assert.strictEqual(timedOutInsp.ok, false);
      assert.strictEqual(timedOutInsp.timedOut, true);
      assert.strictEqual(JSON.stringify(timedOutInsp).includes("gho_secret_token_never_expose"), false);
    } finally {
      for (const [o, k, orig] of patches.reverse()) o[k] = orig;
      workerRegistry.clearWorkerRegistryForTests();
    }
  });

  console.log(`\nPHASE 2 SCHEDULER & WORKER POOLS RESULTS: ${passed} passed, ${failed} failed out of ${passed + failed}`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error("Fatal Phase 2 backend test error:", err);
  process.exit(1);
});
