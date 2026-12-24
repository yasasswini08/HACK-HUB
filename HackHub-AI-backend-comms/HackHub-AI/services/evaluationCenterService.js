// =============================================
//      HackHub AI — Evaluation Center Service
// =============================================
// Manages Round 1 rubric configuration, Evaluation Center
// overview & exception review queue, document extraction
// retries, combined benchmark dataset curation & organizer
// reference approval, blind benchmarking, and model
// deployment / rollback governance.
// =============================================

const mongoose = require("mongoose");
const Hackathon = require("../models/Hackathon");
const ReviewRound = require("../models/ReviewRound");
const Team = require("../models/Team");
const Submission = require("../models/Submission");
const ProblemStatement = require("../models/ProblemStatement");
const AIReport = require("../models/AIReport");
const EvaluationException = require("../models/EvaluationException");
const EvaluationBatch = require("../models/EvaluationBatch");
const EvaluationJob = require("../models/EvaluationJob");
const QualificationRule = require("../models/QualificationRule");
const BenchmarkSample = require("../models/BenchmarkSample");
const BenchmarkRun = require("../models/BenchmarkRun");
const ModelVersion = require("../models/ModelVersion");
const QualificationPreview = require("../models/QualificationPreview");
const ExecutionJob = require("../models/ExecutionJob");
const MentorFeedback = require("../models/MentorFeedback");
const AuditLog = require("../models/AuditLog");
const githubService = require("./githubService");
const pythonAiClient = require("./pythonAiClient");
const aiEvaluationService = require("./aiEvaluationService");
const { readSubmissionFileBuffer, sanitizeInternalFileMeta } = require("../utils/submissionFileStorage");
const { normalizeServiceUrl } = require("../utils/serviceUrl");
const { resolveTimeZone } = require("../utils/roundSchedule");
const { round1ExtractionLimiter } = require("../utils/asyncConcurrencyLimiter");

const MAX_EVAL_FILE_BYTES = 20 * 1024 * 1024; // 20 MB hard cap matching upload & Tigris policy

const DOMAIN_RUBRIC_TEMPLATES = {
  "Full-stack Development": [
    {
      key: "problem_understanding",
      criterion: "Problem Understanding",
      description: "Clarity, urgency, and real-world grounding of the stated problem.",
      scoringGuidance: "Evaluate whether target pain points and user workflows are clearly evidenced.",
      weight: 20,
      maxScore: 20,
      mandatory: true,
      passingScore: 4,
    },
    {
      key: "innovation",
      criterion: "Innovation & Uniqueness",
      description: "Originality of concept and clear differentiation from existing solutions.",
      scoringGuidance: "Reward verifiable architectural or product novelty over vague uniqueness claims.",
      weight: 20,
      maxScore: 20,
      mandatory: false,
      passingScore: 3,
    },
    {
      key: "technical_feasibility",
      criterion: "Technical Feasibility",
      description: "Frontend, backend, API, database, security, and integration architecture.",
      scoringGuidance: "Check realism of system design, tech stack alignment, and delivery scope.",
      weight: 25,
      maxScore: 25,
      mandatory: true,
      passingScore: 4,
    },
    {
      key: "solution_quality",
      criterion: "Solution Quality",
      description: "Completeness, logical workflow, and functional clarity of proposed product.",
      scoringGuidance: "Evaluate end-to-end user journey and practical usability.",
      weight: 20,
      maxScore: 20,
      mandatory: false,
      passingScore: 3,
    },
    {
      key: "expected_impact",
      criterion: "Expected Impact",
      description: "Target user benefit, scalability, and measurable real-world outcome.",
      scoringGuidance: "Check evidence of adoption potential and quantifiable value.",
      weight: 15,
      maxScore: 15,
      mandatory: false,
      passingScore: 3,
    },
  ],
  "Frontend Development": [
    {
      key: "problem_understanding",
      criterion: "Problem Understanding",
      description: "User pain point definition and UI/UX problem framing.",
      scoringGuidance: "Check clarity of target audience and user journey bottlenecks.",
      weight: 20,
      maxScore: 20,
      mandatory: true,
      passingScore: 4,
    },
    {
      key: "innovation",
      criterion: "Innovation & Uniqueness",
      description: "Interaction originality, novel UX patterns, and visual workflow clarity.",
      scoringGuidance: "Evaluate interaction breakthroughs rather than cosmetic claims.",
      weight: 25,
      maxScore: 25,
      mandatory: false,
      passingScore: 3,
    },
    {
      key: "technical_feasibility",
      criterion: "Technical Feasibility",
      description: "Component architecture, state management, responsive & accessible design.",
      scoringGuidance: "Evaluate realistic frontend framework, performance, and API integration plan.",
      weight: 15,
      maxScore: 15,
      mandatory: true,
      passingScore: 4,
    },
    {
      key: "solution_quality",
      criterion: "Solution Quality & UX",
      description: "Usability, accessibility considerations, and completeness of user flows.",
      scoringGuidance: "Check wireframe/flow coherence and accessibility coverage.",
      weight: 25,
      maxScore: 25,
      mandatory: false,
      passingScore: 4,
    },
    {
      key: "expected_impact",
      criterion: "Expected Impact",
      description: "User engagement impact, adoption viability, and practical utility.",
      scoringGuidance: "Assess tangible improvement in user productivity or experience.",
      weight: 15,
      maxScore: 15,
      mandatory: false,
      passingScore: 3,
    },
  ],
  "Model Development": [
    {
      key: "problem_understanding",
      criterion: "Problem Formulation",
      description: "ML/AI task framing, baseline challenges, and problem significance.",
      scoringGuidance: "Assess alignment between business problem and ML task formulation.",
      weight: 15,
      maxScore: 15,
      mandatory: true,
      passingScore: 4,
    },
    {
      key: "innovation",
      criterion: "Innovation & Uniqueness",
      description: "Novelty in modeling, data pipeline, or hybrid architecture.",
      scoringGuidance: "Distinguish custom modeling improvements from generic wrapper prompts.",
      weight: 20,
      maxScore: 20,
      mandatory: false,
      passingScore: 3,
    },
    {
      key: "technical_feasibility",
      criterion: "Technical Feasibility",
      description: "Data strategy, compute realism, latency, and deployment viability.",
      scoringGuidance: "Verify data availability, leakage safeguards, and compute budget.",
      weight: 25,
      maxScore: 25,
      mandatory: true,
      passingScore: 4,
    },
    {
      key: "solution_quality",
      criterion: "Solution Quality",
      description: "End-to-end inference pipeline and practical integration.",
      scoringGuidance: "Evaluate how model predictions deliver actionable decisions.",
      weight: 15,
      maxScore: 15,
      mandatory: false,
      passingScore: 3,
    },
    {
      key: "technical_methodology",
      criterion: "Technical Methodology",
      description: "Model selection, training methodology, evaluation metrics & validation plan.",
      scoringGuidance: "Check rigorous train/val/test split design and objective metrics.",
      weight: 15,
      maxScore: 15,
      mandatory: true,
      passingScore: 4,
    },
    {
      key: "expected_impact",
      criterion: "Expected Impact",
      description: "Quantifiable operational improvement, reliability, and scale potential.",
      scoringGuidance: "Check realistic deployment impact and failure safeguards.",
      weight: 10,
      maxScore: 10,
      mandatory: false,
      passingScore: 3,
    },
  ],
};

const verifyOrganizerAccess = async (hackathonId, userOrId) => {
  const hackathon = await Hackathon.findById(hackathonId);
  if (!hackathon) {
    const err = new Error("Hackathon not found");
    err.statusCode = 404;
    throw err;
  }
  const uid = userOrId?._id ? userOrId._id.toString() : String(userOrId || "");
  const role = userOrId?.role;
  const isOwner = hackathon.organizer && hackathon.organizer.toString() === uid;
  if (!isOwner && role !== "admin") {
    const err = new Error("Not authorized. Organizer access required for this hackathon.");
    err.statusCode = 403;
    throw err;
  }
  return hackathon;
};

const verifyEvaluatorOrOrganizerAccess = async (hackathonId, userOrId) => {
  const hackathon = await Hackathon.findById(hackathonId);
  if (!hackathon) {
    const err = new Error("Hackathon not found");
    err.statusCode = 404;
    throw err;
  }
  const uid = userOrId?._id ? userOrId._id.toString() : String(userOrId || "");
  const role = userOrId?.role;
  const isOwner = hackathon.organizer && hackathon.organizer.toString() === uid;
  const isAssigned = Array.isArray(hackathon.assignedJudges) && hackathon.assignedJudges.some((j) => j.toString() === uid);
  if (!isOwner && !isAssigned && role !== "admin") {
    const err = new Error("Not authorized to view this hackathon's evaluation data.");
    err.statusCode = 403;
    throw err;
  }
  return hackathon;
};

const logAudit = async (hackathonId, roundId, actorId, action, details = {}) => {
  try {
    await AuditLog.create({
      hackathon: hackathonId,
      round: roundId || null,
      actor: actorId,
      action,
      details,
    });
  } catch (err) {
    console.warn(`[evaluationCenterService] AuditLog note (${action}): ${err.message}`);
  }
};

const getDomainRubricTemplates = () => ({
  domains: Object.keys(DOMAIN_RUBRIC_TEMPLATES),
  templates: DOMAIN_RUBRIC_TEMPLATES,
});

const validateWeightsTotal100 = (criteria = []) => {
  if (!Array.isArray(criteria) || criteria.length === 0) {
    return { valid: false, totalWeight: 0, message: "At least one evaluation criterion is required." };
  }
  const totalWeight = Math.round(
    criteria.reduce((sum, c) => sum + Number(c.weight ?? c.maxScore ?? 0), 0) * 100
  ) / 100;
  if (Math.abs(totalWeight - 100) > 0.01) {
    return {
      valid: false,
      totalWeight,
      message: `Evaluation criterion weights must total 100% (currently ${totalWeight}%).`,
    };
  }
  return { valid: true, totalWeight, message: "Criterion weights total 100%." };
};

const configureRound1Rubric = async (hackathonId, roundId, user, payload) => {
  await verifyOrganizerAccess(hackathonId, user);

  const round = await ReviewRound.findOne({ _id: roundId, hackathon: hackathonId });
  if (!round) {
    const err = new Error("Review round not found for this hackathon.");
    err.statusCode = 404;
    throw err;
  }

  const {
    evaluationDomain,
    evaluationCriteria,
    scoringScale,
    roundVisibility,
    mentorshipEnabled,
    exceptionRules,
    rubricVersion,
  } = payload;

  if (evaluationCriteria !== undefined) {
    const weightCheck = validateWeightsTotal100(evaluationCriteria);
    if (!weightCheck.valid) {
      const err = new Error(weightCheck.message);
      err.statusCode = 400;
      throw err;
    }

    round.evaluationCriteria = evaluationCriteria.map((c) => {
      const name = String(c.name || c.criterion || "Criterion").trim();
      const key =
        String(c.key || "")
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "_") ||
        name.toLowerCase().replace(/[^a-z0-9]+/g, "_");
      const w = Number(c.weight ?? c.maxScore ?? 20);
      return {
        key,
        name,
        criterion: name,
        description: String(c.description || ""),
        scoringGuidance: String(c.scoringGuidance || ""),
        weight: w,
        maxScore: w,
        passingScore: Number(c.passingScore ?? 0),
        mandatory: Boolean(c.mandatory),
      };
    });
    round.criteriaApproved = true;
    round.criteriaApprovedAt = new Date();
  }

  if (evaluationDomain) round.evaluationDomain = String(evaluationDomain).trim();
  if (scoringScale !== undefined && scoringScale !== null) {
    const rawScale =
      typeof scoringScale === "object"
        ? Number(scoringScale.max ?? scoringScale.min ?? 10)
        : Number(scoringScale);
    if (!Number.isNaN(rawScale) && rawScale > 0) {
      round.scoringScale = Math.max(5, Math.min(100, rawScale));
    }
  }
  if (roundVisibility) round.roundVisibility = roundVisibility;
  if (typeof mentorshipEnabled === "boolean") round.mentorshipEnabled = mentorshipEnabled;
  if (exceptionRules && typeof exceptionRules === "object") {
    round.exceptionRules = {
      ...(round.exceptionRules?.toObject ? round.exceptionRules.toObject() : round.exceptionRules || {}),
      ...exceptionRules,
    };
  }

  // Bump rubric version monotonically
  const prevVer = round.rubricVersion || "v1.0";
  if (rubricVersion) {
    round.rubricVersion = String(rubricVersion);
  } else {
    const numMatch = /^v(\d+)/.exec(prevVer);
    const nextNum = numMatch ? Number(numMatch[1]) + 1 : 2;
    round.rubricVersion = `v${nextNum}.0`;
  }

  await round.save();

  // Invalidate any existing qualification previews because rubric/weights changed
  await QualificationPreview.updateMany(
    { hackathon: hackathonId, reviewRound: round._id, isStale: false },
    { $set: { isStale: true, staleReason: "Round rubric configuration updated" } }
  );

  await logAudit(hackathonId, round._id, user._id, "CRITERIA_EDITED", {
    evaluationDomain: round.evaluationDomain,
    rubricVersion: round.rubricVersion,
    criteriaCount: round.evaluationCriteria.length,
  });

  return round;
};

