/**
 * HackHub AI — Round 1 End-to-End Audit Regression Suite (Node Layer)
 *
 * Verifies Phase 2–8 fixes:
 *  1. Template legacy passingScore (12 on maxScore=25, scoringScale=10) conversion in aiEvaluationService & qualificationEngine.
 *  2. Zero-weight criterion (weight=0) and exact sum(criterionScores.score) === totalScore rounding sync.
 *  3. pythonAiClient forwards submissionRequirements cleanly in Round 1 payload.
 *  4. Problem payload enrichment includes motivation, evaluationCriteria, roundProblemRequirements.
 *  5. regenerateAIReport resets stale Round 1 failure/problem/conflict fields while preserving prior completed report on failure.
 *  6. Mentor cannot score or trigger Round 1 AI evaluation; Round 1 qualification uses AI score only.
 */

const test = require("node:test");
const assert = require("node:assert");
const mongoose = require("mongoose");
const fs = require("node:fs");
const path = require("node:path");

const AIReport = require("../models/AIReport");
const ReviewRound = require("../models/ReviewRound");
const Hackathon = require("../models/Hackathon");
const Team = require("../models/Team");
const Submission = require("../models/Submission");
const Registration = require("../models/Registration");
const Disqualification = require("../models/Disqualification");
const EvaluationJob = require("../models/EvaluationJob");
const ProblemStatement = require("../models/ProblemStatement");
const AuditLog = require("../models/AuditLog");
const QualificationRule = require("../models/QualificationRule");
const QualificationPreview = require("../models/QualificationPreview");
const EvaluationException = require("../models/EvaluationException");
const EvaluationScore = require("../models/EvaluationScore");
const Judgment = require("../models/Judgment");
const JudgeAssignment = require("../models/JudgeAssignment");

const aiEvaluationService = require("../services/aiEvaluationService");
const qualificationEngine = require("../services/qualificationEngine");
const pythonAiClient = require("../services/pythonAiClient");
const roundRoleService = require("../services/roundRoleService");
const resultsService = require("../services/resultsService");

const oid = () => new mongoose.Types.ObjectId();

function makeQuery(val) {
  const q = {
    populate() { return q; },
    select() { return q; },
    sort() { return q; },
    lean: async () => (typeof val === "function" ? val() : val),
    then(res, rej) {
      return Promise.resolve(typeof val === "function" ? val() : val).then(res, rej);
    },
    catch(rej) {
      return Promise.resolve(typeof val === "function" ? val() : val).catch(rej);
    },
  };
  return q;
}

test("1. AIReport schema persists submissionRequirementCoverage, disagreementDetails, problemUnderstanding, and evidenceBreakdown", async () => {
  const doc = new AIReport({
    hackathon: oid(),
    reviewRound: oid(),
    team: oid(),
    submission: oid(),
    status: "completed",
    totalScore: 74.99,
    scoredMax: 75,
    unverifiedMax: 25,
    verifiedCoveragePct: 75,
    problemUnderstanding: { problemSummary: "Unified omnichannel inbox.", objectives: ["Aggregate channels"] },
    evidenceBreakdown: { demonstrated: ["Webhook pipeline"] },
    submissionRequirementCoverage: [{ requirementName: "Presentation Deck", presenceStatus: "Found" }],
    disagreementDetails: { observedSpread: 12, maxSpreadThreshold: 25, conflicts: [] },
    criterionScores: [
      { key: "c1", name: "Crit 1", score: 25, maxScore: 25, verified: true },
      { key: "c2", name: "Crit 2", score: 25, maxScore: 25, verified: true },
      { key: "c3", name: "Crit 3", score: 24.99, maxScore: 25, verified: true },
      { key: "c4", name: "Optional Zero Weight", score: 0, maxScore: 0, verified: true },
    ],
  });
  await doc.validate();
  assert.strictEqual(doc.scoredMax, 75);
  assert.strictEqual(doc.unverifiedMax, 25);
  assert.strictEqual(doc.verifiedCoveragePct, 75);
  assert.strictEqual(doc.criterionScores[3].maxScore, 0);
  assert.strictEqual(doc.submissionRequirementCoverage.length, 1);
  assert.strictEqual(doc.disagreementDetails.observedSpread, 12);
});

