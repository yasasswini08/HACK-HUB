import asyncio
from unittest.mock import AsyncMock, patch

from app.schemas.round2_eval import Round2EvaluationRequest
from app.services.round2_evaluation_service import round2_evaluation_service, _extract_problem_requirements
from app.services.agents.model_code_agent import ModelCodeAgent


def _make_req(**overrides):
    base = {
        "hackathonId": "h1",
        "roundId": "r2",
        "roundNumber": 2,
        "teamId": "t1",
        "submissionId": "s1",
        "projectTitle": "Triage Helper",
        "projectDescription": "Patient triage and scheduling platform.",
        "githubLink": "https://github.com/org/triage-helper",
        "branch": "main",
        "commitSha": "abc1234567890",
        "problemStatement": {
            "title": "Rural Clinic Triage",
            "description": "Manage clinic patient queues offline.",
            "objectives": ["Offline queue sync"],
            "functionalRequirements": ["Patient intake endpoint", "Priority triage queue"],
            "acceptanceCriteria": ["Returns HTTP 200 on health check"],
        },
        "repoIntelligence": {
            "totalFiles": 4,
            "languages": {"Python": 100},
            "manifests": ["requirements.txt", "README.md"],
            "routeFiles": ["routes/triage.py"],
            "modelFiles": ["models/patient.py"],
            "components": ["backend"],
        },
        "files": [
            {"path": "routes/triage.py", "content": "def intake_patient(patient_queue, priority_triage): return {'ok': True}"},
            {"path": "models/patient.py", "content": "class ClinicPatient: offline_queue = []\n# flask-backend task-manager risk-score mask-id disk-cache"},
            {"path": "requirements.txt", "content": "fastapi\nuvicorn\n"},
            {"path": "ml.py", "content": "model.eval()\n"},
        ],
        "executionReport": {
            "status": "COMPLETED",
            "gitProvenance": {"commitSha": "abc1234567890", "branch": "main"},
            "installResult": {"status": "passed", "exitCode": 0},
            "buildResult": {"status": "passed", "exitCode": 0},
            "runtimeResult": {"status": "healthy", "healthCheckStatus": "passed", "port": 8080},
            "testResult": {"status": "no_tests_found", "totalTests": 0, "passedTests": 0, "failedTests": 0},
            "smokeTestResult": {"status": "passed", "passed": 2, "total": 2},
            "evidence": {"limitations": []},
        },
    }
    base.update(overrides)
    return Round2EvaluationRequest(**base)


def test_extract_problem_requirements_reads_all_fields():
    reqs = _extract_problem_requirements({
        "objectives": ["Obj A"],
        "functionalRequirements": ["Func B"],
        "acceptanceCriteria": ["Accept C"],
        "constraints": "Constraint D",
        "expectedOutcome": "Outcome E",
    })
    assert "Obj A" in reqs
    assert "Func B" in reqs
    assert "Accept C" in reqs
    assert "Constraint D" in reqs
    assert "Outcome E" in reqs


def test_round1_model_code_agent_no_false_positive_sk_hyphen():
    agent = ModelCodeAgent()

    class DummyRepo:
        hardcoded_mock_responses = []
        placeholders_found = []
        disconnected_endpoints = []
        mock_stubs = []
        hardcoded_values = []
        todo_items = []
        security_risks = []
        code_files_count = 3
        readme_present = True
        has_tests = False
        stubs_found = []

    safe_files = [
        {"path": "app.py", "content": "project = 'flask-backend task-manager risk-score mask-id disk-cache'\n"},
    ]
    findings_safe = agent._run_static_analysis(DummyRepo(), safe_files)
    assert not any(f.finding_type == "exposed_secret" for f in findings_safe)

    leaky_files = [
        {"path": "config.py", "content": 'TOKEN = "sk-proj-1234567890abcdefghijklmnop"\n'},
    ]
    findings_leaky = agent._run_static_analysis(DummyRepo(), leaky_files)
    assert any(f.finding_type == "exposed_secret" and f.severity == "critical" for f in findings_leaky)


def test_no_tests_found_smoke_probe_does_not_boost_testing_score():
    with patch("app.services.round2_evaluation_service.llm_provider.generate_completion", new=AsyncMock(side_effect=RuntimeError("LLM offline"))):
        res = asyncio.run(round2_evaluation_service.evaluate(_make_req()))

    assert res.analysisMode == "heuristic_fallback"
    testing_crit = next(c for c in res.criterionScores if c.criterionKey == "testing_reliability")
    # 20% of 10 max pts = 2.0 (NOT boosted to 3.5 by smoke probes!)
    assert testing_crit.score == 2.0
    # 13_mentorObservationsAndAttribution explicitly marks is_non_scoring=True
    assert res.sections["13_mentorObservationsAndAttribution"]["is_non_scoring"] is True
    # model.eval() must NOT trigger Unsafe Dynamic Code Execution
    sec_titles = [f["title"] for f in res.sections["10_securityFindings"]["findings"]]
    assert not any("eval/exec" in t.lower() for t in sec_titles)


