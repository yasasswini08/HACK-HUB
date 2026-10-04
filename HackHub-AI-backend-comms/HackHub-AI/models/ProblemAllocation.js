// =============================================
//      HackHub AI — ProblemAllocation Model
// =============================================
// Represents one allocation RUN for a hackathon: the
// engine matches finalized teams to problems from the
// bank using the configured strategy, produces a
// preview, and only becomes official once the
// Organizer explicitly confirms it (spec: "Never
// silently allocate").
//
// One hackathon can have multiple ProblemAllocation
// documents over time (e.g. organizer regenerates the
// preview before confirming) but only ONE confirmed
// allocation is ever active — confirming a new one
// supersedes the previous confirmed allocation, in the
// same spirit as RoundResult versioning.
//
// Relationships:
//   hackathon        → ref: Hackathon
//   entries[].team    → ref: Team
//   entries[].problem → ref: ProblemStatement
//   confirmedBy       → ref: User (Organizer)
// =============================================

const mongoose = require("mongoose");

// One team ↔ problem match, with optional AI reasoning
// shown in the preview (spec: "Match Reason: • Python
// skill match • Healthcare preference ...").
const allocationEntrySchema = new mongoose.Schema(
  {
    team: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Team",
      required: true,
    },
    problem: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ProblemStatement",
      required: true,
    },
    matchReasons: {
      type: [String],
      default: [],
    },
    // Flags a potential issue the organizer should look
    // at before confirming — e.g. team size mismatch, no
    // skill overlap found. Purely advisory.
    conflict: {
      type: Boolean,
      default: false,
    },
    conflictReason: {
      type: String,
      trim: true,
      default: "",
    },
  },
  { _id: true }
);

const problemAllocationSchema = new mongoose.Schema(
  {
    hackathon: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Hackathon",
      required: [true, "Hackathon is required"],
    },

    // Mirrors hackathon.problemAllocationStrategy at the
    // time this run was generated, so historical runs
    // remain self-explanatory even if the organizer later
    // changes the hackathon's default strategy.
    strategy: {
      type: String,
      enum: ["random", "skill_based", "preference_based", "ai_powered"],
      required: [true, "Strategy is required"],
    },

    entries: {
      type: [allocationEntrySchema],
      default: [],
    },

    // ------------------------------------------
    // status:
    //   "preview"   → generated, shown to organizer,
    //                 not yet applied to any Team
    //   "confirmed" → organizer confirmed; the
    //                 allocation service has written
    //                 entries[].problem onto each
    //                 Team.assignedProblem
    //   "superseded"→ a later run was confirmed instead
    // ------------------------------------------
    status: {
      type: String,
      enum: ["preview", "confirmed", "superseded"],
      default: "preview",
    },

    generatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: [true, "Generator (Organizer) is required"],
    },

    confirmedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    confirmedAt: {
      type: Date,
      default: null,
    },
  },

  { timestamps: true }
);

problemAllocationSchema.index({ hackathon: 1, status: 1 });

const ProblemAllocation = mongoose.model("ProblemAllocation", problemAllocationSchema);

module.exports = ProblemAllocation;
