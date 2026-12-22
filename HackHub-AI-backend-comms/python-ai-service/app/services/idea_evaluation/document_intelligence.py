"""
HackHub AI — Document Intelligence Agent (Section 4)
Extracts structured slide/page content, notes, diagrams/visual indicators,
OCR when tools exist, missing presentation expectation checks, and metadata
from PPT, PPTX, PDF, and text pitches.

Never treats failed extraction as proof of a weak idea, never fabricates
missing slide content, and preserves slide/page references.
"""
import io
import os
import re
import shutil
import tempfile
import subprocess
import time
import logging
from dataclasses import dataclass, field, asdict
from typing import Dict, List, Any, Optional

from app.services.idea_evaluation.submission_extractor import (
    submission_extractor,
    ExtractionResult,
)

logger = logging.getLogger("hackhub.doc_intelligence")

DOC_EXTRACTION_VERSION = "doc-intel-v2.0"

EXPECTED_TOPIC_KEYWORDS = {
    "Problem Statement": ["problem", "challenge", "pain point", "issue", "gap", "burden", "bottleneck"],
    "Proposed Solution": ["solution", "propose", "platform", "system", "approach", "workflow", "product"],
    "Innovation & Uniqueness": ["innovat", "novel", "unique", "differentiat", "advantage", "unlike existing"],
    "Target Users & Impact": ["user", "customer", "beneficiar", "audience", "impact", "adoption", "stakeholder"],
    "Technical Approach": ["architecture", "pipeline", "algorithm", "backend", "api", "design", "model", "diagram"],
    "Technology Stack": ["react", "next", "node", "python", "fastapi", "mongodb", "postgres", "pytorch", "tensorflow", "aws", "docker", "stack", "typescript"],
    "Expected Outcome": ["outcome", "metric", "validation", "benchmark", "result", "milestone", "deliverable", "kpi"],
}


@dataclass
class StructuredSlide:
    slideNumber: int
    text: str
    visualDescription: str = ""
    speakerNotes: str = ""
    extractionConfidence: float = 0.0
    hasDiagrams: bool = False
    headings: List[str] = field(default_factory=list)
    tables: List[List[str]] = field(default_factory=list)
    imageCount: int = 0
    chartCount: int = 0
    extractionMethod: str = "native_text"
    ocrRequired: bool = False
    ocrUsed: bool = False
    ocrConfidence: Optional[float] = None
    ocrStatus: str = "not_needed"
    diagramDescriptions: List[str] = field(default_factory=list)
    languageDetected: Optional[str] = None
    warnings: List[str] = field(default_factory=list)


