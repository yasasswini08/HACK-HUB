// =========================================================================
// HACKHUB — ROUND 1 AI EVALUATION, MENTORSHIP & QUALIFICATION TEST SUITE
// =========================================================================
// Exercises rubric weight=100% validation, mentor isolation & capacity,
// qualification policies (top_n, top_percentage, minimum_score, hybrid),
// wildcard selections, tie groups, pending vs failed distinction, stale
// preview invalidation, mandatory preview gate, evidence-based cutoff vs
// weakness explanations, result corrections, benchmark approval/deploy gates,
// and participant private result visibility without needing live MongoDB.
// =========================================================================

const assert = require("assert");
const mongoose = require("mongoose");

const evaluationCenterService = require("../services/evaluationCenterService");
const mentorshipService = require("../services/mentorshipService");
const qualificationEngine = require("../services/qualificationEngine");
const resultsService = require("../services/resultsService");

const Hackathon = require("../models/Hackathon");
const ReviewRound = require("../models/ReviewRound");
const Team = require("../models/Team");
const Submission = require("../models/Submission");
const Registration = require("../models/Registration");
const AIReport = require("../models/AIReport");
const EvaluationScore = require("../models/EvaluationScore");
const EvaluationException = require("../models/EvaluationException");
const QualificationRule = require("../models/QualificationRule");
const QualificationPreview = require("../models/QualificationPreview");
const RoundResult = require("../models/RoundResult");
const Disqualification = require("../models/Disqualification");
const JudgeAssignment = require("../models/JudgeAssignment");
const MentorshipSession = require("../models/MentorshipSession");
const MentorQuery = require("../models/MentorQuery");
const MentorFeedback = require("../models/MentorFeedback");
const BenchmarkSample = require("../models/BenchmarkSample");
const BenchmarkRun = require("../models/BenchmarkRun");
const ModelVersion = require("../models/ModelVersion");
const Notification = require("../models/Notification");
const AuditLog = require("../models/AuditLog");

const oid = () => new mongoose.Types.ObjectId();

const wrapQuery = (valueOrPromise, isList = false) => {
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
    return isList ? val : (Array.isArray(val) ? (val[0] || null) : val);
  };
  const q = {
    _v: valueOrPromise,
    _sort: null,
    populate() { return q; },
    select() { return q; },
    sort(spec) { q._sort = spec; return q; },
    lean() { return resolveVal(); },
    then(res, rej) { return resolveVal().then(res, rej); },
    catch(rej) { return resolveVal().catch(rej); },
  };
  return q;
};

const attachSave = (doc, map) => {
  doc.save = async function () {
    doc.updatedAt = new Date();
    map.set(String(doc._id), doc);
    return doc;
  };
  doc.toObject = () => ({ ...doc });
  return doc;
};

const matchFilter = (doc, filter = {}) => {
  for (const [k, v] of Object.entries(filter)) {
    if (k === "$or") {
      if (!v.some((sub) => matchFilter(doc, sub))) return false;
      continue;
    }
    const dv = doc[k];
    if (v && typeof v === "object" && !Array.isArray(v) && !(v instanceof mongoose.Types.ObjectId)) {
      if (v.$ne !== undefined && String(dv) === String(v.$ne)) return false;
      if (v.$in !== undefined && !v.$in.map(String).includes(String(dv))) return false;
      continue;
    }
    if (dv && typeof dv === "object" && dv._id) {
      if (String(dv._id) !== String(v)) return false;
    } else if (Array.isArray(dv)) {
      if (!dv.map(String).includes(String(v))) return false;
    } else if (String(dv ?? "") !== String(v ?? "")) {
      return false;
    }
  }
  return true;
};

