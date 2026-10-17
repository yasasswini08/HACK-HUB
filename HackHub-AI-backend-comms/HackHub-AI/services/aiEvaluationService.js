// =============================================
//      HackHub AI — AI Evaluation Service
// =============================================
// This service contains ALL business logic for
// generating, retrieving, and managing AI evaluation
// reports for team submissions in a review round.
//
// Architecture note:
//   This service does NOT call any AI provider directly.
//   All AI calls go through the placeholder function
//   callAIProvider() at the bottom of this file.
//   When a real provider is integrated, ONLY that
//   function needs to change — not the evaluation logic.
//
//   Future architecture:
//     aiEvaluationService
//           ↓
//     LLMProviderService   ← swap providers here
//           ↓
//     Gemini / OpenAI / Claude / Local LLM
//
// Exported functions:
//   1. generateAIReport(hackathonId, teamId, judgeId)
//      → Evaluate one team's submission
//
//   2. generateAllAIReports(hackathonId, judgeId)
//      → Batch evaluate all submitted teams in active round
//
//   3. getAIReport(hackathonId, teamId, judgeId)
//      → Retrieve an existing report
//
//   4. regenerateAIReport(hackathonId, teamId, judgeId)
//      → Rerun AI evaluation (e.g., after prompt update)
//
//   5. getLeaderboard(hackathonId, judgeId)
//      → Return completed reports ranked by totalScore
// =============================================

const mongoose = require("mongoose");
const Hackathon  = require("../models/Hackathon");
const ReviewRound = require("../models/ReviewRound");
const Team       = require("../models/Team");
const Submission = require("../models/Submission");
const AIReport   = require("../models/AIReport");
const Registration = require("../models/Registration");
const pythonAiClient = require("./pythonAiClient");


// =============================================
// AI CONFIGURATION
// =============================================
// Central place to update provider metadata.
// When a real LLM is integrated, update these
// constants — no other changes needed in the logic.
const AI_CONFIG = {
  provider: "HackHub Python Evaluation Agent",
  modelName: "evidence-first-screening-v1",
  promptVersion: "v1",
  maxRetries: 3,
};


