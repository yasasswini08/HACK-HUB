r"""
HackHub AI — End-to-End Round 1 Evaluation Accuracy, Relevance & Calibration Regression Suite

Covers all 9 mandatory scenarios across real extracted PPTX/PDF binary decks:
  1. Completely Unrelated Academic PPTX (279-page GEN AI & PE course deck vs Omnichannel Support Inbox)
  2. Partially Relevant Submission (AI chatbot + sentiment + draft replies; missing omnichannel/collision/inbox)
  3. Relevant but Incomplete Submission (Multi-channel inbox + architecture; missing latency & collision details)
  4. Strong, Complete Submission (Full Omnichannel Support Inbox meeting all objectives, UI, latency, stack, outcomes)
  5. Keyword Manipulation (Drops WhatsApp/Instagram/Sentiment/Chatbot/Inbox buzzwords with zero concrete solution)
  6. Missing Sections (Good core solution omitting Technology Stack, Target Users & Expected Outcomes)
  7. Contradictory Submission (Conflicting offline/cloud/no-storage claims across slides)
  8. Extraction & OCR Failures (Corrupted PPTX, unreadable/encrypted PDF, invalid slide references)
  9. Diverse Problem Domains (Healthcare AI, FinTech, Smart Agriculture, Cybersecurity, EdTech, Environmental Monitoring)

Also includes an opt-in live Gemini verification test (`RUN_REAL_GEMINI_OCR_TESTS=1`).
"""
from __future__ import annotations

import base64
import io
import json
import os
import pytest
import pypdf
from pptx import Presentation

from app.core.config import settings
from app.services.idea_evaluation.document_intelligence import (
    DocumentIntelligenceResult,
    StructuredSlide,
)
from app.services.idea_evaluation.multi_agent_idea_evaluator import (
    AgentAssessment,
    EvidenceValidatorAgent,
    SlideEvidence,
    round1_multi_agent_evaluator,
)


OMNICHANNEL_SUPPORT_PS = {
    "_id": "ps_omnichannel_inbox",
    "code": "PS-OMNI-01",
    "title": "Omnichannel Customer Support Inbox",
    "domain": "Full-stack Development",
    "summary": "Unified multi-channel customer support inbox with AI draft suggestions and agent collision warnings for small merchants.",
    "description": (
        "Small merchants lose sales because they manage multiple messaging applications independently "
        "and fail to respond to customer inquiries within 10 minutes."
    ),
    "targetAudience": "Small e-commerce & retail merchants and customer support teams",
    "objectives": [
        "Aggregate incoming customer messages from WhatsApp, Instagram DM, email, and live chat into one unified ticket stream.",
        "Detect customer sentiment and automatically draft context-aware response suggestions.",
        "Support team collision detection to prevent two agents from replying to the same customer simultaneously.",
    ],
    "functionalRequirements": [
        "Three-column inbox interface: Conversation list, Chat transcript, Customer profile",
        "Channel badges: WhatsApp, Email, Instagram, Web Chat",
        "Quick-reply snippets.",
        "Agent collision warning banner.",
    ],
    "constraints": "Inbound message webhook ingestion and UI updates must happen within one second.",
    "expectedOutcome": (
        "A responsive multi-channel customer support inbox with live incoming message simulation "
        "and AI-generated draft suggestions."
    ),
}

STANDARD_RUBRIC = [
    {"key": "problem_understanding", "name": "Problem Understanding", "weight": 20, "mandatory": True, "minimumQualifyingScore": 4},
    {"key": "innovation", "name": "Innovation & Uniqueness", "weight": 20, "mandatory": False, "minimumQualifyingScore": 0},
    {"key": "technical_feasibility", "name": "Technical Feasibility", "weight": 25, "mandatory": True, "minimumQualifyingScore": 4},
    {"key": "solution_quality", "name": "Solution Quality", "weight": 20, "mandatory": False, "minimumQualifyingScore": 0},
    {"key": "expected_impact", "name": "Expected Impact", "weight": 15, "mandatory": False, "minimumQualifyingScore": 0},
]


def _build_pptx_b64(slides: list[tuple[str, list[str]]]) -> str:
    prs = Presentation()
    layout = prs.slide_layouts[1]
    for title, bullets in slides:
        s = prs.slides.add_slide(layout)
        if s.shapes.title:
            s.shapes.title.text = title
        if len(s.placeholders) > 1 and bullets:
            tf = s.placeholders[1].text_frame
            tf.text = bullets[0]
            for line in bullets[1:]:
                p = tf.add_paragraph()
                p.text = line
    buf = io.BytesIO()
    prs.save(buf)
    return base64.b64encode(buf.getvalue()).decode("ascii")


def _build_279_page_genai_academic_deck_b64() -> str:
    modules = [
        ("GEN AI & PE PPTX — Generative AI & Prompt Engineering", [
            "Course Module 1: Fundamentals of Generative AI, Large Language Models, and Prompt Engineering Techniques."
        ]),
        ("Challenges in Classical NLP Approaches", [
            "Lecture 2: Traditional rule-based models face latency and generalization challenges across business tasks."
        ]),
        ("Generative Adversarial Networks & VAEs", [
            "Variational Autoencoders (VAEs) sample latent embeddings; Generative Adversarial Networks (GANs) optimize generator and discriminator loss."
        ]),
        ("Transformer Attention & Foundation Models", [
            "Course Module 4: Transformer self-attention pipelines use Python, PyTorch, TensorFlow, and Hugging Face libraries across GPU clusters."
        ]),
        ("Zero-Shot, Few-Shot & Chain-of-Thought Prompting", [
            "Prompt engineering techniques such as zero-shot prompting and few-shot prompting improve classification benchmarks compared to naive queries."
        ]),
        ("Sentiment Classification Example Using Prompts", [
            "Case study: Classification prompts ask an LLM to detect whether an example customer message expresses positive or negative sentiment and draft a sample reply."
        ]),
        ("General Chatbot Applications Overview", [
            "Overview of conversational AI chatbots for FAQ automation, customer enterprise teams, and accuracy evaluation metrics."
        ]),
        ("Summary & Bibliography References", [
            "Review questions and textbook readings on LLM safety, token prediction, and generative AI adoption metrics."
        ]),
    ]
    slides = []
    for i in range(279):
        t, b = modules[i % len(modules)]
        slides.append((f"{t} (Slide {i + 1}/279)", b))
    return _build_pptx_b64(slides)


