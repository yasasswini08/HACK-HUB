"""
HackHub AI — Round 1 Problem Understanding, Seven-Requirement Compliance,
Solution Alignment, Cross-Requirement Consistency & Technical Feasibility Engine.

Evaluates the actual substance and engineering coherence of a team's presentation
against the assigned problem statement — strictly distinguishing:
  1. Topic / concept similarity (discussing general technology or concepts)
  2. Solution relevance (actually proposing an architecture/workflow solving the problem)
  3. Requirement satisfaction (demonstrated evidence addressing core requirements)

Academic course material, tutorial decks, and raw keyword lists are never credited
as implemented product solutions.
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
    "one", "two", "three", "multiple", "support", "help", "helps", "new", "data",
    "user", "team", "manage", "management", "within", "happen", "need", "needs",
}

# Domain-generic action/meta words that should never by themselves satisfy specific requirements
GENERIC_CONCEPT_TOKENS = {
    "ai", "ml", "model", "models", "detect", "detection", "draft", "suggest", "suggestion",
    "respond", "response", "reply", "automat", "automatic", "automatically", "live", "real",
    "time", "realtime", "stream", "unified", "interface", "ui", "warn", "warning", "alert",
    "alerts", "context", "aware", "generat", "generated", "prevent", "improve", "improves",
    "reduce", "reduces", "lose", "fail", "fails", "independently", "simultaneously",
    "responsive", "simul", "simulation", "process", "processing", "workflow", "feature",
    "architecture", "service", "component", "module", "dashboard", "portal",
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
        r"\bproposed\s*solution\b", r"\bour\s*solution\b", r"\bsolution\s*(?:overview|summary|concept|workflow)?\b",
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
    "cybersecurity": ["vulnerability", "malware", "phishing", "intrusion", "zero trust", "encryption", "rbac", "soc", "siem", "exploit", "cve"],
    "civic_legal": ["municipality", "grievance", "citizen", "permit", "compliance", "regulation", "contract", "court", "traffic", "civic"],
    "customer_support": ["inbox", "omnichannel", "ticket", "whatsapp", "instagram", "merchant", "collision", "quick-reply", "quick reply", "transcript", "helpdesk", "sla"],
}

TECH_LEXICON = {
    "react", "next.js", "nextjs", "vue", "angular", "svelte", "typescript", "javascript", "tailwind",
    "node", "node.js", "express", "python", "fastapi", "flask", "django", "go", "rust", "java", "spring",
    "postgresql", "postgres", "mongodb", "mysql", "sqlite", "redis", "elasticsearch", "pinecone", "qdrant",
    "pytorch", "tensorflow", "scikit-learn", "xgboost", "onnx", "opencv", "hugging face", "langchain",
    "docker", "kubernetes", "aws", "gcp", "azure", "cloudflare", "vercel", "render", "nginx",
    "mqtt", "lora", "lorawan", "ble", "esp32", "raspberry pi", "kafka", "rabbitmq", "graphql", "grpc",
    "webrtc", "websockets", "websocket", "socket.io", "jwt", "oauth2", "solidity", "ethereum", "ipfs", "tesseract",
    "twilio", "imap", "smtp",
}

ACADEMIC_COURSE_MARKERS = [
    r"\bcourse\s+module\b",
    r"\blecture\s*(?:\d+|notes|slides)\b",
    r"\bmodule\s*\d+\b",
    r"\bchapter\s*\d+\b",
    r"\blesson\s*\d*\b",
    r"\bcourse\s+syllabus\b|\bsyllabus\s*:\b",
    r"\blearning\s+objectives?\b",
    r"\bfundamentals?\s+of\b",
    r"\bintroduction\s+to\b",
    r"\bwhat\s+is\s+[a-z]+\b",
    r"\bdefinition\s*:",
    r"\bcase\s+study\b",
    r"\btutorial\b",
    r"\bhomework\b",
    r"\bassignment\b",
    r"\breview\s+questions?\b",
    r"\bquiz\b",
    r"\bbibliography\b",
    r"\bvariational\s+autoencoder",
    r"\bgenerative\s+adversarial",
    r"\bminimax\b",
    r"\bgenerator\s+and\s+discriminator\b",
    r"\bprompt\s+engineering\s+techniques?\b",
    r"\bzero-shot\s+prompting\b",
    r"\bfew-shot\s+prompting\b",
    r"\bchain-of-thought\s+prompting\b",
    r"\bin\s+this\s+example\b",
    r"\btaxonomy\s+of\b",
    r"\boverview\s+of\s+existing\b",
    r"\bprerequisite\b",
    r"\bclassroom\s+exercise\b",
    r"\bsurvey\s+of\b",
    r"\bacademic\s+(?:course|slides|lecture|material)\b",
    r"\bconcept\s+explanation\b",
]

PROPOSAL_INTENT_MARKERS = [
    r"\bour\s+(?:solution|platform|system|product|app|architecture|approach|prototype|pipeline|engine|design|tool)\b",
    r"\bwe\s+(?:propose|build|built|designed|architect|developed|created|implement|solve|automate|route)\b",
    r"\bproposed\s+(?:solution|system|architecture|workflow|platform|approach|pipeline|design)\b",
    r"\bdeliverables?\b",
    r"\b(?:end-to-end|system)\s+workflow\b",
    r"\btarget\s+(?:users?|beneficiaries|customers?)\s*(?:are|:|\binclude\b)",
    r"\btechnical\s+stack\b",
    r"\btechnology\s+stack\b",
    r"\bpilot\s+(?:across|reducing|cutting|merchants|clinics|students|farmers)\b",
    r"\bunlike\s+(?:traditional|existing|legacy|manual|standard|static|current|generic)\b",
    r"\bimplementation\s+(?:roadmap|architecture|plan|flow)\b",
    r"\b(?:mvp|sprint|week\s+1|phase\s+1)\s+deliverable\b",
]

IMPLEMENTATION_VERBS = {
    "ingest", "ingests", "ingesting", "aggregate", "aggregates", "aggregating",
    "route", "routes", "routing", "publish", "publishes", "subscribe", "subscribes",
    "store", "stores", "persists", "buffer", "buffers", "sync", "syncs", "reconcile",
    "validate", "validates", "verify", "verifies", "authenticate", "encrypt",
    "trigger", "triggers", "notify", "notifies", "escalate", "escalates",
    "display", "displays", "render", "renders", "track", "tracks", "lock", "locks",
    "broadcast", "broadcasts", "poll", "polls", "push", "pushes", "compute", "computes",
    "score", "scores", "index", "indexes", "cache", "caches", "queue", "queues",
    "enforce", "enforces", "alert", "alerts", "triage", "triages", "monitor", "monitors",
    "reduces", "reduce", "automates", "automate", "connects", "pairs", "extracts", "cross-checks",
}


def _tokenize_meaningful(text: str) -> List[str]:
    words = re.findall(r"[a-zA-Z0-9\u0C00-\u0C7F\u0900-\u097F][a-zA-Z0-9\u0C00-\u0C7F\u0900-\u097F\-\+]{1,30}", (text or "").lower())
    return [w for w in words if w not in STOPWORDS and len(w) >= 2]


def _stem_token(tok: str) -> str:
    for suffix in ("ations", "ation", "ings", "ing", "tion", "ment", "ness", "ities", "ies", "ed", "es", "s"):
        if tok.endswith(suffix) and len(tok) - len(suffix) >= 4:
            return tok[: -len(suffix)]
    return tok


def _concept_set(text: str) -> set:
    return {_stem_token(t) for t in _tokenize_meaningful(text)}


def _specific_concept_set(text: str) -> set:
    """Concepts excluding overly broad AI/tech meta words so surface buzzwords cannot fake alignment."""
    raw = _concept_set(text)
    return {t for t in raw if t not in GENERIC_CONCEPT_TOKENS and len(t) >= 3}


def _is_line_pure_heading(line: str) -> Optional[str]:
    cleaned = re.sub(r"^#+\s*", "", line.strip())
    if ":" in cleaned:
        left, right = cleaned.split(":", 1)
        left_clean = left.strip()
        right_clean = right.strip()
        if len(left_clean.split()) <= 6:
            for req_key, pats in HEADING_LABEL_PATTERNS.items():
                if any(re.search(p, left_clean, re.I) for p in pats):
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
    head_part = cleaned.split(":", 1)[0].strip() if ":" in cleaned else cleaned
    if len(head_part.split()) > 9:
        return None
    for req_key, pats in HEADING_LABEL_PATTERNS.items():
        if any(re.search(p, head_part, re.I) for p in pats):
            return req_key
    return None


def _strip_heading_prefix(text: str) -> str:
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


def _is_keyword_stuffed_text(text: str) -> bool:
    """Detect bullet/comma/slash keyword dumps lacking coherent system-implementation verbs or prose."""
    clean = _strip_heading_prefix(text)
    if not clean:
        return False
    tokens = _tokenize_meaningful(clean)
    if len(tokens) < 4:
        return False
    low = clean.lower()
    comma_semi = clean.count(",") + clean.count(";") + clean.count("|") + clean.count("/")
    sentences = [s.strip() for s in re.split(r"[.!?]+", clean) if len(s.strip().split()) >= 5]
    has_impl_verbs = any(re.search(rf"\b{re.escape(v)}\b", low) for v in IMPLEMENTATION_VERBS)
    has_architecture_flow = bool(re.search(r"->|=>|\bfor\s+[a-z]+\b|\bbecause\b|\bwhen\b|\btriggers?\b|\bvia\b", low))

    # Lists dominated by separators/nouns with zero explanatory sentences or implementation verbs
    if comma_semi >= max(3, len(tokens) // 3) and not has_impl_verbs and len(sentences) <= 1:
        return True
    if len(tokens) >= 6 and not has_impl_verbs and not has_architecture_flow and len(sentences) == 0:
        return True
    return False


def _classify_text_intent(text: str) -> Dict[str, Any]:
    """Classify a single slide or segment as project_proposal, academic_theory, keyword_stuffing, or neutral."""
    low = (text or "").lower()
    acad_hits = sum(1 for p in ACADEMIC_COURSE_MARKERS if re.search(p, low, re.I))
    prop_hits = sum(1 for p in PROPOSAL_INTENT_MARKERS if re.search(p, low, re.I))
    impl_hits = sum(1 for v in IMPLEMENTATION_VERBS if re.search(rf"\b{re.escape(v)}\b", low))
    kw_stuffing = _is_keyword_stuffed_text(text)

    if kw_stuffing and prop_hits == 0:
        label = "keyword_stuffing"
    elif acad_hits >= 1 and prop_hits == 0:
        label = "academic_theory"
    elif prop_hits >= 1 or impl_hits >= 2:
        label = "project_proposal"
    elif acad_hits > prop_hits + 1:
        label = "academic_theory"
    else:
        label = "neutral"

    return {
        "label": label,
        "academicHits": acad_hits,
        "proposalHits": prop_hits,
        "implementationVerbHits": impl_hits,
        "keywordStuffing": kw_stuffing,
    }


def _segment_slides_into_sections(slides: List[Any]) -> List[Dict[str, Any]]:
    """
    Convert slides into granular semantic segments separating headings, tables,
    speaker notes, and slide-level intent metadata while preserving slideNumber.
    """
    segments: List[Dict[str, Any]] = []
    for s in slides:
        s_num = getattr(s, "slideNumber", None) or (s.get("slideNumber") if isinstance(s, dict) else 1)
        raw_text = (getattr(s, "text", None) if not isinstance(s, dict) else s.get("text")) or ""
        notes = (getattr(s, "speakerNotes", None) if not isinstance(s, dict) else s.get("speakerNotes")) or ""
        headings = list((getattr(s, "headings", None) if not isinstance(s, dict) else s.get("headings")) or [])
        vis = (getattr(s, "visualDescription", None) if not isinstance(s, dict) else s.get("visualDescription")) or ""
        tables = list((getattr(s, "tables", None) if not isinstance(s, dict) else s.get("tables")) or [])
        ext_conf = getattr(s, "extractionConfidence", None) if not isinstance(s, dict) else s.get("extractionConfidence")
        ocr_used = bool(getattr(s, "ocrUsed", False) if not isinstance(s, dict) else s.get("ocrUsed"))
        ocr_conf = getattr(s, "ocrConfidence", None) if not isinstance(s, dict) else s.get("ocrConfidence")
        ocr_status = str((getattr(s, "ocrStatus", None) if not isinstance(s, dict) else s.get("ocrStatus")) or "not_needed")
        ext_method = str((getattr(s, "extractionMethod", None) if not isinstance(s, dict) else s.get("extractionMethod")) or "native_text")

        lines = [ln.strip() for ln in raw_text.splitlines() if ln.strip()]
        if not lines and not notes and not tables:
            continue

        current_heading = headings[0] if headings else ""
        current_body: List[str] = []

        def _flush():
            body_text = " ".join(current_body).strip()
            full_seg = f"{current_heading}\n{body_text}".strip()
            if current_heading or body_text:
                intent_info = _classify_text_intent(full_seg)
                segments.append({
                    "slideNumber": int(s_num),
                    "heading": current_heading,
                    "headingHint": _heading_category(current_heading),
                    "body": body_text,
                    "full": full_seg,
                    "visual": vis,
                    "intent": intent_info,
                    "extractionConfidence": float(ext_conf) if isinstance(ext_conf, (int, float)) else 0.85,
                    "ocrUsed": ocr_used,
                    "ocrConfidence": float(ocr_conf) if isinstance(ocr_conf, (int, float)) else None,
                    "ocrStatus": ocr_status,
                    "extractionMethod": ext_method,
                })

        for idx, ln in enumerate(lines):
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
                    "intent": _classify_text_intent(table_str),
                    "extractionConfidence": float(ext_conf) if isinstance(ext_conf, (int, float)) else 0.85,
                    "ocrUsed": ocr_used,
                    "ocrConfidence": float(ocr_conf) if isinstance(ocr_conf, (int, float)) else None,
                    "ocrStatus": ocr_status,
                    "extractionMethod": ext_method,
                })

        if notes.strip():
            segments.append({
                "slideNumber": int(s_num),
                "heading": f"{current_heading} (Speaker Notes)".strip(),
                "headingHint": _heading_category(current_heading),
                "body": notes.strip(),
                "full": notes.strip(),
                "visual": vis,
                "intent": _classify_text_intent(notes.strip()),
                "extractionConfidence": float(ext_conf) if isinstance(ext_conf, (int, float)) else 0.85,
                "ocrUsed": ocr_used,
                "ocrConfidence": float(ocr_conf) if isinstance(ocr_conf, (int, float)) else None,
                "ocrStatus": ocr_status,
                "extractionMethod": ext_method,
            })

    return segments


class RequirementSemanticAnalyzer:
    """
    Implements Problem Understanding, Submission Requirement Compliance,
    Three-Dimensional Problem Alignment, Cross-Requirement Consistency,
    and Technical Feasibility Assessment.
    """

    REQ_SEMANTIC_CUES: Dict[str, List[str]] = {
        "problem_statement": [
            "problem", "challenge", "pain", "bottleneck", "delay", "waste", "lack",
            "risk", "loss", "inefficien", "shortage", "burden", "unable", "struggle",
            "constraint", "broken", "error rate", "downtime", "lose sales",
        ],
        "proposed_solution": [
            "proposed solution", "our solution", "our platform", "our system", "we propose",
            "we built", "we build", "automates", "detects", "monitors", "connects", "workflow",
            "dashboard", "portal", "alerts", "recommends", "end-to-end", "user journey",
        ],
        "innovation_uniqueness": [
            "novel", "unique", "unlike", "compared to", "existing", "traditional", "baseline",
            "competitor", "differentiator", "hybrid", "custom", "prior art",
            "limitation of", "advantage", "instead of", "adaptive",
        ],
        "target_users_impact": [
            "target user", "target audience", "persona", "patient", "doctor", "nurse",
            "farmer", "student", "teacher", "merchant", "beneficiar", "stakeholder",
            "adoption", "impact", "accessibility", "save", "driver", "operator", "accountant",
        ],
        "technical_approach": [
            "system architecture", "architecture", "microservice", "api endpoint", "database schema",
            "data flow", "ingestion", "pipeline", "inference", "sync", "queue", "cache",
            "auth", "encryption", "offline", "latency", "throughput", "webhook", "diagram",
            "websocket", "schema",
        ],
        "technology_stack": [
            "technology stack", "tech stack", "frameworks", "react", "next", "node", "python",
            "fastapi", "flask", "django", "express", "postgres", "postgresql", "mongo", "mongodb",
            "sqlite", "redis", "docker", "kubernetes", "pytorch", "tensorflow", "xgboost",
            "aws", "gcp", "azure", "mqtt", "esp32", "typescript", "graphql", "grpc", "websocket",
        ],
        "expected_outcome": [
            "expected outcome", "deliverable", "milestone", "kpi", "benchmark", "reduce",
            "increase", "pilot", "roi", "measurable", "validation", "target", "within one",
        ],
    }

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
        """Return explicit Not Assessed status across requirements & understanding when extraction fails."""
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

        not_assessed_cov = [
            {
                "requirementId": sr["requirementId"],
                "description": sr["description"],
                "category": sr["category"],
                "mandatory": sr["mandatory"],
                "priority": sr["priority"],
                "expectedEvidence": sr["expectedEvidence"],
                "status": "UNABLE_TO_VERIFY",
                "evidenceSlides": [],
                "explanation": obs,
                "missingEvidence": [sr["expectedEvidence"]],
            }
            for sr in problem_profile.get("structuredRequirements", [])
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
            "problemUnderstanding": problem_profile.get("understanding", {}),
            "problemAlignment": {
                "hasAssignedProblem": bool(problem_profile.get("hasAssignedProblem")),
                "assignedProblemTitle": problem_profile.get("title", ""),
                "assignedProblemCode": problem_profile.get("code", ""),
                "assignedProblemDomain": problem_profile.get("domain", ""),
                "overallRelevance": "not_assessed",
                "relevanceCategory": "insufficient_or_unreadable",
                "documentGenre": "insufficient",
                "isProposingConcreteSolution": False,
                "topicSimilarity": 0.0,
                "solutionRelevance": 0.0,
                "requirementSatisfaction": 0.0,
                "relevanceScore": 0.0,
                "unrelatedProposalDetected": False,
                "misunderstoodProblemDetected": False,
                "addressedRequirements": [],
                "missedRequirements": [],
                "requirementCoverage": not_assessed_cov,
                "misalignedSections": [],
                "unrelatedSections": [],
                "alignmentStrengths": [],
                "alignmentGaps": [f"Not Assessed: {reason_text}"],
                "supportingEvidence": [],
            },
            "evidenceBreakdown": {
                "demonstrated": [],
                "mentionedWithoutExplanation": [],
                "missing": [],
                "unrelated": [],
                "unverified": [reason_text],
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
        failed_pages: Optional[List[int]] = None,
        extracted_pages: Optional[List[int]] = None,
        submission_requirements: Optional[Dict[str, Any]] = None,
        submission_meta: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        failed_page_list = sorted({int(p) for p in (failed_pages or []) if p is not None})
        extracted_page_list = sorted({int(p) for p in (extracted_pages or []) if p is not None})
        if document_status == "failed" or (not slides and not (full_text or "").strip()):
            return self.build_not_assessed_result(
                problem_statement=problem_statement,
                failure_reason="Document text extraction failed or yielded no readable slides.",
            )

        segments = _segment_slides_into_sections(slides)
        if not segments and (full_text or "").strip():
            for para in re.split(r"\n\s*\n", full_text.strip()):
                if para.strip():
                    segments.append({
                        "slideNumber": 1,
                        "heading": "",
                        "headingHint": None,
                        "body": para.strip(),
                        "full": para.strip(),
                        "visual": "",
                        "intent": _classify_text_intent(para.strip()),
                    })

        problem_profile = self._build_problem_profile(problem_statement)
        doc_intent = self._assess_document_intent(slides, segments, full_text)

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
                doc_intent=doc_intent,
                failed_pages=failed_page_list,
            )
            requirements_report[req_key] = req_analysis
            completeness_items.append({
                "key": req_key,
                "label": req_label,
                "presenceStatus": req_analysis["presenceStatus"],
                "completeness": req_analysis["completeness"],
                "completenessScore": req_analysis["completenessScore"],
                "extractionState": req_analysis.get("extractionState", "genuinely_absent"),
                "extractionConfidence": req_analysis.get("extractionConfidence"),
                "ocrLimitationNote": req_analysis.get("ocrLimitationNote", ""),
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
                "extractionState": req_analysis.get("extractionState", "genuinely_absent"),
            })

        problem_alignment = self._evaluate_problem_alignment(
            requirements_report=requirements_report,
            full_text=full_text,
            segments=segments,
            problem_profile=problem_profile,
            doc_intent=doc_intent,
            document_status=document_status,
            failed_pages=failed_page_list,
        )

        # Propagate deck-wide unrelated/non-proposal status cleanly to problem/solution/user/outcome sections
        if problem_alignment["unrelatedProposalDetected"]:
            is_acad = doc_intent["documentGenre"] == "academic_course_material"
            for req_key in ("problem_statement", "proposed_solution", "innovation_uniqueness", "target_users_impact", "technical_approach", "technology_stack", "expected_outcome"):
                r = requirements_report[req_key]
                if r["presenceStatus"] not in ("Missing", "Not Assessed"):
                    r["qualityChecks"]["relevance"] = {
                        "status": "unrelated",
                        "score": min(r["qualityChecks"]["relevance"]["score"], 0.16),
                        "detail": (
                            f"Academic/educational material does not propose a solution for '{problem_profile['title']}'."
                            if is_acad
                            else f"Content describes an unrelated topic vs assigned problem '{problem_profile['title']}'."
                        ),
                    }
                    if "content_irrelevant" not in r["issueFlags"]:
                        r["issueFlags"].append("content_irrelevant")

        cross_consistency = self._evaluate_cross_consistency(
            requirements_report=requirements_report,
            segments=segments,
            full_text=full_text,
            problem_alignment=problem_alignment,
            failed_pages=failed_page_list,
        )

        for contr in cross_consistency["contradictions"]:
            for rk in contr.get("affectedRequirements", []):
                if rk in requirements_report and requirements_report[rk]["presenceStatus"] not in ("Missing", "Not Assessed"):
                    requirements_report[rk]["qualityChecks"]["consistency"] = {
                        "status": "contradictory",
                        "detail": contr["explanation"],
                    }

        technical_feasibility = self._evaluate_technical_feasibility(
            requirements_report=requirements_report,
            segments=segments,
            full_text=full_text,
            cross_consistency=cross_consistency,
            problem_alignment=problem_alignment,
            doc_intent=doc_intent,
            failed_pages=failed_page_list,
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
        not_assessed_count = sum(1 for item in completeness_items if item["presenceStatus"] == "Not Assessed")
        assessed_count = len(completeness_items) - not_assessed_count
        completeness_pct = (
            round(
                (sum(item["completenessScore"] for item in completeness_items if item["presenceStatus"] != "Not Assessed") / max(1, assessed_count)) * 100.0,
                1,
            )
            if assessed_count > 0
            else 0.0
        )

        configured_sub_cov = self._evaluate_configured_submission_requirements(
            requirements_report=requirements_report,
            completeness_items=completeness_items,
            submission_requirements=submission_requirements,
            submission_meta=submission_meta,
            failed_pages=failed_page_list,
            extracted_pages=extracted_page_list,
        )

        evidence_breakdown = self._build_evidence_breakdown(
            requirements_report=requirements_report,
            problem_alignment=problem_alignment,
            cross_consistency=cross_consistency,
        )

        return {
            "sevenRequirements": requirements_report,
            "presentationCompleteness": {
                "foundCount": found_count,
                "partiallyFoundCount": partial_count,
                "missingCount": missing_count,
                "notAssessedCount": not_assessed_count,
                "assessedRequirementsCount": assessed_count,
                "extractionIncompletePages": failed_page_list,
                "completenessPercentage": completeness_pct,
                "requirements": completeness_items,
            },
            "submissionRequirementCoverage": configured_sub_cov,
            "contentQualityReport": {
                "requirements": quality_items,
            },
            "problemUnderstanding": problem_profile.get("understanding", {}),
            "problemAlignment": problem_alignment,
            "evidenceBreakdown": evidence_breakdown,
            "crossRequirementConsistency": cross_consistency,
            "technicalFeasibility": technical_feasibility,
        }

    def _assess_document_intent(
        self,
        slides: List[Any],
        segments: List[Dict[str, Any]],
        full_text: str,
    ) -> Dict[str, Any]:
        """Distinguish genuine project proposals from academic/course decks and raw keyword lists."""
        slide_texts = [
            f"{getattr(s, 'text', '') or ''} {getattr(s, 'speakerNotes', '') or ''}".strip()
            for s in slides
        ]
        if not slide_texts and full_text:
            slide_texts = [full_text]

        n_slides = max(1, len(slide_texts))
        acad_slides = 0
        prop_slides = 0
        kw_slides = 0
        total_acad_hits = 0
        total_prop_hits = 0
        total_impl_verbs = 0

        for txt in slide_texts:
            info = _classify_text_intent(txt)
            total_acad_hits += info["academicHits"]
            total_prop_hits += info["proposalHits"]
            total_impl_verbs += info["implementationVerbHits"]
            if info["label"] == "academic_theory":
                acad_slides += 1
            elif info["label"] == "project_proposal":
                prop_slides += 1
            elif info["label"] == "keyword_stuffing":
                kw_slides += 1

        seg_count = max(1, len(segments))
        kw_seg_count = sum(1 for seg in segments if seg.get("intent", {}).get("keywordStuffing"))

        proposal_ratio = prop_slides / n_slides
        acad_ratio = acad_slides / n_slides
        kw_ratio = max(kw_slides / n_slides, kw_seg_count / seg_count)

        # Concrete project framing: explicit proposal phrases OR architecture + target-user + outcome sections together
        section_headings_present = sum(1 for seg in segments if seg.get("headingHint") in (
            "proposed_solution", "problem_statement", "technical_approach", "expected_outcome"
        ) and not seg.get("intent", {}).get("academicHits"))

        if len(_tokenize_meaningful(full_text)) < 12:
            genre = "insufficient"
            proposing_concrete_solution = False
        elif total_acad_hits >= 2 and total_prop_hits == 0 and (acad_ratio >= 0.25 or total_acad_hits >= 4):
            genre = "academic_course_material"
            proposing_concrete_solution = False
        elif acad_slides > prop_slides * 1.5 and total_acad_hits >= 3 and section_headings_present <= 1:
            genre = "academic_course_material"
            proposing_concrete_solution = False
        elif kw_ratio >= 0.45 and total_prop_hits <= 1 and total_impl_verbs <= 2:
            genre = "keyword_collection"
            proposing_concrete_solution = False
        elif total_prop_hits >= 1 or prop_slides >= 1 or section_headings_present >= 2:
            genre = "project_proposal" if (prop_slides >= 2 or section_headings_present >= 2 or total_impl_verbs >= 3) else "partial_proposal"
            proposing_concrete_solution = True
        else:
            genre = "partial_proposal"
            proposing_concrete_solution = bool(total_impl_verbs >= 2 or len(_tokenize_meaningful(full_text)) >= 35)

        return {
            "documentGenre": genre,
            "isProposingConcreteSolution": proposing_concrete_solution,
            "proposalSignalScore": round(min(1.0, (prop_slides / max(1, min(n_slides, 6))) * 0.7 + min(0.3, total_prop_hits * 0.08)), 3),
            "academicSignalScore": round(min(1.0, acad_ratio * 0.75 + min(0.35, total_acad_hits * 0.07)), 3),
            "keywordStuffingScore": round(min(1.0, kw_ratio), 3),
            "academicSlides": acad_slides,
            "proposalSlides": prop_slides,
            "keywordSlides": kw_slides,
            "totalSlidesAnalyzed": len(slide_texts),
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
                "coreSpecificConcepts": set(),
                "titleConcepts": set(),
                "constraintConcepts": set(),
                "detectedDomains": [],
                "structuredRequirements": [],
                "understanding": {"hasAssignedProblem": False},
            }

        title = str(problem_statement.get("title") or "").strip()
        summary = str(problem_statement.get("summary") or "").strip()
        desc = str(problem_statement.get("description") or "").strip()
        motivation = str(problem_statement.get("motivation") or "").strip()
        domain = str(problem_statement.get("domain") or "").strip()
        category = str(problem_statement.get("category") or "").strip()
        target_aud = str(problem_statement.get("targetAudience") or "").strip()
        constraints = str(problem_statement.get("constraints") or "").strip()
        expected_out = str(problem_statement.get("expectedOutcome") or "").strip()
        objectives = [str(x).strip() for x in (problem_statement.get("objectives") or []) if str(x).strip()]
        func_reqs = [str(x).strip() for x in (problem_statement.get("functionalRequirements") or []) if str(x).strip()]
        acc_crit = [str(x).strip() for x in (problem_statement.get("acceptanceCriteria") or []) if str(x).strip()]
        rec_tech = [str(x).strip() for x in (problem_statement.get("recommendedTechnologies") or []) if str(x).strip()]
        req_skills = [str(x).strip() for x in (problem_statement.get("requiredSkills") or []) if str(x).strip()]
        eval_crit = list(problem_statement.get("evaluationCriteria") or [])

        combined_problem = "\n".join(
            [title, summary, desc, motivation, target_aud, constraints, expected_out, *objectives, *func_reqs, *acc_crit]
        ).strip()
        low_prob = combined_problem.lower()

        detected_domains = []
        for dom_key, dom_kws in DOMAIN_SIGNATURES.items():
            hits = sum(1 for kw in dom_kws if kw.lower() in low_prob)
            if hits >= 2 or (domain and dom_key.replace("_", " ") in domain.lower()):
                detected_domains.append(dom_key)

        structured_reqs: List[Dict[str, Any]] = []
        explicit_reqs_summary: List[str] = []
        inferred_expectations: List[str] = []
        idx_counter = 1

        def _make_req(
            text: str,
            cat: str,
            mandatory: bool,
            expected_ev: str,
            source_type: str = "explicit_field",
        ) -> Dict[str, Any]:
            nonlocal idx_counter
            rid = f"REQ-{idx_counter:02d}"
            idx_counter += 1
            tokens = _tokenize_meaningful(text)
            verbs = [t for t in tokens if _stem_token(t) in IMPLEMENTATION_VERBS or t in IMPLEMENTATION_VERBS]
            spec_concepts = _specific_concept_set(text)
            all_concepts = _concept_set(text)
            return {
                "requirementId": rid,
                "description": text,
                "category": cat,
                "priority": "mandatory" if mandatory else "optional",
                "mandatory": mandatory,
                "sourceType": source_type,
                "expectedEvidence": expected_ev,
                "evaluationCriteria": f"Verify proposed solution & technical approach demonstrate concrete implementation of: {text[:120]}",
                "specificConcepts": spec_concepts if spec_concepts else all_concepts,
                "allConcepts": all_concepts,
                "actionVerbs": verbs,
            }

        desc_sentences = [
            s.strip() for s in re.split(r"(?<=[.!?])\s+|\n+", desc)
            if s.strip() and len(_tokenize_meaningful(s)) >= 4
        ]
        core_desc_text = desc_sentences[0] if (not objectives and not func_reqs and len(desc_sentences) > 1) else desc
        if core_desc_text:
            structured_reqs.append(_make_req(
                core_desc_text,
                "core_problem",
                True,
                "Problem statement and proposed solution directly addressing the core pain point and target users.",
                "explicit_field",
            ))
            explicit_reqs_summary.append(core_desc_text)
        if not objectives and not func_reqs and len(desc_sentences) > 1:
            for extra_clause in desc_sentences[1:6]:
                structured_reqs.append(_make_req(
                    extra_clause,
                    "functional_requirement",
                    True,
                    "Concrete solution capability or workflow addressing this extracted problem clause.",
                    "derived_from_description",
                ))
                inferred_expectations.append(extra_clause)
        for obj in objectives:
            structured_reqs.append(_make_req(
                obj,
                "objective",
                True,
                "Concrete system workflow and components implementing this objective (not merely explaining related theory).",
                "explicit_field",
            ))
            explicit_reqs_summary.append(obj)
        for fr in func_reqs:
            structured_reqs.append(_make_req(
                fr,
                "functional_requirement",
                True,
                "UI/backend/integration specification or feature design delivering this capability.",
                "explicit_field",
            ))
            explicit_reqs_summary.append(fr)
        round_prob_reqs = list(problem_statement.get("roundProblemRequirements") or [])
        existing_desc_norms = {r["description"].strip().lower() for r in structured_reqs}
        for rr in round_prob_reqs[:8]:
            rr_txt = (rr.get("description") or rr.get("name") or "") if isinstance(rr, dict) else str(rr or "")
            rr_txt = rr_txt.strip()
            if rr_txt and rr_txt.lower() not in existing_desc_norms:
                existing_desc_norms.add(rr_txt.lower())
                rr_mand = bool(rr.get("isMandatory", rr.get("mandatory", True))) if isinstance(rr, dict) else True
                rr_cat = str(rr.get("category") or "functional_requirement") if isinstance(rr, dict) else "functional_requirement"
                rr_ev = str(rr.get("evidenceExpected") or "Verifiable slide explanation addressing this round requirement.") if isinstance(rr, dict) else "Verifiable slide explanation."
                structured_reqs.append(_make_req(rr_txt, rr_cat, rr_mand, rr_ev, "explicit_round_requirement"))
                explicit_reqs_summary.append(rr_txt)
        if constraints:
            structured_reqs.append(_make_req(
                constraints,
                "technical_constraint",
                True,
                "Explicit architectural mechanism handling the stated latency/offline/security/resource constraint.",
                "explicit_field",
            ))
            explicit_reqs_summary.append(constraints)
        if expected_out:
            structured_reqs.append(_make_req(
                expected_out,
                "expected_deliverable",
                False,
                "Defined deliverable or measurable target outcome aligned with the problem goal.",
                "explicit_field",
            ))
            explicit_reqs_summary.append(expected_out)
        for ac in acc_crit[:8]:
            structured_reqs.append(_make_req(
                ac,
                "acceptance_criterion",
                False,
                "Verifiable acceptance condition reflected in architecture and test/validation metrics.",
                "explicit_field",
            ))
            explicit_reqs_summary.append(ac)

        # Extract genuine challenge clauses, non-functional requirements, and explicit exclusions without hallucinating
        existing_challenges = [
            s.strip()
            for s in re.split(r"(?<=[.!?])\s+|\n+", "\n".join(x for x in [desc, motivation] if x))
            if s.strip() and any(
                w in s.lower()
                for w in ("lose", "fail", "manual", "delay", "lack", "without", "unable", "challenge", "bottleneck", "gap", "struggle", "independently", "fragment", "slow", "error")
            )
        ][:5]
        nfr_items = [
            c_part.strip()
            for c_part in re.split(r"[;\n]+", constraints)
            if c_part.strip()
        ]
        exclusions: List[str] = []
        for s_line in re.split(r"(?<=[.!?])\s+|\n+|[;]+", "\n".join(x for x in [desc, constraints, *acc_crit] if x)):
            s_clean = s_line.strip()
            if s_clean and re.search(r"\b(?:out of scope|exclud(?:e|ed|ing)|must not|not allowed|prohibit(?:ed)?|do not)\b", s_clean, re.I):
                exclusions.append(s_clean)

        understanding = {
            "hasAssignedProblem": bool(title or desc),
            "problemId": str(problem_statement.get("_id") or ""),
            "problemCode": str(problem_statement.get("code") or ""),
            "problemVersion": str(problem_statement.get("version") or problem_statement.get("updatedAt") or ""),
            "title": title,
            "problemSummary": summary or (desc[:320] if desc else title),
            "problemContext": "\n\n".join(x for x in [summary, motivation, desc] if x) or title,
            "coreProblem": desc or summary or title,
            "motivation": motivation,
            "existingChallenges": existing_challenges,
            "targetUsers": target_aud or ", ".join(objectives[:1]),
            "targetUsersList": [u.strip() for u in re.split(r"[,;/]|\band\b", target_aud) if u.strip()] if target_aud else [],
            "expectedSolutionCapabilities": [*objectives, *func_reqs] or inferred_expectations,
            "objectives": objectives,
            "functionalRequirements": func_reqs,
            "nonFunctionalRequirements": nfr_items,
            "technicalConstraints": constraints,
            "constraints": nfr_items,
            "technicalExpectations": list(dict.fromkeys([*rec_tech, *req_skills])),
            "expectedDeliverables": expected_out,
            "expectedOutcome": expected_out,
            "expectedOutcomes": [expected_out, *acc_crit] if expected_out else list(acc_crit),
            "acceptanceCriteria": acc_crit,
            "mandatoryRequirements": [r["description"] for r in structured_reqs if r["mandatory"]],
            "exclusionsOrLimitations": list(dict.fromkeys(exclusions)),
            "explicitRequirements": explicit_reqs_summary,
            "inferredExpectations": inferred_expectations,
            "domain": domain or category,
            "domainRequirements": rec_tech or req_skills,
            "evaluationCriteria": eval_crit,
            "evaluationContext": {
                "domain": domain or category,
                "difficulty": str(problem_statement.get("difficulty") or ""),
                "evaluationCriteria": eval_crit,
                "roundProblemRequirements": round_prob_reqs,
            },
            "originalProblemStatement": {
                "title": title,
                "summary": summary,
                "description": desc,
                "motivation": motivation,
                "constraints": constraints,
                "expectedOutcome": expected_out,
            },
            "structuredRequirements": [
                {
                    "requirementId": r["requirementId"],
                    "description": r["description"],
                    "category": r["category"],
                    "priority": r["priority"],
                    "mandatory": r["mandatory"],
                    "sourceType": r["sourceType"],
                    "expectedEvidence": r["expectedEvidence"],
                    "evaluationCriteria": r["evaluationCriteria"],
                }
                for r in structured_reqs
            ],
        }

        return {
            "hasAssignedProblem": bool(title or desc),
            "id": str(problem_statement.get("_id") or ""),
            "code": str(problem_statement.get("code") or ""),
            "title": title,
            "domain": domain or category,
            "description": desc,
            "targetAudience": target_aud,
            "constraints": constraints,
            "expectedOutcome": expected_out,
            "objectives": objectives,
            "functionalRequirements": func_reqs,
            "acceptanceCriteria": acc_crit,
            "recommendedTechnologies": rec_tech,
            "requiredSkills": req_skills,
            "coreConcepts": _concept_set(combined_problem),
            "coreSpecificConcepts": _specific_concept_set(combined_problem),
            "titleConcepts": _concept_set(f"{title} {summary}"),
            "constraintConcepts": _concept_set(constraints),
            "detectedDomains": detected_domains,
            "combinedText": combined_problem,
            "structuredRequirements": structured_reqs,
            "understanding": understanding,
        }

    def _analyze_single_requirement(
        self,
        req_key: str,
        req_label: str,
        segments: List[Dict[str, Any]],
        full_text: str,
        problem_profile: Dict[str, Any],
        document_status: str,
        doc_intent: Optional[Dict[str, Any]] = None,
        failed_pages: Optional[List[int]] = None,
    ) -> Dict[str, Any]:
        cues = self.REQ_SEMANTIC_CUES.get(req_key, [])
        doc_intent = doc_intent or {"documentGenre": "project_proposal", "isProposingConcreteSolution": True}
        is_non_proposal_deck = not doc_intent.get("isProposingConcreteSolution", True)

        matched_segments: List[Tuple[float, Dict[str, Any], str]] = []
        heading_only_segments: List[Dict[str, Any]] = []
        academic_or_kw_segments: List[Dict[str, Any]] = []

        for seg in segments:
            heading_hit = seg.get("headingHint") == req_key
            body_clean = _strip_heading_prefix(seg.get("body") or seg.get("full") or "")
            body_low = body_clean.lower()
            meaningful_tokens = _tokenize_meaningful(body_clean)
            seg_intent = seg.get("intent") or _classify_text_intent(seg.get("full") or body_clean)
            seg_is_academic = seg_intent.get("label") == "academic_theory"
            seg_is_kw = seg_intent.get("label") == "keyword_stuffing"

            cue_hits = sum(1 for c in cues if c in body_low)
            if req_key == "technology_stack":
                tech_hits = sum(1 for t in TECH_LEXICON if re.search(rf"\b{re.escape(t)}\b", body_low))
                cue_hits = max(cue_hits, tech_hits)

            has_diagram_support = req_key == "technical_approach" and bool(seg.get("visual")) and not seg_is_academic

            if heading_hit and len(meaningful_tokens) < 4 and not has_diagram_support:
                heading_only_segments.append(seg)
                continue

            matched = False
            score_weight = float(cue_hits)
            if heading_hit and len(meaningful_tokens) >= 4:
                matched = True
                score_weight = cue_hits + 2.5
            elif cue_hits >= 2 and len(meaningful_tokens) >= 4:
                matched = True
            elif req_key == "technology_stack" and any(
                re.search(rf"\b{re.escape(t)}\b", body_low) for t in TECH_LEXICON
            ):
                matched = True
                score_weight = float(cue_hits + 1.0)
            elif has_diagram_support and len(meaningful_tokens) >= 3:
                matched = True
                score_weight = max(score_weight, 2.0)

            if not matched:
                continue

            # Reject purely academic / keyword-stuffed segments from counting as genuine proposal sections
            if (
                seg_is_academic
                or (is_non_proposal_deck and seg_intent.get("proposalHits", 0) == 0)
            ):
                academic_or_kw_segments.append(seg)
                continue
            if seg_is_kw and not heading_hit:
                academic_or_kw_segments.append(seg)
                continue

            matched_segments.append((score_weight, seg, body_clean))

        matched_segments.sort(key=lambda x: x[0], reverse=True)
        slide_refs = sorted({m[1]["slideNumber"] for m in matched_segments})
        if not slide_refs and heading_only_segments:
            slide_refs = sorted({seg["slideNumber"] for seg in heading_only_segments})
        if not slide_refs and academic_or_kw_segments:
            slide_refs = sorted({seg["slideNumber"] for seg in academic_or_kw_segments})[:3]

        extracted_pieces = [m[2] for m in matched_segments[:3] if m[2]]
        extracted_explanation = " ".join(extracted_pieces).strip()[:650]

        meaningful_body_words = len(_tokenize_meaningful(extracted_explanation))
        is_hollow_heading_only = bool(heading_only_segments and not matched_segments)
        only_academic_or_kw = bool(academic_or_kw_segments and not matched_segments)
        vague_body = _is_vague_filler(extracted_explanation)
        kw_body = _is_keyword_stuffed_text(extracted_explanation)

        matched_confs = [
            float(m[1]["ocrConfidence"])
            if m[1].get("ocrUsed") and isinstance(m[1].get("ocrConfidence"), (int, float))
            else float(m[1].get("extractionConfidence", 0.85))
            for m in matched_segments
        ]
        extraction_conf = round(sum(matched_confs) / len(matched_confs), 3) if matched_confs else (
            0.0 if (document_status == "failed" or failed_pages) else 1.0
        )
        low_ocr_slides = sorted({
            int(m[1]["slideNumber"])
            for m in matched_segments
            if m[1].get("ocrUsed") and isinstance(m[1].get("ocrConfidence"), (int, float)) and float(m[1]["ocrConfidence"]) < 0.65
        })
        extraction_unverified = bool(
            (not matched_segments and not heading_only_segments and not academic_or_kw_segments)
            and (document_status == "failed" or bool(failed_pages))
        )
        ocr_limitation_note = ""

        if extraction_unverified:
            presence_status = "Not Assessed"
            completeness = "not_assessed"
            comp_score = 0.0
            extraction_state = "extraction_failed_unverified"
            failed_str = ", ".join(map(str, failed_pages or [])) or "unread slides"
            ocr_limitation_note = (
                f"{req_label} could not be verified on extracted slides while slide/page(s) [{failed_str}] failed extraction/OCR."
            )
        elif only_academic_or_kw:
            presence_status = "Partially Found" if req_key == "technology_stack" else "Missing"
            completeness = "insufficient" if req_key == "technology_stack" else "missing"
            comp_score = 0.14 if req_key == "technology_stack" else 0.0
            extraction_state = "present_but_incomplete" if req_key == "technology_stack" else "genuinely_absent"
        elif is_hollow_heading_only or (matched_segments and (vague_body or kw_body)):
            presence_status = "Partially Found"
            completeness = "insufficient"
            comp_score = 0.18
            extraction_state = "present_but_incomplete"
        elif not matched_segments:
            presence_status = "Missing"
            completeness = "missing"
            comp_score = 0.0
            extraction_state = "genuinely_absent"
        elif meaningful_body_words >= 9 and len(extracted_pieces) >= 1 and not is_non_proposal_deck:
            presence_status = "Found"
            completeness = "complete"
            comp_score = 0.9 if meaningful_body_words >= 18 else 0.82
            if low_ocr_slides:
                extraction_state = "present_low_ocr_confidence"
                ocr_limitation_note = (
                    f"Matched content on slide/page(s) {', '.join(map(str, low_ocr_slides))} had low OCR confidence ({int(extraction_conf * 100)}%)."
                )
            else:
                extraction_state = "present_and_extracted"
        else:
            presence_status = "Partially Found"
            completeness = "partial"
            comp_score = min(0.55 if is_non_proposal_deck else 0.65, 0.22 + meaningful_body_words * 0.035)
            extraction_state = "present_low_ocr_confidence" if low_ocr_slides else "present_but_incomplete"

        # Relevance to assigned problem
        rel_score = 0.75
        rel_status = "unverified"
        rel_detail = "No team-specific assigned problem statement provided to check alignment against."
        if extraction_unverified:
            rel_score = 0.0
            rel_status = "not_assessed"
            rel_detail = ocr_limitation_note
        elif problem_profile.get("hasAssignedProblem"):
            if only_academic_or_kw or is_non_proposal_deck:
                rel_score = 0.12
                rel_status = "unrelated"
                rel_detail = (
                    "Document presents generic theory, tutorials, or uncontextualized keywords rather than a project section solving the assigned problem."
                )
            elif not extracted_explanation:
                rel_score = 0.0
                rel_status = "unverified"
                rel_detail = f"No {req_label} explanation available to compare with assigned problem."
            else:
                sec_concepts = _concept_set(extracted_explanation)
                prob_concepts = problem_profile["coreConcepts"]
                sec_spec = _specific_concept_set(extracted_explanation)
                prob_spec = problem_profile.get("coreSpecificConcepts") or prob_concepts
                overlap = sec_concepts & prob_concepts
                spec_overlap = sec_spec & prob_spec
                ratio = len(spec_overlap or overlap) / max(1, min(len(prob_spec), 14))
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
                elif req_key == "technology_stack":
                    tech_matches = [t for t in TECH_LEXICON if re.search(rf"\b{re.escape(t)}\b", sec_low)]
                    has_roles = any(w in sec_low for w in ["for ", "because", "handle", "store", "serve", "ingest", "api", "buffer", "workflow", "alert", "triage", "inbox", "webhook", "sync"])
                    if tech_matches and has_roles and not is_non_proposal_deck:
                        rel_score = 0.78 if spec_overlap or not prob_doms else 0.55
                        rel_status = "high" if rel_score >= 0.7 else "partial"
                        rel_detail = "Stack specifies technology roles supporting the architecture."
                    else:
                        rel_score = 0.22
                        rel_status = "partial"
                        rel_detail = "Stack lists technologies without clearly justifying architectural fit for this problem."
                elif len(spec_overlap) >= 2 or (ratio >= 0.22 and len(overlap) >= 3):
                    rel_score = min(1.0, 0.55 + ratio * 0.6)
                    rel_status = "high"
                    rel_detail = f"Shares core domain concepts with assigned problem ({', '.join(sorted(list(spec_overlap or overlap))[:5])})."
                elif len(overlap) >= 2 or len(spec_overlap) >= 1:
                    rel_score = 0.42
                    rel_status = "partial"
                    rel_detail = f"Only limited overlap with assigned problem specifics ({', '.join(sorted(list(overlap))[:3])})."
                else:
                    rel_score = 0.16
                    rel_status = "unrelated"
                    rel_detail = "Does not address the concepts or requirements of the assigned problem statement."

        specific_findings: List[str] = []
        missing_info: List[str] = []
        issue_flags: List[str] = []
        correctness_status = "sound"
        correctness_detail = f"{req_label} explanation appears logically coherent."
        evidence_status = "none"
        evidence_detail = "No concrete project facts or metrics extracted."

        if extraction_unverified:
            correctness_status = "not_assessed"
            correctness_detail = ocr_limitation_note
            evidence_status = "extraction_unavailable"
            evidence_detail = ocr_limitation_note
            specific_findings.append(ocr_limitation_note)
        elif only_academic_or_kw:
            issue_flags.append("content_irrelevant" if academic_or_kw_segments else "content_incomplete")
            missing_info.append(f"Only generic educational/keyword text related to {req_label}; missing concrete project proposal content.")
            correctness_status = "unverified"
            correctness_detail = "Generic course theory or keyword list cannot substitute for a concrete project section."
        elif is_hollow_heading_only:
            issue_flags.append("content_incomplete")
            missing_info.append(f"Section heading exists on Slide {', '.join(map(str, slide_refs))}, but actual explanation is empty or boilerplate.")
            correctness_status = "unverified"
            correctness_detail = "Heading found without substantive content to validate."
        elif kw_body:
            issue_flags.append("content_incomplete")
            missing_info.append(f"Content for {req_label} reads as unelaborated keyword/bullet list without workflow or mechanism explanation.")
            correctness_status = "minor_gaps"
            correctness_detail = "Keyword mentions without concrete implementation explanation."
        elif presence_status == "Missing":
            issue_flags.append("content_missing")
            missing_info.append(f"No dedicated or semantic project explanation for {req_label} found across slides.")
            correctness_status = "unverified"
            correctness_detail = f"{req_label} content is missing."
        elif completeness != "complete":
            issue_flags.append("content_incomplete")

        if rel_status == "unrelated" and "content_irrelevant" not in issue_flags:
            issue_flags.append("content_irrelevant")

        low_exp = extracted_explanation.lower()
        has_quant = bool(re.search(r"\b\d+\s*(?:%|ms|s|sec|second|min|mins|hours?|days?|users?|clinics?|farmers?|students?|patients?|merchants?|agents?|mb|gb|x)\b", low_exp))

        if extracted_explanation and not only_academic_or_kw and not kw_body:
            if has_quant or len(extracted_pieces) >= 2 or meaningful_body_words >= 24:
                evidence_status = "strong"
                evidence_detail = "Supported by concrete project specifics, metrics, or multi-slide evidence."
            elif meaningful_body_words >= 10:
                evidence_status = "moderate"
                evidence_detail = "Supported by moderate descriptive details; would benefit from quantitative benchmarks."
            else:
                evidence_status = "weak"
                evidence_detail = "Statement is high-level without concrete supporting details."

        # Section-specific checks
        if req_key == "problem_statement" and extracted_explanation and not only_academic_or_kw:
            has_constraints = any(w in low_exp for w in ["offline", "constraint", "budget", "latency", "privacy", "bandwidth", "regulatory", "low-cost", "second", "simultaneous", "minute"])
            if not has_constraints and problem_profile.get("constraints"):
                missing_info.append("Explicit recognition of key problem constraints from assigned problem.")
                comp_score = min(comp_score, 0.72)
                if completeness == "complete":
                    completeness = "partial"
            if not has_quant:
                specific_findings.append("Problem urgency would be stronger with baseline quantitative impact metrics.")

        elif req_key == "proposed_solution" and extracted_explanation and not only_academic_or_kw:
            has_workflow = any(w in low_exp for w in ["workflow", "step", "automatically", "alerts", "dashboard", "pipeline", "sync", "interface", "detect", "inbox", "route", "aggregates"])
            if not has_workflow:
                missing_info.append("Clear end-to-end user workflow explaining how core features operate.")
                comp_score = min(comp_score, 0.65)

        elif req_key == "innovation_uniqueness" and extracted_explanation and not only_academic_or_kw:
            has_mechanism = any(w in low_exp for w in ["unlike", "baseline", "existing", "hybrid", "algorithm", "custom", "novel", "differentiator", "vs"])
            hype_only = any(w in low_exp for w in ["revolutionary", "world first", "game changer", "best ever", "disruptive"]) and not has_mechanism
            if hype_only:
                correctness_status = "minor_gaps"
                correctness_detail = "Makes broad novelty claims without explaining concrete technical or workflow differentiation."
                missing_info.append("Comparison against existing approaches explaining what makes this mechanism different.")
                comp_score = min(comp_score, 0.42)
                presence_status = "Partially Found"
                completeness = "partial"
            elif not has_mechanism:
                missing_info.append("Explicit contrast with existing alternatives or current baseline workflows.")

        elif req_key == "target_users_impact" and extracted_explanation and not only_academic_or_kw:
            has_persona = any(w in low_exp for w in ["nurse", "doctor", "patient", "farmer", "student", "teacher", "driver", "operator", "clinic", "hospital", "merchant", "support agent", "accountant", "citizen", "developer", "team", "enterprise"])
            if not has_persona:
                missing_info.append("Specific target user personas and stakeholder roles.")
                comp_score = min(comp_score, 0.55)
            if not has_quant:
                specific_findings.append("Expected user benefit lacks measurable scale or time/cost savings estimate.")

        elif req_key == "technical_approach" and extracted_explanation and not only_academic_or_kw:
            has_components = sum(1 for w in ["api", "database", "frontend", "backend", "queue", "model", "auth", "sync", "cache", "service", "schema", "diagram", "webhook", "websocket", "ingestion", "endpoint"] if w in low_exp)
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
                "webhook", "websocket", "ingest", "route",
            ]
            role_hits = sum(1 for w in role_words if w in low_exp)
            if detected_techs and role_hits == 0 and len(detected_techs) >= 2:
                missing_info.append("Technical justification explaining why chosen technologies fit architecture roles and constraints.")
                comp_score = min(comp_score, 0.42)
                presence_status = "Partially Found"
                completeness = "partial"
                specific_findings.append("Lists technologies without justifying how they support the proposed architecture.")
            elif not detected_techs:
                missing_info.append("Named frameworks, runtimes, databases, or infrastructure components.")
                comp_score = min(comp_score, 0.32)
                presence_status = "Partially Found"

        elif req_key == "expected_outcome" and extracted_explanation and not only_academic_or_kw:
            if not has_quant and not any(w in low_exp for w in ["metric", "kpi", "milestone", "deliverable", "accuracy", "latency", "pilot", "benchmark", "simulation"]):
                missing_info.append("Quantifiable deliverables, realistic KPIs, or measurable validation targets.")
                comp_score = min(comp_score, 0.52)
            if re.search(r"\b100%\s*(?:accurate|accuracy|success|uptime)\b|\binstant\b", low_exp):
                correctness_status = "minor_gaps"
                correctness_detail = "Contains exaggerated performance claim (e.g., 100% guarantee) without realistic error bounds."
                issue_flags.append("content_incorrect")

        if extraction_unverified:
            init_obs = f"Not Assessed — {ocr_limitation_note}"
        elif presence_status == "Missing":
            init_obs = f"{req_label} was not demonstrated in project proposal slides."
        elif only_academic_or_kw:
            init_obs = f"Only generic course/keyword material found near Slide {', '.join(map(str, slide_refs))}; missing project explanation."
        elif is_hollow_heading_only:
            init_obs = f"Heading found on Slide {', '.join(map(str, slide_refs))}, but explanatory content is missing or placeholder-only."
        elif ocr_limitation_note:
            init_obs = f"{presence_status} on Slide {', '.join(map(str, slide_refs))} (low OCR confidence); {ocr_limitation_note}"
        elif missing_info:
            init_obs = f"{presence_status} on Slide {', '.join(map(str, slide_refs))}; gap: {missing_info[0]}"
        else:
            init_obs = f"Substantive explanation found across Slide {', '.join(map(str, slide_refs))}."

        overall_req_quality = (
            0.0
            if extraction_unverified
            else round(
                0.40 * comp_score
                + 0.35 * (rel_score if problem_profile.get("hasAssignedProblem") else comp_score)
                + 0.25 * (1.0 if correctness_status == "sound" else 0.55 if correctness_status == "minor_gaps" else 0.15),
                3,
            )
        )

        return {
            "key": req_key,
            "label": req_label,
            "presenceStatus": presence_status,
            "completeness": completeness,
            "completenessScore": round(comp_score, 3),
            "extractionState": extraction_state,
            "extractionConfidence": extraction_conf,
            "ocrLimitationNote": ocr_limitation_note,
            "extractedExplanation": "" if (only_academic_or_kw or extraction_unverified) else extracted_explanation,
            "slideReferences": slide_refs if not (only_academic_or_kw or extraction_unverified) else [],
            "missingInformation": missing_info,
            "initialObservations": init_obs,
            "qualityChecks": {
                "existence": {
                    "status": "not_assessed" if extraction_unverified else ("present" if presence_status == "Found" else "partial" if presence_status == "Partially Found" else "missing"),
                    "detail": init_obs,
                },
                "completeness": {
                    "status": completeness,
                    "score": round(comp_score, 3),
                    "detail": init_obs if extraction_unverified else f"Completeness rated '{completeness}' ({meaningful_body_words} substantive tokens).",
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
                    "status": "not_assessed" if extraction_unverified else ("consistent" if presence_status != "Missing" else "minor_gap"),
                    "detail": (
                        ocr_limitation_note
                        if extraction_unverified
                        else ("No direct contradictions flagged yet." if presence_status != "Missing" else "Cannot verify consistency for missing section.")
                    ),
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

    def _evaluate_configured_submission_requirements(
        self,
        requirements_report: Dict[str, Any],
        completeness_items: List[Dict[str, Any]],
        submission_requirements: Optional[Dict[str, Any]] = None,
        submission_meta: Optional[Dict[str, Any]] = None,
        failed_pages: Optional[List[int]] = None,
        extracted_pages: Optional[List[int]] = None,
    ) -> List[Dict[str, Any]]:
        """Build unified requirement coverage matrix covering organizer-configured submission requirements and extracted sections."""
        sub_req = submission_requirements or {}
        sub_meta = submission_meta or {}
        cov: List[Dict[str, Any]] = []

        if sub_req:
            if sub_req.get("presentation"):
                pres_format = str(sub_meta.get("presentationFormat") or "").upper()
                if failed_pages and not extracted_pages:
                    st_name, ext_state, conf = "Not Assessed", "extraction_failed_unverified", 0.0
                elif failed_pages:
                    st_name, ext_state, conf = "Partially Found", "extraction_failed_unverified", 0.65
                elif extracted_pages:
                    st_name, ext_state, conf = "Found", "present_and_extracted", 0.95
                else:
                    st_name, ext_state, conf = "Missing", "genuinely_absent", 1.0
                cov.append({
                    "requirementName": "Presentation Deck (Configured Round Requirement)",
                    "source": "round_submission_requirements",
                    "required": True,
                    "present": st_name in ("Found", "Partially Found"),
                    "presenceStatus": st_name,
                    "supportingSlideNumbers": list(extracted_pages or []),
                    "supportingContent": f"{pres_format or 'Deck'} extracted pages: {extracted_pages or []}" if extracted_pages else "",
                    "completeness": "partial" if failed_pages else ("complete" if st_name == "Found" else "missing"),
                    "extractionState": ext_state,
                    "extractionConfidence": conf,
                    "missingOrUnclearInformation": (
                        [f"Slide/page(s) {', '.join(map(str, failed_pages))} failed extraction/OCR."]
                        if failed_pages
                        else (["No readable presentation uploaded."] if st_name == "Missing" else [])
                    ),
                })

            for field_key, meta_key, label in (
                ("description", "description", "Written Idea Description"),
                ("github", "githubLink", "GitHub Repository Link"),
                ("demo", "demoLink", "Live Demo URL"),
                ("video", "videoLink", "Demo Video Link"),
            ):
                if sub_req.get(field_key):
                    val = str(sub_meta.get(meta_key) or "").strip()
                    cov.append({
                        "requirementName": f"{label} (Configured Round Requirement)",
                        "source": "round_submission_requirements",
                        "required": True,
                        "present": bool(val),
                        "presenceStatus": "Found" if val else "Missing",
                        "supportingSlideNumbers": [],
                        "supportingContent": val[:200] if val else "",
                        "completeness": "complete" if val else "missing",
                        "extractionState": "present_and_extracted" if val else "genuinely_absent",
                        "extractionConfidence": 1.0,
                        "missingOrUnclearInformation": [] if val else [f"Required {label} was not provided."],
                    })

            if sub_req.get("instructions"):
                cov.append({
                    "requirementName": "Round Submission Guidelines",
                    "source": "round_submission_instructions",
                    "required": False,
                    "present": True,
                    "presenceStatus": "Found",
                    "supportingSlideNumbers": [],
                    "supportingContent": str(sub_req.get("instructions") or "")[:240],
                    "completeness": "complete",
                    "extractionState": "present_and_extracted",
                    "extractionConfidence": 1.0,
                    "missingOrUnclearInformation": [],
                })

        for item in completeness_items:
            cov.append({
                "requirementName": item["label"],
                "requirementKey": item["key"],
                "source": "presentation_structure",
                "required": True,
                "present": item["presenceStatus"] in ("Found", "Partially Found"),
                "presenceStatus": item["presenceStatus"],
                "supportingSlideNumbers": list(item.get("slideReferences") or []),
                "supportingContent": str(item.get("extractedExplanation") or "")[:240],
                "completeness": item["completeness"],
                "extractionState": item.get("extractionState", "genuinely_absent"),
                "extractionConfidence": item.get("extractionConfidence"),
                "missingOrUnclearInformation": (
                    [item["ocrLimitationNote"]]
                    if item.get("ocrLimitationNote")
                    else list(item.get("missingInformation") or [])
                ),
            })

        return cov

    def _evaluate_problem_alignment(
        self,
        requirements_report: Dict[str, Any],
        full_text: str,
        segments: List[Dict[str, Any]],
        problem_profile: Dict[str, Any],
        doc_intent: Dict[str, Any],
        document_status: str = "processed",
        failed_pages: Optional[List[int]] = None,
    ) -> Dict[str, Any]:
        if not problem_profile.get("hasAssignedProblem"):
            return {
                "hasAssignedProblem": False,
                "assignedProblemTitle": "",
                "overallRelevance": "missing_problem_context",
                "relevanceCategory": "insufficient_or_unreadable",
                "documentGenre": doc_intent.get("documentGenre", "partial_proposal"),
                "isProposingConcreteSolution": doc_intent.get("isProposingConcreteSolution", False),
                "topicSimilarity": 0.5,
                "solutionRelevance": 0.5,
                "requirementSatisfaction": 0.0,
                "relevanceScore": 0.5,
                "unrelatedProposalDetected": False,
                "misunderstoodProblemDetected": False,
                "addressedRequirements": [],
                "missedRequirements": [],
                "requirementCoverage": [],
                "misalignedSections": [],
                "unrelatedSections": [],
                "alignmentStrengths": [],
                "alignmentGaps": ["No assigned problem statement found for team in database records."],
                "supportingEvidence": [],
            }

        sub_all_concepts = _concept_set(full_text)
        prob_concepts = problem_profile["coreConcepts"]
        prob_spec_concepts = problem_profile.get("coreSpecificConcepts") or prob_concepts
        title_concepts = problem_profile["titleConcepts"]
        core_overlap_all = sub_all_concepts & prob_concepts

        # Topic Similarity: raw document overlap (can be high for academic slides discussing related tech)
        topic_similarity = round(
            min(1.0, len(core_overlap_all) / max(1, min(len(prob_concepts), 16))),
            3,
        )

        # Build project-only text excluding academic_theory and keyword_stuffing segments
        proposal_segments = [
            seg for seg in segments
            if seg.get("intent", {}).get("label") not in ("academic_theory", "keyword_stuffing")
        ]
        solution_focused_text = "\n".join(
            seg.get("full", "") for seg in proposal_segments
        ).strip()
        sol_concepts = _concept_set(solution_focused_text)
        sol_spec_concepts = _specific_concept_set(solution_focused_text)
        title_spec = _specific_concept_set(problem_profile["title"]) or title_concepts

        title_overlap = sol_concepts & title_concepts
        title_spec_overlap = sol_spec_concepts & title_spec
        sol_spec_overlap = sol_spec_concepts & prob_spec_concepts

        # Domain compatibility check
        low_prop = solution_focused_text.lower() or full_text.lower()
        sub_doms = {
            dk for dk, kws in DOMAIN_SIGNATURES.items()
            if sum(1 for kw in kws if kw.lower() in low_prop) >= 2
        }
        prob_doms = set(problem_profile.get("detectedDomains", []))
        domain_conflict = bool(prob_doms and sub_doms and not (prob_doms & sub_doms))

        spec_overlap_ratio = len(sol_spec_overlap) / max(1, min(len(prob_spec_concepts), 14))
        title_ratio = max(
            len(title_spec_overlap) / max(1, len(title_spec)),
            len(title_overlap) / max(1, len(title_concepts)) * 0.7,
        )

        # Evaluate EACH structured requirement independently with capability-vs-theory verification
        addressed_reqs: List[str] = []
        missed_reqs: List[str] = []
        req_coverage: List[Dict[str, Any]] = []
        sat_weight_sum = 0.0
        sat_earned = 0.0

        # Also check core alignment across solution/approach segments specifically
        has_concrete_sol = (
            doc_intent.get("isProposingConcreteSolution", True)
            and requirements_report["proposed_solution"]["presenceStatus"] != "Missing"
        )
        core_sol_exists = requirements_report["proposed_solution"]["presenceStatus"] != "Missing"
        arch_or_stack_exists = (
            requirements_report["technical_approach"]["presenceStatus"] != "Missing"
            or requirements_report["technology_stack"]["presenceStatus"] == "Found"
        )

        def _extract_component_and_approach(seg: Optional[Dict[str, Any]], sr_spec: set) -> Tuple[str, str]:
            if not seg:
                return "", ""
            heading = str(seg.get("heading") or "").strip()
            body = _strip_heading_prefix(str(seg.get("body") or seg.get("full") or "")).strip()
            sentences = [s.strip() for s in re.split(r"(?<=[.!?])\s+|\n+", body) if s.strip()]
            best_sent = body[:200]
            if sentences:
                best_sent = max(
                    sentences,
                    key=lambda s: (len(sr_spec & _specific_concept_set(s)), len(s) >= 25),
                )[:200]
            comp_label = heading if heading and not _is_line_pure_heading(heading) else (best_sent[:90] if best_sent else "")
            if heading and len(heading.split(":", 1)) == 2 and heading.split(":", 1)[1].strip():
                comp_label = heading.split(":", 1)[1].strip()
            return comp_label[:120], best_sent

        deferral_pattern = re.compile(
            r"\b(?:future work|out of scope|not implemented|planned for (?:phase|later|future)|will add later|deferred)\b",
            re.I,
        )
        tech_list_only_count = 0
        unsupported_mapping_claims: List[str] = []

        for sr in problem_profile.get("structuredRequirements", []):
            sr_weight = 1.5 if sr["mandatory"] else 0.85
            sat_weight_sum += sr_weight
            sr_spec = sr["specificConcepts"]
            sr_all = sr["allConcepts"]
            sr_verbs = set(sr["actionVerbs"])

            # Find best matching segment in proposal_segments vs academic segments
            best_prop_score = 0.0
            best_seg: Optional[Dict[str, Any]] = None
            best_is_tech_only = False
            best_is_deferred = False
            best_has_impl = False
            best_prop_slides: List[int] = []
            for seg in proposal_segments:
                seg_full = seg.get("full", "")
                seg_spec = _specific_concept_set(seg_full)
                seg_all = _concept_set(seg_full)
                spec_hits = len(sr_spec & seg_spec)
                all_hits = len(sr_all & seg_all)
                has_impl_action = bool(
                    set(re.findall(r"[a-z]+", seg_full.lower())) & (IMPLEMENTATION_VERBS | sr_verbs)
                )
                seg_is_tech_list = bool(
                    seg.get("headingHint") == "technology_stack"
                    and _is_keyword_stuffed_text(seg.get("body") or seg_full)
                    and not has_impl_action
                )
                seg_is_deferred = bool(deferral_pattern.search(seg_full))
                seg_cov = spec_hits / max(1, min(len(sr_spec), 6))
                if not sr_spec:
                    seg_cov = all_hits / max(1, min(len(sr_all), 6))
                if spec_hits >= 1 and (all_hits >= 2 or len(sr_all) <= 2):
                    val = seg_cov + (0.2 if has_impl_action else 0.0)
                    if seg_is_tech_list:
                        val = min(val, 0.24)
                    if val > 0.20:
                        best_prop_slides.append(seg["slideNumber"])
                    if val > best_prop_score:
                        best_prop_score = val
                        best_seg = seg
                        best_is_tech_only = seg_is_tech_list
                        best_is_deferred = seg_is_deferred
                        best_has_impl = has_impl_action

            best_prop_slides = sorted(set(best_prop_slides))
            acad_only_hits = [
                seg["slideNumber"]
                for seg in segments
                if seg.get("intent", {}).get("label") in ("academic_theory", "keyword_stuffing")
                and len(sr_all & _concept_set(seg.get("full", ""))) >= 2
            ]
            sol_comp, impl_approach = _extract_component_and_approach(best_seg, sr_spec)
            seg_conf = 0.0
            if best_seg is not None:
                base_c = float(best_seg.get("ocrConfidence") if best_seg.get("ocrUsed") and isinstance(best_seg.get("ocrConfidence"), (int, float)) else best_seg.get("extractionConfidence", 0.85))
                seg_conf = min(0.96, max(0.3, 0.45 * min(1.0, best_prop_score) + 0.35 * base_c + (0.15 if best_has_impl else 0.0)))

            if not doc_intent.get("isProposingConcreteSolution", True):
                if acad_only_hits or len(sr_all & sub_all_concepts) >= 2:
                    st = "UNSUPPORTED_CLAIM" if doc_intent["documentGenre"] == "keyword_collection" else "GENERIC_THEORY_ONLY"
                    map_st = "weak"
                    expl = (
                        "Keywords appear without a proposed implementation or architecture."
                        if st == "UNSUPPORTED_CLAIM"
                        else "Discusses related concepts academically without proposing a solution capability."
                    )
                    unsupported_mapping_claims.append(f"{sr['requirementId']}: {expl}")
                else:
                    st = "NOT_ADDRESSED"
                    map_st = "none"
                    expl = "Not addressed in submission."
                miss_msg = sr["expectedEvidence"]
                sol_comp, impl_approach = "", ""
                seg_conf = 0.78
            elif best_is_deferred and best_prop_score < 0.65:
                st = "NOT_ADDRESSED"
                map_st = "none"
                expl = f"Marked as deferred / future work rather than an active proposal capability ({impl_approach[:120]})."
                miss_msg = sr["expectedEvidence"]
                missed_reqs.append(f"Deferred / unimplemented: {sr['description'][:100]}")
                unsupported_mapping_claims.append(f"{sr['requirementId']}: deferred to future work.")
            elif best_is_tech_only and best_prop_score < 0.30:
                st = "UNSUPPORTED_CLAIM"
                map_st = "weak"
                tech_list_only_count += 1
                expl = f"Mentions technology names on Slide {', '.join(map(str, best_prop_slides[:2]))} without explaining a solution workflow addressing this requirement."
                miss_msg = sr["expectedEvidence"]
                missed_reqs.append(sr["description"][:120])
                unsupported_mapping_claims.append(f"{sr['requirementId']}: bare technology mention without solution mechanism.")
                seg_conf = min(seg_conf, 0.55)
            elif best_prop_score >= 0.55 and len(sr_spec & sol_spec_concepts) >= max(1, min(2, len(sr_spec))):
                st = "FULLY_ADDRESSED"
                map_st = "strong"
                expl = (
                    f"Slide {', '.join(map(str, best_prop_slides[:3]))} ({sol_comp or 'Proposed System'}): "
                    f"{impl_approach or 'Supported with concrete implementation details.'}"
                )
                sat_earned += sr_weight * 1.0
                if sr["category"] in ("objective", "functional_requirement", "core_problem"):
                    addressed_reqs.append(sr["description"][:120])
                miss_msg = ""
            elif best_prop_score >= 0.25 and best_prop_slides:
                st = "PARTIALLY_ADDRESSED"
                map_st = "partial" if best_prop_score >= 0.34 else "weak"
                expl = (
                    f"Partially mapped on Slide {', '.join(map(str, best_prop_slides[:3]))} ({sol_comp or 'Partial module'}): "
                    f"{impl_approach[:150] or 'Referenced without full constraint or workflow specification.'}"
                )
                sat_earned += sr_weight * (0.45 if map_st == "partial" else 0.25)
                if sr["category"] in ("objective", "functional_requirement"):
                    missed_reqs.append(f"Partially addressed: {sr['description'][:100]}")
                miss_msg = sr["expectedEvidence"]
            elif acad_only_hits:
                st = "UNSUPPORTED_CLAIM" if _is_keyword_stuffed_text(full_text) else "GENERIC_THEORY_ONLY"
                map_st = "weak"
                expl = f"Terms appear only inside educational/generic content (Slide {', '.join(map(str, sorted(set(acad_only_hits))[:2]))}) rather than a proposed system."
                miss_msg = sr["expectedEvidence"]
                missed_reqs.append(sr["description"][:120])
                unsupported_mapping_claims.append(f"{sr['requirementId']}: generic/keyword-only mention.")
                sol_comp, impl_approach = "", ""
                seg_conf = 0.72
            elif failed_pages:
                st = "UNABLE_TO_VERIFY"
                map_st = "unable_to_determine"
                sat_weight_sum = max(0.0, sat_weight_sum - sr_weight)
                expl = f"Unable to determine from extracted slides; slide/page(s) {', '.join(map(str, failed_pages))} failed extraction/OCR (not penalized)."
                miss_msg = expl
                sol_comp, impl_approach = "", ""
                seg_conf = 0.0
            else:
                st = "NOT_ADDRESSED"
                map_st = "none"
                expl = "No verifiable proposal evidence addresses this requirement."
                miss_msg = sr["expectedEvidence"]
                if sr["category"] in ("objective", "functional_requirement", "technical_constraint", "core_problem"):
                    missed_reqs.append(sr["description"][:120])
                sol_comp, impl_approach = "", ""
                seg_conf = 0.85

            req_coverage.append({
                "requirementId": sr["requirementId"],
                "requirement": sr["description"],
                "description": sr["description"],
                "category": sr["category"],
                "mandatory": sr["mandatory"],
                "priority": sr["priority"],
                "expectedEvidence": sr["expectedEvidence"],
                "solutionComponent": sol_comp,
                "implementationApproach": impl_approach,
                "mappingStatus": map_st,
                "status": st,
                "evidenceSlides": best_prop_slides[:4] if st in ("FULLY_ADDRESSED", "PARTIALLY_ADDRESSED") else [],
                "supportingSlides": best_prop_slides[:4] if st in ("FULLY_ADDRESSED", "PARTIALLY_ADDRESSED") else [],
                "explanation": expl,
                "confidence": round(seg_conf, 3),
                "missingEvidence": [miss_msg] if miss_msg else [],
            })

        req_satisfaction = round(sat_earned / sat_weight_sum, 3) if sat_weight_sum > 0 else 0.0

        # Check critical constraints acknowledgment across non-academic slides
        missed_constraints = []
        if problem_profile.get("constraints"):
            cc_spec = _specific_concept_set(problem_profile["constraints"]) or problem_profile.get("constraintConcepts", set())
            cc_all = problem_profile.get("constraintConcepts", set())
            hit_spec = len(cc_spec & sol_spec_concepts)
            hit_all = len(cc_all & sol_concepts)
            if (cc_spec and hit_spec == 0) or (cc_all and hit_all < max(1, len(cc_all) // 3)):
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
                    f"Slide {', '.join(map(str, r['slideReferences']))} ({r['label']}): matches assigned problem concepts."
                )

        # True Solution Relevance combines: proposal intent + specific concept alignment + requirement satisfaction
        raw_sol_rel = (
            0.40 * min(1.0, spec_overlap_ratio * 1.45)
            + 0.35 * req_satisfaction
            + 0.25 * min(1.0, title_ratio * 1.2)
        )
        if not doc_intent.get("isProposingConcreteSolution", True):
            raw_sol_rel = min(raw_sol_rel, 0.14 if doc_intent["documentGenre"] == "academic_course_material" else 0.18)
        elif not core_sol_exists:
            raw_sol_rel = min(raw_sol_rel, 0.26)
        elif doc_intent.get("keywordStuffingScore", 0.0) >= 0.55 and not arch_or_stack_exists:
            raw_sol_rel = min(raw_sol_rel, 0.22)
        if domain_conflict:
            raw_sol_rel = min(raw_sol_rel, 0.18)
        solution_relevance = round(max(0.0, min(1.0, raw_sol_rel)), 3)

        if not doc_intent.get("isProposingConcreteSolution", True) and topic_similarity >= 0.12:
            rel_category = "broadly_related_no_solution"
            overall_relevance = "unrelated"
            unrelated_detected = True
        elif domain_conflict or (solution_relevance < 0.20 and spec_overlap_ratio < 0.12):
            rel_category = "completely_unrelated"
            overall_relevance = "unrelated"
            unrelated_detected = True
        elif solution_relevance < 0.30 or (not core_sol_exists and req_satisfaction < 0.20):
            rel_category = "broadly_related_no_solution" if topic_similarity >= 0.20 else "mostly_unrelated"
            overall_relevance = "unrelated"
            unrelated_detected = True
        elif solution_relevance >= 0.58 and not domain_conflict and not missed_constraints and len(unrelated_sections) <= 1 and (req_satisfaction >= 0.40 or spec_overlap_ratio >= 0.32):
            rel_category = "directly_relevant"
            overall_relevance = "aligned"
            unrelated_detected = False
        else:
            rel_category = "partially_relevant"
            overall_relevance = "partially_relevant"
            unrelated_detected = False

        misunderstood_detected = bool(
            not unrelated_detected and (missed_constraints or (len(missed_reqs) > len(addressed_reqs) and len(missed_reqs) >= 2))
        )

        strengths = []
        gaps = []
        if sol_spec_overlap and not unrelated_detected:
            strengths.append(
                f"Covers core domain concepts from '{problem_profile['title']}': {', '.join(sorted(list(sol_spec_overlap))[:6])}."
            )
        if addressed_reqs:
            strengths.append(f"Demonstrates {len(addressed_reqs)} problem objective/functional requirement(s) in proposal.")
        if doc_intent["documentGenre"] == "academic_course_material":
            gaps.append(
                f"Uploaded presentation appears to be academic/course material rather than a concrete project proposal solving '{problem_profile['title']}'."
            )
        elif doc_intent["documentGenre"] == "keyword_collection":
            gaps.append(
                f"Presentation relies on unelaborated keyword/topic mentions without explaining an actual solution or architecture for '{problem_profile['title']}'."
            )
        elif unrelated_detected:
            gaps.append(
                f"Proposed solution does not match the team's assigned problem ('{problem_profile['title']}'). "
                + (
                    f"Deck targets {', '.join(sorted(sub_doms))} instead of {', '.join(sorted(prob_doms))}."
                    if domain_conflict
                    else "Negligible solution-level overlap with assigned problem requirements."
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
            "relevanceCategory": rel_category,
            "documentGenre": doc_intent["documentGenre"],
            "isProposingConcreteSolution": doc_intent["isProposingConcreteSolution"],
            "documentIntentSignals": doc_intent,
            "topicSimilarity": topic_similarity,
            "solutionRelevance": solution_relevance,
            "requirementSatisfaction": req_satisfaction,
            "relevanceScore": solution_relevance,
            "unrelatedProposalDetected": unrelated_detected,
            "misunderstoodProblemDetected": misunderstood_detected,
            "addressedRequirements": addressed_reqs,
            "missedRequirements": missed_reqs[:6],
            "requirementCoverage": req_coverage,
            "misalignedSections": misaligned_sections,
            "unrelatedSections": unrelated_sections,
            "alignmentStrengths": strengths,
            "alignmentGaps": list(dict.fromkeys(gaps)),
            "supportingEvidence": supporting_ev,
            "unsupportedClaims": list(dict.fromkeys(unsupported_mapping_claims)),
        }

    def _evaluate_cross_consistency(
        self,
        requirements_report: Dict[str, Any],
        segments: List[Dict[str, Any]],
        full_text: str,
        problem_alignment: Dict[str, Any],
        failed_pages: Optional[List[int]] = None,
    ) -> Dict[str, Any]:
        contradictions: List[Dict[str, Any]] = []
        unsupported_claims: List[str] = list(problem_alignment.get("unsupportedClaims") or [])
        pair_checks: List[Dict[str, Any]] = []

        prob_txt = requirements_report["problem_statement"]["extractedExplanation"].lower()
        sol_txt = requirements_report["proposed_solution"]["extractedExplanation"].lower()
        tech_txt = requirements_report["technical_approach"]["extractedExplanation"].lower()
        stack_txt = requirements_report["technology_stack"]["extractedExplanation"].lower()
        innov_txt = requirements_report["innovation_uniqueness"]["extractedExplanation"].lower()

        # Flag buzzword/hype claims lacking supporting architecture or concrete explanation
        for req_k in ("innovation_uniqueness", "technical_approach", "expected_outcome"):
            req_obj = requirements_report.get(req_k) or {}
            if req_obj.get("qualityChecks", {}).get("correctness", {}).get("status") in ("minor_gaps", "flawed"):
                detail = str(req_obj.get("qualityChecks", {}).get("correctness", {}).get("detail") or "")
                if detail:
                    unsupported_claims.append(f"{req_obj.get('label', req_k)}: {detail}")
        if not sol_txt and (stack_txt or re.search(r"\b(?:ai|blockchain|iot|web3|quantum)\b", full_text, re.I)):
            unsupported_claims.append("Technologies/buzzwords referenced without a concrete proposed solution workflow.")

        prob_slides = requirements_report["problem_statement"]["slideReferences"]
        sol_slides = requirements_report["proposed_solution"]["slideReferences"]
        tech_slides = requirements_report["technical_approach"]["slideReferences"]
        stack_slides = requirements_report["technology_stack"]["slideReferences"]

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

        no_db_claim = bool(re.search(r"\b(?:no database|zero data stored|stateless with no storage)\b", full_text, re.I))
        history_claim = bool(re.search(r"\b(?:patient history|user dashboard history|audit log|longitudinal analytics|saved records|conversation history|ticket history)\b", full_text, re.I))
        if no_db_claim and history_claim:
            contradictions.append({
                "pair": "solution_vs_technical_approach",
                "severity": "medium",
                "slideA": sol_slides[0] if sol_slides else 1,
                "slideB": tech_slides[0] if tech_slides else 1,
                "explanation": "Promises persistent history/audit logs while claiming zero persistent database/storage.",
                "affectedRequirements": ["proposed_solution", "technical_approach"],
            })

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
            unverified_side = (
                requirements_report[rk_a]["presenceStatus"] == "Not Assessed"
                or requirements_report[rk_b]["presenceStatus"] == "Not Assessed"
            )
            missing_side = (
                requirements_report[rk_a]["presenceStatus"] == "Missing"
                or requirements_report[rk_b]["presenceStatus"] == "Missing"
            )
            if pair_contrs:
                status = "contradictory"
                detail = pair_contrs[0]["explanation"]
            elif p_key == "problem_vs_solution" and problem_alignment["unrelatedProposalDetected"]:
                status = "misaligned"
                detail = "Proposed solution is absent or addresses an unrelated topic rather than the assigned problem."
            elif unverified_side:
                status = "not_assessed"
                detail = f"Cannot verify pair completely while slide/page(s) {', '.join(map(str, failed_pages or []))} failed extraction/OCR."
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
            "overallConsistency": "contradictory" if contradictions else ("incomplete" if any(p["status"] in ("incomplete", "misaligned") for p in pair_checks) else "consistent"),
            "contradictionCount": len(contradictions),
            "pairChecks": pair_checks,
            "contradictions": contradictions,
            "unsupportedClaims": list(dict.fromkeys(unsupported_claims)),
        }

    def _evaluate_technical_feasibility(
        self,
        requirements_report: Dict[str, Any],
        segments: List[Dict[str, Any]],
        full_text: str,
        cross_consistency: Dict[str, Any],
        problem_alignment: Optional[Dict[str, Any]] = None,
        doc_intent: Optional[Dict[str, Any]] = None,
        failed_pages: Optional[List[int]] = None,
    ) -> Dict[str, Any]:
        tech_req = requirements_report["technical_approach"]
        stack_req = requirements_report["technology_stack"]
        tech_txt = tech_req["extractedExplanation"].lower()
        stack_txt = stack_req["extractedExplanation"].lower()
        non_acad_text = "\n".join(
            seg.get("full", "") for seg in segments
            if seg.get("intent", {}).get("label") not in ("academic_theory", "keyword_stuffing")
        ).lower()
        combined = f"{tech_txt}\n{stack_txt}\n{non_acad_text}"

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
        has_scalability = any(w in combined for w in ["cache", "redis", "queue", "async", "scale", "batch", "index", "pagination", "websocket"])

        doc_genre = (doc_intent or {}).get("documentGenre", "project_proposal")
        is_unrelated = bool((problem_alignment or {}).get("unrelatedProposalDetected"))

        if impossibilities or len(high_severity_contrs) >= 2:
            verdict = "Technically infeasible"
            feasibility_score = 0.2
        elif doc_genre in ("academic_course_material", "keyword_collection") or not (doc_intent or {}).get("isProposingConcreteSolution", True):
            verdict = "Not sufficiently justified"
            feasibility_score = 0.14
            risks.append("Presentation contains general concepts or unelaborated technology mentions without an implementation architecture for a concrete system.")
        elif is_unrelated:
            verdict = "Not aligned with assigned problem"
            feasibility_score = 0.24
            risks.append("Technical architecture does not implement the requirements or constraints of the assigned problem statement.")
        elif high_severity_contrs:
            verdict = "Partially feasible"
            feasibility_score = 0.42
        elif not has_partial_arch and not detected_techs:
            verdict = "Not sufficiently justified"
            feasibility_score = 0.22
            risks.append("Missing both system architecture description and concrete technology stack.")
        elif tech_req["presenceStatus"] == "Missing" or stack_req["presenceStatus"] == "Missing":
            verdict = "Partially feasible"
            feasibility_score = 0.48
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
            feasibility_score = 0.66
            if stack_req["missingInformation"]:
                risks.extend(stack_req["missingInformation"][:2])

        return {
            "verdict": verdict,
            "feasibilityScore": round(feasibility_score, 3),
            "architectureClarity": tech_req["completeness"],
            "technologyCompatibility": "contradictory" if high_severity_contrs else ("verified" if has_stack_rationale and not is_unrelated else "unjustified_or_partial"),
            "detectedTechnologies": detected_techs[:20],
            "securityPrivacyConsidered": has_security_or_data,
            "scalabilityConsidered": has_scalability,
            "majorRisks": list(dict.fromkeys(risks)),
        }

    def _build_evidence_breakdown(
        self,
        requirements_report: Dict[str, Any],
        problem_alignment: Dict[str, Any],
        cross_consistency: Dict[str, Any],
    ) -> Dict[str, List[str]]:
        demonstrated: List[str] = []
        mentioned_without_expl: List[str] = []
        missing: List[str] = []
        unrelated: List[str] = []
        unverified: List[str] = []

        for rk, req in requirements_report.items():
            label = req["label"]
            if req["presenceStatus"] == "Not Assessed":
                unverified.append(f"{label}: {req['initialObservations']}")
            elif req["presenceStatus"] == "Missing":
                missing.append(f"{label}: no concrete project section found.")
            elif req["completeness"] in ("insufficient", "partial") or req["missingInformation"]:
                mentioned_without_expl.append(f"{label}: {req['initialObservations']}")
            elif req["qualityChecks"]["relevance"]["status"] == "unrelated":
                unrelated.append(f"{label}: {req['qualityChecks']['relevance']['detail']}")
            else:
                slides = ", ".join(map(str, req["slideReferences"]))
                demonstrated.append(f"{label} (Slides {slides or '?'}): {req['extractedExplanation'][:120]}")

        for cov in problem_alignment.get("requirementCoverage", []):
            st = cov.get("status")
            desc = cov.get("description", "")[:100]
            if st == "FULLY_ADDRESSED":
                demonstrated.append(f"{cov['requirementId']}: {desc}")
            elif st == "PARTIALLY_ADDRESSED":
                mentioned_without_expl.append(f"{cov['requirementId']} (Partial): {desc}")
            elif st == "GENERIC_THEORY_ONLY":
                unrelated.append(f"{cov['requirementId']} (Academic/Generic Theory Only): {desc}")
            elif st == "UNSUPPORTED_CLAIM":
                unverified.append(f"{cov['requirementId']} (Keyword/Unsupported Claim): {desc}")
            elif st == "UNABLE_TO_VERIFY":
                unverified.append(f"{cov['requirementId']} (Extraction/OCR Incomplete): {desc}")
            elif st == "NOT_ADDRESSED":
                missing.append(f"{cov['requirementId']}: {desc}")

        for contr in cross_consistency.get("contradictions", []):
            unverified.append(f"Contradiction (Slide {contr['slideA']} vs {contr['slideB']}): {contr['explanation']}")

        return {
            "demonstrated": list(dict.fromkeys(demonstrated))[:12],
            "mentionedWithoutExplanation": list(dict.fromkeys(mentioned_without_expl))[:12],
            "missing": list(dict.fromkeys(missing))[:12],
            "unrelated": list(dict.fromkeys(unrelated))[:12],
            "unverified": list(dict.fromkeys(unverified))[:12],
        }


requirement_semantic_analyzer = RequirementSemanticAnalyzer()
