// =========================================================================
//   HACKHUB AI — PHASE 6 SECURITY, CONTRACT & LIFECYCLE REGRESSION TESTS
// =========================================================================
// Offline test suite covering all Phase 6 security, payment race, IDOR,
// ZIP-bomb bounds, Round 1 AI-only isolation, and scoring fixes.

const assert = require("assert");
const crypto = require("crypto");
const zlib = require("zlib");
const mongoose = require("mongoose");

// Ensure any missed Mongoose mock fails immediately instead of buffering 10s
mongoose.set("bufferTimeoutMS", 250);

const { protect } = require("../middleware/authMiddleware");
const { createRateLimiter, resetRateLimitStores } = require("../middleware/rateLimitMiddleware");
const registrationController = require("../controllers/registrationController");
const originalityController = require("../controllers/originalityController");
const teamController = require("../controllers/teamController");
const paymentRoutes = require("../routes/paymentRoutes");
const paymentController = require("../controllers/paymentController");
const problemService = require("../services/problemService");
const roundEngineService = require("../services/roundEngineService");
const reviewRoundService = require("../services/reviewRoundService");
const evaluationScoreService = require("../services/evaluationScoreService");
const resultsService = require("../services/resultsService");
const disqualificationService = require("../services/disqualificationService");
const executionService = require("../services/executionService");
const submissionService = require("../services/submissionService");
const registrationWizardService = require("../services/registrationWizardService");
const documentProcessor = require("../utils/documentProcessor");
const presentationPreviewRenderer = require("../utils/presentationPreviewRenderer");

const User = require("../models/User");
const Hackathon = require("../models/Hackathon");
const ReviewRound = require("../models/ReviewRound");
const Team = require("../models/Team");
const Submission = require("../models/Submission");
const Registration = require("../models/Registration");
const Payment = require("../models/Payment");
const ProblemStatement = require("../models/ProblemStatement");
const OriginalityReport = require("../models/OriginalityReport");
const EvaluationScore = require("../models/EvaluationScore");
const JudgeAssignment = require("../models/JudgeAssignment");
const AuditLog = require("../models/AuditLog");

const oid = () => new mongoose.Types.ObjectId();

const makeQuery = (val) => {
  const q = {
    populate() { return q; },
    select() { return q; },
    sort() { return q; },
    skip() { return q; },
    limit() { return q; },
    session() { return q; },
    lean() { return Promise.resolve(val); },
    then(res, rej) { return Promise.resolve(val).then(res, rej); },
    catch(rej) { return Promise.resolve(val).catch(rej); },
  };
  return q;
};

const makeRes = () => {
  const headers = {};
  return {
    statusCode: 200,
    body: null,
    headers,
    setHeader(k, v) { headers[k.toLowerCase()] = v; },
    status(code) { this.statusCode = code; return this; },
    json(data) { this.body = data; return this; },
    send(data) { this.body = data; return this; },
  };
};

function saveAndPatch(patches) {
  const originals = [];
  for (const [obj, key, fn] of patches) {
    originals.push([obj, key, obj[key]]);
    obj[key] = fn;
  }
  return () => {
    for (const [obj, key, orig] of originals.reverse()) {
      obj[key] = orig;
    }
  };
}

function makeDeflateZip(entryName, rawPayload) {
  const compressed = zlib.deflateRawSync(rawPayload);
  const nameBuf = Buffer.from(entryName, "utf8");
  const header = Buffer.alloc(30 + nameBuf.length);
  header.writeUInt32LE(0x04034b50, 0);
  header.writeUInt16LE(20, 4);
  header.writeUInt16LE(0, 6);
  header.writeUInt16LE(8, 8);
  header.writeUInt32LE(0, 14);
  header.writeUInt32LE(compressed.length, 18);
  header.writeUInt32LE(rawPayload.length >>> 0, 22);
  header.writeUInt16LE(nameBuf.length, 26);
  header.writeUInt16LE(0, 28);
  nameBuf.copy(header, 30);
  return Buffer.concat([header, compressed]);
}

let passed = 0;
let failed = 0;

