// =========================================================================
// HACKHUB — COMPLETE ROUND 1 AI EVALUATION PIPELINE END-TO-END NODE TESTS
// =========================================================================
// Executes real Node services (evaluationCenterService, aiEvaluationService,
// qualificationEngine, roundRoleService) wired cleanly to the real Python
// 7-agent Round 1 evaluator via python3 subprocess bridge (zero fake AI mocks!).
//
// Verifies:
//  1. Organizer rubric config persists `name` + numeric `scoringScale` + weight=100%
//  2. Student submission does NOT auto-trigger AI evaluation; Mentors/Judges blocked (403)
//  3. Readiness & Overview retrieve exact `Team.assignedProblem` per team (distinct PS!)
//  4. Organizer `Start AI Evaluation` batch evaluates multiple teams against their own
//     assigned Problem Statements and persists all Stage 9 fields onto AIReport
//  5. Duplicate batch launch is blocked (409 Conflict) while batch is running
//  6. Corrupted PPTX triggers `extraction_failure` exception + `status: "failed"`,
//     never assigns arbitrary quality score, and `retryTeamExtractionAndEvaluation`
//     replaces & evaluates cleanly without creating duplicate AIReport rows
//  7. Qualification Engine excludes failed/pending reports and ranks completed teams
// =========================================================================

const assert = require("assert");
const { execFileSync } = require("child_process");
const path = require("path");
const fsp = require("fs").promises;
const mongoose = require("mongoose");

const Hackathon = require("../models/Hackathon");
const ReviewRound = require("../models/ReviewRound");
const ProblemStatement = require("../models/ProblemStatement");
const Team = require("../models/Team");
const Registration = require("../models/Registration");
const Submission = require("../models/Submission");
const SubmissionVersion = require("../models/SubmissionVersion");
const AIReport = require("../models/AIReport");
const EvaluationBatch = require("../models/EvaluationBatch");
const EvaluationJob = require("../models/EvaluationJob");
const EvaluationException = require("../models/EvaluationException");
const QualificationRule = require("../models/QualificationRule");
const QualificationPreview = require("../models/QualificationPreview");
const ModelVersion = require("../models/ModelVersion");
const JudgeAssignment = require("../models/JudgeAssignment");
const Disqualification = require("../models/Disqualification");
const EvaluationScore = require("../models/EvaluationScore");
const Judgment = require("../models/Judgment");
const AuditLog = require("../models/AuditLog");
const Notification = require("../models/Notification");
const User = require("../models/User");

const evaluationCenterService = require("../services/evaluationCenterService");
const aiEvaluationService = require("../services/aiEvaluationService");
const qualificationEngine = require("../services/qualificationEngine");
const pythonAiClient = require("../services/pythonAiClient");
const { UPLOADS_ROOT, storeSubmissionFile, deleteStoredFileIfExists } = require("../utils/submissionFileStorage");

const oid = () => new mongoose.Types.ObjectId();

const PYTHON_SERVICE_DIR = path.resolve(__dirname, "../../python-ai-service");
const PYTHON_BIN = path.join(PYTHON_SERVICE_DIR, "venv", "bin", "python");

function invokeRealPythonEvaluator(payload) {
  const pyScript = `
import sys, json, asyncio
from app.services.idea_evaluation.multi_agent_idea_evaluator import round1_multi_agent_evaluator
req = json.loads(sys.stdin.read())
async def run():
    res = await round1_multi_agent_evaluator.evaluate(
        submission=req["submission"],
        problem_statement=req.get("problem_statement"),
        criteria=req.get("criteria"),
        domain=req.get("domain", "Full-stack Development"),
        scoring_scale=req.get("scoring_scale", 10),
        exception_rules=req.get("exception_rules"),
        model_version=req.get("model_version", "hackhub-round1-7req-v2.0"),
        rubric_version=req.get("rubric_version", "rubric-v2.0"),
        team_id=req.get("team_id", ""),
        submission_id=req.get("submission_id", ""),
    )
    print(json.dumps({"success": True, "evaluation": res}))
asyncio.run(run())
`;
  const stdout = execFileSync(PYTHON_BIN, ["-c", pyScript], {
    cwd: PYTHON_SERVICE_DIR,
    input: JSON.stringify(payload),
    encoding: "utf8",
    maxBuffer: 25 * 1024 * 1024,
  });
  return JSON.parse(stdout.trim());
}

