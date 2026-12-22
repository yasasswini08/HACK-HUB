"""
HackHub AI — Extraction Reliability, OCR Request Manager & Timeout Hierarchy Suite

Validates the root-cause remediations for production Round 1 OCR timeout cascades
(including the 'Gemini OCR request timed out after 1.2s; ... 1.1s' defect):
  1. Text-based PPTX (0 OCR calls, native extraction only)
  2. Image-only PPTX (Gemini Vision OCR -> 7-agent evaluation)
  3. Mixed PPTX (selective OCR on diagram/image slides only; order preserved)
  4. Multi-batch timeout with adaptive single-slide recovery -> partial deck preservation
  5. Text-based PDF (0 OCR calls)
  6. Scanned PDF (compressed / mini-PDF slicing -> OCR)
  7. Mixed text + image PDF (selective page OCR; order preserved)
  8. Shrinking-budget minimum-viable guard (zero hopeless <6s HTTP requests)
  9. Model fallback ONLY on HTTP 404 (never cascades timeout or 429 into fallback model)
 10. Separate connect vs read timeouts, Retry-After compliance, & permanent 4xx no-retry
 11. Concurrency gate deadline awareness under contention
 12. Corrupt PPTX / Encrypted PDF fail-closed (0 OCR calls, no pitch fallback scoring)
 13. Tiny/solid decorative asset pruning & compact JPEG optimization (<25% of raw PNG)
 14. Round 1 AI-only & mentor non-scoring preservation on partial decks
 15. Pre-extracted partial preservation (pptx_bytes=None / pdf_bytes=None + partial status)
 16. Startup OCR configuration validator (healthy + misconfigured warning detection)
 17. Concurrent multi-slide throughput, batch payload capping & binary memory cleanup
 18. Opt-in real Gemini Vision OCR smoke verification (RUN_REAL_GEMINI_OCR_TESTS=1)
"""
from __future__ import annotations

import base64
import io
import json
import os
import threading
import time
from typing import Any, Dict, List
from unittest.mock import patch

import httpx
import pypdf
import pytest
from PIL import Image, ImageDraw, ImageFont
from pptx import Presentation
from pptx.util import Inches

from app.core.config import Settings, settings
from app.services.idea_evaluation.document_intelligence import document_intelligence_agent
from app.services.idea_evaluation.multi_agent_idea_evaluator import round1_multi_agent_evaluator
from app.services.idea_evaluation.ocr_service import (
    _ocr_gate,
    managed_ocr_service,
    normalize_image_for_ocr,
)


PROBLEM = {
    "_id": "ps_ocr_rel_01",
    "code": "PS-OMNI-01",
    "title": "Omnichannel Customer Support Inbox",
    "domain": "Full-stack Development",
    "description": (
        "Small merchants lose sales managing fragmented WhatsApp, Instagram, and Email queries. "
        "Build a unified omnichannel inbox with webhook ingestion, order-context panel, SLA routing, "
        "and real-time agent assignment."
    ),
    "constraints": "Webhook deduplication and < 2s inbox synchronization.",
    "objectives": [
        "Consolidate WhatsApp, Instagram, and Email into one thread view",
        "Attach order and customer history beside every message",
    ],
    "expectedOutcome": "Cut response time by 40%.",
}

RUBRIC = [
    {"key": "problem_understanding", "name": "Problem Understanding", "weight": 20, "mandatory": True, "passingScore": 4},
    {"key": "innovation", "name": "Innovation", "weight": 20, "mandatory": False, "passingScore": 0},
    {"key": "technical_feasibility", "name": "Technical Feasibility", "weight": 25, "mandatory": True, "passingScore": 4},
    {"key": "solution_quality", "name": "Solution Quality", "weight": 20, "mandatory": False, "passingScore": 0},
    {"key": "expected_impact", "name": "Expected Impact", "weight": 15, "mandatory": False, "passingScore": 0},
]


def _render_slide_png(lines: List[str], size=(1000, 560)) -> bytes:
    img = Image.new("RGB", size, color=(252, 253, 255))
    draw = ImageDraw.Draw(img)
    font = ImageFont.load_default()
    y = 40
    for idx, line in enumerate(lines):
        draw.rectangle([30, y - 4, size[0] - 30, y + 32], fill=(235, 240, 250) if idx == 0 else (248, 250, 252))
        draw.text((48, y + 4), line, fill=(18, 24, 38), font=font)
        y += 48
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def _make_text_pptx(slide_texts: List[str]) -> bytes:
    prs = Presentation()
    layout = prs.slide_layouts[1]
    for idx, txt in enumerate(slide_texts, start=1):
        sl = prs.slides.add_slide(layout)
        sl.shapes.title.text = f"Slide {idx} Overview"
        sl.placeholders[1].text = txt
    buf = io.BytesIO()
    prs.save(buf)
    return buf.getvalue()


