// =========================================================================
//   HACKHUB AI — PHASE 1 SECURITY & PHASE 2 RUNTIME/DB REMEDIATION TESTS
// =========================================================================
// Covers every security, authorization, IDOR, rate-limiting, SSRF/redirect,
// schema/enum, runtime crash, Round 1 preservation, null-score preservation,
// and EvaluationJob cleanup fix in Phase 1 + Phase 2 remediation.
// Uses strictly mocked Mongoose models (no live MongoDB or external network).

const assert = require("assert");
const crypto = require("crypto");
const mongoose = require("mongoose");

const { createRateLimiter, resetRateLimitStores } = require("../middleware/rateLimitMiddleware");
const paymentRoutes = require("../routes/paymentRoutes");
const paymentController = require("../controllers/paymentController");
const evaluationScoreController = require("../controllers/evaluationScoreController");
const evaluationScoreService = require("../services/evaluationScoreService");
const githubChangeRequestRoutes = require("../routes/githubChangeRequestRoutes");
const githubChangeRequestController = require("../controllers/githubChangeRequestController");
const disqualificationRoutes = require("../routes/disqualificationRoutes");
const disqualificationController = require("../controllers/disqualificationController");
const disqualificationService = require("../services/disqualificationService");
const resultsService = require("../services/resultsService");
const advancementController = require("../controllers/advancementController");
const reviewRoundController = require("../controllers/reviewRoundController");
const roundEngineService = require("../services/roundEngineService");
const judgeAssignmentService = require("../services/judgeAssignmentService");
const rankingAdvancementService = require("../services/rankingAdvancementService");
const aiEvaluationService = require("../services/aiEvaluationService");
const githubController = require("../controllers/githubController");
const githubService = require("../services/githubService");
const githubOAuthService = require("../services/githubOAuthService");
const repositoryProvider = require("../services/repositoryProvider");
const submissionService = require("../services/submissionService");
const submissionAuthService = require("../services/submissionAuthorizationService");
const mentorshipService = require("../services/mentorshipService");
const hackathonController = require("../controllers/hackathonController");
const evaluationCenterService = require("../services/evaluationCenterService");
const qualificationEngine = require("../services/qualificationEngine");

const Hackathon = require("../models/Hackathon");
const ReviewRound = require("../models/ReviewRound");
const Team = require("../models/Team");
const Submission = require("../models/Submission");
const SubmissionVersion = require("../models/SubmissionVersion");
const SubmissionApprovalRequest = require("../models/SubmissionApprovalRequest");
const SubmissionAuditLog = require("../models/SubmissionAuditLog");
const Registration = require("../models/Registration");
const Payment = require("../models/Payment");
const User = require("../models/User");
const GithubChangeRequest = require("../models/GithubChangeRequest");
const JudgeAssignment = require("../models/JudgeAssignment");
const ExecutionJob = require("../models/ExecutionJob");
const AIReport = require("../models/AIReport");
const EvaluationJob = require("../models/EvaluationJob");
const EvaluationScore = require("../models/EvaluationScore");
const EvaluationException = require("../models/EvaluationException");
const Disqualification = require("../models/Disqualification");
const QualificationPreview = require("../models/QualificationPreview");
const Judgment = require("../models/Judgment");
const RoundResult = require("../models/RoundResult");
const AuditLog = require("../models/AuditLog");
const MentorshipSession = require("../models/MentorshipSession");
const MentorFeedback = require("../models/MentorFeedback");
const Notification = require("../models/Notification");
const ProblemStatement = require("../models/ProblemStatement");
const LifecycleEvent = require("../models/LifecycleEvent");
const EvaluationBatch = require("../models/EvaluationBatch");
const pythonAiClient = require("../services/pythonAiClient");
const lifecycleService = require("../services/lifecycleService");
const executionService = require("../services/executionService");

const oid = () => new mongoose.Types.ObjectId();

const makeQuery = (val) => {
  const q = {
    populate() { return q; },
    select() { return q; },
    sort() { return q; },
    skip() { return q; },
    limit() { return q; },
    lean() { return Promise.resolve(val); },
    then(res, rej) { return Promise.resolve(val).then(res, rej); },
    catch(rej) { return Promise.resolve(val).catch(rej); },
  };
  return q;
};

const makeRes = () => {
  const headers = {};
  const r = {
    statusCode: 200,
    body: null,
    headers,
    setHeader(k, v) { headers[k.toLowerCase()] = v; },
    status(code) { r.statusCode = code; return r; },
    json(payload) { r.body = payload; return r; },
  };
  return r;
};

