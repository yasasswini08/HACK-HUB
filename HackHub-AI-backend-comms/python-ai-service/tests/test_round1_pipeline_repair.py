"""
HackHub AI — Round 1 End-to-End Evaluation Pipeline Repair Tests
Covers:
  - Image-heavy PPTX -> unsupported_ocr (distinct from blank/empty decks)
  - Blank PPTX -> empty
  - Hyperlink + multilingual (Telugu + English) PPTX extraction
  - Scanned/image PDF without OCR binaries -> unsupported_ocr preserved through DocIntel & 7-agent gate
  - Mocked OCR binaries path -> OCR runs cleanly when tools exist
  - Gated 7-agent response returns None (NOT 0.0) for overallScore, confidence, and criterion scores,
    and explicitly marks Agents 1 (failed), 2-6 (skipped_extraction_failed), 7 (blocked_by_extraction_failure)
  - Deterministic rubric scorer distinguishes evaluated 0.0 from unassessed None
  - Unified extraction contract fields present on DocumentIntelligenceResult
"""
import base64
import io
from unittest.mock import patch

import pytest
from pptx import Presentation
from pptx.util import Inches
from PIL import Image

from app.services.idea_evaluation.submission_extractor import submission_extractor
from app.services.idea_evaluation.document_intelligence import (
    document_intelligence_agent,
    StructuredSlide,
)
from app.services.idea_evaluation.multi_agent_idea_evaluator import round1_multi_agent_evaluator
from app.services.idea_evaluation.rubric_scorer import compute_deterministic_normalized_score


RUBRIC = [
    {"key": "problem_understanding", "name": "Problem Understanding", "weight": 20, "mandatory": True, "passingScore": 4},
    {"key": "innovation", "name": "Innovation", "weight": 20, "mandatory": False, "passingScore": 0},
    {"key": "technical_feasibility", "name": "Technical Feasibility", "weight": 25, "mandatory": True, "passingScore": 4},
    {"key": "solution_quality", "name": "Solution Quality", "weight": 20, "mandatory": False, "passingScore": 0},
    {"key": "expected_impact", "name": "Expected Impact", "weight": 15, "mandatory": False, "passingScore": 0},
]

PROBLEM = {
    "_id": "ps_r1_repair",
    "code": "PS-FS-01",
    "title": "Smart Campus Energy Analytics",
    "domain": "Full-stack Development",
    "description": "Monitor campus electricity usage and alert facility managers on anomalies.",
}


def _make_image_only_pptx() -> bytes:
    img_buf = io.BytesIO()
    Image.new("RGB", (64, 64), color=(30, 120, 200)).save(img_buf, format="PNG")
    img_buf.seek(0)

    prs = Presentation()
    slide = prs.slides.add_slide(prs.slide_layouts[6])
    slide.shapes.add_picture(img_buf, Inches(1), Inches(1), width=Inches(4))
    out = io.BytesIO()
    prs.save(out)
    return out.getvalue()


def _make_multilingual_hyperlink_pptx() -> bytes:
    prs = Presentation()
    slide = prs.slides.add_slide(prs.slide_layouts[1])
    slide.shapes.title.text = "Problem Statement: విద్యుత్ పొదుపు (Campus Energy)"
    tf = slide.placeholders[1].text_frame
    p = tf.paragraphs[0]
    r = p.add_run()
    r.text = "Live Dashboard Architecture Diagram"
    r.hyperlink.address = "https://energy.example.org/architecture"
    out = io.BytesIO()
    prs.save(out)
    return out.getvalue()


def _make_scanned_image_pdf_bytes() -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (640, 480), color=(240, 240, 245)).save(buf, format="PDF", resolution=100.0)
    return buf.getvalue()


@pytest.mark.asyncio
async def test_image_heavy_pptx_reports_unsupported_ocr_and_null_score(monkeypatch):
    from app.core.config import settings
    monkeypatch.setattr(settings, "OCR_ENABLED", False)
    pptx_bytes = _make_image_only_pptx()
    b64 = base64.b64encode(pptx_bytes).decode("ascii")

    res = await round1_multi_agent_evaluator.evaluate(
        submission={
            "title": "Image Deck",
            "pptx_bytes_b64": b64,
            "presentationFormat": "pptx",
            "presentationFileName": "canva_images_only.pptx",
        },
        problem_statement=PROBLEM,
        criteria=RUBRIC,
        domain="Full-stack Development",
        team_id="t-img-pptx",
        submission_id="s-img-pptx",
    )

    assert res["extractionFailed"] is True
    assert res["extractionStatus"] == "unsupported_ocr"
    assert res["isScored"] is False
    assert res["overallScore"] is None
    assert res["confidence"] is None
    assert res["evaluationCompleteness"] == "not_assessed"
    assert "unsupported_ocr" in res["exceptionFlags"]
    assert all(c["score"] is None and c["weightedScore"] is None and c["status"] == "not_assessed" for c in res["criteria"])

    assert len(res["agentOutputs"]) == 7
    assert res["agentOutputs"][0]["status"] == "failed"
    assert res["agentOutputs"][0]["scoreOutOf10"] is None
    for ag in res["agentOutputs"][1:6]:
        assert ag["status"] == "skipped_extraction_failed"
        assert ag["scoreOutOf10"] is None
    assert res["agentOutputs"][6]["status"] == "blocked_by_extraction_failure"
    assert res["evidenceValidation"]["status"] == "blocked_by_extraction_failure"
    assert res["evidenceValidation"]["antiHallucinationPassed"] is False

    di = res["documentIntelligence"]
    assert di["imageCount"] >= 1
    assert di["textAvailable"] is False
    assert di["extractionMethod"] == "python-pptx"
    assert isinstance(di["processingDurationMs"], int)


