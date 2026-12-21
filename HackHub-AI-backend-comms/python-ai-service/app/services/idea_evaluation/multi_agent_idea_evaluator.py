"""
HackHub AI — Multi-Agent Round 1 Idea Evaluation Pipeline (Stages 1–9)

Implements 7 specialized evaluation agents operating over a shared evaluation
context (exact assigned problem statement, structured slide content, 7-requirement
semantic mapping, configured rubric, and hackathon domain):

  Agent 1: Document Intelligence Agent
  Agent 2: Problem Understanding Agent
  Agent 3: Innovation Analyzer
  Agent 4: Technical Feasibility Agent
  Agent 5: Solution Quality Agent
  Agent 6: Impact Analyzer
  Agent 7: Consensus & Evidence Verification Agent

Every score is derived strictly from the configured rubric weights using validated
evidence from the actual extracted presentation — never from heading presence or
tech buzzwords alone, and never fabricating content on extraction failures.
"""
import asyncio
import json
import logging
import re
import time
from dataclasses import dataclass, field, asdict
from typing import Any, Dict, List, Optional, Tuple

from app.services.idea_evaluation.document_intelligence import (
    DocumentIntelligenceResult,
    StructuredSlide,
    document_intelligence_agent,
)
from app.services.idea_evaluation.requirement_analyzer import (
    SEVEN_REQUIREMENTS,
    requirement_semantic_analyzer,
)
from app.services.idea_evaluation.rubric_scorer import (
    compute_deterministic_normalized_score,
    get_domain_rubric_template,
)
from app.services.llm_provider import llm_provider

logger = logging.getLogger("hackhub.round1_multi_agent")

MODEL_VERSION_DEFAULT = "hackhub-round1-7req-v2.0"
PROMPT_VERSION_DEFAULT = "round1-7req-prompt-v2.0"


@dataclass
class SlideEvidence:
    slideNumber: int
    excerpt: str
    verified: bool = True


@dataclass
class AgentAssessment:
    agentName: str
    focusArea: str
    scoreOutOf10: float
    reason: str
    strengths: List[str] = field(default_factory=list)
    weaknesses: List[str] = field(default_factory=list)
    missingInfo: List[str] = field(default_factory=list)
    suggestions: List[str] = field(default_factory=list)
    evidence: List[SlideEvidence] = field(default_factory=list)
    rawConfidence: float = 0.7


def _clamp10(val: float) -> float:
    return round(min(10.0, max(0.0, float(val))), 2)


def _evidence_for_slides(
    slides: List[StructuredSlide],
    slide_numbers: List[int],
    fallback_excerpt: str = "",
    max_items: int = 2,
) -> List[SlideEvidence]:
    by_num = {s.slideNumber: s for s in slides}
    out: List[SlideEvidence] = []
    for num in slide_numbers[:max_items]:
        sl = by_num.get(num)
        if not sl:
            continue
        raw = f"{sl.text} {sl.speakerNotes}".strip()
        snippet = (raw or fallback_excerpt).replace("\n", " ").strip()[:220]
        if snippet:
            out.append(SlideEvidence(slideNumber=num, excerpt=snippet, verified=True))
    return out


# ── Specialized Agents 2–6 (operating on Stage 1–6 Shared Context) ───────────

class ProblemAnalyzerAgent:
    """Agent 2 — Evaluates Problem Statement clarity and exact Assigned Problem Alignment."""

    def analyze(
        self,
        doc: DocumentIntelligenceResult,
        semantic: Dict[str, Any],
        problem_statement: Optional[Dict[str, Any]],
    ) -> AgentAssessment:
        req = semantic["sevenRequirements"]["problem_statement"]
        alignment = semantic["problemAlignment"]
        ev = _evidence_for_slides(doc.slides, req["slideReferences"], req["extractedExplanation"])

        strengths: List[str] = []
        weaknesses: List[str] = []
        missing: List[str] = list(req["missingInformation"])
        suggestions: List[str] = []

        if alignment["hasAssignedProblem"] and alignment["unrelatedProposalDetected"]:
            score = min(2.5, max(0.5, alignment["relevanceScore"] * 9.0))
            weaknesses.append(
                f"Submitted proposal does not address the team's assigned problem statement ('{alignment['assignedProblemTitle']}')."
            )
            weaknesses.extend(alignment["alignmentGaps"][:2])
            suggestions.append(
                f"Re-align problem framing and solution scope directly with '{alignment['assignedProblemTitle']}' objectives and constraints."
            )
            reason = (
                f"Proposal flagged as unrelated to assigned problem ('{alignment['assignedProblemTitle']}'); "
                f"semantic overlap {int(alignment['relevanceScore'] * 100)}%."
            )
            conf = 0.88
        elif req["presenceStatus"] == "Missing":
            score = 1.5
            weaknesses.append("Problem Statement content could not be found in presentation slides.")
            suggestions.append("Dedicate a clear slide explaining the target problem, affected users, and baseline constraints.")
            reason = "Problem Statement is missing from extracted presentation content."
            conf = 0.78
        elif req["completeness"] == "insufficient":
            score = 2.6
            weaknesses.append("Problem Statement heading appears, but actual explanation is vague or placeholder-only.")
            suggestions.append("Replace generic heading placeholders with concrete problem context, constraints, and failure modes.")
            reason = "Problem Statement heading exists without substantive explanation."
            conf = 0.8
        else:
            comp = float(req["completenessScore"])
            rel = float(alignment["relevanceScore"]) if alignment["hasAssignedProblem"] else 0.78
            corr_factor = 1.0 if req["qualityChecks"]["correctness"]["status"] == "sound" else 0.65
            score = 1.5 + (4.2 * comp + 4.3 * rel) * corr_factor
            if alignment.get("misunderstoodProblemDetected"):
                score = min(score, 5.2)
                weaknesses.extend(alignment["alignmentGaps"][:2])
                suggestions.append("Explicitly address the stated constraints and acceptance criteria of your assigned problem.")
            if alignment.get("alignmentStrengths"):
                strengths.extend(alignment["alignmentStrengths"][:2])
            if ev:
                strengths.append(f"Problem framing evidenced on Slide {ev[0].slideNumber}: \"{ev[0].excerpt[:95]}\".")
            weaknesses.extend(req["specificFindings"][:2])
            if missing:
                suggestions.append(missing[0])
            reason = (
                f"Problem Statement status: {req['presenceStatus']} ({req['completeness']}); "
                f"assigned problem alignment: {alignment['overallRelevance']}."
            )
            conf = 0.88 if ev and alignment["hasAssignedProblem"] else 0.72

        return AgentAssessment(
            agentName="Agent 2 — Problem Understanding Agent",
            focusArea="problem_understanding",
            scoreOutOf10=_clamp10(score),
            reason=reason,
            strengths=list(dict.fromkeys(strengths)),
            weaknesses=list(dict.fromkeys(weaknesses)),
            missingInfo=list(dict.fromkeys(missing)),
            suggestions=list(dict.fromkeys(suggestions)),
            evidence=ev,
            rawConfidence=conf,
        )


