// =============================================
//      HackHub AI — Results Service
// =============================================
// This service converts finalized Judgments into
// an officially published RoundResult snapshot.
//
// Three logical sections:
//
//   A. VALIDATION (private helpers)
//      verifyOrganizerAccess()
//      verifyReviewRound()
//      verifyAllJudgmentsFinalized()
//
//   B. COMPUTATION (pure private helpers — no DB writes)
//      loadLatestJudgments()
//      buildLeaderboard()
//      assignRanks()
//      buildStatistics()
//      determineNextVersion()
//
//   C. PUBLISHING (public functions)
//      publishResults()
//      archivePreviousVersion()    ← transactional, called inside publishResults
//      getLatestResults()
//      getResultHistory()
//      getTeamResult()
//
// Exported (public) functions:
//   1. publishResults(hackathonId, organizerId)
//      → Full publish pipeline: validate → compute → archive old → save new
//
//   2. getLatestResults(hackathonId, userId)
//      → Return the current isLatest published RoundResult
//
//   3. getResultHistory(hackathonId, userId)
//      → Return all versions (latest + archived) for a round
//
//   4. getTeamResult(hackathonId, teamId, userId)
//      → Return one team's entry from the published leaderboard
// =============================================

const mongoose = require("mongoose");
const Hackathon   = require("../models/Hackathon");
const ReviewRound = require("../models/ReviewRound");
const Team        = require("../models/Team");
const Judgment    = require("../models/Judgment");
const AIReport    = require("../models/AIReport");
const RoundResult = require("../models/RoundResult");
const User        = require("../models/User");
const Submission  = require("../models/Submission");
const EvaluationScore = require("../models/EvaluationScore");
const Disqualification = require("../models/Disqualification");
const AuditLog    = require("../models/AuditLog");
const disqualificationService = require("./disqualificationService");
const { runInTransaction } = require("../utils/transactionHelper");


// =============================================
// ─────────────────────────────────────────────
// SECTION A — VALIDATION (private helpers)
// ─────────────────────────────────────────────
// =============================================


// =============================================
// PRIVATE: verifyOrganizerAccess
// =============================================
// Verifies the hackathon exists and the caller
// is the organizer who created it.
//
// Only the organizer can publish results —
// judges produce judgments, but the organizer
// controls when results become public.
//
// Returns the hackathon document on success.
const verifyOrganizerAccess = async (hackathonId, organizerId) => {
  const hackathon = await Hackathon.findById(hackathonId);

  if (!hackathon) {
    const err = new Error("Hackathon not found.");
    err.statusCode = 404;
    throw err;
  }

  if (hackathon.organizer.toString() !== organizerId.toString()) {
    const err = new Error(
      "Not authorized. Only the hackathon organizer can publish results."
    );
    err.statusCode = 403;
    throw err;
  }

  return hackathon;
};


// =============================================
// PRIVATE: verifyReviewRound
// =============================================
// Verifies the hackathon has a current (or recent)
// review round to publish results for.
//
// Results can be published for:
//   - The currently active review round
//   - A recently completed review round
//     (currentReviewRound may be null if round was
//      completed — we load the most recently completed round)
//
// Returns the ReviewRound document on success.
const verifyReviewRound = async (hackathon) => {
  // If a round is currently active, publish for it
  if (hackathon.currentReviewRound) {
    const reviewRound = await ReviewRound.findById(
      hackathon.currentReviewRound
    );
    if (reviewRound) return reviewRound;
  }

  // Otherwise find the most recently completed round
  const lastCompleted = await ReviewRound.findOne({
    hackathon: hackathon._id,
    status: "completed",
  }).sort({ completedAt: -1 });

  if (!lastCompleted) {
    const err = new Error(
      "No active or completed review round found. " +
      "Activate and complete a review round before publishing results."
    );
    err.statusCode = 400;
    throw err;
  }

  return lastCompleted;
};


// =============================================
// PRIVATE: verifyAllJudgmentsFinalized
// =============================================
// Ensures every active team has a finalized judgment
// before results can be published.
//
// The areAllJudgmentsFinalized logic:
//   1. Load all active teams in the hackathon
//   2. Load all finalized judgments for this round
//   3. If any team is missing a finalized judgment → throw
//
// This prevents publishing partial results where
// some teams have been judged and others haven't.
//
// Returns the array of finalized judgments on success
// (passed to buildLeaderboard to avoid a duplicate query).
const verifyAllJudgmentsFinalized = async (hackathonId, reviewRoundId) => {
  // Load all active teams
  const teams = await Team.find({
    hackathon: hackathonId,
    status: "active",
  }).select("_id teamName teamNumber");

  if (teams.length === 0) {
    const err = new Error(
      "No active teams found in this hackathon."
    );
    err.statusCode = 400;
    throw err;
  }

  // Load all finalized judgments for this round
  const finalizedJudgments = await Judgment.find({
    hackathon: hackathonId,
    reviewRound: reviewRoundId,
    status: "finalized",
  });

  // Build a set of judged team IDs
  const judgedTeamIds = new Set(
    finalizedJudgments.map((j) => j.team.toString())
  );

  // Find teams that are missing finalized judgments
  const unjudgedTeams = teams.filter(
    (t) => !judgedTeamIds.has(t._id.toString())
  );

  if (unjudgedTeams.length > 0) {
    const names = unjudgedTeams.map((t) => t.teamName || t.teamNumber).join(", ");
    const err = new Error(
      `${unjudgedTeams.length} team(s) do not have finalized judgments: ${names}. ` +
      `Finalize all judgments before publishing results.`
    );
    err.statusCode = 400;
    throw err;
  }

  // Return judgments to avoid re-querying in buildLeaderboard
  return { teams, judgments: finalizedJudgments };
};


// =============================================
// ─────────────────────────────────────────────
// SECTION B — COMPUTATION (pure helpers, no DB writes)
// ─────────────────────────────────────────────
// =============================================


// =============================================
// PRIVATE: loadLatestJudgments
// =============================================
// Enriches each judgment with its associated
// AIReport (for totalScore) and Submission.
//
// Returns an enriched array:
//   [{
//     judgment,   → Judgment document
//     aiReport,   → AIReport (or null)
//     submission, → Submission document (or null)
//   }]
const loadLatestJudgments = async (judgments) => {
  // Load AI reports and submissions in parallel
  const enriched = await Promise.all(
    judgments.map(async (judgment) => {
      const [aiReport, submission] = await Promise.all([
        judgment.aiReport
          ? AIReport.findById(judgment.aiReport).select(
              "totalScore recommendation criterionScores"
            )
          : AIReport.findOne({
              reviewRound: judgment.reviewRound,
              team: judgment.team,
            }).select("totalScore recommendation criterionScores"),
        judgment.submission
          ? (await import("../models/Submission.js")).default
              ? null
              : require("../models/Submission").findById(judgment.submission).select(
                  "title status submittedAt"
                )
          : null,
      ]);

      return { judgment, aiReport };
    })
  );

  return enriched;
};


// =============================================
// PRIVATE: assignRanks
// =============================================
// Assigns competition-style ranks to non-hold entries.
//
// Competition ranking (chosen for hackathons):
//   Scores: 95, 95, 90
//   Ranks:   1,  1,  3   ← tied teams share the same rank,
//                           next rank skips (no rank 2)
//
// vs Dense ranking (not used):
//   Scores: 95, 95, 90
//   Ranks:   1,  1,  2
//
// Why competition ranking?
//   - Reflects equal placement without compressing ranks
//   - Common in academic and sports competitions
//   - "Rank 3" clearly means "two teams scored higher than me"
//
// Hold teams: rank = null, displayRank = "Pending Review"
// These are appended AFTER ranked teams in the output.
//
// Parameters:
//   entries → Array of { judgment, aiReport, totalScore }
//             sorted by totalScore DESC (caller's responsibility)
//
// Returns: entries with { rank, displayRank } added
const assignRanks = (entries) => {
  const ranked = [];
  const onHold = [];

  // Separate hold teams from rankable teams
  for (const entry of entries) {
    if (entry.judgment.decision === "hold") {
      onHold.push({
        ...entry,
        rank: null,
        displayRank: "Pending Review",
      });
    } else {
      ranked.push(entry);
    }
  }

  // Competition ranking for non-hold entries
  // (entries must already be sorted by totalScore DESC)
  let currentRank = 1;

  for (let i = 0; i < ranked.length; i++) {
    const current = ranked[i];
    const previous = ranked[i - 1];

    if (i === 0) {
      // First entry always gets rank 1
      ranked[i] = { ...current, rank: 1, displayRank: "1" };
    } else if (current.totalScore === previous.totalScore) {
      // Same score as previous → same rank (tie)
      const prevRank = ranked[i - 1].rank;
      ranked[i] = { ...current, rank: prevRank, displayRank: String(prevRank) };
    } else {
      // Lower score than previous → rank = current position (i + 1)
      // This creates the "gap" in competition ranking:
      //   i=0 rank=1, i=1 rank=1 (tie), i=2 rank=3 (not 2)
      currentRank = i + 1;
      ranked[i] = { ...current, rank: currentRank, displayRank: String(currentRank) };
    }
  }

  // Return: advance+eliminate (ranked) first, then hold (unranked)
  return [...ranked, ...onHold];
};


