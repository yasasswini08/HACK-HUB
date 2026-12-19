"""
Shared bounded extraction concurrency coordinator and binary payload guard.

Guarantees:
1. Extraction concurrency is enforced across ALL event loops and routes via the
   actual running background thread lifetime (cancelling an awaiting coroutine
   cannot release a permit while the extraction thread is still executing).
2. Shared submission dictionaries are shallow-copied prior to background
   execution and stripped of binary keys in safe isolation (no concurrent
   dict mutation between event-loop and worker-thread frames).
3. Waiting requests are bounded by max queue depth and wait timeout, returning
   HTTP 503 under backpressure rather than accumulating unbounded memory.
"""
from __future__ import annotations

import asyncio
import base64
from collections import deque
from concurrent.futures import ThreadPoolExecutor
import os
import re
import tempfile
import threading
from typing import Any, Callable, Deque, Dict, Iterable, List, Optional, Tuple, TypeVar

from fastapi import HTTPException

from app.core.config import settings

T = TypeVar("T")

BINARY_B64_KEYS = ("pptx_bytes_b64", "pdf_bytes_b64", "ppt_bytes_b64")
BINARY_RAW_KEYS = ("pptx_bytes", "pdf_bytes", "ppt_bytes")
ALL_BINARY_KEYS = BINARY_B64_KEYS + BINARY_RAW_KEYS

FAILED_DOCUMENT_EXTRACTION_STATUSES = frozenset({
    "failed",
    "corrupted",
    "malformed",
    "password_protected",
    "empty",
    "unsupported",
    "dependency_missing",
    "unsupported_ocr",
})


def _normalize_pdf_name_escapes(raw: bytes) -> bytes:
    if b"#" not in raw:
        return raw
    return re.sub(
        rb"#([0-9A-Fa-f]{2})",
        lambda m: bytes([int(m.group(1), 16)]),
        raw,
    )


def contains_pdf_encrypt_token(pdf_bytes: bytes) -> bool:
    """
    Scan PDF bytes in bounded 256 KB overlapping chunks for /Encrypt after normalizing
    PDF #xx hex name escapes (catching /#45ncrypt, /En#63rypt, etc.) without allocating
    a full-buffer copy.
    """
    if not pdf_bytes:
        return False
    chunk_size = 256 * 1024
    overlap = 256
    total = len(pdf_bytes)
    for pos in range(0, total, chunk_size):
        window = pdf_bytes[pos:min(total, pos + chunk_size + overlap)]
        if re.search(rb"/Encrypt\b", _normalize_pdf_name_escapes(window)):
            return True
    return False


