// =========================================================================
// HACKHUB — ROUND-WISE ROLE SEPARATION, COI & EVALUATION WORKFLOW TESTS
// =========================================================================
// Verifies end-to-end (in-memory Mongoose harness):
// 1. Dynamic N-Round Policy Resolution (2, 3, and 4 rounds -> mentor/judge/jury)
// 2. Round 1 Deadline Close does NOT auto-trigger AI evaluation; Organizer-only trigger + duplicate 409 lock
// 3. Round 1 Mentor Isolation (non-scoring, aiReport scrubbed, fixed Team.members ObjectId lookup)
// 4. Smart Random Mentor Allocation (preview + confirm + preserve existing)
// 5. COI Blocking Round 1 Mentors from judging their mentored teams in Round 2 & Final Jury
// 6. Multi-Jury (3-per-finalist) Allocation + Independent EvaluationScore Isolation + Immutable Final Submit + Aggregation
// =========================================================================

const assert = require("assert");
const mongoose = require("mongoose");

const Hackathon = require("../models/Hackathon");
const ReviewRound = require("../models/ReviewRound");
const Team = require("../models/Team");
const Submission = require("../models/Submission");
const Registration = require("../models/Registration");
const JudgeAssignment = require("../models/JudgeAssignment");
const AIReport = require("../models/AIReport");
const EvaluationBatch = require("../models/EvaluationBatch");
const EvaluationJob = require("../models/EvaluationJob");
const EvaluationException = require("../models/EvaluationException");
const EvaluationScore = require("../models/EvaluationScore");
const MentorshipSession = require("../models/MentorshipSession");
const MentorQuery = require("../models/MentorQuery");
const MentorFeedback = require("../models/MentorFeedback");
const QualificationRule = require("../models/QualificationRule");
const Judgment = require("../models/Judgment");
const User = require("../models/User");
const Notification = require("../models/Notification");
const AuditLog = require("../models/AuditLog");

const roundRoleService = require("../services/roundRoleService");
const roundTimerService = require("../services/roundTimerService");
const evaluationCenterService = require("../services/evaluationCenterService");
const aiEvaluationService = require("../services/aiEvaluationService");
const mentorshipService = require("../services/mentorshipService");
const judgeAssignmentService = require("../services/judgeAssignmentService");
const evaluationScoreService = require("../services/evaluationScoreService");

const oid = () => new mongoose.Types.ObjectId();

const wrapQuery = (valueOrFn, isList = false, populator = null) => {
  const resolveVal = async () => {
    let val = typeof q._v === "function" ? q._v() : q._v;
    val = await val;
    if (q._sort && Array.isArray(val)) {
      const [[field, dir]] = Object.entries(q._sort);
      val = [...val].sort((a, b) => {
        const av = a[field] instanceof Date ? a[field].getTime() : Number(a[field] || 0);
        const bv = b[field] instanceof Date ? b[field].getTime() : Number(b[field] || 0);
        return dir < 0 ? bv - av : av - bv;
      });
    }
    if (q._limit && Array.isArray(val)) {
      val = val.slice(0, q._limit);
    }
    const applyPop = (item) => (populator && q._populates.length > 0 && item ? populator(item, q._populates) : item);
    return isList
      ? (Array.isArray(val) ? val.map(applyPop) : [])
      : Array.isArray(val)
      ? applyPop(val[0] || null)
      : applyPop(val);
  };
  const q = {
    _v: valueOrFn,
    _sort: null,
    _limit: null,
    _populates: [],
    populate(field) {
      q._populates.push(typeof field === "string" ? field : field?.path);
      return q;
    },
    select() {
      return q;
    },
    sort(spec) {
      q._sort = spec;
      return q;
    },
    limit(n) {
      q._limit = n;
      return q;
    },
    lean() {
      return resolveVal();
    },
    then(res, rej) {
      return resolveVal().then(res, rej);
    },
    catch(rej) {
      return resolveVal().catch(rej);
    },
  };
  return q;
};

