"""
HackHub AI — Multi-Agent Evaluation Orchestrator
Coordinates the three specialized agents and shared originality engine.

Execution flow:
  1. Validate request and determine applicable agents
  2. Run shared originality engine (once per immutable submission version)
  3. Run Agent A: Problem Understanding (always)
  4. Run Agent B: Model & Code Evaluation (always for online rounds)
  5. Run Agent C: UI & Prototype Evaluation (when frontend exists)
  6. Consolidate all agent reports + originality into a single report
  7. Compute aggregate criterion scores and recommendation
"""
import time
import hashlib
import logging
import traceback
from typing import List, Dict, Any, Optional
from datetime import datetime, timezone
from fastapi import HTTPException

from app.schemas.multi_agent import (
    MultiAgentEvaluationRequest,
    ConsolidatedReport,
    ProblemUnderstandingReport,
    ModelCodeReport,
    UIPrototypeReport,
    OriginalityReport,
    AgentStatus,
)
from app.services.agents.problem_understanding_agent import problem_understanding_agent
from app.services.agents.model_code_agent import model_code_agent
from app.services.agents.ui_prototype_agent import ui_prototype_agent
from app.services.agents.originality_engine import originality_engine

logger = logging.getLogger(__name__)


# Which agents are applicable based on hackathon type
AGENT_APPLICABILITY = {
    "full_stack": ["problem_understanding", "model_code", "ui_prototype"],
    "frontend":   ["problem_understanding", "ui_prototype"],
    "backend":    ["problem_understanding", "model_code"],
    "model":      ["problem_understanding", "model_code"],
    "custom":     ["problem_understanding", "model_code", "ui_prototype"],
    "idea":       ["problem_understanding"],
}


