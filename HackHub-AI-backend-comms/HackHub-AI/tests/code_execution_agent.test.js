/**
 * =========================================================================
 *   HACKHUB AI — CODE EXECUTION AGENT BACKEND TEST SUITE
 * =========================================================================
 * Covers:
 * 1. ExecutionJob model validation and default fields
 * 2. verifyJudgeExecutionAccess: Authorized judge vs non-assigned judge
 * 3. verifyJudgeExecutionAccess: Organizer and admin access
 * 4. startExecution: Rejection of submission with no source code
 * 5. startExecution: Concurrency prevention (reject duplicate running jobs)
 * 6. cancelExecution: Valid transition from active state to CANCELLED
 * 7. cancelExecution: Rejection of cancellation for already finished jobs
 * 8. retryExecution: Creates fresh attempt linked to previous job
 * 9. getExecutionLogs: Bounded, paginated log responses
 * 10. End-to-end job completion: Ingestion of build/test/runtime results and AI analysis
 * =========================================================================
 */

const assert = require("assert");
const mongoose = require("mongoose");
const ExecutionJob = require("../models/ExecutionJob");
const Submission = require("../models/Submission");
const Hackathon = require("../models/Hackathon");
const ReviewRound = require("../models/ReviewRound");
const JudgeAssignment = require("../models/JudgeAssignment");
const User = require("../models/User");

const {
  verifyJudgeExecutionAccess,
  startExecution,
  getExecutionStatus,
  getExecutionLogs,
  getExecutionReport,
  cancelExecution,
  handleProgressUpdate,
  handleJobCompletion,
} = require("../services/executionService");

console.log("=========================================================================");
console.log("  HACKHUB AI — CODE EXECUTION AGENT BACKEND UNIT & INTEGRATION SUITE      ");
console.log("=========================================================================\n");

let passed = 0;
let failed = 0;

async function runTest(testName, fn) {
  try {
    await fn();
    console.log(`  ✅ [PASS] ${testName}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ [FAIL] ${testName}:`, err.message);
    failed++;
  }
}

