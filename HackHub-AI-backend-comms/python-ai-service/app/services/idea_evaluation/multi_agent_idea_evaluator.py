"""
HackHub AI — Multi-Agent Round 1 Idea Evaluation Pipeline

Implements 7 specialized evaluation agents operating over a shared evaluation
context (structured assigned problem understanding, extracted slide content,
document intent analysis, 7-requirement compliance, 3-axis relevance, and
configured rubric weights):

  Agent 1: Document Intelligence Agent
  Agent 2: Problem Understanding Agent
  Agent 3: Innovation Analyzer
  Agent 4: Technical Feasibility Agent
  Agent 5: Solution Quality Agent
  Agent 6: Impact Analyzer
  Agent 7: Consensus & Evidence Verification Agent

Every score is derived strictly from the configured rubric weights using
validated project evidence from the extracted presentation — distinguishing
topic similarity from proposed solution relevance and requirement satisfaction,
and never crediting academic course material or raw keyword lists as solutions.
"""
import asyncio
import json
import logging
import re
import time
from dataclasses import dataclass, field, asdict
from typing import Any, Dict, List, Optional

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

MODEL_VERSION_DEFAULT = "hackhub-round1-7req-v3.0"
PROMPT_VERSION_DEFAULT = "round1-7req-prompt-v3.0"


@dataclass
class SlideEvidence:
    slideNumber: int
    excerpt: str
    verified: bool = True
    relevanceClassification: str = "explicit_project_evidence"
    evidenceCategory: str = "Indirect"
    claimType: str = "concrete_implementation"
    evidenceQuality: str = "medium"
    explanation: str = ""
    limitations: List[str] = field(default_factory=list)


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
    deductionReasons: List[str] = field(default_factory=list)
    evidence: List[SlideEvidence] = field(default_factory=list)
    relevanceClassification: str = "aligned"
    rawConfidence: float = 0.7


def _clamp10(val: float) -> float:
    return round(min(10.0, max(0.0, float(val))), 2)


_PLANNED_ONLY_PAT = re.compile(
    r"\b(?:planned|future\s+work|future\s+scope|phase\s*2|roadmap|will\s+(?:implement|build|add|integrate)|to\s+be\s+(?:built|developed|added))\b",
    re.IGNORECASE,
)
_IMPL_SIGNAL_PAT = re.compile(
    r"\b(?:implemented|built|using|via|pipeline|architecture|api|endpoint|schema|database|postgres|mongodb|redis|react|fastapi|service|algorithm|model|benchmark|latency|accuracy|throughput|deployed|docker|workflow|component)\b",
    re.IGNORECASE,
)


def _classify_slide_claim(snippet: str, ocr_status: str = "") -> tuple[str, str, List[str]]:
    """Classify claim type, evidence quality, and limitations from an extracted excerpt."""
    if ocr_status in ("ocr_failed", "ocr_timed_out", "ocr_timeout") and len((snippet or "").strip()) < 25:
        return (
            "extraction_unavailable",
            "unavailable",
            ["OCR/extraction failed for this slide; visual content could not be verified."],
        )
    has_impl = bool(_IMPL_SIGNAL_PAT.search(snippet or ""))
    has_planned = bool(_PLANNED_ONLY_PAT.search(snippet or ""))
    if has_planned and not has_impl:
        return (
            "planned_only",
            "low",
            ["States planned/future work without concrete implementation details on this slide."],
        )
    if len(re.findall(r"[a-zA-Z0-9\u0C00-\u0C7F\u0900-\u097F]{4,}", snippet or "")) < 5:
        return (
            "keyword_only",
            "low",
            ["Short or fragmented excerpt with limited explanatory context."],
        )
    return ("concrete_implementation", "high" if has_impl else "medium", [])


def _select_relevant_excerpt(slide: StructuredSlide, hint_text: str = "", max_len: int = 240) -> str:
    """Select the most topically relevant sentence/clause from a slide rather than slicing blindly."""
    diag_text = " ".join(getattr(slide, "diagramDescriptions", None) or [])
    raw_parts = [slide.text or "", diag_text, slide.speakerNotes or ""]
    combined = " ".join(p for p in raw_parts if p).replace("\n", ". ").strip()
    if not combined:
        return ""
    if not hint_text.strip() or len(combined) <= max_len:
        return combined[:max_len].strip()

    hint_tokens = set(
        re.findall(r"[\u0C00-\u0C7F]{2,}|[\u0900-\u097F]{2,}|[a-z0-9]{4,}", hint_text.lower())
    )
    clauses = [
        c.strip()
        for c in re.split(r"(?<=[.!?;])\s+|\s*\n+\s*", combined)
        if len(c.strip()) >= 12
    ]
    if not clauses:
        return combined[:max_len].strip()

    best_clause = clauses[0]
    best_score = -1.0
    for idx, clause in enumerate(clauses):
        toks = set(
            re.findall(r"[\u0C00-\u0C7F]{2,}|[\u0900-\u097F]{2,}|[a-z0-9]{4,}", clause.lower())
        )
        overlap = len(toks & hint_tokens)
        impl_bonus = 1.5 if _IMPL_SIGNAL_PAT.search(clause) else 0.0
        # Slight tie-breaker preference for earlier concrete sentences over footer text
        score = overlap * 2.0 + impl_bonus + (0.2 if idx < 3 else 0.0)
        if score > best_score:
            best_score = score
            best_clause = clause

    if best_score <= 0.2:
        return combined[:max_len].strip()
    return best_clause[:max_len].strip()


def _evidence_for_slides(
    slides: List[StructuredSlide],
    slide_numbers: List[int],
    fallback_excerpt: str = "",
    max_items: int = 2,
    classification: str = "explicit_project_evidence",
    evidence_category: str = "Indirect",
    query_hint: str = "",
    explanation_prefix: str = "",
) -> List[SlideEvidence]:
    by_num = {s.slideNumber: s for s in slides}
    out: List[SlideEvidence] = []
    hint = f"{query_hint} {fallback_excerpt}".strip()
    for num in slide_numbers[:max_items]:
        sl = by_num.get(num)
        if not sl:
            continue
        snippet = _select_relevant_excerpt(sl, hint_text=hint, max_len=240)
        if not snippet and fallback_excerpt:
            snippet = fallback_excerpt.replace("\n", " ").strip()[:240]
        if snippet:
            ocr_st = str(getattr(sl, "ocrStatus", "") or "")
            claim_type, quality, lims = _classify_slide_claim(snippet, ocr_status=ocr_st)
            cat = (
                "Extraction unavailable"
                if claim_type == "extraction_unavailable"
                else ("Partial" if claim_type == "planned_only" and evidence_category == "Direct" else evidence_category)
            )
            out.append(SlideEvidence(
                slideNumber=num,
                excerpt=snippet,
                verified=True,
                relevanceClassification=classification,
                evidenceCategory=cat,
                claimType=claim_type,
                evidenceQuality=quality,
                explanation=explanation_prefix or f"Grounded from Slide {num} ({cat}, {claim_type}).",
                limitations=lims,
            ))
    return out


def _alignment_ceiling_for_doc(semantic: Dict[str, Any]) -> Dict[str, Any]:
    """Compute generalized alignment & solution-intent gating parameters from semantic analysis."""
    alignment = semantic.get("problemAlignment") or {}
    reqs = semantic.get("sevenRequirements") or {}
    has_assigned = bool(alignment.get("hasAssignedProblem"))
    doc_genre = str(alignment.get("documentGenre") or "project_proposal")
    is_concrete = bool(alignment.get("isProposingConcreteSolution", True))
    sol_rel = float(alignment.get("solutionRelevance", alignment.get("relevanceScore", 0.5)))
    req_sat = float(alignment.get("requirementSatisfaction", 0.0))
    rel_cat = str(alignment.get("relevanceCategory") or alignment.get("overallRelevance") or "partially_relevant")
    sol_missing = (
        reqs.get("proposed_solution", {}).get("presenceStatus") == "Missing"
        or reqs.get("proposed_solution", {}).get("completeness") in ("missing", "insufficient")
    )
    unrelated = bool(has_assigned and alignment.get("unrelatedProposalDetected"))
    non_proposal = doc_genre in ("academic_course_material", "keyword_collection") or not is_concrete

    if non_proposal:
        # Academic lecture / keyword dump with no proposed system
        ev_class = "generic_educational_content" if doc_genre == "academic_course_material" else "keyword_only"
        cap = 2.0
    elif unrelated:
        # Project proposes concrete work, but for a completely wrong/unrelated problem
        ev_class = "partial_support"
        cap = 2.6
    else:
        ev_class = "explicit_project_evidence"
        cap = 10.0

    return {
        "hasAssigned": has_assigned,
        "docGenre": doc_genre,
        "isConcreteProposal": is_concrete,
        "nonProposal": non_proposal,
        "unrelated": unrelated,
        "solMissing": sol_missing,
        "solRel": sol_rel,
        "reqSat": req_sat,
        "relCat": rel_cat,
        "evClass": ev_class,
        "agentScoreCap": cap,
    }


# ── Specialized Agents 2–6 (operating over Shared Evaluation Context) ─────────

class ProblemAnalyzerAgent:
    """Agent 2 — Evaluates Problem Statement clarity, core problem understanding & alignment."""

    def analyze(
        self,
        doc: DocumentIntelligenceResult,
        semantic: Dict[str, Any],
        problem_statement: Optional[Dict[str, Any]],
    ) -> AgentAssessment:
        req = semantic["sevenRequirements"]["problem_statement"]
        alignment = semantic["problemAlignment"]
        gate = _alignment_ceiling_for_doc(semantic)
        prob_hint = f"{(problem_statement or {}).get('title', '')} {(problem_statement or {}).get('description', '')[:300]} problem pain objective"
        ev_cat = (
            "Extraction unavailable"
            if req["presenceStatus"] == "Not Assessed"
            else ("Direct" if req["presenceStatus"] == "Found" and alignment.get("overallRelevance") == "relevant" else "Partial" if req["presenceStatus"] in ("Found", "Partially Found") else "Indirect")
        )
        ev = _evidence_for_slides(
            doc.slides,
            req["slideReferences"],
            req["extractedExplanation"],
            classification=gate["evClass"],
            evidence_category=ev_cat,
            query_hint=prob_hint,
            explanation_prefix="Problem statement & domain alignment evidence.",
        )

        strengths: List[str] = []
        weaknesses: List[str] = []
        deductions: List[str] = []
        missing: List[str] = list(req["missingInformation"])
        suggestions: List[str] = []

        if gate["nonProposal"]:
            score = 0.8 + min(1.0, float(alignment.get("topicSimilarity", 0.0)) * 1.4)
            msg = (
                "Presentation contains academic/course material rather than a project proposal framing the assigned problem."
                if gate["docGenre"] == "academic_course_material"
                else "Presentation relies on unelaborated keywords without articulating the assigned problem."
            )
            weaknesses.append(msg)
            deductions.append(msg)
            suggestions.append(
                f"Replace generic material with a clear problem statement and proposed solution directly targeting '{alignment.get('assignedProblemTitle') or 'the assigned challenge'}'."
            )
            reason = f"{msg} Topic similarity={int(alignment.get('topicSimilarity', 0)*100)}%, Solution relevance={int(gate['solRel']*100)}%."
            conf = 0.78
        elif alignment["hasAssignedProblem"] and alignment["unrelatedProposalDetected"]:
            score = min(2.2, 0.7 + gate["solRel"] * 6.0)
            msg = f"Submitted proposal does not address the assigned problem statement ('{alignment['assignedProblemTitle']}')."
            weaknesses.append(msg)
            deductions.append(msg)
            weaknesses.extend(alignment["alignmentGaps"][:2])
            suggestions.append(
                f"Re-align problem framing and solution scope directly with '{alignment['assignedProblemTitle']}' objectives and constraints."
            )
            reason = (
                f"Proposal flagged as unrelated ({gate['relCat']}) to '{alignment['assignedProblemTitle']}'; "
                f"solution relevance {int(gate['solRel'] * 100)}%."
            )
            conf = 0.86
        elif req["presenceStatus"] in ("Missing", "Not Assessed"):
            if req["presenceStatus"] == "Not Assessed":
                score = 5.0
                reason = req["initialObservations"]
                conf = 0.35
            else:
                score = 1.2
                msg = "Problem Statement content could not be found in presentation slides."
                weaknesses.append(msg)
                deductions.append(msg)
                suggestions.append("Dedicate a clear slide explaining the target problem, affected users, and baseline constraints.")
                reason = "Problem Statement is missing from extracted presentation content."
                conf = 0.78
        elif req["completeness"] == "insufficient":
            score = 2.0
            msg = "Problem Statement heading appears without substantive explanation."
            weaknesses.append(msg)
            deductions.append(msg)
            suggestions.append("Replace generic heading placeholders with concrete problem context, constraints, and failure modes.")
            reason = "Problem Statement heading exists without substantive explanation."
            conf = 0.8
        else:
            comp = float(req["completenessScore"])
            rel = gate["solRel"] if alignment["hasAssignedProblem"] else 0.78
            req_sat = gate["reqSat"] if alignment["hasAssignedProblem"] else 0.75
            corr_factor = 1.0 if req["qualityChecks"]["correctness"]["status"] == "sound" else 0.65
            score = 0.8 + (3.6 * comp + 3.4 * rel + 2.2 * req_sat) * corr_factor
            if alignment.get("misunderstoodProblemDetected"):
                cap_p = 5.4 if gate["reqSat"] >= 0.35 else 4.6
                score = min(score, cap_p)
                weaknesses.extend(alignment["alignmentGaps"][:2])
                deductions.append("Critical objectives or constraints of the assigned problem were missed or only partially addressed.")
                suggestions.append("Explicitly address all stated functional requirements and technical constraints of your assigned problem.")
            if alignment.get("alignmentStrengths"):
                strengths.extend(alignment["alignmentStrengths"][:2])
            if ev:
                strengths.append(f"Problem framing evidenced on Slide {ev[0].slideNumber}: \"{ev[0].excerpt[:95]}\".")
            weaknesses.extend(req["specificFindings"][:2])
            if missing:
                deductions.extend(missing[:2])
                suggestions.append(missing[0])
            reason = (
                f"Problem Statement status: {req['presenceStatus']} ({req['completeness']}); "
                f"solution alignment: {alignment['overallRelevance']} ({int(rel * 100)}% match, {int(req_sat * 100)}% requirements satisfied)."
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
            deductionReasons=list(dict.fromkeys(deductions)),
            evidence=ev,
            relevanceClassification=gate["relCat"],
            rawConfidence=conf,
        )


