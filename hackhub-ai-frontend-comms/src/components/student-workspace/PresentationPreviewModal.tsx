import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  Loader2,
  Maximize2,
  Minimize2,
  PanelLeft,
  Presentation,
  RefreshCw,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { submissionsApi } from "@/api/submissions";
import { cn } from "@/lib/utils";

export interface PreviewFileTarget {
  fileId: string;
  name: string;
  mimeType: string;
  fileType?: string;
  sizeBytes?: number;
  uploadedAt?: string | null;
  uploadedByName?: string | null;
  documentVersion?: number | null;
  warnings?: string[];
}

type PreviewManifest = Awaited<
  ReturnType<typeof submissionsApi.fetchSubmissionFilePreviewManifest>
>;

interface PresentationPreviewModalProps {
  open: boolean;
  onClose: () => void;
  hackathonId: string;
  file: PreviewFileTarget | null;
  onDownloadOriginal: (fileId: string, fileName: string) => void;
}

const ZOOM_STEPS = [50, 75, 100, 125, 150, 175, 200] as const;

function formatBytes(bytes?: number | null): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function getFormatLabel(fileType?: string, mimeType?: string): string {
  const ft = (fileType || "").toLowerCase();
  if (ft === "pptx" || mimeType?.includes("presentationml")) return "PPTX";
  if (ft === "ppt" || mimeType?.includes("ms-powerpoint")) return "PPT";
  if (ft === "pdf" || mimeType === "application/pdf") return "PDF";
  if (mimeType?.startsWith("image/") || ["png", "jpg", "jpeg", "webp", "gif"].includes(ft)) {
    return ft ? ft.toUpperCase() : "IMAGE";
  }
  return ft ? ft.toUpperCase() : "FILE";
}

