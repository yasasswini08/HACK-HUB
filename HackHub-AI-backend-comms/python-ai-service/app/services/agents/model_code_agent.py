"""
HackHub AI — Agent B: Model & Code Evaluation Agent
Analyzes source code, model implementation, technical quality, and verified functionality.

Responsibilities:
  1. Assess project structure, modularity, and implementation completeness
  2. Detect hardcoded demo data, placeholders, and mock responses
  3. Evaluate dependency management and security
  4. Verify features against Agent A's requirement checklist
  5. Run safe build and test execution
  6. Evaluate ML models where applicable
  7. Incorporate originality and safe execution findings
"""
import re
import time
import logging
from typing import List, Dict, Any, Optional

from app.schemas.multi_agent import (
    ModelCodeReport,
    StaticAnalysisFinding,
    FeatureVerification,
    BuildTestResult,
    MLMetrics,
    AgentStatus,
    VerificationStatus,
    RequirementItem,
)
from app.services.autonomous_agent.repo_inspector import repo_inspector
from app.services.autonomous_agent.sandbox_runner import sandbox_runner
from app.services.autonomous_agent.algorithm_model_validator import algorithm_model_validator

logger = logging.getLogger(__name__)


class ModelCodeAgent:
    """
    Agent B: Analyzes source code, model implementation,
    technical quality, and functional verification.
    """

    async def evaluate(
        self,
        submission: Dict[str, Any],
        requirement_checklist: Optional[List[RequirementItem]] = None,
        criteria: Optional[List[Dict[str, Any]]] = None,
        originality_findings: Optional[List[str]] = None,
    ) -> ModelCodeReport:
        t0 = time.time()
        report = ModelCodeReport(agent_status=AgentStatus.RUNNING)

        try:
            raw_files = submission.get("files", [])
            readme_content = submission.get("readmeContent", submission.get("description", ""))

            if not raw_files:
                report.technical_summary = "No source files were provided for code analysis."
                report.limitations.append("No repository files accessible — code analysis blocked")
                report.confidence = 0.1
                report.agent_status = AgentStatus.PARTIALLY_COMPLETED
                report.execution_time_ms = max(1, int((time.time() - t0) * 1000))
                return report

            # ── 1. Static Repository Inspection ──
            repo_result = repo_inspector.inspect(raw_files, readme_content)

            report.detected_languages = repo_result.languages_detected
            report.detected_frameworks = repo_result.frameworks_detected
            report.code_files_count = repo_result.code_files_count

            report.technical_summary = (
                f"Repository contains {repo_result.code_files_count} code files "
                f"across {', '.join(repo_result.languages_detected) or 'unknown'} languages. "
                f"Frameworks: {', '.join(repo_result.frameworks_detected) or 'none detected'}. "
                f"Test files: {len(repo_result.test_files)}. "
                f"Entry points: {', '.join(repo_result.entry_points[:3]) or 'none detected'}."
            )

            # ── 2. Static Analysis Findings ──
            static_findings = self._run_static_analysis(repo_result, raw_files)
            report.static_findings = static_findings

            # ── 3. Project Structure Quality ──
            report.project_structure_quality = self._assess_structure(repo_result)

            # ── 4. Feature Verification against requirement checklist ──
            if requirement_checklist:
                verified_features = self._verify_features(
                    requirement_checklist, repo_result, raw_files
                )
                report.verified_features = verified_features

            # ── 5. Build and Test Execution ──
            build_report = sandbox_runner.execute_verification(
                files=raw_files,
                detected_test_files=repo_result.test_files,
                detected_frameworks=repo_result.test_frameworks,
            )
            report.overall_build_status = build_report.overallStatus

            for cmd in build_report.commandsExecuted:
                report.build_results.append(BuildTestResult(
                    command=cmd.command,
                    exit_code=cmd.exitCode,
                    duration_ms=cmd.durationMs,
                    status=cmd.status,
                    stdout_snippet=cmd.stdoutSnippet,
                    stderr_snippet=cmd.stderrSnippet,
                    tests_passed=0,
                    tests_failed=0,
                    tests_skipped=0,
                ))

            # ── 6. ML/Model Evaluation ──
            if repo_result.has_ml_libraries or repo_result.model_loading_code:
                algo_report = algorithm_model_validator.validate(
                    repo_result=repo_result,
                    readme_content=readme_content,
                    problem_requirements=[],
                    ground_truth_set=None,
                )
                for model in algo_report.modelsInspected:
                    report.ml_metrics.append(MLMetrics(
                        model_name=model.name,
                        architecture_type=model.architectureType,
                        artifact_found=model.artifactFound,
                        artifact_path=model.artifactPath,
                        is_mock=model.isMockOrHardcoded,
                        mock_evidence=model.mockEvidence,
                        dataset_referenced=model.datasetReferenced,
                        metrics=model.independentMetrics,
                        verified_accuracy=model.verifiedAccuracy,
                        unverified_claims=model.unverifiedClaims,
                    ))

            # ── 7. Security & Reliability Analysis ──
            report.security_issues = self._detect_security_issues(raw_files)
            report.reliability_concerns = self._detect_reliability_issues(repo_result)

            # ── 8. Criterion Scoring ──
            if criteria:
                report.criterion_scores = self._compute_criterion_scores(
                    criteria, repo_result, build_report, report.ml_metrics, report.static_findings
                )

            # ── 9. Originality findings ──
            if originality_findings:
                report.originality_findings = originality_findings

            # ── 10. Missing requirements ──
            if requirement_checklist and report.verified_features:
                missing = [
                    f"{vf.feature[:80]}"
                    for vf in report.verified_features
                    if vf.status in (VerificationStatus.UNVERIFIED, VerificationStatus.FAILED)
                ]
                report.missing_requirements = missing

            # Evidence references
            report.evidence_references = [
                f"{repo_result.code_files_count} code files analyzed",
                f"{len(repo_result.test_files)} test files detected",
                f"Build status: {build_report.overallStatus}",
            ]
            if submission.get("githubLink"):
                report.evidence_references.append(f"Repository: {submission['githubLink']}")

            # Confidence
            report.confidence = self._compute_confidence(
                repo_result.code_files_count,
                len(repo_result.test_files),
                build_report.overallStatus,
                len(report.ml_metrics),
            )

            report.limitations = [
                "Static analysis may miss runtime behavior.",
                "Sandbox test execution is bounded by time and resource limits.",
                "A successful build does not prove every feature works.",
            ]
            if build_report.limitations:
                report.limitations.extend(build_report.limitations)

            report.recommendations = self._generate_recommendations(
                report.static_findings, build_report, report.ml_metrics
            )

            report.agent_status = AgentStatus.COMPLETED

        except Exception as e:
            logger.error(f"Model & Code Agent error: {e}")
            report.agent_status = AgentStatus.FAILED
            report.limitations.append(f"Agent error: {str(e)}")

        report.execution_time_ms = max(1, int((time.time() - t0) * 1000))
        return report

    def _run_static_analysis(self, repo_result, raw_files: List[Dict]) -> List[StaticAnalysisFinding]:
        """Run static analysis to detect common issues."""
        findings = []

        # Hardcoded mock responses
        for mock in repo_result.hardcoded_mock_responses:
            findings.append(StaticAnalysisFinding(
                file_path=mock.get("file", ""),
                line_range=str(mock.get("line", "")),
                finding_type="hardcoded_data",
                severity="high",
                description=f"Hardcoded mock data: {mock.get('snippet', '')[:100]}",
                evidence=mock.get("snippet", ""),
            ))

        # Placeholder functions
        for stub in repo_result.placeholders_found:
            findings.append(StaticAnalysisFinding(
                file_path=stub.get("file", ""),
                line_range=str(stub.get("line", "")),
                finding_type="placeholder",
                severity="medium",
                description=f"Unimplemented placeholder: {stub.get('text', '')[:100]}",
                evidence=stub.get("text", ""),
            ))

        # Disconnected endpoints
        if repo_result.disconnected_endpoints:
            findings.append(StaticAnalysisFinding(
                file_path="routes/",
                finding_type="disconnected_endpoint",
                severity="low",
                description=f"Declared routes not referenced by frontend: {', '.join(repo_result.disconnected_endpoints[:3])}",
            ))

        # Check for common bad practices in files
        for f in raw_files[:30]:
            content = f.get("content", "")
            path = f.get("path", "")
            if not content:
                continue

            content_lower = content.lower()

            # Exposed secrets or committed secret files (regex prevents false positives like "flask-", "task-", "risk-", "mask-", "disk-")
            path_lower = path.lower()
            is_env_example = ".env" in path_lower and ("example" in path_lower or "template" in path_lower or "sample" in path_lower)
            if not is_env_example:
                secret_pattern = re.compile(
                    r"(?:api[_-]?key|secret[_-]?key|password|private[_-]?key)\s*[:=]\s*[\"'][^\"'\n]{6,}[\"']"
                    r"|\bAIza[0-9A-Za-z_-]{20,}"
                    r"|\bAKIA[0-9A-Z]{16}"
                    r"|\bgh[pousr]_[A-Za-z0-9_]{12,}"
                    r"|\bgithub_pat_[A-Za-z0-9_]{12,}"
                    r"|\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{16,}"
                    r"|-----BEGIN\s+[A-Z0-9\s]*PRIVATE\s+KEY-----",
                    re.IGNORECASE,
                )
                if ".env" in path_lower and not path_lower.endswith(".md"):
                    findings.append(StaticAnalysisFinding(
                        file_path=path,
                        finding_type="exposed_secret",
                        severity="high",
                        description="Committed environment file (.env) may contain credentials",
                    ))
                elif secret_pattern.search(content):
                    findings.append(StaticAnalysisFinding(
                        file_path=path,
                        finding_type="exposed_secret",
                        severity="critical",
                        description="Possible hardcoded secret or API key detected",
                    ))

            # TODO/FIXME markers indicating incomplete code
            todo_count = content_lower.count("todo") + content_lower.count("fixme") + content_lower.count("hack")
            if todo_count > 3:
                findings.append(StaticAnalysisFinding(
                    file_path=path,
                    finding_type="incomplete_code",
                    severity="low",
                    description=f"{todo_count} TODO/FIXME markers found — may indicate incomplete implementation",
                ))

        return findings

    def _assess_structure(self, repo_result) -> str:
        """Assess project structure quality."""
        score_parts = []
        if repo_result.code_files_count >= 5:
            score_parts.append("adequate file count")
        if repo_result.entry_points:
            score_parts.append("clear entry points")
        if repo_result.test_files:
            score_parts.append("test suite present")
        if len(repo_result.languages_detected) <= 3:
            score_parts.append("focused technology stack")

        if len(score_parts) >= 3:
            return "good"
        elif len(score_parts) >= 2:
            return "adequate"
        elif len(score_parts) >= 1:
            return "minimal"
        return "poor"

    def _verify_features(
        self,
        checklist: List[RequirementItem],
        repo_result,
        raw_files: List[Dict],
    ) -> List[FeatureVerification]:
        """Verify features from the requirement checklist against the code."""
        verifications = []
        file_contents = " ".join(
            f.get("content", "")[:500].lower() for f in raw_files[:20]
        )
        file_paths = [f.get("path", "").lower() for f in raw_files]

        for req in checklist:
            desc_lower = req.description.lower()
            key_terms = [w for w in desc_lower.split() if len(w) > 4][:6]
            matches = sum(1 for t in key_terms if t in file_contents)
            ratio = matches / max(len(key_terms), 1)

            # Check file paths for relevant matches
            path_matches = sum(
                1 for t in key_terms
                for p in file_paths
                if t in p
            )

            if ratio >= 0.5 or path_matches >= 2:
                status = VerificationStatus.VERIFIED
                evidence = f"Code evidence found: {matches}/{len(key_terms)} key terms in source files"
                source_ref = next(
                    (p for t in key_terms for p in file_paths if t in p),
                    "source files"
                )
            elif ratio >= 0.2 or path_matches >= 1:
                status = VerificationStatus.PARTIALLY_VERIFIED
                evidence = f"Partial code evidence: {matches} term matches"
                source_ref = "partial match in source files"
            else:
                status = VerificationStatus.UNVERIFIED
                evidence = "No code evidence found for this requirement"
                source_ref = ""

            verifications.append(FeatureVerification(
                feature=req.description,
                status=status,
                evidence=evidence,
                source_ref=source_ref,
            ))

        return verifications

    def _detect_security_issues(self, raw_files: List[Dict]) -> List[str]:
        """Detect common security issues."""
        issues = []
        for f in raw_files[:25]:
            content = f.get("content", "")
            path = f.get("path", "")
            if not content:
                continue

            cl = content.lower()
            if "eval(" in cl and not path.endswith(".json"):
                issues.append(f"Potentially unsafe eval() usage in {path}")
            if "exec(" in cl and ".py" in path:
                issues.append(f"Dynamic code execution (exec) in {path}")
            if "innerhtml" in cl and (".js" in path or ".ts" in path or ".jsx" in path or ".tsx" in path):
                issues.append(f"innerHTML usage (potential XSS) in {path}")
            if "cors({origin: '*'}" in cl.replace(" ", ""):
                issues.append(f"Permissive CORS (origin: *) in {path}")

        return issues[:10]

    def _detect_reliability_issues(self, repo_result) -> List[str]:
        """Detect reliability concerns."""
        issues = []
        if not repo_result.test_files:
            issues.append("No automated test suite detected")
        if repo_result.code_files_count < 3:
            issues.append("Very few code files — may indicate incomplete implementation")
        if repo_result.placeholders_found:
            issues.append(f"{len(repo_result.placeholders_found)} placeholder/stub functions detected")
        return issues

    def _compute_criterion_scores(
        self,
        criteria: List[Dict[str, Any]],
        repo_result,
        build_report,
        ml_metrics: List[MLMetrics],
        static_findings: List[StaticAnalysisFinding],
    ) -> List[Dict[str, Any]]:
        """Compute criterion scores from code analysis evidence."""
        scores = []
        for crit in criteria:
            key = crit.get("key", "criterion").lower()
            max_score = float(crit.get("maxScore", 25))

            # Compute a ratio based on code quality signals
            ratio = 0.5  # base

            if any(k in key for k in ["technical", "code", "implementation", "architecture"]):
                # Code quality assessment
                if repo_result.code_files_count >= 5:
                    ratio += 0.15
                if repo_result.test_files:
                    ratio += 0.1
                if repo_result.entry_points:
                    ratio += 0.05
                if build_report.overallStatus == "PASSED":
                    ratio += 0.15
                elif build_report.overallStatus == "FAILED":
                    ratio -= 0.1

                high_findings = sum(1 for f in static_findings if f.severity in ("critical", "high"))
                if high_findings > 0:
                    ratio -= 0.1 * min(high_findings, 3)

            elif any(k in key for k in ["accuracy", "test", "verification"]):
                if build_report.overallStatus == "PASSED":
                    ratio = 0.85
                elif build_report.overallStatus == "NO_TESTS_FOUND":
                    ratio = 0.0
                elif build_report.overallStatus == "FAILED":
                    ratio = 0.2

            elif any(k in key for k in ["model", "algorithm", "ml"]):
                if ml_metrics:
                    has_real = any(not m.is_mock for m in ml_metrics)
                    if has_real:
                        ratio = 0.8
                    else:
                        ratio = 0.2
                else:
                    ratio = 0.3

            elif any(k in key for k in ["innovation", "novelty"]):
                ratio = 0.5 + (0.1 if repo_result.code_files_count > 10 else 0)

            else:
                # General criterion
                ratio = 0.5 + (0.1 if repo_result.code_files_count >= 5 else 0)

            ratio = max(0.0, min(1.0, ratio))
            score = round(max_score * ratio, 1)

            scores.append({
                "key": key,
                "name": crit.get("name", key),
                "score": score,
                "maxScore": max_score,
                "confidence": min(0.9, ratio + 0.1),
                "feedback": f"Code analysis: {repo_result.code_files_count} files, build: {build_report.overallStatus}",
                "agent": "model_code",
            })

        return scores

    def _compute_confidence(
        self, code_count: int, test_count: int, build_status: str, model_count: int
    ) -> float:
        """Compute confidence for this agent's output."""
        base = 0.3
        if code_count >= 5:
            base += 0.2
        if test_count > 0:
            base += 0.15
        if build_status == "PASSED":
            base += 0.2
        elif build_status == "FAILED":
            base += 0.1
        if model_count > 0:
            base += 0.1
        return min(0.95, base)

    def _generate_recommendations(
        self,
        findings: List[StaticAnalysisFinding],
        build_report,
        ml_metrics: List[MLMetrics],
    ) -> List[str]:
        """Generate recommendations."""
        recs = []
        high_findings = [f for f in findings if f.severity in ("critical", "high")]
        if high_findings:
            recs.append(f"{len(high_findings)} high-severity finding(s) detected — judge should inspect flagged files")
        if build_report.overallStatus == "FAILED":
            recs.append("Build/test execution failed — verify if failures are critical path issues")
        if build_report.overallStatus == "NO_TESTS_FOUND":
            recs.append("No automated tests found — judge should verify functionality manually")
        mock_models = [m for m in ml_metrics if m.is_mock]
        if mock_models:
            recs.append(f"{len(mock_models)} model(s) appear to use mock/hardcoded outputs")
        return recs or ["No critical code-level concerns detected."]


model_code_agent = ModelCodeAgent()
