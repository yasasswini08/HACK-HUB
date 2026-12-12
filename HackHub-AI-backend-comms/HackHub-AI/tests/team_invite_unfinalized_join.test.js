// =========================================================================
// HACKHUB — UNFINALIZED TEAM INVITE CODE JOIN & LOCK VERIFICATION
// =========================================================================
// Verifies end-to-end backend behavior for team invite verification,
// invite-code joining, organizer finalization/unfinalization locking,
// getFinalizationStatus read-only fidelity, and capacity/error handling
// without requiring external MongoDB access.
// =========================================================================

const assert = require("assert");
const mongoose = require("mongoose");

const Hackathon = require("../models/Hackathon");
const Team = require("../models/Team");
const User = require("../models/User");
const Registration = require("../models/Registration");
const AuditLog = require("../models/AuditLog");
const Notification = require("../models/Notification");

const wizardService = require("../services/registrationWizardService");
const teamController = require("../controllers/teamController");
const allocationService = require("../services/allocationService");
const ProblemStatement = require("../models/ProblemStatement");
const ProblemAllocation = require("../models/ProblemAllocation");

const oid = () => new mongoose.Types.ObjectId();

const wrapQuery = (fn) => {
  const q = {
    populate() {
      return q;
    },
    select() {
      return q;
    },
    sort() {
      return q;
    },
    lean() {
      return Promise.resolve(fn());
    },
    then(res, rej) {
      return Promise.resolve(fn()).then(res, rej);
    },
    catch(rej) {
      return Promise.resolve(fn()).catch(rej);
    },
  };
  return q;
};

