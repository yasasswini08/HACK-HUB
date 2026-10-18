"""
HackHub AI — Multi-Agent Evaluation Schemas
Defines structured report schemas for:
  - Problem Understanding Agent (Agent A)
  - Model & Code Evaluation Agent (Agent B)
  - UI & Prototype Evaluation Agent (Agent C)
  - Shared Originality & Provenance Engine
  - Consolidated Evaluation Report
"""
from pydantic import BaseModel, Field
from typing import List, Dict, Any, Optional
from enum import Enum


# ── Common Enums ──────────────────────────────────

class AgentStatus(str, Enum):
    NOT_STARTED = "not_started"
    QUEUED = "queued"
    RUNNING = "running"
    COMPLETED = "completed"
    PARTIALLY_COMPLETED = "partially_completed"
    FAILED = "failed"
    NOT_APPLICABLE = "not_applicable"


class VerificationStatus(str, Enum):
    VERIFIED = "VERIFIED"
    PARTIALLY_VERIFIED = "PARTIALLY_VERIFIED"
    UNVERIFIED = "UNVERIFIED"
    FAILED = "FAILED"
    NOT_ASSESSED = "NOT_ASSESSED"


class OriginalityStatus(str, Enum):
    NOT_STARTED = "not_started"
    IN_PROGRESS = "in_progress"
    COMPLETED_NO_MATCH = "completed_no_significant_match"
    POTENTIAL_SIMILARITY = "potential_similarity_detected"
    INCONCLUSIVE = "inconclusive"
    FAILED = "failed"


class TestRunStatus(str, Enum):
    QUEUED = "queued"
    PREPARING = "preparing"
    INSTALLING_DEPS = "installing_dependencies"
    BUILDING = "building"
    STARTING_SERVICES = "starting_services"
    WAITING_READINESS = "waiting_for_readiness"
    RUNNING_TESTS = "running_tests"
    BROWSER_TESTING = "browser_testing"
    COLLECTING_EVIDENCE = "collecting_evidence"
    COMPLETED = "completed"
    COMPLETED_WITH_FAILURES = "completed_with_failures"
    BLOCKED = "blocked"
    FAILED = "failed"
    CANCELLED = "cancelled"
    TIMED_OUT = "timed_out"


# ── Agent A: Problem Understanding ────────────────

class RequirementItem(BaseModel):
    """A single extracted requirement from the problem statement."""
    id: str = Field(..., description="Stable criterion identifier e.g. REQ-001")
    description: str
    category: str = Field(default="functional", description="functional|technical|data|ui|security|performance")
    is_mandatory: bool = False
    expected_deliverables: str = ""
    verification_method: str = "STATIC_ANALYSIS"


class AlignmentFinding(BaseModel):
    """A finding about problem-solution alignment."""
    requirement_id: str
    alignment: str = Field(..., description="strong|partial|weak|missing|contradictory")
    evidence: str = ""
    explanation: str = ""
    confidence: float = 0.0


class ProblemUnderstandingReport(BaseModel):
    """Agent A output: Problem understanding and alignment analysis."""
    agent_status: AgentStatus = AgentStatus.NOT_STARTED
    agent_version: str = "1.0.0"
    execution_time_ms: int = 0

    # Problem analysis
    problem_summary: str = ""
    target_users: List[str] = Field(default_factory=list)
    required_features: List[str] = Field(default_factory=list)
    constraints: List[str] = Field(default_factory=list)
    expected_deliverables: List[str] = Field(default_factory=list)

    # Structured requirement checklist
    requirement_checklist: List[RequirementItem] = Field(default_factory=list)

    # Alignment findings
    alignment_findings: List[AlignmentFinding] = Field(default_factory=list)
    overall_alignment: str = Field(default="not_assessed", description="strong|partial|weak|not_assessed")

    # Gaps and concerns
    missing_requirements: List[str] = Field(default_factory=list)
    unsupported_claims: List[str] = Field(default_factory=list)
    contradictions: List[str] = Field(default_factory=list)

    # Evidence and scoring
    evidence_references: List[str] = Field(default_factory=list)
    criterion_scores: List[Dict[str, Any]] = Field(default_factory=list)

    # Originality observations from shared engine
    originality_observations: List[str] = Field(default_factory=list)

    # Meta
    confidence: float = 0.0
    limitations: List[str] = Field(default_factory=list)
    recommendations: List[str] = Field(default_factory=list)
    judge_questions: List[str] = Field(default_factory=list)


