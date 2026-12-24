// =========================================================================
// HACKHUB — END-TO-END SCHEDULE SYNCHRONIZATION REGRESSION SUITE
// =========================================================================
// Covers Test Groups A through G using isolated in-memory Mongoose stores
// and deterministic fake clocks (zero live DB / zero external network calls):
//   Group A — Initial configuration (Hackathon Config <-> Lifecycle <-> Rounds <-> Readiness)
//   Group B — Multi-round schedule isolation & stable ID mapping
//   Group C — Bidirectional schedule updates & background timer/reminder resync
//   Group D — Missing configuration ("Not Configured", zero synthetic fallback defaults)
//   Group E — IANA Timezone synchronization & UTC date-boundary equivalence
//   Group F — Active / closed / qualified / published / completed edit safety
//   Group G — Background scheduler activation, closure & stale job immunity
// =========================================================================

const assert = require("assert");
const mongoose = require("mongoose");

const Hackathon = require("../models/Hackathon");
const ReviewRound = require("../models/ReviewRound");
const Team = require("../models/Team");
const Registration = require("../models/Registration");
const ProblemStatement = require("../models/ProblemStatement");
const Submission = require("../models/Submission");
const AIReport = require("../models/AIReport");
const RoundResult = require("../models/RoundResult");
const EvaluationBatch = require("../models/EvaluationBatch");
const EvaluationException = require("../models/EvaluationException");
const QualificationRule = require("../models/QualificationRule");
const AuditLog = require("../models/AuditLog");
const LifecycleEvent = require("../models/LifecycleEvent");
const Notification = require("../models/Notification");
const DeadlineReminderJob = require("../models/DeadlineReminderJob");
const ExecutionJob = require("../models/ExecutionJob");
const MentorFeedback = require("../models/MentorFeedback");
const User = require("../models/User");

const reviewRoundService = require("../services/reviewRoundService");
const roundLifecycleService = require("../services/roundLifecycleService");
const evaluationCenterService = require("../services/evaluationCenterService");
const lifecycleService = require("../services/lifecycleService");
const roundTimerService = require("../services/roundTimerService");
const deadlineReminderService = require("../services/deadlineReminderService");
const hackathonController = require("../controllers/hackathonController");

const oid = () => new mongoose.Types.ObjectId();

const clonePlain = (obj) => {
  if (obj === null || typeof obj !== "object") return obj;
  if (obj instanceof Date) return new Date(obj.getTime());
  if (obj instanceof mongoose.Types.ObjectId) return obj;
  if (Array.isArray(obj)) return obj.map(clonePlain);
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === "function") continue;
    out[k] = clonePlain(v);
  }
  return out;
};

const getVal = (doc, path) => {
  let cur = doc;
  for (const p of String(path).split(".")) {
    if (cur === null || cur === undefined) return undefined;
    cur = cur[p];
  }
  return cur;
};

const eqVal = (a, b) => {
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  if (a === undefined || a === null) return b === undefined || b === null;
  if (b === undefined || b === null) return false;
  return String(a) === String(b);
};

const matchesFilter = (doc, filter = {}) => {
  if (!doc) return false;
  for (const [k, cond] of Object.entries(filter || {})) {
    if (k === "$or") {
      if (!Array.isArray(cond) || !cond.some((sub) => matchesFilter(doc, sub))) return false;
      continue;
    }
    if (k === "$and") {
      if (!Array.isArray(cond) || !cond.every((sub) => matchesFilter(doc, sub))) return false;
      continue;
    }
    const v = getVal(doc, k);
    if (
      cond &&
      typeof cond === "object" &&
      !(cond instanceof Date) &&
      !(cond instanceof mongoose.Types.ObjectId) &&
      !Array.isArray(cond)
    ) {
      if ("$ne" in cond && eqVal(v, cond.$ne)) return false;
      if ("$nin" in cond && cond.$nin.some((x) => eqVal(v, x))) return false;
      if ("$in" in cond && !cond.$in.some((x) => eqVal(v, x))) return false;
      if ("$exists" in cond && Boolean(cond.$exists) !== (v !== undefined)) return false;
      if ("$gte" in cond && !(new Date(v).getTime() >= new Date(cond.$gte).getTime())) return false;
      if ("$lte" in cond && !(new Date(v).getTime() <= new Date(cond.$lte).getTime())) return false;
      continue;
    }
    if (cond === null) {
      if (v !== null && v !== undefined) return false;
      continue;
    }
    if (Array.isArray(v)) {
      if (!v.some((item) => eqVal(item?._id || item, cond))) return false;
      continue;
    }
    if (!eqVal(v, cond)) return false;
  }
  return true;
};

