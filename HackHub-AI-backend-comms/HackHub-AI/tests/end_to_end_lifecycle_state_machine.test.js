// =========================================================================
// HACKHUB — END-TO-END LIFECYCLE STATE MACHINE & GATING REGRESSION SUITE
// =========================================================================
// Covers Test Groups A through F using isolated in-memory Mongoose stores
// and deterministic fake clocks (zero live DB / zero external network calls):
//   Group A — Registration Open initial stage, locking & countdown
//   Group B — Registration Closure & premature Team Finalisation API blocking
//   Group C — Hackathon Start does NOT mark Problem Allocation completed &
//             does NOT let Round 1 scheduler jump past Problem Allocation
//   Group D — Team Formation & Finalisation stage gating & idempotency
//   Group E — Problem Allocation prerequisites, concurrency lock, single-
//             completion enforcement, & verified timeline completion
//   Group F — Server-authoritative Navbar Timer across every lifecycle stage,
//             past/missing deadlines & UTC/Asia-Kolkata timezone consistency
// =========================================================================

const assert = require("assert");
const mongoose = require("mongoose");

const Hackathon = require("../models/Hackathon");
const ReviewRound = require("../models/ReviewRound");
const Team = require("../models/Team");
const Registration = require("../models/Registration");
const ProblemStatement = require("../models/ProblemStatement");
const ProblemAllocation = require("../models/ProblemAllocation");
const LifecycleEvent = require("../models/LifecycleEvent");
const AuditLog = require("../models/AuditLog");
const Notification = require("../models/Notification");
const Submission = require("../models/Submission");
const AIReport = require("../models/AIReport");
const RoundResult = require("../models/RoundResult");
const User = require("../models/User");

let QualificationPreview = null;
let EvaluationScore = null;
let EvaluationException = null;
let EvaluationBatch = null;
try { QualificationPreview = require("../models/QualificationPreview"); } catch (_) {}
try { EvaluationScore = require("../models/EvaluationScore"); } catch (_) {}
try { EvaluationException = require("../models/EvaluationException"); } catch (_) {}
try { EvaluationBatch = require("../models/EvaluationBatch"); } catch (_) {}

const lifecycleService = require("../services/lifecycleService");
const roundLifecycleService = require("../services/roundLifecycleService");
const reviewRoundService = require("../services/reviewRoundService");
const roundTimerService = require("../services/roundTimerService");
const roundEngineService = require("../services/roundEngineService");
const teamFormationService = require("../services/teamFormationService");
const teamController = require("../controllers/teamController");
const reviewRoundController = require("../controllers/reviewRoundController");
const allocationService = require("../services/allocationService");
const aiTeamMatchingService = require("../services/aiTeamMatchingService");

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
    for (const [k, v] of Object.entries(upd.$set)) {
      doc[k] = v;
    }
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
  problem: new Map(),
  alloc: new Map(),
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
  const popFields = [];
  const q = {
    _lean: false,
    _sort: null,
    populate(path) {
      popFields.push(path);
      return q;
    },
    select() { return q; },
    sort(spec) { q._sort = spec; return q; },
    limit() { return q; },
    skip() { return q; },
    lean() { q._lean = true; return q; },
    exec() { return Promise.resolve(run()); },
    then(res, rej) { return Promise.resolve(run()).then(res, rej); },
    catch(rej) { return Promise.resolve(run()).catch(rej); },
  };
  const hydrate = (item) => {
    if (!item) return item;
    for (const p of popFields) {
      if (p === "members" && Array.isArray(item.members)) {
        item.members = item.members.map((m) => stores.user.get(String(m?._id || m)) || m);
      } else if (p === "leader" && item.leader) {
        item.leader = stores.user.get(String(item.leader?._id || item.leader)) || item.leader;
      } else if (p === "student" && item.student) {
        item.student = stores.user.get(String(item.student?._id || item.student)) || item.student;
      } else if (p === "assignedProblem" && item.assignedProblem) {
        item.assignedProblem = stores.problem.get(String(item.assignedProblem?._id || item.assignedProblem)) || item.assignedProblem;
      } else if (p === "entries.team" && Array.isArray(item.entries)) {
        item.entries = item.entries.map((e) => ({
          ...e,
          team: stores.team.get(String(e.team?._id || e.team)) || e.team,
        }));
      } else if (p === "entries.problem" && Array.isArray(item.entries)) {
        item.entries = item.entries.map((e) => ({
          ...e,
          problem: stores.problem.get(String(e.problem?._id || e.problem)) || e.problem,
        }));
      }
    }
    return item;
  };
  const run = () => {
    let result = fn();
    if (Array.isArray(result) && q._sort) {
      const entries = Object.entries(q._sort);
      result = [...result].sort((a, b) => {
        for (const [field, dir] of entries) {
          const cmp = String(getVal(a, field) ?? "").localeCompare(String(getVal(b, field) ?? ""), undefined, { numeric: true });
          if (cmp !== 0) return dir < 0 ? -cmp : cmp;
        }
        return 0;
      });
    }
    if (Array.isArray(result)) {
      result = result.map((r) => (q._lean || popFields.length > 0 ? hydrate(clonePlain(r)) : r));
    } else if (result) {
      result = q._lean || popFields.length > 0 ? hydrate(clonePlain(result)) : result;
    }
    return result;
  };
  return q;
};