@pytest.mark.asyncio
async def test_case_1_unrelated_279_page_academic_genai_pptx():
    """
    Reproduces exact reported defect: 279-page academic GenAI & Prompt Engineering PPT
    evaluated against Omnichannel Customer Support Inbox must NOT receive ~48/100 or 'hold'.
    """
    b64 = _build_279_page_genai_academic_deck_b64()
    res = await round1_multi_agent_evaluator.evaluate(
        submission={
            "title": "GEN AI & PE PPTX",
            "pptx_bytes_b64": b64,
            "presentationFormat": "pptx",
            "presentationFileName": "GEN AI & PE.pptx",
        },
        problem_statement=OMNICHANNEL_SUPPORT_PS,
        criteria=STANDARD_RUBRIC,
        domain="Full-stack Development",
        team_id="team-tc1",
    )
    pa = res["problemAlignment"]
    assert res["extractionFailed"] is False
    assert pa["documentGenre"] == "academic_course_material"
    assert pa["isProposingConcreteSolution"] is False
    assert pa["unrelatedProposalDetected"] is True
    assert pa["relevanceCategory"] == "broadly_related_no_solution"
    assert pa["overallRelevance"] == "unrelated"
    # Topic overlap can be non-zero due to 'sentiment' / 'chatbot' mentions, but solution relevance & req sat must be tiny
    assert pa["solutionRelevance"] < 0.25
    assert pa["requirementSatisfaction"] < 0.15
    assert res["overallScore"] < 25.0
    assert res["recommendation"] == "eliminate"
    assert res["confidence"] < 0.6
    # Verify academic concepts were NOT falsely marked as satisfied requirements
    cov_statuses = {c["status"] for c in pa["requirementCoverage"]}
    assert "FULLY_ADDRESSED" not in cov_statuses
    assert "PARTIALLY_ADDRESSED" not in cov_statuses


@pytest.mark.asyncio
async def test_case_2_partially_relevant_sentiment_chatbot_proposal():
    """
    Proposes a real AI chatbot with sentiment analysis and draft replies,
    but omits multi-channel aggregation, 3-column inbox UI, collision warning, and <1s webhook.
    """
    b64 = _build_pptx_b64([
        ("Problem Statement", [
            "Small business merchants miss customer messages and respond slowly to urgent complaints."
        ]),
        ("Proposed Solution: AI Support Assistant", [
            "We propose a web support assistant that detects customer sentiment on web chat inquiries and drafts context-aware reply suggestions for staff."
        ]),
        ("Target Users", [
            "Small retail merchants and solo store operators answering buyer questions."
        ]),
        ("Technical Approach & Stack", [
            "Our React web portal sends chat transcripts to a Python FastAPI NLP classifier and PostgreSQL ticket table."
        ]),
    ])
    res = await round1_multi_agent_evaluator.evaluate(
        submission={"title": "SentReply Assistant", "pptx_bytes_b64": b64, "presentationFormat": "pptx"},
        problem_statement=OMNICHANNEL_SUPPORT_PS,
        criteria=STANDARD_RUBRIC,
        domain="Full-stack Development",
        team_id="team-tc2",
    )
    pa = res["problemAlignment"]
    assert pa["unrelatedProposalDetected"] is False
    assert pa["overallRelevance"] == "partially_relevant"
    # Must catch missing omnichannel / collision / 3-col inbox / <1s webhook
    assert len(pa["missedRequirements"]) >= 2
    assert 28.0 <= res["overallScore"] <= 68.0
    assert res["recommendation"] in ("hold", "eliminate")


@pytest.mark.asyncio
async def test_case_3_relevant_but_incomplete_omnichannel_inbox():
    """
    Proposes an actual multi-channel inbox and general architecture,
    but lacks the 1-second webhook ingestion design and agent collision detection.
    """
    b64 = _build_pptx_b64([
        ("Problem Statement: Fragmented Merchant Support", [
            "Small merchants juggle WhatsApp, Instagram DM, email, and live web chat separately, losing orders after 10-minute response delays."
        ]),
        ("Proposed Solution: Unified Omnichannel Inbox", [
            "Our proposed platform aggregates WhatsApp, Instagram DM, email, and web chat inquiries into a three-column support inbox with conversation list, chat transcript, customer profile, channel badges, and quick-reply snippets."
        ]),
        ("Target Users & Expected Outcome", [
            "Merchant support teams handle live incoming customer tickets from one screen, cutting response time below 3 minutes."
        ]),
        ("Technical Architecture & Stack", [
            "React frontend UI connected to Node.js Express REST APIs, Python FastAPI NLP sentiment service, and MongoDB customer ticket storage."
        ]),
    ])
    res = await round1_multi_agent_evaluator.evaluate(
        submission={"title": "OmniDesk Lite", "pptx_bytes_b64": b64, "presentationFormat": "pptx"},
        problem_statement=OMNICHANNEL_SUPPORT_PS,
        criteria=STANDARD_RUBRIC,
        domain="Full-stack Development",
        team_id="team-tc3",
    )
    pa = res["problemAlignment"]
    assert pa["unrelatedProposalDetected"] is False
    assert pa["solutionRelevance"] > 0.35
    # Must identify missing constraint (<1s webhook) or collision requirement
    missed_blob = " ".join(pa["alignmentGaps"] + pa["missedRequirements"]).lower()
    assert "second" in missed_blob or "collision" in missed_blob or "expected outcome" in " ".join(res["missingInformation"]).lower()
    assert 40.0 <= res["overallScore"] <= 78.0


