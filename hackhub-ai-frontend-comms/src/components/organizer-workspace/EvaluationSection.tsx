import { useState, useEffect, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import {
  Gavel,
  Sliders,
  Sparkles,
  BarChart3,
  UserPlus2,
  Mail,
  User,
  Plus,
  Search,
  Send,
  MessageSquare,
  Trash2,
  Shield,
  Layers,
  CheckCircle2,
  Minus,
  AlertCircle,
  X,
  Wand2,
  Check,
  Database,
  Cpu,
  ShieldAlert,
  Users,
} from "lucide-react";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Badge } from "@/components/ui/Badge";
import { Dialog } from "@/components/ui/Dialog";
import { Textarea } from "@/components/ui/Textarea";
import { Spinner } from "@/components/ui/Spinner";
import { EmptyState } from "@/components/ui/EmptyState";
import { StatusBadge } from "@/components/common/StatusBadge";
import {
  useJudgeAccounts,
  useCreateJudge,
  useResendJudgeActivation,
  useRemoveJudge,
} from "@/hooks/useJudgeAccounts";
import { useAssignJudges } from "@/hooks/useHackathons";
import {
  useReviewRounds,
  useUpdateRoundSchedule,
  useApproveCriteria,
  useAutoAssignJudges,
  useRoundAllocations,
} from "@/hooks/useReviewRounds";
import { useRoundScoreAggregates } from "@/hooks/useEvaluationScores";
import { useJudgmentsForRound } from "@/hooks/useJudgments";
import { useLeaderboard } from "@/hooks/useAIReports";
import { useOpenThread } from "@/hooks/useConversations";
import { conversationsApi } from "@/api/conversations";
import { reviewRoundsApi } from "@/api/reviewRounds";
import { OrganizerAIReportsSection } from "./OrganizerAIReportsSection";
import {
  Round1RubricEnginePanel,
  EvaluationCenterAndExceptionsPanel,
  DatasetAndBenchmarkPanel,
  OrganizerMentorshipPanel,
} from "./EvaluationCenterSubpanels";
import { AiVsHumanComparison } from "@/components/analytics/AiVsHumanComparison";
import { isValidEmail, normalizeEmail, formatDate, cn } from "@/lib/utils";
import type { Hackathon, EvaluationCriterion } from "@/types";
import type { JudgeAccount } from "@/api/judgeAccounts";
import type { OrganizerWorkspaceSection } from "./OrganizerWorkspaceSidebar";

export type EvaluationSubTab =
  | "judges"
  | "rubrics"
  | "round1-rubric"
  | "ai-evaluation"
  | "eval-center"
  | "datasets-models"
  | "mentorship"
  | "reports";

const VALID_EVALUATION_TABS: EvaluationSubTab[] = [
  "judges",
  "rubrics",
  "round1-rubric",
  "ai-evaluation",
  "eval-center",
  "datasets-models",
  "mentorship",
  "reports",
];

interface EvaluationSectionProps {
  hackathon: Hackathon;
  initialTab?: string;
  toast: (msg: string, tone?: "success" | "error" | "info") => void;
  onNavigate?: (section: OrganizerWorkspaceSection, tab?: string) => void;
}

