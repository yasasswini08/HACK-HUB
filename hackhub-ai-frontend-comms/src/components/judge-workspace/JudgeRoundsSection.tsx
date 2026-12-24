import { useState } from "react";
import { useForm, useFieldArray } from "react-hook-form";
import { Layers, Plus, Trash2, PlayCircle, CheckCircle2, Clock } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/Textarea";
import { Select } from "@/components/ui/Select";
import { Label } from "@/components/ui/Label";
import { Spinner } from "@/components/ui/Spinner";
import { EmptyState } from "@/components/ui/EmptyState";
import { StatusBadge } from "@/components/common/StatusBadge";
import { useReviewRounds, useCreateReviewRound, useActivateReviewRound, useCompleteReviewRound } from "@/hooks/useReviewRounds";
import { useToast } from "@/hooks/useToast";
import { formatDate, fromLocalDateTimeInput, resolveHackathonTimezone, resolveRoundTimezone } from "@/lib/utils";
import type { RoundType, SubmissionType } from "@/types";

interface CriterionForm {
  key: string;
  name: string;
  description: string;
  aiPrompt: string;
  mandatory: boolean;
  maxScore: number;
  passingScore: number;
}

interface RoundFormData {
  title: string;
  roundType: RoundType;
  submissionType: SubmissionType;
  deadline: string;
  criteria: CriterionForm[];
}

