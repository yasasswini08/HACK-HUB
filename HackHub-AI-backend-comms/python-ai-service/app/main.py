from contextlib import asynccontextmanager
import gc
import json
import logging
from typing import Optional
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from app.core.config import settings
from app.core.extraction_guard import heavy_request_gate
from app.api.routes import (
    health,
    problem_analysis,
    criteria,
    screening,
    originality,
    ranking,
    autonomous_eval,
    extra,
    code_execution,
)
from app.api.routes import multi_agent_eval
from app.api.routes import idea_eval
from app.api.routes import round2_eval


class _RequestBodyTooLargeError(Exception):
    pass


class _HeavyAdmissionOverloadError(Exception):
    def __init__(self, detail: str):
        super().__init__(detail)
        self.detail = detail


class RequestBodyLimitMiddleware:
    """
    Pure-ASGI pre-buffering request body size guard and heavy-request admission gate.
    - Enforces max_body_bytes (413) on Content-Length and chunked streams without
      double-buffering request bodies in RAM.
    - Enforces global admission control on heavy (> threshold) payloads BEFORE
      buffering the body or running JSON/Pydantic parsing (returning 503 with CORS
      headers via outer CORSMiddleware when saturated or timed out).
    """

    def __init__(
        self,
        app,
        max_body_bytes: int,
        *,
        heavy_threshold_bytes: Optional[int] = None,
        heavy_gate=None,
    ):
        self.app = app
        self.max_body_bytes = max(1024, int(max_body_bytes))
        self.heavy_threshold_bytes = (
            max(1024, int(heavy_threshold_bytes))
            if heavy_threshold_bytes is not None
            else None
        )
        self.heavy_gate = heavy_gate or heavy_request_gate

    def _current_heavy_threshold(self) -> int:
        if self.heavy_threshold_bytes is not None:
            return self.heavy_threshold_bytes
        return max(64 * 1024, int(getattr(settings, "HEAVY_REQUEST_THRESHOLD_BYTES", 512 * 1024)))

    async def _send_json_error(self, send, status_code: int, detail: str):
        payload = json.dumps({"detail": detail}).encode("utf-8")
        await send({
            "type": "http.response.start",
            "status": status_code,
            "headers": [
                (b"content-type", b"application/json"),
                (b"content-length", str(len(payload)).encode("ascii")),
                (b"cache-control", b"no-store"),
            ],
        })
        await send({
            "type": "http.response.body",
            "body": payload,
            "more_body": False,
        })

    async def _send_413(self, send):
        await self._send_json_error(
            send,
            413,
            f"Request body exceeds maximum allowed size of {self.max_body_bytes} bytes.",
        )

    async def __call__(self, scope, receive, send):
        if scope.get("type") != "http":
            await self.app(scope, receive, send)
            return

        headers = dict(scope.get("headers") or [])
        raw_cl = headers.get(b"content-length")
        content_length: Optional[int] = None
        if raw_cl is not None:
            try:
                content_length = int(raw_cl.decode("ascii").strip())
                if content_length > self.max_body_bytes:
                    await self._send_413(send)
                    return
            except (ValueError, UnicodeDecodeError):
                content_length = None

        threshold = self._current_heavy_threshold()
        heavy_acquired = False
        heavy_est_mem = 0

        # Pre-body admission check when Content-Length is known heavy BEFORE reading 1 byte
        if content_length is not None and content_length > threshold:
            est_mem = min(self.max_body_bytes * 3, max(threshold, content_length) * 3)
            try:
                heavy_est_mem = await self.heavy_gate.acquire(est_mem)
                heavy_acquired = True
            except HTTPException as exc:
                await self._send_json_error(send, exc.status_code, str(exc.detail))
                return

        bytes_seen = 0
        response_started = False
        too_large = False
        overload_detail: Optional[str] = None
        sent_early = False

        async def limited_receive():
            nonlocal bytes_seen, too_large, heavy_acquired, heavy_est_mem, overload_detail
            message = await receive()
            if message.get("type") == "http.request":
                body = message.get("body") or b""
                bytes_seen += len(body)
                if bytes_seen > self.max_body_bytes:
                    too_large = True
                    raise _RequestBodyTooLargeError()
                if not heavy_acquired and bytes_seen > threshold:
                    est_mem = self.max_body_bytes * 3
                    try:
                        heavy_est_mem = await self.heavy_gate.acquire(est_mem)
                        heavy_acquired = True
                    except HTTPException as exc:
                        overload_detail = str(exc.detail)
                        raise _HeavyAdmissionOverloadError(overload_detail) from exc
            return message

        async def tracked_send(message):
            nonlocal response_started, sent_early
            if sent_early:
                return
            if too_large and not response_started:
                if message.get("type") == "http.response.start":
                    response_started = True
                    sent_early = True
                    await self._send_413(send)
                return
            if overload_detail is not None and not response_started:
                if message.get("type") == "http.response.start":
                    response_started = True
                    sent_early = True
                    await self._send_json_error(send, 503, overload_detail)
                return
            if message.get("type") == "http.response.start":
                response_started = True
            await send(message)

        try:
            await self.app(scope, limited_receive, tracked_send)
        except _RequestBodyTooLargeError:
            if not response_started and not sent_early:
                response_started = True
                sent_early = True
                await self._send_413(send)
        except _HeavyAdmissionOverloadError as oex:
            if not response_started and not sent_early:
                response_started = True
                sent_early = True
                await self._send_json_error(send, 503, oex.detail)
        finally:
            if heavy_acquired:
                try:
                    gc.collect()
                finally:
                    self.heavy_gate.release(heavy_est_mem)