class InnovationAnalyzerAgent:
    """Agent 3 — Evaluates Innovation & Uniqueness relative to the assigned problem and proposed system."""

    def analyze(self, doc: DocumentIntelligenceResult, semantic: Dict[str, Any]) -> AgentAssessment:
        req = semantic["sevenRequirements"]["innovation_uniqueness"]
        alignment = semantic["problemAlignment"]
        consistency = semantic["crossRequirementConsistency"]
        gate = _alignment_ceiling_for_doc(semantic)
        ev_cat = (
            "Extraction unavailable"
            if req["presenceStatus"] == "Not Assessed"
            else ("Direct" if req["presenceStatus"] == "Found" and not gate["nonProposal"] else "Partial" if req["presenceStatus"] in ("Found", "Partially Found") else "Indirect")
        )
        ev = _evidence_for_slides(
            doc.slides,
            req["slideReferences"],
            req["extractedExplanation"],
            classification=gate["evClass"],
            evidence_category=ev_cat,
            query_hint="innovation unique novelty differentiator comparison improvement",
            explanation_prefix="Innovation and differentiation evidence.",
        )

        strengths, weaknesses, suggestions, deductions = [], [], [], []
        missing = list(req["missingInformation"])

        innov_contrs = [
            c for c in consistency["contradictions"]
            if "innovation_uniqueness" in c.get("affectedRequirements", [])
        ]

        if gate["nonProposal"]:
            score = 1.0
            msg = "No problem-specific innovation demonstrated; generic concepts or keywords alone do not prove project novelty."
            weaknesses.append(msg)
            deductions.append(msg)
            missing.append("Concrete differentiation explaining how your proposed system outperforms existing workflows for the assigned problem.")
            suggestions.append("Explain a concrete product or architectural differentiator built specifically for the problem statement.")
            reason = msg
            conf = 0.76
        elif gate["unrelated"]:
            score = min(2.2, 0.9 + gate["solRel"] * 5.0)
            msg = f"Differentiation ideas are unrelated to '{alignment['assignedProblemTitle']}' and cannot earn alignment-backed innovation credit."
            weaknesses.append(msg)
            deductions.append(msg)
            suggestions.append("Demonstrate how your approach uniquely solves the assigned problem's bottlenecks.")
            reason = msg
            conf = 0.78
        elif req["presenceStatus"] in ("Missing", "Not Assessed"):
            if req["presenceStatus"] == "Not Assessed":
                score = 5.0
                reason = req["initialObservations"]
                conf = 0.35
            else:
                score = 1.5
                msg = "Innovation & Uniqueness explanation is missing from the slides."
                weaknesses.append(msg)
                deductions.append(msg)
                suggestions.append("Explain concretely how your approach improves upon existing baselines or workflows.")
                reason = "No verifiable innovation or differentiation section identified."
                conf = 0.74
        elif req["completeness"] == "insufficient":
            score = 2.1
            msg = "Innovation content lacks substantive mechanism details over existing baselines."
            weaknesses.append(msg)
            deductions.append(msg)
            suggestions.append("Detail the specific workflow, data, or architectural advantage instead of buzzwords.")
            reason = "Innovation heading lacks supporting mechanism explanation."
            conf = 0.76
        else:
            comp = float(req["completenessScore"])
            corr = req["qualityChecks"]["correctness"]["status"]
            rel = float(req["qualityChecks"]["relevance"]["score"]) if gate["hasAssigned"] else 0.75
            align_blend = (0.5 * rel + 0.5 * gate["solRel"]) if gate["hasAssigned"] else 0.78
            score = 1.2 + comp * 5.0 + align_blend * 3.6
            if gate["solMissing"]:
                score = min(score, 3.2)
                msg = "Innovation cannot be credited without a concrete proposed solution demonstrating the mechanism."
                weaknesses.append(msg)
                deductions.append(msg)
            if corr != "sound":
                score = min(score, 4.4)
                weaknesses.append(req["qualityChecks"]["correctness"]["detail"])
                deductions.append(req["qualityChecks"]["correctness"]["detail"])
                suggestions.append("Replace generic novelty adjectives with measurable comparisons against existing solutions.")
            if innov_contrs:
                score = max(1.2, score - 2.2)
                weaknesses.extend(c["explanation"] for c in innov_contrs)
                deductions.extend(c["explanation"] for c in innov_contrs)
            if ev and score >= 5.0:
                strengths.append(f"Differentiation mechanism documented on Slide {ev[0].slideNumber}: \"{ev[0].excerpt[:95]}\".")
            if missing and not suggestions:
                suggestions.append(missing[0])
            reason = (
                f"Innovation status: {req['presenceStatus']} ({req['completeness']}); "
                f"correctness={corr}, problem-alignment={alignment.get('overallRelevance', 'unverified')}."
            )
            conf = 0.84 if ev and corr == "sound" else 0.65

        return AgentAssessment(
            agentName="Agent 3 — Innovation Analyzer",
            focusArea="innovation",
            scoreOutOf10=_clamp10(score),
            reason=reason,
            strengths=list(dict.fromkeys(strengths)),
            weaknesses=list(dict.fromkeys(weaknesses)),
            missingInfo=list(dict.fromkeys(missing)),
            suggestions=list(dict.fromkeys(suggestions)),
            deductionReasons=list(dict.fromkeys(deductions)),
            evidence=ev,
            relevanceClassification=gate["relCat"],
            rawConfidence=conf,
        )


class TechnicalFeasibilityAgent:
    """Agent 4 — Evaluates Technical Approach, Technology Stack & Practical Feasibility for the assigned problem."""

    def analyze(
        self,
        doc: DocumentIntelligenceResult,
        semantic: Dict[str, Any],
        domain: str,
    ) -> AgentAssessment:
        tech_req = semantic["sevenRequirements"]["technical_approach"]
        stack_req = semantic["sevenRequirements"]["technology_stack"]
        feas = semantic["technicalFeasibility"]
        alignment = semantic["problemAlignment"]
        consistency = semantic["crossRequirementConsistency"]
        gate = _alignment_ceiling_for_doc(semantic)

        combined_slides = sorted(set(tech_req["slideReferences"] + stack_req["slideReferences"]))
        ev_cat = (
            "Extraction unavailable"
            if tech_req["presenceStatus"] == "Not Assessed" and stack_req["presenceStatus"] == "Not Assessed"
            else ("Direct" if tech_req["presenceStatus"] == "Found" and stack_req["presenceStatus"] == "Found" else "Partial" if combined_slides else "Indirect")
        )
        ev = _evidence_for_slides(
            doc.slides,
            combined_slides,
            f"{tech_req['extractedExplanation']} {stack_req['extractedExplanation']}",
            classification=gate["evClass"],
            evidence_category=ev_cat,
            query_hint="architecture workflow api database schema model pipeline stack scalability",
            explanation_prefix="Technical architecture and stack feasibility evidence.",
        )

        strengths: List[str] = []
        weaknesses: List[str] = []
        deductions: List[str] = []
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
            deductions.extend(feas["majorRisks"][:3])
            suggestions.append("Resolve physical/architectural impossibilities and align stack capabilities with realistic latency and runtime limits.")
        elif gate["nonProposal"]:
            score = min(1.8, 0.8 + base_feas * 4.0)
            msg = "No technical architecture for a proposed system; listing technology names or textbook concepts does not demonstrate feasibility."
            weaknesses.append(msg)
            deductions.append(msg)
            suggestions.append("Provide system components, APIs/webhooks, data schemas, and runtime architecture fulfilling the problem constraints.")
        elif gate["unrelated"]:
            score = min(2.6, 1.0 + gate["solRel"] * 6.0)
            msg = f"Technical architecture does not implement required capabilities or constraints for '{alignment['assignedProblemTitle']}'."
            weaknesses.append(msg)
            deductions.append(msg)
            suggestions.append("Design APIs, data models, and system architecture directly addressing the assigned problem requirements.")
        elif verdict == "Not sufficiently justified":
            score = 2.2
            weaknesses.extend(feas["majorRisks"][:2])
            deductions.extend(feas["majorRisks"][:2])
            suggestions.append("Provide system component architecture, data flow, and justified technology stack choices.")
        else:
            tech_comp = float(tech_req["completenessScore"])
            stack_comp = float(stack_req["completenessScore"])
            align_mult = 1.0 if not gate["hasAssigned"] else max(0.55, min(1.0, 0.45 + gate["solRel"] * 0.65))
            raw_feas = 1.0 + (base_feas * 4.8 + tech_comp * 2.2 + stack_comp * 1.8) * align_mult
            score = raw_feas
            if tech_contrs:
                score = min(score, 4.6)
                weaknesses.extend(c["explanation"] for c in tech_contrs[:2])
                deductions.extend(c["explanation"] for c in tech_contrs[:2])
                suggestions.append("Resolve inconsistencies between architecture claims and the chosen technology stack.")
            if gate["hasAssigned"] and alignment.get("missedRequirements"):
                missed_cnt = len(alignment["missedRequirements"])
                if missed_cnt >= 3 and gate["reqSat"] < 0.45:
                    score = min(score, 6.2)
                    deductions.append("Missing technical design for core functional requirements or latency/operational constraints.")
            if any(s.hasDiagrams for s in doc.slides):
                strengths.append("Includes visual architecture diagrams or tables supporting implementation clarity.")
            if feas["detectedTechnologies"]:
                strengths.append(f"Concrete stack identified: {', '.join(feas['detectedTechnologies'][:6])}.")
            if ev and score >= 5.0:
                strengths.append(f"Technical architecture evidenced on Slide {ev[0].slideNumber}.")
            weaknesses.extend(tech_req["specificFindings"][:2] + stack_req["specificFindings"][:2])
            if feas["majorRisks"]:
                weaknesses.extend(feas["majorRisks"][:2])
            if missing and not suggestions:
                suggestions.append(missing[0])

        d_lower = (domain or "").lower()
        txt_low = doc.fullText.lower()
        if "model" in d_lower and not gate["nonProposal"] and not any(w in txt_low for w in ["dataset", "train", "validation", "accuracy", "f1", "rmse", "auc", "model"]):
            msg = "Model Development domain expects explicit dataset, baseline, and validation metrics."
            weaknesses.append(msg)
            deductions.append(msg)
            missing.append("Model training dataset & validation metric specification")
            score = min(score, 6.0)

        reason = (
            f"Feasibility assessed as '{verdict}' ({domain}); "
            f"Technical Approach={tech_req['presenceStatus']}, Tech Stack={stack_req['presenceStatus']}."
        )
        conf = 0.86 if ev and not tech_contrs and not gate["nonProposal"] else 0.7 if ev else 0.45

        return AgentAssessment(
            agentName="Agent 4 — Technical Feasibility Agent",
            focusArea="technical_feasibility",
            scoreOutOf10=_clamp10(score),
            reason=reason,
            strengths=list(dict.fromkeys(strengths)),
            weaknesses=list(dict.fromkeys(weaknesses)),
            missingInfo=list(dict.fromkeys(missing)),
            suggestions=list(dict.fromkeys(suggestions)),
            deductionReasons=list(dict.fromkeys(deductions)),
            evidence=ev,
            relevanceClassification=gate["relCat"],
            rawConfidence=conf,
        )


