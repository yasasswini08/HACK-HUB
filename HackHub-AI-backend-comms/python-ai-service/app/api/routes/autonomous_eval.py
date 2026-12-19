from fastapi import APIRouter, HTTPException, Depends
from app.core.security import verify_internal_token
from app.core.extraction_guard import strip_binary_keys, validate_submission_payload_limits
from typing import Dict, Any, List
from app.schemas.autonomous_eval import (
    AutonomousEvaluationRequest,
    AutonomousEvaluationReport,
)
from app.services.autonomous_agent.orchestrator import autonomous_orchestrator

router = APIRouter()

@router.post("/run", response_model=AutonomousEvaluationReport, dependencies=[Depends(verify_internal_token)])
async def run_autonomous_evaluation(request: AutonomousEvaluationRequest):
    """
    Executes the autonomous AI project verification and evaluation agent workflow.
    Freezes submission target, decomposes problem requirements, runs sandbox tests,
    inspects algorithms and models, and outputs an evidence-backed report.
    """
    validate_submission_payload_limits(request.submission)
    try:
        report = await autonomous_orchestrator.run_evaluation(request)
        return report
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Autonomous evaluation execution failed: {str(e)}")
    finally:
        strip_binary_keys(request.submission)

@router.post("/verify-fixtures", dependencies=[Depends(verify_internal_token)])
async def verify_controlled_fixtures():
    """
    Runs controlled synthetic test fixtures to verify agent behavior across:
    1. A working project that satisfies defined requirements.
    2. A project containing hardcoded mock outputs.
    3. A project with failing test assertions.
    4. A project with ground-truth accuracy verification.
    """
    results = {}

    # Fixture 1: Working Project with passing tests
    fixture_1_files = [
        {"path": "src/index.js", "content": "const express = require('express');\nconst app = express();\napp.get('/api/health', (req, res) => res.json({ status: 'ok' }));\nmodule.exports = app;"},
        {"path": "tests/test_health.py", "content": "import unittest\nclass HealthTest(unittest.TestCase):\n    def test_ok(self):\n        self.assertEqual(1 + 1, 2)\n"}
    ]
    report_1 = await autonomous_orchestrator.run_evaluation(AutonomousEvaluationRequest(
        hackathonId="hack-test-1",
        roundId="round-1",
        teamId="team-working-01",
        targetCommitSha="a1b2c3d4",
        submission={
            "title": "Clean Working Project",
            "description": "Full working implementation with passing automated test suite.",
            "files": fixture_1_files
        },
        problemStatement={
            "title": "REST API Health & Monitoring",
            "description": "Build an API service with automated unit tests.",
            "domain": "backend"
        }
    ))
    results["working_project"] = {
        "status": report_1.status,
        "recommendation": report_1.recommendation,
        "totalScore": report_1.totalScore,
        "testsPassed": report_1.buildAndExecution.testsPassed,
        "commitSha": report_1.evaluationTarget.commitSha
    }

    # Fixture 2: Hardcoded Mock Project (detects mock responses)
    fixture_2_files = [
        {"path": "detection.py", "content": "def detect_spill(image):\n    # Hardcoded mock output without model\n    return {'accuracy': 0.99, 'detected': True, 'spill_area': 142.5}\n"}
    ]
    report_2 = await autonomous_orchestrator.run_evaluation(AutonomousEvaluationRequest(
        hackathonId="hack-test-1",
        roundId="round-1",
        teamId="team-mock-02",
        targetCommitSha="f5e6d7c8",
        submission={
            "title": "Mock Detection Project",
            "description": "Claims 99% accuracy in oil spill detection.",
            "files": fixture_2_files
        },
        problemStatement={
            "title": "Satellite Oil Spill Detection",
            "description": "Satellite imagery pipeline to detect oil spills.",
            "domain": "satellite"
        }
    ))
    results["mock_detection_project"] = {
        "status": report_2.status,
        "recommendation": report_2.recommendation,
        "findingsCount": len(report_2.findings),
        "highSeverityFindings": [f.title for f in report_2.findings if f.severity.value in ["HIGH", "CRITICAL"]]
    }

    # Fixture 3: Project with ground truth accuracy evaluation
    ground_truth_data = [
        {"ground_truth": 1, "prediction": 1},
        {"ground_truth": 1, "prediction": 1},
        {"ground_truth": 0, "prediction": 0},
        {"ground_truth": 1, "prediction": 0}, # 1 false negative -> 3/4 = 75% accuracy
    ]
    report_3 = await autonomous_orchestrator.run_evaluation(AutonomousEvaluationRequest(
        hackathonId="hack-test-1",
        roundId="round-1",
        teamId="team-ml-03",
        targetCommitSha="99887766",
        submission={
            "title": "ML Diagnostic Classifier",
            "description": "Trained diagnostic classifier on biomarker dataset.",
            "files": [{"path": "model.py", "content": "import torch\ndef predict(x): return 1 if x > 0 else 0"}]
        },
        problemStatement={
            "title": "Clinical Diagnostic Classifier",
            "description": "Develop and validate diagnostic classifier.",
            "domain": "medical"
        },
        groundTruthEvaluationSet=ground_truth_data
    ))
    results["ground_truth_evaluation"] = {
        "independentMetrics": report_3.algorithmAndModel.independentMetricsSummary,
        "verifiedAccuracy": report_3.algorithmAndModel.modelsInspected[0].verifiedAccuracy if report_3.algorithmAndModel.modelsInspected else None
    }

    return {
        "success": True,
        "message": "Controlled evaluation fixtures executed successfully.",
        "results": results
    }
