// =========================================================================
//   HACKHUB AI — AUDITLOG, NOTIFICATION & POPULATE REGRESSION TESTS
// =========================================================================
// Verifies fixes for Render production errors:
//   1. AuditLog action enum includes AI_EVALUATION_BATCH_STARTED and all
//      legitimate audit events produced across backend services/controllers.
//   2. Notification type enum includes evaluation_completed, round_unlocked,
//      schedule_updated, round_closed, team_disqualified, system.
//   3. Registration strictPopulate is preserved and Registration.populate
//      uses "student" (never nonexistent "user") in roundNotificationService
//      and deadlineReminderService.
//   4. Primary GitHub rate-limit message without Remaining header fails fast
//      and submissionService tries fallback team tokens on rate limit.
// =========================================================================

const assert = require("assert");
const mongoose = require("mongoose");

process.env.NODE_ENV = "test";
process.env.JWT_SECRET = process.env.JWT_SECRET || "test_jwt_secret_audit_notif_regressions_123";
process.env.GITHUB_TOKEN_ENCRYPTION_KEY =
  process.env.GITHUB_TOKEN_ENCRYPTION_KEY || "test_enc_secret_audit_notif_regressions_987654";

mongoose.set("bufferTimeoutMS", 500);

const AuditLog = require("../models/AuditLog");
const Notification = require("../models/Notification");
const Registration = require("../models/Registration");
const ReviewRound = require("../models/ReviewRound");
const Hackathon = require("../models/Hackathon");
const Team = require("../models/Team");
const Submission = require("../models/Submission");
const DeadlineReminderJob = require("../models/DeadlineReminderJob");
const User = require("../models/User");
const emailService = require("../services/emailService");
const roundNotificationService = require("../services/roundNotificationService");
const deadlineReminderService = require("../services/deadlineReminderService");
const githubApiClient = require("../services/githubApiClient");
const githubService = require("../services/githubService");
const githubOAuthService = require("../services/githubOAuthService");
const submissionService = require("../services/submissionService");

const oid = () => new mongoose.Types.ObjectId();

function makeStrictQuery(Model, result) {
  const q = {
    populate(path) {
      const pathStr = typeof path === "string" ? path : path?.path;
      if (Model?.schema && pathStr && !Model.schema.path(pathStr)) {
        throw new Error(`Cannot populate path '${pathStr}' because it is not in your schema`);
      }
      return q;
    },
    select() { return q; },
    sort() { return q; },
    limit() { return q; },
    skip() { return q; },
    lean() { return Promise.resolve(result); },
    then(resolve, reject) { return Promise.resolve(result).then(resolve, reject); },
    catch(reject) { return Promise.resolve(result).catch(reject); },
  };
  return q;
}

function saveAndPatch(pairs) {
  const origs = pairs.map(([obj, key]) => [obj, key, obj[key]]);
  for (const [obj, key, fn] of pairs) obj[key] = fn;
  return () => {
    for (const [obj, key, orig] of origs) obj[key] = orig;
  };
}

let passed = 0;
let failed = 0;

async function runTest(name, fn) {
  try {
    await fn();
    console.log(`  PASS  ${name}`);
    passed++;
  } catch (err) {
    console.error(`  FAIL  ${name}\n        ${err.stack || err.message}`);
    failed++;
  }
}

