import { useState, useRef } from "react";
import {
  UploadCloud,
  FileText,
  Presentation,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  Eye,
  Download,
  Trash2,
  RefreshCw,
  ArrowRight,
  ArrowLeft,
  Save,
  Send,
  ShieldCheck,
  ShieldAlert,
  Lock,
  Plus,
  Link2,
  Loader2,
  CheckSquare,
  Sparkles,
  Clock,
  Crown,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/Textarea";
import { Label } from "@/components/ui/Label";
import { Badge } from "@/components/ui/Badge";
import { Select } from "@/components/ui/Select";
import { Dialog } from "@/components/ui/Dialog";
import { cn } from "@/lib/utils";
import { submissionsApi } from "@/api/submissions";
import {
  useSaveDraft,
  useSubmitProject,
  useUploadPresentation,
  useRemovePresentation,
  useUploadSupportingDoc,
  useRemoveSupportingDoc,
  useRequestSubmissionApproval,
  useSubmissionApprovals,
} from "@/hooks/useSubmissions";
import { useInvalidateWorkspace } from "@/hooks/useStudentWorkspace";
import { useToast } from "@/hooks/useToast";
import type { StudentWorkspaceData } from "@/api/studentWorkspace";
import type {
  ReviewRound,
  SupportingDocCategory,
  ExternalReferenceItem,
} from "@/types";

interface Round1IdeaSubmissionFlowProps {
  data: StudentWorkspaceData;
  selectedRound: ReviewRound | null;
  isLocked: boolean;
  effectiveLockReason: string;
  title: string;
  setTitle: (val: string) => void;
  description: string;
  setDescription: (val: string) => void;
  externalRefs: ExternalReferenceItem[];
  setExternalRefs: (refs: ExternalReferenceItem[]) => void;
}

const CONTENT_CHECKLIST = [
  "Problem Statement",
  "Proposed Solution",
  "Innovation & Uniqueness",
  "Target Users / Impact",
  "Technical Approach",
  "Technology Stack",
  "Expected Outcome",
];

const CATEGORY_LABELS: Record<SupportingDocCategory, string> = {
  architecture_diagram: "Solution Architecture Diagram",
  technical_design: "Technical Design Document",
  research_document: "Additional Research Document",
  supporting_reference: "Supporting Reference",
  other: "Other Document",
};

function formatFileSize(bytes = 0) {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function Round1IdeaSubmissionFlow({
  data,
  selectedRound,
  isLocked,
  effectiveLockReason,
  title,
  setTitle,
  description,
  setDescription,
  externalRefs,
  setExternalRefs,
}: Round1IdeaSubmissionFlowProps) {
  const hackathon = data.hackathon;
  const hackathonId = hackathon._id;
  const team = data.team;
  const submission = data.submission;
  const auth = data.submissionAuthorization;

  const { toast } = useToast();
  const invalidateWorkspace = useInvalidateWorkspace();

  const saveDraftMut = useSaveDraft(hackathonId);
  const submitMut = useSubmitProject(hackathonId);
  const uploadPresMut = useUploadPresentation(hackathonId);
  const removePresMut = useRemovePresentation(hackathonId);
  const uploadSupMut = useUploadSupportingDoc(hackathonId);
  const removeSupMut = useRemoveSupportingDoc(hackathonId);
  const requestApprovalMut = useRequestSubmissionApproval(hackathonId);

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [uploadProgress, setUploadProgress] = useState<number>(0);
  const [uploadError, setUploadError] = useState<string>("");
  const [supportingProgress, setSupportingProgress] = useState<number>(0);
  const [supportingCategory, setSupportingCategory] =
    useState<SupportingDocCategory>("architecture_diagram");
  const [newRefLabel, setNewRefLabel] = useState("");
  const [newRefUrl, setNewRefUrl] = useState("");
  const [confirmSubmitOpen, setConfirmSubmitOpen] = useState(false);
  const [resubmitEditMode, setResubmitEditMode] = useState(false);

  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewMeta, setPreviewMeta] = useState<{
    fileId: string;
    name: string;
    mimeType: string;
    fileType?: string;
    sizeBytes?: number;
    uploadedAt?: string | null;
    uploadedByName?: string | null;
    documentVersion?: number | null;
    extractedText?: string;
    warnings?: string[];
  } | null>(null);

  const presInputRef = useRef<HTMLInputElement>(null);
  const supInputRef = useRef<HTMLInputElement>(null);

  const config = hackathon.submissionConfig || {};
  const maxTitleLength = config.maxTitleLength || 120;
  const maxFileSizeMb = config.maxFileSizeMb || 25;
  const allowedFileTypes =
    config.allowedFileTypes && config.allowedFileTypes.length > 0
      ? config.allowedFileTypes
      : (["ppt", "pptx", "pdf"] as const);

  const round1Entry =
    submission?.roundSubmissions?.find((rs) => rs.roundNumber === 1) ||
    (submission?.roundNumber === 1 ? submission : null) ||
    submission;

  const presentationFile =
    round1Entry?.presentationFile?.fileId
      ? round1Entry.presentationFile
      : submission?.presentationFile || null;

  const supportingDocs =
    (round1Entry?.supportingDocuments && round1Entry.supportingDocuments.length > 0
      ? round1Entry.supportingDocuments
      : submission?.supportingDocuments) || [];

  const isLeader = Boolean(auth?.isLeader ?? data.isLeader);
  const isDelegated = Boolean(!isLeader && auth?.isDelegated);
  const canEdit = Boolean(auth?.canEditDraft ?? isLeader);
  const leaderName = auth?.leaderName || team?.leader?.name || "Team Leader";
  const { data: approvalsData } = useSubmissionApprovals(
    isLeader || isDelegated ? hackathonId : undefined,
    1
  );
  const approvalSummary = approvalsData?.approvalSummary || auth?.approvalSummary || null;
  const latestApproval = approvalSummary?.latestRequest || auth?.latestApprovalRequest || null;
  const approvalStatus =
    approvalSummary?.status ||
    (round1Entry as any)?.approvalStatus ||
    submission?.approvalStatus ||
    "not_requested";

  const isRound1Submitted = round1Entry?.status === "submitted";
  const resubPolicy = selectedRound?.resubmissionPolicy || {
    allowResubmission: true,
    maxAttempts: 3,
  };
  const attemptCount = (round1Entry as any)?.submissionAttemptCount || (isRound1Submitted ? 1 : 0);
  const canResubmit =
    resubPolicy.allowResubmission !== false &&
    attemptCount < (resubPolicy.maxAttempts || 3) &&
    !["qualified", "not_qualified"].includes((round1Entry as any)?.qualificationStatus || "");

  // Editing is allowed when authorized, window open, and either not submitted yet OR explicitly revising under resubmission policy
  const isFormReadOnly =
    isLocked || !canEdit || (isRound1Submitted && !resubmitEditMode);

  const isTitleValid = title.trim().length > 0 && title.trim().length <= maxTitleLength;
  const hasPresentation = Boolean(presentationFile?.fileId);

  const handleSaveStep1Draft = async (advanceStep = false) => {
    if (!canEdit) {
      toast(`Only your Team Leader (${leaderName}) or an authorized delegated member can edit drafts.`, "error");
      return;
    }
    if (!title.trim()) {
      toast("Project Title is required.", "error");
      return;
    }
    if (title.trim().length > maxTitleLength) {
      toast(`Project Title cannot exceed ${maxTitleLength} characters.`, "error");
      return;
    }
    try {
      await saveDraftMut.mutateAsync({
        title: title.trim(),
        description: description.trim(),
        externalReferences: externalRefs,
        roundNumber: 1,
        roundId: selectedRound?._id,
      });
      invalidateWorkspace(hackathonId);
      toast("Project details saved.", "success");
      if (advanceStep) setStep(2);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to save draft", "error");
    }
  };

  const handlePresentationSelect = async (file: File | null) => {
    if (!file) return;
    setUploadError("");

    const ext = file.name.split(".").pop()?.toLowerCase() || "";
    if (!allowedFileTypes.includes(ext as any)) {
      const msg = `Invalid file extension .${ext.toUpperCase()}. Accepted formats: ${allowedFileTypes
        .map((t) => t.toUpperCase())
        .join(", ")}.`;
      setUploadError(msg);
      toast(msg, "error");
      return;
    }
    if (file.size > maxFileSizeMb * 1024 * 1024) {
      const msg = `File exceeds maximum allowed size of ${maxFileSizeMb} MB.`;
      setUploadError(msg);
      toast(msg, "error");
      return;
    }

    setUploadProgress(5);
    try {
      await uploadPresMut.mutateAsync({
        file,
        roundNumber: 1,
        roundId: selectedRound?._id,
        title: title.trim() || undefined,
        onProgress: (pct) => setUploadProgress(pct),
      });
      setUploadProgress(100);
      invalidateWorkspace(hackathonId);
      toast("Idea presentation uploaded and validated.", "success");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Presentation upload failed";
      setUploadError(msg);
      setUploadProgress(0);
      toast(msg, "error");
    } finally {
      if (presInputRef.current) presInputRef.current.value = "";
    }
  };

  const handleRemovePresentation = async () => {
    try {
      await removePresMut.mutateAsync(1);
      invalidateWorkspace(hackathonId);
      toast("Uploaded presentation removed.", "info");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to remove presentation", "error");
    }
  };

  const handleSupportingSelect = async (file: File | null) => {
    if (!file) return;
    setSupportingProgress(10);
    try {
      await uploadSupMut.mutateAsync({
        file,
        roundNumber: 1,
        roundId: selectedRound?._id,
        category: supportingCategory,
        title: title.trim() || undefined,
        onProgress: (pct) => setSupportingProgress(pct),
      });
      setSupportingProgress(100);
      invalidateWorkspace(hackathonId);
      toast("Supporting document attached.", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Supporting upload failed", "error");
    } finally {
      setSupportingProgress(0);
      if (supInputRef.current) supInputRef.current.value = "";
    }
  };

  const handleRemoveSupportingDoc = async (fileId: string) => {
    try {
      await removeSupMut.mutateAsync({ fileId, roundNumber: 1 });
      invalidateWorkspace(hackathonId);
      toast("Supporting document removed.", "info");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to remove document", "error");
    }
  };

  const handleAddExternalReference = async () => {
    const cleanUrl = newRefUrl.trim();
    const cleanLabel = newRefLabel.trim() || "Reference Link";
    if (!cleanUrl) {
      toast("Please enter a valid URL.", "error");
      return;
    }
    const updated = [...externalRefs, { label: cleanLabel, url: cleanUrl, category: "reference" }];
    setExternalRefs(updated);
    setNewRefLabel("");
    setNewRefUrl("");
    if (canEdit && !isFormReadOnly) {
      try {
        await saveDraftMut.mutateAsync({
        title: title.trim() || submission?.title || submission?.projectTitle || `${team?.teamName || "Team"} Draft`,
        description: description.trim(),
        externalReferences: updated,
        roundNumber: 1,
        roundId: selectedRound?._id,
      });
        invalidateWorkspace(hackathonId);
        toast("External reference saved.", "success");
      } catch (err) {
        toast(err instanceof Error ? err.message : "Failed to save reference", "error");
      }
    }
  };

  const handleRemoveExternalRef = async (idx: number) => {
    const updated = externalRefs.filter((_, i) => i !== idx);
    setExternalRefs(updated);
    if (canEdit && !isFormReadOnly && (title.trim() || submission?.title || submission?.projectTitle)) {
      try {
        await saveDraftMut.mutateAsync({
          title: title.trim() || submission?.title || submission?.projectTitle,
          description: description.trim(),
          externalReferences: updated,
          roundNumber: 1,
          roundId: selectedRound?._id,
        });
        invalidateWorkspace(hackathonId);
      } catch (_) {}
    }
  };

  const handlePreviewFile = async (
    fileId: string,
    name: string,
    mimeType: string,
    extractedText?: string,
    warnings?: string[],
    meta?: {
      fileType?: string;
      sizeBytes?: number;
      uploadedAt?: string | null;
      uploadedByName?: string | null;
      documentVersion?: number | null;
    }
  ) => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(null);
    setPreviewMeta({
      fileId,
      name,
      mimeType,
      fileType: meta?.fileType,
      sizeBytes: meta?.sizeBytes,
      uploadedAt: meta?.uploadedAt,
      uploadedByName: meta?.uploadedByName,
      documentVersion: meta?.documentVersion,
      extractedText,
      warnings,
    });
    setPreviewOpen(true);
    setPreviewLoading(true);
    try {
      const blob = await submissionsApi.fetchSubmissionFileBlob(hackathonId, fileId, "preview");
      const url = URL.createObjectURL(blob);
      setPreviewUrl(url);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to load preview", "error");
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleDownloadFile = async (fileId: string, name: string) => {
    try {
      const blob = await submissionsApi.fetchSubmissionFileBlob(hackathonId, fileId, "download");
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to download file", "error");
    }
  };

  const handleRequestApproval = async () => {
    if (!isTitleValid) {
      toast("Please enter a valid Project Title in Step 1 first.", "error");
      return;
    }
    if (!hasPresentation) {
      toast("Please upload your mandatory Idea Presentation (PPT/PPTX/PDF) in Step 2 first.", "error");
      return;
    }
    try {
      await saveDraftMut.mutateAsync({
        title: title.trim(),
        description: description.trim(),
        externalReferences: externalRefs,
        roundNumber: 1,
        roundId: selectedRound?._id,
      });
      await requestApprovalMut.mutateAsync(1);
      invalidateWorkspace(hackathonId);
      toast("Approval request sent to your Team Leader.", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to request approval", "error");
    }
  };

  const handleConfirmFinalSubmit = async () => {
    if (!isTitleValid) {
      toast("Please enter a valid Project Title.", "error");
      return;
    }
    if (!hasPresentation) {
      toast("Mandatory Idea Presentation upload is required for Round 1.", "error");
      return;
    }
    if (!isLeader && (!isApprovedForCurrentVersion || hasUnsavedChanges)) {
      setConfirmSubmitOpen(false);
      toast(
        hasUnsavedChanges
          ? "You have unsaved edits. Save your changes and request fresh Team Leader approval."
          : invalidationReason || "Team Leader approval is required before submitting.",
        "error"
      );
      return;
    }
    try {
      if (isLeader) {
        await saveDraftMut.mutateAsync({
          title: title.trim(),
          description: description.trim(),
          externalReferences: externalRefs,
          roundNumber: 1,
          roundId: selectedRound?._id,
        });
      }
      const res = await submitMut.mutateAsync({
        roundNumber: 1,
        roundId: selectedRound?._id,
      });
      invalidateWorkspace(hackathonId);
      setResubmitEditMode(false);
      setConfirmSubmitOpen(false);
      toast(
        `Round 1 Idea Submission confirmed! Ref: ${res.referenceId || `v${res.version}`}`,
        "success"
      );
    } catch (err) {
      setConfirmSubmitOpen(false);
      invalidateWorkspace(hackathonId);
      toast(err instanceof Error ? err.message : "Submission failed", "error");
    }
  };

  const currentRoundVersion =
    approvalSummary?.currentVersion || round1Entry?.version || submission?.version || 1;
  const persistedTitle = String(round1Entry?.title ?? submission?.title ?? "").trim();
  const persistedDescription = String(
    round1Entry?.description ?? submission?.description ?? ""
  ).trim();
  const persistedExternalRefs =
    round1Entry?.externalReferences || submission?.externalReferences || [];
  const hasUnsavedChanges =
    Boolean(submission) &&
    (title.trim() !== persistedTitle ||
      description.trim() !== persistedDescription ||
      JSON.stringify(externalRefs) !== JSON.stringify(persistedExternalRefs));

  const persistedContentHash =
    approvalSummary?.currentContentHash ||
    (round1Entry as any)?.contentHash ||
    submission?.contentHash;

  const isApprovedPersisted = approvalSummary
    ? Boolean(approvalSummary.isApprovedForCurrentVersion)
    : Boolean(
        latestApproval &&
          latestApproval.status === "approved" &&
          latestApproval.submissionVersion === currentRoundVersion &&
          latestApproval.contentHash === persistedContentHash
      );

  const isApprovedForCurrentVersion = Boolean(isApprovedPersisted && !hasUnsavedChanges);
  const isInvalidatedApproval = Boolean(
    approvalSummary?.status === "invalidated" ||
      latestApproval?.status === "invalidated" ||
      (isApprovedPersisted && hasUnsavedChanges)
  );
  const invalidationReason =
    isApprovedPersisted && hasUnsavedChanges
      ? "You have unsaved draft changes that differ from the Team Leader approved version. Save your draft and request fresh approval."
      : approvalSummary?.invalidationReason ||
        latestApproval?.invalidationReason ||
        "Submission content or version changed after approval.";
  const isAwaitingApproval =
    !isInvalidatedApproval &&
    (approvalStatus === "awaiting_approval" || latestApproval?.status === "awaiting_approval");
  const isRejectedApproval =
    !isInvalidatedApproval &&
    (approvalStatus === "rejected" || latestApproval?.status === "rejected");
  const approvedByName =
    approvalSummary?.approvedBy?.name ||
    (typeof latestApproval?.reviewedBy === "object" && latestApproval?.reviewedBy
      ? latestApproval.reviewedBy.name
      : leaderName);
  const approvedAtDisplay = approvalSummary?.approvedAt || latestApproval?.reviewedAt || null;

  return (
    <div className="space-y-6">
      {/* Header Banner: ROUND 01 — INITIAL SCREENING */}
      <div className="rounded-xl border-2 border-[var(--hackhub-ink)]/15 bg-[var(--hackhub-cream)]/60 p-4 space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-extrabold uppercase tracking-widest text-[#FF6534]">
              ROUND 01 — INITIAL SCREENING
            </span>
            <Badge tone="primary" className="text-[10px]">PPT / PDF First</Badge>
          </div>
          {isRound1Submitted ? (
            <Badge tone="success" className="text-[10px]">
              Submitted {(round1Entry as any)?.referenceId ? `· ${(round1Entry as any).referenceId}` : ""}
            </Badge>
          ) : isInvalidatedApproval ? (
            <Badge tone="danger" className="text-[10px]">Approval Invalidated</Badge>
          ) : isAwaitingApproval ? (
            <Badge tone="warning" className="text-[10px]">Pending Team Leader Approval</Badge>
          ) : isApprovedForCurrentVersion ? (
            <Badge tone="success" className="text-[10px]">Approved v{currentRoundVersion}</Badge>
          ) : isRejectedApproval ? (
            <Badge tone="danger" className="text-[10px]">Revision Requested</Badge>
          ) : (
            <Badge tone="muted" className="text-[10px]">Draft v{currentRoundVersion}</Badge>
          )}
        </div>
        <h4 className="text-lg font-extrabold text-[var(--hackhub-ink)] font-[var(--font-display)] tracking-tight">
          IDEA SUBMISSION
        </h4>
        <p className="text-xs text-slate-600 leading-relaxed">
          Present your project idea, the problem you&apos;re solving, and your proposed solution for initial evaluation.
        </p>
      </div>

      {/* Submission Confirmation Card when submitted and not actively revising */}
      {isRound1Submitted && !resubmitEditMode && (
        <div className="rounded-2xl border-2 border-emerald-500 bg-emerald-50/70 p-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-extrabold text-emerald-950">
                  Round 1 Idea Submission Confirmed
                </p>
                <p className="text-xs text-emerald-800 mt-0.5">
                  Reference ID:{" "}
                  <span className="font-mono font-bold">
                    {(round1Entry as any)?.referenceId || submission?.referenceId || `HH-R1-V${currentRoundVersion}`}
                  </span>{" "}
                  · Submitted:{" "}
                  {round1Entry?.submittedAt || submission?.submittedAt
                    ? new Date((round1Entry?.submittedAt || submission?.submittedAt) as string).toLocaleString()
                    : "Recorded"}
                </p>
              </div>
            </div>
            {canEdit && !isLocked && canResubmit && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setResubmitEditMode(true)}
                className="border-2 border-[var(--hackhub-ink)] bg-white text-xs font-bold shrink-0"
              >
                <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
                Prepare New Version ({attemptCount}/{resubPolicy.maxAttempts || 3})
              </Button>
            )}
          </div>

          {presentationFile?.fileId && (
            <div className="rounded-xl border border-emerald-300 bg-white p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-emerald-400 bg-emerald-50 text-emerald-700 font-extrabold text-[10px] uppercase">
                  {presentationFile.fileType || "DECK"}
                </div>
                <div className="min-w-0">
                  <p className="font-bold text-[var(--hackhub-ink)] truncate">
                    {presentationFile.originalName}
                  </p>
                  <p className="text-[11px] text-slate-500 font-mono">
                    {formatFileSize(presentationFile.sizeBytes)} · v
                    {(presentationFile as any).documentVersion || currentRoundVersion}
                    {(presentationFile as any).uploadedByName
                      ? ` · Uploaded by ${(presentationFile as any).uploadedByName}`
                      : ""}
                    {presentationFile.uploadedAt
                      ? ` · ${new Date(presentationFile.uploadedAt).toLocaleString()}`
                      : ""}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    handlePreviewFile(
                      presentationFile.fileId,
                      presentationFile.originalName,
                      presentationFile.mimeType,
                      presentationFile.extraction?.extractedText,
                      presentationFile.extraction?.warnings,
                      {
                        fileType: presentationFile.fileType,
                        sizeBytes: presentationFile.sizeBytes,
                        uploadedAt: presentationFile.uploadedAt,
                        uploadedByName: (presentationFile as any).uploadedByName,
                        documentVersion: (presentationFile as any).documentVersion || currentRoundVersion,
                      }
                    )
                  }
                  className="text-xs font-bold bg-white border-[var(--hackhub-ink)]/30"
                >
                  <Eye className="h-3.5 w-3.5 mr-1" /> View Original
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    handleDownloadFile(presentationFile.fileId, presentationFile.originalName)
                  }
                  className="text-xs font-bold bg-white border-[var(--hackhub-ink)]/30"
                >
                  <Download className="h-3.5 w-3.5 mr-1" /> Download
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Delegation Approval Rejection Feedback Banner */}
      {isRejectedApproval && latestApproval?.rejectionReason && !isRound1Submitted && (
        <div className="rounded-xl border-2 border-rose-400 bg-rose-50 p-3.5 text-xs text-rose-900 flex items-start gap-2.5">
          <AlertCircle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
          <div>
            <p className="font-bold">Team Leader Requested Changes (Version v{latestApproval.submissionVersion})</p>
            <p className="mt-0.5">{latestApproval.rejectionReason}</p>
          </div>
        </div>
      )}

      {/* Three-Step Stepper Navigation */}
      <div className="grid grid-cols-3 gap-2">
        {[
          { num: 1 as const, label: "Project Idea", done: isTitleValid },
          { num: 2 as const, label: "Supporting Documents", done: hasPresentation },
          { num: 3 as const, label: "Review & Submit", done: isRound1Submitted },
        ].map((s) => {
          const active = step === s.num;
          return (
            <button
              key={s.num}
              type="button"
              onClick={() => setStep(s.num)}
              className={cn(
                "flex items-center gap-2 rounded-xl border-2 px-3 py-2.5 text-left transition-all",
                active
                  ? "border-[var(--hackhub-ink)] bg-[#FF6534] text-white shadow-[2px_2px_0_var(--hackhub-ink)]"
                  : "border-[var(--hackhub-ink)]/20 bg-slate-50 text-[var(--hackhub-ink)] hover:bg-slate-100"
              )}
            >
              <span
                className={cn(
                  "flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-extrabold border",
                  active
                    ? "bg-white text-[#FF6534] border-white"
                    : s.done
                    ? "bg-emerald-500 text-white border-emerald-600"
                    : "bg-white text-slate-600 border-slate-300"
                )}
              >
                {s.done && !active ? "✓" : s.num}
              </span>
              <div className="min-w-0">
                <p className={cn("text-[10px] font-bold uppercase opacity-80", active ? "text-white" : "text-slate-500")}>
                  Step {s.num}
                </p>
                <p className="text-xs font-extrabold truncate">{s.label}</p>
              </div>
            </button>
          );
        })}
      </div>

      {/* ========================================================
          STEP 1 — PROJECT IDEA
      ======================================================== */}
      {step === 1 && (
        <div className="space-y-4 rounded-xl border-2 border-slate-200 bg-slate-50/60 p-4 sm:p-5">
          <div className="flex items-center justify-between border-b border-slate-200 pb-2.5">
            <div>
              <span className="font-extrabold text-xs uppercase tracking-wider text-[var(--hackhub-ink)]">
                Step 1 — Project Idea
              </span>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Identify your project concisely. Full problem, solution, innovation, and tech stack details go in your presentation upload in Step 2.
              </p>
            </div>
            <Badge tone="primary" className="text-[10px] shrink-0">PPT-First</Badge>
          </div>

          {/* Assigned Problem Statement Reference */}
          {(Boolean(team?.assignedProblem && typeof team.assignedProblem === "object") || Boolean(data.problem)) && (
            <div className="rounded-lg border border-blue-200 bg-blue-50/80 p-3 text-xs text-blue-900 space-y-1">
              <div className="flex items-center justify-between font-bold">
                <span className="flex items-center gap-1.5 text-blue-950">
                  <FileText className="h-3.5 w-3.5 text-blue-600" />
                  Assigned Problem Statement: {(team?.assignedProblem as any)?.code || (data.problem as any)?.problemId || "PS"}
                </span>
                {((team?.assignedProblem as any)?.domain || (data.problem as any)?.domain) && (
                  <span className="text-[10px] bg-blue-100 text-blue-800 px-2 py-0.5 rounded-full">
                    {(team?.assignedProblem as any)?.domain || (data.problem as any)?.domain}
                  </span>
                )}
              </div>
              <p className="font-semibold text-blue-950">{(team?.assignedProblem as any)?.title || data.problem?.title}</p>
            </div>
          )}

          <div>
            <div className="flex items-center justify-between">
              <Label htmlFor="r1-title" className="font-bold text-[11px] uppercase tracking-wider text-[var(--hackhub-ink)]">
                Project Title *
              </Label>
              <span
                className={cn(
                  "text-[11px] font-mono font-bold",
                  title.trim().length > maxTitleLength ? "text-rose-600" : "text-slate-500"
                )}
              >
                {title.length} / {maxTitleLength}
              </span>
            </div>
            <Input
              id="r1-title"
              placeholder="e.g. EcoRoute — AI Dynamic Routing for Clean Logistics"
              value={title}
              disabled={isFormReadOnly}
              onChange={(e) => setTitle(e.target.value)}
              className="mt-1 border-2 border-[var(--hackhub-ink)]/20 rounded-xl text-xs sm:text-sm font-medium bg-white"
            />
            {title.trim().length > maxTitleLength && (
              <p className="mt-1 text-[11px] text-rose-600 font-semibold">
                Project Title exceeds maximum allowed length of {maxTitleLength} characters.
              </p>
            )}
          </div>

          <div>
            <div className="flex items-center justify-between">
              <Label htmlFor="r1-explanation" className="font-bold text-[11px] uppercase tracking-wider text-[var(--hackhub-ink)]">
                Additional Project Explanation
              </Label>
              <Badge tone="muted" className="text-[10px]">Optional</Badge>
            </div>
            <Textarea
              id="r1-explanation"
              rows={4}
              placeholder="Optional supplementary notes or executive context not already detailed in your presentation slides..."
              value={description}
              disabled={isFormReadOnly}
              onChange={(e) => setDescription(e.target.value)}
              className="mt-1 border-2 border-[var(--hackhub-ink)]/20 rounded-xl text-xs sm:text-sm font-medium bg-white"
            />
            <p className="mt-1 text-[11px] text-slate-500">
              No need to duplicate your Problem Statement, Solution, Innovation, or Tech Stack here — upload your PPT/PPTX/PDF in Step 2.
            </p>
          </div>

          {presentationFile?.fileId && (
            <div className="rounded-xl border border-emerald-300 bg-white p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">
                  Team Presentation File (v{(presentationFile as any).documentVersion || currentRoundVersion})
                </p>
                <p className="font-bold text-[var(--hackhub-ink)] truncate">
                  {presentationFile.originalName} ({presentationFile.fileType?.toUpperCase()} ·{" "}
                  {formatFileSize(presentationFile.sizeBytes)})
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    handlePreviewFile(
                      presentationFile.fileId,
                      presentationFile.originalName,
                      presentationFile.mimeType,
                      presentationFile.extraction?.extractedText,
                      presentationFile.extraction?.warnings,
                      {
                        fileType: presentationFile.fileType,
                        sizeBytes: presentationFile.sizeBytes,
                        uploadedAt: presentationFile.uploadedAt,
                        uploadedByName: (presentationFile as any).uploadedByName,
                        documentVersion: (presentationFile as any).documentVersion || currentRoundVersion,
                      }
                    )
                  }
                  className="text-xs font-bold bg-white border-[var(--hackhub-ink)]/30"
                >
                  <Eye className="h-3.5 w-3.5 mr-1" /> Preview
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    handleDownloadFile(presentationFile.fileId, presentationFile.originalName)
                  }
                  className="text-xs font-bold bg-white border-[var(--hackhub-ink)]/30"
                >
                  <Download className="h-3.5 w-3.5 mr-1" /> Download
                </Button>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            {canEdit && !isFormReadOnly ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => handleSaveStep1Draft(false)}
                disabled={saveDraftMut.isPending || !isTitleValid}
                className="border-2 border-[var(--hackhub-ink)] bg-white rounded-full font-bold text-xs px-4"
              >
                {saveDraftMut.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" /> : <Save className="h-3.5 w-3.5 mr-1.5" />}
                Save Draft
              </Button>
            ) : (
              <div />
            )}
            <Button
              type="button"
              onClick={() => (canEdit && !isFormReadOnly && isTitleValid ? handleSaveStep1Draft(true) : setStep(2))}
              disabled={saveDraftMut.isPending}
              className="bg-[#FF6534] hover:bg-[#E55729] text-white border-2 border-[var(--hackhub-ink)] rounded-full font-bold text-xs px-5 shadow-[2px_2px_0_var(--hackhub-ink)]"
            >
              Next: Supporting Documents <ArrowRight className="h-3.5 w-3.5 ml-1.5" />
            </Button>
          </div>
        </div>
      )}

      {/* ========================================================
          STEP 2 — SUPPORTING DOCUMENTS (PPT/PDF FIRST)
      ======================================================== */}
      {step === 2 && (
        <div className="space-y-5">
          {/* A. Mandatory Idea Presentation Upload */}
          <div className="rounded-xl border-2 border-[var(--hackhub-ink)]/20 bg-white p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div>
                <div className="flex items-center gap-2">
                  <Presentation className="h-4 w-4 text-[#FF6534]" />
                  <h4 className="font-extrabold text-sm text-[var(--hackhub-ink)] font-[var(--font-display)]">
                    Upload Idea Presentation
                  </h4>
                  <Badge tone="primary" className="text-[10px]">Mandatory</Badge>
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  Upload your project idea presentation for initial evaluation.
                </p>
              </div>
              <span className="text-[11px] font-mono font-bold text-slate-500">
                {allowedFileTypes.map((t) => t.toUpperCase()).join(", ")} · Max {maxFileSizeMb} MB
              </span>
            </div>

            <input
              ref={presInputRef}
              type="file"
              accept={allowedFileTypes.map((t) => `.${t}`).join(",")}
              className="hidden"
              onChange={(e) => handlePresentationSelect(e.target.files?.[0] || null)}
            />

            {/* Uploaded file display OR dropzone */}
            {presentationFile?.fileId ? (
              <div className="rounded-xl border-2 border-emerald-400 bg-emerald-50/50 p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border-2 border-emerald-500 bg-white text-emerald-700 font-extrabold text-xs uppercase">
                      {presentationFile.fileType || "DECK"}
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-extrabold text-[var(--hackhub-ink)] truncate">
                        {presentationFile.originalName}
                      </p>
                      <p className="text-[11px] text-slate-600 font-mono">
                        {formatFileSize(presentationFile.sizeBytes)} · v
                        {(presentationFile as any).documentVersion || currentRoundVersion}
                        {(presentationFile as any).uploadedByName
                          ? ` · By ${(presentationFile as any).uploadedByName}`
                          : ""}
                        {presentationFile.uploadedAt
                          ? ` · ${new Date(presentationFile.uploadedAt).toLocaleString()}`
                          : ""}{" "}
                        ·{" "}
                        {presentationFile.extraction?.status === "completed"
                          ? `AI text extracted (${presentationFile.extraction.pageCount} slide/pages)`
                          : presentationFile.extraction?.status === "unsupported_ocr"
                          ? "Original stored (scanned/OCR unavailable)"
                          : presentationFile.extraction?.status === "partial"
                          ? `Partial extraction (${presentationFile.extraction.pageCount} slide/pages) · Original preserved`
                          : "Original stored securely"}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        handlePreviewFile(
                          presentationFile.fileId,
                          presentationFile.originalName,
                          presentationFile.mimeType,
                          presentationFile.extraction?.extractedText,
                          presentationFile.extraction?.warnings,
                          {
                            fileType: presentationFile.fileType,
                            sizeBytes: presentationFile.sizeBytes,
                            uploadedAt: presentationFile.uploadedAt,
                            uploadedByName: (presentationFile as any).uploadedByName,
                            documentVersion:
                              (presentationFile as any).documentVersion || currentRoundVersion,
                          }
                        )
                      }
                      className="text-xs font-bold bg-white border-[var(--hackhub-ink)]/30"
                    >
                      <Eye className="h-3.5 w-3.5 mr-1" /> Preview
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        handleDownloadFile(presentationFile.fileId, presentationFile.originalName)
                      }
                      className="text-xs font-bold bg-white border-[var(--hackhub-ink)]/30"
                    >
                      <Download className="h-3.5 w-3.5 mr-1" /> Download
                    </Button>
                    {!isFormReadOnly && (
                      <>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => presInputRef.current?.click()}
                          disabled={uploadPresMut.isPending}
                          className="text-xs font-bold bg-white border-[var(--hackhub-ink)]/30"
                        >
                          <RefreshCw className="h-3.5 w-3.5 mr-1" /> Replace
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={handleRemovePresentation}
                          disabled={removePresMut.isPending}
                          className="text-xs font-bold bg-white text-rose-700 border-rose-300 hover:bg-rose-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </>
                    )}
                  </div>
                </div>

                {presentationFile.extraction?.warnings && presentationFile.extraction.warnings.length > 0 && (
                  <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
                    {presentationFile.extraction.warnings[0]}
                  </div>
                )}
              </div>
            ) : (
              <div
                onClick={() => !isFormReadOnly && presInputRef.current?.click()}
                className={cn(
                  "rounded-xl border-2 border-dashed p-6 text-center transition-all",
                  isFormReadOnly
                    ? "border-slate-300 bg-slate-50 cursor-not-allowed opacity-70"
                    : "border-[#FF6534]/60 bg-orange-50/40 hover:bg-orange-50/70 cursor-pointer"
                )}
              >
                <UploadCloud className="h-8 w-8 mx-auto text-[#FF6534] mb-2" />
                <p className="text-sm font-extrabold text-[var(--hackhub-ink)]">
                  Click to upload your Idea Presentation
                </p>
                <p className="text-xs text-slate-600 mt-1">
                  Accepted formats: <strong>{allowedFileTypes.map((t) => `.${t}`).join(", ")}</strong> (max {maxFileSizeMb} MB). External URLs alone are not accepted.
                </p>
                {!isFormReadOnly && (
                  <Button
                    type="button"
                    size="sm"
                    disabled={uploadPresMut.isPending}
                    className="mt-3 bg-[#FF6534] hover:bg-[#E55729] text-white border-2 border-[var(--hackhub-ink)] rounded-full font-bold text-xs"
                  >
                    {uploadPresMut.isPending ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" /> Uploading ({uploadProgress}%)
                      </>
                    ) : (
                      "Choose PPT / PPTX / PDF File"
                    )}
                  </Button>
                )}
              </div>
            )}

            {uploadPresMut.isPending && uploadProgress > 0 && (
              <div className="space-y-1">
                <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                  <div
                    className="h-full bg-[#FF6534] transition-all duration-200"
                    style={{ width: `${uploadProgress}%` }}
                  />
                </div>
                <p className="text-[11px] text-slate-500 font-mono">Uploading & verifying presentation content... {uploadProgress}%</p>
              </div>
            )}

            {uploadError && (
              <div className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-800 flex items-center gap-2">
                <AlertCircle className="h-4 w-4 text-rose-600 shrink-0" />
                <span>{uploadError}</span>
              </div>
            )}

            {/* B. Presentation Content Requirements Checklist */}
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2.5">
              <div className="flex items-center gap-2">
                <CheckSquare className="h-4 w-4 text-[#FF6534]" />
                <h5 className="text-xs font-extrabold uppercase tracking-wider text-[var(--hackhub-ink)]">
                  Presentation Content Requirements
                </h5>
              </div>
              <p className="text-[11px] text-slate-600">
                Your presentation should clearly explain the problem, your proposed solution, its uniqueness, technical feasibility and expected impact.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1">
                {CONTENT_CHECKLIST.map((topic, idx) => (
                  <div key={topic} className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                    <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-white border border-slate-300 text-[10px] font-bold text-slate-600">
                      {idx + 1}
                    </span>
                    <span>{topic}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* C. Optional Supporting Documents & References */}
          <div className="rounded-xl border-2 border-slate-200 bg-slate-50/70 p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-2.5">
              <div>
                <h4 className="font-extrabold text-xs uppercase tracking-wider text-[var(--hackhub-ink)]">
                  Optional Supporting Documents & References
                </h4>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Attach architecture diagrams, technical design notes, research PDFs, or reference URLs if helpful.
                </p>
              </div>
              <Badge tone="muted" className="text-[10px]">Optional</Badge>
            </div>

            {!isFormReadOnly && (
              <div className="flex flex-col sm:flex-row gap-2">
                <Select
                  value={supportingCategory}
                  onChange={(e) => setSupportingCategory(e.target.value as SupportingDocCategory)}
                  className="sm:w-64 text-xs bg-white border-[var(--hackhub-ink)]/20"
                >
                  {Object.entries(CATEGORY_LABELS).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </Select>
                <input
                  ref={supInputRef}
                  type="file"
                  accept=".pdf,.ppt,.pptx,.png,.jpg,.jpeg,.webp"
                  className="hidden"
                  onChange={(e) => handleSupportingSelect(e.target.files?.[0] || null)}
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={uploadSupMut.isPending}
                  onClick={() => supInputRef.current?.click()}
                  className="border-2 border-[var(--hackhub-ink)] bg-white text-xs font-bold"
                >
                  {uploadSupMut.isPending ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" /> Uploading ({supportingProgress}%)
                    </>
                  ) : (
                    <>
                      <Plus className="h-3.5 w-3.5 mr-1.5" /> Attach Supporting File
                    </>
                  )}
                </Button>
              </div>
            )}

            {supportingDocs.length > 0 && (
              <div className="space-y-2">
                {supportingDocs.map((doc) => (
                  <div
                    key={doc.fileId}
                    className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <FileText className="h-4 w-4 text-slate-500 shrink-0" />
                      <div className="min-w-0">
                        <p className="font-bold text-[var(--hackhub-ink)] truncate">{doc.originalName}</p>
                        <p className="text-[10px] text-slate-500">
                          {CATEGORY_LABELS[doc.category] || "Document"} · {formatFileSize(doc.sizeBytes)}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          handlePreviewFile(
                            doc.fileId,
                            doc.originalName,
                            doc.mimeType,
                            undefined,
                            undefined,
                            {
                              sizeBytes: doc.sizeBytes,
                              uploadedAt: doc.uploadedAt,
                              uploadedByName: (doc as any).uploadedByName,
                            }
                          )
                        }
                        className="h-7 px-2 text-[11px]"
                        title="Preview supporting document"
                      >
                        <Eye className="h-3 w-3" />
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => handleDownloadFile(doc.fileId, doc.originalName)}
                        className="h-7 px-2 text-[11px]"
                        title="Download supporting document"
                      >
                        <Download className="h-3 w-3" />
                      </Button>
                      {!isFormReadOnly && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => handleRemoveSupportingDoc(doc.fileId)}
                          className="h-7 px-2 text-[11px] text-rose-700 border-rose-200 hover:bg-rose-50"
                        >
                          <Trash2 className="h-3 w-3" />
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* External Reference URLs (Optional) */}
            <div className="space-y-2 pt-2 border-t border-slate-200">
              <Label className="text-[11px] font-bold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
                <Link2 className="h-3.5 w-3.5" /> Supporting Reference URLs (Optional)
              </Label>
              {!isFormReadOnly && (
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                  <Input
                    placeholder="Label (e.g. Figma Architecture)"
                    value={newRefLabel}
                    onChange={(e) => setNewRefLabel(e.target.value)}
                    className="sm:col-span-4 text-xs bg-white"
                  />
                  <Input
                    placeholder="https://..."
                    value={newRefUrl}
                    onChange={(e) => setNewRefUrl(e.target.value)}
                    className="sm:col-span-6 text-xs font-mono bg-white"
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={handleAddExternalReference}
                    className="sm:col-span-2 text-xs font-bold bg-white border-[var(--hackhub-ink)]"
                  >
                    Add
                  </Button>
                </div>
              )}
              {externalRefs.length > 0 && (
                <div className="space-y-1.5">
                  {externalRefs.map((ref, idx) => (
                    <div
                      key={`${ref.url}-${idx}`}
                      className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs"
                    >
                      <div className="min-w-0">
                        <span className="font-bold text-slate-800 mr-2">{ref.label}:</span>
                        <a
                          href={ref.url}
                          target="_blank"
                          rel="noreferrer"
                          className="font-mono text-blue-700 hover:underline truncate"
                        >
                          {ref.url}
                        </a>
                      </div>
                      {!isFormReadOnly && (
                        <button
                          type="button"
                          onClick={() => handleRemoveExternalRef(idx)}
                          className="text-rose-600 hover:text-rose-800 p-1"
                          aria-label="Remove reference"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 pt-1">
            <Button
              type="button"
              variant="outline"
              onClick={() => setStep(1)}
              className="border-2 border-[var(--hackhub-ink)] bg-white rounded-full font-bold text-xs px-4"
            >
              <ArrowLeft className="h-3.5 w-3.5 mr-1.5" /> Back: Project Idea
            </Button>
            <Button
              type="button"
              onClick={() => setStep(3)}
              className="bg-[#FF6534] hover:bg-[#E55729] text-white border-2 border-[var(--hackhub-ink)] rounded-full font-bold text-xs px-5 shadow-[2px_2px_0_var(--hackhub-ink)]"
            >
              Next: Review & Submit <ArrowRight className="h-3.5 w-3.5 ml-1.5" />
            </Button>
          </div>
        </div>
      )}

      {/* ========================================================
          STEP 3 — REVIEW & SUBMIT
      ======================================================== */}
      {step === 3 && (
        <div className="space-y-5 rounded-xl border-2 border-slate-200 bg-slate-50/70 p-4 sm:p-5">
          <div className="flex items-center justify-between border-b border-slate-200 pb-2.5">
            <div>
              <span className="font-extrabold text-xs uppercase tracking-wider text-[var(--hackhub-ink)]">
                Step 3 — Review & Submit
              </span>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Verify your project title, uploaded presentation, supporting documents, and submission authorization before finalizing.
              </p>
            </div>
          </div>

          {/* Summary Grid */}
          <div className="space-y-3">
            {/* Project Details Summary */}
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Project Details
                </span>
                {!isFormReadOnly && (
                  <button
                    type="button"
                    onClick={() => setStep(1)}
                    className="text-xs font-bold text-[#FF6534] hover:underline"
                  >
                    Edit Project Details
                  </button>
                )}
              </div>
              <p className="text-sm font-extrabold text-[var(--hackhub-ink)]">
                {title.trim() || <span className="text-rose-600 italic">Missing Project Title</span>}
              </p>
              {description.trim() && (
                <p className="text-xs text-slate-600 whitespace-pre-wrap">{description.trim()}</p>
              )}
            </div>

            {/* Presentation File Summary */}
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Mandatory Idea Presentation
                </span>
                {!isFormReadOnly && (
                  <button
                    type="button"
                    onClick={() => setStep(2)}
                    className="text-xs font-bold text-[#FF6534] hover:underline"
                  >
                    Replace Presentation
                  </button>
                )}
              </div>
              {presentationFile?.fileId ? (
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-[var(--hackhub-ink)] truncate">
                        {presentationFile.originalName}
                      </p>
                      <p className="text-[11px] text-slate-500 font-mono uppercase">
                        {presentationFile.fileType} · {formatFileSize(presentationFile.sizeBytes)} · v
                        {(presentationFile as any).documentVersion || currentRoundVersion}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        handlePreviewFile(
                          presentationFile.fileId,
                          presentationFile.originalName,
                          presentationFile.mimeType,
                          presentationFile.extraction?.extractedText,
                          presentationFile.extraction?.warnings,
                          {
                            fileType: presentationFile.fileType,
                            sizeBytes: presentationFile.sizeBytes,
                            uploadedAt: presentationFile.uploadedAt,
                            uploadedByName: (presentationFile as any).uploadedByName,
                            documentVersion:
                              (presentationFile as any).documentVersion || currentRoundVersion,
                          }
                        )
                      }
                      className="text-xs font-bold"
                    >
                      <Eye className="h-3.5 w-3.5 mr-1" /> Preview
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        handleDownloadFile(presentationFile.fileId, presentationFile.originalName)
                      }
                      className="text-xs font-bold"
                    >
                      <Download className="h-3.5 w-3.5 mr-1" /> Download
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-2 text-xs text-rose-700 font-semibold">
                  <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" />
                  <span>No presentation uploaded yet. A PPT, PPTX, or PDF file is required to submit Round 1.</span>
                </div>
              )}
            </div>

            {/* Supporting Documents & References */}
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Optional Supporting Documents & References ({supportingDocs.length + externalRefs.length})
                </span>
                {!isFormReadOnly && (supportingDocs.length > 0 || externalRefs.length > 0) && (
                  <button
                    type="button"
                    onClick={() => setStep(2)}
                    className="text-xs font-bold text-[#FF6534] hover:underline"
                  >
                    Manage / Remove Optional Documents
                  </button>
                )}
              </div>
              {supportingDocs.length === 0 && externalRefs.length === 0 ? (
                <p className="text-xs text-slate-500">No optional supporting documents attached.</p>
              ) : (
                <div className="space-y-1.5 text-xs">
                  {supportingDocs.map((d) => (
                    <div key={d.fileId} className="flex items-center justify-between">
                      <span className="font-medium text-slate-700 truncate">
                        {d.originalName} ({CATEGORY_LABELS[d.category] || "Document"})
                      </span>
                      {!isFormReadOnly && (
                        <button
                          type="button"
                          onClick={() => handleRemoveSupportingDoc(d.fileId)}
                          className="text-rose-600 text-[11px] font-bold hover:underline"
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  ))}
                  {externalRefs.map((r, i) => (
                    <div key={`${r.url}-${i}`} className="flex items-center justify-between">
                      <span className="text-blue-700 font-mono truncate">{r.label}: {r.url}</span>
                      {!isFormReadOnly && (
                        <button
                          type="button"
                          onClick={() => handleRemoveExternalRef(i)}
                          className="text-rose-600 text-[11px] font-bold hover:underline"
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Owner & Authorization Status */}
            <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Submission Owner & Authorization Status
                </p>
                <p className="font-bold text-[var(--hackhub-ink)] mt-0.5 flex items-center gap-1.5">
                  {isLeader ? (
                    <>
                      <Crown className="h-3.5 w-3.5 text-amber-600" />
                      Team Leader ({leaderName}) — Direct Submission Authority
                    </>
                  ) : isDelegated ? (
                    <>
                      <ShieldCheck className="h-3.5 w-3.5 text-blue-600" />
                      Delegated Member —{" "}
                      {isApprovedForCurrentVersion
                        ? `Approved v${currentRoundVersion} by ${approvedByName}${
                            approvedAtDisplay ? ` (${new Date(approvedAtDisplay).toLocaleString()})` : ""
                          }`
                        : isInvalidatedApproval
                        ? `Approval Invalidated — ${invalidationReason}`
                        : isAwaitingApproval
                        ? "Pending Team Leader Approval"
                        : isRejectedApproval
                        ? "Rejected — Fresh Approval Needed"
                        : "Requires Team Leader Approval Before Submit"}
                    </>
                  ) : (
                    <>
                      <ShieldAlert className="h-3.5 w-3.5 text-amber-600" />
                      Read-Only Member — Controlled by Team Leader ({leaderName})
                    </>
                  )}
                </p>
              </div>
              <Badge
                tone={
                  isRound1Submitted
                    ? "success"
                    : isLeader || isApprovedForCurrentVersion
                    ? "success"
                    : isInvalidatedApproval || isRejectedApproval
                    ? "danger"
                    : isAwaitingApproval
                    ? "warning"
                    : "muted"
                }
                className="text-[10px] self-start sm:self-center"
              >
                {isRound1Submitted
                  ? "Submitted"
                  : isLeader
                  ? "Authorized"
                  : isApprovedForCurrentVersion
                  ? "Approved"
                  : isInvalidatedApproval
                  ? "Invalidated"
                  : isRejectedApproval
                  ? "Rejected"
                  : isAwaitingApproval
                  ? "Pending"
                  : isDelegated
                  ? "Not Requested"
                  : "No Submit Access"}
              </Badge>
            </div>
          </div>

          {/* Step 3 Footer Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setStep(2)}
              className="border-2 border-[var(--hackhub-ink)] bg-white rounded-full font-bold text-xs px-4"
            >
              <ArrowLeft className="h-3.5 w-3.5 mr-1.5" /> Back: Documents
            </Button>

            {isLocked ? (
              <div className="text-xs font-bold text-amber-800 flex items-center gap-1.5">
                <Lock className="h-3.5 w-3.5" /> {effectiveLockReason || "Submission window locked"}
              </div>
            ) : !canEdit ? (
              <div className="text-xs font-bold text-amber-900 flex items-center gap-1.5">
                <Lock className="h-3.5 w-3.5" /> Ask Team Leader ({leaderName}) to submit or grant delegated access.
              </div>
            ) : isLeader ? (
              <div className="flex flex-wrap items-center gap-2.5">
                {!isFormReadOnly && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => handleSaveStep1Draft(false)}
                    disabled={saveDraftMut.isPending}
                    className="border-2 border-[var(--hackhub-ink)] bg-white rounded-full font-bold text-xs px-5"
                  >
                    <Save className="h-3.5 w-3.5 mr-1.5" /> Save Draft
                  </Button>
                )}
                {(!isRound1Submitted || resubmitEditMode) && (
                  <Button
                    type="button"
                    onClick={() => setConfirmSubmitOpen(true)}
                    disabled={!isTitleValid || !hasPresentation || submitMut.isPending}
                    className="bg-[#FF6534] hover:bg-[#E55729] text-white border-2 border-[var(--hackhub-ink)] rounded-full font-bold text-xs px-6 shadow-[2px_2px_0_var(--hackhub-ink)]"
                  >
                    <Send className="h-3.5 w-3.5 mr-1.5" />
                    Confirm Submission
                  </Button>
                )}
              </div>
            ) : (
              /* Delegated Member Actions */
              <div className="flex flex-wrap items-center gap-2.5">
                {!isFormReadOnly && !isApprovedForCurrentVersion && (
                  <>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => handleSaveStep1Draft(false)}
                      disabled={saveDraftMut.isPending}
                      className="border-2 border-[var(--hackhub-ink)] bg-white rounded-full font-bold text-xs px-4"
                    >
                      <Save className="h-3.5 w-3.5 mr-1.5" /> Save Draft
                    </Button>
                    <Button
                      type="button"
                      onClick={handleRequestApproval}
                      disabled={!isTitleValid || !hasPresentation || requestApprovalMut.isPending || isAwaitingApproval}
                      className="bg-[#FF6534] hover:bg-[#E55729] text-white border-2 border-[var(--hackhub-ink)] rounded-full font-bold text-xs px-5 shadow-[2px_2px_0_var(--hackhub-ink)]"
                    >
                      {requestApprovalMut.isPending ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />
                      ) : (
                        <Clock className="h-3.5 w-3.5 mr-1.5" />
                      )}
                      {isAwaitingApproval
                        ? "Awaiting Team Leader Approval"
                        : isInvalidatedApproval || isRejectedApproval
                        ? "Request Fresh Team Leader Approval"
                        : "Request Team Leader Approval"}
                    </Button>
                  </>
                )}

                {isApprovedForCurrentVersion && (!isRound1Submitted || resubmitEditMode) && (
                  <Button
                    type="button"
                    onClick={() => setConfirmSubmitOpen(true)}
                    disabled={submitMut.isPending}
                    className="bg-emerald-600 hover:bg-emerald-700 text-white border-2 border-[var(--hackhub-ink)] rounded-full font-bold text-xs px-6 shadow-[2px_2px_0_var(--hackhub-ink)]"
                  >
                    <Send className="h-3.5 w-3.5 mr-1.5" /> Submit Approved Version
                  </Button>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Confirmation Dialog */}
      <Dialog
        open={confirmSubmitOpen && (isLeader || isApprovedForCurrentVersion)}
        onClose={() => setConfirmSubmitOpen(false)}
        title="Confirm Round 1 Idea Submission"
        description="Please review and explicitly confirm your submission before locking this version."
      >
        <div className="space-y-4 pt-2">
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900 space-y-1.5">
            <p className="font-bold flex items-center gap-1.5">
              <Sparkles className="h-4 w-4 text-amber-600" /> Ready for Official Round 1 Screening
            </p>
            <p>
              Project Title: <strong>{title.trim() || "Untitled"}</strong>
            </p>
            <p>
              Presentation: <strong>{presentationFile?.originalName || "None"}</strong> ({presentationFile?.fileType?.toUpperCase()})
            </p>
            <p className="text-[11px] text-amber-800">
              {isLeader
                ? "Submitting directly as Team Leader."
                : isApprovedForCurrentVersion
                ? `Submitting approved version v${currentRoundVersion} (approved by ${approvedByName}) on behalf of your team.`
                : "Approval is not currently valid for this version. Please request fresh Team Leader approval."}
            </p>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setConfirmSubmitOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={handleConfirmFinalSubmit}
              disabled={submitMut.isPending}
              className="bg-[#FF6534] hover:bg-[#E55729] text-white font-bold"
            >
              {submitMut.isPending ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin mr-1.5" /> Submitting...
                </>
              ) : (
                <>
                  <Send className="h-4 w-4 mr-1.5" /> Confirm & Submit Idea
                </>
              )}
            </Button>
          </div>
        </div>
      </Dialog>

      {/* Presentation Preview Modal */}
      <Dialog
        open={previewOpen}
        onClose={() => {
          setPreviewOpen(false);
          if (previewUrl) URL.revokeObjectURL(previewUrl);
          setPreviewUrl(null);
        }}
        title={previewMeta?.name || "Original Submission Document"}
        description="View or download the original team submission document."
      >
        <div className="space-y-3 pt-2 max-h-[75vh] overflow-y-auto">
          {previewMeta && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
              <div className="min-w-0 space-y-0.5">
                <p className="font-extrabold text-[var(--hackhub-ink)] truncate">
                  {previewMeta.name}
                </p>
                <p className="text-[11px] text-slate-500 font-mono">
                  {(previewMeta.fileType || previewMeta.mimeType || "DOCUMENT").toUpperCase()}
                  {previewMeta.sizeBytes ? ` · ${formatFileSize(previewMeta.sizeBytes)}` : ""}
                  {previewMeta.documentVersion ? ` · v${previewMeta.documentVersion}` : ""}
                  {previewMeta.uploadedByName ? ` · Uploaded by ${previewMeta.uploadedByName}` : ""}
                  {previewMeta.uploadedAt
                    ? ` · ${new Date(previewMeta.uploadedAt).toLocaleString()}`
                    : ""}
                </p>
              </div>
              {previewMeta.fileId && (
                <Button
                  type="button"
                  size="sm"
                  onClick={() => handleDownloadFile(previewMeta.fileId, previewMeta.name)}
                  className="bg-[#FF6534] hover:bg-[#E55729] text-white font-bold text-xs shrink-0"
                >
                  <Download className="h-3.5 w-3.5 mr-1.5" /> Download Original
                </Button>
              )}
            </div>
          )}

          {previewLoading ? (
            <div className="py-10 flex justify-center">
              <Loader2 className="h-6 w-6 animate-spin text-slate-500" />
            </div>
          ) : previewMeta?.mimeType === "application/pdf" && previewUrl ? (
            <iframe
              src={previewUrl}
              title={previewMeta.name}
              className="w-full h-[55vh] rounded-xl border border-slate-200"
            />
          ) : previewMeta?.mimeType?.startsWith("image/") && previewUrl ? (
            <div className="rounded-xl border border-slate-200 bg-white p-2 flex justify-center">
              <img
                src={previewUrl}
                alt={previewMeta.name}
                className="max-h-[55vh] rounded-lg object-contain"
              />
            </div>
          ) : (
            <div className="space-y-3">
              <div className="rounded-xl border-2 border-blue-200 bg-blue-50/70 p-4 text-xs text-blue-950 space-y-2">
                <div className="flex items-start gap-2.5">
                  <Presentation className="h-5 w-5 text-blue-600 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p className="font-extrabold">
                      Original Presentation File Ready for Download
                    </p>
                    <p className="leading-relaxed text-blue-900">
                      Browsers cannot natively render binary{" "}
                      <strong>.{(previewMeta?.fileType || "ppt/pptx").toLowerCase()}</strong>{" "}
                      slide decks inline. Use <strong>Download Original</strong> above to view the
                      authentic uploaded slides, diagrams, and formatting locally.
                    </p>
                  </div>
                </div>
              </div>

              {previewMeta?.extractedText && (
                <details className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
                  <summary className="cursor-pointer font-bold text-slate-700">
                    View AI-Extracted Text (Stored Separately for Evaluation Only)
                  </summary>
                  <div className="mt-2 pt-2 border-t border-slate-200 font-mono whitespace-pre-wrap text-slate-700 max-h-[35vh] overflow-y-auto">
                    {previewMeta.extractedText}
                  </div>
                </details>
              )}
            </div>
          )}
        </div>
      </Dialog>
    </div>
  );
}
