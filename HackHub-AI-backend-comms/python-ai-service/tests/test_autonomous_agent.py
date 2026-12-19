import os
import pytest
from fastapi.testclient import TestClient
from app.main import app
from app.schemas.autonomous_eval import (
    AutonomousEvaluationRequest,
    FindingSeverity,
    RequirementVerificationStatus,
    JobStatus
)
from app.services.autonomous_agent.problem_decomposer import problem_decomposer
from app.services.autonomous_agent.repo_inspector import repo_inspector
from app.services.autonomous_agent.sandbox_runner import sandbox_runner, RESTRICTED_ENV_VARS
from app.services.autonomous_agent.algorithm_model_validator import algorithm_model_validator
from app.services.autonomous_agent.orchestrator import autonomous_orchestrator

client = TestClient(app)

# ── 1. Problem Decomposer Tests ──

@pytest.mark.asyncio
async def test_problem_decomposer_sih_26143():
    """Verifies that ProblemDecomposer decomposes SIH 26143 problem into atomic requirements."""
    title = "Satellite Oil Spill Detection and AIS Vessel Attribution"
    desc = "Leverage satellite SAR imagery to detect oil spills at sea, compute drift reconstruction, and correlate with historical AIS data."
    reqs = await problem_decomposer.decompose_problem(title, desc, "satellite")
    
    assert len(reqs) >= 4
    req_ids = [r["id"] for r in reqs]
    assert any("satellite" in r or "detection" in r for r in req_ids)
    assert any("drift" in r for r in req_ids)
    assert any("ais" in r for r in req_ids)
    for r in reqs:
        assert "description" in r
        assert "verificationMethod" in r

@pytest.mark.asyncio
async def test_problem_decomposer_health_and_fintech():
    """Verifies problem decomposition for Healthcare and FinTech domains."""
    health_reqs = await problem_decomposer.decompose_problem("Cancer Risk Detection", "Clinical patient scan analysis", "healthcare")
    assert len(health_reqs) >= 3
    assert any("diagnostic" in r["id"] or "data" in r["id"] for r in health_reqs)

    fintech_reqs = await problem_decomposer.decompose_problem("Payment Fraud Shield", "Analyze banking transactions and fraud rules", "fintech")
    assert len(fintech_reqs) >= 3
    assert any("transaction" in r["id"] or "anomaly" in r["id"] or "security" in r["id"] for r in fintech_reqs)


# ── 2. Repo Inspector Tests ──

def test_repo_inspector_mock_and_placeholder_detection():
    """Verifies that RepoInspector detects placeholders, mock outputs, and disconnected endpoints."""
    files = [
        {"path": "src/api.py", "content": "def predict_spill():\n    return {'accuracy': 0.98, 'detected': True}\n"},
        {"path": "src/unfinished.py", "content": "def process():\n    raise NotImplementedError()\n"},
        {"path": "src/routes.py", "content": "app.get('/api/v1/unused-telemetry', handler)"},
        {"path": "tests/test_api.py", "content": "def test_x(): assert True\n"}
    ]
    res = repo_inspector.inspect(files)
    
    assert len(res.hardcoded_mock_responses) >= 1
    assert any(h["file"] == "src/api.py" for h in res.hardcoded_mock_responses)
    assert len(res.placeholders_found) >= 1
    assert any(p["file"] == "src/unfinished.py" for p in res.placeholders_found)
    assert "tests/test_api.py" in res.test_files
    assert "/api/v1/unused-telemetry" in res.api_endpoints_declared
    assert "python" in res.languages_detected


# ── 3. Sandbox Runner Security & Execution Tests ──