const backups = [];
const auditLogs = [];
const lifecycleEvents = [];

function installMocks() {
  const mockModel = (Model, map) => {
    for (const p of [
      "findById",
      "findOne",
      "find",
      "create",
      "findByIdAndUpdate",
      "findOneAndUpdate",
      "updateOne",
      "updateMany",
      "deleteOne",
      "deleteMany",
      "countDocuments",
    ]) {
      backups.push([Model, p, Model[p]]);
    }
    Model.findById = (id) => wrapQuery(() => (id ? map.get(String(id)) || null : null));
    Model.findOne = (filter = {}) => wrapQuery(() => {
      for (const d of map.values()) {
        if (matchesFilter(d, filter)) return d;
      }
      return null;
    });
    Model.find = (filter = {}) => wrapQuery(() => {
      const out = [];
      for (const d of map.values()) {
        if (matchesFilter(d, filter)) out.push(d);
      }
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
      if (!target) {
        if (opts.upsert) {
          target = attachSave({ _id: oid(), createdAt: new Date(), updatedAt: new Date(), __isNew: true }, map);
          for (const [fk, fv] of Object.entries(filter || {})) {
            if (!fk.startsWith("$") && (fv === null || typeof fv !== "object" || fv instanceof mongoose.Types.ObjectId || fv instanceof Date)) {
              target[fk] = fv;
            }
          }
          applyUpdate(target, upd);
          delete target.__isNew;
          map.set(String(target._id), target);
          return target;
        }
        return null;
      }
      applyUpdate(target, upd);
      map.set(String(target._id), target);
      return target;
    });
    Model.updateOne = async (filter = {}, upd = {}) => {
      for (const d of map.values()) {
        if (matchesFilter(d, filter)) {
          applyUpdate(d, upd);
          map.set(String(d._id), d);
          return { matchedCount: 1, modifiedCount: 1 };
        }
      }
      return { matchedCount: 0, modifiedCount: 0 };
    };
    Model.updateMany = async (filter = {}, upd = {}) => {
      let modifiedCount = 0;
      for (const d of map.values()) {
        if (matchesFilter(d, filter)) {
          applyUpdate(d, upd);
          map.set(String(d._id), d);
          modifiedCount += 1;
        }
      }
      return { matchedCount: modifiedCount, modifiedCount };
    };
    Model.deleteOne = async (filter = {}) => {
      for (const [k, d] of map.entries()) {
        if (matchesFilter(d, filter)) {
          map.delete(k);
          return { deletedCount: 1 };
        }
      }
      return { deletedCount: 0 };
    };
    Model.deleteMany = async (filter = {}) => {
      let deletedCount = 0;
      for (const [k, d] of [...map.entries()]) {
        if (matchesFilter(d, filter)) {
          map.delete(k);
          deletedCount += 1;
        }
      }
      return { deletedCount };
    };
    Model.countDocuments = async (filter = {}) => {
      let count = 0;
      for (const d of map.values()) {
        if (matchesFilter(d, filter)) count += 1;
      }
      return count;
    };
  };

  mockModel(Hackathon, stores.hack);
  mockModel(ReviewRound, stores.round);
  mockModel(Team, stores.team);
  mockModel(Registration, stores.reg);
  mockModel(ProblemStatement, stores.problem);
  mockModel(ProblemAllocation, stores.alloc);
  mockModel(User, stores.user);

  const emptyMap = new Map();
  for (const AuxModel of [
    Submission,
    AIReport,
    RoundResult,
    QualificationPreview,
    EvaluationScore,
    EvaluationException,
    EvaluationBatch,
  ]) {
    if (AuxModel) mockModel(AuxModel, emptyMap);
  }

  backups.push([AuditLog, "create", AuditLog.create]);
  AuditLog.create = async (entry) => {
    auditLogs.push(entry);
    return entry;
  };
  backups.push([LifecycleEvent, "create", LifecycleEvent.create]);
  LifecycleEvent.create = async (entry) => {
    lifecycleEvents.push(entry);
    return entry;
  };
  backups.push([Notification, "create", Notification.create]);
  Notification.create = async () => ({});
  backups.push([Notification, "insertMany", Notification.insertMany]);
  Notification.insertMany = async () => [];
  backups.push([mongoose, "startSession", mongoose.startSession]);
  mongoose.startSession = async () => {
    const sess = {
      startTransaction() {},
      async commitTransaction() {},
      async abortTransaction() {},
      async withTransaction(fn) {
        return fn(sess);
      },
      endSession() {},
    };
    return sess;
  };
}

