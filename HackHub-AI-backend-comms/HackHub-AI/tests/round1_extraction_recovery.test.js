/**
 * Regression suite for Round 1 extraction recovery, timeout hierarchy,
 * concurrent retry coalescing, stale batch/job cleanup, and auto-resolved exceptions.
 */
const assert = require("assert");
const fs = require("fs");
const path = require("path");

const pythonAiClientPath = require.resolve("../services/pythonAiClient");
const objectStoragePath = require.resolve("../services/objectStorageService");
const storageModPath = require.resolve("../utils/submissionFileStorage");
const evalCenterServicePath = require.resolve("../services/evaluationCenterService");

const ReviewRound = require("../models/ReviewRound");
const Team = require("../models/Team");
const Hackathon = require("../models/Hackathon");
const Submission = require("../models/Submission");
const AIReport = require("../models/AIReport");
const EvaluationJob = require("../models/EvaluationJob");
const EvaluationBatch = require("../models/EvaluationBatch");
const EvaluationException = require("../models/EvaluationException");
const QualificationPreview = require("../models/QualificationPreview");
const ModelVersion = require("../models/ModelVersion");
const ProblemStatement = require("../models/ProblemStatement");
const Judgment = require("../models/Judgment");
const AuditLog = require("../models/AuditLog");

