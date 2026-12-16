"""
HackHub AI — Complete 10-Scenario End-to-End Acceptance Test Suite
for Round 1 Seven-Requirement PPT Analysis, Problem Alignment,
Cross-Requirement Consistency, Technical Feasibility & Multi-Agent Evaluation.
"""
import base64
import io
import pytest

from app.services.idea_evaluation.multi_agent_idea_evaluator import round1_multi_agent_evaluator


def _build_pptx(slides_spec):
    """Build genuine multi-slide .pptx bytes (titles, paragraphs, tables, speaker notes)."""
    from pptx import Presentation
    from pptx.util import Inches

    prs = Presentation()
    layout = prs.slide_layouts[1]
    for spec in slides_spec:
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
                len(rows), len(rows[0]), Inches(1), Inches(4), Inches(7), Inches(1.8)
            ).table
            for r_idx, row in enumerate(rows):
                for c_idx, val in enumerate(row):
                    tbl.cell(r_idx, c_idx).text = val
        if spec.get("notes"):
            slide.notes_slide.notes_text_frame.text = spec["notes"]

    buf = io.BytesIO()
    prs.save(buf)
    return base64.b64encode(buf.getvalue()).decode("utf-8")


ASSIGNED_HEALTHCARE_VACCINE_PS = {
    "_id": "ps_vaccine_01",
    "code": "PS-HC-01",
    "title": "Offline Rural Vaccine Cold-Chain Telemetry & Triage",
    "domain": "Healthcare",
    "description": (
        "Rural clinics lose temperature-sensitive vaccines due to power outages and 6-hour network blackouts. "
        "Build a low-cost offline-first temperature alerting and clinic clinic-nurse triage workflow."
    ),
    "constraints": "Must function reliably with intermittent cellular connectivity and low-cost edge hardware.",
    "objectives": [
        "Monitor vaccine vial storage temperatures continuously across rural clinics",
        "Deliver nurse alerts during offline blackouts and prioritize thermal spoilage triage",
    ],
    "functionalRequirements": [
        "Local offline storage buffering until GSM/SMS sync resumes",
        "Automated nurse escalation alerts and clinic dashboard",
    ],
    "expectedOutcome": "Reduce rural clinic vaccine spoilage by at least 30% within 90-day clinic pilots.",
}

ASSIGNED_FINTECH_INVOICE_PS = {
    "_id": "ps_fintech_02",
    "code": "PS-FN-02",
    "title": "SME Automated GST Invoice Reconciliation & Fraud Detection",
    "domain": "FinTech",
    "description": (
        "Small merchants manually reconcile thousands of monthly vendor invoices and miss duplicate GST fraud claims."
    ),
    "constraints": "Verify tax ledger entries with explainable audit trails.",
    "objectives": ["Automate invoice ledger matching", "Flag suspicious duplicate tax claims"],
}

STRONG_RUBRIC = [
    {"key": "problem_understanding", "name": "Problem Understanding & Alignment", "weight": 25, "mandatory": True, "minimumQualifyingScore": 5},
    {"key": "innovation", "name": "Innovation & Uniqueness", "weight": 15, "mandatory": False, "minimumQualifyingScore": 0},
    {"key": "technical_feasibility", "name": "Technical Feasibility & Stack", "weight": 25, "mandatory": True, "minimumQualifyingScore": 5},
    {"key": "solution_quality", "name": "Solution Quality", "weight": 20, "mandatory": False, "minimumQualifyingScore": 0},
    {"key": "expected_impact", "name": "Target Users & Expected Outcome", "weight": 15, "mandatory": False, "minimumQualifyingScore": 0},
]


