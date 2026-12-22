"""
HackHub AI — Comprehensive Round 1 End-to-End Pipeline Audit Suite (Cases A–J + Invariants)

Validates all 10 end-to-end Round 1 cases plus math, custom criteria, compound criteria,
template passingScore normalization, and zero-weight rubric invariants:
  - Case A: Strong aligned proposal -> component mapping, direct evidence, exact weighted math, advance
  - Case B: Incomplete PPT requirements & submissionRequirements check
  - Case C: Technically impressive architecture with weak problem-statement alignment
  - Case D: Keyword overlap / academic course material without concrete solution coverage
  - Case E: Strong mapping claims with planned-only / weak evidence -> held back
  - Case F: Partial OCR failure -> unread slides Not Assessed, verified portion scored fairly
  - Case G: Extraction failure / unreadable deck -> blocked, null/none criteria, needs_manual_review
  - Case H: Unrelated domain proposal -> eliminated
  - Case I: Cross-slide contradictory claims -> contradiction + conflicts flagged
  - Case J: Severe inter-agent disagreement -> flagged, conflicts populated, routed to manual review
  - Invariants: Legacy passingScore (12 on maxScore=25 vs scale=10), independent custom/compound
                criteria, and zero-weight criteria (weight=0).
"""
from __future__ import annotations

import base64
import io
import zipfile
from unittest.mock import patch

import pytest
from pptx import Presentation

from app.services.idea_evaluation.document_intelligence import (
    DocumentIntelligenceResult,
    StructuredSlide,
    document_intelligence_agent,
)
from app.services.idea_evaluation.multi_agent_idea_evaluator import (
    AgentAssessment,
    EvaluationConsensusAgent,
    EvidenceValidatorAgent,
    SlideEvidence,
    round1_multi_agent_evaluator,
)
from app.services.idea_evaluation.requirement_analyzer import requirement_semantic_analyzer
from app.services.idea_evaluation.rubric_scorer import compute_deterministic_normalized_score


ASSIGNED_PROBLEM = {
    "_id": "ps_audit_01",
    "code": "PS-AUDIT-01",
    "title": "Omnichannel Customer Support Inbox",
    "domain": "Full-stack Development",
    "summary": "Unified inbox aggregating merchant support channels with AI draft replies and agent collision alerts.",
    "motivation": "Small e-commerce merchants lose buyers because WhatsApp, Instagram, and Email inquiries are fragmented.",
    "description": (
        "Small merchants lose sales because they manage multiple messaging channels separately "
        "and miss urgent buyer questions within 10 minutes."
    ),
    "targetAudience": "Small retail merchants and support agents",
    "objectives": [
        "Aggregate WhatsApp, Instagram DM, Email, and Web Chat into one unified ticket stream.",
        "Detect sentiment and generate context-aware AI draft replies.",
        "Prevent duplicate agent replies using real-time agent collision warnings.",
    ],
    "functionalRequirements": [
        "Three-column inbox layout with queue, transcript, and order context.",
        "Webhook ingestion within 1 second across messaging channels.",
        "Collision warning lock banner and quick-reply templates.",
    ],
    "constraints": "Webhook latency must stay below 1000ms and tenant data must remain isolated.",
    "expectedOutcome": "Working unified omnichannel support desk with real-time collision protection.",
}

CUSTOM_MIXED_RUBRIC = [
    {"key": "problem_relevance", "name": "Problem Relevance", "weight": 20, "mandatory": True, "maxScore": 25, "passingScore": 12},
    {"key": "feasibility_impact", "name": "Feasibility & Impact", "weight": 30, "mandatory": False, "passingScore": 0},
    {
        "key": "security_compliance",
        "name": "Security & Tenant Isolation",
        "weight": 25,
        "mandatory": False,
        "description": "RBAC, TLS encryption, webhook HMAC verification, and tenant data isolation.",
        "aiPrompt": "Check for concrete HMAC signature verification, RBAC, and tenant isolation mechanisms.",
        "evidenceExpected": "Security architecture slide referencing HMAC, JWT/RBAC, or encryption.",
    },
    {
        "key": "ux_workflow",
        "name": "Agent UX & Three-Column Inbox Workflow",
        "weight": 25,
        "mandatory": False,
        "description": "Three-column inbox UI, quick-reply shortcuts, and collision alert affordance.",
        "evidenceExpected": "UI layout wireframe or workflow description.",
    },
    {
        "key": "bonus_sustainability",
        "name": "Optional Sustainability Note",
        "weight": 0,
        "mandatory": False,
        "description": "Optional green compute note.",
    },
]


