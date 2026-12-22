// =========================================================================
//   HACKHUB AI — PHASE 1 STUDENT WORKSPACE PERFORMANCE REGRESSIONS
// =========================================================================
const assert = require("assert");
const mongoose = require("mongoose");

const Hackathon = require("../models/Hackathon");
const Registration = require("../models/Registration");
const Team = require("../models/Team");
const ReviewRound = require("../models/ReviewRound");
const RoundResult = require("../models/RoundResult");
const User = require("../models/User");
const Conversation = require("../models/Conversation");
const Message = require("../models/Message");
const Submission = require("../models/Submission");
const SubmissionApprovalRequest = require("../models/SubmissionApprovalRequest");
const SubmissionDelegation = require("../models/SubmissionDelegation");
const OriginalityReport = require("../models/OriginalityReport");
const OriginalityPreCheck = require("../models/OriginalityPreCheck");
const AIReport = require("../models/AIReport");
const ProblemStatement = require("../models/ProblemStatement");

const studentWorkspaceService = require("../services/studentWorkspaceService");
const resultsService = require("../services/resultsService");

const oid = () => new mongoose.Types.ObjectId();

let passed = 0;
let failed = 0;

async function runTest(name, fn) {
  try {
    await fn();
    console.log(`  PASS  ${name}`);
    passed++;
  } catch (err) {
    console.error(`  FAIL  ${name}: ${err.stack || err.message}`);
    failed++;
  }
}

function makeChain(val, capture = {}) {
  const q = {
    select(arg) {
      capture.select = arg;
      capture.selects = [...(capture.selects || []), arg];
      return q;
    },
    populate(arg) {
      capture.populates = [...(capture.populates || []), arg];
      return q;
    },
    sort(arg) {
      capture.sort = arg;
      return q;
    },
    limit(arg) {
      capture.limit = arg;
      return q;
    },
    lean: async () => val,
    then: (resolve, reject) => Promise.resolve(val).then(resolve, reject),
    catch: (fn) => Promise.resolve(val).catch(fn),
  };
  return q;
}

function patchAll(entries) {
  const saved = entries.map(([obj, key]) => [obj, key, obj[key]]);
  for (const [obj, key, fn] of entries) {
    obj[key] = fn;
  }
  return () => {
    for (const [obj, key, orig] of saved) {
      obj[key] = orig;
    }
  };
}

