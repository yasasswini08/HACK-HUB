"""
HackHub AI — Comprehensive Production OCR & Visual Understanding Pipeline Tests

Covers all 14 mandatory test categories:
  1. Normal text-based PPTX (zero OCR API calls, native extraction only)
  2. Image-only PPTX (Gemini Vision OCR -> 7-agent evaluation succeeds)
  3. Canva-style image-heavy PPTX + hyperlinks (OCR extracts content; disabled fails closed)
  4. Mixed PPTX (native prose slide + image/diagram slide -> selective per-slide OCR only)
  5. Text-based PDF (zero OCR calls)
  6. Scanned PDF (mini-PDF slicing -> Gemini Vision OCR -> 7-agent evaluation)
  7. Mixed text + image PDF (only scanned/diagram pages OCR'd, order preserved)
  8. Image-heavy PDF with architecture/flowchart visual descriptions
  9. Telugu + English bilingual OCR content & RequirementAnalyzer Telugu tokenization
  10. Corrupted & password-protected PDF/PPTX (fail closed BEFORE OCR)
  11. OCR timeout -> ocr_timeout fail-closed (overallScore is None)
  12. OCR HTTP 429 rate-limit / quota exhaustion -> ocr_rate_limited fail-closed
  13. Empty OCR output & unsupported_language -> fail-closed
  14. Partial OCR failure -> ocr_partial with accurate processed/failed page attribution
  15. Privacy safeguard (OCR_DATA_DISCLOSURE_ACCEPTED=False) & pixel-bomb guard (>25M px)
  16. Real Gemini Vision provider end-to-end test (opt-in via RUN_REAL_GEMINI_OCR_TESTS=1)
"""
from __future__ import annotations

import base64
import io
import json
import os
import resource
import time
from typing import Any, Dict, List
from unittest.mock import patch

import httpx
import pypdf
import pytest
from PIL import Image, ImageDraw, ImageFont
from pptx import Presentation
from pptx.util import Inches

from app.core.config import settings
from app.services.idea_evaluation.document_intelligence import document_intelligence_agent
from app.services.idea_evaluation.multi_agent_idea_evaluator import round1_multi_agent_evaluator
from app.services.idea_evaluation.ocr_service import (
    managed_ocr_service,
    normalize_image_for_ocr,
)
from app.services.idea_evaluation.requirement_analyzer import _tokenize_meaningful
from app.services.idea_evaluation.submission_extractor import submission_extractor


PROBLEM = {
    "_id": "ps_ocr_comprehensive",
    "code": "PS-ENERGY-01",
    "title": "Smart Campus Energy Telemetry & Anomaly Alerting",
    "domain": "Full-stack Development",
    "description": (
        "Universities waste electricity due to blind feeder circuits and HVAC schedules. "
        "Build a smart campus energy monitoring platform using IoT smart meters, FastAPI ingestion, "
        "TimescaleDB time-series storage, React anomaly dashboard, and facility manager escalation alerts."
    ),
    "constraints": "Must support sub-minute feeder telemetry and alert within 30 seconds of anomalies.",
    "objectives": [
        "Continuously monitor electricity load per hostel and academic block",
        "Detect peak wastage anomalies and notify facility engineers",
    ],
    "expectedOutcome": "Reduce campus peak demand wastage by 20% within one semester.",
}

RUBRIC = [
    {"key": "problem_understanding", "name": "Problem Understanding", "weight": 20, "mandatory": True, "passingScore": 4},
    {"key": "innovation", "name": "Innovation", "weight": 20, "mandatory": False, "passingScore": 0},
    {"key": "technical_feasibility", "name": "Technical Feasibility", "weight": 25, "mandatory": True, "passingScore": 4},
    {"key": "solution_quality", "name": "Solution Quality", "weight": 20, "mandatory": False, "passingScore": 0},
    {"key": "expected_impact", "name": "Expected Impact", "weight": 15, "mandatory": False, "passingScore": 0},
]


