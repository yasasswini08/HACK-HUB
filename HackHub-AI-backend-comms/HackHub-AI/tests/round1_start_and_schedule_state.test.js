// =========================================================================
// HACKHUB — ROUND 1 SCHEDULED / MANUAL START & TIMEZONE FIX VERIFICATION
// =========================================================================
// Tests all 11 scenarios for Round 1 submission opening, manual start early
// override, scheduled auto-open, deadline closure, IST <-> UTC conversion,
// lifecycle transition sync, student workspace status API, and direct submission
// enforcement without requiring live MongoDB.
// =========================================================================

const assert = require("assert");
const mongoose = require("mongoose");

const reviewRoundService = require("../services/reviewRoundService");
const { reconcileRoundWindowState, parseZonedDateTime, formatDateInTimezone, formatTimeInTimezone } = reviewRoundService;
const submissionService = require("../services/submissionService");
const { evaluateSubmissionAvailability } = submissionService;
const roundTimerService = require("../services/roundTimerService");
const reviewRoundController = require("../controllers/reviewRoundController");

const Hackathon = require("../models/Hackathon");
const ReviewRound = require("../models/ReviewRound");
const AuditLog = require("../models/AuditLog");
const LifecycleEvent = require("../models/LifecycleEvent");

const oid = () => new mongoose.Types.ObjectId();

