"""
Phase 6 security, contract, and resilience regression tests for HackHub Python AI Service.
"""
import base64
import zlib
import pytest
from unittest.mock import AsyncMock
from fastapi.testclient import TestClient

from app.main import app
from app.core.config import settings
from app.services.autonomous_agent.sandbox_runner import SandboxRunner
from app.schemas.code_execution import CodeExecutionAnalysisRequest
from app.services.round2_evaluation_service import Round2EvaluationService, _clamp
from app.schemas.round2_eval import Round2EvaluationRequest
from app.services.llm_provider import LLMProvider
from app.services.idea_evaluation.submission_extractor import SubmissionExtractor, ExtractionResult
from app.api.routes.health import health_check

client = TestClient(app)


def test_sandbox_runner_fails_closed_by_default_and_in_production(monkeypatch):
    runner = SandboxRunner()
    monkeypatch.delenv("HACKHUB_STRICT_CONTAINER_REQUIRED", raising=False)
    monkeypatch.delenv("HACKHUB_ALLOW_HOST_SANDBOX", raising=False)
    monkeypatch.setattr(runner, "is_container_runtime_available", lambda: False)

    files = [{"path": "test_x.py", "content": "def test_ok(): assert True\n"}]
    report = runner.execute_verification(files, ["test_x.py"], ["pytest"])
    assert report.overallStatus == "BLOCKED_CONTAINER_RUNTIME"

    monkeypatch.setenv("ENVIRONMENT", "production")
    monkeypatch.setenv("HACKHUB_STRICT_CONTAINER_REQUIRED", "false")
    monkeypatch.setenv("HACKHUB_ALLOW_HOST_SANDBOX", "true")
    prod_report = runner.execute_verification(files, ["test_x.py"], ["pytest"])
    assert prod_report.overallStatus == "BLOCKED_CONTAINER_RUNTIME"


def test_sandbox_runner_host_allowlist_and_secret_scrubbing(monkeypatch):
    runner = SandboxRunner()
    monkeypatch.delenv("ENVIRONMENT", raising=False)
    monkeypatch.delenv("NODE_ENV", raising=False)
    monkeypatch.delenv("RENDER", raising=False)
    monkeypatch.setenv("HACKHUB_STRICT_CONTAINER_REQUIRED", "false")
    monkeypatch.setenv("HACKHUB_ALLOW_HOST_SANDBOX", "true")
    monkeypatch.setenv("SERVICE_API_KEY", "svc_secret_do_not_leak_999")
    monkeypatch.setenv("GROK_API_KEY", "xai_secret_do_not_leak_888")
    monkeypatch.setenv("CUSTOM_INTERNAL_TOKEN", "custom_secret_token_777")
    monkeypatch.setattr(runner, "is_container_runtime_available", lambda: False)

    files = [
        {
            "path": "test_allowlist.py",
            "content": (
                "import os\n"
                "def test_no_secrets():\n"
                "    assert os.environ.get('SERVICE_API_KEY') is None\n"
                "    assert os.environ.get('GROK_API_KEY') is None\n"
                "    assert os.environ.get('CUSTOM_INTERNAL_TOKEN') is None\n"
            ),
        }
    ]
    report = runner.execute_verification(files, ["test_allowlist.py"], ["pytest"])
    assert report.overallStatus == "PASSED"
    scrubbed = runner._sanitize_logs("leak svc_secret_do_not_leak_999 xai_secret_do_not_leak_888 custom_secret_token_777")
    assert "svc_secret_do_not_leak_999" not in scrubbed
    assert "xai_secret_do_not_leak_888" not in scrubbed
    assert "custom_secret_token_777" not in scrubbed


