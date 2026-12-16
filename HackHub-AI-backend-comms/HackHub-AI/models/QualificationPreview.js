// =============================================
//    HackHub AI — QualificationPreview Model
// =============================================
// Mandatory Organizer review snapshot generated before
// results publication. Tracks all 6 required metrics,
// tie groups, wildcards, evidence-based reasons, and
// automatic staleness invalidation when scores or policy
// change after preview creation.
// =============================================

const mongoose = require("mongoose");

const previewEntrySchema = new mongoose.Schema(
  {
    rank: { type: Number, default: null },
    team: { type: mongoose.Schema.Types.ObjectId, ref: "Team", required: true },
    teamName: { type: String, default: "" },
    teamNumber: { type: Number, default: 0 },
    projectTitle: { type: String, default: "" },
    submissionId: { type: mongoose.Schema.Types.ObjectId, ref: "Submission", default: null },
    aiReportId: { type: mongoose.Schema.Types.ObjectId, ref: "AIReport", default: null },
    overallScore: { type: Number, default: null },
    confidence: { type: Number, default: null },
    criterionScores: { type: [mongoose.Schema.Types.Mixed], default: [] },
    evaluationStatus: {
      type: String,
      enum: ["completed", "pending", "failed"],
      default: "pending",
    },
    qualificationStatus: {
      type: String,
      enum: ["qualified", "not_qualified", "pending_evaluation", "failed_evaluation", "disqualified"],
      default: "pending_evaluation",
    },
    isWildcard: { type: Boolean, default: false },
    isTied: { type: Boolean, default: false },
    tieGroupScore: { type: Number, default: null },
    exceptionStatus: { type: String, default: "none" },
    reasonCategory: {
      type: String,
      enum: [
        "qualified",
        "wildcard_qualified",
        "evaluation_weakness",
        "qualification_cutoff",
        "eligibility_failure",
        "pending_evaluation",
        "technical_processing_failure",
        "disqualified",
      ],
      default: "pending_evaluation",
    },
    selectionReason: { type: String, default: "" },
    nonSelectionReason: { type: String, default: "" },
    evidenceCitations: { type: [mongoose.Schema.Types.Mixed], default: [] },
    strengths: { type: [String], default: [] },
    weaknesses: { type: [String], default: [] },
    improvementSuggestions: { type: [String], default: [] },
  },
  { _id: false }
);

const qualificationPreviewSchema = new mongoose.Schema(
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
    policyVersion: {
      type: Number,
      required: true,
    },
    ruleSnapshot: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    dataHash: {
      type: String,
      required: true,
    },
    // Six mandatory preview statistics + failed evaluations distinct from pending
    statistics: {
      totalEvaluatedTeams: { type: Number, default: 0 },
      qualifiedTeams: { type: Number, default: 0 },
      notQualifiedTeams: { type: Number, default: 0 },
      tieCases: { type: Number, default: 0 },
      pendingEvaluations: { type: Number, default: 0 },
      wildcardSelections: { type: Number, default: 0 },
      failedEvaluations: { type: Number, default: 0 },
      totalTeamsInRound: { type: Number, default: 0 },
    },
    wildcardTeamIds: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Team",
      },
    ],
    manualTieBreakOrder: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Team",
      },
    ],
    tieGroups: {
      type: [mongoose.Schema.Types.Mixed],
      default: [],
    },
    entries: {
      type: [previewEntrySchema],
      default: [],
    },
    isStale: {
      type: Boolean,
      default: false,
    },
    staleReason: {
      type: String,
      default: "",
    },
    reviewStatus: {
      type: String,
      enum: ["pending_review", "finalized"],
      default: "pending_review",
    },
    generatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    generatedAt: {
      type: Date,
      default: Date.now,
    },
    confirmedPublishedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

qualificationPreviewSchema.index({ hackathon: 1, reviewRound: 1, createdAt: -1 });

const QualificationPreview = mongoose.model("QualificationPreview", qualificationPreviewSchema);

module.exports = QualificationPreview;