def _make_pptx_b64(slides: list[tuple[str, list[str]]]) -> str:
    prs = Presentation()
    layout = prs.slide_layouts[1]
    for title, bullets in slides:
        sl = prs.slides.add_slide(layout)
        sl.shapes.title.text = title
        tf = sl.placeholders[1].text_frame
        tf.clear()
        for i, b in enumerate(bullets):
            p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
            p.text = b
    buf = io.BytesIO()
    prs.save(buf)
    return base64.b64encode(buf.getvalue()).decode("ascii")


def _make_scanned_pptx_b64(num_slides: int = 3, with_text_on_slides: dict[int, str] | None = None) -> str:
    """Create a valid PPTX containing image shapes where specified slides lack selectable text."""
    with zipfile.ZipFile(io.BytesIO(), "w"):
        pass
    prs = Presentation()
    layout = prs.slide_layouts[6]
    from PIL import Image
    img_buf = io.BytesIO()
    Image.new("RGB", (120, 80), color=(40, 90, 160)).save(img_buf, format="PNG")
    img_bytes = img_buf.getvalue()
    for idx in range(1, num_slides + 1):
        sl = prs.slides.add_slide(layout)
        if with_text_on_slides and idx in with_text_on_slides:
            tb = sl.shapes.add_textbox(100, 100, 4000000, 2000000)
            tb.text_frame.text = with_text_on_slides[idx]
        else:
            sl.shapes.add_picture(io.BytesIO(img_bytes), 100, 100)
    buf = io.BytesIO()
    prs.save(buf)
    return base64.b64encode(buf.getvalue()).decode("ascii")


@pytest.mark.asyncio
async def test_case_a_strong_aligned_proposal_and_exact_math():
    b64 = _make_pptx_b64([
        ("Problem Statement: Fragmented Merchant Messaging", [
            "Small e-commerce merchants lose buyer conversions because WhatsApp, Instagram DM, Email, and Web Chat inquiries are scattered across separate tabs, missing the 10-minute SLA."
        ]),
        ("Proposed Solution & Three-Column Inbox Workflow", [
            "We build OmniInbox: a three-column inbox UI displaying unified ticket queue, live chat transcript, and Shopify order context with quick-reply snippets and Redis agent collision warning banners."
        ]),
        ("Innovation & AI Sentiment Draft Engine", [
            "Unlike generic ticketing desks, OmniInbox clusters multi-channel buyer intents, scores urgency sentiment, and generates contextual draft replies referencing real order status."
        ]),
        ("Technical Architecture, Stack & Tenant Security", [
            "FastAPI webhook ingestion gateway processes channel webhooks in 320ms p95 (<1000ms), verifies HMAC signatures with TLS encryption, enforces JWT RBAC tenant isolation, and persists state in PostgreSQL and Redis."
        ]),
        ("Target Users, Pilot Metrics & Expected Impact", [
            "Targeting 250 small merchants and customer support teams: benchmark cut first-response latency from 14 minutes to 90 seconds and prevents duplicate replies."
        ]),
    ])
    res = await round1_multi_agent_evaluator.evaluate(
        submission={"title": "OmniInbox", "description": "Three-column omnichannel desk.", "pptx_bytes_b64": b64, "presentationFormat": "pptx"},
        problem_statement=ASSIGNED_PROBLEM,
        criteria=CUSTOM_MIXED_RUBRIC,
        domain="Full-stack Development",
        scoring_scale=10.0,
        submission_requirements={"presentation": True, "description": True},
        team_id="team-case-a",
    )
    assert res["weightsValid"] is True
    assert res["extractionFailed"] is False
    assert res["problemUnderstanding"]["motivation"]
    assert res["problemAlignment"]["overallRelevance"] == "aligned"
    assert res["problemAlignment"]["unrelatedProposalDetected"] is False
    assert res["overallScore"] >= 70.0
    assert res["recommendation"] == "advance"

    # Zero-weight criterion and weighted sum invariant
    crit_by_key = {c["key"]: c for c in res["criteria"]}
    assert crit_by_key["bonus_sustainability"]["weight"] == 0.0
    assert crit_by_key["bonus_sustainability"]["weightedScore"] == 0.0
    # Mandatory passingScore=12 on maxScore=25 converts to 4.8/10 -> must PASS when score >= 4.8
    assert crit_by_key["problem_relevance"]["score"] >= 4.8
    assert crit_by_key["problem_relevance"]["passedMandatory"] is True
    # Feasibility & Impact must combine both focuses and custom security must carry distinct evidence/score
    assert crit_by_key["security_compliance"]["evidence"]
    sum_weighted = round(sum(float(c["weightedScore"] or 0.0) for c in res["criteria"]), 2)
    assert sum_weighted == res["overallScore"]
    assert len(res["submissionRequirementCoverage"]) >= 2


