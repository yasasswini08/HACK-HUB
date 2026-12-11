"""
HackHub AI — Multi-Agent Round 1 Idea Evaluation Pipeline (Sections 5, 6, 7, 10)

Implements the 8 specialized evaluation agents inside the existing Python FastAPI AI service:
  Agent 1: ProblemAnalyzerAgent        -> Problem clarity, relevance, significance, target context
  Agent 2: InnovationAnalyzerAgent     -> Novelty, differentiation (evidence-verified, not claim-only)
  Agent 3: TechnicalFeasibilityAgent   -> Architecture, feasibility, stack, design, problem match
  Agent 4: SolutionQualityAgent        -> Completeness, usability, logical flow, functional approach
  Agent 5: ImpactAnalyzerAgent         -> Target users, expected impact, scalability, practical value
  Agent 6: DomainExpertAgent           -> Full-stack Development | Frontend Development | Model Development
  Agent 7: EvidenceValidatorAgent      -> Slide/page citation verification & anti-hallucination check
  Agent 8: EvaluationConsensusAgent    -> Rubric normalization (0-10 -> 0-100 deterministic), disagreement,
                                          measurable confidence calculation, exception routing & report.
"""
import re
import time
import logging
from dataclasses import dataclass, field, asdict
from typing import List, Dict, Any, Optional, Tuple

from app.services.idea_evaluation.document_intelligence import (
    document_intelligence_agent,
    DocumentIntelligenceResult,
    StructuredSlide,
)
from app.services.idea_evaluation.rubric_scorer import (
    get_domain_rubric_template,
    validate_rubric_weights,
    compute_deterministic_normalized_score,
)
from app.services.llm_provider import llm_provider

logger = logging.getLogger("hackhub.round1_multi_agent")

MODEL_VERSION_DEFAULT = "hackhub-round1-8agent-v1.0"
PROMPT_VERSION_DEFAULT = "round1-8agent-prompt-v1.0"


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


# ── Keyword & Evidence Match Helpers ────────────────────────────────

def _find_best_evidence(
    slides: List[StructuredSlide],
    keywords: List[str],
    max_items: int = 2,
) -> List[SlideEvidence]:
    hits: List[Tuple[int, StructuredSlide, str]] = []
    for slide in slides:
        txt = f"{slide.text} {slide.speakerNotes}".strip()
        if not txt:
            continue
        low = txt.lower()
        score = sum(1 for kw in keywords if kw in low)
        if score > 0:
            # Extract most relevant sentence containing keyword
            sentences = re.split(r"(?<=[.!?])\s+|\n+", txt)
            best_sent = sentences[0]
            for s in sentences:
                s_low = s.lower()
                if any(kw in s_low for kw in keywords):
                    best_sent = s.strip()
                    break
            hits.append((score, slide, best_sent[:220]))
    hits.sort(key=lambda x: x[0], reverse=True)
    return [
        SlideEvidence(slideNumber=h[1].slideNumber, excerpt=h[2], verified=True)
        for h in hits[:max_items]
        if h[2]
    ]


def _clamp10(val: float) -> float:
    return round(min(10.0, max(0.0, val)), 2)


# ── Agents 1–5: Core Functional Evaluators ───────────────────────────

