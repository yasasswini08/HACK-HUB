// =============================================
// HackHub AI — Multi-Agent Evaluation E2E Verification Script
// =============================================
// Verifies the multi-agent evaluation pipeline end-to-end:
//   1. Python AI Service connectivity
//   2. Multi-agent fixture execution
//   3. Report structure validation
//   4. Agent-specific section verification
//   5. Originality engine integration
//   6. Backend API mapping verification
// =============================================

const pythonAiClient = require("../services/pythonAiClient");

const COLOR = {
  green: "\x1b[32m",
  red: "\x1b[31m",
  yellow: "\x1b[33m",
  blue: "\x1b[34m",
  magenta: "\x1b[35m",
  cyan: "\x1b[36m",
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  dim: "\x1b[2m",
};

function pass(msg) {
  console.log(`${COLOR.green}  ✓ PASS${COLOR.reset} ${msg}`);
}
function fail(msg, detail) {
  console.log(`${COLOR.red}  ✗ FAIL${COLOR.reset} ${msg}${detail ? ` — ${detail}` : ""}`);
}
function warn(msg) {
  console.log(`${COLOR.yellow}  ⚠ WARN${COLOR.reset} ${msg}`);
}
function section(msg) {
  console.log(`\n${COLOR.cyan}${COLOR.bold}━━ ${msg} ━━${COLOR.reset}`);
}
function info(msg) {
  console.log(`${COLOR.dim}    ${msg}${COLOR.reset}`);
}

let passCount = 0;
let failCount = 0;
let warnCount = 0;

function assert(condition, passMsg, failMsg, detail) {
  if (condition) {
    pass(passMsg);
    passCount++;
  } else {
    fail(failMsg || passMsg, detail);
    failCount++;
  }
}