class InnovationAnalyzerAgent:
    """Agent 3 — Evaluates Innovation & Uniqueness mechanisms vs hype claims."""

    def analyze(self, doc: DocumentIntelligenceResult, semantic: Dict[str, Any]) -> AgentAssessment:
        req = semantic["sevenRequirements"]["innovation_uniqueness"]
        alignment = semantic["problemAlignment"]
        consistency = semantic["crossRequirementConsistency"]
        ev = _evidence_for_slides(doc.slides, req["slideReferences"], req["extractedExplanation"])

        strengths, weaknesses, suggestions = [], [], []
        missing = list(req["missingInformation"])

        innov_contrs = [
            c for c in consistency["contradictions"]
            if "innovation_uniqueness" in c.get("affectedRequirements", [])
        ]

        if req["presenceStatus"] == "Missing":
            score = 2.0
            weaknesses.append("Innovation & Uniqueness explanation is missing from the slides.")
            suggestions.append("Explain concretely how your approach improves upon existing baselines or workflows.")
            reason = "No verifiable innovation or differentiation section identified."
            conf = 0.74
        elif req["completeness"] == "insufficient":
            score = 2.8
            weaknesses.append("Innovation heading found without substantive differentiation or mechanism details.")
            suggestions.append("Detail the specific workflow, data, or architectural advantage instead of buzzwords.")
            reason = "Innovation heading lacks supporting mechanism explanation."
            conf = 0.78
        else:
            comp = float(req["completenessScore"])
            corr = req["qualityChecks"]["correctness"]["status"]
            rel = float(req["qualityChecks"]["relevance"]["score"]) if alignment["hasAssignedProblem"] else 0.75
            score = 2.4 + comp * 5.2 + rel * 2.2
            if corr != "sound":
                score = min(score, 4.8)
                weaknesses.append(req["qualityChecks"]["correctness"]["detail"])
                suggestions.append("Replace generic novelty adjectives with measurable comparisons against existing solutions.")
            if innov_contrs:
                score = max(1.5, score - 2.2)
                weaknesses.extend(c["explanation"] for c in innov_contrs)
            if ev and not weaknesses:
                strengths.append(f"Differentiation mechanism documented on Slide {ev[0].slideNumber}: \"{ev[0].excerpt[:95]}\".")
            elif ev and comp >= 0.7:
                strengths.append(f"Innovation details found on Slide {ev[0].slideNumber}.")
            if missing and not suggestions:
                suggestions.append(missing[0])
            reason = (
                f"Innovation status: {req['presenceStatus']} ({req['completeness']}); "
                f"correctness={corr}."
            )
            conf = 0.84 if ev and corr == "sound" else 0.68

        return AgentAssessment(
            agentName="Agent 3 — Innovation Analyzer",
            focusArea="innovation",
            scoreOutOf10=_clamp10(score),
            reason=reason,
            strengths=list(dict.fromkeys(strengths)),
            weaknesses=list(dict.fromkeys(weaknesses)),
            missingInfo=list(dict.fromkeys(missing)),
            suggestions=list(dict.fromkeys(suggestions)),
            evidence=ev,
            rawConfidence=conf,
        )


class TechnicalFeasibilityAgent:
    """Agent 4 — Evaluates Technical Approach, Technology Stack & Practical Feasibility."""

    def analyze(
        self,
        doc: DocumentIntelligenceResult,
        semantic: Dict[str, Any],
        domain: str,
    ) -> AgentAssessment:
        tech_req = semantic["sevenRequirements"]["technical_approach"]
        stack_req = semantic["sevenRequirements"]["technology_stack"]
        feas = semantic["technicalFeasibility"]
        consistency = semantic["crossRequirementConsistency"]

        combined_slides = sorted(set(tech_req["slideReferences"] + stack_req["slideReferences"]))
        ev = _evidence_for_slides(
            doc.slides,
            combined_slides,
            f"{tech_req['extractedExplanation']} {stack_req['extractedExplanation']}",
        )

        strengths: List[str] = []
        weaknesses: List[str] = []
        missing: List[str] = list(dict.fromkeys([*tech_req["missingInformation"], *stack_req["missingInformation"]]))
        suggestions: List[str] = []

        tech_contrs = [
            c for c in consistency["contradictions"]
            if "technical_approach" in c.get("affectedRequirements", [])
            or "technology_stack" in c.get("affectedRequirements", [])
        ]

        verdict = feas["verdict"]
        base_feas = float(feas["feasibilityScore"])

        if verdict == "Technically infeasible":
            score = min(2.4, max(0.5, base_feas * 10.0))
            weaknesses.extend(feas["majorRisks"][:3])
            suggestions.append("Resolve physical/architectural impossibilities and align stack capabilities with realistic latency and runtime limits.")
        elif verdict == "Not sufficiently justified":
            score = 2.6
            weaknesses.extend(feas["majorRisks"][:2])
            suggestions.append("Provide system component architecture, data flow, and justified technology stack choices.")
        else:
            tech_comp = float(tech_req["completenessScore"])
            stack_comp = float(stack_req["completenessScore"])
            score = 1.8 + base_feas * 5.0 + tech_comp * 1.8 + stack_comp * 1.4
            if tech_contrs:
                score = min(score, 4.8)
                weaknesses.extend(c["explanation"] for c in tech_contrs[:2])
                suggestions.append("Resolve inconsistencies between architecture claims and the chosen technology stack.")
            if any(s.hasDiagrams for s in doc.slides):
                strengths.append("Includes visual architecture diagrams or tables supporting implementation clarity.")
            if feas["detectedTechnologies"]:
                strengths.append(f"Concrete stack identified: {', '.join(feas['detectedTechnologies'][:6])}.")
            if ev:
                strengths.append(f"Technical architecture evidenced on Slide {ev[0].slideNumber}.")
            weaknesses.extend(tech_req["specificFindings"][:2] + stack_req["specificFindings"][:2])
            if feas["majorRisks"]:
                weaknesses.extend(feas["majorRisks"][:2])
            if missing and not suggestions:
                suggestions.append(missing[0])

        # Domain check integration
        d_lower = (domain or "").lower()
        txt_low = doc.fullText.lower()
        if "model" in d_lower and not any(w in txt_low for w in ["dataset", "train", "validation", "accuracy", "f1", "rmse", "auc", "model"]):
            weaknesses.append("Model Development domain expects explicit dataset, baseline, and validation metrics.")
            missing.append("Model training dataset & validation metric specification")
            score = min(score, 6.0)

        reason = (
            f"Feasibility assessed as '{verdict}' ({domain}); "
            f"Technical Approach={tech_req['presenceStatus']}, Tech Stack={stack_req['presenceStatus']}."
        )
        conf = 0.88 if ev and not tech_contrs else 0.72 if ev else 0.48

        return AgentAssessment(
            agentName="Agent 4 — Technical Feasibility Agent",
            focusArea="technical_feasibility",
            scoreOutOf10=_clamp10(score),
            reason=reason,
            strengths=list(dict.fromkeys(strengths)),
            weaknesses=list(dict.fromkeys(weaknesses)),
            missingInfo=list(dict.fromkeys(missing)),
            suggestions=list(dict.fromkeys(suggestions)),
            evidence=ev,
            rawConfidence=conf,
        )


