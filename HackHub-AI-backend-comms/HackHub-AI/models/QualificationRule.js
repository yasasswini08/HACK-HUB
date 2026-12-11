// =============================================
//      HackHub AI — QualificationRule Model
// =============================================
// Encodes the Organizer-controlled rule that decides
// how many/which teams advance out of a review round
// (spec section 26: "HackHub must NOT hardcode how many
// teams advance").
//
// Stored as its own document (rather than embedded
// directly in ReviewRound) so:
//   - The rule can be changed and re-applied without
//     mutating the round's core config
//   - Every application of the rule (finalize) can be
//     traced back to exactly which rule version produced
//     which qualification outcome
//
// Only ONE active QualificationRule per ReviewRound.
// Judges have no write access to this model — enforced
// via the "qualification:configure" permission
// (config/permissions.js), not just at the route level.
//
// Relationships:
//   hackathon   → ref: Hackathon
//   reviewRound → ref: ReviewRound
//   createdBy   → ref: User (Organizer)
// =============================================

const mongoose = require("mongoose");

const qualificationRuleSchema = new mongoose.Schema(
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

    // ------------------------------------------
    // ruleType: which qualification strategy is active.
    //   "minimum_score" → team.totalScore >= minimumScore
    //   "top_n"         → top `topN` teams by score
    //   "top_percentage"→ top `topPercentage`% of teams
    //   "combined"      → minimum_score AND (top_n or
    //                     top_percentage), whichever of
    //                     the secondary fields is set
    // ------------------------------------------
    ruleType: {
      type: String,
      enum: ["minimum_score", "top_n", "top_percentage", "combined", "hybrid"],
      required: [true, "Rule type is required"],
    },

    minimumScore: {
      type: Number,
      default: null,
    },

    topN: {
      type: Number,
      default: null,
    },

    topPercentage: {
      type: Number,
      min: 0,
      max: 100,
      default: null,
    },

    percentageRounding: {
      type: String,
      enum: ["ceil", "floor", "round"],
      default: "ceil",
    },

    maxQualificationSlots: {
      type: Number,
      default: null,
    },

    wildcardSlots: {
      type: Number,
      default: 0,
      min: 0,
    },

    tieBreakingPolicy: {
      type: String,
      enum: ["higher_confidence", "highest_key_criterion", "earlier_submission", "manual_tiebreak"],
      default: "higher_confidence",
    },

    keyCriterionKey: {
      type: String,
      trim: true,
      default: "",
    },

    pendingHandling: {
      type: String,
      enum: ["exclude_from_cutoff", "block_publication"],
      default: "exclude_from_cutoff",
    },

    eligibilityRules: {
      requireFinalizedTeam: { type: Boolean, default: false },
      requireValidSubmission: { type: Boolean, default: true },
      excludeDisqualified: { type: Boolean, default: true },
    },

    autoPublish: {
      type: Boolean,
      default: false,
    },

    policyVersion: {
      type: Number,
      default: 1,
      min: 1,
    },

    // ------------------------------------------
    // status:
    //   "configured" → organizer has set the rule, not
    //                  yet applied
    //   "applied"    → organizer finalized qualification
    //                  using this rule (see resultsService)
    // ------------------------------------------
    status: {
      type: String,
      enum: ["configured", "applied"],
      default: "configured",
    },

    appliedAt: {
      type: Date,
      default: null,
    },

    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: [true, "Creator (Organizer) is required"],
    },
  },

  { timestamps: true }
);

// One active rule document per round at a time — the
// service updates this document in place on
// reconfiguration rather than creating duplicates.
qualificationRuleSchema.index({ reviewRound: 1 }, { unique: true });

const QualificationRule = mongoose.model("QualificationRule", qualificationRuleSchema);

module.exports = QualificationRule;