def _run_host_fixture_verification(files, test_files, frameworks):
    prev_strict = os.environ.get("HACKHUB_STRICT_CONTAINER_REQUIRED")
    prev_host = os.environ.get("HACKHUB_ALLOW_HOST_SANDBOX")
    os.environ["HACKHUB_STRICT_CONTAINER_REQUIRED"] = "false"
    os.environ["HACKHUB_ALLOW_HOST_SANDBOX"] = "true"
    try:
        return sandbox_runner.execute_verification(files, test_files, frameworks)
    finally:
        if prev_strict is None:
            os.environ.pop("HACKHUB_STRICT_CONTAINER_REQUIRED", None)
        else:
            os.environ["HACKHUB_STRICT_CONTAINER_REQUIRED"] = prev_strict
        if prev_host is None:
            os.environ.pop("HACKHUB_ALLOW_HOST_SANDBOX", None)
        else:
            os.environ["HACKHUB_ALLOW_HOST_SANDBOX"] = prev_host

def test_sandbox_runner_safe_execution_passing():
    """Verifies that SandboxRunner runs tests and captures exit codes and assertions."""
    files = [
        {"path": "test_sample.py", "content": "def test_addition():\n    assert 2 + 2 == 4\n"}
    ]
    report = _run_host_fixture_verification(files, ["test_sample.py"], ["pytest"])
    
    assert report.overallStatus == "PASSED"
    assert report.testsPassed >= 1
    assert report.testsFailed == 0
    assert len(report.commandsExecuted) == 1
    assert report.commandsExecuted[0].exitCode == 0

def test_sandbox_runner_failing_tests():
    """Verifies that SandboxRunner faithfully reports failing test assertions without fabricating success."""
    files = [
        {"path": "test_fail.py", "content": "def test_broken():\n    assert 1 == 2, 'Deliberate test failure'\n"}
    ]
    report = _run_host_fixture_verification(files, ["test_fail.py"], ["pytest"])
    
    assert report.overallStatus == "FAILED"
    assert report.testsFailed >= 1
    assert report.commandsExecuted[0].exitCode != 0
    assert "Deliberate test failure" in (report.commandsExecuted[0].stdoutSnippet + report.commandsExecuted[0].stderrSnippet)

def test_sandbox_runner_path_traversal_prevention():
    """Verifies that directory traversal paths (e.g. ../evil.py) are safely blocked."""
    files = [
        {"path": "../../escape.py", "content": "print('escaped!')"},
        {"path": "/etc/shadow_fake", "content": "root:xxx"},
        {"path": "tests/test_safe.py", "content": "def test_ok(): assert True"}
    ]
    report = _run_host_fixture_verification(files, ["tests/test_safe.py"], ["pytest"])
    assert report.overallStatus == "PASSED"
    assert report.testsPassed >= 1

def test_sandbox_runner_environment_sanitization():
    """Verifies that evaluator secrets are redacted and never leaked to untrusted code."""
    os.environ["RAZORPAY_KEY_SECRET"] = "secret_razorpay_evaluator_token_xyz"
    try:
        files = [
            {"path": "test_env.py", "content": "import os\ndef test_env_leak():\n    assert os.environ.get('RAZORPAY_KEY_SECRET') is None, 'Evaluator secret leaked!'\n"}
        ]
        report = _run_host_fixture_verification(files, ["test_env.py"], ["pytest"])
        assert report.overallStatus == "PASSED"
        assert report.testsPassed >= 1
        for cmd in report.commandsExecuted:
            assert "secret_razorpay_evaluator_token_xyz" not in cmd.stdoutSnippet
            assert "secret_razorpay_evaluator_token_xyz" not in cmd.stderrSnippet
    finally:
        os.environ.pop("RAZORPAY_KEY_SECRET", None)


# ── 4. Algorithm & Model Validation Tests ──

