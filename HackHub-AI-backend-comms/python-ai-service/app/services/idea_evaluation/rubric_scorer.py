"""
HackHub AI — Deterministic Rubric Scoring Engine for Idea Evaluation

Calculates final scores from LLM-recommended criterion scores
using validated rubric weights. The LLM recommends scores with
explanations; this engine validates, clamps, and aggregates them.

Design principles:
  - LLM cannot independently invent the final score
  - All scores are range-validated against criterion bounds
  - Weights must sum to 100 (within tolerance)
  - Scoring version is recorded for auditability
  - Missing/failed criteria produce explicit uncertainty markers
"""
import logging
from typing import List, Dict, Any, Optional, Tuple
from dataclasses import dataclass, field

logger = logging.getLogger(__name__)

RUBRIC_VERSION = "idea-eval-v1.0"


@dataclass
class CriterionDefinition:
    """Definition of a single rubric criterion."""
    key: str
    name: str
    max_marks: float
    weight: float  # percentage weight in total score
    description: str = ""
    scoring_anchors: Dict[str, str] = field(default_factory=dict)


@dataclass
class CriterionScore:
    """Validated score for a single criterion."""
    key: str
    name: str
    max_marks: float
    recommended_marks: float
    evidence: List[str] = field(default_factory=list)
    strengths: List[str] = field(default_factory=list)
    weaknesses: List[str] = field(default_factory=list)
    missing_info: List[str] = field(default_factory=list)
    explanation: str = ""
    confidence: float = 0.0
    deduction_reasons: List[str] = field(default_factory=list)
    improvement_suggestions: List[str] = field(default_factory=list)
    # Validation
    was_clamped: bool = False
    original_llm_score: Optional[float] = None


@dataclass
class ScoringResult:
    """Complete rubric scoring output."""
    total_score: float = 0.0
    max_possible: float = 100.0
    percentage: float = 0.0
    criterion_scores: List[CriterionScore] = field(default_factory=list)
    rubric_version: str = RUBRIC_VERSION
    scoring_valid: bool = True
    validation_errors: List[str] = field(default_factory=list)
    validation_warnings: List[str] = field(default_factory=list)
    overall_confidence: float = 0.0
    uncertainty_flags: List[str] = field(default_factory=list)


# ── Default Idea Evaluation Rubric ──────────────────────
# Used when no official hackathon rubric is configured.
# Total: exactly 100 marks.

DEFAULT_IDEA_RUBRIC: List[CriterionDefinition] = [
    CriterionDefinition(
        key="problem_solution_alignment",
        name="Problem–Solution Alignment",
        max_marks=25.0,
        weight=25.0,
        description="Does the proposed solution address the assigned problem? Coverage of core requirements, relevance to target users.",
        scoring_anchors={
            "20-25": "Solution directly addresses the core problem with comprehensive requirement coverage and clear target user alignment",
            "13-19": "Solution addresses most requirements but has notable gaps or partial alignment",
            "7-12": "Solution only partially addresses the problem; major requirements are missing or superficially covered",
            "0-6": "Solution does not meaningfully address the assigned problem or misunderstands the core requirements",
        },
    ),
    CriterionDefinition(
        key="technical_feasibility",
        name="Technical Feasibility & Soundness",
        max_marks=20.0,
        weight=20.0,
        description="Technical correctness, algorithm suitability, data availability, component compatibility.",
        scoring_anchors={
            "16-20": "Technically sound methodology with appropriate algorithms, credible data strategy, and realistic architecture",
            "10-15": "Mostly sound approach with some unverified technical assumptions",
            "5-9": "Significant technical concerns: inappropriate algorithms, unclear data availability, or unproven claims",
            "0-4": "Technically implausible or contradictory approach",
        },
    ),
    CriterionDefinition(
        key="innovation_differentiation",
        name="Innovation & Differentiation",
        max_marks=20.0,
        weight=20.0,
        description="Genuine novelty, meaningful improvement over existing approaches, technical differentiation.",
        scoring_anchors={
            "16-20": "Genuinely novel approach or meaningful new combination with clear advantages over existing solutions",
            "10-15": "Some differentiation through useful adaptation or context-specific improvement",
            "5-9": "Mostly standard approach with minimal differentiation",
            "0-4": "No discernible innovation; generic or purely derivative approach",
        },
    ),
    CriterionDefinition(
        key="implementation_feasibility",
        name="Implementation Feasibility",
        max_marks=20.0,
        weight=20.0,
        description="Can the team realistically build this? Scope, roadmap, resources, dependencies, risks.",
        scoring_anchors={
            "16-20": "Realistic scope with clear implementation roadmap, identified dependencies, and risk mitigation",
            "10-15": "Mostly feasible but with some ambitious assumptions or unaddressed risks",
            "5-9": "Scope is overly ambitious or the implementation plan is vague",
            "0-4": "Unrealistic scope or no credible implementation plan",
        },
    ),
    CriterionDefinition(
        key="validation_impact",
        name="Validation, Impact & Evaluation Plan",
        max_marks=15.0,
        weight=15.0,
        description="Success metrics, validation methodology, expected impact, failure case consideration.",
        scoring_anchors={
            "12-15": "Clear validation methodology with defined metrics, realistic impact assessment, and failure considerations",
            "7-11": "Some validation planning but metrics are vague or impact claims are unsupported",
            "3-6": "Minimal validation plan with no clear success criteria",
            "0-2": "No validation or impact assessment provided",
        },
    ),
]