// =============================================
// PRIVATE: buildLeaderboard
// =============================================
// Transforms enriched judgment+aiReport data into
// the array of leaderboard entry documents that
// will be stored in RoundResult.leaderboard[].
//
// Sort order before ranking:
//   Primary:   totalScore DESC
//   Secondary: decisionConfidence ("high" > "medium" > "low")
//   Tertiary:  finalizedAt ASC (earlier decision wins ties)
//
const calculateEntryScore = (e, reviewRound) => {
  const evaluatorType = reviewRound?.evaluatorType || "judge";
  const humanWeight = reviewRound?.humanWeightPercent ?? 100;
  const aiWeight = reviewRound?.aiWeightPercent ?? 0;

  const humanScore = typeof e.judgment?.totalScore === "number" ? e.judgment.totalScore : null;
  const aiScore = typeof e.aiReport?.totalScore === "number" ? e.aiReport.totalScore : null;

  if (Number(reviewRound?.roundNumber) === 1 || evaluatorType === "ai") {
    return aiScore !== null ? aiScore : 0;
  } else if (evaluatorType === "hybrid") {
    if (humanScore !== null && aiScore !== null) {
      return Math.round((humanScore * humanWeight + aiScore * aiWeight) / 100);
    } else if (humanScore !== null) {
      return humanScore;
    } else if (aiScore !== null) {
      return aiScore;
    }
    return 0;
  } else {
    // Default: human judge authoritative
    return humanScore !== null ? humanScore : (aiScore !== null ? aiScore : 0);
  }
};

// Hold teams are excluded from sorting — they are
// appended at the end by assignRanks().
const buildLeaderboard = (enrichedJudgments, reviewRound = null) => {
  // Confidence weight map for secondary sort.
  // Higher weight = stronger confidence = sorts first.
  // Using numeric weights instead of string comparison:
  //   - Explicit and readable
  //   - Immune to accidental alphabetical string ordering
  //   - Easy to extend (e.g., add "very_high": 4 later)
  const confidenceWeight = { high: 3, medium: 2, low: 1 };

  // Extract score and sort non-hold entries
  const nonHold = enrichedJudgments
    .filter((e) => e.judgment.decision !== "hold")
    .map((e) => ({
      ...e,
      totalScore: calculateEntryScore(e, reviewRound),
    }))
    .sort((a, b) => {
      // 1. Higher score first (DESC)
      if (b.totalScore !== a.totalScore) return b.totalScore - a.totalScore;
      // 2. Higher confidence weight first
      //    high(3) > medium(2) > low(1)
      //    Subtract: higher weight should come first (lower index)
      const weightA = confidenceWeight[a.judgment.decisionConfidence] ?? 2;
      const weightB = confidenceWeight[b.judgment.decisionConfidence] ?? 2;
      if (weightB !== weightA) return weightB - weightA;
      // 3. Earlier finalization first (ASC)
      return (
        new Date(a.judgment.finalizedAt) - new Date(b.judgment.finalizedAt)
      );
    });

  // Hold entries (appended after ranked teams, no sort needed)
  const holdEntries = enrichedJudgments
    .filter((e) => e.judgment.decision === "hold")
    .map((e) => ({
      ...e,
      totalScore: calculateEntryScore(e, reviewRound),
    }));

  // Combine and assign ranks
  const allEntries = assignRanks([...nonHold, ...holdEntries]);

  // Map to leaderboard entry shape (matches leaderboardEntrySchema)
  return allEntries.map((entry) => ({
    rank:         entry.rank,
    displayRank:  entry.displayRank,
    team:         entry.judgment.team,
    submission:   entry.judgment.submission,
    aiReport:     entry.judgment.aiReport || null,
    judgment:     entry.judgment._id,
    totalScore:   entry.totalScore,
    decision:     entry.judgment.decision,
    overridden:   entry.judgment.overridden,
    notes:        entry.judgment.notes || "",
    // internalComments intentionally excluded — private
  }));
};


// =============================================
// PRIVATE: buildStatistics
// =============================================
// Computes the statistics block from leaderboard entries.
// Pure function — no DB access.
//
// Returns the statisticsSchema-compatible object.
const buildStatistics = (leaderboardEntries) => {
  const total      = leaderboardEntries.length;
  const advanced   = leaderboardEntries.filter((e) => e.decision === "advance").length;
  const onHold     = leaderboardEntries.filter((e) => e.decision === "hold").length;
  const eliminated = leaderboardEntries.filter((e) => e.decision === "eliminate").length;
  const overrides  = leaderboardEntries.filter((e) => e.overridden).length;

  // Score analytics (only teams with AI reports)
  const scoredEntries = leaderboardEntries.filter((e) => e.totalScore > 0);
  const scores = scoredEntries.map((e) => e.totalScore);

  const avgScore     = scores.length > 0
    ? Math.round((scores.reduce((s, v) => s + v, 0) / scores.length) * 100) / 100
    : 0;
  const highestScore = scores.length > 0 ? Math.max(...scores) : 0;
  const lowestScore  = scores.length > 0 ? Math.min(...scores) : 0;

  // Advance rate: proportion of non-hold teams that advanced
  const decidedTeams = total - onHold;
  const advanceRate = decidedTeams > 0
    ? Math.round((advanced / decidedTeams) * 10000) / 10000 // 4 decimal places
    : 0;

  return {
    totalTeams:      total,
    advanced,
    onHold,
    eliminated,
    aiOverrideCount: overrides,
    avgScore,
    highestScore,
    lowestScore,
    advanceRate,
  };
};


// =============================================
// PRIVATE: determineNextVersion
// =============================================
// Finds the highest existing version for this round
// and returns version + 1.
//
// If no results exist yet → returns 1 (first publish).
const determineNextVersion = async (reviewRoundId) => {
  const latest = await RoundResult.findOne({ reviewRound: reviewRoundId })
    .sort({ version: -1 })
    .select("version");

  return latest ? latest.version + 1 : 1;
};


// =============================================
// PRIVATE: archivePreviousVersion
// =============================================
// Marks the currently isLatest document for this
// round as archived (isLatest: false, status: "archived").
//
// Called inside a transaction in publishResults().
// Uses session to ensure atomicity with the new save.
const archivePreviousVersion = async (reviewRoundId, session) => {
  await RoundResult.updateMany(
    { reviewRound: reviewRoundId, isLatest: true },
    { $set: { isLatest: false, status: "archived" } },
    { session }
  );
};


// =============================================
// ─────────────────────────────────────────────
// SECTION C — PUBLIC FUNCTIONS
// ─────────────────────────────────────────────
// =============================================