const safeCheckProblemPool = async (hackathonId, hackathonDoc = null) => {
  const canQuery =
    mongoose.connection.readyState === 1 || ProblemStatement.exists !== mongoose.Model.exists;
  if (canQuery) {
    try {
      const hit = await ProblemStatement.exists({ hackathons: hackathonId, status: "active" });
      if (hit) return true;
    } catch (_) {}
  }
  return Boolean(
    hackathonDoc?.problemAllocationStatus === "confirmed" ||
      (Array.isArray(hackathonDoc?.problemStatements) && hackathonDoc.problemStatements.length > 0)
  );
};

const resolveRoundForHackathon = async (hackathonId, roundIdOrOpts = null, roundNumberArg = null) => {
  const roundId =
    roundIdOrOpts && typeof roundIdOrOpts === "object" && !mongoose.Types.ObjectId.isValid(roundIdOrOpts)
      ? roundIdOrOpts.roundId
      : roundIdOrOpts;
  const roundNumber =
    roundIdOrOpts && typeof roundIdOrOpts === "object" && !mongoose.Types.ObjectId.isValid(roundIdOrOpts)
      ? roundIdOrOpts.roundNumber
      : roundNumberArg;

  if (roundId) {
    const r = await ReviewRound.findOne({ _id: roundId, hackathon: hackathonId });
    if (r) return r;
  }
  if (roundNumber != null) {
    const byNum = await ReviewRound.findOne({ hackathon: hackathonId, roundNumber: Number(roundNumber) });
    if (byNum) return byNum;
  }
  const r1 = await ReviewRound.findOne({ hackathon: hackathonId, roundNumber: 1 });
  if (r1) return r1;
  return await ReviewRound.findOne({ hackathon: hackathonId }).sort({ roundNumber: 1 });
};

const ROUND2_AGENT_NAMES = [
  "Repository Intelligence Agent",
  "Problem Alignment Agent",
  "Code Quality Agent",
  "Technical Architecture Agent",
  "Execution & Testing Agent",
  "Security Agent",
  "Innovation & Implementation Agent",
  "Consensus & Evidence Coordinator",
];

const ROUND1_AGENT_NAMES = [
  "Document Intelligence Agent",
  "Problem Understanding Agent",
  "Innovation Analyzer",
  "Technical Feasibility Agent",
  "Solution Quality Agent",
  "Impact Analyzer",
  "Consensus & Evidence Verification Agent",
];

const getEvaluationCenterOverview = async (hackathonId, roundId, user, filters = {}) => {
  await verifyOrganizerAccess(hackathonId, user);
  const round = await resolveRoundForHackathon(hackathonId, roundId, filters.roundNumber);
  if (!round) {
    return {
      round: null,
      overview: {
        totalRegisteredTeams: 0,
        totalSubmissions: 0,
        pendingDocumentProcessing: 0,
        completedEvaluations: 0,
        pendingEvaluations: 0,
        failedEvaluations: 0,
        openExceptions: 0,
        averageScore: null,
        averageConfidence: null,
      },
      evaluations: [],
    };
  }

  const isRound2Plus = Number(round.roundNumber || 1) >= 2;
  const teamFilter = {
    hackathon: hackathonId,
    status: { $ne: "deleted" },
    ...(isRound2Plus ? { currentQualifiedRound: { $gte: Number(round.roundNumber) } } : {}),
  };

  const [hackathonDoc, teams, submissions, reports, openExceptionsCount, execJobs, mentorDocs] = await Promise.all([
    Hackathon.findById(hackathonId).select("problemStatement hackathonType problemAllocationStatus problemStatements").lean(),
    Team.find(teamFilter)
      .select("teamName teamNumber members assignedProblem isFinalized status currentQualifiedRound roundStatus")
      .populate(
        "assignedProblem",
        "code title summary description domain difficulty requiredSkills objectives functionalRequirements constraints expectedOutcome"
      )
      .lean(),
    Submission.find({ hackathon: hackathonId }).lean(),
    AIReport.find({ hackathon: hackathonId, reviewRound: round._id })
      .populate("team", "teamName teamNumber")
      .populate("submission", "title presentationFile")
      .lean(),
    EvaluationException.countDocuments({
      hackathon: hackathonId,
      reviewRound: round._id,
      status: { $in: ["open", "retrying"] },
    }),
    isRound2Plus
      ? ExecutionJob.find({ hackathon: hackathonId, roundNumber: Number(round.roundNumber) })
          .sort({ createdAt: -1 })
          .select("-logs")
          .lean()
      : Promise.resolve([]),
    isRound2Plus
      ? MentorFeedback.find({
          hackathon: hackathonId,
          $or: [{ reviewRound: round._id }, { roundNumber: Number(round.roundNumber) }],
        })
          .populate("mentor", "name email")
          .lean()
      : Promise.resolve([]),
  ]);
  const hasProblemPool = await safeCheckProblemPool(hackathonId, hackathonDoc);

  const submissionByTeam = new Map();
  for (const sub of submissions) {
    submissionByTeam.set(String(sub.team), sub);
  }
  const reportByTeam = new Map();
  for (const rep of reports) {
    const tid = rep.team?._id ? String(rep.team._id) : String(rep.team);
    reportByTeam.set(tid, rep);
  }
  const latestExecByTeam = new Map();
  for (const ej of execJobs || []) {
    const tid = String(ej.team);
    if (!latestExecByTeam.has(tid)) latestExecByTeam.set(tid, ej);
  }
  const mentorObsCountByTeam = new Map();
  for (const mf of mentorDocs || []) {
    const tid = String(mf.team);
    mentorObsCountByTeam.set(tid, (mentorObsCountByTeam.get(tid) || 0) + 1);
  }

  let submittedCount = 0;
  let pendingDocCount = 0;
  let completedCount = 0;
  let pendingEvalCount = 0;
  let failedEvalCount = 0;
  let partialEvalCount = 0;
  let scoreSum = 0;
  let scoredCount = 0;
  let confidenceSum = 0;

  const rows = [];

  for (const team of teams) {
    const tid = String(team._id);
    const sub = submissionByTeam.get(tid) || null;
    const roundSub = (sub?.roundSubmissions || []).find(
      (rs) => Number(rs.roundNumber) === Number(round.roundNumber) || String(rs.round) === String(round._id)
    );
    const hasSubmitted = Boolean(
      sub && (roundSub ? ["submitted", "evaluated"].includes(roundSub.status) : (!isRound2Plus && (sub.status === "submitted" || sub.status === "evaluated")))
    );
    if (hasSubmitted) submittedCount += 1;

    const presFile =
      roundSub?.presentationFile?.storageKey || roundSub?.presentationFile?.storedName
        ? roundSub.presentationFile
        : (!isRound2Plus ? sub?.presentationFile : null) || null;
    const docStatus = presFile?.extraction?.status || (presFile?.storageKey || presFile?.storedName ? "pending" : "missing");
    if (hasSubmitted && !isRound2Plus && (docStatus === "pending" || docStatus === "processing")) {
      pendingDocCount += 1;
    }

    const rep = reportByTeam.get(tid) || null;
    const evalStatus = rep?.status || (hasSubmitted ? "not_started" : "no_submission");
    if (evalStatus === "completed" || evalStatus === "partial") {
      if (evalStatus === "partial") partialEvalCount += 1;
      completedCount += 1;
      if (rep.totalScore !== null && rep.totalScore !== undefined && Number.isFinite(Number(rep.totalScore))) {
        scoreSum += Number(rep.totalScore);
        scoredCount += 1;
      }
      confidenceSum += Number(rep.overallConfidence || 0);
    } else if (evalStatus === "pending" || (hasSubmitted && evalStatus === "not_started")) {
      pendingEvalCount += 1;
    } else if (evalStatus === "failed") {
      failedEvalCount += 1;
    }

    const latestExec = latestExecByTeam.get(tid) || null;

    const resolvedProblem =
      team.assignedProblem && typeof team.assignedProblem === "object" && team.assignedProblem.title
        ? {
            _id: String(team.assignedProblem._id || ""),
            code: team.assignedProblem.code || "",
            title: team.assignedProblem.title,
            summary: team.assignedProblem.summary || "",
            description: team.assignedProblem.description || "",
            domain: team.assignedProblem.domain || "",
            difficulty: team.assignedProblem.difficulty || "",
            objectives: team.assignedProblem.objectives || [],
            functionalRequirements: team.assignedProblem.functionalRequirements || [],
            constraints: team.assignedProblem.constraints || "",
            expectedOutcome: team.assignedProblem.expectedOutcome || "",
          }
        : !hasProblemPool && hackathonDoc?.problemStatement
        ? {
            _id: "",
            code: "GENERAL",
            title: "Hackathon Problem Statement",
            summary: "",
            description: hackathonDoc.problemStatement,
            domain: hackathonDoc.hackathonType || "",
            difficulty: "",
            objectives: [],
            functionalRequirements: [],
            constraints: "",
            expectedOutcome: "",
          }
        : rep?.assignedProblemSnapshot || null;

    const ideaEval = rep?.multiAgentReport?.ideaEvaluation || null;
    const docIntel = ideaEval?.documentIntelligence || null;
    const domainVal =
      rep?.domain ||
      round.evaluationDomain ||
      resolvedProblem?.domain ||
      "Full-stack Development";

    const effectiveOcrStatus =
      docIntel?.ocrStatus ||
      presFile?.extraction?.ocrStatus ||
      (docStatus === "unsupported_ocr" ? "ocr_disabled" : "not_needed");
    const effectivePagesReq = Array.isArray(docIntel?.pagesRequiringOcr)
      ? docIntel.pagesRequiringOcr
      : Array.isArray(presFile?.extraction?.pagesRequiringOcr)
      ? presFile.extraction.pagesRequiringOcr
      : [];
    const effectivePagesProc = Array.isArray(docIntel?.pagesProcessedWithOcr)
      ? docIntel.pagesProcessedWithOcr
      : Array.isArray(presFile?.extraction?.pagesProcessedWithOcr)
      ? presFile.extraction.pagesProcessedWithOcr
      : [];
    const effectivePagesFailed = Array.isArray(docIntel?.pagesFailedOcr)
      ? docIntel.pagesFailedOcr
      : Array.isArray(presFile?.extraction?.pagesFailedOcr)
      ? presFile.extraction.pagesFailedOcr
      : [];
    const effectiveOcrActivated = Boolean(
      docIntel?.ocrActivated ||
        presFile?.extraction?.ocrAttempted ||
        effectivePagesReq.length > 0 ||
        (effectiveOcrStatus && !["not_needed", "pending", ""].includes(effectiveOcrStatus))
    );
    const effectiveNativeCompleted =
      docIntel?.nativeExtractionCompleted !== undefined
        ? Boolean(docIntel.nativeExtractionCompleted)
        : ["completed", "partial"].includes(docStatus);
    const effectiveWarnings =
      Array.isArray(presFile?.extraction?.warnings) && presFile.extraction.warnings.length > 0
        ? presFile.extraction.warnings
        : Array.isArray(docIntel?.processingWarnings)
        ? docIntel.processingWarnings
        : [];
    const effectiveErrors =
      Array.isArray(presFile?.extraction?.errors) && presFile.extraction.errors.length > 0
        ? presFile.extraction.errors
        : Array.isArray(docIntel?.processingErrors)
        ? docIntel.processingErrors
        : [];

    rows.push({
      teamId: tid,
      teamName: team.teamName,
      teamNumber: team.teamNumber,
      submissionId: sub?._id ? String(sub._id) : null,
      projectTitle: roundSub?.title || sub?.title || "Untitled Idea",
      hasSubmitted,
      submittedAt: roundSub?.submittedAt || sub?.submittedAt || null,
      assignedProblem: resolvedProblem,
      missingAssignedProblem: Boolean(hasProblemPool && !team.assignedProblem),
      fileId: presFile?.fileId || null,
      presentationFileName: presFile?.originalName || null,
      presentationFormat: presFile?.fileType || null,
      mimeType: presFile?.mimeType || null,
      sizeBytes: presFile?.sizeBytes || null,
      documentVersion: presFile?.documentVersion || roundSub?.version || sub?.version || 1,
      uploadedAt: presFile?.uploadedAt || null,
      documentStatus: docStatus,
      ocrRequired: Boolean(
        presFile?.extraction?.ocrRequired || docIntel?.ocrRequired || docStatus === "unsupported_ocr"
      ),
      nativeExtractionCompleted: effectiveNativeCompleted,
      ocrActivated: effectiveOcrActivated,
      ocrStatus: effectiveOcrStatus,
      ocrProvider: docIntel?.ocrProvider || presFile?.extraction?.ocrProvider || null,
      ocrModel: docIntel?.ocrModel || presFile?.extraction?.ocrModel || null,
      pagesRequiringOcr: effectivePagesReq,
      pagesProcessedWithOcr: effectivePagesProc,
      pagesFailedOcr: effectivePagesFailed,
      ocrTokenUsage: docIntel?.ocrTokenUsage || null,
      extractionWarnings: effectiveWarnings,
      extractionErrors: effectiveErrors,
      extractionAttemptId:
        docIntel?.extractionAttemptId ||
        rep?.extractionAttemptId ||
        presFile?.extraction?.extractionAttemptId ||
        "",
      extractionDurationMs:
        Number(
          docIntel?.processingDurationMs ||
            rep?.extractionDurationMs ||
            presFile?.extraction?.extractionDurationMs ||
            0
        ) || 0,
      extractionSlideCount:
        presFile?.extraction?.pageCount ||
        presFile?.extraction?.slides?.length ||
        docIntel?.metadata?.slideCount ||
        (Array.isArray(docIntel?.slides) ? docIntel.slides.length : 0),
      extractedPagesCount:
        Number(docIntel?.successfullyProcessedPagesOrSlides || 0) ||
        (Array.isArray(docIntel?.extractedPages) ? docIntel.extractedPages.length : 0) ||
        (Array.isArray(presFile?.extraction?.slides)
          ? presFile.extraction.slides.filter((s) => Boolean(String(s?.text || "").trim())).length
          : 0),
      domain: domainVal,
      aiReportId: rep?._id ? String(rep._id) : null,
      evaluationStatus: evalStatus,
      failedCriterion: rep?.failedCriterion || null,
      failureCode:
        rep?.failureCode ||
        docIntel?.failureCode ||
        presFile?.extraction?.failureCode ||
        null,
      recoverable:
        typeof rep?.recoverable === "boolean"
          ? rep.recoverable
          : typeof docIntel?.recoverable === "boolean"
          ? docIntel.recoverable
          : typeof presFile?.extraction?.recoverable === "boolean"
          ? presFile.extraction.recoverable
          : null,
      archiveStats:
        docIntel?.archiveStats ||
        presFile?.extraction?.archiveStats ||
        null,
      overallScore: ["completed", "partial"].includes(rep?.status) ? rep.totalScore : null,
      confidence: ["completed", "partial"].includes(rep?.status) ? rep.overallConfidence : null,
      githubLink: roundSub?.githubLink || (!isRound2Plus ? sub?.githubLink : "") || "",
      branch: roundSub?.branch || "",
      commitSha: rep?.repositoryMetadata?.commitSha || roundSub?.commitSha || "",
      demoLink: roundSub?.demoLink || sub?.demoLink || "",
      executionJobId: latestExec?.jobId || null,
      executionStatus: latestExec?.status || rep?.executionSummary?.status || null,
      buildStatus: latestExec?.buildResult?.status || rep?.executionSummary?.buildResult?.status || null,
      testStatus: latestExec?.testResult?.status || rep?.executionSummary?.testResult?.status || null,
      runtimeStatus: latestExec?.runtimeResult?.status || rep?.executionSummary?.runtimeResult?.status || null,
      evaluationCompleteness: rep?.evaluationCompleteness || "",
      scoredMax: rep?.scoredMax ?? null,
      unverifiedMax: rep?.unverifiedMax ?? 0,
      verifiedCoveragePct: rep?.verifiedCoveragePct ?? 100,
      round2Report: rep?.round2Report || null,
      executionSummary: rep?.executionSummary || null,
      repoIntelligence: rep?.repoIntelligence || null,
      claimedVsImplementedMatrix: rep?.claimedVsImplementedMatrix || [],
      mentorFeedbackUsed: rep?.mentorFeedbackUsed || null,
      mentorObservationsCount: mentorObsCountByTeam.get(tid) || 0,
      sourceAttributionSummary: rep?.sourceAttributionSummary || null,
      repositoryMetadata: rep?.repositoryMetadata || null,
      confidenceBreakdown: rep?.confidenceBreakdown || null,
      agentDisagreementScore: rep?.agentDisagreementScore ?? null,
      recommendation: rep?.recommendation || null,
      recommendationReason: rep?.recommendationReason || ideaEval?.recommendationReason || "",
      overallFeedback: rep?.overallFeedback || "",
      failureReason: rep?.failureReason || null,
      howToFix: rep?.howToFix || null,
      conflicts: rep?.conflicts || [],
      exceptionFlags: rep?.exceptionFlags || [],
      criterionScores: rep?.criterionScores || [],
      strengths: rep?.executiveSummary?.verifiedCapabilities || [],
      weaknesses: rep?.executiveSummary?.majorGaps || [],
      missingInformation: rep?.missingInformation || [],
      technicalConcerns: rep?.technicalConcerns || ideaEval?.technicalConcerns || [],
      improvementSuggestions: rep?.improvementSuggestions || [],
      sevenRequirements: rep?.sevenRequirements || ideaEval?.sevenRequirements || null,
      presentationCompleteness:
        rep?.presentationCompleteness || ideaEval?.presentationCompleteness || null,
      contentQualityReport:
        rep?.contentQualityReport || ideaEval?.contentQualityReport || null,
      problemAlignment: rep?.problemAlignment || ideaEval?.problemAlignment || null,
      problemUnderstanding: rep?.problemUnderstanding || ideaEval?.problemUnderstanding || null,
      evidenceBreakdown: rep?.evidenceBreakdown || ideaEval?.evidenceBreakdown || null,
      submissionRequirementCoverage:
        rep?.submissionRequirementCoverage || ideaEval?.submissionRequirementCoverage || [],
      disagreementDetails: rep?.disagreementDetails || ideaEval?.disagreementDetails || null,
      crossRequirementConsistency:
        rep?.crossRequirementConsistency || ideaEval?.crossRequirementConsistency || null,
      technicalFeasibility:
        rep?.technicalFeasibility || ideaEval?.technicalFeasibility || null,
      requirementsMatrix: rep?.requirementsMatrix || ideaEval?.requirementsMatrix || [],
      agentOutputs: rep?.agentOutputs || [],
      documentIntelligence: ideaEval?.documentIntelligence || null,
      evidenceValidation: ideaEval?.evidenceValidation || null,
      modelVersion: rep?.modelVersion || null,
      rubricVersion: rep?.rubricVersion || round.rubricVersion || "v1.0",
      generatedAt: rep?.generatedAt || null,
    });
  }

  let filteredRows = rows;
  if (filters.status) {
    filteredRows = filteredRows.filter((r) => r.evaluationStatus === filters.status);
  }
  if (filters.domain) {
    filteredRows = filteredRows.filter((r) => r.domain === filters.domain);
  }
  if (filters.onlyExceptions === true || filters.onlyExceptions === "true") {
    filteredRows = filteredRows.filter((r) => (r.exceptionFlags && r.exceptionFlags.length > 0) || r.evaluationStatus === "failed");
  }
  if (filters.search) {
    const q = String(filters.search).toLowerCase();
    filteredRows = filteredRows.filter(
      (r) =>
        r.teamName.toLowerCase().includes(q) ||
        (r.projectTitle && r.projectTitle.toLowerCase().includes(q))
    );
  }

  return {
    round,
    overview: {
      totalRegisteredTeams: teams.length,
      totalSubmissions: submittedCount,
      pendingDocumentProcessing: pendingDocCount,
      completedEvaluations: completedCount,
      partialEvaluations: partialEvalCount,
      pendingEvaluations: pendingEvalCount,
      failedEvaluations: failedEvalCount,
      openExceptions: openExceptionsCount,
      averageScore: scoredCount > 0 ? Math.round((scoreSum / scoredCount) * 100) / 100 : null,
      averageConfidence: completedCount > 0 ? Math.round((confidenceSum / completedCount) * 1000) / 1000 : null,
    },
    evaluations: filteredRows,
  };
};

