import re
from typing import List, Dict, Any
from app.schemas.problem import (
    ProblemAnalysisRequest,
    ProblemAnalysisResponse,
    ExtractedRequirement,
    SuggestedCriterion,
    RequirementCategory
)
from app.services.llm_provider import llm_provider

# Domain-specific requirement templates for fallback NLP extraction
DOMAIN_TEMPLATES = {
    "medical": [
        ("accuracy", "Model Accuracy & F1-Score", "Demonstrated high sensitivity and precision on clinical or benchmark dataset", RequirementCategory.ACCURACY, 25, 18, True, "Confusion matrix, F1 score reports, test evaluation scripts"),
        ("methodology", "Clinical Validation Methodology", "Rigorous train/validation/test split preventing data leakage", RequirementCategory.TECHNICAL, 20, 14, True, "Data split scripts, cross-validation metrics"),
        ("robustness", "Robustness & Edge-case Handling", "Graceful handling of noisy inputs, missing biomarkers, or out-of-distribution cases", RequirementCategory.PERFORMANCE, 20, 12, False, "Adversarial test cases, error handling code"),
        ("ethics_privacy", "Data Privacy & Ethical Compliance", "HIPAA/GDPR compliance considerations, de-identification of health data", RequirementCategory.SECURITY, 15, 10, False, "Anonymization utilities, privacy safeguards"),
        ("usability", "Clinical Usability & Explanations", "Clarity of diagnosis insights provided to physicians or health workers", RequirementCategory.FUNCTIONAL, 20, 12, False, "Explainable AI (SHAP/LIME) or intuitive visualization UI"),
    ],
    "frontend": [
        ("ui_responsiveness", "Responsive Layout & Cross-device Compatibility", "Flawless rendering across mobile, tablet, and desktop viewports", RequirementCategory.FUNCTIONAL, 25, 18, True, "CSS media queries, fluid flex/grid layouts"),
        ("animation_quality", "Interaction Design & Animation Polish", "Smooth 60fps transitions, micro-interactions, and visual feedback", RequirementCategory.INNOVATION, 20, 12, False, "CSS keyframes, motion libraries (Framer Motion/GSAP)"),
        ("accessibility", "Accessibility & WCAG Compliance", "Semantic HTML5, ARIA attributes, keyboard navigability, high contrast", RequirementCategory.CONSTRAINTS, 20, 14, True, "Lighthouse a11y score, semantic elements"),
        ("state_management", "State Management & Performance", "Efficient state updates without unnecessary re-renders or layout shifts", RequirementCategory.PERFORMANCE, 20, 14, False, "State stores, memoization hooks, bundle size optimizations"),
        ("visual_consistency", "Visual Consistency & Design System", "Cohesive color palette, typography hierarchy, and spacing tokens", RequirementCategory.TECHNICAL, 15, 10, False, "Global CSS tokens, theme variables, component library"),
    ],
    "backend": [
        ("api_correctness", "API Correctness & Specification", "Clean REST/GraphQL contracts, standard HTTP status codes, validation", RequirementCategory.TECHNICAL, 25, 18, True, "OpenAPI/Swagger specs, request schemas, route controllers"),
        ("reliability_errors", "Error Handling & Fault Tolerance", "Structured error responses, graceful exception handling, logging", RequirementCategory.FUNCTIONAL, 20, 14, True, "Global error middleware, try/catch handlers"),
        ("security", "Authentication & Security Posture", "Secure token management, input sanitization, rate-limiting, CORS", RequirementCategory.SECURITY, 20, 15, True, "Auth middleware, bcrypt hashing, JWT validation"),
        ("data_modeling", "Data Modeling & Persistence", "Efficient database schemas, relations, indexing, and transactional integrity", RequirementCategory.SCALABILITY, 20, 14, False, "Mongoose/SQL models, migration scripts, index definitions"),
        ("performance", "Latency & Throughput Optimization", "Caching, async processing, query optimization, and low latency", RequirementCategory.PERFORMANCE, 15, 10, False, "Redis/cache headers, batch queries, async workers"),
    ],
    "model": [
        ("model_architecture", "Model Architecture & Innovation", "Appropriate neural network/ML architecture choice for the problem", RequirementCategory.INNOVATION, 25, 16, True, "PyTorch/TensorFlow model definition, layer structure"),
        ("benchmark_metrics", "Validation Benchmark Performance", "Quantified performance (MSE, BLEU, AUC-ROC, Accuracy) beating baseline", RequirementCategory.ACCURACY, 25, 18, True, "Evaluation scripts, benchmark comparison logs"),
        ("data_pipeline", "Dataset Curation & Preprocessing", "Clean data loading, feature engineering, augmentation, tokenization", RequirementCategory.TECHNICAL, 20, 14, True, "Data loader pipeline, preprocessing notebooks"),
        ("inference_speed", "Inference Efficiency & Quantization", "Low memory footprint, fast inference time, model export (ONNX/TFLite)", RequirementCategory.PERFORMANCE, 15, 10, False, "Benchmark latency script, quantization code"),
        ("reproducibility", "Reproducibility & Hyperparameters", "Fixed seeds, clean requirement configs, documented training commands", RequirementCategory.CONSTRAINTS, 15, 10, False, "config.yaml, requirements.txt, training scripts"),
    ],
    "full_stack": [
        ("problem_relevance", "Problem Understanding & Relevance", "Directly addresses core needs and problem context defined in challenge", RequirementCategory.PROBLEM_RELEVANCE, 20, 14, True, "Project documentation, core user journey implementation"),
        ("functional_completeness", "Core Functional Implementation", "Working end-to-end features fulfilling primary user requirements", RequirementCategory.FUNCTIONAL, 25, 18, True, "Full-stack user workflows connecting frontend to backend"),
        ("technical_architecture", "Architecture & Code Quality", "Modular folder structure, separation of concerns, clean interfaces", RequirementCategory.TECHNICAL, 20, 14, False, "Clean client/server separation, reusable services"),
        ("user_experience", "User Interface & Usability", "Intuitive navigation, clear status feedback, responsive layout", RequirementCategory.INNOVATION, 20, 12, False, "Frontend UI components, responsive styles"),
        ("deployment_readiness", "Security & Reliability", "Input validation, secure API endpoints, robust exception handling", RequirementCategory.SECURITY, 15, 10, False, "Environment variable usage, error middleware"),
    ]
}