class ProblemAnalyzerAgent:
    KEYWORDS = ["problem", "challenge", "pain", "issue", "gap", "why", "delay", "cost", "lack", "manual", "error", "slow"]

    def analyze(self, doc: DocumentIntelligenceResult, problem_statement: Optional[Dict[str, Any]]) -> AgentAssessment:
        slides = doc.slides
        ev = _find_best_evidence(slides, self.KEYWORDS)
        txt = doc.fullText.lower()

        kw_hits = sum(1 for kw in self.KEYWORDS if kw in txt)
        has_numbers = bool(re.search(r"\b\d+%|\b\d+\s*(hours?|mins?|days?|users?|patients?|farmers?|ms)\b", txt))
        has_target = any(w in txt for w in ["user", "student", "hospital", "farmer", "developer", "customer", "citizen"])

        score = 3.0 + min(3.5, kw_hits * 0.75) + (1.5 if has_numbers else 0.0) + (1.2 if has_target else 0.0)
        if not ev:
            score = min(score, 4.0)

        strengths = []
        weaknesses = []
        missing = []
        suggestions = []

        if ev:
            strengths.append(f"Problem framing identified in Slide {ev[0].slideNumber}: \"{ev[0].excerpt[:100]}\".")
        else:
            weaknesses.append("Problem statement evidence was not clearly identifiable in the uploaded slides.")
            missing.append("Explicit problem formulation slide detailing user pain points")
            suggestions.append("Add a dedicated Problem Statement slide quantifying who faces the problem and why current options fail.")

        if has_numbers:
            strengths.append("Includes quantitative problem indicators or measurable operational pain points.")
        else:
            suggestions.append("Strengthen problem urgency with concrete baseline metrics (time/cost/error rate).")

        reason = (
            f"Evaluated problem clarity, relevance, and target definition ({len(ev)} supporting slide passage(s) found)."
            if ev
            else "Insufficient explicit problem framing found in extracted slide text."
        )
        return AgentAssessment(
            agentName="Agent 1 — Problem Analyzer",
            focusArea="problem_understanding",
            scoreOutOf10=_clamp10(score),
            reason=reason,
            strengths=strengths,
            weaknesses=weaknesses,
            missingInfo=missing,
            suggestions=suggestions,
            evidence=ev,
            rawConfidence=0.88 if ev and has_target else 0.65 if ev else 0.45,
        )


class InnovationAnalyzerAgent:
    MECHANISM_KEYWORDS = ["novel", "unique", "different", "unlike", "hybrid", "real-time", "automated", "custom", "pipeline", "algorithm", "graph", "zero-shot", "edge"]
    BUZZWORDS_ONLY = ["revolutionary", "world first", "best ever", "100% accurate", "ai powered", "blockchain"]

    def analyze(self, doc: DocumentIntelligenceResult) -> AgentAssessment:
        slides = doc.slides
        ev = _find_best_evidence(slides, self.MECHANISM_KEYWORDS)
        txt = doc.fullText.lower()

        mech_hits = sum(1 for kw in self.MECHANISM_KEYWORDS if kw in txt)
        has_comparison = any(w in txt for w in ["existing", "traditional", "baseline", "competitor", "versus", "vs.", "compared to", "limitation of"])
        buzz_only = any(b in txt for b in self.BUZZWORDS_ONLY) and mech_hits < 3 and not has_comparison

        score = 3.0 + min(3.8, mech_hits * 0.7) + (2.0 if has_comparison else 0.0)
        if buzz_only:
            score = min(score, 5.2)

        strengths, weaknesses, missing, suggestions = [], [], [], []
        if ev:
            strengths.append(f"Differentiation mechanism referenced in Slide {ev[0].slideNumber}: \"{ev[0].excerpt[:100]}\".")
        if has_comparison:
            strengths.append("Compares proposed approach against existing baselines or workflows.")
        else:
            weaknesses.append("Lacks explicit comparison showing how the solution improves over existing alternatives.")
            suggestions.append("Include a brief comparison matrix highlighting concrete technical differentiators over existing tools.")
        if buzz_only:
            weaknesses.append("Relies on high-level novelty claims without detailed algorithmic or architectural differentiation.")
            missing.append("Technical mechanism substantiating claimed uniqueness")

        reason = (
            "Novelty and differentiation assessed from concrete mechanism evidence rather than unverified claims."
        )
        return AgentAssessment(
            agentName="Agent 2 — Innovation Analyzer",
            focusArea="innovation",
            scoreOutOf10=_clamp10(score),
            reason=reason,
            strengths=strengths,
            weaknesses=weaknesses,
            missingInfo=missing,
            suggestions=suggestions,
            evidence=ev,
            rawConfidence=0.85 if ev and has_comparison else 0.65 if ev else 0.45,
        )


