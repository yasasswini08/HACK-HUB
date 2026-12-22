import type { EvaluationCenterRow } from "@/api/evaluationCenter";

export const EXTRACTION_FAILURE_CODE_LABELS: Record<string, string> = {
  archive_entry_limit_exceeded: "Entry limit exceeded",
  archive_decompressed_size_exceeded: "Decompressed size exceeded",
  archive_entry_size_exceeded: "Entry size limit exceeded",
  archive_compression_ratio_exceeded: "Compression ratio exceeded",
  archive_path_traversal: "Unsafe archive path",
  corrupted_archive: "Corrupted archive",
  encrypted_archive: "Encrypted archive",
  unsupported_presentation: "Unsupported format",
  ocr_disabled: "OCR unavailable",
  ocr_timeout: "OCR timeout",
  ocr_rate_limited: "OCR quota exceeded",
  ocr_failed: "OCR failed",
  extraction_failed: "Extraction failed",
  storage_error: "storage error",
};

export interface Round1ExtractionDisplayState {
  isPartialExtraction: boolean;
  isFullFailure: boolean;
  isStorageError: boolean;
  tone: "success" | "warning" | "danger";
  badgeLabel: string;
  modalStatusText: string;
  ocrBadgeTone: "info" | "warning" | "danger";
  ocrBadgeLabel: string;
  extractedCount: number;
  totalSlides: number;
  failedPages: number[];
  partialOcrNotice: string;
}

