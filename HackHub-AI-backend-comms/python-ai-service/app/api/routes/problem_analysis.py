from fastapi import APIRouter, Depends
from app.schemas.problem import ProblemAnalysisRequest, ProblemAnalysisResponse
from app.services.problem_analyzer import problem_analyzer
from app.core.security import verify_internal_token

router = APIRouter()

@router.post("/analyze", response_model=ProblemAnalysisResponse, dependencies=[Depends(verify_internal_token)])
async def analyze_problem_statement(request: ProblemAnalysisRequest):
    """
    Analyzes a hackathon problem statement to extract contextual requirements
    and generate tailored, measurable evaluation criteria.
    """
    return await problem_analyzer.analyze_problem(request)
