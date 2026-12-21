// =============================================
//      HackHub AI — Constrained Grouping Optimizer
// =============================================
// Two-phase matching optimizer:
//   Priority 1: Skill-Complementary Matching across all eligible solo participants
//               (maximizing complementary pillar & skill coverage before domain silos).
//   Priority 2: Intelligent Fallback Matching for generalists or remaining participants
//               (preventing unnecessary isolated 1-member teams within size constraints).
// =============================================

const { calculatePairCompatibility } = require("./pairwiseScorer");
const { evaluateTeamComposition } = require("./teamEvaluator");
const { SPECIALIZED_PILLARS } = require("./normalizer");

/**
 * Finds an optimal partition of team sizes for N participants
 * such that every team size satisfies minSize <= size <= maxSize,
 * maximizing assigned participants and minimizing variance in team sizes.
 *
 * @param {number} totalCount - Number of participants
 * @param {number} minSize - Minimum team size
 * @param {number} maxSize - Maximum team size
 * @returns {Array<number>} Array of team sizes, e.g. [3, 2] for totalCount=5 (min 2, max 4)
 */
function findOptimalTeamSizes(totalCount, minSize, maxSize) {
  if (totalCount < minSize) return [];

  let bestPartition = null;

  const minTeams = 1;
  const maxTeams = Math.floor(totalCount / minSize);

  for (let k = minTeams; k <= maxTeams; k++) {
    const minPossibleSum = k * minSize;
    const maxPossibleSum = k * maxSize;

    if (minPossibleSum > totalCount) continue;

    const assignedSum = Math.min(totalCount, maxPossibleSum);
    const unassigned = totalCount - assignedSum;

    const baseSize = Math.floor(assignedSum / k);
    const remainder = assignedSum % k;

    if (baseSize < minSize || baseSize > maxSize || (remainder > 0 && baseSize + 1 > maxSize)) {
      continue;
    }

    const sizes = [];
    for (let i = 0; i < k; i++) {
      sizes.push(i < remainder ? baseSize + 1 : baseSize);
    }

    const avg = assignedSum / k;
    const variance = sizes.reduce((acc, s) => acc + Math.pow(s - avg, 2), 0) / k;

    if (
      !bestPartition ||
      unassigned < bestPartition.unassigned ||
      (unassigned === bestPartition.unassigned && variance < bestPartition.variance)
    ) {
      bestPartition = { unassigned, variance, sizes };
    }

    if (unassigned === 0 && variance <= 0.5) {
      break;
    }
  }

  return bestPartition ? bestPartition.sizes : [];
}

/**
 * Computes how much a candidate improves a growing team under Priority 1 (complementary skills)
 * or Priority 2 (domain/interest/proficiency fallback).
 */
function scoreCandidateAddition(teamMembers, candidate, preferComplementary = true) {
  const existingPillars = new Set();
  const existingRoles = new Set();
  teamMembers.forEach((m) => {
    (m.activeSpecializedPillars || []).forEach((p) => existingPillars.add(p));
    if (m.primaryRole) existingRoles.add(m.primaryRole);
  });

  const candPillars = candidate.activeSpecializedPillars || [];
  const newPillarsCount = candPillars.filter((p) => !existingPillars.has(p)).length;
  const duplicatesRole = candidate.primaryRole && existingRoles.has(candidate.primaryRole);

  let compSum = 0;
  let compSkillSum = 0;
  let domainSum = 0;

  for (const m of teamMembers) {
    const res = calculatePairCompatibility(m, candidate);
    compSum += res.score;
    compSkillSum += res.breakdown?.complementarySkills || 0;
    domainSum += res.breakdown?.domainAlignment || 0;
  }

  const count = Math.max(1, teamMembers.length);
  const avgPair = compSum / count;
  const avgCompSkill = compSkillSum / count;
  const avgDomain = domainSum / count;

  if (preferComplementary) {
    // Priority 1: Maximize uncovered pillars & complementary skills first
    const rolePenalty = duplicatesRole && newPillarsCount === 0 ? -16 : 0;
    return newPillarsCount * 32 + avgCompSkill * 1.3 + avgPair * 0.6 + avgDomain * 0.25 + rolePenalty;
  }

  // Priority 2 fallback: Group smoothly using domain/interest/experience compatibility
  return avgPair + avgDomain * 0.4 + newPillarsCount * 8;
}

/**
 * Selects maximally diverse anchor candidates when seeding multiple complementary teams
 * so specialized roles spread across teams rather than clumping into one team.
 */
