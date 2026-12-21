// =============================================
//      HackHub AI — Team Composition Evaluator
// =============================================
// Evaluates an entire proposed team's aggregate complementarity,
// domain cohesion, skill coverage across pillars, role balance,
// honest missing coverage, and Priority 1 vs Priority 2 strategy.
// =============================================

const { calculatePairCompatibility } = require("./pairwiseScorer");
const { SPECIALIZED_PILLARS } = require("./normalizer");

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
  "Web Development": ["Web Architecture Squad", "Full-Stack Web Builders", "Interactive Web Core", "Web Systems Team"],
};

const PILLAR_DISPLAY_LABELS = {
  frontend: "Frontend / UI",
  design: "UI/UX Design",
  backend: "Backend / API",
  database: "Database & Data Storage",
  aiml: "AI / ML Engineering",
  data: "Data Science & Analytics",
  cloud_devops: "Cloud / DevOps",
  mobile: "Mobile Development",
  web3: "Web3 / Blockchain",
};

const FALLBACK_EXPLANATION =
  "No strong complementary skill combination was available. These participants were grouped using the fallback matching strategy to avoid unnecessary solo teams.";

/**
 * Evaluates an entire proposed team composition.
 * Never claims skills none of the members possess.
 *
 * @param {Array<Object>} members - Array of normalized participant profiles
 * @param {number} minTeamSize - Hackathon minimum team size
 * @param {number} maxTeamSize - Hackathon maximum team size
 * @param {number} [teamIndex=1] - Sequential index for naming fallback
 * @returns {Object} Team-level score, strategy, rationale, and honest coverage analysis
 */