// =============================================
// 1. publishResults
// =============================================
// @desc   Run the full publish pipeline for the current round
// @access Organizer only (must own the hackathon)
//
// Pipeline:
//   GUARD 1: verifyOrganizerAccess
//   GUARD 2: verifyReviewRound
//   GUARD 3: verifyAllJudgmentsFinalized
//   COMPUTE: loadLatestJudgments → buildLeaderboard → assignRanks → buildStatistics
//   TRANSACT: archivePreviousVersion → save new RoundResult
//
// Returns the newly published RoundResult.
const publishResults = async (hackathonId, organizerId) => {
  // ──────────────────────────────────────────
  // GUARD 1: Organizer owns this hackathon
  // ──────────────────────────────────────────
  const hackathon = await verifyOrganizerAccess(hackathonId, organizerId);

  // ──────────────────────────────────────────
  // GUARD 2: A review round exists to publish for
  // ──────────────────────────────────────────
  const reviewRound = await verifyReviewRound(hackathon);

  // ──────────────────────────────────────────
  // GUARD 3: All teams have finalized judgments
  // ──────────────────────────────────────────
  const { teams, judgments } = await verifyAllJudgmentsFinalized(
    hackathonId,
    reviewRound._id
  );

  // ──────────────────────────────────────────
  // COMPUTE: Enrich judgments with AI reports
  // ──────────────────────────────────────────
  // Load AI reports in parallel for all judged teams
  const aiReportMap = {};
  const aiReports = await AIReport.find({
    reviewRound: reviewRound._id,
    status: "completed",
  }).select("team totalScore recommendation criterionScores");

  aiReports.forEach((r) => {
    aiReportMap[r.team.toString()] = r;
  });

  // Build enriched array: { judgment, aiReport }
  const enriched = judgments.map((judgment) => ({
    judgment,
    aiReport: aiReportMap[judgment.team.toString()] || null,
  }));

  // ──────────────────────────────────────────
  // COMPUTE: Build leaderboard + statistics
  // ──────────────────────────────────────────
  const leaderboard  = buildLeaderboard(enriched, reviewRound);
  const statistics   = buildStatistics(leaderboard);
  const nextVersion  = await determineNextVersion(reviewRound._id);

  // ──────────────────────────────────────────
  // TRANSACT: Archive previous + save new
  // ──────────────────────────────────────────
  const publishedResult = await runInTransaction(async (session) => {
    // Step 1: Archive the previous isLatest version
    await archivePreviousVersion(reviewRound._id, session);

    // Step 2: Save the new published version
    const createOpts = session ? { session } : {};
    const [newResult] = await RoundResult.create(
      [
        {
          hackathon: hackathonId,
          reviewRound: reviewRound._id,
          version: nextVersion,
          isLatest: true,
          status: "published",
          leaderboard,
          statistics,
          publishedBy: organizerId,
          publishedAt: new Date(),
        },
      ],
      createOpts
    );

    return newResult;
  });

  // Synchronize round resultsPublicationStatus & completion state
  try {
    const totalRoundsCount = await ReviewRound.countDocuments({ hackathon: hackathonId });
    const isFinalRound = Number(reviewRound.roundNumber || 1) >= Math.max(1, totalRoundsCount);
    const { markRoundResultsPublishedAndComplete } = require("./roundLifecycleService");
    await markRoundResultsPublishedAndComplete(hackathonId, reviewRound._id, organizerId, {
      now: new Date(),
      markCompleted: isFinalRound,
    });
  } catch (lcErr) {
    console.warn(`[resultsService] Publish results lifecycle sync note: ${lcErr.message}`);
  }

  return await RoundResult.findById(publishedResult._id)
    .populate("reviewRound", "title roundNumber")
    .populate("publishedBy", "name email");
};


// =============================================
// 2. getLatestResults
// =============================================
// @desc   Return the current published RoundResult
// @access Organizer + Judge (full view)
//         Student (routed through getTeamResult instead)
//
// Returns the isLatest: true document for the
// specified round or current/most recent review round.
// Returns null if no results have been published yet.
const getLatestResults = async (hackathonId, userId, roundId = null) => {
  const hackathon = await Hackathon.findById(hackathonId);
  if (!hackathon) {
    const err = new Error("Hackathon not found.");
    err.statusCode = 404;
    throw err;
  }

  // Enforce cross-hackathon access control (organizer, assigned judge, or admin)
  if (userId) {
    const User = require("../models/User");
    const uid = String(userId);
    const isOwner = hackathon.organizer && String(hackathon.organizer) === uid;
    const isJudge = (hackathon.assignedJudges || []).some((j) => String(j) === uid);
    if (!isOwner && !isJudge) {
      const u = await User.findById(uid).select("role").lean().catch(() => null);
      if (!u || u.role !== "admin") {
        const err = new Error("Forbidden: not authorized to view results for this hackathon.");
        err.statusCode = 403;
        throw err;
      }
    }
  }

  let reviewRoundId = roundId;
  if (reviewRoundId) {
    const roundInHackathon = await ReviewRound.findOne({ _id: reviewRoundId, hackathon: hackathonId }).select("_id").lean();
    if (!roundInHackathon) {
      const err = new Error("Review round not found for this hackathon.");
      err.statusCode = 404;
      throw err;
    }
    reviewRoundId = roundInHackathon._id;
  } else {
    // Find the current review round (active or most recently completed)
    const reviewRound = await verifyReviewRound(hackathon).catch(() => null);
    if (!reviewRound) return null;
    reviewRoundId = reviewRound._id;
  }

  const result = await RoundResult.findOne({
    hackathon: hackathonId,
    reviewRound: reviewRoundId,
    isLatest: true,
    status: "published",
  })
    .populate({
      path: "leaderboard.team",
      select: "teamName teamNumber members",
    })
    .populate({
      path: "leaderboard.judgment",
      select: "decision overridden decisionConfidence finalizedAt",
    })
    .populate("reviewRound", "title roundNumber")
    .populate("publishedBy", "name email");

  return result; // null if not yet published — controller handles message
};


// =============================================
// 3. getResultHistory
// =============================================
// @desc   Return all versions of results for the current round
// @access Organizer only (version history is internal)
//
// Returns all documents (published + archived) sorted
// by version descending (latest first).
const getResultHistory = async (hackathonId, organizerId) => {
  // Verify organizer owns this hackathon
  const hackathon = await verifyOrganizerAccess(hackathonId, organizerId);

  const reviewRound = await verifyReviewRound(hackathon);

  const history = await RoundResult.find({
    hackathon: hackathonId,
    reviewRound: reviewRound._id,
  })
    .sort({ version: -1 })
    .select(
      "version isLatest status statistics publishedBy publishedAt createdAt"
    )
    .populate("publishedBy", "name email");

  return {
    reviewRound: reviewRound._id,
    totalVersions: history.length,
    history,
  };
};


// =============================================
// 4. getTeamResult
// =============================================
// @desc   Return one team's entry from the published leaderboard
// @access Student (own team only) + Judge + Organizer
//
// Students can only see their own team's result.
// Role enforcement happens in the controller —
// the service returns the entry if results are published.
//
// Returns null if:
//   - No published results exist yet
//   - Team has no entry in the leaderboard
const getTeamResult = async (hackathonId, teamId, requestingUser = null, context = null) => {
  if (!requestingUser || !requestingUser._id) {
    const err = new Error("Authentication required to view team results.");
    err.statusCode = 401;
    throw err;
  }

  const hackathon = context?.hackathon ?? (await Hackathon.findById(hackathonId));
  if (!hackathon) {
    const err = new Error("Hackathon not found.");
    err.statusCode = 404;
    throw err;
  }

  const team =
    context?.team ??
    (await Team.findOne({ _id: teamId, hackathon: hackathonId })
      .select("_id leader members")
      .lean());
  if (!team) {
    const err = new Error("Team not found in this hackathon.");
    err.statusCode = 404;
    throw err;
  }

  const uid = String(requestingUser._id);
  const role = requestingUser.role || "";
  if (role === "admin") {
    // Permitted
  } else if (role === "organizer") {
    if (!hackathon.organizer || String(hackathon.organizer) !== uid) {
      const err = new Error("Forbidden: you are not the organizer of this hackathon.");
      err.statusCode = 403;
      throw err;
    }
  } else if (role === "judge") {
    const isHackathonJudge = (hackathon.assignedJudges || []).some((j) => String(j) === uid);
    let hasActiveAssignment = false;
    if (!isHackathonJudge) {
      const JudgeAssignment = require("../models/JudgeAssignment");
      hasActiveAssignment = Boolean(
        await JudgeAssignment.exists({
          hackathon: hackathonId,
          judge: requestingUser._id,
          assignmentStatus: { $ne: "reassigned" },
        })
      );
    }
    if (!isHackathonJudge && !hasActiveAssignment) {
      const err = new Error("Forbidden: you are not assigned to this hackathon.");
      err.statusCode = 403;
      throw err;
    }
  } else if (role === "student") {
    const Registration = require("../models/Registration");
    const preReg = context?.registration;
    const reg =
      preReg && ["registered", "approved"].includes(preReg.status)
        ? preReg
        : await Registration.findOne({
            hackathon: hackathonId,
            student: requestingUser._id,
            status: { $in: ["registered", "approved"] },
          })
            .select("team")
            .lean();
    const leaderIdStr = String(team.leader?._id || team.leader || "");
    const isMember =
      leaderIdStr === uid ||
      (team.members || []).some((m) => String(m?.user?._id || m?.user || m?._id || m) === uid);
    if (!reg || (String(reg.team || "") !== String(teamId) && !isMember)) {
      const err = new Error("Forbidden: students may only view their own team's published results.");
      err.statusCode = 403;
      throw err;
    }
  } else {
    const err = new Error("Forbidden: not authorized to view team results.");
    err.statusCode = 403;
    throw err;
  }

  let reviewRound = null;
  if (Array.isArray(context?.reviewRounds)) {
    if (hackathon.currentReviewRound) {
      reviewRound =
        context.reviewRounds.find(
          (r) => String(r?._id) === String(hackathon.currentReviewRound)
        ) || null;
    }
    if (!reviewRound) {
      const completed = context.reviewRounds
        .filter((r) => r?.status === "completed")
        .sort((a, b) => new Date(b.completedAt || 0).getTime() - new Date(a.completedAt || 0).getTime());
      reviewRound = completed[0] || null;
    }
  } else {
    reviewRound = await verifyReviewRound(hackathon).catch(() => null);
  }
  if (!reviewRound) return null;

  // Find the latest published result for this round
  const result = Array.isArray(context?.publishedRoundResults)
    ? context.publishedRoundResults.find(
        (rr) => String(rr?.reviewRound?._id || rr?.reviewRound) === String(reviewRound._id)
      ) || null
    : await RoundResult.findOne({
        hackathon: hackathonId,
        reviewRound: reviewRound._id,
        isLatest: true,
        status: "published",
      });

  if (!result) return null;

  // Find this team's entry in the leaderboard
  const entry = result.leaderboard.find(
    (e) => e.team.toString() === teamId.toString()
  );

  if (!entry) return null;

  // Return a student-safe view:
  //   rank, displayRank, decision, totalScore, notes, overridden
  //   (no internalComments — already excluded from leaderboard schema)
  return {
    reviewRound:   reviewRound._id,
    roundTitle:    reviewRound.title,
    version:       result.version,
    publishedAt:   result.publishedAt,
    rank:          entry.rank,
    displayRank:   entry.displayRank,
    decision:      entry.decision,
    totalScore:    entry.totalScore,
    overridden:    entry.overridden,
    notes:         entry.notes,
    // Total teams in this round (for "Rank X of N" display)
    totalTeams:    result.statistics.totalTeams,
  };
};