const activeTeamRetries = new Map();

const retryTeamExtractionAndEvaluation = async (hackathonId, roundId, teamId, user, options = {}) => {
  await verifyOrganizerAccess(hackathonId, user);
  const round = await resolveRoundForHackathon(hackathonId, roundId, options.roundNumber);
  if (!round) {
    const err = new Error("Review round not found.");
    err.statusCode = 404;
    throw err;
  }

  const retryKey = `${String(hackathonId)}:${String(round._id)}:${String(teamId)}`;
  if (activeTeamRetries.has(retryKey)) {
    return await activeTeamRetries.get(retryKey);
  }

  const workPromise = (async () => {
    const submission = await Submission.findOne({ hackathon: hackathonId, team: teamId });
    if (!submission) {
      const err = new Error("No submission found for this team.");
      err.statusCode = 404;
      throw err;
    }

  const isRound2Plus = Number(round.roundNumber || 1) >= 2;
  const roundSub = (submission.roundSubmissions || []).find(
    (rs) => Number(rs.roundNumber) === Number(round.roundNumber) || String(rs.round) === String(round._id)
  );
  const presFile =
    roundSub?.presentationFile?.storageKey || roundSub?.presentationFile?.storedName
      ? roundSub.presentationFile
      : submission.presentationFile;

  let docIntelResult = null;
  let skipPresentationBinaryRead = false;
  let retryExtractionErrorMessage = "";

  const clearStalePresentationExtraction = (pf) => {
    if (!pf) return;
    if (!pf.extraction) pf.extraction = {};
    pf.extraction.extractedText = "";
    pf.extraction.extractedPreview = "";
    pf.extraction.pageCount = 0;
    pf.extraction.charCount = 0;
    pf.extraction.slides = [];
    pf.extraction.structuredMetadata = false;
    pf.extraction.notesIncluded = false;
  };

  if (!isRound2Plus && (presFile?.storageKey || presFile?.storedName)) {
    const declaredSize = Number(presFile.sizeBytes || 0);
    if (Number.isFinite(declaredSize) && declaredSize > MAX_EVAL_FILE_BYTES) {
      clearStalePresentationExtraction(presFile);
      presFile.extraction.status = "failed";
      retryExtractionErrorMessage = `Presentation file (${declaredSize} bytes) exceeds the 20 MB AI evaluation limit.`;
      presFile.extraction.errors = [retryExtractionErrorMessage];
      presFile.extraction.processedAt = new Date();
      skipPresentationBinaryRead = true;
      if (submission.markModified) {
        submission.markModified("roundSubmissions");
        submission.markModified("presentationFile");
      }
      await submission.save().catch(() => {});
    } else {
      await round1ExtractionLimiter.run(async () => {
        let buf = null;
        let b64 = null;
        let subPayload = null;
        try {
          buf = await readSubmissionFileBuffer(String(hackathonId), String(teamId), presFile, null, {
            maxBytes: MAX_EVAL_FILE_BYTES,
          });
          if (!buf || buf.length === 0) {
            throw new Error("Stored presentation file content could not be located.");
          }
          if (buf.length > MAX_EVAL_FILE_BYTES) {
            const sizeErr = new Error(
              `Presentation file (${buf.length} bytes) exceeds the 20 MB AI evaluation limit.`
            );
            sizeErr.code = "FILE_TOO_LARGE";
            sizeErr.statusCode = 413;
            throw sizeErr;
          }
          b64 = buf.toString("base64");
          buf = null;
          subPayload = {
            title: submission.title,
            description: submission.description,
            presentationFileName: presFile.originalName,
            presentationFormat: presFile.fileType,
            ...(presFile.fileType === "pptx" ? { pptx_bytes_b64: b64 } : {}),
            ...(presFile.fileType === "pdf" ? { pdf_bytes_b64: b64 } : {}),
            ...(presFile.fileType === "ppt" ? { ppt_bytes_b64: b64 } : {}),
          };
          b64 = null;
          const diResp = await pythonAiClient.runRound1DocumentIntelligence({
            submissionId: String(submission._id),
            submission: subPayload,
            submissionFormat: presFile.fileType,
          });
          if (diResp?.success && diResp?.documentIntelligence) {
            docIntelResult = diResp.documentIntelligence;
            skipPresentationBinaryRead = true;
            if (!presFile.extraction) presFile.extraction = {};
            const extStatus = String(docIntelResult.extractionStatus || "").toLowerCase().trim();
            const ocrSt = String(docIntelResult.ocrStatus || "").toLowerCase().trim();
            const isUnsupportedOcr = extStatus === "unsupported_ocr" || extStatus === "ocr_disabled";
            const isOcrFailureStatus =
              ["ocr_timeout", "ocr_rate_limited", "ocr_failed", "unsupported_language"].includes(extStatus) ||
              ["ocr_timeout", "ocr_rate_limited", "ocr_failed", "unsupported_language"].includes(ocrSt);
            const nextStatus =
              isUnsupportedOcr
                ? "unsupported_ocr"
                : isOcrFailureStatus || docIntelResult.documentStatus === "failed"
                ? "failed"
                : docIntelResult.documentStatus === "partial" || ocrSt === "ocr_partial"
                ? "partial"
                : "completed";
            presFile.extraction.status = nextStatus;
            if (nextStatus === "failed" || nextStatus === "unsupported_ocr") {
              clearStalePresentationExtraction(presFile);
              retryExtractionErrorMessage =
                (Array.isArray(docIntelResult.processingErrors) && docIntelResult.processingErrors[0]) ||
                (isUnsupportedOcr
                  ? "Scanned/image presentation contains no selectable text and OCR tools are unavailable."
                  : ocrSt === "ocr_timeout"
                  ? "Managed Vision OCR timed out while processing the presentation."
                  : ocrSt === "ocr_rate_limited"
                  ? "Managed Vision OCR provider rate limit or quota was exceeded."
                  : "Presentation document extraction failed.");
            } else {
              presFile.extraction.extractedText = docIntelResult.fullText || "";
              presFile.extraction.extractedPreview = presFile.extraction.extractedText.slice(0, 1200);
              presFile.extraction.pageCount = Number(
                docIntelResult.metadata?.slideCount ||
                  (Array.isArray(docIntelResult.slides) ? docIntelResult.slides.length : 0)
              );
              presFile.extraction.charCount = presFile.extraction.extractedText.length;
              presFile.extraction.slides = docIntelResult.slides || [];
              presFile.extraction.structuredMetadata = Boolean(
                Array.isArray(docIntelResult.slides) && docIntelResult.slides.length > 0
              );
              presFile.extraction.notesIncluded = Boolean(
                (docIntelResult.slides || []).some((s) => Boolean(s?.speakerNotes))
              );
            }
            presFile.extraction.missingSections = docIntelResult.missingSections || [];
            presFile.extraction.extractionVersion = docIntelResult.extractionVersion || "doc-intel-v2.0";
            presFile.extraction.extractorSource = "python_doc_intel";
            presFile.extraction.ocrRequired = Boolean(isUnsupportedOcr || docIntelResult.ocrRequired);
            presFile.extraction.ocrAttempted = Boolean(docIntelResult.ocrAttempted || docIntelResult.ocrActivated);
            presFile.extraction.ocrStatus = ocrSt || (isUnsupportedOcr ? "ocr_disabled" : "not_needed");
            presFile.extraction.ocrProvider = docIntelResult.ocrProvider || "";
            presFile.extraction.ocrModel = docIntelResult.ocrModel || "";
            presFile.extraction.pagesRequiringOcr = Array.isArray(docIntelResult.pagesRequiringOcr)
              ? docIntelResult.pagesRequiringOcr
              : [];
            presFile.extraction.pagesProcessedWithOcr = Array.isArray(docIntelResult.pagesProcessedWithOcr)
              ? docIntelResult.pagesProcessedWithOcr
              : [];
            presFile.extraction.pagesFailedOcr = Array.isArray(docIntelResult.pagesFailedOcr)
              ? docIntelResult.pagesFailedOcr
              : [];
            presFile.extraction.ocrSummary = docIntelResult.ocrTokenUsage
              ? `${docIntelResult.ocrProvider || "ocr"}/${docIntelResult.ocrModel || "model"} (${docIntelResult.ocrTokenUsage.totalTokens || 0} tokens)`
              : "";
            presFile.extraction.extractionAttemptId = String(docIntelResult.extractionAttemptId || "");
            presFile.extraction.extractionDurationMs = Number(docIntelResult.processingDurationMs || 0) || 0;
            presFile.extraction.ocrTelemetry = docIntelResult.ocrTelemetry || null;
            presFile.extraction.retryCount = Number(presFile.extraction.retryCount || 0) + 1;
            presFile.extraction.failureCode = docIntelResult.failureCode || "";
            presFile.extraction.recoverable =
              typeof docIntelResult.recoverable === "boolean" ? docIntelResult.recoverable : null;
            if (docIntelResult.archiveStats && typeof docIntelResult.archiveStats === "object") {
              presFile.extraction.archiveStats = docIntelResult.archiveStats;
            }
            presFile.extraction.warnings = docIntelResult.processingWarnings || [];
            presFile.extraction.errors = docIntelResult.processingErrors || [];
            presFile.extraction.processedAt = new Date();
            if (submission.markModified) {
              submission.markModified("roundSubmissions");
              submission.markModified("presentationFile");
            }
            await submission.save();
          }
        } catch (docErr) {
          console.warn(`[evaluationCenterService] Retry doc intel note: ${docErr.message}`);
          const errStatus = Number(docErr?.statusCode || docErr?.status || 0);
          const errCode = String(docErr?.code || "").toUpperCase();
          const isStorageErr =
            errCode.startsWith("STORAGE_") ||
            errCode === "OBJECT_NOT_FOUND" ||
            errCode === "ENOENT" ||
            [403, 404].includes(errStatus);
          const isTransientUpstream =
            [429, 502, 503, 504].includes(errStatus) ||
            errCode === "ETIMEDOUT" ||
            errCode === "ECONNABORTED";
          if (isTransientUpstream || isStorageErr) {
            const errorCategory = isStorageErr ? "storage_failure" : "upstream_ai_failure";
            const failedCriterion = isStorageErr ? "storage_retrieval" : "ai_service_unavailable";
            const flag = isStorageErr ? "storage_error" : "ai_service_failure";
            docErr.errorCategory = errorCategory;
            await AIReport.updateOne(
              {
                hackathon: hackathonId,
                reviewRound: round._id,
                team: teamId,
                status: { $in: ["pending", "failed"] },
              },
              {
                $set: {
                  status: "failed",
                  totalScore: null,
                  overallConfidence: null,
                  evaluationCompleteness: "not_assessed",
                  failedCriterion,
                  failureReason: docErr.message,
                  howToFix: isStorageErr
                    ? "Check object storage permissions and file presence, then retry."
                    : "Wait for the Python AI service to recover and retry.",
                },
                $addToSet: {
                  exceptionFlags: flag,
                },
              }
            ).catch(() => {});
            throw docErr;
          }
          clearStalePresentationExtraction(presFile);
          presFile.extraction.status = "failed";
          presFile.extraction.retryCount = Number(presFile.extraction.retryCount || 0) + 1;
          presFile.extraction.errors = [docErr.message];
          presFile.extraction.processedAt = new Date();
          retryExtractionErrorMessage = docErr.message;
          skipPresentationBinaryRead = true;
          if (submission.markModified) {
            submission.markModified("roundSubmissions");
            submission.markModified("presentationFile");
          }
          await submission.save().catch(() => {});
        } finally {
          buf = null;
          b64 = null;
          if (subPayload) {
            delete subPayload.pptx_bytes_b64;
            delete subPayload.pdf_bytes_b64;
            delete subPayload.ppt_bytes_b64;
            subPayload = null;
          }
        }
      });
    }
  }

  const report = await aiEvaluationService.generateAIReport(
    hackathonId,
    teamId,
    user,
    {
      roundId: round._id,
      roundNumber: round.roundNumber,
      force: true,
      regenerate: true,
      forceExecution: isRound2Plus,
      triggerExecutionIfMissing: isRound2Plus,
      triggerSource: "organizer_retry",
      preferLocalRunner: options.preferLocalRunner,
      skipPresentationBinaryRead,
      preExtractedDocIntel: docIntelResult,
      retryExtractionErrorMessage,
    }
  );

    return {
      documentIntelligence: docIntelResult,
      report,
    };
  })();

  activeTeamRetries.set(retryKey, workPromise);
  try {
    return await workPromise;
  } finally {
    if (activeTeamRetries.get(retryKey) === workPromise) {
      activeTeamRetries.delete(retryKey);
    }
  }
};

