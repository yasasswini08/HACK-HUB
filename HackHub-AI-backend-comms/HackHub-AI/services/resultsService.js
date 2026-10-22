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

  if (evaluatorType === "ai") {
    return aiScore !== null ? aiScore : (humanScore !== null ? humanScore : 0);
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
// current or most recent review round.
// Returns null if no results have been published yet.
const getLatestResults = async (hackathonId, userId) => {
  const hackathon = await Hackathon.findById(hackathonId);
  if (!hackathon) {
    const err = new Error("Hackathon not found.");
    err.statusCode = 404;
    throw err;
  }

  // Find the current review round (active or most recently completed)
  const reviewRound = await verifyReviewRound(hackathon).catch(() => null);
  if (!reviewRound) return null;

  const result = await RoundResult.findOne({
    hackathon: hackathonId,
    reviewRound: reviewRound._id,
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
const getTeamResult = async (hackathonId, teamId) => {
  const hackathon = await Hackathon.findById(hackathonId);
  if (!hackathon) {
    const err = new Error("Hackathon not found.");
    err.statusCode = 404;
    throw err;
  }

  const reviewRound = await verifyReviewRound(hackathon).catch(() => null);
  if (!reviewRound) return null;

  // Find the latest published result for this round
  const result = await RoundResult.findOne({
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
const getMyResult = async (hackathonId, studentId) => {
  // Look up the student's registration in this hackathon.
  // Registration is the authoritative source of:
  //   - participant approval status
  //   - which team the student belongs to (registration.team)
  // Using registration.team avoids a second DB query into Team.members.
  const Registration = require("../models/Registration");
  const registration = await Registration.findOne({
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

  if (!registration.team) {
    // Student is approved but not yet assigned to a team
    return null;
  }

  // Delegate to getTeamResult — reuse all existing logic
  // registration.team is the ObjectId of the student's team
  return getTeamResult(hackathonId, registration.team);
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
};
