import pytest
from app.schemas.ranking import (
    RankingRequest,
    CandidateEvaluation,
    WhyNotFinalistRequest
)
from app.schemas.screening import CriterionEvaluationResult
from app.services.ranking_engine import ranking_engine

def test_top_n_ranking_and_why_not():
    # Create 3 candidates: Team 1 (90), Team 2 (80), Team 3 (55)
    cand1 = CandidateEvaluation(
        teamId="team-1",
        teamName="Alpha",
        overallScore=90.0,
        maxScore=100.0,
        percentage=90.0,
        confidence=0.95,
        recommendation="ADVANCE",
        criteriaScores=[
            CriterionEvaluationResult(
                criterion="API Architecture",
                criterionKey="api",
                score=45.0,
                maxScore=50.0,
                explanation="Solid API"
            ),
            CriterionEvaluationResult(
                criterion="UI Polish",
                criterionKey="ui",
                score=45.0,
                maxScore=50.0,
                explanation="Solid UI"
            )
        ]
    )
    
    cand2 = CandidateEvaluation(
        teamId="team-2",
        teamName="Beta",
        overallScore=80.0,
        maxScore=100.0,
        percentage=80.0,
        confidence=0.90,
        recommendation="ADVANCE",
        criteriaScores=[
            CriterionEvaluationResult(
                criterion="API Architecture",
                criterionKey="api",
                score=40.0,
                maxScore=50.0,
                explanation="Good API"
            ),
            CriterionEvaluationResult(
                criterion="UI Polish",
                criterionKey="ui",
                score=40.0,
                maxScore=50.0,
                explanation="Good UI"
            )
        ]
    )
    
    cand3 = CandidateEvaluation(
        teamId="team-3",
        teamName="Gamma",
        overallScore=55.0,
        maxScore=100.0,
        percentage=55.0,
        confidence=0.85,
        recommendation="HOLD",
        criteriaScores=[
            CriterionEvaluationResult(
                criterion="API Architecture",
                criterionKey="api",
                score=20.0,
                maxScore=50.0,
                explanation="Weak API"
            ),
            CriterionEvaluationResult(
                criterion="UI Polish",
                criterionKey="ui",
                score=35.0,
                maxScore=50.0,
                explanation="Average UI"
            )
        ]
    )
    
    # Finalist count: 2
    rank_req = RankingRequest(
        hackathonId="hack-1",
        roundId="round-1",
        finalistCount=2,
        candidates=[cand1, cand2, cand3]
    )
    
    rank_res = ranking_engine.rank_candidates(rank_req)
    assert len(rank_res.finalists) == 2
    assert len(rank_res.nonFinalists) == 1
    assert rank_res.finalists[0].teamId == "team-1"
    assert rank_res.finalists[1].teamId == "team-2"
    assert rank_res.nonFinalists[0].teamId == "team-3"
    assert rank_res.cutoffScore == 80.0
    
    # Now ask "Why wasn't Team Gamma in Top 2?"
    why_req = WhyNotFinalistRequest(
        teamId="team-3",
        candidate=cand3,
        finalists=rank_res.finalists,
        cutoffScore=rank_res.cutoffScore
    )
    
    why_res = ranking_engine.explain_why_not_finalist(why_req)
    assert why_res.teamId == "team-3"
    assert why_res.cutoffScore == 80.0
    assert why_res.scoreGap == 25.0  # 80.0 - 55.0
    assert "API Architecture" in why_res.primaryReason
    assert why_res.actionableFeedback is not None