class SolutionQualityAgent:
    """Agent 5 — Evaluates Proposed Solution completeness, workflow & problem-solution fit."""

    def analyze(self, doc: DocumentIntelligenceResult, semantic: Dict[str, Any]) -> AgentAssessment:
        req = semantic["sevenRequirements"]["proposed_solution"]
        alignment = semantic["problemAlignment"]
        consistency = semantic["crossRequirementConsistency"]
        ev = _evidence_for_slides(doc.slides, req["slideReferences"], req["extractedExplanation"])

        strengths, weaknesses, suggestions = [], [], []
        missing = list(req["missingInformation"])

        sol_contrs = [
            c for c in consistency["contradictions"]
            if "proposed_solution" in c.get("affectedRequirements", [])
        ]

        if req["presenceStatus"] == "Missing":
            score = 1.6
            weaknesses.append("Proposed Solution description is missing from presentation slides.")
            suggestions.append("Describe your proposed solution, core features, and how users interact end-to-end.")
            reason = "Proposed Solution section is missing."
            conf = 0.78
        elif req["completeness"] == "insufficient":
            score = 2.6
            weaknesses.append("Proposed Solution heading exists without concrete workflow or feature explanation.")
            suggestions.append("Detail concrete product features and how they solve the stated bottlenecks.")
            reason = "Proposed Solution heading is hollow or placeholder-only."
            conf = 0.8
        else:
            comp = float(req["completenessScore"])
            rel = float(alignment["relevanceScore"]) if alignment["hasAssignedProblem"] else 0.78
            # Relevance impacts whether the proposed solution actually solves the team's problem
            if alignment["hasAssignedProblem"] and alignment["unrelatedProposalDetected"]:
                score = min(3.2, 1.5 + comp * 2.0)
                weaknesses.append(f"Solution is well-formed on its own topic but does not address '{alignment['assignedProblemTitle']}'.")
                suggestions.append("Ensure proposed features directly resolve the assigned hackathon problem requirements.")
            else:
                score = 2.0 + comp * 4.5 + rel * 3.2
            if sol_contrs:
                score = max(1.8, score - 1.8)
                weaknesses.extend(c["explanation"] for c in sol_contrs[:2])
            if ev and score >= 5.0:
                strengths.append(f"Proposed solution workflow detailed on Slide {ev[0].slideNumber}: \"{ev[0].excerpt[:95]}\".")
            if missing and not suggestions:
                suggestions.append(missing[0])
            reason = (
                f"Proposed Solution status: {req['presenceStatus']} ({req['completeness']}); "
                f"problem relevance={alignment['overallRelevance']}."
            )
            conf = 0.85 if ev else 0.55

        return AgentAssessment(
            agentName="Agent 5 — Solution Quality Agent",
            focusArea="solution_quality",
            scoreOutOf10=_clamp10(score),
            reason=reason,
            strengths=list(dict.fromkeys(strengths)),
            weaknesses=list(dict.fromkeys(weaknesses)),
            missingInfo=list(dict.fromkeys(missing)),
            suggestions=list(dict.fromkeys(suggestions)),
            evidence=ev,
            rawConfidence=conf,
        )


class ImpactAnalyzerAgent:
    """Agent 6 — Evaluates Target Users / Impact and Expected Outcome deliverables."""

    def analyze(self, doc: DocumentIntelligenceResult, semantic: Dict[str, Any]) -> AgentAssessment:
        impact_req = semantic["sevenRequirements"]["target_users_impact"]
        outcome_req = semantic["sevenRequirements"]["expected_outcome"]
        alignment = semantic["problemAlignment"]

        combined_slides = sorted(set(impact_req["slideReferences"] + outcome_req["slideReferences"]))
        ev = _evidence_for_slides(
            doc.slides,
            combined_slides,
            f"{impact_req['extractedExplanation']} {outcome_req['extractedExplanation']}",
        )

        strengths, weaknesses, suggestions = [], [], []
        missing = list(dict.fromkeys([*impact_req["missingInformation"], *outcome_req["missingInformation"]]))

        if impact_req["presenceStatus"] == "Missing" and outcome_req["presenceStatus"] == "Missing":
            score = 1.8
            weaknesses.append("Both Target Users / Impact and Expected Outcome explanations are missing.")
            suggestions.append("Identify target beneficiaries and define measurable deliverables / KPIs.")
            reason = "Missing target user impact and expected outcome sections."
            conf = 0.74
        else:
            imp_comp = float(impact_req["completenessScore"])
            out_comp = float(outcome_req["completenessScore"])
            avg_comp = (imp_comp + out_comp) / 2.0
            rel = float(alignment["relevanceScore"]) if alignment["hasAssignedProblem"] else 0.78
            if alignment["hasAssignedProblem"] and alignment["unrelatedProposalDetected"]:
                score = min(3.4, 1.5 + avg_comp * 2.5)
                weaknesses.append("Target audience and impact do not match beneficiaries of the assigned problem statement.")
            else:
                score = 2.0 + avg_comp * 5.2 + rel * 2.6
            if impact_req["presenceStatus"] == "Missing":
                weaknesses.append("Target Users / Impact section missing.")
                score = min(score, 5.5)
            if outcome_req["presenceStatus"] == "Missing":
                weaknesses.append("Expected Outcome / Deliverables section missing.")
                score = min(score, 5.5)
            if outcome_req["qualityChecks"]["correctness"]["status"] != "sound":
                weaknesses.append(outcome_req["qualityChecks"]["correctness"]["detail"])
                score = max(2.0, score - 1.4)
            if ev and score >= 5.0:
                strengths.append(f"Target impact/outcomes supported on Slide {ev[0].slideNumber}: \"{ev[0].excerpt[:95]}\".")
            weaknesses.extend(impact_req["specificFindings"][:1] + outcome_req["specificFindings"][:1])
            if missing and not suggestions:
                suggestions.append(missing[0])
            reason = (
                f"Target Users/Impact={impact_req['presenceStatus']}, Expected Outcome={outcome_req['presenceStatus']}."
            )
            conf = 0.82 if ev else 0.52

        return AgentAssessment(
            agentName="Agent 6 — Impact Analyzer",
            focusArea="expected_impact",
            scoreOutOf10=_clamp10(score),
            reason=reason,
            strengths=list(dict.fromkeys(strengths)),
            weaknesses=list(dict.fromkeys(weaknesses)),
            missingInfo=list(dict.fromkeys(missing)),
            suggestions=list(dict.fromkeys(suggestions)),
            evidence=ev,
            rawConfidence=conf,
        )


# ── Evidence Validator & Consensus Verification (Agent 7) ────────────────────