function restoreMocks() {
  for (const [obj, prop, orig] of backups.reverse()) {
    obj[prop] = orig;
  }
  backups.length = 0;
}

function resetStores() {
  Object.values(stores).forEach((m) => m.clear());
  auditLogs.length = 0;
  lifecycleEvents.length = 0;
  roundTimerService.clearAllRoundTimers();
}

const RealDate = Date;
async function withFakeClock(iso, fn) {
  const fixed = new RealDate(iso).getTime();
  function FakeDate(...args) {
    if (args.length === 0) return new RealDate(fixed);
    return new RealDate(...args);
  }
  FakeDate.now = () => fixed;
  FakeDate.parse = RealDate.parse;
  FakeDate.UTC = RealDate.UTC;
  FakeDate.prototype = RealDate.prototype;
  global.Date = FakeDate;
  try {
    return await fn(new RealDate(fixed));
  } finally {
    global.Date = RealDate;
  }
}

function mockExpressRes() {
  const out = { statusCode: 200, body: null };
  out.status = (code) => {
    out.statusCode = code;
    return out;
  };
  out.json = (data) => {
    out.body = data;
    return out;
  };
  return out;
}

async function invokeController(fn, req) {
  const res = mockExpressRes();
  let nextErr = null;
  await fn(req, res, (err) => {
    nextErr = err;
  });
  if (nextErr) throw nextErr;
  return res;
}

async function seedFullScenario({
  regStartAt = "2026-10-01T04:30:00.000Z", // 10:00 IST
  registrationDeadline = "2026-10-05T12:30:00.000Z", // 18:00 IST
  hackathonStart = "2026-10-06T04:30:00.000Z", // 10:00 IST
  hackathonEnd = "2026-10-10T12:30:00.000Z",
  timezone = "Asia/Kolkata",
  minTeamSize = 2,
  maxTeamSize = 4,
} = {}) {
  const org = await User.create({ name: "Organizer", email: "org@test.com", role: "organizer" });
  const s1 = await User.create({ name: "Alice", email: "alice@test.com", role: "student", skills: ["React", "TypeScript"], preferredDomain: "AI" });
  const s2 = await User.create({ name: "Bob", email: "bob@test.com", role: "student", skills: ["Node.js", "MongoDB"], preferredDomain: "AI" });
  const s3 = await User.create({ name: "Carol", email: "carol@test.com", role: "student", skills: ["Python", "PyTorch"], preferredDomain: "Health" });
  const s4 = await User.create({ name: "Dave", email: "dave@test.com", role: "student", skills: ["Docker", "FastAPI"], preferredDomain: "Health" });
  const s5 = await User.create({ name: "Eve", email: "eve@test.com", role: "student", skills: ["Go", "SQL"], preferredDomain: "Health" });

  const h = await Hackathon.create({
    title: "HackHub Lifecycle Test Event",
    organizer: org._id,
    lifecycleStage: "registration_open",
    status: "open",
    registrationStatus: "open",
    registrationOverride: "none",
    registrationStartAt: new RealDate(regStartAt),
    registrationDeadline: new RealDate(registrationDeadline),
    hackathonStart: new RealDate(hackathonStart),
    hackathonEnd: new RealDate(hackathonEnd),
    minTeamSize,
    maxTeamSize,
    maxRegistrations: 50,
    registrationCount: 5,
    teamsFormed: false,
    problemAllocationStatus: "not_started",
    timezone,
  });

  for (const stu of [s1, s2, s3, s4, s5]) {
    await Registration.create({ hackathon: h._id, student: stu._id, status: "registered", skills: stu.skills, preferredDomain: stu.preferredDomain });
  }

  const t1 = await Team.create({
    hackathon: h._id,
    teamNumber: 1,
    teamName: "Alpha Devs",
    leader: s1._id,
    members: [s1._id, s2._id],
    status: "forming",
    isFinalized: false,
    assignedProblem: null,
  });
  const t2 = await Team.create({
    hackathon: h._id,
    teamNumber: 2,
    teamName: "Beta Builders",
    leader: s3._id,
    members: [s3._id, s4._id],
    status: "forming",
    isFinalized: false,
    assignedProblem: null,
  });
  const disqualifiedTeam = await Team.create({
    hackathon: h._id,
    teamNumber: 3,
    teamName: "Disqualified Squad",
    leader: s5._id,
    members: [s5._id],
    status: "disqualified",
    isFinalized: false,
    assignedProblem: null,
  });

  const p1 = await ProblemStatement.create({
    hackathons: [h._id],
    title: "AI Triage Assistant",
    domain: "Health",
    requiredSkills: ["Python", "PyTorch"],
    status: "active",
    capacity: 2,
  });
  const p2 = await ProblemStatement.create({
    hackathons: [h._id],
    title: "Realtime Collaborator",
    domain: "AI",
    requiredSkills: ["React", "Node.js"],
    status: "active",
    capacity: 2,
  });

  const r1 = await ReviewRound.create({
    hackathon: h._id,
    roundNumber: 1,
    title: "Idea & Architecture",
    status: "upcoming",
    submissionStatus: "closed",
    lifecycleState: "scheduled",
    autoOpenOnSchedule: true,
    startAt: new RealDate(hackathonStart),
    endAt: new RealDate("2026-10-07T12:30:00.000Z"),
    deadline: new RealDate("2026-10-07T12:30:00.000Z"),
    timezone,
  });
  const r2 = await ReviewRound.create({
    hackathon: h._id,
    roundNumber: 2,
    title: "Project Development",
    status: "upcoming",
    submissionStatus: "closed",
    lifecycleState: "blocked",
    startAt: new RealDate("2026-10-08T04:30:00.000Z"),
    endAt: new RealDate("2026-10-09T12:30:00.000Z"),
    deadline: new RealDate("2026-10-09T12:30:00.000Z"),
    timezone,
  });
  const r3 = await ReviewRound.create({
    hackathon: h._id,
    roundNumber: 3,
    title: "Deployment & Presentation",
    status: "upcoming",
    submissionStatus: "closed",
    lifecycleState: "blocked",
    startAt: new RealDate("2026-10-09T14:00:00.000Z"),
    endAt: new RealDate(hackathonEnd),
    deadline: new RealDate(hackathonEnd),
    timezone,
  });

  return { org, s1, s2, s3, s4, s5, h, t1, t2, disqualifiedTeam, p1, p2, r1, r2, r3 };
}