const listExceptions = async (hackathonId, roundId, user, filters = {}) => {
  await verifyOrganizerAccess(hackathonId, user);
  const query = { hackathon: hackathonId };
  if (roundId) query.reviewRound = roundId;
  if (filters.status) query.status = filters.status;
  if (filters.exceptionType) query.exceptionType = filters.exceptionType;

  const exceptions = await EvaluationException.find(query)
    .populate("team", "teamName teamNumber")
    .populate("submission", "title presentationFile")
    .populate("aiReport", "totalScore overallConfidence agentDisagreementScore status exceptionFlags")
    .populate("resolvedBy", "name email")
    .sort({ createdAt: -1 })
    .lean();

  return exceptions.map((exc) => {
    if (!exc?.submission || typeof exc.submission !== "object" || !exc.submission.presentationFile) {
      return exc;
    }
    return {
      ...exc,
      submission: {
        ...exc.submission,
        presentationFile: sanitizeInternalFileMeta(exc.submission.presentationFile),
      },
    };
  });
};

const reviewException = async (exceptionId, user, payload = {}) => {
  const exc = await EvaluationException.findById(exceptionId);
  if (!exc) {
    const err = new Error("Evaluation exception not found.");
    err.statusCode = 404;
    throw err;
  }
  await verifyOrganizerAccess(exc.hackathon, user);

  const action = String(payload.action || "").toLowerCase();
  const resolutionNote = String(payload.resolutionNote || "").trim();

  if (!["retry", "resolve", "waive"].includes(action)) {
    const err = new Error("Invalid exception action. Allowed: retry, resolve, waive.");
    err.statusCode = 400;
    throw err;
  }

  if ((action === "resolve" || action === "waive") && !resolutionNote) {
    const err = new Error("A resolution note is required when resolving or waiving an exception.");
    err.statusCode = 400;
    throw err;
  }

  if (action === "retry") {
    exc.status = "retrying";
    exc.processingHistory.push({
      event: "retry_triggered",
      actor: user._id,
      details: resolutionNote || "Organizer triggered extraction & evaluation retry.",
      timestamp: new Date(),
    });
    await exc.save();

    try {
      const retryOut = await retryTeamExtractionAndEvaluation(exc.hackathon, exc.reviewRound, exc.team, user);
      const stillFlagged = (retryOut.report?.exceptionFlags || []).includes(exc.exceptionType);
      exc.status = stillFlagged ? "open" : "resolved";
      if (!stillFlagged) {
        exc.resolvedBy = user._id;
        exc.resolvedAt = new Date();
        exc.resolutionNotes = "Automatically resolved after successful evaluation retry.";
      }
      exc.aiReport = retryOut.report?._id || exc.aiReport;
      exc.processingHistory.push({
        event: stillFlagged ? "retry_still_flagged" : "retry_succeeded",
        actor: user._id,
        details: stillFlagged ? `Exception '${exc.exceptionType}' remained after retry.` : "Cleared after retry.",
        timestamp: new Date(),
      });
      await exc.save();
    } catch (retryErr) {
      exc.status = "open";
      exc.processingHistory.push({
        event: "retry_failed",
        actor: user._id,
        details: retryErr.message,
        timestamp: new Date(),
      });
      await exc.save();
    }
  } else {
    exc.status = action === "resolve" ? "resolved" : "waived";
    exc.resolvedBy = user._id;
    exc.resolvedAt = new Date();
    exc.resolutionNotes = resolutionNote;
    exc.processingHistory.push({
      event: `marked_${exc.status}`,
      actor: user._id,
      details: resolutionNote,
      timestamp: new Date(),
    });
    await exc.save();
  }

  await logAudit(exc.hackathon, exc.reviewRound, user._id, "EXCEPTION_REVIEWED", {
    exceptionId: exc._id,
    exceptionType: exc.exceptionType,
    action,
    status: exc.status,
  });

  return exc;
};

// =============================================
// DATASET, REFERENCE APPROVAL & BENCHMARKING
// =============================================

const listDatasetSamples = async (hackathonId, user, filters = {}) => {
  await verifyOrganizerAccess(hackathonId, user);
  const query = {
    $or: [{ hackathon: hackathonId }, { hackathon: null }],
  };
  if (filters.domain) query.domain = filters.domain;
  if (filters.datasetSplit) query.datasetSplit = filters.datasetSplit;
  if (filters.sampleSource) query.sampleSource = filters.sampleSource;
  if (filters.approvalStatus) query.approvalStatus = filters.approvalStatus;

  return await BenchmarkSample.find(query)
    .populate("reviewedBy", "name email")
    .populate("uploadedBy", "name email")
    .sort({ createdAt: -1 })
    .lean();
};