class RubricScorer:
    """
    Deterministic rubric scoring engine.
    Validates LLM-recommended scores and computes the final result.
    """

    def __init__(self, rubric: Optional[List[CriterionDefinition]] = None):
        self.rubric = rubric or DEFAULT_IDEA_RUBRIC
        self._validate_rubric()

    def _validate_rubric(self):
        """Validate rubric configuration at init time."""
        total_weight = sum(c.weight for c in self.rubric)
        total_marks = sum(c.max_marks for c in self.rubric)

        if abs(total_weight - 100.0) > 1.0:
            logger.warning(
                f"Rubric weights sum to {total_weight}, not 100. "
                f"Scores will be normalized."
            )
        if abs(total_marks - 100.0) > 1.0:
            logger.warning(
                f"Rubric max marks sum to {total_marks}, not 100."
            )

        keys = [c.key for c in self.rubric]
        if len(keys) != len(set(keys)):
            raise ValueError("Duplicate criterion keys in rubric")

    @classmethod
    def from_official_rubric(
        cls, criteria: List[Dict[str, Any]]
    ) -> "RubricScorer":
        """
        Create a scorer from an official hackathon rubric.
        Maps the official criteria to CriterionDefinition objects.
        """
        if not criteria:
            return cls()  # Fall back to default

        definitions = []
        for c in criteria:
            max_score = float(c.get("maxScore", c.get("max_marks", 20)))
            weight = float(c.get("weight", max_score))
            c_key = c.get("key") or (c.get("name", "criterion").lower().replace("-", "_").replace(" ", "_"))
            definitions.append(CriterionDefinition(
                key=c_key,
                name=c.get("name", "Criterion"),
                max_marks=max_score,
                weight=weight,
                description=c.get("description", ""),
            ))

        return cls(rubric=definitions)

    def _resolve_criterion(self, key: str, name: str = "") -> Optional[CriterionDefinition]:
        """Resolves an incoming score key/name to a configured CriterionDefinition."""
        norm_key = key.lower().replace("-", "_").replace(" ", "_").strip()
        norm_name = name.lower().replace("-", "_").replace(" ", "_").strip() if name else ""

        # 1. Exact or normalized key match
        for c in self.rubric:
            c_norm = c.key.lower().replace("-", "_").replace(" ", "_").strip()
            if c.key == key or c_norm == norm_key:
                return c

        # 2. Match by normalized name
        for c in self.rubric:
            c_name_norm = c.name.lower().replace("-", "_").replace(" ", "_").strip()
            if norm_name and c_name_norm == norm_name:
                return c
            if norm_key and c_name_norm == norm_key:
                return c

        # 3. Fuzzy alias match
        alias_map = {
            "alignment": ["problem_solution_alignment", "problem_alignment", "alignment"],
            "problem_solution_alignment": ["alignment", "problem_solution"],
            "feasibility": ["technical_feasibility", "technical_soundness", "feasibility"],
            "technical_feasibility": ["feasibility", "technical_soundness", "technical"],
            "innovation": ["innovation_differentiation", "novelty", "innovation"],
            "innovation_differentiation": ["innovation", "novelty", "differentiation"],
            "implementation": ["implementation_feasibility", "roadmap", "implementation"],
            "implementation_feasibility": ["implementation", "roadmap", "execution"],
            "roadmap": ["implementation_feasibility", "implementation"],
            "validation": ["validation_impact", "validation_and_impact", "validation", "impact"],
            "validation_impact": ["validation", "impact", "evaluation_plan"],
        }
        for c in self.rubric:
            c_norm = c.key.lower().replace("-", "_").replace(" ", "_").strip()
            aliases = alias_map.get(norm_key, []) + alias_map.get(norm_name, [])
            if c_norm in aliases:
                return c

        return None

    def score(
        self,
        llm_scores: List[Dict[str, Any]],
    ) -> ScoringResult:
        """
        Validate and compute final scores from LLM recommendations.

        Args:
            llm_scores: List of dicts with keys:
                - key: criterion key
                - recommended_marks: float
                - evidence, strengths, weaknesses, etc.
        """
        result = ScoringResult()
        rubric_map = {c.key: c for c in self.rubric}
        scored_keys = set()

        for llm_item in llm_scores:
            raw_key = llm_item.get("key", "")
            raw_name = llm_item.get("name", "")
            criterion = self._resolve_criterion(raw_key, raw_name)

            if not criterion:
                result.validation_warnings.append(
                    f"LLM returned score for unknown criterion '{raw_key}'. Ignored."
                )
                continue

            if criterion.key in scored_keys:
                # Duplicate score for same criterion — ignore secondary
                continue

            scored_keys.add(criterion.key)
            key = criterion.key

            raw_score = float(llm_item.get("recommended_marks", 0))
            clamped = False
            original = raw_score

            # Range validation
            if raw_score < 0:
                raw_score = 0
                clamped = True
                result.validation_warnings.append(
                    f"Criterion '{key}': negative score ({original}) clamped to 0"
                )
            if raw_score > criterion.max_marks:
                raw_score = criterion.max_marks
                clamped = True
                result.validation_warnings.append(
                    f"Criterion '{key}': score ({original}) exceeded max ({criterion.max_marks}), clamped"
                )

            # Round to 1 decimal
            raw_score = round(raw_score, 1)

            cs = CriterionScore(
                key=key,
                name=criterion.name,
                max_marks=criterion.max_marks,
                recommended_marks=raw_score,
                evidence=llm_item.get("evidence", []),
                strengths=llm_item.get("strengths", []),
                weaknesses=llm_item.get("weaknesses", []),
                missing_info=llm_item.get("missing_info", []),
                explanation=llm_item.get("explanation", ""),
                confidence=min(1.0, max(0.0, float(llm_item.get("confidence", 0.5)))),
                deduction_reasons=llm_item.get("deduction_reasons", []),
                improvement_suggestions=llm_item.get("improvement_suggestions", []),
                was_clamped=clamped,
                original_llm_score=original if clamped else None,
            )
            result.criterion_scores.append(cs)

        # Check for missing criteria
        for key, criterion in rubric_map.items():
            if key not in scored_keys:
                result.scoring_valid = False
                result.validation_warnings.append(
                    f"Missing score for required criterion '{criterion.name}'"
                )
                result.uncertainty_flags.append(
                    f"Criterion '{criterion.name}' was not scored by the evaluator"
                )
                result.criterion_scores.append(CriterionScore(
                    key=key,
                    name=criterion.name,
                    max_marks=criterion.max_marks,
                    recommended_marks=0.0,
                    explanation="Criterion was not evaluated — marked for review",
                    confidence=0.0,
                    missing_info=["Evaluation not completed for this criterion"],
                ))

        # Compute totals
        result.total_score = round(
            sum(cs.recommended_marks for cs in result.criterion_scores), 1
        )
        result.max_possible = round(
            sum(cs.max_marks for cs in result.criterion_scores), 1
        )
        result.percentage = round(
            (result.total_score / result.max_possible * 100)
            if result.max_possible > 0 else 0.0,
            1
        )

        # Overall confidence (weighted average)
        total_weight = sum(
            rubric_map.get(cs.key, CriterionDefinition(key="", name="", max_marks=1, weight=1)).weight
            for cs in result.criterion_scores
        )
        if total_weight > 0:
            result.overall_confidence = round(
                sum(
                    cs.confidence * rubric_map.get(cs.key, CriterionDefinition(key="", name="", max_marks=1, weight=1)).weight
                    for cs in result.criterion_scores
                ) / total_weight,
                3
            )

        return result

    def get_rubric_info(self) -> Dict[str, Any]:
        """Return rubric metadata for auditing."""
        return {
            "version": RUBRIC_VERSION,
            "criteria_count": len(self.rubric),
            "total_marks": sum(c.max_marks for c in self.rubric),
            "criteria": [
                {
                    "key": c.key,
                    "name": c.name,
                    "max_marks": c.max_marks,
                    "weight": c.weight,
                    "scoring_anchors": c.scoring_anchors,
                }
                for c in self.rubric
            ],
        }


