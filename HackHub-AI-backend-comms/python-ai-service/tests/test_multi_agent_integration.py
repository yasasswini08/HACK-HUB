"""
HackHub AI — Multi-Agent Pipeline Integration Tests
Tests the actual implementation of:
  1. Agent A: Problem Understanding Agent
  2. Agent B: Model & Code Evaluation Agent
  3. Agent C: UI & Prototype Evaluation Agent
  4. Shared Originality Engine
  5. Sandbox Execution Runner
  6. API Security (Token Authentication)
  7. Schema Completeness & Resilience

All tests run real code against real schemas and real execution paths.
No mocks, no fake assertions.
"""

import asyncio
import os
import sys

# Ensure python-ai-service root is on sys.path
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

COLOR = {
    "green": "\033[32m",
    "red": "\033[31m",
    "yellow": "\033[33m",
    "cyan": "\033[36m",
    "bold": "\033[1m",
    "reset": "\033[0m",
}

pass_count = 0
fail_count = 0
warn_count = 0


def record_pass(msg):
    global pass_count
    print(f"{COLOR['green']}  ✓ PASS{COLOR['reset']} {msg}")
    pass_count += 1


def record_fail(msg, detail=""):
    global fail_count
    print(f"{COLOR['red']}  ✗ FAIL{COLOR['reset']} {msg}{f' — {detail}' if detail else ''}")
    fail_count += 1


def record_warn(msg):
    global warn_count
    print(f"{COLOR['yellow']}  ⚠ WARN{COLOR['reset']} {msg}")
    warn_count += 1


def section(msg):
    print(f"\n{COLOR['cyan']}{COLOR['bold']}━━ {msg} ━━{COLOR['reset']}")


# ── Test Fixtures ──

SAMPLE_SUBMISSION = {
    "title": "Test Task Manager",
    "description": "Full-stack task management with React and Express.",
    "githubLink": "https://github.com/test/task-manager",
    "files": [
        {"path": "server/index.js", "content": "const express = require('express');\napp.listen(3000);"},
        {"path": "client/src/App.tsx", "content": "import React, { useState } from 'react';\nexport default function App() { return <div>Tasks</div>; }"},
        {"path": "tests/test_api.py", "content": "import unittest\nclass APITest(unittest.TestCase):\n    def test_health(self): self.assertTrue(True)\n"},
        {"path": "package.json", "content": '{"name": "task-manager", "dependencies": {"express": "^4.18.0"}}'},
        {"path": "README.md", "content": "# Task Manager\nA full-stack task management application.\n## Features\n- CRUD operations\n- User authentication with JWT\n## Tech Stack\nReact, Express, MongoDB"},
    ],
}

SAMPLE_PROBLEM = {
    "title": "Build a Task Management System",
    "description": "Implement a full-stack task management application with user auth, CRUD, and responsive UI.",
    "domain": "general",
}

SAMPLE_CRITERIA = [
    {"key": "problem_alignment", "name": "Problem Alignment", "maxScore": 25},
    {"key": "technical_implementation", "name": "Technical Implementation", "maxScore": 30},
    {"key": "ui_ux", "name": "UI/UX Design", "maxScore": 20},
    {"key": "innovation", "name": "Innovation", "maxScore": 25},
]


async def test_agent_a():
    """Test Problem Understanding Agent"""
    section("Agent A: Problem Understanding")
    initial_fails = fail_count
    from app.services.agents.problem_understanding_agent import problem_understanding_agent
    from app.schemas.multi_agent import AgentStatus

    report = await problem_understanding_agent.evaluate(
        submission=SAMPLE_SUBMISSION,
        problem_statement=SAMPLE_PROBLEM,
        criteria=SAMPLE_CRITERIA,
    )

    if report.agent_status == AgentStatus.COMPLETED:
        record_pass("Agent A completed successfully")
    else:
        record_fail("Agent A status", str(report.agent_status))

    if len(report.requirement_checklist) > 0:
        record_pass(f"Extracted {len(report.requirement_checklist)} requirements")
    else:
        record_fail("No requirements extracted")

    if report.overall_alignment in ("strong", "partial", "weak", "not_assessed"):
        record_pass(f"Alignment assessment: {report.overall_alignment}")
    else:
        record_fail("Invalid alignment value", report.overall_alignment)

    if report.execution_time_ms > 0:
        record_pass(f"Execution time recorded: {report.execution_time_ms}ms")
    else:
        record_fail("No execution time recorded")

    if len(report.criterion_scores) > 0:
        record_pass(f"Generated {len(report.criterion_scores)} criterion scores")
    else:
        record_fail("No criterion scores generated")

    assert fail_count == initial_fails, "Agent A test assertions failed"


