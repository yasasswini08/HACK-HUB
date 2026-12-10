// =============================================
//      HackHub AI — Team Composition Evaluator
// =============================================
// Evaluates an entire proposed team's aggregate compatibility,
// domain cohesion, aggregate skill coverage, role balance,
// and team-size constraints.
// =============================================

const { calculatePairCompatibility } = require("./pairwiseScorer");

// Domain-specific Team Naming Prefixes
const DOMAIN_NAME_TEMPLATES = {
  FinTech: ["FinTech Innovators", "FinTech Systems", "FinTech Builders", "FinTech Nexus"],
  Healthcare: ["Healthcare Pioneers", "HealthTech Systems", "BioHealth Dynamics", "MedTech Lab"],
  "AI/ML": ["AI/ML Engine Squad", "Intelligent Systems", "Applied AI Collective", "Cognitive Core"],
  EdTech: ["EdTech Creators", "Learning Systems Lab", "Adaptive EdTech Team", "Knowledge Nexus"],
  "E-Commerce": ["Commerce Dynamics", "RetailTech Builders", "E-Commerce Collective", "MarketTech Team"],
  Cybersecurity: ["Cyber Defense Squad", "Secure Systems Core", "ZeroTrust Architects", "Infosec Shield"],
  "Web3/Blockchain": ["Decentralized Builders", "Web3 Protocol Squad", "Smart Contract Collective", "ChainLab"],
  ClimateTech: ["ClimateTech Pioneers", "EcoSystems Engineering", "CleanTech Builders", "Green Future Squad"],
  Gaming: ["Interactive GameDev Lab", "Game Engine Collective", "Virtual World Builders", "PlayTech Squad"],
  IoT: ["Connected Hardware Squad", "Smart IoT Collective", "Embedded Systems Team", "IoT Nexus"],
  "Social Impact": ["CivicTech Collective", "Social Impact Engineering", "Community Systems Lab", "Public Good Team"],
  DevTools: ["DevTools Architecture", "Cloud Infrastructure Squad", "Platform Engineering Lab", "DevOps Core"],
  "Enterprise SaaS": ["Enterprise SaaS Architects", "SaaS Dynamics Team", "Cloud Solutions Squad", "Enterprise Core"],
  Mobile: ["Mobile Experience Lab", "Native Mobile Collective", "CrossPlatform App Team", "Mobile Nexus"],
};

/**
 * Evaluates an entire proposed team composition
 *
 * @param {Array<Object>} members - Array of normalized participant profiles
 * @param {number} minTeamSize - Hackathon minimum team size
 * @param {number} maxTeamSize - Hackathon maximum team size
 * @param {number} [teamIndex=1] - Sequential index for naming fallback
 * @returns {Object} Team-level score, rationale, explanations, and coverage analysis
 */