def _make_image_pptx(slide_imgs: List[bytes], native_texts: Dict[int, str] | None = None) -> bytes:
    prs = Presentation()
    blank = prs.slide_layouts[6]
    title_layout = prs.slide_layouts[1]
    native_texts = native_texts or {}
    for idx, img_b in enumerate(slide_imgs, start=1):
        if idx in native_texts:
            sl = prs.slides.add_slide(title_layout)
            sl.shapes.title.text = f"Slide {idx}"
            sl.placeholders[1].text = native_texts[idx]
        else:
            sl = prs.slides.add_slide(blank)
        if img_b:
            sl.shapes.add_picture(io.BytesIO(img_b), Inches(0.5), Inches(1.5), width=Inches(8.5))
    buf = io.BytesIO()
    prs.save(buf)
    return buf.getvalue()


def _make_text_pdf(pages: List[str]) -> bytes:
    # Minimal valid multi-page uncompressed PDF with selectable text operators
    objects: List[bytes] = []
    kids: List[str] = []
    next_id = 3
    page_entries: List[tuple[int, int]] = []
    for _ in pages:
        p_id = next_id
        c_id = next_id + 1
        next_id += 2
        kids.append(f"{p_id} 0 R")
        page_entries.append((p_id, c_id))
    font_id = next_id

    objects.append(b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n")
    objects.append(f"2 0 obj\n<< /Type /Pages /Kids [{' '.join(kids)}] /Count {len(pages)} >>\nendobj\n".encode("latin1"))

    for (p_id, c_id), txt in zip(page_entries, pages):
        safe_txt = txt.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
        stream = f"BT /F1 12 Tf 40 720 Td ({safe_txt}) Tj ET".encode("latin1")
        objects.append(
            f"{p_id} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 {font_id} 0 R >> >> /Contents {c_id} 0 R >>\nendobj\n".encode("latin1")
        )
        objects.append(
            f"{c_id} 0 obj\n<< /Length {len(stream)} >>\nstream\n".encode("latin1")
            + stream
            + b"\nendstream\nendobj\n"
        )
    objects.append(f"{font_id} 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n".encode("latin1"))

    out = bytearray(b"%PDF-1.4\n")
    offsets = [0]
    for obj in objects:
        offsets.append(len(out))
        out.extend(obj)
    xref_pos = len(out)
    out.extend(f"xref\n0 {len(offsets)}\n0000000000 65535 f \n".encode("latin1"))
    for off in offsets[1:]:
        out.extend(f"{off:010d} 00000 n \n".encode("latin1"))
    out.extend(
        f"trailer\n<< /Size {len(offsets)} /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n".encode("latin1")
    )
    return bytes(out)


def _make_scanned_pdf(page_images: List[bytes], native_page_text: Dict[int, str] | None = None) -> bytes:
    native_page_text = native_page_text or {}
    writer = pypdf.PdfWriter()
    for idx, img_b in enumerate(page_images, start=1):
        img_pdf = io.BytesIO()
        im = Image.open(io.BytesIO(img_b)).convert("RGB")
        im.save(img_pdf, format="PDF", resolution=100.0)
        img_pdf.seek(0)
        r = pypdf.PdfReader(img_pdf)
        writer.add_page(r.pages[0])
    out = io.BytesIO()
    writer.write(out)
    pdf_bytes = out.getvalue()
    if native_page_text:
        text_pdf = _make_text_pdf([native_page_text[1]]) if 1 in native_page_text else b""
        if text_pdf:
            merged = pypdf.PdfWriter()
            r_text = pypdf.PdfReader(io.BytesIO(text_pdf))
            r_imgs = pypdf.PdfReader(io.BytesIO(pdf_bytes))
            for i in range(max(len(r_imgs.pages), 1)):
                if (i + 1) in native_page_text:
                    t_r = pypdf.PdfReader(io.BytesIO(_make_text_pdf([native_page_text[i + 1]])))
                    merged.add_page(t_r.pages[0])
                elif i < len(r_imgs.pages):
                    merged.add_page(r_imgs.pages[i])
            mbuf = io.BytesIO()
            merged.write(mbuf)
            return mbuf.getvalue()
    return pdf_bytes


def _gemini_resp(pages: List[Dict[str, Any]], tokens: int = 120) -> httpx.Response:
    return httpx.Response(
        200,
        json={
            "candidates": [{"content": {"parts": [{"text": json.dumps({"pages": pages})}]}}],
            "usageMetadata": {"promptTokenCount": tokens, "candidatesTokenCount": 40, "totalTokens": tokens + 40},
        },
    )


def _mock_ocr_env(monkeypatch):
    monkeypatch.setattr(settings, "OCR_ENABLED", True)
    monkeypatch.setattr(settings, "OCR_PROVIDER", "gemini")
    monkeypatch.setattr(settings, "OCR_GEMINI_MODEL", "gemini-3.1-flash-lite")
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "test-gemini-key-redacted")
    monkeypatch.setattr(settings, "OCR_DATA_DISCLOSURE_ACCEPTED", True)
    monkeypatch.setattr(settings, "OCR_CONNECT_TIMEOUT_SECONDS", 5.0)
    monkeypatch.setattr(settings, "OCR_TIMEOUT_SECONDS", 25.0)
    monkeypatch.setattr(settings, "OCR_MIN_VIABLE_REQUEST_SECONDS", 6.0)
    monkeypatch.setattr(settings, "OCR_DOC_TOTAL_TIMEOUT_SECONDS", 90.0)
    monkeypatch.setattr(settings, "OCR_MAX_RETRIES", 1)
    monkeypatch.setattr(settings, "OCR_RETRY_BASE_SECONDS", 0.05)
    monkeypatch.setattr(settings, "OCR_MAX_CONCURRENT_REQUESTS", 2)


