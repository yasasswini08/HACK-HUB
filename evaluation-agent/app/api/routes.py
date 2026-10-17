"""
HackHub AI — Evaluation Agent API Routes
All endpoints for the Python Evaluation Agent.
"""
import logging
from datetime import datetime

from fastapi import APIRouter, Depends

from app.core.auth import verify_api_key
from app.schemas.evaluation import (
    CriteriaValidateRequest,
    CriteriaValidateResponse,
    EvaluationRequest,
    EvaluationResponse,
    HealthResponse,
    OriginalityRequest,
    OriginalityResponse,
    ProblemAnalysisRequest,
    ProblemAnalysisResponse,
    RankingRequest,
    RankingResponse,
)
from app.services.evaluator import evaluate_submission
from app.services.originality_analyzer import analyze_originality
from app.services.ranking_service import rank_candidates
from app.services.semantic_engine import (
    analyze_requirement_coverage,
    extract_requirements,
    get_model_name,
    is_model_loaded,
)

logger = logging.getLogger(__name__)

router = APIRouter()


# ── Health & Readiness ────────────────────────

@router.get("/health", response_model=HealthResponse)
async def health_check():
    """Health check — no auth required."""
    return HealthResponse(
        status="ok",
        modelLoaded=is_model_loaded(),
        modelName=get_model_name(),
        timestamp=datetime.utcnow(),
    )


@router.get("/ready", response_model=HealthResponse)
async def readiness_check():
    """Readiness check — verifies model is loaded."""
    loaded = is_model_loaded()
    return HealthResponse(
        status="ready" if loaded else "not_ready",
        modelLoaded=loaded,
        modelName=get_model_name(),
        timestamp=datetime.utcnow(),
    )


# ── Problem Analysis ─────────────────────────

@router.post(
    "/api/v1/problem/analyze",
    response_model=ProblemAnalysisResponse,
    dependencies=[Depends(verify_api_key)],
)
async def analyze_problem(req: ProblemAnalysisRequest):
    """
    Analyze a problem statement and extract requirements,
    objectives, and suggest evaluation criteria.
    """
    requirements = extract_requirements(req.problemStatement)
    objectives = [r for r in requirements if any(
        kw in r.lower() for kw in ["create", "build", "develop", "design", "implement"]
    )]

    # Generate suggested criteria based on problem analysis
    suggested = []

    # Always include problem alignment
    suggested.append({
        "key": "problem_relevance",
        "name": "Problem Statement Alignment",
        "description": "How well the solution addresses the problem requirements",
        "aiPrompt": f"Evaluate how well the submission addresses: {req.title}. "
                    f"Check if the solution meets the stated requirements.",
        "category": "alignment",
        "weight": 25.0,
        "maxScore": 25,
        "passingScore": 10,
        "mandatory": True,
        "evidenceExpected": "Requirement coverage analysis",
    })

    # Technical implementation
    suggested.append({
        "key": "technical_implementation",
        "name": "Technical Implementation Quality",
        "description": "Code quality, architecture, and technical approach",
        "aiPrompt": "Evaluate the technical quality of the implementation including "
                    "code structure, architecture decisions, and engineering practices.",
        "category": "technical",
        "weight": 25.0,
        "maxScore": 25,
        "passingScore": 8,
        "mandatory": False,
        "evidenceExpected": "Source code analysis",
    })

    # Innovation
    suggested.append({
        "key": "innovation",
        "name": "Innovation & Originality",
        "description": "Novelty of the approach and creative problem-solving",
        "aiPrompt": "Evaluate the innovation and originality of the solution. "
                    "Consider whether the approach is novel and creative.",
        "category": "innovation",
        "weight": 20.0,
        "maxScore": 20,
        "passingScore": 0,
        "mandatory": False,
        "evidenceExpected": "Approach analysis",
    })

    # Functional evidence
    suggested.append({
        "key": "functional_demo",
        "name": "Functional Demonstration",
        "description": "Working demo, tests, and evidence of functionality",
        "aiPrompt": "Evaluate the functional evidence: does the project work? "
                    "Check for demo links, test results, and functional proof.",
        "category": "functional",
        "weight": 20.0,
        "maxScore": 20,
        "passingScore": 5,
        "mandatory": False,
        "evidenceExpected": "Demo, video, or test results",
    })

    # Feasibility
    suggested.append({
        "key": "feasibility",
        "name": "Feasibility & Scalability",
        "description": "Real-world viability and scalability potential",
        "aiPrompt": "Assess the feasibility and scalability of the proposed solution.",
        "category": "feasibility",
        "weight": 10.0,
        "maxScore": 10,
        "passingScore": 0,
        "mandatory": False,
        "evidenceExpected": "Architecture and design analysis",
    })

    # Determine complexity
    word_count = len(req.problemStatement.split())
    if word_count > 500 or len(requirements) > 10:
        complexity = "high"
    elif word_count > 200 or len(requirements) > 5:
        complexity = "medium"
    else:
        complexity = "low"

    return ProblemAnalysisResponse(
        requirements=requirements,
        objectives=objectives,
        suggestedCriteria=[
            type("GeneratedCriterion", (), s)  # Quick conversion
            for s in suggested
        ] if False else suggested,  # Return as dicts, Pydantic will validate
        domain=req.domain,
        complexity=complexity,
    )


