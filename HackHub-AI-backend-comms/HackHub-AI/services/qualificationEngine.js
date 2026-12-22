// =============================================
//      HackHub AI — Qualification Engine Service
// =============================================
// Supports configurable Round 1 & multi-round
// qualification policies:
//   - top_n, top_percentage (ceil/floor/round),
//     minimum_score, hybrid (top_n + wildcardSlots)
//   - Configurable tie-breaking & pending handling
//   - Mandatory Qualification Preview with automatic
//     staleness invalidation on score/policy change
//   - Evidence-based Selection & Non-Selection reasons
//     (never blames idea quality for Top-N cutoffs)
//   - Confirmed Result Publication + Audit-logged
//     versioned Result Corrections
// =============================================

const crypto = require("crypto");
const Hackathon = require("../models/Hackathon");
const ReviewRound = require("../models/ReviewRound");
const Team = require("../models/Team");
const Submission = require("../models/Submission");
const Registration = require("../models/Registration");
const AIReport = require("../models/AIReport");
const EvaluationScore = require("../models/EvaluationScore");
const EvaluationException = require("../models/EvaluationException");
const QualificationRule = require("../models/QualificationRule");
const QualificationPreview = require("../models/QualificationPreview");
const RoundResult = require("../models/RoundResult");
const Disqualification = require("../models/Disqualification");
const Notification = require("../models/Notification");
const AuditLog = require("../models/AuditLog");

const verifyOrganizer = async (hackathonId, organizerOrId) => {
  const hack = await Hackathon.findById(hackathonId);
  if (!hack) {
    const err = new Error("Hackathon not found.");
    err.statusCode = 404;
    throw err;
  }
  const uid = organizerOrId?._id ? organizerOrId._id.toString() : String(organizerOrId || "");
  if (hack.organizer && hack.organizer.toString() !== uid && organizerOrId?.role !== "admin") {
    const err = new Error("Not authorized. Organizer ownership required.");
    err.statusCode = 403;
    throw err;
  }
  return hack;
};

const logAudit = async (hackathonId, roundId, actorId, action, details = {}) => {
  try {
    await AuditLog.create({
      hackathon: hackathonId,
      round: roundId || null,
      actor: actorId,
      action,
      details,
    });
  } catch (err) {
    console.warn(`[qualificationEngine] AuditLog note (${action}): ${err.message}`);
  }
};

const getTeamMemberUserIds = (team) => {
  const ids = [];
  if (team?.leader) ids.push(team.leader._id || team.leader);
  for (const m of team?.members || []) {
    if (!m) continue;
    if (typeof m === "object" && m.user) {
      ids.push(m.user._id || m.user);
    } else if (typeof m === "object" && m._id) {
      ids.push(m._id);
    } else {
      ids.push(m);
    }
  }
  return [...new Set(ids.filter(Boolean).map(String))];
};

const computeDataHash = (rule, teams, reports, exceptions) => {
  const payload = {
    policyVersion: rule?.policyVersion || 1,
    method: rule?.ruleType || rule?.method || "top_n",
    topN: rule?.topN ?? 10,
    topPercentage: rule?.topPercentage ?? 50,
    percentageRounding: rule?.percentageRounding || "ceil",
    minScore: rule?.minimumScore ?? rule?.minScore ?? 60,
    maxQualificationSlots: rule?.maxQualificationSlots ?? null,
    wildcardSlots: rule?.wildcardSlots ?? 0,
    tieBreakingPolicy: rule?.tieBreakingPolicy || "organizer_review",
    keyCriterionKey: rule?.keyCriterionKey || "",
    pendingHandling: rule?.pendingHandling || "exclude_from_cutoff",
    eligibilityRules: rule?.eligibilityRules || {},
    teams: teams
      .map((t) => `${t._id}:${t.status}:${t.isFinalized}`)
      .sort(),
    reports: reports
      .map((r) => `${r.team}:${r.status}:${r.totalScore}:${r.updatedAt ? new Date(r.updatedAt).getTime() : 0}`)
      .sort(),
    exceptions: exceptions
      .map((e) => `${e._id}:${e.status}`)
      .sort(),
  };
  return crypto.createHash("sha256").update(JSON.stringify(payload)).digest("hex");
};

const configureRule = async (hackathonId, roundId, organizerId, payload) => {
  await verifyOrganizer(hackathonId, organizerId);

  const round = await ReviewRound.findOne({ _id: roundId, hackathon: hackathonId });
  if (!round) {
    const err = new Error("Review round not found for this hackathon.");
    err.statusCode = 404;
    throw err;
  }

  const normalizeTiePolicy = (val) => {
    if (val === "organizer_review") return "manual_tiebreak";
    if (val === "higher_key_criterion") return "highest_key_criterion";
    return val;
  };
  const normalizePending = (val) => (val === "block_publish" ? "block_publication" : val);

  let rule = await QualificationRule.findOne({ reviewRound: roundId });
  if (!rule) {
    rule = new QualificationRule({
      hackathon: hackathonId,
      reviewRound: roundId,
      ruleType: payload.ruleType || payload.method || "top_n",
      createdBy: organizerId,
      policyVersion: 1,
    });
  } else {
    rule.policyVersion = Number(rule.policyVersion || 1) + 1;
    rule.createdBy = rule.createdBy || organizerId;
  }

  const resolvedMethod = payload.ruleType || payload.method;
  if (resolvedMethod) rule.ruleType = resolvedMethod;
  if (payload.topN !== undefined) rule.topN = Math.max(1, Number(payload.topN));
  if (payload.topPercentage !== undefined) {
    rule.topPercentage = Math.max(1, Math.min(100, Number(payload.topPercentage)));
  }
  if (payload.percentageRounding) rule.percentageRounding = payload.percentageRounding;
  const minVal = payload.minimumScore !== undefined ? payload.minimumScore : payload.minScore;
  if (minVal !== undefined) rule.minimumScore = Math.max(0, Math.min(100, Number(minVal)));
  if (payload.maxQualificationSlots !== undefined) {
    rule.maxQualificationSlots = payload.maxQualificationSlots === null || payload.maxQualificationSlots === ""
      ? null
      : Math.max(1, Number(payload.maxQualificationSlots));
  }
  if (payload.wildcardSlots !== undefined) rule.wildcardSlots = Math.max(0, Number(payload.wildcardSlots));
  if (payload.tieBreakingPolicy) rule.tieBreakingPolicy = normalizeTiePolicy(payload.tieBreakingPolicy);
  if (payload.keyCriterionKey !== undefined) rule.keyCriterionKey = String(payload.keyCriterionKey || "");
  if (payload.pendingHandling) rule.pendingHandling = normalizePending(payload.pendingHandling);
  if (payload.eligibilityRules && typeof payload.eligibilityRules === "object") {
    rule.eligibilityRules = {
      ...(rule.eligibilityRules?.toObject ? rule.eligibilityRules.toObject() : rule.eligibilityRules || {}),
      ...payload.eligibilityRules,
    };
  }
  if (typeof payload.autoPublish === "boolean") rule.autoPublish = payload.autoPublish;

  await rule.save();

  // Invalidate any previously generated preview for this round
  const invalidated = await QualificationPreview.updateMany(
    { hackathon: hackathonId, reviewRound: roundId, isStale: false },
    { $set: { isStale: true, staleReason: `Qualification policy updated to v${rule.policyVersion}` } }
  );
  if (invalidated.modifiedCount > 0) {
    await logAudit(hackathonId, roundId, organizerId, "QUALIFICATION_PREVIEW_INVALIDATED", {
      policyVersion: rule.policyVersion,
      reason: "Policy edited",
    });
  }

  return normalizeRuleDTO(rule);
};

