import hmac
from fastapi import Header, HTTPException, status
from typing import Optional
from app.core.config import settings


def verify_internal_token(x_api_key: Optional[str] = Header(None)) -> bool:
    """
    Fail-closed internal service API key verification using constant-time comparison.
    Rejects all requests with HTTP 503 if SERVICE_API_KEY is not configured,
    and HTTP 401 if X-API-Key is missing or invalid.
    """
    expected = (settings.SERVICE_API_KEY or "").strip()
    if not expected:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Internal service authentication is not configured.",
        )

    provided = (x_api_key or "").strip()
    if not provided or not hmac.compare_digest(
        provided.encode("utf-8"),
        expected.encode("utf-8"),
    ):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or missing service API key",
        )
    return True
