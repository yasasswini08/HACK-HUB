"""
HackHub AI — Idea Evaluation API Route
Endpoint for evaluating student idea submissions (PPT or text pitch)
against the assigned problem statement.
"""
import asyncio
import logging
from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from typing import List, Dict, Any, Optional
from app.core.config import settings
from app.core.extraction_guard import (
    extraction_coordinator,
    strip_binary_keys,
    take_submission_snapshot,
    validate_submission_payload_limits,
)
from app.core.security import verify_internal_token as verify_internal_api_key
from app.services.idea_evaluation.idea_evaluator import idea_evaluator
from app.services.idea_evaluation.document_intelligence import document_intelligence_agent
from app.services.idea_evaluation.multi_agent_idea_evaluator import round1_multi_agent_evaluator
from app.services.idea_evaluation.benchmark_engine import run_blind_benchmark

logger = logging.getLogger(__name__)

router = APIRouter()

_validate_submission_payload_limits = validate_submission_payload_limits
_strip_binary_keys = strip_binary_keys


class IdeaEvalRequest(BaseModel):
    """Request schema for idea evaluation."""
    hackathon_id: str
    round_id: str
    team_id: str
    submission_id: str = ""
    # Problem statement
    problem_statement: Optional[Dict[str, Any]] = None
    # Submission content
    submission: Dict[str, Any]
    # Optional official rubric criteria
    criteria: Optional[List[Dict[str, Any]]] = None
    # Format hint
    submission_format: Optional[str] = None  # "pptx", "text", "pdf"


class IdeaEvalResponse(BaseModel):
    """Response schema for idea evaluation."""
    status: str
    evaluation: Dict[str, Any]


@router.post(
    "/api/v1/idea-eval/evaluate",
    response_model=IdeaEvalResponse,
)
async def evaluate_idea(
    req: IdeaEvalRequest,
    _api_key: str = Depends(verify_internal_api_key),
):
    """
    Evaluate a student's idea submission against the assigned problem statement.

    Accepts PPT (.pptx) and text pitch submissions.
    Rejects PDF submissions for the Idea Submission workflow.
    """
    logger.info(
        f"Idea evaluation request: team={req.team_id}, "
        f"hackathon={req.hackathon_id}, format={req.submission_format}"
    )

    validate_submission_payload_limits(req.submission)

    # Inject team/submission IDs into isolated snapshot and clear req.submission immediately
    sub = take_submission_snapshot(req.submission, strip_source=True)
    sub["team_id"] = req.team_id
    sub["_id"] = req.submission_id

    try:
        report = await idea_evaluator.evaluate(
            problem_statement=req.problem_statement,
            submission=sub,
            criteria=req.criteria,
            submission_format=req.submission_format,
            clear_input_binaries=True,
        )
    finally:
        strip_binary_keys(sub)

    logger.info(
        f"Idea evaluation complete: team={req.team_id}, "
        f"score={report.total_score}/{report.max_score} "
        f"({report.percentage}%), status={report.evaluation_status}"
    )

    # Convert dataclass to dict
    from dataclasses import asdict
    report_dict = asdict(report)

    return IdeaEvalResponse(
        status=report.evaluation_status,
        evaluation=report_dict,
    )


class Round1DocIntelRequest(BaseModel):
    submission_id: str = ""
    submission: Dict[str, Any]
    submission_format: Optional[str] = None


@router.post("/api/v1/idea-eval/document-intelligence")
async def extract_document_intelligence(
    req: Round1DocIntelRequest,
    _api_key: str = Depends(verify_internal_api_key),
):
    validate_submission_payload_limits(req.submission)
    sub = take_submission_snapshot(req.submission, strip_source=True)
    doc = await extraction_coordinator.run(
        document_intelligence_agent.process,
        sub,
        req.submission_id,
        req.submission_format,
        binary_cleanup_dicts=[sub],
    )
    return {"success": True, "documentIntelligence": doc.to_dict()}


class Round1MultiAgentRequest(BaseModel):
    hackathon_id: str
    round_id: str
    team_id: str
    submission_id: str = ""
    domain: str = "Full-stack Development"
    scoring_scale: float = 10.0
    model_version: str = "hackhub-round1-8agent-v1.0"
    rubric_version: str = "rubric-v1.0"
    problem_statement: Optional[Dict[str, Any]] = None
    submission: Dict[str, Any]
    criteria: Optional[List[Dict[str, Any]]] = None
    exception_rules: Optional[Dict[str, Any]] = None
    submission_requirements: Optional[Dict[str, Any]] = None


@router.post("/api/v1/idea-eval/multi-agent-round1")
async def evaluate_round1_multi_agent(
    req: Round1MultiAgentRequest,
    _api_key: str = Depends(verify_internal_api_key),
):
    validate_submission_payload_limits(req.submission)
    sub = take_submission_snapshot(req.submission, strip_source=True)
    try:
        report = await round1_multi_agent_evaluator.evaluate(
            submission=sub,
            problem_statement=req.problem_statement,
            criteria=req.criteria,
            domain=req.domain,
            scoring_scale=req.scoring_scale,
            exception_rules=req.exception_rules,
            submission_requirements=req.submission_requirements,
            model_version=req.model_version,
            rubric_version=req.rubric_version,
            team_id=req.team_id,
            submission_id=req.submission_id,
            clear_input_binaries=True,
        )
    finally:
        strip_binary_keys(sub)
    return {"success": True, "evaluation": report}


class BlindBenchmarkRequest(BaseModel):
    samples: List[Dict[str, Any]]
    qualifying_cutoff: float = 70.0
    tolerance_band: float = 10.0
    model_version: str = "hackhub-round1-8agent-v1.0"
    rubric_version: str = "rubric-v1.0"
    acceptance_thresholds: Optional[Dict[str, float]] = None


@router.post("/api/v1/idea-eval/benchmark")
async def run_round1_benchmark(
    req: BlindBenchmarkRequest,
    _api_key: str = Depends(verify_internal_api_key),
):
    for sample in req.samples or []:
        if isinstance(sample, dict):
            validate_submission_payload_limits(sample)
    return await run_blind_benchmark(
        samples=req.samples,
        qualifying_cutoff=req.qualifying_cutoff,
        tolerance_band=req.tolerance_band,
        model_version=req.model_version,
        rubric_version=req.rubric_version,
        acceptance_thresholds=req.acceptance_thresholds,
    )
