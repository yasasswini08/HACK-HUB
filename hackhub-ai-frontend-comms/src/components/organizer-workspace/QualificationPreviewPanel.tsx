import { useState, useEffect } from "react";
import {
  CheckCircle2,
  AlertTriangle,
  Eye,
  Send,
  Star,
  Sliders,
  FileEdit,
  ShieldAlert,
} from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/Textarea";
import { Spinner } from "@/components/ui/Spinner";
import {
  useQualificationRule,
  useConfigureQualificationRule,
  useQualificationPreview,
  useGenerateQualificationPreview,
  useUpdateQualificationSelections,
  usePublishQualificationResults,
  useCorrectPublishedResults,
} from "@/hooks/useResults";
import type { QualificationRuleConfig, QualificationPreviewEntry } from "@/types";

type ToastFn = (msg: string, tone?: "success" | "error" | "info") => void;

export function QualificationPreviewPanel({
  hackathonId,
  roundId,
  roundNumber,
  isPublished,
  toast,
}: {
  hackathonId: string;
  roundId: string;
  roundNumber: number;
  isPublished?: boolean;
  toast: ToastFn;
}) {
  const { data: ruleData, isLoading: ruleLoading } = useQualificationRule(hackathonId, roundId);
  const { data: previewData, isLoading: previewLoading, refetch: refetchPreview } = useQualificationPreview(
    hackathonId,
    roundId
  );

  const saveRuleMut = useConfigureQualificationRule(hackathonId, roundId);
  const genPreviewMut = useGenerateQualificationPreview(hackathonId, roundId);
  const updateSelMut = useUpdateQualificationSelections(hackathonId, roundId);
  const publishMut = usePublishQualificationResults(hackathonId, roundId);
  const correctMut = useCorrectPublishedResults(hackathonId, roundId);

  const [form, setForm] = useState<Partial<QualificationRuleConfig>>({
    method: "top_n",
    topN: 10,
    topPercentage: 50,
    percentageRounding: "ceil",
    minScore: 60,
    wildcardSlots: 0,
    tieBreakingPolicy: "organizer_review",
    pendingHandling: "exclude_from_cutoff",
    eligibilityRules: {
      requireVerifiedPayment: false,
      requireFinalizedTeam: true,
      requireMandatoryCriteriaPass: true,
      excludeDisqualified: true,
    },
  });
  const [confirmChecked, setConfirmChecked] = useState(false);
  const [correctModalEntry, setCorrectModalEntry] = useState<QualificationPreviewEntry | null>(null);
  const [correctDecision, setCorrectDecision] = useState("advance");
  const [correctReason, setCorrectReason] = useState("");

  useEffect(() => {
    if (ruleData?.rule) {
      setForm(ruleData.rule);
    }
  }, [ruleData]);

  const preview = previewData?.preview || null;
  const stats = preview?.statistics;

  const handleSaveRule = async () => {
    try {
      await saveRuleMut.mutateAsync(form);
      toast("Qualification rules saved. Generate/refresh Qualification Preview to verify selections.", "success");
      refetchPreview();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to save qualification rules", "error");
    }
  };

  const handleGeneratePreview = async () => {
    try {
      await genPreviewMut.mutateAsync({});
      setConfirmChecked(false);
      toast("Fresh Qualification Preview generated.", "success");
      refetchPreview();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to generate preview", "error");
    }
  };

  const handleToggleWildcard = async (teamId: string) => {
    if (!preview) return;
    const current = new Set(preview.wildcardTeamIds || []);
    if (current.has(teamId)) current.delete(teamId);
    else current.add(teamId);
    try {
      await updateSelMut.mutateAsync({ wildcardTeamIds: Array.from(current) });
      toast("Updated wildcard selection on Qualification Preview.", "success");
      refetchPreview();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to update wildcards", "error");
    }
  };

  const handlePublish = async () => {
    if (!confirmChecked) {
      toast("Check the explicit organizer confirmation box before publishing.", "info");
      return;
    }
    try {
      const res = await publishMut.mutateAsync(true);
      toast(
        `Results published! ${res.qualifiedCount} team(s) qualified, ${res.notQualifiedCount} not qualified.`,
        "success"
      );
      refetchPreview();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to publish results", "error");
    }
  };

  const handleCorrectSubmit = async () => {
    if (!correctModalEntry || !correctReason.trim()) {
      toast("Correction reason is required for audit trail.", "info");
      return;
    }
    try {
      await correctMut.mutateAsync({
        correctionReason: correctReason.trim(),
        corrections: [
          {
            teamId: correctModalEntry.team,
            decision: correctDecision,
            organizerReason: correctReason.trim(),
          },
        ],
      });
      toast("Published result corrected & archived with audit trail.", "success");
      setCorrectModalEntry(null);
      setCorrectReason("");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to apply correction", "error");
    }
  };

  if (ruleLoading || previewLoading) return <Spinner label="Loading Qualification Policy & Preview..." />;

  return (
    <div className="space-y-5">
      {/* 1. Qualification Policy Configuration */}
      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-[#1F2937] flex items-center gap-2">
              <Sliders className="h-4 w-4 text-[#FF6534]" />
              Round {roundNumber} Qualification Rules &amp; Cutoff Policy
            </h3>
            <p className="text-xs text-[#64748B]">
              Configure Top N, Top %, Minimum Score, or Hybrid + Wildcards. Editing policy invalidates prior previews.
            </p>
          </div>
          <Badge tone="info">Policy v{form.policyVersion || 1}</Badge>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">Qualification Method</label>
            <select
              value={form.method}
              onChange={(e) => setForm((p) => ({ ...p, method: e.target.value as any }))}
              className="w-full rounded-xl border-2 border-[var(--hackhub-ink)] bg-white px-3 py-2 font-semibold"
            >
              <option value="top_n">Top N Teams</option>
              <option value="top_percentage">Top Percentage (%)</option>
              <option value="minimum_score">Minimum Score Threshold</option>
              <option value="hybrid">Hybrid (Top N + Wildcards)</option>
            </select>
          </div>

          {(form.method === "top_n" || form.method === "hybrid") && (
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Top N Slots</label>
              <Input
                type="number"
                min={1}
                value={form.topN ?? 10}
                onChange={(e) => setForm((p) => ({ ...p, topN: Number(e.target.value || 1) }))}
              />
            </div>
          )}

          {form.method === "top_percentage" && (
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Top % &amp; Rounding</label>
              <div className="flex gap-1.5">
                <Input
                  type="number"
                  min={1}
                  max={100}
                  value={form.topPercentage ?? 50}
                  onChange={(e) => setForm((p) => ({ ...p, topPercentage: Number(e.target.value || 50) }))}
                />
                <select
                  value={form.percentageRounding || "ceil"}
                  onChange={(e) => setForm((p) => ({ ...p, percentageRounding: e.target.value as any }))}
                  className="rounded-xl border-2 border-slate-200 bg-white px-2 text-xs font-semibold"
                >
                  <option value="ceil">Ceil</option>
                  <option value="floor">Floor</option>
                  <option value="round">Round</option>
                </select>
              </div>
            </div>
          )}

          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">Min Benchmark / Cutoff Score</label>
            <Input
              type="number"
              min={0}
              max={100}
              value={form.minScore ?? 60}
              onChange={(e) => setForm((p) => ({ ...p, minScore: Number(e.target.value || 0) }))}
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">Wildcard Slots</label>
            <Input
              type="number"
              min={0}
              value={form.wildcardSlots ?? 0}
              onChange={(e) => setForm((p) => ({ ...p, wildcardSlots: Number(e.target.value || 0) }))}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">Tie-Breaking Policy</label>
            <select
              value={form.tieBreakingPolicy || "organizer_review"}
              onChange={(e) => setForm((p) => ({ ...p, tieBreakingPolicy: e.target.value as any }))}
              className="w-full rounded-xl border-2 border-slate-200 bg-white px-3 py-2 font-semibold"
            >
              <option value="organizer_review">Organizer Manual Tie Review</option>
              <option value="higher_confidence">Higher Evaluation Confidence</option>
              <option value="higher_key_criterion">Higher Key Criterion Score</option>
              <option value="include_all_tied">Include All Tied Boundary Teams</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">Pending Evaluation Handling</label>
            <select
              value={form.pendingHandling || "exclude_from_cutoff"}
              onChange={(e) => setForm((p) => ({ ...p, pendingHandling: e.target.value as any }))}
              className="w-full rounded-xl border-2 border-slate-200 bg-white px-3 py-2 font-semibold"
            >
              <option value="exclude_from_cutoff">Exclude Pending from Cutoff</option>
              <option value="block_publish">Block Publish While Pending</option>
              <option value="mark_not_qualified">Mark Pending Not Qualified</option>
            </select>
          </div>
          <div className="flex items-end gap-2">
            <Button variant="outline" onClick={handleSaveRule} disabled={saveRuleMut.isPending} className="w-full">
              {saveRuleMut.isPending ? "Saving..." : "Save Rule"}
            </Button>
            <Button onClick={handleGeneratePreview} disabled={genPreviewMut.isPending} className="w-full">
              <Eye className="h-3.5 w-3.5 mr-1" />
              {genPreviewMut.isPending ? "Computing..." : "Generate Preview"}
            </Button>
          </div>
        </div>
      </Card>

      {/* 2. Mandatory Qualification Preview */}
      {preview ? (
        <Card className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-[#1F2937]">
                Mandatory Qualification Preview (Policy v{preview.policyVersion})
              </h3>
              <p className="text-xs text-[#64748B]">
                Review counts, tie cases, wildcard picks, and evidence-based reasons before publishing results.
              </p>
            </div>
            <Badge tone={preview.isStale ? "danger" : preview.reviewStatus === "published" ? "success" : "info"}>
              {preview.isStale ? "STALE — REFRESH REQUIRED" : preview.reviewStatus.replace(/_/g, " ").toUpperCase()}
            </Badge>
          </div>

          {preview.isStale && (
            <div className="rounded-xl border-2 border-amber-500 bg-amber-50 p-3 flex items-center justify-between gap-3 text-xs text-amber-950">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
                <span>{preview.staleReason || "Preview is stale. Generate a fresh preview before publishing."}</span>
              </div>
              <Button size="sm" onClick={handleGeneratePreview}>
                Refresh Preview
              </Button>
            </div>
          )}

          {/* 6 Mandatory Statistics + Failed */}
          <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-7 gap-2.5 text-center">
            {[
              { label: "Evaluated Teams", val: stats?.totalEvaluatedTeams ?? 0, cls: "bg-white" },
              { label: "Qualified", val: stats?.qualifiedTeams ?? 0, cls: "bg-emerald-50 border-emerald-300 text-emerald-900" },
              { label: "Not Qualified", val: stats?.notQualifiedTeams ?? 0, cls: "bg-slate-50" },
              { label: "Tie Cases", val: stats?.tieCases ?? 0, cls: "bg-amber-50" },
              { label: "Pending Evals", val: stats?.pendingEvaluations ?? 0, cls: "bg-blue-50" },
              { label: "Wildcards", val: stats?.wildcardSelections ?? 0, cls: "bg-purple-50" },
              { label: "Failed Evals", val: stats?.failedEvaluations ?? 0, cls: "bg-rose-50 text-rose-900" },
            ].map((s) => (
              <div key={s.label} className={`rounded-xl border border-slate-200 p-2.5 ${s.cls}`}>
                <p className="text-[10px] font-bold uppercase text-slate-500">{s.label}</p>
                <p className="text-lg font-extrabold mt-0.5">{s.val}</p>
              </div>
            ))}
          </div>

          {/* Preview Entries */}
          <div className="space-y-2.5 max-h-[420px] overflow-y-auto">
            {preview.entries.map((entry) => {
              const reasonText = entry.selectionReason || entry.nonSelectionReason;
              const isQual = entry.qualificationStatus === "qualified";
              return (
                <div
                  key={entry.team}
                  className="rounded-xl border-2 border-slate-200 bg-white p-3.5 text-xs space-y-1.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-extrabold text-[#1F2937]">
                        {entry.rank ? `#${entry.rank}` : "—"} · {entry.teamName}
                      </span>
                      <span className="text-slate-500">({entry.projectTitle})</span>
                      {entry.isWildcard && <Badge tone="info">Wildcard</Badge>}
                      {entry.isTied && <Badge tone="warning">Tied @ {entry.tieGroupScore}</Badge>}
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-extrabold text-[#1F2937]">
                        {entry.overallScore !== null && entry.overallScore !== undefined ? `${entry.overallScore}/100` : "—"}
                      </span>
                      {(entry.evaluationStatus === "partial" || entry.evaluationCompleteness === "partial_unverified_execution") && (
                        <Badge tone="warning">Partial (Normalized)</Badge>
                      )}
                      {entry.evaluationCompleteness === "insufficient_evidence" && (
                        <Badge tone="danger">Insufficient Evidence</Badge>
                      )}
                      <Badge tone={isQual ? "success" : entry.qualificationStatus === "failed_evaluation" ? "danger" : "warning"}>
                        {entry.reasonCategory.replace(/_/g, " ")}
                      </Badge>
                      {(form.wildcardSlots ?? 0) > 0 &&
                        ["completed", "partial"].includes(entry.evaluationStatus) &&
                        (!isQual || entry.isWildcard) && (
                          <Button size="sm" variant="outline" onClick={() => handleToggleWildcard(entry.team)}>
                            <Star className="h-3 w-3 mr-1" />{" "}
                            {entry.isWildcard ? "Remove Wildcard" : "Select Wildcard"}
                          </Button>
                        )}
                      {isPublished && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            setCorrectModalEntry(entry);
                            setCorrectDecision(isQual ? "eliminate" : "advance");
                          }}
                        >
                          <FileEdit className="h-3.5 w-3.5 mr-1" /> Correct
                        </Button>
                      )}
                    </div>
                  </div>
                  <p className="text-slate-700">{reasonText}</p>
                  {entry.evidenceCitations.length > 0 && (
                    <p className="text-[11px] text-slate-500">
                      Evidence: {entry.evidenceCitations.slice(0, 2).map((ev) => (ev.slideNumber ? `Slide ${ev.slideNumber}: "${ev.excerpt}"` : ev.excerpt)).join(" | ")}
                    </p>
                  )}
                </div>
              );
            })}
          </div>

          {/* Mandatory Publish Confirmation Bar */}
          <div className="rounded-xl border-2 border-[var(--hackhub-ink)] bg-[#E0F2FE] p-4 flex flex-wrap items-center justify-between gap-3">
            <label className="flex items-center gap-2 text-xs font-bold text-[#1F2937] cursor-pointer">
              <input
                type="checkbox"
                checked={confirmChecked}
                onChange={(e) => setConfirmChecked(e.target.checked)}
                className="h-4 w-4 accent-[#FF6534]"
              />
              I confirm I reviewed this Qualification Preview (qualified count, cutoffs, ties &amp; evidence) and authorize publishing results.
            </label>
            <Button
              onClick={handlePublish}
              disabled={publishMut.isPending || preview.isStale || !confirmChecked}
            >
              <Send className="h-4 w-4 mr-1.5" />
              {publishMut.isPending ? "Publishing..." : "Confirm & Publish Results"}
            </Button>
          </div>
        </Card>
      ) : (
        <Card className="p-6 text-center text-xs text-slate-500">
          No Qualification Preview generated yet. Click <strong>Generate Preview</strong> above — results cannot be published until a preview is reviewed.
        </Card>
      )}

      {/* Result Correction Modal */}
      {correctModalEntry && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <Card className="p-6 max-w-md w-full space-y-4 bg-white">
            <h4 className="text-base font-bold text-[#1F2937] flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-[#FF6534]" />
              Audited Result Correction: {correctModalEntry.teamName}
            </h4>
            <div>
              <label className="block text-xs font-bold mb-1">Corrected Decision</label>
              <select
                value={correctDecision}
                onChange={(e) => setCorrectDecision(e.target.value)}
                className="w-full rounded-xl border-2 border-slate-200 px-3 py-2 text-xs font-semibold"
              >
                <option value="advance">Advance / Qualified</option>
                <option value="eliminate">Not Qualified</option>
                <option value="hold">Hold</option>
                <option value="disqualify">Disqualify</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-bold mb-1">Mandatory Correction Reason (Audited &amp; Notified)</label>
              <Textarea
                rows={3}
                value={correctReason}
                onChange={(e) => setCorrectReason(e.target.value)}
                placeholder="Document specific factual reason for this post-publication correction..."
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setCorrectModalEntry(null)}>
                Cancel
              </Button>
              <Button onClick={handleCorrectSubmit} disabled={correctMut.isPending}>
                Save Correction Version
              </Button>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