export function PresentationPreviewModal({
  open,
  onClose,
  hackathonId,
  file,
  onDownloadOriginal,
}: PresentationPreviewModalProps) {
  const modalRootRef = useRef<HTMLDivElement>(null);
  const stageContainerRef = useRef<HTMLDivElement>(null);
  const thumbnailRefs = useRef<Record<number, HTMLButtonElement | null>>({});
  const objectUrlsRef = useRef<Set<string>>(new Set());

  const [manifest, setManifest] = useState<PreviewManifest | null>(null);
  const [manifestLoading, setManifestLoading] = useState(false);
  const [manifestError, setManifestError] = useState<string>("");
  const [retryNonce, setRetryNonce] = useState(0);

  const [currentSlide, setCurrentSlide] = useState(1);
  const [slideUrls, setSlideUrls] = useState<Record<number, string>>({});
  const [slideLoadingMap, setSlideLoadingMap] = useState<Record<number, boolean>>({});
  const [slideErrorMap, setSlideErrorMap] = useState<Record<number, string>>({});

  const [zoomMode, setZoomMode] = useState<"fit" | "custom">("fit");
  const [zoomPercent, setZoomPercent] = useState<number>(100);
  const [stageWidth, setStageWidth] = useState<number>(780);
  const [stageHeight, setStageHeight] = useState<number>(460);

  const [isNativeFullscreen, setIsNativeFullscreen] = useState(false);
  const [isFullscreenFallback, setIsFullscreenFallback] = useState(false);
  const [showMobileThumbnails, setShowMobileThumbnails] = useState(true);

  const isFullscreen = isNativeFullscreen || isFullscreenFallback;

  const revokeAllTrackedUrls = useCallback(() => {
    for (const url of objectUrlsRef.current) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Ignore cleanup errors
      }
    }
    objectUrlsRef.current.clear();
  }, []);

  // Reset modal session & clean up object URLs on close or target file switch
  useEffect(() => {
    if (!open || !file?.fileId) {
      revokeAllTrackedUrls();
      setManifest(null);
      setManifestError("");
      setManifestLoading(false);
      setSlideUrls({});
      setSlideLoadingMap({});
      setSlideErrorMap({});
      setCurrentSlide(1);
      setZoomMode("fit");
      setZoomPercent(100);
      setIsFullscreenFallback(false);
      if (document.fullscreenElement && document.fullscreenElement === modalRootRef.current) {
        document.exitFullscreen?.().catch(() => {});
      }
      return;
    }

    setCurrentSlide(1);
    setZoomMode("fit");
    setZoomPercent(100);
    setSlideUrls({});
    setSlideLoadingMap({});
    setSlideErrorMap({});
    setManifest(null);
    setManifestError("");
  }, [open, file?.fileId, file?.documentVersion, revokeAllTrackedUrls]);

  // Body scroll lock while modal is open
  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [open]);

  // Sync native browser Fullscreen API state
  useEffect(() => {
    const handleFsChange = () => {
      const active = Boolean(
        document.fullscreenElement && document.fullscreenElement === modalRootRef.current
      );
      setIsNativeFullscreen(active);
      if (!active) {
        setIsFullscreenFallback(false);
      }
    };
    document.addEventListener("fullscreenchange", handleFsChange);
    return () => document.removeEventListener("fullscreenchange", handleFsChange);
  }, []);

  // Observe main viewer stage dimensions for crisp fit-to-screen & zoom sizing
  useEffect(() => {
    if (!open) return;
    const el = stageContainerRef.current;
    if (!el) return;

    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setStageWidth(Math.max(280, rect.width - 32));
        setStageHeight(Math.max(200, rect.height - 32));
      }
    };
    updateSize();

    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(() => updateSize());
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener("resize", updateSize);
    return () => window.removeEventListener("resize", updateSize);
  }, [open, manifest, isFullscreen, showMobileThumbnails]);

  // Load preview manifest & incrementally load active slide + thumbnails
  useEffect(() => {
    if (!open || !hackathonId || !file?.fileId) return;

    let cancelled = false;
    revokeAllTrackedUrls();
    setSlideUrls({});
    setSlideLoadingMap({});
    setSlideErrorMap({});
    setManifestLoading(true);
    setManifestError("");

    const trackUrl = (blob: Blob): string => {
      const url = URL.createObjectURL(blob);
      if (cancelled) {
        URL.revokeObjectURL(url);
        return "";
      }
      objectUrlsRef.current.add(url);
      return url;
    };

    const fetchSlideAsset = async (slideNumber: number) => {
      if (cancelled) return;
      setSlideLoadingMap((prev) => ({ ...prev, [slideNumber]: true }));
      setSlideErrorMap((prev) => {
        if (!prev[slideNumber]) return prev;
        const next = { ...prev };
        delete next[slideNumber];
        return next;
      });

      try {
        const blob = await submissionsApi.fetchSubmissionFilePreviewSlideBlob(
          hackathonId,
          file.fileId,
          slideNumber
        );
        if (cancelled) return;
        const url = trackUrl(blob);
        if (!url) return;
        setSlideUrls((prev) => ({ ...prev, [slideNumber]: url }));
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : `Failed to load slide ${slideNumber}`;
        setSlideErrorMap((prev) => ({ ...prev, [slideNumber]: msg }));
      } finally {
        if (!cancelled) {
          setSlideLoadingMap((prev) => ({ ...prev, [slideNumber]: false }));
        }
      }
    };

    (async () => {
      try {
        const data = await submissionsApi.fetchSubmissionFilePreviewManifest(
          hackathonId,
          file.fileId
        );
        if (cancelled) return;
        setManifest(data);
        setManifestLoading(false);

        if (data.status !== "ready") return;

        if (data.format === "pdf" || data.format === "image") {
          await fetchSlideAsset(1);
          return;
        }

        const total = Math.max(0, Number(data.slideCount || 0));
        if (total === 0) return;

        // Prioritize Slide 1 immediately, then load remaining thumbnails in bounded concurrent batches
        await fetchSlideAsset(1);
        if (cancelled || total <= 1) return;

        const queue: number[] = [];
        for (let s = 2; s <= total; s++) queue.push(s);

        const concurrency = 4;
        const workers = Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
          while (queue.length > 0 && !cancelled) {
            const nextSlide = queue.shift();
            if (nextSlide) {
              await fetchSlideAsset(nextSlide);
            }
          }
        });
        await Promise.all(workers);
      } catch (err) {
        if (cancelled) return;
        setManifestLoading(false);
        setManifestError(
          err instanceof Error
            ? err.message
            : "Unable to load inline presentation preview."
        );
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [open, hackathonId, file?.fileId, file?.documentVersion, retryNonce, revokeAllTrackedUrls]);

  // Keep active thumbnail visible when navigating slides
  useEffect(() => {
    const thumbEl = thumbnailRefs.current[currentSlide];
    if (thumbEl && typeof thumbEl.scrollIntoView === "function") {
      thumbEl.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }, [currentSlide]);

  // Helper to retry a single failed slide cleanly
  const handleRetrySlide = useCallback(
    async (slideNumber: number) => {
      if (!hackathonId || !file?.fileId) return;
      setSlideLoadingMap((prev) => ({ ...prev, [slideNumber]: true }));
      setSlideErrorMap((prev) => {
        const next = { ...prev };
        delete next[slideNumber];
        return next;
      });
      try {
        const blob = await submissionsApi.fetchSubmissionFilePreviewSlideBlob(
          hackathonId,
          file.fileId,
          slideNumber
        );
        const url = URL.createObjectURL(blob);
        objectUrlsRef.current.add(url);
        setSlideUrls((prev) => ({ ...prev, [slideNumber]: url }));
      } catch (err) {
        const msg = err instanceof Error ? err.message : `Failed to load slide ${slideNumber}`;
        setSlideErrorMap((prev) => ({ ...prev, [slideNumber]: msg }));
      } finally {
        setSlideLoadingMap((prev) => ({ ...prev, [slideNumber]: false }));
      }
    },
    [hackathonId, file?.fileId]
  );

  const toggleFullscreen = useCallback(async () => {
    if (isFullscreen) {
      if (document.fullscreenElement && document.fullscreenElement === modalRootRef.current) {
        try {
          await document.exitFullscreen();
        } catch {
          setIsFullscreenFallback(false);
        }
      } else {
        setIsFullscreenFallback(false);
      }
      return;
    }

    const root = modalRootRef.current;
    if (root && typeof root.requestFullscreen === "function") {
      try {
        await root.requestFullscreen();
        return;
      } catch {
        // Fallback to clean viewport fullscreen overlay if browser blocks Fullscreen API
      }
    }
    setIsFullscreenFallback(true);
  }, [isFullscreen]);

  const totalSlides =
    manifest?.format === "svg_slides" ? Math.max(0, Number(manifest.slideCount || 0)) : 0;

  const goToPrevSlide = useCallback(() => {
    setCurrentSlide((prev) => Math.max(1, prev - 1));
  }, []);

  const goToNextSlide = useCallback(() => {
    setCurrentSlide((prev) => (totalSlides > 0 ? Math.min(totalSlides, prev + 1) : prev));
  }, [totalSlides]);

  const handleZoomOut = useCallback(() => {
    if (zoomMode === "fit") {
      setZoomMode("custom");
      setZoomPercent(75);
      return;
    }
    const idx = ZOOM_STEPS.indexOf(zoomPercent as (typeof ZOOM_STEPS)[number]);
    if (idx > 0) {
      setZoomPercent(ZOOM_STEPS[idx - 1]);
    } else if (zoomPercent > ZOOM_STEPS[0]) {
      setZoomPercent(Math.max(ZOOM_STEPS[0], zoomPercent - 25));
    }
  }, [zoomMode, zoomPercent]);

  const handleZoomIn = useCallback(() => {
    if (zoomMode === "fit") {
      setZoomMode("custom");
      setZoomPercent(125);
      return;
    }
    const idx = ZOOM_STEPS.indexOf(zoomPercent as (typeof ZOOM_STEPS)[number]);
    if (idx >= 0 && idx < ZOOM_STEPS.length - 1) {
      setZoomPercent(ZOOM_STEPS[idx + 1]);
    } else if (zoomPercent < ZOOM_STEPS[ZOOM_STEPS.length - 1]) {
      setZoomPercent(Math.min(ZOOM_STEPS[ZOOM_STEPS.length - 1], zoomPercent + 25));
    }
  }, [zoomMode, zoomPercent]);

  const handleFitToScreen = useCallback(() => {
    setZoomMode("fit");
    setZoomPercent(100);
  }, []);

  // Keyboard navigation: Left/Right arrows + Escape (exit fullscreen first, else close modal)
  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        if (document.fullscreenElement && document.fullscreenElement === modalRootRef.current) {
          document.exitFullscreen?.().catch(() => {});
          return;
        }
        if (isFullscreenFallback) {
          setIsFullscreenFallback(false);
          return;
        }
        onClose();
        return;
      }

      const targetTag = (e.target as HTMLElement | null)?.tagName;
      if (targetTag === "INPUT" || targetTag === "TEXTAREA" || targetTag === "SELECT") {
        return;
      }

      if (e.key === "ArrowLeft") {
        e.preventDefault();
        goToPrevSlide();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        goToNextSlide();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, isFullscreenFallback, onClose, goToPrevSlide, goToNextSlide]);

  if (!open || !file) return null;

  const displayFileId = manifest?.fileId || file.fileId;
  const displayName = manifest?.originalName || file.name || "Presentation";
  const formatBadge = getFormatLabel(
    manifest?.fileType || file.fileType,
    manifest?.mimeType || file.mimeType
  );
  const displaySize = formatBytes(manifest?.sizeBytes ?? file.sizeBytes);
  const displayVersion = manifest?.documentVersion ?? file.documentVersion;
  const displayUploader = manifest?.uploadedByName || file.uploadedByName || "";
  const displayUploadedAt = manifest?.uploadedAt || file.uploadedAt || null;

  const slideAspectW = Number(manifest?.width || 960);
  const slideAspectH = Number(manifest?.height || 540);
  const slideRatio = slideAspectW > 0 && slideAspectH > 0 ? slideAspectW / slideAspectH : 16 / 9;

  // Calculate exact fit frame dimensions so 16:9 or 4:3 slides always fit inside viewer without overflow
  const fitWidth = Math.min(stageWidth, stageHeight * slideRatio);
  const fitHeight = fitWidth / slideRatio;
  const customWidth = Math.max(240, Math.round(fitWidth * (zoomPercent / 100)));
  const customHeight = Math.round(customWidth / slideRatio);

  const activeSlideUrl = slideUrls[currentSlide];
  const activeSlideLoading = Boolean(slideLoadingMap[currentSlide]);
  const activeSlideError = slideErrorMap[currentSlide];
  const activeSlideMeta = manifest?.slides?.find((s) => s.slideNumber === currentSlide);

  const isSvgDeck = manifest?.status === "ready" && manifest.format === "svg_slides";
  const isPdfReady = manifest?.status === "ready" && manifest.format === "pdf";
  const isImageReady = manifest?.status === "ready" && manifest.format === "image";

  return createPortal(
    <div
      className={cn(
        "fixed inset-0 z-50 flex items-center justify-center bg-slate-900/65 backdrop-blur-xs",
        isFullscreen ? "p-0" : "p-2 sm:p-4"
      )}
      onClick={(e) => {
        if (!isFullscreen && e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        ref={modalRootRef}
        role="dialog"
        aria-modal="true"
        aria-label={`Presentation preview: ${displayName}`}
        className={cn(
          "bg-white flex flex-col overflow-hidden text-[var(--hackhub-ink)]",
          isFullscreen
            ? "w-screen h-screen max-w-none rounded-none border-0"
            : "w-full max-w-6xl h-[92vh] sm:h-[88vh] rounded-2xl border-2 border-[var(--hackhub-ink)] shadow-2xl"
        )}
      >
        {/* Header */}
        <header className="shrink-0 border-b border-slate-200 bg-[#F8FAFC] px-3.5 sm:px-5 py-3 flex items-start sm:items-center justify-between gap-3">
          <div className="min-w-0 flex items-start sm:items-center gap-3">
            <span className="inline-flex h-9 w-11 shrink-0 items-center justify-center rounded-xl border-2 border-[var(--hackhub-ink)] bg-[#FF6534] text-white font-extrabold text-[11px] tracking-wider shadow-xs">
              {formatBadge}
            </span>
            <div className="min-w-0 space-y-0.5">
              <h2 className="text-sm sm:text-base font-extrabold text-[var(--hackhub-ink)] truncate">
                {displayName}
              </h2>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-600 font-mono">
                <span className="font-bold text-slate-800">{formatBadge} Format</span>
                {displaySize && <span>· {displaySize}</span>}
                {displayVersion && (
                  <span className="rounded bg-blue-50 border border-blue-200 px-1.5 py-0 text-[10px] font-bold text-blue-800">
                    v{displayVersion}
                  </span>
                )}
                {displayUploader && <span>· Uploaded by {displayUploader}</span>}
                {displayUploadedAt && (
                  <span>· {new Date(displayUploadedAt).toLocaleString()}</span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {isSvgDeck && totalSlides > 0 && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setShowMobileThumbnails((prev) => !prev)}
                className="md:hidden h-8 px-2.5 text-xs font-bold border-slate-300 bg-white"
                title="Toggle slide thumbnails"
              >
                <PanelLeft className="h-3.5 w-3.5 mr-1" />
                Slides ({totalSlides})
              </Button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close presentation preview"
              className="rounded-lg border border-slate-300 bg-white p-1.5 text-slate-600 hover:bg-slate-100 hover:text-[var(--hackhub-ink)] transition-colors"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </header>

        {/* Body */}
        <div className="flex-1 min-h-0 flex flex-col md:flex-row bg-[#EFF6FF]/60">
          {/* Left panel (desktop vertical rail) / Mobile strip — Slide thumbnails */}
          {isSvgDeck && totalSlides > 0 && (
            <>
              <aside
                aria-label="Slide thumbnails"
                className="hidden md:flex md:flex-col w-44 lg:w-52 shrink-0 border-r border-slate-200 bg-white overflow-y-auto p-2.5 space-y-2.5"
              >
                <div className="px-1 flex items-center justify-between text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
                  <span>Slides</span>
                  <span>{totalSlides}</span>
                </div>
                {Array.from({ length: totalSlides }, (_, idx) => {
                  const slideNum = idx + 1;
                  const selected = slideNum === currentSlide;
                  const thumbUrl = slideUrls[slideNum];
                  const thumbLoading = Boolean(slideLoadingMap[slideNum]);
                  const slideMeta = manifest?.slides?.find((s) => s.slideNumber === slideNum);

                  return (
                    <button
                      key={slideNum}
                      ref={(node) => {
                        thumbnailRefs.current[slideNum] = node;
                      }}
                      type="button"
                      onClick={() => setCurrentSlide(slideNum)}
                      aria-label={`Go to slide ${slideNum}${
                        slideMeta?.title ? `: ${slideMeta.title}` : ""
                      }`}
                      aria-current={selected ? "true" : undefined}
                      className={cn(
                        "group w-full text-left rounded-xl p-1.5 transition-all border-2 bg-slate-50 hover:bg-white",
                        selected
                          ? "border-[#FF6534] ring-2 ring-[#FF6534]/25 bg-[#FFF7ED]"
                          : "border-slate-200 hover:border-slate-400"
                      )}
                    >
                      <div
                        className="relative w-full overflow-hidden rounded-lg border border-slate-200 bg-white flex items-center justify-center"
                        style={{ aspectRatio: `${slideAspectW} / ${slideAspectH}` }}
                      >
                        {thumbUrl ? (
                          <img
                            src={thumbUrl}
                            alt={`Slide ${slideNum} thumbnail`}
                            className="w-full h-full object-contain block"
                            loading="lazy"
                          />
                        ) : (
                          <div className="flex flex-col items-center justify-center gap-1 text-slate-400">
                            {thumbLoading ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Presentation className="h-3.5 w-3.5" />
                            )}
                            <span className="text-[10px] font-mono">Slide {slideNum}</span>
                          </div>
                        )}
                        <span
                          className={cn(
                            "absolute top-1 left-1 rounded px-1.5 py-0.5 text-[10px] font-extrabold font-mono shadow-xs",
                            selected
                              ? "bg-[#FF6534] text-white"
                              : "bg-[var(--hackhub-ink)]/80 text-white"
                          )}
                        >
                          {slideNum}
                        </span>
                      </div>
                      {slideMeta?.title && (
                        <p className="mt-1 px-0.5 text-[10px] font-semibold text-slate-600 truncate">
                          {slideMeta.title}
                        </p>
                      )}
                    </button>
                  );
                })}
              </aside>

              {showMobileThumbnails && (
                <div
                  aria-label="Slide thumbnails strip"
                  className="md:hidden shrink-0 border-b border-slate-200 bg-white px-2.5 py-2 flex items-center gap-2 overflow-x-auto"
                >
                  {Array.from({ length: totalSlides }, (_, idx) => {
                    const slideNum = idx + 1;
                    const selected = slideNum === currentSlide;
                    const thumbUrl = slideUrls[slideNum];
                    return (
                      <button
                        key={slideNum}
                        type="button"
                        onClick={() => setCurrentSlide(slideNum)}
                        aria-label={`Slide ${slideNum}`}
                        className={cn(
                          "relative shrink-0 h-16 rounded-lg overflow-hidden border-2 bg-white transition-all",
                          selected
                            ? "border-[#FF6534] ring-2 ring-[#FF6534]/25"
                            : "border-slate-200"
                        )}
                        style={{ aspectRatio: `${slideAspectW} / ${slideAspectH}` }}
                      >
                        {thumbUrl ? (
                          <img
                            src={thumbUrl}
                            alt={`Slide ${slideNum}`}
                            className="w-full h-full object-contain block"
                          />
                        ) : (
                          <span className="flex h-full w-full items-center justify-center text-[10px] font-mono text-slate-400">
                            {slideNum}
                          </span>
                        )}
                        <span
                          className={cn(
                            "absolute bottom-0.5 left-0.5 rounded px-1 text-[9px] font-extrabold font-mono",
                            selected
                              ? "bg-[#FF6534] text-white"
                              : "bg-[var(--hackhub-ink)]/80 text-white"
                          )}
                        >
                          {slideNum}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </>
          )}

          {/* Right panel — Main slide / document viewer */}
          <section className="flex-1 min-w-0 min-h-0 flex flex-col">
            {/* Viewer toolbar (for ready SVG slides, PDF, or Image) */}
            {(isSvgDeck || isPdfReady || isImageReady) && (
              <div className="shrink-0 border-b border-slate-200 bg-white/95 px-3 sm:px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  {isSvgDeck ? (
                    <>
                      <span className="rounded-lg bg-slate-100 border border-slate-200 px-2 py-0.5 font-extrabold font-mono text-[11px] text-[var(--hackhub-ink)]">
                        Slide {currentSlide} / {totalSlides}
                      </span>
                      {activeSlideMeta?.title && (
                        <span className="text-xs font-bold text-slate-700 truncate max-w-[220px] sm:max-w-sm">
                          {activeSlideMeta.title}
                        </span>
                      )}
                    </>
                  ) : isPdfReady ? (
                    <span className="font-bold text-slate-700 flex items-center gap-1.5">
                      <FileText className="h-3.5 w-3.5 text-emerald-700" />
                      Inline PDF Preview
                    </span>
                  ) : (
                    <span className="font-bold text-slate-700">Inline Image Preview</span>
                  )}
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {(isSvgDeck || isImageReady) && (
                    <>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={handleZoomOut}
                        disabled={zoomMode === "custom" && zoomPercent <= ZOOM_STEPS[0]}
                        title="Zoom out"
                        aria-label="Zoom out"
                        className="h-7 px-2 border-slate-300 bg-white"
                      >
                        <ZoomOut className="h-3.5 w-3.5" />
                      </Button>
                      <span className="min-w-[44px] text-center font-mono text-[11px] font-bold text-slate-700">
                        {zoomMode === "fit" ? "Fit" : `${zoomPercent}%`}
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={handleZoomIn}
                        disabled={
                          zoomMode === "custom" &&
                          zoomPercent >= ZOOM_STEPS[ZOOM_STEPS.length - 1]
                        }
                        title="Zoom in"
                        aria-label="Zoom in"
                        className="h-7 px-2 border-slate-300 bg-white"
                      >
                        <ZoomIn className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={handleFitToScreen}
                        className={cn(
                          "h-7 px-2.5 text-[11px] font-bold border-slate-300",
                          zoomMode === "fit"
                            ? "bg-[var(--hackhub-ink)] text-white border-[var(--hackhub-ink)]"
                            : "bg-white text-slate-700"
                        )}
                      >
                        Fit to screen
                      </Button>
                    </>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={toggleFullscreen}
                    title={isFullscreen ? "Exit full-screen" : "Full-screen preview"}
                    aria-label={isFullscreen ? "Exit full-screen" : "Full-screen preview"}
                    className="h-7 px-2.5 text-[11px] font-bold border-slate-300 bg-white"
                  >
                    {isFullscreen ? (
                      <>
                        <Minimize2 className="h-3.5 w-3.5 mr-1" /> Exit Fullscreen
                      </>
                    ) : (
                      <>
                        <Maximize2 className="h-3.5 w-3.5 mr-1" /> Fullscreen
                      </>
                    )}
                  </Button>
                </div>
              </div>
            )}

            {/* Viewer stage */}
            <div
              ref={stageContainerRef}
              className="flex-1 min-h-0 overflow-auto p-3 sm:p-5 flex items-center justify-center"
            >
              {manifestLoading ? (
                <div className="flex flex-col items-center justify-center gap-3 text-center p-8 rounded-2xl border border-slate-200 bg-white shadow-sm">
                  <Loader2 className="h-8 w-8 animate-spin text-[#FF6534]" />
                  <div className="space-y-1">
                    <p className="text-sm font-extrabold text-[var(--hackhub-ink)]">
                      Preparing Presentation Preview
                    </p>
                    <p className="text-xs text-slate-500">
                      Rendering slides from the original uploaded file...
                    </p>
                  </div>
                </div>
              ) : manifestError ? (
                <div className="max-w-md w-full rounded-2xl border-2 border-rose-300 bg-white p-5 text-center space-y-3 shadow-sm">
                  <AlertCircle className="h-8 w-8 text-rose-600 mx-auto" />
                  <div className="space-y-1">
                    <p className="text-sm font-extrabold text-[var(--hackhub-ink)]">
                      {manifestError.toLowerCase().includes("forbidden") ||
                      manifestError.toLowerCase().includes("do not belong") ||
                      manifestError.toLowerCase().includes("not assigned")
                        ? "Access Denied"
                        : manifestError.toLowerCase().includes("not authorized") ||
                          manifestError.toLowerCase().includes("token")
                        ? "Authorization Required"
                        : manifestError.toLowerCase().includes("not found") ||
                          manifestError.toLowerCase().includes("missing")
                        ? "Presentation Unavailable"
                        : "Preview Failed to Load"}
                    </p>
                    <p className="text-xs text-slate-600 leading-relaxed">{manifestError}</p>
                  </div>
                  <div className="flex items-center justify-center gap-2 pt-1">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setRetryNonce((n) => n + 1)}
                      className="text-xs font-bold border-slate-300 bg-white"
                    >
                      <RefreshCw className="h-3.5 w-3.5 mr-1.5" /> Retry Preview
                    </Button>
                  </div>
                </div>
              ) : isSvgDeck ? (
                totalSlides === 0 ? (
                  <div className="max-w-md w-full rounded-2xl border border-slate-200 bg-white p-5 text-center space-y-2 shadow-sm">
                    <Presentation className="h-8 w-8 text-slate-400 mx-auto" />
                    <p className="text-sm font-extrabold text-[var(--hackhub-ink)]">
                      No Slides Found in Deck
                    </p>
                    <p className="text-xs text-slate-600">
                      Use Download Original below to inspect the uploaded presentation locally.
                    </p>
                  </div>
                ) : (
                  <div
                    className={cn(
                      "m-auto shrink-0 rounded-xl border-2 border-slate-300 bg-white shadow-xl overflow-hidden flex items-center justify-center relative",
                      zoomMode === "fit" ? "" : "transition-all duration-150"
                    )}
                    style={
                      zoomMode === "fit"
                        ? {
                            width: `${Math.round(fitWidth)}px`,
                            height: `${Math.round(fitHeight)}px`,
                          }
                        : {
                            width: `${customWidth}px`,
                            height: `${customHeight}px`,
                          }
                    }
                  >
                    {activeSlideUrl ? (
                      <img
                        src={activeSlideUrl}
                        alt={`Slide ${currentSlide} of ${totalSlides}`}
                        className="w-full h-full object-contain block select-none"
                      />
                    ) : activeSlideError ? (
                      <div className="p-6 text-center space-y-2.5">
                        <AlertCircle className="h-7 w-7 text-rose-500 mx-auto" />
                        <p className="text-xs font-bold text-slate-800">{activeSlideError}</p>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => handleRetrySlide(currentSlide)}
                          className="text-xs font-bold"
                        >
                          <RefreshCw className="h-3.5 w-3.5 mr-1" /> Retry Slide
                        </Button>
                      </div>
                    ) : (
                      <div className="flex flex-col items-center gap-2 text-slate-500">
                        <Loader2 className="h-6 w-6 animate-spin text-[#FF6534]" />
                        <span className="text-xs font-medium">
                          {activeSlideLoading
                            ? `Rendering slide ${currentSlide}...`
                            : `Loading slide ${currentSlide}...`}
                        </span>
                      </div>
                    )}
                  </div>
                )
              ) : isPdfReady ? (
                activeSlideUrl ? (
                  <iframe
                    src={activeSlideUrl}
                    title={displayName}
                    className="w-full h-full min-h-[420px] rounded-xl border border-slate-300 bg-white shadow-md"
                  />
                ) : (
                  <div className="flex flex-col items-center gap-2 text-slate-500">
                    <Loader2 className="h-7 w-7 animate-spin text-[#FF6534]" />
                    <span className="text-xs font-medium">Loading PDF preview...</span>
                  </div>
                )
              ) : isImageReady ? (
                activeSlideUrl ? (
                  <div
                    className="m-auto shrink-0 rounded-xl border border-slate-300 bg-white p-2 shadow-lg flex items-center justify-center"
                    style={
                      zoomMode === "custom"
                        ? { width: `${customWidth}px` }
                        : { maxWidth: "100%", maxHeight: "100%" }
                    }
                  >
                    <img
                      src={activeSlideUrl}
                      alt={displayName}
                      className="max-w-full max-h-full object-contain rounded-lg block"
                    />
                  </div>
                ) : (
                  <Loader2 className="h-7 w-7 animate-spin text-[#FF6534]" />
                )
              ) : manifest ? (
                <div className="max-w-lg w-full rounded-2xl border-2 border-blue-200 bg-white p-6 space-y-3 shadow-sm">
                  <div className="flex items-start gap-3">
                    <Presentation className="h-6 w-6 text-blue-600 shrink-0 mt-0.5" />
                    <div className="space-y-1.5">
                      <p className="text-sm font-extrabold text-[var(--hackhub-ink)]">
                        {manifest.status === "unsupported_format"
                          ? `Inline Slide Preview Unavailable for .${manifest.fileType?.toUpperCase() || "FILE"}`
                          : "Unable to Render Inline Slide Preview"}
                      </p>
                      <p className="text-xs text-slate-600 leading-relaxed">
                        {manifest.errorMessage ||
                          "This file could not be rendered inline. Your original presentation file is safely stored — click Download Original below to open it locally."}
                      </p>
                    </div>
                  </div>
                  {manifest.status === "failed" && (
                    <div className="pt-1">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setRetryNonce((n) => n + 1)}
                        className="text-xs font-bold border-slate-300"
                      >
                        <RefreshCw className="h-3.5 w-3.5 mr-1.5" /> Retry Rendering
                      </Button>
                    </div>
                  )}
                </div>
              ) : null}
            </div>
          </section>
        </div>

        {/* Footer */}
        <footer className="shrink-0 border-t border-slate-200 bg-[#F8FAFC] px-3.5 sm:px-5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2">
            {isSvgDeck && totalSlides > 0 ? (
              <>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={goToPrevSlide}
                  disabled={currentSlide <= 1}
                  className="h-8 px-2.5 text-xs font-bold border-slate-300 bg-white"
                >
                  <ChevronLeft className="h-3.5 w-3.5 mr-1" /> Previous
                </Button>
                <span className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-extrabold font-mono text-[var(--hackhub-ink)]">
                  Slide {currentSlide} / {totalSlides}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={goToNextSlide}
                  disabled={currentSlide >= totalSlides}
                  className="h-8 px-2.5 text-xs font-bold border-slate-300 bg-white"
                >
                  Next <ChevronRight className="h-3.5 w-3.5 ml-1" />
                </Button>
                <span className="hidden lg:inline text-[11px] text-slate-500 ml-1.5">
                  Use ← / → arrows to navigate · Esc to close
                </span>
              </>
            ) : (
              <span className="text-xs text-slate-500">
                Original file preserved separately from AI text extraction
              </span>
            )}
          </div>

          <Button
            type="button"
            size="sm"
            onClick={() => onDownloadOriginal(displayFileId, displayName)}
            className="bg-[#FF6534] hover:bg-[#E55729] text-white font-bold text-xs shrink-0"
          >
            <Download className="h-3.5 w-3.5 mr-1.5" /> Download Original
          </Button>
        </footer>
      </div>
    </div>,
    document.body
  );
}
