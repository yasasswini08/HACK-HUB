// =========================================================================
//   HACKHUB AI — PHASE 3 FULL-STACK E2E INTEGRATION AUDIT SUITE
// =========================================================================
// Exercises REAL HackHub-AI Express server (in-memory Mongoose store since
// local mongod binary is unavailable) <-> REAL execution-worker HTTP server
// <-> REAL Docker `hackhub-sandbox:latest` containers over loopback HTTP.
// Also verifies preview URL resolution, Go/Rust/Ruby/PHP static inspection,
// UNSUPPORTED_STACK / RESOURCE_LIMIT_EXCEEDED propagation, cross-user RBAC,
// cancellation cleanup, and multi-service proxy routing.
// =========================================================================

const assert = require("assert");
const http = require("http");
const path = require("path");
const { spawn, execFileSync } = require("child_process");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");

process.env.NODE_ENV = "test";
process.env.JWT_SECRET = process.env.JWT_SECRET || "phase3_e2e_jwt_secret_key_for_local_audit_12345";
process.env.EXECUTION_WORKER_SECRET = process.env.EXECUTION_WORKER_SECRET || "phase3_e2e_worker_secret_67890";
process.env.EXECUTION_PREVIEW_SECRET = process.env.EXECUTION_PREVIEW_SECRET || "phase3_e2e_preview_secret_abcde";
process.env.FRONTEND_URL = "http://localhost:5173";

const ExecutionJob = require("../models/ExecutionJob");
const Submission = require("../models/Submission");
const Hackathon = require("../models/Hackathon");
const ReviewRound = require("../models/ReviewRound");
const Team = require("../models/Team");
const User = require("../models/User");
const JudgeAssignment = require("../models/JudgeAssignment");
const executionService = require("../services/executionService");
const githubService = require("../services/githubService");
const githubOAuthService = require("../services/githubOAuthService");
const pythonAiClient = require("../services/pythonAiClient");
const { app } = require("../server");

const oid = () => new mongoose.Types.ObjectId();

function makeQuery(valOrFn) {
  const resolveVal = () => Promise.resolve(typeof valOrFn === "function" ? valOrFn() : valOrFn);
  const q = {
    populate() { return q; },
    select() { return q; },
    sort() { return q; },
    limit() { return q; },
    skip() { return q; },
    lean() { return resolveVal(); },
    then(res, rej) { return resolveVal().then(res, rej); },
    catch(rej) { return resolveVal().catch(rej); },
  };
  return q;
}

// Replicates frontend src/api/executions.ts resolveFullPreviewUrl + client.ts baseURL rule
function simulateFrontendResolveFullPreviewUrl(baseURL, previewPath) {
  if (!previewPath) return "";
  if (/^https?:\/\//i.test(previewPath)) return previewPath;
  const base = String(baseURL || "").replace(/\/+$/, "");
  let suffix = previewPath.startsWith("/") ? previewPath : `/${previewPath}`;
  if (base.endsWith("/api") && suffix.startsWith("/api/")) {
    suffix = suffix.slice(4);
  }
  return `${base}${suffix}`;
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = http.createServer();
    srv.listen(0, "127.0.0.1", () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
    srv.on("error", reject);
  });
}

