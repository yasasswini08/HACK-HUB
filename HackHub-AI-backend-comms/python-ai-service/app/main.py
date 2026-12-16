from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from app.core.config import settings
from app.api.routes import (
    health,
    problem_analysis,
    criteria,
    screening,
    originality,
    ranking,
    autonomous_eval,
    extra,
    code_execution,
)
from app.api.routes import multi_agent_eval
from app.api.routes import idea_eval
from app.api.routes import round2_eval

app = FastAPI(
    title=settings.PROJECT_NAME,
    version=settings.VERSION,
    description="Python evaluation, criteria generation, code similarity, and ranking engine for HackHub AI."
)

# CORS Middleware
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Register Routers
app.include_router(health.router, tags=["Health"])
app.include_router(health.router, prefix=f"{settings.API_V1_STR}", tags=["Health"])
app.include_router(problem_analysis.router, prefix=f"{settings.API_V1_STR}/problem", tags=["Problem Analysis"])
app.include_router(criteria.router, prefix=f"{settings.API_V1_STR}/criteria", tags=["Criteria Engine"])
app.include_router(screening.router, prefix=f"{settings.API_V1_STR}/screening", tags=["Screening Engine"])
app.include_router(originality.router, prefix=f"{settings.API_V1_STR}/originality", tags=["Originality & Similarity"])
app.include_router(ranking.router, prefix=f"{settings.API_V1_STR}/ranking", tags=["Ranking & Finalists"])
app.include_router(autonomous_eval.router, prefix=f"{settings.API_V1_STR}/autonomous-eval", tags=["Autonomous Evaluation Agent"])
app.include_router(multi_agent_eval.router, prefix=f"{settings.API_V1_STR}/multi-agent-eval", tags=["Multi-Agent Evaluation"])
app.include_router(idea_eval.router, tags=["Idea Evaluation"])
app.include_router(code_execution.router, prefix=f"{settings.API_V1_STR}/code-execution", tags=["Code Execution Analysis"])
app.include_router(round2_eval.router, prefix=f"{settings.API_V1_STR}/round2-eval", tags=["Round 2 AI Evaluation"])
app.include_router(extra.judge_accounts_router, prefix="/api/judge-accounts", tags=["Judge Accounts"])
app.include_router(extra.judge_accounts_router, prefix=f"{settings.API_V1_STR}/judge-accounts", tags=["Judge Accounts"])

if __name__ == "__main__":
    import os
    import uvicorn
    port = int(os.environ.get("PORT", settings.PORT))
    host = os.environ.get("HOST", settings.HOST)
    uvicorn.run("app.main:app", host=host, port=port, reload=False)