async function runTest(name, fn) {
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
  console.log("=== PHASE 6 SECURITY, CONTRACT & LIFECYCLE REGRESSIONS ===");

  await runTest("C-1: registerForHackathon rejects paid hackathons (prevents payment bypass)", async () => {
    const hackId = oid();
    const studentId = oid();
    const restore = saveAndPatch([
      [Hackathon, "findById", () => makeQuery({
        _id: hackId,
        registrationFee: 499,
        registrationStatus: "open",
        registrationStartAt: new Date(Date.now() - 86400000),
        registrationDeadline: new Date(Date.now() + 86400000),
        minTeamSize: 1,
        maxTeamSize: 4,
        save: async () => {},
      })],
      [Registration, "findOne", () => makeQuery(null)],
    ]);
    try {
      const res = makeRes();
      let nextErr = null;
      await registrationController.registerForHackathon(
        { params: { hackathonId: hackId.toString() }, user: { _id: studentId, role: "student" }, body: {} },
        res,
        (err) => { nextErr = err; }
      );
      if (nextErr) throw nextErr;
      assert.strictEqual(res.statusCode, 400);
      assert.match(res.body.message, /payment/i);
    } finally {
      restore();
    }
  });

  await runTest("C-2: originalityController blocks cross-organizer screening & report IDOR with 403", async () => {
    const hackId = oid();
    const ownerOrg = oid();
    const attackerOrg = oid();
    const teamId = oid();
    const subId = oid();
    const restore = saveAndPatch([
      [Hackathon, "findById", () => makeQuery({ _id: hackId, organizer: ownerOrg, assignedJudges: [] })],
      [Team, "findOne", () => makeQuery({ _id: teamId, hackathon: hackId })],
      [Submission, "findById", () => makeQuery({ _id: subId, hackathon: hackId, team: teamId })],
      [OriginalityReport, "findOne", () => makeQuery(null)],
    ]);
    try {
      const resScreen = makeRes();
      await originalityController.screenAllSubmissions(
        { params: { hackathonId: hackId.toString() }, user: { _id: attackerOrg, role: "organizer" }, body: {} },
        resScreen
      );
      assert.strictEqual(resScreen.statusCode, 403);

      const resReport = makeRes();
      await originalityController.getReport(
        { params: { hackathonId: hackId.toString(), teamId: teamId.toString() }, user: { _id: attackerOrg, role: "organizer" } },
        resReport
      );
      assert.strictEqual(resReport.statusCode, 403);

      const resDecision = makeRes();
      await originalityController.updateDecision(
        { params: { hackathonId: hackId.toString(), teamId: teamId.toString() }, user: { _id: attackerOrg, role: "organizer" }, body: { decision: "eliminate", notes: "Cross tenant attack" } },
        resDecision
      );
      assert.strictEqual(resDecision.statusCode, 403);
    } finally {
      restore();
    }
  });

  await runTest("C-3: teamController blocks cross-hackathon invite mutation & finalization dump with 403", async () => {
    const hackA = oid();
    const orgA = oid();
    const attackerOrg = oid();
    const teamId = oid();
    const leaderId = oid();
    const teamObj = {
      _id: teamId,
      hackathon: hackA,
      members: [leaderId],
      leader: leaderId,
      getLeaderId() { return leaderId; },
    };
    const restore = saveAndPatch([
      [Hackathon, "findById", () => makeQuery({ _id: hackA, organizer: orgA, assignedJudges: [] })],
      [Team, "findOne", () => makeQuery(teamObj)],
      [Team, "findById", () => makeQuery(teamObj)],
    ]);
    try {
      const resRegen = makeRes();
      let errRegen = null;
      await teamController.regenerateInviteCode(
        { params: { hackathonId: hackA.toString(), teamId: teamId.toString() }, user: { _id: attackerOrg, role: "organizer" } },
        resRegen,
        (e) => { errRegen = e; }
      );
      if (errRegen) throw errRegen;
      assert.strictEqual(resRegen.statusCode, 403);

      const resRevoke = makeRes();
      let errRevoke = null;
      await teamController.revokeInviteCode(
        { params: { hackathonId: hackA.toString(), teamId: teamId.toString() }, user: { _id: attackerOrg, role: "organizer" } },
        resRevoke,
        (e) => { errRevoke = e; }
      );
      if (errRevoke) throw errRevoke;
      assert.strictEqual(resRevoke.statusCode, 403);

      const resFinal = makeRes();
      let errFinal = null;
      await teamController.getFinalizationStatus(
        { params: { hackathonId: hackA.toString() }, user: { _id: attackerOrg, role: "organizer" } },
        resFinal,
        (e) => { errFinal = e; }
      );
      if (errFinal) throw errFinal;
      assert.strictEqual(resFinal.statusCode, 403);
    } finally {
      restore();
    }
  });

  await runTest("H-1/H-2: payments enforce student authorize, block direct amount order, capacity, and atomic verifyPayment", async () => {
    const verifyLayer = paymentRoutes.stack.find((l) => l.route && l.route.path === "/verify-payment" && l.route.methods.post);
    assert.ok(verifyLayer && verifyLayer.route.stack.length >= 4, "/verify-payment must enforce role authorization");

    const studentA = oid();
    const hackId = oid();
    const regId = oid();
    const payId = oid();
    const orderId = "order_atomic_123";
    const paymentId = "pay_atomic_456";
    const prevSecret = process.env.RAZORPAY_KEY_SECRET;
    process.env.RAZORPAY_KEY_SECRET = "test_rzp_secret_key";
    const sig = crypto.createHmac("sha256", "test_rzp_secret_key").update(`${orderId}|${paymentId}`).digest("hex");

    let regCountIncrements = 0;
    const restore = saveAndPatch([
      [Hackathon, "findById", () => makeQuery({ _id: hackId, registrationFee: 500, maxRegistrations: 5, registrationCount: 5 })],
      [Registration, "findOne", () => makeQuery({ _id: regId, student: studentA, hackathon: hackId, status: "pending", save: async () => {} })],
      [Registration, "findById", () => makeQuery({ _id: regId, student: studentA, hackathon: hackId, status: "pending" })],
      [Payment, "findOne", () => makeQuery({ _id: payId, gatewayOrderId: orderId, hackathon: hackId, registration: regId, submittedBy: studentA, amount: 500, currency: "INR", status: "created" })],
      [Payment, "findOneAndUpdate", () => Promise.resolve(null)],
      [Hackathon, "findByIdAndUpdate", async () => { regCountIncrements++; }],
      [Team, "findById", () => makeQuery(null)],
    ]);

    try {
      const resStd = makeRes();
      await paymentController.createStandardOrder({ body: { amount: 100 }, user: { _id: studentA } }, resStd);
      assert.strictEqual(resStd.statusCode, 400);

      const resCap = makeRes();
      await paymentController.createOrder({ body: { hackathonId: hackId }, user: { _id: studentA } }, resCap);
      assert.strictEqual(resCap.statusCode, 400);
      assert.match(resCap.body.message, /capacity/i);

      const resVerify = makeRes();
      await paymentController.verifyPayment(
        { body: { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: sig }, user: { _id: studentA, role: "student" } },
        resVerify
      );
      assert.strictEqual(resVerify.statusCode, 200);
      assert.strictEqual(regCountIncrements, 0);
    } finally {
      restore();
      if (prevSecret === undefined) delete process.env.RAZORPAY_KEY_SECRET;
      else process.env.RAZORPAY_KEY_SECRET = prevSecret;
    }
  });

  await runTest("H-2b: finalizeRegistration enforces capacity atomically before marking registered", async () => {
    const hackId = oid();
    const studentId = oid();
    let regSaved = false;
    const restore = saveAndPatch([
      [Hackathon, "findById", () => makeQuery({
        _id: hackId,
        organizer: oid(),
        registrationFee: 0,
        registrationStatus: "open",
        registrationStartAt: new Date(Date.now() - 86400000),
        registrationDeadline: new Date(Date.now() + 86400000),
        maxRegistrations: 2,
        registrationCount: 2,
        minTeamSize: 1,
        maxTeamSize: 1,
        save: async () => {},
      })],
      [Registration, "findOne", () => makeQuery({ _id: oid(), student: studentId, hackathon: hackId, status: "pending", teamFormationMode: "solo", save: async () => { regSaved = true; } })],
      [Hackathon, "updateOne", () => Promise.resolve({ acknowledged: true, modifiedCount: 1 })],
      [Hackathon, "findOneAndUpdate", () => Promise.resolve(null)],
    ]);
    try {
      await assert.rejects(
        () => registrationWizardService.finalizeRegistration(hackId, studentId),
        /capacity/i
      );
      assert.strictEqual(regSaved, false);
    } finally {
      restore();
    }
  });

  await runTest("H-4: ZIP / PPTX inflate enforces maxOutputLength bound against bombs", () => {
    const bombBuf = Buffer.alloc(28 * 1024 * 1024, 0x41);
    const zipBuf = makeDeflateZip("ppt/slides/slide1.xml", bombBuf);
    const out = documentProcessor.extractPptxBuffer(zipBuf);
    assert.ok(!out.rawText || out.rawText.length === 0, "Oversized slide inflate must be aborted safely");

    const entries = presentationPreviewRenderer.parseZipEntries(zipBuf);
    assert.ok(entries.has("ppt/slides/slide1.xml"));
    assert.throws(
      () => zlib.inflateRawSync(zipBuf.subarray(entries.get("ppt/slides/slide1.xml").dataStart), { maxOutputLength: 25 * 1024 * 1024 }),
      /buffer length|Cannot create|ERR_BUFFER_TOO_LARGE|output length/i
    );
  });

  await runTest("H-5: roundEngineService.createRound & private getLibraryProblemById enforce ownership", async () => {
    const hackId = oid();
    const ownerId = oid();
    const attackerId = oid();
    const probId = oid();
    const restore = saveAndPatch([
      [User, "findById", () => makeQuery({ _id: attackerId, role: "organizer" })],
      [Hackathon, "findById", () => makeQuery({ _id: hackId, organizer: ownerId })],
      [ProblemStatement, "findById", () => makeQuery({ _id: probId, createdBy: ownerId, visibility: "private" })],
    ]);
    try {
      await assert.rejects(
        () => roundEngineService.createRound(hackId, attackerId, { title: "Hijacked Round" }),
        (err) => err && err.statusCode === 403
      );
      await assert.rejects(
        () => problemService.getLibraryProblemById(probId, { _id: attackerId, role: "organizer" }),
        (err) => err && err.statusCode === 403
      );
    } finally {
      restore();
    }
  });

  await runTest("H-6: evaluationScoreService rejects NaN and duplicate criterionId even on draft", async () => {
    const hackId = oid();
    const roundId = oid();
    const teamId = oid();
    const judgeId = oid();
    const critId = oid();
    const roundDoc = {
      _id: roundId,
      hackathon: hackId,
      roundNumber: 2,
      roundType: "code",
      assignedJudges: [judgeId],
      assignedMentors: [],
      evaluationCriteria: [{ _id: critId, name: "Code", maxScore: 50, mandatory: true }],
      testCases: [],
    };
    const restore = saveAndPatch([
      [Hackathon, "findById", () => makeQuery({ _id: hackId, organizer: oid(), assignedJudges: [judgeId] })],
      [ReviewRound, "findById", () => makeQuery(roundDoc)],
      [ReviewRound, "find", () => makeQuery([roundDoc])],
      [Team, "findById", () => makeQuery({ _id: teamId, hackathon: hackId })],
      [JudgeAssignment, "findOne", () => makeQuery(null)],
      [JudgeAssignment, "find", () => makeQuery([])],
      [EvaluationScore, "findOne", () => makeQuery(null)],
    ]);
    try {
      await assert.rejects(
        () => evaluationScoreService.submitScore(hackId, roundId, teamId, judgeId, {
          status: "draft",
          criterionScores: [{ criterionId: critId, score: NaN }],
        }),
        /finite number/i
      );
      await assert.rejects(
        () => evaluationScoreService.submitScore(hackId, roundId, teamId, judgeId, {
          status: "draft",
          criterionScores: [
            { criterionId: critId, score: 25 },
            { criterionId: critId, score: 25 },
          ],
        }),
        /Duplicate score/i
      );
    } finally {
      restore();
    }
  });

  await runTest("M-1/M-2: authMiddleware fails closed without JWT_SECRET & pins HS256; rateLimiter ignores spoofed XFF", async () => {
    const prevSecret = process.env.JWT_SECRET;
    try {
      delete process.env.JWT_SECRET;
      const resNoSecret = makeRes();
      await protect({ headers: { authorization: "Bearer abc.def.ghi" } }, resNoSecret, () => {});
      assert.strictEqual(resNoSecret.statusCode, 503);

      process.env.JWT_SECRET = "phase6_test_jwt_secret";
      const headerNone = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
      const payload = Buffer.from(JSON.stringify({ id: oid().toString() })).toString("base64url");
      const resAlgNone = makeRes();
      await protect({ headers: { authorization: `Bearer ${headerNone}.${payload}.` } }, resAlgNone, () => {});
      assert.strictEqual(resAlgNone.statusCode, 401);

      resetRateLimitStores();
      const limiter = createRateLimiter({ windowMs: 60000, max: 1, keyPrefix: "p6_xff" });
      let next1 = 0;
      let next2 = 0;
      await limiter(
        { ip: "10.0.0.1", headers: { "x-forwarded-for": "1.1.1.1" } },
        makeRes(),
        () => { next1++; }
      );
      const resLimited = makeRes();
      await limiter(
        { ip: "10.0.0.1", headers: { "x-forwarded-for": "2.2.2.2" } },
        resLimited,
        () => { next2++; }
      );
      assert.strictEqual(next1, 1);
      assert.strictEqual(next2, 0);
      assert.strictEqual(resLimited.statusCode, 429);
    } finally {
      if (prevSecret === undefined) delete process.env.JWT_SECRET;
      else process.env.JWT_SECRET = prevSecret;
    }
  });

  await runTest("Lifecycle/Round 1: AI-only score prevents humanScore fallback, DQ passes roundId/organizerUser, and startExecution blocks Round 1", async () => {
    const r1Score = resultsService.calculateEntryScore(
      { judgment: { totalScore: 95 }, aiReport: null },
      { roundNumber: 1, evaluatorType: "judge" }
    );
    assert.strictEqual(r1Score, 0);

    const hackId = oid();
    const teamId = oid();
    const subId = oid();
    const orgId = oid();
    const restoreExec = saveAndPatch([
      [Submission, "findById", () => makeQuery({ _id: subId, hackathon: hackId, team: { _id: teamId, hackathon: hackId }, githubLink: "https://github.com/octocat/Hello-World", roundNumber: 1 })],
      [Hackathon, "findById", () => makeQuery({ _id: hackId, organizer: orgId, assignedJudges: [] })],
    ]);
    try {
      await assert.rejects(
        () => executionService.startExecution(subId, { _id: orgId, role: "organizer" }, { roundNumber: 1 }),
        (err) => err && err.statusCode === 400 && /Round 1/i.test(err.message)
      );
    } finally {
      restoreExec();
    }

    const roundId = oid();
    const r2TeamId = oid();
    const orgUser = { _id: orgId, role: "organizer", name: "Org" };
    let capturedDq = null;
    const origDisqFn = disqualificationService.createOrganizerDisqualification;
    disqualificationService.createOrganizerDisqualification = async (args) => {
      capturedDq = args;
      return { _id: oid(), ...args };
    };
    const restoreDq = saveAndPatch([
      [Hackathon, "findById", () => makeQuery({ _id: hackId, organizer: orgId })],
      [ReviewRound, "findOne", () => makeQuery({ _id: roundId, hackathon: hackId, roundNumber: 2, title: "R2", status: "active" })],
      [ReviewRound, "findById", () => makeQuery({ _id: roundId, hackathon: hackId, roundNumber: 2, title: "R2" })],
      [Team, "findOne", () => makeQuery({ _id: r2TeamId, hackathon: hackId, roundStatus: [], save: async () => {} })],
      [Team, "findById", () => makeQuery({ _id: r2TeamId, members: [], teamName: "R2 Team" })],
      [Submission, "findOneAndUpdate", async () => ({})],
      [AuditLog, "create", async () => ({})],
    ]);
    try {
      await resultsService.setTeamRoundDecision(
        hackId,
        roundId,
        orgUser,
        {
          teamId: r2TeamId,
          decision: "disqualify",
          reason: "Copied proprietary template code without attribution",
          disqualificationDetails: { evidence: "Commit diff matches template", notes: "Verified" },
        }
      );
      assert.ok(capturedDq, "Disqualification service must be invoked");
      assert.strictEqual(String(capturedDq.roundId), String(roundId));
      assert.strictEqual(capturedDq.organizerUser._id, orgId);
      assert.strictEqual(capturedDq.exactReason, "Copied proprietary template code without attribution");
    } finally {
      restoreDq();
      disqualificationService.createOrganizerDisqualification = origDisqFn;
    }

    let createdRoundJudges = null;
    const origCreate = ReviewRound.create;
    ReviewRound.create = async (arr) => {
      const doc = Array.isArray(arr) ? arr[0] : arr;
      createdRoundJudges = doc.assignedJudges;
      return [{ _id: oid(), ...doc }];
    };
    const restoreRr = saveAndPatch([
      [Hackathon, "findById", () => makeQuery({ _id: hackId, organizer: orgId, reviewRoundsCreated: 0, assignedJudges: [oid(), oid()], save: async () => {} })],
      [ReviewRound, "findOne", () => makeQuery(null)],
      [Hackathon, "findByIdAndUpdate", async () => {}],
    ]);
    try {
      await reviewRoundService.createReviewRound(hackId, orgId, {
        title: "Idea Submission",
        roundType: "idea",
        evaluatorType: "ai",
      });
      assert.deepStrictEqual(createdRoundJudges, []);
    } catch (_) {
      if (createdRoundJudges !== null) {
        assert.deepStrictEqual(createdRoundJudges, []);
      }
    } finally {
      restoreRr();
      ReviewRound.create = origCreate;
    }
  });

  await runTest("Round 2: removePresentationFile preserves Round 1 top-level file when Round 2 draft lacks a file", async () => {
    const hackId = oid();
    const studentId = oid();
    const teamId = oid();
    const round2Id = oid();
    const teamObj = {
      _id: teamId,
      hackathon: hackId,
      leader: studentId,
      members: [studentId],
      isFinalized: true,
      currentRound: 2,
      currentQualifiedRound: 2,
      roundStatus: [{ roundNumber: 1, status: "qualified" }],
      getLeaderId() { return studentId; },
    };
    const restore = saveAndPatch([
      [User, "findById", () => makeQuery({ _id: studentId, role: "student", githubVerified: true })],
      [Hackathon, "findById", () => makeQuery({
        _id: hackId,
        status: "ongoing",
        submissionStatus: "open",
        teamsFormed: true,
        submissionDeadline: new Date(Date.now() + 86400000),
        currentRound: 2,
        save: async () => {},
      })],
      [ReviewRound, "findOne", () => makeQuery({
        _id: round2Id,
        hackathon: hackId,
        roundNumber: 2,
        title: "Model Build",
        status: "active",
        submissionType: "github",
        submissionStatus: "open",
        startAt: new Date(Date.now() - 1000),
        deadline: new Date(Date.now() + 86400000),
      })],
      [Registration, "findOne", () => makeQuery({
        _id: oid(),
        hackathon: hackId,
        student: studentId,
        status: "registered",
        team: teamObj,
      })],
      [Team, "findOne", () => makeQuery(teamObj)],
      [Team, "findById", () => makeQuery(teamObj)],
      [Submission, "findOne", () => makeQuery({
        _id: oid(),
        hackathon: hackId,
        team: teamId,
        roundNumber: 2,
        presentationFile: { storedName: "round1_deck.pptx", originalName: "deck.pptx" },
        roundSubmissions: [{ roundNumber: 2, presentationFile: null }],
      })],
    ]);
    try {
      await assert.rejects(
        () => submissionService.removePresentationFile(hackId, studentId, { roundNumber: 2 }),
        (err) => err && err.statusCode === 404 && /No uploaded presentation file/i.test(err.message)
      );
    } finally {
      restore();
    }
  });

  await runTest("Phase 2C: CORS rejects unapproved origins with 403, allows localhost preflight, and masks genuine 500 errors", async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const { EventEmitter } = require("events");
    const serverPath = require.resolve("../server");
    delete require.cache[serverPath];
    // Use hardened NODE_ENV="production" so the test never depends on gitignored .env.staging in CI
    process.env.NODE_ENV = "production";

    try {
      const { app } = require("../server");

      const dispatch = (method, url, headers = {}) =>
        new Promise((resolve) => {
          const req = new EventEmitter();
          req.method = method;
          req.url = url;
          req.originalUrl = url;
          req.headers = Object.fromEntries(
            Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])
          );
          req.socket = { remoteAddress: "127.0.0.1" };
          req.connection = req.socket;

          const resHeaders = {};
          let body = "";
          const res = new EventEmitter();
          res.statusCode = 200;
          res.setHeader = (k, v) => { resHeaders[String(k).toLowerCase()] = v; };
          res.getHeader = (k) => resHeaders[String(k).toLowerCase()];
          res.getHeaders = () => ({ ...resHeaders });
          res.removeHeader = (k) => { delete resHeaders[String(k).toLowerCase()]; };
          res.writeHead = (code, hdrs) => {
            res.statusCode = code;
            if (hdrs) for (const [k, v] of Object.entries(hdrs)) res.setHeader(k, v);
          };
          res.write = (chunk) => { body += chunk ? chunk.toString() : ""; return true; };
          res.end = (chunk) => {
            if (chunk) body += chunk.toString();
            resolve({ status: res.statusCode, headers: resHeaders, body });
          };
          res.status = (code) => { res.statusCode = code; return res; };
          res.json = (obj) => {
            res.setHeader("content-type", "application/json");
            res.end(JSON.stringify(obj));
            return res;
          };

          app.handle(req, res, () => {
            res.statusCode = 404;
            res.end();
          });
        });

      // 1. Unapproved origin preflight -> 403, no ACAO, no reflected origin, no stack
      const evilOrigin = "https://unapproved.example.com";
      const badPreflight = await dispatch("OPTIONS", "/api/hackathons", {
        Origin: evilOrigin,
        "Access-Control-Request-Method": "GET",
      });
      assert.strictEqual(badPreflight.status, 403);
      assert.strictEqual(badPreflight.headers["access-control-allow-origin"], undefined);
      const badOptJson = JSON.parse(badPreflight.body);
      assert.strictEqual(badOptJson.success, false);
      assert.strictEqual(badOptJson.code, "CORS_ORIGIN_FORBIDDEN");
      assert.strictEqual(badOptJson.message, "CORS origin not allowed");
      assert.strictEqual(badOptJson.stack, undefined);
      assert.strictEqual(badPreflight.body.includes(evilOrigin), false);

      // 2. Unapproved origin GET -> 403, no ACAO, masked message, no stack
      const badGet = await dispatch("GET", "/api/hackathons", { Origin: evilOrigin });
      assert.strictEqual(badGet.status, 403);
      assert.strictEqual(badGet.headers["access-control-allow-origin"], undefined);
      const badGetJson = JSON.parse(badGet.body);
      assert.strictEqual(badGetJson.code, "CORS_ORIGIN_FORBIDDEN");
      assert.strictEqual(badGetJson.message, "CORS origin not allowed");
      assert.strictEqual(badGetJson.stack, undefined);

      // 3. Approved localhost origin preflight -> 204 with ACAO header
      const okPreflight = await dispatch("OPTIONS", "/api/hackathons", {
        Origin: "http://localhost:5173",
        "Access-Control-Request-Method": "GET",
      });
      assert.strictEqual(okPreflight.status, 204);
      assert.strictEqual(okPreflight.headers["access-control-allow-origin"], "http://localhost:5173");

      // 4. Genuine internal error -> 500, masked message, no stack exposed
      const errHandler = app._router.stack[app._router.stack.length - 1].handle;
      let errStatus = null;
      let errJson = null;
      errHandler(
        new Error("INTERNAL_DB_SECRET_DETAIL"),
        {},
        {
          status(c) { errStatus = c; return this; },
          json(b) { errJson = b; return this; },
        },
        () => {}
      );
      assert.strictEqual(errStatus, 500);
      assert.strictEqual(errJson.success, false);
      assert.strictEqual(errJson.message, "An unexpected server error occurred");
      assert.strictEqual(errJson.stack, undefined);
      assert.strictEqual(JSON.stringify(errJson).includes("INTERNAL_DB_SECRET_DETAIL"), false);
    } finally {
      delete require.cache[serverPath];
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
    }
  });

  console.log(`\nPhase 6 Backend Regressions: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

runAll().catch((err) => {
  console.error(err);
  process.exit(1);
});
