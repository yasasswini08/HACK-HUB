"""
HackHub AI — Multi-Agent Evaluation Services Package.
Three specialized agents + shared originality engine + orchestrator.
"""
from app.services.agents.problem_understanding_agent import (
    problem_understanding_agent,
    ProblemUnderstandingAgent,
)
from app.services.agents.model_code_agent import (
    model_code_agent,
    ModelCodeAgent,
)
from app.services.agents.ui_prototype_agent import (
    ui_prototype_agent,
    UIPrototypeAgent,
)
from app.services.agents.originality_engine import (
    originality_engine,
    OriginalityEngine,
)
from app.services.agents.orchestrator import (
    multi_agent_orchestrator,
    MultiAgentOrchestrator,
)

__all__ = [
    "problem_understanding_agent",
    "ProblemUnderstandingAgent",
    "model_code_agent",
    "ModelCodeAgent",
    "ui_prototype_agent",
    "UIPrototypeAgent",
    "originality_engine",
    "OriginalityEngine",
    "multi_agent_orchestrator",
    "MultiAgentOrchestrator",
]
