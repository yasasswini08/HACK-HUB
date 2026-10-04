from pydantic import BaseModel, Field
from typing import List, Optional, Dict, Any
from enum import Enum

class OriginalityRiskLevel(str, Enum):
    LOW = "LOW"
    POTENTIAL_SIMILARITY = "POTENTIAL_SIMILARITY"
    HIGH_SIMILARITY_RISK = "HIGH_SIMILARITY_RISK"
    PROVENANCE_CONCERN = "PROVENANCE_CONCERN"
    MANUAL_REVIEW_REQUIRED = "MANUAL_REVIEW_REQUIRED"

class SimilarityMatch(BaseModel):
    file: str
    matchedSource: str
    matchedFile: Optional[str] = None
    similarityScore: float = Field(..., ge=0.0, le=100.0)
    matchedTokens: int = 0
    totalTokens: int = 0
    evidenceExcerpt: str
    confidence: float = Field(default=0.85, ge=0.0, le=1.0)
    provenanceNotes: Optional[str] = None

class RepositoryMetadata(BaseModel):
    repoName: Optional[str] = ""
    isFork: bool = False
    forkParent: Optional[str] = None
    createdAt: Optional[str] = None
    pushedAt: Optional[str] = None
    commitCount: int = 0
    authorCount: int = 1
    hasSingleBulkCommit: bool = False

class OriginalityRequest(BaseModel):
    hackathonId: str
    teamId: str
    submissionId: str
    repoMetadata: Optional[RepositoryMetadata] = None
    files: List[Dict[str, str]] = Field(..., description="List of {path: str, content: str}")
    corpusFiles: Optional[List[Dict[str, Any]]] = Field(
        default_factory=list,
        description="Cross-submission comparison files from other teams in the hackathon"
    )

class OriginalityResponse(BaseModel):
    teamId: str
    riskLevel: OriginalityRiskLevel
    maxSimilarityPercentage: float
    averageSimilarityPercentage: float
    provenanceConcern: bool
    matches: List[SimilarityMatch]
    anomalyFlags: List[str]
    summary: str
    recommendation: str
    confidence: float