class SolutionQualityAgent:
    """Agent 5 — Evaluates Proposed Solution completeness, workflow & requirement coverage."""

    def analyze(self, doc: DocumentIntelligenceResult, semantic: Dict[str, Any]) -> AgentAssessment:
        req = semantic["sevenRequirements"]["proposed_solution"]
        alignment = semantic["problemAlignment"]
        consistency = semantic["crossRequirementConsistency"]
        gate = _alignment_ceiling_for_doc(semantic)
        ev_cat = (
            "Extraction unavailable"
            if req["presenceStatus"] == "Not Assessed"
            else ("Direct" if req["presenceStatus"] == "Found" and alignment.get("overallRelevance") == "relevant" else "Partial" if req["presenceStatus"] in ("Found", "Partially Found") else "Indirect")
        )
        ev = _evidence_for_slides(
            doc.slides,
            req["slideReferences"],
            req["extractedExplanation"],
            classification=gate["evClass"],
            evidence_category=ev_cat,
            query_hint="proposed solution system module workflow implementation feature",
            explanation_prefix="Proposed solution & workflow evidence.",
        )

        strengths, weaknesses, suggestions, deductions = [], [], [], []
        missing = list(req["missingInformation"])

        sol_contrs = [
            c for c in consistency["contradictions"]
            if "proposed_solution" in c.get("affectedRequirements", [])
        ]

        if gate["nonProposal"]:
            score = 0.7 + min(0.8, gate["solRel"] * 4.0)
            msg = "No concrete software/system solution proposed for the assigned problem; educational or keyword slides are not an implementation proposal."
            weaknesses.append(msg)
            deductions.append(msg)
            suggestions.append("Present an end-to-end proposed system describing components, workflows, and user interactions solving the problem.")
            reason = msg
            conf = 0.8
        elif req["presenceStatus"] in ("Missing", "Not Assessed"):
            if req["presenceStatus"] == "Not Assessed":
                score = 5.0
                reason = req["initialObservations"]
                conf = 0.35
            else:
                score = 1.0
                msg = "Proposed Solution description is missing from presentation slides."
                weaknesses.append(msg)
                deductions.append(msg)
                suggestions.append("Describe your proposed solution, core features, and how users interact end-to-end.")
                reason = "Proposed Solution section is missing."
                conf = 0.78
        elif req["completeness"] == "insufficient":
            score = 1.8
            msg = "Proposed Solution heading or brief mention lacks concrete workflow and functional details."
            weaknesses.append(msg)
            deductions.append(msg)
            suggestions.append("Detail concrete product features and how they solve the stated bottlenecks.")
            reason = "Proposed Solution heading is hollow or placeholder-only."
            conf = 0.8
        else:
            comp = float(req["completenessScore"])
            rel = gate["solRel"] if gate["hasAssigned"] else 0.78
            req_sat = gate["reqSat"] if gate["hasAssigned"] else 0.75
            if gate["unrelated"]:
                score = min(2.4, 0.8 + comp * 1.8)
                msg = f"Solution describes a different product/domain rather than solving '{alignment['assignedProblemTitle']}'."
                weaknesses.append(msg)
                deductions.append(msg)
                suggestions.append("Ensure proposed features directly resolve the assigned hackathon problem requirements.")
            else:
                score = 1.0 + comp * 4.0 + rel * 2.8 + req_sat * 2.2
                if gate["hasAssigned"] and gate["reqSat"] < 0.45 and alignment.get("missedRequirements"):
                    deductions.append(
                        f"Missing coverage of mandatory requirements: {'; '.join(alignment['missedRequirements'][:2])}"
                    )
            if sol_contrs:
                score = max(1.2, score - 1.8)
                weaknesses.extend(c["explanation"] for c in sol_contrs[:2])
                deductions.extend(c["explanation"] for c in sol_contrs[:2])
            if ev and score >= 4.5:
                strengths.append(f"Proposed solution workflow detailed on Slide {ev[0].slideNumber}: \"{ev[0].excerpt[:95]}\".")
            if missing and not suggestions:
                suggestions.append(missing[0])
            reason = (
                f"Proposed Solution status: {req['presenceStatus']} ({req['completeness']}); "
                f"problem relevance={alignment['overallRelevance']} (req satisfaction={int(req_sat * 100)}%)."
            )
            conf = 0.85 if ev else 0.52

        return AgentAssessment(
            agentName="Agent 5 — Solution Quality Agent",
            focusArea="solution_quality",
            scoreOutOf10=_clamp10(score),
            reason=reason,
            strengths=list(dict.fromkeys(strengths)),
            weaknesses=list(dict.fromkeys(weaknesses)),
            missingInfo=list(dict.fromkeys(missing)),
            suggestions=list(dict.fromkeys(suggestions)),
            deductionReasons=list(dict.fromkeys(deductions)),
            evidence=ev,
            relevanceClassification=gate["relCat"],
            rawConfidence=conf,
        )


class ImpactAnalyzerAgent:
    """Agent 6 — Evaluates Target Users / Impact and Expected Outcome deliverables."""

    def analyze(self, doc: DocumentIntelligenceResult, semantic: Dict[str, Any]) -> AgentAssessment:
        impact_req = semantic["sevenRequirements"]["target_users_impact"]
        outcome_req = semantic["sevenRequirements"]["expected_outcome"]
        alignment = semantic["problemAlignment"]
        gate = _alignment_ceiling_for_doc(semantic)

        combined_slides = sorted(set(impact_req["slideReferences"] + outcome_req["slideReferences"]))
        ev_cat = (
            "Extraction unavailable"
            if impact_req["presenceStatus"] == "Not Assessed" and outcome_req["presenceStatus"] == "Not Assessed"
            else ("Direct" if impact_req["presenceStatus"] == "Found" and outcome_req["presenceStatus"] == "Found" else "Partial" if combined_slides else "Indirect")
        )
        ev = _evidence_for_slides(
            doc.slides,
            combined_slides,
            f"{impact_req['extractedExplanation']} {outcome_req['extractedExplanation']}",
            classification=gate["evClass"],
            evidence_category=ev_cat,
            query_hint="target users beneficiaries impact metric outcome deliverable deployment",
            explanation_prefix="Target users, outcome & impact evidence.",
        )

        strengths, weaknesses, suggestions, deductions = [], [], [], []
        missing = list(dict.fromkeys([*impact_req["missingInformation"], *outcome_req["missingInformation"]]))

        if gate["nonProposal"]:
            score = 0.9
            msg = "No project deliverables or target-user outcomes demonstrated for the assigned problem."
            weaknesses.append(msg)
            deductions.append(msg)
            suggestions.append("Define the intended target beneficiaries and measurable project deliverables for this problem.")
            reason = msg
            conf = 0.76
        elif impact_req["presenceStatus"] in ("Missing", "Not Assessed") and outcome_req["presenceStatus"] in ("Missing", "Not Assessed"):
            if impact_req["presenceStatus"] == "Not Assessed" or outcome_req["presenceStatus"] == "Not Assessed":
                score = 5.0
                reason = f"Not fully assessed due to incomplete extraction: {impact_req['initialObservations']}"
                conf = 0.35
            else:
                score = 1.2
                msg = "Both Target Users / Impact and Expected Outcome explanations are missing."
                weaknesses.append(msg)
                deductions.append(msg)
                suggestions.append("Identify target beneficiaries and define measurable deliverables / KPIs.")
                reason = "Missing target user impact and expected outcome sections."
                conf = 0.74
        else:
            imp_comp = float(impact_req["completenessScore"])
            out_comp = float(outcome_req["completenessScore"])
            avg_comp = (imp_comp + out_comp) / 2.0
            rel = gate["solRel"] if gate["hasAssigned"] else 0.78
            if gate["unrelated"]:
                score = min(2.4, 0.9 + avg_comp * 1.8)
                msg = "Target audience and outcomes do not match beneficiaries or deliverables of the assigned problem statement."
                weaknesses.append(msg)
                deductions.append(msg)
            else:
                score = 1.0 + avg_comp * 4.8 + rel * 3.0 + (gate["reqSat"] * 1.2 if gate["hasAssigned"] else 0.9)
            if impact_req["presenceStatus"] == "Missing":
                msg = "Target Users / Impact section missing."
                weaknesses.append(msg)
                deductions.append(msg)
                score = min(score, 5.0)
            if outcome_req["presenceStatus"] == "Missing":
                msg = "Expected Outcome / Deliverables section missing."
                weaknesses.append(msg)
                deductions.append(msg)
                score = min(score, 5.0)
            if outcome_req["qualityChecks"]["correctness"]["status"] != "sound":
                weaknesses.append(outcome_req["qualityChecks"]["correctness"]["detail"])
                deductions.append(outcome_req["qualityChecks"]["correctness"]["detail"])
                score = max(1.5, score - 1.5)
            if ev and score >= 4.5:
                strengths.append(f"Target impact/outcomes supported on Slide {ev[0].slideNumber}: \"{ev[0].excerpt[:95]}\".")
            weaknesses.extend(impact_req["specificFindings"][:1] + outcome_req["specificFindings"][:1])
            if missing and not suggestions:
                suggestions.append(missing[0])
            reason = (
                f"Target Users/Impact={impact_req['presenceStatus']}, Expected Outcome={outcome_req['presenceStatus']}."
            )
            conf = 0.82 if ev else 0.50

        return AgentAssessment(
            agentName="Agent 6 — Impact Analyzer",
            focusArea="expected_impact",
            scoreOutOf10=_clamp10(score),
            reason=reason,
            strengths=list(dict.fromkeys(strengths)),
            weaknesses=list(dict.fromkeys(weaknesses)),
            missingInfo=list(dict.fromkeys(missing)),
            suggestions=list(dict.fromkeys(suggestions)),
            deductionReasons=list(dict.fromkeys(deductions)),
            evidence=ev,
            relevanceClassification=gate["relCat"],
            rawConfidence=conf,
        )


