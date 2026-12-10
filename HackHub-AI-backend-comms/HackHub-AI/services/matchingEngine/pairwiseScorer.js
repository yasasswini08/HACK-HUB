// =============================================
//      HackHub AI — Pairwise Compatibility Scorer
// =============================================
// Compares two eligible solo participants across:
// 1. Preferred-domain alignment (40%)
// 2. Complementary technical skills (30%)
// 3. Overall skill relevance and collaboration overlap (15%)
// 4. Role and proficiency balance (10%)
// 5. Explicit project-interest alignment (5%)
//
// Generates an explainable compatibility score between 0 and 100.
// =============================================

const { calculateDomainCompatibility } = require("./domainSynergy");

/**
 * Calculates pairwise compatibility between two normalized participant profiles
 *
 * @param {Object} p1 - Normalized participant profile
 * @param {Object} p2 - Normalized participant profile
 * @returns {Object} Comprehensive score breakdown and rationale
 */
function calculatePairCompatibility(p1, p2) {
  if (!p1 || !p2) {
    return { score: 0, reason: "Invalid participant profile" };
  }

  // 1. Preferred-Domain Alignment (40% Weight: 0 to 40 points)
  const domainRes = calculateDomainCompatibility(p1.preferredDomain, p2.preferredDomain, {
    isInferredA: p1.isInferredDomain,
    isInferredB: p2.isInferredDomain,
  });
  const domainScore = domainRes.score;

  // 2. Complementary Technical Skills (30% Weight: 0 to 30 points)
  let complementaryScore = 0;
  const complementaryReasons = [];

  const p1Pillars = p1.pillarCounts || {};
  const p2Pillars = p2.pillarCounts || {};

  const hasP1Frontend = (p1Pillars.frontend || 0) > 0;
  const hasP2Frontend = (p2Pillars.frontend || 0) > 0;
  const hasP1Backend = (p1Pillars.backend || 0) > 0;
  const hasP2Backend = (p2Pillars.backend || 0) > 0;
  const hasP1Database = (p1Pillars.database || 0) > 0;
  const hasP2Database = (p2Pillars.database || 0) > 0;
  const hasP1AI = (p1Pillars.aiml || 0) > 0;
  const hasP2AI = (p2Pillars.aiml || 0) > 0;
  const hasP1Cloud = (p1Pillars.cloud_devops || 0) > 0;
  const hasP2Cloud = (p2Pillars.cloud_devops || 0) > 0;
  const hasP1Mobile = (p1Pillars.mobile || 0) > 0;
  const hasP2Mobile = (p2Pillars.mobile || 0) > 0;

  // Synergy A: Frontend + Backend
  if ((hasP1Frontend && hasP2Backend) || (hasP2Frontend && hasP1Backend)) {
    complementaryScore += 14;
    complementaryReasons.push("Frontend UI and Backend/API coverage");
  }

  // Synergy B: Backend + Database
  if ((hasP1Backend && hasP2Database) || (hasP2Backend && hasP1Database)) {
    complementaryScore += 6;
    complementaryReasons.push("Server logic and persistent data architecture");
  }

  // Synergy C: AI/ML + API/Backend or Frontend Integration
  if ((hasP1AI && (hasP2Backend || hasP2Frontend)) || (hasP2AI && (hasP1Backend || hasP1Frontend))) {
    complementaryScore += 8;
    complementaryReasons.push("Machine learning model design and application integration");
  }

  // Synergy D: Cloud/DevOps + Core Development
  if ((hasP1Cloud && (hasP2Backend || hasP2Frontend)) || (hasP2Cloud && (hasP1Backend || hasP1Frontend))) {
    complementaryScore += 5;
    complementaryReasons.push("Development and deployment infrastructure");
  }

  // Synergy E: Mobile + Backend
  if ((hasP1Mobile && hasP2Backend) || (hasP2Mobile && hasP1Backend)) {
    complementaryScore += 6;
    complementaryReasons.push("Mobile client and cloud API integration");
  }

  // Fallback for general full-stack skills
  if (complementaryScore === 0) {
    const totalSkillsA = (p1.skills || []).length;
    const totalSkillsB = (p2.skills || []).length;
    if (totalSkillsA > 0 && totalSkillsB > 0) {
      complementaryScore = 8;
      complementaryReasons.push("General programming and problem-solving skills");
    } else {
      complementaryScore = 4;
      complementaryReasons.push("Baseline entry-level participation");
    }
  }

  complementaryScore = Math.min(30, complementaryScore);

  // 3. Collaboration Overlap & Shared Tools (15% Weight: 0 to 15 points)
  const skillsA = new Set((p1.skills || []).map((s) => s.toLowerCase()));
  const skillsB = (p2.skills || []).map((s) => s.toLowerCase());
  const sharedSkills = skillsB.filter((s) => skillsA.has(s));

  let overlapScore = 6;
  if (sharedSkills.length >= 1 && sharedSkills.length <= 3) {
    // Optimal collaboration overlap
    overlapScore = 15;
  } else if (sharedSkills.length > 3) {
    // High overlap, slightly less complementary
    overlapScore = 12;
  } else {
    // 0 shared skills: still functional, lower collaboration baseline
    overlapScore = 6;
  }

  // 4. Role and Proficiency Balance (10% Weight: 0 to 10 points)
  let balanceScore = 8;
  const expA = p1.experienceLevel || "beginner";
  const expB = p2.experienceLevel || "beginner";

  if (
    (expA === "advanced" && expB === "intermediate") ||
    (expA === "intermediate" && expB === "advanced") ||
    (expA === "advanced" && expB === "beginner") ||
    (expA === "beginner" && expB === "advanced")
  ) {
    balanceScore = 10; // Excellent seniority distribution
  } else if (expA === "intermediate" && expB === "intermediate") {
    balanceScore = 10;
  } else if (
    (expA === "intermediate" && expB === "beginner") ||
    (expA === "beginner" && expB === "intermediate")
  ) {
    balanceScore = 9;
  } else {
    // beginner + beginner
    balanceScore = 7;
  }

  // 5. Explicit Project-Interest Alignment (5% Weight: 0 to 5 points)
  let interestScore = 0;
  const interestsA = new Set((p1.domainInterests || []).map((i) => i.toLowerCase()));
  const sharedInterests = (p2.domainInterests || []).filter((i) => interestsA.has(i.toLowerCase()));

  if (sharedInterests.length > 0) {
    interestScore += 3;
  }
  if (p1.preferredDomain && p1.preferredDomain === p2.preferredDomain) {
    interestScore += 2;
  }
  interestScore = Math.min(5, interestScore);

  // Aggregate Total (0 to 100)
  const totalScore = Math.min(
    100,
    Math.max(0, Math.round(domainScore + complementaryScore + overlapScore + balanceScore + interestScore))
  );

  // Build authentic rationale
  const rationaleParts = [];
  rationaleParts.push(domainRes.explanation);
  if (complementaryReasons.length > 0) {
    rationaleParts.push(`Complementary coverage: ${complementaryReasons.join("; ")}.`);
  }
  if (sharedSkills.length > 0) {
    const displayShared = (p2.skills || []).filter((s) => skillsA.has(s.toLowerCase()));
    rationaleParts.push(`Shared collaboration foundation: ${displayShared.slice(0, 3).join(", ")}.`);
  }

  return {
    score: totalScore,
    breakdown: {
      domainAlignment: domainScore,
      complementarySkills: complementaryScore,
      collaborationOverlap: overlapScore,
      roleBalance: balanceScore,
      interestAlignment: interestScore,
    },
    sharedSkills: (p2.skills || []).filter((s) => skillsA.has(s.toLowerCase())),
    complementaryPillars: complementaryReasons,
    domainExplanation: domainRes.explanation,
    rationale: rationaleParts.join(" "),
  };
}

module.exports = {
  calculatePairCompatibility,
};
