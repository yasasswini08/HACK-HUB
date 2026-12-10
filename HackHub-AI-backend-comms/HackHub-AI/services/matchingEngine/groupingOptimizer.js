// =============================================
//      HackHub AI — Constrained Grouping Optimizer
// =============================================
// Assembles eligible solo participants into optimal, valid teams
// respecting hackathon team size constraints (minTeamSize, maxTeamSize),
// domain affinity, complementary skill coverage, and local 2-opt improvement.
// =============================================

const { calculatePairCompatibility } = require("./pairwiseScorer");
const { evaluateTeamComposition } = require("./teamEvaluator");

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

  // Best partition tracker: { assignedCount, variance, sizes }
  let bestPartition = null;

  // Search over possible number of teams
  const minTeams = Math.ceil(totalCount / maxSize);
  const maxTeams = Math.floor(totalCount / minSize);

  for (let k = minTeams; k <= maxTeams; k++) {
    // We want to form k teams
    // Target assigned: find largest S <= totalCount such that S can be split into k parts in [minSize, maxSize]
    const minPossibleSum = k * minSize;
    const maxPossibleSum = k * maxSize;

    if (minPossibleSum > totalCount) continue;

    const assignedSum = Math.min(totalCount, maxPossibleSum);
    const unassigned = totalCount - assignedSum;

    // Distribute assignedSum across k teams as evenly as possible
    const baseSize = Math.floor(assignedSum / k);
    const remainder = assignedSum % k;

    if (baseSize < minSize || baseSize > maxSize || (remainder > 0 && baseSize + 1 > maxSize)) {
      continue;
    }

    const sizes = [];
    for (let i = 0; i < k; i++) {
      sizes.push(i < remainder ? baseSize + 1 : baseSize);
    }

    // Variance calculation
    const avg = assignedSum / k;
    const variance = sizes.reduce((acc, s) => acc + Math.pow(s - avg, 2), 0) / k;

    if (
      !bestPartition ||
      unassigned < bestPartition.unassigned ||
      (unassigned === bestPartition.unassigned && variance < bestPartition.variance)
    ) {
      bestPartition = { unassigned, variance, sizes };
    }

    // If perfectly assigned all with 0 unassigned, we found an exact partition
    if (unassigned === 0 && variance <= 0.5) {
      break;
    }
  }

  return bestPartition ? bestPartition.sizes : [];
}

/**
 * Generates optimal candidate team groupings from eligible solo participants
 *
 * @param {Array<Object>} candidates - Normalized participant profiles
 * @param {Object} options - { minTeamSize, maxTeamSize, existingTeamCount }
 * @returns {Object} { proposals: Array, unmatched: Array, summary: Object }
 */
