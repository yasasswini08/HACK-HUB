// =============================================
//      HackHub AI — Disqualification Model
// =============================================
// Enforces Section 8: Disqualification Reasoning and Transparency
// - Never shows a simple "DISQUALIFIED" status without explanation
// - Retains complete audit evidence, rule IDs, and decision makers
// - Distinguishes AI suspicion from official human decisions
// - Preserves submissions and allows appeals
// =============================================

const mongoose = require("mongoose");

const disqualificationSchema = new mongoose.Schema(
  {
    team: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Team",
      required: true,
    },
    teamName: {
      type: String,
      required: true,
    },
    hackathon: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Hackathon",
      required: true,
    },
    reviewRound: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ReviewRound",
      default: null,
    },
    status: {
      type: String,
      enum: ["suspected", "confirmed", "overridden", "appealed", "revoked"],
      default: "suspected",
    },
    ruleId: {
      type: String,
      default: "RULE_INTEGRITY_01",
    },
    ruleDescription: {
      type: String,
      required: true,
    },
    exactReason: {
      type: String,
      required: true,
    },
    evidence: [
      {
        evidenceType: {
          type: String,
          enum: ["similarity", "deadline", "missing_deliverable", "malicious_code", "ineligible_member", "other"],
          default: "similarity",
        },
        description: { type: String, required: true },
        sourceUrl: { type: String, default: "" },
        metrics: { type: mongoose.Schema.Types.Mixed, default: {} },
        detectedAt: { type: Date, default: Date.now },
      },
    ],
    aiFindings: {
      isAiFlagged: { type: Boolean, default: false },
      modelName: { type: String, default: "" },
      similarityScore: { type: Number, default: null },
      confidence: { type: Number, default: null },
      limitations: { type: String, default: "" },
      flaggedAt: { type: Date, default: null },
    },
    decidedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    decidedByRole: {
      type: String,
      enum: ["organizer", "judge", "system"],
      default: "system",
    },
    decisionTimestamp: {
      type: Date,
      default: Date.now,
    },
    appeal: {
      status: {
        type: String,
        enum: ["none", "submitted", "accepted", "rejected"],
        default: "none",
      },
      statement: { type: String, default: "" },
      submittedAt: { type: Date, default: null },
      reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
      reviewedAt: { type: Date, default: null },
      reviewNotes: { type: String, default: "" },
    },
    auditHistory: [
      {
        action: { type: String, required: true },
        performedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
        performedByRole: { type: String },
        timestamp: { type: Date, default: Date.now },
        notes: { type: String },
      },
    ],
  },
  { timestamps: true }
);

disqualificationSchema.index({ team: 1, hackathon: 1 });
disqualificationSchema.index({ hackathon: 1, status: 1 });

module.exports = mongoose.model("Disqualification", disqualificationSchema);
