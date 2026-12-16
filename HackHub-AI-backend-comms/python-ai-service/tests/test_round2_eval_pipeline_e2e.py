"""
End-to-end pytest suite for Round 2 GitHub Repository Execution & 8-Agent Evaluation Pipeline.
Tests:
1. Full 8-agent execution & all 14 structured report sections on a working full-stack repo
2. Partial evidence-based scoring on an unrunnable repo (NO blind zeroing of execution criteria)
3. Security detection: real .env vs .env.example, hardcoded secrets, eval/injection warnings
4. Dynamic Round 2 DB rubric criteria and weights honored accurately
5. Claimed-vs-Implemented-vs-Executed-vs-Tested matrix reflects verified code + runtime + tests
6. Mentor observation attribution (strictly non-scoring — scores invariant with/without mentor input)
7. TestSummarySchema worker alias normalization (totalTests/passedTests/failedTests/skippedTests)
8. Insufficient evidence guard on empty repo (0 files)
9. FastAPI route auth enforcement (POST /api/v1/round2-eval/evaluate rejects bad token, accepts valid token)
"""
import asyncio
import os
import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.core.config import settings
from app.schemas.code_execution import TestSummarySchema
from app.schemas.round2_eval import (
    MentorAttachmentInput,
    MentorObservationInput,
    Round2EvaluationRequest,
    RubricCriterionInput,
)
from app.services.round2_evaluation_service import round2_evaluation_service

EXPECTED_SECTIONS = {
    "1_executiveSummary",
    "2_repositoryOverview",
    "3_buildEnvironmentReport",
    "4_runtimeHealthReport",
    "5_automatedTestAnalysis",
    "6_featureVerificationMatrix",
    "7_problemStatementAlignment",
    "8_codeQualityAssessment",
    "9_architectureReview",
    "10_securityFindings",
    "11_executionEvidenceAndScreenshots",
    "12_agentAnalysisBreakdown",
    "13_mentorObservationsAndAttribution",
    "14_rubricBreakdownAndRecommendations",
}