# ── Criteria Validation ──────────────────────

@router.post(
    "/api/v1/criteria/validate",
    response_model=CriteriaValidateResponse,
    dependencies=[Depends(verify_api_key)],
)
async def validate_criteria(req: CriteriaValidateRequest):
    """Validate a set of evaluation criteria before persisting."""
    errors = []
    warnings = []

    if not req.criteria:
        errors.append("At least one criterion is required")

    total_weight = sum(c.weight for c in req.criteria)
    total_max = sum(c.maxScore for c in req.criteria)

    # Check weight sum
    if abs(total_weight - 100.0) > 0.01 and total_weight > 0:
        warnings.append(
            f"Criterion weights sum to {total_weight:.1f}%, not 100%. "
            f"Scores will be proportional but may confuse reviewers."
        )

    # Check for duplicate keys
    keys = [c.key for c in req.criteria]
    if len(keys) != len(set(keys)):
        errors.append("Duplicate criterion keys found")

    # Check individual criteria
    for c in req.criteria:
        if c.maxScore <= 0:
            errors.append(f"Criterion '{c.key}' has maxScore <= 0")
        if c.mandatory and c.passingScore > c.maxScore:
            errors.append(
                f"Criterion '{c.key}': passingScore ({c.passingScore}) "
                f"exceeds maxScore ({c.maxScore})"
            )
        if not c.name.strip():
            errors.append(f"Criterion '{c.key}' has an empty name")

    return CriteriaValidateResponse(
        valid=len(errors) == 0,
        errors=errors,
        warnings=warnings,
        totalWeight=total_weight,
        totalMaxScore=total_max,
    )


# ── Submission Evaluation ─────────────────────

@router.post(
    "/api/v1/screening/evaluate",
    response_model=EvaluationResponse,
    dependencies=[Depends(verify_api_key)],
)
async def evaluate(req: EvaluationRequest):
    """
    Evaluate a team's submission against configured criteria.
    Uses semantic similarity and requirement coverage analysis.
    """
    logger.info(
        f"Evaluating submission: team={req.teamId}, "
        f"hackathon={req.hackathonId}, round={req.roundId}"
    )
    result = evaluate_submission(req)
    logger.info(
        f"Evaluation complete: team={req.teamId}, "
        f"score={result.totalScore}/{result.maxPossibleScore} "
        f"({result.scorePercentage}%)"
    )
    return result


# ── Originality Analysis ─────────────────────

@router.post(
    "/api/v1/originality/analyze",
    response_model=OriginalityResponse,
    dependencies=[Depends(verify_api_key)],
)
async def analyze_origin(req: OriginalityRequest):
    """
    Analyze submission originality using token shingling
    and semantic similarity against a corpus.
    """
    logger.info(
        f"Originality analysis: team={req.teamId}, "
        f"files={len(req.files)}, corpus={len(req.corpusFiles)}"
    )
    return analyze_originality(req)


# ── Ranking ───────────────────────────────────

@router.post(
    "/api/v1/ranking/rank",
    response_model=RankingResponse,
    dependencies=[Depends(verify_api_key)],
)
async def rank(req: RankingRequest):
    """Compute rankings and determine finalists."""
    logger.info(
        f"Ranking: hackathon={req.hackathonId}, "
        f"candidates={len(req.candidates)}, "
        f"finalistCount={req.finalistCount}"
    )
    return rank_candidates(req)
