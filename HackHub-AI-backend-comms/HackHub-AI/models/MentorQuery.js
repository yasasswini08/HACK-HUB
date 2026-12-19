// =============================================
//        HackHub AI — MentorQuery Model
// =============================================
// Powers "Ask a Mentor": teams submit technical
// questions + optional document references to their
// assigned mentor and track replies/status.
// =============================================

const mongoose = require("mongoose");

const mentorQuerySchema = new mongoose.Schema(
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
      index: true,
    },
    roundNumber: {
      type: Number,
      default: 1,
      index: true,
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
    askedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    subject: {
      type: String,
      required: true,
      trim: true,
    },
    question: {
      type: String,
      required: true,
      trim: true,
    },
    attachments: [
      {
        name: { type: String, trim: true },
        url: { type: String, trim: true },
      },
    ],
    response: {
      type: String,
      trim: true,
      default: "",
    },
    respondedAt: {
      type: Date,
      default: null,
    },
    status: {
      type: String,
      enum: ["open", "answered", "resolved"],
      default: "open",
      index: true,
    },
  },
  { timestamps: true }
);

const MentorQuery = mongoose.model("MentorQuery", mentorQuerySchema);

module.exports = MentorQuery;