function invokeRealPythonDocIntel(payload) {
  const pyScript = `
import sys, json
from app.services.idea_evaluation.document_intelligence import document_intelligence_agent
req = json.loads(sys.stdin.read())
res = document_intelligence_agent.process(
    submission=req["submission"],
    submission_id=req.get("submission_id", ""),
    submission_format=req.get("submission_format"),
)
print(json.dumps({"success": True, "documentIntelligence": res.to_dict()}))
`;
  const stdout = execFileSync(PYTHON_BIN, ["-c", pyScript], {
    cwd: PYTHON_SERVICE_DIR,
    input: JSON.stringify(payload),
    encoding: "utf8",
    maxBuffer: 25 * 1024 * 1024,
  });
  return JSON.parse(stdout.trim());
}

function buildPythonTestPptxBase64(slidesSpec) {
  const pyScript = `
import sys, json, io, base64
from pptx import Presentation
specs = json.loads(sys.stdin.read())
prs = Presentation()
layout = prs.slide_layouts[1]
for sp in specs:
    slide = prs.slides.add_slide(layout)
    if slide.shapes.title:
        slide.shapes.title.text = sp.get("title", "")
    if sp.get("body") and len(slide.placeholders) > 1:
        tf = slide.placeholders[1].text_frame
        tf.text = sp["body"][0]
        for line in sp["body"][1:]:
            tf.add_paragraph().text = line
buf = io.BytesIO()
prs.save(buf)
print(base64.b64encode(buf.getvalue()).decode("utf-8"))
`;
  return execFileSync(PYTHON_BIN, ["-c", pyScript], {
    cwd: PYTHON_SERVICE_DIR,
    input: JSON.stringify(slidesSpec),
    encoding: "utf8",
  }).trim();
}

// Lightweight Mongoose query mock helper (matching existing test harness pattern)
const wrapQuery = (valueOrPromise, isList = false, stores = {}) => {
  const resolveVal = async () => {
    let val = typeof q._v === "function" ? q._v() : q._v;
    val = await val;
    if (q._sort && Array.isArray(val)) {
      const [[field, dir]] = Object.entries(q._sort);
      val = [...val].sort((a, b) => {
        const av = a[field] instanceof Date ? a[field].getTime() : Number(a[field] || 0);
        const bv = b[field] instanceof Date ? b[field].getTime() : Number(b[field] || 0);
        return dir < 0 ? bv - av : av - bv;
      });
    }
    const hydrate = (doc) => {
      if (!doc || typeof doc !== "object") return doc;
      const copy = attachSave({ ...doc }, stores._activeMap || new Map());
      if (q._populates.includes("assignedProblem") && copy.assignedProblem && !copy.assignedProblem.title) {
        copy.assignedProblem = stores.problems?.get(String(copy.assignedProblem)) || copy.assignedProblem;
      }
      if (q._populates.includes("team") && copy.team && !copy.team.teamName) {
        copy.team = stores.teams?.get(String(copy.team)) || copy.team;
      }
      if (q._populates.includes("submission") && copy.submission && !copy.submission.title) {
        copy.submission = stores.submissions?.get(String(copy.submission)) || copy.submission;
      }
      if (doc._storeMap) {
        copy.save = async function () {
          this.updatedAt = new Date();
          doc._storeMap.set(String(this._id), this);
          return this;
        };
      }
      return copy;
    };
    if (isList) return (Array.isArray(val) ? val : []).map(hydrate);
    const single = Array.isArray(val) ? val[0] || null : val;
    return hydrate(single);
  };
  const q = {
    _v: valueOrPromise,
    _sort: null,
    _populates: [],
    populate(field) { q._populates.push(typeof field === "string" ? field : field?.path); return q; },
    select() { return q; },
    sort(spec) { q._sort = spec; return q; },
    lean() { return resolveVal(); },
    then(res, rej) { return resolveVal().then(res, rej); },
    catch(rej) { return resolveVal().catch(rej); },
  };
  return q;
};