let passed = 0;
let failed = 0;
async function runTest(name, fn) {
  resetStores();
  try {
    await fn();
    passed += 1;
    console.log(`  PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  FAIL: ${name}`);
    console.error(err);
  }
}

async function main() {
  installMocks();
  console.log("=========================================================================");
  console.log("  HACKHUB — END-TO-END LIFECYCLE STATE MACHINE REGRESSION SUITE           ");
  console.log("=========================================================================\n");

  try {
    // ───────────────────────────────────────────────────────────────
    // GROUP A: Registration Stage & Timer & Locking
    // ───────────────────────────────────────────────────────────────
    await runTest("Group A: Registration Open locks Team Formation & Problem Allocation and shows 'Registration Closes In'", async () => {
      await withFakeClock("2026-10-02T09:00:00.000Z", async (now) => {
        const { org, h, t1, r1, r2, r3, p1 } = await seedFullScenario();
        await lifecycleService.autoSyncLifecycleStage(h, now);
        assert.strictEqual(h.lifecycleStage, "registration_open");

        const tl = await roundLifecycleService.getHackathonLifecycleTimeline(h._id);
        const regOpenStage = tl.preStages.find((s) => s.key === "registration_open");
        const teamFinStage = tl.preStages.find((s) => s.key === "team_finalization");
        const probAllocStage = tl.preStages.find((s) => s.key === "problem_allocation");
        assert.strictEqual(regOpenStage.status, "active");
        assert.strictEqual(teamFinStage.status, "upcoming");
        assert.strictEqual(probAllocStage.status, "upcoming");
        assert.strictEqual(probAllocStage.stateLabel, "Locked");

        const timer = lifecycleService.getTimer(h, now, [r1, r2, r3]);
        assert.strictEqual(timer.activeStageTimer.label, "Registration Closes In");
        assert.strictEqual(timer.activeStageTimer.mode, "countdown");
        assert.strictEqual(timer.activeStageTimer.target, new RealDate(h.registrationDeadline).toISOString());

        await assert.rejects(
          () => invokeController(teamController.finalizeRoster, { params: { hackathonId: h._id.toString() }, user: { _id: org._id, role: "organizer" } }),
          (e) => e.code === "TEAM_FORMATION_STAGE_NOT_ACTIVE"
        );
        await assert.rejects(
          () => invokeController(teamController.finalizeTeam, { params: { hackathonId: h._id.toString(), teamId: t1._id.toString() }, user: { _id: org._id, role: "organizer" } }),
          (e) => e.code === "TEAM_FORMATION_STAGE_NOT_ACTIVE"
        );
        await assert.rejects(
          () => allocationService.generatePreview(h._id, org._id),
          (e) => e.code === "LIFECYCLE_STAGE_INACTIVE" && e.errorCode === "PROBLEM_ALLOCATION_STAGE_NOT_ACTIVE"
        );
        await assert.rejects(
          () => allocationService.reassignProblem(h._id, org._id, t1._id, p1._id),
          (e) => e.errorCode === "PROBLEM_ALLOCATION_STAGE_NOT_ACTIVE"
        );
      });
    });

    // ───────────────────────────────────────────────────────────────
    // GROUP B: Registration Closure & Stage Transition Gating
    // ───────────────────────────────────────────────────────────────
    await runTest("Group B: Registration Closure rejects premature finalization API and allows team_finalization transition", async () => {
      await withFakeClock("2026-10-05T13:00:00.000Z", async (now) => {
        const { org, h, t1, r1, r2, r3 } = await seedFullScenario();
        await lifecycleService.autoSyncLifecycleStage(h, now);
        assert.strictEqual(h.lifecycleStage, "registration_closed");

        // Premature finalization API MUST be rejected even in registration_closed before transitioning!
        await assert.rejects(
          () => invokeController(teamController.finalizeRoster, { params: { hackathonId: h._id.toString() }, user: { _id: org._id, role: "organizer" } }),
          (e) => e.code === "TEAM_FORMATION_STAGE_NOT_ACTIVE"
        );
        assert.strictEqual(h.lifecycleStage, "registration_closed", "Rejected finalizeRoster must NOT mutate lifecycleStage");

        await assert.rejects(
          () => teamFormationService.formTeams(h._id, { actorId: org._id }),
          (e) => e.code === "TEAM_FORMATION_STAGE_NOT_ACTIVE"
        );

        // Skipping straight to hackathon_active from registration_closed is blocked
        await assert.rejects(
          () => lifecycleService.transitionLifecycle(h._id, org._id, "hackathon_active"),
          (e) => e.statusCode === 400
        );

        // Timer stops showing Registration Closes In once closed
        const closedTimer = lifecycleService.getTimer(h, now, [r1, r2, r3]);
        assert.strictEqual(closedTimer.activeStageTimer.label, "Registration Closed");
        assert.strictEqual(closedTimer.activeStageTimer.mode, "status");
        assert.strictEqual(closedTimer.activeStageTimer.target, null);

        // Legitimate transition registration_closed -> team_finalization succeeds
        const res = await lifecycleService.transitionLifecycle(h._id, org._id, "team_finalization");
        assert.strictEqual(res.currentStage, "team_finalization");

        // In team_finalization with future hackathonStart -> Hackathon Starts In
        const tfTimer = lifecycleService.getTimer(res.hackathon, now, [r1, r2, r3]);
        assert.strictEqual(tfTimer.activeStageTimer.label, "Hackathon Starts In");
        assert.strictEqual(tfTimer.activeStageTimer.mode, "countdown");
        assert.strictEqual(tfTimer.activeStageTimer.target, new RealDate(h.hackathonStart).toISOString());

        // Cannot jump to hackathon_active while teams remain unfinalized
        assert.strictEqual(t1.isFinalized, false);
        await assert.rejects(
          () => lifecycleService.transitionLifecycle(h._id, org._id, "hackathon_active"),
          (e) => e.code === "TEAM_FINALIZATION_PREREQUISITES_NOT_MET"
        );
      });
    });

    // ───────────────────────────────────────────────────────────────
    // GROUP C: Hackathon Start Does NOT Auto-Complete Problem Allocation or Auto-Open Round 1
    // ───────────────────────────────────────────────────────────────
    await runTest("Group C: Hackathon Start keeps Problem Allocation Locked and blocks auto-open into Round 1 evaluation", async () => {
      const { org, h, t1, t2, r1, r2, r3 } = await seedFullScenario();

      // Advance cleanly: registration_open -> registration_closed -> team_finalization -> finalize roster -> hackathon_active
      await withFakeClock("2026-10-05T14:00:00.000Z", async (now) => {
        await lifecycleService.autoSyncLifecycleStage(h, now);
        await lifecycleService.transitionLifecycle(h._id, org._id, "team_finalization");
        const finRes = await invokeController(teamController.finalizeRoster, {
          params: { hackathonId: h._id.toString() },
          user: { _id: org._id, role: "organizer" },
        });
        assert.strictEqual(finRes.statusCode, 200);
        assert.strictEqual(h.teamsFormed, true);

        const startRes = await lifecycleService.transitionLifecycle(h._id, org._id, "hackathon_active", "", true);
        assert.strictEqual(startRes.currentStage, "hackathon_active");
        assert.strictEqual(startRes.hackathon.problemAllocationStatus, "not_started");
      });

      // Advance clock PAST hackathonStart where r1.startAt === hackathonStart & r1.autoOpenOnSchedule === true!
      await withFakeClock("2026-10-06T05:00:00.000Z", async (now) => {
        await reviewRoundService.reconcileRoundWindowState(r1, null, h, now);
        const autoOpened = await roundTimerService.autoOpenScheduledRound(r1._id);
        assert.strictEqual(autoOpened, false, "Scheduler must NEVER auto-open Round 1 during hackathon_active");

        const hFresh = await Hackathon.findById(h._id);
        const r1Fresh = await ReviewRound.findById(r1._id);
        assert.strictEqual(hFresh.lifecycleStage, "hackathon_active");
        assert.strictEqual(hFresh.problemAllocationStatus, "not_started");
        assert.strictEqual(r1Fresh.status, "upcoming");
        assert.strictEqual(r1Fresh.submissionStatus, "closed");

        // Manual Round 1 start / activate / open submissions ALSO blocked while in hackathon_active
        await assert.rejects(
          () => reviewRoundService.activateReviewRound(r1._id, h._id, org._id),
          (e) => e.code === "PRE_ROUND_STAGE_INCOMPLETE"
        );
        await assert.rejects(
          () => roundEngineService.startRound(h._id, r1._id, org._id),
          (e) => e.code === "PRE_ROUND_STAGE_INCOMPLETE"
        );
        const ctrlRes = mockExpressRes();
        await reviewRoundController.updateRoundSubmissionStatus(
          {
            params: { hackathonId: h._id.toString(), roundId: r1._id.toString() },
            body: { status: "open" },
            user: { _id: org._id, role: "organizer" },
          },
          ctrlRes,
          (e) => { throw e; }
        );
        assert.strictEqual(ctrlRes.statusCode, 409);
        assert.strictEqual(ctrlRes.body.code, "PRE_ROUND_STAGE_INCOMPLETE");

        // Problem Allocation CANNOT run during hackathon_active
        await assert.rejects(
          () => allocationService.generatePreview(h._id, org._id),
          (e) => e.errorCode === "PROBLEM_ALLOCATION_STAGE_NOT_ACTIVE"
        );

        // Timeline MUST show Hackathon Start as active/current and Problem Allocation as upcoming / Locked (NEVER Completed!)
        const tl = await roundLifecycleService.getHackathonLifecycleTimeline(h._id);
        const hackStartStage = tl.preStages.find((s) => s.key === "hackathon_active");
        const probAllocStage = tl.preStages.find((s) => s.key === "problem_allocation");
        assert.strictEqual(hackStartStage.status, "active");
        assert.strictEqual(probAllocStage.status, "upcoming");
        assert.strictEqual(probAllocStage.stateLabel, "Locked");

        // Assert zero problem assignments exist
        const teamsAfter = await Team.find({ hackathon: h._id });
        for (const tm of teamsAfter) {
          assert.strictEqual(tm.assignedProblem, null, "No premature problem assignment allowed at hackathon start");
        }

        // Navbar timer must NOT show stale registration countdown or generic end countdown
        const timer = lifecycleService.getTimer(hFresh, now, [r1Fresh, r2, r3]);
        assert.strictEqual(timer.activeStageTimer.stageKey, "hackathon_active");
        assert.strictEqual(timer.activeStageTimer.label, "Hackathon Started");
        assert.strictEqual(timer.activeStageTimer.mode, "status");
        assert.strictEqual(timer.activeStageTimer.target, null);
      });
    });

    // ───────────────────────────────────────────────────────────────
    // GROUP D: Team Formation & Finalisation Idempotency + Locking
    // ───────────────────────────────────────────────────────────────
    await runTest("Group D: Team Formation & Finalisation works only in stage, stays idempotent, and locks afterwards", async () => {
      await withFakeClock("2026-10-05T15:00:00.000Z", async () => {
        const { org, h, t1, t2 } = await seedFullScenario();
        h.lifecycleStage = "registration_closed";
        h.registrationStatus = "closed";
        await lifecycleService.transitionLifecycle(h._id, org._id, "team_finalization");

        // Generate AI proposals in team_finalization succeeds cleanly
        const props = await aiTeamMatchingService.generateAiTeamProposals(h._id);
        assert.strictEqual(props.success, true);

        // First finalizeRoster locks both forming teams
        const res1 = await invokeController(teamController.finalizeRoster, {
          params: { hackathonId: h._id.toString() },
          user: { _id: org._id, role: "organizer" },
        });
        assert.strictEqual(res1.statusCode, 200);
        assert.strictEqual(t1.isFinalized, true);
        assert.strictEqual(t2.isFinalized, true);

        // Duplicate finalizeRoster call is safely idempotent without corrupting finalized teams
        const res2 = await invokeController(teamController.finalizeRoster, {
          params: { hackathonId: h._id.toString() },
          user: { _id: org._id, role: "organizer" },
        });
        assert.strictEqual(res2.statusCode, 200);
        assert.strictEqual(res2.body.alreadyFinalized, true);
        assert.strictEqual(t1.isFinalized, true);

        // Once moved to hackathon_active, unfinalizeTeam is blocked by stage lock
        await lifecycleService.transitionLifecycle(h._id, org._id, "hackathon_active", "", true);
        await assert.rejects(
          () => invokeController(teamController.unfinalizeTeam, {
            params: { hackathonId: h._id.toString(), teamId: t1._id.toString() },
            user: { _id: org._id, role: "organizer" },
          }),
          (e) => e.code === "TEAM_FORMATION_STAGE_NOT_ACTIVE"
        );
      });
    });

    // ───────────────────────────────────────────────────────────────
    // GROUP E: Problem Allocation Prerequisites, Concurrency & Verified Completion
    // ───────────────────────────────────────────────────────────────
    await runTest("Group E: Problem Allocation enforces prerequisites, serializes concurrent runs, ignores disqualified, and marks Completed only after confirm", async () => {
      await withFakeClock("2026-10-06T06:00:00.000Z", async (now) => {
        const { org, h, t1, t2, disqualifiedTeam, r1, r2, r3 } = await seedFullScenario();
        h.lifecycleStage = "hackathon_active";
        h.registrationStatus = "closed";
        h.teamsFormed = true;
        t1.status = "active";
        t1.isFinalized = true;
        t2.status = "active";
        t2.isFinalized = true;

        // Move hackathon_active -> problem_allocation
        const adv = await lifecycleService.transitionLifecycle(h._id, org._id, "problem_allocation");
        assert.strictEqual(adv.currentStage, "problem_allocation");

        // While unconfirmed: Round 1 auto-open still blocked and timeline Problem Allocation = active (NOT completed)
        const autoBeforeConfirm = await roundTimerService.autoOpenScheduledRound(r1._id);
        assert.strictEqual(autoBeforeConfirm, false);

        const tlPending = await roundLifecycleService.getHackathonLifecycleTimeline(h._id);
        const probPending = tlPending.preStages.find((s) => s.key === "problem_allocation");
        assert.strictEqual(probPending.status, "active");
        assert.strictEqual(probPending.stateLabel, "Pending Allocation");

        // Unfinalized team added -> allocation blocked with TEAM_FINALIZATION_PREREQUISITES_NOT_MET
        t2.isFinalized = false;
        t2.status = "forming";
        await assert.rejects(
          () => allocationService.generatePreview(h._id, org._id),
          (e) => e.code === "TEAM_FINALIZATION_PREREQUISITES_NOT_MET"
        );
        t2.isFinalized = true;
        t2.status = "active";

        // Generate preview does NOT complete allocation
        const preview = await allocationService.generatePreview(h._id, org._id, "ai_powered");
        assert.strictEqual(preview.allocation.status, "preview");
        assert.strictEqual(preview.allocation.entries.length, 2, "Disqualified team must NOT be allocated");
        assert(!preview.allocation.entries.some((e) => String(e.team._id || e.team) === String(disqualifiedTeam._id)));

        // Concurrent confirm calls: exactly 1 succeeds, the second rejects cleanly with PROBLEM_ALLOCATION_ALREADY_COMPLETED
        const results = await Promise.allSettled([
          allocationService.confirmAllocation(h._id, org._id, preview.allocation._id),
          allocationService.confirmAllocation(h._id, org._id, preview.allocation._id),
        ]);
        const fulfilled = results.filter((r) => r.status === "fulfilled");
        const rejected = results.filter((r) => r.status === "rejected");
        if (fulfilled.length !== 1) {
          throw new Error(`Expected 1 fulfilled confirmAllocation, got ${fulfilled.length}. Rejections: ${rejected.map((r) => r.reason?.stack || r.reason?.message).join(" | ")}`);
        }
        assert.strictEqual(fulfilled.length, 1);
        assert.strictEqual(rejected.length, 1);
        assert.strictEqual(rejected[0].reason.code, "PROBLEM_ALLOCATION_ALREADY_COMPLETED");

        // Eligible finalized teams received assignments; disqualified remained null
        assert.ok(t1.assignedProblem);
        assert.ok(t2.assignedProblem);
        assert.strictEqual(disqualifiedTeam.assignedProblem, null);
        assert.strictEqual(h.problemAllocationStatus, "confirmed");

        // Timeline NOW shows Problem Allocation = completed with verified team counts
        const tlConfirmed = await roundLifecycleService.getHackathonLifecycleTimeline(h._id);
        const probDone = tlConfirmed.preStages.find((s) => s.key === "problem_allocation");
        assert.strictEqual(probDone.status, "completed");
        assert.strictEqual(probDone.allocatedTeamsCount, 2);
        assert.strictEqual(probDone.unassignedTeamsCount, 0);

        // Now advancing into evaluation & Round 1 succeeds
        await lifecycleService.transitionLifecycle(h._id, org._id, "evaluation");
        assert.strictEqual(h.lifecycleStage, "evaluation");
      });
    });

    // ───────────────────────────────────────────────────────────────
    // GROUP F: Complete Stage-Aware Navbar Timer Matrix + Timezones
    // ───────────────────────────────────────────────────────────────
    await runTest("Group F: Server navbar timer covers all stages, past/missing deadlines & UTC/IST equivalence", async () => {
      const { h, r1, r2, r3 } = await seedFullScenario({ timezone: "Asia/Kolkata" });
      const hUtc = { ...clonePlain(h), timezone: "Europe/London" }; // explicit non-IST tz

      // 1. Registration Open (IST vs another tz exact same remainingMs)
      const nowOpen = new RealDate("2026-10-03T10:00:00.000Z");
      const tRegIst = lifecycleService.getTimer(h, nowOpen, [r1, r2, r3]);
      const tRegLon = lifecycleService.getTimer(hUtc, nowOpen, [r1, r2, r3]);
      assert.strictEqual(tRegIst.activeStageTimer.label, "Registration Closes In");
      assert.strictEqual(tRegIst.activeStageTimer.remainingMs, tRegLon.activeStageTimer.remainingMs);
      assert(tRegIst.activeStageTimer.remainingMs > 0);

      // 2. Team Formation & Finalisation: future start vs past/missing start (never negative)
      h.lifecycleStage = "team_finalization";
      h.registrationStatus = "closed";
      const tTfFuture = lifecycleService.getTimer(h, new RealDate("2026-10-05T14:00:00.000Z"), [r1, r2, r3]);
      assert.strictEqual(tTfFuture.activeStageTimer.label, "Hackathon Starts In");
      assert.strictEqual(tTfFuture.activeStageTimer.mode, "countdown");

      const tTfPast = lifecycleService.getTimer(h, new RealDate("2026-10-06T08:00:00.000Z"), [r1, r2, r3]);
      assert.strictEqual(tTfPast.activeStageTimer.mode, "status");
      assert.strictEqual(tTfPast.activeStageTimer.target, null);
      assert.strictEqual(tTfPast.activeStageTimer.remainingMs, 0);

      const tTfMissing = lifecycleService.getTimer({ ...h, hackathonStart: null }, new RealDate("2026-10-05T14:00:00.000Z"), [r1, r2, r3]);
      assert.strictEqual(tTfMissing.activeStageTimer.mode, "status");
      assert.strictEqual(tTfMissing.activeStageTimer.target, null);

      // 3. Problem Allocation stage
      h.lifecycleStage = "problem_allocation";
      const tProb = lifecycleService.getTimer(h, new RealDate("2026-10-06T08:00:00.000Z"), [r1, r2, r3]);
      assert.strictEqual(tProb.activeStageTimer.label, "Problem Allocation");
      assert.strictEqual(tProb.activeStageTimer.mode, "status");
      assert.strictEqual(tProb.activeStageTimer.target, null);

      // 4. Round 1 / Round 2 / Round 3 active open deadlines
      h.lifecycleStage = "evaluation";
      r1.status = "active";
      r1.submissionStatus = "open";
      h.currentReviewRound = r1._id;
      const tR1 = lifecycleService.getTimer(h, new RealDate("2026-10-06T10:00:00.000Z"), [r1, r2, r3]);
      assert.strictEqual(tR1.activeStageTimer.label, "Round 1 Closes In");
      assert.strictEqual(tR1.activeStageTimer.target, new RealDate(r1.endAt).toISOString());

      // Round 1 deadline expired -> never negative, switches to status
      const tR1Past = lifecycleService.getTimer(h, new RealDate("2026-10-07T14:00:00.000Z"), [r1, r2, r3]);
      assert.strictEqual(tR1Past.activeStageTimer.mode, "status");
      assert.strictEqual(tR1Past.activeStageTimer.remainingMs, 0);

      // Round 2 active
      r1.status = "completed";
      r1.submissionStatus = "closed";
      r2.status = "active";
      r2.submissionStatus = "open";
      h.currentReviewRound = r2._id;
      const tR2 = lifecycleService.getTimer(h, new RealDate("2026-10-08T10:00:00.000Z"), [r1, r2, r3]);
      assert.strictEqual(tR2.activeStageTimer.label, "Round 2 Closes In");
      assert.strictEqual(tR2.activeStageTimer.target, new RealDate(r2.endAt).toISOString());

      // Round 3 active
      r2.status = "completed";
      r2.submissionStatus = "closed";
      r3.status = "active";
      r3.submissionStatus = "open";
      h.currentReviewRound = r3._id;
      const tR3 = lifecycleService.getTimer(h, new RealDate("2026-10-09T18:00:00.000Z"), [r1, r2, r3]);
      assert.strictEqual(tR3.activeStageTimer.label, "Round 3 Closes In");
      assert.strictEqual(tR3.activeStageTimer.target, new RealDate(r3.endAt).toISOString());
    });
  } finally {
    restoreMocks();
  }

  console.log("\n=========================================================================");
  console.log(`  LIFECYCLE E2E RESULTS: ${passed} PASSED, ${failed} FAILED`);
  console.log("=========================================================================");
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
