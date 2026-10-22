// =============================================
//      HackHub AI — Judgment Model
// =============================================
// A Judgment is the Judge's final, authoritative
// decision for one team in one review round.
//
// Key design principle:
//   AIReport is advisory — it gives a recommendation.
//   Judgment is authoritative — it IS the decision.
//
// The flow:
//   Submission → AIReport (AI recommends) → Judgment (Judge decides)
//
// A Judgment is immutable once finalized:
//   "draft"     → Judge is reviewing the AI report,
//                 can still change decision/notes.
//   "finalized" → Decision is locked. Cannot be edited
//                 without an explicit admin override.
//                 This preserves the integrity of the
//                 evaluation process.
//
// Audit design:
//   Three fields capture the full decision trail:
//     aiRecommendationAtDecision → what AI said when judge decided
//     overridden                 → did judge disagree with AI?
//     overrideReason             → why the judge overrode the AI
//
//   Together these answer: "Did the AI get it right?"
//   and "What was the judge's rationale?"
//
// Relationships:
//   hackathon   → ref: Hackathon   (event container)
//   reviewRound → ref: ReviewRound (which round)
//   team        → ref: Team        (who was judged)
//   submission  → ref: Submission  (what was judged)
//   aiReport    → ref: AIReport    (the advisory report)
//   decidedBy   → ref: User (Judge who finalized the decision)
//
// Compound unique index:
//   (reviewRound, team) → one judgment per team per round
// =============================================

const mongoose = require("mongoose");


