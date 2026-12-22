"""
HackHub AI — Submission Extractor for Idea Evaluation
Extracts structured text from PPT, PPTX, PDF presentations, and text pitches.

Accepted formats:
  - PowerPoint (.pptx / .ppt) — extracts slide titles, body text, speaker notes, tables
  - PDF (.pdf) — extracts selectable text in page order, OCR when available, handles encrypted/corrupted files gracefully
  - Text pitch — processes description/readme text with passage segmentation

Extraction failures are recorded explicitly and never auto-reject submissions.
"""
import io
import os
import posixpath
import re
import zlib
import zipfile
import base64
import logging
import hashlib
import shutil
from typing import Dict, List, Any, Optional, Tuple
from dataclasses import dataclass, field

from app.core.config import settings

logger = logging.getLogger(__name__)

SUPPORTED_DECK_FORMATS = {"pptx", "ppt", "pdf"}
UNSUPPORTED_DECK_EXTENSIONS = {
    ".docx", ".doc", ".txt", ".md", ".rtf", ".odt", ".odp", ".key",
    ".pages", ".csv", ".xlsx", ".xls", ".zip", ".rar", ".7z",
    ".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg",
    ".mp4", ".mov", ".avi", ".json", ".xml", ".html", ".htm",
}


@dataclass
class ExtractedPassage:
    """A single passage extracted from the student's proposal."""
    text: str
    source_type: str  # "slide_title", "slide_body", "speaker_notes", "table_cell", "text_pitch", "attachment_text"
    slide_number: Optional[int] = None
    location_label: str = ""
    char_count: int = 0

    def __post_init__(self):
        self.char_count = len(self.text)


@dataclass
class ExtractionResult:
    """Complete extraction output from a student submission."""
    # Combined full text
    full_text: str = ""
    # Structured passages with provenance
    passages: List[ExtractedPassage] = field(default_factory=list)
    # Metadata
    format_type: str = ""  # "pptx", "text_pitch", "rejected"
    slide_count: int = 0
    total_chars: int = 0
    # Extraction status
    success: bool = True
    extraction_status: str = "completed"  # "completed" | "partial" | "empty" | "corrupted" | "malformed" | "password_protected" | "unsupported" | "dependency_missing" | "failed"
    failure_code: str = ""
    recoverable: Optional[bool] = None
    archive_stats: Dict[str, Any] = field(default_factory=dict)
    extraction_errors: List[str] = field(default_factory=list)
    extraction_warnings: List[str] = field(default_factory=list)
    # Content hash for reproducibility
    content_hash: str = ""

    # Normalized fields separating official problem context from team-authored evidence
    project_title: str = ""
    problem_statement_text: str = ""      # Content from problemStatementText field
    proposed_solution: str = ""           # Content from proposedSolution field
    core_innovation: str = ""             # Content from coreInnovation field
    implementation_approach: str = ""     # Content from implementationApproach field
    tech_stack: List[str] = field(default_factory=list)
    model_details: str = ""
    pitch_deck_url: str = ""
    idea_document_url: str = ""
    architecture_document_url: str = ""
    
    # Team-authored evidence isolated from problem context
    team_authored_text: str = ""          # Concatenation of purely solution-oriented fields
    deduplicated_text: str = ""           # Text with verbatim repeated blocks collapsed
    repeated_blocks_count: int = 0        # Count of identical/near-identical blocks repeated across fields
    # Visual metadata collected during the single PPTX parse (prevents second decode/parse)
    slide_visuals: Dict[int, Dict[str, Any]] = field(default_factory=dict)
    # Unified extraction contract & managed OCR diagnostics
    image_count: int = 0
    ocr_required: bool = False
    ocr_activated: bool = False
    ocr_status: str = "not_needed"  # "not_needed" | "ocr_completed" | "ocr_partial" | "ocr_failed" | "ocr_disabled" | "ocr_unavailable" | "ocr_timeout" | "ocr_rate_limited" | "empty" | "unsupported_language"
    ocr_provider: str = ""
    ocr_model: str = ""
    pages_requiring_ocr: List[int] = field(default_factory=list)
    pages_processed_with_ocr: List[int] = field(default_factory=list)
    pages_failed_ocr: List[int] = field(default_factory=list)
    ocr_page_results: Dict[int, Dict[str, Any]] = field(default_factory=dict)
    ocr_tokens: Dict[str, Any] = field(default_factory=dict)
    ocr_attempt_id: str = ""
    ocr_attempts: List[Dict[str, Any]] = field(default_factory=list)
    missing_sections: List[str] = field(default_factory=list)
    extraction_method: str = ""

    def get_passages_by_type(self, source_type: str) -> List[ExtractedPassage]:
        return [p for p in self.passages if p.source_type == source_type]