def _load_font(size: int = 24, telugu: bool = False):
    candidates = (
        [
            "/System/Library/Fonts/KohinoorTelugu.ttc",
            "/System/Library/Fonts/Supplemental/KohinoorTelugu.ttc",
        ]
        if telugu
        else [
            "/System/Library/Fonts/Helvetica.ttc",
            "/System/Library/Fonts/Supplemental/Arial.ttf",
            "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        ]
    )
    for path in candidates:
        if os.path.exists(path):
            try:
                return ImageFont.truetype(path, size=size)
            except Exception:
                pass
    try:
        return ImageFont.load_default(size=size)
    except Exception:
        return ImageFont.load_default()


def _render_slide_png(
    lines: List[str],
    *,
    bg=(255, 255, 255),
    fg=(20, 28, 45),
    draw_boxes: bool = False,
    telugu: bool = False,
) -> bytes:
    img = Image.new("RGB", (1000, 560), color=bg)
    draw = ImageDraw.Draw(img)
    font_title = _load_font(28, telugu=telugu)
    font_body = _load_font(20, telugu=telugu)

    y = 32
    for idx, line in enumerate(lines):
        draw.text((40, y), line, fill=fg, font=font_title if idx == 0 else font_body)
        y += 44 if idx == 0 else 34

    if draw_boxes:
        # Draw a legible architecture flowchart box diagram
        draw.rectangle([40, 330, 260, 420], outline=(30, 100, 200), width=3)
        draw.text((55, 360), "MQTT Smart Meters", fill=(30, 100, 200), font=font_body)
        draw.line([260, 375, 340, 375], fill=(30, 100, 200), width=3)
        draw.rectangle([340, 330, 600, 420], outline=(20, 140, 90), width=3)
        draw.text((358, 360), "FastAPI + TimescaleDB", fill=(20, 140, 90), font=font_body)
        draw.line([600, 375, 680, 375], fill=(20, 140, 90), width=3)
        draw.rectangle([680, 330, 950, 420], outline=(200, 80, 30), width=3)
        draw.text((695, 360), "React Alert Console", fill=(200, 80, 30), font=font_body)

    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def _make_pptx_from_images(slides_imgs: List[bytes], hyperlinks: List[str] | None = None) -> bytes:
    prs = Presentation()
    for idx, png in enumerate(slides_imgs):
        slide = prs.slides.add_slide(prs.slide_layouts[6])
        pic = slide.shapes.add_picture(io.BytesIO(png), Inches(0.5), Inches(0.5), width=Inches(8.5))
        if hyperlinks and idx < len(hyperlinks) and hyperlinks[idx]:
            pic.click_action.hyperlink.address = hyperlinks[idx]
    out = io.BytesIO()
    prs.save(out)
    return out.getvalue()


def _make_pdf_from_images(images_bytes: List[bytes]) -> bytes:
    pil_imgs = [Image.open(io.BytesIO(b)).convert("RGB") for b in images_bytes]
    out = io.BytesIO()
    pil_imgs[0].save(out, format="PDF", save_all=True, append_images=pil_imgs[1:], resolution=120.0)
    for im in pil_imgs:
        im.close()
    return out.getvalue()


def _make_text_pdf_bytes(pages_text: List[str]) -> bytes:
    writer = pypdf.PdfWriter()
    for txt in pages_text:
        page = writer.add_blank_page(width=612, height=792)
        font_dict = pypdf.generic.DictionaryObject({
            pypdf.generic.NameObject("/Type"): pypdf.generic.NameObject("/Font"),
            pypdf.generic.NameObject("/Subtype"): pypdf.generic.NameObject("/Type1"),
            pypdf.generic.NameObject("/BaseFont"): pypdf.generic.NameObject("/Helvetica"),
        })
        font_ref = writer._add_object(font_dict)
        page[pypdf.generic.NameObject("/Resources")] = pypdf.generic.DictionaryObject({
            pypdf.generic.NameObject("/Font"): pypdf.generic.DictionaryObject({
                pypdf.generic.NameObject("/F1"): font_ref,
            })
        })
        safe = txt.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
        lines = [safe[i:i + 78] for i in range(0, len(safe), 78)]
        ops = ["BT /F1 11 Tf 40 730 Td"]
        for i, ln in enumerate(lines):
            if i > 0:
                ops.append("0 -16 Td")
            ops.append(f"({ln}) Tj")
        ops.append("ET")
        stream = pypdf.generic.DecodedStreamObject()
        stream.set_data("\n".join(ops).encode("latin1", errors="ignore"))
        page[pypdf.generic.NameObject("/Contents")] = writer._add_object(stream)
    out = io.BytesIO()
    writer.write(out)
    return out.getvalue()


def _make_gemini_json_response(pages_payload: List[Dict[str, Any]], prompt_tok: int = 320, cand_tok: int = 110):
    body = {
        "candidates": [
            {
                "content": {
                    "parts": [
                        {"text": json.dumps({"pages": pages_payload})}
                    ]
                }
            }
        ],
        "usageMetadata": {
            "promptTokenCount": prompt_tok,
            "candidatesTokenCount": cand_tok,
            "totalTokenCount": prompt_tok + cand_tok,
        },
    }
    return httpx.Response(200, json=body)


def _mock_gemini_env(monkeypatch):
    monkeypatch.setattr(settings, "OCR_ENABLED", True)
    monkeypatch.setattr(settings, "OCR_PROVIDER", "gemini")
    monkeypatch.setattr(settings, "OCR_GEMINI_MODEL", "gemini-3.1-flash-lite")
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "test-gemini-key")
    monkeypatch.setattr(settings, "OCR_DATA_DISCLOSURE_ACCEPTED", True)
    monkeypatch.setattr(settings, "OCR_MAX_RETRIES", 1)
    monkeypatch.setattr(settings, "OCR_RETRY_BASE_SECONDS", 0.05)


# ─── Test 1: Normal Text PPTX skips OCR completely ──────────────────────────────
@pytest.mark.asyncio
async def test_text_pptx_skips_ocr_api_calls(monkeypatch):
    _mock_gemini_env(monkeypatch)
    prs = Presentation()
    s1 = prs.slides.add_slide(prs.slide_layouts[1])
    s1.shapes.title.text = "Problem Statement: Campus Electricity Wastage"
    s1.placeholders[1].text_frame.text = (
        "Hostel blocks waste 28% electricity off-hours because feeder meters lack real-time anomaly telemetry. "
        "Target users are campus estate engineers needing 30-second overload and waste alerts."
    )
    s2 = prs.slides.add_slide(prs.slide_layouts[1])
    s2.shapes.title.text = "Proposed Solution & Tech Stack"
    s2.placeholders[1].text_frame.text = (
        "We deploy ESP32 Modbus smart-meter gateways publishing MQTT packets into FastAPI and TimescaleDB, "
        "paired with a React alert dashboard and Twilio escalation webhooks. Pilots reduce peak waste by 22%."
    )
    out = io.BytesIO()
    prs.save(out)

    calls = []
    with patch.object(managed_ocr_service, "_call_gemini_ocr_parts", side_effect=lambda *a, **k: calls.append(a)):
        res = await round1_multi_agent_evaluator.evaluate(
            submission={
                "title": "Native Energy Deck",
                "pptx_bytes_b64": base64.b64encode(out.getvalue()).decode("ascii"),
                "presentationFormat": "pptx",
                "presentationFileName": "native.pptx",
            },
            problem_statement=PROBLEM,
            criteria=RUBRIC,
            domain="Full-stack Development",
            team_id="t-native-pptx",
        )

    assert len(calls) == 0
    assert res["extractionFailed"] is False
    assert res["evaluationStatus"] in ("completed", "partial")
    assert len(res["agentOutputs"]) == 7
    assert res["overallScore"] is not None
    di = res["documentIntelligence"]
    assert di["nativeExtractionCompleted"] is True
    assert di["ocrActivated"] is False
    assert di["ocrStatus"] == "not_needed"