function pickDiverseAnchors(pool, count) {
  if (pool.length <= count) {
    return { anchors: pool.splice(0, pool.length), remaining: pool };
  }

  const indexed = pool.map((cand, origIdx) => ({ cand, origIdx }));
  const ranked = [...indexed].sort((a, b) => {
    const pDiff =
      (b.cand.activeSpecializedPillars?.length || 0) -
      (a.cand.activeSpecializedPillars?.length || 0);
    if (pDiff !== 0) return pDiff;
    const sDiff = (b.cand.skills?.length || 0) - (a.cand.skills?.length || 0);
    if (sDiff !== 0) return sDiff;
    return String(a.cand.userId || "").localeCompare(String(b.cand.userId || ""));
  });

  const anchors = [];
  const usedRoles = new Set();
  const usedOrigIndices = new Set();

  // First pass: pick anchors with distinct primaryRoles
  for (const { cand, origIdx } of ranked) {
    if (anchors.length >= count) break;
    if (!usedRoles.has(cand.primaryRole)) {
      anchors.push(cand);
      usedRoles.add(cand.primaryRole);
      usedOrigIndices.add(origIdx);
    }
  }

  // Fill remaining anchor slots if fewer unique roles exist
  for (const { cand, origIdx } of ranked) {
    if (anchors.length >= count) break;
    if (!usedOrigIndices.has(origIdx)) {
      anchors.push(cand);
      usedOrigIndices.add(origIdx);
    }
  }

  const remaining = pool.filter((_, idx) => !usedOrigIndices.has(idx));
  return { anchors, remaining };
}

/**
 * Forms teams for a specific pool of target sizes using complementary or fallback priority,
 * followed by local 2-opt swap optimization.
 */
function buildTeamsForSizes(candidates, targetSizes, options = {}) {
  const { minTeamSize, maxTeamSize, preferComplementary = true } = options;
  if (!candidates.length || !targetSizes.length) {
    return { teams: [], leftovers: [...candidates] };
  }

  const workingPool = [...candidates];
  const teamCount = targetSizes.length;
  const { anchors, remaining } = pickDiverseAnchors(workingPool, teamCount);

  const teams = targetSizes.map((targetSize, idx) => ({
    targetSize,
    members: anchors[idx] ? [anchors[idx]] : [],
  }));

  let pool = [...remaining];

  // Fill teams round-robin by highest marginal complementary/fallback gain
  let added = true;
  while (added && pool.length > 0) {
    added = false;
    for (let t = 0; t < teams.length && pool.length > 0; t++) {
      if (teams[t].members.length >= teams[t].targetSize) continue;

      let bestIdx = 0;
      let bestScore = -Infinity;

      for (let i = 0; i < pool.length; i++) {
        const gain = scoreCandidateAddition(teams[t].members, pool[i], preferComplementary);
        if (gain > bestScore) {
          bestScore = gain;
          bestIdx = i;
        }
      }

      teams[t].members.push(pool[bestIdx]);
      pool.splice(bestIdx, 1);
      added = true;
    }
  }

  const formedTeams = teams.map((t) => t.members).filter((m) => m.length >= minTeamSize && m.length <= maxTeamSize);

  // Local 2-Opt Swap Optimization to maximize overall complementarity & score
  if (formedTeams.length >= 2) {
    const evalObjective = (teamMembers) => {
      const ev = evaluateTeamComposition(teamMembers, minTeamSize, maxTeamSize);
      return ev.overallScore + (ev.coveredPillars?.length || 0) * (preferComplementary ? 8 : 3);
    };

    let improved = true;
    let iterations = 0;
    const maxIterations = 20;

    while (improved && iterations < maxIterations) {
      improved = false;
      iterations++;

      for (let t1 = 0; t1 < formedTeams.length; t1++) {
        for (let t2 = t1 + 1; t2 < formedTeams.length; t2++) {
          const teamA = formedTeams[t1];
          const teamB = formedTeams[t2];
          const currentSum = evalObjective(teamA) + evalObjective(teamB);

          for (let i = 0; i < teamA.length; i++) {
            for (let j = 0; j < teamB.length; j++) {
              const candA = [...teamA];
              const candB = [...teamB];
              candA[i] = teamB[j];
              candB[j] = teamA[i];

              const newSum = evalObjective(candA) + evalObjective(candB);
              if (newSum > currentSum + 2) {
                formedTeams[t1] = candA;
                formedTeams[t2] = candB;
                improved = true;
                break;
              }
            }
            if (improved) break;
          }
          if (improved) break;
        }
        if (improved) break;
      }
    }
  }

  return { teams: formedTeams, leftovers: pool };
}