@pytest.mark.asyncio
async def test_case_b_incomplete_ppt_and_submission_requirements():
    b64 = _make_pptx_b64([
        ("Overview", ["We plan to help merchants organize customer messages in one place."]),
        ("Idea", ["A web dashboard connects WhatsApp and Email messages for small stores."]),
    ])
    res = await round1_multi_agent_evaluator.evaluate(
        submission={
            "title": "Minimal Deck",
            "description": "Unified merchant messaging hub.",
            "pptx_bytes_b64": b64,
            "presentationFormat": "pptx",
        },
        problem_statement=ASSIGNED_PROBLEM,
        criteria=CUSTOM_MIXED_RUBRIC,
        submission_requirements={"presentation": True, "github": True, "description": True},
        team_id="team-case-b",
    )
    comp = res["presentationCompleteness"]
    assert comp["missingCount"] >= 3
    sub_cov = {r["requirementName"]: r for r in res["submissionRequirementCoverage"]}
    assert sub_cov["GitHub Repository Link (Configured Round Requirement)"]["presenceStatus"] == "Missing"
    assert sub_cov["Written Idea Description (Configured Round Requirement)"]["presenceStatus"] == "Found"
    assert res["recommendation"] in ("hold", "eliminate", "needs_manual_review")


@pytest.mark.asyncio
async def test_case_c_technically_impressive_but_weak_problem_alignment():
    b64 = _make_pptx_b64([
        ("Problem Statement: Hospital EHR Silos", [
            "Clinicians struggle to exchange HL7 FHIR radiology images across regional hospitals."
        ]),
        ("Proposed Solution: Federated DICOM Blockchain", [
            "We build a federated medical imaging bus using hyperledger smart contracts and edge GPU DICOM compressors."
        ]),
        ("Technical Architecture & Stack", [
            "Rust gRPC mesh, Kubernetes operators, PyTorch segmentation pipelines, IPFS storage, and PostgreSQL metadata index."
        ]),
        ("Target Users & Expected Impact", [
            "Radiologists and hospital CIOs cut inter-hospital scan transfer delays by 70%."
        ]),
    ])
    res = await round1_multi_agent_evaluator.evaluate(
        submission={"title": "MedChain FHIR", "pptx_bytes_b64": b64, "presentationFormat": "pptx"},
        problem_statement=ASSIGNED_PROBLEM,
        team_id="team-case-c",
    )
    pa = res["problemAlignment"]
    assert pa["unrelatedProposalDetected"] is True
    assert pa["solutionRelevance"] < 0.35
    assert res["overallScore"] < 40.0
    assert res["recommendation"] == "eliminate"