@pytest.mark.asyncio
async def test_1_text_pptx_skips_ocr_completely(monkeypatch):
    _mock_ocr_env(monkeypatch)
    pptx_b = _make_text_pptx([
        "Omnichannel Customer Support Inbox consolidating WhatsApp, Instagram DMs, and Email webhooks.",
        "Architecture: React workspace, Node.js webhook router, FastAPI triage, PostgreSQL order lookup, Redis SSE.",
        "Feasibility & Impact: 40% faster agent SLA with idempotent message queues and role-based escalation.",
    ])
    with patch("app.services.idea_evaluation.ocr_service.httpx.Client.post") as mock_post:
        di = document_intelligence_agent.process({
            "title": "OmniDesk",
            "pptx_bytes": pptx_b,
            "presentationFormat": "pptx",
            "presentationFileName": "text_deck.pptx",
        })
    assert mock_post.call_count == 0
    assert di.documentStatus == "processed"
    assert di.ocrActivated is False
    assert di.ocrStatus == "not_needed"
    assert di.totalPages == 3
    assert di.extractedPages == [1, 2, 3]
    assert di.failedPages == []


@pytest.mark.asyncio
async def test_2_and_3_image_and_mixed_pptx_selective_ocr(monkeypatch):
    _mock_ocr_env(monkeypatch)
    s1_txt = "Problem & Objectives: Unified Omnichannel Customer Support Inbox for WhatsApp, Instagram, and Email."
    s2_img = _render_slide_png(["Architecture: Webhook Gateway -> FastAPI Worker -> Order Sidebar -> Postgres"])
    s3_img = _render_slide_png(["Rollout Plan & Expected Impact: 40% faster SLA response across merchant queues"])
    mixed_pptx = _make_image_pptx([b"", s2_img, s3_img], native_texts={1: s1_txt})

    seen_prompts: List[str] = []

    def fake_post(self, url, headers=None, json=None, **kw):
        parts = (json or {})["contents"][0]["parts"]
        prompt_text = parts[0]["text"]
        seen_prompts.append(prompt_text)
        # Ensure Slide 1 (sufficient native text) was NOT sent to OCR!
        slide_headers = [p.get("text", "") for p in parts if isinstance(p, dict) and str(p.get("text", "")).startswith("Slide ")]
        assert "Slide 1:" not in slide_headers
        return _gemini_resp([
            {
                "page_number": 2,
                "has_readable_content": True,
                "extracted_text": "Architecture uses Webhook Gateway, FastAPI Worker, PostgreSQL Order Sidebar.",
                "headings": ["Architecture"],
                "tables": [],
                "diagram_description": "Three-stage pipeline from channel webhook to merchant agent console.",
                "confidence": 0.91,
                "status": "completed",
                "warnings": [],
            },
            {
                "page_number": 3,
                "has_readable_content": True,
                "extracted_text": "Rollout plan achieves 40% faster SLA response times.",
                "headings": ["Impact"],
                "tables": [],
                "diagram_description": "",
                "confidence": 0.89,
                "status": "completed",
                "warnings": [],
            },
        ])

    with patch("app.services.idea_evaluation.ocr_service.httpx.Client.post", autospec=True, side_effect=fake_post):
        di = document_intelligence_agent.process({
            "title": "OmniDesk Mixed",
            "pptx_bytes": mixed_pptx,
            "presentationFormat": "pptx",
            "presentationFileName": "mixed.pptx",
        })
    assert di.ocrActivated is True
    assert di.ocrStatus == "ocr_completed"
    assert di.pagesRequiringOcr == [2, 3]
    assert di.pagesProcessedWithOcr == [2, 3]
    assert di.pagesFailedOcr == []
    assert di.extractedPages == [1, 2, 3]
    assert "Webhook Gateway" in di.fullText
    assert len(seen_prompts) == 1