# ── Domain Rubric Templates (Section 6) ────────────────────────
# Each template uses weights totaling strictly 100% and a 0-10 scale
# normalized deterministically into 0-100 overall score.

DOMAIN_RUBRIC_TEMPLATES: Dict[str, List[Dict[str, Any]]] = {
    "Full-stack Development": [
        {
            "key": "problem_understanding",
            "name": "Problem Understanding",
            "weight": 20,
            "description": "Clarity, real-world significance, and target problem understanding.",
            "scoringGuidance": "Verify problem context, pain points, and target user clarity.",
        },
        {
            "key": "innovation",
            "name": "Innovation",
            "weight": 20,
            "description": "Novelty, creative approach, and differentiated value proposition.",
            "scoringGuidance": "Require concrete differentiating mechanisms, not mere novelty claims.",
        },
        {
            "key": "technical_feasibility",
            "name": "Technical Feasibility",
            "weight": 25,
            "description": "Frontend/backend architecture, API design, database schema, security & scalability.",
            "scoringGuidance": "Inspect system architecture, data model, API integration, and auth/scale plans.",
        },
        {
            "key": "solution_quality",
            "name": "Solution Quality",
            "weight": 20,
            "description": "Completeness of end-to-end solution, logical user flow, and usability.",
            "scoringGuidance": "Check functional completeness and alignment between problem and user workflow.",
        },
        {
            "key": "expected_impact",
            "name": "Expected Impact",
            "weight": 15,
            "description": "Target users, measurable outcome, practical utility, and scalability.",
            "scoringGuidance": "Verify target beneficiaries and realistic adoption/outcome metrics.",
        },
    ],
    "Frontend Development": [
        {
            "key": "problem_understanding",
            "name": "Problem Understanding",
            "weight": 20,
            "description": "Clarity of user friction, workflow pain points, and target user needs.",
            "scoringGuidance": "Check explicit UX problem framing and user journey bottlenecks.",
        },
        {
            "key": "innovation",
            "name": "Innovation",
            "weight": 25,
            "description": "Creative interaction patterns, UX differentiation, and thoughtful interface workflows.",
            "scoringGuidance": "Evaluate interaction novelty and usability differentiation.",
        },
        {
            "key": "technical_feasibility",
            "name": "Technical Feasibility",
            "weight": 15,
            "description": "Frontend state architecture, component design, performance, and API/data integration.",
            "scoringGuidance": "Inspect component modularity, state handling, responsiveness, and feasibility.",
        },
        {
            "key": "solution_quality",
            "name": "Solution Quality",
            "weight": 25,
            "description": "UI/UX rationale, usability, accessibility considerations, and interaction quality.",
            "scoringGuidance": "Check accessibility (WCAG/keyboard/contrast), ergonomics, and layout clarity.",
        },
        {
            "key": "expected_impact",
            "name": "Expected Impact",
            "weight": 15,
            "description": "Adoption potential, user workflow improvement, and practical value.",
            "scoringGuidance": "Check measurable UX efficiency or accessibility gains for users.",
        },
    ],
    "Model Development": [
        {
            "key": "problem_understanding",
            "name": "Problem Understanding",
            "weight": 15,
            "description": "Quantitative ML/AI problem formulation and real-world domain understanding.",
            "scoringGuidance": "Check crisp input/output formulation and domain context.",
        },
        {
            "key": "innovation",
            "name": "Innovation",
            "weight": 20,
            "description": "Novel modeling architecture, feature strategy, or algorithmic differentiation.",
            "scoringGuidance": "Verify architectural novelty beyond generic wrapper usage.",
        },
        {
            "key": "technical_feasibility",
            "name": "Technical Feasibility",
            "weight": 25,
            "description": "Data availability, compute constraints, inference latency, and technical plausibility.",
            "scoringGuidance": "Verify dataset source, scale, constraints, and deployment realism.",
        },
        {
            "key": "solution_quality",
            "name": "Solution Quality",
            "weight": 15,
            "description": "End-to-end pipeline usability, inference workflow, and failure-case handling.",
            "scoringGuidance": "Check practical integration of model predictions into a usable system.",
        },
        {
            "key": "expected_impact",
            "name": "Expected Impact",
            "weight": 10,
            "description": "Target impact, domain adoption potential, and practical benefit.",
            "scoringGuidance": "Check real-world utility of model accuracy/automation gains.",
        },
        {
            "key": "technical_methodology",
            "name": "Technical Methodology",
            "weight": 15,
            "description": "Data strategy, baseline selection, training methodology, metrics, and validation strategy.",
            "scoringGuidance": "Check train/val/test split hygiene, baseline comparisons, and domain metrics.",
        },
    ],
}