def _make_image_only_pptx_with_links(links, bare_url_textbox=False) -> bytes:
    img_buf = io.BytesIO()
    Image.new("RGB", (64, 64), color=(15, 80, 160)).save(img_buf, format="PNG")
    prs = Presentation()
    for idx, href in enumerate(links):
        slide = prs.slides.add_slide(prs.slide_layouts[6])
        img_buf.seek(0)
        pic = slide.shapes.add_picture(img_buf, Inches(1), Inches(1), width=Inches(4))
        pic.click_action.hyperlink.address = href
        if bare_url_textbox and idx == 0:
            tb = slide.shapes.add_textbox(Inches(1), Inches(5), Inches(6), Inches(0.5))
            tb.text_frame.text = href
    out = io.BytesIO()
    prs.save(out)
    return out.getvalue()


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "links,bare_url_textbox",
    [
        (["https://canva.example/one-link-deck"], False),
        (["https://canva.example/link-1", "https://github.example/link-2"], True),
    ],
)
async def test_image_only_pptx_with_hyperlinks_blocked_as_unsupported_ocr(links, bare_url_textbox, monkeypatch):
    from app.core.config import settings
    monkeypatch.setattr(settings, "OCR_ENABLED", False)
    pptx_bytes = _make_image_only_pptx_with_links(links, bare_url_textbox=bare_url_textbox)
    res = await round1_multi_agent_evaluator.evaluate(
        submission={
            "title": "Canva Image Deck",
            "pptx_bytes_b64": base64.b64encode(pptx_bytes).decode("ascii"),
            "presentationFormat": "pptx",
            "presentationFileName": "canva_links.pptx",
        },
        problem_statement=PROBLEM,
        criteria=RUBRIC,
        domain="Full-stack Development",
        team_id="t-canva-links",
        submission_id="s-canva-links",
    )
    assert res["extractionFailed"] is True
    assert res["extractionStatus"] == "unsupported_ocr"
    assert res["isScored"] is False
    assert res["overallScore"] is None
    assert res["confidence"] is None
    assert res["documentIntelligence"]["fullText"] == ""
    assert res["documentIntelligence"]["imageCount"] >= 1
    assert res["agentOutputs"][6]["status"] == "blocked_by_extraction_failure"
    assert res["evidenceValidation"]["status"] == "blocked_by_extraction_failure"
    assert res["evidenceValidation"]["antiHallucinationPassed"] is False


def test_text_pptx_with_embedded_url_in_prose_preserved():
    prs = Presentation()
    slide = prs.slides.add_slide(prs.slide_layouts[1])
    slide.shapes.title.text = "Problem Statement: Energy Telemetry"
    slide.placeholders[1].text_frame.text = (
        "Proposed Solution: Real-time campus monitoring API at https://api.energy.example.org/v1 using FastAPI."
    )
    out = io.BytesIO()
    prs.save(out)
    ext = submission_extractor.extract(
        {
            "title": "Prose With URL",
            "pptx_bytes": out.getvalue(),
            "presentationFormat": "pptx",
            "presentationFileName": "prose_url.pptx",
        }
    )
    assert ext.success is True
    assert ext.extraction_status == "completed"
    assert "https://api.energy.example.org/v1" in ext.full_text
    assert "Real-time campus monitoring API" in ext.full_text


def test_multilingual_and_hyperlink_pptx_extracted():
    pptx_bytes = _make_multilingual_hyperlink_pptx()
    ext = submission_extractor.extract(
        {
            "title": "Energy Deck",
            "pptx_bytes": pptx_bytes,
            "presentationFormat": "pptx",
            "presentationFileName": "energy_te.pptx",
        }
    )
    assert ext.success is True
    assert "విద్యుత్ పొదుపు" in ext.full_text
    assert "https://energy.example.org/architecture" in ext.full_text
    assert ext.extraction_method == "python-pptx"