# ─── Test 2 & 3: Image-Only & Canva PPTX with Gemini OCR ──────────────────────
@pytest.mark.asyncio
async def test_image_only_canva_pptx_evaluated_with_gemini_vision_ocr(monkeypatch):
    _mock_gemini_env(monkeypatch)
    slide1_img = _render_slide_png([
        "Problem Statement: Campus Feeder Blind Spots",
        "Academic blocks waste 25% power after hours without meter alerts.",
        "Target users: Estate engineers monitoring 14 substations.",
    ], bg=(20, 40, 80), fg=(255, 255, 255))
    slide2_img = _render_slide_png([
        "Proposed Solution & Tech Architecture",
        "Stack: FastAPI + TimescaleDB + React + MQTT ESP32 Sensors.",
        "Expected Impact: 20% reduction in campus peak kWh wastage.",
    ], draw_boxes=True)
    pptx_bytes = _make_pptx_from_images(
        [slide1_img, slide2_img],
        hyperlinks=["https://canva.example/campus-energy-design", ""],
    )

    mock_pages = [
        {
            "page_number": 1,
            "has_readable_content": True,
            "language": "en",
            "extracted_text": (
                "Problem Statement: Campus Feeder Blind Spots. Academic blocks waste 25% power after hours "
                "without meter alerts. Target users are estate engineers monitoring 14 substations."
            ),
            "headings": ["Problem Statement: Campus Feeder Blind Spots"],
            "tables": [],
            "diagram_description": "Canva title slide displaying electrical feeder audit metrics.",
            "confidence": 0.91,
            "status": "completed",
            "warnings": [],
        },
        {
            "page_number": 2,
            "has_readable_content": True,
            "language": "en",
            "extracted_text": (
                "Proposed Solution: FastAPI + TimescaleDB + React dashboard with MQTT ESP32 sensors. "
                "Sub-30s anomaly detection alerts reduce peak wastage by 20%."
            ),
            "headings": ["Proposed Solution & Tech Architecture"],
            "tables": [["Component", "Technology"], ["Ingestion", "FastAPI MQTT"], ["Storage", "TimescaleDB"]],
            "diagram_description": "Dataflow: MQTT Smart Meters -> FastAPI + TimescaleDB -> React Alert Console.",
            "confidence": 0.89,
            "status": "completed",
            "warnings": [],
        },
    ]

    with patch("app.services.idea_evaluation.ocr_service.httpx.Client.post", return_value=_make_gemini_json_response(mock_pages)):
        res = await round1_multi_agent_evaluator.evaluate(
            submission={
                "title": "Canva Energy Deck",
                "pptx_bytes_b64": base64.b64encode(pptx_bytes).decode("ascii"),
                "presentationFormat": "pptx",
                "presentationFileName": "canva_energy.pptx",
            },
            problem_statement=PROBLEM,
            criteria=RUBRIC,
            domain="Full-stack Development",
            team_id="t-canva-ocr",
        )

    assert res["extractionFailed"] is False
    assert res["evaluationStatus"] in ("completed", "partial")
    assert len(res["agentOutputs"]) == 7
    assert isinstance(res["overallScore"], (int, float))
    assert res["overallScore"] > 0
    di = res["documentIntelligence"]
    assert di["ocrActivated"] is True
    assert di["ocrStatus"] == "ocr_completed"
    assert di["ocrProvider"] == "gemini"
    assert di["pagesRequiringOcr"] == [1, 2]
    assert di["pagesProcessedWithOcr"] == [1, 2]
    assert di["ocrTokenUsage"]["totalTokens"] == 430
    assert di["slides"][0]["extractionMethod"] == "gemini_vision_ocr"
    assert di["slides"][0]["ocrConfidence"] == 0.91
    assert di["slides"][1]["diagramDescriptions"]
    assert res["evidenceValidation"]["antiHallucinationPassed"] is True


