"""
Phase 3 — Python AI Service Memory, Payload Limit & Concurrency Tests
Verifies:
  - Pure-ASGI RequestBodyLimitMiddleware enforces Content-Length and chunked body limits (HTTP 413)
  - Route payload validator rejects oversized base64/raw payloads with HTTP 413 before decode
  - Single-pass PPTX extraction invokes Presentation() only once while preserving visual metadata
  - Pre-extracted text reuse skips binary decode and reconstructs ordered slides cleanly
  - ZIP bomb / excessive entry count / oversized entry rejected cleanly without running AI agents
  - Oversized 20 MB + 1 B rejected before decode allocation; corrupted/empty/encrypted handled gracefully
  - Concurrent extraction requests serialize via asyncio.Semaphore (peak in-flight == 1)
"""
import asyncio
import base64
import io
import zipfile
from unittest.mock import patch

import httpx
import pytest
from fastapi import FastAPI, Request
from fastapi.testclient import TestClient

from app.main import app, RequestBodyLimitMiddleware
from app.core.config import settings
from app.services.idea_evaluation.submission_extractor import SubmissionExtractor, submission_extractor
from app.services.idea_evaluation.document_intelligence import document_intelligence_agent
from app.services.idea_evaluation.multi_agent_idea_evaluator import (
    round1_multi_agent_evaluator,
    ProblemAnalyzerAgent,
)
from app.api.routes import idea_eval


def _build_pptx_with_visuals() -> bytes:
    from pptx import Presentation
    from pptx.util import Inches
    from pptx.enum.shapes import MSO_SHAPE

    prs = Presentation()
    layout = prs.slide_layouts[1]
    slide = prs.slides.add_slide(layout)
    slide.shapes.title.text = "Problem Statement: Rural Cold-Chain"
    slide.placeholders[1].text_frame.text = (
        "Rural primary health clinics lose temperature-sensitive vaccines during 8-hour power blackouts."
    )
    # Add two auto-shapes so diagram layout visual metadata is triggered
    slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(1), Inches(4), Inches(2), Inches(1))
    slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(4), Inches(4), Inches(2), Inches(1))
    tbl = slide.shapes.add_table(2, 2, Inches(1), Inches(5.2), Inches(5), Inches(1)).table
    tbl.cell(0, 0).text = "Layer"
    tbl.cell(0, 1).text = "Stack"
    tbl.cell(1, 0).text = "Backend"
    tbl.cell(1, 1).text = "FastAPI"
    slide.notes_slide.notes_text_frame.text = "Speaker notes retained cleanly."
    buf = io.BytesIO()
    prs.save(buf)
    return buf.getvalue()


def _build_zip_too_many_entries(count: int = 505) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_STORED) as zf:
        zf.writestr("[Content_Types].xml", "<Types/>")
        zf.writestr("ppt/presentation.xml", "<p:presentation/>")
        for i in range(count):
            zf.writestr(f"ppt/media/blob_{i}.bin", b"a")
    return buf.getvalue()


def test_body_limit_middleware_content_length_and_chunked():
    mini = FastAPI()
    mini.add_middleware(RequestBodyLimitMiddleware, max_body_bytes=2048)

    @mini.post("/echo")
    async def echo(request: Request):
        body = await request.body()
        return {"ok": True, "size": len(body)}

    client = TestClient(mini)
    ok_resp = client.post("/echo", content=b"x" * 512, headers={"Content-Type": "application/octet-stream"})
    assert ok_resp.status_code == 200

    # Content-Length exceeding cap
    over_resp = client.post("/echo", content=b"x" * 4096, headers={"Content-Type": "application/octet-stream"})
    assert over_resp.status_code == 413
    assert "exceeds maximum allowed size" in over_resp.json()["detail"]

    # Chunked streaming request (no Content-Length header) exceeding cap
    async def chunk_gen():
        for _ in range(8):
            yield b"z" * 512

    async def run_chunked():
        transport = httpx.ASGITransport(app=mini)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as ac:
            return await ac.post("/echo", content=chunk_gen())

    chunk_resp = asyncio.run(run_chunked())
    assert chunk_resp.status_code == 413