// =============================================
// 5. getMyResult
// =============================================
// @desc   Return the authenticated student's own result
// @access Student only (their own team — no teamId exposed)
//
// Safer than GET /team/:teamId for students because:
//   - The frontend never needs to know or send any teamId
//   - Students cannot accidentally (or intentionally) view
//     other teams' results by changing the URL
//   - The lookup chain is entirely server-side:
//     req.user → Registration → Team → getTeamResult()
//
// If the student is not registered or has no team,
// returns null (not an error — they may not have been
// placed on a team yet).
const getMyResult = async (hackathonId, studentId, context = null) => {
  let registration = context?.registration ?? null;
  if (registration) {
    if (!["registered", "approved"].includes(registration.status)) {
      const err = new Error(
        "You are not an approved participant in this hackathon."
      );
      err.statusCode = 403;
      throw err;
    }
  } else {
    // Look up the student's registration in this hackathon.
    // Registration is the authoritative source of:
    //   - participant approval status
    //   - which team the student belongs to (registration.team)
    // Using registration.team avoids a second DB query into Team.members.
    const Registration = require("../models/Registration");
    registration = await Registration.findOne({
      hackathon: hackathonId,
      student: studentId,
      status: { $in: ["registered", "approved"] },
    }).select("team");

    if (!registration) {
      const err = new Error(
        "You are not an approved participant in this hackathon."
      );
      err.statusCode = 403;
      throw err;
    }
  }

  if (!registration.team) {
    // Student is approved but not yet assigned to a team
    return null;
  }

  // Delegate to getTeamResult with verified student identity
  return getTeamResult(
    hackathonId,
    registration.team,
    { _id: studentId, role: "student" },
    context
  );
};


