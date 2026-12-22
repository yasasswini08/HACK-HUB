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
const EvaluationJob = require("../models/EvaluationJob");
const Registration = require("../models/Registration");
const ProblemStatement = require("../models/ProblemStatement");
const EvaluationException = require("../models/EvaluationException");
const QualificationPreview = require("../models/QualificationPreview");
const ModelVersion = require("../models/ModelVersion");
const repositoryProvider = require("./repositoryProvider");
const pythonAiClient = require("./pythonAiClient");
const { round1ExtractionLimiter } = require("../utils/asyncConcurrencyLimiter");

const MAX_EVAL_FILE_BYTES = 20 * 1024 * 1024; // 20 MB hard cap matching upload & Tigris policy
const MAX_PPTX_SLIDES = (() => {
  const parsed = Number(process.env.MAX_PPTX_SLIDES);
  return Number.isFinite(parsed) && parsed >= 1 && parsed <= 200 ? Math.floor(parsed) : 30;
})();

const hasStructuredPptxSlides = (extraction) => {
  const slides = extraction?.slides;
  if (!Array.isArray(slides) || slides.length === 0) return false;
  const pageCount = Number(extraction.pageCount || 0);
  if (pageCount > 0 && slides.length !== Math.min(pageCount, MAX_PPTX_SLIDES)) {
    return false;
  }
  return slides.every(
    (s) =>
      s &&
      typeof s === "object" &&
      typeof s.slideNumber === "number" &&
      s.slideNumber >= 1 &&
      typeof s.hasDiagrams === "boolean" &&
      typeof s.visualDescription === "string" &&
      typeof s.speakerNotes === "string" &&
      Array.isArray(s.tables) &&
      Array.isArray(s.headings) &&
      typeof s.imageCount === "number" &&
      typeof s.chartCount === "number"
  );
};

/**
 * Determines whether upload-time (or prior doc-intel) extracted text can be safely
 * reused without re-downloading and base64-encoding the original presentation binary.
 */
const hasReusableExtractedText = (presFile, options = {}) => {
  if (!presFile || options?.forceReextract === true) return false;
  const extraction = presFile.extraction;
  if (!extraction || typeof extraction !== "object") return false;
  if (Array.isArray(extraction.errors) && extraction.errors.length > 0) return false;

  const status = String(extraction.status || "").toLowerCase().trim();
  const text = typeof extraction.extractedText === "string" ? extraction.extractedText.trim() : "";
  const fileType = String(presFile.fileType || "").toLowerCase().trim();
  const warnings = Array.isArray(extraction.warnings) ? extraction.warnings : [];

  if (fileType === "pptx") {
    if (status !== "completed" || text.length <= 20) return false;
    if (!hasStructuredPptxSlides(extraction)) return false;
    // Mixed PPTX decks with image/diagram slides on sparse text must go through Python selective OCR
    if (String(extraction.extractorSource || "") !== "python_doc_intel") {
      if (extraction.ocrRequired === true) return false;
      if (Array.isArray(extraction.pagesRequiringOcr) && extraction.pagesRequiringOcr.length > 0) return false;
      if (
        Array.isArray(extraction.slides) &&
        extraction.slides.some((s) => Number(s?.imageCount || 0) > 0 && String(s?.text || "").trim().length < 150)
      ) {
        return false;
      }
    }
    return true;
  }

  if (fileType === "pdf") {
    if (status !== "completed") return false;
    if (extraction.ocrRequired === true) return false;
    const hasPartialWarning = warnings.some((w) =>
      /partial|scanned|ocr|minimal selectable|basic server/i.test(String(w || ""))
    );
    if (hasPartialWarning) return false;

    // Upload-time Node basic PDF regex scan must NEVER bypass Python pypdf/OCR merely for >20 chars
    const source = String(extraction.extractorSource || "").trim();
    if (source === "python_doc_intel") {
      return text.length > 20;
    }
    if (source === "node_basic_pdf") {
      return false;
    }
    const pages = Math.max(1, Number(extraction.pageCount || 1));
    const slidesOk =
      Array.isArray(extraction.slides) &&
      extraction.slides.length >= Math.min(pages, 50) &&
      extraction.slides.every((s) => s && typeof s.slideNumber === "number");
    return slidesOk && text.length >= Math.max(200, Math.min(pages, 5) * 80);
  }

  if (fileType === "ppt") {
    return (status === "completed" || status === "partial") && text.length > 30;
  }
  return status === "completed" && text.length > 20;
};

/**
 * Validates and encodes a presentation binary for Python AI extraction.
 * Returns { b64Field, errorStatus, errorMessage, reusedText } without retaining buffers.
 */
const preparePresentationPayloadBytes = async ({
  hackathonId,
  teamId,
  presFile,
  options = {},
}) => {
  const fileType = String(presFile?.fileType || "").toLowerCase().trim();
  if (!presFile || !(presFile.storageKey || presFile.storedName)) {
    return { b64Field: {}, errorStatus: "", errorMessage: "", reusedText: false };
  }

  if (hasReusableExtractedText(presFile, options)) {
    return { b64Field: {}, errorStatus: "", errorMessage: "", reusedText: true };
  }

  if (options?.skipPresentationBinaryRead === true) {
    const status = String(presFile?.extraction?.status || "").toLowerCase().trim();
    if (status === "failed") {
      const firstErr =
        Array.isArray(presFile?.extraction?.errors) && presFile.extraction.errors.length > 0
          ? presFile.extraction.errors[0]
          : options?.retryExtractionErrorMessage || "Presentation extraction failed.";
      return {
        b64Field: {},
        errorStatus: "failed",
        errorMessage: firstErr,
        reusedText: false,
      };
    }
    const extractedText =
      typeof presFile?.extraction?.extractedText === "string"
        ? presFile.extraction.extractedText
        : "";
    if (extractedText.trim().length > 0) {
      return { b64Field: {}, errorStatus: "", errorMessage: "", reusedText: true };
    }
    return {
      b64Field: {},
      errorStatus: status || "failed",
      errorMessage:
        options?.retryExtractionErrorMessage ||
        "Presentation binary read skipped after prior extraction attempt.",
      reusedText: false,
    };
  }

  const declaredSize = Number(presFile.sizeBytes || 0);
  if (Number.isFinite(declaredSize) && declaredSize > MAX_EVAL_FILE_BYTES) {
    return {
      b64Field: {},
      errorStatus: "failed",
      errorMessage: `Presentation file (${declaredSize} bytes) exceeds the 20 MB AI evaluation limit.`,
      reusedText: false,
    };
  }

  let buf = null;
  try {
    const { readSubmissionFileBuffer } = require("../utils/submissionFileStorage");
    buf = await readSubmissionFileBuffer(String(hackathonId), String(teamId), presFile, null, {
      maxBytes: MAX_EVAL_FILE_BYTES,
    });
    if (!buf || buf.length === 0) {
      return {
        b64Field: {},
        errorStatus: "failed",
        errorMessage: "Stored presentation file content is missing or empty (0 bytes).",
        reusedText: false,
      };
    }
    if (buf.length > MAX_EVAL_FILE_BYTES) {
      return {
        b64Field: {},
        errorStatus: "failed",
        errorCategory: "file_validation_failure",
        errorMessage: `Presentation file (${buf.length} bytes) exceeds the 20 MB AI evaluation limit.`,
        reusedText: false,
      };
    }
    if (declaredSize > 0 && Math.abs(buf.length - declaredSize) > Math.max(1024, declaredSize * 0.02)) {
      buf = null;
      return {
        b64Field: {},
        errorStatus: "failed",
        errorCategory: "storage_failure",
        errorMessage: `Object storage returned an incomplete or mismatched file size (expected ${declaredSize} bytes).`,
        reusedText: false,
      };
    }
    if (fileType === "pptx" || fileType === "pdf" || fileType === "ppt") {
      const headAscii = buf.subarray(0, Math.min(256, buf.length)).toString("latin1").trimStart().toLowerCase();
      if (headAscii.startsWith("<!doctype html") || headAscii.startsWith("<html") || headAscii.startsWith("<?xml version=\"1.0\"?><error") || (headAscii.startsWith("{\"error") && buf.length < 4096)) {
        buf = null;
        return {
          b64Field: {},
          errorStatus: "failed",
          errorCategory: "storage_failure",
          errorMessage: "Object storage returned an HTML/error response instead of the presentation document.",
          reusedText: false,
        };
      }
    }
    const b64 = buf.toString("base64");
    buf = null;
    if (fileType === "pptx") return { b64Field: { pptx_bytes_b64: b64 }, errorStatus: "", errorCategory: "", errorMessage: "", reusedText: false };
    if (fileType === "pdf") return { b64Field: { pdf_bytes_b64: b64 }, errorStatus: "", errorCategory: "", errorMessage: "", reusedText: false };
    if (fileType === "ppt") return { b64Field: { ppt_bytes_b64: b64 }, errorStatus: "", errorCategory: "", errorMessage: "", reusedText: false };
    return { b64Field: {}, errorStatus: "", errorCategory: "", errorMessage: "", reusedText: false };
  } catch (fileReadErr) {
    buf = null;
    console.warn(`[aiEvaluationService] Presentation file read note: ${fileReadErr.message}`);
    const isOversized = fileReadErr.code === "FILE_TOO_LARGE" || fileReadErr.statusCode === 413;
    const errCode = String(fileReadErr.code || "").toUpperCase();
    const isStorageError =
      errCode.startsWith("STORAGE_") ||
      errCode === "OBJECT_NOT_FOUND" ||
      errCode === "ENOENT" ||
      [403, 404, 502, 503, 504].includes(Number(fileReadErr.statusCode || 0));
    const storageHint =
      errCode === "STORAGE_AUTH_ERROR"
        ? "Object storage authorization failed while retrieving the presentation."
        : errCode === "OBJECT_NOT_FOUND" || Number(fileReadErr.statusCode) === 404
        ? "Presentation object was not found in storage."
        : `Object storage retrieval failed: ${fileReadErr.message}`;
    return {
      b64Field: {},
      errorStatus: "failed",
      errorCategory: isOversized ? "file_validation_failure" : isStorageError ? "storage_failure" : "file_validation_failure",
      errorMessage: isOversized
        ? "Presentation file exceeds the 20 MB AI evaluation limit."
        : isStorageError
        ? storageHint
        : `Presentation file could not be read: ${fileReadErr.message}`,
      reusedText: false,
    };
  }
};

const syncEvaluationExceptions = async ({
  hackathonId,
  roundId,
  teamId,
  submissionId,
  aiReportId,
  exceptionFlags = [],
  agentOutputs = [],
  reasonSuffix = "",
}) => {
  try {
    const activeFlags = Array.isArray(exceptionFlags)
      ? Array.from(new Set(exceptionFlags.filter(Boolean).map(String)))
      : [];

    // Auto-resolve stale open/retrying exceptions that no longer apply after successful retry/re-eval
    const _mongoose = require("mongoose");
    const canUpdateExceptions =
      typeof EvaluationException.updateMany === "function" &&
      (EvaluationException.db?.readyState === 1 ||
        _mongoose.connection?.readyState === 1 ||
        EvaluationException.updateMany !== _mongoose.Model.updateMany);
    if (canUpdateExceptions) {
      await EvaluationException.updateMany(
        {
          hackathon: hackathonId,
          reviewRound: roundId,
          team: teamId,
          status: { $in: ["open", "retrying"] },
          ...(activeFlags.length > 0 ? { exceptionType: { $nin: activeFlags } } : {}),
        },
        {
          $set: {
            status: "resolved",
            resolvedAt: new Date(),
            resolutionNotes: "Automatically resolved after subsequent extraction/evaluation run.",
          },
          $push: {
            processingHistory: {
              event: "auto_resolved",
              details: "Cleared automatically after subsequent evaluation run.",
              timestamp: new Date(),
            },
          },
        }
      ).catch(() => {});
    }

    if (activeFlags.length === 0) return [];
    const created = [];
    for (const flag of activeFlags) {
      const validTypes = [
        "extraction_failure",
        "extraction_failed",
        "archive_entry_limit_exceeded",
        "archive_decompressed_size_exceeded",
        "archive_entry_size_exceeded",
        "archive_compression_ratio_exceeded",
        "archive_path_traversal",
        "corrupted_archive",
        "encrypted_archive",
        "unsupported_presentation",
        "unsupported_file",
        "unsupported_ocr",
        "ocr_disabled",
        "ocr_partial",
        "ocr_failed",
        "ocr_timeout",
        "ocr_rate_limited",
        "storage_error",
        "missing_information",
        "missing_problem_statement",
        "missing_rubric",
        "agent_disagreement",
        "invalid_output",
        "suspected_duplicate",
        "low_evidence_coverage",
        "low_confidence",
        "ai_service_failure",
        "github_repo_missing",
        "github_repo_unreachable",
        "github_repo_private_unauthorized",
        "github_commit_missing",
        "execution_build_failed",
        "execution_runtime_crashed",
        "execution_timed_out",
        "partial_evaluation_unverified_execution",
      ];
      const exceptionType = validTypes.includes(flag) ? flag : "invalid_output";
      const severity =
        [
          "extraction_failure",
          "extraction_failed",
          "archive_entry_limit_exceeded",
          "archive_decompressed_size_exceeded",
          "archive_entry_size_exceeded",
          "archive_compression_ratio_exceeded",
          "archive_path_traversal",
          "corrupted_archive",
          "encrypted_archive",
          "unsupported_presentation",
          "unsupported_ocr",
          "ocr_disabled",
          "ocr_failed",
          "ocr_timeout",
          "ocr_rate_limited",
          "storage_error",
          "ai_service_failure",
          "invalid_output",
          "missing_problem_statement",
          "missing_rubric",
          "execution_build_failed",
          "execution_runtime_crashed",
          "github_repo_private_unauthorized",
        ].includes(exceptionType)
          ? "high"
          : [
              "ocr_partial",
              "agent_disagreement",
              "suspected_duplicate",
              "github_repo_missing",
              "github_repo_unreachable",
              "github_commit_missing",
              "execution_timed_out",
              "partial_evaluation_unverified_execution",
            ].includes(exceptionType)
            ? "medium"
            : "low";
      const existing = await EvaluationException.findOne({
        reviewRound: roundId,
        team: teamId,
        exceptionType,
        status: { $in: ["open", "retrying"] },
      });
      if (existing) {
        existing.aiReport = aiReportId || existing.aiReport;
        existing.submission = submissionId || existing.submission;
        existing.agentOutputsSnapshot = agentOutputs;
        existing.status = "open";
        existing.processingHistory.push({
          event: "retriggered",
          details: reasonSuffix || `Flag '${exceptionType}' persisted after evaluation run.`,
          timestamp: new Date(),
        });
        await existing.save();
        created.push(existing);
      } else {
        const doc = await EvaluationException.create({
          hackathon: hackathonId,
          reviewRound: roundId,
          team: teamId,
          submission: submissionId,
          aiReport: aiReportId || null,
          exceptionType,
          severity,
          reason: reasonSuffix || `Automatic evaluation flagged '${exceptionType.replace(/_/g, " ")}' for Organizer review.`,
          agentOutputsSnapshot: agentOutputs,
          processingHistory: [
            {
              event: "flagged",
              details: reasonSuffix || `Flagged during Round 1 AI evaluation (${exceptionType}).`,
              timestamp: new Date(),
            },
          ],
          status: "open",
        });
        created.push(doc);
      }
    }
    return created;
  } catch (err) {
    console.warn(`[aiEvaluationService] syncEvaluationExceptions note: ${err.message}`);
    return [];
  }
};

const markQualificationPreviewsStale = async (hackathonId, roundId, reason = "AI evaluation scores updated") => {
  try {
    await QualificationPreview.updateMany(
      { hackathon: hackathonId, reviewRound: roundId, isStale: false },
      { $set: { isStale: true, staleReason: reason } }
    );
  } catch (err) {
    console.warn(`[aiEvaluationService] markQualificationPreviewsStale note: ${err.message}`);
  }
};