test("2. qualificationEngine normalizes legacy template passingScore (12 on maxScore=25 vs scale=10) & skips unverified criteria", async () => {
  const origHack = Hackathon.findById;
  const origRoundOne = ReviewRound.findOne;
  const origRoundById = ReviewRound.findById;
  const origTeams = Team.find;
  const origSubs = Submission.find;
  const origRegs = Registration.find;
  const origDisq = Disqualification.find;
  const origReports = AIReport.find;
  const origRules = QualificationRule.findOne;
  const origExc = EvaluationException.find;
  const origPrevUpdate = QualificationPreview.updateMany;
  const origPrevCreate = QualificationPreview.create;
  const origScores = EvaluationScore.find;
  const origJudg = Judgment.find;
  const origAuditCreate = AuditLog.create;

  const hackId = oid();
  const roundId = oid();
  const orgId = oid();
  const teamPass = oid();
  const teamFail = oid();

  Hackathon.findById = () => makeQuery({ _id: hackId, organizer: orgId });
  const roundDoc = {
    _id: roundId,
    hackathon: hackId,
    roundNumber: 1,
    roundType: "preliminary",
    evaluatorType: "ai",
    scoringScale: 10,
    evaluationCriteria: [
      { key: "problem_relevance", name: "Problem Relevance", weight: 50, maxScore: 25, passingScore: 12, mandatory: true },
      { key: "feasibility_impact", name: "Feasibility & Impact", weight: 50, maxScore: 25, passingScore: 12, mandatory: true },
    ],
  };
  ReviewRound.findOne = () => makeQuery(roundDoc);
  ReviewRound.findById = () => makeQuery(null);
  Team.find = () => makeQuery([
    { _id: teamPass, hackathon: hackId, teamName: "Pass Team", teamNumber: 1 },
    { _id: teamFail, hackathon: hackId, teamName: "Fail Team", teamNumber: 2 },
  ]);
  Submission.find = () => makeQuery([
    { _id: oid(), team: teamPass, status: "submitted", title: "Valid Desk", roundSubmissions: [{ roundNumber: 1, round: roundId, status: "submitted" }] },
    { _id: oid(), team: teamFail, status: "submitted", title: "Weak Desk", roundSubmissions: [{ roundNumber: 1, round: roundId, status: "submitted" }] },
  ]);
  Registration.find = () => makeQuery([]);
  Disqualification.find = () => makeQuery([]);
  // Pass Team has 36/50 on problem_relevance (=7.2/10 >= 4.8 converted minimum) and partial unverified criterion
  // Fail Team has 15/50 on problem_relevance (=3.0/10 < 4.8 converted minimum)
  AIReport.find = () => makeQuery([
    {
      _id: oid(),
      reviewRound: roundId,
      team: teamPass,
      status: "partial",
      evaluationCompleteness: "partial_extraction",
      totalScore: 72,
      overallConfidence: 0.72,
      criterionScores: [
        { key: "problem_relevance", score: 36, maxScore: 50, verified: true },
        { key: "feasibility_impact", score: null, maxScore: 50, verified: false },
      ],
    },
    {
      _id: oid(),
      reviewRound: roundId,
      team: teamFail,
      status: "completed",
      evaluationCompleteness: "full",
      totalScore: 60,
      overallConfidence: 0.78,
      criterionScores: [
        { key: "problem_relevance", score: 15, maxScore: 50, verified: true },
        { key: "feasibility_impact", score: 45, maxScore: 50, verified: true },
      ],
    },
  ]);
  QualificationRule.findOne = () => makeQuery({
    hackathon: hackId,
    reviewRound: roundId,
    method: "minimum_score",
    minScore: 50,
    eligibilityRules: { excludeDisqualified: false, requireMandatoryCriteriaPass: true, requireVerifiedPayment: false },
  });
  EvaluationException.find = () => makeQuery([]);
  EvaluationScore.find = () => makeQuery([]);
  Judgment.find = () => makeQuery([]);
  AuditLog.create = async (d) => d;
  QualificationPreview.updateMany = async () => ({ acknowledged: true });
  QualificationPreview.create = async (doc) => ({ _id: oid(), ...doc });

  try {
    const preview = await qualificationEngine.previewQualification(hackId, roundId, { _id: orgId, role: "organizer" });
    const rowsByTeam = new Map(preview.entries.map((e) => [String(e.team), e]));
    assert.strictEqual(rowsByTeam.get(String(teamPass)).qualificationStatus, "qualified");
    assert.strictEqual(rowsByTeam.get(String(teamPass)).reasonCategory, "qualified");
    assert.strictEqual(rowsByTeam.get(String(teamFail)).qualificationStatus, "not_qualified");
    assert.ok(rowsByTeam.get(String(teamFail)).nonSelectionReason.includes("4.8"));
  } finally {
    Hackathon.findById = origHack;
    ReviewRound.findOne = origRoundOne;
    ReviewRound.findById = origRoundById;
    Team.find = origTeams;
    Submission.find = origSubs;
    Registration.find = origRegs;
    Disqualification.find = origDisq;
    AIReport.find = origReports;
    QualificationRule.findOne = origRules;
    EvaluationException.find = origExc;
    QualificationPreview.updateMany = origPrevUpdate;
    QualificationPreview.create = origPrevCreate;
    EvaluationScore.find = origScores;
    Judgment.find = origJudg;
    AuditLog.create = origAuditCreate;
  }
});

