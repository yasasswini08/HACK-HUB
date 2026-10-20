// =============================================
//   HackHub AI — DeadlineReminderJob Model
// =============================================
// Persists scheduled and executed 10-minute round
// deadline reminders.
//
// Guarantees:
//   - Survives process restarts
//   - Idempotent execution (never duplicate reminders)
//   - Supports rescheduling when deadlines change
//   - Tracks suppressed notifications for submitted teams
// =============================================

const mongoose = require("mongoose");

const deadlineReminderJobSchema = new mongoose.Schema(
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
      required: true,
      index: true,
    },

    roundNumber: {
      type: Number,
      required: true,
    },

    roundTitle: {
      type: String,
      trim: true,
      default: "",
    },

    targetDeadline: {
      type: Date,
      required: true,
    },

    scheduledFor: {
      type: Date,
      required: true,
      index: true,
    },

    status: {
      type: String,
      enum: ["scheduled", "processing", "completed", "expired", "cancelled"],
      default: "scheduled",
      index: true,
    },

    notifiedRecipients: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
      },
    ],

    suppressedTeams: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Team",
      },
    ],

    completedAt: {
      type: Date,
      default: null,
    },

    error: {
      type: String,
      default: "",
    },
  },
  { timestamps: true }
);

deadlineReminderJobSchema.index({ round: 1, targetDeadline: 1, status: 1 });

const DeadlineReminderJob = mongoose.model("DeadlineReminderJob", deadlineReminderJobSchema);

module.exports = DeadlineReminderJob;
