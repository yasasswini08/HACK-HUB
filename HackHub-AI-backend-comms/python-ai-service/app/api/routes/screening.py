from fastapi import APIRouter, Depends
from app.schemas.screening import ScreeningRequest, ScreeningResponse
from app.services.screening_engine import screening_engine
from app.core.security import verify_internal_token

router = APIRouter()

@router.post("/evaluate", response_model=ScreeningResponse, dependencies=[Depends(verify_internal_token)])
async def evaluate_submission(request: ScreeningRequest):
    """
    Executes evidence-first static screening against approved criteria.
    Respects Fail-Fast vs Evaluate-All modes, identifies conflicts, and generates actionable feedback.
    """
    return await screening_engine.evaluate_submission(request)
