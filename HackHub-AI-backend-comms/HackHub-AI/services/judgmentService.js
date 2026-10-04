// =============================================
//      HackHub AI — Judgment Service
// =============================================
// This service contains ALL business logic for
// creating, updating, finalizing, and retrieving
// judge decisions (Judgments).
//
// Core design principles:
//   1. AIReport is advisory — it informs the decision
//   2. Judgment is authoritative — it IS the decision
//   3. Finalized judgments are immutable
//   4. Overrides require explicit written justification
//   5. AI recommendation is snapshotted at decision time
//
// Exported functions:
//   1. createDraftJudgment(hackathonId, data, judgeId)
//      → Creates a draft judgment if none exists
//
//   2. updateDraftJudgment(hackathonId, judgmentId, updates, judgeId)
//      → Updates decision/notes while still draft
//
//   3. finalizeJudgment(hackathonId, judgmentId, judgeId)
//      → Locks the judgment permanently
//      → Derives overridden flag and validates override reason
//
//   4. getJudgment(hackathonId, teamId, judgeId)
//      → Retrieves one team's judgment for the active round
//
//   5. getJudgmentsForRound(hackathonId, judgeId)
//      → Returns all judgments for the active review round
// =============================================

const mongoose = require("mongoose");
const Hackathon   = require("../models/Hackathon");
const ReviewRound = require("../models/ReviewRound");
const Team        = require("../models/Team");
const Submission  = require("../models/Submission");
const AIReport    = require("../models/AIReport");
const Judgment    = require("../models/Judgment");
const { runInTransaction } = require("../utils/transactionHelper");


// =============================================
// PRIVATE HELPER: verifyJudgeAssignment
// =============================================
// Verifies the hackathon exists and the calling
// judge is in hackathon.assignedJudges[].
// Returns the hackathon document on success.
// Reused by all public functions.
const verifyJudgeAssignment = async (hackathonId, judgeId) => {
  const hackathon = await Hackathon.findById(hackathonId);

  if (!hackathon) {
    const err = new Error("Hackathon not found");
    err.statusCode = 404;
    throw err;
  }

  const isAssigned = hackathon.assignedJudges.some(
    (id) => id.toString() === judgeId.toString()
  );

  if (!isAssigned) {
    const err = new Error(
      "Not authorized. You are not assigned to this hackathon."
    );
    err.statusCode = 403;
    throw err;
  }

  return hackathon;
};


// =============================================
// PRIVATE HELPER: verifyActiveReviewRound
// =============================================
// Verifies there is a currently active review round
// by reading hackathon.currentReviewRound (O(1)).
// Returns the ReviewRound document on success.
//
// Judgments can only be created or updated during
// an active round — this enforces that invariant.
const verifyActiveReviewRound = async (hackathon) => {
  if (!hackathon.currentReviewRound) {
    const err = new Error(
      "No review round is currently active. " +
      "Activate a review round before creating judgments."
    );
    err.statusCode = 400;
    throw err;
  }

  const reviewRound = await ReviewRound.findById(
    hackathon.currentReviewRound
  );

  if (!reviewRound || reviewRound.status !== "active") {
    const err = new Error(
      "The current review round is not active. " +
      "Only active review rounds accept judgments."
    );
    err.statusCode = 400;
    throw err;
  }

  return reviewRound;
};


// =============================================
// PRIVATE HELPER: verifyTeamAndSubmission
// =============================================
// Verifies the team exists in this hackathon and
// has a submitted (not draft) submission.
//
// Returns { team, submission } on success.
// Judgments cannot be created without a submission —
// the Judge needs content to evaluate.
const verifyTeamAndSubmission = async (hackathonId, teamId) => {
  const team = await Team.findOne({ _id: teamId, hackathon: hackathonId });

  if (!team) {
    const err = new Error("Team not found in this hackathon.");
    err.statusCode = 404;
    throw err;
  }

  if (team.status === "eliminated") {
    const err = new Error("This team has been eliminated during screening and cannot be evaluated.");
    err.statusCode = 400;
    throw err;
  }

  const submission = await Submission.findOne({
    team: teamId,
    hackathon: hackathonId,
    status: { $in: ["advanced_to_judging", "submitted", "judge_review", "evaluated"] },
  });

  if (!submission) {
    const err = new Error(
      "No eligible submission found for this team. " +
      "The team must have an active advanced submission before a judgment can be created."
    );
    err.statusCode = 400;
    throw err;
  }

  if (submission.status === "eliminated") {
    const err = new Error("This submission has been eliminated during screening and cannot be evaluated.");
    err.statusCode = 400;
    throw err;
  }

  return { team, submission };
};


