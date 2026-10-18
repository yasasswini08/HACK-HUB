from pydantic import BaseModel, Field
from typing import List, Dict, Any, Optional
from enum import Enum
from app.schemas.evidence import EvidenceItem, EvidenceType
from app.schemas.problem import SuggestedCriterion, ExtractedRequirement, RequirementCategory
from app.schemas.screening import Recommendation

class JobStatus(str, Enum):
    QUEUED = "QUEUED"
    FETCHING_SOURCE = "FETCHING_SOURCE"
    ANALYZING = "ANALYZING"
    BUILDING = "BUILDING"
    TESTING = "TESTING"
    VALIDATING_CLAIMS = "VALIDATING_CLAIMS"
    GENERATING_REPORT = "GENERATING_REPORT"
    COMPLETED = "COMPLETED"
    FAILED = "FAILED"
    BLOCKED = "BLOCKED"
    PARTIALLY_COMPLETED = "PARTIALLY_COMPLETED"

class FindingSeverity(str, Enum):
    CRITICAL = "CRITICAL"
    HIGH = "HIGH"
    MEDIUM = "MEDIUM"
    LOW = "LOW"
    INFORMATIONAL = "INFORMATIONAL"

class RequirementVerificationStatus(str, Enum):
    VERIFIED = "VERIFIED"
    PARTIALLY_VERIFIED = "PARTIALLY_VERIFIED"
    UNVERIFIED = "UNVERIFIED"
    FAILED = "FAILED"
    NOT_APPLICABLE = "NOT_APPLICABLE"

class EvaluationTarget(BaseModel):
    hackathonId: str
    teamId: str
    submissionId: Optional[str] = ""
    problemStatementId: Optional[str] = ""
    problemStatementTitle: Optional[str] = ""
    problemStatementVersion: Optional[int] = 1
    repositoryUrl: Optional[str] = ""
    commitSha: Optional[str] = ""
    submittedAt: Optional[str] = ""
    sourceArchiveHash: Optional[str] = ""
    environment: str = Field(default="HackHub Autonomous Sandbox v1 (isolated)")

class ExecutiveSummary(BaseModel):
    projectObjective: str = Field(..., description="Summary of what the project attempts to solve")
    verifiedCapabilities: List[str] = Field(default_factory=list, description="Concrete capabilities confirmed by code/tests")
    majorGaps: List[str] = Field(default_factory=list, description="Missing features, broken flows, or failing checks")
    unverifiedClaims: List[str] = Field(default_factory=list, description="Claims made in README/demo without code evidence")
    overallLimitations: List[str] = Field(default_factory=list, description="Explicit boundaries of this automated evaluation")

class RequirementMatrixEntry(BaseModel):
    requirementId: str
    originalRequirement: str
    category: str
    status: RequirementVerificationStatus
    sourceRefs: List[str] = Field(default_factory=list, description="File paths and line numbers")
    verificationMethod: str = Field(..., description="STATIC_ANALYSIS | TEST_EXECUTION | RUNTIME_ASSERTION | METRIC_CALCULATION")
    actualResult: str = Field(..., description="Observed outcome or metric")
    evidenceRefs: List[EvidenceItem] = Field(default_factory=list)
    limitations: Optional[str] = None
    suggestedScore: float = 0.0
    maxScore: float = 20.0

class CommandExecutionRecord(BaseModel):
    command: str
    exitCode: int
    durationMs: int = 0
    stdoutSnippet: str = ""
    stderrSnippet: str = ""
    status: str = Field(default="PASSED", description="PASSED | FAILED | TIMED_OUT | BLOCKED | SKIPPED")

class BuildAndExecutionReport(BaseModel):
    overallStatus: str = Field(..., description="PASSED | FAILED | BLOCKED | NO_TESTS_FOUND | NOT_RUN")
    commandsExecuted: List[CommandExecutionRecord] = Field(default_factory=list)
    totalTests: int = 0
    testsPassed: int = 0
    testsFailed: int = 0
    testsSkipped: int = 0
    detectedFramework: Optional[str] = None
    logsSanitized: bool = True
    limitations: List[str] = Field(default_factory=list)

class AlgorithmInspection(BaseModel):
    name: str
    claimedBehavior: str
    observedCodePath: str
    inputsOutputsVerified: bool
    isFunctional: bool
    limitations: str

class ModelInspection(BaseModel):
    name: str
    artifactFound: bool
    artifactPath: Optional[str] = None
    architectureType: str
    isMockOrHardcoded: bool = False
    mockEvidence: Optional[str] = None
    datasetReferenced: Optional[str] = None
    independentMetrics: Dict[str, Any] = Field(default_factory=dict)
    verifiedAccuracy: Optional[float] = None
    unverifiedClaims: List[str] = Field(default_factory=list)

class AlgorithmAndModelReport(BaseModel):
    algorithmsInspected: List[AlgorithmInspection] = Field(default_factory=list)
    modelsInspected: List[ModelInspection] = Field(default_factory=list)
    independentMetricsSummary: Dict[str, Any] = Field(default_factory=dict)
    limitations: List[str] = Field(default_factory=list)

class OriginalitySummary(BaseModel):
    similarityPercentage: float = 0.0
    riskLevel: str = "LOW"
    matchedFilesCount: int = 0
    boilerplateDetected: bool = False
    confidence: float = 0.85
    methodology: str = "AST Shingle N-Gram Analysis"
    limitations: str = "Evaluated against authorized repository corpus"

class Finding(BaseModel):
    id: str
    severity: FindingSeverity
    title: str
    description: str
    supportingEvidence: str
    impact: str
    recommendedReview: str

class AutonomousEvaluationRequest(BaseModel):
    hackathonId: str
    roundId: str
    teamId: str
    submissionId: Optional[str] = ""
    targetCommitSha: Optional[str] = ""
    evaluationType: Optional[str] = "fullstack"
    roundTitle: Optional[str] = ""
    roundNumber: Optional[int] = 1
    submission: Dict[str, Any]
    problemStatement: Optional[Dict[str, Any]] = None
    criteria: Optional[List[Dict[str, Any]]] = None
    validationMode: Optional[str] = "evaluate_all"
    groundTruthEvaluationSet: Optional[List[Dict[str, Any]]] = None
    corpusSubmissions: Optional[List[Dict[str, Any]]] = None

class AutonomousEvaluationReport(BaseModel):
    jobId: str
    status: JobStatus
    evaluationTarget: EvaluationTarget
    executiveSummary: ExecutiveSummary
    requirementsMatrix: List[RequirementMatrixEntry] = Field(default_factory=list)
    buildAndExecution: BuildAndExecutionReport
    algorithmAndModel: AlgorithmAndModelReport
    originality: OriginalitySummary
    findings: List[Finding] = Field(default_factory=list)
    criteriaScores: List[Dict[str, Any]] = Field(default_factory=list)
    totalScore: float = 0.0
    maxTotalScore: float = 100.0
    percentage: float = 0.0
    recommendation: str = "needs_manual_review"
    overallConfidence: float = 0.85
    executionTimeMs: int = 0
    reproducibility: Dict[str, Any] = Field(default_factory=dict)
    limitations: List[str] = Field(default_factory=list)
    timestamp: str