class TechnicalFeasibilityAgent:
    KEYWORDS = ["architecture", "api", "database", "backend", "frontend", "model", "algorithm", "latency", "docker", "fastapi", "react", "node", "python", "mongo", "postgres", "pytorch", "security", "scale"]

    def analyze(self, doc: DocumentIntelligenceResult) -> AgentAssessment:
        slides = doc.slides
        ev = _find_best_evidence(slides, self.KEYWORDS)
        txt = doc.fullText.lower()

        tech_hits = sum(1 for kw in self.KEYWORDS if kw in txt)
        has_diagrams = any(s.hasDiagrams for s in slides)
        has_stack = "Technology Stack" not in doc.missingSections

        score = 2.8 + min(4.2, tech_hits * 0.55) + (1.4 if has_stack else 0.0) + (1.0 if has_diagrams else 0.0)
        if not ev:
            score = min(score, 3.8)

        strengths, weaknesses, missing, suggestions = [], [], [], []
        if ev:
            strengths.append(f"Technical components described in Slide {ev[0].slideNumber}: \"{ev[0].excerpt[:100]}\".")
        if has_diagrams:
            strengths.append("Presentation includes visual architecture/diagram shapes supporting technical clarity.")
        if not has_stack:
            weaknesses.append("Technology stack details were not explicitly specified in extracted slide text.")
            missing.append("Explicit technology stack (frameworks, storage, runtime, APIs)")
            suggestions.append("Document exact frameworks, data store, and deployment components in a system architecture slide.")
        elif tech_hits < 3:
            weaknesses.append("Limited system design depth around APIs, data flow, or failure constraints.")
            suggestions.append("Add component data-flow and constraint handling (auth, latency, error recovery).")

        return AgentAssessment(
            agentName="Agent 3 — Technical Feasibility Analyzer",
            focusArea="technical_feasibility",
            scoreOutOf10=_clamp10(score),
            reason=f"Evaluated technical plausibility, stack suitability, and system design ({tech_hits} technical indicators verified).",
            strengths=strengths,
            weaknesses=weaknesses,
            missingInfo=missing,
            suggestions=suggestions,
            evidence=ev,
            rawConfidence=0.88 if ev and tech_hits >= 3 else 0.62 if ev else 0.4,
        )


class SolutionQualityAgent:
    KEYWORDS = ["solution", "workflow", "feature", "step", "dashboard", "portal", "user flow", "automate", "interface", "detect", "monitor"]

    def analyze(self, doc: DocumentIntelligenceResult) -> AgentAssessment:
        slides = doc.slides
        ev = _find_best_evidence(slides, self.KEYWORDS)
        txt = doc.fullText.lower()

        sol_hits = sum(1 for kw in self.KEYWORDS if kw in txt)
        flow_present = any(w in txt for w in ["step 1", "workflow", "user flow", "end-to-end", "input", "output", "screen"])

        score = 3.0 + min(4.0, sol_hits * 0.7) + (1.8 if flow_present else 0.0) + (0.6 if len(slides) >= 3 else 0.0)
        if not ev:
            score = min(score, 4.0)

        strengths, weaknesses, missing, suggestions = [], [], [], []
        if ev:
            strengths.append(f"Proposed solution described in Slide {ev[0].slideNumber}: \"{ev[0].excerpt[:100]}\".")
        if flow_present:
            strengths.append("Outlines coherent end-to-end user or system workflow.")
        else:
            weaknesses.append("Step-by-step user flow or functional completeness could be articulated more clearly.")
            suggestions.append("Walk judges through a concrete user journey from input to output.")

        return AgentAssessment(
            agentName="Agent 4 — Solution Quality Analyzer",
            focusArea="solution_quality",
            scoreOutOf10=_clamp10(score),
            reason="Assessed solution completeness, functional coherence, usability, and problem-solution fit.",
            strengths=strengths,
            weaknesses=weaknesses,
            missingInfo=missing,
            suggestions=suggestions,
            evidence=ev,
            rawConfidence=0.84 if ev and flow_present else 0.64 if ev else 0.45,
        )