@pytest.mark.asyncio
async def test_case_4_strong_complete_omnichannel_solution():
    """
    Complete end-to-end solution satisfying all 7 submission sections, channels, UI,
    collision locking, sentiment drafts, and sub-second webhook architecture.
    """
    b64 = _build_pptx_b64([
        ("Problem Statement: Merchant Multi-App Delay", [
            "Small merchants lose sales when managing WhatsApp, Instagram DM, email, and live chat in separate apps and missing the 10-minute response SLA under sub-second live webhook constraints."
        ]),
        ("Proposed Solution: PulseInbox Omnichannel Suite", [
            "We propose a three-column inbox workflow (conversation list, chat transcript, customer profile) that aggregates WhatsApp, Instagram, Email, and Web Chat webhooks into one unified ticket stream with channel badges, quick-reply snippets, sentiment-triggered AI draft suggestions, and a live agent collision warning banner."
        ]),
        ("Innovation & Differentiation", [
            "Unlike legacy shared email inboxes with polling delays, our distributed Redis presence locks detect agent collision within 80ms while context-aware sentiment routing prioritizes angry VIP buyers automatically."
        ]),
        ("Target Users & Business Impact", [
            "Primary target users are SMB merchant support teams and supervisors handling multi-channel inquiries, reducing average response time by 65%."
        ]),
        ("Technical Approach: <1s Webhook & Collision Pipeline", [
            "Meta WhatsApp/Instagram webhooks and SMTP/IMAP bridges ingest into FastAPI asyncio workers, publish ticket events via Redis Pub/Sub over WebSockets to the React UI in under 350ms (<1 second constraint), trigger agent collision locks on active reply focus, and invoke LLM sentiment drafting."
        ]),
        ("Technology Stack", [
            "React + TypeScript for the 3-column inbox and collision warning banner; FastAPI + asyncio for sub-second webhook ingestion; Redis Pub/Sub & distributed locks for real-time WebSocket updates and agent collision detection; PostgreSQL for durable unified ticket & customer profile storage."
        ]),
        ("Expected Outcome & Validation Deliverables", [
            "Deliverable: responsive multi-channel support inbox with simulated live WhatsApp/Instagram/Email/Web Chat webhook flood achieving p95 webhook-to-UI latency of 420ms (<1s) and zero duplicate agent replies across 50 pilot merchants."
        ]),
    ])
    res = await round1_multi_agent_evaluator.evaluate(
        submission={"title": "PulseInbox", "pptx_bytes_b64": b64, "presentationFormat": "pptx"},
        problem_statement=OMNICHANNEL_SUPPORT_PS,
        criteria=STANDARD_RUBRIC,
        domain="Full-stack Development",
        team_id="team-tc4",
    )
    pa = res["problemAlignment"]
    assert res["presentationCompleteness"]["foundCount"] == 7
    assert pa["unrelatedProposalDetected"] is False
    assert pa["overallRelevance"] == "aligned"
    assert pa["solutionRelevance"] >= 0.58
    assert pa["requirementSatisfaction"] >= 0.6
    assert res["overallScore"] >= 75.0
    assert res["recommendation"] == "advance"
    assert res["confidence"] >= 0.72
    assert len(res["agentOutputs"]) == 7


@pytest.mark.asyncio
async def test_case_5_keyword_manipulation_rejected_from_high_score():
    """
    Generic presentation stuffing target buzzwords without concrete solution or architecture.
    """
    b64 = _build_pptx_b64([
        ("Project Keywords", [
            "WhatsApp, Instagram, Email, Web Chat, Customer support, Sentiment analysis, AI chatbot, Unified inbox, Quick replies, Agent collision, FastAPI, React."
        ]),
        ("More Capabilities", [
            "AI, machine learning, customer satisfaction, modern stack, cloud, microservices, omnichannel, automation, live messages, real-time."
        ]),
        ("Technologies", [
            "Python, React, MongoDB, Redis, Docker, Kubernetes, LangChain, OpenAI."
        ]),
    ])
    res = await round1_multi_agent_evaluator.evaluate(
        submission={"title": "Keyword Dump Deck", "pptx_bytes_b64": b64, "presentationFormat": "pptx"},
        problem_statement=OMNICHANNEL_SUPPORT_PS,
        criteria=STANDARD_RUBRIC,
        domain="Full-stack Development",
        team_id="team-tc5",
    )
    pa = res["problemAlignment"]
    assert pa["unrelatedProposalDetected"] is True
    assert pa["solutionRelevance"] < 0.25
    assert pa["requirementSatisfaction"] == 0.0
    assert res["overallScore"] < 25.0
    assert res["recommendation"] == "eliminate"


