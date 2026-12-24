// =========================================================================
//   HACKHUB AI — P0 REMEDIATION SECURITY & INTEGRITY VERIFICATION SUITE
// =========================================================================
// Focused negative authorization, IDOR, URL normalization, Render contract,
// private GitHub token handling, and qualification integrity tests.
// Uses strictly mocked Mongoose models (no live DB or untrusted execution).

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const mongoose = require("mongoose");

const { normalizeServiceUrl } = require("../utils/serviceUrl");
const executionController = require("../controllers/executionController");
const executionService = require("../services/executionService");
const resultsController = require("../controllers/resultsController");
const resultsService = require("../services/resultsService");
const authService = require("../services/submissionAuthorizationService");
const evaluationCenterService = require("../services/evaluationCenterService");
const githubController = require("../controllers/githubController");
const githubService = require("../services/githubService");
const githubOAuthService = require("../services/githubOAuthService");
const rankingAdvancementService = require("../services/rankingAdvancementService");
const qualificationEngine = require("../services/qualificationEngine");

const Hackathon = require("../models/Hackathon");
const ReviewRound = require("../models/ReviewRound");
const Team = require("../models/Team");
const Submission = require("../models/Submission");
const Registration = require("../models/Registration");
const JudgeAssignment = require("../models/JudgeAssignment");
const ExecutionJob = require("../models/ExecutionJob");
const AIReport = require("../models/AIReport");
const EvaluationScore = require("../models/EvaluationScore");
const EvaluationException = require("../models/EvaluationException");
const Disqualification = require("../models/Disqualification");
const QualificationRule = require("../models/QualificationRule");
const QualificationPreview = require("../models/QualificationPreview");
const Judgment = require("../models/Judgment");
const AuditLog = require("../models/AuditLog");
const BenchmarkSample = require("../models/BenchmarkSample");
const ModelVersion = require("../models/ModelVersion");
const RoundResult = require("../models/RoundResult");
const User = require("../models/User");
const roundLifecycleService = require("../services/roundLifecycleService");

const makeQuery = (val) => {
  const q = {
    populate() { return q; },
    select() { return q; },
    sort() { return q; },
    limit() { return q; },
    lean() { return Promise.resolve(val); },
    then(res, rej) { return Promise.resolve(val).then(res, rej); },
    catch(rej) { return Promise.resolve(val).catch(rej); },
  };
  return q;
};

const makeRes = () => {
  const r = {
    statusCode: 200,
    body: null,
    status(code) { r.statusCode = code; return r; },
    json(payload) { r.body = payload; return r; },
  };
  return r;
};

const oid = () => new mongoose.Types.ObjectId();

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log(`  PASS  ${name}`);
    passed++;
  } catch (err) {
    console.error(`  FAIL  ${name}: ${err.message}`);
    failed++;
  }
}

function saveOriginals(entries) {
  return entries.map(([obj, key]) => [obj, key, obj[key]]);
}
function restoreOriginals(saved) {
  for (const [obj, key, val] of saved) {
    obj[key] = val;
  }
}