const createDatasetSample = async (hackathonId, user, data) => {
  await verifyOrganizerAccess(hackathonId, user);

  if (!data.title || !data.extractedContent || data.referenceOverallScore === undefined) {
    const err = new Error("title, extractedContent, and referenceOverallScore are required.");
    err.statusCode = 400;
    throw err;
  }

  const sample = await BenchmarkSample.create({
    hackathon: data.isGlobal ? null : hackathonId,
    title: String(data.title).trim(),
    domain: data.domain || "Full-stack Development",
    sampleSource: data.sampleSource || "real_expert_reviewed",
    syntheticScenario: data.syntheticScenario || "",
    datasetSplit: data.datasetSplit || "blind_test",
    datasetVersion: data.datasetVersion || "dataset-v1.0",
    extractedContent: String(data.extractedContent),
    slides: Array.isArray(data.slides) ? data.slides : [],
    referenceOverallScore: Math.max(0, Math.min(100, Number(data.referenceOverallScore))),
    criterionReferenceScores: Array.isArray(data.criterionReferenceScores) ? data.criterionReferenceScores : [],
    expertFeedback: String(data.expertFeedback || ""),
    knownLimitations: Array.isArray(data.knownLimitations) ? data.knownLimitations : [],
    approvalStatus: "pending",
    uploadedBy: user._id,
    auditTrail: [
      {
        action: "created",
        actor: user._id,
        note: `Created ${data.sampleSource || "real_expert_reviewed"} sample in split ${data.datasetSplit || "blind_test"}`,
      },
    ],
  });

  return sample;
};

const seedValidatedSyntheticSamples = async (hackathonId, user) => {
  await verifyOrganizerAccess(hackathonId, user);

  const syntheticTemplates = [
    {
      title: "[Synthetic] Strong Problem Statement, Weak Technical Solution",
      domain: "Full-stack Development",
      sampleSource: "synthetic_edge_case",
      syntheticScenario: "strong_problem_weak_solution",
      datasetSplit: "blind_test",
      referenceOverallScore: 54,
      extractedContent:
        "Slide 1: Rural Clinic Triage Delay — 68% of primary health centers lack specialist triage leading to 4-hour delays.\n" +
        "Slide 2: Proposed Solution — A simple web form and generic chatbot will magically solve diagnostic delays without clinical integration or offline sync.\n" +
        "Slide 3: Target Users — Rural patients and clinic nurses across 500 clinics.",
      slides: [
        { slideNumber: 1, text: "Rural Clinic Triage Delay — 68% of primary health centers lack specialist triage leading to 4-hour delays.", hasDiagrams: false, extractionConfidence: 0.92 },
        { slideNumber: 2, text: "Proposed Solution — A simple web form and generic chatbot will solve diagnostic delays.", hasDiagrams: false, extractionConfidence: 0.92 },
        { slideNumber: 3, text: "Target Users — Rural patients and clinic nurses across 500 clinics.", hasDiagrams: false, extractionConfidence: 0.92 },
      ],
      expertFeedback: "Problem well-evidenced on Slide 1, but solution architecture & stack are underspecified.",
      knownLimitations: ["Missing tech stack details", "Weak technical feasibility"],
    },
    {
      title: "[Synthetic] Complete Full-Stack Architecture in Simple English",
      domain: "Full-stack Development",
      sampleSource: "synthetic_edge_case",
      syntheticScenario: "simple_english_strong_engineering",
      datasetSplit: "blind_test",
      referenceOverallScore: 81,
      extractedContent:
        "Slide 1: Food surplus from university canteens goes to waste daily while hostels report late-night hunger.\n" +
        "Slide 2: CampusShare builds an express React + Node.js API + PostgreSQL + Redis notification queue connecting kitchen managers to verified student volunteers.\n" +
        "Slide 3: Uniqueness — Real-time thermal pickup window matching with QR verified handover and food-safety timestamps.\n" +
        "Slide 4: Architecture Diagram — REST API Gateway, PostgreSQL spatial index, Redis expiring claims lock, Dockerized workers.\n" +
        "Slide 5: Impact — Pilot tests cut waste by 40% across 3 hostels with clear weekly metrics.",
      slides: [
        { slideNumber: 1, text: "Food surplus from university canteens goes to waste daily while hostels report late-night hunger.", hasDiagrams: false, extractionConfidence: 0.95 },
        { slideNumber: 2, text: "CampusShare builds an express React + Node.js API + PostgreSQL + Redis notification queue connecting kitchen managers to verified student volunteers.", hasDiagrams: false, extractionConfidence: 0.95 },
        { slideNumber: 3, text: "Uniqueness — Real-time thermal pickup window matching with QR verified handover and food-safety timestamps.", hasDiagrams: false, extractionConfidence: 0.95 },
        { slideNumber: 4, text: "Architecture Diagram — REST API Gateway, PostgreSQL spatial index, Redis expiring claims lock, Dockerized workers.", hasDiagrams: true, extractionConfidence: 0.95 },
        { slideNumber: 5, text: "Impact — Pilot tests cut waste by 40% across 3 hostels with clear weekly metrics.", hasDiagrams: false, extractionConfidence: 0.95 },
      ],
      expertFeedback: "Plain language should not be penalized when concrete engineering & pilot metrics are evidenced.",
      knownLimitations: ["Synthetic validation fixture"],
    },
    {
      title: "[Synthetic] Model Development With Explicit Data Leakage Risk",
      domain: "Model Development",
      sampleSource: "synthetic_edge_case",
      syntheticScenario: "ml_methodology_validation_edge_case",
      datasetSplit: "blind_test",
      referenceOverallScore: 62,
      extractedContent:
        "Slide 1: Predicting solar inverter faults 48 hours ahead reduces grid downtime.\n" +
        "Slide 2: Model — Random Forest and XGBoost trained on 10,000 telemetry rows evaluated via random shuffle cross-validation.\n" +
        "Slide 3: Tech Stack — Python, scikit-learn, FastAPI telemetry microservice, TimescaleDB.",
      slides: [
        { slideNumber: 1, text: "Predicting solar inverter faults 48 hours ahead reduces grid downtime.", hasDiagrams: false, extractionConfidence: 0.9 },
        { slideNumber: 2, text: "Model — Random Forest and XGBoost trained on 10,000 telemetry rows evaluated via random shuffle cross-validation.", hasDiagrams: false, extractionConfidence: 0.9 },
        { slideNumber: 3, text: "Tech Stack — Python, scikit-learn, FastAPI telemetry microservice, TimescaleDB.", hasDiagrams: false, extractionConfidence: 0.9 },
      ],
      expertFeedback: "Time-series forecasting requires chronological split; random shuffle risks leakage.",
      knownLimitations: ["Temporal split omitted"],
    },
  ];

  const created = [];
  for (const tpl of syntheticTemplates) {
    const existing = await BenchmarkSample.findOne({ hackathon: hackathonId, title: tpl.title });
    if (!existing) {
      created.push(
        await BenchmarkSample.create({
          hackathon: hackathonId,
          ...tpl,
          approvalStatus: "pending", // Must still undergo organizer approval before benchmark entry
          uploadedBy: user._id,
          auditTrail: [
            { action: "seeded_synthetic", actor: user._id, note: "Synthetic edge case pending organizer approval" },
          ],
        })
      );
    }
  }
  return created;
};

const reviewDatasetSample = async (sampleId, user, { decision, rejectionReason = "" }) => {
  const sample = await BenchmarkSample.findById(sampleId);
  if (!sample) {
    const err = new Error("Benchmark sample not found.");
    err.statusCode = 404;
    throw err;
  }
  if (sample.hackathon) {
    await verifyOrganizerAccess(sample.hackathon, user);
  } else if (user.role !== "admin") {
    const err = new Error("Only platform admins can approve or reject global benchmark samples.");
    err.statusCode = 403;
    throw err;
  }

  if (!["approved", "rejected"].includes(decision)) {
    const err = new Error("Decision must be 'approved' or 'rejected'.");
    err.statusCode = 400;
    throw err;
  }

  sample.approvalStatus = decision;
  sample.reviewedBy = user._id;
  sample.reviewedAt = new Date();
  sample.rejectionReason = decision === "rejected" ? String(rejectionReason || "Rejected by organizer") : "";
  sample.auditTrail.push({
    action: decision,
    actor: user._id,
    timestamp: new Date(),
    note: decision === "rejected" ? sample.rejectionReason : "Organizer approved reference sample",
  });
  await sample.save();

  if (sample.hackathon) {
    await logAudit(
      sample.hackathon,
      null,
      user._id,
      decision === "approved" ? "DATASET_SAMPLE_APPROVED" : "DATASET_SAMPLE_REJECTED",
      { sampleId: sample._id, title: sample.title, datasetSplit: sample.datasetSplit, sampleSource: sample.sampleSource }
    );
  }

  return sample;
};

const listModelVersions = async (hackathonId, user) => {
  await verifyOrganizerAccess(hackathonId, user);
  const models = await ModelVersion.find({
    $or: [{ hackathon: hackathonId }, { hackathon: null }],
  })
    .populate("latestBenchmarkRun")
    .populate("createdBy", "name")
    .populate("deployedBy", "name")
    .sort({ createdAt: -1 })
    .lean();
  return models;
};

const createModelVersion = async (hackathonId, user, data) => {
  await verifyOrganizerAccess(hackathonId, user);
  if (!data.modelVersion) {
    const err = new Error("modelVersion identifier is required.");
    err.statusCode = 400;
    throw err;
  }
  if (data.isGlobal && user.role !== "admin") {
    const err = new Error("Only platform admins can register global model versions.");
    err.statusCode = 403;
    throw err;
  }
  return await ModelVersion.create({
    hackathon: data.isGlobal ? null : hackathonId,
    modelVersion: String(data.modelVersion).trim(),
    providerModel: data.providerModel || "deterministic-heuristic-plus-llm",
    promptVersion: data.promptVersion || "idea-eval-v2.0",
    rubricVersion: data.rubricVersion || "rubric-v1.0",
    datasetVersion: data.datasetVersion || "dataset-v1.0",
    notes: data.notes || "",
    acceptanceThresholds: data.acceptanceThresholds || undefined,
    deploymentStatus: "draft",
    createdBy: user._id,
  });
};

const runBlindBenchmarkForModel = async (modelVersionId, hackathonId, user, opts = {}) => {
  await verifyOrganizerAccess(hackathonId, user);
  const mv = await ModelVersion.findById(modelVersionId);
  if (!mv) {
    const err = new Error("ModelVersion not found.");
    err.statusCode = 404;
    throw err;
  }
  if (mv.hackathon && String(mv.hackathon) !== String(hackathonId)) {
    const err = new Error("Forbidden: model version belongs to a different hackathon.");
    err.statusCode = 403;
    throw err;
  }
  if (!mv.hackathon && user.role !== "admin") {
    const err = new Error("Forbidden: only platform admins can benchmark global model versions.");
    err.statusCode = 403;
    throw err;
  }

  // Strictly anti-leakage: ONLY organizer-approved blind_test samples enter benchmark
  const approvedBlindSamples = await BenchmarkSample.find({
    $or: [{ hackathon: hackathonId }, { hackathon: null }],
    approvalStatus: "approved",
    datasetSplit: "blind_test",
  }).lean();

  if (approvedBlindSamples.length === 0) {
    const err = new Error(
      "No organizer-approved blind_test samples available. Approve at least one blind_test sample before benchmarking."
    );
    err.statusCode = 400;
    throw err;
  }

  const pyPayloadSamples = approvedBlindSamples.map((s) => ({
    sampleId: String(s._id),
    title: s.title,
    domain: s.domain,
    datasetSplit: s.datasetSplit,
    approvalStatus: s.approvalStatus,
    sampleSource: s.sampleSource,
    extractedContent: s.extractedContent,
    slides: s.slides,
    referenceOverallScore: s.referenceOverallScore,
    criterionReferenceScores: s.criterionReferenceScores,
  }));

  const thresholds = mv.acceptanceThresholds
    ? {
        maxMeanAbsoluteError: mv.acceptanceThresholds.maxMeanAbsoluteError,
        minRankCorrelation: mv.acceptanceThresholds.minRankCorrelation,
        maxFalseQualificationRate: mv.acceptanceThresholds.maxFalseQualificationRate,
        maxFalseRejectionRate: mv.acceptanceThresholds.maxFalseRejectionRate,
        minEvidenceValidityRate: mv.acceptanceThresholds.minEvidenceValidityRate,
      }
    : null;

  const benchResp = await pythonAiClient.runBlindBenchmark({
    samples: pyPayloadSamples,
    qualifyingCutoff: Number(opts.qualifyingCutoff ?? 70),
    toleranceBand: Number(opts.toleranceBand ?? 10),
    modelVersion: mv.modelVersion,
    rubricVersion: mv.rubricVersion,
    acceptanceThresholds: thresholds,
  });

  if (!benchResp?.success) {
    const err = new Error("Blind benchmark failed to execute cleanly.");
    err.statusCode = 502;
    throw err;
  }

  const baselineDeployed = await ModelVersion.findOne({
    deploymentStatus: "deployed",
    $or: [{ hackathon: hackathonId }, { hackathon: null }],
  }).populate("latestBenchmarkRun");

  const baselineMae = baselineDeployed?.latestBenchmarkRun?.metrics?.meanAbsoluteError ?? null;
  const currentMae = benchResp.metrics?.meanAbsoluteError ?? null;
  const maeDelta = baselineMae !== null && currentMae !== null ? Math.round((currentMae - baselineMae) * 1000) / 1000 : null;

  const runDoc = await BenchmarkRun.create({
    hackathon: hackathonId,
    modelVersionRef: mv._id,
    modelVersionLabel: mv.modelVersion,
    baselineModelVersionId: baselineDeployed?._id || null,
    datasetVersion: mv.datasetVersion,
    sampleCount: benchResp.sampleCount || 0,
    evaluatedSampleIds: approvedBlindSamples.map((s) => s._id),
    metrics: benchResp.metrics || {},
    perSampleResults: benchResp.perSampleResults || [],
    baselineComparison: {
      baselineMae,
      maeDelta,
      improvedOverBaseline: maeDelta !== null ? maeDelta <= 0 : null,
    },
    passedThresholds: Boolean(benchResp.passedThresholds),
    thresholdFailures: benchResp.thresholdFailures || [],
    executedBy: user._id,
  });

  mv.latestBenchmarkRun = runDoc._id;
  if (benchResp.passedThresholds) {
    mv.deploymentStatus = mv.deploymentStatus === "deployed" ? "deployed" : "validated";
  }
  await mv.save();

  await logAudit(hackathonId, null, user._id, "BENCHMARK_EXECUTED", {
    modelVersion: mv.modelVersion,
    sampleCount: runDoc.sampleCount,
    passedThresholds: runDoc.passedThresholds,
    meanAbsoluteError: runDoc.metrics?.meanAbsoluteError,
  });

  return runDoc;
};

