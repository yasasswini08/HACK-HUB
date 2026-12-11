// =============================================
//      HackHub AI — Evaluation Center Service
// =============================================
// Manages Round 1 rubric configuration, Evaluation Center
// overview & exception review queue, document extraction
// retries, combined benchmark dataset curation & organizer
// reference approval, blind benchmarking, and model
// deployment / rollback governance.
// =============================================

const Hackathon = require("../models/Hackathon");
const ReviewRound = require("../models/ReviewRound");
const Team = require("../models/Team");
const Submission = require("../models/Submission");
const AIReport = require("../models/AIReport");
const EvaluationException = require("../models/EvaluationException");
const BenchmarkSample = require("../models/BenchmarkSample");
const BenchmarkRun = require("../models/BenchmarkRun");
const ModelVersion = require("../models/ModelVersion");
const QualificationPreview = require("../models/QualificationPreview");
const AuditLog = require("../models/AuditLog");
const pythonAiClient = require("./pythonAiClient");
const aiEvaluationService = require("./aiEvaluationService");
const { readSubmissionFileBuffer } = require("../utils/submissionFileStorage");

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
      const name = String(c.criterion || c.name || "Criterion").trim();
      const key =
        String(c.key || "")
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "_") ||
        name.toLowerCase().replace(/[^a-z0-9]+/g, "_");
      const w = Number(c.weight ?? c.maxScore ?? 20);
      return {
        key,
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
  if (scoringScale) {
    round.scoringScale = {
      min: Number(scoringScale.min ?? 0),
      max: Number(scoringScale.max ?? 10),
    };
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

const resolveRoundForHackathon = async (hackathonId, roundId = null) => {
  if (roundId) {
    const r = await ReviewRound.findOne({ _id: roundId, hackathon: hackathonId });
    if (r) return r;
  }
  const r1 = await ReviewRound.findOne({ hackathon: hackathonId, roundNumber: 1 });
  if (r1) return r1;
  return await ReviewRound.findOne({ hackathon: hackathonId }).sort({ roundNumber: 1 });
};

const getEvaluationCenterOverview = async (hackathonId, roundId, user, filters = {}) => {
  await verifyOrganizerAccess(hackathonId, user);
  const round = await resolveRoundForHackathon(hackathonId, roundId);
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

  const [teams, submissions, reports, openExceptionsCount] = await Promise.all([
    Team.find({ hackathon: hackathonId, status: { $ne: "deleted" } })
      .select("teamName teamNumber members problemStatement")
      .populate("problemStatement", "title domain")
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
  ]);

  const submissionByTeam = new Map();
  for (const sub of submissions) {
    submissionByTeam.set(String(sub.team), sub);
  }
  const reportByTeam = new Map();
  for (const rep of reports) {
    const tid = rep.team?._id ? String(rep.team._id) : String(rep.team);
    reportByTeam.set(tid, rep);
  }

  let submittedCount = 0;
  let pendingDocCount = 0;
  let completedCount = 0;
  let pendingEvalCount = 0;
  let failedEvalCount = 0;
  let scoreSum = 0;
  let confidenceSum = 0;

  const rows = [];

  for (const team of teams) {
    const tid = String(team._id);
    const sub = submissionByTeam.get(tid) || null;
    const roundSub = (sub?.roundSubmissions || []).find(
      (rs) => Number(rs.roundNumber) === Number(round.roundNumber) || String(rs.round) === String(round._id)
    );
    const hasSubmitted = Boolean(
      sub && (sub.status === "submitted" || sub.status === "evaluated" || roundSub?.status === "submitted")
    );
    if (hasSubmitted) submittedCount += 1;

    const presFile = roundSub?.presentationFile?.storedName
      ? roundSub.presentationFile
      : sub?.presentationFile || null;
    const docStatus = presFile?.extraction?.status || (presFile?.storedName ? "pending" : "missing");
    if (hasSubmitted && (docStatus === "pending" || docStatus === "processing")) {
      pendingDocCount += 1;
    }

    const rep = reportByTeam.get(tid) || null;
    const evalStatus = rep?.status || (hasSubmitted ? "not_started" : "no_submission");
    if (evalStatus === "completed") {
      completedCount += 1;
      scoreSum += Number(rep.totalScore || 0);
      confidenceSum += Number(rep.overallConfidence || 0);
    } else if (evalStatus === "pending" || (hasSubmitted && evalStatus === "not_started")) {
      pendingEvalCount += 1;
    } else if (evalStatus === "failed") {
      failedEvalCount += 1;
    }

    const domainVal = rep?.domain || round.evaluationDomain || team.problemStatement?.domain || "Full-stack Development";
    rows.push({
      teamId: tid,
      teamName: team.teamName,
      teamNumber: team.teamNumber,
      submissionId: sub?._id ? String(sub._id) : null,
      projectTitle: sub?.title || roundSub?.projectTitle || "Untitled Idea",
      hasSubmitted,
      presentationFileName: presFile?.originalName || null,
      presentationFormat: presFile?.fileType || null,
      documentStatus: docStatus,
      domain: domainVal,
      aiReportId: rep?._id ? String(rep._id) : null,
      evaluationStatus: evalStatus,
      overallScore: rep?.status === "completed" ? rep.totalScore : null,
      confidence: rep?.status === "completed" ? rep.overallConfidence : null,
      confidenceBreakdown: rep?.confidenceBreakdown || null,
      agentDisagreementScore: rep?.agentDisagreementScore ?? null,
      recommendation: rep?.recommendation || null,
      exceptionFlags: rep?.exceptionFlags || [],
      criterionScores: rep?.criterionScores || [],
      strengths: rep?.executiveSummary?.verifiedCapabilities || [],
      weaknesses: rep?.executiveSummary?.majorGaps || [],
      missingInformation: rep?.missingInformation || [],
      improvementSuggestions: rep?.improvementSuggestions || [],
      agentOutputs: rep?.agentOutputs || [],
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
      pendingEvaluations: pendingEvalCount,
      failedEvaluations: failedEvalCount,
      openExceptions: openExceptionsCount,
      averageScore: completedCount > 0 ? Math.round((scoreSum / completedCount) * 100) / 100 : null,
      averageConfidence: completedCount > 0 ? Math.round((confidenceSum / completedCount) * 1000) / 1000 : null,
    },
    evaluations: filteredRows,
  };
};

const retryTeamExtractionAndEvaluation = async (hackathonId, roundId, teamId, user) => {
  await verifyOrganizerAccess(hackathonId, user);
  const round = await resolveRoundForHackathon(hackathonId, roundId);
  if (!round) {
    const err = new Error("Review round not found.");
    err.statusCode = 404;
    throw err;
  }

  const submission = await Submission.findOne({ hackathon: hackathonId, team: teamId });
  if (!submission) {
    const err = new Error("No submission found for this team.");
    err.statusCode = 404;
    throw err;
  }

  const roundSub = (submission.roundSubmissions || []).find(
    (rs) => Number(rs.roundNumber) === Number(round.roundNumber) || String(rs.round) === String(round._id)
  );
  const presFile = roundSub?.presentationFile?.storedName ? roundSub.presentationFile : submission.presentationFile;

  let docIntelResult = null;
  if (presFile?.storedName) {
    try {
      const buf = await readSubmissionFileBuffer(String(hackathonId), String(teamId), presFile.storedName);
      const b64 = buf.toString("base64");
      const subPayload = {
        title: submission.title,
        description: submission.description,
        presentationFileName: presFile.originalName,
        presentationFormat: presFile.fileType,
        ...(presFile.fileType === "pptx" ? { pptx_bytes_b64: b64 } : {}),
        ...(presFile.fileType === "pdf" ? { pdf_bytes_b64: b64 } : {}),
        ...(presFile.fileType === "ppt" ? { ppt_bytes_b64: b64 } : {}),
      };
      const diResp = await pythonAiClient.runRound1DocumentIntelligence({
        submissionId: String(submission._id),
        submission: subPayload,
        submissionFormat: presFile.fileType,
      });
      if (diResp?.success && diResp?.documentIntelligence) {
        docIntelResult = diResp.documentIntelligence;
        if (!presFile.extraction) presFile.extraction = {};
        presFile.extraction.status = docIntelResult.documentStatus === "failed" ? "failed" : "completed";
        presFile.extraction.extractedText = docIntelResult.fullText || presFile.extraction.extractedText || "";
        presFile.extraction.slides = docIntelResult.slides || [];
        presFile.extraction.missingSections = docIntelResult.missingSections || [];
        presFile.extraction.extractionVersion = docIntelResult.extractionVersion || "doc-intel-v1";
        presFile.extraction.retryCount = Number(presFile.extraction.retryCount || 0) + 1;
        presFile.extraction.warnings = docIntelResult.processingWarnings || [];
        presFile.extraction.extractedAt = new Date();
        await submission.save();
      }
    } catch (docErr) {
      console.warn(`[evaluationCenterService] Retry doc intel note: ${docErr.message}`);
    }
  }

  const report = await aiEvaluationService.generateAIReport(
    hackathonId,
    teamId,
    user,
    { roundId: round._id, force: true, regenerate: true }
  );

  return {
    documentIntelligence: docIntelResult,
    report,
  };
};

const listExceptions = async (hackathonId, roundId, user, filters = {}) => {
  await verifyOrganizerAccess(hackathonId, user);
  const query = { hackathon: hackathonId };
  if (roundId) query.reviewRound = roundId;
  if (filters.status) query.status = filters.status;
  if (filters.exceptionType) query.exceptionType = filters.exceptionType;

  return await EvaluationException.find(query)
    .populate("team", "teamName teamNumber")
    .populate("submission", "title presentationFile")
    .populate("aiReport", "totalScore overallConfidence agentDisagreementScore status exceptionFlags")
    .populate("resolvedBy", "name email")
    .sort({ createdAt: -1 })
    .lean();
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
        exc.resolutionNote = "Automatically resolved after successful evaluation retry.";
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
    exc.resolutionNote = resolutionNote;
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
  } else if (user.role !== "organizer" && user.role !== "admin") {
    const err = new Error("Only organizers can approve or reject benchmark samples.");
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
    $or: [{ hackathon: mv.hackathon }, { hackathon: hackathonId }],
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

module.exports = {
  DOMAIN_RUBRIC_TEMPLATES,
  verifyOrganizerAccess,
  verifyEvaluatorOrOrganizerAccess,
  getDomainRubricTemplates,
  validateWeightsTotal100,
  configureRound1Rubric,
  getEvaluationCenterOverview,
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
