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
    import shutil

    extractors = _probe_document_extractors()
    grok_configured = bool(
        getattr(settings, "GROK_API_KEY", None)
        or getattr(settings, "XAI_API_KEY", None)
    )
    ocr_enabled = bool(getattr(settings, "OCR_ENABLED", True)) and (
        str(getattr(settings, "OCR_PROVIDER", "gemini") or "gemini").lower() != "disabled"
    )
    ocr_gemini_configured = bool(getattr(settings, "GEMINI_API_KEY", None))
    ocr_tesseract_installed = bool(shutil.which("pdftoppm") and shutil.which("tesseract"))
    ocr_model = getattr(settings, "OCR_GEMINI_MODEL", None) or getattr(settings, "GEMINI_MODEL", "")
    return {
        "status": "healthy",
        "service": settings.PROJECT_NAME,
        "version": settings.VERSION,
        "llm_configured": bool(
            settings.GEMINI_API_KEY or settings.OPENAI_API_KEY or settings.GROQ_API_KEY or grok_configured
        ),
        "ocr_enabled": ocr_enabled,
        "ocr_provider": str(getattr(settings, "OCR_PROVIDER", "gemini")),
        "ocr_gemini_configured": ocr_gemini_configured,
        "ocr_model": ocr_model,
        "ocr_tesseract_installed": ocr_tesseract_installed,
        "max_pptx_zip_entries": int(getattr(settings, "MAX_PPTX_ZIP_ENTRIES", 5000)),
        "max_pptx_slides": int(getattr(settings, "MAX_PPTX_SLIDES", 30)),
        "max_pptx_entry_bytes": int(getattr(settings, "MAX_PPTX_ENTRY_BYTES", 25 * 1024 * 1024)),
        "max_pptx_total_uncompressed_bytes": int(getattr(settings, "MAX_PPTX_TOTAL_UNCOMPRESSED_BYTES", 100 * 1024 * 1024)),
        **extractors,
    }
