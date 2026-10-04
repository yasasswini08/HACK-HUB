from fastapi import Header, HTTPException, status
from typing import Optional
from app.core.config import settings

def verify_internal_token(x_api_key: Optional[str] = Header(None)) -> bool:
    """
    Validates internal service API key when configured in environment.
    If SERVICE_API_KEY is not set, permits local communication.
    """
    if not settings.SERVICE_API_KEY:
        return True
    
    if not x_api_key or x_api_key != settings.SERVICE_API_KEY:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or missing service API key"
        )
    return True
