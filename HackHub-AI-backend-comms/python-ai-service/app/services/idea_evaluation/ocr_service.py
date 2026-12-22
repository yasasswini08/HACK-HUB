"""
HackHub AI — Production Multimodal OCR Service (Round 1 Pipeline)

Supports managed OCR & visual understanding for:
  - Image-only PPTX presentations
  - Canva / Google Slides image-heavy exports
  - Scanned PDFs & mixed text+image PDFs
  - Architecture diagrams, flowcharts, charts, tables
  - English & Telugu (multilingual) content

Primary provider: Managed Gemini Vision REST API (x-goog-api-key header, configured model),
requiring zero native C/OS binary bloat on 512 MB Render containers.
Optional local fallback: pdftoppm + tesseract when explicitly installed and configured.
"""
from __future__ import annotations

import base64
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass, field, asdict
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
import io
import json
import logging
import os
import random
import shutil
import subprocess
import tempfile
import threading
import time
import uuid
from typing import Any, Dict, List, Optional, Sequence, Tuple

import httpx
from PIL import Image

from app.core.config import settings

logger = logging.getLogger("hackhub.ocr")

SUPPORTED_RASTER_FORMATS = {"PNG", "JPEG", "JPG", "WEBP", "GIF", "BMP", "TIFF"}
MAX_DECODED_IMAGE_PIXELS = 25_000_000  # Defend against single-image pixel bombs
COST_PER_1M_INPUT_TOKENS_USD = 0.075
COST_PER_1M_OUTPUT_TOKENS_USD = 0.30


@dataclass
class OCRPageResult:
    documentId: str
    pageNumber: int
    sourceKind: str = "slide"  # "slide" | "pdf_page"
    extractedText: str = ""
    detectedHeadings: List[str] = field(default_factory=list)
    tables: List[List[str]] = field(default_factory=list)
    diagramDescriptions: List[str] = field(default_factory=list)
    extractionMethod: str = "gemini_vision_ocr"
    confidence: Optional[float] = None  # Only set when genuinely returned by provider
    status: str = "completed"  # "completed" | "partial" | "empty" | "unsupported_language" | "timeout" | "rate_limited" | "failed"
    warnings: List[str] = field(default_factory=list)
    languageDetected: Optional[str] = None

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


@dataclass
class OCRDocumentResult:
    documentId: str = ""
    activated: bool = False
    provider: str = "none"
    model: str = ""
    status: str = "not_needed"  # "not_needed" | "ocr_completed" | "ocr_partial" | "ocr_failed" | "ocr_disabled" | "ocr_unavailable" | "ocr_timeout" | "ocr_rate_limited" | "empty" | "unsupported_language"
    pages: List[OCRPageResult] = field(default_factory=list)
    pagesRequiringOcr: List[int] = field(default_factory=list)
    pagesProcessedWithOcr: List[int] = field(default_factory=list)
    pagesFailedOcr: List[int] = field(default_factory=list)
    promptTokens: int = 0
    candidatesTokens: int = 0
    totalTokens: int = 0
    estimatedCostUsd: float = 0.0
    processingDurationMs: int = 0
    warnings: List[str] = field(default_factory=list)
    errors: List[str] = field(default_factory=list)
    errorCategory: Optional[str] = None
    ocrAttemptId: str = field(default_factory=lambda: f"ocr_{uuid.uuid4().hex[:12]}")
    attempts: List[Dict[str, Any]] = field(default_factory=list)

    def to_summary_dict(self) -> Dict[str, Any]:
        return {
            "ocrAttemptId": self.ocrAttemptId,
            "documentId": self.documentId,
            "activated": self.activated,
            "provider": self.provider,
            "model": self.model,
            "status": self.status,
            "pagesRequiringOcr": list(self.pagesRequiringOcr),
            "pagesProcessedWithOcr": list(self.pagesProcessedWithOcr),
            "pagesFailedOcr": list(self.pagesFailedOcr),
            "promptTokens": self.promptTokens,
            "candidatesTokens": self.candidatesTokens,
            "totalTokens": self.totalTokens,
            "estimatedCostUsd": round(self.estimatedCostUsd, 6),
            "processingDurationMs": self.processingDurationMs,
            "warnings": list(self.warnings),
            "errors": list(self.errors),
            "errorCategory": self.errorCategory,
            "attempts": list(self.attempts),
        }


class _OCRConcurrencyGate:
    """Thread-safe dynamic concurrency gate reading OCR_MAX_CONCURRENT_REQUESTS at runtime."""

    def __init__(self) -> None:
        self._cond = threading.Condition()
        self._active = 0

    def acquire(self, timeout_s: Optional[float] = None) -> bool:
        limit = max(1, int(getattr(settings, "OCR_MAX_CONCURRENT_REQUESTS", 2)))
        deadline = (time.monotonic() + max(0.0, float(timeout_s))) if timeout_s is not None else None
        with self._cond:
            while self._active >= limit:
                if deadline is not None:
                    rem = deadline - time.monotonic()
                    if rem <= 0:
                        return False
                    self._cond.wait(timeout=rem)
                else:
                    self._cond.wait()
            self._active += 1
            return True

    def release(self) -> None:
        with self._cond:
            self._active = max(0, self._active - 1)
            self._cond.notify_all()


_ocr_gate = _OCRConcurrencyGate()


def _resolve_ocr_model() -> str:
    explicit = (getattr(settings, "OCR_GEMINI_MODEL", None) or "").strip()
    if explicit:
        return explicit
    cfg = (getattr(settings, "GEMINI_MODEL", None) or os.getenv("GEMINI_MODEL") or "").strip()
    return cfg or "gemini-3.1-flash-lite"


def _resolve_gemini_key() -> str:
    return (getattr(settings, "GEMINI_API_KEY", None) or os.getenv("GEMINI_API_KEY") or "").strip()


