// =========================================================================
//   HACKHUB AI — PHASE 4 REAL MONGODB PERSISTENCE & LIFECYCLE TEST
// =========================================================================
// Verifies Mongoose models, index synchronization, connection lifecycle,
// ExecutionJob state transitions, structured errors, preview metadata, and
// AuditLog/Notification persistence against a disposable local MongoDB instance.
//
// Strictly uses utils/testDbGuard (refuses production or implicit `test` DB).
// Does NOT read .env files or expose credentials.
//
// Usage (with disposable local container):
//   TEST_MONGODB_URI="mongodb://127.0.0.1:27099/hackhub_phase4_local_test" \
//     node tests/phase4_mongodb_persistence.test.js
// =========================================================================

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const mongoose = require("mongoose");

process.env.NODE_ENV = "test";
process.env.JWT_SECRET = process.env.JWT_SECRET || "phase4_mongo_test_jwt_secret_1234567890";
process.env.EXECUTION_WORKER_SECRET = process.env.EXECUTION_WORKER_SECRET || "phase4_mongo_test_worker_secret_12345";
process.env.EXECUTION_PREVIEW_SECRET = process.env.EXECUTION_PREVIEW_SECRET || "phase4_mongo_test_preview_secret_12345";

const connectDB = require("../config/db");
const {
  resolveSafeTestDbConfig,
  assertSafeNonProdConnection,
  connectSafeTestDB,
} = require("../utils/testDbGuard");
const { createGracefulShutdown } = require("../server");
const executionService = require("../services/executionService");
const pythonAiClient = require("../services/pythonAiClient");