# ─── Test 4: Mixed PPTX calls OCR ONLY on sparse image slide ──────────────────
def test_mixed_pptx_runs_selective_ocr_only_on_diagram_slide(monkeypatch):
    _mock_gemini_env(monkeypatch)
    prs = Presentation()
    s1 = prs.slides.add_slide(prs.slide_layouts[1])
    s1.shapes.title.text = "Problem & Objectives"
    s1.placeholders[1].text_frame.text = (
        "Universities lose 25% energy off-hours across labs and hostels due to lack of feeder visibility. "
        "Our solution uses continuous IoT monitoring, FastAPI ingestion, and alert thresholds for campus teams."
    )
    s2 = prs.slides.add_slide(prs.slide_layouts[6])
    s2.shapes.add_picture(io.BytesIO(_render_slide_png(["Architecture Flow"], draw_boxes=True)), Inches(0.5), Inches(0.5), width=Inches(8))
    out = io.BytesIO()
    prs.save(out)

    requested_batches: List[List[int]] = []

    def fake_post(url, headers=None, json=None, timeout=None):
        texts = [p.get("text", "") for p in json["contents"][0]["parts"] if isinstance(p, dict) and "text" in p]
        requested_batches.append([t for t in texts if t.startswith("Slide ")])
        return _make_gemini_json_response([
            {
                "page_number": 2,
                "has_readable_content": True,
                "language": "en",
                "extracted_text": "Pipeline flows from MQTT Smart Meters to FastAPI and TimescaleDB.",
                "headings": ["Architecture Flow"],
                "tables": [],
                "diagram_description": "MQTT Smart Meters -> FastAPI + TimescaleDB -> React Alert Console",
                "confidence": 0.9,
                "status": "completed",
                "warnings": [],
            }
        ])

    with patch("app.services.idea_evaluation.ocr_service.httpx.Client.post", side_effect=fake_post):
        di = document_intelligence_agent.process({
            "title": "Mixed PPTX",
            "pptx_bytes": out.getvalue(),
            "presentationFormat": "pptx",
            "presentationFileName": "mixed.pptx",
        })

    assert requested_batches == [["Slide 2:"]]
    assert di.pagesRequiringOcr == [2]
    assert di.pagesProcessedWithOcr == [2]
    assert di.ocrStatus == "ocr_completed"
    assert di.slides[0].extractionMethod == "native_text"
    assert di.slides[1].extractionMethod == "gemini_vision_ocr"
    assert "[Slide 1]" in di.fullText and "[Slide 2]" in di.fullText


# ─── Test 5, 6, 7, 8: Text PDF, Scanned PDF, Mixed PDF, Flowchart PDF ─────────
def test_text_pdf_skips_ocr(monkeypatch):
    _mock_gemini_env(monkeypatch)
    pdf_bytes = _make_text_pdf_bytes([
        "Problem Statement: Campus energy wastage across hostel blocks due to manual switching. "
        "Proposed Solution: Smart IoT meter telemetry with FastAPI and React alert console."
    ])
    with patch("app.services.idea_evaluation.ocr_service.httpx.Client.post") as mock_post:
        di = document_intelligence_agent.process({
            "title": "Text PDF",
            "pdf_bytes": pdf_bytes,
            "presentationFormat": "pdf",
            "presentationFileName": "text_only.pdf",
        })
    assert mock_post.call_count == 0
    assert di.ocrActivated is False
    assert di.ocrStatus == "not_needed"
    assert di.nativeExtractionCompleted is True


@pytest.mark.asyncio
async def test_scanned_pdf_and_mixed_pdf_selective_ocr(monkeypatch):
    _mock_gemini_env(monkeypatch)
    # Mixed PDF: Page 1 native text (> 60 chars, no image), Page 2 scanned image diagram
    writer = pypdf.PdfWriter()
    p1_reader = pypdf.PdfReader(io.BytesIO(_make_text_pdf_bytes([
        "Problem Statement: Campus labs consume idle HVAC energy at night. Facility teams lack sub-meter telemetry."
    ])))
    writer.add_page(p1_reader.pages[0])
    img_pdf = _make_pdf_from_images([_render_slide_png(["System Architecture Flowchart"], draw_boxes=True)])
    writer.add_page(pypdf.PdfReader(io.BytesIO(img_pdf)).pages[0])
    mixed_buf = io.BytesIO()
    writer.write(mixed_buf)

    sent_mini_pdfs: List[int] = []

    def fake_post(url, headers=None, json=None, timeout=None):
        pdf_parts = [
            p for p in json["contents"][0]["parts"]
            if isinstance(p, dict) and p.get("inlineData", {}).get("mimeType") == "application/pdf"
        ]
        for pp in pdf_parts:
            sub_pdf = base64.b64decode(pp["inlineData"]["data"])
            sent_mini_pdfs.append(len(pypdf.PdfReader(io.BytesIO(sub_pdf)).pages))
        # Return positional page_number=1 in mini-PDF; ocr_service must remap to global page 2!
        return _make_gemini_json_response([
            {
                "page_number": 1,
                "has_readable_content": True,
                "language": "en",
                "extracted_text": "Proposed Solution: Edge MQTT meters stream telemetry to FastAPI, TimescaleDB, and React console.",
                "headings": ["System Architecture Flowchart"],
                "tables": [],
                "diagram_description": "Architecture block diagram: MQTT Smart Meters -> FastAPI + TimescaleDB -> React Alert Console.",
                "confidence": 0.88,
                "status": "completed",
                "warnings": [],
            }
        ])

    with patch("app.services.idea_evaluation.ocr_service.httpx.Client.post", side_effect=fake_post):
        res = await round1_multi_agent_evaluator.evaluate(
            submission={
                "title": "Mixed Energy PDF",
                "pdf_bytes_b64": base64.b64encode(mixed_buf.getvalue()).decode("ascii"),
                "presentationFormat": "pdf",
                "presentationFileName": "mixed.pdf",
            },
            problem_statement=PROBLEM,
            criteria=RUBRIC,
            domain="Full-stack Development",
            team_id="t-mixed-pdf",
        )

    assert sent_mini_pdfs == [1]  # Only page 2 sliced & uploaded!
    di = res["documentIntelligence"]
    assert di["ocrActivated"] is True
    assert di["pagesRequiringOcr"] == [2]
    assert di["pagesProcessedWithOcr"] == [2]
    assert "[Page 1]" in di["fullText"] and "[Page 2]" in di["fullText"]
    assert "Architecture block diagram" in di["fullText"]
    assert res["extractionFailed"] is False and res["evaluationStatus"] in ("completed", "partial") and res["overallScore"] is not None