const applyUpdate = (doc, upd = {}) => {
  if (upd.$set) {
    for (const [k, v] of Object.entries(upd.$set)) doc[k] = v;
  }
  if (upd.$setOnInsert && doc.__isNew) {
    for (const [k, v] of Object.entries(upd.$setOnInsert)) {
      if (doc[k] === undefined) doc[k] = v;
    }
  }
  for (const [k, v] of Object.entries(upd)) {
    if (k.startsWith("$")) continue;
    doc[k] = v;
  }
  doc.updatedAt = new Date();
};

const stores = {
  hack: new Map(),
  round: new Map(),
  team: new Map(),
  reg: new Map(),
  sub: new Map(),
  report: new Map(),
  result: new Map(),
  batch: new Map(),
  exc: new Map(),
  qualRule: new Map(),
  reminder: new Map(),
  execJob: new Map(),
  mentor: new Map(),
  prob: new Map(),
  user: new Map(),
};

const attachSave = (doc, map) => {
  doc.save = async function () {
    doc.updatedAt = new Date();
    map.set(String(doc._id), doc);
    return doc;
  };
  return doc;
};

const wrapQuery = (fn) => {
  const q = {
    _lean: false,
    _sort: null,
    populate() { return q; },
    select() { return q; },
    sort(spec) { q._sort = spec; return q; },
    limit() { return q; },
    skip() { return q; },
    lean() { q._lean = true; return q; },
    exec() { return Promise.resolve(run()); },
    then(res, rej) { return Promise.resolve(run()).then(res, rej); },
    catch(rej) { return Promise.resolve(run()).catch(rej); },
  };
  const run = () => {
    let res = fn();
    if (Array.isArray(res) && q._sort) {
      const entries = Object.entries(q._sort);
      res = [...res].sort((a, b) => {
        for (const [field, dir] of entries) {
          const av = getVal(a, field);
          const bv = getVal(b, field);
          if (typeof av === "number" && typeof bv === "number") {
            if (av !== bv) return dir < 0 ? bv - av : av - bv;
          } else {
            const cmp = String(av ?? "").localeCompare(String(bv ?? ""), undefined, { numeric: true });
            if (cmp !== 0) return dir < 0 ? -cmp : cmp;
          }
        }
        return 0;
      });
    }
    if (Array.isArray(res)) return res.map((r) => (q._lean ? clonePlain(r) : r));
    if (res && q._lean) return clonePlain(res);
    return res;
  };
  return q;
};

const backups = [];
const auditLogs = [];
const lifecycleEvents = [];
const notifications = [];

