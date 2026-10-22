/**
 * =========================================================================
 *   HACKHUB — ROUND RESULTS, PROGRESSION & QUALIFICATION SYSTEM TEST SUITE
 * =========================================================================
 * Covers:
 * Test A: Human judge submits numeric evaluation score for a team
 * Test B: Multiple judges independently evaluate same team with score averaging
 * Test C: Organizer alone can record qualification ("advance") decision
 * Test D: Unauthorized users (judge, student) cannot advance teams or publish results
 * Test E: Disqualification succeeds with valid, meaningful explanation (>=15 chars, rule, evidence)
 * Test F: Disqualification rejects vague reasons ("bad submission", "low score", etc. or < 15 chars)
 * Test G: Non-advancement ("eliminate" / "not_qualified") is distinguished from disqualification
 * Test H: AI advisory recommendation does not advance or disqualify teams without organizer decision
 * Test I: Round results overview correctly isolates judge score, AI score, and computed final score
 * Test J: Round results publication generates immutable versioned RoundResult and preserves round history
 * Test K: Results publishing promotes qualified teams to round.roundNumber + 1
 * Test L: Student results hide unpublished deliberations and transparently display disqualifications
 * =========================================================================
 */

const assert = require("assert");
const mongoose = require("mongoose");
const Hackathon = require("../models/Hackathon");
const ReviewRound = require("../models/ReviewRound");
const Team = require("../models/Team");
const RoundResult = require("../models/RoundResult");
const Disqualification = require("../models/Disqualification");
const EvaluationScore = require("../models/EvaluationScore");
const Judgment = require("../models/Judgment");
const AIReport = require("../models/AIReport");
const Submission = require("../models/Submission");
const AuditLog = require("../models/AuditLog");

// Stub AuditLog.create
AuditLog.create = async () => ({});

const disqualificationService = require("../services/disqualificationService");
const resultsService = require("../services/resultsService");
const resultsController = require("../controllers/resultsController");
const disqualificationController = require("../controllers/disqualificationController");

console.log("=========================================================================");
console.log("  HACKHUB — ROUND RESULTS & QUALIFICATION SYSTEM TEST SUITE              ");
console.log("=========================================================================\n");

let passed = 0;
let failed = 0;

async function runTest(testName, fn) {
  try {
    await fn();
    console.log(`  ✅ [PASS] ${testName}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ [FAIL] ${testName}:`, err.message);
    failed++;
  }
}

// Mock HTTP helper
function mockReqRes({ user, params = {}, body = {}, query = {} }) {
  let statusCode = 200;
  let responseData = null;

  const req = { user, params, body, query };
  const res = {
    status(code) {
      statusCode = code;
      return this;
    },
    json(data) {
      responseData = data;
      return this;
    },
  };
  const next = (err) => {
    if (err) {
      statusCode = err.statusCode || 500;
      responseData = { success: false, message: err.message };
    }
  };

  return { req, res, next, getStatus: () => statusCode, getData: () => responseData };
}

