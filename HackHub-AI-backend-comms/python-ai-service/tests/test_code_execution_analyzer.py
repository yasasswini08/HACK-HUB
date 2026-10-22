"""
Unit and integration tests for Code Execution Analyzer in Python AI Service.
"""
import pytest
from app.schemas.code_execution import (
    CodeExecutionAnalysisRequest,
    ExecutionEvidenceSchema,
    BuildSummarySchema,
    TestSummarySchema,
    RuntimeSummarySchema,
)
from app.services.code_execution_analyzer import code_execution_analyzer


@pytest.mark.asyncio
async def test_code_execution_analyzer_passing_fullstack():
    req = CodeExecutionAnalysisRequest(
        hackathon_id="hack-1",
        round_id="round-2",
        round_number=2,
        team_id="team-1",
        submission_id="sub-1",
        project_title="EcoTrack Carbon Tracker",
        project_description="Real-time carbon footprint tracker with Vite React frontend and Express backend.",
        problem_statement={
            "title": "Sustainable Future & Carbon Reduction",
            "description": "Build an interactive platform to calculate and reduce emissions."
        },
        tech_stack=["React", "TypeScript", "Vite", "Node.js"],
        execution_evidence=ExecutionEvidenceSchema(
            runtimeAdapter="NodeJsViteAdapter",
            language="TypeScript",
            framework="React/Vite",
            packageManager="npm",
            buildResult=BuildSummarySchema(
                status="passed",
                command="npm run build",
                durationMs=1200,
                exitCode=0,
                outputSummary="dist/ built successfully in 1.2s",
            ),
            testResult=TestSummarySchema(
                status="passed",
                command="npm test",
                total=5,
                passed=5,
                failed=0,
                skipped=0,
                framework="vitest",
                exitCode=0,
            ),
            runtimeResult=RuntimeSummarySchema(
                status="healthy",
                port=5173,
                healthCheckStatus="passed",
                reachabilityUrl="http://127.0.0.1:5173",
                startupDurationMs=800,
                exitCode=0,
            ),
            screenshotsCount=1,
            limitations=[],
        ),
    )

    res = await code_execution_analyzer.analyze_execution(req)

    assert res.status == "completed"
    assert res.alignmentScore is not None
    assert res.alignmentScore >= 7.0
    assert len(res.criterionSuggestions) >= 3
    assert any("Prototype" in c.criterionName for c in res.criterionSuggestions)
    assert any("Code Quality" in c.criterionName for c in res.criterionSuggestions)
    assert "advisory" in res.disclaimer.lower()


@pytest.mark.asyncio
async def test_code_execution_analyzer_failed_build_and_no_tests():
    req = CodeExecutionAnalysisRequest(
        hackathon_id="hack-2",
        team_id="team-2",
        submission_id="sub-2",
        project_title="Broken App",
        project_description="Demo application that fails to build.",
        problem_statement={"title": "General App"},
        tech_stack=["Node.js"],
        execution_evidence=ExecutionEvidenceSchema(
            runtimeAdapter="NodeJsExpressAdapter",
            language="JavaScript",
            framework="Express",
            packageManager="npm",
            buildResult=BuildSummarySchema(
                status="failed",
                command="npm run build",
                durationMs=500,
                exitCode=1,
                errors=["SyntaxError: Unexpected token import in index.js:10"],
            ),
            testResult=TestSummarySchema(
                status="no_tests_found",
                command="",
                total=0,
                passed=0,
                failed=0,
            ),
            runtimeResult=RuntimeSummarySchema(
                status="failed",
                healthCheckStatus="failed",
            ),
            screenshotsCount=0,
            limitations=["No test script defined in package.json"],
        ),
    )

    res = await code_execution_analyzer.analyze_execution(req)

    assert res.status == "completed"
    # Working prototype score should be low due to build failure
    proto_crit = next(c for c in res.criterionSuggestions if "Prototype" in c.criterionName)
    assert proto_crit.suggestedScore <= 4.0
    assert len(res.observedRisks) > 0
