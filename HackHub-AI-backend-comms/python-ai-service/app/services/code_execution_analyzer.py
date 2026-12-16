"""
HackHub AI — Code Execution Evidence Analyzer Service
Analyzes verified sandbox execution evidence (build, test, runtime, screenshots, logs)
and provides structured, advisory criterion-level evaluation suggestions for judges.
"""
import logging
from typing import Dict, Any, List
from app.services.llm_provider import LLMProvider
from app.schemas.code_execution import (
    CodeExecutionAnalysisRequest,
    CodeExecutionAnalysisResponse,
    CriterionSuggestionSchema,
)

logger = logging.getLogger("hackhub.code_execution_analyzer")


class CodeExecutionAnalyzer:
    def __init__(self):
        self.llm_provider = LLMProvider()

    async def analyze_execution(
        self, req: CodeExecutionAnalysisRequest
    ) -> CodeExecutionAnalysisResponse:
        """
        Analyzes code execution evidence using LLM with deterministic heuristic fallback.
        """
        ev = req.execution_evidence
        build_res = ev.buildResult or {}
        test_res = ev.testResult or {}
        runtime_res = ev.runtimeResult or {}

        build_status = getattr(build_res, "status", "pending")
        test_status = getattr(test_res, "status", "pending")
        runtime_status = getattr(runtime_res, "status", "pending")
        health_status = getattr(runtime_res, "healthCheckStatus", "pending")

        # Prepare system and user prompts for LLM
        system_prompt = (
            "You are an expert AI Technical Judge Evaluator on the HackHub AI platform. "
            "Your task is to analyze real, verified execution evidence from an isolated sandbox run "
            "of a hackathon project submission and provide objective, evidence-based evaluation suggestions. "
            "IMPORTANT RULES:\n"
            "1. AI is strictly advisory. The judge makes the final evaluation decision.\n"
            "2. Never claim functionality was verified if the build failed, tests failed, or runtime crashed.\n"
            "3. If no tests were found, explicitly state NO_TESTS_FOUND; do not claim tests passed.\n"
            "4. Clearly distinguish between verified sandbox observations and missing evidence.\n"
            "5. If external APIs or databases were missing, separate environment limitations from project defects.\n"
            "6. Return pure JSON matching the requested schema."
        )

        user_prompt = f"""
Project: {req.project_title}
Description: {req.project_description}
Tech Stack: {', '.join(req.tech_stack) if req.tech_stack else 'Not specified'}
Problem Statement: {req.problem_statement.get('title', 'Not specified')} - {req.problem_statement.get('description', '')}

Verified Sandbox Evidence:
- Runtime Adapter: {ev.runtimeAdapter or 'Generic'}
- Language/Framework: {ev.language or 'Unknown'} / {ev.framework or 'Unknown'}
- Build Status: {build_status} (Exit Code: {getattr(build_res, 'exitCode', None)})
- Build Errors: {getattr(build_res, 'errors', [])}
- Test Status: {test_status} (Passed: {getattr(test_res, 'passedTests', 0)}, Failed: {getattr(test_res, 'failedTests', 0)}, Total: {getattr(test_res, 'totalTests', 0)})
- Test Failures: {getattr(test_res, 'failures', [])}
- Application Runtime Status: {runtime_status} (Health Check: {health_status}, Port: {getattr(runtime_res, 'port', None)})
- Screenshots Captured: {ev.screenshotsCount}
- Reported Limitations: {ev.limitations}

Return a JSON object with:
{{
  "summary": "Concise 2-3 sentence overview of execution findings",
  "alignmentScore": 0.0 to 10.0,
  "confidence": "high" | "medium" | "low",
  "criterionSuggestions": [
    {{
      "criterionName": "Working Prototype & Functionality",
      "suggestedScore": 0.0 to 10.0,
      "maxScore": 10.0,
      "reasoning": "...",
      "confidence": "high" | "medium" | "low",
      "evidenceReferences": ["buildResult.status: passed", ...],
      "limitations": "..."
    }},
    {{
      "criterionName": "Code Quality & Test Coverage",
      "suggestedScore": 0.0 to 10.0,
      "maxScore": 10.0,
      "reasoning": "...",
      "confidence": "high" | "medium" | "low",
      "evidenceReferences": [...],
      "limitations": "..."
    }},
    {{
      "criterionName": "Technical Architecture & Implementation",
      "suggestedScore": 0.0 to 10.0,
      "maxScore": 10.0,
      "reasoning": "...",
      "confidence": "high" | "medium" | "low",
      "evidenceReferences": [...],
      "limitations": "..."
    }},
    {{
      "criterionName": "Problem Alignment & Innovation",
      "suggestedScore": 0.0 to 10.0,
      "maxScore": 10.0,
      "reasoning": "...",
      "confidence": "high" | "medium" | "low",
      "evidenceReferences": [...],
      "limitations": "..."
    }}
  ],
  "observedStrengths": ["list of verified strengths"],
  "observedRisks": ["list of verified risks/flaws"],
  "limitationsAndMissingEvidence": ["list of limitations"]
}}
"""

        try:
            llm_result = await self.llm_provider.generate_completion(
                system_prompt=system_prompt,
                user_prompt=user_prompt,
                json_mode=True,
            )
            if llm_result and isinstance(llm_result, dict) and "criterionSuggestions" in llm_result:
                suggestions = []
                for s in llm_result.get("criterionSuggestions", []):
                    suggestions.append(
                        CriterionSuggestionSchema(
                            criterionName=s.get("criterionName", "General"),
                            suggestedScore=float(s.get("suggestedScore", 5.0)),
                            maxScore=float(s.get("maxScore", 10.0)),
                            reasoning=s.get("reasoning", ""),
                            confidence=s.get("confidence", "medium"),
                            evidenceReferences=s.get("evidenceReferences", []),
                            limitations=s.get("limitations", ""),
                        )
                    )
                return CodeExecutionAnalysisResponse(
                    status="completed",
                    summary=llm_result.get("summary", "Execution analyzed successfully."),
                    alignmentScore=float(llm_result.get("alignmentScore", 7.0)) if llm_result.get("alignmentScore") is not None else None,
                    confidence=llm_result.get("confidence", "medium"),
                    criterionSuggestions=suggestions,
                    observedStrengths=llm_result.get("observedStrengths", []),
                    observedRisks=llm_result.get("observedRisks", []),
                    limitationsAndMissingEvidence=llm_result.get("limitationsAndMissingEvidence", []),
                )
        except Exception as e:
            logger.warning(f"LLM execution analysis failed or unavailable: {e}. Falling back to deterministic analysis.")

        # Deterministic Heuristic Evidence-Based Evaluation
        return self._heuristic_analysis(req)

    def _heuristic_analysis(
        self, req: CodeExecutionAnalysisRequest
    ) -> CodeExecutionAnalysisResponse:
        ev = req.execution_evidence
        build_res = ev.buildResult or {}
        test_res = ev.testResult or {}
        runtime_res = ev.runtimeResult or {}

        build_status = getattr(build_res, "status", "pending")
        test_status = getattr(test_res, "status", "pending")
        runtime_status = getattr(runtime_res, "status", "pending")
        health_status = getattr(runtime_res, "healthCheckStatus", "pending")

        total_tests = int(getattr(test_res, "total", 0) or getattr(test_res, "totalTests", 0) or 0)
        passed_tests = int(getattr(test_res, "passed", 0) or getattr(test_res, "passedTests", 0) or 0)
        failed_tests = int(getattr(test_res, "failed", 0) or getattr(test_res, "failedTests", 0) or 0)

        strengths: List[str] = []
        risks: List[str] = []
        limitations: List[str] = list(ev.limitations or [])

        # 1. Prototype & Working Status
        if runtime_status == "healthy" or health_status == "passed":
            proto_score = 9.0 if failed_tests == 0 else 7.5
            proto_reason = (
                f"Application successfully launched on port {getattr(runtime_res, 'port', 'N/A')} "
                f"and passed HTTP health checks in the isolated sandbox environment."
            )
            strengths.append(f"Application booted cleanly and responded to HTTP health checks on port {getattr(runtime_res, 'port', 'N/A')}.")
            if ev.screenshotsCount > 0:
                strengths.append(f"Verified visual page rendering with {ev.screenshotsCount} sandbox screenshot(s).")
        elif build_status == "passed":
            proto_score = 6.5
            proto_reason = (
                "Project compiled and built cleanly, but either did not expose a runnable web server or process ended before health check."
            )
            strengths.append("Project built and packaged successfully without compilation errors.")
        elif build_status == "failed":
            proto_score = 2.0
            proto_reason = "Build command exited with errors. The application could not be compiled or bundled in the sandbox."
            risks.append("Build failure in sandbox environment: " + "; ".join(getattr(build_res, "errors", [])[:2]))
        else:
            proto_score = 4.0
            proto_reason = "Application execution was partially observed or skipped in current environment."

        # 2. Code Quality & Test Coverage
        if test_status == "passed" and total_tests > 0:
            test_score = 9.0
            test_reason = f"All {total_tests} automated tests passed cleanly in the sandbox runner."
            strengths.append(f"Automated test suite passed completely ({passed_tests}/{total_tests} passing).")
        elif total_tests > 0 and failed_tests > 0:
            pass_ratio = passed_tests / total_tests if total_tests > 0 else 0
            test_score = round(max(2.0, pass_ratio * 8.0), 1)
            test_reason = f"{failed_tests} of {total_tests} tests failed during automated test execution."
            risks.append(f"{failed_tests} automated test failure(s) detected during sandbox verification.")
        elif test_status == "no_tests_found":
            test_score = 5.0
            test_reason = "No automated tests were discovered in the submitted repository. Manual judge inspection is recommended."
            limitations.append("Automated test suite not found in submission repository.")
        else:
            test_score = 5.0
            test_reason = "Test framework was not executed or not configured."

        # 3. Technical Architecture
        if build_status == "passed":
            arch_score = 8.0
            arch_reason = f"Verified structure with detected runtime {ev.runtimeAdapter or 'Standard'}. Dependencies resolved and built."
        elif build_status == "failed":
            arch_score = 3.5
            arch_reason = "Dependency resolution or build configuration failed during packaging."
        else:
            arch_score = 6.0
            arch_reason = f"Detected ecosystem: {ev.language or 'Standard'} / {ev.framework or 'General'}."

        # 4. Problem Alignment
        align_score = 7.5
        align_reason = (
            f"Project '{req.project_title}' implements components relevant to the problem statement. "
            f"Judges should verify specific domain requirements."
        )

        overall_align = round((proto_score + test_score + arch_score + align_score) / 4.0, 1)

        suggestions = [
            CriterionSuggestionSchema(
                criterionName="Working Prototype & Functionality",
                suggestedScore=proto_score,
                maxScore=10.0,
                reasoning=proto_reason,
                confidence="high" if (runtime_status == "healthy" or build_status == "passed") else "medium",
                evidenceReferences=[f"build: {build_status}", f"runtime: {runtime_status}", f"health: {health_status}"],
                limitations="" if runtime_status == "healthy" else "Inaccessible services or missing environment variables may affect runtime.",
            ),
            CriterionSuggestionSchema(
                criterionName="Code Quality & Test Coverage",
                suggestedScore=test_score,
                maxScore=10.0,
                reasoning=test_reason,
                confidence="high" if total_tests > 0 else "medium",
                evidenceReferences=[f"testStatus: {test_status}", f"totalTests: {total_tests}", f"passedTests: {passed_tests}"],
                limitations="Unit tests reflect configured test runners only." if total_tests > 0 else "No test suite found in submission.",
            ),
            CriterionSuggestionSchema(
                criterionName="Technical Architecture & Implementation",
                suggestedScore=arch_score,
                maxScore=10.0,
                reasoning=arch_reason,
                confidence="medium",
                evidenceReferences=[f"adapter: {ev.runtimeAdapter}", f"buildExitCode: {getattr(build_res, 'exitCode', None)}"],
                limitations="",
            ),
            CriterionSuggestionSchema(
                criterionName="Problem Alignment & Innovation",
                suggestedScore=align_score,
                maxScore=10.0,
                reasoning=align_reason,
                confidence="medium",
                evidenceReferences=[f"techStack: {', '.join(req.tech_stack)}"],
                limitations="Human judge assessment needed for problem depth and creativity.",
            ),
        ]

        summary = (
            f"Execution completed for '{req.project_title}'. "
            f"Build status: {build_status.upper()}. "
            f"Automated tests: {test_status.upper()} ({passed_tests}/{total_tests} passed). "
            f"Application runtime: {runtime_status.upper()} with health check {health_status.upper()}. "
            f"{'Screenshots captured successfully.' if ev.screenshotsCount > 0 else ''}"
        )

        return CodeExecutionAnalysisResponse(
            status="completed",
            summary=summary,
            alignmentScore=overall_align,
            confidence="high" if (build_status == "passed" and runtime_status == "healthy") else "medium",
            criterionSuggestions=suggestions,
            observedStrengths=strengths,
            observedRisks=risks,
            limitationsAndMissingEvidence=limitations,
        )


code_execution_analyzer = CodeExecutionAnalyzer()