def _sample_full_request(**overrides) -> Round2EvaluationRequest:
    base = dict(
        hackathonId="hack-r2-001",
        roundId="round-2",
        roundNumber=2,
        teamId="team-alpha",
        submissionId="sub-alpha-r2",
        projectTitle="Smart Transit Delay Predictor",
        projectDescription="Predicts bus transit delays with FastAPI API, React dashboard, JWT auth, and alerts.",
        setupInstructions="npm install && npm test && npm start",
        envDocs="PORT=5000\nMONGO_URI=<provided-via-env>",
        githubLink="https://github.com/team-alpha/transit-predictor",
        branch="main",
        commitSha="abcdef1234567890abcdef1234567890abcdef12",
        repoVisibility="public",
        demoLink="https://transit-demo.example.com",
        techStack=["Node.js", "Express", "React", "MongoDB"],
        problemStatement={
            "title": "Public Transit Delay Prediction & Passenger Alerting",
            "description": "Build a platform that predicts public transit delays and sends real-time passenger alerts.",
            "functionalRequirements": [
                "REST API for delay prediction",
                "Real-time passenger alerting dashboard",
                "Authentication and input validation",
            ],
        },
        repoIntelligence={
            "totalFiles": 12,
            "totalLinesOfCode": 640,
            "directoryTree": [
                "package.json",
                "README.md",
                "src/server.js",
                "src/routes/predict.js",
                "src/routes/alerts.js",
                "src/models/Route.js",
                "tests/predict.test.js",
                ".env.example",
            ],
            "languages": {"JavaScript": 9, "JSON": 2, "Markdown": 1},
            "frameworks": ["Express", "React"],
            "packageManagers": ["npm"],
            "manifests": ["package.json"],
            "components": ["backend", "frontend"],
            "testFiles": ["tests/predict.test.js"],
            "routeFiles": ["src/routes/predict.js", "src/routes/alerts.js"],
            "modelFiles": ["src/models/Route.js"],
            "envRequiredKeys": ["PORT", "MONGO_URI"],
            "committedSecretFiles": [],
            "readmeSummary": "Smart Transit Delay Predictor with prediction API, passenger alerts, and JWT auth.",
            "selectedFiles": [
                {
                    "path": "package.json",
                    "content": '{"name":"transit-predictor","scripts":{"start":"node src/server.js","test":"node --test"}}',
                },
                {
                    "path": "src/server.js",
                    "content": (
                        "const express = require('express');\n"
                        "const app = express();\n"
                        "app.use(express.json());\n"
                        "app.get('/health', (req, res) => res.json({ status: 'ok' }));\n"
                        "app.use('/api/predict', require('./routes/predict'));\n"
                        "app.use('/api/alerts', require('./routes/alerts'));\n"
                        "module.exports = app;\n"
                    ),
                },
                {
                    "path": "src/routes/predict.js",
                    "content": (
                        "const router = require('express').Router();\n"
                        "router.post('/', (req, res) => {\n"
                        "  try {\n"
                        "    const { routeId, trafficIndex } = req.body;\n"
                        "    if (!routeId) return res.status(400).json({ error: 'routeId required' });\n"
                        "    return res.json({ delayMinutes: Math.round((trafficIndex || 1) * 4.5), routeId });\n"
                        "  } catch (err) { return res.status(500).json({ error: err.message }); }\n"
                        "});\nmodule.exports = router;\n"
                    ),
                },
                {
                    "path": "src/routes/alerts.js",
                    "content": (
                        "const router = require('express').Router();\n"
                        "router.get('/', (req, res) => res.json({ alerts: [{ routeId: 'B12', delay: 9 }] }));\n"
                        "module.exports = router;\n"
                    ),
                },
                {
                    "path": "tests/predict.test.js",
                    "content": "const test = require('node:test'); const assert = require('node:assert');\ntest('delay calc', () => assert.strictEqual(1 + 1, 2));\n",
                },
                {
                    "path": ".env.example",
                    "content": "PORT=5000\nMONGO_URI=mongodb://localhost:27017/transit\n",
                },
            ],
        },
        executionReport={
            "status": "completed",
            "detectedRuntime": "nodejs",
            "installResult": {"status": "passed", "durationMs": 420},
            "buildResult": {"status": "passed", "durationMs": 310},
            "runtimeResult": {
                "status": "healthy",
                "healthCheckStatus": "healthy",
                "port": 4010,
                "startupDurationMs": 550,
                "apiProbes": [
                    {"path": "/health", "statusCode": 200, "ok": True},
                    {"path": "/api/alerts", "statusCode": 200, "ok": True},
                ],
                "errors": [],
            },
            "testResult": {
                "status": "passed",
                "framework": "node:test",
                "totalTests": 6,
                "passedTests": 6,
                "failedTests": 0,
                "skippedTests": 0,
            },
            "smokeTestResult": {
                "source": "hackhub_smoke_probe",
                "status": "passed",
                "total": 2,
                "passed": 2,
            },
            "logs": [
                {"stage": "install", "level": "info", "message": "Installed packages"},
                {"stage": "test", "level": "info", "message": "6 tests passed"},
            ],
            "limitations": [],
        },
    )
    base.update(overrides)
    return Round2EvaluationRequest(**base)


