"""
Focused P0 authentication regression tests for HackHub Python AI Service.
Verifies fail-closed SERVICE_API_KEY enforcement, constant-time comparison,
and zero unauthenticated AI or extra/mock endpoints.
"""
from fastapi.testclient import TestClient
from app.core.config import settings
from app.core.security import verify_internal_token
from app.main import app
import inspect
import app.core.security as security_module
from fastapi import HTTPException
import pytest


client = TestClient(app)


def test_security_uses_hmac_compare_digest():
    src = inspect.getsource(security_module.verify_internal_token)
    assert "hmac.compare_digest" in src


def test_verify_internal_token_fails_closed_when_unset(monkeypatch):
    monkeypatch.setattr(settings, "SERVICE_API_KEY", None)
    with pytest.raises(HTTPException) as exc:
        verify_internal_token(None)
    assert exc.value.status_code == 503

    monkeypatch.setattr(settings, "SERVICE_API_KEY", "   ")
    with pytest.raises(HTTPException) as exc2:
        verify_internal_token("anything")
    assert exc2.value.status_code == 503


def test_verify_internal_token_rejects_missing_or_wrong_and_accepts_valid(monkeypatch):
    monkeypatch.setattr(settings, "SERVICE_API_KEY", "p0-test-service-secret-999")
    with pytest.raises(HTTPException) as missing:
        verify_internal_token(None)
    assert missing.value.status_code == 401

    with pytest.raises(HTTPException) as wrong:
        verify_internal_token("wrong-secret")
    assert wrong.value.status_code == 401

    assert verify_internal_token("p0-test-service-secret-999") is True


def test_extra_and_round2_routes_require_auth(monkeypatch):
    monkeypatch.setattr(settings, "SERVICE_API_KEY", None)
    assert client.post("/api/judge-accounts", json={"name": "J", "email": "j@x.com", "hackathonId": "h1"}).status_code == 503
    assert client.get("/api/judge-accounts/h1").status_code == 503
    assert client.post("/api/v1/judge-accounts", json={"name": "J", "email": "j@x.com", "hackathonId": "h1"}).status_code == 503
    assert client.get("/api/v1/judge-accounts/h1").status_code == 503
    assert client.post("/api/v1/round2-eval/evaluate", json={}).status_code == 503

    monkeypatch.setattr(settings, "SERVICE_API_KEY", "p0-test-service-secret-999")
    assert client.post("/api/judge-accounts", json={"name": "J", "email": "j@x.com", "hackathonId": "h1"}).status_code == 401
    assert client.get("/api/judge-accounts/h1").status_code == 401
    assert client.post("/api/v1/round2-eval/evaluate", json={}).status_code == 401
    assert client.post("/api/v1/code-execution/analyze", json={}).status_code == 401
    assert client.post("/api/v1/multi-agent-eval/run", json={}).status_code == 401
    assert client.post("/api/v1/idea-eval/evaluate", json={}).status_code == 401
    assert client.post("/api/v1/idea-eval/multi-agent-round1", json={}).status_code == 401
    # Health endpoint remains accessible
    assert client.get("/health").status_code == 200
    # Valid key passes auth guard on extra route (never echoes secret)
    ok_resp = client.get("/api/judge-accounts/h1", headers={"X-API-Key": "p0-test-service-secret-999"})
    assert ok_resp.status_code == 200
    assert "p0-test-service-secret-999" not in ok_resp.text


def test_no_unauthenticated_non_health_routes():
    exempt_prefixes = ("/health", "/api/v1/health", "/openapi.json", "/docs", "/redoc")
    for route in app.routes:
        path = getattr(route, "path", "")
        if not path or path.startswith(exempt_prefixes):
            continue
        dependant = getattr(route, "dependant", None)
        if not dependant:
            continue
        dep_calls = [d.call for d in dependant.dependencies]
        assert verify_internal_token in dep_calls, f"Route missing verify_internal_token: {path}"
