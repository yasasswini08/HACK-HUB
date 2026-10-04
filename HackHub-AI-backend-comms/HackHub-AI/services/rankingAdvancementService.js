// =============================================
//      HackHub AI — Ranking & Advancement Service
// =============================================
// Integrates with Python AI Ranking Engine, handles
// organizer approvals, overrides, and result publishing.
// =============================================

const Hackathon = require("../models/Hackathon");
const ReviewRound = require("../models/ReviewRound");
const Team = require("../models/Team");
const Submission = require("../models/Submission");
const AIReport = require("../models/AIReport");
const RoundResult = require("../models/RoundResult");
const AuditLog = require("../models/AuditLog");
const pythonAiClient = require("./pythonAiClient");
const { notifyMany } = require("./notificationService");

/**
 * Computes Top-N AI Recommended Finalists using the Python AI Service.
 */
async function computeRoundRankings(hackathonId, roundId) {
  const round = await ReviewRound.findOne({ _id: roundId, hackathon: hackathonId });
  if (!round) {
    const err = new Error("Round not found");
    err.statusCode = 404;
    throw err;
  }

  // Fetch all AI reports for this round
  const reports = await AIReport.find({ hackathon: hackathonId, reviewRound: roundId })
    .populate("team", "_id teamName teamNumber");

  const candidates = [];
  for (const rep of reports) {
    const passedMandatory = !rep.criterionScores.some((cs) => cs.mandatory && cs.score < (cs.passingScore || 0));
    candidates.push({
      teamId: String(rep.team._id || rep.team),
      teamName: rep.team.teamName || `Team ${rep.team.teamNumber || rep.team}`,
      overallScore: rep.totalScore || 0,
      maxScore: 100,
      percentage: rep.totalScore || 0,
      confidence: rep.confidence || 0.85,
      recommendation: rep.recommendation || "HOLD",
      criteriaScores: (rep.criterionScores || []).map((cs) => ({
        criterion: cs.name || cs.key,
        criterionKey: cs.key,
        score: cs.score,
        maxScore: cs.maxScore,
        passingScore: cs.passingScore || 0,
        passed: cs.score >= (cs.passingScore || 0),
        mandatory: cs.mandatory || false,
        confidence: cs.confidence || 0.85,
        evidence: cs.evidence || [],
        evidenceType: cs.evidenceType || "OBSERVED",
        strengths: cs.strengths || [],
        concerns: cs.concerns || [],
        missingRequirements: cs.missingRequirements || [],
        explanation: cs.feedback || cs.explanation || "",
      })),
      conflicts: (rep.conflicts || []).map((c) => (typeof c === "string" ? c : c.description || c.type || JSON.stringify(c))),
      originalityRisk: rep.originalityRisk || "LOW",
      passedMandatory,
    });
  }

  // Call Python AI Service
  let rankResponse;
  try {
    rankResponse = await pythonAiClient.rankCandidates({
      hackathonId: String(hackathonId),
      roundId: String(roundId),
      finalistCount: round.finalistCount || 10,
      candidates,
    });
  } catch (err) {
    console.warn(`[RankingService] Python ranking call fallback: ${err.message}`);
    // Safe deterministic fallback if Python is unavailable
    candidates.sort((a, b) => b.percentage - a.percentage);
    const finalistCount = round.finalistCount || 10;
    const finalists = candidates.slice(0, finalistCount).map((c, i) => ({
      rank: i + 1,
      teamId: c.teamId,
      teamName: c.teamName,
      overallScore: c.overallScore,
      effectiveScore: c.percentage,
      percentage: c.percentage,
      confidence: c.confidence,
      recommendation: c.recommendation,
      isRecommendedFinalist: true,
      conflicts: c.conflicts,
      originalityRisk: c.originalityRisk,
      criteriaBreakdown: {},
    }));
    const nonFinalists = candidates.slice(finalistCount).map((c, i) => ({
      rank: finalistCount + i + 1,
      teamId: c.teamId,
      teamName: c.teamName,
      overallScore: c.overallScore,
      effectiveScore: c.percentage,
      percentage: c.percentage,
      confidence: c.confidence,
      recommendation: c.recommendation,
      isRecommendedFinalist: false,
      conflicts: c.conflicts,
      originalityRisk: c.originalityRisk,
      criteriaBreakdown: {},
    }));
    rankResponse = {
      hackathonId,
      roundId,
      finalistCount,
      totalCandidates: candidates.length,
      finalists,
      nonFinalists,
      cutoffScore: finalists.length ? finalists[finalists.length - 1].percentage : 0,
    };
  }

  if (rankResponse) {
    rankResponse.finalistsCount = rankResponse.finalistCount;
  }
  return rankResponse;
}

/**
 * Organizer overrides or decides advancement for a team.
 */
async function recordAdvancementDecision(hackathonId, roundId, organizerId, teamId, decision, reason = "") {
  const team = await Team.findOne({ _id: teamId, hackathon: hackathonId });
  if (!team) {
    const err = new Error("Team not found");
    err.statusCode = 404;
    throw err;
  }

  const aiReport = await AIReport.findOne({ hackathon: hackathonId, reviewRound: roundId, team: teamId });
  const aiRec = aiReport ? aiReport.recommendation : "HOLD";
  const isOverride = (decision === "advance" && aiRec !== "ADVANCE") || (decision === "eliminate" && aiRec === "ADVANCE");

  // Update submission status and organizerDecision
  await Submission.findOneAndUpdate(
    { hackathon: hackathonId, team: teamId },
    {
      $set: {
        organizerDecision: decision,
        eliminationReason: decision === "eliminate" ? reason : "",
        status: decision === "advance" ? "advanced_to_judging" : decision === "eliminate" ? "eliminated" : "screening",
      },
    }
  );

  // Update team status if eliminated
  if (decision === "eliminate") {
    team.status = "eliminated";
    await team.save();
  }

  // Audit log
  await AuditLog.create({
    hackathon: hackathonId,
    round: roundId,
    actor: organizerId,
    action: isOverride ? "ORGANIZER_OVERRIDE" : decision === "advance" ? "TEAM_ADVANCED" : "TEAM_ELIMINATED",
    details: {
      teamId,
      decision,
      aiRecommendation: aiRec,
      isOverride,
      reason,
    },
  });

  return {
    success: true,
    teamId,
    decision: {
      organizerDecision: decision,
      overrideReason: reason,
      isOverride,
      aiRecommendation: aiRec,
    },
    aiRecommendation: aiRec,
    isOverride,
    reason,
  };
}

/**
 * Publishes final round results to students.
 */
async function publishRoundResults(hackathonId, roundId, organizerId) {
  const round = await ReviewRound.findOne({ _id: roundId, hackathon: hackathonId });
  if (!round) {
    const err = new Error("Round not found");
    err.statusCode = 404;
    throw err;
  }

  // Mark round completed
  round.status = "completed";
  round.completedAt = new Date();
  await round.save();

  // Mark latest RoundResult as published
  await RoundResult.updateMany(
    { hackathon: hackathonId, reviewRound: roundId },
    { $set: { status: "published", publishedBy: organizerId, publishedAt: new Date() } }
  );

  await AuditLog.create({
    hackathon: hackathonId,
    round: roundId,
    actor: organizerId,
    action: "RESULTS_PUBLISHED",
    details: { roundNumber: round.roundNumber, title: round.title },
  });

  return { success: true, message: "Round results published successfully.", round };
}

module.exports = {
  computeRoundRankings,
  getRoundRankings: computeRoundRankings,
  recordAdvancementDecision,
  publishRoundResults,
};