const normalizeRuleDTO = (ruleDoc) => {
  const plain = ruleDoc?.toObject ? ruleDoc.toObject() : { ...ruleDoc };
  return {
    ...plain,
    method: plain.ruleType || plain.method || "top_n",
    minScore: plain.minimumScore ?? plain.minScore ?? 60,
  };
};

const getRule = async (hackathonId, roundId, organizerId) => {
  await verifyOrganizer(hackathonId, organizerId);
  const existing = await QualificationRule.findOne({ hackathon: hackathonId, reviewRound: roundId }).lean();
  if (!existing) {
    return {
      hackathon: hackathonId,
      reviewRound: roundId,
      ruleType: "top_n",
      method: "top_n",
      topN: 10,
      topPercentage: 50,
      percentageRounding: "ceil",
      minimumScore: 60,
      minScore: 60,
      maxQualificationSlots: null,
      wildcardSlots: 0,
      tieBreakingPolicy: "manual_tiebreak",
      keyCriterionKey: "",
      pendingHandling: "exclude_from_cutoff",
      eligibilityRules: {
        requireVerifiedPayment: false,
        requireFinalizedTeam: true,
        requireMandatoryCriteriaPass: true,
        excludeDisqualified: true,
      },
      autoPublish: false,
      policyVersion: 1,
    };
  }
  return normalizeRuleDTO(existing);
};

const computeKeyCriterionScore = (report, keyCriterionKey) => {
  if (!report || !Array.isArray(report.criterionScores) || report.criterionScores.length === 0) return 0;
  if (keyCriterionKey) {
    const found = report.criterionScores.find((c) => c.key === keyCriterionKey);
    if (found) return Number(found.score || 0);
  }
  return Number(report.criterionScores[0]?.score || 0);
};

const extractEvidenceCitations = (report) => {
  const cites = [];
  for (const cs of report?.criterionScores || []) {
    for (const ev of cs.evidence || []) {
      if (typeof ev === "string") {
        cites.push({ criterion: cs.key, excerpt: ev });
      } else if (ev && typeof ev === "object") {
        cites.push({
          criterion: cs.key,
          slideNumber: ev.slideNumber || null,
          excerpt: ev.excerpt || "",
          verified: ev.verified !== false,
        });
      }
    }
  }
  return cites.slice(0, 12);
};

const buildEvidenceReasons = ({
  qualified,
  isWildcard,
  rank,
  totalScore,
  rule,
  cutoffScore,
  eligibilityFailure,
  evaluationStatus,
  report,
  reviewRound,
}) => {
  const strengths = report?.executiveSummary?.verifiedCapabilities || [];
  const weaknesses = report?.executiveSummary?.majorGaps || [];
  const missingInfo = report?.missingInformation || [];
  const suggestions = report?.improvementSuggestions || [];
  const evidenceCitations = extractEvidenceCitations(report);

  const sortedCriteria = [...(report?.criterionScores || [])].sort((a, b) => {
    const ratioA = a.maxScore ? a.score / a.maxScore : 0;
    const ratioB = b.maxScore ? b.score / b.maxScore : 0;
    return ratioB - ratioA;
  });

  const strongestCriterion = sortedCriteria[0];
  const weakestCriterion = sortedCriteria[sortedCriteria.length - 1];

  if (evaluationStatus === "failed") {
    return {
      reasonCategory: "technical_processing_failure",
      selectionReason: "",
      nonSelectionReason:
        "Evaluation could not complete because of a technical or document-processing failure. This is NOT an idea quality rejection — retry evaluation from the Exception Queue.",
      evidenceCitations: [],
      strengths: [],
      weaknesses: [],
      improvementSuggestions: ["Resolve extraction or AI processing exception and re-run evaluation."],
    };
  }

  if (evaluationStatus === "pending") {
    return {
      reasonCategory: "pending_evaluation",
      selectionReason: "",
      nonSelectionReason:
        "Submission evaluation is still pending completion before a final qualification decision is assigned.",
      evidenceCitations: [],
      strengths: [],
      weaknesses: [],
      improvementSuggestions: [],
    };
  }

  if (eligibilityFailure) {
    return {
      reasonCategory: eligibilityFailure.category || "eligibility_failure",
      selectionReason: "",
      nonSelectionReason: eligibilityFailure.message,
      evidenceCitations,
      strengths,
      weaknesses,
      improvementSuggestions: suggestions,
    };
  }

  if (qualified) {
    const methodLabel =
      rule.method === "top_n"
        ? `Top ${rule.topN}`
        : rule.method === "top_percentage"
          ? `Top ${rule.topPercentage}%`
          : rule.method === "minimum_score"
            ? `Min Score >= ${rule.minScore}`
            : `Hybrid (Top ${rule.topN} + Wildcards)`;

    const strongNote = strongestCriterion
      ? ` Strongest area: ${strongestCriterion.key.replace(/_/g, " ")} (${strongestCriterion.score}/${strongestCriterion.maxScore}).`
      : "";
    const selectionReason = isWildcard
      ? `Selected via organizer Wildcard slot with an overall score of ${totalScore}/100 (Rank #${rank}).${strongNote}`
      : `Qualified under ${methodLabel} with Rank #${rank} and an overall score of ${totalScore}/100.${strongNote}`;

    return {
      reasonCategory: isWildcard ? "wildcard_qualified" : "qualified",
      selectionReason,
      nonSelectionReason: "",
      evidenceCitations,
      strengths,
      weaknesses,
      improvementSuggestions: suggestions,
    };
  }

  // Non-qualified with evaluated score: distinguish cutoff miss vs genuine evaluation weakness!
  const minBenchmark = rule.minScore ?? 60;
  const isCutoffMiss =
    (rule.method === "top_n" || rule.method === "top_percentage" || rule.method === "hybrid") &&
    totalScore >= minBenchmark &&
    (!cutoffScore || totalScore >= minBenchmark);

  if (isCutoffMiss) {
    const cutoffText = cutoffScore !== null && cutoffScore !== undefined ? ` (cutoff score: ${cutoffScore}/100)` : "";
    const nonSelectionReason =
      `Scored ${totalScore}/100 (Rank #${rank}), which meets quality benchmarks, but did not fit within the available advancement slots${cutoffText}.` +
      (strengths[0] ? ` Notable strength: ${strengths[0]}.` : "");
    return {
      reasonCategory: "qualification_cutoff",
      selectionReason: "",
      nonSelectionReason,
      evidenceCitations,
      strengths,
      weaknesses,
      improvementSuggestions: suggestions,
    };
  }

  // Evaluation weakness backed by criterion scores & evidence
  const weakAreaText = weakestCriterion
    ? ` Lowest criterion: ${weakestCriterion.key.replace(/_/g, " ")} (${weakestCriterion.score}/${weakestCriterion.maxScore}${weakestCriterion.feedback ? ` — ${weakestCriterion.feedback}` : ""}).`
    : "";
  const missingNote = missingInfo.length > 0 ? ` Missing presentation areas: ${missingInfo.slice(0, 3).join(", ")}.` : "";
  const nonSelectionReason =
    `Did not reach qualification threshold (${totalScore}/100 vs benchmark ${minBenchmark}/100).${weakAreaText}${missingNote}`;

  return {
    reasonCategory: "evaluation_weakness",
    selectionReason: "",
    nonSelectionReason,
    evidenceCitations,
    strengths,
    weaknesses,
    improvementSuggestions: suggestions,
  };
};