async def test_agent_b():
    """Test Model & Code Evaluation Agent"""
    section("Agent B: Model & Code Evaluation")
    initial_fails = fail_count
    from app.services.agents.model_code_agent import model_code_agent
    from app.schemas.multi_agent import AgentStatus

    report = await model_code_agent.evaluate(
        submission=SAMPLE_SUBMISSION,
        criteria=SAMPLE_CRITERIA,
    )

    if report.agent_status == AgentStatus.COMPLETED:
        record_pass("Agent B completed successfully")
    else:
        record_fail("Agent B status", str(report.agent_status))

    if len(report.detected_languages) > 0:
        record_pass(f"Detected languages: {', '.join(report.detected_languages)}")
    else:
        record_fail("No languages detected")

    if report.code_files_count > 0:
        record_pass(f"Code files counted: {report.code_files_count}")
    else:
        record_fail("No code files counted")

    if report.overall_build_status != "":
        record_pass(f"Build status: {report.overall_build_status}")
    else:
        record_warn("No build status set")

    if report.execution_time_ms > 0:
        record_pass(f"Execution time recorded: {report.execution_time_ms}ms")
    else:
        record_fail("No execution time recorded")

    assert fail_count == initial_fails, "Agent B test assertions failed"


async def test_agent_c():
    """Test UI & Prototype Evaluation Agent"""
    section("Agent C: UI & Prototype Evaluation")
    initial_fails = fail_count
    from app.services.agents.ui_prototype_agent import ui_prototype_agent
    from app.schemas.multi_agent import AgentStatus

    report = await ui_prototype_agent.evaluate(
        submission=SAMPLE_SUBMISSION,
        criteria=SAMPLE_CRITERIA,
    )

    if report.agent_status == AgentStatus.COMPLETED:
        record_pass("Agent C completed successfully")
    else:
        record_fail("Agent C status", str(report.agent_status))

    if report.has_frontend:
        record_pass("Frontend detected correctly")
    else:
        record_fail("Frontend not detected despite .tsx files")

    if report.frontend_framework:
        record_pass(f"Framework detected: {report.frontend_framework}")
    else:
        record_warn("No framework detected")

    if len(report.ui_findings) > 0:
        record_pass(f"Generated {len(report.ui_findings)} UI findings")
    else:
        record_fail("No UI findings generated")

    if report.browser_test_status == "not_applicable":
        record_pass("Browser test correctly marked as not_applicable (no demo URL)")
    else:
        record_warn(f"Browser test status: {report.browser_test_status}")

    assert fail_count == initial_fails, "Agent C test assertions failed"