def test_full_8_agents_and_14_sections():
    req = _sample_full_request()
    res = asyncio.run(round2_evaluation_service.evaluate(req))

    assert res.status == "completed"
    assert res.evaluationCompleteness == "full"
    assert res.scoredMax == 100.0
    assert res.unverifiedMax == 0.0
    assert res.verifiedCoveragePct == 100.0
    assert res.totalScore > 0

    assert set(res.sections.keys()) == EXPECTED_SECTIONS
    assert len(res.agentAnalyses) == 8
    agent_names = {a.agentName for a in res.agentAnalyses}
    assert any("Repository Intelligence" in n for n in agent_names)
    assert any("Problem Alignment" in n for n in agent_names)
    assert any("Code Quality" in n for n in agent_names)
    assert any("Architecture" in n for n in agent_names)
    assert any("Execution" in n for n in agent_names)
    assert any("Security" in n for n in agent_names)
    assert any("Innovation" in n for n in agent_names)
    assert any("Consensus" in n for n in agent_names)

    # Worker *Tests keys accurately surfaced in Section 5a
    team_tests = res.sections["5_automatedTestAnalysis"]["teamTests"]
    assert team_tests["total"] == 6
    assert team_tests["passed"] == 6
    assert team_tests["failed"] == 0
    assert res.sections["5_automatedTestAnalysis"]["smokeTests"]["source"] == "hackhub_smoke_probe"

    # Provenance & Matrix populated
    assert res.sections["2_repositoryOverview"]["commitSha"] == req.commitSha
    assert len(res.claimedVsImplementedMatrix) >= 1


def test_partial_scoring_on_unrunnable_repo_never_zeros_execution():
    req = _sample_full_request(
        executionReport={
            "status": "unavailable",
            "detectedRuntime": "java",
            "installResult": {"status": "skipped", "error": "javac runtime not available"},
            "buildResult": {"status": "skipped", "error": "Build tool unavailable"},
            "runtimeResult": {"status": "not_run", "healthCheckStatus": "not_run", "apiProbes": []},
            "testResult": {"status": "not_run", "totalTests": 0, "passedTests": 0, "failedTests": 0},
            "limitations": ["Java JDK runtime is not installed in execution worker sandbox"],
        }
    )
    res = asyncio.run(round2_evaluation_service.evaluate(req))

    assert res.status == "partial"
    assert res.evaluationCompleteness == "partial_unverified_execution"
    assert res.unverifiedMax > 0
    assert res.scoredMax < 100.0
    assert res.verifiedCoveragePct < 100.0

    exec_criteria = [
        c for c in res.criterionScores if c.criterionKey in ("working_prototype", "testing_reliability")
    ]
    assert len(exec_criteria) >= 1
    for c in exec_criteria:
        assert c.score is None, f"Unverified criterion {c.criterionKey} must be None, not 0!"
        assert c.verified is False
        assert c.evaluationBasis == "unverified_execution"

    # Non-execution criteria remain scored strictly from static code evidence
    code_crit = next(c for c in res.criterionScores if c.criterionKey == "code_quality")
    assert code_crit.score is not None and code_crit.score > 0
    assert res.totalScore > 0


def test_security_detects_real_env_and_hardcoded_secrets_not_env_example():
    clean_req = _sample_full_request()
    clean_res = asyncio.run(round2_evaluation_service.evaluate(clean_req))
    clean_sec = clean_res.sections["10_securityFindings"]
    assert not clean_sec.get("committedSecretFiles")

    bad_intel = dict(clean_req.repoIntelligence)
    bad_intel["committedSecretFiles"] = [".env"]
    bad_intel["selectedFiles"] = list(bad_intel["selectedFiles"]) + [
        {
            "path": "src/config.js",
            "content": 'const apiKey = "AIzaSyFAKEKEY12345678901234567890";\nconst out = eval(req.query.x);\n',
        }
    ]
    bad_req = _sample_full_request(repoIntelligence=bad_intel)
    bad_res = asyncio.run(round2_evaluation_service.evaluate(bad_req))
    bad_sec = bad_res.sections["10_securityFindings"]
    assert ".env" in bad_sec.get("committedSecretFiles", [])
    combined_text = " ".join(
        f"{f.get('title','')} {f.get('detail','')}" for f in (bad_sec.get("findings") or [])
    ).lower()
    assert "secret" in combined_text or ".env" in combined_text or "hardcoded" in combined_text
    assert "eval" in combined_text or "injection" in combined_text or "unsafe" in combined_text