# ─── Test 9: Telugu + English Multilingual OCR & RequirementAnalyzer ──────────
def test_telugu_ocr_and_requirement_tokenization(monkeypatch):
    _mock_gemini_env(monkeypatch)
    img_bytes = _render_slide_png(["Problem: విద్యుత్ పొదుపు (Campus Energy)", "సొల్యూషన్: FastAPI + IoT"])
    pptx_bytes = _make_pptx_from_images([img_bytes])

    mock_pages = [
        {
            "page_number": 1,
            "has_readable_content": True,
            "language": "te,en",
            "extracted_text": (
                "సమస్య: విద్యుత్ పొదుపు లోపం వల్ల క్యాంపస్ భవనాల్లో శక్తి వృధా అవుతోంది. "
                "పరిష్కారం: IoT స్మార్ట్ మీటర్లు మరియు FastAPI అలర్ట్ డాష్‌బోర్డ్."
            ),
            "headings": ["విద్యుత్ పొదుపు"],
            "tables": [],
            "diagram_description": "",
            "confidence": 0.87,
            "status": "completed",
            "warnings": [],
        }
    ]
    with patch("app.services.idea_evaluation.ocr_service.httpx.Client.post", return_value=_make_gemini_json_response(mock_pages)):
        ext = submission_extractor.extract({
            "title": "Telugu Deck",
            "pptx_bytes": pptx_bytes,
            "presentationFormat": "pptx",
            "presentationFileName": "telugu.pptx",
        })

    assert ext.success is True
    assert "విద్యుత్ పొదుపు" in ext.full_text
    tokens = _tokenize_meaningful(ext.full_text)
    assert "విద్యుత్" in tokens and "పొదుపు" in tokens


# ─── Test 10: Corrupted / Encrypted fail closed BEFORE OCR ───────────────────
@pytest.mark.asyncio
async def test_corrupted_and_encrypted_pdfs_never_call_ocr(monkeypatch):
    _mock_gemini_env(monkeypatch)
    writer = pypdf.PdfWriter()
    writer.add_blank_page(width=200, height=200)
    writer.encrypt("secret123")
    enc_buf = io.BytesIO()
    writer.write(enc_buf)

    with patch("app.services.idea_evaluation.ocr_service.httpx.Client.post") as mock_post:
        enc_res = await round1_multi_agent_evaluator.evaluate(
            submission={
                "title": "Encrypted",
                "pdf_bytes_b64": base64.b64encode(enc_buf.getvalue()).decode("ascii"),
                "presentationFormat": "pdf",
                "presentationFileName": "locked.pdf",
            },
            problem_statement=PROBLEM,
            criteria=RUBRIC,
            team_id="t-enc",
        )
        cor_res = await round1_multi_agent_evaluator.evaluate(
            submission={
                "title": "Corrupt",
                "pdf_bytes_b64": base64.b64encode(b"%PDF-1.4\ncorrupt-garbage").decode("ascii"),
                "presentationFormat": "pdf",
                "presentationFileName": "broken.pdf",
            },
            problem_statement=PROBLEM,
            criteria=RUBRIC,
            team_id="t-corrupt",
        )

    assert mock_post.call_count == 0
    assert enc_res["extractionFailed"] is True and enc_res["overallScore"] is None
    assert cor_res["extractionFailed"] is True and cor_res["overallScore"] is None


