"""
HackHub AI — Round 1 Multi-Agent Idea Evaluation, Document Intelligence,
Rubric Engine, Anti-Hallucination & Blind Benchmark Test Suite.
"""
import io
import zipfile
import pytest

from app.services.idea_evaluation.document_intelligence import (
    DocumentIntelligenceAgent,
    DocumentIntelligenceResult,
    StructuredSlide,
    document_intelligence_agent,
)
from app.services.idea_evaluation.rubric_scorer import (
    get_domain_rubric_template,
    validate_rubric_weights,
    compute_deterministic_normalized_score,
)
from app.services.idea_evaluation.multi_agent_idea_evaluator import (
    round1_multi_agent_evaluator,
    EvidenceValidatorAgent,
    AgentAssessment,
    SlideEvidence,
)
from app.services.idea_evaluation.benchmark_engine import run_blind_benchmark


def _make_minimal_pptx_bytes(slide_texts):
    from pptx import Presentation

    prs = Presentation()
    layout = prs.slide_layouts[1]
    for txt in slide_texts:
        slide = prs.slides.add_slide(layout)
        if slide.shapes.title:
            slide.shapes.title.text = txt
    buf = io.BytesIO()
    prs.save(buf)
    return buf.getvalue()


class TestRubricWeightValidationAndScoring:
    def test_domain_templates_sum_to_100(self):
        for dom in ["Full-stack Development", "Frontend Development", "Model Development"]:
            tpl = get_domain_rubric_template(dom)
            ok, total, _ = validate_rubric_weights(tpl)
            assert ok is True, f"{dom} template weights did not sum to 100 (got {total})"
            assert abs(total - 100.0) <= 0.01

    def test_invalid_weights_rejected(self):
        bad = [
            {"key": "problem", "name": "Problem", "weight": 30},
            {"key": "solution", "name": "Solution", "weight": 40},
        ]
        ok, total, msg = validate_rubric_weights(bad)
        assert ok is False
        assert total == 70.0
        assert "100%" in msg

    def test_deterministic_normalized_calculation(self):
        tpl = get_domain_rubric_template("Full-stack Development")
        raw = [
            {"key": c["key"], "score": 8.0, "confidence": 0.9}
            for c in tpl
        ]
        out = compute_deterministic_normalized_score(raw, tpl, scoring_scale=10.0)
        assert out["weightsValid"] is True
        assert out["overallScore"] == 80.0
        assert len(out["criteria"]) == len(tpl)


class TestDocumentIntelligenceAgent:
    def test_pptx_preserves_slide_order_and_sections(self):
        import base64

        pptx_bytes = _make_minimal_pptx_bytes([
            "Problem Statement: Hospitals experience 3-hour emergency intake bottlenecks.",
            "Proposed Solution: Real-time FastAPI & React triage queue with unique offline sync.",
            "Architecture & Tech Stack: PostgreSQL, Redis, Docker, TypeScript.",
            "Target Users & Expected Impact: Emergency nurses across 200 clinics reducing wait times by 45%.",
        ])
        doc = document_intelligence_agent.process(
            submission={
                "title": "ClinicTriage AI",
                "pptx_bytes_b64": base64.b64encode(pptx_bytes).decode(),
                "presentationFormat": "pptx",
            },
            submission_id="sub-pptx-1",
            submission_format="pptx",
        )
        assert doc.documentStatus == "processed"
        assert len(doc.slides) == 4
        assert [s.slideNumber for s in doc.slides] == [1, 2, 3, 4]
        assert doc.extractionQualityScore > 0.5

    def test_corrupted_pptx_handled_gracefully(self):
        import base64

        doc = document_intelligence_agent.process(
            submission={
                "title": "Corrupt Upload Test",
                "pptx_bytes_b64": base64.b64encode(b"NOT_A_VALID_ZIP_DECK").decode(),
                "presentationFormat": "pptx",
            },
            submission_id="sub-bad-1",
            submission_format="pptx",
        )
        assert doc.documentStatus == "failed"
        assert len(doc.processingErrors) > 0


