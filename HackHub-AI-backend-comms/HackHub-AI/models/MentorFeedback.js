// =============================================
//      HackHub AI — MentorFeedback Model
// =============================================
// Structured mentorship guidance for Round 1 teams.
// Strictly non-scoring: NEVER included in AIReport scores,
// judge scores, or qualification cutoffs.
// =============================================

const mongoose = require("mongoose");

const actionItemSchema = new mongoose.Schema(
  {
    actionText: { type: String, required: true, trim: true },
    addressed: { type: Boolean, default: false },
    teamNote: { type: String, trim: true, default: "" },
    updatedAt: { type: Date, default: null },
  },
  { _id: true }
);

const mentorFeedbackSchema = new mongoose.Schema(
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
    team: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Team",
      required: true,
      index: true,
    },
    mentor: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    strengthsObserved: {
      type: [String],
      default: [],
    },
    technicalSuggestions: {
      type: [String],
      default: [],
    },
    improvementRecommendations: {
      type: [String],
      default: [],
    },
    architectureSuggestions: {
      type: String,
      trim: true,
      default: "",
    },
    technologyRecommendations: {
      type: [String],
      default: [],
    },
    followUpActions: {
      type: [actionItemSchema],
      default: [],
    },
    overallGuidanceNote: {
      type: String,
      trim: true,
      default: "",
    },
  },
  { timestamps: true }
);

const MentorFeedback = mongoose.model("MentorFeedback", mentorFeedbackSchema);

module.exports = MentorFeedback;
