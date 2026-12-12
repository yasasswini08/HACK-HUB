// =========================================================================
// HACKHUB — DYNAMIC MULTI-ROUND LIFECYCLE END-TO-END VERIFICATION
// =========================================================================
// Verifies:
// 1. Dynamic 2-round & 3-round timelines + proportional progress % calculation
// 2. Submission, Evaluation, & Results schedule persistence in UTC + IST reload
// 3. Schedule sequence validation & active-round edit warning (preserves submissions)
// 4. Deadline expiry closes submission window WITHOUT marking Round completed
// 5. Round N > 1 remains blocked until Round N-1 completes evaluation/qualification/results
// 6. Premature completion & out-of-order round opening blocked by backend guards
// 7. Scheduled background sweep runs cleanly without organizer open & avoids duplicate alerts
// 8. Final round completion advances hackathon lifecycleStage -> "completed"
// =========================================================================

const assert = require("assert");
const mongoose = require("mongoose");

const Hackathon = require("../models/Hackathon");
const ReviewRound = require("../models/ReviewRound");
const Submission = require("../models/Submission");
const Team = require("../models/Team");
const Registration = require("../models/Registration");
const RoundResult = require("../models/RoundResult");
const AIReport = require("../models/AIReport");
const EvaluationScore = require("../models/EvaluationScore");
const Judgment = require("../models/Judgment");
const QualificationRule = require("../models/QualificationRule");
const Notification = require("../models/Notification");
const AuditLog = require("../models/AuditLog");
const LifecycleEvent = require("../models/LifecycleEvent");

const reviewRoundService = require("../services/reviewRoundService");
const {
  reconcileRoundWindowState,
  updateRoundSchedule,
  completeReviewRound,
  parseZonedDateTime,
} = reviewRoundService;
const reviewRoundController = require("../controllers/reviewRoundController");
const { evaluateSubmissionAvailability } = require("../services/submissionService");
const roundTimerService = require("../services/roundTimerService");
const roundLifecycleService = require("../services/roundLifecycleService");
const {
  computeRoundLifecycleState,
  buildDynamicHackathonTimeline,
  startRoundEvaluation,
  markRoundEvaluationCompleted,
  markRoundQualificationCompleted,
  markRoundResultsPublishedAndComplete,
  unlockNextRound,
} = roundLifecycleService;
const rankingAdvancementService = require("../services/rankingAdvancementService");
const lifecycleService = require("../services/lifecycleService");

const oid = () => new mongoose.Types.ObjectId();