class SubmissionExtractor:
    """
    Extracts structured text from student idea submissions.
    Supports PPTX, PPT, PDF, and text pitches.
    """

    # Maximum content limits to prevent abuse and OOM on RAM-constrained deployments
    MAX_SLIDES = 30
    MAX_TEXT_LENGTH = 50000  # chars
    MAX_FILE_BYTES = 20 * 1024 * 1024  # 20 MB decoded payload cap
    MAX_ZIP_ENTRIES = 5000
    MAX_ZIP_ENTRY_BYTES = 25 * 1024 * 1024
    MAX_ZIP_UNCOMPRESSED_BYTES = 100 * 1024 * 1024
    MAX_ZIP_COMPRESSION_RATIO = 100.0
    MAX_ZIP_CUMULATIVE_COMPRESSION_RATIO = 120.0
    MAX_PDF_DECOMPRESSED_BYTES = 50 * 1024 * 1024
    MAX_PPT_SCAN_BYTES = 5 * 1024 * 1024

    def _effective_limit(self, attr_name: str, setting_name: str, fallback: Any) -> Any:
        if attr_name in self.__dict__:
            return self.__dict__[attr_name]
        val = getattr(settings, setting_name, None)
        if val is not None:
            return val
        return getattr(type(self), attr_name, fallback)

    @staticmethod
    def _is_unsafe_archive_path(raw_name: str) -> Tuple[bool, str]:
        if not raw_name or "\x00" in raw_name:
            return True, ""
        # Reject backslashes or mixed-separator traversal
        if "\\" in raw_name:
            return True, ""
        if raw_name.startswith("/"):
            return True, ""
        if re.match(r"^[A-Za-z]:", raw_name):
            return True, ""
        parts = raw_name.split("/")
        if any(part in ("..", ".") for part in parts):
            return True, ""
        norm = posixpath.normpath(raw_name).lstrip("./")
        if not norm or norm.startswith("..") or norm.startswith("/"):
            return True, ""
        return False, norm
    FAILED_PRE_STATUSES = frozenset({
        "failed",
        "corrupted",
        "malformed",
        "password_protected",
        "empty",
        "unsupported",
        "dependency_missing",
        "unsupported_ocr",
        "ocr_disabled",
        "ocr_timeout",
        "ocr_rate_limited",
        "ocr_failed",
        "unsupported_language",
    })

    def _apply_pre_extraction_failure(
        self,
        submission: Dict[str, Any],
        result: ExtractionResult,
        format_label: str,
    ) -> Optional[ExtractionResult]:
        """Block text-pitch fallback when presentation metadata records an extraction failure and no valid binary exists."""
        pre_status = str(submission.get("presentationExtractionStatus") or "").lower().strip()
        pre_errors = submission.get("presentationExtractionErrors") or []
        if pre_status in self.FAILED_PRE_STATUSES or (
            isinstance(pre_errors, list) and any(str(e or "").strip() for e in pre_errors)
            and not (submission.get("presentationExtractedText") or "").strip()
        ):
            result.success = False
            result.extraction_status = pre_status if pre_status in self.FAILED_PRE_STATUSES else "failed"
            if isinstance(pre_errors, list) and pre_errors:
                result.extraction_errors.extend(str(e) for e in pre_errors if e)
            else:
                result.extraction_errors.append(
                    f"{format_label} presentation document could not be extracted (status: {result.extraction_status})."
                )
            return result
        return None

    def extract(
        self,
        submission: Dict[str, Any],
        submission_format: Optional[str] = None,
    ) -> ExtractionResult:
        """
        Main extraction entry point.
        Examines submission content and extracts structured passages.
        """
        result = ExtractionResult()

        # Detect format
        fmt = self._detect_format(submission, submission_format)

        if fmt == "pptx":
            result = self._extract_pptx(submission, result)
        elif fmt == "ppt":
            result = self._extract_ppt(submission, result)
        elif fmt == "pdf":
            result = self._extract_pdf(submission, result)
        elif fmt == "unsupported":
            bad_name = (
                submission.get("presentationFileName")
                or submission_format
                or submission.get("presentationFormat")
                or "unknown"
            )
            result.format_type = "unsupported"
            result.success = False
            result.extraction_status = "unsupported"
            result.failure_code = "unsupported_presentation"
            result.recoverable = False
            result.extraction_errors.append(
                f"Unsupported presentation format ({bad_name}). Upload a valid .pptx, .ppt, or .pdf presentation."
            )
        else:
            result = self._extract_text_pitch(submission, result)

        # Compute content hash
        result.content_hash = hashlib.sha256(
            result.full_text.encode("utf-8")
        ).hexdigest()[:16]

        return result

    def _detect_format(
        self, submission: Dict[str, Any], hint: Optional[str]
    ) -> str:
        """Detect submission format from hint, uploaded file metadata, extension, or content."""
        fmt_hint = hint or submission.get("presentationFormat")
        if fmt_hint:
            hint_lower = str(fmt_hint).lower().strip().lstrip(".")
            if hint_lower in ("pptx", "powerpoint"):
                return "pptx"
            if hint_lower == "ppt":
                return "ppt"
            if hint_lower == "pdf":
                return "pdf"
            if hint_lower in ("text", "pitch", "text_pitch"):
                return "text"
            if hint_lower:
                return "unsupported"

        if "pptx_bytes" in submission or "pptx_bytes_b64" in submission:
            return "pptx"
        if "pdf_bytes" in submission or "pdf_bytes_b64" in submission:
            return "pdf"
        if "ppt_bytes" in submission or "ppt_bytes_b64" in submission:
            return "ppt"

        fname = (submission.get("presentationFileName") or "").lower().strip()
        if fname:
            if fname.endswith(".pptx"):
                return "pptx"
            if fname.endswith(".ppt"):
                return "ppt"
            if fname.endswith(".pdf"):
                return "pdf"
            _, ext = os.path.splitext(fname)
            if ext in UNSUPPORTED_DECK_EXTENSIONS or (ext and ext not in {".pptx", ".ppt", ".pdf"}):
                return "unsupported"

        # Check attachments for file extensions
        attachments = submission.get("attachments", [])
        for att in attachments:
            name = (att.get("name", "") or att.get("url", "")).lower()
            if name.endswith(".pptx"):
                return "pptx"
            if name.endswith(".ppt"):
                return "ppt"
            if name.endswith(".pdf"):
                return "pdf"

        # Check presentationLink
        plink = (submission.get("presentationLink", "") or "").lower()
        if plink.endswith(".pptx"):
            return "pptx"
        if plink.endswith(".ppt"):
            return "ppt"
        if plink.endswith(".pdf"):
            return "pdf"

        # Default: text pitch
        return "text"

    def _decode_bytes_checked(
        self, submission: Dict[str, Any], raw_key: str, b64_key: str
    ) -> Tuple[Optional[bytes], Optional[str], Optional[str]]:
        """
        Decode binary submission content with strict pre-decode and post-decode size caps.
        Returns (decoded_bytes, error_status, error_message).
        """
        max_bytes = self.MAX_FILE_BYTES
        max_b64_chars = ((max_bytes * 4) // 3) + 64

        raw = submission.get(raw_key)
        if isinstance(raw, (bytes, bytearray)):
            if len(raw) > max_bytes:
                return None, "failed", f"Uploaded file ({len(raw)} bytes) exceeds the 20 MB extraction limit."
            return bytes(raw), None, None

        b64 = submission.get(b64_key)
        if isinstance(b64, str):
            stripped = b64.strip()
            if stripped == "":
                return b"", None, None
            if len(stripped) > max_b64_chars:
                return None, "failed", f"Encoded file payload exceeds the 20 MB extraction limit."
            try:
                decoded = base64.b64decode(stripped, validate=True)
            except Exception:
                return None, "corrupted", "Uploaded payload could not be decoded (corrupted or invalid binary upload)."
            if len(decoded) > max_bytes:
                return None, "failed", f"Uploaded file ({len(decoded)} bytes) exceeds the 20 MB extraction limit."
            return decoded, None, None
        return None, None, None

    def _decode_bytes(self, submission: Dict[str, Any], raw_key: str, b64_key: str) -> Optional[bytes]:
        data, _, _ = self._decode_bytes_checked(submission, raw_key, b64_key)
        return data

    def _validate_pptx_zip(
        self, pptx_bytes: bytes, stats_out: Optional[Dict[str, Any]] = None
    ) -> Optional[Tuple[str, str, str, bool]]:
        """
        Validate OOXML ZIP structure, path safety, encryption flags, XML entity bombs,
        and streaming decompression bomb limits without trusting declared ZIP header sizes alone.
        Returns (extraction_status, failure_code, error_message, recoverable) on failure, or None when valid.
        """
        max_zip_entries = max(1, int(self._effective_limit("MAX_ZIP_ENTRIES", "MAX_PPTX_ZIP_ENTRIES", 5000)))
        max_entry_bytes = max(1024 * 1024, int(self._effective_limit("MAX_ZIP_ENTRY_BYTES", "MAX_PPTX_ENTRY_BYTES", 25 * 1024 * 1024)))
        max_total_bytes = max(1024 * 1024, int(self._effective_limit("MAX_ZIP_UNCOMPRESSED_BYTES", "MAX_PPTX_TOTAL_UNCOMPRESSED_BYTES", 100 * 1024 * 1024)))
        max_ratio = max(10.0, float(self._effective_limit("MAX_ZIP_COMPRESSION_RATIO", "MAX_PPTX_COMPRESSION_RATIO", 100.0)))
        max_cum_ratio = max(max_ratio, float(self._effective_limit("MAX_ZIP_CUMULATIVE_COMPRESSION_RATIO", "MAX_PPTX_CUMULATIVE_COMPRESSION_RATIO", 120.0)))

        bio = io.BytesIO(pptx_bytes)
        archive_len = max(1, len(pptx_bytes))
        if stats_out is not None:
            stats_out.update({
                "entryCount": 0,
                "compressedBytes": len(pptx_bytes),
                "uncompressedBytes": 0,
                "maxEntriesConfigured": max_zip_entries,
            })
        try:
            if not zipfile.is_zipfile(bio):
                return (
                    "corrupted",
                    "corrupted_archive",
                    "Uploaded PPTX file is corrupted (not a valid OOXML ZIP archive).",
                    False,
                )
            bio.seek(0)
            with zipfile.ZipFile(bio, "r") as zf:
                infos = zf.infolist()
                if stats_out is not None:
                    stats_out["entryCount"] = len(infos)
                if len(infos) > max_zip_entries:
                    return (
                        "malformed",
                        "archive_entry_limit_exceeded",
                        f"Uploaded PPTX archive contains too many entries ({len(infos)} > {max_zip_entries}).",
                        False,
                    )
                names = set()
                seen_norm_paths = set()
                total_uncompressed = 0
                for info in infos:
                    raw_name = info.filename or ""
                    unsafe_path, norm_name = self._is_unsafe_archive_path(raw_name)
                    if unsafe_path:
                        return (
                            "malformed",
                            "archive_path_traversal",
                            f"Uploaded PPTX archive rejected due to unsafe entry path '{raw_name}'.",
                            False,
                        )
                    # Reject ZIP symlinks (POSIX mode bits S_IFLNK = 0o120000 in upper 16 bits of external_attr)
                    if ((int(getattr(info, "external_attr", 0)) >> 16) & 0o170000) == 0o120000:
                        return (
                            "malformed",
                            "archive_path_traversal",
                            f"Uploaded PPTX archive rejected because entry '{raw_name}' is a symlink.",
                            False,
                        )
                    if (int(getattr(info, "flag_bits", 0)) & 0x01) != 0:
                        return (
                            "password_protected",
                            "encrypted_archive",
                            "Uploaded PPTX archive contains encrypted entries. Remove password protection and re-upload.",
                            False,
                        )
                    if not info.is_dir():
                        norm_lower = norm_name.lower()
                        if norm_lower in seen_norm_paths:
                            return (
                                "malformed",
                                "corrupted_archive",
                                f"Uploaded PPTX archive contains duplicate or colliding entry path '{raw_name}'.",
                                False,
                            )
                        seen_norm_paths.add(norm_lower)
                    names.add(norm_name)

                    fsize = int(info.file_size or 0)
                    csize = max(1, int(info.compress_size or 0))
                    if fsize > max_entry_bytes:
                        return (
                            "corrupted",
                            "archive_entry_size_exceeded",
                            f"Uploaded PPTX archive entry '{info.filename}' exceeds maximum uncompressed size ({max_entry_bytes} bytes).",
                            False,
                        )
                    if fsize > 512 * 1024 and (fsize / csize) > max_ratio:
                        return (
                            "corrupted",
                            "archive_compression_ratio_exceeded",
                            "Uploaded PPTX archive rejected due to excessive compression ratio (potential zip bomb).",
                            False,
                        )

                    is_xml_member = norm_name.lower().endswith((".xml", ".rels"))
                    prev_tail = b""
                    # Stream-read actual uncompressed bytes to defeat forged ZIP headers & multi-entry split bombs
                    actual_entry_bytes = 0
                    with zf.open(info, "r") as member_stream:
                        while True:
                            chunk = member_stream.read(65536)
                            if not chunk:
                                break
                            chunk_len = len(chunk)
                            actual_entry_bytes += chunk_len
                            total_uncompressed += chunk_len
                            if stats_out is not None:
                                stats_out["uncompressedBytes"] = total_uncompressed

                            if is_xml_member:
                                window_low = (prev_tail + chunk).lower()
                                if b"<!entity" in window_low or b"<!doctype" in window_low:
                                    return (
                                        "malformed",
                                        "corrupted_archive",
                                        f"Uploaded PPTX XML member '{norm_name}' contains disallowed DTD/ENTITY declarations.",
                                        False,
                                    )
                                prev_tail = chunk[-32:]

                            if fsize >= 0 and actual_entry_bytes > fsize + 64:
                                return (
                                    "corrupted",
                                    "archive_entry_size_exceeded",
                                    f"Uploaded PPTX archive entry '{info.filename}' exceeds declared ZIP header size (forged metadata / zip bomb).",
                                    False,
                                )
                            if actual_entry_bytes > max_entry_bytes:
                                return (
                                    "corrupted",
                                    "archive_entry_size_exceeded",
                                    f"Uploaded PPTX archive entry '{info.filename}' exceeds maximum uncompressed size ({max_entry_bytes} bytes).",
                                    False,
                                )
                            if total_uncompressed > max_total_bytes:
                                return (
                                    "corrupted",
                                    "archive_decompressed_size_exceeded",
                                    f"Uploaded PPTX archive exceeds maximum total uncompressed size ({max_total_bytes} bytes).",
                                    False,
                                )
                            if actual_entry_bytes > 512 * 1024 and (actual_entry_bytes / csize) > max_ratio:
                                return (
                                    "corrupted",
                                    "archive_compression_ratio_exceeded",
                                    "Uploaded PPTX archive rejected due to excessive actual compression ratio (potential zip bomb).",
                                    False,
                                )
                            if total_uncompressed > 10 * 1024 * 1024 and (total_uncompressed / archive_len) > max_cum_ratio:
                                return (
                                    "corrupted",
                                    "archive_compression_ratio_exceeded",
                                    "Uploaded PPTX archive rejected due to excessive cumulative compression ratio (potential zip bomb).",
                                    False,
                                )

                if "[Content_Types].xml" not in names or "ppt/presentation.xml" not in names:
                    return (
                        "malformed",
                        "unsupported_presentation",
                        "Uploaded PPTX archive is malformed (missing [Content_Types].xml or ppt/presentation.xml).",
                        False,
                    )
            return None
        except zipfile.BadZipFile:
            return ("corrupted", "corrupted_archive", "Uploaded PPTX ZIP container is corrupted and could not be opened.", False)
        except Exception as zerr:
            err_msg = str(zerr)
            is_enc = any(w in err_msg.lower() for w in ("encrypt", "password"))
            status = "password_protected" if is_enc else "corrupted"
            fcode = "encrypted_archive" if is_enc else "corrupted_archive"
            return (status, fcode, f"PPTX container validation failed: {err_msg}", False)
        finally:
            bio.close()

    def _extract_pptx(
        self, submission: Dict[str, Any], result: ExtractionResult
    ) -> ExtractionResult:
        """Extract text content and visual metadata in a single pass over a PowerPoint (.pptx) file."""
        result.format_type = "pptx"
        has_raw_field = (
            submission.get("pptx_bytes") is not None
            or submission.get("pptx_bytes_b64") is not None
        )
        pptx_bytes, decode_err_status, decode_err_msg = self._decode_bytes_checked(
            submission, "pptx_bytes", "pptx_bytes_b64"
        )
        pre_extracted = (submission.get("presentationExtractedText") or "").strip()
        pre_status = str(submission.get("presentationExtractionStatus") or "").lower().strip()
        pre_errors = submission.get("presentationExtractionErrors") or []

        if has_raw_field and pptx_bytes is None:
            result.success = False
            result.extraction_status = decode_err_status or "corrupted"
            result.extraction_errors.append(
                decode_err_msg or "PPTX payload could not be decoded (corrupted or invalid binary upload)."
            )
            return result

        if pptx_bytes is not None and len(pptx_bytes) == 0:
            result.success = False
            result.extraction_status = "empty"
            result.extraction_errors.append(
                "Uploaded PPTX file is empty (0 bytes)."
            )
            return result

        if pptx_bytes is None:
            prior_fail = self._apply_pre_extraction_failure(submission, result, "PPTX")
            if prior_fail is not None:
                return prior_fail
            pre_slides = submission.get("presentationSlides")
            if isinstance(pre_slides, list) and len(pre_slides) > 0:
                valid_slides = [s for s in pre_slides if isinstance(s, dict)]
                max_slide_no = 0
                slide_blocks: List[str] = []
                for idx, sl in enumerate(valid_slides[:self.MAX_SLIDES], start=1):
                    s_no = int(sl.get("slideNumber") or idx)
                    max_slide_no = max(max_slide_no, s_no)
                    headings = [str(h or "").strip() for h in (sl.get("headings") or []) if str(h or "").strip()]
                    body_txt = str(sl.get("text") or "").strip()
                    notes_txt = str(sl.get("speakerNotes") or "").strip()
                    tables = sl.get("tables") or []
                    vis_desc = str(sl.get("visualDescription") or "").strip()

                    # Avoid duplicating headings or table lines inside passages when reconstructing from structured slides
                    body_lines = body_txt.splitlines() if body_txt else []
                    table_row_lines = []
                    for row in tables:
                        if isinstance(row, list) and row:
                            rl = " | ".join(str(c).strip() for c in row if str(c).strip())
                            if rl:
                                table_row_lines.append(rl)

                    if headings:
                        for h_str in headings:
                            result.passages.append(ExtractedPassage(
                                text=h_str,
                                source_type="slide_title",
                                slide_number=s_no,
                                location_label=f"Slide {s_no}",
                            ))

                    heading_set = set(headings)
                    table_set = set(table_row_lines)
                    remaining_body = [
                        ln for ln in body_lines
                        if ln.strip() and ln.strip() not in heading_set and ln.strip() not in table_set
                    ]
                    if remaining_body:
                        result.passages.append(ExtractedPassage(
                            text="\n".join(remaining_body),
                            source_type="slide_body",
                            slide_number=s_no,
                            location_label=f"Slide {s_no}",
                        ))
                    for row_line in table_row_lines:
                        result.passages.append(ExtractedPassage(
                            text=row_line,
                            source_type="table_cell",
                            slide_number=s_no,
                            location_label=f"Slide {s_no} (table)",
                        ))
                    if notes_txt:
                        result.passages.append(ExtractedPassage(
                            text=notes_txt,
                            source_type="speaker_notes",
                            slide_number=s_no,
                            location_label=f"Slide {s_no} (notes)",
                        ))
                    if vis_desc or sl.get("imageCount") or sl.get("chartCount") or tables:
                        result.slide_visuals[s_no] = {
                            "summary": vis_desc,
                            "images": int(sl.get("imageCount") or 0),
                            "charts": int(sl.get("chartCount") or 0),
                            "tables": len(tables),
                            "diagrams": 2 if (sl.get("hasDiagrams") and "diagram layout" in vis_desc) else 0,
                        }
                    if sl.get("ocrUsed") or sl.get("ocrConfidence") is not None or sl.get("ocrStatus") or sl.get("extractionMethod"):
                        result.ocr_page_results[s_no] = {
                            "extractionMethod": str(sl.get("extractionMethod") or "native_text"),
                            "ocrConfidence": sl.get("ocrConfidence"),
                            "status": str(sl.get("ocrStatus") or ("completed" if sl.get("ocrUsed") else "not_needed")),
                            "diagramDescriptions": list(sl.get("diagramDescriptions") or []),
                            "languageDetected": sl.get("languageDetected"),
                            "warnings": list(sl.get("warnings") or []),
                        }
                    if body_txt or notes_txt:
                        blk = f"[Slide {s_no}]\n{body_txt}"
                        if notes_txt:
                            blk += f"\n[Speaker Notes]: {notes_txt}"
                        slide_blocks.append(blk)

                page_cnt = int(submission.get("presentationPageCount") or 0)
                if len(valid_slides) > self.MAX_SLIDES:
                    result.extraction_warnings.append(
                        f"Presentation contains {max(page_cnt, len(valid_slides))} slides, exceeding the {self.MAX_SLIDES}-slide limit; only slides 1–{self.MAX_SLIDES} were processed."
                    )
                result.slide_count = max(page_cnt, max_slide_no, len(valid_slides))
                result.full_text = (pre_extracted or "\n\n".join(slide_blocks))[:self.MAX_TEXT_LENGTH]
                result.total_chars = len(result.full_text)
                if pre_status == "partial":
                    result.extraction_status = "partial"
                    result.ocr_required = bool(submission.get("presentationOcrRequired") or submission.get("presentationPagesFailedOcr"))
                    result.ocr_status = str(submission.get("presentationOcrStatus") or "ocr_partial")
                    result.pages_requiring_ocr = list(submission.get("presentationPagesRequiringOcr") or [])
                    result.pages_processed_with_ocr = list(submission.get("presentationPagesProcessedWithOcr") or [])
                    result.pages_failed_ocr = list(submission.get("presentationPagesFailedOcr") or [])
                    result.missing_sections = list(submission.get("presentationMissingSections") or [])
                    if result.pages_failed_ocr:
                        result.extraction_warnings.append(
                            f"Using preserved partial extraction ({len(valid_slides)} slide(s); incomplete OCR on slide(s): {', '.join(map(str, result.pages_failed_ocr))})."
                        )
                else:
                    result.extraction_status = "completed"
                self._add_supplementary_text(submission, result)
                return result

            if pre_extracted:
                result.full_text = pre_extracted[:self.MAX_TEXT_LENGTH]
                result.total_chars = len(result.full_text)
                slide_chunks = re.split(r"(?=\[(?:Slide|Page)\s+\d+\])", result.full_text.strip())
                parsed_count = 0
                for ch in slide_chunks:
                    ch_clean = ch.strip()
                    if not ch_clean:
                        continue
                    m = re.match(r"^\[(?:Slide|Page)\s+(\d+)[^\]]*\]\s*", ch_clean)
                    if m:
                        s_no = int(m.group(1))
                        body = ch_clean[m.end():].strip()
                        parsed_count += 1
                        if body:
                            result.passages.append(ExtractedPassage(
                                text=body,
                                source_type="slide_body",
                                slide_number=s_no,
                                location_label=f"Slide {s_no}",
                            ))
                result.slide_count = parsed_count if parsed_count > 0 else 1
                if parsed_count == 0:
                    result.passages.append(ExtractedPassage(
                        text=result.full_text,
                        source_type="slide_body",
                        location_label="Presentation Slides",
                    ))
                if pre_status == "partial":
                    result.extraction_status = "partial"
                    result.ocr_required = bool(submission.get("presentationOcrRequired") or submission.get("presentationPagesFailedOcr"))
                    result.ocr_status = str(submission.get("presentationOcrStatus") or "ocr_partial")
                    result.pages_requiring_ocr = list(submission.get("presentationPagesRequiringOcr") or [])
                    result.pages_processed_with_ocr = list(submission.get("presentationPagesProcessedWithOcr") or [])
                    result.pages_failed_ocr = list(submission.get("presentationPagesFailedOcr") or [])
                    result.missing_sections = list(submission.get("presentationMissingSections") or [])
                else:
                    result.extraction_status = "completed"
                self._add_supplementary_text(submission, result)
                return result
            # No raw bytes & no uploaded PPTX failure flag — fall back to text pitch with warning
            result.extraction_warnings.append(
                "PPTX file bytes not available for direct extraction. "
                "Using presentation link and text description instead."
            )
            result.extraction_status = "partial"
            return self._extract_text_pitch(submission, result)

        prs = None
        bio = None
        try:
            # Verify magic signatures & container integrity before parsing
            if pptx_bytes.startswith(b"\xd0\xcf\x11\xe0"):
                result.success = False
                result.extraction_status = "password_protected"
                result.failure_code = "encrypted_archive"
                result.recoverable = False
                result.extraction_errors.append(
                    "Uploaded PPTX file appears to be password-protected or encrypted (OLE2 container). Remove encryption and re-upload."
                )
                return result

            if pptx_bytes.lstrip().startswith(b"%PDF-"):
                result.success = False
                result.extraction_status = "unsupported"
                result.failure_code = "unsupported_presentation"
                result.recoverable = False
                result.extraction_errors.append(
                    "Uploaded file contains PDF data despite a .pptx extension/format."
                )
                return result

            try:
                from pptx import Presentation
                from pptx.enum.shapes import MSO_SHAPE_TYPE
            except ImportError:
                result.extraction_errors.append(
                    "python-pptx library not installed. Cannot extract PPT content."
                )
                result.success = False
                result.extraction_status = "dependency_missing"
                result.failure_code = "extraction_failed"
                result.recoverable = True
                return result

            # Inspect ZIP / OOXML structure & bomb limits before python-pptx parses XML
            archive_stats: Dict[str, Any] = {}
            zip_err = self._validate_pptx_zip(pptx_bytes, stats_out=archive_stats)
            result.archive_stats = archive_stats
            if zip_err:
                result.success = False
                result.extraction_status, result.failure_code, msg, result.recoverable = zip_err
                result.extraction_errors.append(msg)
                return result

            def _iter_shapes(shape_collection):
                for shp in shape_collection:
                    yield shp
                    try:
                        if shp.shape_type == MSO_SHAPE_TYPE.GROUP and hasattr(shp, "shapes"):
                            yield from _iter_shapes(shp.shapes)
                    except Exception:
                        pass

            max_slides = max(1, int(self._effective_limit("MAX_SLIDES", "MAX_PPTX_SLIDES", 30)))
            bio = io.BytesIO(pptx_bytes)
            prs = Presentation(bio)
            slide_num = 0
            total_slides_in_deck = len(prs.slides)
            all_text_parts = []
            total_text_chars = 0
            total_non_url_prose_chars = 0
            pending_slide_hyperlinks: Dict[int, List[str]] = {}
            slide_block_map: Dict[int, List[str]] = {}
            slide_order: List[int] = []
            slide_image_blobs: Dict[int, List[bytes]] = {}
            slide_prose_lengths: Dict[int, int] = {}
            seen_img_hashes_global: Dict[str, int] = {}  # sha256 -> first slide_num needing OCR
            slide_dup_img_sources: Dict[int, List[int]] = {}  # target slide -> list of donor slide_nums whose image was already seen

            def _strip_urls(val: str) -> str:
                return re.sub(r"(?:https?://|www\.)\S+", " ", val or "", flags=re.IGNORECASE).strip()

            for slide in prs.slides:
                if slide_num >= max_slides:
                    result.extraction_warnings.append(
                        f"Presentation contains {total_slides_in_deck} slides, exceeding the configured {max_slides}-slide limit; "
                        f"only slides 1–{max_slides} were processed."
                    )
                    break
                slide_num += 1

                slide_texts = []
                visual_counts = {"images": 0, "tables": 0, "charts": 0, "diagrams": 0}
                title_shape = None
                try:
                    title_shape = slide.shapes.title
                except Exception:
                    title_shape = None

                # Collect visual metadata on top-level shapes (matching prior _inspect_pptx_visuals behavior)
                for top_shape in slide.shapes:
                    try:
                        if top_shape.shape_type == MSO_SHAPE_TYPE.PICTURE:
                            visual_counts["images"] += 1
                        elif top_shape.has_table:
                            visual_counts["tables"] += 1
                        elif getattr(top_shape, "has_chart", False):
                            visual_counts["charts"] += 1
                        elif top_shape.shape_type in (MSO_SHAPE_TYPE.GROUP, MSO_SHAPE_TYPE.AUTO_SHAPE):
                            visual_counts["diagrams"] += 1
                    except Exception:
                        pass

                vis_parts = []
                if visual_counts["images"]:
                    vis_parts.append(f"{visual_counts['images']} image(s)")
                if visual_counts["charts"]:
                    vis_parts.append(f"{visual_counts['charts']} chart(s)")
                if visual_counts["tables"]:
                    vis_parts.append(f"{visual_counts['tables']} table(s)")
                if visual_counts["diagrams"] >= 2:
                    vis_parts.append(f"diagram layout ({visual_counts['diagrams']} shapes)")
                if vis_parts:
                    result.slide_visuals[slide_num] = {
                        "summary": "Contains " + ", ".join(vis_parts),
                        **visual_counts,
                    }

                # Extract shapes in visual/slide order (text boxes, titles, placeholders, groups, tables, chart titles, hyperlinks, pictures)
                seen_hyperlinks: set = set()
                pic_blobs: List[bytes] = []
                nested_pic_count = 0
                for shape in _iter_shapes(slide.shapes):
                    try:
                        if shape.shape_type == MSO_SHAPE_TYPE.PICTURE:
                            nested_pic_count += 1
                            blob = getattr(getattr(shape, "image", None), "blob", None)
                            if isinstance(blob, (bytes, bytearray)) and len(blob) > 0:
                                pic_blobs.append(bytes(blob))
                    except Exception:
                        pass
                    try:
                        click_href = getattr(getattr(getattr(shape, "click_action", None), "hyperlink", None), "address", None)
                        if click_href and isinstance(click_href, str) and click_href.startswith(("http://", "https://")):
                            if click_href not in seen_hyperlinks:
                                seen_hyperlinks.add(click_href)
                    except Exception:
                        pass
                    if shape.has_text_frame:
                        is_title_shape = False
                        if title_shape is not None and shape == title_shape:
                            is_title_shape = True
                        elif getattr(shape, "is_placeholder", False):
                            try:
                                pf = shape.placeholder_format
                                if pf is not None and pf.idx == 0:
                                    is_title_shape = True
                            except ValueError:
                                is_title_shape = False

                        for p_idx, paragraph in enumerate(shape.text_frame.paragraphs):
                            for run in getattr(paragraph, "runs", []):
                                try:
                                    rh = getattr(getattr(run, "hyperlink", None), "address", None)
                                    if rh and isinstance(rh, str) and rh.startswith(("http://", "https://")):
                                        seen_hyperlinks.add(rh)
                                except Exception:
                                    pass
                            para_text = paragraph.text.strip()
                            if para_text:
                                source = "slide_title" if (is_title_shape and p_idx == 0) else "slide_body"
                                result.passages.append(ExtractedPassage(
                                    text=para_text,
                                    source_type=source,
                                    slide_number=slide_num,
                                    location_label=f"Slide {slide_num}",
                                ))
                                slide_texts.append(para_text)

                    # Extract table content preserving row groupings & avoiding duplicate merged cells
                    if shape.has_table:
                        for row in shape.table.rows:
                            seen_tcs = set()
                            row_cells = []
                            for cell in row.cells:
                                tc_id = id(getattr(cell, "_tc", cell))
                                if tc_id in seen_tcs:
                                    continue
                                seen_tcs.add(tc_id)
                                c_txt = cell.text.strip()
                                if c_txt:
                                    row_cells.append(c_txt)
                            if row_cells:
                                row_line = " | ".join(row_cells)
                                result.passages.append(ExtractedPassage(
                                    text=row_line,
                                    source_type="table_cell",
                                    slide_number=slide_num,
                                    location_label=f"Slide {slide_num} (table)",
                                ))
                                slide_texts.append(row_line)

                    # Extract chart title / categories if chart has text
                    if getattr(shape, "has_chart", False):
                        try:
                            ch = shape.chart
                            if getattr(ch, "has_title", False) and ch.chart_title.has_text_frame:
                                ctitle = ch.chart_title.text_frame.text.strip()
                                if ctitle:
                                    result.passages.append(ExtractedPassage(
                                        text=ctitle,
                                        source_type="slide_body",
                                        slide_number=slide_num,
                                        location_label=f"Slide {slide_num} (chart)",
                                    ))
                                    slide_texts.append(ctitle)
                        except Exception:
                            pass

                if nested_pic_count > visual_counts["images"]:
                    visual_counts["images"] = nested_pic_count
                    result.slide_visuals.setdefault(slide_num, {"summary": f"Contains {nested_pic_count} image(s)"})
                    result.slide_visuals[slide_num]["images"] = nested_pic_count

                # Track external hyperlinks separately — NEVER count URLs alone as selectable prose text
                joined_slide_text = "\n".join(slide_texts)
                pending_links = [h for h in sorted(seen_hyperlinks) if h not in joined_slide_text]
                if pending_links:
                    pending_slide_hyperlinks[slide_num] = pending_links

                # Extract speaker notes
                try:
                    if slide.has_notes_slide and slide.notes_slide.notes_text_frame:
                        notes_text = slide.notes_slide.notes_text_frame.text.strip()
                        if notes_text:
                            result.passages.append(ExtractedPassage(
                                text=notes_text,
                                source_type="speaker_notes",
                                slide_number=slide_num,
                                location_label=f"Slide {slide_num} (notes)",
                            ))
                            slide_texts.append(notes_text)
                except Exception:
                    pass

                slide_prose_chars = len(_strip_urls("\n".join(slide_texts)))
                slide_prose_lengths[slide_num] = slide_prose_chars
                total_non_url_prose_chars += slide_prose_chars
                slide_order.append(slide_num)
                slide_block_map[slide_num] = slide_texts
                if pic_blobs:
                    # Run OCR only on slides with insufficient native text or sparse text + diagrams,
                    # deduplicating identical image blobs (e.g., repeated corporate/template logos) by SHA-256.
                    if slide_prose_chars < 35 or (slide_prose_chars < 150 and any(len(b) >= 3072 for b in pic_blobs)):
                        unique_slide_blobs: List[bytes] = []
                        seen_in_slide = set()
                        for b in pic_blobs:
                            b_hash = hashlib.sha256(b).hexdigest()
                            if b_hash in seen_in_slide:
                                continue
                            seen_in_slide.add(b_hash)
                            if b_hash in seen_img_hashes_global:
                                donor_slide = seen_img_hashes_global[b_hash]
                                slide_dup_img_sources.setdefault(slide_num, [])
                                if donor_slide not in slide_dup_img_sources[slide_num]:
                                    slide_dup_img_sources[slide_num].append(donor_slide)
                            else:
                                seen_img_hashes_global[b_hash] = slide_num
                                unique_slide_blobs.append(b)
                        if unique_slide_blobs:
                            slide_image_blobs[slide_num] = unique_slide_blobs

            result.slide_count = slide_num
            result.image_count = sum(int(v.get("images", 0)) for v in result.slide_visuals.values())
            result.extraction_method = "python-pptx"

            native_has_genuine_prose = total_non_url_prose_chars > 20 or (
                total_non_url_prose_chars > 0 and result.image_count == 0
            )
            ocr_res = None
            ocr_added_prose_chars = 0

            if slide_image_blobs:
                from app.services.idea_evaluation.ocr_service import managed_ocr_service

                doc_id = str(submission.get("_id") or submission.get("presentationFileName") or "pptx")
                result.ocr_required = True
                result.pages_requiring_ocr = sorted(slide_image_blobs.keys())
                ocr_res = managed_ocr_service.process_pptx_slides(doc_id, slide_image_blobs)
                slide_image_blobs.clear()
                result.ocr_activated = ocr_res.activated
                result.ocr_status = ocr_res.status
                result.ocr_provider = ocr_res.provider
                result.ocr_model = ocr_res.model
                result.pages_requiring_ocr = list(ocr_res.pagesRequiringOcr)
                result.pages_processed_with_ocr = list(ocr_res.pagesProcessedWithOcr)
                result.pages_failed_ocr = list(ocr_res.pagesFailedOcr)
                result.ocr_tokens = {
                    "promptTokens": ocr_res.promptTokens,
                    "candidatesTokens": ocr_res.candidatesTokens,
                    "totalTokens": ocr_res.totalTokens,
                    "estimatedCostUsd": round(ocr_res.estimatedCostUsd, 6),
                    "processingDurationMs": ocr_res.processingDurationMs,
                }
                result.ocr_attempt_id = str(getattr(ocr_res, "ocrAttemptId", "") or "")
                result.ocr_attempts = list(getattr(ocr_res, "attempts", []) or [])
                if ocr_res.pagesFailedOcr:
                    cat = ocr_res.errorCategory or ocr_res.status or "incomplete"
                    result.missing_sections.extend(
                        f"Slide {p} (OCR {cat})" for p in ocr_res.pagesFailedOcr
                    )
                result.extraction_warnings.extend(ocr_res.warnings)

                if ocr_res.pagesProcessedWithOcr:
                    if native_has_genuine_prose:
                        result.extraction_method = f"python-pptx+{ocr_res.provider}_ocr"
                    else:
                        result.extraction_method = f"{ocr_res.provider}_vision_ocr"

                for pg in ocr_res.pages:
                    existing_lines = {ln.strip().lower() for ln in slide_block_map.get(pg.pageNumber, []) if ln.strip()}
                    added_lines: List[str] = []

                    for h in pg.detectedHeadings:
                        if h.strip().lower() not in existing_lines:
                            existing_lines.add(h.strip().lower())
                            result.passages.append(ExtractedPassage(
                                text=h,
                                source_type="slide_title",
                                slide_number=pg.pageNumber,
                                location_label=f"Slide {pg.pageNumber} (OCR heading)",
                            ))
                            added_lines.append(h)

                    if pg.extractedText:
                        for ln in pg.extractedText.splitlines():
                            clean_ln = ln.strip()
                            if clean_ln and clean_ln.lower() not in existing_lines:
                                existing_lines.add(clean_ln.lower())
                                result.passages.append(ExtractedPassage(
                                    text=clean_ln,
                                    source_type="ocr_text",
                                    slide_number=pg.pageNumber,
                                    location_label=f"Slide {pg.pageNumber} (OCR)",
                                ))
                                added_lines.append(clean_ln)

                    for tbl_row in pg.tables:
                        row_line = " | ".join(tbl_row)
                        if row_line.strip() and row_line.strip().lower() not in existing_lines:
                            existing_lines.add(row_line.strip().lower())
                            result.passages.append(ExtractedPassage(
                                text=row_line,
                                source_type="table_cell",
                                slide_number=pg.pageNumber,
                                location_label=f"Slide {pg.pageNumber} (OCR table)",
                            ))
                            added_lines.append(row_line)

                    for diag in pg.diagramDescriptions:
                        diag_txt = f"[Diagram / Visual]: {diag}"
                        if diag_txt.lower() not in existing_lines:
                            existing_lines.add(diag_txt.lower())
                            result.passages.append(ExtractedPassage(
                                text=diag_txt,
                                source_type="diagram_description",
                                slide_number=pg.pageNumber,
                                location_label=f"Slide {pg.pageNumber} (visual)",
                            ))
                            added_lines.append(diag_txt)

                    if added_lines:
                        slide_block_map.setdefault(pg.pageNumber, []).extend(added_lines)
                        ocr_added_prose_chars += len(_strip_urls("\n".join(added_lines)))

                    had_native = slide_prose_lengths.get(pg.pageNumber, 0) > 0
                    result.ocr_page_results[pg.pageNumber] = {
                        "extractionMethod": (
                            f"native+{pg.extractionMethod}" if had_native and pg.status in ("completed", "partial")
                            else pg.extractionMethod if pg.status in ("completed", "partial")
                            else "native_text" if had_native
                            else pg.extractionMethod
                        ),
                        "ocrConfidence": pg.confidence,
                        "status": pg.status,
                        "diagramDescriptions": list(pg.diagramDescriptions),
                        "languageDetected": pg.languageDetected,
                        "warnings": list(pg.warnings),
                    }

                # Share cached OCR content with sparse slides that only reused an earlier identical image asset
                if slide_dup_img_sources and ocr_res.status in ("ocr_completed", "ocr_partial"):
                    donor_pages_by_num = {pg.pageNumber: pg for pg in ocr_res.pages}
                    for target_sno, donors in slide_dup_img_sources.items():
                        if target_sno in result.ocr_page_results:
                            continue
                        for d_sno in donors:
                            donor_pg = donor_pages_by_num.get(d_sno)
                            if not donor_pg or donor_pg.status not in ("completed", "partial"):
                                continue
                            dup_existing = {ln.strip().lower() for ln in slide_block_map.get(target_sno, []) if ln.strip()}
                            dup_added: List[str] = []
                            for ln in (donor_pg.extractedText or "").splitlines():
                                cl = ln.strip()
                                if cl and cl.lower() not in dup_existing:
                                    dup_existing.add(cl.lower())
                                    result.passages.append(ExtractedPassage(
                                        text=cl,
                                        source_type="ocr_text",
                                        slide_number=target_sno,
                                        location_label=f"Slide {target_sno} (OCR shared visual)",
                                    ))
                                    dup_added.append(cl)
                            if dup_added:
                                slide_block_map.setdefault(target_sno, []).extend(dup_added)
                                ocr_added_prose_chars += len(_strip_urls("\n".join(dup_added)))
                            result.ocr_page_results[target_sno] = {
                                "extractionMethod": f"reused_{donor_pg.extractionMethod}",
                                "ocrConfidence": donor_pg.confidence,
                                "status": donor_pg.status,
                                "diagramDescriptions": list(donor_pg.diagramDescriptions),
                                "languageDetected": donor_pg.languageDetected,
                                "warnings": ["Reused identical image OCR result from earlier slide."],
                            }
                            break

            total_combined_prose = total_non_url_prose_chars + ocr_added_prose_chars
            has_genuine_prose = total_combined_prose > 20 or (
                total_combined_prose > 0 and result.image_count == 0
            )
            if not has_genuine_prose or result.slide_count == 0:
                result.passages = []
                result.full_text = ""
                result.total_chars = 0
                result.success = False
                if ocr_res is not None:
                    if ocr_res.status in ("ocr_unavailable", "ocr_disabled"):
                        result.extraction_status = "unsupported_ocr"
                        result.failure_code = "ocr_disabled"
                        result.recoverable = True
                    elif ocr_res.status in ("ocr_timeout", "ocr_rate_limited", "ocr_failed", "unsupported_language", "empty"):
                        result.extraction_status = ocr_res.status
                        result.failure_code = ocr_res.status if ocr_res.status != "empty" else "extraction_failed"
                        result.recoverable = ocr_res.status in ("ocr_timeout", "ocr_rate_limited", "ocr_failed")
                    else:
                        result.extraction_status = "ocr_failed"
                        result.failure_code = "ocr_failed"
                        result.recoverable = True
                    result.extraction_errors.extend(
                        ocr_res.errors
                        or [
                            f"PPTX contains {result.slide_count} slide(s) and {result.image_count} embedded image(s) with no meaningful selectable text and OCR could not extract readable content ({ocr_res.status})."
                        ]
                    )
                elif result.slide_count > 0 and result.image_count > 0:
                    result.extraction_status = "unsupported_ocr"
                    result.failure_code = "ocr_disabled"
                    result.recoverable = True
                    result.ocr_required = True
                    result.extraction_errors.append(
                        f"PPTX contains {result.slide_count} slide(s) and {result.image_count} embedded image(s) with no meaningful selectable text (hyperlinks alone do not qualify as extracted content). Slide OCR is not available."
                    )
                else:
                    result.extraction_status = "empty"
                    result.failure_code = "extraction_failed"
                    result.recoverable = False
                    result.extraction_errors.append(
                        "Uploaded PPTX presentation contains no slides or no extractable text content."
                    )
                return result

            # Only append external hyperlinks as passages/text for genuinely text-based or OCR-extracted slides
            for s_no in slide_order:
                s_texts = list(slide_block_map.get(s_no) or [])
                for href in pending_slide_hyperlinks.get(s_no, []):
                    result.passages.append(ExtractedPassage(
                        text=href,
                        source_type="slide_body",
                        slide_number=s_no,
                        location_label=f"Slide {s_no} (link)",
                    ))
                    s_texts.append(href)
                if s_texts:
                    block = f"[Slide {s_no}]\n" + "\n".join(s_texts)
                    if total_text_chars < self.MAX_TEXT_LENGTH:
                        remaining = self.MAX_TEXT_LENGTH - total_text_chars
                        all_text_parts.append(block[:remaining])
                        total_text_chars += min(len(block), remaining)

            result.full_text = "\n\n".join(all_text_parts)[:self.MAX_TEXT_LENGTH]
            result.total_chars = len(result.full_text)
            if ocr_res is not None and (
                ocr_res.status in ("ocr_partial", "ocr_timeout", "ocr_rate_limited", "ocr_failed")
                or ocr_res.pagesFailedOcr
            ):
                result.extraction_status = "partial"
                if ocr_res.errors:
                    result.extraction_warnings.extend(ocr_res.errors)
            else:
                result.extraction_status = "completed"

        except Exception as e:
            err_msg = str(e)
            logger.error(f"PPTX extraction error: {err_msg}")
            result.extraction_status = (
                "password_protected"
                if any(w in err_msg.lower() for w in ("encrypt", "password"))
                else "corrupted"
            )
            result.extraction_errors.append(f"PPTX extraction failed: {err_msg}")
            result.success = False
            return result
        finally:
            if bio is not None:
                try:
                    bio.close()
                except Exception:
                    pass
            prs = None
            pptx_bytes = None

        # Only after genuine slide text is extracted, include supplementary submission context cleanly
        self._add_supplementary_text(submission, result)
        return result

    def _extract_ppt(
        self, submission: Dict[str, Any], result: ExtractionResult
    ) -> ExtractionResult:
        """Extract readable text segments from a legacy .ppt binary file gracefully."""
        result.format_type = "ppt"
        has_raw_field = (
            submission.get("ppt_bytes") is not None
            or submission.get("ppt_bytes_b64") is not None
        )
        ppt_bytes, decode_err_status, decode_err_msg = self._decode_bytes_checked(
            submission, "ppt_bytes", "ppt_bytes_b64"
        )
        pre_extracted = (submission.get("presentationExtractedText") or "").strip()

        if has_raw_field and ppt_bytes is None:
            result.success = False
            result.extraction_status = decode_err_status or "corrupted"
            result.extraction_errors.append(
                decode_err_msg or "Legacy .ppt payload could not be decoded."
            )
            return result

        if ppt_bytes is not None and len(ppt_bytes) == 0:
            result.success = False
            result.extraction_status = "empty"
            result.extraction_errors.append("Uploaded legacy .ppt file is empty (0 bytes).")
            return result

        if ppt_bytes is None:
            prior_fail = self._apply_pre_extraction_failure(submission, result, "Legacy .ppt")
            if prior_fail is not None:
                return prior_fail

            if pre_extracted:
                result.full_text = pre_extracted[:self.MAX_TEXT_LENGTH]
                result.total_chars = len(result.full_text)
                result.passages.append(ExtractedPassage(
                    text=result.full_text,
                    source_type="slide_body",
                    location_label="Legacy PPT Presentation",
                ))
                result.extraction_warnings.append(
                    "Legacy .ppt presentation processed using server text extractor; original file preserved."
                )
                self._add_supplementary_text(submission, result)
                return result

            result.extraction_warnings.append("Legacy .ppt file bytes unavailable; using text context.")
            return self._extract_text_pitch(submission, result)

        try:
            latin = ppt_bytes[:self.MAX_PPT_SCAN_BYTES].decode("latin1", errors="ignore")
            unique_segs = []
            seen = set()
            for m in re.finditer(r"[A-Za-z0-9][A-Za-z0-9 ,.;:!?()/'%+-]{6,}", latin):
                s = m.group(0).strip()
                if s.lower() not in seen and not re.match(r"^(Root Entry|PowerPoint Document|SummaryInformation)$", s, re.I):
                    seen.add(s.lower())
                    unique_segs.append(s)
                    if len(unique_segs) >= 250:
                        break
            combined = "\n".join(unique_segs)[:self.MAX_TEXT_LENGTH]
            if combined:
                result.passages.append(ExtractedPassage(
                    text=combined,
                    source_type="slide_body",
                    slide_number=1,
                    location_label="Legacy PPT Content",
                ))
                result.slide_count = 1
                result.full_text = combined
                result.total_chars = len(combined)
                result.extraction_warnings.append("Legacy .ppt binary uploaded; original file preserved for judge review.")
            else:
                result.success = False
                result.extraction_status = "empty"
                result.extraction_errors.append(
                    "No selectable text segments found in .ppt binary; original file preserved for manual review."
                )
                return result
        finally:
            ppt_bytes = None
        if result.total_chars > 0:
            self._add_supplementary_text(submission, result)
        return result

    @staticmethod
    def _extract_stream_dict_normalized(pdf_bytes: bytes, stream_idx: int) -> bytes:
        """
        Return the enclosing stream object dictionary bytes (scanning backwards to the
        nearest enclosing 'obj'/'endstream' within 32 KB) with PDF #xx hex name escapes
        normalized so padded dictionaries or /#46lateDecode obfuscations cannot bypass checks.
        """
        floor = max(0, stream_idx - 32768)
        prev_end = pdf_bytes.rfind(b"endstream", floor, stream_idx)
        search_from = max(floor, prev_end + 9 if prev_end != -1 else floor)
        prev_obj = pdf_bytes.rfind(b"obj", search_from, stream_idx)
        dict_start = prev_obj if prev_obj != -1 else search_from
        dict_raw = pdf_bytes[dict_start:stream_idx]
        if b"#" not in dict_raw:
            return dict_raw
        return re.sub(
            rb"#([0-9A-Fa-f]{2})",
            lambda m: bytes([int(m.group(1), 16)]),
            dict_raw,
        )

    def _check_pdf_decompression_bounds(self, pdf_bytes: bytes) -> Optional[str]:
        """
        Pre-scan PDF streams with bounded incremental decompression so compressed
        bombs (> MAX_PDF_DECOMPRESSED_BYTES) are rejected regardless of dictionary padding,
        hex-escaped /#46lateDecode filters, or multi-stream whitespace payloads.
        Returns an error message if bounds are exceeded, otherwise None.
        """
        cursor = 0
        total_decompressed = 0
        max_bytes = self.MAX_PDF_DECOMPRESSED_BYTES
        max_single_stream = 25 * 1024 * 1024
        pdf_len = len(pdf_bytes)

        while cursor < pdf_len:
            s_idx = pdf_bytes.find(b"stream", cursor)
            if s_idx == -1:
                break
            d_start = s_idx + 6
            if pdf_bytes[d_start:d_start + 2] == b"\r\n":
                d_start += 2
            elif pdf_bytes[d_start:d_start + 1] in (b"\n", b"\r"):
                d_start += 1
            else:
                cursor = s_idx + 6
                continue
            e_idx = pdf_bytes.find(b"endstream", d_start)
            if e_idx == -1:
                break

            dict_norm = self._extract_stream_dict_normalized(pdf_bytes, s_idx)
            stream_bytes = pdf_bytes[d_start:e_idx]
            is_declared_flate = (
                b"/FlateDecode" in dict_norm
                or b"/Fl" in dict_norm and bool(re.search(rb"/Fl\b", dict_norm))
                or b"/ObjStm" in dict_norm
                or bool(re.search(rb"/Filter\s*(?:\[[^\]]*)?\d+\s+\d+\s+R", dict_norm))
            )
            has_zlib_header = (
                len(stream_bytes) >= 2
                and (stream_bytes[0] & 0x0F) == 8
                and (stream_bytes[0] >> 4) <= 7
                and (((stream_bytes[0] << 8) + stream_bytes[1]) % 31 == 0)
                and b"/DCTDecode" not in dict_norm
                and b"/JPXDecode" not in dict_norm
            )

            if is_declared_flate or has_zlib_header:
                wbits_candidates = (zlib.MAX_WBITS, -zlib.MAX_WBITS) if is_declared_flate else (zlib.MAX_WBITS,)
                decompressed_ok = False
                for wbits in wbits_candidates:
                    try:
                        decomp = zlib.decompressobj(wbits)
                        stream_decompressed = 0
                        pos = 0
                        s_len = len(stream_bytes)
                        pending = b""
                        while pending or pos < s_len:
                            in_chunk = pending if pending else stream_bytes[pos:pos + 65536]
                            if not pending:
                                pos += 65536
                            out = decomp.decompress(in_chunk, 65536)
                            next_pending = decomp.unconsumed_tail
                            stream_decompressed += len(out)
                            if stream_decompressed > max_single_stream:
                                return (
                                    f"PDF stream exceeds maximum single decompressed stream limit ({max_single_stream} bytes)."
                                )
                            if total_decompressed + stream_decompressed > max_bytes:
                                return (
                                    f"PDF exceeds maximum cumulative decompressed size ({max_bytes} bytes; potential decompression bomb)."
                                )
                            if decomp.eof:
                                break
                            if not out and (not next_pending or next_pending == in_chunk):
                                break
                            pending = next_pending
                        flushed = decomp.flush()
                        stream_decompressed += len(flushed)
                        if stream_decompressed > max_single_stream:
                            return (
                                f"PDF stream exceeds maximum single decompressed stream limit ({max_single_stream} bytes)."
                            )
                        if total_decompressed + stream_decompressed > max_bytes:
                            return (
                                f"PDF exceeds maximum cumulative decompressed size ({max_bytes} bytes; potential decompression bomb)."
                            )
                        total_decompressed += stream_decompressed
                        decompressed_ok = True
                        break
                    except Exception:
                        stream_decompressed = 0
                if not decompressed_ok:
                    total_decompressed += len(stream_bytes)
                    if total_decompressed > max_bytes:
                        return (
                            f"PDF exceeds maximum cumulative stream size ({max_bytes} bytes)."
                        )
            else:
                total_decompressed += len(stream_bytes)
                if total_decompressed > max_bytes:
                    return (
                        f"PDF exceeds maximum cumulative stream size ({max_bytes} bytes)."
                    )

            cursor = e_idx + 9
        return None

    def _extract_pdf_streams_bounded(
        self,
        pdf_bytes: bytes,
        result: ExtractionResult,
    ) -> Tuple[List[str], int, Optional[str]]:
        """Bounded built-in PDF FlateDecode / content stream text operator extractor."""
        page_tokens = re.findall(rb"/Type\s*/Page\b(?!s)", pdf_bytes)
        result.slide_count = max(1, len(page_tokens))
        extracted_pages: List[str] = []
        total_chars = 0
        cursor = 0
        page_idx = 0
        total_decompressed = 0
        max_single_stream = 10 * 1024 * 1024

        while cursor < len(pdf_bytes) and page_idx < self.MAX_SLIDES and total_chars < self.MAX_TEXT_LENGTH:
            if total_decompressed >= self.MAX_PDF_DECOMPRESSED_BYTES:
                return (
                    [],
                    0,
                    "PDF exceeded cumulative stream decompression limit (50 MB).",
                )
            s_idx = pdf_bytes.find(b"stream", cursor)
            if s_idx == -1:
                break
            d_start = s_idx + 6
            if pdf_bytes[d_start:d_start+2] == b"\r\n":
                d_start += 2
            elif pdf_bytes[d_start:d_start+1] in (b"\n", b"\r"):
                d_start += 1
            else:
                cursor = s_idx + 6
                continue
            e_idx = pdf_bytes.find(b"endstream", d_start)
            if e_idx == -1:
                break
            dict_norm = self._extract_stream_dict_normalized(pdf_bytes, s_idx)
            dict_win = dict_norm.decode("latin1", errors="ignore")
            stream_bytes = pdf_bytes[d_start:e_idx]
            decoded = ""
            stream_cap = min(max_single_stream, self.MAX_PDF_DECOMPRESSED_BYTES - total_decompressed)
            if "/FlateDecode" in dict_win:
                raw_dec = b""
                flate_ok = False
                try:
                    raw_dec = zlib.decompressobj().decompress(stream_bytes, stream_cap + 1)
                    flate_ok = True
                except Exception:
                    try:
                        raw_dec = zlib.decompressobj(-zlib.MAX_WBITS).decompress(stream_bytes, stream_cap + 1)
                        flate_ok = True
                    except Exception:
                        raw_dec = b""
                if not flate_ok and len(stream_bytes) > 0:
                    return ([], 0, "Uploaded PDF contains a corrupted FlateDecode stream.")
                if len(raw_dec) > stream_cap:
                    return ([], 0, "PDF exceeded stream decompression limit.")
                total_decompressed += len(raw_dec)
                decoded = raw_dec.decode("latin1", errors="ignore")
            elif "/Image" not in dict_win:
                raw_slice = stream_bytes[:stream_cap]
                total_decompressed += len(raw_slice)
                decoded = raw_slice.decode("latin1", errors="ignore")

            if decoded and ("BT" in decoded or "Tj" in decoded or "TJ" in decoded):
                segs: List[str] = []
                for m in re.finditer(r"\(((?:\\.|[^\\()])*)\)\s*Tj", decoded):
                    t = m.group(1).replace("\\n", "\n").replace("\\(", "(").replace("\\)", ")").replace("\\\\", "\\").strip()
                    if t:
                        segs.append(t)
                for m in re.finditer(r"\[([\s\S]*?)\]\s*TJ", decoded):
                    parts = [
                        pm.group(1).replace("\\n", "\n").replace("\\(", "(").replace("\\)", ")").replace("\\\\", "\\")
                        for pm in re.finditer(r"\(((?:\\.|[^\\()])*)\)", m.group(1))
                    ]
                    joined = "".join(parts).strip()
                    if joined:
                        segs.append(joined)
                if segs:
                    page_idx += 1
                    remaining = self.MAX_TEXT_LENGTH - total_chars
                    page_text = " ".join(segs)[:remaining]
                    result.passages.append(ExtractedPassage(
                        text=page_text,
                        source_type="slide_body",
                        slide_number=page_idx,
                        location_label=f"Page {page_idx}",
                    ))
                    extracted_pages.append(f"[Page {page_idx}]\n{page_text}")
                    total_chars += len(page_text)
            cursor = e_idx + 9

        return extracted_pages, total_chars, None

    def _extract_pdf(
        self, submission: Dict[str, Any], result: ExtractionResult
    ) -> ExtractionResult:
        """
        Extract page-ordered selectable text (or OCR where available) from PDF uploads.
        Enforces signature, byte/page/decompression bounds and marks corrupt PDFs cleanly.
        """
        result.format_type = "pdf"
        has_raw_field = (
            submission.get("pdf_bytes") is not None
            or submission.get("pdf_bytes_b64") is not None
        )
        pdf_bytes, decode_err_status, decode_err_msg = self._decode_bytes_checked(
            submission, "pdf_bytes", "pdf_bytes_b64"
        )
        pre_extracted = (submission.get("presentationExtractedText") or "").strip()

        if has_raw_field and pdf_bytes is None:
            result.success = False
            result.extraction_status = decode_err_status or "corrupted"
            result.extraction_errors.append(
                decode_err_msg or "PDF payload could not be decoded (corrupted or invalid binary upload)."
            )
            return result

        if pdf_bytes is not None and len(pdf_bytes) == 0:
            result.success = False
            result.extraction_status = "empty"
            result.extraction_errors.append("Uploaded PDF file is empty (0 bytes).")
            return result

        if pdf_bytes is None:
            prior_fail = self._apply_pre_extraction_failure(submission, result, "PDF")
            if prior_fail is not None:
                return prior_fail
            if pre_extracted:
                pre_status_pdf = str(submission.get("presentationExtractionStatus") or "").lower().strip()
                result.full_text = pre_extracted[:self.MAX_TEXT_LENGTH]
                result.total_chars = len(result.full_text)
                markers = re.findall(r"\[(?:Slide|Page)\s+(\d+)", result.full_text)
                result.slide_count = max(
                    int(submission.get("presentationPageCount") or 0),
                    len(markers) if markers else 1,
                )
                page_chunks = re.split(r"(?=\[(?:Slide|Page)\s+\d+\])", result.full_text.strip())
                parsed_pages = 0
                for ch in page_chunks:
                    ch_clean = ch.strip()
                    if not ch_clean:
                        continue
                    m = re.match(r"^\[(?:Slide|Page)\s+(\d+)[^\]]*\]\s*", ch_clean)
                    if m:
                        pno = int(m.group(1))
                        body = ch_clean[m.end():].strip()
                        parsed_pages += 1
                        if body:
                            result.passages.append(ExtractedPassage(
                                text=body,
                                source_type="slide_body",
                                slide_number=pno,
                                location_label=f"Page {pno}",
                            ))
                if parsed_pages == 0:
                    result.passages.append(ExtractedPassage(
                        text=result.full_text,
                        source_type="slide_body",
                        location_label="PDF Document",
                    ))
                if pre_status_pdf == "partial":
                    result.extraction_status = "partial"
                    result.ocr_required = bool(submission.get("presentationOcrRequired") or submission.get("presentationPagesFailedOcr"))
                    result.ocr_status = str(submission.get("presentationOcrStatus") or "ocr_partial")
                    result.pages_requiring_ocr = list(submission.get("presentationPagesRequiringOcr") or [])
                    result.pages_processed_with_ocr = list(submission.get("presentationPagesProcessedWithOcr") or [])
                    result.pages_failed_ocr = list(submission.get("presentationPagesFailedOcr") or [])
                    result.missing_sections = list(submission.get("presentationMissingSections") or [])
                self._add_supplementary_text(submission, result)
                return result
            result.extraction_warnings.append(
                "PDF bytes not provided for direct text extraction. Original PDF preserved for judge review."
            )
            return self._extract_text_pitch(submission, result)

        # Verify PDF magic header signature before invoking any parser or supplementary text scoring
        if b"%PDF-" not in pdf_bytes[:1024]:
            result.success = False
            result.extraction_status = "corrupted"
            result.extraction_errors.append(
                "Uploaded PDF file is corrupted or missing the %PDF- header signature."
            )
            return result

        bio = None
        reader = None
        try:
            # Scan raw bytes for /Encrypt with #xx hex-escape normalization (bounded 256 KB chunks)
            from app.core.extraction_guard import contains_pdf_encrypt_token
            if contains_pdf_encrypt_token(pdf_bytes):
                result.extraction_status = "password_protected"
                result.extraction_warnings.append(
                    "Uploaded PDF is password-protected or encrypted. Extraction skipped; original file preserved for judge review."
                )
                self._add_supplementary_text(submission, result)
                return result

            bomb_err = self._check_pdf_decompression_bounds(pdf_bytes)
            if bomb_err:
                result.success = False
                result.extraction_status = "corrupted"
                result.extraction_errors.append(bomb_err)
                return result

            extracted_pages: List[str] = []
            total_chars = 0
            pdf_image_count = 0
            native_page_texts: Dict[int, str] = {}
            pages_needing_ocr: List[int] = []
            # Detect raw image XObjects even before pypdf parses (helps classify scanned/image PDFs accurately)
            try:
                pdf_image_count = len(re.findall(rb"/Subtype\s*/Image\b", pdf_bytes))
            except Exception:
                pdf_image_count = 0
            # Try pypdf if available in deployment environment
            ocr_res = None
            try:
                import pypdf  # type: ignore
                result.extraction_method = "pypdf"
                bio = io.BytesIO(pdf_bytes)
                reader = pypdf.PdfReader(bio)
                if getattr(reader, "is_encrypted", False):
                    result.extraction_status = "password_protected"
                    result.extraction_warnings.append(
                        "Uploaded PDF is password-protected or encrypted. Extraction skipped; original file preserved for judge review."
                    )
                    self._add_supplementary_text(submission, result)
                    return result
                result.slide_count = len(reader.pages)
                if result.slide_count > self.MAX_SLIDES:
                    result.extraction_warnings.append(
                        f"PDF contains {result.slide_count} pages, exceeding the {self.MAX_SLIDES}-page limit; only pages 1–{self.MAX_SLIDES} were processed."
                    )
                cumulative_page_bytes = 0
                sum_page_images = 0
                for idx, page in enumerate(reader.pages[:self.MAX_SLIDES], start=1):
                    page_imgs_count = 0
                    has_meaningful_img = False
                    try:
                        p_imgs = list(getattr(page, "images", None) or [])
                        page_imgs_count = len(p_imgs)
                        sum_page_images += page_imgs_count
                        has_meaningful_img = any(
                            len(getattr(im, "data", b"") or b"") >= 3072 for im in p_imgs
                        )
                    except Exception:
                        page_imgs_count = 0
                    raw_page_bytes = 0
                    content_has_xobject_or_inline_img = False
                    try:
                        content_obj = page.get_contents()
                        if content_obj is not None:
                            raw_stream_bytes = content_obj.get_data() or b""
                            raw_page_bytes = len(raw_stream_bytes)
                            content_has_xobject_or_inline_img = (
                                b"/Do" in raw_stream_bytes
                                or b" Do" in raw_stream_bytes
                                or b"\nBI" in raw_stream_bytes
                            )
                            if cumulative_page_bytes + raw_page_bytes > self.MAX_PDF_DECOMPRESSED_BYTES:
                                result.success = False
                                result.extraction_status = "corrupted"
                                result.extraction_errors.append(
                                    "PDF exceeded cumulative content-stream decompression limit during extraction."
                                )
                                return result
                    except Exception:
                        pass
                    txt = (page.extract_text() or "").strip()
                    txt_bytes = len(txt.encode("utf-8", errors="ignore"))
                    cumulative_page_bytes += max(raw_page_bytes, txt_bytes)
                    if cumulative_page_bytes > self.MAX_PDF_DECOMPRESSED_BYTES:
                        result.success = False
                        result.extraction_status = "corrupted"
                        result.extraction_errors.append(
                            "PDF exceeded cumulative text/stream decompression limit during extraction."
                        )
                        return result
                    native_page_texts[idx] = txt
                    if txt and total_chars < self.MAX_TEXT_LENGTH:
                        remaining = self.MAX_TEXT_LENGTH - total_chars
                        trimmed = txt[:remaining]
                        result.passages.append(ExtractedPassage(
                            text=trimmed,
                            source_type="slide_body",
                            slide_number=idx,
                            location_label=f"Page {idx}",
                        ))
                        total_chars += len(trimmed)

                    # Selective per-page OCR decision: only scanned or sparse-text diagram pages
                    if (
                        (len(txt) < 35 and (page_imgs_count > 0 or content_has_xobject_or_inline_img or pdf_image_count > 0))
                        or (len(txt) < 150 and has_meaningful_img)
                    ):
                        pages_needing_ocr.append(idx)

                pdf_image_count = max(pdf_image_count, sum_page_images)

                if pages_needing_ocr:
                    from app.services.idea_evaluation.ocr_service import managed_ocr_service

                    doc_id = str(submission.get("_id") or submission.get("presentationFileName") or "pdf")
                    result.ocr_required = True
                    result.pages_requiring_ocr = list(pages_needing_ocr)
                    ocr_res = managed_ocr_service.process_pdf_pages(
                        doc_id,
                        pdf_bytes=pdf_bytes,
                        reader=reader,
                        pages_needing_ocr=pages_needing_ocr,
                    )
                    result.ocr_activated = ocr_res.activated
                    result.ocr_status = ocr_res.status
                    result.ocr_provider = ocr_res.provider
                    result.ocr_model = ocr_res.model
                    result.pages_requiring_ocr = list(ocr_res.pagesRequiringOcr)
                    result.pages_processed_with_ocr = list(ocr_res.pagesProcessedWithOcr)
                    result.pages_failed_ocr = list(ocr_res.pagesFailedOcr)
                    result.ocr_tokens = {
                        "promptTokens": ocr_res.promptTokens,
                        "candidatesTokens": ocr_res.candidatesTokens,
                        "totalTokens": ocr_res.totalTokens,
                        "estimatedCostUsd": round(ocr_res.estimatedCostUsd, 6),
                        "processingDurationMs": ocr_res.processingDurationMs,
                    }
                    result.ocr_attempt_id = str(getattr(ocr_res, "ocrAttemptId", "") or "")
                    result.ocr_attempts = list(getattr(ocr_res, "attempts", []) or [])
                    if ocr_res.pagesFailedOcr:
                        cat = ocr_res.errorCategory or ocr_res.status or "incomplete"
                        result.missing_sections.extend(
                            f"Page {p} (OCR {cat})" for p in ocr_res.pagesFailedOcr
                        )
                    result.extraction_warnings.extend(ocr_res.warnings)

                    if ocr_res.pagesProcessedWithOcr:
                        if any(len(v) >= 35 for v in native_page_texts.values()):
                            result.extraction_method = f"pypdf+{ocr_res.provider}_ocr"
                        else:
                            result.extraction_method = f"{ocr_res.provider}_ocr"

                    for pg in ocr_res.pages:
                        existing_txt = native_page_texts.get(pg.pageNumber, "")
                        existing_lines = {ln.strip().lower() for ln in existing_txt.splitlines() if ln.strip()}
                        added_lines: List[str] = []

                        for h in pg.detectedHeadings:
                            if h.strip().lower() not in existing_lines:
                                existing_lines.add(h.strip().lower())
                                result.passages.append(ExtractedPassage(
                                    text=h,
                                    source_type="slide_title",
                                    slide_number=pg.pageNumber,
                                    location_label=f"Page {pg.pageNumber} (OCR heading)",
                                ))
                                added_lines.append(h)

                        if pg.extractedText:
                            for ln in pg.extractedText.splitlines():
                                clean_ln = ln.strip()
                                if clean_ln and clean_ln.lower() not in existing_lines:
                                    existing_lines.add(clean_ln.lower())
                                    result.passages.append(ExtractedPassage(
                                        text=clean_ln,
                                        source_type="ocr_text",
                                        slide_number=pg.pageNumber,
                                        location_label=f"Page {pg.pageNumber} (OCR)",
                                    ))
                                    added_lines.append(clean_ln)

                        for tbl_row in pg.tables:
                            row_line = " | ".join(tbl_row)
                            if row_line.strip() and row_line.strip().lower() not in existing_lines:
                                existing_lines.add(row_line.strip().lower())
                                result.passages.append(ExtractedPassage(
                                    text=row_line,
                                    source_type="table_cell",
                                    slide_number=pg.pageNumber,
                                    location_label=f"Page {pg.pageNumber} (OCR table)",
                                ))
                                added_lines.append(row_line)

                        for diag in pg.diagramDescriptions:
                            diag_txt = f"[Diagram / Visual]: {diag}"
                            if diag_txt.lower() not in existing_lines:
                                existing_lines.add(diag_txt.lower())
                                result.passages.append(ExtractedPassage(
                                    text=diag_txt,
                                    source_type="diagram_description",
                                    slide_number=pg.pageNumber,
                                    location_label=f"Page {pg.pageNumber} (visual)",
                                ))
                                added_lines.append(diag_txt)

                        had_native = bool(existing_txt.strip())
                        combined_page = "\n".join(p for p in [existing_txt, *added_lines] if p).strip()
                        native_page_texts[pg.pageNumber] = combined_page
                        result.ocr_page_results[pg.pageNumber] = {
                            "extractionMethod": (
                                f"native+{pg.extractionMethod}" if had_native and pg.status in ("completed", "partial")
                                else pg.extractionMethod if pg.status in ("completed", "partial")
                                else "native_text" if had_native
                                else pg.extractionMethod
                            ),
                            "ocrConfidence": pg.confidence,
                            "status": pg.status,
                            "diagramDescriptions": list(pg.diagramDescriptions),
                            "languageDetected": pg.languageDetected,
                            "warnings": list(pg.warnings),
                        }

                # Assemble ordered [Page N] full text from combined native + OCR pages
                total_chars = 0
                for pno in sorted(native_page_texts.keys()):
                    p_txt = (native_page_texts[pno] or "").strip()
                    if p_txt and total_chars < self.MAX_TEXT_LENGTH:
                        remaining = self.MAX_TEXT_LENGTH - total_chars
                        trimmed = p_txt[:remaining]
                        extracted_pages.append(f"[Page {pno}]\n{trimmed}")
                        total_chars += len(trimmed)
            except ImportError:
                extracted_pages, total_chars, stream_err = self._extract_pdf_streams_bounded(
                    pdf_bytes, result
                )
                if stream_err:
                    result.success = False
                    result.extraction_status = "corrupted"
                    result.extraction_errors.append(stream_err)
                    return result
            except Exception as e:
                err_str = str(e)
                err_lower = err_str.lower()
                if any(w in err_lower for w in ("encrypt", "password")):
                    result.success = False
                    result.extraction_status = "password_protected"
                    result.extraction_errors.append(
                        f"Uploaded PDF file is corrupted or unreadable ({err_str})."
                    )
                    return result

                # Bounded recovery only for synthetic/xref-less PDFs that still have valid EOF, object/page structure, and selectable text
                can_recover_xrefless = (
                    ("startxref" in err_lower or "xref" in err_lower)
                    and b"%%EOF" in pdf_bytes[-1024:]
                    and b"endobj" in pdf_bytes
                    and re.search(rb"/Type\s*/Page\b(?!s)", pdf_bytes) is not None
                )
                if can_recover_xrefless:
                    rec_pages, rec_chars, stream_err = self._extract_pdf_streams_bounded(
                        pdf_bytes, result
                    )
                    if stream_err:
                        result.success = False
                        result.extraction_status = "corrupted"
                        result.extraction_errors.append(stream_err)
                        return result
                    if rec_pages and rec_chars >= 5:
                        extracted_pages = rec_pages
                        total_chars = rec_chars
                        result.extraction_warnings.append(
                            "PDF lacks an xref table; selectable text was recovered using the bounded stream parser."
                        )
                    else:
                        result.success = False
                        result.extraction_status = "corrupted"
                        result.extraction_errors.append(
                            f"Uploaded PDF file is corrupted or unreadable ({err_str})."
                        )
                        return result
                else:
                    result.success = False
                    result.extraction_status = "corrupted"
                    result.extraction_errors.append(
                        f"Uploaded PDF file is corrupted or unreadable ({err_str})."
                    )
                    return result

            result.image_count = pdf_image_count
            if not result.extraction_method:
                result.extraction_method = "bounded_stream_parser"
            result.full_text = "\n\n".join(extracted_pages)[:self.MAX_TEXT_LENGTH]
            result.total_chars = len(result.full_text)
            if result.total_chars < 20:
                if ocr_res is not None:
                    result.success = False
                    result.ocr_required = True
                    if ocr_res.status in ("ocr_unavailable", "ocr_disabled"):
                        result.extraction_status = "unsupported_ocr"
                        result.failure_code = "ocr_disabled"
                        result.recoverable = True
                    else:
                        result.extraction_status = ocr_res.status
                        result.failure_code = ocr_res.status if ocr_res.status != "empty" else "extraction_failed"
                        result.recoverable = ocr_res.status in ("ocr_timeout", "ocr_rate_limited", "ocr_failed")
                    result.extraction_errors.extend(
                        ocr_res.errors
                        or [f"PDF OCR produced insufficient readable text (status={ocr_res.status})."]
                    )
                else:
                    ocr_tools_installed = bool(shutil.which("pdftoppm") and shutil.which("tesseract"))
                    if pdf_image_count > 0 and not ocr_tools_installed:
                        result.success = False
                        result.extraction_status = "unsupported_ocr"
                        result.failure_code = "ocr_disabled"
                        result.recoverable = True
                        result.ocr_required = True
                        result.extraction_errors.append(
                            f"Scanned/image-based PDF detected ({result.slide_count or 1} page(s), {pdf_image_count} embedded image(s)) with minimal selectable text. "
                            "OCR tools are unavailable."
                        )
                    elif pdf_image_count > 0:
                        result.ocr_required = True
                        result.extraction_warnings.append(
                            "Uploaded PDF contains minimal selectable text and embedded images; attempting OCR fallback."
                        )
                    else:
                        result.extraction_warnings.append(
                            "Uploaded PDF contains no or minimal selectable text (possibly scanned slides). Original PDF preserved for judge review."
                        )
            elif ocr_res is not None and (
                ocr_res.status in ("ocr_partial", "ocr_timeout", "ocr_rate_limited", "ocr_failed")
                or ocr_res.pagesFailedOcr
            ):
                result.extraction_status = "partial"
                if ocr_res.errors:
                    result.extraction_warnings.extend(ocr_res.errors)
        finally:
            if bio is not None:
                try:
                    bio.close()
                except Exception:
                    pass
            reader = None
            pdf_bytes = None

        if result.total_chars > 0:
            self._add_supplementary_text(submission, result)
        return result

    def _extract_text_pitch(
        self, submission: Dict[str, Any], result: ExtractionResult
    ) -> ExtractionResult:
        """Extract and structure a text-based idea pitch."""
        if not result.format_type:
            result.format_type = "text_pitch"

        title = (submission.get("title") or "").strip()
        description = (submission.get("description") or "").strip()
        readme = (submission.get("readmeContent") or "").strip()

        # Structured Round 1 fields
        prob_text = (submission.get("problemStatementText") or "").strip()
        prop_sol = (submission.get("proposedSolution") or "").strip()
        core_innov = (submission.get("coreInnovation") or "").strip()
        impl_approach = (submission.get("implementationApproach") or "").strip()

        raw_tech_stack = submission.get("techStack") or []
        if isinstance(raw_tech_stack, str):
            tech_stack = [s.strip() for s in raw_tech_stack.split(",") if s.strip()]
        elif isinstance(raw_tech_stack, list):
            tech_stack = [str(s).strip() for s in raw_tech_stack if str(s).strip()]
        else:
            tech_stack = []

        model_details = (submission.get("modelDetails") or "").strip()
        pitch_deck = (submission.get("pitchDeckUrl") or submission.get("presentationLink") or "").strip()
        idea_doc = (submission.get("ideaDocumentUrl") or "").strip()
        arch_doc = (submission.get("architectureDocumentUrl") or "").strip()

        # Clean boilerplate / UI noise from text fields
        prop_sol = self._clean_boilerplate(prop_sol)
        description = self._clean_boilerplate(description)
        core_innov = self._clean_boilerplate(core_innov)
        impl_approach = self._clean_boilerplate(impl_approach)

        # Check if prop_sol contains embedded sections (e.g. from pasted full template/response)
        if prop_sol:
            embedded_sol = self._parse_embedded_sections(prop_sol)
            if embedded_sol.get("proposed_solution"):
                prop_sol = embedded_sol["proposed_solution"]
            if not core_innov and embedded_sol.get("core_innovation"):
                core_innov = embedded_sol["core_innovation"]
            if not prob_text and embedded_sol.get("problem_statement"):
                prob_text = embedded_sol["problem_statement"]
            if not impl_approach and embedded_sol.get("implementation_approach"):
                impl_approach = embedded_sol["implementation_approach"]
            if not tech_stack and embedded_sol.get("tech_stack"):
                tech_stack = [s.strip() for s in embedded_sol["tech_stack"].split(",") if s.strip()]
            if (not title or "collaborative open hardware" in title.lower()) and embedded_sol.get("project_title"):
                title = embedded_sol["project_title"]

        # If dedicated fields are empty, check if description contains embedded sections
        if not prop_sol and description:
            embedded = self._parse_embedded_sections(description)
            if embedded.get("proposed_solution"):
                prop_sol = embedded.get("proposed_solution", "")
            if not core_innov and embedded.get("core_innovation"):
                core_innov = embedded.get("core_innovation", "")
            if not impl_approach and embedded.get("implementation_approach"):
                impl_approach = embedded.get("implementation_approach", "")
            if not prob_text and embedded.get("problem_statement"):
                prob_text = embedded.get("problem_statement", "")
            if not tech_stack and embedded.get("tech_stack"):
                tech_stack = [s.strip() for s in embedded["tech_stack"].split(",") if s.strip()]
            if not title and embedded.get("project_title"):
                title = embedded["project_title"]

        result.project_title = title
        result.problem_statement_text = prob_text
        result.proposed_solution = prop_sol
        result.core_innovation = core_innov
        result.implementation_approach = impl_approach
        result.tech_stack = tech_stack
        result.model_details = model_details
        result.pitch_deck_url = pitch_deck
        result.idea_document_url = idea_doc
        result.architecture_document_url = arch_doc

        # Build structured passages and assemble text representations
        seen_normalized_blocks = set()
        dedup_parts = []
        team_parts = []
        all_parts = []

        def _normalize_block(t: str) -> str:
            return re.sub(r'\s+', ' ', re.sub(r'[^a-zA-Z0-9\s]', '', t.lower())).strip()

        def _is_duplicate_or_record(block_text: str) -> bool:
            if not block_text or len(block_text.strip()) < 25:
                return False
            norm = _normalize_block(block_text)
            if not norm:
                return False
            # Check exact match or high token overlap with existing blocks
            norm_tokens = set(norm.split())
            for seen in seen_normalized_blocks:
                seen_tokens = set(seen.split())
                if norm == seen:
                    result.repeated_blocks_count += 1
                    return True
                if len(norm_tokens) >= 8 and len(seen_tokens) >= 8:
                    intersection = len(norm_tokens & seen_tokens)
                    union = len(norm_tokens | seen_tokens)
                    if union > 0 and (intersection / union) > 0.88:
                        result.repeated_blocks_count += 1
                        return True
            seen_normalized_blocks.add(norm)
            return False

        if title:
            result.passages.append(ExtractedPassage(
                text=title,
                source_type="text_pitch",
                location_label="Title",
            ))
            all_parts.append(f"Title: {title}")
            dedup_parts.append(f"Title: {title}")

        # Problem Statement (designated problem field)
        if prob_text:
            is_dup = _is_duplicate_or_record(prob_text)
            result.passages.append(ExtractedPassage(
                text=prob_text,
                source_type="problem_context",
                location_label="Problem Statement & Problem Being Solved (Designated Field)",
            ))
            all_parts.append(f"Problem Statement:\n{prob_text}")
            if not is_dup:
                dedup_parts.append(f"Problem Statement:\n{prob_text}")

        # Proposed Solution (team-authored)
        if prop_sol:
            is_dup = _is_duplicate_or_record(prop_sol)
            result.passages.append(ExtractedPassage(
                text=prop_sol,
                source_type="proposed_solution",
                location_label="Idea Summary & Proposed Solution",
            ))
            all_parts.append(f"Proposed Solution:\n{prop_sol}")
            if not is_dup:
                dedup_parts.append(f"Proposed Solution:\n{prop_sol}")
                team_parts.append(f"Proposed Solution:\n{prop_sol}")
            else:
                # Still record in team parts with warning notation
                team_parts.append(f"Proposed Solution (Repeated Text):\n{prop_sol}")

        # Core Innovation (team-authored)
        if core_innov:
            is_dup = _is_duplicate_or_record(core_innov)
            result.passages.append(ExtractedPassage(
                text=core_innov,
                source_type="core_innovation",
                location_label="Core Innovation & Expected Impact",
            ))
            all_parts.append(f"Core Innovation:\n{core_innov}")
            if not is_dup:
                dedup_parts.append(f"Core Innovation:\n{core_innov}")
                team_parts.append(f"Core Innovation:\n{core_innov}")

        # Implementation Approach (team-authored)
        if impl_approach:
            is_dup = _is_duplicate_or_record(impl_approach)
            result.passages.append(ExtractedPassage(
                text=impl_approach,
                source_type="implementation_approach",
                location_label="Initial Implementation Approach & Notes",
            ))
            all_parts.append(f"Implementation Approach:\n{impl_approach}")
            if not is_dup:
                dedup_parts.append(f"Implementation Approach:\n{impl_approach}")
                team_parts.append(f"Implementation Approach:\n{impl_approach}")

        # Tech Stack (team-authored)
        if tech_stack:
            ts_str = ", ".join(tech_stack)
            result.passages.append(ExtractedPassage(
                text=ts_str,
                source_type="tech_stack",
                location_label="Proposed Tech Stack",
            ))
            all_parts.append(f"Tech Stack: {ts_str}")
            dedup_parts.append(f"Tech Stack: {ts_str}")
            team_parts.append(f"Tech Stack: {ts_str}")

        # General description (if contains content not already captured by structured fields)
        if description and description != prob_text and description != prop_sol:
            desc_passages = self._segment_text(description, "description")
            has_novel_desc = False
            for p in desc_passages:
                is_dup = _is_duplicate_or_record(p.text)
                result.passages.append(p)
                if not is_dup:
                    has_novel_desc = True
                    dedup_parts.append(f"Description Passage:\n{p.text}")
                    # If structured solution was empty, treat description passages as team solution text
                    if not prop_sol:
                        team_parts.append(f"Description Passage:\n{p.text}")
            all_parts.append(f"Description:\n{description}")

        # README content (if different from description)
        if readme and readme != description:
            readme_passages = self._segment_text(readme, "readme")
            for p in readme_passages:
                is_dup = _is_duplicate_or_record(p.text)
                result.passages.append(p)
                if not is_dup:
                    dedup_parts.append(f"README Passage:\n{p.text}")
                    if not prop_sol:
                        team_parts.append(f"README Passage:\n{p.text}")
            all_parts.append(f"README:\n{readme}")

        # Check attachments for text content
        for att in submission.get("attachments", []):
            att_text = att.get("content", "")
            if att_text:
                result.passages.append(ExtractedPassage(
                    text=att_text[:self.MAX_TEXT_LENGTH],
                    source_type="attachment_text",
                    location_label=att.get("name", "Attachment"),
                ))
                all_parts.append(att_text[:self.MAX_TEXT_LENGTH])
                dedup_parts.append(att_text[:self.MAX_TEXT_LENGTH])
                team_parts.append(att_text[:self.MAX_TEXT_LENGTH])

        # If team_parts is still empty, fallback to title + description
        if not team_parts:
            if prop_sol:
                team_parts.append(prop_sol)
            elif description:
                team_parts.append(description)
            elif title:
                team_parts.append(title)

        result.team_authored_text = "\n\n".join(team_parts)[:self.MAX_TEXT_LENGTH]
        result.deduplicated_text = "\n\n".join(dedup_parts)[:self.MAX_TEXT_LENGTH]
        result.full_text = "\n\n".join(all_parts)[:self.MAX_TEXT_LENGTH]
        result.total_chars = len(result.full_text)

        if result.repeated_blocks_count > 0:
            result.extraction_warnings.append(
                f"Detected {result.repeated_blocks_count} repeated text block(s) across submission fields."
            )

        if result.total_chars == 0:
            result.extraction_warnings.append(
                "No text content found in submission. "
                "Evaluation will be limited."
            )
        elif len(result.team_authored_text) < 60:
            result.extraction_warnings.append(
                f"Team-authored solution text is brief ({len(result.team_authored_text)} characters). "
                "Evaluation may have limited evidence."
            )

        return result

    def _clean_boilerplate(self, text: str) -> str:
        """Strip browser form template clutter, chat UI headers, and assistant greetings."""
        if not text:
            return ""
        t = text.strip()

        # If text contains the form submit button marker, everything before it is form template / UI echo
        if re.search(r"Submit Idea for Round \d+", t, re.IGNORECASE):
            parts = re.split(r"Submit Idea for Round \d+", t, flags=re.IGNORECASE)
            t = parts[-1].strip()

        # Strip chat UI preamble artifacts (e.g., copied from Gemini/ChatGPT web app)
        chat_ui_pattern = r"(?is)^(?:image of the [^\n]+\n+|chat with [^\n]+\n+|now available on [^\n]+\n+|conversation with [^\n]+\n+|challenge overview\s*\n+)+"
        t = re.sub(chat_ui_pattern, "", t.strip())

        # Strip introductory assistant line (e.g., "Here is a comprehensive and structured idea submission...")
        intro_pattern = r"(?is)^here is a [^\n]+(?:submission|application)[^\n]*\n+"
        t = re.sub(intro_pattern, "", t.strip())

        # Strip web form workspace headers if remaining
        workspace_banner = r"(?is)^(?:my hackathons\s*/\s*[^\n]+\n+|project command center\s*hackathon base\s*\n+|view problem statement\s*\n+|round \d+ active\s*[^\n]+\n+|round \d+ [\u2013\-—] idea submission\s*\n+|propose your idea[^\n]*\n+)+"
        t = re.sub(workspace_banner, "", t.strip())

        return t.strip()

    def _parse_embedded_sections(self, text: str) -> Dict[str, str]:
        """Extract labeled sections embedded inside plain text description or readme."""
        sections = {}
        patterns = [
            ("project_title", r'(?:^|\n)\s*(?:#+\s*)?(?:project\s*title)[:\s]*\n*(.*?)(?=\n\s*(?:#+\s*)?(?:assigned\s*problem|problem\s*statement|idea\s*summary|proposed\s*solution)|\Z)'),
            ("problem_statement", r'(?:^|\n)\s*(?:#+\s*)?(?:problem\s*statement(?:\s*&\s*problem\s*being\s*solved)?|problem\s*being\s*solved)[:\s]*\n*(.*?)(?=\n\s*(?:#+\s*)?(?:(?:idea\s*summary\s*&\s*)?proposed\s*solution|idea\s*summary|solution|core\s*innovation|technical\s*approach|implementation\s*approach|tech\s*stack)|\Z)'),
            ("proposed_solution", r'(?:^|\n)\s*(?:#+\s*)?(?:(?:idea\s*summary\s*&\s*)?proposed\s*solution|idea\s*summary|solution\s*summary|solution)[:\s]*\n*(.*?)(?=\n\s*(?:#+\s*)?(?:core\s*innovation(?:\s*&\s*expected\s*impact)?|innovation\s*&\s*expected\s*impact|technical\s*approach|implementation\s*approach|tech\s*stack|section [b-c]|validation|\bmetrics\b)|\Z)'),
            ("core_innovation", r'(?:^|\n)\s*(?:#+\s*)?(?:core\s*innovation(?:\s*&\s*expected\s*impact)?|innovation\s*&\s*expected\s*impact|innovation\s*&\s*impact|innovation)[:\s]*\n*(.*?)(?=\n\s*(?:#+\s*)?(?:technical\s*approach|implementation\s*approach|tech\s*stack|section [b-c]|validation|roadmap)|\Z)'),
            ("implementation_approach", r'(?:^|\n)\s*(?:#+\s*)?(?:technical\s*approach|implementation\s*approach|implementation\s*notes|architecture)[:\s]*\n*(.*?)(?=\n\s*(?:#+\s*)?(?:tech\s*stack|validation|metrics|roadmap)|\Z)'),
            ("tech_stack", r'(?:^|\n)\s*(?:#+\s*)?(?:proposed\s*tech\s*stack|tech\s*stack|technology\s*stack)[:\s]*\n*(.*?)(?=\n\s*(?:#+\s*)?(?:validation|metrics|roadmap)|\Z)'),
        ]
        for key, pat in patterns:
            m = re.search(pat, text, re.IGNORECASE | re.DOTALL)
            if m:
                val = m.group(1).strip()
                if val:
                    sections[key] = val
        return sections

    def _segment_text(
        self, text: str, source_label: str
    ) -> List[ExtractedPassage]:
        """Segment text into logical passages using paragraph and section detection."""
        passages = []
        sections = re.split(r'\n\s*\n|\n(?=#{1,3}\s)', text)

        for i, section in enumerate(sections):
            section = section.strip()
            if not section or len(section) < 10:
                continue

            header_match = re.match(r'^#{1,3}\s+(.+)', section)
            if header_match:
                source_type = "text_pitch"
                location = f"{source_label} — {header_match.group(1)[:50]}"
            else:
                source_type = "text_pitch"
                location = f"{source_label} (paragraph {i+1})"

            passages.append(ExtractedPassage(
                text=section[:2000],
                source_type=source_type,
                location_label=location,
            ))

        return passages

    def _add_supplementary_text(
        self, submission: Dict[str, Any], result: ExtractionResult
    ):
        """Add title, structured fields, and description as supplementary context if not already in PPT."""
        title = (submission.get("title") or "").strip()
        desc = (submission.get("description") or "").strip()
        prob_text = (submission.get("problemStatementText") or "").strip()
        prop_sol = (submission.get("proposedSolution") or "").strip()
        core_innov = (submission.get("coreInnovation") or "").strip()
        impl_approach = (submission.get("implementationApproach") or "").strip()

        result.project_title = title or result.project_title
        result.problem_statement_text = prob_text or result.problem_statement_text
        result.proposed_solution = prop_sol or result.proposed_solution
        result.core_innovation = core_innov or result.core_innovation
        result.implementation_approach = impl_approach or result.implementation_approach

        existing_text = result.full_text.lower()

        if title and title.lower() not in existing_text:
            result.passages.append(ExtractedPassage(
                text=title,
                source_type="text_pitch",
                location_label="Submission Title",
            ))
            result.full_text = f"Title: {title}\n\n{result.full_text}"

        if prop_sol and prop_sol[:50].lower() not in existing_text:
            result.passages.append(ExtractedPassage(
                text=prop_sol,
                source_type="proposed_solution",
                location_label="Idea Summary & Proposed Solution",
            ))
            result.full_text += f"\n\nProposed Solution:\n{prop_sol}"

        if desc and len(desc) > 20 and desc[:50].lower() not in existing_text:
            result.passages.append(ExtractedPassage(
                text=desc[:2000],
                source_type="text_pitch",
                location_label="Submission Description",
            ))
            result.full_text += f"\n\nDescription: {desc[:2000]}"

        # Update team_authored_text from PPT text + structured fields
        team_parts = [result.full_text]
        if prop_sol and prop_sol not in result.full_text:
            team_parts.append(prop_sol)
        if core_innov and core_innov not in result.full_text:
            team_parts.append(core_innov)
        if impl_approach and impl_approach not in result.full_text:
            team_parts.append(impl_approach)
        result.team_authored_text = "\n\n".join(team_parts)[:self.MAX_TEXT_LENGTH]
        result.deduplicated_text = result.full_text
        result.total_chars = len(result.full_text)


submission_extractor = SubmissionExtractor()
