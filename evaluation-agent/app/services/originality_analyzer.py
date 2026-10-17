"""
HackHub AI — Originality / Similarity Analyzer
Provides code-level similarity analysis using token shingling
and semantic embedding comparison.
"""
import hashlib
import logging
import re
import time
from typing import List

from app.schemas.evaluation import (
    EvaluationStatus,
    FileContent,
    OriginalityRequest,
    OriginalityResponse,
    RiskLevel,
    SimilarityMatch,
)
from app.services.semantic_engine import compute_similarity, get_model_name

logger = logging.getLogger(__name__)

# ── Code Normalization ────────────────────────

def _normalize_code(code: str) -> str:
    """Strip comments, string literals, whitespace for comparison."""
    if not code:
        return ""
    # Strip multi-line comments
    code = re.sub(r"/\*[\s\S]*?\*/", "", code)
    # Strip single-line comments
    code = re.sub(r"//.*$", "", code, flags=re.MULTILINE)
    # Strip Python/Shell comments
    code = re.sub(r"#.*$", "", code, flags=re.MULTILINE)
    # Replace string literals
    code = re.sub(r"([\"'])(?:(?=(\\?))\2[\s\S])*?\1", "__STR__", code)
    # Replace numbers
    code = re.sub(r"\b\d+(\.\d+)?\b", "__NUM__", code)
    # Collapse whitespace
    code = re.sub(r"\s+", " ", code).strip()
    return code


def _compute_shingles(text: str, k: int = 5) -> set:
    """Compute k-gram shingle set from normalized text."""
    if len(text) < k:
        return {text} if text else set()
    return {text[i:i+k] for i in range(len(text) - k + 1)}


def _jaccard_similarity(set_a: set, set_b: set) -> float:
    """Compute Jaccard similarity between two sets."""
    if not set_a and not set_b:
        return 0.0
    intersection = len(set_a & set_b)
    union = len(set_a | set_b)
    return intersection / union if union > 0 else 0.0


# ── Boilerplate Detection ─────────────────────

BOILERPLATE_PATTERNS = [
    r"import\s+\w+",
    r"from\s+\w+\s+import",
    r"require\(",
    r"module\.exports",
    r"export\s+default",
    r"const\s+express\s*=",
    r"app\.listen",
    r"\.use\(express\.json",
    r"mongoose\.connect",
    r"if\s*\(\s*__name__\s*==",
]

def _is_boilerplate(code: str) -> bool:
    """Check if code is primarily boilerplate."""
    if len(code.strip()) < 50:
        return True
    pattern_matches = sum(1 for p in BOILERPLATE_PATTERNS if re.search(p, code))
    lines = [l.strip() for l in code.split("\n") if l.strip()]
    if len(lines) == 0:
        return True
    return pattern_matches / max(len(lines), 1) > 0.5


# ── Main Analysis ─────────────────────────────

def analyze_originality(req: OriginalityRequest) -> OriginalityResponse:
    """
    Analyze originality by comparing submission files against corpus files.
    Uses token shingling (Jaccard) + semantic similarity.
    """
    t0 = time.time()
    matches: List[SimilarityMatch] = []
    boilerplate_count = 0
    suspicious_count = 0

    if not req.files:
        return OriginalityResponse(
            status=EvaluationStatus.COMPLETED,
            teamId=req.teamId,
            overallSimilarityScore=0.0,
            riskLevel=RiskLevel.LOW,
            matches=[],
            analysisScope="No files provided for analysis",
            limitations=["No source files were submitted for originality analysis"],
            recommendation="Cannot assess originality without source code",
            modelName=get_model_name(),
            processingTimeMs=int((time.time() - t0) * 1000),
        )

    # Compare each submission file against each corpus file
    for src_file in req.files:
        src_norm = _normalize_code(src_file.content)
        if not src_norm:
            continue

        src_shingles = _compute_shingles(src_norm)
        is_bp = _is_boilerplate(src_file.content)

        for corpus_file in req.corpusFiles:
            corpus_norm = _normalize_code(corpus_file.content)
            if not corpus_norm:
                continue

            corpus_shingles = _compute_shingles(corpus_norm)

            # Jaccard similarity on code tokens
            jaccard_sim = _jaccard_similarity(src_shingles, corpus_shingles)

            # Semantic similarity on raw content
            semantic_sim = compute_similarity(
                src_file.content[:1500],
                corpus_file.content[:1500],
            )

            # Combined score
            combined = jaccard_sim * 0.6 + semantic_sim * 0.4

            if combined > 0.3:  # Threshold for reporting
                match_type = "boilerplate" if is_bp else (
                    "token_shingle" if jaccard_sim > semantic_sim else "semantic"
                )

                if is_bp:
                    boilerplate_count += 1
                elif combined > 0.7:
                    suspicious_count += 1

                matches.append(SimilarityMatch(
                    sourceFile=src_file.path,
                    targetFile=corpus_file.path,
                    targetTeamId="",  # Filled by caller if cross-team
                    similarityScore=round(combined, 4),
                    matchType=match_type,
                    evidence=f"Jaccard: {jaccard_sim:.2%}, Semantic: {semantic_sim:.2%}",
                ))

    # Overall similarity
    non_bp_matches = [m for m in matches if m.matchType != "boilerplate"]
    overall_sim = (
        max((m.similarityScore for m in non_bp_matches), default=0.0)
        if non_bp_matches else 0.0
    )

    # Risk level
    if suspicious_count >= 3 or overall_sim > 0.85:
        risk = RiskLevel.CRITICAL
    elif suspicious_count >= 1 or overall_sim > 0.7:
        risk = RiskLevel.HIGH
    elif overall_sim > 0.5:
        risk = RiskLevel.MEDIUM
    else:
        risk = RiskLevel.LOW

    # Recommendation
    if risk in (RiskLevel.CRITICAL, RiskLevel.HIGH):
        recommendation = "Flag for human review — high similarity detected"
    elif risk == RiskLevel.MEDIUM:
        recommendation = "Some similarity detected — review recommended"
    else:
        recommendation = "No significant similarity concerns"

    scope = (
        f"Analyzed {len(req.files)} submission file(s) against "
        f"{len(req.corpusFiles)} corpus file(s)"
    )

    limitations = []
    if not req.corpusFiles:
        limitations.append("No corpus files provided — cross-submission comparison not performed")
    if len(req.files) > 10:
        limitations.append("Only first 10 files per submission analyzed")

    processing_ms = int((time.time() - t0) * 1000)

    return OriginalityResponse(
        status=EvaluationStatus.COMPLETED,
        teamId=req.teamId,
        overallSimilarityScore=round(overall_sim, 4),
        riskLevel=risk,
        matches=matches[:50],  # Cap matches
        boilerplateMatches=boilerplate_count,
        suspiciousMatches=suspicious_count,
        analysisScope=scope,
        limitations=limitations,
        recommendation=recommendation,
        modelName=get_model_name(),
        processingTimeMs=processing_ms,
    )