// =============================================
// 6. getRoundResultsOverview
// =============================================
// Aggregates comprehensive round results, metrics,
// candidates, judge scores, AI reports, disqualifications,
// and published status for a specific round.
const getRoundResultsOverview = async (hackathonId, roundId, userId) => {
  const hackathon = await Hackathon.findById(hackathonId);
  if (!hackathon) {
    const err = new Error("Hackathon not found.");
    err.statusCode = 404;
    throw err;
  }

  if (userId) {
    const User = require("../models/User");
    const uid = String(userId);
    const isOwner = hackathon.organizer && String(hackathon.organizer) === uid;
    const isJudge = (hackathon.assignedJudges || []).some((j) => String(j) === uid);
    if (!isOwner && !isJudge) {
      const u = await User.findById(uid).select("role").lean().catch(() => null);
      if (!u || u.role !== "admin") {
        const err = new Error("Forbidden: not authorized to view round results for this hackathon.");
        err.statusCode = 403;
        throw err;
      }
    }
  }

  const reviewRound = await ReviewRound.findOne({ _id: roundId, hackathon: hackathonId });
  if (!reviewRound) {
    const err = new Error("Review round not found.");
    err.statusCode = 404;
    throw err;
  }

  // Load all eligible teams for this round
  const allTeams = await Team.find({
    hackathon: hackathonId,
    status: { $ne: "forming" },
  }).select("_id teamName teamNumber members status currentQualifiedRound roundStatus");

  const roundNum = reviewRound.roundNumber;
  const eligibleTeams = allTeams.filter((t) => {
    if (roundNum === 1) return true;
    const hasStatus = (t.roundStatus || []).some((rs) => rs.roundNumber === roundNum);
    return (t.currentQualifiedRound || 1) >= roundNum || hasStatus;
  });

  const teamIds = eligibleTeams.map((t) => t._id);

  const [submissions, evaluationScores, judgments, aiReports, disqualifications, publishedResult] = await Promise.all([
    Submission.find({ hackathon: hackathonId, team: { $in: teamIds } })
      .select("team round roundNumber title deliverables description githubLink demoLink status roundSubmissions organizerDecision eliminationReason"),
    EvaluationScore.find({ hackathon: hackathonId, reviewRound: roundId })
      .populate("judge", "name email")
      .select("team judge criterionScores testCaseResults totalScore status remarks overallComment submittedAt"),
    Judgment.find({ hackathon: hackathonId, reviewRound: roundId })
      .populate("judge", "name email")
      .select("team judge totalScore decision decisionConfidence notes internalComments overridden status finalizedAt"),
    AIReport.find({ hackathon: hackathonId, reviewRound: roundId })
      .select("team totalScore recommendation confidence criterionScores originalityRisk strengths concerns status summary overallFeedback"),
    Disqualification.find({ hackathon: hackathonId, team: { $in: teamIds }, status: "confirmed" })
      .populate("decidedBy", "name email"),
    RoundResult.findOne({ hackathon: hackathonId, reviewRound: roundId, isLatest: true, status: "published" }),
  ]);

  const submissionMap = new Map();
  submissions.forEach((s) => submissionMap.set(s.team.toString(), s));

  const evalScoresMap = new Map();
  evaluationScores.forEach((es) => {
    const tId = es.team.toString();
    if (!evalScoresMap.has(tId)) evalScoresMap.set(tId, []);
    evalScoresMap.get(tId).push(es);
  });

  const judgmentMap = new Map();
  judgments.forEach((j) => judgmentMap.set(j.team.toString(), j));

  const aiReportMap = new Map();
  aiReports.forEach((ar) => aiReportMap.set(ar.team.toString(), ar));

  const disqualificationMap = new Map();
  disqualifications.forEach((dq) => disqualificationMap.set(dq.team.toString(), dq));

  const publishedMap = new Map();
  if (publishedResult && Array.isArray(publishedResult.leaderboard)) {
    publishedResult.leaderboard.forEach((entry) => {
      const tId = (entry.team?._id || entry.team).toString();
      publishedMap.set(tId, entry);
    });
  }

  const evaluatorType = reviewRound.evaluatorType || "judge";
  const humanWeight = reviewRound.humanWeightPercent ?? 100;
  const aiWeight = reviewRound.aiWeightPercent ?? 0;

  const candidates = eligibleTeams.map((team) => {
    const tId = team._id.toString();
    const submission = submissionMap.get(tId) || null;
    const teamEvalScores = evalScoresMap.get(tId) || [];
    const judgment = judgmentMap.get(tId) || null;
    const aiReport = aiReportMap.get(tId) || null;
    const disqualification = disqualificationMap.get(tId) || null;
    const publishedEntry = publishedMap.get(tId) || null;

    const roundSub = submission?.roundSubmissions?.find((rs) => rs.roundNumber === roundNum) ||
      (submission?.roundNumber === roundNum ? submission : null);

    let judgeScore = null;
    const submittedJudgeScores = teamEvalScores.filter((es) => es.status === "submitted");
    if (submittedJudgeScores.length > 0) {
      judgeScore = Math.round(
        submittedJudgeScores.reduce((acc, es) => acc + (es.totalScore || 0), 0) / submittedJudgeScores.length
      );
    } else if (judgment && typeof judgment.totalScore === "number") {
      judgeScore = judgment.totalScore;
    }

    const aiScore = (aiReport && typeof aiReport.totalScore === "number") ? aiReport.totalScore : null;

    let finalScore = 0;
    if (roundNum === 1 || evaluatorType === "ai") {
      finalScore = aiScore !== null ? aiScore : 0;
    } else if (evaluatorType === "hybrid") {
      if (judgeScore !== null && aiScore !== null) {
        finalScore = Math.round((judgeScore * humanWeight + aiScore * aiWeight) / 100);
      } else if (judgeScore !== null) {
        finalScore = judgeScore;
      } else if (aiScore !== null) {
        finalScore = aiScore;
      }
    } else {
      finalScore = judgeScore !== null ? judgeScore : (aiScore !== null ? aiScore : 0);
    }

    const currentRoundStatus = (team.roundStatus || []).find((rs) => rs.roundNumber === roundNum);

    let organizerDecision = "pending";
    let decisionReason = currentRoundStatus?.decisionReason || "";
    let isDisqualified = false;

    if (publishedEntry) {
      organizerDecision = publishedEntry.decision;
      decisionReason = publishedEntry.organizerReason || publishedEntry.disqualificationReason || decisionReason;
      if (publishedEntry.decision === "disqualify") isDisqualified = true;
    } else if (team.status === "disqualified" || currentRoundStatus?.status === "disqualified" || disqualification) {
      organizerDecision = "disqualify";
      isDisqualified = true;
      decisionReason = disqualification?.explanation || currentRoundStatus?.decisionReason || "Disqualified by organizer";
    } else if (currentRoundStatus?.status === "qualified") {
      organizerDecision = "advance";
    } else if (currentRoundStatus?.status === "not_qualified") {
      organizerDecision = "eliminate";
    } else if (currentRoundStatus?.status === "pending") {
      organizerDecision = "hold";
    }

    return {
      teamId: tId,
      teamName: team.teamName || `Team ${team.teamNumber}`,
      teamNumber: team.teamNumber,
      members: team.members,
      teamStatus: team.status,
      currentQualifiedRound: team.currentQualifiedRound || 1,
      hasSubmitted: !!roundSub,
      submission: roundSub ? {
        id: submission?._id,
        title: roundSub.title || submission?.title,
        description: roundSub.description || submission?.description,
        githubLink: roundSub.githubLink || submission?.githubLink,
        demoLink: roundSub.demoLink || submission?.demoLink,
        presentationLink: roundSub.presentationLink || submission?.presentationLink,
        submittedAt: roundSub.submittedAt || submission?.submittedAt,
        status: submission?.status,
      } : null,
      judgeEvaluations: teamEvalScores.map((es) => ({
        id: es._id,
        judgeId: es.judge?._id || es.judge,
        judgeName: es.judge?.name || "Judge",
        totalScore: es.totalScore,
        criterionScores: es.criterionScores,
        remarks: es.overallComment || es.remarks,
        status: es.status,
        submittedAt: es.submittedAt,
      })),
      judgment: judgment ? {
        id: judgment._id,
        judgeName: judgment.judge?.name || "Judge",
        totalScore: judgment.totalScore,
        decision: judgment.decision,
        decisionConfidence: judgment.decisionConfidence,
        notes: judgment.notes,
        overridden: judgment.overridden,
        status: judgment.status,
        finalizedAt: judgment.finalizedAt,
      } : null,
      judgeScore,
      aiReport: aiReport ? {
        id: aiReport._id,
        totalScore: aiReport.totalScore,
        recommendation: aiReport.recommendation,
        confidence: aiReport.confidence,
        criterionScores: aiReport.criterionScores,
        originalityRisk: aiReport.originalityRisk,
        strengths: aiReport.strengths,
        concerns: aiReport.concerns,
        status: aiReport.status,
      } : null,
      aiScore,
      finalScore,
      organizerDecision,
      decisionReason,
      isDisqualified,
      disqualification: (isDisqualified || disqualification) ? {
        id: disqualification?._id,
        category: disqualification?.category || "rubric_failure",
        violatedRule: publishedEntry?.disqualificationRule || disqualification?.violatedRule || "General Competition Rules",
        explanation: disqualification?.explanation || publishedEntry?.disqualificationReason || decisionReason,
        evidence: disqualification?.evidenceDescription || "",
        decidedBy: disqualification?.decidedBy?.name || "Organizer",
        decidedAt: disqualification?.decidedAt || disqualification?.createdAt || new Date(),
      } : null,
      publishedRank: publishedEntry?.rank ?? null,
      publishedDisplayRank: publishedEntry?.displayRank ?? null,
    };
  });

  const rankable = candidates.filter((c) => c.organizerDecision !== "hold" && c.organizerDecision !== "disqualify");
  rankable.sort((a, b) => b.finalScore - a.finalScore);

  rankable.forEach((c, idx) => {
    if (idx === 0) {
      c.calculatedRank = 1;
    } else if (c.finalScore === rankable[idx - 1].finalScore) {
      c.calculatedRank = rankable[idx - 1].calculatedRank;
    } else {
      c.calculatedRank = idx + 1;
    }
  });

  candidates.forEach((c) => {
    c.effectiveRank = c.publishedRank ?? (c.organizerDecision === "disqualify" || c.organizerDecision === "hold" ? null : c.calculatedRank);
    c.effectiveDisplayRank = c.publishedDisplayRank ?? (c.organizerDecision === "disqualify" ? "Disqualified" : (c.organizerDecision === "hold" ? "Pending Review" : (c.calculatedRank ? String(c.calculatedRank) : "—")));
  });

  candidates.sort((a, b) => {
    if (a.organizerDecision === "disqualify" && b.organizerDecision !== "disqualify") return 1;
    if (b.organizerDecision === "disqualify" && a.organizerDecision !== "disqualify") return -1;
    if (a.organizerDecision === "hold" && b.organizerDecision !== "hold") return 1;
    if (b.organizerDecision === "hold" && a.organizerDecision !== "hold") return -1;
    return b.finalScore - a.finalScore;
  });

  const totalTeams = candidates.length;
  const submissionsReceived = candidates.filter((c) => c.hasSubmitted).length;
  const completedJudgeEvaluations = candidates.filter((c) => c.judgeScore !== null).length;
  const pendingJudgeEvaluations = candidates.filter((c) => c.hasSubmitted && c.judgeScore === null).length;
  const completedAiEvaluations = candidates.filter((c) => c.aiScore !== null).length;
  const qualifiedCount = candidates.filter((c) => c.organizerDecision === "advance").length;
  const eliminatedCount = candidates.filter((c) => c.organizerDecision === "eliminate").length;
  const disqualifiedCount = candidates.filter((c) => c.organizerDecision === "disqualify").length;
  const pendingDecisions = candidates.filter((c) => c.organizerDecision === "pending" || c.organizerDecision === "hold").length;

  const scoredCandidates = candidates.filter((c) => c.finalScore > 0);
  const avgFinalScore = scoredCandidates.length > 0
    ? Math.round((scoredCandidates.reduce((acc, c) => acc + c.finalScore, 0) / scoredCandidates.length) * 10) / 10
    : 0;

  const judgeScoresList = candidates.filter((c) => c.judgeScore !== null).map((c) => c.judgeScore);
  const avgJudgeScore = judgeScoresList.length > 0
    ? Math.round((judgeScoresList.reduce((acc, s) => acc + s, 0) / judgeScoresList.length) * 10) / 10
    : 0;

  const aiScoresList = candidates.filter((c) => c.aiScore !== null).map((c) => c.aiScore);
  const avgAiScore = aiScoresList.length > 0
    ? Math.round((aiScoresList.reduce((acc, s) => acc + s, 0) / aiScoresList.length) * 10) / 10
    : 0;

  const statistics = {
    totalTeams,
    submissionsReceived,
    pendingJudgeEvaluations,
    completedJudgeEvaluations,
    completedAiEvaluations,
    pendingDecisions,
    qualifiedCount,
    eliminatedCount,
    disqualifiedCount,
    avgFinalScore,
    avgJudgeScore,
    avgAiScore,
    highestScore: scoredCandidates.length > 0 ? Math.max(...scoredCandidates.map((c) => c.finalScore)) : 0,
    lowestScore: scoredCandidates.length > 0 ? Math.min(...scoredCandidates.map((c) => c.finalScore)) : 0,
  };

  return {
    round: {
      _id: reviewRound._id,
      roundNumber: reviewRound.roundNumber,
      title: reviewRound.title,
      description: reviewRound.description,
      status: reviewRound.status,
      submissionStatus: reviewRound.submissionStatus,
      isPublished: !!reviewRound.isPublished,
      evaluatorType: reviewRound.evaluatorType || "judge",
      humanWeightPercent: reviewRound.humanWeightPercent ?? 100,
      aiWeightPercent: reviewRound.aiWeightPercent ?? 0,
      completedAt: reviewRound.completedAt,
    },
    statistics,
    candidates,
    isPublished: !!reviewRound.isPublished,
    publishedAt: publishedResult?.publishedAt || reviewRound.completedAt || null,
    publishedVersion: publishedResult?.version || null,
    latestResult: publishedResult,
  };
};

