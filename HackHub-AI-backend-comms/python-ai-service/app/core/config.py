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