def test_ranking_accepts_null_scores_without_422(monkeypatch):
    monkeypatch.setattr(settings, "SERVICE_API_KEY", "phase6-test-secret")
    payload = {
        "hackathonId": "h1",
        "roundId": "r2",
        "finalistCount": 1,
        "candidates": [
            {
                "teamId": "t1",
                "teamName": "Evaluated Team",
                "overallScore": 84.5,
                "percentage": 84.5,
                "criteriaScores": [
                    {"criterion": "Build", "score": 8.5, "maxScore": 10}
                ],
            },
            {
                "teamId": "t2",
                "teamName": "Pending Team",
                "overallScore": None,
                "percentage": None,
                "criteriaScores": [
                    {"criterion": "Build", "score": None, "maxScore": 10}
                ],
            },
        ],
    }
    resp = client.post(
        "/api/v1/ranking/rank",
        json=payload,
        headers={"X-API-Key": "phase6-test-secret"},
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["finalists"][0]["teamId"] == "t1"
    assert body["nonFinalists"][0]["teamId"] == "t2"


def test_code_execution_schema_preserves_round2_fields():
    req = CodeExecutionAnalysisRequest(
        hackathon_id="h1",
        team_id="t1",
        submission_id="s1",
        project_title="App",
        project_description="Desc",
        setup_instructions="npm install && npm start",
        env_docs="PORT=3000",
        branch="main",
        commit_sha="deadbeef",
        execution_evidence={
            "installResult": {"success": True},
            "smokeTestResult": {"passed": 2},
        },
    )
    assert req.setup_instructions == "npm install && npm start"
    assert req.env_docs == "PORT=3000"
    assert req.branch == "main"
    assert req.commit_sha == "deadbeef"
    assert req.execution_evidence.installResult == {"success": True}
    assert req.execution_evidence.smokeTestResult == {"passed": 2}


@pytest.mark.asyncio
async def test_round2_eval_nan_clamp_zero_preservation_and_unavailable_shortcircuit():
    assert _clamp(float("nan"), 0.0, 100.0) == 0.0
    assert _clamp(float("inf"), 0.0, 100.0) == 0.0

    svc = Round2EvaluationService()
    unavail_req = Round2EvaluationRequest(
        hackathonId="h1",
        roundId="r2",
        teamId="t1",
        submissionId="s1",
        repoIntelligence={"totalFiles": 0},
        executionReport={"status": "ENVIRONMENT_UNAVAILABLE"},
    )
    res = await svc.evaluate(unavail_req)
    assert res.evaluationCompleteness == "insufficient_evidence"

    # Zero-preservation: 0.0 score stays 0.0 rather than coerced via `or 60.0`
    from app.schemas.round2_eval import AgentVerdictSummary
    monkeypatch_zero = svc._score_dynamic_rubric(
        [{"criterionKey": "problem_alignment", "name": "Problem Alignment", "maxScore": 20, "weight": 20, "requiresExecution": False}],
        {"alignment": 0.0, "execution": None, "testing": None, "quality": 0.0, "architecture": 0.0, "security": 0.0, "innovation": 0.0},
        {"executionUnavailable": True, "testsPassed": 0, "testsTotal": 0, "teamTestStatus": "none", "buildStatus": "none", "runtimeStatus": "none"},
        {"matchedDomainKeywords": []},
    )
    assert monkeypatch_zero[0][0].score == 0.0


@pytest.mark.asyncio
async def test_llm_provider_parses_fenced_json_handles_malformed_and_clears_last_error():
    provider = LLMProvider()
    parsed = provider._parse_json_dict("```json\n{\"ok\": true, \"score\": 8}\n```")
    assert parsed == {"ok": True, "score": 8}
    assert provider._parse_json_dict("[1, 2, 3]") is None

    provider.gemini_key = "g-key"
    provider.openai_key = "o-key"
    provider._call_gemini = AsyncMock(side_effect=RuntimeError("Gemini temporary down"))
    provider._call_openai = AsyncMock(return_value={"ok": True})
    out = await provider.generate_completion("sys", "usr", json_mode=True)
    assert out == {"ok": True}
    assert provider.last_provider == "openai"
    assert provider.last_error is None


def test_submission_extractor_bounds_large_flate_stream():
    extractor = SubmissionExtractor()
    bomb_bytes = zlib.compress(b"A" * (28 * 1024 * 1024))
    fake_pdf = b"%PDF-1.4\n1 0 obj\n<< /Filter /FlateDecode /Length 100 >>\nstream\n" + bomb_bytes + b"\nendstream\n"
    res = extractor._extract_pdf(
        {"pdf_bytes_b64": base64.b64encode(fake_pdf).decode("ascii")},
        ExtractionResult(),
    )
    assert res is not None


def test_health_recognizes_grok_and_xai_keys(monkeypatch):
    monkeypatch.setattr(settings, "GEMINI_API_KEY", None)
    monkeypatch.setattr(settings, "OPENAI_API_KEY", None)
    monkeypatch.setattr(settings, "GROQ_API_KEY", None)
    monkeypatch.setattr(settings, "GROK_API_KEY", "xai-test-key", raising=False)
    status = health_check()
    assert status["llm_configured"] is True