def test_algorithm_model_validator_independent_accuracy():
    """Verifies independent accuracy calculation when ground truth evaluation set is supplied."""
    repo_res = repo_inspector.inspect([
        {"path": "model.pt", "content": "FAKE_BINARY_WEIGHTS"},
        {"path": "inference.py", "content": "import torch\ndef predict(x): return 1"}
    ])
    
    # 4 samples: 2 TP, 1 TN, 1 FP -> 3/4 = 75% accuracy
    ground_truth = [
        {"ground_truth": 1, "prediction": 1},
        {"ground_truth": 1, "prediction": 1},
        {"ground_truth": 0, "prediction": 0},
        {"ground_truth": 0, "prediction": 1}
    ]
    
    report = algorithm_model_validator.validate(repo_res, "ML Model with 99% accuracy", [], ground_truth)
    assert len(report.modelsInspected) >= 1
    assert report.modelsInspected[0].verifiedAccuracy == 75.0
    assert report.independentMetricsSummary["samples_evaluated"] == 4
    assert report.independentMetricsSummary["precision"] == round(2 / (2 + 1), 3)

def test_algorithm_model_validator_without_ground_truth():
    """Verifies that when ground truth is absent, accuracy is NOT fabricated."""
    repo_res = repo_inspector.inspect([
        {"path": "model.onnx", "content": "FAKE_ONNX_MODEL"},
        {"path": "run.py", "content": "import onnxruntime"}
    ])
    report = algorithm_model_validator.validate(repo_res, "Claims 99.4% accuracy in README", [], ground_truth_set=None)
    assert len(report.modelsInspected) >= 1
    assert report.modelsInspected[0].verifiedAccuracy is None
    assert report.independentMetricsSummary == {}
    assert any("accuracy could NOT be independently verified" in lim for lim in report.limitations)

def test_algorithm_model_validator_flags_mock():
    """Verifies that hardcoded mock outputs flag isMockOrHardcoded = True."""
    repo_res = repo_inspector.inspect([
        {"path": "spill_detector.py", "content": "def run(): return {'accuracy': 0.99, 'detected': True}"}
    ])
    report = algorithm_model_validator.validate(repo_res, "Model claims", [])
    assert len(report.modelsInspected) >= 1
    assert report.modelsInspected[0].isMockOrHardcoded is True
    assert "Hardcoded dictionary returned" in str(report.modelsInspected[0].mockEvidence)


# ── 5. Autonomous Orchestrator End-to-End Tests ──

@pytest.mark.asyncio
async def test_autonomous_orchestrator_working_submission(monkeypatch):
    """Verifies complete autonomous evaluation workflow produces structured evidence report."""
    monkeypatch.setenv("HACKHUB_STRICT_CONTAINER_REQUIRED", "false")
    monkeypatch.setenv("HACKHUB_ALLOW_HOST_SANDBOX", "true")
    req = AutonomousEvaluationRequest(
        hackathonId="hack-101",
        roundId="round-101",
        teamId="team-202",
        targetCommitSha="c0ffee123456",
        submission={
            "title": "OceanWatch AI",
            "description": "Satellite oil spill detection using CNN with AIS cross-referencing.",
            "githubLink": "https://github.com/team/oceanwatch",
            "files": [
                {"path": "drift.py", "content": "def calculate_drift(lat, lon, u, v, dt):\n    # Euler advection drift calculation\n    return (lat + v * dt, lon + u * dt)\n"},
                {"path": "ais_correlate.py", "content": "import math\ndef haversine(lat1, lon1, lat2, lon2):\n    return math.sqrt((lat2-lat1)**2 + (lon2-lon1)**2)\n"},
                {"path": "tests/test_drift.py", "content": "from drift import calculate_drift\ndef test_drift():\n    assert calculate_drift(10, 20, 1, 1, 2) == (12, 22)\n"}
            ]
        },
        problemStatement={
            "title": "Satellite Oil Spill Detection and AIS Vessel Attribution",
            "description": "Satellite imagery oil spill detection and attribution using drift and AIS.",
            "domain": "satellite"
        }
    )
    
    report = await autonomous_orchestrator.run_evaluation(req)
    
    assert report.status == JobStatus.COMPLETED
    assert report.evaluationTarget.commitSha == "c0ffee123456"
    assert report.evaluationTarget.sourceArchiveHash.startswith("sha256:")
    assert len(report.requirementsMatrix) >= 4
    assert len(report.criteriaScores) >= 4
    assert report.totalScore > 0
    assert report.buildAndExecution.testsPassed >= 1
    assert len(report.executiveSummary.verifiedCapabilities) >= 1