@dataclass
class DocumentIntelligenceResult:
    submissionId: str = ""
    documentId: str = ""
    documentStatus: str = "processed"  # "processed" | "partial" | "failed"
    extractionStatus: str = "completed"  # "completed" | "partial" | "empty" | "corrupted" | "malformed" | "password_protected" | "unsupported" | "unsupported_ocr" | "ocr_timeout" | "ocr_rate_limited" | "ocr_failed" | "ocr_disabled" | "unsupported_language" | "dependency_missing" | "failed"
    failureCode: str = ""
    recoverable: Optional[bool] = None
    archiveStats: Dict[str, Any] = field(default_factory=dict)
    formatType: str = ""
    slides: List[StructuredSlide] = field(default_factory=list)
    fullText: str = ""
    missingSections: List[str] = field(default_factory=list)
    processingWarnings: List[str] = field(default_factory=list)
    processingErrors: List[str] = field(default_factory=list)
    extractionVersion: str = DOC_EXTRACTION_VERSION
    extractionMethod: str = ""
    nativeExtractionCompleted: bool = False
    ocrActivated: bool = False
    ocrStatus: str = "not_needed"
    ocrProvider: str = ""
    ocrModel: str = ""
    pagesRequiringOcr: List[int] = field(default_factory=list)
    pagesProcessedWithOcr: List[int] = field(default_factory=list)
    pagesFailedOcr: List[int] = field(default_factory=list)
    ocrTokenUsage: Dict[str, Any] = field(default_factory=dict)
    totalPagesOrSlides: int = 0
    successfullyProcessedPagesOrSlides: int = 0
    imageCount: int = 0
    textAvailable: bool = False
    processingDurationMs: int = 0
    extractionQualityScore: float = 0.0
    ocrAttempted: bool = False
    ocrAvailable: bool = False
    extractionAttemptId: str = ""
    totalPages: int = 0
    extractedPages: List[int] = field(default_factory=list)
    failedPages: List[int] = field(default_factory=list)
    ocrTelemetry: Dict[str, Any] = field(default_factory=dict)
    metadata: Dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> Dict[str, Any]:
        return {
            "submissionId": self.submissionId,
            "documentId": self.documentId,
            "extractionAttemptId": self.extractionAttemptId,
            "documentStatus": self.documentStatus,
            "extractionStatus": self.extractionStatus,
            "failureCode": self.failureCode,
            "recoverable": self.recoverable,
            "archiveStats": dict(self.archiveStats),
            "formatType": self.formatType,
            "slides": [asdict(s) for s in self.slides],
            "fullText": self.fullText,
            "missingSections": self.missingSections,
            "processingWarnings": self.processingWarnings,
            "processingErrors": self.processingErrors,
            "extractionVersion": self.extractionVersion,
            "extractionMethod": self.extractionMethod,
            "nativeExtractionCompleted": self.nativeExtractionCompleted,
            "ocrActivated": self.ocrActivated,
            "ocrStatus": self.ocrStatus,
            "ocrProvider": self.ocrProvider,
            "ocrModel": self.ocrModel,
            "pagesRequiringOcr": list(self.pagesRequiringOcr),
            "pagesProcessedWithOcr": list(self.pagesProcessedWithOcr),
            "pagesFailedOcr": list(self.pagesFailedOcr),
            "totalPages": self.totalPages,
            "extractedPages": list(self.extractedPages),
            "failedPages": list(self.failedPages),
            "ocrTelemetry": dict(self.ocrTelemetry),
            "ocrTokenUsage": dict(self.ocrTokenUsage),
            "totalPagesOrSlides": self.totalPagesOrSlides,
            "successfullyProcessedPagesOrSlides": self.successfullyProcessedPagesOrSlides,
            "imageCount": self.imageCount,
            "textAvailable": self.textAvailable,
            "processingDurationMs": self.processingDurationMs,
            "extractionQualityScore": self.extractionQualityScore,
            "ocrAttempted": self.ocrAttempted,
            "ocrAvailable": self.ocrAvailable,
            "metadata": self.metadata,
        }


