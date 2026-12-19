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


@dataclass
class DocumentIntelligenceResult:
    submissionId: str = ""
    documentStatus: str = "processed"  # "processed" | "partial" | "failed"
    extractionStatus: str = "completed"  # "completed" | "partial" | "empty" | "corrupted" | "malformed" | "password_protected" | "unsupported" | "dependency_missing" | "failed"
    formatType: str = ""
    slides: List[StructuredSlide] = field(default_factory=list)
    fullText: str = ""
    missingSections: List[str] = field(default_factory=list)
    processingWarnings: List[str] = field(default_factory=list)
    processingErrors: List[str] = field(default_factory=list)
    extractionVersion: str = DOC_EXTRACTION_VERSION
    extractionQualityScore: float = 0.0
    ocrAttempted: bool = False
    ocrAvailable: bool = False
    metadata: Dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> Dict[str, Any]:
        return {
            "submissionId": self.submissionId,
            "documentStatus": self.documentStatus,
            "extractionStatus": self.extractionStatus,
            "formatType": self.formatType,
            "slides": [asdict(s) for s in self.slides],
            "fullText": self.fullText,
            "missingSections": self.missingSections,
            "processingWarnings": self.processingWarnings,
            "processingErrors": self.processingErrors,
            "extractionVersion": self.extractionVersion,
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
        res = DocumentIntelligenceResult(
            submissionId=submission_id or str(submission.get("_id") or ""),
            ocrAvailable=bool(shutil.which("pdftoppm") and shutil.which("tesseract")),
        )

        ext: ExtractionResult = submission_extractor.extract(submission, submission_format=submission_format)
        res.formatType = ext.format_type
        res.extractionStatus = ext.extraction_status or ("completed" if ext.success else "failed")
        res.processingWarnings.extend(ext.extraction_warnings)
        res.processingErrors.extend(ext.extraction_errors)

        if not ext.success or ext.format_type in ("rejected", "unsupported"):
            res.documentStatus = "failed"
            res.extractionQualityScore = 0.0
            res.missingSections = []
            res.metadata = {
                "slideCount": int(ext.slide_count or 0),
                "charCount": 0,
                "projectTitle": submission.get("title") or ext.project_title or "",
                "contentHash": ext.content_hash,
                "missingTopicCount": 0,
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

        # Group passages cleanly by slide/page number preserving ordering and headings/tables
        slide_buckets: Dict[int, Dict[str, Any]] = {}
        general_passages: List[str] = []

        for p in ext.passages:
            if p.slide_number:
                b = slide_buckets.setdefault(
                    p.slide_number,
                    {"headings": [], "text": [], "tables": [], "notes": []},
                )
                if p.source_type == "speaker_notes":
                    b["notes"].append(p.text)
                elif p.source_type == "slide_title":
                    b["headings"].append(p.text)
                    b["text"].append(p.text)
                elif p.source_type == "table_cell":
                    row_cells = [c.strip() for c in p.text.split("|") if c.strip()]
                    if row_cells:
                        b["tables"].append(row_cells)
                    b["text"].append(p.text)
                else:
                    b["text"].append(p.text)
            else:
                general_passages.append(p.text)

        if slide_buckets:
            for s_num in sorted(slide_buckets.keys()):
                txt = "\n".join(slide_buckets[s_num]["text"]).strip()
                notes = "\n".join(slide_buckets[s_num]["notes"]).strip()
                vis_info = visual_map.get(s_num) or {}
                vis = vis_info.get("summary", "") if isinstance(vis_info, dict) else str(vis_info)
                conf = 0.92 if len(txt) >= 35 else 0.7 if (txt or vis) else 0.25
                res.slides.append(StructuredSlide(
                    slideNumber=s_num,
                    text=txt,
                    visualDescription=vis,
                    speakerNotes=notes,
                    extractionConfidence=conf,
                    hasDiagrams=bool(vis),
                    headings=slide_buckets[s_num]["headings"],
                    tables=slide_buckets[s_num]["tables"],
                    imageCount=int(vis_info.get("images", 0)) if isinstance(vis_info, dict) else 0,
                    chartCount=int(vis_info.get("charts", 0)) if isinstance(vis_info, dict) else 0,
                ))
        elif res.formatType == "pdf" and len(ext.full_text.strip()) < 30:
            # Decode PDF bytes lazily only when OCR is actually available and text extraction yielded < 30 chars
            ocr_slides = None
            if res.ocrAvailable:
                pdf_bytes = submission_extractor._decode_bytes(submission, "pdf_bytes", "pdf_bytes_b64")
                if pdf_bytes:
                    try:
                        ocr_slides = self._run_ocr_if_available(pdf_bytes)
                        res.ocrAttempted = True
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
                res.extractionStatus = "empty" if not combined_text else "failed"
            res.extractionQualityScore = 0.0
            res.missingSections = []
            res.metadata = {
                "slideCount": len(res.slides),
                "charCount": len(combined_text),
                "projectTitle": submission.get("title") or ext.project_title or "",
                "contentHash": ext.content_hash,
                "missingTopicCount": 0,
                "extractionStatus": res.extractionStatus,
            }
            return res

        # Semantically verify which of the 7 required presentation topics are genuinely missing/incomplete
        from app.services.idea_evaluation.requirement_analyzer import requirement_semantic_analyzer

        sem = requirement_semantic_analyzer.analyze(
            slides=res.slides,
            full_text=combined_text,
            problem_statement=None,
            document_status="processed",
        )
        for req_item in sem["presentationCompleteness"]["requirements"]:
            if req_item["presenceStatus"] in ("Missing", "Partially Found") or req_item["completeness"] == "insufficient":
                if req_item["presenceStatus"] == "Missing" or req_item["completeness"] == "insufficient":
                    res.missingSections.append(req_item["label"])

        if len(combined_text) < 50 or ext.extraction_warnings:
            res.documentStatus = "partial"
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
        res.metadata = {
            "slideCount": reported_slide_count,
            "charCount": len(combined_text),
            "projectTitle": submission.get("title") or ext.project_title or "",
            "contentHash": ext.content_hash,
            "missingTopicCount": len(res.missingSections),
            "extractionStatus": res.extractionStatus,
            "extractorEngine": "pypdf" if (res.formatType == "pdf" and ext.success) else ("python-pptx" if res.formatType == "pptx" else ""),
        }
        return res


document_intelligence_agent = DocumentIntelligenceAgent()