@pytest.mark.asyncio
async def test_case_6_missing_stack_users_and_outcomes():
    """
    Good core solution omitting Technology Stack, Target Users, and Expected Outcomes.
    """
    b64 = _build_pptx_b64([
        ("Problem Statement", [
            "Small merchants lose customers when WhatsApp, Instagram DM, email, and live chat inquiries sit unmonitored past 10 minutes."
        ]),
        ("Proposed Solution", [
            "We propose a three-column inbox workflow (conversation list, transcript, customer profile) aggregating WhatsApp, Instagram, email, and web chat with channel badges, quick-reply snippets, sentiment-based draft suggestions, and agent collision warning banners."
        ]),
        ("Technical Approach", [
            "Webhook receivers ingest inbound messages within 500ms, enqueue unified ticket updates to real-time browser streams, and track active agent reply locks under the 1-second latency constraint."
        ]),
    ])
    res = await round1_multi_agent_evaluator.evaluate(
        submission={"title": "OmniCore Partial", "pptx_bytes_b64": b64, "presentationFormat": "pptx"},
        problem_statement=OMNICHANNEL_SUPPORT_PS,
        criteria=STANDARD_RUBRIC,
        domain="Full-stack Development",
        team_id="team-tc6",
    )
    reqs = res["sevenRequirements"]
    assert reqs["technology_stack"]["presenceStatus"] == "Missing"
    assert reqs["target_users_impact"]["presenceStatus"] == "Missing"
    assert reqs["expected_outcome"]["presenceStatus"] == "Missing"
    assert res["presentationCompleteness"]["missingCount"] >= 3
    assert 35.0 <= res["overallScore"] <= 72.0


@pytest.mark.asyncio
async def test_case_7_contradictory_submission_penalized_and_flagged():
    """
    Submission contradicts itself across slides (zero persistent storage vs ticket history,
    and 100% offline/no-internet vs live WhatsApp/cloud API dependency).
    """
    b64 = _build_pptx_b64([
        ("Problem Statement", [
            "Merchants manage WhatsApp, Instagram, email, and web chat separately and miss replies."
        ]),
        ("Proposed Solution", [
            "Our inbox works 100% offline with zero connectivity needed and stateless with no storage, yet displays full ticket history and live cloud AI sentiment drafts."
        ]),
        ("Architecture", [
            "Requires continuous OpenAI API cloud calls and stores persistent customer conversation history in static HTML and CSS only with no backend."
        ]),
    ])
    res = await round1_multi_agent_evaluator.evaluate(
        submission={"title": "ContradictInbox", "pptx_bytes_b64": b64, "presentationFormat": "pptx"},
        problem_statement=OMNICHANNEL_SUPPORT_PS,
        criteria=STANDARD_RUBRIC,
        domain="Full-stack Development",
        team_id="team-tc7",
    )
    cons = res["crossRequirementConsistency"]
    assert cons["overallConsistency"] == "contradictory"
    assert cons["contradictionCount"] >= 2
    assert len(res["contradictions"]) >= 2
    tech_crit = next(c for c in res["criteria"] if c["key"] == "technical_feasibility")
    assert tech_crit["score"] < 5.0


@pytest.mark.asyncio
async def test_case_8_extraction_ocr_and_invalid_slide_reference_failures():
    """
    Verifies corrupted PPTX, encrypted PDF, and hallucinated slide references fail safely.
    """
    # Corrupted PPTX -> Not Assessed, no score
    corrupt_res = await round1_multi_agent_evaluator.evaluate(
        submission={"title": "BadPPTX", "pptx_bytes_b64": base64.b64encode(b"GARBAGE").decode(), "presentationFormat": "pptx"},
        problem_statement=OMNICHANNEL_SUPPORT_PS,
        criteria=STANDARD_RUBRIC,
        team_id="team-tc8a",
    )
    assert corrupt_res["extractionFailed"] is True
    assert corrupt_res["overallScore"] is None
    assert corrupt_res["recommendation"] == "needs_manual_review"

    # Encrypted PDF -> Not Assessed, no score
    writer = pypdf.PdfWriter()
    writer.add_blank_page(width=200, height=200)
    writer.encrypt("secret")
    ebuf = io.BytesIO()
    writer.write(ebuf)
    enc_res = await round1_multi_agent_evaluator.evaluate(
        submission={"title": "LockedPDF", "pdf_bytes_b64": base64.b64encode(ebuf.getvalue()).decode(), "presentationFormat": "pdf"},
        problem_statement=OMNICHANNEL_SUPPORT_PS,
        criteria=STANDARD_RUBRIC,
        team_id="team-tc8b",
    )
    assert enc_res["extractionFailed"] is True
    assert enc_res["overallScore"] is None
    assert "encrypted_archive" in enc_res["exceptionFlags"]

    # Out-of-range slide reference stripped by Agent 7
    ev = EvidenceValidatorAgent()
    doc = DocumentIntelligenceResult(
        slides=[StructuredSlide(slideNumber=1, text="Real omnichannel webhook pipeline.", extractionConfidence=0.9)],
        fullText="Real omnichannel webhook pipeline.",
    )
    a = AgentAssessment(
        agentName="Agent 5 — Solution Quality Agent",
        focusArea="solution_quality",
        scoreOutOf10=7.5,
        reason="Test",
        evidence=[SlideEvidence(slideNumber=279, excerpt="Fabricated slide 279", verified=True)],
    )
    summary = ev.validate([a], doc)
    assert summary["antiHallucinationPassed"] is False
    assert a.evidence == []


