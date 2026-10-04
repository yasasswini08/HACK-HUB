// =============================================
//      HackHub AI — Qualification Engine
// =============================================
// Applies an organizer-configured QualificationRule
// (models/QualificationRule.js, built in Phase 1) to the
// multi-judge aggregate scores (evaluationScoreService)
// for a review round, and produces a transparent
// per-team outcome (spec Parts N, O):
//
//   Part N: "Organizer controls qualification... Judges
//   must NOT permanently eliminate teams unless the
//   organizer explicitly configures such permission."
//
//   Part O: "Never show only 'Rejected'... show score
//   breakdown, primary reason, judge feedback, areas
//   for improvement."
//
// This is a PREVIEW/CONFIRM workflow, same pattern as
// services/allocationService.js — computeQualification()
// never writes anything by itself; only
// finalizeQualification() persists an outcome, and only
// when the organizer explicitly calls it.
// =============================================

const Hackathon = require("../models/Hackathon");
const ReviewRound = require("../models/ReviewRound");
const QualificationRule = require("../models/QualificationRule");
const Team = require("../models/Team");
const { getRoundAggregates } = require("./evaluationScoreService");

const fail = (message, statusCode = 400) => {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
};

const assertOrganizerOwnsRound = async (hackathonId, roundId, organizerId) => {
  const hackathon = await Hackathon.findById(hackathonId);
  if (!hackathon) throw fail("Hackathon not found", 404);
  if (hackathon.organizer.toString() !== organizerId.toString()) {
    throw fail("Not authorized. Only the organizer who owns this hackathon can manage qualification.", 403);
  }
  const round = await ReviewRound.findById(roundId);
  if (!round || round.hackathon.toString() !== hackathonId.toString()) {
    throw fail("Review round not found for this hackathon", 404);
  }
  return { hackathon, round };
};