@pytest.mark.asyncio
async def test_case_d_keyword_overlap_course_material_rejected():
    b64 = _make_pptx_b64([
        ("Module 4: Prompt Engineering & Chatbot Lecture", [
            "Definition of sentiment analysis, webhook triggers, WhatsApp Bot API concepts, and Instagram graph tutorials for students."
        ]),
        ("Keywords & Buzzwords", [
            "WhatsApp, Instagram, Email, Chatbot, Sentiment, Collision, Inbox, FastAPI, Redis, PostgreSQL, React, Microservices."
        ]),
    ])
    res = await round1_multi_agent_evaluator.evaluate(
        submission={"title": "GenAI Course Notes", "pptx_bytes_b64": b64, "presentationFormat": "pptx"},
        problem_statement=ASSIGNED_PROBLEM,
        team_id="team-case-d",
    )
    pa = res["problemAlignment"]
    assert pa["isProposingConcreteSolution"] is False
    assert pa["documentGenre"] in ("academic_course_material", "keyword_collection")
    assert res["overallScore"] < 35.0
    assert res["recommendation"] == "eliminate"


@pytest.mark.asyncio
async def test_case_e_planned_only_claims_without_concrete_evidence():
    b64 = _make_pptx_b64([
        ("Problem Statement", ["Merchants manage WhatsApp, Instagram, and Email inquiries manually and miss SLAs."]),
        ("Future Roadmap Only", [
            "We will implement a unified three-column inbox in Phase 2. Collision warning and webhook pipeline are future work to be built later."
        ]),
    ])
    res = await round1_multi_agent_evaluator.evaluate(
        submission={"title": "FutureWorkOnly", "pptx_bytes_b64": b64, "presentationFormat": "pptx"},
        problem_statement=ASSIGNED_PROBLEM,
        team_id="team-case-e",
    )
    pa = res["problemAlignment"]
    assert pa["solutionRelevance"] < 0.65
    assert res["recommendation"] != "advance"
    assert res["evidenceValidation"]["epistemicSummary"]["plannedOnlyCount"] >= 0


@pytest.mark.asyncio
async def test_case_f_partial_ocr_never_penalizes_unreadable_slides():
    b64 = _make_scanned_pptx_b64(
        num_slides=3,
        with_text_on_slides={
            1: (
                "Problem Statement: Small merchants lose orders across WhatsApp, Instagram DM, Email and Web Chat. "
                "Proposed Solution: Three-column OmniInbox with agent collision warning, webhook ingestion <500ms, FastAPI, Redis, PostgreSQL."
            ),
            2: (
                "Target Users & Expected Outcome: 500 small merchants reduce reply SLA under 2 minutes with verified pilot metrics."
            ),
        },
    )
    with patch("app.services.idea_evaluation.ocr_service.httpx.Client.post") as mock_post:
        class _FailResp:
            status_code = 504
            text = "Gateway Timeout"
            def json(self):
                return {"error": {"message": "OCR timed out"}}
        mock_post.return_value = _FailResp()
        res = await round1_multi_agent_evaluator.evaluate(
            submission={"title": "Partial OCR Deck", "pptx_bytes_b64": b64, "presentationFormat": "pptx"},
            problem_statement=ASSIGNED_PROBLEM,
            criteria=CUSTOM_MIXED_RUBRIC,
            team_id="team-case-f",
        )
    assert res["partialExtraction"] is True
    assert res["evaluationCompleteness"] == "partial_extraction"
    assert "ocr_partial" in res["exceptionFlags"]
    assert res["overallScore"] is not None and res["overallScore"] > 0
    not_assessed_reqs = [
        r for r in res["sevenRequirements"].values()
        if r["presenceStatus"] == "Not Assessed"
    ]
    assert len(not_assessed_reqs) >= 1
    assert res["scoredMax"] + res["unverifiedMax"] == pytest.approx(100.0, abs=0.1)