function formOptimalTeams(candidates = [], options = {}) {
  const minTeamSize = Math.max(1, Number(options.minTeamSize) || 2);
  const maxTeamSize = Math.max(minTeamSize, Number(options.maxTeamSize) || 4);
  const existingTeamCount = Number(options.existingTeamCount) || 0;

  // 1. Edge Case: Participant pool smaller than minTeamSize
  if (candidates.length < minTeamSize) {
    return {
      proposals: [],
      unmatched: candidates.map((c) => ({
        ...c,
        reason: `Not enough eligible solo participants to meet minimum team size of ${minTeamSize} (only ${candidates.length} available).`,
      })),
      summary: {
        totalEligible: candidates.length,
        proposedTeams: 0,
        unmatchedCount: candidates.length,
        minTeamSize,
        maxTeamSize,
      },
    };
  }

  // Stable deterministic sorting: sort by userId or email
  const sortedCandidates = [...candidates].sort((a, b) => {
    const idA = String(a.userId || a._id || a.email || "");
    const idB = String(b.userId || b._id || b.email || "");
    return idA.localeCompare(idB);
  });

  // 2. Domain-based Partitioning
  // Group candidates into primary domain buckets
  const domainBuckets = new Map();
  const unassignedPool = [];

  sortedCandidates.forEach((c) => {
    const domain = c.preferredDomain || "Unspecified";
    if (!domainBuckets.has(domain)) {
      domainBuckets.set(domain, []);
    }
    domainBuckets.get(domain).push(c);
  });

  const formedTeams = [];
  const domainLeftovers = [];

  // 3. Intra-Domain Formation
  // Form teams within each domain bucket that has sufficient participants
  for (const [domain, pool] of domainBuckets.entries()) {
    if (pool.length >= minTeamSize) {
      const targetSizes = findOptimalTeamSizes(pool.length, minTeamSize, maxTeamSize);
      let poolIndex = 0;

      for (const size of targetSizes) {
        // Form a team of 'size' candidates
        // Greedy seed selection: pick anchor and add best complementary teammates
        const teamMembers = [];
        // Anchor
        teamMembers.push(pool[poolIndex++]);

        while (teamMembers.length < size && poolIndex < pool.length) {
          let bestIdx = -1;
          let bestSynergy = -1;

          for (let i = poolIndex; i < pool.length; i++) {
            const candidate = pool[i];
            // Compute average compatibility of this candidate with current team members
            let compSum = 0;
            for (const m of teamMembers) {
              compSum += calculatePairCompatibility(m, candidate).score;
            }
            const avgComp = compSum / teamMembers.length;
            if (avgComp > bestSynergy) {
              bestSynergy = avgComp;
              bestIdx = i;
            }
          }

          if (bestIdx !== -1) {
            // Swap best to poolIndex
            const chosen = pool[bestIdx];
            pool[bestIdx] = pool[poolIndex];
            pool[poolIndex] = chosen;
            teamMembers.push(pool[poolIndex++]);
          } else {
            teamMembers.push(pool[poolIndex++]);
          }
        }

        if (teamMembers.length >= minTeamSize && teamMembers.length <= maxTeamSize) {
          formedTeams.push(teamMembers);
        } else {
          domainLeftovers.push(...teamMembers);
        }
      }

      // Any remaining candidates from this domain pool
      while (poolIndex < pool.length) {
        domainLeftovers.push(pool[poolIndex++]);
      }
    } else {
      domainLeftovers.push(...pool);
    }
  }

  // 4. Cross-Domain Leftover Formation
  // Combine domain leftovers into complementary cross-domain teams
  if (domainLeftovers.length >= minTeamSize) {
    const leftoverSizes = findOptimalTeamSizes(domainLeftovers.length, minTeamSize, maxTeamSize);
    let poolIndex = 0;

    for (const size of leftoverSizes) {
      const teamMembers = [];
      teamMembers.push(domainLeftovers[poolIndex++]);

      while (teamMembers.length < size && poolIndex < domainLeftovers.length) {
        let bestIdx = -1;
        let bestSynergy = -1;

        for (let i = poolIndex; i < domainLeftovers.length; i++) {
          const candidate = domainLeftovers[i];
          let compSum = 0;
          for (const m of teamMembers) {
            compSum += calculatePairCompatibility(m, candidate).score;
          }
          const avgComp = compSum / teamMembers.length;
          if (avgComp > bestSynergy) {
            bestSynergy = avgComp;
            bestIdx = i;
          }
        }

        if (bestIdx !== -1) {
          const chosen = domainLeftovers[bestIdx];
          domainLeftovers[bestIdx] = domainLeftovers[poolIndex];
          domainLeftovers[poolIndex] = chosen;
          teamMembers.push(domainLeftovers[poolIndex++]);
        } else {
          teamMembers.push(domainLeftovers[poolIndex++]);
        }
      }

      if (teamMembers.length >= minTeamSize && teamMembers.length <= maxTeamSize) {
        formedTeams.push(teamMembers);
      } else {
        unassignedPool.push(...teamMembers);
      }
    }

    while (poolIndex < domainLeftovers.length) {
      unassignedPool.push(domainLeftovers[poolIndex++]);
    }
  } else {
    unassignedPool.push(...domainLeftovers);
  }

  // 5. Local 2-Opt Improvement: Member Swap Optimization
  // Attempt member swaps between formed teams if the swap improves sum of team scores
  if (formedTeams.length >= 2) {
    let improved = true;
    let iterations = 0;
    const maxIterations = 15;

    while (improved && iterations < maxIterations) {
      improved = false;
      iterations++;

      for (let t1 = 0; t1 < formedTeams.length; t1++) {
        for (let t2 = t1 + 1; t2 < formedTeams.length; t2++) {
          const teamA = formedTeams[t1];
          const teamB = formedTeams[t2];

          const scoreA = evaluateTeamComposition(teamA, minTeamSize, maxTeamSize).overallScore;
          const scoreB = evaluateTeamComposition(teamB, minTeamSize, maxTeamSize).overallScore;
          const currentSum = scoreA + scoreB;

          for (let i = 0; i < teamA.length; i++) {
            for (let j = 0; j < teamB.length; j++) {
              // Try swapping teamA[i] and teamB[j]
              const candidateA = [...teamA];
              const candidateB = [...teamB];

              candidateA[i] = teamB[j];
              candidateB[j] = teamA[i];

              const newScoreA = evaluateTeamComposition(candidateA, minTeamSize, maxTeamSize).overallScore;
              const newScoreB = evaluateTeamComposition(candidateB, minTeamSize, maxTeamSize).overallScore;
              const newSum = newScoreA + newScoreB;

              if (newSum > currentSum + 3) {
                // Meaningful improvement found! Apply swap
                formedTeams[t1] = candidateA;
                formedTeams[t2] = candidateB;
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

  // 6. Build Proposal Objects with Rich Explainability
  const proposals = formedTeams.map((teamMembers, idx) => {
    const teamNum = existingTeamCount + idx + 1;
    const evaluation = evaluateTeamComposition(teamMembers, minTeamSize, maxTeamSize, teamNum);

    return {
      proposalId: `prop_${Date.now()}_${idx + 1}`,
      tempId: `proposal_${idx + 1}`,
      teamNumberSuggestion: teamNum,
      teamName: evaluation.proposedTeamName,
      proposedTeamName: evaluation.proposedTeamName,
      dominantDomain: evaluation.dominantDomain,
      matchScore: evaluation.overallScore,
      compatibilityScore: evaluation.overallScore,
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
      })),
      rationale: evaluation.rationale,
      matchRationale: evaluation.rationale,
      sharedDomainExplanation: evaluation.sharedDomainExplanation,
      complementarySkillsExplanation: evaluation.complementarySkillsExplanation,
      coveredPillars: evaluation.coveredPillars,
      missingCoverage: evaluation.missingCoverage,
      warnings: evaluation.warnings,
      complementarySkills: [...new Set(teamMembers.flatMap((m) => m.skills))],
      domainInterests: [...new Set(teamMembers.flatMap((m) => m.domainInterests))],
      averageTeamExperience: teamMembers.some((m) => m.experienceLevel === "advanced")
        ? "Advanced"
        : teamMembers.some((m) => m.experienceLevel === "intermediate")
        ? "Intermediate"
        : "Beginner",
    };
  });

  // 7. Format Unmatched Participants with Honest, Specific Reasons
  const unmatched = unassignedPool.map((c) => {
    let reason = "";
    if (!c.preferredDomain && (!c.skills || c.skills.length === 0)) {
      reason = "Preferred domain and technical skills are missing from profile. Profile completion required.";
    } else if (unassignedPool.length < minTeamSize) {
      reason = `Not enough remaining solo participants to form another complete team meeting the minimum size of ${minTeamSize} (only ${unassignedPool.length} available).`;
    } else {
      reason = `Skill set or domain interests do not sufficiently align with remaining participants to satisfy team composition constraints.`;
    }

    return {
      _id: c.userId,
      studentId: c.userId,
      name: c.name,
      email: c.email,
      preferredDomain: c.preferredDomain,
      skills: c.skills,
      experienceLevel: c.experienceLevel,
      reason,
    };
  });

  return {
    proposals,
    unmatched,
    summary: {
      totalEligible: candidates.length,
      proposedTeams: proposals.length,
      unmatchedCount: unmatched.length,
      minTeamSize,
      maxTeamSize,
    },
  };
}

module.exports = {
  findOptimalTeamSizes,
  formOptimalTeams,
};