// =============================================
// PRIVATE HELPER: verifyAIReport
// =============================================
// Looks up the AIReport for this team in the
// current round. Returns the report if it exists,
// or null if none has been generated yet.
//
// The Judge can create a judgment with or without
// an AI report (aiReport field is optional).
// If a report exists, its recommendation is
// snapshotted in aiRecommendationAtDecision.
const verifyAIReport = async (reviewRoundId, teamId) => {
  const report = await AIReport.findOne({
    reviewRound: reviewRoundId,
    team: teamId,
    status: "completed",
  });

  // null means no completed AI report for this team
  // The caller decides how to handle this
  return report;
};


// =============================================
// PRIVATE HELPER: deriveOverrideStatus
// =============================================
// Determines whether the Judge's decision differs
// from the AI's recommendation at decision time.
//
// Override logic:
//   overridden = true ONLY when:
//     1. AI gave a clear recommendation (not null)
//     2. AI was not "needs_manual_review"
//        (that means AI itself was uncertain,
//         so judge deciding manually isn't an "override")
//     3. Judge's decision differs from AI recommendation
//
// Returns: Boolean
const deriveOverrideStatus = (decision, aiRecommendationAtDecision) => {
  if (
    !aiRecommendationAtDecision ||
    aiRecommendationAtDecision === "needs_manual_review"
  ) {
    // No clear AI recommendation — judge is filling a gap,
    // not overriding a decision
    return false;
  }

  return decision !== aiRecommendationAtDecision;
};


// =============================================
// PRIVATE HELPER: validateOverrideReason
// =============================================
// Enforces that judges must explain why they
// overrode the AI recommendation.
//
// Rule:
//   If overridden === true AND overrideReason is empty
//   → throw 400
//
// This prevents silent, unaccountable overrides.
// Forces transparency in the evaluation process.
const validateOverrideReason = (overridden, overrideReason) => {
  if (overridden && (!overrideReason || !overrideReason.trim())) {
    const err = new Error(
      "You must provide an overrideReason when your decision differs " +
      "from the AI recommendation. This is required for transparency."
    );
    err.statusCode = 400;
    throw err;
  }
};


// =============================================
// PRIVATE HELPER: validateDraftEditable
// =============================================
// Guards against editing a finalized judgment.
//
// Finalized judgments are IMMUTABLE — they cannot
// be changed via the normal API. Only an explicit
// admin reopen flow (future Module 11) can unlock them.
//
// This protects the integrity of the evaluation
// process and prevents retroactive score manipulation.
const validateDraftEditable = (judgment) => {
  if (judgment.status === "finalized") {
    const err = new Error(
      `This judgment has already been finalized and is immutable. ` +
      `Contact an administrator if a reopen is required.`
    );
    err.statusCode = 403;
    throw err;
  }
};


// =============================================
// 1. createDraftJudgment
// =============================================
// @desc   Create a draft judgment for one team
// @access Judge only (assigned to hackathon)
//
// Guards:
//   GUARD 1: Hackathon exists + Judge assigned
//   GUARD 2: Active review round exists
//   GUARD 3: Team exists + has submitted submission
//   GUARD 4: No judgment already exists for this team/round
//            (one judgment per team per round — compound index)
//
// Behavior:
//   - Looks up the AI report (if any) to snapshot
//     aiRecommendationAtDecision
//   - Creates a "draft" judgment with the decision
//     and notes provided by the judge
//   - Does NOT finalize — judge can still edit
//
// Required fields in data:
//   teamId   → which team to judge
//   decision → "advance" | "hold" | "eliminate"
//
// Optional:
//   notes, internalComments, decisionConfidence
const createDraftJudgment = async (hackathonId, data, judgeId) => {
  // ──────────────────────────────────────────
  // GUARD 1: Hackathon exists + Judge assigned
  // ──────────────────────────────────────────
  const hackathon = await verifyJudgeAssignment(hackathonId, judgeId);

  // ──────────────────────────────────────────
  // GUARD 2: Active review round
  // ──────────────────────────────────────────
  const reviewRound = await verifyActiveReviewRound(hackathon);

  // ──────────────────────────────────────────
  // GUARD 3: Team exists + submitted submission
  // ──────────────────────────────────────────
  const { teamId, decision, notes, internalComments, decisionConfidence } = data;

  if (!teamId || !decision) {
    const err = new Error("teamId and decision are required.");
    err.statusCode = 400;
    throw err;
  }

  const { team, submission } = await verifyTeamAndSubmission(
    hackathonId,
    teamId
  );

  // ──────────────────────────────────────────
  // GUARD 4: No existing judgment for this round
  // ──────────────────────────────────────────
  const existing = await Judgment.findOne({
    reviewRound: reviewRound._id,
    team: teamId,
  });

  if (existing) {
    const err = new Error(
      `A judgment already exists for this team in this round (status: "${existing.status}"). ` +
      `Use updateDraftJudgment() to modify a draft, or view the finalized judgment.`
    );
    err.statusCode = 400;
    throw err;
  }

  // ──────────────────────────────────────────
  // Snapshot the AI recommendation (if available)
  // ──────────────────────────────────────────
  // Look up the completed AI report for this team.
  // Even if no report exists, the judgment is valid —
  // the judge is evaluating manually.
  const aiReport = await verifyAIReport(reviewRound._id, teamId);
  const aiRecommendationAtDecision = aiReport
    ? aiReport.recommendation
    : null;

  // ──────────────────────────────────────────
  // Create the draft judgment
  // ──────────────────────────────────────────
  // overridden is NOT set yet — it will be computed
  // when the judgment is finalized. This allows the
  // judge to change their decision before finalizing
  // without creating misleading override flags.
  const judgment = await Judgment.create({
    hackathon: hackathonId,
    reviewRound: reviewRound._id,
    team: teamId,
    submission: submission._id,
    aiReport: aiReport ? aiReport._id : null,
    aiRecommendationAtDecision,
    decision,
    notes: notes || "",
    internalComments: internalComments || "",
    decisionConfidence: decisionConfidence || "high",
    status: "draft",
    // overridden and overrideReason set on finalization
  });

  return judgment;
};


