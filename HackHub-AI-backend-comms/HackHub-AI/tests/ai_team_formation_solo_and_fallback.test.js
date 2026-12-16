// =========================================================================
// HACKHUB — AI-POWERED TEAM FORMATION: SOLO ELIGIBILITY, SKILL COMPLEMENTARITY,
// INTELLIGENT FALLBACK, CONSOLIDATION & EDGE CASE VERIFICATION
// =========================================================================
// Tests all 15 edge cases & backend/controller/matching-engine workflows
// using an isolated in-memory Mongoose store (no network Atlas dependency).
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

const {
  normalizeSkill,
  normalizeParticipant,
  calculatePairCompatibility,
  formOptimalTeams,
} = require("../services/matchingEngine");

const {
  resolveMatchingPool,
  generateAiTeamProposals,
  recalculateProposedTeam,
  applyAcceptedProposals,
} = require("../services/aiTeamMatchingService");

const {
  getFinalizationStatus,
  generateAiProposals,
  applyAiProposals,
  getHackathonTeams,
  getMyTeam,
  finalizeTeam,
} = require("../controllers/teamController");

const { joinByInviteCode } = require("../services/registrationWizardService");

const oid = () => new mongoose.Types.ObjectId();

function wrapQuery(fn) {
  const q = {
    _lean: false,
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
      q._lean = true;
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
}

function mockReqRes({ user, params = {}, body = {}, query = {} }) {
  let statusCode = 200;
  let payload = null;
  let forwardedErr = null;
  const req = { user, params, body, query };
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
  console.log("  HACKHUB — AI TEAM FORMATION (SOLO + COMPLEMENTARY + FALLBACK)  ");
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
  const subStore = new Map();
  const payStore = new Map();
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

  const populateTeamDoc = (t) => {
    if (!t) return null;
    const copy = { ...t };
    copy.getLeaderId = t.getLeaderId;
    copy.save = t.save;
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

  const matchesFilter = (doc, query = {}) => {
    for (const [k, v] of Object.entries(query)) {
      if (k === "$or") {
        const anyMatch = v.some((sub) => matchesFilter(doc, sub));
        if (!anyMatch) return false;
        continue;
      }
      if (k === "$expr") continue;
      const docVal = doc[k];
      if (v && typeof v === "object" && !Array.isArray(v) && !(v instanceof mongoose.Types.ObjectId)) {
        if (v.$in) {
          const inSet = new Set(v.$in.map((x) => x.toString()));
          if (Array.isArray(docVal)) {
            if (!docVal.some((item) => inSet.has((item?._id || item)?.toString()))) return false;
          } else if (!docVal || !inSet.has(docVal.toString())) {
            return false;
          }
        }
        if (v.$ne !== undefined) {
          if (v.$ne === docVal) return false;
        }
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
          } else if (actual !== expected) {
            return false;
          }
        }
      }
    }
    return true;
  };

  // Stub models cleanly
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
        .filter((t) => matchesFilter(t, query))
        .sort((a, b) => (a.teamNumber || 0) - (b.teamNumber || 0))
        .map(populateTeamDoc)
    )
  );
  stub(Team, "findById", (id) => wrapQuery(() => populateTeamDoc(teamStore.get(String(id)) || null)));
  stub(Team, "findOne", (query = {}) =>
    wrapQuery(() => {
      const found = Array.from(teamStore.values()).find((t) => matchesFilter(t, query));
      return populateTeamDoc(found || null);
    })
  );
  stub(Team, "countDocuments", (query = {}) =>
    wrapQuery(() => Array.from(teamStore.values()).filter((t) => matchesFilter(t, query)).length)
  );
  stub(Team, "create", async (input) => {
    const arr = Array.isArray(input) ? input : [input];
    const created = arr.map((item) => {
      const doc = attachTeamMethods({
        _id: item._id || oid(),
        inviteCodeStatus: "active",
        inviteCodeCreatedAt: new Date(),
        ...item,
      });
      teamStore.set(doc._id.toString(), doc);
      return populateTeamDoc(doc);
    });
    return Array.isArray(input) ? created : created[0];
  });
  stub(Team, "findOneAndUpdate", (query, update) =>
    wrapQuery(() => {
      const target = Array.from(teamStore.values()).find((t) => matchesFilter(t, query));
      if (!target) return null;
      if (query.$expr?.$lt && (target.members || []).length >= (query.$expr.$lt[1] || 4)) {
        return null;
      }
      if (update.$push?.members) target.members.push(update.$push.members);
      if (update.$push?.membershipHistory) {
        target.membershipHistory = target.membershipHistory || [];
        target.membershipHistory.push(update.$push.membershipHistory);
      }
      if (update.$set) Object.assign(target, update.$set);
      return populateTeamDoc(target);
    })
  );
  stub(Team, "deleteOne", async (query = {}) => {
    for (const [k, t] of teamStore.entries()) {
      if (matchesFilter(t, query)) {
        teamStore.delete(k);
        return { deletedCount: 1 };
      }
    }
    return { deletedCount: 0 };
  });

  stub(Registration, "find", (query = {}) =>
    wrapQuery(() =>
      Array.from(regStore.values())
        .filter((r) => matchesFilter(r, query))
        .map((r) => ({
          ...r,
          student: userStore.get(String(r.student)) || r.student,
          save: async () => {
            regStore.set(r._id.toString(), r);
            return r;
          },
        }))
    )
  );
  stub(Registration, "findOne", (query = {}) =>
    wrapQuery(() => {
      const r = Array.from(regStore.values()).find((doc) => matchesFilter(doc, query));
      if (!r) return null;
      return {
        ...r,
        student: userStore.get(String(r.student)) || r.student,
        save: async () => {
          regStore.set(r._id.toString(), r);
          return r;
        },
      };
    })
  );
  stub(Registration, "findOneAndUpdate", async (query, update) => {
    let r = Array.from(regStore.values()).find((doc) => matchesFilter(doc, query));
    if (!r) {
      r = { _id: oid(), student: query.student, hackathon: query.hackathon, status: "registered" };
    }
    if (update.$set) Object.assign(r, update.$set);
    else Object.assign(r, update);
    regStore.set(r._id.toString(), r);
    return r;
  });

  stub(Submission, "find", (query = {}) =>
    wrapQuery(() => Array.from(subStore.values()).filter((s) => matchesFilter(s, query)))
  );
  stub(Payment, "updateMany", async (query, update) => {
    let count = 0;
    for (const p of payStore.values()) {
      if (matchesFilter(p, query)) {
        Object.assign(p, update.$set || update);
        count += 1;
      }
    }
    return { modifiedCount: count };
  });
  stub(AuditLog, "create", async (input) => {
    const arr = Array.isArray(input) ? input : [input];
    arr.forEach((a) => auditList.push(a));
    return input;
  });
  stub(Notification, "create", async (input) => {
    notifList.push(input);
    return input;
  });

  function resetStores() {
    hackStore.clear();
    teamStore.clear();
    userStore.clear();
    regStore.clear();
    subStore.clear();
    payStore.clear();
    auditList.length = 0;
    notifList.length = 0;
  }

  function createHackathon({ minTeamSize = 1, maxTeamSize = 4, organizerId = oid(), stage = "team_finalization" } = {}) {
    const h = {
      _id: oid(),
      title: "HackHub Test Event",
      organizer: organizerId,
      minTeamSize,
      maxTeamSize,
      registrationStatus: "open",
      lifecycleStage: stage,
      isRosterFinalized: false,
      teamsFormed: false,
      registrationFee: 0,
      save: async () => h,
    };
    hackStore.set(h._id.toString(), h);
    return h;
  }

  function addStudentWithSoloTeam({
    hackathon,
    name,
    skills = [],
    preferredDomain = "",
    experienceLevel = "intermediate",
    createSoloTeam = true,
    teamFormationMode = "individual",
    isFinalized = false,
    teamName = null,
    inviteCode = null,
  }) {
    const u = {
      _id: oid(),
      name,
      email: `${name.toLowerCase().replace(/\s+/g, ".")}@hackhub.test`,
      role: "student",
      skills,
      preferredDomain,
      experienceLevel,
    };
    userStore.set(u._id.toString(), u);

    let soloTeam = null;
    if (createSoloTeam) {
      soloTeam = attachTeamMethods({
        _id: oid(),
        hackathon: hackathon._id,
        teamNumber: teamStore.size + 1,
        teamName: teamName || `${name} (Solo)`,
        members: [u._id],
        leader: u._id,
        createdBy: u._id,
        formationMode: "manual",
        formedByAI: false,
        isSoloTeam: teamFormationMode === "individual",
        isFinalized,
        finalizedAt: isFinalized ? new Date() : null,
        status: "active",
        inviteCode: inviteCode || String(100000 + teamStore.size + 1),
        inviteCodeStatus: "active",
        membershipHistory: [],
      });
      teamStore.set(soloTeam._id.toString(), soloTeam);
    }

    const r = {
      _id: oid(),
      student: u._id,
      hackathon: hackathon._id,
      status: "registered",
      currentStep: "done",
      teamFormationMode,
      skills,
      preferredDomain,
      experienceLevel,
      team: soloTeam ? soloTeam._id : null,
    };
    regStore.set(r._id.toString(), r);

    return { user: u, registration: r, soloTeam };
  }

  try {
    // 1. Skill Normalization & Complementarity Priority over Redundant Clones
    await runTest("0. Skill alias normalization & complementary pairing priority", async () => {
      assert.strictEqual(normalizeSkill("React.js"), "React");
      assert.strictEqual(normalizeSkill("Python Backend"), "Python Development");
      assert.strictEqual(normalizeSkill("NodeJS"), "Node.js");
      assert.strictEqual(normalizeSkill("ML"), "Machine Learning");

      const feA = normalizeParticipant({
        preferredDomain: "Web Development",
        skills: ["Web Development", "React.js", "HTML", "CSS", "JavaScript"],
        student: { _id: oid(), name: "Person A" },
      });
      const beB = normalizeParticipant({
        preferredDomain: "AI/ML",
        skills: ["Python", "FastAPI", "Backend Development", "API Development"],
        student: { _id: oid(), name: "Person B" },
      });
      const feClone = normalizeParticipant({
        preferredDomain: "Web Development",
        skills: ["Web Development", "React", "HTML", "CSS", "JavaScript"],
        student: { _id: oid(), name: "Person C" },
      });

      const compAB = calculatePairCompatibility(feA, beB);
      const compAC = calculatePairCompatibility(feA, feClone);
      assert(compAB.isComplementaryPair, "Frontend + Backend identified as complementary pair");
      assert(
        compAB.score > compAC.score,
        `Frontend + Backend across different domains (${compAB.score}) strictly beats identical Frontend clone (${compAC.score})`
      );
    });

    // Edge Case 1: Three solo participants WITH pre-created 1-member solo teams & complementary skills
    await runTest("1. Three solo-team participants (Yasasswini, Tarun, Bala) eligible & matched by complementary skills", async () => {
      resetStores();
      const orgId = oid();
      const h = createHackathon({ minTeamSize: 1, maxTeamSize: 4, organizerId: orgId });

      const y = addStudentWithSoloTeam({
        hackathon: h,
        name: "Yasasswini",
        skills: ["Web Development", "React.js", "HTML", "CSS", "JavaScript"],
        preferredDomain: "Web Development",
        teamName: "Yasasswini (Solo)",
      });
      const t = addStudentWithSoloTeam({
        hackathon: h,
        name: "Tarun",
        skills: ["Python Backend", "FastAPI", "API Development"],
        preferredDomain: "DevTools",
        teamName: "Tarun (Solo)",
      });
      const b = addStudentWithSoloTeam({
        hackathon: h,
        name: "Bala Praharsha",
        skills: ["PostgreSQL", "MongoDB", "Database Development"],
        preferredDomain: "",
        teamName: "Bala Praharsha (Solo)",
      });

      // Check controller finalization status sees all 3 as eligible solo despite 1-member solo teams!
      const statusCtx = mockReqRes({ user: { _id: orgId, role: "organizer" }, params: { hackathonId: h._id.toString() } });
      await getFinalizationStatus(statusCtx.req, statusCtx.res, statusCtx.next);
      assert.strictEqual(statusCtx.getStatus(), 200);
      assert.strictEqual(statusCtx.getData().eligibleSoloCount, 3, "All 3 solo-team registrants must be eligible");
      assert.strictEqual(statusCtx.getData().eligibleBreakdown.soloTeamEligibleCount, 3);

      const genRes = await generateAiTeamProposals(h._id.toString(), { actorId: orgId });
      assert.strictEqual(genRes.eligibleSoloCount, 3);
      assert.strictEqual(genRes.proposedTeamsCount, 1);
      assert.strictEqual(genRes.unmatchedCount, 0);
      assert.strictEqual(genRes.proposals[0].members.length, 3);
      assert.strictEqual(genRes.proposals[0].matchingStrategy, "complementary");
      assert(genRes.proposals[0].coveredPillars.includes("frontend"));
      assert(genRes.proposals[0].coveredPillars.includes("backend"));
      assert(genRes.proposals[0].coveredPillars.includes("database"));
      assert(auditList.some((a) => a.action === "AI_PROPOSALS_GENERATED"));
      // Ensure Y, T, B still have their solo teams before organizer approves!
      assert.strictEqual(teamStore.size, 3);
      assert(y.soloTeam && t.soloTeam && b.soloTeam);
    });

    // Edge Case 2: Three solo participants with similar/general skills -> Priority 2 Fallback
    await runTest("2. Three solo participants with similar/general skills grouped via Priority 2 fallback", async () => {
      resetStores();
      const h = createHackathon({ minTeamSize: 1, maxTeamSize: 4 });
      addStudentWithSoloTeam({ hackathon: h, name: "Gen A", skills: ["General programming"] });
      addStudentWithSoloTeam({ hackathon: h, name: "Gen B", skills: ["General programming"] });
      addStudentWithSoloTeam({ hackathon: h, name: "Gen C", skills: ["General programming"] });

      const genRes = await generateAiTeamProposals(h._id.toString());
      assert.strictEqual(genRes.proposedTeamsCount, 1);
      assert.strictEqual(genRes.unmatchedCount, 0);
      assert.strictEqual(genRes.proposals[0].members.length, 3);
      assert.strictEqual(genRes.proposals[0].matchingStrategy, "fallback");
      assert(
        genRes.proposals[0].rationale.includes(
          "No strong complementary skill combination was available. These participants were grouped using the fallback matching strategy to avoid unnecessary solo teams."
        )
      );
    });

    // Edge Case 3: Four solo participants with different technical skills (including UI/UX + Frontend + Data + ML)
    await runTest("3. Four solo participants with diverse skills (UI/UX, Frontend, Data Science, ML Engineer)", async () => {
      resetStores();
      const h = createHackathon({ minTeamSize: 1, maxTeamSize: 4 });
      addStudentWithSoloTeam({ hackathon: h, name: "Designer", skills: ["Figma", "UI/UX", "Prototyping"] });
      addStudentWithSoloTeam({ hackathon: h, name: "Frontend", skills: ["React", "HTML", "CSS"] });
      addStudentWithSoloTeam({ hackathon: h, name: "DataSci", skills: ["Data Science", "Pandas", "SQL"] });
      addStudentWithSoloTeam({ hackathon: h, name: "MLEng", skills: ["PyTorch", "ML", "FastAPI"] });

      const genRes = await generateAiTeamProposals(h._id.toString());
      assert.strictEqual(genRes.proposedTeamsCount, 1);
      assert.strictEqual(genRes.matchedParticipantsCount, 4);
      assert.strictEqual(genRes.proposals[0].matchingStrategy, "complementary");
      assert(genRes.proposals[0].coveredPillars.includes("design"));
      assert(genRes.proposals[0].coveredPillars.includes("frontend"));
      assert(genRes.proposals[0].coveredPillars.includes("data"));
      assert(genRes.proposals[0].coveredPillars.includes("aiml"));
    });

    // Edge Case 4: Five solo participants with max team size 4 (both hybrid 2 spec + 3 gen and 5 spec)
    await runTest("4. Five solo participants with maxTeamSize=4 group into [3, 2] with zero solo leftovers", async () => {
      resetStores();
      const h = createHackathon({ minTeamSize: 1, maxTeamSize: 4 });
      addStudentWithSoloTeam({ hackathon: h, name: "Spec FE", skills: ["React", "HTML"] });
      addStudentWithSoloTeam({ hackathon: h, name: "Spec BE", skills: ["Node.js", "Express"] });
      addStudentWithSoloTeam({ hackathon: h, name: "Gen 1", skills: ["General programming"] });
      addStudentWithSoloTeam({ hackathon: h, name: "Gen 2", skills: [] });
      addStudentWithSoloTeam({ hackathon: h, name: "Gen 3", skills: ["General programming"] });

      const genRes = await generateAiTeamProposals(h._id.toString());
      assert.strictEqual(genRes.proposedTeamsCount, 2);
      assert.strictEqual(genRes.matchedParticipantsCount, 5);
      assert.strictEqual(genRes.unmatchedCount, 0);
      assert.strictEqual(genRes.matchingStrategy, "hybrid");
      const sizes = genRes.proposals.map((p) => p.members.length).sort();
      assert.deepStrictEqual(sizes, [2, 3]);
    });

    // Edge Case 5: Participants with missing skills -> no fabricated skills, honest missing coverage
    await runTest("5. Participants with missing skill info never get invented skills and report honest gaps", async () => {
      resetStores();
      const h = createHackathon({ minTeamSize: 1, maxTeamSize: 4 });
      addStudentWithSoloTeam({ hackathon: h, name: "Empty 1", skills: [], createSoloTeam: false });
      addStudentWithSoloTeam({ hackathon: h, name: "Empty 2", skills: [], createSoloTeam: false });

      const genRes = await generateAiTeamProposals(h._id.toString());
      assert.strictEqual(genRes.proposedTeamsCount, 1);
      const prop = genRes.proposals[0];
      assert.strictEqual(prop.complementarySkills.length, 0, "Must never fabricate skills");
      assert.strictEqual(prop.matchingStrategy, "fallback");
      assert(prop.missingCoverage.includes("Frontend / UI"));
      assert(prop.missingCoverage.includes("Backend / API"));
      assert(prop.missingCoverage.includes("Database & Data Storage"));
      assert(prop.warnings.some((w) => /not listed technical skills/i.test(w)));
    });

    // Edge Case 6: Overlapping skills paired cleanly alongside complementary specialists
    await runTest("6. Overlapping Frontend skills separated across complementary pairs rather than clumped", async () => {
      resetStores();
      const h = createHackathon({ minTeamSize: 2, maxTeamSize: 2 });
      addStudentWithSoloTeam({ hackathon: h, name: "FE 1", skills: ["React", "HTML", "CSS"] });
      addStudentWithSoloTeam({ hackathon: h, name: "FE 2", skills: ["React", "HTML", "CSS"] });
      addStudentWithSoloTeam({ hackathon: h, name: "BE 1", skills: ["Python", "FastAPI"] });
      addStudentWithSoloTeam({ hackathon: h, name: "BE 2", skills: ["Node.js", "PostgreSQL"] });

      const genRes = await generateAiTeamProposals(h._id.toString());
      assert.strictEqual(genRes.proposedTeamsCount, 2);
      for (const prop of genRes.proposals) {
        assert.strictEqual(prop.matchingStrategy, "complementary", "Both pairs should be FE + BE rather than FE+FE and BE+BE");
        assert(prop.coveredPillars.includes("frontend") && prop.coveredPillars.includes("backend"));
      }
    });

    // Edge Cases 7 & 8: Existing multi-member teams + finalized teams + submission-owning teams protected
    await runTest("7 & 8. Multi-member, finalized, and submitted teams strictly excluded while solo teams match", async () => {
      resetStores();
      const h = createHackathon({ minTeamSize: 1, maxTeamSize: 4 });

      // Existing unfinalized 2-member team
      const m1 = addStudentWithSoloTeam({ hackathon: h, name: "Multi1", createSoloTeam: false, teamFormationMode: "existing_team" });
      const m2 = addStudentWithSoloTeam({ hackathon: h, name: "Multi2", createSoloTeam: false, teamFormationMode: "existing_team" });
      const multiTeam = attachTeamMethods({
        _id: oid(),
        hackathon: h._id,
        teamNumber: 1,
        teamName: "Existing Squad",
        members: [m1.user._id, m2.user._id],
        leader: m1.user._id,
        formationMode: "manual",
        isFinalized: false,
        status: "active",
      });
      teamStore.set(multiTeam._id.toString(), multiTeam);
      regStore.get(m1.registration._id.toString()).team = multiTeam._id;
      regStore.get(m2.registration._id.toString()).team = multiTeam._id;

      // Finalized solo team
      addStudentWithSoloTeam({
        hackathon: h,
        name: "Locked Solo",
        skills: ["React"],
        isFinalized: true,
      });

      // Solo team with existing project submission
      const subOwner = addStudentWithSoloTeam({ hackathon: h, name: "Submitted Solo", skills: ["Python"] });
      subStore.set("sub1", { _id: oid(), hackathon: h._id, team: subOwner.soloTeam._id });

      // Custom self-created 1-member team (existing_team mode)
      addStudentWithSoloTeam({
        hackathon: h,
        name: "Custom Solo",
        skills: ["Docker"],
        teamFormationMode: "existing_team",
        teamName: "My Custom Team",
      });

      // Two eligible individual solo teams
      addStudentWithSoloTeam({ hackathon: h, name: "Solo A", skills: ["React", "CSS"] });
      addStudentWithSoloTeam({ hackathon: h, name: "Solo B", skills: ["Node.js", "MongoDB"] });

      // Without custom permission: only Solo A & Solo B eligible
      const genDefault = await generateAiTeamProposals(h._id.toString());
      assert.strictEqual(genDefault.eligibleSoloCount, 2);
      assert.strictEqual(genDefault.optionalSingleMemberCustomTeams.length, 1);
      assert.strictEqual(genDefault.proposedTeamsCount, 1);

      // With organizer permission for 1-member self-created team: 3 eligible!
      const genWithCustom = await generateAiTeamProposals(h._id.toString(), {
        includeSingleMemberCreatedTeams: true,
      });
      assert.strictEqual(genWithCustom.eligibleSoloCount, 3);
      assert.strictEqual(genWithCustom.proposals[0].members.length, 3);
    });

    // Edge Cases 9 & 10: No eligible solo participants & Single eligible solo participant
    await runTest("9 & 10. Zero eligible solo vs single eligible solo participant handled cleanly", async () => {
      resetStores();
      const h = createHackathon({ minTeamSize: 1, maxTeamSize: 4 });
      const resZero = await generateAiTeamProposals(h._id.toString());
      assert.strictEqual(resZero.eligibleSoloCount, 0);
      assert.strictEqual(resZero.proposedTeamsCount, 0);
      assert(/no eligible solo/i.test(resZero.message));

      addStudentWithSoloTeam({ hackathon: h, name: "Only One", skills: ["React"] });
      const resOne = await generateAiTeamProposals(h._id.toString());
      assert.strictEqual(resOne.eligibleSoloCount, 1);
      assert.strictEqual(resOne.proposedTeamsCount, 0);
      assert.strictEqual(resOne.unmatchedCount, 1);
      assert(/Only 1 eligible solo participant/i.test(resOne.unmatched[0].reason));
    });

    // Edge Cases 11, 12, 13 & 15: Regenerate, edit/recalculate, apply consolidation, persistence & refresh + invite code
    await runTest("11, 12, 13 & 15. Edit/recalculate, transactional solo consolidation, persistence & invite code", async () => {
      resetStores();
      const orgId = oid();
      const h = createHackathon({ minTeamSize: 1, maxTeamSize: 4, organizerId: orgId });

      const s1 = addStudentWithSoloTeam({
        hackathon: h,
        name: "Yasasswini",
        skills: ["React", "HTML", "CSS"],
        inviteCode: "012345",
      });
      const s2 = addStudentWithSoloTeam({
        hackathon: h,
        name: "Tarun",
        skills: ["Python", "FastAPI"],
        inviteCode: "067890",
      });
      const s3 = addStudentWithSoloTeam({
        hackathon: h,
        name: "Bala Praharsha",
        skills: ["PostgreSQL", "Docker"],
        inviteCode: "099999",
      });
      // Give s2 a verified payment to confirm payment migration on consolidation
      payStore.set("pay1", { _id: oid(), hackathon: h._id, team: s2.soloTeam._id, status: "verified" });
      s2.soloTeam.isPaid = true;
      s2.soloTeam.payment = payStore.get("pay1")._id;

      // Regenerate multiple times -> non-destructive
      await generateAiTeamProposals(h._id.toString());
      const gen2 = await generateAiTeamProposals(h._id.toString());
      assert.strictEqual(teamStore.size, 3, "Generating proposals never alters persistent Team docs");

      // Organizer manually removes s3 then recalculates for [s1, s2]
      const editedProposal = {
        ...gen2.proposals[0],
        proposedTeamName: "Custom AI Pair",
        teamName: "Custom AI Pair",
        members: gen2.proposals[0].members.filter(
          (m) => (m._id || m.studentId) !== s3.user._id.toString()
        ),
      };
      const recalc = await recalculateProposedTeam(
        h._id.toString(),
        editedProposal.members.map((m) => m._id),
        "Custom AI Pair"
      );
      assert.strictEqual(recalc.size, 2);
      assert.strictEqual(recalc.matchingStrategy, "complementary");

      // Apply edited proposal [s1, s2] through controller
      const applyCtx = mockReqRes({
        user: { _id: orgId, role: "organizer" },
        params: { hackathonId: h._id.toString() },
        body: { acceptedProposals: [{ ...editedProposal, ...recalc }] },
      });
      await applyAiProposals(applyCtx.req, applyCtx.res, applyCtx.next);
      assert.strictEqual(applyCtx.getStatus(), 201);
      assert.strictEqual(applyCtx.getData().consolidatedSoloCount, 1);

      // Persistent Team count dropped from 3 to 2 (consolidated [s1, s2] + untouched solo s3)!
      assert.strictEqual(teamStore.size, 2, "Consolidated redundant solo team cleanly without orphans");
      const consolidatedTeam = applyCtx.getData().teams[0];
      assert.strictEqual(consolidatedTeam.members.length, 2);
      assert.strictEqual(consolidatedTeam.formationMode, "ai");
      assert.strictEqual(consolidatedTeam.isSoloTeam, false);
      assert.strictEqual(consolidatedTeam.isPaid, true, "Payment state preserved across consolidated solo teams");
      assert(/^\d{6}$/.test(consolidatedTeam.inviteCode), "Consolidated team has valid 6-digit invite code");
      assert(auditList.some((a) => a.action === "AI_TEAM_SOLO_CONSOLIDATED"));
      assert(auditList.some((a) => a.action === "AI_TEAM_FORMED"));

      // Registrations updated & zero duplicates across teams
      const r1 = regStore.get(s1.registration._id.toString());
      const r2 = regStore.get(s2.registration._id.toString());
      assert.strictEqual(r1.team.toString(), consolidatedTeam._id.toString());
      assert.strictEqual(r2.team.toString(), consolidatedTeam._id.toString());
      assert.strictEqual(r1.currentStep, "done");

      // Refresh APIs reflect updated state cleanly
      const teamsRefresh = mockReqRes({ user: { _id: orgId, role: "organizer" }, params: { hackathonId: h._id.toString() } });
      await getHackathonTeams(teamsRefresh.req, teamsRefresh.res, teamsRefresh.next);
      assert.strictEqual(teamsRefresh.getData().count, 2);

      const finalStatusRefresh = mockReqRes({ user: { _id: orgId, role: "organizer" }, params: { hackathonId: h._id.toString() } });
      await getFinalizationStatus(finalStatusRefresh.req, finalStatusRefresh.res, finalStatusRefresh.next);
      assert.strictEqual(finalStatusRefresh.getData().eligibleSoloCount, 1, "Only remaining solo s3 is still eligible");
      assert.strictEqual(finalStatusRefresh.getData().multiMemberTeamsCount, 1);

      // Student getMyTeam resolves consolidated team
      const myTeamCtx = mockReqRes({ user: s2.user, params: { hackathonId: h._id.toString() } });
      await getMyTeam(myTeamCtx.req, myTeamCtx.res, myTeamCtx.next);
      assert.strictEqual(myTeamCtx.getData().team._id.toString(), consolidatedTeam._id.toString());

      // Invite code join works for a brand new unassigned student joining unfinalized AI team
      const lateJoiner = addStudentWithSoloTeam({
        hackathon: h,
        name: "Late Joiner",
        createSoloTeam: false,
      });
      const joinRes = await joinByInviteCode(h._id, lateJoiner.user._id, consolidatedTeam.inviteCode);
      assert.strictEqual(joinRes.team.members.length, 3);

      // Organizer finalizes the AI team -> membership locked and subsequent AI matching excludes it
      const finCtx = mockReqRes({
        user: { _id: orgId, role: "organizer" },
        params: { hackathonId: h._id.toString(), teamId: consolidatedTeam._id.toString() },
      });
      await finalizeTeam(finCtx.req, finCtx.res, finCtx.next);
      assert.strictEqual(finCtx.getStatus(), 200);
      assert.strictEqual(finCtx.getData().team.isFinalized, true);

      const poolAfterFinal = await resolveMatchingPool(h._id.toString());
      assert.strictEqual(poolAfterFinal.eligibleCandidates.length, 1, "Finalized AI team protected from re-matching");
    });

    // Edge Case 14: Simultaneous concurrent organizer apply requests
    await runTest("14. Concurrent organizer apply requests prevent duplicate team creation or double assignment", async () => {
      resetStores();
      const orgId = oid();
      const h = createHackathon({ minTeamSize: 1, maxTeamSize: 4, organizerId: orgId });
      const s1 = addStudentWithSoloTeam({ hackathon: h, name: "Sim 1", skills: ["React"] });
      const s2 = addStudentWithSoloTeam({ hackathon: h, name: "Sim 2", skills: ["Node.js"] });

      const prop = {
        teamName: "Concurrent AI Team",
        memberIds: [s1.user._id.toString(), s2.user._id.toString()],
      };

      const [resA, resB] = await Promise.allSettled([
        applyAcceptedProposals(h._id.toString(), [prop], orgId.toString()),
        applyAcceptedProposals(h._id.toString(), [prop], orgId.toString()),
      ]);

      const succeeded = [resA, resB].filter((r) => r.status === "fulfilled");
      const rejected = [resA, resB].filter((r) => r.status === "rejected");
      assert.strictEqual(succeeded.length, 1, "Exactly 1 concurrent apply request must succeed");
      assert.strictEqual(rejected.length, 1, "Second concurrent apply request must reject cleanly");
      assert.strictEqual(teamStore.size, 1, "Only 1 consolidated team may exist in database");
    });
  } finally {
    backups.forEach(({ obj, method, orig }) => {
      obj[method] = orig;
    });
  }

  console.log("\n=================================================================");
  console.log(`   TEST RESULTS: ${passed} PASSED | ${failed} FAILED`);
  console.log("=================================================================\n");

  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error("Test runner failure:", err);
  process.exit(1);
});