# ── Evidence Validator & Consensus Verification (Agent 7) ────────────────────

class EvidenceValidatorAgent:
    """
    Verifies every slide citation against actual extracted slide content AND
    distinguishes genuine project implementation evidence from generic educational,
    planned-only, contradictory, or extraction-unavailable states before consolidation.
    """

    def validate(
        self,
        assessments: List[AgentAssessment],
        doc: DocumentIntelligenceResult,
        semantic: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        slides_by_num = {s.slideNumber: s for s in doc.slides}
        alignment = (semantic or {}).get("problemAlignment") or {}
        consistency = (semantic or {}).get("crossRequirementConsistency") or {}
        doc_genre = str(alignment.get("documentGenre") or "project_proposal")
        is_unrelated = bool(alignment.get("hasAssignedProblem") and alignment.get("unrelatedProposalDetected"))
        contradictory_slides = set()
        for contr in (consistency.get("contradictions") or []):
            for sn in (contr.get("slideNumbers") or []):
                if isinstance(sn, int):
                    contradictory_slides.add(sn)

        total_citations = 0
        verified_citations = 0
        project_grounded_citations = 0.0
        unique_grounded_keys: set = set()
        duplicate_grounded_citations = 0
        generic_or_keyword_citations = 0
        extraction_unavailable_count = 0
        planned_only_count = 0
        unsupported_claims: List[str] = []
        category_counts: Dict[str, int] = {
            "Direct": 0,
            "Partial": 0,
            "Indirect": 0,
            "Unsupported": 0,
            "Contradictory": 0,
            "Extraction unavailable": 0,
        }
        evidence_items: List[Dict[str, Any]] = []

        for assessment in assessments:
            verified_ev: List[SlideEvidence] = []
            for ev in assessment.evidence:
                if ev.evidenceCategory == "Extraction unavailable" or ev.claimType == "extraction_unavailable":
                    ev.verified = False
                    ev.evidenceCategory = "Extraction unavailable"
                    extraction_unavailable_count += 1
                    category_counts["Extraction unavailable"] += 1
                    verified_ev.append(ev)
                    evidence_items.append({
                        "agentName": assessment.agentName,
                        "focusArea": assessment.focusArea,
                        **asdict(ev),
                    })
                    continue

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
                    # Strictly require at least 1 meaningful extracted token matching actual slide content
                    if len(excerpt_tokens) >= 1 and overlap >= max(1, len(excerpt_tokens) // 2):
                        ev.verified = True
                        verified_citations += 1
                        dedup_key = (ev.slideNumber, re.sub(r"\s+", " ", ev.excerpt.lower().strip())[:60])
                        is_dup = dedup_key in unique_grounded_keys

                        if ev.claimType == "planned_only":
                            planned_only_count += 1

                        if ev.slideNumber in contradictory_slides and ev.evidenceCategory not in ("Direct",):
                            ev.evidenceCategory = "Contradictory"
                            ev.limitations = list(dict.fromkeys([
                                *ev.limitations,
                                "Claim on this slide conflicts with statements elsewhere in the presentation.",
                            ]))

                        if doc_genre == "academic_course_material":
                            ev.relevanceClassification = "generic_educational_content"
                            ev.evidenceCategory = "Indirect" if ev.evidenceCategory != "Contradictory" else "Contradictory"
                            ev.claimType = "generic_definition"
                            generic_or_keyword_citations += 1
                        elif doc_genre == "keyword_collection" or ev.claimType == "keyword_only":
                            ev.relevanceClassification = "keyword_only"
                            ev.evidenceCategory = "Indirect" if ev.evidenceCategory != "Contradictory" else "Contradictory"
                            generic_or_keyword_citations += 1
                        elif is_unrelated:
                            ev.relevanceClassification = "partial_support"
                            if ev.evidenceCategory == "Direct":
                                ev.evidenceCategory = "Partial"
                            if is_dup:
                                duplicate_grounded_citations += 1
                            else:
                                unique_grounded_keys.add(dedup_key)
                                project_grounded_citations += 0.35
                        else:
                            ev.relevanceClassification = "explicit_project_evidence"
                            weight = 0.65 if ev.claimType == "planned_only" else 1.0
                            if is_dup:
                                duplicate_grounded_citations += 1
                            else:
                                unique_grounded_keys.add(dedup_key)
                                project_grounded_citations += weight

                        cat_key = ev.evidenceCategory if ev.evidenceCategory in category_counts else "Indirect"
                        category_counts[cat_key] += 1
                        verified_ev.append(ev)
                        evidence_items.append({
                            "agentName": assessment.agentName,
                            "focusArea": assessment.focusArea,
                            **asdict(ev),
                        })
                    else:
                        ev.verified = False
                        ev.relevanceClassification = "unsupported"
                        ev.evidenceCategory = "Unsupported"
                        ev.evidenceQuality = "low"
                        ev.limitations = list(dict.fromkeys([
                            *ev.limitations,
                            f"Excerpt could not be matched to verified tokens on Slide {ev.slideNumber}.",
                        ]))
                        category_counts["Unsupported"] += 1
                        unsupported_claims.append(
                            f"{assessment.agentName}: citation on Slide {ev.slideNumber} did not match extracted slide content."
                        )
                        evidence_items.append({
                            "agentName": assessment.agentName,
                            "focusArea": assessment.focusArea,
                            **asdict(ev),
                        })
                else:
                    ev.verified = False
                    ev.relevanceClassification = "unsupported"
                    ev.evidenceCategory = "Unsupported"
                    ev.evidenceQuality = "low"
                    ev.limitations = list(dict.fromkeys([
                        *ev.limitations,
                        f"Referenced non-existent Slide {ev.slideNumber}.",
                    ]))
                    category_counts["Unsupported"] += 1
                    unsupported_claims.append(
                        f"{assessment.agentName}: referenced non-existent Slide {ev.slideNumber}."
                    )
                    evidence_items.append({
                        "agentName": assessment.agentName,
                        "focusArea": assessment.focusArea,
                        **asdict(ev),
                    })
            assessment.evidence = verified_ev

        # Verify slide references inside problem-solution requirementCoverage rows
        for cov in (alignment.get("requirementCoverage") or []):
            if not isinstance(cov, dict):
                continue
            bad_slides = [
                sn for sn in (cov.get("evidenceSlides") or [])
                if not isinstance(sn, int) or sn not in slides_by_num
            ]
            if bad_slides:
                unsupported_claims.append(
                    f"Requirement {cov.get('requirementId', '')}: referenced unverified slide(s) {bad_slides}."
                )
                cov["evidenceSlides"] = [
                    sn for sn in (cov.get("evidenceSlides") or [])
                    if isinstance(sn, int) and sn in slides_by_num
                ]

        if total_citations > 0:
            # Denominator uses unique citations so repeating one quote across agents cannot overstate coverage
            effective_total = max(1, total_citations - duplicate_grounded_citations)
            raw_cov = project_grounded_citations / effective_total
            if generic_or_keyword_citations > 0 and project_grounded_citations == 0:
                raw_cov = 0.15
            coverage = round(min(1.0, raw_cov), 3)
        else:
            coverage = round(0.18 if doc_genre in ("academic_course_material", "keyword_collection") else (0.3 if doc.fullText.strip() else 0.0), 3)

        status = "verified"
        if unsupported_claims:
            status = "flagged"
        elif generic_or_keyword_citations > 0 and project_grounded_citations == 0:
            status = "flagged_generic_content"
        elif extraction_unavailable_count > 0 and project_grounded_citations == 0:
            status = "partial_unverified"

        epistemic_summary = {
            "countsByCategory": category_counts,
            "directCount": category_counts["Direct"],
            "partialCount": category_counts["Partial"],
            "indirectCount": category_counts["Indirect"],
            "unsupportedCount": category_counts["Unsupported"],
            "contradictoryCount": category_counts["Contradictory"],
            "extractionUnavailableCount": category_counts["Extraction unavailable"],
            "uniqueGroundedCitations": len(unique_grounded_keys),
            "duplicateCitationsCollapsed": duplicate_grounded_citations,
            "plannedOnlyCount": planned_only_count,
        }

        return {
            "agentName": "Agent 7 — Consensus & Evidence Verification Agent",
            "status": status,
            "totalCitationsChecked": total_citations,
            "verifiedCitations": verified_citations,
            "projectGroundedCitations": round(float(project_grounded_citations), 2),
            "genericOrKeywordCitations": generic_or_keyword_citations,
            "evidenceCoverage": coverage,
            "unsupportedClaims": unsupported_claims,
            "antiHallucinationPassed": len(unsupported_claims) == 0,
            "epistemicSummary": epistemic_summary,
            "evidenceItems": evidence_items,
        }


class EvaluationConsensusAgent:
    """
    Agent 7 — Consolidates Problem Understanding, Submission Compliance,
    7 specialized agent outputs, Evidence Validation, Confidence Calibration,
    Recommendation Generation, and Deterministic Rubric Scoring.
    """

    @staticmethod
    def _criterion_specific_assessment(
        crit: Dict[str, Any],
        c_key: str,
        c_name: str,
        doc: DocumentIntelligenceResult,
        semantic: Dict[str, Any],
        matched_agents: List[AgentAssessment],
        gate: Dict[str, Any],
        matched_focuses: List[str],
    ) -> Dict[str, Any]:
        """
        Evaluate custom or domain-specific criteria independently using the criterion's
        configured description/aiPrompt/scoringGuidance/evidenceExpected against actual slides,
        avoiding duplicate fallback score/evidence cloning across unrelated custom criteria.
        """
        alignment = semantic["problemAlignment"]
        rubric_text = " ".join(
            str(crit.get(k) or "")
            for k in ("name", "description", "aiPrompt", "scoringGuidance", "evidenceExpected")
        ).strip()
        stop = {
            "evaluate", "criterion", "criteria", "score", "scoring", "guidance", "expected",
            "evidence", "proposal", "solution", "project", "system", "team", "slide", "slides",
            "presentation", "check", "whether", "clearly", "shows", "demonstrate", "demonstrates",
            "provide", "provided", "with", "that", "this", "from", "into", "their", "about",
        }
        crit_tokens = [
            tok
            for tok in re.findall(r"[a-z0-9]{4,}", rubric_text.lower())
            if tok not in stop
        ]
        crit_tokens = list(dict.fromkeys(crit_tokens))[:14]

        # Match slides specifically supporting this criterion's concepts
        scored_slides: List[tuple[int, float]] = []
        impl_matched = 0
        for sl in doc.slides:
            blob = f"{sl.text} {' '.join(sl.headings or [])} {' '.join(getattr(sl, 'diagramDescriptions', None) or [])} {sl.speakerNotes}".lower()
            hits = sum(1 for tok in crit_tokens if tok in blob)
            if hits > 0:
                has_impl = bool(_IMPL_SIGNAL_PAT.search(blob))
                scored_slides.append((sl.slideNumber, hits + (1.0 if has_impl else 0.0)))
                if has_impl:
                    impl_matched += 1
        scored_slides.sort(key=lambda x: (-x[1], x[0]))
        matched_slide_nums = [sn for sn, _ in scored_slides[:3]]

        base_avg = sum(a.scoreOutOf10 for a in matched_agents) / max(1, len(matched_agents))
        if gate["nonProposal"] or doc.documentStatus == "failed":
            spec_score = min(base_avg, gate["agentScoreCap"])
        elif not crit_tokens:
            spec_score = base_avg
        else:
            hit_ratio = len(scored_slides) / max(1, min(3, len(doc.slides)))
            impl_bonus = 1.4 if impl_matched >= 1 else 0.0
            # Anchor near base_avg while differentiating strongly if criterion proof is absent or rich
            evidence_signal_10 = min(9.4, 2.6 + hit_ratio * 4.5 + impl_bonus)
            if not matched_slide_nums:
                spec_score = min(base_avg, max(2.2, base_avg * 0.65))
            else:
                spec_score = min(gate["agentScoreCap"], 0.45 * base_avg + 0.55 * evidence_signal_10)

        spec_score = _clamp10(spec_score)
        ev_cat = (
            "Extraction unavailable"
            if doc.documentStatus == "partial" and doc.failedPages and not matched_slide_nums
            else ("Direct" if impl_matched >= 1 and len(matched_slide_nums) >= 1 and not gate["nonProposal"] else "Partial" if matched_slide_nums else "Indirect")
        )
        specific_ev = _evidence_for_slides(
            doc.slides,
            matched_slide_nums,
            fallback_excerpt="",
            max_items=2,
            classification=gate["evClass"],
            evidence_category=ev_cat,
            query_hint=rubric_text,
            explanation_prefix=f"Criterion-specific evidence for '{c_name}'.",
        )
        # Filter down to actually verified slide matches against this criterion
        strengths: List[str] = []
        weaknesses: List[str] = []
        deductions: List[str] = []
        missing: List[str] = []
        suggestions: List[str] = []

        if matched_slide_nums and not gate["nonProposal"]:
            strengths.append(
                f"{c_name}: grounded evidence found on slide(s) {', '.join(map(str, matched_slide_nums))}."
            )
            if impl_matched == 0:
                msg = f"{c_name}: mentioned on slide(s) {', '.join(map(str, matched_slide_nums))}, but lacks concrete implementation details."
                weaknesses.append(msg)
                deductions.append(msg)
                suggestions.append(f"Provide concrete mechanisms/metrics addressing '{c_name}'.")
        elif gate["nonProposal"]:
            msg = f"{c_name}: document does not demonstrate a concrete project implementation for this criterion."
            weaknesses.append(msg)
            deductions.append(msg)
        else:
            msg = f"{c_name}: no explicit slide evidence found addressing criterion requirements ({', '.join(crit_tokens[:4]) or c_key})."
            weaknesses.append(msg)
            deductions.append(msg)
            missing.append(f"Explicit evidence covering {c_name}")
            suggestions.append(f"Add a dedicated section with verifiable evidence for {c_name}.")

        if matched_focuses:
            reason = (
                f"Evaluated '{c_name}' independently via criterion rubric alignment ({len(matched_slide_nums)} matched slide(s)) "
                f"combined with specialist dimension(s) [{', '.join(matched_focuses)}]."
            )
        else:
            reason = (
                f"Evaluated '{c_name}' directly against submission slides ({len(matched_slide_nums)} matched slide(s), "
                f"alignment={alignment.get('overallRelevance')})."
            )

        return {
            "score10": spec_score,
            "reason": reason,
            "evidence": [asdict(se) for se in specific_ev],
            "missingEvidence": missing,
            "strengths": strengths,
            "weaknesses": weaknesses,
            "improvementSuggestions": suggestions,
            "deductionReasons": deductions,
            "confidence": round(0.76 if (matched_slide_nums and impl_matched >= 1) else (0.52 if matched_slide_nums else 0.36), 3),
        }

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
        rubric_version: str = "rubric-v3.0",
        llm_criterion_evals: Optional[Dict[str, Dict[str, Any]]] = None,
    ) -> Dict[str, Any]:
        rules = exception_rules or {}
        max_spread = float(rules.get("maxAgentSpread", 25.0))
        min_conf_thresh = float(rules.get("minConfidenceThreshold", 0.6))
        min_ev_thresh = float(rules.get("minEvidenceCoverage", 0.4))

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
        conflicts: List[Dict[str, Any]] = [
            {
                "type": "cross_slide_contradiction",
                "severity": str(c.get("severity") or "medium"),
                "description": str(c.get("explanation") or ""),
                "pair": str(c.get("pair") or "cross_requirement"),
            }
            for c in semantic["crossRequirementConsistency"]["contradictions"]
            if c.get("explanation")
        ]

        scores_list = [a.scoreOutOf10 for a in assessments]
        highest_agent = max(assessments, key=lambda a: a.scoreOutOf10) if assessments else None
        lowest_agent = min(assessments, key=lambda a: a.scoreOutOf10) if assessments else None
        if scores_list and not extraction_critically_failed:
            spread_100 = round((max(scores_list) - min(scores_list)) * 10.0, 2)
            disagreement_spread = spread_100
            if spread_100 > max_spread and highest_agent and lowest_agent:
                conflict_msg = (
                    f"{highest_agent.agentName} ({highest_agent.scoreOutOf10}/10) vs "
                    f"{lowest_agent.agentName} ({lowest_agent.scoreOutOf10}/10) diverge by {spread_100} points "
                    f"(threshold {max_spread})."
                )
                contradictions.append(conflict_msg)
                conflicts.append({
                    "type": "agent_score_divergence",
                    "severity": "high" if spread_100 >= max(35.0, max_spread + 10.0) else "medium",
                    "description": conflict_msg,
                    "agentsInvolved": [highest_agent.focusArea, lowest_agent.focusArea],
                    "spreadPoints": spread_100,
                })

        alignment = semantic["problemAlignment"]
        doc_genre = str(alignment.get("documentGenre") or "project_proposal")
        is_unrelated = bool(alignment.get("hasAssignedProblem") and alignment.get("unrelatedProposalDetected"))
        sol_rel = float(alignment.get("solutionRelevance", alignment.get("relevanceScore", 0.5)))

        llm_crit_map = llm_criterion_evals or {}
        gate = _alignment_ceiling_for_doc(semantic)

        is_partial_doc = doc.documentStatus == "partial" or doc.extractionStatus == "partial"
        focus_to_req_keys = {
            "problem_understanding": ["problem_statement"],
            "innovation": ["innovation_uniqueness"],
            "technical_feasibility": ["technical_approach", "technology_stack"],
            "solution_quality": ["proposed_solution"],
            "expected_impact": ["target_users_impact", "expected_outcome"],
        }
        seven_reqs = semantic.get("sevenRequirements") or {}

        for crit in rubric_criteria:
            c_key = str(crit.get("key") or crit.get("name", "")).strip().lower().replace(" ", "_")
            c_name = crit.get("name") or c_key
            matched_agents: List[AgentAssessment] = []
            matched_focuses: List[str] = []

            if c_key in by_focus:
                matched_agents.extend(by_focus[c_key])
                matched_focuses.append(c_key)
            else:
                # Match ALL applicable dimensions independently so compound keys like `feasibility_impact`
                # incorporate both technical feasibility AND expected impact rather than stopping on the first match.
                dim_rules = [
                    ("problem_understanding", ("problem", "align", "relevance", "understanding")),
                    ("innovation", ("innov", "unique", "novel", "creativ")),
                    ("technical_feasibility", ("feasib", "tech", "method", "arch", "stack")),
                    ("solution_quality", ("solut", "qual", "impl", "workflow", "function", "feature", "complete")),
                    ("expected_impact", ("impact", "user", "outcome", "valid", "deliverable", "metric")),
                ]
                for focus_name, kws in dim_rules:
                    if any(w in c_key for w in kws):
                        for a in by_focus.get(focus_name, []):
                            if a not in matched_agents:
                                matched_agents.append(a)
                                matched_focuses.append(focus_name)

            is_custom_criterion = (not matched_agents) or bool(
                any(str(crit.get(f) or "").strip() for f in ("aiPrompt", "scoringGuidance", "evidenceExpected"))
                and c_key not in by_focus
            )
            if not matched_agents:
                matched_agents = [
                    a for a in assessments
                    if a.focusArea in ("problem_understanding", "solution_quality", "technical_feasibility")
                ] or assessments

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
                    "deductionReasons": ["Document extraction failed"],
                    "confidence": 0.0,
                })
                continue

            if is_custom_criterion:
                custom_res = self._criterion_specific_assessment(
                    crit=crit,
                    c_key=c_key,
                    c_name=c_name,
                    doc=doc,
                    semantic=semantic,
                    matched_agents=matched_agents,
                    gate=gate,
                    matched_focuses=matched_focuses,
                )
                avg_score = custom_res["score10"]
                combined_ev = custom_res["evidence"]
                reasons = [custom_res["reason"]]
                strengths = custom_res["strengths"]
                weaknesses = custom_res["weaknesses"]
                missing = custom_res["missingEvidence"]
                suggestions = custom_res["improvementSuggestions"]
                deductions = custom_res["deductionReasons"]
                avg_conf = custom_res["confidence"]
            else:
                avg_score = sum(a.scoreOutOf10 for a in matched_agents) / max(1, len(matched_agents))
                combined_ev, reasons, strengths, weaknesses, missing, suggestions, deductions = [], [], [], [], [], [], []
                for a in matched_agents:
                    reasons.append(a.reason)
                    strengths.extend(a.strengths)
                    weaknesses.extend(a.weaknesses)
                    missing.extend(a.missingInfo)
                    suggestions.extend(a.suggestions)
                    deductions.extend(a.deductionReasons)
                    for ev in a.evidence:
                        combined_ev.append(asdict(ev))
                avg_conf = sum(a.rawConfidence for a in matched_agents) / max(1, len(matched_agents))

            # If partial OCR left ALL underlying sections for this criterion Not Assessed with zero verified slide evidence,
            # mark this criterion `not_assessed` (as long as other non-zero criteria remain scored, checked below) rather than penalizing it as missing content.
            mapped_req_keys = [rk for fk in matched_focuses for rk in focus_to_req_keys.get(fk, [])]
            has_verified_ev = any(ev.get("verified") is True and ev.get("evidenceCategory") != "Extraction unavailable" for ev in combined_ev)
            all_mapped_not_assessed = bool(mapped_req_keys) and all(
                (seven_reqs.get(rk) or {}).get("presenceStatus") == "Not Assessed"
                for rk in mapped_req_keys
            )
            if is_partial_doc and doc.failedPages and all_mapped_not_assessed and not has_verified_ev:
                agent_raw_scores.append({
                    "key": c_key,
                    "name": c_name,
                    "score": None,
                    "status": "not_assessed",
                    "reason": (
                        f"Not Assessed — slides/sections relevant to '{c_name}' were on page(s) "
                        f"{', '.join(map(str, doc.failedPages))} where OCR/extraction did not complete; excluded from penalty."
                    ),
                    "evidence": combined_ev,
                    "missingEvidence": [],
                    "strengths": [],
                    "weaknesses": [],
                    "improvementSuggestions": ["Retry OCR or upload text-selectable slides for full verification of this criterion."],
                    "deductionReasons": [],
                    "relevanceClassification": "not_assessed",
                    "confidence": None,
                    "_fallbackScore": round(avg_score, 2),
                })
                continue

            # Apply bounded LLM criterion-level adjustment if LLM targeted this exact criterion key
            llm_c = llm_crit_map.get(c_key)
            if isinstance(llm_c, dict):
                try:
                    c_delta = max(-2.5, min(1.5, float(llm_c.get("delta", 0) or 0)))
                except (TypeError, ValueError):
                    c_delta = 0.0
                avg_score = _clamp10(avg_score + c_delta)
                if gate["agentScoreCap"] < 10.0:
                    avg_score = min(avg_score, gate["agentScoreCap"])
                c_insight = str(llm_c.get("insight") or "")[:240]
                if c_insight:
                    reasons.append(c_insight)
                    if c_delta < 0:
                        weaknesses.append(c_insight)
                        deductions.append(c_insight)
                    elif c_delta > 0 and gate["agentScoreCap"] >= 10.0:
                        strengths.append(c_insight)

            if scoring_scale and scoring_scale != 10.0:
                avg_score = round((avg_score / 10.0) * float(scoring_scale), 2)

            if not combined_ev or doc_genre in ("academic_course_material", "keyword_collection"):
                avg_conf = min(avg_conf, 0.42 if doc_genre in ("academic_course_material", "keyword_collection") else 0.45)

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
                "deductionReasons": list(dict.fromkeys(deductions)),
                "relevanceClassification": alignment.get("relevanceCategory", "partially_relevant"),
                "confidence": round(avg_conf, 3),
            })

        # Ensure at least one criterion remains scored when extraction_valid=True & partial OCR still extracted readable slides
        if (
            not extraction_critically_failed
            and agent_raw_scores
            and all(item.get("status") == "not_assessed" for item in agent_raw_scores)
        ):
            first = agent_raw_scores[0]
            fallback_s = float(first.pop("_fallbackScore", 5.0) or 5.0)
            if scoring_scale and scoring_scale != 10.0:
                fallback_s = round((fallback_s / 10.0) * float(scoring_scale), 2)
            first["score"] = fallback_s
            first.pop("status", None)
            first["confidence"] = 0.45
        for item in agent_raw_scores:
            item.pop("_fallbackScore", None)

        scoring = compute_deterministic_normalized_score(
            agent_raw_scores,
            rubric_criteria,
            scoring_scale=scoring_scale,
        )

        # Attach deductionReasons & relevanceClassification onto computed criteria rows cleanly
        raw_by_key = {r["key"]: r for r in agent_raw_scores}
        for c_item in scoring.get("criteria", []):
            src = raw_by_key.get(c_item.get("key")) or {}
            c_item["deductionReasons"] = src.get("deductionReasons", [])
            c_item["relevanceClassification"] = src.get("relevanceClassification", "")

        comp_pct = float(semantic["presentationCompleteness"]["completenessPercentage"]) / 100.0
        if doc.documentStatus == "partial":
            comp_pct = comp_pct * ((7 - int(semantic["presentationCompleteness"].get("notAssessedCount", 0))) / 7.0)
        extraction_quality = round(doc.extractionQualityScore, 3)
        evidence_coverage = round(float(evidence_validation.get("evidenceCoverage", 0.0)), 3)
        agent_agreement = round(max(0.0, 1.0 - (disagreement_spread / 60.0)), 3)
        info_completeness = round(comp_pct, 3)
        output_validation = 1.0 if scoring["weightsValid"] and evidence_validation["antiHallucinationPassed"] else 0.55

        raw_conf = (
            0.20 * extraction_quality
            + 0.25 * evidence_coverage
            + 0.20 * agent_agreement
            + 0.20 * info_completeness
            + 0.15 * output_validation
        )
        # Honest confidence calibration: clean readability alone must not yield high confidence on generic/partial decks
        if doc_genre in ("academic_course_material", "keyword_collection") or (is_unrelated and sol_rel < 0.2):
            raw_conf = min(raw_conf, 0.55)
        elif doc.documentStatus == "partial":
            if float(scoring.get("verifiedCoveragePct", 100.0)) < 50.0:
                raw_conf = min(raw_conf, 0.52)
            else:
                raw_conf = min(raw_conf, 0.68)
        if disagreement_spread > max_spread:
            raw_conf = min(raw_conf, max(0.35, 0.72 - ((disagreement_spread - max_spread) / 100.0)))

        measurable_confidence = 0.0 if extraction_critically_failed else round(raw_conf, 3)

        exception_flags: List[str] = []
        if doc.documentStatus == "failed" and rules.get("flagExtractionFailure", True):
            exception_flags.append("extraction_failure")
        if doc.ocrStatus == "ocr_partial" or doc.pagesFailedOcr:
            exception_flags.append("ocr_partial")
        if doc.ocrAttempted and doc.extractionQualityScore < 0.4:
            exception_flags.append("low_confidence")
        if not alignment["hasAssignedProblem"] and rules.get("requireAssignedProblem", False):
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

        overall = (
            0.0
            if extraction_critically_failed
            else (None if scoring["overallScore"] is None else float(scoring["overallScore"]))
        )
        is_partial_doc = doc.documentStatus == "partial" or doc.extractionStatus == "partial"
        overall_num = 0.0 if overall is None else overall
        if extraction_critically_failed:
            recommendation = "needs_manual_review"
            rec_reason = "Presentation extraction failed; technical review required without assigning a proposal score."
            eval_status = "failed"
        elif overall is None or scoring["scoredMax"] == 0:
            recommendation = "needs_manual_review"
            rec_reason = "Verified evidence was insufficient to score criteria (all criteria not_assessed); technical review required."
            eval_status = "partial" if is_partial_doc else "completed"
        elif "extraction_failure" in exception_flags or "invalid_output" in exception_flags:
            recommendation = "needs_manual_review"
            rec_reason = "Extraction or rubric validation exception flagged for organizer review."
            eval_status = "partial" if is_partial_doc else "completed"
        elif doc_genre in ("academic_course_material", "keyword_collection") or alignment["unrelatedProposalDetected"]:
            recommendation = "eliminate"
            rec_reason = (
                f"Low problem alignment ({alignment.get('relevanceCategory', 'unrelated')}, score {overall_num}/100): "
                f"submission does not propose an architecture addressing '{alignment.get('assignedProblemTitle') or 'the assigned problem'}'."
            )
            eval_status = "partial" if is_partial_doc else "completed"
        elif (
            overall_num >= 70.0
            and scoring["mandatoryPassed"]
            and (not alignment.get("hasAssignedProblem") or sol_rel >= 0.55)
            and "low_confidence" not in exception_flags
            and "agent_disagreement" not in exception_flags
        ):
            recommendation = "advance"
            rel_pct = int(sol_rel * 100) if alignment.get("hasAssignedProblem") else 100
            rec_reason = (
                f"Strong alignment ({rel_pct}%) and verified project evidence across rubric criteria ({overall_num}/100); mandatory thresholds met."
            )
            eval_status = "partial" if is_partial_doc else "completed"
        elif scoring["mandatoryPassed"] is False:
            recommendation = "eliminate" if overall_num < 55.0 else "hold"
            rec_reason = (
                f"Failed one or more mandatory rubric criteria (overall {overall_num}/100, solution relevance {int(sol_rel*100)}%)."
            )
            eval_status = "partial" if is_partial_doc else "completed"
        elif "low_confidence" in exception_flags and overall_num < 60.0 and alignment["overallRelevance"] == "partially_relevant":
            recommendation = "hold" if overall_num >= 40.0 else "eliminate"
            rec_reason = (
                f"Partial problem relevance with incomplete evidence ({overall_num}/100, confidence {int(measurable_confidence*100)}%)."
            )
            eval_status = "partial" if is_partial_doc else "completed"
        elif "agent_disagreement" in exception_flags and not (
            overall_num < 65.0 and semantic["presentationCompleteness"]["missingCount"] >= 2
        ):
            recommendation = "needs_manual_review"
            rec_reason = (
                f"Specialized evaluation agents diverged significantly ({disagreement_spread} pts > {max_spread} threshold; "
                f"{highest_agent.focusArea if highest_agent else 'agent'}={highest_agent.scoreOutOf10 if highest_agent else '?'} vs "
                f"{lowest_agent.focusArea if lowest_agent else 'agent'}={lowest_agent.scoreOutOf10 if lowest_agent else '?'}). "
                "Routed to organizer review."
            )
            eval_status = "partial" if is_partial_doc else "completed"
        elif "low_confidence" in exception_flags:
            recommendation = "needs_manual_review"
            rec_reason = (
                f"Confidence ({int(measurable_confidence*100)}%) fell below review threshold ({int(min_conf_thresh*100)}%); flagged for exceptional review."
            )
            eval_status = "partial" if is_partial_doc else "completed"
        elif overall_num >= 42.0:
            recommendation = "hold"
            rec_reason = (
                f"Partially relevant or incomplete proposal ({overall_num}/100, relevance={alignment.get('overallRelevance')}); key requirements need elaboration."
            )
            eval_status = "partial" if is_partial_doc else "completed"
        else:
            recommendation = "eliminate"
            rec_reason = (
                f"Insufficient proposal completeness and problem alignment ({overall_num}/100)."
            )
            eval_status = "partial" if is_partial_doc else "completed"

        partial_notice = ""
        if is_partial_doc and doc.failedPages:
            partial_notice = (
                f"Partial document extraction: {len(doc.extractedPages or [])}/{doc.totalPages or len(doc.slides)} slide(s)/page(s) "
                f"verified; incomplete/timed-out OCR on page(s): {', '.join(map(str, doc.failedPages))}."
            )

        doc_agent_summary = {
            "agentName": "Agent 1 — Document Intelligence Agent",
            "focusArea": "document_intelligence",
            "status": "partial" if is_partial_doc else "completed",
            "scoreOutOf10": round(extraction_quality * 10.0, 1),
            "reason": (
                f"Extracted {len(doc.slides)} slide/page(s) ({doc.formatType.upper() or 'TEXT'}); genre='{doc_genre}'; "
                f"Completeness {semantic['presentationCompleteness']['foundCount']}/7 Found, "
                f"{semantic['presentationCompleteness']['partiallyFoundCount']}/7 Partial, "
                f"{semantic['presentationCompleteness']['missingCount']}/7 Missing."
                + (f" [{partial_notice}]" if partial_notice else "")
            ),
            "strengths": [f"Processed {len(doc.slides)} slide(s) with status '{doc.documentStatus}'."] if doc.slides else [],
            "weaknesses": list(dict.fromkeys([*( [partial_notice] if partial_notice else [] ), *(doc.processingErrors or doc.processingWarnings)])),
            "missingInfo": missing_reqs,
            "suggestions": ["Ensure all 7 required presentation sections include substantive project explanations."] if missing_reqs else [],
            "evidence": [],
            "rawConfidence": extraction_quality,
        }
        consensus_agent_summary = {
            "agentName": "Agent 7 — Consensus & Evidence Verification Agent",
            "focusArea": "consensus_verification",
            "scoreOutOf10": round((overall_num) / 10.0, 2) if overall is not None else None,
            "reason": (
                f"Verified {evidence_validation['verifiedCitations']}/{evidence_validation['totalCitationsChecked']} slide citations "
                f"(grounded coverage={int(evidence_coverage*100)}%); "
                f"Alignment={alignment['overallRelevance']} ({alignment.get('relevanceCategory')}); "
                f"Feasibility={semantic['technicalFeasibility']['verdict']}; Score={overall_num if overall is not None else 'Not Assessed'}/100; Rec={recommendation}."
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
                    "deductionReasons": a.deductionReasons,
                    "relevanceClassification": a.relevanceClassification,
                    "evidence": [asdict(ev) for ev in a.evidence],
                    "rawConfidence": a.rawConfidence,
                }
                for a in assessments
            ],
            consensus_agent_summary,
        ]

        # Keep existing requirementsMatrix structure intact for downstream UI/tests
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
            "scoredMax": scoring.get("scoredMax", 100.0),
            "unverifiedMax": scoring.get("unverifiedMax", 0.0),
            "verifiedCoveragePct": scoring.get("verifiedCoveragePct", 100.0),
            "extractionFailed": extraction_critically_failed,
            "partialExtraction": is_partial_doc,
            "evaluationCompleteness": "partial_extraction" if is_partial_doc else "full",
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
            "conflicts": conflicts,
            "disagreementDetails": {
                "maxSpreadThreshold": max_spread,
                "observedSpread": disagreement_spread,
                "highestAgent": {
                    "agentName": highest_agent.agentName,
                    "focusArea": highest_agent.focusArea,
                    "scoreOutOf10": highest_agent.scoreOutOf10,
                } if highest_agent else None,
                "lowestAgent": {
                    "agentName": lowest_agent.agentName,
                    "focusArea": lowest_agent.focusArea,
                    "scoreOutOf10": lowest_agent.scoreOutOf10,
                } if lowest_agent else None,
                "conflicts": conflicts,
            },
            "contradictions": contradictions,
            "exceptionFlags": exception_flags,
            "recommendation": recommendation,
            "recommendationReason": rec_reason,
            "evaluationStatus": eval_status,
            "evaluationMethod": evaluation_method,
            "modelVersion": model_version,
            "promptVersion": PROMPT_VERSION_DEFAULT,
            "rubricVersion": rubric_version,
            "weightsValid": scoring["weightsValid"],
            "weightValidationMessage": scoring["weightValidationMessage"],
            "documentIntelligence": doc.to_dict(),
            "problemUnderstanding": semantic.get("problemUnderstanding", {}),
            "evidenceBreakdown": {
                **(semantic.get("evidenceBreakdown") or {}),
                "epistemicSummary": evidence_validation.get("epistemicSummary", {}),
                "evidenceItems": evidence_validation.get("evidenceItems", [])[:40],
            },
            "sevenRequirements": semantic["sevenRequirements"],
            "presentationCompleteness": semantic["presentationCompleteness"],
            "submissionRequirementCoverage": semantic.get("submissionRequirementCoverage", []),
            "contentQualityReport": semantic["contentQualityReport"],
            "problemAlignment": semantic["problemAlignment"],
            "crossRequirementConsistency": semantic["crossRequirementConsistency"],
            "technicalFeasibility": semantic["technicalFeasibility"],
            "requirementsMatrix": requirements_matrix,
            "evidenceValidation": evidence_validation,
            "agentOutputs": agent_outputs_list,
        }