// ---------------------------------------------
// configureRule — create or update the round's
// qualification rule. Organizer-only (enforced by the
// "qualification:configure" permission — explicitly
// FORBIDDEN for judges in config/permissions.js).
// ---------------------------------------------
const configureRule = async (hackathonId, roundId, organizerId, ruleData) => {
  await assertOrganizerOwnsRound(hackathonId, roundId, organizerId);

  const { ruleType, minimumScore, topN, topPercentage } = ruleData;
  if (!["minimum_score", "top_n", "top_percentage", "combined"].includes(ruleType)) {
    throw fail("Invalid ruleType", 400);
  }
  if ((ruleType === "minimum_score" || ruleType === "combined") && minimumScore == null) {
    throw fail("minimumScore is required for this rule type", 400);
  }
  if ((ruleType === "top_n" || ruleType === "combined") && topN == null && topPercentage == null) {
    throw fail("topN or topPercentage is required for this rule type", 400);
  }

  const rule = await QualificationRule.findOneAndUpdate(
    { reviewRound: roundId },
    {
      hackathon: hackathonId,
      reviewRound: roundId,
      ruleType,
      minimumScore: minimumScore ?? null,
      topN: topN ?? null,
      topPercentage: topPercentage ?? null,
      status: "configured",
      appliedAt: null,
      createdBy: organizerId,
    },
    { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
  );

  return rule;
};

// ---------------------------------------------
// applyRule — pure function: given aggregates + a rule,
// decide qualified/not for each team. No I/O.
// ---------------------------------------------
const applyRule = (aggregates, rule) => {
  const scored = aggregates.filter((a) => a.averageScore !== null);
  const sorted = [...scored].sort((a, b) => b.averageScore - a.averageScore);

  const meetsMinimum = (a) => rule.minimumScore == null || a.averageScore >= rule.minimumScore;

  let topSet = new Set(sorted.map((a) => a.team._id.toString()));
  if (rule.ruleType === "top_n" || (rule.ruleType === "combined" && rule.topN != null)) {
    topSet = new Set(sorted.slice(0, rule.topN).map((a) => a.team._id.toString()));
  } else if (rule.ruleType === "top_percentage" || (rule.ruleType === "combined" && rule.topPercentage != null)) {
    const cutoff = Math.ceil((rule.topPercentage / 100) * sorted.length);
    topSet = new Set(sorted.slice(0, cutoff).map((a) => a.team._id.toString()));
  }

  return aggregates.map((a) => {
    if (a.averageScore === null) {
      return { ...a, qualified: false, primaryReason: "Not evaluated by any judge yet" };
    }

    const inTop = topSet.has(a.team._id.toString());
    const passesMinimum = meetsMinimum(a);
    const qualified =
      rule.ruleType === "minimum_score"
        ? passesMinimum
        : rule.ruleType === "top_n" || rule.ruleType === "top_percentage"
        ? inTop
        : passesMinimum && inTop; // combined

    let primaryReason = "";
    if (!qualified) {
      if (!passesMinimum) primaryReason = `Score ${a.averageScore} below the minimum of ${rule.minimumScore}`;
      else if (!inTop) primaryReason = "Did not place within the qualifying rank/percentage";

      // Transparent, criterion-level reason (spec Part O):
      // the lowest-scoring criterion (as a fraction of its
      // max) across judges, averaged.
      const criterionAverages = new Map();
      for (const judge of a.perJudge) {
        for (const cs of judge.criterionScores) {
          const key = cs.criterionId.toString();
          const entry = criterionAverages.get(key) || { sum: 0, count: 0 };
          entry.sum += cs.score;
          entry.count += 1;
          criterionAverages.set(key, entry);
        }
      }
      // (criterion NAME lookup happens in the controller,
      // which has the round's evaluationCriteria in scope)
      let weakest = null;
      for (const [key, { sum, count }] of criterionAverages) {
        const avg = sum / count;
        if (!weakest || avg < weakest.avg) weakest = { criterionId: key, avg };
      }
      a.weakestCriterion = weakest;
    }

    return { ...a, qualified, primaryReason };
  });
};

// ---------------------------------------------
// previewQualification — compute the outcome WITHOUT
// persisting anything, for the organizer to review
// before finalizing (spec Part N: "Organizer reviews.
// Organizer finalizes qualification.").
// ---------------------------------------------
const previewQualification = async (hackathonId, roundId, organizerId) => {
  const { round } = await assertOrganizerOwnsRound(hackathonId, roundId, organizerId);

  const rule = await QualificationRule.findOne({ reviewRound: roundId });
  if (!rule) throw fail("Configure a qualification rule for this round first.", 400);

  const aggregates = await getRoundAggregates(hackathonId, roundId);
  const outcomes = applyRule(aggregates, rule);

  // Resolve weakest-criterion ids to human-readable names
  // for the organizer's preview (and later, the student's
  // transparent rejection view).
  const criteriaById = new Map(round.evaluationCriteria.map((c) => [c._id.toString(), c]));
  const enriched = outcomes.map((o) => ({
    ...o,
    weakestCriterion: o.weakestCriterion
      ? { ...o.weakestCriterion, name: criteriaById.get(o.weakestCriterion.criterionId)?.name || "Unknown" }
      : null,
  }));

  return { rule, outcomes: enriched };
};

// ---------------------------------------------
// finalizeQualification — persist the outcome. This is
// the ONLY function in this file that writes team
// status / feedback. Organizer-only, explicit action.
// ---------------------------------------------
const finalizeQualification = async (hackathonId, roundId, organizerId) => {
  const { outcomes, rule } = await previewQualification(hackathonId, roundId, organizerId);

  for (const outcome of outcomes) {
    // Spec Part N: "Judges must NOT permanently
    // eliminate teams unless the organizer explicitly
    // configures such permission." Finalizing here IS
    // that explicit organizer action — Team.status is
    // only ever changed to "eliminated" through this
    // path, never automatically by a judge's individual
    // score submission.
    if (!outcome.qualified) {
      await Team.findByIdAndUpdate(outcome.team._id, { status: "eliminated" });
    }
  }

  rule.status = "applied";
  rule.appliedAt = new Date();
  await rule.save();

  return { rule, outcomes };
};

module.exports = { configureRule, previewQualification, finalizeQualification, applyRule };
