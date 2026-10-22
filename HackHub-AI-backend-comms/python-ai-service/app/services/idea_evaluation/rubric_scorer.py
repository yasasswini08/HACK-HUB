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
