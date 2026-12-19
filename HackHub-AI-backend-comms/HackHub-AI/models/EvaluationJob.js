// =============================================
//      HackHub AI — EvaluationJob Model
// =============================================
// Tracks asynchronous and synchronous evaluation jobs
// for Multi-Agent and Autonomous AI evaluation.
// Supports:
//   - States: queued, running, completed, failed
//   - Idempotent retries and duplicate job prevention
//   - Full traceability (hackathon, round, team, submission, version)
//   - Execution duration and sanitized error tracking
//   - Safe recovery from interrupted/stale running jobs
// =============================================

const mongoose = require("mongoose");

const evaluationJobSchema = new mongoose.Schema(
  {
    jobId: {
      type: String,
      required: [true, "Job ID is required"],
      unique: true,
      index: true,
      trim: true,
    },
    hackathon: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Hackathon",
      required: [true, "Hackathon reference is required"],
      index: true,
    },
    reviewRound: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ReviewRound",
      required: [true, "Review round reference is required"],
      index: true,
    },
    team: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Team",
      required: [true, "Team reference is required"],
      index: true,
    },
    submission: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Submission",
      required: [true, "Submission reference is required"],
      index: true,
    },
    submissionVersion: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "SubmissionVersion",
      default: null,
    },
    targetCommitSha: {
      type: String,
      default: "",
      trim: true,
    },
    submissionVersionHash: {
      type: String,
      default: "",
      trim: true,
    },
    evaluationPipeline: {
      type: String,
      enum: ["multi_agent", "autonomous_legacy"],
      default: "multi_agent",
    },
    applicableAgents: {
      type: [String],
      default: ["problem_understanding", "model_code", "ui_prototype"],
    },
    status: {
      type: String,
      enum: ["queued", "running", "completed", "partial", "failed"],
      default: "queued",
      index: true,
    },
    retryCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    maxRetries: {
      type: Number,
      default: 3,
    },
    startedAt: {
      type: Date,
      default: null,
    },
    completedAt: {
      type: Date,
      default: null,
    },
    durationMs: {
      type: Number,
      default: 0,
    },
    resultSummary: {
      totalScore: { type: Number, default: null },
      percentage: { type: Number, default: null },
      recommendation: { type: String, default: null },
      overallConfidence: { type: Number, default: null },
      keyStrengthsCount: { type: Number, default: 0 },
      criticalWeaknessesCount: { type: Number, default: 0 },
    },
    errorDetails: {
      message: { type: String, default: null },
      code: { type: String, default: null },
      timestamp: { type: Date, default: null },
    },
    aiReport: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "AIReport",
      default: null,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  { timestamps: true }
);

// Compound index to quickly find jobs for a team in a round
evaluationJobSchema.index({ reviewRound: 1, team: 1, status: 1 });

// Helper to transition state safely
evaluationJobSchema.methods.markRunning = function () {
  this.status = "running";
  this.startedAt = new Date();
  return this.save();
};

evaluationJobSchema.methods.markCompleted = function (summary, aiReportId, durationMs) {
  this.status = "completed";
  this.completedAt = new Date();
  if (durationMs) this.durationMs = durationMs;
  else if (this.startedAt) this.durationMs = Date.now() - this.startedAt.getTime();
  if (summary) this.resultSummary = summary;
  if (aiReportId) this.aiReport = aiReportId;
  return this.save();
};

evaluationJobSchema.methods.markFailed = function (error, durationMs) {
  this.status = "failed";
  this.completedAt = new Date();
  if (durationMs) this.durationMs = durationMs;
  else if (this.startedAt) this.durationMs = Date.now() - this.startedAt.getTime();
  this.retryCount += 1;
  this.errorDetails = {
    message: typeof error === "string" ? error : error?.message || "Unknown evaluation error",
    code: error?.code || "EVAL_ERROR",
    timestamp: new Date(),
  };
  return this.save();
};

const EvaluationJob = mongoose.model("EvaluationJob", evaluationJobSchema);

module.exports = EvaluationJob;