@pytest.mark.asyncio
async def test_case_9_generalizes_across_six_diverse_hackathon_domains():
    """
    Validates domain-agnostic accuracy: aligned proposals score strongly across
    Healthcare, FinTech, Agriculture, Cybersecurity, EdTech, and Climate Monitoring,
    while the unrelated 279-page GenAI course PPTX scores low against all of them.
    """
    unrelated_b64 = _build_279_page_genai_academic_deck_b64()
    domain_cases = [
        (
            {
                "_id": "ps-fin",
                "title": "SME GST Invoice Reconciliation & Duplicate Fraud Detector",
                "domain": "FinTech",
                "description": "Small businesses manually reconcile monthly vendor tax invoices and miss duplicate fraud claims.",
                "objectives": ["Automate vendor invoice ledger matching and flag duplicate tax fraud claims"],
                "functionalRequirements": ["OCR invoice ingestion, explainable audit trail"],
                "constraints": "Verify tax ledger entries under strict auditability.",
            },
            _build_pptx_b64([
                ("Problem Statement", ["Small businesses manually reconcile vendor GST invoices causing duplicate fraud losses without strict explainable ledger auditability."]),
                ("Proposed Solution", ["We propose an automated GST invoice matching portal with OCR extraction and duplicate tax fraud claim alerts."]),
                ("Innovation", ["Unlike manual spreadsheets, graph hash clustering flags duplicate vendor invoice claims with explainable ledger trails."]),
                ("Target Users", ["SME accountants and merchant finance controllers saving 18 hours monthly."]),
                ("Technical Approach", ["FastAPI OCR ingestion validates invoice line items against PostgreSQL audit indexes and pushes explainable fraud alerts."]),
                ("Technology Stack", ["React accountant console; Python FastAPI fraud reconciliation APIs; PostgreSQL tax ledger storage; Redis queue."]),
                ("Expected Outcome", ["Deliverable: explainable invoice reconciliation pilot catching 95% duplicate vendor fraud across 40 merchants."]),
            ]),
        ),
        (
            {
                "_id": "ps-hc",
                "title": "Rural Clinic Maternal Triage Assistant",
                "domain": "Healthcare",
                "description": "Rural clinics lack obstetric risk triage tools during nurse shift shortages.",
                "objectives": ["Flag high-risk prenatal vitals and route ambulance dispatch"],
                "functionalRequirements": ["Offline vital entry, triage escalation dashboard"],
                "constraints": "Work offline on low-memory tablets.",
            },
            _build_pptx_b64([
                ("Problem Statement", ["Rural clinics suffer maternal complications from delayed obstetric vital sign triage and offline tablet constraints during shift shortages."]),
                ("Proposed Solution", ["We propose an offline maternal risk triage app that captures prenatal vitals and routes high-risk ambulance dispatch alerts for clinic nurses."]),
                ("Innovation", ["Unlike cloud-only EHR portals, our quantized risk scoring triggers offline SMS ambulance escalation without network access."]),
                ("Target Users", ["Rural obstetric nurses and district hospital dispatch coordinators reducing emergency delays."]),
                ("Technical Approach", ["PWA stores encrypted IndexedDB vitals offline, syncs via FastAPI endpoints to PostgreSQL dashboard when 3G returns."]),
                ("Technology Stack", ["React PWA + IndexedDB for offline triage; Python FastAPI for dispatch webhook; PostgreSQL for clinical audit logs."]),
                ("Expected Outcome", ["Deliverable: rural triage pilot cutting high-risk obstetric referral delay by 40% across 15 clinics."]),
            ]),
        ),
        (
            {
                "_id": "ps-agri",
                "title": "Precision Soil Moisture & Drip Irrigation Controller",
                "domain": "Smart Agriculture",
                "description": "Smallholder farmers over-irrigate orchards due to missing soil salinity telemetry.",
                "objectives": ["Monitor root-zone soil moisture and automate drip valve schedules"],
                "constraints": "Operate on solar LoRa nodes with multi-day battery.",
            },
            _build_pptx_b64([
                ("Problem Statement", ["Smallholder farmers waste 30% groundwater from manual flood irrigation without root-zone soil moisture telemetry under solar battery limits."]),
                ("Proposed Solution", ["We build an automated drip valve controller monitoring root-zone moisture sensors and scheduling targeted irrigation valves."]),
                ("Innovation", ["Unlike timer-only sprinklers, closed-loop LoRa moisture triggers prevent root salinity buildup dynamically."]),
                ("Target Users", ["Smallholder orchard farmers saving 30% borewell water and electricity costs."]),
                ("Technical Approach", ["Solar LoRaWAN soil nodes stream moisture frames to a Python FastAPI scheduler controlling relay drip valves with TimescaleDB history."]),
                ("Technology Stack", ["ESP32 + LoRaWAN for solar field nodes; FastAPI for valve automation rules; PostgreSQL/TimescaleDB for moisture logs; React farmer dashboard."]),
                ("Expected Outcome", ["Deliverable: solar valve controller reducing farm irrigation water usage by 28% across 20 plots."]),
            ]),
        ),
        (
            {
                "_id": "ps-sec",
                "title": "CI/CD Supply Chain Secret & Dependency Scanner",
                "domain": "Cybersecurity",
                "description": "Engineering teams leak API keys and vulnerable npm dependencies in pull requests.",
                "objectives": ["Scan git diffs for leaked credentials and block vulnerable dependency PRs"],
                "constraints": "Must complete PR checks under 5 seconds.",
            },
            _build_pptx_b64([
                ("Problem Statement", ["Engineering teams accidentally commit production API keys and vulnerable dependencies in pull requests, requiring sub-5-second automated PR checks."]),
                ("Proposed Solution", ["We propose a GitHub PR gate scanning git diffs for high-entropy secrets and dependency CVEs within 3 seconds."]),
                ("Innovation", ["Unlike post-merge batch audits, pre-merge AST reachability pruning blocks exploitable dependency PRs automatically under 5 seconds."]),
                ("Target Users", ["DevSecOps and backend engineering teams eliminating secret leaks before merge."]),
                ("Technical Approach", ["Go webhook worker parses PR git diffs in parallel, cross-checks OSV CVE index in Redis, and posts inline PR review annotations via GitHub API."]),
                ("Technology Stack", ["Go + FastAPI scanner pipeline for <3s checks; Redis CVE index cache; PostgreSQL audit database; React security dashboard."]),
                ("Expected Outcome", ["Deliverable: sub-5s GitHub PR security scanner catching 98% leaked tokens across 500 repos."]),
            ]),
        ),
        (
            {
                "_id": "ps-ed",
                "title": "Adaptive Sign-Language Classroom Captioning Portal",
                "domain": "Education Technology",
                "description": "Deaf university students miss technical terminology during live engineering lectures.",
                "objectives": ["Generate live domain-accurate captions and synchronized lecture glossary cards"],
                "constraints": "Caption latency below 800ms during classroom streaming.",
            },
            _build_pptx_b64([
                ("Problem Statement", ["Deaf university students miss technical engineering vocabulary during live lectures under strict 800ms captioning latency constraints."]),
                ("Proposed Solution", ["We propose a classroom captioning portal streaming low-latency Whisper technical transcripts alongside synchronized course glossary cards."]),
                ("Innovation", ["Unlike generic generic ASR captions, syllabus-aware vocabulary biasing resolves domain formulas accurately below 800ms."]),
                ("Target Users", ["Deaf university engineering students and instructors in technical classrooms."]),
                ("Technical Approach", ["WebRTC classroom audio chunks stream to a FastAPI GPU inference worker over WebSockets, pushing synced glossary cards to the React student view."]),
                ("Technology Stack", ["React + WebRTC for student browser captions; FastAPI WebSockets + PyTorch Whisper inference under 800ms; PostgreSQL for glossary decks."]),
                ("Expected Outcome", ["Deliverable: live lecture captioning pilot cutting domain term transcription errors by 55%."]),
            ]),
        ),
        (
            {
                "_id": "ps-env",
                "title": "Urban Storm-Drain Flash Flood Sensor Mesh",
                "domain": "Environmental Monitoring",
                "description": "Municipalities lack early blockage warnings in storm drains before urban flash floods.",
                "objectives": ["Track ultrasonic drain water levels and dispatch cleanup crews automatically"],
                "constraints": "Withstand storm surges and alert within 60 seconds.",
            },
            _build_pptx_b64([
                ("Problem Statement", ["Municipalities lack early storm-drain blockage alerts before urban flash floods because manual inspections miss surging water levels."]),
                ("Proposed Solution", ["We propose an ultrasonic drain sensor mesh monitoring storm water rise and dispatching municipal cleanup crews automatically within 60 seconds."]),
                ("Innovation", ["Unlike reactive citizen flood hotlines, differential upstream-vs-downstream culvert gradients pinpoint exact blocked drains early."]),
                ("Target Users", ["Municipal stormwater engineers and flood response dispatch crews protecting neighborhoods."]),
                ("Technical Approach", ["Ultrasonic ESP32 mesh nodes publish MQTT water telemetry to FastAPI alert pipelines storing ward maps in PostGIS/PostgreSQL with SMS alerts."]),
                ("Technology Stack", ["ESP32 + MQTT for waterproof drain nodes; FastAPI for 60s flood threshold alerts; PostgreSQL for ward history; React dispatch map."]),
                ("Expected Outcome", ["Deliverable: 10-culvert municipal pilot issuing verified blockage warnings under 45 seconds before overflow."]),
            ]),
        ),
    ]

    for ps, good_b64 in domain_cases:
        good_res = await round1_multi_agent_evaluator.evaluate(
            submission={"title": f"{ps['title']} Solution", "pptx_bytes_b64": good_b64, "presentationFormat": "pptx"},
            problem_statement=ps,
            criteria=STANDARD_RUBRIC,
            domain="Full-stack Development",
            team_id=f"team-good-{ps['_id']}",
        )
        bad_res = await round1_multi_agent_evaluator.evaluate(
            submission={"title": "GEN AI & PE PPTX", "pptx_bytes_b64": unrelated_b64, "presentationFormat": "pptx"},
            problem_statement=ps,
            criteria=STANDARD_RUBRIC,
            domain="Full-stack Development",
            team_id=f"team-bad-{ps['_id']}",
        )
        assert good_res["problemAlignment"]["overallRelevance"] == "aligned", ps["title"]
        assert good_res["overallScore"] >= 68.0, f"{ps['title']} got {good_res['overallScore']}"
        assert bad_res["problemAlignment"]["unrelatedProposalDetected"] is True, ps["title"]
        assert bad_res["overallScore"] < 25.0, f"Unrelated scored {bad_res['overallScore']} for {ps['title']}"
        assert good_res["overallScore"] - bad_res["overallScore"] >= 45.0, ps["title"]