class MultiAgentOrchestrator:
    """
    Coordinates the three specialized evaluation agents
    and the shared originality engine.
    """

    async def evaluate(self, request: MultiAgentEvaluationRequest) -> ConsolidatedReport:
        t0 = time.time()
        job_id = f"eval-{request.hackathon_id[:8]}-{request.team_id[:8]}-{int(t0)}"

        report = ConsolidatedReport(
            job_id=job_id,
            hackathon_id=request.hackathon_id,
            team_id=request.team_id,
            submission_id=request.submission_id or "",
            evaluation_type=request.evaluation_type or request.hackathon_type,
            timestamp=datetime.now(timezone.utc).isoformat(),
        )

        try:
            # ── 0. Fail-closed gate: never score pitch text behind encrypted or failed PDF/presentations ──
            from app.core.extraction_guard import check_blocked_presentation_extraction

            blocked = check_blocked_presentation_extraction(request.submission)
            if blocked is not None:
                status_label, reason = blocked
                msg = f"Not Assessed — {reason}"
                report.applicable_agents = ["problem_understanding"]
                report.problem_understanding.agent_status = AgentStatus.FAILED
                report.model_code.agent_status = AgentStatus.NOT_APPLICABLE
                report.ui_prototype.agent_status = AgentStatus.NOT_APPLICABLE
                report.total_score = 0.0
                report.percentage = 0.0
                report.recommendation = "reject"
                report.critical_weaknesses.append(msg)
                report.human_review_areas.append(msg)
                report.idea_evaluation = {
                    "evaluation_status": "failed",
                    "extraction_status": status_label,
                    "total_score": 0.0,
                    "percentage": 0.0,
                    "review_flags": [msg],
                }
                report.execution_time_ms = max(1, int((time.time() - t0) * 1000))
                return report

            # ── 1. Determine applicable agents ──
            is_idea = (request.evaluation_type == "idea" or request.hackathon_type == "idea")
            if is_idea:
                applicable = ["problem_understanding"]
                report.applicable_agents = applicable
            else:
                applicable = AGENT_APPLICABILITY.get(
                    request.hackathon_type, AGENT_APPLICABILITY["full_stack"]
                )
                report.applicable_agents = applicable

            # For offline rounds, UI prototype agent is typically not applicable
            if request.delivery_mode == "offline" and "ui_prototype" in applicable:
                applicable = [a for a in applicable if a != "ui_prototype"]
                report.applicable_agents = applicable

            # ── 2. Compute submission version hash ──
            files = request.submission.get("files", [])
            version_hash = self._compute_version_hash(files)
            report.submission_version_hash = version_hash

            # ── 3. Run shared originality engine ──
            logger.info(f"[{job_id}] Running originality engine...")
            orig_report = await originality_engine.analyze(
                submission_files=files,
                submission_metadata={
                    "commitSha": request.target_commit_sha or "",
                    "githubLink": request.submission.get("githubLink", ""),
                    "problemStatement": request.problem_statement,
                },
                corpus_submissions=request.corpus_submissions,
                github_url=request.submission.get("githubLink"),
            )
            report.originality = orig_report

            # Extract originality observations for sharing
            orig_observations = []
            if orig_report.risk_level != "low":
                orig_observations.append(f"Originality risk: {orig_report.risk_level} — {orig_report.risk_explanation}")
            for match in orig_report.matches[:3]:
                orig_observations.append(
                    f"Similarity match: {match.source_file} → {match.matched_source} ({match.similarity_score:.1f}%)"
                )

            # ── 4. Run Evaluation Pipeline ──
            if is_idea:
                logger.info(f"[{job_id}] Running Idea Evaluation Engine (Agent A Redesign)...")
                from app.services.idea_evaluation.idea_evaluator import idea_evaluator
                from dataclasses import asdict

                idea_rep = await idea_evaluator.evaluate(
                    problem_statement=request.problem_statement,
                    submission=request.submission,
                    criteria=request.criteria,
                    clear_input_binaries=True,
                )
                report.idea_evaluation = asdict(idea_rep)
                report.total_score = idea_rep.total_score
                report.max_total_score = idea_rep.max_score
                report.percentage = idea_rep.percentage
                report.overall_confidence = idea_rep.overall_confidence
                report.rubric_scores = idea_rep.criterion_scores
                report.key_strengths = list(idea_rep.overall_strengths)
                report.critical_weaknesses = list(idea_rep.overall_weaknesses)
                report.human_review_areas = list(idea_rep.review_flags)

                report.recommendation = idea_rep.recommendation or (
                    "advance" if idea_rep.percentage >= 65 else "needs_improvement" if idea_rep.percentage >= 35 else "reject"
                )

                report.problem_understanding.agent_status = (
                    AgentStatus.FAILED if idea_rep.evaluation_status == "failed" else AgentStatus.COMPLETED
                )
                report.problem_understanding.problem_summary = idea_rep.solution_summary
                report.problem_understanding.confidence = idea_rep.overall_confidence
                report.problem_understanding.overall_alignment = "strong" if idea_rep.percentage >= 65 else "partial" if idea_rep.percentage >= 35 else "weak"
                report.problem_understanding.criterion_scores = [
                    {"key": cs["key"], "name": cs["name"], "score": cs["recommended_marks"], "maxScore": cs["max_marks"], "feedback": cs["explanation"]}
                    for cs in idea_rep.criterion_scores
                ]
                report.model_code.agent_status = AgentStatus.NOT_APPLICABLE
                report.ui_prototype.agent_status = AgentStatus.NOT_APPLICABLE
            else:
                # ── 4a. Run Agent A: Problem Understanding ──
                if "problem_understanding" in applicable:
                    logger.info(f"[{job_id}] Running Problem Understanding Agent...")
                    agent_a_report = await problem_understanding_agent.evaluate(
                        problem_statement=request.problem_statement,
                        submission=request.submission,
                        criteria=request.criteria,
                        originality_observations=orig_observations,
                    )
                    report.problem_understanding = agent_a_report
                else:
                    report.problem_understanding.agent_status = AgentStatus.NOT_APPLICABLE

                # ── 4b. Run Agent B: Model & Code Evaluation ──
                if "model_code" in applicable:
                    logger.info(f"[{job_id}] Running Model & Code Agent...")
                    agent_b_report = await model_code_agent.evaluate(
                        submission=request.submission,
                        requirement_checklist=report.problem_understanding.requirement_checklist,
                        criteria=request.criteria,
                        originality_findings=[o for o in orig_observations],
                    )
                    report.model_code = agent_b_report
                else:
                    report.model_code.agent_status = AgentStatus.NOT_APPLICABLE

                # ── 4c. Run Agent C: UI & Prototype Evaluation ──
                if "ui_prototype" in applicable:
                    logger.info(f"[{job_id}] Running UI & Prototype Agent...")
                    agent_c_report = await ui_prototype_agent.evaluate(
                        submission=request.submission,
                        requirement_checklist=report.problem_understanding.requirement_checklist,
                        criteria=request.criteria,
                        originality_observations=orig_observations,
                    )
                    report.ui_prototype = agent_c_report
                else:
                    report.ui_prototype.agent_status = AgentStatus.NOT_APPLICABLE

                # ── 4d. Consolidate findings ──
                self._consolidate(report)

            # ── 8. Compute final scores ──
            if request.criteria:
                self._compute_final_scores(report, request.criteria, applicable)

            logger.info(f"[{job_id}] Multi-agent evaluation completed. Score: {report.total_score}/{report.max_total_score}")

        except HTTPException:
            raise
        except Exception as e:
            logger.error(f"[{job_id}] Orchestrator error: {e}\n{traceback.format_exc()}")
            report.critical_weaknesses.append(f"Evaluation error: {str(e)}")

        report.execution_time_ms = max(1, int((time.time() - t0) * 1000))
        return report

    def _compute_version_hash(self, files: List[Dict]) -> str:
        """Compute a deterministic hash of the submission content."""
        hasher = hashlib.sha256()
        for f in sorted(files, key=lambda x: x.get("path", "")):
            hasher.update(f.get("path", "").encode("utf-8"))
            hasher.update(f.get("content", "").encode("utf-8"))
        return hasher.hexdigest()[:16]

    def _consolidate(self, report: ConsolidatedReport) -> None:
        """Consolidate findings from all agents."""
        # Key strengths
        pa = report.problem_understanding
        mc = report.model_code
        ui = report.ui_prototype
        orig = report.originality

        if pa.agent_status == AgentStatus.COMPLETED:
            if pa.overall_alignment in ("strong",):
                report.key_strengths.append("Strong problem-solution alignment")
            for f in pa.alignment_findings:
                if f.alignment == "strong":
                    report.verified_findings.append(f"Requirement {f.requirement_id} verified: {f.evidence}")

        if mc.agent_status == AgentStatus.COMPLETED:
            if mc.overall_build_status == "PASSED":
                report.key_strengths.append("Build and tests pass successfully")
            if mc.project_structure_quality in ("good",):
                report.key_strengths.append("Good project structure and code organization")
            for vf in mc.verified_features:
                if vf.status.value == "VERIFIED":
                    report.verified_findings.append(f"Feature verified: {vf.feature[:60]}")

            # Failed tests
            for br in mc.build_results:
                if br.status == "FAILED":
                    report.failed_tests.append(f"{br.command}: exit code {br.exit_code}")

        if ui.agent_status == AgentStatus.COMPLETED:
            if ui.has_frontend:
                report.key_strengths.append(f"Frontend implementation with {ui.frontend_framework}")

        # Critical weaknesses
        if pa.agent_status == AgentStatus.COMPLETED and pa.overall_alignment == "weak":
            report.critical_weaknesses.append("Weak problem-solution alignment")
        if pa.missing_requirements:
            report.critical_weaknesses.append(
                f"{len(pa.missing_requirements)} missing requirement(s)"
            )
        if mc.agent_status == AgentStatus.COMPLETED:
            if mc.overall_build_status == "FAILED":
                report.critical_weaknesses.append("Build/test execution failed")
            high_findings = [f for f in mc.static_findings if f.severity in ("critical", "high")]
            if high_findings:
                report.critical_weaknesses.append(
                    f"{len(high_findings)} critical/high severity code finding(s)"
                )
            mock_models = [m for m in mc.ml_metrics if m.is_mock]
            if mock_models:
                report.critical_weaknesses.append("Mock/hardcoded model outputs detected")

        # Unverified claims
        if pa.unsupported_claims:
            report.unverified_claims.extend(pa.unsupported_claims)

        # Originality evidence
        if orig.risk_level != "low":
            report.originality_evidence.append(orig.risk_explanation)
        for match in orig.matches[:3]:
            if not match.is_boilerplate:
                report.originality_evidence.append(
                    f"{match.source_file} matches {match.matched_source} ({match.similarity_score:.1f}%)"
                )

        # Requirement coverage
        if pa.alignment_findings:
            total = len(pa.alignment_findings)
            covered = sum(
                1 for f in pa.alignment_findings
                if f.alignment in ("strong", "partial")
            )
            report.requirement_coverage_pct = round(
                (covered / total * 100) if total > 0 else 0, 1
            )

        # Human review areas
        review_areas = []
        if pa.judge_questions:
            review_areas.extend(pa.judge_questions)
        if orig.judge_questions:
            review_areas.extend(orig.judge_questions)
        if mc.security_issues:
            review_areas.append("Review security issues flagged by code analysis")
        report.human_review_areas = review_areas[:8]

    def _compute_final_scores(
        self,
        report: ConsolidatedReport,
        criteria: List[Dict[str, Any]],
        applicable_agents: List[str],
    ) -> None:
        """Compute final weighted scores from all agents."""
        if report.evaluation_type == "idea" and report.rubric_scores:
            return

        # Collect scores from each agent
        all_agent_scores: Dict[str, List[Dict[str, Any]]] = {}

        if report.problem_understanding.criterion_scores:
            all_agent_scores["problem_understanding"] = report.problem_understanding.criterion_scores
        if report.model_code.criterion_scores:
            all_agent_scores["model_code"] = report.model_code.criterion_scores
        if report.ui_prototype.criterion_scores:
            all_agent_scores["ui_prototype"] = report.ui_prototype.criterion_scores

        # Weight map based on hackathon type
        weight_map = self._get_agent_weights(report.evaluation_type, applicable_agents)

        # Aggregate per-criterion scores
        rubric_scores: List[Dict[str, Any]] = []
        total_score = 0.0
        max_total = 0.0

        for crit in criteria:
            key = crit.get("key", "criterion")
            max_score = float(crit.get("maxScore", 25))
            max_total += max_score

            # Weighted average from agents
            weighted_sum = 0.0
            weight_total = 0.0

            for agent_name, scores in all_agent_scores.items():
                agent_weight = weight_map.get(agent_name, 0.33)
                for s in scores:
                    if s.get("key", "").lower() == key.lower():
                        weighted_sum += s.get("score", 0) * agent_weight
                        weight_total += agent_weight
                        break

            if weight_total > 0:
                final_score = round(weighted_sum / weight_total, 1)
            else:
                final_score = 0.0

            # Clamp
            final_score = max(0.0, min(max_score, final_score))
            total_score += final_score

            rubric_scores.append({
                "key": key,
                "name": crit.get("name", key),
                "score": final_score,
                "maxScore": max_score,
                "agentContributions": {
                    agent_name: next(
                        (s.get("score", 0) for s in scores if s.get("key", "").lower() == key.lower()),
                        None
                    )
                    for agent_name, scores in all_agent_scores.items()
                },
            })

        report.rubric_scores = rubric_scores
        report.total_score = round(total_score, 1)
        report.max_total_score = round(max_total, 1)
        report.percentage = round(
            (total_score / max_total * 100) if max_total > 0 else 0, 1
        )

        # Per-agent score summary
        for agent_name, scores in all_agent_scores.items():
            agent_total = sum(s.get("score", 0) for s in scores)
            report.agent_scores[agent_name] = round(agent_total, 1)

        # Overall confidence (weighted average of agent confidences)
        confidences = []
        if report.problem_understanding.agent_status == AgentStatus.COMPLETED:
            confidences.append(report.problem_understanding.confidence)
        if report.model_code.agent_status == AgentStatus.COMPLETED:
            confidences.append(report.model_code.confidence)
        if report.ui_prototype.agent_status == AgentStatus.COMPLETED:
            confidences.append(report.ui_prototype.confidence)

        report.overall_confidence = round(
            sum(confidences) / len(confidences) if confidences else 0.0, 2
        )

        # Recommendation
        pct = report.percentage
        orig_risk = report.originality.risk_level

        if orig_risk == "high":
            report.recommendation = "needs_manual_review"
        elif pct >= 75:
            report.recommendation = "advance"
        elif pct >= 50:
            report.recommendation = "needs_manual_review"
        elif pct >= 25:
            report.recommendation = "needs_improvement"
        else:
            report.recommendation = "at_risk"

        # Override if critical weaknesses
        if len(report.critical_weaknesses) >= 3:
            report.recommendation = "needs_manual_review"

    def _get_agent_weights(
        self, evaluation_type: str, applicable: List[str]
    ) -> Dict[str, float]:
        """Get weight distribution for agents based on hackathon type."""
        if evaluation_type == "idea":
            return {
                "problem_understanding": 1.0,
            }
        elif evaluation_type == "frontend":
            return {
                "problem_understanding": 0.3,
                "ui_prototype": 0.7,
            }
        elif evaluation_type == "backend":
            return {
                "problem_understanding": 0.3,
                "model_code": 0.7,
            }
        elif evaluation_type == "model":
            return {
                "problem_understanding": 0.25,
                "model_code": 0.75,
            }
        else:
            # full_stack / custom
            weights = {}
            if "problem_understanding" in applicable:
                weights["problem_understanding"] = 0.25
            if "model_code" in applicable:
                weights["model_code"] = 0.45
            if "ui_prototype" in applicable:
                weights["ui_prototype"] = 0.30
            return weights


multi_agent_orchestrator = MultiAgentOrchestrator()
