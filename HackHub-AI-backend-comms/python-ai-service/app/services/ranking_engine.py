from typing import List, Dict, Any, Tuple
from app.schemas.ranking import (
    RankingRequest,
    RankingResponse,
    RankedCandidate,
    CandidateEvaluation,
    WhyNotFinalistRequest,
    WhyNotFinalistResponse,
    CriteriaGap
)

class RankingEngine:
    """
    Ranks hackathon candidates, determines Top-N AI Recommended Finalists,
    and provides genuine 'Why not Top N?' explanations from evaluated data.
    """
    
    def rank_candidates(self, request: RankingRequest) -> RankingResponse:
        candidates = request.candidates
        scored_candidates: List[Tuple[bool, float, CandidateEvaluation]] = []

        for cand in candidates:
            is_evaluated = cand.percentage is not None or cand.overallScore is not None
            raw_pct = cand.percentage if cand.percentage is not None else cand.overallScore
            base_score = float(raw_pct) if raw_pct is not None else 0.0

            # Penalize if mandatory criteria failed
            if not cand.passedMandatory:
                base_score -= 30.0

            # Penalize if high plagiarism / provenance concern
            if cand.originalityRisk in ["HIGH_SIMILARITY_RISK", "PROVENANCE_CONCERN", "MANUAL_REVIEW_REQUIRED"]:
                base_score -= 20.0

            effective_score = max(0.0, base_score) if is_evaluated else 0.0
            scored_candidates.append((is_evaluated, effective_score, cand))

        # Sort evaluated teams before unevaluated teams, then descending effective score
        scored_candidates.sort(key=lambda x: (x[0], x[1]), reverse=True)

        finalist_count = request.finalistCount
        ranked_list: List[RankedCandidate] = []

        for rank_idx, (is_evaluated, eff_score, cand) in enumerate(scored_candidates, start=1):
            is_finalist = is_evaluated and rank_idx <= finalist_count and cand.passedMandatory
            crit_breakdown = {
                c.criterionKey: (float(c.score) if c.score is not None else 0.0)
                for c in cand.criteriaScores
            }
            overall_val = float(cand.overallScore) if cand.overallScore is not None else 0.0
            pct_val = float(cand.percentage) if cand.percentage is not None else overall_val

            ranked_list.append(
                RankedCandidate(
                    rank=rank_idx,
                    teamId=cand.teamId,
                    teamName=cand.teamName or f"Team {cand.teamId}",
                    overallScore=round(overall_val, 1),
                    effectiveScore=round(eff_score, 1),
                    percentage=round(pct_val, 1),
                    confidence=round(cand.confidence, 2),
                    recommendation=cand.recommendation,
                    isRecommendedFinalist=is_finalist,
                    conflicts=cand.conflicts,
                    originalityRisk=cand.originalityRisk,
                    criteriaBreakdown=crit_breakdown
                )
            )

        finalists = [r for r in ranked_list if r.isRecommendedFinalist]
        non_finalists = [r for r in ranked_list if not r.isRecommendedFinalist]
        cutoff_score = finalists[-1].percentage if finalists else 0.0

        return RankingResponse(
            hackathonId=request.hackathonId,
            roundId=request.roundId,
            finalistCount=finalist_count,
            totalCandidates=len(candidates),
            finalists=finalists,
            nonFinalists=non_finalists,
            cutoffScore=round(cutoff_score, 1)
        )

    def explain_why_not_finalist(self, request: WhyNotFinalistRequest) -> WhyNotFinalistResponse:
        cand = request.candidate
        finalists = request.finalists
        cutoff = request.cutoffScore
        cand_pct = float(cand.percentage) if cand.percentage is not None else (float(cand.overallScore) if cand.overallScore is not None else 0.0)
        score_gap = round(max(0.0, cutoff - cand_pct), 1)
        
        # Calculate criteria averages across finalists
        finalist_crit_sums: Dict[str, float] = {}
        finalist_crit_counts: Dict[str, int] = {}
        
        for fin in finalists:
            for k, val in fin.criteriaBreakdown.items():
                finalist_crit_sums[k] = finalist_crit_sums.get(k, 0.0) + float(val or 0.0)
                finalist_crit_counts[k] = finalist_crit_counts.get(k, 0) + 1

        criteria_gaps: List[CriteriaGap] = []
        missing_mandatory: List[str] = []
        
        for cs in cand.criteriaScores:
            cs_score = float(cs.score) if cs.score is not None else 0.0
            fin_avg = (finalist_crit_sums.get(cs.criterionKey, 0.0) / finalist_crit_counts.get(cs.criterionKey, 1)) if finalist_crit_counts.get(cs.criterionKey) else cs.maxScore * 0.8
            gap = round(max(0.0, fin_avg - cs_score), 1)
            
            criteria_gaps.append(CriteriaGap(
                criterion=cs.criterion,
                criterionKey=cs.criterionKey,
                teamScore=cs_score,
                maxScore=cs.maxScore,
                finalistAverageScore=round(fin_avg, 1),
                gap=gap
            ))
            
            if cs.mandatory and not cs.passed:
                missing_mandatory.append(f"{cs.criterion} (Score: {cs_score}/{cs.maxScore}, required: {cs.passingScore})")

        # Sort criteria gaps by highest deficit
        criteria_gaps.sort(key=lambda g: g.gap, reverse=True)
        largest_deficit = criteria_gaps[0] if criteria_gaps else None
        
        # Formulate primary reason and feedback
        if missing_mandatory:
            primary_reason = f"Failed mandatory evaluation requirement(s): {', '.join(missing_mandatory)}."
            actionable = f"Fulfill all mandatory criteria before resubmission. Address {missing_mandatory[0]}."
        elif cand.originalityRisk in ["HIGH_SIMILARITY_RISK", "PROVENANCE_CONCERN", "MANUAL_REVIEW_REQUIRED"]:
            primary_reason = f"Overall score of {cand_pct:.1f}% was discounted due to originality risk ({cand.originalityRisk})."
            actionable = "Provide original implementation and commit history verifying development provenance."
        elif largest_deficit and largest_deficit.gap > 0:
            primary_reason = (
                f"Overall score of {cand_pct:.1f}% was below the Top-{len(finalists)} finalist cutoff of {cutoff:.1f}%. "
                f"Primary deficit was in '{largest_deficit.criterion}' ({largest_deficit.teamScore:.1f}/{largest_deficit.maxScore:.1f} vs finalist average {largest_deficit.finalistAverageScore:.1f})."
            )
            actionable = f"Improve '{largest_deficit.criterion}' implementation to close the {largest_deficit.gap:.1f} point deficit with shortlisted teams."
        else:
            primary_reason = f"Overall score of {cand_pct:.1f}% was slightly below the cutoff threshold ({cutoff:.1f}%)."
            actionable = "Polish all evaluation criteria to compete with top finalist submissions."

        return WhyNotFinalistResponse(
            teamId=cand.teamId,
            teamName=cand.teamName or f"Team {cand.teamId}",
            cutoffScore=cutoff,
            teamScore=cand_pct,
            scoreGap=score_gap,
            criteriaGaps=criteria_gaps,
            missingMandatoryCriteria=missing_mandatory,
            conflicts=cand.conflicts,
            originalityRisk=cand.originalityRisk,
            primaryReason=primary_reason,
            actionableFeedback=actionable,
            confidence=cand.confidence
        )

ranking_engine = RankingEngine()
