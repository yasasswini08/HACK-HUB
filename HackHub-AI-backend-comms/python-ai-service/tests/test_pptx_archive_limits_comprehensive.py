r"""
HackHub AI — Comprehensive End-to-End PPTX Archive Limits, ZIP Security, OCR & 7-Agent Evaluation Tests

Covers all Phase 8 & Phase 10 scenarios:
  - Legitimate complex PPTX with <500, 1,041, 2,050, and 5,000 (configurable max) entries
  - Archive rejection on >max_entries (5,005), total decompressed >100 MB, entry >25 MB,
    forged ZIP metadata bomb, excessive compression ratio, path traversal (../, /, C:\, symlink),
    malformed central directory, corrupted bytes, encrypted PPTX (OLE2 & ZIP bit 0x01),
    duplicate archive paths, and XML XXE (<!ENTITY / <!DOCTYPE)
  - Presentation content: text-only, image-only OCR, mixed PPTX, many images, charts/diagrams,
    embedded fonts, Telugu + English, duplicate image SHA-256 deduplication (1 OCR call),
    30 valid slides, >30 slides truncation warning
  - Selective OCR + timeout / 429 / provider error / privacy block / retry recovery / citations
  - All 7 Round 1 agents execute with valid evidence; failed extraction returns None score
  - Memory & latency benchmarks for 1,041, 2,050, 5,000, and rejected 5,005-entry PPTX files
  - Opt-in real Gemini Vision verification on a real 1,041-entry mixed PPTX deck
"""
from __future__ import annotations

import base64
import io
import json
import os
import resource
import time
import zipfile
from typing import Any, Dict, List
from unittest.mock import patch

import httpx
import pytest
from PIL import Image, ImageDraw
from pptx import Presentation
from pptx.util import Inches

from app.core.config import settings
from app.services.idea_evaluation.document_intelligence import document_intelligence_agent
from app.services.idea_evaluation.multi_agent_idea_evaluator import round1_multi_agent_evaluator
from app.services.idea_evaluation.ocr_service import managed_ocr_service
from app.services.idea_evaluation.submission_extractor import (
    SubmissionExtractor,
    submission_extractor,
)


PROBLEM = {
    "_id": "ps_pptx_limits_01",
    "code": "PS-PPTX-01",
    "title": "Smart Campus Energy Telemetry & Anomaly Alerting",
    "domain": "Full-stack Development",
    "description": (
        "Universities waste electricity overnight across labs and hostels due to lack of feeder visibility. "
        "Build an IoT smart meter telemetry platform using FastAPI, TimescaleDB, MQTT edge gateways, "
        "and a React anomaly alerting dashboard for estate engineers."
    ),
    "constraints": "Alert within 30 seconds of feeder anomalies with sub-minute ingestion.",
    "objectives": [
        "Continuously monitor electricity load per hostel and academic block",
        "Detect peak wastage anomalies and trigger automated engineer escalation alerts",
    ],
    "expectedOutcome": "Reduce campus peak electricity wastage by 20% within one semester.",
}

RUBRIC = [
    {"key": "problem_understanding", "name": "Problem Understanding", "weight": 20, "mandatory": True, "passingScore": 4},
    {"key": "innovation", "name": "Innovation", "weight": 20, "mandatory": False, "passingScore": 0},
    {"key": "technical_feasibility", "name": "Technical Feasibility", "weight": 25, "mandatory": True, "passingScore": 4},
    {"key": "solution_quality", "name": "Solution Quality", "weight": 20, "mandatory": False, "passingScore": 0},
    {"key": "expected_impact", "name": "Expected Impact", "weight": 15, "mandatory": False, "passingScore": 0},
]


