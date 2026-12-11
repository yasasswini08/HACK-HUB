"""
HackHub AI — Blind Benchmark & Calibration Engine (Sections 8 & 9)

Evaluates model/prompt/rubric versions strictly against organizer-approved
`blind_test` samples (explicitly excluding `train` samples to prevent data leakage).
Computes authentic measured metrics — never fabricates accuracy numbers.
"""
from typing import List, Dict, Any, Optional
import math

from app.services.idea_evaluation.multi_agent_idea_evaluator import (
    round1_multi_agent_evaluator,
    MODEL_VERSION_DEFAULT,
)


def _spearman_correlation(xs: List[float], ys: List[float]) -> Optional[float]:
    n = len(xs)
    if n < 2:
        return None

    def _ranks(vals: List[float]) -> List[float]:
        indexed = sorted(enumerate(vals), key=lambda p: p[1])
        ranks = [0.0] * n
        i = 0
        while i < n:
            j = i
            while j + 1 < n and indexed[j + 1][1] == indexed[i][1]:
                j += 1
            avg_rank = (i + j) / 2.0 + 1.0
            for k in range(i, j + 1):
                ranks[indexed[k][0]] = avg_rank
            i = j + 1
        return ranks

    rx = _ranks(xs)
    ry = _ranks(ys)
    mean_x = sum(rx) / n
    mean_y = sum(ry) / n
    num = sum((a - mean_x) * (b - mean_y) for a, b in zip(rx, ry))
    den_x = math.sqrt(sum((a - mean_x) ** 2 for a in rx))
    den_y = math.sqrt(sum((b - mean_y) ** 2 for b in ry))
    if den_x == 0 or den_y == 0:
        return 0.0
    return round(num / (den_x * den_y), 4)


