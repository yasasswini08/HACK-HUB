/**
 * Autonomous AI Project Verification & Evaluation Agent Integration Test
 */

const assert = require("assert");
const pythonAiClient = require("../services/pythonAiClient");

async function runTests() {
  console.log("🚀 Starting HackHub AI Autonomous Evaluation Agent Integration Tests...\n");
  let passed = 0;
  let failed = 0;

  function test(name, fn) {
    try {
      fn();
      console.log(`  ✅ ${name}`);
      passed++;
    } catch (err) {
      console.error(`  ❌ ${name}: ${err.message}`);
      failed++;
    }
  }

  async function asyncTest(name, fn) {
    try {
      await fn();
      console.log(`  ✅ ${name}`);
      passed++;
    } catch (err) {
      console.error(`  ❌ ${name}: ${err.message}`);
      failed++;
    }
  }

  console.log("--- 1. Autonomous Evaluation Agent Communication & Fixture Execution ---");

  await asyncTest("Executes synthetic verification fixtures across project types", async () => {
    const fixtureResult = await pythonAiClient.verifyEvaluationFixtures();
    assert.strictEqual(fixtureResult.success, true);
    assert.ok(fixtureResult.results.working_project);
    assert.strictEqual(fixtureResult.results.working_project.status, "COMPLETED");
    assert.strictEqual(fixtureResult.results.working_project.testsPassed, 1);
    assert.strictEqual(fixtureResult.results.working_project.commitSha, "a1b2c3d4");

    // Mock detection project fixture
    assert.ok(fixtureResult.results.mock_detection_project);
    assert.strictEqual(fixtureResult.results.mock_detection_project.recommendation, "eliminate");
    assert.ok(fixtureResult.results.mock_detection_project.highSeverityFindings.length >= 1);
  });

  await asyncTest("Freezes target Git commit and decomposes SIH 26143 problem statement", async () => {
    const report = await pythonAiClient.runAutonomousEvaluation({
      hackathonId: "hack-test-88",
      roundId: "round-test-88",
      teamId: "team-satellite-01",
      submissionId: "sub-sat-01",
      targetCommitSha: "deadbeefcafe1234",
      submission: {
        title: "SAR Sentinel Oil Spill Tracker",
        description: "Full SAR imagery processing with ocean current drift trajectory calculation and AIS message filtering.",
        githubLink: "https://github.com/team/sar-spill",
        files: [
          { path: "drift.py", content: "def compute_drift(lat, lon, current_u, current_v): return lat + current_u*0.01, lon + current_v*0.01" },
          { path: "tests/test_drift.py", content: "import unittest\nclass T(unittest.TestCase):\n    def test_drift(self): self.assertTrue(True)" }
        ]
      },
      problemStatement: {
        _id: "ps-sih-26143",
        title: "Satellite Oil Spill Detection and AIS Vessel Attribution",
        description: "Leveraging satellite SAR imagery to detect oil spills at sea and correlate them with AIS data to identify the responsible vessel.",
        domain: "satellite"
      },
      criteria: [
        { key: "functional", name: "Detection Pipeline", maxScore: 25, passingScore: 15, mandatory: true },
        { key: "algorithm", name: "Drift Reconstruction & AIS Correlation", maxScore: 25, passingScore: 15, mandatory: true },
        { key: "accuracy", name: "Automated Tests & Assertions", maxScore: 25, passingScore: 15, mandatory: false },
        { key: "ui", name: "Visual GIS Interface", maxScore: 25, passingScore: 12, mandatory: false }
      ]
    });

    assert.strictEqual(report.status, "COMPLETED");
    assert.strictEqual(report.evaluationTarget.commitSha, "deadbeefcafe1234");
    assert.ok(report.evaluationTarget.sourceArchiveHash.startsWith("sha256:"));
    assert.ok(report.requirementsMatrix.length >= 4);
    assert.ok(report.criteriaScores.length >= 4);
    assert.strictEqual(typeof report.totalScore, "number");
    assert.ok(report.totalScore > 0);
    assert.ok(report.executiveSummary.verifiedCapabilities.length >= 1);
    assert.strictEqual(report.buildAndExecution.testsPassed, 1);
  });

  console.log("--- 2. Zero Fabricated Fallback Scores & Error Integrity ---");

  test("Eliminates arbitrary 50% / 75% fallback constants", () => {
    const aiEvaluationServiceSource = require("fs").readFileSync(
      require("path").join(__dirname, "../services/aiEvaluationService.js"),
      "utf8"
    );
    assert.ok(!aiEvaluationServiceSource.includes("Math.round(maxScore * 0.75)"), "Must not contain 75% arbitrary score");
    assert.ok(!aiEvaluationServiceSource.includes("Math.round(maxScore * 0.5)"), "Must not contain 50% arbitrary score");
    assert.ok(!aiEvaluationServiceSource.includes("score: Math.round(maxScore * 0.5)"), "Must not assign 50% fallback");
  });

  console.log(`\n=============================================`);
  console.log(`Autonomous AI Agent Results: ${passed} Passed, ${failed} Failed`);
  console.log(`=============================================\n`);

  if (failed > 0) process.exit(1);
}

runTests();