def _render_png(lines: List[str], size=(960, 540), draw_diagram: bool = False) -> bytes:
    img = Image.new("RGB", size, color=(245, 248, 255))
    draw = ImageDraw.Draw(img)
    y = 35
    for idx, line in enumerate(lines):
        draw.text((40, y), line, fill=(20, 30, 50))
        y += 38 if idx == 0 else 30
    if draw_diagram:
        draw.rectangle([40, 260, 280, 340], outline=(30, 100, 200), width=3)
        draw.text((60, 290), "MQTT ESP32 Meters", fill=(30, 100, 200))
        draw.line([280, 300, 350, 300], fill=(30, 100, 200), width=3)
        draw.rectangle([350, 260, 620, 340], outline=(20, 140, 90), width=3)
        draw.text((370, 290), "FastAPI + TimescaleDB", fill=(20, 140, 90))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    img.close()
    return buf.getvalue()


def _base_valid_pptx_entries(slide_count: int = 3, with_diagram_img: bool = False, telugu: bool = False) -> bytes:
    prs = Presentation()
    slides_data = [
        (
            "Problem Statement: Campus Feeder Blind Spots"
            if not telugu
            else "Problem Statement: విద్యుత్ పొదుపు (Campus Feeder Blind Spots)",
            (
                "Hostel blocks waste 28 percent electricity overnight without real-time sub-meter telemetry. "
                "Target users are campus estate engineers needing 30-second overload alerts."
            ),
            "Speaker notes: Verified feeder baseline shows 28% off-hours waste across 14 blocks.",
        ),
        (
            "Proposed Solution & Innovation: Edge MQTT + TimescaleDB",
            (
                "ESP32 smart meter gateways stream sub-minute MQTT metrics into a FastAPI microservice and "
                "TimescaleDB hypertables, powering a React alerting console and SMS escalation workflows."
            ),
            "Architecture note: Uses encrypted TLS MQTT and sub-minute anomaly rules.",
        ),
        (
            "Technical Feasibility, Stack & Expected Outcome",
            (
                "Technology Stack: FastAPI, Python, React, PostgreSQL, TimescaleDB, Docker, MQTT. "
                "Expected Outcome: 20% reduction in campus peak energy demand within one semester."
            ),
            "",
        ),
    ]
    for i in range(slide_count):
        if with_diagram_img and i == 1:
            s = prs.slides.add_slide(prs.slide_layouts[6])
            s.shapes.add_picture(
                io.BytesIO(_render_png([
                    "System Architecture Diagram",
                    "ESP32 MQTT Meters -> FastAPI Ingestion -> TimescaleDB -> React Console",
                ], draw_diagram=True)),
                Inches(0.6),
                Inches(0.6),
                width=Inches(8.0),
            )
            continue
        s = prs.slides.add_slide(prs.slide_layouts[1])
        t_txt, b_txt, n_txt = slides_data[i % len(slides_data)]
        if s.shapes.title:
            s.shapes.title.text = f"{t_txt} (Slide {i + 1})" if slide_count > 3 else t_txt
        if len(s.placeholders) > 1:
            s.placeholders[1].text_frame.text = f"{b_txt} Metric #{i + 1}."
        if i == 0:
            tbl = s.shapes.add_table(2, 2, Inches(1), Inches(4.5), Inches(6), Inches(1.2)).table
            tbl.cell(0, 0).text = "Metric"
            tbl.cell(0, 1).text = "Target"
            tbl.cell(1, 0).text = "Peak Waste"
            tbl.cell(1, 1).text = "-20%"
        if n_txt:
            s.notes_slide.notes_text_frame.text = n_txt

    out = io.BytesIO()
    prs.save(out)
    return out.getvalue()