// =============================================
// 7. setTeamRoundDecision
// =============================================
// Allows organizer alone to record advance, eliminate,
// disqualify, or hold decisions for a team in a round.
const setTeamRoundDecision = async (
  hackathonId,
  roundId,
  organizerUser,
  { teamId, decision, reason = "", disqualificationDetails = {} }
) => {
  await verifyOrganizerAccess(hackathonId, organizerUser._id);

  const reviewRound = await ReviewRound.findOne({ _id: roundId, hackathon: hackathonId });
  if (!reviewRound) {
    const err = new Error("Review round not found.");
    err.statusCode = 404;
    throw err;
  }

  const team = await Team.findOne({ _id: teamId, hackathon: hackathonId });
  if (!team) {
    const err = new Error("Team not found.");
    err.statusCode = 404;
    throw err;
  }

  const validDecisions = ["advance", "eliminate", "disqualify", "hold"];
  if (!validDecisions.includes(decision)) {
    const err = new Error(`Invalid decision: ${decision}. Must be one of: ${validDecisions.join(", ")}`);
    err.statusCode = 400;
    throw err;
  }

  const roundNum = reviewRound.roundNumber;
  const now = new Date();

  if (decision === "disqualify") {
    disqualificationService.validateMeaningfulReason(reason);

    const dqRecord = await disqualificationService.createOrganizerDisqualification({
      hackathonId,
      roundId: reviewRound._id,
      organizerUser,
      teamId,
      exactReason: reason,
      evidence:
        disqualificationDetails.evidence ||
        disqualificationDetails.evidenceDescription ||
        "Identified during round evaluation review.",
      notes: disqualificationDetails.notes || "",
    });

    const existingIdx = (team.roundStatus || []).findIndex((r) => r.roundNumber === roundNum);
    const statusObj = {
      roundNumber: roundNum,
      status: "disqualified",
      decisionReason: reason,
      evaluatedAt: now,
      qualifiedAt: null,
    };
    if (existingIdx >= 0) {
      team.roundStatus[existingIdx] = Object.assign(team.roundStatus[existingIdx], statusObj);
    } else {
      team.roundStatus.push(statusObj);
    }
    await team.save();

    await Submission.findOneAndUpdate(
      { hackathon: hackathonId, team: teamId },
      {
        $set: {
          status: "disqualified",
          organizerDecision: "disqualify",
          eliminationReason: reason,
          "roundSubmissions.$[elem].qualificationStatus": "disqualified",
        },
      },
      {
        arrayFilters: [{ "elem.roundNumber": roundNum }],
      }
    );

    await AuditLog.create({
      hackathon: hackathonId,
      round: roundId,
      actor: organizerUser._id,
      action: "TEAM_DISQUALIFIED",
      details: {
        teamId,
        roundNumber: roundNum,
        reason,
        violatedRule: disqualificationDetails.violatedRule,
        category: disqualificationDetails.category,
      },
    });

    // Notify team members of confirmed disqualification
    try {
      const { notifyMany } = require("./notificationService");
      const teamWithMembers = await Team.findById(teamId).select("members teamName");
      if (teamWithMembers && Array.isArray(teamWithMembers.members) && teamWithMembers.members.length > 0) {
        const recipientUserIds = teamWithMembers.members
          .map((m) => (m.user ? m.user.toString() : m.toString()))
          .filter(Boolean);
        if (recipientUserIds.length > 0) {
          await notifyMany(recipientUserIds, {
            hackathon: hackathonId,
            type: "team_disqualified",
            title: `Disqualification Notice — Round ${roundNum}`,
            body: `Team ${teamWithMembers.teamName || "Your team"} has been disqualified for Round ${roundNum}: ${reason}`,
            actionUrl: `/student/hackathons/${hackathonId}/results`,
          });
        }
      }
    } catch (notifErr) {
      console.warn(`[resultsService] Disqualification notification non-fatal failure: ${notifErr.message}`);
    }

    return {
      success: true,
      message: `Team ${team.teamName || team.teamNumber} disqualified with recorded explanation.`,
      teamId,
      decision: "disqualify",
      reason,
      disqualification: dqRecord,
    };
  }

  if (team.status === "disqualified") {
    team.status = "active";
  }

  let newStatus = "pending";
  if (decision === "advance") newStatus = "qualified";
  if (decision === "eliminate") newStatus = "not_qualified";
  if (decision === "hold") newStatus = "pending";

  const existingIdx = (team.roundStatus || []).findIndex((r) => r.roundNumber === roundNum);
  const statusObj = {
    roundNumber: roundNum,
    status: newStatus,
    decisionReason: reason || (decision === "advance" ? "Qualified by organizer" : decision === "eliminate" ? "Eliminated by organizer" : "Under review"),
    evaluatedAt: now,
    qualifiedAt: decision === "advance" ? now : null,
  };

  if (existingIdx >= 0) {
    team.roundStatus[existingIdx] = Object.assign(team.roundStatus[existingIdx], statusObj);
  } else {
    team.roundStatus.push(statusObj);
  }
  await team.save();

  await Submission.findOneAndUpdate(
    { hackathon: hackathonId, team: teamId },
    {
      $set: {
        organizerDecision: decision,
        eliminationReason: decision === "eliminate" ? reason : "",
        "roundSubmissions.$[elem].qualificationStatus": newStatus,
      },
    },
    {
      arrayFilters: [{ "elem.roundNumber": roundNum }],
    }
  );

  await AuditLog.create({
    hackathon: hackathonId,
    round: roundId,
    actor: organizerUser._id,
    action: decision === "advance" ? "TEAM_ADVANCED" : decision === "eliminate" ? "TEAM_ELIMINATED" : "TEAM_HELD",
    details: {
      teamId,
      roundNumber: roundNum,
      decision,
      reason,
    },
  });

  return {
    success: true,
    message: `Team decision recorded: ${decision}.`,
    teamId,
    decision,
    reason,
  };
};

