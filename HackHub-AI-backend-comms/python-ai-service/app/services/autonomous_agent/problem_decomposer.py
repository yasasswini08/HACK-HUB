import re
from typing import List, Dict, Any, Optional
from app.schemas.autonomous_eval import RequirementMatrixEntry, RequirementVerificationStatus
from app.schemas.problem import ExtractedRequirement, RequirementCategory
from app.services.llm_provider import llm_provider

class ProblemDecomposer:
    """
    Decomposes hackathon problem statements into atomic, testable requirements.
    Each requirement has a category, importance, expected inputs/outputs,
    and verification methods.
    """

    async def decompose_problem(
        self,
        title: str,
        problem_text: str,
        domain: Optional[str] = None
    ) -> List[Dict[str, Any]]:
        # 1. Try LLM structured decomposition if configured
        if llm_provider.gemini_key or llm_provider.openai_key or llm_provider.groq_key:
            system_prompt = (
                "You are an expert Software Verification Architect. Decompose the following problem statement "
                "into 4 to 6 atomic, testable engineering requirements.\n"
                "Return JSON with key 'requirements', each item with:\n"
                "- id: short slug (e.g. req-1-detection)\n"
                "- category: core_functional | algorithm | model_functionality | accuracy | data_handling | integration | security | ui\n"
                "- description: exact testable requirement\n"
                "- isMandatory: boolean\n"
                "- expectedInputs: description of expected inputs\n"
                "- expectedOutputs: description of expected outputs\n"
                "- verificationMethod: STATIC_ANALYSIS | TEST_EXECUTION | RUNTIME_ASSERTION | METRIC_CALCULATION\n"
                "- evidenceExpected: what code/artifact constitutes proof"
            )
            user_prompt = f"Problem Title: {title}\nDescription: {problem_text}"
            llm_res = await llm_provider.generate_completion(system_prompt, user_prompt, json_mode=True)
            if llm_res and "requirements" in llm_res and isinstance(llm_res["requirements"], list) and len(llm_res["requirements"]) >= 3:
                return llm_res["requirements"]

        # 2. Deterministic Contextual Decomposition Engine
        text_lower = (f"{title} {problem_text} {domain or ''}").lower()
        requirements = []

        # SIH Problem Statement 26143 / Satellite & AIS / Oceanographic specialized pattern
        if any(k in text_lower for k in ["satellite", "oil spill", "ais", "drift", "vessel"]):
            requirements = [
                {
                    "id": "req-1-satellite-detection",
                    "category": "model_functionality",
                    "description": "Satellite imagery pipeline to detect and characterize oil spills or anomalies with geometric polygon/mask output.",
                    "isMandatory": True,
                    "expectedInputs": "SAR or optical satellite imagery rasters/tiles or coordinate bounding boxes",
                    "expectedOutputs": "Segmented spill masks, polygon coordinates, area/perimeter estimates",
                    "verificationMethod": "STATIC_ANALYSIS",
                    "evidenceExpected": "Image processing pipeline, CNN/U-Net inference or thresholding scripts in source code",
                },
                {
                    "id": "req-2-drift-model",
                    "category": "algorithm",
                    "description": "Trajectory backward/forward drift reconstruction using ocean current or wind forcing vectors.",
                    "isMandatory": True,
                    "expectedInputs": "Spill origin timestamp, coordinates, oceanographic/meteorological velocity vectors",
                    "expectedOutputs": "Estimated historical spill origin point or future dispersion path",
                    "verificationMethod": "RUNTIME_ASSERTION",
                    "evidenceExpected": "Drift physics/mathematical calculations or numerical integration functions",
                },
                {
                    "id": "req-3-ais-correlation",
                    "category": "algorithm",
                    "description": "Spatiotemporal correlation of historical AIS vessel tracks within the spill origin window.",
                    "isMandatory": True,
                    "expectedInputs": "AIS positional messages (MMSI, lat, lon, timestamp, speed, heading)",
                    "expectedOutputs": "Ranked suspect vessels based on proximity, trajectory, and temporal overlap",
                    "verificationMethod": "TEST_EXECUTION",
                    "evidenceExpected": "Spatio-temporal filtering, distance calculation (Haversine/geodesic), ranking heuristic",
                },
                {
                    "id": "req-4-data-integration",
                    "category": "integration",
                    "description": "End-to-end integration joining detection outputs, drift calculations, and AIS correlation into accessible API/backend.",
                    "isMandatory": False,
                    "expectedInputs": "API query with coordinates/date",
                    "expectedOutputs": "Structured JSON payload with spill summary and attributed vessel list",
                    "verificationMethod": "STATIC_ANALYSIS",
                    "evidenceExpected": "Backend router/controller linking pipeline stages to frontend endpoints",
                },
                {
                    "id": "req-5-visual-interface",
                    "category": "ui",
                    "description": "Interactive map or dashboard visualizing satellite detections, vessel trajectories, and attribution evidence.",
                    "isMandatory": False,
                    "expectedInputs": "Attribution results from backend",
                    "expectedOutputs": "Map layer with spill overlays, vessel markers, and evidence details",
                    "verificationMethod": "STATIC_ANALYSIS",
                    "evidenceExpected": "Map components (Leaflet, Mapbox, Deck.gl, Cesium) or interactive UI tables",
                }
            ]
        # Clinical Telemetry & Vitals Monitoring Dashboard (Frontend / Web Application)
        elif any(k in text_lower for k in ["vitals", "telemetry", "biometric"]) or (
            any(k in text_lower for k in ["dashboard", "frontend", "web application"]) and
            any(k in text_lower for k in ["patient", "clinical", "clinician", "biomarker"])
        ):
            requirements = [
                {
                    "id": "req-1-telemetry-monitoring",
                    "category": "core_functional",
                    "description": "Patient biometric telemetry and vitals monitoring interface with real-time data visualization.",
                    "isMandatory": True,
                    "expectedInputs": "Patient vital telemetry records (heart rate, blood pressure, oxygen)",
                    "expectedOutputs": "Real-time vitals display, telemetry cards, and status indicators",
                    "verificationMethod": "STATIC_ANALYSIS",
                    "evidenceExpected": "Vitals cards, telemetry components, or real-time patient chart modules",
                },
                {
                    "id": "req-2-alert-management",
                    "category": "core_functional",
                    "description": "Clinical alert trigger system and alert controls for abnormal vitals.",
                    "isMandatory": True,
                    "expectedInputs": "Abnormal vital signs thresholds",
                    "expectedOutputs": "Alert banners, priority notifications, or triage indicators",
                    "verificationMethod": "STATIC_ANALYSIS",
                    "evidenceExpected": "Alert components, threshold listeners, or alert filtering controls",
                },
                {
                    "id": "req-3-patient-search-history",
                    "category": "core_functional",
                    "description": "Patient search, filtering, and medical telemetry history tracking.",
                    "isMandatory": True,
                    "expectedInputs": "Patient search queries, filter criteria",
                    "expectedOutputs": "Filtered patient lists and historical vitals telemetry records",
                    "verificationMethod": "STATIC_ANALYSIS",
                    "evidenceExpected": "Patient search inputs, filter controls, and medical record tables",
                },
                {
                    "id": "req-4-accessible-ui",
                    "category": "ui",
                    "description": "Accessible, responsive clinician user interface with ARIA attributes and intuitive controls.",
                    "isMandatory": False,
                    "expectedInputs": "User interaction across viewports",
                    "expectedOutputs": "Accessible DOM with semantic HTML, role attributes, and responsive layout",
                    "verificationMethod": "STATIC_ANALYSIS",
                    "evidenceExpected": "Accessible semantic components with ARIA labels and clean responsive layouts",
                }
            ]
        elif any(k in text_lower for k in ["cancer", "health", "medic", "patient", "disease", "scan", "clinical"]):
            requirements = [
                {
                    "id": "req-1-data-preprocessing",
                    "category": "data_handling",
                    "description": "Medical data ingestion, normalization, and clinical biomarker feature preprocessing.",
                    "isMandatory": True,
                    "expectedInputs": "Patient records, clinical biomarkers, or imaging files",
                    "expectedOutputs": "Cleaned, standardized tensors or feature matrices",
                    "verificationMethod": "STATIC_ANALYSIS",
                    "evidenceExpected": "Data cleansing pipelines, scaling functions, or biomarker array modules",
                },
                {
                    "id": "req-2-diagnostic-inference",
                    "category": "model_functionality",
                    "description": "Diagnostic or risk prediction model generating validated clinical classification or risk scores.",
                    "isMandatory": True,
                    "expectedInputs": "Patient feature vector or image tensor",
                    "expectedOutputs": "Probability distributions, risk categories, or diagnostic labels",
                    "verificationMethod": "TEST_EXECUTION",
                    "evidenceExpected": "Model loading, inference functions, or risk scoring equations",
                },
                {
                    "id": "req-3-independent-validation",
                    "category": "accuracy",
                    "description": "Reproducible benchmark evaluation metrics (Sensitivity, Specificity, AUC-ROC, F1-Score).",
                    "isMandatory": any(m in text_lower for m in ["benchmark", "metric", "sensitivity", "auc", "roc", "evaluation metrics"]),
                    "expectedInputs": "Held-out test dataset with true diagnostic labels",
                    "expectedOutputs": "Calculated confusion matrix, sensitivity, precision, and F1 metrics",
                    "verificationMethod": "METRIC_CALCULATION",
                    "evidenceExpected": "Validation scripts with sklearn/numpy metric functions and confusion matrix generation",
                },
                {
                    "id": "req-4-clinical-explanation",
                    "category": "core_functional",
                    "description": "Explainability layer (SHAP, feature importances, or visual heatmaps) justifying model conclusions.",
                    "isMandatory": False,
                    "expectedInputs": "Patient inference prediction",
                    "expectedOutputs": "Key contributing biomarkers or image attention regions",
                    "verificationMethod": "STATIC_ANALYSIS",
                    "evidenceExpected": "Feature weight explanations, attention maps, or biomarker contribution lists",
                }
            ]
        elif any(k in text_lower for k in ["checkout", "order tracking", "cart", "catalog", "ecommerce", "e-commerce"]):
            requirements = [
                {
                    "id": "req-1-product-catalog",
                    "category": "core_functional",
                    "description": "Product catalog browsing, item view, and selection.",
                    "isMandatory": True,
                    "expectedInputs": "Product listings, catalog data",
                    "expectedOutputs": "Catalog display, product cards, category navigation",
                    "verificationMethod": "STATIC_ANALYSIS",
                    "evidenceExpected": "Catalog views, product cards, item lists",
                },
                {
                    "id": "req-2-checkout-flows",
                    "category": "core_functional",
                    "description": "Multi-step checkout flows and payment entry.",
                    "isMandatory": True,
                    "expectedInputs": "Cart contents, user shipping/payment input",
                    "expectedOutputs": "Validated checkout state, payment submission",
                    "verificationMethod": "STATIC_ANALYSIS",
                    "evidenceExpected": "Checkout forms, payment entry components, order submission",
                },
                {
                    "id": "req-3-order-tracking",
                    "category": "core_functional",
                    "description": "Order tracking, status communication, and confirmation.",
                    "isMandatory": False,
                    "expectedInputs": "Order ID, tracking details",
                    "expectedOutputs": "Order status display, timeline tracking",
                    "verificationMethod": "STATIC_ANALYSIS",
                    "evidenceExpected": "Order confirmation screens, status indicators, tracking views",
                },
                {
                    "id": "req-4-responsive-ui",
                    "category": "ui",
                    "description": "Intuitive, responsive user interface communicating status and results.",
                    "isMandatory": False,
                    "expectedInputs": "User interaction across viewports",
                    "expectedOutputs": "Responsive layouts and clear visual status",
                    "verificationMethod": "STATIC_ANALYSIS",
                    "evidenceExpected": "Styled components, responsive styling, layout containers",
                }
            ]
        elif any(k in text_lower for k in ["fintech", "payment", "fraud", "transaction", "bank", "credit"]):
            requirements = [
                {
                    "id": "req-1-transaction-pipeline",
                    "category": "data_handling",
                    "description": "Secure transaction ingestion schema with balance validation and idempotency handling.",
                    "isMandatory": True,
                    "expectedInputs": "Transaction event (sender, receiver, amount, currency, timestamp)",
                    "expectedOutputs": "Validated transaction record and updated balances",
                    "verificationMethod": "TEST_EXECUTION",
                    "evidenceExpected": "Transaction processing services, ACID/idempotency keys, atomic ledger code",
                },
                {
                    "id": "req-2-anomaly-detection",
                    "category": "algorithm",
                    "description": "Fraud anomaly scoring or rule engine detecting high-risk transaction patterns.",
                    "isMandatory": True,
                    "expectedInputs": "Transaction metadata and historical user behavior profile",
                    "expectedOutputs": "Risk score (0-100) or decision (ALLOW, HOLD, BLOCK)",
                    "verificationMethod": "STATIC_ANALYSIS",
                    "evidenceExpected": "Risk scoring algorithms, anomaly detection models, or velocity limit rules",
                },
                {
                    "id": "req-3-security-compliance",
                    "category": "security",
                    "description": "Data encryption, cryptographic signature verification, tamper-proof audit trails, and secure authentication tokens.",
                    "isMandatory": True,
                    "expectedInputs": "User credentials or API requests",
                    "expectedOutputs": "Signed JWT or HMAC token with verified cryptographic signature",
                    "verificationMethod": "STATIC_ANALYSIS",
                    "evidenceExpected": "HMAC signature verification, bcrypt/argon2 hashing, encryption utilities",
                }
            ]
        else:
            # General Full-Stack & Engineering Problem
            requirements = [
                {
                    "id": "req-1-core-workflow",
                    "category": "core_functional",
                    "description": f"Executable implementation of core problem solution: {title}.",
                    "isMandatory": True,
                    "expectedInputs": "User inputs or primary dataset",
                    "expectedOutputs": "Processed domain outputs solving the problem statement",
                    "verificationMethod": "STATIC_ANALYSIS",
                    "evidenceExpected": "Business logic controllers, service modules, or workflow handlers",
                },
                {
                    "id": "req-2-technical-architecture",
                    "category": "integration",
                    "description": "Modular client/server architecture with verified API routes and data contracts.",
                    "isMandatory": True,
                    "expectedInputs": "Client HTTP API requests",
                    "expectedOutputs": "Standard JSON responses with appropriate HTTP status codes",
                    "verificationMethod": "STATIC_ANALYSIS",
                    "evidenceExpected": "REST/GraphQL route definitions and controller implementations",
                },
                {
                    "id": "req-3-test-coverage",
                    "category": "algorithm",
                    "description": "Automated unit or integration tests verifying business logic and handling edge cases.",
                    "isMandatory": False,
                    "expectedInputs": "Test fixtures and edge-case inputs",
                    "expectedOutputs": "Passing assertions and test reports",
                    "verificationMethod": "TEST_EXECUTION",
                    "evidenceExpected": "Automated test suites (pytest, unittest, jest, mocha)",
                },
                {
                    "id": "req-4-ui-ux",
                    "category": "ui",
                    "description": "Intuitive, responsive user interface communicating status, results, and user controls.",
                    "isMandatory": False,
                    "expectedInputs": "User interactions and backend state",
                    "expectedOutputs": "Responsive layout, loading indicators, and informative displays",
                    "verificationMethod": "STATIC_ANALYSIS",
                    "evidenceExpected": "Frontend components with responsive styling and interaction states",
                }
            ]

        return requirements

problem_decomposer = ProblemDecomposer()