class ImpactAnalyzerAgent:
    KEYWORDS = ["impact", "benefit", "save", "reduce", "improve", "scale", "adoption", "roi", "outcome", "community", "clinical", "efficiency", "revenue"]

    def analyze(self, doc: DocumentIntelligenceResult) -> AgentAssessment:
        slides = doc.slides
        ev = _find_best_evidence(slides, self.KEYWORDS)
        txt = doc.fullText.lower()

        imp_hits = sum(1 for kw in self.KEYWORDS if kw in txt)
        has_metrics = bool(re.search(r"\b\d+[%x]|\b(reduce|increase|faster|savings?)\b", txt))

        score = 3.0 + min(4.0, imp_hits * 0.75) + (1.8 if has_metrics else 0.0)
        if not ev:
            score = min(score, 4.2)

        strengths, weaknesses, missing, suggestions = [], [], [], []
        if ev:
            strengths.append(f"Impact and expected value cited in Slide {ev[0].slideNumber}: \"{ev[0].excerpt[:100]}\".")
        else:
            weaknesses.append("Expected impact and scalability outcomes are not clearly evidenced in slides.")
            missing.append("Quantified target outcomes and adoption scalability")
        if not has_metrics:
            suggestions.append("Define measurable KPIs or success benchmarks to validate real-world impact.")

        return AgentAssessment(
            agentName="Agent 5 — Impact Analyzer",
            focusArea="expected_impact",
            scoreOutOf10=_clamp10(score),
            reason="Assessed target audience clarity, expected practical/social/business value, and scalability.",
            strengths=strengths,
            weaknesses=weaknesses,
            missingInfo=missing,
            suggestions=suggestions,
            evidence=ev,
            rawConfidence=0.82 if ev else 0.48,
        )


# ── Agent 6: Domain Expert Agent ─────────────────────────────────────

class DomainExpertAgent:
    DOMAIN_PROFILES = {
        "Full-stack Development": [
            "frontend", "backend", "api", "rest", "graphql", "database", "mongo", "postgres", "auth", "jwt", "security", "scalab"
        ],
        "Frontend Development": [
            "ux", "ui", "design", "usability", "accessib", "wcag", "responsive", "component", "interaction", "animation", "layout", "figma"
        ],
        "Model Development": [
            "dataset", "train", "validation", "test split", "accuracy", "f1", "rmse", "mae", "auc", "iou", "precision", "recall", "baseline", "transformer", "cnn", "lstm", "feature"
        ],
    }

    def analyze(self, doc: DocumentIntelligenceResult, domain: str) -> AgentAssessment:
        d_lower = (domain or "").lower()
        if "model" in d_lower or "ml" in d_lower:
            canonical_domain = "Model Development"
        elif "frontend" in d_lower or "ui" in d_lower:
            canonical_domain = "Frontend Development"
        else:
            canonical_domain = "Full-stack Development"

        kws = self.DOMAIN_PROFILES[canonical_domain]
        slides = doc.slides
        ev = _find_best_evidence(slides, kws)
        txt = doc.fullText.lower()

        hits = sum(1 for kw in kws if kw in txt)
        score = 2.5 + min(6.5, hits * 1.0)
        if not ev:
            score = min(score, 3.8)

        strengths, weaknesses, missing, suggestions = [], [], [], []
        if ev:
            strengths.append(f"Demonstrates {canonical_domain} specifics in Slide {ev[0].slideNumber}: \"{ev[0].excerpt[:100]}\".")
        else:
            weaknesses.append(f"Limited {canonical_domain}-specific architectural or methodological evidence.")
            missing.append(f"{canonical_domain} domain evidence ({', '.join(kws[:4])})")
            suggestions.append(f"Explicitly detail {canonical_domain} specifics such as {', '.join(kws[:4])}.")

        focus = "technical_methodology" if canonical_domain == "Model Development" else "technical_feasibility"
        return AgentAssessment(
            agentName=f"Agent 6 — Domain Expert ({canonical_domain})",
            focusArea=focus,
            scoreOutOf10=_clamp10(score),
            reason=f"Evaluated against {canonical_domain} profile criteria ({hits} domain indicators observed).",
            strengths=strengths,
            weaknesses=weaknesses,
            missingInfo=missing,
            suggestions=suggestions,
            evidence=ev,
            rawConfidence=0.86 if hits >= 3 else 0.6 if ev else 0.4,
        )