const isCandidateEvaluable = (c) =>
  ["completed", "partial"].includes(c.evaluationStatus) &&
  c.overallScore !== null &&
  c.overallScore !== undefined &&
  Number.isFinite(Number(c.overallScore)) &&
  !["insufficient_evidence", "not_assessed"].includes(c.report?.evaluationCompleteness);

const evaluateQualificationRuleSet = (rawCandidates, rule, options = {}) => {
  const wildcardPinnedIds = new Set((options.wildcardTeamIds || []).map(String));
  const tieResolutionMap = options.tieResolutionMap || {}; // scoreKey -> [winningTeamId, ...]

  const eligibleEvaluated = rawCandidates.filter(
    (c) => isCandidateEvaluable(c) && !c.eligibilityFailure
  );

  // Deterministic ranking comparator applying tieBreakingPolicy
  eligibleEvaluated.sort((a, b) => {
    if (b.overallScore !== a.overallScore) return b.overallScore - a.overallScore;
    if (rule.tieBreakingPolicy === "higher_key_criterion" || rule.tieBreakingPolicy === "highest_key_criterion") {
      if (b.keyCriterionScore !== a.keyCriterionScore) return b.keyCriterionScore - a.keyCriterionScore;
    } else if (rule.tieBreakingPolicy === "higher_confidence") {
      if ((b.confidence || 0) !== (a.confidence || 0)) return (b.confidence || 0) - (a.confidence || 0);
    }
    return a.teamName.localeCompare(b.teamName);
  });

  // Assign dense/standard ranks
  let currentRank = 0;
  let lastScore = null;
  eligibleEvaluated.forEach((c, idx) => {
    if (lastScore === null || c.overallScore < lastScore) {
      currentRank = idx + 1;
      lastScore = c.overallScore;
    }
    c.rank = currentRank;
  });

  // Identify all tie groups among eligible evaluated teams
  const scoreBuckets = new Map();
  for (const c of eligibleEvaluated) {
    const key = String(c.overallScore);
    if (!scoreBuckets.has(key)) scoreBuckets.set(key, []);
    scoreBuckets.get(key).push(c);
  }
  for (const [, bucket] of scoreBuckets.entries()) {
    if (bucket.length > 1) {
      bucket.forEach((item) => {
        item.isTied = true;
        item.tieGroupScore = item.overallScore;
      });
    }
  }

  let primaryLimit = eligibleEvaluated.length;
  if (rule.method === "top_n") {
    primaryLimit = Math.min(eligibleEvaluated.length, Number(rule.topN || 10));
  } else if (rule.method === "top_percentage") {
    const pct = Number(rule.topPercentage || 50) / 100;
    const rawSlots = eligibleEvaluated.length * pct;
    const fn = rule.percentageRounding === "floor" ? Math.floor : rule.percentageRounding === "round" ? Math.round : Math.ceil;
    primaryLimit = Math.min(eligibleEvaluated.length, Math.max(0, fn(rawSlots)));
    if (rule.maxQualificationSlots) {
      primaryLimit = Math.min(primaryLimit, Number(rule.maxQualificationSlots));
    }
  } else if (rule.method === "minimum_score") {
    const passing = eligibleEvaluated.filter((c) => c.overallScore >= Number(rule.minScore ?? 60));
    primaryLimit = rule.maxQualificationSlots
      ? Math.min(passing.length, Number(rule.maxQualificationSlots))
      : passing.length;
  } else if (rule.method === "hybrid") {
    primaryLimit = Math.min(eligibleEvaluated.length, Number(rule.topN || 10));
  }

  // Track ties right across boundary (e.g. rank at primaryLimit collides with next item)
  const boundaryTies = new Set();
  const tieGroups = [];

  if (
    (rule.method === "top_n" || rule.method === "top_percentage" || rule.method === "hybrid") &&
    primaryLimit > 0 &&
    primaryLimit < eligibleEvaluated.length &&
    eligibleEvaluated[primaryLimit - 1].overallScore === eligibleEvaluated[primaryLimit].overallScore
  ) {
    const tieScore = eligibleEvaluated[primaryLimit - 1].overallScore;
    const tiedAtBoundary = eligibleEvaluated.filter((c) => c.overallScore === tieScore);
    const beforeBoundaryCount = eligibleEvaluated.filter((c) => c.overallScore > tieScore).length;
    const remainingSlots = primaryLimit - beforeBoundaryCount;

    const scoreKey = String(tieScore);
    const organizerPicked = Array.isArray(tieResolutionMap[scoreKey]) ? tieResolutionMap[scoreKey].map(String) : [];

    if (rule.tieBreakingPolicy === "include_all_tied") {
      tiedAtBoundary.forEach((c) => {
        c._primaryQualified = true;
      });
    } else if (organizerPicked.length > 0) {
      tiedAtBoundary.forEach((c) => {
        if (organizerPicked.includes(c.teamId)) c._primaryQualified = true;
      });
    } else {
      // Mark boundary tie group for organizer inspection; tentatively select up to remainingSlots by deterministic order
      tiedAtBoundary.forEach((c, idx) => {
        boundaryTies.add(c.teamId);
        if (idx < remainingSlots) c._primaryQualified = true;
      });
    }

    tieGroups.push({
      score: tieScore,
      remainingSlots,
      candidates: tiedAtBoundary.map((c) => ({ teamId: c.teamId, teamName: c.teamName, confidence: c.confidence })),
      resolvedTeamIds: organizerPicked,
      requiresOrganizerReview: (rule.tieBreakingPolicy === "organizer_review" || rule.tieBreakingPolicy === "manual_tiebreak") && organizerPicked.length === 0,
    });
  }

  // Assign primary qualification for remaining non-boundary teams
  let cutoffScore = null;
  eligibleEvaluated.forEach((c, idx) => {
    if (c._primaryQualified === undefined) {
      if (rule.method === "minimum_score") {
        c._primaryQualified = c.overallScore >= Number(rule.minScore ?? 60) && idx < primaryLimit;
      } else if (rule.method === "hybrid") {
        c._primaryQualified = idx < primaryLimit && c.overallScore >= Number(rule.minScore ?? 0);
      } else {
        c._primaryQualified = idx < primaryLimit;
      }
    }
    if (c._primaryQualified) {
      cutoffScore = c.overallScore;
    }
  });

  // Handle Wildcard slots (hybrid mode or explicit wildcards when configured)
  const allowedWildcards = rule.method === "hybrid" ? Number(rule.wildcardSlots || 0) : Number(rule.wildcardSlots || 0);
  let appliedWildcards = 0;
  if (allowedWildcards > 0) {
    for (const c of eligibleEvaluated) {
      if (appliedWildcards >= allowedWildcards) break;
      if (!c._primaryQualified && wildcardPinnedIds.has(c.teamId)) {
        c._isWildcard = true;
        c._primaryQualified = true;
        appliedWildcards += 1;
      }
    }
  }

  // Also include non-boundary tie groups summary for organizer visibility
  for (const [scoreStr, bucket] of scoreBuckets.entries()) {
    const scoreNum = Number(scoreStr);
    if (bucket.length > 1 && !tieGroups.some((tg) => tg.score === scoreNum)) {
      tieGroups.push({
        score: scoreNum,
        remainingSlots: bucket.filter((b) => b._primaryQualified).length,
        candidates: bucket.map((c) => ({ teamId: c.teamId, teamName: c.teamName, confidence: c.confidence })),
        resolvedTeamIds: [],
        requiresOrganizerReview: false,
      });
    }
  }

  return { eligibleEvaluated, cutoffScore, tieGroups, wildcardSelections: appliedWildcards };
};

