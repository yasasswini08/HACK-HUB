// =============================================
//   HackHub AI — OriginalityPreCheck Model
// =============================================
// Stores advisory pre-check runs executed by students
// BEFORE final submission.
//
// Key principles:
//   - Advisory only: clearly communicates that final
//     screening occurs upon project submission.
//   - Preserves historical pre-checks so students can
//     track improvements after modifying their repo.
//   - Includes concrete evidence, signals, and guidance.
// =============================================

const mongoose = require("mongoose");

const originalityPreCheckSchema = new mongoose.Schema(
  {
    hackathon: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Hackathon",
      required: true,
    },
    student: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    team: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Team",
      default: null,
    },
    githubLink: {
      type: String,
      required: true,
      trim: true,
    },
    analyzedCommit: {
      type: String,
      default: "",
    },
    status: {
      type: String,
      enum: ["queued", "collecting", "analyzing", "completed", "failed", "external_matching_unavailable"],
      default: "completed",
    },
    riskLevel: {
      type: String,
      enum: ["clear", "low", "medium", "high", "manual_review"],
      default: "clear",
    },
    confidence: {
      type: Number,
      default: 85,
      min: 0,
      max: 100,
    },
    originalityScore: {
      type: Number,
      default: 100,
      min: 0,
      max: 100,
    },
    signalBreakdown: {
      codeSimilarity: {
        score: { type: Number, default: 0 },
        confidence: { type: Number, default: 85 },
        description: { type: String, default: "" },
      },
      provenance: {
        score: { type: Number, default: 0 },
        confidence: { type: Number, default: 85 },
        description: { type: String, default: "" },
      },
      commitHistory: {
        score: { type: Number, default: 0 },
        confidence: { type: Number, default: 85 },
        description: { type: String, default: "" },
      },
      documentation: {
        score: { type: Number, default: 0 },
        confidence: { type: Number, default: 85 },
        description: { type: String, default: "" },
      },
      structural: {
        score: { type: Number, default: 0 },
        confidence: { type: Number, default: 85 },
        description: { type: String, default: "" },
      },
    },
    signals: [
      {
        type: { type: String },
        severity: { type: String, enum: ["info", "warning", "critical"] },
        description: { type: String },
      },
    ],
    findings: [
      {
        id: { type: String },
        type: { type: String },
        severity: { type: String, enum: ["info", "warning", "critical"] },
        title: { type: String },
        message: { type: String },
        evidence: {
          submittedFile: { type: String },
          matchedSource: { type: String },
          matchedFile: { type: String },
          similarity: { type: Number },
          matchedElements: [{ type: String }],
          sourceUrl: { type: String },
          commitSha: { type: String },
        },
      },
    ],
    recommendations: [{ type: String }],
    repositoryMetadata: {
      owner: { type: String },
      repo: { type: String },
      defaultBranch: { type: String },
      commitCount: { type: Number },
      contributorCount: { type: Number },
      isFork: { type: Boolean, default: false },
      parentRepo: { type: String, default: null },
      repoAgeDays: { type: Number, default: 0 },
    },
    summary: {
      type: String,
      default: "",
    },
  },
  { timestamps: true }
);

originalityPreCheckSchema.index({ hackathon: 1, student: 1, createdAt: -1 });

const OriginalityPreCheck = mongoose.model("OriginalityPreCheck", originalityPreCheckSchema);

module.exports = OriginalityPreCheck;