def detect_domain_from_text(title: str, text: str, user_domain: str = "") -> str:
    combined = (f"{title} {text} {user_domain}").lower()
    
    if any(k in combined for k in ["health", "medic", "clinic", "cancer", "patient", "doctor", "disease", "scan", "x-ray", "mri", "tumor"]):
        return "medical"
    if any(k in combined for k in ["ui", "frontend", "animation", "css", "layout", "framer", "responsive", "design system"]):
        return "frontend"
    if any(k in combined for k in ["api", "microservice", "backend", "database", "sql", "nosql", "fastapi", "express", "latency", "throughput"]):
        return "backend"
    if any(k in combined for k in ["model", "deep learning", "neural", "train", "dataset", "transformer", "llm", "classification", "regression", "inference"]):
        return "model"
    return "full_stack"

class ProblemAnalyzer:
    async def analyze_problem(self, request: ProblemAnalysisRequest) -> ProblemAnalysisResponse:
        domain = detect_domain_from_text(request.title, request.problemStatement, request.domain or "")
        
        # Check if an LLM is available for bespoke dynamic generation
        system_prompt = (
            "You are a Senior Hackathon Evaluation Architect. Analyze the following hackathon problem statement. "
            "Extract key requirements and suggest 4 to 6 measurable evaluation criteria with weights summing to 100. "
            "Return JSON matching this schema: "
            "{\n"
            "  \"extractedRequirements\": [{\"id\": \"req-1\", \"category\": \"functional|technical|accuracy|etc\", \"description\": \"...\", \"priority\": \"critical|high|medium\", \"isMandatory\": true|false, \"evidenceExpected\": \"...\"}],\n"
            "  \"suggestedCriteria\": [{\"key\": \"criterion_key\", \"name\": \"Title\", \"description\": \"...\", \"category\": \"functional|etc\", \"weight\": 20, \"maxScore\": 20, \"passingScore\": 12, \"mandatory\": true|false, \"evidenceExpected\": \"...\", \"confidence\": 0.9}],\n"
            "  \"contextSummary\": \"...\"\n"
            "}"
        )
        user_prompt = f"Title: {request.title}\nDomain: {domain}\nHackathon Type: {request.hackathonType}\nProblem: {request.problemStatement}"
        
        llm_result = await llm_provider.generate_completion(system_prompt, user_prompt, json_mode=True)
        if llm_result and "suggestedCriteria" in llm_result and len(llm_result["suggestedCriteria"]) >= 3:
            try:
                extracted = [ExtractedRequirement(**r) for r in llm_result.get("extractedRequirements", [])]
                criteria = [SuggestedCriterion(**c) for c in llm_result["suggestedCriteria"]]
                # Ensure weights sum to 100
                total_w = sum(c.weight for c in criteria)
                if total_w != 100 and criteria:
                    criteria[0].weight += (100 - total_w)
                    criteria[0].maxScore = criteria[0].weight
                return ProblemAnalysisResponse(
                    domain=domain,
                    hackathonType=request.hackathonType or "full_stack",
                    extractedRequirements=extracted,
                    suggestedCriteria=criteria,
                    contextSummary=llm_result.get("contextSummary", f"Analyzed {domain} hackathon challenge with dynamic criteria.")
                )
            except Exception:
                pass # Fall back to domain template
                
        # Robust Rule-Based Contextual Extraction
        template = DOMAIN_TEMPLATES.get(domain, DOMAIN_TEMPLATES["full_stack"])
        
        extracted_reqs: List[ExtractedRequirement] = []
        criteria_list: List[SuggestedCriterion] = []
        
        for idx, (key, name, desc, cat, weight, passing, mandatory, evidence) in enumerate(template):
            req_id = f"req-{idx+1}-{key}"
            extracted_reqs.append(
                ExtractedRequirement(
                    id=req_id,
                    category=cat,
                    description=f"Requires demonstrated capability in {name.lower()}: {desc}",
                    priority="critical" if mandatory else "high",
                    isMandatory=mandatory,
                    evidenceExpected=evidence
                )
            )
            criteria_list.append(
                SuggestedCriterion(
                    key=key,
                    name=name,
                    description=desc,
                    category=cat,
                    weight=weight,
                    maxScore=weight,
                    passingScore=passing,
                    mandatory=mandatory,
                    evidenceExpected=evidence,
                    confidence=0.92
                )
            )
            
        summary = (
            f"Context-aware analysis for {domain.replace('_', ' ').title()} challenge: '{request.title}'. "
            f"Extracted {len(extracted_reqs)} core requirements focusing on {domain}-specific metrics and technical rigor."
        )
        
        return ProblemAnalysisResponse(
            domain=domain,
            hackathonType=request.hackathonType or "full_stack",
            extractedRequirements=extracted_reqs,
            suggestedCriteria=criteria_list,
            contextSummary=summary
        )

problem_analyzer = ProblemAnalyzer()