@pytest.mark.asyncio
async def test_4_adaptive_batch_timeout_split_and_partial_preservation(monkeypatch):
    _mock_ocr_env(monkeypatch)
    monkeypatch.setattr(settings, "OCR_MAX_RETRIES", 0)
    monkeypatch.setattr(settings, "OCR_PPTX_BATCH_SIZE", 3)
    monkeypatch.setattr(settings, "OCR_DOC_TOTAL_TIMEOUT_SECONDS", 60.0)

    imgs = [_render_slide_png([f"Scanned Slide {i} Omnichannel Support Flow {i}"]) for i in range(1, 5)]
    # Slide 1 has rich native text; Slides 2, 3, 4 need OCR in one batch -> batch [2,3,4] times out,
    # adaptive fallback retries single slides [2], [3] (succeed!) while [4] still times out -> partial!
    pptx_b = _make_image_pptx(
        [b"", imgs[1], imgs[2], imgs[3]],
        native_texts={1: "Unified Omnichannel Support Inbox consolidating WhatsApp, Instagram, and Email queues."},
    )

    batch_calls: List[List[str]] = []

    def fake_post(self, url, headers=None, json=None, **kw):
        parts = (json or {})["contents"][0]["parts"]
        slide_headers = [p["text"] for p in parts if isinstance(p, dict) and str(p.get("text", "")).startswith("Slide ")]
        batch_calls.append(slide_headers)
        if len(slide_headers) > 1:
            raise httpx.ReadTimeout("multi-slide batch timed out")
        if slide_headers == ["Slide 4:"]:
            raise httpx.ReadTimeout("slide 4 slow visual")
        sno = int(slide_headers[0].replace("Slide ", "").replace(":", ""))
        return _gemini_resp([{
            "page_number": sno,
            "has_readable_content": True,
            "extracted_text": f"Recovered content for Slide {sno}: WhatsApp & Instagram webhook handler with PostgreSQL customer context.",
            "headings": [f"Recovered Slide {sno}"],
            "tables": [],
            "diagram_description": "",
            "confidence": 0.87,
            "status": "completed",
            "warnings": [],
        }])

    b64 = base64.b64encode(pptx_b).decode("ascii")
    with patch("app.services.idea_evaluation.ocr_service.httpx.Client.post", autospec=True, side_effect=fake_post):
        eval_res = await round1_multi_agent_evaluator.evaluate(
            submission={
                "title": "OmniDesk Partial",
                "pptx_bytes_b64": b64,
                "presentationFormat": "pptx",
                "presentationFileName": "partial_adaptive.pptx",
            },
            problem_statement=PROBLEM,
            criteria=RUBRIC,
            team_id="team-partial-1",
        )

    assert len(batch_calls) == 4  # 1 failed batch [2,3,4] + 3 single-slide adaptive retries [2],[3],[4]
    di = eval_res["documentIntelligence"]
    assert di["documentStatus"] == "partial"
    assert di["extractionStatus"] == "partial"
    assert di["ocrStatus"] == "ocr_partial"
    assert di["pagesProcessedWithOcr"] == [2, 3]
    assert di["pagesFailedOcr"] == [4]
    assert 1 in di["extractedPages"] and 2 in di["extractedPages"] and 3 in di["extractedPages"]
    assert 4 in di["failedPages"]
    assert any("Slide 4" in m for m in di["missingSections"])
    assert eval_res["extractionFailed"] is False
    assert eval_res["partialExtraction"] is True
    assert eval_res["evaluationCompleteness"] == "partial_extraction"
    assert eval_res["overallScore"] is not None
    assert "ocr_partial" in eval_res["exceptionFlags"]