function evaluateTeamComposition(members, minTeamSize = 2, maxTeamSize = 4, teamIndex = 1) {
  if (!Array.isArray(members) || members.length === 0) {
    return {
      overallScore: 0,
      isValid: false,
      matchingStrategy: "none",
      reason: "Proposed team has no members",
    };
  }

  const size = members.length;
  const isSizeValid = size >= minTeamSize && size <= maxTeamSize;

  // 1. Calculate All Pairwise Combinations
  const pairs = [];
  let pairScoreSum = 0;
  let minPairScore = 100;
  let complementaryPairCount = 0;

  for (let i = 0; i < size; i++) {
    for (let j = i + 1; j < size; j++) {
      const pairResult = calculatePairCompatibility(members[i], members[j]);
      pairs.push(pairResult);
      pairScoreSum += pairResult.score;
      if (pairResult.isComplementaryPair) {
        complementaryPairCount += 1;
      }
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
    domainCohesionBonus = 6;
    sharedDomainExplanation = `All ${size} members align on the "${dominantDomain}" domain.`;
  } else if (dominantDomain && maxDomainCount >= Math.ceil(size / 2)) {
    domainCohesionBonus = 4;
    sharedDomainExplanation = `Majority focus in "${dominantDomain}" (${maxDomainCount} of ${size} members).`;
  } else if (dominantDomain) {
    domainCohesionBonus = 2;
    sharedDomainExplanation = `Cross-domain collaboration spanning ${Object.keys(domainCounts).join(", ")}.`;
  } else {
    domainCohesionBonus = 0;
    sharedDomainExplanation = "No specific preferred domain selected; grouped based on team compatibility and capacity.";
  }

  // 3. Aggregate Skill Coverage Across Architectural Pillars
  const aggregatePillars = {
    frontend: 0,
    design: 0,
    backend: 0,
    database: 0,
    aiml: 0,
    data: 0,
    cloud_devops: 0,
    mobile: 0,
    web3: 0,
  };

  members.forEach((m) => {
    const pc = m.pillarCounts || {};
    for (const k of SPECIALIZED_PILLARS) {
      if ((pc[k] || 0) > 0) {
        aggregatePillars[k] += pc[k];
      }
    }
  });

  const coveredPillarNames = SPECIALIZED_PILLARS.filter((k) => aggregatePillars[k] > 0);
  const distinctPillarsCount = coveredPillarNames.length;
  const membersWithSpecializedSkills = members.filter((m) => m.hasSpecializedSkills).length;

  let coverageBonus = 0;
  if (distinctPillarsCount >= 4) {
    coverageBonus = 14;
  } else if (distinctPillarsCount === 3) {
    coverageBonus = 10;
  } else if (distinctPillarsCount === 2) {
    coverageBonus = 6;
  } else if (distinctPillarsCount === 1 && size >= 2) {
    coverageBonus = -4;
  } else {
    coverageBonus = 0;
  }

  // Priority 1 vs Priority 2 vs Valid Solo Team classification
  const isSoloTeam = size === 1 && isSizeValid;
  const distinctRoles = [
    ...new Set(
      members
        .map((m) => m.primaryRole)
        .filter((r) => r && r !== "Participant" && r !== "General Developer")
    ),
  ];
  const isComplementaryTeam =
    size >= 2 &&
    (distinctPillarsCount >= 2 || complementaryPairCount >= 1) &&
    membersWithSpecializedSkills >= 2;

  const matchingStrategy = isSoloTeam
    ? "solo"
    : isComplementaryTeam
    ? "complementary"
    : "fallback";
  const strategyLabel = isSoloTeam
    ? "Solo Participant Team (Min Size 1)"
    : isComplementaryTeam
    ? "Priority 1: Skill-Complementary Match"
    : "Priority 2: Intelligent Fallback Match";

  // Honest Missing Coverage Diagnostics — never fabricate skills nobody holds
  const missingCoverage = [];
  if (aggregatePillars.frontend === 0 && aggregatePillars.design === 0 && aggregatePillars.mobile === 0) {
    missingCoverage.push("Frontend / UI");
  }
  if (aggregatePillars.backend === 0) {
    missingCoverage.push("Backend / API");
  }
  if (aggregatePillars.database === 0) {
    missingCoverage.push("Database & Data Storage");
  }

  // Honest Profile Warnings
  const warnings = [];
  if (members.some((m) => (m.skills || []).length === 0)) {
    warnings.push("One or more members have not listed technical skills on their profile.");
  }
  if (members.some((m) => m.isInferredDomain)) {
    warnings.push("Preferred domain was derived from profile skills/interests for at least one member.");
  }
  if (members.every((m) => m.experienceLevel === "beginner")) {
    warnings.push("All team members are beginners; mentor support may help.");
  }
  if (!isSizeValid) {
    warnings.push(`Team size (${size}) does not satisfy hackathon configuration (${minTeamSize}-${maxTeamSize}).`);
  }

  // 4. Honest Member-by-Member Contribution Breakdown
  const memberSummaries = members.map((m) => {
    const skillText = (m.skills || []).length > 0 ? m.skills.slice(0, 4).join(", ") : "no declared skills";
    return `${m.name} (${m.primaryRole}): contributes ${m.contribution} [${skillText}]`;
  });

  const coveredLabels = coveredPillarNames.map((p) => PILLAR_DISPLAY_LABELS[p] || p);
  const complementarySkillsExplanation = isSoloTeam
    ? `Valid 1-member solo team under hackathon rules (minimum team size: ${minTeamSize}, maximum: ${maxTeamSize}). ${memberSummaries.join(". ")}.`
    : isComplementaryTeam
    ? `${memberSummaries.join(". ")}. Combined capabilities: ${coveredLabels.join(", ")}.`
    : `${FALLBACK_EXPLANATION} ${
        coveredLabels.length > 0
          ? `Available focus areas: ${coveredLabels.join(", ")}.`
          : "Members have general or minimal declared technical skills."
      }`;

  // 5. Final Team Compatibility Score (0 to 100)
  let calculatedScore = avgPairScore + domainCohesionBonus + coverageBonus;
  if (minPairScore < 30 && size > 2 && isComplementaryTeam) {
    calculatedScore -= 4;
  }

  const overallScore = isSoloTeam
    ? 100
    : Math.min(100, Math.max(10, Math.round(calculatedScore)));

  // 6. Proposed Team Name Generation
  let teamName = "";
  const templates = DOMAIN_NAME_TEMPLATES[dominantDomain] || [];
  if (isSoloTeam) {
    teamName = `${members[0].name || `Participant ${teamIndex}`} (Solo)`;
  } else if (templates.length > 0 && isComplementaryTeam) {
    const templateName = templates[(teamIndex - 1) % templates.length];
    teamName = `${templateName} (Team ${teamIndex})`;
  } else {
    const firstNames = members.map((m) => (m.name || "Member").split(" ")[0]).join(" & ");
    teamName = `AI Team ${teamIndex} (${firstNames})`;
  }

  // Overall readable explanation (Priority 1 vs Priority 2 vs Solo)
  const rationaleParts = [];
  if (isSoloTeam) {
    rationaleParts.push(
      `Assigned as a valid 1-member solo team (configured team size: ${minTeamSize}-${maxTeamSize}).`
    );
    if (sharedDomainExplanation) rationaleParts.push(sharedDomainExplanation);
    if (missingCoverage.length > 0) {
      rationaleParts.push(`Missing skill coverage: ${missingCoverage.join(", ")}.`);
    }
  } else if (isComplementaryTeam) {
    rationaleParts.push(memberSummaries.join("; ") + ".");
    rationaleParts.push(`Together they cover ${coveredLabels.join(" + ")}.`);
    if (sharedDomainExplanation) rationaleParts.push(sharedDomainExplanation);
    if (missingCoverage.length > 0) {
      rationaleParts.push(`Missing skill coverage: ${missingCoverage.join(", ")}.`);
    } else {
      rationaleParts.push("Core full-stack coverage achieved.");
    }
  } else {
    rationaleParts.push(FALLBACK_EXPLANATION);
    if (sharedDomainExplanation) rationaleParts.push(sharedDomainExplanation);
    if (missingCoverage.length > 0) {
      rationaleParts.push(`Missing skill coverage: ${missingCoverage.join(", ")}.`);
    }
  }

  return {
    overallScore,
    matchingStrategy,
    strategyLabel,
    isComplementaryTeam,
    proposedTeamName: teamName,
    teamName,
    dominantDomain: dominantDomain || "General",
    avgPairScore,
    minPairScore,
    size,
    isSizeValid,
    coveredPillars: coveredPillarNames,
    coveredPillarLabels: coveredLabels,
    distinctRolesCount: distinctRoles.length,
    missingCoverage,
    warnings,
    sharedDomainExplanation,
    complementarySkillsExplanation,
    memberSummaries,
    rationale: rationaleParts.join(" "),
  };
}

module.exports = {
  DOMAIN_NAME_TEMPLATES,
  PILLAR_DISPLAY_LABELS,
  FALLBACK_EXPLANATION,
  evaluateTeamComposition,
};
