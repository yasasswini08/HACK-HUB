from typing import List, Tuple
from app.schemas.screening import CriterionEvaluationResult, Recommendation
from app.schemas.evidence import EvidenceType

class ConflictDetector:
    """
    Detects inconsistencies, confidence drops, unverified claims, and high-risk anomalies.
    """
    
    def detect_conflicts(
        self,
        overall_score: float,
        percentage: float,
        confidence: float,
        criteria_scores: List[CriterionEvaluationResult],
        originality_risk: str = "LOW",
        readme_claims: List[str] = None
    ) -> Tuple[List[str], List[str], Recommendation]:
        conflicts: List[str] = []
        manual_review_reasons: List[str] = []
        recommendation = Recommendation.ADVANCE if percentage >= 70.0 else (
            Recommendation.HOLD if percentage >= 50.0 else Recommendation.ELIMINATE
        )

        # 1. High Score + High Similarity / Plagiarism Risk
        if percentage >= 75.0 and originality_risk in ["HIGH_SIMILARITY_RISK", "PROVENANCE_CONCERN", "MANUAL_REVIEW_REQUIRED"]:
            msg = f"High evaluation score ({percentage:.1f}%) conflicts with elevated originality/provenance risk ({originality_risk})"
            conflicts.append(msg)
            manual_review_reasons.append(msg)
            recommendation = Recommendation.MANUAL_REVIEW

        # 2. High Score + Missing Required / Mandatory Criterion
        for c in criteria_scores:
            if c.mandatory and not c.passed:
                msg = f"Submission failed mandatory criterion '{c.criterion}' (Score: {c.score}/{c.maxScore}, Passing: {c.passingScore})"
                conflicts.append(msg)
                manual_review_reasons.append(msg)
                if recommendation == Recommendation.ADVANCE:
                    recommendation = Recommendation.MANUAL_REVIEW

        # 3. Strong README claims + No Implementation Evidence (CLAIMED vs NOT_FOUND)
        unverified_claims = [c for c in criteria_scores if c.evidenceType in [EvidenceType.CLAIMED, EvidenceType.CONFLICTING]]
        if len(unverified_claims) >= 2:
            msg = f"{len(unverified_claims)} criteria rely on self-reported claims in documentation without independent code verification"
            conflicts.append(msg)
            manual_review_reasons.append(msg)
            if recommendation == Recommendation.ADVANCE:
                recommendation = Recommendation.MANUAL_REVIEW

        # 4. Low AI Confidence (< 0.65) on otherwise passing submission
        if confidence < 0.65 and percentage >= 70.0:
            msg = f"AI confidence is low ({confidence*100:.0f}%) despite qualifying score ({percentage:.1f}%); human validation required"
            conflicts.append(msg)
            manual_review_reasons.append(msg)
            recommendation = Recommendation.MANUAL_REVIEW

        return (conflicts, manual_review_reasons, recommendation)

conflict_detector = ConflictDetector()