// =============================================
// 8. publishRoundResults
// =============================================
// Officially publishes results for a specific review round.
// Creates a versioned RoundResult, promotes qualified teams,
// and preserves all earlier round results.
const publishRoundResults = async (hackathonId, roundId, organizerId) => {
  await verifyOrganizerAccess(hackathonId, organizerId);

  const reviewRound = await ReviewRound.findOne({ _id: roundId, hackathon: hackathonId });
  if (!reviewRound) {
    const err = new Error("Review round not found.");
    err.statusCode = 404;
    throw err;
  }

  const overview = await getRoundResultsOverview(hackathonId, roundId, organizerId);
  const { candidates } = overview;

  if (candidates.length === 0) {
    const err = new Error("No teams found in this round to publish results for.");
    err.statusCode = 400;
    throw err;
  }

  const leaderboard = candidates.map((c) => ({
    rank: (c.organizerDecision === "disqualify" || c.organizerDecision === "hold") ? null : (c.calculatedRank || null),
    displayRank: c.effectiveDisplayRank || (c.organizerDecision === "disqualify" ? "Disqualified" : (c.organizerDecision === "hold" ? "Pending Review" : String(c.calculatedRank || "—"))),
    team: c.teamId,
    submission: c.submission?.id || null,
    aiReport: c.aiReport?.id || null,
    judgment: c.judgment?.id || null,
    totalScore: c.finalScore ?? 0,
    judgeScore: c.judgeScore ?? null,
    aiScore: c.aiScore ?? null,
    decision: c.organizerDecision === "advance" ? "advance" : c.organizerDecision === "eliminate" ? "eliminate" : c.organizerDecision === "disqualify" ? "disqualify" : "hold",
    disqualificationReason: c.disqualification?.explanation || (c.organizerDecision === "disqualify" ? c.decisionReason : ""),
    disqualificationRule: c.disqualification?.violatedRule || "",
    organizerReason: c.decisionReason || "",
    criterionBreakdown: c.aiReport?.criterionScores || [],
    improvementSuggestions: c.aiReport?.improvementSuggestions || [],
    overridden: c.judgment?.overridden || false,
    notes: c.judgment?.notes || c.decisionReason || "",
  }));

  const statistics = buildStatistics(leaderboard);
  statistics.disqualified = leaderboard.filter((e) => e.decision === "disqualify").length;

  const nextVersion = await determineNextVersion(reviewRound._id);
  const now = new Date();

  await RoundResult.updateMany(
    { reviewRound: reviewRound._id, isLatest: true },
    { $set: { isLatest: false, status: "archived" } }
  );

  const newResult = await RoundResult.create({
    hackathon: hackathonId,
    reviewRound: reviewRound._id,
    version: nextVersion,
    isLatest: true,
    status: "published",
    leaderboard,
    statistics,
    publishedBy: organizerId,
    publishedAt: now,
  });

  const nextRoundNumber = reviewRound.roundNumber + 1;
  const advancedEntries = leaderboard.filter((e) => e.decision === "advance");
  for (const entry of advancedEntries) {
    await Team.findByIdAndUpdate(entry.team, {
      $max: { currentQualifiedRound: nextRoundNumber },
    });
  }

  const totalRoundsCount = await ReviewRound.countDocuments({ hackathon: hackathonId }).catch(() => 0);
  const isFinalRound =
    totalRoundsCount > 0 && Number(reviewRound.roundNumber || 1) >= Number(totalRoundsCount);

  const { markRoundResultsPublishedAndComplete } = require("./roundLifecycleService");
  await markRoundResultsPublishedAndComplete(hackathonId, reviewRound._id, organizerId, {
    now,
    markCompleted: isFinalRound,
  });

  const hackathon = await Hackathon.findById(hackathonId);

  await AuditLog.create({
    hackathon: hackathonId,
    round: roundId,
    actor: organizerId,
    action: "RESULTS_PUBLISHED",
    details: {
      roundNumber: reviewRound.roundNumber,
      version: nextVersion,
      totalTeams: leaderboard.length,
      advanced: statistics.advanced,
      eliminated: statistics.eliminated,
      disqualified: statistics.disqualified,
    },
  });

  // Dispatch notifications to affected team members
  try {
    const { notifyMany } = require("./notificationService");
    for (const entry of leaderboard) {
      const teamDoc = await Team.findById(entry.team).select("members teamName");
      if (teamDoc && Array.isArray(teamDoc.members) && teamDoc.members.length > 0) {
        const recipientUserIds = teamDoc.members
          .map((m) => (m.user ? m.user.toString() : m.toString()))
          .filter(Boolean);

        if (recipientUserIds.length > 0) {
          const statusMessage =
            entry.decision === "advance"
              ? `Congratulations! Team ${teamDoc.teamName || "Your team"} has qualified for Round ${nextRoundNumber}.`
              : entry.decision === "disqualify"
              ? `Notice: Team ${teamDoc.teamName || "Your team"} was disqualified in Round ${reviewRound.roundNumber}. Check your results for details.`
              : `Round ${reviewRound.roundNumber} results have been published for Team ${teamDoc.teamName || "Your team"}.`;

          await notifyMany(recipientUserIds, {
            hackathon: hackathonId,
            type: "results_published",
            title: `Round ${reviewRound.roundNumber} Results Published`,
            body: statusMessage,
            actionUrl: `/student/hackathons/${hackathonId}/results`,
          });
        }
      }
    }
  } catch (notifErr) {
    console.warn(`[resultsService] Notification dispatch non-fatal failure: ${notifErr.message}`);
  }

  return await RoundResult.findById(newResult._id)
    .populate("reviewRound", "title roundNumber")
    .populate("publishedBy", "name email")
    .populate({
      path: "leaderboard.team",
      select: "teamName teamNumber members",
    });
};