/**
 * Generates optimal candidate team groupings from eligible solo participants.
 * Applies Priority 1 (Skill-Complementary) first and Priority 2 (Intelligent Fallback)
 * so general/similar participants are still grouped into valid multi-member teams
 * rather than being left unnecessarily isolated.
 *
 * @param {Array<Object>} candidates - Normalized participant profiles
 * @param {Object} options - { minTeamSize, maxTeamSize, existingTeamCount }
 * @returns {Object} { proposals: Array, unmatched: Array, summary: Object }
 */
function buildProposalObject(teamMembers, teamNum, configuredMinSize, maxTeamSize, idx) {
  const evaluation = evaluateTeamComposition(teamMembers, configuredMinSize, maxTeamSize, teamNum);
  const isSoloTeam = teamMembers.length === 1;

  return {
    proposalId: `prop_${Date.now()}_${idx + 1}`,
    tempId: `proposal_${idx + 1}`,
    teamNumberSuggestion: teamNum,
    teamName: evaluation.proposedTeamName,
    proposedTeamName: evaluation.proposedTeamName,
    dominantDomain: evaluation.dominantDomain,
    matchScore: evaluation.overallScore,
    compatibilityScore: evaluation.overallScore,
    matchingStrategy: evaluation.matchingStrategy,
    strategyLabel: evaluation.strategyLabel,
    isSoloTeam,
    size: teamMembers.length,
    memberCount: teamMembers.length,
    memberIds: teamMembers.map((m) => m.userId),
    members: teamMembers.map((m) => ({
      _id: m.userId,
      studentId: m.userId,
      name: m.name,
      email: m.email,
      preferredDomain: m.preferredDomain,
      isInferredDomain: m.isInferredDomain,
      skills: m.skills,
      experienceLevel: m.experienceLevel,
      role: m.primaryRole,
      primaryRole: m.primaryRole,
      contribution: m.contribution,
      teamFormationMode: m.teamFormationMode,
      sourceType: m.sourceType || "unassigned",
      currentTeamId: m.currentTeamId || null,
      currentTeamName: m.currentTeamName || null,
    })),
    rationale: evaluation.rationale,
    matchRationale: evaluation.rationale,
    sharedDomainExplanation: evaluation.sharedDomainExplanation,
    complementarySkillsExplanation: evaluation.complementarySkillsExplanation,
    memberSummaries: evaluation.memberSummaries,
    coveredPillars: evaluation.coveredPillars,
    coveredPillarLabels: evaluation.coveredPillarLabels,
    missingCoverage: evaluation.missingCoverage,
    warnings: evaluation.warnings,
    complementarySkills: [...new Set(teamMembers.flatMap((m) => m.skills || []))],
    domainInterests: [...new Set(teamMembers.flatMap((m) => m.domainInterests || []))],
    averageTeamExperience: teamMembers.some((m) => m.experienceLevel === "advanced")
      ? "Advanced"
      : teamMembers.some((m) => m.experienceLevel === "intermediate")
      ? "Intermediate"
      : "Beginner",
  };
}

function summarizeProposalsResult(proposals, unmatched, totalEligible, configuredMinSize, maxTeamSize, effectiveMinSize) {
  const complementaryProposalsCount = proposals.filter((p) => p.matchingStrategy === "complementary").length;
  const fallbackProposalsCount = proposals.filter((p) => p.matchingStrategy === "fallback").length;
  const soloProposalsCount = proposals.filter((p) => p.matchingStrategy === "solo").length;

  let matchingStrategy = "none";
  const activeStrategies = [
    complementaryProposalsCount > 0 ? "complementary" : null,
    fallbackProposalsCount > 0 ? "fallback" : null,
    soloProposalsCount > 0 ? "solo" : null,
  ].filter(Boolean);
  if (activeStrategies.length > 1) {
    matchingStrategy = "hybrid";
  } else if (activeStrategies.length === 1) {
    matchingStrategy = activeStrategies[0];
  }

  const matchedParticipantsCount = proposals.reduce((sum, p) => sum + (p.members?.length || 0), 0);

  return {
    proposals,
    unmatched,
    summary: {
      totalEligible,
      proposedTeams: proposals.length,
      matchedParticipantsCount,
      unmatchedCount: unmatched.length,
      minTeamSize: configuredMinSize,
      maxTeamSize,
      effectiveMinSize,
      matchingStrategy,
      complementaryProposalsCount,
      fallbackProposalsCount,
      soloProposalsCount,
    },
  };
}