def normalize_image_for_ocr(
    raw_bytes: bytes,
    *,
    max_dim: Optional[int] = None,
    max_bytes: Optional[int] = None,
) -> Tuple[Optional[bytes], str, Optional[str]]:
    """
    Validate, protect against pixel bombs, filter tiny decorative artifacts,
    composite transparency over white, downscale preserving aspect ratio,
    optimize payload format (compact JPEG when preferred/beneficial), and return
    (normalized_bytes, mime_type, warning).
    """
    if not raw_bytes:
        return None, "", "Skipped empty image blob."

    dim_cap = max(256, int(max_dim or getattr(settings, "OCR_MAX_IMAGE_DIMENSION", 1280)))
    byte_cap = max(64 * 1024, int(max_bytes or getattr(settings, "OCR_MAX_IMAGE_BYTES", 4 * 1024 * 1024)))
    min_edge = max(8, int(getattr(settings, "OCR_MIN_IMAGE_EDGE_PX", 24)))
    prefer_jpeg = bool(getattr(settings, "OCR_PREFER_JPEG", True))
    jpeg_quality = min(92, max(50, int(getattr(settings, "OCR_JPEG_QUALITY", 82))))

    if len(raw_bytes) > byte_cap * 5:
        return None, "", f"Skipped oversized embedded image ({len(raw_bytes)} bytes exceeds safe OCR cap)."

    bio = io.BytesIO(raw_bytes)
    img = None
    out_buf = None
    try:
        try:
            img = Image.open(bio)
            fmt = (img.format or "").upper()
            if fmt and fmt not in SUPPORTED_RASTER_FORMATS:
                return None, "", f"Skipped non-raster image format ({fmt}) during OCR preparation."
            w, h = img.size
            if w <= 0 or h <= 0 or (w * h) > MAX_DECODED_IMAGE_PIXELS:
                return None, "", f"Rejected image dimensions ({w}x{h}) exceeding pixel safety cap."
            if w < min_edge or h < min_edge:
                return None, "", f"Skipped tiny decorative asset ({w}x{h}px < {min_edge}px minimum edge)."
            img.load()
        except Image.DecompressionBombError:
            return None, "", "Rejected image decompression bomb exceeding pixel limit."
        except Exception as exc:
            return None, "", f"Skipped unreadable embedded image ({type(exc).__name__})."

        if max(w, h) > dim_cap:
            scale = dim_cap / float(max(w, h))
            new_size = (max(1, int(round(w * scale))), max(1, int(round(h * scale))))
            resampling = getattr(getattr(Image, "Resampling", Image), "LANCZOS", Image.LANCZOS)
            resized = img.resize(new_size, resampling)
            if resized is not img:
                img.close()
                img = resized

        # Composite transparent alpha onto crisp white background so dark slide text stays legible
        if img.mode in ("RGBA", "LA") or (img.mode == "P" and "transparency" in img.info):
            rgba = img.convert("RGBA")
            bg = Image.new("RGB", rgba.size, (255, 255, 255))
            bg.paste(rgba, mask=rgba.split()[-1])
            rgba.close()
            if img is not bg:
                img.close()
            img = bg
        elif img.mode != "RGB":
            converted = img.convert("RGB")
            img.close()
            img = converted

        # Reject solid single-color decorative spacer backgrounds quickly without OCR spend
        try:
            extrema = img.getextrema()
            if extrema and all((hi - lo) <= 2 for (lo, hi) in extrema):
                return None, "", "Skipped uniform solid-color decorative image."
        except Exception:
            pass

        cur_w, cur_h = img.size
        use_jpeg_primary = prefer_jpeg and (cur_w * cur_h) >= (120 * 120)
        if use_jpeg_primary:
            data = b""
            mime = "image/jpeg"
            for q in (jpeg_quality, 70, 56):
                if out_buf is not None:
                    out_buf.close()
                out_buf = io.BytesIO()
                img.save(out_buf, format="JPEG", quality=q, optimize=True)
                data = out_buf.getvalue()
                if len(data) <= byte_cap:
                    break
        else:
            out_buf = io.BytesIO()
            img.save(out_buf, format="PNG", optimize=True)
            data = out_buf.getvalue()
            mime = "image/png"
            if len(data) > byte_cap:
                out_buf.close()
                for q in (jpeg_quality, 70, 56):
                    out_buf = io.BytesIO()
                    img.save(out_buf, format="JPEG", quality=q, optimize=True)
                    data = out_buf.getvalue()
                    mime = "image/jpeg"
                    if len(data) <= byte_cap:
                        break
        if len(data) > byte_cap:
            return None, "", f"Image remained above OCR size budget ({len(data)} bytes) after compression."
        return data, mime, None
    finally:
        if out_buf is not None:
            try:
                out_buf.close()
            except Exception:
                pass
        if img is not None:
            try:
                img.close()
            except Exception:
                pass
        try:
            bio.close()
        except Exception:
            pass


def _parse_json_object(raw_text: Any) -> Optional[Dict[str, Any]]:
    if isinstance(raw_text, dict):
        return raw_text
    if isinstance(raw_text, list):
        return {"pages": raw_text}
    if not isinstance(raw_text, str):
        return None
    cleaned = raw_text.strip()
    if not cleaned:
        return None
    if cleaned.startswith("```json"):
        cleaned = cleaned[7:]
    elif cleaned.startswith("```"):
        cleaned = cleaned[3:]
    if cleaned.endswith("```"):
        cleaned = cleaned[:-3]
    cleaned = cleaned.strip()
    if not cleaned.startswith("{"):
        start = cleaned.find("{")
        end = cleaned.rfind("}")
        if start != -1 and end > start:
            cleaned = cleaned[start:end + 1]
    parsed = json.loads(cleaned)
    if isinstance(parsed, dict):
        return parsed
    if isinstance(parsed, list):
        return {"pages": parsed}
    return None


def _estimate_cost_usd(prompt_tokens: int, candidate_tokens: int) -> float:
    return (
        (max(0, prompt_tokens) / 1_000_000.0) * COST_PER_1M_INPUT_TOKENS_USD
        + (max(0, candidate_tokens) / 1_000_000.0) * COST_PER_1M_OUTPUT_TOKENS_USD
    )


