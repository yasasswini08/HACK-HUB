"""
HackHub AI — Round 2 GitHub Repository Execution & Multi-Agent Evaluation Schemas
"""
from typing import List, Dict, Any, Optional
from pydantic import BaseModel, Field


class MentorAttachmentInput(BaseModel):
    fileName: str = ""
    fileType: str = ""
    extractedText: str = ""


class MentorObservationInput(BaseModel):
    feedbackId: Optional[str] = ""
    mentorId: Optional[str] = ""
    mentorName: Optional[str] = "Assigned Mentor"
    category: Optional[str] = "observation"
    feedbackText: Optional[str] = ""
    concerns: Optional[str] = ""
    suggestions: Optional[str] = ""
    attachmentTexts: List[MentorAttachmentInput] = Field(default_factory=list)
    createdAt: Optional[str] = ""


class RubricCriterionInput(BaseModel):
    criterionKey: Optional[str] = ""
    name: str
    description: Optional[str] = ""
    maxScore: float = 10.0
    weight: float = 0.0
    requiresExecution: Optional[bool] = None


class Round2EvaluationRequest(BaseModel):
    hackathonId: str
    roundId: Optional[str] = ""
    roundNumber: int = 2
    teamId: str
    submissionId: str
    projectTitle: str = ""
    projectDescription: str = ""
    setupInstructions: str = ""
    envDocs: str = ""
    githubLink: str = ""
    branch: str = ""
    commitSha: str = ""
    repoVisibility: str = "public"
    demoLink: str = ""
    techStack: List[str] = Field(default_factory=list)
    problemStatement: Dict[str, Any] = Field(default_factory=dict)
    rubricCriteria: List[RubricCriterionInput] = Field(default_factory=list)
    repoIntelligence: Dict[str, Any] = Field(default_factory=dict)
    executionReport: Dict[str, Any] = Field(default_factory=dict)
    mentorObservations: List[MentorObservationInput] = Field(default_factory=list)
    files: List[Dict[str, Any]] = Field(default_factory=list)


class AttributedFinding(BaseModel):
    title: str
    detail: str
    severity: str = "info"  # critical | high | medium | low | info
    evidenceSource: str = "static_code_analysis"  # verified_execution | static_code_analysis | ai_agent | mentor_observation | team_submission
    fileRef: Optional[str] = ""
    corroborated: Optional[bool] = None


class ClaimedVsImplementedItem(BaseModel):
    feature: str
    claimedInDocs: bool = False
    implementedInCode: str = "missing"  # implemented | partial | missing | stubbed
    executedInRuntime: str = "not_verified"  # verified | failed | not_verified
    coveredByTests: str = "none"  # passed | failed | none
    evidence: str = ""


class Round2CriterionScore(BaseModel):
    criterionKey: str = ""
    criterionName: str
    score: Optional[float] = None
    maxScore: float = 10.0
    weight: float = 0.0
    verified: bool = True
    evaluationBasis: str = "verified_code_and_execution"  # verified_code_and_execution | static_code_only | unverified_execution | insufficient_evidence
    confidence: float = 0.75
    evidenceSource: str = "ai_agent"
    feedback: str = ""
    evidenceReferences: List[str] = Field(default_factory=list)
    limitations: List[str] = Field(default_factory=list)


class AgentVerdictSummary(BaseModel):
    agentName: str
    role: str
    status: str = "completed"  # completed | partial | skipped | error
    analysisMode: str = "heuristic_fallback"  # llm | hybrid_llm_heuristic | heuristic_fallback
    score: Optional[float] = None
    confidence: float = 0.75
    summary: str = ""
    findings: List[AttributedFinding] = Field(default_factory=list)
    metrics: Dict[str, Any] = Field(default_factory=dict)


class Round2EvaluationResponse(BaseModel):
    status: str = "completed"  # completed | partial | failed
    evaluationCompleteness: str = "full"  # full | partial_unverified_execution | insufficient_evidence
    analysisMode: str = "heuristic_fallback"  # llm | hybrid_llm_heuristic | heuristic_fallback
    totalScore: Optional[float] = None
    normalizedScore100: Optional[float] = None
    scoredMax: float = 100.0
    unverifiedMax: float = 0.0
    verifiedCoveragePct: float = 100.0
    confidence: float = 0.75
    recommendation: str = "needs_review"  # advance | hold | needs_review | reject | partial_review
    executiveSummary: str = ""
    overallFeedback: str = ""
    criterionScores: List[Round2CriterionScore] = Field(default_factory=list)
    agentAnalyses: List[AgentVerdictSummary] = Field(default_factory=list)
    agentDisagreements: List[str] = Field(default_factory=list)
    claimedVsImplementedMatrix: List[ClaimedVsImplementedItem] = Field(default_factory=list)
    keyStrengths: List[AttributedFinding] = Field(default_factory=list)
    criticalIssues: List[AttributedFinding] = Field(default_factory=list)
    missingFeatures: List[str] = Field(default_factory=list)
    actionableSuggestions: List[AttributedFinding] = Field(default_factory=list)
    sourceAttributionSummary: Dict[str, int] = Field(default_factory=dict)
    sections: Dict[str, Any] = Field(default_factory=dict)  # Complete 14 structured report sections
