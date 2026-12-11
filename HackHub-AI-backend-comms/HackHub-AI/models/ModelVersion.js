// =============================================
//      HackHub AI — ModelVersion Registry
// =============================================
// Tracks model versions, prompt versions, rubric
// versions, dataset versions, release acceptance
// thresholds, deployment status, and rollback history.
// Never fabricates accuracy or metrics.
// =============================================

const mongoose = require("mongoose");

const modelVersionSchema = new mongoose.Schema(
  {
    hackathon: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Hackathon",
      default: null,
      index: true,
    },
    modelVersion: {
      type: String,
      required: true,
      trim: true,
    },
    providerModel: {
      type: String,
      trim: true,
      default: "deterministic-heuristic-plus-llm",
    },
    promptVersion: {
      type: String,
      required: true,
      trim: true,
      default: "idea-eval-v2.0",
    },
    rubricVersion: {
      type: String,
      required: true,
      trim: true,
      default: "rubric-v1.0",
    },
    datasetVersion: {
      type: String,
      trim: true,
      default: "dataset-v1.0",
    },
    notes: {
      type: String,
      default: "",
    },
    acceptanceThresholds: {
      maxMeanAbsoluteError: { type: Number, default: 15.0 },
      minRankCorrelation: { type: Number, default: 0.6 },
      maxFalseQualificationRate: { type: Number, default: 0.2 },
      maxFalseRejectionRate: { type: Number, default: 0.2 },
      minEvidenceValidityRate: { type: Number, default: 0.7 },
    },
    latestBenchmarkRun: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "BenchmarkRun",
      default: null,
    },
    deploymentStatus: {
      type: String,
      enum: ["draft", "validated", "deployed", "rolled_back", "archived"],
      default: "draft",
      index: true,
    },
    deployedAt: {
      type: Date,
      default: null,
    },
    deployedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    previousDeployedVersionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ModelVersion",
      default: null,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
  },
  { timestamps: true }
);

const ModelVersion = mongoose.model("ModelVersion", modelVersionSchema);

module.exports = ModelVersion;
