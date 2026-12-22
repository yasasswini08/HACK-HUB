from pydantic_settings import BaseSettings, SettingsConfigDict
from typing import Any, Dict, List, Optional
import logging
import os

_config_logger = logging.getLogger(__name__)


class Settings(BaseSettings):
    PROJECT_NAME: str = "HackHub AI Python Evaluation Engine"
    VERSION: str = "1.0.0"
    API_V1_STR: str = "/api/v1"
    PORT: int = 8000
    HOST: str = "0.0.0.0"
    
    # Internal service auth token
    SERVICE_API_KEY: Optional[str] = None
    
    # Optional LLM configurations (Gemini, OpenAI, Groq, Anthropic, xAI Grok)
    GEMINI_API_KEY: Optional[str] = None
    OPENAI_API_KEY: Optional[str] = None
    GROQ_API_KEY: Optional[str] = None
    ANTHROPIC_API_KEY: Optional[str] = None
    GROK_API_KEY: Optional[str] = None
    XAI_API_KEY: Optional[str] = None
    GEMINI_MODEL: str = "gemini-flash-latest"
    DEFAULT_LLM_PROVIDER: str = "gemini"

    # Managed Multimodal OCR Configuration (Gemini Vision primary + optional Tesseract fallback)
    OCR_ENABLED: bool = True
    OCR_PROVIDER: str = "gemini"                          # "gemini" | "auto" | "tesseract" | "disabled"
    OCR_GEMINI_MODEL: Optional[str] = None                  # Defaults to GEMINI_MODEL ("gemini-3.1-flash-lite")
    OCR_CONNECT_TIMEOUT_SECONDS: float = 5.0                # TCP/TLS connect timeout for Gemini Vision API
    OCR_TIMEOUT_SECONDS: float = 25.0                       # Per Gemini OCR request read timeout
    OCR_MIN_VIABLE_REQUEST_SECONDS: float = 6.0             # Minimum remaining doc budget needed to start/retry a request
    OCR_DOC_TOTAL_TIMEOUT_SECONDS: float = 90.0             # End-to-end OCR wall-clock budget per document
    OCR_MAX_RETRIES: int = 2                                # Exponential backoff retries on 429/5xx/timeouts
    OCR_RETRY_BASE_SECONDS: float = 0.75                    # Base delay for exponential backoff
    OCR_RETRY_MAX_BACKOFF_SECONDS: float = 8.0              # Upper bound on any single retry/Retry-After sleep
    OCR_MAX_PDF_PAGES: int = 20                             # Max PDF pages sent to OCR per document
    OCR_MAX_PPTX_SLIDES: int = 30                           # Max PPTX slides sent to OCR per presentation
    OCR_MAX_IMAGES_PER_SLIDE: int = 4                       # Max embedded images extracted per PPTX slide
    OCR_MAX_TOTAL_IMAGES: int = 30                          # Max normalized images sent per PPTX deck
    OCR_MAX_IMAGE_DIMENSION: int = 1280                     # Max pixel width/height after Pillow resize
    OCR_MAX_IMAGE_BYTES: int = 4 * 1024 * 1024              # Max normalized image size for OCR payload
    OCR_PREFER_JPEG: bool = True                            # Prefer compact JPEG over multi-MB PNG for Vision OCR payloads
    OCR_JPEG_QUALITY: int = 82                              # Balanced JPEG quality for high legibility + low payload size
    OCR_MIN_IMAGE_EDGE_PX: int = 24                         # Skip degenerate tiny decorative strips/spacers < 24px
    OCR_MAX_BATCH_PAYLOAD_BYTES: int = 3 * 1024 * 1024      # Max mini-PDF / image batch payload per API call
    OCR_MAX_BATCH_PARTS: int = 4                            # Max image parts batched per Gemini Vision call
    OCR_PDF_BATCH_SIZE: int = 3                             # Max PDF pages batched into one Gemini Vision call
    OCR_PPTX_BATCH_SIZE: int = 3                            # Max PPTX slides batched into one Gemini Vision call
    OCR_MAX_CONCURRENT_REQUESTS: int = 2                    # Bounded concurrent OCR calls per document
    OCR_DATA_DISCLOSURE_ACCEPTED: bool = True               # Policy flag guarding external Vision transmission

    # Memory & payload safety limits (tuned for Render 512 MB RAM deployments)
    MAX_REQUEST_BODY_BYTES: int = 30 * 1024 * 1024          # 30 MB HTTP JSON body cap (20 MB file base64 + overhead)
    MAX_UPLOAD_FILE_BYTES: int = 20 * 1024 * 1024           # 20 MB decoded PDF/PPT/PPTX cap
    MAX_CONCURRENT_EXTRACTIONS: int = 1                     # Serialize heavy deck extraction on constrained RAM
    MAX_EXTRACTION_QUEUE_DEPTH: int = 4                     # Strict queue bound for Render 512 MB deployments
    BINARY_SPOOL_THRESHOLD_BYTES: int = 512 * 1024          # Spill >= 512 KB binaries to temp disk while queued
    EXTRACTION_QUEUE_TIMEOUT_SECONDS: float = 30.0          # Fail fast with 503 if extraction slot wait exceeds cap
    HEAVY_REQUEST_THRESHOLD_BYTES: int = 512 * 1024         # Gate >512 KB requests before full buffering/JSON decode
    MAX_CONCURRENT_HEAVY_REQUESTS: int = 1                  # Allow 1 active heavy body parse/eval in heap at once
    MAX_HEAVY_REQUEST_QUEUE_DEPTH: int = 4                  # Bound unread queued heavy connections before 503
    HEAVY_REQUEST_TIMEOUT_SECONDS: float = 30.0             # Wait timeout for heavy admission slot
    MAX_HEAVY_ACTIVE_MEMORY_BYTES: int = 128 * 1024 * 1024  # Active heavy working-set budget (~128 MB)
    MAX_PPTX_ZIP_ENTRIES: int = 5000                        # Supports complex PPTX (Canva/fonts/charts/images) while capping archive floods
    MAX_PPTX_SLIDES: int = 30                               # Max slides extracted/evaluated per PPTX deck
    MAX_PPTX_ENTRY_BYTES: int = 25 * 1024 * 1024            # Max uncompressed size per single archive member (25 MB)
    MAX_PPTX_TOTAL_UNCOMPRESSED_BYTES: int = 100 * 1024 * 1024  # Max cumulative uncompressed PPTX archive size (100 MB)
    MAX_PPTX_COMPRESSION_RATIO: float = 100.0               # Single-entry compression ratio bomb threshold (>512 KB)
    MAX_PPTX_CUMULATIVE_COMPRESSION_RATIO: float = 120.0    # Cumulative archive compression ratio threshold (>10 MB)
    MAX_PDF_DECOMPRESSED_BYTES: int = 50 * 1024 * 1024
    
    # CORS Origins
    CORS_ORIGINS: List[str] = [
        "http://localhost:5000",
        "http://127.0.0.1:5000",
        "http://localhost:5173",
        "http://localhost:3000",
        "https://hack-hub-0ort.onrender.com",
        "https://hack-hub-gules.vercel.app"
    ]

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    def validate_ocr_runtime_config(self) -> Dict[str, Any]:
        """
        Validate OCR timeout hierarchy, concurrency bounds, and provider readiness
        at startup without ever logging secret values.
        """
        warnings: List[str] = []
        errors: List[str] = []

        connect_s = float(self.OCR_CONNECT_TIMEOUT_SECONDS)
        read_s = float(self.OCR_TIMEOUT_SECONDS)
        min_viable_s = float(self.OCR_MIN_VIABLE_REQUEST_SECONDS)
        doc_total_s = float(self.OCR_DOC_TOTAL_TIMEOUT_SECONDS)

        if connect_s <= 0:
            errors.append("OCR_CONNECT_TIMEOUT_SECONDS must be > 0.")
        if read_s <= connect_s:
            warnings.append(
                f"OCR_TIMEOUT_SECONDS ({read_s}s) should exceed OCR_CONNECT_TIMEOUT_SECONDS ({connect_s}s)."
            )
        if doc_total_s < read_s:
            warnings.append(
                f"OCR_DOC_TOTAL_TIMEOUT_SECONDS ({doc_total_s}s) is smaller than per-request OCR_TIMEOUT_SECONDS ({read_s}s)."
            )
        if min_viable_s > read_s:
            warnings.append(
                f"OCR_MIN_VIABLE_REQUEST_SECONDS ({min_viable_s}s) exceeds OCR_TIMEOUT_SECONDS ({read_s}s); effective guard will clamp to per-request timeout."
            )
        if int(self.OCR_MAX_CONCURRENT_REQUESTS) < 1:
            errors.append("OCR_MAX_CONCURRENT_REQUESTS must be >= 1.")
        if int(self.OCR_PPTX_BATCH_SIZE) < 1 or int(self.OCR_PDF_BATCH_SIZE) < 1:
            errors.append("OCR_PPTX_BATCH_SIZE and OCR_PDF_BATCH_SIZE must be >= 1.")

        provider = str(self.OCR_PROVIDER or "gemini").strip().lower()
        key_present = bool((self.GEMINI_API_KEY or os.getenv("GEMINI_API_KEY") or "").strip())
        if self.OCR_ENABLED and provider in ("gemini", "auto") and not key_present:
            warnings.append("OCR_ENABLED is true with Gemini provider, but GEMINI_API_KEY is not configured.")

        resolved_model = (self.OCR_GEMINI_MODEL or "").strip() or (self.GEMINI_MODEL or "").strip() or "gemini-3.1-flash-lite"
        summary = {
            "ok": len(errors) == 0,
            "ocrEnabled": bool(self.OCR_ENABLED),
            "provider": provider,
            "model": resolved_model,
            "geminiKeyConfigured": key_present,
            "connectTimeoutSeconds": connect_s,
            "readTimeoutSeconds": read_s,
            "minViableRequestSeconds": min_viable_s,
            "docTotalTimeoutSeconds": doc_total_s,
            "maxRetries": int(self.OCR_MAX_RETRIES),
            "maxConcurrentRequests": int(self.OCR_MAX_CONCURRENT_REQUESTS),
            "warnings": warnings,
            "errors": errors,
        }
        if errors:
            _config_logger.error("OCR configuration validation errors: %s", "; ".join(errors))
        elif warnings:
            _config_logger.warning("OCR configuration warnings: %s", "; ".join(warnings))
        else:
            _config_logger.info(
                "OCR config validated (provider=%s, model=%s, connect=%.1fs, read=%.1fs, min_viable=%.1fs, doc_budget=%.1fs, concurrency=%d)",
                provider,
                resolved_model,
                connect_s,
                read_s,
                min_viable_s,
                doc_total_s,
                int(self.OCR_MAX_CONCURRENT_REQUESTS),
            )
        return summary


settings = Settings()
