// =============================================
//      HackHub AI — Domain Synergy Matrix
// =============================================
// Defines domain compatibility graphs, cross-domain synergies,
// and domain alignment scoring.
// =============================================

// Explicit Cross-Domain Synergy Map
// Identifies domains that naturally complement each other in hackathons
const DOMAIN_SYNERGY_MAP = {
  FinTech: ["Web3/Blockchain", "Cybersecurity", "AI/ML", "E-Commerce", "Enterprise SaaS"],
  Healthcare: ["AI/ML", "IoT", "Cybersecurity", "Social Impact"],
  "AI/ML": [
    "Healthcare",
    "FinTech",
    "Cybersecurity",
    "EdTech",
    "IoT",
    "DevTools",
    "ClimateTech",
    "Gaming",
    "E-Commerce",
    "Social Impact",
    "Enterprise SaaS",
  ],
  EdTech: ["AI/ML", "Gaming", "Social Impact"],
  "E-Commerce": ["FinTech", "AI/ML", "Web3/Blockchain", "Enterprise SaaS"],
  Cybersecurity: ["FinTech", "Healthcare", "Web3/Blockchain", "DevTools", "Enterprise SaaS", "IoT"],
  "Web3/Blockchain": ["FinTech", "Cybersecurity", "Gaming", "Social Impact"],
  ClimateTech: ["IoT", "AI/ML", "Social Impact"],
  Gaming: ["Web3/Blockchain", "AI/ML", "EdTech"],
  IoT: ["Healthcare", "ClimateTech", "AI/ML", "Cybersecurity"],
  "Social Impact": ["Healthcare", "EdTech", "ClimateTech", "AI/ML", "Web3/Blockchain"],
  DevTools: ["Cybersecurity", "AI/ML", "Enterprise SaaS"],
  "Enterprise SaaS": ["FinTech", "Cybersecurity", "AI/ML", "DevTools", "E-Commerce"],
  Mobile: ["FinTech", "Healthcare", "EdTech", "E-Commerce", "Gaming", "Social Impact"],
};

/**
 * Calculates domain compatibility between two participants
 *
 * @param {string} domainA
 * @param {string} domainB
 * @param {Object} options - flags such as isInferredA, isInferredB
 * @returns {{ score: number, factor: string, explanation: string }}
 */
function calculateDomainCompatibility(domainA, domainB, options = {}) {
  const { isInferredA = false, isInferredB = false } = options;

  // Both missing
  if (!domainA && !domainB) {
    return {
      score: 14,
      factor: "missing_both",
      explanation: "Neither participant declared a preferred domain. Baseline neutral confidence applied.",
    };
  }

  // One missing
  if (!domainA || !domainB) {
    const declared = domainA || domainB;
    return {
      score: 18,
      factor: "missing_one",
      explanation: `One participant declared "${declared}", while the other has not specified a domain. Reduced confidence match.`,
    };
  }

  // Exact Match
  if (domainA.toLowerCase() === domainB.toLowerCase()) {
    if (isInferredA || isInferredB) {
      return {
        score: 34,
        factor: "exact_inferred",
        explanation: `Shared domain alignment in "${domainA}" (inferred from declared profile skills).`,
      };
    }
    return {
      score: 40, // Full 40 points (40% weight)
      factor: "exact_declared",
      explanation: `Both participants explicitly selected the "${domainA}" domain. High domain alignment.`,
    };
  }

  // Explicit Synergistic Domains
  const compatibleWithA = DOMAIN_SYNERGY_MAP[domainA] || [];
  const compatibleWithB = DOMAIN_SYNERGY_MAP[domainB] || [];

  if (
    compatibleWithA.some((d) => d.toLowerCase() === domainB.toLowerCase()) ||
    compatibleWithB.some((d) => d.toLowerCase() === domainA.toLowerCase())
  ) {
    return {
      score: 25, // Complementary cross-domain synergy
      factor: "compatible_synergy",
      explanation: `Compatible cross-domain synergy: "${domainA}" and "${domainB}" naturally complement each other for multi-disciplinary solutions.`,
    };
  }

  // Unrelated domains
  return {
    score: 6,
    factor: "unrelated",
    explanation: `Participants expressed interest in different domains ("${domainA}" vs "${domainB}"). Low domain affinity.`,
  };
}

module.exports = {
  DOMAIN_SYNERGY_MAP,
  calculateDomainCompatibility,
};
