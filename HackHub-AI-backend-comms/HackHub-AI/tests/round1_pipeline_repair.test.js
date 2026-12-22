// =============================================
//  HackHub AI — Round 1 Pipeline Repair Tests
// =============================================
// Tests:
//   1. Node ZIP Central Directory parser handles data-descriptor (flags & 0x08, compSize=0)
//      and embedded PK bytes inside deflate payload.
//   2. Node XML entity decoding uses String.fromCodePoint (Telugu + emoji) and extracts hyperlinks.
//   3. Image-heavy zero-text PPTX returns partial + ocrRequired:true (clear OCR warning).
//   4. AIReport Mongoose schema accepts evaluationCompleteness: "not_assessed" and null score/confidence.
//   5. aiEvaluationService separates Tigris/storage errors (STORAGE_AUTH_ERROR, HTML error body, truncated size)
//      from document parsing failures and never records 0/100, LOW originality, or "Project architecture confirmed".
//   6. Legacy Python worker returning overallScore:0 with extractionFailed:true is still persisted as null.
//   7. evaluationCenterService preserves unsupported_ocr & updates pending AIReport on storage errors.
//   8. Frontend Judge/Organizer components expose truthful Not Evaluated / OCR Unavailable / Storage Error states.

const test = require("node:test");
const assert = require("node:assert/strict");
const zlib = require("node:zlib");
const fs = require("node:fs");
const path = require("node:path");

const { extractPptxBuffer } = require("../utils/documentProcessor");
const AIReport = require("../models/AIReport");
const Hackathon = require("../models/Hackathon");
const ReviewRound = require("../models/ReviewRound");
const Team = require("../models/Team");
const Submission = require("../models/Submission");
const ProblemStatement = require("../models/ProblemStatement");
const EvaluationException = require("../models/EvaluationException");
const EvaluationJob = require("../models/EvaluationJob");
const ModelVersion = require("../models/ModelVersion");
const QualificationPreview = require("../models/QualificationPreview");
const Judgment = require("../models/Judgment");
const pythonAiClient = require("../services/pythonAiClient");
const submissionFileStorage = require("../utils/submissionFileStorage");
const aiEvaluationService = require("../services/aiEvaluationService");
const evaluationCenterService = require("../services/evaluationCenterService");

function makeChainable(val) {
  const obj = {
    select() { return obj; },
    populate() { return obj; },
    sort() { return obj; },
    limit() { return obj; },
    lean: async () => val,
    then(resolve, reject) {
      return Promise.resolve(val).then(resolve, reject);
    },
  };
  return obj;
}

/**
 * Builds a minimal ZIP archive where every local file header uses data descriptor
 * (bit 3 set: flags=0x08, compSize=0, uncompSize=0) and puts accurate sizes ONLY in
 * the Central Directory — exactly like macOS PowerPoint / Canva / Google Slides.
 */