// =============================================
// 2. updateDraftJudgment
// =============================================
// @desc   Update a draft judgment before finalizing
// @access Judge only (assigned to hackathon)
//
// Guards:
//   GUARD 1: Hackathon exists + Judge assigned
//   GUARD 2: Judgment exists
//   GUARD 3: Judgment must be "draft" (not finalized)
//
// Updatable fields:
//   decision, notes, internalComments,
//   decisionConfidence, overrideReason
//
// Non-updatable fields (ignored silently):
//   team, reviewRound, hackathon, submission,
//   aiReport, aiRecommendationAtDecision,
//   status, decidedBy, finalizedAt, overridden
//   (these are set by the system, not the judge)
const updateDraftJudgment = async (
  hackathonId,
  judgmentId,
  updates,
  judgeId
) => {
  // ──────────────────────────────────────────
  // GUARD 1: Hackathon exists + Judge assigned
  // ──────────────────────────────────────────
  await verifyJudgeAssignment(hackathonId, judgeId);

  // ──────────────────────────────────────────
  // GUARD 2: Judgment must exist and belong to hackathon
  // ──────────────────────────────────────────
  const judgment = await Judgment.findOne({
    _id: judgmentId,
    hackathon: hackathonId,
  });

  if (!judgment) {
    const err = new Error("Judgment not found in this hackathon.");
    err.statusCode = 404;
    throw err;
  }

  // ──────────────────────────────────────────
  // GUARD 3: Must be draft to edit
  // ──────────────────────────────────────────
  validateDraftEditable(judgment);

  // ──────────────────────────────────────────
  // Apply only the updatable fields
  // ──────────────────────────────────────────
  // Explicit whitelist prevents callers from
  // accidentally overwriting protected fields.
  const allowedUpdates = [
    "decision",
    "notes",
    "internalComments",
    "decisionConfidence",
    "overrideReason",
  ];

  allowedUpdates.forEach((field) => {
    if (updates[field] !== undefined) {
      judgment[field] = updates[field];
    }
  });

  await judgment.save();

  return judgment;
};


