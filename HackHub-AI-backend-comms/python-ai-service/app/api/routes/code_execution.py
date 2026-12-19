"""
HackHub AI — Code Execution Analysis API Route
Exposes the endpoint for analyzing verified sandbox execution evidence.
"""
from fastapi import APIRouter, HTTPException, Depends
from app.schemas.code_execution import (
    CodeExecutionAnalysisRequest,
    CodeExecutionAnalysisResponse,
)
from app.services.code_execution_analyzer import code_execution_analyzer
from app.core.security import verify_internal_token

router = APIRouter()


@router.post("/analyze", response_model=CodeExecutionAnalysisResponse, dependencies=[Depends(verify_internal_token)])
async def analyze_code_execution(request: CodeExecutionAnalysisRequest):
    """
    Analyzes verified execution evidence from a sandbox run.
    Returns structured, advisory criterion-level suggestions and insights for judges.
    """
    try:
        response = await code_execution_analyzer.analyze_execution(request)
        return response
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(
            status_code=500,
            detail=f"Code execution analysis failed: {str(e)}"
        )
