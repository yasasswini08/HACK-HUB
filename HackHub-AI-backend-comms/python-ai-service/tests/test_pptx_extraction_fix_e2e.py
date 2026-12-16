"""
HackHub AI — End-to-End Round 1 PPTX Extraction & Multi-Agent Gating Tests
Verifies:
  - python-pptx importability & /health extraction capabilities
  - Slide ordering, headings, paragraphs, grouped diagram shapes, tables & speaker notes
  - Valid PPTX related to the assigned problem -> full 7-agent evaluation
  - Valid PPTX unrelated to the assigned problem -> misalignment detection & score penalty
  - Valid PPTX with missing sections -> accurate Found vs Missing classification
  - Corrupted, malformed, password-protected, empty, and unsupported PPTX files ->
    explicit extractionStatus, downstream AI agents NOT started, all 7 requirements
    marked 'Not Assessed' (missingCount == 0), zero misleading scores.
"""
import base64
import io
import zipfile
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.services.idea_evaluation.submission_extractor import submission_extractor
from app.services.idea_evaluation.document_intelligence import document_intelligence_agent
from app.services.idea_evaluation.multi_agent_idea_evaluator import (
    round1_multi_agent_evaluator,
    ProblemAnalyzerAgent,
    InnovationAnalyzerAgent,
    TechnicalFeasibilityAgent,
    SolutionQualityAgent,
    ImpactAnalyzerAgent,
)


ASSIGNED_PROBLEM = {
    "_id": "ps_rural_telemetry_01",
    "code": "PS-HC-101",
    "title": "Offline Rural Vaccine Cold-Chain Telemetry & Triage",
    "domain": "Healthcare",
    "description": (
        "Rural primary health clinics lose temperature-sensitive vaccines due to frequent power "
        "blackouts and cellular dead zones. Build an offline-first cold-chain sensor buffering "
        "pipeline and nurse escalation triage dashboard."
    ),
    "constraints": "Must operate reliably during 6-hour internet blackouts on low-cost edge hardware.",
    "objectives": [
        "Continuously monitor vaccine cooler storage temperatures across rural clinics",
        "Trigger offline SMS escalation alerts and prioritize spoiled/at-risk vials for clinic nurses",
    ],
    "functionalRequirements": [
        "Local flash buffering during network blackouts until SMS/GSM sync resumes",
        "Automated nurse triage workflow and audit trail",
    ],
    "expectedOutcome": "Reduce rural clinic vaccine wastage by at least 30% in 90-day field pilots.",
}

RUBRIC = [
    {"key": "problem_understanding", "name": "Problem Understanding & Alignment", "weight": 25, "mandatory": True, "passingScore": 5},
    {"key": "innovation", "name": "Innovation & Uniqueness", "weight": 15, "mandatory": False, "passingScore": 0},
    {"key": "technical_feasibility", "name": "Technical Feasibility & Stack", "weight": 25, "mandatory": True, "passingScore": 5},
    {"key": "solution_quality", "name": "Solution Quality", "weight": 20, "mandatory": False, "passingScore": 0},
    {"key": "expected_impact", "name": "Target Users & Expected Outcome", "weight": 15, "mandatory": False, "passingScore": 0},
]