@pytest.mark.asyncio
async def test_case_10_llm_calibration_reconciles_feasibility_evidence_and_partial_status(monkeypatch):
    """
    Verifies:
      1. project_proposal downgraded to academic_course_material updates technicalFeasibility,
         requirementSatisfaction, crossRequirementConsistency, and empties demonstrated evidence cleanly.
      2. project_proposal downgraded to keyword_collection moves claims to unverified and lowers feasibility.
      3. Already unrelated submission remains consistent after calibration.
      4. Genuine aligned proposal preserves Feasible verdict & demonstrated evidence.
      5. Partial extraction returns evaluationStatus='partial' & evaluationCompleteness='partial_extraction'
         and calibrates without fabricating missing pages.
    """
    from unittest.mock import patch
    from PIL import Image, ImageDraw
    from app.services.idea_evaluation.ocr_service import ManagedOCRService
    from app.services.llm_provider import llm_provider

    strong_slides = [
        ("Problem Statement: Omnichannel Merchant Support", [
            "Small merchants lose sales managing WhatsApp, Instagram DM, email, and live chat separately and miss the 10-minute response SLA."
        ]),
        ("Proposed Solution: Unified Omnichannel Inbox", [
            "Our proposed platform unifies WhatsApp Business, Instagram DM, Email, and Web Chat into a three-column React inbox with channel badges, quick-reply snippets, AI draft suggestions, and agent collision warning banners."
        ]),
        ("Innovation & Differentiation", [
            "Real-time agent collision locks via Redis presence keys combined with sentiment-aware draft suggestions cut merchant response time to under 1 second."
        ]),
        ("Target Users & Market Reach", [
            "Designed for small e-commerce and retail merchants and multi-agent customer support teams."
        ]),
        ("Technical Approach & Webhook Architecture", [
            "Inbound webhook ingestion flows through FastAPI workers into Redis streams and WebSocket rooms updating the 3-column UI under 800ms."
        ]),
        ("Technology Stack", [
            "React three-column SPA, FastAPI webhook backend, Redis collision cache, PostgreSQL conversation store, WebSockets, Docker deployment."
        ]),
        ("Expected Outcome & Metrics", [
            "Deliverable: responsive multi-channel support inbox achieving sub-second webhook updates and 40% faster replies."
        ]),
    ]
    strong_b64 = _build_pptx_b64(strong_slides)
    monkeypatch.setattr(llm_provider, "gemini_key", "test-fake-key")

    # 1. project_proposal -> academic_course_material
    async def _llm_academic(*_args, **_kwargs):
        return {
            "document_genre": "academic_course_material",
            "is_proposing_concrete_solution": False,
            "topic_similarity_0_to_1": 0.22,
            "solution_relevance_0_to_1": 0.08,
            "problem_alignment_verdict": "broadly_related_no_solution",
            "alignment_reason": "Course lecture / conceptual deck rather than a proposed implementation.",
            "requirement_verdicts": [],
            "contradictions": [],
            "criterion_adjustments": [],
        }

    monkeypatch.setattr(llm_provider, "generate_completion", _llm_academic)
    res_acad = await round1_multi_agent_evaluator.evaluate(
        submission={"title": "Downgraded Academic", "pptx_bytes_b64": strong_b64, "presentationFormat": "pptx"},
        problem_statement=OMNICHANNEL_SUPPORT_PS,
        criteria=STANDARD_RUBRIC,
        domain="Full-stack Development",
        team_id="team-cal-acad",
    )
    assert res_acad["problemAlignment"]["documentGenre"] == "academic_course_material"
    assert res_acad["problemAlignment"]["unrelatedProposalDetected"] is True
    assert res_acad["technicalFeasibility"]["verdict"] == "Not sufficiently justified"
    assert res_acad["technicalFeasibility"]["feasibilityScore"] <= 0.14
    assert res_acad["evidenceBreakdown"]["demonstrated"] == []
    assert len(res_acad["evidenceBreakdown"]["unrelated"]) > 0
    assert res_acad["problemAlignment"]["requirementSatisfaction"] <= 0.15
    assert res_acad["recommendation"] == "eliminate"
    assert res_acad["overallScore"] < 25.0

    # 2. project_proposal -> keyword_collection
    async def _llm_keywords(*_args, **_kwargs):
        return {
            "document_genre": "keyword_collection",
            "is_proposing_concrete_solution": False,
            "topic_similarity_0_to_1": 0.28,
            "solution_relevance_0_to_1": 0.06,
            "problem_alignment_verdict": "broadly_related_no_solution",
            "alignment_reason": "Collection of buzzwords without system workflow or architecture.",
            "requirement_verdicts": [],
            "contradictions": [],
            "criterion_adjustments": [],
        }

    monkeypatch.setattr(llm_provider, "generate_completion", _llm_keywords)
    res_kw = await round1_multi_agent_evaluator.evaluate(
        submission={"title": "Downgraded Keywords", "pptx_bytes_b64": strong_b64, "presentationFormat": "pptx"},
        problem_statement=OMNICHANNEL_SUPPORT_PS,
        criteria=STANDARD_RUBRIC,
        domain="Full-stack Development",
        team_id="team-cal-kw",
    )
    assert res_kw["problemAlignment"]["documentGenre"] == "keyword_collection"
    assert res_kw["technicalFeasibility"]["verdict"] == "Not sufficiently justified"
    assert res_kw["technicalFeasibility"]["feasibilityScore"] <= 0.14
    assert res_kw["evidenceBreakdown"]["demonstrated"] == []
    assert len(res_kw["evidenceBreakdown"]["unverified"]) > 0
    assert res_kw["recommendation"] == "eliminate"

    # 3. Already unrelated 279-page deck with calibration remains consistent
    unrelated_b64 = _build_279_page_genai_academic_deck_b64()
    monkeypatch.setattr(llm_provider, "generate_completion", _llm_academic)
    res_unrel = await round1_multi_agent_evaluator.evaluate(
        submission={"title": "Unrelated 279", "pptx_bytes_b64": unrelated_b64, "presentationFormat": "pptx"},
        problem_statement=OMNICHANNEL_SUPPORT_PS,
        criteria=STANDARD_RUBRIC,
        domain="Full-stack Development",
        team_id="team-cal-unrel",
    )
    assert res_unrel["problemAlignment"]["unrelatedProposalDetected"] is True
    assert res_unrel["technicalFeasibility"]["verdict"] == "Not sufficiently justified"
    assert res_unrel["evidenceBreakdown"]["demonstrated"] == []

    # 4. Genuine aligned proposal remains Feasible with demonstrated evidence intact
    async def _llm_aligned(*_args, **_kwargs):
        return {
            "document_genre": "project_proposal",
            "is_proposing_concrete_solution": True,
            "topic_similarity_0_to_1": 0.92,
            "solution_relevance_0_to_1": 0.90,
            "problem_alignment_verdict": "directly_relevant",
            "alignment_reason": "Concrete unified omnichannel inbox proposal addressing all functional specs.",
            "requirement_verdicts": [],
            "contradictions": [],
            "criterion_adjustments": [],
        }

    monkeypatch.setattr(llm_provider, "generate_completion", _llm_aligned)
    res_aligned = await round1_multi_agent_evaluator.evaluate(
        submission={"title": "Aligned Strong", "pptx_bytes_b64": strong_b64, "presentationFormat": "pptx"},
        problem_statement=OMNICHANNEL_SUPPORT_PS,
        criteria=STANDARD_RUBRIC,
        domain="Full-stack Development",
        team_id="team-cal-ok",
    )
    assert res_aligned["evaluationStatus"] == "completed"
    assert res_aligned["problemAlignment"]["overallRelevance"] == "aligned"
    assert res_aligned["technicalFeasibility"]["verdict"] == "Feasible"
    assert len(res_aligned["evidenceBreakdown"]["demonstrated"]) > 0
    assert res_aligned["overallScore"] >= 70.0

    # 5. Partial extraction (native slides + timed-out OCR slide) emits evaluationStatus='partial' + partial_extraction
    prs_p = Presentation()
    for title, bullets in strong_slides:
        s = prs_p.slides.add_slide(prs_p.slide_layouts[1])
        s.shapes.title.text = title
        s.placeholders[1].text = bullets[0]
    img_slide = prs_p.slides.add_slide(prs_p.slide_layouts[6])
    img = Image.new("RGB", (600, 400), (245, 245, 245))
    d = ImageDraw.Draw(img)
    d.rectangle([40, 40, 260, 120], outline=(10, 20, 40), width=4)
    d.text((60, 70), "Webhook Flow Diagram", fill=(10, 20, 40))
    im_buf = io.BytesIO()
    img.save(im_buf, format="PNG")
    img_slide.shapes.add_picture(io.BytesIO(im_buf.getvalue()), 0, 0)
    p_buf = io.BytesIO()
    prs_p.save(p_buf)

    with patch("app.services.idea_evaluation.ocr_service._resolve_gemini_key", return_value="fake-key"), \
         patch.object(ManagedOCRService, "_call_gemini_ocr_parts", return_value=([], {"errorCategory": "timeout", "errorMessage": "ReadTimeout", "attempts": []})):
        res_partial = await round1_multi_agent_evaluator.evaluate(
            submission={"title": "Partial Calibrated", "pptx_bytes": p_buf.getvalue(), "presentationFormat": "pptx"},
            problem_statement=OMNICHANNEL_SUPPORT_PS,
            criteria=STANDARD_RUBRIC,
            domain="Full-stack Development",
            team_id="team-cal-partial",
        )
    assert res_partial["partialExtraction"] is True
    assert res_partial["evaluationCompleteness"] == "partial_extraction"
    assert res_partial["evaluationStatus"] == "partial"
    assert res_partial["documentIntelligence"]["ocrStatus"] == "ocr_timeout"
    assert res_partial["documentIntelligence"]["failedPages"] == [8]
    assert res_partial["overallScore"] is not None
    assert res_partial["overallScore"] >= 60.0
    assert "ocr_partial" in res_partial["exceptionFlags"]