// =============================================
// 3. finalizeJudgment
// =============================================
// @desc   Lock a draft judgment permanently
// @access Judge only (assigned to hackathon)
//
// Guards:
//   GUARD 1: Hackathon exists + Judge assigned
//   GUARD 2: Judgment exists + belongs to hackathon
//   GUARD 3: Judgment must be "draft"
//   GUARD 4: overrideReason required if overriding AI
//
// Side effects:
//   - Derives overridden (from decision vs aiRecommendationAtDecision)
//   - Validates overrideReason is present if overridden
//   - Sets status → "finalized"
//   - Sets decidedBy = judgeId
//   - Sets finalizedAt = now
//
// Uses a transaction to ensure all fields are written
// atomically — no partial finalizations.
const finalizeJudgment = async (hackathonId, judgmentId, judgeId) => {
  // ──────────────────────────────────────────
  // GUARD 1: Hackathon exists + Judge assigned
  // ──────────────────────────────────────────
  await verifyJudgeAssignment(hackathonId, judgeId);

  // ──────────────────────────────────────────
  // GUARD 2: Judgment must exist
  // ──────────────────────────────────────────
  const judgment = await Judgment.findOne({
    _id: judgmentId,
    hackathon: hackathonId,
  });

  if (!judgment) {
    const err = new Error("Judgment not found in this hackathon.");
    err.statusCode = 404;
    throw err;
  }

  // ──────────────────────────────────────────
  // GUARD 3: Must be draft to finalize
  // ──────────────────────────────────────────
  validateDraftEditable(judgment);

  // ──────────────────────────────────────────
  // GUARD 4: Decision must be present
  // ──────────────────────────────────────────
  // The schema marks decision as required, but an
  // explicit guard here surfaces a clear, actionable
  // error message before the transaction begins —
  // preventing an aborted transaction for a trivial
  // missing field.
  if (!judgment.decision) {
    const err = new Error(
      "A decision (\"advance\", \"hold\", or \"eliminate\") is required before finalizing."
    );
    err.statusCode = 400;
    throw err;
  }

  // ──────────────────────────────────────────
  // Derive the override status
  // ──────────────────────────────────────────
  // Computed NOW at finalization time — not at
  // draft creation — so that if the judge changed
  // their decision before finalizing, the override
  // reflects the FINAL decision, not an intermediate one.
  const overridden = deriveOverrideStatus(
    judgment.decision,
    judgment.aiRecommendationAtDecision
  );

  // ──────────────────────────────────────────
  // GUARD 4: Override requires a reason
  // ──────────────────────────────────────────
  validateOverrideReason(overridden, judgment.overrideReason);

  // ──────────────────────────────────────────
  // Finalize atomically
  // ──────────────────────────────────────────
  // All fields must be written together.
  // If any write fails, the judgment must not
  // be left in a partially finalized state.
  const finalizedJudgment = await runInTransaction(async (session) => {
    const opts = { new: true };
    if (session) opts.session = session;

    return await Judgment.findByIdAndUpdate(
      judgmentId,
      {
        $set: {
          overridden,
          status: "finalized",
          decidedBy: judgeId,
          finalizedAt: new Date(),
        },
      },
      opts
    )
      .populate("team", "teamName teamNumber")
      .populate("submission", "title")
      .populate("aiReport", "totalScore recommendation")
      .populate("decidedBy", "name email");
  });

  return finalizedJudgment;
};


// =============================================
// 4. getJudgment
// =============================================
// @desc   Retrieve one team's judgment for the active round
// @access Judge only (assigned to hackathon)
//
// Uses hackathon.currentReviewRound to scope the query.
// Returns null if no judgment exists yet
// (controller returns a friendly message).
const getJudgment = async (hackathonId, teamId, judgeId) => {
  // GUARD 1: Hackathon + assignment
  const hackathon = await verifyJudgeAssignment(hackathonId, judgeId);

  if (!hackathon.currentReviewRound) {
    const err = new Error(
      "No active review round. Cannot retrieve judgment."
    );
    err.statusCode = 400;
    throw err;
  }

  const judgment = await Judgment.findOne({
    hackathon: hackathonId,
    reviewRound: hackathon.currentReviewRound,
    team: teamId,
  })
    .populate("team", "teamName teamNumber members")
    .populate("submission", "title status submittedAt")
    .populate("aiReport", "totalScore recommendation criterionScores")
    .populate("decidedBy", "name email");

  return judgment; // null if not yet created — controller handles message
};


// =============================================
// 5. getJudgmentsForRound
// =============================================
// @desc   Return ALL judgments for the active review round
// @access Judge only (assigned to hackathon)
//
// Returns all judgments regardless of status
// (draft + finalized) so the judge can see
// their progress through the round.
//
// Sorted by:
//   1. finalized first (status: "finalized")
//   2. then draft
//   3. within each group, alphabetical by teamName
const getJudgmentsForRound = async (hackathonId, judgeId) => {
  // GUARD 1: Hackathon + assignment
  const hackathon = await verifyJudgeAssignment(hackathonId, judgeId);

  if (!hackathon.currentReviewRound) {
    const err = new Error(
      "No active review round. Cannot retrieve judgments."
    );
    err.statusCode = 400;
    throw err;
  }

  const judgments = await Judgment.find({
    hackathon: hackathonId,
    reviewRound: hackathon.currentReviewRound,
  })
    .populate("team", "teamName teamNumber")
    .populate("submission", "title status")
    .populate("aiReport", "totalScore recommendation")
    .populate("decidedBy", "name email")
    .sort({ status: -1, "team.teamName": 1 });
  // "finalized" > "draft" alphabetically → finalized come first
  // Within each group, alphabetical team name

  // Build a summary alongside the judgments array
  const total    = judgments.length;
  const finalized = judgments.filter((j) => j.status === "finalized").length;
  const draft    = judgments.filter((j) => j.status === "draft").length;
  const overridden = judgments.filter((j) => j.overridden).length;

  return {
    reviewRound: hackathon.currentReviewRound,
    summary: { total, finalized, draft, overridden },
    judgments,
  };
};


// Export all public service functions
module.exports = {
  createDraftJudgment,
  updateDraftJudgment,
  finalizeJudgment,
  getJudgment,
  getJudgmentsForRound,
};
