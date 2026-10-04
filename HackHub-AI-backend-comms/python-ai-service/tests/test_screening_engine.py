import pytest
from app.schemas.screening import ScreeningRequest, SubmissionPayload, SubmissionFile, ValidationMode
from app.schemas.problem import SuggestedCriterion, RequirementCategory
from app.schemas.evidence import EvidenceType
from app.services.screening_engine import screening_engine

@pytest.mark.asyncio
async def test_fail_fast_validation_mode():
    criteria = [
        SuggestedCriterion(
            key="api_routes",
            name="Backend API Implementation",
            description="Must implement HTTP API routes",
            category=RequirementCategory.TECHNICAL,
            weight=40,
            maxScore=40,
            passingScore=25,
            mandatory=True,
            evidenceExpected="HTTP route handlers"
        ),
        SuggestedCriterion(
            key="automated_tests",
            name="Automated Test Suite",
            description="Must include test coverage",
            category=RequirementCategory.TECHNICAL,
            weight=60,
            maxScore=60,
            passingScore=30,
            mandatory=False,
            evidenceExpected="Test files"
        )
    ]
    
    # Submission with NO API routes -> mandatory criterion 1 will FAIL!
    submission = SubmissionPayload(
        title="Empty Project",
        description="Just a static readme without active routes",
        files=[
            SubmissionFile(path="README.md", content="# Project\nStatic description only.")
        ]
    )
    
    req = ScreeningRequest(
        hackathonId="hack-1",
        roundId="round-1",
        teamId="team-fail-fast",
        submission=submission,
        criteria=criteria,
        validationMode=ValidationMode.FAIL_FAST
    )
    
    res = await screening_engine.evaluate_submission(req)
    assert res.status == "FAILED"
    assert res.failedCriterion == "Backend API Implementation"
    assert res.failureReason is not None
    assert res.howToFix is not None
    # In FAIL_FAST, execution stopped at criterion 1!
    assert len(res.criteriaScores) == 1
    assert res.criteriaScores[0].passed is False

@pytest.mark.asyncio
async def test_claimed_vs_verified_accuracy():
    criteria = [
        SuggestedCriterion(
            key="model_accuracy",
            name="Model Accuracy Benchmark",
            description="Must achieve validation accuracy",
            category=RequirementCategory.ACCURACY,
            weight=50,
            maxScore=50,
            passingScore=30,
            mandatory=False,
            evidenceExpected="Evaluation scripts"
        )
    ]
    
    # Submission claims 94% accuracy in README but has no evaluation scripts
    submission = SubmissionPayload(
        title="Model Submission",
        description="Model claiming high accuracy",
        readmeContent="# Vision Model\nAchieved 94% accuracy on validation set.",
        files=[
            SubmissionFile(path="model.py", content="# PyTorch model placeholder\nimport torch\nclass Net:\n    pass\n")
        ]
    )
    
    req = ScreeningRequest(
        hackathonId="hack-1",
        roundId="round-1",
        teamId="team-claimed",
        submission=submission,
        criteria=criteria,
        validationMode=ValidationMode.EVALUATE_ALL
    )
    
    res = await screening_engine.evaluate_submission(req)
    crit = res.criteriaScores[0]
    # Evidence state MUST be CLAIMED because it was only in the README
    assert crit.evidenceType == EvidenceType.CLAIMED
    assert "CLAIM ONLY" in crit.evidence[0].verificationNote
