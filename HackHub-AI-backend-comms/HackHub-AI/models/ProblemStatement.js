// =============================================
//      HackHub AI — ProblemStatement Model
// =============================================
// Replaces the old single `Hackathon.problemStatement`
// free-text field with a proper Problem Statement Bank
// (spec: "Dynamic Problem Statement Management").
//
// Problems are created independently of any one
// hackathon (Organizer and authorized Judges can add
// them), then associated with one or more hackathons,
// and finally matched to finalized teams through a
// ProblemAllocation (see models/ProblemAllocation.js).
//
// Relationships:
//   createdBy  → ref: User (Organizer, or a Judge the
//                Organizer has authorized to contribute)
//   hackathons → ref: Hackathon[] (which hackathons this
//                problem is available for)
// =============================================

const mongoose = require("mongoose");

const problemStatementSchema = new mongoose.Schema(
  {
    // Human-friendly short code shown in allocation
    // previews, e.g. "PS-007". Auto-generated if omitted.
    code: {
      type: String,
      trim: true,
      default: "",
    },

    title: {
      type: String,
      required: [true, "Problem title is required"],
      trim: true,
    },

    // Short summary shown in library card previews
    summary: {
      type: String,
      trim: true,
      default: "",
    },

    description: {
      type: String,
      required: [true, "Problem description is required"],
      trim: true,
    },

    // Broad category used by preference/AI allocation,
    // e.g. "Healthcare", "FinTech", "Sustainability".
    domain: {
      type: String,
      trim: true,
      default: "",
    },

    category: {
      type: String,
      trim: true,
      default: "",
    },

    difficulty: {
      type: String,
      enum: ["easy", "medium", "hard"],
      default: "medium",
    },

    // Skills the allocation engine will try to match
    // against team members' skills/tech preferences.
    requiredSkills: {
      type: [String],
      default: [],
    },

    tags: {
      type: [String],
      default: [],
    },

    targetAudience: {
      type: String,
      trim: true,
      default: "",
    },

    motivation: {
      type: String,
      trim: true,
      default: "",
    },

    objectives: {
      type: [String],
      default: [],
    },

    functionalRequirements: {
      type: [String],
      default: [],
    },

    constraints: {
      type: String,
      trim: true,
      default: "",
    },

    expectedOutcome: {
      type: String,
      trim: true,
      default: "",
    },

    acceptanceCriteria: {
      type: [String],
      default: [],
    },

    evaluationCriteria: [
      {
        criterion: { type: String, trim: true },
        weight: { type: Number, default: 20 },
        description: { type: String, trim: true, default: "" },
      },
    ],

    recommendedTechnologies: {
      type: [String],
      default: [],
    },

    estimatedScope: {
      type: String,
      trim: true,
      default: "24-48 hours",
    },

    source: {
      type: String,
      trim: true,
      default: "HackHub Presets",
    },

    isPreset: {
      type: Boolean,
      default: false,
    },

    presetKey: {
      type: String,
      trim: true,
      index: { unique: true, sparse: true },
    },

    isGlobal: {
      type: Boolean,
      default: false,
    },

    publicationStatus: {
      type: String,
      enum: ["published", "draft", "in_review", "archived"],
      default: "published",
    },

    approvalStatus: {
      type: String,
      enum: ["approved", "pending", "rejected"],
      default: "approved",
    },

    sourceLibraryProblem: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ProblemStatement",
      default: null,
    },

    snapshot: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },

    attachments: [
      {
        name: { type: String, trim: true },
        url: { type: String, trim: true },
      },
    ],

    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    // ------------------------------------------
    // status: whether this problem is currently
    // eligible to be selected by the allocation
    // engine. Organizer can disable a problem
    // (e.g. it turned out to be a duplicate) without
    // deleting it, preserving history for any team
    // already allocated to it.
    // ------------------------------------------
    status: {
      type: String,
      enum: ["active", "disabled"],
      default: "active",
    },

    // ------------------------------------------
    // hackathons: which hackathons this problem has
    // been made available to. A problem can be reused
    // across multiple hackathons (e.g. an organizer's
    // recurring theme bank).
    // ------------------------------------------
    hackathons: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Hackathon",
      },
    ],

    // ------------------------------------------
    // capacity: maximum number of teams that may be
    // allocated this problem in a single hackathon.
    // null = unlimited. Enforced by the allocation
    // engine, not by this schema.
    // ------------------------------------------
    capacity: {
      type: Number,
      default: null,
    },

    modifiedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    auditLog: [
      {
        action: { type: String, enum: ["created", "updated", "status_changed", "associated", "disassociated"] },
        performedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
        performedByRole: { type: String },
        timestamp: { type: Date, default: Date.now },
        details: { type: String },
      },
    ],
  },

  { timestamps: true }
);

problemStatementSchema.index({ hackathons: 1, status: 1 });
problemStatementSchema.index({ isGlobal: 1, publicationStatus: 1, domain: 1, difficulty: 1 });
problemStatementSchema.index({ sourceLibraryProblem: 1 });

const ProblemStatement = mongoose.model("ProblemStatement", problemStatementSchema);

module.exports = ProblemStatement;
