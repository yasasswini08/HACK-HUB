"""
HackHub AI — Submission Evaluator Service
Orchestrates the evaluation of a team's submission against the
allocated problem statement using semantic analysis.

Produces criterion-level scores with evidence and explanations.
"""
import logging
import time
from typing import List

from app.schemas.evaluation import (
    CriterionInput,
    CriterionResult,
    CriterionVerdict,
    EvaluationRequest,
    EvaluationResponse,
    EvaluationStatus,
)
from app.services.semantic_engine import (
    analyze_requirement_coverage,
    compute_similarity,
    get_model_name,
    is_model_loaded,
)

logger = logging.getLogger(__name__)


def _build_solution_text(req: EvaluationRequest) -> str:
    """Combine all available submission artifacts into a single text for analysis."""
    parts = []
    sub = req.submission

    if sub.title:
        parts.append(f"Project Title: {sub.title}")
    if sub.description:
        parts.append(f"Description: {sub.description}")
    if sub.readme:
        parts.append(f"README:\n{sub.readme}")
    if sub.githubLink:
        parts.append(f"GitHub Repository: {sub.githubLink}")
    if sub.demoLink:
        parts.append(f"Demo URL: {sub.demoLink}")
    if sub.videoLink:
        parts.append(f"Video: {sub.videoLink}")
    if sub.presentationLink:
        parts.append(f"Presentation: {sub.presentationLink}")

    # Include source file contents (limited)
    if sub.sourceFiles:
        code_parts = []
        for path, content in list(sub.sourceFiles.items())[:10]:
            snippet = content[:2000]  # Limit per file
            code_parts.append(f"--- {path} ---\n{snippet}")
        if code_parts:
            parts.append("Source Code:\n" + "\n".join(code_parts))

    return "\n\n".join(parts)


def _evaluate_criterion(
    criterion: CriterionInput,
    solution_text: str,
    problem_text: str,
    coverage_data: dict,
) -> CriterionResult:
    """
    Evaluate a single criterion against the submission.
    Uses semantic similarity and requirement coverage analysis.
    """
    key = criterion.key.lower()
    max_score = criterion.maxScore
    evidence = []
    unverified = []

    # Build the evaluation prompt text
    eval_text = criterion.aiPrompt or criterion.description or criterion.name

    # Compute semantic similarity between evaluation focus and solution
    criterion_sim = compute_similarity(eval_text, solution_text)

    # Problem-solution alignment
    problem_sim = compute_similarity(problem_text, solution_text) if problem_text else 0.0

    # Determine score based on criterion category
    if "relevance" in key or "alignment" in key or "problem" in key:
        # Problem alignment — weight heavily on requirement coverage
        overall_coverage = coverage_data.get("overallCoverage", 0.0)
        score_ratio = (problem_sim * 0.4 + overall_coverage * 0.6)
        evidence.append(
            f"Problem-solution semantic similarity: {problem_sim:.2%}"
        )
        evidence.append(
            f"Requirement coverage: {coverage_data.get('satisfiedCount', 0)} satisfied, "
            f"{coverage_data.get('partialCount', 0)} partial, "
            f"{coverage_data.get('unsatisfiedCount', 0)} not addressed"
        )
        missing = [
            c["requirement"] for c in coverage_data.get("coverage", [])
            if c["verdict"] == "not_satisfied"
        ]
        if missing:
            evidence.append(f"Unaddressed requirements: {'; '.join(missing[:3])}")

    elif "implementation" in key or "technical" in key or "code" in key:
        # Technical implementation — check for code evidence
        has_code = bool(solution_text and ("source code" in solution_text.lower() or "github" in solution_text.lower()))
        has_readme = bool(solution_text and "readme" in solution_text.lower())
        code_bonus = 0.1 if has_code else 0.0
        readme_bonus = 0.05 if has_readme else 0.0
        score_ratio = min(1.0, criterion_sim * 0.7 + code_bonus + readme_bonus + problem_sim * 0.15)

        if has_code:
            evidence.append("Source code or repository link present")
        else:
            unverified.append("No source code available for inspection")
            evidence.append("No source code provided — technical quality cannot be fully verified")

        evidence.append(f"Technical relevance score: {criterion_sim:.2%}")

    elif "originality" in key or "innovation" in key:
        # Innovation — similarity to problem should be moderate (not too generic)
        score_ratio = criterion_sim * 0.6 + problem_sim * 0.3 + 0.1
        evidence.append(f"Innovation signal strength: {criterion_sim:.2%}")
        if criterion_sim < 0.3:
            evidence.append("Submission content is too generic to assess innovation meaningfully")
            unverified.append("Innovation assessment limited by available content")

    elif "demo" in key or "presentation" in key or "functional" in key:
        # Demo/presentation — check for demo links
        has_demo = bool(solution_text and ("demo" in solution_text.lower() or "video" in solution_text.lower()))
        demo_bonus = 0.15 if has_demo else 0.0
        score_ratio = min(1.0, criterion_sim * 0.6 + demo_bonus + problem_sim * 0.15)

        if has_demo:
            evidence.append("Demo or video link present")
        else:
            unverified.append("No demo or video available for verification")
            evidence.append("Functional correctness cannot be verified without demo/video")

        evidence.append(f"Presentation relevance: {criterion_sim:.2%}")

    elif "feasibility" in key:
        score_ratio = criterion_sim * 0.5 + problem_sim * 0.4 + 0.1
        evidence.append(f"Feasibility alignment: {criterion_sim:.2%}")

    else:
        # Generic criterion
        score_ratio = criterion_sim * 0.6 + problem_sim * 0.3 + 0.1
        evidence.append(f"Criterion relevance: {criterion_sim:.2%}")

    # Clamp and compute final score
    score_ratio = max(0.0, min(1.0, score_ratio))
    score = round(max_score * score_ratio, 2)

    # Determine verdict
    if score_ratio >= 0.7:
        verdict = CriterionVerdict.SATISFIED
    elif score_ratio >= 0.4:
        verdict = CriterionVerdict.PARTIALLY_SATISFIED
    elif criterion_sim < 0.1 and not solution_text.strip():
        verdict = CriterionVerdict.NOT_VERIFIABLE
    else:
        verdict = CriterionVerdict.NOT_SATISFIED

    # Confidence based on available evidence
    confidence = min(0.95, criterion_sim * 0.5 + problem_sim * 0.3 + 0.15)
    if not solution_text.strip():
        confidence = 0.1
        verdict = CriterionVerdict.NOT_VERIFIABLE

    return CriterionResult(
        key=criterion.key,
        name=criterion.name,
        score=score,
        maxScore=max_score,
        verdict=verdict,
        evidence=evidence,
        explanation=f"Evaluated '{criterion.name}' using semantic analysis against the problem statement and submission content.",
        confidence=round(confidence, 3),
        unverifiedChecks=unverified,
    )


