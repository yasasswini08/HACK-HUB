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
const QualificationRule = require("../models/QualificationRule");
const EvaluationScore = require("../models/EvaluationScore");
const Judgment = require("../models/Judgment");
const pythonAiClient = require("./pythonAiClient");
const { notifyMany } = require("./notificationService");
const User = require("../models/User");

/**
 * Computes Top-N AI Recommended Finalists using the Python AI Service.
 */
async function computeRoundRankings(hackathonId, roundId, actorUser = null) {
  const hackathon = await Hackathon.findById(hackathonId).select("organizer assignedJudges").lean();
  if (!hackathon) {
    const err = new Error("Hackathon not found");
    err.statusCode = 404;
    throw err;
  }
  if (actorUser) {
    const uid = String(actorUser._id || actorUser);
    const isOwner = hackathon.organizer && String(hackathon.organizer) === uid;
    const isJudge = (hackathon.assignedJudges || []).some((j) => String(j) === uid);
    if (actorUser.role !== "admin" && !isOwner && !(actorUser.role === "judge" && isJudge)) {
      const err = new Error("Not authorized to access rankings for this hackathon.");
      err.statusCode = 403;
      throw err;
    }
  }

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
    const passedMandatory = !rep.criterionScores.some(
      (cs) => cs.mandatory && cs.verified !== false && cs.score !== null && cs.score !== undefined && cs.score < (cs.passingScore || 0)
    );
    const repScore = rep.totalScore !== null && rep.totalScore !== undefined ? Number(rep.totalScore) : null;
    candidates.push({
      teamId: String(rep.team._id || rep.team),
      teamName: rep.team.teamName || `Team ${rep.team.teamNumber || rep.team}`,
      overallScore: repScore,
      maxScore: 100,
      percentage: repScore,
      confidence: rep.overallConfidence ?? rep.confidence ?? 0.85,
      recommendation: String(rep.recommendation || "hold").toUpperCase(),
      criteriaScores: (rep.criterionScores || []).map((cs) => ({
        criterion: cs.name || cs.key,
        criterionKey: cs.key,
        score: cs.score,
        maxScore: cs.maxScore,
        passingScore: cs.passingScore || 0,
        passed: cs.score !== null && cs.score !== undefined ? cs.score >= (cs.passingScore || 0) : false,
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
      originalityRisk: rep.originality?.riskLevel || rep.originalityRisk || "LOW",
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
    candidates.sort((a, b) => (b.percentage ?? -1) - (a.percentage ?? -1));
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
  const hackathon = await Hackathon.findById(hackathonId).select("organizer").lean();
  if (!hackathon) {
    const err = new Error("Hackathon not found");
    err.statusCode = 404;
    throw err;
  }
  const actorId = String(organizerId?._id || organizerId || "");
  let isAdmin = organizerId?.role === "admin";
  if (!isAdmin && actorId && String(hackathon.organizer) !== actorId) {
    const u = await User.findById(actorId).select("role").lean();
    isAdmin = u?.role === "admin";
  }
  if (!isAdmin && String(hackathon.organizer) !== actorId) {
    const err = new Error("Not authorized: only the hackathon organizer can record advancement decisions.");
    err.statusCode = 403;
    throw err;
  }

  const team = await Team.findOne({ _id: teamId, hackathon: hackathonId });
  if (!team) {
    const err = new Error("Team not found");
    err.statusCode = 404;
    throw err;
  }

  const round = await ReviewRound.findOne({ _id: roundId, hackathon: hackathonId });
  const roundNum = round ? round.roundNumber : 1;
  const nextRoundNumber = roundNum + 1;

  const aiReport = await AIReport.findOne({ hackathon: hackathonId, reviewRound: roundId, team: teamId });
  const aiRec = String(aiReport?.recommendation || "hold").toLowerCase();
  const isOverride = (decision === "advance" && aiRec !== "advance") || (decision === "eliminate" && aiRec === "advance");

  // Update submission status and organizerDecision
  await Submission.findOneAndUpdate(
    { hackathon: hackathonId, team: teamId },
    {
      $set: {
        organizerDecision: decision,
        eliminationReason: decision === "eliminate" ? reason : "",
        status: decision === "advance" ? "advanced_to_judging" : decision === "eliminate" ? "eliminated" : "screening",
        "roundSubmissions.$[elem].qualificationStatus": decision === "advance" ? "qualified" : "not_qualified",
      },
    },
    {
      arrayFilters: [{ "elem.roundNumber": roundNum }],
    }
  );

  const now = new Date();
  // Update team status and round qualification
  if (decision === "advance") {
    team.currentQualifiedRound = Math.max(team.currentQualifiedRound || 1, nextRoundNumber);
    const existingIdx = (team.roundStatus || []).findIndex((r) => r.roundNumber === roundNum);
    const statusObj = {
      roundNumber: roundNum,
      status: "qualified",
      decisionReason: reason || "Advanced by organizer",
      qualifiedAt: now,
    };
    if (existingIdx >= 0) {
      team.roundStatus[existingIdx] = Object.assign(team.roundStatus[existingIdx], statusObj);
    } else {
      team.roundStatus.push(statusObj);
    }
    await team.save();
  } else if (decision === "eliminate") {
    team.status = "eliminated";
    const existingIdx = (team.roundStatus || []).findIndex((r) => r.roundNumber === roundNum);
    const statusObj = {
      roundNumber: roundNum,
      status: "not_qualified",
      decisionReason: reason || "Eliminated by organizer",
      qualifiedAt: null,
    };
    if (existingIdx >= 0) {
      team.roundStatus[existingIdx] = Object.assign(team.roundStatus[existingIdx], statusObj);
    } else {
      team.roundStatus.push(statusObj);
    }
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
      nextRoundNumber: decision === "advance" ? nextRoundNumber : null,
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
 * Finalizes qualification decisions for a round using the organizer's configured rule.
 * Promotes qualified teams, records round standings, closes submissions, and completes the round.
 */
async function finalizeRoundQualification(hackathonId, roundId, organizerId, config = {}) {
  const hackathon = await Hackathon.findById(hackathonId);
  if (!hackathon) {
    const err = new Error("Hackathon not found");
    err.statusCode = 404;
    throw err;
  }
  if (hackathon.organizer.toString() !== organizerId.toString()) {
    const err = new Error("Not authorized. Only the organizer can finalize qualification.");
    err.statusCode = 403;
    throw err;
  }

  const round = await ReviewRound.findOne({ _id: roundId, hackathon: hackathonId });
  if (!round) {
    const err = new Error("Review round not found");
    err.statusCode = 404;
    throw err;
  }

  const {
    ruleType = "minimum_score",
    minimumScore = 60,
    topN = 10,
    topPercentage = 50,
    manualDecisions = [], // [{ teamId, decision: "advance" | "eliminate", reason }]
  } = config;

  // Find all active teams in this hackathon
  const teams = await Team.find({ hackathon: hackathonId, status: { $ne: "eliminated" } });

  // Gather evaluation scores for each team in this round
  const teamScores = [];
  for (const t of teams) {
    // 1. Check AI reports
    const aiReport = await AIReport.findOne({ hackathon: hackathonId, reviewRound: roundId, team: t._id });
    // 2. Check multi-judge/jury submitted evaluation scores
    const judgeScores = await EvaluationScore.find({ hackathon: hackathonId, reviewRound: roundId, team: t._id, status: "submitted" });
    // 3. Check single judgment
    const judgment = await Judgment.findOne({ reviewRound: roundId, team: t._id });

    let score = 0;
    let evalSource = "none";
    let feedback = "";

    const isRound1 = Number(round.roundNumber || 1) === 1 || round.roundType === "preliminary";
    const evaluatorType = isRound1 ? "ai" : (round.evaluatorType || "judge");
    const humanWeight = round.humanWeightPercent ?? 100;
    const aiWeight = round.aiWeightPercent ?? 0;

    const validJudgeScores = (judgeScores || []).filter(
      (js) => js && js.totalScore !== undefined && js.totalScore !== null && Number.isFinite(Number(js.totalScore))
    );
    const judgeAvg = validJudgeScores.length > 0
      ? Math.round(validJudgeScores.reduce((acc, js) => acc + Number(js.totalScore), 0) / validJudgeScores.length)
      : (judgment?.totalScore !== undefined && judgment.totalScore !== null && Number.isFinite(Number(judgment.totalScore))
          ? Number(judgment.totalScore)
          : null);
    const rawAiScore = aiReport
      ? (aiReport.totalScore !== undefined && aiReport.totalScore !== null
          ? aiReport.totalScore
          : (aiReport.score !== undefined && aiReport.score !== null ? aiReport.score : null))
      : null;
    const aiScore = rawAiScore !== null && Number.isFinite(Number(rawAiScore)) ? Number(rawAiScore) : null;

    if (isRound1 || evaluatorType === "ai") {
      // Round 1 and AI-evaluated rounds are strictly AI-only — never fall back to judge or mentor scores.
      if (aiScore !== null) {
        score = aiScore;
        evalSource = "ai";
        feedback = aiReport.overallFeedback || aiReport.summary || aiReport.recommendation || "";
      }
    } else if (evaluatorType === "hybrid") {
      if (judgeAvg !== null && aiScore !== null) {
        score = Math.round((judgeAvg * humanWeight + aiScore * aiWeight) / 100);
        evalSource = "hybrid";
        feedback = `Hybrid evaluation (${humanWeight}% Judge, ${aiWeight}% AI)`;
      } else if (judgeAvg !== null) {
        score = judgeAvg;
        evalSource = "judges";
        feedback = judgment?.notes || "";
      } else if (aiScore !== null) {
        score = aiScore;
        evalSource = "ai";
        feedback = aiReport?.overallFeedback || "";
      }
    } else {
      // Default: judge authoritative
      if (judgeAvg !== null) {
        score = judgeAvg;
        evalSource = judgeScores && judgeScores.length > 0 ? "judges" : "judge_decision";
        feedback = (judgeScores && judgeScores.length > 0)
          ? judgeScores.map((j) => j.remarks).filter(Boolean).join("; ")
          : (judgment?.notes || judgment?.decisionRemarks || "");
      } else if (aiScore !== null) {
        score = aiScore;
        evalSource = "ai";
        feedback = aiReport.overallFeedback || aiReport.summary || aiReport.recommendation || "";
      }
    }

    // Never blindly convert an unrun/missing/failed/insufficient-evidence evaluation into score 0 and auto-eliminate!
    const aiBlockedOrIncomplete = Boolean(
      aiReport &&
        (["failed", "pending", "queued", "running", "unsupported"].includes(aiReport.status) ||
          ["insufficient_evidence", "not_assessed"].includes(aiReport.evaluationCompleteness))
    );
    const hasVerifiedScore =
      evalSource !== "none" &&
      score !== null &&
      Number.isFinite(Number(score)) &&
      (evalSource === "judges" || evalSource === "judge_decision" || !aiBlockedOrIncomplete);
    teamScores.push({
      teamId: t._id.toString(),
      team: t,
      score: hasVerifiedScore ? Number(score) : null,
      evalSource,
      feedback: hasVerifiedScore ? feedback : "Pending evaluation — repository/submission has not produced a verified score yet.",
      aiRecommendation: aiReport ? aiReport.recommendation : null,
      evaluationCompleteness: aiReport?.evaluationCompleteness || (hasVerifiedScore ? "full" : "insufficient_evidence"),
    });
  }

  // Sort candidates by score descending (unscored entries sink after scored ones without fake 0s)
  teamScores.sort((a, b) => {
    if (a.score === null && b.score === null) return 0;
    if (a.score === null) return 1;
    if (b.score === null) return -1;
    return b.score - a.score;
  });

  // Apply qualification rule
  const qualifiedTeamIds = new Set();
  const eliminatedTeamIds = new Set();
  const holdTeamIds = new Set();
  const decisionReasons = {};

  if (ruleType === "minimum_score") {
    for (const ts of teamScores) {
      if (ts.score === null) {
        holdTeamIds.add(ts.teamId);
        decisionReasons[ts.teamId] = "Pending manual review — evaluation score unavailable.";
      } else if (ts.score >= minimumScore) {
        qualifiedTeamIds.add(ts.teamId);
        decisionReasons[ts.teamId] = `Passed minimum score threshold (${ts.score}/${minimumScore})`;
      } else {
        eliminatedTeamIds.add(ts.teamId);
        decisionReasons[ts.teamId] = `Score below threshold (${ts.score} < ${minimumScore})`;
      }
    }
  } else if (ruleType === "top_n") {
    let rankIdx = 0;
    for (const ts of teamScores) {
      if (ts.score === null) {
        holdTeamIds.add(ts.teamId);
        decisionReasons[ts.teamId] = "Pending manual review — evaluation score unavailable.";
        continue;
      }
      if (rankIdx < topN) {
        qualifiedTeamIds.add(ts.teamId);
        decisionReasons[ts.teamId] = `Qualified in top ${topN} (Rank #${rankIdx + 1}, Score: ${ts.score})`;
      } else {
        eliminatedTeamIds.add(ts.teamId);
        decisionReasons[ts.teamId] = `Ranked #${rankIdx + 1}, outside top ${topN}`;
      }
      rankIdx++;
    }
  } else if (ruleType === "top_percentage") {
    const scored = teamScores.filter((t) => t.score !== null);
    const cutoffCount = Math.max(1, Math.ceil((topPercentage / 100) * Math.max(1, scored.length)));
    let rankIdx = 0;
    for (const ts of teamScores) {
      if (ts.score === null) {
        holdTeamIds.add(ts.teamId);
        decisionReasons[ts.teamId] = "Pending manual review — evaluation score unavailable.";
        continue;
      }
      if (rankIdx < cutoffCount) {
        qualifiedTeamIds.add(ts.teamId);
        decisionReasons[ts.teamId] = `Qualified in top ${topPercentage}% (Rank #${rankIdx + 1})`;
      } else {
        eliminatedTeamIds.add(ts.teamId);
        decisionReasons[ts.teamId] = `Ranked #${rankIdx + 1}, outside top ${topPercentage}%`;
      }
      rankIdx++;
    }
  } else if (ruleType === "combined") {
    let rankIdx = 0;
    for (const ts of teamScores) {
      if (ts.score === null) {
        holdTeamIds.add(ts.teamId);
        decisionReasons[ts.teamId] = "Pending manual review — evaluation score unavailable.";
        continue;
      }
      const meetsScore = ts.score >= minimumScore;
      const meetsRank = rankIdx < topN;
      if (meetsScore && meetsRank) {
        qualifiedTeamIds.add(ts.teamId);
        decisionReasons[ts.teamId] = `Met minimum score (${ts.score}) and top ${topN} rank`;
      } else {
        eliminatedTeamIds.add(ts.teamId);
        decisionReasons[ts.teamId] = !meetsScore ? `Score below ${minimumScore}` : `Ranked #${rankIdx + 1}, outside top ${topN}`;
      }
      rankIdx++;
    }
  } else if (ruleType === "manual") {
    for (const ts of teamScores) {
      holdTeamIds.add(ts.teamId);
      decisionReasons[ts.teamId] = "Pending manual organizer decision — team placed on hold (not eliminated).";
    }
  }

  // Apply explicit manual overrides
  if (Array.isArray(manualDecisions)) {
    for (const md of manualDecisions) {
      if (!md.teamId) continue;
      const tId = md.teamId.toString();
      if (md.decision === "advance") {
        qualifiedTeamIds.add(tId);
        eliminatedTeamIds.delete(tId);
        holdTeamIds.delete(tId);
        decisionReasons[tId] = md.reason || "Advanced via organizer manual override";
      } else if (md.decision === "eliminate") {
        eliminatedTeamIds.add(tId);
        qualifiedTeamIds.delete(tId);
        holdTeamIds.delete(tId);
        decisionReasons[tId] = md.reason || "Eliminated via organizer manual override";
      } else if (md.decision === "hold") {
        holdTeamIds.add(tId);
        qualifiedTeamIds.delete(tId);
        eliminatedTeamIds.delete(tId);
        decisionReasons[tId] = md.reason || "Placed on hold via organizer manual override";
      }
    }
  }

  const now = new Date();
  const nextRoundNumber = round.roundNumber + 1;

  // Execute persistence for each team — NEVER convert hold/unscored teams to eliminated!
  for (const ts of teamScores) {
    const isAdvancing = qualifiedTeamIds.has(ts.teamId);
    const isEliminated = !isAdvancing && eliminatedTeamIds.has(ts.teamId);
    const isHold = !isAdvancing && !isEliminated;
    const reason =
      decisionReasons[ts.teamId] ||
      (isAdvancing ? "Qualified" : isHold ? "On hold pending complete evaluation or manual review." : "Not qualified");

    // Update Team document
    const teamDoc = ts.team;
    if (isAdvancing) {
      teamDoc.currentQualifiedRound = Math.max(teamDoc.currentQualifiedRound || 1, nextRoundNumber);
    }
    const existingStatusIdx = (teamDoc.roundStatus || []).findIndex(
      (r) => r.roundNumber === round.roundNumber
    );
    const roundStatusItem = {
      roundNumber: round.roundNumber,
      status: isAdvancing ? "qualified" : isHold ? "pending" : "not_qualified",
      score: ts.score,
      feedback: ts.feedback || reason,
      decisionReason: reason,
      evaluatedAt: isHold ? null : now,
      qualifiedAt: isAdvancing ? now : null,
    };

    if (existingStatusIdx >= 0) {
      teamDoc.roundStatus[existingStatusIdx] = roundStatusItem;
    } else {
      teamDoc.roundStatus.push(roundStatusItem);
    }
    await teamDoc.save();

    // Update Submission document
    await Submission.findOneAndUpdate(
      { hackathon: hackathonId, team: ts.teamId },
      {
        $set: {
          organizerDecision: isAdvancing ? "advance" : isHold ? "hold" : "eliminate",
          eliminationReason: isEliminated ? reason : "",
          "roundSubmissions.$[elem].qualificationStatus": isAdvancing ? "qualified" : isHold ? "hold" : "not_qualified",
        },
      },
      {
        arrayFilters: [{ "elem.roundNumber": round.roundNumber }],
      }
    );
  }

  // Persist QualificationRule
  await QualificationRule.findOneAndUpdate(
    { hackathon: hackathonId, reviewRound: roundId },
    {
      $set: {
        hackathon: hackathonId,
        reviewRound: roundId,
        ruleType,
        minimumScore,
        topN,
        topPercentage,
        status: "applied",
        appliedAt: now,
        createdBy: organizerId,
      },
    },
    { upsert: true, new: true }
  );

  // Close submissions & prepare qualification status WITHOUT inferring results published prematurely
  const { markRoundQualificationCompleted } = require("./roundLifecycleService");
  await markRoundQualificationCompleted(hackathonId, roundId, organizerId);

  // Create audit log
  await AuditLog.create({
    hackathon: hackathonId,
    round: roundId,
    actor: organizerId,
    action: "QUALIFICATION_FINALIZED",
    details: {
      roundNumber: round.roundNumber,
      ruleType,
      qualifiedCount: qualifiedTeamIds.size,
      eliminatedCount: eliminatedTeamIds.size,
      holdCount: holdTeamIds.size,
      nextRoundNumber,
    },
  });

  return {
    success: true,
    message: `Qualification finalized for Round ${round.roundNumber}. ${qualifiedTeamIds.size} team(s) qualified, ${holdTeamIds.size} placed on hold, ${eliminatedTeamIds.size} not qualified.`,
    roundNumber: round.roundNumber,
    ruleType,
    totalEvaluated: teamScores.length,
    qualifiedCount: qualifiedTeamIds.size,
    eliminatedCount: eliminatedTeamIds.size,
    holdCount: holdTeamIds.size,
    qualifiedTeamIds: Array.from(qualifiedTeamIds),
    eliminatedTeamIds: Array.from(eliminatedTeamIds),
    holdTeamIds: Array.from(holdTeamIds),
  };
}

/**
 * Publishes final round results to students.
 */
async function publishRoundResults(hackathonId, roundId, organizerId) {
  const hackathon = await Hackathon.findById(hackathonId).select("organizer");
  if (!hackathon) {
    const err = new Error("Hackathon not found");
    err.statusCode = 404;
    throw err;
  }
  if (String(hackathon.organizer) !== String(organizerId)) {
    const err = new Error("Not authorized. Only the hackathon organizer can publish round results.");
    err.statusCode = 403;
    throw err;
  }

  const round = await ReviewRound.findOne({ _id: roundId, hackathon: hackathonId });
  if (!round) {
    const err = new Error("Round not found");
    err.statusCode = 404;
    throw err;
  }

  // Mark round results published (and complete if final round; otherwise make next round eligible to unlock)
  const totalRoundsCount = await ReviewRound.countDocuments({ hackathon: hackathonId }).catch(() => 0);
  const isFinalRound = totalRoundsCount > 0 && Number(round.roundNumber || 1) >= Number(totalRoundsCount);
  const { markRoundResultsPublishedAndComplete } = require("./roundLifecycleService");
  const syncRes = await markRoundResultsPublishedAndComplete(hackathonId, roundId, organizerId, {
    now: new Date(),
    markCompleted: isFinalRound,
  });
  const updatedRound = syncRes?.round || round;

  // Mark ONLY the latest non-archived RoundResult as published
  await RoundResult.updateMany(
    { hackathon: hackathonId, reviewRound: roundId, isLatest: true, status: { $ne: "archived" } },
    { $set: { status: "published", publishedBy: organizerId, publishedAt: new Date() } }
  );

  await AuditLog.create({
    hackathon: hackathonId,
    round: roundId,
    actor: organizerId,
    action: "RESULTS_PUBLISHED",
    details: { roundNumber: round.roundNumber, title: round.title },
  });

  return { success: true, message: "Round results published successfully.", round: updatedRound };
}

module.exports = {
  computeRoundRankings,
  getRoundRankings: computeRoundRankings,
  recordAdvancementDecision,
  finalizeRoundQualification,
  publishRoundResults,
};