const generateQualificationPreview = async (hackathonId, roundId, organizerId, options = {}) => {
  await verifyOrganizer(hackathonId, organizerId);

  const reviewRound = await ReviewRound.findOne({ _id: roundId, hackathon: hackathonId });
  if (!reviewRound) {
    const err = new Error("Review round not found.");
    err.statusCode = 404;
    throw err;
  }

  const rule = await getRule(hackathonId, roundId, organizerId);

  const [teams, submissions, registrations, aiReports, evalScores, exceptions, disqualifications] = await Promise.all([
    Team.find({ hackathon: hackathonId, status: { $ne: "deleted" } }).lean(),
    Submission.find({ hackathon: hackathonId }).lean(),
    Registration.find({ hackathon: hackathonId }).lean(),
    AIReport.find({ hackathon: hackathonId, reviewRound: roundId }).lean(),
    EvaluationScore.find({ hackathon: hackathonId, reviewRound: roundId }).lean(),
    EvaluationException.find({ hackathon: hackathonId, reviewRound: roundId }).lean(),
    Disqualification.find({ hackathon: hackathonId, status: "confirmed" }).lean(),
  ]);

  const subByTeam = new Map(submissions.map((s) => [String(s.team), s]));
  const reportByTeam = new Map(aiReports.map((r) => [String(r.team), r]));
  const disqualifiedSet = new Set(disqualifications.map((d) => String(d.team)));
  const openExceptionByTeam = new Map();
  for (const exc of exceptions) {
    if (exc.status === "open" || exc.status === "retrying") {
      openExceptionByTeam.set(String(exc.team), exc.exceptionType);
    }
  }

  // Group judge scores per team if non-Round-1 or human fallback exists
  const judgeScoresByTeam = new Map();
  for (const es of evalScores) {
    const tid = String(es.team);
    if (!judgeScoresByTeam.has(tid)) judgeScoresByTeam.set(tid, []);
    judgeScoresByTeam.get(tid).push(es);
  }

  const regByUser = new Map(registrations.map((r) => [String(r.student), r]));

  const isRound2Plus = Number(reviewRound.roundNumber || 1) >= 2;
  const rawCandidates = teams
    .filter((team) => !isRound2Plus || Number(team.currentQualifiedRound || 1) >= Number(reviewRound.roundNumber))
    .map((team) => {
    const tid = String(team._id);
    const sub = subByTeam.get(tid) || null;
    const roundSub = (sub?.roundSubmissions || []).find(
      (rs) => Number(rs.roundNumber) === Number(reviewRound.roundNumber) || String(rs.round) === String(reviewRound._id)
    );
    const hasSubmitted = Boolean(
      sub && (roundSub ? ["submitted", "evaluated"].includes(roundSub.status) : (!isRound2Plus && (sub.status === "submitted" || sub.status === "evaluated")))
    );
    const rep = reportByTeam.get(tid) || null;
    const teamJudgeScores = judgeScoresByTeam.get(tid) || [];

    // Eligibility checks
    let eligibilityFailure = null;
    const elig = rule.eligibilityRules || {};
    if (elig.excludeDisqualified !== false && (team.status === "disqualified" || disqualifiedSet.has(tid))) {
      eligibilityFailure = { category: "disqualified", message: "Team has been disqualified for rule violation." };
    } else if (!hasSubmitted) {
      eligibilityFailure = { category: "eligibility_failure", message: "Team did not submit an entry for this round." };
    } else if (elig.requireFinalizedTeam && team.isFinalized === false) {
      eligibilityFailure = { category: "eligibility_failure", message: "Team roster is not finalized." };
    } else if (elig.requireVerifiedPayment) {
      const leaderReg = regByUser.get(String(team.leader));
      if (leaderReg && leaderReg.paymentStatus && !["verified", "not_required", "completed"].includes(leaderReg.paymentStatus)) {
        eligibilityFailure = { category: "eligibility_failure", message: "Registration payment is not verified." };
      }
    }

    // Determine evaluation state (distinct pending vs failed!)
    let evaluationStatus = "pending";
    let overallScore = null;
    let confidence = null;

    if (rep) {
      if (rep.status === "completed" || rep.status === "partial") {
        // Round 2 partial_unverified_execution (or legacy partial reports with skipped/unverified
        // criteria) should be re-normalized across verified criteria. Round 1 partial_extraction is
        // already weighted and scored out of 100 across all rubric criteria.
        const criterionList = Array.isArray(rep.criterionScores) ? rep.criterionScores : [];
        const hasUnverifiedOrSkippedCriteria = criterionList.some(
          (cs) => cs.verified === false || cs.score === null || cs.score === undefined
        );
        const isPartialExtraction = rep.evaluationCompleteness === "partial_extraction";
        const shouldRenormalizePartial =
          rep.status === "partial" &&
          !isPartialExtraction &&
          (rep.evaluationCompleteness === "partial_unverified_execution" || hasUnverifiedOrSkippedCriteria);

        const scoredCs = criterionList.filter(
          (cs) => cs.verified !== false && cs.score !== null && cs.score !== undefined && cs.maxScore > 0
        );
        const scoredMaxSum = scoredCs.reduce((s, cs) => s + Number(cs.maxScore || 0), 0);
        const scoredValSum = scoredCs.reduce((s, cs) => s + Number(cs.score || 0), 0);
        const rawTotal = rep.totalScore !== undefined && rep.totalScore !== null ? Number(rep.totalScore) : null;
        const normalizedPct =
          shouldRenormalizePartial && scoredMaxSum > 0
            ? Math.round((scoredValSum / scoredMaxSum) * 1000) / 10
            : rawTotal;
        evaluationStatus = rep.status === "partial" ? "partial" : "completed";
        overallScore =
          rep.evaluationCompleteness === "insufficient_evidence" || rep.evaluationCompleteness === "not_assessed"
            ? null
            : normalizedPct;
        confidence = Number(rep.overallConfidence ?? (rep.status === "partial" ? 0.55 : 0.8));
      } else if (rep.status === "failed") {
        evaluationStatus = "failed";
      } else {
        evaluationStatus = "pending";
      }
    } else if (reviewRound.roundNumber > 1 && teamJudgeScores.length > 0) {
      evaluationStatus = "completed";
      overallScore = Math.round(
        (teamJudgeScores.reduce((s, e) => s + Number(e.totalScore || 0), 0) / teamJudgeScores.length) * 100
      ) / 100;
      confidence = 1.0;
    } else if (!hasSubmitted) {
      evaluationStatus = "pending";
    }

    // Mandatory criterion fail check on completed/partial reports (skip unverified null execution criteria!)
    if (!eligibilityFailure && elig.requireMandatoryCriteriaPass !== false && ["completed", "partial"].includes(rep?.status)) {
      const roundCritMap = new Map((reviewRound.evaluationCriteria || []).map((c) => [c.key, c]));
      const roundScaleMax =
        typeof reviewRound.scoringScale === "number"
          ? reviewRound.scoringScale
          : Number(reviewRound.scoringScale?.max || 10);
      for (const cs of rep.criterionScores || []) {
        if (cs.verified === false || cs.score === null || cs.score === undefined) continue;
        const def = roundCritMap.get(cs.key);
        if (def?.mandatory && def.passingScore > 0) {
          const effectivePassingScore =
            def.passingScore > roundScaleMax && def.maxScore > roundScaleMax
              ? Math.round((def.passingScore / def.maxScore) * roundScaleMax * 100) / 100
              : def.passingScore;
          const normalizedOut10 = cs.maxScore ? (cs.score / cs.maxScore) * roundScaleMax : cs.score;
          if (normalizedOut10 < effectivePassingScore) {
            eligibilityFailure = {
              category: "evaluation_weakness",
              message: `Did not meet mandatory minimum on "${def.name || def.criterion || cs.key}" (${Math.round(normalizedOut10 * 10) / 10}/${roundScaleMax} vs required ${effectivePassingScore}).`,
            };
            break;
          }
        }
      }
    }

    return {
      teamId: tid,
      teamName: team.teamName,
      teamNumber: team.teamNumber || 0,
      projectTitle: roundSub?.title || sub?.title || roundSub?.projectTitle || "Untitled Project",
      submissionId: sub?._id || null,
      aiReportId: rep?._id || null,
      report: rep,
      overallScore,
      confidence,
      keyCriterionScore: computeKeyCriterionScore(rep, rule.keyCriterionKey),
      evaluationStatus,
      eligibilityFailure,
      exceptionStatus: openExceptionByTeam.get(tid) || "none",
      rank: null,
      isTied: false,
      tieGroupScore: null,
      _primaryQualified: undefined,
      _isWildcard: false,
    };
  });

  const { cutoffScore, tieGroups, wildcardSelections } = evaluateQualificationRuleSet(
    rawCandidates,
    rule,
    options
  );

  // Build persisted preview entries + statistics
  let totalEvaluatedTeams = 0;
  let qualifiedTeams = 0;
  let notQualifiedTeams = 0;
  let pendingEvaluations = 0;
  let failedEvaluations = 0;

  const entries = rawCandidates.map((c) => {
    const isEvaluated = isCandidateEvaluable(c);
    if (isEvaluated) totalEvaluatedTeams += 1;
    else if (c.evaluationStatus === "failed") failedEvaluations += 1;
    else pendingEvaluations += 1;

    let qualificationStatus = "pending_evaluation";
    if (c.eligibilityFailure?.category === "disqualified") {
      qualificationStatus = "disqualified";
      notQualifiedTeams += 1;
    } else if (c.evaluationStatus === "failed") {
      // Failed/infrastructure-blocked evaluations stay distinct and are NEVER auto-eliminated as low-score rejections.
      qualificationStatus = "failed_evaluation";
    } else if (c.eligibilityFailure) {
      qualificationStatus = "not_qualified";
      notQualifiedTeams += 1;
    } else if (!isEvaluated) {
      const hasInsufficientEvidence =
        ["insufficient_evidence", "not_assessed"].includes(c.report?.evaluationCompleteness) ||
        c.evaluationStatus === "partial";
      if (!hasInsufficientEvidence && rule.pendingHandling === "mark_not_qualified") {
        qualificationStatus = "not_qualified";
        notQualifiedTeams += 1;
      } else {
        qualificationStatus = "pending_evaluation";
      }
    } else if (c._primaryQualified) {
      qualificationStatus = "qualified";
      qualifiedTeams += 1;
    } else {
      qualificationStatus = "not_qualified";
      notQualifiedTeams += 1;
    }

    const reasons = buildEvidenceReasons({
      qualified: qualificationStatus === "qualified",
      isWildcard: c._isWildcard,
      rank: c.rank,
      totalScore: c.overallScore,
      rule,
      cutoffScore,
      eligibilityFailure: c.eligibilityFailure,
      evaluationStatus: c.evaluationStatus,
      report: c.report,
      reviewRound,
    });

    return {
      rank: c.rank,
      team: c.teamId,
      teamName: c.teamName,
      teamNumber: c.teamNumber,
      projectTitle: c.projectTitle,
      submissionId: c.submissionId,
      aiReportId: c.aiReportId,
      overallScore: c.overallScore,
      confidence: c.confidence,
      criterionScores: c.report?.criterionScores || [],
      evaluationStatus: c.evaluationStatus,
      qualificationStatus,
      isWildcard: c._isWildcard,
      isTied: c.isTied,
      tieGroupScore: c.tieGroupScore,
      exceptionStatus: c.exceptionStatus,
      reasonCategory: reasons.reasonCategory,
      selectionReason: reasons.selectionReason,
      nonSelectionReason: reasons.nonSelectionReason,
      evidenceCitations: reasons.evidenceCitations,
      strengths: reasons.strengths,
      weaknesses: reasons.weaknesses,
      improvementSuggestions: reasons.improvementSuggestions,
    };
  });

  // Sort preview display: qualified ranked first, then not_qualified ranked, then failed/pending
  entries.sort((a, b) => {
    const order = { qualified: 0, not_qualified: 1, failed_evaluation: 2, pending_evaluation: 3, disqualified: 4 };
    const oa = order[a.qualificationStatus] ?? 5;
    const ob = order[b.qualificationStatus] ?? 5;
    if (oa !== ob) return oa - ob;
    if (a.rank !== null && b.rank !== null) return a.rank - b.rank;
    return a.teamName.localeCompare(b.teamName);
  });

  const dataHash = computeDataHash(rule, teams, aiReports, exceptions);

  // Supersede previous un-published previews
  await QualificationPreview.updateMany(
    { hackathon: hackathonId, reviewRound: roundId, reviewStatus: "pending_review", isStale: false },
    { $set: { isStale: true, staleReason: "Replaced by newer preview snapshot" } }
  );

  const previewDoc = await QualificationPreview.create({
    hackathon: hackathonId,
    reviewRound: roundId,
    policyVersion: rule.policyVersion || 1,
    ruleSnapshot: rule,
    dataHash,
    statistics: {
      totalEvaluatedTeams,
      qualifiedTeams,
      notQualifiedTeams,
      tieCases: tieGroups.length,
      pendingEvaluations,
      wildcardSelections,
      failedEvaluations,
      totalTeamsInRound: teams.length,
    },
    wildcardTeamIds: options.wildcardTeamIds || [],
    tieGroups,
    entries,
    isStale: false,
    generatedBy: organizerId,
    reviewStatus: "pending_review",
  });

  // Move round resultsPublicationStatus -> "preparing" if not yet awaiting approval or published
  try {
    const roundDoc = await ReviewRound.findById(roundId);
    if (roundDoc && !roundDoc.resultsPublished && !roundDoc.isPublished && (!roundDoc.resultsPublicationStatus || roundDoc.resultsPublicationStatus === "not_ready")) {
      roundDoc.resultsPublicationStatus = "preparing";
      await roundDoc.save();
    }
  } catch (_) {}

  await logAudit(hackathonId, roundId, organizerId, "QUALIFICATION_PREVIEW_GENERATED", {
    previewId: previewDoc._id,
    policyVersion: previewDoc.policyVersion,
    statistics: previewDoc.statistics,
  });

  return previewDoc;
};

