// =============================================
//  Phase 3: AI Evaluation Memory & Performance
//  Regression & Boundary Verification Suite
// =============================================
const assert = require("assert");
const fs = require("fs");
const fsp = fs.promises;
const os = require("os");
const path = require("path");
const { Writable } = require("stream");

const {
  createConcurrencyLimiter,
  round1ExtractionLimiter,
  uploadExtractionLimiter,
} = require("../utils/asyncConcurrencyLimiter");
const documentProcessor = require("../utils/documentProcessor");
const zlib = require("zlib");
const submissionFileStorage = require("../utils/submissionFileStorage");
const pythonAiClient = require("../services/pythonAiClient");
const aiEvaluationService = require("../services/aiEvaluationService");
const evaluationCenterService = require("../services/evaluationCenterService");

const Hackathon = require("../models/Hackathon");
const ReviewRound = require("../models/ReviewRound");
const Team = require("../models/Team");
const Submission = require("../models/Submission");
const ProblemStatement = require("../models/ProblemStatement");
const AIReport = require("../models/AIReport");
const EvaluationException = require("../models/EvaluationException");
const EvaluationJob = require("../models/EvaluationJob");
const ModelVersion = require("../models/ModelVersion");
const MentorFeedback = require("../models/MentorFeedback");
const JudgeAssignment = require("../models/JudgeAssignment");

const { MAX_EVAL_FILE_BYTES, hasReusableExtractedText, preparePresentationPayloadBytes } =
  aiEvaluationService;

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const makeChainable = (val) => {
  const obj = {
    then: (res, rej) => Promise.resolve(val).then(res, rej),
    catch: (rej) => Promise.resolve(val).catch(rej),
    finally: (cb) => Promise.resolve(val).finally(cb),
    select: () => obj,
    sort: () => obj,
    populate: () => obj,
    lean: () => Promise.resolve(val),
  };
  return obj;
};

let passed = 0;
let failed = 0;

