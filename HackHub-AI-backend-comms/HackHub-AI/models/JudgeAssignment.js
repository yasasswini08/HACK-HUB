// =============================================
//      HackHub AI — JudgeAssignment Model
// =============================================
// Records balanced and persisted judge assignments
// for offline or human-reviewed rounds.
//
// Key principles:
//   - Assignments are persisted in the database (never frontend-only).
//   - Enables balanced distribution of teams across judges.
//   - Multiple judges can be assigned to the same team.
// =============================================

const mongoose = require("mongoose");

const judgeAssignmentSchema = new mongoose.Schema(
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
    judge: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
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
      default: null,
    },
    assignmentStatus: {
      type: String,
      enum: ["assigned", "in_progress", "completed", "reassigned"],
      default: "assigned",
    },
    roleMode: {
      type: String,
      enum: ["mentor", "judge", "jury", "evaluator"],
      default: "evaluator",
      index: true,
    },
    roleLabel: {
      type: String,
      trim: true,
      default: "",
    },
    conflictOfInterestTeams: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Team",
      },
    ],
    capacity: {
      type: Number,
      default: 8,
      min: 1,
      max: 50,
    },
    availabilityStatus: {
      type: String,
      enum: ["available", "busy", "unavailable"],
      default: "available",
    },
    expertise: {
      type: [String],
      default: [],
    },
    assignedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    assignedAt: {
      type: Date,
      default: Date.now,
    },
    completedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

// One judge can only be assigned once to the same team in a specific round
judgeAssignmentSchema.index({ round: 1, judge: 1, team: 1 }, { unique: true });

const JudgeAssignment = mongoose.model("JudgeAssignment", judgeAssignmentSchema);

module.exports = JudgeAssignment;
