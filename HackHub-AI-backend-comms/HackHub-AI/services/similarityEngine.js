// =============================================
//   HackHub AI — Multi-Signal Similarity Engine
// =============================================
// Real, production-quality static code analysis &
// provenance inspection engine.
//
// Key Capabilities:
//   1. AST-lite structural token extraction
//   2. Code normalizer (strip comments, literals, formatting)
//   3. K-gram shingling & Jaccard set similarity
//   4. Multi-file pairwise repository comparison
//   5. Manifest & dependency comparison (package.json, requirements.txt)
//   6. Documentation/README text comparison
//   7. Multi-signal risk synthesis based on ORIGINALITY_RISK_CONFIG
// =============================================

const config = require("../config/originalityConfig");

/**
 * Normalizes code by stripping comments, string literals, and excessive whitespace.
 * @param {string} code
 * @param {string} [language]
 * @returns {string}
 */
const normalizeSourceCode = (code) => {
  if (!code || typeof code !== "string") return "";

  return (
    code
      // Strip multi-line comments /* ... */
      .replace(/\/\*[\s\S]*?\*\//g, "")
      // Strip single-line comments // ...
      .replace(/\/\/.*$/gm, "")
      // Strip Python / Shell comments # ...
      .replace(/#.*$/gm, "")
      // Strip HTML / XML comments <!-- ... -->
      .replace(/<!--[\s\S]*?-->/g, "")
      // Replace string literals with a placeholder token
      .replace(/(["'])(?:(?=(\\?))\2[\s\S])*?\1/g, "__STR__")
      // Replace numbers with numeric placeholder
      .replace(/\b\d+(\.\d+)?\b/g, "__NUM__")
      // Collapse whitespace
      .replace(/\s+/g, " ")
      .trim()
  );
};

/**
 * Extracts structural elements such as functions, classes, imports, and controls.
 * @param {string} rawCode
 * @returns {{ functions: string[], classes: string[], imports: string[], controlBlocks: string[], tokens: Set<string> }}
 */
const extractStructuralTokens = (rawCode) => {
  const result = {
    functions: [],
    classes: [],
    imports: [],
    controlBlocks: [],
    tokens: new Set(),
  };

  if (!rawCode || typeof rawCode !== "string") return result;

  const lines = rawCode.split("\n");

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    // Functions detection (JS/TS, Python, Java, C/C++, Go)
    const fnMatch =
      trimmed.match(/(?:function\s+([a-zA-Z0-9_$]+)|(?:const|let|var)\s+([a-zA-Z0-9_$]+)\s*=\s*(?:async\s*)?\([^)]*\)\s*=>|def\s+([a-zA-Z0-9_$]+)\s*\(|(?:public|private|protected)?\s*(?:static\s+)?[a-zA-Z0-9_<>[\]]+\s+([a-zA-Z0-9_$]+)\s*\([^)]*\)\s*\{|func\s+(?:\([^)]+\)\s*)?([a-zA-Z0-9_$]+)\s*\()/);
    if (fnMatch) {
      const fnName = fnMatch[1] || fnMatch[2] || fnMatch[3] || fnMatch[4] || fnMatch[5];
      if (fnName && !["if", "for", "while", "switch"].includes(fnName)) {
        result.functions.push(fnName);
        result.tokens.add(`fn:${fnName}`);
      }
    }

    // Classes / Interfaces / Structs
    const classMatch = trimmed.match(/(?:class|interface|struct)\s+([a-zA-Z0-9_$]+)/);
    if (classMatch && classMatch[1]) {
      result.classes.push(classMatch[1]);
      result.tokens.add(`class:${classMatch[1]}`);
    }

    // Imports / Dependencies
    const importMatch = trimmed.match(/(?:import\s+(?:.*from\s+)?['"]([^'"]+)['"]|require\(['"]([^'"]+)['"]\)|from\s+([a-zA-Z0-9_.]+)\s+import)/);
    if (importMatch) {
      const pkg = importMatch[1] || importMatch[2] || importMatch[3];
      if (pkg) {
        result.imports.push(pkg);
        result.tokens.add(`import:${pkg}`);
      }
    }

    // Key Control Patterns
    if (/\b(if|else if|switch|for|while|try|catch|except)\b/.test(trimmed)) {
      const match = trimmed.match(/\b(if|else if|switch|for|while|try|catch|except)\b/);
      if (match) {
        result.controlBlocks.push(match[1]);
      }
    }
  }

  return result;
};

/**
 * Creates k-gram shingles from normalized code.
 * @param {string} text
 * @param {number} k
 * @returns {Set<string>}
 */
const createShingles = (text, k = 5) => {
  const shingles = new Set();
  if (!text || text.length < k) {
    if (text) shingles.add(text);
    return shingles;
  }

  for (let i = 0; i <= text.length - k; i++) {
    shingles.add(text.substring(i, i + k));
  }
  return shingles;
};

/**
 * Computes Jaccard Similarity between two sets (0.0 to 1.0).
 * @param {Set<string>} setA
 * @param {Set<string>} setB
 * @returns {number}
 */
const computeJaccardSimilarity = (setA, setB) => {
  if (!setA || !setB || setA.size === 0 || setB.size === 0) return 0;

  let intersection = 0;
  for (const item of setA) {
    if (setB.has(item)) {
      intersection++;
    }
  }

  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : Number((intersection / union).toFixed(4));
};

/**
 * Compares two single source files.
 * @param {{ path: string, content: string }} fileA
 * @param {{ path: string, content: string }} fileB
 * @returns {{ similarity: number, matchedStructuralElements: string[] }}
 */
const compareTwoFiles = (fileA, fileB) => {
  if (!fileA?.content || !fileB?.content) {
    return { similarity: 0, matchedStructuralElements: [] };
  }

  // 1. Text / token shingle similarity
  const normA = normalizeSourceCode(fileA.content);
  const normB = normalizeSourceCode(fileB.content);

  const shinglesA = createShingles(normA, 5);
  const shinglesB = createShingles(normB, 5);

  const textSim = computeJaccardSimilarity(shinglesA, shinglesB);

  // 2. Structural tokens
  const structA = extractStructuralTokens(fileA.content);
  const structB = extractStructuralTokens(fileB.content);

  const structSim = computeJaccardSimilarity(structA.tokens, structB.tokens);

  // Find shared structural elements for evidence
  const matchedStructuralElements = [];
  for (const fn of structA.functions) {
    if (structB.functions.includes(fn) && !matchedStructuralElements.includes(`function ${fn}`)) {
      matchedStructuralElements.push(`function ${fn}`);
    }
  }
  for (const cls of structA.classes) {
    if (structB.classes.includes(cls) && !matchedStructuralElements.includes(`class ${cls}`)) {
      matchedStructuralElements.push(`class ${cls}`);
    }
  }

  // Weighted combo: 65% text shingles + 35% AST structure
  const combined = Number((textSim * 0.65 + structSim * 0.35).toFixed(4));

  return {
    similarity: combined,
    matchedStructuralElements: matchedStructuralElements.slice(0, 10),
  };
};

/**
 * Compares two repositories' source file collections.
 * @param {Array<{ path: string, content: string }>} filesA
 * @param {Array<{ path: string, content: string }>} filesB
 * @returns {{ overallCodeSimilarity: number, matchedFiles: Array<{ currentFile: string, matchedFile: string, similarity: number, matchedElements: string[] }> }}
 */
const compareRepositorySources = (filesA = [], filesB = []) => {
  if (!filesA.length || !filesB.length) {
    return { overallCodeSimilarity: 0, matchedFiles: [] };
  }

  const matchedFiles = [];
  let totalScore = 0;
  let comparedCount = 0;

  // Compare file by file
  for (const fA of filesA) {
    let bestMatch = null;
    let highestSim = 0;

    for (const fB of filesB) {
      // Fast path: if filenames match exactly or similarity is high
      const isSamePath = fA.path === fB.path || fA.path.endsWith(fB.path) || fB.path.endsWith(fA.path);
      const res = compareTwoFiles(fA, fB);

      if (res.similarity > highestSim) {
        highestSim = res.similarity;
        bestMatch = {
          currentFile: fA.path,
          matchedFile: fB.path,
          similarity: res.similarity,
          matchedElements: res.matchedStructuralElements,
        };
      }
    }

    if (bestMatch && bestMatch.similarity >= 0.25) {
      matchedFiles.push(bestMatch);
    }

    if (highestSim > 0) {
      totalScore += highestSim;
      comparedCount++;
    }
  }

  // Sort matched files by highest similarity
  matchedFiles.sort((a, b) => b.similarity - a.similarity);

  const overall = comparedCount > 0 ? Number((totalScore / Math.max(filesA.length, 1)).toFixed(4)) : 0;

  return {
    overallCodeSimilarity: Math.min(overall, 1.0),
    matchedFiles: matchedFiles.slice(0, 20),
  };
};

/**
 * Compares package manifests (e.g., package.json, requirements.txt)
 * @param {string} manifestA
 * @param {string} manifestB
 * @returns {number} 0.0 to 1.0
 */
const compareManifests = (manifestA, manifestB) => {
  if (!manifestA || !manifestB) return 0;

  try {
    const pkgA = JSON.parse(manifestA);
    const pkgB = JSON.parse(manifestB);

    const depsA = new Set([...Object.keys(pkgA.dependencies || {}), ...Object.keys(pkgA.devDependencies || {})]);
    const depsB = new Set([...Object.keys(pkgB.dependencies || {}), ...Object.keys(pkgB.devDependencies || {})]);

    return computeJaccardSimilarity(depsA, depsB);
  } catch {
    // Plain text comparison for requirements.txt or unparsed JSON
    const linesA = new Set(
      manifestA
        .split("\n")
        .map((l) => l.trim().toLowerCase())
        .filter((l) => l && !l.startsWith("#"))
    );
    const linesB = new Set(
      manifestB
        .split("\n")
        .map((l) => l.trim().toLowerCase())
        .filter((l) => l && !l.startsWith("#"))
    );
    return computeJaccardSimilarity(linesA, linesB);
  }
};

/**
 * Computes documentation similarity (README & project description)
 * @param {string} docA
 * @param {string} docB
 * @returns {number}
 */
const compareDocumentation = (docA, docB) => {
  if (!docA || !docB) return 0;

  const cleanA = docA
    .replace(/[#*`_~>\[\]\(\)\-\+]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

  const cleanB = docB
    .replace(/[#*`_~>\[\]\(\)\-\+]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

  const shinglesA = createShingles(cleanA, 6);
  const shinglesB = createShingles(cleanB, 6);

  return computeJaccardSimilarity(shinglesA, shinglesB);
};

/**
 * Calculates the multi-signal composite originality score and risk assessment.
 * @param {object} params
 * @param {object} params.provenance - Analyzed provenance object
 * @param {Array} params.similarityMatches - Cross-team & external similarity matches
 * @param {number} params.docSimilarity - Documentation similarity score (0-1)
 * @param {number} params.codeSimilarity - Code token similarity score (0-1)
 * @param {number} params.structuralSimilarity - Structural signature similarity (0-1)
 * @param {Date} [params.hackathonStart] - Hackathon start date
 * @returns {{
 *   originalityScore: number,
 *   riskLevel: 'clear' | 'low' | 'medium' | 'high' | 'manual_review',
 *   confidence: number,
 *   signalBreakdown: object,
 *   findings: Array,
 *   recommendations: string[],
 *   summary: string
 * }}
 */
const evaluateOriginalitySignals = ({
  provenance = {},
  similarityMatches = [],
  docSimilarity = 0,
  codeSimilarity = 0,
  structuralSimilarity = 0,
  hackathonStart = null,
}) => {
  const findings = [];
  const recommendations = [];

  // 1. Evaluate Provenance Signal (0-100 score, higher = more suspicious / risk)
  let provenanceRisk = 0;
  if (provenance.isFork) {
    provenanceRisk += config.provenanceWeights.isFork * 100;
    findings.push({
      id: "prov-fork",
      type: "fork_lineage",
      severity: "critical",
      title: "Forked Repository Lineage",
      message: `Repository is a fork of upstream project "${provenance.parentRepo || "unknown"}".`,
      evidence: {
        submittedFile: "Repository Root",
        matchedSource: provenance.parentRepo || "Upstream GitHub",
        sourceUrl: provenance.parentRepo ? `https://github.com/${provenance.parentRepo}` : "",
        similarity: 1.0,
      },
    });
    recommendations.push(
      "Clearly credit the upstream parent repository in your README and document your net-new contributions."
    );
  }

  if (provenance.hasPreHackathonActivity && provenance.preHackathonCommits > 0) {
    provenanceRisk += config.provenanceWeights.preHackathonCommits * 100;
    findings.push({
      id: "prov-precommits",
      type: "pre_hackathon_commits",
      severity: "warning",
      title: "Pre-Hackathon Commits Detected",
      message: `${provenance.preHackathonCommits} commit(s) were authored before the official hackathon start date.`,
      evidence: {
        submittedFile: "Git History",
        matchedSource: "Local Commit Timeline",
        similarity: 0.8,
      },
    });
    recommendations.push(
      "Ensure you separate pre-existing baseline template code from new features built during the hackathon."
    );
  }

  if (provenance.developmentTimeline === "concentrated") {
    provenanceRisk += config.provenanceWeights.concentratedCommits * 100;
    findings.push({
      id: "prov-concentrated",
      type: "commit_velocity_burst",
      severity: "info",
      title: "Concentrated Single-Day Commits",
      message: "Entire repository history was committed within a short window, which may indicate a code dump.",
      evidence: {
        submittedFile: "Git Log",
        matchedSource: "Commit Velocity",
        similarity: 0.5,
      },
    });
  }

  if (provenance.repoAgeDays > 60) {
    provenanceRisk += config.provenanceWeights.ancientRepo * 100;
    findings.push({
      id: "prov-age",
      type: "repo_age",
      severity: "warning",
      title: "Aged Repository",
      message: `Repository was created ${provenance.repoAgeDays} days ago, well before hackathon inception.`,
      evidence: {
        submittedFile: "GitHub Metadata",
        matchedSource: "Repository Creation Timestamp",
        similarity: 0.7,
      },
    });
  }

  provenanceRisk = Math.min(100, Math.round(provenanceRisk));

  // 2. Commit History Signal
  let commitHistoryRisk = 0;
  if (provenance.commitCount <= 1) {
    commitHistoryRisk = 60;
  } else if (provenance.hasPreHackathonActivity) {
    commitHistoryRisk = 75;
  } else {
    commitHistoryRisk = 10;
  }

  // 3. Documentation Signal
  const docRisk = Math.round(docSimilarity * 100);
  if (docSimilarity >= 0.6) {
    findings.push({
      id: "doc-match",
      type: "documentation_overlap",
      severity: "warning",
      title: "High Documentation Overlap",
      message: `${Math.round(docSimilarity * 100)}% text similarity detected with external README or submission descriptions.`,
      evidence: {
        submittedFile: "README.md",
        matchedSource: "Other Submission / Public Repository",
        similarity: docSimilarity,
      },
    });
    recommendations.push("Write a customized project overview describing your hackathon implementation details.");
  }

  // 4. Code & Structural Similarity Signals
  const codeRisk = Math.round(codeSimilarity * 100);
  const structRisk = Math.round(structuralSimilarity * 100);

  // Incorporate specific cross-team matches into findings
  for (const match of similarityMatches) {
    if (match.overallSimilarity >= 0.35) {
      const isCritical = match.overallSimilarity >= 0.7;
      findings.push({
        id: `sim-${match._id || Math.random().toString(36).substring(7)}`,
        type: match.matchType,
        severity: isCritical ? "critical" : "warning",
        title: `${Math.round(match.overallSimilarity * 100)}% Similarity Match`,
        message: `${Math.round(match.overallSimilarity * 100)}% similarity found with ${match.matchedTeamName || "another submission"}.`,
        evidence: {
          submittedFile: match.matchedFiles?.[0]?.currentFile || "Source Code",
          matchedSource: match.matchedTeamName || "Candidate Source",
          matchedFile: match.matchedFiles?.[0]?.matchedFile || "",
          similarity: match.overallSimilarity,
          matchedElements: match.matchedFiles?.[0]?.matchedElements || [],
          sourceUrl: match.externalSourceUrl || "",
        },
      });
    }
  }

  // Composite Risk calculation based on config weights:
  // Each component is 0.0 to 1.0 (where 1.0 is maximum concern / risk)
  const compositeRiskScore = Number(
    (
      (codeRisk / 100) * config.weights.codeSimilarity +
      (provenanceRisk / 100) * config.weights.repositoryProvenance +
      (commitHistoryRisk / 100) * config.weights.commitHistory +
      (docRisk / 100) * config.weights.documentation +
      (structRisk / 100) * config.weights.structural
    ).toFixed(4)
  );

  // Originality Score: 0 to 100 (where 100 = 100% original, 0 = pure duplicate)
  const originalityScore = Math.max(0, Math.min(100, Math.round((1.0 - compositeRiskScore) * 100)));

  // Determine Risk Classification
  let riskLevel = "clear";
  if (compositeRiskScore >= config.thresholds.highRisk || provenance.isFork) {
    riskLevel = "high";
  } else if (compositeRiskScore >= config.thresholds.mediumRisk) {
    riskLevel = "medium";
  } else if (compositeRiskScore >= config.thresholds.lowRisk) {
    riskLevel = "low";
  } else {
    riskLevel = "clear";
  }

  // Confidence calculation
  let confidence = 50;
  if (provenance.commitCount > 0) confidence += config.confidenceWeights.commitHistoryAvailable;
  if (provenance.contributorCount > 0) confidence += config.confidenceWeights.contributorsAvailable;
  if (similarityMatches.length >= 0) confidence += config.confidenceWeights.crossTeamCompared;
  confidence = Math.min(100, confidence);

  // Fallback recommendation
  if (recommendations.length === 0) {
    recommendations.push("Repository exhibits sound originality indicators. Verify external open-source licenses.");
  }

  // Generate clear summary
  let summary = "";
  if (riskLevel === "clear") {
    summary = `Originality check passed with a high confidence score of ${confidence}%. Development commits and repository provenance align with hackathon timelines.`;
  } else if (riskLevel === "low") {
    summary = `Minor signals detected (${signalsCount(findings)} informational finding(s)). Code appears predominantly original with standard library usage.`;
  } else if (riskLevel === "medium") {
    summary = `Moderate originality signals detected (${signalsCount(findings)} finding(s)). Pre-hackathon commits or elevated code similarity warrant organizer review.`;
  } else {
    summary = `Elevated originality concern: repository is either a fork, exhibits significant pre-hackathon history, or has critical code overlap with existing sources. Manual review required.`;
  }

  return {
    originalityScore,
    riskLevel,
    confidence,
    signalBreakdown: {
      codeSimilarity: {
        score: codeRisk,
        confidence,
        description: `${codeRisk}% token similarity detected across analyzed files.`,
      },
      provenance: {
        score: provenanceRisk,
        confidence,
        description: provenance.isFork ? "Forked repository upstream detected." : "Repository origin verified.",
      },
      commitHistory: {
        score: commitHistoryRisk,
        confidence,
        description: `${provenance.commitCount} commit(s) over ${provenance.commitSpanDays || 0} day(s).`,
      },
      documentation: {
        score: docRisk,
        confidence,
        description: `${docRisk}% README and overview similarity.`,
      },
      structural: {
        score: structRisk,
        confidence,
        description: `${structRisk}% AST structural signature overlap.`,
      },
    },
    findings,
    recommendations,
    summary,
  };
};

const signalsCount = (findings) => findings.length;

module.exports = {
  normalizeSourceCode,
  extractStructuralTokens,
  createShingles,
  computeJaccardSimilarity,
  compareTwoFiles,
  compareRepositorySources,
  compareManifests,
  compareDocumentation,
  evaluateOriginalitySignals,
};
