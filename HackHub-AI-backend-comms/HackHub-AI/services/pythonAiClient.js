// =============================================
//      HackHub AI — Python AI Service Client
// =============================================
// Communicates with the FastAPI Python Evaluation Engine.
// Handles problem statement analysis, criteria generation,
// evidence-first code screening, originality, and ranking.
// =============================================

const PYTHON_AI_URL = (process.env.PYTHON_AI_SERVICE_URL || "http://127.0.0.1:8000").replace(/\/+$/, "");

/**
 * Helper to call Python AI FastAPI endpoints with native fetch.
 */
async function callPythonAi(endpoint, payload, timeoutMs = 25000) {
  const url = `${PYTHON_AI_URL}${endpoint}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const headers = {
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  if (process.env.PYTHON_AI_SERVICE_KEY) {
    headers["X-API-Key"] = process.env.PYTHON_AI_SERVICE_KEY;
  }

  try {
    const response = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    clearTimeout(timer);

    if (!response.ok) {
      const errorText = await response.text();
      let errorDetail;
      try {
        const parsed = JSON.parse(errorText);
        errorDetail = parsed.detail || parsed.message || errorText;
      } catch (_) {
        errorDetail = errorText;
      }
      throw new Error(`Python AI Service error (${response.status}): ${errorDetail}`);
    }

    return await response.json();
  } catch (err) {
    clearTimeout(timer);
    if (err.name === "AbortError") {
      throw new Error(`Python AI Service request timed out after ${timeoutMs}ms (${url})`);
    }
    throw err;
  }
}

/**
 * Checks if the Python AI service is reachable.
 */
async function checkPythonAiHealth() {
  try {
    const res = await fetch(`${PYTHON_AI_URL}/health`, { signal: AbortSignal.timeout(3000) });
    return res.ok;
  } catch (_) {
    return false;
  }
}

/**
 * Analyzes problem statement and generates dynamic evaluation criteria.
 */
async function analyzeProblemStatement({ title, problemStatement, domain, hackathonType }) {
  return await callPythonAi("/api/v1/problem/analyze", {
    title,
    problemStatement,
    domain: domain || "general",
    hackathonType: hackathonType || "full_stack",
  });
}

/**
 * Validates criteria configuration before persistence.
 */
async function validateCriteria({ hackathonId, roundId, criteria }) {
  return await callPythonAi("/api/v1/criteria/validate", {
    hackathonId,
    roundId,
    criteria,
  });
}

/**
 * Performs evidence-first static screening against approved criteria.
 */
async function evaluateSubmission({ hackathonId, roundId, teamId, submission, criteria, validationMode, previousVersionsCount }) {
  return await callPythonAi("/api/v1/screening/evaluate", {
    hackathonId,
    roundId,
    teamId,
    submission,
    criteria,
    validationMode: validationMode || "evaluate_all",
    previousVersionsCount: previousVersionsCount || 0,
  });
}

/**
 * Analyzes code originality, shingle similarity, and provenance.
 */
async function analyzeOriginality({ hackathonId, teamId, submissionId, repoMetadata, files, corpusFiles }) {
  return await callPythonAi("/api/v1/originality/analyze", {
    hackathonId,
    teamId,
    submissionId,
    repoMetadata,
    files,
    corpusFiles: corpusFiles || [],
  });
}

/**
 * Computes rankings and Top-N AI Recommended Finalists.
 */
async function rankCandidates({ hackathonId, roundId, finalistCount, candidates }) {
  return await callPythonAi("/api/v1/ranking/rank", {
    hackathonId,
    roundId,
    finalistCount: finalistCount || 10,
    candidates,
  });
}

/**
 * Explains why a specific team was not shortlisted.
 */
async function explainWhyNotFinalist({ teamId, candidate, finalists, cutoffScore }) {
  return await callPythonAi("/api/v1/ranking/why-not-finalist", {
    teamId,
    candidate,
    finalists,
    cutoffScore,
  });
}

/**
 * Runs the complete autonomous evaluation agent workflow.
 */
async function runAutonomousEvaluation({ hackathonId, roundId, teamId, submissionId, targetCommitSha, submission, problemStatement, criteria, validationMode, groundTruthEvaluationSet }) {
  return await callPythonAi("/api/v1/autonomous-eval/run", {
    hackathonId,
    roundId,
    teamId,
    submissionId: submissionId || "",
    targetCommitSha: targetCommitSha || "",
    submission,
    problemStatement: problemStatement || null,
    criteria: criteria || [],
    validationMode: validationMode || "evaluate_all",
    groundTruthEvaluationSet: groundTruthEvaluationSet || null,
  }, 45000);
}

/**
 * Runs the multi-agent evaluation pipeline.
 * Coordinates three specialized agents (Problem Understanding, Model & Code, UI & Prototype)
 * plus a shared originality engine, returning a consolidated report.
 */
async function runMultiAgentEvaluation({
  hackathonId, roundId, teamId, submissionId, targetCommitSha,
  hackathonType, deliveryMode, roundNumber, roundTitle, evaluationType,
  submission, problemStatement, criteria, corpusSubmissions, groundTruthSet
}) {
  return await callPythonAi("/api/v1/multi-agent-eval/run", {
    hackathon_id: hackathonId,
    round_id: roundId,
    team_id: teamId,
    submission_id: submissionId || "",
    target_commit_sha: targetCommitSha || "",
    hackathon_type: hackathonType || "full_stack",
    delivery_mode: deliveryMode || "online",
    round_number: roundNumber || 1,
    round_title: roundTitle || "",
    evaluation_type: evaluationType || hackathonType || "fullstack",
    submission,
    problem_statement: problemStatement || null,
    criteria: criteria || [],
    corpus_submissions: corpusSubmissions || null,
    ground_truth_set: groundTruthSet || null,
  }, 60000);
}

/**
 * Verifies controlled synthetic evaluation fixtures.
 */
async function verifyEvaluationFixtures() {
  return await callPythonAi("/api/v1/autonomous-eval/verify-fixtures", {}, 30000);
}

/**
 * Verifies multi-agent evaluation fixtures.
 */
async function verifyMultiAgentFixtures() {
  return await callPythonAi("/api/v1/multi-agent-eval/verify-fixtures", {}, 45000);
}

/**
 * Evaluates an idea submission (PPT presentation or text pitch)
 * using the specialized Agent A Idea Evaluation Engine.
 */
async function evaluateIdeaSubmission({
  hackathonId, roundId, teamId, submissionId,
  problemStatement, submission, criteria, submissionFormat
}) {
  return await callPythonAi("/api/v1/idea-eval/evaluate", {
    hackathon_id: hackathonId,
    round_id: roundId,
    team_id: teamId,
    submission_id: submissionId || "",
    problem_statement: problemStatement || null,
    submission,
    criteria: criteria || null,
    submission_format: submissionFormat || null,
  }, 45000);
}

module.exports = {
  checkPythonAiHealth,
  analyzeProblemStatement,
  validateCriteria,
  evaluateSubmission,
  analyzeOriginality,
  rankCandidates,
  explainWhyNotFinalist,
  runAutonomousEvaluation,
  runMultiAgentEvaluation,
  evaluateIdeaSubmission,
  verifyEvaluationFixtures,
  verifyMultiAgentFixtures,
};
