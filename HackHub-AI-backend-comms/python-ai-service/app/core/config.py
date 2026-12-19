from pydantic_settings import BaseSettings, SettingsConfigDict
from typing import List, Optional
import os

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
    MAX_PPTX_ZIP_ENTRIES: int = 500
    MAX_PPTX_ENTRY_BYTES: int = 25 * 1024 * 1024
    MAX_PPTX_TOTAL_UNCOMPRESSED_BYTES: int = 100 * 1024 * 1024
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

settings = Settings()
