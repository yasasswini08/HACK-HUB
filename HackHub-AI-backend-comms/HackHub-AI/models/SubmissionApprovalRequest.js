// =============================================
//    HackHub AI — SubmissionApprovalRequest Model
// =============================================
// Tracks delegated member requests for Team Leader
// approval of an exact submission version + contentHash.
// Any content edit invalidates prior approval.
// =============================================

const mongoose = require("mongoose");

const submissionApprovalRequestSchema = new mongoose.Schema(
  {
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
    submission: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Submission",
      required: true,
      index: true,
    },
    round: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ReviewRound",
      default: null,
    },
    roundNumber: {
      type: Number,
      required: true,
      default: 1,
    },
    requestedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    requestedByRole: {
      type: String,
      default: "delegated_member",
    },
    submissionVersion: {
      type: Number,
      required: true,
    },
    contentHash: {
      type: String,
      required: true,
      trim: true,
    },
    snapshot: {
      title: { type: String, default: "" },
      description: { type: String, default: "" },
      presentationFile: { type: mongoose.Schema.Types.Mixed, default: null },
      supportingDocuments: { type: [mongoose.Schema.Types.Mixed], default: [] },
      externalReferences: { type: [mongoose.Schema.Types.Mixed], default: [] },
      githubLink: { type: String, default: "" },
      branch: { type: String, default: "" },
      commitSha: { type: String, default: "" },
      demoLink: { type: String, default: "" },
      presentationLink: { type: String, default: "" },
      videoLink: { type: String, default: "" },
      setupInstructions: { type: String, default: "" },
      envDocs: { type: String, default: "" },
      techStack: { type: [String], default: [] },
    },
    status: {
      type: String,
      enum: [
        "awaiting_approval",
        "approved",
        "rejected",
        "invalidated",
        "revoked",
        "submitted",
      ],
      default: "awaiting_approval",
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
      trim: true,
      default: "",
    },
    invalidationReason: {
      type: String,
      trim: true,
      default: "",
    },
    submittedAt: {
      type: Date,
      default: null,
    },
    submittedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    referenceId: {
      type: String,
      trim: true,
      default: "",
    },
  },
  { timestamps: true }
);

submissionApprovalRequestSchema.index({
  hackathon: 1,
  team: 1,
  roundNumber: 1,
  status: 1,
});

const SubmissionApprovalRequest = mongoose.model(
  "SubmissionApprovalRequest",
  submissionApprovalRequestSchema
);

module.exports = SubmissionApprovalRequest;