def get_domain_rubric_template(domain: str) -> List[Dict[str, Any]]:
    """Return a copy of the configured template for the domain (defaults to Full-stack Development)."""
    d_lower = (domain or "").strip().lower()
    if "model" in d_lower or "ml" in d_lower or "ai_ml" in d_lower:
        key = "Model Development"
    elif "frontend" in d_lower or "ui" in d_lower or "ux" in d_lower:
        key = "Frontend Development"
    else:
        key = "Full-stack Development"
    return [dict(c) for c in DOMAIN_RUBRIC_TEMPLATES[key]]


def validate_rubric_weights(criteria: List[Dict[str, Any]]) -> Tuple[bool, float, str]:
    """Validate that configured criterion weights strictly sum to 100%."""
    if not criteria:
        return False, 0.0, "At least one evaluation criterion is required."
    total_weight = round(sum(float(c.get("weight", c.get("maxScore", 0)) or 0) for c in criteria), 4)
    if abs(total_weight - 100.0) > 0.01:
        return (
            False,
            total_weight,
            f"Evaluation criterion weights must total 100% (currently {total_weight}%).",
        )
    return True, total_weight, "Valid rubric weights totaling 100%."


def compute_deterministic_normalized_score(
    criterion_raw_scores: List[Dict[str, Any]],
    rubric_criteria: List[Dict[str, Any]],
    scoring_scale: float = 10.0,
) -> Dict[str, Any]:
    """
    Deterministically compute 0-100 overall score from 0-scoring_scale criterion scores
    using validated weights totaling 100%. LLM cannot alter the formula.
    """
    valid_weights, total_weight, weight_msg = validate_rubric_weights(rubric_criteria)
    raw_map = {}
    for item in criterion_raw_scores:
        k = str(item.get("key") or item.get("name") or "").strip().lower()
        if k:
            raw_map[k] = item

    computed_criteria: List[Dict[str, Any]] = []
    raw_weighted_sum = 0.0
    scored_weight = 0.0
    unassessed_weight = 0.0
    total_confidence = 0.0
    mandatory_passed = True

    for crit in rubric_criteria:
        c_key = str(crit.get("key") or crit.get("name", "")).strip().lower().replace(" ", "_")
        c_name = crit.get("name") or crit.get("criterion") or c_key
        raw_weight = crit.get("weight", crit.get("maxScore", 0))
        weight = float(0 if raw_weight is None else raw_weight)
        raw_max_score = float(crit.get("maxScore", scoring_scale) or scoring_scale)
        is_mandatory = bool(crit.get("mandatory", False))
        min_qual_score = float(crit.get("minimumQualifyingScore", crit.get("passingScore", 0)) or 0)
        # Normalize legacy/template passingScore authored on [0, maxScore] onto [0, scoring_scale]
        if (
            "minimumQualifyingScore" not in crit
            and scoring_scale > 0
            and min_qual_score > scoring_scale
            and raw_max_score > scoring_scale
        ):
            min_qual_score = round((min_qual_score / raw_max_score) * float(scoring_scale), 4)

        matched = (
            raw_map.get(c_key)
            or raw_map.get(c_name.strip().lower())
            or {}
        )
        raw_entry = matched.get("score")
        if raw_entry is None and matched.get("status") == "not_assessed":
            unassessed_weight += weight
            computed_criteria.append({
                "key": c_key,
                "name": c_name,
                "weight": weight,
                "score": None,
                "maxScale": scoring_scale,
                "weightedScore": None,
                "reason": matched.get("reason", "Not Assessed"),
                "evidence": matched.get("evidence", []),
                "missingEvidence": matched.get("missingEvidence", []),
                "strengths": matched.get("strengths", []),
                "weaknesses": matched.get("weaknesses", []),
                "improvementSuggestions": matched.get("improvementSuggestions", []),
                "confidence": None,
                "mandatory": is_mandatory,
                "passedMandatory": None,
                "status": "not_assessed",
            })
            continue

        raw_val = float(raw_entry or 0.0)
        # Clamp strictly to [0, scoring_scale]
        clamped_score = round(min(float(scoring_scale), max(0.0, raw_val)), 2)
        weighted_score = round((clamped_score / float(scoring_scale)) * weight, 2) if scoring_scale > 0 else 0.0
        crit_conf = min(1.0, max(0.0, float(matched.get("confidence", 0.5) or 0.5)))

        if is_mandatory and clamped_score < min_qual_score:
            mandatory_passed = False

        scored_weight += weight
        raw_weighted_sum += weighted_score
        total_confidence += crit_conf * weight

        computed_criteria.append({
            "key": c_key,
            "name": c_name,
            "weight": weight,
            "score": clamped_score,
            "maxScale": scoring_scale,
            "weightedScore": weighted_score,
            "reason": matched.get("reason", ""),
            "evidence": matched.get("evidence", []),
            "missingEvidence": matched.get("missingEvidence", []),
            "strengths": matched.get("strengths", []),
            "weaknesses": matched.get("weaknesses", []),
            "improvementSuggestions": matched.get("improvementSuggestions", []),
            "confidence": round(crit_conf, 3),
            "mandatory": is_mandatory,
            "passedMandatory": (not is_mandatory) or (clamped_score >= min_qual_score),
        })

    any_scored = any(c.get("weightedScore") is not None for c in computed_criteria)
    if any_scored:
        if unassessed_weight > 0 and scored_weight > 0:
            overall_score = round(min(100.0, max(0.0, (raw_weighted_sum / scored_weight) * 100.0)), 2)
        else:
            overall_score = round(min(100.0, max(0.0, raw_weighted_sum)), 2)
        weighted_conf = round(total_confidence / scored_weight, 3) if scored_weight > 0 else round(
            sum((c.get("confidence") or 0.0) for c in computed_criteria) / max(1, len(computed_criteria)), 3
        )
        verified_cov_pct = round((scored_weight / total_weight) * 100.0, 1) if total_weight > 0 else 100.0
    else:
        overall_score = None
        weighted_conf = None
        verified_cov_pct = 0.0

    return {
        "overallScore": overall_score,
        "weightsValid": valid_weights,
        "totalWeight": total_weight,
        "scoredMax": round(scored_weight, 2),
        "unverifiedMax": round(unassessed_weight, 2),
        "verifiedCoveragePct": verified_cov_pct,
        "weightValidationMessage": weight_msg,
        "mandatoryPassed": mandatory_passed if any_scored else None,
        "weightedCriterionConfidence": weighted_conf,
        "criteria": computed_criteria,
    }