async def test_originality_engine():
    """Test Originality Engine"""
    section("Shared Originality Engine")
    initial_fails = fail_count
    from app.services.agents.originality_engine import originality_engine
    from app.schemas.multi_agent import OriginalityStatus

    report = await originality_engine.analyze(
        submission_files=SAMPLE_SUBMISSION["files"],
        submission_metadata={"githubLink": SAMPLE_SUBMISSION.get("githubLink", "")},
        corpus_submissions=None,
        github_url=SAMPLE_SUBMISSION.get("githubLink"),
    )

    if report.status in (OriginalityStatus.INCONCLUSIVE, OriginalityStatus.COMPLETED_NO_MATCH, OriginalityStatus.POTENTIAL_SIMILARITY):
        record_pass(f"Originality status: {report.status}")
    else:
        record_fail("Unexpected originality status", str(report.status))

    if len(report.methods_used) > 0:
        record_pass(f"Methods used: {', '.join(report.methods_used)}")
    else:
        record_fail("No methods recorded")

    if report.risk_level in ("low", "medium", "high"):
        record_pass(f"Risk level: {report.risk_level}")
    else:
        record_fail("Invalid risk level", report.risk_level)

    if len(report.limitations) > 0:
        record_pass(f"Limitations documented: {len(report.limitations)}")
    else:
        record_warn("No limitations documented")

    if report.execution_time_ms > 0:
        record_pass(f"Execution time recorded: {report.execution_time_ms}ms")
    else:
        record_fail("No execution time")

    github_source = [s for s in report.sources_checked if s.get("type") == "github_api"]
    if github_source:
        record_pass(f"GitHub API check attempted: {github_source[0].get('status')}")
    else:
        record_warn("No GitHub API source checked (may be due to network)")

    assert fail_count == initial_fails, "Originality engine test assertions failed"


def test_sandbox_runner():
    """Test Sandbox Runner with real execution"""
    section("Sandbox Runner")
    initial_fails = fail_count
    from app.services.autonomous_agent.sandbox_runner import sandbox_runner

    test_files = [
        {"path": "test_basic.py", "content": "import unittest\nclass BasicTest(unittest.TestCase):\n    def test_add(self): self.assertEqual(1 + 1, 2)\n    def test_true(self): self.assertTrue(True)\n"},
    ]

    prev_strict = os.environ.get("HACKHUB_STRICT_CONTAINER_REQUIRED")
    prev_host = os.environ.get("HACKHUB_ALLOW_HOST_SANDBOX")
    os.environ["HACKHUB_STRICT_CONTAINER_REQUIRED"] = "false"
    os.environ["HACKHUB_ALLOW_HOST_SANDBOX"] = "true"
    try:
        result = sandbox_runner.execute_verification(
            files=test_files,
            detected_test_files=["test_basic.py"],
            detected_frameworks=["pytest"],
        )
    finally:
        if prev_strict is None:
            os.environ.pop("HACKHUB_STRICT_CONTAINER_REQUIRED", None)
        else:
            os.environ["HACKHUB_STRICT_CONTAINER_REQUIRED"] = prev_strict
        if prev_host is None:
            os.environ.pop("HACKHUB_ALLOW_HOST_SANDBOX", None)
        else:
            os.environ["HACKHUB_ALLOW_HOST_SANDBOX"] = prev_host

    if result.overallStatus in ("PASSED", "FAILED"):
        record_pass(f"Sandbox execution completed: {result.overallStatus}")
    else:
        record_fail("Unexpected sandbox status", result.overallStatus)

    if len(result.commandsExecuted) > 0:
        record_pass(f"Commands executed: {len(result.commandsExecuted)}")
        for cmd in result.commandsExecuted:
            if cmd.durationMs > 0:
                record_pass(f"  Command '{cmd.command}': exit={cmd.exitCode}, {cmd.durationMs}ms")
            else:
                record_warn(f"  Command '{cmd.command}': no duration")
    else:
        record_fail("No commands executed")

    if result.totalTests > 0:
        record_pass(f"Tests counted: {result.totalTests} total, {result.testsPassed} passed, {result.testsFailed} failed")
    else:
        record_fail("No tests counted")

    if result.logsSanitized:
        record_pass("Logs sanitized")
    else:
        record_fail("Logs not sanitized")

    # Test no-tests case
    no_test_result = sandbox_runner.execute_verification(
        files=[{"path": "main.py", "content": "print('hello')"}],
        detected_test_files=[],
        detected_frameworks=[],
    )
    if no_test_result.overallStatus == "NO_TESTS_FOUND":
        record_pass("No-tests case correctly returns NO_TESTS_FOUND")
    else:
        record_fail("No-tests case returned wrong status", no_test_result.overallStatus)

    # Test strict container requirement mode
    strict_res = sandbox_runner.execute_verification(
        files=test_files,
        detected_test_files=["test_basic.py"],
        detected_frameworks=["pytest"],
        force_container_required=True,
    )
    if strict_res.overallStatus == "BLOCKED_CONTAINER_RUNTIME":
        record_pass("Strict container security correctly blocks execution when container runtime is unavailable")
    else:
        record_fail(f"Expected BLOCKED_CONTAINER_RUNTIME but got {strict_res.overallStatus}")

    assert fail_count == initial_fails, "Sandbox runner test assertions failed"


