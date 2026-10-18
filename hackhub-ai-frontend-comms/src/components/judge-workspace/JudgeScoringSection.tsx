import { useState, useEffect } from "react";
import {
  Gavel,
  CheckCircle2,
  Clock,
  AlertTriangle,
  Info,
  ChevronRight,
  ExternalLink,
  GitBranch,
  Sparkles,
  Save,
  Lock,
} from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/Textarea";
import { Select } from "@/components/ui/Select";
import { Label } from "@/components/ui/Label";
import { Spinner } from "@/components/ui/Spinner";
import { EmptyState } from "@/components/ui/EmptyState";
import { Dialog } from "@/components/ui/Dialog";
import { StatusBadge } from "@/components/common/StatusBadge";
import { useHackathonTeams } from "@/hooks/useTeams";
import { useTeamSubmission } from "@/hooks/useSubmissions";
import { useJudgmentsForRound, useCreateJudgment, useUpdateJudgment, useFinalizeJudgment } from "@/hooks/useJudgments";
import { useTeamAIReport } from "@/hooks/useAIReports";
import { useReviewRounds } from "@/hooks/useReviewRounds";
import { useToast } from "@/hooks/useToast";
import { cn } from "@/lib/utils";
import type { JudgmentDecision, JudgmentConfidence, ReviewRound, Team } from "@/types";

interface JudgeScoringSectionProps {
  hackathonId: string;
  selectedTeamId?: string | null;
  onSelectTeam: (teamId: string) => void;
}