async function runTest(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  FAIL  ${name}\n        ${err.stack || err.message}`);
  }
}

async function main() {
  console.log("Running Phase 3 AI Evaluation Memory & Performance tests...");

  // 1. Text reuse helper tests (Phase A hardened parity & partial PDF protection)
  await runTest("hasReusableExtractedText: PPTX/PDF/PPT rules", async () => {
    const validText = "Slide 1: Offline cold-chain vaccine telemetry system architecture.";
    const richSlide = {
      slideNumber: 1,
      text: validText,
      visualDescription: "Contains 1 table(s)",
      speakerNotes: "Field note",
      hasDiagrams: true,
      headings: ["Architecture"],
      tables: [["Layer", "Stack"]],
      imageCount: 0,
      chartCount: 0,
    };
    assert.strictEqual(
      hasReusableExtractedText({
        fileType: "pptx",
        extraction: { status: "completed", pageCount: 1, extractedText: validText, slides: [richSlide] },
      }),
      true
    );
    // Reject PPTX lacking structured visual/table/notes metadata (must not lose diagrams/notes/tables)
    assert.strictEqual(
      hasReusableExtractedText({ fileType: "pptx", extraction: { status: "completed", extractedText: validText } }),
      false
    );
    // Reject partial/Node-basic PDF > 20 chars so pypdf/OCR cannot be bypassed
    assert.strictEqual(
      hasReusableExtractedText({
        fileType: "pdf",
        extraction: { status: "completed", extractorSource: "node_basic_pdf", extractedText: validText },
      }),
      false
    );
    assert.strictEqual(
      hasReusableExtractedText({
        fileType: "pdf",
        extraction: { status: "completed", extractorSource: "python_doc_intel", extractedText: validText },
      }),
      true
    );
    assert.strictEqual(
      hasReusableExtractedText({ fileType: "ppt", extraction: { status: "partial", extractedText: validText } }),
      true
    );
    // Reject partial PPTX/PDF, failed, short text, errors, or forceReextract
    assert.strictEqual(
      hasReusableExtractedText({
        fileType: "pptx",
        extraction: { status: "partial", pageCount: 1, extractedText: validText, slides: [richSlide] },
      }),
      false
    );
    assert.strictEqual(
      hasReusableExtractedText({ fileType: "pdf", extraction: { status: "failed", extractedText: validText } }),
      false
    );
    assert.strictEqual(
      hasReusableExtractedText({
        fileType: "pptx",
        extraction: { status: "completed", pageCount: 1, extractedText: "short", slides: [richSlide] },
      }),
      false
    );
    assert.strictEqual(
      hasReusableExtractedText({
        fileType: "pptx",
        extraction: { status: "completed", pageCount: 1, extractedText: validText, slides: [richSlide], errors: ["parse warning"] },
      }),
      false
    );
    assert.strictEqual(
      hasReusableExtractedText(
        { fileType: "pptx", extraction: { status: "completed", pageCount: 1, extractedText: validText, slides: [richSlide] } },
        { forceReextract: true }
      ),
      false
    );
  });

  // 2. preparePresentationPayloadBytes: small, reuse, 20 MB boundary, oversized, null/empty
  await runTest("preparePresentationPayloadBytes: skips file read when extracted text is reusable", async () => {
    const origRead = submissionFileStorage.readSubmissionFileBuffer;
    let readCalled = 0;
    submissionFileStorage.readSubmissionFileBuffer = async () => {
      readCalled += 1;
      return Buffer.from("should not be read");
    };
    try {
      const out = await preparePresentationPayloadBytes({
        hackathonId: "h1",
        teamId: "t1",
        presFile: {
          fileType: "pptx",
          storageKey: "presentations/h1/t1/deck.pptx",
          sizeBytes: MAX_EVAL_FILE_BYTES, // exact 20 MB boundary
          extraction: {
            status: "completed",
            pageCount: 1,
            extractedText: "[Slide 1]\nColdGuard offline telemetry architecture and SMS triage.",
            slides: [
              {
                slideNumber: 1,
                text: "ColdGuard offline telemetry architecture and SMS triage.",
                visualDescription: "",
                speakerNotes: "",
                hasDiagrams: false,
                headings: [],
                tables: [],
                imageCount: 0,
                chartCount: 0,
              },
            ],
          },
        },
      });
      assert.strictEqual(readCalled, 0);
      assert.strictEqual(out.reusedText, true);
      assert.deepStrictEqual(out.b64Field, {});
      assert.strictEqual(out.errorStatus, "");
    } finally {
      submissionFileStorage.readSubmissionFileBuffer = origRead;
    }
  });

  await runTest("preparePresentationPayloadBytes: missing extracted text falls back to bounded base64 read", async () => {
    const origRead = submissionFileStorage.readSubmissionFileBuffer;
    let capturedOpts = null;
    const sampleBuf = Buffer.from("PK\x03\x04small-pptx-sample");
    submissionFileStorage.readSubmissionFileBuffer = async (_h, _t, _m, _s, opts) => {
      capturedOpts = opts;
      return sampleBuf;
    };
    try {
      const out = await preparePresentationPayloadBytes({
        hackathonId: "h1",
        teamId: "t1",
        presFile: {
          fileType: "pptx",
          storageKey: "presentations/h1/t1/deck.pptx",
          sizeBytes: sampleBuf.length,
          extraction: { status: "partial", extractedText: "" },
        },
      });
      assert.strictEqual(out.reusedText, false);
      assert.strictEqual(out.errorStatus, "");
      assert.strictEqual(capturedOpts.maxBytes, MAX_EVAL_FILE_BYTES);
      assert.strictEqual(out.b64Field.pptx_bytes_b64, sampleBuf.toString("base64"));
    } finally {
      submissionFileStorage.readSubmissionFileBuffer = origRead;
    }
  });

  await runTest("preparePresentationPayloadBytes: accepts exact 20 MB buffer and rejects 20 MB + 1 B", async () => {
    const origRead = submissionFileStorage.readSubmissionFileBuffer;
    let readCalled = 0;
    try {
      // Exact 20 MB declared metadata + buffer should succeed cleanly
      const exactBuf = Buffer.alloc(MAX_EVAL_FILE_BYTES, 0x41);
      submissionFileStorage.readSubmissionFileBuffer = async () => {
        readCalled += 1;
        return exactBuf;
      };
      const okOut = await preparePresentationPayloadBytes({
        hackathonId: "h1",
        teamId: "t1",
        presFile: {
          fileType: "pdf",
          storageKey: "presentations/h1/t1/exact20mb.pdf",
          sizeBytes: MAX_EVAL_FILE_BYTES,
          extraction: { status: "partial", extractedText: "" },
        },
      });
      assert.strictEqual(readCalled, 1);
      assert.strictEqual(okOut.errorStatus, "");
      assert.ok(okOut.b64Field.pdf_bytes_b64 && okOut.b64Field.pdf_bytes_b64.length > MAX_EVAL_FILE_BYTES);

      // Oversized declared metadata (20 MB + 1 B) must skip read immediately
      readCalled = 0;
      const metaOver = await preparePresentationPayloadBytes({
        hackathonId: "h1",
        teamId: "t1",
        presFile: {
          fileType: "pdf",
          storageKey: "presentations/h1/t1/over20mb.pdf",
          sizeBytes: MAX_EVAL_FILE_BYTES + 1,
          extraction: { status: "partial", extractedText: "" },
        },
      });
      assert.strictEqual(readCalled, 0);
      assert.strictEqual(metaOver.errorStatus, "failed");
      assert.match(metaOver.errorMessage, /20 MB/i);

      // Understated sizeBytes but oversized actual buffer
      submissionFileStorage.readSubmissionFileBuffer = async () => Buffer.alloc(MAX_EVAL_FILE_BYTES + 1, 0x42);
      const bufOver = await preparePresentationPayloadBytes({
        hackathonId: "h1",
        teamId: "t1",
        presFile: {
          fileType: "pptx",
          storageKey: "presentations/h1/t1/lied.pptx",
          sizeBytes: 1024,
          extraction: { status: "partial", extractedText: "" },
        },
      });
      assert.strictEqual(bufOver.errorStatus, "failed");
      assert.match(bufOver.errorMessage, /20 MB/i);
    } finally {
      submissionFileStorage.readSubmissionFileBuffer = origRead;
    }
  });

  await runTest("preparePresentationPayloadBytes: handles null and 0-byte buffers explicitly", async () => {
    const origRead = submissionFileStorage.readSubmissionFileBuffer;
    try {
      submissionFileStorage.readSubmissionFileBuffer = async () => null;
      const nullOut = await preparePresentationPayloadBytes({
        hackathonId: "h1",
        teamId: "t1",
        presFile: {
          fileType: "ppt",
          storageKey: "presentations/h1/t1/missing.ppt",
          extraction: { status: "failed", extractedText: "" },
        },
      });
      assert.strictEqual(nullOut.errorStatus, "failed");
      assert.match(nullOut.errorMessage, /missing or empty/i);

      submissionFileStorage.readSubmissionFileBuffer = async () => Buffer.alloc(0);
      const emptyOut = await preparePresentationPayloadBytes({
        hackathonId: "h1",
        teamId: "t1",
        presFile: {
          fileType: "pptx",
          storageKey: "presentations/h1/t1/empty.pptx",
          extraction: { status: "partial", extractedText: "" },
        },
      });
      assert.strictEqual(emptyOut.errorStatus, "failed");
      assert.match(emptyOut.errorMessage, /missing or empty/i);
    } finally {
      submissionFileStorage.readSubmissionFileBuffer = origRead;
    }
  });

  // 3. Local file readSubmissionFileBuffer size cap
  await runTest("readSubmissionFileBuffer: rejects oversized local file before reading", async () => {
    const hId = "640000000000000000000001";
    const tId = "640000000000000000000002";
    const uploadsRoot = path.resolve(__dirname, "..", "uploads", "submissions");
    const hDir = path.join(uploadsRoot, hId);
    const tDir = path.join(hDir, tId);
    const storedName = "oversized-local.pptx";
    const testFile = path.join(tDir, storedName);
    const createdHDir = !fs.existsSync(hDir);
    await fsp.mkdir(tDir, { recursive: true });
    await fsp.writeFile(testFile, Buffer.alloc(2048, 0x58));
    try {
      await assert.rejects(
        () => submissionFileStorage.readSubmissionFileBuffer(hId, tId, { storedName }, null, { maxBytes: 512 }),
        (err) => err.code === "FILE_TOO_LARGE" && err.statusCode === 413
      );
    } finally {
      await fsp.rm(testFile, { force: true }).catch(() => {});
      if (createdHDir) {
        await fsp.rm(hDir, { recursive: true, force: true }).catch(() => {});
      }
    }
  });

  // 4. Concurrency limiter FIFO & error safety
  await runTest("createConcurrencyLimiter: serializes concurrent tasks and releases on error", async () => {
    const limiter = createConcurrencyLimiter({ maxConcurrency: 1, name: "test" });
    let active = 0;
    let peak = 0;
    const results = await Promise.allSettled([
      limiter.run(async () => {
        active += 1;
        peak = Math.max(peak, active);
        await delay(20);
        active -= 1;
        return "first";
      }),
      limiter.run(async () => {
        active += 1;
        peak = Math.max(peak, active);
        await delay(10);
        active -= 1;
        throw new Error("boom");
      }),
      limiter.run(async () => {
        active += 1;
        peak = Math.max(peak, active);
        await delay(10);
        active -= 1;
        return "third";
      }),
    ]);
    assert.strictEqual(peak, 1);
    assert.strictEqual(results[0].value, "first");
    assert.strictEqual(results[1].status, "rejected");
    assert.strictEqual(results[2].value, "third");
    assert.strictEqual(limiter.getStats().active, 0);
    assert.strictEqual(limiter.getStats().peakActive, 1);
    assert.strictEqual(limiter.getStats().totalCompleted, 3);
  });

  // 5. Full generateAIReport + retryTeamExtractionAndEvaluation integration tests
  await runTest("generateAIReport: reuses text, strips duplicates, serializes concurrency, and prevents double-read after retry", async () => {
    const hId = "641111111111111111111111";
    const rId = "642222222222222222222222";
    const orgId = "643333333333333333333333";
    const teamIds = [
      "644444444444444444444401",
      "644444444444444444444402",
      "644444444444444444444403",
    ];
    const orgUser = { _id: orgId, role: "organizer" };
    const presText = "[Slide 1]\nOffline cold-chain vaccine telemetry architecture with GSM SMS alerts.";

    const hackathonDoc = {
      _id: hId,
      name: "Phase 3 Test Hack",
      organizer: orgId,
      hackathonType: "full_stack",
      currentRoundNumber: 1,
      activeReviewRound: rId,
      reviewRounds: [rId],
      judges: [],
    };
    const roundDoc = {
      _id: rId,
      hackathon: hId,
      roundNumber: 1,
      roundType: "preliminary",
      title: "Round 1 — Idea Submission",
      status: "active",
      evaluationDomain: "Full-stack Development",
      scoringScale: 10,
      evaluationCriteria: [
        { key: "problem_understanding", criterion: "Problem Understanding", weight: 50, maxScore: 50, mandatory: true, passingScore: 5 },
        { key: "technical_feasibility", criterion: "Technical Feasibility", weight: 50, maxScore: 50, mandatory: false, passingScore: 0 },
      ],
    };

    const uploadsRoot = path.resolve(__dirname, "..", "uploads", "submissions");
    const hDir = path.join(uploadsRoot, hId);
    const createdHDir = !fs.existsSync(hDir);
    const team3Dir = path.join(hDir, teamIds[2]);
    await fsp.mkdir(team3Dir, { recursive: true });
    await fsp.writeFile(path.join(team3Dir, "deck.pptx"), Buffer.from("PK\x03\x04valid-deck-bytes"));

    const subs = new Map();
    for (const tid of teamIds) {
      subs.set(tid, {
        _id: `sub-${tid}`,
        hackathon: hId,
        team: tid,
        title: `Project ${tid.slice(-2)}`,
        description: "Short team description.",
        readmeContent: "Short readme.",
        status: "submitted",
        roundNumber: 1,
        roundSubmissions: [
          {
            round: rId,
            roundNumber: 1,
            status: "submitted",
            presentationFile: {
              fileType: "pptx",
              originalName: "deck.pptx",
              storedName: "deck.pptx",
              storageProvider: "local",
              sizeBytes: 22,
              extraction: {
                status: tid.endsWith("03") ? "failed" : "completed",
                pageCount: tid.endsWith("03") ? 0 : 1,
                extractedText: tid.endsWith("03") ? "" : presText,
                slides: tid.endsWith("03")
                  ? []
                  : [
                      {
                        slideNumber: 1,
                        text: presText,
                        visualDescription: "",
                        speakerNotes: "",
                        hasDiagrams: false,
                        headings: [],
                        tables: [],
                        imageCount: 0,
                        chartCount: 0,
                      },
                    ],
                errors: tid.endsWith("03") ? ["Old parse error"] : [],
              },
            },
          },
        ],
        markModified() {},
        async save() {
          return this;
        },
      });
    }

    const backups = [
      [Hackathon, "findById", Hackathon.findById],
      [ReviewRound, "findById", ReviewRound.findById],
      [ReviewRound, "findOne", ReviewRound.findOne],
      [Team, "findOne", Team.findOne],
      [Submission, "findOne", Submission.findOne],
      [ProblemStatement, "exists", ProblemStatement.exists],
      [AIReport, "findOne", AIReport.findOne],
      [AIReport, "findById", AIReport.findById],
      [AIReport, "findOneAndUpdate", AIReport.findOneAndUpdate],
      [AIReport, "create", AIReport.create],
      [EvaluationException, "findOne", EvaluationException.findOne],
      [EvaluationException, "create", EvaluationException.create],
      [EvaluationJob, "create", EvaluationJob.create],
      [ModelVersion, "findOne", ModelVersion.findOne],
      [JudgeAssignment, "findOne", JudgeAssignment.findOne],
      [fsp, "readFile", fsp.readFile],
      [pythonAiClient, "runRound1MultiAgentEvaluation", pythonAiClient.runRound1MultiAgentEvaluation],
      [pythonAiClient, "runRound1DocumentIntelligence", pythonAiClient.runRound1DocumentIntelligence],
    ];

    const capturedPayloads = [];
    let fileReads = 0;
    let inFlight = 0;
    let peakInFlight = 0;
    round1ExtractionLimiter.resetStats();

    Hackathon.findById = () => makeChainable(hackathonDoc);
    ReviewRound.findById = () => makeChainable(roundDoc);
    ReviewRound.findOne = () => makeChainable(roundDoc);
    Team.findOne = (q) => makeChainable({ _id: q._id, hackathon: hId, teamName: `Team ${String(q._id).slice(-2)}` });
    Submission.findOne = (q) => makeChainable(subs.get(String(q.team)) || null);
    ProblemStatement.exists = () => makeChainable(false);
    AIReport.findOne = () => makeChainable(null);
    const savedReports = new Map();
    AIReport.create = async (doc) => {
      const saved = { ...doc, _id: `rep-${doc.team}`, status: doc.status || "completed", async save() { return this; } };
      savedReports.set(String(saved._id), saved);
      return saved;
    };
    AIReport.findById = (id) => makeChainable(savedReports.get(String(id)) || null);
    AIReport.findOneAndUpdate = (q, update) => {
      const data = update.$set || update;
      const existing = (q && q._id && savedReports.get(String(q._id))) || {};
      const id = String(existing._id || q?._id || `rep-${data.team || "x"}`);
      const merged = { ...existing, ...data, _id: id, status: data.status || existing.status || "completed" };
      savedReports.set(id, merged);
      return makeChainable(merged);
    };
    EvaluationException.findOne = () => makeChainable(null);
    EvaluationException.create = async (doc) => doc;
    EvaluationJob.create = async (doc) => ({ ...doc, _id: `job-${Date.now()}`, async save() { return this; } });
    ModelVersion.findOne = () => makeChainable(null);
    JudgeAssignment.findOne = () => makeChainable(null);

    const origReadFile = fsp.readFile;
    fsp.readFile = async function (p, ...rest) {
      if (String(p).includes(hId) && String(p).endsWith("deck.pptx")) {
        fileReads += 1;
      }
      return origReadFile.call(this, p, ...rest);
    };

    pythonAiClient.runRound1DocumentIntelligence = async (args) => {
      inFlight += 1;
      peakInFlight = Math.max(peakInFlight, inFlight);
      await delay(25);
      inFlight -= 1;
      assert.ok(args.submission.pptx_bytes_b64, "Doc intel retry should include deck bytes");
      return {
        success: true,
        documentIntelligence: {
          documentStatus: "processed",
          extractionStatus: "completed",
          fullText: presText,
          slides: [
            {
              slideNumber: 1,
              text: presText,
              visualDescription: "",
              speakerNotes: "",
              hasDiagrams: false,
              headings: [],
              tables: [],
              imageCount: 0,
              chartCount: 0,
            },
          ],
          missingSections: [],
          processingWarnings: [],
          processingErrors: [],
        },
      };
    };

    pythonAiClient.runRound1MultiAgentEvaluation = async (args) => {
      inFlight += 1;
      peakInFlight = Math.max(peakInFlight, inFlight);
      await delay(25);
      inFlight -= 1;
      capturedPayloads.push({
        teamId: args.teamId,
        hasB64: Boolean(args.submission.pptx_bytes_b64),
        desc: args.submission.description,
        readme: args.submission.readmeContent,
        extractedText: args.submission.presentationExtractedText,
      });
      return {
        success: true,
        evaluation: {
          overallScore: 82,
          recommendation: "advance",
          confidence: 0.85,
          extractionFailed: false,
          criteria: [
            { key: "problem_understanding", weight: 50, weightedScore: 41, score: 8.2, reason: "Strong problem.", evidence: [] },
            { key: "technical_feasibility", weight: 50, weightedScore: 41, score: 8.2, reason: "Solid stack.", evidence: [] },
          ],
          strengths: ["Clear problem"],
          weaknesses: [],
          missingInformation: [],
          improvementSuggestions: [],
          exceptionFlags: [],
          agentOutputs: [],
          documentIntelligence: { processingWarnings: [], processingErrors: [] },
        },
      };
    };

    try {
      // A. Concurrent Round 1 evaluations on teams 01 & 02 (reusable text) + retry on team 03 (failed text -> doc intel -> eval)
      await Promise.all([
        aiEvaluationService.generateAIReport(hId, teamIds[0], orgUser, { roundId: rId, roundNumber: 1 }),
        aiEvaluationService.generateAIReport(hId, teamIds[1], orgUser, { roundId: rId, roundNumber: 1 }),
        evaluationCenterService.retryTeamExtractionAndEvaluation(hId, rId, teamIds[2], orgUser, { roundNumber: 1 }),
      ]);

      // All 3 operations (including doc-intel + eval on team 03) serialized globally!
      assert.strictEqual(peakInFlight, 1, `Expected peakInFlight === 1, got ${peakInFlight}`);
      // ONLY team 03's doc-intel retry read the file once; teams 01, 02, and team 03's post-retry eval reused text!
      assert.strictEqual(fileReads, 1, `Expected exactly 1 file read across all 3 teams + retry, got ${fileReads}`);
      assert.strictEqual(capturedPayloads.length, 3);
      for (const p of capturedPayloads) {
        assert.strictEqual(p.hasB64, false, `Team ${p.teamId} must not send redundant base64 when text is reusable`);
        assert.strictEqual(p.desc, "Short team description.", "presentationExtractedText must not be duplicated in description");
        assert.strictEqual(p.readme, "Short readme.", "presentationExtractedText must not be duplicated in readmeContent");
        assert.strictEqual(p.extractedText, presText);
      }

      // B. Retry with oversized sizeBytes skips read & records failed extraction status
      subs.get(teamIds[2]).roundSubmissions[0].presentationFile.sizeBytes = MAX_EVAL_FILE_BYTES + 1;
      subs.get(teamIds[2]).roundSubmissions[0].presentationFile.extraction = { status: "partial", extractedText: "" };
      fileReads = 0;
      await evaluationCenterService.retryTeamExtractionAndEvaluation(hId, rId, teamIds[2], orgUser, { roundNumber: 1 });
      assert.strictEqual(fileReads, 0, "Oversized retry must skip reading buffer");
      assert.strictEqual(subs.get(teamIds[2]).roundSubmissions[0].presentationFile.extraction.status, "failed");
    } finally {
      for (const [obj, key, orig] of backups) obj[key] = orig;
      if (createdHDir) {
        await fsp.rm(hDir, { recursive: true, force: true }).catch(() => {});
      }
    }
  });

  // 6. pythonAiClient: HTTP 413 truncation, HTTP 502, and timeout handling
  await runTest("pythonAiClient: handles 413 (truncated), 502, and AbortError timeout cleanly", async () => {
    const origFetch = global.fetch;
    const origUrl = process.env.PYTHON_AI_SERVICE_URL;
    const origDocTimeout = process.env.PYTHON_AI_DOC_INTEL_TIMEOUT_MS;
    process.env.PYTHON_AI_SERVICE_URL = "http://127.0.0.1:9999";
    try {
      // HTTP 413 with huge body gets truncated cleanly
      const hugeMsg = "X".repeat(2000);
      global.fetch = async () => ({
        ok: false,
        status: 413,
        text: async () => JSON.stringify({ detail: hugeMsg }),
      });
      await assert.rejects(
        () => pythonAiClient.runRound1DocumentIntelligence({ submissionId: "s1", submission: { title: "T" } }),
        (err) => err.statusCode === 413 && err.message.length < 600 && err.message.includes("...")
      );

      // HTTP 502 propagates statusCode
      global.fetch = async () => ({
        ok: false,
        status: 502,
        text: async () => "Bad Gateway",
      });
      await assert.rejects(
        () => pythonAiClient.runRound1MultiAgentEvaluation({ hackathonId: "h", roundId: "r", teamId: "t", submission: {} }),
        (err) => err.statusCode === 502 && /502/.test(err.message)
      );

      // Timeout (AbortError) maps to statusCode 504 / ETIMEDOUT
      process.env.PYTHON_AI_DOC_INTEL_TIMEOUT_MS = "1000";
      global.fetch = async (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener("abort", () => {
            const abortErr = new Error("aborted");
            abortErr.name = "AbortError";
            reject(abortErr);
          });
        });
      await assert.rejects(
        () => pythonAiClient.runRound1DocumentIntelligence({ submissionId: "s1", submission: { title: "T" } }),
        (err) => err.code === "ETIMEDOUT" && err.statusCode === 504 && /timed out/i.test(err.message)
      );
    } finally {
      global.fetch = origFetch;
      if (origUrl === undefined) delete process.env.PYTHON_AI_SERVICE_URL;
      else process.env.PYTHON_AI_SERVICE_URL = origUrl;
      if (origDocTimeout === undefined) delete process.env.PYTHON_AI_DOC_INTEL_TIMEOUT_MS;
      else process.env.PYTHON_AI_DOC_INTEL_TIMEOUT_MS = origDocTimeout;
    }
  });

  // 7. Phase C: HTTP status propagation (413/429/502/503/504), exception sync, preview invalidation & prior report preservation
  await runTest("generateAIReport & regenerateAIReport preserve upstream 413/429/502/503/504, sync exceptions, and protect prior completed report", async () => {
    const QualificationPreview = require("../models/QualificationPreview");
    const Judgment = require("../models/Judgment");
    const hId = "649111111111111111111111";
    const rId = "649222222222222222222222";
    const tId = "649444444444444444444401";
    const orgId = "649333333333333333333333";
    const orgUser = { _id: orgId, role: "organizer" };

    const backups = [
      [Hackathon, "findById", Hackathon.findById],
      [ReviewRound, "findById", ReviewRound.findById],
      [ReviewRound, "findOne", ReviewRound.findOne],
      [Team, "findOne", Team.findOne],
      [Submission, "findOne", Submission.findOne],
      [ProblemStatement, "exists", ProblemStatement.exists],
      [AIReport, "findOne", AIReport.findOne],
      [AIReport, "findById", AIReport.findById],
      [AIReport, "findByIdAndUpdate", AIReport.findByIdAndUpdate],
      [AIReport, "findOneAndUpdate", AIReport.findOneAndUpdate],
      [AIReport, "create", AIReport.create],
      [EvaluationException, "findOne", EvaluationException.findOne],
      [EvaluationException, "create", EvaluationException.create],
      [EvaluationJob, "create", EvaluationJob.create],
      [ModelVersion, "findOne", ModelVersion.findOne],
      [QualificationPreview, "updateMany", QualificationPreview.updateMany],
      [Judgment, "updateMany", Judgment.updateMany],
      [pythonAiClient, "runRound1MultiAgentEvaluation", pythonAiClient.runRound1MultiAgentEvaluation],
    ];

    let storedReport = null;
    let exceptionCalls = 0;
    let previewInvalidations = 0;

    Hackathon.findById = () => makeChainable({ _id: hId, organizer: orgId, hackathonType: "full_stack", currentRoundNumber: 1, activeReviewRound: rId, judges: [] });
    ReviewRound.findById = () => makeChainable({ _id: rId, hackathon: hId, roundNumber: 1, roundType: "preliminary", status: "active", scoringScale: 10, evaluationCriteria: [{ key: "problem", criterion: "Problem", weight: 100 }] });
    ReviewRound.findOne = () => makeChainable({ _id: rId, hackathon: hId, roundNumber: 1, roundType: "preliminary", status: "active" });
    Team.findOne = () => makeChainable({ _id: tId, hackathon: hId, teamName: "Phase C Team" });
    Submission.findOne = () =>
      makeChainable({
        _id: "sub-pc1",
        hackathon: hId,
        team: tId,
        title: "Phase C Pitch",
        description: "Test deck",
        status: "submitted",
        roundNumber: 1,
        roundSubmissions: [{ round: rId, roundNumber: 1, status: "submitted" }],
      });
    ProblemStatement.exists = () => makeChainable(false);
    AIReport.findOne = () => makeChainable(storedReport);
    AIReport.create = async (doc) => {
      storedReport = { ...doc, _id: "649555555555555555555501", async save() { return this; } };
      return storedReport;
    };
    AIReport.findById = () => makeChainable(storedReport);
    AIReport.findByIdAndUpdate = (_id, upd) => {
      const patch = upd?.$set || upd || {};
      storedReport = storedReport ? { ...storedReport, ...patch } : null;
      return makeChainable(storedReport);
    };
    AIReport.findOneAndUpdate = (_q, upd) => {
      const patch = upd?.$set || upd || {};
      storedReport = { ...(storedReport || {}), _id: storedReport?._id || "649555555555555555555501", ...patch };
      return makeChainable(storedReport);
    };
    EvaluationException.findOne = () => makeChainable(null);
    EvaluationException.create = async (doc) => {
      exceptionCalls += 1;
      return doc;
    };
    EvaluationJob.create = async (doc) => ({ ...doc, _id: "job-pc", async markFailed() {}, async markCompleted() {} });
    ModelVersion.findOne = () => makeChainable(null);
    QualificationPreview.updateMany = async () => {
      previewInvalidations += 1;
      return { modifiedCount: 1 };
    };
    Judgment.updateMany = async () => ({ modifiedCount: 0 });

    try {
      for (const expectedCode of [413, 429, 502, 503, 504]) {
        storedReport = null;
        exceptionCalls = 0;
        previewInvalidations = 0;
        pythonAiClient.runRound1MultiAgentEvaluation = async () => {
          const e = new Error(`Upstream HTTP ${expectedCode}`);
          e.statusCode = expectedCode;
          throw e;
        };
        await assert.rejects(
          () => aiEvaluationService.generateAIReport(hId, tId, orgUser, { roundId: rId, roundNumber: 1 }),
          (err) => err.statusCode === expectedCode
        );
        assert.ok(exceptionCalls >= 1, `Expected syncEvaluationExceptions on ${expectedCode}`);
        assert.strictEqual(previewInvalidations, 1, `Expected preview invalidation on ${expectedCode}`);
      }

      // Now seed an existing completed AIReport and verify failed regenerateAIReport preserves it completely intact!
      storedReport = {
        _id: "649555555555555555555501",
        hackathon: hId,
        reviewRound: rId,
        team: tId,
        status: "completed",
        totalScore: 86,
        criterionScores: [{ key: "problem", name: "Problem", score: 86, maxScore: 100 }],
        overallFeedback: "Original completed evaluation preserved.",
        recommendation: "advance",
      };
      exceptionCalls = 0;
      previewInvalidations = 0;
      pythonAiClient.runRound1MultiAgentEvaluation = async () => {
        const e = new Error("Upstream Python rate limited");
        e.statusCode = 429;
        throw e;
      };
      await assert.rejects(
        () => aiEvaluationService.regenerateAIReport(hId, tId, orgUser, { roundId: rId, roundNumber: 1 }),
        (err) => err.statusCode === 429
      );
      assert.strictEqual(storedReport.status, "completed");
      assert.strictEqual(storedReport.totalScore, 86);
      assert.strictEqual(storedReport.criterionScores.length, 1);
      assert.strictEqual(storedReport.overallFeedback, "Original completed evaluation preserved.");
      assert.ok(exceptionCalls >= 1);
      assert.strictEqual(previewInvalidations, 1);
    } finally {
      for (const [obj, key, orig] of backups) obj[key] = orig;
    }
  });

  // 8. Round 1 mentor non-scoring invariant remains intact
  await runTest("MentorFeedback schema retains zero scoring fields", async () => {
    const paths = Object.keys(MentorFeedback.schema.paths);
    const forbidden = paths.filter((p) => /score|rank|grade|weight|mark/i.test(p));
    assert.deepStrictEqual(forbidden, [], `Unexpected scoring fields on MentorFeedback: ${forbidden.join(", ")}`);
  });

  // 9. Phase D (D1/D2): Retry clears stale extracted text on failed extraction and avoids duplicate 20 MB reads
  await runTest("Phase D: Retry clears stale text on failed extraction and avoids duplicate binary reads", async () => {
    const QualificationPreviewModel = require("../models/QualificationPreview");
    const JudgmentModel = require("../models/Judgment");
    const hId = "649600000000000000000001";
    const rId = "649600000000000000000002";
    const tId = "649600000000000000000003";
    const orgUser = { _id: "649600000000000000000004", role: "organizer" };

    const backups = [
      [Hackathon, "findById", Hackathon.findById],
      [ReviewRound, "findById", ReviewRound.findById],
      [ReviewRound, "findOne", ReviewRound.findOne],
      [Team, "findOne", Team.findOne],
      [Submission, "findOne", Submission.findOne],
      [ProblemStatement, "exists", ProblemStatement.exists],
      [AIReport, "findOne", AIReport.findOne],
      [AIReport, "create", AIReport.create],
      [AIReport, "findById", AIReport.findById],
      [AIReport, "findOneAndUpdate", AIReport.findOneAndUpdate],
      [EvaluationException, "findOne", EvaluationException.findOne],
      [EvaluationException, "create", EvaluationException.create],
      [EvaluationJob, "create", EvaluationJob.create],
      [ModelVersion, "findOne", ModelVersion.findOne],
      [QualificationPreviewModel, "updateMany", QualificationPreviewModel.updateMany],
      [JudgmentModel, "updateMany", JudgmentModel.updateMany],
      [fsp, "readFile", fsp.readFile],
      [pythonAiClient, "runRound1DocumentIntelligence", pythonAiClient.runRound1DocumentIntelligence],
      [pythonAiClient, "runRound1MultiAgentEvaluation", pythonAiClient.runRound1MultiAgentEvaluation],
    ];

    const hDir = path.join(path.resolve(__dirname, "..", "uploads", "submissions"), hId);
    const teamDir = path.join(hDir, tId);
    await fsp.mkdir(teamDir, { recursive: true });
    const fakeDeckPath = path.join(teamDir, "phaseD-deck.pptx");
    await fsp.writeFile(fakeDeckPath, Buffer.from("PK\x03\x04dummy-deck-bytes"));

    const subDoc = {
      _id: "649600000000000000000010",
      hackathon: hId,
      team: tId,
      title: "Phase D Deck Team",
      description: "Testing retry dedup and stale extraction clear.",
      status: "submitted",
      presentationFile: {
        originalName: "phaseD-deck.pptx",
        storedName: "phaseD-deck.pptx",
        fileType: "pptx",
        sizeBytes: 24,
        storageProvider: "local",
        extraction: {
          status: "completed",
          extractedText: "STALE PREVIOUS EXTRACTED TEXT MUST BE CLEARED ON FAILED RETRY",
          extractedPreview: "STALE PREVIEW",
          pageCount: 5,
          charCount: 58,
          slides: [{ slideNumber: 1, text: "stale slide" }],
          notesIncluded: true,
        },
      },
      roundSubmissions: [],
      markModified() {},
      async save() { return this; },
    };

    Hackathon.findById = () => makeChainable({ _id: hId, organizer: orgUser._id, organizers: [], teams: [], scoringScale: 100 });
    ReviewRound.findById = () => makeChainable({
      _id: rId,
      hackathon: hId,
      roundNumber: 1,
      roundType: "preliminary",
      evaluationCriteria: [{ key: "problem", criterion: "Problem", weight: 100 }],
      scoringScale: 100,
    });
    ReviewRound.findOne = ReviewRound.findById;
    Team.findOne = () => makeChainable({ _id: tId, hackathon: hId, teamName: "Phase D Team" });
    Submission.findOne = () => makeChainable(subDoc);
    ProblemStatement.exists = () => makeChainable(false);
    AIReport.findOne = () => makeChainable(null);
    const savedReports = new Map();
    AIReport.create = async (doc) => {
      const saved = { ...doc, _id: "649600000000000000000020", status: doc.status || "completed", async save() { return this; } };
      savedReports.set(String(saved._id), saved);
      return saved;
    };
    AIReport.findById = (id) => makeChainable(savedReports.get(String(id)) || null);
    AIReport.findOneAndUpdate = (q, upd) => {
      const data = upd.$set || upd;
      const existing = (q && q._id && savedReports.get(String(q._id))) || {};
      const id = String(existing._id || q?._id || "649600000000000000000020");
      const merged = { ...existing, ...data, _id: id };
      savedReports.set(id, merged);
      return makeChainable(merged);
    };
    EvaluationException.findOne = () => makeChainable(null);
    EvaluationException.create = async (doc) => doc;
    EvaluationJob.create = async (doc) => ({ ...doc, _id: "job-pd-1", async markCompleted() {}, async markFailed() {} });
    ModelVersion.findOne = () => makeChainable(null);
    QualificationPreviewModel.updateMany = async () => ({ modifiedCount: 0 });
    JudgmentModel.updateMany = async () => ({ modifiedCount: 0 });

    let readCount = 0;
    const origReadFile = fsp.readFile;
    fsp.readFile = async function (p, ...rest) {
      if (String(p).includes("phaseD-deck.pptx")) readCount += 1;
      return origReadFile.call(this, p, ...rest);
    };

    try {
      // A) Failed doc-intel retry clears stale text/slides and skips 2nd binary read in generateAIReport
      let multiAgentReceivedSub = null;
      pythonAiClient.runRound1DocumentIntelligence = async () => ({
        success: true,
        documentIntelligence: {
          documentStatus: "failed",
          extractionStatus: "corrupted",
          fullText: "",
          slides: [],
          missingSections: ["All Sections"],
          processingWarnings: [],
          processingErrors: ["Corrupted archive"],
        },
      });
      pythonAiClient.runRound1MultiAgentEvaluation = async (args) => {
        multiAgentReceivedSub = args.submission;
        return {
          success: true,
          evaluation: {
            overallScore: 0,
            extractionFailed: true,
            notAssessedCount: 7,
            recommendation: "needs_manual_review",
            confidence: 0,
            criteria: [],
            exceptionFlags: ["extraction_failure"],
            agentOutputs: [],
          },
        };
      };

      await evaluationCenterService.retryTeamExtractionAndEvaluation(hId, rId, tId, orgUser, { roundNumber: 1 });
      assert.strictEqual(readCount, 1, `Expected 1 file read on failed retry (not 2), got ${readCount}`);
      assert.strictEqual(subDoc.presentationFile.extraction.status, "failed");
      assert.strictEqual(subDoc.presentationFile.extraction.extractedText, "");
      assert.strictEqual(subDoc.presentationFile.extraction.extractedPreview, "");
      assert.strictEqual(subDoc.presentationFile.extraction.pageCount, 0);
      assert.strictEqual(subDoc.presentationFile.extraction.charCount, 0);
      assert.deepStrictEqual(subDoc.presentationFile.extraction.slides, []);
      assert.strictEqual(Boolean(multiAgentReceivedSub?.pptx_bytes_b64), false);
      assert.strictEqual(multiAgentReceivedSub?.presentationExtractionStatus, "failed");

      // B) Partial doc-intel retry ALSO reads only once and forwards partial slides to multi-agent
      readCount = 0;
      multiAgentReceivedSub = null;
      pythonAiClient.runRound1DocumentIntelligence = async () => ({
        success: true,
        documentIntelligence: {
          documentStatus: "partial",
          extractionStatus: "partial",
          fullText: "[Slide 1] Partial content recovered.",
          metadata: { slideCount: 1 },
          slides: [{ slideNumber: 1, text: "Partial content recovered.", speakerNotes: "" }],
          missingSections: [],
          processingWarnings: ["Page 2 image-only"],
          processingErrors: [],
        },
      });
      await evaluationCenterService.retryTeamExtractionAndEvaluation(hId, rId, tId, orgUser, { roundNumber: 1 });
      assert.strictEqual(readCount, 1, `Expected 1 file read on partial retry (not 2), got ${readCount}`);
      assert.strictEqual(Boolean(multiAgentReceivedSub?.pptx_bytes_b64), false);
      assert.strictEqual(multiAgentReceivedSub?.presentationSlides?.length, 1);

      // C) Transient 503 during retry propagates 503 without triggering a 2nd read
      readCount = 0;
      pythonAiClient.runRound1DocumentIntelligence = async () => {
        const err = new Error("Queue busy");
        err.statusCode = 503;
        throw err;
      };
      await assert.rejects(
        () => evaluationCenterService.retryTeamExtractionAndEvaluation(hId, rId, tId, orgUser, { roundNumber: 1 }),
        (err) => err.statusCode === 503
      );
      assert.strictEqual(readCount, 1);
    } finally {
      for (const [obj, key, orig] of backups) obj[key] = orig;
      await fsp.rm(hDir, { recursive: true, force: true }).catch(() => {});
    }
  });

  // 10. Phase D (D3/D4/D5): Batch resume avoids double-counting failures, resets processingCount=0, preserves forceRegenerate
  await runTest("Phase D: Batch resume prevents double-counted failures, clears processingCount, preserves forceRegenerate", async () => {
    const EvaluationBatch = require("../models/EvaluationBatch");
    const AuditLog = require("../models/AuditLog");
    const QualificationRule = require("../models/QualificationRule");
    const RoundLifecycleService = require("../services/roundLifecycleService");
    const hId = "649700000000000000000001";
    const rId = "649700000000000000000002";
    const orgUser = { _id: "649700000000000000000003", role: "organizer", name: "Org" };
    const t1 = "649700000000000000000011";
    const t2 = "649700000000000000000012";

    const backups = [
      [Hackathon, "findById", Hackathon.findById],
      [ReviewRound, "findById", ReviewRound.findById],
      [ReviewRound, "findOne", ReviewRound.findOne],
      [Team, "find", Team.find],
      [Submission, "find", Submission.find],
      [AIReport, "findOne", AIReport.findOne],
      [AIReport, "find", AIReport.find],
      [QualificationRule, "findOne", QualificationRule.findOne],
      [ProblemStatement, "exists", ProblemStatement.exists],
      [ProblemStatement, "countDocuments", ProblemStatement.countDocuments],
      [EvaluationException, "countDocuments", EvaluationException.countDocuments],
      [EvaluationBatch, "create", EvaluationBatch.create],
      [EvaluationBatch, "find", EvaluationBatch.find],
      [EvaluationBatch, "findOne", EvaluationBatch.findOne],
      [EvaluationBatch, "findById", EvaluationBatch.findById],
      [EvaluationBatch, "updateMany", EvaluationBatch.updateMany],
      [AuditLog, "create", AuditLog.create],
      [aiEvaluationService, "generateAIReport", aiEvaluationService.generateAIReport],
      [RoundLifecycleService, "markRoundEvaluationCompleted", RoundLifecycleService.markRoundEvaluationCompleted],
    ];

    const roundDoc = {
      _id: rId,
      hackathon: hId,
      roundNumber: 1,
      evaluationCriteria: [{ key: "k", criterion: "C", weight: 100 }],
      submissionStatus: "closed",
      async save() { return this; },
    };
    const batchStart = new Date(Date.now() - 10000);
    const batchRecords = new Map();

    ReviewRound.findById = () => makeChainable(roundDoc);
    ReviewRound.findOne = () => makeChainable(roundDoc);
    Hackathon.findById = () => makeChainable({ _id: hId, organizer: orgUser._id, organizers: [], teams: [t1, t2] });
    Team.find = () => makeChainable([
      { _id: t1, teamName: "T1", status: "active" },
      { _id: t2, teamName: "T2", status: "active" },
    ]);
    Submission.find = () => makeChainable([
      { _id: "s1", team: t1, status: "submitted", presentationFile: { storageKey: "k1.pptx", storedName: "k1.pptx", originalName: "k1.pptx", fileType: "pptx", sizeBytes: 100 }, roundSubmissions: [] },
      { _id: "s2", team: t2, status: "submitted", presentationFile: { storageKey: "k2.pptx", storedName: "k2.pptx", originalName: "k2.pptx", fileType: "pptx", sizeBytes: 100 }, roundSubmissions: [] },
    ]);
    AIReport.find = () => makeChainable([]);
    QualificationRule.findOne = () => makeChainable(null);
    ProblemStatement.exists = () => makeChainable(false);
    ProblemStatement.countDocuments = () => makeChainable(0);
    EvaluationBatch.findOne = () => makeChainable(null);
    EvaluationException.countDocuments = async () => 0;
    AuditLog.create = async () => ({});
    RoundLifecycleService.markRoundEvaluationCompleted = async () => ({});
    EvaluationBatch.updateMany = async () => ({ modifiedCount: 0 });
    EvaluationBatch.create = async (doc) => {
      const rec = { ...doc, _id: "649700000000000000000099", async save() { return this; } };
      batchRecords.set(rec._id, rec);
      return rec;
    };
    EvaluationBatch.findById = (id) => makeChainable(batchRecords.get(String(id)) || null);
    EvaluationBatch.find = () => makeChainable(
      Array.from(batchRecords.values()).filter((b) => ["queued", "running"].includes(b.status))
    );

    try {
      // Case A: Failed team retried on resume does not double-count failedCount; all-skip resets processingCount=0
      const batchA = {
        _id: "6497000000000000000000a1",
        hackathon: hId,
        reviewRound: rId,
        roundNumber: 1,
        initiatedBy: orgUser,
        status: "running",
        startedAt: batchStart,
        teamIds: [t1, t2],
        queuedCount: 0,
        processingCount: 1,
        completedCount: 1,
        failedCount: 1,
        completedTeamIds: [t1],
        failedTeamIds: [t2],
        errorSummary: [{ teamId: t2, teamName: t2, message: "Old failure" }],
        forceRegenerate: false,
        async save() { return this; },
      };
      batchRecords.set(batchA._id, batchA);
      AIReport.findOne = (q) =>
        makeChainable(String(q?.team) === String(t1) ? { status: "completed", generatedAt: new Date() } : null);
      aiEvaluationService.generateAIReport = async () => ({ status: "failed", failureReason: "Still failing" });

      // Simulate resume directly via resumePendingBatches
      await evaluationCenterService.resumePendingBatches();
      await delay(30);
      assert.strictEqual(batchA.completedCount, 1, "completedCount must stay 1 on resume");
      assert.strictEqual(batchA.failedCount, 1, "failedCount must NOT double-count to 2 on resume");
      assert.strictEqual(batchA.errorSummary.length, 1, "stale errorSummary entry must be replaced, not duplicated");
      assert.strictEqual(batchA.processingCount, 0);

      // Case B: All teams skipped during resume still resets stale processingCount=1 -> 0
      const batchB = {
        _id: "6497000000000000000000a2",
        hackathon: hId,
        reviewRound: rId,
        roundNumber: 1,
        initiatedBy: orgUser,
        status: "running",
        startedAt: batchStart,
        teamIds: [t1],
        queuedCount: 1,
        processingCount: 1,
        completedCount: 1,
        failedCount: 0,
        errorSummary: [],
        forceRegenerate: false,
        async save() { return this; },
      };
      batchRecords.set(batchB._id, batchB);
      await evaluationCenterService.resumePendingBatches();
      await delay(30);
      assert.strictEqual(batchB.processingCount, 0);
      assert.strictEqual(batchB.queuedCount, 0);
      assert.strictEqual(batchB.status, "completed");

      // Case C: startAIEvaluationBatch persists forceRegenerate=true and resumePendingBatches forwards it
      let seenForceOpt = null;
      aiEvaluationService.generateAIReport = async (_h, _t, _u, opts) => {
        seenForceOpt = opts.force;
        return { status: "completed" };
      };
      const batchC = await evaluationCenterService.startAIEvaluationBatch(hId, rId, orgUser, {
        forceRegenerate: true,
        syncExecutionForTest: true,
      });
      assert.strictEqual(batchC.forceRegenerate, true, "EvaluationBatch must persist forceRegenerate");
      assert.strictEqual(seenForceOpt, true, "startAIEvaluationBatch must forward forceRegenerate");
      seenForceOpt = null;
      // Now test resumePendingBatches on an interrupted batch with forceRegenerate=true
      const pendingC = {
        _id: "6497000000000000000000a3",
        hackathon: hId,
        reviewRound: rId,
        roundNumber: 1,
        initiatedBy: orgUser,
        status: "running",
        startedAt: batchStart,
        teamIds: [t1],
        queuedCount: 1,
        processingCount: 0,
        completedCount: 0,
        failedCount: 0,
        errorSummary: [],
        forceRegenerate: true,
        async save() { return this; },
      };
      batchRecords.clear();
      batchRecords.set(pendingC._id, pendingC);
      await evaluationCenterService.resumePendingBatches();
      await delay(40);
      assert.strictEqual(seenForceOpt, true, "resumePendingBatches must pass persisted forceRegenerate=true");
    } finally {
      for (const [obj, key, orig] of backups) obj[key] = orig;
    }
  });

  // 11. Phase D (D8): rankingAdvancementService enforces Round 1 AI-only (no judge_fallback)
  await runTest("Phase D: rankingAdvancementService blocks judge_fallback in Round 1", async () => {
    const rankingAdvancementService = require("../services/rankingAdvancementService");
    const EvaluationScore = require("../models/EvaluationScore");
    const Judgment = require("../models/Judgment");
    const QualificationRule = require("../models/QualificationRule");
    const AuditLog = require("../models/AuditLog");
    const RoundLifecycleService = require("../services/roundLifecycleService");

    const hId = "649800000000000000000001";
    const rId = "649800000000000000000002";
    const tId = "649800000000000000000003";

    const backups = [
      [Hackathon, "findById", Hackathon.findById],
      [ReviewRound, "findOne", ReviewRound.findOne],
      [Team, "find", Team.find],
      [AIReport, "findOne", AIReport.findOne],
      [EvaluationScore, "find", EvaluationScore.find],
      [Judgment, "findOne", Judgment.findOne],
      [Submission, "findOneAndUpdate", Submission.findOneAndUpdate],
      [QualificationRule, "findOneAndUpdate", QualificationRule.findOneAndUpdate],
      [RoundLifecycleService, "markRoundQualificationCompleted", RoundLifecycleService.markRoundQualificationCompleted],
      [AuditLog, "create", AuditLog.create],
    ];

    const teamDoc = { _id: tId, teamName: "Hold Team", members: [], leader: null, roundStatus: [], async save() { return this; } };
    const subUpdates = [];
    Hackathon.findById = () => makeChainable({ _id: hId, organizer: "org-1", organizers: [], teams: [tId] });
    ReviewRound.findOne = () => makeChainable({
      _id: rId,
      hackathon: hId,
      roundNumber: 1,
      roundType: "preliminary",
      evaluatorType: "ai",
      qualificationRule: "top_n",
      qualificationValue: 1,
      async save() { return this; },
    });
    Team.find = () => makeChainable([teamDoc]);
    AIReport.findOne = () => makeChainable(null); // No AI score!
    EvaluationScore.find = () => makeChainable([{ totalScore: 95, status: "submitted", remarks: "Should be ignored" }]);
    Judgment.findOne = () => makeChainable({ totalScore: 95, notes: "Should also be ignored" });
    Submission.findOneAndUpdate = async (_q, update) => {
      subUpdates.push(update);
      return {};
    };
    QualificationRule.findOneAndUpdate = async () => ({});
    RoundLifecycleService.markRoundQualificationCompleted = async () => ({});
    AuditLog.create = async () => ({});

    try {
      const out = await rankingAdvancementService.finalizeRoundQualification(hId, rId, "org-1");
      assert.strictEqual(out.qualifiedCount, 0, "Team without AI score must NOT qualify from judge_fallback in Round 1");
      assert.strictEqual(out.holdCount, 1, "Team without AI score must be placed on hold");
      assert.strictEqual(teamDoc.roundStatus[0].status, "pending");
      assert.strictEqual(teamDoc.roundStatus[0].score, null);
      assert.strictEqual(subUpdates[0].$set.organizerDecision, "hold");
    } finally {
      for (const [obj, key, orig] of backups) obj[key] = orig;
    }
  });

  // 12. Phase 1 Audit Fix: Oversized/missing/failed PDF clears stale partial text and sends failed status to Python
  await runTest("Phase 1: Failed, oversized, or missing PDF forces failed status and clears stale partial text", async () => {
    const QualificationPreviewModel = require("../models/QualificationPreview");
    const JudgmentModel = require("../models/Judgment");
    const hId = "649900000000000000000001";
    const rId = "649900000000000000000002";
    const tId = "649900000000000000000003";
    const orgUser = { _id: "649900000000000000000004", role: "organizer" };

    const backups = [
      [Hackathon, "findById", Hackathon.findById],
      [ReviewRound, "findById", ReviewRound.findById],
      [ReviewRound, "findOne", ReviewRound.findOne],
      [Team, "findOne", Team.findOne],
      [Submission, "findOne", Submission.findOne],
      [ProblemStatement, "exists", ProblemStatement.exists],
      [AIReport, "findOne", AIReport.findOne],
      [AIReport, "create", AIReport.create],
      [AIReport, "findById", AIReport.findById],
      [AIReport, "findOneAndUpdate", AIReport.findOneAndUpdate],
      [EvaluationException, "findOne", EvaluationException.findOne],
      [EvaluationException, "create", EvaluationException.create],
      [EvaluationJob, "create", EvaluationJob.create],
      [ModelVersion, "findOne", ModelVersion.findOne],
      [QualificationPreviewModel, "updateMany", QualificationPreviewModel.updateMany],
      [JudgmentModel, "updateMany", JudgmentModel.updateMany],
      [pythonAiClient, "runRound1MultiAgentEvaluation", pythonAiClient.runRound1MultiAgentEvaluation],
    ];

    let activePresFile;
    Hackathon.findById = () => makeChainable({ _id: hId, organizer: orgUser._id, organizers: [], teams: [tId], scoringScale: 100 });
    ReviewRound.findById = () => makeChainable({
      _id: rId, hackathon: hId, roundNumber: 1, roundType: "preliminary",
      evaluationCriteria: [{ key: "problem", criterion: "Problem", weight: 100 }], scoringScale: 100,
    });
    ReviewRound.findOne = ReviewRound.findById;
    Team.findOne = () => makeChainable({ _id: tId, hackathon: hId, teamName: "PDF Gate Team" });
    Submission.findOne = () => makeChainable({
      _id: "649900000000000000000010",
      hackathon: hId,
      team: tId,
      title: "Rich Text Pitch",
      description: "Detailed solution text that must NOT be scored when PDF fails.",
      proposedSolution: "Comprehensive architecture plan.",
      status: "submitted",
      presentationFile: activePresFile,
      roundSubmissions: [],
      async save() { return this; },
    });
    ProblemStatement.exists = () => makeChainable(false);
    AIReport.findOne = () => makeChainable(null);
    const saved = new Map();
    AIReport.create = async (doc) => {
      const rec = { ...doc, _id: "649900000000000000000020", async save() { return this; } };
      saved.set(rec._id, rec);
      return rec;
    };
    AIReport.findById = (id) => makeChainable(saved.get(String(id)) || null);
    AIReport.findOneAndUpdate = (q, upd) => {
      const data = upd.$set || upd;
      const merged = { ...(saved.get(String(q?._id)) || {}), ...data, _id: String(q?._id || "649900000000000000000020") };
      saved.set(merged._id, merged);
      return makeChainable(merged);
    };
    EvaluationException.findOne = () => makeChainable(null);
    EvaluationException.create = async (d) => d;
    EvaluationJob.create = async (d) => ({ ...d, _id: "job-p1", async markCompleted() {}, async markFailed() {} });
    ModelVersion.findOne = () => makeChainable(null);
    QualificationPreviewModel.updateMany = async () => ({ modifiedCount: 0 });
    JudgmentModel.updateMany = async () => ({ modifiedCount: 0 });

    const seenPayloads = [];
    pythonAiClient.runRound1MultiAgentEvaluation = async (args) => {
      seenPayloads.push(args.submission);
      return {
        success: true,
        evaluation: {
          overallScore: 0, extractionFailed: true, notAssessedCount: 7,
          recommendation: "needs_manual_review", confidence: 0, criteria: [],
          exceptionFlags: ["extraction_failure"], agentOutputs: [],
        },
      };
    };

    try {
      // A) Oversized PDF (> 20 MB) with stale partial node_basic_pdf text
      activePresFile = {
        fileType: "pdf", originalName: "huge.pdf", storedName: "nonexistent-huge.pdf",
        storageProvider: "local", sizeBytes: MAX_EVAL_FILE_BYTES + 1024,
        extraction: { status: "partial", extractorSource: "node_basic_pdf", extractedText: "STALE PARTIAL PAGE 1 TEXT THAT EXCEEDS 20 CHARS", pageCount: 3 },
      };
      await aiEvaluationService.generateAIReport(hId, tId, orgUser, { roundId: rId, roundNumber: 1 });

      // B) Missing PDF binary on disk with no reusable text
      activePresFile = {
        fileType: "pdf", originalName: "missing.pdf", storedName: "missing-file-does-not-exist.pdf",
        storageProvider: "local", sizeBytes: 4096,
        extraction: { status: "pending", extractedText: "" },
      };
      await aiEvaluationService.generateAIReport(hId, tId, orgUser, { roundId: rId, roundNumber: 1 });

      assert.strictEqual(seenPayloads.length, 2);
      for (const p of seenPayloads) {
        assert.strictEqual(p.presentationExtractionStatus, "failed");
        assert.strictEqual(p.presentationExtractedText, "");
        assert.strictEqual(p.presentationSlides, undefined);
      }
    } finally {
      for (const [obj, key, orig] of backups) obj[key] = orig;
    }
  });

  // 13. Phase 5 Node hardening: reject 80 KB ZIP / 80 MB XML bomb with bounded memory & single-pass fidelity
  await runTest("Phase 5: rejects 80 KB ZIP / 80 MB XML bomb cleanly with bounded memory and preserves normal PPTX extraction", async () => {
    const buildZipFromMap = (entriesObj) => {
      const localChunks = [];
      const centralChunks = [];
      let offset = 0;
      for (const [name, dataBuf] of Object.entries(entriesObj)) {
        const nameBuf = Buffer.from(name, "utf8");
        const compBuf = zlib.deflateRawSync(dataBuf, { level: 9 });
        const lh = Buffer.alloc(30 + nameBuf.length);
        lh.writeUInt32LE(0x04034b50, 0);
        lh.writeUInt16LE(20, 4);
        lh.writeUInt16LE(0, 6);
        lh.writeUInt16LE(8, 8);
        lh.writeUInt32LE(compBuf.length, 18);
        lh.writeUInt32LE(dataBuf.length, 22);
        lh.writeUInt16LE(nameBuf.length, 26);
        lh.writeUInt16LE(0, 28);
        nameBuf.copy(lh, 30);

        const ch = Buffer.alloc(46 + nameBuf.length);
        ch.writeUInt32LE(0x02014b50, 0);
        ch.writeUInt16LE(20, 4);
        ch.writeUInt16LE(20, 6);
        ch.writeUInt16LE(8, 10);
        ch.writeUInt32LE(compBuf.length, 20);
        ch.writeUInt32LE(dataBuf.length, 24);
        ch.writeUInt16LE(nameBuf.length, 28);
        ch.writeUInt32LE(offset, 42);
        nameBuf.copy(ch, 46);

        localChunks.push(lh, compBuf);
        centralChunks.push(ch);
        offset += lh.length + compBuf.length;
      }
      const cdBuf = Buffer.concat(centralChunks);
      const eocd = Buffer.alloc(22);
      eocd.writeUInt32LE(0x06054b50, 0);
      eocd.writeUInt16LE(Object.keys(entriesObj).length, 8);
      eocd.writeUInt16LE(Object.keys(entriesObj).length, 10);
      eocd.writeUInt32LE(cdBuf.length, 12);
      eocd.writeUInt32LE(offset, 16);
      return Buffer.concat([...localChunks, cdBuf, eocd]);
    };

    // 8 x 10 MB = 80 MB XML compressed into ~80 KB ZIP
    const tenMbXml = Buffer.from("<p:sld><a:t>" + "A".repeat(10 * 1024 * 1024 - 24) + "</a:t></p:sld>", "utf8");
    const bombEntries = {};
    for (let i = 1; i <= 8; i += 1) {
      bombEntries[`ppt/slides/slide${i}.xml`] = tenMbXml;
    }
    const bombZip = buildZipFromMap(bombEntries);
    assert(bombZip.length < 256 * 1024, `Expected compact <256KB zip bomb, got ${bombZip.length}`);

    const rssBefore = process.memoryUsage().rss;
    const outBomb = await documentProcessor.processPresentationDocument("pptx", bombZip);
    const rssAfter = process.memoryUsage().rss;
    assert.strictEqual(outBomb.status, "failed");
    assert.strictEqual(outBomb.extractedText, "");
    assert(outBomb.errors.some((e) => /bomb|limit|ratio/i.test(e)), `Expected bomb error, got ${JSON.stringify(outBomb.errors)}`);
    assert(rssAfter - rssBefore < 120 * 1024 * 1024, `Excessive RSS spike during bomb rejection: ${rssAfter - rssBefore}`);

    // Valid PPTX with table, notes & chart still extracts identically
    const validZip = buildZipFromMap({
      "ppt/slides/slide1.xml": Buffer.from(
        `<p:sld><p:cSld><p:spTree><p:sp><p:nvSpPr><p:ph type="title"/></p:nvSpPr><a:t>Solar Telemetry</a:t></p:sp><a:tbl><a:tr><a:tc><a:t>Cost</a:t></a:tc><a:tc><a:t>$45</a:t></a:tc></a:tr></a:tbl><p:pic/><c:chart/></p:spTree></p:cSld></p:sld>`,
        "utf8"
      ),
      "ppt/notesSlides/notesSlide1.xml": Buffer.from(`<p:notes><a:t>Field note detail</a:t></p:notes>`, "utf8"),
      "ppt/slides/_rels/slide1.xml.rels": Buffer.from(
        `<Relationships><Relationship Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide1.xml"/><Relationship Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart1.xml"/></Relationships>`,
        "utf8"
      ),
      "ppt/charts/chart1.xml": Buffer.from(`<c:chartSpace><c:chart><c:title><a:t>Battery Curve</a:t></c:title></c:chart></c:chartSpace>`, "utf8"),
    });
    const okOut = await documentProcessor.processPresentationDocument("pptx", validZip);
    assert.strictEqual(okOut.status, "completed");
    assert.strictEqual(okOut.pageCount, 1);
    assert.strictEqual(okOut.notesIncluded, true);
    assert(okOut.extractedText.includes("Solar Telemetry"));
    assert(okOut.extractedText.includes("Cost | $45"));
    assert(okOut.extractedText.includes("Battery Curve"));
    assert(okOut.extractedText.includes("Field note detail"));
    assert.strictEqual(okOut.slides[0].imageCount, 1);
    assert.strictEqual(okOut.slides[0].chartCount, 1);
    assert.strictEqual(okOut.slides[0].tables.length, 1);
  });

  // 14. Phase 5 Node hardening: uploadExtractionLimiter defaults to concurrency=1
  await runTest("Phase 5: uploadExtractionLimiter defaults to concurrency=1 and serializes uploads", async () => {
    uploadExtractionLimiter.resetStats();
    let active = 0;
    let peak = 0;
    const order = [];
    await Promise.all([1, 2, 3].map((id) =>
      uploadExtractionLimiter.run(async () => {
        active += 1;
        peak = Math.max(peak, active);
        order.push(id);
        await delay(25);
        active -= 1;
        return id;
      })
    ));
    assert.strictEqual(peak, 1);
    assert.deepStrictEqual(order, [1, 2, 3]);
    assert.strictEqual(uploadExtractionLimiter.getStats().peakActive, 1);
  });

  // 15. P1 Node PDF decompression bomb hardening (extractPdfBuffer)
  await runTest("P1 Node: extractPdfBuffer rejects 240 KB / 240 MB PDF bomb, >250B padding & #46lateDecode while preserving valid PDF", async () => {
    // 1) Reproduced 240 KB PDF with 10 x 24 MB FlateDecode streams
    const comp24 = zlib.deflateSync(Buffer.alloc(24 * 1024 * 1024, 0x41), { level: 9 });
    const parts240 = [Buffer.from("%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n3 0 obj << /Type /Page /Parent 2 0 R >> endobj\n")];
    for (let i = 0; i < 10; i += 1) {
      parts240.push(Buffer.from(`${10 + i} 0 obj << /Filter /FlateDecode /Length ${comp24.length} >>\nstream\n`));
      parts240.push(comp24);
      parts240.push(Buffer.from("\nendstream\nendobj\n"));
    }
    parts240.push(Buffer.from("%%EOF"));
    const bombPdf240 = Buffer.concat(parts240);
    assert(bombPdf240.length < 350 * 1024);

    const out240 = await documentProcessor.processPresentationDocument("pdf", bombPdf240);
    assert.strictEqual(out240.status, "failed");
    assert.strictEqual(out240.extractedText, "");
    assert(out240.errors.some((e) => /bomb|limit|ratio/i.test(e)), `Expected bomb error, got ${JSON.stringify(out240.errors)}`);

    // 2) Cumulative > 25 MB across 4 x 8 MB streams
    const comp8 = zlib.deflateSync(Buffer.alloc(8 * 1024 * 1024, 0x42), { level: 9 });
    const parts32 = [Buffer.from("%PDF-1.4\n1 0 obj << /Type /Page >> endobj\n")];
    for (let i = 0; i < 4; i += 1) {
      parts32.push(Buffer.from(`${5 + i} 0 obj << /Filter /#46lateDecode ${"%pad ".repeat(80)} /Length ${comp8.length} >>\nstream\n`));
      parts32.push(comp8);
      parts32.push(Buffer.from("\nendstream\nendobj\n"));
    }
    parts32.push(Buffer.from("%%EOF"));
    const out32 = await documentProcessor.processPresentationDocument("pdf", Buffer.concat(parts32));
    assert.strictEqual(out32.status, "failed");
    assert.strictEqual(out32.extractedText, "");
    assert(out32.errors.some((e) => /bomb|limit|ratio/i.test(e)), `Expected cum/ratio bomb error, got ${JSON.stringify(out32.errors)}`);

    // 3) Normal valid compressed PDF still extracts cleanly
    const validStream = zlib.deflateSync(Buffer.from("BT /F1 12 Tf 40 700 Td (Valid Node PDF Extraction Pipeline Test With Enough Chars) Tj ET"), { level: 6 });
    const validPdf = Buffer.concat([
      Buffer.from("%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n3 0 obj << /Type /Page /Parent 2 0 R /Contents 4 0 R >> endobj\n4 0 obj << /Filter /FlateDecode /Length " + validStream.length + " >>\nstream\n"),
      validStream,
      Buffer.from("\nendstream\nendobj\n%%EOF"),
    ]);
    const okPdf = await documentProcessor.processPresentationDocument("pdf", validPdf);
    assert.strictEqual(okPdf.status, "completed");
    assert(okPdf.extractedText.includes("Valid Node PDF Extraction Pipeline Test"));
  });

  // 16. P2 Node: hex-escaped /#45ncrypt and /En#63rypt encryption detection
  await runTest("P2 Node: extractPdfBuffer detects /#45ncrypt and /En#63rypt while preserving valid PDF", async () => {
    for (const token of ["/Encrypt", "/#45ncrypt", "/En#63rypt"]) {
      const encBuf = Buffer.from(`%PDF-1.4\n1 0 obj << ${token} 2 0 R >> endobj\n%%EOF`, "latin1");
      const out = await documentProcessor.processPresentationDocument("pdf", encBuf);
      assert.strictEqual(out.status, "failed", `Expected failed for ${token}, got ${out.status}`);
      assert.strictEqual(out.extractedText, "");
      assert(out.errors.some((e) => /encrypt|password/i.test(e)), `Expected encryption error for ${token}: ${JSON.stringify(out.errors)}`);
    }
    const validStream = zlib.deflateSync(Buffer.from("BT /F1 12 Tf 40 700 Td (Normal Unencrypted Valid PDF Content For Node Check) Tj ET"), { level: 6 });
    const validPdf = Buffer.concat([
      Buffer.from("%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n3 0 obj << /Type /Page /Parent 2 0 R /Contents 4 0 R >> endobj\n4 0 obj << /Filter /FlateDecode /Length " + validStream.length + " >>\nstream\n"),
      validStream,
      Buffer.from("\nendstream\nendobj\n%%EOF"),
    ]);
    const okPdf = await documentProcessor.processPresentationDocument("pdf", validPdf);
    assert.strictEqual(okPdf.status, "completed");
    assert(okPdf.extractedText.includes("Normal Unencrypted Valid PDF Content For Node Check"));
  });

  console.log(`\nPhase 3 Node tests complete: ${passed} passed, ${failed} failed.`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