# ─── Test 11, 12, 13, 14: Timeout, 429, Empty, Partial, Privacy, Pixel Bomb ────
@pytest.mark.asyncio
async def test_ocr_timeout_quota_empty_partial_and_privacy_fail_closed(monkeypatch):
    _mock_gemini_env(monkeypatch)
    pptx1 = _make_pptx_from_images([_render_slide_png(["Scanned Slide"])])
    b64_1 = base64.b64encode(pptx1).decode("ascii")

    # 11. Timeout
    with patch("app.services.idea_evaluation.ocr_service.httpx.Client.post", side_effect=httpx.ReadTimeout("timed out")):
        res_to = await round1_multi_agent_evaluator.evaluate(
            submission={"title": "Timeout", "pptx_bytes_b64": b64_1, "presentationFormat": "pptx", "presentationFileName": "to.pptx"},
            problem_statement=PROBLEM, criteria=RUBRIC, team_id="t-to",
        )
    assert res_to["extractionFailed"] is True
    assert res_to["overallScore"] is None
    assert res_to["documentIntelligence"]["ocrStatus"] == "ocr_timeout"
    assert "ocr_timeout" in res_to["exceptionFlags"]

    # 12. HTTP 429 Rate limit / Quota exceeded
    with patch(
        "app.services.idea_evaluation.ocr_service.httpx.Client.post",
        return_value=httpx.Response(429, json={"error": {"message": "Quota exceeded"}}, headers={"Retry-After": "0.1"}),
    ):
        res_rl = await round1_multi_agent_evaluator.evaluate(
            submission={"title": "RateLimited", "pptx_bytes_b64": b64_1, "presentationFormat": "pptx", "presentationFileName": "rl.pptx"},
            problem_statement=PROBLEM, criteria=RUBRIC, team_id="t-rl",
        )
    assert res_rl["extractionFailed"] is True
    assert res_rl["overallScore"] is None
    assert res_rl["documentIntelligence"]["ocrStatus"] == "ocr_rate_limited"
    assert "ocr_rate_limited" in res_rl["exceptionFlags"]

    # 13. Empty OCR & Unsupported language
    with patch(
        "app.services.idea_evaluation.ocr_service.httpx.Client.post",
        return_value=_make_gemini_json_response([{"page_number": 1, "has_readable_content": False, "extracted_text": "", "status": "empty"}]),
    ):
        res_emp = await round1_multi_agent_evaluator.evaluate(
            submission={"title": "EmptyOCR", "pptx_bytes_b64": b64_1, "presentationFormat": "pptx", "presentationFileName": "emp.pptx"},
            problem_statement=PROBLEM, criteria=RUBRIC, team_id="t-emp",
        )
    assert res_emp["extractionFailed"] is True and res_emp["overallScore"] is None

    with patch(
        "app.services.idea_evaluation.ocr_service.httpx.Client.post",
        return_value=_make_gemini_json_response([{"page_number": 1, "has_readable_content": False, "extracted_text": "", "status": "unsupported_language"}]),
    ):
        res_lang = await round1_multi_agent_evaluator.evaluate(
            submission={"title": "UnsupportedLang", "pptx_bytes_b64": b64_1, "presentationFormat": "pptx", "presentationFileName": "lang.pptx"},
            problem_statement=PROBLEM, criteria=RUBRIC, team_id="t-lang",
        )
    assert res_lang["extractionFailed"] is True
    assert res_lang["documentIntelligence"]["ocrStatus"] == "unsupported_language"

    # 14. Partial OCR (Slide 1 succeeds, Slide 2 returns empty)
    pptx2 = _make_pptx_from_images([_render_slide_png(["Problem & Stack"]), _render_slide_png(["Blank Canvas"])])
    with patch(
        "app.services.idea_evaluation.ocr_service.httpx.Client.post",
        return_value=_make_gemini_json_response([
            {
                "page_number": 1,
                "has_readable_content": True,
                "extracted_text": "Problem: Campus waste. Proposed Solution: Smart IoT meter monitoring with FastAPI and React.",
                "headings": ["Problem & Stack"],
                "tables": [],
                "diagram_description": "",
                "confidence": 0.9,
                "status": "completed",
                "warnings": [],
            },
            {
                "page_number": 2,
                "has_readable_content": False,
                "extracted_text": "",
                "headings": [],
                "tables": [],
                "diagram_description": "",
                "confidence": None,
                "status": "empty",
                "warnings": ["No readable content found"],
            },
        ]),
    ):
        di_partial = document_intelligence_agent.process({
            "title": "Partial OCR",
            "pptx_bytes": pptx2,
            "presentationFormat": "pptx",
            "presentationFileName": "partial.pptx",
        })
    assert di_partial.ocrStatus == "ocr_partial"
    assert di_partial.documentStatus == "partial"
    assert di_partial.pagesProcessedWithOcr == [1]
    assert di_partial.pagesFailedOcr == [2]

    # 15a. Privacy safeguard blocks external Vision OCR when disclosure accepted=False
    monkeypatch.setattr(settings, "OCR_DATA_DISCLOSURE_ACCEPTED", False)
    di_priv = document_intelligence_agent.process({
        "title": "PrivacyBlocked",
        "pptx_bytes": pptx1,
        "presentationFormat": "pptx",
        "presentationFileName": "priv.pptx",
    })
    assert di_priv.documentStatus == "failed"
    assert di_priv.ocrStatus == "ocr_disabled"
    assert di_priv.extractionStatus == "unsupported_ocr"


def test_normalize_image_rejects_pixel_bomb():
    # Minimal PNG IHDR declaring 10000x10000 (100M pixels > 25M limit)
    huge = Image.new("RGB", (6000, 5000), color=(255, 255, 255))
    buf = io.BytesIO()
    huge.save(buf, format="PNG")
    huge.close()
    norm, mime, warn = normalize_image_for_ocr(buf.getvalue())
    assert norm is None
    assert "pixel safety cap" in (warn or "")