(async () => {
  console.log("=========================================================================");
  console.log("  HACKHUB AI — AUDITLOG, NOTIFICATION & POPULATE REGRESSION SUITE        ");
  console.log("=========================================================================");

  await runTest("1. AuditLog schema validates AI_EVALUATION_BATCH_STARTED and all lifecycle/evaluation/team audit actions", () => {
    const validActions = [
      "AI_EVALUATION_BATCH_STARTED",
      "ROUND_EVALUATION_STARTED",
      "ROUND_EVALUATION_COMPLETED",
      "ROUND_QUALIFICATION_PREPARED",
      "HACKATHON_ALL_ROUNDS_COMPLETED",
      "NEXT_ROUND_UNLOCKED",
      "ROUND_SUBMISSIONS_OPENED",
      "ROUND_SUBMISSIONS_CLOSED",
      "ROUND_RESET_TO_UPCOMING",
      "EVALUATION_SCORE_SUBMITTED",
      "TEAM_DISQUALIFIED",
      "TEAM_HELD",
      "TEAM_UNFINALIZED",
      "AI_PROPOSALS_GENERATED",
      "AI_TEAM_SOLO_CONSOLIDATED",
      "MENTOR_SMART_ALLOCATED",
      "GITHUB_ACCOUNT_CHANGE_APPROVED",
      "GITHUB_ACCOUNT_CHANGE_REJECTED",
    ];
    for (const action of validActions) {
      const doc = new AuditLog({
        hackathon: oid(),
        round: oid(),
        actor: oid(),
        action,
      });
      const err = doc.validateSync();
      assert.strictEqual(err, undefined, `Expected AuditLog action '${action}' to validate, got: ${err?.message}`);
    }

    const badDoc = new AuditLog({ hackathon: oid(), actor: oid(), action: "NONEXISTENT_ACTION_XYZ" });
    const badErr = badDoc.validateSync();
    assert.ok(badErr && badErr.errors?.action, "Invalid AuditLog action must still fail enum validation");
  });

  await runTest("2. Notification schema validates evaluation_completed, round_unlocked, schedule_updated, round_closed, team_disqualified, system", () => {
    const validTypes = [
      "evaluation_started",
      "evaluation_completed",
      "round_started",
      "round_closed",
      "round_unlocked",
      "schedule_updated",
      "team_disqualified",
      "results_published",
      "round_deadline_reminder",
      "system",
    ];
    for (const type of validTypes) {
      const doc = new Notification({
        recipient: oid(),
        hackathon: oid(),
        type,
        title: `Test ${type}`,
        body: "Notification body",
      });
      const err = doc.validateSync();
      assert.strictEqual(err, undefined, `Expected Notification type '${type}' to validate, got: ${err?.message}`);
    }

    const badDoc = new Notification({
      recipient: oid(),
      type: "bogus_notification_type",
      title: "Bad",
    });
    const badErr = badDoc.validateSync();
    assert.ok(badErr && badErr.errors?.type, "Invalid Notification type must still fail enum validation");
  });

  await runTest("3. roundNotificationService uses strictPopulate-safe Registration.populate('student') across all dispatchers", async () => {
    assert.notStrictEqual(Registration.schema.options.strictPopulate, false, "strictPopulate must remain enabled");
    assert.ok(Registration.schema.path("student"), "Registration schema must have 'student' path");
    assert.strictEqual(Registration.schema.path("user"), undefined, "Registration schema does not define 'user'");

    const hackId = oid();
    const orgId = oid();
    const roundId = oid();
    const studentId = oid();
    const createdNotifications = [];

    const makeRoundDoc = (extra = {}) => ({
      _id: roundId,
      hackathon: hackId,
      roundNumber: 1,
      title: "Round 1 — Idea Submission",
      status: "active",
      roundStartEmailSent: false,
      roundClosedNotifiedAt: null,
      evaluationStartedNotifiedAt: null,
      evaluationCompletedNotifiedAt: null,
      nextRoundAvailableNotifiedAt: null,
      save: async function () { return this; },
      ...extra,
    });

    const hackathonDoc = {
      _id: hackId,
      title: "StrictPopulate Test Hack",
      organizer: { _id: orgId, name: "Org", email: "org@example.com", role: "organizer" },
      assignedJudges: [],
    };

    const restore = saveAndPatch([
      [Hackathon, "findById", () => makeStrictQuery(Hackathon, hackathonDoc)],
      [Team, "find", () => makeStrictQuery(Team, [])],
      [
        Registration,
        "find",
        () =>
          makeStrictQuery(Registration, [
            {
              _id: oid(),
              hackathon: hackId,
              status: "registered",
              student: { _id: studentId, name: "Student One", email: "s1@example.com", role: "student" },
            },
          ]),
      ],
      [
        Notification,
        "create",
        async (payload) => {
          const doc = new Notification(payload);
          const vErr = doc.validateSync();
          assert.strictEqual(vErr, undefined, `Notification validation failed for '${payload.type}': ${vErr?.message}`);
          createdNotifications.push(doc);
          return doc;
        },
      ],
      [emailService, "sendRoundStartEmail", async () => ({ status: "sent" })],
    ]);

    try {
      ReviewRound.findById = () => makeStrictQuery(ReviewRound, makeRoundDoc());
      ReviewRound.findOne = () => makeStrictQuery(ReviewRound, makeRoundDoc({ roundNumber: 2 }));

      const rStart = await roundNotificationService.dispatchRoundStartNotifications(roundId);
      assert.strictEqual(rStart.success, true);

      const rEvalStart = await roundNotificationService.dispatchEvaluationStartedNotifications(roundId);
      assert.strictEqual(rEvalStart.success, true);

      const rClosed = await roundNotificationService.dispatchRoundClosedNotifications(roundId);
      assert.strictEqual(rClosed.success, true);

      const rEvalDone = await roundNotificationService.dispatchEvaluationCompletedNotifications(roundId);
      assert.strictEqual(rEvalDone.success, true);

      const rSched = await roundNotificationService.dispatchScheduleUpdatedNotifications(roundId, "Updated times");
      assert.strictEqual(rSched.success, true);

      const rUnlock = await roundNotificationService.dispatchNextRoundAvailableNotifications(hackId, roundId);
      assert.strictEqual(rUnlock.success, true);

      const types = new Set(createdNotifications.map((n) => n.type));
      assert.ok(types.has("round_started"));
      assert.ok(types.has("evaluation_started"));
      assert.ok(types.has("round_closed"));
      assert.ok(types.has("evaluation_completed"));
      assert.ok(types.has("schedule_updated"));
      assert.ok(types.has("round_unlocked"));
    } finally {
      restore();
    }
  });

  await runTest("4. deadlineReminderService uses Registration.populate('student') instead of nonexistent 'user'", async () => {
    const hackId = oid();
    const roundId = oid();
    const studentId = oid();
    const createdNotifs = [];

    const deadline = new Date(Date.now() + 600000);
    const roundDoc = {
      _id: roundId,
      hackathon: hackId,
      roundNumber: 1,
      title: "Round 1",
      deadline,
      save: async () => {},
    };
    const restore = saveAndPatch([
      [Hackathon, "findById", () => makeStrictQuery(Hackathon, { _id: hackId, title: "Reminder Hack" })],
      [DeadlineReminderJob, "findOne", () => makeStrictQuery(DeadlineReminderJob, { _id: oid(), save: async () => {} })],
      [Team, "find", () => makeStrictQuery(Team, [])],
      [
        Registration,
        "find",
        () =>
          makeStrictQuery(Registration, [
            {
              _id: oid(),
              hackathon: hackId,
              status: "registered",
              team: null,
              student: { _id: studentId, name: "Solo Student", email: "solo@example.com" },
            },
          ]),
      ],
      [Submission, "find", () => makeStrictQuery(Submission, [])],
      [Submission, "findOne", () => makeStrictQuery(Submission, null)],
      [Notification, "findOne", () => makeStrictQuery(Notification, null)],
      [
        Notification,
        "create",
        async (payload) => {
          const doc = new Notification(payload);
          const vErr = doc.validateSync();
          assert.strictEqual(vErr, undefined, vErr?.message);
          createdNotifs.push(doc);
          return doc;
        },
      ],
    ]);

    try {
      const res = await deadlineReminderService.executeDeadlineReminder(roundDoc, deadline);
      assert.strictEqual(res.success, true);
      assert.strictEqual(res.notifiedCount, 1);
      assert.strictEqual(String(createdNotifs[0].recipient), String(studentId));
      assert.strictEqual(createdNotifs[0].type, "round_deadline_reminder");
    } finally {
      restore();
    }
  });

  await runTest("5. githubApiClient detects primary rate-limit message without Remaining header and submissionService strictly enforces actor OAuth", async () => {
    githubService.clearGithubCaches();
    const origFetch = global.fetch;
    let calls = 0;

    global.fetch = async () => {
      calls++;
      return {
        ok: false,
        status: 403,
        statusText: "Forbidden",
        headers: { get: () => null },
        async json() {
          return { message: "API rate limit exceeded for 203.0.113.10." };
        },
      };
    };

    try {
      await assert.rejects(
        () => githubApiClient.request("/repos/yasasswini08/AI_System_Utility_Chatbot", { maxRetries: 2, baseRetryDelayMs: 5 }),
        (e) => e.statusCode === 429 && e.errorCode === "GITHUB_RATE_LIMIT" && e.rateLimitType === "primary"
      );
      assert.strictEqual(calls, 1, "Explicit primary rate limit message must not loop retries");
    } finally {
      global.fetch = origFetch;
      githubService.clearGithubCaches();
    }

    // submissionService verifyRound2GithubPayload must NEVER use another teammate's token or unauthenticated fallback
    const hackId = oid();
    const r1Id = oid();
    const r2Id = oid();
    const teamId = oid();
    const leaderId = oid();
    const mateId = oid();
    const seenAuthTokens = [];

    process.env.GITHUB_TOKEN_ENCRYPTION_KEY =
      process.env.GITHUB_TOKEN_ENCRYPTION_KEY || "test_github_encryption_secret_distinct_key_987654";
    const encryptedLeaderToken = githubOAuthService.encryptGithubToken("gho_leader_own_token");
    const encryptedMateToken = githubOAuthService.encryptGithubToken("gho_mate_other_token");

    const restore = saveAndPatch([
      [Hackathon, "findById", () => makeStrictQuery(Hackathon, { _id: hackId, status: "ongoing", submissionStatus: "open", teamsFinalized: true, save: async () => {} })],
      [Hackathon, "findOne", () => makeStrictQuery(Hackathon, { _id: hackId, status: "ongoing", submissionStatus: "open", teamsFinalized: true, save: async () => {} })],
      [ReviewRound, "find", () => makeStrictQuery(ReviewRound, [{ _id: r1Id, roundNumber: 1, status: "completed", resultsPublished: true }, { _id: r2Id, roundNumber: 2, status: "active", submissionStatus: "open" }])],
      [ReviewRound, "findOne", () => makeStrictQuery(ReviewRound, { _id: r2Id, roundNumber: 2, status: "active", submissionStatus: "open", submissionRequirements: { github: true } })],
      [Team, "findById", () => makeStrictQuery(Team, {
        _id: teamId,
        hackathon: hackId,
        leader: { _id: leaderId, githubId: "1001", githubUsername: "leader", githubVerified: true },
        members: [{ _id: leaderId, githubId: "1001", githubUsername: "leader", githubVerified: true }, { _id: mateId, githubId: "1002", githubUsername: "mate", githubVerified: true }],
        currentQualifiedRound: 2,
        status: "finalized",
      })],
      [
        githubService,
        "analyzeRepository",
        async (_url, opts) => {
          seenAuthTokens.push(opts.authToken);
          return {
            canonicalUrl: "https://github.com/leader/app",
            owner: "leader",
            repo: "app",
            resolvedBranch: "main",
            commitSha: "abcdef1234567",
            visibility: "public",
            ownershipVerified: true,
            ownershipNote: "Verified",
            accessMethod: "oauth",
            detectedProjectFiles: [],
          };
        },
      ],
    ]);

    try {
      const subDoc = { _id: oid(), hackathon: hackId, team: teamId, roundNumber: 1, title: "R1", status: "submitted", roundSubmissions: [] };
      const teamObj = {
        _id: teamId,
        hackathon: hackId,
        leader: { _id: leaderId, githubId: "1001", githubUsername: "leader", githubVerified: true },
        members: [{ _id: leaderId, githubId: "1001", githubUsername: "leader", githubVerified: true }, { _id: mateId, githubId: "1002", githubUsername: "mate", githubVerified: true }],
        currentQualifiedRound: 2,
        roundStatus: [{ roundNumber: 1, status: "qualified" }],
        status: "finalized",
        submissionAccess: { allowMembersToEdit: true, allowMembersToSubmit: false },
        save: async () => ({}),
      };
      let leaderHasToken = false;
      const prevFetch = global.fetch;
      global.fetch = async (url) => {
        const s = String(url);
        if (s.endsWith("/user")) {
          return {
            ok: true,
            status: 200,
            headers: { get: () => null },
            async json() { return { id: 1001, login: "leader" }; },
          };
        }
        return { ok: false, status: 404, headers: { get: () => null }, async json() { return {}; } };
      };
      const subModelRestore = saveAndPatch([
        [Hackathon, "findById", () => makeStrictQuery(Hackathon, { _id: hackId, status: "ongoing", submissionStatus: "open", organizer: oid(), assignedJudges: [], teamsFinalized: true, save: async () => {} })],
        [Hackathon, "findByIdAndUpdate", async () => ({})],
        [Team, "findOne", () => makeStrictQuery(Team, teamObj)],
        [Team, "findById", () => makeStrictQuery(Team, teamObj)],
        [Team, "findByIdAndUpdate", async () => teamObj],
        [require("../models/Registration"), "findOne", () => makeStrictQuery(Registration, { _id: oid(), team: teamId, status: "registered" })],
        [require("../models/RoundResult"), "findOne", () => makeStrictQuery(null, { status: "published" })],
        [require("../models/SubmissionDelegation"), "findOne", () => makeStrictQuery(null, null)],
        [require("../models/SubmissionDelegation"), "find", () => makeStrictQuery(null, [])],
        [require("../models/ExecutionJob"), "findOne", () => makeStrictQuery(null, null)],
        [require("../models/EvaluationBatch"), "findOne", () => makeStrictQuery(null, null)],
        [
          User,
          "findById",
          (uid) =>
            makeStrictQuery(User, {
              _id: uid,
              name: "Leader",
              role: "student",
              githubVerified: true,
              githubId: "1001",
              githubUsername: "leader",
              githubTokenOwnerId: leaderHasToken ? "1001" : "",
              githubTokenScope: leaderHasToken ? "read:user repo" : "",
              githubAccessTokenEncrypted: leaderHasToken ? encryptedLeaderToken : "",
            }),
        ],
        [
          User,
          "find",
          () =>
            makeStrictQuery(User, [
              { _id: mateId, githubId: "1002", githubVerified: true, githubAccessTokenEncrypted: encryptedMateToken },
            ]),
        ],
        [Submission, "findOne", () => makeStrictQuery(Submission, subDoc)],
        [Submission, "findById", () => makeStrictQuery(Submission, subDoc)],
        [Submission, "findOneAndUpdate", (_f, u) => makeStrictQuery(Submission, { ...subDoc, ...(u?.$set || {}) })],
        [Submission, "findByIdAndUpdate", (_id, u) => makeStrictQuery(Submission, { ...subDoc, ...(u?.$set || {}) })],
        [require("../models/SubmissionAuditLog"), "create", async () => ({})],
        [require("../models/SubmissionApprovalRequest"), "find", () => makeStrictQuery(null, [])],
        [require("../models/SubmissionApprovalRequest"), "updateMany", async () => ({})],
        [require("../models/SubmissionVersion"), "countDocuments", async () => 1],
        [require("../models/SubmissionVersion"), "create", async () => ({})],
        [AuditLog, "create", async () => ({})],
        [Notification, "create", async () => ({})],
        [Notification, "insertMany", async () => []],
      ]);
      try {
        // Without leader's own token, must reject with GITHUB_OAUTH_NOT_CONNECTED (never use mateId token or "")
        await assert.rejects(
          () =>
            submissionService.submitProject(hackId, leaderId, {
              roundId: r2Id,
              roundNumber: 2,
              title: "Fallback Verify Submit",
              githubLink: "https://github.com/leader/app",
            }),
          (err) => err.statusCode === 401 && err.errorCode === "GITHUB_OAUTH_NOT_CONNECTED"
        );
        assert.deepStrictEqual(seenAuthTokens, [], "Must not invoke analyzeRepository without actor OAuth token");

        // With leader's own token, succeeds using ONLY leader's token
        leaderHasToken = true;
        await submissionService.submitProject(hackId, leaderId, {
          roundId: r2Id,
          roundNumber: 2,
          title: "Strict Actor Submit",
          githubLink: "https://github.com/leader/app",
        });
        assert.deepStrictEqual(seenAuthTokens, ["gho_leader_own_token"]);
      } finally {
        global.fetch = prevFetch;
        subModelRestore();
      }
    } finally {
      restore();
    }
  });

  console.log(`\nRESULTS: ${passed} passed, ${failed} failed out of ${passed + failed}`);
  if (failed > 0) process.exit(1);
})();
