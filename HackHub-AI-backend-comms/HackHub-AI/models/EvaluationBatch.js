// =============================================
//      HackHub AI — EvaluationBatch Model
// =============================================
// Persistent batch orchestration record for Organizer-
// initiated Round 1 Multi-Agent AI Evaluation runs.
// Prevents duplicate concurrent runs via idempotency
// and tracks real-time team job counts across retries.
// =============================================

const mongoose = require("mongoose");

const evaluationBatchSchema = new mongoose.Schema(
  {
    hackathon: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Hackathon",
      required: true,
      index: true,
    },
    reviewRound: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ReviewRound",
      required: true,
      index: true,
    },
    roundNumber: {
      type: Number,
      default: 1,
      index: true,
    },
    initiatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    status: {
      type: String,
      enum: ["queued", "running", "completed", "partial_failure", "failed", "cancelled"],
      default: "queued",
      index: true,
    },
    idempotencyKey: {
      type: String,
      trim: true,
      default: undefined,
    },
    rubricVersion: {
      type: String,
      default: "rubric-v1.0",
    },
    rubricSnapshot: {
      type: [mongoose.Schema.Types.Mixed],
      default: [],
    },
    allowEarlyEvaluation: {
      type: Boolean,
      default: false,
    },
    forceRegenerate: {
      type: Boolean,
      default: false,
    },
    completedTeamIds: {
      type: [String],
      default: [],
    },
    failedTeamIds: {
      type: [String],
      default: [],
    },
    eligibleTeamCount: {
      type: Number,
      default: 0,
    },
    queuedCount: {
      type: Number,
      default: 0,
    },
    processingCount: {
      type: Number,
      default: 0,
    },
    completedCount: {
      type: Number,
      default: 0,
    },
    failedCount: {
      type: Number,
      default: 0,
    },
    exceptionCount: {
      type: Number,
      default: 0,
    },
    teamIds: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Team",
      },
    ],
    errorSummary: {
      type: [mongoose.Schema.Types.Mixed],
      default: [],
    },
    startedAt: {
      type: Date,
      default: Date.now,
    },
    completedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

evaluationBatchSchema.index({ hackathon: 1, reviewRound: 1, createdAt: -1 });
evaluationBatchSchema.index({ idempotencyKey: 1 }, { unique: true, sparse: true });

const EvaluationBatch = mongoose.model("EvaluationBatch", evaluationBatchSchema);

module.exports = EvaluationBatch;