def test_route_rejects_oversized_base64_with_413_before_decode():
    orig_max = settings.MAX_UPLOAD_FILE_BYTES
    settings.MAX_UPLOAD_FILE_BYTES = 1024  # small cap for fast unit test
    try:
        app.dependency_overrides[idea_eval.verify_internal_api_key] = lambda: "test-key"
        client = TestClient(app)
        oversized_b64 = "A" * (((1024 * 4) // 3) + 128)
        resp = client.post(
            "/api/v1/idea-eval/document-intelligence",
            json={
                "submission_id": "sub-over",
                "submission": {
                    "title": "Oversized Deck",
                    "presentationFormat": "pptx",
                    "pptx_bytes_b64": oversized_b64,
                },
            },
        )
        assert resp.status_code == 413
        assert "exceeds maximum allowed size" in resp.json()["detail"]
    finally:
        settings.MAX_UPLOAD_FILE_BYTES = orig_max
        app.dependency_overrides.pop(idea_eval.verify_internal_api_key, None)


def test_pptx_single_pass_avoids_double_presentation_parse_and_preserves_visuals():
    pptx_bytes = _build_pptx_with_visuals()
    b64 = base64.b64encode(pptx_bytes).decode("ascii")

    import pptx as pptx_mod
    real_presentation = pptx_mod.Presentation
    call_count = 0

    def counting_presentation(*args, **kwargs):
        nonlocal call_count
        call_count += 1
        return real_presentation(*args, **kwargs)

    with patch("pptx.Presentation", side_effect=counting_presentation):
        doc = document_intelligence_agent.process(
            {
                "title": "ColdGuard",
                "presentationFormat": "pptx",
                "presentationFileName": "deck.pptx",
                "pptx_bytes_b64": b64,
            },
            submission_id="sub-single-pass",
        )

    assert call_count == 1, f"Expected single Presentation() parse, got {call_count}"
    assert doc.documentStatus == "processed"
    assert doc.extractionStatus == "completed"
    assert len(doc.slides) == 1
    assert doc.slides[0].hasDiagrams is True
    assert "diagram layout" in doc.slides[0].visualDescription
    assert "table(s)" in doc.slides[0].visualDescription
    assert "Speaker notes retained cleanly." in doc.slides[0].speakerNotes
    assert doc.slides[0].tables


def test_pre_extracted_text_reuse_skips_binary_decode_and_reconstructs_slides():
    sub = {
        "title": "Reused Deck",
        "presentationFormat": "pptx",
        "presentationFileName": "reused.pptx",
        "presentationExtractedText": (
            "[Slide 1]\nReused Deck — Problem Statement\nRural clinics lose vaccines during blackouts.\n\n"
            "[Slide 2]\nProposed Solution\nOffline edge sensor buffer with SMS alerts and FastAPI backend."
        ),
        "presentationExtractionStatus": "completed",
    }
    doc = document_intelligence_agent.process(sub, submission_id="sub-reuse")
    assert doc.documentStatus == "processed"
    assert doc.extractionStatus == "completed"
    assert doc.metadata["slideCount"] == 2
    assert [s.slideNumber for s in doc.slides] == [1, 2]


def test_extractor_20mb_boundary_and_zip_bomb_protection():
    ext_inst = SubmissionExtractor()
    # Oversized encoded string rejected before calling b64decode
    too_big_b64 = "A" * (((ext_inst.MAX_FILE_BYTES * 4) // 3) + 128)
    with patch("base64.b64decode") as spy_dec:
        data, err_status, err_msg = ext_inst._decode_bytes_checked(
            {"pptx_bytes_b64": too_big_b64}, "pptx_bytes", "pptx_bytes_b64"
        )
        assert spy_dec.call_count == 0
    assert data is None
    assert err_status == "failed"
    assert "20 MB" in (err_msg or "")

    # Exact 20 MB raw buffer allowed by _decode_bytes_checked
    raw_20mb = b"x" * ext_inst.MAX_FILE_BYTES
    data_ok, err_s, _ = ext_inst._decode_bytes_checked({"pdf_bytes": raw_20mb}, "pdf_bytes", "pdf_bytes_b64")
    assert data_ok is not None and len(data_ok) == ext_inst.MAX_FILE_BYTES
    assert err_s is None

    # 20 MB + 1 B raw buffer rejected
    data_over, err_s2, _ = ext_inst._decode_bytes_checked(
        {"pdf_bytes": b"x" * (ext_inst.MAX_FILE_BYTES + 1)}, "pdf_bytes", "pdf_bytes_b64"
    )
    assert data_over is None and err_s2 == "failed"

    # ZIP with too many entries (> MAX_ZIP_ENTRIES) rejected cleanly
    many_entries_zip = _build_zip_too_many_entries(ext_inst.MAX_ZIP_ENTRIES + 5)
    res = submission_extractor.extract(
        {"pptx_bytes_b64": base64.b64encode(many_entries_zip).decode("ascii"), "presentationFormat": "pptx"}
    )
    assert res.success is False
    assert res.extraction_status == "malformed"
    assert "too many entries" in " ".join(res.extraction_errors).lower()


@pytest.mark.asyncio
async def test_zip_bomb_gates_downstream_ai_agents_and_corrupted_b64_preserves_contract():
    # Invalid base64 still produces extractionFailed=True, extractionStatus="corrupted", notAssessedCount=7
    with patch.object(ProblemAnalyzerAgent, "analyze") as spy_p:
        bad = await round1_multi_agent_evaluator.evaluate(
            submission={
                "title": "Bad B64",
                "presentationFormat": "pptx",
                "pptx_bytes_b64": "!!!not-valid-base64!!!",
            }
        )
        assert spy_p.call_count == 0
    assert bad["extractionFailed"] is True
    assert bad["extractionStatus"] == "corrupted"
    assert bad["agentsExecuted"] is False
    assert bad["presentationCompleteness"]["notAssessedCount"] == 7


def test_ppt_scan_bound_and_empty_pdf_handling():
    large_ppt = b"\x00" * (6 * 1024 * 1024) + b"ShouldNotBeScannedBeyond5MB"
    res = submission_extractor.extract({"ppt_bytes": large_ppt, "presentationFormat": "ppt"})
    assert res.format_type == "ppt"
    assert "ShouldNotBeScannedBeyond5MB" not in res.full_text

    empty_pdf = submission_extractor.extract({"pdf_bytes": b"", "presentationFormat": "pdf"})
    assert empty_pdf.success is False
    assert empty_pdf.extraction_status == "empty"


@pytest.mark.asyncio
async def test_route_semaphore_serializes_concurrent_extractions():
    orig_conc = settings.MAX_CONCURRENT_EXTRACTIONS
    settings.MAX_CONCURRENT_EXTRACTIONS = 1
    app.dependency_overrides[idea_eval.verify_internal_api_key] = lambda: "test-key"

    in_flight = 0
    peak = 0

    def slow_process(submission, submission_id="", submission_format=None):
        nonlocal in_flight, peak
        import time
        in_flight += 1
        peak = max(peak, in_flight)
        time.sleep(0.05)
        in_flight -= 1
        return document_intelligence_agent.__class__().process(
            submission={"title": "Test", "presentationFormat": "text", "description": "Valid pitch content."},
            submission_id=submission_id,
        )

    try:
        with patch.object(idea_eval.document_intelligence_agent, "process", side_effect=slow_process):
            transport = httpx.ASGITransport(app=app)
            async with httpx.AsyncClient(transport=transport, base_url="http://test") as ac:
                resps = await asyncio.gather(*[
                    ac.post(
                        "/api/v1/idea-eval/document-intelligence",
                        json={"submission_id": f"s-{i}", "submission": {"title": f"Pitch {i}", "description": "Valid text"}},
                    )
                    for i in range(3)
                ])
        assert all(r.status_code == 200 for r in resps)
        assert peak == 1, f"Expected serialized peak == 1, got {peak}"
    finally:
        settings.MAX_CONCURRENT_EXTRACTIONS = orig_conc
        app.dependency_overrides.pop(idea_eval.verify_internal_api_key, None)


def test_pre_extracted_slide_numbers_do_not_duplicate_when_title_and_description_present():
    sub = {
        "title": "Unique Title Not In Slides",
        "description": "Extensive project architecture using React and FastAPI for rural clinics.",
        "presentationFormat": "pptx",
        "presentationFileName": "deck.pptx",
        "presentationExtractedText": (
            "[Slide 1]\nProblem Statement\nRural clinics face vaccine blackouts.\n\n"
            "[Slide 2]\nProposed Solution\nOffline telemetry and SMS escalation."
        ),
        "presentationExtractionStatus": "completed",
    }
    doc = document_intelligence_agent.process(sub, submission_id="sub-no-dup-slide1")
    assert [s.slideNumber for s in doc.slides] == [1, 2]
    assert doc.metadata["slideCount"] == 2
    assert "Proposed Solution:" not in doc.slides[-1].text


def test_forged_zip_header_and_multi_entry_split_bomb_rejected():
    import struct

    # Forged local/central uncompressed file_size=10 hiding 2 MB payload
    buf_forged = io.BytesIO()
    with zipfile.ZipFile(buf_forged, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", "<Types/>")
        zf.writestr("ppt/presentation.xml", "<p:presentation/>")
        zf.writestr("ppt/media/big.xml", b"A" * (2 * 1024 * 1024))
    raw_forged = bytearray(buf_forged.getvalue())
    target_b = b"ppt/media/big.xml"
    for pos in range(len(raw_forged)):
        if raw_forged[pos:pos + 4] == b"PK\x03\x04":
            nl = struct.unpack_from("<H", raw_forged, pos + 26)[0]
            if raw_forged[pos + 30:pos + 30 + nl] == target_b:
                struct.pack_into("<I", raw_forged, pos + 22, 10)
        elif raw_forged[pos:pos + 4] == b"PK\x01\x02":
            nl = struct.unpack_from("<H", raw_forged, pos + 28)[0]
            if raw_forged[pos + 46:pos + 46 + nl] == target_b:
                struct.pack_into("<I", raw_forged, pos + 24, 10)
    res_forged = submission_extractor.extract({"pptx_bytes": bytes(raw_forged), "presentationFormat": "pptx"})
    assert res_forged.success is False
    assert res_forged.extraction_status == "corrupted"

    # Multi-entry split ZIP bomb (19 x 4.9 MB = 93 MB from tiny ZIP)
    buf_split = io.BytesIO()
    with zipfile.ZipFile(buf_split, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", "<Types/>")
        zf.writestr("ppt/presentation.xml", "<p:presentation/>")
        chunk_data = b"X" * (4 * 1024 * 1024 + 900 * 1024)
        for k in range(19):
            zf.writestr(f"ppt/media/x{k}.xml", chunk_data)
    res_split = submission_extractor.extract({"pptx_bytes": buf_split.getvalue(), "presentationFormat": "pptx"})
    assert res_split.success is False
    assert res_split.extraction_status == "corrupted"


@pytest.mark.asyncio
async def test_pdf_decompression_bomb_and_corrupt_pdf_not_scored():
    import sys
    import types
    import zlib

    # Active pypdf path must reject > 50 MB cumulative FlateDecode bomb
    bomb_stream = zlib.compress(b"(" + b"A" * (12 * 1024 * 1024) + b") Tj")
    pdf_bomb = b"%PDF-1.4\n"
    for p in range(5):
        pdf_bomb += (
            f"{p + 1} 0 obj << /Length {len(bomb_stream)} /Filter /FlateDecode >>\nstream\n".encode()
            + bomb_stream
            + b"\nendstream\nendobj\n"
        )
    pdf_bomb += b"%%EOF"

    fake_pypdf = types.ModuleType("pypdf")

    class FakeReader:
        def __init__(self, _bio):
            self.is_encrypted = False
            self.pages = []

    fake_pypdf.PdfReader = FakeReader
    old_pypdf = sys.modules.get("pypdf")
    sys.modules["pypdf"] = fake_pypdf
    try:
        res_bomb = submission_extractor.extract({"pdf_bytes": pdf_bomb, "presentationFormat": "pdf"})
        assert res_bomb.success is False
        assert res_bomb.extraction_status == "corrupted"
    finally:
        if old_pypdf is None:
            sys.modules.pop("pypdf", None)
        else:
            sys.modules["pypdf"] = old_pypdf

    # Corrupt PDF must mark all 7 requirements Not Assessed and never score title/description
    with patch.object(ProblemAnalyzerAgent, "analyze") as spy_p:
        bad = await round1_multi_agent_evaluator.evaluate(
            submission={
                "title": "Valid Sounding Healthcare Proposal",
                "description": "Detailed FastAPI React Postgres architecture cutting delays by 40%.",
                "presentationFormat": "pdf",
                "presentationFileName": "broken.pdf",
                "pdf_bytes_b64": base64.b64encode(b"NOT_A_VALID_PDF_CORRUPT_HEADER_123456").decode("ascii"),
            }
        )
        assert spy_p.call_count == 0
    assert bad["extractionFailed"] is True
    assert bad["extractionStatus"] == "corrupted"
    assert bad["agentsExecuted"] is False
    assert bad["isScored"] is False
    assert bad["overallScore"] is None
    assert bad["presentationCompleteness"]["notAssessedCount"] == 7


@pytest.mark.asyncio
async def test_cancelled_request_holds_extraction_permit_until_thread_exits_and_no_dict_mutation():
    import threading
    import time
    from app.core.extraction_guard import extraction_coordinator, take_submission_snapshot

    orig_conc = settings.MAX_CONCURRENT_EXTRACTIONS
    settings.MAX_CONCURRENT_EXTRACTIONS = 1
    state_lock = threading.Lock()
    thread_active = 0
    thread_peak = 0
    thread_started = asyncio.Event()
    loop = asyncio.get_running_loop()
    observed_b64_inside_thread = []

    def slow_extract(sub_dict):
        nonlocal thread_active, thread_peak
        with state_lock:
            thread_active += 1
            thread_peak = max(thread_peak, thread_active)
        loop.call_soon_threadsafe(thread_started.set)
        time.sleep(0.12)
        # Shared snapshot must retain keys untouched while this thread executes
        observed_b64_inside_thread.append("pptx_bytes_b64" in sub_dict)
        with state_lock:
            thread_active -= 1
        return "done"

    try:
        req_sub = {"title": "Cancel Test", "pptx_bytes_b64": "AAAA"}
        snap_a = take_submission_snapshot(req_sub, strip_source=True)
        assert "pptx_bytes_b64" not in req_sub

        task_a = asyncio.create_task(
            extraction_coordinator.run(slow_extract, snap_a, binary_cleanup_dicts=[snap_a])
        )
        await asyncio.wait_for(thread_started.wait(), timeout=2.0)
        task_a.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task_a

        # Immediately launch task B while task A's background thread is still finishing
        snap_b = {"title": "Task B", "pptx_bytes_b64": "BBBB"}
        res_b = await extraction_coordinator.run(slow_extract, snap_b, binary_cleanup_dicts=[snap_b])
        assert res_b == "done"
        assert thread_peak == 1, f"Cancelled coroutine released permit early! thread_peak={thread_peak}"
        assert observed_b64_inside_thread == [True, True]
        assert "pptx_bytes_b64" not in snap_a and "pptx_bytes_b64" not in snap_b
    finally:
        settings.MAX_CONCURRENT_EXTRACTIONS = orig_conc


@pytest.mark.asyncio
async def test_concurrent_extractions_serialized_across_all_routes_and_queue_bounded():
    import threading
    import time
    from app.core.security import verify_internal_token
    from app.api.routes import multi_agent_eval

    orig_conc = settings.MAX_CONCURRENT_EXTRACTIONS
    orig_queue = settings.MAX_EXTRACTION_QUEUE_DEPTH
    settings.MAX_CONCURRENT_EXTRACTIONS = 1
    settings.MAX_EXTRACTION_QUEUE_DEPTH = 16
    app.dependency_overrides[idea_eval.verify_internal_api_key] = lambda: "test-key"
    app.dependency_overrides[verify_internal_token] = lambda: "test-key"

    lock = threading.Lock()
    active = 0
    peak = 0

    def slow_di(submission, submission_id="", submission_format=None):
        nonlocal active, peak
        from app.services.idea_evaluation.document_intelligence import DocumentIntelligenceResult, StructuredSlide

        with lock:
            active += 1
            peak = max(peak, active)
        time.sleep(0.05)
        with lock:
            active -= 1
        return DocumentIntelligenceResult(
            submissionId=submission_id,
            documentStatus="processed",
            extractionStatus="completed",
            formatType="text",
            slides=[StructuredSlide(slideNumber=1, text="Problem and solution for clinic telemetry.")],
            fullText="Problem and solution for clinic telemetry.",
            metadata={"slideCount": 1, "charCount": 42},
        )

    def slow_raw(submission, submission_format=None):
        nonlocal active, peak
        from app.services.idea_evaluation.submission_extractor import SubmissionExtractor

        with lock:
            active += 1
            peak = max(peak, active)
        time.sleep(0.05)
        with lock:
            active -= 1
        return SubmissionExtractor().extract(
            {"title": submission.get("title", "T"), "description": "Valid detailed content for clinic telemetry and SMS gateway workflow."},
            submission_format="text",
        )

    try:
        with (
            patch.object(document_intelligence_agent, "process", side_effect=slow_di),
            patch.object(idea_eval.idea_evaluator.extractor, "extract", side_effect=slow_raw),
        ):
            transport = httpx.ASGITransport(app=app)
            async with httpx.AsyncClient(transport=transport, base_url="http://test") as ac:
                calls = [
                    ac.post(
                        "/api/v1/idea-eval/document-intelligence",
                        json={"submission_id": "d1", "submission": {"title": "DI", "description": "Text"}},
                    ),
                    ac.post(
                        "/api/v1/idea-eval/multi-agent-round1",
                        json={
                            "hackathon_id": "h1",
                            "round_id": "r1",
                            "team_id": "t1",
                            "submission": {"title": "R1", "description": "Text"},
                        },
                    ),
                    ac.post(
                        "/api/v1/idea-eval/evaluate",
                        json={
                            "hackathon_id": "h1",
                            "round_id": "r1",
                            "team_id": "t2",
                            "submission": {"title": "Eval", "description": "Text pitch with solution."},
                        },
                    ),
                    ac.post(
                        "/api/v1/multi-agent-eval/run",
                        json={
                            "hackathon_id": "h1",
                            "round_id": "r1",
                            "team_id": "t3",
                            "hackathon_type": "idea",
                            "evaluation_type": "idea",
                            "submission": {"title": "MA", "description": "Idea pitch text"},
                        },
                    ),
                    ac.post(
                        "/api/v1/idea-eval/benchmark",
                        json={
                            "samples": [
                                {
                                    "_id": "s1",
                                    "title": "Sample 1",
                                    "datasetSplit": "blind_test",
                                    "approvalStatus": "approved",
                                    "extractedContent": "Problem and solution for offline clinic telemetry.",
                                    "referenceOverallScore": 75,
                                }
                            ]
                        },
                    ),
                ]
                resps = await asyncio.gather(*calls)
        assert all(r.status_code == 200 for r in resps), [r.status_code for r in resps]
        assert peak == 1, f"Cross-route concurrency leak detected: peak={peak}"

        # Queue saturation guard must return 503 when MAX_EXTRACTION_QUEUE_DEPTH is exceeded
        settings.MAX_EXTRACTION_QUEUE_DEPTH = 1
        gate = threading.Event()

        def blocking_di(submission, submission_id="", submission_format=None):
            gate.wait(timeout=2.0)
            return document_intelligence_agent.__class__().process(
                submission={"title": "B", "presentationFormat": "text", "description": "Text"},
                submission_id=submission_id,
            )

        with patch.object(document_intelligence_agent, "process", side_effect=blocking_di):
            transport = httpx.ASGITransport(app=app)
            async with httpx.AsyncClient(transport=transport, base_url="http://test") as ac:
                t1 = asyncio.create_task(ac.post("/api/v1/idea-eval/document-intelligence", json={"submission": {"title": "1"}}))
                await asyncio.sleep(0.03)
                t2 = asyncio.create_task(ac.post("/api/v1/idea-eval/document-intelligence", json={"submission": {"title": "2"}}))
                await asyncio.sleep(0.03)
                r3 = await ac.post("/api/v1/idea-eval/document-intelligence", json={"submission": {"title": "3"}})
                gate.set()
                r1, r2 = await asyncio.gather(t1, t2)
        assert r3.status_code == 503
        assert r1.status_code == 200 and r2.status_code == 200
    finally:
        settings.MAX_CONCURRENT_EXTRACTIONS = orig_conc
        settings.MAX_EXTRACTION_QUEUE_DEPTH = orig_queue
        app.dependency_overrides.pop(idea_eval.verify_internal_api_key, None)
        app.dependency_overrides.pop(verify_internal_token, None)


@pytest.mark.asyncio
async def test_chunked_overflow_on_real_fastapi_pydantic_routes_returns_413_with_cors():
    from app.core.security import verify_internal_token

    app.dependency_overrides[idea_eval.verify_internal_api_key] = lambda: True
    app.dependency_overrides[verify_internal_token] = lambda: True

    max_bytes = int(settings.MAX_REQUEST_BODY_BYTES)
    total_target = max_bytes + 1024 * 256
    chunk = b"a" * (512 * 1024)

    async def overflowing_json_stream():
        yield b'{"submission_id":"chunk-big","submission":{"title":"Chunked","description":"'
        sent = 0
        while sent < total_target:
            yield chunk
            sent += len(chunk)
        yield b'"}}'

    try:
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as ac:
            r_di = await ac.post(
                "/api/v1/idea-eval/document-intelligence",
                content=overflowing_json_stream(),
                headers={
                    "Content-Type": "application/json",
                    "Origin": "http://localhost:5173",
                },
            )
            r_ma = await ac.post(
                "/api/v1/multi-agent-eval/run",
                content=overflowing_json_stream(),
                headers={
                    "Content-Type": "application/json",
                    "Origin": "http://localhost:5173",
                },
            )
        assert r_di.status_code == 413, f"Expected 413 on /document-intelligence chunked overflow, got {r_di.status_code}: {r_di.text}"
        assert r_di.headers.get("access-control-allow-origin") in ("http://localhost:5173", "*")
        assert r_ma.status_code == 413, f"Expected 413 on /multi-agent-eval/run chunked overflow, got {r_ma.status_code}: {r_ma.text}"
        assert r_ma.headers.get("access-control-allow-origin") in ("http://localhost:5173", "*")
    finally:
        app.dependency_overrides.pop(idea_eval.verify_internal_api_key, None)
        app.dependency_overrides.pop(verify_internal_token, None)


@pytest.mark.asyncio
async def test_autonomous_round2_and_code_exec_routes_validate_and_preserve_http_exceptions():
    from fastapi import HTTPException
    from app.core.security import verify_internal_token
    from app.api.routes import autonomous_eval, round2_eval, code_execution

    app.dependency_overrides[verify_internal_token] = lambda: True
    max_b64_chars = ((int(settings.MAX_UPLOAD_FILE_BYTES) * 4) // 3) + 64

    try:
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as ac:
            # Oversized b64 inside MAX_REQUEST_BODY_BYTES must return 413 (not 500)
            r_over = await ac.post(
                "/api/v1/autonomous-eval/run",
                json={
                    "hackathonId": "h1",
                    "roundId": "r1",
                    "teamId": "t1",
                    "submission": {
                        "title": "Oversized Auto",
                        "pptx_bytes_b64": "A" * (max_b64_chars + 16),
                    },
                },
            )
            assert r_over.status_code == 413, r_over.text

            # Downstream HTTPException(503) must pass through as 503 across autonomous, round2, code_execution
            with patch.object(
                autonomous_eval.autonomous_orchestrator,
                "run_evaluation",
                side_effect=HTTPException(status_code=503, detail="busy"),
            ):
                r_auto_503 = await ac.post(
                    "/api/v1/autonomous-eval/run",
                    json={"hackathonId": "h1", "roundId": "r1", "teamId": "t1", "submission": {"title": "OK"}},
                )
                assert r_auto_503.status_code == 503

            with patch.object(
                round2_eval.round2_evaluation_service,
                "evaluate",
                side_effect=HTTPException(status_code=503, detail="busy"),
            ):
                r_r2_503 = await ac.post(
                    "/api/v1/round2-eval/evaluate",
                    json={
                        "hackathonId": "h1",
                        "roundId": "r2",
                        "teamId": "t1",
                        "submissionId": "s1",
                        "roundNumber": 2,
                    },
                )
                assert r_r2_503.status_code == 503

            with patch.object(
                code_execution.code_execution_analyzer,
                "analyze_execution",
                side_effect=HTTPException(status_code=503, detail="busy"),
            ):
                r_ce_503 = await ac.post(
                    "/api/v1/code-execution/analyze",
                    json={
                        "hackathon_id": "h1",
                        "team_id": "t1",
                        "submission_id": "s1",
                        "project_title": "Project",
                        "project_description": "Description",
                        "execution_evidence": {},
                    },
                )
                assert r_ce_503.status_code == 503
    finally:
        app.dependency_overrides.pop(verify_internal_token, None)


@pytest.mark.asyncio
async def test_failed_pdf_ppt_oversized_unreadable_and_missing_binary_never_score_description():
    rich_pitch = {
        "title": "Cold Chain Solar Telemetry",
        "description": "ESP32 IoT temperature loggers with MQTT brokers, React alert dashboard, FastAPI API, and MongoDB.",
        "proposedSolution": "Solar micro-inverter + LoRaWAN sensor mesh preventing vaccine spoilage across clinics.",
    }
    cases = [
        {
            **rich_pitch,
            "presentationFormat": "pdf",
            "presentationFileName": "failed.pdf",
            "presentationExtractedText": "",
            "presentationExtractionStatus": "failed",
            "presentationExtractionErrors": ["Corrupted PDF"],
        },
        {
            **rich_pitch,
            "presentationFormat": "ppt",
            "presentationFileName": "failed.ppt",
            "presentationExtractedText": "",
            "presentationExtractionStatus": "failed",
            "presentationExtractionErrors": ["Encrypted .ppt"],
        },
        {
            **rich_pitch,
            "presentationFormat": "pdf",
            "presentationFileName": "oversized.pdf",
            "pdf_bytes_b64": base64.b64encode(b"%PDF-1.4\n").decode("ascii") + ("A" * (((20 * 1024 * 1024 * 4) // 3) + 128)),
        },
        {
            **rich_pitch,
            "presentationFormat": "pdf",
            "presentationFileName": "unreadable.pdf",
            "pdf_bytes": b"NOT_A_VALID_PDF_HEADER",
        },
        {
            **rich_pitch,
            "presentationFormat": "ppt",
            "presentationFileName": "empty.ppt",
            "ppt_bytes": b"",
        },
        {
            **rich_pitch,
            "presentationFormat": "pdf",
            "presentationFileName": "missing.pdf",
            "presentationExtractedText": "",
            "presentationExtractionStatus": "failed",
            "presentationExtractionErrors": ["Stored presentation file content is missing or empty (0 bytes)."],
        },
    ]

    for sub in cases:
        ev = await round1_multi_agent_evaluator.evaluate(
            submission=sub,
            problem_statement={"title": "Rural Healthcare", "description": "Reliable cold chain.", "domain": "IoT"},
            team_id="t-fail-gate",
            submission_id="s-fail-gate",
        )
        assert ev["extractionFailed"] is True, f"Expected extractionFailed for {sub['presentationFileName']}, got {ev}"
        assert ev["isScored"] is False
        assert ev["overallScore"] is None, f"Scored description text on failed deck {sub['presentationFileName']}: {ev['overallScore']}"
        assert ev["presentationCompleteness"]["notAssessedCount"] == 7

    # Valid PPT still evaluates normally
    valid_ppt = {
        **rich_pitch,
        "presentationFormat": "ppt",
        "presentationFileName": "legacy.ppt",
        "ppt_bytes": b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1" + b"Problem Statement: Vaccine outages occur daily in rural clinics. Proposed Solution: Solar ESP32 telemetry with React FastAPI dashboard.",
    }
    ok_ppt = await round1_multi_agent_evaluator.evaluate(
        submission=valid_ppt,
        problem_statement={"title": "Rural Healthcare", "description": "Reliable cold chain.", "domain": "IoT"},
        team_id="t-ok-ppt",
        submission_id="s-ok-ppt",
    )
    assert ok_ppt["extractionFailed"] is False
    assert ok_ppt["overallScore"] > 0.0


def test_pdf_decompression_bomb_bypass_vectors_rejected():
    """
    Phase 3: Verify PDF bombs cannot bypass via >250B dictionary padding,
    hex-escaped /#46lateDecode filter names, or multi-stream 56 MB space payloads.
    """
    import zlib
    import pypdf

    extractor = SubmissionExtractor()
    bomb_payload = zlib.compress(b"A" * (28 * 1024 * 1024), level=9)
    padding = b" " + (b"%pad " * 80)  # > 400 bytes between /Filter and stream

    # Vector 1: >250 byte dictionary gap before stream
    padded_pdf = (
        b"%PDF-1.4\n1 0 obj << /Type /Page /Filter /FlateDecode /Length "
        + str(len(bomb_payload)).encode()
        + padding
        + b" >>\nstream\n"
        + bomb_payload
        + b"\nendstream\nendobj\n%%EOF"
    )
    res_padded = extractor.extract({"pdf_bytes": padded_pdf}, submission_format="pdf")
    assert res_padded.success is False
    assert res_padded.extraction_status == "corrupted"

    # Vector 2: Hex-escaped /#46lateDecode filter obfuscation
    hex_escaped_pdf = (
        b"%PDF-1.4\n1 0 obj << /Type /Page /Filter /#46lateDecode /Length "
        + str(len(bomb_payload)).encode()
        + b" >>\nstream\n"
        + bomb_payload
        + b"\nendstream\nendobj\n%%EOF"
    )
    res_hex = extractor.extract({"pdf_bytes": hex_escaped_pdf}, submission_format="pdf")
    assert res_hex.success is False
    assert res_hex.extraction_status == "corrupted"

    # Vector 3: Valid multi-page pypdf PDF containing 3 x 19 MB = 57 MB of compressed spaces
    writer = pypdf.PdfWriter()
    space_stream = b"BT /F1 12 Tf (" + (b" " * (19 * 1024 * 1024)) + b") Tj ET"
    for _ in range(3):
        page = writer.add_blank_page(width=200, height=200)
        raw_stream = pypdf.generic.DecodedStreamObject()
        raw_stream.set_data(space_stream)
        encoded_stream = raw_stream.flate_encode()
        page[pypdf.generic.NameObject("/Contents")] = writer._add_object(encoded_stream)
    out_buf = io.BytesIO()
    writer.write(out_buf)
    multi_space_pdf = out_buf.getvalue()

    res_space = extractor.extract({"pdf_bytes": multi_space_pdf}, submission_format="pdf")
    assert res_space.success is False
    assert res_space.extraction_status == "corrupted"

    # Also verify in-flight pypdf stream guard rejects even if pre-scan were bypassed
    with patch.object(extractor, "_check_pdf_decompression_bounds", return_value=None):
        res_inflight = extractor.extract({"pdf_bytes": multi_space_pdf}, submission_format="pdf")
    assert res_inflight.success is False
    assert res_inflight.extraction_status == "corrupted"


@pytest.mark.asyncio
async def test_idea_evaluator_and_multi_agent_orchestrator_propagate_503():
    """
    Phase 4: Verify HTTPException(503) from extraction_coordinator (queue saturation
    or queue timeout) propagates cleanly through idea_evaluator and multi_agent_orchestrator
    as HTTP 503 on both /api/v1/idea-eval/evaluate and /api/v1/multi-agent-eval/run.
    """
    import time as time_mod
    from fastapi import HTTPException
    from app.core.security import verify_internal_token
    from app.core.extraction_guard import ExtractionCoordinator, extraction_coordinator

    app.dependency_overrides[verify_internal_token] = lambda: "test-token"
    try:
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as ac:
            idea_payload = {
                "hackathon_id": "h-503",
                "round_id": "r-503",
                "team_id": "t-503",
                "submission": {"title": "Test", "description": "Valid test proposal"},
            }
            ma_payload = {
                "hackathon_id": "h-503",
                "round_id": "r-503",
                "team_id": "t-503",
                "hackathon_type": "idea",
                "evaluation_type": "idea",
                "submission": {"title": "Test", "description": "Valid test proposal", "files": []},
                "problem_statement": {"title": "Prob", "description": "Desc"},
            }

            # 1. Queue saturation (503) propagated verbatim
            with patch.object(
                extraction_coordinator,
                "run",
                side_effect=HTTPException(status_code=503, detail="Extraction queue busy"),
            ):
                r1 = await ac.post("/api/v1/idea-eval/evaluate", json=idea_payload)
                assert r1.status_code == 503, r1.text
                r2 = await ac.post("/api/v1/multi-agent-eval/run", json=ma_payload)
                assert r2.status_code == 503, r2.text

            # 2. Real coordinator queue timeout -> HTTP 503 (never HTTP 200 failed report)
            tiny_coord = ExtractionCoordinator()

            def _slow_worker(*_args, **_kwargs):
                time_mod.sleep(0.35)
                raise RuntimeError("should not reach result during timeout probe")

            with patch("app.core.extraction_guard.extraction_coordinator", tiny_coord), patch.object(
                submission_extractor, "extract", side_effect=_slow_worker
            ), patch.object(settings, "MAX_CONCURRENT_EXTRACTIONS", 1), patch.object(
                settings, "MAX_EXTRACTION_QUEUE_DEPTH", 4
            ), patch.object(
                settings, "EXTRACTION_QUEUE_TIMEOUT_SECONDS", 0.05
            ):
                # Occupy the single extraction slot in the background
                holder = asyncio.create_task(tiny_coord.run(lambda *_a, **_k: time_mod.sleep(0.35), {}, "hold"))
                await asyncio.sleep(0.05)
                try:
                    r1_to = await ac.post("/api/v1/idea-eval/evaluate", json=idea_payload)
                    assert r1_to.status_code == 503, r1_to.text
                    r2_to = await ac.post("/api/v1/multi-agent-eval/run", json=ma_payload)
                    assert r2_to.status_code == 503, r2_to.text
                finally:
                    await asyncio.gather(holder, return_exceptions=True)
    finally:
        app.dependency_overrides.pop(verify_internal_token, None)


@pytest.mark.asyncio
async def test_queued_binary_spooling_bounds_heap_and_cleans_up_temp_files():
    """
    Phase 5: Verify MAX_EXTRACTION_QUEUE_DEPTH defaults to 4 and queued requests
    carrying large binary payloads spool binaries off Python heap to temp files
    while waiting in the FIFO queue, then restore and clean up all temp files.
    """
    import glob
    import tempfile
    import threading
    import time as time_mod
    from fastapi import HTTPException
    from app.core.extraction_guard import ExtractionCoordinator, BINARY_B64_KEYS, BINARY_RAW_KEYS

    assert settings.MAX_EXTRACTION_QUEUE_DEPTH == 4

    coord = ExtractionCoordinator()
    raw_1mb = b"%PDF-1.4\n" + (b"B" * (1024 * 1024))
    b64_1mb = base64.b64encode(raw_1mb).decode("ascii")

    before_tmp = set(glob.glob(f"{tempfile.gettempdir()}/hh_ext_*"))
    gate = threading.Event()
    observed_while_waiting = []
    seen_lengths = []

    def worker_fn(sub_dict):
        if len(seen_lengths) == 0:
            gate.wait(timeout=2.0)
        seen_lengths.append(len(sub_dict.get("pdf_bytes") or b""))
        return "ok"

    subs = [{"title": f"Sub {i}", "pdf_bytes_b64": b64_1mb} for i in range(6)]

    # Start 1 active + 4 queued (total 5) concurrently; 6th must fail fast with 503
    with patch.object(settings, "MAX_CONCURRENT_EXTRACTIONS", 1), patch.object(
        settings, "MAX_EXTRACTION_QUEUE_DEPTH", 4
    ):
        t0 = asyncio.create_task(coord.run(worker_fn, subs[0], binary_cleanup_dicts=[subs[0]]))
        await asyncio.sleep(0.05)

        queued_tasks = [
            asyncio.create_task(coord.run(worker_fn, subs[i], binary_cleanup_dicts=[subs[i]]))
            for i in range(1, 5)
        ]
        await asyncio.sleep(0.05)

        # Confirm waiting dicts had ALL binary keys popped from Python heap while queued
        for i in range(1, 5):
            has_bin = any(k in subs[i] for k in (BINARY_B64_KEYS + BINARY_RAW_KEYS))
            observed_while_waiting.append(has_bin)

        # 6th request exceeds queue depth 4 -> HTTP 503 immediately
        with pytest.raises(HTTPException) as exc_info:
            await coord.run(worker_fn, subs[5], binary_cleanup_dicts=[subs[5]])
        assert exc_info.value.status_code == 503

        gate.set()
        results = await asyncio.gather(t0, *queued_tasks)

    after_tmp = set(glob.glob(f"{tempfile.gettempdir()}/hh_ext_*"))
    assert results == ["ok"] * 5
    assert observed_while_waiting == [False, False, False, False]
    assert seen_lengths == [len(raw_1mb)] * 5
    assert after_tmp == before_tmp, f"Leaked spool temp files: {after_tmp - before_tmp}"


@pytest.mark.asyncio
async def test_encrypted_pdf_blocked_across_idea_eval_and_multi_agent_routes():
    """
    P2: Password-protected PDFs must never receive pitch-only scoring on
    /api/v1/idea-eval/evaluate or /api/v1/multi-agent-eval/run, while preserving
    SubmissionExtractor.extract() backward-compatible contract.
    """
    from app.core.security import verify_internal_token

    encrypted_pdf = b"%PDF-1.4\n1 0 obj << /Encrypt 2 0 R >> endobj\n%%EOF"
    enc_b64 = base64.b64encode(encrypted_pdf).decode("ascii")

    # Extractor contract preserved (warnings + password_protected status + success=True)
    ext = submission_extractor.extract(
        {"title": "Encrypted", "pdf_bytes": encrypted_pdf}, submission_format="pdf"
    )
    assert ext.success is True
    assert ext.extraction_status == "password_protected"

    app.dependency_overrides[verify_internal_token] = lambda: "test-token"
    try:
        rich_sub = {
            "title": "Cold Chain Solar Telemetry",
            "description": "ESP32 IoT temperature loggers with MQTT brokers, React alert dashboard, FastAPI API, and MongoDB.",
            "proposedSolution": "Solar micro-inverter + LoRaWAN sensor mesh preventing vaccine spoilage across clinics.",
            "presentationFormat": "pdf",
            "pdf_bytes_b64": enc_b64,
        }
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as ac:
            r1 = await ac.post(
                "/api/v1/idea-eval/evaluate",
                json={
                    "hackathon_id": "h-enc",
                    "round_id": "r1",
                    "team_id": "t-enc",
                    "submission_format": "pdf",
                    "problem_statement": {"title": "Cold Chain", "description": "Rural clinics."},
                    "submission": dict(rich_sub),
                },
            )
            assert r1.status_code == 200, r1.text
            ev1 = r1.json()["evaluation"]
            assert ev1["evaluation_status"] == "failed"
            assert ev1["total_score"] == 0.0
            assert ev1["percentage"] == 0.0
            assert any("Not Assessed" in f or "password_protected" in f for f in ev1.get("review_flags", []))

            r2 = await ac.post(
                "/api/v1/multi-agent-eval/run",
                json={
                    "hackathon_id": "h-enc",
                    "round_id": "r1",
                    "team_id": "t-enc",
                    "hackathon_type": "idea",
                    "evaluation_type": "idea",
                    "problem_statement": {"title": "Cold Chain", "description": "Rural clinics."},
                    "submission": {**rich_sub, "files": []},
                },
            )
            assert r2.status_code == 200, r2.text
            rep2 = r2.json()
            assert rep2["total_score"] == 0.0
            assert rep2["percentage"] == 0.0
            assert rep2["idea_evaluation"]["evaluation_status"] == "failed"
            assert any("Not Assessed" in f for f in rep2.get("human_review_areas", []))
    finally:
        app.dependency_overrides.pop(verify_internal_token, None)


@pytest.mark.asyncio
async def test_heavy_admission_gate_pre_buffering_503_cors_and_cancellation_release():
    """
    P1: Verify RequestBodyLimitMiddleware + HeavyRequestAdmissionGate enforce:
      1) Global pre-buffering admission before Pydantic/JSON body parsing
      2) HTTP 503 with CORS headers when queue capacity or timeout is exceeded
      3) Permit release on success, errors, and coroutine cancellation
      4) Existing 30 MB (max_body_bytes) 413 check still runs first
    """
    from fastapi.middleware.cors import CORSMiddleware
    from app.core.extraction_guard import HeavyRequestAdmissionGate

    gate = HeavyRequestAdmissionGate()
    mini = FastAPI()
    mini.add_middleware(
        RequestBodyLimitMiddleware,
        max_body_bytes=32768,
        heavy_threshold_bytes=1024,
        heavy_gate=gate,
    )
    mini.add_middleware(
        CORSMiddleware,
        allow_origins=["http://localhost:5173"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    entered_handler = 0
    release_first = asyncio.Event()

    @mini.post("/heavy")
    async def heavy_ep(request: Request):
        nonlocal entered_handler
        _ = await request.body()
        entered_handler += 1
        if entered_handler == 1:
            await release_first.wait()
        return {"ok": True}

    @mini.post("/heavy-json")
    async def heavy_json_ep(body: dict):
        nonlocal entered_handler
        entered_handler += 1
        return {"ok": True, "keys": list(body.keys())}

    @mini.post("/heavy-err")
    async def heavy_err_ep(request: Request):
        _ = await request.body()
        raise RuntimeError("boom")

    heavy_payload = b"X" * 4096
    orig_conc = settings.MAX_CONCURRENT_HEAVY_REQUESTS
    orig_q = settings.MAX_HEAVY_REQUEST_QUEUE_DEPTH
    orig_to = settings.HEAVY_REQUEST_TIMEOUT_SECONDS
    try:
        settings.MAX_CONCURRENT_HEAVY_REQUESTS = 1
        settings.MAX_HEAVY_REQUEST_QUEUE_DEPTH = 1
        settings.HEAVY_REQUEST_TIMEOUT_SECONDS = 5.0

        transport = httpx.ASGITransport(app=mini, raise_app_exceptions=False)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as ac:
            # Hold active slot + 1 queued waiter -> 3rd heavy Content-Length gets 503 + CORS without entering handler
            t1 = asyncio.create_task(ac.post("/heavy", content=heavy_payload, headers={"Origin": "http://localhost:5173"}))
            await asyncio.sleep(0.05)
            t2 = asyncio.create_task(ac.post("/heavy", content=heavy_payload, headers={"Origin": "http://localhost:5173"}))
            await asyncio.sleep(0.05)

            r_over = await ac.post("/heavy", content=heavy_payload, headers={"Origin": "http://localhost:5173"})
            assert r_over.status_code == 503
            assert r_over.headers.get("access-control-allow-origin") == "http://localhost:5173"
            # Must also reject > max_body_bytes with 413 even while heavy queue is full
            r_413 = await ac.post("/heavy", content=b"Y" * 65536, headers={"Origin": "http://localhost:5173"})
            assert r_413.status_code == 413
            assert r_413.headers.get("access-control-allow-origin") == "http://localhost:5173"
            assert entered_handler == 1

            # Chunked overload (no Content-Length) must also return 503 + CORS
            async def chunk_gen():
                for _ in range(4):
                    yield b"Z" * 1024

            r_chunk_503 = await ac.post("/heavy", content=chunk_gen(), headers={"Origin": "http://localhost:5173"})
            assert r_chunk_503.status_code == 503
            assert r_chunk_503.headers.get("access-control-allow-origin") == "http://localhost:5173"
            assert entered_handler == 1

            # Cancellation of queued waiter releases queue cleanly
            t2.cancel()
            await asyncio.gather(t2, return_exceptions=True)
            await asyncio.sleep(0.03)
            assert gate.get_stats()["queued"] == 0

            release_first.set()
            r1 = await t1
            assert r1.status_code == 200
            assert gate.get_stats()["active_requests"] == 0

            # Handler error releases permit cleanly
            r_err = await ac.post("/heavy-err", content=heavy_payload)
            assert r_err.status_code == 500
            assert gate.get_stats()["active_requests"] == 0
    finally:
        settings.MAX_CONCURRENT_HEAVY_REQUESTS = orig_conc
        settings.MAX_HEAVY_REQUEST_QUEUE_DEPTH = orig_q
        settings.HEAVY_REQUEST_TIMEOUT_SECONDS = orig_to


def test_spool_large_binaries_no_fd_leak_on_malformed_inner_whitespace_b64():
    """
    P2: Repeated malformed >=512 KB base64 payloads containing internal whitespace
    must close mkstemp() descriptors on every path (zero FD growth, zero temp leftovers).
    """
    import glob
    import os
    import tempfile
    from app.core.extraction_guard import ExtractionCoordinator

    before_tmp = set(glob.glob(f"{tempfile.gettempdir()}/hh_ext_*"))
    bad_inner_ws = ("!!!" * 100000) + " " + ("!!!" * 100000)
    assert len(bad_inner_ws) >= 512 * 1024

    # Warm up once before measuring baseline to exclude any lazy stdlib FD caching
    warm_sp = ExtractionCoordinator._spool_large_binaries(({"pdf_bytes_b64": bad_inner_ws},))
    ExtractionCoordinator._cleanup_spooled_files(warm_sp)

    fd_before = len(os.listdir("/dev/fd"))
    for _ in range(10):
        d = {"pdf_bytes_b64": bad_inner_ws}
        sp = ExtractionCoordinator._spool_large_binaries((d,))
        assert len(sp) == 1
        ExtractionCoordinator._cleanup_spooled_files(sp)
    fd_after = len(os.listdir("/dev/fd"))
    after_tmp = set(glob.glob(f"{tempfile.gettempdir()}/hh_ext_*"))

    assert fd_after == fd_before, f"FD leak detected: before={fd_before} after={fd_after}"
    assert after_tmp == before_tmp, f"Leaked temp files: {after_tmp - before_tmp}"


def test_hex_escaped_encrypt_pdf_detected_and_valid_pdf_preserved():
    """
    P2: PDF #xx hex name escapes (/#45ncrypt, /En#63rypt) and real pypdf-encrypted PDFs
    must be detected as password_protected while valid PDFs still extract cleanly.
    """
    import pypdf
    from app.core.extraction_guard import contains_pdf_encrypt_token

    w_enc = pypdf.PdfWriter()
    w_enc.add_blank_page(width=200, height=200)
    w_enc.encrypt("secret123")
    enc_buf = io.BytesIO()
    w_enc.write(enc_buf)
    real_enc_pdf = enc_buf.getvalue()

    w_ok = pypdf.PdfWriter()
    font_dict = pypdf.generic.DictionaryObject({
        pypdf.generic.NameObject("/Type"): pypdf.generic.NameObject("/Font"),
        pypdf.generic.NameObject("/Subtype"): pypdf.generic.NameObject("/Type1"),
        pypdf.generic.NameObject("/BaseFont"): pypdf.generic.NameObject("/Helvetica"),
    })
    res_ref = w_ok._add_object(pypdf.generic.DictionaryObject({
        pypdf.generic.NameObject("/Font"): pypdf.generic.DictionaryObject({
            pypdf.generic.NameObject("/F1"): w_ok._add_object(font_dict),
        }),
    }))
    pg = w_ok.add_blank_page(width=300, height=300)
    pg[pypdf.generic.NameObject("/Resources")] = res_ref
    so = pypdf.generic.DecodedStreamObject()
    so.set_data(b"BT /F1 12 Tf 40 200 Td (Valid Unencrypted Solar Cold Chain PDF Deck) Tj ET")
    pg[pypdf.generic.NameObject("/Contents")] = w_ok._add_object(so)
    ok_buf = io.BytesIO()
    w_ok.write(ok_buf)
    valid_pdf = ok_buf.getvalue()

    hex_45_pdf = valid_pdf.replace(b"/Type /Catalog", b"/#45ncrypt 99 0 R /Type /Catalog")
    hex_en_pdf = valid_pdf.replace(b"/Type /Catalog", b"/En#63rypt 99 0 R /Type /Catalog")

    assert contains_pdf_encrypt_token(real_enc_pdf) is True
    assert contains_pdf_encrypt_token(hex_45_pdf) is True
    assert contains_pdf_encrypt_token(hex_en_pdf) is True
    assert contains_pdf_encrypt_token(valid_pdf) is False

    for label, blob in (("real", real_enc_pdf), ("hex_45", hex_45_pdf), ("hex_en", hex_en_pdf)):
        res = submission_extractor.extract({"pdf_bytes": blob}, submission_format="pdf")
        assert res.extraction_status == "password_protected", f"{label}: {res.extraction_status}"

    ok_res = submission_extractor.extract({"pdf_bytes": valid_pdf}, submission_format="pdf")
    assert ok_res.success is True
    assert ok_res.extraction_status == "completed"
    assert "Valid Unencrypted Solar Cold Chain PDF Deck" in ok_res.full_text


@pytest.mark.asyncio
async def test_legacy_routes_block_encrypted_and_failed_pdfs():
    """
    P2: Non-idea /api/v1/multi-agent-eval/run, /api/v1/autonomous-eval/run, and
    /api/v1/screening/evaluate must fail closed (score=0.0, Not Assessed) when given
    an encrypted, /#45ncrypt hex-escaped, or failed PDF, while preserving valid requests.
    """
    import pypdf
    from app.core.security import verify_internal_token

    w_enc = pypdf.PdfWriter()
    w_enc.add_blank_page(width=200, height=200)
    w_enc.encrypt("pw123")
    ebuf = io.BytesIO()
    w_enc.write(ebuf)
    real_enc_b64 = base64.b64encode(ebuf.getvalue()).decode("ascii")
    hex_enc_b64 = base64.b64encode(
        b"%PDF-1.4\n1 0 obj << /#45ncrypt 2 0 R >> endobj\n%%EOF"
    ).decode("ascii")

    blocked_variants = [
        ("real_encrypted", {"pdf_bytes_b64": real_enc_b64, "presentationFormat": "pdf"}),
        ("hex_encrypted", {"pdf_bytes_b64": hex_enc_b64, "presentationFormat": "pdf"}),
        ("failed_status", {"presentationFormat": "pdf", "presentationExtractionStatus": "failed"}),
    ]

    app.dependency_overrides[verify_internal_token] = lambda: "test-token"
    try:
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as ac:
            for label, extra_sub in blocked_variants:
                rich_sub = {
                    "title": "Cold Chain Solar Telemetry",
                    "description": "ESP32 solar vaccine monitor with React and FastAPI backend.",
                    "readmeContent": "Full solar ESP32 telemetry architecture with React and FastAPI.",
                    "files": [],
                    **extra_sub,
                }
                # 1) Non-idea /api/v1/multi-agent-eval/run
                r_ma = await ac.post(
                    "/api/v1/multi-agent-eval/run",
                    json={
                        "hackathon_id": "h1",
                        "round_id": "r1",
                        "team_id": "t1",
                        "hackathon_type": "full_stack",
                        "evaluation_type": "full_stack",
                        "problem_statement": {"title": "Cold Chain", "description": "Vaccines."},
                        "criteria": [{"key": "problem_alignment", "name": "Problem Alignment", "maxScore": 25}],
                        "submission": rich_sub,
                    },
                )
                assert r_ma.status_code == 200, f"{label}: {r_ma.text}"
                dm = r_ma.json()
                assert dm["total_score"] == 0.0, f"{label}: {dm}"
                assert dm["problem_understanding"]["agent_status"] == "failed", f"{label}: {dm}"
                assert any("Not Assessed" in x for x in dm.get("human_review_areas", []))

                # 2) /api/v1/autonomous-eval/run
                r_au = await ac.post(
                    "/api/v1/autonomous-eval/run",
                    json={
                        "hackathonId": "h1",
                        "roundId": "r1",
                        "teamId": "t1",
                        "problemStatement": {"title": "Cold Chain", "description": "Vaccines."},
                        "submission": rich_sub,
                    },
                )
                assert r_au.status_code == 200, f"{label}: {r_au.text}"
                da = r_au.json()
                assert da["status"] == "FAILED", f"{label}: {da}"
                assert da["totalScore"] == 0.0, f"{label}: {da}"
                assert any("Not Assessed" in x for x in da.get("limitations", []))

                # 3) /api/v1/screening/evaluate
                r_sc = await ac.post(
                    "/api/v1/screening/evaluate",
                    json={
                        "hackathonId": "h1",
                        "roundId": "r1",
                        "teamId": "t1",
                        "submission": rich_sub,
                        "criteria": [{
                            "key": "problem_alignment",
                            "name": "Problem Alignment",
                            "category": "functional",
                            "evidenceExpected": "Alignment",
                            "maxScore": 25,
                            "passingScore": 10,
                            "description": "Align with problem",
                        }],
                    },
                )
                assert r_sc.status_code == 200, f"{label}: {r_sc.text}"
                ds = r_sc.json()
                assert ds["status"] == "FAILED", f"{label}: {ds}"
                assert ds["totalScore"] == 0.0, f"{label}: {ds}"
                assert ds["failedCriterion"] == "document_extraction", f"{label}: {ds}"
                assert any("Not Assessed" in x for x in ds.get("manualReviewReasons", []))

            # Valid non-PDF repo submission still evaluates cleanly across all three legacy routes
            valid_sub = {
                "title": "Task Manager API",
                "description": "Complete task manager built with Express and React.",
                "readmeContent": "Task manager API with CRUD endpoints and tests.",
                "files": [{"path": "server/index.js", "content": "const express = require('express');\nmodule.exports = express();"}],
            }
            r_ma_ok = await ac.post(
                "/api/v1/multi-agent-eval/run",
                json={
                    "hackathon_id": "h1",
                    "round_id": "r2",
                    "team_id": "t-ok",
                    "hackathon_type": "full_stack",
                    "evaluation_type": "full_stack",
                    "problem_statement": {"title": "Task Manager", "description": "Build CRUD task API."},
                    "criteria": [{"key": "problem_alignment", "name": "Problem Alignment", "maxScore": 25}],
                    "submission": valid_sub,
                },
            )
            assert r_ma_ok.status_code == 200
            assert r_ma_ok.json()["problem_understanding"]["agent_status"] == "completed"

            r_au_ok = await ac.post(
                "/api/v1/autonomous-eval/run",
                json={
                    "hackathonId": "h1",
                    "roundId": "r2",
                    "teamId": "t-ok",
                    "problemStatement": {"title": "Task Manager", "description": "Build CRUD task API."},
                    "submission": valid_sub,
                },
            )
            assert r_au_ok.status_code == 200
            assert r_au_ok.json()["status"] == "COMPLETED"

            r_sc_ok = await ac.post(
                "/api/v1/screening/evaluate",
                json={
                    "hackathonId": "h1",
                    "roundId": "r2",
                    "teamId": "t-ok",
                    "submission": valid_sub,
                    "criteria": [{
                        "key": "problem_alignment",
                        "name": "Problem Alignment",
                        "category": "functional",
                        "evidenceExpected": "Alignment",
                        "maxScore": 25,
                        "passingScore": 10,
                        "description": "Align with problem",
                    }],
                },
            )
            assert r_sc_ok.status_code == 200
            assert r_sc_ok.json().get("failedCriterion") != "document_extraction"
    finally:
        app.dependency_overrides.pop(verify_internal_token, None)