function buildDataDescriptorZip(files) {
  const localParts = [];
  const cdParts = [];
  let offset = 0;

  for (const [name, content] of Object.entries(files)) {
    const nameBuf = Buffer.from(name, "utf8");
    const rawBuf = Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8");
    const compBuf = zlib.deflateRawSync(rawBuf);

    // Local header: flags=0x08, compSize=0, uncompSize=0
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x0008, 6);
    lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(0, 18); // compSize intentionally 0!
    lh.writeUInt32LE(0, 22); // uncompSize intentionally 0!
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);

    // Data descriptor PK\x07\x08
    const dd = Buffer.alloc(16);
    dd.writeUInt32LE(0x08074b50, 0);
    dd.writeUInt32LE(0, 4);
    dd.writeUInt32LE(compBuf.length, 8);
    dd.writeUInt32LE(rawBuf.length, 12);

    localParts.push(lh, nameBuf, compBuf, dd);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0x0008, 8);
    cd.writeUInt16LE(8, 10);
    cd.writeUInt32LE(compBuf.length, 20);
    cd.writeUInt32LE(rawBuf.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt16LE(0, 30);
    cd.writeUInt16LE(0, 32);
    cd.writeUInt32LE(offset, 42);
    cdParts.push(cd, nameBuf);

    offset += lh.length + nameBuf.length + compBuf.length + dd.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(Object.keys(files).length, 8);
  eocd.writeUInt16LE(Object.keys(files).length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

test("Node PPTX parser reads data-descriptor ZIP, Unicode code points, and slide hyperlinks", () => {
  const slideXml = `<?xml version="1.0" encoding="UTF-8"?>
    <p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
           xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
      <p:cSld><p:spTree>
        <p:sp>
          <p:nvSpPr><p:ph type="title"/></p:nvSpPr>
          <p:txBody><a:p><a:r><a:t>GEN AI &amp; PE Proposal &#x1F680; PK-Marker-Inside</a:t></a:r></a:p></p:txBody>
        </p:sp>
        <p:sp>
          <p:txBody><a:p><a:r><a:t>Problem Statement: &#x0C05;&#x0C06;&#x0C07; offline triage dashboard with React FastAPI.</a:t></a:r></a:p></p:txBody>
        </p:sp>
      </p:spTree></p:cSld>
    </p:sld>`;
  const relsXml = `<?xml version="1.0" encoding="UTF-8"?>
    <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://demo.hackhub.example/deck"/>
    </Relationships>`;
  const zipBuf = buildDataDescriptorZip({
    "[Content_Types].xml": "<Types/>",
    "ppt/presentation.xml": "<p:presentation/>",
    "ppt/slides/slide1.xml": slideXml,
    "ppt/slides/_rels/slide1.xml.rels": relsXml,
  });

  const out = extractPptxBuffer(zipBuf);
  assert.strictEqual(out.status, "completed");
  assert.strictEqual(out.extractorSource, "node_pptx_cd");
  assert.strictEqual(out.pageCount, 1);
  assert.ok(out.extractedText.includes("🚀"), "Should decode supplementary Unicode code point");
  assert.ok(out.extractedText.includes("అఆఇ"), "Should decode Telugu Unicode entities");
  assert.ok(out.extractedText.includes("https://demo.hackhub.example/deck"), "Should extract external slide hyperlink");
});

test("Node PPTX parser marks image-heavy zero-text deck as unsupported_ocr with ocrRequired=true (0, 1, or many hyperlinks)", () => {
  const imageOnlyNoLinks = buildDataDescriptorZip({
    "[Content_Types].xml": "<Types/>",
    "ppt/presentation.xml": "<p:presentation/>",
    "ppt/slides/slide1.xml": `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:pic/></p:spTree></p:cSld></p:sld>`,
  });
  const out0 = extractPptxBuffer(imageOnlyNoLinks);
  assert.strictEqual(out0.status, "unsupported_ocr");
  assert.strictEqual(out0.ocrRequired, true);
  assert.strictEqual(out0.extractedText, "");
  assert.ok(out0.warnings.some((w) => /embedded image/i.test(w)));

  const imageOnlyOneLink = buildDataDescriptorZip({
    "[Content_Types].xml": "<Types/>",
    "ppt/presentation.xml": "<p:presentation/>",
    "ppt/slides/slide1.xml": `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:pic/></p:spTree></p:cSld></p:sld>`,
    "ppt/slides/_rels/slide1.xml.rels": `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://canva.example/one-link"/></Relationships>`,
  });
  const out1 = extractPptxBuffer(imageOnlyOneLink);
  assert.strictEqual(out1.status, "unsupported_ocr");
  assert.strictEqual(out1.ocrRequired, true);
  assert.strictEqual(out1.extractedText, "");
  assert.deepStrictEqual(out1.slides[0].hyperlinks, ["https://canva.example/one-link"]);

  const imageOnlyMultiLinks = buildDataDescriptorZip({
    "[Content_Types].xml": "<Types/>",
    "ppt/presentation.xml": "<p:presentation/>",
    "ppt/slides/slide1.xml": `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:pic/><p:sp><p:txBody><a:p><a:r><a:t>https://canva.example/bare-text-url</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`,
    "ppt/slides/_rels/slide1.xml.rels": `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://canva.example/design-1"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://github.example/repo-2"/></Relationships>`,
  });
  const outMulti = extractPptxBuffer(imageOnlyMultiLinks);
  assert.strictEqual(outMulti.status, "unsupported_ocr");
  assert.strictEqual(outMulti.ocrRequired, true);
  assert.strictEqual(outMulti.extractedText, "");
  assert.deepStrictEqual(outMulti.slides[0].hyperlinks, [
    "https://canva.example/design-1",
    "https://github.example/repo-2",
  ]);
});

test("Node PPTX parser preserves genuine prose containing URLs and external hyperlinks", () => {
  const zipBuf = buildDataDescriptorZip({
    "[Content_Types].xml": "<Types/>",
    "ppt/presentation.xml": "<p:presentation/>",
    "ppt/slides/slide1.xml": `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:pic/><p:sp><p:txBody><a:p><a:r><a:t>Proposed Solution: Real-time campus monitoring API at https://api.energy.example/v1 using FastAPI.</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`,
    "ppt/slides/_rels/slide1.xml.rels": `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://docs.energy.example/spec"/></Relationships>`,
  });
  const out = extractPptxBuffer(zipBuf);
  assert.strictEqual(out.status, "completed");
  assert.strictEqual(out.ocrRequired, false);
  assert.ok(out.extractedText.includes("https://api.energy.example/v1"));
  assert.ok(out.extractedText.includes("https://docs.energy.example/spec"));
  assert.deepStrictEqual(out.slides[0].hyperlinks, ["https://docs.energy.example/spec"]);
});

test("AIReport schema validates not_assessed completeness and null score/confidence", () => {
  const doc = new AIReport({
    hackathon: "649900000000000000000001",
    reviewRound: "649900000000000000000002",
    team: "649900000000000000000003",
    submission: "649900000000000000000004",
    status: "failed",
    totalScore: null,
    overallConfidence: null,
    evaluationCompleteness: "not_assessed",
    criterionScores: [
      { key: "problem_understanding", maxScore: 20, score: null, confidence: null, verified: false, evaluationBasis: "not_assessed" },
    ],
    originality: { similarityPercentage: null, riskLevel: "NOT_EVALUATED" },
    buildAndExecution: { overallStatus: "NOT_CONFIGURED" },
  });
  const err = doc.validateSync();
  assert.strictEqual(err, undefined);
});

test("aiEvaluationService separates storage failures, rejects HTML error bodies, and never saves 0/100 or LOW originality on failure", async () => {
  const hId = "649900000000000000000101";
  const rId = "649900000000000000000102";
  const tId = "649900000000000000000103";
  const sId = "649900000000000000000104";
  const uId = "649900000000000000000105";
  const orgUser = { _id: uId, role: "organizer" };

  let activePresFile = null;
  let lastSavedReport = null;

  const backups = [
    [Hackathon, "findById", Hackathon.findById],
    [ReviewRound, "findOne", ReviewRound.findOne],
    [Team, "findOne", Team.findOne],
    [Submission, "findOne", Submission.findOne],
    [ProblemStatement, "countDocuments", ProblemStatement.countDocuments],
    [ProblemStatement, "findById", ProblemStatement.findById],
    [AIReport, "findOne", AIReport.findOne],
    [AIReport, "create", AIReport.create],
    [AIReport, "findById", AIReport.findById],
    [AIReport, "findByIdAndUpdate", AIReport.findByIdAndUpdate],
    [EvaluationException, "findOne", EvaluationException.findOne],
    [EvaluationException, "create", EvaluationException.create],
    [EvaluationJob, "create", EvaluationJob.create],
    [ModelVersion, "findOne", ModelVersion.findOne],
    [QualificationPreview, "updateMany", QualificationPreview.updateMany],
    [Judgment, "updateMany", Judgment.updateMany],
    [submissionFileStorage, "readSubmissionFileBuffer", submissionFileStorage.readSubmissionFileBuffer],
    [pythonAiClient, "runRound1MultiAgentEvaluation", pythonAiClient.runRound1MultiAgentEvaluation],
  ];

  Hackathon.findById = () => makeChainable({ _id: hId, organizer: uId, status: "active", activeReviewRound: rId });
  ReviewRound.findOne = () => makeChainable({
    _id: rId, hackathon: hId, roundNumber: 1, roundType: "preliminary", roundMode: "idea",
    evaluatorType: "ai_only", evaluationDomain: "Full-stack Development",
    evaluationCriteria: [{ key: "problem_understanding", criterion: "Problem Understanding", weight: 100, maxScore: 100 }],
  });
  Team.findOne = () => makeChainable({ _id: tId, hackathon: hId, teamName: "codo", isFinalized: true, assignedProblem: null });
  Submission.findOne = () => makeChainable({
    _id: sId, hackathon: hId, team: tId, title: "codo idea", status: "submitted",
    get presentationFile() { return activePresFile; },
    roundSubmissions: [{ roundNumber: 1, status: "submitted", get presentationFile() { return activePresFile; } }],
  });
  ProblemStatement.countDocuments = async () => 0;
  ProblemStatement.findById = () => makeChainable(null);
  AIReport.findOne = () => makeChainable(null);
  AIReport.create = async (d) => ({ ...d, _id: "649900000000000000000199" });
  AIReport.findById = () => makeChainable(lastSavedReport);
  AIReport.findByIdAndUpdate = (_id, update) => {
    lastSavedReport = { _id: String(_id), ...(update.$set || {}) };
    return makeChainable(lastSavedReport);
  };
  EvaluationException.findOne = () => makeChainable(null);
  EvaluationException.create = async (d) => d;
  EvaluationJob.create = async (d) => ({ ...d, _id: "job-r1", async markCompleted() {}, async markFailed() {} });
  ModelVersion.findOne = () => makeChainable(null);
  QualificationPreview.updateMany = async () => ({ modifiedCount: 0 });
  Judgment.updateMany = async () => ({ modifiedCount: 0 });

  // Simulate older Python worker returning overallScore: 0 on extractionFailed: true
  pythonAiClient.runRound1MultiAgentEvaluation = async (args) => ({
    success: true,
    evaluation: {
      overallScore: 0,
      extractionFailed: true,
      extractionStatus: args.submission.presentationExtractionStatus || "failed",
      confidence: 0,
      criteria: [{ key: "problem_understanding", weight: 100, score: 0, weightedScore: 0, reason: "blocked" }],
      exceptionFlags: ["extraction_failure"],
      agentOutputs: [],
      documentIntelligence: { processingErrors: args.submission.presentationExtractionErrors || ["failed"] },
    },
  });

  try {
    activePresFile = {
      fileType: "pptx", originalName: "GEN AI & PE PPTX (4).pptx",
      storageProvider: "tigris", storageKey: "hackhub/test/codo.pptx", sizeBytes: 12000,
      extraction: { status: "failed", extractedText: "" },
    };

    // Case A: STORAGE_AUTH_ERROR
    submissionFileStorage.readSubmissionFileBuffer = async () => {
      const e = new Error("AccessDenied");
      e.code = "STORAGE_AUTH_ERROR";
      e.statusCode = 502;
      throw e;
    };
    await aiEvaluationService.generateAIReport(hId, tId, orgUser, { roundId: rId, roundNumber: 1 });
    assert.strictEqual(lastSavedReport.status, "failed");
    assert.strictEqual(lastSavedReport.totalScore, null);
    assert.strictEqual(lastSavedReport.overallConfidence, null);
    assert.strictEqual(lastSavedReport.evaluationCompleteness, "not_assessed");
    assert.strictEqual(lastSavedReport.failedCriterion, "storage_retrieval");
    assert.ok(lastSavedReport.exceptionFlags.includes("storage_error"));
    assert.strictEqual(lastSavedReport.originality.riskLevel, "NOT_EVALUATED");
    assert.strictEqual(lastSavedReport.buildAndExecution.overallStatus, "NOT_CONFIGURED");
    assert.deepStrictEqual(lastSavedReport.executiveSummary.verifiedCapabilities, []);
    assert.strictEqual(lastSavedReport.criterionScores[0].score, null);

    // Case B: HTML error page masquerading as PPTX
    submissionFileStorage.readSubmissionFileBuffer = async () =>
      Buffer.from("<html><body>502 Bad Gateway</body></html>");
    activePresFile.sizeBytes = 41;
    await aiEvaluationService.generateAIReport(hId, tId, orgUser, { roundId: rId, roundNumber: 1 });
    assert.strictEqual(lastSavedReport.failedCriterion, "storage_retrieval");
    assert.strictEqual(lastSavedReport.totalScore, null);

    // Case C: Truncated file size mismatch
    submissionFileStorage.readSubmissionFileBuffer = async () => Buffer.alloc(100, 1);
    activePresFile.sizeBytes = 50000;
    await aiEvaluationService.generateAIReport(hId, tId, orgUser, { roundId: rId, roundNumber: 1 });
    assert.strictEqual(lastSavedReport.failedCriterion, "storage_retrieval");
    assert.strictEqual(lastSavedReport.totalScore, null);
  } finally {
    for (const [obj, key, orig] of backups) obj[key] = orig;
  }
});

test("evaluationCenterService preserves unsupported_ocr and marks pending AIReport failed on storage error", async () => {
  const objectStorageService = require("../services/objectStorageService");
  const hId = "649900000000000000000201";
  const rId = "649900000000000000000202";
  const tId = "649900000000000000000203";
  const sId = "649900000000000000000204";
  const uId = "649900000000000000000205";
  const orgUser = { _id: uId, role: "organizer" };

  const subDoc = {
    _id: sId, hackathon: hId, team: tId, title: "Robotics Db & Db", status: "submitted",
    presentationFile: {
      fileType: "pdf", originalName: "Robotics Db & Db.pdf", storedName: "tarun.pdf",
      storageProvider: "tigris", storageKey: `hackathons/${hId}/teams/${tId}/presentations/tarun.pdf`, sizeBytes: 1000,
      extraction: { status: "unsupported_ocr", extractedText: "" },
    },
    roundSubmissions: [],
    markModified() {},
    async save() {},
  };

  let currentReport = { status: "pending", totalScore: null, failedCriterion: null, failureReason: null, exceptionFlags: [] };
  const backups = [
    [Hackathon, "findById", Hackathon.findById],
    [ReviewRound, "findOne", ReviewRound.findOne],
    [Submission, "findOne", Submission.findOne],
    [AIReport, "updateOne", AIReport.updateOne],
    [objectStorageService, "getObjectBuffer", objectStorageService.getObjectBuffer],
    [pythonAiClient, "runRound1DocumentIntelligence", pythonAiClient.runRound1DocumentIntelligence],
    [aiEvaluationService, "generateAIReport", aiEvaluationService.generateAIReport],
  ];

  Hackathon.findById = () => makeChainable({ _id: hId, organizer: uId });
  ReviewRound.findOne = () => makeChainable({ _id: rId, hackathon: hId, roundNumber: 1, roundType: "preliminary" });
  Submission.findOne = () => makeChainable(subDoc);
  AIReport.updateOne = async (filter, update) => {
    const allowedStatuses = Array.isArray(filter?.status?.$in)
      ? filter.status.$in
      : [filter?.status];
    if (!allowedStatuses.includes(currentReport.status)) {
      return { matchedCount: 0, modifiedCount: 0 };
    }
    const nextFlags = new Set(currentReport.exceptionFlags || []);
    if (update?.$addToSet?.exceptionFlags) nextFlags.add(update.$addToSet.exceptionFlags);
    currentReport = {
      ...currentReport,
      ...(update?.$set || {}),
      exceptionFlags: Array.from(nextFlags),
    };
    return { matchedCount: 1, modifiedCount: 1 };
  };
  objectStorageService.getObjectBuffer = async () => Buffer.from("%PDF-1.4 mock");
  pythonAiClient.runRound1DocumentIntelligence = async () => ({
    success: true,
    documentIntelligence: {
      documentStatus: "failed",
      extractionStatus: "unsupported_ocr",
      ocrAttempted: false,
      ocrAvailable: false,
      fullText: "",
      slides: [],
      missingSections: [],
      processingWarnings: [],
      processingErrors: ["OCR tools unavailable"],
    },
  });
  aiEvaluationService.generateAIReport = async () => ({ status: "failed", totalScore: null });

  try {
    await evaluationCenterService.retryTeamExtractionAndEvaluation(hId, rId, tId, orgUser, { roundNumber: 1 });
    assert.strictEqual(subDoc.presentationFile.extraction.status, "unsupported_ocr");
    assert.strictEqual(subDoc.presentationFile.extraction.ocrRequired, true);

    // 1. Storage error updates pending report
    currentReport = { status: "pending", totalScore: null, failedCriterion: null, failureReason: null, exceptionFlags: [] };
    objectStorageService.getObjectBuffer = async () => {
      const e = new Error("AccessDenied");
      e.code = "STORAGE_AUTH_ERROR";
      e.statusCode = 502;
      throw e;
    };
    await assert.rejects(
      () => evaluationCenterService.retryTeamExtractionAndEvaluation(hId, rId, tId, orgUser, { roundNumber: 1 }),
      (err) => err.message === "AccessDenied" && err.errorCategory === "storage_failure"
    );
    assert.strictEqual(currentReport.status, "failed");
    assert.strictEqual(currentReport.failedCriterion, "storage_retrieval");
    assert.strictEqual(currentReport.totalScore, null);
    assert.ok(currentReport.exceptionFlags.includes("storage_error"));
    assert.strictEqual(subDoc.presentationFile.extraction.status, "unsupported_ocr");

    // 2. Upstream AI 503 error updates existing failed report with accurate new reason
    currentReport = {
      status: "failed",
      totalScore: null,
      failedCriterion: "document_extraction",
      failureReason: "stale error",
      exceptionFlags: ["extraction_failure"],
    };
    objectStorageService.getObjectBuffer = async () => Buffer.from("%PDF-1.4 mock");
    pythonAiClient.runRound1DocumentIntelligence = async () => {
      const e = new Error("Python AI busy");
      e.statusCode = 503;
      throw e;
    };
    await assert.rejects(
      () => evaluationCenterService.retryTeamExtractionAndEvaluation(hId, rId, tId, orgUser, { roundNumber: 1 }),
      (err) => err.statusCode === 503 && err.errorCategory === "upstream_ai_failure"
    );
    assert.strictEqual(currentReport.status, "failed");
    assert.strictEqual(currentReport.failedCriterion, "ai_service_unavailable");
    assert.strictEqual(currentReport.failureReason, "Python AI busy");
    assert.ok(currentReport.exceptionFlags.includes("ai_service_failure"));

    // 3. Completed report must NEVER be overwritten
    currentReport = { status: "completed", totalScore: 84, failedCriterion: null, failureReason: null, exceptionFlags: [] };
    await assert.rejects(() => evaluationCenterService.retryTeamExtractionAndEvaluation(hId, rId, tId, orgUser, { roundNumber: 1 }));
    assert.strictEqual(currentReport.status, "completed");
    assert.strictEqual(currentReport.totalScore, 84);

    // 4. Partial report must NEVER be overwritten
    currentReport = { status: "partial", totalScore: 62, failedCriterion: null, failureReason: null, exceptionFlags: [] };
    await assert.rejects(() => evaluationCenterService.retryTeamExtractionAndEvaluation(hId, rId, tId, orgUser, { roundNumber: 1 }));
    assert.strictEqual(currentReport.status, "partial");
    assert.strictEqual(currentReport.totalScore, 62);
  } finally {
    for (const [obj, key, orig] of backups) obj[key] = orig;
  }
});

test("Frontend evaluation views eliminate misleading defaults", () => {
  const judgeFile = path.resolve(
    __dirname,
    "../../../hackhub-ai-frontend-comms/src/components/judge-workspace/JudgeAIEvaluationSection.tsx"
  );
  const subpanelsFile = path.resolve(
    __dirname,
    "../../../hackhub-ai-frontend-comms/src/components/organizer-workspace/EvaluationCenterSubpanels.tsx"
  );
  const displayHelperFile = path.resolve(
    __dirname,
    "../../../hackhub-ai-frontend-comms/src/components/organizer-workspace/round1ExtractionDisplay.ts"
  );
  const modalFile = path.resolve(
    __dirname,
    "../../../hackhub-ai-frontend-comms/src/components/organizer-workspace/Round1AIReportModal.tsx"
  );

  const judgeSrc = fs.readFileSync(judgeFile, "utf8");
  const subpanelsRawSrc = fs.readFileSync(subpanelsFile, "utf8");
  const displayHelperSrc = fs.readFileSync(displayHelperFile, "utf8");
  const subpanelsSrc = `${subpanelsRawSrc}\n${displayHelperSrc}`;
  const modalRawSrc = fs.readFileSync(modalFile, "utf8");
  const modalSrc = `${modalRawSrc}\n${displayHelperSrc}`;

  assert.ok(!judgeSrc.includes("Project architecture confirmed"));
  assert.ok(judgeSrc.includes("7-AGENT IDEA PIPELINE"));
  assert.ok(judgeSrc.includes("NOT_EVALUATED"));
  assert.ok(judgeSrc.includes("NOT_CONFIGURED"));
  assert.ok(judgeSrc.includes("Not Evaluated"));
  assert.ok(subpanelsRawSrc.includes("resolveRound1ExtractionDisplay"));
  assert.ok(modalRawSrc.includes("resolveRound1ExtractionDisplay"));
  assert.ok(subpanelsSrc.includes("OCR unavailable"));
  assert.ok(subpanelsSrc.includes("Native extraction completed"));
  assert.ok(subpanelsSrc.includes("OCR completed"));
  assert.ok(subpanelsSrc.includes("OCR partially completed"));
  assert.ok(subpanelsSrc.includes("OCR timeout"));
  assert.ok(subpanelsSrc.includes("OCR quota exceeded"));
  assert.ok(subpanelsSrc.includes("storage error"));
  assert.ok(modalSrc.includes("Not Assessed"));
  assert.ok(modalSrc.includes("OCR unavailable"));
  assert.ok(modalSrc.includes("Pages/Slides Needing OCR"));
  assert.ok(modalSrc.includes("Processed via OCR"));
  assert.ok(modalSrc.includes("Blocked — Not Executed"));
  assert.ok(modalSrc.includes("blocked_by_extraction_failure"));

  const studentFlowFile = path.resolve(
    __dirname,
    "../../../hackhub-ai-frontend-comms/src/components/student-workspace/Round1IdeaSubmissionFlow.tsx"
  );
  const studentFlowSrc = fs.readFileSync(studentFlowFile, "utf8");
  assert.ok(studentFlowSrc.includes("AI &amp; Visual Extraction Notice"));
});

test("Mixed PPTX marks pagesRequiringOcr without breaking hasReusableExtractedText safety", () => {
  const mixedPptx = buildDataDescriptorZip({
    "[Content_Types].xml": "<Types/>",
    "ppt/presentation.xml": "<p:presentation/>",
    "ppt/slides/slide1.xml": `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Problem Statement: Rural clinics lack cold-chain vaccine telemetry during cellular outages. Proposed Solution: BLE sensors with local flash buffer and automated SMS escalation gateway alerts for nurses across rural PHCs.</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`,
    "ppt/slides/slide2.xml": `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:pic/><p:sp><p:txBody><a:p><a:r><a:t>Architecture Diagram</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`,
  });
  const ext = extractPptxBuffer(mixedPptx);
  assert.strictEqual(ext.status, "completed");
  assert.strictEqual(ext.ocrRequired, false);
  assert.strictEqual(ext.ocrRecommended, true);
  assert.deepStrictEqual(ext.pagesRequiringOcr, [2]);

  // Node-extracted mixed PPTX must NOT bypass Python selective OCR
  assert.strictEqual(
    aiEvaluationService.hasReusableExtractedText({ fileType: "pptx", extraction: ext }),
    false
  );
  // Once Python DocIntel finishes, extracted text IS reusable
  assert.strictEqual(
    aiEvaluationService.hasReusableExtractedText({
      fileType: "pptx",
      extraction: { ...ext, extractorSource: "python_doc_intel", ocrRequired: false },
    }),
    true
  );
});

test("EvaluationException schema accepts all OCR exception types and retry propagates OCR status", async () => {
  const EvaluationException = require("../models/EvaluationException");
  for (const exType of [
    "unsupported_ocr",
    "ocr_partial",
    "ocr_failed",
    "ocr_timeout",
    "ocr_rate_limited",
    "storage_error",
  ]) {
    const doc = new EvaluationException({
      hackathon: "649900000000000000000001",
      reviewRound: "649900000000000000000002",
      team: "649900000000000000000003",
      submission: "649900000000000000000004",
      exceptionType: exType,
      severity: "high",
      reason: `Test ${exType}`,
    });
    await doc.validate();
  }

  const objectStorageService = require("../services/objectStorageService");
  const hId = "649900000000000000000301";
  const rId = "649900000000000000000302";
  const tId = "649900000000000000000303";
  const sId = "649900000000000000000304";
  const uId = "649900000000000000000305";
  const orgUser = { _id: uId, role: "organizer" };

  const subDoc = {
    _id: sId,
    hackathon: hId,
    team: tId,
    title: "OCR Timeout Deck",
    status: "submitted",
    presentationFile: {
      fileType: "pdf",
      originalName: "scanned_timeout.pdf",
      storedName: "scanned_timeout.pdf",
      storageProvider: "tigris",
      storageKey: `hackathons/${hId}/teams/${tId}/presentations/scanned_timeout.pdf`,
      sizeBytes: 1200,
      extraction: { status: "pending", extractedText: "" },
    },
    roundSubmissions: [],
    markModified() {},
    async save() {},
  };

  const backups = [
    [Hackathon, "findById", Hackathon.findById],
    [ReviewRound, "findOne", ReviewRound.findOne],
    [Submission, "findOne", Submission.findOne],
    [objectStorageService, "getObjectBuffer", objectStorageService.getObjectBuffer],
    [pythonAiClient, "runRound1DocumentIntelligence", pythonAiClient.runRound1DocumentIntelligence],
    [aiEvaluationService, "generateAIReport", aiEvaluationService.generateAIReport],
  ];

  Hackathon.findById = () => makeChainable({ _id: hId, organizer: uId });
  ReviewRound.findOne = () => makeChainable({ _id: rId, hackathon: hId, roundNumber: 1, roundType: "preliminary" });
  Submission.findOne = () => makeChainable(subDoc);
  objectStorageService.getObjectBuffer = async () => Buffer.from("%PDF-1.4 mock");
  aiEvaluationService.generateAIReport = async () => ({ status: "failed", totalScore: null });

  try {
    // 1. OCR timeout fails closed and records ocrTimeout metadata
    pythonAiClient.runRound1DocumentIntelligence = async () => ({
      success: true,
      documentIntelligence: {
        documentStatus: "failed",
        extractionStatus: "ocr_timeout",
        ocrActivated: true,
        ocrAttempted: true,
        ocrStatus: "ocr_timeout",
        ocrProvider: "gemini",
        ocrModel: "gemini-3.1-flash-lite",
        pagesRequiringOcr: [1, 2],
        pagesProcessedWithOcr: [],
        pagesFailedOcr: [1, 2],
        fullText: "",
        slides: [],
        missingSections: [],
        processingWarnings: [],
        processingErrors: ["Gemini OCR timed out."],
      },
    });
    await evaluationCenterService.retryTeamExtractionAndEvaluation(hId, rId, tId, orgUser, { roundNumber: 1 });
    assert.strictEqual(subDoc.presentationFile.extraction.status, "failed");
    assert.strictEqual(subDoc.presentationFile.extraction.ocrStatus, "ocr_timeout");
    assert.strictEqual(subDoc.presentationFile.extraction.ocrProvider, "gemini");
    assert.deepStrictEqual(subDoc.presentationFile.extraction.pagesRequiringOcr, [1, 2]);
    assert.deepStrictEqual(subDoc.presentationFile.extraction.pagesFailedOcr, [1, 2]);

    // 2. OCR completed records full metadata and extracted text
    pythonAiClient.runRound1DocumentIntelligence = async () => ({
      success: true,
      documentIntelligence: {
        documentStatus: "processed",
        extractionStatus: "completed",
        ocrActivated: true,
        ocrAttempted: true,
        ocrStatus: "ocr_completed",
        ocrProvider: "gemini",
        ocrModel: "gemini-3.1-flash-lite",
        pagesRequiringOcr: [1, 2],
        pagesProcessedWithOcr: [1, 2],
        pagesFailedOcr: [],
        ocrTokenUsage: { promptTokens: 400, candidatesTokens: 120, totalTokens: 520, estimatedCostUsd: 0.000066 },
        fullText: "[Page 1]\nCampus Energy Telemetry System",
        slides: [{ slideNumber: 1, text: "Campus Energy Telemetry System", hasDiagrams: true }],
        missingSections: [],
        processingWarnings: [],
        processingErrors: [],
      },
    });
    aiEvaluationService.generateAIReport = async () => ({ status: "completed", totalScore: 78 });
    await evaluationCenterService.retryTeamExtractionAndEvaluation(hId, rId, tId, orgUser, { roundNumber: 1 });
    assert.strictEqual(subDoc.presentationFile.extraction.status, "completed");
    assert.strictEqual(subDoc.presentationFile.extraction.ocrStatus, "ocr_completed");
    assert.deepStrictEqual(subDoc.presentationFile.extraction.pagesProcessedWithOcr, [1, 2]);
    assert.ok(subDoc.presentationFile.extraction.ocrSummary.includes("520 tokens"));
  } finally {
    for (const [obj, key, orig] of backups) obj[key] = orig;
  }
});

test("Node PPTX parser and preview renderer support 1,041 & 2,050 entries, cap 30 slides, and block unsafe archives", async () => {
  const { generatePresentationPreviewAssets } = require("../utils/presentationPreviewRenderer");

  const makeEntryTupleZip = (entriesList) => {
    const localParts = [];
    const cdParts = [];
    let offset = 0;
    for (const [name, content, extraFlags = 0] of entriesList) {
      const nameBuf = Buffer.from(name, "utf8");
      const rawBuf = Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8");
      const compBuf = zlib.deflateRawSync(rawBuf);
      const flags = 0x0008 | extraFlags;

      const lh = Buffer.alloc(30);
      lh.writeUInt32LE(0x04034b50, 0);
      lh.writeUInt16LE(20, 4);
      lh.writeUInt16LE(flags, 6);
      lh.writeUInt16LE(8, 8);
      lh.writeUInt16LE(nameBuf.length, 26);

      const dd = Buffer.alloc(16);
      dd.writeUInt32LE(0x08074b50, 0);
      dd.writeUInt32LE(compBuf.length, 8);
      dd.writeUInt32LE(rawBuf.length, 12);

      localParts.push(lh, nameBuf, compBuf, dd);

      const cd = Buffer.alloc(46);
      cd.writeUInt32LE(0x02014b50, 0);
      cd.writeUInt16LE(20, 4);
      cd.writeUInt16LE(20, 6);
      cd.writeUInt16LE(flags, 8);
      cd.writeUInt16LE(8, 10);
      cd.writeUInt32LE(compBuf.length, 20);
      cd.writeUInt32LE(rawBuf.length, 24);
      cd.writeUInt16LE(nameBuf.length, 28);
      cd.writeUInt32LE(offset, 42);
      cdParts.push(cd, nameBuf);
      offset += lh.length + nameBuf.length + compBuf.length + dd.length;
    }
    const cdBuf = Buffer.concat(cdParts);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(entriesList.length, 8);
    eocd.writeUInt16LE(entriesList.length, 10);
    eocd.writeUInt32LE(cdBuf.length, 12);
    eocd.writeUInt32LE(offset, 16);
    return Buffer.concat([...localParts, cdBuf, eocd]);
  };

  // 1. 1,041-entry complex PPTX -> extraction AND SVG preview renderer both succeed
  const baseEntries1041 = [
    ["[Content_Types].xml", "<Types/>"],
    ["ppt/presentation.xml", '<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:sldSz cx="9144000" cy="5143500"/></p:presentation>'],
    ["ppt/slides/slide1.xml", `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Smart Campus Energy Telemetry with FastAPI, TimescaleDB and React</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`],
  ];
  for (let i = baseEntries1041.length; i < 1041; i += 1) {
    baseEntries1041.push([`ppt/diagrams/node${i}.xml`, `<a:clrMap/>`]);
  }
  const zip1041 = makeEntryTupleZip(baseEntries1041);
  const ext1041 = extractPptxBuffer(zip1041);
  assert.strictEqual(ext1041.status, "completed");
  assert.strictEqual(ext1041.archiveStats.entryCount, 1041);
  assert.ok(ext1041.extractedText.includes("TimescaleDB"));

  const preview1041 = await generatePresentationPreviewAssets("pptx", zip1041);
  assert.strictEqual(preview1041.status, "ready");
  assert.strictEqual(preview1041.slideCount, 1);

  // 2. 2,050-entry PPTX passes cleanly
  const entries2050 = [...baseEntries1041];
  for (let i = entries2050.length; i < 2050; i += 1) {
    entries2050.push([`ppt/media/asset${i}.png`, "PNG_DUMMY_DATA"]);
  }
  const ext2050 = extractPptxBuffer(makeEntryTupleZip(entries2050));
  assert.strictEqual(ext2050.status, "completed");
  assert.strictEqual(ext2050.archiveStats.entryCount, 2050);

  // 3. Configurable entry limit enforced cleanly (override MAX_PPTX_ZIP_ENTRIES=600)
  const origLimit = process.env.MAX_PPTX_ZIP_ENTRIES;
  process.env.MAX_PPTX_ZIP_ENTRIES = "600";
  try {
    const extOver = extractPptxBuffer(zip1041);
    assert.strictEqual(extOver.status, "failed");
    assert.strictEqual(extOver.failureCode, "archive_entry_limit_exceeded");
    assert.strictEqual(extOver.recoverable, false);
  } finally {
    if (origLimit === undefined) delete process.env.MAX_PPTX_ZIP_ENTRIES;
    else process.env.MAX_PPTX_ZIP_ENTRIES = origLimit;
  }

  // 4. 35-slide PPTX truncates cleanly to 30 slides with explicit warning
  const entries35Slides = [
    ["[Content_Types].xml", "<Types/>"],
    ["ppt/presentation.xml", "<p:presentation/>"],
  ];
  for (let s = 1; s <= 35; s += 1) {
    entries35Slides.push([
      `ppt/slides/slide${s}.xml`,
      `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Slide ${s} telemetry engineering architecture overview content</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`,
    ]);
  }
  const ext35 = extractPptxBuffer(makeEntryTupleZip(entries35Slides));
  assert.strictEqual(ext35.status, "completed");
  assert.strictEqual(ext35.pageCount, 30);
  assert.ok(ext35.warnings.some((w) => w.includes("35 slides") && w.includes("30-slide limit")));

  // 5. Security rejections: path traversal, encrypted ZIP flag, duplicate paths, XXE <!ENTITY
  const extTrav = extractPptxBuffer(makeEntryTupleZip([
    ["[Content_Types].xml", "<Types/>"],
    ["../../etc/passwd", "root:x:0:0"],
  ]));
  assert.strictEqual(extTrav.status, "failed");
  assert.strictEqual(extTrav.failureCode, "archive_path_traversal");

  const extEnc = extractPptxBuffer(makeEntryTupleZip([
    ["[Content_Types].xml", "<Types/>"],
    ["ppt/slides/slide1.xml", "locked", 0x0001],
  ]));
  assert.strictEqual(extEnc.status, "failed");
  assert.strictEqual(extEnc.failureCode, "encrypted_archive");

  const extDup = extractPptxBuffer(makeEntryTupleZip([
    ["[Content_Types].xml", "<Types/>"],
    ["ppt/slides/slide1.xml", "<a/>"],
    ["ppt/slides/SLIDE1.XML", "<b/>"],
  ]));
  assert.strictEqual(extDup.status, "failed");
  assert.strictEqual(extDup.failureCode, "corrupted_archive");

  const extXxe = extractPptxBuffer(makeEntryTupleZip([
    ["[Content_Types].xml", "<Types/>"],
    ["ppt/presentation.xml", "<p:presentation/>"],
    ["ppt/slides/slide1.xml", '<!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><p:sld/>'],
  ]));
  assert.strictEqual(extXxe.status, "failed");
  assert.strictEqual(extXxe.failureCode, "corrupted_archive");
  assert.ok(extXxe.errors.some((e) => e.includes("DTD/ENTITY")));
});

test("Archive exception enums, AIReport failureCode persistence & Organizer UI recoverability badges", async () => {
  for (const exType of [
    "archive_entry_limit_exceeded",
    "archive_decompressed_size_exceeded",
    "archive_entry_size_exceeded",
    "archive_compression_ratio_exceeded",
    "archive_path_traversal",
    "corrupted_archive",
    "encrypted_archive",
    "unsupported_presentation",
    "ocr_disabled",
    "extraction_failed",
  ]) {
    const doc = new EvaluationException({
      hackathon: "649900000000000000000001",
      reviewRound: "649900000000000000000002",
      team: "649900000000000000000003",
      submission: "649900000000000000000004",
      exceptionType: exType,
      severity: "high",
      reason: `Archive policy check: ${exType}`,
    });
    await doc.validate();
  }

  const reportDoc = new AIReport({
    hackathon: "649900000000000000000001",
    reviewRound: "649900000000000000000002",
    team: "649900000000000000000003",
    submission: "649900000000000000000004",
    status: "failed",
    totalScore: null,
    overallConfidence: null,
    evaluationCompleteness: "not_assessed",
    failureCode: "archive_entry_limit_exceeded",
    recoverable: false,
  });
  await reportDoc.validate();

  const subpanelsRawSrc = fs.readFileSync(
    path.resolve(__dirname, "../../../hackhub-ai-frontend-comms/src/components/organizer-workspace/EvaluationCenterSubpanels.tsx"),
    "utf8"
  );
  const displayHelperSrc = fs.readFileSync(
    path.resolve(__dirname, "../../../hackhub-ai-frontend-comms/src/components/organizer-workspace/round1ExtractionDisplay.ts"),
    "utf8"
  );
  const subpanelsSrc = `${subpanelsRawSrc}\n${displayHelperSrc}`;
  const modalSrc = fs.readFileSync(
    path.resolve(__dirname, "../../../hackhub-ai-frontend-comms/src/components/organizer-workspace/Round1AIReportModal.tsx"),
    "utf8"
  );
  assert.ok(subpanelsRawSrc.includes("resolveRound1ExtractionDisplay"));
  assert.ok(subpanelsSrc.includes("Entry limit exceeded"));
  assert.ok(subpanelsSrc.includes("refetchReadiness();"));
  assert.ok(subpanelsSrc.includes('"Not Assessed"'));
  assert.ok(modalSrc.includes("Recoverable on Retry"));
  assert.ok(modalSrc.includes("Student Re-upload Required"));
  assert.ok(modalSrc.includes("Archive stats:"));
});

test("AIReport persists accuracy telemetry (recommendationReason, problemUnderstanding, evidenceBreakdown, deductionReasons) and UI renders them", async () => {
  const reportDoc = new AIReport({
    hackathon: "649900000000000000000001",
    reviewRound: "649900000000000000000002",
    team: "649900000000000000000003",
    submission: "649900000000000000000004",
    status: "completed",
    totalScore: 12.5,
    overallConfidence: 0.45,
    recommendation: "eliminate",
    recommendationReason: "Low problem alignment (broadly_related_no_solution): academic deck proposes no omnichannel solution.",
    problemUnderstanding: { title: "Omnichannel Customer Support Inbox", structuredRequirements: [] },
    evidenceBreakdown: {
      demonstrated: [],
      mentionedWithoutExplanation: ["Technology Stack"],
      missing: ["Proposed Solution"],
      unrelated: ["REQ-03: Academic theory only"],
      unverified: [],
    },
    criterionScores: [
      {
        key: "technical_feasibility",
        name: "Technical Feasibility",
        score: 1.5,
        maxScore: 25,
        deductionReasons: ["No architecture addressing the assigned problem"],
        relevanceClassification: "broadly_related_no_solution",
      },
    ],
  });
  await reportDoc.validate();
  assert.strictEqual(reportDoc.recommendationReason.includes("academic deck"), true);
  assert.deepStrictEqual(reportDoc.criterionScores[0].deductionReasons, ["No architecture addressing the assigned problem"]);

  const modalSrc = fs.readFileSync(
    path.resolve(__dirname, "../../../hackhub-ai-frontend-comms/src/components/organizer-workspace/Round1AIReportModal.tsx"),
    "utf8"
  );
  assert.ok(modalSrc.includes("Topic Similarity"));
  assert.ok(modalSrc.includes("Solution Relevance"));
  assert.ok(modalSrc.includes("Requirement Satisfaction"));
  assert.ok(modalSrc.includes("Problem Requirement Coverage Matrix"));
  assert.ok(modalSrc.includes("Submission Compliance Summary Matrix"));
  assert.ok(modalSrc.includes("Recommendation Rationale:"));
  assert.ok(modalSrc.includes("Deductions:"));
  assert.ok(modalSrc.includes("Evidence &amp; Missing Information Audit"));
});
