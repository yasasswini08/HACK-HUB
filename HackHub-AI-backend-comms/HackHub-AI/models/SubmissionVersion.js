// =============================================
//      HackHub AI — SubmissionVersion Model
// =============================================
// Tracks historical versions (v1, v2, v3, FINAL) of a
// team's project submission.
//
// Key principles:
//   - Historical submissions are NEVER deleted.
//   - When resubmission occurs, the previous version is archived.
//   - Stores evaluation results and commit metadata per version.
// =============================================

const mongoose = require("mongoose");

const submissionVersionSchema = new mongoose.Schema(
  {
    submission: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Submission",
      required: true,
      index: true,
    },
    hackathon: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Hackathon",
      required: true,
      index: true,
    },
    team: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Team",
      required: true,
      index: true,
    },
    round: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ReviewRound",
      default: null,
    },
    versionNumber: {
      type: Number,
      required: true,
    },
    title: {
      type: String,
      trim: true,
      required: true,
    },
    description: {
      type: String,
      trim: true,
      required: false,
      default: "",
    },
    githubLink: {
      type: String,
      trim: true,
      default: "",
    },
    demoLink: {
      type: String,
      trim: true,
      default: "",
    },
    presentationLink: {
      type: String,
      trim: true,
      default: "",
    },
    videoLink: {
      type: String,
      trim: true,
      default: "",
    },
    attachments: [
      {
        name: { type: String, trim: true },
        url: { type: String, trim: true },
      },
    ],
    problemStatementText: {
      type: String,
      trim: true,
      default: "",
    },
    proposedSolution: {
      type: String,
      trim: true,
      default: "",
    },
    coreInnovation: {
      type: String,
      trim: true,
      default: "",
    },
    expectedImpact: {
      type: String,
      trim: true,
      default: "",
    },
    pitchDeckUrl: {
      type: String,
      trim: true,
      default: "",
    },
    ideaDocumentUrl: {
      type: String,
      trim: true,
      default: "",
    },
    architectureDocumentUrl: {
      type: String,
      trim: true,
      default: "",
    },
    implementationApproach: {
      type: String,
      trim: true,
      default: "",
    },
    techStack: {
      type: [String],
      default: [],
    },
    modelDetails: {
      type: String,
      trim: true,
      default: "",
    },
    presentationFile: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    supportingDocuments: {
      type: [mongoose.Schema.Types.Mixed],
      default: [],
    },
    externalReferences: {
      type: [mongoose.Schema.Types.Mixed],
      default: [],
    },
    referenceId: {
      type: String,
      trim: true,
      default: "",
    },
    contentHash: {
      type: String,
      trim: true,
      default: "",
    },
    approvedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    submissionRole: {
      type: String,
      enum: ["leader", "delegated_member", "member"],
      default: "leader",
    },
    commitSha: {
      type: String,
      trim: true,
      default: "",
    },
    branch: {
      type: String,
      trim: true,
      default: "",
    },
    repoVisibility: {
      type: String,
      trim: true,
      default: "",
    },
    setupInstructions: {
      type: String,
      default: "",
    },
    envDocs: {
      type: String,
      default: "",
    },
    repoOwner: {
      type: String,
      trim: true,
      default: "",
    },
    repoOwnerId: {
      type: String,
      trim: true,
      default: "",
    },
    repoOwnerType: {
      type: String,
      trim: true,
      default: "",
    },
    repoName: {
      type: String,
      trim: true,
      default: "",
    },
    repoVerified: {
      type: Boolean,
      default: false,
    },
    repoAccessMethod: {
      type: String,
      enum: ["public", "oauth", "unverified", ""],
      default: "",
    },
    ownershipVerified: {
      type: Boolean,
      default: false,
    },
    detectedProjectFiles: {
      type: [String],
      default: [],
    },
    repoInspection: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    submittedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    submittedAt: {
      type: Date,
      default: Date.now,
    },
    screeningResult: {
      status: String,
      totalScore: Number,
      percentage: Number,
      recommendation: String,
      failedCriterion: String,
      failureReason: String,
      howToFix: String,
    },
    originalityResult: {
      riskLevel: String,
      maxSimilarityPercentage: Number,
    },
  },
  { timestamps: true }
);

submissionVersionSchema.index({ submission: 1, versionNumber: 1 }, { unique: true });

const SubmissionVersion = mongoose.model("SubmissionVersion", submissionVersionSchema);

module.exports = SubmissionVersion;
