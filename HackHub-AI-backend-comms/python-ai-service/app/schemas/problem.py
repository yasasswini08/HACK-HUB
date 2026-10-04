from pydantic import BaseModel, Field
from typing import List, Optional
from enum import Enum

class RequirementCategory(str, Enum):
    PROBLEM_RELEVANCE = "problem_relevance"
    FUNCTIONAL = "functional"
    TECHNICAL = "technical"
    PERFORMANCE = "performance"
    ACCURACY = "accuracy"
    CONSTRAINTS = "constraints"
    INNOVATION = "innovation"
    FEASIBILITY = "feasibility"
    IMPACT = "impact"
    SECURITY = "security"
    SCALABILITY = "scalability"

class ExtractedRequirement(BaseModel):
    id: str = Field(..., description="Unique slug for requirement")
    category: RequirementCategory
    description: str
    priority: str = Field(default="high", description="critical | high | medium | low")
    isMandatory: bool = Field(default=False)
    evidenceExpected: str = Field(default="", description="What source code or output serves as proof")

class SuggestedCriterion(BaseModel):
    key: str = Field(..., description="Machine-readable criterion key (e.g. accuracy, api_correctness)")
    name: str = Field(..., description="Human-readable title")
    description: str
    category: RequirementCategory
    weight: int = Field(default=20, ge=1, le=100, description="Percentage or points weight")
    maxScore: int = Field(default=20, ge=1)
    passingScore: int = Field(default=12, ge=0)
    mandatory: bool = Field(default=False)
    evidenceExpected: str
    confidence: float = Field(default=0.85, ge=0.0, le=1.0)

class ProblemAnalysisRequest(BaseModel):
    title: str = Field(..., description="Problem statement title")
    problemStatement: str = Field(..., description="Full description/problem statement text")
    domain: Optional[str] = Field(default="general", description="e.g. Healthcare, FinTech, Frontend, AI/ML")
    hackathonType: Optional[str] = Field(default="full_stack", description="full_stack | frontend | model | backend | custom")

class ProblemAnalysisResponse(BaseModel):
    domain: str
    hackathonType: str
    extractedRequirements: List[ExtractedRequirement]
    suggestedCriteria: List[SuggestedCriterion]
    contextSummary: str
