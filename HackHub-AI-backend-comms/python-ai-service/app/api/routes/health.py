from fastapi import APIRouter
from app.core.config import settings

router = APIRouter()


def _probe_document_extractors():
    pptx_supported = False
    pptx_version = None
    try:
        import pptx  # type: ignore
        pptx_supported = True
        pptx_version = getattr(pptx, "__version__", "installed")
    except Exception:
        pptx_supported = False

    pdf_supported = False
    try:
        import pypdf  # type: ignore
        pdf_supported = True
    except Exception:
        pdf_supported = False

    return {
        "pptx_supported": pptx_supported,
        "pptx_library": "python-pptx" if pptx_supported else None,
        "pptx_version": pptx_version,
        "pdf_library_supported": pdf_supported,
    }


@router.get("/health")
def health_check():
    extractors = _probe_document_extractors()
    grok_configured = bool(
        getattr(settings, "GROK_API_KEY", None)
        or getattr(settings, "XAI_API_KEY", None)
    )
    return {
        "status": "healthy",
        "service": settings.PROJECT_NAME,
        "version": settings.VERSION,
        "llm_configured": bool(
            settings.GEMINI_API_KEY or settings.OPENAI_API_KEY or settings.GROQ_API_KEY or grok_configured
        ),
        **extractors,
    }
