// =============================================
//      HackHub AI — ReviewRound Model
// =============================================
// A ReviewRound defines one evaluation stage
// within a hackathon.
//
// A hackathon can have multiple rounds
// (e.g., Code Review → Presentation → Grand Final).
// The number of rounds is defined by:
//   hackathon.numberOfRounds
//
// Rounds are created by assigned Judges and
// evaluated by the AI engine per-criterion.
//
// Lifecycle:
//   "pending"   → Round created, not yet started
//   "active"    → Judge has activated this round;
//                 AI evaluation and judgment in progress
//   "completed" → Judge has finalized all decisions
//
// Relationships:
//   hackathon  → ref: Hackathon (parent container)
//   createdBy  → ref: User (the Judge who created this round)
//
// One hackathon has many ReviewRounds.
// Each ReviewRound has one compound unique index
// enforcing sequential round numbers per hackathon.
// =============================================

const mongoose = require("mongoose");

// =============================================
// Sub-schema: Evaluation Criterion
// =============================================
// Each ReviewRound has an array of these.
// One criterion = one dimension of evaluation.
//
// The AI engine iterates this array and
// produces one score per criterion in AIReport.
// The criterion is fully self-contained —
// no external references needed to evaluate it.
const evaluationCriterionSchema = new mongoose.Schema(
  {
    // ------------------------------------------
    // key: A stable machine-readable identifier.
    //
    // Used by AIReport and analytics to reference
    // a criterion without depending on its display
    // name (which could change wording).
    //
    // Examples: "innovation", "technical_depth",
    //           "presentation_quality", "feasibility"
    //
    // Must be unique within this round's criteria array.
    // Convention: lowercase_with_underscores.
    // ------------------------------------------
    key: {
      type: String,
      required: [true, "Criterion key is required"],
      trim: true,
    },

    // ------------------------------------------
    // name: Human-readable display label shown
    // to Judges and students on the dashboard.
    //
    // Examples: "Innovation", "Technical Depth",
    //           "Presentation Quality"
    // ------------------------------------------
    name: {
      type: String,
      required: [true, "Criterion name is required"],
      trim: true,
    },
    criterion: {
      type: String,
      trim: true,
      default: "",
    },
    scoringGuidance: {
      type: String,
      trim: true,
      default: "",
    },

    // ------------------------------------------
    // description: A longer explanation of what
    // this criterion measures and how it should
    // be interpreted by the AI and Judges.
    //
    // Example:
    //   "Evaluate the originality of the solution,
    //    how well it addresses an unsolved problem,
    //    and whether the approach is novel."
    // ------------------------------------------
    description: {
      type: String,
      trim: true,
      default: "",
    },

    // ------------------------------------------
    // aiPrompt: The exact instruction sent to the
    // AI evaluation engine when assessing this
    // criterion for a given team's submission.
    //
    // This prompt is injected into the AI call
    // alongside the team's submission content
    // (title, description, links).
    //
    // Example:
    //   "You are evaluating a hackathon project.
    //    On a scale of 0 to 20, score the innovation
    //    and originality of this solution. Consider
    //    whether the idea is novel, whether it
    //    addresses a real problem, and whether the
    //    approach is unique. Justify your score with
    //    specific observations from the submission."
    //
    // The Judge writes this prompt when creating
    // the round. The AI evaluation service (Module 8)
    // uses it verbatim — no hardcoding in the service.
    // ------------------------------------------
    aiPrompt: {
      type: String,
      trim: true,
      default: "",
    },

    category: {
      type: String,
      trim: true,
      default: "functional",
    },

    weight: {
      type: Number,
      default: 20,
      min: 0,
      max: 100,
    },

    evidenceExpected: {
      type: String,
      trim: true,
      default: "",
    },

    confidence: {
      type: Number,
      default: 0.85,
      min: 0,
      max: 1,
    },

    // ------------------------------------------
    // mandatory: Whether this criterion is required
    // to pass in order for a team to advance.
    //
    // true  → Team MUST meet passingScore on this
    //         criterion to be eligible to advance,
    //         regardless of their overall score.
    //
    // false → This criterion contributes to the
    //         overall score but a low score here
    //         alone does not eliminate the team.
    //
    // Example: "Working prototype" might be mandatory
    // while "Presentation quality" might not be.
    // ------------------------------------------
    mandatory: {
      type: Boolean,
      default: false,
    },

    // ------------------------------------------
    // maxScore: The maximum points available for
    // this criterion. The AI score will be between
    // 0 and maxScore (inclusive).
    //
    // The overall submission score is the SUM of
    // all criterion scores. So if a round has 3
    // criteria with maxScore [20, 30, 50], the
    // maximum total score is 100.
    //
    // Judge sets this when defining the round.
    // ------------------------------------------
    maxScore: {
      type: Number,
      required: [true, "Max score is required"],
      min: [1, "Max score must be at least 1"],
    },

    // ------------------------------------------
    // passingScore: The minimum score required on
    // THIS criterion to be considered passing.
    //
    // Only relevant when mandatory === true.
    // If mandatory is false, passingScore is ignored.
    //
    // Example:
    //   mandatory: true, maxScore: 20, passingScore: 10
    //   → Team must score at least 10/20 on this
    //     criterion, or they are eliminated regardless
    //     of their total score.
    // ------------------------------------------
    passingScore: {
      type: Number,
      default: 0,
      min: [0, "Passing score cannot be negative"],
    },
  },
  { _id: true } // Each criterion gets its own _id for reference
);


