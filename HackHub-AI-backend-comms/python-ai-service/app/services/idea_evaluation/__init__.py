"""
HackHub AI — Idea Evaluation Module
Evaluates student idea submissions (PPT or text pitch) against
the assigned problem statement using LLM reasoning, semantic
evidence retrieval, and deterministic rubric scoring.

Accepted formats: PPT (.pptx), text pitch
Rejected formats: PDF (not accepted for Idea Submission workflow)
"""
from app.services.idea_evaluation.submission_extractor import SubmissionExtractor
from app.services.idea_evaluation.rubric_scorer import RubricScorer
from app.services.idea_evaluation.idea_evaluator import IdeaEvaluator

__all__ = ["SubmissionExtractor", "RubricScorer", "IdeaEvaluator"]
