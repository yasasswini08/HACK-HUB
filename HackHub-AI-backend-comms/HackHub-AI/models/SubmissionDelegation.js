// =============================================
//      HackHub AI — SubmissionDelegation Model
// =============================================
// Scopes delegated submission access per:
//   (hackathon, team, roundNumber, member)
// Only the authoritative Team Leader may grant or revoke.
// =============================================

const mongoose = require("mongoose");

const delegationEventSchema = new mongoose.Schema(
  {
    action: {
      type: String,
      enum: ["granted", "revoked", "scope_updated"],
      required: true,
    },
    permissionScope: {
      type: String,
      enum: ["DRAFT_AND_UPLOAD", "SUBMIT_ROUND"],
      default: "SUBMIT_ROUND",
    },
    actor: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    timestamp: {
      type: Date,
      default: Date.now,
    },
    reason: {
      type: String,
      trim: true,
      default: "",
    },
  },
  { _id: false }
);

const submissionDelegationSchema = new mongoose.Schema(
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
    member: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    status: {
      type: String,
      enum: ["no_access", "granted", "revoked"],
      default: "no_access",
    },
    permissionScope: {
      type: String,
      enum: ["DRAFT_AND_UPLOAD", "SUBMIT_ROUND"],
      default: "SUBMIT_ROUND",
    },
    grantedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    grantedAt: {
      type: Date,
      default: null,
    },
    revokedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    revokedAt: {
      type: Date,
      default: null,
    },
    history: {
      type: [delegationEventSchema],
      default: [],
    },
  },
  { timestamps: true }
);

submissionDelegationSchema.index(
  { hackathon: 1, team: 1, roundNumber: 1, member: 1 },
  { unique: true }
);

const SubmissionDelegation = mongoose.model(
  "SubmissionDelegation",
  submissionDelegationSchema
);

module.exports = SubmissionDelegation;