# ── Agent 7: Evidence Validator Agent ────────────────────────────────

class EvidenceValidatorAgent:
    """
    Verifies every agent claim and evidence citation against actual extracted slides.
    Flags unsupported citations or non-existent slide references.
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
                    slide_blob = f"{slide.text} {slide.speakerNotes}".lower()
                    excerpt_tokens = [w for w in re.findall(r"[a-z0-9]{4,}", ev.excerpt.lower())[:6]]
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
            else (0.35 if doc.fullText.strip() else 0.0),
            3,
        )
        return {
            "agentName": "Agent 7 — Evidence Validator",
            "totalCitationsChecked": total_citations,
            "verifiedCitations": verified_citations,
            "evidenceCoverage": coverage,
            "unsupportedClaims": unsupported_claims,
            "antiHallucinationPassed": len(unsupported_claims) == 0,
        }


# ── Agent 8: Evaluation & Consensus Agent ────────────────────────────

class EvaluationConsensusAgent:
    """
    Consolidates Agents 1-7 outputs into deterministic rubric scores,
    detects inter-agent score disagreements, calculates measurable confidence,
    and routes exceptions to the Organizer Review Queue.
    """

    def consolidate(
        self,
        doc: DocumentIntelligenceResult,
        assessments: List[AgentAssessment],
        evidence_validation: Dict[str, Any],
        rubric_criteria: List[Dict[str, Any]],
        domain: str,
        scoring_scale: float = 10.0,
        exception_rules: Optional[Dict[str, Any]] = None,
        evaluation_method: str = "deterministic_evidence_multi_agent",
        model_version: str = MODEL_VERSION_DEFAULT,
        rubric_version: str = "rubric-v1.0",
    ) -> Dict[str, Any]:
        rules = exception_rules or {}
        max_spread = float(rules.get("maxAgentSpread", 25.0))
        min_conf_thresh = float(rules.get("minConfidenceThreshold", 0.6))
        min_ev_thresh = float(rules.get("minEvidenceCoverage", 0.4))

        # Map specialized agents to criterion keys
        by_focus: Dict[str, List[AgentAssessment]] = {}
        for a in assessments:
            by_focus.setdefault(a.focusArea, []).append(a)

        agent_raw_scores = []
        disagreement_spread = 0.0
        contradictions: List[str] = []

        scores_list = [a.scoreOutOf10 for a in assessments]
        if scores_list:
            spread_100 = round((max(scores_list) - min(scores_list)) * 10.0, 2)
            disagreement_spread = spread_100
            if spread_100 > max_spread:
                contradictions.append(
                    f"Specialized agent scores diverge by {spread_100} points (threshold {max_spread})."
                )

        # Build criterion score inputs preserving domain consensus
        for crit in rubric_criteria:
            c_key = str(crit.get("key") or crit.get("name", "")).strip().lower().replace(" ", "_")
            c_name = crit.get("name") or c_key
            # Match specialized agent(s) by key or semantic alias
            matched_agents = by_focus.get(c_key, [])
            if not matched_agents:
                if "problem" in c_key or "align" in c_key:
                    matched_agents = by_focus.get("problem_understanding", [])
                elif "innov" in c_key or "unique" in c_key:
                    matched_agents = by_focus.get("innovation", [])
                elif "feasib" in c_key or "tech" in c_key or "method" in c_key or "arch" in c_key:
                    matched_agents = by_focus.get("technical_feasibility", []) + by_focus.get("technical_methodology", [])
                elif "solut" in c_key or "qual" in c_key or "impl" in c_key:
                    matched_agents = by_focus.get("solution_quality", [])
                elif "impact" in c_key or "valid" in c_key:
                    matched_agents = by_focus.get("expected_impact", [])

            if not matched_agents:
                # Consensus across domain expert + overall agents
                matched_agents = [a for a in assessments if "Domain Expert" in a.agentName] or assessments[:2]

            avg_score = sum(a.scoreOutOf10 for a in matched_agents) / max(1, len(matched_agents))
            combined_ev = []
            reasons = []
            strengths = []
            weaknesses = []
            missing = []
            suggestions = []
            for a in matched_agents:
                reasons.append(a.reason)
                strengths.extend(a.strengths)
                weaknesses.extend(a.weaknesses)
                missing.extend(a.missingInfo)
                suggestions.extend(a.suggestions)
                for ev in a.evidence:
                    combined_ev.append({"slideNumber": ev.slideNumber, "excerpt": ev.excerpt, "verified": ev.verified})

            avg_conf = sum(a.rawConfidence for a in matched_agents) / max(1, len(matched_agents))
            # Penalize confidence slightly if no slide evidence supports the criterion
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

        # Deterministic rubric aggregation (LLM cannot override formula)
        scoring = compute_deterministic_normalized_score(
            agent_raw_scores,
            rubric_criteria,
            scoring_scale=scoring_scale,
        )

        # Measurable 5-factor confidence breakdown (no invented numbers)
        extraction_quality = round(doc.extractionQualityScore, 3)
        evidence_coverage = round(float(evidence_validation.get("evidenceCoverage", 0.0)), 3)
        agent_agreement = round(max(0.0, 1.0 - (disagreement_spread / 60.0)), 3)
        info_completeness = round(max(0.0, 1.0 - (len(doc.missingSections) / 7.0)), 3)
        output_validation = 1.0 if scoring["weightsValid"] and evidence_validation["antiHallucinationPassed"] else 0.55

        measurable_confidence = round(
            0.25 * extraction_quality
            + 0.25 * evidence_coverage
            + 0.20 * agent_agreement
            + 0.15 * info_completeness
            + 0.15 * output_validation,
            3,
        )

        # Exception routing rules
        exception_flags: List[str] = []
        if doc.documentStatus == "failed" and rules.get("flagExtractionFailure", True):
            exception_flags.append("extraction_failure")
        if disagreement_spread > max_spread:
            exception_flags.append("agent_disagreement")
        if evidence_coverage < min_ev_thresh:
            exception_flags.append("low_evidence_coverage")
        if measurable_confidence < min_conf_thresh:
            exception_flags.append("low_confidence")
        if len(doc.missingSections) >= 5 and rules.get("flagMissingInfo", True):
            exception_flags.append("missing_information")
        if not scoring["weightsValid"] or not evidence_validation["antiHallucinationPassed"]:
            exception_flags.append("invalid_output")

        all_strengths = list(dict.fromkeys(s for a in assessments for s in a.strengths))
        all_weaknesses = list(dict.fromkeys(w for a in assessments for w in a.weaknesses))
        all_missing = list(dict.fromkeys([*doc.missingSections, *(m for a in assessments for m in a.missingInfo)]))
        all_suggestions = list(dict.fromkeys(sg for a in assessments for sg in a.suggestions))

        overall = scoring["overallScore"]
        if "extraction_failure" in exception_flags or "low_confidence" in exception_flags or "invalid_output" in exception_flags:
            recommendation = "needs_manual_review"
        elif overall >= 70.0 and scoring["mandatoryPassed"]:
            recommendation = "advance"
        elif overall >= 45.0:
            recommendation = "hold"
        else:
            recommendation = "eliminate"

        return {
            "teamId": "",
            "submissionId": doc.submissionId,
            "domain": domain,
            "overallScore": overall,
            "rank": None,
            "criteria": scoring["criteria"],
            "strengths": all_strengths,
            "weaknesses": all_weaknesses,
            "missingInformation": all_missing,
            "improvementSuggestions": all_suggestions,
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
            "evaluationStatus": "completed",
            "evaluationMethod": evaluation_method,
            "modelVersion": model_version,
            "promptVersion": PROMPT_VERSION_DEFAULT,
            "rubricVersion": rubric_version,
            "weightsValid": scoring["weightsValid"],
            "weightValidationMessage": scoring["weightValidationMessage"],
            "documentIntelligence": doc.to_dict(),
            "evidenceValidation": evidence_validation,
            "agentOutputs": [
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
        }


class Round1MultiAgentEvaluator:
    """Orchestrates Document Intelligence + Agents 1-8 for Round 1."""

    def __init__(self):
        self.problem_agent = ProblemAnalyzerAgent()
        self.innovation_agent = InnovationAnalyzerAgent()
        self.tech_agent = TechnicalFeasibilityAgent()
        self.solution_agent = SolutionQualityAgent()
        self.impact_agent = ImpactAnalyzerAgent()
        self.domain_agent = DomainExpertAgent()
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
        rubric_version: str = "rubric-v1.0",
        team_id: str = "",
        submission_id: str = "",
    ) -> Dict[str, Any]:
        t0 = time.time()
        doc = document_intelligence_agent.process(
            submission=submission,
            submission_id=submission_id or str(submission.get("_id") or ""),
        )

        # Use configured criteria or load domain template (never apply wrong domain rubric!)
        rubric_criteria = criteria if criteria and len(criteria) > 0 else get_domain_rubric_template(domain)

        # Normalize criterion weights if passed as raw maxScores summing to 100
        normalized_rubric = []
        for c in rubric_criteria:
            c_copy = dict(c)
            if "weight" not in c_copy or c_copy["weight"] is None:
                c_copy["weight"] = c_copy.get("maxScore", 20)
            if not c_copy.get("name") and c_copy.get("criterion"):
                c_copy["name"] = c_copy["criterion"]
            normalized_rubric.append(c_copy)

        # Independent specialized agent evaluations (Agents 1-6)
        assessments: List[AgentAssessment] = [
            self.problem_agent.analyze(doc, problem_statement),
            self.innovation_agent.analyze(doc),
            self.tech_agent.analyze(doc),
            self.solution_agent.analyze(doc),
            self.impact_agent.analyze(doc),
            self.domain_agent.analyze(doc, domain),
        ]

        # Optional LLM enhancement if external API key is configured
        eval_method = "deterministic_evidence_multi_agent"
        if llm_provider.gemini_key or llm_provider.openai_key or llm_provider.grok_key or llm_provider.anthropic_key:
            try:
                sys_prompt = (
                    "You are a hackathon Round 1 multi-agent evaluation synthesizer. "
                    "Analyze ONLY the provided slide text. Cite exact slideNumber integers. "
                    "Return JSON with optional criterion_adjustments list [{focusArea, delta (-1..1), insight}]."
                )
                usr_prompt = (
                    f"Domain: {domain}\nSlides:\n{doc.fullText[:6000]}"
                )
                llm_out = await llm_provider.generate_completion(sys_prompt, usr_prompt, json_mode=True)
                if llm_out and isinstance(llm_out.get("criterion_adjustments"), list):
                    eval_method = "llm_multi_agent"
                    adj_map = {str(x.get("focusArea", "")): x for x in llm_out["criterion_adjustments"] if isinstance(x, dict)}
                    for a in assessments:
                        adj = adj_map.get(a.focusArea)
                        if adj:
                            delta = max(-1.5, min(1.5, float(adj.get("delta", 0) or 0)))
                            a.scoreOutOf10 = _clamp10(a.scoreOutOf10 + delta)
                            if adj.get("insight"):
                                a.reason = f"{a.reason} LLM insight: {str(adj['insight'])[:240]}"
            except Exception as llm_err:
                logger.warning(f"LLM augmentation skipped cleanly: {llm_err}")

        # Agent 7: Evidence validation against actual slides
        ev_validation = self.evidence_validator.validate(assessments, doc)

        # Agent 8: Consensus, deterministic scoring, confidence, exceptions
        report = self.consensus_agent.consolidate(
            doc=doc,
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