@asynccontextmanager
async def _app_lifespan(_app: FastAPI):
    settings.validate_ocr_runtime_config()
    yield


app = FastAPI(
    title=settings.PROJECT_NAME,
    version=settings.VERSION,
    description="Python evaluation, criteria generation, code similarity, and ranking engine for HackHub AI.",
    lifespan=_app_lifespan,
)

# Register body limit inside CORS so 413 responses preserve CORS headers
app.add_middleware(
    RequestBodyLimitMiddleware,
    max_body_bytes=settings.MAX_REQUEST_BODY_BYTES,
)

# CORS Middleware
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Register Routers
app.include_router(health.router, tags=["Health"])
app.include_router(health.router, prefix=f"{settings.API_V1_STR}", tags=["Health"])
app.include_router(problem_analysis.router, prefix=f"{settings.API_V1_STR}/problem", tags=["Problem Analysis"])
app.include_router(criteria.router, prefix=f"{settings.API_V1_STR}/criteria", tags=["Criteria Engine"])
app.include_router(screening.router, prefix=f"{settings.API_V1_STR}/screening", tags=["Screening Engine"])
app.include_router(originality.router, prefix=f"{settings.API_V1_STR}/originality", tags=["Originality & Similarity"])
app.include_router(ranking.router, prefix=f"{settings.API_V1_STR}/ranking", tags=["Ranking & Finalists"])
app.include_router(autonomous_eval.router, prefix=f"{settings.API_V1_STR}/autonomous-eval", tags=["Autonomous Evaluation Agent"])
app.include_router(multi_agent_eval.router, prefix=f"{settings.API_V1_STR}/multi-agent-eval", tags=["Multi-Agent Evaluation"])
app.include_router(idea_eval.router, tags=["Idea Evaluation"])
app.include_router(code_execution.router, prefix=f"{settings.API_V1_STR}/code-execution", tags=["Code Execution Analysis"])
app.include_router(round2_eval.router, prefix=f"{settings.API_V1_STR}/round2-eval", tags=["Round 2 AI Evaluation"])
app.include_router(extra.judge_accounts_router, prefix="/api/judge-accounts", tags=["Judge Accounts"])
app.include_router(extra.judge_accounts_router, prefix=f"{settings.API_V1_STR}/judge-accounts", tags=["Judge Accounts"])

if __name__ == "__main__":
    import os
    import uvicorn
    port = int(os.environ.get("PORT", settings.PORT))
    host = os.environ.get("HOST", settings.HOST)
    uvicorn.run("app.main:app", host=host, port=port, reload=False)