const User = require("../models/User");
const Hackathon = require("../models/Hackathon");
const ReviewRound = require("../models/ReviewRound");
const Team = require("../models/Team");
const Submission = require("../models/Submission");
const JudgeAssignment = require("../models/JudgeAssignment");
const ExecutionJob = require("../models/ExecutionJob");
const AuditLog = require("../models/AuditLog");
const Notification = require("../models/Notification");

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
  console.log("\n=== PHASE 4 DISPOSABLE MONGODB PERSISTENCE & INDEX AUDIT ===");

  const safeCfg = resolveSafeTestDbConfig(process.env, { purpose: "phase4_mongodb_persistence" });
  const mongoDriverPkg = require("mongodb/package.json");
  const mongoosePkg = require("mongoose/package.json");
  console.log(`  Driver: mongoose@${mongoosePkg.version}, mongodb@${mongoDriverPkg.version}`);

  const origAiAnalyze = pythonAiClient.analyzeCodeExecutionEvidence;
  pythonAiClient.analyzeCodeExecutionEvidence = async () => ({
    summary: "Real MongoDB integration test AI analysis.",
    alignmentScore: 88,
    confidence: "high",
    criterionSuggestions: [],
    observedStrengths: ["Persisted execution evidence in MongoDB"],
    observedRisks: [],
    limitationsAndMissingEvidence: [],
  });

  try {
    await connectSafeTestDB(mongoose, {
      purpose: "phase4_mongodb_persistence",
      env: process.env,
      mongooseOptions: { autoIndex: false },
    });

    await test("1. MongoDB server version & config/db.js connectDB hardening lifecycle", async () => {
      const buildInfo = await mongoose.connection.db.command({ buildInfo: 1 });
      console.log(`  Connected MongoDB Server: v${buildInfo.version} (db=${mongoose.connection.db.databaseName})`);
      const major = Number(String(buildInfo.version || "0").split(".")[0]);
      assert.ok(major >= 5, `Expected MongoDB >= 5.0 for mongodb@${mongoDriverPkg.version}, got ${buildInfo.version}`);

      // Verify connectDB works when explicitly configured with staging guard semantics against loopback test DB
      await mongoose.disconnect();
      assert.strictEqual(mongoose.connection.readyState, 0);

      const prevEnv = {
        NODE_ENV: process.env.NODE_ENV,
        MONGODB_URI: process.env.MONGODB_URI,
        MONGODB_DB_NAME: process.env.MONGODB_DB_NAME,
      };
      try {
        process.env.NODE_ENV = "staging";
        process.env.MONGODB_URI = safeCfg.uri;
        process.env.MONGODB_DB_NAME = safeCfg.dbName;
        const conn = await connectDB();
        assert.strictEqual(conn.readyState, 1);
        assert.strictEqual(conn.db.databaseName, safeCfg.dbName);
        assert.strictEqual(mongoose.get("autoIndex"), true); // mongoose default unchanged; per-connect autoIndex: false in db.js
      } finally {
        process.env.NODE_ENV = prevEnv.NODE_ENV;
        if (prevEnv.MONGODB_URI !== undefined) process.env.MONGODB_URI = prevEnv.MONGODB_URI;
        else delete process.env.MONGODB_URI;
        if (prevEnv.MONGODB_DB_NAME !== undefined) process.env.MONGODB_DB_NAME = prevEnv.MONGODB_DB_NAME;
        else delete process.env.MONGODB_DB_NAME;
      }
    });

    await test("2. All Mongoose models in models/*.js load cleanly and syncIndexes() succeeds on MongoDB", async () => {
      const modelsDir = path.resolve(__dirname, "../models");
      const files = fs.readdirSync(modelsDir).filter((f) => f.endsWith(".js")).sort();
      assert.ok(files.length >= 25, `Expected full model set, found ${files.length}`);

      for (const file of files) {
        const model = require(path.join(modelsDir, file));
        if (model && typeof model.syncIndexes === "function") {
          await model.syncIndexes();
        }
      }

      const execIndexes = await ExecutionJob.collection.indexes();
      const indexNames = new Set(execIndexes.map((idx) => idx.name));
      assert.ok(indexNames.has("jobId_1"), "Missing ExecutionJob jobId_1 index");
      assert.ok(indexNames.has("idempotencyKey_1"), "Missing ExecutionJob idempotencyKey_1 index");
      assert.ok(indexNames.has("submission_1_createdAt_-1"), "Missing ExecutionJob submission_1_createdAt_-1 index");
      assert.ok(indexNames.has("hackathon_1_round_1_team_1"), "Missing ExecutionJob hackathon_1_round_1_team_1 index");
      assert.ok(indexNames.has("judge_1_createdAt_-1"), "Missing ExecutionJob judge_1_createdAt_-1 index");

      const idempIdx = execIndexes.find((i) => i.name === "idempotencyKey_1");
      assert.strictEqual(idempIdx.unique, true);
      assert.strictEqual(idempIdx.sparse, true);
    });

    // Shared fixture documents in real MongoDB
    const judge = await User.create({
      name: "Phase4 Judge",
      email: `p4_judge_${Date.now()}@example.com`,
      password: "Password123!",
      role: "judge",
    });
    const student = await User.create({
      name: "Phase4 Student",
      email: `p4_student_${Date.now()}@example.com`,
      password: "Password123!",
      role: "student",
    });
    const hackathon = await Hackathon.create({
      title: "Phase 4 Mongo Verification Hack",
      organizer: judge._id,
      minTeamSize: 1,
      maxTeamSize: 4,
      maxRegistrations: 50,
      registrationDeadline: new Date(Date.now() + 86400000),
    });
    const round2 = await ReviewRound.create({
      hackathon: hackathon._id,
      roundNumber: 2,
      reviewOrder: 2,
      title: "Round 2 Project Development",
      roundType: "code",
      submissionType: "github",
      evaluationCriteria: [
        { key: "implementation", name: "Implementation", maxScore: 50 },
      ],
      createdBy: judge._id,
    });
    const team = await Team.create({
      hackathon: hackathon._id,
      teamNumber: 101,
      teamName: "Mongo Verification Team",
      leader: student._id,
      members: [student._id],
    });
    await JudgeAssignment.create({
      hackathon: hackathon._id,
      round: round2._id,
      judge: judge._id,
      team: team._id,
      assignedBy: judge._id,
    });
    const submission = await Submission.create({
      hackathon: hackathon._id,
      team: team._id,
      submittedBy: student._id,
      title: "Real DB App",
      githubLink: "https://github.com/octocat/Spoon-Knife",
      roundSubmissions: [
        {
          roundNumber: 2,
          title: "Real DB App R2",
          githubLink: "https://github.com/octocat/Spoon-Knife",
          status: "submitted",
        },
      ],
    });

    await test("3. ExecutionJob unique constraints & sparse idempotencyKey behave accurately on MongoDB", async () => {
      // Two jobs WITHOUT idempotencyKey must BOTH succeed (default: undefined must not store null)
      const jobA = await ExecutionJob.create({
        jobId: `p4_sparse_a_${Date.now()}`,
        hackathon: hackathon._id,
        round: round2._id,
        roundNumber: 2,
        submission: submission._id,
        team: team._id,
        judge: judge._id,
        status: "COMPLETED",
      });
      const jobB = await ExecutionJob.create({
        jobId: `p4_sparse_b_${Date.now()}`,
        hackathon: hackathon._id,
        round: round2._id,
        roundNumber: 2,
        submission: submission._id,
        team: team._id,
        judge: judge._id,
        status: "COMPLETED",
      });
      assert.ok(jobA._id && jobB._id);

      // Duplicate jobId must reject with E11000
      await assert.rejects(
        () =>
          ExecutionJob.create({
            jobId: jobA.jobId,
            hackathon: hackathon._id,
            round: round2._id,
            roundNumber: 2,
            submission: submission._id,
            team: team._id,
          }),
        (err) => err && (err.code === 11000 || /E11000/i.test(err.message))
      );

      // Duplicate non-empty idempotencyKey must reject with E11000
      const key = `idem_${Date.now()}`;
      await ExecutionJob.create({
        jobId: `p4_idem_1_${Date.now()}`,
        hackathon: hackathon._id,
        round: round2._id,
        submission: submission._id,
        team: team._id,
        idempotencyKey: key,
      });
      await assert.rejects(
        () =>
          ExecutionJob.create({
            jobId: `p4_idem_2_${Date.now()}`,
            hackathon: hackathon._id,
            round: round2._id,
            submission: submission._id,
            team: team._id,
            idempotencyKey: key,
          }),
        (err) => err && (err.code === 11000 || /E11000/i.test(err.message))
      );
    });

    await test("4. ExecutionJob lifecycle stages, preview metadata & query projections persist in MongoDB", async () => {
      const jobId = `p4_live_flow_${Date.now()}`;
      await ExecutionJob.create({
        jobId,
        hackathon: hackathon._id,
        round: round2._id,
        roundNumber: 2,
        submission: submission._id,
        team: team._id,
        judge: judge._id,
        triggerSource: "judge",
        status: "QUEUED",
        progressStage: "QUEUED",
        progressPercent: 0,
        startedAt: new Date(),
      });

      const stages = [
        ["PREPARING", 10],
        ["CLONING_SOURCE", 20],
        ["DETECTING_RUNTIME", 35],
        ["INSTALLING_DEPENDENCIES", 50],
        ["BUILDING", 65],
        ["RUNNING_TESTS", 78],
        ["STARTING_APPLICATION", 88],
        ["CAPTURING_EVIDENCE", 94],
      ];
      for (const [st, pct] of stages) {
        await executionService.handleProgressUpdate(jobId, { type: "stage", stage: st, percent: pct });
        await executionService.handleProgressUpdate(jobId, {
          type: "log",
          log: { timestamp: new Date(), stage: st, level: "info", message: `Stage ${st}` },
        });
      }

      const midDoc = await ExecutionJob.findOne({ jobId }).lean();
      assert.strictEqual(midDoc.status, "CAPTURING_EVIDENCE");
      assert.strictEqual(midDoc.progressPercent, 94);
      assert.strictEqual(midDoc.logs.length, stages.length);
      assert.strictEqual(midDoc.logCount, stages.length);

      const expiresAt = new Date(Date.now() + 180000);
      await executionService.handleJobCompletion(jobId, {
        status: "COMPLETED",
        durationMs: 4210,
        detectedRuntime: { runtimeAdapter: "MultiServiceAdapter", language: "JavaScript", framework: "React + Express" },
        installResult: { status: "passed", packageManager: "npm", detectedManifest: "package-lock.json", cacheHit: true },
        buildResult: { status: "passed", command: "npm run build", exitCode: 0, outputSummary: "Built dist/" },
        testResult: { status: "passed", totalTests: 2, passedTests: 2, failedTests: 0 },
        runtimeResult: {
          status: "healthy",
          port: 4173,
          healthCheckStatus: "passed",
          previewAvailable: true,
          previewExpiresAt: expiresAt,
          previewRouting: {
            primaryPort: 4173,
            backendPort: 5001,
            apiPrefixes: ["/api", "/graphql", "/health", "/trpc", "/__api"],
            websocketSupported: false,
            websocketLimitation: "Stdio HTTP bridge only",
          },
        },
        evidence: { screenshots: [], artifacts: [], limitations: [] },
        logs: [{ timestamp: new Date(), stage: "COMPLETED", level: "info", message: "Booted multi-service preview." }],
      });

      const persisted = await ExecutionJob.findOne({ jobId }).lean();
      assert.strictEqual(persisted.status, "COMPLETED");
      assert.strictEqual(persisted.runtimeResult.previewAvailable, true);
      assert.strictEqual(persisted.runtimeResult.previewRouting.backendPort, 5001);
      assert.strictEqual(persisted.runtimeResult.previewRouting.websocketSupported, false);
      assert.strictEqual(persisted.previewSession.active, true);
      assert.strictEqual(persisted.aiAnalysis.status, "completed");

      const reportRes = await executionService.getExecutionReport(jobId, { _id: student._id, role: "student" });
      assert.strictEqual(reportRes.aiAnalysis, undefined);
      assert.strictEqual(reportRes.runtimeResult.previewRouting.primaryPort, 4173);

      const listRes = await executionService.listSubmissionExecutions(submission._id, { _id: judge._id, role: "judge" });
      const listed = listRes.find((e) => e.jobId === jobId);
      assert.ok(listed);
      assert.strictEqual(listed.runtimeResult.previewRouting.backendPort, 5001);
    });

    await test("5. Phase 2 structured errors, resourcePlan, CANCELLED->JOB_CANCELLED, AuditLog & Notification persist cleanly", async () => {
      const scenarios = [
        {
          status: "UNSUPPORTED",
          errorCode: "UNSUPPORTED_STACK",
          structuredError: { code: "UNSUPPORTED_STACK", likelyCause: "Elixir not supported", recommendedNextAction: "Use supported stack" },
          resourcePlan: { feasible: true, profile: "small_web", errorCode: "" },
          expectedCode: "UNSUPPORTED_STACK",
        },
        {
          status: "UNSUPPORTED",
          errorCode: "RESOURCE_LIMIT_EXCEEDED",
          structuredError: { code: "RESOURCE_LIMIT_EXCEEDED", likelyCause: "PyTorch + TF exceeds disk cap", recommendedNextAction: "Trim heavy deps" },
          resourcePlan: { feasible: false, profile: "ml_heavyweight", errorCode: "RESOURCE_LIMIT_EXCEEDED" },
          expectedCode: "RESOURCE_LIMIT_EXCEEDED",
        },
        {
          status: "FAILED",
          errorCode: "DISK_QUOTA_EXCEEDED",
          structuredError: { code: "DISK_QUOTA_EXCEEDED", likelyCause: "Runtime disk write exceeded quota", recommendedNextAction: "Reduce build artifacts" },
          expectedCode: "DISK_QUOTA_EXCEEDED",
        },
        {
          status: "CANCELLED",
          errorCode: "",
          structuredError: { code: "JOB_CANCELLED", likelyCause: "Cancelled by user", recommendedNextAction: "Retry execution" },
          expectedCode: "JOB_CANCELLED",
        },
      ];

      for (const sc of scenarios) {
        const jId = `p4_err_${sc.expectedCode}_${Date.now()}`;
        await ExecutionJob.create({
          jobId: jId,
          hackathon: hackathon._id,
          round: round2._id,
          roundNumber: 2,
          submission: submission._id,
          team: team._id,
          judge: judge._id,
          status: "VALIDATING_SOURCE",
          progressStage: "VALIDATING_SOURCE",
        });

        await executionService.handleJobCompletion(jId, {
          status: sc.status,
          errorCode: sc.errorCode,
          failureReason: `Reason for ${sc.expectedCode}`,
          structuredError: sc.structuredError,
          ...(sc.resourcePlan ? { resourcePlan: sc.resourcePlan } : {}),
        });

        const doc = await ExecutionJob.findOne({ jobId: jId }).lean();
        assert.strictEqual(doc.status, sc.status);
        assert.strictEqual(doc.errorCode, sc.expectedCode);
        assert.strictEqual(doc.structuredError.code, sc.expectedCode);
        if (sc.resourcePlan) {
          assert.strictEqual(doc.resourcePlan.profile, sc.resourcePlan.profile);
        }
      }

      const logDoc = await AuditLog.create({
        hackathon: hackathon._id,
        round: round2._id,
        actor: judge._id,
        action: "AI_EVALUATION_BATCH_STARTED",
        details: { test: true },
      });
      assert.strictEqual(logDoc.action, "AI_EVALUATION_BATCH_STARTED");

      for (const nType of ["evaluation_completed", "round_unlocked", "schedule_updated"]) {
        const nDoc = await Notification.create({
          recipient: student._id,
          hackathon: hackathon._id,
          type: nType,
          title: `Phase 4 ${nType}`,
        });
        assert.strictEqual(nDoc.type, nType);
      }
    });

    await test("6. Cleanup drops temporary test DB & createGracefulShutdown disconnects cleanly", async () => {
      const verifiedDb = assertSafeNonProdConnection(mongoose.connection, { purpose: "drop_phase4_test_db" });
      assert.strictEqual(verifiedDb, safeCfg.dbName);
      await mongoose.connection.dropDatabase();

      const shutdown = createGracefulShutdown({ server: null });
      const code = await shutdown("SIGTERM");
      assert.strictEqual(code, 0);
      assert.strictEqual(mongoose.connection.readyState, 0);
    });
  } finally {
    pythonAiClient.analyzeCodeExecutionEvidence = origAiAnalyze;
    if (mongoose.connection.readyState === 1) {
      try {
        assertSafeNonProdConnection(mongoose.connection, { purpose: "finally_cleanup_phase4_test_db" });
        await mongoose.connection.dropDatabase();
      } catch (_) {}
    }
    await mongoose.disconnect().catch(() => {});
  }

  console.log(`\nPHASE 4 MONGODB INTEGRATION RESULTS: ${passed} passed, ${failed} failed out of ${passed + failed}`);
  process.exit(failed > 0 ? 1 : 0);
}

main();
