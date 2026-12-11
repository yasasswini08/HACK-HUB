// =============================================
//      HackHub AI — BenchmarkSample Model
// =============================================
// Combined dataset samples (expert-reviewed real samples +
// explicitly labelled synthetic edge-case samples).
// Strictly separates train / validation / blind_test splits
// to prevent data leakage during benchmarking.
// Only organizer-approved samples enter the reference benchmark.
// =============================================

const mongoose = require("mongoose");

const referenceCriterionScoreSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, trim: true },
    name: { type: String, required: true, trim: true },
    referenceScore: { type: Number, required: true, min: 0 },
    maxScore: { type: Number, required: true, min: 1 },
    feedback: { type: String, default: "" },
    evidenceRefs: { type: [String], default: [] },
  },
  { _id: false }
);

const benchmarkSampleSchema = new mongoose.Schema(
  {
    hackathon: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Hackathon",
      default: null,
      index: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
    },
    domain: {
      type: String,
      required: true,
      trim: true,
      default: "Full-stack Development",
      index: true,
    },
    sampleSource: {
      type: String,
      enum: ["real_expert_reviewed", "synthetic_edge_case"],
      required: true,
      index: true,
    },
    syntheticScenario: {
      type: String,
      trim: true,
      default: "",
    },
    datasetSplit: {
      type: String,
      enum: ["train", "validation", "blind_test"],
      required: true,
      default: "blind_test",
      index: true,
    },
    datasetVersion: {
      type: String,
      trim: true,
      default: "dataset-v1.0",
    },
    extractedContent: {
      type: String,
      required: true,
    },
    slides: {
      type: [mongoose.Schema.Types.Mixed],
      default: [],
    },
    referenceOverallScore: {
      type: Number,
      required: true,
      min: 0,
      max: 100,
    },
    criterionReferenceScores: {
      type: [referenceCriterionScoreSchema],
      default: [],
    },
    expertFeedback: {
      type: String,
      default: "",
    },
    knownLimitations: {
      type: [String],
      default: [],
    },
    domainExpertRecommendation: {
      recommendedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
      recommendedScore: { type: Number, default: null },
      notes: { type: String, default: "" },
      recommendedAt: { type: Date, default: null },
    },
    approvalStatus: {
      type: String,
      enum: ["pending", "approved", "rejected"],
      default: "pending",
      index: true,
    },
    reviewedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    reviewedAt: {
      type: Date,
      default: null,
    },
    rejectionReason: {
      type: String,
      default: "",
    },
    uploadedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    auditTrail: [
      {
        action: { type: String, required: true },
        actor: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
        timestamp: { type: Date, default: Date.now },
        note: { type: String, default: "" },
      },
    ],
  },
  { timestamps: true }
);

const BenchmarkSample = mongoose.model("BenchmarkSample", benchmarkSampleSchema);

module.exports = BenchmarkSample;
