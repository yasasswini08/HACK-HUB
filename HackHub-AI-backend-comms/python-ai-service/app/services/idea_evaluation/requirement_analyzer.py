"""
HackHub AI — Round 1 Seven-Requirement Semantic Analyzer, Problem Alignment,
Cross-Requirement Consistency & Technical Feasibility Engine (Stages 2–6).

Evaluates the actual substance and engineering coherence of a team's presentation
against the team's exact assigned problem statement — never treating headings
or buzzword lists as evidence of quality or correctness.
"""
import re
from typing import Dict, List, Any, Optional, Tuple


SEVEN_REQUIREMENTS: List[Tuple[str, str]] = [
    ("problem_statement", "Problem Statement"),
    ("proposed_solution", "Proposed Solution"),
    ("innovation_uniqueness", "Innovation & Uniqueness"),
    ("target_users_impact", "Target Users / Impact"),
    ("technical_approach", "Technical Approach"),
    ("technology_stack", "Technology Stack"),
    ("expected_outcome", "Expected Outcome"),
]

STOPWORDS = {
    "a", "an", "the", "and", "or", "but", "if", "of", "in", "on", "at", "to", "for",
    "with", "by", "from", "as", "is", "are", "was", "were", "be", "been", "being",
    "it", "its", "this", "that", "these", "those", "we", "our", "you", "your", "they",
    "their", "which", "who", "what", "when", "where", "why", "how", "will", "can", "could",
    "would", "should", "may", "might", "must", "into", "over", "under", "across", "via",
    "using", "used", "use", "build", "built", "making", "make", "more", "most", "very",
    "such", "also", "other", "than", "then", "only", "all", "any", "each", "both",
    "system", "platform", "solution", "application", "app", "project", "tool", "based",
    "proposed", "problem", "statement", "innovation", "technical", "approach", "stack",
    "technology", "expected", "outcome", "target", "users", "impact", "slide", "notes",
}

VAGUE_PLACEHOLDER_PATTERNS = [
    r"\btbd\b",
    r"\bto be decided\b",
    r"\bto be determined\b",
    r"\bcoming soon\b",
    r"\bn/?a\b",
    r"\bplaceholder\b",
    r"\bwill add later\b",
    r"\bdetails will be shared\b",
    r"\beveryone\b",
    r"\ball users\b",
    r"\bsolve everything\b",
    r"\bmodern stack\b",
    r"\bvarious technologies\b",
    r"\bbest technology\b",
]

HEADING_LABEL_PATTERNS: Dict[str, List[str]] = {
    "problem_statement": [
        r"\bproblem\s*(?:statement|definition|framing|overview|context)?\b",
        r"\bchallenge\b", r"\bpain\s*points?\b", r"\bbackground\b",
    ],
    "proposed_solution": [
        r"\bproposed\s*solution\b", r"\bour\s*solution\b", r"\bsolution\s*(?:overview|summary|concept)?\b",
        r"\bproduct\s*overview\b", r"\bkey\s*features?\b",
    ],
    "innovation_uniqueness": [
        r"\binnovation\b", r"\buniqueness\b", r"\bnovelty\b", r"\bdifferentiation\b",
        r"\bcompetitive\s*advantage\b", r"\bwhy\s*(?:us|different)\b",
    ],
    "target_users_impact": [
        r"\btarget\s*(?:users?|audience|market|customers?)\b", r"\bbeneficiaries\b",
        r"\buser\s*personas?\b", r"\bexpected\s*impact\b", r"\bsocial\s*impact\b",
    ],
    "technical_approach": [
        r"\btechnical\s*approach\b", r"\bsystem\s*architecture\b", r"\barchitecture\b",
        r"\bmethodology\b", r"\bimplementation\s*(?:plan|approach|details)\b", r"\bworkflow\b",
    ],
    "technology_stack": [
        r"\btech(?:nology)?\s*stack\b", r"\btools?\s*(?:&|and)\s*frameworks?\b",
        r"\btechnologies\s*used\b",
    ],
    "expected_outcome": [
        r"\bexpected\s*outcomes?\b", r"\bdeliverables?\b", r"\bsuccess\s*metrics?\b",
        r"\bvalidation\s*(?:&|and)?\s*results?\b", r"\bkpis?\b", r"\bmilestones?\b",
    ],
}

DOMAIN_SIGNATURES: Dict[str, List[str]] = {
    "healthcare": ["patient", "hospital", "clinic", "vaccine", "cold chain", "medical", "diagnosis", "triage", "doctor", "nurse", "clinical", "health", "ehr", "fhir", "pharmacy"],
    "agriculture": ["farmer", "crop", "soil", "irrigation", "harvest", "livestock", "mandi", "agri", "pesticide", "yield", "tractor", "greenhouse"],
    "fintech": ["payment", "ledger", "invoice", "bank", "loan", "credit", "upi", "wallet", "kyc", "fraud", "fintech", "transaction", "remittance"],
    "ecommerce": ["sneaker", "cart", "checkout", "marketplace", "storefront", "catalog", "seller", "buyer", "fashion", "product listing", "coupon", "shopify"],
    "education": ["student", "teacher", "classroom", "curriculum", "exam", "quiz", "learning", "campus", "course", "tutor", "grading", "lms"],
    "logistics": ["fleet", "delivery", "shipment", "warehouse", "route", "cold-chain", "cargo", "freight", "dispatch", "last-mile", "inventory"],
    "climate_energy": ["solar", "grid", "carbon", "emission", "renewable", "battery", "inverter", "weather", "waste", "recycling", "water"],
    "cybersecurity": ["vulnerability", "malware", "phishing", "intrusion", "Zero Trust", "encryption", "rbac", "soc", "siem", "exploit", "cve"],
    "civic_legal": ["municipality", "grievance", "citizen", "permit", "compliance", "regulation", "contract", "court", "traffic", "civic"],
}

TECH_LEXICON = {
    "react", "next.js", "nextjs", "vue", "angular", "svelte", "typescript", "javascript", "tailwind",
    "node", "node.js", "express", "python", "fastapi", "flask", "django", "go", "rust", "java", "spring",
    "postgresql", "postgres", "mongodb", "mysql", "sqlite", "redis", "elasticsearch", "pinecone", "qdrant",
    "pytorch", "tensorflow", "scikit-learn", "xgboost", "onnx", "opencv", "hugging face", "langchain",
    "docker", "kubernetes", "aws", "gcp", "azure", "cloudflare", "vercel", "render", "nginx",
    "mqtt", "lora", "lorawan", "ble", "esp32", "raspberry pi", "kafka", "rabbitmq", "graphql", "grpc",
    "webrtc", "websockets", "jwt", "oauth2", "solidity", "ethereum", "ipfs", "tesseract",
}


def _tokenize_meaningful(text: str) -> List[str]:
    words = re.findall(r"[a-zA-Z0-9\u0C00-\u0C7F\u0900-\u097F][a-zA-Z0-9\u0C00-\u0C7F\u0900-\u097F\-\+]{1,30}", (text or "").lower())
    return [w for w in words if w not in STOPWORDS and len(w) >= 2]


def _stem_token(tok: str) -> str:
    for suffix in ("ings", "ing", "tion", "ment", "ness", "ities", "ies", "ed", "es", "s"):
        if tok.endswith(suffix) and len(tok) - len(suffix) >= 4:
            return tok[: -len(suffix)]
    return tok


def _concept_set(text: str) -> set:
    return {_stem_token(t) for t in _tokenize_meaningful(text)}