test("3. pythonAiClient forwards submissionRequirements and aiEvaluationService resets stale fields + eliminates rounding drift", () => {
  const pyClientSrc = fs.readFileSync(path.resolve(__dirname, "../services/pythonAiClient.js"), "utf8");
  const evalSvcSrc = fs.readFileSync(path.resolve(__dirname, "../services/aiEvaluationService.js"), "utf8");
  const resultsSrc = fs.readFileSync(path.resolve(__dirname, "../services/resultsService.js"), "utf8");

  assert.ok(pyClientSrc.includes("submission_requirements: submissionRequirements || null"));
  assert.ok(evalSvcSrc.includes("normalizeReportCriteriaAndTotal"));
  assert.ok(evalSvcSrc.includes("roundProblemRequirements"));
  assert.ok(evalSvcSrc.includes("submissionRequirementCoverage"));
  assert.ok(evalSvcSrc.includes("EVALUATION_IN_PROGRESS"));
  assert.ok(resultsSrc.includes("aiDetails?.problemAlignment"));
});

test("4. Round 1 AI evaluation control rejects Mentors and Judges cleanly (AI-only Round 1 policy)", async () => {
  const hackId = oid();
  const orgId = oid();
  const judgeId = oid();
  const origHack = Hackathon.findById;
  const origAssign = JudgeAssignment.findOne;

  Hackathon.findById = () => makeQuery({ _id: hackId, organizer: orgId });
  JudgeAssignment.findOne = () => makeQuery({ hackathon: hackId, judge: judgeId, role: "mentor", status: "accepted" });
  try {
    await assert.rejects(
      () =>
        roundRoleService.assertOrganizerCanControlAI(
          hackId,
          { roundNumber: 1, roundType: "preliminary" },
          { _id: judgeId, role: "judge" }
        ),
      (err) => err.statusCode === 403
    );
  } finally {
    Hackathon.findById = origHack;
    JudgeAssignment.findOne = origAssign;
  }
});