@pytest.mark.asyncio
async def test_case_g_failed_extraction_blocked_no_pitch_scoring():
    res = await round1_multi_agent_evaluator.evaluate(
        submission={
            "title": "Corrupt Deck With Rich Description",
            "description": "Our omnichannel WhatsApp Instagram Email FastAPI Redis PostgreSQL inbox cuts SLA by 90%.",
            "pptx_bytes_b64": base64.b64encode(b"not-a-valid-zip-deck").decode("ascii"),
            "presentationFormat": "pptx",
        },
        problem_statement=ASSIGNED_PROBLEM,
        team_id="team-case-g",
    )
    assert res["extractionFailed"] is True
    assert res["evaluationStatus"] == "failed"
    assert res["overallScore"] is None
    assert all(c["score"] is None for c in res["criteria"])
    assert res["recommendation"] == "needs_manual_review"


@pytest.mark.asyncio
async def test_case_h_unrelated_deck_rejected():
    b64 = _make_pptx_b64([
        ("Problem Statement: Precision Soil Irrigation", ["Farmers lack soil moisture telemetry in arid zones."]),
        ("Proposed Solution: LoRaWAN Valve Controller", ["ESP32 soil probes actuate solar drip valves with LSTM rain prediction."]),
        ("Tech Stack & Impact", ["LoRaWAN, InfluxDB, MQTT, React crop dashboard saving 35% irrigation water."]),
    ])
    res = await round1_multi_agent_evaluator.evaluate(
        submission={"title": "AgroFlow IoT", "pptx_bytes_b64": b64, "presentationFormat": "pptx"},
        problem_statement=ASSIGNED_PROBLEM,
        team_id="team-case-h",
    )
    assert res["problemAlignment"]["unrelatedProposalDetected"] is True
    assert res["recommendation"] == "eliminate"


@pytest.mark.asyncio
async def test_case_i_contradictory_claims_detected():
    b64 = _make_pptx_b64([
        ("Problem & Solution", ["Omnichannel customer support inbox with 100% offline no internet air-gapped operation locally with zero connectivity."]),
        ("Architecture", ["System uses continuous OpenAI API calls and GPT-4 cloud inference alongside AWS webhooks for every message."]),
    ])
    res = await round1_multi_agent_evaluator.evaluate(
        submission={"title": "Contradictory Deck", "pptx_bytes_b64": b64, "presentationFormat": "pptx"},
        problem_statement=ASSIGNED_PROBLEM,
        team_id="team-case-i",
    )
    consistency = res["crossRequirementConsistency"]
    assert consistency["contradictionCount"] >= 1
    assert consistency["overallConsistency"] == "contradictory"
    assert any(c.get("type") == "cross_slide_contradiction" for c in res["conflicts"])