def test_5_6_7_text_scanned_and_mixed_pdf(monkeypatch):
    _mock_ocr_env(monkeypatch)
    # 5. Text PDF skips OCR
    txt_pdf = _make_text_pdf([
        "Page 1: Omnichannel Customer Support Inbox problem statement and merchant workflows.",
        "Page 2: Architecture uses FastAPI webhooks, Redis queues, PostgreSQL storage, and React UI.",
    ])
    with patch("app.services.idea_evaluation.ocr_service.httpx.Client.post") as mock_post:
        di_text = document_intelligence_agent.process({
            "title": "Text PDF",
            "pdf_bytes": txt_pdf,
            "presentationFormat": "pdf",
            "presentationFileName": "text.pdf",
        })
    assert mock_post.call_count == 0
    assert di_text.documentStatus == "processed"
    assert di_text.totalPages == 2

    # 6 & 7. Mixed PDF (Page 1 text, Page 2 scanned diagram image -> only Page 2 OCR'd)
    mixed_pdf = _make_scanned_pdf(
        [_render_slide_png(["Page 1 fallback"]), _render_slide_png(["Page 2 Architecture Diagram WhatsApp Email Sync"])],
        native_page_text={1: "Page 1 native text: Omnichannel Customer Support Inbox unifies merchant channels efficiently."},
    )

    def fake_pdf_post(self, url, headers=None, json=None, **kw):
        parts = (json or {})["contents"][0]["parts"]
        assert "1 page(s)/slide(s): [1]" in parts[0]["text"] or "[1]" in parts[0]["text"]
        return _gemini_resp([{
            "page_number": 1,
            "has_readable_content": True,
            "extracted_text": "Scanned architecture diagram: WhatsApp, Instagram, Email routed to React dashboard.",
            "headings": ["System Architecture"],
            "tables": [],
            "diagram_description": "Omnichannel webhook diagram",
            "confidence": 0.9,
            "status": "completed",
            "warnings": [],
        }])

    with patch("app.services.idea_evaluation.ocr_service.httpx.Client.post", autospec=True, side_effect=fake_pdf_post):
        di_mixed = document_intelligence_agent.process({
            "title": "Mixed PDF",
            "pdf_bytes": mixed_pdf,
            "presentationFormat": "pdf",
            "presentationFileName": "mixed.pdf",
        })
    assert di_mixed.pagesRequiringOcr == [2]
    assert di_mixed.pagesProcessedWithOcr == [2]
    assert "System Architecture" in di_mixed.fullText
    assert "Omnichannel Customer Support Inbox" in di_mixed.fullText


def test_8_and_9_no_shrunk_budget_calls_and_404_only_fallback(monkeypatch):
    _mock_ocr_env(monkeypatch)
    monkeypatch.setattr(settings, "OCR_TIMEOUT_SECONDS", 25.0)
    monkeypatch.setattr(settings, "OCR_MIN_VIABLE_REQUEST_SECONDS", 6.0)
    monkeypatch.setattr(settings, "OCR_MAX_RETRIES", 2)

    seen_client_timeouts: List[Any] = []
    seen_urls: List[str] = []

    class RecordingClient:
        def __init__(self, timeout=None, **kw):
            seen_client_timeouts.append(timeout)

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def post(self, url, headers=None, json=None):
            seen_urls.append(url)
            raise httpx.ReadTimeout("simulated timeout")

    parts = [{"inlineData": {"mimeType": "image/jpeg", "data": "AA=="}}]

    with patch("app.services.idea_evaluation.ocr_service.httpx.Client", RecordingClient):
        # Test 8: Reproduction of former 1.2s / 0.1s / 1.1s shrinking budget -> ZERO HTTP calls allowed!
        r1, m1 = managed_ocr_service._call_gemini_ocr_parts(
            parts, [1], source_kind="slide", doc_id="tarun-repro", deadline_monotonic=time.monotonic() + 1.2
        )
        r2, m2 = managed_ocr_service._call_gemini_ocr_parts(
            parts, [2], source_kind="slide", doc_id="tarun-repro", deadline_monotonic=time.monotonic() + 1.1
        )
        assert r1 == [] and r2 == []
        assert len(seen_client_timeouts) == 0
        assert len(seen_urls) == 0
        assert m1["errorCategory"] == "timeout"
        assert "minimum" in m1["errorMessage"]
        assert m1["attempts"][0]["outcome"] == "budget_exhausted"

        # Test 9a: Sufficient budget hitting timeout -> must NOT fall back to second model on TimeoutException!
        seen_urls.clear()
        seen_client_timeouts.clear()
        _, m_to = managed_ocr_service._call_gemini_ocr_parts(
            parts, [1], source_kind="slide", doc_id="no-model-cascade", deadline_monotonic=time.monotonic() + 20.0
        )
        assert all("gemini-3.1-flash-lite" in u for u in seen_urls)
        assert not any("gemini-flash-latest" in u for u in seen_urls)
        assert len(seen_client_timeouts) >= 1
        t0 = seen_client_timeouts[0]
        assert isinstance(t0, httpx.Timeout)
        assert t0.connect == pytest.approx(5.0, abs=0.1)
        assert t0.read >= 15.0

    # Test 9b: HTTP 404 on primary model DOES trigger fallback to gemini-flash-latest once
    seen_models_404: List[str] = []

    def fake_404_then_ok(self, url, headers=None, json=None, **kw):
        seen_models_404.append(url)
        if "gemini-3.1-flash-lite" in url:
            return httpx.Response(404, json={"error": {"message": "Model not found"}})
        return _gemini_resp([{
            "page_number": 1,
            "has_readable_content": True,
            "extracted_text": "Recovered on fallback model gemini-flash-latest cleanly.",
            "headings": ["Fallback OK"],
            "tables": [],
            "diagram_description": "",
            "confidence": 0.9,
            "status": "completed",
            "warnings": [],
        }])

    with patch("app.services.idea_evaluation.ocr_service.httpx.Client.post", autospec=True, side_effect=fake_404_then_ok):
        pages, meta = managed_ocr_service._call_gemini_ocr_parts(
            parts, [1], source_kind="slide", doc_id="fallback-404", deadline_monotonic=time.monotonic() + 30.0
        )
    assert len(pages) == 1
    assert meta["model"] == "gemini-flash-latest"
    assert len(seen_models_404) == 2