class EvidenceValidatorAgent:
    """
    Verifies every slide reference across all agent outputs so fabricated or
    out-of-range slide citations are caught and stripped before consolidation.
    """

    def validate(
        self,
        assessments: List[AgentAssessment],
        doc: DocumentIntelligenceResult,
    ) -> Dict[str, Any]:
        slides_by_num = {s.slideNumber: s for s in doc.slides}
        total_citations = 0
        verified_citations = 0
        unsupported_claims: List[str] = []

        for assessment in assessments:
            verified_ev: List[SlideEvidence] = []
            for ev in assessment.evidence:
                total_citations += 1
                slide = slides_by_num.get(ev.slideNumber)
                if slide:
                    diag_text = " ".join(getattr(slide, "diagramDescriptions", None) or [])
                    head_text = " ".join(getattr(slide, "headings", None) or [])
                    slide_blob = f"{slide.text} {head_text} {diag_text} {slide.speakerNotes}".lower()
                    excerpt_tokens = [
                        w
                        for w in re.findall(r"[\u0C00-\u0C7F]{2,}|[\u0900-\u097F]{2,}|[a-z0-9]{4,}", ev.excerpt.lower())[:6]
                    ]
                    overlap = sum(1 for tok in excerpt_tokens if tok in slide_blob)
                    if not excerpt_tokens or overlap >= max(1, len(excerpt_tokens) // 2):
                        ev.verified = True
                        verified_citations += 1
                        verified_ev.append(ev)
                    else:
                        ev.verified = False
                        unsupported_claims.append(
                            f"{assessment.agentName}: citation on Slide {ev.slideNumber} did not match extracted slide content."
                        )
                else:
                    ev.verified = False
                    unsupported_claims.append(
                        f"{assessment.agentName}: referenced non-existent Slide {ev.slideNumber}."
                    )
            assessment.evidence = verified_ev

        coverage = round(
            (verified_citations / max(1, total_citations))
            if total_citations > 0
            else (0.3 if doc.fullText.strip() else 0.0),
            3,
        )
        return {
            "agentName": "Agent 7 — Consensus & Evidence Verification Agent",
            "status": "verified" if len(unsupported_claims) == 0 else "flagged",
            "totalCitationsChecked": total_citations,
            "verifiedCitations": verified_citations,
            "evidenceCoverage": coverage,
            "unsupportedClaims": unsupported_claims,
            "antiHallucinationPassed": len(unsupported_claims) == 0,
        }


class EvaluationConsensusAgent:
    """
    Agent 7 — Consolidates 7-requirement analysis, specialized agent outputs,
    cross-requirement contradictions, confidence breakdown, exceptions, and
    deterministic rubric scoring into the complete Stage 9 Report.
    """

    def consolidate(
        self,
        doc: DocumentIntelligenceResult,
        semantic: Dict[str, Any],
        assessments: List[AgentAssessment],
        evidence_validation: Dict[str, Any],
        rubric_criteria: List[Dict[str, Any]],
        domain: str,
        scoring_scale: float = 10.0,
        exception_rules: Optional[Dict[str, Any]] = None,
        evaluation_method: str = "deterministic_evidence_multi_agent",
        model_version: str = MODEL_VERSION_DEFAULT,
        rubric_version: str = "rubric-v2.0",
    ) -> Dict[str, Any]:
        rules = exception_rules or {}
        max_spread = float(rules.get("maxAgentSpread", 25.0))
        min_conf_thresh = float(rules.get("minConfidenceThreshold", 0.6))
        min_ev_thresh = float(rules.get("minEvidenceCoverage", 0.4))

        # Check complete extraction failure on uploaded document (do not mask corrupt deck using Step 1 title alone)
        extraction_critically_failed = (
            doc.documentStatus == "failed"
            and (doc.formatType in ("pptx", "ppt", "pdf", "rejected") or len((doc.fullText or "").strip()) < 25)
        )

        by_focus: Dict[str, List[AgentAssessment]] = {}
        for a in assessments:
            by_focus.setdefault(a.focusArea, []).append(a)

        agent_raw_scores = []
        disagreement_spread = 0.0
        contradictions: List[str] = [c["explanation"] for c in semantic["crossRequirementConsistency"]["contradictions"]]

        scores_list = [a.scoreOutOf10 for a in assessments]
        if scores_list and not extraction_critically_failed:
            spread_100 = round((max(scores_list) - min(scores_list)) * 10.0, 2)
            disagreement_spread = spread_100
            if spread_100 > max_spread:
                contradictions.append(
                    f"Specialized agent scores diverge by {spread_100} points (threshold {max_spread})."
                )

        # Avoid double-penalizing an unrelated problem across purely technical/impact criteria unless criterion itself measures alignment
        for crit in rubric_criteria:
            c_key = str(crit.get("key") or crit.get("name", "")).strip().lower().replace(" ", "_")
            c_name = crit.get("name") or c_key
            matched_agents = by_focus.get(c_key, [])
            if not matched_agents:
                if "problem" in c_key or "align" in c_key:
                    matched_agents = by_focus.get("problem_understanding", [])
                elif "innov" in c_key or "unique" in c_key:
                    matched_agents = by_focus.get("innovation", [])
                elif "feasib" in c_key or "tech" in c_key or "method" in c_key or "arch" in c_key or "stack" in c_key:
                    matched_agents = by_focus.get("technical_feasibility", [])
                elif "solut" in c_key or "qual" in c_key or "impl" in c_key:
                    matched_agents = by_focus.get("solution_quality", [])
                elif "impact" in c_key or "user" in c_key or "outcome" in c_key or "valid" in c_key:
                    matched_agents = by_focus.get("expected_impact", [])

            if not matched_agents:
                matched_agents = assessments[:2]

            if extraction_critically_failed:
                agent_raw_scores.append({
                    "key": c_key,
                    "name": c_name,
                    "score": 0.0,
                    "reason": "Document extraction failed; technical error logged so no arbitrary proposal score was assigned.",
                    "evidence": [],
                    "missingEvidence": ["Readable slide content from presentation document"],
                    "strengths": [],
                    "weaknesses": [],
                    "improvementSuggestions": ["Re-upload a valid PPTX/PDF or click Retry Extraction."],
                    "confidence": 0.0,
                })
                continue

            avg_score = sum(a.scoreOutOf10 for a in matched_agents) / max(1, len(matched_agents))
            # Scale proportionally if organizer configured custom scale != 10
            if scoring_scale and scoring_scale != 10.0:
                avg_score = round((avg_score / 10.0) * float(scoring_scale), 2)

            combined_ev, reasons, strengths, weaknesses, missing, suggestions = [], [], [], [], [], []
            for a in matched_agents:
                reasons.append(a.reason)
                strengths.extend(a.strengths)
                weaknesses.extend(a.weaknesses)
                missing.extend(a.missingInfo)
                suggestions.extend(a.suggestions)
                for ev in a.evidence:
                    combined_ev.append({"slideNumber": ev.slideNumber, "excerpt": ev.excerpt, "verified": ev.verified})

            avg_conf = sum(a.rawConfidence for a in matched_agents) / max(1, len(matched_agents))
            if not combined_ev:
                avg_conf = min(avg_conf, 0.45)

            agent_raw_scores.append({
                "key": c_key,
                "name": c_name,
                "score": round(avg_score, 2),
                "reason": " ".join(dict.fromkeys(reasons)),
                "evidence": combined_ev,
                "missingEvidence": list(dict.fromkeys(missing)),
                "strengths": list(dict.fromkeys(strengths)),
                "weaknesses": list(dict.fromkeys(weaknesses)),
                "improvementSuggestions": list(dict.fromkeys(suggestions)),
                "confidence": round(avg_conf, 3),
            })

        scoring = compute_deterministic_normalized_score(
            agent_raw_scores,
            rubric_criteria,
            scoring_scale=scoring_scale,
        )

        comp_pct = float(semantic["presentationCompleteness"]["completenessPercentage"]) / 100.0
        extraction_quality = round(doc.extractionQualityScore, 3)
        evidence_coverage = round(float(evidence_validation.get("evidenceCoverage", 0.0)), 3)
        agent_agreement = round(max(0.0, 1.0 - (disagreement_spread / 60.0)), 3)
        info_completeness = round(comp_pct, 3)
        output_validation = 1.0 if scoring["weightsValid"] and evidence_validation["antiHallucinationPassed"] else 0.55

        measurable_confidence = 0.0 if extraction_critically_failed else round(
            0.25 * extraction_quality
            + 0.25 * evidence_coverage
            + 0.20 * agent_agreement
            + 0.15 * info_completeness
            + 0.15 * output_validation,
            3,
        )

        # Add comprehensive Exception Detection (Section 13 + OCR states)
        exception_flags: List[str] = []
        if doc.documentStatus == "failed" and rules.get("flagExtractionFailure", True):
            exception_flags.append("extraction_failure")
        if doc.ocrStatus == "ocr_partial" or doc.pagesFailedOcr:
            exception_flags.append("ocr_partial")
        if doc.ocrAttempted and doc.extractionQualityScore < 0.4:
            exception_flags.append("low_confidence")
        if not semantic["problemAlignment"]["hasAssignedProblem"] and rules.get("requireAssignedProblem", False):
            exception_flags.append("missing_problem_statement")
        if not scoring["weightsValid"]:
            exception_flags.append("invalid_output")
        if not extraction_critically_failed:
            if disagreement_spread > max_spread:
                exception_flags.append("agent_disagreement")
            if evidence_coverage < min_ev_thresh:
                exception_flags.append("low_evidence_coverage")
            if measurable_confidence < min_conf_thresh:
                exception_flags.append("low_confidence")
            if semantic["presentationCompleteness"]["missingCount"] >= 4 and rules.get("flagMissingInfo", True):
                exception_flags.append("missing_information")

        exception_flags = list(dict.fromkeys(exception_flags))

        all_strengths = list(dict.fromkeys(s for a in assessments for s in a.strengths))
        all_weaknesses = list(dict.fromkeys(w for a in assessments for w in a.weaknesses))
        missing_reqs = [
            f"{r['label']} ({r['presenceStatus']} — {r['completeness']})"
            for r in semantic["presentationCompleteness"]["requirements"]
            if r["presenceStatus"] not in ("Found", "Not Assessed") or r["completeness"] in ("insufficient", "partial")
        ]
        all_missing = list(dict.fromkeys([*missing_reqs, *(m for a in assessments for m in a.missingInfo)]))
        all_suggestions = list(dict.fromkeys(sg for a in assessments for sg in a.suggestions))
        technical_concerns = list(dict.fromkeys(semantic["technicalFeasibility"]["majorRisks"] + contradictions))

        overall = 0.0 if extraction_critically_failed else scoring["overallScore"]
        if extraction_critically_failed:
            recommendation = "needs_manual_review"
            eval_status = "failed"
        elif "extraction_failure" in exception_flags or "low_confidence" in exception_flags or "invalid_output" in exception_flags:
            recommendation = "needs_manual_review"
            eval_status = "completed"
        elif semantic["problemAlignment"]["unrelatedProposalDetected"]:
            recommendation = "eliminate" if overall < 55.0 else "hold"
            eval_status = "completed"
        elif overall >= 70.0 and scoring["mandatoryPassed"]:
            recommendation = "advance"
            eval_status = "completed"
        elif overall >= 45.0:
            recommendation = "hold"
            eval_status = "completed"
        else:
            recommendation = "eliminate"
            eval_status = "completed"

        # Add Agent 1 (Document Intelligence) and Agent 7 (Consensus & Verification) explicitly to agentOutputs
        doc_agent_summary = {
            "agentName": "Agent 1 — Document Intelligence Agent",
            "focusArea": "document_intelligence",
            "scoreOutOf10": round(extraction_quality * 10.0, 1),
            "reason": (
                f"Extracted {len(doc.slides)} slide/page(s) ({doc.formatType.upper() or 'TEXT'}); "
                f"Completeness {semantic['presentationCompleteness']['foundCount']}/7 Found, "
                f"{semantic['presentationCompleteness']['partiallyFoundCount']}/7 Partial, "
                f"{semantic['presentationCompleteness']['missingCount']}/7 Missing."
            ),
            "strengths": [f"Processed {len(doc.slides)} slide(s) with status '{doc.documentStatus}'."] if doc.slides else [],
            "weaknesses": list(doc.processingErrors or doc.processingWarnings),
            "missingInfo": missing_reqs,
            "suggestions": ["Ensure all 7 required presentation sections include substantive explanations."] if missing_reqs else [],
            "evidence": [],
            "rawConfidence": extraction_quality,
        }
        consensus_agent_summary = {
            "agentName": "Agent 7 — Consensus & Evidence Verification Agent",
            "focusArea": "consensus_verification",
            "scoreOutOf10": round(overall / 10.0, 2),
            "reason": (
                f"Verified {evidence_validation['verifiedCitations']}/{evidence_validation['totalCitationsChecked']} slide citations; "
                f"Problem Alignment={semantic['problemAlignment']['overallRelevance']}; "
                f"Feasibility={semantic['technicalFeasibility']['verdict']}; Score={overall}/100."
            ),
            "strengths": all_strengths[:3],
            "weaknesses": technical_concerns[:3],
            "missingInfo": all_missing[:3],
            "suggestions": all_suggestions[:3],
            "evidence": [],
            "rawConfidence": measurable_confidence,
        }

        agent_outputs_list = [
            doc_agent_summary,
            *[
                {
                    "agentName": a.agentName,
                    "focusArea": a.focusArea,
                    "scoreOutOf10": a.scoreOutOf10,
                    "reason": a.reason,
                    "strengths": a.strengths,
                    "weaknesses": a.weaknesses,
                    "missingInfo": a.missingInfo,
                    "suggestions": a.suggestions,
                    "evidence": [asdict(ev) for ev in a.evidence],
                    "rawConfidence": a.rawConfidence,
                }
                for a in assessments
            ],
            consensus_agent_summary,
        ]

        # Build requirementsMatrix cleanly for AIReport compatibility
        requirements_matrix = [
            {
                "requirementId": req["key"],
                "requirementName": req["label"],
                "originalRequirement": req["extractedExplanation"] or req["initialObservations"],
                "category": req["key"],
                "presenceStatus": req["presenceStatus"],
                "completeness": req["completeness"],
                "status": (
                    "NOT_ASSESSED"
                    if req["presenceStatus"] == "Not Assessed"
                    else "VERIFIED"
                    if req["presenceStatus"] == "Found" and req["completeness"] == "complete" and not req["issueFlags"]
                    else "PARTIALLY_VERIFIED"
                    if req["presenceStatus"] != "Missing"
                    else "FAILED"
                ),
                "sourceRefs": [f"Slide {n}" for n in req["slideReferences"]],
                "slideReferences": req["slideReferences"],
                "verificationMethod": "SEVEN_REQUIREMENT_SEMANTIC_CHECK",
                "actualResult": req["initialObservations"],
                "missingInformation": req["missingInformation"],
                "issueFlags": req["issueFlags"],
                "qualityChecks": req["qualityChecks"],
                "evidenceRefs": [f"Slide {n}" for n in req["slideReferences"]],
            }
            for req in semantic["sevenRequirements"].values()
        ]

        return {
            "teamId": "",
            "submissionId": doc.submissionId,
            "domain": domain,
            "overallScore": overall,
            "extractionFailed": extraction_critically_failed,
            "rank": None,
            "criteria": scoring["criteria"],
            "strengths": all_strengths,
            "weaknesses": all_weaknesses,
            "missingInformation": all_missing,
            "technicalConcerns": technical_concerns,
            "improvementSuggestions": all_suggestions,
            "feedback": {
                "strengths": all_strengths,
                "weaknesses": all_weaknesses,
                "missingRequirements": missing_reqs,
                "technicalConcerns": technical_concerns,
                "improvementRecommendations": all_suggestions,
            },
            "confidence": measurable_confidence,
            "confidenceBreakdown": {
                "extractionQuality": extraction_quality,
                "evidenceCoverage": evidence_coverage,
                "agentAgreement": agent_agreement,
                "informationCompleteness": info_completeness,
                "outputValidation": output_validation,
                "finalConfidence": measurable_confidence,
            },
            "agentDisagreementScore": disagreement_spread,
            "contradictions": contradictions,
            "exceptionFlags": exception_flags,
            "recommendation": recommendation,
            "evaluationStatus": eval_status,
            "evaluationMethod": evaluation_method,
            "modelVersion": model_version,
            "promptVersion": PROMPT_VERSION_DEFAULT,
            "rubricVersion": rubric_version,
            "weightsValid": scoring["weightsValid"],
            "weightValidationMessage": scoring["weightValidationMessage"],
            "documentIntelligence": doc.to_dict(),
            "sevenRequirements": semantic["sevenRequirements"],
            "presentationCompleteness": semantic["presentationCompleteness"],
            "contentQualityReport": semantic["contentQualityReport"],
            "problemAlignment": semantic["problemAlignment"],
            "crossRequirementConsistency": semantic["crossRequirementConsistency"],
            "technicalFeasibility": semantic["technicalFeasibility"],
            "requirementsMatrix": requirements_matrix,
            "evidenceValidation": evidence_validation,
            "agentOutputs": agent_outputs_list,
        }


class Round1MultiAgentEvaluator:
    """Orchestrates Stages 1–9 for HackHub Round 1 Idea Evaluation."""

    def __init__(self):
        self.problem_agent = ProblemAnalyzerAgent()
        self.innovation_agent = InnovationAnalyzerAgent()
        self.tech_agent = TechnicalFeasibilityAgent()
        self.solution_agent = SolutionQualityAgent()
        self.impact_agent = ImpactAnalyzerAgent()
        self.evidence_validator = EvidenceValidatorAgent()
        self.consensus_agent = EvaluationConsensusAgent()

    async def evaluate(
        self,
        submission: Dict[str, Any],
        problem_statement: Optional[Dict[str, Any]] = None,
        criteria: Optional[List[Dict[str, Any]]] = None,
        domain: str = "Full-stack Development",
        scoring_scale: float = 10.0,
        exception_rules: Optional[Dict[str, Any]] = None,
        model_version: str = MODEL_VERSION_DEFAULT,
        rubric_version: str = "rubric-v2.0",
        team_id: str = "",
        submission_id: str = "",
        clear_input_binaries: bool = False,
    ) -> Dict[str, Any]:
        t0 = time.time()

        # Agent 1: Document Intelligence & Structured Extraction + Strict Validation Gate
        # Work on an isolated copy inside thread-coupled concurrency guard and drop binaries on completion.
        from app.core.extraction_guard import (
            extraction_coordinator,
            strip_binary_keys,
            take_submission_snapshot,
        )

        sub_for_doc = take_submission_snapshot(submission, strip_source=clear_input_binaries)
        try:
            doc = await extraction_coordinator.run(
                document_intelligence_agent.process,
                sub_for_doc,
                submission_id or str(sub_for_doc.get("_id") or ""),
                binary_cleanup_dicts=[sub_for_doc],
            )
        finally:
            strip_binary_keys(sub_for_doc)
            if clear_input_binaries:
                strip_binary_keys(submission)

        # Normalize rubric (respect existing organizer weights strictly)
        rubric_criteria = criteria if criteria and len(criteria) > 0 else get_domain_rubric_template(domain)
        normalized_rubric = []
        for c in rubric_criteria:
            c_copy = dict(c)
            if "weight" not in c_copy or c_copy["weight"] is None:
                c_copy["weight"] = c_copy.get("maxScore", 20)
            if not c_copy.get("name") and c_copy.get("criterion"):
                c_copy["name"] = c_copy["criterion"]
            normalized_rubric.append(c_copy)

        invalid_extraction_statuses = {
            "corrupted",
            "malformed",
            "password_protected",
            "empty",
            "unsupported",
            "unsupported_ocr",
            "ocr_unavailable",
            "ocr_disabled",
            "ocr_timeout",
            "ocr_rate_limited",
            "ocr_failed",
            "unsupported_language",
            "dependency_missing",
            "failed",
        }
        extraction_valid = (
            doc.documentStatus != "failed"
            and doc.extractionStatus not in invalid_extraction_statuses
            and bool((doc.fullText or "").strip())
        )

        # Gate downstream AI agents strictly behind successful extraction & validation
        if not extraction_valid:
            failure_reason = "; ".join(doc.processingErrors or doc.processingWarnings or []) or (
                f"Presentation extraction failed (status={doc.extractionStatus})."
            )
            semantic = requirement_semantic_analyzer.build_not_assessed_result(
                problem_statement=problem_statement,
                failure_reason=failure_reason,
            )
            criterion_rows = []
            for c_row in normalized_rubric:
                c_key = str(c_row.get("key") or c_row.get("name", "")).strip().lower().replace(" ", "_")
                criterion_rows.append({
                    "key": c_key,
                    "name": c_row.get("name") or c_key,
                    "weight": float(c_row.get("weight", 20)),
                    "score": None,
                    "maxScale": scoring_scale,
                    "weightedScore": None,
                    "confidence": None,
                    "reason": f"Not Assessed — presentation extraction failed ({failure_reason}).",
                    "evidence": [],
                    "missingEvidence": [],
                    "strengths": [],
                    "weaknesses": [],
                    "improvementSuggestions": ["Re-upload a readable, unencrypted text-selectable PPTX/PDF presentation and click Retry Extraction."],
                    "mandatory": bool(c_row.get("mandatory", False)),
                    "passedMandatory": None,
                    "status": "not_assessed",
                })
            scoring_blocked = compute_deterministic_normalized_score(
                criterion_rows,
                normalized_rubric,
                scoring_scale=scoring_scale,
            )
            exception_flags = ["extraction_failure"]
            if doc.failureCode and doc.failureCode not in ("extraction_failed",):
                if doc.failureCode == "unsupported_presentation":
                    exception_flags.append("unsupported_file")
                    exception_flags.append("unsupported_presentation")
                elif doc.failureCode == "ocr_disabled":
                    exception_flags.append("unsupported_ocr")
                    exception_flags.append("ocr_disabled")
                else:
                    exception_flags.append(doc.failureCode)
            elif doc.extractionStatus == "unsupported":
                exception_flags.append("unsupported_file")
            elif doc.extractionStatus in ("unsupported_ocr", "ocr_unavailable", "ocr_disabled"):
                exception_flags.append("unsupported_ocr")
            elif doc.extractionStatus == "ocr_timeout":
                exception_flags.append("ocr_timeout")
            elif doc.extractionStatus == "ocr_rate_limited":
                exception_flags.append("ocr_rate_limited")
            elif doc.extractionStatus in ("ocr_failed", "unsupported_language"):
                exception_flags.append("ocr_failed")
            if not semantic["problemAlignment"]["hasAssignedProblem"] and (exception_rules or {}).get("requireAssignedProblem", False):
                exception_flags.append("missing_problem_statement")
            if not scoring_blocked["weightsValid"]:
                exception_flags.append("invalid_output")

            requirements_matrix = [
                {
                    "requirementId": req["key"],
                    "requirementName": req["label"],
                    "originalRequirement": req["initialObservations"],
                    "category": req["key"],
                    "presenceStatus": "Not Assessed",
                    "completeness": "not_assessed",
                    "status": "NOT_ASSESSED",
                    "sourceRefs": [],
                    "slideReferences": [],
                    "verificationMethod": "EXTRACTION_GATE_BLOCKED",
                    "actualResult": req["initialObservations"],
                    "missingInformation": [],
                    "issueFlags": [],
                    "qualityChecks": req["qualityChecks"],
                    "evidenceRefs": [],
                }
                for req in semantic["sevenRequirements"].values()
            ]
            skipped_reason = (
                f"Skipped — not executed because presentation extraction failed ({doc.extractionStatus})."
            )
            gated_agents = [
                {
                    "agentName": "Agent 1 — Document Intelligence Agent",
                    "focusArea": "document_intelligence",
                    "scoreOutOf10": None,
                    "reason": f"Extraction blocked downstream evaluation ({doc.extractionStatus}): {failure_reason}",
                    "strengths": [],
                    "weaknesses": [failure_reason],
                    "missingInfo": [],
                    "suggestions": ["Upload an uncorrupted, unencrypted text-selectable .pptx/.pdf presentation and retry extraction."],
                    "evidence": [],
                    "rawConfidence": None,
                    "status": "failed",
                },
                {
                    "agentName": "Agent 2 — Problem Understanding Agent",
                    "focusArea": "problem_understanding",
                    "scoreOutOf10": None,
                    "reason": skipped_reason,
                    "strengths": [],
                    "weaknesses": [],
                    "missingInfo": [],
                    "suggestions": [],
                    "evidence": [],
                    "rawConfidence": None,
                    "status": "skipped_extraction_failed",
                },
                {
                    "agentName": "Agent 3 — Innovation & Differentiation Agent",
                    "focusArea": "innovation",
                    "scoreOutOf10": None,
                    "reason": skipped_reason,
                    "strengths": [],
                    "weaknesses": [],
                    "missingInfo": [],
                    "suggestions": [],
                    "evidence": [],
                    "rawConfidence": None,
                    "status": "skipped_extraction_failed",
                },
                {
                    "agentName": "Agent 4 — Technical Feasibility Agent",
                    "focusArea": "technical_feasibility",
                    "scoreOutOf10": None,
                    "reason": skipped_reason,
                    "strengths": [],
                    "weaknesses": [],
                    "missingInfo": [],
                    "suggestions": [],
                    "evidence": [],
                    "rawConfidence": None,
                    "status": "skipped_extraction_failed",
                },
                {
                    "agentName": "Agent 5 — Solution Quality Agent",
                    "focusArea": "solution_quality",
                    "scoreOutOf10": None,
                    "reason": skipped_reason,
                    "strengths": [],
                    "weaknesses": [],
                    "missingInfo": [],
                    "suggestions": [],
                    "evidence": [],
                    "rawConfidence": None,
                    "status": "skipped_extraction_failed",
                },
                {
                    "agentName": "Agent 6 — Impact & Scalability Agent",
                    "focusArea": "expected_impact",
                    "scoreOutOf10": None,
                    "reason": skipped_reason,
                    "strengths": [],
                    "weaknesses": [],
                    "missingInfo": [],
                    "suggestions": [],
                    "evidence": [],
                    "rawConfidence": None,
                    "status": "skipped_extraction_failed",
                },
                {
                    "agentName": "Agent 7 — Consensus & Evidence Verification Agent",
                    "focusArea": "consensus_verification",
                    "scoreOutOf10": None,
                    "reason": "Downstream AI Agents (Agents 2–6) were NOT executed because presentation extraction failed validation. All 7 requirements marked Not Assessed; no score issued.",
                    "strengths": [],
                    "weaknesses": [],
                    "missingInfo": [],
                    "suggestions": ["Retry extraction or re-upload valid deck before running Round 1 AI agents."],
                    "evidence": [],
                    "rawConfidence": None,
                    "status": "blocked_by_extraction_failure",
                },
            ]
            return {
                "teamId": team_id or str(submission.get("team_id") or ""),
                "submissionId": doc.submissionId,
                "domain": domain,
                "overallScore": None,
                "isScored": False,
                "evaluationCompleteness": "not_assessed",
                "extractionFailed": True,
                "extractionStatus": doc.extractionStatus,
                "failureCode": doc.failureCode or "extraction_failed",
                "recoverable": doc.recoverable,
                "archiveStats": dict(doc.archiveStats or {}),
                "agentsExecuted": False,
                "rank": None,
                "criteria": scoring_blocked["criteria"],
                "strengths": [],
                "weaknesses": [failure_reason],
                "missingInformation": [],
                "technicalConcerns": [],
                "improvementSuggestions": [
                    "Upload a valid, unencrypted text-selectable PPTX/PDF deck and click Retry Extraction."
                ],
                "feedback": {
                    "strengths": [],
                    "weaknesses": [failure_reason],
                    "missingRequirements": [],
                    "technicalConcerns": [],
                    "improvementRecommendations": [
                        "Upload a valid, unencrypted text-selectable PPTX/PDF deck and click Retry Extraction."
                    ],
                },
                "confidence": None,
                "confidenceBreakdown": {
                    "extractionQuality": 0.0,
                    "evidenceCoverage": 0.0,
                    "agentAgreement": 0.0,
                    "informationCompleteness": 0.0,
                    "outputValidation": 1.0 if scoring_blocked["weightsValid"] else 0.0,
                    "finalConfidence": 0.0,
                },
                "agentDisagreementScore": 0.0,
                "contradictions": [],
                "exceptionFlags": list(dict.fromkeys(exception_flags)),
                "recommendation": "needs_manual_review",
                "evaluationStatus": "failed",
                "evaluationMethod": "extraction_gate_blocked",
                "modelVersion": model_version,
                "promptVersion": PROMPT_VERSION_DEFAULT,
                "rubricVersion": rubric_version,
                "weightsValid": scoring_blocked["weightsValid"],
                "weightValidationMessage": scoring_blocked["weightValidationMessage"],
                "documentIntelligence": doc.to_dict(),
                "sevenRequirements": semantic["sevenRequirements"],
                "presentationCompleteness": semantic["presentationCompleteness"],
                "contentQualityReport": semantic["contentQualityReport"],
                "problemAlignment": semantic["problemAlignment"],
                "crossRequirementConsistency": semantic["crossRequirementConsistency"],
                "technicalFeasibility": semantic["technicalFeasibility"],
                "requirementsMatrix": requirements_matrix,
                "evidenceValidation": {
                    "agentName": "Agent 7 — Consensus & Evidence Verification Agent",
                    "status": "blocked_by_extraction_failure",
                    "totalCitationsChecked": 0,
                    "verifiedCitations": 0,
                    "evidenceCoverage": 0.0,
                    "unsupportedClaims": [],
                    "antiHallucinationPassed": False,
                },
                "agentOutputs": gated_agents,
                "executionTimeMs": int((time.time() - t0) * 1000),
            }

        # Stages 2–6: Semantic 7-Requirement Analysis, Alignment, Consistency & Feasibility
        semantic = requirement_semantic_analyzer.analyze(
            slides=doc.slides,
            full_text=doc.fullText,
            problem_statement=problem_statement,
            document_status=doc.documentStatus,
        )

        # Specialized Agents 2–6 evaluated over shared context
        assessments: List[AgentAssessment] = [
            self.problem_agent.analyze(doc, semantic, problem_statement),
            self.innovation_agent.analyze(doc, semantic),
            self.tech_agent.analyze(doc, semantic, domain),
            self.solution_agent.analyze(doc, semantic),
            self.impact_agent.analyze(doc, semantic),
        ]

        # LLM augmentation only runs after verified extraction
        eval_method = "deterministic_evidence_multi_agent"
        extraction_ok = extraction_valid
        has_llm_key = bool(
            llm_provider.gemini_key
            or llm_provider.grok_key
            or llm_provider.openai_key
            or llm_provider.groq_key
        )
        if extraction_ok and has_llm_key:
            try:
                ps_summary = {
                    "title": (problem_statement or {}).get("title", ""),
                    "domain": (problem_statement or {}).get("domain", ""),
                    "description": str((problem_statement or {}).get("description", ""))[:1200],
                    "objectives": (problem_statement or {}).get("objectives", [])[:6],
                    "functionalRequirements": (problem_statement or {}).get("functionalRequirements", [])[:6],
                    "constraints": str((problem_statement or {}).get("constraints", ""))[:500],
                }
                slide_digest = [
                    {
                        "slideNumber": s.slideNumber,
                        "headings": s.headings,
                        "text": s.text[:700],
                        "notes": s.speakerNotes[:250],
                        "visuals": s.visualDescription,
                    }
                    for s in doc.slides[:25]
                ]
                sys_prompt = (
                    "You are HackHub's Round 1 7-Agent Idea Evaluation Synthesizer. "
                    "Analyze ONLY the assigned problem statement and extracted slide content. NEVER invent slide numbers. "
                    "Evaluate the 7 requirements by actual substance (headings or buzzwords alone deserve low scores). "
                    "Verify exact problem alignment, cross-slide contradictions, and technical feasibility. "
                    "Return JSON with: "
                    "{problem_alignment_verdict: 'aligned'|'partially_relevant'|'unrelated', alignment_reason: str, "
                    "contradictions: [{slideA: int, slideB: int, explanation: str}], "
                    "feasibility_verdict: str, "
                    "criterion_adjustments: [{focusArea: 'problem_understanding'|'innovation'|'technical_feasibility'|'solution_quality'|'expected_impact', "
                    "delta: float (-1.5..1.5), insight: str, slideNumbers: [int]}]}"
                )
                usr_prompt = json.dumps({
                    "domain": domain,
                    "assignedProblemStatement": ps_summary,
                    "preliminary7Requirements": {
                        k: {
                            "presenceStatus": v["presenceStatus"],
                            "completeness": v["completeness"],
                            "slides": v["slideReferences"],
                        }
                        for k, v in semantic["sevenRequirements"].items()
                    },
                    "slides": slide_digest,
                })
                llm_out = await asyncio.wait_for(
                    llm_provider.generate_completion(sys_prompt, usr_prompt, json_mode=True),
                    timeout=18.0,
                )
                if llm_out and isinstance(llm_out, dict):
                    eval_method = "llm_multi_agent"
                    valid_slide_nums = {s.slideNumber for s in doc.slides}

                    if llm_out.get("problem_alignment_verdict") in ("aligned", "partially_relevant", "unrelated"):
                        verdict = llm_out["problem_alignment_verdict"]
                        semantic["problemAlignment"]["llmAlignmentNote"] = str(llm_out.get("alignment_reason", ""))[:300]
                        if verdict == "unrelated" and semantic["problemAlignment"]["hasAssignedProblem"]:
                            semantic["problemAlignment"]["overallRelevance"] = "unrelated"
                            semantic["problemAlignment"]["unrelatedProposalDetected"] = True
                            semantic["problemAlignment"]["relevanceScore"] = min(
                                semantic["problemAlignment"]["relevanceScore"], 0.18
                            )

                    if isinstance(llm_out.get("contradictions"), list):
                        for lc in llm_out["contradictions"][:3]:
                            if isinstance(lc, dict) and lc.get("explanation"):
                                sa = int(lc.get("slideA") or 1)
                                sb = int(lc.get("slideB") or 1)
                                if sa in valid_slide_nums and sb in valid_slide_nums:
                                    semantic["crossRequirementConsistency"]["contradictions"].append({
                                        "pair": "llm_cross_slide_check",
                                        "severity": "medium",
                                        "slideA": sa,
                                        "slideB": sb,
                                        "explanation": str(lc["explanation"])[:280],
                                        "affectedRequirements": ["proposed_solution", "technical_approach"],
                                    })

                    if isinstance(llm_out.get("criterion_adjustments"), list):
                        adj_map = {
                            str(x.get("focusArea", "")): x
                            for x in llm_out["criterion_adjustments"]
                            if isinstance(x, dict)
                        }
                        for a in assessments:
                            adj = adj_map.get(a.focusArea)
                            if adj:
                                delta = max(-1.5, min(1.5, float(adj.get("delta", 0) or 0)))
                                a.scoreOutOf10 = _clamp10(a.scoreOutOf10 + delta)
                                if adj.get("insight"):
                                    a.reason = f"{a.reason} {str(adj['insight'])[:240]}"
                                if isinstance(adj.get("slideNumbers"), list):
                                    extra_slides = [int(n) for n in adj["slideNumbers"] if isinstance(n, int)]
                                    for se in _evidence_for_slides(doc.slides, extra_slides, max_items=1):
                                        if not any(existing.slideNumber == se.slideNumber for existing in a.evidence):
                                            a.evidence.append(se)
            except Exception as llm_err:
                logger.warning(f"LLM augmentation skipped cleanly: {llm_err}")

        # Agent 7 step A: Anti-hallucination evidence validation
        ev_validation = self.evidence_validator.validate(assessments, doc)

        # Agent 7 step B: Consensus, deterministic rubric calculation, confidence, exceptions, Stage 9 report
        report = self.consensus_agent.consolidate(
            doc=doc,
            semantic=semantic,
            assessments=assessments,
            evidence_validation=ev_validation,
            rubric_criteria=normalized_rubric,
            domain=domain,
            scoring_scale=scoring_scale,
            exception_rules=exception_rules,
            evaluation_method=eval_method,
            model_version=model_version,
            rubric_version=rubric_version,
        )
        report["teamId"] = team_id or str(submission.get("team_id") or "")
        report["executionTimeMs"] = int((time.time() - t0) * 1000)
        return report


round1_multi_agent_evaluator = Round1MultiAgentEvaluator()