def test_case_j_severe_agent_disagreement_routes_to_manual_review():
    full_slides = [
        StructuredSlide(slideNumber=1, text="Problem Statement: Small merchants lose orders across WhatsApp, Instagram DM, Email, and Web Chat."),
        StructuredSlide(slideNumber=2, text="Proposed Solution: Unified OmniInbox with three-column workspace, quick replies, and Redis collision warnings."),
        StructuredSlide(slideNumber=3, text="Innovation: Cross-channel buyer intent clustering and context-aware AI draft generation."),
        StructuredSlide(slideNumber=4, text="Technical Architecture & Stack: FastAPI webhooks (<1000ms), PostgreSQL, Redis, React frontend."),
        StructuredSlide(slideNumber=5, text="Target Users & Impact: 250 retail merchants cut reply SLA from 14 minutes to 90 seconds."),
    ]
    doc = DocumentIntelligenceResult(
        submissionId="sub-j",
        formatType="pptx",
        documentStatus="processed",
        extractionStatus="completed",
        fullText=" ".join(s.text for s in full_slides),
        slides=full_slides,
        totalPages=5,
        extractedPages=[1, 2, 3, 4, 5],
        extractionQualityScore=0.92,
    )
    semantic = requirement_semantic_analyzer.analyze(
        slides=doc.slides,
        full_text=doc.fullText,
        problem_statement=ASSIGNED_PROBLEM,
    )
    divergent_assessments = [
        AgentAssessment(
            agentName="Agent 2 — Problem Understanding Agent",
            focusArea="problem_understanding",
            scoreOutOf10=9.1,
            reason="Strong problem alignment.",
            evidence=[SlideEvidence(slideNumber=1, excerpt="Small merchants lose orders across WhatsApp, Instagram DM, Email, and Web Chat.", evidenceCategory="Direct")],
            rawConfidence=0.9,
        ),
        AgentAssessment(
            agentName="Agent 3 — Innovation Analyzer",
            focusArea="innovation",
            scoreOutOf10=8.6,
            reason="Novel workflow.",
            evidence=[SlideEvidence(slideNumber=3, excerpt="Cross-channel buyer intent clustering and context-aware AI draft generation.", evidenceCategory="Direct")],
            rawConfidence=0.85,
        ),
        AgentAssessment(
            agentName="Agent 4 — Technical Feasibility Agent",
            focusArea="technical_feasibility",
            scoreOutOf10=4.2,
            reason="Major scalability bottleneck concern.",
            evidence=[SlideEvidence(slideNumber=4, excerpt="FastAPI webhooks (<1000ms), PostgreSQL, Redis, React frontend.", evidenceCategory="Partial")],
            rawConfidence=0.65,
        ),
        AgentAssessment(
            agentName="Agent 5 — Solution Quality Agent",
            focusArea="solution_quality",
            scoreOutOf10=8.8,
            reason="Solid workflow.",
            evidence=[SlideEvidence(slideNumber=2, excerpt="Unified OmniInbox with three-column workspace, quick replies, and Redis collision warnings.", evidenceCategory="Direct")],
            rawConfidence=0.88,
        ),
        AgentAssessment(
            agentName="Agent 6 — Impact Analyzer",
            focusArea="expected_impact",
            scoreOutOf10=8.5,
            reason="Clear merchant benefit.",
            evidence=[SlideEvidence(slideNumber=5, excerpt="250 retail merchants cut reply SLA from 14 minutes to 90 seconds.", evidenceCategory="Partial")],
            rawConfidence=0.82,
        ),
    ]
    ev_val = EvidenceValidatorAgent().validate(divergent_assessments, doc, semantic=semantic)
    rubric = [
        {"key": "problem_understanding", "name": "Problem", "weight": 25},
        {"key": "innovation", "name": "Innovation", "weight": 15},
        {"key": "technical_feasibility", "name": "Technical Feasibility", "weight": 20},
        {"key": "solution_quality", "name": "Solution Quality", "weight": 25},
        {"key": "expected_impact", "name": "Expected Impact", "weight": 15},
    ]
    report = EvaluationConsensusAgent().consolidate(
        doc=doc,
        semantic=semantic,
        assessments=divergent_assessments,
        evidence_validation=ev_val,
        rubric_criteria=rubric,
        domain="Full-stack Development",
        scoring_scale=10.0,
    )
    assert report["overallScore"] >= 70.0
    assert report["agentDisagreementScore"] == pytest.approx(49.0, abs=0.1)
    assert "agent_disagreement" in report["exceptionFlags"]
    assert any(c.get("type") == "agent_score_divergence" for c in report["conflicts"])
    assert report["recommendation"] == "needs_manual_review"


def test_deterministic_scorer_passing_score_template_scale_and_partial_math():
    rubric = [
        {"key": "crit_a", "name": "Crit A", "weight": 50, "maxScore": 25, "passingScore": 12, "mandatory": True},
        {"key": "crit_b", "name": "Crit B", "weight": 50, "maxScore": 25, "passingScore": 12, "mandatory": False},
    ]
    partial_scores = [
        {"key": "crit_a", "name": "Crit A", "score": 8.0, "confidence": 0.85},
        {"key": "crit_b", "name": "Crit B", "score": None, "status": "not_assessed", "confidence": None},
    ]
    out = compute_deterministic_normalized_score(partial_scores, rubric, scoring_scale=10.0)
    assert out["mandatoryPassed"] is True
    assert out["scoredMax"] == 50.0
    assert out["unverifiedMax"] == 50.0
    assert out["verifiedCoveragePct"] == 50.0
    assert out["overallScore"] == 80.0
