"""
HackHub AI — Code Execution Analysis Schemas
Defines structured request and response models for analyzing
verified code execution evidence from the sandbox worker.
"""
from typing import List, Dict, Any, Optional
from pydantic import BaseModel, Field, model_validator


class TestSummarySchema(BaseModel):
    __test__ = False
    total: int = 0
    passed: int = 0
    failed: int = 0
    skipped: int = 0
    status: Optional[str] = "pending"
    command: Optional[str] = ""
    durationMs: Optional[int] = 0
    framework: Optional[str] = ""
    exitCode: Optional[int] = None
    failures: List[Dict[str, Any]] = Field(default_factory=list)

    @model_validator(mode="before")
    @classmethod
    def normalize_worker_test_keys(cls, data: Any) -> Any:
        if isinstance(data, dict):
            normalized = dict(data)
            if "totalTests" in normalized and "total" not in normalized:
                normalized["total"] = normalized.get("totalTests", 0) or 0
            if "passedTests" in normalized and "passed" not in normalized:
                normalized["passed"] = normalized.get("passedTests", 0) or 0
            if "failedTests" in normalized and "failed" not in normalized:
                normalized["failed"] = normalized.get("failedTests", 0) or 0
            if "skippedTests" in normalized and "skipped" not in normalized:
                normalized["skipped"] = normalized.get("skippedTests", 0) or 0
            return normalized
        return data

    @property
    def totalTests(self) -> int:
        return self.total

    @property
    def passedTests(self) -> int:
        return self.passed

    @property
    def failedTests(self) -> int:
        return self.failed

    @property
    def skippedTests(self) -> int:
        return self.skipped


class BuildSummarySchema(BaseModel):
    status: str = "pending"
    command: Optional[str] = ""
    durationMs: Optional[int] = 0
    exitCode: Optional[int] = None
    outputSummary: Optional[str] = ""
    errors: List[str] = Field(default_factory=list)
    warnings: List[str] = Field(default_factory=list)


class RuntimeSummarySchema(BaseModel):
    status: str = "pending"
    port: Optional[int] = None
    healthCheckStatus: Optional[str] = "pending"
    reachabilityUrl: Optional[str] = ""
    startupDurationMs: Optional[int] = 0
    exitCode: Optional[int] = None
    errors: List[str] = Field(default_factory=list)


class ExecutionEvidenceSchema(BaseModel):
    runtimeAdapter: Optional[str] = ""
    language: Optional[str] = ""
    framework: Optional[str] = ""
    packageManager: Optional[str] = ""
    installResult: Optional[Dict[str, Any]] = None
    buildResult: Optional[BuildSummarySchema] = Field(default_factory=BuildSummarySchema)
    testResult: Optional[TestSummarySchema] = Field(default_factory=TestSummarySchema)
    runtimeResult: Optional[RuntimeSummarySchema] = Field(default_factory=RuntimeSummarySchema)
    smokeTestResult: Optional[Dict[str, Any]] = None
    screenshotsCount: int = 0
    screenshots: List[Dict[str, Any]] = Field(default_factory=list)
    artifactsCount: int = 0
    limitations: List[str] = Field(default_factory=list)
    logsSummary: Optional[str] = ""


class CodeExecutionAnalysisRequest(BaseModel):
    hackathon_id: str
    round_id: Optional[str] = ""
    round_number: Optional[int] = 2
    team_id: str
    submission_id: str
    project_title: str
    project_description: str
    problem_statement: Optional[Dict[str, Any]] = Field(default_factory=dict)
    tech_stack: List[str] = Field(default_factory=list)
    github_link: Optional[str] = ""
    demo_link: Optional[str] = ""
    setup_instructions: Optional[str] = ""
    env_docs: Optional[str] = ""
    branch: Optional[str] = ""
    commit_sha: Optional[str] = ""
    execution_evidence: ExecutionEvidenceSchema


class CriterionSuggestionSchema(BaseModel):
    criterionName: str
    suggestedScore: float
    maxScore: float = 10.0
    reasoning: str
    confidence: str = "medium"  # high | medium | low
    evidenceReferences: List[str] = Field(default_factory=list)
    limitations: Optional[str] = ""


class CodeExecutionAnalysisResponse(BaseModel):
    status: str = "completed"
    summary: str
    alignmentScore: Optional[float] = None
    confidence: str = "medium"
    criterionSuggestions: List[CriterionSuggestionSchema] = Field(default_factory=list)
    observedStrengths: List[str] = Field(default_factory=list)
    observedRisks: List[str] = Field(default_factory=list)
    limitationsAndMissingEvidence: List[str] = Field(default_factory=list)
    disclaimer: str = (
        "AI evaluation is strictly advisory based on verified sandbox evidence. "
        "The presiding judge has full autonomy and final scoring authority."
    )
