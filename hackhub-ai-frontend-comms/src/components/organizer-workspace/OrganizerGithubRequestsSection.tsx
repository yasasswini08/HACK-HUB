import { useState } from "react";
import {
  ShieldAlert,
  ShieldCheck,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  AlertCircle,
  Clock,
  Search,
  ExternalLink,
  Check,
  X,
  Filter,
  UserCheck,
  Loader2,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/Textarea";
import { Label } from "@/components/ui/Label";
import { Dialog } from "@/components/ui/Dialog";
import { Spinner } from "@/components/ui/Spinner";
import { EmptyState } from "@/components/ui/EmptyState";
import {
  useOrganizerGithubChangeRequests,
  useReviewGithubChangeRequest,
} from "@/hooks/useGithubChangeRequests";
import { useToast } from "@/hooks/useToast";
import type { GithubChangeRequest } from "@/types";

export function OrganizerGithubRequestsSection() {
  const { toast } = useToast();
  const [statusFilter, setStatusFilter] = useState<string>("pending");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedRequest, setSelectedRequest] = useState<GithubChangeRequest | null>(null);
  const [reviewAction, setReviewAction] = useState<"approve" | "reject" | null>(null);
  const [decisionReason, setDecisionReason] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const { data, isLoading, refetch } = useOrganizerGithubChangeRequests({
    status: statusFilter === "all" ? undefined : statusFilter,
    search: searchQuery,
  });

  const reviewMut = useReviewGithubChangeRequest();

  const requests = data?.requests || [];
  const counts = data?.counts || {
    pending: 0,
    approved: 0,
    rejected: 0,
    cancelled: 0,
    total: 0,
  };

  const handleOpenReview = (req: GithubChangeRequest, action: "approve" | "reject") => {
    setSelectedRequest(req);
    setReviewAction(action);
    setDecisionReason("");
    setErrorMsg(null);
  };

  const handleConfirmDecision = async () => {
    if (!selectedRequest || !reviewAction) return;

    if (reviewAction === "reject" && (!decisionReason || decisionReason.trim().length < 3)) {
      setErrorMsg("Please provide an explanation for rejecting this request.");
      return;
    }

    setErrorMsg(null);
    try {
      await reviewMut.mutateAsync({
        id: selectedRequest._id,
        data: {
          decision: reviewAction,
          reason: decisionReason.trim() || undefined,
        },
      });

      toast(
        reviewAction === "approve"
          ? "GitHub account change approved and student identity updated!"
          : "GitHub account change rejected.",
        reviewAction === "approve" ? "success" : "info"
      );

      setSelectedRequest(null);
      setReviewAction(null);
      refetch();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to process decision");
    }
  };

  return (
    <div className="space-y-6">
      {/* 1. Header Card */}
      <div className="rounded-2xl border-2.5 border-[var(--hackhub-ink)] bg-white p-5 sm:p-6 shadow-[3px_3px_0_var(--hackhub-ink)]">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-bold text-white bg-black">
                Security & Identity
              </span>
              <span className="text-xs text-[var(--hackhub-ink)]/60 font-semibold">
                Organizer Review Portal
              </span>
            </div>
            <h2 className="text-xl sm:text-2xl font-black text-[var(--hackhub-ink)] font-[var(--font-display)] mt-2">
              GitHub Account Change Requests
            </h2>
            <p className="text-xs text-[var(--hackhub-ink)]/70 mt-1">
              Review and approve student identity replacement requests. All decisions are auditable.
            </p>
          </div>

          {/* Quick Stats Pills */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="rounded-xl border-2 border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-900 shadow-[1px_1px_0_#FCD34D]">
              {counts.pending} Pending
            </div>
            <div className="rounded-xl border-2 border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-900 shadow-[1px_1px_0_#6EE7B7]">
              {counts.approved} Approved
            </div>
            <div className="rounded-xl border-2 border-red-300 bg-red-50 px-3 py-1.5 text-xs font-bold text-red-900 shadow-[1px_1px_0_#FCA5A5]">
              {counts.rejected} Rejected
            </div>
          </div>
        </div>
      </div>

      {/* 2. Filter Bar & Search */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        {/* Status Tabs */}
        <div className="flex flex-wrap items-center gap-1.5 rounded-xl border-2 border-[var(--hackhub-ink)]/20 bg-white p-1 shadow-[2px_2px_0_var(--hackhub-ink)]">
          {[
            { id: "pending", label: `Pending (${counts.pending})` },
            { id: "approved", label: `Approved (${counts.approved})` },
            { id: "rejected", label: `Rejected (${counts.rejected})` },
            { id: "all", label: `All (${counts.total})` },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setStatusFilter(tab.id)}
              className={`px-3 py-1.5 text-xs font-bold rounded-lg transition-all ${
                statusFilter === tab.id
                  ? "bg-[var(--hackhub-orange)] text-white shadow-sm"
                  : "text-[var(--hackhub-ink)]/70 hover:text-[var(--hackhub-ink)] hover:bg-slate-100"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Search Input */}
        <div className="relative min-w-[240px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
          <Input
            placeholder="Search student or handle..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pl-9 text-xs font-medium bg-white"
          />
        </div>
      </div>

      {/* 3. Requests Table / List */}
      {isLoading ? (
        <div className="py-12 flex justify-center">
          <Spinner label="Loading change requests..." />
        </div>
      ) : requests.length === 0 ? (
        <EmptyState
          icon={<ShieldCheck className="h-6 w-6 text-emerald-600" />}
          title="No change requests found"
          description={
            statusFilter === "pending"
              ? "All caught up! There are no pending GitHub account change requests to review."
              : "No requests match the selected filters."
          }
        />
      ) : (
        <div className="rounded-2xl border-2.5 border-[var(--hackhub-ink)] bg-white overflow-hidden shadow-[3px_3px_0_var(--hackhub-ink)]">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[var(--hackhub-cream)]/50 border-b-2 border-[var(--hackhub-ink)] text-[var(--hackhub-ink)] uppercase tracking-wider font-extrabold text-[11px]">
                <tr>
                  <th className="py-3 px-4">Student</th>
                  <th className="py-3 px-4">Current Account</th>
                  <th className="py-3 px-4">Proposed Account</th>
                  <th className="py-3 px-4">Reason & Signals</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--hackhub-ink)]/10 font-medium">
                {requests.map((req) => {
                  const student = typeof req.student === "object" ? req.student : null;
                  const hasWarnings = (req.duplicateWarnings || []).length > 0;

                  return (
                    <tr key={req._id} className="hover:bg-slate-50/80 transition-colors">
                      {/* Student Info */}
                      <td className="py-3.5 px-4">
                        <p className="font-bold text-[var(--hackhub-ink)]">
                          {student?.name || "Student"}
                        </p>
                        <p className="text-[11px] text-slate-500 font-mono">
                          {student?.email || "No email"}
                        </p>
                        <span className="text-[10px] text-slate-400">
                          Requested {new Date(req.createdAt).toLocaleDateString()}
                        </span>
                      </td>

                      {/* Current Account */}
                      <td className="py-3.5 px-4">
                        {req.currentGithub?.username ? (
                          <div className="space-y-0.5">
                            <span className="font-bold text-slate-700">
                              @{req.currentGithub.username}
                            </span>
                            <p className="text-[10px] text-slate-400 font-mono">
                              ID: {req.currentGithub.id}
                            </p>
                          </div>
                        ) : (
                          <span className="text-slate-400 italic">None</span>
                        )}
                      </td>

                      {/* Proposed Account */}
                      <td className="py-3.5 px-4">
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-1.5">
                            <span className="font-bold text-[var(--hackhub-orange)]">
                              @{req.proposedGithub.username}
                            </span>
                            <Badge tone="success" className="text-[9px]">Verified</Badge>
                          </div>
                          <p className="text-[10px] text-slate-400 font-mono">
                            ID: {req.proposedGithub.id}
                          </p>
                          {req.proposedGithub.profileUrl && (
                            <a
                              href={req.proposedGithub.profileUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 text-[10px] text-blue-600 hover:underline"
                            >
                              GitHub <ExternalLink className="h-2.5 w-2.5" />
                            </a>
                          )}
                        </div>
                      </td>

                      {/* Reason & Advisory Signals */}
                      <td className="py-3.5 px-4 max-w-xs">
                        <p className="text-slate-700 line-clamp-2">
                          &ldquo;{req.reason}&rdquo;
                        </p>

                        {/* Advisory Duplicate / Conflict Warning Badge */}
                        {hasWarnings && (
                          <div className="mt-1.5 flex items-center gap-1 text-[10px] font-bold text-amber-800 bg-amber-100/90 px-2 py-0.5 rounded-full border border-amber-300 w-fit">
                            <AlertTriangle className="h-3 w-3 shrink-0" />
                            <span>Advisory Signal Flagged</span>
                          </div>
                        )}

                        {req.decisionReason && (
                          <p className="text-[10px] font-semibold text-slate-500 mt-1">
                            Reviewer note: {req.decisionReason}
                          </p>
                        )}
                      </td>

                      {/* Status */}
                      <td className="py-3.5 px-4">
                        <Badge
                          tone={
                            req.status === "approved"
                              ? "success"
                              : req.status === "rejected"
                              ? "danger"
                              : req.status === "pending"
                              ? "warning"
                              : "muted"
                          }
                          className="font-bold uppercase text-[10px]"
                        >
                          {req.status}
                        </Badge>
                      </td>

                      {/* Actions */}
                      <td className="py-3.5 px-4 text-right">
                        {req.status === "pending" ? (
                          <div className="flex items-center justify-end gap-1.5">
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => handleOpenReview(req, "reject")}
                              className="h-7 text-[11px] font-bold text-red-600 hover:bg-red-50 border-red-200"
                            >
                              <X className="h-3.5 w-3.5" /> Reject
                            </Button>
                            <Button
                              size="sm"
                              onClick={() => handleOpenReview(req, "approve")}
                              className="h-7 text-[11px] font-bold bg-emerald-600 hover:bg-emerald-700 text-white"
                            >
                              <Check className="h-3.5 w-3.5" /> Approve
                            </Button>
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-400">
                            Reviewed {req.reviewedAt ? new Date(req.reviewedAt).toLocaleDateString() : ""}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 4. Organizer Decision Modal */}
      {selectedRequest && reviewAction && (
        <Dialog
          open={!!selectedRequest}
          onClose={() => {
            setSelectedRequest(null);
            setReviewAction(null);
          }}
          title={
            reviewAction === "approve"
              ? "Approve GitHub Identity Replacement"
              : "Reject GitHub Account Change"
          }
        >
          <div className="space-y-4 pt-2">
            {errorMsg && (
              <div className="rounded-xl border-2 border-red-300 bg-red-50 p-3 text-xs text-red-700 font-medium flex items-start gap-2">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-red-600" />
                <span>{errorMsg}</span>
              </div>
            )}

            {/* Student & Account Comparison */}
            <div className="rounded-xl border-2 border-[var(--hackhub-ink)]/15 bg-slate-50 p-4 space-y-3 text-xs">
              <div className="flex items-center justify-between pb-2 border-b border-[var(--hackhub-ink)]/10">
                <span className="text-slate-500 font-bold uppercase text-[10px]">Student</span>
                <span className="font-bold text-[var(--hackhub-ink)]">
                  {typeof selectedRequest.student === "object"
                    ? selectedRequest.student?.name
                    : "Student"}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="p-2.5 rounded-lg bg-white border border-[var(--hackhub-ink)]/10">
                  <span className="text-[10px] text-slate-400 font-bold block uppercase">Current Account</span>
                  <span className="font-bold text-xs text-slate-700">
                    {selectedRequest.currentGithub.username
                      ? `@${selectedRequest.currentGithub.username}`
                      : "None"}
                  </span>
                  <span className="block text-[10px] text-slate-400 font-mono">
                    ID: {selectedRequest.currentGithub.id || "N/A"}
                  </span>
                </div>

                <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-300">
                  <span className="text-[10px] text-emerald-800 font-bold block uppercase">Proposed Account</span>
                  <span className="font-bold text-xs text-emerald-950">
                    @{selectedRequest.proposedGithub.username}
                  </span>
                  <span className="block text-[10px] text-emerald-700 font-mono">
                    ID: {selectedRequest.proposedGithub.id}
                  </span>
                </div>
              </div>

              <div>
                <span className="text-[10px] text-slate-400 font-bold block uppercase">Student's Stated Reason</span>
                <p className="mt-0.5 text-xs text-slate-800 font-medium italic">
                  &ldquo;{selectedRequest.reason}&rdquo;
                </p>
              </div>
            </div>

            {/* Advisory Warnings (Phase 7) */}
            {(selectedRequest.duplicateWarnings || []).length > 0 && (
              <div className="rounded-xl border-2 border-amber-300 bg-amber-50 p-3 space-y-1.5 text-xs text-amber-900">
                <div className="flex items-center gap-1.5 font-bold">
                  <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
                  <span>Advisory Signals for Reviewer</span>
                </div>
                <ul className="list-disc list-inside space-y-1 text-[11px] text-amber-800">
                  {(selectedRequest.duplicateWarnings || []).map((w, idx) => (
                    <li key={idx}>{w}</li>
                  ))}
                </ul>
              </div>
            )}

            {/* Decision Input */}
            {reviewAction === "reject" ? (
              <div className="space-y-1.5">
                <Label htmlFor="decisionReason" className="text-xs font-bold uppercase tracking-wider text-red-900">
                  Reason for Rejection *
                </Label>
                <Textarea
                  id="decisionReason"
                  rows={3}
                  placeholder="Explain why this request is being rejected (visible to student)..."
                  value={decisionReason}
                  onChange={(e) => setDecisionReason(e.target.value)}
                  className="text-xs font-medium"
                />
              </div>
            ) : (
              <div className="space-y-1.5">
                <Label htmlFor="decisionReason" className="text-xs font-bold uppercase tracking-wider text-[var(--hackhub-ink)]">
                  Approval Notes (Optional)
                </Label>
                <Input
                  id="decisionReason"
                  placeholder="e.g. Identity verified via university portal"
                  value={decisionReason}
                  onChange={(e) => setDecisionReason(e.target.value)}
                  className="text-xs font-medium"
                />
              </div>
            )}

            {/* Action Buttons */}
            <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-[var(--hackhub-ink)]/10">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setSelectedRequest(null);
                  setReviewAction(null);
                }}
                disabled={reviewMut.isPending}
                className="text-xs font-bold"
              >
                Cancel
              </Button>
              <Button
                size="sm"
                onClick={handleConfirmDecision}
                disabled={reviewMut.isPending}
                loading={reviewMut.isPending}
                className={`text-xs font-bold text-white ${
                  reviewAction === "approve"
                    ? "bg-emerald-600 hover:bg-emerald-700"
                    : "bg-red-600 hover:bg-red-700"
                }`}
              >
                {reviewAction === "approve" ? "Confirm Approval" : "Confirm Rejection"}
              </Button>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  );
}
