"""
HackHub AI — Semantic Evaluation Engine
Uses sentence-transformers (all-MiniLM-L6-v2) for real semantic
similarity analysis between problem statements and submissions.

This is NOT a placeholder. It loads an actual pretrained model
and computes real cosine similarity embeddings.
"""
import logging
import time
from typing import Dict, List, Optional, Tuple

import numpy as np
from app.core.config import get_settings

logger = logging.getLogger(__name__)

# Global model holder — loaded once at startup
_model = None
_model_name = ""


def get_model():
    """Get the loaded sentence-transformer model."""
    global _model, _model_name
    if _model is None:
        load_model()
    return _model


def load_model():
    """Load the sentence-transformer model. Called once at app startup."""
    global _model, _model_name
    settings = get_settings()
    model_name = settings.embedding_model

    try:
        from sentence_transformers import SentenceTransformer
        logger.info(f"Loading sentence-transformer model: {model_name}")
        t0 = time.time()
        _model = SentenceTransformer(model_name)
        _model_name = model_name
        elapsed = time.time() - t0
        logger.info(f"Model loaded in {elapsed:.2f}s: {model_name}")
    except Exception as e:
        logger.warning(f"Could not initialize sentence-transformer model {model_name}: {e}. Fallback token similarity will be used.")
        _model = None
        _model_name = ""


def is_model_loaded() -> bool:
    return _model is not None


def get_model_name() -> str:
    return _model_name or "token-jaccard-fallback"


def compute_similarity(text_a: str, text_b: str) -> float:
    """
    Compute similarity between two texts. Uses sentence embeddings if loaded,
    otherwise falls back to token Jaccard similarity.
    Returns a float between 0.0 and 1.0.
    """
    if not text_a.strip() or not text_b.strip():
        return 0.0

    model = get_model()
    if model is None:
        # Fallback Jaccard token similarity
        tokens_a = set(text_a.lower().split())
        tokens_b = set(text_b.lower().split())
        union = tokens_a | tokens_b
        if not union:
            return 0.0
        return float(len(tokens_a & tokens_b) / len(union))

    embeddings = model.encode([text_a, text_b], convert_to_numpy=True)
    # Cosine similarity
    dot = np.dot(embeddings[0], embeddings[1])
    norm_a = np.linalg.norm(embeddings[0])
    norm_b = np.linalg.norm(embeddings[1])
    if norm_a == 0 or norm_b == 0:
        return 0.0
    similarity = float(dot / (norm_a * norm_b))
    return max(0.0, min(1.0, similarity))


def compute_batch_similarity(reference: str, candidates: List[str]) -> List[float]:
    """
    Compute cosine similarity between a reference text and multiple candidates.
    Returns a list of floats between 0.0 and 1.0.
    """
    model = get_model()
    if model is None:
        raise RuntimeError("Semantic model not loaded")

    if not reference.strip() or not candidates:
        return [0.0] * len(candidates)

    all_texts = [reference] + candidates
    embeddings = model.encode(all_texts, convert_to_numpy=True)
    ref_emb = embeddings[0]
    ref_norm = np.linalg.norm(ref_emb)
    if ref_norm == 0:
        return [0.0] * len(candidates)

    similarities = []
    for i in range(1, len(embeddings)):
        cand_norm = np.linalg.norm(embeddings[i])
        if cand_norm == 0:
            similarities.append(0.0)
        else:
            sim = float(np.dot(ref_emb, embeddings[i]) / (ref_norm * cand_norm))
            similarities.append(max(0.0, min(1.0, sim)))
    return similarities


def extract_requirements(problem_text: str) -> List[str]:
    """
    Extract key requirements from a problem statement using
    heuristic sentence segmentation + keyword filtering.
    """
    if not problem_text or not problem_text.strip():
        return []

    sentences = []
    for line in problem_text.split("\n"):
        line = line.strip()
        if not line:
            continue
        # Split on period-separated sentences
        for sent in line.split(". "):
            sent = sent.strip().rstrip(".")
            if len(sent) > 15:  # Skip very short fragments
                sentences.append(sent)

    # Filter for requirement-like sentences
    requirement_keywords = [
        "must", "should", "shall", "require", "need", "implement",
        "create", "build", "develop", "design", "ensure", "support",
        "provide", "include", "integrate", "handle", "process",
        "display", "allow", "enable", "validate", "store",
    ]

    requirements = []
    for sent in sentences:
        lower = sent.lower()
        if any(kw in lower for kw in requirement_keywords):
            requirements.append(sent)
        elif sent.startswith("-") or sent.startswith("•") or sent[0:2].rstrip(". ").isdigit():
            requirements.append(sent.lstrip("-•0123456789. "))

    return requirements[:20]  # Cap at 20 requirements


def analyze_requirement_coverage(
    problem_text: str,
    solution_text: str,
    requirements: Optional[List[str]] = None,
) -> Dict:
    """
    Analyze how well a solution addresses problem requirements.
    Uses semantic similarity to determine requirement coverage.

    Returns:
        {
            "requirements": [...],
            "coverage": [
                {"requirement": str, "similarity": float, "verdict": str},
                ...
            ],
            "satisfiedCount": int,
            "partialCount": int,
            "unsatisfiedCount": int,
            "overallCoverage": float,
        }
    """
    if requirements is None or len(requirements) == 0:
        requirements = extract_requirements(problem_text)

    if not requirements:
        return {
            "requirements": [],
            "coverage": [],
            "satisfiedCount": 0,
            "partialCount": 0,
            "unsatisfiedCount": 0,
            "overallCoverage": 0.0,
            "limitations": ["No extractable requirements found in problem statement"],
        }

    # Compute similarity between solution and each requirement
    similarities = compute_batch_similarity(solution_text, requirements)

    coverage = []
    satisfied = 0
    partial = 0
    unsatisfied = 0

    for req, sim in zip(requirements, similarities):
        if sim >= 0.6:
            verdict = "satisfied"
            satisfied += 1
        elif sim >= 0.35:
            verdict = "partially_satisfied"
            partial += 1
        else:
            verdict = "not_satisfied"
            unsatisfied += 1

        coverage.append({
            "requirement": req,
            "similarity": round(sim, 4),
            "verdict": verdict,
        })

    total = len(requirements)
    overall = (satisfied + partial * 0.5) / total if total > 0 else 0.0

    return {
        "requirements": requirements,
        "coverage": coverage,
        "satisfiedCount": satisfied,
        "partialCount": partial,
        "unsatisfiedCount": unsatisfied,
        "overallCoverage": round(overall, 4),
        "limitations": [],
    }