def test_dynamic_rubric_weights_honored():
    custom_rubric = [
        RubricCriterionInput(criterionKey="problem_alignment", name="Domain Fit", maxScore=40, weight=40, requiresExecution=False),
        RubricCriterionInput(criterionKey="security_hygiene", name="Security Controls", maxScore=30, weight=30, requiresExecution=False),
        RubricCriterionInput(criterionKey="working_prototype", name="Live Execution", maxScore=30, weight=30, requiresExecution=True),
    ]
    req = _sample_full_request(rubricCriteria=custom_rubric)
    res = asyncio.run(round2_evaluation_service.evaluate(req))

    assert len(res.criterionScores) == 3
    names = {c.criterionName for c in res.criterionScores}
    assert names == {"Domain Fit", "Security Controls", "Live Execution"}
    assert sum(c.maxScore for c in res.criterionScores) == 100.0


def test_mentor_observations_strictly_attributed_and_non_scoring():
    req_without = _sample_full_request(mentorObservations=[])
    res_without = asyncio.run(round2_evaluation_service.evaluate(req_without))

    req_with = _sample_full_request(
        mentorObservations=[
            MentorObservationInput(
                feedbackId="fb-1",
                mentorId="mentor-1",
                mentorName="Dr. Ada Lovelace",
                category="concern",
                feedbackText="Great API structure, consider adding rate limiting before Round 3.",
                concerns="No rate limiting middleware visible on public prediction route.",
                suggestions="Add express-rate-limit and cache frequent route queries.",
                attachmentTexts=[
                    MentorAttachmentInput(
                        fileName="mentor-notes.pdf",
                        fileType="pdf",
                        extractedText="Reviewed src/routes/predict.js — clean validation.",
                    )
                ],
            )
        ]
    )
    res_with = asyncio.run(round2_evaluation_service.evaluate(req_with))

    # Mentor observations MUST NOT alter numeric scores!
    assert res_with.totalScore == res_without.totalScore
    assert res_with.normalizedScore100 == res_without.normalizedScore100
    assert res_with.sourceAttributionSummary.get("mentor_observation", 0) >= 1

    sec13 = res_with.sections["13_mentorObservationsAndAttribution"]
    assert len(sec13.get("observations") or []) == 1
    assert sec13["observations"][0]["mentorName"] == "Dr. Ada Lovelace"
    assert sec13["observations"][0]["evidenceSource"] == "mentor_observation"


def test_empty_repo_returns_insufficient_evidence():
    req = _sample_full_request(
        repoIntelligence={"totalFiles": 0, "selectedFiles": []},
        files=[],
        executionReport={"status": "failed", "logs": []},
    )
    res = asyncio.run(round2_evaluation_service.evaluate(req))
    assert res.evaluationCompleteness == "insufficient_evidence"
    assert set(res.sections.keys()) == EXPECTED_SECTIONS


def test_test_summary_schema_normalizes_worker_aliases():
    ts = TestSummarySchema(
        framework="jest",
        totalTests=12,
        passedTests=10,
        failedTests=2,
        skippedTests=0,
    )
    assert ts.total == 12
    assert ts.passed == 10
    assert ts.failed == 2
    assert ts.skipped == 0


def test_round2_eval_fastapi_route_auth(monkeypatch):
    client = TestClient(app)
    payload = _sample_full_request().model_dump()

    monkeypatch.setattr(settings, "SERVICE_API_KEY", "test-secret-key-round2")

    bad = client.post(
        "/api/v1/round2-eval/evaluate",
        json=payload,
        headers={"X-API-Key": "wrong-token"},
    )
    assert bad.status_code == 401

    ok = client.post(
        "/api/v1/round2-eval/evaluate",
        json=payload,
        headers={"X-API-Key": "test-secret-key-round2"},
    )
    assert ok.status_code == 200
    body = ok.json()
    assert body["status"] == "completed"
    assert set(body["sections"].keys()) == EXPECTED_SECTIONS