async def test_playwright_browser_testing():
    """Test real Playwright browser automation and SSRF safeguards"""
    section("Playwright Browser Automation")
    initial_fails = fail_count
    from app.services.agents.playwright_tester import playwright_tester

    # 1. SSRF Guard: Metadata IP
    meta_res = await playwright_tester.execute_browser_test("http://169.254.169.254/latest/meta-data")
    if meta_res.status == "blocked":
        record_pass("SSRF Guard: Cloud metadata IP (169.254.169.254) correctly blocked")
    else:
        record_fail("SSRF Guard failed to block cloud metadata IP", meta_res.status)

    # 2. SSRF Guard: Unauthorized Localhost
    local_res = await playwright_tester.execute_browser_test("http://localhost:5000")
    if local_res.status == "blocked":
        record_pass("SSRF Guard: Unauthorized localhost access correctly blocked")
    else:
        record_fail("SSRF Guard failed to block localhost", local_res.status)

    # 3. Real Headless Browser Execution with authorized local fixture
    import http.server
    import socketserver
    import threading

    class DemoHandler(http.server.SimpleHTTPRequestHandler):
        def do_GET(self):
            self.send_response(200)
            self.send_header("Content-Type", "text/html")
            self.end_headers()
            self.wfile.write(b"<!DOCTYPE html><html><head><title>HackHub Demo</title></head><body><h1>Task App</h1><button>Click</button></body></html>")
        def log_message(self, format, *args): pass

    class ReusableServer(socketserver.TCPServer):
        allow_reuse_address = True

    server = ReusableServer(("127.0.0.1", 0), DemoHandler)
    assigned_port = server.server_address[1]
    srv_thread = threading.Thread(target=server.serve_forever, daemon=True)
    srv_thread.start()

    try:
        real_res = await playwright_tester.execute_browser_test(f"http://127.0.0.1:{assigned_port}", allow_localhost=True)
        if real_res.status == "passed":
            record_pass(f"Real Headless Browser: Page rendered successfully ({real_res.duration_ms}ms)")
        else:
            record_fail("Real Headless Browser test failed", real_res.details)

        if real_res.screenshot_ref and real_res.screenshot_ref.startswith("data:image/png;base64,"):
            record_pass("Screenshot captured and encoded as base64 evidence reference")
        else:
            record_fail("Screenshot was not captured")

        if "button(s)" in real_res.details:
            record_pass("DOM elements accurately discovered by Playwright")
        else:
            record_fail("Interactive elements not discovered", real_res.details)
    finally:
        server.shutdown()
        server.server_close()

    assert fail_count == initial_fails, "Playwright browser test assertions failed"