const deployModelVersion = async (modelVersionId, hackathonId, user) => {
  await verifyOrganizerAccess(hackathonId, user);
  const mv = await ModelVersion.findById(modelVersionId).populate("latestBenchmarkRun");
  if (!mv) {
    const err = new Error("ModelVersion not found.");
    err.statusCode = 404;
    throw err;
  }
  if (mv.hackathon && String(mv.hackathon) !== String(hackathonId)) {
    const err = new Error("Forbidden: model version belongs to a different hackathon.");
    err.statusCode = 403;
    throw err;
  }
  if (!mv.hackathon && user.role !== "admin") {
    const err = new Error("Forbidden: only platform admins can deploy global model versions.");
    err.statusCode = 403;
    throw err;
  }
  if (!mv.latestBenchmarkRun || !mv.latestBenchmarkRun.passedThresholds) {
    const err = new Error(
      "ModelVersion cannot be deployed until a blind benchmark run passes all acceptance thresholds."
    );
    err.statusCode = 400;
    throw err;
  }

  const currentDeployed = await ModelVersion.findOne({
    deploymentStatus: "deployed",
    _id: { $ne: mv._id },
    hackathon: mv.hackathon || null,
  });

  if (currentDeployed) {
    mv.previousDeployedVersionId = currentDeployed._id;
    currentDeployed.deploymentStatus = "archived";
    await currentDeployed.save();
  }

  mv.deploymentStatus = "deployed";
  mv.deployedAt = new Date();
  mv.deployedBy = user._id;
  await mv.save();

  await logAudit(hackathonId, null, user._id, "MODEL_DEPLOYED", {
    modelVersion: mv.modelVersion,
    previousModelId: currentDeployed?._id || null,
  });

  return mv;
};

const rollbackModelVersion = async (modelVersionId, hackathonId, user) => {
  await verifyOrganizerAccess(hackathonId, user);
  const current = await ModelVersion.findById(modelVersionId);
  if (!current) {
    const err = new Error("ModelVersion not found.");
    err.statusCode = 404;
    throw err;
  }
  if (current.hackathon && String(current.hackathon) !== String(hackathonId)) {
    const err = new Error("Forbidden: model version belongs to a different hackathon.");
    err.statusCode = 403;
    throw err;
  }
  if (!current.hackathon && user.role !== "admin") {
    const err = new Error("Forbidden: only platform admins can roll back global model versions.");
    err.statusCode = 403;
    throw err;
  }
  if (!current.previousDeployedVersionId) {
    const err = new Error("No previous deployed model version recorded for rollback.");
    err.statusCode = 400;
    throw err;
  }
  const prev = await ModelVersion.findById(current.previousDeployedVersionId);
  if (!prev) {
    const err = new Error("Previous deployed model version no longer exists.");
    err.statusCode = 404;
    throw err;
  }
  if (String(prev.hackathon || "") !== String(current.hackathon || "")) {
    const err = new Error("Forbidden: rollback target model belongs to a different scope.");
    err.statusCode = 403;
    throw err;
  }

  current.deploymentStatus = "rolled_back";
  await current.save();

  prev.deploymentStatus = "deployed";
  prev.deployedAt = new Date();
  prev.deployedBy = user._id;
  await prev.save();

  await logAudit(hackathonId, null, user._id, "MODEL_ROLLED_BACK", {
    rolledBackFrom: current.modelVersion,
    restoredTo: prev.modelVersion,
  });

  return { rolledBackFrom: current, restoredModel: prev };
};

/**
 * Returns comprehensive Evaluation Readiness (submission validation breakdown,
 * rubric readiness, agents config, qualification policy, and active batch guard)
 * for the Organizer AI Evaluation Center.
 */
const getEvaluationReadiness = async (hackathonId, roundId, user, opts = {}) => {
  const hackathon = await verifyOrganizerAccess(hackathonId, user);
  const round = await resolveRoundForHackathon(hackathonId, roundId, opts.roundNumber);
  if (!round) {
    return { round: null, readiness: null, submissions: [] };
  }

  const isRound2Plus = Number(round.roundNumber || 1) >= 2;
  const teamQuery = {
    hackathon: hackathonId,
    status: { $nin: ["deleted", "eliminated", "disqualified"] },
    ...(isRound2Plus ? { currentQualifiedRound: { $gte: Number(round.roundNumber) } } : {}),
  };

  const [teams, submissions, reports, qualRule, runningBatch, latestBatch, execJobs, mentorDocs] = await Promise.all([
    Team.find(teamQuery)
      .select("teamName teamNumber members assignedProblem isFinalized status currentQualifiedRound")
      .populate("assignedProblem", "code title domain")
      .lean(),
    Submission.find({ hackathon: hackathonId }).lean(),
    AIReport.find({ hackathon: hackathonId, reviewRound: round._id })
      .select("team status totalScore overallConfidence exceptionFlags generatedAt evaluationCompleteness")
      .lean(),
    QualificationRule.findOne({ reviewRound: round._id }).lean(),
    EvaluationBatch.findOne({
      hackathon: hackathonId,
      reviewRound: round._id,
      status: { $in: ["queued", "running"] },
    }).lean(),
    EvaluationBatch.findOne({ hackathon: hackathonId, reviewRound: round._id })
      .sort({ createdAt: -1 })
      .populate("initiatedBy", "name email")
      .lean(),
    isRound2Plus
      ? ExecutionJob.find({ hackathon: hackathonId, roundNumber: Number(round.roundNumber) }).sort({ createdAt: -1 }).select("-logs").lean()
      : Promise.resolve([]),
    isRound2Plus
      ? MentorFeedback.find({
          hackathon: hackathonId,
          $or: [{ reviewRound: round._id }, { roundNumber: Number(round.roundNumber) }],
        }).select("team mentor").lean()
      : Promise.resolve([]),
  ]);
  const hasProblemPool = await safeCheckProblemPool(hackathonId, hackathon);

  const subByTeam = new Map(submissions.map((s) => [String(s.team), s]));
  const repByTeam = new Map(reports.map((r) => [String(r.team), r]));
  const execByTeam = new Map();
  for (const ej of execJobs || []) {
    if (!execByTeam.has(String(ej.team))) execByTeam.set(String(ej.team), ej);
  }
  const mentorCountByTeam = new Map();
  for (const mf of mentorDocs || []) {
    mentorCountByTeam.set(String(mf.team), (mentorCountByTeam.get(String(mf.team)) || 0) + 1);
  }

  const maxSizeBytes = Math.min(20, Number(hackathon.submissionConfig?.maxFileSizeMb || 20)) * 1024 * 1024;
  const allowedTypes = (
    Array.isArray(hackathon.submissionConfig?.allowedFileTypes) &&
    hackathon.submissionConfig.allowedFileTypes.length > 0
      ? hackathon.submissionConfig.allowedFileTypes
      : ["ppt", "pptx", "pdf"]
  ).map((t) => String(t).toLowerCase());

  let submittedCount = 0;
  let validCount = 0;
  let invalidCount = 0;
  let pendingSubmissionsCount = 0;
  let missingPresentationCount = 0;
  let missingRepositoryCount = 0;
  let verifiedCommitsCount = 0;
  let extractionFailuresCount = 0;
  let eligibleForAICount = 0;

  const teamItems = [];

  for (const t of teams) {
    const tid = String(t._id);
    const sub = subByTeam.get(tid) || null;
    const roundSub = (sub?.roundSubmissions || []).find(
      (rs) => Number(rs.roundNumber) === Number(round.roundNumber) || String(rs.round) === String(round._id)
    );
    const isSubmitted = Boolean(
      sub && (roundSub ? ["submitted", "evaluated"].includes(roundSub.status) : (!isRound2Plus && (sub.status === "submitted" || sub.status === "evaluated")))
    );
    const presFile =
      roundSub?.presentationFile?.storageKey || roundSub?.presentationFile?.storedName
        ? roundSub.presentationFile
        : (!isRound2Plus ? sub?.presentationFile : null) || null;
    const githubLink = String(roundSub?.githubLink || (!isRound2Plus ? sub?.githubLink : "") || "").trim();

    const validationReasons = [];
    let isValidSubmission = false;

    if (!isSubmitted) {
      pendingSubmissionsCount += 1;
      validationReasons.push(`Round ${round.roundNumber} submission is still in draft or not yet submitted.`);
    } else {
      submittedCount += 1;
      if (isRound2Plus) {
        if (!githubLink) {
          missingRepositoryCount += 1;
          validationReasons.push("Mandatory GitHub repository URL is missing.");
        } else if (!githubService.parseGithubUrl(githubLink)) {
          validationReasons.push("Submitted GitHub URL format is invalid.");
        } else if (roundSub?.repoVerified === true) {
          verifiedCommitsCount += 1;
        }
      } else {
        if (!presFile || (!presFile.storageKey && !presFile.storedName && !presFile.originalName)) {
          missingPresentationCount += 1;
          validationReasons.push("Mandatory PPT/PPTX/PDF presentation missing.");
        } else {
          const ext = String(presFile.fileType || "").toLowerCase();
          if (ext && !allowedTypes.includes(ext)) {
            validationReasons.push(`Unsupported presentation format (.${ext}). Allowed: ${allowedTypes.join(", ")}.`);
          }
          if (presFile.sizeBytes && Number(presFile.sizeBytes) > maxSizeBytes) {
            validationReasons.push(`Presentation exceeds max size limit (${Math.min(20, Number(hackathon.submissionConfig?.maxFileSizeMb || 20))} MB).`);
          }
          if (presFile.extraction?.status === "failed") {
            extractionFailuresCount += 1;
            validationReasons.push("Document text extraction failed — queued for exception review/retry, NOT auto-rejected.");
          }
        }
      }

      if (hasProblemPool && !t.assignedProblem) {
        validationReasons.push("Assigned problem statement missing — problem alignment will be flagged until allocated (NOT auto-rejected).");
      }

      if (validationReasons.filter((r) => !r.includes("NOT auto-rejected")).length === 0) {
        isValidSubmission = true;
        validCount += 1;
        eligibleForAICount += 1;
      } else {
        invalidCount += 1;
      }
    }

    const rep = repByTeam.get(tid) || null;
    const ej = execByTeam.get(tid) || null;
    const assignedProbSummary =
      t.assignedProblem && typeof t.assignedProblem === "object" && t.assignedProblem.title
        ? {
            _id: String(t.assignedProblem._id || ""),
            code: t.assignedProblem.code || "",
            title: t.assignedProblem.title,
            domain: t.assignedProblem.domain || "",
          }
        : null;

    teamItems.push({
      teamId: tid,
      teamName: t.teamName,
      teamNumber: t.teamNumber,
      submissionId: sub?._id ? String(sub._id) : null,
      version: isRound2Plus ? (roundSub?.version || sub?.version || 1) : (presFile?.documentVersion || roundSub?.version || sub?.version || 1),
      projectTitle: roundSub?.title || sub?.title || "Untitled Project",
      assignedProblem: assignedProbSummary,
      submittedAt: roundSub?.submittedAt || sub?.submittedAt || null,
      githubLink,
      branch: roundSub?.branch || "",
      commitSha: roundSub?.commitSha || "",
      repoVisibility: roundSub?.repoVisibility || "",
      repoVerified: Boolean(roundSub?.repoVerified),
      executionJobId: ej?.jobId || null,
      executionStatus: ej?.status || null,
      mentorObservationsCount: mentorCountByTeam.get(tid) || 0,
      fileId: presFile?.fileId || null,
      fileName: presFile?.originalName || null,
      fileType: presFile?.fileType || null,
      mimeType: presFile?.mimeType || null,
      fileSize: presFile?.sizeBytes || null,
      uploadedAt: presFile?.uploadedAt || null,
      extractionStatus: presFile?.extraction?.status || (presFile?.storageKey || presFile?.storedName ? "pending" : "missing"),
      ocrStatus: presFile?.extraction?.ocrStatus || "",
      ocrActivated: Boolean(presFile?.extraction?.ocrAttempted),
      pagesRequiringOcr: Array.isArray(presFile?.extraction?.pagesRequiringOcr)
        ? presFile.extraction.pagesRequiringOcr
        : [],
      hasSubmitted: isSubmitted,
      isValid: isValidSubmission,
      validationReasons,
      aiStatus: rep?.status || (isSubmitted ? "not_started" : "no_submission"),
      aiScore: ["completed", "partial"].includes(rep?.status) ? rep.totalScore : null,
      evaluationCompleteness: rep?.evaluationCompleteness || "",
    });
  }

  const criteria = Array.isArray(round.evaluationCriteria) ? round.evaluationCriteria : [];
  const totalWeight = criteria.reduce((s, c) => s + Number(c.weight ?? c.maxScore ?? 0), 0);
  const rubricReady = criteria.length > 0 && Math.abs(totalWeight - 100) <= 5;
  const now = new Date();
  const effectiveEndAt = round.endAt || round.deadline || null;
  const resolvedTz = resolveTimeZone(round.timezone || hackathon.timezone);
  const scheduleConfigured = Boolean(round.startAt && effectiveEndAt);
  const submissionClosed =
    round.submissionStatus === "closed" ||
    Boolean(effectiveEndAt && now.getTime() > new Date(effectiveEndAt).getTime());
  const scheduleWarnings = scheduleConfigured
    ? []
    : [`Round ${round.roundNumber} submission window schedule is not configured.`];

  const configuredAgentNames = isRound2Plus ? ROUND2_AGENT_NAMES : ROUND1_AGENT_NAMES;
  let executionWorkerStatus = null;
  if (isRound2Plus) {
    const rawWorkerUrl = normalizeServiceUrl(process.env.EXECUTION_WORKER_URL || "");
    if (!rawWorkerUrl) {
      executionWorkerStatus = { reachable: false, canExecuteUntrustedCode: false, mode: "unconfigured", reason: "EXECUTION_WORKER_URL not configured." };
    } else {
      try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 3000);
        const wRes = await fetch(`${rawWorkerUrl}/health`, { signal: ctrl.signal }).finally(() => clearTimeout(t));
        const wJson = wRes.ok ? await wRes.json().catch(() => ({})) : {};
        executionWorkerStatus = {
          reachable: wRes.ok,
          canExecuteUntrustedCode: Boolean(wJson?.isolation?.canExecuteUntrustedCode ?? false),
          mode: wJson?.isolation?.mode || (wRes.ok ? "unknown" : "http_error"),
          reason:
            wJson?.isolation?.reason ||
            (!wRes.ok
              ? wRes.status === 530
                ? "Worker Cloudflare Tunnel returned HTTP 530 (tunnel offline or EXECUTION_WORKER_URL stale)."
                : `Worker health HTTP ${wRes.status}`
              : ""),
        };
      } catch (wErr) {
        executionWorkerStatus = { reachable: false, canExecuteUntrustedCode: false, mode: "unreachable", reason: wErr.message };
      }
    }
  }

  return {
    round: {
      _id: round._id,
      roundNumber: round.roundNumber,
      title: round.title,
      status: round.status,
      submissionStatus: round.submissionStatus,
      lifecycleState: round.lifecycleState || "draft",
      evaluationDomain: round.evaluationDomain || hackathon.hackathonType || "Full-stack Development",
      rubricVersion: round.rubricVersion || "rubric-v2.0",
      startAt: round.startAt ? new Date(round.startAt).toISOString() : null,
      endAt: effectiveEndAt ? new Date(effectiveEndAt).toISOString() : null,
      deadline: effectiveEndAt ? new Date(effectiveEndAt).toISOString() : null,
      evaluationStartAt: round.evaluationStartAt ? new Date(round.evaluationStartAt).toISOString() : null,
      evaluationEndAt: round.evaluationEndAt ? new Date(round.evaluationEndAt).toISOString() : null,
      resultsAnnouncementAt: round.resultsAnnouncementAt ? new Date(round.resultsAnnouncementAt).toISOString() : null,
      timezone: resolvedTz,
      scheduleConfigured,
    },
    readiness: {
      roundNumber: round.roundNumber,
      scheduleConfigured,
      scheduleWarnings,
      schedule: {
        configured: scheduleConfigured,
        startAt: round.startAt ? new Date(round.startAt).toISOString() : null,
        endAt: effectiveEndAt ? new Date(effectiveEndAt).toISOString() : null,
        deadline: effectiveEndAt ? new Date(effectiveEndAt).toISOString() : null,
        evaluationStartAt: round.evaluationStartAt ? new Date(round.evaluationStartAt).toISOString() : null,
        evaluationEndAt: round.evaluationEndAt ? new Date(round.evaluationEndAt).toISOString() : null,
        resultsAnnouncementAt: round.resultsAnnouncementAt ? new Date(round.resultsAnnouncementAt).toISOString() : null,
        timezone: resolvedTz,
        submissionClosed,
      },
      totalRegisteredTeams: teams.length,
      totalSubmissions: submittedCount,
      validSubmissions: validCount,
      invalidSubmissions: invalidCount,
      pendingSubmissions: pendingSubmissionsCount,
      missingPresentations: missingPresentationCount,
      missingRepositories: missingRepositoryCount,
      verifiedCommits: verifiedCommitsCount,
      mentorObservationsCount: (mentorDocs || []).length,
      extractionFailures: extractionFailuresCount,
      eligibleForEvaluation: eligibleForAICount,
      submissionClosed,
      rubricReady,
      criteriaCount: criteria.length,
      totalWeight,
      configuredAgents: configuredAgentNames.length,
      configuredAgentNames,
      executionWorkerStatus,
      qualificationRule: qualRule || { ruleType: "top_n", topN: 10 },
      isBatchRunning: Boolean(runningBatch),
      runningBatchId: runningBatch ? String(runningBatch._id) : null,
      canStart: eligibleForAICount > 0 && criteria.length > 0 && !runningBatch,
    },
    latestBatch,
    submissions: teamItems,
  };
};