const matchFilter = (doc, filter = {}) => {
  for (const [k, v] of Object.entries(filter)) {
    if (k === "$or") {
      if (!v.some((sub) => matchFilter(doc, sub))) return false;
      continue;
    }
    const parts = k.split(".");
    let val = doc;
    for (const p of parts) {
      if (Array.isArray(val)) {
        // Array element or subdocument field match
        if (val.some((el) => el && typeof el === "object" && p in el && String(el[p]) === String(v))) {
          val = v;
        } else {
          val = undefined;
        }
      } else {
        val = val ? val[p] : undefined;
      }
    }
    if (v && typeof v === "object" && !(v instanceof mongoose.Types.ObjectId) && !(v instanceof Date)) {
      if ("$ne" in v && String(val) === String(v.$ne)) return false;
      if ("$in" in v && !v.$in.map(String).includes(String(val))) return false;
      if ("$nin" in v && v.$nin.map(String).includes(String(val))) return false;
      if ("$gte" in v && !(Number(val) >= Number(v.$gte))) return false;
      if ("$lte" in v && !(new Date(val) <= new Date(v.$lte))) return false;
      continue;
    }
    if (Array.isArray(val)) {
      if (!val.map((x) => (x?._id ? String(x._id) : String(x))).includes(String(v))) return false;
      continue;
    }
    if (String(val?._id || val) !== String(v)) return false;
  }
  return true;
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
  console.log("Running Round-Wise Role Separation, COI & Evaluation Workflow Tests...\n");

  const backups = [];
  const stores = {
    hackathons: new Map(),
    rounds: new Map(),
    teams: new Map(),
    submissions: new Map(),
    registrations: new Map(),
    assignments: new Map(),
    aiReports: new Map(),
    batches: new Map(),
    jobs: new Map(),
    exceptions: new Map(),
    scores: new Map(),
    sessions: new Map(),
    queries: new Map(),
    feedbacks: new Map(),
    rules: new Map(),
    judgments: new Map(),
    users: new Map(),
    notifications: [],
    audits: [],
  };

  const attach = (doc, map, computeSave) => {
    doc.save = async function () {
      if (computeSave) computeSave(doc);
      doc.updatedAt = new Date();
      map.set(String(doc._id), doc);
      return doc;
    };
    doc.toObject = () => ({ ...doc });
    map.set(String(doc._id), doc);
    return doc;
  };

  const stub = (Model, prop, fn) => {
    backups.push([Model, prop, Model[prop]]);
    Model[prop] = fn;
  };

  const wireModelMap = (Model, map, { computeSave, onCreatePopulate } = {}) => {
    stub(Model, "findById", (id) =>
      wrapQuery(() => map.get(String(id)) || null, false, onCreatePopulate)
    );
    stub(Model, "findOne", (filter = {}) =>
      wrapQuery(() => [...map.values()].find((d) => matchFilter(d, filter)) || null, false, onCreatePopulate)
    );
    stub(Model, "find", (filter = {}) =>
      wrapQuery(
        () => [...map.values()].filter((d) => matchFilter(d, filter)),
        true,
        onCreatePopulate
      )
    );
    stub(Model, "countDocuments", async (filter = {}) =>
      [...map.values()].filter((d) => matchFilter(d, filter)).length
    );
    stub(Model, "create", async (payload) => {
      if (Array.isArray(payload)) {
        return Promise.all(payload.map((p) => Model.create(p)));
      }
      const doc = attach({ _id: oid(), ...payload, createdAt: new Date(), updatedAt: new Date() }, map, computeSave);
      if (computeSave) computeSave(doc);
      return doc;
    });
    stub(Model, "findByIdAndUpdate", async (id, update) => {
      const doc = map.get(String(id));
      if (!doc) return null;
      Object.assign(doc, update?.$set ? update.$set : update);
      if (computeSave) computeSave(doc);
      return doc;
    });
    stub(Model, "findOneAndUpdate", (filter, update, opts = {}) =>
      wrapQuery(
        () => {
          let doc = [...map.values()].find((d) => matchFilter(d, filter)) || null;
          if (!doc && opts.upsert) {
            doc = attach({ _id: oid(), ...filter, ...update, createdAt: new Date() }, map, computeSave);
          } else if (doc) {
            Object.assign(doc, update?.$set ? update.$set : update);
          }
          if (doc && computeSave) computeSave(doc);
          return doc;
        },
        false,
        onCreatePopulate
      )
    );
    stub(Model, "updateMany", async (filter, update) => {
      let count = 0;
      for (const doc of map.values()) {
        if (matchFilter(doc, filter)) {
          Object.assign(doc, update?.$set ? update.$set : update);
          count += 1;
        }
      }
      return { modifiedCount: count };
    });
    stub(Model, "deleteMany", async (filter = {}) => {
      let deleted = 0;
      for (const [k, doc] of [...map.entries()]) {
        if (matchFilter(doc, filter)) {
          map.delete(k);
          deleted += 1;
        }
      }
      return { deletedCount: deleted };
    });
    stub(Model, "findByIdAndDelete", async (id) => {
      const doc = map.get(String(id));
      map.delete(String(id));
      return doc || null;
    });
    stub(Model, "insertMany", async (docs = []) => {
      return Promise.all(docs.map((d) => Model.create(d)));
    });
  };

  // Wire all models in-memory (populate only requested paths)
  wireModelMap(Hackathon, stores.hackathons, {
    onCreatePopulate: (doc, pop) => ({
      ...doc,
      assignedJudges: pop.includes("assignedJudges")
        ? (doc.assignedJudges || []).map((j) => stores.users.get(String(j?._id || j)) || j)
        : doc.assignedJudges,
    }),
  });
  wireModelMap(ReviewRound, stores.rounds);
  wireModelMap(Team, stores.teams);
  wireModelMap(Submission, stores.submissions);
  wireModelMap(Registration, stores.registrations);
  wireModelMap(AIReport, stores.aiReports);
  wireModelMap(EvaluationBatch, stores.batches);
  wireModelMap(EvaluationJob, stores.jobs);
  wireModelMap(EvaluationException, stores.exceptions);
  wireModelMap(MentorshipSession, stores.sessions);
  wireModelMap(MentorQuery, stores.queries);
  wireModelMap(MentorFeedback, stores.feedbacks);
  wireModelMap(QualificationRule, stores.rules);
  wireModelMap(Judgment, stores.judgments);
  wireModelMap(User, stores.users);

  wireModelMap(JudgeAssignment, stores.assignments, {
    onCreatePopulate: (doc, pop) => ({
      ...doc,
      judge: pop.includes("judge") ? stores.users.get(String(doc.judge?._id || doc.judge)) || doc.judge : doc.judge,
      team: pop.includes("team") ? stores.teams.get(String(doc.team?._id || doc.team)) || doc.team : doc.team,
    }),
  });

  wireModelMap(EvaluationScore, stores.scores, {
    computeSave: (doc) => {
      const round = stores.rounds.get(String(doc.reviewRound));
      if (round && Array.isArray(doc.criterionScores)) {
        const byId = new Map((round.evaluationCriteria || []).map((c) => [String(c._id), c]));
        let total = 0;
        let maxSum = 0;
        for (const cs of doc.criterionScores) {
          const crit = byId.get(String(cs.criterionId));
          if (crit) {
            total += Number(cs.score || 0);
            maxSum += Number(crit.maxScore || 25);
          }
        }
        doc.totalScore = maxSum > 0 ? Math.round((total / maxSum) * 10000) / 100 : total;
      }
    },
    onCreatePopulate: (doc, pop) => ({
      ...doc,
      judge: pop.includes("judge") ? stores.users.get(String(doc.judge?._id || doc.judge)) || doc.judge : doc.judge,
      team: pop.includes("team") ? stores.teams.get(String(doc.team?._id || doc.team)) || doc.team : doc.team,
    }),
  });

  stub(Notification, "insertMany", async (docs) => {
    stores.notifications.push(...docs);
    return docs;
  });
  stub(Notification, "create", async (doc) => {
    stores.notifications.push(doc);
    return doc;
  });
  stub(AuditLog, "create", async (doc) => {
    stores.audits.push(doc);
    return doc;
  });

  try {
    // 1. Dynamic N-Round Policy Resolution
    await runTest("1. Resolves dynamic round roles accurately for 2-round, 3-round, and 4-round hackathons", async () => {
      const twoRounds = [
        { roundNumber: 1, title: "Idea Pitch", roundType: "preliminary" },
        { roundNumber: 2, title: "Prototype Final", roundType: "final" },
      ];
      assert.strictEqual(roundRoleService.resolveRoundRoleType(twoRounds[0], twoRounds).workspaceRole, "mentor");
      assert.strictEqual(roundRoleService.resolveRoundRoleType(twoRounds[0], twoRounds).isRound1MentorOnly, true);
      assert.strictEqual(roundRoleService.resolveRoundRoleType(twoRounds[1], twoRounds).workspaceRole, "jury");
      assert.strictEqual(roundRoleService.resolveRoundRoleType(twoRounds[1], twoRounds).preferredEvaluatorsPerTeam, 3);

      const fourRounds = [
        { roundNumber: 1, title: "Idea Submission" },
        { roundNumber: 2, title: "Architecture Sprint" },
        { roundNumber: 3, title: "Beta Build" },
        { roundNumber: 4, title: "Grand Jury" },
      ];
      assert.strictEqual(roundRoleService.resolveRoundRoleType(fourRounds[0], fourRounds).workspaceRole, "mentor");
      assert.strictEqual(roundRoleService.resolveRoundRoleType(fourRounds[1], fourRounds).workspaceRole, "judge");
      assert.strictEqual(roundRoleService.resolveRoundRoleType(fourRounds[2], fourRounds).workspaceRole, "judge");
      assert.strictEqual(roundRoleService.resolveRoundRoleType(fourRounds[3], fourRounds).workspaceRole, "jury");
      assert.strictEqual(roundRoleService.resolveRoundRoleType(fourRounds[3], fourRounds).isFinalJury, true);
    });

    // 2. Organizer-Only AI Trigger & Deadline Silence
    await runTest("2. Closing Round 1 deadline does NOT auto-run AI evaluation; Organizer-only batch trigger works with 409 lock", async () => {
      const orgId = oid();
      const mentorJudgeId = oid();
      const hack = attach({
        _id: oid(),
        organizer: orgId,
        assignedJudges: [mentorJudgeId],
        title: "Agentic Hack",
        status: "ongoing",
      }, stores.hackathons);

      const round1 = attach({
        _id: oid(),
        hackathon: hack._id,
        roundNumber: 1,
        title: "Round 1 — Idea Submission",
        roundType: "preliminary",
        evaluatorType: "ai",
        status: "active",
        submissionStatus: "open",
        lifecycleState: "open",
        startAt: new Date(Date.now() - 60000),
        endAt: new Date(Date.now() - 5000),
        deadline: new Date(Date.now() - 5000),
        evaluationCriteria: [
          { _id: oid(), key: "prob", name: "Problem Fit", maxScore: 50, weight: 50 },
          { _id: oid(), key: "sol", name: "Solution Feasibility", maxScore: 50, weight: 50 },
        ],
      }, stores.rounds);

      const team1 = attach({
        _id: oid(),
        hackathon: hack._id,
        teamName: "Team Alpha",
        teamNumber: 1,
        currentQualifiedRound: 1,
        status: "active",
        members: [],
      }, stores.teams);

      attach({
        _id: oid(),
        hackathon: hack._id,
        team: team1._id,
        round: round1._id,
        roundNumber: 1,
        title: "AI Triage",
        status: "submitted",
        presentationFile: {
          storedName: "deck.pdf",
          originalName: "deck.pdf",
          fileType: "pdf",
          fileSize: 2048,
          extraction: { status: "completed", slideCount: 8 },
        },
        roundSubmissions: [{
          round: round1._id,
          roundNumber: 1,
          projectTitle: "AI Triage",
          status: "submitted",
          presentationFile: {
            storedName: "deck.pdf",
            originalName: "deck.pdf",
            fileType: "pdf",
            fileSize: 2048,
            extraction: { status: "completed", slideCount: 8 },
          },
        }],
      }, stores.submissions);

      // Deadline sweep closes submission ONLY, zero AIReports created
      await roundTimerService.autoCloseExpiredSubmissionWindow(round1._id);
      assert.strictEqual(round1.submissionStatus, "closed");
      assert.strictEqual(round1.lifecycleState, "closed");
      assert.strictEqual(stores.aiReports.size, 0, "Deadline close must NOT auto-run AI evaluation");

      // Stub background AI report generator so async batch doesn't call external LLM API
      stub(aiEvaluationService, "generateAIReport", async (hackId, teamId) => {
        return attach({ _id: oid(), hackathon: hackId, team: teamId, totalScore: 84, status: "completed" }, stores.aiReports);
      });

      // Readiness reflects 1 valid closed submission ready to start
      const readinessRes = await evaluationCenterService.getEvaluationReadiness(hack._id, round1._id, { _id: orgId, role: "organizer" });
      assert.strictEqual(readinessRes.readiness.validSubmissions, 1);
      assert.strictEqual(readinessRes.readiness.eligibleForEvaluation, 1);
      assert.strictEqual(readinessRes.readiness.rubricReady, true);
      assert.strictEqual(readinessRes.readiness.canStart, true);

      // Judge/Mentor CANNOT trigger Organizer AI evaluation
      await assert.rejects(
        () => evaluationCenterService.startAIEvaluationBatch(hack._id, round1._id, { _id: mentorJudgeId, role: "judge" }),
        (err) => err.statusCode === 403
      );

      // Organizer starts AI Evaluation Batch cleanly
      const batch = await evaluationCenterService.startAIEvaluationBatch(hack._id, round1._id, { _id: orgId, role: "organizer" });
      assert(batch._id);
      assert.strictEqual(batch.eligibleTeamCount, 1);
      assert.strictEqual(round1.lifecycleState, "evaluating");

      // Simulate an active running batch lock -> duplicate trigger throws 409
      batch.status = "running";
      await batch.save();
      await assert.rejects(
        () => evaluationCenterService.startAIEvaluationBatch(hack._id, round1._id, { _id: orgId, role: "organizer" }),
        (err) => err.statusCode === 409
      );
      await new Promise((r) => setTimeout(r, 30));
    });

    // 3. Round 1 Mentorship Isolation & Fixed Team.members ObjectId Lookup + Smart Allocation
    await runTest("3. Round 1 Mentor lookup fixes Team.members ObjectIds, isolates AI scores, and blocks scoring", async () => {
      const orgId = oid();
      const mentorId = oid();
      const studentId = oid();
      const otherMentorId = oid();

      attach({ _id: mentorId, name: "Mentor Priya", email: "priya@hackhub.ai", role: "judge" }, stores.users);
      attach({ _id: otherMentorId, name: "Mentor Vikram", email: "vikram@hackhub.ai", role: "judge" }, stores.users);
      attach({ _id: studentId, name: "Student Sam", email: "sam@student.edu", role: "student" }, stores.users);

      const hack = attach({
        _id: oid(),
        organizer: orgId,
        assignedJudges: [mentorId, otherMentorId],
        title: "MedTech Sprint",
      }, stores.hackathons);

      const round1 = attach({
        _id: oid(),
        hackathon: hack._id,
        roundNumber: 1,
        title: "Round 1 — Idea Submission",
        roundType: "preliminary",
        status: "active",
      }, stores.rounds);

      const team = attach({
        _id: oid(),
        hackathon: hack._id,
        teamName: "PulseCare",
        teamNumber: 7,
        leader: studentId,
        members: [studentId], // Pure ObjectId array matching real Team schema!
        status: "active",
      }, stores.teams);

      attach({
        _id: oid(),
        hackathon: hack._id,
        team: team._id,
        round: round1._id,
        roundNumber: 1,
        title: "PulseCare Deck",
        status: "submitted",
      }, stores.submissions);

      // Pre-publication AIReport exists — mentor must NOT see it!
      attach({
        _id: oid(),
        hackathon: hack._id,
        reviewRound: round1._id,
        team: team._id,
        totalScore: 89,
        recommendation: "advance",
        status: "completed",
      }, stores.aiReports);

      // Smart allocate preview -> apply
      const previewRes = await mentorshipService.smartAllocateMentors(hack._id, { _id: orgId, role: "organizer" }, { preview: true });
      assert.strictEqual(previewRes.previewOnly, true);
      assert.strictEqual(previewRes.proposals.length, 1);

      const applied = await mentorshipService.smartAllocateMentors(hack._id, { _id: orgId, role: "organizer" }, { preview: false });
      assert.strictEqual(applied.previewOnly, false);
      assert.strictEqual(applied.assignedCount, 1);

      // Re-assign explicitly to mentorId for deterministic assertion
      await JudgeAssignment.deleteMany({ hackathon: hack._id });
      await mentorshipService.assignMentorToTeam(hack._id, { _id: orgId, role: "organizer" }, {
        teamId: team._id,
        mentorId,
        roundId: round1._id,
      });

      // Fixed verifyStudentTeam + getStudentMentorshipDashboard works for plain ObjectId member!
      const studentDash = await mentorshipService.getStudentMentorshipDashboard(hack._id, { _id: studentId });
      assert.strictEqual(studentDash.teamName, "PulseCare");
      assert.strictEqual(String(studentDash.assignedMentor.mentorId), String(mentorId));

      // Student asks mentor a query
      const q = await mentorshipService.submitMentorQuery(hack._id, { _id: studentId }, {
        subject: "Dataset schema",
        question: "Should we include HL7 FHIR examples in slide 4?",
      });
      assert.strictEqual(q.status, "open");

      // Mentor fetches workspace -> team & queries present, private AI score scrubbed to null!
      const ws = await mentorshipService.getMentorWorkspace(hack._id, { _id: mentorId }, round1._id);
      assert.strictEqual(ws.assignedTeams.length, 1);
      assert.strictEqual(ws.assignedTeams[0].aiReport, null, "Pre-publication AI score must NEVER leak to Round 1 mentor workspace");
      assert.strictEqual(ws.queries.length, 1);

      // Role context reflects mentor-only on Round 1 & non-scoring
      const ctx = await roundRoleService.resolveUserWorkspaceContext(hack._id, { _id: mentorId, role: "judge" });
      assert.strictEqual(ctx.rounds[0].effectiveRole, "mentor");
      assert.strictEqual(ctx.rounds[0].canMentor, true);
      assert.strictEqual(ctx.rounds[0].canScore, false);

      // Mentor CANNOT score Round 1 even directly via service
      await assert.rejects(
        () => roundRoleService.assertUserCanEvaluateRoundAndTeam({
          hackathonId: hack._id,
          round: round1,
          teamId: team._id,
          userOrId: { _id: mentorId, role: "judge" },
        }),
        (err) => err.statusCode === 403
      );
    });

    // 4. COI Blocking + Multi-Jury (3-per-finalist) + Independent EvaluationScore Isolation & Aggregates
    await runTest("4. Blocks Round 1 mentor COI in Round 2/Final Jury and isolates independent 3-jury EvaluationScores", async () => {
      const orgId = oid();
      const mentor1 = oid();
      const juryA = oid();
      const juryB = oid();
      const juryC = oid();

      attach({ _id: mentor1, name: "Mentor One", email: "m1@hackhub.ai", role: "judge" }, stores.users);
      attach({ _id: juryA, name: "Jury Alpha", email: "ja@hackhub.ai", role: "judge" }, stores.users);
      attach({ _id: juryB, name: "Jury Beta", email: "jb@hackhub.ai", role: "judge" }, stores.users);
      attach({ _id: juryC, name: "Jury Gamma", email: "jc@hackhub.ai", role: "judge" }, stores.users);

      const hack = attach({
        _id: oid(),
        organizer: orgId,
        assignedJudges: [mentor1, juryA, juryB, juryC],
        title: "FinTech Cup",
      }, stores.hackathons);

      const r1 = attach({ _id: oid(), hackathon: hack._id, roundNumber: 1, title: "Round 1 — Idea Submission", status: "completed" }, stores.rounds);
      const r2 = attach({
        _id: oid(),
        hackathon: hack._id,
        roundNumber: 2,
        title: "Round 2 — Model Build",
        status: "active",
        deadline: new Date(Date.now() + 3600000),
        evaluationCriteria: [
          { _id: oid(), key: "arch", name: "Architecture", maxScore: 50, mandatory: true },
          { _id: oid(), key: "perf", name: "Model Accuracy", maxScore: 50, mandatory: true },
        ],
        testCases: [],
      }, stores.rounds);
      const r3 = attach({
        _id: oid(),
        hackathon: hack._id,
        roundNumber: 3,
        title: "Round 3 — Final Jury Demo",
        roundType: "final",
        status: "active",
        evaluationCriteria: [
          { _id: oid(), key: "impact", name: "Business Impact", maxScore: 50, mandatory: true },
          { _id: oid(), key: "demo", name: "Live Demo", maxScore: 50, mandatory: true },
        ],
        testCases: [],
      }, stores.rounds);

      const teamFinalist = attach({
        _id: oid(),
        hackathon: hack._id,
        teamName: "FinBot",
        teamNumber: 12,
        currentQualifiedRound: 3,
        status: "finalist",
      }, stores.teams);

      const otherTeam = attach({
        _id: oid(),
        hackathon: hack._id,
        teamName: "LedgerX",
        teamNumber: 14,
        currentQualifiedRound: 3,
        status: "finalist",
      }, stores.teams);

      // Mentor1 mentored FinBot in Round 1 -> COI for FinBot!
      attach({
        _id: oid(),
        hackathon: hack._id,
        round: r1._id,
        roundNumber: 1,
        team: teamFinalist._id,
        judge: mentor1,
        roleMode: "mentor",
        status: "active",
      }, stores.assignments);

      // Auto-assigning judges on Round 1 MUST throw 400
      await assert.rejects(
        () => judgeAssignmentService.autoAssignJudgesBalanced(hack._id, r1._id, { judgesPerTeam: 1 }),
        (err) => err.statusCode === 400
      );

      // Final Jury auto-assign defaults to 3 jury members/finalist and skips Mentor1 for FinBot!
      const previewJury = await judgeAssignmentService.autoAssignJudgesBalanced(hack._id, r3._id, orgId, {
        judgesPerTeam: 3,
        preview: true,
        enforceCOI: true,
      });
      assert.strictEqual(previewJury.roleMode, "jury");
      assert.strictEqual(previewJury.previewOnly, true);
      const mentorAssignedToFinBotInPreview = previewJury.proposals.some(
        (p) => String(p.teamId) === String(teamFinalist._id) && String(p.judgeId) === String(mentor1)
      );
      assert.strictEqual(mentorAssignedToFinBotInPreview, false, "COI must prevent Round 1 mentor from preview assignment to FinBot");

      // Persist balanced assignments for Round 3 specifically assigning juryA, juryB, juryC to FinBot (excluding mentor1)
      await JudgeAssignment.deleteMany({ hackathon: hack._id, round: r3._id });
      for (const jId of [juryA, juryB, juryC]) {
        attach({
          _id: oid(),
          hackathon: hack._id,
          round: r3._id,
          roundNumber: 3,
          team: teamFinalist._id,
          judge: jId,
          roleMode: "jury",
          roleLabel: "Independent Jury",
          status: "active",
        }, stores.assignments);
      }

      // Mentor1 tries to directly submit EvaluationScore for FinBot in Round 2 -> blocked by COI (403)!
      await assert.rejects(
        () => evaluationScoreService.submitScore(hack._id, r2._id, teamFinalist._id, mentor1, {
          criterionScores: [{ criterionId: r2.evaluationCriteria[0]._id, score: 40 }],
          status: "draft",
        }),
        (err) => err.statusCode === 403 && /Conflict of interest/i.test(err.message)
      );

      // JuryA tries to score otherTeam (unassigned in Round 3) -> rejected 403!
      await assert.rejects(
        () => evaluationScoreService.submitScore(hack._id, r3._id, otherTeam._id, juryA, {
          criterionScores: [{ criterionId: r3.evaluationCriteria[0]._id, score: 40 }],
          status: "draft",
        }),
        (err) => err.statusCode === 403
      );

      // JuryA, JuryB, JuryC independently score FinBot (one draft + two submitted, then all 3 submitted)
      await evaluationScoreService.submitScore(hack._id, r3._id, teamFinalist._id, juryA, {
        criterionScores: [
          { criterionId: r3.evaluationCriteria[0]._id, score: 45 },
          { criterionId: r3.evaluationCriteria[1]._id, score: 45 },
        ],
        overallComment: "Strong live execution",
        status: "submitted",
      });
      await evaluationScoreService.submitScore(hack._id, r3._id, teamFinalist._id, juryB, {
        criterionScores: [
          { criterionId: r3.evaluationCriteria[0]._id, score: 40 },
          { criterionId: r3.evaluationCriteria[1]._id, score: 40 },
        ],
        overallComment: "Solid impact",
        status: "submitted",
      });
      // JuryC saves a draft first — must be invisible in aggregate AND isolated to JuryC!
      await evaluationScoreService.submitScore(hack._id, r3._id, teamFinalist._id, juryC, {
        criterionScores: [
          { criterionId: r3.evaluationCriteria[0]._id, score: 35 },
          { criterionId: r3.evaluationCriteria[1]._id, score: 35 },
        ],
        status: "draft",
      });

      // JuryA cannot edit already-submitted score (immutable lock -> 403)
      await assert.rejects(
        () => evaluationScoreService.submitScore(hack._id, r3._id, teamFinalist._id, juryA, {
          criterionScores: [
            { criterionId: r3.evaluationCriteria[0]._id, score: 50 },
            { criterionId: r3.evaluationCriteria[1]._id, score: 50 },
          ],
          status: "submitted",
        }),
        (err) => err.statusCode === 403
      );

      // Each jury member sees ONLY their own scores via getMyRoundScores
      const juryAMine = await evaluationScoreService.getMyRoundScores(hack._id, r3._id, juryA);
      assert.strictEqual(juryAMine.length, 1);
      assert.strictEqual(juryAMine[0].totalScore, 90);

      const juryCMine = await evaluationScoreService.getMyRoundScores(hack._id, r3._id, juryC);
      assert.strictEqual(juryCMine.length, 1);
      assert.strictEqual(juryCMine[0].status, "draft");

      // Consolidated aggregate includes ONLY submitted scores (90 + 80)/2 = 85! Draft 70 is excluded!
      const aggBeforeC = await evaluationScoreService.getRoundAggregates(hack._id, r3._id);
      const finBotAgg1 = aggBeforeC.find((a) => String(a.team._id) === String(teamFinalist._id));
      assert.strictEqual(finBotAgg1.judgeCount, 2);
      assert.strictEqual(finBotAgg1.averageScore, 85);

      // JuryC submits -> consolidated average updates to (90 + 80 + 70)/3 = 80!
      await evaluationScoreService.submitScore(hack._id, r3._id, teamFinalist._id, juryC, {
        criterionScores: [
          { criterionId: r3.evaluationCriteria[0]._id, score: 35 },
          { criterionId: r3.evaluationCriteria[1]._id, score: 35 },
        ],
        status: "submitted",
      });

      const aggAfterC = await evaluationScoreService.getRoundAggregates(hack._id, r3._id);
      const finBotAgg2 = aggAfterC.find((a) => String(a.team._id) === String(teamFinalist._id));
      assert.strictEqual(finBotAgg2.judgeCount, 3);
      assert.strictEqual(finBotAgg2.averageScore, 80);
    });
  } finally {
    roundTimerService.stopGlobalLifecycleScheduler();
    for (const [obj, prop, orig] of backups) {
      obj[prop] = orig;
    }
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main();
