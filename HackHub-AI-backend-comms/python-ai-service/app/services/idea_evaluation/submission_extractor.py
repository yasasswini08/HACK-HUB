"""
HackHub AI — Submission Extractor for Idea Evaluation
Extracts structured text from PPT presentations and text pitches.

Accepted formats:
  - PowerPoint (.pptx) — extracts slide titles, body text, speaker notes, tables
  - Text pitch — processes description/readme text with passage segmentation

Rejected formats:
  - PDF — explicitly rejected per Idea Submission workflow rules

Extraction failures are recorded explicitly and distinguished from
genuinely missing content.
"""
import io
import re
import logging
import hashlib
from typing import Dict, List, Any, Optional, Tuple
from dataclasses import dataclass, field

logger = logging.getLogger(__name__)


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
    extraction_errors: List[str] = field(default_factory=list)
    extraction_warnings: List[str] = field(default_factory=list)
    # Content hash for reproducibility
    content_hash: str = ""

    def get_passages_by_type(self, source_type: str) -> List[ExtractedPassage]:
        return [p for p in self.passages if p.source_type == source_type]


class SubmissionExtractor:
    """
    Extracts structured text from student idea submissions.
    Supports PPT (.pptx) and text pitches.
    Explicitly rejects PDF submissions for Idea Submission workflow.
    """

    # Maximum content limits to prevent abuse
    MAX_SLIDES = 50
    MAX_TEXT_LENGTH = 50000  # chars

    def extract(
        self,
        submission: Dict[str, Any],
        submission_format: Optional[str] = None,
    ) -> ExtractionResult:
        """
        Main extraction entry point.
        Examines submission content and extracts structured passages.

        Args:
            submission: Dict with keys like title, description, presentationLink,
                        pptx_bytes (raw PPT content), attachments, etc.
            submission_format: Optional hint: "pptx", "text", or "pdf"
        """
        result = ExtractionResult()

        # Detect format
        fmt = self._detect_format(submission, submission_format)

        if fmt == "pdf":
            result.success = False
            result.format_type = "rejected"
            result.extraction_errors.append(
                "PDF format is not accepted for Idea Submission evaluation. "
                "Please submit a PowerPoint presentation (.pptx) or a text-based pitch."
            )
            return result

        if fmt == "pptx":
            result = self._extract_pptx(submission, result)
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
        """Detect submission format from hint, file extension, or content."""
        if hint:
            hint_lower = hint.lower().strip()
            if hint_lower in ("pptx", "ppt", "powerpoint"):
                return "pptx"
            if hint_lower == "pdf":
                return "pdf"
            if hint_lower in ("text", "pitch", "text_pitch"):
                return "text"

        # Check attachments for file extensions
        attachments = submission.get("attachments", [])
        for att in attachments:
            name = (att.get("name", "") or att.get("url", "")).lower()
            if name.endswith(".pptx") or name.endswith(".ppt"):
                return "pptx"
            if name.endswith(".pdf"):
                return "pdf"

        # Check presentationLink
        plink = (submission.get("presentationLink", "") or "").lower()
        if plink.endswith(".pptx") or plink.endswith(".ppt"):
            return "pptx"
        if plink.endswith(".pdf"):
            return "pdf"

        # Check for raw PPT bytes
        if submission.get("pptx_bytes"):
            return "pptx"

        # Default: text pitch
        return "text"

    def _extract_pptx(
        self, submission: Dict[str, Any], result: ExtractionResult
    ) -> ExtractionResult:
        """Extract text content from a PowerPoint file."""
        result.format_type = "pptx"
        pptx_bytes = submission.get("pptx_bytes")

        if not pptx_bytes:
            # No raw bytes available — fall back to text pitch with warning
            result.extraction_warnings.append(
                "PPT file bytes not available for direct extraction. "
                "Using presentation link and text description instead."
            )
            return self._extract_text_pitch(submission, result)

        try:
            from pptx import Presentation
            from pptx.util import Inches
        except ImportError:
            result.extraction_errors.append(
                "python-pptx library not installed. Cannot extract PPT content."
            )
            result.success = False
            return result

        try:
            prs = Presentation(io.BytesIO(pptx_bytes))
            slide_num = 0
            all_text_parts = []

            for slide in prs.slides:
                slide_num += 1
                if slide_num > self.MAX_SLIDES:
                    result.extraction_warnings.append(
                        f"Presentation exceeds {self.MAX_SLIDES} slides. "
                        f"Only the first {self.MAX_SLIDES} slides were processed."
                    )
                    break

                slide_texts = []

                # Extract shapes (text boxes, titles, content placeholders)
                for shape in slide.shapes:
                    if shape.has_text_frame:
                        for paragraph in shape.text_frame.paragraphs:
                            para_text = paragraph.text.strip()
                            if para_text:
                                # Determine if this is a title
                                is_title = hasattr(shape, "placeholder_format") and \
                                           shape.placeholder_format is not None and \
                                           shape.placeholder_format.idx in (0, 1)

                                source = "slide_title" if is_title else "slide_body"
                                result.passages.append(ExtractedPassage(
                                    text=para_text,
                                    source_type=source,
                                    slide_number=slide_num,
                                    location_label=f"Slide {slide_num}",
                                ))
                                slide_texts.append(para_text)

                    # Extract table content
                    if shape.has_table:
                        for row in shape.table.rows:
                            for cell in row.cells:
                                cell_text = cell.text.strip()
                                if cell_text:
                                    result.passages.append(ExtractedPassage(
                                        text=cell_text,
                                        source_type="table_cell",
                                        slide_number=slide_num,
                                        location_label=f"Slide {slide_num} (table)",
                                    ))
                                    slide_texts.append(cell_text)

                # Extract speaker notes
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

                if slide_texts:
                    all_text_parts.append(
                        f"[Slide {slide_num}]\n" + "\n".join(slide_texts)
                    )

            result.slide_count = slide_num
            result.full_text = "\n\n".join(all_text_parts)
            result.total_chars = len(result.full_text)

            if result.total_chars == 0:
                result.extraction_warnings.append(
                    "PPT file was parsed but no text content was found. "
                    "The presentation may contain only images or diagrams."
                )

        except Exception as e:
            logger.error(f"PPT extraction error: {e}")
            result.extraction_errors.append(f"PPT extraction failed: {str(e)}")
            result.success = False
            # Fall back to text pitch
            return self._extract_text_pitch(submission, result)

        # Also include description and title if not already captured
        self._add_supplementary_text(submission, result)
        return result

    def _extract_text_pitch(
        self, submission: Dict[str, Any], result: ExtractionResult
    ) -> ExtractionResult:
        """Extract and structure a text-based idea pitch."""
        if not result.format_type:
            result.format_type = "text_pitch"

        title = submission.get("title", "")
        description = submission.get("description", "")
        readme = submission.get("readmeContent", "")

        all_parts = []

        if title:
            result.passages.append(ExtractedPassage(
                text=title,
                source_type="text_pitch",
                location_label="Title",
            ))
            all_parts.append(f"Title: {title}")

        # Segment description into logical passages
        if description:
            desc_passages = self._segment_text(description, "description")
            result.passages.extend(desc_passages)
            all_parts.append(f"Description:\n{description}")

        if readme and readme != description:
            readme_passages = self._segment_text(readme, "readme")
            result.passages.extend(readme_passages)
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

        result.full_text = "\n\n".join(all_parts)[:self.MAX_TEXT_LENGTH]
        result.total_chars = len(result.full_text)

        if result.total_chars == 0:
            result.extraction_warnings.append(
                "No text content found in submission. "
                "Evaluation will be limited."
            )
        elif result.total_chars < 100:
            result.extraction_warnings.append(
                f"Submission text is brief ({result.total_chars} characters). "
                "Evaluation may have limited evidence."
            )

        return result

    def _segment_text(
        self, text: str, source_label: str
    ) -> List[ExtractedPassage]:
        """Segment text into logical passages using paragraph and section detection."""
        passages = []
        # Split on double newlines (paragraphs) or markdown-style headers
        sections = re.split(r'\n\s*\n|\n(?=#{1,3}\s)', text)

        for i, section in enumerate(sections):
            section = section.strip()
            if not section or len(section) < 10:
                continue

            # Detect section headers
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
        """Add title and description as supplementary context if not already in PPT."""
        title = submission.get("title", "")
        desc = submission.get("description", "")

        existing_text = result.full_text.lower()

        if title and title.lower() not in existing_text:
            result.passages.append(ExtractedPassage(
                text=title,
                source_type="text_pitch",
                location_label="Submission Title",
            ))
            result.full_text = f"Title: {title}\n\n{result.full_text}"

        if desc and len(desc) > 20 and desc[:50].lower() not in existing_text:
            result.passages.append(ExtractedPassage(
                text=desc[:2000],
                source_type="text_pitch",
                location_label="Submission Description",
            ))
            result.full_text += f"\n\nDescription: {desc[:2000]}"

        result.total_chars = len(result.full_text)


submission_extractor = SubmissionExtractor()
