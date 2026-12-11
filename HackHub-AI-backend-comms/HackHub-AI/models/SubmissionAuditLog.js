// =============================================
//      HackHub AI — SubmissionAuditLog Model
// =============================================
// Records every submission, file, delegation,
// approval, and revocation event for accountability.
// =============================================

const mongoose = require("mongoose");

const submissionAuditLogSchema = new mongoose.Schema(
  {
    hackathonId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Hackathon",
      required: true,
      index: true,
    },
    teamId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Team",
      required: true,
      index: true,
    },
    roundId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ReviewRound",
      default: null,
    },
    roundNumber: {
      type: Number,
      default: 1,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    userRoleAtTime: {
      type: String,
      enum: ["team_leader", "delegated_member", "team_member", "organizer", "admin", "system"],
      required: true,
    },
    action: {
      type: String,
      required: true,
      enum: [
        "DRAFT_CREATED",
        "PROJECT_DETAILS_UPDATED",
        "PRESENTATION_UPLOADED",
        "PRESENTATION_REPLACED",
        "PRESENTATION_REMOVED",
        "SUPPORTING_DOCUMENT_ADDED",
        "SUPPORTING_DOCUMENT_REMOVED",
        "SUBMISSION_ACCESS_GRANTED",
        "SUBMISSION_ACCESS_REVOKED",
        "APPROVAL_REQUESTED",
        "APPROVAL_GRANTED",
        "APPROVAL_REJECTED",
        "APPROVAL_INVALIDATED",
        "FINAL_SUBMISSION",
        "RESUBMISSION",
      ],
    },
    submissionVersion: {
      type: Number,
      default: 1,
    },
    metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    timestamp: {
      type: Date,
      default: Date.now,
      index: true,
    },
  },
  { timestamps: true }
);

submissionAuditLogSchema.index({ hackathonId: 1, teamId: 1, timestamp: -1 });

const SubmissionAuditLog = mongoose.model(
  "SubmissionAuditLog",
  submissionAuditLogSchema
);

module.exports = SubmissionAuditLog;
