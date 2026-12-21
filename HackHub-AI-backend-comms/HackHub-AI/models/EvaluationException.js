// =============================================
//    HackHub AI — EvaluationException Model
// =============================================
// Routes exceptional Round 1 cases to the Organizer
// Exception Review Queue without blocking normal
// automated evaluations.
// =============================================

const mongoose = require("mongoose");

const evaluationExceptionSchema = new mongoose.Schema(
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
    team: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Team",
      required: true,
      index: true,
    },
    submission: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Submission",
      required: true,
    },
    aiReport: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "AIReport",
      default: null,
    },
    exceptionType: {
      type: String,
      enum: [
        "extraction_failure",
        "extraction_failed",
        "archive_entry_limit_exceeded",
        "archive_decompressed_size_exceeded",
        "archive_entry_size_exceeded",
        "archive_compression_ratio_exceeded",
        "archive_path_traversal",
        "corrupted_archive",
        "encrypted_archive",
        "unsupported_presentation",
        "unsupported_ocr",
        "ocr_disabled",
        "ocr_partial",
        "ocr_failed",
        "ocr_timeout",
        "ocr_rate_limited",
        "storage_error",
        "unsupported_file",
        "missing_information",
        "missing_problem_statement",
        "missing_rubric",
        "agent_disagreement",
        "invalid_output",
        "suspected_duplicate",
        "low_evidence_coverage",
        "low_confidence",
        "ai_service_failure",
        "github_repo_missing",
        "github_repo_unreachable",
        "github_repo_private_unauthorized",
        "github_commit_missing",
        "execution_build_failed",
        "execution_runtime_crashed",
        "execution_timed_out",
        "partial_evaluation_unverified_execution",
      ],
      required: true,
      index: true,
    },
    severity: {
      type: String,
      enum: ["low", "medium", "high", "critical"],
      default: "medium",
    },
    reason: {
      type: String,
      required: true,
    },
    agentOutputsSnapshot: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    processingHistory: [
      {
        event: { type: String, required: true },
        actor: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
        details: { type: String, default: "" },
        timestamp: { type: Date, default: Date.now },
      },
    ],
    status: {
      type: String,
      enum: ["open", "retrying", "resolved", "waived"],
      default: "open",
      index: true,
    },
    resolutionNotes: {
      type: String,
      default: "",
    },
    resolvedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    resolvedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

evaluationExceptionSchema.index({ hackathon: 1, reviewRound: 1, team: 1, exceptionType: 1 });

const EvaluationException = mongoose.model("EvaluationException", evaluationExceptionSchema);

module.exports = EvaluationException;