// =============================================
// Main ReviewRound Schema
// =============================================
const reviewRoundSchema = new mongoose.Schema(
  {
    // ------------------------------------------
    // hackathon: The hackathon this round belongs to.
    //
    // Used to:
    //   - Scope all queries to the correct event
    //   - Verify the judge is assigned to this hackathon
    //   - Update hackathon.currentReviewRound on activation
    //   - Increment hackathon.reviewRoundsCreated on creation
    // ------------------------------------------
    hackathon: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Hackathon",
      required: [true, "Hackathon is required"],
    },

    // ------------------------------------------
    // roundNumber: Sequential integer identifying
    // this round within its hackathon.
    //
    // Examples: 1, 2, 3
    // Assigned by reviewRoundService on creation:
    //   roundNumber = hackathon.reviewRoundsCreated + 1
    //
    // Protected by the compound unique index
    // (hackathon + roundNumber) — no duplicates.
    // ------------------------------------------
    roundNumber: {
      type: Number,
      required: [true, "Round number is required"],
    },

    // ------------------------------------------
    // reviewOrder: The display/execution order of
    // this round on dashboards and reports.
    //
    // Initialized to the same value as roundNumber
    // on creation. Kept as a separate field so:
    //   - A bonus round can be inserted between
    //     existing rounds without renumbering them.
    //   - Display order can be changed independently
    //     of the sequential round ID.
    //   - Analytics and dashboards sort by reviewOrder
    //     instead of roundNumber for flexibility.
    //
    // Example of why this matters:
    //   Round 1: reviewOrder=1 (Code Review)
    //   Round 2: reviewOrder=2 (Presentation)
    //   Bonus:   reviewOrder=3 (inserted later)
    //   Round 3: reviewOrder=4 (Grand Final)
    //   → Bonus round slots in without renumbering
    //     Round 3 to Round 4.
    // ------------------------------------------
    reviewOrder: {
      type: Number,
      required: [true, "Review order is required"],
    },

    // ------------------------------------------
    // title: Human-readable display name.
    //
    // Examples:
    //   "Round 1 — Code Review"
    //   "Semi Final — Presentation"
    //   "Grand Final"
    //
    // Set by the Judge when creating the round.
    // Shown on team dashboards and result reports.
    // ------------------------------------------
    title: {
      type: String,
      required: [true, "Round title is required"],
      trim: true,
    },

    // ------------------------------------------
    // roundType: The nature of this evaluation stage.
    //
    //   "code"         → AI reviews code quality,
    //                    architecture, and functionality
    //                    using githubLink.
    //
    //   "demo"         → AI and Judge evaluate a
    //                    live or recorded demonstration
    //                    using videoLink or demoLink.
    //
    //   "presentation" → AI and Judge evaluate slides
    //                    and delivery using presentationLink.
    //
    //   "final"        → Combined final evaluation.
    //                    Judge considers all criteria
    //                    holistically to determine winners.
    //
    // Used by aiEvaluationService to know which
    // submission link to focus on when evaluating.
    // ------------------------------------------
    roundType: {
      type: String,
      enum: ["preliminary", "code", "demo", "presentation", "final"],
      required: [true, "Round type is required"],
    },

    // ------------------------------------------
    // submissionType: What content the AI engine
    // should read/evaluate from the Submission model.
    //
    //   "github"       → Evaluate githubLink
    //   "video"        → Evaluate videoLink
    //   "presentation" → Evaluate presentationLink
    //   "live"         → Live session (AI can only
    //                    evaluate description/docs)
    //
    // The aiEvaluationService reads this field to
    // know which submission link to include in the
    // AI prompt, keeping evaluation contextual.
    // ------------------------------------------
    // ------------------------------------------
    // evaluatorType: Evaluator responsible for this round
    //   "judge"  → Human judge panel evaluates submissions
    //   "ai"     → Automated AI evaluation engine
    //   "hybrid" → Both AI and Human judges contribute
    // ------------------------------------------
    evaluatorType: {
      type: String,
      enum: ["judge", "ai", "hybrid"],
      default: "judge",
    },

    // ------------------------------------------
    // roundMode: Delivery mode for this specific round
    //   "online"  → Submissions and automated AI evaluation occur online
    //   "offline" → Conducted at physical venue with manual judge evaluation
    // ------------------------------------------
    roundMode: {
      type: String,
      enum: ["online", "offline"],
      default: "online",
    },

    // Optional venue details specific to this offline round
    venueDetails: {
      type: String,
      trim: true,
      default: "",
    },

    submissionType: {
      type: String,
      enum: ["github", "video", "presentation", "live", "document", "zip", "text", "demo"],
      required: [true, "Submission type is required"],
    },

    // ------------------------------------------
    // evaluationCriteria: The array of criteria
    // used to evaluate each team in this round.
    //
    // Each criterion is a self-contained object with:
    //   key          → machine ID ("innovation")
    //   name         → display label ("Innovation")
    //   description  → what it measures
    //   aiPrompt     → exact instruction for AI engine
    //   mandatory    → must pass to advance?
    //   maxScore     → max points (0 to maxScore)
    //   passingScore → min to pass if mandatory
    //
    // The AI evaluation service iterates this array
    // and generates one AIReport criterion score per
    // entry — no hardcoding in the service layer.
    //
    // Must have at least one criterion.
    // ------------------------------------------
    evaluationCriteria: {
      type: [evaluationCriterionSchema],
      validate: {
        validator: (criteria) => criteria.length > 0,
        message: "At least one evaluation criterion is required",
      },
    },

    // ------------------------------------------
    // status: Lifecycle state of this round.
    //
    //   "pending"   → Created by Judge, not yet activated.
    //                 Teams and Organizer can see it exists
    //                 but AI evaluation has not started.
    //
    //   "active"    → Judge has activated this round.
    //                 - hackathon.currentReviewRound is set
    //                   to this round's _id
    //                 - AI evaluation can be triggered
    //                 - Judge can review AI reports and
    //                   submit decisions (advance/eliminate)
    //                 - activatedAt timestamp is recorded
    //
    //   "completed" → Judge has finalized all decisions
    //                 for this round.
    //                 - hackathon.currentReviewRound is
    //                   cleared (set to null)
    //                 - completedAt timestamp is recorded
    //                 - The next round can now be activated
    // ------------------------------------------
    status: {
      type: String,
      enum: ["upcoming", "active", "paused", "completed", "cancelled", "pending"],
      default: "upcoming",
    },

    submissionStatus: {
      type: String,
      enum: ["open", "closed"],
      default: "closed",
    },

    scheduleState: {
      type: String,
      enum: ["draft", "scheduled", "open", "closed"],
      default: "draft",
    },

    lifecycleState: {
      type: String,
      enum: [
        "draft",
        "scheduled",
        "open",
        "closed",
        "evaluating",
        "qualification_pending",
        "results_published",
        "completed",
        "blocked",
      ],
      default: "draft",
    },

    blockedReason: {
      type: String,
      default: "",
    },

    autoOpenOnSchedule: {
      type: Boolean,
      default: false,
    },

    manualOpenOverride: {
      type: Boolean,
      default: false,
    },

    manualClosedOverride: {
      type: Boolean,
      default: false,
    },

    isPublished: {
      type: Boolean,
      default: false,
    },

    purpose: {
      type: String,
      trim: true,
      default: "",
    },

    description: {
      type: String,
      trim: true,
      default: "",
    },

    startAt: {
      type: Date,
      default: null,
    },

    endAt: {
      type: Date,
      default: null,
    },

    deadline: {
      type: Date,
      default: null,
    },

    durationHours: {
      type: Number,
      default: 48,
    },

    durationMinutes: {
      type: Number,
      default: 2880,
    },

    timezone: {
      type: String,
      default: "Asia/Kolkata",
    },

    startDate: {
      type: String,
      default: "",
    },

    startTime: {
      type: String,
      default: "",
    },

    endDate: {
      type: String,
      default: "",
    },

    endTime: {
      type: String,
      default: "",
    },

    evaluationStartAt: {
      type: Date,
      default: null,
    },

    evaluationEndAt: {
      type: Date,
      default: null,
    },

    resultsAnnouncementAt: {
      type: Date,
      default: null,
    },

    evaluationStartDate: {
      type: String,
      default: "",
    },

    evaluationStartTime: {
      type: String,
      default: "",
    },

    evaluationEndDate: {
      type: String,
      default: "",
    },

    evaluationEndTime: {
      type: String,
      default: "",
    },

    resultsAnnouncementDate: {
      type: String,
      default: "",
    },

    resultsAnnouncementTime: {
      type: String,
      default: "",
    },

    evaluationStartedAt: {
      type: Date,
      default: null,
    },

    evaluationCompletedAt: {
      type: Date,
      default: null,
    },

    qualificationCompleted: {
      type: Boolean,
      default: false,
    },

    qualificationCompletedAt: {
      type: Date,
      default: null,
    },

    resultsPublished: {
      type: Boolean,
      default: false,
    },

    resultsPublicationStatus: {
      type: String,
      enum: ["not_ready", "preparing", "awaiting_approval", "published", "completed"],
      default: "not_ready",
    },

    resultsPublishedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    resultsPublishedAt: {
      type: Date,
      default: null,
    },

    submissionRequirements: {
      github: { type: Boolean, default: true },
      demo: { type: Boolean, default: false },
      video: { type: Boolean, default: false },
      presentation: { type: Boolean, default: false },
      description: { type: Boolean, default: true },
      instructions: { type: String, default: "" },
    },

    aiPolicy: {
      type: String,
      enum: ["disabled", "optional", "required"],
      default: "required",
    },

    requiresExecution: {
      type: Boolean,
      default: false,
    },

    humanReviewPolicy: {
      type: String,
      enum: ["disabled", "optional", "required"],
      default: "optional",
    },

    advancementPolicy: {
      type: String,
      enum: [
        "ai_recommendation",
        "manual_selection",
        "ai_recommendation_organizer_approval",
        "human_decision",
      ],
      default: "ai_recommendation_organizer_approval",
    },

    finalistCount: {
      type: Number,
      default: 10,
      min: 1,
    },

    shortlistQuotaPerJudge: {
      type: Number,
      default: 3,
      min: 1,
    },

    validationMode: {
      type: String,
      enum: ["evaluate_all", "fail_fast"],
      default: "evaluate_all",
    },

    resubmissionPolicy: {
      allowResubmission: { type: Boolean, default: true },
      maxAttempts: { type: Number, default: 3 },
    },

    judgeVisibility: {
      showAiScreening: { type: Boolean, default: true },
      showOriginality: { type: Boolean, default: true },
      showPlagiarism: { type: Boolean, default: true },
      showAiConfidence: { type: Boolean, default: true },
      showAiRecommendation: { type: Boolean, default: true },
    },

    criteriaApproved: {
      type: Boolean,
      default: false,
    },

    problemStatement: {
      type: String,
      default: "",
    },

    problemRequirements: {
      type: Array,
      default: [],
    },


    // ------------------------------------------
    // testCases: Organizer-defined pass/fail checks
    // for this round (spec Part K: "Test-Case Based
    // Evaluation"). Each judge records a per-team
    // result for every test case via EvaluationScore
    // (see models/EvaluationScore.js) — the number of
    // test cases is entirely organizer-configured, never
    // hardcoded.
    // ------------------------------------------
    testCases: {
      type: [
        new mongoose.Schema(
          {
            title: { type: String, required: true, trim: true },
            expectedResult: { type: String, trim: true, default: "" },
          },
          { _id: true }
        ),
      ],
      default: [],
    },

    // ------------------------------------------
    // assignedJudges: Which judges evaluate THIS
    // specific round (spec Part H "Assign Judges").
    // Narrower than hackathon.assignedJudges — a
    // hackathon may have five judges assigned overall,
    // but only two of them assigned to Round 1.
    //
    // Every entry here MUST also appear in
    // hackathon.assignedJudges — validated by
    // reviewRoundService on creation. Empty array means
    // "every hackathon-assigned judge may evaluate this
    // round" (backward-compatible default).
    // ------------------------------------------
    assignedJudges: {
      type: [
        {
          type: mongoose.Schema.Types.ObjectId,
          ref: "User",
        },
      ],
      default: [],
    },

    // ------------------------------------------
    // humanWeightPercent / aiWeightPercent: How much
    // AI scoring counts toward this round's final
    // result vs human judges (spec Part M: "AI is an
    // assistant. AI must NOT replace judges... Weights
    // must NOT be hardcoded").
    //
    // Must sum to 100 (validated in reviewRoundService).
    // Defaults to 100% human / 0% AI, preserving the
    // original "AI is advisory only, judge decides"
    // behavior for any round that doesn't configure this.
    // ------------------------------------------
    humanWeightPercent: {
      type: Number,
      default: 100,
      min: 0,
      max: 100,
    },
    aiWeightPercent: {
      type: Number,
      default: 0,
      min: 0,
      max: 100,
    },

    // ------------------------------------------
    // varianceThreshold: How much disagreement between
    // judges' total scores for the same team is
    // tolerable before the organizer's dashboard flags
    // it "High Variance — Organizer Review Recommended"
    // (spec Part L). Expressed as a standard deviation
    // in raw score points, on the same scale as the sum
    // of this round's criterion maxScores.
    //
    // NOT used to automatically penalize the team — it's
    // purely a flag for the organizer to look closer.
    // ------------------------------------------
    varianceThreshold: {
      type: Number,
      default: 15,
      min: 0,
    },

    // ------------------------------------------
    // createdBy: The Judge who created this round.
    //
    // Only assigned Judges can create rounds.
    // Used for:
    //   - Audit trail ("Judge X created Round 2")
    //   - Access control — in multi-judge setups,
    //     only the creating judge or any assigned
    //     judge can manage this round
    // ------------------------------------------
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: [true, "createdBy (Judge) is required"],
    },

    // ------------------------------------------
    // activatedAt: Timestamp when this round's
    // status changed from "pending" to "active".
    //
    // Recorded by reviewRoundService on activation.
    // null until the round is activated.
    // ------------------------------------------
    activatedAt: {
      type: Date,
      default: null,
    },

    // ------------------------------------------
    // completedAt: Timestamp when this round's
    // status changed from "active" to "completed".
    //
    // Recorded by reviewRoundService on completion.
    // null until the round is finalized.
    // ------------------------------------------
    completedAt: {
      type: Date,
      default: null,
    },

    // ------------------------------------------
    // roundStartEmailSent: Tracks whether start notifications
    // were dispatched to participants/judges/organizers
    // ------------------------------------------
    roundStartEmailSent: {
      type: Boolean,
      default: false,
    },

    roundStartEmailSentAt: {
      type: Date,
      default: null,
    },

    // ------------------------------------------
    // deadlineReminderSent: Tracks whether the 10-minute
    // pre-deadline in-app reminder was triggered
    // ------------------------------------------
    deadlineReminderSent: {
      type: Boolean,
      default: false,
    },

    deadlineReminderSentAt: {
      type: Date,
      default: null,
    },

    // Stores the exact deadline timestamp for which the reminder was processed
    scoringScale: {
      type: Number,
      default: 10,
      min: 5,
      max: 100,
    },

    evaluationDomain: {
      type: String,
      trim: true,
      default: "Full-stack Development",
    },

    rubricVersion: {
      type: String,
      trim: true,
      default: "rubric-v1.0",
    },
    criteriaApprovedAt: {
      type: Date,
      default: null,
    },

    roundVisibility: {
      type: String,
      enum: ["public_participants", "qualified_only", "hidden"],
      default: "public_participants",
    },

    mentorshipEnabled: {
      type: Boolean,
      default: true,
    },

    exceptionRules: {
      maxAgentSpread: { type: Number, default: 25 },
      minConfidenceThreshold: { type: Number, default: 0.6 },
      minEvidenceCoverage: { type: Number, default: 0.4 },
      flagExtractionFailure: { type: Boolean, default: true },
      flagMissingInfo: { type: Boolean, default: true },
      flagSuspectedDuplicate: { type: Boolean, default: true },
    },

    deadlineReminderLastDeadline: {
      type: Date,
      default: null,
    },

    roundClosedNotifiedAt: {
      type: Date,
      default: null,
    },

    evaluationStartedNotifiedAt: {
      type: Date,
      default: null,
    },

    evaluationCompletedNotifiedAt: {
      type: Date,
      default: null,
    },

    resultsPublishedNotifiedAt: {
      type: Date,
      default: null,
    },

    nextRoundAvailableNotifiedAt: {
      type: Date,
      default: null,
    },
  },

  // Mongoose auto-adds:
  //   createdAt → when the round document was created
  //   updatedAt → when it was last modified
  { timestamps: true }
);


// =============================================
// Compound Unique Index
// =============================================
// Ensures no two rounds can share the same
// roundNumber within the same hackathon.
//
// Examples:
//   hackathon A, roundNumber 1 → ✅ Allowed
//   hackathon A, roundNumber 2 → ✅ Allowed
//   hackathon A, roundNumber 1 → ❌ Blocked (duplicate)
//   hackathon B, roundNumber 1 → ✅ Allowed (different hackathon)
//
// The reviewRoundService uses this combined with
// reviewRoundsCreated to assign sequential numbers
// safely.
reviewRoundSchema.index({ hackathon: 1, roundNumber: 1 }, { unique: true });


// Create and export the ReviewRound model.
// MongoDB collection will be named "reviewrounds".
const ReviewRound = mongoose.model("ReviewRound", reviewRoundSchema);

module.exports = ReviewRound;