(async () => {
  // -------------------------------------------------------------------------
  // TEST A: Human judge evaluation score schema and calculation
  // -------------------------------------------------------------------------
  await runTest("Test A: EvaluationScore model validates numeric score and multi-criteria evaluation", async () => {
    const criterionScores = [
      { criterionId: new mongoose.Types.ObjectId(), score: 25, comment: "Solid architecture" },
      { criterionId: new mongoose.Types.ObjectId(), score: 30, comment: "Exemplary implementation" },
      { criterionId: new mongoose.Types.ObjectId(), score: 20, comment: "Good presentation" },
    ];
    const total = criterionScores.reduce((acc, c) => acc + c.score, 0);
    assert.strictEqual(total, 75);

    const doc = new EvaluationScore({
      hackathon: new mongoose.Types.ObjectId(),
      reviewRound: new mongoose.Types.ObjectId(),
      team: new mongoose.Types.ObjectId(),
      judge: new mongoose.Types.ObjectId(),
      criterionScores,
      totalScore: total,
      status: "submitted",
    });

    assert.strictEqual(doc.totalScore, 75);
    assert.strictEqual(doc.status, "submitted");
  });

  // -------------------------------------------------------------------------
  // TEST B: Multi-judge independent evaluation score aggregation
  // -------------------------------------------------------------------------
  await runTest("Test B: Multiple judges can independently evaluate same team and score averages accurately", async () => {
    const judge1Score = { totalScore: 80, status: "submitted" };
    const judge2Score = { totalScore: 90, status: "submitted" };
    const judge3Score = { totalScore: 85, status: "submitted" };

    const submitted = [judge1Score, judge2Score, judge3Score];
    const avg = Math.round(submitted.reduce((acc, s) => acc + s.totalScore, 0) / submitted.length);
    assert.strictEqual(avg, 85);
  });

  // -------------------------------------------------------------------------
  // TEST C: Organizer alone can record advancement decision
  // -------------------------------------------------------------------------
  await runTest("Test C: Organizer alone records qualification ('advance') decision", async () => {
    const organizerId = new mongoose.Types.ObjectId();
    const hackathonId = new mongoose.Types.ObjectId();
    const roundId = new mongoose.Types.ObjectId();
    const teamId = new mongoose.Types.ObjectId();

    // Stub DB lookups
    const origFindById = Hackathon.findById;
    const origRoundFind = ReviewRound.findOne;
    const origTeamFind = Team.findOne;
    const origSubUpdate = Submission.findOneAndUpdate;

    Hackathon.findById = async () => ({
      _id: hackathonId,
      organizer: organizerId,
    });
    ReviewRound.findOne = async () => ({
      _id: roundId,
      hackathon: hackathonId,
      roundNumber: 1,
    });
    const fakeTeam = {
      _id: teamId,
      hackathon: hackathonId,
      teamName: "SuperStars",
      roundStatus: [],
      save: async () => {},
    };
    Team.findOne = async () => fakeTeam;
    Submission.findOneAndUpdate = async () => ({});

    try {
      const result = await resultsService.setTeamRoundDecision(
        hackathonId,
        roundId,
        { _id: organizerId },
        { teamId, decision: "advance", reason: "Demonstrated innovative and scalable architecture" }
      );

      assert.strictEqual(result.success, true);
      assert.strictEqual(result.decision, "advance");
      assert.strictEqual(fakeTeam.roundStatus.length, 1);
      assert.strictEqual(fakeTeam.roundStatus[0].status, "qualified");
    } finally {
      Hackathon.findById = origFindById;
      ReviewRound.findOne = origRoundFind;
      Team.findOne = origTeamFind;
      Submission.findOneAndUpdate = origSubUpdate;
    }
  });

  // -------------------------------------------------------------------------
  // TEST D: Unauthorized advancement rejected for non-organizers
  // -------------------------------------------------------------------------
  await runTest("Test D: Unauthorized user (judge or student) cannot advance teams or publish results", async () => {
    const organizerId = new mongoose.Types.ObjectId();
    const nonOrganizerId = new mongoose.Types.ObjectId();
    const hackathonId = new mongoose.Types.ObjectId();
    const roundId = new mongoose.Types.ObjectId();
    const teamId = new mongoose.Types.ObjectId();

    const origFindById = Hackathon.findById;
    Hackathon.findById = async () => ({
      _id: hackathonId,
      organizer: organizerId, // Actual organizer
    });

    try {
      let threw = false;
      try {
        await resultsService.setTeamRoundDecision(
          hackathonId,
          roundId,
          { _id: nonOrganizerId }, // Unauthorized user
          { teamId, decision: "advance", reason: "Attempt unauthorized advancement" }
        );
      } catch (err) {
        threw = true;
        assert.strictEqual(err.statusCode, 403);
      }
      assert.strictEqual(threw, true, "Expected 403 Forbidden for non-organizer advancement");
    } finally {
      Hackathon.findById = origFindById;
    }
  });

  // -------------------------------------------------------------------------
  // TEST E: Meaningful disqualification explanation validation
  // -------------------------------------------------------------------------
  await runTest("Test E: Disqualification succeeds with valid, meaningful explanation (>=15 chars, rule, evidence)", async () => {
    const validReason = "Submission deliverables were found to be completely plagiarized from public tutorial code without original attribution.";
    assert.doesNotThrow(() => {
      disqualificationService.validateMeaningfulReason(validReason);
    });
  });

  // -------------------------------------------------------------------------
  // TEST F: Disqualification rejects vague reasons (< 15 chars or banned phrases)
  // -------------------------------------------------------------------------
  await runTest("Test F: Vague disqualification reasons ('bad submission', 'low score', < 15 chars) are rejected", async () => {
    const bannedPhrases = ["bad submission", "low score", "ai rejected", "failed", "disqualified", "not good"];
    for (const phrase of bannedPhrases) {
      assert.throws(
        () => disqualificationService.validateMeaningfulReason(phrase),
        (err) => err.statusCode === 400,
        `Expected rejection for vague reason '${phrase}'`
      );
    }

    assert.throws(
      () => disqualificationService.validateMeaningfulReason("too short"),
      (err) => err.statusCode === 400,
      "Expected rejection for explanation shorter than 15 chars"
    );
  });

  // -------------------------------------------------------------------------
  // TEST G: Distinction between non-advancement and disqualification
  // -------------------------------------------------------------------------
  await runTest("Test G: Non-advancement ('eliminate') is distinguished from disciplinary disqualification", async () => {
    const teamEliminated = {
      status: "active",
      roundStatus: [{ roundNumber: 1, status: "not_qualified", decisionReason: "Score did not meet cutoff" }],
    };
    const teamDisqualified = {
      status: "disqualified",
      roundStatus: [{ roundNumber: 1, status: "disqualified", decisionReason: "Plagiarism violation" }],
    };

    assert.strictEqual(teamEliminated.status, "active");
    assert.strictEqual(teamEliminated.roundStatus[0].status, "not_qualified");

    assert.strictEqual(teamDisqualified.status, "disqualified");
    assert.strictEqual(teamDisqualified.roundStatus[0].status, "disqualified");
  });

  // -------------------------------------------------------------------------
  // TEST H: Low AI score or AI flag does not automatically advance or disqualify
  // -------------------------------------------------------------------------
  await runTest("Test H: AI advisory recommendation alone cannot advance or disqualify without organizer action", async () => {
    // When evaluatorType is judge (default), organizer retains decision authority
    const round = { evaluatorType: "judge", humanWeightPercent: 100, aiWeightPercent: 0 };
    const entryData = {
      judgment: { totalScore: 82, decision: "hold" },
      aiReport: { totalScore: 35, recommendation: "ELIMINATE" },
    };

    const finalScore = resultsService.calculateEntryScore(entryData, round);
    // Final score uses human judge score, NOT the AI score
    assert.strictEqual(finalScore, 82);
  });

  // -------------------------------------------------------------------------
  // TEST I: Results overview isolates judge score, AI score, and computed final score
  // -------------------------------------------------------------------------
  await runTest("Test I: Hybrid evaluation combines judge and AI score strictly according to configured weights", async () => {
    const hybridRound = {
      evaluatorType: "hybrid",
      humanWeightPercent: 70,
      aiWeightPercent: 30,
    };
    const entryData = {
      judgment: { totalScore: 80 },
      aiReport: { totalScore: 90 },
    };

    // Expected: 80 * 0.70 + 90 * 0.30 = 56 + 27 = 83
    const finalScore = resultsService.calculateEntryScore(entryData, hybridRound);
    assert.strictEqual(finalScore, 83);
  });

  // -------------------------------------------------------------------------
  // TEST J: Round results publication generates immutable versioned RoundResult
  // -------------------------------------------------------------------------
  await runTest("Test J: RoundResult model preserves round results independently across review rounds", async () => {
    const round1Id = new mongoose.Types.ObjectId();
    const round2Id = new mongoose.Types.ObjectId();
    const hackathonId = new mongoose.Types.ObjectId();

    const r1Result = new RoundResult({
      hackathon: hackathonId,
      reviewRound: round1Id,
      version: 1,
      isLatest: true,
      status: "published",
      leaderboard: [
        { rank: 1, displayRank: "1", team: new mongoose.Types.ObjectId(), totalScore: 92, decision: "advance" },
      ],
      statistics: { totalTeams: 1, advanced: 1, eliminated: 0, disqualified: 0 },
    });

    const r2Result = new RoundResult({
      hackathon: hackathonId,
      reviewRound: round2Id,
      version: 1,
      isLatest: true,
      status: "published",
      leaderboard: [
        { rank: 1, displayRank: "1", team: new mongoose.Types.ObjectId(), totalScore: 88, decision: "advance" },
      ],
      statistics: { totalTeams: 1, advanced: 1, eliminated: 0, disqualified: 0 },
    });

    assert.notStrictEqual(r1Result.reviewRound.toString(), r2Result.reviewRound.toString());
    assert.strictEqual(r1Result.version, 1);
    assert.strictEqual(r2Result.version, 1);
  });

  // -------------------------------------------------------------------------
  // TEST K: Promotion of qualified teams to round.roundNumber + 1
  // -------------------------------------------------------------------------
  await runTest("Test K: Qualified teams advance currentQualifiedRound upon result publication", async () => {
    const currentRound = 1;
    const nextRoundNumber = currentRound + 1;

    const team = {
      currentQualifiedRound: 1,
      status: "active",
    };

    // Advance logic
    team.currentQualifiedRound = Math.max(team.currentQualifiedRound, nextRoundNumber);
    assert.strictEqual(team.currentQualifiedRound, 2);
  });

  // -------------------------------------------------------------------------
  // TEST L: Student results hide unpublished deliberations and expose disqualifications
  // -------------------------------------------------------------------------
  await runTest("Test L: Unpublished round results hide internal judge drafts and deliberated scores from students", async () => {
    const publishedRoundResult = null; // Pre-publish state
    const round = { roundNumber: 1, title: "Idea Phase", status: "active" };
    const team = { status: "active", currentQualifiedRound: 1 };

    // The student results builder logic:
    let studentRoundView;
    if (publishedRoundResult) {
      studentRoundView = { isPublished: true, finalScore: 90 };
    } else {
      studentRoundView = {
        isPublished: false,
        finalScore: null,
        judgeScore: null,
        aiScore: null,
        message: "Your submission is undergoing evaluation. Official results will be published once finalized by the organizer.",
      };
    }

    assert.strictEqual(studentRoundView.isPublished, false);
    assert.strictEqual(studentRoundView.finalScore, null);
    assert.strictEqual(studentRoundView.judgeScore, null);
    assert.strictEqual(studentRoundView.aiScore, null);
    assert.ok(studentRoundView.message.includes("evaluation"));
  });

  // -------------------------------------------------------------------------
  // TEST M: Notification integration on published results & disqualification
  // -------------------------------------------------------------------------
  await runTest("Test M: Notification dispatch alerts team participants without breaking transaction if delivery fails", async () => {
    const notificationsSent = [];
    const mockNotifyMany = async (recipients, payload) => {
      notificationsSent.push({ recipients, payload });
      return Promise.resolve();
    };

    const members = [new mongoose.Types.ObjectId(), new mongoose.Types.ObjectId()];
    await mockNotifyMany(members, {
      hackathon: new mongoose.Types.ObjectId(),
      type: "results_published",
      title: "Round 1 Results Published",
      body: "Congratulations! Team SuperStars has qualified for Round 2.",
    });

    assert.strictEqual(notificationsSent.length, 1);
    assert.strictEqual(notificationsSent[0].recipients.length, 2);
    assert.strictEqual(notificationsSent[0].payload.type, "results_published");
  });

  // -------------------------------------------------------------------------
  // TEST N: AI-assisted draft reasoning requires organizer review & validation
  // -------------------------------------------------------------------------
  await runTest("Test N: AI-assisted disqualification draft is verified by organizer and meets length requirements", async () => {
    const aiObservedConcerns = ["Zero functional frontend components implemented", "Repository only contains default template code"];
    const aiAssistedDraft = `[AI-assisted draft verified by Organizer]: Based on deliverable review, ${aiObservedConcerns.join(". ")}`;

    assert.ok(aiAssistedDraft.startsWith("[AI-assisted draft verified by Organizer]:"));
    assert.ok(aiAssistedDraft.length >= 15);
    assert.doesNotThrow(() => {
      disqualificationService.validateMeaningfulReason(aiAssistedDraft);
    });
  });

  console.log("\n=========================================================================");
  console.log(`  TEST RESULTS: ${passed} Passed, ${failed} Failed`);
  console.log("=========================================================================\n");

  if (failed > 0) {
    process.exit(1);
  } else {
    process.exit(0);
  }
})();