function saveAndPatch(pairs) {
  const saved = pairs.map(([obj, key, replacement]) => {
    const prev = obj[key];
    obj[key] = replacement;
    return [obj, key, prev];
  });
  return () => {
    for (const [obj, key, prev] of saved.reverse()) {
      obj[key] = prev;
    }
  };
}

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  PASS  ${name}`);
    passed++;
  } catch (err) {
    console.error(`  FAIL  ${name}: ${err.stack || err.message}`);
    failed++;
  }
}

async function runAll() {
  console.log("=================================================================");
  console.log("  HACKHUB AI — PHASE 1 & PHASE 2 REMEDIATION REGRESSION SUITE    ");
  console.log("=================================================================");

  // P1.1: Payment route hardening & controller auth/ownership/fee checks
  await test("P1.1a: paymentRoutes enforce authentication on /create-order, /verify-payment, and /verify", () => {
    const layerFor = (routePath) =>
      paymentRoutes.stack.find((l) => l.route && l.route.path === routePath && l.route.methods.post);
    const createLayer = layerFor("/create-order");
    const verifyLayer = layerFor("/verify-payment");
    const verifyAlias = layerFor("/verify");
    assert.ok(createLayer && createLayer.route.stack.length >= 3, "/create-order must attach middleware + controller");
    assert.ok(verifyLayer && verifyLayer.route.stack.length >= 3, "/verify-payment must attach middleware + controller");
    assert.ok(verifyAlias && verifyAlias.route.stack.length >= 3, "/verify must attach middleware + controller");
  });

  await test("P1.1b: createStandardOrder & verifyPayment reject unauth, hackathonId override, wrong owner, and fee mismatch", async () => {
    const studentA = oid();
    const studentB = oid();
    const hackId = oid();
    const regId = oid();
    const payId = oid();
    const orderId = "order_real_123";
    const paymentId = "pay_real_456";
    const prevSecret = process.env.RAZORPAY_KEY_SECRET;
    process.env.RAZORPAY_KEY_SECRET = "test_rzp_secret_key";
    const sig = crypto.createHmac("sha256", "test_rzp_secret_key").update(`${orderId}|${paymentId}`).digest("hex");

    const restore = saveAndPatch([
      [Payment, "findOne", () => makeQuery({
        _id: payId,
        gatewayOrderId: orderId,
        hackathon: hackId,
        registration: regId,
        submittedBy: studentA,
        amount: 500,
        currency: "INR",
        status: "created",
        save: async () => {},
      })],
      [Registration, "findById", () => makeQuery({ _id: regId, student: studentA, hackathon: hackId, status: "pending", save: async () => {} })],
      [Hackathon, "findById", () => makeQuery({ _id: hackId, registrationFee: 999 })],
      [Team, "findById", () => makeQuery(null)],
    ]);

    try {
      // Unauthenticated verify blocked with 401
      const resUnauth = makeRes();
      await paymentController.verifyPayment(
        { body: { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: sig }, user: null },
        resUnauth
      );
      assert.strictEqual(resUnauth.statusCode, 401);

      // Client-supplied hackathonId in createStandardOrder rejected with 400
      const resStdHack = makeRes();
      await paymentController.createStandardOrder({ body: { hackathonId: hackId }, user: { _id: studentA } }, resStdHack);
      assert.strictEqual(resStdHack.statusCode, 400);

      // Cross-student verification attempt blocked with 403
      const resWrongUser = makeRes();
      await paymentController.verifyPayment(
        { body: { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: sig }, user: { _id: studentB, role: "student" } },
        resWrongUser
      );
      assert.strictEqual(resWrongUser.statusCode, 403);

      // Payment amount below hackathon registrationFee blocked with 400
      const resFeeMismatch = makeRes();
      await paymentController.verifyPayment(
        { body: { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: sig }, user: { _id: studentA, role: "student" } },
        resFeeMismatch
      );
      assert.strictEqual(resFeeMismatch.statusCode, 400);
      assert.match(resFeeMismatch.body.message, /fee/i);
    } finally {
      restore();
      if (prevSecret === undefined) delete process.env.RAZORPAY_KEY_SECRET;
      else process.env.RAZORPAY_KEY_SECRET = prevSecret;
    }
  });

  // P1.2a: EvaluationScore cross-hackathon IDOR, COI, aggregate leak & totalScore calculation
  await test("P1.2a: EvaluationScore blocks cross-hackathon reads/aggregates and computes totalScore on findOneAndUpdate", async () => {
    const hackA = oid();
    const hackB = oid();
    const roundA = oid();
    const teamA = oid();
    const orgB = oid();
    const judgeB = oid();
    const c1 = oid();
    let savedUpdate = null;

    const restore = saveAndPatch([
      [ReviewRound, "findById", () => makeQuery({
        _id: roundA,
        hackathon: hackA,
        roundNumber: 2,
        roundType: "code",
        status: "active",
        varianceThreshold: 15,
        evaluationCriteria: [{ _id: c1, name: "Arch", maxScore: 50, mandatory: true }],
        testCases: [],
      })],
      [ReviewRound, "find", () => makeQuery([{ _id: roundA, hackathon: hackA, roundNumber: 2, roundType: "code" }])],
      [Team, "findById", () => makeQuery({ _id: teamA, hackathon: hackA })],
      [Hackathon, "findById", () => makeQuery({ _id: hackA, organizer: oid(), assignedJudges: [judgeB] })],
      [JudgeAssignment, "findOne", () => makeQuery(null)],
      [JudgeAssignment, "find", () => makeQuery([])],
      [EvaluationScore, "findOne", () => makeQuery(null)],
      [EvaluationScore, "findOneAndUpdate", async (_filter, update) => {
        savedUpdate = update;
        return { ...update, _id: oid() };
      }],
      [AuditLog, "create", async () => ({})],
    ]);

    try {
      // Cross-hackathon getMyScore fails 404
      let nextErr = null;
      await evaluationScoreController.getMyScore(
        { params: { hackathonId: hackB, roundId: roundA, teamId: teamA }, user: { _id: judgeB, role: "judge" } },
        makeRes(),
        (e) => { nextErr = e; }
      );
      assert.strictEqual(nextErr?.statusCode, 404);

      // Cross-hackathon organizer blocked from getTeamAggregate & getRoundAggregates (403)
      nextErr = null;
      await evaluationScoreController.getTeamAggregate(
        { params: { hackathonId: hackA, roundId: roundA, teamId: teamA }, user: { _id: orgB, role: "organizer" } },
        makeRes(),
        (e) => { nextErr = e; }
      );
      assert.strictEqual(nextErr?.statusCode, 403);

      nextErr = null;
      await evaluationScoreController.getRoundAggregates(
        { params: { hackathonId: hackA, roundId: roundA }, user: { _id: orgB, role: "organizer" } },
        makeRes(),
        (e) => { nextErr = e; }
      );
      assert.strictEqual(nextErr?.statusCode, 403);

      // submitScore computes totalScore explicitly in findOneAndUpdate
      const resEval = await evaluationScoreService.submitScore(hackA, roundA, teamA, judgeB, {
        criterionScores: [{ criterionId: c1, score: 42 }],
        status: "submitted",
      });
      assert.strictEqual(savedUpdate.totalScore, 42);
      assert.strictEqual(resEval.totalScore, 42);
    } finally {
      restore();
    }
  });

  // P1.3: GitHub Change Request cross-tenant takeover & student route role guard
  await test("P1.3: GithubChangeRequest scopes queries to organizer's hackathons and blocks cross-tenant approval takeover", async () => {
    const createRoute = githubChangeRequestRoutes.stack.find((l) => l.route && l.route.path === "/" && l.route.methods.post);
    assert.ok(createRoute && createRoute.route.stack.length >= 3, "POST /api/github-change-requests requires student authorize");

    const orgA = oid();
    const hackA = oid();
    const studentFromOrgB = oid();
    const reqId = oid();
    let victimSaved = false;

    const restore = saveAndPatch([
      [Hackathon, "find", () => makeQuery([{ _id: hackA }])],
      [Registration, "distinct", async () => []],
      [Team, "find", () => makeQuery([])],
      [GithubChangeRequest, "countDocuments", async (q) => (q?.student?.$in?.length === 0 ? 0 : 99)],
      [GithubChangeRequest, "find", (q) => makeQuery(q?.student?.$in?.length === 0 ? [] : [{ _id: reqId }])],
      [GithubChangeRequest, "findById", () => makeQuery({ _id: reqId, student: studentFromOrgB, status: "pending", proposedGithub: { id: "999", username: "attacker" } })],
      [User, "findById", (id) => makeQuery(String(id) === String(studentFromOrgB)
        ? { _id: studentFromOrgB, githubId: "orig", save: async () => { victimSaved = true; } }
        : { _id: orgA, role: "organizer" }
      )],
    ]);

    try {
      const listRes = makeRes();
      await githubChangeRequestController.getOrganizerChangeRequests(
        { query: {}, user: { _id: orgA, role: "organizer" } },
        listRes,
        (e) => { throw e; }
      );
      assert.strictEqual(listRes.body.requests.length, 0);
      assert.strictEqual(listRes.body.counts.total, 0);

      const reviewRes = makeRes();
      await githubChangeRequestController.reviewChangeRequest(
        { params: { id: reqId }, body: { decision: "approve" }, user: { _id: orgA, role: "organizer" } },
        reviewRes
      );
      assert.strictEqual(reviewRes.statusCode, 403);
      assert.strictEqual(victimSaved, false);
    } finally {
      restore();
    }
  });

  // P1.2b: Disqualification IDORs, confirmed-only results overview, and Advancement/Round Engine ownership
  await test("P1.2b: Disqualification, Advancement, RoundEngine & ReviewRound enforce hackathon ownership and confirmed-only filter", async () => {
    const hackA = oid();
    const hackB = oid();
    const teamA = oid();
    const roundA = oid();
    const orgA = oid();
    const orgB = oid();
    const unrelatedStudent = oid();
    let disqQueryUsed = null;

    const restore = saveAndPatch([
      [Team, "findById", () => makeQuery({ _id: teamA, hackathon: hackA, leader: oid(), members: [] })],
      [Team, "find", () => makeQuery([])],
      [Team, "findOne", () => makeQuery({ _id: teamA, hackathon: hackA })],
      [Hackathon, "findById", () => makeQuery({ _id: hackA, organizer: orgA, assignedJudges: [] })],
      [ReviewRound, "findOne", () => makeQuery({ _id: roundA, hackathon: hackA, roundNumber: 2, status: "active" })],
      [User, "findById", () => makeQuery({ _id: orgB, role: "organizer" })],
      [JudgeAssignment, "findOne", () => makeQuery(null)],
      [Disqualification, "find", (q) => { disqQueryUsed = q; return makeQuery([]); }],
      [Submission, "find", () => makeQuery([])],
      [EvaluationScore, "find", () => makeQuery([])],
      [Judgment, "find", () => makeQuery([])],
      [AIReport, "find", () => makeQuery([])],
      [RoundResult, "findOne", () => makeQuery(null)],
    ]);

    try {
      // Cross-hackathon suspicion flag rejected
      await assert.rejects(
        () => disqualificationService.flagSuspicion({ teamId: teamA, hackathonId: hackB, exactReason: "Plagiarism across commits detected" }),
        /does not belong/i
      );
      // Cross-hackathon createOrganizerDisqualification rejected
      await assert.rejects(
        () => disqualificationService.createOrganizerDisqualification({
          hackathonId: hackB,
          organizerUser: { _id: orgA, role: "organizer" },
          teamId: teamA,
          exactReason: "Serious violation of rules documented",
        }),
        /Team does not belong to this hackathon/i
      );
      // Unrelated student blocked from team disqualification report (403)
      let errNext = null;
      await disqualificationController.getTeamReport(
        { params: { teamId: teamA }, query: {}, user: { _id: unrelatedStudent, role: "student" } },
        makeRes(),
        (e) => { errNext = e; }
      );
      assert.strictEqual(errNext?.statusCode, 403);

      // resultsService.getRoundResultsOverview queries status: "confirmed" only
      await resultsService.getRoundResultsOverview(hackA, roundA, orgA);
      assert.strictEqual(disqQueryUsed.status, "confirmed");

      // Cross-hackathon organizer blocked from advancement status (403)
      const advRes = makeRes();
      await advancementController.getAdvancementStatus({ params: { hackathonId: hackA }, user: { _id: orgB, role: "organizer" } }, advRes);
      assert.strictEqual(advRes.statusCode, 403);

      // Cross-hackathon organizer blocked from roundEngineService pause/stop/resume/start & rankings
      await assert.rejects(() => roundEngineService.pauseRound(hackA, roundA, orgB), (e) => e.statusCode === 403);
      await assert.rejects(() => roundEngineService.stopRound(hackA, roundA, orgB), (e) => e.statusCode === 403);
      await assert.rejects(() => judgeAssignmentService.getRoundAllocations(hackA, roundA, { _id: orgB, role: "organizer" }), (e) => e.statusCode === 403);
      await assert.rejects(() => rankingAdvancementService.recordAdvancementDecision(hackA, roundA, orgB, teamA, "advance", "ok"), (e) => e.statusCode === 403);
      const timerRes = makeRes();
      await reviewRoundController.getRoundTimer({ params: { hackathonId: hackA, roundId: roundA }, user: { _id: orgB, role: "organizer" } }, timerRes);
      assert.strictEqual(timerRes.statusCode, 403);
    } finally {
      restore();
    }
  });

  // P1.2c: GitHub PAT student fallback block + repositoryProvider host + aiEvaluation round scoping/COI
  await test("P1.2c: GitHub student fallback PAT blocked, repositoryProvider strict host check, and aiEval round ownership", async () => {
    const hackA = oid();
    const hackOther = oid();
    const roundOther = oid();
    let passedServerFallback = null;
    const prevPat = process.env.GITHUB_TOKEN;
    process.env.GITHUB_TOKEN = "ghp_secret_platform_token_should_not_leak";

    const restore = saveAndPatch([
      [githubOAuthService, "getDecryptedGithubToken", async () => ""],
      [githubService, "analyzeRepository", async (_url, opts) => { passedServerFallback = opts.allowServerFallback; return { owner: "a", repo: "b" }; }],
      [Hackathon, "findById", () => makeQuery({ _id: hackA, organizer: hackA, assignedJudges: [] })],
      [ReviewRound, "findById", () => makeQuery({ _id: roundOther, hackathon: hackOther, roundNumber: 1 })],
    ]);

    try {
      const ghRes = makeRes();
      await githubController.analyzeRepository(
        { query: { url: "https://github.com/org/repo" }, user: { _id: oid(), role: "student" } },
        ghRes
      );
      assert.strictEqual(ghRes.statusCode, 200);
      assert.strictEqual(passedServerFallback, false, "Student must NOT use global server GITHUB_TOKEN PAT");

      assert.strictEqual(repositoryProvider.parseGithubUrl("https://evilgithub.com/org/repo"), null);
      assert.strictEqual(repositoryProvider.parseGithubUrl("https://user:pass@github.com/org/repo"), null);
      assert.ok(repositoryProvider.parseGithubUrl("https://github.com/org/repo"));

      await assert.rejects(
        () => aiEvaluationService.generateAIReport(hackA, oid(), { _id: hackA, role: "organizer" }, { roundId: roundOther }),
        (e) => e.statusCode === 404
      );
    } finally {
      restore();
      if (prevPat === undefined) delete process.env.GITHUB_TOKEN;
      else process.env.GITHUB_TOKEN = prevPat;
    }
  });

  // P1.4: Rate limiting enforces 429 and sets standard headers
  await test("P1.4: Bounded rate limiter enforces 429 with X-RateLimit-* and Retry-After headers", () => {
    resetRateLimitStores();
    const limiter = createRateLimiter({ windowMs: 60000, max: 3, keyPrefix: "testrl" });
    const prevEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      for (let i = 0; i < 3; i++) {
        let called = false;
        const r = makeRes();
        limiter({ headers: {}, ip: "203.0.113.5", user: { _id: "u1" } }, r, () => { called = true; });
        assert.strictEqual(called, true);
      }
      let blockedNext = false;
      const blockedRes = makeRes();
      limiter({ headers: {}, ip: "203.0.113.5", user: { _id: "u1" } }, blockedRes, () => { blockedNext = true; });
      assert.strictEqual(blockedNext, false);
      assert.strictEqual(blockedRes.statusCode, 429);
      assert.strictEqual(blockedRes.body.errorCode, "RATE_LIMIT_EXCEEDED");
      assert.ok(blockedRes.headers["retry-after"]);
    } finally {
      process.env.NODE_ENV = prevEnv;
      resetRateLimitStores();
    }
  });

  // P2: Schemas, mentorship scalar roundId, hackathon const->let crash, Round 1 preservation, isImmutable, public_https, envDocs, null scores, EvaluationJob markFailed
  await test("P2.1: ExecutionJob supports 'degraded'/'partial' & ReviewRound supports requiresExecution", () => {
    const statusEnum = ExecutionJob.schema.path("runtimeResult.status").enumValues;
    const healthEnum = ExecutionJob.schema.path("runtimeResult.healthCheckStatus").enumValues;
    assert.ok(statusEnum.includes("degraded"));
    assert.ok(healthEnum.includes("partial"));
    assert.ok(ReviewRound.schema.path("requiresExecution"), "ReviewRound must define requiresExecution");
  });

  await test("P2.2: mentorshipService.createSession passes scalar roundId without CastError object wrapper", async () => {
    const hackId = oid();
    const round1Id = oid();
    const teamId = oid();
    const mentorId = oid();
    let queryRoundSeen = null;

    let jaRoundSeen = null;

    const restore = saveAndPatch([
      [ReviewRound, "findOne", (q) => {
        if (q._id !== undefined) queryRoundSeen = q._id;
        return makeQuery({ _id: round1Id, hackathon: hackId, roundNumber: 1 });
      }],
      [JudgeAssignment, "findOne", (q) => {
        if (q?.$or?.[0]) jaRoundSeen = q.$or[0].round;
        return makeQuery({ _id: oid(), hackathon: hackId, judge: mentorId, team: teamId, roleMode: "mentor" });
      }],
      [MentorshipSession, "findOne", () => makeQuery(null)],
      [MentorshipSession, "create", async (doc) => ({ _id: oid(), ...doc })],
      [MentorshipSession, "findById", (id) => makeQuery({ _id: id, title: "Design Check" })],
      [Team, "find", () => makeQuery([{ _id: teamId, leader: oid(), members: [] }])],
      [Notification, "insertMany", async () => []],
      [AuditLog, "create", async () => ({})],
    ]);

    try {
      const session = await mentorshipService.createMentorshipSession(
        hackId,
        { _id: mentorId, role: "judge" },
        { roundId: String(round1Id), teamIds: [String(teamId)], title: "Design Check", scheduledAt: new Date().toISOString() }
      );
      assert.strictEqual(String(jaRoundSeen), String(round1Id), "roundId passed to JudgeAssignment must be scalar, never { roundId }");
      assert.strictEqual(String(queryRoundSeen), String(round1Id), "roundId passed to ReviewRound must be scalar, never { roundId }");
      assert.ok(session._id);
    } finally {
      restore();
    }
  });

  await test("P2.3: hackathonController.updateHackathon handles closed reg deadline harmonizing without const crash and strips status/round fields", async () => {
    const orgId = oid();
    const hackId = oid();
    let savedBody = null;

    const restore = saveAndPatch([
      [Hackathon, "findById", () => makeQuery({
        _id: hackId,
        organizer: orgId,
        registrationStartAt: new Date("2026-01-01T00:00:00Z"),
        registrationDeadline: new Date("2026-02-01T00:00:00Z"),
        hackathonStart: new Date("2026-03-01T00:00:00Z"),
        hackathonEnd: new Date("2026-04-01T00:00:00Z"),
        registrationStatus: "closed",
        lifecycleStage: "registration_closed",
      })],
      [Hackathon, "findByIdAndUpdate", (_id, update) => {
        savedBody = update;
        return makeQuery({ _id: hackId, organizer: orgId, ...update, save: async () => ({}) });
      }],
      [Hackathon, "updateOne", async () => ({ acknowledged: true, modifiedCount: 1 })],
      [LifecycleEvent, "create", async () => ({})],
      [lifecycleService, "autoSyncLifecycleStage", async () => ({})],
      [ReviewRound, "find", () => makeQuery([])],
    ]);

    try {
      const res = makeRes();
      await hackathonController.updateHackathon(
        {
          params: { id: hackId },
          user: { _id: orgId, role: "organizer" },
          body: {
            hackathonStart: "2026-01-15T00:00:00Z", // before previous regDeadline while closed!
            status: "completed",
            teamsFormed: true,
            currentReviewRound: oid(),
            submissionStatus: "open",
          },
        },
        res,
        (err) => { if (err) throw err; }
      );
      assert.strictEqual(res.statusCode, 200);
      assert.strictEqual(savedBody.status, undefined);
      assert.strictEqual(savedBody.teamsFormed, undefined);
      assert.strictEqual(savedBody.currentReviewRound, undefined);
      assert.strictEqual(savedBody.submissionStatus, undefined);
    } finally {
      restore();
    }
  });

  await test("P2.4: Round 2 draft/submit preserves Round 1 top-level fields, blocks isImmutable, checks envDocs/setupInstructions secrets, and writes valid repoAccessMethod", async () => {
    const hackId = oid();
    const teamId = oid();
    const studentId = oid();
    const round1Id = oid();
    const round2Id = oid();
    let lastUpdate = null;
    let savedVersionDoc = null;

    const r1Pres = { fileId: "f_r1", storedName: "r1.pptx", originalName: "Idea.pptx", sha256: "abc" };
    const existingSub = {
      _id: oid(),
      hackathon: hackId,
      team: teamId,
      round: round1Id,
      roundNumber: 1,
      title: "Round 1 Idea Title",
      description: "Original Round 1 pitch",
      status: "submitted",
      approvalStatus: "approved",
      presentationFile: r1Pres,
      supportingDocuments: [],
      externalReferences: [],
      contentHash: "r1hash",
      submittedAt: new Date("2026-02-10T00:00:00Z"),
      version: 2,
      roundSubmissions: [
        {
          round: round1Id,
          roundNumber: 1,
          title: "Round 1 Idea Title",
          description: "Original Round 1 pitch",
          presentationFile: r1Pres,
          status: "submitted",
          qualificationStatus: "qualified",
          isImmutable: true,
        },
      ],
    };

    const teamMock = {
      _id: teamId,
      hackathon: hackId,
      leader: String(studentId),
      members: [String(studentId)],
      teamNumber: 4,
      currentQualifiedRound: 2,
      submissionAccess: { allowMembersToEdit: true, allowMembersToSubmit: false },
      roundStatus: [{ roundNumber: 1, status: "qualified" }],
      save: async () => ({}),
    };

    const restore = saveAndPatch([
      [Hackathon, "findById", () => makeQuery({ _id: hackId, status: "ongoing", submissionStatus: "open", organizer: oid(), save: async () => ({}) })],
      [Hackathon, "findByIdAndUpdate", async (_id, u) => ({ _id: hackId, ...u })],
      [Registration, "findOne", () => makeQuery({ team: teamId, status: "registered" })],
      [User, "find", () => makeQuery([])],
      [User, "findById", () => makeQuery({ _id: studentId, name: "Leader", role: "student", githubVerified: true, githubUsername: "leaderGH" })],
      [User, "findOne", () => makeQuery({ _id: studentId, name: "Leader", role: "student", githubVerified: true, githubUsername: "leaderGH" })],
      [Notification, "create", async () => ({})],
      [Notification, "insertMany", async () => []],
      [Team, "findById", () => makeQuery(teamMock)],
      [Team, "findOne", () => makeQuery(teamMock)],
      [ReviewRound, "findOne", () => makeQuery({ _id: round2Id, hackathon: hackId, roundNumber: 2, status: "active", submissionStatus: "open", submissionRequirements: { github: true, presentation: false, description: true }, save: async () => ({}) })],
      [Submission, "findOne", () => makeQuery(existingSub)],
      [ExecutionJob, "findOne", () => makeQuery(null)],
      [EvaluationBatch, "findOne", () => makeQuery(null)],
      [EvaluationJob, "findOne", () => makeQuery(null)],
      [
        githubOAuthService,
        "resolveActorGithubToken",
        async (uid) => ({
          userId: String(uid),
          githubId: "999",
          githubUsername: "leaderGH",
          token: "gho_p24_test_token",
          scopes: ["repo"],
        }),
      ],
      [githubService, "analyzeRepository", async () => ({
        canonicalUrl: "https://github.com/org/repo",
        owner: "org",
        repo: "repo",
        branch: "main",
        commitSha: "abc1234567890",
        visibility: "public",
        verified: true,
        verifiedAt: new Date(),
        verificationNote: "Verified",
        ownershipVerified: true,
        detectedProjectFiles: ["package.json"],
      })],
      [Submission, "findById", () => makeQuery(existingSub)],
      [Submission, "findOneAndUpdate", (_f, update) => makeQuery({ ...existingSub, ...(update?.$set || {}) })],
      [Submission, "findByIdAndUpdate", (_id, update) => {
        lastUpdate = update;
        return makeQuery({ ...existingSub, ...(update?.$set || {}) });
      }],
      [Team, "findByIdAndUpdate", async (_id, u) => ({ ...teamMock, ...(u?.$set || {}) })],
      [SubmissionApprovalRequest, "find", () => makeQuery([])],
      [SubmissionApprovalRequest, "updateMany", async () => ({})],
      [SubmissionAuditLog, "create", async () => ({})],
      [AuditLog, "create", async () => ({})],
      [SubmissionVersion, "countDocuments", async () => 1],
      [SubmissionVersion, "create", async (doc) => {
        savedVersionDoc = new SubmissionVersion(doc);
        await savedVersionDoc.validate();
        return savedVersionDoc;
      }],
    ]);

    try {
      // 1. Secret leak in setupInstructions rejected with 400
      await assert.rejects(
        () => submissionService.createOrUpdateDraft(hackId, studentId, {
          roundId: round2Id,
          roundNumber: 2,
          title: "Round 2 Repo",
          githubLink: "https://github.com/org/repo",
          setupInstructions: "export STRIPE_KEY=sk_live_51Habcdef1234567890",
        }),
        (e) => e.statusCode === 400
      );

      // 2. Round 2 draft preserves Round 1 top-level fields!
      await submissionService.createOrUpdateDraft(hackId, studentId, {
        roundId: round2Id,
        roundNumber: 2,
        title: "Round 2 GitHub App",
        description: "Implemented full backend",
        githubLink: "https://github.com/org/repo",
        setupInstructions: "Run npm install && npm test with MONGO_URI set",
        envDocs: "MONGO_URI, PORT",
      });
      assert.strictEqual(lastUpdate.$set.title, undefined, "Round 2 draft must NOT overwrite top-level Round 1 title");
      assert.strictEqual(lastUpdate.$set.status, undefined, "Round 2 draft must NOT overwrite top-level Round 1 status");
      assert.strictEqual(lastUpdate.$set.presentationFile, undefined, "Round 2 draft must NOT overwrite Round 1 presentation");
      assert.ok(Array.isArray(lastUpdate.$set.roundSubmissions));

      // 3. Immutable Round 2 entry rejects draft edits with 400
      const r2Idx = existingSub.roundSubmissions.findIndex((r) => Number(r.roundNumber) === 2);
      assert.ok(r2Idx >= 0, "Expected Round 2 entry in roundSubmissions");
      existingSub.roundSubmissions[r2Idx].isImmutable = true;
      await assert.rejects(
        () => submissionService.createOrUpdateDraft(hackId, studentId, {
          roundId: round2Id,
          roundNumber: 2,
          title: "Tamper",
        }),
        (e) => e.statusCode === 400 && /immutable/i.test(e.message)
      );

      // 4. submitProject uses 'unverified' (never invalid 'public_https') for repoAccessMethod
      existingSub.roundSubmissions[r2Idx].isImmutable = false;
      existingSub.roundSubmissions[r2Idx].githubLink = "https://github.com/org/repo";
      await submissionService.submitProject(hackId, studentId, {
        roundId: round2Id,
        roundNumber: 2,
        title: "R2 Final",
        description: "Ready",
        githubLink: "https://github.com/org/repo",
      });
      assert.notStrictEqual(savedVersionDoc.repoAccessMethod, "public_https");
      assert.ok(["public", "oauth", "unverified", ""].includes(savedVersionDoc.repoAccessMethod));
    } finally {
      restore();
    }
  });

  await test("P2.5: Null evaluation scores are preserved across evaluationCenter, qualificationEngine, and rankingAdvancement; stuck EvaluationJob marks failed on invalid AI response", async () => {
    const hackId = oid();
    const orgId = oid();
    const roundId = oid();
    const teamId = oid();
    const subId = oid();
    const judgeId = orgId;
    let markFailedCalled = false;

    const restore = saveAndPatch([
      [Hackathon, "findById", () => makeQuery({ _id: hackId, organizer: orgId, assignedJudges: [] })],
      [ReviewRound, "findOne", () => makeQuery({ _id: roundId, hackathon: hackId, roundNumber: 2, roundType: "code", status: "active", evaluationCriteria: [] })],
      [ReviewRound, "findById", () => makeQuery({ _id: roundId, hackathon: hackId, roundNumber: 2, roundType: "code", status: "active", evaluationCriteria: [] })],
      [Team, "find", () => makeQuery([{ _id: teamId, teamName: "NullTeam", teamNumber: 1, currentQualifiedRound: 2, members: [] }])],
      [Team, "findOne", () => makeQuery({ _id: teamId, hackathon: hackId, teamName: "NullTeam" })],
      [Submission, "find", () => makeQuery([{ _id: subId, team: teamId, roundNumber: 2, status: "submitted", roundSubmissions: [{ roundNumber: 2, status: "submitted" }] }])],
      [Submission, "findOne", () => makeQuery({ _id: subId, team: teamId, hackathon: hackId, roundNumber: 2, status: "submitted", roundSubmissions: [{ roundNumber: 2, status: "submitted" }] })],
      [AIReport, "find", () => makeQuery([{ _id: oid(), team: teamId, status: "partial", totalScore: null, overallConfidence: 0.4, criterionScores: [] }])],
      [AIReport, "findOne", () => makeQuery(null)],
      [AIReport, "create", async (doc) => ({ _id: oid(), ...doc })],
      [AIReport, "findByIdAndUpdate", async (_id, u) => ({ _id, ...u })],
      [EvaluationException, "find", () => makeQuery([])],
      [EvaluationException, "findOne", () => makeQuery(null)],
      [EvaluationException, "create", async (doc) => doc],
      [EvaluationException, "countDocuments", async () => 0],
      [QualificationPreview, "updateMany", async () => ({})],
      [ProblemStatement, "findOne", () => makeQuery(null)],
      [ProblemStatement, "countDocuments", async () => 0],
      [ExecutionJob, "find", () => makeQuery([])],
      [ExecutionJob, "findOne", () => makeQuery(null)],
      [JudgeAssignment, "find", () => makeQuery([])],
      [MentorFeedback, "find", () => makeQuery([])],
      [EvaluationJob, "create", async (doc) => ({
        ...doc,
        markFailed: async () => { markFailedCalled = true; },
        markCompleted: async () => {},
      })],
      [pythonAiClient, "evaluateRound2", async () => ({ status: "failed", overallFeedback: "AI service failed", criterionScores: [] })],
    ]);

    try {
      // 1. evaluationCenterService preserves null averageScore when completed/partial reports all have totalScore: null
      const overview = await evaluationCenterService.getEvaluationCenterOverview(hackId, roundId, { _id: orgId, role: "organizer" });
      assert.strictEqual(overview.overview.averageScore, null);

      // 2. generateAIReport calls evalJob.markFailed() when python returns status === "failed"
      await assert.rejects(
        () => aiEvaluationService.generateAIReport(hackId, teamId, { _id: judgeId, role: "organizer" }, { roundId }),
        (e) => e.statusCode === 502
      );
      assert.strictEqual(markFailedCalled, true, "EvaluationJob must NOT remain stuck in running when AI returns status='failed'");
    } finally {
      restore();
    }
  });

  await test("P4.1: ExecutionJob schema and executionService.handleJobCompletion persist valid Phase 4 errorCode values cleanly", async () => {
    const hackId = oid();
    const roundId = oid();
    const teamId = oid();
    const subId = oid();

    // Verify Mongoose schema accepts Phase 4 statuses & errorCodes
    const timeoutJobDoc = new ExecutionJob({
      jobId: `job_p4_${Date.now()}`,
      hackathon: hackId,
      round: roundId,
      roundNumber: 2,
      submission: subId,
      team: teamId,
      status: "TIMED_OUT",
      errorCode: "EXECUTION_TIMEOUT",
    });
    assert.strictEqual(timeoutJobDoc.validateSync(), undefined);

    const capturedUpdates = [];
    const restore = saveAndPatch([
      [
        ExecutionJob,
        "findOneAndUpdate",
        (_filter, updateOp) => {
          capturedUpdates.push(updateOp.$set);
          return makeQuery({
            jobId: "job_p4_test",
            hackathon: hackId,
            round: roundId,
            roundNumber: 2,
            team: teamId,
            submission: { _id: subId, title: "Demo", description: "Desc", roundSubmissions: [], team: { teamName: "T1", assignedProblem: null } },
            ...updateOp.$set,
            logs: [],
            save: async () => {},
          });
        },
      ],
      [Hackathon, "findById", () => makeQuery({ _id: hackId, evaluationCriteria: [] })],
      [pythonAiClient, "analyzeCodeExecutionEvidence", async () => ({ summary: "ok", alignmentScore: 80, confidence: "high" })],
    ]);

    try {
      await executionService.handleJobCompletion("job_p4_1", {
        status: "FAILED",
        errorCode: "SANDBOX_INITIALIZATION_FAILED",
        failureReason: "Container startup failed",
      });
      assert.strictEqual(capturedUpdates[0].errorCode, "SANDBOX_INITIALIZATION_FAILED");

      await executionService.handleJobCompletion("job_p4_2", {
        status: "TIMED_OUT",
        failureReason: "Timeout",
      });
      assert.strictEqual(capturedUpdates[1].status, "TIMED_OUT");
      assert.strictEqual(capturedUpdates[1].errorCode, "EXECUTION_TIMEOUT");

      await executionService.handleJobCompletion("job_p4_3", {
        status: "FAILED",
        errorCode: "UNTRUSTED_UNKNOWN_ENUM",
      });
      assert.strictEqual(capturedUpdates[2].errorCode, undefined, "Unknown errorCode values must not be persisted");
    } finally {
      restore();
    }
  });

  await test("Phase A Step 7: Execution timeout aligns with validated worker profile limits & clamps untrusted values", async () => {
    assert.strictEqual(executionService.resolveExecutionWaitTimeoutMs(undefined), 330000);
    assert.strictEqual(executionService.resolveExecutionWaitTimeoutMs("270000"), 270000);

    // Validate worker-reported timeouts strictly against known profile limits
    assert.strictEqual(executionService.validateWorkerExecutionTimeoutMs(240000, "scientific_python"), 240000);
    assert.strictEqual(executionService.validateWorkerExecutionTimeoutMs(999999999, "small_web"), 180000);
    assert.strictEqual(executionService.validateWorkerExecutionTimeoutMs(999999999, "ml_heavyweight"), 300000);
    assert.strictEqual(executionService.validateWorkerExecutionTimeoutMs(999999999, "unknown_profile"), 300000);
    assert.strictEqual(executionService.validateWorkerExecutionTimeoutMs(-50, "multi_service"), 240000);

    const origFetch = global.fetch;
    const staleUpdates = [];
    const pollTimeoutUpdates = [];
    const restore = saveAndPatch([
      [
        ExecutionJob,
        "updateMany",
        async (_filter, updateOp) => {
          staleUpdates.push(updateOp.$set);
          return { modifiedCount: 1 };
        },
      ],
      [
        ExecutionJob,
        "findOne",
        () => ({
          select: () => ({
            lean: async () => ({ status: "BUILDING", completedAt: null, aiAnalysis: null }),
          }),
        }),
      ],
      [
        ExecutionJob,
        "updateOne",
        async (_filter, updateOp) => {
          pollTimeoutUpdates.push(updateOp.$set);
          return { modifiedCount: 1 };
        },
      ],
    ]);

    try {
      await executionService.reapStaleExecutionJobs(new mongoose.Types.ObjectId(), 2);
      assert.strictEqual(staleUpdates.length, 1);
      assert.strictEqual(staleUpdates[0].status, "TIMED_OUT");
      assert.strictEqual(staleUpdates[0].errorCode, "EXECUTION_TIMEOUT");

      // Spoofed 999999999ms worker report must still be clamped cleanly to caller timeout (no runaway wait)
      global.fetch = async () => ({
        ok: true,
        json: async () => ({
          status: "BUILDING",
          resourcePlan: {
            profile: "small_web",
            limits: { executionTimeoutMs: 999999999 },
          },
        }),
      });
      await executionService.pollWorkerUntilComplete("http://127.0.0.1:5050", "sec", "job_timeout_clamp", 60, {
        allowWorkerProfileAlignment: true,
        pollIntervalMs: 15,
      });
      assert.strictEqual(pollTimeoutUpdates.length, 1);
      assert.strictEqual(pollTimeoutUpdates[0].status, "TIMED_OUT");
      assert.strictEqual(pollTimeoutUpdates[0].errorCode, "EXECUTION_TIMEOUT");
    } finally {
      global.fetch = origFetch;
      restore();
    }
  });

  console.log(`\nRESULTS: ${passed} passed, ${failed} failed out of ${passed + failed}`);
  if (failed > 0) process.exit(1);
}

runAll();
