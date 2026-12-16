// =============================================
//      HackHub AI — Pairwise Compatibility Scorer
// =============================================
// Compares two eligible participants prioritizing complementary technical skills:
// 1. Complementary technical skills (45% — HIGHEST PRIORITY)
// 2. Preferred-domain alignment (25%)
// 3. Collaboration overlap & shared tools (15%)
// 4. Role and proficiency balance (10%)
// 5. Explicit project-interest & role alignment (5%)
//
// Generates an explainable compatibility score between 0 and 100.
// =============================================

const { calculateDomainCompatibility } = require("./domainSynergy");
const { SPECIALIZED_PILLARS } = require("./normalizer");

/**
 * Calculates pairwise compatibility between two normalized participant profiles.
 * Priority 1 (Skill Complementarity) carries the highest weight so complementary
 * pairs outweigh redundant identical-skill pairs or strict domain silos.
 *
 * @param {Object} p1 - Normalized participant profile
 * @param {Object} p2 - Normalized participant profile
 * @returns {Object} Comprehensive score breakdown and rationale
 */
function calculatePairCompatibility(p1, p2) {
  if (!p1 || !p2) {
    return { score: 0, isComplementaryPair: false, reason: "Invalid participant profile" };
  }

  const p1Pillars = p1.pillarCounts || {};
  const p2Pillars = p2.pillarCounts || {};

  const hasP1Frontend = (p1Pillars.frontend || 0) > 0;
  const hasP2Frontend = (p2Pillars.frontend || 0) > 0;
  const hasP1Design = (p1Pillars.design || 0) > 0;
  const hasP2Design = (p2Pillars.design || 0) > 0;
  const hasP1Backend = (p1Pillars.backend || 0) > 0;
  const hasP2Backend = (p2Pillars.backend || 0) > 0;
  const hasP1Database = (p1Pillars.database || 0) > 0;
  const hasP2Database = (p2Pillars.database || 0) > 0;
  const hasP1AI = (p1Pillars.aiml || 0) > 0;
  const hasP2AI = (p2Pillars.aiml || 0) > 0;
  const hasP1Data = (p1Pillars.data || 0) > 0;
  const hasP2Data = (p2Pillars.data || 0) > 0;
  const hasP1Cloud = (p1Pillars.cloud_devops || 0) > 0;
  const hasP2Cloud = (p2Pillars.cloud_devops || 0) > 0;
  const hasP1Mobile = (p1Pillars.mobile || 0) > 0;
  const hasP2Mobile = (p2Pillars.mobile || 0) > 0;
  const hasP1Web3 = (p1Pillars.web3 || 0) > 0;
  const hasP2Web3 = (p2Pillars.web3 || 0) > 0;

  const p1SpecSet = new Set(SPECIALIZED_PILLARS.filter((k) => (p1Pillars[k] || 0) > 0));
  const p2SpecSet = new Set(SPECIALIZED_PILLARS.filter((k) => (p2Pillars[k] || 0) > 0));
  const unionPillars = [...new Set([...p1SpecSet, ...p2SpecSet])];
  const exclusiveToP1 = [...p1SpecSet].filter((k) => !p2SpecSet.has(k));
  const exclusiveToP2 = [...p2SpecSet].filter((k) => !p1SpecSet.has(k));

  const skillsSetA = new Set((p1.skills || []).map((s) => s.toLowerCase()));
  const skillsBList = p2.skills || [];
  const sharedSkills = skillsBList.filter((s) => skillsSetA.has(s.toLowerCase()));
  const totalUniqueSkills = new Set([
    ...(p1.skills || []).map((s) => s.toLowerCase()),
    ...skillsBList.map((s) => s.toLowerCase()),
  ]).size;
  const overlapRatio = totalUniqueSkills > 0 ? sharedSkills.length / totalUniqueSkills : 0;

  // 1. Complementary Technical Skills (45% Weight: 0 to 45 points — HIGHEST PRIORITY)
  let complementaryScore = 0;
  const complementaryReasons = [];

  // Synergy A: Frontend / Web UI + Backend / API
  if ((hasP1Frontend && hasP2Backend) || (hasP2Frontend && hasP1Backend)) {
    complementaryScore += 24;
    complementaryReasons.push("Frontend UI and Backend/API coverage");
  }

  // Synergy B: UI/UX Design + Frontend Implementation
  if ((hasP1Design && hasP2Frontend) || (hasP2Design && hasP1Frontend)) {
    complementaryScore += 18;
    complementaryReasons.push("UI/UX design and frontend engineering");
  }

  // Synergy C: Backend + Database Specialist
  if ((hasP1Backend && hasP2Database) || (hasP2Backend && hasP1Database)) {
    complementaryScore += 14;
    complementaryReasons.push("Server logic and persistent database architecture");
  }

  // Synergy D: AI/ML + Backend or Frontend Integration
  if (
    (hasP1AI && (hasP2Backend || hasP2Frontend)) ||
    (hasP2AI && (hasP1Backend || hasP1Frontend))
  ) {
    complementaryScore += 16;
    complementaryReasons.push("Machine learning model design and application integration");
  }

  // Synergy E: Data Scientist + ML Engineer or Backend
  if ((hasP1Data && (hasP2AI || hasP2Backend)) || (hasP2Data && (hasP1AI || hasP1Backend))) {
    complementaryScore += 14;
    complementaryReasons.push("Data science analytics and ML/API engineering");
  }

  // Synergy F: Cloud/DevOps + Core Application / ML
  if (
    (hasP1Cloud && (hasP2Backend || hasP2Frontend || hasP2AI)) ||
    (hasP2Cloud && (hasP1Backend || hasP1Frontend || hasP1AI))
  ) {
    complementaryScore += 11;
    complementaryReasons.push("Application engineering and cloud/DevOps deployment");
  }

  // Synergy G: Mobile + Backend / Design
  if ((hasP1Mobile && (hasP2Backend || hasP2Design)) || (hasP2Mobile && (hasP1Backend || hasP1Design))) {
    complementaryScore += 14;
    complementaryReasons.push("Mobile client and backend/design integration");
  }

  // Synergy H: Web3 + Frontend / Backend
  if ((hasP1Web3 && (hasP2Frontend || hasP2Backend)) || (hasP2Web3 && (hasP1Frontend || hasP1Backend))) {
    complementaryScore += 14;
    complementaryReasons.push("Blockchain protocols and full-stack interface");
  }

  // Additional breadth bonus when BOTH contributors add mutually distinct pillars
  if (exclusiveToP1.length >= 1 && exclusiveToP2.length >= 1 && unionPillars.length >= 2) {
    complementaryScore += unionPillars.length >= 3 ? 9 : 6;
  }

  // Evaluate specialization vs redundancy when no cross-pillar rule matched directly
  if (complementaryScore === 0) {
    const hasSkillsA = (p1.skills || []).length > 0;
    const hasSkillsB = (p2.skills || []).length > 0;
    if (exclusiveToP1.length > 0 || exclusiveToP2.length > 0) {
      complementaryScore = 14;
      complementaryReasons.push("Distinct technical specialization added");
    } else if (hasSkillsA && hasSkillsB && overlapRatio < 0.65 && unionPillars.length > 0) {
      complementaryScore = 12;
      complementaryReasons.push("Related technical stack with distinct sub-skills");
    } else if (hasSkillsA && hasSkillsB) {
      // Overlapping or general programming skills — eligible for fallback, lower than complementary matches
      complementaryScore = overlapRatio >= 0.75 ? 5 : 7;
      complementaryReasons.push("Shared / similar technical focus (suitable for fallback grouping)");
    } else {
      complementaryScore = 3;
      complementaryReasons.push("Limited or unspecified skill metadata");
    }
  }

  complementaryScore = Math.min(45, Math.max(0, complementaryScore));
  const isComplementaryPair =
    complementaryScore >= 18 && (exclusiveToP1.length >= 1 || exclusiveToP2.length >= 1) && unionPillars.length >= 2;

  // 2. Preferred-Domain Alignment (25% Weight: 0 to 25 points)
  const domainRes = calculateDomainCompatibility(p1.preferredDomain, p2.preferredDomain, {
    isInferredA: p1.isInferredDomain,
    isInferredB: p2.isInferredDomain,
  });

  const domainWeightMap = {
    exact_declared: 25,
    exact_inferred: 21,
    compatible_synergy: 16,
    missing_one: 12,
    missing_both: 10,
    unrelated: 4,
  };
  const domainScore = domainWeightMap[domainRes.factor] ?? Math.round((domainRes.score / 40) * 25);

  // 3. Collaboration Overlap & Shared Foundations (15% Weight: 0 to 15 points)
  let overlapScore = 6;
  if (isComplementaryPair) {
    if (sharedSkills.length >= 1 && sharedSkills.length <= 3) {
      overlapScore = 15; // Healthy shared baseline (e.g. Git, JS, Python) alongside distinct roles
    } else if (sharedSkills.length > 3) {
      overlapScore = 12;
    } else {
      overlapScore = 9; // Clean separation of frontend + backend roles still collaborates strongly
    }
  } else {
    // Without complementary pillar coverage, heavy duplication should NOT artificially outscore complementary pairs
    overlapScore = overlapRatio >= 0.75 ? 6 : sharedSkills.length > 0 ? 8 : 5;
  }

  // 4. Role & Proficiency Balance (10% Weight: 0 to 10 points)
  let balanceScore = 7;
  const expA = p1.experienceLevel || "beginner";
  const expB = p2.experienceLevel || "beginner";

  if (
    (expA === "advanced" && expB === "intermediate") ||
    (expA === "intermediate" && expB === "advanced") ||
    (expA === "advanced" && expB === "beginner") ||
    (expA === "beginner" && expB === "advanced")
  ) {
    balanceScore = 10;
  } else if (expA === "intermediate" && expB === "intermediate") {
    balanceScore = 9;
  } else if (
    (expA === "intermediate" && expB === "beginner") ||
    (expA === "beginner" && expB === "intermediate")
  ) {
    balanceScore = 9;
  } else {
    balanceScore = 7;
  }

  if (
    p1.primaryRole &&
    p2.primaryRole &&
    p1.primaryRole !== p2.primaryRole &&
    p1.primaryRole !== "Participant" &&
    p2.primaryRole !== "Participant"
  ) {
    balanceScore = Math.min(10, balanceScore + 1);
  }

  // 5. Explicit Project-Interest & Collaboration Alignment (5% Weight: 0 to 5 points)
  let interestScore = 0;
  const interestsA = new Set((p1.domainInterests || []).map((i) => i.toLowerCase()));
  const sharedInterests = (p2.domainInterests || []).filter((i) => interestsA.has(i.toLowerCase()));

  if (sharedInterests.length > 0) {
    interestScore += 3;
  }
  if (p1.preferredDomain && p1.preferredDomain === p2.preferredDomain) {
    interestScore += 2;
  } else if (
    p1.collaborationPreferences &&
    p2.collaborationPreferences &&
    p1.collaborationPreferences.toLowerCase() === p2.collaborationPreferences.toLowerCase()
  ) {
    interestScore += 1;
  }
  interestScore = Math.min(5, interestScore);

  const totalScore = Math.min(
    100,
    Math.max(0, Math.round(complementaryScore + domainScore + overlapScore + balanceScore + interestScore))
  );

  // Build authentic rationale
  const rationaleParts = [];
  if (complementaryReasons.length > 0) {
    rationaleParts.push(`Skill complementarity: ${complementaryReasons.join("; ")}.`);
  }
  rationaleParts.push(domainRes.explanation);
  if (sharedSkills.length > 0) {
    rationaleParts.push(`Shared foundation: ${sharedSkills.slice(0, 3).join(", ")}.`);
  }

  return {
    score: totalScore,
    isComplementaryPair,
    coveredPillarsUnion: unionPillars,
    newPillarsBetween: exclusiveToP1.length + exclusiveToP2.length,
    breakdown: {
      complementarySkills: complementaryScore,
      domainAlignment: domainScore,
      collaborationOverlap: overlapScore,
      roleBalance: balanceScore,
      interestAlignment: interestScore,
    },
    sharedSkills,
    complementaryPillars: complementaryReasons,
    domainExplanation: domainRes.explanation,
    rationale: rationaleParts.join(" "),
  };
}

module.exports = {
  calculatePairCompatibility,
};