const getLatestPreview = async (hackathonId, roundId, organizerId) => {
  await verifyOrganizer(hackathonId, organizerId);
  const preview = await QualificationPreview.findOne({
    hackathon: hackathonId,
    reviewRound: roundId,
  })
    .sort({ createdAt: -1 })
    .lean();

  if (!preview) return null;

  // Verify live data hash consistency
  const rule = await getRule(hackathonId, roundId, organizerId);
  const [teams, aiReports, exceptions] = await Promise.all([
    Team.find({ hackathon: hackathonId, status: { $ne: "deleted" } }).select("_id status isFinalized").lean(),
    AIReport.find({ hackathon: hackathonId, reviewRound: roundId }).select("team status totalScore updatedAt").lean(),
    EvaluationException.find({ hackathon: hackathonId, reviewRound: roundId }).select("_id status").lean(),
  ]);
  const liveHash = computeDataHash(rule, teams, aiReports, exceptions);
  if (!preview.isStale && liveHash !== preview.dataHash) {
    await QualificationPreview.findByIdAndUpdate(preview._id, {
      $set: { isStale: true, staleReason: "Underlying scores, team eligibility, or policy changed since preview was generated." },
    });
    preview.isStale = true;
    preview.staleReason = "Underlying scores, team eligibility, or policy changed since preview was generated.";
  }

  return preview;
};