class DocumentIntelligenceAgent:
    """
    Structured Document Intelligence pipeline for Round 1 Idea Presentations.
    """

    def _run_ocr_if_available(self, pdf_bytes: bytes) -> Optional[List[StructuredSlide]]:
        pdftoppm_bin = shutil.which("pdftoppm")
        tesseract_bin = shutil.which("tesseract")
        if not pdftoppm_bin or not tesseract_bin:
            return None

        tmp_dir = tempfile.mkdtemp(prefix="hh_ocr_")
        try:
            pdf_path = os.path.join(tmp_dir, "deck.pdf")
            with open(pdf_path, "wb") as f:
                f.write(pdf_bytes)
            prefix = os.path.join(tmp_dir, "page")
            subprocess.run([pdftoppm_bin, "-png", "-r", "150", pdf_path, prefix], check=True, timeout=15)
            png_files = sorted(fn for fn in os.listdir(tmp_dir) if fn.startswith("page") and fn.endswith(".png"))
            ocr_slides: List[StructuredSlide] = []
            for idx, fn in enumerate(png_files[:25], start=1):
                res = subprocess.run(
                    [tesseract_bin, os.path.join(tmp_dir, fn), "stdout"],
                    capture_output=True,
                    text=True,
                    timeout=12,
                )
                txt = (res.stdout or "").strip()
                ocr_slides.append(StructuredSlide(
                    slideNumber=idx,
                    text=txt,
                    visualDescription="OCR extracted from scanned PDF page",
                    extractionConfidence=0.72 if txt else 0.15,
                ))
            return ocr_slides
        except Exception as e:
            logger.warning(f"OCR execution failed gracefully: {e}")
            return None
        finally:
            shutil.rmtree(tmp_dir, ignore_errors=True)

    def _inspect_pptx_visuals(self, pptx_bytes: bytes) -> Dict[int, Dict[str, Any]]:
        """Detect charts, diagrams, pictures, or tables per slide in PPTX."""
        visuals: Dict[int, Dict[str, Any]] = {}
        try:
            from pptx import Presentation
            from pptx.enum.shapes import MSO_SHAPE_TYPE

            prs = Presentation(io.BytesIO(pptx_bytes))
            for idx, slide in enumerate(prs.slides, start=1):
                counts = {"images": 0, "tables": 0, "charts": 0, "diagrams": 0}
                for shape in slide.shapes:
                    if shape.shape_type == MSO_SHAPE_TYPE.PICTURE:
                        counts["images"] += 1
                    elif shape.has_table:
                        counts["tables"] += 1
                    elif shape.has_chart:
                        counts["charts"] += 1
                    elif shape.shape_type in (MSO_SHAPE_TYPE.GROUP, MSO_SHAPE_TYPE.AUTO_SHAPE):
                        counts["diagrams"] += 1
                parts = []
                if counts["images"]:
                    parts.append(f"{counts['images']} image(s)")
                if counts["charts"]:
                    parts.append(f"{counts['charts']} chart(s)")
                if counts["tables"]:
                    parts.append(f"{counts['tables']} table(s)")
                if counts["diagrams"] >= 2:
                    parts.append(f"diagram layout ({counts['diagrams']} shapes)")
                if parts:
                    visuals[idx] = {
                        "summary": "Contains " + ", ".join(parts),
                        "images": counts["images"],
                        "charts": counts["charts"],
                        "tables": counts["tables"],
                        "diagrams": counts["diagrams"],
                    }
        except Exception:
            pass
        return visuals

    def process(
        self,
        submission: Dict[str, Any],
        submission_id: str = "",
        submission_format: Optional[str] = None,
    ) -> DocumentIntelligenceResult:
        from app.services.idea_evaluation.ocr_service import managed_ocr_service

        t0 = time.monotonic()
        avail = managed_ocr_service.check_availability()
        sub_id = submission_id or str(submission.get("_id") or "")
        doc_id = str(submission.get("presentationFileName") or sub_id or "presentation")
        res = DocumentIntelligenceResult(
            submissionId=sub_id,
            documentId=doc_id,
            ocrAvailable=bool(avail["available"]),
        )

        ext: ExtractionResult = submission_extractor.extract(submission, submission_format=submission_format)
        res.formatType = ext.format_type
        res.extractionStatus = ext.extraction_status or ("completed" if ext.success else "failed")
        res.failureCode = ext.failure_code or (
            "encrypted_archive"
            if res.extractionStatus == "password_protected"
            else "unsupported_presentation"
            if res.extractionStatus == "unsupported"
            else "ocr_disabled"
            if res.extractionStatus in ("unsupported_ocr", "ocr_disabled", "ocr_unavailable")
            else res.extractionStatus
            if res.extractionStatus in ("ocr_timeout", "ocr_rate_limited", "ocr_failed")
            else "corrupted_archive"
            if res.extractionStatus in ("corrupted", "malformed")
            else ("extraction_failed" if not ext.success else "")
        )
        res.recoverable = (
            ext.recoverable
            if ext.recoverable is not None
            else (
                res.failureCode in ("ocr_timeout", "ocr_rate_limited", "ocr_failed", "ocr_disabled")
                if not ext.success
                else None
            )
        )
        res.archiveStats = dict(ext.archive_stats or {})
        res.extractionMethod = ext.extraction_method or ("python-pptx" if ext.format_type == "pptx" else ("pypdf" if ext.format_type == "pdf" else ext.format_type))
        res.imageCount = int(ext.image_count or 0)
        res.totalPagesOrSlides = int(ext.slide_count or 0)
        res.ocrActivated = bool(ext.ocr_activated)
        res.ocrAttempted = bool(ext.ocr_activated)
        res.ocrStatus = ext.ocr_status or "not_needed"
        res.ocrProvider = ext.ocr_provider or ""
        res.ocrModel = ext.ocr_model or ""
        res.pagesRequiringOcr = list(ext.pages_requiring_ocr or [])
        res.pagesProcessedWithOcr = list(ext.pages_processed_with_ocr or [])
        res.pagesFailedOcr = list(ext.pages_failed_ocr or [])
        res.ocrTokenUsage = dict(ext.ocr_tokens or {})
        raw_attempts = list(getattr(ext, "ocr_attempts", []) or [])
        attempt_id = str(getattr(ext, "ocr_attempt_id", "") or "") or f"ext_{res.documentId}"
        res.extractionAttemptId = attempt_id
        if raw_attempts or attempt_id:
            res.ocrTelemetry = {
                "ocrAttemptId": str(getattr(ext, "ocr_attempt_id", "") or ""),
                "attemptCount": len(raw_attempts),
                "outcomes": [a.get("outcome") for a in raw_attempts if isinstance(a, dict)],
                "attempts": raw_attempts[:20],
            }
        res.nativeExtractionCompleted = bool(
            ext.success and (
                not ext.ocr_activated
                or any(p.source_type in ("slide_title", "slide_body", "table_cell", "speaker_notes") for p in ext.passages)
            )
        )
        res.processingWarnings.extend(ext.extraction_warnings)
        res.processingErrors.extend(ext.extraction_errors)

        if not ext.success or ext.format_type in ("rejected", "unsupported"):
            res.documentStatus = "failed"
            res.extractionQualityScore = 0.0
            res.textAvailable = False
            res.totalPages = int(ext.slide_count or 0)
            res.extractedPages = []
            res.failedPages = list(res.pagesFailedOcr or res.pagesRequiringOcr or [])
            res.successfullyProcessedPagesOrSlides = 0
            res.processingDurationMs = int((time.monotonic() - t0) * 1000)
            res.missingSections = list(getattr(ext, "missing_sections", []) or [])
            res.metadata = {
                "documentId": doc_id,
                "extractionAttemptId": res.extractionAttemptId,
                "slideCount": int(ext.slide_count or 0),
                "charCount": 0,
                "imageCount": res.imageCount,
                "extractionMethod": res.extractionMethod,
                "nativeExtractionCompleted": False,
                "ocrAvailable": res.ocrAvailable,
                "ocrAttempted": res.ocrAttempted,
                "ocrActivated": res.ocrActivated,
                "ocrStatus": res.ocrStatus,
                "ocrProvider": res.ocrProvider,
                "ocrModel": res.ocrModel,
                "pagesRequiringOcr": res.pagesRequiringOcr,
                "pagesProcessedWithOcr": res.pagesProcessedWithOcr,
                "pagesFailedOcr": res.pagesFailedOcr,
                "ocrTokenUsage": res.ocrTokenUsage,
                "ocrTelemetry": res.ocrTelemetry,
                "processingDurationMs": res.processingDurationMs,
                "projectTitle": submission.get("title") or ext.project_title or "",
                "contentHash": ext.content_hash,
                "missingTopicCount": len(res.missingSections),
                "extractionStatus": res.extractionStatus,
            }
            return res

        if res.extractionStatus == "password_protected" and res.formatType == "pdf" and not [
            p for p in ext.passages if p.slide_number
        ]:
            res.documentStatus = "failed"
            res.extractionQualityScore = 0.0
            res.missingSections = []
            res.processingErrors.extend(
                [w for w in res.processingWarnings if "encrypted" in w.lower() or "password" in w.lower()]
                or ["Uploaded PDF is password-protected or encrypted and could not be extracted."]
            )
            res.metadata = {
                "slideCount": 0,
                "charCount": 0,
                "projectTitle": submission.get("title") or ext.project_title or "",
                "contentHash": ext.content_hash,
                "missingTopicCount": 0,
                "extractionStatus": "password_protected",
            }
            return res

        # Reuse slide visual metadata collected during the single PPTX pass (avoids double decode & double parse)
        visual_map = ext.slide_visuals or {}

        # Group passages cleanly by slide/page number preserving ordering, headings, tables, and OCR metadata
        slide_buckets: Dict[int, Dict[str, Any]] = {}
        general_passages: List[str] = []

        for p in ext.passages:
            if p.slide_number:
                b = slide_buckets.setdefault(
                    p.slide_number,
                    {"headings": [], "text": [], "tables": [], "notes": [], "diagrams": [], "has_ocr": False, "has_native": False},
                )
                if p.source_type == "speaker_notes":
                    b["notes"].append(p.text)
                    b["has_native"] = True
                elif p.source_type == "slide_title":
                    b["headings"].append(p.text)
                    b["text"].append(p.text)
                    if "(OCR" in (p.location_label or ""):
                        b["has_ocr"] = True
                    else:
                        b["has_native"] = True
                elif p.source_type == "table_cell":
                    row_cells = [c.strip() for c in p.text.split("|") if c.strip()]
                    if row_cells:
                        b["tables"].append(row_cells)
                    b["text"].append(p.text)
                    if "(OCR" in (p.location_label or ""):
                        b["has_ocr"] = True
                    else:
                        b["has_native"] = True
                elif p.source_type == "diagram_description":
                    b["diagrams"].append(p.text.replace("[Diagram / Visual]:", "").strip())
                    b["text"].append(p.text)
                    b["has_ocr"] = True
                elif p.source_type == "ocr_text":
                    b["text"].append(p.text)
                    b["has_ocr"] = True
                else:
                    b["text"].append(p.text)
                    b["has_native"] = True
            else:
                general_passages.append(p.text)

        ocr_page_meta = getattr(ext, "ocr_page_results", None) or {}
        if slide_buckets:
            for s_num in sorted(slide_buckets.keys()):
                sb = slide_buckets[s_num]
                txt = "\n".join(sb["text"]).strip()
                notes = "\n".join(sb["notes"]).strip()
                vis_info = visual_map.get(s_num) or {}
                vis = vis_info.get("summary", "") if isinstance(vis_info, dict) else str(vis_info)
                p_ocr = ocr_page_meta.get(s_num) or {}
                ocr_diagrams = list(p_ocr.get("diagramDescriptions") or sb["diagrams"])
                if not vis and ocr_diagrams:
                    vis = "; ".join(ocr_diagrams[:2])
                ocr_conf = p_ocr.get("ocrConfidence")
                ocr_used = bool(sb["has_ocr"] or (s_num in res.pagesProcessedWithOcr))
                ocr_req = bool(s_num in res.pagesRequiringOcr)
                ocr_stat = str(p_ocr.get("status") or ("completed" if ocr_used else "not_needed"))
                method = str(
                    p_ocr.get("extractionMethod")
                    or ("native+gemini_vision_ocr" if (sb["has_native"] and ocr_used) else ("gemini_vision_ocr" if ocr_used else "native_text"))
                )
                if ocr_conf is not None:
                    conf = float(ocr_conf)
                elif ocr_used:
                    conf = 0.72 if len(txt) >= 35 else 0.45 if txt else 0.15
                else:
                    conf = 0.92 if len(txt) >= 35 else 0.7 if (txt or vis) else 0.25

                res.slides.append(StructuredSlide(
                    slideNumber=s_num,
                    text=txt,
                    visualDescription=vis,
                    speakerNotes=notes,
                    extractionConfidence=conf,
                    hasDiagrams=bool(vis or ocr_diagrams),
                    headings=sb["headings"],
                    tables=sb["tables"],
                    imageCount=int(vis_info.get("images", 0)) if isinstance(vis_info, dict) else 0,
                    chartCount=int(vis_info.get("charts", 0)) if isinstance(vis_info, dict) else 0,
                    extractionMethod=method,
                    ocrRequired=ocr_req,
                    ocrUsed=ocr_used,
                    ocrConfidence=ocr_conf,
                    ocrStatus=ocr_stat,
                    diagramDescriptions=ocr_diagrams,
                    languageDetected=p_ocr.get("languageDetected"),
                    warnings=list(p_ocr.get("warnings") or []),
                ))
        elif res.formatType == "pdf" and len(ext.full_text.strip()) < 30:
            # Optional legacy hook for environments invoking _run_ocr_if_available directly
            ocr_slides = None
            if shutil.which("pdftoppm") and shutil.which("tesseract"):
                pdf_bytes = submission_extractor._decode_bytes(submission, "pdf_bytes", "pdf_bytes_b64")
                if pdf_bytes:
                    try:
                        ocr_slides = self._run_ocr_if_available(pdf_bytes)
                        res.ocrAttempted = True
                        res.ocrActivated = True
                    finally:
                        del pdf_bytes
            if ocr_slides:
                res.slides = ocr_slides
                ext.full_text = "\n\n".join(
                    f"[Page {s.slideNumber}]\n{s.text}" for s in ocr_slides if s.text
                )
            else:
                res.slides = [StructuredSlide(
                    slideNumber=1,
                    text=ext.full_text.strip(),
                    visualDescription="Scanned PDF or minimal selectable text; original PDF preserved for human review.",
                    extractionConfidence=0.25,
                    extractionMethod="native_text",
                    ocrRequired=True,
                )]
        elif ext.full_text.strip():
            # Split text or pre-extracted [Slide N]/[Page N] markers into ordered slides
            cleaned_full = ext.full_text.strip()
            has_slide_markers = bool(re.search(r"\[(?:Slide|Page)\s+\d+\]", cleaned_full))
            slide_chunks = re.split(r"(?=\[(?:Slide|Page)\s+\d+\])", cleaned_full)
            idx_counter = 0
            for ch in slide_chunks:
                ch_clean = ch.strip()
                if not ch_clean:
                    continue
                m = re.match(r"^\[(?:Slide|Page)\s+(\d+[^\]]*)\]\s*", ch_clean)
                if has_slide_markers and not m:
                    general_passages.append(ch_clean)
                    continue
                idx_counter += 1
                slide_no = int(re.match(r"\d+", m.group(1)).group(0)) if m else idx_counter
                body = ch_clean[m.end():].strip() if m else ch_clean
                if has_slide_markers:
                    body = re.split(r"\n\n(?:Proposed Solution:|Description:)\s*\n?", body, maxsplit=1)[0].strip()
                vis_info = visual_map.get(slide_no) or {}
                vis = vis_info.get("summary", "") if isinstance(vis_info, dict) else str(vis_info)
                first_line = body.splitlines()[0].strip() if body.splitlines() else ""
                res.slides.append(StructuredSlide(
                    slideNumber=slide_no,
                    text=body,
                    visualDescription=vis,
                    extractionConfidence=0.88 if len(body) >= 30 else 0.55,
                    hasDiagrams=bool(vis),
                    headings=[first_line] if first_line and len(first_line.split()) <= 12 else [],
                    imageCount=int(vis_info.get("images", 0)) if isinstance(vis_info, dict) else 0,
                    chartCount=int(vis_info.get("charts", 0)) if isinstance(vis_info, dict) else 0,
                ))

        if general_passages and not res.slides:
            res.slides.append(StructuredSlide(
                slideNumber=1,
                text="\n\n".join(general_passages),
                extractionConfidence=0.82,
            ))

        combined_text = ext.full_text.strip()
        if not combined_text and res.slides:
            combined_text = "\n\n".join(
                f"[Slide {s.slideNumber}]\n{s.text}" for s in res.slides if s.text
            )
        res.fullText = combined_text

        # Document extraction quality & status
        if (ext.extraction_errors and not slide_buckets) or not combined_text:
            res.documentStatus = "failed"
            if res.extractionStatus == "completed":
                res.extractionStatus = "unsupported_ocr" if (res.imageCount > 0 and not res.ocrAvailable) else ("empty" if not combined_text else "failed")
            res.extractionQualityScore = 0.0
            res.textAvailable = False
            res.successfullyProcessedPagesOrSlides = 0
            res.processingDurationMs = int((time.monotonic() - t0) * 1000)
            res.missingSections = []
            res.metadata = {
                "slideCount": len(res.slides),
                "charCount": len(combined_text),
                "imageCount": res.imageCount,
                "extractionMethod": res.extractionMethod,
                "ocrAvailable": res.ocrAvailable,
                "ocrAttempted": res.ocrAttempted,
                "processingDurationMs": res.processingDurationMs,
                "projectTitle": submission.get("title") or ext.project_title or "",
                "contentHash": ext.content_hash,
                "missingTopicCount": 0,
                "extractionStatus": res.extractionStatus,
            }
            return res

        # Compute document status, extracted/failed page sets, and quality BEFORE semantic requirement checks
        if len(combined_text) < 50 or ext.extraction_status == "partial" or bool(res.pagesFailedOcr) or res.ocrStatus in ("ocr_partial", "ocr_timeout", "ocr_rate_limited", "ocr_failed") or ext.extraction_warnings:
            res.documentStatus = "partial"
            if ext.extraction_status == "completed" and (bool(res.pagesFailedOcr) or res.ocrStatus in ("ocr_partial", "ocr_timeout", "ocr_rate_limited", "ocr_failed")):
                res.extractionStatus = "partial"
            res.extractionQualityScore = round(
                sum(s.extractionConfidence for s in res.slides) / max(1, len(res.slides)),
                3,
            ) if res.slides else 0.3
        else:
            res.documentStatus = "processed"
            res.extractionQualityScore = round(
                sum(s.extractionConfidence for s in res.slides) / max(1, len(res.slides)),
                3,
            ) if res.slides else 0.85

        reported_slide_count = len(res.slides)
        if isinstance(ext.slide_count, int) and ext.slide_count > reported_slide_count and not (
            res.formatType == "pdf" and len(ext.full_text.strip()) < 30
        ):
            reported_slide_count = ext.slide_count
        res.textAvailable = bool(combined_text.strip())
        res.totalPages = reported_slide_count
        res.extractedPages = sorted({s.slideNumber for s in res.slides if bool((s.text or "").strip())})
        failed_page_set = set(res.pagesFailedOcr or [])
        for s in res.slides:
            if not (s.text or "").strip() and s.ocrStatus in ("timeout", "rate_limited", "failed", "ocr_failed", "ocr_timeout"):
                failed_page_set.add(s.slideNumber)
        res.failedPages = sorted(failed_page_set)
        res.totalPagesOrSlides = reported_slide_count
        res.successfullyProcessedPagesOrSlides = len(res.extractedPages)

        # Semantically verify which presentation topics are found, low-confidence, unverified due to partial OCR, or genuinely missing
        from app.services.idea_evaluation.requirement_analyzer import requirement_semantic_analyzer

        sem = requirement_semantic_analyzer.analyze(
            slides=res.slides,
            full_text=combined_text,
            problem_statement=None,
            document_status=res.documentStatus,
            failed_pages=res.failedPages,
            extracted_pages=res.extractedPages,
        )
        for req_item in sem["presentationCompleteness"]["requirements"]:
            if req_item["presenceStatus"] == "Missing" or req_item["completeness"] == "insufficient":
                res.missingSections.append(req_item["label"])

        for ms in getattr(ext, "missing_sections", []) or []:
            if ms and ms not in res.missingSections:
                res.missingSections.append(ms)
        res.processingDurationMs = int((time.monotonic() - t0) * 1000)
        res.metadata = {
            "documentId": doc_id,
            "extractionAttemptId": res.extractionAttemptId,
            "slideCount": reported_slide_count,
            "charCount": len(combined_text),
            "imageCount": res.imageCount,
            "extractionMethod": "tesseract_ocr" if (res.ocrAttempted and not res.ocrProvider) else res.extractionMethod,
            "nativeExtractionCompleted": res.nativeExtractionCompleted,
            "ocrAvailable": res.ocrAvailable,
            "ocrAttempted": res.ocrAttempted,
            "ocrActivated": res.ocrActivated,
            "ocrStatus": res.ocrStatus,
            "ocrProvider": res.ocrProvider,
            "ocrModel": res.ocrModel,
            "pagesRequiringOcr": res.pagesRequiringOcr,
            "pagesProcessedWithOcr": res.pagesProcessedWithOcr,
            "pagesFailedOcr": res.pagesFailedOcr,
            "extractedPages": res.extractedPages,
            "failedPages": res.failedPages,
            "ocrTokenUsage": res.ocrTokenUsage,
            "ocrTelemetry": res.ocrTelemetry,
            "processingDurationMs": res.processingDurationMs,
            "projectTitle": submission.get("title") or ext.project_title or "",
            "contentHash": ext.content_hash,
            "missingTopicCount": len(res.missingSections),
            "extractionStatus": res.extractionStatus,
            "extractorEngine": "tesseract_ocr" if (res.ocrProvider == "tesseract" or (res.ocrAttempted and not res.ocrProvider)) else ("gemini_vision_ocr" if res.ocrActivated else ("pypdf" if (res.formatType == "pdf" and ext.success) else ("python-pptx" if res.formatType == "pptx" else ""))),
        }
        return res


document_intelligence_agent = DocumentIntelligenceAgent()
