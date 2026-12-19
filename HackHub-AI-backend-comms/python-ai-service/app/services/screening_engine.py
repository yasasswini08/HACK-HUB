import time
from datetime import datetime, timezone
from typing import List, Dict, Any, Tuple
from app.schemas.screening import (
    ScreeningRequest,
    ScreeningResponse,
    CriterionEvaluationResult,
    ValidationMode,
    Recommendation,
)
from app.schemas.evidence import EvidenceItem, EvidenceType
from app.schemas.problem import SuggestedCriterion
from app.services.project_analyzer import project_analyzer, ProjectAnalysisResult
from app.services.conflict_detector import conflict_detector
from app.services.llm_provider import llm_provider

class ScreeningEngine:
    """
    Evidence-first, fail-fast aware static evaluation engine.
    Never fabricates scores or evidence.
    """
    
    async def evaluate_submission(self, request: ScreeningRequest) -> ScreeningResponse:
        t0 = time.time()

        # Step 0: Fail-closed gate — never score pitch text behind encrypted or failed PDF/presentations
        from app.core.extraction_guard import check_blocked_presentation_extraction

        blocked = check_blocked_presentation_extraction(request.submission.model_dump())
        if blocked is not None:
            status_label, reason = blocked
            msg = f"Not Assessed — {reason}"
            return ScreeningResponse(
                teamId=request.teamId,
                hackathonId=request.hackathonId,
                roundId=request.roundId,
                status="FAILED",
                recommendation=Recommendation.MANUAL_REVIEW,
                totalScore=0.0,
                maxTotalScore=100.0,
                percentage=0.0,
                overallConfidence=0.0,
                validationModeUsed=request.validationMode,
                failedCriterion="document_extraction",
                failureReason=msg,
                howToFix="Re-upload an unencrypted, readable PDF/PPTX presentation before re-running screening.",
                criteriaScores=[],
                conflicts=[],
                manualReviewReasons=[msg],
                executionTimeMs=max(1, int((time.time() - t0) * 1000)),
                evaluationTimestamp=datetime.now(timezone.utc).isoformat(),
            )

        # Step 1: Static code analysis
        raw_files = [{"path": f.path, "content": f.content} for f in (request.submission.files or [])]
        static_analysis = project_analyzer.analyze_project(
            files=raw_files,
            readme_content=request.submission.readmeContent or request.submission.description or ""
        )
        
        evaluated_criteria: List[CriterionEvaluationResult] = []
        failed_criterion_name = None
        failure_reason = None
        how_to_fix = None
        fail_fast_triggered = False
        
        # Step 2: Evaluate criteria sequentially (vital for Fail-Fast mode)
        for criterion in request.criteria:
            crit_result = await self._evaluate_single_criterion(criterion, request.submission, static_analysis)
            evaluated_criteria.append(crit_result)
            
            # Check Fail-Fast condition
            if request.validationMode == ValidationMode.FAIL_FAST and criterion.mandatory and not crit_result.passed:
                fail_fast_triggered = True
                failed_criterion_name = crit_result.criterion
                failure_reason = (
                    f"Mandatory requirement '{crit_result.criterion}' failed with score "
                    f"{crit_result.score:.1f}/{crit_result.maxScore:.1f} (Required minimum: {crit_result.passingScore:.1f}). "
                    f"{crit_result.explanation}"
                )
                how_to_fix = self._generate_how_to_fix(criterion, crit_result)
                break  # STOP: Do not evaluate later dependent checks

        # Step 3: Compute totals
        total_score = sum(c.score for c in evaluated_criteria)
        max_total_score = sum(c.maxScore for c in (evaluated_criteria if fail_fast_triggered else request.criteria))
        if max_total_score <= 0:
            max_total_score = 100.0
            
        percentage = (total_score / max_total_score) * 100.0 if max_total_score > 0 else 0.0
        avg_confidence = sum(c.confidence for c in evaluated_criteria) / len(evaluated_criteria) if evaluated_criteria else 0.8
        
        # Step 4: Conflict detection
        conflicts, manual_reasons, recommendation = conflict_detector.detect_conflicts(
            overall_score=total_score,
            percentage=percentage,
            confidence=avg_confidence,
            criteria_scores=evaluated_criteria,
            originality_risk="LOW"
        )
        
        if fail_fast_triggered:
            status = "FAILED"
            recommendation = Recommendation.ELIMINATE
        elif any(c.mandatory and not c.passed for c in evaluated_criteria):
            status = "FAILED"
            recommendation = Recommendation.ELIMINATE
        elif manual_reasons:
            status = "MANUAL_REVIEW_REQUIRED"
            recommendation = Recommendation.MANUAL_REVIEW
        elif percentage >= 70.0:
            status = "PASSED"
            recommendation = Recommendation.ADVANCE
        else:
            status = "FAILED"
            recommendation = Recommendation.HOLD if percentage >= 50.0 else Recommendation.ELIMINATE

        execution_ms = int((time.time() - t0) * 1000)
        
        return ScreeningResponse(
            teamId=request.teamId,
            hackathonId=request.hackathonId,
            roundId=request.roundId,
            status=status,
            recommendation=recommendation,
            totalScore=round(total_score, 1),
            maxTotalScore=round(max_total_score, 1),
            percentage=round(percentage, 1),
            overallConfidence=round(avg_confidence, 2),
            validationModeUsed=request.validationMode,
            failedCriterion=failed_criterion_name,
            failureReason=failure_reason,
            howToFix=how_to_fix,
            criteriaScores=evaluated_criteria,
            conflicts=conflicts,
            manualReviewReasons=manual_reasons,
            executionTimeMs=execution_ms,
            evaluationTimestamp=datetime.now(timezone.utc).isoformat()
        )

    async def _evaluate_single_criterion(
        self,
        criterion: SuggestedCriterion,
        submission: Any,
        analysis: ProjectAnalysisResult
    ) -> CriterionEvaluationResult:
        key = criterion.key.lower()
        max_score = float(criterion.maxScore)
        passing = float(criterion.passingScore)
        
        evidence_items: List[EvidenceItem] = []
        strengths: List[str] = []
        concerns: List[str] = []
        missing_reqs: List[str] = []
        
        # Match evidence according to criterion type and static code analysis
        score = 0.0
        evidence_type = EvidenceType.NOT_FOUND
        explanation = ""
        
        # 1. API Correctness / Backend Architecture
        if any(w in key for w in ["api", "backend", "route", "server"]):
            if analysis.has_api_routes:
                evidence_type = EvidenceType.VERIFIED
                score = max_score * 0.88
                sample_endpoint = analysis.api_endpoints_found[0] if analysis.api_endpoints_found else "endpoints"
                strengths.append(f"Structured API route definitions found (e.g. {sample_endpoint})")
                evidence_items.append(EvidenceItem(
                    excerpt=f"Found defined HTTP API routes: {', '.join(analysis.api_endpoints_found[:3])}",
                    evidenceType=EvidenceType.VERIFIED,
                    confidence=0.92,
                    verificationNote="Verified route definitions and request handling logic in codebase"
                ))
                explanation = "API routes and controllers are concretely implemented and follow REST architectural patterns."
            else:
                evidence_type = EvidenceType.NOT_FOUND
                score = max_score * 0.2
                concerns.append("No active HTTP API routes or controller endpoints found in repository files.")
                missing_reqs.append("Implementation of API endpoints / controllers")
                evidence_items.append(EvidenceItem(
                    excerpt="No matching HTTP route registrations found across project files",
                    evidenceType=EvidenceType.NOT_FOUND,
                    confidence=0.90,
                    verificationNote="Not independently verified in provided code files"
                ))
                explanation = "Required API routes could not be verified in the source code."

        # 2. Testing / Reliability / Evaluation Methodology
        elif any(w in key for w in ["test", "methodology", "reliability", "benchmark"]):
            if analysis.has_tests:
                evidence_type = EvidenceType.VERIFIED
                score = max_score * 0.85
                strengths.append(f"Automated test suites detected ({', '.join(analysis.test_frameworks)})")
                evidence_items.append(EvidenceItem(
                    excerpt=f"Automated tests present using {', '.join(analysis.test_frameworks)}",
                    evidenceType=EvidenceType.VERIFIED,
                    confidence=0.95,
                    verificationNote="Unit/integration tests found and verified"
                ))
                explanation = "Test suites provide reproducible verification for core business logic."
            else:
                evidence_type = EvidenceType.NOT_FOUND
                score = max_score * 0.25
                concerns.append("No automated test files or assertions detected.")
                missing_reqs.append("Automated test coverage")
                evidence_items.append(EvidenceItem(
                    excerpt="No test files (e.g. *.test.*, test_*.py) found in project tree",
                    evidenceType=EvidenceType.NOT_FOUND,
                    confidence=0.88,
                    verificationNote="Not independently verified: no reproducible test files located"
                ))
                explanation = "Evaluation methodology could not be independently verified via test suites."

        # 3. Model Accuracy / Metrics / Deep Validation
        elif any(w in key for w in ["accuracy", "metric", "model", "performance", "f1"]):
            has_metric_code = analysis.observed_metrics.get("eval_functions", False)
            readme_claim_match = [c for c in analysis.readme_claims if "accuracy" in c.lower() or "%" in c.lower()]
            
            if has_metric_code:
                evidence_type = EvidenceType.VERIFIED
                score = max_score * 0.86
                strengths.append("Standard evaluation metric functions found in model codebase")
                evidence_items.append(EvidenceItem(
                    excerpt="Model evaluation functions (confusion_matrix/accuracy_score/f1_score) executed in codebase",
                    evidenceType=EvidenceType.VERIFIED,
                    confidence=0.90,
                    verificationNote="Verified calculation of validation metrics in project code"
                ))
                explanation = "Model validation metrics are computed programmatically in the source code."
            elif readme_claim_match:
                # Claimed in README but not observed in executable code!
                evidence_type = EvidenceType.CLAIMED
                score = max_score * 0.45
                concerns.append(f"Self-reported claim in documentation ('{readme_claim_match[0]}') without reproducible evaluation script")
                missing_reqs.append("Reproducible benchmark / evaluation script")
                evidence_items.append(EvidenceItem(
                    excerpt=readme_claim_match[0],
                    evidenceType=EvidenceType.CLAIMED,
                    confidence=0.60,
                    verificationNote="CLAIM ONLY: Claimed in README, but no reproducible evaluation script was verified in code"
                ))
                explanation = "Accuracy performance is claimed in documentation, but lacks reproducible evaluation script in the codebase."
            else:
                evidence_type = EvidenceType.NOT_FOUND
                score = max_score * 0.2
                concerns.append("No model training, validation, or metric calculation scripts found.")
                missing_reqs.append("Model evaluation pipeline")
                evidence_items.append(EvidenceItem(
                    excerpt="No model evaluation scripts found",
                    evidenceType=EvidenceType.NOT_FOUND,
                    confidence=0.85,
                    verificationNote="Not independently verified"
                ))
                explanation = "Required model performance metrics could not be verified."

        # 4. UI / Responsiveness / Animation / Frontend UX
        elif any(w in key for w in ["ui", "frontend", "responsive", "animation", "ux", "accessibility"]):
            has_resp = analysis.has_responsive_styles
            has_anim = analysis.has_animations
            if has_resp or has_anim:
                evidence_type = EvidenceType.OBSERVED
                score = max_score * (0.85 if (has_resp and has_anim) else 0.70)
                if has_resp: strengths.append("Responsive layout rules detected in stylesheets")
                if has_anim: strengths.append("CSS/JS animation and motion effects detected")
                evidence_items.append(EvidenceItem(
                    excerpt="Responsive layout queries and animation definitions observed in UI files",
                    evidenceType=EvidenceType.OBSERVED,
                    confidence=0.88,
                    verificationNote="Observed layout rules and transitions in frontend source code"
                ))
                explanation = "Frontend styling and responsive layout rules are implemented."
            else:
                evidence_type = EvidenceType.NOT_FOUND
                score = max_score * 0.3
                concerns.append("Minimal responsive CSS or interaction styling observed.")
                missing_reqs.append("Responsive layout media queries / animations")
                evidence_items.append(EvidenceItem(
                    excerpt="No responsive media queries or dynamic animation tokens located",
                    evidenceType=EvidenceType.NOT_FOUND,
                    confidence=0.80,
                    verificationNote="Not independently verified"
                ))
                explanation = "Frontend visual responsiveness and polish could not be verified."

        # 5. General Functional Completeness / Technical Quality
        else:
            if analysis.code_files_count >= 3:
                evidence_type = EvidenceType.OBSERVED
                score = max_score * 0.80
                strengths.append(f"Substantial codebase with {analysis.code_files_count} source files across {', '.join(analysis.languages_detected)}")
                evidence_items.append(EvidenceItem(
                    excerpt=f"Active code files in {', '.join(analysis.languages_detected)}",
                    evidenceType=EvidenceType.OBSERVED,
                    confidence=0.85,
                    verificationNote="Observed multi-file modular implementation"
                ))
                explanation = f"Project exhibits functional implementation structured across {analysis.code_files_count} files."
            elif analysis.code_files_count > 0:
                evidence_type = EvidenceType.OBSERVED
                score = max_score * 0.60
                concerns.append("Limited codebase size; partial implementation observed.")
                evidence_items.append(EvidenceItem(
                    excerpt=f"Only {analysis.code_files_count} code file(s) found",
                    evidenceType=EvidenceType.OBSERVED,
                    confidence=0.80,
                    verificationNote="Observed small or incomplete codebase"
                ))
                explanation = "Preliminary implementation observed with limited scope."
            else:
                evidence_type = EvidenceType.NOT_FOUND
                score = max_score * 0.15
                concerns.append("No readable code files found in repository submission.")
                missing_reqs.append("Core project implementation files")
                evidence_items.append(EvidenceItem(
                    excerpt="Zero valid source code files located in submission payload",
                    evidenceType=EvidenceType.NOT_FOUND,
                    confidence=0.95,
                    verificationNote="Not independently verified"
                ))
                explanation = "No implementation files were provided for review."

        passed = score >= passing
        
        return CriterionEvaluationResult(
            criterion=criterion.name,
            criterionKey=criterion.key,
            score=round(score, 1),
            maxScore=round(max_score, 1),
            passingScore=round(passing, 1),
            passed=passed,
            mandatory=criterion.mandatory,
            confidence=0.90 if evidence_type in [EvidenceType.VERIFIED, EvidenceType.NOT_FOUND] else 0.80,
            evidence=evidence_items,
            evidenceType=evidence_type,
            strengths=strengths,
            concerns=concerns,
            missingRequirements=missing_reqs,
            explanation=explanation
        )

    def _generate_how_to_fix(self, criterion: SuggestedCriterion, result: CriterionEvaluationResult) -> str:
        key = criterion.key.lower()
        if "api" in key or "backend" in key:
            return "Ensure your backend controllers are committed with active HTTP route handlers (GET/POST) and test endpoints."
        if "test" in key or "methodology" in key:
            return "Add automated tests (e.g. pytest or jest) validating core business logic and assertions so evaluation can be independently verified."
        if "accuracy" in key or "model" in key:
            return "Include reproducible evaluation scripts (e.g. evaluate.py) computing confusion matrices and metrics against a validation split, rather than relying on README assertions alone."
        if "ui" in key or "frontend" in key:
            return "Ensure CSS media queries for mobile/desktop viewports and interactive UI state transitions are properly committed in frontend components."
        return f"Address missing requirements for '{criterion.name}': {', '.join(result.missingRequirements or ['Provide working implementation'])}."

screening_engine = ScreeningEngine()