class Round1MultiAgentEvaluator:
    """Orchestrates Round 1 7-Agent Idea Evaluation over shared context."""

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
        submission_requirements: Optional[Dict[str, Any]] = None,
        model_version: str = MODEL_VERSION_DEFAULT,
        rubric_version: str = "rubric-v3.0",
        team_id: str = "",
        submission_id: str = "",
        clear_input_binaries: bool = False,
    ) -> Dict[str, Any]:
        t0 = time.time()

        from app.core.extraction_guard import (
            extraction_coordinator,
            strip_binary_keys,
            take_submission_snapshot,
        )

        sub_meta = {
            "description": submission.get("description") or "",
            "githubLink": submission.get("githubLink") or "",
            "demoLink": submission.get("demoLink") or "",
            "videoLink": submission.get("videoLink") or "",
            "presentationFormat": submission.get("presentationFormat") or "",
        }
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
                    "agentName": "Agent 3 — Innovation Analyzer",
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
                    "agentName": "Agent 6 — Impact Analyzer",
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
                "recommendationReason": f"Presentation extraction failed ({doc.extractionStatus}): {failure_reason}",
                "evaluationStatus": "failed",
                "evaluationMethod": "extraction_gate_blocked",
                "modelVersion": model_version,
                "promptVersion": PROMPT_VERSION_DEFAULT,
                "rubricVersion": rubric_version,
                "weightsValid": scoring_blocked["weightsValid"],
                "weightValidationMessage": scoring_blocked["weightValidationMessage"],
                "documentIntelligence": doc.to_dict(),
                "problemUnderstanding": semantic.get("problemUnderstanding", {}),
                "evidenceBreakdown": semantic.get("evidenceBreakdown", {}),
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

        # Analyze problem understanding, document genre, 7-requirement compliance, 3-axis alignment, consistency & feasibility
        semantic = requirement_semantic_analyzer.analyze(
            slides=doc.slides,
            full_text=doc.fullText,
            problem_statement=problem_statement,
            document_status=doc.documentStatus,
            failed_pages=doc.failedPages,
            extracted_pages=doc.extractedPages,
            submission_requirements=submission_requirements,
            submission_meta=sub_meta,
        )

        # LLM augmentation BEFORE / CALIBRATING final agent assessments so LLM & deterministic checks compose cleanly
        eval_method = "deterministic_evidence_multi_agent"
        llm_out: Optional[Dict[str, Any]] = None
        has_llm_key = bool(
            llm_provider.gemini_key
            or llm_provider.grok_key
            or llm_provider.openai_key
            or llm_provider.groq_key
        )
        if has_llm_key:
            try:
                ps_summary = semantic.get("problemUnderstanding") or {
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
                        "text": s.text[:650],
                        "notes": s.speakerNotes[:200],
                        "visuals": s.visualDescription,
                    }
                    for s in doc.slides[:30]
                ]
                sys_prompt = (
                    "You are HackHub's Round 1 Principal AI Evaluation Synthesizer. "
                    "Analyze ONLY the assigned problem statement and extracted slide content. NEVER invent slide numbers or features. "
                    "CRITICAL RULES: "
                    "1. Distinguish a genuine PROJECT PROPOSAL (proposing concrete architecture/workflow to build a solution) from ACADEMIC COURSE MATERIAL, tutorials, or KEYWORD LISTS. "
                    "2. A generic AI/ML/Prompt Engineering lecture mentioning 'sentiment classification' or 'chatbots' is NOT a proposed omnichannel support inbox or project solution. "
                    "3. Section headings or isolated keywords NEVER satisfy functional requirements. "
                    "Return strict JSON: "
                    "{"
                    "document_genre: 'project_proposal'|'partial_proposal'|'academic_course_material'|'keyword_collection'|'unrelated_project', "
                    "is_proposing_concrete_solution: bool, "
                    "topic_similarity_0_to_1: float, "
                    "solution_relevance_0_to_1: float, "
                    "problem_alignment_verdict: 'directly_relevant'|'partially_relevant'|'broadly_related_no_solution'|'mostly_unrelated'|'completely_unrelated', "
                    "alignment_reason: str, "
                    "requirement_verdicts: [{requirementId: str, status: 'FULLY_ADDRESSED'|'PARTIALLY_ADDRESSED'|'NOT_ADDRESSED'|'GENERIC_THEORY_ONLY'|'UNSUPPORTED_CLAIM', slideNumbers: [int], explanation: str}], "
                    "contradictions: [{slideA: int, slideB: int, explanation: str}], "
                    "criterion_adjustments: [{focusArea: str, criterionKey: str, delta: float (-2.5..1.5), insight: str, slideNumbers: [int]}]"
                    "}"
                )
                rubric_summary = [
                    {
                        "key": str(cr.get("key") or cr.get("name", "")).strip().lower().replace(" ", "_"),
                        "name": cr.get("name") or cr.get("key"),
                        "weight": cr.get("weight"),
                        "mandatory": bool(cr.get("mandatory", False)),
                        "description": str(cr.get("description") or "")[:240],
                        "aiPrompt": str(cr.get("aiPrompt") or "")[:240],
                        "scoringGuidance": str(cr.get("scoringGuidance") or "")[:200],
                        "evidenceExpected": str(cr.get("evidenceExpected") or "")[:200],
                    }
                    for cr in normalized_rubric[:12]
                ]
                usr_prompt = json.dumps({
                    "domain": domain,
                    "assignedProblemStatement": ps_summary,
                    "rubricCriteria": rubric_summary,
                    "submissionRequirements": submission_requirements or {},
                    "preliminarySignals": {
                        "documentGenre": semantic["problemAlignment"].get("documentGenre"),
                        "isProposingConcreteSolution": semantic["problemAlignment"].get("isProposingConcreteSolution"),
                        "topicSimilarity": semantic["problemAlignment"].get("topicSimilarity"),
                        "solutionRelevance": semantic["problemAlignment"].get("solutionRelevance"),
                        "requirementSatisfaction": semantic["problemAlignment"].get("requirementSatisfaction"),
                    },
                    "slides": slide_digest,
                })
                llm_candidate = await asyncio.wait_for(
                    llm_provider.generate_completion(sys_prompt, usr_prompt, json_mode=True),
                    timeout=18.0,
                )
                if llm_candidate and isinstance(llm_candidate, dict):
                    llm_out = llm_candidate
                    eval_method = "llm_multi_agent"
            except Exception as llm_err:
                logger.warning(f"LLM augmentation skipped cleanly: {llm_err}")

        valid_slide_nums = {s.slideNumber for s in doc.slides}
        if llm_out:
            self._apply_llm_calibration(semantic, llm_out, valid_slide_nums)

        # Evaluate Agents 2–6 over the finalized aligned semantic context
        assessments: List[AgentAssessment] = [
            self.problem_agent.analyze(doc, semantic, problem_statement),
            self.innovation_agent.analyze(doc, semantic),
            self.tech_agent.analyze(doc, semantic, domain),
            self.solution_agent.analyze(doc, semantic),
            self.impact_agent.analyze(doc, semantic),
        ]

        llm_criterion_evals: Dict[str, Dict[str, Any]] = {}
        if llm_out and isinstance(llm_out.get("criterion_adjustments"), list):
            adj_map: Dict[str, Dict[str, Any]] = {}
            for x in llm_out["criterion_adjustments"]:
                if not isinstance(x, dict):
                    continue
                if x.get("focusArea"):
                    adj_map[str(x["focusArea"])] = x
                c_adj_key = str(x.get("criterionKey") or x.get("key") or "").strip().lower().replace(" ", "_")
                if c_adj_key:
                    llm_criterion_evals[c_adj_key] = x
            valid_slide_nums = {s.slideNumber for s in doc.slides}
            gate_cap = _alignment_ceiling_for_doc(semantic)["agentScoreCap"]
            for a in assessments:
                adj = adj_map.get(a.focusArea)
                if adj:
                    delta = max(-2.5, min(1.5, float(adj.get("delta", 0) or 0)))
                    new_score = _clamp10(a.scoreOutOf10 + delta)
                    if gate_cap < 10.0:
                        new_score = min(new_score, gate_cap)
                    a.scoreOutOf10 = new_score
                    insight_txt = str(adj.get("insight") or "")[:240]
                    if insight_txt:
                        a.reason = f"{a.reason} {insight_txt}"
                        if delta < 0:
                            a.weaknesses.append(insight_txt)
                            a.deductionReasons.append(insight_txt)
                        elif delta > 0 and gate_cap >= 10.0:
                            a.strengths.append(insight_txt)
                    if isinstance(adj.get("slideNumbers"), list) and gate_cap >= 10.0:
                        extra_slides = [
                            int(n) for n in adj["slideNumbers"]
                            if isinstance(n, int) and n in valid_slide_nums
                        ]
                        for se in _evidence_for_slides(
                            doc.slides,
                            extra_slides,
                            fallback_excerpt=insight_txt,
                            max_items=1,
                            evidence_category="Partial",
                            query_hint=insight_txt,
                            explanation_prefix="LLM-verified supplemental slide citation.",
                        ):
                            if not any(existing.slideNumber == se.slideNumber for existing in a.evidence):
                                a.evidence.append(se)

        # Agent 7 step A: Citation verification & content-authenticity classification
        ev_validation = self.evidence_validator.validate(assessments, doc, semantic=semantic)

        # Agent 7 step B: Consensus, deterministic rubric calculation, confidence, recommendation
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
            llm_criterion_evals=llm_criterion_evals,
        )
        report["teamId"] = team_id or str(submission.get("team_id") or "")
        report["executionTimeMs"] = int((time.time() - t0) * 1000)
        return report

    def _apply_llm_calibration(
        self,
        semantic: Dict[str, Any],
        llm_out: Dict[str, Any],
        valid_slide_nums: set,
    ) -> None:
        """Safely integrate structured LLM insights without allowing hallucinated positive inflation."""
        alignment = semantic["problemAlignment"]
        if llm_out.get("alignment_reason"):
            alignment["llmAlignmentNote"] = str(llm_out["alignment_reason"])[:350]

        llm_genre = str(llm_out.get("document_genre") or "").strip()
        llm_proposing = llm_out.get("is_proposing_concrete_solution")
        llm_verdict = str(llm_out.get("problem_alignment_verdict") or "").strip()

        if alignment.get("hasAssignedProblem"):
            if llm_genre in ("academic_course_material", "keyword_collection") or llm_proposing is False:
                alignment["documentGenre"] = llm_genre or alignment.get("documentGenre", "academic_course_material")
                alignment["isProposingConcreteSolution"] = False
                alignment["unrelatedProposalDetected"] = True
                alignment["overallRelevance"] = "unrelated"
                alignment["relevanceCategory"] = "broadly_related_no_solution"
                alignment["solutionRelevance"] = min(float(alignment.get("solutionRelevance", 0.2)), 0.14)
                alignment["relevanceScore"] = alignment["solutionRelevance"]
            elif llm_verdict in ("broadly_related_no_solution", "mostly_unrelated", "completely_unrelated"):
                alignment["overallRelevance"] = "unrelated"
                alignment["relevanceCategory"] = llm_verdict
                alignment["unrelatedProposalDetected"] = True
                alignment["solutionRelevance"] = min(float(alignment.get("solutionRelevance", 0.2)), 0.22)
                alignment["relevanceScore"] = alignment["solutionRelevance"]
            elif llm_verdict == "partially_relevant" and not alignment["unrelatedProposalDetected"]:
                alignment["overallRelevance"] = "partially_relevant"
                alignment["relevanceCategory"] = "partially_relevant"
                llm_sr = llm_out.get("solution_relevance_0_to_1")
                if isinstance(llm_sr, (int, float)):
                    alignment["solutionRelevance"] = round(
                        min(float(alignment.get("solutionRelevance", 0.5)), max(0.25, min(0.62, float(llm_sr)))),
                        3,
                    )
                    alignment["relevanceScore"] = alignment["solutionRelevance"]

        # Apply validated requirement verdicts from LLM ONLY to tighten ungrounded claims or enrich missing explanations
        valid_statuses = {"FULLY_ADDRESSED", "PARTIALLY_ADDRESSED", "NOT_ADDRESSED", "GENERIC_THEORY_ONLY", "UNSUPPORTED_CLAIM"}
        if isinstance(llm_out.get("requirement_verdicts"), list) and alignment.get("requirementCoverage"):
            by_id = {r["requirementId"]: r for r in alignment["requirementCoverage"]}
            for lv in llm_out["requirement_verdicts"]:
                if not isinstance(lv, dict):
                    continue
                rid = str(lv.get("requirementId") or "").strip()
                st = str(lv.get("status") or "").strip().upper()
                if rid in by_id and st in valid_statuses:
                    row = by_id[rid]
                    # Only allow LLM to downgrade ungrounded claims (never fabricate FULLY_ADDRESSED over academic_theory)
                    if st in ("NOT_ADDRESSED", "GENERIC_THEORY_ONLY", "UNSUPPORTED_CLAIM") or alignment.get("isProposingConcreteSolution", True):
                        if not alignment.get("isProposingConcreteSolution", True) and st == "FULLY_ADDRESSED":
                            continue
                        slides = [int(n) for n in (lv.get("slideNumbers") or []) if isinstance(n, int) and n in valid_slide_nums]
                        if st == "FULLY_ADDRESSED" and not slides:
                            continue
                        rank_order = {"FULLY_ADDRESSED": 3, "PARTIALLY_ADDRESSED": 2, "UNSUPPORTED_CLAIM": 1, "GENERIC_THEORY_ONLY": 1, "NOT_ADDRESSED": 0}
                        if rank_order[st] <= rank_order.get(row["status"], 0) or (slides and row["status"] == "NOT_ADDRESSED"):
                            row["status"] = st
                            if st in ("FULLY_ADDRESSED", "PARTIALLY_ADDRESSED") and slides:
                                row["evidenceSlides"] = slides[:4]
                            elif st in ("NOT_ADDRESSED", "GENERIC_THEORY_ONLY", "UNSUPPORTED_CLAIM"):
                                row["evidenceSlides"] = []
                            if lv.get("explanation"):
                                row["explanation"] = str(lv["explanation"])[:260]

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

        self._reconcile_post_calibration_semantic(semantic)

    def _reconcile_post_calibration_semantic(self, semantic: Dict[str, Any]) -> None:
        """
        Keep problemAlignment, technicalFeasibility, crossRequirementConsistency, and
        evidenceBreakdown internally consistent after LLM calibration overrides.
        """
        alignment = semantic.get("problemAlignment") or {}
        doc_genre = str(alignment.get("documentGenre") or "project_proposal")
        is_concrete = bool(alignment.get("isProposingConcreteSolution", True))
        is_non_proposal = doc_genre in ("academic_course_material", "keyword_collection") or not is_concrete
        is_unrelated = bool(alignment.get("hasAssignedProblem") and alignment.get("unrelatedProposalDetected"))

        cov_list = alignment.get("requirementCoverage") or []
        if is_non_proposal and cov_list:
            downgraded_st = "UNSUPPORTED_CLAIM" if doc_genre == "keyword_collection" else "GENERIC_THEORY_ONLY"
            downgraded_expl = (
                "Keywords appear without a proposed implementation or architecture."
                if downgraded_st == "UNSUPPORTED_CLAIM"
                else "Discusses related concepts academically without proposing a solution capability."
            )
            for row in cov_list:
                if row.get("status") in ("FULLY_ADDRESSED", "PARTIALLY_ADDRESSED"):
                    row["status"] = downgraded_st
                    row["mappingStatus"] = "weak"
                    row["evidenceSlides"] = []
                    row["supportingSlides"] = []
                    row["explanation"] = downgraded_expl

        if alignment.get("hasAssignedProblem") and cov_list:
            sat_weight_sum = 0.0
            sat_earned = 0.0
            addressed: List[str] = []
            missed: List[str] = []
            for row in cov_list:
                cat = str(row.get("category") or "")
                w = 1.2 if cat in ("objective", "functional_requirement", "technical_constraint") else 1.0
                sat_weight_sum += w
                st = str(row.get("status") or "")
                desc = str(row.get("description") or "")[:120]
                if st == "FULLY_ADDRESSED":
                    sat_earned += w * 1.0
                    if cat in ("objective", "functional_requirement", "core_problem"):
                        addressed.append(desc)
                elif st == "PARTIALLY_ADDRESSED":
                    sat_earned += w * 0.45
                    if cat in ("objective", "functional_requirement"):
                        missed.append(f"Partially addressed: {desc[:100]}")
                elif cat in ("objective", "functional_requirement", "technical_constraint", "core_problem"):
                    missed.append(desc)
            req_sat = round(sat_earned / sat_weight_sum, 3) if sat_weight_sum > 0 else 0.0
            if is_non_proposal:
                req_sat = min(req_sat, 0.12 if doc_genre == "keyword_collection" else 0.15)
                alignment["addressedRequirements"] = []
                alignment["alignmentStrengths"] = []
            else:
                alignment["addressedRequirements"] = list(dict.fromkeys(addressed))
            if is_unrelated:
                req_sat = min(req_sat, 0.22)
            alignment["requirementSatisfaction"] = round(req_sat, 3)
            if missed:
                alignment["missedRequirements"] = list(dict.fromkeys(missed))[:6]

        # Reconcile crossRequirementConsistency pairChecks
        consistency = semantic.get("crossRequirementConsistency") or {}
        pair_checks = consistency.get("pairChecks") or []
        if consistency.get("contradictions"):
            consistency["contradictionCount"] = len(consistency["contradictions"])
            consistency["overallConsistency"] = "contradictory"
        elif is_unrelated or is_non_proposal:
            for pc in pair_checks:
                if pc.get("pair") == "problem_vs_solution" and pc.get("status") != "contradictory":
                    pc["status"] = "misaligned"
                    pc["detail"] = "Proposed solution is absent or addresses an unrelated topic rather than the assigned problem."
            if consistency.get("overallConsistency") == "consistent":
                consistency["overallConsistency"] = "incomplete"

        # Reconcile technicalFeasibility (preserve explicit physical/architectural infeasibility)
        feas = semantic.get("technicalFeasibility") or {}
        if feas and feas.get("verdict") != "Technically infeasible":
            major_risks = list(feas.get("majorRisks") or [])
            if is_non_proposal:
                feas["verdict"] = "Not sufficiently justified"
                feas["feasibilityScore"] = round(min(float(feas.get("feasibilityScore", 0.14)), 0.14), 3)
                feas["technologyCompatibility"] = "unjustified_or_partial"
                major_risks.append(
                    "Presentation contains general concepts or unelaborated technology mentions without an implementation architecture for a concrete system."
                )
            elif is_unrelated:
                feas["verdict"] = "Not aligned with assigned problem"
                feas["feasibilityScore"] = round(min(float(feas.get("feasibilityScore", 0.24)), 0.24), 3)
                feas["technologyCompatibility"] = "unjustified_or_partial"
                major_risks.append(
                    "Technical architecture does not implement the requirements or constraints of the assigned problem statement."
                )
            feas["majorRisks"] = list(dict.fromkeys(major_risks))

        # Reconcile evidenceBreakdown without fabricating claims or deleting genuine extracted info
        ev_bd = semantic.get("evidenceBreakdown")
        if isinstance(ev_bd, dict):
            demonstrated = list(ev_bd.get("demonstrated") or [])
            mentioned = list(ev_bd.get("mentionedWithoutExplanation") or [])
            missing = list(ev_bd.get("missing") or [])
            unrelated = list(ev_bd.get("unrelated") or [])
            unverified = list(ev_bd.get("unverified") or [])

            if is_non_proposal or is_unrelated:
                target_bucket = unverified if doc_genre == "keyword_collection" else unrelated
                prefix = (
                    "Keyword / unelaborated mention"
                    if doc_genre == "keyword_collection"
                    else "Academic / non-proposal content"
                    if is_non_proposal
                    else "Off-target for assigned problem"
                )
                for item in demonstrated:
                    labeled = item if item.startswith(prefix) else f"{prefix}: {item}"
                    target_bucket.append(labeled)
                demonstrated = []
                if doc_genre == "keyword_collection":
                    target_bucket.extend(mentioned)
                    mentioned = []
                else:
                    # Keep academic/generic mentions visible under unrelated while avoiding misleading partial credit
                    for cov in cov_list:
                        if cov.get("status") == "GENERIC_THEORY_ONLY":
                            unrelated.append(f"{cov.get('requirementId')}: {str(cov.get('description') or '')[:100]}")
                        elif cov.get("status") == "UNSUPPORTED_CLAIM":
                            unverified.append(f"{cov.get('requirementId')}: {str(cov.get('description') or '')[:100]}")
            elif cov_list:
                # Re-sync individual requirement verdict downgrades within valid proposals
                status_by_id = {str(r.get("requirementId")): r for r in cov_list if r.get("requirementId")}
                kept_demo: List[str] = []
                for item in demonstrated:
                    rid = item.split(":", 1)[0].split(" ", 1)[0].strip()
                    cov = status_by_id.get(rid)
                    if cov and cov.get("status") != "FULLY_ADDRESSED":
                        desc = str(cov.get("description") or "")[:100]
                        st = cov.get("status")
                        if st == "PARTIALLY_ADDRESSED":
                            mentioned.append(f"{rid} (Partial): {desc}")
                        elif st == "GENERIC_THEORY_ONLY":
                            unrelated.append(f"{rid} (Academic/Generic Theory Only): {desc}")
                        elif st == "UNSUPPORTED_CLAIM":
                            unverified.append(f"{rid} (Keyword/Unsupported Claim): {desc}")
                        elif st == "NOT_ADDRESSED":
                            missing.append(f"{rid}: {desc}")
                    else:
                        kept_demo.append(item)
                demonstrated = kept_demo

            ev_bd["demonstrated"] = list(dict.fromkeys(demonstrated))[:12]
            ev_bd["mentionedWithoutExplanation"] = list(dict.fromkeys(mentioned))[:12]
            ev_bd["missing"] = list(dict.fromkeys(missing))[:12]
            ev_bd["unrelated"] = list(dict.fromkeys(unrelated))[:12]
            ev_bd["unverified"] = list(dict.fromkeys(unverified))[:12]


round1_multi_agent_evaluator = Round1MultiAgentEvaluator()