# ─── Test 16: Real Gemini Vision End-to-End Verification (opt-in) ──────────────
@pytest.mark.skipif(
    os.getenv("RUN_REAL_GEMINI_OCR_TESTS") != "1",
    reason="Set RUN_REAL_GEMINI_OCR_TESTS=1 to run live Gemini Vision API OCR verification.",
)
@pytest.mark.asyncio
async def test_real_gemini_vision_ocr_end_to_end(monkeypatch):
    # Ensure .env from python-ai-service is loaded when invoked from workspace root
    env_path = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".env"))
    if os.path.exists(env_path):
        with open(env_path, "r", encoding="utf-8") as f:
            for line in f:
                s = line.strip()
                if s and not s.startswith("#") and "=" in s:
                    k, v = s.split("=", 1)
                    if k.strip() == "GEMINI_API_KEY" and v.strip():
                        monkeypatch.setattr(settings, "GEMINI_API_KEY", v.strip().strip('"').strip("'"))
                    elif k.strip() == "GEMINI_MODEL" and v.strip():
                        monkeypatch.setattr(settings, "GEMINI_MODEL", v.strip().strip('"').strip("'"))
    monkeypatch.setattr(settings, "OCR_ENABLED", True)
    monkeypatch.setattr(settings, "OCR_PROVIDER", "gemini")
    monkeypatch.setattr(settings, "OCR_GEMINI_MODEL", settings.GEMINI_MODEL or "gemini-3.1-flash-lite")
    monkeypatch.setattr(settings, "OCR_DATA_DISCLOSURE_ACCEPTED", True)

    rss_before = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss

    # 1. Image-only PPTX with architecture diagram
    img_pptx = _make_pptx_from_images([
        _render_slide_png(
            [
                "Smart Campus Energy Telemetry",
                "Problem: Hostel feeder circuits waste 25 percent electricity overnight.",
                "Solution: ESP32 MQTT smart meters + FastAPI + TimescaleDB + React alerts.",
                "Expected Outcome: Reduce campus peak demand wastage by 20 percent.",
            ],
            bg=(245, 248, 255),
            draw_boxes=True,
        )
    ])
    t0 = time.monotonic()
    res_pptx = await round1_multi_agent_evaluator.evaluate(
        submission={
            "title": "Live Image PPTX",
            "pptx_bytes_b64": base64.b64encode(img_pptx).decode("ascii"),
            "presentationFormat": "pptx",
            "presentationFileName": "live_canva.pptx",
        },
        problem_statement=PROBLEM,
        criteria=RUBRIC,
        domain="Full-stack Development",
        team_id="t-live-pptx",
    )
    ms_pptx = int((time.monotonic() - t0) * 1000)

    assert res_pptx["extractionFailed"] is False
    assert res_pptx["evaluationStatus"] in ("completed", "partial")
    assert res_pptx["overallScore"] is not None
    assert len(res_pptx["agentOutputs"]) == 7
    assert all(ag.get("scoreOutOf10") is not None and ag.get("reason") for ag in res_pptx["agentOutputs"][1:6])
    pptx_ft = res_pptx["documentIntelligence"]["fullText"]
    assert "Campus Energy" in pptx_ft and ("TimescaleDB" in pptx_ft or "FastAPI" in pptx_ft)
    assert res_pptx["documentIntelligence"]["ocrStatus"] == "ocr_completed"
    assert res_pptx["documentIntelligence"]["ocrTokenUsage"]["totalTokens"] > 0
    assert res_pptx["evidenceValidation"]["antiHallucinationPassed"] is True
    pptx_ev_slides = {
        ev.get("slideNumber")
        for ag in res_pptx["agentOutputs"]
        for ev in (ag.get("evidence") or [])
    }
    assert 1 in pptx_ev_slides

    # 2. Scanned PDF -> full 7-agent evaluation + content & citation check
    scanned_pdf = _make_pdf_from_images([
        _render_slide_png([
            "Scanned Energy Anomaly Report",
            "Problem Statement: Campus hostels waste power overnight without anomaly alerts.",
            "Proposed Solution: TimescaleDB + FastAPI microservice + ESP32 MQTT sensors.",
            "Expected Outcome: Anomaly alerts notify estate engineers within 30 seconds via SMS.",
        ])
    ])
    res_pdf = await round1_multi_agent_evaluator.evaluate(
        submission={
            "title": "Live Scanned PDF",
            "pdf_bytes_b64": base64.b64encode(scanned_pdf).decode("ascii"),
            "presentationFormat": "pdf",
            "presentationFileName": "live_scanned.pdf",
        },
        problem_statement=PROBLEM,
        criteria=RUBRIC,
        domain="Full-stack Development",
        team_id="t-live-pdf",
    )
    assert res_pdf["extractionFailed"] is False
    assert res_pdf["evaluationStatus"] in ("completed", "partial")
    assert len(res_pdf["agentOutputs"]) == 7
    assert all(ag.get("scoreOutOf10") is not None and ag.get("reason") for ag in res_pdf["agentOutputs"][1:6])
    assert res_pdf["documentIntelligence"]["ocrStatus"] == "ocr_completed"
    pdf_ft = res_pdf["documentIntelligence"]["fullText"]
    assert "TimescaleDB" in pdf_ft and ("30 seconds" in pdf_ft or "FastAPI" in pdf_ft)
    assert res_pdf["evidenceValidation"]["antiHallucinationPassed"] is True
    pdf_ev_slides = {
        ev.get("slideNumber")
        for ag in res_pdf["agentOutputs"]
        for ev in (ag.get("evidence") or [])
    }
    assert 1 in pdf_ev_slides

    # 3. Mixed PDF (Page 1 native text >60 chars, Page 2 scanned diagram -> selective Page 2 OCR + 7-agent eval)
    writer = pypdf.PdfWriter()
    p1_reader = pypdf.PdfReader(io.BytesIO(_make_text_pdf_bytes([
        "Problem Statement: Campus feeders waste 25% power overnight without sub-meter anomaly monitoring across hostels."
    ])))
    writer.add_page(p1_reader.pages[0])
    writer.add_page(pypdf.PdfReader(io.BytesIO(_make_pdf_from_images([
        _render_slide_png([
            "Architecture Pipeline Diagram & Outcome",
            "Proposed Solution: Edge MQTT meters -> FastAPI + TimescaleDB -> React Alert Console.",
            "Expected Outcome: Reduce wastage by 20% with 30 second anomaly escalation.",
        ], draw_boxes=True)
    ]))).pages[0])
    mixed_pdf_buf = io.BytesIO()
    writer.write(mixed_pdf_buf)
    t_mixed = time.monotonic()
    res_mixed = await round1_multi_agent_evaluator.evaluate(
        submission={
            "title": "Live Mixed PDF",
            "pdf_bytes_b64": base64.b64encode(mixed_pdf_buf.getvalue()).decode("ascii"),
            "presentationFormat": "pdf",
            "presentationFileName": "live_mixed.pdf",
        },
        problem_statement=PROBLEM,
        criteria=RUBRIC,
        domain="Full-stack Development",
        team_id="t-live-mixed",
    )
    ms_mixed = int((time.monotonic() - t_mixed) * 1000)
    di_mixed = res_mixed["documentIntelligence"]
    assert res_mixed["extractionFailed"] is False
    assert res_mixed["evaluationStatus"] in ("completed", "partial")
    assert len(res_mixed["agentOutputs"]) == 7
    assert all(ag.get("scoreOutOf10") is not None and ag.get("reason") for ag in res_mixed["agentOutputs"][1:6])
    assert di_mixed["ocrActivated"] is True
    assert di_mixed["ocrStatus"] == "ocr_completed"
    assert di_mixed["pagesRequiringOcr"] == [2]
    assert di_mixed["pagesProcessedWithOcr"] == [2]
    assert "Campus feeders" in di_mixed["fullText"] and "TimescaleDB" in di_mixed["fullText"]
    assert res_mixed["evidenceValidation"]["antiHallucinationPassed"] is True
    mixed_ev_slides = {
        ev.get("slideNumber")
        for ag in res_mixed["agentOutputs"]
        for ev in (ag.get("evidence") or [])
    }
    assert 1 in mixed_ev_slides and 2 in mixed_ev_slides

    # 4. Telugu + English image PPTX through full 7-agent evaluation (if Telugu font present on host)
    telugu_result = None
    telugu_font = "/System/Library/Fonts/KohinoorTelugu.ttc"
    if os.path.exists(telugu_font):
        te_img = _render_slide_png([
            "సమస్య: విద్యుత్ పొదుపు లోపం",
            "పరిష్కారం: Smart Meter Alerts via FastAPI + TimescaleDB + React",
            "ఫలితం: Reduce campus electricity waste by 20 percent.",
        ], telugu=True)
        te_pptx = _make_pptx_from_images([te_img])
        t_te = time.monotonic()
        res_te = await round1_multi_agent_evaluator.evaluate(
            submission={
                "title": "Live Telugu Deck",
                "pptx_bytes_b64": base64.b64encode(te_pptx).decode("ascii"),
                "presentationFormat": "pptx",
                "presentationFileName": "live_telugu.pptx",
            },
            problem_statement=PROBLEM,
            criteria=RUBRIC,
            domain="Full-stack Development",
            team_id="t-live-telugu",
        )
        ms_te = int((time.monotonic() - t_te) * 1000)
        di_te = res_te["documentIntelligence"]
        assert res_te["extractionFailed"] is False
        assert len(res_te["agentOutputs"]) == 7
        assert all(ag.get("scoreOutOf10") is not None and ag.get("reason") for ag in res_te["agentOutputs"][1:6])
        assert di_te["ocrStatus"] == "ocr_completed"
        assert "విద్యుత్" in di_te["fullText"] and "FastAPI" in di_te["fullText"]
        assert res_te["evidenceValidation"]["antiHallucinationPassed"] is True
        telugu_result = {
            "ms": ms_te,
            "score": res_te["overallScore"],
            "tokens": di_te["ocrTokenUsage"],
            "detected_telugu": "విద్యుత్" in di_te["fullText"],
            "evidence_slides": sorted({
                ev.get("slideNumber")
                for ag in res_te["agentOutputs"]
                for ev in (ag.get("evidence") or [])
            }),
        }

    # 5. Live Extraction Failure Check (corrupted PDF must NEVER produce a score)
    res_corrupt = await round1_multi_agent_evaluator.evaluate(
        submission={
            "title": "Real Pitch Text Should Never Score Corrupt File",
            "description": "Complete smart campus energy telemetry with FastAPI and React.",
            "pdf_bytes_b64": base64.b64encode(b"%PDF-1.4\ncorrupted-binary-payload").decode("ascii"),
            "presentationFormat": "pdf",
            "presentationFileName": "corrupt.pdf",
        },
        problem_statement=PROBLEM,
        criteria=RUBRIC,
        domain="Full-stack Development",
        team_id="t-live-corrupt",
    )
    assert res_corrupt["extractionFailed"] is True
    assert res_corrupt["overallScore"] is None
    assert res_corrupt["agentOutputs"][6]["status"] == "blocked_by_extraction_failure"

    rss_after = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    print(
        json.dumps(
            {
                "real_pptx_ms": ms_pptx,
                "pptx_score": res_pptx["overallScore"],
                "pptx_evidence_slides": sorted(pptx_ev_slides),
                "pptx_tokens": res_pptx["documentIntelligence"]["ocrTokenUsage"],
                "pdf_score": res_pdf["overallScore"],
                "pdf_evidence_slides": sorted(pdf_ev_slides),
                "pdf_tokens": res_pdf["documentIntelligence"]["ocrTokenUsage"],
                "mixed_pdf_ms": ms_mixed,
                "mixed_pdf_score": res_mixed["overallScore"],
                "mixed_pdf_pages_ocr": di_mixed["pagesProcessedWithOcr"],
                "mixed_pdf_evidence_slides": sorted(mixed_ev_slides),
                "mixed_pdf_tokens": di_mixed["ocrTokenUsage"],
                "telugu_live": telugu_result,
                "corrupt_fail_closed_score": res_corrupt["overallScore"],
                "ru_maxrss_before": rss_before,
                "ru_maxrss_after": rss_after,
            }
        )
    )