const STALE_BATCH_MS = 30 * 60 * 1000;
const activeBatchRunners = new Set();

const reapStaleBatches = async (hackathonId = null, reviewRoundId = null) => {
  if (typeof EvaluationBatch.find !== "function") return 0;
  try {
    const cutoffMs = Date.now() - STALE_BATCH_MS;
    const filter = {
      status: { $in: ["queued", "running"] },
      ...(hackathonId ? { hackathon: hackathonId } : {}),
      ...(reviewRoundId ? { reviewRound: reviewRoundId } : {}),
    };
    const candidates = await EvaluationBatch.find(filter);
    let reaped = 0;
    for (const b of Array.isArray(candidates) ? candidates : []) {
      const lastTouch = b.updatedAt || b.startedAt || b.createdAt;
      if (!lastTouch) continue;
      if (new Date(lastTouch).getTime() >= cutoffMs) continue;
      b.status = "failed";
      b.completedAt = new Date();
      b.processingCount = 0;
      b.errorSummary = [
        ...(Array.isArray(b.errorSummary) ? b.errorSummary : []),
        { message: "Batch timed out after 30 minutes without heartbeat (reaped automatically)." },
      ];
      if (typeof b.save === "function") {
        await b.save().catch(() => {});
        reaped += 1;
      }
    }
    // Also recover stale EvaluationJob documents orphaned in queued/running state beyond 30 minutes
    const canUpdateJobs =
      typeof EvaluationJob.updateMany === "function" &&
      (EvaluationJob.db?.readyState === 1 ||
        mongoose.connection?.readyState === 1 ||
        EvaluationJob.updateMany !== mongoose.Model.updateMany);
    if (canUpdateJobs) {
      const jobFilter = {
        status: { $in: ["queued", "running"] },
        updatedAt: { $lt: new Date(cutoffMs) },
        ...(hackathonId ? { hackathon: hackathonId } : {}),
        ...(reviewRoundId ? { reviewRound: reviewRoundId } : {}),
      };
      await EvaluationJob.updateMany(jobFilter, {
        $set: {
          status: "failed",
          completedAt: new Date(),
          errorMessage: "Evaluation job timed out after 30 minutes without heartbeat (recovered automatically).",
        },
      }).catch(() => {});
    }
    return reaped;
  } catch (_) {
    return 0;
  }
};

const runPersistedBatch = async (batch, round, user, options = {}) => {
  const batchIdStr = String(batch._id);
  if (activeBatchRunners.has(batchIdStr)) return batch;
  activeBatchRunners.add(batchIdStr);

  const hackathonId = batch.hackathon;
  const isRound2Plus = Number(round.roundNumber || batch.roundNumber || 1) >= 2;
  const teamIds = (batch.teamIds || []).map((id) => String(id));
  const teamsById = new Map(
    (options.eligibleTeams || []).map((t) => [String(t.teamId), t])
  );

  // Checkpoint-aware resume: preserve already-counted teams per-team without double counting failed retries.
  const forceRegenerate =
    options.forceRegenerate !== undefined
      ? Boolean(options.forceRegenerate)
      : Boolean(batch.forceRegenerate);
  const completedSet = new Set(
    options.isResume && Array.isArray(batch.completedTeamIds)
      ? batch.completedTeamIds.map(String)
      : []
  );
  const failedSet = new Set(
    options.isResume && Array.isArray(batch.failedTeamIds)
      ? batch.failedTeamIds.map(String)
      : []
  );
  let errors = options.isResume && Array.isArray(batch.errorSummary) ? [...batch.errorSummary] : [];
  if (options.isResume) {
    for (const errItem of errors) {
      if (errItem?.teamId) failedSet.add(String(errItem.teamId));
    }
    batch.processingCount = 0;
  }
  const batchStartMs = batch.startedAt ? new Date(batch.startedAt).getTime() : 0;

  try {
    for (let idx = 0; idx < teamIds.length; idx++) {
      const teamId = teamIds[idx];
      const item = teamsById.get(teamId) || { teamId, teamName: teamId };
      if (options.isResume) {
        let alreadyCompleted = completedSet.has(teamId);
        if (!alreadyCompleted && !forceRegenerate && batchStartMs > 0) {
          const existingReport = await AIReport.findOne({
            hackathon: hackathonId,
            reviewRound: round._id,
            team: teamId,
            status: { $in: ["completed", "partial"] },
          }).select("generatedAt updatedAt status").lean().catch(() => null);
          const repMs = existingReport ? new Date(existingReport.generatedAt || existingReport.updatedAt || 0).getTime() : 0;
          if (existingReport && repMs >= batchStartMs) {
            alreadyCompleted = true;
          }
        }
        if (alreadyCompleted) {
          completedSet.add(teamId);
          failedSet.delete(teamId);
          errors = errors.filter((e) => String(e?.teamId || "") !== teamId);
          batch.queuedCount = Math.max(0, teamIds.length - idx - 1);
          batch.processingCount = 0;
          continue; // Already evaluated during this batch prior to restart — never duplicate!
        }
      }
      failedSet.delete(teamId);
      completedSet.delete(teamId);
      errors = errors.filter((e) => String(e?.teamId || "") !== teamId);
      batch.queuedCount = Math.max(0, teamIds.length - idx - 1);
      batch.processingCount = 1;
      await batch.save().catch(() => {});
      try {
        const generated = await aiEvaluationService.generateAIReport(
          hackathonId,
          item.teamId,
          user,
          {
            roundId: round._id,
            roundNumber: round.roundNumber,
            force: forceRegenerate,
            forceExecution: Boolean(forceRegenerate && isRound2Plus),
            triggerExecutionIfMissing: isRound2Plus,
            triggerSource: "organizer_batch",
            evaluationBatchId: batch._id,
          }
        );
        if (generated?.status === "failed") {
          failedSet.add(teamId);
          errors.push({
            teamId: item.teamId,
            teamName: item.teamName,
            message: generated.failureReason || "Evaluation processing failed.",
          });
        } else {
          completedSet.add(teamId);
        }
      } catch (evalErr) {
        failedSet.add(teamId);
        errors.push({ teamId: item.teamId, teamName: item.teamName, message: evalErr.message });
      }
      batch.processingCount = 0;
      batch.completedTeamIds = Array.from(completedSet);
      batch.failedTeamIds = Array.from(failedSet);
      batch.completedCount = completedSet.size;
      batch.failedCount = failedSet.size;
      batch.errorSummary = errors;
      await batch.save().catch(() => {});
    }

    const openExceptions = await EvaluationException.countDocuments({
      hackathon: hackathonId,
      reviewRound: round._id,
      status: { $in: ["open", "retrying"] },
    }).catch(() => 0);

    const completed = completedSet.size;
    const failed = failedSet.size;
    batch.processingCount = 0;
    batch.queuedCount = 0;
    batch.completedTeamIds = Array.from(completedSet);
    batch.failedTeamIds = Array.from(failedSet);
    batch.completedCount = completed;
    batch.failedCount = failed;
    batch.exceptionCount = openExceptions;
    batch.errorSummary = errors;
    batch.status = failed === 0 ? "completed" : completed > 0 ? "partial_failure" : "failed";
    batch.completedAt = new Date();
    await batch.save().catch(() => {});

    if (failed === 0 && completed > 0) {
      const { markRoundEvaluationCompleted } = require("./roundLifecycleService");
      await markRoundEvaluationCompleted(hackathonId, round._id, user._id).catch(() => {});
    }
  } catch (fatalErr) {
    batch.processingCount = 0;
    batch.status = "failed";
    batch.completedAt = new Date();
    batch.errorSummary = [...errors, { message: fatalErr.message }];
    await batch.save().catch(() => {});
  } finally {
    activeBatchRunners.delete(batchIdStr);
  }
  return batch;
};