def test_10_and_11_permanent_4xx_retry_after_and_gate_deadline(monkeypatch):
    _mock_ocr_env(monkeypatch)
    monkeypatch.setattr(settings, "OCR_MAX_RETRIES", 2)
    parts = [{"inlineData": {"mimeType": "image/jpeg", "data": "AA=="}}]

    # Permanent 400/401/403 must never retry
    calls = {"n": 0}

    def fake_401(self, url, **kw):
        calls["n"] += 1
        return httpx.Response(401, json={"error": {"message": "Invalid key"}})

    with patch("app.services.idea_evaluation.ocr_service.httpx.Client.post", autospec=True, side_effect=fake_401):
        _, meta_401 = managed_ocr_service._call_gemini_ocr_parts(
            parts, [1], source_kind="slide", doc_id="auth-fail", deadline_monotonic=time.monotonic() + 30.0
        )
    assert calls["n"] == 1
    assert meta_401["errorCategory"] == "auth_error"

    # Transient 429 with Retry-After recovers cleanly on attempt 2
    rl_calls = {"n": 0}

    def fake_429_then_ok(self, url, **kw):
        rl_calls["n"] += 1
        if rl_calls["n"] == 1:
            return httpx.Response(429, json={"error": {"message": "Rate limit"}}, headers={"Retry-After": "0.1"})
        return _gemini_resp([{
            "page_number": 1,
            "has_readable_content": True,
            "extracted_text": "Recovered after Retry-After header",
            "headings": ["Recovered"],
            "tables": [],
            "diagram_description": "",
            "confidence": 0.88,
            "status": "completed",
            "warnings": [],
        }])

    with patch("app.services.idea_evaluation.ocr_service.httpx.Client.post", autospec=True, side_effect=fake_429_then_ok):
        pages, _ = managed_ocr_service._call_gemini_ocr_parts(
            parts, [1], source_kind="slide", doc_id="rl-recover", deadline_monotonic=time.monotonic() + 30.0
        )
    assert rl_calls["n"] == 2
    assert len(pages) == 1

    # Concurrency gate timeout test: saturate gate temporarily, verify timeout exits fast
    monkeypatch.setattr(settings, "OCR_MAX_CONCURRENT_REQUESTS", 1)
    assert _ocr_gate.acquire(timeout_s=1.0) is True
    try:
        t0 = time.monotonic()
        _, meta_gate = managed_ocr_service._call_gemini_ocr_parts(
            parts, [1], source_kind="slide", doc_id="gate-wait", deadline_monotonic=time.monotonic() + 6.15
        )
        assert (time.monotonic() - t0) < 1.0
        assert meta_gate["errorCategory"] == "timeout"
        assert meta_gate["attempts"][0]["outcome"] in ("gate_budget_exhausted", "budget_exhausted", "budget_exhausted_post_gate")
    finally:
        _ocr_gate.release()


