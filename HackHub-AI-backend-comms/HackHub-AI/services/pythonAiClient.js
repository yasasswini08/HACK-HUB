// =============================================
//      HackHub AI — Python AI Service Client
// =============================================
// Communicates with the FastAPI Python Evaluation Engine.
// Handles problem statement analysis, criteria generation,
// evidence-first code screening, originality, and ranking.
// =============================================

const { normalizeServiceUrl } = require("../utils/serviceUrl");
const { isHardenedEnv } = require("../config/env");

function resolvePythonAiUrl() {
  const raw = (process.env.PYTHON_AI_SERVICE_URL || "").trim();
  const fallback = isHardenedEnv() ? "" : "http://127.0.0.1:8000";
  let url = normalizeServiceUrl(raw, fallback);

  // If configured URL includes trailing /api/v1 or /api, strip it
  // to prevent doubling when routes like /api/v1/problem/analyze are invoked
  if (url.endsWith("/api/v1")) {
    url = url.slice(0, -"/api/v1".length);
  } else if (url.endsWith("/api")) {
    url = url.slice(0, -"/api".length);
  }

  return url;
}

const getPythonAiUrl = () => resolvePythonAiUrl();

const MAX_ERROR_DETAIL_CHARS = 500;

function resolveTimeoutMs(envName, fallbackMs) {
  const raw = process.env[envName];
  if (raw === undefined || raw === null || String(raw).trim() === "") return fallbackMs;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 1000) return fallbackMs;
  return Math.min(300000, Math.floor(parsed));
}

function truncateDetail(text) {
  const s = typeof text === "string" ? text : JSON.stringify(text);
  if (!s) return "";
  return s.length > MAX_ERROR_DETAIL_CHARS ? `${s.slice(0, MAX_ERROR_DETAIL_CHARS)}...` : s;
}

/**
 * Helper to call Python AI FastAPI endpoints with native fetch.
 */
