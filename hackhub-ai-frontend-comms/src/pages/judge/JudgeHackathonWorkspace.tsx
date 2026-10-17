import { useState } from "react";
import { useParams, Link, useNavigate } from "react-router-dom";
import { useForm, useFieldArray } from "react-hook-form";
import {
  ArrowLeft, Layers, PlayCircle, CheckCircle2, Plus, Trash2, Sparkles,
  Trophy, Gavel, RefreshCw, MessageSquare, Target,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/Textarea";
import { Select } from "@/components/ui/Select";
import { Label } from "@/components/ui/Label";
import { Spinner } from "@/components/ui/Spinner";
import { ErrorState } from "@/components/ui/ErrorState";
import { EmptyState } from "@/components/ui/EmptyState";
import { Dialog } from "@/components/ui/Dialog";
import { StatusBadge } from "@/components/common/StatusBadge";
import { useHackathon } from "@/hooks/useHackathons";
import { useReviewRounds, useCreateReviewRound, useActivateReviewRound, useCompleteReviewRound } from "@/hooks/useReviewRounds";
import { useHackathonTeams } from "@/hooks/useTeams";
import { useLeaderboard, useGenerateAllReports, useRegenerateReport } from "@/hooks/useAIReports";
import { useJudgmentsForRound, useCreateJudgment, useFinalizeJudgment } from "@/hooks/useJudgments";
import { useToast } from "@/hooks/useToast";
import { useAuth } from "@/hooks/useAuth";
import { useOpenThread } from "@/hooks/useConversations";
import { useHackathonProblems, useCreateProblem, useSetProblemStatus, useDeleteProblem } from "@/hooks/useProblemsAndAllocation";
import { cn } from "@/lib/utils";
import type { JudgmentDecision, RoundType, SubmissionType } from "@/types";

import { AiVsHumanComparison } from "@/components/analytics/AiVsHumanComparison";
import { ProjectScreeningCenterModal } from "@/components/judge/ProjectScreeningCenterModal";

const tabs = ["Rounds", "Teams", "Problem Bank", "AI Leaderboard", "Judgments", "AI vs Human"] as const;
type Tab = (typeof tabs)[number];

export function JudgeHackathonWorkspace() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { toast } = useToast();
  const { user } = useAuth();
  const [tab, setTab] = useState<Tab>("Rounds");
  const [screeningTeam, setScreeningTeam] = useState<{
    _id: string;
    teamName: string;
    teamNumber: number;
    members?: { _id: string; name: string; email: string; preferredDomain?: string }[];
  } | null>(null);

  const { data, isLoading, isError, error, refetch } = useHackathon(id);
  const { organizerJudge: messageOrgMut } = useOpenThread();

  if (isLoading) return <Spinner label="Loading hackathon..." />;
  if (isError || !data?.hackathon) return <ErrorState message={error instanceof Error ? error.message : "Not found"} onRetry={() => refetch()} />;
  const h = data.hackathon;

  const handleMessageOrganizer = async () => {
    try {
      const result = await messageOrgMut.mutateAsync({ hackathonId: h._id, judgeId: user?._id ?? "" });
      navigate("/judge/messages", { state: { conversationId: result.conversation._id } });
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not open conversation", "error");
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <Link to="/judge/hackathons" className="flex items-center gap-1.5 text-sm font-medium text-[--color-muted] hover:text-[--color-text]">
        <ArrowLeft className="h-4 w-4" /> Back to assigned hackathons
      </Link>

      <Card className="p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={h.status} />
            <Badge tone="muted">{h.reviewRoundsCreated}/{h.numberOfRounds} rounds created</Badge>
          </div>
          <Button size="sm" variant="outline" onClick={handleMessageOrganizer} loading={messageOrgMut.isPending}>
            <MessageSquare className="h-3.5 w-3.5" /> Message organizer
          </Button>
        </div>
        <h1 className="mt-2 text-2xl font-bold text-[--color-text]">{h.title}</h1>
      </Card>

      <div className="flex gap-1 overflow-x-auto rounded-xl border border-[--color-border] bg-white p-1">
        {tabs.map((t) => (
          <button key={t} onClick={() => setTab(t)} className={cn("rounded-lg px-4 py-2 text-sm font-medium whitespace-nowrap", tab === t ? "bg-[--color-primary-light] text-[--color-primary]" : "text-[--color-muted] hover:bg-slate-50")}>
            {t}
          </button>
        ))}
      </div>

      {tab === "Rounds" && <RoundsTab hackathonId={h._id} maxRounds={h.numberOfRounds} createdRounds={h.reviewRoundsCreated} />}
      {tab === "Teams" && <TeamsTab hackathonId={h._id} onScreenTeam={(t) => setScreeningTeam(t)} />}
      {tab === "Problem Bank" && <JudgeProblemsTab hackathonId={h._id} toast={toast} />}
      {tab === "AI Leaderboard" && <LeaderboardTab hackathonId={h._id} />}
      {tab === "Judgments" && <JudgmentsTab hackathonId={h._id} onScreenTeam={(t) => setScreeningTeam(t)} />}
      {tab === "AI vs Human" && <AiVsHumanComparison hackathonId={h._id} />}

      {screeningTeam && (
        <ProjectScreeningCenterModal
          hackathonId={h._id}
          teamId={screeningTeam._id}
          teamName={screeningTeam.teamName}
          teamNumber={screeningTeam.teamNumber}
          members={screeningTeam.members}
          open={!!screeningTeam}
          onClose={() => setScreeningTeam(null)}
          onSuccess={() => {
            // refresh data
          }}
        />
      )}
    </div>
  );
}

function RoundsTab({ hackathonId, maxRounds, createdRounds }: { hackathonId: string; maxRounds: number; createdRounds: number }) {
  const { toast } = useToast();
  const { data, isLoading } = useReviewRounds(hackathonId);
  const activateMut = useActivateReviewRound(hackathonId);
  const completeMut = useCompleteReviewRound(hackathonId);
  const [showForm, setShowForm] = useState(false);

  return (
    <div className="space-y-4">
      {createdRounds < maxRounds && (
        <div className="flex justify-end">
          <Button size="sm" onClick={() => setShowForm((v) => !v)}>
            <Plus className="h-4 w-4" /> {showForm ? "Cancel" : "New review round"}
          </Button>
        </div>
      )}
      {showForm && <CreateRoundForm hackathonId={hackathonId} onDone={() => setShowForm(false)} />}

      {isLoading && <Spinner label="Loading rounds..." />}
      {!isLoading && (data?.reviewRounds.length ?? 0) === 0 && (
        <EmptyState icon={<Layers className="h-5 w-5" />} title="No review rounds yet" description="Create the first round to start evaluating submissions." />
      )}
      <div className="space-y-3">
        {data?.reviewRounds.map((round) => (
          <Card key={round._id} className="p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <p className="text-sm font-semibold text-[--color-text]">Round {round.roundNumber} — {round.title}</p>
                  <StatusBadge status={round.status} />
                </div>
                <p className="mt-1 text-xs text-[--color-muted] capitalize">{round.roundType} · evaluates {round.submissionType} · {round.evaluationCriteria.length} criteria</p>
              </div>
              <div className="flex gap-2">
                {round.status === "pending" && (
                  <Button size="sm" loading={activateMut.isPending} onClick={async () => {
                    try { await activateMut.mutateAsync(round._id); toast("Round activated", "success"); }
                    catch (e) { toast(e instanceof Error ? e.message : "Failed", "error"); }
                  }}>
                    <PlayCircle className="h-4 w-4" /> Activate
                  </Button>
                )}
                {round.status === "active" && (
                  <Button size="sm" variant="outline" loading={completeMut.isPending} onClick={async () => {
                    try { await completeMut.mutateAsync(round._id); toast("Round completed", "success"); }
                    catch (e) { toast(e instanceof Error ? e.message : "Failed", "error"); }
                  }}>
                    <CheckCircle2 className="h-4 w-4" /> Complete
                  </Button>
                )}
              </div>
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}

interface CriterionForm { key: string; name: string; description: string; aiPrompt: string; mandatory: boolean; maxScore: number; passingScore: number; }
interface RoundFormData { title: string; roundType: RoundType; submissionType: SubmissionType; deadline: string; criteria: CriterionForm[]; }

function CreateRoundForm({ hackathonId, onDone }: { hackathonId: string; onDone: () => void }) {
  const { toast } = useToast();
  const createMut = useCreateReviewRound(hackathonId);
  const { register, control, handleSubmit } = useForm<RoundFormData>({
    defaultValues: {
      title: "", roundType: "code", submissionType: "github", deadline: "",
      criteria: [{ key: "innovation", name: "Innovation", description: "", aiPrompt: "Score the originality and novelty of this solution.", mandatory: false, maxScore: 20, passingScore: 0 }],
    },
  });
  const { fields, append, remove } = useFieldArray({ control, name: "criteria" });

  const onSubmit = async (data: RoundFormData) => {
    try {
      await createMut.mutateAsync({
        title: data.title,
        roundType: data.roundType,
        submissionType: data.submissionType,
        deadline: data.deadline ? new Date(data.deadline).toISOString() : undefined,
        evaluationCriteria: data.criteria.map((c) => ({
          ...c, maxScore: Number(c.maxScore), passingScore: Number(c.passingScore),
        })),
      });
      toast("Review round created", "success");
      onDone();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to create round", "error");
    }
  };

  return (
    <Card className="p-5">
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <Label>Title</Label>
            <Input placeholder="Round 1 — Code Review" {...register("title", { required: true })} />
          </div>
          <div>
            <Label>Round type</Label>
            <Select {...register("roundType")}>
              <option value="code">Code</option>
              <option value="demo">Demo</option>
              <option value="presentation">Presentation</option>
              <option value="final">Final</option>
            </Select>
          </div>
          <div>
            <Label>Submission type to evaluate</Label>
            <Select {...register("submissionType")}>
              <option value="github">GitHub</option>
              <option value="video">Video</option>
              <option value="presentation">Presentation</option>
              <option value="live">Live</option>
            </Select>
          </div>
        </div>
        <div>
          <Label>Deadline (optional)</Label>
          <Input type="datetime-local" {...register("deadline")} />
        </div>

        <div>
          <Label>Evaluation criteria</Label>
          <div className="space-y-3">
            {fields.map((f, idx) => (
              <div key={f.id} className="rounded-xl border border-[--color-border] p-3.5 space-y-2">
                <div className="grid gap-2 sm:grid-cols-2">
                  <Input placeholder="key (innovation)" {...register(`criteria.${idx}.key` as const, { required: true })} />
                  <Input placeholder="Display name" {...register(`criteria.${idx}.name` as const, { required: true })} />
                </div>
                <Textarea rows={2} placeholder="AI prompt — exact instruction sent to the AI engine for this criterion" {...register(`criteria.${idx}.aiPrompt` as const, { required: true })} />
                <div className="grid grid-cols-3 gap-2 items-end">
                  <div>
                    <Label className="text-xs">Max score</Label>
                    <Input type="number" min={1} {...register(`criteria.${idx}.maxScore` as const, { required: true, valueAsNumber: true })} />
                  </div>
                  <div>
                    <Label className="text-xs">Passing (if mandatory)</Label>
                    <Input type="number" min={0} {...register(`criteria.${idx}.passingScore` as const, { valueAsNumber: true })} />
                  </div>
                  <label className="flex items-center gap-2 text-xs text-[--color-muted]">
                    <input type="checkbox" {...register(`criteria.${idx}.mandatory` as const)} /> Mandatory
                  </label>
                </div>
                <Button type="button" size="sm" variant="ghost" onClick={() => remove(idx)} disabled={fields.length === 1}>
                  <Trash2 className="h-3.5 w-3.5 text-[--color-danger]" /> Remove criterion
                </Button>
              </div>
            ))}
          </div>
          <Button type="button" size="sm" variant="outline" className="mt-2" onClick={() => append({ key: "", name: "", description: "", aiPrompt: "", mandatory: false, maxScore: 20, passingScore: 0 })}>
            <Plus className="h-4 w-4" /> Add criterion
          </Button>
        </div>

        <Button type="submit" loading={createMut.isPending}>Create round</Button>
      </form>
    </Card>
  );
}

function TeamsTab({
  hackathonId,
  onScreenTeam,
}: {
  hackathonId: string;
  onScreenTeam: (t: any) => void;
}) {
  const { data, isLoading } = useHackathonTeams(hackathonId);
  const { judgeTeam: messageTeamMut } = useOpenThread();
  const navigate = useNavigate();
  const { toast } = useToast();
  const { user } = useAuth();

  if (isLoading) return <Spinner label="Loading teams..." />;
  if ((data?.teams.length ?? 0) === 0) return <EmptyState title="No teams yet" description="Teams appear here once the organizer forms them." />;

  const handleMessageTeam = async (teamId: string) => {
    try {
      const result = await messageTeamMut.mutateAsync({ hackathonId, judgeId: user?._id ?? "", teamId });
      navigate("/judge/messages", { state: { conversationId: result.conversation._id } });
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not open conversation", "error");
    }
  };

  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {data!.teams.map((t) => (
        <Card key={t._id} className="p-4 border-2 border-[var(--hackhub-ink)] shadow-[2px_2px_0px_var(--hackhub-ink)]">
          <div className="flex items-center justify-between">
            <p className="text-sm font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
              Team {t.teamNumber}: {t.teamName}
            </p>
            <StatusBadge status={t.status} />
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">{t.members.map((m) => <Badge key={m._id} tone="muted">{m.name}</Badge>)}</div>
          <div className="mt-4 flex items-center gap-2">
            <Button
              size="sm"
              className="flex-1 font-bold bg-[var(--hackhub-orange)] hover:bg-[var(--hackhub-orange)]/90 text-white"
              onClick={() => onScreenTeam(t)}
            >
              <Sparkles className="h-3.5 w-3.5 mr-1.5" /> Project Screening Center
            </Button>
            <Button size="sm" variant="outline" onClick={() => handleMessageTeam(t._id)} title="Message team">
              <MessageSquare className="h-3.5 w-3.5" />
            </Button>
          </div>
        </Card>
      ))}
    </div>
  );
}

function LeaderboardTab({ hackathonId }: { hackathonId: string }) {
  const { toast } = useToast();
  const { data, isLoading, refetch } = useLeaderboard(hackathonId);
  const generateAllMut = useGenerateAllReports(hackathonId);
  const regenMut = useRegenerateReport(hackathonId);

  return (
    <div className="space-y-4">
      <Card className="flex flex-wrap items-center justify-between gap-3 p-5">
        <div>
          <p className="text-sm font-semibold text-[--color-text] flex items-center gap-2"><Sparkles className="h-4 w-4 text-[--color-primary]" /> Batch AI evaluation</p>
          <p className="mt-1 text-xs text-[--color-muted]">Evaluates every team in the active round that doesn't yet have a completed report.</p>
        </div>
        <Button loading={generateAllMut.isPending} onClick={async () => {
          try { const res = await generateAllMut.mutateAsync(); toast("Batch evaluation complete", "success"); void res; refetch(); }
          catch (e) { toast(e instanceof Error ? e.message : "Failed", "error"); }
        }}>Generate all reports</Button>
      </Card>

      {isLoading && <Spinner label="Loading leaderboard..." />}
      {!isLoading && (data?.rankings.length ?? 0) === 0 && (
        <EmptyState icon={<Trophy className="h-5 w-5" />} title="No AI reports yet" description="Generate reports to see a ranked leaderboard for the active round." />
      )}
      {!isLoading && (data?.rankings.length ?? 0) > 0 && (
        <Card>
          <CardContent className="divide-y divide-[--color-border] p-0">
            {data!.rankings.map((r) => {
              const team = typeof r.team === "string" ? null : r.team;
              return (
                <div key={r._id} className="flex items-center justify-between p-4">
                  <div className="flex items-center gap-3">
                    <span className="flex h-7 w-7 items-center justify-center rounded-full bg-slate-100 text-xs font-bold">{r.rank}</span>
                    <div>
                      <p className="text-sm font-medium text-[--color-text]">{team?.teamName ?? "Team"}</p>
                      <p className="text-xs text-[--color-muted] line-clamp-1 max-w-md">{r.overallFeedback || "No summary yet"}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-medium text-[--color-text]">{r.totalScore} pts</span>
                    <StatusBadge status={r.recommendation} />
                    <Button size="sm" variant="ghost" loading={regenMut.isPending} onClick={async () => {
                      const teamId = team?._id;
                      if (!teamId) return;
                      try { await regenMut.mutateAsync(teamId); toast("Report regenerated", "success"); }
                      catch (e) { toast(e instanceof Error ? e.message : "Failed", "error"); }
                    }}>
                      <RefreshCw className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function JudgmentsTab({
  hackathonId,
  onScreenTeam,
}: {
  hackathonId: string;
  onScreenTeam: (t: any) => void;
}) {
  const { toast } = useToast();
  const { data, isLoading, refetch } = useJudgmentsForRound(hackathonId);
  const { data: teamsData } = useHackathonTeams(hackathonId);
  const finalizeMut = useFinalizeJudgment(hackathonId);
  const [pendingFinalize, setPendingFinalize] = useState<{ id: string; teamName: string } | null>(null);

  if (isLoading) return <Spinner label="Loading judgments..." />;

  const handleFinalize = async () => {
    if (!pendingFinalize) return;
    try {
      await finalizeMut.mutateAsync(pendingFinalize.id);
      toast("Judgment finalized", "success");
      refetch();
      setPendingFinalize(null);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed", "error");
    }
  };

  const judgedTeamIds = new Set((data?.judgments ?? []).map((j) => (typeof j.team === "string" ? j.team : j.team._id)));
  const unjudgedTeams = (teamsData?.teams ?? []).filter((t) => !judgedTeamIds.has(t._id));

  return (
    <div className="space-y-6">
      {data?.summary && (
        <div className="flex flex-wrap gap-3 text-xs text-[--color-muted]">
          <Badge tone="muted">{data.summary.total} total</Badge>
          <Badge tone="success">{data.summary.finalized} finalized</Badge>
          <Badge tone="warning">{data.summary.draft} draft</Badge>
          <Badge tone="default">{data.summary.overridden} overridden AI</Badge>
        </div>
      )}

      {unjudgedTeams.length > 0 && (
        <Card className="p-5 border-2 border-[var(--hackhub-ink)] shadow-[2px_2px_0px_var(--hackhub-ink)]">
          <div className="flex items-center justify-between mb-3">
            <p className="text-sm font-bold text-[var(--hackhub-ink)] flex items-center gap-2">
              <Gavel className="h-4 w-4 text-[var(--hackhub-orange)]" /> Pending Team Evaluations ({unjudgedTeams.length})
            </p>
          </div>
          <div className="space-y-3">
            {unjudgedTeams.map((t) => (
              <div key={t._id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[--color-border] p-3 bg-gray-50/50">
                <div>
                  <p className="text-sm font-bold text-[var(--hackhub-ink)]">Team {t.teamNumber}: {t.teamName}</p>
                  <p className="text-xs text-[--color-muted]">{t.members.length} members</p>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    className="bg-[var(--hackhub-orange)] hover:bg-[var(--hackhub-orange)]/90 font-bold text-white text-xs"
                    onClick={() => onScreenTeam(t)}
                  >
                    <Sparkles className="h-3.5 w-3.5 mr-1.5" /> Project Screening Center
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {(data?.judgments.length ?? 0) === 0 && unjudgedTeams.length === 0 && (
        <EmptyState icon={<Gavel className="h-5 w-5" />} title="No teams to judge" description="Teams will appear here once formed." />
      )}

      {(data?.judgments.length ?? 0) > 0 && (
        <Card className="border-2 border-[var(--hackhub-ink)] shadow-[2px_2px_0px_var(--hackhub-ink)]">
          <CardHeader><CardTitle className="text-sm font-bold">Judgments this round</CardTitle></CardHeader>
          <CardContent className="divide-y divide-[--color-border] p-0">
            {data!.judgments.map((j) => {
              const team = typeof j.team === "string" ? null : j.team;
              const fullTeam = teamsData?.teams.find((tm) => tm._id === (team?._id || j.team));
              return (
                <div key={j._id} className="flex items-center justify-between p-4 hover:bg-gray-50/50">
                  <div>
                    <p className="text-sm font-bold text-[var(--hackhub-ink)]">{team?.teamName ?? "Team"}</p>
                    <p className="text-xs text-[--color-muted]">{j.notes || "No notes"}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    {j.overridden && <Badge tone="warning">overrode AI</Badge>}
                    <StatusBadge status={j.decision} />
                    <StatusBadge status={j.status} />
                    <Button
                      size="sm"
                      variant="outline"
                      className="text-xs"
                      onClick={() => onScreenTeam(fullTeam || { _id: team?._id || (j.team as string), teamName: team?.teamName || "Team", teamNumber: team?.teamNumber || 1, members: [] })}
                    >
                      Review
                    </Button>
                    {j.status === "draft" && (
                      <Button size="sm" variant="outline" loading={finalizeMut.isPending} onClick={() => setPendingFinalize({ id: j._id, teamName: team?.teamName ?? "this team" })}>
                        Finalize
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}

      <Dialog
        open={!!pendingFinalize}
        onClose={() => setPendingFinalize(null)}
        title="Finalize this judgment?"
        description={`This locks the decision for ${pendingFinalize?.teamName ?? "this team"}. Finalized judgments can no longer be edited through this workspace.`}
      >
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => setPendingFinalize(null)}>Cancel</Button>
          <Button loading={finalizeMut.isPending} onClick={handleFinalize}>Yes, finalize</Button>
        </div>
      </Dialog>
    </div>
  );
}

function JudgeProblemsTab({
  hackathonId,
  toast,
}: {
  hackathonId: string;
  toast: (msg: string, tone?: "success" | "error" | "info") => void;
}) {
  const { data: problemsData, isLoading: problemsLoading } = useHackathonProblems(hackathonId, true);
  const createMut = useCreateProblem(hackathonId);
  const setStatusMut = useSetProblemStatus(hackathonId);
  const deleteMut = useDeleteProblem(hackathonId);

  const [showForm, setShowForm] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [form, setForm] = useState({
    title: "",
    description: "",
    domain: "",
    difficulty: "medium" as "easy" | "medium" | "hard",
    requiredSkills: "",
    constraints: "",
    expectedOutcome: "",
    capacity: "",
  });

  const problems = problemsData?.problems ?? [];

  const handleCreate = async () => {
    if (!form.title.trim() || !form.description.trim()) {
      return toast("Title and description are required", "error");
    }
    try {
      await createMut.mutateAsync({
        title: form.title,
        description: form.description,
        domain: form.domain,
        difficulty: form.difficulty,
        requiredSkills: form.requiredSkills.split(",").map((s) => s.trim()).filter(Boolean),
        constraints: form.constraints,
        expectedOutcome: form.expectedOutcome,
        capacity: form.capacity ? Number(form.capacity) : null,
        hackathonId,
      });
      setForm({
        title: "",
        description: "",
        domain: "",
        difficulty: "medium",
        requiredSkills: "",
        constraints: "",
        expectedOutcome: "",
        capacity: "",
      });
      setShowForm(false);
      toast("Problem statement created and added to this hackathon bank.", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to create problem", "error");
    }
  };

  const handleToggleStatus = async (id: string, current: "active" | "disabled") => {
    try {
      await setStatusMut.mutateAsync({ id, status: current === "active" ? "disabled" : "active" });
      toast(`Problem ${current === "active" ? "disabled" : "enabled"} successfully.`, "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to update problem status", "error");
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await deleteMut.mutateAsync(id);
      setDeletingId(null);
      toast("Problem statement deleted successfully.", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to delete problem", "error");
    }
  };

  return (
    <div className="space-y-6">
      <Card className="border-2 border-[var(--hackhub-ink)] shadow-[2px_2px_0px_var(--hackhub-ink)]">
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="flex items-center gap-2">
                <Target className="h-4 w-4" /> Problem Statement Bank
              </CardTitle>
              <CardDescription>
                Contribute and manage problem statements for this hackathon as an authorized Judge.
              </CardDescription>
            </div>
            <Button size="sm" variant="outline" onClick={() => setShowForm((v) => !v)}>
              <Plus className="h-3.5 w-3.5" /> {showForm ? "Cancel" : "Add Problem Statement"}
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {showForm && (
            <div className="space-y-4 rounded-xl border border-[--color-border] bg-slate-50/50 p-4">
              <h3 className="text-sm font-semibold text-[--color-text]">Create Problem Statement</h3>
              <div>
                <Label>Title *</Label>
                <Input
                  value={form.title}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                  placeholder="e.g. AI-powered Clinical Diagnostic Assistant"
                />
              </div>
              <div>
                <Label>Description *</Label>
                <Textarea
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  placeholder="Detailed problem background and objectives for participating teams..."
                  rows={4}
                />
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <Label>Domain / Category</Label>
                  <Input
                    value={form.domain}
                    onChange={(e) => setForm({ ...form, domain: e.target.value })}
                    placeholder="e.g. Healthcare, FinTech, AI/ML"
                  />
                </div>
                <div>
                  <Label>Difficulty</Label>
                  <Select
                    value={form.difficulty}
                    onChange={(e) => setForm({ ...form, difficulty: e.target.value as "easy" | "medium" | "hard" })}
                  >
                    <option value="easy">Easy</option>
                    <option value="medium">Medium</option>
                    <option value="hard">Hard</option>
                  </Select>
                </div>
                <div>
                  <Label>Team Capacity (optional)</Label>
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
                <Label>Required Skills (comma separated)</Label>
                <Input
                  value={form.requiredSkills}
                  onChange={(e) => setForm({ ...form, requiredSkills: e.target.value })}
                  placeholder="e.g. Python, PyTorch, FastAPi, React"
                />
              </div>
              <div>
                <Label>Constraints & Technical Requirements</Label>
                <Textarea
                  value={form.constraints}
                  onChange={(e) => setForm({ ...form, constraints: e.target.value })}
                  placeholder="e.g. Model inference under 200ms, GDPR compliance, mobile responsive"
                  rows={2}
                />
              </div>
              <div>
                <Label>Expected Outcomes & Deliverables</Label>
                <Textarea
                  value={form.expectedOutcome}
                  onChange={(e) => setForm({ ...form, expectedOutcome: e.target.value })}
                  placeholder="e.g. Working prototype repository, REST API, evaluation demo"
                  rows={2}
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <Button size="sm" variant="outline" onClick={() => setShowForm(false)}>
                  Cancel
                </Button>
                <Button size="sm" onClick={handleCreate} loading={createMut.isPending}>
                  Save to Problem Bank
                </Button>
              </div>
            </div>
          )}

          {problemsLoading && <Spinner label="Loading problem statements..." />}
          {!problemsLoading && problems.length === 0 && (
            <EmptyState
              icon={<Target className="h-5 w-5" />}
              title="No problem statements yet"
              description="Contribute a problem statement using the button above."
            />
          )}
          {!problemsLoading && problems.length > 0 && (
            <div className="divide-y divide-[--color-border]">
              {problems.map((p) => (
                <div key={p._id} className="flex flex-col md:flex-row md:items-center justify-between gap-4 py-4">
                  <div className="space-y-1 max-w-2xl">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-bold text-[--color-primary]">{p.code}</span>
                      <p className="text-sm font-semibold text-[--color-text]">{p.title}</p>
                      <Badge tone={p.difficulty === "hard" ? "danger" : p.difficulty === "medium" ? "warning" : "success"}>
                        {p.difficulty}
                      </Badge>
                    </div>
                    <p className="text-xs text-[--color-muted] line-clamp-2">{p.description}</p>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-[--color-muted] pt-1">
                      {p.domain && <span className="bg-slate-100 px-2 py-0.5 rounded text-[11px]">{p.domain}</span>}
                      {p.requiredSkills.length > 0 && (
                        <span>Skills: {p.requiredSkills.join(", ")}</span>
                      )}
                      {p.capacity && <span>Capacity: {p.capacity} teams</span>}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Badge tone={p.status === "active" ? "success" : "muted"}>{p.status}</Badge>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => handleToggleStatus(p._id, p.status)}
                      loading={setStatusMut.isPending}
                    >
                      {p.status === "active" ? "Disable" : "Enable"}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="text-red-600 hover:bg-red-50"
                      onClick={() => setDeletingId(p._id)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog
        open={!!deletingId}
        onClose={() => setDeletingId(null)}
        title="Delete Problem Statement?"
        description="Are you sure you want to delete this problem statement? Note: Problem statements allocated to active teams cannot be deleted (they must be disabled instead)."
      >
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => setDeletingId(null)}>
            Cancel
          </Button>
          <Button
            className="bg-red-600 hover:bg-red-700 text-white"
            loading={deleteMut.isPending}
            onClick={() => deletingId && handleDelete(deletingId)}
          >
            Yes, Delete
          </Button>
        </div>
      </Dialog>
    </div>
  );
}