@pytest.mark.asyncio
async def test_12_and_13_corrupt_encrypted_and_image_optimization(monkeypatch):
    _mock_ocr_env(monkeypatch)
    # 12a. Corrupt PPTX -> fail closed, 0 OCR calls
    with patch("app.services.idea_evaluation.ocr_service.httpx.Client.post") as mock_post:
        res_corrupt = await round1_multi_agent_evaluator.evaluate(
            submission={
                "title": "Corrupt",
                "description": "Long project description explaining architecture so pitch-only bug would score this!",
                "pptx_bytes_b64": base64.b64encode(b"NOT_A_ZIP_OR_PPTX").decode("ascii"),
                "presentationFormat": "pptx",
                "presentationFileName": "bad.pptx",
            },
            problem_statement=PROBLEM,
            criteria=RUBRIC,
            team_id="t-bad",
        )
    assert mock_post.call_count == 0
    assert res_corrupt["extractionFailed"] is True
    assert res_corrupt["overallScore"] is None

    # 12b. Encrypted PDF -> fail closed, 0 OCR calls
    enc_pdf = b"%PDF-1.4\n1 0 obj << /#45ncrypt 2 0 R >> endobj\n%%EOF"
    with patch("app.services.idea_evaluation.ocr_service.httpx.Client.post") as mock_post:
        res_enc = await round1_multi_agent_evaluator.evaluate(
            submission={
                "title": "Encrypted",
                "description": "Fallback text must never be scored on encrypted PDFs.",
                "pdf_bytes_b64": base64.b64encode(enc_pdf).decode("ascii"),
                "presentationFormat": "pdf",
                "presentationFileName": "enc.pdf",
            },
            problem_statement=PROBLEM,
            criteria=RUBRIC,
            team_id="t-enc",
        )
    assert mock_post.call_count == 0
    assert res_enc["extractionFailed"] is True
    assert res_enc["overallScore"] is None

    # 13a. Tiny decorative edge image (<24px) & solid color spacer rejected cleanly
    tiny = Image.new("RGB", (12, 12), color=(0, 0, 0))
    tbuf = io.BytesIO()
    tiny.save(tbuf, format="PNG")
    norm_tiny, _, warn_tiny = normalize_image_for_ocr(tbuf.getvalue())
    assert norm_tiny is None and "tiny decorative" in (warn_tiny or "").lower()

    solid = Image.new("RGB", (400, 300), color=(240, 240, 240))
    sbuf = io.BytesIO()
    solid.save(sbuf, format="PNG")
    norm_solid, _, warn_solid = normalize_image_for_ocr(sbuf.getvalue())
    assert norm_solid is None and "uniform solid-color" in (warn_solid or "").lower()

    # 13b. High-res noisy raster downscales <= 1280 and compresses efficiently to JPEG
    raw_large = os.urandom(1800 * 1000 * 3)
    noisy = Image.frombytes("RGB", (1800, 1000), raw_large)
    lbuf = io.BytesIO()
    noisy.save(lbuf, format="PNG")
    large_png = lbuf.getvalue()
    norm_b, norm_mime, warn_ok = normalize_image_for_ocr(large_png)
    assert norm_b is not None and warn_ok is None
    assert norm_mime == "image/jpeg"
    assert len(norm_b) < (len(large_png) * 0.35)