const updatePreviewSelections = async (hackathonId, roundId, organizerId, { wildcardTeamIds, tieResolutionMap }) => {
  await verifyOrganizer(hackathonId, organizerId);
  const latest = await QualificationPreview.findOne({
    hackathon: hackathonId,
    reviewRound: roundId,
    isStale: false,
  }).sort({ createdAt: -1 });

  if (!latest) {
    const err = new Error("No active non-stale qualification preview found. Generate a fresh preview first.");
    err.statusCode = 400;
    throw err;
  }

  return await generateQualificationPreview(hackathonId, roundId, organizerId, {
    wildcardTeamIds: wildcardTeamIds ?? latest.wildcardTeamIds,
    tieResolutionMap: tieResolutionMap || {},
  });
};

const finalizeQualification = async (hackathonId, roundId, organizerId, options = {}) => {
  await verifyOrganizer(hackathonId, organizerId);

  if (options.confirmPublication !== true) {
    const err = new Error(
      "Explicit organizer confirmation (confirmPublication: true) is required after reviewing Qualification Preview."
    );
    err.statusCode = 400;
    throw err;
  }

  const reviewRound = await ReviewRound.findOne({ _id: roundId, hackathon: hackathonId });
  if (!reviewRound) {
    const err = new Error("Review round not found.");
    err.statusCode = 404;
    throw err;
  }

  const preview = await getLatestPreview(hackathonId, roundId, organizerId);
  if (!preview) {
    const err = new Error(
      "Mandatory Qualification Preview missing. Generate and review a Qualification Preview before publishing results."
    );
    err.statusCode = 400;
    throw err;
  }
  if (preview.isStale) {
    const err = new Error(
      `Qualification Preview is stale (${preview.staleReason}). Regenerate and review a fresh preview before publishing.`
    );
    err.statusCode = 409;
    throw err;
  }

  const rule = await getRule(hackathonId, roundId, organizerId);
  if ((rule.pendingHandling === "block_publish" || rule.pendingHandling === "block_publication") && (preview.statistics?.pendingEvaluations || 0) > 0) {
    const err = new Error(
      `Cannot publish while ${preview.statistics.pendingEvaluations} evaluation(s) are pending under policy 'block_publish'.`
    );
    err.statusCode = 400;
    throw err;
  }

  const prevLatest = await RoundResult.findOne({
    reviewRound: roundId,
    isLatest: true,
  }).sort({ version: -1 });
  const nextVersion = prevLatest ? Number(prevLatest.version || 1) + 1 : 1;

  if (prevLatest) {
    await RoundResult.updateMany(
      { reviewRound: roundId, isLatest: true },
      { $set: { isLatest: false, status: "archived" } }
    );
  }

  const leaderboardEntries = [];
  const nextRoundNumber = Number(reviewRound.roundNumber || 1) + 1;

  for (const entry of preview.entries || []) {
    const decision =
      entry.qualificationStatus === "qualified"
        ? "advance"
        : entry.qualificationStatus === "disqualified"
          ? "disqualify"
          : entry.qualificationStatus === "pending_evaluation" || entry.qualificationStatus === "failed_evaluation"
            ? "hold"
            : "eliminate";

    const displayRank = entry.rank ? `#${entry.rank}` : "—";
    const teamDoc = await Team.findById(entry.team);
    if (teamDoc) {
      const roundIdx = (teamDoc.roundStatus || []).findIndex(
        (rs) => Number(rs.roundNumber) === Number(reviewRound.roundNumber)
      );
      const teamRoundStatus =
        entry.qualificationStatus === "qualified"
          ? "qualified"
          : entry.qualificationStatus === "disqualified"
            ? "disqualified"
            : entry.qualificationStatus === "pending_evaluation" || entry.qualificationStatus === "failed_evaluation"
              ? "pending"
              : "not_qualified";
      const statusEntry = {
        roundNumber: reviewRound.roundNumber,
        status: teamRoundStatus,
        score: entry.overallScore,
        rank: entry.rank,
        feedback: entry.selectionReason || entry.nonSelectionReason,
        decisionReason: entry.selectionReason || entry.nonSelectionReason,
        decidedAt: new Date(),
      };
      if (roundIdx >= 0) teamDoc.roundStatus[roundIdx] = statusEntry;
      else teamDoc.roundStatus.push(statusEntry);

      if (entry.qualificationStatus === "qualified") {
        teamDoc.currentQualifiedRound = Math.max(teamDoc.currentQualifiedRound || 1, nextRoundNumber);
      }
      await teamDoc.save();

      // Send individual notifications
      const recipients = getTeamMemberUserIds(teamDoc);
      if (recipients.length > 0) {
        try {
          await Notification.insertMany(
            recipients.map((recipient) => ({
              recipient,
              hackathon: hackathonId,
              type: entry.qualificationStatus === "qualified" ? "qualification" : "results_published",
              title: `Round ${reviewRound.roundNumber} Results Published: ${entry.teamName}`,
              body:
                entry.qualificationStatus === "qualified"
                  ? entry.selectionReason
                  : entry.nonSelectionReason,
              actionUrl: `/student/hackathons/${hackathonId}/results`,
            }))
          );
        } catch (nErr) {
          console.warn(`[qualificationEngine] Publish notification note: ${nErr.message}`);
        }
      }
    }

    leaderboardEntries.push({
      rank: entry.rank,
      displayRank,
      team: entry.team,
      teamName: entry.teamName,
      teamNumber: entry.teamNumber,
      projectTitle: entry.projectTitle,
      totalScore: entry.overallScore ?? null,
      aiScore: entry.overallScore ?? null,
      judgeScore: null,
      decision,
      isTied: entry.isTied,
      isWildcard: entry.isWildcard,
      reasonCategory: entry.reasonCategory,
      selectionReasons: entry.selectionReason ? [entry.selectionReason] : [],
      evidenceCitations: entry.evidenceCitations || [],
      improvementSuggestions: entry.improvementSuggestions || [],
      criterionBreakdown: (entry.criterionScores || []).map((c) => ({
        key: c.key,
        name: c.key,
        score: c.score,
        maxScore: c.maxScore,
        feedback: c.feedback || "",
        evidence: c.evidence || [],
      })),
      submission: entry.submissionId,
      aiReport: entry.aiReportId,
      notes: entry.selectionReason || entry.nonSelectionReason,
      organizerReason: entry.selectionReason || entry.nonSelectionReason,
    });
  }

  const publishedResult = await RoundResult.create({
    hackathon: hackathonId,
    reviewRound: roundId,
    version: nextVersion,
    isLatest: true,
    status: "published",
    publishedBy: organizerId,
    publishedAt: new Date(),
    qualificationPreviewId: preview._id,
    policyVersion: preview.policyVersion,
    leaderboard: leaderboardEntries,
    statistics: {
      totalTeams: preview.statistics?.totalTeamsInRound || leaderboardEntries.length,
      evaluatedTeams: preview.statistics?.totalEvaluatedTeams || 0,
      advanced: preview.statistics?.qualifiedTeams || 0,
      eliminated: preview.statistics?.notQualifiedTeams || 0,
      onHold: (preview.statistics?.pendingEvaluations || 0) + (preview.statistics?.failedEvaluations || 0),
      disqualified: (preview.entries || []).filter((e) => e.qualificationStatus === "disqualified").length,
    },
  });

  await QualificationPreview.findByIdAndUpdate(preview._id, {
    $set: { reviewStatus: "published" },
  });

  // Synchronize authoritative round lifecycle state (final round completes hackathon; non-final round enters published & eligible to unlock next)
  try {
    const totalRoundsCount = await ReviewRound.countDocuments({ hackathon: hackathonId }).catch(() => 0);
    const isFinalRound =
      totalRoundsCount > 0 && Number(reviewRound.roundNumber || 1) >= Number(totalRoundsCount);
    const { markRoundResultsPublishedAndComplete } = require("./roundLifecycleService");
    await markRoundResultsPublishedAndComplete(hackathonId, roundId, organizerId, {
      now: new Date(),
      markCompleted: isFinalRound,
    });
  } catch (lcErr) {
    console.warn(`[qualificationEngine] Round lifecycle sync note: ${lcErr.message}`);
  }

  await logAudit(hackathonId, roundId, organizerId, "RESULTS_PUBLISHED", {
    roundResultId: publishedResult._id,
    version: nextVersion,
    previewId: preview._id,
    qualifiedTeams: preview.statistics?.qualifiedTeams,
  });

  return {
    publishedResult,
    preview,
    qualifiedCount: preview.statistics?.qualifiedTeams || 0,
    notQualifiedCount: preview.statistics?.notQualifiedTeams || 0,
  };
};