async function callPythonAi(endpoint, payload, timeoutMs = 25000) {
  const baseUrl = resolvePythonAiUrl();
  if (!baseUrl) {
    throw new Error("PYTHON_AI_SERVICE_URL is not configured or invalid.");
  }
  const cleanEndpoint = endpoint.startsWith("/") ? endpoint : `/${endpoint}`;
  const url = `${baseUrl}${cleanEndpoint}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const serviceKey = (process.env.PYTHON_AI_SERVICE_KEY || "").trim();
  const headers = {
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  if (serviceKey) {
    headers["X-API-Key"] = serviceKey;
  }

  let bodyStr = null;
  try {
    bodyStr = JSON.stringify(payload);
    const response = await fetch(url, {
      method: "POST",
      headers,
      body: bodyStr,
      signal: controller.signal,
    });
    // Allow GC of potentially large JSON string while awaiting response body
    bodyStr = null;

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
      const err = new Error(
        `Python AI Service error (${response.status}): ${truncateDetail(errorDetail)}`
      );
      err.statusCode = response.status;
      throw err;
    }

    return await response.json();
  } catch (err) {
    bodyStr = null;
    clearTimeout(timer);
    if (err.name === "AbortError") {
      const timeoutErr = new Error(
        `Python AI Service request timed out after ${timeoutMs}ms (${cleanEndpoint})`
      );
      timeoutErr.code = "ETIMEDOUT";
      timeoutErr.statusCode = 504;
      throw timeoutErr;
    }
    throw err;
  }
}

/**
 * Checks Python AI service health with structured diagnostics.
 * Tries /health first, falls back to /api/v1/health.
 */
async function getPythonAiHealthStatus(options = {}) {
  const baseUrl = resolvePythonAiUrl();
  if (!baseUrl) {
    return {
      ok: false,
      status: 0,
      url: "",
      latencyMs: 0,
      error: "Python AI service URL is not configured.",
    };
  }
  const timeoutMs = options.timeoutMs || Number(process.env.PYTHON_AI_HEALTH_TIMEOUT_MS) || 8000;
  const t0 = Date.now();

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const headers = { Accept: "application/json" };
  if (process.env.PYTHON_AI_SERVICE_KEY) {
    headers["X-API-Key"] = process.env.PYTHON_AI_SERVICE_KEY;
  }

  try {
    let res = await fetch(`${baseUrl}/health`, {
      method: "GET",
      headers,
      signal: controller.signal,
    });

    // If /health returns 404, attempt /api/v1/health fallback
    if (res.status === 404) {
      res = await fetch(`${baseUrl}/api/v1/health`, {
        method: "GET",
        headers,
        signal: controller.signal,
      });
    }

    clearTimeout(timer);
    const latencyMs = Date.now() - t0;

    if (res.ok) {
      let data = null;
      try {
        data = await res.json();
      } catch (_) {}

      return {
        ok: true,
        status: res.status,
        url: baseUrl,
        latencyMs,
        data,
      };
    }

    return {
      ok: false,
      status: res.status,
      url: baseUrl,
      latencyMs,
      error: `HTTP ${res.status} ${res.statusText || "Error"}`,
    };
  } catch (err) {
    clearTimeout(timer);
    const latencyMs = Date.now() - t0;
    const isTimeout = err.name === "AbortError";
    const errorMessage = isTimeout
      ? `Timed out after ${timeoutMs}ms`
      : err.message || "Connection refused";

    return {
      ok: false,
      url: baseUrl,
      latencyMs,
      error: errorMessage,
      code: err.code || (isTimeout ? "ETIMEDOUT" : "ECONNFAILED"),
    };
  }
}

/**
 * Checks if the Python AI service is reachable (returns boolean).
 */
async function checkPythonAiHealth(options = {}) {
  const result = await getPythonAiHealthStatus(options);
  return result.ok;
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
  }, resolveTimeoutMs("PYTHON_AI_IDEA_EVAL_TIMEOUT_MS", 60000));
}

/**
 * Evaluates verified code execution evidence from the sandbox worker
 * using the Python AI Evaluation Service.
 */
async function analyzeCodeExecutionEvidence(payload) {
  return await callPythonAi("/api/v1/code-execution/analyze", payload, 45000);
}

async function runRound1DocumentIntelligence({ submissionId, submission, submissionFormat }) {
  return await callPythonAi("/api/v1/idea-eval/document-intelligence", {
    submission_id: submissionId || "",
    submission,
    submission_format: submissionFormat || null,
  }, resolveTimeoutMs("PYTHON_AI_DOC_INTEL_TIMEOUT_MS", 120000));
}

async function runRound1MultiAgentEvaluation({
  hackathonId,
  roundId,
  teamId,
  submissionId,
  targetCommitSha,
  domain,
  scoringScale,
  modelVersion,
  rubricVersion,
  problemStatement,
  submission,
  criteria,
  exceptionRules,
  submissionRequirements,
}) {
  return await callPythonAi("/api/v1/idea-eval/multi-agent-round1", {
    hackathon_id: String(hackathonId),
    round_id: String(roundId),
    team_id: String(teamId),
    submission_id: String(submissionId || ""),
    domain: domain || "Full-stack Development",
    scoring_scale: scoringScale || 10,
    model_version: modelVersion || "hackhub-round1-8agent-v1.0",
    rubric_version: rubricVersion || "rubric-v1.0",
    problem_statement: problemStatement || null,
    submission,
    criteria: criteria || null,
    exception_rules: exceptionRules || null,
    submission_requirements: submissionRequirements || null,
  }, resolveTimeoutMs("PYTHON_AI_MULTI_AGENT_TIMEOUT_MS", 180000));
}

async function runBlindBenchmark({
  samples,
  qualifyingCutoff = 70,
  toleranceBand = 10,
  modelVersion = "hackhub-round1-8agent-v1.0",
  rubricVersion = "rubric-v1.0",
  acceptanceThresholds = null,
}) {
  return await callPythonAi("/api/v1/idea-eval/benchmark", {
    samples,
    qualifying_cutoff: qualifyingCutoff,
    tolerance_band: toleranceBand,
    model_version: modelVersion,
    rubric_version: rubricVersion,
    acceptance_thresholds: acceptanceThresholds,
  }, 90000);
}

async function runRound2Evaluation(payload) {
  return await callPythonAi("/api/v1/round2-eval/evaluate", payload, 90000);
}

module.exports = {
  resolvePythonAiUrl,
  getPythonAiUrl,
  getPythonAiHealthStatus,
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
  analyzeCodeExecutionEvidence,
  runRound1DocumentIntelligence,
  runRound1MultiAgentEvaluation,
  runRound2Evaluation,
  runBlindBenchmark,
  verifyEvaluationFixtures,
  verifyMultiAgentFixtures,
};