/**
 * Organizer explicitly starts AI Evaluation Batch for Round 1 or Round 2+.
 */
const startAIEvaluationBatch = async (hackathonId, roundId, user, options = {}) => {
  const hackathon = await verifyOrganizerAccess(hackathonId, user);
  const round = await resolveRoundForHackathon(hackathonId, roundId, options.roundNumber);
  if (!round) {
    const err = new Error("Review round not found.");
    err.statusCode = 404;
    throw err;
  }

  // Reap any stale/crashed batches before checking active lock
  await reapStaleBatches(hackathonId, round._id);

  // Duplicate active batch check
  const existingRunning = await EvaluationBatch.findOne({
    hackathon: hackathonId,
    reviewRound: round._id,
    status: { $in: ["queued", "running"] },
  });
  if (existingRunning) {
    const err = new Error("An AI evaluation batch is already running for this round. Please monitor its progress.");
    err.statusCode = 409;
    throw err;
  }

  if (options.idempotencyKey) {
    const idemDup = await EvaluationBatch.findOne({ idempotencyKey: options.idempotencyKey });
    if (idemDup) {
      const err = new Error("Duplicate batch request ignored (matching idempotency key already exists).");
      err.statusCode = 409;
      throw err;
    }
  }

  const allowEarlyEvaluation = Boolean(options.allowEarlyEvaluation);
  const now = new Date();
  const isClosed =
    round.submissionStatus === "closed" ||
    Boolean(round.endAt && now.getTime() > new Date(round.endAt).getTime());

  if (!isClosed && !allowEarlyEvaluation) {
    const err = new Error(
      "Submission window is still open. Close submissions first or pass allowEarlyEvaluation to evaluate early."
    );
    err.statusCode = 400;
    throw err;
  }

  if (!Array.isArray(round.evaluationCriteria) || round.evaluationCriteria.length === 0) {
    const err = new Error("Configure evaluation rubric criteria before starting AI evaluation.");
    err.statusCode = 400;
    throw err;
  }

  const readinessData = await getEvaluationReadiness(hackathonId, round._id, user, { roundNumber: round.roundNumber });
  const eligibleTeams = (readinessData.submissions || []).filter((s) => s.hasSubmitted && s.isValid);
  if (eligibleTeams.length === 0) {
    const err = new Error("No valid submitted team projects found for AI evaluation.");
    err.statusCode = 400;
    throw err;
  }

  const idempotencyKey = options.idempotencyKey || `batch-${hackathonId}-${round._id}-${Math.floor(Date.now() / 5000)}`;
  let batch;
  try {
    batch = await EvaluationBatch.create({
      hackathon: hackathonId,
      reviewRound: round._id,
      roundNumber: round.roundNumber,
      initiatedBy: user._id,
      status: "queued",
      idempotencyKey,
      rubricVersion: round.rubricVersion || "rubric-v1.0",
      rubricSnapshot: round.evaluationCriteria,
      allowEarlyEvaluation,
      forceRegenerate: Boolean(options.forceRegenerate),
      eligibleTeamCount: eligibleTeams.length,
      queuedCount: eligibleTeams.length,
      processingCount: 0,
      completedCount: 0,
      failedCount: 0,
      exceptionCount: 0,
      teamIds: eligibleTeams.map((t) => t.teamId),
      startedAt: now,
    });
  } catch (createErr) {
    if (createErr?.code === 11000) {
      const err = new Error("Duplicate batch request ignored (matching idempotency key already exists).");
      err.statusCode = 409;
      throw err;
    }
    throw createErr;
  }

  // Update round lifecycle state to evaluating
  round.lifecycleState = "evaluating";
  round.evaluationStartedAt = round.evaluationStartedAt || now;
  if (round.submissionStatus === "open" && allowEarlyEvaluation) {
    round.submissionStatus = "closed";
    round.scheduleState = "closed";
  }
  await round.save();

  await logAudit(hackathonId, round._id, user._id, "AI_EVALUATION_BATCH_STARTED", {
    batchId: batch._id,
    roundNumber: round.roundNumber,
    eligibleCount: eligibleTeams.length,
    rubricVersion: batch.rubricVersion,
    allowEarlyEvaluation,
  });

  try {
    const { dispatchEvaluationStartedNotifications } = require("./roundNotificationService");
    dispatchEvaluationStartedNotifications(round._id).catch(() => {});
  } catch (_) {}

  batch.status = "running";
  await batch.save().catch(() => {});

  if (options.syncExecutionForTest) {
    await runPersistedBatch(batch, round, user, { ...options, eligibleTeams });
  } else {
    setImmediate(() => {
      runPersistedBatch(batch, round, user, { ...options, eligibleTeams }).catch((err) =>
        console.error("[evaluationCenterService] Batch error:", err.message)
      );
    });
  }

  return batch;
};

const resumePendingBatches = async () => {
  await reapStaleBatches();
  const pending = await EvaluationBatch.find({ status: { $in: ["queued", "running"] } })
    .populate("initiatedBy", "_id name role")
    .lean();
  for (const b of pending) {
    if (activeBatchRunners.has(String(b._id))) continue;
    const round = await ReviewRound.findById(b.reviewRound);
    const batchDoc = await EvaluationBatch.findById(b._id);
    if (round && batchDoc && b.initiatedBy) {
      runPersistedBatch(batchDoc, round, b.initiatedBy, {
        isResume: true,
        forceRegenerate: Boolean(b.forceRegenerate),
      }).catch((err) =>
        console.error("[evaluationCenterService] Resume batch error:", err.message)
      );
    }
  }
};

/**
 * Returns real-time batch monitor status + team-level EvaluationJob + ExecutionJob stages.
 */
const getLatestEvaluationBatch = async (hackathonId, roundId, user, opts = {}) => {
  await verifyOrganizerAccess(hackathonId, user);
  const round = await resolveRoundForHackathon(hackathonId, roundId, opts.roundNumber);
  if (!round) return { batch: null, jobs: [], stageBreakdown: {} };

  const isRound2Plus = Number(round.roundNumber || 1) >= 2;
  const batch = await EvaluationBatch.findOne({ hackathon: hackathonId, reviewRound: round._id })
    .sort({ createdAt: -1 })
    .populate("initiatedBy", "name email")
    .lean();

  const jobFilter = { hackathon: hackathonId, reviewRound: round._id };
  if (batch && Array.isArray(batch.teamIds) && batch.teamIds.length > 0 && batch.startedAt) {
    jobFilter.team = { $in: batch.teamIds };
    jobFilter.updatedAt = { $gte: new Date(new Date(batch.startedAt).getTime() - 5000) };
  }

  const [jobs, exceptions, execJobs] = await Promise.all([
    EvaluationJob.find(jobFilter)
      .populate("team", "teamName teamNumber")
      .sort({ updatedAt: -1 })
      .lean(),
    EvaluationException.find({
      hackathon: hackathonId,
      reviewRound: round._id,
      status: { $in: ["open", "retrying"] },
    })
      .select("team exceptionType status")
      .lean(),
    isRound2Plus
      ? ExecutionJob.find({ hackathon: hackathonId, roundNumber: Number(round.roundNumber) })
          .sort({ createdAt: -1 })
          .select("-logs")
          .lean()
      : Promise.resolve([]),
  ]);

  const excTeamIds = new Set(exceptions.map((e) => String(e.team)));
  const execByTeam = new Map();
  for (const ej of execJobs || []) {
    if (!execByTeam.has(String(ej.team))) execByTeam.set(String(ej.team), ej);
  }

  const mappedJobs = jobs.map((j) => {
    const tid = String(j.team?._id || j.team);
    const ej = execByTeam.get(tid) || null;
    let stageLabel = "Queued";
    if (excTeamIds.has(tid)) stageLabel = "Exception Review Required";
    else if (j.status === "completed") stageLabel = "Evaluation Completed";
    else if (j.status === "failed") stageLabel = "Failed";
    else if (ej && ej.status && !["COMPLETED", "FAILED"].includes(ej.status)) stageLabel = `Sandbox: ${ej.status}`;
    else if (j.status === "running") stageLabel = isRound2Plus ? "Running 8-Agent Round 2 Pipeline" : "AI Evaluation";
    return {
      ...j,
      stageLabel,
      executionJobId: ej?.jobId || null,
      executionStatus: ej?.status || null,
      executionProgressPercent: ej?.progressPercent ?? null,
    };
  });

  const completedCount = batch ? batch.completedCount : mappedJobs.filter((j) => j.status === "completed").length;
  const totalCount = batch ? batch.eligibleTeamCount : mappedJobs.length;
  const completionPercentage = totalCount > 0 ? Math.min(100, Math.round(((completedCount + (batch?.failedCount || 0)) / totalCount) * 100)) : 0;

  return {
    batch,
    jobs: mappedJobs,
    completionPercentage,
    exceptionsCount: excTeamIds.size,
  };
};

const getTeamExecutionLogsForOrganizer = async (hackathonId, teamId, roundNumber, user) => {
  await verifyOrganizerAccess(hackathonId, user);
  const job = await ExecutionJob.findOne({
    hackathon: hackathonId,
    team: teamId,
    ...(roundNumber ? { roundNumber: Number(roundNumber) } : {}),
  })
    .sort({ createdAt: -1 })
    .lean();
  if (!job) return { job: null, logs: [] };
  return {
    job: {
      jobId: job.jobId,
      status: job.status,
      progressStage: job.progressStage,
      progressPercent: job.progressPercent,
      sourceUrl: job.sourceUrl,
      sourceBranch: job.sourceBranch,
      sourceRevision: job.sourceRevision,
      detectedRuntime: job.detectedRuntime,
      installResult: job.installResult,
      buildResult: job.buildResult,
      testResult: job.testResult,
      smokeTestResult: job.smokeTestResult,
      runtimeResult: job.runtimeResult,
      evidence: job.evidence,
      durationMs: job.durationMs,
      failureReason: job.failureReason,
    },
    logs: (job.logs || []).slice(-300),
  };
};

module.exports = {
  DOMAIN_RUBRIC_TEMPLATES,
  verifyOrganizerAccess,
  verifyEvaluatorOrOrganizerAccess,
  getDomainRubricTemplates,
  validateWeightsTotal100,
  configureRound1Rubric,
  getEvaluationCenterOverview,
  getEvaluationReadiness,
  startAIEvaluationBatch,
  reapStaleBatches,
  resumePendingBatches,
  getLatestEvaluationBatch,
  getTeamExecutionLogsForOrganizer,
  retryTeamExtractionAndEvaluation,
  listExceptions,
  reviewException,
  listDatasetSamples,
  createDatasetSample,
  seedValidatedSyntheticSamples,
  reviewDatasetSample,
  listModelVersions,
  createModelVersion,
  runBlindBenchmarkForModel,
  deployModelVersion,
  rollbackModelVersion,
};
