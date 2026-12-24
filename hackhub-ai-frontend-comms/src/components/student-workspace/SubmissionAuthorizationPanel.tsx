import { useState } from "react";
import {
  ShieldCheck,
  ShieldAlert,
  Users,
  Clock,
  CheckCircle2,
  XCircle,
  History,
  Crown,
  Lock,
  Download,
  Eye,
  Loader2,
  UserCheck,
  UserX,
  Send,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Textarea } from "@/components/ui/Textarea";
import { Dialog } from "@/components/ui/Dialog";
import { cn } from "@/lib/utils";
import { submissionsApi } from "@/api/submissions";
import {
  useSubmissionAccessRoster,
  useGrantSubmissionAccess,
  useRevokeSubmissionAccess,
  useSubmissionApprovals,
  useRequestSubmissionApproval,
  useApproveSubmissionRequest,
  useRejectSubmissionRequest,
  useSubmitProject,
} from "@/hooks/useSubmissions";
import { useInvalidateWorkspace } from "@/hooks/useStudentWorkspace";
import { useToast } from "@/hooks/useToast";
import type { StudentWorkspaceData } from "@/api/studentWorkspace";
import type { SubmissionAuditEntry, SubmissionVersion } from "@/types";
import { PresentationPreviewModal, type PreviewFileTarget } from "./PresentationPreviewModal";
import { resolveRoundAuthorizationState } from "./roundDelegationAuthorization";

interface SubmissionAuthorizationPanelProps {
  data: StudentWorkspaceData;
  selectedRoundNumber: number;
  onOpenHistory?: () => void;
}