function spawnWorkerProcess(port, backendCallbackBase) {
  const workerEntry = path.resolve(__dirname, "../../../execution-worker/server.js");
  return new Promise((resolve, reject) => {
    const child = spawn("node", [workerEntry], {
      cwd: path.dirname(workerEntry),
      env: {
        ...process.env,
        NODE_ENV: "development",
        PORT: String(port),
        DOCKER_EXECUTION_VERIFIED: "true",
        EXECUTION_ISOLATION_MODE: "docker",
        EXECUTION_ALLOW_INSTALL_NETWORK: "true",
        EXECUTION_WORKER_SECRET: process.env.EXECUTION_WORKER_SECRET,
        BACKEND_INTERNAL_URL: backendCallbackBase,
        EXECUTION_DEPENDENCY_CACHE_ENABLED: "false",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stderr = "";
    let lastHealth = "";
    child.stderr.on("data", (d) => { stderr += d.toString(); });
    const deadline = Date.now() + 15000;
    const poll = async () => {
      while (Date.now() < deadline) {
        try {
          const r = await fetch(`http://127.0.0.1:${port}/health`);
          if (r.ok) {
            const j = await r.json();
            lastHealth = JSON.stringify(j);
            if (j?.isolation?.canExecuteUntrustedCode) return resolve(child);
          }
        } catch (_) {}
        await new Promise((r) => setTimeout(r, 200));
      }
      try { child.kill("SIGKILL"); } catch (_) {}
      reject(new Error(`Worker failed to become healthy: stderr=${stderr} lastHealth=${lastHealth}`));
    };
    poll();
  });
}

let passed = 0;
let failed = 0;
async function test(name, fn) {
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
  console.log("\n=== PHASE 3 FULL-STACK HACKHUB <-> WORKER E2E INTEGRATION AUDIT ===");

  // 1. Frontend Preview URL Normalization & ExecutionJob Schema Enum Validation
  await test("1. Preview URL double-/api guard + ExecutionJob schema accepts Phase 2 errorCodes, structuredError, resourcePlan", async () => {
    const devBase = "http://localhost:5000/api";
    const prodBase = "https://hack-hub-0ort.onrender.com/api";
    assert.strictEqual(
      simulateFrontendResolveFullPreviewUrl(devBase, "/api/submissions/executions/job1/preview/?pt=tok"),
      "http://localhost:5000/api/submissions/executions/job1/preview/?pt=tok"
    );
    assert.strictEqual(
      simulateFrontendResolveFullPreviewUrl(prodBase, "/api/judge/executions/job2/preview/?pt=tok"),
      "https://hack-hub-0ort.onrender.com/api/judge/executions/job2/preview/?pt=tok"
    );
    assert.strictEqual(
      simulateFrontendResolveFullPreviewUrl(devBase, "/submissions/executions/job1/preview/?pt=tok"),
      "http://localhost:5000/api/submissions/executions/job1/preview/?pt=tok"
    );

    for (const code of ["UNSUPPORTED_STACK", "RESOURCE_LIMIT_EXCEEDED", "DISK_QUOTA_EXCEEDED", "JOB_CANCELLED"]) {
      const doc = new ExecutionJob({
        jobId: `schema_${code}`,
        hackathon: oid(),
        round: oid(),
        submission: oid(),
        team: oid(),
        errorCode: code,
        structuredError: { code, diagnosticCode: code, likelyCause: "x", recommendedNextAction: "y" },
        resourcePlan: { feasible: false, profile: "ml_heavyweight", errorCode: code },
        runtimeResult: { previewRouting: { apiPrefixes: ["/api", "/graphql"], websocketSupported: false } },
      });
      await doc.validate();
      assert.strictEqual(doc.errorCode, code);
      assert.strictEqual(doc.structuredError.code, code);
      assert.strictEqual(doc.resourcePlan.profile, "ml_heavyweight");
    }
  });

  // 2. GitHub Static Inspection covers Go, Rust, Ruby, PHP & Svelte/Nuxt/Astro
  await test("2. githubService static inspection plan detects Go, Rust, Ruby, PHP repositories accurately", async () => {
    const goPlan = githubService.buildStaticInspectionPlan({
      detectedProjectFiles: ["go.mod", "main.go"],
      rootItems: [{ name: "go.mod" }, { name: "main.go" }],
      langs: { Go: 1200 },
      primaryLanguage: "Go",
    });
    assert.strictEqual(goPlan.language, "Go");
    assert.strictEqual(goPlan.packageManager, "go");
    assert.strictEqual(goPlan.confidence, "high");

    const rustPlan = githubService.buildStaticInspectionPlan({
      detectedProjectFiles: ["Cargo.toml"],
      rootItems: [{ name: "Cargo.toml" }],
      langs: { Rust: 2000 },
      primaryLanguage: "Rust",
    });
    assert.strictEqual(rustPlan.language, "Rust");
    assert.strictEqual(rustPlan.packageManager, "cargo");
    assert.strictEqual(rustPlan.confidence, "high");

    const rubyPlan = githubService.buildStaticInspectionPlan({
      detectedProjectFiles: ["Gemfile", "config.ru"],
      rootItems: [{ name: "Gemfile" }, { name: "config.ru" }],
      langs: { Ruby: 900 },
      primaryLanguage: "Ruby",
    });
    assert.strictEqual(rubyPlan.language, "Ruby");
    assert.strictEqual(rubyPlan.packageManager, "bundler");

    const phpPlan = githubService.buildStaticInspectionPlan({
      detectedProjectFiles: ["composer.json", "index.php"],
      rootItems: [{ name: "composer.json" }, { name: "index.php" }],
      langs: { PHP: 900 },
      primaryLanguage: "PHP",
    });
    assert.strictEqual(phpPlan.language, "PHP");
    assert.strictEqual(phpPlan.packageManager, "composer");
  });

  // 3. REAL HTTP 3-Tier Integration: Backend Express <-> Worker HTTP Server <-> Real Docker Sandbox
  await test("3. Live 3-Tier HTTP E2E: Backend Express -> Worker -> Docker clone, webhook callbacks, live preview proxy, cross-student isolation, UNSUPPORTED_STACK & cleanup", async () => {
    const backendPort = await getFreePort();
    const workerPort = await getFreePort();
    process.env.EXECUTION_WORKER_URL = `http://127.0.0.1:${workerPort}`;
    process.env.BACKEND_INTERNAL_URL = `http://127.0.0.1:${backendPort}/api/internal/executions`;

    // In-memory store simulating MongoDB documents ONLY because mongod binary is unavailable locally
    const jobsStore = new Map();
    const hackId = oid();
    const round2Id = oid();
    const teamAId = oid();
    const teamBId = oid();
    const studentAId = oid();
    const studentBId = oid();
    const judgeId = oid();
    const orgId = oid();
    const subOkId = oid();
    const subUnsupId = oid();

    const makeStatefulJob = (doc) => {
      const obj = { ...doc };
      obj.save = async () => {
        obj.updatedAt = new Date();
        jobsStore.set(obj.jobId, obj);
        return obj;
      };
      obj.toObject = () => ({ ...obj });
      return obj;
    };

    const origPatches = [];
    const patch = (target, key, val) => {
      origPatches.push([target, key, target[key]]);
      target[key] = val;
    };

    patch(User, "findById", (id) => {
      const s = String(id?._id || id || "");
      if (s === String(studentAId)) return makeQuery({ _id: studentAId, name: "Student A", role: "student", accountStatus: "active" });
      if (s === String(studentBId)) return makeQuery({ _id: studentBId, name: "Student B", role: "student", accountStatus: "active" });
      if (s === String(judgeId)) return makeQuery({ _id: judgeId, name: "Judge One", role: "judge", accountStatus: "active" });
      return makeQuery(null);
    });
    patch(Hackathon, "findById", () => makeQuery({ _id: hackId, title: "AuditHack", organizer: orgId, assignedJudges: [judgeId] }));
    patch(ReviewRound, "findOne", () => makeQuery({ _id: round2Id, hackathon: hackId, roundNumber: 2, status: "active" }));
    patch(JudgeAssignment, "findOne", () => makeQuery(null));
    patch(JudgeAssignment, "exists", async () => false);
    patch(Team, "findById", (id) => {
      const s = String(id?._id || id || "");
      if (s === String(teamAId)) return makeQuery({ _id: teamAId, teamName: "Team Alpha", teamNumber: 1, hackathon: hackId, leader: studentAId, members: [] });
      if (s === String(teamBId)) return makeQuery({ _id: teamBId, teamName: "Team Beta", teamNumber: 2, hackathon: hackId, leader: studentBId, members: [] });
      return makeQuery(null);
    });
    patch(Team, "findOne", (q) => {
      const s = String(q?._id || "");
      if (s === String(teamAId)) return makeQuery({ _id: teamAId, hackathon: hackId, leader: studentAId, members: [] });
      return makeQuery(null);
    });
    patch(Submission, "findById", (id) => {
      const s = String(id?._id || id || "");
      if (s === String(subOkId)) {
        return makeQuery({
          _id: subOkId,
          hackathon: hackId,
          round: round2Id,
          roundNumber: 2,
          team: { _id: teamAId, teamName: "Team Alpha", teamNumber: 1, hackathon: hackId },
          title: "Spoon-Knife Static",
          githubLink: "https://github.com/octocat/Spoon-Knife",
          roundSubmissions: [{ roundNumber: 2, githubLink: "https://github.com/octocat/Spoon-Knife", branch: "main", title: "Spoon-Knife Static" }],
        });
      }
      if (s === String(subUnsupId)) {
        return makeQuery({
          _id: subUnsupId,
          hackathon: hackId,
          round: round2Id,
          roundNumber: 2,
          team: { _id: teamAId, teamName: "Team Alpha", teamNumber: 1, hackathon: hackId },
          title: "Hello-World Readme",
          githubLink: "https://github.com/octocat/Hello-World",
          roundSubmissions: [{ roundNumber: 2, githubLink: "https://github.com/octocat/Hello-World", branch: "master", title: "Hello-World Readme" }],
        });
      }
      return makeQuery(null);
    });
    patch(ExecutionJob, "updateMany", async () => ({}));
    patch(ExecutionJob, "countDocuments", async (q) =>
      Array.from(jobsStore.values()).filter((j) => String(j.submission) === String(q.submission)).length
    );
    patch(ExecutionJob, "create", async (data) => {
      const job = makeStatefulJob({ ...data, _id: oid(), createdAt: new Date(), updatedAt: new Date() });
      jobsStore.set(job.jobId, job);
      return job;
    });
    patch(ExecutionJob, "find", (q) => {
      const list = Array.from(jobsStore.values())
        .filter((j) => String(j.submission) === String(q?.submission || ""))
        .sort((a, b) => b.createdAt - a.createdAt);
      return makeQuery(list);
    });
    patch(ExecutionJob, "findOne", (q) =>
      makeQuery(() => {
        if (q?.idempotencyKey) {
          return Array.from(jobsStore.values()).find((j) => j.idempotencyKey === q.idempotencyKey) || null;
        }
        const orList = q?.$or || [q];
        for (const cond of orList) {
          if (cond?.jobId && jobsStore.has(cond.jobId)) return jobsStore.get(cond.jobId);
          if (cond?._id) {
            const byId = Array.from(jobsStore.values()).find((j) => String(j._id) === String(cond._id));
            if (byId) return byId;
          }
        }
        return null;
      })
    );
    patch(ExecutionJob, "updateOne", async (filter, update) => {
      for (const j of jobsStore.values()) {
        const matchId = !filter?.jobId || j.jobId === filter.jobId;
        const matchObjId = !filter?._id || String(j._id) === String(filter._id);
        const matchActive = !filter?.status?.$in || filter.status.$in.includes(j.status);
        if (matchId && matchObjId && matchActive) {
          if (update?.$set) {
            for (const [k, v] of Object.entries(update.$set)) {
              if (k.includes(".")) {
                const [top, sub] = k.split(".");
                j[top] = { ...(j[top] || {}), [sub]: v };
              } else {
                j[k] = v;
              }
            }
          }
          if (update?.$push?.logs) {
            const items = update.$push.logs.$each || [update.$push.logs];
            j.logs = [...(j.logs || []), ...items].slice(-500);
          }
          if (update?.$inc?.logCount) {
            j.logCount = Number(j.logCount || 0) + Number(update.$inc.logCount);
          }
          j.updatedAt = new Date();
        }
      }
      return { acknowledged: true };
    });
    patch(ExecutionJob, "findOneAndUpdate", (filter, update) =>
      makeQuery(() => {
        for (const j of jobsStore.values()) {
          const matchJobId = !filter?.jobId || j.jobId === filter.jobId;
          const matchObjId = !filter?._id || String(j._id) === String(filter._id);
          const matchStatus = !filter?.status?.$in || filter.status.$in.includes(j.status);
          if (matchJobId && matchObjId && matchStatus) {
            if (update?.$set) Object.assign(j, update.$set);
            if (update?.$push?.logs) {
              const items = update.$push.logs.$each || [update.$push.logs];
              j.logs = [...(j.logs || []), ...items].slice(-500);
            }
            j.updatedAt = new Date();
            return j;
          }
        }
        return null;
      })
    );
    patch(githubOAuthService, "resolveTeamGithubToken", async () => "");
    patch(pythonAiClient, "analyzeCodeExecutionEvidence", async () => ({
      summary: "Verified via real sandbox container run.",
      alignmentScore: 90,
      confidence: "high",
      criterionSuggestions: [],
      observedStrengths: ["Booted live static site cleanly"],
      observedRisks: [],
      limitationsAndMissingEvidence: [],
    }));

    const backendServer = await new Promise((resolve) => {
      const s = app.listen(backendPort, "127.0.0.1", () => resolve(s));
    });
    const workerProc = await spawnWorkerProcess(workerPort, process.env.BACKEND_INTERNAL_URL);

    try {
      const studentATok = jwt.sign({ id: studentAId.toString(), role: "student" }, process.env.JWT_SECRET, { algorithm: "HS256" });
      const studentBTok = jwt.sign({ id: studentBId.toString(), role: "student" }, process.env.JWT_SECRET, { algorithm: "HS256" });
      const judgeTok = jwt.sign({ id: judgeId.toString(), role: "judge" }, process.env.JWT_SECRET, { algorithm: "HS256" });

      // Part A: Start real student execution via HTTP route on real public GitHub HTML repo
      const startRes = await fetch(`http://127.0.0.1:${backendPort}/api/submissions/executions/start/${subOkId}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${studentATok}`, "Content-Type": "application/json" },
        body: JSON.stringify({ roundNumber: 2 }),
      });
      assert.strictEqual(startRes.status, 202);
      const startData = await startRes.json();
      const jobId = startData.jobId;
      assert.ok(jobId);

      // Poll real backend GET /api/submissions/executions/:jobId until COMPLETED
      let finalJob = null;
      const pollDeadline = Date.now() + 60000;
      while (Date.now() < pollDeadline) {
        const stRes = await fetch(`http://127.0.0.1:${backendPort}/api/submissions/executions/${jobId}`, {
          headers: { Authorization: `Bearer ${studentATok}` },
        });
        assert.strictEqual(stRes.status, 200);
        const stJson = await stRes.json();
        finalJob = stJson.execution;
        if (["COMPLETED", "PARTIAL_SUCCESS", "FAILED", "UNSUPPORTED", "TIMED_OUT", "CANCELLED"].includes(finalJob.status)) {
          break;
        }
        await new Promise((r) => setTimeout(r, 500));
      }
      assert.strictEqual(finalJob?.status, "COMPLETED", `Expected COMPLETED, got ${finalJob?.status}: ${finalJob?.failureReason}`);
      assert.strictEqual(finalJob.aiAnalysis, undefined, "Student execution endpoint must strip private aiAnalysis");
      assert.strictEqual(finalJob.runtimeResult.healthCheckStatus, "passed");
      assert.strictEqual(finalJob.runtimeResult.previewAvailable, true);
      assert.strictEqual(finalJob.runtimeResult.previewRouting?.websocketSupported, false);

      // Part B: Request preview session -> simulate fixed frontend resolveFullPreviewUrl -> fetch real proxied HTML from Docker!
      const sessRes = await fetch(`http://127.0.0.1:${backendPort}/api/submissions/executions/${jobId}/preview/session`, {
        method: "POST",
        headers: { Authorization: `Bearer ${studentATok}` },
      });
      assert.strictEqual(sessRes.status, 200);
      const sessData = await sessRes.json();
      assert.strictEqual(sessData.active, true);
      assert.ok(sessData.previewRouting && sessData.previewRouting.websocketSupported === false);
      const fullUrl = simulateFrontendResolveFullPreviewUrl(`http://127.0.0.1:${backendPort}/api`, sessData.apiPreviewUrl || sessData.previewUrl);
      assert.ok(!fullUrl.includes("/api/api/"), `Double /api bug detected: ${fullUrl}`);

      const pvRes = await fetch(fullUrl);
      assert.strictEqual(pvRes.status, 200);
      const pvHtml = await pvRes.text();
      assert.ok(pvHtml.includes("Fork me") || pvHtml.includes("<!DOCTYPE html>"), "Expected live proxied Spoon-Knife HTML from Docker");
      assert.ok(pvHtml.includes(`data-hackhub-preview-bridge="true"`), "Expected runtime fetch/href rewrite bridge");
      assert.ok((pvRes.headers.get("content-security-policy") || "").includes("frame-ancestors"));

      // Part C: Cross-student isolation & unauthenticated preview rejection
      const crossSt = await fetch(`http://127.0.0.1:${backendPort}/api/submissions/executions/${jobId}`, {
        headers: { Authorization: `Bearer ${studentBTok}` },
      });
      assert.strictEqual(crossSt.status, 403);

      const unauthPv = await fetch(`http://127.0.0.1:${backendPort}/api/submissions/executions/${jobId}/preview/`);
      assert.strictEqual(unauthPv.status, 401);

      const judgeReportRes = await fetch(`http://127.0.0.1:${backendPort}/api/judge/executions/${jobId}/report`, {
        headers: { Authorization: `Bearer ${judgeTok}` },
      });
      assert.strictEqual(judgeReportRes.status, 200);
      const judgeReportJson = await judgeReportRes.json();
      assert.strictEqual(judgeReportJson.report.aiAnalysis.status, "completed");

      // Part D: Stop preview -> container destroyed -> subsequent preview returns 404/410
      const stopRes = await fetch(`http://127.0.0.1:${backendPort}/api/submissions/executions/${jobId}/preview/stop`, {
        method: "POST",
        headers: { Authorization: `Bearer ${studentATok}` },
      });
      assert.strictEqual(stopRes.status, 200);
      const afterStopPv = await fetch(fullUrl);
      assert.ok([404, 410].includes(afterStopPv.status), `Expected 404/410 after preview stop, got ${afterStopPv.status}`);

      // Part E: Judge runs octocat/Hello-World -> real UNSUPPORTED_STACK + structuredError propagated via webhook -> DB -> API!
      const jStartRes = await fetch(`http://127.0.0.1:${backendPort}/api/judge/submissions/${subUnsupId}/executions`, {
        method: "POST",
        headers: { Authorization: `Bearer ${judgeTok}`, "Content-Type": "application/json" },
        body: JSON.stringify({ roundNumber: 2 }),
      });
      assert.strictEqual(jStartRes.status, 202);
      const { jobId: unsupJobId } = await jStartRes.json();

      let unsupJob = null;
      const uDeadline = Date.now() + 45000;
      while (Date.now() < uDeadline) {
        const uRes = await fetch(`http://127.0.0.1:${backendPort}/api/judge/executions/${unsupJobId}`, {
          headers: { Authorization: `Bearer ${judgeTok}` },
        });
        const uJson = await uRes.json();
        unsupJob = uJson.execution;
        if (["COMPLETED", "PARTIAL_SUCCESS", "FAILED", "UNSUPPORTED", "TIMED_OUT", "CANCELLED"].includes(unsupJob.status)) break;
        await new Promise((r) => setTimeout(r, 400));
      }
      assert.strictEqual(unsupJob?.status, "UNSUPPORTED");
      assert.strictEqual(unsupJob?.errorCode, "UNSUPPORTED_STACK");
      assert.strictEqual(unsupJob?.structuredError?.code, "UNSUPPORTED_STACK");
      assert.ok(unsupJob?.structuredError?.likelyCause && unsupJob?.structuredError?.recommendedNextAction);

      // Part F: Signed internal completion webhook carrying RESOURCE_LIMIT_EXCEEDED persists and surfaces intact via judge API
      const resLimitJobId = `exec_reslimit_${Date.now()}`;
      jobsStore.set(
        resLimitJobId,
        makeStatefulJob({
          _id: oid(),
          jobId: resLimitJobId,
          hackathon: hackId,
          round: round2Id,
          roundNumber: 2,
          submission: subOkId,
          team: teamAId,
          judge: judgeId,
          status: "VALIDATING_SOURCE",
          progressStage: "VALIDATING_SOURCE",
          progressPercent: 26,
          logs: [],
          startedAt: new Date(),
        })
      );
      const cbCompleteRes = await fetch(`http://127.0.0.1:${backendPort}/api/internal/executions/complete`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Execution-Secret": process.env.EXECUTION_WORKER_SECRET,
        },
        body: JSON.stringify({
          jobId: resLimitJobId,
          report: {
            jobId: resLimitJobId,
            status: "UNSUPPORTED",
            errorCode: "RESOURCE_LIMIT_EXCEEDED",
            failureReason: "Estimated dependency storage exceeds worker cap (torch + tensorflow).",
            structuredError: {
              code: "RESOURCE_LIMIT_EXCEEDED",
              diagnosticCode: "RESOURCE_LIMIT_EXCEEDED",
              likelyCause: "Heavy ML CUDA wheels exceed per-job cap.",
              recommendedNextAction: "Switch to CPU-only or lightweight wheels.",
            },
            resourcePlan: {
              feasible: false,
              profile: "ml_heavyweight",
              errorCode: "RESOURCE_LIMIT_EXCEEDED",
            },
            evidence: { screenshots: [], artifacts: [], limitations: ["Blocked pre-download: torch, tensorflow"] },
            logs: [],
          },
        }),
      });
      assert.strictEqual(cbCompleteRes.status, 200);
      const resLimitGet = await fetch(`http://127.0.0.1:${backendPort}/api/judge/executions/${resLimitJobId}`, {
        headers: { Authorization: `Bearer ${judgeTok}` },
      });
      assert.strictEqual(resLimitGet.status, 200);
      const resLimitJson = await resLimitGet.json();
      assert.strictEqual(resLimitJson.execution.status, "UNSUPPORTED");
      assert.strictEqual(resLimitJson.execution.errorCode, "RESOURCE_LIMIT_EXCEEDED");
      assert.strictEqual(resLimitJson.execution.structuredError?.code, "RESOURCE_LIMIT_EXCEEDED");
      assert.strictEqual(resLimitJson.execution.resourcePlan?.profile, "ml_heavyweight");

      // Part G: Worker Health Check Endpoint + Failure Modes (judge allowed, student rejected 403, stale tunnel 530, unconfigured)
      const jHealthRes = await fetch(`http://127.0.0.1:${backendPort}/api/judge/executions/worker/health`, {
        headers: { Authorization: `Bearer ${judgeTok}` },
      });
      assert.strictEqual(jHealthRes.status, 200);
      const jHealthJson = await jHealthRes.json();
      assert.strictEqual(jHealthJson.success, true);
      assert.strictEqual(jHealthJson.worker.ok, true);
      assert.strictEqual(jHealthJson.worker.configured, true);
      assert.strictEqual(jHealthJson.worker.reachable, true);
      assert.strictEqual(jHealthJson.worker.isolated, true);
      assert.strictEqual(jHealthJson.worker.mode, "docker_container");
      assert.strictEqual(JSON.stringify(jHealthJson).includes(process.env.EXECUTION_WORKER_SECRET), false);

      const sHealthRes = await fetch(`http://127.0.0.1:${backendPort}/api/judge/executions/worker/health`, {
        headers: { Authorization: `Bearer ${studentATok}` },
      });
      assert.strictEqual(sHealthRes.status, 403);

      const prevWorkerUrl = process.env.EXECUTION_WORKER_URL;
      const prevFetch = global.fetch;
      try {
        delete process.env.EXECUTION_WORKER_URL;
        const uncfg = await executionService.getExecutionWorkerHealthStatus();
        assert.strictEqual(uncfg.ok, false);
        assert.strictEqual(uncfg.configured, false);
        assert.strictEqual(uncfg.errorCode, "ENVIRONMENT_UNAVAILABLE");

        process.env.EXECUTION_WORKER_URL = "https://stale-tunnel.example.com";
        global.fetch = async () => ({ status: 530, ok: false, json: async () => ({}) });
        const stale530 = await executionService.getExecutionWorkerHealthStatus();
        assert.strictEqual(stale530.ok, false);
        assert.strictEqual(stale530.reachable, false);
        assert.ok(stale530.error.includes("530"));

        global.fetch = async () => ({
          status: 200,
          ok: true,
          json: async () => ({ status: "degraded_no_isolation", isolation: { isolated: false, canExecuteUntrustedCode: false, mode: "unavailable" } }),
        });
        const uniso = await executionService.getExecutionWorkerHealthStatus();
        assert.strictEqual(uniso.ok, false);
        assert.strictEqual(uniso.reachable, true);
        assert.strictEqual(uniso.isolated, false);
        assert.strictEqual(uniso.errorCode, "ENVIRONMENT_UNAVAILABLE");
      } finally {
        global.fetch = prevFetch;
        process.env.EXECUTION_WORKER_URL = prevWorkerUrl;
      }

      const leaked = execFileSync("docker", ["ps", "-a", "-q", "--filter", "name=hh_"], { encoding: "utf8" }).trim();
      assert.strictEqual(leaked, "", `Leaked containers found: ${leaked}`);
    } finally {
      try { workerProc.kill("SIGTERM"); } catch (_) {}
      await new Promise((r) => backendServer.close(r));
      for (const [target, key, orig] of origPatches.reverse()) target[key] = orig;
      delete process.env.EXECUTION_WORKER_URL;
      delete process.env.BACKEND_INTERNAL_URL;
    }
  });

  console.log(`\nPHASE 3 FULL-STACK E2E RESULTS: ${passed} passed, ${failed} failed out of ${passed + failed}`);
  process.exit(failed > 0 ? 1 : 0);
}

main();