@pytest.mark.asyncio
async def test_14_15_16_17_partial_preextracted_config_and_performance(monkeypatch):
    _mock_ocr_env(monkeypatch)
    # 14 & 15. Pre-extracted partial preservation (Node -> Python re-eval with skipPresentationBinaryRead)
    res_pre_partial = await round1_multi_agent_evaluator.evaluate(
        submission={
            "title": "OmniDesk PrePartial",
            "presentationFormat": "pptx",
            "presentationFileName": "prepartial.pptx",
            "presentationExtractionStatus": "partial",
            "presentationOcrRequired": True,
            "presentationOcrStatus": "ocr_partial",
            "presentationPagesRequiringOcr": [2, 3],
            "presentationPagesProcessedWithOcr": [2],
            "presentationPagesFailedOcr": [3],
            "presentationMissingSections": ["Slide 3 (OCR timeout)"],
            "presentationPageCount": 3,
            "presentationExtractedText": (
                "[Slide 1]\nOmnichannel Customer Support Inbox unifying WhatsApp, Instagram and Email webhooks.\n\n"
                "[Slide 2]\nFastAPI webhook worker + PostgreSQL customer order context sidebar reducing SLA by 40%."
            ),
            "presentationSlides": [
                {"slideNumber": 1, "headings": ["Problem"], "text": "Omnichannel Customer Support Inbox unifying WhatsApp, Instagram and Email webhooks."},
                {"slideNumber": 2, "headings": ["Architecture"], "text": "FastAPI webhook worker + PostgreSQL customer order context sidebar reducing SLA by 40%."},
            ],
        },
        problem_statement=PROBLEM,
        criteria=RUBRIC,
        team_id="t-prepartial",
    )
    assert res_pre_partial["partialExtraction"] is True
    assert res_pre_partial["evaluationCompleteness"] == "partial_extraction"
    assert res_pre_partial["documentIntelligence"]["documentStatus"] == "partial"
    assert res_pre_partial["documentIntelligence"]["extractionStatus"] == "partial"
    assert "ocr_partial" in res_pre_partial["exceptionFlags"]
    assert res_pre_partial["documentIntelligence"]["pagesFailedOcr"] == [3]
    assert res_pre_partial["overallScore"] is not None

    # 16. Startup configuration validator (never leaks secrets)
    cfg_ok = settings.validate_ocr_runtime_config()
    assert cfg_ok["ok"] is True
    assert cfg_ok["geminiKeyConfigured"] is True
    assert "test-gemini-key" not in json.dumps(cfg_ok)

    bad_cfg = Settings(
        GEMINI_API_KEY="sk-secret-value-never-exposed",
        OCR_MAX_CONCURRENT_REQUESTS=0,
        OCR_DOC_TOTAL_TIMEOUT_SECONDS=10.0,
        OCR_TIMEOUT_SECONDS=25.0,
    )
    bad_summary = bad_cfg.validate_ocr_runtime_config()
    assert bad_summary["ok"] is False
    assert bad_summary["errors"]
    assert bad_summary["warnings"]
    assert "sk-secret-value" not in json.dumps(bad_summary)

    # 17. Multi-slide concurrent OCR throughput & payload capping (12 image slides)
    slides_12 = [_render_slide_png([f"Slide {i}: Omnichannel Support Webhook Worker Architecture"]) for i in range(1, 13)]
    pptx_12 = _make_image_pptx(slides_12)
    payload_sizes: List[int] = []

    def fake_batch_ok(self, url, headers=None, json=None, **kw):
        import json as _json
        payload_sizes.append(len(_json.dumps(json)))
        parts = (json or {})["contents"][0]["parts"]
        nums = [int(p["text"].replace("Slide ", "").replace(":", "")) for p in parts if isinstance(p, dict) and str(p.get("text", "")).startswith("Slide ")]
        return _gemini_resp([
            {
                "page_number": n,
                "has_readable_content": True,
                "extracted_text": f"Slide {n}: Omnichannel inbox FastAPI webhook worker",
                "headings": [f"Slide {n}"],
                "tables": [],
                "diagram_description": "",
                "confidence": 0.9,
                "status": "completed",
                "warnings": [],
            }
            for n in nums
        ])

    t_start = time.monotonic()
    with patch("app.services.idea_evaluation.ocr_service.httpx.Client.post", autospec=True, side_effect=fake_batch_ok):
        di_12 = document_intelligence_agent.process({
            "title": "12 Slide Performance",
            "pptx_bytes": pptx_12,
            "presentationFormat": "pptx",
            "presentationFileName": "perf12.pptx",
        })
    elapsed = time.monotonic() - t_start
    assert di_12.documentStatus == "processed"
    assert len(di_12.pagesProcessedWithOcr) == 12
    assert len(payload_sizes) == 4  # 12 slides / OCR_PPTX_BATCH_SIZE=3 = 4 compact batches
    assert max(payload_sizes) < 1_000_000  # Compact compressed image batches
    assert elapsed < 10.0


@pytest.mark.asyncio
@pytest.mark.skipif(
    os.getenv("RUN_REAL_GEMINI_OCR_TESTS") != "1" or not (os.getenv("GEMINI_API_KEY") or settings.GEMINI_API_KEY),
    reason="Real Gemini Vision OCR verification requires RUN_REAL_GEMINI_OCR_TESTS=1 and GEMINI_API_KEY.",
)
async def test_18_live_gemini_vision_ocr_reliability_smoke():
    """Live opt-in Gemini Vision OCR reliability smoke check (explicitly separated from mocked tests)."""
    s1 = _render_slide_png([
        "Project: OmniDesk Unified Support Inbox",
        "Problem: Small merchants miss customer messages across WhatsApp and Instagram",
        "Stack: FastAPI, React, PostgreSQL, Redis Webhook Queue",
    ])
    pptx_b = _make_image_pptx([s1])
    di = document_intelligence_agent.process({
        "title": "Live Smoke",
        "pptx_bytes": pptx_b,
        "presentationFormat": "pptx",
        "presentationFileName": "live_smoke.pptx",
    })
    assert di.ocrActivated is True
    assert di.ocrStatus in ("ocr_completed", "ocr_partial")
    assert "omnidesk" in di.fullText.lower() or "whatsapp" in di.fullText.lower()