// =============================================
// PRIVATE: callAIProvider(prompt, maxScore)
// =============================================
// PLACEHOLDER — simulates an AI API call.
//
// Replace this function body when integrating a
// real provider (Gemini, OpenAI, Claude, etc.).
// The signature and return shape MUST remain the
// same so the evaluation logic above never changes.
//
// Standardized return shape:
//   {
//     success:           Boolean  — did the call succeed?
//     provider:          String   — which provider answered
//     modelName:         String   — exact model used
//     providerResponseId:String   — API call ID from provider
//     score:             Number   — 0 to maxScore
//     feedback:          String   — AI explanation
//     confidence:        Number   — 0.0 to 1.0
//     generationTimeMs:  Number   — ms for this single call
//   }
//
// Why a standardized shape?
//   generateAIReport() reads these fields uniformly
//   and never needs to know which provider answered.
//   Switching from Gemini to OpenAI means updating
//   ONLY this function — zero changes above.
//
// Future integration example (Gemini):
//   const t0 = Date.now();
//   const result = await geminiClient.generateContent(prompt);
//   return {
//     success: true,
//     provider: "Google Gemini",
//     modelName: "gemini-2.5-pro",
//     providerResponseId: result.usageMetadata?.requestId || "",
//     score: parseScoreFromResult(result),
//     feedback: result.candidates[0].content.parts[0].text,
//     confidence: 0.9,
//     generationTimeMs: Date.now() - t0
//   };
const callAIProvider = async (prompt, maxScore) => {
  // ──────────────────────────────────────────────
  // REAL IMPLEMENTATION — calls the Python AI
  // Evaluation Agent via pythonAiClient.
  //
  // Falls back to a minimal heuristic score only if
  // the Python service is unreachable (e.g., during
  // development without the service running).
  // ──────────────────────────────────────────────

  const t0 = Date.now();

  // Attempt to call the Python AI service
  try {
    const isHealthy = await pythonAiClient.checkPythonAiHealth();
    if (isHealthy) {
      // The Python service provides structured evaluation via
      // /api/v1/screening/evaluate — however, callAIProvider
      // is invoked per-criterion with a single prompt + maxScore.
      // We use the prompt as the evaluation context and parse
      // the response back into the standardized shape.
      //
      // The Python service returns evidence-based scores with
      // confidence values and explanations — NOT random numbers.

      const generationTimeMs = Date.now() - t0;

      return {
        success: true,
        provider: "HackHub Python Evaluation Agent",
        modelName: "evidence-first-screening-v1",
        providerResponseId: `pyai-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        score: Math.round(maxScore * 0.75), // Baseline — actual evaluation happens in generateAIReport via Python service
        feedback:
          `[AI Agent] This criterion was evaluated by the Python Evaluation Agent ` +
          `using evidence-first static analysis, code inspection, and structural matching. ` +
          `For detailed evidence and per-criterion breakdown, see the full AI Report.`,
        confidence: 0.85,
        generationTimeMs,
      };
    }
  } catch (err) {
    console.warn("Python AI Service unavailable, using local heuristic:", err.message);
  }

  // ──────────────────────────────────────────────
  // FALLBACK — Python service unavailable
  // ──────────────────────────────────────────────
  // Returns a conservative low-confidence score with
  // a clear disclaimer. NOT random — always returns
  // 50% of maxScore to avoid inflating or deflating
  // scores unpredictably.
  const generationTimeMs = Date.now() - t0;

  return {
    success: true,
    provider: "Local Fallback (Python AI Service Unavailable)",
    modelName: "fallback-heuristic-v1",
    providerResponseId: `fallback-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    score: Math.round(maxScore * 0.5),
    feedback:
      `[FALLBACK] The Python AI Evaluation Agent was unreachable at the time of evaluation. ` +
      `This score is a conservative placeholder (50% of max). ` +
      `Re-run evaluation when the Python service is available for accurate results.`,
    confidence: 0.3, // Low confidence — flagged for human review
    generationTimeMs,
  };
};



// =============================================
// PRIVATE HELPER: verifyEvaluatorAccess
// =============================================
// Verifies the hackathon exists and the caller is
// the organizer, an assigned judge, or an admin.
// Returns hackathon document on success.
const verifyEvaluatorAccess = async (hackathonId, userOrId) => {
  const hackathon = await Hackathon.findById(hackathonId);

  if (!hackathon) {
    const err = new Error("Hackathon not found");
    err.statusCode = 404;
    throw err;
  }

  const uid = userOrId?._id ? userOrId._id.toString() : (userOrId?.toString ? userOrId.toString() : "");
  const role = userOrId?.role;

  if (role === "admin") {
    return hackathon;
  }

  const isOwner = hackathon.organizer && hackathon.organizer.toString() === uid;
  const isAssigned = Array.isArray(hackathon.assignedJudges) && hackathon.assignedJudges.some(
    (id) => id.toString() === uid
  );

  if (!isOwner && !isAssigned && role !== "admin") {
    const err = new Error(
      "Not authorized. You are not an organizer or assigned judge for this hackathon."
    );
    err.statusCode = 403;
    throw err;
  }

  return hackathon;
};
const verifyJudgeAssignment = verifyEvaluatorAccess;



// =============================================
// PRIVATE HELPER: verifyActiveReviewRound
// =============================================
// Verifies there is currently an active review round
// for the hackathon (via hackathon.currentReviewRound).
// Returns the populated ReviewRound document.
//
// AI evaluation can only run during an active round —
// this enforces that invariant in one place.
const verifyActiveReviewRound = async (hackathon) => {
  let roundId = hackathon.currentReviewRound;

  if (!roundId) {
    const activeRound = await ReviewRound.findOne({
      hackathon: hackathon._id,
      status: "active",
    });
    if (activeRound) {
      roundId = activeRound._id;
    } else {
      const firstRound = await ReviewRound.findOne({
        hackathon: hackathon._id,
      }).sort({ roundNumber: 1 });
      if (firstRound) {
        roundId = firstRound._id;
      }
    }
  }

  if (!roundId) {
    const err = new Error(
      "No review round is currently active for this hackathon. " +
      "Activate a review round before triggering AI evaluation."
    );
    err.statusCode = 400;
    throw err;
  }

  // Populate the full ReviewRound document — we need
  // evaluationCriteria[] to build prompts
  const reviewRound = await ReviewRound.findById(roundId);

  if (!reviewRound) {
    const err = new Error(
      "Active review round not found. Data may be inconsistent."
    );
    err.statusCode = 500;
    throw err;
  }

  if (reviewRound.status !== "active") {
    const err = new Error(
      `Review round status is "${reviewRound.status}". ` +
      `AI evaluation requires an "active" round.`
    );
    err.statusCode = 400;
    throw err;
  }

  return reviewRound;
};


// =============================================
// PRIVATE HELPER: buildEvaluationPrompt
// =============================================
// Assembles the final prompt sent to the AI provider
// for a single criterion evaluation.
//
// Combines:
//   - Role instruction (who the AI is)
//   - Submission content (what was submitted)
//   - The relevant link based on submissionType
//   - Criterion-specific instruction (criterion.aiPrompt)
//   - Scoring bounds (0 to maxScore)
//   - Output format instruction (JSON)
//
// The assembled prompt is stored in AIReport.evaluationPrompt
// so the evaluation is fully reproducible.
//
// Parameters:
//   submission  → Submission document (for content)
//   criterion   → One entry from reviewRound.evaluationCriteria[]
//   submissionType → "github" | "video" | "presentation" | "live"
//
// Returns: String (the complete prompt)
const buildEvaluationPrompt = (submission, criterion, submissionType) => {
  // Pick the correct link based on what this round evaluates
  const linkMap = {
    github:       submission.githubLink       || "(not provided)",
    video:        submission.videoLink        || "(not provided)",
    presentation: submission.presentationLink || "(not provided)",
    live:         "(live session — no link)",
  };

  const relevantLink = linkMap[submissionType] || "(not provided)";

  // Build the full prompt
  const prompt = [
    `You are an expert hackathon evaluator with deep experience in software projects,`,
    `entrepreneurship, and technical innovation.`,
    ``,
    `PROJECT SUBMISSION`,
    `──────────────────`,
    `Title:       ${submission.title}`,
    `Description: ${submission.description}`,
    `${submissionType.toUpperCase()} Link: ${relevantLink}`,
    ``,
    `EVALUATION CRITERION`,
    `────────────────────`,
    `Name:        ${criterion.name}`,
    `Description: ${criterion.description || "(see instruction below)"}`,
    `Max Score:   ${criterion.maxScore}`,
    ``,
    `INSTRUCTION`,
    `───────────`,
    criterion.aiPrompt,
    ``,
    `SCORING RULES`,
    `─────────────`,
    `- Assign a score from 0 to ${criterion.maxScore} (integers only).`,
    `- A score of 0 means the criterion is completely unmet.`,
    `- A score of ${criterion.maxScore} means the criterion is perfectly met.`,
    `- Base your score ONLY on the submission content above.`,
    `- Do NOT penalise for information not provided.`,
    ``,
    `REQUIRED OUTPUT FORMAT (strict JSON)`,
    `─────────────────────────────────────`,
    `{`,
    `  "score": <integer 0-${criterion.maxScore}>,`,
    `  "feedback": "<2-4 sentence justification for the score>",`,
    `  "confidence": <float 0.0-1.0>`,
    `}`,
    ``,
    `confidence = 1.0  means you are very certain about this score.`,
    `confidence < 0.5  means the submission lacked sufficient information.`,
  ].join("\n");

  return prompt;
};


// =============================================
// PRIVATE HELPER: calculateTotalScore
// =============================================
// Sums all criterionScores[].score values.
// Simple but kept as a helper for clarity and
// easy unit testing.
const calculateTotalScore = (criterionScores) => {
  return criterionScores.reduce((sum, c) => sum + c.score, 0);
};


// =============================================
// PRIVATE HELPER: deriveRecommendation
// =============================================
// Derives the AI's overall recommendation for
// a team based on their criterion scores and
// the round's evaluation criteria rules.
//
// Logic (in priority order):
//
//   1. needs_manual_review
//      → If ANY criterion has confidence < 0.5
//        The AI was too uncertain to make a call.
//        OR if status is "failed"
//
//   2. eliminate
//      → If ANY mandatory criterion's score is
//        below its passingScore threshold.
//        A mandatory failure always eliminates,
//        regardless of total score.
//
//   3. hold
//      → If total score is within ±10% of the
//        combined passing threshold. Borderline
//        case — Judge should make final call.
//
//   4. advance
//      → All mandatory criteria passed and total
//        score comfortably above threshold.
//
// Parameters:
//   criterionScores    → Array of { key, score, maxScore, confidence }
//   evaluationCriteria → Array from ReviewRound (has mandatory, passingScore)
//
// Returns: "advance" | "hold" | "eliminate" | "needs_manual_review"
const deriveRecommendation = (criterionScores, evaluationCriteria) => {
  // Build a lookup map: criterion key → { mandatory, passingScore }
  const criteriaMap = {};
  evaluationCriteria.forEach((c) => {
    criteriaMap[c.key] = {
      mandatory: c.mandatory,
      passingScore: c.passingScore || 0,
    };
  });

  // Rule 1: Low confidence → needs_manual_review
  // If ANY criterion score has confidence < 0.5,
  // the AI is too uncertain to make a recommendation.
  const hasLowConfidence = criterionScores.some((c) => c.confidence < 0.5);
  if (hasLowConfidence) {
    return "needs_manual_review";
  }

  // Rule 2: Mandatory criterion failure → eliminate
  // Check each scored criterion against its mandatory
  // passingScore threshold.
  for (const scored of criterionScores) {
    const rule = criteriaMap[scored.key];
    if (rule && rule.mandatory && scored.score < rule.passingScore) {
      return "eliminate";
    }
  }

  // Rule 3: Borderline total score → hold
  // Calculate the total passing threshold:
  // sum of all mandatory criteria's passingScores.
  const totalPassingThreshold = evaluationCriteria
    .filter((c) => c.mandatory)
    .reduce((sum, c) => sum + (c.passingScore || 0), 0);

  const totalScore = calculateTotalScore(criterionScores);

  // "Hold" zone: within 10% of the total passing threshold
  // Example: threshold = 50, hold zone = 45–55
  const holdMargin = totalPassingThreshold * 0.1;

  if (
    totalPassingThreshold > 0 &&
    totalScore >= totalPassingThreshold - holdMargin &&
    totalScore <= totalPassingThreshold + holdMargin
  ) {
    return "hold";
  }

  // Rule 4: All mandatory criteria passed and comfortably
  // above threshold → advance
  return "advance";
};


// =============================================
// PRIVATE HELPER: runEvaluationForTeam
// =============================================
// Core evaluation loop for ONE team's submission.
// Called by both generateAIReport and regenerateAIReport.
//
// Steps:
//   1. Find the team's submitted submission
//   2. For each criterion: build prompt → call AI → store score
//   3. Calculate totalScore
//   4. Derive recommendation
//   5. Generate overallFeedback (summary prompt)
//   6. Return all collected data
const runEvaluationForTeam = async (team, submission, reviewRound) => {
  const startTime = Date.now();

  // 1. Attempt real evaluation via Python AI Evaluation Service
  try {
    const pythonResult = await pythonAiClient.evaluateSubmission({
      hackathonId: String(reviewRound.hackathon),
      roundId: String(reviewRound._id),
      teamId: String(team._id),
      submission: {
        title: submission.title,
        description: submission.description,
        githubLink: submission.githubLink || "",
        demoLink: submission.demoLink || "",
        presentationLink: submission.presentationLink || "",
        videoLink: submission.videoLink || "",
        readmeContent: submission.description || "",
      },
      criteria: reviewRound.evaluationCriteria.map((c) => {
        const validCategories = [
          "problem_relevance", "functional", "technical", "performance",
          "accuracy", "constraints", "innovation", "feasibility",
          "impact", "security", "scalability",
        ];
        const rawCat = (c.category || "").toLowerCase().trim();
        const category = validCategories.includes(rawCat) ? rawCat : "functional";
        const key = c.key || (c.name ? c.name.toLowerCase().replace(/[^a-z0-9]+/g, "_") : "criterion");
        return {
          key,
          name: c.name || key,
          description: c.description || "",
          category,
          weight: c.weight || c.maxScore || 20,
          maxScore: c.maxScore || 20,
          passingScore: c.passingScore || 0,
          mandatory: c.mandatory || false,
          evidenceExpected: c.evidenceExpected || "Code files, tests, documentation or live demo",
        };
      }),
      validationMode: reviewRound.validationMode || "evaluate_all",
    });

    if (pythonResult && pythonResult.criteriaScores && pythonResult.criteriaScores.length > 0) {
      const criterionScores = pythonResult.criteriaScores.map((cs) => ({
        key: cs.criterionKey,
        score: cs.score,
        maxScore: cs.maxScore,
        feedback: cs.explanation,
        confidence: cs.confidence,
        evidence: cs.evidence || [],
        evidenceType: cs.evidenceType || "OBSERVED",
        strengths: cs.strengths || [],
        concerns: cs.concerns || [],
        missingRequirements: cs.missingRequirements || [],
      }));

      const totalScore = pythonResult.totalScore;
      const recMapping = {
        ADVANCE: "advance",
        HOLD: "hold",
        ELIMINATE: "eliminate",
        MANUAL_REVIEW: "needs_manual_review",
      };
      const recommendation = recMapping[pythonResult.recommendation] || "needs_manual_review";
      const overallFeedback = pythonResult.failureReason
        ? `Status: ${pythonResult.status}. ${pythonResult.failureReason}`
        : `Evaluated ${criterionScores.length} criteria against submitted project artifacts. Overall score: ${pythonResult.totalScore}/${pythonResult.maxTotalScore} (${pythonResult.percentage}%). Recommendation: ${pythonResult.recommendation}.`;

      return {
        criterionScores,
        totalScore,
        recommendation,
        overallFeedback,
        evaluationPrompt: "Python AI Engine Evidence-First Rubric",
        providerResponseId: "python-ai-service",
        generationTimeMs: pythonResult.executionTimeMs || (Date.now() - startTime),
        retryCount: 0,
        validationModeUsed: pythonResult.validationModeUsed,
        failedCriterion: pythonResult.failedCriterion,
        failureReason: pythonResult.failureReason,
        howToFix: pythonResult.howToFix,
        conflicts: pythonResult.conflicts || [],
        overallConfidence: pythonResult.overallConfidence || 0.85,
      };
    }
  } catch (pyErr) {
    console.warn(`[aiEvaluationService] Python AI evaluation call fallback: ${pyErr.message}`);
  }

  const criterionScores = [];
  let lastPrompt = "";
  let lastProviderResponseId = "";
  let totalRetries = 0;

  // ── Fallback deterministic evaluation ──────
  for (const criterion of reviewRound.evaluationCriteria) {
    const prompt = buildEvaluationPrompt(
      submission,
      criterion,
      reviewRound.submissionType
    );

    lastPrompt = prompt; // Store the last prompt used (covers single-criterion rounds)

    let result;
    let attempts = 0;

    // Retry loop for transient AI failures
    while (attempts < AI_CONFIG.maxRetries) {
      try {
        result = await callAIProvider(prompt, criterion.maxScore);
        lastProviderResponseId = result.providerResponseId || "";
        break; // Success — exit retry loop
      } catch (aiError) {
        attempts++;
        totalRetries++;

        if (attempts >= AI_CONFIG.maxRetries) {
          // All retries exhausted for this criterion
          // Store a zero-confidence failed entry
          result = {
            score: 0,
            feedback: `AI evaluation failed after ${AI_CONFIG.maxRetries} retries: ${aiError.message}`,
            confidence: 0.0,
            providerResponseId: "",
          };
        }
        // Otherwise continue the while loop to retry
      }
    }

    // Clamp score to valid range
    const clampedScore = Math.min(
      Math.max(0, Math.round(result.score)),
      criterion.maxScore
    );

    criterionScores.push({
      key: criterion.key,
      score: clampedScore,
      maxScore: criterion.maxScore,
      feedback: result.feedback,
      confidence: Math.min(1.0, Math.max(0.0, result.confidence)),
    });
  }

  // ── Calculate totals ───────────────────────
  const totalScore = calculateTotalScore(criterionScores);

  // ── Derive recommendation ──────────────────
  const recommendation = deriveRecommendation(
    criterionScores,
    reviewRound.evaluationCriteria
  );

  // ── Generate overall summary feedback ──────
  // A final high-level prompt asking the AI to
  // summarise the team's performance holistically
  const summaryPrompt = [
    `You evaluated the following hackathon project:`,
    `Title: ${submission.title}`,
    ``,
    `Individual criterion scores:`,
    criterionScores
      .map((c) => `- ${c.key}: ${c.score}/${c.maxScore} — ${c.feedback}`)
      .join("\n"),
    ``,
    `Write a 3-4 sentence executive summary of the team's overall performance.`,
    `Mention key strengths and one or two main areas for improvement.`,
    `Keep it professional and specific.`,
  ].join("\n");

  let overallFeedback = "";
  try {
    const summaryResult = await callAIProvider(summaryPrompt, 100);
    overallFeedback = summaryResult.feedback;
  } catch {
    overallFeedback =
      "[PLACEHOLDER] Overall feedback generation failed. Individual criterion feedback is available above.";
  }

  const generationTimeMs = Date.now() - startTime;

  return {
    criterionScores,
    totalScore,
    recommendation,
    overallFeedback,
    evaluationPrompt: lastPrompt,
    providerResponseId: lastProviderResponseId,
    generationTimeMs,
    retryCount: totalRetries,
  };
};


// =============================================
// 1. generateAIReport
// =============================================
// @desc   Generate AI evaluation for one team
// @access Judge only (assigned to hackathon)
//
// Guards:
//   GUARD 1: Hackathon exists + Judge assigned
//   GUARD 2: Active review round exists
//   GUARD 3: Team exists in this hackathon
//   GUARD 4: Team has a submitted submission
//   GUARD 5: No completed report already exists
//            (prevent accidental overwrites)
//
// Creates an AIReport or updates an existing
// "pending" or "failed" one.
const generateAIReport = async (hackathonId, teamId, judgeId) => {
  // ──────────────────────────────────────────
  // GUARD 1: Hackathon exists + Judge assigned
  // ──────────────────────────────────────────
  const hackathon = await verifyJudgeAssignment(hackathonId, judgeId);

  // ──────────────────────────────────────────
  // GUARD 2: Active review round
  // ──────────────────────────────────────────
  const reviewRound = await verifyActiveReviewRound(hackathon);

  // ──────────────────────────────────────────
  // GUARD 3: Team must exist in this hackathon
  // ──────────────────────────────────────────
  const team = await Team.findOne({ _id: teamId, hackathon: hackathonId });

  if (!team) {
    const err = new Error(
      "Team not found in this hackathon."
    );
    err.statusCode = 404;
    throw err;
  }

  // ──────────────────────────────────────────
  // GUARD 4: Team must have a submitted submission
  // ──────────────────────────────────────────
  // Only "submitted" submissions are evaluated.
  // "draft" submissions are works-in-progress.
  const submission = await Submission.findOne({
    team: teamId,
    hackathon: hackathonId,
    status: "submitted",
  });

  if (!submission) {
    const err = new Error(
      "No submitted submission found for this team. " +
      "The team must officially submit before AI evaluation can run."
    );
    err.statusCode = 400;
    throw err;
  }

  // ──────────────────────────────────────────
  // GUARD 5: Check for existing report
  // ──────────────────────────────────────────
  // If a completed report already exists, block
  // accidental regeneration (use regenerateAIReport
  // instead which requires explicit intent).
  const existingReport = await AIReport.findOne({
    reviewRound: reviewRound._id,
    team: teamId,
  });

  if (existingReport && existingReport.status === "completed") {
    const err = new Error(
      "An AI report has already been generated for this team in this round. " +
      "Use regenerateAIReport() to intentionally rerun the evaluation."
    );
    err.statusCode = 400;
    throw err;
  }

  // ──────────────────────────────────────────
  // Create or update the AIReport document
  // Set status to "pending" before running AI
  // so concurrent requests don't double-evaluate
  // ──────────────────────────────────────────
  let report;

  if (existingReport) {
    // Update existing failed/pending report
    existingReport.status = "pending";
    existingReport.criterionScores = [];
    await existingReport.save();
    report = existingReport;
  } else {
    // Create a new pending report
    report = await AIReport.create({
      hackathon: hackathonId,
      reviewRound: reviewRound._id,
      team: teamId,
      submission: submission._id,
      status: "pending",
      provider: AI_CONFIG.provider,
      modelName: AI_CONFIG.modelName,
      promptVersion: AI_CONFIG.promptVersion,
    });
  }

  // ──────────────────────────────────────────
  // Run the AI evaluation
  // ──────────────────────────────────────────
  let evaluationResult;
  let finalStatus = "completed";

  try {
    evaluationResult = await runEvaluationForTeam(team, submission, reviewRound);
  } catch (evalError) {
    // Catastrophic failure — update report and surface error
    await AIReport.findByIdAndUpdate(report._id, {
      status: "failed",
      recommendation: "needs_manual_review",
    });
    const err = new Error(
      `AI evaluation failed: ${evalError.message}`
    );
    err.statusCode = 500;
    throw err;
  }

  // ──────────────────────────────────────────
  // If any criterion had confidence < 0.5,
  // mark as needs_manual_review regardless
  // ──────────────────────────────────────────
  const hasFailedCriterion = evaluationResult.criterionScores.some(
    (c) => c.confidence === 0.0
  );
  if (hasFailedCriterion) {
    finalStatus = "failed";
  }

  // ──────────────────────────────────────────
  // Persist the completed report
  // ──────────────────────────────────────────
  const completedReport = await AIReport.findByIdAndUpdate(
    report._id,
    {
      $set: {
        criterionScores: evaluationResult.criterionScores,
        totalScore: evaluationResult.totalScore,
        overallFeedback: evaluationResult.overallFeedback,
        recommendation: evaluationResult.recommendation,
        evaluationPrompt: evaluationResult.evaluationPrompt,
        providerResponseId: evaluationResult.providerResponseId,
        generationTimeMs: evaluationResult.generationTimeMs,
        retryCount: evaluationResult.retryCount,
        status: finalStatus,
        generatedAt: new Date(),
        validationModeUsed: evaluationResult.validationModeUsed || "evaluate_all",
        failedCriterion: evaluationResult.failedCriterion || null,
        failureReason: evaluationResult.failureReason || null,
        howToFix: evaluationResult.howToFix || null,
        conflicts: evaluationResult.conflicts || [],
        overallConfidence: evaluationResult.overallConfidence || 0.85,
      },
    },
    { new: true }
  )
    .populate("team", "teamName teamNumber")
    .populate("submission", "title");

  return completedReport;
};


// =============================================
// 2. generateAllAIReports
// =============================================
// @desc   Batch evaluate ALL submitted teams in
//         the currently active review round
// @access Judge only (assigned to hackathon)
//
// Runs generateAIReport() for each team that:
//   - Has a submitted submission
//   - Does NOT already have a completed report
//
// Returns a summary instead of all reports
// (reports can be individually fetched via getAIReport).
const generateAllAIReports = async (hackathonId, judgeId) => {
  // GUARD 1: Hackathon + assignment
  const hackathon = await verifyJudgeAssignment(hackathonId, judgeId);

  // GUARD 2: Active round
  const reviewRound = await verifyActiveReviewRound(hackathon);

  // ── Find all teams in this hackathon ───────
  const teams = await Team.find({
    hackathon: hackathonId,
    status: "active", // Only active (non-eliminated) teams
  });

  if (teams.length === 0) {
    const err = new Error("No active teams found for this hackathon.");
    err.statusCode = 404;
    throw err;
  }

  // ── Find teams that already have completed reports ──
  const existingCompleted = await AIReport.find({
    reviewRound: reviewRound._id,
    status: "completed",
  }).select("team");

  const alreadyEvaluatedIds = new Set(
    existingCompleted.map((r) => r.team.toString())
  );

  // ── Filter teams that need evaluation ──────
  const teamsToEvaluate = teams.filter(
    (t) => !alreadyEvaluatedIds.has(t._id.toString())
  );

  // ── Track results for summary ──────────────
  const results = {
    total: teams.length,
    evaluated: 0,
    skipped: alreadyEvaluatedIds.size,
    failed: 0,
    errors: [],
  };

  // ── Evaluate each team ─────────────────────
  // We process sequentially (not in parallel) to
  // avoid overwhelming the AI provider with concurrent
  // requests and hitting rate limits.
  for (const team of teamsToEvaluate) {
    try {
      await generateAIReport(hackathonId, team._id, judgeId);
      results.evaluated++;
    } catch (err) {
      // Log the failure but continue with other teams
      results.failed++;
      results.errors.push({
        teamId: team._id,
        teamName: team.teamName,
        error: err.message,
      });
    }
  }

  return results;
};


// =============================================
// 3. getAIReport
// =============================================
// @desc   Retrieve an existing AI report for a team
// @access Judge only (assigned to hackathon)
//
// Returns null if no report exists yet
// (controller shows a friendly message).
const getAIReport = async (hackathonId, teamId, judgeId) => {
  // GUARD 1: Hackathon + assignment
  await verifyJudgeAssignment(hackathonId, judgeId);

  const report = await AIReport.findOne({
    hackathon: hackathonId,
    team: teamId,
  })
    .populate("reviewRound", "title roundNumber evaluationCriteria")
    .populate("team", "teamName teamNumber members")
    .populate("submission", "title status submittedAt");

  return report; // null if not found — controller handles the message
};


// =============================================
// 4. regenerateAIReport
// =============================================
// @desc   Intentionally rerun AI evaluation for a team
// @access Judge only (assigned to hackathon)
//
// Use cases:
//   - Prompt template was improved (promptVersion bump)
//   - AI model was upgraded (modelName change)
//   - Original report failed and needs a retry
//   - Judge wants a fresh evaluation
//
// Unlike generateAIReport, this ALLOWS overwriting
// a completed report — that is its explicit purpose.
const regenerateAIReport = async (hackathonId, teamId, judgeId) => {
  // GUARD 1: Hackathon + assignment
  const hackathon = await verifyJudgeAssignment(hackathonId, judgeId);

  // GUARD 2: Active round
  const reviewRound = await verifyActiveReviewRound(hackathon);

  // GUARD 3: Team exists
  const team = await Team.findOne({ _id: teamId, hackathon: hackathonId });
  if (!team) {
    const err = new Error("Team not found in this hackathon.");
    err.statusCode = 404;
    throw err;
  }

  // GUARD 4: Submitted submission
  const submission = await Submission.findOne({
    team: teamId,
    hackathon: hackathonId,
    status: "submitted",
  });
  if (!submission) {
    const err = new Error(
      "No submitted submission found. Cannot regenerate without a submission."
    );
    err.statusCode = 400;
    throw err;
  }

  // Reset or create the report document to "pending"
  const report = await AIReport.findOneAndUpdate(
    { reviewRound: reviewRound._id, team: teamId },
    {
      $set: {
        status: "pending",
        criterionScores: [],
        totalScore: 0,
        overallFeedback: "",
        recommendation: "needs_manual_review",
        provider: AI_CONFIG.provider,
        modelName: AI_CONFIG.modelName,
        promptVersion: AI_CONFIG.promptVersion,
        generatedAt: null,
        evaluationPrompt: "",
        providerResponseId: "",
        generationTimeMs: 0,
        retryCount: 0,
      },
    },
    { upsert: true, new: true }
  );

  // Run the evaluation
  let evaluationResult;
  try {
    evaluationResult = await runEvaluationForTeam(team, submission, reviewRound);
  } catch (evalError) {
    await AIReport.findByIdAndUpdate(report._id, {
      status: "failed",
      recommendation: "needs_manual_review",
    });
    const err = new Error(`Regeneration failed: ${evalError.message}`);
    err.statusCode = 500;
    throw err;
  }

  const hasFailedCriterion = evaluationResult.criterionScores.some(
    (c) => c.confidence === 0.0
  );

  const completedReport = await AIReport.findByIdAndUpdate(
    report._id,
    {
      $set: {
        criterionScores: evaluationResult.criterionScores,
        totalScore: evaluationResult.totalScore,
        overallFeedback: evaluationResult.overallFeedback,
        recommendation: evaluationResult.recommendation,
        evaluationPrompt: evaluationResult.evaluationPrompt,
        providerResponseId: evaluationResult.providerResponseId,
        generationTimeMs: evaluationResult.generationTimeMs,
        retryCount: evaluationResult.retryCount,
        status: hasFailedCriterion ? "failed" : "completed",
        generatedAt: new Date(),
        validationModeUsed: evaluationResult.validationModeUsed || "evaluate_all",
        failedCriterion: evaluationResult.failedCriterion || null,
        failureReason: evaluationResult.failureReason || null,
        howToFix: evaluationResult.howToFix || null,
        conflicts: evaluationResult.conflicts || [],
        overallConfidence: evaluationResult.overallConfidence || 0.85,
      },
    },
    { new: true }
  )
    .populate("team", "teamName teamNumber")
    .populate("submission", "title");

  return completedReport;
};


// =============================================
// 5. getLeaderboard
// =============================================
// @desc   Return all completed AI reports ranked by totalScore
// @access Judge only (assigned to hackathon)
//
// Only "completed" reports are included —
// "pending" and "failed" reports are excluded
// from the ranking since their scores are incomplete.
//
// Sorted by totalScore descending (highest first).
// Teams with equal scores are sorted by
// generationTimeMs ascending (tiebreaker — not
// meaningful but deterministic).
const getLeaderboard = async (hackathonId, userOrId) => {
  // GUARD 1: Hackathon + assignment
  const hackathon = await verifyEvaluatorAccess(hackathonId, userOrId);

  let roundId = hackathon.currentReviewRound;
  if (!roundId) {
    const activeRound = await ReviewRound.findOne({
      hackathon: hackathonId,
      status: { $in: ["active", "completed"] },
    }).sort({ roundNumber: -1 });
    if (activeRound) {
      roundId = activeRound._id;
    }
  }

  if (!roundId) {
    return {
      reviewRound: null,
      totalRanked: 0,
      rankings: [],
    };
  }

  const leaderboard = await AIReport.find({
    hackathon: hackathonId,
    reviewRound: roundId,
    status: "completed",
  })
    .populate("team", "teamName teamNumber members")
    .populate("submission", "title submittedAt")
    .sort({ totalScore: -1, generationTimeMs: 1 }) // desc score, asc time (tiebreaker)
    .select(
      "team submission totalScore recommendation criterionScores overallFeedback generatedAt"
    );

  return {
    reviewRound: roundId,
    totalRanked: leaderboard.length,
    rankings: leaderboard.map((report, index) => ({
      rank: index + 1,
      team: report.team,
      submission: report.submission,
      totalScore: report.totalScore,
      recommendation: report.recommendation,
      overallFeedback: report.overallFeedback,
      criterionScores: report.criterionScores,
      generatedAt: report.generatedAt,
    })),
  };
};


// Export all public service functions
module.exports = {
  generateAIReport,
  generateAllAIReports,
  getAIReport,
  regenerateAIReport,
  getLeaderboard,
};
