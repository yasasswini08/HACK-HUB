from pydantic import BaseModel, Field
from typing import List, Optional, Dict, Any
from enum import Enum
from app.schemas.evidence import EvidenceItem, EvidenceType
from app.schemas.problem import SuggestedCriterion

class ValidationMode(str, Enum):
    EVALUATE_ALL = "evaluate_all"
    FAIL_FAST = "fail_fast"

class Recommendation(str, Enum):
    ADVANCE = "ADVANCE"
    HOLD = "HOLD"
    ELIMINATE = "ELIMINATE"
    MANUAL_REVIEW = "MANUAL_REVIEW"

class CriterionEvaluationResult(BaseModel):
    criterion: str = Field(..., description="Criterion name")
    criterionKey: Optional[str] = Field(default="", description="Machine-readable key")
    score: Optional[float] = Field(default=None, ge=0)
    maxScore: float = Field(default=100.0, ge=1)
    passingScore: float = Field(default=0)
    passed: bool = True
    mandatory: bool = False
    confidence: float = Field(default=0.85, ge=0.0, le=1.0)
    evidence: List[Any] = Field(default_factory=list)
    evidenceType: EvidenceType = Field(default=EvidenceType.OBSERVED)
    strengths: List[str] = Field(default_factory=list)
    concerns: List[str] = Field(default_factory=list)
    missingRequirements: List[str] = Field(default_factory=list)
    explanation: Optional[str] = Field(default="", description="Detailed justification with evidence citations")

    def model_post_init(self, __context: Any) -> None:
        if not self.criterionKey:
            self.criterionKey = self.criterion.lower().replace(" ", "_")
        # normalize evidence list
        norm_evidence = []
        for e in self.evidence:
            if isinstance(e, str):
                norm_evidence.append(EvidenceItem(excerpt=e, evidenceType=self.evidenceType))
            elif isinstance(e, dict):
                norm_evidence.append(EvidenceItem(**e))
            elif isinstance(e, EvidenceItem):
                norm_evidence.append(e)
        self.evidence = norm_evidence

class SubmissionFile(BaseModel):
    path: str
    content: str
    size: Optional[int] = None

class SubmissionPayload(BaseModel):
    title: str
    description: str
    githubLink: Optional[str] = ""
    demoLink: Optional[str] = ""
    presentationLink: Optional[str] = ""
    videoLink: Optional[str] = ""
    files: Optional[List[SubmissionFile]] = Field(default_factory=list)
    readmeContent: Optional[str] = ""
    commitCount: Optional[int] = 0
    commitHistory: Optional[List[Dict[str, Any]]] = Field(default_factory=list)
    presentationFormat: Optional[str] = ""
    presentationExtractionStatus: Optional[str] = ""
    presentationExtractionErrors: Optional[List[str]] = Field(default_factory=list)
    presentationExtractedText: Optional[str] = ""
    pdf_bytes_b64: Optional[str] = None
    pptx_bytes_b64: Optional[str] = None
    ppt_bytes_b64: Optional[str] = None

class ScreeningRequest(BaseModel):
    hackathonId: str
    roundId: str
    teamId: str
    submission: SubmissionPayload
    criteria: List[SuggestedCriterion]
    validationMode: ValidationMode = Field(default=ValidationMode.EVALUATE_ALL)
    previousVersionsCount: int = Field(default=0)

class ScreeningResponse(BaseModel):
    teamId: str
    hackathonId: str
    roundId: str
    status: str = Field(..., description="PASSED | FAILED | MANUAL_REVIEW_REQUIRED")
    recommendation: Recommendation
    totalScore: float
    maxTotalScore: float
    percentage: float
    overallConfidence: float
    validationModeUsed: ValidationMode
    failedCriterion: Optional[str] = None
    failureReason: Optional[str] = None
    howToFix: Optional[str] = None
    criteriaScores: List[CriterionEvaluationResult]
    conflicts: List[str] = Field(default_factory=list)
    manualReviewReasons: List[str] = Field(default_factory=list)
    executionTimeMs: int = 0
    evaluationTimestamp: str
