// =============================================
//      HackHub AI — GitHub Change Request Model
// =============================================
// Tracks student-initiated requests to change their
// verified GitHub account identity, including the
// OAuth-verified proposed account, student reason,
// advisory duplicate/conflict signals, and organizer
// review decisions.
// =============================================

const mongoose = require("mongoose");

const githubChangeRequestSchema = new mongoose.Schema(
  {
    // The student requesting the identity change
    student: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },

    // Snapshot of existing verified GitHub identity
    currentGithub: {
      id: { type: String, trim: true, default: "" },
      username: { type: String, trim: true, default: "" },
      profileUrl: { type: String, trim: true, default: "" },
      avatarUrl: { type: String, trim: true, default: "" },
    },

    // Proposed new GitHub identity (MUST be verified via OAuth before submission)
    proposedGithub: {
      id: { type: String, required: true, trim: true },
      username: { type: String, required: true, trim: true },
      profileUrl: { type: String, trim: true, default: "" },
      avatarUrl: { type: String, trim: true, default: "" },
      verifiedAt: { type: Date, default: Date.now },
    },

    // Mandatory student justification for identity replacement
    reason: {
      type: String,
      required: [true, "Reason for GitHub account change is required"],
      trim: true,
      minlength: [5, "Reason must be at least 5 characters long"],
    },

    // Request lifecycle status
    status: {
      type: String,
      enum: ["pending", "approved", "rejected", "cancelled"],
      default: "pending",
      index: true,
    },

    // Reviewer audit trail
    reviewedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    reviewedAt: {
      type: Date,
      default: null,
    },

    // Organizer decision rationale
    decisionReason: {
      type: String,
      trim: true,
      default: "",
    },

    // Advisory duplicate account detection signals
    duplicateWarnings: {
      type: [String],
      default: [],
    },

    // Audit metadata
    metadata: {
      ip: { type: String, default: "" },
      userAgent: { type: String, default: "" },
    },
  },
  { timestamps: true }
);

// Compound index for querying pending requests quickly
githubChangeRequestSchema.index({ status: 1, createdAt: -1 });
githubChangeRequestSchema.index({ "proposedGithub.id": 1 });

const GithubChangeRequest = mongoose.model(
  "GithubChangeRequest",
  githubChangeRequestSchema
);

module.exports = GithubChangeRequest;
