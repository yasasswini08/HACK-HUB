"""
HackHub AI — Evaluation Request/Response Schemas
Pydantic models for strict input validation and structured output.
"""
from __future__ import annotations
from datetime import datetime
from enum import Enum
from typing import Any, Dict, List, Optional
from pydantic import BaseModel, Field


# ── Enums ──────────────────────────────────────

class EvaluationStatus(str, Enum):
    PENDING = "pending"
    RUNNING = "running"
    COMPLETED = "completed"
    FAILED = "failed"
    PARTIAL = "partial"


class CriterionVerdict(str, Enum):
    SATISFIED = "satisfied"
    PARTIALLY_SATISFIED = "partially_satisfied"
    NOT_SATISFIED = "not_satisfied"
    NOT_VERIFIABLE = "not_verifiable"


class RiskLevel(str, Enum):
    LOW = "low"
    MEDIUM = "medium"
    HIGH = "high"
    CRITICAL = "critical"


# ── Problem Analysis ──────────────────────────

class ProblemAnalysisRequest(BaseModel):
    title: str = Field(..., min_length=1)
    problemStatement: str = Field(..., min_length=10)
    domain: str = "general"
    hackathonType: str = "full_stack"


class GeneratedCriterion(BaseModel):
    key: str
    name: str
    description: str
    aiPrompt: str
    category: str = "functional"
    weight: float = 20.0
    maxScore: float = 20.0
    passingScore: float = 0.0
    mandatory: bool = False
    evidenceExpected: str = ""


class ProblemAnalysisResponse(BaseModel):
    requirements: List[str]
    objectives: List[str]
    suggestedCriteria: List[GeneratedCriterion]
    domain: str
    complexity: str


# ── Criteria Validation ───────────────────────

class CriterionInput(BaseModel):
    key: str
    name: str
    description: str = ""
    aiPrompt: str = ""
    weight: float = 20.0
    maxScore: float = 20.0
    passingScore: float = 0.0
    mandatory: bool = False


class CriteriaValidateRequest(BaseModel):
    hackathonId: str
    roundId: str
    criteria: List[CriterionInput]


class CriteriaValidateResponse(BaseModel):
    valid: bool
    errors: List[str] = []
    warnings: List[str] = []
    totalWeight: float = 0.0
    totalMaxScore: float = 0.0


# ── Submission Evaluation ─────────────────────

class SubmissionArtifact(BaseModel):
    title: str = ""
    description: str = ""
    githubLink: str = ""
    videoLink: str = ""
    demoLink: str = ""
    presentationLink: str = ""
    readme: str = ""
    sourceFiles: Dict[str, str] = Field(default_factory=dict)


class EvaluationRequest(BaseModel):
    hackathonId: str
    roundId: str
    teamId: str
    submission: SubmissionArtifact
    criteria: List[CriterionInput]
    problemStatement: str = ""
    problemRequirements: List[str] = Field(default_factory=list)
    validationMode: str = "evaluate_all"
    previousVersionsCount: int = 0


class CriterionResult(BaseModel):
    key: str
    name: str
    score: float
    maxScore: float
    verdict: CriterionVerdict
    evidence: List[str] = Field(default_factory=list)
    explanation: str = ""
    confidence: float = Field(0.0, ge=0.0, le=1.0)
    unverifiedChecks: List[str] = Field(default_factory=list)


class EvaluationResponse(BaseModel):
    status: EvaluationStatus
    teamId: str
    hackathonId: str
    roundId: str
    criterionResults: List[CriterionResult]
    totalScore: float = 0.0
    maxPossibleScore: float = 0.0
    scorePercentage: float = 0.0
    overallVerdict: CriterionVerdict = CriterionVerdict.NOT_VERIFIABLE
    missingRequirements: List[str] = Field(default_factory=list)
    warnings: List[str] = Field(default_factory=list)
    modelName: str = ""
    modelVersion: str = ""
    evaluationTimestamp: datetime = Field(default_factory=datetime.utcnow)
    processingTimeMs: int = 0
    suggestedActions: List[str] = Field(default_factory=list)


# ── Originality Analysis ──────────────────────

class FileContent(BaseModel):
    path: str
    content: str
    language: str = ""


class OriginalityRequest(BaseModel):
    hackathonId: str
    teamId: str
    submissionId: str
    repoMetadata: Dict[str, Any] = Field(default_factory=dict)
    files: List[FileContent] = Field(default_factory=list)
    corpusFiles: List[FileContent] = Field(default_factory=list)


class SimilarityMatch(BaseModel):
    sourceFile: str
    targetFile: str
    targetTeamId: str = ""
    similarityScore: float
    matchType: str  # "code_structure", "token_shingle", "semantic", "boilerplate"
    evidence: str = ""


class OriginalityResponse(BaseModel):
    status: EvaluationStatus
    teamId: str
    overallSimilarityScore: float = 0.0
    riskLevel: RiskLevel = RiskLevel.LOW
    matches: List[SimilarityMatch] = Field(default_factory=list)
    boilerplateMatches: int = 0
    suspiciousMatches: int = 0
    analysisScope: str = ""
    limitations: List[str] = Field(default_factory=list)
    recommendation: str = ""
    modelName: str = ""
    processingTimeMs: int = 0


# ── Ranking ───────────────────────────────────

class RankingCandidate(BaseModel):
    teamId: str
    teamName: str = ""
    totalScore: float
    criterionScores: Dict[str, float] = Field(default_factory=dict)
    aiScore: float = 0.0
    humanScore: float = 0.0


class RankingRequest(BaseModel):
    hackathonId: str
    roundId: str
    finalistCount: int = 10
    candidates: List[RankingCandidate]


class RankedTeam(BaseModel):
    rank: int
    teamId: str
    teamName: str = ""
    totalScore: float
    percentile: float = 0.0
    isFinalist: bool = False
    explanation: str = ""


class RankingResponse(BaseModel):
    status: EvaluationStatus
    rankings: List[RankedTeam]
    cutoffScore: float = 0.0
    finalistCount: int = 0
    totalCandidates: int = 0


# ── Health ────────────────────────────────────

class HealthResponse(BaseModel):
    status: str = "ok"
    service: str = "hackhub-evaluation-agent"
    modelLoaded: bool = False
    modelName: str = ""
    timestamp: datetime = Field(default_factory=datetime.utcnow)
