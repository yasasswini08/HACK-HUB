// =============================================
//   HackHub AI — Originality Risk Configuration
// =============================================
// Transparent, documented scoring weights and thresholds
// for the multi-signal originality screening engine.
//
// Scoring Philosophy:
//   - Similarity does NOT equal plagiarism.
//   - The system aggregates multiple independent signals.
//   - High similarity in common boilerplate or libraries
//     does not unduly penalize original application logic.
//   - The ORGANIZER retains ultimate decision authority.
// =============================================

const ORIGINALITY_RISK_CONFIG = {
  // Weights for computing the composite originality score (must sum to 1.0)
  weights: {
    codeSimilarity: 0.35,       // Token and file-level code similarity
    repositoryProvenance: 0.25, // Repo age, fork status, upstream lineage
    commitHistory: 0.15,        // Commit span, development velocity, author diversity
    documentation: 0.10,        // README and project overview uniqueness
    structural: 0.15,           // AST/structural signature overlap (functions, classes)
  },

  // Thresholds for classifying composite risk level
  thresholds: {
    // Composite risk score: 0 (perfect originality) to 1.0 (maximal concern)
    highRisk: 0.65,             // >= 0.65 -> HIGH RISK
    mediumRisk: 0.38,           // >= 0.38 -> MEDIUM RISK
    lowRisk: 0.18,              // >= 0.18 -> LOW RISK
    // Below 0.18 -> CLEAR / LOW RISK
  },

  // Multipliers for provenance risk signals
  provenanceWeights: {
    isFork: 0.35,               // Forked repository without clear attribution
    preHackathonCommits: 0.30,  // Code committed prior to hackathon start date
    concentratedCommits: 0.15,  // All code committed in a single batch (code dump)
    ancientRepo: 0.20,          // Repo created months before the event
  },

  // File extension allowlist for static extraction
  supportedExtensions: [
    ".js", ".jsx", ".ts", ".tsx", ".py", ".java",
    ".cpp", ".c", ".h", ".hpp", ".cs", ".go",
    ".rs", ".php", ".rb", ".html", ".css", ".json", ".md"
  ],

  // Excluded directory and file patterns
  ignoredPatterns: [
    "node_modules", ".git", "dist", "build", ".next",
    "target", "vendor", "__pycache__", ".venv", "coverage",
    "package-lock.json", "yarn.lock", "pnpm-lock.yaml",
    "Cargo.lock", "poetry.lock", ".DS_Store"
  ],

  // Limits to prevent DOS and resource exhaustion
  limits: {
    maxFilesPerRepo: 40,        // Max source files to extract and analyze
    maxFileSizeKb: 60,          // Max size per individual file (60 KB)
    maxTotalExtractionKb: 1024, // Max total payload per repository (1 MB)
    analysisTimeoutMs: 25000,   // Max timeout for repository analysis
  },

  // Baseline confidence score (0-100)
  confidenceWeights: {
    fullTreeAvailable: 30,
    commitHistoryAvailable: 25,
    readmeAvailable: 15,
    contributorsAvailable: 15,
    crossTeamCompared: 15,
  },
};

module.exports = ORIGINALITY_RISK_CONFIG;
