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
// Returns the ReviewRound document on success.
//
// If options.roundId or options.roundNumber is specified, resolves that round.
// Otherwise falls back to currentReviewRound or active round or round 1.
const verifyActiveReviewRound = async (hackathon, options = {}) => {
  let reviewRound = null;

  if (options.roundId) {
    reviewRound = await ReviewRound.findOne({ _id: options.roundId, hackathon: hackathon._id });
  } else if (options.roundNumber) {
    reviewRound = await ReviewRound.findOne({ roundNumber: options.roundNumber, hackathon: hackathon._id });
  } else if (hackathon.currentReviewRound) {
    reviewRound = await ReviewRound.findById(hackathon.currentReviewRound);
  } else {
    reviewRound =
      (await ReviewRound.findOne({ hackathon: hackathon._id, status: "active" })) ||
      (await ReviewRound.findOne({ hackathon: hackathon._id, roundNumber: 1 }));
  }

  if (!reviewRound) {
    const err = new Error("Review round not found for this hackathon.");
    err.statusCode = 404;
    throw err;
  }

  return reviewRound;
};


// =============================================
// PRIVATE HELPER: verifyTeamAndSubmission
// =============================================
// Verifies the team exists in this hackathon and
// has a submission, and is qualified for the target round.
const verifyTeamAndSubmission = async (hackathonId, teamId, targetRound = null) => {
  const team = await Team.findOne({ _id: teamId, hackathon: hackathonId });

  if (!team) {
    const err = new Error("Team not found in this hackathon.");
    err.statusCode = 404;
    throw err;
  }

  if (team.status === "eliminated") {
    const err = new Error("This team has been eliminated and cannot be evaluated.");
    err.statusCode = 400;
    throw err;
  }

  // Round progression enforcement: Team must have qualified for this round
  if (targetRound && targetRound.roundNumber > (team.currentQualifiedRound || 1)) {
    const err = new Error(
      `Team ${team.teamName || team.teamNumber} is not qualified for Round ${targetRound.roundNumber}. They must complete and qualify from Round ${targetRound.roundNumber - 1} first.`
    );
    err.statusCode = 403;
    throw err;
  }

  const submission = await Submission.findOne({
    team: teamId,
    hackathon: hackathonId,
  });

  if (!submission) {
    const err = new Error(
      "No submission found for this team. " +
      "The team must have saved or submitted their project before a judgment can be created."
    );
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
  // GUARD 2: Target review round
  // ──────────────────────────────────────────
  const { teamId, decision, notes, internalComments, decisionConfidence, roundId, roundNumber, criterionScores, totalScore } = data;

  if (!teamId || !decision) {
    const err = new Error("teamId and decision are required.");
    err.statusCode = 400;
    throw err;
  }

  const reviewRound = await verifyActiveReviewRound(hackathon, { roundId, roundNumber });

  // Enforce Round 1 Mentor lockout, COI, and per-round team assignment
  const { assertUserCanEvaluateRoundAndTeam } = require("./roundRoleService");
  await assertUserCanEvaluateRoundAndTeam({
    hackathonId,
    round: reviewRound,
    teamId,
    userOrId: { _id: judgeId, role: "judge" },
  });

  // ──────────────────────────────────────────
  // GUARD 3: Team exists + eligible submission + qualification
  // ──────────────────────────────────────────
  const { team, submission } = await verifyTeamAndSubmission(
    hackathonId,
    teamId,
    reviewRound
  );

  // ──────────────────────────────────────────
  // GUARD 4: Existing judgment for this round
  // ──────────────────────────────────────────
  let existing = await Judgment.findOne({
    reviewRound: reviewRound._id,
    team: teamId,
  });

  if (existing) {
    if (existing.status === "finalized") {
      const err = new Error(
        `A finalized evaluation already exists for this team in Round ${reviewRound.roundNumber}. Finalized judgments cannot be overwritten.`
      );
      err.statusCode = 400;
      throw err;
    }

    // Update existing draft
    existing.decision = decision;
    if (notes !== undefined) existing.notes = notes;
    if (internalComments !== undefined) existing.internalComments = internalComments;
    if (decisionConfidence !== undefined) existing.decisionConfidence = decisionConfidence;
    if (criterionScores !== undefined) existing.criterionScores = criterionScores;
    if (totalScore !== undefined) existing.totalScore = totalScore;
    await existing.save();
    return existing;
  }

  // ──────────────────────────────────────────
  // Snapshot the AI recommendation (if available)
  // ──────────────────────────────────────────
  const aiReport = await verifyAIReport(reviewRound._id, teamId);
  const aiRecommendationAtDecision = aiReport
    ? aiReport.recommendation
    : null;

  // ──────────────────────────────────────────
  // Create the draft judgment
  // ──────────────────────────────────────────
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
    criterionScores: Array.isArray(criterionScores) ? criterionScores : [],
    totalScore: typeof totalScore === "number" ? totalScore : null,
    status: "draft",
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
//   decisionConfidence, overrideReason,
//   criterionScores, totalScore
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

  const targetRound = await ReviewRound.findById(judgment.reviewRound);
  const { assertUserCanEvaluateRoundAndTeam } = require("./roundRoleService");
  await assertUserCanEvaluateRoundAndTeam({
    hackathonId,
    round: targetRound,
    teamId: judgment.team,
    userOrId: { _id: judgeId, role: "judge" },
  });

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
    "criterionScores",
    "totalScore",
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

  const targetRound = await ReviewRound.findById(judgment.reviewRound);
  const { assertUserCanEvaluateRoundAndTeam } = require("./roundRoleService");
  await assertUserCanEvaluateRoundAndTeam({
    hackathonId,
    round: targetRound,
    teamId: judgment.team,
    userOrId: { _id: judgeId, role: "judge" },
  });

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
const getJudgment = async (hackathonId, teamId, judgeId, options = {}) => {
  // GUARD 1: Hackathon + assignment
  const hackathon = await verifyJudgeAssignment(hackathonId, judgeId);
  const reviewRound = await verifyActiveReviewRound(hackathon, options);

  const judgment = await Judgment.findOne({
    hackathon: hackathonId,
    reviewRound: reviewRound._id,
    team: teamId,
  })
    .populate("team", "teamName teamNumber members currentQualifiedRound status")
    .populate("submission", "title status submittedAt roundSubmissions problemStatementText proposedSolution coreInnovation pitchDeckUrl ideaDocumentUrl architectureDocumentUrl implementationApproach techStack")
    .populate("aiReport", "totalScore recommendation criterionScores")
    .populate("decidedBy", "name email");

  return judgment;
};


// =============================================
// 5. getJudgmentsForRound
// =============================================
// @desc   Return ALL judgments for the specified/active review round
// @access Judge only (assigned to hackathon)
const getJudgmentsForRound = async (hackathonId, judgeId, options = {}) => {
  // GUARD 1: Hackathon + assignment
  const hackathon = await verifyJudgeAssignment(hackathonId, judgeId);
  const reviewRound = await verifyActiveReviewRound(hackathon, options);

  const judgments = await Judgment.find({
    hackathon: hackathonId,
    reviewRound: reviewRound._id,
  })
    .populate("team", "teamName teamNumber currentQualifiedRound status")
    .populate("submission", "title status submittedAt roundSubmissions")
    .populate("aiReport", "totalScore recommendation")
    .populate("decidedBy", "name email")
    .sort({ status: -1, "team.teamName": 1 });

  // Build a summary alongside the judgments array
  const total = judgments.length;
  const finalized = judgments.filter((j) => j.status === "finalized").length;
  const draft = judgments.filter((j) => j.status === "draft").length;
  const overridden = judgments.filter((j) => j.overridden).length;

  return {
    reviewRound: reviewRound._id,
    roundNumber: reviewRound.roundNumber,
    roundTitle: reviewRound.title,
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
