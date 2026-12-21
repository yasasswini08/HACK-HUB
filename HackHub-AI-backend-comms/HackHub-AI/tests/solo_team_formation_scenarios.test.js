// =========================================================================
// HACKHUB — SOLO REGISTRATION AI TEAM FORMATION SCENARIOS (MANDATORY 1–6)
// =========================================================================
// Run: node tests/solo_team_formation_scenarios.test.js
// Tests all 6 mandatory scenarios using an isolated in-memory Mongoose store
// (no live Atlas / production database dependency).
// =========================================================================

const assert = require("assert");
const mongoose = require("mongoose");

const Hackathon = require("../models/Hackathon");
const Team = require("../models/Team");
const User = require("../models/User");
const Registration = require("../models/Registration");
const Submission = require("../models/Submission");
const Payment = require("../models/Payment");
const AuditLog = require("../models/AuditLog");
const Notification = require("../models/Notification");

const { formTeams } = require("../services/teamFormationService");
const {
  generateAiTeamProposals,
  applyAcceptedProposals,
} = require("../services/aiTeamMatchingService");
const {
  formTeams: formTeamsController,
  getFinalizationStatus,
  getHackathonTeams,
  finalizeRoster,
} = require("../controllers/teamController");

const oid = () => new mongoose.Types.ObjectId();

function wrapQuery(fn) {
  const q = {
    populate() { return q; },
    select() { return q; },
    sort() { return q; },
    lean() { return Promise.resolve(fn()); },
    then(res, rej) { return Promise.resolve(fn()).then(res, rej); },
    catch(rej) { return Promise.resolve(fn()).catch(rej); },
  };
  return q;
}