def test_recommendation_blocks_advance_on_runtime_failure_or_critical_secret():
    req_crash = _make_req(executionReport={
        "status": "FAILED",
        "gitProvenance": {"commitSha": "abc1234", "branch": "main"},
        "installResult": {"status": "passed", "exitCode": 0},
        "buildResult": {"status": "passed", "exitCode": 0},
        "runtimeResult": {"status": "failed", "healthCheckStatus": "failed", "errors": ["crash"]},
        "testResult": {"status": "passed", "totalTests": 5, "passedTests": 5, "failedTests": 0},
        "evidence": {"limitations": []},
    })
    with patch("app.services.round2_evaluation_service.llm_provider.generate_completion", new=AsyncMock(return_value=None)):
        res_crash = asyncio.run(round2_evaluation_service.evaluate(req_crash))
    assert res_crash.recommendation != "advance"

    req_sec = _make_req(repoIntelligence={
        "totalFiles": 4,
        "languages": {"Python": 100},
        "manifests": ["requirements.txt"],
        "routeFiles": ["routes/triage.py"],
        "modelFiles": ["models/patient.py"],
        "components": ["backend"],
        "redactedSecretHits": [{"type": "aws_key", "file": "config.py"}],
    })
    with patch("app.services.round2_evaluation_service.llm_provider.generate_completion", new=AsyncMock(return_value=None)):
        res_sec = asyncio.run(round2_evaluation_service.evaluate(req_sec))
    assert res_sec.recommendation != "advance"
    assert res_sec.sections["10_securityFindings"]["riskLevel"] == "critical"


def test_insufficient_evidence_returns_none_score_and_full_14_sections():
    req_empty = _make_req(
        repoIntelligence={"totalFiles": 0},
        files=[],
        executionReport={"status": "FAILED", "failureReason": "clone failed"},
    )
    res = asyncio.run(round2_evaluation_service.evaluate(req_empty))
    assert res.totalScore is None
    assert res.normalizedScore100 is None
    assert res.evaluationCompleteness == "insufficient_evidence"
    assert res.sections["13_mentorObservationsAndAttribution"]["is_non_scoring"] is True
    assert "missingFeatures" in res.sections["14_rubricBreakdownAndRecommendations"]
    assert "evidenceReferences" in res.sections["14_rubricBreakdownAndRecommendations"]
    assert len(res.sections) == 14


def test_explicit_requires_execution_false_is_honored():
    req = _make_req(
        rubricCriteria=[
            {"criterionKey": "test_plan_docs", "name": "Test Plan Documentation", "maxScore": 100, "weight": 100, "requiresExecution": False}
        ],
        executionReport={
            "status": "UNSUPPORTED",
            "installResult": {"status": "environment_limitation", "environmentLimitation": "no toolchain"},
            "buildResult": {"status": "skipped"},
            "runtimeResult": {"status": "pending"},
            "testResult": {"status": "pending"},
            "evidence": {"limitations": ["no toolchain"]},
        },
    )
    with patch("app.services.round2_evaluation_service.llm_provider.generate_completion", new=AsyncMock(return_value=None)):
        res = asyncio.run(round2_evaluation_service.evaluate(req))
    assert res.criterionScores[0].verified is True
    assert res.criterionScores[0].evaluationBasis == "static_code_only"


def test_zero_verified_criteria_returns_none_scores_without_round_none_crash():
    req = _make_req(
        rubricCriteria=[
            {"criterionKey": "runtime_probe", "name": "Runtime Stability", "maxScore": 100, "weight": 100, "requiresExecution": True}
        ],
        executionReport={
            "status": "ENVIRONMENT_UNAVAILABLE",
            "installResult": {"status": "skipped"},
            "buildResult": {"status": "skipped"},
            "runtimeResult": {"status": "skipped"},
            "testResult": {"status": "skipped"},
            "evidence": {"limitations": ["Docker unavailable"]},
        },
    )
    with patch("app.services.round2_evaluation_service.llm_provider.generate_completion", new=AsyncMock(return_value=None)):
        res = asyncio.run(round2_evaluation_service.evaluate(req))
    assert res.totalScore is None
    assert res.normalizedScore100 is None
    assert res.verifiedCoveragePct == 0.0
