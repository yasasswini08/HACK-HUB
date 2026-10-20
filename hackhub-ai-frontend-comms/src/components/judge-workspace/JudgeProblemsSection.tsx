import { useState } from "react";
import { Plus, Trash2, Target, CheckCircle2, AlertCircle, BookOpen } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/Textarea";
import { Select } from "@/components/ui/Select";
import { Label } from "@/components/ui/Label";
import { Spinner } from "@/components/ui/Spinner";
import { EmptyState } from "@/components/ui/EmptyState";
import { ProblemLibraryBrowser } from "@/components/problems/ProblemLibraryBrowser";
import { CreateCustomProblemModal } from "@/components/problems/CreateCustomProblemModal";
import {
  useHackathonProblems,
  useCreateProblem,
  useSetProblemStatus,
  useDeleteProblem,
} from "@/hooks/useProblemsAndAllocation";
import { useToast } from "@/hooks/useToast";
import type { ProblemStatement } from "@/types";

export function JudgeProblemsSection({ hackathonId }: { hackathonId: string }) {
  const { toast } = useToast();
  const { data, isLoading, refetch } = useHackathonProblems(hackathonId, true);
  const createMut = useCreateProblem(hackathonId);
  const statusMut = useSetProblemStatus(hackathonId);
  const deleteMut = useDeleteProblem(hackathonId);

  const [showAddForm, setShowAddForm] = useState(false);
  const [showLibraryModal, setShowLibraryModal] = useState(false);
  const [showCustomModal, setShowCustomModal] = useState(false);
  const [form, setForm] = useState({
    title: "",
    description: "",
    domain: "ai",
    difficulty: "medium" as "easy" | "medium" | "hard",
    requiredSkills: "",
    constraints: "",
    expectedOutcome: "",
    capacity: "5",
  });

  const problems = data?.problems || [];

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.title.trim() || !form.description.trim()) {
      return toast("Title and description are required", "error");
    }
    try {
      await createMut.mutateAsync({
        title: form.title,
        description: form.description,
        domain: form.domain,
        difficulty: form.difficulty,
        requiredSkills: form.requiredSkills
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        constraints: form.constraints,
        expectedOutcome: form.expectedOutcome,
        capacity: form.capacity ? Number(form.capacity) : undefined,
      });
      toast("Problem statement added to Hackathon Bank", "success");
      setForm({
        title: "",
        description: "",
        domain: "ai",
        difficulty: "medium",
        requiredSkills: "",
        constraints: "",
        expectedOutcome: "",
        capacity: "5",
      });
      setShowAddForm(false);
      refetch();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to create problem", "error");
    }
  };

  const handleToggleStatus = async (p: ProblemStatement) => {
    const nextStatus = p.status === "active" ? "disabled" : "active";
    try {
      await statusMut.mutateAsync({ id: p._id, status: nextStatus });
      toast(`Problem status set to ${nextStatus}`, "success");
      refetch();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to update status", "error");
    }
  };

  const handleDelete = async (id: string) => {
    if (!window.confirm("Delete this problem statement?")) return;
    try {
      await deleteMut.mutateAsync(id);
      toast("Problem deleted", "success");
      refetch();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to delete", "error");
    }
  };

  if (isLoading) return <Spinner label="Loading Problem Statement Bank..." />;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-5 bg-white border-3 border-[var(--hackhub-ink)] rounded-[20px] shadow-[0_4px_0_var(--hackhub-ink)]">
        <div>
          <div className="flex items-center gap-2">
            <Target className="h-5 w-5 text-purple-600" />
            <h2 className="text-xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
              Problem Statement Bank
            </h2>
          </div>
          <p className="mt-1 text-xs text-[var(--hackhub-ink)]/70 max-w-xl">
            Curate and manage theme challenges, domains, and allocations available for student teams.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            className="font-bold bg-[#FF4D26] hover:bg-[#E03D16] text-white border-2 border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)]"
            onClick={() => setShowLibraryModal(true)}
          >
            <BookOpen className="h-4 w-4 mr-1.5" /> Browse Library (100 Presets)
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="font-bold border-2 border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)]"
            onClick={() => setShowCustomModal(true)}
          >
            <Plus className="h-4 w-4 mr-1" /> Custom Problem
          </Button>
          <Button
            size="sm"
            className="font-bold bg-[var(--hackhub-ink)] hover:bg-[var(--hackhub-ink)]/90 text-white shadow-[0_2px_0_var(--hackhub-ink)]"
            onClick={() => setShowAddForm((v) => !v)}
          >
            <Plus className="h-4 w-4 mr-1" /> {showAddForm ? "Cancel Quick Add" : "Quick Add"}
          </Button>
        </div>
      </div>

      {/* Add Form */}
      {showAddForm && (
        <Card className="p-6 border-3 border-[var(--hackhub-ink)] rounded-[20px] bg-white shadow-[0_4px_0_var(--hackhub-ink)]">
          <form onSubmit={handleCreate} className="space-y-4">
            <h3 className="text-base font-bold text-[var(--hackhub-ink)]">Create New Problem Statement</h3>
            <div>
              <Label>Problem Title *</Label>
              <Input
                required
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                placeholder="e.g., AI-Powered Disaster Relief Coordinator"
                className="mt-1"
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <Label>Domain / Track</Label>
                <Input
                  value={form.domain}
                  onChange={(e) => setForm({ ...form, domain: e.target.value })}
                  placeholder="e.g. AI / Healthcare / Fintech"
                  className="mt-1"
                />
              </div>

              <div>
                <Label>Difficulty</Label>
                <Select
                  value={form.difficulty}
                  onChange={(e) => setForm({ ...form, difficulty: e.target.value as "easy" | "medium" | "hard" })}
                  className="mt-1"
                >
                  <option value="easy">Easy</option>
                  <option value="medium">Medium</option>
                  <option value="hard">Hard</option>
                </Select>
              </div>

              <div>
                <Label>Max Capacity</Label>
                <Input
                  type="number"
                  min={1}
                  max={50}
                  value={form.capacity}
                  onChange={(e) => setForm({ ...form, capacity: e.target.value })}
                  className="mt-1"
                />
              </div>
            </div>

            <div>
              <Label>Required Skills (comma-separated)</Label>
              <Input
                value={form.requiredSkills}
                onChange={(e) => setForm({ ...form, requiredSkills: e.target.value })}
                placeholder="React, Python, PyTorch, MongoDB"
                className="mt-1"
              />
            </div>

            <div>
              <Label>Detailed Problem Description & Requirements *</Label>
              <Textarea
                required
                rows={3}
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                placeholder="Describe the real-world problem, target users, and expected technical deliverables..."
                className="mt-1 text-sm"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setShowAddForm(false)}>
                Cancel
              </Button>
              <Button type="submit" loading={createMut.isPending} className="bg-[var(--hackhub-ink)] text-white font-bold">
                Save to Problem Bank
              </Button>
            </div>
          </form>
        </Card>
      )}

      {/* List */}
      {problems.length === 0 ? (
        <EmptyState
          icon={<Target className="h-8 w-8 text-[var(--hackhub-ink)]" />}
          title="No Problem Statements Defined"
          description="Click 'Add Problem Statement' above to add challenges for this hackathon."
        />
      ) : (
        <div className="grid gap-3">
          {problems.map((p) => (
            <Card
              key={p._id}
              className="p-5 border-2 border-[var(--hackhub-ink)] bg-white rounded-xl shadow-[2px_2px_0_var(--hackhub-ink)] space-y-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h4 className="text-base font-bold text-[var(--hackhub-ink)]">{p.title}</h4>
                  <Badge tone={p.status === "active" ? "success" : "muted"}>{p.status}</Badge>
                  {p.domain && <Badge tone="primary" className="uppercase font-mono text-[10px]">{p.domain}</Badge>}
                  {p.difficulty && <Badge tone="muted" className="capitalize text-[10px]">{p.difficulty}</Badge>}
                </div>

                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    className="text-xs"
                    onClick={() => handleToggleStatus(p)}
                    loading={statusMut.isPending}
                  >
                    {p.status === "active" ? "Disable" : "Enable"}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-red-600 hover:text-red-700 hover:bg-red-50"
                    onClick={() => handleDelete(p._id)}
                    loading={deleteMut.isPending}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </div>

              <p className="text-xs text-[var(--hackhub-ink)]/75 leading-relaxed">{p.description}</p>
            </Card>
          ))}
        </div>
      )}
      {showLibraryModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-200">
          <div className="relative w-full max-w-6xl max-h-[92vh] bg-white rounded-3xl overflow-hidden shadow-2xl flex flex-col border-3 border-[var(--hackhub-ink)]">
            <ProblemLibraryBrowser
              hackathonId={hackathonId}
              onClose={() => {
                setShowLibraryModal(false);
                refetch();
              }}
              onOpenCustomCreate={() => {
                setShowLibraryModal(false);
                setShowCustomModal(true);
              }}
            />
          </div>
        </div>
      )}

      <CreateCustomProblemModal
        hackathonId={hackathonId}
        isOpen={showCustomModal}
        onClose={() => setShowCustomModal(false)}
        onCreated={() => {
          setShowCustomModal(false);
          refetch();
          toast("Custom problem added successfully!", "success");
        }}
        toast={toast}
      />
    </div>
  );
}