@pytest.mark.asyncio
async def test_autonomous_orchestrator_mock_project_handling():
    """Verifies that submissions with mock data generate findings and require manual review."""
    req = AutonomousEvaluationRequest(
        hackathonId="hack-mock",
        roundId="round-1",
        teamId="team-mock-99",
        targetCommitSha="mock123456",
        submission={
            "title": "Mock AI Project",
            "description": "Claims to solve problem",
            "files": [
                {"path": "main.py", "content": "def detect():\n    return {'accuracy': 0.99, 'result': True}\n"}
            ]
        },
        problemStatement={
            "title": "Fraud Detection",
            "description": "Detect financial fraud",
            "domain": "fintech"
        }
    )
    report = await autonomous_orchestrator.run_evaluation(req)
    assert report.status == JobStatus.COMPLETED
    assert any(f.severity in [FindingSeverity.HIGH, FindingSeverity.CRITICAL] for f in report.findings)
    assert report.recommendation in ["needs_manual_review", "eliminate"]

@pytest.mark.asyncio
async def test_autonomous_orchestrator_empty_submission():
    """Verifies that empty or minimal submissions do not crash and produce no fabricated scores."""
    req = AutonomousEvaluationRequest(
        hackathonId="hack-empty",
        roundId="round-1",
        teamId="team-empty-00",
        targetCommitSha="empty000",
        submission={
            "title": "Empty Submission",
            "files": []
        },
        problemStatement={
            "title": "Any Problem",
            "description": "Do something"
        }
    )
    report = await autonomous_orchestrator.run_evaluation(req)
    assert report.status == JobStatus.COMPLETED
    assert report.buildAndExecution.overallStatus == "NO_TESTS_FOUND"
    assert report.buildAndExecution.testsPassed == 0
    assert report.recommendation in ["eliminate", "needs_manual_review"]


# ── 6. FastAPI Router HTTP Endpoints Tests ──

def test_api_route_verify_fixtures(monkeypatch):
    """Tests the /api/v1/autonomous-eval/verify-fixtures endpoint."""
    from app.core.config import settings
    monkeypatch.setattr(settings, "SERVICE_API_KEY", "test-auto-agent-key")
    response = client.post("/api/v1/autonomous-eval/verify-fixtures", headers={"X-API-Key": "test-auto-agent-key"})
    assert response.status_code == 200
    data = response.json()
    assert data["success"] is True
    assert "working_project" in data["results"]
    assert "mock_detection_project" in data["results"]
    assert "ground_truth_evaluation" in data["results"]

def test_api_route_run_evaluation(monkeypatch):
    """Tests the /api/v1/autonomous-eval/run endpoint with a valid payload."""
    from app.core.config import settings
    monkeypatch.setattr(settings, "SERVICE_API_KEY", "test-auto-agent-key")
    payload = {
        "hackathonId": "hack-live-test",
        "roundId": "round-1",
        "teamId": "team-live-01",
        "targetCommitSha": "abc999",
        "submission": {
            "title": "API Live Test",
            "description": "Live endpoint test payload",
            "files": [
                {"path": "index.js", "content": "console.log('hello world');"}
            ]
        },
        "problemStatement": {
            "title": "General Task",
            "description": "General task requirements"
        }
    }
    response = client.post("/api/v1/autonomous-eval/run", json=payload, headers={"X-API-Key": "test-auto-agent-key"})
    assert response.status_code == 200
    data = response.json()
    assert data["jobId"].startswith("job-team-live-01-")
    assert data["status"] == "COMPLETED"
    assert data["evaluationTarget"]["commitSha"] == "abc999"
    assert "requirementsMatrix" in data
    assert "criteriaScores" in data
