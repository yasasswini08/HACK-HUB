from fastapi import APIRouter, Depends
from app.schemas.screening import ScreeningRequest, ScreeningResponse
from app.services.screening_engine import screening_engine
from app.core.security import verify_internal_token
from app.core.extraction_guard import validate_submission_payload_limits

router = APIRouter()

@router.post("/evaluate", response_model=ScreeningResponse, dependencies=[Depends(verify_internal_token)])
async def evaluate_submission(request: ScreeningRequest):
    """
    Executes evidence-first static screening against approved criteria.
    Respects Fail-Fast vs Evaluate-All modes, identifies conflicts, and generates actionable feedback.
    """
    validate_submission_payload_limits(request.submission.model_dump())
    try:
        return await screening_engine.evaluate_submission(request)
    finally:
        request.submission.pdf_bytes_b64 = None
        request.submission.pptx_bytes_b64 = None
        request.submission.ppt_bytes_b64 = None
