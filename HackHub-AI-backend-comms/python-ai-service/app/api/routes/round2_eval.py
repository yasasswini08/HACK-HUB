"""
HackHub AI — Round 2 GitHub Repository Execution & Multi-Agent Evaluation Routes
"""
from fastapi import APIRouter, Depends, HTTPException
from app.core.security import verify_internal_token
from app.schemas.round2_eval import Round2EvaluationRequest, Round2EvaluationResponse
from app.services.round2_evaluation_service import round2_evaluation_service

router = APIRouter()


@router.post("/evaluate", response_model=Round2EvaluationResponse)
async def evaluate_round2_submission(
    request: Round2EvaluationRequest,
    authorized: bool = Depends(verify_internal_token),
):
    """
    Runs the 8-agent Round 2 repository & execution evaluation pipeline and
    returns all 14 structured technical report sections + dynamic rubric scores.
    """
    try:
        return await round2_evaluation_service.evaluate(request)
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Round 2 evaluation failed: {str(exc)}")