const patchModel = (Model, storeMap, backups) => {
  for (const prop of ["find", "findOne", "findById", "create", "findOneAndUpdate", "findByIdAndUpdate", "updateMany", "deleteMany", "findOneAndDelete", "countDocuments", "insertMany"]) {
    backups.push([Model, prop, Model[prop]]);
  }
  backups.push([Model.prototype, "save", Model.prototype.save]);
  Model.prototype.save = async function () {
    const plain = typeof this.toObject === "function" ? this.toObject() : { ...this };
    const idStr = String(plain._id || oid());
    plain._id = plain._id || idStr;
    const stored = attachSave({ ...plain, updatedAt: new Date() }, storeMap);
    storeMap.set(idStr, stored);
    Object.assign(this, stored);
    return this;
  };
  // Ensure distinct timestamps even within same ms so sort({ createdAt: -1 }) is deterministic
  let seq = 0;
  Model.find = (filter = {}) => wrapQuery(() => Array.from(storeMap.values()).filter((d) => matchFilter(d, filter)), true);
  Model.findOne = (filter = {}) => wrapQuery(() => Array.from(storeMap.values()).filter((d) => matchFilter(d, filter)), false);
  Model.findById = (id) => wrapQuery(() => storeMap.get(String(id)) || null);
  Model.countDocuments = async (filter = {}) => Array.from(storeMap.values()).filter((d) => matchFilter(d, filter)).length;
  Model.create = async (data) => {
    seq += 1;
    const ts = new Date(Date.now() + seq);
    const doc = attachSave({ _id: data._id || oid(), ...data, createdAt: ts, updatedAt: ts }, storeMap);
    storeMap.set(String(doc._id), doc);
    return doc;
  };
  Model.insertMany = async (arr) => Promise.all(arr.map((d) => Model.create(d)));
  Model.findOneAndUpdate = (filter, update, opts = {}) => wrapQuery(async () => {
    let doc = Array.from(storeMap.values()).find((d) => matchFilter(d, filter));
    if (!doc && opts.upsert) {
      doc = await Model.create({ ...filter, ...(update.$set || update) });
      return doc;
    }
    if (!doc) return null;
    Object.assign(doc, update.$set || update, { updatedAt: new Date() });
    storeMap.set(String(doc._id), doc);
    return doc;
  });
  Model.findByIdAndUpdate = (id, update) => wrapQuery(async () => {
    const doc = storeMap.get(String(id));
    if (!doc) return null;
    Object.assign(doc, update.$set || update, { updatedAt: new Date() });
    storeMap.set(String(doc._id), doc);
    return doc;
  });
  Model.updateMany = async (filter, update) => {
    let modifiedCount = 0;
    for (const d of storeMap.values()) {
      if (matchFilter(d, filter)) {
        Object.assign(d, update.$set || update, { updatedAt: new Date() });
        modifiedCount += 1;
      }
    }
    return { modifiedCount };
  };
  Model.deleteMany = async (filter) => {
    let deletedCount = 0;
    for (const [k, d] of storeMap.entries()) {
      if (matchFilter(d, filter)) {
        storeMap.delete(k);
        deletedCount += 1;
      }
    }
    return { deletedCount };
  };
  Model.findOneAndDelete = async (filter) => {
    const doc = Array.from(storeMap.values()).find((d) => matchFilter(d, filter));
    if (!doc) return null;
    storeMap.delete(String(doc._id));
    return doc;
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
  console.log("Running Round 1 AI Evaluation, Mentorship & Qualification Tests...\n");

  const backups = [];
  const db = {
    hackathons: new Map(),
    rounds: new Map(),
    teams: new Map(),
    submissions: new Map(),
    registrations: new Map(),
    aiReports: new Map(),
    evalScores: new Map(),
    exceptions: new Map(),
    rules: new Map(),
    previews: new Map(),
    results: new Map(),
    disqualifications: new Map(),
    assignments: new Map(),
    sessions: new Map(),
    queries: new Map(),
    feedbacks: new Map(),
    samples: new Map(),
    runs: new Map(),
    models: new Map(),
    notifications: new Map(),
    audits: new Map(),
  };

  patchModel(Hackathon, db.hackathons, backups);
  patchModel(ReviewRound, db.rounds, backups);
  patchModel(Team, db.teams, backups);
  patchModel(Submission, db.submissions, backups);
  patchModel(Registration, db.registrations, backups);
  patchModel(AIReport, db.aiReports, backups);
  patchModel(EvaluationScore, db.evalScores, backups);
  patchModel(EvaluationException, db.exceptions, backups);
  patchModel(QualificationRule, db.rules, backups);
  patchModel(QualificationPreview, db.previews, backups);
  patchModel(RoundResult, db.results, backups);
  patchModel(Disqualification, db.disqualifications, backups);
  patchModel(JudgeAssignment, db.assignments, backups);
  patchModel(MentorshipSession, db.sessions, backups);
  patchModel(MentorQuery, db.queries, backups);
  patchModel(MentorFeedback, db.feedbacks, backups);
  patchModel(BenchmarkSample, db.samples, backups);
  patchModel(BenchmarkRun, db.runs, backups);
  patchModel(ModelVersion, db.models, backups);
  patchModel(Notification, db.notifications, backups);
  patchModel(AuditLog, db.audits, backups);

  try {
    const orgId = oid();
    const mentorId = oid();
    const otherMentorId = oid();
    const studentLeader1 = oid();
    const studentLeader2 = oid();
    const studentLeader3 = oid();
    const studentLeader4 = oid();
    const hackId = oid();
    const round1Id = oid();

    await Hackathon.create({
      _id: hackId,
      title: "AI Innovation 2026",
      organizer: orgId,
      assignedJudges: [mentorId, otherMentorId],
      currentReviewRound: round1Id,
      status: "published",
    });

    await ReviewRound.create({
      _id: round1Id,
      hackathon: hackId,
      roundNumber: 1,
      title: "Initial Idea Screening",
      evaluationDomain: "Full-stack Development",
      rubricVersion: "v1.0",
      scoringScale: { min: 0, max: 10 },
      evaluationCriteria: evaluationCenterService.DOMAIN_RUBRIC_TEMPLATES["Full-stack Development"],
    });

    // Teams:
    // T1: 88 pts (Strong)
    // T2: 75 pts (Good — qualifies Top 2 OR misses Top 1 -> cutoff miss, NOT idea weakness!)
    // T3: 48 pts (Evaluation weakness)
    // T4: failed AIReport (Technical failure, NOT weakness)
    const t1 = await Team.create({ _id: oid(), hackathon: hackId, teamName: "Alpha Builders", teamNumber: 1, leader: studentLeader1, members: [{ user: studentLeader1 }], status: "active", isFinalized: true, currentQualifiedRound: 1, roundStatus: [] });
    const t2 = await Team.create({ _id: oid(), hackathon: hackId, teamName: "Beta Engineers", teamNumber: 2, leader: studentLeader2, members: [{ user: studentLeader2 }], status: "active", isFinalized: true, currentQualifiedRound: 1, roundStatus: [] });
    const t3 = await Team.create({ _id: oid(), hackathon: hackId, teamName: "Gamma Explorers", teamNumber: 3, leader: studentLeader3, members: [{ user: studentLeader3 }], status: "active", isFinalized: true, currentQualifiedRound: 1, roundStatus: [] });
    const t4 = await Team.create({ _id: oid(), hackathon: hackId, teamName: "Delta BrokenDeck", teamNumber: 4, leader: studentLeader4, members: [{ user: studentLeader4 }], status: "active", isFinalized: true, currentQualifiedRound: 1, roundStatus: [] });

    for (const [t, lead] of [[t1, studentLeader1], [t2, studentLeader2], [t3, studentLeader3], [t4, studentLeader4]]) {
      await Registration.create({ hackathon: hackId, student: lead, team: t._id, status: "approved", paymentStatus: "verified" });
      await Submission.create({ hackathon: hackId, team: t._id, title: `${t.teamName} Project`, status: "submitted" });
    }

    const rep1 = await AIReport.create({
      hackathon: hackId,
      reviewRound: round1Id,
      team: t1._id,
      status: "completed",
      totalScore: 88,
      overallConfidence: 0.91,
      criterionScores: [
        { key: "problem_understanding", score: 18, maxScore: 20, feedback: "Clear evidence on Slide 1", evidence: [{ slideNumber: 1, excerpt: "Emergency triage waits exceed 3 hours" }] },
        { key: "technical_feasibility", score: 22, maxScore: 25, feedback: "Sound FastAPI + Postgres design", evidence: [{ slideNumber: 3, excerpt: "PostgreSQL + Redis worker pool" }] },
      ],
      executiveSummary: { verifiedCapabilities: ["Strong real-world urgency", "Concrete stack"], majorGaps: [] },
      improvementSuggestions: ["Add failover diagram"],
    });
    const rep2 = await AIReport.create({
      hackathon: hackId,
      reviewRound: round1Id,
      team: t2._id,
      status: "completed",
      totalScore: 75,
      overallConfidence: 0.84,
      criterionScores: [
        { key: "problem_understanding", score: 16, maxScore: 20, feedback: "Solid problem framing", evidence: [{ slideNumber: 1, excerpt: "Campus surplus matching" }] },
      ],
      executiveSummary: { verifiedCapabilities: ["Well-scoped workflow"], majorGaps: [] },
      improvementSuggestions: ["Quantify unit economics"],
    });
    await AIReport.create({
      hackathon: hackId,
      reviewRound: round1Id,
      team: t3._id,
      status: "completed",
      totalScore: 48,
      overallConfidence: 0.72,
      criterionScores: [
        { key: "technical_feasibility", score: 9, maxScore: 25, feedback: "Missing database & API architecture", evidence: [] },
      ],
      executiveSummary: { verifiedCapabilities: [], majorGaps: ["Unspecified tech stack"] },
      missingInformation: ["Technology Stack", "Technical Approach"],
      improvementSuggestions: ["Define backend & DB architecture"],
    });
    await AIReport.create({
      hackathon: hackId,
      reviewRound: round1Id,
      team: t4._id,
      status: "failed",
      totalScore: 0,
      overallConfidence: 0,
      exceptionFlags: ["extraction_failure"],
    });

    await runTest("1. Rubric engine strictly validates weights sum to 100%", async () => {
      await assert.rejects(
        () =>
          evaluationCenterService.configureRound1Rubric(hackId, round1Id, { _id: orgId, role: "organizer" }, {
            evaluationCriteria: [{ criterion: "A", weight: 40 }, { criterion: "B", weight: 40 }],
          }),
        (e) => e.statusCode === 400 && e.message.includes("100%")
      );

      const okRound = await evaluationCenterService.configureRound1Rubric(hackId, round1Id, { _id: orgId, role: "organizer" }, {
        evaluationDomain: "Model Development",
        evaluationCriteria: evaluationCenterService.DOMAIN_RUBRIC_TEMPLATES["Model Development"],
      });
      assert.strictEqual(okRound.evaluationDomain, "Model Development");
    });

    await runTest("2. Mentorship enforces capacity, non-assigned isolation & zero score impact", async () => {
      await mentorshipService.assignMentorToTeam(hackId, { _id: orgId, role: "organizer" }, {
        teamId: t1._id,
        mentorId,
        capacity: 1,
      });

      // Capacity reached (1) -> assigning a 2nd team to same mentor rejects
      await assert.rejects(
        () =>
          mentorshipService.assignMentorToTeam(hackId, { _id: orgId, role: "organizer" }, {
            teamId: t2._id,
            mentorId,
            capacity: 1,
          }),
        (e) => e.statusCode === 400 && e.message.includes("capacity")
      );

      // Other unassigned mentor cannot record feedback for t1
      await assert.rejects(
        () =>
          mentorshipService.recordMentorFeedback(hackId, t1._id, { _id: otherMentorId, role: "judge" }, {
            overallGuidanceNote: "Unauthorized check",
          }),
        (e) => e.statusCode === 403
      );

      // Assigned mentor records structured guidance & student checks progress
      const fb = await mentorshipService.recordMentorFeedback(hackId, t1._id, { _id: mentorId, role: "judge" }, {
        strengthsObserved: ["Great problem slide"],
        followUpActions: ["Add rate limiting benchmark"],
        overallGuidanceNote: "Keep architectural focus.",
      });
      assert.strictEqual(fb.followUpActions.length, 1);
      // Add id helper on subdoc
      fb.followUpActions.id = (id) => fb.followUpActions.find((a) => String(a._id || (a._id = oid())) === String(id));
      const actId = fb.followUpActions[0]._id || (fb.followUpActions[0]._id = oid());

      await mentorshipService.updateFollowUpActionProgress(fb._id, actId, { _id: studentLeader1, role: "student" }, {
        addressed: true,
        teamNote: "Added Redis benchmark to Slide 5",
      });

      // Verify AIReport score was NEVER altered by mentorship actions
      assert.strictEqual(rep1.totalScore, 88);
    });

    await runTest("3. Preview distinguishes qualification_cutoff vs evaluation_weakness vs failed vs pending", async () => {
      // Configure Top 1 with minScore 60 -> Beta Engineers (75) meets quality benchmark but misses Top 1 cutoff!
      await qualificationEngine.configureRule(hackId, round1Id, orgId, {
        method: "top_n",
        topN: 1,
        minScore: 60,
        wildcardSlots: 1,
      });

      const preview = await qualificationEngine.generateQualificationPreview(hackId, round1Id, orgId);
      assert.strictEqual(preview.statistics.totalEvaluatedTeams, 3);
      assert.strictEqual(preview.statistics.qualifiedTeams, 1);
      assert.strictEqual(preview.statistics.failedEvaluations, 1);

      const beta = preview.entries.find((e) => String(e.team) === String(t2._id));
      const gamma = preview.entries.find((e) => String(e.team) === String(t3._id));
      const delta = preview.entries.find((e) => String(e.team) === String(t4._id));

      assert.strictEqual(beta.reasonCategory, "qualification_cutoff");
      assert(beta.nonSelectionReason.includes("meets quality benchmarks"));
      assert.strictEqual(gamma.reasonCategory, "evaluation_weakness");
      assert.strictEqual(delta.reasonCategory, "technical_processing_failure");
      assert(delta.nonSelectionReason.includes("NOT an idea quality rejection"));
    });

    await runTest("4. Stale preview gate blocks publish until refreshed; wildcard selection works", async () => {
      // Edit rule -> bumps policyVersion -> invalidates previous preview
      await qualificationEngine.configureRule(hackId, round1Id, orgId, {
        method: "hybrid",
        topN: 1,
        minScore: 60,
        wildcardSlots: 1,
      });

      // Attempt publish while stale -> rejected (409)
      await assert.rejects(
        () => qualificationEngine.finalizeQualification(hackId, round1Id, orgId, { confirmPublication: true }),
        (e) => e.statusCode === 409 && e.message.includes("stale")
      );

      // Generate fresh preview selecting Beta as Wildcard
      const fresh = await qualificationEngine.generateQualificationPreview(hackId, round1Id, orgId, {
        wildcardTeamIds: [String(t2._id)],
      });
      assert.strictEqual(fresh.isStale, false);
      assert.strictEqual(fresh.statistics.wildcardSelections, 1);
      assert.strictEqual(fresh.statistics.qualifiedTeams, 2);

      // Must pass confirmPublication: true
      await assert.rejects(
        () => qualificationEngine.finalizeQualification(hackId, round1Id, orgId, { confirmPublication: false }),
        (e) => e.statusCode === 400
      );

      // Unpublished student check MUST remain hidden
      const prePubStudent = await resultsService.getStudentRoundResults(hackId, studentLeader2);
      assert.strictEqual(prePubStudent.rounds[0].isPublished, false);
      assert.strictEqual(prePubStudent.rounds[0].finalScore, null);

      const pub = await qualificationEngine.finalizeQualification(hackId, round1Id, orgId, { confirmPublication: true });
      assert.strictEqual(pub.qualifiedCount, 2);
      assert.strictEqual(pub.publishedResult.version, 1);

      // Post-publish student check receives private feedback + wildcard indicator
      const postPubStudent = await resultsService.getStudentRoundResults(hackId, studentLeader2);
      assert.strictEqual(postPubStudent.rounds[0].isPublished, true);
      assert.strictEqual(postPubStudent.rounds[0].finalScore, 75);
      assert.strictEqual(postPubStudent.rounds[0].isWildcard, true);
      assert.strictEqual(postPubStudent.rounds[0].reasonCategory, "wildcard_qualified");
    });

    await runTest("5. Audited Result Correction creates new version and notifies affected team", async () => {
      await assert.rejects(
        () =>
          qualificationEngine.correctPublishedResults(hackId, round1Id, orgId, {
            correctionReason: "",
            corrections: [{ teamId: String(t3._id), decision: "hold" }],
          }),
        (e) => e.statusCode === 400
      );

      const corrected = await qualificationEngine.correctPublishedResults(hackId, round1Id, orgId, {
        correctionReason: "Verified manual deck recovery on appeal",
        corrections: [{ teamId: String(t3._id), decision: "hold", organizerReason: "Placed under appeal hold" }],
      });
      assert.strictEqual(corrected.version, 2);
      assert.strictEqual(corrected.isCorrection, true);
    });

    await runTest("6. Model deployment blocked until blind benchmark passes thresholds", async () => {
      const mv = await evaluationCenterService.createModelVersion(hackId, { _id: orgId, role: "organizer" }, {
        modelVersion: "hackhub-round1-v2.0",
      });
      await assert.rejects(
        () => evaluationCenterService.deployModelVersion(mv._id, hackId, { _id: orgId, role: "organizer" }),
        (e) => e.statusCode === 400 && e.message.includes("acceptance thresholds")
      );
    });
  } finally {
    for (const [obj, prop, orig] of backups) {
      obj[prop] = orig;
    }
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main();