function formOptimalTeams(candidates = [], options = {}) {
  const configuredMinSize = Math.max(1, Number(options.minTeamSize) || 2);
  const maxTeamSize = Math.max(configuredMinSize, Number(options.maxTeamSize) || 4);
  const existingTeamCount = Number(options.existingTeamCount) || 0;

  // When maxTeamSize >= 2, team matching still prefers forming multi-member teams (>= 2)
  // first even when minTeamSize is 1. Any remaining unassigned participant (no Team doc yet)
  // is then promoted to a valid 1-member solo team proposal when configuredMinSize === 1.
  const effectiveMinSize = maxTeamSize >= 2 ? Math.max(2, configuredMinSize) : 1;

  // Edge Case: maxTeamSize === 1 (individual-only hackathon)
  if (maxTeamSize === 1) {
    const proposals = [];
    const unmatched = [];
    let proposalIdx = 0;
    for (const c of candidates) {
      if ((c.sourceType || "unassigned") === "unassigned") {
        const teamNum = existingTeamCount + proposalIdx + 1;
        proposals.push(buildProposalObject([c], teamNum, configuredMinSize, maxTeamSize, proposalIdx));
        proposalIdx += 1;
      } else {
        unmatched.push({
          ...c,
          _id: c.userId,
          studentId: c.userId,
          role: c.primaryRole,
          reason: "Hackathon is configured for individual participation only (maximum team size is 1).",
        });
      }
    }
    return summarizeProposalsResult(proposals, unmatched, candidates.length, configuredMinSize, maxTeamSize, effectiveMinSize);
  }

  // Edge Case: Insufficient candidates for even one multi-member team
  if (candidates.length < effectiveMinSize) {
    const proposals = [];
    const unmatched = [];
    let proposalIdx = 0;

    for (const c of candidates) {
      // Rule B & D: When minTeamSize === 1, an unassigned solo participant (team: null)
      // MUST become a real 1-member team instead of being dropped or left orphaned.
      // Participants who already own an unfinalized 1-member solo_team document stay in
      // `unmatched` so no duplicate Team document is proposed for them.
      if (configuredMinSize === 1 && (c.sourceType || "unassigned") === "unassigned") {
        const teamNum = existingTeamCount + proposalIdx + 1;
        proposals.push(buildProposalObject([c], teamNum, configuredMinSize, maxTeamSize, proposalIdx));
        proposalIdx += 1;
      } else {
        const reason =
          candidates.length === 1
            ? "Only 1 eligible solo participant is available and no compatible partner or open team capacity exists, so they will remain a solo team."
            : `Not enough eligible solo participants to form a team (need at least ${effectiveMinSize}, only ${candidates.length} available).`;
        unmatched.push({
          ...c,
          _id: c.userId,
          studentId: c.userId,
          role: c.primaryRole,
          reason,
        });
      }
    }

    return summarizeProposalsResult(proposals, unmatched, candidates.length, configuredMinSize, maxTeamSize, effectiveMinSize);
  }

  // Stable deterministic ordering
  const sortedCandidates = [...candidates].sort((a, b) => {
    const idA = String(a.userId || a._id || a.email || "");
    const idB = String(b.userId || b._id || b.email || "");
    return idA.localeCompare(idB);
  });

  // Separate specialized candidates (Priority 1) from generalist/unspecified profiles (Priority 2)
  const specializedPool = sortedCandidates.filter((c) => c.hasSpecializedSkills);
  const generalPool = sortedCandidates.filter((c) => !c.hasSpecializedSkills);

  let formedTeams = [];
  let unassignedPool = [];

  const specSizes =
    specializedPool.length >= effectiveMinSize
      ? findOptimalTeamSizes(specializedPool.length, effectiveMinSize, maxTeamSize)
      : [];
  const genSizes =
    generalPool.length >= effectiveMinSize
      ? findOptimalTeamSizes(generalPool.length, effectiveMinSize, maxTeamSize)
      : [];

  const specAssignedTotal = specSizes.reduce((a, b) => a + b, 0);
  const genAssignedTotal = genSizes.reduce((a, b) => a + b, 0);

  // Split Priority 1 vs Priority 2 cleanly ONLY when neither sub-pool leaves orphans;
  // otherwise solve jointly so nobody is left isolated when teams can absorb them!
  if (
    specializedPool.length > 0 &&
    generalPool.length > 0 &&
    specAssignedTotal === specializedPool.length &&
    genAssignedTotal === generalPool.length
  ) {
    const specResult = buildTeamsForSizes(specializedPool, specSizes, {
      minTeamSize: effectiveMinSize,
      maxTeamSize,
      preferComplementary: true,
    });
    const genResult = buildTeamsForSizes(generalPool, genSizes, {
      minTeamSize: effectiveMinSize,
      maxTeamSize,
      preferComplementary: false,
    });
    formedTeams = [...specResult.teams, ...genResult.teams];
    unassignedPool = [...specResult.leftovers, ...genResult.leftovers];
  } else {
    const jointSizes = findOptimalTeamSizes(sortedCandidates.length, effectiveMinSize, maxTeamSize);
    const preferComplementary = specializedPool.length >= 2;
    const jointResult = buildTeamsForSizes(sortedCandidates, jointSizes, {
      minTeamSize: effectiveMinSize,
      maxTeamSize,
      preferComplementary,
    });
    formedTeams = jointResult.teams;
    unassignedPool = jointResult.leftovers;
  }

  // If 1 or more unassigned candidates remain ONLY because of strict minSize/maxSize parity
  // (e.g. min=3, max=4 with existing team capacity), absorb when a valid slot exists without exceeding maxTeamSize
  if (unassignedPool.length > 0 && formedTeams.length > 0) {
    const remainingUnassigned = [];
    for (const orphan of unassignedPool) {
      let bestTeamIdx = -1;
      let bestGain = -Infinity;
      for (let t = 0; t < formedTeams.length; t++) {
        if (formedTeams[t].length < maxTeamSize) {
          const gain = scoreCandidateAddition(formedTeams[t], orphan, true);
          if (gain > bestGain) {
            bestGain = gain;
            bestTeamIdx = t;
          }
        }
      }
      if (bestTeamIdx !== -1) {
        formedTeams[bestTeamIdx].push(orphan);
      } else {
        remainingUnassigned.push(orphan);
      }
    }
    unassignedPool = remainingUnassigned;
  }

  // Build Proposal Objects with Rich Explainability & Strategy Classification
  const proposals = formedTeams.map((teamMembers, idx) =>
    buildProposalObject(teamMembers, existingTeamCount + idx + 1, configuredMinSize, maxTeamSize, idx)
  );

  // Rule D: When minTeamSize === 1, any leftover unassigned participant (no Team doc yet)
  // becomes a valid 1-member solo team proposal instead of being orphaned.
  const stillUnmatchedPool = [];
  for (const c of unassignedPool) {
    if (configuredMinSize === 1 && (c.sourceType || "unassigned") === "unassigned") {
      const idx = proposals.length;
      proposals.push(buildProposalObject([c], existingTeamCount + idx + 1, configuredMinSize, maxTeamSize, idx));
    } else {
      stillUnmatchedPool.push(c);
    }
  }

  // Format Unmatched Participants with Honest Reasons
  const unmatched = stillUnmatchedPool.map((c) => {
    let reason = "";
    if (stillUnmatchedPool.length === 1) {
      reason =
        "Only 1 remaining solo participant could not fit into available team capacity without exceeding maximum team size.";
    } else if (!c.preferredDomain && (!c.skills || c.skills.length === 0)) {
      reason = "Profile skills and domain preferences are missing; insufficient team slots under current size limits.";
    } else {
      reason = `Unable to group within configured team size range (${configuredMinSize}-${maxTeamSize} members).`;
    }

    return {
      _id: c.userId,
      studentId: c.userId,
      name: c.name,
      email: c.email,
      preferredDomain: c.preferredDomain,
      skills: c.skills,
      experienceLevel: c.experienceLevel,
      role: c.primaryRole,
      sourceType: c.sourceType || "unassigned",
      currentTeamId: c.currentTeamId || null,
      currentTeamName: c.currentTeamName || null,
      reason,
    };
  });

  return summarizeProposalsResult(
    proposals,
    unmatched,
    candidates.length,
    configuredMinSize,
    maxTeamSize,
    effectiveMinSize
  );
}

module.exports = {
  findOptimalTeamSizes,
  formOptimalTeams,
};