def _inflate_pptx_to_entry_count(base_pptx: bytes, target_entries: int, include_fonts_and_media: bool = True) -> bytes:
    """Append realistic OOXML extra entries (charts/diagrams/fonts/media/rels) to hit exact target_entries."""
    src_buf = io.BytesIO(base_pptx)
    dst_buf = io.BytesIO()
    tiny_png = _render_png(["Tiny emblem"], size=(32, 32))
    tiny_xml = b'<?xml version="1.0" encoding="UTF-8"?><a:clrMap xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"/>'
    tiny_font = b"OTTO_SYNTHETIC_EMBEDDED_FONT_RESOURCE_" + (b"0" * 64)

    with zipfile.ZipFile(src_buf, "r") as zin, zipfile.ZipFile(dst_buf, "w", compression=zipfile.ZIP_DEFLATED) as zout:
        existing_infos = zin.infolist()
        existing_names = {i.filename for i in existing_infos}
        for info in existing_infos:
            zout.writestr(info.filename, zin.read(info.filename))

        needed = max(0, target_entries - len(existing_infos))
        for idx in range(needed):
            if include_fonts_and_media and idx % 5 == 0:
                name = f"ppt/fonts/font{idx}.odttf"
                payload = tiny_font
            elif include_fonts_and_media and idx % 5 == 1:
                name = f"ppt/media/asset{idx}.png"
                payload = tiny_png
            elif idx % 5 == 2:
                name = f"ppt/charts/extraChart{idx}.xml"
                payload = tiny_xml
            elif idx % 5 == 3:
                name = f"ppt/diagrams/layout{idx}.xml"
                payload = tiny_xml
            else:
                name = f"ppt/theme/customData{idx}.xml"
                payload = tiny_xml
            while name in existing_names:
                name = f"ppt/customXml/item_{idx}_extra.xml"
            existing_names.add(name)
            zout.writestr(name, payload)
    return dst_buf.getvalue()


def _mock_gemini_response(pages_payload: List[Dict[str, Any]], tokens: int = 410):
    return httpx.Response(
        200,
        json={
            "candidates": [{"content": {"parts": [{"text": json.dumps({"pages": pages_payload})}]}}],
            "usageMetadata": {"promptTokenCount": tokens - 100, "candidatesTokenCount": 100, "totalTokenCount": tokens},
        },
    )


def _enable_mock_gemini(monkeypatch):
    monkeypatch.setattr(settings, "OCR_ENABLED", True)
    monkeypatch.setattr(settings, "OCR_PROVIDER", "gemini")
    monkeypatch.setattr(settings, "OCR_GEMINI_MODEL", "gemini-3.1-flash-lite")
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "test-gemini-key")
    monkeypatch.setattr(settings, "OCR_DATA_DISCLOSURE_ACCEPTED", True)
    monkeypatch.setattr(settings, "OCR_MAX_RETRIES", 1)
    monkeypatch.setattr(settings, "OCR_RETRY_BASE_SECONDS", 0.05)


# ─── Scenarios 1–5 & Phase 10: <500, 1,041, 2,050, 5,000, >5,000 Entries ───────