def evaluate_submission(req: EvaluationRequest) -> EvaluationResponse:
    """
    Main evaluation entry point.
    Evaluates a submission against all criteria using semantic analysis.
    """
    t0 = time.time()

    if not is_model_loaded():
        return EvaluationResponse(
            status=EvaluationStatus.FAILED,
            teamId=req.teamId,
            hackathonId=req.hackathonId,
            roundId=req.roundId,
            criterionResults=[],
            warnings=["Semantic model not loaded — evaluation cannot proceed"],
            modelName="",
            modelVersion="",
        )

    solution_text = _build_solution_text(req)
    problem_text = req.problemStatement or ""

    # Analyze requirement coverage
    coverage_data = analyze_requirement_coverage(
        problem_text,
        solution_text,
        req.problemRequirements if req.problemRequirements else None,
    )

    # Evaluate each criterion
    criterion_results: List[CriterionResult] = []
    for criterion in req.criteria:
        result = _evaluate_criterion(criterion, solution_text, problem_text, coverage_data)
        criterion_results.append(result)

    # Compute totals
    total_score = sum(r.score for r in criterion_results)
    max_possible = sum(r.maxScore for r in criterion_results)
    score_pct = round((total_score / max_possible * 100) if max_possible > 0 else 0.0, 2)

    # Overall verdict
    verdicts = [r.verdict for r in criterion_results]
    if all(v == CriterionVerdict.SATISFIED for v in verdicts):
        overall = CriterionVerdict.SATISFIED
    elif any(v == CriterionVerdict.NOT_VERIFIABLE for v in verdicts):
        overall = CriterionVerdict.PARTIALLY_SATISFIED
    elif all(v in (CriterionVerdict.SATISFIED, CriterionVerdict.PARTIALLY_SATISFIED) for v in verdicts):
        overall = CriterionVerdict.PARTIALLY_SATISFIED
    else:
        overall = CriterionVerdict.NOT_SATISFIED

    # Missing requirements
    missing = [
        c["requirement"] for c in coverage_data.get("coverage", [])
        if c["verdict"] == "not_satisfied"
    ]

    # Warnings
    warnings = []
    if not solution_text.strip():
        warnings.append("No submission content available — scores are minimal")
    if not problem_text.strip():
        warnings.append("No problem statement provided — alignment scoring limited")
    warnings.extend(coverage_data.get("limitations", []))

    # Suggested actions
    actions = []
    if missing:
        actions.append(f"Review {len(missing)} unaddressed requirement(s)")
    if any(r.verdict == CriterionVerdict.NOT_VERIFIABLE for r in criterion_results):
        actions.append("Provide additional evidence (code, demo, documentation) for unverifiable criteria")

    processing_ms = int((time.time() - t0) * 1000)

    return EvaluationResponse(
        status=EvaluationStatus.COMPLETED,
        teamId=req.teamId,
        hackathonId=req.hackathonId,
        roundId=req.roundId,
        criterionResults=criterion_results,
        totalScore=round(total_score, 2),
        maxPossibleScore=round(max_possible, 2),
        scorePercentage=score_pct,
        overallVerdict=overall,
        missingRequirements=missing[:10],
        warnings=warnings,
        modelName=get_model_name(),
        modelVersion="v1.0",
        processingTimeMs=processing_ms,
        suggestedActions=actions,
    )