function mockReqRes({ user, params = {}, body = {}, query = {} }) {
  let statusCode = 200;
  let data = null;
  let errOut = null;
  return {
    req: { user, params, body, query },
    res: {
      status(code) { statusCode = code; return this; },
      json(payload) { data = payload; return this; },
    },
    next(err) { errOut = err; },
    getStatus: () => statusCode,
    getData: () => data,
    getErr: () => errOut,
  };
}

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
  console.log("\n=================================================================");
  console.log("  HACKHUB — SOLO REGISTRATIONS IN AI TEAM FORMATION (1–6)        ");
  console.log("=================================================================\n");

  const backups = [];
  const stub = (obj, method, fn) => {
    backups.push({ obj, method, orig: obj[method] });
    obj[method] = fn;
  };

  const hackStore = new Map();
  const teamStore = new Map();
  const userStore = new Map();
  const regStore = new Map();
  const auditList = [];
  const notifList = [];

  const attachTeamMethods = (t) => {
    t.save = async function () {
      if (!this.leader && this.members?.length > 0) this.leader = this.members[0];
      if (!this.inviteCode) this.inviteCode = String(Math.floor(100000 + Math.random() * 900000));
      teamStore.set(this._id.toString(), this);
      return this;
    };
    t.getLeaderId = function () {
      if (this.leader) return this.leader._id ? this.leader._id.toString() : this.leader.toString();
      if (this.members?.length > 0) return this.members[0]._id ? this.members[0]._id.toString() : this.members[0].toString();
      return null;
    };
    return t;
  };

  const populateTeam = (t) => {
    if (!t) return null;
    const copy = { ...t, save: t.save, getLeaderId: t.getLeaderId };
    copy.members = (t.members || []).map((m) => {
      const mId = m?._id ? m._id.toString() : m?.toString();
      return userStore.get(mId) || { _id: m, name: "Member" };
    });
    if (t.leader) {
      const lId = t.leader?._id ? t.leader._id.toString() : t.leader.toString();
      copy.leader = userStore.get(lId) || t.leader;
    }
    return copy;
  };

  const matches = (doc, query = {}) => {
    for (const [k, v] of Object.entries(query)) {
      if (k === "$or") {
        if (!v.some((sub) => matches(doc, sub))) return false;
        continue;
      }
      const docVal = doc[k];
      if (v && typeof v === "object" && !Array.isArray(v) && !(v instanceof mongoose.Types.ObjectId)) {
        if (v.$in) {
          const inSet = new Set(v.$in.map((x) => x.toString()));
          if (Array.isArray(docVal)) {
            if (!docVal.some((item) => inSet.has((item?._id || item)?.toString()))) return false;
          } else if (!docVal || !inSet.has(docVal.toString())) return false;
        }
        if (v.$ne !== undefined && v.$ne === docVal) return false;
        if (v.$nin) {
          const ninSet = new Set(v.$nin.map((x) => x.toString()));
          if (docVal && ninSet.has(docVal.toString())) return false;
        }
      } else {
        const expected = v?._id ? v._id.toString() : v?.toString();
        if (Array.isArray(docVal)) {
          if (!docVal.some((item) => (item?._id || item)?.toString() === expected)) return false;
        } else {
          const actual = docVal === null || docVal === undefined ? null : (docVal?._id || docVal).toString();
          if (expected === null || expected === "null") {
            if (actual !== null) return false;
          } else if (actual !== expected) return false;
        }
      }
    }
    return true;
  };

  stub(Hackathon, "findById", (id) => wrapQuery(() => hackStore.get(String(id)) || null));
  stub(Hackathon, "findByIdAndUpdate", (id, update) =>
    wrapQuery(() => {
      const h = hackStore.get(String(id));
      if (!h) return null;
      Object.assign(h, update.$set || update);
      return h;
    })
  );
  stub(User, "findById", (id) => wrapQuery(() => userStore.get(String(id)) || null));
  stub(Team, "find", (query = {}) =>
    wrapQuery(() =>
      Array.from(teamStore.values())
        .filter((t) => matches(t, query))
        .sort((a, b) => (a.teamNumber || 0) - (b.teamNumber || 0))
        .map(populateTeam)
    )
  );
  stub(Team, "findById", (id) => wrapQuery(() => populateTeam(teamStore.get(String(id)) || null)));
  stub(Team, "findOne", (query = {}) =>
    wrapQuery(() => populateTeam(Array.from(teamStore.values()).find((t) => matches(t, query)) || null))
  );
  stub(Team, "countDocuments", (query = {}) =>
    wrapQuery(() => Array.from(teamStore.values()).filter((t) => matches(t, query)).length)
  );
  stub(Team, "create", async (input) => {
    const arr = Array.isArray(input) ? input : [input];
    const created = arr.map((item) => {
      // Enforce unique (hackathon, teamNumber) index just like MongoDB
      const conflict = Array.from(teamStore.values()).find(
        (existing) =>
          String(existing.hackathon) === String(item.hackathon) &&
          Number(existing.teamNumber) === Number(item.teamNumber)
      );
      if (conflict) {
        const dupErr = new Error(`E11000 duplicate key error on hackathon+teamNumber=${item.teamNumber}`);
        dupErr.code = 11000;
        throw dupErr;
      }
      const doc = attachTeamMethods({ _id: item._id || oid(), ...item });
      teamStore.set(doc._id.toString(), doc);
      return populateTeam(doc);
    });
    return Array.isArray(input) ? created : created[0];
  });
  stub(Team, "updateMany", async (query = {}, update = {}) => {
    let modifiedCount = 0;
    for (const t of teamStore.values()) {
      if (matches(t, query)) {
        Object.assign(t, update.$set || update);
        modifiedCount += 1;
      }
    }
    return { modifiedCount };
  });
  stub(Team, "deleteOne", async (query = {}) => {
    for (const [k, t] of teamStore.entries()) {
      if (matches(t, query)) {
        teamStore.delete(k);
        return { deletedCount: 1 };
      }
    }
    return { deletedCount: 0 };
  });
  stub(Registration, "find", (query = {}) =>
    wrapQuery(() =>
      Array.from(regStore.values())
        .filter((r) => matches(r, query))
        .map((r) => ({ ...r, student: userStore.get(String(r.student)) || r.student }))
    )
  );
  stub(Registration, "findOneAndUpdate", async (query, update) => {
    let r = Array.from(regStore.values()).find((doc) => matches(doc, query));
    if (!r) r = { _id: oid(), student: query.student, hackathon: query.hackathon, status: "registered" };
    Object.assign(r, update.$set || update);
    regStore.set(r._id.toString(), r);
    return r;
  });
  stub(Submission, "find", () => wrapQuery(() => []));
  stub(Payment, "updateMany", async () => ({ modifiedCount: 0 }));
  stub(AuditLog, "create", async (input) => {
    auditList.push(input);
    return input;
  });
  stub(Notification, "create", async (input) => {
    notifList.push(input);
    return input;
  });

  function reset() {
    hackStore.clear();
    teamStore.clear();
    userStore.clear();
    regStore.clear();
    auditList.length = 0;
    notifList.length = 0;
  }

  function makeHackathon({ minTeamSize = 1, maxTeamSize = 4, organizerId = oid() } = {}) {
    const h = {
      _id: oid(),
      title: "Solo Formation Hackathon",
      organizer: organizerId,
      minTeamSize,
      maxTeamSize,
      maxRegistrations: 100,
      registrationCount: 0,
      registrationStartAt: new Date(Date.now() - 86400000 * 2),
      registrationDeadline: new Date(Date.now() - 3600000),
      registrationOverride: "closed_early",
      registrationStatus: "closed",
      status: "ongoing",
      lifecycleStage: "team_finalization",
      teamsFormed: false,
      isRosterFinalized: false,
      registrationFee: 0,
      save: async () => h,
    };
    hackStore.set(h._id.toString(), h);
    return h;
  }

  function addStudent(h, name, { skills = [], domain = "", experienceLevel = "intermediate", teamFormationMode = "individual", team = null } = {}) {
    const u = {
      _id: oid(),
      name,
      email: `${name.toLowerCase().replace(/\s+/g, ".")}@hackhub.test`,
      role: "student",
      skills,
      preferredDomain: domain,
      experienceLevel,
    };
    userStore.set(u._id.toString(), u);
    const r = {
      _id: oid(),
      student: u._id,
      hackathon: h._id,
      status: "registered",
      currentStep: "done",
      teamFormationMode,
      skills,
      preferredDomain: domain,
      experienceLevel,
      team,
    };
    regStore.set(r._id.toString(), r);
    h.registrationCount += 1;
    return { user: u, reg: r };
  }

  function addExistingTeam(h, teamName, students, { isFinalized = false } = {}) {
    const teamNumber = teamStore.size + 1;
    const t = attachTeamMethods({
      _id: oid(),
      hackathon: h._id,
      teamNumber,
      teamName,
      members: students.map((s) => s.user._id),
      leader: students[0].user._id,
      createdBy: students[0].user._id,
      formationMode: "manual",
      formedByAI: false,
      isSoloTeam: students.length === 1,
      isFinalized,
      status: "active",
      inviteCode: String(200000 + teamNumber),
      inviteCodeStatus: "active",
      membershipHistory: [],
    });
    teamStore.set(t._id.toString(), t);
    for (const s of students) {
      regStore.get(s.reg._id.toString()).team = t._id;
      regStore.get(s.reg._id.toString()).teamFormationMode = "existing_team";
    }
    return t;
  }

  function assertNoDuplicateMembership(h) {
    const seen = new Map();
    for (const t of teamStore.values()) {
      if (String(t.hackathon) !== String(h._id)) continue;
      for (const m of t.members) {
        const mId = String(m._id || m);
        assert.strictEqual(seen.has(mId), false, `Duplicate membership detected for participant ${mId}`);
        seen.set(mId, String(t._id));
      }
    }
    return seen;
  }

  try {
    // SCENARIO 1: Min=1, Max=4, A+B in existing Team 1, C solo (team: null)
    await runTest("Scenario 1 (formTeams): Min=1 Max=4, existing [A,B] + solo C -> 2 teams, 3 participants", async () => {
      reset();
      const orgId = oid();
      const h = makeHackathon({ minTeamSize: 1, maxTeamSize: 4, organizerId: orgId });
      const a = addStudent(h, "Participant A", { skills: ["React"], teamFormationMode: "existing_team" });
      const b = addStudent(h, "Participant B", { skills: ["Node.js"], teamFormationMode: "existing_team" });
      const team1 = addExistingTeam(h, "Existing Team 1", [a, b]);
      const c = addStudent(h, "Participant C", { skills: ["Python"], teamFormationMode: "individual" });

      const ctx = mockReqRes({ user: { _id: orgId, role: "organizer" }, params: { hackathonId: h._id.toString() } });
      await formTeamsController(ctx.req, ctx.res, ctx.next);
      assert.strictEqual(ctx.getStatus(), 201);
      assert.strictEqual(ctx.getData().totalParticipants, 3);
      assert.strictEqual(ctx.getData().totalTeams, 1);
      assert.strictEqual(ctx.getData().totalTeamsOverall, 2);
      assert.strictEqual(ctx.getData().unmatchedCount, 0);

      assert.strictEqual(teamStore.size, 2);
      const team2 = Array.from(teamStore.values()).find((t) => String(t._id) !== String(team1._id));
      assert(team2, "Participant C must become a real Team 2 document");
      assert.strictEqual(team2.teamNumber, 2, "Must not collide with existing Team 1 teamNumber");
      assert.deepStrictEqual(team2.members.map(String), [String(c.user._id)]);
      assert.strictEqual(String(team2.leader), String(c.user._id));
      assert.strictEqual(team2.isSoloTeam, true);
      assert.strictEqual(String(regStore.get(c.reg._id.toString()).team), String(team2._id));
      assertNoDuplicateMembership(h);

      // Existing Team 1 preserved untouched
      assert.deepStrictEqual(
        teamStore.get(team1._id.toString()).members.map(String).sort(),
        [String(a.user._id), String(b.user._id)].sort()
      );

      // Organizer finalization status & roster finalize both succeed with 2 teams / 3 participants
      const statusCtx = mockReqRes({ user: { _id: orgId, role: "organizer" }, params: { hackathonId: h._id.toString() } });
      await getFinalizationStatus(statusCtx.req, statusCtx.res, statusCtx.next);
      assert.strictEqual(statusCtx.getData().totalTeams, 2);
      assert.strictEqual(statusCtx.getData().totalParticipants, 3);

      const finCtx = mockReqRes({ user: { _id: orgId, role: "organizer" }, params: { hackathonId: h._id.toString() } });
      await finalizeRoster(finCtx.req, finCtx.res, finCtx.next);
      assert.strictEqual(finCtx.getStatus(), 200);
      assert.strictEqual(Array.from(teamStore.values()).every((t) => t.isFinalized), true);
    });

    await runTest("Scenario 1b (ai-proposals generate + apply): Min=1 Max=4, existing [A,B] + unassigned solo C -> proposes & creates Team 2", async () => {
      reset();
      const orgId = oid();
      const h = makeHackathon({ minTeamSize: 1, maxTeamSize: 4, organizerId: orgId });
      const a = addStudent(h, "Participant A", { skills: ["React"], teamFormationMode: "existing_team" });
      const b = addStudent(h, "Participant B", { skills: ["Node.js"], teamFormationMode: "existing_team" });
      addExistingTeam(h, "Team 1", [a, b]);
      const c = addStudent(h, "Participant C", { skills: ["Python"], teamFormationMode: "individual" });

      const propRes = await generateAiTeamProposals(h._id.toString(), { actorId: orgId });
      assert.strictEqual(propRes.eligibleSoloCount, 1);
      assert.strictEqual(propRes.proposedTeamsCount, 1);
      assert.strictEqual(propRes.unmatchedCount, 0);
      assert.strictEqual(propRes.proposals[0].matchingStrategy, "solo");
      assert.strictEqual(propRes.proposals[0].teamNumberSuggestion, 2);
      assert.strictEqual(propRes.proposals[0].members.length, 1);

      const applyRes = await applyAcceptedProposals(h._id.toString(), propRes.proposals, orgId);
      assert.strictEqual(applyRes.teams.length, 1);
      assert.strictEqual(teamStore.size, 2);
      assert.strictEqual(String(regStore.get(c.reg._id.toString()).team), String(applyRes.teams[0]._id));
      assertNoDuplicateMembership(h);
    });

    // SCENARIO 2: Min=1, Max=4, 3 solo participants
    await runTest("Scenario 2: Min=1 Max=4, 3 solo participants -> matched cleanly with zero orphaned", async () => {
      reset();
      const h = makeHackathon({ minTeamSize: 1, maxTeamSize: 4 });
      addStudent(h, "Solo 1", { skills: ["React", "HTML", "CSS"], domain: "FinTech" });
      addStudent(h, "Solo 2", { skills: ["Python", "FastAPI"], domain: "FinTech" });
      addStudent(h, "Solo 3", { skills: ["PostgreSQL", "Docker"], domain: "FinTech" });

      const res = await formTeams(h._id.toString());
      assert.strictEqual(res.totalParticipants, 3);
      assert.strictEqual(res.totalStudents, 3);
      assert.strictEqual(res.unmatchedCount, 0);
      for (const t of teamStore.values()) {
        assert(t.members.length >= 1 && t.members.length <= 4);
      }
      const seen = assertNoDuplicateMembership(h);
      assert.strictEqual(seen.size, 3);
    });

    // SCENARIO 3: Min=2, Max=4, existing [A,B] + solo C -> C stays pending (no 1-member team!)
    await runTest("Scenario 3: Min=2 Max=4, existing [A,B] + solo C -> existing team valid, solo C stays pending", async () => {
      reset();
      const orgId = oid();
      const h = makeHackathon({ minTeamSize: 2, maxTeamSize: 4, organizerId: orgId });
      const a = addStudent(h, "A", { skills: ["React"], teamFormationMode: "existing_team" });
      const b = addStudent(h, "B", { skills: ["Node.js"], teamFormationMode: "existing_team" });
      addExistingTeam(h, "Team Alpha", [a, b]);
      const c = addStudent(h, "C", { skills: ["Python"], teamFormationMode: "individual" });

      const res = await formTeams(h._id.toString());
      assert.strictEqual(teamStore.size, 1, "Must NOT create an invalid 1-member team when minTeamSize=2");
      assert.strictEqual(res.totalTeams, 0);
      assert.strictEqual(res.totalTeamsOverall, 1);
      assert.strictEqual(res.unmatchedCount, 1);
      assert.strictEqual(String(res.pendingParticipants[0].studentId), String(c.user._id));
      assert.strictEqual(regStore.get(c.reg._id.toString()).team, null);

      const propRes = await generateAiTeamProposals(h._id.toString(), { actorId: orgId });
      assert.strictEqual(propRes.proposedTeamsCount, 0);
      assert.strictEqual(propRes.unmatchedCount, 1);
    });

    // SCENARIO 4: Min=1, Max=4, 5 solo participants -> all 5 accounted for, none > 4
    await runTest("Scenario 4: Min=1 Max=4, 5 solo participants -> all 5 assigned, max size <= 4", async () => {
      reset();
      const h = makeHackathon({ minTeamSize: 1, maxTeamSize: 4 });
      for (let i = 1; i <= 5; i++) {
        addStudent(h, `Solo ${i}`, { skills: i % 2 === 0 ? ["React"] : ["Node.js"] });
      }
      const res = await formTeams(h._id.toString());
      assert.strictEqual(res.totalStudents, 5);
      assert.strictEqual(res.unmatchedCount, 0);
      assert.strictEqual(teamStore.size, 2);
      for (const t of teamStore.values()) {
        assert(t.members.length >= 1 && t.members.length <= 4, `Team size ${t.members.length} out of bounds`);
      }
      const seen = assertNoDuplicateMembership(h);
      assert.strictEqual(seen.size, 5);
    });

    // SCENARIO 5: Idempotency — run AI team formation twice -> zero duplicates
    await runTest("Scenario 5: Running formTeams twice is idempotent with zero duplicate teams or memberships", async () => {
      reset();
      const orgId = oid();
      const h = makeHackathon({ minTeamSize: 1, maxTeamSize: 4, organizerId: orgId });
      const a = addStudent(h, "A", { teamFormationMode: "existing_team" });
      const b = addStudent(h, "B", { teamFormationMode: "existing_team" });
      addExistingTeam(h, "Team 1", [a, b]);
      addStudent(h, "C", { skills: ["Python"], teamFormationMode: "individual" });

      const firstCtx = mockReqRes({ user: { _id: orgId, role: "organizer" }, params: { hackathonId: h._id.toString() } });
      await formTeamsController(firstCtx.req, firstCtx.res, firstCtx.next);
      assert.strictEqual(firstCtx.getStatus(), 201);
      assert.strictEqual(teamStore.size, 2);

      const secondCtx = mockReqRes({ user: { _id: orgId, role: "organizer" }, params: { hackathonId: h._id.toString() } });
      await formTeamsController(secondCtx.req, secondCtx.res, secondCtx.next);
      assert.strictEqual(secondCtx.getStatus(), 200);
      assert.strictEqual(secondCtx.getData().alreadyFormed, true);
      assert.strictEqual(secondCtx.getData().totalTeams, 0);
      assert.strictEqual(secondCtx.getData().totalTeamsOverall, 2);
      assert.strictEqual(teamStore.size, 2, "Must not create duplicate teams on re-run");
      assert.strictEqual(assertNoDuplicateMembership(h).size, 3);
    });

    // SCENARIO 6: Mix existing teams, legacy null-mode solo registration, and AI-matched participants
    await runTest("Scenario 6: Mixed existing team + finalized team + individual + legacy null-mode solo -> every eligible participant accounted for exactly once", async () => {
      reset();
      const orgId = oid();
      const h = makeHackathon({ minTeamSize: 1, maxTeamSize: 4, organizerId: orgId });

      const a = addStudent(h, "A", { teamFormationMode: "existing_team" });
      const b = addStudent(h, "B", { teamFormationMode: "existing_team" });
      addExistingTeam(h, "Finalized Squad", [a, b], { isFinalized: true });

      const c = addStudent(h, "C", { skills: ["React", "CSS"], teamFormationMode: "individual" });
      const d = addStudent(h, "D", { skills: ["Python", "FastAPI"], teamFormationMode: null }); // legacy solo registration
      const e = addStudent(h, "E", { skills: ["PostgreSQL"], teamFormationMode: "individual" });

      const res = await formTeams(h._id.toString(), { actorId: orgId });
      assert.strictEqual(res.totalParticipants, 5);
      assert.strictEqual(res.unmatchedCount, 0);
      assert.strictEqual(res.totalStudents, 3);
      assert.strictEqual(teamStore.size, 2);
      const seen = assertNoDuplicateMembership(h);
      assert.strictEqual(seen.size, 5);
      assert(seen.has(String(c.user._id)));
      assert(seen.has(String(d.user._id)));
      assert(seen.has(String(e.user._id)));

      const teamsCtx = mockReqRes({ user: { _id: orgId, role: "organizer" }, params: { hackathonId: h._id.toString() } });
      await getHackathonTeams(teamsCtx.req, teamsCtx.res, teamsCtx.next);
      assert.strictEqual(teamsCtx.getData().count, 2);
    });
  } finally {
    for (const { obj, method, orig } of backups.reverse()) {
      obj[method] = orig;
    }
  }

  console.log("\n=================================================================");
  console.log(`   TEST RESULTS: ${passed} PASSED | ${failed} FAILED`);
  console.log("=================================================================\n");
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
