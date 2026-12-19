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

const mentorAttachmentSchema = new mongoose.Schema(
  {
    attachmentId: { type: String, required: true, trim: true },
    fileName: { type: String, required: true, trim: true },
    fileType: { type: String, enum: ["pdf", "docx"], required: true },
    mimeType: { type: String, trim: true, default: "" },
    sizeBytes: { type: Number, default: 0 },
    storageKey: { type: String, required: true, trim: true, select: false },
    storageProvider: { type: String, enum: ["local", "tigris"], default: "local", select: false },
    storageBucket: { type: String, trim: true, default: "", select: false },
    storageRegion: { type: String, trim: true, default: "", select: false },
    etag: { type: String, trim: true, default: "", select: false },
    extractedText: { type: String, default: "" },
    extractionStatus: { type: String, enum: ["pending", "completed", "failed"], default: "pending" },
    uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    uploadedAt: { type: Date, default: Date.now },
  },
  { _id: false }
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
    submissionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Submission",
      default: null,
    },
    submissionVersion: {
      type: Number,
      default: null,
    },
    targetCommitSha: {
      type: String,
      trim: true,
      default: "",
    },
    category: {
      type: String,
      enum: ["observation", "concern", "architecture", "suggestion", "general"],
      default: "general",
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
    concernsRaised: {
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
    isSharedWithTeam: {
      type: Boolean,
      default: true,
    },
    observationAttribution: {
      authorRole: { type: String, default: "mentor" },
      authorUserId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
      authorName: { type: String, trim: true, default: "" },
      nonScoring: { type: Boolean, default: true },
      attributionLabel: { type: String, default: "Mentor Observation" },
    },
    attachments: {
      type: [mentorAttachmentSchema],
      default: [],
    },
  },
  { timestamps: true }
);

const MentorFeedback = mongoose.model("MentorFeedback", mentorFeedbackSchema);

module.exports = MentorFeedback;