const correctPublishedResults = async (hackathonId, roundId, organizerId, { corrections = [], correctionReason = "" }) => {
  await verifyOrganizer(hackathonId, organizerId);
  if (!correctionReason || !String(correctionReason).trim()) {
    const err = new Error("A correction reason is mandatory for auditing result corrections.");
    err.statusCode = 400;
    throw err;
  }
  if (!Array.isArray(corrections) || corrections.length === 0) {
    const err = new Error("At least one team correction entry is required.");
    err.statusCode = 400;
    throw err;
  }

  const currentPublished = await RoundResult.findOne({
    hackathon: hackathonId,
    reviewRound: roundId,
    isLatest: true,
    status: "published",
  });
  if (!currentPublished) {
    const err = new Error("No published RoundResult exists to correct.");
    err.statusCode = 404;
    throw err;
  }

  const reviewRound = await ReviewRound.findOne({ _id: roundId, hackathon: hackathonId });

  const correctionMap = new Map(corrections.map((c) => [String(c.teamId), c]));
  const updatedLeaderboard = currentPublished.leaderboard.map((entry) => {
    const plain = entry.toObject ? entry.toObject() : { ...entry };
    const patch = correctionMap.get(String(plain.team));
    if (patch) {
      if (patch.decision) plain.decision = patch.decision;
      if (typeof patch.totalScore === "number") plain.totalScore = patch.totalScore;
      if (patch.reasonCategory) plain.reasonCategory = patch.reasonCategory;
      if (patch.organizerReason) {
        plain.organizerReason = String(patch.organizerReason);
        plain.notes = String(patch.organizerReason);
      }
      if (typeof patch.isWildcard === "boolean") plain.isWildcard = patch.isWildcard;
    }
    return plain;
  });

  currentPublished.isLatest = false;
  currentPublished.status = "archived";
  await currentPublished.save();

  const nextVer = Number(currentPublished.version || 1) + 1;
  const correctedResult = await RoundResult.create({
    hackathon: hackathonId,
    reviewRound: roundId,
    version: nextVer,
    isLatest: true,
    status: "published",
    publishedBy: organizerId,
    publishedAt: new Date(),
    previousVersionId: currentPublished._id,
    qualificationPreviewId: currentPublished.qualificationPreviewId,
    policyVersion: currentPublished.policyVersion,
    isCorrection: true,
    correctedBy: organizerId,
    correctionReason: String(correctionReason).trim(),
    leaderboard: updatedLeaderboard,
    statistics: {
      totalTeams: updatedLeaderboard.length,
      evaluatedTeams: currentPublished.statistics?.evaluatedTeams || updatedLeaderboard.length,
      advanced: updatedLeaderboard.filter((e) => e.decision === "advance").length,
      eliminated: updatedLeaderboard.filter((e) => e.decision === "eliminate").length,
      onHold: updatedLeaderboard.filter((e) => e.decision === "hold").length,
      disqualified: updatedLeaderboard.filter((e) => e.decision === "disqualify").length,
    },
  });

  // Synchronize updated Team roundStatus + notify affected teams
  for (const corr of corrections) {
    const t = await Team.findById(corr.teamId);
    if (!t) continue;
    const isAdv = corr.decision === "advance";
    if (reviewRound) {
      const idx = (t.roundStatus || []).findIndex((rs) => rs.roundNumber === reviewRound.roundNumber);
      const nextSt = isAdv ? "qualified" : corr.decision === "disqualify" ? "disqualified" : "not_qualified";
      if (idx >= 0) {
        t.roundStatus[idx].status = nextSt;
        t.roundStatus[idx].decisionReason = corr.organizerReason || correctionReason;
      }
      if (isAdv) {
        t.currentQualifiedRound = Math.max(t.currentQualifiedRound || 1, reviewRound.roundNumber + 1);
      }
      await t.save();
    }
    const recipients = getTeamMemberUserIds(t);
    if (recipients.length > 0) {
      try {
        await Notification.insertMany(
          recipients.map((recipient) => ({
            recipient,
            hackathon: hackathonId,
            type: "results_corrected",
            title: `Round ${reviewRound?.roundNumber || 1} Results Corrected (${t.teamName})`,
            body: `Correction reason: ${correctionReason}`,
            actionUrl: `/student/hackathons/${hackathonId}/results`,
          }))
        );
      } catch (_) {}
    }
  }

  await logAudit(hackathonId, roundId, organizerId, "RESULTS_CORRECTED", {
    previousVersion: currentPublished.version,
    newVersion: nextVer,
    correctionReason,
    affectedTeams: corrections.map((c) => c.teamId),
  });

  return correctedResult;
};

// Backwards-compatible alias applyRule(hackathonId, roundId, organizerId)
const applyRule = async (hackathonId, roundId, organizerId) => {
  return await generateQualificationPreview(hackathonId, roundId, organizerId);
};

module.exports = {
  configureRule,
  getRule,
  generateQualificationPreview,
  previewQualification: generateQualificationPreview,
  getLatestPreview,
  updatePreviewSelections,
  finalizeQualification,
  correctPublishedResults,
  applyRule,
};
