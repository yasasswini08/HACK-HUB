// =============================================
//      HackHub AI — AuditLog Model
// =============================================
// Tracks lifecycle actions, round states, criteria approvals,
// evaluation results, overrides, and publication events.
// =============================================

const mongoose = require("mongoose");

const auditLogSchema = new mongoose.Schema(
  {
    hackathon: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Hackathon",
      required: true,
      index: true,
    },
    round: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ReviewRound",
      default: null,
      index: true,
    },
    actor: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    action: {
      type: String,
      required: true,
      enum: [
        "ROUND_STARTED",
        "ROUND_PAUSED",
        "ROUND_RESUMED",
        "ROUND_COMPLETED",
        "CRITERIA_GENERATED",
        "CRITERIA_APPROVED",
        "CRITERIA_EDITED",
        "AI_SCREENING_STARTED",
        "AI_SCREENING_COMPLETED",
        "PROJECT_FLAGGED",
        "MANUAL_REVIEW_CREATED",
        "TEAM_ADVANCED",
        "TEAM_ELIMINATED",
        "JUDGE_ASSIGNED",
        "JUDGE_EVALUATED",
        "ORGANIZER_OVERRIDE",
        "RESULTS_PUBLISHED",
        "ROUND_ACTIVATED",
        "ROUND_SCHEDULE_UPDATED",
        "STAGE_SCHEDULE_UPDATED",
        "QUALIFICATION_FINALIZED",
        "TEAM_MEMBER_REMOVED",
        "TEAM_MEMBER_ADDED",
        "TEAM_MEMBER_REPLACED",
        "TEAM_MEMBER_REASSIGNED",
        "PARTICIPANT_REASSIGNED",
        "TEAM_FINALIZED",
        "AI_TEAM_FORMED",
        "TEAM_CREATED",
        "TEAM_JOINED",
        "TEAM_DELETED",
        "TEAM_INVITATION_SENT",
        "TEAM_NAME_UPDATED",
        "QUALIFICATION_PREVIEW_GENERATED",
        "QUALIFICATION_PREVIEW_INVALIDATED",
        "RESULTS_CORRECTED",
        "EXCEPTION_CREATED",
        "EXCEPTION_REVIEWED",
        "DATASET_SAMPLE_APPROVED",
        "DATASET_SAMPLE_REJECTED",
        "BENCHMARK_EXECUTED",
        "MODEL_DEPLOYED",
        "MODEL_ROLLED_BACK",
        "MENTOR_ASSIGNED",
        "MENTORSHIP_SESSION_CREATED",
        "MENTOR_QUERY_ANSWERED",
        "MENTOR_FEEDBACK_RECORDED",
      ],
    },
    details: {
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

const AuditLog = mongoose.model("AuditLog", auditLogSchema);

module.exports = AuditLog;
