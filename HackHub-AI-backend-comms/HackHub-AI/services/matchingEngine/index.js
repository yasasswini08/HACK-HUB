// =============================================
//      HackHub AI — Matching Engine Exports
// =============================================

const {
  DOMAIN_ALIASES,
  SKILL_ALIASES,
  normalizeDomain,
  normalizeSkill,
  normalizeSkills,
  categorizeSkill,
  inferDomainFromProfile,
  normalizeParticipant,
} = require("./normalizer");

const { DOMAIN_SYNERGY_MAP, calculateDomainCompatibility } = require("./domainSynergy");
const { calculatePairCompatibility } = require("./pairwiseScorer");
const { DOMAIN_NAME_TEMPLATES, evaluateTeamComposition } = require("./teamEvaluator");
const { findOptimalTeamSizes, formOptimalTeams } = require("./groupingOptimizer");

module.exports = {
  DOMAIN_ALIASES,
  SKILL_ALIASES,
  normalizeDomain,
  normalizeSkill,
  normalizeSkills,
  categorizeSkill,
  inferDomainFromProfile,
  normalizeParticipant,
  DOMAIN_SYNERGY_MAP,
  calculateDomainCompatibility,
  calculatePairCompatibility,
  DOMAIN_NAME_TEMPLATES,
  evaluateTeamComposition,
  findOptimalTeamSizes,
  formOptimalTeams,
};
