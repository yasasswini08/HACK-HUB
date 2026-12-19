from pydantic import BaseModel, Field, model_validator
from typing import List, Optional, Dict, Any
from app.schemas.screening import CriterionEvaluationResult

class CandidateEvaluation(BaseModel):
    teamId: str
    teamName: Optional[str] = "Team"
    overallScore: Optional[float] = 0.0
    maxScore: float = 100.0
    percentage: Optional[float] = 0.0
    confidence: float = 0.85
    recommendation: str = "HOLD"
    criteriaScores: List[CriterionEvaluationResult] = Field(default_factory=list)
    conflicts: List[Any] = Field(default_factory=list)
    originalityRisk: str = "LOW"
    passedMandatory: bool = True

    @model_validator(mode="before")
    @classmethod
    def normalize_candidate(cls, data: Any) -> Any:
        if isinstance(data, dict):
            if "overallScore" not in data and "totalScore" in data:
                data["overallScore"] = data["totalScore"]
            if "percentage" not in data:
                data["percentage"] = data.get("overallScore", 0.0)
            if "conflicts" in data and isinstance(data["conflicts"], list):
                data["conflicts"] = [
                    c if isinstance(c, str) else (c.get("description") or c.get("type") or str(c))
                    for c in data["conflicts"]
                ]
            if "criterionScores" in data and "criteriaScores" not in data:
                data["criteriaScores"] = data["criterionScores"]
        return data

class RankedCandidate(BaseModel):
    rank: int
    teamId: str
    teamName: str
    overallScore: float
    effectiveScore: float
    percentage: float
    confidence: float
    recommendation: str
    isRecommendedFinalist: bool
    conflicts: List[str]
    originalityRisk: str
    criteriaBreakdown: Dict[str, float]

class RankingRequest(BaseModel):
    hackathonId: str
    roundId: str
    finalistCount: int = Field(default=10, ge=1)
    candidates: List[CandidateEvaluation]

class RankingResponse(BaseModel):
    hackathonId: str
    roundId: str
    finalistCount: int
    totalCandidates: int
    finalists: List[RankedCandidate]
    nonFinalists: List[RankedCandidate]
    cutoffScore: float

class CriteriaGap(BaseModel):
    criterion: str
    criterionKey: str
    teamScore: float
    maxScore: float
    finalistAverageScore: float
    gap: float

class WhyNotFinalistRequest(BaseModel):
    teamId: str
    candidate: CandidateEvaluation
    finalists: List[RankedCandidate]
    cutoffScore: float

class WhyNotFinalistResponse(BaseModel):
    teamId: str
    teamName: str
    rank: Optional[int] = None
    cutoffScore: float
    teamScore: float
    overallScore: Optional[float] = None
    scoreGap: float
    criteriaGaps: List[CriteriaGap]
    missingMandatoryCriteria: List[str]
    conflicts: List[str]
    originalityRisk: str
    primaryReason: str
    actionableFeedback: str
    confidence: float

    def model_post_init(self, __context: Any) -> None:
        if self.overallScore is None:
            self.overallScore = self.teamScore
