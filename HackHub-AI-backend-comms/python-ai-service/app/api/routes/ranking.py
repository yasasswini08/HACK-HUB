from fastapi import APIRouter, Depends
from app.schemas.ranking import (
    RankingRequest,
    RankingResponse,
    WhyNotFinalistRequest,
    WhyNotFinalistResponse
)
from app.services.ranking_engine import ranking_engine
from app.core.security import verify_internal_token

router = APIRouter()

@router.post("/rank", response_model=RankingResponse, dependencies=[Depends(verify_internal_token)])
def rank_evaluated_candidates(request: RankingRequest):
    """
    Ranks candidates based on approved criteria scores and identifies Top-N AI Recommended Finalists.
    """
    return ranking_engine.rank_candidates(request)

@router.post("/why-not-finalist", response_model=WhyNotFinalistResponse, dependencies=[Depends(verify_internal_token)])
def explain_why_not_finalist(request: WhyNotFinalistRequest):
    """
    Produces genuine, data-backed explanations for why a team was not shortlisted as a finalist.
    """
    return ranking_engine.explain_why_not_finalist(request)