class ManagedOCRService:
    """
    Production OCR orchestrator for Round 1 presentations & scanned PDFs.
    """

    def check_availability(self) -> Dict[str, Any]:
        ocr_enabled = bool(getattr(settings, "OCR_ENABLED", True))
        provider = str(getattr(settings, "OCR_PROVIDER", "gemini") or "gemini").lower().strip()
        disclosure_ok = bool(getattr(settings, "OCR_DATA_DISCLOSURE_ACCEPTED", True))
        gemini_key = _resolve_gemini_key()
        tesseract_ok = bool(shutil.which("pdftoppm") and shutil.which("tesseract"))

        if not ocr_enabled or provider == "disabled":
            return {
                "available": False,
                "provider": "none",
                "model": "",
                "status": "ocr_disabled",
                "category": "disabled",
                "message": "Managed OCR is disabled by server configuration (OCR_ENABLED=false).",
            }

        if provider in ("gemini", "auto"):
            if gemini_key:
                if not disclosure_ok:
                    return {
                        "available": False,
                        "provider": "none",
                        "model": "",
                        "status": "ocr_disabled",
                        "category": "privacy_blocked",
                        "message": "External Vision OCR is blocked because data-handling disclosure safeguard (OCR_DATA_DISCLOSURE_ACCEPTED) is false.",
                    }
                return {
                    "available": True,
                    "provider": "gemini",
                    "model": _resolve_ocr_model(),
                    "status": "available",
                    "category": None,
                    "message": "Gemini Vision OCR configured.",
                }
            if provider == "auto" and tesseract_ok:
                return {
                    "available": True,
                    "provider": "tesseract",
                    "model": "tesseract-local",
                    "status": "available",
                    "category": None,
                    "message": "Local Tesseract OCR fallback configured.",
                }
            return {
                "available": False,
                "provider": "none",
                "model": "",
                "status": "ocr_unavailable",
                "category": "unavailable",
                "message": "No OCR provider is configured (GEMINI_API_KEY missing and Tesseract/Poppler unavailable).",
            }

        if provider == "tesseract":
            if tesseract_ok:
                return {
                    "available": True,
                    "provider": "tesseract",
                    "model": "tesseract-local",
                    "status": "available",
                    "category": None,
                    "message": "Local Tesseract OCR configured.",
                }
            return {
                "available": False,
                "provider": "none",
                "model": "",
                "status": "ocr_unavailable",
                "category": "unavailable",
                "message": "OCR_PROVIDER=tesseract is set, but pdftoppm/tesseract binaries are not installed.",
            }

        return {
            "available": False,
            "provider": "none",
            "model": "",
            "status": "ocr_unavailable",
            "category": "unavailable",
            "message": f"Unknown OCR_PROVIDER '{provider}'.",
        }

    @staticmethod
    def _parse_retry_after_seconds(ra_raw: Optional[str], max_backoff: float) -> float:
        if not ra_raw:
            return 0.0
        raw = str(ra_raw).strip()
        if not raw:
            return 0.0
        try:
            val = float(raw)
            if val > 0:
                return min(max_backoff, max(0.05, val))
        except ValueError:
            pass
        try:
            dt = parsedate_to_datetime(raw)
            if dt is not None:
                if dt.tzinfo is None:
                    dt = dt.replace(tzinfo=timezone.utc)
                delta = (dt - datetime.now(timezone.utc)).total_seconds()
                if delta > 0:
                    return min(max_backoff, max(0.05, delta))
        except Exception:
            pass
        return 0.0

    def _call_gemini_ocr_parts(
        self,
        parts: List[Dict[str, Any]],
        expected_pages: Sequence[int],
        *,
        source_kind: str,
        doc_id: str,
        deadline_monotonic: float,
    ) -> Tuple[List[OCRPageResult], Dict[str, Any]]:
        """
        Invoke Gemini Vision API with bounded concurrency, separate connect/read
        timeouts, minimum-viable budget guards (preventing hopeless <6s requests),
        safe backoff/Retry-After handling, and structured telemetry.
        """
        key = _resolve_gemini_key()
        primary_model = _resolve_ocr_model()
        models_to_try = [primary_model]
        if primary_model != "gemini-flash-latest":
            models_to_try.append("gemini-flash-latest")

        connect_s = max(0.5, float(getattr(settings, "OCR_CONNECT_TIMEOUT_SECONDS", 5.0)))
        timeout_s = max(0.5, float(getattr(settings, "OCR_TIMEOUT_SECONDS", 25.0)))
        min_viable_cfg = max(0.5, float(getattr(settings, "OCR_MIN_VIABLE_REQUEST_SECONDS", 6.0)))
        effective_min_viable = min(min_viable_cfg, timeout_s)
        max_retries = max(0, int(getattr(settings, "OCR_MAX_RETRIES", 2)))
        retry_base = max(0.05, float(getattr(settings, "OCR_RETRY_BASE_SECONDS", 0.75)))
        retry_max_backoff = max(retry_base, float(getattr(settings, "OCR_RETRY_MAX_BACKOFF_SECONDS", 8.0)))

        payload = {
            "contents": [{"parts": parts}],
            "generationConfig": {
                "temperature": 0.0,
                "responseMimeType": "application/json",
            },
        }
        payload_bytes = sum(
            len(str((p.get("inlineData") or p.get("inline_data") or {}).get("data") or ""))
            for p in parts
            if isinstance(p, dict)
        )
        headers = {
            "Content-Type": "application/json",
            "x-goog-api-key": key,
        }

        expected_list = [int(p) for p in expected_pages]
        meta: Dict[str, Any] = {
            "model": primary_model,
            "promptTokens": 0,
            "candidatesTokens": 0,
            "totalTokens": 0,
            "errorCategory": None,
            "errorMessage": "",
            "attempts": [],
        }

        def _record_attempt(
            *,
            model_name: str,
            attempt_num: int,
            req_t: float,
            conn_t: float,
            elapsed_ms: int,
            status_code: Optional[int],
            outcome: str,
            err_cat: Optional[str] = None,
            retry_delay_ms: int = 0,
        ) -> None:
            meta["attempts"].append({
                "sourceKind": source_kind,
                "pages": list(expected_list),
                "model": model_name,
                "attempt": attempt_num + 1,
                "connectTimeoutSeconds": round(conn_t, 2),
                "timeoutSeconds": round(req_t, 2),
                "elapsedMs": elapsed_ms,
                "payloadBytes": payload_bytes,
                "statusCode": status_code,
                "outcome": outcome,
                "errorCategory": err_cat,
                "retryDelayMs": retry_delay_ms,
            })

        def _budget_error_msg(rem: float) -> str:
            if rem <= 0.2:
                return "Per-document OCR time budget exceeded."
            return (
                f"Per-document OCR time budget insufficient for viable request "
                f"({rem:.1f}s remaining < {effective_min_viable:.1f}s minimum)."
            )

        for model_name in models_to_try:
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_name}:generateContent"
            for attempt in range(max_retries + 1):
                remaining_doc = deadline_monotonic - time.monotonic()
                if remaining_doc < effective_min_viable or remaining_doc <= 0.2:
                    meta["errorCategory"] = "timeout"
                    meta["errorMessage"] = _budget_error_msg(remaining_doc)
                    _record_attempt(
                        model_name=model_name,
                        attempt_num=attempt,
                        req_t=0.0,
                        conn_t=0.0,
                        elapsed_ms=0,
                        status_code=None,
                        outcome="budget_exhausted",
                        err_cat="timeout",
                    )
                    logger.warning(
                        "OCR request skipped: %s (doc=%s, pages=%s, remaining=%.2fs, min_viable=%.2fs)",
                        meta["errorMessage"],
                        doc_id,
                        expected_list,
                        remaining_doc,
                        effective_min_viable,
                    )
                    return [], meta

                wait_budget = max(0.05, remaining_doc - max(0.0, effective_min_viable - 0.05))
                acquired = _ocr_gate.acquire(timeout_s=wait_budget)
                if not acquired:
                    rem_after_wait = deadline_monotonic - time.monotonic()
                    meta["errorCategory"] = "timeout"
                    meta["errorMessage"] = _budget_error_msg(rem_after_wait)
                    _record_attempt(
                        model_name=model_name,
                        attempt_num=attempt,
                        req_t=0.0,
                        conn_t=0.0,
                        elapsed_ms=0,
                        status_code=None,
                        outcome="gate_budget_exhausted",
                        err_cat="timeout",
                    )
                    return [], meta

                req_t0 = time.monotonic()
                resp = None
                req_timeout = 0.0
                eff_connect = 0.0
                try:
                    # Re-check budget AFTER waiting on concurrency gate to prevent shrunk-timeout cascades
                    remaining_doc = deadline_monotonic - req_t0
                    if remaining_doc < effective_min_viable or remaining_doc <= 0.2:
                        meta["errorCategory"] = "timeout"
                        meta["errorMessage"] = _budget_error_msg(remaining_doc)
                        _record_attempt(
                            model_name=model_name,
                            attempt_num=attempt,
                            req_t=0.0,
                            conn_t=0.0,
                            elapsed_ms=0,
                            status_code=None,
                            outcome="budget_exhausted_post_gate",
                            err_cat="timeout",
                        )
                        return [], meta

                    req_timeout = min(timeout_s, remaining_doc)
                    eff_connect = min(connect_s, req_timeout)
                    httpx_timeout = httpx.Timeout(
                        timeout=req_timeout,
                        connect=eff_connect,
                        read=req_timeout,
                        write=min(15.0, req_timeout),
                        pool=min(eff_connect, req_timeout),
                    )
                    with httpx.Client(timeout=httpx_timeout) as client:
                        resp = client.post(url, headers=headers, json=payload)
                except httpx.TimeoutException:
                    elapsed_ms = int((time.monotonic() - req_t0) * 1000)
                    meta["errorCategory"] = "timeout"
                    meta["errorMessage"] = f"Gemini OCR request timed out after {req_timeout:.1f}s."
                    delay = min(retry_max_backoff, retry_base * (2 ** attempt) + random.uniform(0, 0.25))
                    rem_after_sleep = deadline_monotonic - (time.monotonic() + delay)
                    will_retry = attempt < max_retries and rem_after_sleep >= effective_min_viable
                    _record_attempt(
                        model_name=model_name,
                        attempt_num=attempt,
                        req_t=req_timeout,
                        conn_t=eff_connect,
                        elapsed_ms=elapsed_ms,
                        status_code=None,
                        outcome="timeout",
                        err_cat="timeout",
                        retry_delay_ms=int(delay * 1000) if will_retry else 0,
                    )
                    logger.warning(
                        "OCR attempt timed out (doc=%s, pages=%s, model=%s, attempt=%d/%d, read_timeout=%.1fs, elapsed=%dms, will_retry=%s)",
                        doc_id,
                        expected_list,
                        model_name,
                        attempt + 1,
                        max_retries + 1,
                        req_timeout,
                        elapsed_ms,
                        will_retry,
                    )
                    if will_retry:
                        time.sleep(delay)
                        continue
                    return [], meta
                except httpx.RequestError as net_err:
                    elapsed_ms = int((time.monotonic() - req_t0) * 1000)
                    meta["errorCategory"] = "provider_error"
                    meta["errorMessage"] = f"Gemini OCR network error: {type(net_err).__name__}"
                    delay = min(retry_max_backoff, retry_base * (2 ** attempt) + random.uniform(0, 0.2))
                    rem_after_sleep = deadline_monotonic - (time.monotonic() + delay)
                    will_retry = attempt < max_retries and rem_after_sleep >= effective_min_viable
                    _record_attempt(
                        model_name=model_name,
                        attempt_num=attempt,
                        req_t=req_timeout,
                        conn_t=eff_connect,
                        elapsed_ms=elapsed_ms,
                        status_code=None,
                        outcome="network_error",
                        err_cat="provider_error",
                        retry_delay_ms=int(delay * 1000) if will_retry else 0,
                    )
                    if will_retry:
                        time.sleep(delay)
                        continue
                    return [], meta
                finally:
                    _ocr_gate.release()

                elapsed_ms = int((time.monotonic() - req_t0) * 1000)

                if resp.status_code == 200:
                    data = resp.json()
                    usage = data.get("usageMetadata") or {}
                    meta["model"] = model_name
                    meta["errorCategory"] = None
                    meta["errorMessage"] = ""
                    meta["promptTokens"] = int(usage.get("promptTokenCount") or 0)
                    meta["candidatesTokens"] = int(usage.get("candidatesTokenCount") or 0)
                    meta["totalTokens"] = int(usage.get("totalTokenCount") or (meta["promptTokens"] + meta["candidatesTokens"]))

                    candidates = data.get("candidates") or []
                    if not candidates:
                        meta["errorCategory"] = "empty"
                        meta["errorMessage"] = "Gemini Vision returned no candidate output."
                        _record_attempt(
                            model_name=model_name,
                            attempt_num=attempt,
                            req_t=req_timeout,
                            conn_t=eff_connect,
                            elapsed_ms=elapsed_ms,
                            status_code=200,
                            outcome="empty_candidates",
                            err_cat="empty",
                        )
                        return [], meta
                    c_parts = candidates[0].get("content", {}).get("parts", [])
                    raw_text = "".join(str(p.get("text") or "") for p in c_parts if isinstance(p, dict))
                    try:
                        parsed = _parse_json_object(raw_text)
                    except Exception:
                        parsed = None
                    if parsed is None:
                        meta["errorCategory"] = "provider_error"
                        meta["errorMessage"] = "Gemini Vision OCR returned non-JSON structured output."
                        _record_attempt(
                            model_name=model_name,
                            attempt_num=attempt,
                            req_t=req_timeout,
                            conn_t=eff_connect,
                            elapsed_ms=elapsed_ms,
                            status_code=200,
                            outcome="invalid_json",
                            err_cat="provider_error",
                        )
                        return [], meta
                    pages = self._validate_ocr_json(
                        parsed,
                        expected_pages=expected_pages,
                        doc_id=doc_id,
                        source_kind=source_kind,
                    )
                    _record_attempt(
                        model_name=model_name,
                        attempt_num=attempt,
                        req_t=req_timeout,
                        conn_t=eff_connect,
                        elapsed_ms=elapsed_ms,
                        status_code=200,
                        outcome="success",
                    )
                    return pages, meta

                if resp.status_code in (401, 403):
                    meta["errorCategory"] = "auth_error"
                    meta["errorMessage"] = f"Gemini Vision authentication/permission error (HTTP {resp.status_code})."
                    _record_attempt(
                        model_name=model_name,
                        attempt_num=attempt,
                        req_t=req_timeout,
                        conn_t=eff_connect,
                        elapsed_ms=elapsed_ms,
                        status_code=resp.status_code,
                        outcome="auth_error",
                        err_cat="auth_error",
                    )
                    return [], meta

                if resp.status_code == 404:
                    meta["errorCategory"] = "provider_error"
                    meta["errorMessage"] = f"Gemini model '{model_name}' unavailable (HTTP 404)."
                    _record_attempt(
                        model_name=model_name,
                        attempt_num=attempt,
                        req_t=req_timeout,
                        conn_t=eff_connect,
                        elapsed_ms=elapsed_ms,
                        status_code=404,
                        outcome="model_not_found",
                        err_cat="provider_error",
                    )
                    break  # ONLY fall back to next model when model itself returns 404

                if resp.status_code == 429 or resp.status_code >= 500:
                    is_quota = resp.status_code == 429
                    cat = "quota_exceeded" if is_quota else "provider_error"
                    meta["errorCategory"] = cat
                    meta["errorMessage"] = (
                        f"Gemini Vision quota/rate limit exceeded (HTTP {resp.status_code})."
                        if is_quota
                        else f"Gemini Vision temporary error (HTTP {resp.status_code})."
                    )
                    retry_after = self._parse_retry_after_seconds(resp.headers.get("Retry-After"), retry_max_backoff)
                    exp_delay = retry_base * (2 ** attempt) + random.uniform(0, 0.25)
                    delay = min(retry_max_backoff, max(exp_delay, retry_after))
                    rem_after_sleep = deadline_monotonic - (time.monotonic() + delay)
                    will_retry = attempt < max_retries and rem_after_sleep >= effective_min_viable
                    _record_attempt(
                        model_name=model_name,
                        attempt_num=attempt,
                        req_t=req_timeout,
                        conn_t=eff_connect,
                        elapsed_ms=elapsed_ms,
                        status_code=resp.status_code,
                        outcome="rate_limited" if is_quota else "server_error",
                        err_cat=cat,
                        retry_delay_ms=int(delay * 1000) if will_retry else 0,
                    )
                    if will_retry:
                        time.sleep(delay)
                        continue
                    return [], meta

                # 400 or other permanent client error — do not retry or fallback model
                meta["errorCategory"] = "provider_error"
                meta["errorMessage"] = f"Gemini Vision rejected request (HTTP {resp.status_code})."
                _record_attempt(
                    model_name=model_name,
                    attempt_num=attempt,
                    req_t=req_timeout,
                    conn_t=eff_connect,
                    elapsed_ms=elapsed_ms,
                    status_code=resp.status_code,
                    outcome="client_error",
                    err_cat="provider_error",
                )
                return [], meta

        return [], meta

    def _validate_ocr_json(
        self,
        parsed: Dict[str, Any],
        *,
        expected_pages: Sequence[int],
        doc_id: str,
        source_kind: str,
    ) -> List[OCRPageResult]:
        raw_pages = parsed.get("pages")
        if not isinstance(raw_pages, list):
            return []

        expected_list = [int(p) for p in expected_pages]
        expected_set = set(expected_list)
        results_by_page: Dict[int, OCRPageResult] = {}

        # Detect relative 1..N numbering on mini-PDF batches if none match actual page numbers
        raw_nums = []
        for item in raw_pages:
            if isinstance(item, dict) and isinstance(item.get("page_number"), int):
                raw_nums.append(int(item["page_number"]))
        use_positional_map = (
            len(expected_list) > 0
            and not any(n in expected_set for n in raw_nums)
            and raw_nums == list(range(1, len(raw_nums) + 1))
            and len(raw_nums) <= len(expected_list)
        )

        for idx, item in enumerate(raw_pages):
            if not isinstance(item, dict):
                continue
            raw_pno = item.get("page_number")
            if use_positional_map and idx < len(expected_list):
                pno = expected_list[idx]
            elif isinstance(raw_pno, int) and raw_pno in expected_set:
                pno = raw_pno
            elif len(expected_list) == 1 and idx == 0 and raw_pno in (None, 1):
                pno = expected_list[0]
            else:
                continue  # Ignore hallucinated/out-of-range page numbers

            text_val = str(item.get("extracted_text") or "").strip()
            headings = [
                str(h).strip()
                for h in (item.get("headings") or [])
                if str(h or "").strip()
            ][:15]
            tables_raw = item.get("tables") or []
            tables: List[List[str]] = []
            if isinstance(tables_raw, list):
                for row in tables_raw[:30]:
                    if isinstance(row, list):
                        cells = [str(c or "").strip() for c in row if str(c or "").strip()]
                        if cells:
                            tables.append(cells)
            diag_raw = item.get("diagram_description")
            diagrams: List[str] = []
            if isinstance(diag_raw, list):
                diagrams = [str(d).strip() for d in diag_raw if str(d or "").strip()][:6]
            elif isinstance(diag_raw, str) and diag_raw.strip():
                diagrams = [diag_raw.strip()]

            raw_status = str(item.get("status") or "").lower().strip()
            has_readable = item.get("has_readable_content")
            has_any_content = bool(text_val or headings or tables or diagrams)

            if raw_status == "unsupported_language" and not has_any_content:
                page_status = "unsupported_language"
            elif not has_any_content or has_readable is False:
                page_status = "empty"
            elif raw_status == "partial":
                page_status = "partial"
            else:
                page_status = "completed"

            conf_raw = item.get("confidence")
            conf_val: Optional[float] = None
            if (
                isinstance(conf_raw, (int, float))
                and not isinstance(conf_raw, bool)
                and 0.0 <= float(conf_raw) <= 1.0
            ):
                conf_val = round(float(conf_raw), 3)

            lang_raw = item.get("language")
            lang_str = str(lang_raw).strip()[:24] if lang_raw else None
            warnings = [
                str(w).strip()
                for w in (item.get("warnings") or [])
                if str(w or "").strip()
            ]

            results_by_page[pno] = OCRPageResult(
                documentId=doc_id,
                pageNumber=pno,
                sourceKind=source_kind,
                extractedText=text_val,
                detectedHeadings=headings,
                tables=tables,
                diagramDescriptions=diagrams,
                extractionMethod="gemini_vision_ocr",
                confidence=conf_val,
                status=page_status,
                warnings=warnings,
                languageDetected=lang_str,
            )

        return [results_by_page[p] for p in expected_list if p in results_by_page]

    @staticmethod
    def _build_ocr_prompt(kind_label: str, page_numbers: Sequence[int]) -> str:
        pages_str = ", ".join(str(p) for p in page_numbers)
        return (
            f"Perform accurate OCR and strictly factual visual transcription on the provided {kind_label}(s).\n"
            f"Target page/slide numbers in exact attachment order: [{pages_str}].\n"
            "Rules:\n"
            "1. Transcribe ALL visible text, headings, labels, code snippets, tables, and chart/flowchart text in English, Telugu, or other visible languages.\n"
            "2. Summarize diagrams, flowcharts, and UI/architecture screenshots strictly using visible boxes, arrows, labels, and numbers.\n"
            "3. NEVER invent claims, frameworks, metrics, or details not visibly present.\n"
            "4. Preserve exact target page_number values from the list above.\n"
            "5. If a page/slide is blank or contains no readable text/diagram labels, set has_readable_content=false and status='empty'.\n"
            "6. Return confidence in [0.0, 1.0] ONLY as your calibrated estimate of OCR legibility, or null if uncertain.\n"
            "Return strictly JSON matching:\n"
            "{\"pages\": [{\"page_number\": int, \"has_readable_content\": bool, \"language\": str, "
            "\"extracted_text\": str, \"headings\": [str], \"tables\": [[str]], "
            "\"diagram_description\": str, \"confidence\": float|null, \"status\": \"completed\"|\"partial\"|\"empty\"|\"unsupported_language\", \"warnings\": [str]}]}"
        )

    def _run_tesseract_pdf(
        self,
        doc_id: str,
        pdf_bytes: bytes,
        pages_needing_ocr: Sequence[int],
    ) -> OCRDocumentResult:
        t0 = time.monotonic()
        res = OCRDocumentResult(
            documentId=doc_id,
            activated=True,
            provider="tesseract",
            model="tesseract-local",
            pagesRequiringOcr=list(pages_needing_ocr),
        )
        pdftoppm_bin = shutil.which("pdftoppm")
        tesseract_bin = shutil.which("tesseract")
        if not pdftoppm_bin or not tesseract_bin:
            res.status = "ocr_unavailable"
            res.errorCategory = "unavailable"
            res.errors.append("Local Tesseract/Poppler OCR tools are not installed.")
            return res

        tmp_dir = tempfile.mkdtemp(prefix="hh_ocr_")
        try:
            pdf_path = os.path.join(tmp_dir, "deck.pdf")
            with open(pdf_path, "wb") as f:
                f.write(pdf_bytes)
            target_pages = sorted(set(int(p) for p in pages_needing_ocr))[:int(getattr(settings, "OCR_MAX_PDF_PAGES", 20))]
            for pno in target_pages:
                prefix = os.path.join(tmp_dir, f"p{pno}")
                try:
                    subprocess.run(
                        [pdftoppm_bin, "-png", "-r", "150", "-f", str(pno), "-l", str(pno), pdf_path, prefix],
                        check=True,
                        timeout=15,
                    )
                    pngs = sorted(fn for fn in os.listdir(tmp_dir) if fn.startswith(f"p{pno}-") and fn.endswith(".png"))
                    if not pngs:
                        pngs = sorted(fn for fn in os.listdir(tmp_dir) if fn.startswith(f"p{pno}") and fn.endswith(".png"))
                    if not pngs:
                        res.pagesFailedOcr.append(pno)
                        continue
                    proc = subprocess.run(
                        [tesseract_bin, os.path.join(tmp_dir, pngs[0]), "stdout"],
                        capture_output=True,
                        text=True,
                        timeout=12,
                    )
                    txt = (proc.stdout or "").strip()
                    if txt:
                        res.pagesProcessedWithOcr.append(pno)
                        res.pages.append(OCRPageResult(
                            documentId=doc_id,
                            pageNumber=pno,
                            sourceKind="pdf_page",
                            extractedText=txt,
                            extractionMethod="tesseract_ocr",
                            confidence=None,
                            status="completed",
                        ))
                    else:
                        res.pagesFailedOcr.append(pno)
                        res.pages.append(OCRPageResult(
                            documentId=doc_id,
                            pageNumber=pno,
                            sourceKind="pdf_page",
                            extractedText="",
                            extractionMethod="tesseract_ocr",
                            confidence=None,
                            status="empty",
                        ))
                except Exception as exc:
                    res.pagesFailedOcr.append(pno)
                    res.warnings.append(f"Tesseract OCR failed on page {pno}: {type(exc).__name__}")
        finally:
            shutil.rmtree(tmp_dir, ignore_errors=True)

        res.processingDurationMs = int((time.monotonic() - t0) * 1000)
        if res.pagesProcessedWithOcr and not res.pagesFailedOcr:
            res.status = "ocr_completed"
        elif res.pagesProcessedWithOcr:
            res.status = "ocr_partial"
        elif any(p.status == "empty" for p in res.pages):
            res.status = "empty"
        else:
            res.status = "ocr_failed"
            res.errorCategory = "provider_error"
            res.errors.append("Local Tesseract OCR produced no readable text.")
        return res

    def _finalize_document_result(
        self,
        res: OCRDocumentResult,
        requested_pages: Sequence[int],
        batch_metas: Sequence[Dict[str, Any]],
        t0: float,
    ) -> OCRDocumentResult:
        res.processingDurationMs = int((time.monotonic() - t0) * 1000)
        for m in batch_metas:
            res.promptTokens += int(m.get("promptTokens") or 0)
            res.candidatesTokens += int(m.get("candidatesTokens") or 0)
            res.totalTokens += int(m.get("totalTokens") or 0)
            if m.get("model") and not res.model:
                res.model = str(m["model"])
            if isinstance(m.get("attempts"), list):
                res.attempts.extend(m["attempts"])
        res.estimatedCostUsd = _estimate_cost_usd(res.promptTokens, res.candidatesTokens)

        page_map = {p.pageNumber: p for p in res.pages}
        for pno in requested_pages:
            p = page_map.get(pno)
            if p and p.status in ("completed", "partial") and (p.extractedText or p.detectedHeadings or p.tables or p.diagramDescriptions):
                res.pagesProcessedWithOcr.append(pno)
            else:
                res.pagesFailedOcr.append(pno)

        categories = [m.get("errorCategory") for m in batch_metas if m.get("errorCategory")]
        err_msgs = [str(m.get("errorMessage")) for m in batch_metas if m.get("errorMessage")]
        if err_msgs:
            # Preserve unique chronological messages up to 5 entries without flooding UI strings
            unique_msgs = list(dict.fromkeys(err_msgs))[:5]
            res.errors.extend(unique_msgs)

        if res.pagesProcessedWithOcr:
            any_partial_page = any(page_map[p].status == "partial" for p in res.pagesProcessedWithOcr if p in page_map)
            if res.pagesFailedOcr or any_partial_page:
                res.status = "ocr_partial"
                if categories:
                    res.errorCategory = categories[0]
                if res.pagesFailedOcr:
                    res.warnings.append(
                        f"Partial OCR: extracted {len(res.pagesProcessedWithOcr)}/{len(requested_pages)} page(s)/slide(s); "
                        f"incomplete on page(s): {', '.join(map(str, res.pagesFailedOcr))}."
                    )
            else:
                res.status = "ocr_completed"
        elif any(p.status == "unsupported_language" for p in res.pages):
            res.status = "unsupported_language"
            res.errorCategory = "unsupported_language"
            res.errors.append("OCR detected content in an unsupported/unreadable script.")
        elif "timeout" in categories:
            res.status = "ocr_timeout"
            res.errorCategory = "timeout"
        elif "quota_exceeded" in categories:
            res.status = "ocr_rate_limited"
            res.errorCategory = "quota_exceeded"
        elif categories:
            res.status = "ocr_failed"
            res.errorCategory = categories[0]
        elif res.pages and all(p.status == "empty" for p in res.pages):
            res.status = "empty"
            res.errorCategory = "empty"
            res.errors.append("OCR completed but no readable text or diagrams were found on processed pages/slides.")
        else:
            res.status = "empty"
            res.errorCategory = "empty"
            res.errors.append("OCR produced empty output for the requested pages/slides.")

        logger.info(
            "OCR run finished",
            extra={
                "doc_id": res.documentId,
                "provider": res.provider,
                "model": res.model,
                "status": res.status,
                "pages_requested": len(requested_pages),
                "pages_succeeded": len(res.pagesProcessedWithOcr),
                "total_tokens": res.totalTokens,
                "duration_ms": res.processingDurationMs,
            },
        )
        return res

    def process_pptx_slides(
        self,
        doc_id: str,
        slide_image_blobs: Dict[int, List[bytes]],
    ) -> OCRDocumentResult:
        """
        Selectively OCR embedded images ONLY for PPTX slides lacking sufficient native text.
        slide_image_blobs: {slide_number: [raw_img_bytes, ...]}
        """
        t0 = time.monotonic()
        if not slide_image_blobs:
            return OCRDocumentResult(documentId=doc_id, status="not_needed")

        max_slides = max(1, int(getattr(settings, "OCR_MAX_PPTX_SLIDES", 30)))
        max_per_slide = max(1, int(getattr(settings, "OCR_MAX_IMAGES_PER_SLIDE", 4)))
        max_total_imgs = max(1, int(getattr(settings, "OCR_MAX_TOTAL_IMAGES", 30)))
        sorted_slides = sorted(slide_image_blobs.keys())

        warnings: List[str] = []
        if len(sorted_slides) > max_slides:
            warnings.append(f"OCR capped at {max_slides} PPTX slides (deck had {len(sorted_slides)} slides requiring OCR).")
            sorted_slides = sorted_slides[:max_slides]

        avail = self.check_availability()
        if not avail["available"]:
            return OCRDocumentResult(
                documentId=doc_id,
                activated=False,
                provider=avail["provider"],
                model=avail["model"],
                status=avail["status"],
                pagesRequiringOcr=sorted_slides,
                pagesFailedOcr=sorted_slides,
                warnings=warnings,
                errors=[avail["message"]],
                errorCategory=avail["category"],
            )

        if avail["provider"] != "gemini":
            return OCRDocumentResult(
                documentId=doc_id,
                activated=False,
                provider=avail["provider"],
                model=avail["model"],
                status="ocr_unavailable",
                pagesRequiringOcr=sorted_slides,
                pagesFailedOcr=sorted_slides,
                warnings=warnings,
                errors=["Tesseract-only mode cannot OCR embedded PPTX images directly; configure Gemini Vision OCR."],
                errorCategory="unavailable",
            )

        # Normalize & cap images before making external API calls
        normalized_by_slide: Dict[int, List[Tuple[bytes, str]]] = {}
        img_total = 0
        for s_no in sorted_slides:
            slide_imgs: List[Tuple[bytes, str]] = []
            for blob in slide_image_blobs.get(s_no, [])[:max_per_slide]:
                if img_total >= max_total_imgs:
                    warnings.append(f"OCR capped at {max_total_imgs} total images across slides.")
                    break
                norm_bytes, mime, warn = normalize_image_for_ocr(blob)
                if warn:
                    warnings.append(f"Slide {s_no}: {warn}")
                if norm_bytes:
                    slide_imgs.append((norm_bytes, mime))
                    img_total += 1
            if slide_imgs:
                normalized_by_slide[s_no] = slide_imgs

        res = OCRDocumentResult(
            documentId=doc_id,
            activated=True,
            provider="gemini",
            model=avail["model"],
            pagesRequiringOcr=sorted_slides,
            warnings=warnings,
        )
        if not normalized_by_slide:
            res.status = "empty"
            res.errorCategory = "empty"
            res.pagesFailedOcr = list(sorted_slides)
            res.errors.append("Embedded slide images could not be decoded into raster images for OCR.")
            return res

        batch_limit = max(1, int(getattr(settings, "OCR_PPTX_BATCH_SIZE", 3)))
        parts_limit = max(1, int(getattr(settings, "OCR_MAX_BATCH_PARTS", 4)))
        payload_cap = max(256 * 1024, int(getattr(settings, "OCR_MAX_BATCH_PAYLOAD_BYTES", 3 * 1024 * 1024)))
        batches: List[List[int]] = []
        cur_batch: List[int] = []
        cur_bytes = 0
        cur_parts = 0
        for s_no in sorted(normalized_by_slide.keys()):
            s_imgs = normalized_by_slide[s_no]
            s_bytes = sum(len(b) for b, _ in s_imgs)
            s_parts = len(s_imgs)
            if cur_batch and (
                len(cur_batch) >= batch_limit
                or (cur_bytes + s_bytes) > payload_cap
                or (cur_parts + s_parts) > parts_limit
            ):
                batches.append(cur_batch)
                cur_batch = []
                cur_bytes = 0
                cur_parts = 0
            cur_batch.append(s_no)
            cur_bytes += s_bytes
            cur_parts += s_parts
        if cur_batch:
            batches.append(cur_batch)

        timeout_s = max(0.5, float(getattr(settings, "OCR_TIMEOUT_SECONDS", 25.0)))
        effective_min_viable = min(
            max(0.5, float(getattr(settings, "OCR_MIN_VIABLE_REQUEST_SECONDS", 6.0))),
            timeout_s,
        )
        deadline = t0 + max(1.0, float(getattr(settings, "OCR_DOC_TOTAL_TIMEOUT_SECONDS", 90.0)))
        all_metas: List[Dict[str, Any]] = []

        def _run_batch(slide_nums: List[int]) -> Tuple[List[OCRPageResult], Dict[str, Any]]:
            parts: List[Dict[str, Any]] = [{"text": self._build_ocr_prompt("presentation slide", slide_nums)}]
            for s_no in slide_nums:
                parts.append({"text": f"Slide {s_no}:"})
                for img_b, mime in normalized_by_slide[s_no]:
                    parts.append({
                        "inlineData": {
                            "mimeType": mime,
                            "data": base64.b64encode(img_b).decode("ascii"),
                        }
                    })
            return self._call_gemini_ocr_parts(
                parts,
                slide_nums,
                source_kind="slide",
                doc_id=doc_id,
                deadline_monotonic=deadline,
            )

        timed_out_batches: List[List[int]] = []
        workers = min(len(batches), max(1, int(getattr(settings, "OCR_MAX_CONCURRENT_REQUESTS", 2))))
        if workers <= 1 or len(batches) == 1:
            for b in batches:
                p_res, meta = _run_batch(b)
                res.pages.extend(p_res)
                all_metas.append(meta)
                if len(b) > 1 and meta.get("errorCategory") == "timeout":
                    timed_out_batches.append(b)
        else:
            with ThreadPoolExecutor(max_workers=workers) as pool:
                fut_to_batch = {pool.submit(_run_batch, b): b for b in batches}
                for fut in as_completed(fut_to_batch):
                    b = fut_to_batch[fut]
                    p_res, meta = fut.result()
                    res.pages.extend(p_res)
                    all_metas.append(meta)
                    if len(b) > 1 and meta.get("errorCategory") == "timeout":
                        timed_out_batches.append(b)

        # Adaptive single-slide fallback recovery: when a multi-slide batch times out and
        # viable document budget remains, recover missing slides one-by-one.
        if timed_out_batches:
            recovered_pages = {p.pageNumber for p in res.pages if p.status in ("completed", "partial")}
            for failed_batch in timed_out_batches:
                for single_s in failed_batch:
                    if single_s in recovered_pages:
                        continue
                    if (deadline - time.monotonic()) < effective_min_viable:
                        break
                    p_res, meta = _run_batch([single_s])
                    res.pages.extend(p_res)
                    all_metas.append(meta)
                    for p in p_res:
                        if p.status in ("completed", "partial"):
                            recovered_pages.add(p.pageNumber)

        res.pages.sort(key=lambda p: p.pageNumber)
        normalized_by_slide.clear()
        return self._finalize_document_result(res, sorted_slides, all_metas, t0)

    def process_pdf_pages(
        self,
        doc_id: str,
        *,
        pdf_bytes: bytes,
        reader: Any,
        pages_needing_ocr: Sequence[int],
    ) -> OCRDocumentResult:
        """
        Selectively OCR only the PDF page numbers requiring OCR using mini-PDF slicing
        (via pypdf.PdfWriter) sent to Gemini Vision, or local Tesseract fallback.
        """
        t0 = time.monotonic()
        if not pages_needing_ocr:
            return OCRDocumentResult(documentId=doc_id, status="not_needed")

        max_pages = max(1, int(getattr(settings, "OCR_MAX_PDF_PAGES", 20)))
        target_pages = sorted(set(int(p) for p in pages_needing_ocr if int(p) >= 1))
        warnings: List[str] = []
        if len(target_pages) > max_pages:
            warnings.append(f"OCR capped at {max_pages} PDF pages ({len(target_pages)} pages needed OCR).")
            target_pages = target_pages[:max_pages]

        avail = self.check_availability()
        if not avail["available"]:
            return OCRDocumentResult(
                documentId=doc_id,
                activated=False,
                provider=avail["provider"],
                model=avail["model"],
                status=avail["status"],
                pagesRequiringOcr=target_pages,
                pagesFailedOcr=target_pages,
                warnings=warnings,
                errors=[avail["message"]],
                errorCategory=avail["category"],
            )

        if avail["provider"] == "tesseract":
            t_res = self._run_tesseract_pdf(doc_id, pdf_bytes, target_pages)
            t_res.warnings = warnings + t_res.warnings
            return t_res

        res = OCRDocumentResult(
            documentId=doc_id,
            activated=True,
            provider="gemini",
            model=avail["model"],
            pagesRequiringOcr=target_pages,
            warnings=warnings,
        )

        # Build bounded mini-PDF batches (containing ONLY the pages requiring OCR)
        import pypdf  # type: ignore

        batch_size = max(1, int(getattr(settings, "OCR_PDF_BATCH_SIZE", 3)))
        payload_cap = max(256 * 1024, int(getattr(settings, "OCR_MAX_BATCH_PAYLOAD_BYTES", 3 * 1024 * 1024)))
        mini_batches: List[Tuple[List[int], bytes, Optional[List[Tuple[int, bytes, str]]]]] = []

        def _slice_pdf_bytes(p_nums: List[int]) -> Optional[bytes]:
            writer = pypdf.PdfWriter()
            buf = io.BytesIO()
            try:
                for pno in p_nums:
                    if 1 <= pno <= len(reader.pages):
                        writer.add_page(reader.pages[pno - 1])
                writer.write(buf)
                return buf.getvalue()
            finally:
                try:
                    buf.close()
                except Exception:
                    pass

        idx = 0
        while idx < len(target_pages):
            slice_nums = target_pages[idx:idx + batch_size]
            sliced_bytes = _slice_pdf_bytes(slice_nums)
            if sliced_bytes and len(sliced_bytes) <= payload_cap:
                mini_batches.append((slice_nums, sliced_bytes, None))
                idx += len(slice_nums)
                continue

            # Split down to 1 page at a time if multi-page slice exceeded payload cap
            if len(slice_nums) > 1:
                for single_pno in slice_nums:
                    single_bytes = _slice_pdf_bytes([single_pno])
                    if single_bytes and len(single_bytes) <= payload_cap:
                        mini_batches.append(([single_pno], single_bytes, None))
                    else:
                        # Extract embedded raster image(s) from the oversized PDF page as normalized JPEGs
                        imgs: List[Tuple[int, bytes, str]] = []
                        try:
                            pg = reader.pages[single_pno - 1]
                            for pimg in (getattr(pg, "images", None) or [])[:int(getattr(settings, "OCR_MAX_IMAGES_PER_SLIDE", 4))]:
                                nb, mime, warn = normalize_image_for_ocr(getattr(pimg, "data", b""))
                                if warn:
                                    res.warnings.append(f"Page {single_pno}: {warn}")
                                if nb:
                                    imgs.append((single_pno, nb, mime))
                        except Exception:
                            pass
                        mini_batches.append(([single_pno], b"", imgs))
                idx += len(slice_nums)
            else:
                single_pno = slice_nums[0]
                imgs = []
                try:
                    pg = reader.pages[single_pno - 1]
                    for pimg in (getattr(pg, "images", None) or [])[:int(getattr(settings, "OCR_MAX_IMAGES_PER_SLIDE", 4))]:
                        nb, mime, warn = normalize_image_for_ocr(getattr(pimg, "data", b""))
                        if warn:
                            res.warnings.append(f"Page {single_pno}: {warn}")
                        if nb:
                            imgs.append((single_pno, nb, mime))
                except Exception:
                    pass
                mini_batches.append(([single_pno], b"", imgs))
                idx += 1

        timeout_s = max(0.5, float(getattr(settings, "OCR_TIMEOUT_SECONDS", 25.0)))
        effective_min_viable = min(
            max(0.5, float(getattr(settings, "OCR_MIN_VIABLE_REQUEST_SECONDS", 6.0))),
            timeout_s,
        )
        deadline = t0 + max(1.0, float(getattr(settings, "OCR_DOC_TOTAL_TIMEOUT_SECONDS", 90.0)))
        all_metas: List[Dict[str, Any]] = []

        def _run_pdf_batch(item: Tuple[List[int], bytes, Optional[List[Tuple[int, bytes, str]]]]) -> Tuple[List[OCRPageResult], Dict[str, Any]]:
            p_nums, m_bytes, fallback_imgs = item
            if m_bytes:
                # Sliced mini-PDF contains pages 1..len(p_nums); prompt Gemini with attachment-relative page numbers
                # and map back deterministically to the original document's global page numbers.
                rel_nums = list(range(1, len(p_nums) + 1))
                rel_to_global = {rel: glob for rel, glob in zip(rel_nums, p_nums)}
                parts: List[Dict[str, Any]] = [
                    {"text": self._build_ocr_prompt("scanned PDF page", rel_nums)},
                    {
                        "inlineData": {
                            "mimeType": "application/pdf",
                            "data": base64.b64encode(m_bytes).decode("ascii"),
                        }
                    },
                ]
                pages_out, meta = self._call_gemini_ocr_parts(
                    parts,
                    rel_nums,
                    source_kind="pdf_page",
                    doc_id=doc_id,
                    deadline_monotonic=deadline,
                )
                for p in pages_out:
                    p.pageNumber = rel_to_global.get(p.pageNumber, p.pageNumber)
                return pages_out, meta
            if fallback_imgs:
                parts = [{"text": self._build_ocr_prompt("scanned PDF page image", p_nums)}]
                for pno, img_b, mime in fallback_imgs:
                    parts.append({"text": f"Page {pno}:"})
                    parts.append({
                        "inlineData": {
                            "mimeType": mime,
                            "data": base64.b64encode(img_b).decode("ascii"),
                        }
                    })
                return self._call_gemini_ocr_parts(
                    parts,
                    p_nums,
                    source_kind="pdf_page",
                    doc_id=doc_id,
                    deadline_monotonic=deadline,
                )
            return [], {
                "errorCategory": "provider_error",
                "errorMessage": f"Page(s) {p_nums} exceeded OCR payload limit and yielded no extractable images.",
                "attempts": [],
            }

        timed_out_pdf_pages: List[int] = []
        workers = min(len(mini_batches), max(1, int(getattr(settings, "OCR_MAX_CONCURRENT_REQUESTS", 2))))
        if workers <= 1 or len(mini_batches) == 1:
            for item in mini_batches:
                p_res, meta = _run_pdf_batch(item)
                res.pages.extend(p_res)
                all_metas.append(meta)
                if len(item[0]) > 1 and meta.get("errorCategory") == "timeout":
                    timed_out_pdf_pages.extend(item[0])
        else:
            with ThreadPoolExecutor(max_workers=workers) as pool:
                fut_to_item = {pool.submit(_run_pdf_batch, item): item for item in mini_batches}
                for fut in as_completed(fut_to_item):
                    item = fut_to_item[fut]
                    p_res, meta = fut.result()
                    res.pages.extend(p_res)
                    all_metas.append(meta)
                    if len(item[0]) > 1 and meta.get("errorCategory") == "timeout":
                        timed_out_pdf_pages.extend(item[0])

        # Adaptive single-page fallback recovery when multi-page PDF batch timed out
        if timed_out_pdf_pages:
            recovered_pdf = {p.pageNumber for p in res.pages if p.status in ("completed", "partial")}
            for single_pno in timed_out_pdf_pages:
                if single_pno in recovered_pdf:
                    continue
                if (deadline - time.monotonic()) < effective_min_viable:
                    break
                sliced = _slice_pdf_bytes([single_pno])
                single_item: Tuple[List[int], bytes, Optional[List[Tuple[int, bytes, str]]]]
                if sliced and len(sliced) <= payload_cap:
                    single_item = ([single_pno], sliced, None)
                else:
                    s_imgs: List[Tuple[int, bytes, str]] = []
                    try:
                        pg = reader.pages[single_pno - 1]
                        for pimg in (getattr(pg, "images", None) or [])[:int(getattr(settings, "OCR_MAX_IMAGES_PER_SLIDE", 4))]:
                            nb, mime, _warn = normalize_image_for_ocr(getattr(pimg, "data", b""))
                            if nb:
                                s_imgs.append((single_pno, nb, mime))
                    except Exception:
                        pass
                    single_item = ([single_pno], b"", s_imgs)
                p_res, meta = _run_pdf_batch(single_item)
                res.pages.extend(p_res)
                all_metas.append(meta)
                for p in p_res:
                    if p.status in ("completed", "partial"):
                        recovered_pdf.add(p.pageNumber)

        res.pages.sort(key=lambda p: p.pageNumber)
        mini_batches.clear()
        return self._finalize_document_result(res, target_pages, all_metas, t0)


managed_ocr_service = ManagedOCRService()