function installMocks() {
  const mockModel = (Model, map) => {
    for (const p of [
      "findById", "findOne", "find", "create", "findByIdAndUpdate",
      "findOneAndUpdate", "updateOne", "updateMany", "deleteOne", "deleteMany", "countDocuments",
    ]) {
      backups.push([Model, p, Model[p]]);
    }
    Model.findById = (id) => wrapQuery(() => (id ? map.get(String(id)) || null : null));
    Model.findOne = (filter = {}) => wrapQuery(() => {
      for (const d of map.values()) if (matchesFilter(d, filter)) return d;
      return null;
    });
    Model.find = (filter = {}) => wrapQuery(() => {
      const out = [];
      for (const d of map.values()) if (matchesFilter(d, filter)) out.push(d);
      return out;
    });
    Model.create = async (payload) => {
      const items = Array.isArray(payload) ? payload : [payload];
      const created = items.map((item) => {
        const doc = attachSave({ _id: oid(), createdAt: new Date(), updatedAt: new Date(), ...clonePlain(item) }, map);
        map.set(String(doc._id), doc);
        return doc;
      });
      return Array.isArray(payload) ? created : created[0];
    };
    Model.findByIdAndUpdate = (id, upd = {}) => wrapQuery(() => {
      const d = map.get(String(id));
      if (!d) return null;
      applyUpdate(d, upd);
      map.set(String(d._id), d);
      return d;
    });
    Model.findOneAndUpdate = (filter = {}, upd = {}, opts = {}) => wrapQuery(() => {
      let target = null;
      for (const d of map.values()) {
        if (matchesFilter(d, filter)) {
          target = d;
          break;
        }
      }
      if (!target && opts.upsert) {
        const seed = { _id: oid(), createdAt: new Date(), updatedAt: new Date(), __isNew: true };
        for (const [k, v] of Object.entries(filter || {})) {
          if (!k.startsWith("$") && (typeof v !== "object" || v instanceof mongoose.Types.ObjectId)) {
            seed[k] = v;
          }
        }
        target = attachSave(seed, map);
        applyUpdate(target, upd);
        delete target.__isNew;
        map.set(String(target._id), target);
        return target;
      }
      if (!target) return null;
      applyUpdate(target, upd);
      return target;
    });
    Model.updateOne = async (filter = {}, upd = {}) => {
      for (const d of map.values()) {
        if (matchesFilter(d, filter)) {
          applyUpdate(d, upd);
          return { modifiedCount: 1 };
        }
      }
      return { modifiedCount: 0 };
    };
    Model.updateMany = async (filter = {}, upd = {}) => {
      let count = 0;
      for (const d of map.values()) {
        if (matchesFilter(d, filter)) {
          applyUpdate(d, upd);
          count++;
        }
      }
      return { modifiedCount: count };
    };
    Model.deleteOne = async (filter = {}) => {
      for (const [id, d] of map.entries()) {
        if (matchesFilter(d, filter)) {
          map.delete(id);
          return { deletedCount: 1 };
        }
      }
      return { deletedCount: 0 };
    };
    Model.deleteMany = async (filter = {}) => {
      let c = 0;
      for (const [id, d] of [...map.entries()]) {
        if (matchesFilter(d, filter)) {
          map.delete(id);
          c++;
        }
      }
      return { deletedCount: c };
    };
    Model.countDocuments = async (filter = {}) => {
      let c = 0;
      for (const d of map.values()) if (matchesFilter(d, filter)) c++;
      return c;
    };
  };

  mockModel(Hackathon, stores.hack);
  mockModel(ReviewRound, stores.round);
  mockModel(Team, stores.team);
  mockModel(Registration, stores.reg);
  mockModel(Submission, stores.sub);
  mockModel(AIReport, stores.report);
  mockModel(RoundResult, stores.result);
  mockModel(EvaluationBatch, stores.batch);
  mockModel(EvaluationException, stores.exc);
  mockModel(QualificationRule, stores.qualRule);
  mockModel(DeadlineReminderJob, stores.reminder);
  mockModel(ExecutionJob, stores.execJob);
  mockModel(MentorFeedback, stores.mentor);
  mockModel(ProblemStatement, stores.prob);
  mockModel(User, stores.user);

  const mockAuditLog = {
    create: async (p) => { const d = { _id: oid(), createdAt: new Date(), ...p }; auditLogs.push(d); return d; },
  };
  backups.push([AuditLog, "create", AuditLog.create]);
  AuditLog.create = mockAuditLog.create;

  backups.push([LifecycleEvent, "create", LifecycleEvent.create]);
  LifecycleEvent.create = async (p) => {
    const items = Array.isArray(p) ? p : [p];
    const out = items.map((x) => { const d = { _id: oid(), createdAt: new Date(), ...x }; lifecycleEvents.push(d); return d; });
    return Array.isArray(p) ? out : out[0];
  };

  backups.push([Notification, "findOne", Notification.findOne]);
  backups.push([Notification, "create", Notification.create]);
  Notification.findOne = (filter = {}) => wrapQuery(() => {
    for (const d of notifications) if (matchesFilter(d, filter)) return d;
    return null;
  });
  Notification.create = async (p) => {
    const items = Array.isArray(p) ? p : [p];
    const out = items.map((x) => { const d = { _id: oid(), createdAt: new Date(), ...x }; notifications.push(d); return d; });
    return Array.isArray(p) ? out : out[0];
  };
}

function uninstallMocks() {
  roundTimerService.clearAllRoundTimers();
  while (backups.length) {
    const [obj, prop, orig] = backups.pop();
    obj[prop] = orig;
  }
}

function resetStores() {
  roundTimerService.clearAllRoundTimers();
  for (const m of Object.values(stores)) m.clear();
  auditLogs.length = 0;
  lifecycleEvents.length = 0;
  notifications.length = 0;
}

const RealDate = Date;
function withFakeClock(isoOrMs, fn) {
  let fixedMs = typeof isoOrMs === "number" ? isoOrMs : new RealDate(isoOrMs).getTime();
  function FakeDate(...args) {
    if (args.length === 0) return new RealDate(fixedMs);
    return new RealDate(...args);
  }
  FakeDate.now = () => fixedMs;
  FakeDate.UTC = RealDate.UTC;
  FakeDate.parse = RealDate.parse;
  FakeDate.prototype = RealDate.prototype;
  FakeDate.advance = (ms) => { fixedMs += ms; };
  global.Date = FakeDate;
  return Promise.resolve()
    .then(() => fn(FakeDate))
    .finally(() => { global.Date = RealDate; });
}

function makeRes() {
  const out = { statusCode: 200, body: null };
  return {
    out,
    status(c) { out.statusCode = c; return this; },
    json(b) { out.body = b; return this; },
  };
}