def _build_pptx_bytes(slides_spec, add_group_shape: bool = False) -> bytes:
    from pptx import Presentation
    from pptx.util import Inches

    prs = Presentation()
    layout = prs.slide_layouts[1]
    for s_idx, spec in enumerate(slides_spec):
        slide = prs.slides.add_slide(layout)
        if slide.shapes.title and spec.get("title") is not None:
            slide.shapes.title.text = spec["title"]
        body_lines = spec.get("body", [])
        if body_lines and len(slide.placeholders) > 1:
            tf = slide.placeholders[1].text_frame
            tf.text = body_lines[0]
            for extra in body_lines[1:]:
                p = tf.add_paragraph()
                p.text = extra
        if spec.get("table"):
            rows = spec["table"]
            tbl = slide.shapes.add_table(
                len(rows), len(rows[0]), Inches(0.8), Inches(3.8), Inches(7.2), Inches(1.6)
            ).table
            for r_i, row in enumerate(rows):
                for c_i, val in enumerate(row):
                    tbl.cell(r_i, c_i).text = val
        if add_group_shape and s_idx == 0:
            grp = slide.shapes.add_group_shape()
            tb = grp.shapes.add_textbox(Inches(1), Inches(5.2), Inches(6), Inches(0.8))
            tb.text_frame.text = "Grouped Architecture Node: Edge BLE Telemetry Buffer -> SMS Gateway"
        if spec.get("notes"):
            slide.notes_slide.notes_text_frame.text = spec["notes"]
    buf = io.BytesIO()
    prs.save(buf)
    return buf.getvalue()


def _build_empty_slides_pptx_bytes(num_slides: int = 2) -> bytes:
    from pptx import Presentation

    prs = Presentation()
    blank_layout = prs.slide_layouts[6]
    for _ in range(num_slides):
        prs.slides.add_slide(blank_layout)
    buf = io.BytesIO()
    prs.save(buf)
    return buf.getvalue()


def _build_zero_slide_pptx_bytes() -> bytes:
    from pptx import Presentation

    prs = Presentation()
    buf = io.BytesIO()
    prs.save(buf)
    return buf.getvalue()


def _build_malformed_zip_missing_pres_xml() -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("[Content_Types].xml", "<Types/>")
        zf.writestr("ppt/slides/slide1.xml", "<p:sld/>")
    return buf.getvalue()


class TestHealthAndExtractionCapabilities:
    def test_health_reports_python_pptx_installed(self):
        client = TestClient(app)
        resp = client.get("/health")
        assert resp.status_code == 200
        data = resp.json()
        assert data["status"] == "healthy"
        assert data["pptx_supported"] is True
        assert data["pptx_library"] == "python-pptx"
        assert bool(data["pptx_version"])