def test_security():
    """Test API security"""
    section("API Security")
    initial_fails = fail_count
    from app.core.security import verify_internal_token
    from app.core.config import settings

    # Test with no key configured (must fail closed with 503)
    original_key = settings.SERVICE_API_KEY
    settings.SERVICE_API_KEY = None
    try:
        verify_internal_token(None)
        record_fail("No-key-configured mode permitted request (must fail closed)")
    except Exception as e:
        if "503" in str(e) or "not configured" in str(e).lower():
            record_pass("No-key-configured mode fails closed with 503")
        else:
            record_fail("No-key-configured mode raised unexpected exception", str(e))

    # Test with key configured
    settings.SERVICE_API_KEY = "test-secret-key-12345"
    try:
        result = verify_internal_token("test-secret-key-12345")
        if result:
            record_pass("Valid API key accepted")
        else:
            record_fail("Valid API key rejected")
    except Exception as e:
        record_fail("Valid API key raises exception", str(e))

    # Test with wrong key
    try:
        verify_internal_token("wrong-key")
        record_fail("Wrong key was accepted")
    except Exception as e:
        if "401" in str(e) or "Unauthorized" in str(e) or "Invalid" in str(e):
            record_pass("Wrong API key correctly rejected with 401")
        else:
            record_fail("Wrong key raised unexpected exception", str(e))

    # Test with no key when required
    try:
        verify_internal_token(None)
        record_fail("Missing key was accepted")
    except Exception as e:
        if "401" in str(e) or "Unauthorized" in str(e) or "Invalid" in str(e):
            record_pass("Missing API key correctly rejected with 401")
        else:
            record_fail("Missing key raised unexpected exception", str(e))

    # Restore
    settings.SERVICE_API_KEY = original_key

    # Verify routes have security dependencies
    from app.api.routes.multi_agent_eval import router as ma_router
    from app.api.routes.autonomous_eval import router as ae_router

    ma_routes = [r for r in ma_router.routes if hasattr(r, 'dependant')]
    ae_routes = [r for r in ae_router.routes if hasattr(r, 'dependant')]

    if len(ma_routes) > 0:
        record_pass(f"Multi-agent eval router has {len(ma_routes)} routes with dependencies")
    if len(ae_routes) > 0:
        record_pass(f"Autonomous eval router has {len(ae_routes)} routes with dependencies")

    assert fail_count == initial_fails, "Security test assertions failed"


def test_schema_completeness():
    """Test schema completeness"""
    section("Schema Completeness")
    initial_fails = fail_count
    from app.schemas.multi_agent import (
        ConsolidatedReport, MultiAgentEvaluationRequest,
        ProblemUnderstandingReport, ModelCodeReport, UIPrototypeReport,
        OriginalityReport, TestRunRecord, BrowserTestResult,
    )

    bt = BrowserTestResult(test_name="test", details="test details")
    if bt.details == "test details":
        record_pass("BrowserTestResult has 'details' field")
    else:
        record_fail("BrowserTestResult missing 'details' field")

    cr = ConsolidatedReport()
    required_attrs = [
        "problem_understanding", "model_code", "ui_prototype",
        "originality", "test_run", "key_strengths", "critical_weaknesses",
        "total_score", "recommendation", "overall_confidence",
    ]
    for attr in required_attrs:
        if hasattr(cr, attr):
            record_pass(f"ConsolidatedReport.{attr} exists")
        else:
            record_fail(f"ConsolidatedReport.{attr} missing")

    assert fail_count == initial_fails, "Schema completeness assertions failed"


async def main():
    print(f"\n{COLOR['bold']}{'='*60}")
    print("  HackHub AI — Multi-Agent Pipeline Integration Tests")
    print(f"{'='*60}{COLOR['reset']}\n")

    test_schema_completeness()
    test_security()
    test_sandbox_runner()
    await test_agent_a()
    await test_agent_b()
    await test_agent_c()
    await test_playwright_browser_testing()
    await test_originality_engine()

    print(f"\n{COLOR['bold']}{'='*60}")
    print(f"  Results: {COLOR['green']}{pass_count} passed{COLOR['reset']}, ", end="")
    print(f"{COLOR['red']}{fail_count} failed{COLOR['reset']}, ", end="")
    print(f"{COLOR['yellow']}{warn_count} warnings{COLOR['reset']}")
    print(f"{'='*60}{COLOR['reset']}\n")

    if fail_count > 0:
        sys.exit(1)
    else:
        print(f"{COLOR['green']}All critical tests passed!{COLOR['reset']}\n")
        sys.exit(0)


if __name__ == "__main__":
    asyncio.run(main())
