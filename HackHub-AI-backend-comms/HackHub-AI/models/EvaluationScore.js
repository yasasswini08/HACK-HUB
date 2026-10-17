// =============================================
//      HackHub AI — EvaluationScore Model
// =============================================
// The multi-judge scoring layer (spec Part L:
// "Multiple judges can evaluate the same team
// independently"). One document per (judge, round,
// team) — this is the model-level fix for the fact
// that Judgment.js has a UNIQUE (reviewRound, team)
// index, meaning only ONE decision could ever exist
// per team per round. That index is left untouched
// (Judgment remains the single authoritative
// advance/hold/eliminate decision an organizer or lead
// judge can record), but EvaluationScore is where every
// individual judge's independent numeric scoring lives.
//
// qualificationService aggregates these across judges
// (average, variance) per team per round, which is what
// QualificationRule is actually applied against.
//
// Relationships:
//   hackathon   → ref: Hackathon
//   reviewRound → ref: ReviewRound (criteria/test cases
//                 live there — not duplicated here)
//   team        → ref: Team
//   judge       → ref: User
// =============================================

const mongoose = require("mongoose");

// One score against one of the round's configured
// evaluationCriteria. Keyed by criterion._id (the
// ReviewRound subdocument id) rather than duplicating
// the criterion's name/description here.
const criterionScoreSchema = new mongoose.Schema(
  {
    criterionId: { type: mongoose.Schema.Types.ObjectId, required: true },
    score: { type: Number, required: true, min: 0 },
    comment: { type: String, trim: true, default: "" },
  },
  { _id: false }
);

// One PASS/FAIL/N-A result against one of the round's
// configured testCases.
const testCaseResultSchema = new mongoose.Schema(
  {
    testCaseId: { type: mongoose.Schema.Types.ObjectId, required: true },
    result: { type: String, enum: ["pass", "fail", "na"], required: true },
    evidence: { type: String, trim: true, default: "" },
  },
  { _id: false }
);

const evaluationScoreSchema = new mongoose.Schema(
  {
    hackathon: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Hackathon",
      required: [true, "Hackathon is required"],
    },
    reviewRound: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ReviewRound",
      required: [true, "ReviewRound is required"],
    },
    team: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Team",
      required: [true, "Team is required"],
    },
    judge: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: [true, "Judge is required"],
    },

    criterionScores: {
      type: [criterionScoreSchema],
      default: [],
    },
    testCaseResults: {
      type: [testCaseResultSchema],
      default: [],
    },

    overallComment: {
      type: String,
      trim: true,
      default: "",
    },

    // ------------------------------------------
    // totalScore: Sum of criterionScores[].score,
    // recomputed and cached on every save (see the
    // pre-save hook below) so aggregation queries don't
    // need to re-sum on every read.
    // ------------------------------------------
    totalScore: {
      type: Number,
      default: 0,
    },

    // ------------------------------------------
    // status:
    //   "draft"     → judge is still working on it,
    //                 visible only to that judge
    //   "submitted" → locked in, counted in the
    //                 multi-judge aggregate and
    //                 variance calculation
    // ------------------------------------------
    status: {
      type: String,
      enum: ["draft", "submitted"],
      default: "draft",
    },

    submittedAt: {
      type: Date,
      default: null,
    },
  },

  { timestamps: true }
);

// One score document per judge per team per round —
// this IS the multi-judge guarantee. A second judge
// scoring the same team in the same round creates a
// SEPARATE document, unlike Judgment's single-decision
// unique index.
evaluationScoreSchema.index({ reviewRound: 1, team: 1, judge: 1 }, { unique: true });
evaluationScoreSchema.index({ reviewRound: 1, team: 1, status: 1 });

evaluationScoreSchema.pre("save", function (next) {
  if (this.criterionScores && this.criterionScores.length > 0) {
    this.totalScore = this.criterionScores.reduce((sum, c) => sum + (c.score || 0), 0);
  }
  next();
});

const EvaluationScore = mongoose.model("EvaluationScore", evaluationScoreSchema);

module.exports = EvaluationScore;