export function JudgeScoringSection({
  hackathonId,
  selectedTeamId,
  onSelectTeam,
}: JudgeScoringSectionProps) {
  const { toast } = useToast();

  const { data: teamsData, isLoading: teamsLoading } = useHackathonTeams(hackathonId);
  const { data: roundsData } = useReviewRounds(hackathonId);
  const { data: judgmentsData, refetch: refetchJudgments } = useJudgmentsForRound(hackathonId);

  const teams = teamsData?.teams || [];
  const activeTeamId = selectedTeamId || (teams.length > 0 ? teams[0]._id : null);
  const activeTeam = teams.find((t) => t._id === activeTeamId);

  const activeRound = (roundsData?.reviewRounds || []).find((r) => r.status === "active") ||
    roundsData?.reviewRounds?.[0];

  // Specific team data
  const { data: subData } = useTeamSubmission(hackathonId, activeTeamId || undefined);
  const { data: aiData } = useTeamAIReport(hackathonId, activeTeamId || undefined);

  // Mutations
  const createMut = useCreateJudgment(hackathonId);
  const updateMut = useUpdateJudgment(hackathonId);
  const finalizeMut = useFinalizeJudgment(hackathonId);

  // Current judgment for this team
  const existingJudgment = (judgmentsData?.judgments || []).find((j) => {
    const tid = typeof j.team === "string" ? j.team : j.team?._id;
    return tid === activeTeamId;
  });

  const isFinalized = existingJudgment?.status === "finalized";

  // Form State
  const [decision, setDecision] = useState<JudgmentDecision>("advance");
  const [notes, setNotes] = useState("");
  const [internalComments, setInternalComments] = useState("");
  const [confidence, setConfidence] = useState<JudgmentConfidence>("high");
  const [overrideReason, setOverrideReason] = useState("");
  const [confirmFinalizeOpen, setConfirmFinalizeOpen] = useState(false);

  // Sync form when active team or judgment changes
  useEffect(() => {
    if (existingJudgment) {
      setDecision(existingJudgment.decision || "advance");
      setNotes(existingJudgment.notes || "");
      setInternalComments(existingJudgment.internalComments || "");
      setConfidence(existingJudgment.decisionConfidence || "high");
      setOverrideReason(existingJudgment.overrideReason || "");
    } else {
      setDecision("advance");
      setNotes("");
      setInternalComments("");
      setConfidence("high");
      setOverrideReason("");
    }
  }, [activeTeamId, existingJudgment?._id]);

  const aiRecommendation = aiData?.report?.recommendation;
  const isOverridingAI =
    !!aiRecommendation &&
    decision !== "hold" &&
    ((aiRecommendation === "eliminate" && decision === "advance") ||
      (aiRecommendation === "advance" && decision === "eliminate"));

  const handleSaveDraft = async () => {
    if (!activeTeamId) return;
    try {
      if (existingJudgment) {
        await updateMut.mutateAsync({
          judgmentId: existingJudgment._id,
          data: { decision, notes, internalComments, decisionConfidence: confidence, overrideReason },
        });
        toast("Draft evaluation updated successfully", "success");
      } else {
        await createMut.mutateAsync({
          teamId: activeTeamId,
          decision,
          notes,
          internalComments,
          decisionConfidence: confidence,
        });
        toast("Draft evaluation created successfully", "success");
      }
      refetchJudgments();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to save draft evaluation", "error");
    }
  };

  const handleFinalize = async () => {
    if (!activeTeamId) return;
    try {
      let judgmentId = existingJudgment?._id;
      if (!judgmentId) {
        const created = await createMut.mutateAsync({
          teamId: activeTeamId,
          decision,
          notes,
          internalComments,
          decisionConfidence: confidence,
        });
        judgmentId = created.judgment._id;
      } else {
        await updateMut.mutateAsync({
          judgmentId,
          data: { decision, notes, internalComments, decisionConfidence: confidence, overrideReason },
        });
      }

      await finalizeMut.mutateAsync(judgmentId);
      toast("Evaluation finalized and locked successfully!", "success");
      setConfirmFinalizeOpen(false);
      refetchJudgments();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to finalize evaluation", "error");
    }
  };

  if (teamsLoading) return <Spinner label="Loading scoring portal..." />;

  if (teams.length === 0) {
    return (
      <EmptyState
        icon={<Gavel className="h-8 w-8 text-[var(--hackhub-ink)]" />}
        title="No Teams Available for Scoring"
        description="Assigned teams will appear here once teams are verified by the organizer."
      />
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-5 bg-white border-3 border-[var(--hackhub-ink)] rounded-[20px] shadow-[0_4px_0_var(--hackhub-ink)]">
        <div>
          <div className="flex items-center gap-2">
            <Gavel className="h-5 w-5 text-[var(--hackhub-orange)]" />
            <h2 className="text-xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
              Scoring & Evaluation
            </h2>
          </div>
          <p className="mt-1 text-xs text-[var(--hackhub-ink)]/70 max-w-xl">
            Submit your authoritative evaluation decisions for assigned teams. Your feedback and scores will be used in qualification advancement.
          </p>
        </div>

        {activeRound && (
          <div className="shrink-0 flex items-center gap-2">
            <span className="font-mono text-xs font-bold text-purple-700 bg-purple-100 px-2.5 py-1 rounded-full border border-purple-200">
              Round {activeRound.roundNumber}: {activeRound.title}
            </span>
            <span
              className={cn(
                "text-xs font-bold uppercase tracking-wider px-2 py-0.5 rounded-full border",
                (activeRound.roundMode || "online") === "online"
                  ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                  : "bg-blue-50 text-blue-700 border-blue-200"
              )}
            >
              {(activeRound.roundMode || "online")}
            </span>
          </div>
        )}
      </div>

      {activeRound?.roundMode === "offline" && (
        <div className="rounded-xl border-2 border-blue-300 bg-blue-50/70 p-4 text-xs font-medium text-blue-900 flex items-start gap-3 shadow-[1px_1px_0_#93C5FD]">
          <Gavel className="h-5 w-5 text-blue-700 shrink-0 mt-0.5" />
          <div>
            <p className="font-bold text-sm">Offline Round — In-Person Judging Workflow</p>
            <p className="mt-0.5 text-blue-800">
              This round is conducted on-site. Evaluate the team's project, code, or demonstration in person and record your authoritative scores and advancement decisions directly below.
            </p>
          </div>
        </div>
      )}

      {/* Main Grid: Team Selector (4 cols) + Scoring Card (8 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Team List */}
        <div className="lg:col-span-4 space-y-2">
          <p className="text-xs font-bold uppercase tracking-wider text-[var(--hackhub-ink)]/60 px-1">
            Assigned Teams ({teams.length})
          </p>
          <div className="space-y-1.5 max-h-[600px] overflow-y-auto pr-1">
            {teams.map((t) => {
              const isSelected = t._id === activeTeamId;
              const j = (judgmentsData?.judgments || []).find((item) => {
                const tid = typeof item.team === "string" ? item.team : item.team?._id;
                return tid === t._id;
              });
              const isDone = j?.status === "finalized";
              const isDraft = j?.status === "draft";

              return (
                <button
                  key={t._id}
                  onClick={() => onSelectTeam(t._id)}
                  className={`flex w-full items-center justify-between p-3 rounded-xl border-2 text-left transition-all ${
                    isSelected
                      ? "bg-purple-100 border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)] font-bold text-[var(--hackhub-ink)] -translate-y-0.5"
                      : "bg-white border-[var(--hackhub-ink)]/15 hover:border-[var(--hackhub-ink)] text-[var(--hackhub-ink)]/80"
                  }`}
                >
                  <div className="min-w-0 pr-2">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] font-mono text-[var(--hackhub-ink)]/60">#{t.teamNumber}</span>
                      <p className="truncate text-sm font-semibold">{t.teamName}</p>
                    </div>
                    <span className="text-[11px] text-[var(--hackhub-ink)]/50">{t.members.length} members</span>
                  </div>
                  <div>
                    {isDone ? (
                      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-emerald-100 text-emerald-800" title="Finalized">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      </span>
                    ) : isDraft ? (
                      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-amber-100 text-amber-800" title="Draft saved">
                        <Clock className="h-3.5 w-3.5" />
                      </span>
                    ) : (
                      <ChevronRight className="h-4 w-4 text-[var(--hackhub-ink)]/30" />
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Right: Scoring Form */}
        <div className="lg:col-span-8 space-y-5">
          {activeTeam && (
            <Card className="p-6 border-3 border-[var(--hackhub-ink)] rounded-[24px] shadow-[0_6px_0_var(--hackhub-ink)] bg-white space-y-6">
              {/* Header */}
              <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b-2 border-[var(--hackhub-ink)]/10">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-bold text-purple-700 bg-purple-100 px-2 py-0.5 rounded-full border border-purple-200">
                      Team #{activeTeam.teamNumber}
                    </span>
                    {isFinalized ? (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">
                        <Lock className="h-3 w-3" /> Finalized & Locked
                      </span>
                    ) : existingJudgment?.status === "draft" ? (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-100 text-amber-800 border border-amber-300">
                        <Clock className="h-3 w-3" /> Draft In-Progress
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-slate-100 text-slate-700 border border-slate-300">
                        Unscored
                      </span>
                    )}
                  </div>
                  <h3 className="mt-1 text-2xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
                    {activeTeam.teamName}
                  </h3>
                </div>

                {/* AI Advisory Hint */}
                {aiRecommendation && (
                  <div className="text-right">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--hackhub-ink)]/50 block">AI Advisory Hint</span>
                    <div className="flex items-center gap-1.5 justify-end mt-0.5">
                      <Sparkles className="h-3.5 w-3.5 text-purple-600" />
                      <StatusBadge status={aiRecommendation} />
                    </div>
                  </div>
                )}
              </div>

              {/* Submission Details Links */}
              {subData?.submission && (
                <div className="rounded-xl border-2 border-[var(--hackhub-ink)]/15 bg-slate-50 p-3.5 flex flex-wrap items-center gap-4 text-xs">
                  <span className="font-bold text-[var(--hackhub-ink)]">Project Links:</span>
                  {subData.submission.githubLink && (
                    <a
                      href={subData.submission.githubLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-1 font-semibold text-blue-600 hover:underline"
                    >
                      <GitBranch className="h-3.5 w-3.5" /> Repository <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                  {subData.submission.demoLink && (
                    <a
                      href={subData.submission.demoLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-1 font-semibold text-emerald-600 hover:underline"
                    >
                      <ExternalLink className="h-3.5 w-3.5" /> Live Demo
                    </a>
                  )}
                </div>
              )}

              {/* Round Rubric Display */}
              {activeRound?.evaluationCriteria && (
                <div className="space-y-3">
                  <p className="text-xs font-bold uppercase tracking-wider text-[var(--hackhub-ink)]/60">
                    Evaluation Criteria Rubric
                  </p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {activeRound.evaluationCriteria.map((c) => (
                      <div key={c.key} className="rounded-xl border border-[var(--hackhub-ink)]/15 bg-slate-50/50 p-3 text-xs">
                        <div className="flex justify-between font-bold text-[var(--hackhub-ink)]">
                          <span>{c.name}</span>
                          <span className="font-mono text-purple-700">Max {c.maxScore} pts</span>
                        </div>
                        {c.description && <p className="mt-1 text-[var(--hackhub-ink)]/60">{c.description}</p>}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Decision & Score Entry Form */}
              <div className="space-y-4 pt-2 border-t-2 border-[var(--hackhub-ink)]/10">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <Label className="text-xs font-bold uppercase tracking-wider text-[var(--hackhub-ink)]/70">
                      Authoritative Decision *
                    </Label>
                    <Select
                      disabled={isFinalized}
                      value={decision}
                      onChange={(e) => setDecision(e.target.value as JudgmentDecision)}
                      className="mt-1 font-semibold border-2 border-[var(--hackhub-ink)]/25 focus:border-[var(--hackhub-ink)]"
                    >
                      <option value="advance">Advance to Next Stage</option>
                      <option value="hold">Hold / Secondary Review</option>
                      <option value="eliminate">Eliminate</option>
                    </Select>
                  </div>

                  <div>
                    <Label className="text-xs font-bold uppercase tracking-wider text-[var(--hackhub-ink)]/70">
                      Decision Confidence
                    </Label>
                    <Select
                      disabled={isFinalized}
                      value={confidence}
                      onChange={(e) => setConfidence(e.target.value as JudgmentConfidence)}
                      className="mt-1 font-semibold border-2 border-[var(--hackhub-ink)]/25 focus:border-[var(--hackhub-ink)]"
                    >
                      <option value="high">High Confidence</option>
                      <option value="medium">Medium Confidence</option>
                      <option value="low">Low Confidence (Requires Review)</option>
                    </Select>
                  </div>
                </div>

                {/* Overriding AI Notice & Mandatory Reason */}
                {isOverridingAI && (
                  <div className="rounded-xl border-2 border-amber-400 bg-amber-50 p-4 space-y-2">
                    <div className="flex items-center gap-2 text-xs font-bold text-amber-900">
                      <AlertTriangle className="h-4 w-4 text-amber-600" />
                      <span>AI Override Justification Required</span>
                    </div>
                    <p className="text-xs text-amber-800">
                      Your decision ({decision}) differs from the AI recommendation ({aiRecommendation}). Please specify your reasoning for transparency and audit compliance.
                    </p>
                    <Textarea
                      disabled={isFinalized}
                      rows={2}
                      value={overrideReason}
                      onChange={(e) => setOverrideReason(e.target.value)}
                      placeholder="Why did you choose to override the AI recommendation? (e.g., exceptional live presentation, novel architecture not captured by static analysis)"
                      className="border-amber-300 focus:border-amber-600 text-xs"
                    />
                  </div>
                )}

                {/* Qualitative Feedback */}
                <div>
                  <Label className="text-xs font-bold uppercase tracking-wider text-[var(--hackhub-ink)]/70">
                    Evaluation Feedback & Observations
                  </Label>
                  <Textarea
                    disabled={isFinalized}
                    rows={4}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Provide constructive feedback on implementation, architecture, creativity, and execution..."
                    className="mt-1 border-2 border-[var(--hackhub-ink)]/25 focus:border-[var(--hackhub-ink)] text-sm"
                  />
                </div>

                {/* Internal Judge Notes */}
                <div>
                  <Label className="text-xs font-bold uppercase tracking-wider text-[var(--hackhub-ink)]/70">
                    Confidential Internal Notes (Judges & Committee Only)
                  </Label>
                  <Textarea
                    disabled={isFinalized}
                    rows={2}
                    value={internalComments}
                    onChange={(e) => setInternalComments(e.target.value)}
                    placeholder="Notes visible only to judging committee and organizers..."
                    className="mt-1 border-2 border-[var(--hackhub-ink)]/25 focus:border-[var(--hackhub-ink)] text-xs"
                  />
                </div>

                {/* Actions */}
                {!isFinalized ? (
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t-2 border-[var(--hackhub-ink)]/10">
                    <Button
                      variant="outline"
                      className="font-bold border-2 border-[var(--hackhub-ink)] shadow-[0_2px_0_var(--hackhub-ink)] hover:bg-slate-50"
                      onClick={handleSaveDraft}
                      loading={createMut.isPending || updateMut.isPending}
                    >
                      <Save className="h-4 w-4 mr-1.5" /> Save as Draft
                    </Button>

                    <Button
                      className="font-bold bg-emerald-600 hover:bg-emerald-700 text-white shadow-[0_3px_0_var(--hackhub-ink)]"
                      onClick={() => setConfirmFinalizeOpen(true)}
                    >
                      <CheckCircle2 className="h-4 w-4 mr-1.5" /> Finalize Evaluation
                    </Button>
                  </div>
                ) : (
                  <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-center text-xs text-emerald-800 font-semibold">
                    ✓ This evaluation has been finalized and submitted to the hackathon committee.
                  </div>
                )}
              </div>
            </Card>
          )}
        </div>
      </div>

      {/* Confirmation Dialog for Finalizing */}
      <Dialog
        open={confirmFinalizeOpen}
        onClose={() => setConfirmFinalizeOpen(false)}
        title="Confirm Finalize Evaluation"
      >
        <div className="space-y-4 p-4 text-sm">
          <p className="text-[var(--hackhub-ink)]">
            Are you sure you want to finalize your evaluation for <strong>{activeTeam?.teamName}</strong>?
          </p>
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1 text-xs">
            <p><strong>Decision:</strong> <span className="capitalize">{decision}</span></p>
            <p><strong>Confidence:</strong> <span className="capitalize">{confidence}</span></p>
            {isOverridingAI && <p><strong>Override:</strong> Yes</p>}
          </div>
          <p className="text-xs text-[var(--hackhub-ink)]/70">
            Once finalized, this judgment is locked and recorded in the official audit trail.
          </p>
          <div className="flex justify-end gap-3 pt-2">
            <Button variant="outline" onClick={() => setConfirmFinalizeOpen(false)}>
              Cancel
            </Button>
            <Button
              className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
              onClick={handleFinalize}
              loading={finalizeMut.isPending}
            >
              Confirm & Lock Decision
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