async function runTests() {
  console.log("Running Round 1 extraction recovery & timeout hierarchy tests...");

  // 1. Timeout hierarchy & configuration parity checks (Python config, Node client, render.yaml)
  {
    const clientSrc = fs.readFileSync(pythonAiClientPath, "utf8");
    assert.ok(clientSrc.includes('resolveTimeoutMs("PYTHON_AI_DOC_INTEL_TIMEOUT_MS", 120000)'));
    assert.ok(clientSrc.includes('resolveTimeoutMs("PYTHON_AI_MULTI_AGENT_TIMEOUT_MS", 180000)'));

    const configPySrc = fs.readFileSync(
      path.resolve(__dirname, "../../python-ai-service/app/core/config.py"),
      "utf8"
    );
    assert.ok(configPySrc.includes("OCR_CONNECT_TIMEOUT_SECONDS: float = 5.0"));
    assert.ok(configPySrc.includes("OCR_MIN_VIABLE_REQUEST_SECONDS: float = 6.0"));
    assert.ok(configPySrc.includes("OCR_DOC_TOTAL_TIMEOUT_SECONDS: float = 90.0"));
    assert.ok(configPySrc.includes("validate_ocr_runtime_config"));

    const renderYaml = fs.readFileSync(path.resolve(__dirname, "../../../render.yaml"), "utf8");
    assert.ok(renderYaml.includes('value: "120000"'));
    assert.ok(renderYaml.includes('value: "180000"'));
    assert.ok(renderYaml.includes('value: "90"'));
    assert.ok(renderYaml.includes("OCR_MIN_VIABLE_REQUEST_SECONDS"));
  }

  // 2. objectStorageService maps AbortError to STORAGE_TIMEOUT (504)
  {
    const { createObjectStorageService } = require(objectStoragePath);
    const mockClient = {
      async send() {
        const err = new Error("Aborted due to timeout");
        err.name = "AbortError";
        throw err;
      },
    };
    const svc = createObjectStorageService({
      client: mockClient,
      env: {
        TIGRIS_BUCKET: "test-bkt",
        TIGRIS_ENDPOINT: "https://t3.storage.dev",
        TIGRIS_REGION: "auto",
        TIGRIS_ACCESS_KEY_ID: "ak",
        TIGRIS_SECRET_ACCESS_KEY: "sk",
      },
    });
    let caught = null;
    try {
      await svc.getObjectBuffer({ key: "hackathons/h1/teams/t1/presentations/demo.pptx" });
    } catch (e) {
      caught = e;
    }
    assert.ok(caught);
    assert.strictEqual(caught.code, "STORAGE_TIMEOUT");
    assert.strictEqual(caught.statusCode, 504);
  }

  // 3. Stale EvaluationBatch & EvaluationJob recovery + per-team Retry coalescing + Auto-resolve exceptions
  const storageMod = require(storageModPath);
  const pyClient = require(pythonAiClientPath);

  const orig = {
    HackathonFindById: Hackathon.findById,
    ReviewRoundFindById: ReviewRound.findById,
    ReviewRoundFindOne: ReviewRound.findOne,
    SubmissionFindOne: Submission.findOne,
    TeamFindById: Team.findById,
    TeamFindOne: Team.findOne,
    AIReportFindOne: AIReport.findOne,
    AIReportCreate: AIReport.create,
    AIReportFindById: AIReport.findById,
    AIReportFindByIdAndUpdate: AIReport.findByIdAndUpdate,
    AIReportUpdateOne: AIReport.updateOne,
    EvalBatchFind: EvaluationBatch.find,
    EvalJobUpdateMany: EvaluationJob.updateMany,
    EvalJobCreate: EvaluationJob.create,
    EvalJobFindOne: EvaluationJob.findOne,
    EvalExcUpdateMany: EvaluationException.updateMany,
    EvalExcFindOne: EvaluationException.findOne,
    EvalExcCreate: EvaluationException.create,
    QualPrevUpdateMany: QualificationPreview.updateMany,
    ModelFindOne: ModelVersion.findOne,
    ProblemCount: ProblemStatement.countDocuments,
    JudgmentUpdateMany: Judgment.updateMany,
    AuditCreate: AuditLog.create,
    ReadBuf: storageMod.readSubmissionFileBuffer,
    DocIntel: pyClient.runRound1DocumentIntelligence,
    R1Eval: pyClient.runRound1MultiAgentEvaluation,
  };

  try {
    // Patch storage & python client BEFORE requiring evaluationCenterService (destructured imports!)
    storageMod.readSubmissionFileBuffer = async () => Buffer.alloc(1200, 0x41);
    let docIntelCalls = 0;
    pyClient.runRound1DocumentIntelligence = async () => {
      docIntelCalls += 1;
      await new Promise((r) => setTimeout(r, 40));
      return {
        success: true,
        documentIntelligence: {
          extractionAttemptId: "ocr_retry_ok_01",
          documentStatus: "partial",
          extractionStatus: "partial",
          ocrRequired: true,
          ocrAttempted: true,
          ocrActivated: true,
          ocrStatus: "ocr_partial",
          ocrProvider: "gemini",
          ocrModel: "gemini-3.1-flash-lite",
          pagesRequiringOcr: [2, 3],
          pagesProcessedWithOcr: [2],
          pagesFailedOcr: [3],
          missingSections: ["Slide 3 (OCR timeout)"],
          processingWarnings: ["Partial OCR: extracted 1/2 page(s)/slide(s); incomplete on page(s): 3."],
          processingErrors: [],
          processingDurationMs: 1850,
          fullText: "[Slide 1]\nOmnichannel inbox solution.\n\n[Slide 2]\nFastAPI webhook architecture.",
          slides: [
            { slideNumber: 1, text: "Omnichannel inbox solution." },
            { slideNumber: 2, text: "FastAPI webhook architecture." },
          ],
          metadata: { slideCount: 3 },
        },
      };
    };

    let seenEvalPayload = null;
    pyClient.runRound1MultiAgentEvaluation = async ({ submission }) => {
      seenEvalPayload = submission;
      return {
        success: true,
        evaluation: {
          overallScore: 68,
          partialExtraction: true,
          evaluationCompleteness: "partial_extraction",
          recommendation: "hold",
          recommendationReason: "Partial extraction scored on verified slides 1-2 only.",
          confidence: 0.65,
          exceptionFlags: ["ocr_partial"],
          criteria: [
            { key: "problem_understanding", name: "Problem Understanding", weight: 100, weightedScore: 68, score: 6.8, maxScale: 10, reason: "Verified slides only.", evidence: ["Slide 1"] },
          ],
          strengths: ["Clear FastAPI webhook architecture on Slide 2"],
          weaknesses: ["Slide 3 timed out during OCR"],
          documentIntelligence: {
            extractionAttemptId: "ocr_retry_ok_01",
            documentStatus: "partial",
            extractionStatus: "partial",
            ocrRequired: true,
            ocrAttempted: true,
            ocrActivated: true,
            ocrStatus: "ocr_partial",
            ocrProvider: "gemini",
            ocrModel: "gemini-3.1-flash-lite",
            pagesRequiringOcr: [2, 3],
            pagesProcessedWithOcr: [2],
            pagesFailedOcr: [3],
            missingSections: ["Slide 3 (OCR timeout)"],
            processingDurationMs: 1850,
            fullText: "[Slide 1]\nOmnichannel inbox solution.\n\n[Slide 2]\nFastAPI webhook architecture.",
            slides: [
              { slideNumber: 1, text: "Omnichannel inbox solution." },
              { slideNumber: 2, text: "FastAPI webhook architecture." },
            ],
            metadata: { slideCount: 3 },
          },
          agentOutputs: [
            { agentName: "Agent 1 — Document Intelligence Agent", focusArea: "document_intelligence", status: "partial", scoreOutOf10: 6.5 },
          ],
        },
      };
    };

    delete require.cache[evalCenterServicePath];
    const { reapStaleBatches, retryTeamExtractionAndEvaluation } = require(evalCenterServicePath);

    // 3a. reapStaleBatches reaps both stale EvaluationBatch and stale EvaluationJob records
    let savedBatchStatus = "";
    let reapedJobFilter = null;
    EvaluationBatch.find = async () => [
      {
        _id: "batch-stale-1",
        status: "running",
        updatedAt: new Date(Date.now() - 40 * 60 * 1000),
        errorSummary: [],
        async save() {
          savedBatchStatus = this.status;
        },
      },
    ];
    EvaluationJob.updateMany = async (filter) => {
      reapedJobFilter = filter;
      return { modifiedCount: 1 };
    };
    const reapedCount = await reapStaleBatches("hack-1", "round-1");
    assert.strictEqual(reapedCount, 1);
    assert.strictEqual(savedBatchStatus, "failed");
    assert.ok(reapedJobFilter && Array.isArray(reapedJobFilter.status?.$in));

    // 3b. Retry coalescing + partial extraction preservation + auto-resolve prior timeout exception
    const fakeHackId = "64b000000000000000000001";
    const fakeRoundId = "64b000000000000000000002";
    const fakeTeamId = "64b000000000000000000003";
    const fakeSubId = "64b000000000000000000004";
    const fakeOrgId = "64b000000000000000000005";

    const fakeSubmission = {
      _id: fakeSubId,
      hackathon: fakeHackId,
      team: fakeTeamId,
      status: "submitted",
      title: "OmniDesk",
      description: "Unified inbox",
      roundSubmissions: [
        {
          round: fakeRoundId,
          roundNumber: 1,
          status: "submitted",
          presentationFile: {
            fileId: "f1234",
            originalName: "deck.pptx",
            storedName: "deck1234.pptx",
            fileType: "pptx",
            storageProvider: "local",
            sizeBytes: 1200,
            extraction: {
              status: "failed",
              ocrStatus: "ocr_timeout",
              errors: ["Old timeout error"],
              retryCount: 1,
            },
          },
        },
      ],
      markModified() {},
      async save() {
        return this;
      },
    };

    const hackDoc = {
      _id: fakeHackId,
      createdBy: fakeOrgId,
      organizer: fakeOrgId,
      hackathonType: "Full-stack Development",
    };
    const queryOf = (doc) => ({
      select() { return this; },
      populate() { return this; },
      sort() { return this; },
      lean: async () => doc,
      then: (resolve, reject) => Promise.resolve(doc).then(resolve, reject),
    });

    Hackathon.findById = () => queryOf(hackDoc);
    const roundDoc = {
      _id: fakeRoundId,
      hackathon: fakeHackId,
      roundNumber: 1,
      title: "Round 1",
      evaluationCriteria: [{ key: "problem_understanding", name: "Problem Understanding", weight: 100 }],
      scoringScale: { min: 0, max: 10 },
      exceptionRules: {},
    };
    ReviewRound.findById = async () => roundDoc;
    ReviewRound.findOne = async () => roundDoc;
    Submission.findOne = async () => fakeSubmission;
    const teamDoc = { _id: fakeTeamId, teamName: "Tarun (Solo)", assignedProblem: null };
    Team.findById = () => queryOf(teamDoc);
    Team.findOne = () => queryOf(teamDoc);
    ProblemStatement.countDocuments = async () => 0;
    ModelVersion.findOne = () => queryOf(null);
    Judgment.updateMany = async () => ({});
    AuditLog.create = async () => ({});
    QualificationPreview.updateMany = async () => ({});

    let persistedReportDoc = null;
    const savedExceptionUpdates = [];
    EvaluationException.updateMany = async (filter, update) => {
      savedExceptionUpdates.push({ filter, update });
      return { modifiedCount: 1 };
    };
    EvaluationException.findOne = async () => null;
    EvaluationException.create = async (d) => d;

    AIReport.findOne = async () => null;
    AIReport.create = async (doc) => {
      persistedReportDoc = {
        ...doc,
        _id: "64b000000000000000000099",
        async save() {
          return this;
        },
        toObject() {
          return this;
        },
      };
      return persistedReportDoc;
    };
    AIReport.findByIdAndUpdate = (_id, update) => {
      persistedReportDoc = {
        ...persistedReportDoc,
        ...(update?.$set || update),
      };
      return queryOf(persistedReportDoc);
    };
    AIReport.findById = async () => persistedReportDoc;

    EvaluationJob.findOne = () => ({ sort: async () => null });
    EvaluationJob.create = async () => ({
      _id: "ej-1",
      retryCount: 0,
      async markRunning() { this.status = "running"; },
      async markCompleted() { this.status = "completed"; },
      async markFailed() { this.status = "failed"; },
    });

    // Fire 2 simultaneous Retry calls for the same team -> must coalesce into 1 execution
    const [rA, rB] = await Promise.all([
      retryTeamExtractionAndEvaluation(fakeHackId, fakeRoundId, fakeTeamId, { _id: fakeOrgId, role: "organizer" }),
      retryTeamExtractionAndEvaluation(fakeHackId, fakeRoundId, fakeTeamId, { _id: fakeOrgId, role: "organizer" }),
    ]);
    assert.strictEqual(docIntelCalls, 1, "Duplicate concurrent retries must coalesce cleanly");
    assert.strictEqual(rA.report._id, rB.report._id);
    assert.strictEqual(fakeSubmission.roundSubmissions[0].presentationFile.extraction.status, "partial");
    assert.strictEqual(fakeSubmission.roundSubmissions[0].presentationFile.extraction.extractionAttemptId, "ocr_retry_ok_01");
    assert.strictEqual(seenEvalPayload.presentationExtractionStatus, "partial");
    assert.deepStrictEqual(seenEvalPayload.presentationPagesFailedOcr, [3]);
    assert.strictEqual(persistedReportDoc.status, "partial");
    assert.strictEqual(persistedReportDoc.evaluationCompleteness, "partial_extraction");
    assert.strictEqual(persistedReportDoc.totalScore, 68);
    assert.strictEqual(persistedReportDoc.extractionAttemptId, "ocr_retry_ok_01");
    assert.ok(savedExceptionUpdates.length >= 1, "Prior timeout exception must auto-resolve when replaced/cleared");
    assert.deepStrictEqual(savedExceptionUpdates[0].filter.exceptionType.$nin, ["ocr_partial"]);
  } finally {
    delete require.cache[evalCenterServicePath];
    storageMod.readSubmissionFileBuffer = orig.ReadBuf;
    pyClient.runRound1DocumentIntelligence = orig.DocIntel;
    pyClient.runRound1MultiAgentEvaluation = orig.R1Eval;
    Hackathon.findById = orig.HackathonFindById;
    ReviewRound.findById = orig.ReviewRoundFindById;
    ReviewRound.findOne = orig.ReviewRoundFindOne;
    Submission.findOne = orig.SubmissionFindOne;
    Team.findById = orig.TeamFindById;
    Team.findOne = orig.TeamFindOne;
    AIReport.findOne = orig.AIReportFindOne;
    AIReport.create = orig.AIReportCreate;
    AIReport.findById = orig.AIReportFindById;
    AIReport.findByIdAndUpdate = orig.AIReportFindByIdAndUpdate;
    AIReport.updateOne = orig.AIReportUpdateOne;
    EvaluationBatch.find = orig.EvalBatchFind;
    EvaluationJob.updateMany = orig.EvalJobUpdateMany;
    EvaluationJob.create = orig.EvalJobCreate;
    EvaluationJob.findOne = orig.EvalJobFindOne;
    EvaluationException.updateMany = orig.EvalExcUpdateMany;
    EvaluationException.findOne = orig.EvalExcFindOne;
    EvaluationException.create = orig.EvalExcCreate;
    QualificationPreview.updateMany = orig.QualPrevUpdateMany;
    ModelVersion.findOne = orig.ModelFindOne;
    ProblemStatement.countDocuments = orig.ProblemCount;
    Judgment.updateMany = orig.JudgmentUpdateMany;
    AuditLog.create = orig.AuditCreate;
  }

  // 4. Cross-layer source parity for P1/P2 fixes across Qualification, Evaluator, and UI components
  {
    const qeSrc = fs.readFileSync(path.resolve(__dirname, "../services/qualificationEngine.js"), "utf8");
    assert.ok(qeSrc.includes('rep.evaluationCompleteness === "partial_extraction"'));
    assert.ok(qeSrc.includes("shouldRenormalizePartial"));

    const evalPySrc = fs.readFileSync(
      path.resolve(__dirname, "../../python-ai-service/app/services/idea_evaluation/multi_agent_idea_evaluator.py"),
      "utf8"
    );
    assert.ok(evalPySrc.includes('eval_status = "partial" if is_partial_doc else "completed"'));
    assert.ok(evalPySrc.includes("def _reconcile_post_calibration_semantic("));

    const displaySrc = fs.readFileSync(
      path.resolve(__dirname, "../../../hackhub-ai-frontend-comms/src/components/organizer-workspace/round1ExtractionDisplay.ts"),
      "utf8"
    );
    const modalSrc = fs.readFileSync(
      path.resolve(__dirname, "../../../hackhub-ai-frontend-comms/src/components/organizer-workspace/Round1AIReportModal.tsx"),
      "utf8"
    );
    const panelSrc = fs.readFileSync(
      path.resolve(__dirname, "../../../hackhub-ai-frontend-comms/src/components/organizer-workspace/EvaluationCenterSubpanels.tsx"),
      "utf8"
    );
    const normalizerSrc = fs.readFileSync(
      path.resolve(__dirname, "../../../hackhub-ai-frontend-comms/src/components/judge-workspace/round1ProblemTabNormalizer.ts"),
      "utf8"
    );
    const judgeSrc = fs.readFileSync(
      path.resolve(__dirname, "../../../hackhub-ai-frontend-comms/src/components/judge-workspace/JudgeAIEvaluationSection.tsx"),
      "utf8"
    );
    assert.ok(displaySrc.includes("export function resolveRound1ExtractionDisplay("));
    assert.ok(modalSrc.includes("resolveRound1ExtractionDisplay"));
    assert.ok(panelSrc.includes("resolveRound1ExtractionDisplay"));
    assert.ok(normalizerSrc.includes("export function normalizeIdeaEvaluationForProblemTab("));
    assert.ok(judgeSrc.includes("normalizeIdeaEvaluationForProblemTab"));
  }

  console.log("✅ All Round 1 extraction recovery & timeout hierarchy tests passed!");
}

runTests().catch((err) => {
  console.error("❌ round1_extraction_recovery.test.js failed:", err);
  process.exit(1);
});