const resolveUpstreamErrorStatus = (err, fallbackStatus = 502) => {
  const code = Number(err?.statusCode || err?.status || 0);
  if (Number.isInteger(code) && code >= 400 && code < 600) {
    return code;
  }
  if (err?.code === "ETIMEDOUT") return 504;
  return fallbackStatus;
};

/**
 * Shared failure handler ensuring:
 * 1. Upstream HTTP statuses (413, 429, 502, 503, 504, etc.) are preserved.
 * 2. syncEvaluationExceptions and markQualificationPreviewsStale always run on failure.
 * 3. Existing completed/partial AIReport is preserved untouched when preservePriorReport is true.
 */
const handleAIReportFailure = async ({
  error,
  messagePrefix = "AI evaluation failed",
  fallbackStatus = 502,
  evalJob = null,
  report = null,
  preservePriorReport = false,
  hackathonId,
  roundId,
  teamId,
  teamName = "",
  submissionId,
  exceptionFlags = null,
  clearTotalScore = false,
}) => {
  const finalStatusCode = resolveUpstreamErrorStatus(error, fallbackStatus);
  const errMsg = error?.message || "Unknown AI evaluation failure.";
  const flags = Array.isArray(exceptionFlags) && exceptionFlags.length > 0
    ? exceptionFlags
    : [error?.exceptionType || "ai_service_failure"];

  const outErr = new Error(messagePrefix ? `${messagePrefix}: ${errMsg}` : errMsg);
  outErr.statusCode = finalStatusCode;
  if (error?.code) outErr.code = error.code;
  if (error?.exceptionType) outErr.exceptionType = error.exceptionType;

  if (evalJob) {
    try { await evalJob.markFailed(outErr); } catch (_) {}
  }

  if (report?._id && !preservePriorReport) {
    const updatePatch = {
      status: "failed",
      recommendation: "needs_manual_review",
      exceptionFlags: flags,
      failureReason: outErr.message,
    };
    if (clearTotalScore) updatePatch.totalScore = null;
    await AIReport.findByIdAndUpdate(report._id, updatePatch).catch(() => {});
  }

  await syncEvaluationExceptions({
    hackathonId,
    roundId,
    teamId,
    submissionId,
    aiReportId: report?._id || null,
    exceptionFlags: flags,
    reasonSuffix: errMsg,
  });
  await markQualificationPreviewsStale(
    hackathonId,
    roundId,
    `Evaluation failure recorded for team ${teamName || teamId}`
  );

  throw outErr;
};

const normalizeRecommendation = (rec) => {
  if (!rec || typeof rec !== "string") return "needs_manual_review";
  const lower = rec.toLowerCase().trim();
  if (lower === "advance" || lower === "pass") return "advance";
  if (lower === "eliminate" || lower === "reject" || lower === "fail" || lower === "at_risk") return "eliminate";
  if (lower === "hold" || lower === "needs_improvement" || lower === "consider") return "hold";
  if (lower === "partial_review" || lower === "partial") return "partial_review";
  if (lower === "needs_manual_review" || lower === "manual_review" || lower === "review") return "needs_manual_review";
  return "needs_manual_review";
};