def _is_line_pure_heading(line: str) -> Optional[str]:
    """Return requirement key ONLY if the line is primarily a standalone section heading with little/no explanation."""
    cleaned = re.sub(r"^#+\s*", "", line.strip())
    # Split "Heading: explanation..." if colon exists
    if ":" in cleaned:
        left, right = cleaned.split(":", 1)
        left_clean = left.strip()
        right_clean = right.strip()
        if len(left_clean.split()) <= 6:
            for req_key, pats in HEADING_LABEL_PATTERNS.items():
                if any(re.search(p, left_clean, re.I) for p in pats):
                    # Pure heading only if explanation after colon is trivial/empty
                    if len(_tokenize_meaningful(right_clean)) < 4:
                        return req_key
                    return None
        return None

    words = cleaned.split()
    if len(words) <= 6:
        for req_key, pats in HEADING_LABEL_PATTERNS.items():
            if any(re.search(p, cleaned, re.I) for p in pats):
                return req_key
    return None


def _heading_category(heading: str) -> Optional[str]:
    cleaned = re.sub(r"^#+\s*", "", (heading or "").strip())
    # Check heading prefix before ":" or short full title
    head_part = cleaned.split(":", 1)[0].strip() if ":" in cleaned else cleaned
    if len(head_part.split()) > 9:
        return None
    for req_key, pats in HEADING_LABEL_PATTERNS.items():
        if any(re.search(p, head_part, re.I) for p in pats):
            return req_key
    return None


def _strip_heading_prefix(text: str) -> str:
    """Remove leading section header like 'Problem Statement:' to measure real explanatory substance."""
    lines = [ln.strip() for ln in (text or "").splitlines() if ln.strip()]
    out = []
    for ln in lines:
        if ":" in ln:
            left, right = ln.split(":", 1)
            if len(left.strip().split()) <= 5 and _heading_category(left):
                if right.strip():
                    out.append(right.strip())
                continue
        if _is_line_pure_heading(ln) is not None:
            continue
        out.append(ln)
    return " ".join(out).strip()


def _is_vague_filler(text: str) -> bool:
    low = (text or "").lower().strip()
    if not low:
        return True
    meaningful = _tokenize_meaningful(_strip_heading_prefix(low))
    if len(meaningful) < 4:
        return True
    if any(re.search(pat, low) for pat in VAGUE_PLACEHOLDER_PATTERNS) and len(meaningful) < 12:
        return True
    return False


def _segment_slides_into_sections(slides: List[Any]) -> List[Dict[str, Any]]:
    """
    Convert slides into granular semantic segments separating slide headings from explanatory content.
    Preserves slideNumber provenance cleanly.
    """
    segments: List[Dict[str, Any]] = []
    for s in slides:
        s_num = getattr(s, "slideNumber", None) or (s.get("slideNumber") if isinstance(s, dict) else 1)
        raw_text = (getattr(s, "text", None) if not isinstance(s, dict) else s.get("text")) or ""
        notes = (getattr(s, "speakerNotes", None) if not isinstance(s, dict) else s.get("speakerNotes")) or ""
        headings = list((getattr(s, "headings", None) if not isinstance(s, dict) else s.get("headings")) or [])
        vis = (getattr(s, "visualDescription", None) if not isinstance(s, dict) else s.get("visualDescription")) or ""
        tables = list((getattr(s, "tables", None) if not isinstance(s, dict) else s.get("tables")) or [])

        lines = [ln.strip() for ln in raw_text.splitlines() if ln.strip()]
        if not lines and not notes and not tables:
            continue

        # Partition slide lines by inline heading boundaries so multi-section slides stay clean
        current_heading = headings[0] if headings else ""
        current_body: List[str] = []

        def _flush():
            body_text = " ".join(current_body).strip()
            full_seg = f"{current_heading}\n{body_text}".strip()
            if current_heading or body_text:
                segments.append({
                    "slideNumber": int(s_num),
                    "heading": current_heading,
                    "headingHint": _heading_category(current_heading),
                    "body": body_text,
                    "full": full_seg,
                    "visual": vis,
                })

        for idx, ln in enumerate(lines):
            # Inline colon label line with rich text e.g. "Problem Statement: Clinics lose..."
            if ":" in ln:
                left, right = ln.split(":", 1)
                hint = _heading_category(left)
                if hint and len(left.strip().split()) <= 6:
                    if current_body or (idx > 0 and current_heading):
                        _flush()
                        current_body = []
                    current_heading = left.strip()
                    if right.strip():
                        current_body.append(right.strip())
                    continue

            pure_hint = _is_line_pure_heading(ln)
            if pure_hint:
                if current_body or (idx > 0 and current_heading):
                    _flush()
                    current_body = []
                current_heading = ln
                continue

            if idx == 0 and not current_heading and len(ln.split()) <= 10 and len(lines) > 1:
                current_heading = ln
            else:
                current_body.append(ln)

        _flush()

        if tables:
            table_str = " ; ".join(" | ".join(r) for tbl in tables for r in tbl if r)
            if table_str:
                segments.append({
                    "slideNumber": int(s_num),
                    "heading": f"{current_heading} (Table)".strip(),
                    "headingHint": _heading_category(current_heading),
                    "body": table_str,
                    "full": table_str,
                    "visual": vis,
                })

        if notes.strip():
            segments.append({
                "slideNumber": int(s_num),
                "heading": f"{current_heading} (Speaker Notes)".strip(),
                "headingHint": _heading_category(current_heading),
                "body": notes.strip(),
                "full": notes.strip(),
                "visual": vis,
            })

    return segments


