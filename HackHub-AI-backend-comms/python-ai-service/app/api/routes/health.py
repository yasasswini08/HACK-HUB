from fastapi import APIRouter
from app.core.config import settings

router = APIRouter()

@router.get("/health")
def health_check():
    return {
        "status": "healthy",
        "service": settings.PROJECT_NAME,
        "version": settings.VERSION,
        "llm_configured": bool(settings.GEMINI_API_KEY or settings.OPENAI_API_KEY or settings.GROQ_API_KEY)
    }