async def run_blind_benchmark(
    samples: List[Dict[str, Any]],
    qualifying_cutoff: float = 70.0,
    tolerance_band: float = 10.0,
    model_version: str = MODEL_VERSION_DEFAULT,
    rubric_version: str = "rubric-v1.0",
    acceptance_thresholds: Optional[Dict[str, float]] = None,
) -> Dict[str, Any]:
    """
    Runs the Round 1 Multi-Agent Evaluator on blind_test organizer-approved samples.
    Rejects any sample with split == "train" or approvalStatus != "approved" to prevent leakage.
    """
    eligible = [
        s for s in samples
        if s.get("datasetSplit") == "blind_test" and s.get("approvalStatus") == "approved"
    ]
    rejected_for_leakage = [
        s.get("title", s.get("_id", ""))
        for s in samples
        if s.get("datasetSplit") == "train" or s.get("approvalStatus") != "approved"
    ]

    if not eligible:
        return {
            "success": False,
            "error": "No approved blind_test samples available. Training/unapproved samples are excluded to prevent data leakage.",
            "excludedSamples": rejected_for_leakage,
            "sampleCount": 0,
        }

    abs_errors: List[float] = []
    ref_scores: List[float] = []
    pred_scores: List[float] = []
    confidences: List[float] = []
    cal_errors: List[float] = []
    criterion_errors: Dict[str, List[float]] = {}
    domain_errors: Dict[str, List[float]] = {}
    per_sample: List[Dict[str, Any]] = []

    false_quals = 0
    false_rejects = 0
    within_tol = 0
    ev_valid_count = 0
    extracted_ok = 0

    for sample in eligible:
        sub_payload = {
            "_id": str(sample.get("_id", "")),
            "title": sample.get("title", "Benchmark Sample"),
            "description": "",
            "presentationExtractedText": sample.get("extractedContent", ""),
        }
        domain = sample.get("domain", "Full-stack Development")
        report = await round1_multi_agent_evaluator.evaluate(
            submission=sub_payload,
            domain=domain,
            model_version=model_version,
            rubric_version=rubric_version,
            submission_id=str(sample.get("_id", "")),
        )

        ref_score = float(sample.get("referenceOverallScore", 0.0))
        pred_score = float(report.get("overallScore", 0.0))
        err = abs(pred_score - ref_score)
        abs_errors.append(err)
        ref_scores.append(ref_score)
        pred_scores.append(pred_score)

        conf = float(report.get("confidence", 0.0))
        confidences.append(conf)
        within = 1.0 if err <= tolerance_band else 0.0
        cal_errors.append(abs(conf - within))
        if within:
            within_tol += 1

        ref_qual = ref_score >= qualifying_cutoff
        pred_qual = pred_score >= qualifying_cutoff
        if pred_qual and not ref_qual:
            false_quals += 1
        elif (not pred_qual) and ref_qual:
            false_rejects += 1

        if report.get("evidenceValidation", {}).get("antiHallucinationPassed", False):
            ev_valid_count += 1
        if report.get("documentIntelligence", {}).get("documentStatus") in ("processed", "partial"):
            extracted_ok += 1

        domain_errors.setdefault(domain, []).append(err)

        # Criterion-wise error tracking
        ref_crit_map = {
            str(rc.get("key", "")).lower(): float(rc.get("referenceScore", 0.0))
            for rc in sample.get("criterionReferenceScores", [])
        }
        for c in report.get("criteria", []):
            ckey = str(c.get("key", "")).lower()
            if ckey in ref_crit_map:
                c_err = abs(float(c.get("score", 0.0)) - ref_crit_map[ckey])
                criterion_errors.setdefault(ckey, []).append(c_err)

        per_sample.append({
            "sampleId": str(sample.get("_id", "")),
            "title": sample.get("title", ""),
            "domain": domain,
            "sampleSource": sample.get("sampleSource", ""),
            "referenceScore": ref_score,
            "predictedScore": pred_score,
            "absoluteError": round(err, 2),
            "withinTolerance": bool(within),
            "confidence": conf,
        })

    n = len(eligible)
    mae = round(sum(abs_errors) / n, 3)
    agree_rate = round(within_tol / n, 4)
    rank_corr = _spearman_correlation(ref_scores, pred_scores)
    fq_rate = round(false_quals / n, 4)
    fr_rate = round(false_rejects / n, 4)
    ev_rate = round(ev_valid_count / n, 4)
    ext_rate = round(extracted_ok / n, 4)
    cal_err = round(sum(cal_errors) / n, 4)

    crit_mae = {k: round(sum(v) / len(v), 3) for k, v in criterion_errors.items() if v}
    dom_breakdown = {
        k: {"count": len(v), "mae": round(sum(v) / len(v), 3)}
        for k, v in domain_errors.items()
        if v
    }

    thresh = acceptance_thresholds or {}
    failures: List[str] = []
    if mae > float(thresh.get("maxMeanAbsoluteError", 15.0)):
        failures.append(f"MAE {mae} exceeds maxMeanAbsoluteError ({thresh.get('maxMeanAbsoluteError', 15.0)})")
    if rank_corr is not None and rank_corr < float(thresh.get("minRankCorrelation", 0.6)):
        failures.append(f"Spearman correlation {rank_corr} below threshold ({thresh.get('minRankCorrelation', 0.6)})")
    if fq_rate > float(thresh.get("maxFalseQualificationRate", 0.2)):
        failures.append(f"False qualification rate {fq_rate} exceeds threshold ({thresh.get('maxFalseQualificationRate', 0.2)})")
    if fr_rate > float(thresh.get("maxFalseRejectionRate", 0.2)):
        failures.append(f"False rejection rate {fr_rate} exceeds threshold ({thresh.get('maxFalseRejectionRate', 0.2)})")
    if ev_rate < float(thresh.get("minEvidenceValidityRate", 0.7)):
        failures.append(f"Evidence validity rate {ev_rate} below threshold ({thresh.get('minEvidenceValidityRate', 0.7)})")

    return {
        "success": True,
        "sampleCount": n,
        "excludedSamples": rejected_for_leakage,
        "metrics": {
            "meanAbsoluteError": mae,
            "criterionWiseMAE": crit_mae,
            "agreementWithinToleranceRate": agree_rate,
            "spearmanRankCorrelation": rank_corr,
            "falseQualificationRate": fq_rate,
            "falseRejectionRate": fr_rate,
            "evidenceValidityRate": ev_rate,
            "extractionSuccessRate": ext_rate,
            "confidenceCalibrationError": cal_err,
            "domainBreakdown": dom_breakdown,
        },
        "passedThresholds": len(failures) == 0,
        "thresholdFailures": failures,
        "perSampleResults": per_sample,
    }