async function seedTestHackathon({
  timezone = "Asia/Kolkata",
  hackathonType = "full_stack",
  numberOfRounds = 3,
  lifecycleStage = "hackathon_active",
  registrationStartAt = new RealDate("2026-12-20T04:30:00.000Z"),
  registrationDeadline = new RealDate("2026-12-22T12:30:00.000Z"),
  hackathonStart = new RealDate("2026-12-25T03:30:00.000Z"),
  hackathonEnd = new RealDate("2026-12-28T14:30:00.000Z"),
} = {}) {
  const org = await User.create({ name: "Organizer", email: "org@hackhub.test", role: "organizer" });
  const lead = await User.create({ name: "Lead", email: "lead@hackhub.test", role: "student" });
  const hack = await Hackathon.create({
    title: "SyncTest HackHub 2026",
    organizer: org._id,
    timezone,
    hackathonType,
    numberOfRounds,
    status: "ongoing",
    registrationStatus: "closed",
    lifecycleStage,
    registrationStartAt,
    registrationDeadline,
    hackathonStart,
    hackathonEnd,
    submissionStatus: "closed",
    teamsFormed: true,
    problemAllocationStatus: "confirmed",
  });
  const team = await Team.create({
    hackathon: hack._id,
    teamNumber: 1,
    teamName: "Sync Team",
    leader: lead._id,
    members: [lead._id],
    status: "active",
    isFinalized: true,
    currentQualifiedRound: 1,
  });
  const rounds = await reviewRoundService.ensureHackathonRounds(hack._id, org._id);
  return { org, lead, hack, team, rounds };
}

let passed = 0;
let failed = 0;

async function runTest(name, fn) {
  resetStores();
  try {
    await fn();
    passed++;
    console.log(`  PASS: ${name}`);
  } catch (err) {
    failed++;
    console.error(`  FAIL: ${name}: ${err.message}`);
    console.error(err.stack);
  }
}