export function resolveRound1ExtractionDisplay(
  row: Pick<
    EvaluationCenterRow,
    | "evaluationStatus"
    | "evaluationCompleteness"
    | "documentStatus"
    | "ocrStatus"
    | "failureCode"
    | "failedCriterion"
    | "ocrActivated"
    | "extractionSlideCount"
    | "extractedPagesCount"
    | "pagesFailedOcr"
    | "documentIntelligence"
  >
): Round1ExtractionDisplayState {
  const evalSt = String(row.evaluationStatus || "").toLowerCase();
  const docSt = String(row.documentStatus || "").toLowerCase();
  const ocrSt = String(row.ocrStatus || "").toLowerCase();
  const fCode = String(row.failureCode || "").toLowerCase();
  const completeness = String(row.evaluationCompleteness || "").toLowerCase();
  const isStorageError = row.failedCriterion === "storage_retrieval" || fCode === "storage_error";

  const failedPages =
    Array.isArray(row.pagesFailedOcr) && row.pagesFailedOcr.length > 0
      ? row.pagesFailedOcr
      : Array.isArray(row.documentIntelligence?.failedPages)
      ? row.documentIntelligence.failedPages
      : [];
  const totalSlides = Number(row.extractionSlideCount || row.documentIntelligence?.totalPages || 0);
  const extractedCount =
    row.extractedPagesCount !== undefined && row.extractedPagesCount !== null
      ? Number(row.extractedPagesCount)
      : Array.isArray(row.documentIntelligence?.extractedPages)
      ? row.documentIntelligence.extractedPages.length
      : totalSlides;

  // Scored partial extractions (e.g., native slide text succeeded while some image slides timed out in OCR)
  // must stay distinguishable from total extraction failures so criteria are never shown as 7/7 Not Assessed.
  const isPartialExtraction =
    !isStorageError &&
    evalSt !== "failed" &&
    docSt !== "failed" &&
    docSt !== "unsupported_ocr" &&
    (evalSt === "partial" || completeness === "partial_extraction" || docSt === "partial");

  const isFullFailure =
    !isPartialExtraction &&
    (isStorageError ||
      Boolean(fCode && fCode !== "ocr_partial") ||
      evalSt === "failed" ||
      docSt === "failed" ||
      docSt === "unsupported_ocr" ||
      ["ocr_timeout", "ocr_rate_limited", "ocr_failed", "ocr_disabled", "unsupported_language"].includes(ocrSt));

  const ocrCauseHint =
    ocrSt === "ocr_timeout"
      ? "OCR timeout"
      : ocrSt === "ocr_rate_limited"
      ? "OCR quota exceeded"
      : ocrSt === "ocr_failed" || ocrSt === "unsupported_language"
      ? "OCR incomplete"
      : ocrSt === "ocr_disabled"
      ? "OCR unavailable"
      : ocrSt === "ocr_partial"
      ? "OCR partial"
      : "";

  let tone: "success" | "warning" | "danger" = "warning";
  let badgeLabel = row.documentStatus || "pending";
  let modalStatusText = row.documentStatus || "pending";
  let ocrBadgeTone: "info" | "warning" | "danger" = "warning";
  let ocrBadgeLabel = "OCR Partial";
  let partialOcrNotice = "";

  if (isFullFailure) {
    tone = "danger";
    badgeLabel = isStorageError
      ? "storage error"
      : fCode && EXTRACTION_FAILURE_CODE_LABELS[fCode]
      ? EXTRACTION_FAILURE_CODE_LABELS[fCode]
      : ocrSt === "ocr_timeout"
      ? "OCR timeout"
      : ocrSt === "ocr_rate_limited"
      ? "OCR quota exceeded"
      : ocrSt === "ocr_failed" || ocrSt === "unsupported_language"
      ? "OCR failed"
      : docSt === "unsupported_ocr" || ocrSt === "ocr_disabled"
      ? "OCR unavailable"
      : docSt || "failed";

    modalStatusText = isStorageError
      ? "Storage error"
      : ocrSt === "ocr_timeout"
      ? "OCR failed (timeout)"
      : ocrSt === "ocr_rate_limited"
      ? "OCR failed (rate-limited / quota)"
      : ocrSt === "ocr_failed" || ocrSt === "unsupported_language"
      ? "OCR failed"
      : docSt === "unsupported_ocr" || ocrSt === "ocr_disabled"
      ? "OCR unavailable (scanned/image deck)"
      : fCode && EXTRACTION_FAILURE_CODE_LABELS[fCode]
      ? EXTRACTION_FAILURE_CODE_LABELS[fCode]
      : "Extraction failed";

    ocrBadgeTone = "danger";
    ocrBadgeLabel =
      ocrSt === "ocr_timeout"
        ? "OCR Timeout"
        : ocrSt === "ocr_rate_limited"
        ? "OCR Quota Exceeded"
        : ocrSt === "ocr_disabled" || docSt === "unsupported_ocr"
        ? "OCR Unavailable"
        : "OCR Failed";
  } else if (isPartialExtraction) {
    tone = "warning";
    badgeLabel = ocrCauseHint ? `Partial Extraction · ${ocrCauseHint}` : "Partial Extraction";
    modalStatusText = ocrCauseHint ? `Partial Extraction (${ocrCauseHint})` : "Partial Extraction";
    ocrBadgeTone = "warning";
    ocrBadgeLabel =
      ocrSt === "ocr_timeout"
        ? "Partial OCR (Timeout on Failed Slides)"
        : ocrSt === "ocr_rate_limited"
        ? "Partial OCR (Quota Limit)"
        : ocrSt === "ocr_partial"
        ? "OCR partially completed"
        : "Partial OCR";
    if (failedPages.length > 0) {
      partialOcrNotice = `Incomplete OCR on slide/page(s): ${failedPages.join(", ")}`;
    } else if (ocrCauseHint) {
      partialOcrNotice = `Per-slide OCR limitation (${ocrCauseHint}); verified slides scored`;
    }
  } else {
    tone = docSt === "completed" || docSt === "processed" ? "success" : "warning";
    badgeLabel =
      row.ocrActivated && ocrSt === "ocr_completed"
        ? "OCR completed"
        : docSt === "completed" || docSt === "processed"
        ? "Native extraction completed"
        : row.documentStatus || "pending";
    modalStatusText = badgeLabel;
    ocrBadgeTone = ocrSt === "ocr_completed" ? "info" : "warning";
    ocrBadgeLabel = ocrSt === "ocr_completed" ? "OCR Completed" : "OCR Processed";
  }

  return {
    isPartialExtraction,
    isFullFailure,
    isStorageError,
    tone,
    badgeLabel,
    modalStatusText,
    ocrBadgeTone,
    ocrBadgeLabel,
    extractedCount,
    totalSlides,
    failedPages,
    partialOcrNotice,
  };
}
