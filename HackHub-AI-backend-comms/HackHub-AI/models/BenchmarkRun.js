// =============================================
//      HackHub AI — BenchmarkRun Model
// =============================================
// Stores actual blind test evaluation metrics compared
// against organizer-approved reference scores.
// Zero fabricated accuracy values — every metric is computed
// directly from evaluated blind_test samples.
// =============================================

const mongoose = require("mongoose");

const benchmarkRunSchema = new mongoose.Schema(
  {
    hackathon: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Hackathon",
      default: null,
      index: true,
    },
    modelVersionRef: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ModelVersion",
      required: true,
      index: true,
    },
    modelVersionLabel: {
      type: String,
      required: true,
    },
    baselineModelVersionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ModelVersion",
      default: null,
    },
    datasetVersion: {
      type: String,
      default: "dataset-v1.0",
    },
    sampleCount: {
      type: Number,
      default: 0,
    },
    evaluatedSampleIds: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "BenchmarkSample",
      },
    ],
    // Strictly measured metrics (null when insufficient samples)
    metrics: {
      meanAbsoluteError: { type: Number, default: null },
      criterionWiseMAE: { type: mongoose.Schema.Types.Mixed, default: {} },
      agreementWithinToleranceRate: { type: Number, default: null },
      spearmanRankCorrelation: { type: Number, default: null },
      falseQualificationRate: { type: Number, default: null },
      falseRejectionRate: { type: Number, default: null },
      evidenceValidityRate: { type: Number, default: null },
      extractionSuccessRate: { type: Number, default: null },
      confidenceCalibrationError: { type: Number, default: null },
      domainBreakdown: { type: mongoose.Schema.Types.Mixed, default: {} },
    },
    perSampleResults: {
      type: [mongoose.Schema.Types.Mixed],
      default: [],
    },
    baselineComparison: {
      baselineMae: { type: Number, default: null },
      maeDelta: { type: Number, default: null },
      improvedOverBaseline: { type: Boolean, default: null },
    },
    passedThresholds: {
      type: Boolean,
      default: false,
    },
    thresholdFailures: {
      type: [String],
      default: [],
    },
    executedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
  },
  { timestamps: true }
);

const BenchmarkRun = mongoose.model("BenchmarkRun", benchmarkRunSchema);

module.exports = BenchmarkRun;