async function main() {
  console.log("=== PHASE 1 STUDENT WORKSPACE PERFORMANCE TESTS ===");

  await runTest("1. getWorkspaceData eliminates redundant DB queries and applies Submission/AIReport projections", async () => {
    const hackId = oid();
    const orgId = oid();
    const leaderId = oid();
    const teamId = oid();
    const r1Id = oid();
    const r2Id = oid();

    const counts = {
      hackathonFindById: 0,
      regFindOne: 0,
      teamFindOne: 0,
      roundResultFind: 0,
      roundResultFindOne: 0,
      approvalFindOne: 0,
      delegationFindOne: 0,
      submissionFindOne: 0,
      aiReportFind: 0,
    };
    const subCapture = {};
    const aiCapture = {};
    const rrCapture = {};

    const leaderObj = { _id: leaderId, name: "Leader A", email: "leader@example.invalid" };
    const hackathonDoc = {
      _id: hackId,
      title: "Perf Hack",
      status: "ongoing",
      lifecycleStage: "evaluation",
      organizer: { _id: orgId, name: "Org", email: "org@example.invalid" },
      assignedJudges: [],
      currentReviewRound: r1Id,
      minTeamSize: 1,
      maxTeamSize: 4,
      numberOfRounds: 2,
      submissionConfig: { maxTitleLength: 120, maxFileSizeMb: 20, allowedFileTypes: ["pdf", "pptx"] },
    };
    const regDoc = {
      _id: oid(),
      hackathon: hackId,
      student: leaderId,
      team: teamId,
      status: "registered",
      registeredAt: new Date("2026-01-01T00:00:00Z"),
    };
    const teamDoc = {
      _id: teamId,
      hackathon: hackId,
      teamName: "Team Fast",
      teamNumber: 1,
      leader: leaderObj,
      members: [leaderObj],
      inviteCode: "123456",
      status: "active",
      currentQualifiedRound: 1,
      roundStatus: [],
    };
    const r1Doc = {
      _id: r1Id,
      roundNumber: 1,
      title: "Round 1",
      status: "active",
      evaluatorType: "ai",
      resultsPublished: true,
    };
    const r2Doc = {
      _id: r2Id,
      roundNumber: 2,
      title: "Round 2",
      status: "pending",
      evaluatorType: "hybrid",
      resultsPublished: false,
    };
    const publishedR1Result = {
      reviewRound: r1Id,
      version: 1,
      publishedAt: new Date("2026-01-10T00:00:00Z"),
      statistics: { totalTeams: 10, advancedCount: 5 },
      leaderboard: [
        { team: teamId, rank: 2, displayRank: "#2", decision: "advance", totalScore: 84, overridden: false, notes: "Strong pitch" },
      ],
    };

    const restore = patchAll([
      [Hackathon, "findById", () => { counts.hackathonFindById++; return makeChain(hackathonDoc); }],
      [Registration, "findOne", () => { counts.regFindOne++; return makeChain(regDoc); }],
      [Team, "findOne", () => { counts.teamFindOne++; return makeChain(teamDoc); }],
      [ReviewRound, "find", () => makeChain([r1Doc, r2Doc])],
      [User, "find", () => makeChain([])],
      [Conversation, "findOne", () => makeChain(null)],
      [Conversation, "find", () => makeChain([])],
      [Message, "find", () => makeChain([])],
      [RoundResult, "find", () => { counts.roundResultFind++; return makeChain([publishedR1Result], rrCapture); }],
      [RoundResult, "findOne", () => { counts.roundResultFindOne++; return makeChain(null); }],
      [Submission, "findOne", () => {
        counts.submissionFindOne++;
        return makeChain(
          {
            _id: oid(),
            title: "My Idea",
            status: "submitted",
            version: 1,
            roundNumber: 1,
            presentationFile: {
              fileId: "f1",
              originalName: "deck.pdf",
              fileType: "pdf",
              extraction: { status: "completed", pageCount: 8, charCount: 4000 },
            },
            roundSubmissions: [],
          },
          subCapture
        );
      }],
      [SubmissionApprovalRequest, "findOne", () => { counts.approvalFindOne++; return makeChain(null); }],
      [SubmissionDelegation, "findOne", () => { counts.delegationFindOne++; return makeChain(null); }],
      [OriginalityReport, "findOne", () => makeChain(null)],
      [OriginalityPreCheck, "findOne", () => makeChain(null)],
      [ProblemStatement, "findById", () => makeChain(null)],
      [ProblemStatement, "exists", async () => null],
      [AIReport, "find", () => {
        counts.aiReportFind++;
        return makeChain(
          [
            {
              _id: oid(),
              reviewRound: r2Id,
              status: "completed",
              totalScore: 95,
              overallFeedback: "SECRET_UNPUBLISHED_R2",
            },
            {
              _id: oid(),
              reviewRound: r1Id,
              status: "completed",
              totalScore: 84,
              criterionScores: [{ name: "Innovation", score: 17, maxScore: 20, feedback: "Good" }],
              overallFeedback: "PUBLISHED_R1_SUMMARY",
              recommendation: "advance",
            },
          ],
          aiCapture
        );
      }],
    ]);

    try {
      const { workspace } = await studentWorkspaceService.getWorkspaceData(hackId, leaderId);

      // Query-count assertions (no duplicate Hackathon / Registration / Team / Approval / RoundResult queries!)
      assert.strictEqual(counts.hackathonFindById, 1, `Expected 1 Hackathon.findById, got ${counts.hackathonFindById}`);
      assert.strictEqual(counts.regFindOne, 1, `Expected 1 Registration.findOne, got ${counts.regFindOne}`);
      assert.strictEqual(counts.teamFindOne, 1, `Expected 1 Team.findOne, got ${counts.teamFindOne}`);
      assert.strictEqual(counts.roundResultFind, 2, `Expected 1 initial RoundResult.find + 1 fallback check for unpublished r2Id, got ${counts.roundResultFind}`);
      assert.strictEqual(counts.roundResultFindOne, 0, `Expected 0 RoundResult.findOne, got ${counts.roundResultFindOne}`);
      assert.strictEqual(counts.approvalFindOne, 1, `Expected 1 SubmissionApprovalRequest.findOne, got ${counts.approvalFindOne}`);
      assert.strictEqual(counts.delegationFindOne, 0, "Leader should not query SubmissionDelegation");

      // Projection assertions
      assert.match(String(subCapture.select), /-presentationFile\.extraction\.extractedText/);
      assert.match(String(subCapture.select), /-presentationFile\.extraction\.slides/);
      assert.match(String(subCapture.select), /-roundSubmissions\.presentationFile\.extraction\.extractedText/);
      assert.match(String(subCapture.select), /-roundSubmissions\.presentationFile\.extraction\.slides/);
      assert.strictEqual(aiCapture.limit, 2, "AIReport limit must match reviewRounds.length");
      for (const field of ["_id", "reviewRound", "status", "totalScore", "criterionScores", "scores", "overallFeedback", "summary", "strengths", "concerns", "recommendation", "createdAt"]) {
        assert.ok(String(aiCapture.select).split(/\s+/).includes(field), `AIReport select missing ${field}`);
      }
      assert.match(String(rrCapture.selects[0]), /\bversion\b/);
      assert.match(String(rrCapture.selects[0]), /\bpublishedAt\b/);

      // Functional parity: published result computed correctly from context
      assert.strictEqual(workspace.results.totalScore, 84);
      assert.strictEqual(workspace.results.rank, 2);
      assert.strictEqual(workspace.results.totalTeams, 10);
      assert.strictEqual(workspace.results.version, 1);

      // Confidentiality parity: unpublished R2 report skipped, published R1 report returned
      assert.strictEqual(workspace.aiScreening.summary, "PUBLISHED_R1_SUMMARY");
      assert.ok(!JSON.stringify(workspace).includes("SECRET_UNPUBLISHED_R2"));
    } finally {
      restore();
    }
  });

  await runTest("2. getWorkspaceData preserves 404-before-403 when hackathon is missing", async () => {
    const restore = patchAll([
      [Hackathon, "findById", () => makeChain(null)],
      [Registration, "findOne", () => makeChain(null)],
    ]);
    try {
      await assert.rejects(
        () => studentWorkspaceService.getWorkspaceData(oid(), oid()),
        (err) => err.statusCode === 404
      );
    } finally {
      restore();
    }
  });

  await runTest("3. Unapproved pending registration keeps results unpublished ({ published: false })", async () => {
    const hackId = oid();
    const studentId = oid();
    const teamId = oid();
    const r1Id = oid();

    const restore = patchAll([
      [Hackathon, "findById", () => makeChain({ _id: hackId, title: "Pending Hack", organizer: oid(), assignedJudges: [], currentReviewRound: r1Id })],
      [Registration, "findOne", () => makeChain({ _id: oid(), hackathon: hackId, student: studentId, team: teamId, status: "pending" })],
      [Team, "findOne", () => makeChain({ _id: teamId, hackathon: hackId, leader: { _id: studentId, name: "Pending Student" }, members: [{ _id: studentId, name: "Pending Student" }], inviteCode: "654321" })],
      [ReviewRound, "find", () => makeChain([{ _id: r1Id, roundNumber: 1, status: "completed", resultsPublished: true }])],
      [User, "find", () => makeChain([])],
      [Conversation, "findOne", () => makeChain(null)],
      [Conversation, "find", () => makeChain([])],
      [RoundResult, "find", () => makeChain([{ reviewRound: r1Id, version: 1, statistics: { totalTeams: 1 }, leaderboard: [{ team: teamId, rank: 1, decision: "advance", totalScore: 90 }] }])],
      [Submission, "findOne", () => makeChain(null)],
      [SubmissionApprovalRequest, "findOne", () => makeChain(null)],
      [OriginalityReport, "findOne", () => makeChain(null)],
      [OriginalityPreCheck, "findOne", () => makeChain(null)],
      [AIReport, "find", () => makeChain([])],
    ]);
    try {
      const { workspace } = await studentWorkspaceService.getWorkspaceData(hackId, studentId);
      assert.deepStrictEqual(workspace.results, { published: false });
    } finally {
      restore();
    }
  });

  await runTest("4. Delegated member approval fallback re-queries scoped requestedBy when teammate owns latest request", async () => {
    const hackId = oid();
    const leaderId = oid();
    const delegatedId = oid();
    const otherMemberId = oid();
    const teamId = oid();
    const r1Id = oid();
    const approvalQueries = [];

    const teamObj = {
      _id: teamId,
      hackathon: hackId,
      leader: { _id: leaderId, name: "Leader" },
      members: [{ _id: leaderId, name: "Leader" }, { _id: delegatedId, name: "Delegated" }, { _id: otherMemberId, name: "Other" }],
      inviteCode: "112233",
    };

    const restore = patchAll([
      [Hackathon, "findById", () => makeChain({ _id: hackId, title: "Del Hack", organizer: oid(), assignedJudges: [], currentReviewRound: r1Id })],
      [Registration, "findOne", () => makeChain({ _id: oid(), hackathon: hackId, student: delegatedId, team: teamId, status: "registered" })],
      [Team, "findOne", () => makeChain(teamObj)],
      [ReviewRound, "find", () => makeChain([{ _id: r1Id, roundNumber: 1, status: "active" }])],
      [User, "find", () => makeChain([])],
      [Conversation, "findOne", () => makeChain(null)],
      [Conversation, "find", () => makeChain([])],
      [RoundResult, "find", () => makeChain([])],
      [Submission, "findOne", () => makeChain({ _id: oid(), title: "Draft", status: "draft", version: 1, roundNumber: 1, roundSubmissions: [] })],
      [SubmissionDelegation, "findOne", () => makeChain({ status: "granted" })],
      [SubmissionApprovalRequest, "findOne", (filter) => {
        approvalQueries.push(filter);
        if (filter.requestedBy && String(filter.requestedBy) === String(delegatedId)) {
          return makeChain({
            _id: oid(),
            status: "awaiting_approval",
            submissionVersion: 1,
            requestedBy: { _id: delegatedId, name: "Delegated", email: "d@example.invalid" },
            reviewedBy: null,
          });
        }
        return makeChain({
          _id: oid(),
          status: "rejected",
          submissionVersion: 1,
          requestedBy: { _id: otherMemberId, name: "Other", email: "o@example.invalid" },
          reviewedBy: { _id: leaderId, name: "Leader", email: "l@example.invalid" },
        });
      }],
      [OriginalityReport, "findOne", () => makeChain(null)],
      [OriginalityPreCheck, "findOne", () => makeChain(null)],
      [AIReport, "find", () => makeChain([])],
    ]);
    try {
      const { workspace } = await studentWorkspaceService.getWorkspaceData(hackId, delegatedId);
      assert.strictEqual(approvalQueries.length, 2, "Should fall back to requestedBy-scoped query");
      assert.strictEqual(String(approvalQueries[1].requestedBy), String(delegatedId));
      assert.strictEqual(workspace.submissionAuthorization.approvalSummary.status, "awaiting_approval");
    } finally {
      restore();
    }
  });

  await runTest("5. Standalone resultsService.getMyResult (without context) remains intact", async () => {
    const hackId = oid();
    const studentId = oid();
    const teamId = oid();
    const r1Id = oid();
    const restore = patchAll([
      [Registration, "findOne", () => makeChain({ _id: oid(), team: teamId, status: "registered" })],
      [Hackathon, "findById", () => makeChain({ _id: hackId, currentReviewRound: r1Id })],
      [Team, "findOne", () => makeChain({ _id: teamId, leader: studentId, members: [studentId] })],
      [ReviewRound, "findById", () => makeChain({ _id: r1Id, title: "Round 1" })],
      [RoundResult, "findOne", () => makeChain({ version: 2, publishedAt: new Date("2026-01-05T00:00:00Z"), statistics: { totalTeams: 4 }, leaderboard: [{ team: teamId, rank: 1, displayRank: "#1", decision: "advance", totalScore: 92, overridden: false, notes: "" }] })],
    ]);
    try {
      const res = await resultsService.getMyResult(hackId, studentId);
      assert.strictEqual(res.totalScore, 92);
      assert.strictEqual(res.version, 2);
      assert.strictEqual(res.totalTeams, 4);
    } finally {
      restore();
    }
  });

  console.log(`\nPhase 1 Student Workspace Perf Tests: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