# ── Agent B: Model & Code Evaluation ─────────────

class StaticAnalysisFinding(BaseModel):
    """A finding from static code analysis."""
    file_path: str = ""
    line_range: str = ""
    finding_type: str = ""  # e.g. hardcoded_data, placeholder, security_risk
    severity: str = "medium"
    description: str = ""
    evidence: str = ""


class FeatureVerification(BaseModel):
    """Whether a claimed feature is verified or not."""
    feature: str
    status: VerificationStatus = VerificationStatus.UNVERIFIED
    evidence: str = ""
    source_ref: str = ""


class BuildTestResult(BaseModel):
    """Result from build or test execution."""
    command: str = ""
    exit_code: int = -1
    duration_ms: int = 0
    status: str = "not_run"
    stdout_snippet: str = ""
    stderr_snippet: str = ""
    tests_passed: int = 0
    tests_failed: int = 0
    tests_skipped: int = 0


class MLMetrics(BaseModel):
    """ML model evaluation metrics."""
    model_name: str = ""
    architecture_type: str = ""
    artifact_found: bool = False
    artifact_path: Optional[str] = None
    is_mock: bool = False
    mock_evidence: Optional[str] = None
    dataset_referenced: Optional[str] = None
    metrics: Dict[str, Any] = Field(default_factory=dict)
    verified_accuracy: Optional[float] = None
    unverified_claims: List[str] = Field(default_factory=list)
    limitations: List[str] = Field(default_factory=list)


class ModelCodeReport(BaseModel):
    """Agent B output: Model & code evaluation report."""
    agent_status: AgentStatus = AgentStatus.NOT_STARTED
    agent_version: str = "1.0.0"
    execution_time_ms: int = 0

    # Technical summary
    technical_summary: str = ""
    detected_languages: List[str] = Field(default_factory=list)
    detected_frameworks: List[str] = Field(default_factory=list)
    code_files_count: int = 0
    project_structure_quality: str = ""

    # Static analysis
    static_findings: List[StaticAnalysisFinding] = Field(default_factory=list)

    # Feature verification against requirement checklist
    verified_features: List[FeatureVerification] = Field(default_factory=list)

    # Build and test results
    build_results: List[BuildTestResult] = Field(default_factory=list)
    overall_build_status: str = "not_run"

    # ML/Model evaluation
    ml_metrics: List[MLMetrics] = Field(default_factory=list)

    # Criterion scores and reasoning
    criterion_scores: List[Dict[str, Any]] = Field(default_factory=list)

    # Originality findings from shared engine
    originality_findings: List[str] = Field(default_factory=list)

    # Security and reliability
    security_issues: List[str] = Field(default_factory=list)
    reliability_concerns: List[str] = Field(default_factory=list)

    # Missing requirements from Agent A's checklist
    missing_requirements: List[str] = Field(default_factory=list)

    # Evidence
    evidence_references: List[str] = Field(default_factory=list)

    # Meta
    confidence: float = 0.0
    limitations: List[str] = Field(default_factory=list)
    recommendations: List[str] = Field(default_factory=list)


# ── Agent C: UI & Prototype Evaluation ────────────

class UIFinding(BaseModel):
    """A finding from UI/prototype evaluation."""
    criterion: str = ""
    status: VerificationStatus = VerificationStatus.UNVERIFIED
    description: str = ""
    evidence: str = ""
    screenshot_ref: Optional[str] = None