// =============================================
// 9. getStudentRoundResults
// =============================================
// Returns student-facing round-by-round standing history.
// Hides unpublished organizer deliberations, and transparently
// presents disqualification rationale when applicable.
const getStudentRoundResults = async (hackathonId, studentId) => {
  const Registration = require("../models/Registration");
  const registration = await Registration.findOne({
    hackathon: hackathonId,
    student: studentId,
    status: { $in: ["registered", "approved"] },
  }).select("team");

  if (!registration) {
    const err = new Error("You are not an approved participant in this hackathon.");
    err.statusCode = 403;
    throw err;
  }

  if (!registration.team) {
    return {
      hasTeam: false,
      team: null,
      rounds: [],
    };
  }

  const team = await Team.findById(registration.team).select(
    "_id teamName teamNumber status currentQualifiedRound roundStatus"
  );
  if (!team) {
    return {
      hasTeam: false,
      team: null,
      rounds: [],
    };
  }

  const hackathon = await Hackathon.findById(hackathonId).select("title currentReviewRound status");
  const reviewRounds = await ReviewRound.find({ hackathon: hackathonId }).sort({ roundNumber: 1 });
  const submission = await Submission.findOne({ hackathon: hackathonId, team: team._id });
  const disqualification = await Disqualification.findOne({
    hackathon: hackathonId,
    team: team._id,
    status: "confirmed",
  });

  const roundsList = [];

  for (const round of reviewRounds) {
    const roundNum = round.roundNumber;
    const roundSub = submission?.roundSubmissions?.find((rs) => rs.roundNumber === roundNum) ||
      (submission?.roundNumber === roundNum ? submission : null);

    const roundStatus = (team.roundStatus || []).find((rs) => rs.roundNumber === roundNum);

    const publishedResult = await RoundResult.findOne({
      hackathon: hackathonId,
      reviewRound: round._id,
      isLatest: true,
      status: "published",
    });

    if (publishedResult) {
      const entry = publishedResult.leaderboard.find(
        (e) => (e.team?._id || e.team).toString() === team._id.toString()
      );

      let aiDetails = null;
      if (entry?.aiReport) {
        try {
          aiDetails = await AIReport.findById(entry.aiReport)
            .select("criterionScores executiveSummary improvementSuggestions missingInformation overallConfidence domain totalScore evaluationCompleteness scoredMax unverifiedMax verifiedCoveragePct problemAlignment problemUnderstanding submissionRequirementCoverage repositoryMetadata executionSummary claimedVsImplementedMatrix round2Report mentorFeedbackUsed sourceAttributionSummary")
            .lean();
        } catch (_) {}
      }

      let executionSummary = aiDetails?.executionSummary || null;
      let mentorObservations = [];
      if (roundNum >= 2) {
        try {
          const ExecutionJob = require("../models/ExecutionJob");
          const MentorFeedback = require("../models/MentorFeedback");
          const [execDoc, mentorDocs] = await Promise.all([
            !executionSummary
              ? ExecutionJob.findOne({ hackathon: hackathonId, team: team._id, roundNumber: roundNum })
                  .sort({ createdAt: -1 })
                  .select("jobId status sourceUrl sourceBranch sourceRevision detectedRuntime installResult buildResult testResult smokeTestResult runtimeResult evidence.limitations durationMs")
                  .lean()
              : Promise.resolve(null),
            MentorFeedback.find({
              hackathon: hackathonId,
              team: team._id,
              isSharedWithTeam: { $ne: false },
              $or: [{ reviewRound: round._id }, { roundNumber: roundNum }],
            })
              .populate("mentor", "name")
              .sort({ createdAt: -1 })
              .lean(),
          ]);

          if (!executionSummary && execDoc) {
            executionSummary = {
              jobId: execDoc.jobId,
              status: execDoc.status,
              detectedRuntime: execDoc.detectedRuntime,
              installStatus: execDoc.installResult?.status || "pending",
              buildResult: execDoc.buildResult,
              testResult: execDoc.testResult,
              smokeTestResult: execDoc.smokeTestResult,
              runtimeResult: execDoc.runtimeResult,
              limitations: execDoc.evidence?.limitations || [],
            };
          }

          mentorObservations = (mentorDocs || []).map((mf) => ({
            feedbackId: String(mf._id),
            mentorName: mf.mentor?.name || mf.observationAttribution?.authorName || "Assigned Mentor",
            category: mf.category || "observation",
            attributionLabel: "Mentor Observation (Non-Scoring)",
            overallGuidanceNote: mf.overallGuidanceNote || "",
            strengthsObserved: mf.strengthsObserved || [],
            concernsRaised: mf.concernsRaised || [],
            technicalSuggestions: mf.technicalSuggestions || [],
            improvementRecommendations: mf.improvementRecommendations || [],
            attachments: (mf.attachments || []).map((a) => ({
              attachmentId: a.attachmentId,
              fileName: a.fileName,
              fileType: a.fileType,
              sizeBytes: a.sizeBytes,
            })),
            createdAt: mf.createdAt,
          }));
        } catch (_) {}
      }

      const isFinalRound = roundNum >= reviewRounds.length;
      const decision = entry ? entry.decision : (roundStatus?.status === "qualified" ? "advance" : roundStatus?.status === "not_qualified" ? "eliminate" : roundStatus?.status === "disqualified" ? "disqualify" : "hold");
      const isDisqualified = decision === "disqualify" || team.status === "disqualified" || roundStatus?.status === "disqualified";

      roundsList.push({
        roundId: round._id,
        roundNumber: roundNum,
        title: round.title,
        description: round.description,
        isPublished: true,
        publishedAt: publishedResult.publishedAt,
        version: publishedResult.version,
        isCorrection: Boolean(publishedResult.isCorrection),
        correctionReason: publishedResult.correctionReason || "",
        decision,
        displayStatus: isDisqualified
          ? "Disqualified"
          : decision === "advance"
          ? (isFinalRound ? "Finalist / Completed" : `Qualified for Round ${roundNum + 1}`)
          : decision === "eliminate"
          ? "Not Advanced"
          : "Pending Review",
        rank: entry?.rank ?? null,
        displayRank: entry?.displayRank ?? "—",
        totalTeams: publishedResult.statistics?.totalTeams || 0,
        finalScore: entry?.totalScore ?? null,
        judgeScore: entry?.judgeScore ?? null,
        aiScore: entry?.aiScore ?? null,
        isWildcard: Boolean(entry?.isWildcard),
        reasonCategory: entry?.reasonCategory || null,
        selectionReasons: entry?.selectionReasons || [],
        feedback: entry?.notes || roundStatus?.feedback || "",
        organizerReason: entry?.organizerReason || roundStatus?.decisionReason || "",
        criterionBreakdown: (entry?.criterionBreakdown && entry.criterionBreakdown.length > 0)
          ? entry.criterionBreakdown
          : (aiDetails?.criterionScores || []),
        evidenceCitations: entry?.evidenceCitations || [],
        strengths: aiDetails?.executiveSummary?.verifiedCapabilities ||
          (aiDetails?.round2Report?.["14_rubricBreakdownAndRecommendations"]?.keyStrengths || []).map((x) => x.title ? `${x.title}: ${x.detail}` : String(x)),
        weaknesses: aiDetails?.executiveSummary?.majorGaps ||
          (aiDetails?.round2Report?.["14_rubricBreakdownAndRecommendations"]?.criticalIssues || []).map((x) => x.title ? `${x.title}: ${x.detail}` : String(x)),
        improvementSuggestions: (entry?.improvementSuggestions && entry.improvementSuggestions.length > 0)
          ? entry.improvementSuggestions
          : (aiDetails?.improvementSuggestions || []),
        evaluationCompleteness: aiDetails?.evaluationCompleteness || "full",
        scoredMax: aiDetails?.scoredMax ?? null,
        unverifiedMax: aiDetails?.unverifiedMax ?? 0,
        verifiedCoveragePct: aiDetails?.verifiedCoveragePct ?? 100,
        repoProvenance: roundNum >= 2
          ? (aiDetails?.repositoryMetadata || {
              githubLink: roundSub?.githubLink || "",
              branch: roundSub?.branch || "",
              commitSha: roundSub?.commitSha || "",
              visibility: roundSub?.repoVisibility || "",
            })
          : null,
        executionSummary: roundNum >= 2 ? executionSummary : null,
        problemAlignment:
          roundNum >= 2
            ? (aiDetails?.round2Report?.["7_problemStatementAlignment"] || null)
            : (aiDetails?.problemAlignment
                ? {
                    assignedProblemTitle: aiDetails.problemAlignment.assignedProblemTitle || "",
                    overallRelevance: aiDetails.problemAlignment.overallRelevance || "",
                    relevanceCategory: aiDetails.problemAlignment.relevanceCategory || "",
                    addressedRequirements: aiDetails.problemAlignment.addressedRequirements || [],
                    missedRequirements: aiDetails.problemAlignment.missedRequirements || [],
                    summary: aiDetails.problemUnderstanding?.problemSummary || "",
                  }
                : null),
        claimedVsImplementedMatrix: roundNum >= 2 ? (aiDetails?.claimedVsImplementedMatrix || []) : [],
        mentorObservations: roundNum >= 2 ? mentorObservations : [],
        hasSubmitted: !!roundSub,
        disqualification: isDisqualified
          ? {
              category: disqualification?.category || "rubric_failure",
              violatedRule: entry?.disqualificationRule || disqualification?.violatedRule || "Competition Rules",
              explanation: entry?.disqualificationReason || disqualification?.explanation || roundStatus?.decisionReason || "Disqualified by organizer",
              evidence: disqualification?.evidenceDescription || "",
              decidedAt: disqualification?.decidedAt || publishedResult.publishedAt,
            }
          : null,
      });
    } else {
      const isEligible = (team.currentQualifiedRound || 1) >= roundNum;
      const isTeamDisqualified = team.status === "disqualified";

      roundsList.push({
        roundId: round._id,
        roundNumber: roundNum,
        title: round.title,
        description: round.description,
        isPublished: false,
        publishedAt: null,
        decision: isTeamDisqualified ? "disqualify" : "awaiting_results",
        displayStatus: isTeamDisqualified
          ? "Disqualified"
          : round.status === "upcoming"
          ? "Upcoming"
          : roundSub
          ? "Evaluation In Progress"
          : isEligible
          ? "Submission Open"
          : "Locked",
        rank: null,
        displayRank: "—",
        totalTeams: 0,
        finalScore: null,
        judgeScore: null,
        aiScore: null,
        feedback: "",
        organizerReason: "",
        hasSubmitted: !!roundSub,
        message: isTeamDisqualified
          ? (disqualification?.explanation || "Team has been disqualified by organizer.")
          : round.status === "upcoming"
          ? "This round has not started yet."
          : roundSub
          ? "Your submission is undergoing evaluation. Official results will be published once finalized by the organizer."
          : "Awaiting submission.",
        disqualification: isTeamDisqualified && disqualification
          ? {
              category: disqualification.category || "rubric_failure",
              violatedRule: disqualification.violatedRule || "Competition Rules",
              explanation: disqualification.explanation || "Disqualified by organizer",
              evidence: disqualification.evidenceDescription || "",
              decidedAt: disqualification.decidedAt,
            }
          : null,
      });
    }
  }

  return {
    hackathon: {
      id: hackathon._id,
      title: hackathon.title,
      status: hackathon.status,
    },
    team: {
      id: team._id,
      teamName: team.teamName,
      teamNumber: team.teamNumber,
      status: team.status,
      currentQualifiedRound: team.currentQualifiedRound || 1,
    },
    rounds: roundsList,
  };
};


// Export all public service functions
module.exports = {
  publishResults,
  getLatestResults,
  getResultHistory,
  getTeamResult,
  getMyResult,
  buildLeaderboard,
  calculateEntryScore,
  getRoundResultsOverview,
  setTeamRoundDecision,
  publishRoundResults,
  getStudentRoundResults,
};