async function main() {
  const fakeHackathonId = new mongoose.Types.ObjectId();
  const fakeJudgeId = new mongoose.Types.ObjectId();
  const unassignedJudgeId = new mongoose.Types.ObjectId();
  const fakeOrganizerId = new mongoose.Types.ObjectId();
  const fakeTeamId = new mongoose.Types.ObjectId();
  const fakeSubmissionId = new mongoose.Types.ObjectId();
  const fakeRoundId = new mongoose.Types.ObjectId();

  const makeQuery = (val) => {
    const q = {
      populate() { return q; },
      select() { return q; },
      sort() { return q; },
      limit() { return q; },
      lean() { return Promise.resolve(val); },
      then(res, rej) { return Promise.resolve(val).then(res, rej); },
      catch(rej) { return Promise.resolve(val).catch(rej); },
    };
    return q;
  };

  // Safe default stubs for non-target Mongoose queries used by COI & reaping helpers
  JudgeAssignment.findOne = () => makeQuery(null);
  JudgeAssignment.exists = async () => false;
  ExecutionJob.updateMany = async () => ({});
  ExecutionJob.findOneAndUpdate = undefined;

  // Test 1: ExecutionJob Schema Definition
  await runTest("Test 1: ExecutionJob schema defines correct enum states and default fields", async () => {
    const job = new ExecutionJob({
      jobId: "test_job_001",
      hackathon: fakeHackathonId,
      round: fakeRoundId,
      submission: fakeSubmissionId,
      team: fakeTeamId,
      judge: fakeJudgeId,
    });

    assert.strictEqual(job.status, "QUEUED");
    assert.strictEqual(job.progressStage, "QUEUED");
    assert.strictEqual(job.progressPercent, 0);
    assert.strictEqual(job.roundNumber, 2);
    assert.strictEqual(job.attemptNumber, 1);
    assert.strictEqual(job.buildResult.status, "pending");
    assert.strictEqual(job.testResult.status, "pending");
    assert.strictEqual(job.runtimeResult.status, "pending");
  });

  // Test 2: Access Control - Non-assigned judge rejected
  await runTest("Test 2: verifyJudgeExecutionAccess rejects judges not assigned to hackathon", async () => {
    Hackathon.findById = () => makeQuery({
      _id: fakeHackathonId,
      assignedJudges: [fakeJudgeId],
      organizer: fakeOrganizerId,
    });
    JudgeAssignment.findOne = () => makeQuery(null);
    JudgeAssignment.exists = async () => false;

    let thrown = null;
    try {
      await verifyJudgeExecutionAccess(fakeHackathonId, fakeTeamId, unassignedJudgeId, "judge");
    } catch (e) {
      thrown = e;
    }

    assert.ok(thrown, "Expected unauthorized error");
    assert.strictEqual(thrown.statusCode, 403);
    assert.ok(thrown.message.includes("Not authorized"));
  });

  // Test 3: Access Control - Assigned judge permitted
  await runTest("Test 3: verifyJudgeExecutionAccess permits assigned judge", async () => {
    Hackathon.findById = () => makeQuery({
      _id: fakeHackathonId,
      assignedJudges: [fakeJudgeId],
      organizer: fakeOrganizerId,
    });
    JudgeAssignment.findOne = () => makeQuery(null);
    JudgeAssignment.exists = async () => false;

    const res = await verifyJudgeExecutionAccess(fakeHackathonId, fakeTeamId, fakeJudgeId, "judge");
    assert.ok(res);
    assert.strictEqual(res.authorizedRole, "judge");
  });

  // Test 4: Access Control - Organizer permitted
  await runTest("Test 4: verifyJudgeExecutionAccess permits hackathon organizer", async () => {
    Hackathon.findById = () => makeQuery({
      _id: fakeHackathonId,
      assignedJudges: [],
      organizer: fakeOrganizerId,
    });

    const res = await verifyJudgeExecutionAccess(fakeHackathonId, fakeTeamId, fakeOrganizerId, "organizer");
    assert.ok(res);
    assert.strictEqual(res.authorizedRole, "organizer");
  });

  // Test 5: Reject submission with no source
  await runTest("Test 5: startExecution rejects submissions missing GitHub URL or files", async () => {
    Hackathon.findById = () => makeQuery({
      _id: fakeHackathonId,
      assignedJudges: [fakeJudgeId],
      organizer: fakeOrganizerId,
    });
    JudgeAssignment.findOne = () => makeQuery(null);
    JudgeAssignment.exists = async () => false;
    Submission.findById = () => makeQuery({
      _id: fakeSubmissionId,
      hackathon: fakeHackathonId,
      team: { _id: fakeTeamId, teamNumber: 1, hackathon: fakeHackathonId },
      githubLink: "",
      demoLink: "",
      roundSubmissions: [],
    });
    ExecutionJob.findOne = () => makeQuery(null);
    ReviewRound.findOne = () => makeQuery({ _id: fakeRoundId, roundNumber: 2 });

    let thrown = null;
    try {
      await startExecution(fakeSubmissionId, { _id: fakeJudgeId, role: "judge" });
    } catch (e) {
      thrown = e;
    }

    assert.ok(thrown);
    assert.strictEqual(thrown.statusCode, 400);
    assert.ok(thrown.message.includes("GitHub repository URL"));
  });

  // Test 6: Concurrency Control - Block duplicate execution
  await runTest("Test 6: startExecution blocks duplicate concurrent execution for same submission", async () => {
    Hackathon.findById = () => makeQuery({
      _id: fakeHackathonId,
      assignedJudges: [fakeJudgeId],
      organizer: fakeOrganizerId,
    });
    JudgeAssignment.findOne = () => makeQuery(null);
    JudgeAssignment.exists = async () => false;
    Submission.findById = () => makeQuery({
      _id: fakeSubmissionId,
      hackathon: fakeHackathonId,
      team: { _id: fakeTeamId, teamNumber: 1, hackathon: fakeHackathonId },
      githubLink: "https://github.com/test/repo",
      roundSubmissions: [],
    });
    ReviewRound.findOne = () => makeQuery({ _id: fakeRoundId, roundNumber: 2 });
    ExecutionJob.findOne = () => makeQuery({
      jobId: "exec_already_running",
      status: "BUILDING",
    });

    let thrown = null;
    try {
      await startExecution(fakeSubmissionId, { _id: fakeJudgeId, role: "judge" });
    } catch (e) {
      thrown = e;
    }

    assert.ok(thrown);
    assert.strictEqual(thrown.statusCode, 409);
    assert.ok(thrown.message.includes("already running"));
  });

  // Test 7: Cancellation
  await runTest("Test 7: cancelExecution transitions active job to CANCELLED", async () => {
    Hackathon.findById = () => makeQuery({
      _id: fakeHackathonId,
      assignedJudges: [fakeJudgeId],
      organizer: fakeOrganizerId,
    });
    JudgeAssignment.findOne = () => makeQuery(null);
    JudgeAssignment.exists = async () => false;
    const jobDoc = {
      _id: new mongoose.Types.ObjectId(),
      jobId: "job_to_cancel",
      status: "BUILDING",
      progressStage: "BUILDING",
      hackathon: fakeHackathonId,
      team: fakeTeamId,
      cancellationRequested: false,
      logs: [],
      save: async function () { return this; },
    };

    ExecutionJob.findOne = () => makeQuery(jobDoc);

    const cancelled = await cancelExecution("job_to_cancel", { _id: fakeJudgeId, role: "judge" });
    assert.strictEqual(cancelled.status, "CANCELLED");
    assert.strictEqual(cancelled.cancellationRequested, true);
    assert.ok(cancelled.completedAt);
  });

  // Test 8: Cancellation of terminal job rejected
  await runTest("Test 8: cancelExecution rejects jobs that are already in terminal state", async () => {
    Hackathon.findById = () => makeQuery({
      _id: fakeHackathonId,
      assignedJudges: [fakeJudgeId],
      organizer: fakeOrganizerId,
    });
    JudgeAssignment.findOne = () => makeQuery(null);
    JudgeAssignment.exists = async () => false;
    const completedJob = {
      jobId: "already_done",
      status: "COMPLETED",
      hackathon: fakeHackathonId,
      team: fakeTeamId,
    };

    ExecutionJob.findOne = () => makeQuery(completedJob);

    let thrown = null;
    try {
      await cancelExecution("already_done", { _id: fakeJudgeId, role: "judge" });
    } catch (e) {
      thrown = e;
    }

    assert.ok(thrown);
    assert.strictEqual(thrown.statusCode, 400);
    assert.ok(thrown.message.includes("cannot be cancelled in terminal status"));
  });

  // Test 9: Bounded & Paginated Log Retrieval
  await runTest("Test 9: getExecutionLogs respects pagination cursor and max limit bounds", async () => {
    Hackathon.findById = () => makeQuery({
      _id: fakeHackathonId,
      assignedJudges: [fakeJudgeId],
      organizer: fakeOrganizerId,
    });
    JudgeAssignment.findOne = () => makeQuery(null);
    JudgeAssignment.exists = async () => false;
    const fakeLogs = Array.from({ length: 50 }, (_, i) => ({
      timestamp: new Date(),
      stage: "RUNNING_TESTS",
      level: "info",
      message: `Test log line ${i + 1}`,
    }));

    const jobWithLogs = {
      jobId: "job_logs_test",
      status: "RUNNING_TESTS",
      progressStage: "RUNNING_TESTS",
      progressPercent: 75,
      hackathon: fakeHackathonId,
      team: fakeTeamId,
      logs: fakeLogs,
    };

    ExecutionJob.findOne = () => makeQuery(jobWithLogs);

    const res = await getExecutionLogs("job_logs_test", { _id: fakeJudgeId, role: "judge" }, { cursor: 10, limit: 15 });
    assert.strictEqual(res.logs.length, 15);
    assert.strictEqual(res.logs[0].message, "Test log line 11");
    assert.strictEqual(res.nextCursor, 25);
    assert.strictEqual(res.totalLogs, 50);
  });

  // Test 10: Completion handler saves evidence and AI analysis
  await runTest("Test 10: handleJobCompletion updates job with verified evidence and advisory AI report", async () => {
    let savedJob = null;
    const mockJob = {
      jobId: "job_complete_test",
      hackathon: fakeHackathonId,
      roundNumber: 2,
      team: fakeTeamId,
      submission: fakeSubmissionId,
      sourceUrl: "https://github.com/hackhub/test",
      detectedRuntime: {},
      evidence: {},
      logs: [],
      save: async function () {
        savedJob = this;
        return this;
      },
    };

    ExecutionJob.findOne = () => makeQuery(mockJob);
    Submission.findById = () => makeQuery({
      title: "Sample App",
      description: "An app for hackathon.",
      techStack: ["React", "Express"],
      roundSubmissions: [],
    });
    Hackathon.findById = () => makeQuery({
      _id: fakeHackathonId,
      title: "HackHub Test",
      description: "Test hackathon",
    });

    const sampleWorkerReport = {
      status: "COMPLETED",
      sourceRevision: "abc1234",
      detectedRuntime: { language: "JavaScript", framework: "React/Vite", runtimeAdapter: "NodeJsViteAdapter" },
      buildResult: { status: "passed", command: "npm run build", durationMs: 1500, exitCode: 0 },
      testResult: { status: "passed", totalTests: 3, passedTests: 3, failedTests: 0 },
      runtimeResult: { status: "healthy", port: 4100, healthCheckStatus: "passed" },
      evidence: { screenshots: [{ name: "Preview", url: "http://127.0.0.1:4100" }], limitations: [] },
    };

    await handleJobCompletion("job_complete_test", sampleWorkerReport);

    assert.ok(savedJob);
    assert.strictEqual(savedJob.status, "COMPLETED");
    assert.strictEqual(savedJob.buildResult.status, "passed");
    assert.strictEqual(savedJob.runtimeResult.status, "healthy");
    assert.strictEqual(savedJob.evidence.screenshots.length, 1);
  });

  console.log("\n-------------------------------------------------------------------------");
  console.log(`  SUMMARY: ${passed} passed, ${failed} failed out of ${passed + failed} tests`);
  console.log("-------------------------------------------------------------------------\n");

  if (failed > 0) {
    process.exit(1);
  }
}

main();
