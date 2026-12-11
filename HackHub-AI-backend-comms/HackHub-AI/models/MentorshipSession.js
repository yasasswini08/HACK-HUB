// =============================================
//      HackHub AI — MentorshipSession Model
// =============================================
// Schedules 1-to-1 and group mentorship sessions for
// Round 1 assigned judges acting as mentors.
// Kept strictly isolated from evaluation scoring.
// =============================================

const mongoose = require("mongoose");

const mentorshipSessionSchema = new mongoose.Schema(
  {
    hackathon: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Hackathon",
      required: true,
      index: true,
    },
    reviewRound: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ReviewRound",
      default: null,
    },
    mentor: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    sessionType: {
      type: String,
      enum: ["one_to_one", "group"],
      default: "one_to_one",
    },
    teams: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Team",
      },
    ],
    title: {
      type: String,
      required: true,
      trim: true,
    },
    agenda: {
      type: String,
      trim: true,
      default: "",
    },
    scheduledAt: {
      type: Date,
      required: true,
    },
    durationMinutes: {
      type: Number,
      default: 30,
      min: 10,
      max: 240,
    },
    meetingLink: {
      type: String,
      trim: true,
      default: "",
    },
    location: {
      type: String,
      trim: true,
      default: "",
    },
    status: {
      type: String,
      enum: ["scheduled", "completed", "cancelled"],
      default: "scheduled",
      index: true,
    },
    summaryNotes: {
      type: String,
      trim: true,
      default: "",
    },
  },
  { timestamps: true }
);

const MentorshipSession = mongoose.model("MentorshipSession", mentorshipSessionSchema);

module.exports = MentorshipSession;
