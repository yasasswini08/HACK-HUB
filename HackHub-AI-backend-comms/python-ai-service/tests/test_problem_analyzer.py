import pytest
from app.schemas.problem import ProblemAnalysisRequest
from app.services.problem_analyzer import problem_analyzer

@pytest.mark.asyncio
async def test_medical_ai_problem_analysis():
    req = ProblemAnalysisRequest(
        title="AI Pulmonary Disease Screening",
        problemStatement="Develop a convolutional neural network for clinical screening of pneumonia and tuberculosis from chest X-ray scans with high sensitivity and clinical validation.",
        domain="Healthcare",
        hackathonType="model"
    )
    res = await problem_analyzer.analyze_problem(req)
    assert res.domain == "medical"
    assert len(res.suggestedCriteria) >= 4
    # Check that medical metrics are suggested
    keys = [c.key for c in res.suggestedCriteria]
    assert "accuracy" in keys or "methodology" in keys
    # Check weights sum to 100
    assert sum(c.weight for c in res.suggestedCriteria) == 100

@pytest.mark.asyncio
async def test_frontend_problem_analysis():
    req = ProblemAnalysisRequest(
        title="Accessible Interactive Financial Dashboard",
        problemStatement="Build a responsive frontend web application with high performance micro-interactions, dark mode, smooth charts animations, and WCAG AAA compliance.",
        domain="Frontend",
        hackathonType="frontend"
    )
    res = await problem_analyzer.analyze_problem(req)
    assert res.domain == "frontend"
    keys = [c.key for c in res.suggestedCriteria]
    assert "ui_responsiveness" in keys or "animation_quality" in keys or "accessibility" in keys
    assert sum(c.weight for c in res.suggestedCriteria) == 100
