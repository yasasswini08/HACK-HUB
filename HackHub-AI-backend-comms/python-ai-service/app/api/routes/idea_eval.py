"""
HackHub AI — Idea Evaluation API Route
Endpoint for evaluating student idea submissions (PPT or text pitch)
against the assigned problem statement.
"""
import logging
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from typing import List, Dict, Any, Optional
from app.core.security import verify_internal_token as verify_internal_api_key
from app.services.idea_evaluation.idea_evaluator import idea_evaluator

logger = logging.getLogger(__name__)

router = APIRouter()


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

    # Inject team/submission IDs into submission dict
    sub = dict(req.submission)
    sub["team_id"] = req.team_id
    sub["_id"] = req.submission_id

    report = await idea_evaluator.evaluate(
        problem_statement=req.problem_statement,
        submission=sub,
        criteria=req.criteria,
        submission_format=req.submission_format,
    )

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