export function JudgeRoundsSection({
  hackathonId,
  maxRounds,
  createdRounds,
  timezone,
  readOnly = true,
}: {
  hackathonId: string;
  maxRounds: number;
  createdRounds: number;
  timezone?: string;
  readOnly?: boolean;
}) {
  const effectiveTimezone = resolveHackathonTimezone(timezone);
  const { toast } = useToast();
  const { data, isLoading, refetch } = useReviewRounds(hackathonId);
  const activateMut = useActivateReviewRound(hackathonId);
  const completeMut = useCompleteReviewRound(hackathonId);
  const createMut = useCreateReviewRound(hackathonId);
  const [showForm, setShowForm] = useState(false);

  const { register, control, handleSubmit, reset } = useForm<RoundFormData>({
    defaultValues: {
      title: "",
      roundType: "code",
      submissionType: "github",
      deadline: "",
      criteria: [
        {
          key: "innovation",
          name: "Innovation & Originality",
          description: "Assess novelty and uniqueness.",
          aiPrompt: "Evaluate the novelty, creativity, and unique value proposition of this project.",
          mandatory: false,
          maxScore: 25,
          passingScore: 0,
        },
      ],
    },
  });

  const { fields, append, remove } = useFieldArray({ control, name: "criteria" });

  const onSubmit = async (formData: RoundFormData) => {
    try {
      await createMut.mutateAsync({
        title: formData.title,
        roundType: formData.roundType,
        submissionType: formData.submissionType,
        deadline: formData.deadline ? (fromLocalDateTimeInput(formData.deadline, effectiveTimezone) || undefined) : undefined,
        evaluationCriteria: formData.criteria.map((c) => ({
          ...c,
          maxScore: Number(c.maxScore),
          passingScore: Number(c.passingScore),
        })),
      });
      toast("Review round created successfully", "success");
      setShowForm(false);
      reset();
      refetch();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to create round", "error");
    }
  };

  if (isLoading) return <Spinner label="Loading review rounds..." />;

  const rounds = data?.reviewRounds || [];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-5 bg-white border-3 border-[var(--hackhub-ink)] rounded-[20px] shadow-[0_4px_0_var(--hackhub-ink)]">
        <div>
          <div className="flex items-center gap-2">
            <Layers className="h-5 w-5 text-purple-600" />
            <h2 className="text-xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
              Review Rounds
            </h2>
          </div>
          <p className="mt-1 text-xs text-[var(--hackhub-ink)]/70 max-w-xl">
            {readOnly
              ? `Configured rounds, schedules, and rubric criteria (${createdRounds}/${maxRounds} configured). Round progression is managed by the Organizer.`
              : `Manage stage progression, criteria rubrics, and round lifecycle (${createdRounds}/${maxRounds} configured).`}
          </p>
        </div>

        {!readOnly && createdRounds < maxRounds && (
          <Button
            size="sm"
            className="font-bold bg-[var(--hackhub-ink)] hover:bg-[var(--hackhub-ink)]/90 text-white shadow-[0_2px_0_var(--hackhub-ink)]"
            onClick={() => setShowForm((v) => !v)}
          >
            <Plus className="h-4 w-4 mr-1" /> {showForm ? "Cancel" : "New Review Round"}
          </Button>
        )}
      </div>

      {/* Round Create Form */}
      {showForm && (
        <Card className="p-6 border-3 border-[var(--hackhub-ink)] rounded-[20px] bg-white shadow-[0_4px_0_var(--hackhub-ink)]">
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
            <h3 className="text-base font-bold text-[var(--hackhub-ink)]">Create New Review Round</h3>
            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <Label>Round Title *</Label>
                <Input placeholder="Round 1 — Code Review" {...register("title", { required: true })} className="mt-1" />
              </div>
              <div>
                <Label>Round Type</Label>
                <Select {...register("roundType")} className="mt-1">
                  <option value="code">Code</option>
                  <option value="demo">Demo</option>
                  <option value="presentation">Presentation</option>
                  <option value="final">Final</option>
                </Select>
              </div>
              <div>
                <Label>Submission Type</Label>
                <Select {...register("submissionType")} className="mt-1">
                  <option value="github">GitHub Repo</option>
                  <option value="video">Video Walkthrough</option>
                  <option value="presentation">Pitch Deck / Presentation</option>
                  <option value="live">Live Project Demo</option>
                </Select>
              </div>
            </div>

            <div>
              <Label>Evaluation Deadline (Optional)</Label>
              <Input type="datetime-local" {...register("deadline")} className="mt-1" />
            </div>

            <div className="space-y-3 pt-2">
              <Label className="text-xs font-bold uppercase tracking-wider text-[var(--hackhub-ink)]/70">
                Evaluation Criteria Rubric
              </Label>
              {fields.map((f, idx) => (
                <div key={f.id} className="rounded-xl border-2 border-[var(--hackhub-ink)]/15 bg-slate-50 p-4 space-y-3">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Input placeholder="Key (e.g. innovation)" {...register(`criteria.${idx}.key` as const, { required: true })} />
                    <Input placeholder="Display Name (e.g. Innovation)" {...register(`criteria.${idx}.name` as const, { required: true })} />
                  </div>
                  <Textarea rows={2} placeholder="AI Prompt instruction..." {...register(`criteria.${idx}.aiPrompt` as const, { required: true })} />
                  <div className="grid grid-cols-3 gap-3 items-center">
                    <div>
                      <Label className="text-xs">Max Score</Label>
                      <Input type="number" min={1} {...register(`criteria.${idx}.maxScore` as const, { required: true, valueAsNumber: true })} />
                    </div>
                    <div>
                      <Label className="text-xs">Passing Score</Label>
                      <Input type="number" min={0} {...register(`criteria.${idx}.passingScore` as const, { valueAsNumber: true })} />
                    </div>
                    <label className="flex items-center gap-2 text-xs font-semibold text-[var(--hackhub-ink)] pt-4">
                      <input type="checkbox" {...register(`criteria.${idx}.mandatory` as const)} /> Mandatory
                    </label>
                  </div>
                  {fields.length > 1 && (
                    <Button type="button" size="sm" variant="ghost" onClick={() => remove(idx)} className="text-red-600">
                      <Trash2 className="h-3.5 w-3.5 mr-1" /> Remove
                    </Button>
                  )}
                </div>
              ))}
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() =>
                  append({
                    key: "",
                    name: "",
                    description: "",
                    aiPrompt: "",
                    mandatory: false,
                    maxScore: 25,
                    passingScore: 0,
                  })
                }
              >
                <Plus className="h-3.5 w-3.5 mr-1" /> Add Criterion
              </Button>
            </div>

            <div className="flex justify-end gap-2 pt-4">
              <Button type="button" variant="outline" onClick={() => setShowForm(false)}>
                Cancel
              </Button>
              <Button type="submit" loading={createMut.isPending} className="bg-[var(--hackhub-ink)] text-white font-bold">
                Create Round
              </Button>
            </div>
          </form>
        </Card>
      )}

      {/* Rounds list */}
      {rounds.length === 0 ? (
        <EmptyState
          icon={<Layers className="h-8 w-8 text-[var(--hackhub-ink)]" />}
          title="No Review Rounds Configured"
          description="Create the first review round to start evaluating submissions."
        />
      ) : (
        <div className="space-y-4">
          {rounds.map((round) => (
            <Card
              key={round._id}
              className="p-5 border-2 border-[var(--hackhub-ink)] bg-white rounded-2xl shadow-[2px_2px_0_var(--hackhub-ink)] space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
                      Round {round.roundNumber} — {round.title}
                    </h3>
                    <StatusBadge status={round.status} />
                  </div>
                  <p className="mt-1 text-xs text-[var(--hackhub-ink)]/60 capitalize">
                    {round.roundType} round · Evaluates {round.submissionType} · {round.evaluationCriteria.length} criteria
                  </p>
                  {(() => {
                    const rAny = round as any;
                    const rTz = resolveRoundTimezone(rAny.timezone, effectiveTimezone);
                    const rStart = rAny.startAt;
                    const rEnd = rAny.endAt || round.deadline;
                    const isConfigured = Boolean(rStart && rEnd);
                    return (
                      <p className="mt-1 text-[11px] font-mono text-slate-600">
                        {isConfigured
                          ? `Window (${rTz}): ${formatDate(rStart, true, rTz)} – ${formatDate(rEnd, true, rTz)}`
                          : "Schedule: Not Configured"}
                      </p>
                    );
                  })()}
                </div>

                <div className="flex items-center gap-2">
                  {!readOnly && round.status === "pending" && (
                    <Button
                      size="sm"
                      loading={activateMut.isPending}
                      onClick={async () => {
                        try {
                          await activateMut.mutateAsync(round._id);
                          toast("Round activated", "success");
                          refetch();
                        } catch (e) {
                          toast(e instanceof Error ? e.message : "Failed to activate", "error");
                        }
                      }}
                      className="bg-purple-600 hover:bg-purple-700 text-white font-bold"
                    >
                      <PlayCircle className="h-4 w-4 mr-1.5" /> Activate Round
                    </Button>
                  )}
                  {!readOnly && round.status === "active" && (
                    <Button
                      size="sm"
                      variant="outline"
                      loading={completeMut.isPending}
                      onClick={async () => {
                        try {
                          await completeMut.mutateAsync(round._id);
                          toast("Round completed", "success");
                          refetch();
                        } catch (e) {
                          toast(e instanceof Error ? e.message : "Failed to complete", "error");
                        }
                      }}
                      className="border-2 border-[var(--hackhub-ink)] font-bold"
                    >
                      <CheckCircle2 className="h-4 w-4 mr-1.5 text-emerald-600" /> Complete Round
                    </Button>
                  )}
                </div>
              </div>

              {/* Criteria chips */}
              <div className="flex flex-wrap gap-2 pt-2 border-t border-[var(--hackhub-ink)]/10 text-xs">
                {round.evaluationCriteria.map((c) => (
                  <span
                    key={c.key}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 text-[var(--hackhub-ink)] border border-slate-200"
                  >
                    <span className="font-semibold">{c.name}</span>
                    <span className="font-mono text-purple-700 font-bold">{c.maxScore}p</span>
                  </span>
                ))}
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