const normalizeConfidence = (val, defaultVal = 0.85) => {
  if (typeof val === "number" && !isNaN(val)) {
    return Math.max(0, Math.min(1, val));
  }
  return defaultVal;
};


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
  const t0 = Date.now();

  try {
    const isHealthy = await pythonAiClient.checkPythonAiHealth();
    if (isHealthy) {
      const generationTimeMs = Date.now() - t0;
      return {
        success: true,
        provider: "HackHub Python Evaluation Agent",
        modelName: "autonomous-eval-v1",
        providerResponseId: `pyai-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        score: 0, // Score is computed per-criterion in runEvaluationForTeam via autonomous agent
        feedback: `[AI Evaluation Agent] Evaluated using evidence-first static analysis and sandbox verification.`,
        confidence: 0.88,
        generationTimeMs,
      };
    }
  } catch (err) {
    console.warn("Python AI Service unavailable:", err.message);
  }

  // ──────────────────────────────────────────────
  // STRICT ERROR STATE — Python service unavailable
  // Under platform integrity rules, NO arbitrary or fabricated
  // fallback scores (50% or 75%) are assigned.
  // ──────────────────────────────────────────────
  const generationTimeMs = Date.now() - t0;
  return {
    success: false,
    provider: "Python AI Service (Unavailable)",
    modelName: "unavailable",
    providerResponseId: "",
    score: 0,
    feedback: `[EVALUATION BLOCKED] The Python Evaluation Agent is unreachable. In accordance with platform integrity policies, no arbitrary or fabricated fallback scores have been assigned. Manual judge review is required.`,
    confidence: 0.0,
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
// for the hackathon (via hackathon.currentReviewRound or options).
// Returns the populated ReviewRound document.
//
// AI evaluation can only run during an active round —
// this enforces that invariant in one place.
//
// If options.roundId or options.roundNumber is specified, resolves that round.
// Otherwise falls back to currentReviewRound or active round or round 1.
const verifyActiveReviewRound = async (hackathon, options = {}) => {
  let roundId = options.roundId || null;

  if (!roundId && options.roundNumber) {
    const roundByNum = await ReviewRound.findOne({
      hackathon: hackathon._id,
      roundNumber: Number(options.roundNumber),
    });
    if (roundByNum) roundId = roundByNum._id;
  }

  if (!roundId) {
    roundId = hackathon.currentReviewRound;
  }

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

  if (!reviewRound || String(reviewRound.hackathon) !== String(hackathon._id)) {
    const err = new Error("Review round not found for this hackathon.");
    err.statusCode = 404;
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
const runEvaluationForTeam = async (team, submission, reviewRound, options = {}) => {
  const startTime = Date.now();

  // 1. Resolve Exact Team Assigned Problem Statement
  let problemStatement = null;
  let missingAssignedProblem = false;
  let hasProblemPool = false;
  try {
    const hackathonDoc = await Hackathon.findById(reviewRound.hackathon);
    const canQueryProblemModel =
      mongoose.connection.readyState === 1 || ProblemStatement.exists !== mongoose.Model.exists;
    const poolExists = canQueryProblemModel
      ? await ProblemStatement.exists({ hackathons: reviewRound.hackathon, status: "active" })
      : null;
    hasProblemPool = Boolean(
      poolExists ||
      hackathonDoc?.problemAllocationStatus === "confirmed" ||
      (Array.isArray(hackathonDoc?.problemStatements) && hackathonDoc.problemStatements.length > 0)
    );

    if (team.assignedProblem) {
      if (typeof team.assignedProblem === "object" && team.assignedProblem.title) {
        problemStatement = team.assignedProblem;
      } else if (mongoose.connection.readyState === 1 || ProblemStatement.findById !== mongoose.Model.findById) {
        problemStatement = await ProblemStatement.findById(team.assignedProblem);
      }
    }

    if (!problemStatement) {
      if (hasProblemPool) {
        // Never substitute a wrong/arbitrary problem when this hackathon allocates problem statements per team
        missingAssignedProblem = true;
      } else if (hackathonDoc?.problemStatement) {
        problemStatement = {
          title: hackathonDoc.name || hackathonDoc.title || "Hackathon Challenge",
          description: hackathonDoc.problemStatement,
          domain: hackathonDoc.hackathonType || "general",
        };
      }
    }
  } catch (probErr) {
    console.warn(`[aiEvaluationService] Could not resolve problem statement: ${probErr.message}`);
  }

  // 2. Resolve Round-Specific Repository Metadata, Files & Freeze Target Git Commit SHA
  const roundSub = (submission.roundSubmissions || []).find(
    (r) => Number(r.roundNumber) === Number(reviewRound.roundNumber) || String(r.round) === String(reviewRound._id)
  );
  const resolvedGithubLink = String(
    roundSub?.githubLink ||
      (Number(reviewRound.roundNumber || 1) === 1 || !submission.roundSubmissions?.length ? submission.githubLink : "") ||
      ""
  ).trim();
  const resolvedBranch = String(roundSub?.branch || "").trim();
  let targetCommitSha = String(roundSub?.commitSha || "").trim();
  let repoFiles = [];
  if (resolvedGithubLink && Number(reviewRound.roundNumber || 1) === 1) {
    try {
      const parsed = repositoryProvider.parseGithubUrl(resolvedGithubLink);
      if (parsed) {
        const meta = await repositoryProvider.fetchRepositoryMetadata(resolvedGithubLink);
        if (meta && meta.latestCommitSha) {
          targetCommitSha = meta.latestCommitSha;
        }
        const files = await repositoryProvider.fetchRepositorySourceFiles(meta.owner, meta.repo, meta.latestCommitSha || "main");
        if (Array.isArray(files) && files.length > 0) {
          repoFiles = files.map((f) => ({ path: f.path, content: f.content }));
        }
      }
    } catch (repoErr) {
      console.warn(`[aiEvaluationService] Repository source retrieval note: ${repoErr.message}`);
    }
  }

  // 3. Attempt Multi-Agent AI Evaluation (new pipeline)
  // Falls back to legacy Autonomous AI Evaluation if multi-agent is unavailable
  let criteriaPayload = (Array.isArray(reviewRound?.evaluationCriteria) ? reviewRound.evaluationCriteria : []).map((c) => ({
    key: c.key || (c.criterion ? c.criterion.toLowerCase().replace(/[^a-z0-9]+/g, "_") : (c.name ? c.name.toLowerCase().replace(/[^a-z0-9]+/g, "_") : "criterion")),
    name: c.criterion || c.name || "Criterion",
    description: c.description || "",
    maxScore: c.weight || c.maxScore || 20,
    passingScore: c.passingScore || 0,
    mandatory: c.mandatory || false,
  }));
  try {
    let evaluationType = "fullstack";
    const roundTitleLower = (reviewRound.title || "").toLowerCase();
    if (reviewRound.roundNumber === 1 || reviewRound.roundType === "preliminary") {
      evaluationType = "idea";
    } else if (roundTitleLower.includes("prototype") || roundTitleLower.includes("frontend")) {
      evaluationType = "prototype";
    } else if (roundTitleLower.includes("model") || roundTitleLower.includes("validation")) {
      evaluationType = "model";
    }

    // Determine hackathon type and delivery mode for agent routing
    const Hackathon = require("../models/Hackathon");
    const hackathonDoc = await Hackathon.findById(reviewRound.hackathon);
    const hackathonType = hackathonDoc?.hackathonType || "full_stack";
    const deliveryMode = reviewRound.roundMode || hackathonDoc?.deliveryMode || "online";

    const roundSub = (submission.roundSubmissions || []).find(
      (r) => r.roundNumber === reviewRound.roundNumber || String(r.round) === String(reviewRound._id)
    );

    const activePresFile =
      roundSub?.presentationFile?.storageKey || roundSub?.presentationFile?.storedName
        ? roundSub.presentationFile
        : submission.presentationFile;

    let presentationExtractedText =
      typeof activePresFile?.extraction?.extractedText === "string"
        ? activePresFile.extraction.extractedText
        : "";
    let presentationFormat = activePresFile?.fileType || "";
    let presentationExtractionStatus = activePresFile?.extraction?.status || "";
    const ocrStRaw = String(activePresFile?.extraction?.ocrStatus || "").toLowerCase().trim();
    if (["ocr_timeout", "ocr_rate_limited", "ocr_failed", "ocr_disabled", "unsupported_language"].includes(ocrStRaw)) {
      presentationExtractionStatus = ocrStRaw;
    }
    let presentationExtractionErrors = Array.isArray(activePresFile?.extraction?.errors)
      ? [...activePresFile.extraction.errors]
      : [];

    // Avoid duplicating presentationExtractedText across description, readmeContent, and presentationExtractedText.
    // Only include presentationExtractedText once as its dedicated field when a presentation format is present.
    const rawDescription = submission.description || "";
    const rawReadme = submission.readmeContent || "";
    const hasDeckFormat = ["pptx", "ppt", "pdf"].includes(String(presentationFormat || "").toLowerCase());
    const submissionPayload = {
      title: submission.title,
      description:
        !hasDeckFormat && presentationExtractedText
          ? [rawDescription, presentationExtractedText].filter(Boolean).join("\n\n")
          : rawDescription,
      githubLink: submission.githubLink || "",
      demoLink: submission.demoLink || "",
      presentationLink: submission.presentationLink || "",
      videoLink: submission.videoLink || "",
      readmeContent: rawReadme,
      files: repoFiles,
      problemStatementText: roundSub?.problemStatementText || submission.problemStatementText || "",
      proposedSolution: roundSub?.proposedSolution || submission.proposedSolution || "",
      coreInnovation: roundSub?.coreInnovation || submission.coreInnovation || "",
      expectedImpact: roundSub?.expectedImpact || submission.expectedImpact || "",
      implementationApproach: roundSub?.implementationApproach || submission.implementationApproach || "",
      techStack: roundSub?.techStack || submission.techStack || [],
      modelDetails: roundSub?.modelDetails || submission.modelDetails || "",
      pitchDeckUrl: roundSub?.pitchDeckUrl || submission.pitchDeckUrl || submission.presentationLink || "",
      ideaDocumentUrl: roundSub?.ideaDocumentUrl || submission.ideaDocumentUrl || "",
      architectureDocumentUrl: roundSub?.architectureDocumentUrl || submission.architectureDocumentUrl || "",
      presentationFormat,
      presentationExtractedText,
      ...((hasReusableExtractedText(activePresFile, options) ||
        (options?.skipPresentationBinaryRead === true &&
          String(activePresFile?.extraction?.status || "").toLowerCase() !== "failed")) &&
      Array.isArray(activePresFile?.extraction?.slides) &&
      activePresFile.extraction.slides.length > 0
        ? {
            presentationSlides: activePresFile.extraction.slides,
            presentationPageCount: Number(activePresFile.extraction.pageCount || activePresFile.extraction.slides.length) || undefined,
            presentationNotesIncluded: Boolean(activePresFile.extraction.notesIncluded),
            presentationOcrRequired: Boolean(activePresFile.extraction.ocrRequired),
            presentationOcrStatus: activePresFile.extraction.ocrStatus || "",
            presentationPagesRequiringOcr: Array.isArray(activePresFile.extraction.pagesRequiringOcr)
              ? activePresFile.extraction.pagesRequiringOcr
              : [],
            presentationPagesProcessedWithOcr: Array.isArray(activePresFile.extraction.pagesProcessedWithOcr)
              ? activePresFile.extraction.pagesProcessedWithOcr
              : [],
            presentationPagesFailedOcr: Array.isArray(activePresFile.extraction.pagesFailedOcr)
              ? activePresFile.extraction.pagesFailedOcr
              : [],
            presentationMissingSections: Array.isArray(activePresFile.extraction.missingSections)
              ? activePresFile.extraction.missingSections
              : [],
          }
        : {}),
      presentationFileName: activePresFile?.originalName || "",
      presentationExtractionStatus,
      presentationExtractionErrors,
    };

    // Resolve evaluation criteria: for Round 1 Idea Evaluation strictly preserve organizer-configured round rubric first
    const roundCriteriaList = Array.isArray(reviewRound.evaluationCriteria) ? reviewRound.evaluationCriteria : [];
    const problemCriteriaList =
      problemStatement && Array.isArray(problemStatement.evaluationCriteria)
        ? problemStatement.evaluationCriteria
        : [];
    const rawCriteria =
      evaluationType === "idea"
        ? roundCriteriaList.length > 0
          ? roundCriteriaList
          : problemCriteriaList
        : problemCriteriaList.length > 0
          ? problemCriteriaList
          : roundCriteriaList;

    criteriaPayload = rawCriteria.map((c) => ({
      key: c.key || (c.criterion ? c.criterion.toLowerCase().replace(/[^a-z0-9]+/g, "_") : (c.name ? c.name.toLowerCase().replace(/[^a-z0-9]+/g, "_") : "criterion")),
      name: c.criterion || c.name || "Criterion",
      description: c.description || "",
      maxScore: c.weight || c.maxScore || 20,
      passingScore: c.passingScore || 0,
      mandatory: c.mandatory || false,
    }));

    const problemPayload = problemStatement ? {
      _id: String(problemStatement._id || ""),
      code: problemStatement.code || "",
      title: problemStatement.title,
      summary: problemStatement.summary || "",
      description: problemStatement.description || "",
      motivation: problemStatement.motivation || "",
      domain: problemStatement.domain || "general",
      category: problemStatement.category || "",
      difficulty: problemStatement.difficulty || "",
      targetAudience: problemStatement.targetAudience || "",
      objectives: Array.isArray(problemStatement.objectives) ? problemStatement.objectives : [],
      functionalRequirements: Array.isArray(problemStatement.functionalRequirements) ? problemStatement.functionalRequirements : [],
      constraints: problemStatement.constraints || "",
      expectedOutcome: problemStatement.expectedOutcome || "",
      acceptanceCriteria: Array.isArray(problemStatement.acceptanceCriteria) ? problemStatement.acceptanceCriteria : [],
      requiredSkills: Array.isArray(problemStatement.requiredSkills) ? problemStatement.requiredSkills : [],
      recommendedTechnologies: Array.isArray(problemStatement.recommendedTechnologies) ? problemStatement.recommendedTechnologies : [],
      tags: Array.isArray(problemStatement.tags) ? problemStatement.tags : [],
      evaluationCriteria: Array.isArray(problemStatement.evaluationCriteria) ? problemStatement.evaluationCriteria : [],
      roundProblemRequirements: Array.isArray(reviewRound?.problemRequirements) ? reviewRound.problemRequirements : [],
      version: problemStatement.updatedAt ? new Date(problemStatement.updatedAt).toISOString() : String(problemStatement.version || ""),
    } : !missingAssignedProblem && ((Array.isArray(reviewRound?.problemRequirements) && reviewRound.problemRequirements.length > 0) || reviewRound?.problemStatement) ? {
      _id: "",
      code: "ROUND-PS",
      title: reviewRound.title || "Hackathon Round Problem",
      summary: "",
      description: reviewRound.problemStatement || "",
      motivation: "",
      domain: reviewRound.evaluationDomain || "general",
      category: "",
      difficulty: "",
      targetAudience: "",
      objectives: [],
      functionalRequirements: [],
      constraints: "",
      expectedOutcome: "",
      acceptanceCriteria: [],
      requiredSkills: [],
      recommendedTechnologies: [],
      tags: [],
      evaluationCriteria: [],
      roundProblemRequirements: Array.isArray(reviewRound.problemRequirements) ? reviewRound.problemRequirements : [],
      version: reviewRound.updatedAt ? new Date(reviewRound.updatedAt).toISOString() : "",
    } : null;

    // ── Round 1 Specialized 7-Agent Idea Evaluation Pipeline ──
    if (evaluationType === "idea") {
      try {
        const deployedModel = await ModelVersion.findOne({
          deploymentStatus: "deployed",
          $or: [{ hackathon: reviewRound.hackathon }, { hackathon: null }],
        }).sort({ hackathon: -1, deployedAt: -1 });

        const resolvedDomain = reviewRound.evaluationDomain || problemStatement?.domain || "Full-stack Development";
        const resolvedScale =
          typeof reviewRound.scoringScale === "number"
            ? reviewRound.scoringScale
            : Number(reviewRound.scoringScale?.max || 10);
        const r1CriteriaPayload = rawCriteria.map((c) => {
          const rawWeight = c.weight !== undefined && c.weight !== null ? Number(c.weight) : Number(c.maxScore ?? 20);
          const rawMaxScore = c.maxScore !== undefined && c.maxScore !== null ? Number(c.maxScore) : rawWeight;
          const rawPassing = Number(c.passingScore ?? 0);
          // Convert legacy [0, maxScore] mandatory passing thresholds onto [0, scoringScale] cleanly
          const normalizedPassing =
            rawPassing > resolvedScale && rawMaxScore > resolvedScale && rawMaxScore > 0
              ? Math.round((rawPassing / rawMaxScore) * resolvedScale * 100) / 100
              : rawPassing;
          return {
            key: c.key || (c.criterion ? c.criterion.toLowerCase().replace(/[^a-z0-9]+/g, "_") : (c.name ? c.name.toLowerCase().replace(/[^a-z0-9]+/g, "_") : "criterion")),
            name: c.criterion || c.name || "Criterion",
            description: c.description || "",
            aiPrompt: c.aiPrompt || "",
            weight: Number.isFinite(rawWeight) ? rawWeight : 20,
            maxScore: Number.isFinite(rawMaxScore) ? rawMaxScore : 20,
            scoringGuidance: c.scoringGuidance || "",
            evidenceExpected: c.evidenceExpected || "",
            mandatory: Boolean(c.mandatory),
            minimumQualifyingScore: normalizedPassing,
            passingScore: rawPassing,
          };
        });

        const roundSubReq = reviewRound.submissionRequirements?.toObject
          ? reviewRound.submissionRequirements.toObject()
          : reviewRound.submissionRequirements || {};
        const r1SubmissionRequirements = {
          ...roundSubReq,
          purpose: reviewRound.purpose || "",
          roundDescription: reviewRound.description || "",
        };

        const r1ExceptionRules = {
          ...(reviewRound.exceptionRules?.toObject
            ? reviewRound.exceptionRules.toObject()
            : reviewRound.exceptionRules || {}),
          requireAssignedProblem: hasProblemPool,
        };

        // Serialize Round 1 extraction + multi-agent evaluation globally (default concurrency = 1)
        // and avoid downloading/base64-encoding the presentation when upload-time text is already usable.
        let preparedErrorCategory = "";
        const r1Resp = await round1ExtractionLimiter.run(async () => {
          const r1SubmissionPayload = { ...submissionPayload };
          const prepared = await preparePresentationPayloadBytes({
            hackathonId: reviewRound.hackathon,
            teamId: team._id,
            presFile: activePresFile,
            options,
          });
          preparedErrorCategory = prepared.errorCategory || "";
          Object.assign(r1SubmissionPayload, prepared.b64Field);
          if (prepared.errorStatus && !prepared.reusedText) {
            r1SubmissionPayload.presentationExtractionStatus = prepared.errorStatus;
            if (!hasReusableExtractedText(activePresFile, options)) {
              r1SubmissionPayload.presentationExtractedText = "";
              delete r1SubmissionPayload.presentationSlides;
              delete r1SubmissionPayload.presentationPageCount;
              delete r1SubmissionPayload.presentationNotesIncluded;
            }
            if (prepared.errorMessage) {
              r1SubmissionPayload.presentationExtractionErrors = [
                ...(Array.isArray(r1SubmissionPayload.presentationExtractionErrors)
                  ? r1SubmissionPayload.presentationExtractionErrors
                  : []),
                prepared.errorMessage,
              ];
            }
          }
          try {
            return await pythonAiClient.runRound1MultiAgentEvaluation({
              hackathonId: String(reviewRound.hackathon),
              roundId: String(reviewRound._id),
              teamId: String(team._id),
              submissionId: String(submission._id),
              domain: resolvedDomain,
              scoringScale: resolvedScale,
              modelVersion: deployedModel?.modelVersion || "hackhub-round1-7req-v2.0",
              rubricVersion: reviewRound.rubricVersion || deployedModel?.rubricVersion || "rubric-v2.0",
              problemStatement: problemPayload,
              submission: r1SubmissionPayload,
              criteria: r1CriteriaPayload.length > 0 ? r1CriteriaPayload : null,
              exceptionRules: r1ExceptionRules,
              submissionRequirements: r1SubmissionRequirements,
            });
          } finally {
            delete r1SubmissionPayload.pptx_bytes_b64;
            delete r1SubmissionPayload.pdf_bytes_b64;
            delete r1SubmissionPayload.ppt_bytes_b64;
          }
        });

        if (r1Resp && r1Resp.success && r1Resp.evaluation) {
          const ev = r1Resp.evaluation;
          const docIntel = ev.documentIntelligence || {};
          const isExtractionFailure = Boolean(ev.extractionFailed);
          const isStorageFailure = preparedErrorCategory === "storage_failure";
          const extStatus = String(ev.extractionStatus || docIntel.extractionStatus || "").toLowerCase();
          const ocrStatus = String(docIntel.ocrStatus || "").toLowerCase();
          const ocrProviderName = String(docIntel.ocrProvider || "");
          const ocrModelName = String(docIntel.ocrModel || "");
          const isOcrTimeout = extStatus === "ocr_timeout" || ocrStatus === "ocr_timeout";
          const isOcrRateLimited = extStatus === "ocr_rate_limited" || ocrStatus === "ocr_rate_limited";
          const isOcrFailed = extStatus === "ocr_failed" || ocrStatus === "ocr_failed" || extStatus === "unsupported_language";
          const isOcrDisabled = extStatus === "ocr_disabled" || ocrStatus === "ocr_disabled";
          const isUnsupportedOcr = extStatus === "unsupported_ocr" || isOcrDisabled;
          const resolvedFailureCode = isStorageFailure
            ? "storage_error"
            : String(ev.failureCode || docIntel.failureCode || "") ||
              (isOcrTimeout
                ? "ocr_timeout"
                : isOcrRateLimited
                ? "ocr_rate_limited"
                : isOcrFailed
                ? "ocr_failed"
                : isUnsupportedOcr
                ? "ocr_disabled"
                : isExtractionFailure
                ? "extraction_failed"
                : "");
          const resolvedRecoverable = isStorageFailure
            ? true
            : typeof ev.recoverable === "boolean"
            ? ev.recoverable
            : typeof docIntel.recoverable === "boolean"
            ? docIntel.recoverable
            : isExtractionFailure
            ? ["ocr_timeout", "ocr_rate_limited", "ocr_failed", "ocr_disabled"].includes(resolvedFailureCode)
            : null;

          // Persist updated Python extraction / OCR metadata back onto Submission (safe guard for plain mock objects)
          const hasRealDocIntel = Boolean(
            docIntel.extractionStatus || docIntel.documentStatus || docIntel.ocrStatus || docIntel.ocrActivated
          );
          if (
            activePresFile &&
            hasRealDocIntel &&
            !isStorageFailure &&
            !preparedErrorCategory &&
            !options.retryExtractionErrorMessage
          ) {
            try {
              if (!activePresFile.extraction) activePresFile.extraction = {};
              const mappedExtractionStatus =
                isUnsupportedOcr
                  ? "unsupported_ocr"
                  : isOcrTimeout || isOcrRateLimited || isOcrFailed || docIntel.documentStatus === "failed"
                  ? "failed"
                  : docIntel.documentStatus === "partial" || ocrStatus === "ocr_partial"
                  ? "partial"
                  : "completed";
              activePresFile.extraction.status = mappedExtractionStatus;
              activePresFile.extraction.failureCode = resolvedFailureCode || "";
              activePresFile.extraction.recoverable = resolvedRecoverable;
              if (docIntel.archiveStats && typeof docIntel.archiveStats === "object") {
                activePresFile.extraction.archiveStats = docIntel.archiveStats;
              }
              if (typeof docIntel.fullText === "string" && docIntel.fullText.trim() && !isExtractionFailure) {
                activePresFile.extraction.extractedText = docIntel.fullText;
                activePresFile.extraction.extractedPreview = docIntel.fullText.slice(0, 1200);
                activePresFile.extraction.charCount = docIntel.fullText.length;
              }
              if (Array.isArray(docIntel.slides) && docIntel.slides.length > 0) {
                activePresFile.extraction.slides = docIntel.slides;
                activePresFile.extraction.pageCount = Number(
                  docIntel.metadata?.slideCount || docIntel.slides.length
                );
                activePresFile.extraction.structuredMetadata = true;
              }
              activePresFile.extraction.extractorSource = "python_doc_intel";
              activePresFile.extraction.extractionVersion = docIntel.extractionVersion || "doc-intel-v2.0";
              activePresFile.extraction.ocrRequired = Boolean(docIntel.ocrRequired || isUnsupportedOcr);
              activePresFile.extraction.ocrAttempted = Boolean(docIntel.ocrAttempted || docIntel.ocrActivated);
              if (ocrStatus) activePresFile.extraction.ocrStatus = ocrStatus;
              if (ocrProviderName) activePresFile.extraction.ocrProvider = ocrProviderName;
              if (ocrModelName) activePresFile.extraction.ocrModel = ocrModelName;
              if (Array.isArray(docIntel.pagesRequiringOcr)) {
                activePresFile.extraction.pagesRequiringOcr = docIntel.pagesRequiringOcr;
              }
              if (Array.isArray(docIntel.pagesProcessedWithOcr)) {
                activePresFile.extraction.pagesProcessedWithOcr = docIntel.pagesProcessedWithOcr;
              }
              if (Array.isArray(docIntel.pagesFailedOcr)) {
                activePresFile.extraction.pagesFailedOcr = docIntel.pagesFailedOcr;
              }
              activePresFile.extraction.ocrSummary = docIntel.ocrTokenUsage
                ? `${ocrProviderName || "ocr"}/${ocrModelName || "model"} (${docIntel.ocrTokenUsage.totalTokens || 0} tokens)`
                : "";
              activePresFile.extraction.extractionAttemptId = String(docIntel.extractionAttemptId || "");
              activePresFile.extraction.extractionDurationMs = Number(docIntel.processingDurationMs || 0) || 0;
              activePresFile.extraction.ocrTelemetry = docIntel.ocrTelemetry || null;
              activePresFile.extraction.missingSections = Array.isArray(docIntel.missingSections)
                ? docIntel.missingSections
                : [];
              activePresFile.extraction.warnings = docIntel.processingWarnings || [];
              activePresFile.extraction.errors = docIntel.processingErrors || [];
              activePresFile.extraction.processedAt = new Date();
              if (typeof submission.markModified === "function") {
                submission.markModified("presentationFile");
                submission.markModified("roundSubmissions");
              }
              if (typeof submission.save === "function") {
                await submission.save();
              }
            } catch (syncSubErr) {
              console.warn(`[aiEvaluationService] Non-fatal submission extraction sync note: ${syncSubErr.message}`);
            }
          }

          const criterionScores = (ev.criteria || []).map((cs) => ({
            key: cs.key,
            name: cs.name || cs.key,
            score: isExtractionFailure
              ? null
              : cs.weightedScore !== undefined
              ? cs.weightedScore
              : typeof cs.score === "number"
              ? cs.score
              : null,
            maxScore: cs.weight !== undefined ? cs.weight : 20,
            verified: isExtractionFailure ? false : cs.status !== "not_assessed",
            evaluationBasis: isExtractionFailure ? "not_assessed" : "",
            feedback: cs.reason || "",
            confidence: isExtractionFailure
              ? null
              : typeof cs.confidence === "number" && !isNaN(cs.confidence)
              ? normalizeConfidence(cs.confidence, 0.75)
              : null,
            evidence: Array.isArray(cs.evidence) ? cs.evidence : [],
            evidenceType: isExtractionFailure
              ? "NOT_ASSESSED"
              : Array.isArray(cs.evidence) && cs.evidence.length > 0
              ? "VERIFIED"
              : "UNVERIFIED",
            strengths: cs.strengths || [],
            concerns: cs.weaknesses || [],
            missingRequirements: cs.missingEvidence || [],
            deductionReasons: cs.deductionReasons || [],
            relevanceClassification: cs.relevanceClassification || "",
          }));

          const executiveSummary = {
            projectObjective: submission.title || "Round 1 Project Idea",
            verifiedCapabilities: isExtractionFailure ? [] : ev.strengths || [],
            majorGaps: ev.weaknesses || [],
            unverifiedClaims: ev.contradictions || [],
            overallLimitations: (ev.missingInformation || []).slice(0, 7),
          };

          const combinedExceptionFlags = Array.from(
            new Set([
              ...(Array.isArray(ev.exceptionFlags) ? ev.exceptionFlags : []),
              ...(resolvedFailureCode ? [resolvedFailureCode] : []),
              ...(isStorageFailure ? ["storage_error"] : []),
              ...(isUnsupportedOcr ? ["unsupported_ocr"] : []),
              ...(isOcrTimeout ? ["ocr_timeout"] : []),
              ...(isOcrRateLimited ? ["ocr_rate_limited"] : []),
              ...(isOcrFailed ? ["ocr_failed"] : []),
              ...(ocrStatus === "ocr_partial" ? ["ocr_partial"] : []),
              ...(missingAssignedProblem ? ["missing_problem_statement"] : []),
              ...(r1CriteriaPayload.length === 0 ? ["missing_rubric"] : []),
            ])
          );

          const rawFailureDetail =
            (ev.documentIntelligence?.processingErrors || []).join("; ") ||
            (isStorageFailure
              ? "Presentation file could not be retrieved from object storage."
              : isOcrTimeout
              ? "Managed OCR timed out while analyzing scanned/image slides."
              : isOcrRateLimited
              ? "Managed OCR provider quota/rate limit was exceeded."
              : isOcrFailed
              ? "Managed OCR failed to extract readable content from the presentation."
              : isUnsupportedOcr
              ? "Scanned/image presentation contains no selectable text and OCR is disabled or unavailable."
              : "Unreadable presentation document.");
          const overallFeedback = isExtractionFailure
            ? isStorageFailure
              ? `Storage retrieval failed (${rawFailureDetail}). No score was issued because the document could not be loaded from object storage.`
              : `Document extraction failed (${rawFailureDetail}). Technical exception logged for Organizer review and Retry Extraction without issuing an arbitrary proposal score.`
            : [
                `Round 1 Multi-Agent Evaluation (${ev.domain || resolvedDomain}): ${ev.overallScore}/100.`,
                `Problem Alignment: ${ev.problemAlignment?.overallRelevance || "assessed"}.`,
                `Technical Feasibility: ${ev.technicalFeasibility?.verdict || "assessed"}.`,
                `${(ev.strengths || []).length} strength(s), ${(ev.weaknesses || []).length} weakness(es).`,
                docIntel.ocrActivated
                  ? `OCR Fallback (${ocrStatus || "ocr_completed"}): ${(docIntel.pagesProcessedWithOcr || []).length}/${(docIntel.pagesRequiringOcr || []).length} page(s)/slide(s).`
                  : "Native extraction completed.",
                combinedExceptionFlags.length
                  ? `Exceptions flagged: ${combinedExceptionFlags.join(", ")}.`
                  : "No evaluation exceptions flagged.",
              ].join(" ");

          const howToFixMsg = isStorageFailure
            ? "Verify object storage credentials/bucket permissions and object presence, then click Retry Extraction."
            : resolvedFailureCode === "archive_entry_limit_exceeded"
            ? "PPTX archive exceeded the maximum allowed internal entry limit. Ask the team to simplify/re-export the deck (or export as PDF <= 20 MB) and re-upload."
            : resolvedFailureCode === "archive_decompressed_size_exceeded"
            ? "PPTX archive exceeded the total uncompressed size budget. Ask the team to compress embedded media/re-export and re-upload."
            : resolvedFailureCode === "archive_entry_size_exceeded"
            ? "An individual asset inside the PPTX archive exceeded the per-entry safety limit. Ask the team to compress media or re-export cleanly."
            : resolvedFailureCode === "archive_compression_ratio_exceeded"
            ? "Archive rejected due to unsafe compression ratio (potential ZIP bomb). Re-export the presentation cleanly from PowerPoint/Canva."
            : resolvedFailureCode === "archive_path_traversal"
            ? "Archive contains unsafe directory traversal or symlink paths and was blocked for security."
            : resolvedFailureCode === "encrypted_archive" || extStatus === "password_protected"
            ? "Ask the team to remove password protection/encryption and re-upload the PPTX/PDF deck."
            : isOcrTimeout
            ? "OCR timed out on large or dense slides. Retry Extraction or upload a compressed/text-selectable PDF/PPTX deck."
            : isOcrRateLimited
            ? "Gemini Vision OCR rate limit/quota was exceeded. Wait briefly and click Retry Extraction, or upload a text-selectable deck."
            : isOcrFailed
            ? "OCR could not extract legible text or encountered an unsupported language/corrupted image. Upload a clearer English/Telugu or text-selectable deck."
            : isUnsupportedOcr
            ? "Upload a text-selectable PDF/PPTX export, or enable managed OCR (`OCR_ENABLED=true` with `GEMINI_API_KEY`) on the Python AI service, then retry."
            : "Click Retry Extraction or ask the team to re-upload a valid, uncorrupted PPTX/PDF deck.";

          const isPartialExtraction =
            !isExtractionFailure &&
            Boolean(
              ev.partialExtraction ||
                ev.evaluationCompleteness === "partial_extraction" ||
                docIntel.documentStatus === "partial" ||
                extStatus === "partial" ||
                ocrStatus === "ocr_partial"
            );

          return {
            criterionScores,
            totalScore: isExtractionFailure ? null : ev.overallScore,
            evaluationCompleteness: isExtractionFailure
              ? "not_assessed"
              : isPartialExtraction
              ? "partial_extraction"
              : "full",
            statusOverride: isExtractionFailure ? "failed" : isPartialExtraction ? "partial" : undefined,
            extractionAttemptId: String(docIntel.extractionAttemptId || ""),
            extractionDurationMs: Number(docIntel.processingDurationMs || 0) || 0,
            recommendation: isExtractionFailure ? "needs_manual_review" : normalizeRecommendation(ev.recommendation),
            recommendationReason: ev.recommendationReason || "",
            overallFeedback,
            evaluationPrompt: `Round 1 7-Agent Evaluation (${ev.promptVersion || "round1-7req-prompt-v3.0"})`,
            providerResponseId: `round1-7agent-${submission._id}-${Date.now()}`,
            generationTimeMs: Date.now() - startTime,
            retryCount: 0,
            validationModeUsed: reviewRound.validationMode || "evaluate_all",
            failedCriterion: isExtractionFailure
              ? isStorageFailure
                ? "storage_retrieval"
                : "document_extraction"
              : null,
            failureCode: isExtractionFailure ? (resolvedFailureCode || "extraction_failed") : null,
            recoverable: isExtractionFailure ? resolvedRecoverable : null,
            failureReason: isExtractionFailure ? rawFailureDetail : null,
            howToFix: isExtractionFailure ? howToFixMsg : null,
            scoredMax: ev.scoredMax ?? null,
            unverifiedMax: ev.unverifiedMax ?? 0,
            verifiedCoveragePct: ev.verifiedCoveragePct ?? 100,
            submissionRequirementCoverage: ev.submissionRequirementCoverage || [],
            disagreementDetails: ev.disagreementDetails || null,
            conflicts: (Array.isArray(ev.conflicts) && ev.conflicts.length > 0) ? ev.conflicts : (ev.contradictions || []),
            overallConfidence: isExtractionFailure
              ? null
              : typeof ev.confidence === "number" && !isNaN(ev.confidence)
              ? normalizeConfidence(ev.confidence, 0.75)
              : null,
            evaluationTarget: {
              commitSha: targetCommitSha || "",
              repositoryUrl: submission.githubLink || "",
              environment: "HackHub Round 1 7-Agent Evaluator",
            },
            executiveSummary,
            requirementsMatrix: ev.requirementsMatrix || [],
            buildAndExecution: { overallStatus: resolvedGithubLink ? "NOT_RUN" : "NOT_CONFIGURED" },
            algorithmAndModel: {},
            originality: { similarityPercentage: null, riskLevel: "NOT_EVALUATED" },
            findings: combinedExceptionFlags.map((flag, idx) => ({
              id: `R1-EXC-${idx + 1}`,
              severity:
                [
                  "extraction_failure",
                  "storage_error",
                  "unsupported_ocr",
                  "ocr_timeout",
                  "ocr_rate_limited",
                  "ocr_failed",
                  "missing_problem_statement",
                ].includes(flag)
                  ? "HIGH"
                  : "MEDIUM",
              title: flag.replace(/_/g, " "),
              description:
                flag === "storage_error"
                  ? "Failed to retrieve presentation binary from object storage."
                  : flag === "ocr_timeout"
                  ? "Managed Vision OCR timed out before completing all required slides/pages."
                  : flag === "ocr_rate_limited"
                  ? "Managed Vision OCR rate limit or quota was exceeded."
                  : flag === "ocr_failed"
                  ? "Managed Vision OCR failed to read visual slide/page content."
                  : flag === "ocr_partial"
                  ? "Some slides/pages succeeded while other OCR slides/pages failed; review warnings."
                  : flag === "unsupported_ocr"
                  ? "Presentation appears image-only/scanned and OCR is disabled or unavailable."
                  : `Flagged by Evaluation & Consensus Agent: ${flag}`,
              supportingEvidence:
                flag === "storage_error"
                  ? rawFailureDetail
                  : "7-Requirement / Evidence Validator check",
              impact: "Requires Organizer Exception Queue review",
              recommendedReview: howToFixMsg,
            })),
            reproducibility: {},
            limitations: ev.documentIntelligence?.processingWarnings || [],
            domain: ev.domain || resolvedDomain,
            rubricVersion: ev.rubricVersion || reviewRound.rubricVersion || "rubric-v3.0",
            modelVersion: ev.modelVersion || deployedModel?.modelVersion || "hackhub-round1-7req-v3.0",
            agentOutputs: ev.agentOutputs || [],
            confidenceBreakdown: ev.confidenceBreakdown || {},
            agentDisagreementScore: ev.agentDisagreementScore || 0,
            missingInformation: ev.missingInformation || [],
            improvementSuggestions: ev.improvementSuggestions || [],
            exceptionFlags: combinedExceptionFlags,
            assignedProblemSnapshot: problemPayload,
            sevenRequirements: ev.sevenRequirements || null,
            presentationCompleteness: ev.presentationCompleteness || null,
            contentQualityReport: ev.contentQualityReport || null,
            problemAlignment: ev.problemAlignment || null,
            problemUnderstanding: ev.problemUnderstanding || null,
            evidenceBreakdown: ev.evidenceBreakdown || null,
            crossRequirementConsistency: ev.crossRequirementConsistency || null,
            technicalFeasibility: ev.technicalFeasibility || null,
            technicalConcerns: ev.technicalConcerns || [],
            multiAgentReport: {
              jobId: `r1-${submission._id}-${Date.now()}`,
              applicableAgents: (ev.agentOutputs || []).map((a) => a.agentName),
              agentScores: {},
              ideaEvaluation: ev,
              documentIntelligence: ev.documentIntelligence || null,
              evidenceValidation: ev.evidenceValidation || null,
            },
          };
        }
      } catch (r1Err) {
        console.warn(`[aiEvaluationService] Round 1 8-agent evaluator error: ${r1Err.message}`);
        const err = new Error(`Round 1 AI evaluation service error: ${r1Err.message}`);
        err.statusCode = r1Err.statusCode || 503;
        err.exceptionType = "ai_service_failure";
        throw err;
      }
    }

    // ── Round 2+ Full AI Repository Execution & 8-Agent Evaluation Pipeline ──
    if (Number(reviewRound.roundNumber || 1) >= 2 && options.legacyMultiAgent !== true) {
      const ExecutionJob = require("../models/ExecutionJob");
      const MentorFeedback = require("../models/MentorFeedback");
      const JudgeAssignment = require("../models/JudgeAssignment");
      const User = require("../models/User");
      const executionService = require("./executionService");
      const roundNum = Number(reviewRound.roundNumber || 2);

      let execJob = options.executionJob || null;
      if (!execJob) {
        execJob = await ExecutionJob.findOne({
          hackathon: reviewRound.hackathon,
          team: team._id,
          roundNumber: roundNum,
          status: { $in: ["COMPLETED", "PARTIAL_SUCCESS", "FAILED", "UNSUPPORTED", "TIMED_OUT"] },
        }).sort({ createdAt: -1 });
      }

      const needsFreshExec =
        options.forceExecution ||
        (!execJob && (resolvedGithubLink || options.submissionFiles?.length)) ||
        (execJob &&
          resolvedGithubLink &&
          execJob.sourceUrl &&
          execJob.sourceUrl !== resolvedGithubLink &&
          options.triggerExecutionIfMissing) ||
        (execJob && targetCommitSha && execJob.sourceRevision && execJob.sourceRevision !== targetCommitSha && options.triggerExecutionIfMissing);

      if (needsFreshExec && (resolvedGithubLink || options.submissionFiles?.length)) {
        let actingUser = options.actingUser || null;
        if (!actingUser && options.actorId) {
          actingUser = await User.findById(options.actorId).select("_id role name").lean().catch(() => null);
        }
        if (!actingUser) {
          const hackDoc = await Hackathon.findById(reviewRound.hackathon).select("organizer").lean().catch(() => null);
          if (hackDoc?.organizer) {
            actingUser = await User.findById(hackDoc.organizer).select("_id role name").lean().catch(() => null);
          }
        }
        if (!actingUser) {
          actingUser = { _id: options.actorId || reviewRound.hackathon, role: "organizer", name: "Organizer" };
        }
        try {
          execJob = await executionService.startInternalExecution(submission._id, actingUser, {
            roundNumber: roundNum,
            sourceUrl: resolvedGithubLink,
            branch: resolvedBranch,
            commitSha: targetCommitSha,
            files: options.submissionFiles || [],
            waitForCompletion: true,
            triggerSource: options.triggerSource || "organizer_batch",
            evaluationBatchId: options.evaluationBatchId || null,
          });
        } catch (execErr) {
          if (execErr.statusCode === 409) throw execErr;
          console.error(`[aiEvaluationService] Execution worker start failed for team ${team.teamName}: ${execErr.message}`);
          throw execErr;
        }
      }

      // If no worker files snapshot yet and GitHub URL is public, try fallback API file fetch
      let repoIntel = execJob?.repoIntelligence || options.repoIntelligence || {};
      if ((!repoIntel?.selectedFiles || repoIntel.selectedFiles.length === 0) && resolvedGithubLink && repoFiles.length === 0) {
        try {
          const parsed = repositoryProvider.parseGithubUrl(resolvedGithubLink);
          if (parsed) {
            const meta = await repositoryProvider.fetchRepositoryMetadata(resolvedGithubLink).catch(() => null);
            if (!targetCommitSha && meta?.latestCommitSha) targetCommitSha = meta.latestCommitSha;
            const fetched = await repositoryProvider.fetchRepositorySourceFiles(parsed.owner, parsed.repo, resolvedBranch || targetCommitSha || "main").catch(() => []);
            if (Array.isArray(fetched) && fetched.length > 0) {
              repoFiles = fetched.map((f) => ({ path: f.path, content: f.content }));
            }
          }
        } catch (_) {}
      }

      // Load optional Mentor Observations STRICTLY from mentors assigned to THIS team & round (shared only!)
      const assignedMentorRows = await JudgeAssignment.find({
        hackathon: reviewRound.hackathon,
        team: team._id,
        roleMode: "mentor",
        assignmentStatus: { $ne: "reassigned" },
        $or: [{ round: reviewRound._id }, { round: null }, { round: { $exists: false } }],
      }).select("judge").lean().catch(() => []);
      const assignedMentorIds = assignedMentorRows.map((a) => a.judge);

      const mentorDocs = assignedMentorIds.length > 0
        ? await MentorFeedback.find({
            hackathon: reviewRound.hackathon,
            team: team._id,
            mentor: { $in: assignedMentorIds },
            isSharedWithTeam: { $ne: false },
            $or: [{ reviewRound: reviewRound._id }, { roundNumber: roundNum }],
          }).populate("mentor", "name email").sort({ createdAt: -1 }).lean().catch(() => [])
        : [];

      const mentorObservations = mentorDocs.map((m) => ({
        feedbackId: String(m._id),
        mentorId: String(m.mentor?._id || m.mentor || ""),
        mentorName: m.mentor?.name || m.observationAttribution?.authorName || "Assigned Mentor",
        category: m.category || "observation",
        feedbackText: [
          m.overallGuidanceNote || "",
          m.architectureSuggestions || "",
          ...(Array.isArray(m.strengthsObserved) ? m.strengthsObserved : []),
        ].filter(Boolean).join(" | "),
        concerns: (Array.isArray(m.concernsRaised) ? m.concernsRaised : []).join("; "),
        suggestions: [
          ...(Array.isArray(m.technicalSuggestions) ? m.technicalSuggestions : []),
          ...(Array.isArray(m.improvementRecommendations) ? m.improvementRecommendations : []),
        ].filter(Boolean).join("; "),
        attachmentTexts: (Array.isArray(m.attachments) ? m.attachments : []).map((a) => ({
          fileName: a.fileName || "",
          fileType: a.fileType || "",
          extractedText: a.extractedText || "",
        })),
        createdAt: m.createdAt ? new Date(m.createdAt).toISOString() : "",
      }));

      const rubricCriteria = (Array.isArray(reviewRound.evaluationCriteria) && reviewRound.evaluationCriteria.length > 0
        ? reviewRound.evaluationCriteria
        : [
            { key: "problem_alignment", name: "Problem Statement Alignment", maxScore: 20, weight: 20 },
            { key: "working_prototype", name: "Working Prototype & Runtime Execution", maxScore: 25, weight: 25 },
            { key: "code_quality", name: "Code Quality & Maintainability", maxScore: 15, weight: 15 },
            { key: "technical_architecture", name: "Technical Architecture & Integration", maxScore: 15, weight: 15 },
            { key: "testing_reliability", name: "Automated Testing & Verification", maxScore: 10, weight: 10 },
            { key: "security_hygiene", name: "Security & Secret Hygiene", maxScore: 10, weight: 10 },
            { key: "innovation_completeness", name: "Innovation & Implementation Depth", maxScore: 5, weight: 5 },
          ]
      ).map((c) => ({
        criterionKey: c.key || c.criterionKey || String(c.name || "").toLowerCase().replace(/\s+/g, "_"),
        name: c.name || c.title || c.key || "Criterion",
        description: c.description || "",
        maxScore: Number(c.maxScore || 20),
        weight: Number(c.weight || c.maxScore || 20),
        requiresExecution: typeof c.requiresExecution === "boolean" ? c.requiresExecution : undefined,
      }));

      const execReportPayload = execJob
        ? {
            jobId: execJob.jobId,
            status: execJob.status,
            sourceRevision: execJob.sourceRevision || targetCommitSha,
            gitProvenance: execJob.gitProvenance || { commitSha: execJob.sourceRevision || targetCommitSha, branch: execJob.sourceBranch || resolvedBranch },
            detectedRuntime: execJob.detectedRuntime || {},
            installResult: execJob.installResult || {},
            buildResult: execJob.buildResult || {},
            testResult: execJob.testResult || {},
            smokeTestResult: execJob.smokeTestResult || {},
            runtimeResult: execJob.runtimeResult || {},
            evidence: execJob.evidence || {},
            failureReason: execJob.failureReason || "",
            logs: (execJob.logs || []).slice(-40),
          }
        : (options.executionReport || {});

      const resolvedCommit = execJob?.sourceRevision || execJob?.gitProvenance?.commitSha || targetCommitSha || "";
      const r2Payload = {
        hackathonId: String(reviewRound.hackathon),
        roundId: String(reviewRound._id),
        roundNumber: roundNum,
        teamId: String(team._id),
        submissionId: String(submission._id),
        projectTitle: roundSub?.title || submission.title || "Hackathon Project",
        projectDescription: roundSub?.description || submission.description || "",
        setupInstructions: roundSub?.setupInstructions || "",
        envDocs: roundSub?.envDocs || "",
        githubLink: resolvedGithubLink,
        branch: execJob?.gitProvenance?.branch || resolvedBranch || roundSub?.branch || "",
        commitSha: resolvedCommit,
        repoVisibility: roundSub?.repoVisibility || "public",
        demoLink: roundSub?.demoLink || submission.demoLink || "",
        techStack: roundSub?.techStack || submission.techStack || [],
        problemStatement: problemPayload || {},
        rubricCriteria,
        repoIntelligence: repoIntel || {},
        executionReport: execReportPayload,
        mentorObservations,
        files: repoFiles,
      };

      const r2Res = await pythonAiClient.runRound2Evaluation(r2Payload);

      const mappedCriterionScores = (r2Res.criterionScores || []).map((cs) => ({
        key: cs.criterionKey || String(cs.criterionName || "criterion").toLowerCase().replace(/\s+/g, "_"),
        name: cs.criterionName,
        score: cs.score === null || cs.score === undefined ? null : Number(cs.score),
        maxScore: Number(cs.maxScore || 20),
        verified: cs.verified !== false,
        evaluationBasis: cs.evaluationBasis || "verified_code_and_execution",
        evidenceSource: cs.evidenceSource || "ai_agent",
        feedback: cs.feedback || "",
        confidence: typeof cs.confidence === "number" ? cs.confidence : 0.75,
        evidence: Array.isArray(cs.evidenceReferences) ? cs.evidenceReferences : [],
        evidenceType: cs.verified === false ? "UNVERIFIED" : "VERIFIED",
        strengths: [],
        concerns: Array.isArray(cs.limitations) ? cs.limitations : [],
        missingRequirements: cs.verified === false ? [cs.feedback || "Unverified due to execution limitations"] : [],
      }));

      const exFlags = [];
      if (!resolvedGithubLink) exFlags.push("github_repo_missing");
      if (r2Res.evaluationCompleteness === "partial_unverified_execution") exFlags.push("partial_evaluation_unverified_execution");
      if (r2Res.evaluationCompleteness === "insufficient_evidence") exFlags.push("github_repo_unreachable");
      if (execJob?.buildResult?.status === "failed") exFlags.push("execution_build_failed");
      if (execJob?.runtimeResult?.status === "failed") exFlags.push("execution_runtime_crashed");
      if (execJob?.status === "TIMED_OUT") exFlags.push("execution_timed_out");
      if (Array.isArray(r2Res.agentDisagreements) && r2Res.agentDisagreements.length > 0) exFlags.push("agent_disagreement");
      if (missingAssignedProblem) exFlags.push("missing_problem_statement");

      return {
        criterionScores: mappedCriterionScores,
        totalScore: r2Res.totalScore === null || r2Res.totalScore === undefined ? null : Number(r2Res.totalScore),
        normalizedScore100: r2Res.normalizedScore100 === null || r2Res.normalizedScore100 === undefined ? null : Number(r2Res.normalizedScore100),
        modelVersion: `hackhub-round2-8agent-${r2Res.analysisMode || "heuristic_fallback"}`,
        statusOverride: r2Res.status === "partial" ? "partial" : "completed",
        overallFeedback: r2Res.overallFeedback || r2Res.executiveSummary || "Round 2 AI evaluation completed.",
        recommendation: r2Res.recommendation || "needs_manual_review",
        evaluationPrompt: "Round 2 Multi-Agent Repository & Execution Pipeline (8 Agents)",
        overallConfidence: typeof r2Res.confidence === "number" ? r2Res.confidence : 0.75,
        roundNumber: roundNum,
        executionJob: execJob?._id || null,
        repositoryMetadata: {
          githubLink: resolvedGithubLink,
          branch: r2Payload.branch,
          commitSha: resolvedCommit,
          visibility: r2Payload.repoVisibility,
          ownershipVerified: Boolean(roundSub?.ownershipVerified),
          setupInstructions: r2Payload.setupInstructions,
          envDocs: r2Payload.envDocs,
        },
        executionSummary: execJob
          ? {
              jobId: execJob.jobId,
              status: execJob.status,
              detectedRuntime: execJob.detectedRuntime,
              installStatus: execJob.installResult?.status || "pending",
              buildResult: execJob.buildResult,
              testResult: execJob.testResult,
              smokeTestResult: execJob.smokeTestResult,
              runtimeResult: execJob.runtimeResult,
              limitations: execJob.evidence?.limitations || [],
            }
          : null,
        repoIntelligence: repoIntel || null,
        round2Report: r2Res.sections || null,
        evaluationCompleteness: r2Res.evaluationCompleteness || "full",
        scoredMax: r2Res.scoredMax ?? null,
        unverifiedMax: r2Res.unverifiedMax ?? 0,
        verifiedCoveragePct: r2Res.verifiedCoveragePct ?? 100,
        claimedVsImplementedMatrix: r2Res.claimedVsImplementedMatrix || [],
        mentorFeedbackUsed: r2Res.sections?.["13_mentorObservationsAndAttribution"] || null,
        sourceAttributionSummary: r2Res.sourceAttributionSummary || {},
        agentOutputs: (r2Res.agentAnalyses || []).map((a) => ({
          agentName: a.agentName,
          role: a.role,
          status: a.status,
          score: a.score,
          confidence: a.confidence,
          summary: a.summary,
          findings: a.findings,
          metrics: a.metrics,
        })),
        conflicts: r2Res.agentDisagreements || [],
        improvementSuggestions: (r2Res.actionableSuggestions || []).map((s) => `${s.title}: ${s.detail}`),
        exceptionFlags: exFlags,
        assignedProblemSnapshot: problemPayload || null,
      };
    }

    // ── Try Multi-Agent Pipeline First (Legacy fallback) ──
    let multiAgentUsed = false;
    try {
      const maReport = await pythonAiClient.runMultiAgentEvaluation({
        hackathonId: String(reviewRound.hackathon),
        roundId: String(reviewRound._id),
        teamId: String(team._id),
        submissionId: String(submission._id),
        targetCommitSha,
        hackathonType,
        deliveryMode,
        roundNumber: reviewRound.roundNumber,
        roundTitle: reviewRound.title,
        evaluationType,
        submission: submissionPayload,
        problemStatement: problemPayload,
        criteria: criteriaPayload,
      });

      if (maReport && maReport.job_id) {
        multiAgentUsed = true;

        // Map multi-agent rubric_scores to criterion scores
        const criterionScores = (maReport.rubric_scores || []).map((rs) => ({
          key: rs.key,
          score: rs.score !== undefined ? rs.score : (rs.recommended_marks !== undefined ? rs.recommended_marks : 0),
          maxScore: rs.maxScore !== undefined ? rs.maxScore : (rs.max_marks !== undefined ? rs.max_marks : 20),
          feedback: rs.feedback || rs.explanation || `Multi-agent evaluation — Agent contributions: ${JSON.stringify(rs.agentContributions || {})}`,
          confidence: rs.confidence !== undefined ? rs.confidence : (maReport.overall_confidence || 0.85),
          evidence: Array.isArray(rs.evidence) ? rs.evidence : (rs.evidence ? [rs.evidence] : []),
          evidenceType: "VERIFIED",
          strengths: rs.strengths || [],
          concerns: rs.weaknesses || rs.concerns || [],
          missingRequirements: rs.missing_info || rs.missingRequirements || [],
        }));

        // Build executive summary from multi-agent findings
        const executiveSummary = {
          projectObjective: maReport.problem_understanding?.problem_summary || submission.description?.slice(0, 200) || "Project submission",
          verifiedCapabilities: maReport.key_strengths || [],
          majorGaps: maReport.critical_weaknesses || [],
          unverifiedClaims: maReport.unverified_claims || [],
          overallLimitations: ["Automated evaluation is advisory — human judgment is authoritative."],
        };

        // Map multi-agent requirement checklist to requirements matrix
        const requirementsMatrix = (maReport.problem_understanding?.alignment_findings || []).map((af) => ({
          requirementId: af.requirement_id,
          originalRequirement: af.explanation || "",
          category: "core_functional",
          status: af.alignment === "strong" ? "VERIFIED" : af.alignment === "partial" ? "PARTIALLY_VERIFIED" : af.alignment === "weak" ? "UNVERIFIED" : "FAILED",
          sourceRefs: [],
          verificationMethod: "MULTI_AGENT_ANALYSIS",
          actualResult: af.evidence || "",
          evidenceRefs: [],
          suggestedScore: 0,
          maxScore: 20,
        }));

        // Build build-and-execution from Agent B results
        const buildAndExecution = {
          overallStatus: maReport.model_code?.overall_build_status || "NOT_RUN",
          commandsExecuted: (maReport.model_code?.build_results || []).map((br) => ({
            command: br.command,
            exitCode: br.exit_code,
            durationMs: br.duration_ms,
            stdoutSnippet: br.stdout_snippet || "",
            stderrSnippet: br.stderr_snippet || "",
            status: br.status || "PASSED",
          })),
          totalTests: 0,
          testsPassed: 0,
          testsFailed: 0,
          testsSkipped: 0,
          detectedFramework: maReport.model_code?.detected_frameworks?.[0] || null,
          limitations: maReport.model_code?.limitations || [],
        };

        // Build algorithm/model section from Agent B ML metrics
        const algorithmAndModel = {
          algorithmsInspected: [],
          modelsInspected: (maReport.model_code?.ml_metrics || []).map((m) => ({
            name: m.model_name,
            artifactFound: m.artifact_found,
            artifactPath: m.artifact_path,
            architectureType: m.architecture_type,
            isMockOrHardcoded: m.is_mock,
            mockEvidence: m.mock_evidence,
            datasetReferenced: m.dataset_referenced,
            independentMetrics: m.metrics || {},
            verifiedAccuracy: m.verified_accuracy,
            unverifiedClaims: m.unverified_claims || [],
          })),
          independentMetricsSummary: {},
          limitations: [],
        };

        // Map originality from shared engine
        const originality = {
          similarityPercentage: maReport.originality?.max_similarity_score || 0,
          riskLevel: (maReport.originality?.risk_level || "low").toUpperCase(),
          matchedFilesCount: maReport.originality?.matches?.length || 0,
          boilerplateDetected: (maReport.originality?.boilerplate_exclusions?.length || 0) > 0,
          confidence: 0.88,
          methodology: (maReport.originality?.methods_used || []).join(", ") || "Multi-method analysis",
          limitations: maReport.originality?.limitations?.join("; ") || "",
        };

        // Map findings from critical weaknesses and security issues
        const findings = [];
        for (const weakness of (maReport.critical_weaknesses || []).slice(0, 5)) {
          findings.push({
            id: `FIND-MA-${findings.length + 1}`,
            severity: "HIGH",
            title: weakness.slice(0, 80),
            description: weakness,
            supportingEvidence: "Detected by multi-agent evaluation",
            impact: "May affect overall project quality",
            recommendedReview: "Judge should verify this finding manually",
          });
        }
        for (const issue of (maReport.model_code?.security_issues || []).slice(0, 3)) {
          findings.push({
            id: `FIND-SEC-${findings.length + 1}`,
            severity: "MEDIUM",
            title: "Security Concern",
            description: issue,
            supportingEvidence: "Static code analysis",
            impact: "Potential security vulnerability",
            recommendedReview: "Judge should review code for security",
          });
        }

        const overallFeedback = `Multi-Agent Evaluation: ${maReport.key_strengths?.length || 0} strength(s), ${maReport.critical_weaknesses?.length || 0} weakness(es). ` +
          `Problem alignment: ${maReport.problem_understanding?.overall_alignment || "not_assessed"}. ` +
          `Build: ${maReport.model_code?.overall_build_status || "not_run"}. ` +
          `UI: ${maReport.ui_prototype?.has_frontend ? "frontend detected" : "no frontend"}. ` +
          `Originality risk: ${maReport.originality?.risk_level || "low"}. ` +
          `Score: ${maReport.total_score}/${maReport.max_total_score} (${maReport.percentage}%). Recommendation: ${maReport.recommendation}.`;

        return {
          criterionScores,
          totalScore: maReport.total_score,
          recommendation: normalizeRecommendation(maReport.recommendation),
          overallFeedback,
          evaluationPrompt: "Multi-Agent Verification Pipeline",
          providerResponseId: `multi-agent-${maReport.job_id}`,
          generationTimeMs: maReport.execution_time_ms || (Date.now() - startTime),
          retryCount: 0,
          validationModeUsed: reviewRound.validationMode || "evaluate_all",
          failedCriterion: null,
          failureReason: null,
          howToFix: null,
          conflicts: [],
          overallConfidence: normalizeConfidence(maReport.overall_confidence, 0.85),
          evaluationTarget: {
            commitSha: targetCommitSha || "",
            repositoryUrl: submission.githubLink || "",
            sourceArchiveHash: maReport.submission_version_hash || "",
            environment: "HackHub Multi-Agent Sandbox v2",
          },
          executiveSummary,
          requirementsMatrix,
          buildAndExecution,
          algorithmAndModel,
          originality,
          findings,
          reproducibility: { submissionVersionHash: maReport.submission_version_hash || "" },
          limitations: [
            ...(maReport.problem_understanding?.limitations || []),
            ...(maReport.model_code?.limitations || []),
          ],
          // Multi-agent specific fields
          multiAgentReport: {
            jobId: maReport.job_id,
            applicableAgents: maReport.applicable_agents || [],
            agentScores: maReport.agent_scores || {},
            problemUnderstanding: maReport.problem_understanding || {},
            modelCode: maReport.model_code || {},
            uiPrototype: maReport.ui_prototype || {},
            sharedOriginality: maReport.originality || {},
            testRun: maReport.test_run || {},
            humanReviewAreas: maReport.human_review_areas || [],
            requirementCoveragePct: maReport.requirement_coverage_pct || 0,
            ideaEvaluation: maReport.idea_evaluation || null,
          },
        };
      }
    } catch (maErr) {
      console.warn(`[aiEvaluationService] Multi-agent evaluation not available, falling back: ${maErr.message}`);
    }

    // ── Fallback: Legacy Autonomous AI Evaluation ──
    if (!multiAgentUsed) {
      const autoReport = await pythonAiClient.runAutonomousEvaluation({
        hackathonId: String(reviewRound.hackathon),
        roundId: String(reviewRound._id),
        teamId: String(team._id),
        submissionId: String(submission._id),
        targetCommitSha,
        evaluationType,
        roundTitle: reviewRound.title,
        roundNumber: reviewRound.roundNumber,
        submission: submissionPayload,
        problemStatement: problemPayload,
        criteria: criteriaPayload,
        validationMode: reviewRound.validationMode || "evaluate_all",
      });

      if (autoReport && autoReport.status === "COMPLETED") {
        const criterionScores = (autoReport.criteriaScores || []).map((cs) => ({
          key: cs.key,
          score: cs.score,
          maxScore: cs.maxScore,
          feedback: cs.feedback || "",
          confidence: cs.confidence || 0.88,
          evidence: [],
          evidenceType: "VERIFIED",
          strengths: [],
          concerns: [],
          missingRequirements: [],
        }));

        const overallFeedback = autoReport.executiveSummary?.projectObjective
          ? `Objective: ${autoReport.executiveSummary.projectObjective}\nVerified Capabilities: ${(autoReport.executiveSummary.verifiedCapabilities || []).join(", ") || "Confirmed"}.\nOverall Score: ${autoReport.totalScore}/${autoReport.maxTotalScore} (${autoReport.percentage}%). Recommendation: ${autoReport.recommendation}.`
          : `Autonomous evaluation completed. Total Score: ${autoReport.totalScore}/${autoReport.maxTotalScore}. Recommendation: ${autoReport.recommendation}.`;

        return {
          criterionScores,
          totalScore: autoReport.totalScore,
          recommendation: normalizeRecommendation(autoReport.recommendation),
          overallFeedback,
          evaluationPrompt: "Autonomous Verification Pipeline",
          providerResponseId: "python-autonomous-eval",
          generationTimeMs: autoReport.executionTimeMs || (Date.now() - startTime),
          retryCount: 0,
          validationModeUsed: reviewRound.validationMode || "evaluate_all",
          failedCriterion: null,
          failureReason: null,
          howToFix: null,
          conflicts: [],
          overallConfidence: normalizeConfidence(autoReport.overallConfidence, 0.88),
          evaluationTarget: autoReport.evaluationTarget || { commitSha: targetCommitSha, repositoryUrl: submission.githubLink || "" },
          executiveSummary: autoReport.executiveSummary || {},
          requirementsMatrix: autoReport.requirementsMatrix || [],
          buildAndExecution: autoReport.buildAndExecution || {},
          algorithmAndModel: autoReport.algorithmAndModel || {},
          originality: autoReport.originality || {},
          findings: autoReport.findings || [],
          reproducibility: autoReport.reproducibility || {},
          limitations: autoReport.limitations || [],
        };
      }
    }
  } catch (pyErr) {
    console.warn(`[aiEvaluationService] Evaluation pipeline failed: ${pyErr.message}`);
    const hasUpstreamHttpStatus = Number.isInteger(Number(pyErr?.statusCode)) && Number(pyErr.statusCode) >= 400;
    if (hasUpstreamHttpStatus || pyErr?.exceptionType === "ai_service_failure" || pyErr?.code === "ETIMEDOUT") {
      throw pyErr;
    }
  }

  // 4. Strict Failure Result — Zero Fabricated Scores (null, never 0!)
  return {
    criterionScores: criteriaPayload.map((c) => ({
      key: c.key,
      score: null,
      maxScore: c.maxScore || 20,
      feedback: `[EVALUATION BLOCKED] Autonomous Evaluation Agent service was unavailable. In accordance with platform integrity rules, no arbitrary or fabricated fallback scores were assigned.`,
      confidence: 0.0,
      evidence: [],
      evidenceType: "NOT_FOUND",
      strengths: [],
      concerns: ["Service unavailable during evaluation dispatch"],
      missingRequirements: ["Automated evaluation requires manual judge review"],
    })),
    totalScore: null,
    evaluationCompleteness: "insufficient_evidence",
    recommendation: "needs_manual_review",
    overallFeedback: "Autonomous AI Evaluation could not complete because the evaluation engine service was unavailable. In accordance with platform integrity rules, no arbitrary or fabricated fallback scores were assigned. Manual judge review is required.",
    evaluationPrompt: "Unavailable",
    providerResponseId: "",
    generationTimeMs: Date.now() - startTime,
    retryCount: 0,
    status: "failed",
    evaluationTarget: {
      commitSha: targetCommitSha || "UNAVAILABLE",
      repositoryUrl: submission.githubLink || "",
      environment: "HackHub Sandbox (Blocked)",
    },
    executiveSummary: {
      projectObjective: submission.description ? submission.description.slice(0, 150) : "Project challenge",
      verifiedCapabilities: [],
      majorGaps: ["Evaluation agent connection unavailable"],
      unverifiedClaims: ["All claims unverified due to evaluation engine failure"],
      overallLimitations: ["No arbitrary score assigned. Human review required."],
    },
    requirementsMatrix: [],
    findings: [{
      id: "FIND-ERR",
      severity: "HIGH",
      title: "Autonomous Evaluation Engine Inaccessible",
      description: "The evaluation job could not connect to the Python evaluation agent service.",
      supportingEvidence: "Connection error during evaluation dispatch",
      impact: "Automated verification skipped; zero scores recorded without fabrication.",
      recommendedReview: "Judge should evaluate project manually or retry once service is restored."
    }],
    buildAndExecution: { overallStatus: submission.githubLink ? "FAILED" : "NOT_CONFIGURED", commandsExecuted: [], totalTests: 0, testsPassed: 0, testsFailed: 0, testsSkipped: 0, limitations: ["Service unavailable"] },
    algorithmAndModel: { algorithmsInspected: [], modelsInspected: [], independentMetricsSummary: {}, limitations: ["Evaluation could not run"] },
    originality: { similarityPercentage: null, riskLevel: "NOT_EVALUATED", matchedFilesCount: 0, boilerplateDetected: false },
    reproducibility: {},
    limitations: ["Evaluation failed to run; no score recorded; requires manual review"],
    overallConfidence: null,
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
function normalizeReportCriteriaAndTotal({ evaluationResult, reviewRound, rawScore, isNullAllowed }) {
  const criteriaList = evaluationResult.criterionScores || [];
  const rawMaxRubric = criteriaList.reduce(
    (acc, c) => acc + (typeof c.maxScore === "number" ? c.maxScore : 25),
    0
  );
  const roundMaxRubric = (reviewRound.evaluationCriteria || []).reduce(
    (acc, c) => acc + (typeof c.maxScore === "number" ? c.maxScore : 25),
    0
  );
  const maxRubricScore = rawMaxRubric > 0 ? rawMaxRubric : (roundMaxRubric > 0 ? roundMaxRubric : 100);

  const normalizedCriterionScores = criteriaList.map((cs) => {
    const max = typeof cs.maxScore === "number" && cs.maxScore >= 0 ? cs.maxScore : 25;
    const isUnverified =
      cs.verified === false ||
      cs.evaluationBasis === "not_assessed" ||
      cs.evaluationBasis === "unverified_execution" ||
      cs.evaluationBasis === "insufficient_evidence";
    const scoreVal = isUnverified && cs.score === null
      ? null
      : (typeof cs.score === "number" && !isNaN(cs.score)
          ? Math.max(0, Math.min(max, Math.round(cs.score * 100) / 100))
          : 0);
    return {
      key: String(cs.key || "criterion"),
      name: String(cs.name || cs.criterion || cs.key || ""),
      score: scoreVal,
      maxScore: max,
      verified: cs.verified !== false,
      evaluationBasis: String(cs.evaluationBasis || ""),
      evidenceSource: String(cs.evidenceSource || "ai_agent"),
      feedback: String(cs.feedback || ""),
      confidence:
        cs.confidence === null
          ? null
          : typeof cs.confidence === "number" && !isNaN(cs.confidence)
          ? Math.max(0, Math.min(1, cs.confidence))
          : 0.85,
      evidence: Array.isArray(cs.evidence) ? cs.evidence : [],
      evidenceType: cs.evidenceType || "VERIFIED",
      strengths: Array.isArray(cs.strengths) ? cs.strengths : [],
      concerns: Array.isArray(cs.concerns) ? cs.concerns : [],
      missingRequirements: Array.isArray(cs.missingRequirements) ? cs.missingRequirements : [],
      deductionReasons: Array.isArray(cs.deductionReasons) ? cs.deductionReasons : [],
      relevanceClassification: String(cs.relevanceClassification || ""),
    };
  });

  let normalizedTotalScore = isNullAllowed
    ? null
    : Math.max(0, Math.min(maxRubricScore, Math.round(rawScore * 100) / 100));

  // Reconcile full-coverage weighted sums so sum(criterionScores.score) === totalScore with zero rounding drift
  const allCriteriaNumeric =
    normalizedCriterionScores.length > 0 &&
    normalizedCriterionScores.every((c) => typeof c.score === "number" && c.verified !== false);
  if (
    !isNullAllowed &&
    normalizedTotalScore !== null &&
    allCriteriaNumeric &&
    evaluationResult.evaluationCompleteness !== "partial_extraction" &&
    evaluationResult.evaluationCompleteness !== "partial_unverified_execution"
  ) {
    const criteriaSum = Math.round(
      normalizedCriterionScores.reduce((acc, c) => acc + c.score, 0) * 100
    ) / 100;
    if (Math.abs(criteriaSum - normalizedTotalScore) <= 0.1) {
      normalizedTotalScore = Math.max(0, Math.min(maxRubricScore, criteriaSum));
    }
  }

  return { normalizedCriterionScores, normalizedTotalScore };
}

const generateAIReport = async (hackathonId, teamId, judgeId, options = {}) => {
  // ──────────────────────────────────────────
  // GUARD 1: Hackathon exists + Judge assigned
  // ──────────────────────────────────────────
  const hackathon = await verifyJudgeAssignment(hackathonId, judgeId);

  // ──────────────────────────────────────────
  // GUARD 2: Active review round (scoped to options if provided)
  // ──────────────────────────────────────────
  const reviewRound = await verifyActiveReviewRound(hackathon, options);

  // Role-separation guard: Round 1 AI evaluation is controlled exclusively by Organizer/Admin,
  // and Round 2+ judges must still pass mentor COI & round assignment validation unless caller is organizer/admin.
  const actorUid = String(judgeId?._id || judgeId || "");
  const isHackathonOwner = hackathon.organizer && String(hackathon.organizer) === actorUid;
  const isActorAdmin = judgeId?.role === "admin";
  if (Number(reviewRound.roundNumber || 1) === 1 || reviewRound.roundType === "preliminary") {
    const { assertOrganizerCanControlAI } = require("./roundRoleService");
    await assertOrganizerCanControlAI(hackathonId, reviewRound, judgeId);
  } else if (!isHackathonOwner && !isActorAdmin) {
    const { hasMentorOrCOIConflict } = require("./roundRoleService");
    const hasConflict = await hasMentorOrCOIConflict(hackathonId, actorUid, teamId);
    if (hasConflict) {
      const err = new Error(
        "Conflict of interest: Round 1 mentors cannot evaluate or regenerate AI evaluations for teams they mentored."
      );
      err.statusCode = 403;
      throw err;
    }
  }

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
  // Any status other than 'draft' represents a submitted project.
  const submission = await Submission.findOne({
    team: teamId,
    hackathon: hackathonId,
  });

  const roundNumForCheck = Number(reviewRound.roundNumber || 1);
  const matchingRoundSub = submission
    ? (submission.roundSubmissions || []).find(
        (rs) => Number(rs.roundNumber) === roundNumForCheck || String(rs.round) === String(reviewRound._id)
      )
    : null;
  const isRoundSubmitted = Boolean(
    submission &&
      (matchingRoundSub
        ? ["submitted", "evaluated"].includes(matchingRoundSub.status)
        : roundNumForCheck === 1 && submission.status !== "draft")
  );

  if (!submission || !isRoundSubmitted) {
    const err = new Error(
      `No submitted Round ${roundNumForCheck} submission found for this team. The team must officially submit before AI evaluation can run.`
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

  if (existingReport && ["completed", "partial"].includes(existingReport.status)) {
    // Compare round-scoped submission timestamp so editing a Round 2 draft never triggers Round 1 regeneration!
    const roundSubForTime = (submission.roundSubmissions || []).find(
      (rs) => Number(rs.roundNumber) === Number(reviewRound.roundNumber) || String(rs.round) === String(reviewRound._id)
    );
    const roundTimeRaw = roundSubForTime
      ? (roundSubForTime.updatedAt || roundSubForTime.submittedAt || null)
      : (Number(reviewRound.roundNumber || 1) === Number(submission.roundNumber || 1) ? submission.updatedAt : null);
    const submissionModTime = roundTimeRaw ? new Date(roundTimeRaw).getTime() : 0;
    const reportGenTime = existingReport.generatedAt ? new Date(existingReport.generatedAt).getTime() : 0;
    const isSubmissionUpdated = submissionModTime > (reportGenTime + 1000);

    if (options.force || options.regenerate || isSubmissionUpdated) {
      return await regenerateAIReport(hackathonId, teamId, judgeId, options);
    }

    const err = new Error(
      "An AI report has already been generated for this team in this round. " +
      "Use regenerateAIReport() to intentionally rerun the evaluation."
    );
    err.statusCode = 400;
    err.code = "REPORT_ALREADY_EXISTS";
    throw err;
  }

  // ──────────────────────────────────────────
  // Create or update the AIReport document
  // Set status to "pending" before running AI
  // so concurrent requests don't double-evaluate
  // ──────────────────────────────────────────
  if (
    existingReport &&
    existingReport.status === "pending" &&
    !options.force &&
    !options.regenerate &&
    existingReport.updatedAt &&
    Date.now() - new Date(existingReport.updatedAt).getTime() < 120000
  ) {
    const err = new Error("An AI evaluation is already in progress for this team in this round.");
    err.statusCode = 409;
    err.code = "EVALUATION_IN_PROGRESS";
    throw err;
  }

  let report;

  if (existingReport) {
    // Update existing failed or stale pending report while resetting stale failure/semantic fields
    existingReport.status = "pending";
    existingReport.criterionScores = [];
    existingReport.totalScore = null;
    existingReport.overallFeedback = "";
    existingReport.failedCriterion = null;
    existingReport.failureCode = null;
    existingReport.recoverable = null;
    existingReport.failureReason = null;
    existingReport.howToFix = null;
    existingReport.conflicts = [];
    existingReport.disagreementDetails = null;
    existingReport.exceptionFlags = [];
    existingReport.submissionRequirementCoverage = [];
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

  // Track evaluation job lifecycle
  let evalJob = null;
  try {
    evalJob = await EvaluationJob.create({
      jobId: `job-${reviewRound._id}-${teamId}-${Date.now()}`,
      hackathon: hackathonId,
      reviewRound: reviewRound._id,
      team: teamId,
      submission: submission._id,
      status: "running",
      startedAt: new Date(),
      createdBy: judgeId?._id || judgeId,
    });
  } catch (jErr) {
    console.warn(`[aiEvaluationService] EvaluationJob create note: ${jErr.message}`);
  }

  // ──────────────────────────────────────────
  // Run the AI evaluation
  // ──────────────────────────────────────────
  let evaluationResult;
  let finalStatus = "completed";

  try {
    evaluationResult = await runEvaluationForTeam(team, submission, reviewRound, { ...options, actorId: judgeId });
  } catch (evalError) {
    await handleAIReportFailure({
      error: evalError,
      messagePrefix: "AI evaluation failed",
      fallbackStatus: 500,
      evalJob,
      report,
      preservePriorReport: false,
      hackathonId,
      roundId: reviewRound._id,
      teamId,
      teamName: team.teamName,
      submissionId: submission._id,
    });
  }

  // Validate response from AI service
  if (!evaluationResult || typeof evaluationResult !== "object") {
    await handleAIReportFailure({
      error: Object.assign(new Error("AI evaluation returned an invalid or empty response payload."), { statusCode: 502 }),
      messagePrefix: "",
      fallbackStatus: 502,
      evalJob,
      report,
      preservePriorReport: false,
      hackathonId,
      roundId: reviewRound._id,
      teamId,
      teamName: team.teamName,
      submissionId: submission._id,
    });
  }

  // Determine raw score from response contracts (total_score, totalScore, score)
  // Preserve explicit null on Round 2 insufficient-evidence reports!
  let rawScore = null;
  if (typeof evaluationResult.totalScore === "number" && !isNaN(evaluationResult.totalScore)) {
    rawScore = evaluationResult.totalScore;
  } else if (typeof evaluationResult.total_score === "number" && !isNaN(evaluationResult.total_score)) {
    rawScore = evaluationResult.total_score;
  } else if (typeof evaluationResult.score === "number" && !isNaN(evaluationResult.score)) {
    rawScore = evaluationResult.score;
  }

  const isNullAllowed =
    ["insufficient_evidence", "partial_unverified_execution", "not_assessed"].includes(
      evaluationResult.evaluationCompleteness
    ) && (evaluationResult.totalScore === null || evaluationResult.totalScore === undefined);

  if (evaluationResult.status === "failed") {
    await handleAIReportFailure({
      error: Object.assign(new Error(evaluationResult.overallFeedback || "AI evaluation failed."), {
        statusCode: evaluationResult.statusCode || 502,
        exceptionType: "ai_service_failure",
      }),
      messagePrefix: "",
      fallbackStatus: 502,
      evalJob,
      report,
      preservePriorReport: false,
      hackathonId,
      roundId: reviewRound._id,
      teamId,
      teamName: team.teamName,
      submissionId: submission._id,
      clearTotalScore: true,
    });
  }

  if (!isNullAllowed && (rawScore === null || isNaN(rawScore) || !isFinite(rawScore))) {
    await handleAIReportFailure({
      error: Object.assign(new Error("AI evaluation returned a missing or non-numeric total score."), {
        statusCode: 502,
        exceptionType: "invalid_output",
      }),
      messagePrefix: "",
      fallbackStatus: 502,
      evalJob,
      report,
      preservePriorReport: false,
      hackathonId,
      roundId: reviewRound._id,
      teamId,
      teamName: team.teamName,
      submissionId: submission._id,
      exceptionFlags: ["invalid_output"],
    });
  }

  const { normalizedCriterionScores, normalizedTotalScore } = normalizeReportCriteriaAndTotal({
    evaluationResult,
    reviewRound,
    rawScore,
    isNullAllowed,
  });

  const hasFailedCriterion = normalizedCriterionScores.some(
    (c) => c.confidence === 0.0 && c.verified !== false
  );
  if (evaluationResult.statusOverride) {
    finalStatus = evaluationResult.statusOverride;
  } else if (hasFailedCriterion) {
    finalStatus = "failed";
  }

  // ──────────────────────────────────────────
  // Persist the completed (or failed extraction) report
  // ──────────────────────────────────────────
  const completedReport = await AIReport.findByIdAndUpdate(
    report._id,
    {
      $set: {
        criterionScores: normalizedCriterionScores,
        totalScore: normalizedTotalScore,
        overallFeedback: evaluationResult.overallFeedback || "AI evaluation completed.",
        recommendation: normalizeRecommendation(evaluationResult.recommendation),
        recommendationReason: evaluationResult.recommendationReason || "",
        evaluationPrompt: evaluationResult.evaluationPrompt || "Multi-Agent Verification Pipeline",
        providerResponseId: evaluationResult.providerResponseId || "",
        generationTimeMs: evaluationResult.generationTimeMs || 0,
        retryCount: evaluationResult.retryCount || 0,
        status: finalStatus,
        generatedAt: new Date(),
        validationModeUsed: evaluationResult.validationModeUsed || "evaluate_all",
        failedCriterion: evaluationResult.failedCriterion || null,
        failureCode: evaluationResult.failureCode || null,
        recoverable: typeof evaluationResult.recoverable === "boolean" ? evaluationResult.recoverable : null,
        failureReason: evaluationResult.failureReason || null,
        howToFix: evaluationResult.howToFix || null,
        conflicts: evaluationResult.conflicts || [],
        overallConfidence:
          evaluationResult.overallConfidence === null
            ? null
            : normalizeConfidence(evaluationResult.overallConfidence, 0.85),
        evaluationTarget: evaluationResult.evaluationTarget || {},
        executiveSummary: evaluationResult.executiveSummary || {},
        requirementsMatrix: evaluationResult.requirementsMatrix || [],
        buildAndExecution: evaluationResult.buildAndExecution || {},
        algorithmAndModel: evaluationResult.algorithmAndModel || {},
        originality: evaluationResult.originality || {},
        findings: evaluationResult.findings || [],
        reproducibility: evaluationResult.reproducibility || {},
        limitations: evaluationResult.limitations || [],
        multiAgentReport: evaluationResult.multiAgentReport || null,
        domain: evaluationResult.domain || reviewRound.evaluationDomain || "Full-stack Development",
        rubricVersion: evaluationResult.rubricVersion || reviewRound.rubricVersion || "rubric-v3.0",
        modelVersion: evaluationResult.modelVersion || "hackhub-round1-7req-v3.0",
        agentOutputs: evaluationResult.agentOutputs || [],
        confidenceBreakdown: evaluationResult.confidenceBreakdown || {},
        agentDisagreementScore: evaluationResult.agentDisagreementScore || 0,
        missingInformation: evaluationResult.missingInformation || [],
        improvementSuggestions: evaluationResult.improvementSuggestions || [],
        exceptionFlags: evaluationResult.exceptionFlags || [],
        assignedProblemSnapshot: evaluationResult.assignedProblemSnapshot || null,
        sevenRequirements: evaluationResult.sevenRequirements || null,
        presentationCompleteness: evaluationResult.presentationCompleteness || null,
        contentQualityReport: evaluationResult.contentQualityReport || null,
        problemAlignment: evaluationResult.problemAlignment || null,
        problemUnderstanding: evaluationResult.problemUnderstanding || null,
        evidenceBreakdown: evaluationResult.evidenceBreakdown || null,
        submissionRequirementCoverage: evaluationResult.submissionRequirementCoverage || [],
        disagreementDetails: evaluationResult.disagreementDetails || null,
        crossRequirementConsistency: evaluationResult.crossRequirementConsistency || null,
        technicalFeasibility: evaluationResult.technicalFeasibility || null,
        technicalConcerns: evaluationResult.technicalConcerns || [],
        roundNumber: evaluationResult.roundNumber || reviewRound.roundNumber || 1,
        executionJob: evaluationResult.executionJob || null,
        repositoryMetadata: evaluationResult.repositoryMetadata || null,
        executionSummary: evaluationResult.executionSummary || null,
        repoIntelligence: evaluationResult.repoIntelligence || null,
        round2Report: evaluationResult.round2Report || null,
        evaluationCompleteness: evaluationResult.evaluationCompleteness || "",
        extractionAttemptId: evaluationResult.extractionAttemptId || "",
        extractionDurationMs: evaluationResult.extractionDurationMs || 0,
        scoredMax: evaluationResult.scoredMax ?? null,
        unverifiedMax: evaluationResult.unverifiedMax ?? 0,
        verifiedCoveragePct: evaluationResult.verifiedCoveragePct ?? 100,
        claimedVsImplementedMatrix: evaluationResult.claimedVsImplementedMatrix || [],
        mentorFeedbackUsed: evaluationResult.mentorFeedbackUsed || null,
        sourceAttributionSummary: evaluationResult.sourceAttributionSummary || null,
      },
    },
    { new: true, runValidators: true }
  )
    .populate("team", "teamName teamNumber")
    .populate("submission", "title")
    .populate("reviewRound", "title roundNumber evaluationCriteria evaluatorType roundMode evaluationDomain rubricVersion scoringScale");

  // Check database update result and verify persistence
  if (!completedReport) {
    const dbErr = new Error("Database persistence failed: AI report could not be updated.");
    dbErr.statusCode = 500;
    if (evalJob) {
      try { await evalJob.markFailed(dbErr); } catch (_) {}
    }
    throw dbErr;
  }

  const verifiedReport = await AIReport.findById(completedReport._id);
  if (!verifiedReport || verifiedReport.totalScore !== normalizedTotalScore) {
    const verifyErr = new Error("Database persistence verification failed: saved score mismatch.");
    verifyErr.statusCode = 500;
    if (evalJob) {
      try { await evalJob.markFailed(verifyErr); } catch (_) {}
    }
    throw verifyErr;
  }

  if (evalJob) {
    try {
      if (finalStatus === "failed") {
        await evalJob.markFailed(
          new Error(completedReport.failureReason || "Document extraction or AI evaluation failed.")
        );
      } else {
        await evalJob.markCompleted(
          {
            totalScore: completedReport.totalScore,
            percentage: completedReport.multiAgentReport?.percentage || null,
            recommendation: completedReport.recommendation,
            overallConfidence: completedReport.overallConfidence,
            keyStrengthsCount: completedReport.executiveSummary?.verifiedCapabilities?.length || 0,
            criticalWeaknessesCount: completedReport.executiveSummary?.majorGaps?.length || 0,
          },
          completedReport._id,
          completedReport.generationTimeMs
        );
      }
    } catch (jErr) {
      console.warn(`[aiEvaluationService] EvaluationJob complete note: ${jErr.message}`);
    }
  }

  // Link newly generated AIReport to any existing Judgment for this team & round
  try {
    const Judgment = require("../models/Judgment");
    await Judgment.updateMany(
      { reviewRound: completedReport.reviewRound, team: completedReport.team },
      {
        $set: {
          aiReport: completedReport._id,
          aiRecommendationAtDecision: completedReport.recommendation,
        },
      }
    );
  } catch (jLinkErr) {
    console.warn(`[aiEvaluationService] Could not link AIReport to Judgment: ${jLinkErr.message}`);
  }

  await syncEvaluationExceptions({
    hackathonId,
    roundId: reviewRound._id,
    teamId,
    submissionId: submission._id,
    aiReportId: completedReport._id,
    exceptionFlags: completedReport.exceptionFlags || [],
    agentOutputs: completedReport.agentOutputs || [],
  });
  await markQualificationPreviewsStale(hackathonId, reviewRound._id, `AI evaluation completed for team ${team.teamName}`);

  return completedReport;
};


// =============================================
// 2. generateAllAIReports
// =============================================
// @desc   Batch evaluate ALL submitted teams in
//         the currently active review round
// @access Judge or Organizer
//
// Runs generateAIReport() for each team that:
//   - Has a submitted submission
//   - Does NOT already have a completed report
//
// Returns a summary instead of all reports
// (reports can be individually fetched via getAIReport).
const generateAllAIReports = async (hackathonId, judgeId, options = {}) => {
  // GUARD 1: Hackathon + assignment
  const hackathon = await verifyJudgeAssignment(hackathonId, judgeId);

  // GUARD 2: Active round (or explicit round option)
  const reviewRound = await verifyActiveReviewRound(hackathon, options);

  // Role-separation guard: Round 1 AI evaluation is controlled exclusively by Organizer/Admin;
  // batch evaluation in any round checks round-role authorization per team during generateAIReport().
  if (Number(reviewRound.roundNumber || 1) === 1 || reviewRound.roundType === "preliminary") {
    const { assertOrganizerCanControlAI } = require("./roundRoleService");
    await assertOrganizerCanControlAI(hackathonId, reviewRound, judgeId);
  }

  // ── Find all eligible teams for this round ─
  const roundNum = Number(reviewRound.roundNumber || 1);
  const teamsQuery = {
    hackathon: hackathonId,
    status: "active",
    ...(roundNum > 1 ? { currentQualifiedRound: { $gte: roundNum } } : {}),
  };
  const teams = await Team.find(teamsQuery);

  if (teams.length === 0) {
    const err = new Error("No active teams found for this hackathon.");
    err.statusCode = 404;
    throw err;
  }

  // ── Find teams that already have completed/partial reports ──
  const existingCompleted = await AIReport.find({
    reviewRound: reviewRound._id,
    status: { $in: ["completed", "partial"] },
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
      await generateAIReport(hackathonId, team._id, judgeId, { ...options, roundId: reviewRound._id });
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

  // Transition round lifecycle to qualification_pending only when all eligible teams finished without pending/failures
  if (
    results.total > 0 &&
    results.failed === 0 &&
    results.evaluated + results.skipped >= results.total
  ) {
    try {
      const { markRoundEvaluationCompleted } = require("./roundLifecycleService");
      await markRoundEvaluationCompleted(hackathonId, reviewRound._id, judgeId);
    } catch (lcErr) {
      console.warn("[aiEvaluationService] Lifecycle completion sync note:", lcErr.message);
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
const getAIReport = async (hackathonId, teamId, judgeId, options = {}) => {
  // GUARD 1: Hackathon + assignment
  await verifyJudgeAssignment(hackathonId, judgeId);

  const hackathon = await Hackathon.findById(hackathonId);
  if (!hackathon) {
    const err = new Error("Hackathon not found.");
    err.statusCode = 404;
    throw err;
  }

  let roundId = options.roundId || null;
  if (!roundId && options.roundNumber) {
    const r = await ReviewRound.findOne({
      hackathon: hackathonId,
      roundNumber: Number(options.roundNumber),
    });
    if (r) roundId = r._id;
  }
  if (!roundId && hackathon.currentReviewRound) {
    roundId = hackathon.currentReviewRound;
  }

  const query = {
    hackathon: hackathonId,
    team: teamId,
  };
  if (roundId) {
    query.reviewRound = roundId;
  }

  const report = await AIReport.findOne(query)
    .sort({ updatedAt: -1 })
    .populate("reviewRound", "title roundNumber evaluationCriteria evaluatorType roundMode")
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
const regenerateAIReport = async (hackathonId, teamId, judgeId, options = {}) => {
  // GUARD 1: Hackathon + assignment
  const hackathon = await verifyJudgeAssignment(hackathonId, judgeId);

  // GUARD 2: Active round (with round options support)
  const reviewRound = await verifyActiveReviewRound(hackathon, options);

  // Role-separation guard: Round 1 AI regeneration is controlled exclusively by Organizer/Admin,
  // and Round 2+ judges must still pass mentor COI validation unless caller is organizer/admin.
  const actorUid = String(judgeId?._id || judgeId || "");
  const isHackathonOwner = hackathon.organizer && String(hackathon.organizer) === actorUid;
  const isActorAdmin = judgeId?.role === "admin";
  if (Number(reviewRound.roundNumber || 1) === 1 || reviewRound.roundType === "preliminary") {
    const { assertOrganizerCanControlAI } = require("./roundRoleService");
    await assertOrganizerCanControlAI(hackathonId, reviewRound, judgeId);
  } else if (!isHackathonOwner && !isActorAdmin) {
    const { hasMentorOrCOIConflict } = require("./roundRoleService");
    const hasConflict = await hasMentorOrCOIConflict(hackathonId, actorUid, teamId);
    if (hasConflict) {
      const err = new Error(
        "Conflict of interest: Round 1 mentors cannot regenerate AI evaluations for teams they mentored."
      );
      err.statusCode = 403;
      throw err;
    }
  }

  // GUARD 3: Team exists
  const team = await Team.findOne({ _id: teamId, hackathon: hackathonId });
  if (!team) {
    const err = new Error("Team not found in this hackathon.");
    err.statusCode = 404;
    throw err;
  }

  // GUARD 4: Submitted submission for the target round
  const submission = await Submission.findOne({
    team: teamId,
    hackathon: hackathonId,
  });
  const roundNumRegen = Number(reviewRound.roundNumber || 1);
  const matchingRegenSub = submission
    ? (submission.roundSubmissions || []).find(
        (rs) => Number(rs.roundNumber) === roundNumRegen || String(rs.round) === String(reviewRound._id)
      )
    : null;
  const isRegenRoundSubmitted = Boolean(
    submission &&
      (matchingRegenSub
        ? ["submitted", "evaluated"].includes(matchingRegenSub.status)
        : roundNumRegen === 1 && submission.status !== "draft")
  );
  if (!submission || !isRegenRoundSubmitted) {
    const err = new Error(
      `No submitted Round ${roundNumRegen} submission found. Cannot regenerate without a submitted round entry.`
    );
    err.statusCode = 400;
    throw err;
  }

  // Preserve any prior successful ("completed" / "partial") report untouched until replacement succeeds!
  const priorReport = await AIReport.findOne({ reviewRound: reviewRound._id, team: teamId });
  const preservePriorSuccessfulReport = Boolean(
    priorReport && ["completed", "partial"].includes(priorReport.status)
  );

  let report = priorReport;
  if (!preservePriorSuccessfulReport) {
    report = await AIReport.findOneAndUpdate(
      { reviewRound: reviewRound._id, team: teamId },
      {
        $set: {
          status: "pending",
          criterionScores: [],
          totalScore: null,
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
          executionJob: null,
          executionSummary: null,
          round2Report: null,
          claimedVsImplementedMatrix: [],
          mentorFeedbackUsed: null,
          sourceAttributionSummary: null,
          evaluationCompleteness: "",
          scoredMax: null,
          unverifiedMax: 0,
          verifiedCoveragePct: 100,
          failedCriterion: null,
          failureCode: null,
          recoverable: null,
          failureReason: null,
          howToFix: null,
          conflicts: [],
          disagreementDetails: null,
          exceptionFlags: [],
          assignedProblemSnapshot: null,
          sevenRequirements: null,
          presentationCompleteness: null,
          submissionRequirementCoverage: [],
          contentQualityReport: null,
          problemAlignment: null,
          problemUnderstanding: null,
          evidenceBreakdown: null,
          crossRequirementConsistency: null,
          technicalFeasibility: null,
          technicalConcerns: [],
          agentOutputs: [],
          missingInformation: [],
          improvementSuggestions: [],
        },
      },
      { upsert: true, new: true }
    );
  }

  // Run the evaluation
  let evalJob = null;
  try {
    evalJob = await EvaluationJob.create({
      jobId: `job-regen-${reviewRound._id}-${teamId}-${Date.now()}`,
      hackathon: hackathonId,
      reviewRound: reviewRound._id,
      team: teamId,
      submission: submission._id,
      status: "running",
      startedAt: new Date(),
      createdBy: judgeId?._id || judgeId,
    });
  } catch (jErr) {
    console.warn(`[aiEvaluationService] EvaluationJob create note: ${jErr.message}`);
  }

  let evaluationResult;
  try {
    evaluationResult = await runEvaluationForTeam(team, submission, reviewRound, { ...options, actorId: judgeId });
  } catch (evalError) {
    await handleAIReportFailure({
      error: evalError,
      messagePrefix: "Regeneration failed",
      fallbackStatus: 500,
      evalJob,
      report,
      preservePriorReport: preservePriorSuccessfulReport,
      hackathonId,
      roundId: reviewRound._id,
      teamId,
      teamName: team.teamName,
      submissionId: submission._id,
    });
  }

  // Validate response from AI service
  if (!evaluationResult || typeof evaluationResult !== "object") {
    await handleAIReportFailure({
      error: Object.assign(new Error("AI evaluation returned an invalid or empty response payload."), { statusCode: 502 }),
      messagePrefix: "",
      fallbackStatus: 502,
      evalJob,
      report,
      preservePriorReport: preservePriorSuccessfulReport,
      hackathonId,
      roundId: reviewRound._id,
      teamId,
      teamName: team.teamName,
      submissionId: submission._id,
    });
  }

  // Determine raw score from response contracts (total_score, totalScore, score)
  // Preserve explicit null on Round 2 insufficient-evidence reports!
  let rawScore = null;
  if (typeof evaluationResult.totalScore === "number" && !isNaN(evaluationResult.totalScore)) {
    rawScore = evaluationResult.totalScore;
  } else if (typeof evaluationResult.total_score === "number" && !isNaN(evaluationResult.total_score)) {
    rawScore = evaluationResult.total_score;
  } else if (typeof evaluationResult.score === "number" && !isNaN(evaluationResult.score)) {
    rawScore = evaluationResult.score;
  }

  const isNullAllowed =
    ["insufficient_evidence", "partial_unverified_execution", "not_assessed"].includes(
      evaluationResult.evaluationCompleteness
    ) && (evaluationResult.totalScore === null || evaluationResult.totalScore === undefined);

  if (evaluationResult.status === "failed") {
    await handleAIReportFailure({
      error: Object.assign(new Error(evaluationResult.overallFeedback || "AI evaluation failed."), {
        statusCode: evaluationResult.statusCode || 502,
        exceptionType: "ai_service_failure",
      }),
      messagePrefix: "",
      fallbackStatus: 502,
      evalJob,
      report,
      preservePriorReport: preservePriorSuccessfulReport,
      hackathonId,
      roundId: reviewRound._id,
      teamId,
      teamName: team.teamName,
      submissionId: submission._id,
      clearTotalScore: true,
    });
  }

  if (!isNullAllowed && (rawScore === null || isNaN(rawScore) || !isFinite(rawScore))) {
    await handleAIReportFailure({
      error: Object.assign(new Error("AI evaluation returned a missing or non-numeric total score."), {
        statusCode: 502,
        exceptionType: "invalid_output",
      }),
      messagePrefix: "",
      fallbackStatus: 502,
      evalJob,
      report,
      preservePriorReport: preservePriorSuccessfulReport,
      hackathonId,
      roundId: reviewRound._id,
      teamId,
      teamName: team.teamName,
      submissionId: submission._id,
      exceptionFlags: ["invalid_output"],
    });
  }

  const { normalizedCriterionScores, normalizedTotalScore } = normalizeReportCriteriaAndTotal({
    evaluationResult,
    reviewRound,
    rawScore,
    isNullAllowed,
  });

  const hasFailedCriterion = normalizedCriterionScores.some(
    (c) => c.confidence === 0.0 && c.verified !== false
  );
  const finalStatus = evaluationResult.statusOverride
    ? evaluationResult.statusOverride
    : hasFailedCriterion
    ? "failed"
    : "completed";

  const completedReport = await AIReport.findByIdAndUpdate(
    report._id,
    {
      $set: {
        criterionScores: normalizedCriterionScores,
        totalScore: normalizedTotalScore,
        overallFeedback: evaluationResult.overallFeedback || "AI evaluation completed.",
        recommendation: normalizeRecommendation(evaluationResult.recommendation),
        evaluationPrompt: evaluationResult.evaluationPrompt || "Multi-Agent Verification Pipeline",
        providerResponseId: evaluationResult.providerResponseId || "",
        generationTimeMs: evaluationResult.generationTimeMs || 0,
        retryCount: evaluationResult.retryCount || 0,
        status: finalStatus,
        generatedAt: new Date(),
        validationModeUsed: evaluationResult.validationModeUsed || "evaluate_all",
        failedCriterion: evaluationResult.failedCriterion || null,
        failureCode: evaluationResult.failureCode || null,
        recoverable: typeof evaluationResult.recoverable === "boolean" ? evaluationResult.recoverable : null,
        failureReason: evaluationResult.failureReason || null,
        howToFix: evaluationResult.howToFix || null,
        conflicts: evaluationResult.conflicts || [],
        overallConfidence:
          evaluationResult.overallConfidence === null
            ? null
            : normalizeConfidence(evaluationResult.overallConfidence, 0.85),
        evaluationTarget: evaluationResult.evaluationTarget || {},
        executiveSummary: evaluationResult.executiveSummary || {},
        requirementsMatrix: evaluationResult.requirementsMatrix || [],
        buildAndExecution: evaluationResult.buildAndExecution || {},
        algorithmAndModel: evaluationResult.algorithmAndModel || {},
        originality: evaluationResult.originality || {},
        findings: evaluationResult.findings || [],
        reproducibility: evaluationResult.reproducibility || {},
        limitations: evaluationResult.limitations || [],
        multiAgentReport: evaluationResult.multiAgentReport || null,
        domain: evaluationResult.domain || reviewRound.evaluationDomain || "Full-stack Development",
        rubricVersion: evaluationResult.rubricVersion || reviewRound.rubricVersion || "rubric-v3.0",
        modelVersion:
          evaluationResult.modelVersion ||
          (roundNumRegen >= 2 ? "hackhub-round2-8agent-heuristic_fallback" : "hackhub-round1-7req-v3.0"),
        recommendationReason: evaluationResult.recommendationReason || "",
        agentOutputs: evaluationResult.agentOutputs || [],
        confidenceBreakdown: evaluationResult.confidenceBreakdown || {},
        agentDisagreementScore: evaluationResult.agentDisagreementScore || 0,
        missingInformation: evaluationResult.missingInformation || [],
        improvementSuggestions: evaluationResult.improvementSuggestions || [],
        exceptionFlags: evaluationResult.exceptionFlags || [],
        assignedProblemSnapshot: evaluationResult.assignedProblemSnapshot || null,
        sevenRequirements: evaluationResult.sevenRequirements || null,
        presentationCompleteness: evaluationResult.presentationCompleteness || null,
        contentQualityReport: evaluationResult.contentQualityReport || null,
        problemAlignment: evaluationResult.problemAlignment || null,
        problemUnderstanding: evaluationResult.problemUnderstanding || null,
        evidenceBreakdown: evaluationResult.evidenceBreakdown || null,
        submissionRequirementCoverage: evaluationResult.submissionRequirementCoverage || [],
        disagreementDetails: evaluationResult.disagreementDetails || null,
        crossRequirementConsistency: evaluationResult.crossRequirementConsistency || null,
        technicalFeasibility: evaluationResult.technicalFeasibility || null,
        technicalConcerns: evaluationResult.technicalConcerns || [],
        roundNumber: evaluationResult.roundNumber || reviewRound.roundNumber || 1,
        executionJob: evaluationResult.executionJob || null,
        repositoryMetadata: evaluationResult.repositoryMetadata || null,
        executionSummary: evaluationResult.executionSummary || null,
        repoIntelligence: evaluationResult.repoIntelligence || null,
        round2Report: evaluationResult.round2Report || null,
        evaluationCompleteness: evaluationResult.evaluationCompleteness || "",
        extractionAttemptId: evaluationResult.extractionAttemptId || "",
        extractionDurationMs: evaluationResult.extractionDurationMs || 0,
        scoredMax: evaluationResult.scoredMax ?? null,
        unverifiedMax: evaluationResult.unverifiedMax ?? 0,
        verifiedCoveragePct: evaluationResult.verifiedCoveragePct ?? 100,
        claimedVsImplementedMatrix: evaluationResult.claimedVsImplementedMatrix || [],
        mentorFeedbackUsed: evaluationResult.mentorFeedbackUsed || null,
        sourceAttributionSummary: evaluationResult.sourceAttributionSummary || null,
      },
    },
    { new: true, runValidators: true }
  )
    .populate("team", "teamName teamNumber")
    .populate("submission", "title")
    .populate("reviewRound", "title roundNumber evaluationCriteria evaluatorType roundMode evaluationDomain rubricVersion scoringScale");

  // Check database update result and verify persistence
  if (!completedReport) {
    const dbErr = new Error("Database persistence failed: AI report could not be updated.");
    dbErr.statusCode = 500;
    if (evalJob) {
      try { await evalJob.markFailed(dbErr); } catch (_) {}
    }
    throw dbErr;
  }

  const verifiedReport = await AIReport.findById(completedReport._id);
  if (!verifiedReport || verifiedReport.totalScore !== normalizedTotalScore) {
    const verifyErr = new Error("Database persistence verification failed: saved score mismatch.");
    verifyErr.statusCode = 500;
    if (evalJob) {
      try { await evalJob.markFailed(verifyErr); } catch (_) {}
    }
    throw verifyErr;
  }

  if (evalJob) {
    try {
      if (finalStatus === "failed") {
        await evalJob.markFailed(
          new Error(completedReport.failureReason || "Document extraction or AI evaluation failed.")
        );
      } else {
        await evalJob.markCompleted(
          {
            totalScore: completedReport.totalScore,
            percentage: completedReport.multiAgentReport?.percentage || null,
            recommendation: completedReport.recommendation,
            overallConfidence: completedReport.overallConfidence,
            keyStrengthsCount: completedReport.executiveSummary?.verifiedCapabilities?.length || 0,
            criticalWeaknessesCount: completedReport.executiveSummary?.majorGaps?.length || 0,
          },
          completedReport._id,
          completedReport.generationTimeMs
        );
      }
    } catch (jErr) {
      console.warn(`[aiEvaluationService] EvaluationJob complete note: ${jErr.message}`);
    }
  }

  // Link newly generated AIReport to any existing Judgment for this team & round
  try {
    const Judgment = require("../models/Judgment");
    await Judgment.updateMany(
      { reviewRound: completedReport.reviewRound, team: completedReport.team },
      {
        $set: {
          aiReport: completedReport._id,
          aiRecommendationAtDecision: completedReport.recommendation,
        },
      }
    );
  } catch (jLinkErr) {
    console.warn(`[aiEvaluationService] Could not link AIReport to Judgment: ${jLinkErr.message}`);
  }

  await syncEvaluationExceptions({
    hackathonId,
    roundId: reviewRound._id,
    teamId,
    submissionId: submission._id,
    aiReportId: completedReport._id,
    exceptionFlags: completedReport.exceptionFlags || [],
    agentOutputs: completedReport.agentOutputs || [],
  });
  await markQualificationPreviewsStale(hackathonId, reviewRound._id, `AI evaluation regenerated for team ${team.teamName}`);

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
const getLeaderboard = async (hackathonId, userOrId, options = {}) => {
  // GUARD 1: Hackathon + assignment
  const hackathon = await verifyEvaluatorAccess(hackathonId, userOrId);

  let roundId = options.roundId || null;
  if (!roundId && options.roundNumber) {
    const r = await ReviewRound.findOne({
      hackathon: hackathonId,
      roundNumber: Number(options.roundNumber),
    });
    if (r) roundId = r._id;
  }
  if (!roundId) {
    roundId = hackathon.currentReviewRound;
  }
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
  // Exported helpers for Phase 3 testing and reuse
  MAX_EVAL_FILE_BYTES,
  hasReusableExtractedText,
  preparePresentationPayloadBytes,
};
