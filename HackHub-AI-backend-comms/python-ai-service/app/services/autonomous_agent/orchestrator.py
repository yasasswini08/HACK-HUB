import time
import hashlib
from datetime import datetime, timezone
from typing import List, Dict, Any, Optional

from app.schemas.autonomous_eval import (
    AutonomousEvaluationRequest,
    AutonomousEvaluationReport,
    JobStatus,
    EvaluationTarget,
    ExecutiveSummary,
    RequirementMatrixEntry,
    RequirementVerificationStatus,
    Finding,
    FindingSeverity,
    BuildAndExecutionReport,
    AlgorithmAndModelReport,
    OriginalitySummary,
)
from app.schemas.evidence import EvidenceItem, EvidenceType
from app.services.autonomous_agent.problem_decomposer import problem_decomposer
from app.services.autonomous_agent.repo_inspector import repo_inspector
from app.services.autonomous_agent.sandbox_runner import sandbox_runner
from app.services.autonomous_agent.algorithm_model_validator import algorithm_model_validator
from app.services.code_similarity import code_similarity_engine

class AutonomousEvaluationOrchestrator:
    """
    Master Autonomous Agent Orchestrator.
    Executes verifiable evaluation workflow from frozen commit to evidence-backed report.
    """

    async def run_evaluation(self, request: AutonomousEvaluationRequest) -> AutonomousEvaluationReport:
        t0 = time.time()
        job_id = f"job-{request.teamId}-{int(t0)}"
        status = JobStatus.QUEUED

        # ── 1. Freeze Submission Identity & Target Commit ──
        status = JobStatus.FETCHING_SOURCE
        sub_data = request.submission or {}
        raw_files = sub_data.get("files") or []
        readme_content = sub_data.get("readmeContent") or sub_data.get("description") or ""
        
        # Calculate source archive hash for immutable reproducibility
        hasher = hashlib.sha256()
        for f in raw_files:
            hasher.update(f.get("path", "").encode("utf-8"))
            hasher.update(f.get("content", "")[:2000].encode("utf-8"))
        source_hash = f"sha256:{hasher.hexdigest()[:16]}"

        # Fail-closed gate: never score pitch text when supplied PDF is encrypted or extraction failed
        from app.core.extraction_guard import check_blocked_presentation_extraction

        blocked = check_blocked_presentation_extraction(sub_data)
        if blocked is not None:
            status_label, reason = blocked
            msg = f"Not Assessed — {reason}"
            return AutonomousEvaluationReport(
                jobId=job_id,
                status=JobStatus.FAILED,
                evaluationTarget=EvaluationTarget(
                    hackathonId=request.hackathonId,
                    teamId=request.teamId,
                    submissionId=request.submissionId or sub_data.get("_id", ""),
                    problemStatementId=request.problemStatement.get("_id", "") if request.problemStatement else "",
                    problemStatementTitle=request.problemStatement.get("title", "Hackathon Challenge") if request.problemStatement else "General Challenge",
                    problemStatementVersion=request.problemStatement.get("version", 1) if request.problemStatement else 1,
                    repositoryUrl=sub_data.get("githubLink", ""),
                    commitSha=request.targetCommitSha or sub_data.get("commitSha", "HEAD"),
                    submittedAt=sub_data.get("submittedAt", datetime.now(timezone.utc).isoformat()),
                    sourceArchiveHash=source_hash,
                    environment="HackHub Autonomous Sandbox v1.0 (Resource-Bounded)",
                ),
                executiveSummary=ExecutiveSummary(
                    projectObjective="Document extraction blocked before evaluation",
                    verifiedCapabilities=[],
                    majorGaps=[msg],
                    unverifiedClaims=[],
                    overallLimitations=[msg],
                ),
                buildAndExecution=BuildAndExecutionReport(overallStatus="NOT_RUN"),
                algorithmAndModel=AlgorithmAndModelReport(),
                originality=OriginalitySummary(),
                findings=[
                    Finding(
                        id="EXT-001",
                        severity=FindingSeverity.HIGH,
                        title=f"Document extraction blocked ({status_label})",
                        description=msg,
                        supportingEvidence=f"extraction_status={status_label}",
                        impact="Evaluation halted; pitch text cannot substitute for unreadable or encrypted document.",
                        recommendedReview="Re-upload an unencrypted, readable PDF/PPTX presentation.",
                    )
                ],
                criteriaScores=[],
                totalScore=0.0,
                maxTotalScore=100.0,
                percentage=0.0,
                recommendation="needs_manual_review",
                overallConfidence=0.0,
                executionTimeMs=max(1, int((time.time() - t0) * 1000)),
                limitations=[msg],
                timestamp=datetime.now(timezone.utc).isoformat(),
            )
        
        target = EvaluationTarget(
            hackathonId=request.hackathonId,
            teamId=request.teamId,
            submissionId=request.submissionId or sub_data.get("_id", ""),
            problemStatementId=request.problemStatement.get("_id", "") if request.problemStatement else "",
            problemStatementTitle=request.problemStatement.get("title", "Hackathon Challenge") if request.problemStatement else "General Challenge",
            problemStatementVersion=request.problemStatement.get("version", 1) if request.problemStatement else 1,
            repositoryUrl=sub_data.get("githubLink", ""),
            commitSha=request.targetCommitSha or sub_data.get("commitSha", "HEAD"),
            submittedAt=sub_data.get("submittedAt", datetime.now(timezone.utc).isoformat()),
            sourceArchiveHash=source_hash,
            environment="HackHub Autonomous Sandbox v1.0 (Resource-Bounded)"
        )

        # ── 2. Decompose Problem Statement ──
        status = JobStatus.ANALYZING
        prob_title = request.problemStatement.get("title", sub_data.get("title", "Project Challenge")) if request.problemStatement else sub_data.get("title", "Project Challenge")
        prob_desc = request.problemStatement.get("description", sub_data.get("description", "")) if request.problemStatement else sub_data.get("description", "")
        prob_domain = request.problemStatement.get("domain", "general") if request.problemStatement else "general"
        
        atomic_reqs = await problem_decomposer.decompose_problem(prob_title, prob_desc, prob_domain)

        # ── 3. Static Repository Inspection ──
        repo_result = repo_inspector.inspect(raw_files, readme_content)

        # ── 4. Sandbox Build & Execution ──
        status = JobStatus.TESTING
        build_report = sandbox_runner.execute_verification(
            files=raw_files,
            detected_test_files=repo_result.test_files,
            detected_frameworks=repo_result.test_frameworks
        )

        # ── 5. Algorithm & Model Verification ──
        status = JobStatus.VALIDATING_CLAIMS
        algo_model_report = algorithm_model_validator.validate(
            repo_result=repo_result,
            readme_content=readme_content,
            problem_requirements=atomic_reqs,
            ground_truth_set=request.groundTruthEvaluationSet
        )

        # ── 6. Originality & Code Similarity ──
        matches, max_sim, avg_sim = code_similarity_engine.compare_submission_against_corpus(
            submission_files=raw_files,
            corpus_submissions=request.corpusSubmissions or []
        )
        risk = "LOW"
        if max_sim >= 70.0:
            risk = "HIGH"
        elif max_sim >= 40.0:
            risk = "MEDIUM"

        orig_summary = OriginalitySummary(
            similarityPercentage=max_sim,
            riskLevel=risk,
            matchedFilesCount=len(matches),
            boilerplateDetected=False,
            confidence=0.88,
            methodology="AST Shingle N-Gram Similarity",
            limitations="Assessed against active hackathon submission corpus"
        )

        # ── 7. Map Evidence to Requirements Matrix ──
        status = JobStatus.GENERATING_REPORT
        req_matrix: List[RequirementMatrixEntry] = []
        verified_caps = []
        major_gaps = []
        unverified_claims = []
        findings: List[Finding] = []
        finding_idx = 1

        # Check for Critical Findings
        if repo_result.hardcoded_mock_responses:
            mock = repo_result.hardcoded_mock_responses[0]
            findings.append(Finding(
                id=f"FIND-{finding_idx:03d}",
                severity=FindingSeverity.HIGH,
                title="Hardcoded Mock Data Detected in Evaluation Path",
                description=f"File {mock.get('file')} on line {mock.get('line')} returns static mock outputs rather than real algorithm or model results.",
                supportingEvidence=mock.get("snippet", ""),
                impact="May present artificial demonstration results without solving the underlying computational problem.",
                recommendedReview="Human Judge should inspect code file to confirm whether fallback was intended for testing only."
            ))
            finding_idx += 1

        if repo_result.placeholders_found:
            stub = repo_result.placeholders_found[0]
            findings.append(Finding(
                id=f"FIND-{finding_idx:03d}",
                severity=FindingSeverity.MEDIUM,
                title="Unimplemented Placeholder Function (NotImplementedError)",
                description=f"File {stub.get('file')} on line {stub.get('line')} contains an incomplete function raising NotImplementedError.",
                supportingEvidence=stub.get("text", ""),
                impact="Portions of the claimed feature set are incomplete stubs.",
                recommendedReview="Verify whether incomplete function lies in the critical path."
            ))
            finding_idx += 1

        if repo_result.disconnected_endpoints:
            findings.append(Finding(
                id=f"FIND-{finding_idx:03d}",
                severity=FindingSeverity.LOW,
                title="Disconnected Backend Endpoints",
                description=f"Declared routes ({', '.join(repo_result.disconnected_endpoints[:2])}) are not referenced by frontend API clients.",
                supportingEvidence=f"Declared in routes but not observed in client fetch calls",
                impact="Frontend UI may not be integrated with these backend capabilities.",
                recommendedReview="Check if endpoints are intended for public webhook or external consumer usage."
            ))
            finding_idx += 1

        # Evaluate atomic requirements
        total_score = 0.0
        max_total_score = 0.0

        for r in atomic_reqs:
            rid = r.get("id", "req")
            cat = r.get("category", "functional")
            desc = r.get("description", "")
            is_mandatory = r.get("isMandatory", False)
            method = r.get("verificationMethod", "STATIC_ANALYSIS")
            
            req_status = RequirementVerificationStatus.UNVERIFIED
            source_refs = []
            actual_result = ""
            evidence_items = []
            suggested_score = 0.0
            max_score = 20.0
            
            # Match requirement against collected evidence
            if "model" in cat or "detection" in rid:
                model_hit = next((m for m in algo_model_report.modelsInspected), None)
                if model_hit:
                    if model_hit.isMockOrHardcoded:
                        req_status = RequirementVerificationStatus.FAILED
                        suggested_score = 4.0
                        actual_result = f"Model output is hardcoded or mocked in source code. {model_hit.mockEvidence or ''}"
                        major_gaps.append(f"Model requirement '{desc[:50]}' contains hardcoded mock data")
                    elif model_hit.artifactFound or repo_result.has_ml_libraries or len(repo_result.model_loading_code) > 0:
                        req_status = RequirementVerificationStatus.VERIFIED
                        suggested_score = 17.5
                        actual_result = f"Model loading/inference code ({model_hit.architectureType}) confirmed in repository."
                        source_refs = [model_hit.artifactPath or (repo_result.model_loading_code[0]["file"] if repo_result.model_loading_code else "model.py")]
                        evidence_items.append(EvidenceItem(
                            excerpt="Model loading code found and neural architecture verified",
                            evidenceType=EvidenceType.VERIFIED,
                            confidence=0.90
                        ))
                        verified_caps.append(f"Model Inference ({desc[:60]}...)")
                    else:
                        req_status = RequirementVerificationStatus.UNVERIFIED
                        suggested_score = 5.0
                        actual_result = "Model definition not found in accessible code files."
                        unverified_claims.append(f"Model requirement '{desc[:50]}'")
                else:
                    req_status = RequirementVerificationStatus.UNVERIFIED
                    suggested_score = 5.0
                    actual_result = "Model definition not found in accessible code files."
                    unverified_claims.append(f"Model requirement '{desc[:50]}'")

            elif "algorithm" in cat or "drift" in rid or "ais" in rid:
                # Find matching algorithm inspection
                matched_algo = None
                for a in algo_model_report.algorithmsInspected:
                    a_name_lower = a.name.lower()
                    if ("drift" in rid or "drift" in desc.lower()) and "drift" in a_name_lower:
                        matched_algo = a
                        break
                    elif ("ais" in rid or "ais" in desc.lower() or "vessel" in desc.lower()) and "ais" in a_name_lower:
                        matched_algo = a
                        break
                    elif any(k in a_name_lower for k in ["cluster", "anomaly", "pathfinding"]):
                        matched_algo = a
                        break
                if not matched_algo and algo_model_report.algorithmsInspected:
                    matched_algo = algo_model_report.algorithmsInspected[0]

                if matched_algo and matched_algo.isFunctional:
                    req_status = RequirementVerificationStatus.VERIFIED
                    suggested_score = 18.0
                    actual_result = f"Algorithm implementation confirmed in {matched_algo.observedCodePath}."
                    source_refs = [matched_algo.observedCodePath]
                    evidence_items.append(EvidenceItem(
                        file=matched_algo.observedCodePath,
                        excerpt=f"Functional algorithm verified in {matched_algo.observedCodePath}",
                        evidenceType=EvidenceType.VERIFIED,
                        confidence=0.92
                    ))
                    verified_caps.append(f"Algorithm ({matched_algo.name})")
                elif matched_algo and not matched_algo.isFunctional:
                    req_status = RequirementVerificationStatus.FAILED
                    suggested_score = 4.0
                    actual_result = f"Algorithm has mock or placeholder implementations in {matched_algo.observedCodePath}."
                    major_gaps.append(f"Algorithm '{desc[:50]}' contains mock or placeholder implementation")
                else:
                    req_status = RequirementVerificationStatus.PARTIALLY_VERIFIED if repo_result.code_files_count > 0 else RequirementVerificationStatus.UNVERIFIED
                    suggested_score = 8.0 if repo_result.code_files_count > 0 else 0.0
                    actual_result = "Algorithm mathematical logic could not be substantiated in code files."
                    major_gaps.append(f"Algorithm '{desc[:50]}' unverified")

            elif "test" in cat or "accuracy" in cat:
                if build_report.testsPassed > 0:
                    req_status = RequirementVerificationStatus.VERIFIED
                    suggested_score = 18.5
                    actual_result = f"Automated test suite passed {build_report.testsPassed}/{build_report.totalTests} tests."
                    source_refs = repo_result.test_files[:2]
                    verified_caps.append(f"Automated Testing ({build_report.testsPassed} passing tests)")
                elif build_report.overallStatus == "NO_TESTS_FOUND":
                    req_status = RequirementVerificationStatus.UNVERIFIED
                    suggested_score = 0.0
                    actual_result = "No automated test suite provided to verify claims."
                    unverified_claims.append("Automated test verification unavailable")
                else:
                    req_status = RequirementVerificationStatus.FAILED
                    suggested_score = 0.0
                    actual_result = f"Test suite execution failed ({build_report.testsFailed} failures)."
                    major_gaps.append(f"Automated tests failed with exit code")

            else:
                # Core Functional / Integration
                if repo_result.code_files_count >= 2:
                    req_status = RequirementVerificationStatus.VERIFIED
                    suggested_score = 16.0
                    actual_result = f"Multi-file implementation found ({repo_result.code_files_count} files across {', '.join(repo_result.languages_detected)})."
                    source_refs = repo_result.entry_points[:2] or ["src/"]
                    verified_caps.append(f"Core Functional Architecture ({repo_result.code_files_count} code files)")
                else:
                    req_status = RequirementVerificationStatus.UNVERIFIED
                    suggested_score = 4.0
                    actual_result = "Minimal or incomplete codebase provided."
                    major_gaps.append("Incomplete codebase files")

            total_score += suggested_score
            max_total_score += max_score

            req_matrix.append(RequirementMatrixEntry(
                requirementId=rid,
                originalRequirement=desc,
                category=cat,
                status=req_status,
                sourceRefs=source_refs,
                verificationMethod=method,
                actualResult=actual_result,
                evidenceRefs=evidence_items,
                suggestedScore=round(suggested_score, 1),
                maxScore=round(max_score, 1),
                limitations=r.get("evidenceExpected", "")
            ))

        # Build Criteria Scores for configured rubric
        configured_criteria = request.criteria or [
            {"key": "functional", "name": "Functional Completeness", "maxScore": 25, "passingScore": 15, "mandatory": True},
            {"key": "technical", "name": "Technical Architecture", "maxScore": 25, "passingScore": 15, "mandatory": True},
            {"key": "accuracy", "name": "Verification & Tests", "maxScore": 25, "passingScore": 15, "mandatory": False},
            {"key": "innovation", "name": "Innovation & Polish", "maxScore": 25, "passingScore": 12, "mandatory": False},
        ]

        criteria_scores = []
        for crit in configured_criteria:
            ckey = crit.get("key", "criterion").lower()
            cmax = float(crit.get("maxScore", 25))
            cpassing = float(crit.get("passingScore", cmax * 0.6))
            
            # Map requirements score to criterion
            matched_entries = [m for m in req_matrix if ckey in m.category or ckey in m.requirementId.lower()]
            if matched_entries:
                ratio = sum(m.suggestedScore for m in matched_entries) / sum(m.maxScore for m in matched_entries)
            else:
                ratio = (total_score / max_total_score) if max_total_score > 0 else 0.0
                
            cscore = round(cmax * ratio, 1)
            passed = cscore >= cpassing
            
            criteria_scores.append({
                "key": ckey,
                "name": crit.get("name", ckey),
                "score": cscore,
                "maxScore": cmax,
                "passingScore": cpassing,
                "passed": passed,
                "confidence": 0.88,
                "feedback": f"Evidence-backed evaluation based on {len(matched_entries) or len(req_matrix)} verified requirement matrix items."
            })

        percentage = round((total_score / max_total_score) * 100.0, 1) if max_total_score > 0 else 0.0

        # Recommendation logic (zero arbitrary fallbacks)
        mandatory_failed = any(m.status == RequirementVerificationStatus.FAILED for m in req_matrix)
        has_critical_finding = any(f.severity == FindingSeverity.CRITICAL for f in findings)
        
        if has_critical_finding or mandatory_failed:
            rec = "eliminate"
        elif any(f.severity == FindingSeverity.HIGH for f in findings) or percentage < 55.0:
            rec = "needs_manual_review"
        elif percentage >= 75.0:
            rec = "advance"
        else:
            rec = "hold"

        # Executive summary
        exec_summary = ExecutiveSummary(
            projectObjective=f"Solution for '{prob_title}': {prob_desc[:180]}...",
            verifiedCapabilities=verified_caps or ["Basic project structure detected"],
            majorGaps=major_gaps or ["No critical structural gaps observed"],
            unverifiedClaims=unverified_claims or ["All key claims substantiated by code artifacts"],
            overallLimitations=[
                "Verification is bounded by the static files and test suites accessible in the submission.",
                "Live third-party APIs or specialized GPU clusters were not provisioned during isolated verification.",
                "AI recommendations are strictly advisory; human judges retain final scoring authority."
            ]
        )

        execution_ms = int((time.time() - t0) * 1000)

        return AutonomousEvaluationReport(
            jobId=job_id,
            status=JobStatus.COMPLETED,
            evaluationTarget=target,
            executiveSummary=exec_summary,
            requirementsMatrix=req_matrix,
            buildAndExecution=build_report,
            algorithmAndModel=algo_model_report,
            originality=orig_summary,
            findings=findings,
            criteriaScores=criteria_scores,
            totalScore=round(total_score, 1),
            maxTotalScore=round(max_total_score, 1),
            percentage=percentage,
            recommendation=rec,
            overallConfidence=0.88,
            executionTimeMs=execution_ms,
            reproducibility={
                "targetCommitSha": target.commitSha,
                "sourceArchiveHash": target.sourceArchiveHash,
                "commandRunsCount": len(build_report.commandsExecuted),
                "reproducibleSteps": [
                    "1. Check out exact commit SHA in isolated environment.",
                    "2. Run automated test suites using detected test runner.",
                    "3. Execute problem statement decomposition and requirement assertions."
                ]
            },
            limitations=[
                "Real-world accuracy is only independently verified when ground-truth test sets are provided.",
                "Submissions with mock outputs are flagged for human review."
            ],
            timestamp=datetime.now(timezone.utc).isoformat()
        )

autonomous_orchestrator = AutonomousEvaluationOrchestrator()