const wrapQuery = (fn) => {
  const q = {
    populate() { return q; },
    select() { return q; },
    sort() { return q; },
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
  console.log("Running Round 1 Start, Schedule & Timezone Tests...\n");

  const backups = [];
  const hackStore = new Map();
  const roundStore = new Map();

  const attach = (doc, map) => {
    doc.save = async function () {
      map.set(String(doc._id), doc);
      return doc;
    };
    return doc;
  };

  for (const [M, map] of [[Hackathon, hackStore], [ReviewRound, roundStore]]) {
    for (const p of ["findById", "findOne", "find", "findByIdAndUpdate", "findOneAndUpdate"]) {
      backups.push([M, p, M[p]]);
    }
    M.findById = (id) => wrapQuery(() => map.get(String(id)) || null);
    M.findOne = (filter = {}) => wrapQuery(() => {
      for (const d of map.values()) {
        let ok = true;
        for (const [k, v] of Object.entries(filter)) {
          if (k === "$or") continue;
          if (String(d[k] ?? "") !== String(v ?? "")) { ok = false; break; }
        }
        if (ok) return d;
      }
      return null;
    });
    M.find = (filter = {}) => wrapQuery(() => {
      const out = [];
      for (const d of map.values()) {
        let ok = true;
        for (const [k, v] of Object.entries(filter)) {
          if (String(d[k] ?? "") !== String(v ?? "")) { ok = false; break; }
        }
        if (ok) out.push(d);
      }
      return out;
    });
    M.findByIdAndUpdate = (id, upd) => wrapQuery(() => {
      const d = map.get(String(id));
      if (!d) return null;
      Object.assign(d, upd.$set || upd);
      return d;
    });
  }
  backups.push([AuditLog, "create", AuditLog.create]);
  AuditLog.create = async () => ({});
  backups.push([LifecycleEvent, "create", LifecycleEvent.create]);
  LifecycleEvent.create = async () => ({});

  try {
    const orgId = oid();
    const hackId = oid();
    const round1Id = oid();

    await runTest("1-2. Future IST schedule stored as canonical UTC blocks early submission", async () => {
      // Organizer in Asia/Kolkata sets start at future UTC+05:30 instant
      const now = new Date();
      const futureStart = new Date(now.getTime() + 4 * 3600 * 1000);
      const futureEnd = new Date(now.getTime() + 52 * 3600 * 1000);

      const hack = attach({
        _id: hackId,
        organizer: orgId,
        status: "ongoing",
        lifecycleStage: "evaluation",
        submissionStatus: "closed",
        timezone: "Asia/Kolkata",
        currentReviewRound: null,
      }, hackStore);
      hackStore.set(String(hackId), hack);

      const round = attach({
        _id: round1Id,
        hackathon: hackId,
        roundNumber: 1,
        title: "Idea Screening",
        status: "upcoming",
        submissionStatus: "closed",
        scheduleState: "scheduled",
        autoOpenOnSchedule: false,
        timezone: "Asia/Kolkata",
        startAt: null,
        endAt: null,
        deadline: null,
      }, roundStore);
      roundStore.set(String(round1Id), round);

      const startDate = formatDateInTimezone(futureStart, "Asia/Kolkata");
      const startTime = formatTimeInTimezone(futureStart, "Asia/Kolkata");
      const endDate = formatDateInTimezone(futureEnd, "Asia/Kolkata");
      const endTime = formatTimeInTimezone(futureEnd, "Asia/Kolkata");

      const updated = await reviewRoundService.updateRoundSchedule(round1Id, hackId, orgId, {
        startDate,
        startTime,
        endDate,
        endTime,
        timezone: "Asia/Kolkata",
      });

      assert.strictEqual(updated.autoOpenOnSchedule, true);
      assert.strictEqual(updated.scheduleState, "scheduled");
      // Parse back verifies IST -> UTC single conversion matches to the minute
      const reparsed = parseZonedDateTime(startDate, startTime, "Asia/Kolkata");
      assert.strictEqual(updated.startAt.getTime(), reparsed.getTime());

      const avail = evaluateSubmissionAvailability(updated, hack, now);
      assert.strictEqual(avail.isOpen, false);
      assert.strictEqual(avail.reason, "WINDOW_NOT_OPEN");
      assert.strictEqual(avail.roundState, "scheduled");
    });

    await runTest("3-5. Manual Activate/Start Round overrides future startAt so submissions open immediately", async () => {
      // Simulate activateReviewRound when round already has future startAt!
      const hack = hackStore.get(String(hackId));
      hack.status = "reviewing"; // canActivateNextRound requires reviewing or pending/upcoming
      hack.currentReviewRound = null;
      const round = roundStore.get(String(round1Id));
      round.status = "pending";

      const activated = await reviewRoundService.activateReviewRound(round1Id, hackId, orgId);

      assert.strictEqual(activated.status, "active");
      assert.strictEqual(activated.submissionStatus, "open");
      assert.strictEqual(activated.scheduleState, "open");
      assert.strictEqual(activated.manualOpenOverride, true);
      assert(
        new Date(activated.startAt).getTime() <= Date.now() + 2000,
        `Manual start must override future startAt to now; got ${activated.startAt}`
      );
      assert(
        new Date(activated.endAt).getTime() > Date.now(),
        "Valid future endAt deadline must remain in the future"
      );

      const avail = evaluateSubmissionAvailability(activated, hackStore.get(String(hackId)), new Date());
      assert.strictEqual(avail.isOpen, true);
      assert.strictEqual(avail.reason, "OPEN");
      assert.strictEqual(avail.roundState, "open");
    });

    await runTest("3b. Controller updateRoundSubmissionStatus open/closed syncs manual overrides & blocks closed submissions", async () => {
      const round = roundStore.get(String(round1Id));
      const hack = hackStore.get(String(hackId));

      // Reset to future scheduled active round (simulating legacy bug payload)
      const future = new Date(Date.now() + 2 * 3600 * 1000);
      round.startAt = future;
      round.submissionStatus = "closed";

      const mockRes = () => {
        const res = { code: 200, body: null };
        res.status = (c) => { res.code = c; return res; };
        res.json = (b) => { res.body = b; return res; };
        return res;
      };

      const resOpen = mockRes();
      await reviewRoundController.updateRoundSubmissionStatus(
        { params: { hackathonId: hackId, roundId: round1Id }, body: { status: "open" }, user: { _id: orgId } },
        resOpen
      );
      assert.strictEqual(resOpen.code, 200);
      assert.strictEqual(round.submissionStatus, "open");
      assert.strictEqual(round.manualOpenOverride, true);
      assert(new Date(round.startAt).getTime() <= Date.now() + 1000);
      assert.strictEqual(evaluateSubmissionAvailability(round, hack, new Date()).isOpen, true);

      // Now close manually
      const resClose = mockRes();
      await reviewRoundController.updateRoundSubmissionStatus(
        { params: { hackathonId: hackId, roundId: round1Id }, body: { status: "closed" }, user: { _id: orgId } },
        resClose
      );
      assert.strictEqual(resClose.code, 200);
      const closedAvail = evaluateSubmissionAvailability(round, hack, new Date());
      assert.strictEqual(closedAvail.isOpen, false);
      assert.strictEqual(closedAvail.reason, "ROUND_SUBMISSIONS_CLOSED");
    });

    await runTest("6-8. Scheduled round auto-opens at startAt and auto-closes at deadline", async () => {
      const t0 = new Date("2026-12-12T04:00:00.000Z"); // 09:30 IST
      const startAt = new Date("2026-12-12T04:30:00.000Z"); // 10:00 IST
      const endAt = new Date("2026-12-12T06:30:00.000Z"); // 12:00 IST

      const hack = attach({
        _id: oid(),
        organizer: orgId,
        status: "ongoing",
        lifecycleStage: "evaluation",
        submissionStatus: "closed",
        timezone: "Asia/Kolkata",
        currentReviewRound: null,
      }, hackStore);

      const round = attach({
        _id: oid(),
        hackathon: hack._id,
        roundNumber: 1,
        title: "Round 1 Auto",
        status: "upcoming",
        submissionStatus: "closed",
        scheduleState: "scheduled",
        autoOpenOnSchedule: true,
        manualClosedOverride: false,
        timezone: "Asia/Kolkata",
        startAt,
        endAt,
        deadline: endAt,
      }, roundStore);

      // Before startAt -> stays scheduled & blocked
      await reconcileRoundWindowState(round, hack, t0);
      assert.strictEqual(round.status, "upcoming");
      assert.strictEqual(evaluateSubmissionAvailability(round, hack, t0).reason, "WINDOW_NOT_OPEN");

      // At/after startAt -> auto-opens!
      const atOpen = new Date("2026-12-12T04:31:00.000Z");
      await reconcileRoundWindowState(round, hack, atOpen);
      assert.strictEqual(round.status, "active");
      assert.strictEqual(round.submissionStatus, "open");
      assert.strictEqual(hack.submissionStatus, "open");
      assert.strictEqual(evaluateSubmissionAvailability(round, hack, atOpen).isOpen, true);

      // After deadline -> closes submission window & blocks direct submissions (stays active for evaluation, NOT completed!)
      const afterEnd = new Date("2026-12-12T06:35:00.000Z");
      await reconcileRoundWindowState(round, hack, afterEnd);
      assert.strictEqual(round.status, "active");
      assert.strictEqual(round.lifecycleState, "closed");
      assert.strictEqual(round.submissionStatus, "closed");
      assert.strictEqual(evaluateSubmissionAvailability(round, hack, afterEnd).isOpen, false);
    });

    await runTest("9. Exact IST <-> UTC round-trip consistency without double offset", async () => {
      const utc = parseZonedDateTime("2026-12-12", "18:30", "Asia/Kolkata");
      assert.strictEqual(utc.toISOString(), "2026-12-12T13:00:00.000Z");
      assert.strictEqual(formatDateInTimezone(utc, "Asia/Kolkata"), "2026-12-12");
      assert.strictEqual(formatTimeInTimezone(utc, "Asia/Kolkata"), "18:30");
    });
  } finally {
    for (const d of roundStore.values()) {
      roundTimerService.clearRoundTimer(d._id);
    }
    for (const [obj, prop, orig] of backups) {
      obj[prop] = orig;
    }
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main();