function evaluateTeamComposition(members, minTeamSize = 2, maxTeamSize = 4, teamIndex = 1) {
  if (!Array.isArray(members) || members.length === 0) {
    return {
      overallScore: 0,
      isValid: false,
      reason: "Proposed team has no members",
    };
  }

  const size = members.length;
  const isSizeValid = size >= minTeamSize && size <= maxTeamSize;

  // 1. Calculate All Pairwise Combinations
  const pairs = [];
  let pairScoreSum = 0;
  let minPairScore = 100;

  for (let i = 0; i < size; i++) {
    for (let j = i + 1; j < size; j++) {
      const pairResult = calculatePairCompatibility(members[i], members[j]);
      pairs.push(pairResult);
      pairScoreSum += pairResult.score;
      if (pairResult.score < minPairScore) {
        minPairScore = pairResult.score;
      }
    }
  }

  const avgPairScore = pairs.length > 0 ? Math.round(pairScoreSum / pairs.length) : 0;

  // 2. Domain Cohesion Analysis
  const domains = members.map((m) => m.preferredDomain).filter(Boolean);
  const domainCounts = {};
  domains.forEach((d) => {
    domainCounts[d] = (domainCounts[d] || 0) + 1;
  });

  let dominantDomain = "";
  let maxDomainCount = 0;
  for (const [dom, count] of Object.entries(domainCounts)) {
    if (count > maxDomainCount) {
      maxDomainCount = count;
      dominantDomain = dom;
    }
  }

  let domainCohesionBonus = 0;
  let sharedDomainExplanation = "";

  if (dominantDomain && maxDomainCount === size) {
    // 100% Shared Domain
    domainCohesionBonus = 10;
    sharedDomainExplanation = `All ${size} members selected the "${dominantDomain}" domain as their top focus. Strong unified domain alignment.`;
  } else if (dominantDomain && maxDomainCount >= Math.ceil(size / 2)) {
    // Majority Domain
    domainCohesionBonus = 6;
    sharedDomainExplanation = `Majority focus in "${dominantDomain}" (${maxDomainCount} of ${size} members). Team members share complementary project interest.`;
  } else if (dominantDomain) {
    domainCohesionBonus = 2;
    sharedDomainExplanation = `Cross-domain composition centered around "${dominantDomain}". Useful for multi-disciplinary solutions.`;
  } else {
    domainCohesionBonus = 0;
    sharedDomainExplanation = "General software development domain. Ready for versatile hackathon challenge categories.";
  }

  // 3. Aggregate Skill Coverage Across Architectural Pillars
  const aggregatePillars = {
    frontend: 0,
    backend: 0,
    database: 0,
    aiml: 0,
    cloud_devops: 0,
    mobile: 0,
    web3: 0,
  };

  members.forEach((m) => {
    const pc = m.pillarCounts || {};
    for (const [k, v] of Object.entries(pc)) {
      if (aggregatePillars[k] !== undefined && v > 0) {
        aggregatePillars[k] += v;
      }
    }
  });

  const coveredPillarNames = Object.keys(aggregatePillars).filter((k) => aggregatePillars[k] > 0);
  const distinctPillarsCount = coveredPillarNames.length;

  let coverageBonus = 0;
  if (distinctPillarsCount >= 4) {
    coverageBonus = 10; // Comprehensive stack coverage
  } else if (distinctPillarsCount === 3) {
    coverageBonus = 7;
  } else if (distinctPillarsCount === 2) {
    coverageBonus = 3;
  } else {
    // Only 1 pillar across all members: penalize redundancy
    coverageBonus = -8;
  }

  // Missing Coverage Diagnostics
  const missingCoverage = [];
  if (aggregatePillars.frontend === 0) missingCoverage.push("Frontend / UI");
  if (aggregatePillars.backend === 0) missingCoverage.push("Backend / API");
  if (aggregatePillars.database === 0 && aggregatePillars.backend === 0) missingCoverage.push("Database & Data Storage");

  // Warnings Diagnostic
  const warnings = [];
  if (members.some((m) => (m.skills || []).length === 0)) {
    warnings.push("One or more members have not declared technical skills on their profile.");
  }
  if (members.some((m) => m.isInferredDomain)) {
    warnings.push("Preferred domain was derived from profile skills/interests for at least one member.");
  }
  if (members.every((m) => m.experienceLevel === "beginner")) {
    warnings.push("All team members are beginners; extra mentor attention recommended.");
  }
  if (!isSizeValid) {
    warnings.push(`Team size (${size}) does not satisfy hackathon configuration (${minTeamSize}-${maxTeamSize}).`);
  }

  // 4. Role Balance & Member Contributions
  const memberSummaries = members.map((m) => {
    return `${m.name} (${m.primaryRole}): contributes ${m.contribution.toLowerCase()}`;
  });

  const complementarySkillsExplanation = `Role distribution: ${members
    .map((m) => `${m.name} [${m.primaryRole}]`)
    .join(", ")}. Covered pillars: ${coveredPillarNames.join(", ") || "General development"}.`;

  // 5. Final Team Compatibility Score (0 to 100)
  // Balanced combination of average pair score + domain cohesion + coverage bonus
  // with a small penalty if any individual pair is severely incompatible
  let calculatedScore = avgPairScore + domainCohesionBonus + coverageBonus;

  // Penalize if an outlier pair exists
  if (minPairScore < 30 && size > 2) {
    calculatedScore -= 6;
  }

  const overallScore = Math.min(100, Math.max(10, Math.round(calculatedScore)));

  // 6. Proposed Team Name Generation
  let teamName = "";
  const templates = DOMAIN_NAME_TEMPLATES[dominantDomain] || [];
  if (templates.length > 0) {
    const templateName = templates[(teamIndex - 1) % templates.length];
    teamName = `${templateName} (Team ${teamIndex})`;
  } else {
    const firstNames = members.map((m) => m.name.split(" ")[0]).join(" & ");
    teamName = `AI Team ${teamIndex} (${firstNames})`;
  }

  // Overall recommendation text
  const rationale = [
    sharedDomainExplanation,
    complementarySkillsExplanation,
    missingCoverage.length > 0 ? `Notice: Team lacks dedicated ${missingCoverage.join(", ")}.` : "Full stack coverage achieved.",
  ]
    .filter(Boolean)
    .join(" ");

  return {
    overallScore,
    proposedTeamName: teamName,
    teamName,
    dominantDomain: dominantDomain || "General",
    avgPairScore,
    minPairScore,
    size,
    isSizeValid,
    coveredPillars: coveredPillarNames,
    missingCoverage,
    warnings,
    sharedDomainExplanation,
    complementarySkillsExplanation,
    memberSummaries,
    rationale,
  };
}

module.exports = {
  DOMAIN_NAME_TEMPLATES,
  evaluateTeamComposition,
};