@pytest.mark.asyncio
async def test_scanned_pdf_without_ocr_preserves_unsupported_ocr_and_gates_agents(monkeypatch):
    from app.core.config import settings
    monkeypatch.setattr(settings, "OCR_ENABLED", False)
    pdf_bytes = _make_scanned_image_pdf_bytes()
    with patch("app.services.idea_evaluation.submission_extractor.shutil.which", return_value=None), patch(
        "app.services.idea_evaluation.document_intelligence.shutil.which", return_value=None
    ), patch("app.services.idea_evaluation.ocr_service.shutil.which", return_value=None):
        res = await round1_multi_agent_evaluator.evaluate(
            submission={
                "title": "Robotics Db & Db",
                "pdf_bytes_b64": base64.b64encode(pdf_bytes).decode("ascii"),
                "presentationFormat": "pdf",
                "presentationFileName": "Robotics Db & Db.pdf",
            },
            problem_statement=PROBLEM,
            criteria=RUBRIC,
            domain="Full-stack Development",
            team_id="t-scan-pdf",
            submission_id="s-scan-pdf",
        )

    assert res["extractionFailed"] is True
    assert res["extractionStatus"] == "unsupported_ocr"
    assert res["isScored"] is False
    assert res["overallScore"] is None
    assert res["confidence"] is None
    assert res["evaluationCompleteness"] == "not_assessed"
    assert "unsupported_ocr" in res["exceptionFlags"]
    assert res["agentOutputs"][6]["status"] == "blocked_by_extraction_failure"
    assert res["evidenceValidation"]["status"] == "blocked_by_extraction_failure"
    assert res["evidenceValidation"]["antiHallucinationPassed"] is False
    di = res["documentIntelligence"]
    assert di["extractionStatus"] == "unsupported_ocr"
    assert di["ocrAvailable"] is False
    assert di["ocrAttempted"] is False
    assert di["imageCount"] >= 1
    assert res["presentationCompleteness"]["notAssessedCount"] == 7


def test_scanned_pdf_runs_ocr_when_tools_available(monkeypatch):
    from app.core.config import settings
    from app.services.idea_evaluation.ocr_service import (
        managed_ocr_service,
        OCRDocumentResult,
        OCRPageResult,
    )

    monkeypatch.setattr(settings, "OCR_ENABLED", True)
    monkeypatch.setattr(settings, "OCR_PROVIDER", "tesseract")
    pdf_bytes = _make_scanned_image_pdf_bytes()
    fake_ocr_doc = OCRDocumentResult(
        documentId="scanned.pdf",
        activated=True,
        provider="tesseract",
        model="tesseract-local",
        status="ocr_completed",
        pages=[
            OCRPageResult(
                documentId="scanned.pdf",
                pageNumber=1,
                sourceKind="pdf_page",
                extractedText=(
                    "Problem Statement: Campus energy wastage is high. "
                    "Proposed Solution: Smart IoT meter dashboard using React, FastAPI, PostgreSQL."
                ),
                diagramDescriptions=["OCR extracted from scanned PDF page"],
                extractionMethod="tesseract_ocr",
                confidence=None,
                status="completed",
            )
        ],
        pagesRequiringOcr=[1],
        pagesProcessedWithOcr=[1],
    )
    with patch("app.services.idea_evaluation.ocr_service.shutil.which", return_value="/usr/bin/mock"), patch.object(
        managed_ocr_service, "_run_tesseract_pdf", return_value=fake_ocr_doc
    ):
        di = document_intelligence_agent.process(
            {
                "title": "OCR Deck",
                "pdf_bytes": pdf_bytes,
                "presentationFormat": "pdf",
                "presentationFileName": "scanned.pdf",
            },
            submission_id="sub-ocr",
        )

    assert di.documentStatus in ("processed", "partial")
    assert di.ocrAvailable is True
    assert di.ocrAttempted is True
    assert di.ocrProvider == "tesseract"
    assert di.textAvailable is True
    assert "Smart IoT meter dashboard" in di.fullText
    assert di.metadata["extractionMethod"] == "tesseract_ocr"


def test_rubric_scorer_distinguishes_not_assessed_none_from_real_zero():
    unassessed = compute_deterministic_normalized_score(
        [{"key": c["key"], "name": c["name"], "score": None, "status": "not_assessed"} for c in RUBRIC],
        RUBRIC,
        scoring_scale=10.0,
    )
    assert unassessed["overallScore"] is None
    assert unassessed["weightedCriterionConfidence"] is None
    assert all(c["weightedScore"] is None for c in unassessed["criteria"])

    real_zero = compute_deterministic_normalized_score(
        [{"key": c["key"], "name": c["name"], "score": 0.0, "confidence": 0.9} for c in RUBRIC],
        RUBRIC,
        scoring_scale=10.0,
    )
    assert real_zero["overallScore"] == 0.0
    assert real_zero["weightedCriterionConfidence"] == 0.9
    assert all(c["weightedScore"] == 0.0 for c in real_zero["criteria"])