class BrowserTestResult(BaseModel):
    """Result from browser testing."""
    test_name: str = ""
    status: str = "not_run"
    url_tested: str = ""
    details: str = ""
    console_errors: List[str] = Field(default_factory=list)
    network_errors: List[str] = Field(default_factory=list)
    screenshot_ref: Optional[str] = None
    duration_ms: int = 0



class UIPrototypeReport(BaseModel):
    """Agent C output: UI & prototype evaluation report."""
    agent_status: AgentStatus = AgentStatus.NOT_STARTED
    agent_version: str = "1.0.0"
    execution_time_ms: int = 0

    # UI summary
    ui_summary: str = ""
    has_frontend: bool = False
    frontend_framework: str = ""
    demo_url: Optional[str] = None

    # UI criteria evaluation
    ui_findings: List[UIFinding] = Field(default_factory=list)

    # Browser test results
    browser_tests: List[BrowserTestResult] = Field(default_factory=list)
    browser_test_status: str = "not_run"

    # Screenshots and evidence
    screenshots: List[str] = Field(default_factory=list)
    console_errors: List[str] = Field(default_factory=list)
    network_errors: List[str] = Field(default_factory=list)

    # Criterion scores
    criterion_scores: List[Dict[str, Any]] = Field(default_factory=list)

    # Originality observations
    originality_observations: List[str] = Field(default_factory=list)

    # Missing user flows
    missing_user_flows: List[str] = Field(default_factory=list)

    # Accessibility
    accessibility_findings: List[str] = Field(default_factory=list)

    # Evidence
    evidence_references: List[str] = Field(default_factory=list)

    # Meta
    confidence: float = 0.0
    limitations: List[str] = Field(default_factory=list)
    recommendations: List[str] = Field(default_factory=list)


# ── Shared Originality & Provenance Engine ────────

class SimilarityMatch(BaseModel):
    """A detected similarity match."""
    source_file: str = ""
    matched_file: str = ""
    matched_source: str = ""
    matched_source_url: Optional[str] = None
    similarity_score: float = 0.0
    method: str = ""
    is_boilerplate: bool = False
    evidence_excerpt: str = ""


class OriginalityReport(BaseModel):
    """Shared originality and provenance report."""
    status: OriginalityStatus = OriginalityStatus.NOT_STARTED
    engine_version: str = "1.0.0"
    execution_time_ms: int = 0

    # Sources actually checked
    sources_checked: List[Dict[str, str]] = Field(default_factory=list,
        description="List of {type, name, url, status} for each source")
    coverage_description: str = ""

    # Similarity methods used
    methods_used: List[str] = Field(default_factory=list)

    # Matches found
    matches: List[SimilarityMatch] = Field(default_factory=list)
    max_similarity_score: float = 0.0
    avg_similarity_score: float = 0.0

    # Boilerplate and licensed components
    boilerplate_exclusions: List[str] = Field(default_factory=list)
    licensed_components: List[str] = Field(default_factory=list)

    # Substantive modifications
    substantive_modifications: List[str] = Field(default_factory=list)

    # Git history observations
    git_history_observations: List[str] = Field(default_factory=list)

    # Risk assessment
    risk_level: str = "low"
    risk_explanation: str = ""

    # Missing evidence and limitations
    missing_evidence: List[str] = Field(default_factory=list)
    limitations: List[str] = Field(default_factory=list)

    # Judge follow-up
    judge_questions: List[str] = Field(default_factory=list)

    # Timestamps
    checked_at: Optional[str] = None


# ── Safe Test Run Record ──────────────────────────