export function SubmissionAuthorizationPanel({
  data,
  selectedRoundNumber,
}: SubmissionAuthorizationPanelProps) {
  const hackathonId = data.hackathon._id;
  const team = data.team;
  const submission = data.submission;
  const auth = data.submissionAuthorization;
  const { toast } = useToast();
  const invalidateWorkspace = useInvalidateWorkspace();

  const isLeaderFallback = Boolean(auth?.isLeader ?? data.isLeader);
  const leaderNameFallback = auth?.leaderName || team?.leader?.name || "Team Leader";

  const [accessModalOpen, setAccessModalOpen] = useState(false);
  const [approvalsModalOpen, setApprovalsModalOpen] = useState(false);
  const [historyModalOpen, setHistoryModalOpen] = useState(false);
  const [historyTab, setHistoryTab] = useState<"audit" | "versions">("audit");
  const [auditLogs, setAuditLogs] = useState<SubmissionAuditEntry[]>([]);
  const [versions, setVersions] = useState<SubmissionVersion[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [selectedScopes, setSelectedScopes] = useState<
    Record<string, "DRAFT_AND_UPLOAD" | "SUBMIT_ROUND">
  >({});

  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [previewTarget, setPreviewTarget] = useState<PreviewFileTarget | null>(null);

  const { data: approvalsData, isLoading: approvalsLoading } = useSubmissionApprovals(
    team?._id ? hackathonId : undefined,
    selectedRoundNumber
  );

  const roundAuth = resolveRoundAuthorizationState({
    roundNumber: selectedRoundNumber,
    actorPermission: approvalsData?.actorPermission || null,
    workspaceAuthorization: auth,
    approvalSummary: approvalsData?.approvalSummary || null,
    latestRequest: approvalsData?.requests?.[0] || null,
    submission,
    isLeaderFallback,
    leaderNameFallback,
  });

  const isLeader = roundAuth.isLeader;
  const isDelegated = roundAuth.isDelegated;
  const leaderName = roundAuth.leaderName;

  const { data: rosterData, isLoading: rosterLoading } = useSubmissionAccessRoster(
    accessModalOpen || isLeader ? hackathonId : undefined,
    selectedRoundNumber
  );

  const grantMut = useGrantSubmissionAccess(hackathonId);
  const revokeMut = useRevokeSubmissionAccess(hackathonId);
  const requestMut = useRequestSubmissionApproval(hackathonId);
  const approveMut = useApproveSubmissionRequest(hackathonId);
  const rejectMut = useRejectSubmissionRequest(hackathonId);
  const submitMut = useSubmitProject(hackathonId);

  const approvalSummary = approvalsData?.approvalSummary || (auth?.roundNumber === undefined || auth?.roundNumber === selectedRoundNumber ? auth?.approvalSummary : null) || null;
  const requests = approvalsData?.requests || [];
  const pendingCount = requests.filter((r) => r.status === "awaiting_approval").length;

  const openHistoryModal = async () => {
    if (!team?._id) return;
    setHistoryModalOpen(true);
    setHistoryLoading(true);
    try {
      const [auditRes, histRes] = await Promise.all([
        submissionsApi.getAuditTrail(hackathonId, team._id, selectedRoundNumber),
        submissionsApi.getHistory(hackathonId, team._id),
      ]);
      setAuditLogs(auditRes.logs || []);
      setVersions(histRes.history || []);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to load submission history", "error");
    } finally {
      setHistoryLoading(false);
    }
  };

  const handleGrant = async (
    memberId: string,
    permissionScope: "DRAFT_AND_UPLOAD" | "SUBMIT_ROUND"
  ) => {
    try {
      await grantMut.mutateAsync({
        memberId,
        roundNumber: selectedRoundNumber,
        permissionScope,
      });
      invalidateWorkspace(hackathonId);
      toast(
        permissionScope === "SUBMIT_ROUND"
          ? "Granted Draft, Upload & Submit Round permission."
          : "Granted Draft & Upload permission.",
        "success"
      );
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to grant access", "error");
    }
  };

  const handleRevoke = async (memberId: string) => {
    try {
      await revokeMut.mutateAsync({ memberId, roundNumber: selectedRoundNumber });
      invalidateWorkspace(hackathonId);
      toast("Delegated submission access revoked.", "info");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to revoke access", "error");
    }
  };

  const handleApprove = async (requestId: string) => {
    try {
      await approveMut.mutateAsync(requestId);
      invalidateWorkspace(hackathonId);
      toast("Approved! Delegated member may now submit this version.", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to approve request", "error");
    }
  };

  const handleReject = async (requestId: string) => {
    if (!rejectReason.trim()) {
      toast("A rejection reason is required.", "error");
      return;
    }
    try {
      await rejectMut.mutateAsync({ requestId, reason: rejectReason.trim() });
      setRejectingId(null);
      setRejectReason("");
      invalidateWorkspace(hackathonId);
      toast("Approval request rejected with feedback.", "info");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to reject request", "error");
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
      toast(err instanceof Error ? err.message : "Download failed", "error");
    }
  };

  const approvalBadgeTone = (st?: string) => {
    switch (st) {
      case "approved":
      case "submitted":
        return "success";
      case "awaiting_approval":
        return "warning";
      case "rejected":
      case "invalidated":
      case "revoked":
        return "danger";
      default:
        return "muted";
    }
  };

  const effectiveStatus = roundAuth.approvalStatus;
  const isApprovedCurrent = roundAuth.isApprovedCurrent;

  const approvalStatusLabel = (st?: string) => {
    switch (st) {
      case "not_requested":
      case "draft":
        return "NOT REQUESTED";
      case "awaiting_approval":
        return "PENDING";
      case "approved":
        return isApprovedCurrent ? "APPROVED" : "INVALIDATED";
      case "rejected":
        return "REJECTED";
      case "invalidated":
        return "INVALIDATED";
      case "revoked":
        return "REVOKED";
      case "submitted":
        return "SUBMITTED";
      default:
        return (st || "not_requested").replace(/_/g, " ").toUpperCase();
    }
  };

  return (
    <div className="rounded-2xl border-2.5 border-[var(--hackhub-ink)] bg-white p-5 shadow-[3px_3px_0_var(--hackhub-ink)] space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-5 w-5 text-[#FF6534]" />
          <h3 className="font-extrabold text-base text-[var(--hackhub-ink)] font-[var(--font-display)]">
            Submission Authorization
          </h3>
        </div>
        <Badge
          tone={isLeader ? "primary" : isDelegated ? "success" : "muted"}
          className="text-[10px]"
        >
          {isLeader ? "Team Leader" : isDelegated ? "Delegated" : "Member"}
        </Badge>
      </div>

      {isLeader ? (
        <div className="space-y-2.5">
          <p className="text-xs text-slate-600 leading-relaxed">
            As Team Leader, you can submit directly, delegate Round {selectedRoundNumber} preparation to teammates, and approve delegated requests.
          </p>

          <div className="grid grid-cols-1 gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setAccessModalOpen(true)}
              className="w-full justify-between border-2 border-[var(--hackhub-ink)] bg-white hover:bg-[var(--hackhub-cream)] text-xs font-bold"
            >
              <span className="flex items-center gap-2">
                <Users className="h-4 w-4 text-[#FF6534]" />
                Manage Submission Access
              </span>
              <span className="text-[10px] text-slate-500 font-mono">
                {rosterData?.members?.filter((m) => m.permissionStatus === "granted").length || 0} granted
              </span>
            </Button>

            <Button
              type="button"
              variant="outline"
              onClick={() => setApprovalsModalOpen(true)}
              className="w-full justify-between border-2 border-[var(--hackhub-ink)] bg-white hover:bg-[var(--hackhub-cream)] text-xs font-bold"
            >
              <span className="flex items-center gap-2">
                <Clock className="h-4 w-4 text-amber-600" />
                Pending Submission Approvals
              </span>
              {pendingCount > 0 ? (
                <Badge tone="warning" className="text-[10px]">{pendingCount} awaiting</Badge>
              ) : (
                <span className="text-[10px] text-slate-500 font-mono">0 pending</span>
              )}
            </Button>

            {team?._id && (
              <Button
                type="button"
                variant="outline"
                onClick={openHistoryModal}
                className="w-full justify-between border-2 border-[var(--hackhub-ink)] bg-white hover:bg-[var(--hackhub-cream)] text-xs font-bold"
              >
                <span className="flex items-center gap-2">
                  <History className="h-4 w-4 text-slate-700" />
                  Submission History
                </span>
                <span className="text-[10px] text-slate-500 font-mono">v{submission?.version || 1}</span>
              </Button>
            )}
          </div>
        </div>
      ) : isDelegated ? (
        <div className="space-y-3 text-xs">
          <div
            className={cn(
              "rounded-xl border p-3 space-y-1",
              roundAuth.uiCase === "submit_approved"
                ? "border-emerald-200 bg-emerald-50/70"
                : "border-blue-200 bg-blue-50/70"
            )}
          >
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <p
                className={cn(
                  "font-bold",
                  roundAuth.uiCase === "submit_approved" ? "text-emerald-950" : "text-blue-950"
                )}
              >
                {roundAuth.accessHeadline}
              </p>
              <Badge
                tone={roundAuth.hasSubmitPermission ? "success" : "primary"}
                className="text-[10px]"
              >
                {roundAuth.permissionScope === "SUBMIT_ROUND"
                  ? "SUBMIT_ROUND"
                  : "DRAFT_AND_UPLOAD"}
              </Badge>
            </div>
            <p
              className={cn(
                roundAuth.uiCase === "submit_approved" ? "text-emerald-800" : "text-blue-800"
              )}
            >
              {roundAuth.accessDescription}
            </p>
          </div>

          <div className="flex items-center justify-between">
            <span className="font-bold text-slate-600">Approval Status:</span>
            <Badge
              tone={approvalBadgeTone(
                isApprovedCurrent
                  ? "approved"
                  : effectiveStatus === "approved"
                  ? "invalidated"
                  : effectiveStatus
              )}
              className="text-[10px] uppercase"
            >
              {approvalStatusLabel(effectiveStatus)}
            </Badge>
          </div>

          {isApprovedCurrent && roundAuth.approvedVersion && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-2.5 text-[11px] text-emerald-900 space-y-0.5">
              <p className="font-bold">
                Approved Version: v{roundAuth.approvedVersion}
              </p>
              <p>
                Approved by {approvalSummary?.approvedBy?.name || leaderName}
                {approvalSummary?.approvedAt
                  ? ` on ${new Date(approvalSummary.approvedAt).toLocaleString()}`
                  : ""}
              </p>
            </div>
          )}

          {(effectiveStatus === "invalidated" || (!isApprovedCurrent && effectiveStatus === "approved")) && (
            <div className="rounded-lg border border-rose-200 bg-rose-50/70 p-2.5 text-[11px] text-rose-900">
              <p className="font-bold">Fresh Approval Required</p>
              <p>{roundAuth.invalidationReason}</p>
            </div>
          )}

          {effectiveStatus === "rejected" && roundAuth.rejectionReason && (
            <div className="rounded-lg border border-rose-200 bg-rose-50/70 p-2.5 text-[11px] text-rose-900">
              <p className="font-bold">Rejection Feedback</p>
              <p>{roundAuth.rejectionReason}</p>
            </div>
          )}

          <div className="space-y-2">
            {!roundAuth.isRoundSubmitted && !isApprovedCurrent && effectiveStatus !== "awaiting_approval" && (
              <Button
                type="button"
                onClick={() =>
                  requestMut
                    .mutateAsync(selectedRoundNumber)
                    .then(() => invalidateWorkspace(hackathonId))
                    .catch((e) => toast(e.message, "error"))
                }
                disabled={requestMut.isPending}
                className="w-full bg-[#FF6534] hover:bg-[#E55729] text-white border-2 border-[var(--hackhub-ink)] text-xs font-bold"
              >
                {requestMut.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />
                ) : (
                  <Clock className="h-3.5 w-3.5 mr-1.5" />
                )}
                {effectiveStatus === "invalidated" || effectiveStatus === "rejected"
                  ? "Request Fresh Approval"
                  : "Request Approval"}
              </Button>
            )}

            {!roundAuth.hasSubmitPermission && !roundAuth.isRoundSubmitted && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-[11px] text-amber-900">
                <p className="font-bold">Draft &amp; Upload Access Only</p>
                <p>
                  Final Round {selectedRoundNumber} submission is disabled until Team Leader (<strong>{leaderName}</strong>) grants <strong>SUBMIT_ROUND</strong> permission or submits directly.
                </p>
              </div>
            )}

            {isApprovedCurrent && roundAuth.hasSubmitPermission && !roundAuth.isRoundSubmitted && (
              <Button
                type="button"
                onClick={() =>
                  submitMut
                    .mutateAsync({ roundNumber: selectedRoundNumber })
                    .then(() => invalidateWorkspace(hackathonId))
                    .catch((e) => toast(e.message, "error"))
                }
                disabled={submitMut.isPending}
                className="w-full bg-emerald-600 hover:bg-emerald-700 text-white border-2 border-[var(--hackhub-ink)] text-xs font-bold"
              >
                <Send className="h-3.5 w-3.5 mr-1.5" /> Submit Approved Version (v{roundAuth.approvedVersion || roundAuth.currentRoundVersion || 1})
              </Button>
            )}

            {team?._id && (
              <Button
                type="button"
                variant="outline"
                onClick={openHistoryModal}
                className="w-full justify-between border-2 border-[var(--hackhub-ink)] bg-white text-xs font-bold"
              >
                <span className="flex items-center gap-2">
                  <History className="h-4 w-4 text-slate-700" /> View Submission History
                </span>
                <span className="text-[10px] text-slate-500">Read-only</span>
              </Button>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-3 text-xs">
          <div
            className={cn(
              "rounded-xl border p-3 space-y-1",
              roundAuth.delegationStatus === "revoked"
                ? "border-rose-200 bg-rose-50 text-rose-900"
                : "border-amber-200 bg-amber-50 text-amber-900"
            )}
          >
            <p className="font-bold flex items-center gap-1.5">
              <Lock
                className={cn(
                  "h-3.5 w-3.5",
                  roundAuth.delegationStatus === "revoked" ? "text-rose-700" : "text-amber-700"
                )}
              />
              {roundAuth.accessHeadline}
            </p>
            <p className="leading-relaxed">{roundAuth.accessDescription}</p>
          </div>
          {team?._id && (
            <Button
              type="button"
              variant="outline"
              onClick={openHistoryModal}
              className="w-full justify-between border-2 border-[var(--hackhub-ink)] bg-white text-xs font-bold"
            >
              <span className="flex items-center gap-2">
                <History className="h-4 w-4 text-slate-700" /> View Submission History
              </span>
              <span className="text-[10px] text-slate-500">Read-only</span>
            </Button>
          )}
        </div>
      )}

      {/* Manage Submission Access Dialog (Leader Only) */}
      <Dialog
        open={accessModalOpen}
        onClose={() => setAccessModalOpen(false)}
        title="Manage Submission Access"
        description={`Grant or revoke delegated Round ${selectedRoundNumber} submission preparation access for your team members.`}
      >
        <div className="space-y-3 pt-2 max-h-[65vh] overflow-y-auto">
          {rosterLoading ? (
            <div className="py-8 flex justify-center">
              <Loader2 className="h-6 w-6 animate-spin text-slate-500" />
            </div>
          ) : (
            (rosterData?.members || []).map((m) => {
              const currentScope: "DRAFT_AND_UPLOAD" | "SUBMIT_ROUND" =
                m.permissionScope === "DRAFT_AND_UPLOAD" ? "DRAFT_AND_UPLOAD" : "SUBMIT_ROUND";
              const chosenScope = selectedScopes[m.userId] || (m.permissionStatus === "granted" ? currentScope : "DRAFT_AND_UPLOAD");

              return (
              <div
                key={m.userId}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-extrabold text-[var(--hackhub-ink)]">{m.name}</span>
                    <Badge
                      tone={
                        m.isLeader
                          ? "primary"
                          : m.permissionStatus === "granted"
                          ? "success"
                          : m.permissionStatus === "revoked"
                          ? "danger"
                          : "muted"
                      }
                      className="text-[10px]"
                    >
                      {m.isLeader
                        ? "Team Leader"
                        : m.permissionStatus === "granted"
                        ? currentScope === "DRAFT_AND_UPLOAD"
                          ? "Access Granted · Draft & Upload"
                          : "Access Granted · Submit Round"
                        : m.permissionStatus === "revoked"
                        ? "Access Revoked"
                        : "No Access"}
                    </Badge>
                  </div>
                  <p className="text-[11px] text-slate-500">{m.email} · Role: {m.role}</p>
                  {m.grantedAt && (
                    <p className="text-[10px] text-slate-500">
                      Granted {new Date(m.grantedAt).toLocaleString()}
                      {m.grantedBy?.name ? ` by ${m.grantedBy.name}` : ""}
                    </p>
                  )}
                </div>

                {!m.isLeader && (
                  <div className="flex flex-col sm:items-end gap-2 shrink-0">
                    <select
                      aria-label={`Permission scope for ${m.name}`}
                      value={chosenScope}
                      onChange={(e) =>
                        setSelectedScopes((prev) => ({
                          ...prev,
                          [m.userId]: e.target.value as "DRAFT_AND_UPLOAD" | "SUBMIT_ROUND",
                        }))
                      }
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-700"
                    >
                      <option value="DRAFT_AND_UPLOAD">Draft &amp; Upload Only</option>
                      <option value="SUBMIT_ROUND">Draft, Upload &amp; Submit Round</option>
                    </select>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {m.permissionStatus === "granted" ? (
                        <>
                          {chosenScope !== currentScope && (
                            <Button
                              type="button"
                              size="sm"
                              disabled={grantMut.isPending}
                              onClick={() => handleGrant(m.userId, chosenScope)}
                              className="text-xs font-bold bg-[#FF6534] hover:bg-[#E55729] text-white"
                            >
                              <UserCheck className="h-3.5 w-3.5 mr-1" /> Update Scope
                            </Button>
                          )}
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={revokeMut.isPending}
                            onClick={() => handleRevoke(m.userId)}
                            className="text-xs font-bold text-rose-700 border-rose-300 bg-white hover:bg-rose-50"
                          >
                            <UserX className="h-3.5 w-3.5 mr-1" /> Revoke Access
                          </Button>
                        </>
                      ) : (
                        <Button
                          type="button"
                          size="sm"
                          disabled={grantMut.isPending}
                          onClick={() => handleGrant(m.userId, chosenScope)}
                          className="text-xs font-bold bg-[#FF6534] hover:bg-[#E55729] text-white"
                        >
                          <UserCheck className="h-3.5 w-3.5 mr-1" /> Grant Access
                        </Button>
                      )}
                    </div>
                  </div>
                )}
              </div>
              );
            })
          )}
        </div>
      </Dialog>

      {/* Pending Submission Approvals Dialog (Leader Only) */}
      <Dialog
        open={approvalsModalOpen}
        onClose={() => setApprovalsModalOpen(false)}
        title="Pending Submission Approvals"
        description={`Review delegated Round ${selectedRoundNumber} submission requests before authorizing final submission.`}
      >
        <div className="space-y-4 pt-2 max-h-[70vh] overflow-y-auto">
          {approvalsLoading ? (
            <div className="py-8 flex justify-center">
              <Loader2 className="h-6 w-6 animate-spin text-slate-500" />
            </div>
          ) : requests.length === 0 ? (
            <p className="text-xs text-slate-500 text-center py-6">No approval requests recorded for this round yet.</p>
          ) : (
            requests.map((reqItem) => {
              const requesterName =
                typeof reqItem.requestedBy === "object"
                  ? reqItem.requestedBy.name
                  : "Team Member";
              const pres = reqItem.snapshot?.presentationFile;
              const supDocs = reqItem.snapshot?.supportingDocuments || [];
              const isAwaiting = reqItem.status === "awaiting_approval";

              return (
                <div
                  key={reqItem._id}
                  className="rounded-xl border-2 border-[var(--hackhub-ink)]/15 bg-slate-50 p-4 space-y-3 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="font-extrabold text-[var(--hackhub-ink)]">
                        {reqItem.snapshot?.title || "Untitled Draft"} · Version v{reqItem.submissionVersion}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Requested by <strong>{requesterName}</strong> · {new Date(reqItem.createdAt).toLocaleString()}
                      </p>
                    </div>
                    <Badge tone={approvalBadgeTone(reqItem.status)} className="text-[10px] uppercase">
                      {reqItem.status.replace(/_/g, " ")}
                    </Badge>
                  </div>

                  {reqItem.snapshot?.description && (
                    <p className="text-slate-600 bg-white rounded-lg p-2.5 border border-slate-200">
                      {reqItem.snapshot.description}
                    </p>
                  )}

                  {(reqItem.snapshot?.githubLink ||
                    reqItem.snapshot?.branch ||
                    reqItem.snapshot?.commitSha ||
                    reqItem.snapshot?.demoLink ||
                    (reqItem.snapshot?.techStack && reqItem.snapshot.techStack.length > 0)) && (
                    <div className="bg-white rounded-lg p-2.5 border border-slate-200 space-y-1 text-[11px] text-slate-700">
                      {reqItem.snapshot?.githubLink && (
                        <p className="truncate">
                          <strong>Repository:</strong>{" "}
                          <span className="font-mono">{reqItem.snapshot.githubLink}</span>
                        </p>
                      )}
                      {(reqItem.snapshot?.branch || reqItem.snapshot?.commitSha) && (
                        <p>
                          <strong>Branch / Commit:</strong>{" "}
                          <span className="font-mono">
                            {reqItem.snapshot?.branch || "default"} @{" "}
                            {reqItem.snapshot?.commitSha
                              ? reqItem.snapshot.commitSha.slice(0, 10)
                              : "HEAD"}
                          </span>
                        </p>
                      )}
                      {reqItem.snapshot?.demoLink && (
                        <p className="truncate">
                          <strong>Demo URL:</strong> {reqItem.snapshot.demoLink}
                        </p>
                      )}
                      {reqItem.snapshot?.techStack && reqItem.snapshot.techStack.length > 0 && (
                        <p>
                          <strong>Tech Stack:</strong> {reqItem.snapshot.techStack.join(", ")}
                        </p>
                      )}
                    </div>
                  )}

                  {pres?.fileId && (
                    <div className="flex flex-wrap items-center justify-between gap-2 bg-white rounded-lg p-2.5 border border-slate-200">
                      <span className="font-bold text-slate-700 truncate">
                        Presentation: {pres.originalName} ({pres.fileType?.toUpperCase()})
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            setPreviewTarget({
                              fileId: pres.fileId,
                              name: pres.originalName || "Presentation",
                              mimeType: pres.mimeType || "",
                              fileType: pres.fileType,
                              sizeBytes: pres.sizeBytes,
                              uploadedAt: pres.uploadedAt,
                              uploadedByName: (pres as any).uploadedByName,
                              documentVersion:
                                (pres as any).documentVersion || reqItem.submissionVersion,
                            })
                          }
                          className="h-7 px-2.5 text-[11px] font-bold"
                        >
                          <Eye className="h-3 w-3 mr-1" /> Preview
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => handleDownloadFile(pres.fileId, pres.originalName)}
                          className="h-7 px-2.5 text-[11px] font-bold"
                        >
                          <Download className="h-3 w-3 mr-1" /> Download
                        </Button>
                      </div>
                    </div>
                  )}

                  {supDocs.length > 0 && (
                    <div className="text-[11px] text-slate-600 space-y-1">
                      <p className="font-bold">Supporting Documents ({supDocs.length}):</p>
                      {supDocs.map((sd) => (
                        <div key={sd.fileId} className="flex items-center justify-between gap-2 bg-white px-2.5 py-1 rounded border border-slate-200">
                          <span className="truncate">{sd.originalName}</span>
                          <div className="flex items-center gap-2.5 shrink-0">
                            <button
                              type="button"
                              onClick={() =>
                                setPreviewTarget({
                                  fileId: sd.fileId,
                                  name: sd.originalName || "Supporting Document",
                                  mimeType: sd.mimeType || "",
                                  fileType: (sd as any).fileType,
                                  sizeBytes: sd.sizeBytes,
                                  uploadedAt: sd.uploadedAt,
                                  uploadedByName: (sd as any).uploadedByName,
                                  documentVersion: (sd as any).documentVersion || 1,
                                })
                              }
                              className="text-[#FF6534] font-bold hover:underline"
                            >
                              Preview
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDownloadFile(sd.fileId, sd.originalName)}
                              className="text-blue-700 font-bold hover:underline"
                            >
                              Download
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {reqItem.rejectionReason && (
                    <p className="text-rose-700 bg-rose-50 rounded-lg p-2 border border-rose-200">
                      Rejection Reason: {reqItem.rejectionReason}
                    </p>
                  )}
                  {reqItem.invalidationReason && (
                    <p className="text-amber-800 bg-amber-50 rounded-lg p-2 border border-amber-200">
                      Invalidation Note: {reqItem.invalidationReason}
                    </p>
                  )}

                  {isAwaiting && isLeader && (
                    <div className="pt-1 space-y-2">
                      {rejectingId === reqItem._id ? (
                        <div className="space-y-2 bg-white p-3 rounded-lg border border-rose-200">
                          <Textarea
                            rows={2}
                            placeholder="Enter mandatory reason for rejecting this approval request..."
                            value={rejectReason}
                            onChange={(e) => setRejectReason(e.target.value)}
                            className="text-xs"
                          />
                          <div className="flex justify-end gap-2">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setRejectingId(null);
                                setRejectReason("");
                              }}
                            >
                              Cancel
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              disabled={rejectMut.isPending}
                              onClick={() => handleReject(reqItem._id)}
                              className="bg-rose-600 hover:bg-rose-700 text-white font-bold"
                            >
                              Submit Rejection
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-center justify-end gap-2">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => setRejectingId(reqItem._id)}
                            className="text-rose-700 border-rose-300 bg-white font-bold"
                          >
                            <XCircle className="h-3.5 w-3.5 mr-1" /> Reject Request
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            disabled={approveMut.isPending}
                            onClick={() => handleApprove(reqItem._id)}
                            className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5 mr-1" /> Approve Version v{reqItem.submissionVersion}
                          </Button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </Dialog>

      {/* Submission History & Audit Trail Dialog */}
      <Dialog
        open={historyModalOpen}
        onClose={() => setHistoryModalOpen(false)}
        title="Submission History & Audit Trail"
        description="Immutable version snapshots and authorization activity events for your team."
      >
        <div className="space-y-3 pt-2">
          <div className="flex gap-2 border-b border-slate-200 pb-2">
            <button
              type="button"
              onClick={() => setHistoryTab("audit")}
              className={cn(
                "px-3 py-1 rounded-full text-xs font-bold",
                historyTab === "audit"
                  ? "bg-[#FF6534] text-white"
                  : "bg-slate-100 text-slate-600"
              )}
            >
              Activity Audit ({auditLogs.length})
            </button>
            <button
              type="button"
              onClick={() => setHistoryTab("versions")}
              className={cn(
                "px-3 py-1 rounded-full text-xs font-bold",
                historyTab === "versions"
                  ? "bg-[#FF6534] text-white"
                  : "bg-slate-100 text-slate-600"
              )}
            >
              Archived Versions ({versions.length})
            </button>
          </div>

          <div className="space-y-2.5 max-h-[55vh] overflow-y-auto">
            {historyLoading ? (
              <div className="py-8 flex justify-center">
                <Loader2 className="h-6 w-6 animate-spin text-slate-500" />
              </div>
            ) : historyTab === "audit" ? (
              auditLogs.length === 0 ? (
                <p className="text-xs text-slate-500 text-center py-6">No submission audit events logged yet.</p>
              ) : (
                auditLogs.map((log) => (
                  <div
                    key={log._id}
                    className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-extrabold text-[var(--hackhub-ink)]">
                        {log.action.replace(/_/g, " ")}
                      </span>
                      <span className="text-[10px] font-mono text-slate-500">
                        {new Date(log.timestamp).toLocaleString()}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600">
                      Actor: <strong>{log.userName}</strong> ({log.userRoleAtTime.replace(/_/g, " ")}) · v{log.submissionVersion}
                    </p>
                    {log.metadata?.fileName && (
                      <p className="text-[11px] font-mono text-slate-500">File: {log.metadata.fileName}</p>
                    )}
                    {log.metadata?.referenceId && (
                      <p className="text-[11px] font-mono text-emerald-700">Ref: {log.metadata.referenceId}</p>
                    )}
                    {log.metadata?.reason && (
                      <p className="text-[11px] text-rose-700">Reason: {log.metadata.reason}</p>
                    )}
                  </div>
                ))
              )
            ) : versions.length === 0 ? (
              <p className="text-xs text-slate-500 text-center py-6">No final submitted versions archived yet.</p>
            ) : (
              versions.map((v) => {
                const versionPres = v.presentationFile || (v as any).snapshot?.presentationFile;
                const versionNum = (v as any).versionNumber || v.version;
                return (
                  <div
                    key={v._id}
                    className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs space-y-1.5"
                  >
                    <div className="flex items-center justify-between font-bold">
                      <span className="text-[#FF6534]">Version v{versionNum}</span>
                      <span className="text-[10px] font-mono text-slate-500">
                        {new Date((v as any).submittedAt || (v as any).createdAt || Date.now()).toLocaleString()}
                      </span>
                    </div>
                    <p className="font-bold text-[var(--hackhub-ink)]">{v.title}</p>
                    {v.referenceId && <p className="font-mono text-[11px] text-emerald-700">Ref: {v.referenceId}</p>}
                    {versionPres?.originalName && (
                      <div className="flex flex-wrap items-center justify-between gap-2 bg-white rounded-lg px-2.5 py-1.5 border border-slate-200">
                        <span className="text-[11px] text-slate-700 font-medium truncate">
                          Deck: {versionPres.originalName}
                        </span>
                        {versionPres.fileId && (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                setPreviewTarget({
                                  fileId: versionPres.fileId,
                                  name: versionPres.originalName || "Presentation",
                                  mimeType: versionPres.mimeType || "",
                                  fileType: versionPres.fileType,
                                  sizeBytes: versionPres.sizeBytes,
                                  uploadedAt: versionPres.uploadedAt,
                                  uploadedByName: versionPres.uploadedByName,
                                  documentVersion: versionPres.documentVersion || versionNum,
                                })
                              }
                              className="h-6 px-2 text-[10px] font-bold"
                            >
                              <Eye className="h-3 w-3 mr-1" /> Preview
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                handleDownloadFile(versionPres.fileId, versionPres.originalName)
                              }
                              className="h-6 px-2 text-[10px] font-bold"
                            >
                              <Download className="h-3 w-3 mr-1" /> Download
                            </Button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      </Dialog>

      <PresentationPreviewModal
        open={Boolean(previewTarget)}
        onClose={() => setPreviewTarget(null)}
        hackathonId={hackathonId}
        file={previewTarget}
        onDownloadOriginal={handleDownloadFile}
      />
    </div>
  );
}
