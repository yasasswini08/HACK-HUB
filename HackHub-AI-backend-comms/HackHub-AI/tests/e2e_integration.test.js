// =============================================
//      HackHub AI — End-to-End Integration Tests
// =============================================
const assert = require("assert");
const pythonAiClient = require("../services/pythonAiClient");

console.log("🚀 Starting HackHub AI End-to-End Integration Tests...\n");

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✅ ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ ${name}:`, err.message);
    failed++;
  }
}

(async () => {
  // 1. Python AI Evaluation Agent Connectivity
  console.log("--- 1. Python Evaluation Agent Communication ---");

  await test("Python AI evaluation agent is running and healthy", async () => {
    const isHealthy = await pythonAiClient.checkPythonAiHealth();
    assert.strictEqual(isHealthy, true, "Python AI service must be reachable on port 8000");
  });

  await test("Generates domain-aware criteria from problem statement", async () => {
    const res = await pythonAiClient.analyzeProblemStatement({
      title: "FinTech Automated Compliance Auditor",
      problemStatement: "Build an automated audit engine that detects anomalous financial transactions and AML violations.",
      domain: "FinTech",
      hackathonType: "full_stack",
    });
    assert.ok(res.suggestedCriteria && res.suggestedCriteria.length > 0);
    const hasAuditCriteria = res.suggestedCriteria.some(
      (c) => c.category === "security" || c.category === "accuracy" || c.category === "functional"
    );
    assert.strictEqual(hasAuditCriteria, true);
  });

  await test("Validates criteria weights and passing thresholds", async () => {
    const res = await pythonAiClient.validateCriteria({
      hackathonId: "h-e2e-01",
      roundId: "r-e2e-01",
      criteria: [
        {
          key: "fraud_accuracy",
          name: "Fraud Detection Accuracy",
          description: "High recall on suspicious transactions",
          category: "accuracy",
          weight: 50,
          maxScore: 50,
          passingScore: 30,
          mandatory: true,
          evidenceExpected: "Confusion matrix or test logs",
        },
        {
          key: "api_security",
          name: "API & Data Security",
          description: "Encrypted payloads and token auth",
          category: "security",
          weight: 50,
          maxScore: 50,
          passingScore: 30,
          mandatory: false,
          evidenceExpected: "JWT validation, HTTPS",
        },
      ],
    });
    assert.strictEqual(res.isValid, true);
  });

  await test("Analyzes originality, AST similarity, and provenance", async () => {
    const res = await pythonAiClient.analyzeOriginality({
      hackathonId: "h-e2e-01",
      teamId: "t-e2e-01",
      submissionId: "s-e2e-01",
      files: [
        {
          path: "audit_engine.py",
          content: "import math\ndef check_aml_transaction(amount, source, dest):\n    if amount > 10000: return True\n    return False\n",
        },
      ],
      corpusFiles: [
        {
          path: "boilerplate.py",
          content: "def add(a, b): return a + b\n",
        },
      ],
    });
    assert.ok(res.riskLevel);
    assert.ok(["LOW", "MEDIUM", "HIGH", "CRITICAL"].includes(res.riskLevel));
    assert.ok(typeof res.maxSimilarityPercentage === "number");
  });

  await test("Evaluates submission using evidence-first static screening", async () => {
    const res = await pythonAiClient.evaluateSubmission({
      hackathonId: "h-e2e-01",
      roundId: "r-e2e-01",
      teamId: "t-e2e-01",
      submission: {
        title: "ComplianceGuard AI",
        description: "Automated AML detection and transaction audit platform with REST API.",
        githubLink: "https://github.com/complianceguard/engine",
        demoLink: "https://complianceguard-demo.vercel.app",
        presentationLink: "",
        videoLink: "",
        readmeContent: "# ComplianceGuard AI\nReal-time financial audit system.",
        commitCount: 22,
        files: [
          {
            path: "app.py",
            content: "from fastapi import FastAPI\napp = FastAPI()\n@app.post('/audit')\ndef audit(): return {'flagged': False}\n",
          },
        ],
      },
      criteria: [
        {
          key: "api_implementation",
          name: "REST API Implementation",
          description: "FastAPI endpoints and transaction ingestion",
          category: "functional",
          weight: 50,
          maxScore: 50,
          passingScore: 25,
          mandatory: true,
          evidenceExpected: "FastAPI routes",
        },
        {
          key: "code_architecture",
          name: "Code Structure & Typing",
          description: "Clean separation of routes and services",
          category: "technical",
          weight: 50,
          maxScore: 50,
          passingScore: 25,
          mandatory: false,
          evidenceExpected: "Modular functions",
        },
      ],
      validationMode: "evaluate_all",
    });

    assert.ok(res.status);
    assert.ok(res.recommendation);
    assert.ok(typeof res.totalScore === "number");
    assert.strictEqual(res.criteriaScores.length, 2);
  });

  await test("Ranks teams and provides explainable finalist recommendations", async () => {
    const res = await pythonAiClient.rankCandidates({
      hackathonId: "h-e2e-01",
      roundId: "r-e2e-01",
      finalistCount: 2,
      candidates: [
        { teamId: "t1", teamName: "FinTech Pros", aiScore: 92, judgeScore: 90, consistency: 0.95, riskScore: 0.05 },
        { teamId: "t2", teamName: "ComplianceBots", aiScore: 84, judgeScore: 82, consistency: 0.90, riskScore: 0.08 },
        { teamId: "t3", teamName: "ScriptKiddies", aiScore: 45, judgeScore: 50, consistency: 0.60, riskScore: 0.40 },
      ],
    });

    assert.strictEqual(res.finalists.length, 2);
    assert.strictEqual(res.nonFinalists.length, 1);
    assert.strictEqual(res.finalists[0].teamId, "t1");
  });

  // Summary
  console.log("\n=============================================");
  console.log(`E2E Results: ${passed} Passed, ${failed} Failed`);
  console.log("=============================================\n");

  if (failed > 0) process.exit(1);
  process.exit(0);
})().catch((err) => {
  console.error("Fatal test runner error:", err);
  process.exit(1);
});