@pytest.mark.skipif(
    os.getenv("RUN_REAL_GEMINI_OCR_TESTS") != "1",
    reason="Set RUN_REAL_GEMINI_OCR_TESTS=1 to test live Gemini evaluation on 279-page academic deck vs valid deck.",
)
@pytest.mark.asyncio
async def test_live_gemini_unrelated_279_page_vs_complete_submission(monkeypatch):
    env_path = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".env"))
    if os.path.exists(env_path):
        with open(env_path, "r", encoding="utf-8") as f:
            for line in f:
                s = line.strip()
                if s and not s.startswith("#") and "=" in s:
                    k, v = s.split("=", 1)
                    if k.strip() == "GEMINI_API_KEY" and v.strip():
                        monkeypatch.setattr(settings, "GEMINI_API_KEY", v.strip().strip('"').strip("'"))
    b64_bad = _build_279_page_genai_academic_deck_b64()
    res_bad = await round1_multi_agent_evaluator.evaluate(
        submission={"title": "GEN AI & PE PPTX", "pptx_bytes_b64": b64_bad, "presentationFormat": "pptx"},
        problem_statement=OMNICHANNEL_SUPPORT_PS,
        criteria=STANDARD_RUBRIC,
        domain="Full-stack Development",
        team_id="team-live-bad",
    )
    assert res_bad["overallScore"] < 25.0
    assert res_bad["recommendation"] == "eliminate"
    assert res_bad["problemAlignment"]["unrelatedProposalDetected"] is True
    print(json.dumps({
        "live_academic_score": res_bad["overallScore"],
        "live_academic_confidence": res_bad["confidence"],
        "live_academic_recommendation": res_bad["recommendation"],
        "live_academic_genre": res_bad["problemAlignment"]["documentGenre"],
    }))