class TestTenRound1Scenarios:
    @pytest.mark.asyncio
    async def test_scenario_1_complete_accurate_relevant_feasible_deck(self):
        b64 = _build_pptx([
            {
                "title": "Cold-Chain Crisis in Rural Clinics",
                "body": [
                    "Rural primary health clinics lose 35% of temperature-sensitive vaccines during 8-hour grid blackouts because cellular dead zones delay freezer failure alerts.",
                    "Current paper logs fail to track excursion constraints under intermittent connectivity.",
                ],
            },
            {
                "title": "Proposed Workflow — ColdGuard Nurse Triage",
                "body": [
                    "Proposed Solution automates vaccine cooler monitoring: edge BLE sensors buffer freezer readings locally and immediately send an offline SMS escalation to clinic nurses when thermal excursions exceed threshold.",
                    "The clinic workflow dashboard ranks endangered batches automatically so nurses save vials before spoilage.",
                ],
            },
            {
                "title": "What Makes ColdGuard Different",
                "body": [
                    "Unlike traditional GSM cloud loggers that lose data during network blackouts, our hybrid store-and-forward edge sync reconciles SMS deltas without continuous internet.",
                ],
            },
            {
                "title": "Rural Nurses & Public Health Impact",
                "body": [
                    "Primary beneficiaries are rural clinic nurses and district vaccine officers overseeing 40 clinics, saving an estimated 1,200 vaccine doses per quarter.",
                ],
            },
            {
                "title": "System Architecture & Data Flow",
                "body": [
                    "Edge ESP32 BLE node reads DS18B20 probe into local SQLite flash ring-buffer; FastAPI ingestion endpoint validates batch telemetry via JWT auth with PostgreSQL audit log and React alert dashboard.",
                ],
            },
            {
                "title": "Technology Stack",
                "body": [
                    "ESP32 & SQLite for resilient offline sensor buffering; FastAPI (Python) backend API to validate excursion pipelines; PostgreSQL for cold-chain ledger storage; React dashboard for clinic nurse triage.",
                ],
            },
            {
                "title": "Expected Outcome & Pilot KPIs",
                "body": [
                    "Deliverable: working SMS alert + clinic triage pilot across 5 rural health centers reducing vaccine spoilage by 35% and alert delay from 6 hours to under 3 minutes.",
                ],
            },
        ])
        res = await round1_multi_agent_evaluator.evaluate(
            submission={"title": "ColdGuard", "pptx_bytes_b64": b64, "presentationFormat": "pptx"},
            problem_statement=ASSIGNED_HEALTHCARE_VACCINE_PS,
            criteria=STRONG_RUBRIC,
            domain="Full-stack Development",
            team_id="team-s1",
            submission_id="sub-s1",
        )
        assert res["presentationCompleteness"]["foundCount"] == 7
        assert res["presentationCompleteness"]["missingCount"] == 0
        assert res["problemAlignment"]["overallRelevance"] == "aligned"
        assert res["problemAlignment"]["unrelatedProposalDetected"] is False
        assert res["technicalFeasibility"]["verdict"] in ("Feasible", "Feasible with limitations")
        assert res["overallScore"] >= 70.0
        assert len(res["agentOutputs"]) == 7

    @pytest.mark.asyncio
    async def test_scenario_2_all_seven_headings_only_or_vague_boilerplate(self):
        b64 = _build_pptx([
            {"title": "Problem Statement", "body": ["TBD."]},
            {"title": "Proposed Solution", "body": ["We propose an AI powered platform that will solve everything."]},
            {"title": "Innovation & Uniqueness", "body": ["Very unique and best ever."]},
            {"title": "Target Users / Impact", "body": ["All users and everyone."]},
            {"title": "Technical Approach", "body": ["Coming soon."]},
            {"title": "Technology Stack", "body": ["React, Python, MongoDB, AI."]},
            {"title": "Expected Outcome", "body": ["Placeholder KPI."]},
        ])
        res = await round1_multi_agent_evaluator.evaluate(
            submission={"title": "Vague Deck", "pptx_bytes_b64": b64, "presentationFormat": "pptx"},
            problem_statement=ASSIGNED_HEALTHCARE_VACCINE_PS,
            criteria=STRONG_RUBRIC,
            domain="Full-stack Development",
            team_id="team-s2",
        )
        comp = res["presentationCompleteness"]
        # Must NOT score all 7 headings as complete just because headings exist
        assert comp["foundCount"] < 3
        assert comp["completenessPercentage"] < 45.0
        assert res["overallScore"] < 55.0

    @pytest.mark.asyncio
    async def test_scenario_3_six_sections_present_one_missing(self):
        b64 = _build_pptx([
            {"title": "Problem", "body": ["Rural clinics lose 35% of cold-chain vaccines during grid outages due to delayed temperature excursion alerts and lack of offline triage workflows."]},
            {"title": "Solution", "body": ["Our cold-chain clinic system continuously monitors freezer probes and automates nurse triage workflows when network connectivity drops."]},
            {"title": "Differentiation", "body": ["Unlike standard cloud-only trackers, our store-and-forward SMS alert workflow bridges network dead zones reliably."]},
            {"title": "Target Users", "body": ["Rural clinic nurses and public health cold-chain supervisors safeguarding childhood immunization supplies across 30 clinics."]},
            {"title": "Architecture", "body": ["Edge ESP32 node saves readings to local SQLite ring-buffer, pushes compressed batches to a FastAPI backend, and updates a PostgreSQL dashboard."]},
            {"title": "Technology Stack", "body": ["ESP32 microcontrollers for sensor polling, SQLite for edge buffer storage, Python FastAPI REST endpoints for alerts, and React for the nurse UI."]},
            # Expected Outcome deliberately omitted!
        ])
        res = await round1_multi_agent_evaluator.evaluate(
            submission={"title": "SixOfSeven", "pptx_bytes_b64": b64, "presentationFormat": "pptx"},
            problem_statement=ASSIGNED_HEALTHCARE_VACCINE_PS,
            criteria=STRONG_RUBRIC,
            domain="Full-stack Development",
            team_id="team-s3",
        )
        assert res["sevenRequirements"]["expected_outcome"]["presenceStatus"] == "Missing"
        assert res["presentationCompleteness"]["missingCount"] >= 1
        assert any("Expected Outcome" in m for m in res["missingInformation"])

    @pytest.mark.asyncio
    async def test_scenario_4_technically_good_but_completely_unrelated_problem(self):
        b64 = _build_pptx([
            {"title": "Problem Statement", "body": ["Sneaker collectors struggle to verify limited-edition shoe prices and avoid counterfeit e-commerce storefront listings when flipping sneakers online."]},
            {"title": "Proposed Solution", "body": ["Our sneaker marketplace storefront automatically matches shoe sellers and sneaker buyers with verified catalog checkout escrows and coupon alerts."]},
            {"title": "Innovation & Uniqueness", "body": ["Unlike existing shoe marketplaces, our multi-angle sneaker sole visual hashing detects counterfeit fashion storefronts before buyer checkout."]},
            {"title": "Target Users / Impact", "body": ["Streetwear sneaker buyers, retail merchants, and marketplace sellers achieving faster catalog turnover across 50,000 orders."]},
            {"title": "Technical Approach", "body": ["Next.js storefront API communicates with FastAPI visual hashing microservices, Redis bidding queues, Stripe checkout webhook, and PostgreSQL order database."]},
            {"title": "Technology Stack", "body": ["Next.js for SSR e-commerce catalog; FastAPI & PyTorch for sneakersole classification; PostgreSQL for marketplace ledgers; Docker for isolated deployment."]},
            {"title": "Expected Outcome", "body": ["Launch verified marketplace pilot reducing counterfeit sneaker disputes by 45% across 10,000 monthly checkout orders."]},
        ])
        res = await round1_multi_agent_evaluator.evaluate(
            submission={"title": "SneakerSwap Marketplace", "pptx_bytes_b64": b64, "presentationFormat": "pptx"},
            problem_statement=ASSIGNED_HEALTHCARE_VACCINE_PS,
            criteria=STRONG_RUBRIC,
            domain="Full-stack Development",
            team_id="team-s4",
        )
        assert res["problemAlignment"]["overallRelevance"] == "unrelated"
        assert res["problemAlignment"]["unrelatedProposalDetected"] is True
        assert res["problemAlignment"]["relevanceScore"] < 0.3
        # Must NOT award high score despite strong technical structure
        assert res["overallScore"] < 55.0

    @pytest.mark.asyncio
    async def test_scenario_5_relevant_problem_but_technically_infeasible(self):
        b64 = _build_pptx([
            {"title": "Problem Statement", "body": ["Rural clinics lose vaccines during prolonged power and cellular blackouts because staff have no cold-chain failure triage."]},
            {"title": "Proposed Solution", "body": ["An automated clinic nurse alert system tracking vaccine cooler temperatures with excursion triage steps."]},
            {"title": "Innovation", "body": ["Combines offline triage alerts with automated clinic nurse routing for cold-chain vials."]},
            {"title": "Target Users", "body": ["Rural primary health clinic nurses protecting immunization batches across regional clinics."]},
            {"title": "Technical Architecture", "body": ["Claims 0ms zero latency worldwide sync by training a 70B foundation LLM inside a smartwatch and breaking AES-256 satellite keys with zero storage."]},
            {"title": "Technology Stack", "body": ["Smartwatch local 70B LLM trainer, static HTML with zero storage architecture."]},
            {"title": "Expected Outcome", "body": ["Achieves 100% accuracy instantaneously with 0ms global telemetry updates across rural clinics."]},
        ])
        res = await round1_multi_agent_evaluator.evaluate(
            submission={"title": "Impossible ColdChain", "pptx_bytes_b64": b64, "presentationFormat": "pptx"},
            problem_statement=ASSIGNED_HEALTHCARE_VACCINE_PS,
            criteria=STRONG_RUBRIC,
            domain="Full-stack Development",
            team_id="team-s5",
        )
        # Problem alignment is recognized separately from technical feasibility!
        assert res["problemAlignment"]["unrelatedProposalDetected"] is False
        assert res["technicalFeasibility"]["verdict"] == "Technically infeasible"
        tech_crit = next(c for c in res["criteria"] if c["key"] == "technical_feasibility")
        assert tech_crit["score"] < 4.5

    @pytest.mark.asyncio
    async def test_scenario_6_contradictory_claims_across_slides(self):
        b64 = _build_pptx([
            {"title": "Problem Statement", "body": ["Rural clinics lose cold-chain vaccine stock during 8-hour power blackouts with zero cellular connectivity."]},
            {"title": "Proposed Solution", "body": ["Cold-chain monitor runs 100% offline with zero connectivity needed for clinics and uses an automated predictive AI neural network."]},
            {"title": "Architecture", "body": ["Wait: the clinic triage workflow requires continuous OpenAI API / GPT-4 live cloud calls on every click and stores patient history logs cleanly."]},
            {"title": "Technology Stack", "body": ["Static HTML and CSS only with no backend or database."]},
            {"title": "Target Users & Outcome", "body": ["Rural nurses save vaccines across regional cold-chain storage."]},
        ])
        res = await round1_multi_agent_evaluator.evaluate(
            submission={"title": "ContradictDeck", "pptx_bytes_b64": b64, "presentationFormat": "pptx"},
            problem_statement=ASSIGNED_HEALTHCARE_VACCINE_PS,
            criteria=STRONG_RUBRIC,
            domain="Full-stack Development",
            team_id="team-s6",
        )
        cons = res["crossRequirementConsistency"]
        assert cons["overallConsistency"] == "contradictory"
        assert cons["contradictionCount"] >= 1
        assert len(res["contradictions"]) >= 1

    @pytest.mark.asyncio
    async def test_scenario_7_corrupted_pptx_creates_exception_without_arbitrary_penalty(self):
        res = await round1_multi_agent_evaluator.evaluate(
            submission={
                "title": "Corrupt Upload",
                "pptx_bytes_b64": base64.b64encode(b"NOT_A_VALID_PPTX_FILE").decode("utf-8"),
                "presentationFormat": "pptx",
            },
            problem_statement=ASSIGNED_HEALTHCARE_VACCINE_PS,
            criteria=STRONG_RUBRIC,
            domain="Full-stack Development",
            team_id="team-s7",
        )
        assert res["extractionFailed"] is True
        assert "extraction_failure" in res["exceptionFlags"]
        assert res["recommendation"] == "needs_manual_review"
        assert res["documentIntelligence"]["documentStatus"] == "failed"

    @pytest.mark.asyncio
    async def test_scenario_8_incomplete_but_partially_valid_proposal(self):
        b64 = _build_pptx([
            {"title": "Problem Statement", "body": ["Rural clinics suffer vaccine cold-chain excursions during grid blackouts leading to spoiled doses."]},
            {"title": "Proposed Solution", "body": ["An offline temperature alert module notifies clinic nurses via SMS when cooler thresholds drift."]},
            {"title": "Technology Stack", "body": ["ESP32 temperature sensor node, FastAPI backend, SQLite buffer, React alert view."]},
        ])
        res = await round1_multi_agent_evaluator.evaluate(
            submission={"title": "Partial Valid", "pptx_bytes_b64": b64, "presentationFormat": "pptx"},
            problem_statement=ASSIGNED_HEALTHCARE_VACCINE_PS,
            criteria=STRONG_RUBRIC,
            domain="Full-stack Development",
            team_id="team-s8",
        )
        comp = res["presentationCompleteness"]
        assert comp["foundCount"] >= 2
        assert comp["missingCount"] >= 2
        assert 25.0 < res["overallScore"] < 80.0
        assert res["recommendation"] in ("hold", "eliminate")

    @pytest.mark.asyncio
    async def test_scenarios_9_and_10_batch_with_distinct_assigned_problems(self):
        # Invoice reconciliation deck evaluates high against FinTech Invoice PS, and unrelated against Healthcare Vaccine PS!
        fintech_deck_b64 = _build_pptx([
            {"title": "Problem Statement", "body": ["Small merchants manually reconcile monthly GST tax invoices causing undetected duplicate fraud claims and compliance delays."]},
            {"title": "Proposed Solution", "body": ["Automated GST ledger matching platform cross-checks vendor invoices, flags duplicate fraud entries, and logs explainable audit trails."]},
            {"title": "Innovation", "body": ["Unlike static CSV spreadsheets, graph-based invoice hash clustering spots near-duplicate vendor tax fraud automatically."]},
            {"title": "Target Users & Impact", "body": ["Small business accountants and SME finance managers saving 20 hours monthly per merchant with fewer tax penalties."]},
            {"title": "Technical Approach", "body": ["OCR ingestion extracts invoice fields into FastAPI matching pipeline, checks PostgreSQL ledger indexes, and logs immutable explainable audit records."]},
            {"title": "Technology Stack", "body": ["React frontend for merchant audit review, Python FastAPI for fraud reconciliation APIs, PostgreSQL for GST ledger persistence, Redis queue for batch jobs."]},
            {"title": "Expected Outcome", "body": ["Reconcile 5,000 invoices per hour with explainable duplicate fraud alerts across 50 pilot merchants."]},
        ])

        matched_res = await round1_multi_agent_evaluator.evaluate(
            submission={"title": "GSTGuard", "pptx_bytes_b64": fintech_deck_b64, "presentationFormat": "pptx"},
            problem_statement=ASSIGNED_FINTECH_INVOICE_PS,
            criteria=STRONG_RUBRIC,
            domain="Full-stack Development",
            team_id="team-fintech",
        )
        mismatched_res = await round1_multi_agent_evaluator.evaluate(
            submission={"title": "GSTGuard", "pptx_bytes_b64": fintech_deck_b64, "presentationFormat": "pptx"},
            problem_statement=ASSIGNED_HEALTHCARE_VACCINE_PS,
            criteria=STRONG_RUBRIC,
            domain="Full-stack Development",
            team_id="team-healthcare",
        )

        assert matched_res["problemAlignment"]["overallRelevance"] == "aligned"
        assert matched_res["overallScore"] > mismatched_res["overallScore"] + 20.0
        assert mismatched_res["problemAlignment"]["overallRelevance"] == "unrelated"
        assert matched_res["teamId"] == "team-fintech"
        assert mismatched_res["teamId"] == "team-healthcare"
