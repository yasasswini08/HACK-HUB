"""
HackHub AI Evaluation Agent — Top-level Entry Point
Supports `uvicorn main:app` and `python main.py`
"""
import os
import uvicorn
from app.main import app
from app.core.config import get_settings

settings = get_settings()

if __name__ == "__main__":
    port = int(os.environ.get("PORT", settings.port))
    host = os.environ.get("HOST", settings.host)
    uvicorn.run("main:app", host=host, port=port, reload=False)