const matchFilter = (doc, filter = {}) => {
  for (const [k, v] of Object.entries(filter)) {
    if (k === "$or") {
      if (!v.some((sub) => matchFilter(doc, sub))) return false;
      continue;
    }
    const dv = doc[k];
    if (v && typeof v === "object" && !Array.isArray(v) && !(v instanceof mongoose.Types.ObjectId)) {
      if (v.$ne !== undefined && String(dv) === String(v.$ne)) return false;
      if (v.$nin !== undefined && v.$nin.map(String).includes(String(dv))) return false;
      if (v.$in !== undefined && !v.$in.map(String).includes(String(dv))) return false;
      continue;
    }
    if (dv && typeof dv === "object" && dv._id) {
      if (String(dv._id) !== String(v)) return false;
    } else if (Array.isArray(dv)) {
      if (!dv.map(String).includes(String(v))) return false;
    } else if (String(dv ?? "") !== String(v ?? "")) {
      return false;
    }
  }
  return true;
};

const attachSave = (doc, map) => {
  doc._storeMap = map;
  doc.markModified = () => {};
  doc.save = async function () {
    this.updatedAt = new Date();
    map.set(String(this._id), this);
    return this;
  };
  doc.toObject = function () {
    const out = { ...this };
    delete out._storeMap;
    return out;
  };
  doc.markCompleted = async function (summary, reportId, durationMs) {
    this.status = "completed";
    this.resultSummary = summary;
    this.aiReport = reportId;
    this.durationMs = durationMs;
    return await this.save();
  };
  doc.markFailed = async function (err) {
    this.status = "failed";
    this.errorDetails = err?.message || "Failed";
    return await this.save();
  };
  return doc;
};

const patchModel = (Model, storeMap, stores, backups) => {
  for (const prop of [
    "find", "findOne", "findById", "create", "findOneAndUpdate",
    "findByIdAndUpdate", "updateMany", "deleteMany", "countDocuments", "exists", "insertMany",
  ]) {
    backups.push([Model, prop, Model[prop]]);
  }
  backups.push([Model.prototype, "save", Model.prototype.save]);
  Model.prototype.save = async function () {
    const plain = typeof this.toObject === "function" ? this.toObject() : { ...this };
    const idStr = String(plain._id || oid());
    plain._id = plain._id || idStr;
    const stored = attachSave({ ...plain, updatedAt: new Date() }, storeMap);
    storeMap.set(idStr, stored);
    Object.assign(this, stored);
    return this;
  };
  let seq = 0;
  Model.find = (filter = {}) => wrapQuery(() => Array.from(storeMap.values()).filter((d) => matchFilter(d, filter)), true, stores);
  Model.findOne = (filter = {}) => wrapQuery(() => Array.from(storeMap.values()).filter((d) => matchFilter(d, filter)), false, stores);
  Model.findById = (id) => wrapQuery(() => storeMap.get(String(id?._id || id)) || null, false, stores);
  Model.countDocuments = async (filter = {}) => Array.from(storeMap.values()).filter((d) => matchFilter(d, filter)).length;
  Model.exists = async (filter = {}) => {
    const hit = Array.from(storeMap.values()).find((d) => matchFilter(d, filter));
    return hit ? { _id: hit._id } : null;
  };
  Model.create = async (data) => {
    seq += 1;
    const ts = new Date(Date.now() + seq);
    const doc = attachSave({ _id: data._id || oid(), ...data, createdAt: ts, updatedAt: ts }, storeMap);
    storeMap.set(String(doc._id), doc);
    return doc;
  };
  Model.insertMany = async (arr) => Promise.all(arr.map((d) => Model.create(d)));
  Model.findOneAndUpdate = (filter, update, opts = {}) => wrapQuery(async () => {
    let doc = Array.from(storeMap.values()).find((d) => matchFilter(d, filter));
    if (!doc && opts.upsert) return await Model.create({ ...filter, ...(update.$set || update) });
    if (!doc) return null;
    Object.assign(doc, update.$set || update, { updatedAt: new Date() });
    storeMap.set(String(doc._id), doc);
    return doc;
  }, false, stores);
  Model.findByIdAndUpdate = (id, update) => wrapQuery(async () => {
    const doc = storeMap.get(String(id?._id || id));
    if (!doc) return null;
    Object.assign(doc, update.$set || update, { updatedAt: new Date() });
    storeMap.set(String(doc._id), doc);
    return doc;
  }, false, stores);
  Model.updateMany = async (filter, update) => {
    let modifiedCount = 0;
    for (const d of storeMap.values()) {
      if (matchFilter(d, filter)) {
        Object.assign(d, update.$set || update, { updatedAt: new Date() });
        modifiedCount += 1;
      }
    }
    return { modifiedCount };
  };
  Model.deleteMany = async () => ({ deletedCount: 0 });
};

