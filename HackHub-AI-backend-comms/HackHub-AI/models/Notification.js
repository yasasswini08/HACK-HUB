// =============================================
//      HackHub AI — Notification Model
// =============================================
// Powers the in-app notification center (spec section
// 37). One document per (recipient, event) — deliberately
// simple and denormalized so the notification bell can
// render without joining into the source entity (payment,
// team, evaluation round, etc.) on every request.
//
// Relationships:
//   recipient → ref: User
//   hackathon → ref: Hackathon (for scoping/filtering)
// =============================================

const mongoose = require("mongoose");

const notificationSchema = new mongoose.Schema(
  {
    recipient: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: [true, "Recipient is required"],
    },

    hackathon: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Hackathon",
      default: null,
    },

    // ------------------------------------------
    // type: what kind of event this is — matches the
    // list of supported notifications in spec section 37.
    // ------------------------------------------
    type: {
      type: String,
      enum: [
        "registration_confirmation",
        "payment_verification",
        "team_invitation",
        "team_formed",
        "problem_allocation",
        "evaluation_starting_soon",
        "evaluation_started",
        "evaluation_completed",
        "qualification",
        "rejection",
        "feedback_available",
        "organizer_announcement",
        "message_received",
        "submission_received",
        "ai_screening_completed",
        "originality_screening_completed",
        "advancement",
        "elimination",
        "team_disqualified",
        "judge_assigned",
        "judge_review_completed",
        "results_published",
        "round_deadline_reminder",
        "round_started",
        "round_closed",
        "round_unlocked",
        "schedule_updated",
        "leader_transferred",
        "team_update",
        "submission_access_granted",
        "submission_access_revoked",
        "submission_approval_requested",
        "submission_approval_cancelled",
        "submission_approval_approved",
        "submission_approval_rejected",
        "submission_approval_invalidated",
        "submission_completed",
        "mentorship_session_scheduled",
        "mentor_query_submitted",
        "mentor_query_replied",
        "mentor_feedback_posted",
        "results_corrected",
        "system",
      ],
      required: [true, "Notification type is required"],
    },

    title: {
      type: String,
      required: [true, "Title is required"],
      trim: true,
    },

    body: {
      type: String,
      trim: true,
      default: "",
    },

    // Optional deep link the frontend can navigate to
    // when the notification is clicked, e.g.
    // "/student/hackathons/:id/team".
    actionUrl: {
      type: String,
      trim: true,
      default: "",
    },

    read: {
      type: Boolean,
      default: false,
    },

    readAt: {
      type: Date,
      default: null,
    },
  },

  { timestamps: true }
);

notificationSchema.index({ recipient: 1, read: 1, createdAt: -1 });

const Notification = mongoose.model("Notification", notificationSchema);

module.exports = Notification;