class TestEightAgentPipelineAndEvidenceValidator:
    @pytest.mark.asyncio
    async def test_strong_fullstack_submission_evaluated_with_evidence(self):
        import base64

        pptx_bytes = _make_minimal_pptx_bytes([
            "Problem: University cafeterias waste 300kg of edible meals nightly while students face food insecurity.",
            "Proposed Solution & Innovation: CampusShare pairs thermal pickup windows with QR-verified volunteer handoffs.",
            "Technical Approach & Tech Stack: React frontend, Node.js REST API, PostgreSQL spatial queries, Redis locks.",
            "Target Users & Expected Impact: 40% measurable food waste reduction across 5 hostels.",
        ])
        res = await round1_multi_agent_evaluator.evaluate(
            submission={
                "title": "CampusShare",
                "pptx_bytes_b64": base64.b64encode(pptx_bytes).decode(),
                "presentationFormat": "pptx",
            },
            domain="Full-stack Development",
            team_id="team-1",
            submission_id="sub-1",
        )
        assert res["evaluationStatus"] == "completed"
        assert res["domain"] == "Full-stack Development"
        assert 0 <= res["overallScore"] <= 100
        assert len(res["agentOutputs"]) >= 6
        assert "extractionQuality" in res["confidenceBreakdown"]
        assert res["weightsValid"] is True
        assert res["evidenceValidation"]["antiHallucinationPassed"] is True

    @pytest.mark.asyncio
    async def test_model_development_uses_ml_rubric(self):
        import base64

        pptx_bytes = _make_minimal_pptx_bytes([
            "Problem Formulation: Predict inverter faults 48h prior using time-series telemetry.",
            "Model & Validation Methodology: XGBoost + LSTM compared via rolling chronological CV with F1 & PR-AUC metrics.",
            "Tech Stack & Feasibility: Python, PyTorch, scikit-learn, FastAPI inference endpoint under 50ms.",
            "Target Users & Impact: Solar plant operators minimizing downtime across 120MW sites.",
        ])
        res = await round1_multi_agent_evaluator.evaluate(
            submission={
                "title": "SolarFaultNet",
                "pptx_bytes_b64": base64.b64encode(pptx_bytes).decode(),
                "presentationFormat": "pptx",
            },
            domain="Model Development",
            team_id="team-ml",
            submission_id="sub-ml",
        )
        crit_keys = {c["key"] for c in res["criteria"]}
        assert "technical_methodology" in crit_keys
        assert res["domain"] == "Model Development"

    def test_evidence_validator_strips_hallucinated_slides(self):
        validator = EvidenceValidatorAgent()
        doc = DocumentIntelligenceResult(
            slides=[StructuredSlide(slideNumber=1, text="Real slide about water conservation.", extractionConfidence=0.9)],
            fullText="Real slide about water conservation.",
        )
        fake_assessment = AgentAssessment(
            agentName="Innovation Analyzer",
            focusArea="innovation",
            scoreOutOf10=8.0,
            reason="Novel water system",
            evidence=[
                SlideEvidence(slideNumber=1, excerpt="Real slide about water conservation", verified=True),
                SlideEvidence(slideNumber=99, excerpt="Fabricated slide 99 claim", verified=True),
            ],
            rawConfidence=0.9,
        )
        val_summary = validator.validate([fake_assessment], doc)
        assert val_summary["antiHallucinationPassed"] is False
        assert len(val_summary["unsupportedClaims"]) == 1
        assert len(fake_assessment.evidence) == 1
        assert fake_assessment.evidence[0].slideNumber == 1

    @pytest.mark.asyncio
    async def test_corrupt_deck_triggers_extraction_failure_exception_flag(self):
        import base64

        res = await round1_multi_agent_evaluator.evaluate(
            submission={
                "title": "Corrupted Deck",
                "pptx_bytes_b64": base64.b64encode(b"INVALID_PPTX").decode(),
                "presentationFormat": "pptx",
            },
            domain="Full-stack Development",
        )
        assert "extraction_failure" in res["exceptionFlags"]
        assert res["recommendation"] == "needs_manual_review"


class TestBlindBenchmarkAntiLeakage:
    @pytest.mark.asyncio
    async def test_excludes_train_and_unapproved_samples(self):
        samples = [
            {
                "sampleId": "train-1",
                "title": "Leaked Train Sample",
                "domain": "Full-stack Development",
                "datasetSplit": "train",
                "approvalStatus": "approved",
                "referenceOverallScore": 90,
                "extractedContent": "Slide 1: Train only sample",
            },
            {
                "sampleId": "pending-1",
                "title": "Unapproved Blind Sample",
                "domain": "Full-stack Development",
                "datasetSplit": "blind_test",
                "approvalStatus": "pending",
                "referenceOverallScore": 80,
                "extractedContent": "Slide 1: Pending review sample",
            },
            {
                "sampleId": "blind-ok-1",
                "title": "Approved Blind Sample 1",
                "domain": "Full-stack Development",
                "datasetSplit": "blind_test",
                "approvalStatus": "approved",
                "referenceOverallScore": 72,
                "slides": [
                    {"slideNumber": 1, "text": "Problem: Logistics delay costs SMEs 20% margin."},
                    {"slideNumber": 2, "text": "Solution: React + Node.js route optimizer using PostgreSQL + Redis."},
                    {"slideNumber": 3, "text": "Expected Impact: 18% fuel reduction in pilot."},
                ],
                "extractedContent": "Problem: Logistics delay. Solution: React Node PostgreSQL. Impact: 18% reduction.",
            },
            {
                "sampleId": "blind-ok-2",
                "title": "Approved Blind Sample 2",
                "domain": "Full-stack Development",
                "datasetSplit": "blind_test",
                "approvalStatus": "approved",
                "referenceOverallScore": 45,
                "slides": [{"slideNumber": 1, "text": "A simple app idea without details."}],
                "extractedContent": "A simple app idea without details.",
            },
        ]
        res = await run_blind_benchmark(
            samples=samples,
            acceptance_thresholds={
                "maxMeanAbsoluteError": 45.0,
                "minRankCorrelation": -1.0,
                "maxFalseQualificationRate": 1.0,
                "maxFalseRejectionRate": 1.0,
                "minEvidenceValidityRate": 0.0,
            },
        )
        assert res["success"] is True
        assert res["sampleCount"] == 2
        assert len(res["excludedSamples"]) == 2
        assert res["metrics"]["meanAbsoluteError"] is not None
        assert res["metrics"]["spearmanRankCorrelation"] is not None
