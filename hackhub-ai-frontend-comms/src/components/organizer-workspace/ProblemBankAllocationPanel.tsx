import { useState } from "react";
import {
  Target,
  BookOpen,
  Plus,
  Pencil,
  Wand2,
  Clock,
  Lock,
  Check,
  AlertTriangle,
  Sparkles,
  RefreshCw,
} from "lucide-react";
import { ProblemLibraryBrowser } from "@/components/problems/ProblemLibraryBrowser";
import { CreateCustomProblemModal } from "@/components/problems/CreateCustomProblemModal";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/Textarea";
import { Label } from "@/components/ui/Label";
import { Select } from "@/components/ui/Select";
import { Spinner } from "@/components/ui/Spinner";
import { EmptyState } from "@/components/ui/EmptyState";
import { Dialog } from "@/components/ui/Dialog";
import { useHackathon } from "@/hooks/useHackathons";
import {
  useHackathonProblems,
  useCreateProblem,
  useUpdateProblem,
  useSetProblemStatus,
  useActiveAllocation,
  useGenerateAllocationPreview,
  useConfirmAllocation,
  useReassignProblemAllocation,
} from "@/hooks/useProblemsAndAllocation";
import { useHackathonTeams } from "@/hooks/useTeams";
import type { Hackathon, AllocationStrategy } from "@/types";

interface ProblemBankAllocationPanelProps {
  hackathonId: string;
  hackathon?: Hackathon;
  toast: (msg: string, tone?: "success" | "error" | "info") => void;
}

