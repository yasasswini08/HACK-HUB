// =============================================
//      HackHub AI — AIReport Model
// =============================================
// This file defines the schema for an AI-generated
// evaluation report for ONE team's submission in
// ONE review round.
//
// Key design decisions:
//   - One AIReport per (team, reviewRound) pair
//     (enforced by compound unique index)
//   - Each criterion is scored independently and
//     traceable back to its ReviewRound criterion key
//   - Evaluation metadata (provider, model, version)
//     is stored so reports can be compared across
//     different AI providers or prompt versions
//   - AIReport is READ-ONLY from outside — only
//     aiEvaluationService writes to it
//   - Scores and feedback are NEVER stored in
//     Submission — clean separation of concerns
//
// Relationships:
//   hackathon   → ref: Hackathon   (event container)
//   reviewRound → ref: ReviewRound (which round)
//   team        → ref: Team        (which team)
//   submission  → ref: Submission  (what was evaluated)
//
// Lifecycle:
//   "pending"   → Report document created, AI call not yet complete
//   "completed" → AI evaluation finished, all scores stored
//   "failed"    → AI call failed (after retries), needs manual review
//
// One AIReport per team per round — not per submission
// This is intentional because:
//   - Submission content is immutable after "submitted"
//   - If we regenerate the AI report (e.g., after a
//     prompt update), we update the SAME document
//     rather than creating a duplicate
// =============================================

const mongoose = require("mongoose");

// =============================================
// Sub-schema: Criterion Score
// =============================================
// Each AIReport stores one CriterionScore per
// evaluation criterion defined in the ReviewRound.
//
// The aiEvaluationService iterates over
// reviewRound.evaluationCriteria[] and produces
// one CriterionScore entry per criterion.
//
// The `key` field links back to the criterion
// in ReviewRound.evaluationCriteria[].key —
// allowing dashboards and analytics to reference
// criteria consistently without depending on
// display names (which may change wording).
const criterionScoreSchema = new mongoose.Schema(
  {
    // ------------------------------------------
    // key: Stable machine-readable ID that matches
    // the corresponding criterion in:
    //   reviewRound.evaluationCriteria[n].key
    //
    // Examples: "innovation", "technical_depth",
    //           "feasibility", "presentation_quality"
    //
    // Used by:
    //   - Judges: "Show me the AI score for 'innovation'"
    //   - Analytics: "Average innovation score across all teams"
    //   - Dashboards: Display per-criterion breakdowns
    //   - Judgment module: Compare scores per criterion
    // ------------------------------------------
    key: {
      type: String,
      required: [true, "Criterion key is required"],
      trim: true,
    },
    name: {
      type: String,
      trim: true,
      default: "",
    },
    mandatory: {
      type: Boolean,
      default: false,
    },
    passingScore: {
      type: Number,
      default: 0,
      min: [0, "Passing score cannot be negative"],
    },

    // ------------------------------------------
    // score: The AI-generated numeric score for
    // this specific criterion.
    //
    // Range: 0 to maxScore (inclusive).
    // The aiEvaluationService parses the AI response
    // and validates that score <= maxScore before
    // saving. If the AI returns an out-of-range value,
    // the service clamps or flags it.
    // ------------------------------------------
    score: {
      type: Number,
      required: false,
      default: null,
      min: [0, "Score cannot be negative"],
    },
    verified: {
      type: Boolean,
      default: true,
    },
    evaluationBasis: {
      type: String,
      trim: true,
      default: "",
    },
    evidenceSource: {
      type: String,
      trim: true,
      default: "ai_agent",
    },

    // ------------------------------------------
    // maxScore: The maximum possible score for this
    // criterion. Copied from:
    //   reviewRound.evaluationCriteria[n].maxScore
    //
    // Stored here so the report is self-contained —
    // even if the ReviewRound's criteria are updated
    // later, this report still shows the correct
    // maximum that was applicable at evaluation time.
    //
    // This also enables percentage calculations:
    //   score / maxScore = performance ratio
    // ------------------------------------------
    maxScore: {
      type: Number,
      required: [true, "Max score is required"],
      min: [0, "Max score cannot be negative"],
    },

    // ------------------------------------------
    // feedback: The AI's textual explanation for
    // the score assigned to this criterion.
    //
    // Example for "innovation" with score 16/20:
    //   "The team's approach of using real-time
    //    satellite imagery for carbon tracking is
    //    novel. However, the core ML model is
    //    based on an existing ResNet architecture
    //    without significant customisation."
    //
    // This is what Judges read when reviewing the
    // AI evaluation — it provides justification
    // and context beyond just a number.
    // ------------------------------------------
    feedback: {
      type: String,
      trim: true,
      default: "",
    },

    // ------------------------------------------
    // confidence: The AI's self-reported confidence
    // level for this criterion's score.
    //
    // Range: 0.0 to 1.0
    //   1.0 → AI is very certain about this score
    //   0.5 → AI is uncertain, score may be unreliable
    //   0.0 → AI could not evaluate this criterion
    //
    // Low confidence (e.g., < 0.5) can automatically
    // trigger "needs_manual_review" in the
    // recommendation logic inside aiEvaluationService.
    //
    // Judges can sort by confidence to focus their
    // manual review time on uncertain evaluations.
    // ------------------------------------------
    confidence: {
      type: Number,
      default: 1.0,
      min: [0.0, "Confidence cannot be below 0"],
      max: [1.0, "Confidence cannot exceed 1"],
    },
    evidence: {
      type: Array,
      default: [],
    },
    evidenceType: {
      type: String,
      default: "OBSERVED",
      set: (v) => (typeof v === "string" ? v.toUpperCase() : v),
    },
    strengths: { type: [String], default: [] },
    concerns: { type: [String], default: [] },
    missingRequirements: { type: [String], default: [] },
    deductionReasons: { type: [String], default: [] },
    relevanceClassification: { type: String, trim: true, default: "" },
  },
  { _id: true } // Each criterion score has its own _id
);


