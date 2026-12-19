// =============================================
//      HackHub AI — RoundResult Model
// =============================================
// A RoundResult is the organizer's published snapshot
// of all team outcomes after a review round completes.
//
// Key design principles:
//   1. Results are COMPUTED from finalized Judgments
//      and STORED as a snapshot — not recalculated live
//   2. Every publish creates a NEW version (never overwrites)
//      → previous versions become historical evidence
//   3. Exactly one version is "current" per round
//      (isLatest: true) — older versions become archived
//   4. Hold teams have rank: null (evaluation incomplete)
//      — a pending rank is not a final rank
//   5. Organizer controls the publish timing — students
//      cannot see any results until status: "published"
//
// Versioning lifecycle:
//   Publish v1 → { version: 1, isLatest: true,  status: "published" }
//   Judgment corrected
//   Publish v2 → { version: 1, isLatest: false, status: "archived" }
//                { version: 2, isLatest: true,  status: "published" }
//
// Publication lifecycle per document:
//   "draft"    → Computed, not yet public
//   "published"→ Visible to all roles
//   "archived" → Superseded by a newer version
//
// Relationships:
//   hackathon   → ref: Hackathon
//   reviewRound → ref: ReviewRound
//   publishedBy → ref: User (organizer)
//   leaderboard[].team       → ref: Team
//   leaderboard[].submission → ref: Submission
//   leaderboard[].aiReport   → ref: AIReport
//   leaderboard[].judgment   → ref: Judgment
//
// Index:
//   { reviewRound: 1, version: 1 } → unique per version per round
//   { reviewRound: 1, isLatest: 1 } → fast lookup for current result
// =============================================

const mongoose = require("mongoose");


// =============================================
// Sub-schema: Leaderboard Entry
// =============================================
// One entry per team in the published results.
// Represents that team's final outcome for this round.
//
// Hold teams:
//   rank        = null        (evaluation not complete)
//   displayRank = "Pending Review"
//
// Advanced / Eliminated teams:
//   rank        = 1, 2, 3... (numeric position)
//   displayRank = "1", "2"... (string for frontend rendering)
//
// Ranking is computed from:
//   Primary:   aiReport.totalScore DESC
//              (teams with higher AI scores rank higher)
//   Secondary: judgment.decisionConfidence
//              ("high" > "medium" > "low" as tiebreaker)
//   Tertiary:  judgment.finalizedAt ASC
//              (earlier finalization wins if still tied)
//
// Only advance and eliminate decisions receive a numeric rank.
// Hold teams are shown separately with displayRank "Pending Review".
const leaderboardEntrySchema = new mongoose.Schema(
  {
    // ------------------------------------------
    // rank: The team's numeric position.
    //
    // null for "hold" teams — their evaluation is
    // not complete, so no rank is assigned yet.
    //
    // Advance and eliminate teams both receive ranks.
    // Ranks are continuous integers starting at 1,
    // assigned in score order across ALL non-hold teams.
    //
    // Example:
    //   Rank 1 → advance
    //   Rank 2 → advance
    //   Rank 3 → eliminate
    //   null   → hold (pending review)
    //   Rank 4 → eliminate
    //
    // (Hold teams do not break the rank sequence —
    //  ranks are assigned only among non-hold teams)
    // ------------------------------------------
    rank: {
      type: Number,
      default: null,
    },

    // ------------------------------------------
    // displayRank: Human-readable rank string.
    //
    // Returned directly to the frontend for display.
    // Avoids frontend needing to handle null specially.
    //
    // Values:
    //   "1", "2", "3"... → for ranked teams
    //   "Pending Review" → for hold teams
    // ------------------------------------------
    displayRank: {
      type: String,
      default: "Pending Review",
    },

    // ------------------------------------------
    // team: The team this entry describes.
    // ------------------------------------------
    team: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Team",
      required: true,
    },

    // ------------------------------------------
    // submission: The submission that was evaluated.
    // Stored for direct access without joining through
    // Judgment or AIReport.
    // ------------------------------------------
    submission: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Submission",
      default: null,
    },

    // ------------------------------------------
    // aiReport: The AI evaluation report.
    // Optional — null if no AI evaluation ran.
    // ------------------------------------------
    aiReport: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "AIReport",
      default: null,
    },

    // ------------------------------------------
    // judgment: The finalized judge decision.
    // Optional if a team was directly disqualified or evaluated via AI/hybrid
    // ------------------------------------------
    judgment: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Judgment",
      default: null,
    },

    // ------------------------------------------
    // totalScore: The team's final/published evaluation score.
    // ------------------------------------------
    totalScore: {
      type: Number,
      default: null,
    },

    judgeScore: {
      type: Number,
      default: null,
    },

    aiScore: {
      type: Number,
      default: null,
    },

    // ------------------------------------------
    // decision: The finalized decision for this team in this round.
    // Values: "advance" | "hold" | "eliminate" | "disqualify" | "not_advanced"
    // ------------------------------------------
    decision: {
      type: String,
      enum: ["advance", "hold", "eliminate", "disqualify", "not_advanced"],
      required: true,
    },

    disqualificationReason: {
      type: String,
      default: "",
    },

    disqualificationRule: {
      type: String,
      default: "",
    },

    organizerReason: {
      type: String,
      default: "",
    },

    // ------------------------------------------
    // overridden: Whether the judge disagreed with
    // the AI recommendation. Copied from Judgment.
    //
    // Displayed in results to show transparency:
    // "This team's outcome differed from AI recommendation."
    // ------------------------------------------
    overridden: {
      type: Boolean,
      default: false,
    },

    // ------------------------------------------
    // notes: The judge's public evaluation comments.
    // Copied from Judgment.notes at publication time.
    //
    // Shown to students as feedback on their submission.
    // internalComments is intentionally NOT copied here —
    // it is private to judges and organizers.
    // ------------------------------------------
    notes: {
      type: String,
      default: "",
    },
    isWildcard: {
      type: Boolean,
      default: false,
    },
    reasonCategory: {
      type: String,
      enum: [
        "qualified",
        "wildcard_qualified",
        "evaluation_weakness",
        "qualification_cutoff",
        "eligibility_failure",
        "pending_evaluation",
        "technical_processing_failure",
        "disqualified",
      ],
      default: "qualified",
    },
    selectionReasons: {
      type: [String],
      default: [],
    },
    evidenceCitations: {
      type: [mongoose.Schema.Types.Mixed],
      default: [],
    },
    improvementSuggestions: {
      type: [String],
      default: [],
    },
    criterionBreakdown: {
      type: [mongoose.Schema.Types.Mixed],
      default: [],
    },
  },
  { _id: true }
);