export function ProblemBankAllocationPanel({
  hackathonId,
  hackathon,
  toast,
}: ProblemBankAllocationPanelProps) {
  const { data: hackathonData } = useHackathon(hackathonId);
  const currentHackathon = hackathonData?.hackathon || hackathon;
  const lifecycleStage = currentHackathon?.lifecycleStage || "draft";
  const isProblemAllocationActive = lifecycleStage === "problem_allocation";
  const isProblemAllocationUpcoming = [
    "draft",
    "registration_open",
    "registration_closed",
    "team_finalization",
    "hackathon_active",
  ].includes(lifecycleStage);

  const { data: problemsData, isLoading: problemsLoading, refetch: refetchProblems } = useHackathonProblems(hackathonId, true);
  const createMut = useCreateProblem(hackathonId);
  const updateMut = useUpdateProblem(hackathonId);
  const setStatusMut = useSetProblemStatus(hackathonId);

  const { data: allocationData, isLoading: allocLoading, refetch: refetchAlloc } = useActiveAllocation(hackathonId);
  const previewMut = useGenerateAllocationPreview(hackathonId);
  const confirmMut = useConfirmAllocation(hackathonId);
  const reassignMut = useReassignProblemAllocation(hackathonId);
  const { data: teamsData, refetch: refetchTeams } = useHackathonTeams(hackathonId);

  const [showForm, setShowForm] = useState(false);
  const [showLibraryModal, setShowLibraryModal] = useState(false);
  const [showCustomModal, setShowCustomModal] = useState(false);
  const [editingProblem, setEditingProblem] = useState<any | null>(null);
  const [editForm, setEditForm] = useState({ title: "", description: "", domain: "", requiredSkills: "", capacity: "" });

  const [strategy, setStrategy] = useState<AllocationStrategy>(
    currentHackathon?.problemAllocationStrategy || "ai_powered"
  );
  const [form, setForm] = useState({ title: "", description: "", domain: "", requiredSkills: "", capacity: "" });

  const [previewAllocation, setPreviewAllocation] = useState<any | null>(null);
  const [previewStats, setPreviewStats] = useState<any | null>(null);
  const [previewToken, setPreviewToken] = useState<string | null>(null);
  const [previewInvalidated, setPreviewInvalidated] = useState(false);

  const [confirmModalOpen, setConfirmModalOpen] = useState(false);
  const [reassignModalOpen, setReassignModalOpen] = useState(false);
  const [teamToReassign, setTeamToReassign] = useState<any | null>(null);
  const [reassignProblemId, setReassignProblemId] = useState<string>("");
  const [reassignReason, setReassignReason] = useState<string>("");

  const problems = problemsData?.problems ?? [];
  const confirmedAllocation = allocationData?.allocation ?? null;
  const teams = teamsData?.teams ?? [];
  const participatingTeams = teams.filter((t) => t.status !== "eliminated" && (t.status as string) !== "disqualified");
  const unfinalizedTeamsCount = participatingTeams.filter((t) => !t.isFinalized || t.status === "forming").length;
  const areTeamFinalizationPrereqsMet = Boolean(currentHackathon?.teamsFormed) && unfinalizedTeamsCount === 0;
  const assignedTeamsCount = participatingTeams.filter((t) => !!t.assignedProblem).length;
  const unassignedTeamsCount = participatingTeams.length - assignedTeamsCount;
  const isProblemAllocationCompleted = Boolean(
    ["problem_allocation", "evaluation", "results", "completed"].includes(lifecycleStage) &&
      currentHackathon?.problemAllocationStatus === "confirmed" &&
      (participatingTeams.length === 0 || unassignedTeamsCount === 0)
  );
  const activeProblems = problems.filter((p) => p.status === "active");

  const invalidatePreviewIfActive = () => {
    if (previewAllocation) {
      setPreviewInvalidated(true);
    }
  };

  const handleCreate = async () => {
    if (!form.title.trim() || !form.description.trim()) return toast("Title and description are required", "error");
    try {
      await createMut.mutateAsync({
        title: form.title,
        description: form.description,
        domain: form.domain,
        requiredSkills: form.requiredSkills.split(",").map((s) => s.trim()).filter(Boolean),
        capacity: form.capacity ? Number(form.capacity) : null,
        hackathonId,
      });
      setForm({ title: "", description: "", domain: "", requiredSkills: "", capacity: "" });
      setShowForm(false);
      invalidatePreviewIfActive();
      toast("Problem added to the bank.", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to create problem", "error");
    }
  };

  const handleToggleStatus = async (id: string, current: "active" | "disabled") => {
    try {
      await setStatusMut.mutateAsync({ id, status: current === "active" ? "disabled" : "active" });
      invalidatePreviewIfActive();
      toast(`Problem statement ${current === "active" ? "disabled" : "enabled"}.`, "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to update problem status", "error");
    }
  };

  const handleOpenEdit = (p: any) => {
    setEditingProblem(p);
    setEditForm({
      title: p.title || "",
      description: p.description || "",
      domain: p.domain || "",
      requiredSkills: Array.isArray(p.requiredSkills) ? p.requiredSkills.join(", ") : "",
      capacity: p.capacity !== null && p.capacity !== undefined ? String(p.capacity) : "",
    });
  };

  const handleSaveEdit = async () => {
    if (!editingProblem) return;
    if (!editForm.title.trim() || !editForm.description.trim()) {
      return toast("Title and description are required", "error");
    }
    try {
      await updateMut.mutateAsync({
        id: editingProblem._id,
        updates: {
          title: editForm.title.trim(),
          description: editForm.description.trim(),
          domain: editForm.domain.trim(),
          requiredSkills: editForm.requiredSkills.split(",").map((s) => s.trim()).filter(Boolean),
          capacity: editForm.capacity ? Number(editForm.capacity) : null,
        },
      });
      setEditingProblem(null);
      invalidatePreviewIfActive();
      refetchProblems();
      toast("Problem statement updated successfully.", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to update problem statement", "error");
    }
  };

  const handlePreview = async () => {
    if (!isProblemAllocationActive) {
      return toast(
        `Problem allocation can only be performed in the 'problem_allocation' lifecycle stage. Current stage: '${lifecycleStage}'.`,
        "error"
      );
    }
    try {
      const result = await previewMut.mutateAsync(strategy);
      if ((result as any).allAssigned) {
        setPreviewAllocation(null);
        setPreviewStats(null);
        setPreviewToken(null);
        setPreviewInvalidated(false);
        toast((result as any).message || "All eligible teams already have problem statements assigned.", "success");
      } else {
        setPreviewAllocation(result.allocation);
        setPreviewStats((result as any).stats || null);
        setPreviewToken((result as any).previewToken || null);
        setPreviewInvalidated(false);
        if (result.unassignedCount > 0) {
          toast(`${result.unassignedCount} team(s) could not be matched — all problems are at capacity.`, "info");
        } else {
          toast("Allocation preview generated. Review proposal below before confirming.", "success");
        }
      }
      refetchTeams();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to generate allocation preview", "error");
    }
  };

  const handleOpenConfirmDialog = () => {
    if (!isProblemAllocationActive) {
      return toast(
        `Cannot confirm allocation: Problem Allocation is not the active lifecycle stage. Current stage: '${lifecycleStage}'.`,
        "error"
      );
    }
    if (!previewAllocation) {
      return toast("No preview proposal to confirm. Please generate a preview first.", "error");
    }
    if (previewInvalidated) {
      return toast("Preview is outdated. Please regenerate preview before confirming.", "error");
    }
    setConfirmModalOpen(true);
  };

  const handleCommitConfirm = async () => {
    if (!previewAllocation) return;
    try {
      await confirmMut.mutateAsync({
        allocationId: previewAllocation._id,
        previewToken: previewToken || undefined,
      });
      setPreviewAllocation(null);
      setPreviewStats(null);
      setPreviewToken(null);
      setPreviewInvalidated(false);
      setConfirmModalOpen(false);
      await Promise.all([refetchTeams(), refetchAlloc()]);
      toast("Allocation confirmed and persisted. Teams have been notified.", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to confirm allocation", "error");
    }
  };

  const handleOpenReassign = (team: any) => {
    setTeamToReassign(team);
    const currentPId = typeof team.assignedProblem === "object" ? team.assignedProblem?._id : team.assignedProblem;
    setReassignProblemId(currentPId || (activeProblems[0]?._id ?? ""));
    setReassignReason("");
    setReassignModalOpen(true);
  };

  const handleSaveReassign = async () => {
    if (!teamToReassign || !reassignProblemId) return;
    try {
      await reassignMut.mutateAsync({
        teamId: teamToReassign._id,
        problemId: reassignProblemId,
        reason: reassignReason.trim(),
      });
      setReassignModalOpen(false);
      setTeamToReassign(null);
      setReassignReason("");
      invalidatePreviewIfActive();
      await Promise.all([refetchTeams(), refetchAlloc()]);
      toast("Problem statement reassigned successfully.", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to reassign problem statement", "error");
    }
  };

  return (
    <div className="space-y-6">
      {/* 1. Problem Statement Bank Card */}
      <Card className="border-2 border-[var(--hackhub-ink)] bg-white shadow-[3px_3px_0_var(--hackhub-ink)] rounded-2xl">
        <CardHeader className="border-b border-slate-100 pb-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <CardTitle className="flex items-center gap-2 text-base font-bold text-[#1F2937]">
                <Target className="h-4 w-4 text-[#0284C7]" /> Problem Statement Bank
              </CardTitle>
              <CardDescription className="text-xs text-[#64748B]">
                Problems available for this hackathon&apos;s allocation ({activeProblems.length} active of {problems.length}).
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                className="bg-[#FF4D26] hover:bg-[#E03D16] text-white font-bold border-2 border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)]"
                onClick={() => setShowLibraryModal(true)}
              >
                <BookOpen className="h-3.5 w-3.5 mr-1.5" /> Browse Library (100 Presets)
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="border-2 border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)] font-bold"
                onClick={() => setShowCustomModal(true)}
              >
                <Plus className="h-3.5 w-3.5 mr-1" /> Custom Problem
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setShowForm((v) => !v)}>
                {showForm ? "Cancel Quick Add" : "Quick Add"}
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="pt-4 space-y-4">
          {showForm && (
            <div className="space-y-3 rounded-xl border border-[--color-border] p-4 bg-gray-50/50">
              <div>
                <Label>Title</Label>
                <Input
                  value={form.title}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                  placeholder="e.g. AI-powered triage assistant"
                />
              </div>
              <div>
                <Label>Description</Label>
                <Textarea
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  placeholder="What should teams build?"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label>Domain</Label>
                  <Input
                    value={form.domain}
                    onChange={(e) => setForm({ ...form, domain: e.target.value })}
                    placeholder="e.g. Healthcare"
                  />
                </div>
                <div>
                  <Label>Team capacity (optional)</Label>
                  <Input
                    type="number"
                    min={1}
                    value={form.capacity}
                    onChange={(e) => setForm({ ...form, capacity: e.target.value })}
                    placeholder="Unlimited"
                  />
                </div>
              </div>
              <div>
                <Label>Required skills (comma separated)</Label>
                <Input
                  value={form.requiredSkills}
                  onChange={(e) => setForm({ ...form, requiredSkills: e.target.value })}
                  placeholder="e.g. Python, TensorFlow"
                />
              </div>
              <Button size="sm" onClick={handleCreate} loading={createMut.isPending}>
                Save problem
              </Button>
            </div>
          )}

          {problemsLoading && <Spinner label="Loading problems..." />}
          {!problemsLoading && problems.length === 0 && (
            <EmptyState
              icon={<Target className="h-5 w-5" />}
              title="No problems yet"
              description="Add problem statements before generating an allocation."
            />
          )}
          {!problemsLoading && problems.length > 0 && (
            <div className="divide-y divide-[--color-border]">
              {problems.map((p) => (
                <div key={p._id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 py-3">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="text-sm font-medium text-[--color-text]">
                        {p.code} · {p.title}
                      </p>
                      {p.isPreset && (
                        <span className="rounded-full bg-blue-50 border border-blue-200 px-2 py-0.5 text-[10px] font-bold text-blue-700">
                          Preset
                        </span>
                      )}
                      {p.snapshot?.isSnapshot && (
                        <span className="rounded-full bg-purple-50 border border-purple-200 px-2 py-0.5 text-[10px] font-bold text-purple-700">
                          Library Snapshot
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-[--color-muted]">
                      {p.domain || "No domain"}{" "}
                      {p.requiredSkills?.length > 0 && `· ${p.requiredSkills.join(", ")}`}
                      {p.capacity ? ` · capacity ${p.capacity}` : ""}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Badge tone={p.status === "active" ? "success" : "muted"}>{p.status}</Badge>
                    <Button size="sm" variant="ghost" onClick={() => handleOpenEdit(p)}>
                      <Pencil className="h-3 w-3 mr-1" /> Edit
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => handleToggleStatus(p._id, p.status)}>
                      {p.status === "active" ? "Disable" : "Enable"}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Library Browser Modal */}
      {showLibraryModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-200">
          <div className="relative w-full max-w-6xl max-h-[92vh] bg-white rounded-3xl overflow-hidden shadow-2xl flex flex-col border-3 border-[var(--hackhub-ink)]">
            <ProblemLibraryBrowser
              hackathonId={hackathonId}
              onClose={() => {
                setShowLibraryModal(false);
                invalidatePreviewIfActive();
                refetchProblems();
              }}
              onOpenCustomCreate={() => {
                setShowLibraryModal(false);
                setShowCustomModal(true);
              }}
            />
          </div>
        </div>
      )}

      {/* Create Custom Problem Modal */}
      <CreateCustomProblemModal
        hackathonId={hackathonId}
        isOpen={showCustomModal}
        onClose={() => setShowCustomModal(false)}
        onCreated={() => {
          setShowCustomModal(false);
          invalidatePreviewIfActive();
          refetchProblems();
          toast("Custom problem added successfully!", "success");
        }}
        toast={toast}
      />

      {/* Edit Problem Dialog */}
      <Dialog
        open={Boolean(editingProblem)}
        onClose={() => setEditingProblem(null)}
        title={`Edit Problem: ${editingProblem?.code || ""}`}
        description="Modify problem statement attributes. Any pending unconfirmed previews will be invalidated."
      >
        <div className="space-y-3.5 py-2">
          <div>
            <Label>Title</Label>
            <Input value={editForm.title} onChange={(e) => setEditForm({ ...editForm, title: e.target.value })} />
          </div>
          <div>
            <Label>Description</Label>
            <Textarea
              rows={3}
              value={editForm.description}
              onChange={(e) => setEditForm({ ...editForm, description: e.target.value })}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>Domain</Label>
              <Input value={editForm.domain} onChange={(e) => setEditForm({ ...editForm, domain: e.target.value })} />
            </div>
            <div>
              <Label>Team Capacity (optional)</Label>
              <Input
                type="number"
                min={1}
                value={editForm.capacity}
                onChange={(e) => setEditForm({ ...editForm, capacity: e.target.value })}
                placeholder="Unlimited"
              />
            </div>
          </div>
          <div>
            <Label>Required Skills (comma separated)</Label>
            <Input
              value={editForm.requiredSkills}
              onChange={(e) => setEditForm({ ...editForm, requiredSkills: e.target.value })}
              placeholder="e.g. Python, AI, React"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setEditingProblem(null)}>
              Cancel
            </Button>
            <Button onClick={handleSaveEdit} loading={updateMut.isPending}>
              Save Changes
            </Button>
          </div>
        </div>
      </Dialog>

      {/* 2. Problem Allocation Section Card */}
      <Card className="border-2 border-[var(--hackhub-ink)] bg-white shadow-[3px_3px_0_var(--hackhub-ink)] rounded-2xl">
        <CardHeader className="border-b border-slate-100 pb-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <CardTitle className="flex items-center gap-2 text-base font-bold text-[#1F2937]">
                <Wand2 className="h-4 w-4 text-[#0284C7]" /> Problem Allocation
              </CardTitle>
              <CardDescription className="text-xs text-[#64748B]">
                Match finalized teams to problems. Nothing is applied until you confirm.
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="rounded-lg bg-gray-100 border border-gray-200 px-2.5 py-1 font-medium text-gray-700">
                Teams: <strong className="text-gray-900">{participatingTeams.length}</strong> ({assignedTeamsCount} assigned, {unassignedTeamsCount} unassigned)
              </span>
              <span className="rounded-lg bg-gray-100 border border-gray-200 px-2.5 py-1 font-medium text-gray-700">
                Active Problems: <strong className="text-gray-900">{activeProblems.length}</strong>
              </span>
            </div>
          </div>
        </CardHeader>
        <CardContent className="pt-4 space-y-4">
          {isProblemAllocationUpcoming && (
            <div className="flex items-center gap-2.5 rounded-xl bg-blue-50 border border-blue-200 p-3.5 text-xs sm:text-sm text-blue-900">
              <Clock className="h-4 w-4 text-blue-600 shrink-0" />
              <span>
                <strong>Problem Allocation stage is upcoming.</strong> You can curate problem statements in the bank above now. Allocation preview generation and confirmation become available when advancing to the <strong>Problem Allocation</strong> stage in Hackathon Configuration → Schedule &amp; Lifecycle.
              </span>
            </div>
          )}

          {isProblemAllocationCompleted && (
            <div className="flex items-center gap-2.5 rounded-xl bg-gray-100 border border-gray-200 p-3.5 text-xs sm:text-sm text-gray-800">
              <Lock className="h-4 w-4 text-gray-600 shrink-0" />
              <span>
                <strong>Problem Allocation stage is completed.</strong> Confirmed problem assignments are active and displayed below in read-only mode.
              </span>
            </div>
          )}

          {participatingTeams.length > 0 && unassignedTeamsCount === 0 && !previewAllocation && (
            <div className="flex items-center gap-2.5 rounded-xl bg-emerald-50 border border-emerald-200 p-3.5 text-xs sm:text-sm text-emerald-800">
              <Check className="h-4 w-4 text-emerald-600 shrink-0" />
              <span>
                All {participatingTeams.length} participating team(s) have problem statements assigned. No additional allocations needed.
              </span>
            </div>
          )}

          {activeProblems.length === 0 && (
            <div className="flex items-center gap-2.5 rounded-xl bg-amber-50 border border-amber-200 p-3.5 text-xs sm:text-sm text-amber-800">
              <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
              <span>
                No active problem statements in the bank. Please activate or add problem statements above before allocating.
              </span>
            </div>
          )}

          {isProblemAllocationActive && !areTeamFinalizationPrereqsMet && (
            <div className="flex items-center gap-2.5 rounded-xl bg-amber-50 border border-amber-200 p-3.5 text-xs sm:text-sm text-amber-900">
              <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
              <span>
                <strong>Team finalisation prerequisites incomplete.</strong>{" "}
                {unfinalizedTeamsCount > 0
                  ? `${unfinalizedTeamsCount} eligible team(s) must be finalized in Team Formation & Finalisation before allocating problems.`
                  : "Complete Team Formation & Finalisation before running Problem Allocation."}
              </span>
            </div>
          )}

          <div className="flex flex-wrap items-end gap-3">
            <div className="w-56">
              <Label>Strategy</Label>
              <Select
                value={strategy}
                onChange={(e) => setStrategy(e.target.value as AllocationStrategy)}
                disabled={!isProblemAllocationActive || !areTeamFinalizationPrereqsMet || previewMut.isPending}
              >
                <option value="ai_powered">AI-powered (skills + domain)</option>
                <option value="skill_based">Skill-based</option>
                <option value="preference_based">Preference-based (domain)</option>
                <option value="random">Random</option>
              </Select>
            </div>
            <Button
              onClick={handlePreview}
              loading={previewMut.isPending}
              disabled={
                !isProblemAllocationActive ||
                !areTeamFinalizationPrereqsMet ||
                isProblemAllocationCompleted ||
                activeProblems.length === 0 ||
                participatingTeams.length === 0
              }
            >
              <Sparkles className="h-4 w-4" /> Generate preview
            </Button>
          </div>

          {allocLoading && <Spinner label="Loading allocation data..." />}

          {previewAllocation && (
            <div className="space-y-3 rounded-2xl border-2 border-amber-300 bg-amber-50/30 p-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Badge tone="warning">Preview Proposal — Not Yet Applied</Badge>
                  {previewInvalidated && <Badge tone="danger">Outdated — Data Changed</Badge>}
                </div>
                <div className="flex items-center gap-2">
                  <Button size="sm" variant="outline" onClick={() => setPreviewAllocation(null)}>
                    Discard preview
                  </Button>
                  <Button size="sm" variant="outline" onClick={handlePreview} loading={previewMut.isPending}>
                    <RefreshCw className="h-3 w-3 mr-1" /> Regenerate
                  </Button>
                  <Button
                    size="sm"
                    className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
                    onClick={handleOpenConfirmDialog}
                    disabled={previewInvalidated || !isProblemAllocationActive}
                  >
                    <Check className="h-3.5 w-3.5 mr-1" /> Confirm allocation
                  </Button>
                </div>
              </div>

              {previewInvalidated && (
                <div className="flex items-center gap-2 rounded-lg bg-amber-100 border border-amber-300 p-2.5 text-xs text-amber-900">
                  <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0" />
                  <span>
                    Problem bank items or participating team rosters have changed since this preview was generated. Please click <strong>Regenerate</strong> before confirming.
                  </span>
                </div>
              )}

              {previewStats && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  <div className="rounded-lg bg-white border border-amber-200 p-2 text-center">
                    <span className="text-gray-500 block">Proposed Matches</span>
                    <strong className="text-gray-900 text-sm">{previewStats.proposedAssignmentsCount}</strong>
                  </div>
                  <div className="rounded-lg bg-white border border-amber-200 p-2 text-center">
                    <span className="text-gray-500 block">Preserved Matches</span>
                    <strong className="text-gray-900 text-sm">{previewStats.assignedTeamsCount}</strong>
                  </div>
                  <div className="rounded-lg bg-white border border-amber-200 p-2 text-center">
                    <span className="text-gray-500 block">Unassigned Teams</span>
                    <strong className="text-gray-900 text-sm">{previewStats.unassignedTeamsCount}</strong>
                  </div>
                  <div className="rounded-lg bg-white border border-amber-200 p-2 text-center">
                    <span className="text-gray-500 block">Active Problems</span>
                    <strong className="text-gray-900 text-sm">{previewStats.activeProblemsCount}</strong>
                  </div>
                </div>
              )}

              <div className="divide-y divide-amber-200 rounded-xl border border-amber-200 bg-white">
                {previewAllocation.entries.map((e: any, idx: number) => {
                  const team = typeof e.team === "string" ? null : e.team;
                  const problem = typeof e.problem === "string" ? null : e.problem;
                  return (
                    <div key={e._id || `entry-${idx}`} className="p-3">
                      <div className="flex items-center justify-between">
                        <p className="text-sm font-semibold text-gray-900">{team?.teamName ?? "Team"}</p>
                        <div className="flex items-center gap-1.5">
                          {e.conflict && <Badge tone="warning">Capacity / Match Advisory</Badge>}
                          <Badge tone="primary">{problem?.title ?? "Problem"}</Badge>
                        </div>
                      </div>
                      {e.matchReasons?.length > 0 && (
                        <p className="mt-1 text-xs text-gray-600">{e.matchReasons.join(" · ")}</p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {confirmedAllocation && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Badge tone="success">
                    {isProblemAllocationActive ? "Confirmed Allocation" : "Confirmed (Read-only)"}
                  </Badge>
                  {confirmedAllocation.confirmedAt && (
                    <span className="text-xs text-gray-500">
                      Confirmed on {new Date(confirmedAllocation.confirmedAt).toLocaleDateString()}
                    </span>
                  )}
                </div>
              </div>
              <div className="divide-y divide-[--color-border] rounded-xl border border-[--color-border] bg-white">
                {confirmedAllocation.entries.map((e: any) => {
                  const team = typeof e.team === "string" ? null : e.team;
                  const problem = typeof e.problem === "string" ? null : e.problem;
                  return (
                    <div key={e._id} className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <p className="text-sm font-semibold text-[--color-text]">{team?.teamName ?? "Team"}</p>
                          {problem?.code && (
                            <span className="font-mono text-[10px] text-gray-500 bg-gray-100 px-1.5 py-0.5 rounded">
                              {problem.code}
                            </span>
                          )}
                        </div>
                        {e.matchReasons?.length > 0 && (
                          <p className="mt-0.5 text-xs text-[--color-muted]">{e.matchReasons.join(" · ")}</p>
                        )}
                      </div>
                      <div className="flex items-center gap-2 self-start sm:self-auto">
                        <Badge tone="primary">{problem?.title ?? "Problem"}</Badge>
                        {isProblemAllocationActive && team && (
                          <Button size="sm" variant="ghost" onClick={() => handleOpenReassign(team)}>
                            Reassign
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Confirmation Dialog */}
      <Dialog
        open={confirmModalOpen}
        onClose={() => setConfirmModalOpen(false)}
        title="Confirm Problem Statement Allocation?"
        description="Persist proposed problem assignments to all eligible teams. Review the impact summary before confirming."
      >
        <div className="space-y-4 py-2">
          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="rounded-xl border border-gray-200 bg-gray-50 p-3 text-center">
              <span className="text-gray-500 block">Proposed Assignments</span>
              <strong className="text-gray-900 text-lg">
                {previewStats?.proposedAssignmentsCount ?? previewAllocation?.entries?.length ?? 0}
              </strong>
            </div>
            <div className="rounded-xl border border-gray-200 bg-gray-50 p-3 text-center">
              <span className="text-gray-500 block">Preserved Matches</span>
              <strong className="text-gray-900 text-lg">
                {previewStats?.assignedTeamsCount ?? assignedTeamsCount}
              </strong>
            </div>
          </div>

          <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-800">
            <AlertTriangle className="h-4 w-4 text-amber-600 inline mr-1.5 mb-0.5" />
            <span>
              Confirmation will write problem statements to team records and send notification messages to all team members.
            </span>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setConfirmModalOpen(false)}>
              Cancel
            </Button>
            <Button
              className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
              onClick={handleCommitConfirm}
              loading={confirmMut.isPending}
            >
              Confirm & Save Allocation
            </Button>
          </div>
        </div>
      </Dialog>

      {/* Reassign Problem Dialog */}
      <Dialog
        open={reassignModalOpen}
        onClose={() => setReassignModalOpen(false)}
        title={`Reassign Problem: ${teamToReassign?.teamName || "Team"}`}
        description="Select a replacement problem statement from the active problem bank."
      >
        <div className="space-y-3.5 py-2">
          <div>
            <Label>Team</Label>
            <Input value={teamToReassign?.teamName || ""} disabled />
          </div>
          <div>
            <Label>Replacement Problem Statement</Label>
            <Select value={reassignProblemId} onChange={(e) => setReassignProblemId(e.target.value)}>
              {activeProblems.map((p) => (
                <option key={p._id} value={p._id}>
                  {p.code} · {p.title} {p.capacity ? `(Capacity: ${p.capacity})` : ""}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label>Reassignment Reason (optional)</Label>
            <Input
              value={reassignReason}
              onChange={(e) => setReassignReason(e.target.value)}
              placeholder="e.g. Skill preference adjustment or organizer review"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setReassignModalOpen(false)}>
              Cancel
            </Button>
            <Button
              className="bg-[#FF4D26] hover:bg-[#E03D16] text-white font-bold"
              onClick={handleSaveReassign}
              loading={reassignMut.isPending}
            >
              Confirm Reassignment
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
