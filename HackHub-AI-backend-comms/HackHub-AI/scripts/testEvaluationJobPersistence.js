// =============================================
// HackHub AI — EvaluationJob Persistence & Lifecycle Tests
// =============================================
require("dotenv").config();
const mongoose = require("mongoose");
const { connectSafeTestDB } = require("../utils/testDbGuard");
const EvaluationJob = require("../models/EvaluationJob");

const MONGO_URI = process.env.MONGODB_URI || process.env.MONGO_URI || "mongodb://127.0.0.1:27017/hackhub";

async function run() {
  console.log("\n━━ Testing EvaluationJob Mongoose Model ━━");
  try {
    await connectSafeTestDB(mongoose, { purpose: "scripts/testEvaluationJobPersistence.js" });
    console.log("  ✓ Connected to MongoDB");

    const testJobId = `test-job-${Date.now()}`;
    const dummyHackathonId = new mongoose.Types.ObjectId();
    const dummyRoundId = new mongoose.Types.ObjectId();
    const dummyTeamId = new mongoose.Types.ObjectId();
    const dummySubId = new mongoose.Types.ObjectId();

    // 1. Create a job in queued state
    const job = await EvaluationJob.create({
      jobId: testJobId,
      hackathon: dummyHackathonId,
      reviewRound: dummyRoundId,
      team: dummyTeamId,
      submission: dummySubId,
      status: "queued",
    });
    console.log(`  ✓ Job created with ID: ${job.jobId}, status: ${job.status}`);
    if (job.status !== "queued") throw new Error("Expected status queued");

    // 2. Mark running
    await job.markRunning();
    console.log(`  ✓ Job marked running, startedAt: ${job.startedAt.toISOString()}`);
    if (job.status !== "running") throw new Error("Expected status running");

    // 3. Mark completed with summary and duration
    await job.markCompleted(
      {
        totalScore: 88.5,
        percentage: 88,
        recommendation: "advance",
        overallConfidence: 0.92,
        keyStrengthsCount: 3,
        criticalWeaknessesCount: 0,
      },
      null,
      1250
    );
    console.log(`  ✓ Job marked completed, status: ${job.status}, duration: ${job.durationMs}ms`);
    if (job.status !== "completed") throw new Error("Expected status completed");
    if (job.resultSummary.totalScore !== 88.5) throw new Error("Result summary score mismatch");

    // 4. Test duplicate prevention
    let duplicateBlocked = false;
    try {
      await EvaluationJob.create({
        jobId: testJobId,
        hackathon: dummyHackathonId,
        reviewRound: dummyRoundId,
        team: dummyTeamId,
        submission: dummySubId,
      });
    } catch (dupErr) {
      if (dupErr.code === 11000) {
        duplicateBlocked = true;
        console.log("  ✓ Duplicate jobId blocked by unique index (E11000)");
      }
    }
    if (!duplicateBlocked) throw new Error("Duplicate jobId was not blocked");

    // 5. Test failure transition on separate job
    const failJobId = `test-fail-job-${Date.now()}`;
    const failJob = await EvaluationJob.create({
      jobId: failJobId,
      hackathon: dummyHackathonId,
      reviewRound: dummyRoundId,
      team: dummyTeamId,
      submission: dummySubId,
      status: "running",
      startedAt: new Date(),
    });
    await failJob.markFailed(new Error("Simulated test failure reason"));
    console.log(`  ✓ Failure transition verified, status: ${failJob.status}, retryCount: ${failJob.retryCount}, error: ${failJob.errorDetails.message}`);
    if (failJob.status !== "failed" || failJob.retryCount !== 1) throw new Error("Failure state not recorded properly");

    // Clean up test jobs
    await EvaluationJob.deleteMany({ jobId: { $in: [testJobId, failJobId] } });
    console.log("  ✓ Cleaned up test jobs");

    console.log("\n━━ All EvaluationJob persistence tests passed! ━━\n");
    await mongoose.disconnect();
    process.exit(0);
  } catch (err) {
    console.error("  ✗ EvaluationJob test failed:", err.message);
    if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
    process.exit(1);
  }
}

run();
