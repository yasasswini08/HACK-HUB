"""
HackHub AI — Agent A: Problem Understanding Agent
Understands the allocated problem statement and evaluates problem-solution alignment.

Responsibilities:
  1. Extract the central problem and underlying need
  2. Identify target users and stakeholders
  3. Identify required functionality and constraints
  4. Create a structured requirement checklist
  5. Compare proposed solution against the allocated problem
  6. Detect missing, contradictory, or unsupported requirements
  7. Incorporate originality evidence
  8. Explain findings in clear language
"""
import re
import time
import logging
from fastapi import HTTPException
from typing import List, Dict, Any, Optional

from app.schemas.multi_agent import (
    ProblemUnderstandingReport,
    RequirementItem,
    AlignmentFinding,
    AgentStatus,
    VerificationStatus,
)
from app.services.autonomous_agent.problem_decomposer import problem_decomposer

logger = logging.getLogger(__name__)


class ProblemUnderstandingAgent:
    """
    Agent A: Analyzes the problem statement and evaluates
    whether the team's solution aligns with it.
    """

    async def evaluate(
        self,
        problem_statement: Optional[Dict[str, Any]],
        submission: Dict[str, Any],
        criteria: Optional[List[Dict[str, Any]]] = None,
        originality_observations: Optional[List[str]] = None,
    ) -> ProblemUnderstandingReport:
        t0 = time.time()
        report = ProblemUnderstandingReport(agent_status=AgentStatus.RUNNING)

        try:
            # ── 1. Extract problem details ──
            prob_title = ""
            prob_desc = ""
            prob_domain = "general"

            if problem_statement:
                prob_title = problem_statement.get("title", "")
                prob_desc = problem_statement.get("description", "")
                prob_domain = problem_statement.get("domain", "general")

            sub_title = submission.get("title", "")
            sub_desc = submission.get("description", "")
            sub_readme = submission.get("readmeContent", sub_desc)

            if not prob_title and not prob_desc:
                report.problem_summary = "No problem statement was allocated or provided."
                report.limitations.append("Problem statement unavailable — alignment scoring limited")
                report.confidence = 0.2
                report.agent_status = AgentStatus.PARTIALLY_COMPLETED
                report.execution_time_ms = max(1, int((time.time() - t0) * 1000))
                return report

            # ── 2. Decompose problem into atomic requirements ──
            atomic_reqs = await problem_decomposer.decompose_problem(
                prob_title, prob_desc, prob_domain
            )

            # Build structured requirement checklist
            checklist: List[RequirementItem] = []
            for i, req in enumerate(atomic_reqs):
                checklist.append(RequirementItem(
                    id=req.get("id", f"REQ-{i+1:03d}"),
                    description=req.get("description", ""),
                    category=req.get("category", "functional"),
                    is_mandatory=req.get("isMandatory", False),
                    expected_deliverables=req.get("expectedOutputs", ""),
                    verification_method=req.get("verificationMethod", "STATIC_ANALYSIS"),
                ))
            report.requirement_checklist = checklist

            # ── 3. Problem summary ──
            report.problem_summary = f"Problem: {prob_title}. {prob_desc[:300]}"
            report.target_users = self._extract_target_users(prob_desc)
            report.required_features = [r.description[:100] for r in checklist if r.is_mandatory]
            report.constraints = self._extract_constraints(prob_desc)
            report.expected_deliverables = [r.expected_deliverables for r in checklist if r.expected_deliverables]

            # ── 4. Evaluate alignment ──
            solution_text = f"{sub_title} {sub_desc} {sub_readme}"
            alignment_findings = self._evaluate_alignment(
                checklist, solution_text, submission
            )
            report.alignment_findings = alignment_findings

            # Overall alignment classification
            strong_count = sum(1 for f in alignment_findings if f.alignment == "strong")
            partial_count = sum(1 for f in alignment_findings if f.alignment == "partial")
            weak_count = sum(1 for f in alignment_findings if f.alignment in ("weak", "missing"))
            total = len(alignment_findings)

            if total > 0:
                strong_ratio = strong_count / total
                missing_count = sum(1 for f in alignment_findings if f.alignment == "missing")
                mandatory_reqs = [r for r in checklist if r.is_mandatory]
                mandatory_total = len(mandatory_reqs)
                mandatory_strong = sum(
                    1 for r in mandatory_reqs
                    if any(f.requirement_id == r.id and f.alignment == "strong" for f in alignment_findings)
                )

                if strong_ratio >= 0.50 or (strong_count >= 2 and total <= 4 and missing_count <= 1) or (mandatory_total > 0 and mandatory_strong == mandatory_total and strong_count >= 2):
                    report.overall_alignment = "strong"
                elif strong_count >= 1 or partial_count >= 1:
                    report.overall_alignment = "partial"
                else:
                    report.overall_alignment = "weak"
            else:
                report.overall_alignment = "not_assessed"

            # ── 5. Identify gaps ──
            report.missing_requirements = [
                f.requirement_id + ": " + f.explanation
                for f in alignment_findings
                if f.alignment == "missing"
            ]

            # Detect unsupported claims
            report.unsupported_claims = self._detect_unsupported_claims(
                sub_desc, sub_readme, submission.get("files", [])
            )

            # ── 6. Criterion scoring against rubric ──
            if criteria:
                criterion_scores = self._compute_criterion_scores(
                    criteria, alignment_findings, solution_text, prob_desc
                )
                report.criterion_scores = criterion_scores

            # ── 7. Incorporate originality ──
            if originality_observations:
                report.originality_observations = originality_observations

            # ── 8. Evidence and confidence ──
            report.evidence_references = [
                f"Problem statement: {prob_title}",
                f"Submission title: {sub_title}",
            ]
            if submission.get("githubLink"):
                report.evidence_references.append(f"Repository: {submission['githubLink']}")

            report.confidence = self._compute_confidence(
                bool(prob_desc), bool(sub_desc), total, strong_count + partial_count
            )

            report.limitations = [
                "Problem understanding is based on available text and requirement decomposition.",
                "A well-written description does not prove the solution is implemented or original.",
                "LLM-based decomposition may miss domain-specific nuances.",
            ]

            report.recommendations = self._generate_recommendations(
                alignment_findings, report.missing_requirements, report.unsupported_claims
            )

            report.judge_questions = self._generate_judge_questions(
                alignment_findings, report.missing_requirements
            )

            report.agent_status = AgentStatus.COMPLETED

        except HTTPException:
            raise
        except Exception as e:
            logger.error(f"Problem Understanding Agent error: {e}")
            report.agent_status = AgentStatus.FAILED
            report.limitations.append(f"Agent error: {str(e)}")

        report.execution_time_ms = max(1, int((time.time() - t0) * 1000))
        return report

    def _extract_target_users(self, problem_text: str) -> List[str]:
        """Extract likely target users from problem description."""
        users = []
        text_lower = problem_text.lower()
        user_keywords = {
            "student": "Students",
            "doctor": "Healthcare Professionals",
            "patient": "Patients",
            "farmer": "Farmers",
            "citizen": "Citizens",
            "developer": "Developers",
            "researcher": "Researchers",
            "teacher": "Educators",
            "admin": "Administrators",
            "user": "End Users",
            "customer": "Customers",
            "operator": "System Operators",
        }
        for keyword, label in user_keywords.items():
            if keyword in text_lower:
                users.append(label)
        return users or ["General Users"]

    def _extract_constraints(self, problem_text: str) -> List[str]:
        """Extract constraints from the problem description."""
        constraints = []
        text_lower = problem_text.lower()
        constraint_patterns = [
            ("real-time", "Real-time processing requirement"),
            ("scalab", "Scalability consideration"),
            ("secur", "Security requirements"),
            ("privacy", "Privacy/data protection requirements"),
            ("accessible", "Accessibility requirements"),
            ("offline", "Offline capability requirement"),
            ("mobile", "Mobile compatibility"),
            ("api", "API integration requirement"),
            ("database", "Database/persistence requirement"),
        ]
        for pattern, label in constraint_patterns:
            if pattern in text_lower:
                constraints.append(label)
        return constraints

    def _evaluate_alignment(
        self,
        checklist: List[RequirementItem],
        solution_text: str,
        submission: Dict[str, Any],
    ) -> List[AlignmentFinding]:
        """Evaluate alignment of each requirement with the solution."""
        findings = []
        sol_lower = solution_text.lower()
        files = submission.get("files", [])
        file_paths = [f.get("path", "").lower() for f in files]
        file_contents_combined = " ".join(
            f.get("content", "")[:500].lower() for f in files[:20]
        )

        # Common English stop words to exclude from keyword matching
        _stop_words = {
            "about", "after", "again", "allow", "based", "basic", "being",
            "below", "between", "could", "during", "every", "first",
            "found", "given", "great", "having", "include", "itself",
            "large", "least", "might", "other", "point", "provide",
            "shall", "should", "since", "small", "start", "still",
            "their", "there", "these", "thing", "those", "three",
            "through", "total", "under", "until", "using", "where",
            "which", "while", "within", "would", "write",
        }

        # Equivalent technical concepts for semantic domain matching
        _equivalent_terms = {
            "transaction": ["transaction", "transactions", "transfer", "ledger", "payment"],
            "cryptographic": ["crypto", "encryption", "signature", "hmac", "secret", "security", "token", "jwt", "auth", "verification"],
            "signature": ["crypto", "cryptographic", "token", "hmac", "auth", "verification", "verify"],
            "encryption": ["crypto", "cryptographic", "cipher", "secret", "signature"],
            "idempotency": ["idempotent", "idempotency", "idempotency_key", "duplicate", "dedup"],
            "ledger": ["ledger", "balances", "transfer", "atomic", "acid", "balance", "transaction"],
            "biomarker": ["biomarkers", "biomarker", "telemetry", "vitals", "biometric", "features"],
            "telemetry": ["telemetry", "biometric", "vitals", "biomarker"],
            "vitals": ["vitals", "vital", "telemetry", "biometric", "hr", "bp", "heart rate"],
            "anomaly": ["anomaly", "anomalies", "fraud", "fraudulent"],
            "diagnostic": ["diagnostic", "diagnosis", "risk", "prediction", "predict", "cancer"],
            "inference": ["inference", "predict", "prediction", "classifier", "classification", "scoring", "risk", "logit"],
            "accessible": ["accessible", "accessibility", "aria", "aria-label", "role"],
            "catalog": ["catalog", "product", "products", "browse", "item"],
            "checkout": ["checkout", "payment", "cart", "billing"],
            "order": ["order", "orders", "tracking", "status", "confirmation"],
            "satellite": ["satellite", "raster", "sar", "optical"],
            "drift": ["drift", "trajectory", "advection", "dispersion", "oceanographic"],
            "vessel": ["vessel", "vessels", "ais", "ship", "ships", "mmsi"],
        }

        def _term_matches(term: str, text: str) -> bool:
            if re.search(r'\b' + re.escape(term) + r'\b', text):
                return True
            equivs = _equivalent_terms.get(term, [])
            for eq in equivs:
                if re.search(r'\b' + re.escape(eq) + r'\b', text):
                    return True
            return False

        has_code = bool(files and len(files) > 0)
        code_text = " ".join(file_paths) + " " + file_contents_combined

        for req in checklist:
            desc_lower = req.description.lower()
            all_words = re.findall(r'\b[a-z][a-z0-9-]*[a-z0-9]\b', desc_lower)
            key_terms = [w for w in all_words if len(w) > 3 and w not in _stop_words][:8]
            total_terms = max(len(key_terms), 1)

            matches_in_desc = sum(1 for t in key_terms if _term_matches(t, sol_lower))
            matches_in_code = sum(1 for t in key_terms if _term_matches(t, code_text))

            desc_ratio = matches_in_desc / total_terms
            code_ratio = matches_in_code / total_terms

            if has_code:
                if (matches_in_code >= 2 and matches_in_desc >= 1) or (matches_in_code >= 1 and matches_in_desc >= 1 and (code_ratio >= 0.20 or desc_ratio >= 0.20)):
                    alignment = "strong"
                    evidence = f"{matches_in_desc}/{total_terms} key terms found in description, {matches_in_code}/{total_terms} verified in code"
                elif matches_in_code >= 1 or (matches_in_desc >= 2 and code_ratio >= 0.10):
                    alignment = "partial"
                    evidence = f"Partial alignment: {matches_in_desc} in description, {matches_in_code} in code"
                elif matches_in_desc >= 1:
                    alignment = "weak"
                    evidence = "Mentioned in description but no supporting code implementation found"
                else:
                    alignment = "missing"
                    evidence = "No evidence found for this requirement in submission"
            else:
                if desc_ratio >= 0.35 or matches_in_desc >= 2:
                    alignment = "strong"
                    evidence = f"{matches_in_desc}/{total_terms} key terms found in idea description"
                elif desc_ratio >= 0.15 or matches_in_desc >= 1:
                    alignment = "partial"
                    evidence = f"Partial coverage in idea description ({matches_in_desc}/{total_terms} key terms)"
                else:
                    alignment = "missing"
                    evidence = "Requirement not addressed in idea submission"

            combined = desc_ratio * 0.4 + (code_ratio if has_code else desc_ratio) * 0.6
            confidence = min(0.95, combined + 0.1) if combined > 0 else 0.15

            findings.append(AlignmentFinding(
                requirement_id=req.id,
                alignment=alignment,
                evidence=evidence,
                explanation=f"Requirement '{req.description[:60]}...' — {alignment} alignment",
                confidence=confidence,
            ))

        return findings

    def _detect_unsupported_claims(
        self, description: str, readme: str, files: List[Dict]
    ) -> List[str]:
        """Detect claims in description/README that aren't backed by code."""
        unsupported = []
        text = f"{description} {readme}".lower()
        file_content = " ".join(f.get("content", "")[:300].lower() for f in files[:15])

        claim_patterns = [
            ("machine learning", ["import sklearn", "import tensorflow", "import torch", "import keras", "model.fit", "model.predict"]),
            ("deep learning", ["import torch", "import tensorflow", "nn.Module", "keras.Model"]),
            ("real-time", ["websocket", "socket.io", "sse", "streaming"]),
            ("blockchain", ["web3", "solidity", "ethereum", "smart contract"]),
            ("authentication", ["jwt", "bcrypt", "passport", "auth", "login"]),
            ("database", ["mongoose", "sequelize", "prisma", "sqlalchemy", "mongodb"]),
        ]

        for claim, code_indicators in claim_patterns:
            if claim in text:
                if not any(indicator in file_content for indicator in code_indicators):
                    unsupported.append(
                        f"Claim '{claim}' mentioned in description but no supporting code indicators found"
                    )

        return unsupported

    def _compute_criterion_scores(
        self,
        criteria: List[Dict[str, Any]],
        findings: List[AlignmentFinding],
        solution_text: str,
        problem_text: str,
    ) -> List[Dict[str, Any]]:
        """Compute scores for each rubric criterion based on alignment findings."""
        scores = []
        alignment_map = {f.requirement_id: f for f in findings}

        # Count alignment stats
        total = len(findings)
        strong = sum(1 for f in findings if f.alignment == "strong")
        partial = sum(1 for f in findings if f.alignment == "partial")

        alignment_ratio = (strong + partial * 0.5) / max(total, 1)

        for crit in criteria:
            key = crit.get("key", "criterion")
            max_score = float(crit.get("maxScore", 25))
            key_lower = key.lower()

            # Problem alignment criteria get alignment-based scoring
            if any(k in key_lower for k in ["relevance", "alignment", "problem", "understanding"]):
                score = round(max_score * min(1.0, alignment_ratio * 1.2), 1)
            elif any(k in key_lower for k in ["completeness", "functional"]):
                score = round(max_score * alignment_ratio, 1)
            else:
                # For other criteria, Agent A contributes a partial perspective
                score = round(max_score * alignment_ratio * 0.5, 1)

            scores.append({
                "key": key,
                "name": crit.get("name", key),
                "score": score,
                "maxScore": max_score,
                "confidence": min(0.9, alignment_ratio + 0.2),
                "feedback": f"Problem-solution alignment assessment: {round(alignment_ratio * 100)}% requirement coverage",
                "agent": "problem_understanding",
            })

        return scores

    def _compute_confidence(
        self, has_problem: bool, has_solution: bool, total_reqs: int, aligned_count: int
    ) -> float:
        """Compute overall confidence for this agent's output."""
        base = 0.3
        if has_problem:
            base += 0.2
        if has_solution:
            base += 0.2
        if total_reqs > 0:
            base += 0.15 * min(1.0, aligned_count / total_reqs)
        return min(0.95, base)

    def _generate_recommendations(
        self, findings: List[AlignmentFinding], missing: List[str], unsupported: List[str]
    ) -> List[str]:
        """Generate recommendations for the judge."""
        recs = []
        if missing:
            recs.append(f"{len(missing)} requirement(s) appear to be unaddressed. Judge should verify if alternative approaches were used.")
        if unsupported:
            recs.append(f"{len(unsupported)} claim(s) in the description lack supporting code. Judge should verify with the team.")
        weak_count = sum(1 for f in findings if f.alignment == "weak")
        if weak_count > 0:
            recs.append(f"{weak_count} requirement(s) have weak alignment — may need manual inspection of code.")
        return recs or ["No significant concerns detected in problem-solution alignment."]

    def _generate_judge_questions(
        self, findings: List[AlignmentFinding], missing: List[str]
    ) -> List[str]:
        """Generate questions for the judge to investigate."""
        questions = []
        for f in findings:
            if f.alignment == "missing":
                questions.append(f"How does the team address requirement {f.requirement_id}?")
        if len(questions) > 3:
            questions = questions[:3]
            questions.append("Multiple missing requirements detected — see full checklist for details.")
        return questions


problem_understanding_agent = ProblemUnderstandingAgent()