class TestRound1PptxEndToEndScenarios:
    @pytest.mark.asyncio
    async def test_1_valid_pptx_related_to_assigned_problem_preserves_order_tables_and_scores_high(self):
        pptx_bytes = _build_pptx_bytes(
            [
                {
                    "title": "Problem Statement: Rural Cold-Chain Spoilage",
                    "body": [
                        "Rural clinics lose 35% of temperature-sensitive vaccines during 8-hour power blackouts and cellular dead zones without offline freezer excursion alerts.",
                    ],
                },
                {
                    "title": "Proposed Solution: ColdGuard Telemetry Workflow",
                    "body": [
                        "Proposed Solution continuously samples freezer probes locally, triggers automatic GSM/SMS nurse escalation alerts when temperature drifts outside 2-8C, and provides a triage priority dashboard.",
                    ],
                },
                {
                    "title": "Innovation & Uniqueness",
                    "body": [
                        "Unlike cloud-only IoT loggers that drop readings offline, our hybrid edge ring-buffer compresses SMS deltas so zero excursion events are lost during blackouts.",
                    ],
                },
                {
                    "title": "Target Users & Impact",
                    "body": [
                        "Primary beneficiaries are rural primary health clinic nurses and district vaccine officers covering 45 rural clinics, protecting 1,500+ vaccine vials monthly.",
                    ],
                },
                {
                    "title": "Technical Approach",
                    "body": [
                        "ESP32 BLE probe logs readings to SQLite flash every 60s; edge service syncs compressed batches over GSM/REST webhook to FastAPI backend with PostgreSQL storage and nurse alert queue.",
                    ],
                    "table": [
                        ["Layer", "Responsibility"],
                        ["Edge Sensor Buffer", "SQLite 72h offline ring buffer"],
                        ["Ingestion API", "FastAPI JWT Telemetry Sync"],
                    ],
                },
                {
                    "title": "Technology Stack",
                    "body": [
                        "ESP32 & SQLite for resilient offline sensor buffering; FastAPI (Python) REST API for backend triage; PostgreSQL for durable audit storage; React dashboard for clinic nurse workflow.",
                    ],
                },
                {
                    "title": "Expected Outcome",
                    "body": [
                        "Reduce rural clinic vaccine spoilage by 35% within 90-day pilot clinics and shrink excursion alert latency from 6 hours to under 3 minutes.",
                    ],
                    "notes": "Pilot validation benchmarked across 5 district clinics with nurse feedback.",
                },
            ],
            add_group_shape=True,
        )
        b64 = base64.b64encode(pptx_bytes).decode("utf-8")

        res = await round1_multi_agent_evaluator.evaluate(
            submission={
                "title": "ColdGuard Offline Telemetry",
                "pptx_bytes_b64": b64,
                "presentationFormat": "pptx",
                "presentationFileName": "ColdGuardDeck.pptx",
            },
            problem_statement=ASSIGNED_PROBLEM,
            criteria=RUBRIC,
            domain="Full-stack Development",
            team_id="team-valid-related",
            submission_id="sub-valid-related",
        )

        di = res["documentIntelligence"]
        assert di["documentStatus"] == "processed"
        assert di["extractionStatus"] == "completed"
        assert len(di["slides"]) == 7
        assert [s["slideNumber"] for s in di["slides"]] == [1, 2, 3, 4, 5, 6, 7]
        assert "Grouped Architecture Node" in di["slides"][0]["text"]
        assert any(di["slides"][4]["tables"])
        assert "Pilot validation benchmarked" in di["slides"][6]["speakerNotes"]

        assert res["extractionFailed"] is False
        assert res["evaluationStatus"] == "completed"
        assert res["presentationCompleteness"]["foundCount"] == 7
        assert res["presentationCompleteness"]["missingCount"] == 0
        assert res["problemAlignment"]["overallRelevance"] == "aligned"
        assert res["problemAlignment"]["unrelatedProposalDetected"] is False
        assert res["overallScore"] >= 70.0
        assert len(res["agentOutputs"]) == 7

    @pytest.mark.asyncio
    async def test_2_valid_pptx_unrelated_to_assigned_problem_detected_and_penalized(self):
        pptx_bytes = _build_pptx_bytes([
            {"title": "Problem Statement", "body": ["Sneaker resellers suffer counterfeit e-commerce fashion storefront scams and unverified shoe marketplace pricing online."]},
            {"title": "Proposed Solution", "body": ["SneakerSwap marketplace storefront connects shoe buyers and sellers via verified fashion catalog checkout escrow and coupon bidding."]},
            {"title": "Innovation & Uniqueness", "body": ["Unlike existing shoe marketplaces, visual sneaker stitching fingerprinting verifies limited-edition footwear storefronts before checkout."]},
            {"title": "Target Users & Impact", "body": ["Streetwear sneaker collectors, footwear merchants, and online fashion marketplace buyers across 40,000 retail orders."]},
            {"title": "Technical Approach", "body": ["Next.js marketplace storefront communicates with FastAPI CNN sneaker verification microservices, Redis order queue, Stripe checkout webhook, and PostgreSQL ledger."]},
            {"title": "Technology Stack", "body": ["Next.js for SSR e-commerce UI; FastAPI and PyTorch for sneaker classification; PostgreSQL for marketplace transactions; Docker containers."]},
            {"title": "Expected Outcome", "body": ["Reduce counterfeit sneaker marketplace disputes by 45% across 15,000 monthly e-commerce transactions."]},
        ])
        res = await round1_multi_agent_evaluator.evaluate(
            submission={
                "title": "SneakerSwap E-Commerce",
                "pptx_bytes_b64": base64.b64encode(pptx_bytes).decode("utf-8"),
                "presentationFormat": "pptx",
                "presentationFileName": "SneakerSwap.pptx",
            },
            problem_statement=ASSIGNED_PROBLEM,
            criteria=RUBRIC,
            domain="Full-stack Development",
            team_id="team-unrelated",
            submission_id="sub-unrelated",
        )
        assert res["extractionFailed"] is False
        assert res["documentIntelligence"]["documentStatus"] == "processed"
        assert res["problemAlignment"]["overallRelevance"] == "unrelated"
        assert res["problemAlignment"]["unrelatedProposalDetected"] is True
        assert res["problemAlignment"]["relevanceScore"] < 0.3
        assert res["overallScore"] < 55.0

    @pytest.mark.asyncio
    async def test_3_valid_pptx_with_missing_sections_flags_only_missing_requirements(self):
        pptx_bytes = _build_pptx_bytes([
            {"title": "Problem Statement", "body": ["Rural primary health clinics lose cold-chain vaccine doses during 8-hour blackouts without automated temperature excursion alerts."]},
            {"title": "Proposed Solution", "body": ["Our offline edge logger notifies clinic nurses via SMS escalation workflow when cooler temperatures drift past threshold."]},
            {"title": "Technology Stack", "body": ["ESP32 edge sensor probe, SQLite local flash ring buffer, FastAPI backend REST API, PostgreSQL database."]},
            # Intentionally missing: Innovation & Uniqueness, Target Users / Impact, Expected Outcome
        ])
        res = await round1_multi_agent_evaluator.evaluate(
            submission={
                "title": "Partial ColdChain",
                "pptx_bytes_b64": base64.b64encode(pptx_bytes).decode("utf-8"),
                "presentationFormat": "pptx",
                "presentationFileName": "PartialDeck.pptx",
            },
            problem_statement=ASSIGNED_PROBLEM,
            criteria=RUBRIC,
            domain="Full-stack Development",
            team_id="team-missing-sections",
            submission_id="sub-missing-sections",
        )
        assert res["extractionFailed"] is False
        assert res["documentIntelligence"]["documentStatus"] == "processed"
        comp = res["presentationCompleteness"]
        assert comp["foundCount"] >= 2
        assert comp["missingCount"] >= 2
        assert comp.get("notAssessedCount", 0) == 0
        assert res["sevenRequirements"]["expected_outcome"]["presenceStatus"] == "Missing"
        assert 20.0 < res["overallScore"] < 75.0

    @pytest.mark.asyncio
    async def test_4_corrupted_pptx_marks_all_seven_not_assessed_and_gates_ai_agents(self):
        corrupt_b64 = base64.b64encode(b"NOT_A_VALID_PPTX_FILE_CORRUPTED").decode("utf-8")

        with (
            patch.object(ProblemAnalyzerAgent, "analyze") as spy_p,
            patch.object(InnovationAnalyzerAgent, "analyze") as spy_i,
            patch.object(TechnicalFeasibilityAgent, "analyze") as spy_t,
            patch.object(SolutionQualityAgent, "analyze") as spy_s,
            patch.object(ImpactAnalyzerAgent, "analyze") as spy_im,
        ):
            res = await round1_multi_agent_evaluator.evaluate(
                submission={
                    "title": "Corrupt Team Deck",
                    "description": "This title/description must NOT mask a corrupted PPTX upload.",
                    "pptx_bytes_b64": corrupt_b64,
                    "presentationFormat": "pptx",
                    "presentationFileName": "BrokenDeck.pptx",
                },
                problem_statement=ASSIGNED_PROBLEM,
                criteria=RUBRIC,
                domain="Full-stack Development",
                team_id="team-corrupt",
                submission_id="sub-corrupt",
            )
            # Requirement 7: Downstream AI agents must NOT execute after failed extraction!
            assert spy_p.call_count == 0
            assert spy_i.call_count == 0
            assert spy_t.call_count == 0
            assert spy_s.call_count == 0
            assert spy_im.call_count == 0

        assert res["extractionFailed"] is True
        assert res["extractionStatus"] == "corrupted"
        assert res["agentsExecuted"] is False
        assert res["evaluationStatus"] == "failed"
        assert res["isScored"] is False
        assert res["recommendation"] == "needs_manual_review"
        assert "extraction_failure" in res["exceptionFlags"]
        assert res["documentIntelligence"]["documentStatus"] == "failed"
        assert res["documentIntelligence"]["missingSections"] == []

        # Requirement 6: Must mark all 7 requirements as Not Assessed, NEVER Missing!
        comp = res["presentationCompleteness"]
        assert comp["missingCount"] == 0
        assert comp["notAssessedCount"] == 7
        assert all(r["presenceStatus"] == "Not Assessed" for r in res["sevenRequirements"].values())
        assert all(m["status"] == "NOT_ASSESSED" for m in res["requirementsMatrix"])
        assert res["missingInformation"] == []
        assert res["problemAlignment"]["overallRelevance"] == "not_assessed"
        assert res["technicalFeasibility"]["verdict"] == "Not Assessed"

    @pytest.mark.asyncio
    async def test_5_malformed_password_protected_empty_and_unsupported_explicit_statuses(self):
        cases = [
            (
                "malformed",
                {
                    "title": "Malformed PPTX",
                    "pptx_bytes_b64": base64.b64encode(_build_malformed_zip_missing_pres_xml()).decode("utf-8"),
                    "presentationFormat": "pptx",
                    "presentationFileName": "Malformed.pptx",
                },
            ),
            (
                "password_protected",
                {
                    "title": "Encrypted PPTX",
                    "pptx_bytes_b64": base64.b64encode(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1ENCRYPTED_OLE2").decode("utf-8"),
                    "presentationFormat": "pptx",
                    "presentationFileName": "Locked.pptx",
                },
            ),
            (
                "empty",
                {
                    "title": "Empty Blank Slides PPTX",
                    "pptx_bytes_b64": base64.b64encode(_build_empty_slides_pptx_bytes(2)).decode("utf-8"),
                    "presentationFormat": "pptx",
                    "presentationFileName": "BlankSlides.pptx",
                },
            ),
            (
                "empty",
                {
                    "title": "Zero Slide PPTX",
                    "pptx_bytes_b64": base64.b64encode(_build_zero_slide_pptx_bytes()).decode("utf-8"),
                    "presentationFormat": "pptx",
                    "presentationFileName": "ZeroSlides.pptx",
                },
            ),
            (
                "unsupported",
                {
                    "title": "Unsupported DOCX Upload",
                    "presentationFileName": "Proposal.docx",
                    "presentationFormat": "docx",
                },
            ),
        ]

        for expected_status, sub_payload in cases:
            ext = submission_extractor.extract(sub_payload, submission_format=sub_payload.get("presentationFormat"))
            assert ext.success is False, f"Expected failure for {expected_status}"
            assert ext.extraction_status == expected_status, f"Got {ext.extraction_status} instead of {expected_status}"

            doc = document_intelligence_agent.process(sub_payload, submission_id=f"sub-{expected_status}")
            assert doc.documentStatus == "failed"
            assert doc.extractionStatus == expected_status
            assert doc.missingSections == []

            eval_out = await round1_multi_agent_evaluator.evaluate(
                submission=sub_payload,
                problem_statement=ASSIGNED_PROBLEM,
                criteria=RUBRIC,
                domain="Full-stack Development",
                team_id=f"team-{expected_status}",
            )
            assert eval_out["extractionFailed"] is True
            assert eval_out["extractionStatus"] == expected_status
            assert eval_out["agentsExecuted"] is False
            assert eval_out["presentationCompleteness"]["missingCount"] == 0
            assert eval_out["presentationCompleteness"]["notAssessedCount"] == 7
            assert all(r["presenceStatus"] == "Not Assessed" for r in eval_out["sevenRequirements"].values())