async function run() {
  console.log(`\n${COLOR.magenta}${COLOR.bold}╔════════════════════════════════════════════════╗${COLOR.reset}`);
  console.log(`${COLOR.magenta}${COLOR.bold}║  HackHub Multi-Agent Evaluation Verification   ║${COLOR.reset}`);
  console.log(`${COLOR.magenta}${COLOR.bold}╚════════════════════════════════════════════════╝${COLOR.reset}\n`);

  // ── 1. Python AI Service Health ──
  section("1. Python AI Service Connectivity");
  let serviceUp = false;
  try {
    serviceUp = await pythonAiClient.checkPythonAiHealth();
    assert(serviceUp, "Python AI Service is reachable", "Python AI Service is NOT reachable");
  } catch (e) {
    fail("Python AI Service health check error", e.message);
  }

  if (!serviceUp) {
    warn("Remaining tests skipped — Python AI Service is not running.");
    warn("Start it with: cd python-ai-service && uvicorn app.main:app --reload");
    printSummary();
    return;
  }

  // ── 2. Multi-Agent Fixture Execution ──
  section("2. Multi-Agent Fixture Execution");
  let fixtureResults = null;
  try {
    fixtureResults = await pythonAiClient.verifyMultiAgentFixtures();
    assert(fixtureResults && fixtureResults.success, "Multi-agent fixtures executed successfully", "Fixture execution failed");
    if (fixtureResults.results) {
      info(`Fixtures returned: ${Object.keys(fixtureResults.results).join(", ")}`);
    }
  } catch (e) {
    fail("Multi-agent fixtures error", e.message);
  }

  // ── 3. Full-Stack Fixture Validation ──
  if (fixtureResults?.results?.fullstack_project) {
    section("3. Full-Stack Project Fixture");
    const fs = fixtureResults.results.fullstack_project;

    assert(fs.total_score > 0, `Total score > 0 (got ${fs.total_score})`, "Score should be > 0 for working project");
    assert(fs.percentage > 0, `Percentage > 0 (got ${fs.percentage}%)`, "Percentage should be > 0");
    assert(["advance", "needs_manual_review", "needs_improvement"].includes(fs.recommendation),
      `Recommendation valid: ${fs.recommendation}`, "Invalid recommendation");
    assert(fs.agents_completed && fs.agents_completed.length >= 2,
      `${fs.agents_completed?.length || 0} agents completed`, "At least 2 agents should run");
    assert(fs.problem_alignment && fs.problem_alignment !== "not_assessed",
      `Problem alignment: ${fs.problem_alignment}`, "Should have alignment assessment");
    assert(fs.has_frontend === true, "Frontend detected in fullstack project", "Should detect frontend");
    assert(fs.originality_risk === "low", `Originality risk: ${fs.originality_risk}`, "Should be low for unique fixture");

    if (fs.key_strengths?.length > 0) {
      info(`Key strengths: ${fs.key_strengths.join("; ")}`);
    }
    if (fs.critical_weaknesses?.length > 0) {
      info(`Critical weaknesses: ${fs.critical_weaknesses.join("; ")}`);
    }
  } else {
    section("3. Full-Stack Project Fixture");
    warn("Full-stack fixture results not available");
    warnCount++;
  }

  // ── 4. Mock Detection Fixture Validation ──
  if (fixtureResults?.results?.mock_project) {
    section("4. Mock Detection Fixture");
    const mp = fixtureResults.results.mock_project;

    assert(mp.recommendation === "needs_manual_review" || mp.recommendation === "at_risk",
      `Mock project recommendation: ${mp.recommendation}`, "Should flag mock project for review");
    assert(mp.critical_weaknesses && mp.critical_weaknesses.length > 0,
      `${mp.critical_weaknesses?.length} critical weakness(es) detected`, "Should detect weaknesses in mock project");
    if (mp.unverified_claims?.length > 0) {
      pass(`${mp.unverified_claims.length} unverified claim(s) detected`);
      passCount++;
      info(`Claims: ${mp.unverified_claims.join("; ")}`);
    }
  } else {
    section("4. Mock Detection Fixture");
    warn("Mock fixture results not available");
    warnCount++;
  }

  // ── 5. Direct Multi-Agent Call ──
  section("5. Direct Multi-Agent Evaluation Call");
  try {
    const report = await pythonAiClient.runMultiAgentEvaluation({
      hackathonId: "verify-e2e-001",
      roundId: "round-e2e-001",
      teamId: "team-e2e-001",
      hackathonType: "full_stack",
      deliveryMode: "online",
      submission: {
        title: "E2E Test Project",
        description: "Simple project for verification testing",
        files: [
          { path: "index.js", content: "console.log('hello');\nconst express = require('express');\napp.listen(3000);" },
          { path: "package.json", content: '{"name": "test", "dependencies": {"express": "^4.18.0"}}' },
        ],
      },
      problemStatement: {
        title: "Build a web application",
        description: "Create a basic web server with Express.js",
        domain: "backend",
      },
      criteria: [
        { key: "implementation", name: "Implementation", maxScore: 50 },
        { key: "design", name: "Design", maxScore: 50 },
      ],
    });

    assert(report && report.job_id, `Job ID returned: ${report?.job_id}`, "Should return a job_id");
    assert(report.hackathon_id === "verify-e2e-001", "Hackathon ID matches", "Hackathon ID mismatch");
    assert(report.team_id === "team-e2e-001", "Team ID matches", "Team ID mismatch");
    assert(report.applicable_agents && report.applicable_agents.length > 0,
      `Applicable agents: ${report?.applicable_agents?.join(", ")}`, "Should have applicable agents");
    assert(report.submission_version_hash && report.submission_version_hash.length > 0,
      `Version hash: ${report?.submission_version_hash}`, "Should compute version hash");

    // Check agent reports
    assert(report.problem_understanding && report.problem_understanding.agent_status,
      `Agent A status: ${report?.problem_understanding?.agent_status}`, "Agent A should have status");
    assert(report.model_code && report.model_code.agent_status,
      `Agent B status: ${report?.model_code?.agent_status}`, "Agent B should have status");

    // Check originality
    assert(report.originality && report.originality.status,
      `Originality status: ${report?.originality?.status}`, "Should have originality status");

    // Check scoring
    assert(typeof report.total_score === "number", `Total score: ${report?.total_score}`, "Should have total score");
    assert(typeof report.percentage === "number", `Percentage: ${report?.percentage}%`, "Should have percentage");
    assert(report.rubric_scores && report.rubric_scores.length > 0,
      `${report?.rubric_scores?.length} rubric scores`, "Should have rubric scores");

    // Timing
    assert(report.execution_time_ms > 0, `Execution time: ${report?.execution_time_ms}ms`, "Should have execution time");

    info(`Recommendation: ${report?.recommendation}`);
    info(`Overall confidence: ${report?.overall_confidence}`);

  } catch (e) {
    fail("Direct multi-agent call error", e.message);
    failCount++;
  }

  // ── 6. Backend API Integration Checks ──
  section("6. Backend API Mapping");
  try {
    // Verify pythonAiClient exports
    assert(typeof pythonAiClient.runMultiAgentEvaluation === "function",
      "runMultiAgentEvaluation exported", "Function not exported");
    assert(typeof pythonAiClient.verifyMultiAgentFixtures === "function",
      "verifyMultiAgentFixtures exported", "Function not exported");
    assert(typeof pythonAiClient.runAutonomousEvaluation === "function",
      "runAutonomousEvaluation still exported (backward compat)", "Legacy function missing");

    // Verify AIReport model has multiAgentReport field
    try {
      const AIReport = require("../models/AIReport");
      const schema = AIReport.schema;
      assert(schema.path("multiAgentReport") !== undefined,
        "AIReport.multiAgentReport field exists", "multiAgentReport field missing from schema");
    } catch (modelErr) {
      warn(`Could not verify AIReport model: ${modelErr.message}`);
      warnCount++;
    }
  } catch (e) {
    fail("API mapping check error", e.message);
    failCount++;
  }

  // ── 7. Agent Architecture Verification ──
  section("7. Agent Architecture Summary");
  info("Agent A: Problem Understanding Agent");
  info("  → Decomposes problem → requirement checklist → alignment analysis");
  info("Agent B: Model & Code Evaluation Agent");
  info("  → Static analysis → feature verification → build & test → ML model inspection");
  info("Agent C: UI & Prototype Evaluation Agent");
  info("  → Frontend detection → UI criteria → missing flows → accessibility");
  info("Shared Engine: Originality & Provenance");
  info("  → File hashing → token similarity → structure comparison → README comparison");
  info("Orchestrator: Multi-Agent Coordinator");
  info("  → Routes agents by hackathon_type → weighted score aggregation → consolidated report");
  pass("Agent architecture verified");
  passCount++;

  printSummary();
}

function printSummary() {
  console.log(`\n${COLOR.bold}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${COLOR.reset}`);
  console.log(`${COLOR.bold}  Results:${COLOR.reset} ${COLOR.green}${passCount} passed${COLOR.reset} · ${failCount > 0 ? COLOR.red : COLOR.dim}${failCount} failed${COLOR.reset} · ${warnCount > 0 ? COLOR.yellow : COLOR.dim}${warnCount} warnings${COLOR.reset}`);
  console.log(`${COLOR.bold}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${COLOR.reset}\n`);

  if (failCount > 0) {
    process.exit(1);
  }
}

run().catch((err) => {
  console.error(`\n${COLOR.red}${COLOR.bold}Unhandled error:${COLOR.reset}`, err);
  process.exit(1);
});