async function runAll() {
  console.log("=================================================================");
  console.log("  HACKHUB AI — P0 REMEDIATION SECURITY & INTEGRITY TESTS         ");
  console.log("=================================================================");

  // ── P0 Task 1: Execution API Security ─────────────────────────────────
  await test("P0-1a: executionController rejects caller-supplied sourceUrl, files, ephemeralAuthToken, callbackUrl with 400", async () => {
    for (const field of ["sourceUrl", "files", "ephemeralAuthToken", "callbackUrl", "triggerSource", "evaluationBatchId", "waitForCompletion"]) {
      const req = { params: { submissionId: String(oid()) }, user: { _id: oid(), role: "organizer" }, body: { [field]: "https://evil.example/repo" } };
      const res = makeRes();
      let nextErr = null;
      await executionController.startExecution(req, res, (e) => { nextErr = e; });
      assert.strictEqual(nextErr, null, `Unexpected next(err) for ${field}`);
      assert.strictEqual(res.statusCode, 400, `Expected 400 for disallowed field ${field}`);
      assert.strictEqual(res.body?.errorCode, "DISALLOWED_EXECUTION_FIELDS");
    }
  });

  await test("P0-1b: startExecution rejects cross-submission idempotencyKey with 409 & blocks sourceUrl override", async () => {
    const hackA = oid();
    const hackB = oid();
    const orgA = oid();
    const teamA = oid();
    const teamB = oid();
    const subA = oid();
    const subB = oid();
    const roundA = oid();

    const saved = saveOriginals([
      [Submission, "findById"],
      [Hackathon, "findById"],
      [ReviewRound, "findOne"],
      [ReviewRound, "findById"],
      [ExecutionJob, "findOne"],
      [ExecutionJob, "updateMany"],
      [JudgeAssignment, "findOne"],
      [JudgeAssignment, "exists"],
    ]);
    try {
      Submission.findById = () => makeQuery({
        _id: subA,
        hackathon: hackA,
        team: { _id: teamA, teamNumber: 1, hackathon: hackA },
        roundNumber: 2,
        githubLink: "https://github.com/orgA/teamA-repo",
        roundSubmissions: [{ roundNumber: 2, githubLink: "https://github.com/orgA/teamA-repo", branch: "main", commitSha: "abcdef1234567890" }],
      });
      Hackathon.findById = () => makeQuery({ _id: hackA, organizer: orgA, assignedJudges: [] });
      ReviewRound.findOne = () => makeQuery({ _id: roundA, hackathon: hackA, roundNumber: 2 });
      ExecutionJob.updateMany = async () => ({});
      ExecutionJob.findOne = (q) => {
        if (q.idempotencyKey === "shared-idem-key") {
          return makeQuery({
            _id: oid(),
            jobId: "exec_other_team",
            submission: subB,
            hackathon: hackB,
            team: teamB,
            roundNumber: 2,
            sourceUrl: "https://github.com/orgB/secret-repo",
          });
        }
        return makeQuery(null);
      };

      // Cross-submission idempotency key must throw 409 (never return Team B's job!)
      await assert.rejects(
        () => executionService.startExecution(subA, { _id: orgA, role: "organizer" }, { roundNumber: 2, idempotencyKey: "shared-idem-key" }),
        (err) => err.statusCode === 409 && err.errorCode === "IDEMPOTENCY_KEY_MISMATCH"
      );

      // Caller sourceUrl override rejected even on direct service call
      await assert.rejects(
        () => executionService.startExecution(subA, { _id: orgA, role: "organizer" }, { roundNumber: 2, sourceUrl: "https://attacker.example/steal" }),
        (err) => err.statusCode === 400 && err.errorCode === "DISALLOWED_EXECUTION_FIELDS"
      );

      // Internal execution refuses URL that does not match persisted submission
      await assert.rejects(
        () => executionService.startInternalExecution(subA, { _id: orgA, role: "organizer" }, { roundNumber: 2, sourceUrl: "https://github.com/evil/other-repo" }),
        (err) => err.statusCode === 400 && err.errorCode === "SOURCE_URL_MISMATCH"
      );
    } finally {
      restoreOriginals(saved);
    }
  });

  // ── P0 Task 3: Results, Audit Trail & Eval Center IDORs ───────────────
  await test("P0-3a: resultsService.getTeamResult blocks unauth, cross-hackathon organizer, unassigned judge & other-team student", async () => {
    const hackA = oid();
    const orgA = oid();
    const orgB = oid();
    const judgeA = oid();
    const judgeB = oid();
    const studentA = oid();
    const studentB = oid();
    const teamA = oid();
    const roundA = oid();

    const saved = saveOriginals([
      [Hackathon, "findById"],
      [Team, "findOne"],
      [Registration, "findOne"],
      [JudgeAssignment, "exists"],
      [ReviewRound, "findOne"],
      [ReviewRound, "findById"],
      [RoundResult, "findOne"],
    ]);
    try {
      Hackathon.findById = () => makeQuery({ _id: hackA, organizer: orgA, assignedJudges: [judgeA] });
      Team.findOne = () => makeQuery({ _id: teamA, hackathon: hackA, leader: studentA, members: [studentA] });
      Registration.findOne = (q) => makeQuery(String(q.student) === String(studentA) ? { team: teamA } : null);
      JudgeAssignment.exists = async () => false;
      ReviewRound.findOne = () => makeQuery({ _id: roundA, hackathon: hackA, roundNumber: 1, title: "R1" });
      RoundResult.findOne = () => makeQuery({
        version: 1,
        publishedAt: new Date(),
        statistics: { totalTeams: 1 },
        leaderboard: [{ team: teamA, rank: 1, displayRank: "#1", decision: "advance", totalScore: 88 }],
      });

      await assert.rejects(() => resultsService.getTeamResult(hackA, teamA, null), (e) => e.statusCode === 401);
      await assert.rejects(() => resultsService.getTeamResult(hackA, teamA, { _id: orgB, role: "organizer" }), (e) => e.statusCode === 403);
      await assert.rejects(() => resultsService.getTeamResult(hackA, teamA, { _id: judgeB, role: "judge" }), (e) => e.statusCode === 403);
      await assert.rejects(() => resultsService.getTeamResult(hackA, teamA, { _id: studentB, role: "student" }), (e) => e.statusCode === 403);

      const okOrg = await resultsService.getTeamResult(hackA, teamA, { _id: orgA, role: "organizer" });
      assert.strictEqual(okOrg.totalScore, 88);

      const req = { params: { hackathonId: hackA, teamId: teamA }, user: { _id: orgB, role: "organizer" } };
      const res = makeRes();
      let ctrlErr = null;
      await resultsController.getTeamResult(req, res, (e) => { ctrlErr = e; });
      assert.strictEqual(ctrlErr?.statusCode, 403);
    } finally {
      restoreOriginals(saved);
    }
  });

  await test("P0-3b: resultsService.getLatestResults rejects roundId from another hackathon & getStudentRoundResults queries confirmed-only disqualifications", async () => {
    const hackA = oid();
    const orgA = oid();
    const roundB = oid();
    const studentA = oid();
    const teamA = oid();

    let disqQuery = null;
    const saved = saveOriginals([
      [Hackathon, "findById"],
      [ReviewRound, "findOne"],
      [ReviewRound, "findById"],
      [ReviewRound, "find"],
      [Registration, "findOne"],
      [Team, "findById"],
      [Submission, "findOne"],
      [Disqualification, "findOne"],
      [RoundResult, "findOne"],
    ]);
    try {
      Hackathon.findById = () => makeQuery({ _id: hackA, organizer: orgA, title: "H1", assignedJudges: [] });
      ReviewRound.findOne = () => makeQuery(null);
      await assert.rejects(() => resultsService.getLatestResults(hackA, orgA, roundB), (e) => e.statusCode === 404);

      Registration.findOne = () => makeQuery({ team: teamA });
      Team.findById = () => makeQuery({ _id: teamA, teamName: "Alpha", teamNumber: 1, status: "active", currentQualifiedRound: 1, roundStatus: [] });
      ReviewRound.find = () => makeQuery([]);
      Submission.findOne = () => makeQuery(null);
      Disqualification.findOne = (q) => { disqQuery = q; return makeQuery(null); };
      RoundResult.findOne = () => makeQuery(null);
      await resultsService.getStudentRoundResults(hackA, studentA);
      assert.strictEqual(disqQuery.status, "confirmed", "Student endpoint must NEVER query pending_review disqualifications");
    } finally {
      restoreOriginals(saved);
    }
  });

  await test("P0-3c: getSubmissionAuditTrail blocks cross-hackathon organizer & unassigned judge", async () => {
    const hackA = oid();
    const orgA = oid();
    const orgB = oid();
    const judgeB = oid();
    const teamA = oid();
    const saved = saveOriginals([
      [Hackathon, "findById"],
      [Team, "findOne"],
      [JudgeAssignment, "exists"],
    ]);
    try {
      Hackathon.findById = () => makeQuery({ _id: hackA, organizer: orgA, assignedJudges: [] });
      Team.findOne = () => makeQuery({ _id: teamA, hackathon: hackA, leader: oid(), members: [] });
      JudgeAssignment.exists = async () => false;

      await assert.rejects(() => authService.getSubmissionAuditTrail(hackA, teamA, { _id: orgB, role: "organizer" }), (e) => e.statusCode === 403);
      await assert.rejects(() => authService.getSubmissionAuditTrail(hackA, teamA, { _id: judgeB, role: "judge" }), (e) => e.statusCode === 403);
    } finally {
      restoreOriginals(saved);
    }
  });

  await test("P0-3d: evaluationCenterService blocks cross-hackathon model deploy/benchmark/rollback & organizer global dataset approval", async () => {
    const hackA = oid();
    const hackB = oid();
    const orgA = oid();
    const mvB = oid();
    const sampleGlobal = oid();
    const saved = saveOriginals([
      [Hackathon, "findById"],
      [BenchmarkSample, "findById"],
      [ModelVersion, "findById"],
    ]);
    try {
      Hackathon.findById = () => makeQuery({ _id: hackA, organizer: orgA });
      BenchmarkSample.findById = () => makeQuery({ _id: sampleGlobal, hackathon: null });
      ModelVersion.findById = () => makeQuery({ _id: mvB, hackathon: hackB, latestBenchmarkRun: { passedThresholds: true } });

      await assert.rejects(
        () => evaluationCenterService.reviewDatasetSample(sampleGlobal, { _id: orgA, role: "organizer" }, { decision: "approved" }),
        (e) => e.statusCode === 403
      );
      await assert.rejects(
        () => evaluationCenterService.createModelVersion(hackA, { _id: orgA, role: "organizer" }, { modelVersion: "v9", isGlobal: true }),
        (e) => e.statusCode === 403
      );
      await assert.rejects(
        () => evaluationCenterService.runBlindBenchmarkForModel(mvB, hackA, { _id: orgA, role: "organizer" }),
        (e) => e.statusCode === 403
      );
      await assert.rejects(
        () => evaluationCenterService.deployModelVersion(mvB, hackA, { _id: orgA, role: "organizer" }),
        (e) => e.statusCode === 403
      );
      await assert.rejects(
        () => evaluationCenterService.rollbackModelVersion(mvB, hackA, { _id: orgA, role: "organizer" }),
        (e) => e.statusCode === 403
      );
    } finally {
      restoreOriginals(saved);
    }
  });

  // ── P0 Task 5: Render URL & Secret Contracts ──────────────────────────
  await test("P0-5: normalizeServiceUrl prepends schemes cleanly & render.yaml shares secrets without bare-tier claims", () => {
    assert.strictEqual(normalizeServiceUrl("hackhub-python-ai-service.onrender.com"), "https://hackhub-python-ai-service.onrender.com");
    assert.strictEqual(normalizeServiceUrl("hackhub-worker.onrender.com/"), "https://hackhub-worker.onrender.com");
    assert.strictEqual(normalizeServiceUrl("127.0.0.1:8000"), "http://127.0.0.1:8000");
    assert.strictEqual(normalizeServiceUrl("hackhub-worker:5050"), "http://hackhub-worker:5050");
    assert.strictEqual(normalizeServiceUrl("https://custom.example/api/"), "https://custom.example/api");
    assert.strictEqual(normalizeServiceUrl(""), "");

    const renderYaml = fs.readFileSync(path.resolve(__dirname, "../../../render.yaml"), "utf8");
    assert.ok(renderYaml.includes("envVarKey: EXECUTION_WORKER_SECRET"), "Backend must share EXECUTION_WORKER_SECRET via envVarKey");
    assert.ok(renderYaml.includes("envVarKey: SERVICE_API_KEY"), "Backend must share Python SERVICE_API_KEY via envVarKey");
    assert.ok(renderYaml.includes("value: unavailable"), "Render free-tier worker must remain fail-closed");
    assert.ok(renderYaml.includes('value: "false"'), "CONTAINER_ISOLATION_VERIFIED must remain false on free tier");
  });

  // ── P0 Task 6: Private GitHub Token Object Unwrapping ─────────────────
  await test("P0-6: githubController unwraps { userId, token } objects and never sends [object Object]", async () => {
    const seenTokens = [];
    const saved = saveOriginals([
      [githubOAuthService, "resolveActorGithubToken"],
      [githubService, "analyzeRepository"],
      [Team, "findOne"],
    ]);
    try {
      const uid = oid();
      Team.findOne = () => makeQuery({ _id: oid(), leader: { _id: uid, githubId: "1001", githubUsername: "lead", githubVerified: true }, members: [] });
      githubOAuthService.resolveActorGithubToken = async () => ({ userId: String(uid), githubId: "1001", token: "gho_realTokenString12345", scopes: ["repo"] });
      githubService.analyzeRepository = async (_url, opts) => {
        seenTokens.push(opts.authToken);
        return { valid: true, owner: "org", repo: "private-app" };
      };
      const req = { body: { githubUrl: "https://github.com/org/private-app", hackathonId: String(oid()) }, user: { _id: uid, role: "student" } };
      const res = makeRes();
      await githubController.validateRepository(req, res);
      assert.strictEqual(res.statusCode, 200);
      assert.deepStrictEqual(seenTokens, ["gho_realTokenString12345"]);
      assert.ok(!String(seenTokens[0]).includes("[object Object]"));
    } finally {
      restoreOriginals(saved);
    }
  });

  // ── P0 Task 7: Qualification Integrity ────────────────────────────────
  await test("P0-7a: rankingAdvancementService honors holdTeamIds and never coerces null AI score to 0", async () => {
    const hackId = oid();
    const roundId = oid();
    const orgId = oid();
    const tScoredPass = { _id: oid(), teamName: "PassTeam", status: "active", currentQualifiedRound: 1, roundStatus: [], save: async () => {} };
    const tNullScore = { _id: oid(), teamName: "NullTeam", status: "active", currentQualifiedRound: 1, roundStatus: [], save: async () => {} };
    const tFailedEval = { _id: oid(), teamName: "FailedTeam", status: "active", currentQualifiedRound: 1, roundStatus: [], save: async () => {} };
    const subUpdates = [];

    const saved = saveOriginals([
      [Hackathon, "findById"],
      [ReviewRound, "findOne"],
      [ReviewRound, "findById"],
      [Team, "find"],
      [AIReport, "findOne"],
      [EvaluationScore, "find"],
      [Judgment, "findOne"],
      [Submission, "findOneAndUpdate"],
      [QualificationRule, "findOneAndUpdate"],
      [AuditLog, "create"],
      [roundLifecycleService, "markRoundQualificationCompleted"],
    ]);
    try {
      Hackathon.findById = () => makeQuery({ _id: hackId, organizer: orgId });
      ReviewRound.findOne = () => makeQuery({ _id: roundId, hackathon: hackId, roundNumber: 2, evaluatorType: "ai" });
      Team.find = () => makeQuery([tScoredPass, tNullScore, tFailedEval]);
      AIReport.findOne = (q) => {
        if (String(q.team) === String(tScoredPass._id)) return makeQuery({ status: "completed", totalScore: 82, evaluationCompleteness: "full" });
        if (String(q.team) === String(tNullScore._id)) return makeQuery({ status: "partial", totalScore: null, evaluationCompleteness: "insufficient_evidence" });
        return makeQuery({ status: "failed", totalScore: null, evaluationCompleteness: "insufficient_evidence" });
      };
      EvaluationScore.find = () => makeQuery([]);
      Judgment.findOne = () => makeQuery(null);
      Submission.findOneAndUpdate = async (filter, update) => { subUpdates.push({ team: String(filter.team), set: update.$set }); };
      QualificationRule.findOneAndUpdate = async () => ({});
      AuditLog.create = async () => ({});
      roundLifecycleService.markRoundQualificationCompleted = async () => ({});

      const res = await rankingAdvancementService.finalizeRoundQualification(hackId, roundId, orgId, {
        ruleType: "minimum_score",
        minimumScore: 60,
      });

      assert.strictEqual(res.qualifiedCount, 1);
      assert.strictEqual(res.eliminatedCount, 0);
      assert.strictEqual(res.holdCount, 2);
      assert.strictEqual(tNullScore.roundStatus[0].status, "pending");
      assert.strictEqual(tNullScore.roundStatus[0].score, null);
      assert.strictEqual(tFailedEval.roundStatus[0].status, "pending");
      const nullSub = subUpdates.find((u) => u.team === String(tNullScore._id));
      assert.strictEqual(nullSub.set.organizerDecision, "hold");
      assert.strictEqual(nullSub.set["roundSubmissions.$[elem].qualificationStatus"], "hold");

      // Also verify ruleType: "manual" keeps teams on hold rather than eliminating
      const manualRes = await rankingAdvancementService.finalizeRoundQualification(hackId, roundId, orgId, {
        ruleType: "manual",
      });
      assert.strictEqual(manualRes.eliminatedCount, 0);
      assert.strictEqual(manualRes.holdCount, 3);
    } finally {
      restoreOriginals(saved);
    }
  });

  await test("P0-7b: qualificationEngine ranks partial Round 2 reports consistently & keeps insufficient_evidence/failed un-eliminated", async () => {
    const hackId = oid();
    const roundId = oid();
    const orgId = oid();
    const tFull = { _id: oid(), teamName: "FullTeam", teamNumber: 1, status: "active", currentQualifiedRound: 2, leader: oid() };
    const tPartial = { _id: oid(), teamName: "PartialTeam", teamNumber: 2, status: "active", currentQualifiedRound: 2, leader: oid() };
    const tInsuff = { _id: oid(), teamName: "InsuffTeam", teamNumber: 3, status: "active", currentQualifiedRound: 2, leader: oid() };
    const tFailed = { _id: oid(), teamName: "FailedTeam", teamNumber: 4, status: "active", currentQualifiedRound: 2, leader: oid() };

    const saved = saveOriginals([
      [Hackathon, "findById"],
      [ReviewRound, "findOne"],
      [ReviewRound, "findById"],
      [QualificationRule, "findOne"],
      [QualificationRule, "create"],
      [Team, "find"],
      [Submission, "find"],
      [Registration, "find"],
      [AIReport, "find"],
      [EvaluationScore, "find"],
      [EvaluationException, "find"],
      [Disqualification, "find"],
      [QualificationPreview, "findOne"],
      [QualificationPreview, "create"],
      [QualificationPreview, "findOneAndUpdate"],
      [QualificationPreview, "updateMany"],
      [User, "findById"],
      [AuditLog, "create"],
    ]);
    try {
      Hackathon.findById = () => makeQuery({ _id: hackId, organizer: orgId });
      ReviewRound.findOne = () => makeQuery({ _id: roundId, hackathon: hackId, roundNumber: 2, evaluationCriteria: [] });
      ReviewRound.findById = () => makeQuery(null);
      QualificationRule.findOne = () => makeQuery({
        method: "minimum_score",
        minScore: 70,
        pendingHandling: "mark_not_qualified", // Even with aggressive pendingHandling, insufficient_evidence & failed stay un-eliminated!
        eligibilityRules: {},
      });
      Team.find = () => makeQuery([tFull, tPartial, tInsuff, tFailed]);
      Submission.find = () => makeQuery([tFull, tPartial, tInsuff, tFailed].map((t) => ({
        _id: oid(),
        team: t._id,
        roundNumber: 2,
        status: "submitted",
        roundSubmissions: [{ roundNumber: 2, status: "submitted", title: t.teamName }],
      })));
      Registration.find = () => makeQuery([]);
      AIReport.find = () => makeQuery([
        { _id: oid(), team: tFull._id, status: "completed", totalScore: 80, evaluationCompleteness: "full", criterionScores: [] },
        {
          _id: oid(),
          team: tPartial._id,
          status: "partial",
          totalScore: 52,
          evaluationCompleteness: "partial_unverified_execution",
          criterionScores: [{ key: "code_quality", score: 52, maxScore: 65, verified: true }], // normalized = 80.0
        },
        { _id: oid(), team: tInsuff._id, status: "partial", totalScore: null, evaluationCompleteness: "insufficient_evidence", criterionScores: [] },
        { _id: oid(), team: tFailed._id, status: "failed", totalScore: null, evaluationCompleteness: "insufficient_evidence", criterionScores: [] },
      ]);
      EvaluationScore.find = () => makeQuery([]);
      EvaluationException.find = () => makeQuery([]);
      Disqualification.find = () => makeQuery([]);
      QualificationPreview.findOne = () => makeQuery(null);
      QualificationPreview.create = async (doc) => doc;
      QualificationPreview.findOneAndUpdate = async (_f, u) => u.$set || u;
      QualificationPreview.updateMany = async () => ({});
      AuditLog.create = async () => ({});

      const preview = await qualificationEngine.generateQualificationPreview(hackId, roundId, orgId);
      const byTeam = new Map(preview.entries.map((e) => [e.teamName, e]));

      assert.strictEqual(byTeam.get("FullTeam").qualificationStatus, "qualified");
      assert.strictEqual(byTeam.get("PartialTeam").qualificationStatus, "qualified", "Partial 52/65 (80%) must be ranked & qualified!");
      assert.strictEqual(byTeam.get("PartialTeam").overallScore, 80);
      assert.strictEqual(byTeam.get("InsuffTeam").qualificationStatus, "pending_evaluation", "Insufficient evidence must NOT be eliminated!");
      assert.strictEqual(byTeam.get("FailedTeam").qualificationStatus, "failed_evaluation", "Failed evaluation must stay distinct!");
      assert.strictEqual(preview.statistics.notQualifiedTeams, 0);
    } finally {
      restoreOriginals(saved);
    }
  });

  // ── P2-Fix2: qualificationEngine distinguishes Round 1 partial_extraction from Round 2 partial_unverified_execution ──
  await test("P2-Fix2: qualificationEngine preserves weighted Round 1 partial_extraction score while keeping Round 2 normalization", async () => {
    const saved = saveOriginals([
      [Hackathon, "findById"],
      [ReviewRound, "findOne"],
      [ReviewRound, "findById"],
      [QualificationRule, "findOne"],
      [QualificationRule, "create"],
      [Team, "find"],
      [Submission, "find"],
      [Registration, "find"],
      [AIReport, "find"],
      [EvaluationScore, "find"],
      [EvaluationException, "find"],
      [Disqualification, "find"],
      [QualificationPreview, "findOne"],
      [QualificationPreview, "create"],
      [QualificationPreview, "findOneAndUpdate"],
      [QualificationPreview, "updateMany"],
      [User, "findById"],
      [AuditLog, "create"],
    ]);
    try {
      const hackId = oid();
      const roundId = oid();
      const orgId = oid();

      const tPartialR1 = { _id: oid(), teamName: "PartialR1Team", teamNumber: 1 };
      const tCompleteR1 = { _id: oid(), teamName: "CompletedR1Team", teamNumber: 2 };
      const tInsuff = { _id: oid(), teamName: "InsufficientTeam", teamNumber: 3 };
      const tPartialR2 = { _id: oid(), teamName: "PartialR2Team", teamNumber: 4, currentQualifiedRound: 2 };

      Hackathon.findById = () => makeQuery({ _id: hackId, organizer: orgId });
      ReviewRound.findOne = async () => ({
        _id: roundId,
        hackathon: hackId,
        roundNumber: 1,
        roundType: "preliminary",
        title: "Round 1",
        scoringScale: 10,
        evaluationCriteria: [],
      });
      QualificationRule.findOne = () => makeQuery({
        method: "top_n",
        topN: 2,
        tieBreakingPolicy: "higher_confidence",
        eligibilityRules: { requireSubmission: true, requireSubmittedStatus: true },
        pendingHandling: "keep_pending",
      });
      Team.find = () => makeQuery([tPartialR1, tCompleteR1, tInsuff]);
      Submission.find = () => makeQuery([tPartialR1, tCompleteR1, tInsuff].map((t) => ({
        _id: oid(),
        team: t._id,
        status: "submitted",
        roundSubmissions: [{ roundNumber: 1, status: "submitted", title: t.teamName }],
      })));
      Registration.find = () => makeQuery([]);
      AIReport.find = () => makeQuery([
        {
          _id: oid(),
          team: tPartialR1._id,
          status: "partial",
          totalScore: 76,
          overallConfidence: 0.65,
          evaluationCompleteness: "partial_extraction",
          // Deliberately unequal weighted vs /10 maxScore values: naive sum (8+6)/(10+10)=70 would drop below 72!
          criterionScores: [
            { key: "c1", score: 8, maxScore: 10, verified: true },
            { key: "c2", score: 6, maxScore: 10, verified: true },
          ],
        },
        {
          _id: oid(),
          team: tCompleteR1._id,
          status: "completed",
          totalScore: 72,
          overallConfidence: 0.85,
          evaluationCompleteness: "full",
          criterionScores: [{ key: "c1", score: 72, maxScore: 100, verified: true }],
        },
        {
          _id: oid(),
          team: tInsuff._id,
          status: "partial",
          totalScore: null,
          evaluationCompleteness: "insufficient_evidence",
          criterionScores: [],
        },
      ]);
      EvaluationScore.find = () => makeQuery([]);
      EvaluationException.find = () => makeQuery([]);
      Disqualification.find = () => makeQuery([]);
      QualificationPreview.findOne = () => makeQuery(null);
      QualificationPreview.create = async (doc) => doc;
      QualificationPreview.findOneAndUpdate = async (_f, u) => u.$set || u;
      QualificationPreview.updateMany = async () => ({});
      AuditLog.create = async () => ({});

      const r1Preview = await qualificationEngine.generateQualificationPreview(hackId, roundId, orgId);
      const r1Map = new Map(r1Preview.entries.map((e) => [e.teamName, e]));

      assert.strictEqual(r1Map.get("PartialR1Team").overallScore, 76, "Round 1 partial_extraction score must remain 76 (never renormalized to 70)");
      assert.strictEqual(r1Map.get("PartialR1Team").rank, 1, "Team with preserved score 76 must rank #1 above completed score 72");
      assert.strictEqual(r1Map.get("PartialR1Team").qualificationStatus, "qualified");
      assert.strictEqual(r1Map.get("CompletedR1Team").overallScore, 72);
      assert.strictEqual(r1Map.get("CompletedR1Team").rank, 2);
      assert.strictEqual(r1Map.get("CompletedR1Team").qualificationStatus, "qualified");
      assert.strictEqual(r1Map.get("InsufficientTeam").overallScore, null);
      assert.strictEqual(r1Map.get("InsufficientTeam").qualificationStatus, "pending_evaluation");

      // Now verify Round 2 partial_unverified_execution still re-normalizes across verified criteria
      ReviewRound.findOne = async () => ({
        _id: roundId,
        hackathon: hackId,
        roundNumber: 2,
        roundType: "technical",
        title: "Round 2",
        scoringScale: 10,
        evaluationCriteria: [],
      });
      Team.find = () => makeQuery([tPartialR2]);
      Submission.find = () => makeQuery([
        {
          _id: oid(),
          team: tPartialR2._id,
          status: "submitted",
          roundSubmissions: [{ roundNumber: 2, status: "submitted", title: tPartialR2.teamName }],
        },
      ]);
      AIReport.find = () => makeQuery([
        {
          _id: oid(),
          team: tPartialR2._id,
          status: "partial",
          totalScore: 52,
          overallConfidence: 0.72,
          evaluationCompleteness: "partial_unverified_execution",
          criterionScores: [
            { key: "code_quality", score: 52, maxScore: 65, verified: true },
            { key: "runtime_tests", score: null, maxScore: 35, verified: false },
          ],
        },
      ]);
      const r2Preview = await qualificationEngine.generateQualificationPreview(hackId, roundId, orgId);
      const r2Map = new Map(r2Preview.entries.map((e) => [e.teamName, e]));
      assert.strictEqual(r2Map.get("PartialR2Team").overallScore, 80, "Round 2 partial_unverified_execution 52/65 must normalize to 80");
      assert.strictEqual(r2Map.get("PartialR2Team").qualificationStatus, "qualified");
    } finally {
      restoreOriginals(saved);
    }
  });

  console.log(`\nRESULTS: ${passed} passed, ${failed} failed out of ${passed + failed}`);
  if (failed > 0) process.exit(1);
}

runAll();