class TestRunRecord(BaseModel):
    """Record of a safe project execution test run."""
    test_run_id: str = ""
    submission_version_hash: str = ""
    status: TestRunStatus = TestRunStatus.QUEUED

    # Detected runtime
    detected_runtime: str = ""
    detected_scripts: List[str] = Field(default_factory=list)

    # Executed commands
    commands_executed: List[BuildTestResult] = Field(default_factory=list)

    # Timing
    start_time: Optional[str] = None
    end_time: Optional[str] = None
    duration_ms: int = 0

    # Results
    build_status: str = "not_run"
    health_check_results: List[Dict[str, Any]] = Field(default_factory=list)
    api_test_results: List[Dict[str, Any]] = Field(default_factory=list)
    browser_test_results: List[BrowserTestResult] = Field(default_factory=list)

    # Evidence
    screenshots: List[str] = Field(default_factory=list)
    console_errors: List[str] = Field(default_factory=list)
    network_errors: List[str] = Field(default_factory=list)
    log_excerpts: List[str] = Field(default_factory=list)

    # Skipped/blocked
    skipped_tests: List[Dict[str, str]] = Field(default_factory=list)
    blocked_reasons: List[str] = Field(default_factory=list)

    # Sandbox info
    sandbox_config: str = ""
    cleanup_status: str = "pending"


# ── Consolidated Report ──────────────────────────

class ConsolidatedReport(BaseModel):
    """Final consolidated evaluation report combining all agents."""
    job_id: str = ""
    hackathon_id: str = ""
    team_id: str = ""
    submission_id: str = ""
    submission_version_hash: str = ""

    # Agent reports
    problem_understanding: ProblemUnderstandingReport = Field(default_factory=ProblemUnderstandingReport)
    model_code: ModelCodeReport = Field(default_factory=ModelCodeReport)
    ui_prototype: UIPrototypeReport = Field(default_factory=UIPrototypeReport)

    # Shared reports
    originality: OriginalityReport = Field(default_factory=OriginalityReport)
    test_run: TestRunRecord = Field(default_factory=TestRunRecord)

    # Consolidated findings
    key_strengths: List[str] = Field(default_factory=list)
    critical_weaknesses: List[str] = Field(default_factory=list)
    requirement_coverage_pct: float = 0.0
    verified_findings: List[str] = Field(default_factory=list)
    unverified_claims: List[str] = Field(default_factory=list)
    failed_tests: List[str] = Field(default_factory=list)
    originality_evidence: List[str] = Field(default_factory=list)

    # Scores
    agent_scores: Dict[str, float] = Field(default_factory=dict)
    rubric_scores: List[Dict[str, Any]] = Field(default_factory=list)
    total_score: float = 0.0
    max_total_score: float = 100.0
    percentage: float = 0.0

    # Recommendation
    recommendation: str = "needs_manual_review"
    overall_confidence: float = 0.0

    # Areas needing human investigation
    human_review_areas: List[str] = Field(default_factory=list)

    # Meta
    evaluation_type: str = "fullstack"
    applicable_agents: List[str] = Field(default_factory=list)
    timestamp: str = ""
    execution_time_ms: int = 0
    idea_evaluation: Optional[Dict[str, Any]] = None


# ── Multi-Agent Evaluation Request ────────────────

class MultiAgentEvaluationRequest(BaseModel):
    """Request to run multi-agent evaluation."""
    hackathon_id: str
    round_id: str
    team_id: str
    submission_id: Optional[str] = ""
    target_commit_sha: Optional[str] = ""

    # Domain and round info
    hackathon_type: str = "full_stack"
    delivery_mode: str = "online"
    round_number: int = 1
    round_title: str = ""
    evaluation_type: str = "fullstack"

    # Submission data
    submission: Dict[str, Any] = Field(default_factory=dict)

    # Problem statement
    problem_statement: Optional[Dict[str, Any]] = None

    # Rubric criteria
    criteria: Optional[List[Dict[str, Any]]] = None

    # Corpus for originality checking
    corpus_submissions: Optional[List[Dict[str, Any]]] = None

    # Ground truth for validation
    ground_truth_set: Optional[List[Dict[str, Any]]] = None