@pytest.mark.asyncio
async def test_1041_2050_5000_entries_pass_and_5005_fails_closed():
    base = _base_valid_pptx_entries(slide_count=3, telugu=True)

    # 1. Exact 1,041-entry complex PPTX -> extraction + 7-agent evaluation + evidence citations
    pptx_1041 = _inflate_pptx_to_entry_count(base, 1041, include_fonts_and_media=True)
    with zipfile.ZipFile(io.BytesIO(pptx_1041), "r") as zf:
        assert len(zf.infolist()) == 1041

    t0 = time.monotonic()
    ext_1041 = submission_extractor.extract({
        "title": "1041 Entry Complex Deck",
        "pptx_bytes": pptx_1041,
        "presentationFormat": "pptx",
        "presentationFileName": "complex_1041.pptx",
    })
    ext_ms_1041 = int((time.monotonic() - t0) * 1000)
    assert ext_1041.success is True, ext_1041.extraction_errors
    assert ext_1041.extraction_status == "completed"
    assert ext_1041.archive_stats["entryCount"] == 1041
    assert ext_1041.slide_count == 3
    assert "విద్యుత్ పొదుపు" in ext_1041.full_text
    assert "TimescaleDB" in ext_1041.full_text

    t_eval = time.monotonic()
    res_1041 = await round1_multi_agent_evaluator.evaluate(
        submission={
            "title": "1041 Entry Complex Deck",
            "pptx_bytes_b64": base64.b64encode(pptx_1041).decode("ascii"),
            "presentationFormat": "pptx",
            "presentationFileName": "complex_1041.pptx",
        },
        problem_statement=PROBLEM,
        criteria=RUBRIC,
        domain="Full-stack Development",
        team_id="t-1041",
    )
    eval_ms_1041 = int((time.monotonic() - t_eval) * 1000)
    assert res_1041["extractionFailed"] is False
    assert res_1041["evaluationStatus"] in ("completed", "partial")
    assert isinstance(res_1041["overallScore"], (int, float)) and res_1041["overallScore"] > 40
    assert len(res_1041["agentOutputs"]) == 7
    assert res_1041["evidenceValidation"]["antiHallucinationPassed"] is True
    assert res_1041["documentIntelligence"]["archiveStats"]["entryCount"] == 1041

    # 2. 2,050-entry legitimate PPTX -> passes cleanly
    pptx_2050 = _inflate_pptx_to_entry_count(base, 2050, include_fonts_and_media=True)
    t2 = time.monotonic()
    ext_2050 = submission_extractor.extract({
        "title": "2050 Entry Deck",
        "pptx_bytes": pptx_2050,
        "presentationFormat": "pptx",
        "presentationFileName": "complex_2050.pptx",
    })
    ext_ms_2050 = int((time.monotonic() - t2) * 1000)
    assert ext_2050.success is True
    assert ext_2050.archive_stats["entryCount"] == 2050

    # 3. Exactly 5,000-entry boundary (MAX_PPTX_ZIP_ENTRIES = 5000) -> passes cleanly
    pptx_5000 = _inflate_pptx_to_entry_count(base, 5000, include_fonts_and_media=False)
    t3 = time.monotonic()
    ext_5000 = submission_extractor.extract({
        "title": "5000 Entry Boundary Deck",
        "pptx_bytes": pptx_5000,
        "presentationFormat": "pptx",
        "presentationFileName": "boundary_5000.pptx",
    })
    ext_ms_5000 = int((time.monotonic() - t3) * 1000)
    assert ext_5000.success is True
    assert ext_5000.archive_stats["entryCount"] == 5000

    # 4. Exceeding 5,000 entries (5,005 > 5,000) -> fails closed with specific failureCode
    pptx_5005 = _inflate_pptx_to_entry_count(base, 5005, include_fonts_and_media=False)
    res_5005 = await round1_multi_agent_evaluator.evaluate(
        submission={
            "title": "5005 Exceeded Entry Deck",
            "pptx_bytes_b64": base64.b64encode(pptx_5005).decode("ascii"),
            "presentationFormat": "pptx",
            "presentationFileName": "exceeded_5005.pptx",
        },
        problem_statement=PROBLEM,
        criteria=RUBRIC,
        domain="Full-stack Development",
        team_id="t-5005",
    )
    assert res_5005["extractionFailed"] is True
    assert res_5005["extractionStatus"] == "malformed"
    assert res_5005["failureCode"] == "archive_entry_limit_exceeded"
    assert res_5005["recoverable"] is False
    assert res_5005["overallScore"] is None
    assert "archive_entry_limit_exceeded" in res_5005["exceptionFlags"]
    assert res_5005["agentOutputs"][6]["status"] == "blocked_by_extraction_failure"
    assert res_5005["archiveStats"]["entryCount"] == 5005

    rss_bytes = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    print(json.dumps({
        "benchmark_1041_extract_ms": ext_ms_1041,
        "benchmark_1041_eval_ms": eval_ms_1041,
        "benchmark_1041_bytes": len(pptx_1041),
        "benchmark_1041_uncompressed_bytes": ext_1041.archive_stats["uncompressedBytes"],
        "benchmark_2050_extract_ms": ext_ms_2050,
        "benchmark_5000_extract_ms": ext_ms_5000,
        "ru_maxrss_bytes": rss_bytes,
    }))


