"""
HackHub AI — Ranking Service
Computes deterministic rankings from evaluation scores.
"""
import logging
from typing import List

from app.schemas.evaluation import (
    EvaluationStatus,
    RankedTeam,
    RankingCandidate,
    RankingRequest,
    RankingResponse,
)

logger = logging.getLogger(__name__)


def rank_candidates(req: RankingRequest) -> RankingResponse:
    """
    Rank candidates by total score and determine finalists.
    Uses deterministic sorting with tie-breaking by team ID.
    """
    if not req.candidates:
        return RankingResponse(
            status=EvaluationStatus.COMPLETED,
            rankings=[],
            cutoffScore=0.0,
            finalistCount=0,
            totalCandidates=0,
        )

    # Sort by totalScore descending, then teamId ascending for deterministic tie-breaking
    sorted_candidates = sorted(
        req.candidates,
        key=lambda c: (-c.totalScore, c.teamId),
    )

    total = len(sorted_candidates)
    finalist_count = min(req.finalistCount, total)

    # Determine cutoff score
    cutoff = sorted_candidates[finalist_count - 1].totalScore if finalist_count > 0 else 0.0

    # Build rankings
    max_score = sorted_candidates[0].totalScore if sorted_candidates else 1.0
    rankings: List[RankedTeam] = []

    for i, cand in enumerate(sorted_candidates):
        rank = i + 1
        percentile = round((total - rank) / total * 100, 1) if total > 1 else 100.0
        is_finalist = rank <= finalist_count

        explanation_parts = [f"Total score: {cand.totalScore:.2f}"]
        if is_finalist:
            explanation_parts.append(f"Qualified as finalist (rank {rank} of {finalist_count})")
        else:
            diff = cutoff - cand.totalScore
            explanation_parts.append(
                f"Below cutoff by {diff:.2f} points (cutoff: {cutoff:.2f})"
            )

        rankings.append(RankedTeam(
            rank=rank,
            teamId=cand.teamId,
            teamName=cand.teamName,
            totalScore=cand.totalScore,
            percentile=percentile,
            isFinalist=is_finalist,
            explanation=". ".join(explanation_parts),
        ))

    return RankingResponse(
        status=EvaluationStatus.COMPLETED,
        rankings=rankings,
        cutoffScore=cutoff,
        finalistCount=finalist_count,
        totalCandidates=total,
    )