// =============================================
// Main Judgment Schema
// =============================================
const judgmentSchema = new mongoose.Schema(
  {
    // ------------------------------------------
    // hackathon: Direct reference for fast scoped
    // queries ("all judgments for hackathon X")
    // without joining through reviewRound.
    //
    // Mirrors the same pattern used in AIReport —
    // avoids expensive multi-collection joins.
    // ------------------------------------------
    hackathon: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Hackathon",
      required: [true, "Hackathon is required"],
    },

    // ------------------------------------------
    // reviewRound: The evaluation stage this
    // judgment belongs to.
    //
    // Part of the compound unique index:
    //   (reviewRound + team) → one judgment per team per round.
    //
    // A team may have multiple judgments across
    // multiple rounds (Round 1, Semi-Final, Final),
    // but only one per round.
    // ------------------------------------------
    reviewRound: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ReviewRound",
      required: [true, "ReviewRound is required"],
    },

    // ------------------------------------------
    // team: The team being judged.
    //
    // Part of the compound unique index.
    // Stored directly (not derived from AIReport)
    // so the Judgment is self-contained — it
    // remains coherent even if the AIReport is
    // later regenerated or deleted.
    // ------------------------------------------
    team: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Team",
      required: [true, "Team is required"],
    },

    // ------------------------------------------
    // submission: The exact Submission evaluated.
    //
    // Stored for the audit trail — together with
    // aiReport and aiRecommendationAtDecision, this
    // allows a full reconstruction of what the
    // Judge saw and decided at any point in time.
    // ------------------------------------------
    submission: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Submission",
      required: [true, "Submission is required"],
    },

    // ------------------------------------------
    // aiReport: Reference to the AIReport that
    // informed this judgment.
    //
    // Optional because a judge may create a
    // judgment manually if:
    //   - AI evaluation failed (status: "failed")
    //   - The round is "live" type (no AI run)
    //   - The judge wants to decide without AI
    //
    // When present, aiReport._id is stored here.
    // The actual recommendation at decision time is
    // stored separately in aiRecommendationAtDecision
    // so regenerating the AI report doesn't silently
    // alter the audit trail.
    // ------------------------------------------
    aiReport: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "AIReport",
      default: null,
    },

    // ------------------------------------------
    // aiRecommendationAtDecision: The AI's
    // recommendation AT THE MOMENT the Judge made
    // their final decision.
    //
    // Why store this separately from AIReport?
    //
    //   Scenario:
    //     AI Report v1  → recommendation: "hold"
    //     Judge decides → "advance"
    //     Judge improves prompts and regenerates
    //     AI Report v2  → recommendation: "advance"
    //
    //   If we only compare against the CURRENT report:
    //     "Did judge override?" → No (AI now agrees)
    //     But at decision time, judge DID override! ❌
    //
    //   With aiRecommendationAtDecision stored:
    //     "Did judge override?" → Yes (was "hold", judge said "advance") ✅
    //     overridden = true, overrideReason = "..."  ✅
    //
    // This creates a proper, immutable audit trail.
    // Null if no AI report was available at decision time.
    // ------------------------------------------
    aiRecommendationAtDecision: {
      type: String,
      enum: ["advance", "hold", "eliminate", "needs_manual_review", "reject", null],
      default: null,
    },

    // ------------------------------------------
    // decision: The Judge's authoritative decision.
    //
    //   "advance"  → Team progresses to the next round
    //                (or wins if this is the final round)
    //
    //   "hold"     → Team is placed on hold.
    //                Judge wants more information,
    //                a tie-breaker, or deferred review.
    //                Team does not yet advance or exit.
    //
    //   "eliminate" → Team is eliminated.
    //                 They will not participate in
    //                 any further rounds of this hackathon.
    //
    // This decision supersedes the AI recommendation.
    // ------------------------------------------
    decision: {
      type: String,
      enum: ["advance", "hold", "eliminate"],
      required: [true, "Decision is required"],
    },

    // ------------------------------------------
    // notes: The Judge's written commentary on the
    // team's performance.
    //
    // Shown to teams after results are published.
    // This is the human explanation behind the decision —
    // not just a number, but a narrative.
    //
    // Examples:
    //   "Strong technical implementation and novel idea.
    //    The live demo was compelling. Advancing to finals."
    //
    //   "The GitHub repo was incomplete. The live demo
    //    failed at a critical moment. Eliminated."
    //
    // Optional but strongly encouraged for transparency.
    // ------------------------------------------
    notes: {
      type: String,
      trim: true,
      default: "",
    },

    // ------------------------------------------
    // overridden: Whether the Judge's decision
    // differs from the AI's recommendation.
    //
    // Set automatically by judgmentService when
    // the judgment is finalized:
    //   overridden = (decision !== aiRecommendationAtDecision)
    //             AND aiRecommendationAtDecision is not null
    //
    // Used for:
    //   - Analytics: "How often do judges override AI?"
    //   - Trust metrics: "Is the AI aligned with judges?"
    //   - Dashboard: highlight overridden judgments for review
    //   - Academic research: human vs AI decision patterns
    // ------------------------------------------
    overridden: {
      type: Boolean,
      default: false,
    },

    // ------------------------------------------
    // overrideReason: The Judge's written explanation
    // for why they disagreed with the AI recommendation.
    //
    // Required (by service validation) when:
    //   overridden === true
    //
    // This forces transparency — if a Judge overrides
    // the AI, they must explain why. This prevents
    // silent, unexplained overrides.
    //
    // Examples:
    //   "The AI scored innovation highly, but in the
    //    live Q&A, the team could not explain their
    //    core algorithm. The solution appears copied."
    //
    //   "AI recommended eliminate, but the live demo
    //    showed a working product that wasn't reflected
    //    in the GitHub repo description."
    //
    // Empty string when overridden === false.
    // ------------------------------------------
    overrideReason: {
      type: String,
      trim: true,
      default: "",
    },

    // ------------------------------------------
    // decisionConfidence: The Judge's self-reported
    // confidence level in their decision.
    //
    //   "high"   → Judge is certain. Clear-cut case.
    //              No further review needed.
    //
    //   "medium" → Judge is reasonably confident but
    //              acknowledges some ambiguity.
    //              Organizer may want to verify.
    //
    //   "low"    → Judge is uncertain. Borderline case.
    //              Needs organizer verification or
    //              a second judge's opinion before
    //              publishing results.
    //
    // Used by:
    //   - Organizer dashboard: surface low-confidence
    //     decisions for manual review before publishing
    //   - Analytics: "How often are judges uncertain?"
    //   - Results module: flag borderline advances for
    //     secondary verification before the next round
    // ------------------------------------------
    decisionConfidence: {
      type: String,
      enum: ["high", "medium", "low"],
      default: "high",
    },

    // ------------------------------------------
    // notes: The Judge's public evaluation comments.
    //
    // Shown to teams after results are published.
    // This is the human explanation behind the decision:
    // professional, constructive, and team-facing.
    //
    // Examples:
    //   "Strong technical implementation and novel idea.
    //    The live demo was compelling. Advancing to finals."
    //
    //   "The GitHub repo was incomplete. The live demo
    //    failed at a critical moment. Eliminated."
    //
    // Optional but encouraged for transparency.
    // ------------------------------------------
    notes: {
      type: String,
      trim: true,
      default: "",
    },

    // ------------------------------------------
    // internalComments: Private comments visible
    // ONLY to Judges and Organizers.
    // NEVER shown to teams or students.
    //
    // Used for internal deliberation:
    //   - Plagiarism concerns
    //   - Rule violations
    //   - Organizer verification requests
    //   - Judge disagreements needing discussion
    //   - Sensitive context not suitable for teams
    //
    // Examples:
    //   "Team B's codebase appears to be forked from
    //    an existing open-source project without attribution.
    //    Needs plagiarism check before finalizing."
    //
    //   "Student violated presentation time limit twice.
    //    Do not disclose to team — let organizer handle."
    //
    // Keeping this separate from `notes` ensures
    // the public-facing explanation remains clean,
    // while internal concerns are preserved for staff.
    // ------------------------------------------
    internalComments: {
      type: String,
      trim: true,
      default: "",
    },

    // ------------------------------------------
    // criterionScores & totalScore: Round-specific
    // rubric scoring breakdown by criterion.
    // ------------------------------------------
    criterionScores: [
      {
        criterionKey: { type: String, trim: true },
        criterionName: { type: String, trim: true },
        score: { type: Number, min: 0 },
        maxScore: { type: Number, min: 0 },
        feedback: { type: String, trim: true, default: "" },
      },
    ],

    totalScore: {
      type: Number,
      min: 0,
      default: null,
    },

    //
    //   "draft"     → Judge is reviewing the AI report
    //                 and composing the decision.
    //                 Can still be edited.
    //                 Not visible to teams yet.
    //
    //   "finalized" → Judge has locked the decision.
    //                 Immutable — cannot be edited
    //                 without an explicit admin override.
    //                 finalizedAt is recorded.
    //                 Results module reads only finalized judgments.
    //
    // Immutability after finalization preserves the
    // integrity of the evaluation process and prevents
    // retroactive score manipulation.
    // ------------------------------------------
    status: {
      type: String,
      enum: ["draft", "finalized"],
      default: "draft",
    },

    // ------------------------------------------
    // decidedBy: The Judge who finalized this judgment.
    //
    // Recorded when status transitions from
    // "draft" → "finalized".
    //
    // Used for:
    //   - Audit trail: "Judge X finalized this decision"
    //   - Multi-judge setups: attribute each decision
    //     to the specific judge who made it
    //   - Accountability: prevents anonymous decisions
    // ------------------------------------------
    decidedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    // ------------------------------------------
    // finalizedAt: Timestamp when status changed
    // from "draft" to "finalized".
    //
    // null until the judgment is locked.
    // Once set, it is never changed (immutability).
    // ------------------------------------------
    finalizedAt: {
      type: Date,
      default: null,
    },
  },

  // Mongoose auto-adds:
  //   createdAt → when the draft judgment was first created
  //   updatedAt → last modification (null after finalization)
  { timestamps: true }
);


// =============================================
// Compound Unique Index
// =============================================
// Ensures only ONE judgment exists per
// (team, reviewRound) combination.
//
// Why (reviewRound + team) not (hackathon + team)?
//   A team can appear in multiple rounds.
//   Each round has its own judgment.
//   Without this index: round-scoped queries
//   could match the wrong judgment.
//
// Examples:
//   Team A + Round 1 → ✅ Judgment created
//   Team A + Round 2 → ✅ Judgment created (different round)
//   Team A + Round 1 → ❌ Blocked (duplicate)
//   Team B + Round 1 → ✅ Judgment created (different team)
//
// Mirrors the same compound index pattern used
// in AIReport (reviewRound + team).
judgmentSchema.index({ reviewRound: 1, team: 1 }, { unique: true });


// Create and export the Judgment model.
// MongoDB collection will be named "judgments".
const Judgment = mongoose.model("Judgment", judgmentSchema);

module.exports = Judgment;