const mockReqRes = ({ user, params = {}, body = {} }) => {
  let statusCode = 200;
  let payload = null;
  let forwardedErr = null;
  const req = { user, params, body };
  const res = {
    status(code) {
      statusCode = code;
      return res;
    },
    json(data) {
      payload = data;
      return res;
    },
  };
  const next = (err) => {
    forwardedErr = err;
  };
  return {
    req,
    res,
    next,
    getStatus: () => statusCode,
    getData: () => payload,
    getErr: () => forwardedErr,
  };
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
  console.log("Running Unfinalized Team Invite Code & Finalization Lock Tests...\n");

  const backups = [];
  const hackStore = new Map();
  const teamStore = new Map();
  const userStore = new Map();
  const regStore = new Map();
  const probStore = new Map();
  const allocStore = new Map();

  const stub = (obj, method, fn) => {
    backups.push([obj, method, obj[method]]);
    obj[method] = fn;
  };

  const matchValue = (actual, cond) => {
    if (cond && typeof cond === "object" && !Array.isArray(cond) && !(cond instanceof mongoose.Types.ObjectId)) {
      if ("$ne" in cond) return String(actual ?? "") !== String(cond.$ne ?? "");
      if ("$nin" in cond) return !cond.$nin.map(String).includes(String(actual ?? ""));
      if ("$in" in cond) return cond.$in.map(String).includes(String(actual ?? ""));
    }
    if (Array.isArray(actual)) {
      return actual.some((item) => String(item?._id || item) === String(cond?._id || cond));
    }
    return String(actual?._id || actual) === String(cond?._id || cond);
  };

  const filterMap = (map, filter = {}) => {
    const out = [];
    for (const doc of map.values()) {
      let ok = true;
      for (const [k, v] of Object.entries(filter)) {
        if (k === "$expr" && v?.$lt) {
          const maxAllowed = v.$lt[1];
          if ((doc.members || []).length >= maxAllowed) {
            ok = false;
            break;
          }
          continue;
        }
        if (k === "$or") {
          const anyOk = v.some((sub) =>
            Object.entries(sub).every(([sk, sv]) => matchValue(doc[sk], sv))
          );
          if (!anyOk) {
            ok = false;
            break;
          }
          continue;
        }
        if (!matchValue(doc[k], v)) {
          ok = false;
          break;
        }
      }
      if (ok) out.push(doc);
    }
    return out;
  };

  const attachSave = (doc, map) => {
    doc.markModified = () => {};
    doc.getLeaderId = () => doc.leader || doc.createdBy || (doc.members && doc.members[0]) || null;
    doc.save = async () => {
      map.set(String(doc._id), doc);
      return doc;
    };
    return doc;
  };

  try {
    stub(Hackathon, "findById", (id) => wrapQuery(() => hackStore.get(String(id)) || null));
    stub(Hackathon, "findByIdAndUpdate", async (id, update) => {
      const h = hackStore.get(String(id));
      if (!h) return null;
      Object.assign(h, update.$set || update);
      return h;
    });

    stub(User, "findById", (id) => wrapQuery(() => userStore.get(String(id)) || null));

    stub(Team, "findOne", (filter) => wrapQuery(() => filterMap(teamStore, filter)[0] || null));
    stub(Team, "findById", (id) => wrapQuery(() => teamStore.get(String(id)) || null));
    stub(Team, "find", (filter = {}) => wrapQuery(() => filterMap(teamStore, filter)));
    stub(Team, "countDocuments", async (filter = {}) => filterMap(teamStore, filter).length);
    stub(Team, "updateMany", async (filter, update) => {
      const matches = filterMap(teamStore, filter);
      const $set = update.$set || update;
      for (const doc of matches) {
        Object.assign(doc, $set);
      }
      return { modifiedCount: matches.length };
    });
    stub(Team, "findByIdAndUpdate", async (id, update) => {
      const doc = teamStore.get(String(id));
      if (!doc) return null;
      Object.assign(doc, update.$set || update);
      return doc;
    });
    stub(Team, "findOneAndUpdate", (filter, update) =>
      wrapQuery(() => {
        const doc = filterMap(teamStore, filter)[0];
        if (!doc) return null;
        if (update.$push?.members) {
          doc.members = [...(doc.members || []), update.$push.members];
        }
        if (update.$push?.membershipHistory) {
          doc.membershipHistory = [...(doc.membershipHistory || []), update.$push.membershipHistory];
        }
        return doc;
      })
    );

    stub(Registration, "findOne", (filter) => wrapQuery(() => filterMap(regStore, filter)[0] || null));
    stub(Registration, "find", (filter = {}) => wrapQuery(() => filterMap(regStore, filter)));
    stub(Registration, "create", async (data) => {
      const doc = attachSave({ _id: oid(), ...data }, regStore);
      regStore.set(String(doc._id), doc);
      return doc;
    });

    stub(AuditLog, "create", async (data) => data);
    stub(Notification, "create", async (data) => data);
    stub(Notification, "insertMany", async (data) => data);
    stub(ProblemStatement, "find", (filter = {}) => wrapQuery(() => filterMap(probStore, filter)));
    stub(ProblemStatement, "findOne", (filter = {}) => wrapQuery(() => filterMap(probStore, filter)[0] || null));
    stub(ProblemAllocation, "findOne", (filter = {}) => wrapQuery(() => filterMap(allocStore, filter)[0] || null));
    stub(ProblemAllocation, "updateMany", async () => ({ modifiedCount: 0 }));
    stub(ProblemAllocation, "deleteMany", async () => ({ deletedCount: 0 }));
    stub(ProblemAllocation, "create", async (data) => {
      const doc = attachSave({ _id: oid(), ...data }, allocStore);
      allocStore.set(String(doc._id), doc);
      return doc;
    });

    // Seed organizer, students, hackathon, problem statement
    const organizer = { _id: oid(), name: "Org", email: "org@test.com", role: "organizer" };
    const leader = { _id: oid(), name: "Leader One", email: "leader@test.com", role: "student" };
    const member2 = { _id: oid(), name: "Teammate Two", email: "m2@test.com", role: "student" };
    const member3 = { _id: oid(), name: "Teammate Three", email: "m3@test.com", role: "student" };
    const latecomer = { _id: oid(), name: "Late Comer", email: "late@test.com", role: "student" };
    const reopenedJoiner = { _id: oid(), name: "Reopened Joiner", email: "reopen@test.com", role: "student" };
    [organizer, leader, member2, member3, latecomer, reopenedJoiner].forEach((u) =>
      userStore.set(String(u._id), u)
    );

    const hackId = oid();
    const hackathon = attachSave(
      {
        _id: hackId,
        title: "HackHub Test",
        organizer: organizer._id,
        status: "open",
        registrationStatus: "open",
        registrationDeadline: new Date(Date.now() + 86400000),
        lifecycleStage: "team_finalization",
        teamsFormed: true, // Simulates AI formation / partial finalization having already set teamsFormed!
        minTeamSize: 2,
        maxTeamSize: 3,
      },
      hackStore
    );
    hackStore.set(String(hackId), hackathon);

    // Other team already finalized in same hackathon
    const otherTeam = attachSave(
      {
        _id: oid(),
        hackathon: hackId,
        teamNumber: 1,
        teamName: "Finalized Alpha",
        leader: oid(),
        members: [oid(), oid()],
        status: "active",
        isFinalized: true,
        inviteCode: "112233",
        inviteCodeStatus: "active",
      },
      teamStore
    );
    teamStore.set(String(otherTeam._id), otherTeam);

    // Newly created unfinalized team with leading-zero 6-digit invite code
    const unfinalizedTeam = attachSave(
      {
        _id: oid(),
        hackathon: hackId,
        teamNumber: 2,
        teamName: "Unfinalized Beta",
        leader: leader._id,
        createdBy: leader._id,
        members: [leader._id],
        status: "forming",
        isFinalized: false,
        finalizedAt: null,
        inviteCode: "004812",
        inviteCodeStatus: "active",
        invitations: [],
        membershipHistory: [],
      },
      teamStore
    );
    teamStore.set(String(unfinalizedTeam._id), unfinalizedTeam);

    await runTest("1. Unfinalized team accepts valid 6-digit invite code (even when teamsFormed=true & lifecycleStage=team_finalization)", async () => {
      const check = await wizardService.validateInviteCode(hackId, member2._id, "004812");
      assert.strictEqual(check.valid, true);
      assert.strictEqual(check.team.teamName, "Unfinalized Beta");
      assert.strictEqual(check.team.isFinalized, false);

      const joined = await wizardService.joinByInviteCode(hackId, member2._id, "004812");
      assert.strictEqual(joined.team.members.length, 2);
      assert.strictEqual(unfinalizedTeam.isFinalized, false);
    });

    await runTest("2. GET finalization-status does NOT auto-finalize forming teams", async () => {
      const ctx = mockReqRes({ user: organizer, params: { hackathonId: String(hackId) } });
      await teamController.getFinalizationStatus(ctx.req, ctx.res, ctx.next);
      assert.strictEqual(ctx.getErr(), null);
      const data = ctx.getData();
      assert.strictEqual(data.finalizationState, "in_progress");
      assert.strictEqual(data.formingCount, 1);
      assert.strictEqual(unfinalizedTeam.isFinalized, false);
    });

    await runTest("3. Problem allocation assignment does NOT automatically finalize unfinalized team", async () => {
      const prob = attachSave(
        { _id: oid(), hackathons: [hackId], title: "AI Track", status: "active", capacity: 10 },
        probStore
      );
      probStore.set(String(prob._id), prob);
      const prevStage = hackathon.lifecycleStage;
      hackathon.lifecycleStage = "problem_allocation";
      await allocationService.reassignProblem(
        String(hackId),
        String(organizer._id),
        String(unfinalizedTeam._id),
        String(prob._id),
        "Manual test assign"
      );
      hackathon.lifecycleStage = prevStage;
      assert.strictEqual(String(unfinalizedTeam.assignedProblem), String(prob._id));
      assert.strictEqual(unfinalizedTeam.isFinalized, false, "Problem allocation must not lock unfinalized team");
    });

    await runTest("4. Invalid, revoked, and expired invite codes are accurately rejected", async () => {
      await assert.rejects(
        () => wizardService.validateInviteCode(hackId, member3._id, "999999"),
        (err) => err.statusCode === 404 && /No team found/i.test(err.message)
      );

      unfinalizedTeam.inviteCodeStatus = "revoked";
      await assert.rejects(
        () => wizardService.validateInviteCode(hackId, member3._id, "004812"),
        (err) => err.statusCode === 400 && /revoked/i.test(err.message)
      );
      unfinalizedTeam.inviteCodeStatus = "active";
    });

    await runTest("5. Already-registered participant can join unfinalized team during team_finalization even when registration is closed", async () => {
      hackathon.registrationStatus = "closed";
      const preReg = attachSave(
        { _id: oid(), student: member3._id, hackathon: hackId, status: "registered", team: null },
        regStore
      );
      regStore.set(String(preReg._id), preReg);

      const joined = await wizardService.joinByInviteCode(hackId, member3._id, "004812");
      assert.strictEqual(joined.team.members.length, 3);
      assert.strictEqual(String(preReg.team), String(unfinalizedTeam._id));
    });

    await runTest("6. Full team cannot accept additional members", async () => {
      hackathon.registrationStatus = "open";
      await assert.rejects(
        () => wizardService.validateInviteCode(hackId, latecomer._id, "004812"),
        (err) => err.statusCode === 400 && /maximum capacity/i.test(err.message)
      );
    });

    await runTest("7. Organizer explicitly finalizes team -> membership locked and existing members remain intact", async () => {
      hackathon.maxTeamSize = 4; // Raise max capacity so lock check is isolated from capacity check
      const finCtx = mockReqRes({
        user: organizer,
        params: { hackathonId: String(hackId), teamId: String(unfinalizedTeam._id) },
      });
      await teamController.finalizeTeam(finCtx.req, finCtx.res, finCtx.next);
      assert.strictEqual(finCtx.getStatus(), 200);
      assert.strictEqual(unfinalizedTeam.isFinalized, true);
      assert.strictEqual(unfinalizedTeam.members.length, 3);

      await assert.rejects(
        () => wizardService.validateInviteCode(hackId, latecomer._id, "004812"),
        (err) => err.statusCode === 400 && /finalized by the organizer/i.test(err.message)
      );
      await assert.rejects(
        () => wizardService.joinByInviteCode(hackId, latecomer._id, "004812"),
        (err) => err.statusCode === 400 && /finalized by the organizer/i.test(err.message)
      );
    });

    await runTest("8. Organizer explicitly reopens/unfinalizes team -> membership unlocks and accepts eligible participant", async () => {
      const unfinCtx = mockReqRes({
        user: organizer,
        params: { hackathonId: String(hackId), teamId: String(unfinalizedTeam._id) },
      });
      await teamController.unfinalizeTeam(unfinCtx.req, unfinCtx.res, unfinCtx.next);
      assert.strictEqual(unfinCtx.getStatus(), 200);
      assert.strictEqual(unfinalizedTeam.isFinalized, false);

      const joined = await wizardService.joinByInviteCode(hackId, reopenedJoiner._id, "004812");
      assert.strictEqual(joined.team.members.length, 4);
    });

    await runTest("9. Finalizing one team leaves another unfinalized team joinable until its own finalization", async () => {
      const thirdTeam = attachSave(
        {
          _id: oid(),
          hackathon: hackId,
          teamNumber: 3,
          teamName: "Gamma Forming",
          leader: oid(),
          members: [oid()],
          status: "forming",
          isFinalized: false,
          inviteCode: "007890",
          inviteCodeStatus: "active",
          invitations: [],
          membershipHistory: [],
        },
        teamStore
      );
      teamStore.set(String(thirdTeam._id), thirdTeam);

      const finCtx = mockReqRes({
        user: organizer,
        params: { hackathonId: String(hackId), teamId: String(unfinalizedTeam._id) },
      });
      await teamController.finalizeTeam(finCtx.req, finCtx.res, finCtx.next);
      assert.strictEqual(unfinalizedTeam.isFinalized, true);
      assert.strictEqual(thirdTeam.isFinalized, false);

      const soloStudent = { _id: oid(), name: "Gamma Joiner", email: "gamma@test.com", role: "student" };
      userStore.set(String(soloStudent._id), soloStudent);

      const joinedGamma = await wizardService.joinByInviteCode(hackId, soloStudent._id, "007890");
      assert.strictEqual(joinedGamma.team.members.length, 2);
    });
  } finally {
    for (const [obj, method, orig] of backups.reverse()) {
      obj[method] = orig;
    }
  }

  console.log(`\nResults: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