// =============================================
// Main AIReport Schema
// =============================================
const aiReportSchema = new mongoose.Schema(
  {
    // ------------------------------------------
    // hackathon: The hackathon this report is for.
    //
    // Stored directly (not derived from reviewRound)
    // to enable fast hackathon-scoped queries like:
    //   "Get all AI reports for hackathon X"
    // without joining through reviewRound every time.
    // ------------------------------------------
    hackathon: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Hackathon",
      required: [true, "Hackathon is required"],
    },

    // ------------------------------------------
    // reviewRound: Which evaluation round this
    // report belongs to.
    //
    // Links to the round's evaluationCriteria[] so
    // the scores can be contextualised against the
    // specific rubric used for this round.
    //
    // Part of the compound unique index:
    //   (reviewRound + team) must be unique.
    // ------------------------------------------
    reviewRound: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ReviewRound",
      required: [true, "ReviewRound is required"],
    },

    // ------------------------------------------
    // team: The team whose submission was evaluated.
    //
    // Part of the compound unique index.
    // One team has exactly one AI report per round.
    // If the report is regenerated, the same document
    // is updated — not replaced with a new one.
    // ------------------------------------------
    team: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Team",
      required: [true, "Team is required"],
    },

    // ------------------------------------------
    // submission: The exact Submission document that
    // was evaluated by the AI engine.
    //
    // Stored as a direct reference so:
    //   - We can verify what content the AI saw
    //   - Dispute resolution: "The AI evaluated this
    //     exact submission at this exact version"
    //   - Future: if submission versioning is tracked,
    //     we can detect if the team changed their
    //     project after AI evaluation
    // ------------------------------------------
    submission: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Submission",
      required: [true, "Submission is required"],
    },

    // ------------------------------------------
    // criterionScores: One score entry per criterion
    // from the ReviewRound's evaluationCriteria[].
    //
    // The aiEvaluationService iterates the criteria
    // array and produces one CriterionScore per entry.
    //
    // Each entry contains:
    //   key       → links to criterion definition
    //   score     → 0 to maxScore
    //   maxScore  → copied from criterion at eval time
    //   feedback  → AI explanation
    //   confidence → AI certainty (0.0 to 1.0)
    //
    // Judges read these to understand HOW the AI
    // reached the overall score — not just WHAT.
    // ------------------------------------------
    criterionScores: {
      type: [criterionScoreSchema],
      default: [],
    },

    // ------------------------------------------
    // totalScore: Sum of all criterionScores[].score.
    //
    // Computed and stored by aiEvaluationService
    // after all criterion scores are generated.
    //
    // Used for:
    //   - Leaderboard ranking (higher = better)
    //   - Threshold checks (advance/eliminate decisions)
    //   - Dashboard display: "Team Score: 68 / 100"
    //
    // Default 0 — updated when status → "completed".
    // ------------------------------------------
    totalScore: {
      type: Number,
      default: null,
      min: [0, "Total score cannot be negative"],
    },

    // ------------------------------------------
    // overallFeedback: A holistic AI-generated
    // narrative summary of the team's submission.
    //
    // Generated after all criterion scores, this
    // is a 2–5 paragraph executive summary:
    //   - What the project does well
    //   - Key weaknesses
    //   - Notable observations
    //
    // This is what Judges read FIRST before diving
    // into individual criterion scores.
    // ------------------------------------------
    overallFeedback: {
      type: String,
      trim: true,
      default: "",
    },

    // ------------------------------------------
    // recommendation: The AI's overall verdict for
    // this team in this round.
    //
    //   "advance"             → Clear performer.
    //                           Scores above all passing
    //                           thresholds. Recommended
    //                           to proceed to next round.
    //
    //   "hold"                → Borderline case.
    //                           Scores close to thresholds.
    //                           AI is confident but result
    //                           is not decisive.
    //                           Judge should review before
    //                           making a final decision.
    //
    //   "eliminate"           → Clearly did not meet the
    //                           minimum standards for this
    //                           round. Below mandatory
    //                           passing scores.
    //
    //   "needs_manual_review" → AI could not make a
    //                           confident determination.
    //                           Low confidence scores,
    //                           missing submission content,
    //                           or ambiguous results.
    //                           Judge must decide manually.
    //
    // Derived by aiEvaluationService based on:
    //   - mandatory criteria passing scores
    //   - total score vs thresholds
    //   - minimum confidence across all criteria
    // ------------------------------------------
    recommendation: {
      type: String,
      enum: ["advance", "hold", "eliminate", "needs_manual_review", "partial_review", "reject"],
      default: "needs_manual_review",
      set: (v) => {
        if (!v) return "needs_manual_review";
        const lower = String(v).toLowerCase().trim();
        if (lower === "reject" || lower === "fail" || lower === "at_risk") return "eliminate";
        if (lower === "needs_improvement") return "hold";
        if (lower === "needs_review") return "needs_manual_review";
        return lower;
      },
    },

    recommendationReason: {
      type: String,
      trim: true,
      default: "",
    },

    validationModeUsed: {
      type: String,
      enum: ["evaluate_all", "fail_fast"],
      default: "evaluate_all",
    },

    failedCriterion: {
      type: String,
      default: null,
    },

    failureCode: {
      type: String,
      default: null,
    },

    recoverable: {
      type: Boolean,
      default: null,
    },

    failureReason: {
      type: String,
      default: null,
    },

    howToFix: {
      type: String,
      default: null,
    },

    conflicts: {
      type: [String],
      default: [],
    },

    overallConfidence: {
      type: Number,
      default: 0.85,
    },

    // ------------------------------------------
    // status: The generation state of this report.
    //
    //   "pending"   → Report document created.
    //                 AI evaluation job started
    //                 (or queued for async processing).
    //                 criterionScores is empty.
    //
    //   "completed" → All criterion scores generated.
    //                 totalScore computed.
    //                 overallFeedback written.
    //                 recommendation set.
    //                 generatedAt recorded.
    //
    //   "failed"    → AI API call failed after all
    //                 retries (retryCount exhausted).
    //                 Report is incomplete.
    //                 Triggers "needs_manual_review".
    //                 Judge must evaluate manually.
    // ------------------------------------------
    status: {
      type: String,
      enum: ["pending", "completed", "partial", "failed"],
      default: "pending",
    },

    // ------------------------------------------
    // provider: The AI service provider used to
    // generate this report.
    //
    // Examples: "Google Gemini", "OpenAI", "Anthropic",
    //           "Mistral", "Local LLM"
    //
    // Stored so:
    //   - Future comparison: "Did switching providers
    //     change evaluation patterns?"
    //   - Debugging: "Which reports used the old provider?"
    //   - Analytics: provider-level performance insights
    // ------------------------------------------
    provider: {
      type: String,
      trim: true,
      default: "",
    },

    // ------------------------------------------
    // modelName: The exact AI model version used.
    //
    // Examples: "gemini-2.5-pro", "gpt-5",
    //           "claude-sonnet-4", "llama-3.1-70b"
    //
    // Stored so:
    //   - Historical comparison: "Reports from model A
    //     vs model B on the same hackathon"
    //   - Reproducibility: regenerate with same model
    //   - Debugging: identify if a specific model
    //     version produced biased or incorrect scores
    // ------------------------------------------
    modelName: {
      type: String,
      trim: true,
      default: "",
    },

    // ------------------------------------------
    // promptVersion: The version tag of the prompt
    // template used to generate evaluation prompts.
    //
    // Examples: "v1", "v2", "v2.1-improved-feedback"
    //
    // Stored so:
    //   - If prompts are improved (v1 → v2), old
    //     reports retain their original version tag
    //   - Admins can identify and regenerate reports
    //     that used outdated prompt templates
    //   - A/B comparison: did prompt v2 produce
    //     more consistent recommendations than v1?
    // ------------------------------------------
    promptVersion: {
      type: String,
      trim: true,
      default: "v1",
    },

    // ------------------------------------------
    // generationTimeMs: The total time taken (in
    // milliseconds) for the AI to generate all
    // criterion scores and the overall feedback.
    //
    // Examples: 3200, 8421, 15000
    //
    // Useful for:
    //   - Performance monitoring: "Average eval time per team"
    //   - SLA checking: flag slow evaluations
    //   - Demonstrating system efficiency in the
    //     project presentation
    //
    // Recorded by aiEvaluationService as:
    //   const start = Date.now();
    //   ... AI calls ...
    //   generationTimeMs = Date.now() - start;
    // ------------------------------------------
    generationTimeMs: {
      type: Number,
      default: 0,
      min: [0, "Generation time cannot be negative"],
    },

    // ------------------------------------------
    // retryCount: Number of times the AI evaluation
    // was retried after a transient failure.
    //
    // The aiEvaluationService retries on:
    //   - Network timeouts
    //   - AI API rate limits (429)
    //   - Malformed AI responses (parse errors)
    //
    // After a maximum retry threshold (e.g., 3),
    // the service sets status → "failed".
    //
    // Stored for:
    //   - Debugging: "This report failed after 3 retries"
    //   - Analytics: identify unreliable API windows
    //   - Admin dashboards: show retry distribution
    // ------------------------------------------
    retryCount: {
      type: Number,
      default: 0,
      min: [0, "Retry count cannot be negative"],
    },

    // ------------------------------------------
    // evaluationPrompt: The EXACT final prompt that
    // was sent to the AI provider to generate this
    // report.
    //
    // This is the fully assembled prompt AFTER
    // combining all components:
    //   - System instruction (role, format rules)
    //   - Submission content (title, description, links)
    //   - Criterion instruction (criterion.aiPrompt)
    //   - Output format instruction (JSON schema)
    //
    // Example:
    //   "You are an expert hackathon evaluator.
    //    Project GitHub: https://github.com/team/eco
    //    Project Description: EcoTrack uses ML...
    //    Criterion: Innovation (0-20)
    //    Evaluate the originality of this solution.
    //    Return JSON: { score, feedback, confidence }"
    //
    // Why store this?
    //   - Reproducibility: run the same prompt again
    //     to verify the AI would produce the same score
    //   - Explainability: Judges can see EXACTLY what
    //     context the AI had when scoring
    //   - Debugging: identify if a bad score came from
    //     a bad prompt or a bad AI response
    //   - Audit: prove the AI was given correct info
    // ------------------------------------------
    evaluationPrompt: {
      type: String,
      default: "",
    },

    // ------------------------------------------
    // providerResponseId: The unique ID returned by
    // the AI provider API for this specific request.
    //
    // Examples:
    //   OpenAI: "chatcmpl-9xKjL2mNpQ7..."
    //   Google Gemini: "generateContent/abc123..."
    //   Anthropic: "msg_01XgL7..."
    //
    // Why store this?
    //   - Debugging: "Report has unexpected score"
    //     → look up exact API call in provider logs
    //   - Tracing: end-to-end request tracking
    //     from our system to provider and back
    //   - Support requests: share with provider to
    //     identify server-side issues
    //   - Audit: confirm the AI call was made and
    //     what was returned
    //
    // Empty string if provider does not return an ID
    // or if the report was generated via local LLM.
    // ------------------------------------------
    providerResponseId: {
      type: String,
      default: "",
    },

    conflicts: {
      type: Array,
      default: [],
    },
    failedCriterion: {
      type: String,
      default: null,
    },
    failureReason: {
      type: String,
      default: null,
    },
    howToFix: {
      type: String,
      default: null,
    },
    validationModeUsed: {
      type: String,
      default: "evaluate_all",
    },
    // ------------------------------------------
    // Autonomous AI Verification Report Schema (Part 9)
    // ------------------------------------------
    evaluationTarget: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    executiveSummary: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    requirementsMatrix: {
      type: [mongoose.Schema.Types.Mixed],
      default: [],
    },
    buildAndExecution: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    algorithmAndModel: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    originality: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    findings: {
      type: [mongoose.Schema.Types.Mixed],
      default: [],
    },
    reproducibility: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    limitations: {
      type: [String],
      default: [],
    },

    // ------------------------------------------
    // multiAgentReport: Stores the full multi-agent
    // evaluation data when the new pipeline is used.
    // Contains per-agent sections (Problem Understanding,
    // Model & Code, UI & Prototype), shared originality
    // analysis, test run results, and consolidated
    // scoring details.
    //
    // null/empty when using the legacy single-agent pipeline.
    // ------------------------------------------
    multiAgentReport: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },

    // ------------------------------------------
    // Round 1 8-Agent Idea Evaluation Extensions
    // ------------------------------------------
    domain: {
      type: String,
      trim: true,
      default: "Full-stack Development",
    },
    rubricVersion: {
      type: String,
      trim: true,
      default: "rubric-v1.0",
    },
    modelVersion: {
      type: String,
      trim: true,
      default: "",
    },
    agentOutputs: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    confidenceBreakdown: {
      extractionQuality: { type: Number, default: 0 },
      evidenceCoverage: { type: Number, default: 0 },
      agentAgreement: { type: Number, default: 0 },
      informationCompleteness: { type: Number, default: 0 },
      outputValidation: { type: Number, default: 0 },
      finalConfidence: { type: Number, default: 0 },
    },
    agentDisagreementScore: {
      type: Number,
      default: 0,
    },
    missingInformation: {
      type: [String],
      default: [],
    },
    improvementSuggestions: {
      type: [String],
      default: [],
    },
    exceptionFlags: {
      type: [String],
      default: [],
    },
    assignedProblemSnapshot: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    sevenRequirements: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    presentationCompleteness: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    contentQualityReport: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    problemAlignment: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    problemUnderstanding: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    evidenceBreakdown: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    submissionRequirementCoverage: {
      type: mongoose.Schema.Types.Mixed,
      default: [],
    },
    disagreementDetails: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    crossRequirementConsistency: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    technicalFeasibility: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    technicalConcerns: {
      type: [String],
      default: [],
    },
    roundNumber: {
      type: Number,
      default: 1,
    },
    executionJob: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ExecutionJob",
      default: null,
    },
    repositoryMetadata: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    executionSummary: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    repoIntelligence: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    round2Report: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    evaluationCompleteness: {
      type: String,
      enum: ["full", "partial_extraction", "partial_unverified_execution", "insufficient_evidence", "not_assessed", ""],
      default: "",
    },
    extractionAttemptId: {
      type: String,
      default: "",
    },
    extractionDurationMs: {
      type: Number,
      default: 0,
    },
    scoredMax: {
      type: Number,
      default: null,
    },
    unverifiedMax: {
      type: Number,
      default: 0,
    },
    verifiedCoveragePct: {
      type: Number,
      default: 100,
    },
    claimedVsImplementedMatrix: {
      type: mongoose.Schema.Types.Mixed,
      default: [],
    },
    mentorFeedbackUsed: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    sourceAttributionSummary: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },

    // ------------------------------------------
    // generatedAt: The exact timestamp when the
    // AI evaluation completed successfully.
    // ------------------------------------------
    generatedAt: {
      type: Date,
      default: null,
    },
  },

  // Mongoose auto-adds:
  //   createdAt → when the pending report was created
  //   updatedAt → when it was last modified
  { timestamps: true }
);


// =============================================
// Compound Unique Index
// =============================================
// Ensures only ONE AI report exists per (team, round)
// combination within the "aireports" collection.
//
// Why (reviewRound + team) and not (hackathon + team)?
//   A team can appear in multiple rounds of the same
//   hackathon (Round 1, Round 2, Grand Final).
//   We need a separate report PER ROUND, not just
//   one per hackathon.
//
// Examples:
//   Team A + Round 1 → ✅ Created
//   Team A + Round 2 → ✅ Created (different round)
//   Team A + Round 1 → ❌ Blocked (duplicate)
//   Team B + Round 1 → ✅ Created (different team)
//
// If a report needs to be regenerated (e.g., after
// a prompt update), the existing document is UPDATED
// in place — not replaced with a new one.
aiReportSchema.index({ reviewRound: 1, team: 1 }, { unique: true });


// Create and export the AIReport model.
// MongoDB collection will be named "aireports".
const AIReport = mongoose.model("AIReport", aiReportSchema);

module.exports = AIReport;
