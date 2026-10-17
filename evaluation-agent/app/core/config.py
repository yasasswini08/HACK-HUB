"""
HackHub AI — Evaluation Agent Configuration
Uses pydantic-settings for typed, validated env config.
"""
from pydantic_settings import BaseSettings
from functools import lru_cache


class Settings(BaseSettings):
    # Service
    host: str = "0.0.0.0"
    port: int = 8100

    # Auth
    api_key: str = "hackhub_eval_agent_key_2024"

    # Model
    embedding_model: str = "all-MiniLM-L6-v2"

    # Logging
    log_level: str = "INFO"

    class Config:
        env_file = ".env"
        env_file_encoding = "utf-8"


@lru_cache()
def get_settings() -> Settings:
    return Settings()