// =============================================
// Sub-schema: Statistics Block
// =============================================
// Aggregate metrics computed from all leaderboard
// entries at publication time. Provides a quick
// summary for organizer dashboards without
// requiring re-aggregation on every request.
const statisticsSchema = new mongoose.Schema(
  {
    // Total active teams evaluated in this round
    totalTeams: { type: Number, default: 0 },
    evaluatedTeams: { type: Number, default: 0 },

    // Breakdown by decision
    advanced:     { type: Number, default: 0 },
    onHold:       { type: Number, default: 0 },
    eliminated:   { type: Number, default: 0 },
    disqualified: { type: Number, default: 0 },

    // How many judge decisions differed from AI recommendation
    aiOverrideCount: { type: Number, default: 0 },

    // Score analytics (from AIReport.totalScore)
    avgScore:     { type: Number, default: 0 },
    highestScore: { type: Number, default: 0 },
    lowestScore:  { type: Number, default: 0 },

    // Percentage of teams that advanced
    advanceRate: { type: Number, default: 0 }, // e.g., 0.42 = 42%
  },
  { _id: false } // Statistics is an embedded object, not a separate document
);


// =============================================
// Main RoundResult Schema
// =============================================
const roundResultSchema = new mongoose.Schema(
  {
    // ------------------------------------------
    // hackathon: Direct reference for fast hackathon-
    // scoped queries without joining through reviewRound.
    // ------------------------------------------
    hackathon: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Hackathon",
      required: [true, "Hackathon is required"],
    },

    // ------------------------------------------
    // reviewRound: Which round these results belong to.
    // Part of both compound indexes.
    // ------------------------------------------
    reviewRound: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ReviewRound",
      required: [true, "ReviewRound is required"],
    },

    // ------------------------------------------
    // version: Sequential version number.
    //
    // Starts at 1 for the first publish.
    // Incremented with every re-publish.
    //
    // Scenario:
    //   Publish → version: 1
    //   Judgment corrected
    //   Republish → version: 2 (v1 becomes archived)
    //   Republish again → version: 3 (v2 becomes archived)
    //
    // Together with reviewRound, forms the unique index:
    //   (reviewRound + version) must be unique.
    // ------------------------------------------
    version: {
      type: Number,
      default: 1,
      min: [1, "Version must be at least 1"],
    },

    // ------------------------------------------
    // isLatest: Marks this as the current active version.
    //
    // Exactly ONE document per reviewRound has isLatest: true
    // at any given time. When a new version is published,
    // the previous version's isLatest is set to false.
    //
    // Indexed for fast "get current results" queries:
    //   RoundResult.findOne({ reviewRound: id, isLatest: true })
    //
    // This avoids scanning all versions to find the latest.
    // ------------------------------------------
    isLatest: {
      type: Boolean,
      default: true,
    },

    // ------------------------------------------
    // status: Publication lifecycle for this document.
    //
    //   "draft"    → Computed by resultsService but not yet
    //                public. Organizer can preview before
    //                publishing. Students cannot see it.
    //
    //   "published"→ Official. Visible to all roles:
    //                - Organizers: full view including statistics
    //                - Judges: full view
    //                - Students: their own team's result only
    //
    //   "archived" → Superseded by a newer published version.
    //                Preserved for audit/history.
    //                Not shown in default queries.
    //                Accessible only via version history endpoints.
    // ------------------------------------------
    status: {
      type: String,
      enum: ["draft", "published", "archived"],
      default: "draft",
    },

    // ------------------------------------------
    // leaderboard: The full ranked list of team outcomes.
    //
    // Populated by resultsService.publishRoundResults():
    //   1. Load all finalized Judgments for this round
    //   2. Join AIReport for totalScore
    //   3. Assign ranks to non-hold teams (by totalScore DESC)
    //   4. Hold teams → rank: null, displayRank: "Pending Review"
    //   5. Sort: ranked advanced first, then ranked eliminated,
    //      then hold (unranked) at the end
    // ------------------------------------------
    leaderboard: {
      type: [leaderboardEntrySchema],
      default: [],
    },

    // ------------------------------------------
    // statistics: Aggregated summary metrics.
    // Computed at publication time from leaderboard[].
    // Embedded (not a separate document) so it's
    // always fetched together with the results.
    // ------------------------------------------
    statistics: {
      type: statisticsSchema,
      default: () => ({}),
    },

    // ------------------------------------------
    // publishedBy: The organizer who triggered the publish.
    //
    // Stored for audit:
    //   "Results v2 were published by Organizer Jane at 14:32."
    //
    // null until status transitions to "published".
    // ------------------------------------------
    publishedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    // ------------------------------------------
    // publishedAt: Exact timestamp when the organizer
    // published this version of the results.
    //
    // null until published.
    // Once set, never changed (immutability of timestamp).
    // ------------------------------------------
    publishedAt: {
      type: Date,
      default: null,
    },
    qualificationPreviewId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "QualificationPreview",
      default: null,
    },
    policyVersion: {
      type: Number,
      default: 1,
    },
    isCorrection: {
      type: Boolean,
      default: false,
    },
    previousVersionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "RoundResult",
      default: null,
    },
    correctedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    correctionReason: {
      type: String,
      trim: true,
      default: "",
    },
  },

  // Mongoose auto-adds:
  //   createdAt → when the draft was first computed
  //   updatedAt → last modification
  { timestamps: true }
);


// =============================================
// Indexes
// =============================================

// Unique index: only one result document per (round + version)
// Prevents accidental version number collisions.
roundResultSchema.index(
  { reviewRound: 1, version: 1 },
  { unique: true }
);

// Sparse index for fast "latest result" lookups:
//   RoundResult.findOne({ reviewRound: id, isLatest: true })
// Avoids full collection scan to find the current version.
roundResultSchema.index({ reviewRound: 1, isLatest: 1 });

// Hackathon-scoped index for organizer dashboards:
//   "Show me all results across all rounds for this hackathon"
roundResultSchema.index({ hackathon: 1, isLatest: 1 });


// Create and export the RoundResult model.
// MongoDB collection will be named "roundresults".
const RoundResult = mongoose.model("RoundResult", roundResultSchema);

module.exports = RoundResult;