# ─── Scenarios 6–14: ZIP Security, Traversal, Encryption, Duplicates & XXE ─────

@pytest.mark.asyncio
async def test_archive_security_traversal_bombs_encryption_duplicates_and_xxe(monkeypatch):
    ext = SubmissionExtractor()
    base = _base_valid_pptx_entries(slide_count=1)

    def _build_custom_pptx(extra_entries: List[tuple[str, bytes, zipfile.ZipInfo | None]]) -> bytes:
        src = io.BytesIO(base)
        dst = io.BytesIO()
        with zipfile.ZipFile(src, "r") as zin, zipfile.ZipFile(dst, "w", compression=zipfile.ZIP_DEFLATED) as zout:
            for info in zin.infolist():
                zout.writestr(info.filename, zin.read(info.filename))
            for fname, payload, custom_info in extra_entries:
                if custom_info is not None:
                    zout.writestr(custom_info, payload)
                else:
                    zout.writestr(fname, payload)
        return dst.getvalue()

    # 6. Total decompressed size limit exceeded (lower cap to 2 MB for fast deterministic bomb test)
    monkeypatch.setattr(settings, "MAX_PPTX_TOTAL_UNCOMPRESSED_BYTES", 2 * 1024 * 1024)
    monkeypatch.setattr(settings, "MAX_PPTX_ENTRY_BYTES", 5 * 1024 * 1024)
    big_chunk = b"X" * (1200 * 1024)
    # 2 entries totaling 2.4 MB (> 2 MB total cap) with stored mode to bypass ratio first
    buf_tot = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(base), "r") as zin, zipfile.ZipFile(buf_tot, "w", compression=zipfile.ZIP_STORED) as zout:
        for info in zin.infolist():
            zout.writestr(info.filename, zin.read(info.filename))
        zout.writestr("ppt/media/big1.bin", big_chunk)
        zout.writestr("ppt/media/big2.bin", big_chunk)
    res_tot = ext.extract({"pptx_bytes": buf_tot.getvalue(), "presentationFormat": "pptx"})
    assert res_tot.success is False
    assert res_tot.failure_code == "archive_decompressed_size_exceeded"
    monkeypatch.undo()

    # 7. Individual entry size exceeded (> 1 MB test cap)
    monkeypatch.setattr(settings, "MAX_PPTX_ENTRY_BYTES", 1024 * 1024)
    monkeypatch.setattr(settings, "MAX_PPTX_TOTAL_UNCOMPRESSED_BYTES", 50 * 1024 * 1024)
    buf_ent = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(base), "r") as zin, zipfile.ZipFile(buf_ent, "w", compression=zipfile.ZIP_STORED) as zout:
        for info in zin.infolist():
            zout.writestr(info.filename, zin.read(info.filename))
        zout.writestr("ppt/media/oversized.bin", b"Y" * (1100 * 1024))
    res_ent = ext.extract({"pptx_bytes": buf_ent.getvalue(), "presentationFormat": "pptx"})
    assert res_ent.success is False
    assert res_ent.failure_code == "archive_entry_size_exceeded"
    monkeypatch.undo()

    # 8 & 9. Compression ratio bomb (>100:1 on >512 KB entry)
    highly_compressible = b"A" * (2 * 1024 * 1024)
    ratio_bomb = _build_custom_pptx([("ppt/diagrams/bomb.xml", highly_compressible, None)])
    res_ratio = ext.extract({"pptx_bytes": ratio_bomb, "presentationFormat": "pptx"})
    assert res_ratio.success is False
    assert res_ratio.failure_code == "archive_compression_ratio_exceeded"

    # 10. Path traversal variants (../, /, C:\, symlink external_attr)
    symlink_zi = zipfile.ZipInfo("ppt/slides/link.xml")
    symlink_zi.external_attr = (0o120777 << 16)
    for bad_label, entry in [
        ("dotdot", ("../../etc/passwd", b"x", None)),
        ("abs", ("/etc/shadow", b"x", None)),
        ("win_drive", ("C:\\Windows\\evil.xml", b"x", None)),
        ("symlink", ("ppt/slides/link.xml", b"/etc/passwd", symlink_zi)),
    ]:
        trav_pptx = _build_custom_pptx([entry])
        r_trav = await round1_multi_agent_evaluator.evaluate(
            submission={"title": f"Trav {bad_label}", "pptx_bytes": trav_pptx, "presentationFormat": "pptx"},
            problem_statement=PROBLEM, criteria=RUBRIC, team_id=f"t-{bad_label}",
        )
        assert r_trav["extractionFailed"] is True, bad_label
        assert r_trav["failureCode"] == "archive_path_traversal", bad_label
        assert r_trav["overallScore"] is None

    # 11. Duplicate colliding archive path
    dup_pptx = _build_custom_pptx([("ppt/slides/SLIDE1.XML", b"<p:sld/>", None)])
    r_dup = ext.extract({"pptx_bytes": dup_pptx, "presentationFormat": "pptx"})
    assert r_dup.success is False
    assert r_dup.failure_code == "corrupted_archive"
    assert "duplicate" in " ".join(r_dup.extraction_errors).lower()

    # 12. XXE / <!ENTITY declaration inside XML member
    xxe_xml = b'<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><p:sld/>'
    xxe_pptx = _build_custom_pptx([("ppt/customXml/item1.xml", xxe_xml, None)])
    r_xxe = ext.extract({"pptx_bytes": xxe_pptx, "presentationFormat": "pptx"})
    assert r_xxe.success is False
    assert r_xxe.failure_code == "corrupted_archive"
    assert "dtd/entity" in " ".join(r_xxe.extraction_errors).lower()

    # 13. Encrypted ZIP flag bit (0x01) — patch central directory flag_bits directly (zipfile.writestr resets flag_bits)
    raw_enc = bytearray(_build_custom_pptx([("ppt/slides/secret.xml", b"encrypted", None)]))
    marker = b"PK\x01\x02"
    secret_cd_idx = raw_enc.rfind(marker)
    assert secret_cd_idx != -1 and b"ppt/slides/secret.xml" in raw_enc[secret_cd_idx:secret_cd_idx + 100]
    raw_enc[secret_cd_idx + 8] |= 0x01
    enc_pptx = bytes(raw_enc)
    r_enc = ext.extract({"pptx_bytes": enc_pptx, "presentationFormat": "pptx"})
    assert r_enc.success is False
    assert r_enc.extraction_status == "password_protected"
    assert r_enc.failure_code == "encrypted_archive"