async function main() {
  console.log("=========================================================================");
  console.log("  HACKHUB — END-TO-END SCHEDULE SYNCHRONIZATION REGRESSION SUITE         ");
  console.log("=========================================================================\n");

  installMocks();

  try {
    // ─────────────────────────────────────────────────────────────────
    // TEST A — Initial Configuration
    // ─────────────────────────────────────────────────────────────────
    await runTest("Test A: Initial 10:00 AM Round 1 schedule persists and reflects identically across Configuration, Lifecycle, Rounds, and Readiness", async () => {
      await withFakeClock("2026-12-25T02:00:00.000Z", async () => {
        const { org, hack, rounds } = await seedTestHackathon({ timezone: "Asia/Kolkata" });
        const r1 = rounds.find((r) => r.roundNumber === 1);
        assert.ok(r1, "Round 1 must exist");

        // Freshly created rounds must NOT invent fake timestamps
        assert.strictEqual(r1.startAt, null);
        assert.strictEqual(r1.endAt, null);
        assert.strictEqual(r1.deadline, null);
        assert.strictEqual(r1.startDate, "");
        assert.strictEqual(r1.startTime, "");

        // Configure Round 1: 10:00 AM -> 2:00 PM IST on 2026-12-26
        const updated = await reviewRoundService.updateRoundSchedule(r1._id, hack._id, org._id, {
          startDate: "2026-12-26",
          startTime: "10:00",
          endDate: "2026-12-26",
          endTime: "14:00",
          timezone: "Asia/Kolkata",
        });

        const expectedStartIso = "2026-12-26T04:30:00.000Z";
        const expectedEndIso = "2026-12-26T08:30:00.000Z";
        assert.strictEqual(new RealDate(updated.startAt).toISOString(), expectedStartIso);
        assert.strictEqual(new RealDate(updated.endAt).toISOString(), expectedEndIso);
        assert.strictEqual(new RealDate(updated.deadline).toISOString(), expectedEndIso);
        assert.strictEqual(updated.startDate, "2026-12-26");
        assert.strictEqual(updated.startTime, "10:00");
        assert.strictEqual(updated.endDate, "2026-12-26");
        assert.strictEqual(updated.endTime, "14:00");

        // Verify Rounds & Submissions retrieval
        const fetchedRounds = await reviewRoundService.getReviewRounds(hack._id, org._id);
        const f1 = fetchedRounds.find((r) => String(r._id) === String(r1._id));
        assert.strictEqual(new RealDate(f1.startAt).toISOString(), expectedStartIso);
        assert.strictEqual(new RealDate(f1.endAt).toISOString(), expectedEndIso);
        assert.strictEqual(f1.startTime, "10:00");
        assert.strictEqual(f1.endTime, "14:00");

        // Verify Lifecycle Timeline retrieval
        const timeline = await roundLifecycleService.getHackathonLifecycleTimeline(hack._id);
        const tl1 = timeline.rounds.find((r) => String(r._id) === String(r1._id));
        assert.strictEqual(tl1.scheduleConfigured, true);
        assert.strictEqual(tl1.startAt, expectedStartIso);
        assert.strictEqual(tl1.endAt, expectedEndIso);
        assert.strictEqual(tl1.deadline, expectedEndIso);
        assert.strictEqual(tl1.startDate, "2026-12-26");
        assert.strictEqual(tl1.startTime, "10:00");
        assert.strictEqual(tl1.endTime, "14:00");

        // Verify Round Readiness consumes the same schedule without inventing rubric readiness
        const readyRes = await evaluationCenterService.getEvaluationReadiness(hack._id, String(r1._id), org);
        assert.strictEqual(readyRes.round.scheduleConfigured, true);
        assert.strictEqual(readyRes.readiness.scheduleConfigured, true);
        assert.strictEqual(readyRes.readiness.schedule.configured, true);
        assert.strictEqual(readyRes.readiness.schedule.startAt, expectedStartIso);
        assert.strictEqual(readyRes.readiness.schedule.endAt, expectedEndIso);
        assert.strictEqual(readyRes.readiness.schedule.timezone, "Asia/Kolkata");
        assert.strictEqual(readyRes.readiness.canStart, false, "Schedule alone must NOT mark round ready to evaluate");
      });
    });

    // ─────────────────────────────────────────────────────────────────
    // TEST B — Multiple Rounds
    // ─────────────────────────────────────────────────────────────────
    await runTest("Test B: Multi-round schedules map by stable ID without cross-round leakage", async () => {
      await withFakeClock("2026-12-25T02:00:00.000Z", async () => {
        const { org, hack, rounds } = await seedTestHackathon({ timezone: "Asia/Kolkata" });
        const [r1, r2, r3] = rounds;

        await reviewRoundService.updateRoundSchedule(r1._id, hack._id, org._id, {
          startDate: "2026-12-26", startTime: "10:00", endDate: "2026-12-26", endTime: "14:00", timezone: "Asia/Kolkata",
        });
        await reviewRoundService.updateRoundSchedule(r2._id, hack._id, org._id, {
          startDate: "2026-12-26", startTime: "16:00", endDate: "2026-12-26", endTime: "19:00", timezone: "Asia/Kolkata",
        });
        await reviewRoundService.updateRoundSchedule(r3._id, hack._id, org._id, {
          startDate: "2026-12-27", startTime: "10:00", endDate: "2026-12-27", endTime: "13:00", timezone: "Asia/Kolkata",
        });

        const fetched = await reviewRoundService.getReviewRounds(hack._id, org._id);
        const timeline = await roundLifecycleService.getHackathonLifecycleTimeline(hack._id);

        for (const r of [r1, r2, r3]) {
          const fromList = fetched.find((x) => String(x._id) === String(r._id));
          const fromTl = timeline.rounds.find((x) => String(x._id) === String(r._id));
          const fromReadiness = await evaluationCenterService.getEvaluationReadiness(hack._id, String(r._id), org);
          assert.strictEqual(fromList.roundNumber, r.roundNumber);
          assert.strictEqual(fromTl.roundNumber, r.roundNumber);
          assert.strictEqual(new RealDate(fromList.startAt).toISOString(), fromTl.startAt);
          assert.strictEqual(new RealDate(fromList.endAt).toISOString(), fromTl.endAt);
          assert.strictEqual(fromReadiness.readiness.schedule.startAt, fromTl.startAt);
          assert.strictEqual(fromReadiness.readiness.schedule.endAt, fromTl.endAt);
        }

        assert.strictEqual(fetched[0].startTime, "10:00");
        assert.strictEqual(fetched[1].startTime, "16:00");
        assert.strictEqual(fetched[2].startDate, "2026-12-27");
        assert.strictEqual(fetched[2].startTime, "10:00");
      });
    });

    // ─────────────────────────────────────────────────────────────────
    // TEST C — Schedule Updates & Job Cancellation
    // ─────────────────────────────────────────────────────────────────
    await runTest("Test C: Updating Round 1 from 10:00 AM to 11:00 AM syncs derived strings, readiness, and cancels old reminder job", async () => {
      await withFakeClock("2026-12-25T02:00:00.000Z", async () => {
        const { org, hack, rounds } = await seedTestHackathon({ timezone: "Asia/Kolkata" });
        const r1 = rounds[0];

        await reviewRoundService.updateRoundSchedule(r1._id, hack._id, org._id, {
          startDate: "2026-12-26", startTime: "10:00", endDate: "2026-12-26", endTime: "14:00", timezone: "Asia/Kolkata",
        });

        const oldJob = await DeadlineReminderJob.create({
          hackathon: hack._id,
          round: r1._id,
          roundNumber: 1,
          roundTitle: r1.title,
          targetDeadline: new RealDate("2026-12-26T08:30:00.000Z"),
          scheduledFor: new RealDate("2026-12-26T08:20:00.000Z"),
          status: "scheduled",
        });

        // Edit via ISO timestamps only (like StageScheduleEditorModal / Hackathon Configuration)
        await reviewRoundService.updateRoundSchedule(r1._id, hack._id, org._id, {
          startAt: "2026-12-26T05:30:00.000Z", // 11:00 AM IST
          endAt: "2026-12-26T09:30:00.000Z",   // 3:00 PM IST
          timezone: "Asia/Kolkata",
        });

        const [fetched, timeline, readyRes] = await Promise.all([
          reviewRoundService.getReviewRounds(hack._id, org._id),
          roundLifecycleService.getHackathonLifecycleTimeline(hack._id),
          evaluationCenterService.getEvaluationReadiness(hack._id, String(r1._id), org),
        ]);

        const f1 = fetched.find((r) => String(r._id) === String(r1._id));
        const tl1 = timeline.rounds.find((r) => String(r._id) === String(r1._id));
        assert.strictEqual(f1.startTime, "11:00");
        assert.strictEqual(f1.endTime, "15:00");
        assert.strictEqual(tl1.startTime, "11:00");
        assert.strictEqual(tl1.endTime, "15:00");
        assert.strictEqual(tl1.startAt, "2026-12-26T05:30:00.000Z");
        assert.strictEqual(readyRes.readiness.schedule.startAt, "2026-12-26T05:30:00.000Z");
        assert.strictEqual(readyRes.readiness.schedule.endAt, "2026-12-26T09:30:00.000Z");

        const reloadedOldJob = await DeadlineReminderJob.findById(oldJob._id);
        assert.strictEqual(reloadedOldJob.status, "cancelled", "Old deadline reminder job must be cancelled on reschedule");
      });
    });

    // ─────────────────────────────────────────────────────────────────
    // TEST D — Missing Configuration
    // ─────────────────────────────────────────────────────────────────
    await runTest("Test D: Unconfigured round shows Not Configured, invents no defaults, and cannot auto-activate", async () => {
      await withFakeClock("2026-12-26T06:00:00.000Z", async () => {
        const { org, hack, rounds } = await seedTestHackathon({
          timezone: "Asia/Kolkata",
          lifecycleStage: "evaluation",
        });
        const r1 = rounds[0];
        // Even if stale scheduleState or autoOpenOnSchedule were left behind without timestamps
        r1.scheduleState = "scheduled";
        r1.autoOpenOnSchedule = true;
        await r1.save();

        const opened = await roundTimerService.autoOpenScheduledRound(r1._id);
        assert.strictEqual(opened, false, "Unconfigured round must NEVER auto-activate");

        await reviewRoundService.reconcileRoundWindowState(r1, hack, new Date());
        assert.strictEqual(r1.status, "upcoming");
        assert.strictEqual(r1.autoOpenOnSchedule, false);

        const timeline = await roundLifecycleService.getHackathonLifecycleTimeline(hack._id);
        const tl1 = timeline.rounds[0];
        assert.strictEqual(tl1.scheduleConfigured, false);
        assert.strictEqual(tl1.startAt, null);
        assert.strictEqual(tl1.endAt, null);
        assert.strictEqual(tl1.startDate, "");
        assert.strictEqual(tl1.lifecycleState, "draft");

        const readyResD = await evaluationCenterService.getEvaluationReadiness(hack._id, String(r1._id), org);
        assert.strictEqual(readyResD.readiness.scheduleConfigured, false);
        assert.strictEqual(readyResD.readiness.schedule.configured, false);
        assert.ok(readyResD.readiness.scheduleWarnings.length > 0);
      });
    });

    // ─────────────────────────────────────────────────────────────────
    // TEST E — Timezone & Midnight Date Boundaries
    // ─────────────────────────────────────────────────────────────────
    await runTest("Test E: Updating hackathon timezone syncs sibling rounds while preserving exact UTC instants across midnight", async () => {
      await withFakeClock("2026-12-25T10:00:00.000Z", async () => {
        const { org, hack, rounds } = await seedTestHackathon({ timezone: "Asia/Kolkata" });
        const [r1, r2] = rounds;

        // 00:30 AM IST on Dec 28 = 19:00 UTC on Dec 27 (date boundary!)
        await reviewRoundService.updateRoundSchedule(r1._id, hack._id, org._id, {
          startAt: "2026-12-27T19:00:00.000Z",
          endAt: "2026-12-28T03:00:00.000Z",
          timezone: "Asia/Kolkata",
        });
        await reviewRoundService.updateRoundSchedule(r2._id, hack._id, org._id, {
          startAt: "2026-12-28T04:30:00.000Z",
          endAt: "2026-12-28T10:30:00.000Z",
          timezone: "Asia/Kolkata",
        });

        assert.strictEqual((await ReviewRound.findById(r1._id)).startDate, "2026-12-28");
        assert.strictEqual((await ReviewRound.findById(r1._id)).startTime, "00:30");

        // Switch hackathon timezone via controller PUT /api/hackathons/:id to UTC
        const req = {
          params: { id: hack._id },
          user: { _id: org._id },
          body: { timezone: "UTC", reason: "Global switch to UTC" },
        };
        const { out, ...res } = makeRes();
        await hackathonController.updateHackathon(req, res, (err) => { throw err; });
        assert.strictEqual(out.statusCode, 200);
        assert.strictEqual(out.body.hackathon.timezone, "UTC");

        // UTC instant preserved; derived string fields now cleanly formatted in UTC across ALL sibling rounds
        const reloadedR1 = await ReviewRound.findById(r1._id);
        const reloadedR2 = await ReviewRound.findById(r2._id);
        assert.strictEqual(new RealDate(reloadedR1.startAt).toISOString(), "2026-12-27T19:00:00.000Z");
        assert.strictEqual(reloadedR1.timezone, "UTC");
        assert.strictEqual(reloadedR1.startDate, "2026-12-27");
        assert.strictEqual(reloadedR1.startTime, "19:00");
        assert.strictEqual(reloadedR2.timezone, "UTC");
        assert.strictEqual(reloadedR2.startTime, "04:30");

        // Navbar timer preserves explicit UTC instead of overwriting UTC -> Asia/Kolkata
        hack.lifecycleStage = "evaluation";
        hack.currentReviewRound = reloadedR1._id;
        hack.timezone = "UTC";
        const timerRes = lifecycleService.getTimer(hack, new Date("2026-12-27T18:00:00.000Z"), [reloadedR1, reloadedR2]);
        assert.strictEqual(timerRes.activeStageTimer.timezone, "UTC");
        assert.strictEqual(timerRes.activeStageTimer.target, "2026-12-27T19:00:00.000Z");
      });
    });

    // ─────────────────────────────────────────────────────────────────
    // TEST F — Active, Closed, Qualification, Published, Completed Safety
    // ─────────────────────────────────────────────────────────────────
    await runTest("Test F: Schedule edits protect closed submissions, artifacts, qualification, and published results", async () => {
      await withFakeClock("2026-12-26T06:00:00.000Z", async () => {
        const { org, hack, team, rounds } = await seedTestHackathon({
          timezone: "Asia/Kolkata",
          lifecycleStage: "evaluation",
        });
        const r1 = rounds[0];
        r1.status = "active";
        r1.submissionStatus = "open";
        r1.lifecycleState = "open";
        r1.startAt = new RealDate("2026-12-26T04:30:00.000Z");
        r1.endAt = new RealDate("2026-12-26T08:30:00.000Z");
        r1.deadline = r1.endAt;
        await r1.save();

        await Submission.create({
          hackathon: hack._id,
          team: team._id,
          round: r1._id,
          roundNumber: 1,
          title: "Preserved Idea Artifact",
          status: "submitted",
        });

        // 1. Open active round allows schedule edit with warning & preserves artifact
        const activeUpd = await reviewRoundService.updateRoundSchedule(r1._id, hack._id, org._id, {
          startAt: "2026-12-26T04:30:00.000Z",
          endAt: "2026-12-26T09:30:00.000Z",
          timezone: "Asia/Kolkata",
        });
        assert.ok(activeUpd._scheduleWarnings.length > 0);
        assert.strictEqual(await Submission.countDocuments({ hackathon: hack._id }), 1);

        // 2. Once submissions close, submission window extension is rejected while eval dates remain editable
        r1.submissionStatus = "closed";
        r1.scheduleState = "closed";
        r1.lifecycleState = "closed";
        await r1.save();

        await assert.rejects(
          () => reviewRoundService.updateRoundSchedule(r1._id, hack._id, org._id, {
            startAt: "2026-12-26T04:30:00.000Z",
            endAt: "2026-12-26T12:30:00.000Z",
            timezone: "Asia/Kolkata",
          }),
          (e) => e.code === "SUBMISSIONS_ALREADY_CLOSED" && e.statusCode === 400
        );
        assert.strictEqual(r1.submissionStatus, "closed");

        // Sending unchanged submission timestamps while setting evaluationStartAt succeeds
        const evalOnlyUpd = await reviewRoundService.updateRoundSchedule(r1._id, hack._id, org._id, {
          startDate: "2026-12-26",
          startTime: "10:00",
          endDate: "2026-12-26",
          endTime: "15:00",
          evaluationStartDate: "2026-12-26",
          evaluationStartTime: "15:30",
          timezone: "Asia/Kolkata",
        });
        assert.ok(evalOnlyUpd.evaluationStartAt);

        // 3. Qualification finalized blocks submission changes
        r1.qualificationCompleted = true;
        await r1.save();
        await assert.rejects(
          () => reviewRoundService.updateRoundSchedule(r1._id, hack._id, org._id, {
            startAt: "2026-12-26T05:00:00.000Z",
            endAt: "2026-12-26T10:00:00.000Z",
          }),
          (e) => e.code === "SCHEDULE_EDIT_BLOCKED_AFTER_QUALIFICATION"
        );

        // 4. Published results block schedule edits & preserve published result
        const rr = await RoundResult.create({
          hackathon: hack._id,
          reviewRound: r1._id,
          roundNumber: 1,
          status: "published",
        });
        r1.qualificationCompleted = false;
        r1.resultsPublished = true;
        r1.isPublished = true;
        await r1.save();
        await assert.rejects(
          () => reviewRoundService.updateRoundSchedule(r1._id, hack._id, org._id, {
            evaluationEndAt: "2026-12-26T13:00:00.000Z",
          }),
          (e) => e.code === "SCHEDULE_EDIT_BLOCKED_AFTER_PUBLICATION"
        );
        assert.strictEqual((await RoundResult.findById(rr._id)).status, "published");

        // 5. Completed round blocks edits
        r1.status = "completed";
        await r1.save();
        await assert.rejects(
          () => reviewRoundService.updateRoundSchedule(r1._id, hack._id, org._id, {
            evaluationEndAt: "2026-12-26T14:00:00.000Z",
          }),
          (e) => e.code === "ROUND_COMPLETED_LOCKED"
        );
      });
    });

    // ─────────────────────────────────────────────────────────────────
    // TEST G — Background Scheduler, Stale Jobs & Idempotency
    // ─────────────────────────────────────────────────────────────────
    await runTest("Test G: Scheduler activates at exact startAt, closes at rescheduled endAt, and cancels stale jobs", async () => {
      await withFakeClock("2026-12-26T04:00:00.000Z", async (FakeDate) => {
        const { org, hack, rounds } = await seedTestHackathon({
          timezone: "Asia/Kolkata",
          lifecycleStage: "problem_allocation",
        });
        hack.lifecycleStage = "evaluation";
        await hack.save();

        const r1 = rounds[0];
        await reviewRoundService.updateRoundSchedule(r1._id, hack._id, org._id, {
          startDate: "2026-12-26",
          startTime: "10:00", // 04:30 UTC
          endDate: "2026-12-26",
          endTime: "12:00",   // 06:30 UTC
          timezone: "Asia/Kolkata",
        });

        // 1. Before startAt (04:00Z < 04:30Z): must NOT open early
        await roundTimerService.runGlobalLifecycleSweep();
        assert.strictEqual((await ReviewRound.findById(r1._id)).status, "upcoming");

        // 2. At exact startAt (04:30Z): activates idempotently
        FakeDate.advance(30 * 60 * 1000);
        await roundTimerService.runGlobalLifecycleSweep();
        await roundTimerService.runGlobalLifecycleSweep(); // second sweep must be idempotent
        let liveR1 = await ReviewRound.findById(r1._id);
        assert.strictEqual(liveR1.status, "active");
        assert.strictEqual(liveR1.submissionStatus, "open");

        // 3. Stale job holding old deadline (05:30Z instead of 06:30Z) cancels safely
        const staleDeadline = new RealDate("2026-12-26T05:30:00.000Z");
        const staleJob = await DeadlineReminderJob.create({
          hackathon: hack._id,
          round: r1._id,
          roundNumber: 1,
          roundTitle: r1.title,
          targetDeadline: staleDeadline,
          scheduledFor: new RealDate("2026-12-26T05:20:00.000Z"),
          status: "scheduled",
        });
        const staleResult = await deadlineReminderService.executeDeadlineReminder(
          { ...liveR1, endAt: staleDeadline, deadline: staleDeadline },
          staleDeadline
        );
        assert.strictEqual(staleResult.cancelled, true);
        assert.strictEqual((await DeadlineReminderJob.findById(staleJob._id)).status, "cancelled");
        assert.strictEqual(notifications.filter((n) => n.type === "round_deadline_reminder").length, 0);

        // 4. Advance past endAt (06:35Z): closes submission window WITHOUT prematurely completing round
        FakeDate.advance(125 * 60 * 1000);
        await roundTimerService.runGlobalLifecycleSweep();
        liveR1 = await ReviewRound.findById(r1._id);
        assert.strictEqual(liveR1.submissionStatus, "closed");
        assert.strictEqual(liveR1.scheduleState, "closed");
        assert.notStrictEqual(liveR1.status, "completed");
      });
    });

    console.log(`\n=========================================================================`);
    console.log(`  SCHEDULE SYNC E2E RESULTS: ${passed} PASSED, ${failed} FAILED`);
    console.log(`=========================================================================\n`);

    if (failed > 0) process.exit(1);
  } finally {
    uninstallMocks();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
