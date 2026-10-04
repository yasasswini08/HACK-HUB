// =============================================
//      HackHub AI — OriginalityReport Model
// =============================================
// Stores the result of an originality / plagiarism
// screening for ONE team's submission.
//
// Key design decisions:
//   - One report per (hackathon, team) pair
//   - Stores provenance, similarity, and evidence
//   - Risk level is system-generated but organizer
//     makes the final decision
//   - Does NOT automatically accuse plagiarism
//
// Risk levels:
//   "clear"       → No suspicious signals
//   "low"         → Minor similarities, likely benign
//   "medium"      → Notable similarities, worth reviewing
//   "high"        → Strong signals, requires investigation
//   "under_review"→ Organizer is actively investigating
//
// IMPORTANT: Similarity does NOT equal plagiarism.
// Common frameworks, templates, and open-source
// libraries naturally produce high similarity scores.
// The organizer retains final authority.
// =============================================

const mongoose = require("mongoose");

// Sub-schema: Similarity match evidence
const similarityMatchSchema = new mongoose.Schema(
  {
    // What was matched against
    matchType: {
      type: String,
      enum: [
        "cross_team",          // Another team in same hackathon
        "previous_submission", // Prior hackathon submission
        "external_source",     // Known external source
      ],
      required: true,
    },

    // Identification of the match source
    matchedTeamId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Team",
      default: null,
    },
    matchedTeamName: { type: String, default: "" },
    matchedSubmissionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Submission",
      default: null,
    },
    matchedHackathonId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Hackathon",
      default: null,
    },
    matchedHackathonTitle: { type: String, default: "" },
    externalSourceUrl: { type: String, default: "" },

    // Similarity metrics
    overallSimilarity: {
      type: Number, // 0.0 to 1.0
      required: true,
    },

    // File-level evidence
    matchedFiles: [
      {
        currentFile: { type: String },   // e.g. "src/components/Dashboard.jsx"
        matchedFile: { type: String },   // e.g. "src/views/Dashboard.jsx"
        similarity: { type: Number },     // 0.0 to 1.0
      },
    ],

    // Summary explanation
    explanation: { type: String, default: "" },
  },
  { _id: true }
);

// Sub-schema: Repository provenance analysis
const provenanceSchema = new mongoose.Schema(
  {
    repoAgeDays: { type: Number, default: 0 },
    commitCount: { type: Number, default: 0 },
    contributorCount: { type: Number, default: 0 },
    commitSpanDays: { type: Number, default: 0 },
    isFork: { type: Boolean, default: false },
    parentRepo: { type: String, default: null },
    hasPreHackathonActivity: { type: Boolean, default: false },
    preHackathonCommits: { type: Number, default: 0 },
    developmentTimeline: { type: String, default: "" }, // "concentrated" | "distributed" | "minimal"
    provenanceConfidence: {
      type: String,
      enum: ["high", "medium", "low"],
      default: "medium",
    },
  },
  { _id: false }
);

// Main schema
const originalityReportSchema = new mongoose.Schema(
  {
    hackathon: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Hackathon",
      required: true,
    },
    team: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Team",
      required: true,
    },
    submission: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Submission",
      required: true,
    },

    analyzedCommit: {
      type: String,
      default: "",
    },

    // Screening status
    status: {
      type: String,
      enum: ["queued", "collecting", "analyzing", "completed", "failed", "external_matching_unavailable", "pending"],
      default: "queued",
    },

    // Risk classification (system-generated)
    riskLevel: {
      type: String,
      enum: ["clear", "low", "medium", "high", "manual_review", "under_review"],
      default: "clear",
    },

    // Confidence metric (0-100)
    confidence: {
      type: Number,
      default: 85,
      min: 0,
      max: 100,
    },

    // Overall originality score (0-100, higher = more original)
    originalityScore: {
      type: Number,
      default: 100,
      min: 0,
      max: 100,
    },

    // Signal Breakdown across 5 core dimensions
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

    // Repository provenance analysis
    provenance: {
      type: provenanceSchema,
      default: () => ({}),
    },

    // Detailed structured findings with reproducible evidence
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

    // Similarity matches found
    similarityMatches: [similarityMatchSchema],

    // Highest similarity found across all matches
    maxSimilarity: {
      type: Number,
      default: 0,
      min: 0,
      max: 1,
    },

    // Overall screening summary
    summary: {
      type: String,
      default: "",
    },

    // Signals found
    signals: [
      {
        type: { type: String },   // e.g. "fork_detected", "high_similarity", "pre_existing_repo"
        severity: { type: String, enum: ["info", "warning", "critical"] },
        description: { type: String },
      },
    ],

    // Organizer decision (separate from risk classification)
    organizerDecision: {
      type: String,
      enum: ["pending", "cleared", "flagged", "under_investigation", "advance", "manual_review", "eliminate"],
      default: "pending",
    },
    organizerNotes: { type: String, default: "" },
    decidedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    decidedAt: { type: Date, default: null },

    decisionHistory: [
      {
        decision: { type: String },
        decidedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
        decidedAt: { type: Date, default: Date.now },
        notes: { type: String, default: "" },
      },
    ],

    // Screening metadata
    screenedAt: { type: Date, default: null },
    screeningTimeMs: { type: Number, default: 0 },
  },
  { timestamps: true }
);

// One report per team per hackathon
originalityReportSchema.index({ hackathon: 1, team: 1 }, { unique: true });

const OriginalityReport = mongoose.model("OriginalityReport", originalityReportSchema);
module.exports = OriginalityReport;