class RequirementSemanticAnalyzer:
    """
    Implements Stages 2–6:
      - Stage 2: Semantic 7-Requirement Extraction & Completeness Report
      - Stage 3: Deep 6-Dimension Content Quality Validation per requirement
      - Stage 4: Exact Assigned Problem Statement Alignment Engine
      - Stage 5: Cross-Requirement Consistency & Contradiction Validator
      - Stage 6: Technical & Practical Feasibility Assessor
    """

    REQ_SEMANTIC_CUES: Dict[str, List[str]] = {
        "problem_statement": [
            "problem", "challenge", "pain", "bottleneck", "delay", "waste", "lack", "manual",
            "fail", "risk", "cost", "loss", "inefficien", "shortage", "burden", "unable", "struggle",
            "constraint", "broken", "gap", "error rate", "downtime",
        ],
        "proposed_solution": [
            "solution", "propose", "our system", "product", "enables", "automates", "detects",
            "monitors", "connects", "provides", "workflow", "feature", "dashboard", "portal",
            "alert", "predicts", "recommends", "module", "end-to-end", "user journey",
        ],
        "innovation_uniqueness": [
            "novel", "unique", "unlike", "compared to", "existing", "traditional", "baseline",
            "competitor", "differentiator", "breakthrough", "hybrid", "edge", "zero-shot",
            "custom", "prior art", "limitation of", "advantage", "instead of", "adaptive",
        ],
        "target_users_impact": [
            "user", "audience", "persona", "patient", "doctor", "nurse", "farmer", "student",
            "teacher", "customer", "enterprise", "municipality", "driver", "operator", "beneficiar",
            "stakeholder", "adoption", "impact", "accessibility", "reach", "benefit", "save",
        ],
        "technical_approach": [
            "architecture", "pipeline", "microservice", "api", "endpoint", "database", "schema",
            "algorithm", "model", "training", "inference", "sync", "queue", "cache", "auth",
            "encryption", "offline", "latency", "throughput", "webhook", "flow", "diagram",
            "deployment", "step 1", "component", "integration",
        ],
        "technology_stack": [
            "stack", "react", "next", "node", "python", "fastapi", "flask", "django", "express",
            "postgres", "postgresql", "mongo", "mongodb", "sqlite", "redis", "docker", "kubernetes",
            "pytorch", "tensorflow", "xgboost", "aws", "gcp", "azure", "mqtt", "esp32", "typescript",
            "graphql", "grpc", "framework", "library", "runtime",
        ],
        "expected_outcome": [
            "outcome", "deliverable", "milestone", "kpi", "metric", "benchmark", "reduce", "increase",
            "accuracy", "f1", "precision", "recall", "latency", "uptime", "pilot", "roi",
            "measurable", "validation", "target", "by week", "phase", "goal",
        ],
    }

    # Explicit domain contradiction & physical/technical impossibility signals
    IMPOSSIBILITY_PATTERNS = [
        (r"\b0\s*ms\b|\bzero latency\b|\binstantaneous worldwide\b", "Claims physically impossible 0ms / zero-latency global processing."),
        (r"\b100%\s*(?:accuracy|accurate|precision|recall|guarantee)\b", "Claims unrealistic 100% ML accuracy or perfection without false-positive handling."),
        (r"\btrain(?:ing)?\s+(?:a\s+)?(?:70b|100b|gpt|llm|foundation model)\b.*\b(?:browser|arduino|esp32|smartwatch|mobile only)\b", "Claims training a massive foundation LLM directly inside constrained edge/browser hardware."),
        (r"\bbreak\s*aes[\-\s]?256\b|\bquantum crack", "Relies on cryptographically implausible assumptions."),
        (r"\bno backend or storage\b.*\bmulti-tenant\b|\bzero storage\b", "Claims stateful multi-user data persistence with zero storage architecture."),
    ]

    def build_not_assessed_result(
        self,
        problem_statement: Optional[Dict[str, Any]] = None,
        failure_reason: str = "Document extraction failed before requirement analysis could run.",
    ) -> Dict[str, Any]:
        """Return explicit Not Assessed status for all 7 requirements when document extraction fails."""
        problem_profile = self._build_problem_profile(problem_statement)
        reason_text = (failure_reason or "Document extraction failed before requirement analysis could run.").strip()

        requirements_report: Dict[str, Dict[str, Any]] = {}
        completeness_items: List[Dict[str, Any]] = []
        quality_items: List[Dict[str, Any]] = []

        for req_key, req_label in SEVEN_REQUIREMENTS:
            obs = f"Not Assessed — {reason_text}"
            req_entry = {
                "key": req_key,
                "label": req_label,
                "presenceStatus": "Not Assessed",
                "completeness": "not_assessed",
                "completenessScore": 0.0,
                "extractedExplanation": "",
                "slideReferences": [],
                "missingInformation": [],
                "initialObservations": obs,
                "qualityChecks": {
                    "existence": {"status": "not_assessed", "detail": obs},
                    "completeness": {"status": "not_assessed", "score": 0.0, "detail": obs},
                    "correctness": {"status": "not_assessed", "detail": obs},
                    "relevance": {"status": "not_assessed", "score": 0.0, "detail": obs},
                    "consistency": {"status": "not_assessed", "detail": obs},
                    "evidence": {"status": "not_assessed", "detail": obs},
                },
                "issueFlags": [],
                "specificFindings": [],
                "overallQualityScore": 0.0,
            }
            requirements_report[req_key] = req_entry
            completeness_items.append({
                "key": req_key,
                "label": req_label,
                "presenceStatus": "Not Assessed",
                "completeness": "not_assessed",
                "completenessScore": 0.0,
                "slideReferences": [],
                "extractedExplanation": "",
                "missingInformation": [],
                "initialObservations": obs,
            })
            quality_items.append({
                "key": req_key,
                "label": req_label,
                "qualityChecks": req_entry["qualityChecks"],
                "issueFlags": [],
                "overallQualityScore": 0.0,
                "specificFindings": [],
                "slideReferences": [],
            })

        pair_definitions = [
            ("problem_vs_solution", "Problem Statement ↔ Proposed Solution"),
            ("solution_vs_technical_approach", "Proposed Solution ↔ Technical Approach"),
            ("technical_approach_vs_tech_stack", "Technical Approach ↔ Technology Stack"),
            ("target_users_vs_impact", "Target Users ↔ Expected Impact"),
            ("solution_vs_expected_outcome", "Proposed Solution ↔ Expected Outcome"),
            ("innovation_vs_implementation", "Innovation Claims ↔ Actual Proposed Implementation"),
        ]

        return {
            "sevenRequirements": requirements_report,
            "presentationCompleteness": {
                "foundCount": 0,
                "partiallyFoundCount": 0,
                "missingCount": 0,
                "notAssessedCount": 7,
                "completenessPercentage": 0.0,
                "requirements": completeness_items,
            },
            "contentQualityReport": {
                "requirements": quality_items,
            },
            "problemAlignment": {
                "hasAssignedProblem": bool(problem_profile.get("hasAssignedProblem")),
                "assignedProblemTitle": problem_profile.get("title", ""),
                "assignedProblemCode": problem_profile.get("code", ""),
                "assignedProblemDomain": problem_profile.get("domain", ""),
                "overallRelevance": "not_assessed",
                "relevanceScore": 0.0,
                "unrelatedProposalDetected": False,
                "misunderstoodProblemDetected": False,
                "addressedRequirements": [],
                "missedRequirements": [],
                "misalignedSections": [],
                "unrelatedSections": [],
                "alignmentStrengths": [],
                "alignmentGaps": [f"Not Assessed: {reason_text}"],
                "supportingEvidence": [],
            },
            "crossRequirementConsistency": {
                "overallConsistency": "not_assessed",
                "contradictionCount": 0,
                "pairChecks": [
                    {
                        "pair": p_key,
                        "label": p_label,
                        "status": "not_assessed",
                        "detail": f"Not Assessed — {reason_text}",
                    }
                    for p_key, p_label in pair_definitions
                ],
                "contradictions": [],
                "unsupportedClaims": [],
            },
            "technicalFeasibility": {
                "verdict": "Not Assessed",
                "feasibilityScore": 0.0,
                "architectureClarity": "not_assessed",
                "technologyCompatibility": "not_assessed",
                "detectedTechnologies": [],
                "securityPrivacyConsidered": False,
                "scalabilityConsidered": False,
                "majorRisks": [],
            },
        }

    def analyze(
        self,
        slides: List[Any],
        full_text: str,
        problem_statement: Optional[Dict[str, Any]] = None,
        document_status: str = "processed",
    ) -> Dict[str, Any]:
        if document_status == "failed" or (not slides and not (full_text or "").strip()):
            return self.build_not_assessed_result(
                problem_statement=problem_statement,
                failure_reason="Document text extraction failed or yielded no readable slides.",
            )

        segments = _segment_slides_into_sections(slides)
        if not segments and (full_text or "").strip():
            # Fallback segment if no structured slides exist (e.g. text-only pitch)
            for idx, para in enumerate(re.split(r"\n\s*\n", full_text.strip()), start=1):
                if para.strip():
                    segments.append({
                        "slideNumber": 1,
                        "heading": "",
                        "headingHint": None,
                        "body": para.strip(),
                        "full": para.strip(),
                        "visual": "",
                    })

        # First compute assigned problem alignment profile so every requirement can verify relevance
        problem_profile = self._build_problem_profile(problem_statement)

        # Stage 2 & 3: Map segments to each of the 7 requirements & evaluate 6 quality dimensions
        requirements_report: Dict[str, Dict[str, Any]] = {}
        completeness_items: List[Dict[str, Any]] = []
        quality_items: List[Dict[str, Any]] = []

        for req_key, req_label in SEVEN_REQUIREMENTS:
            req_analysis = self._analyze_single_requirement(
                req_key=req_key,
                req_label=req_label,
                segments=segments,
                full_text=full_text,
                problem_profile=problem_profile,
                document_status=document_status,
            )
            requirements_report[req_key] = req_analysis
            completeness_items.append({
                "key": req_key,
                "label": req_label,
                "presenceStatus": req_analysis["presenceStatus"],
                "completeness": req_analysis["completeness"],
                "completenessScore": req_analysis["completenessScore"],
                "slideReferences": req_analysis["slideReferences"],
                "extractedExplanation": req_analysis["extractedExplanation"],
                "missingInformation": req_analysis["missingInformation"],
                "initialObservations": req_analysis["initialObservations"],
            })
            quality_items.append({
                "key": req_key,
                "label": req_label,
                "qualityChecks": req_analysis["qualityChecks"],
                "issueFlags": req_analysis["issueFlags"],
                "overallQualityScore": req_analysis["overallQualityScore"],
                "specificFindings": req_analysis["specificFindings"],
                "slideReferences": req_analysis["slideReferences"],
            })

        # Stage 4: Assigned Problem Statement Alignment
        problem_alignment = self._evaluate_problem_alignment(
            requirements_report=requirements_report,
            full_text=full_text,
            segments=segments,
            problem_profile=problem_profile,
        )

        # Update relevance checks in requirements_report if deck-wide misalignment was detected
        if problem_alignment["unrelatedProposalDetected"]:
            for req_key in ("problem_statement", "proposed_solution", "target_users_impact", "expected_outcome"):
                r = requirements_report[req_key]
                if r["presenceStatus"] != "Missing":
                    r["qualityChecks"]["relevance"] = {
                        "status": "unrelated",
                        "score": min(r["qualityChecks"]["relevance"]["score"], 0.18),
                        "detail": f"Content describes an unrelated topic vs assigned problem '{problem_profile['title']}'.",
                    }
                    if "content_irrelevant" not in r["issueFlags"]:
                        r["issueFlags"].append("content_irrelevant")

        # Stage 5: Cross-Requirement Consistency Validation
        cross_consistency = self._evaluate_cross_consistency(
            requirements_report=requirements_report,
            segments=segments,
            full_text=full_text,
            problem_alignment=problem_alignment,
        )

        # Update consistency checks on requirements where contradictions exist
        for contr in cross_consistency["contradictions"]:
            forrk = contr.get("affectedRequirements", [])
            for rk in forrk:
                if rk in requirements_report and requirements_report[rk]["presenceStatus"] != "Missing":
                    requirements_report[rk]["qualityChecks"]["consistency"] = {
                        "status": "contradictory",
                        "detail": contr["explanation"],
                    }

        # Stage 6: Technical & Practical Feasibility
        technical_feasibility = self._evaluate_technical_feasibility(
            requirements_report=requirements_report,
            segments=segments,
            full_text=full_text,
            cross_consistency=cross_consistency,
        )

        if technical_feasibility["verdict"] == "Technically infeasible":
            for rk in ("technical_approach", "technology_stack"):
                if "content_technically_infeasible" not in requirements_report[rk]["issueFlags"]:
                    requirements_report[rk]["issueFlags"].append("content_technically_infeasible")
                requirements_report[rk]["qualityChecks"]["correctness"] = {
                    "status": "flawed",
                    "detail": "; ".join(technical_feasibility["majorRisks"][:2]) or "Technically infeasible architecture claim detected.",
                }

        found_count = sum(1 for item in completeness_items if item["presenceStatus"] == "Found")
        partial_count = sum(1 for item in completeness_items if item["presenceStatus"] == "Partially Found")
        missing_count = sum(1 for item in completeness_items if item["presenceStatus"] == "Missing")

        return {
            "sevenRequirements": requirements_report,
            "presentationCompleteness": {
                "foundCount": found_count,
                "partiallyFoundCount": partial_count,
                "missingCount": missing_count,
                "notAssessedCount": 0,
                "completenessPercentage": round(
                    (sum(item["completenessScore"] for item in completeness_items) / 7.0) * 100.0, 1
                ),
                "requirements": completeness_items,
            },
            "contentQualityReport": {
                "requirements": quality_items,
            },
            "problemAlignment": problem_alignment,
            "crossRequirementConsistency": cross_consistency,
            "technicalFeasibility": technical_feasibility,
        }

    def _build_problem_profile(self, problem_statement: Optional[Dict[str, Any]]) -> Dict[str, Any]:
        if not problem_statement or not isinstance(problem_statement, dict):
            return {
                "hasAssignedProblem": False,
                "title": "",
                "domain": "",
                "description": "",
                "objectives": [],
                "functionalRequirements": [],
                "constraints": "",
                "expectedOutcome": "",
                "acceptanceCriteria": [],
                "recommendedTechnologies": [],
                "coreConcepts": set(),
                "titleConcepts": set(),
                "detectedDomains": [],
            }

        title = str(problem_statement.get("title") or "").strip()
        summary = str(problem_statement.get("summary") or "").strip()
        desc = str(problem_statement.get("description") or "").strip()
        domain = str(problem_statement.get("domain") or "").strip()
        constraints = str(problem_statement.get("constraints") or "").strip()
        expected_out = str(problem_statement.get("expectedOutcome") or "").strip()
        objectives = [str(x).strip() for x in (problem_statement.get("objectives") or []) if str(x).strip()]
        func_reqs = [str(x).strip() for x in (problem_statement.get("functionalRequirements") or []) if str(x).strip()]
        acc_crit = [str(x).strip() for x in (problem_statement.get("acceptanceCriteria") or []) if str(x).strip()]
        rec_tech = [str(x).strip() for x in (problem_statement.get("recommendedTechnologies") or []) if str(x).strip()]
        req_skills = [str(x).strip() for x in (problem_statement.get("requiredSkills") or []) if str(x).strip()]

        combined_problem = "\n".join(
            [title, summary, desc, constraints, expected_out, *objectives, *func_reqs, *acc_crit]
        ).strip()
        low_prob = combined_problem.lower()

        detected_domains = []
        for dom_key, dom_kws in DOMAIN_SIGNATURES.items():
            hits = sum(1 for kw in dom_kws if kw.lower() in low_prob)
            if hits >= 2 or (domain and dom_key in domain.lower()):
                detected_domains.append(dom_key)

        return {
            "hasAssignedProblem": bool(title or desc),
            "id": str(problem_statement.get("_id") or ""),
            "code": str(problem_statement.get("code") or ""),
            "title": title,
            "domain": domain,
            "description": desc,
            "constraints": constraints,
            "expectedOutcome": expected_out,
            "objectives": objectives,
            "functionalRequirements": func_reqs,
            "acceptanceCriteria": acc_crit,
            "recommendedTechnologies": rec_tech,
            "requiredSkills": req_skills,
            "coreConcepts": _concept_set(combined_problem),
            "titleConcepts": _concept_set(f"{title} {summary}"),
            "constraintConcepts": _concept_set(constraints),
            "detectedDomains": detected_domains,
            "combinedText": combined_problem,
        }

    def _analyze_single_requirement(
        self,
        req_key: str,
        req_label: str,
        segments: List[Dict[str, Any]],
        full_text: str,
        problem_profile: Dict[str, Any],
        document_status: str,
    ) -> Dict[str, Any]:
        cues = self.REQ_SEMANTIC_CUES.get(req_key, [])
        matched_segments: List[Tuple[float, Dict[str, Any], str]] = []
        heading_only_segments: List[Dict[str, Any]] = []

        for seg in segments:
            heading_hit = seg.get("headingHint") == req_key
            body_clean = _strip_heading_prefix(seg.get("body") or seg.get("full") or "")
            body_low = body_clean.lower()
            meaningful_tokens = _tokenize_meaningful(body_clean)

            cue_hits = sum(1 for c in cues if c in body_low)
            # For tech stack, count recognized real technology names
            if req_key == "technology_stack":
                tech_hits = sum(1 for t in TECH_LEXICON if re.search(rf"\b{re.escape(t)}\b", body_low))
                cue_hits = max(cue_hits, tech_hits)

            # Visual diagram hint helps Technical Approach even if slide has diagram shapes + short caption
            has_diagram_support = req_key == "technical_approach" and bool(seg.get("visual"))

            if heading_hit and len(meaningful_tokens) < 4 and not has_diagram_support:
                heading_only_segments.append(seg)
                continue

            if heading_hit and len(meaningful_tokens) >= 4:
                matched_segments.append((cue_hits + 2.5, seg, body_clean))
            elif cue_hits >= 2 and len(meaningful_tokens) >= 4:
                matched_segments.append((float(cue_hits), seg, body_clean))
            elif req_key == "technology_stack" and any(
                re.search(rf"\b{re.escape(t)}\b", body_low) for t in TECH_LEXICON
            ):
                matched_segments.append((float(cue_hits + 1.0), seg, body_clean))

        matched_segments.sort(key=lambda x: x[0], reverse=True)
        slide_refs = sorted({m[1]["slideNumber"] for m in matched_segments})
        if not slide_refs and heading_only_segments:
            slide_refs = sorted({seg["slideNumber"] for seg in heading_only_segments})

        extracted_pieces = [m[2] for m in matched_segments[:3] if m[2]]
        extracted_explanation = " ".join(extracted_pieces).strip()[:650]

        meaningful_body_words = len(_tokenize_meaningful(extracted_explanation))
        is_hollow_heading_only = bool(heading_only_segments and not matched_segments)
        vague_body = _is_vague_filler(extracted_explanation)

        # Assess presenceStatus strictly from substantive content, never heading alone
        if document_status == "failed" and not matched_segments and not heading_only_segments:
            presence_status = "Missing"
            completeness = "missing"
            comp_score = 0.0
        elif is_hollow_heading_only or (matched_segments and vague_body):
            presence_status = "Partially Found"
            completeness = "insufficient"
            comp_score = 0.18
        elif not matched_segments:
            presence_status = "Missing"
            completeness = "missing"
            comp_score = 0.0
        elif meaningful_body_words >= 9 and len(extracted_pieces) >= 1:
            presence_status = "Found"
            completeness = "complete"
            comp_score = 0.9 if meaningful_body_words >= 18 else 0.82
        else:
            presence_status = "Partially Found"
            completeness = "partial"
            comp_score = min(0.65, 0.25 + meaningful_body_words * 0.04)

        # Relevance to assigned problem
        rel_score = 0.75
        rel_status = "unverified"
        rel_detail = "No team-specific assigned problem statement provided to check alignment against."
        if problem_profile.get("hasAssignedProblem"):
            if not extracted_explanation:
                rel_score = 0.0
                rel_status = "unverified"
                rel_detail = f"No {req_label} explanation available to compare with assigned problem."
            else:
                sec_concepts = _concept_set(extracted_explanation)
                prob_concepts = problem_profile["coreConcepts"]
                overlap = sec_concepts & prob_concepts
                ratio = len(overlap) / max(1, min(len(prob_concepts), 14))
                # Domain conflict check on this section
                sec_low = extracted_explanation.lower()
                prob_doms = set(problem_profile.get("detectedDomains", []))
                sec_doms = {
                    dk for dk, kws in DOMAIN_SIGNATURES.items()
                    if sum(1 for kw in kws if kw in sec_low) >= 2
                }
                if sec_doms and prob_doms and not (sec_doms & prob_doms):
                    rel_score = 0.1
                    rel_status = "unrelated"
                    rel_detail = (
                        f"Section appears oriented toward {', '.join(sorted(sec_doms))} rather than assigned problem domain "
                        f"({', '.join(sorted(prob_doms))})."
                    )
                elif req_key in ("technology_stack",):
                    # Tech stack relevance checks support for problem domain/architecture rather than repeating problem nouns
                    rel_score = 0.8 if len(meaningful_body_words and _tokenize_meaningful(extracted_explanation)) >= 3 else 0.45
                    rel_status = "high" if rel_score >= 0.7 else "partial"
                    rel_detail = "Evaluated stack alignment against solution and problem requirements."
                elif ratio >= 0.2 or len(overlap) >= 3:
                    rel_score = min(1.0, 0.55 + ratio * 0.6)
                    rel_status = "high"
                    rel_detail = f"Shares core concepts with assigned problem ({', '.join(sorted(list(overlap))[:5])})."
                elif len(overlap) >= 1:
                    rel_score = 0.45
                    rel_status = "partial"
                    rel_detail = f"Only limited direct overlap with assigned problem terms ({', '.join(sorted(list(overlap))[:3])})."
                else:
                    rel_score = 0.2
                    rel_status = "unrelated"
                    rel_detail = "Does not clearly reference the concepts or goals of the assigned problem statement."

        # Requirement-specific quality validation
        specific_findings: List[str] = []
        missing_info: List[str] = []
        issue_flags: List[str] = []
        correctness_status = "sound"
        correctness_detail = f"{req_label} explanation appears logically coherent."
        evidence_status = "none"
        evidence_detail = "No concrete supporting facts or metrics extracted."

        if is_hollow_heading_only:
            issue_flags.append("content_incomplete")
            missing_info.append(f"Section heading exists on Slide {', '.join(map(str, slide_refs))}, but actual explanation is empty or boilerplate.")
            correctness_status = "unverified"
            correctness_detail = "Heading found without substantive content to validate."
        elif presence_status == "Missing":
            issue_flags.append("content_missing")
            missing_info.append(f"No dedicated or semantic explanation for {req_label} found across slides.")
            correctness_status = "unverified"
            correctness_detail = f"{req_label} content is missing."
        elif completeness != "complete":
            issue_flags.append("content_incomplete")

        if rel_status == "unrelated":
            issue_flags.append("content_irrelevant")

        low_exp = extracted_explanation.lower()
        has_quant = bool(re.search(r"\b\d+\s*(?:%|ms|s|min|mins|hours?|days?|users?|clinics?|farmers?|students?|patients?|mb|gb|x)\b", low_exp))

        if extracted_explanation:
            if has_quant or len(extracted_pieces) >= 2 or meaningful_body_words >= 24:
                evidence_status = "strong"
                evidence_detail = "Supported by concrete specifics, quantitative context, or multi-slide evidence."
            elif meaningful_body_words >= 10:
                evidence_status = "moderate"
                evidence_detail = "Supported by moderate descriptive details; would benefit from quantitative benchmarks."
            else:
                evidence_status = "weak"
                evidence_detail = "Statement is high-level without concrete supporting details."

        # Requirement-specific checks per Section 5
        if req_key == "problem_statement" and extracted_explanation:
            has_constraints = any(w in low_prob for w in ["offline", "constraint", "budget", "latency", "privacy", "bandwidth", "regulatory", "low-cost"] for low_prob in [low_exp])
            if not has_constraints and problem_profile.get("constraints"):
                missing_info.append("Explicit recognition of key problem constraints (e.g., operational/resource limits from assigned problem).")
                comp_score = min(comp_score, 0.72)
                if completeness == "complete":
                    completeness = "partial"
            if not has_quant:
                specific_findings.append("Problem urgency would be stronger with baseline quantitative impact metrics.")

        elif req_key == "proposed_solution" and extracted_explanation:
            has_workflow = any(w in low_exp for w in ["workflow", "step", "automatically", "alerts", "dashboard", "pipeline", "sync", "interface", "detect"])
            if not has_workflow:
                missing_info.append("Clear end-to-end user workflow explaining how core features operate.")
                comp_score = min(comp_score, 0.68)

        elif req_key == "innovation_uniqueness" and extracted_explanation:
            has_mechanism = any(w in low_exp for w in ["unlike", "baseline", "existing", "hybrid", "algorithm", "custom", "novel", "differentiator", "vs"])
            hype_only = any(w in low_exp for w in ["revolutionary", "world first", "game changer", "best ever", "disruptive"]) and not has_mechanism
            if hype_only:
                correctness_status = "minor_gaps"
                correctness_detail = "Makes broad novelty claims without explaining concrete technical or workflow differentiation over existing alternatives."
                missing_info.append("Comparison against existing approaches explaining what makes this mechanism genuinely different.")
                comp_score = min(comp_score, 0.42)
                presence_status = "Partially Found"
                completeness = "partial"
            elif not has_mechanism:
                missing_info.append("Explicit contrast with existing alternatives or current baseline workflows.")

        elif req_key == "target_users_impact" and extracted_explanation:
            has_persona = any(w in low_exp for w in ["nurse", "doctor", "patient", "farmer", "student", "teacher", "driver", "operator", "clinic", "hospital", "merchant", "citizen", "developer", "team"])
            if not has_persona:
                missing_info.append("Specific target user personas and stakeholder roles.")
                comp_score = min(comp_score, 0.55)
            if not has_quant:
                specific_findings.append("Expected user benefit lacks measurable scale or time/cost savings estimate.")

        elif req_key == "technical_approach" and extracted_explanation:
            has_components = sum(1 for w in ["api", "database", "frontend", "backend", "queue", "model", "auth", "sync", "cache", "service", "schema", "diagram", "webhook"] if w in low_exp)
            if has_components < 2:
                missing_info.append("Concrete architecture components, integration boundaries, or data flow details.")
                comp_score = min(comp_score, 0.55)
            for pat, msg in self.IMPOSSIBILITY_PATTERNS:
                if re.search(pat, low_exp, re.I):
                    correctness_status = "flawed"
                    correctness_detail = msg
                    issue_flags.append("content_incorrect")
                    specific_findings.append(msg)

        elif req_key == "technology_stack" and extracted_explanation:
            detected_techs = [t for t in TECH_LEXICON if re.search(rf"\b{re.escape(t)}\b", low_exp)]
            role_words = [
                "for ", "because", "handle", "store", "serve", "train", "inference", "sync",
                "cache", "queue", "auth", "frontend", "backend", "api", "database", "storage",
                "buffer", "sensor", "node", "dashboard", "view", "pipeline", "service", "worker",
            ]
            role_hits = sum(1 for w in role_words if w in low_exp)
            if detected_techs and role_hits == 0 and len(detected_techs) >= 2:
                missing_info.append("Technical justification explaining why chosen technologies fit architecture roles and constraints.")
                comp_score = min(comp_score, 0.48)
                presence_status = "Partially Found"
                completeness = "partial"
                specific_findings.append("Lists popular technologies without justifying how they support the proposed architecture.")
            elif not detected_techs:
                missing_info.append("Named frameworks, runtimes, databases, or infrastructure components.")
                comp_score = min(comp_score, 0.35)
                presence_status = "Partially Found"

        elif req_key == "expected_outcome" and extracted_explanation:
            if not has_quant and not any(w in low_exp for w in ["metric", "kpi", "milestone", "deliverable", "accuracy", "latency", "pilot", "benchmark"]):
                missing_info.append("Quantifiable deliverables, realistic KPIs, or measurable validation targets.")
                comp_score = min(comp_score, 0.55)
            if re.search(r"\b100%\s*(?:accurate|accuracy|success|uptime)\b|\binstant\b", low_exp):
                correctness_status = "minor_gaps"
                correctness_detail = "Contains exaggerated performance claim (e.g., 100% guarantee) without realistic error bounds."
                issue_flags.append("content_incorrect")

        # Initial content observation summary
        if presence_status == "Missing":
            init_obs = f"{req_label} was not identified semantically in the presentation."
        elif is_hollow_heading_only:
            init_obs = f"Heading found on Slide {', '.join(map(str, slide_refs))}, but explanatory content is missing or placeholder-only."
        elif missing_info:
            init_obs = f"{presence_status} on Slide {', '.join(map(str, slide_refs))}; gap: {missing_info[0]}"
        else:
            init_obs = f"Substantive explanation found across Slide {', '.join(map(str, slide_refs))}."

        overall_req_quality = round(
            0.40 * comp_score
            + 0.35 * (rel_score if problem_profile.get("hasAssignedProblem") else comp_score)
            + 0.25 * (1.0 if correctness_status == "sound" else 0.55 if correctness_status == "minor_gaps" else 0.15),
            3,
        )

        return {
            "key": req_key,
            "label": req_label,
            "presenceStatus": presence_status,
            "completeness": completeness,
            "completenessScore": round(comp_score, 3),
            "extractedExplanation": extracted_explanation,
            "slideReferences": slide_refs,
            "missingInformation": missing_info,
            "initialObservations": init_obs,
            "qualityChecks": {
                "existence": {
                    "status": "present" if presence_status == "Found" else "partial" if presence_status == "Partially Found" else "missing",
                    "detail": init_obs,
                },
                "completeness": {
                    "status": completeness,
                    "score": round(comp_score, 3),
                    "detail": f"Completeness rated '{completeness}' ({meaningful_body_words} substantive tokens extracted).",
                },
                "correctness": {
                    "status": correctness_status,
                    "detail": correctness_detail,
                },
                "relevance": {
                    "status": rel_status,
                    "score": round(rel_score, 3),
                    "detail": rel_detail,
                },
                "consistency": {
                    "status": "consistent" if presence_status != "Missing" else "minor_gap",
                    "detail": "No direct contradictions flagged yet." if presence_status != "Missing" else "Cannot verify consistency for missing section.",
                },
                "evidence": {
                    "status": evidence_status,
                    "detail": evidence_detail,
                },
            },
            "issueFlags": list(dict.fromkeys(issue_flags)),
            "specificFindings": specific_findings,
            "overallQualityScore": overall_req_quality,
        }

    def _evaluate_problem_alignment(
        self,
        requirements_report: Dict[str, Any],
        full_text: str,
        segments: List[Dict[str, Any]],
        problem_profile: Dict[str, Any],
    ) -> Dict[str, Any]:
        if not problem_profile.get("hasAssignedProblem"):
            return {
                "hasAssignedProblem": False,
                "assignedProblemTitle": "",
                "overallRelevance": "missing_problem_context",
                "relevanceScore": 0.5,
                "unrelatedProposalDetected": False,
                "misunderstoodProblemDetected": False,
                "addressedRequirements": [],
                "missedRequirements": [],
                "misalignedSections": [],
                "unrelatedSections": [],
                "alignmentStrengths": [],
                "alignmentGaps": ["No assigned problem statement found for team in database records."],
                "supportingEvidence": [],
            }

        sub_concepts = _concept_set(full_text)
        prob_concepts = problem_profile["coreConcepts"]
        title_concepts = problem_profile["titleConcepts"]
        title_overlap = sub_concepts & title_concepts
        core_overlap = sub_concepts & prob_concepts

        # Domain compatibility check
        low_full = (full_text or "").lower()
        sub_dom_counts = {
            dk: sum(1 for kw in kws if kw.lower() in low_full)
            for dk, kws in DOMAIN_SIGNATURES.items()
        }
        sub_doms = {dk for dk, cnt in sub_dom_counts.items() if cnt >= 2}
        prob_doms = set(problem_profile.get("detectedDomains", []))

        domain_conflict = bool(prob_doms and sub_doms and not (prob_doms & sub_doms))
        overlap_ratio = len(core_overlap) / max(1, min(len(prob_concepts), 18))
        title_ratio = len(title_overlap) / max(1, len(title_concepts))

        # Check specific objectives & functional requirements coverage
        addressed_reqs = []
        missed_reqs = []
        for req_text in [*problem_profile["objectives"], *problem_profile["functionalRequirements"]]:
            rc = _concept_set(req_text)
            if rc and len(rc & sub_concepts) >= max(1, min(2, len(rc) // 2)):
                addressed_reqs.append(req_text[:120])
            elif req_text:
                missed_reqs.append(req_text[:120])

        # Check critical constraints acknowledgment
        missed_constraints = []
        if problem_profile.get("constraints"):
            cc = problem_profile.get("constraintConcepts", set())
            if cc and len(cc & sub_concepts) < max(1, len(cc) // 3):
                missed_constraints.append(f"Problem constraint insufficiently addressed: {problem_profile['constraints'][:160]}")

        misaligned_sections = []
        unrelated_sections = []
        supporting_ev = []

        for rk, r in requirements_report.items():
            rel = r["qualityChecks"]["relevance"]
            if rel["status"] == "unrelated" and r["presenceStatus"] != "Missing":
                unrelated_sections.append(r["label"])
                misaligned_sections.append(f"{r['label']}: {rel['detail']}")
            elif rel["status"] == "high" and r["slideReferences"]:
                supporting_ev.append(
                    f"Slide {', '.join(map(str, r['slideReferences']))} ({r['label']}): matches problem terms."
                )

        unrelated_detected = (
            domain_conflict
            or (overlap_ratio < 0.14 and title_ratio < 0.2 and len(core_overlap) < 3)
            or len(unrelated_sections) >= 4
        )
        misunderstood_detected = bool(
            not unrelated_detected and (missed_constraints or (len(missed_reqs) > len(addressed_reqs) and len(missed_reqs) >= 2))
        )

        if unrelated_detected:
            overall_relevance = "unrelated"
            rel_score = round(min(0.22, overlap_ratio * 0.8), 3)
        elif overlap_ratio >= 0.34 and not domain_conflict and not missed_constraints and len(unrelated_sections) <= 1:
            overall_relevance = "aligned"
            rel_score = round(min(1.0, 0.65 + overlap_ratio * 0.45), 3)
        elif overlap_ratio >= 0.18 or len(core_overlap) >= 3:
            overall_relevance = "partially_relevant"
            rel_score = round(min(0.68, 0.35 + overlap_ratio * 0.5), 3)
        else:
            overall_relevance = "minimal_overlap"
            rel_score = round(max(0.15, overlap_ratio), 3)

        strengths = []
        gaps = []
        if core_overlap:
            strengths.append(
                f"Covers core concepts from '{problem_profile['title']}': {', '.join(sorted(list(core_overlap))[:6])}."
            )
        if addressed_reqs:
            strengths.append(f"Addresses {len(addressed_reqs)} problem objective/functional requirement(s).")
        if unrelated_detected:
            gaps.append(
                f"Proposed solution does not match the team's assigned problem ('{problem_profile['title']}'). "
                + (
                    f"Deck targets {', '.join(sorted(sub_doms))} instead of {', '.join(sorted(prob_doms))}."
                    if domain_conflict
                    else "Negligible concept overlap with assigned problem requirements."
                )
            )
        if missed_constraints:
            gaps.extend(missed_constraints)
        if missed_reqs:
            gaps.append(f"Unaddressed assigned problem requirement(s): {'; '.join(missed_reqs[:3])}")

        return {
            "hasAssignedProblem": True,
            "assignedProblemTitle": problem_profile["title"],
            "assignedProblemCode": problem_profile.get("code", ""),
            "assignedProblemDomain": problem_profile.get("domain", ""),
            "overallRelevance": overall_relevance,
            "relevanceScore": rel_score,
            "unrelatedProposalDetected": unrelated_detected,
            "misunderstoodProblemDetected": misunderstood_detected,
            "addressedRequirements": addressed_reqs,
            "missedRequirements": missed_reqs[:5],
            "misalignedSections": misaligned_sections,
            "unrelatedSections": unrelated_sections,
            "alignmentStrengths": strengths,
            "alignmentGaps": gaps,
            "supportingEvidence": supporting_ev,
        }

    def _evaluate_cross_consistency(
        self,
        requirements_report: Dict[str, Any],
        segments: List[Dict[str, Any]],
        full_text: str,
        problem_alignment: Dict[str, Any],
    ) -> Dict[str, Any]:
        contradictions: List[Dict[str, Any]] = []
        unsupported_claims: List[str] = []
        pair_checks: List[Dict[str, Any]] = []

        prob_txt = requirements_report["problem_statement"]["extractedExplanation"].lower()
        sol_txt = requirements_report["proposed_solution"]["extractedExplanation"].lower()
        tech_txt = requirements_report["technical_approach"]["extractedExplanation"].lower()
        stack_txt = requirements_report["technology_stack"]["extractedExplanation"].lower()
        impact_txt = requirements_report["target_users_impact"]["extractedExplanation"].lower()
        outcome_txt = requirements_report["expected_outcome"]["extractedExplanation"].lower()
        innov_txt = requirements_report["innovation_uniqueness"]["extractedExplanation"].lower()

        prob_slides = requirements_report["problem_statement"]["slideReferences"]
        sol_slides = requirements_report["proposed_solution"]["slideReferences"]
        tech_slides = requirements_report["technical_approach"]["slideReferences"]
        stack_slides = requirements_report["technology_stack"]["slideReferences"]

        # 1. Polarity / Architecture contradictions across slides
        has_offline_claim = bool(re.search(r"\b(?:100%\s*offline|no internet|air[\-\s]?gapped|zero connectivity)\b", full_text, re.I))
        has_live_cloud_dep = bool(re.search(r"\b(?:requires?\s+(?:live|continuous)\s+cloud|openai api|gpt-4|cloud lambda|live satellite stream|online api calls on every)\b", full_text, re.I))
        if has_offline_claim and has_live_cloud_dep:
            off_slides = [s["slideNumber"] for s in segments if re.search(r"offline|no internet|air[\-\s]?gapped", s["full"], re.I)]
            on_slides = [s["slideNumber"] for s in segments if re.search(r"cloud|openai|gpt-4|online api|lambda|satellite", s["full"], re.I)]
            contradictions.append({
                "pair": "technical_approach_vs_tech_stack",
                "severity": "high",
                "slideA": off_slides[0] if off_slides else (tech_slides[0] if tech_slides else 1),
                "slideB": on_slides[0] if on_slides else (stack_slides[0] if stack_slides else 1),
                "explanation": "Claims 100% offline/no-internet operation while depending on live external cloud/LLM APIs.",
                "affectedRequirements": ["technical_approach", "technology_stack", "proposed_solution"],
            })

        # 2. Domain switch between Problem Statement vs Proposed Solution (within deck!)
        if prob_txt and sol_txt:
            p_doms = {d for d, kws in DOMAIN_SIGNATURES.items() if sum(1 for kw in kws if kw in prob_txt) >= 2}
            s_doms = {d for d, kws in DOMAIN_SIGNATURES.items() if sum(1 for kw in kws if kw in sol_txt) >= 2}
            if p_doms and s_doms and not (p_doms & s_doms):
                contradictions.append({
                    "pair": "problem_vs_solution",
                    "severity": "high",
                    "slideA": prob_slides[0] if prob_slides else 1,
                    "slideB": sol_slides[0] if sol_slides else 1,
                    "explanation": f"Problem Statement focuses on {', '.join(sorted(p_doms))} whereas Proposed Solution builds a {', '.join(sorted(s_doms))} product.",
                    "affectedRequirements": ["problem_statement", "proposed_solution"],
                })

        # 3. AI / ML / Blockchain claim in solution without credible technical implementation or stack
        claims_ai = bool(re.search(r"\b(?:deep learning|neural network|machine learning|computer vision|llm|transformer|ai model|predictive ai)\b", sol_txt + " " + innov_txt, re.I))
        has_ml_tech = bool(re.search(r"\b(?:pytorch|tensorflow|scikit|xgboost|onnx|llm|model|training|dataset|feature|regression|classification|inference|api|hugging face)\b", tech_txt + " " + stack_txt, re.I))
        if claims_ai and not has_ml_tech and (tech_txt or stack_txt):
            contradictions.append({
                "pair": "solution_vs_technical_approach",
                "severity": "medium",
                "slideA": sol_slides[0] if sol_slides else 1,
                "slideB": tech_slides[0] if tech_slides else (stack_slides[0] if stack_slides else 1),
                "explanation": "Claims AI/ML intelligence in solution/innovation but provides no ML pipeline, model architecture, or AI runtime in Technical Approach or Technology Stack.",
                "affectedRequirements": ["proposed_solution", "technical_approach", "technology_stack"],
            })

        # 4. Technical Approach vs Technology Stack compatibility (e.g. Heavy backend microservices vs static HTML/CSS only)
        if ("microservice" in tech_txt or "distributed" in tech_txt or "database" in tech_txt or "backend" in tech_txt):
            static_only = bool(re.search(r"\b(?:static html|html\s*(?:&|and)?\s*css only|no backend)\b", stack_txt + " " + tech_txt, re.I))
            if static_only:
                contradictions.append({
                    "pair": "technical_approach_vs_tech_stack",
                    "severity": "high",
                    "slideA": tech_slides[0] if tech_slides else 1,
                    "slideB": stack_slides[0] if stack_slides else 1,
                    "explanation": "Technical Approach describes backend/database/microservices, contradicting a static HTML/CSS-only stack.",
                    "affectedRequirements": ["technical_approach", "technology_stack"],
                })

        # 5. Zero-storage / privacy claim vs storing sensitive user/PII data
        no_db_claim = bool(re.search(r"\b(?:no database|zero data stored|stateless with no storage)\b", full_text, re.I))
        history_claim = bool(re.search(r"\b(?:patient history|user dashboard history|audit log|longitudinal analytics|saved records)\b", full_text, re.I))
        if no_db_claim and history_claim:
            contradictions.append({
                "pair": "solution_vs_technical_approach",
                "severity": "medium",
                "slideA": sol_slides[0] if sol_slides else 1,
                "slideB": tech_slides[0] if tech_slides else 1,
                "explanation": "Promises longitudinal user history / dashboards while claiming zero persistent database/storage.",
                "affectedRequirements": ["proposed_solution", "technical_approach"],
            })

        # Pair check summary (all 6 mandatory pairs from Section 7)
        pair_definitions = [
            ("problem_vs_solution", "Problem Statement ↔ Proposed Solution", "problem_statement", "proposed_solution"),
            ("solution_vs_technical_approach", "Proposed Solution ↔ Technical Approach", "proposed_solution", "technical_approach"),
            ("technical_approach_vs_tech_stack", "Technical Approach ↔ Technology Stack", "technical_approach", "technology_stack"),
            ("target_users_vs_impact", "Target Users ↔ Expected Impact", "target_users_impact", "expected_outcome"),
            ("solution_vs_expected_outcome", "Proposed Solution ↔ Expected Outcome", "proposed_solution", "expected_outcome"),
            ("innovation_vs_implementation", "Innovation Claims ↔ Actual Proposed Implementation", "innovation_uniqueness", "technical_approach"),
        ]
        for p_key, p_label, rk_a, rk_b in pair_definitions:
            pair_contrs = [c for c in contradictions if c["pair"] == p_key]
            missing_side = (
                requirements_report[rk_a]["presenceStatus"] == "Missing"
                or requirements_report[rk_b]["presenceStatus"] == "Missing"
            )
            if pair_contrs:
                status = "contradictory"
                detail = pair_contrs[0]["explanation"]
            elif p_key == "problem_vs_solution" and problem_alignment["unrelatedProposalDetected"]:
                status = "misaligned"
                detail = "Proposed solution addresses an unrelated problem rather than the team's assigned problem."
            elif missing_side:
                status = "incomplete"
                detail = f"Cannot fully verify pair because {rk_a.replace('_', ' ')} or {rk_b.replace('_', ' ')} content is missing."
            else:
                status = "consistent"
                detail = "Consistent logical connection supported across slides."
            pair_checks.append({
                "pair": p_key,
                "label": p_label,
                "status": status,
                "detail": detail,
            })

        return {
            "overallConsistency": "contradictory" if contradictions else ("incomplete" if any(p["status"] == "incomplete" for p in pair_checks) else "consistent"),
            "contradictionCount": len(contradictions),
            "pairChecks": pair_checks,
            "contradictions": contradictions,
            "unsupportedClaims": unsupported_claims,
        }

    def _evaluate_technical_feasibility(
        self,
        requirements_report: Dict[str, Any],
        segments: List[Dict[str, Any]],
        full_text: str,
        cross_consistency: Dict[str, Any],
    ) -> Dict[str, Any]:
        tech_req = requirements_report["technical_approach"]
        stack_req = requirements_report["technology_stack"]
        tech_txt = tech_req["extractedExplanation"].lower()
        stack_txt = stack_req["extractedExplanation"].lower()
        combined = f"{tech_txt}\n{stack_txt}\n{full_text.lower()}"

        impossibilities: List[str] = []
        for pat, msg in self.IMPOSSIBILITY_PATTERNS:
            if re.search(pat, full_text, re.I):
                impossibilities.append(msg)

        detected_techs = sorted({t for t in TECH_LEXICON if re.search(rf"\b{re.escape(t)}\b", combined)})
        has_arch_details = tech_req["presenceStatus"] == "Found" and tech_req["completeness"] == "complete"
        has_partial_arch = tech_req["presenceStatus"] != "Missing"
        has_stack_rationale = stack_req["presenceStatus"] == "Found" and not stack_req["missingInformation"]
        high_severity_contrs = [c for c in cross_consistency["contradictions"] if c["severity"] == "high"]

        risks: List[str] = list(impossibilities)
        for c in cross_consistency["contradictions"]:
            if "technical_approach" in c.get("affectedRequirements", []) or "technology_stack" in c.get("affectedRequirements", []):
                risks.append(c["explanation"])

        has_security_or_data = any(w in combined for w in ["auth", "jwt", "rbac", "privacy", "encrypt", "validation", "schema", "dataset"])
        has_scalability = any(w in combined for w in ["cache", "redis", "queue", "async", "scale", "batch", "index", "pagination"])

        if impossibilities or len(high_severity_contrs) >= 2:
            verdict = "Technically infeasible"
            feasibility_score = 0.2
        elif high_severity_contrs:
            verdict = "Partially feasible"
            feasibility_score = 0.42
        elif not has_partial_arch and not detected_techs:
            verdict = "Not sufficiently justified"
            feasibility_score = 0.25
            risks.append("Missing both system architecture description and concrete technology stack.")
        elif tech_req["presenceStatus"] == "Missing" or stack_req["presenceStatus"] == "Missing":
            verdict = "Partially feasible"
            feasibility_score = 0.5
            risks.append("Architecture and technology stack are only partially specified for Round 1 feasibility validation.")
        elif has_arch_details and has_stack_rationale and not risks:
            if has_security_or_data or has_scalability:
                verdict = "Feasible"
                feasibility_score = 0.9
            else:
                verdict = "Feasible with limitations"
                feasibility_score = 0.78
                risks.append("Add brief security/privacy and scalability risk mitigation notes before implementation.")
        else:
            verdict = "Feasible with limitations"
            feasibility_score = 0.68
            if stack_req["missingInformation"]:
                risks.extend(stack_req["missingInformation"][:2])

        return {
            "verdict": verdict,
            "feasibilityScore": round(feasibility_score, 3),
            "architectureClarity": tech_req["completeness"],
            "technologyCompatibility": "contradictory" if high_severity_contrs else ("verified" if has_stack_rationale else "unjustified_or_partial"),
            "detectedTechnologies": detected_techs[:20],
            "securityPrivacyConsidered": has_security_or_data,
            "scalabilityConsidered": has_scalability,
            "majorRisks": list(dict.fromkeys(risks)),
        }


requirement_semantic_analyzer = RequirementSemanticAnalyzer()