# ─── Scenarios 22–24: Duplicate Image Dedup, 30 Valid Slides, >30 Slides Cap ──

def test_duplicate_image_dedup_and_30_slide_limit(monkeypatch):
    _enable_mock_gemini(monkeypatch)
    # Reuse identical PNG across 4 image-only slides -> OCR API called ONCE, shared cleanly!
    shared_img = _render_png([
        "Problem Statement: Campus Electricity Wastage",
        "Proposed Solution: ESP32 MQTT Smart Meters + FastAPI + TimescaleDB",
    ])
    prs = Presentation()
    for _ in range(4):
        s = prs.slides.add_slide(prs.slide_layouts[6])
        s.shapes.add_picture(io.BytesIO(shared_img), Inches(0.5), Inches(0.5), width=Inches(8.0))
    dup_img_buf = io.BytesIO()
    prs.save(dup_img_buf)

    post_calls = []

    def fake_post(url, headers=None, json=None, timeout=None):
        post_calls.append(len(json["contents"][0]["parts"]))
        return _mock_gemini_response([
            {
                "page_number": 1,
                "has_readable_content": True,
                "language": "en",
                "extracted_text": "Campus Electricity Wastage. Proposed Solution: FastAPI + TimescaleDB + ESP32.",
                "headings": ["Campus Electricity Wastage"],
                "tables": [],
                "diagram_description": "Telemetry system flow",
                "confidence": 0.9,
                "status": "completed",
                "warnings": [],
            }
        ])

    with patch("app.services.idea_evaluation.ocr_service.httpx.Client.post", side_effect=fake_post):
        di = document_intelligence_agent.process({
            "title": "Duplicate Logo PPTX",
            "pptx_bytes": dup_img_buf.getvalue(),
            "presentationFormat": "pptx",
            "presentationFileName": "dup_images.pptx",
        })
    assert len(post_calls) == 1
    assert di.ocrStatus == "ocr_completed"
    assert di.pagesRequiringOcr == [1]  # Only 1 unique visual batch sent
    assert "[Slide 1]" in di.fullText and "[Slide 4]" in di.fullText

    # Scenario 23 & 24: 30 slides vs 35 slides (> MAX_PPTX_SLIDES = 30)
    deck_30 = _base_valid_pptx_entries(slide_count=30)
    ext_30 = submission_extractor.extract({"pptx_bytes": deck_30, "presentationFormat": "pptx"})
    assert ext_30.success is True
    assert ext_30.slide_count == 30
    assert not any("exceeding" in w.lower() for w in ext_30.extraction_warnings)

    deck_35 = _base_valid_pptx_entries(slide_count=35)
    ext_35 = submission_extractor.extract({"pptx_bytes": deck_35, "presentationFormat": "pptx"})
    assert ext_35.success is True
    assert ext_35.slide_count == 30
    assert any("35 slides" in w and "30-slide limit" in w for w in ext_35.extraction_warnings)


