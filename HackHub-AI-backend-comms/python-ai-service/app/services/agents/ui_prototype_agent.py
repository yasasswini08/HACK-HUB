"""
HackHub AI — Agent C: UI & Prototype Evaluation Agent
Evaluates frontend implementation, usability, interaction behavior, and prototype quality.

Responsibilities:
  1. Assess problem-solution alignment from UI perspective
  2. Evaluate completeness of user journeys
  3. Check navigation, visual hierarchy, design consistency
  4. Detect missing screens, forms, loading/error states
  5. Identify hardcoded demo data vs real API integration
  6. Browser testing where supported
  7. Accessibility indicators
"""
import time
import logging
from typing import List, Dict, Any, Optional

from app.schemas.multi_agent import (
    UIPrototypeReport,
    UIFinding,
    BrowserTestResult,
    AgentStatus,
    VerificationStatus,
    RequirementItem,
)

logger = logging.getLogger(__name__)

# Common frontend file extensions
FRONTEND_EXTENSIONS = {
    ".jsx", ".tsx", ".vue", ".svelte", ".html", ".css", ".scss",
    ".sass", ".less", ".js", ".ts",
}

# Frontend framework indicators
FRAMEWORK_INDICATORS = {
    "react": ["import React", "from 'react'", 'from "react"', "useState", "useEffect", "jsx"],
    "nextjs": ["next/router", "next/link", "getServerSideProps", "getStaticProps"],
    "vue": ["<template>", "Vue.component", "createApp", "v-bind", "v-model"],
    "angular": ["@Component", "@NgModule", "angular/core"],
    "svelte": ["<script>", "export let", "{#if", "{#each"],
    "html": ["<!DOCTYPE", "<html", "<body"],
}