def check_blocked_presentation_extraction(submission: Any) -> Optional[Tuple[str, str]]:
    """
    Fail-closed presentation/PDF extraction check for legacy and non-idea evaluation
    routes. Returns (status, reason) if pitch-only scoring must be blocked, else None.
    """
    if not isinstance(submission, dict):
        return None

    pre_status = str(submission.get("presentationExtractionStatus") or "").lower().strip()
    pre_errors = submission.get("presentationExtractionErrors") or []
    pre_text = str(submission.get("presentationExtractedText") or "").strip()

    if pre_status in FAILED_DOCUMENT_EXTRACTION_STATUSES:
        err_msg = ""
        if isinstance(pre_errors, list):
            err_msg = next((str(e).strip() for e in pre_errors if str(e or "").strip()), "")
        if not err_msg:
            if pre_status == "password_protected":
                err_msg = (
                    "Uploaded PDF is password-protected or encrypted. "
                    "Pitch text cannot be evaluated as a substitute."
                )
            else:
                err_msg = (
                    f"Presentation extraction failed (status: {pre_status}). "
                    "Pitch text cannot be evaluated as a substitute."
                )
        return pre_status, err_msg

    if (
        isinstance(pre_errors, list)
        and any(str(e or "").strip() for e in pre_errors)
        and not pre_text
    ):
        first_err = next(str(e).strip() for e in pre_errors if str(e or "").strip())
        return "failed", first_err

    max_file_bytes = max(1024, int(settings.MAX_UPLOAD_FILE_BYTES))
    max_b64_chars = ((max_file_bytes * 4) // 3) + 64
    pdf_bytes: Optional[bytes] = None

    raw_pdf = submission.get("pdf_bytes")
    if isinstance(raw_pdf, (bytes, bytearray)):
        if len(raw_pdf) > max_file_bytes:
            return "failed", f"Uploaded PDF exceeds maximum allowed size ({max_file_bytes} bytes)."
        pdf_bytes = bytes(raw_pdf)
    else:
        b64_pdf = submission.get("pdf_bytes_b64")
        if isinstance(b64_pdf, str):
            stripped = b64_pdf.strip()
            if not stripped:
                return "empty", "Uploaded PDF file is empty (0 bytes)."
            if len(stripped) > max_b64_chars:
                return "failed", f"Encoded PDF payload exceeds maximum allowed size ({max_file_bytes} bytes decoded)."
            try:
                decoded = base64.b64decode(stripped, validate=True)
            except Exception:
                return "corrupted", "Uploaded PDF payload could not be decoded (corrupted or invalid base64)."
            if len(decoded) > max_file_bytes:
                return "failed", f"Uploaded PDF exceeds maximum allowed size ({max_file_bytes} bytes)."
            pdf_bytes = decoded

    if pdf_bytes is not None:
        if len(pdf_bytes) == 0:
            return "empty", "Uploaded PDF file is empty (0 bytes)."
        if b"%PDF-" not in pdf_bytes[:1024]:
            return "corrupted", "Uploaded PDF file is corrupted or missing the %PDF- header signature."
        if contains_pdf_encrypt_token(pdf_bytes):
            return (
                "password_protected",
                "Uploaded PDF is password-protected or encrypted. "
                "Pitch text cannot be evaluated as a substitute.",
            )

    return None


def validate_submission_payload_limits(submission: Any) -> None:
    if not isinstance(submission, dict):
        raise HTTPException(status_code=400, detail="Submission payload must be an object.")
    max_file_bytes = max(1024, int(settings.MAX_UPLOAD_FILE_BYTES))
    max_b64_chars = ((max_file_bytes * 4) // 3) + 64
    for key in BINARY_B64_KEYS:
        val = submission.get(key)
        if val is None:
            continue
        if not isinstance(val, str):
            raise HTTPException(status_code=400, detail=f"Field '{key}' must be a base64 string.")
        if len(val) > max_b64_chars:
            raise HTTPException(
                status_code=413,
                detail=f"Encoded file payload '{key}' exceeds maximum allowed size ({max_file_bytes} bytes decoded).",
            )
    for key in BINARY_RAW_KEYS:
        val = submission.get(key)
        if isinstance(val, (bytes, bytearray)) and len(val) > max_file_bytes:
            raise HTTPException(
                status_code=413,
                detail=f"File payload '{key}' exceeds maximum allowed size ({max_file_bytes} bytes).",
            )


def strip_binary_keys(submission: Any) -> None:
    if not isinstance(submission, dict):
        return
    for key in ALL_BINARY_KEYS:
        submission.pop(key, None)


def take_submission_snapshot(submission: Any, *, strip_source: bool = False) -> Dict[str, Any]:
    """
    Create an isolated shallow copy of submission for worker-thread execution.
    When strip_source=True, large binary keys are popped from the caller's dict
    immediately so request models do not retain ~27 MB base64 strings after handoff.
    """
    if not isinstance(submission, dict):
        return {}
    snap = dict(submission)
    if strip_source:
        strip_binary_keys(submission)
    return snap


class ExtractionCoordinator:
    """
    Thread-lifetime-coupled extraction limiter with bounded FIFO queue and
    wait timeout.
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._in_flight: int = 0
        self._peak_in_flight: int = 0
        self._waiters: Deque[Dict[str, Any]] = deque()
        self._executor = ThreadPoolExecutor(max_workers=16, thread_name_prefix="hh-extract")

    def _current_limit(self) -> int:
        return max(1, int(getattr(settings, "MAX_CONCURRENT_EXTRACTIONS", 1)))

    def _current_max_queue(self) -> int:
        return max(1, int(getattr(settings, "MAX_EXTRACTION_QUEUE_DEPTH", 4)))

    def _current_timeout(self) -> float:
        return max(0.05, float(getattr(settings, "EXTRACTION_QUEUE_TIMEOUT_SECONDS", 30.0)))

    def get_stats(self) -> Dict[str, int]:
        with self._lock:
            return {
                "in_flight": self._in_flight,
                "queued": len(self._waiters),
                "peak_in_flight": self._peak_in_flight,
            }

    def reset_peak_stats(self) -> None:
        with self._lock:
            self._peak_in_flight = self._in_flight

    def _dispatch_next_locked(self) -> None:
        limit = self._current_limit()
        while self._in_flight < limit and self._waiters:
            waiter = self._waiters.popleft()
            self._in_flight += 1
            if self._in_flight > self._peak_in_flight:
                self._peak_in_flight = self._in_flight
            waiter["granted"] = True
            loop = waiter["loop"]
            event = waiter["event"]
            try:
                loop.call_soon_threadsafe(event.set)
            except RuntimeError:
                # Loop closed before waiter resumed; reclaim slot and wake next valid waiter.
                self._in_flight = max(0, self._in_flight - 1)
                waiter["granted"] = False

    def _release_slot(self) -> None:
        with self._lock:
            self._in_flight = max(0, self._in_flight - 1)
            self._dispatch_next_locked()

    async def _acquire_slot(self) -> None:
        loop = asyncio.get_running_loop()
        waiter: Optional[Dict[str, Any]] = None

        with self._lock:
            limit = self._current_limit()
            if self._in_flight < limit and not self._waiters:
                self._in_flight += 1
                if self._in_flight > self._peak_in_flight:
                    self._peak_in_flight = self._in_flight
                return
            max_queue = self._current_max_queue()
            if len(self._waiters) >= max_queue:
                raise HTTPException(
                    status_code=503,
                    detail="Extraction queue is full. Please retry shortly.",
                )
            ev = asyncio.Event()
            waiter = {"loop": loop, "event": ev, "granted": False}
            self._waiters.append(waiter)

        timeout_s = self._current_timeout()
        try:
            await asyncio.wait_for(waiter["event"].wait(), timeout=timeout_s)
        except BaseException as exc:
            reclaim_granted = False
            with self._lock:
                if waiter["granted"]:
                    reclaim_granted = True
                else:
                    try:
                        self._waiters.remove(waiter)
                    except ValueError:
                        pass
            if reclaim_granted:
                self._release_slot()
            if isinstance(exc, asyncio.TimeoutError):
                raise HTTPException(
                    status_code=503,
                    detail="Timed out waiting in extraction queue. Please retry shortly.",
                ) from exc
            raise

    @staticmethod
    def _spool_large_binaries(
        cleanup_targets: Tuple[Dict[str, Any], ...],
    ) -> List[Tuple[Dict[str, Any], str, str, bool]]:
        """
        Offload large (>= BINARY_SPOOL_THRESHOLD_BYTES) binary payloads from queued
        submission dicts to temporary files before awaiting the extraction semaphore so
        queued requests do not pin multi-megabyte buffers/strings in Python heap.
        Returns [(target_dict, restore_key, tmp_path, is_text_b64), ...].
        """
        threshold = max(64 * 1024, int(getattr(settings, "BINARY_SPOOL_THRESHOLD_BYTES", 512 * 1024)))
        spooled: List[Tuple[Dict[str, Any], str, str, bool]] = []
        seen_dicts = set()

        for d in cleanup_targets:
            if not isinstance(d, dict) or id(d) in seen_dicts:
                continue
            seen_dicts.add(id(d))

            for b64_key, raw_key in zip(BINARY_B64_KEYS, BINARY_RAW_KEYS):
                val = d.get(raw_key)
                if isinstance(val, (bytes, bytearray)) and len(val) >= threshold:
                    fd, tmp_path = tempfile.mkstemp(prefix="hh_ext_", suffix=".bin")
                    fd_owned = True
                    try:
                        f_obj = os.fdopen(fd, "wb")
                        fd_owned = False
                        with f_obj as f:
                            f.write(val)
                        d.pop(raw_key, None)
                        spooled.append((d, raw_key, tmp_path, False))
                    except Exception:
                        try:
                            os.unlink(tmp_path)
                        except OSError:
                            pass
                        raise
                    finally:
                        if fd_owned:
                            try:
                                os.close(fd)
                            except OSError:
                                pass

                b64_val = d.pop(b64_key, None)
                if isinstance(b64_val, str) and len(b64_val) >= threshold:
                    fd, tmp_path = tempfile.mkstemp(prefix="hh_ext_", suffix=".bin")
                    fd_owned = True
                    raw_str = b64_val
                    b64_val = None
                    try:
                        if raw_str and (raw_str[0].isspace() or raw_str[-1].isspace()):
                            raw_str = raw_str.strip()
                        # Stream-decode 4 MB aligned base64 slices directly to disk when free of inner whitespace
                        if not any(ch in raw_str for ch in ("\n", "\r", " ", "\t")):
                            chunk_chars = 4 * 1024 * 1024  # multiple of 4
                            f_obj = os.fdopen(fd, "wb")
                            fd_owned = False
                            with f_obj as f:
                                for offset in range(0, len(raw_str), chunk_chars):
                                    f.write(base64.b64decode(raw_str[offset:offset + chunk_chars], validate=True))
                        else:
                            decoded = base64.b64decode(raw_str, validate=True)
                            f_obj = os.fdopen(fd, "wb")
                            fd_owned = False
                            with f_obj as f:
                                f.write(decoded)
                            del decoded
                        del raw_str
                        spooled.append((d, raw_key, tmp_path, False))
                    except Exception:
                        # Close original mkstemp descriptor if os.fdopen never took ownership
                        if fd_owned:
                            fd_owned = False
                            try:
                                os.close(fd)
                            except OSError:
                                pass
                        # Fallback: preserve malformed base64 string on disk so extractor marks it corrupted cleanly
                        try:
                            with open(tmp_path, "wb") as f:
                                f.write((raw_str or "").encode("utf-8", errors="ignore"))
                            del raw_str
                            spooled.append((d, b64_key, tmp_path, True))
                        except Exception:
                            try:
                                os.unlink(tmp_path)
                            except OSError:
                                pass
                            raise
                    finally:
                        if fd_owned:
                            try:
                                os.close(fd)
                            except OSError:
                                pass
                elif b64_val is not None:
                    d[b64_key] = b64_val
        return spooled

    @staticmethod
    def _restore_spooled_binaries(
        spooled: List[Tuple[Dict[str, Any], str, str, bool]],
    ) -> None:
        for d, key, tmp_path, is_text in spooled:
            try:
                with open(tmp_path, "rb") as f:
                    raw = f.read()
                d[key] = raw.decode("utf-8", errors="ignore") if is_text else raw
            finally:
                try:
                    os.unlink(tmp_path)
                except OSError:
                    pass

    @staticmethod
    def _cleanup_spooled_files(
        spooled: List[Tuple[Dict[str, Any], str, str, bool]],
    ) -> None:
        for _, _, tmp_path, _ in spooled:
            try:
                os.unlink(tmp_path)
            except OSError:
                pass

    async def run(
        self,
        fn: Callable[..., T],
        *args: Any,
        binary_cleanup_dicts: Iterable[Dict[str, Any]] = (),
        **kwargs: Any,
    ) -> T:
        """
        Execute blocking extraction `fn(*args, **kwargs)` in a worker thread while
        holding an extraction permit until the thread completes (even if the client
        coroutine is cancelled mid-flight).
        Large binary payloads are spooled to disk while waiting in the queue so
        queued requests do not exhaust 512 MB RAM deployments.
        """
        cleanup_targets: Tuple[Dict[str, Any], ...] = tuple(binary_cleanup_dicts or ())
        spooled = self._spool_large_binaries(cleanup_targets)
        try:
            await self._acquire_slot()
        except BaseException:
            self._cleanup_spooled_files(spooled)
            for d in cleanup_targets:
                strip_binary_keys(d)
            raise

        def _thread_entry() -> T:
            try:
                if spooled:
                    self._restore_spooled_binaries(spooled)
                return fn(*args, **kwargs)
            finally:
                self._cleanup_spooled_files(spooled)
                for d in cleanup_targets:
                    strip_binary_keys(d)
                self._release_slot()

        loop = asyncio.get_running_loop()
        try:
            fut = loop.run_in_executor(self._executor, _thread_entry)
        except BaseException:
            # Executor submission itself failed before starting thread; release safely.
            self._cleanup_spooled_files(spooled)
            for d in cleanup_targets:
                strip_binary_keys(d)
            self._release_slot()
            raise
        return await fut


extraction_coordinator = ExtractionCoordinator()


class HeavyRequestAdmissionGate:
    """
    Global pre-buffering admission controller & working-set memory budget for heavy
    HTTP requests (> HEAVY_REQUEST_THRESHOLD_BYTES).
    Prevents concurrent requests from buffering multi-megabyte HTTP bodies and
    parsing JSON/Pydantic models simultaneously before extraction throttling triggers.
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._active_requests: int = 0
        self._active_mem_bytes: int = 0
        self._peak_active_requests: int = 0
        self._peak_mem_bytes: int = 0
        self._waiters: Deque[Dict[str, Any]] = deque()

    def _limits(self) -> Tuple[int, int, int, float]:
        max_conc = max(1, int(getattr(settings, "MAX_CONCURRENT_HEAVY_REQUESTS", 1)))
        max_queue = max(1, int(getattr(settings, "MAX_HEAVY_REQUEST_QUEUE_DEPTH", 4)))
        budget = max(32 * 1024 * 1024, int(getattr(settings, "MAX_HEAVY_ACTIVE_MEMORY_BYTES", 128 * 1024 * 1024)))
        timeout_s = max(0.05, float(getattr(settings, "HEAVY_REQUEST_TIMEOUT_SECONDS", 30.0)))
        return max_conc, max_queue, budget, timeout_s

    def get_stats(self) -> Dict[str, int]:
        with self._lock:
            return {
                "active_requests": self._active_requests,
                "active_mem_bytes": self._active_mem_bytes,
                "queued": len(self._waiters),
                "peak_active_requests": self._peak_active_requests,
                "peak_mem_bytes": self._peak_mem_bytes,
            }

    def reset_peak_stats(self) -> None:
        with self._lock:
            self._peak_active_requests = self._active_requests
            self._peak_mem_bytes = self._active_mem_bytes

    def _can_admit_locked(self, est_mem: int, max_conc: int, budget: int) -> bool:
        if self._active_requests >= max_conc:
            return False
        if self._active_requests == 0:
            return True
        return (self._active_mem_bytes + est_mem) <= budget

    def _dispatch_next_locked(self) -> None:
        max_conc, _, budget, _ = self._limits()
        while self._waiters:
            nxt = self._waiters[0]
            if not self._can_admit_locked(nxt["est_mem"], max_conc, budget):
                break
            self._waiters.popleft()
            self._active_requests += 1
            self._active_mem_bytes += nxt["est_mem"]
            self._peak_active_requests = max(self._peak_active_requests, self._active_requests)
            self._peak_mem_bytes = max(self._peak_mem_bytes, self._active_mem_bytes)
            nxt["granted"] = True
            try:
                nxt["loop"].call_soon_threadsafe(nxt["event"].set)
            except RuntimeError:
                self._active_requests = max(0, self._active_requests - 1)
                self._active_mem_bytes = max(0, self._active_mem_bytes - nxt["est_mem"])
                nxt["granted"] = False

    def release(self, est_mem: int) -> None:
        with self._lock:
            self._active_requests = max(0, self._active_requests - 1)
            self._active_mem_bytes = max(0, self._active_mem_bytes - max(0, int(est_mem)))
            self._dispatch_next_locked()

    async def acquire(self, est_mem: int) -> int:
        loop = asyncio.get_running_loop()
        est = max(1024, int(est_mem))
        waiter: Optional[Dict[str, Any]] = None

        with self._lock:
            max_conc, max_queue, budget, timeout_s = self._limits()
            if not self._waiters and self._can_admit_locked(est, max_conc, budget):
                self._active_requests += 1
                self._active_mem_bytes += est
                self._peak_active_requests = max(self._peak_active_requests, self._active_requests)
                self._peak_mem_bytes = max(self._peak_mem_bytes, self._active_mem_bytes)
                return est
            if len(self._waiters) >= max_queue:
                raise HTTPException(
                    status_code=503,
                    detail="Heavy payload admission queue is full. Please retry shortly.",
                )
            ev = asyncio.Event()
            waiter = {"loop": loop, "event": ev, "granted": False, "est_mem": est}
            self._waiters.append(waiter)

        try:
            await asyncio.wait_for(waiter["event"].wait(), timeout=timeout_s)
            return est
        except BaseException as exc:
            reclaim = False
            with self._lock:
                if waiter["granted"]:
                    reclaim = True
                else:
                    try:
                        self._waiters.remove(waiter)
                    except ValueError:
                        pass
            if reclaim:
                self.release(est)
            if isinstance(exc, asyncio.TimeoutError):
                raise HTTPException(
                    status_code=503,
                    detail="Timed out waiting for heavy request admission. Please retry shortly.",
                ) from exc
            raise


heavy_request_gate = HeavyRequestAdmissionGate()