let passed = 0;
let failed = 0;
async function runTest(name, fn) {
  try {
    await fn();
    console.log(`  PASS: ${name}`);
    passed += 1;
  } catch (err) {
    console.error(`  FAIL: ${name}`);
    console.error(err);
    failed += 1;
  }
}

async function main() {
  console.log("Running Complete Round 1 AI Evaluation Pipeline End-to-End Node Tests...\n");

  const backups = [];
  const hackId = oid();
  const roundId = oid();
  const orgId = oid();
  const mentorId = oid();
  const team1Id = oid();
  const team2Id = oid();
  const team3Id = oid();
  const ps1Id = oid();
  const ps2Id = oid();

  const stores = {
    hackathons: new Map(),
    rounds: new Map(),
    problems: new Map(),
    teams: new Map(),
    regs: new Map(),
    submissions: new Map(),
    versions: new Map(),
    reports: new Map(),
    batches: new Map(),
    jobs: new Map(),
    exceptions: new Map(),
    rules: new Map(),
    previews: new Map(),
    models: new Map(),
    assigns: new Map(),
    disqs: new Map(),
    scores: new Map(),
    judgments: new Map(),
    audits: new Map(),
    notifs: new Map(),
    users: new Map(),
  };

  patchModel(Hackathon, stores.hackathons, stores, backups);
  patchModel(ReviewRound, stores.rounds, stores, backups);
  patchModel(ProblemStatement, stores.problems, stores, backups);
  patchModel(Team, stores.teams, stores, backups);
  patchModel(Registration, stores.regs, stores, backups);
  patchModel(Submission, stores.submissions, stores, backups);
  patchModel(SubmissionVersion, stores.versions, stores, backups);
  patchModel(AIReport, stores.reports, stores, backups);
  patchModel(EvaluationBatch, stores.batches, stores, backups);
  patchModel(EvaluationJob, stores.jobs, stores, backups);
  patchModel(EvaluationException, stores.exceptions, stores, backups);
  patchModel(QualificationRule, stores.rules, stores, backups);
  patchModel(QualificationPreview, stores.previews, stores, backups);
  patchModel(ModelVersion, stores.models, stores, backups);
  patchModel(JudgeAssignment, stores.assigns, stores, backups);
  patchModel(Disqualification, stores.disqs, stores, backups);
  patchModel(EvaluationScore, stores.scores, stores, backups);
  patchModel(Judgment, stores.judgments, stores, backups);
  patchModel(AuditLog, stores.audits, stores, backups);
  patchModel(Notification, stores.notifs, stores, backups);
  patchModel(User, stores.users, stores, backups);

  // Bridge Python AI calls inside Node directly to the real Python FastAPI agents!
  const origR1Multi = pythonAiClient.runRound1MultiAgentEvaluation;
  const origR1Doc = pythonAiClient.runRound1DocumentIntelligence;
  backups.push([pythonAiClient, "runRound1MultiAgentEvaluation", origR1Multi]);
  backups.push([pythonAiClient, "runRound1DocumentIntelligence", origR1Doc]);
  pythonAiClient.runRound1MultiAgentEvaluation = async (args) =>
    invokeRealPythonEvaluator({
      submission: args.submission,
      problem_statement: args.problemStatement,
      criteria: args.criteria,
      domain: args.domain,
      scoring_scale: args.scoringScale,
      exception_rules: args.exceptionRules,
      model_version: args.modelVersion,
      rubric_version: args.rubricVersion,
      team_id: args.teamId,
      submission_id: args.submissionId,
    });
  pythonAiClient.runRound1DocumentIntelligence = async (args) =>
    invokeRealPythonDocIntel({
      submission: args.submission,
      submission_id: args.submissionId,
      submission_format: args.submissionFormat,
    });

  const organizerUser = { _id: orgId, role: "organizer", name: "Organizer" };
  const mentorUser = { _id: mentorId, role: "judge", name: "Mentor Judge" };
  const storedFilesToClean = [];

  try {
    // Seed entities
    await Hackathon.create({
      _id: hackId,
      name: "Round 1 Deep Eval Hack",
      title: "Round 1 Deep Eval Hack",
      organizer: orgId,
      assignedJudges: [mentorId],
      hackathonType: "full_stack",
      status: "ongoing",
      teamsFormed: true,
      problemAllocationStatus: "confirmed",
      currentReviewRound: roundId,
      submissionConfig: { maxTitleLength: 120, maxFileSizeMb: 25, allowedFileTypes: ["ppt", "pptx", "pdf"] },
    });

    await ReviewRound.create({
      _id: roundId,
      hackathon: hackId,
      roundNumber: 1,
      reviewOrder: 1,
      title: "Round 1 — Idea Submission",
      roundType: "preliminary",
      evaluatorType: "ai",
      submissionStatus: "closed",
      status: "active",
      endAt: new Date(Date.now() - 60000),
      evaluationCriteria: [],
    });

    await ProblemStatement.create({
      _id: ps1Id,
      code: "PS-HC-01",
      title: "Offline Rural Vaccine Cold-Chain Telemetry",
      domain: "Healthcare",
      description: "Prevent vaccine spoilage in rural clinics experiencing 8-hour power and cellular blackouts using offline alerts.",
      constraints: "Must buffer data offline without continuous cellular connectivity.",
      objectives: ["Monitor vaccine storage continuously offline", "Deliver clinic nurse escalation triage alerts"],
      status: "active",
      hackathons: [hackId],
    });

    await ProblemStatement.create({
      _id: ps2Id,
      code: "PS-FN-02",
      title: "Automated SME GST Invoice Reconciliation",
      domain: "FinTech",
      description: "Detect duplicate GST tax invoice fraud for small merchants with explainable ledger audit trails.",
      constraints: "Provide explainable audit trails for every flagged tax discrepancy.",
      objectives: ["Reconcile merchant invoices automatically", "Detect duplicate tax claim fraud"],
      status: "active",
      hackathons: [hackId],
    });

    await Team.create({
      _id: team1Id,
      hackathon: hackId,
      teamNumber: 1,
      teamName: "Team ColdGuard (Aligned Healthcare)",
      leader: oid(),
      members: [oid()],
      assignedProblem: ps1Id,
      status: "active",
      isFinalized: true,
    });

    await Team.create({
      _id: team2Id,
      hackathon: hackId,
      teamNumber: 2,
      teamName: "Team SneakerMismatch (Unrelated Topic)",
      leader: oid(),
      members: [oid()],
      assignedProblem: ps2Id,
      status: "active",
      isFinalized: true,
    });

    await Team.create({
      _id: team3Id,
      hackathon: hackId,
      teamNumber: 3,
      teamName: "Team CorruptThenRecovered",
      leader: oid(),
      members: [oid()],
      assignedProblem: ps1Id,
      status: "active",
      isFinalized: true,
    });

    // Build genuine PPTX decks on disk just like student uploads
    const deck1Buf = Buffer.from(
      buildPythonTestPptxBase64([
        { title: "Problem Statement", body: ["Rural clinics lose 35% of cold-chain vaccines during 8-hour grid blackouts because cellular dead zones block real-time freezer alerts."] },
        { title: "Proposed Solution", body: ["ColdGuard buffers sensor readings offline and triggers nurse SMS escalation and vial spoilage triage workflows automatically."] },
        { title: "Innovation & Uniqueness", body: ["Unlike standard GSM trackers that drop records offline, our store-and-forward SMS delta sync survives blackouts."] },
        { title: "Target Users / Impact", body: ["Rural primary health clinic nurses protecting 1,200 vaccine doses per quarter across 30 clinics."] },
        { title: "Technical Approach", body: ["ESP32 edge node writes to local SQLite flash ring-buffer, transmits compressed SMS packets to FastAPI backend with JWT authentication and PostgreSQL audit trail."] },
        { title: "Technology Stack", body: ["ESP32 sensor node with SQLite offline buffer, FastAPI backend API, PostgreSQL ledger database, React nurse alert UI."] },
        { title: "Expected Outcome", body: ["Deploy 5-clinic cold-chain pilot cutting vaccine spoilage by 35% and alert latency under 3 minutes."] },
      ]),
      "base64"
    );

    const deck2OffTopicBuf = Buffer.from(
      buildPythonTestPptxBase64([
        { title: "Problem Statement", body: ["Streetwear sneaker resellers struggle to spot counterfeit fashion listings in e-commerce shoe marketplaces."] },
        { title: "Proposed Solution", body: ["Marketplace escrow storefront connects fashion buyers and sneaker sellers with sole photo checks and promo coupons."] },
        { title: "Innovation & Uniqueness", body: ["Unlike generic shoe shops, sneaker sole verification hashes product photos cleanly."] },
        { title: "Target Users / Impact", body: ["Sneaker buyers and fashion merchants clearing 10,000 shoe orders monthly."] },
        { title: "Technical Approach", body: ["Next.js storefront connects to FastAPI visual hash API, Redis checkout queue, and PostgreSQL order DB."] },
        { title: "Technology Stack", body: ["Next.js frontend, FastAPI API server, Redis queue, PostgreSQL catalog storage."] },
        { title: "Expected Outcome", body: ["Cut sneaker marketplace returns by 40% across retail shoe stores."] },
      ]),
      "base64"
    );

    const corruptBuf = Buffer.from("NOT_A_VALID_PPTX_FILE", "utf8");

    const f1 = await storeSubmissionFile(String(hackId), String(team1Id), "pptx", deck1Buf);
    storedFilesToClean.push([team1Id, f1.storedName]);
    const f2 = await storeSubmissionFile(String(hackId), String(team2Id), "pptx", deck2OffTopicBuf);
    storedFilesToClean.push([team2Id, f2.storedName]);
    const f3 = await storeSubmissionFile(String(hackId), String(team3Id), "pptx", corruptBuf);
    storedFilesToClean.push([team3Id, f3.storedName]);

    await Submission.create({
      hackathon: hackId,
      team: team1Id,
      round: roundId,
      roundNumber: 1,
      title: "ColdGuard Offline Telemetry",
      status: "submitted",
      submittedAt: new Date(),
      presentationFile: {
        fileId: f1.fileId,
        originalName: "ColdGuard.pptx",
        storedName: f1.storedName,
        mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        fileType: "pptx",
        sizeBytes: deck1Buf.length,
        extraction: { status: "completed", extractedText: "" },
      },
    });

    await Submission.create({
      hackathon: hackId,
      team: team2Id,
      round: roundId,
      roundNumber: 1,
      title: "SneakerSwap Storefront",
      status: "submitted",
      submittedAt: new Date(),
      presentationFile: {
        fileId: f2.fileId,
        originalName: "SneakerSwap.pptx",
        storedName: f2.storedName,
        mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        fileType: "pptx",
        sizeBytes: deck2OffTopicBuf.length,
        extraction: { status: "completed", extractedText: "" },
      },
    });

    await Submission.create({
      hackathon: hackId,
      team: team3Id,
      round: roundId,
      roundNumber: 1,
      title: "ClinicAlert Corrupt Deck",
      status: "submitted",
      submittedAt: new Date(),
      presentationFile: {
        fileId: f3.fileId,
        originalName: "BrokenDeck.pptx",
        storedName: f3.storedName,
        mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        fileType: "pptx",
        sizeBytes: corruptBuf.length,
        extraction: { status: "failed", extractedText: "", errors: ["ZIP corrupt"] },
      },
    });

    // ── Execute Tests ──
    await runTest("1. Organizer configures Round 1 rubric saving `name`, weights=100%, and numeric `scoringScale`", async () => {
      const updatedRound = await evaluationCenterService.configureRound1Rubric(
        hackId,
        roundId,
        organizerUser,
        {
          evaluationDomain: "Full-stack Development",
          scoringScale: { min: 0, max: 10 },
          evaluationCriteria: [
            { key: "problem_understanding", criterion: "Problem Understanding & Alignment", weight: 25, mandatory: true, passingScore: 5 },
            { key: "innovation", criterion: "Innovation & Uniqueness", weight: 15, mandatory: false, passingScore: 0 },
            { key: "technical_feasibility", criterion: "Technical Feasibility & Stack", weight: 25, mandatory: true, passingScore: 5 },
            { key: "solution_quality", criterion: "Solution Quality", weight: 20, mandatory: false, passingScore: 0 },
            { key: "expected_impact", criterion: "Target Users & Expected Outcome", weight: 15, mandatory: false, passingScore: 0 },
          ],
        }
      );
      assert.strictEqual(updatedRound.scoringScale, 10);
      assert.strictEqual(updatedRound.evaluationCriteria[0].name, "Problem Understanding & Alignment");
      assert.strictEqual(updatedRound.evaluationCriteria.length, 5);
    });

    await runTest("2. Uploading/submitting never auto-runs AI evaluation & Mentors/Judges are blocked (403)", async () => {
      assert.strictEqual(await AIReport.countDocuments({ reviewRound: roundId }), 0);
      await assert.rejects(
        () => aiEvaluationService.generateAIReport(hackId, team1Id, mentorUser, { roundId }),
        (err) => err.statusCode === 403
      );
      await assert.rejects(
        () => aiEvaluationService.generateAllAIReports(hackId, mentorUser, { roundId }),
        (err) => err.statusCode === 403
      );
    });

    await runTest("3. Readiness & Overview accurately expose exact Assigned Problem Statements per team and 7 agents", async () => {
      const rd = await evaluationCenterService.getEvaluationReadiness(hackId, roundId, organizerUser);
      assert.strictEqual(rd.readiness.configuredAgents, 7);
      assert.strictEqual(rd.readiness.eligibleForEvaluation, 3);
      assert.strictEqual(rd.readiness.extractionFailures, 1);
      const t1 = rd.submissions.find((s) => s.teamId === String(team1Id));
      const t2 = rd.submissions.find((s) => s.teamId === String(team2Id));
      assert.strictEqual(t1.assignedProblem.title, "Offline Rural Vaccine Cold-Chain Telemetry");
      assert.strictEqual(t2.assignedProblem.title, "Automated SME GST Invoice Reconciliation");
    });

    await runTest("4. Organizer Batch evaluates all teams cleanly against respective assigned problems & flags corrupt extraction", async () => {
      const batch = await evaluationCenterService.startAIEvaluationBatch(hackId, roundId, organizerUser, {
        syncExecutionForTest: true,
      });
      assert.strictEqual(batch.eligibleTeamCount, 3);
      assert.strictEqual(batch.completedCount, 2);
      assert.strictEqual(batch.failedCount, 1);
      assert.strictEqual(batch.status, "partial_failure");

      const overview = await evaluationCenterService.getEvaluationCenterOverview(hackId, roundId, organizerUser);
      const r1 = overview.evaluations.find((r) => r.teamId === String(team1Id));
      const r2 = overview.evaluations.find((r) => r.teamId === String(team2Id));
      const r3 = overview.evaluations.find((r) => r.teamId === String(team3Id));

      // Team 1 matches its Healthcare Vaccine Cold-Chain problem
      assert.strictEqual(r1.evaluationStatus, "completed");
      assert.strictEqual(r1.presentationCompleteness.foundCount, 7);
      assert.strictEqual(r1.problemAlignment.overallRelevance, "aligned");
      assert.ok(r1.overallScore >= 70);

      // Team 2 is unrelated to its FinTech Invoice Reconciliation problem
      assert.strictEqual(r2.evaluationStatus, "completed");
      assert.strictEqual(r2.problemAlignment.overallRelevance, "unrelated");
      assert.strictEqual(r2.problemAlignment.unrelatedProposalDetected, true);
      assert.ok(r2.overallScore < r1.overallScore - 20);

      // Team 3 had corrupt PPTX -> marked failed with extraction_failure exception & Not Assessed requirements (never Missing!)
      assert.strictEqual(r3.evaluationStatus, "failed");
      assert.ok(r3.exceptionFlags.includes("extraction_failure"));
      assert.strictEqual(r3.overallScore, null);
      assert.strictEqual(r3.presentationCompleteness.missingCount, 0);
      assert.strictEqual(r3.presentationCompleteness.notAssessedCount, 7);
      assert.ok(Object.values(r3.sevenRequirements).every((req) => req.presenceStatus === "Not Assessed"));
    });

    await runTest("5. Duplicate active batch check blocks concurrent batch start (409)", async () => {
      const fakeRunning = await EvaluationBatch.create({
        hackathon: hackId,
        reviewRound: roundId,
        initiatedBy: orgId,
        status: "running",
      });
      await assert.rejects(
        () => evaluationCenterService.startAIEvaluationBatch(hackId, roundId, organizerUser),
        (err) => err.statusCode === 409
      );
      fakeRunning.status = "completed";
      await fakeRunning.save();
    });

    await runTest("6. Retrying Team 3 after replacing corrupt deck succeeds in place without creating duplicate AIReport", async () => {
      const sub3 = await Submission.findOne({ hackathon: hackId, team: team3Id });
      const recoveredFile = await storeSubmissionFile(String(hackId), String(team3Id), "pptx", deck1Buf);
      storedFilesToClean.push([team3Id, recoveredFile.storedName]);
      sub3.presentationFile.storedName = recoveredFile.storedName;
      sub3.presentationFile.fileId = recoveredFile.fileId;
      sub3.presentationFile.sizeBytes = deck1Buf.length;
      await sub3.save();

      const retryOut = await evaluationCenterService.retryTeamExtractionAndEvaluation(
        hackId,
        roundId,
        team3Id,
        organizerUser
      );
      assert.strictEqual(retryOut.report.status, "completed");
      assert.ok(retryOut.report.totalScore >= 70);

      // Verify exactly ONE AIReport per team (3 reports total, no duplicates!)
      const totalReports = await AIReport.countDocuments({ reviewRound: roundId });
      assert.strictEqual(totalReports, 3);
    });

    await runTest("7. Qualification Preview ranks completed aligned teams properly and preserves rules", async () => {
      await qualificationEngine.configureRule(hackId, roundId, orgId, {
        method: "top_n",
        topN: 2,
      });
      const preview = await qualificationEngine.generateQualificationPreview(hackId, roundId, orgId);
      assert.strictEqual(preview.statistics.totalEvaluatedTeams, 3);
      assert.strictEqual(preview.statistics.qualifiedTeams, 2);
      const t1Entry = preview.entries.find((e) => String(e.team) === String(team1Id));
      const t2Entry = preview.entries.find((e) => String(e.team) === String(team2Id));
      assert.strictEqual(t1Entry.qualificationStatus, "qualified");
      assert.strictEqual(t2Entry.qualificationStatus, "not_qualified");
    });
  } finally {
    for (const [obj, method, orig] of backups.reverse()) obj[method] = orig;
    for (const [tId, sName] of storedFilesToClean) {
      await deleteStoredFileIfExists(hackId, tId, sName).catch(() => {});
    }
    await fsp.rm(path.join(UPLOADS_ROOT, String(hackId)), { recursive: true, force: true }).catch(() => {});
  }

  console.log(`\nRound 1 AI Evaluation Pipeline E2E Tests Complete: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error("E2E test runner crashed:", err);
  process.exit(1);
});