class UIPrototypeAgent:
    """
    Agent C: Evaluates frontend implementation, usability,
    interaction behavior, and prototype quality.
    """

    async def evaluate(
        self,
        submission: Dict[str, Any],
        requirement_checklist: Optional[List[RequirementItem]] = None,
        criteria: Optional[List[Dict[str, Any]]] = None,
        originality_observations: Optional[List[str]] = None,
    ) -> UIPrototypeReport:
        t0 = time.time()
        report = UIPrototypeReport(agent_status=AgentStatus.RUNNING)

        try:
            raw_files = submission.get("files", [])
            demo_url = submission.get("demoLink", "")

            # Filter frontend files
            frontend_files = [
                f for f in raw_files
                if any(f.get("path", "").lower().endswith(ext) for ext in FRONTEND_EXTENSIONS)
            ]

            # Check for frontend presence
            report.has_frontend = len(frontend_files) > 0
            report.demo_url = demo_url if demo_url else None

            if not report.has_frontend and not demo_url:
                report.ui_summary = "No frontend files or demo URL detected in submission."
                report.limitations.append(
                    "No frontend code or demo URL available — UI evaluation not applicable"
                )
                report.agent_status = AgentStatus.NOT_APPLICABLE
                report.execution_time_ms = max(1, int((time.time() - t0) * 1000))
                return report

            # ── 1. Detect Frontend Framework ──
            report.frontend_framework = self._detect_framework(frontend_files)

            # ── 2. Analyze UI Components and Structure ──
            ui_analysis = self._analyze_ui_structure(frontend_files)
            report.ui_summary = ui_analysis["summary"]

            # ── 3. Evaluate UI Criteria ──
            ui_findings = self._evaluate_ui_criteria(frontend_files, ui_analysis)
            report.ui_findings = ui_findings

            # ── 4. Check for Missing UI Elements ──
            missing_flows = self._detect_missing_flows(frontend_files, ui_analysis)
            report.missing_user_flows = missing_flows

            # ── 5. Accessibility Assessment ──
            accessibility = self._check_accessibility(frontend_files)
            report.accessibility_findings = accessibility

            # ── 6. Console/Network Error Detection ──
            errors = self._detect_potential_errors(frontend_files)
            report.console_errors = errors.get("console", [])
            report.network_errors = errors.get("network", [])

            # ── 7. Browser / Demo URL Testing ──
            if demo_url:
                from app.services.agents.playwright_tester import playwright_tester
                # Allow localhost URLs only when explicitly enabled via environment
                # flag — preserves SSRF protections for all other URLs
                import os as _os
                allow_local = _os.environ.get(
                    "HACKHUB_ALLOW_LOCALHOST_DEMO", "false"
                ).lower() in ("true", "1", "yes")
                browser_result = await playwright_tester.execute_browser_test(
                    demo_url, allow_localhost=allow_local
                )
                report.browser_tests.append(browser_result)
                report.browser_test_status = browser_result.status
                if browser_result.console_errors:
                    report.console_errors.extend(browser_result.console_errors)
                if browser_result.network_errors:
                    report.network_errors.extend(browser_result.network_errors)
                if browser_result.screenshot_ref:
                    report.screenshots.append(browser_result.screenshot_ref)
                if browser_result.status == "blocked":
                    report.limitations.append(f"Browser testing blocked: {browser_result.details}")
            else:
                report.browser_test_status = "not_applicable"


            # ── 8. Criterion Scoring ──
            if criteria:
                report.criterion_scores = self._compute_criterion_scores(
                    criteria, ui_analysis, ui_findings, frontend_files
                )

            # ── 9. Originality Observations ──
            if originality_observations:
                report.originality_observations = originality_observations

            # Evidence
            report.evidence_references = [
                f"{len(frontend_files)} frontend files analyzed",
                f"Framework: {report.frontend_framework}",
            ]
            if demo_url:
                report.evidence_references.append(f"Demo URL: {demo_url}")

            # Confidence
            report.confidence = self._compute_confidence(
                len(frontend_files), bool(demo_url), len(ui_findings)
            )

            report.limitations.extend([
                "UI evaluation is based on static code analysis of frontend files.",
                "Screenshots alone cannot establish functionality.",
                "Interactive behavior can only be fully verified with browser testing.",
            ])

            report.recommendations = self._generate_recommendations(
                ui_findings, missing_flows, accessibility
            )

            report.agent_status = AgentStatus.COMPLETED

        except Exception as e:
            logger.error(f"UI & Prototype Agent error: {e}")
            report.agent_status = AgentStatus.FAILED
            report.limitations.append(f"Agent error: {str(e)}")

        report.execution_time_ms = max(1, int((time.time() - t0) * 1000))
        return report

    def _detect_framework(self, frontend_files: List[Dict]) -> str:
        """Detect the frontend framework used."""
        combined_content = " ".join(
            f.get("content", "")[:1000] for f in frontend_files[:20]
        )

        for framework, indicators in FRAMEWORK_INDICATORS.items():
            if any(ind in combined_content for ind in indicators):
                return framework

        return "unknown"

    def _analyze_ui_structure(self, frontend_files: List[Dict]) -> Dict[str, Any]:
        """Analyze the UI structure and components."""
        analysis = {
            "summary": "",
            "component_count": 0,
            "page_count": 0,
            "has_routing": False,
            "has_forms": False,
            "has_loading_states": False,
            "has_error_states": False,
            "has_responsive": False,
            "has_api_integration": False,
            "has_hardcoded_data": False,
            "has_state_management": False,
        }

        combined = " ".join(f.get("content", "")[:2000] for f in frontend_files[:30])
        combined_lower = combined.lower()
        paths = [f.get("path", "").lower() for f in frontend_files]

        # Component count
        component_files = [p for p in paths if any(k in p for k in [
            "component", "comp", ".jsx", ".tsx", ".vue"
        ])]
        analysis["component_count"] = len(component_files)

        # Page count
        page_files = [p for p in paths if any(k in p for k in [
            "page", "view", "screen", "route"
        ])]
        analysis["page_count"] = len(page_files)

        # Routing
        analysis["has_routing"] = any(k in combined for k in [
            "Route", "Router", "useNavigate", "useRouter", "router-link",
            "createBrowserRouter", "next/router", "next/link",
        ])

        # Forms
        analysis["has_forms"] = any(k in combined_lower for k in [
            "<form", "useform", "onsubmit", "handlesubmit", "v-model",
            "<input", "<select", "<textarea",
        ])

        # Loading states
        analysis["has_loading_states"] = any(k in combined_lower for k in [
            "loading", "spinner", "isloading", "skeleton", "placeholder",
        ])

        # Error states
        analysis["has_error_states"] = any(k in combined_lower for k in [
            "error", "iserror", "errorstate", "errormessage", "catch",
        ])

        # Responsive
        analysis["has_responsive"] = any(k in combined_lower for k in [
            "media query", "@media", "responsive", "mobile", "grid-cols",
            "sm:", "md:", "lg:", "xl:", "flex-wrap",
        ])

        # API integration
        analysis["has_api_integration"] = any(k in combined for k in [
            "fetch(", "axios", "apiClient", "useMutation", "useQuery",
            "httpClient", "api/", "$http", "XMLHttpRequest",
        ])

        # Hardcoded data
        hardcoded_indicators = [
            "mockdata", "dummydata", "fakedata", "sampledata",
            "const data = [", "const items = [", "lorem ipsum",
        ]
        analysis["has_hardcoded_data"] = any(k in combined_lower for k in hardcoded_indicators)

        # State management
        analysis["has_state_management"] = any(k in combined for k in [
            "useState", "useReducer", "Redux", "Vuex", "Pinia", "Zustand",
            "createContext", "useContext", "createStore",
        ])

        # Build summary
        parts = []
        parts.append(f"{analysis['component_count']} component files")
        parts.append(f"{analysis['page_count']} page/view files")
        if analysis["has_routing"]:
            parts.append("client-side routing")
        if analysis["has_forms"]:
            parts.append("interactive forms")
        if analysis["has_api_integration"]:
            parts.append("API integration")
        if analysis["has_state_management"]:
            parts.append("state management")

        analysis["summary"] = f"Frontend with {', '.join(parts)}."

        return analysis

    def _evaluate_ui_criteria(
        self, frontend_files: List[Dict], analysis: Dict[str, Any]
    ) -> List[UIFinding]:
        """Evaluate standard UI criteria."""
        findings = []

        # 1. Navigation and routing
        findings.append(UIFinding(
            criterion="Navigation & Routing",
            status=VerificationStatus.VERIFIED if analysis["has_routing"] else VerificationStatus.UNVERIFIED,
            description="Client-side routing detected" if analysis["has_routing"] else "No routing detected",
        ))

        # 2. Forms and interaction
        findings.append(UIFinding(
            criterion="Interactive Forms",
            status=VerificationStatus.VERIFIED if analysis["has_forms"] else VerificationStatus.UNVERIFIED,
            description="Form elements detected" if analysis["has_forms"] else "No form elements found",
        ))

        # 3. Loading states
        findings.append(UIFinding(
            criterion="Loading States",
            status=VerificationStatus.VERIFIED if analysis["has_loading_states"] else VerificationStatus.UNVERIFIED,
            description="Loading indicators present" if analysis["has_loading_states"] else "No loading states detected",
        ))

        # 4. Error handling
        findings.append(UIFinding(
            criterion="Error States",
            status=VerificationStatus.VERIFIED if analysis["has_error_states"] else VerificationStatus.UNVERIFIED,
            description="Error handling UI present" if analysis["has_error_states"] else "No error state UI detected",
        ))

        # 5. Responsive design
        findings.append(UIFinding(
            criterion="Responsive Design",
            status=VerificationStatus.VERIFIED if analysis["has_responsive"] else VerificationStatus.UNVERIFIED,
            description="Responsive styling detected" if analysis["has_responsive"] else "No responsive indicators found",
        ))

        # 6. API integration vs hardcoded data
        if analysis["has_api_integration"] and not analysis["has_hardcoded_data"]:
            findings.append(UIFinding(
                criterion="Real API Integration",
                status=VerificationStatus.VERIFIED,
                description="Frontend appears to use real API calls",
            ))
        elif analysis["has_hardcoded_data"]:
            findings.append(UIFinding(
                criterion="Real API Integration",
                status=VerificationStatus.FAILED,
                description="Hardcoded/mock data detected — may not use real backend",
            ))
        else:
            findings.append(UIFinding(
                criterion="Real API Integration",
                status=VerificationStatus.UNVERIFIED,
                description="Cannot determine if frontend uses real API data",
            ))

        # 7. State management
        findings.append(UIFinding(
            criterion="State Management",
            status=VerificationStatus.VERIFIED if analysis["has_state_management"] else VerificationStatus.UNVERIFIED,
            description="State management detected" if analysis["has_state_management"] else "No state management pattern found",
        ))

        return findings

    def _detect_missing_flows(
        self, frontend_files: List[Dict], analysis: Dict[str, Any]
    ) -> List[str]:
        """Detect commonly missing user flows."""
        missing = []
        if not analysis["has_loading_states"]:
            missing.append("Loading indicators for async operations")
        if not analysis["has_error_states"]:
            missing.append("Error state handling and user-facing error messages")
        if not analysis["has_routing"] and analysis["page_count"] <= 1:
            missing.append("Multi-page navigation (only single page detected)")

        # Check for empty state handling
        combined = " ".join(f.get("content", "")[:1000].lower() for f in frontend_files[:20])
        if "empty" not in combined and "no data" not in combined and "no results" not in combined:
            missing.append("Empty state displays (when no data is available)")

        return missing

    def _check_accessibility(self, frontend_files: List[Dict]) -> List[str]:
        """Check for basic accessibility indicators."""
        findings = []
        combined = " ".join(f.get("content", "")[:1500] for f in frontend_files[:20])
        combined_lower = combined.lower()

        if "alt=" not in combined_lower and "<img" in combined_lower:
            findings.append("Images without alt text detected")
        if "aria-" not in combined_lower:
            findings.append("No ARIA attributes found — accessibility may be limited")
        if "role=" not in combined_lower:
            findings.append("No ARIA roles found")
        if "<label" not in combined_lower and ("<input" in combined_lower or "<select" in combined_lower):
            findings.append("Form inputs may lack associated labels")
        if "tabindex" not in combined_lower and "tabIndex" not in combined:
            findings.append("No explicit tab navigation — keyboard accessibility may be limited")

        return findings

    def _detect_potential_errors(self, frontend_files: List[Dict]) -> Dict[str, List[str]]:
        """Detect patterns that commonly cause runtime errors."""
        errors: Dict[str, List[str]] = {"console": [], "network": []}

        for f in frontend_files[:20]:
            content = f.get("content", "")
            path = f.get("path", "")
            if not content:
                continue

            # Unhandled promise rejections
            if ".then(" in content and ".catch(" not in content and "try" not in content:
                errors["console"].append(f"Potentially unhandled promise in {path}")

            # Hardcoded localhost URLs
            if "localhost:" in content and "env" not in content.lower():
                errors["network"].append(f"Hardcoded localhost URL in {path} — may fail in production")

            # Missing null checks
            if ".map(" in content and ("|| []" not in content and "?." not in content):
                pass  # Common but not always an error

        return errors

    def _compute_criterion_scores(
        self,
        criteria: List[Dict[str, Any]],
        analysis: Dict[str, Any],
        findings: List[UIFinding],
        frontend_files: List[Dict],
    ) -> List[Dict[str, Any]]:
        """Compute criterion scores for UI evaluation."""
        scores = []
        verified_count = sum(1 for f in findings if f.status == VerificationStatus.VERIFIED)
        total_criteria = max(len(findings), 1)
        ui_ratio = verified_count / total_criteria

        for crit in criteria:
            key = crit.get("key", "criterion").lower()
            max_score = float(crit.get("maxScore", 25))

            if any(k in key for k in ["ui", "ux", "design", "prototype", "presentation", "demo", "frontend"]):
                ratio = ui_ratio
                if analysis["has_responsive"]:
                    ratio += 0.05
                if analysis["has_api_integration"]:
                    ratio += 0.1
            elif any(k in key for k in ["functional", "completeness"]):
                ratio = ui_ratio * 0.5 + 0.2  # Agent C contributes partial
            else:
                ratio = ui_ratio * 0.3  # Minimal contribution to non-UI criteria

            ratio = max(0.0, min(1.0, ratio))
            score = round(max_score * ratio, 1)

            scores.append({
                "key": key,
                "name": crit.get("name", key),
                "score": score,
                "maxScore": max_score,
                "confidence": min(0.85, ratio + 0.15),
                "feedback": f"UI analysis: {verified_count}/{total_criteria} criteria verified",
                "agent": "ui_prototype",
            })

        return scores

    def _compute_confidence(
        self, file_count: int, has_demo: bool, findings_count: int
    ) -> float:
        """Compute confidence for this agent."""
        base = 0.3
        if file_count >= 5:
            base += 0.2
        if has_demo:
            base += 0.15
        if findings_count > 3:
            base += 0.1
        return min(0.85, base)  # Capped lower since no browser testing

    def _generate_recommendations(
        self,
        findings: List[UIFinding],
        missing_flows: List[str],
        accessibility: List[str],
    ) -> List[str]:
        """Generate UI-specific recommendations."""
        recs = []
        failed = [f for f in findings if f.status == VerificationStatus.FAILED]
        if failed:
            recs.append(f"{len(failed)} UI criteria failed — judge should verify implementation quality")
        if missing_flows:
            recs.append(f"{len(missing_flows)} common UI flows missing — may affect user experience")
        if len(accessibility) >= 3:
            recs.append("Multiple accessibility gaps detected — review for compliance requirements")
        return recs or ["Frontend implementation appears adequate based on static analysis."]

    async def _check_demo_url(self, demo_url: str) -> BrowserTestResult:
        """
        Perform a real HTTP reachability check on the demo URL.
        This is not a full browser test, but verifies the URL responds
        with a valid HTTP status code.
        """
        import urllib.request
        import urllib.error

        t0 = time.time()
        try:
            req = urllib.request.Request(
                demo_url,
                method="HEAD",
                headers={"User-Agent": "HackHub-AI-Evaluator/1.0"},
            )
            response = urllib.request.urlopen(req, timeout=10)
            duration_ms = int((time.time() - t0) * 1000)
            status_code = response.getcode()

            if 200 <= status_code < 400:
                return BrowserTestResult(
                    test_name="Demo URL reachability (HTTP HEAD)",
                    status="passed",
                    url_tested=demo_url,
                    duration_ms=duration_ms,
                    details=f"HTTP {status_code} — URL is reachable and responding.",
                )
            else:
                return BrowserTestResult(
                    test_name="Demo URL reachability (HTTP HEAD)",
                    status="failed",
                    url_tested=demo_url,
                    duration_ms=duration_ms,
                    details=f"HTTP {status_code} — unexpected response status.",
                )
        except urllib.error.HTTPError as e:
            duration_ms = int((time.time() - t0) * 1000)
            return BrowserTestResult(
                test_name="Demo URL reachability (HTTP HEAD)",
                status="failed",
                url_tested=demo_url,
                duration_ms=duration_ms,
                details=f"HTTP {e.code} — {e.reason}",
            )
        except urllib.error.URLError as e:
            duration_ms = int((time.time() - t0) * 1000)
            return BrowserTestResult(
                test_name="Demo URL reachability (HTTP HEAD)",
                status="failed",
                url_tested=demo_url,
                duration_ms=duration_ms,
                details=f"URL unreachable: {str(e.reason)}",
            )
        except Exception as e:
            duration_ms = int((time.time() - t0) * 1000)
            return BrowserTestResult(
                test_name="Demo URL reachability (HTTP HEAD)",
                status="not_run",
                url_tested=demo_url,
                duration_ms=duration_ms,
                details=f"Check failed: {str(e)}",
            )


ui_prototype_agent = UIPrototypeAgent()