export function EvaluationSection({
  hackathon,
  initialTab,
  toast,
  onNavigate,
}: EvaluationSectionProps) {
  const [activeTab, setActiveTab] = useState<EvaluationSubTab>(
    initialTab && VALID_EVALUATION_TABS.includes(initialTab as EvaluationSubTab)
      ? (initialTab as EvaluationSubTab)
      : "judges"
  );

  useEffect(() => {
    if (initialTab && VALID_EVALUATION_TABS.includes(initialTab as EvaluationSubTab)) {
      setActiveTab(initialTab as EvaluationSubTab);
    }
  }, [initialTab]);

  const { data: judgeData } = useJudgeAccounts(hackathon._id);
  const { data: leaderboardData } = useLeaderboard(hackathon._id);
  const judgesCount = judgeData?.judges?.length ?? hackathon.assignedJudges?.length ?? 0;
  const aiCount = leaderboardData?.rankings?.length ?? 0;

  const tabs: Array<{
    id: EvaluationSubTab;
    label: string;
    icon: typeof Gavel;
    badge?: number;
  }> = [
    { id: "judges", label: "Judges & Round Allocation", icon: Gavel, badge: judgesCount },
    { id: "eval-center", label: "AI Evaluation Center", icon: ShieldAlert },
    { id: "ai-evaluation", label: "AI Reports", icon: Sparkles, badge: aiCount },
    { id: "rubrics", label: "Evaluation Criteria", icon: Sliders },
    { id: "round1-rubric", label: "Round 1 Rubric Engine", icon: Cpu },
    { id: "mentorship", label: "Round 1 Mentorship", icon: Users },
    { id: "reports", label: "Score Consolidation", icon: BarChart3 },
    { id: "datasets-models", label: "Advanced AI Settings", icon: Database },
  ];

  return (
    <div className="space-y-6">
      {/* Header & Subsection Tabs */}
      <div className="rounded-2xl border-2 border-[var(--hackhub-ink)] bg-white p-5 sm:p-6 shadow-[4px_4px_0_var(--hackhub-ink)]">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl border-2 border-[var(--hackhub-ink)] bg-[#E0F2FE] text-[#0284C7] shadow-[2px_2px_0_var(--hackhub-ink)] shrink-0">
              <Gavel className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-xl sm:text-2xl font-bold text-[#1F2937] font-[var(--font-display)]">
                Evaluation
              </h2>
              <p className="text-xs sm:text-sm text-[#64748B]">
                Manage human judges, evaluation rubrics &amp; quotas, autonomous AI verification, and evaluation reports.
              </p>
            </div>
          </div>

          <span className="rounded-full bg-[#E0F2FE] px-3 py-1 text-xs font-bold text-[#0284C7] border border-[#0284C7]/30 flex items-center gap-1.5 self-start sm:self-auto">
            <Gavel className="h-3.5 w-3.5" />
            {judgesCount} Assigned {judgesCount === 1 ? "Judge" : "Judges"}
          </span>
        </div>

        <div className="mt-5 pt-4 border-t border-slate-100 flex flex-wrap gap-2">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition-all border-2",
                  isActive
                    ? "bg-[#FF6534] text-white border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)]"
                    : "bg-slate-50 text-[#1F2937]/75 border-slate-200 hover:bg-[#F0F9FF] hover:border-[var(--hackhub-ink)]/40"
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{tab.label}</span>
                {typeof tab.badge === "number" && tab.badge > 0 && (
                  <span
                    className={cn(
                      "rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none",
                      isActive ? "bg-white text-[#FF6534]" : "bg-[#E0F2FE] text-[#0284C7]"
                    )}
                  >
                    {tab.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {activeTab === "judges" && (
        <JudgesManagementPanel
          hackathon={hackathon}
          toast={toast}
          onGoToMentorship={() => setActiveTab("mentorship")}
        />
      )}
      {activeTab === "rubrics" && <EvaluationRubricsPanel hackathon={hackathon} toast={toast} />}
      {activeTab === "round1-rubric" && <Round1RubricEnginePanel hackathon={hackathon} toast={toast} />}
      {activeTab === "ai-evaluation" && (
        <OrganizerAIReportsSection
          hackathon={hackathon}
          onNavigateToResults={() => onNavigate?.("results-finalists", "results")}
        />
      )}
      {activeTab === "eval-center" && (
        <EvaluationCenterAndExceptionsPanel
          hackathon={hackathon}
          toast={toast}
          onNavigateToQualification={() => onNavigate?.("results-finalists", "results")}
        />
      )}
      {activeTab === "datasets-models" && <DatasetAndBenchmarkPanel hackathon={hackathon} toast={toast} />}
      {activeTab === "mentorship" && <OrganizerMentorshipPanel hackathon={hackathon} toast={toast} />}
      {activeTab === "reports" && <EvaluationReportsPanel hackathon={hackathon} toast={toast} />}
    </div>
  );
}

// =============================================
// A. JUDGES MANAGEMENT PANEL
// =============================================
function JudgesManagementPanel({
  hackathon,
  toast,
  onGoToMentorship,
}: {
  hackathon: Hackathon;
  toast: (msg: string, tone?: "success" | "error" | "info") => void;
  onGoToMentorship?: () => void;
}) {
  const navigate = useNavigate();

  const {
    data: judgeData,
    isLoading: judgesLoading,
    isError: judgesError,
    refetch: refetchJudges,
  } = useJudgeAccounts(hackathon._id);
  const { data: roundsData } = useReviewRounds(hackathon._id);
  const rounds = useMemo(() => roundsData?.reviewRounds || [], [roundsData]);

  const createJudgeMut = useCreateJudge(hackathon._id);
  const resendMut = useResendJudgeActivation(hackathon._id);
  const removeJudgeMut = useRemoveJudge(hackathon._id);
  const assignMut = useAssignJudges(hackathon._id);
  const autoAssignMut = useAutoAssignJudges(hackathon._id);
  const { organizerJudge: messageJudgeMut } = useOpenThread();

  const [judgeName, setJudgeName] = useState("");
  const [judgeEmail, setJudgeEmail] = useState("");
  const [formError, setFormError] = useState<{ name?: string; email?: string }>({});
  const [searchQuery, setSearchQuery] = useState("");
  const [judgeToRemove, setJudgeToRemove] = useState<JudgeAccount | null>(null);
  const [messageAllOpen, setMessageAllOpen] = useState(false);
  const [broadcastMessage, setBroadcastMessage] = useState("");
  const [sendingBroadcast, setSendingBroadcast] = useState(false);

  const [assignRoundId, setAssignRoundId] = useState("");
  const [judgesPerTeam, setJudgesPerTeam] = useState(1);
  const [enforceCOI, setEnforceCOI] = useState(true);
  const [allocationPreview, setAllocationPreview] = useState<{
    proposals: Array<{ teamId: string; teamName: string; judgeId: string; judgeName: string; roleLabel: string }>;
    conflictSkips: Array<{ teamId: string; judgeId: string; reason: string }>;
    roleLabel?: string;
  } | null>(null);

  const { data: allocationsData, refetch: refetchAllocations } = useRoundAllocations(
    hackathon._id,
    assignRoundId || undefined
  );
  const existingAllocations = allocationsData?.allocations || [];

  const maxRoundNumber = useMemo(
    () => rounds.reduce((acc, r) => Math.max(acc, Number(r.roundNumber || 1)), 1),
    [rounds]
  );

  const selectedAssignRound = useMemo(
    () => rounds.find((r) => r._id === assignRoundId) || null,
    [rounds, assignRoundId]
  );

  const assignRoundPolicy = useMemo(() => {
    if (!selectedAssignRound) return { roleMode: "judge" as const, label: "Round Judge", isRound1Mentor: false, defaultCount: 1 };
    const rNum = Number(selectedAssignRound.roundNumber || 1);
    if (rNum === 1 || (selectedAssignRound as any).evaluationMethod === "ai_only") {
      return {
        roleMode: "mentor" as const,
        label: "AI Sole Evaluator · Mentors Only",
        isRound1Mentor: true,
        defaultCount: 1,
      };
    }
    if (rNum === maxRoundNumber && maxRoundNumber >= 2) {
      return {
        roleMode: "jury" as const,
        label: "Independent Jury Panel (3 Evaluators/Finalist Preferred)",
        isRound1Mentor: false,
        defaultCount: 3,
      };
    }
    return {
      roleMode: "judge" as const,
      label: "Round Judge (Human Rubric Evaluator)",
      isRound1Mentor: false,
      defaultCount: 1,
    };
  }, [selectedAssignRound, maxRoundNumber]);

  useEffect(() => {
    if (rounds.length > 0 && !assignRoundId) {
      const preferred =
        rounds.find((r) => Number(r.roundNumber || 1) > 1 && r.status === "active") ||
        rounds.find((r) => Number(r.roundNumber || 1) > 1) ||
        rounds[0];
      setAssignRoundId(preferred._id);
    }
  }, [rounds, assignRoundId]);

  useEffect(() => {
    setJudgesPerTeam(assignRoundPolicy.defaultCount);
    setAllocationPreview(null);
  }, [assignRoundId, assignRoundPolicy.defaultCount]);

  const judges = useMemo(() => judgeData?.judges || [], [judgeData]);
  const filteredJudges = useMemo(() => {
    if (!searchQuery.trim()) return judges;
    const q = searchQuery.toLowerCase().trim();
    return judges.filter((j) => j.name.toLowerCase().includes(q) || j.email.toLowerCase().includes(q));
  }, [judges, searchQuery]);

  const handleCreateJudge = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const name = judgeName.trim();
    const rawEmail = judgeEmail.trim();

    const errors: { name?: string; email?: string } = {};
    if (!name) errors.name = "Judge name is required";
    if (!rawEmail) errors.email = "Judge email is required";
    else if (!isValidEmail(rawEmail)) errors.email = "Invalid email format";

    if (Object.keys(errors).length > 0) {
      setFormError(errors);
      return;
    }
    setFormError({});

    const email = normalizeEmail(rawEmail);
    try {
      const result = await createJudgeMut.mutateAsync({ name, email });
      toast(result.message || "Judge added successfully", result.emailStatus === "failed" ? "info" : "success");
      if (result.activationUrl) {
        toast(`Activation link: ${result.activationUrl}`, "info");
      }
      setJudgeName("");
      setJudgeEmail("");
      refetchJudges();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to create judge", "error");
    }
  };

  const handleResend = async (judgeId: string) => {
    try {
      const result = await resendMut.mutateAsync(judgeId);
      toast(result.message || "Activation email resent", result.emailStatus === "failed" ? "info" : "success");
      if (result.activationUrl) {
        toast(`Activation link: ${result.activationUrl}`, "info");
      }
      refetchJudges();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to resend activation", "error");
    }
  };

  const handleConfirmRemoveJudge = async () => {
    if (!judgeToRemove) return;
    try {
      try {
        await removeJudgeMut.mutateAsync(judgeToRemove.id);
      } catch {
        const remaining = judges.filter((j) => j.id !== judgeToRemove.id).map((j) => j.id);
        await assignMut.mutateAsync(remaining);
      }
      toast(`Judge "${judgeToRemove.name}" removed from hackathon`, "success");
      setJudgeToRemove(null);
      refetchJudges();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to remove judge", "error");
    }
  };

  const handleMessageJudge = async (judgeId: string) => {
    try {
      const result = await messageJudgeMut.mutateAsync({ hackathonId: hackathon._id, judgeId });
      navigate("/organizer/messages", { state: { conversationId: result.conversation._id } });
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not open conversation", "error");
    }
  };

  const handleSendBroadcast = async () => {
    const text = broadcastMessage.trim();
    if (!text) return toast("Please enter a message", "error");

    setSendingBroadcast(true);
    let sent = 0;
    const activeJudges = judges.filter((j) => j.accountStatus === "active");
    try {
      for (const judge of activeJudges) {
        const result = await messageJudgeMut.mutateAsync({
          hackathonId: hackathon._id,
          judgeId: judge.id,
        });
        await conversationsApi.sendMessage(result.conversation._id, text);
        sent++;
      }
      toast(`Message sent to ${sent} active judge(s)`, "success");
      setMessageAllOpen(false);
      setBroadcastMessage("");
    } catch (err) {
      toast(`Sent to ${sent}/${activeJudges.length}. Error: ${err instanceof Error ? err.message : "Failed"}`, "error");
    } finally {
      setSendingBroadcast(false);
    }
  };

  const handleAutoAssign = async (preview = false) => {
    if (!assignRoundId) return toast("Select a round first", "error");
    try {
      const res = await autoAssignMut.mutateAsync({
        roundId: assignRoundId,
        judgesPerTeam,
        preview,
        enforceCOI,
        roleMode: assignRoundPolicy.roleMode === "jury" ? "jury" : "judge",
      });
      if (preview) {
        setAllocationPreview({
          proposals: res.proposals || [],
          conflictSkips: res.conflictSkips || [],
          roleLabel: res.roleLabel,
        });
        toast(
          `Preview generated: ${res.proposals?.length || 0} assignment(s), ${res.conflictSkips?.length || 0} COI conflict(s) guarded.`,
          "info"
        );
      } else {
        setAllocationPreview(null);
        refetchAllocations();
        toast(res.message || "Evaluators balanced and assigned to teams for round!", "success");
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to auto-assign judges", "error");
    }
  };

  const statusTone = (s: string) =>
    s === "active" ? ("success" as const) : s === "pending_activation" ? ("warning" as const) : ("danger" as const);
  const statusLabel = (s: string) =>
    s === "active" ? "Active" : s === "pending_activation" ? "Pending Activation" : "Deactivated";

  return (
    <div className="space-y-6">
      {/* Add Judge Form */}
      <Card className="border-2 border-[var(--hackhub-ink)] shadow-[0_4px_0_var(--hackhub-ink)] bg-white rounded-2xl">
        <CardHeader className="pb-3 border-b border-slate-100">
          <div className="flex items-center gap-2.5">
            <div className="rounded-lg bg-[#0284C7]/10 p-1.5 text-[#0284C7]">
              <UserPlus2 className="h-5 w-5" />
            </div>
            <div>
              <CardTitle className="text-base font-bold text-[#0F172A]">Add Judge</CardTitle>
              <CardDescription className="text-xs text-[#64748B]">
                Create a judge account and assign them to this hackathon.
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="pt-4">
          <form onSubmit={handleCreateJudge} className="space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
              <div className="md:col-span-5 space-y-1">
                <Label htmlFor="judge-name" className="text-xs font-bold text-[#334155]">
                  Judge Name <span className="text-rose-500">*</span>
                </Label>
                <div className="relative">
                  <User className="absolute left-3 top-2.5 h-4 w-4 text-[#94A3B8]" />
                  <Input
                    id="judge-name"
                    placeholder="e.g. Dr. Alex Vance"
                    value={judgeName}
                    onChange={(e) => {
                      setJudgeName(e.target.value);
                      if (formError.name) setFormError((prev) => ({ ...prev, name: undefined }));
                    }}
                    className={cn("pl-9 text-sm bg-white border-2", formError.name ? "border-rose-400" : "border-slate-200")}
                  />
                </div>
                {formError.name && <p className="text-[11px] text-rose-500 font-medium">{formError.name}</p>}
              </div>

              <div className="md:col-span-5 space-y-1">
                <Label htmlFor="judge-email" className="text-xs font-bold text-[#334155]">
                  Judge Email <span className="text-rose-500">*</span>
                </Label>
                <div className="relative">
                  <Mail className="absolute left-3 top-2.5 h-4 w-4 text-[#94A3B8]" />
                  <Input
                    id="judge-email"
                    type="email"
                    placeholder="judge@example.com"
                    value={judgeEmail}
                    onChange={(e) => {
                      setJudgeEmail(e.target.value);
                      if (formError.email) setFormError((prev) => ({ ...prev, email: undefined }));
                    }}
                    className={cn("pl-9 text-sm bg-white border-2", formError.email ? "border-rose-400" : "border-slate-200")}
                  />
                </div>
                {formError.email && <p className="text-[11px] text-rose-500 font-medium">{formError.email}</p>}
              </div>

              <div className="md:col-span-2">
                <Button
                  type="submit"
                  loading={createJudgeMut.isPending}
                  disabled={createJudgeMut.isPending}
                  className="w-full bg-[#0284C7] hover:bg-[#0369A1] text-white font-bold gap-1.5 shadow-[2px_2px_0_var(--hackhub-ink)] border-2 border-[var(--hackhub-ink)] h-10"
                >
                  <Plus className="h-4 w-4" /> Create Judge
                </Button>
              </div>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* Round Judge & Independent Jury Allocation */}
      {rounds.length > 0 && (
        <Card className="border-2 border-[var(--hackhub-ink)] shadow-[0_4px_0_var(--hackhub-ink)] bg-white rounded-2xl">
          <CardHeader className="pb-3 border-b border-slate-100">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="text-base font-bold text-[#0F172A] flex items-center gap-2">
                  <Wand2 className="h-4 w-4 text-[#0284C7]" />
                  Round Judge &amp; Independent Jury Allocation
                </CardTitle>
                <CardDescription className="text-xs text-[#64748B]">
                  Assign Judges to intermediate rounds and Independent Jury (3 per finalist preferred) to Final rounds with COI protection against Round 1 mentors.
                </CardDescription>
              </div>
              <Badge tone={assignRoundPolicy.isRound1Mentor ? "warning" : "info"}>
                {assignRoundPolicy.label}
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="pt-4 space-y-4">
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <Label className="text-xs font-bold">Target Round</Label>
                <select
                  value={assignRoundId}
                  onChange={(e) => setAssignRoundId(e.target.value)}
                  className="mt-1 block rounded-xl border-2 border-[var(--hackhub-ink)]/30 bg-white px-3 py-2 text-xs font-bold"
                >
                  {rounds.map((r) => (
                    <option key={r._id} value={r._id}>
                      Round {r.roundNumber}: {r.title}
                    </option>
                  ))}
                </select>
              </div>

              {!assignRoundPolicy.isRound1Mentor && (
                <>
                  <div>
                    <Label className="text-xs font-bold">
                      {assignRoundPolicy.roleMode === "jury" ? "Jury Members per Finalist" : "Judges per Team"}
                    </Label>
                    <Input
                      type="number"
                      min={1}
                      max={10}
                      value={judgesPerTeam}
                      onChange={(e) => setJudgesPerTeam(Math.max(1, Number(e.target.value) || 1))}
                      className="mt-1 w-28 text-xs"
                    />
                  </div>
                  <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 pb-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={enforceCOI}
                      onChange={(e) => setEnforceCOI(e.target.checked)}
                      className="h-4 w-4 accent-[#0284C7]"
                    />
                    Block Round 1 Mentors (COI)
                  </label>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => handleAutoAssign(true)}
                    loading={autoAssignMut.isPending}
                    disabled={judges.length === 0}
                    className="text-xs font-bold border-2 border-[var(--hackhub-ink)]/40"
                  >
                    Preview Balanced Allocation
                  </Button>
                  <Button
                    type="button"
                    onClick={() => handleAutoAssign(false)}
                    loading={autoAssignMut.isPending}
                    disabled={judges.length === 0}
                    className="bg-[#0284C7] hover:bg-[#075985] text-white font-bold text-xs border-2 border-[var(--hackhub-ink)]"
                  >
                    <Wand2 className="h-3.5 w-3.5 mr-1" />
                    {assignRoundPolicy.roleMode === "jury" ? "Auto-Assign Jury Panel" : "Auto-Assign Judges"}
                  </Button>
                </>
              )}
            </div>

            {assignRoundPolicy.isRound1Mentor && (
              <div className="rounded-xl border-2 border-amber-300 bg-amber-50 p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="space-y-0.5">
                  <p className="font-bold text-amber-900">
                    Judges are not assigned as evaluators for Round 1 (Idea Submission).
                  </p>
                  <p className="text-amber-800">
                    Routine Round 1 evaluation is performed strictly by AI. Assign team guidance mentors under Round 1 Mentorship instead.
                  </p>
                </div>
                {onGoToMentorship && (
                  <Button
                    size="sm"
                    onClick={onGoToMentorship}
                    className="bg-[#FF6534] hover:bg-[#ea5222] text-white font-bold"
                  >
                    Open Round 1 Mentorship
                  </Button>
                )}
              </div>
            )}

            {allocationPreview && !assignRoundPolicy.isRound1Mentor && (
              <div className="rounded-xl border-2 border-[#0284C7]/30 bg-[#F0F9FF] p-3.5 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-[#0F172A]">
                    Allocation Preview ({allocationPreview.proposals.length} pairing(s)
                    {allocationPreview.conflictSkips.length > 0
                      ? ` · ${allocationPreview.conflictSkips.length} COI skip(s)`
                      : ""})
                  </span>
                  <div className="flex gap-2">
                    <Button size="sm" variant="ghost" onClick={() => setAllocationPreview(null)}>
                      Dismiss
                    </Button>
                    <Button
                      size="sm"
                      onClick={() => handleAutoAssign(false)}
                      loading={autoAssignMut.isPending}
                      className="bg-[#0284C7] text-white font-bold"
                    >
                      Confirm &amp; Apply
                    </Button>
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2 max-h-44 overflow-y-auto">
                  {allocationPreview.proposals.map((p, idx) => (
                    <div key={idx} className="rounded-lg border border-[#0284C7]/20 bg-white px-2.5 py-1.5 flex items-center justify-between">
                      <span className="font-bold text-[#1F2937] truncate pr-2">{p.teamName}</span>
                      <span className="text-[11px] font-semibold text-[#0284C7] shrink-0">
                        {p.judgeName} ({p.roleLabel})
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {!assignRoundPolicy.isRound1Mentor && existingAllocations.length > 0 && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2 text-xs">
                <p className="font-bold text-[#1F2937]">
                  Persisted Round {selectedAssignRound?.roundNumber} Allocations ({existingAllocations.length})
                </p>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2 max-h-44 overflow-y-auto">
                  {existingAllocations.map((alloc) => {
                    const tName = typeof alloc.team === "object" ? alloc.team.name : String(alloc.team);
                    const jName = typeof alloc.judge === "object" ? alloc.judge.name : String(alloc.judge);
                    return (
                      <div key={alloc._id} className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 flex items-center justify-between">
                        <span className="font-bold text-[#1F2937] truncate pr-2">{tName}</span>
                        <Badge tone={alloc.roleMode === "jury" ? "info" : "success"}>
                          {jName} · {alloc.roleLabel || alloc.roleMode}
                        </Badge>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Assigned Judges List */}
      <Card className="border-2 border-[var(--hackhub-ink)] shadow-[0_4px_0_var(--hackhub-ink)] bg-white rounded-2xl">
        <CardHeader className="pb-3 border-b border-slate-100">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <CardTitle className="text-base font-bold text-[#0F172A] flex items-center gap-2">
                Assigned Judges
                <span className="rounded-full bg-[#E0F2FE] px-2 py-0.5 text-xs font-bold text-[#0284C7]">
                  {judges.length}
                </span>
              </CardTitle>
              <CardDescription className="text-xs text-[#64748B]">
                Judges authorized to review and score submissions for this hackathon.
              </CardDescription>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {judges.length > 0 && (
                <div className="relative min-w-[200px]">
                  <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-[#94A3B8]" />
                  <Input
                    placeholder="Search judges..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="pl-8 text-xs h-9 bg-slate-50 border border-slate-200 rounded-xl"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery("")}
                      className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              )}

              <Button
                size="sm"
                variant="outline"
                disabled={judges.filter((j) => j.accountStatus === "active").length === 0}
                onClick={() => setMessageAllOpen(true)}
                className="gap-1.5 text-xs border border-slate-300 font-bold"
              >
                <Send className="h-3.5 w-3.5 text-[#0284C7]" /> Message all judges
              </Button>
            </div>
          </div>
        </CardHeader>

        <CardContent className="pt-4">
          {judgesLoading ? (
            <div className="py-12 flex justify-center">
              <Spinner label="Loading assigned judges..." />
            </div>
          ) : judgesError ? (
            <div className="py-8 text-center space-y-3">
              <AlertCircle className="h-8 w-8 text-rose-500 mx-auto" />
              <p className="text-sm font-semibold text-rose-600">Failed to load assigned judges</p>
              <Button size="sm" variant="outline" onClick={() => refetchJudges()}>
                Retry
              </Button>
            </div>
          ) : judges.length === 0 ? (
            <EmptyState
              icon={<Gavel className="h-6 w-6 text-[#0284C7]" />}
              title="No judges assigned yet"
              description="Use the Add Judge form above to invite judges to evaluate submissions."
            />
          ) : filteredJudges.length === 0 ? (
            <div className="py-8 text-center space-y-2">
              <p className="text-sm text-[#64748B]">No judges matching &ldquo;{searchQuery}&rdquo;</p>
              <Button size="sm" variant="outline" onClick={() => setSearchQuery("")}>
                Clear search
              </Button>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-100">
              {filteredJudges.map((judge) => (
                <div
                  key={judge.id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between p-3.5 hover:bg-slate-50/70 transition-colors gap-3"
                >
                  <div className="flex items-start sm:items-center gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#0284C7]/10 font-bold text-[#0284C7] text-sm border border-[#0284C7]/20">
                      {judge.name.charAt(0).toUpperCase()}
                    </div>
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-[#0F172A]">{judge.name}</span>
                        <Badge tone={statusTone(judge.accountStatus)}>{statusLabel(judge.accountStatus)}</Badge>
                        {judge.accountStatus === "pending_activation" &&
                          (judge.invitationEmailStatus === "failed" ? (
                            <Badge tone="danger">Email Failed</Badge>
                          ) : judge.invitationEmailStatus === "sent" ? (
                            <Badge tone="primary">Invite Sent</Badge>
                          ) : (
                            <Badge tone="warning">Invite Pending</Badge>
                          ))}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 text-xs text-[#64748B]">
                        <span>{judge.email}</span>
                        {judge.createdAt && <span className="text-slate-400">• Added {formatDate(judge.createdAt)}</span>}
                      </div>
                      {judge.invitationEmailError && (
                        <p className="text-[11px] text-amber-700 bg-amber-50 px-2 py-0.5 rounded border border-amber-200 inline-block">
                          ⚠️ {judge.invitationEmailError}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 self-end sm:self-center shrink-0">
                    {judge.accountStatus === "pending_activation" && (
                      <Button
                        size="sm"
                        variant="outline"
                        loading={resendMut.isPending}
                        onClick={() => handleResend(judge.id)}
                        className="text-xs gap-1"
                      >
                        <Send className="h-3 w-3 text-[#0284C7]" /> Resend Invite
                      </Button>
                    )}
                    {judge.accountStatus === "active" && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleMessageJudge(judge.id)}
                        className="text-xs gap-1"
                      >
                        <MessageSquare className="h-3 w-3 text-[#0284C7]" /> Message
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setJudgeToRemove(judge)}
                      className="text-xs text-rose-600 hover:bg-rose-50 hover:border-rose-300"
                      title="Remove judge"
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

      {/* Confirm Remove Judge */}
      <Dialog
        open={!!judgeToRemove}
        onClose={() => setJudgeToRemove(null)}
        title="Remove Judge from Hackathon?"
        description={`Are you sure you want to remove "${judgeToRemove?.name}" (${judgeToRemove?.email})?`}
      >
        <div className="space-y-4">
          <p className="text-xs text-[#64748B] bg-slate-50 p-3 rounded-xl border border-slate-200">
            This judge will no longer have access to evaluate submissions for this hackathon. Existing scores remain intact.
          </p>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setJudgeToRemove(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={removeJudgeMut.isPending || assignMut.isPending}
              onClick={handleConfirmRemoveJudge}
            >
              Remove Judge
            </Button>
          </div>
        </div>
      </Dialog>

      {/* Message All Judges */}
      <Dialog
        open={messageAllOpen}
        onClose={() => setMessageAllOpen(false)}
        title="Message Assigned Judges"
        description={`Send a direct message to all ${judges.filter((j) => j.accountStatus === "active").length} active judge(s).`}
      >
        <div className="space-y-4">
          <Textarea
            placeholder="Type your message to the judging panel..."
            value={broadcastMessage}
            onChange={(e) => setBroadcastMessage(e.target.value)}
            rows={4}
            className="text-sm"
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setMessageAllOpen(false)}>
              Cancel
            </Button>
            <Button
              loading={sendingBroadcast}
              disabled={!broadcastMessage.trim() || sendingBroadcast}
              onClick={handleSendBroadcast}
              className="bg-[#0284C7] text-white font-bold gap-1.5"
            >
              <Send className="h-3.5 w-3.5" /> Send Message
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}

// =============================================
// B. EVALUATION RUBRICS & QUOTAS PANEL
// =============================================
function EvaluationRubricsPanel({
  hackathon,
  toast,
}: {
  hackathon: Hackathon;
  toast: (msg: string, tone?: "success" | "error" | "info") => void;
}) {
  const { data: roundsData } = useReviewRounds(hackathon._id);
  const rounds = useMemo(() => roundsData?.reviewRounds || [], [roundsData]);
  const updateScheduleMut = useUpdateRoundSchedule(hackathon._id);
  const approveCriteriaMut = useApproveCriteria(hackathon._id);

  const [selectedRoundId, setSelectedRoundId] = useState<string>("");
  const [perJudgeShortlist, setPerJudgeShortlist] = useState<number>(3);
  const [overallFinalists, setOverallFinalists] = useState<number>(10);
  const [limitsDirty, setLimitsDirty] = useState<boolean>(false);
  const [criteria, setCriteria] = useState<EvaluationCriterion[]>([]);
  const [criteriaDirty, setCriteriaDirty] = useState(false);

  useEffect(() => {
    if (rounds.length > 0 && !selectedRoundId) {
      const active = rounds.find((r) => r.status === "active") || rounds[0];
      setSelectedRoundId(active._id);
    }
  }, [rounds, selectedRoundId]);

  const currentRound = useMemo(
    () => rounds.find((r) => r._id === selectedRoundId),
    [rounds, selectedRoundId]
  );

  useEffect(() => {
    if (currentRound) {
      setPerJudgeShortlist(currentRound.shortlistQuotaPerJudge ?? 3);
      setOverallFinalists(currentRound.finalistCount ?? 10);
      setLimitsDirty(false);
      setCriteria(currentRound.evaluationCriteria ? [...currentRound.evaluationCriteria] : []);
      setCriteriaDirty(false);
    }
  }, [currentRound]);

  const handleAddCriterion = () => {
    setCriteria((prev) => [
      ...prev,
      {
        key: `criterion_${prev.length + 1}`,
        name: "",
        description: "",
        aiPrompt: "",
        category: "functional",
        weight: 20,
        mandatory: false,
        maxScore: 20,
        passingScore: 0,
      },
    ]);
    setCriteriaDirty(true);
  };

  const handleUpdateCriterion = (idx: number, patch: Partial<EvaluationCriterion>) => {
    setCriteria((prev) =>
      prev.map((c, i) => {
        if (i !== idx) return c;
        const next = { ...c, ...patch };
        if (patch.name !== undefined) {
          next.key =
            patch.name
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, "_")
              .replace(/^_|_$/g, "") || `criterion_${idx + 1}`;
        }
        return next;
      })
    );
    setCriteriaDirty(true);
  };

  const handleRemoveCriterion = (idx: number) => {
    setCriteria((prev) => prev.filter((_, i) => i !== idx));
    setCriteriaDirty(true);
  };

  const handleSaveCriteria = async () => {
    if (!selectedRoundId) return toast("Select a round first", "error");
    if (criteria.length === 0) return toast("At least one evaluation criterion is required", "error");
    if (criteria.some((c) => !c.name.trim())) return toast("Every criterion must have a name", "error");

    try {
      await approveCriteriaMut.mutateAsync({
        roundId: selectedRoundId,
        data: { criteria },
      });
      setCriteriaDirty(false);
      toast("Evaluation rubric & criteria approved and saved!", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to save evaluation criteria", "error");
    }
  };

  const handleSaveLimits = async () => {
    if (!selectedRoundId) return toast("Please select a review round first", "error");
    const quota = Math.max(1, Math.min(100, Number(perJudgeShortlist) || 1));
    const finalists = Math.max(1, Math.min(500, Number(overallFinalists) || 1));
    try {
      await updateScheduleMut.mutateAsync({
        roundId: selectedRoundId,
        data: {
          shortlistQuotaPerJudge: quota,
          finalistCount: finalists,
        },
      });
      setLimitsDirty(false);
      toast("Evaluation quotas saved successfully!", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to save evaluation limits", "error");
    }
  };

  const totalMaxScore = criteria.reduce((acc, c) => acc + (Number(c.maxScore) || 0), 0);

  return (
    <div className="space-y-6">
      {/* Round Switcher Header */}
      {rounds.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-[var(--hackhub-ink)] bg-white p-4 shadow-[2px_2px_0_var(--hackhub-ink)]">
          <div className="text-xs">
            <p className="font-bold text-[#1F2937]">Configuring Rubric For:</p>
            <p className="text-[#64748B]">Select a review round to configure scoring criteria and shortlist quotas.</p>
          </div>
          <div className="flex items-center gap-2">
            <Label htmlFor="rubric-round-select" className="text-xs font-bold text-[#0F172A]">
              Round:
            </Label>
            <select
              id="rubric-round-select"
              value={selectedRoundId}
              onChange={(e) => setSelectedRoundId(e.target.value)}
              className="rounded-xl border-2 border-[var(--hackhub-ink)] bg-white px-3 py-1.5 text-xs font-bold shadow-[2px_2px_0_var(--hackhub-ink)]"
            >
              {rounds.map((r) => (
                <option key={r._id} value={r._id}>
                  Round {r.roundNumber} ({r.title || r.status})
                </option>
              ))}
            </select>
          </div>
        </div>
      )}

      {/* 1. Scoring Criteria / Rubric Builder */}
      <Card className="border-2 border-[var(--hackhub-ink)] shadow-[0_4px_0_var(--hackhub-ink)] bg-white rounded-2xl">
        <CardHeader className="pb-3 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <CardTitle className="text-base font-bold text-[#0F172A] flex items-center gap-2">
              <Sliders className="h-4 w-4 text-[#0284C7]" />
              Evaluation Criteria &amp; Weightage
              <Badge tone="primary">Total Max: {totalMaxScore} pts</Badge>
            </CardTitle>
            <CardDescription className="text-xs text-[#64748B]">
              Define scoring parameters, maximum points, weightage, and AI/judge evaluation guidelines.
            </CardDescription>
          </div>
          <Button type="button" size="sm" variant="outline" onClick={handleAddCriterion} className="border-2 border-[var(--hackhub-ink)] text-xs font-bold">
            <Plus className="h-3.5 w-3.5 mr-1" /> Add Criterion
          </Button>
        </CardHeader>
        <CardContent className="pt-4 space-y-4">
          {rounds.length === 0 ? (
            <p className="text-xs text-[#64748B] text-center py-6">
              Create review rounds in Rounds &amp; Submissions before configuring rubrics.
            </p>
          ) : criteria.length === 0 ? (
            <EmptyState
              icon={<Sliders className="h-5 w-5" />}
              title="No criteria configured"
              description="Add scoring criteria for judges and AI evaluation."
            />
          ) : (
            <div className="space-y-3">
              {criteria.map((c, idx) => (
                <div key={c._id || idx} className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 flex-1">
                      <div className="sm:col-span-2 space-y-1">
                        <Label className="text-[11px] font-bold">Criterion Name *</Label>
                        <Input
                          value={c.name}
                          onChange={(e) => handleUpdateCriterion(idx, { name: e.target.value })}
                          placeholder="e.g. Technical Execution"
                          className="text-xs bg-white"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-[11px] font-bold">Max Score</Label>
                        <Input
                          type="number"
                          min={1}
                          value={c.maxScore}
                          onChange={(e) => handleUpdateCriterion(idx, { maxScore: Math.max(1, Number(e.target.value) || 1) })}
                          className="text-xs bg-white"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-[11px] font-bold">Weight (%)</Label>
                        <Input
                          type="number"
                          min={0}
                          max={100}
                          value={c.weight ?? 20}
                          onChange={(e) => handleUpdateCriterion(idx, { weight: Math.max(0, Number(e.target.value) || 0) })}
                          className="text-xs bg-white"
                        />
                      </div>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => handleRemoveCriterion(idx)}
                      className="text-rose-600 hover:bg-rose-50 mt-5"
                      title="Remove criterion"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <Label className="text-[11px] font-bold">Evaluation Guidelines / Description</Label>
                      <Input
                        value={c.description}
                        onChange={(e) => handleUpdateCriterion(idx, { description: e.target.value })}
                        placeholder="What judges should look for..."
                        className="text-xs bg-white"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[11px] font-bold">AI Evaluation Prompt</Label>
                      <Input
                        value={c.aiPrompt}
                        onChange={(e) => handleUpdateCriterion(idx, { aiPrompt: e.target.value })}
                        placeholder="Instruction for autonomous AI scoring..."
                        className="text-xs bg-white"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-4 text-xs pt-1">
                    <label className="inline-flex items-center gap-1.5 font-semibold text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(c.mandatory)}
                        onChange={(e) => handleUpdateCriterion(idx, { mandatory: e.target.checked })}
                        className="h-3.5 w-3.5 rounded"
                      />
                      Mandatory Criterion
                    </label>
                    {c.mandatory && (
                      <div className="flex items-center gap-2">
                        <Label className="text-[11px] font-bold">Passing Score:</Label>
                        <Input
                          type="number"
                          min={0}
                          max={c.maxScore}
                          value={c.passingScore || 0}
                          onChange={(e) => handleUpdateCriterion(idx, { passingScore: Math.max(0, Number(e.target.value) || 0) })}
                          className="w-20 h-7 text-xs bg-white"
                        />
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {rounds.length > 0 && (
            <div className="flex items-center justify-between pt-2 border-t border-slate-100">
              <span className="text-xs text-[#64748B]">
                {criteriaDirty ? "⚠️ Unsaved rubric changes" : "Rubric is synced"}
              </span>
              <Button
                type="button"
                onClick={handleSaveCriteria}
                loading={approveCriteriaMut.isPending}
                className="bg-[#0284C7] hover:bg-[#075985] text-white font-bold text-xs border-2 border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)]"
              >
                <Check className="h-4 w-4 mr-1" /> Save &amp; Approve Rubric
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      {/* 2. Shortlist & Finalist Quotas */}
      {rounds.length > 0 && (
        <Card className="border-2 border-[var(--hackhub-ink)] shadow-[0_4px_0_var(--hackhub-ink)] bg-white rounded-2xl">
          <CardHeader className="pb-4 border-b border-slate-100">
            <CardTitle className="text-base font-bold text-[#0F172A]">
              Shortlist &amp; Finalist Quotas
            </CardTitle>
            <CardDescription className="text-xs text-[#64748B]">
              Configure per-judge shortlist limits and overall finalist quotas for Round {currentRound?.roundNumber}.
            </CardDescription>
          </CardHeader>
          <CardContent className="pt-4 space-y-6">
            <div className="grid gap-4 md:grid-cols-2">
              <div className="border-2 border-[var(--hackhub-ink)]/15 bg-white rounded-2xl p-4 flex flex-col justify-between">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Shield className="h-4 w-4 text-[#0284C7]" />
                      <h4 className="text-sm font-bold text-[#0F172A]">Per-Judge Shortlist Quota</h4>
                    </div>
                    <Badge tone="primary">Judge Level</Badge>
                  </div>
                  <p className="text-xs text-[#64748B]">
                    Maximum number of teams each assigned judge can nominate from their pool.
                  </p>
                </div>
                <div className="mt-4 flex items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setPerJudgeShortlist((prev) => Math.max(1, prev - 1));
                      setLimitsDirty(true);
                    }}
                    disabled={perJudgeShortlist <= 1}
                    className="h-9 w-9 p-0 rounded-lg"
                  >
                    <Minus className="h-3.5 w-3.5" />
                  </Button>
                  <Input
                    type="number"
                    min="1"
                    max="50"
                    value={perJudgeShortlist}
                    onChange={(e) => {
                      setPerJudgeShortlist(Math.max(1, Math.min(50, parseInt(e.target.value) || 1)));
                      setLimitsDirty(true);
                    }}
                    className="w-20 text-center font-bold text-sm h-9"
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setPerJudgeShortlist((prev) => Math.min(50, prev + 1));
                      setLimitsDirty(true);
                    }}
                    disabled={perJudgeShortlist >= 50}
                    className="h-9 w-9 p-0 rounded-lg"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </Button>
                  <span className="text-xs font-semibold text-[#64748B] ml-1">teams per judge</span>
                </div>
              </div>

              <div className="border-2 border-[var(--hackhub-ink)]/15 bg-white rounded-2xl p-4 flex flex-col justify-between">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Layers className="h-4 w-4 text-[#0284C7]" />
                      <h4 className="text-sm font-bold text-[#0F172A]">Overall Finalist Count</h4>
                    </div>
                    <Badge tone="primary">Hackathon Level</Badge>
                  </div>
                  <p className="text-xs text-[#64748B]">
                    Total number of finalists that advance across all combined pools.
                  </p>
                </div>
                <div className="mt-4 flex items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setOverallFinalists((prev) => Math.max(1, prev - 1));
                      setLimitsDirty(true);
                    }}
                    disabled={overallFinalists <= 1}
                    className="h-9 w-9 p-0 rounded-lg"
                  >
                    <Minus className="h-3.5 w-3.5" />
                  </Button>
                  <Input
                    type="number"
                    min="1"
                    max="100"
                    value={overallFinalists}
                    onChange={(e) => {
                      setOverallFinalists(Math.max(1, Math.min(100, parseInt(e.target.value) || 1)));
                      setLimitsDirty(true);
                    }}
                    className="w-20 text-center font-bold text-sm h-9"
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setOverallFinalists((prev) => Math.min(100, prev + 1));
                      setLimitsDirty(true);
                    }}
                    disabled={overallFinalists >= 100}
                    className="h-9 w-9 p-0 rounded-lg"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </Button>
                  <span className="text-xs font-semibold text-[#64748B] ml-1">total finalists overall</span>
                </div>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2 border-t border-slate-100">
              <div className="text-xs text-[#64748B]">
                {limitsDirty ? (
                  <span className="text-amber-600 font-semibold">⚠️ Unsaved quota changes for Round {currentRound?.roundNumber}.</span>
                ) : (
                  <span>Quotas are up to date for Round {currentRound?.roundNumber}.</span>
                )}
              </div>
              <Button
                onClick={handleSaveLimits}
                disabled={updateScheduleMut.isPending || !selectedRoundId}
                loading={updateScheduleMut.isPending}
                className="bg-[#0284C7] hover:bg-[#0369A1] text-white font-bold gap-2 border-2 border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)] px-5"
              >
                <CheckCircle2 className="h-4 w-4" /> Save Quotas
              </Button>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

// =============================================
// D. EVALUATION REPORTS PANEL
// =============================================
function EvaluationReportsPanel({
  hackathon,
  toast,
}: {
  hackathon: Hackathon;
  toast: (msg: string, tone?: "success" | "error" | "info") => void;
}) {
  const { data: roundsData } = useReviewRounds(hackathon._id);
  const rounds = useMemo(() => roundsData?.reviewRounds || [], [roundsData]);
  const [selectedRoundId, setSelectedRoundId] = useState<string>("");

  useEffect(() => {
    if (rounds.length > 0 && !selectedRoundId) {
      const active = rounds.find((r) => r.status === "active") || rounds[0];
      setSelectedRoundId(active._id);
    }
  }, [rounds, selectedRoundId]);

  const { data: judgmentsData, isLoading: judgmentsLoading } = useJudgmentsForRound(
    hackathon._id,
    selectedRoundId || undefined
  );
  const { data: scoreAggData, isLoading: scoreAggLoading } = useRoundScoreAggregates(
    hackathon._id,
    selectedRoundId || undefined
  );
  const consolidatedTeams = scoreAggData?.aggregates || [];

  const [calibrationLoading, setCalibrationLoading] = useState(false);
  const [calibrationReports, setCalibrationReports] = useState<any[] | null>(null);

  const handleCheckCalibration = async () => {
    if (!selectedRoundId) return;
    setCalibrationLoading(true);
    try {
      const res: any = await reviewRoundsApi.getCalibration(hackathon._id, selectedRoundId);
      setCalibrationReports(res.calibrationReports || (res.calibration ? [res.calibration] : []));
      toast("Calibration check complete", "success");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to load calibration data", "error");
    } finally {
      setCalibrationLoading(false);
    }
  };

  const judgments = judgmentsData?.judgments || [];
  const summary = judgmentsData?.summary || { total: 0, finalized: 0, draft: 0, overridden: 0 };

  return (
    <div className="space-y-6">
      {/* Round Selector & Summary */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-[var(--hackhub-ink)] bg-white p-4 shadow-[2px_2px_0_var(--hackhub-ink)]">
        <div className="flex items-center gap-2">
          <Label className="text-xs font-bold">Round:</Label>
          <select
            value={selectedRoundId}
            onChange={(e) => setSelectedRoundId(e.target.value)}
            className="rounded-xl border-2 border-[var(--hackhub-ink)] bg-white px-3 py-1.5 text-xs font-bold"
          >
            {rounds.map((r) => (
              <option key={r._id} value={r._id}>
                Round {r.roundNumber}: {r.title}
              </option>
            ))}
          </select>
        </div>

        <Button
          size="sm"
          variant="outline"
          loading={calibrationLoading}
          disabled={!selectedRoundId}
          onClick={handleCheckCalibration}
          className="text-xs font-bold border-2 border-[var(--hackhub-ink)]"
        >
          Check Judge Calibration Variance
        </Button>
      </div>

      {/* Metrics */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <Card className="p-4 border-2 border-[var(--hackhub-ink)] bg-white rounded-2xl shadow-[2px_2px_0_var(--hackhub-ink)]">
          <span className="text-[11px] font-bold uppercase text-slate-500">Total Judge Reports</span>
          <p className="mt-1 text-2xl font-bold font-mono text-[#1F2937]">{summary.total}</p>
        </Card>
        <Card className="p-4 border-2 border-[var(--hackhub-ink)] bg-white rounded-2xl shadow-[2px_2px_0_var(--hackhub-ink)]">
          <span className="text-[11px] font-bold uppercase text-emerald-700">Finalized</span>
          <p className="mt-1 text-2xl font-bold font-mono text-emerald-700">{summary.finalized}</p>
        </Card>
        <Card className="p-4 border-2 border-[var(--hackhub-ink)] bg-white rounded-2xl shadow-[2px_2px_0_var(--hackhub-ink)]">
          <span className="text-[11px] font-bold uppercase text-amber-700">Drafts</span>
          <p className="mt-1 text-2xl font-bold font-mono text-amber-700">{summary.draft}</p>
        </Card>
        <Card className="p-4 border-2 border-[var(--hackhub-ink)] bg-white rounded-2xl shadow-[2px_2px_0_var(--hackhub-ink)]">
          <span className="text-[11px] font-bold uppercase text-purple-700">AI Overridden</span>
          <p className="mt-1 text-2xl font-bold font-mono text-purple-700">{summary.overridden}</p>
        </Card>
      </div>

      {calibrationReports && (
        <Card className="border-2 border-[var(--hackhub-ink)] bg-white rounded-2xl p-4 space-y-2 text-xs">
          <h4 className="font-bold text-sm text-[#1F2937]">Judge Calibration Variance Report</h4>
          {calibrationReports.length === 0 ? (
            <p className="text-slate-500">No multi-judge variance outliers detected in this round.</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {calibrationReports.map((cr: any, i: number) => (
                <div key={i} className="py-2 flex items-center justify-between">
                  <span className="font-semibold">{cr.teamName || cr.judgeName || `Entry ${i + 1}`}</span>
                  <Badge tone={cr.needsCalibration ? "warning" : "success"}>
                    Variance: {cr.variance ?? cr.scoreSpread ?? 0}
                  </Badge>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {/* Multi-Evaluator Consolidated Rubric Scores (Round 2 Judges / Final Jury) */}
      <Card className="border-2 border-[var(--hackhub-ink)] bg-white shadow-[3px_3px_0_var(--hackhub-ink)] rounded-2xl overflow-hidden">
        <CardHeader className="border-b border-slate-100 pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base font-bold text-[#1F2937]">
                Consolidated Multi-Evaluator Scores (Judges &amp; Independent Jury)
              </CardTitle>
              <CardDescription className="text-xs text-[#64748B]">
                Aggregated per-team scores calculated strictly from finalized evaluator rubric submissions (`EvaluationScore`).
              </CardDescription>
            </div>
            <Badge tone="info">{consolidatedTeams.length} Team(s)</Badge>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {scoreAggLoading ? (
            <div className="p-6">
              <Spinner label="Aggregating evaluator scores..." />
            </div>
          ) : consolidatedTeams.length === 0 ? (
            <div className="p-6 text-center text-xs text-[#64748B]">
              No individual judge or jury rubric scores recorded for this round yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase text-slate-600">
                  <tr>
                    <th className="py-2.5 px-4">Team</th>
                    <th className="py-2.5 px-4">Evaluators Completed</th>
                    <th className="py-2.5 px-4">Consolidated Avg</th>
                    <th className="py-2.5 px-4">Spread / Calibration</th>
                    <th className="py-2.5 px-4">Individual Jury/Judge Breakdown</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {consolidatedTeams.map((agg) => (
                    <tr key={agg.team?._id || Math.random()} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-4 font-bold text-[#1F2937]">
                        {agg.team?.teamName || "Team"} {agg.team?.teamNumber ? `#${agg.team.teamNumber}` : ""}
                      </td>
                      <td className="py-2.5 px-4">
                        <Badge tone={agg.judgeCount > 0 ? "success" : "warning"}>
                          {agg.judgeCount} submitted
                        </Badge>
                      </td>
                      <td className="py-2.5 px-4 font-mono font-extrabold text-[#0284C7]">
                        {agg.averageScore !== null ? `${agg.averageScore}/100` : "—"}
                      </td>
                      <td className="py-2.5 px-4">
                        {agg.highVariance ? (
                          <Badge tone="danger">StdDev: {agg.variance ?? 0} pts</Badge>
                        ) : (
                          <Badge tone="success">Aligned (σ {agg.variance ?? 0})</Badge>
                        )}
                      </td>
                      <td className="py-2.5 px-4">
                        <div className="flex flex-wrap gap-1">
                          {(agg.perJudge || []).map((pj, idx) => (
                            <span
                              key={pj.judge?._id || idx}
                              className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold border bg-emerald-50 text-emerald-700 border-emerald-200"
                            >
                              {pj.judge?.name || "Evaluator"}: {pj.totalScore}
                            </span>
                          ))}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Judge Evaluations Table */}
      <Card className="border-2 border-[var(--hackhub-ink)] bg-white shadow-[3px_3px_0_var(--hackhub-ink)] rounded-2xl overflow-hidden">
        <CardHeader className="border-b border-slate-100 pb-3">
          <CardTitle className="text-base font-bold text-[#1F2937]">Judge Scores &amp; Feedback</CardTitle>
          <CardDescription className="text-xs text-[#64748B]">
            Detailed team evaluation reports submitted by assigned judges.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {judgmentsLoading ? (
            <div className="p-6">
              <Spinner label="Loading evaluation reports..." />
            </div>
          ) : judgments.length === 0 ? (
            <div className="p-6 text-center text-xs text-[#64748B]">
              No human judge evaluations submitted for this round yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase text-slate-600">
                  <tr>
                    <th className="py-2.5 px-4">Team</th>
                    <th className="py-2.5 px-4">Judge</th>
                    <th className="py-2.5 px-4">Score</th>
                    <th className="py-2.5 px-4">Decision</th>
                    <th className="py-2.5 px-4">Status</th>
                    <th className="py-2.5 px-4">Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {judgments.map((j) => {
                    const team = typeof j.team === "string" ? null : j.team;
                    const decidedByObj =
                      typeof j.decidedBy === "object" && j.decidedBy !== null
                        ? (j.decidedBy as { name?: string })
                        : null;
                    return (
                      <tr key={j._id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-4 font-bold text-[#1F2937]">
                          {team?.teamName || "Team"} {team?.teamNumber ? `#${team.teamNumber}` : ""}
                        </td>
                        <td className="py-2.5 px-4 text-slate-700">{decidedByObj?.name || "Assigned Judge"}</td>
                        <td className="py-2.5 px-4 font-mono font-bold">
                          {j.totalScore !== undefined && j.totalScore !== null ? `${j.totalScore}/100` : "—"}
                        </td>
                        <td className="py-2.5 px-4">
                          <StatusBadge status={j.decision} />
                        </td>
                        <td className="py-2.5 px-4">
                          <Badge tone={j.status === "finalized" ? "success" : "warning"}>{j.status}</Badge>
                        </td>
                        <td className="py-2.5 px-4 text-slate-600 max-w-xs truncate">{j.notes || "—"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* AI vs Human Score Comparison */}
      <AiVsHumanComparison hackathonId={hackathon._id} />
    </div>
  );
}