const wrapQuery = (fn) => {
  const q = {
    populate() { return q; },
    select() { return q; },
    sort() { return q; },
    limit() { return q; },
    lean() { return Promise.resolve(fn()); },
    then(res, rej) { return Promise.resolve(fn()).then(res, rej); },
    catch(rej) { return Promise.resolve(fn()).catch(rej); },
  };
  return q;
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
  console.log("Running Dynamic Multi-Round Lifecycle End-to-End Tests...\n");

  const backups = [];
  const hackStore = new Map();
  const roundStore = new Map();
  const subStore = new Map();
  const teamStore = new Map();
  const regStore = new Map();
  const resultStore = new Map();
  const aiReportStore = new Map();
  const evalScoreStore = new Map();
  const judgmentStore = new Map();
  const ruleStore = new Map();
  const notifList = [];
  const auditList = [];
  const lcEvents = [];

  const attach = (doc, map) => {
    doc.save = async function () {
      map.set(String(doc._id), doc);
      return doc;
    };
    map.set(String(doc._id), doc);
    return doc;
  };

  for (const [M, map] of [
    [Hackathon, hackStore],
    [ReviewRound, roundStore],
    [Submission, subStore],
    [Team, teamStore],
    [Registration, regStore],
    [RoundResult, resultStore],
    [AIReport, aiReportStore],
    [EvaluationScore, evalScoreStore],
    [Judgment, judgmentStore],
    [QualificationRule, ruleStore],
  ]) {
    for (const p of ["findById", "findOne", "find", "findByIdAndUpdate", "findOneAndUpdate", "updateMany", "countDocuments"]) {
      backups.push([M, p, M[p]]);
    }
    const matches = (d, filter = {}) => {
      for (const [k, v] of Object.entries(filter)) {
        if (k === "$or") continue;
        if (v && typeof v === "object" && !Array.isArray(v) && !(v instanceof mongoose.Types.ObjectId)) {
          if (v.$ne !== undefined && String(d[k] ?? "") === String(v.$ne)) return false;
          if (v.$in !== undefined && !v.$in.map(String).includes(String(d[k] ?? ""))) return false;
          if (v.$gte !== undefined && Number(d[k] ?? 0) < Number(v.$gte)) return false;
          continue;
        }
        if (String(d[k] ?? "") !== String(v ?? "")) return false;
      }
      return true;
    };
    M.findById = (id) => wrapQuery(() => map.get(String(id)) || null);
    M.findOne = (filter = {}) => wrapQuery(() => {
      for (const d of map.values()) {
        if (matches(d, filter)) return d;
      }
      return null;
    });
    M.find = (filter = {}) => wrapQuery(() => {
      const out = [];
      for (const d of map.values()) {
        if (matches(d, filter)) out.push(d);
      }
      return out.sort((a, b) => Number(a.roundNumber || 0) - Number(b.roundNumber || 0));
    });
    M.findByIdAndUpdate = (id, upd) => wrapQuery(() => {
      const d = map.get(String(id));
      if (!d) return null;
      Object.assign(d, upd.$set || upd);
      return d;
    });
    M.findOneAndUpdate = (filter = {}, upd = {}, opts = {}) => wrapQuery(() => {
      let d = null;
      for (const item of map.values()) {
        if (matches(item, filter)) {
          d = item;
          break;
        }
      }
      if (!d && opts.upsert) {
        d = { _id: oid(), ...filter };
        map.set(String(d._id), d);
      }
      if (!d) return null;
      Object.assign(d, upd.$set || upd);
      return d;
    });
    M.updateMany = async (filter = {}, upd = {}) => {
      let modifiedCount = 0;
      for (const d of map.values()) {
        if (matches(d, filter)) {
          Object.assign(d, upd.$set || upd);
          modifiedCount += 1;
        }
      }
      return { modifiedCount };
    };
    M.countDocuments = (filter = {}) => Promise.resolve(Array.from(map.values()).filter((d) => matches(d, filter)).length);
  }

  for (const [M, store] of [
    [AuditLog, auditList],
    [LifecycleEvent, lcEvents],
    [Notification, notifList],
  ]) {
    for (const p of ["create", "insertMany"]) {
      backups.push([M, p, M[p]]);
    }
    M.create = async (doc) => {
      const entry = { _id: oid(), ...doc };
      store.push(entry);
      return entry;
    };
    M.insertMany = async (docs = []) => {
      const entries = docs.map((doc) => ({ _id: oid(), ...doc }));
      store.push(...entries);
      return entries;
    };
  }

  const mockRes = () => {
    const res = { code: 200, body: null };
    res.status = (c) => { res.code = c; return res; };
    res.json = (b) => { res.body = b; return res; };
    return res;
  };

  try {
    const orgId = oid();

    await runTest("1. Dynamic timeline adapts to 2-round & 3-round configurations cleanly", async () => {
      const hack2 = { _id: oid(), title: "Frontend Sprint", lifecycleStage: "evaluation", timezone: "Asia/Kolkata" };
      const r1 = { _id: oid(), roundNumber: 1, title: "Round 1 — Idea Submission", status: "completed", lifecycleState: "completed", resultsPublished: true, isPublished: true };
      const r2 = { _id: oid(), roundNumber: 2, title: "Round 2 — Prototype Evaluation", status: "active", submissionStatus: "open", lifecycleState: "open" };
      const t2 = buildDynamicHackathonTimeline(hack2, [r1, r2], new Date(), { [String(r1._id)]: { qualifiedCount: 12 } });
      assert.strictEqual(t2.totalRounds, 2);
      assert.strictEqual(t2.rounds.length, 2);
      assert.strictEqual(t2.completedRoundsCount, 1);
      assert.strictEqual(t2.activeRound.roundNumber, 2);
      assert.strictEqual(t2.workflowSummary.totalStages, 15, "2-round hackathon must compute 6 + 4*2 + 1 = 15 workflow stages");
      assert.deepStrictEqual(
        t2.rounds[0].subStages.map((s) => s.label),
        ["Submissions Closed", "AI Evaluation", "Qualification", "Results Publication"]
      );
      assert.deepStrictEqual(
        t2.rounds[1].subStages.map((s) => s.label),
        ["Final Submissions", "Independent Jury Evaluation", "Final Results Preparation", "Final Results Publication"]
      );
      assert.strictEqual(t2.rounds[0].resultsPublicationStatus, "completed");
      assert.strictEqual(t2.hackathonCompleted, false, "Hackathon Completed must NOT be true before final round results publication");
      assert(t2.rounds[0].statusExplanation.includes("12 teams qualified for Round 2"));
      assert(t2.progressPct > 40 && t2.progressPct < 100);

      const hack3 = { _id: oid(), title: "Full-Stack Challenge", lifecycleStage: "evaluation", timezone: "Asia/Kolkata" };
      const r3_1 = { _id: oid(), roundNumber: 1, title: "Round 1 — Idea Submission", status: "active", submissionStatus: "open", lifecycleState: "open" };
      const r3_2 = { _id: oid(), roundNumber: 2, title: "Round 2 — Model Development", status: "upcoming", submissionStatus: "closed" };
      const r3_3 = { _id: oid(), roundNumber: 3, title: "Round 3 — Full-stack Final Demo", status: "upcoming", submissionStatus: "closed" };
      const t3 = buildDynamicHackathonTimeline(hack3, [r3_1, r3_2, r3_3]);
      assert.strictEqual(t3.totalRounds, 3);
      assert.strictEqual(t3.workflowSummary.totalStages, 19, "3-round hackathon must compute 6 + 4*3 + 1 = 19 workflow stages");
      assert.strictEqual(t3.rounds[1].lifecycleState, "blocked");
      assert.strictEqual(t3.rounds[2].lifecycleState, "blocked");
    });

    await runTest("2. Schedule editing persists Evaluation & Results dates in UTC/IST, validates order, and warns without invalidating submissions", async () => {
      const hack = attach({
        _id: oid(),
        organizer: orgId,
        title: "AI Modelathon",
        status: "ongoing",
        lifecycleStage: "evaluation",
        timezone: "Asia/Kolkata",
      }, hackStore);

      const round1 = attach({
        _id: oid(),
        hackathon: hack._id,
        roundNumber: 1,
        title: "Round 1 — Idea Submission",
        status: "active",
        submissionStatus: "open",
        lifecycleState: "open",
        timezone: "Asia/Kolkata",
        activatedAt: new Date(),
      }, roundStore);

      // Invalid evaluation end before evaluation start must throw 400
      await assert.rejects(
        () =>
          updateRoundSchedule(round1._id, hack._id, orgId, {
            startDate: "2026-12-12",
            startTime: "10:00",
            endDate: "2026-12-12",
            endTime: "14:00",
            evaluationStartDate: "2026-12-12",
            evaluationStartTime: "15:00",
            evaluationEndDate: "2026-12-12",
            evaluationEndTime: "14:30",
            timezone: "Asia/Kolkata",
          }),
        /Evaluation end time must be after evaluation start time/
      );

      // Valid full schedule save on active round preserves submissions & attaches warning + audit log
      const updated = await updateRoundSchedule(round1._id, hack._id, orgId, {
        startDate: "2026-12-12",
        startTime: "10:00",
        endDate: "2026-12-12",
        endTime: "14:00",
        evaluationStartDate: "2026-12-12",
        evaluationStartTime: "14:30",
        evaluationEndDate: "2026-12-12",
        evaluationEndTime: "17:00",
        resultsAnnouncementDate: "2026-12-12",
        resultsAnnouncementTime: "18:00",
        timezone: "Asia/Kolkata",
      });

      assert.strictEqual(updated.startAt.toISOString(), parseZonedDateTime("2026-12-12", "10:00", "Asia/Kolkata").toISOString());
      assert.strictEqual(updated.evaluationStartAt.toISOString(), parseZonedDateTime("2026-12-12", "14:30", "Asia/Kolkata").toISOString());
      assert.strictEqual(updated.evaluationEndAt.toISOString(), parseZonedDateTime("2026-12-12", "17:00", "Asia/Kolkata").toISOString());
      assert.strictEqual(updated.resultsAnnouncementAt.toISOString(), parseZonedDateTime("2026-12-12", "18:00", "Asia/Kolkata").toISOString());
      assert(Array.isArray(updated._scheduleWarnings) && updated._scheduleWarnings.length > 0);
      assert(auditList.some((a) => a.action === "ROUND_SCHEDULE_UPDATED"));
    });

    await runTest("3. Deadline expiry closes submission window WITHOUT prematurely completing Round 1 or unlocking Round 2", async () => {
      const startAt = new Date("2026-12-12T04:00:00.000Z");
      const endAt = new Date("2026-12-12T06:00:00.000Z");
      const evalStart = new Date("2026-12-12T07:00:00.000Z");

      const hack = attach({
        _id: oid(),
        organizer: orgId,
        title: "Buildathon",
        status: "ongoing",
        lifecycleStage: "evaluation",
        submissionStatus: "open",
        timezone: "Asia/Kolkata",
        currentReviewRound: null,
      }, hackStore);

      const round1 = attach({
        _id: oid(),
        hackathon: hack._id,
        roundNumber: 1,
        title: "Round 1 — Idea Submission",
        roundType: "preliminary",
        evaluatorType: "judge",
        status: "active",
        submissionStatus: "open",
        scheduleState: "open",
        lifecycleState: "open",
        startAt,
        endAt,
        deadline: endAt,
        evaluationStartAt: evalStart,
        autoOpenOnSchedule: false,
      }, roundStore);

      hack.currentReviewRound = round1._id;

      const round2 = attach({
        _id: oid(),
        hackathon: hack._id,
        roundNumber: 2,
        title: "Round 2 — Final Prototype",
        roundType: "final",
        status: "upcoming",
        submissionStatus: "closed",
        scheduleState: "scheduled",
        lifecycleState: "blocked",
        autoOpenOnSchedule: true,
        startAt: new Date("2026-12-12T06:10:00.000Z"),
        endAt: new Date("2026-12-12T10:00:00.000Z"),
      }, roundStore);

      // Reconcile right after Round 1 deadline (before evalStart)
      const afterDeadline = new Date("2026-12-12T06:15:00.000Z");
      await reconcileRoundWindowState(round1, hack, afterDeadline, null);
      await reconcileRoundWindowState(round2, hack, afterDeadline, round1);

      assert.strictEqual(round1.submissionStatus, "closed");
      assert.strictEqual(round1.status, "active");
      assert.strictEqual(round1.lifecycleState, "closed");
      assert.strictEqual(evaluateSubmissionAvailability(round1, hack, afterDeadline).isOpen, false);

      // Round 2 MUST remain blocked even though its scheduled startAt passed, because Round 1 is NOT completed!
      assert.strictEqual(round2.status, "upcoming");
      assert.strictEqual(round2.submissionStatus, "closed");
      assert.strictEqual(round2.lifecycleState, "blocked");
      assert(round2.blockedReason.includes("Round 1"));

      // Organizer manual open on Round 2 MUST be rejected by backend while Round 1 is active/evaluating
      const r2OpenRes = mockRes();
      await reviewRoundController.updateRoundSubmissionStatus(
        { params: { hackathonId: hack._id, roundId: round2._id }, body: { status: "open" }, user: { _id: orgId } },
        r2OpenRes
      );
      assert.strictEqual(r2OpenRes.code, 400);

      // Reconcile once evalStart is reached -> Round 1 moves cleanly to evaluating
      const atEvalStart = new Date("2026-12-12T07:05:00.000Z");
      await reconcileRoundWindowState(round1, hack, atEvalStart, null);
      assert.strictEqual(round1.lifecycleState, "evaluating");
      assert(round1.evaluationStartedAt);
    });

    await runTest("4. Premature completion blocked if submissions exist without published results; evaluation -> results publish -> Round 1 completed -> Round 2 unlocks -> Final round completes hackathon", async () => {
      const hack = attach({
        _id: oid(),
        organizer: orgId,
        title: "2-Round Finals",
        status: "ongoing",
        lifecycleStage: "evaluation",
        submissionStatus: "closed",
        timezone: "Asia/Kolkata",
      }, hackStore);

      const round1 = attach({
        _id: oid(),
        hackathon: hack._id,
        roundNumber: 1,
        title: "Round 1",
        status: "active",
        submissionStatus: "closed",
        scheduleState: "closed",
        lifecycleState: "closed",
        isPublished: false,
        resultsPublished: false,
      }, roundStore);

      const round2 = attach({
        _id: oid(),
        hackathon: hack._id,
        roundNumber: 2,
        title: "Round 2 Final",
        status: "upcoming",
        submissionStatus: "closed",
        scheduleState: "scheduled",
        lifecycleState: "blocked",
      }, roundStore);

      hack.currentReviewRound = round1._id;

      // Seed a submitted team deliverable in Round 1
      attach({
        _id: oid(),
        hackathon: hack._id,
        round: round1._id,
        roundNumber: 1,
        isLatest: true,
        status: "submitted",
      }, subStore);

      // Premature completion MUST fail with helpful prerequisite error
      await assert.rejects(
        () => completeReviewRound(round1._id, hack._id, orgId),
        /publish results before completing/i
      );

      // Start Evaluation manually -> then complete evaluation -> qualification_pending
      await startRoundEvaluation(hack._id, round1._id, orgId, "manual");
      assert.strictEqual(round1.lifecycleState, "evaluating");

      await markRoundEvaluationCompleted(hack._id, round1._id, orgId);
      assert.strictEqual(round1.lifecycleState, "qualification_pending");
      assert(round1.evaluationCompletedAt);
      assert(round1.evaluationCompletedNotifiedAt);

      // Results + qualification publish completes Round 1, unlocks Round 2, keeps Hackathon non-completed!
      const pub1 = await markRoundResultsPublishedAndComplete(hack._id, round1._id, orgId, { markCompleted: true });
      assert.strictEqual(pub1.round.status, "completed");
      assert.strictEqual(pub1.round.lifecycleState, "completed");
      assert.strictEqual(pub1.round.resultsPublished, true);
      assert.strictEqual(pub1.round.qualificationCompleted, true);
      assert.strictEqual(pub1.allRoundsCompleted, false);
      assert.notStrictEqual(pub1.hackathon.status, "completed");
      assert.strictEqual(round2.blockedReason, "");
      assert.notStrictEqual(computeRoundLifecycleState(round2, round1, hack, new Date()).lifecycleState, "blocked");

      // Now Final Round (Round 2) completes -> marks entire hackathon COMPLETED!
      round2.status = "active";
      round2.submissionStatus = "closed";
      round2.lifecycleState = "evaluating";
      await round2.save();

      const pub2 = await markRoundResultsPublishedAndComplete(hack._id, round2._id, orgId, { markCompleted: true });
      assert.strictEqual(pub2.allRoundsCompleted, true);
      assert.strictEqual(pub2.hackathon.status, "completed");
      assert.strictEqual(pub2.hackathon.lifecycleStage, "completed");
    });

    await runTest("5. Global background sweep operates offline without UI open and never sends duplicate notifications", async () => {
      const beforeNotifs = notifList.length;
      const pastStart = new Date(Date.now() - 120000);
      const pastEnd = new Date(Date.now() - 10000);

      const hack = attach({
        _id: oid(),
        organizer: orgId,
        title: "Offline Sweep Cup",
        status: "ongoing",
        lifecycleStage: "evaluation",
        submissionStatus: "closed",
        timezone: "Asia/Kolkata",
      }, hackStore);

      const round1 = attach({
        _id: oid(),
        hackathon: hack._id,
        roundNumber: 1,
        title: "Round 1 Sweep",
        roundType: "judge",
        evaluatorType: "judge",
        status: "active",
        submissionStatus: "open",
        scheduleState: "open",
        lifecycleState: "open",
        startAt: pastStart,
        endAt: pastEnd,
        deadline: pastEnd,
        autoOpenOnSchedule: false,
      }, roundStore);

      // Run global sweep twice (wait a tick for fire-and-forget notifications to flush)
      await roundTimerService.runGlobalLifecycleSweep();
      await new Promise((r) => setTimeout(r, 20));
      assert.strictEqual(round1.submissionStatus, "closed");
      assert.strictEqual(round1.status, "active");
      assert.strictEqual(round1.lifecycleState, "closed");
      assert(round1.roundClosedNotifiedAt, "roundClosedNotifiedAt idempotency timestamp must be set");

      const afterFirstSweep = notifList.length;
      await roundTimerService.runGlobalLifecycleSweep();
      await new Promise((r) => setTimeout(r, 20));
      assert.strictEqual(notifList.length, afterFirstSweep, "Second sweep must NOT dispatch duplicate notifications");
      assert(afterFirstSweep >= beforeNotifs);
    });

    await runTest("6. Six pre-round stages, N-round support (4 rounds), round-specific evaluation methods & conditional actions", async () => {
      const hack = attach({
        _id: oid(),
        organizer: orgId,
        title: "Mega N-Round Challenge",
        status: "ongoing",
        lifecycleStage: "evaluation",
        registrationStatus: "closed",
        teamsFormed: true,
        problemAllocationStatus: "confirmed",
        timezone: "Asia/Kolkata",
      }, hackStore);

      const rounds4 = [
        attach({ _id: oid(), hackathon: hack._id, roundNumber: 1, title: "Idea Screening", evaluatorType: "ai", status: "completed", lifecycleState: "completed", resultsPublished: true, isPublished: true }, roundStore),
        attach({ _id: oid(), hackathon: hack._id, roundNumber: 2, title: "Model Architecture", evaluatorType: "judge", status: "active", submissionStatus: "open", lifecycleState: "open" }, roundStore),
        attach({ _id: oid(), hackathon: hack._id, roundNumber: 3, title: "Systems Integration", evaluatorType: "hybrid", status: "upcoming", submissionStatus: "closed" }, roundStore),
        attach({ _id: oid(), hackathon: hack._id, roundNumber: 4, title: "Grand Jury Pitch", roundType: "final", evaluatorType: "judge", status: "upcoming", submissionStatus: "closed" }, roundStore),
      ];

      const tl = buildDynamicHackathonTimeline(hack, rounds4, new Date(), {
        [String(rounds4[0]._id)]: { totalEligible: 20, submittedCount: 20, evaluatedCount: 20, qualifiedCount: 10 },
        [String(rounds4[1]._id)]: { totalEligible: 10, submittedCount: 6, evaluatedCount: 0 },
      });

      // Verify exact 6 pre-round stages in canonical sequence
      assert.deepStrictEqual(
        tl.preStages.map((s) => s.label),
        [
          "Hackathon Created",
          "Registration Open",
          "Registration Closed",
          "Team Formation & Finalisation",
          "Hackathon Start",
          "Problem Allocation",
        ]
      );
      assert(tl.preStages.every((s) => s.status === "completed"));
      assert.strictEqual(tl.workflowSummary.totalStages, 6 + 4 * 4 + 1); // 6 preStages + 4 subStages*4 rounds + 1 Hackathon Completed
      assert.strictEqual(tl.totalRounds, 4);
      assert.strictEqual(tl.postStages.length, 1);
      assert.strictEqual(tl.postStages[0].label, "Hackathon Completed");

      // Verify distinct evaluation methods per round (never hardcoding AI Evaluation for human/jury rounds!)
      assert.strictEqual(tl.rounds[0].evaluationMethod, "AI Evaluation");
      assert.strictEqual(tl.rounds[0].subStages[1].label, "AI Evaluation");
      assert.strictEqual(tl.rounds[1].evaluationMethod, "Judge Evaluation");
      assert.strictEqual(tl.rounds[1].subStages[1].label, "Judge Evaluation");
      assert.strictEqual(tl.rounds[1].subStages[3].label, "Results Publication");
      assert.strictEqual(tl.rounds[1].submissionsMetrics.submittedCount, 6);
      assert.strictEqual(tl.rounds[1].submissionsMetrics.totalEligible, 10);
      assert(tl.rounds[1].availableActions.includes("close_submissions"));
      assert(!tl.rounds[1].availableActions.includes("start_ai_evaluation"), "Judge round must NOT expose AI batch trigger");

      assert.strictEqual(tl.rounds[2].evaluationMethod, "AI + Judge Evaluation");
      assert.strictEqual(tl.rounds[2].lifecycleState, "blocked");
      assert.strictEqual(tl.rounds[3].evaluationMethod, "Independent Jury Evaluation");
      assert.strictEqual(tl.rounds[3].subStages[3].label, "Final Results Publication");
      assert.strictEqual(tl.rounds[3].isFinalRound, true);
    });

    await runTest("7. Explicit unlockNextRound blocks premature unlock and transitions next round + audit log after qualification publish", async () => {
      const hack = attach({
        _id: oid(),
        organizer: orgId,
        title: "Unlock Workflow Hack",
        status: "ongoing",
        lifecycleStage: "evaluation",
        submissionStatus: "closed",
        timezone: "Asia/Kolkata",
      }, hackStore);

      const r1 = attach({
        _id: oid(),
        hackathon: hack._id,
        roundNumber: 1,
        title: "Round 1 — Idea Pitch",
        status: "active",
        submissionStatus: "closed",
        scheduleState: "closed",
        lifecycleState: "evaluating",
        resultsPublished: false,
        isPublished: false,
      }, roundStore);

      const r2 = attach({
        _id: oid(),
        hackathon: hack._id,
        roundNumber: 2,
        title: "Round 2 — Final Demo",
        status: "upcoming",
        submissionStatus: "closed",
        lifecycleState: "blocked",
        autoOpenOnSchedule: false,
        startAt: new Date(Date.now() + 3600000),
        endAt: new Date(Date.now() + 7200000),
      }, roundStore);

      attach({
        _id: oid(),
        hackathon: hack._id,
        round: r1._id,
        roundNumber: 1,
        isLatest: true,
        status: "submitted",
      }, subStore);

      // Unlocking Round 2 before Round 1 results published MUST fail
      await assert.rejects(
        () => unlockNextRound(hack._id, r1._id, orgId),
        /publish results before completing/i
      );

      // Qualification preparation MUST NOT falsely infer Published
      await markRoundQualificationCompleted(hack._id, r1._id, orgId);
      assert.strictEqual(r1.resultsPublicationStatus, "awaiting_approval");
      assert.strictEqual(r1.resultsPublished, false);
      const midTl = buildDynamicHackathonTimeline(hack, [r1, r2]);
      assert.strictEqual(midTl.rounds[0].resultsPublicationStatus, "awaiting_approval");
      assert.strictEqual(midTl.rounds[0].resultsPublicationLabel, "Awaiting Organizer Approval");
      assert.strictEqual(midTl.rounds[0].isPublished, false);

      // Publish Round 1 results without completing -> lifecycleState === "results_published", resultsPublicationStatus === "published"
      await markRoundResultsPublishedAndComplete(hack._id, r1._id, orgId, { markCompleted: false });
      assert.strictEqual(r1.lifecycleState, "results_published");
      assert.strictEqual(r1.resultsPublicationStatus, "published");
      assert.strictEqual(String(r1.resultsPublishedBy), String(orgId));
      const pubTl = buildDynamicHackathonTimeline(hack, [r1, r2]);
      assert.strictEqual(pubTl.rounds[0].nextRoundStatus, "eligible_to_unlock");

      // Prematurely marking hackathon completed while Final Round (r2) has no published results MUST be blocked
      hack.lifecycleStage = "results";
      await assert.rejects(
        () => lifecycleService.transitionLifecycle(hack._id, orgId, "completed", "Premature finish"),
        /Final round results must be published/i
      );

      // Now unlockNextRound completes r1 cleanly & unlocks r2 -> scheduled
      const res = await unlockNextRound(hack._id, r1._id, orgId);
      assert.strictEqual(res.currentRound.lifecycleState, "completed");
      assert.strictEqual(res.currentRound.resultsPublicationStatus, "completed");
      assert.strictEqual(res.nextRound.lifecycleState, "scheduled");
      assert.strictEqual(res.nextRound.blockedReason, "");
      assert(auditList.some((a) => a.action === "NEXT_ROUND_UNLOCKED"));
      assert(lcEvents.some((e) => e.eventType === "round_unlocked"));

      // Verify rankingAdvancementService.finalizeRoundQualification stays awaiting_approval without inferring published
      r2.status = "active";
      r2.submissionStatus = "closed";
      r2.lifecycleState = "evaluating";
      r2.resultsPublished = false;
      r2.isPublished = false;
      await r2.save();
      await rankingAdvancementService.finalizeRoundQualification(hack._id, r2._id, orgId, { ruleType: "top_n", topN: 5 });
      assert.strictEqual(r2.resultsPublished, false, "finalizeRoundQualification must NOT mark resultsPublished=true");
      assert.strictEqual(r2.resultsPublicationStatus, "awaiting_approval");
      assert.strictEqual(buildDynamicHackathonTimeline(hack, [r1, r2]).hackathonCompleted, false);

      // Explicitly publish Final Round results -> transitions Hackathon Completed cleanly
      await rankingAdvancementService.publishRoundResults(hack._id, r2._id, orgId);
      assert.strictEqual(r2.resultsPublished, true);
      assert.strictEqual(r2.resultsPublicationStatus, "completed");
      assert.strictEqual(buildDynamicHackathonTimeline(hack, [r1, r2]).hackathonCompleted, true);
    });
  } finally {
    for (const d of roundStore.values()) {
      roundTimerService.clearRoundTimer(d._id);
    }
    roundTimerService.stopGlobalLifecycleScheduler();
    for (const [obj, prop, orig] of backups) {
      obj[prop] = orig;
    }
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main();