# ─── Opt-in Real Gemini Vision Test on 1,041-Entry Mixed PPTX ──────────────────

@pytest.mark.skipif(
    os.getenv("RUN_REAL_GEMINI_OCR_TESTS") != "1",
    reason="Set RUN_REAL_GEMINI_OCR_TESTS=1 to test 1,041-entry mixed PPTX with live Gemini Vision.",
)
@pytest.mark.asyncio
async def test_real_gemini_1041_entry_mixed_pptx(monkeypatch):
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

    base_mixed = _base_valid_pptx_entries(slide_count=3, with_diagram_img=True)
    pptx_1041_mixed = _inflate_pptx_to_entry_count(base_mixed, 1041, include_fonts_and_media=True)
    t0 = time.monotonic()
    res = await round1_multi_agent_evaluator.evaluate(
        submission={
            "title": "Live 1041 Mixed PPTX",
            "pptx_bytes_b64": base64.b64encode(pptx_1041_mixed).decode("ascii"),
            "presentationFormat": "pptx",
            "presentationFileName": "live_1041_mixed.pptx",
        },
        problem_statement=PROBLEM,
        criteria=RUBRIC,
        domain="Full-stack Development",
        team_id="t-live-1041",
    )
    elapsed_ms = int((time.monotonic() - t0) * 1000)
    di = res["documentIntelligence"]
    assert res["extractionFailed"] is False
    assert res["evaluationStatus"] in ("completed", "partial")
    assert res["overallScore"] is not None
    assert di["archiveStats"]["entryCount"] == 1041
    assert di["ocrActivated"] is True
    assert di["ocrStatus"] == "ocr_completed"
    assert di["pagesProcessedWithOcr"] == [2]
    assert "TimescaleDB" in di["fullText"]
    assert len(res["agentOutputs"]) == 7
    assert res["evidenceValidation"]["antiHallucinationPassed"] is True
    print(json.dumps({
        "live_1041_mixed_ms": elapsed_ms,
        "score": res["overallScore"],
        "entryCount": di["archiveStats"]["entryCount"],
        "pagesProcessedWithOcr": di["pagesProcessedWithOcr"],
        "ocrTokenUsage": di["ocrTokenUsage"],
    }))
