import { useState, useEffect, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import {
  Gavel,
  UserPlus2,
  Mail,
  User,
  Plus,
  Search,
  Send,
  MessageSquare,
  Trash2,
  Sliders,
  Shield,
  Layers,
  CheckCircle2,
  Minus,
  AlertCircle,
  X,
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
import {
  useJudgeAccounts,
  useCreateJudge,
  useResendJudgeActivation,
  useRemoveJudge,
} from "@/hooks/useJudgeAccounts";
import { useAssignJudges } from "@/hooks/useHackathons";
import { useReviewRounds, useUpdateRoundSchedule } from "@/hooks/useReviewRounds";
import { useOpenThread } from "@/hooks/useConversations";
import { conversationsApi } from "@/api/conversations";
import { useToast } from "@/hooks/useToast";
import { isValidEmail, normalizeEmail, formatDate, cn } from "@/lib/utils";
import type { Hackathon } from "@/types";
import type { JudgeAccount } from "@/api/judgeAccounts";

interface OrganizerJudgesEvaluationSectionProps {
  hackathon: Hackathon;
  toast?: (msg: string, tone?: "success" | "error" | "info") => void;
}

export function OrganizerJudgesEvaluationSection({
  hackathon,
  toast: toastProp,
}: OrganizerJudgesEvaluationSectionProps) {
  const { toast: hookToast } = useToast();
  const toast = toastProp || hookToast;
  const navigate = useNavigate();

  // -------------------------------------------------------------
  // Data Queries
  // -------------------------------------------------------------
  const {
    data: judgeData,
    isLoading: judgesLoading,
    isError: judgesError,
    refetch: refetchJudges,
  } = useJudgeAccounts(hackathon._id);

  const { data: roundsData } = useReviewRounds(hackathon._id);
  const rounds = useMemo(() => roundsData?.reviewRounds || [], [roundsData]);

  // -------------------------------------------------------------
  // Mutations
  // -------------------------------------------------------------
  const createJudgeMut = useCreateJudge(hackathon._id);
  const resendMut = useResendJudgeActivation(hackathon._id);
  const removeJudgeMut = useRemoveJudge(hackathon._id);
  const assignMut = useAssignJudges(hackathon._id);
  const updateScheduleMut = useUpdateRoundSchedule(hackathon._id);
  const { organizerJudge: messageJudgeMut } = useOpenThread();

  // -------------------------------------------------------------
  // State: Section A — Add Judge Form
  // -------------------------------------------------------------
  const [judgeName, setJudgeName] = useState("");
  const [judgeEmail, setJudgeEmail] = useState("");
  const [formError, setFormError] = useState<{ name?: string; email?: string }>({});

  // -------------------------------------------------------------
  // State: Section B — Assigned Judges List & Filters
  // -------------------------------------------------------------
  const [searchQuery, setSearchQuery] = useState("");
  const [judgeToRemove, setJudgeToRemove] = useState<JudgeAccount | null>(null);
  const [messageAllOpen, setMessageAllOpen] = useState(false);
  const [broadcastMessage, setBroadcastMessage] = useState("");
  const [sendingBroadcast, setSendingBroadcast] = useState(false);

  const judges = judgeData?.judges || [];

  const filteredJudges = useMemo(() => {
    if (!searchQuery.trim()) return judges;
    const q = searchQuery.toLowerCase().trim();
    return judges.filter(
      (j) => j.name.toLowerCase().includes(q) || j.email.toLowerCase().includes(q)
    );
  }, [judges, searchQuery]);

  // -------------------------------------------------------------
  // State: Section C — Evaluation Limits
  // -------------------------------------------------------------
  const [selectedRoundId, setSelectedRoundId] = useState<string>("");
  const [perJudgeShortlist, setPerJudgeShortlist] = useState<number>(3);
  const [overallFinalists, setOverallFinalists] = useState<number>(10);
  const [limitsDirty, setLimitsDirty] = useState<boolean>(false);

  // Set default selected round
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

  // Sync limits when current round changes
  useEffect(() => {
    if (currentRound) {
      setPerJudgeShortlist(currentRound.shortlistQuotaPerJudge ?? 3);
      setOverallFinalists(currentRound.finalistCount ?? 10);
      setLimitsDirty(false);
    }
  }, [currentRound?._id, currentRound?.shortlistQuotaPerJudge, currentRound?.finalistCount]);

  // -------------------------------------------------------------
  // Handlers: Section A (Add Judge)
  // -------------------------------------------------------------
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
      if (result.emailStatus === "failed") {
        toast(result.message, "info");
      } else {
        toast(result.message || "Judge added successfully", "success");
      }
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

  // -------------------------------------------------------------
  // Handlers: Section B (Judge Actions)
  // -------------------------------------------------------------
  const handleResend = async (judgeId: string) => {
    try {
      const result = await resendMut.mutateAsync(judgeId);
      if (result.emailStatus === "failed") {
        toast(result.message, "info");
      } else {
        toast(result.message || "Activation email resent", "success");
      }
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
      // First try dedicated remove endpoint
      try {
        await removeJudgeMut.mutateAsync(judgeToRemove.id);
      } catch {
        // Fallback to assignMut with remaining IDs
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
      toast(
        `Sent to ${sent}/${activeJudges.length}. Error: ${err instanceof Error ? err.message : "Failed"}`,
        "error"
      );
    } finally {
      setSendingBroadcast(false);
    }
  };

  // -------------------------------------------------------------
  // Handlers: Section C (Evaluation Limits)
  // -------------------------------------------------------------
  const handleSaveLimits = async () => {
    if (!selectedRoundId) {
      toast("Please select a review round first", "error");
      return;
    }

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
      toast("Evaluation limits saved and persisted successfully!", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to save evaluation limits", "error");
    }
  };

  // Helper status tones
  const statusTone = (s: string) =>
    s === "active" ? ("success" as const) : s === "pending_activation" ? ("warning" as const) : ("danger" as const);
  const statusLabel = (s: string) =>
    s === "active" ? "Active" : s === "pending_activation" ? "Pending Activation" : "Deactivated";

  return (
    <div className="space-y-8">
      {/* ========================================================= */}
      {/* Workspace Header                                          */}
      {/* ========================================================= */}
      <div className="bg-white border-2 border-[var(--hackhub-ink)] rounded-2xl p-6 shadow-[0_4px_0_var(--hackhub-ink)]">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-[#0284C7]/10 border-2 border-[#0284C7]/30 text-[#0284C7]">
              <Gavel className="h-6 w-6" />
            </div>
            <div>
              <h1 className="text-xl sm:text-2xl font-bold font-[var(--font-display)] text-[#0F172A]">
                Judges & Evaluation Settings
              </h1>
              <p className="text-xs sm:text-sm text-[#64748B] mt-0.5">
                Add judges, manage assignments, and configure evaluation limits for this hackathon.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 self-start sm:self-auto">
            <span className="rounded-full bg-[#E0F2FE] px-3 py-1 text-xs font-bold text-[#0284C7] border border-[#0284C7]/30 flex items-center gap-1.5">
              <Gavel className="h-3.5 w-3.5" />
              {judges.length} Assigned {judges.length === 1 ? "Judge" : "Judges"}
            </span>
          </div>
        </div>
      </div>

      {/* ========================================================= */}
      {/* SECTION A: Add Judge Form                                 */}
      {/* ========================================================= */}
      <Card className="border-2 border-[var(--hackhub-ink)] shadow-[0_4px_0_var(--hackhub-ink)] bg-white rounded-2xl">
        <CardHeader className="pb-3 border-b border-slate-100">
          <div className="flex items-center gap-2.5">
            <div className="rounded-lg bg-[#0284C7]/10 p-1.5 text-[#0284C7]">
              <UserPlus2 className="h-5 w-5" />
            </div>
            <div>
              <CardTitle className="text-base font-bold text-[#0F172A]">Add Judge</CardTitle>
              <CardDescription className="text-xs text-[#64748B]">
                Create a judge account and assign them to this hackathon. They will receive an activation email.
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="pt-4">
          <form onSubmit={handleCreateJudge} className="space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
              {/* Name Field */}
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
                    className={cn(
                      "pl-9 text-sm bg-white border-2",
                      formError.name ? "border-rose-400 focus:border-rose-500" : "border-slate-200 focus:border-[#0284C7]"
                    )}
                  />
                </div>
                {formError.name && (
                  <p className="text-[11px] text-rose-500 font-medium">{formError.name}</p>
                )}
              </div>

              {/* Email Field */}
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
                    className={cn(
                      "pl-9 text-sm bg-white border-2",
                      formError.email ? "border-rose-400 focus:border-rose-500" : "border-slate-200 focus:border-[#0284C7]"
                    )}
                  />
                </div>
                {formError.email && (
                  <p className="text-[11px] text-rose-500 font-medium">{formError.email}</p>
                )}
              </div>

              {/* Submit Button */}
              <div className="md:col-span-2">
                <Button
                  type="submit"
                  loading={createJudgeMut.isPending}
                  disabled={createJudgeMut.isPending}
                  className="w-full bg-[#0284C7] hover:bg-[#0369A1] text-white font-bold gap-1.5 shadow-[2px_2px_0_var(--hackhub-ink)] border-2 border-[var(--hackhub-ink)] transition-colors h-10"
                >
                  <Plus className="h-4 w-4" /> Create Judge
                </Button>
              </div>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* ========================================================= */}
      {/* SECTION B: Assigned Judges List                           */}
      {/* ========================================================= */}
      <Card className="border-2 border-[var(--hackhub-ink)] shadow-[0_4px_0_var(--hackhub-ink)] bg-white rounded-2xl">
        <CardHeader className="pb-3 border-b border-slate-100">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="rounded-lg bg-[#0284C7]/10 p-1.5 text-[#0284C7]">
                <Gavel className="h-5 w-5" />
              </div>
              <div>
                <CardTitle className="text-base font-bold text-[#0F172A] flex items-center gap-2">
                  Assigned Judges
                  <span className="rounded-full bg-[#E0F2FE] px-2 py-0.5 text-xs font-bold text-[#0284C7]">
                    {judges.length}
                  </span>
                </CardTitle>
                <CardDescription className="text-xs text-[#64748B]">
                  Judges authorized to review, score, and evaluate submissions for this hackathon.
                </CardDescription>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* Search Bar */}
              {judges.length > 0 && (
                <div className="relative min-w-[200px]">
                  <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-[#94A3B8]" />
                  <Input
                    placeholder="Search judges..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="pl-8 text-xs h-9 bg-slate-50 border border-slate-200 focus:bg-white focus:border-[#0284C7] rounded-xl"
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

              {/* Message All Button */}
              <Button
                size="sm"
                variant="outline"
                disabled={judges.filter((j) => j.accountStatus === "active").length === 0}
                onClick={() => setMessageAllOpen(true)}
                className="gap-1.5 text-xs border border-slate-300 hover:bg-slate-50 font-bold"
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
              description="Use the Add Judge form above to create and invite judges to evaluate submissions."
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
                        <Badge tone={statusTone(judge.accountStatus)}>
                          {statusLabel(judge.accountStatus)}
                        </Badge>
                        {judge.accountStatus === "pending_activation" && (
                          judge.invitationEmailStatus === "failed" ? (
                            <Badge tone="danger">Email Failed</Badge>
                          ) : judge.invitationEmailStatus === "sent" ? (
                            <Badge tone="primary">Invite Sent</Badge>
                          ) : (
                            <Badge tone="warning">Invite Pending</Badge>
                          )
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 text-xs text-[#64748B]">
                        <span>{judge.email}</span>
                        {judge.createdAt && (
                          <span className="text-slate-400">
                            • Added {formatDate(judge.createdAt)}
                          </span>
                        )}
                      </div>
                      {judge.invitationEmailError && (
                        <p className="text-[11px] text-amber-700 bg-amber-50 px-2 py-0.5 rounded border border-amber-200 inline-block mt-0.5">
                          ⚠️ {judge.invitationEmailError}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="flex items-center gap-2 self-end sm:self-center shrink-0">
                    {judge.accountStatus === "pending_activation" && (
                      <Button
                        size="sm"
                        variant="outline"
                        loading={resendMut.isPending}
                        onClick={() => handleResend(judge.id)}
                        className="text-xs gap-1 border-slate-300 hover:bg-slate-100"
                      >
                        <Send className="h-3 w-3 text-[#0284C7]" /> Resend Invite
                      </Button>
                    )}
                    {judge.accountStatus === "active" && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleMessageJudge(judge.id)}
                        className="text-xs gap-1 border-slate-300 hover:bg-slate-100"
                      >
                        <MessageSquare className="h-3 w-3 text-[#0284C7]" /> Message
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setJudgeToRemove(judge)}
                      className="text-xs text-rose-600 hover:bg-rose-50 hover:border-rose-300 border-slate-200"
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

      {/* ========================================================= */}
      {/* SECTION C: Evaluation Rubric & Limits                     */}
      {/* ========================================================= */}
      <Card className="border-2 border-[var(--hackhub-ink)] shadow-[0_4px_0_var(--hackhub-ink)] bg-white rounded-2xl">
        <CardHeader className="pb-4 border-b border-slate-100">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="rounded-lg bg-[#0284C7]/10 p-1.5 text-[#0284C7]">
                <Sliders className="h-5 w-5" />
              </div>
              <div>
                <CardTitle className="text-base font-bold text-[#0F172A]">
                  Evaluation Rubric & Limits
                </CardTitle>
                <CardDescription className="text-xs text-[#64748B]">
                  Configure per-judge shortlist limits and overall finalist quotas for each evaluation round.
                </CardDescription>
              </div>
            </div>

            {/* Round Switcher */}
            {rounds.length > 0 && (
              <div className="flex items-center gap-2 self-start sm:self-auto">
                <Label htmlFor="evaluation-round-select" className="text-xs font-bold text-[#0F172A] whitespace-nowrap">
                  Round:
                </Label>
                <select
                  id="evaluation-round-select"
                  value={selectedRoundId}
                  onChange={(e) => {
                    setSelectedRoundId(e.target.value);
                  }}
                  className="rounded-xl border-2 border-[var(--hackhub-ink)] bg-white px-3 py-1.5 text-xs font-bold shadow-[2px_2px_0_var(--hackhub-ink)] focus:border-[#0284C7] focus:outline-none"
                >
                  {rounds.map((r) => (
                    <option key={r._id} value={r._id}>
                      Round {r.roundNumber} ({r.title || r.status})
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        </CardHeader>

        <CardContent className="pt-4 space-y-6">
          {rounds.length === 0 ? (
            <div className="p-4 text-center text-xs text-[#64748B] bg-slate-50 rounded-xl border border-slate-200">
              No review rounds configured yet for this hackathon.
            </div>
          ) : (
            <>
              {/* Shortlist vs Finalist Configuration Cards */}
              <div className="grid gap-4 md:grid-cols-2">
                {/* Card 1: Per-Judge Shortlist Quota */}
                <div className="border-2 border-[var(--hackhub-ink)]/15 hover:border-[var(--hackhub-ink)]/30 transition-colors bg-white rounded-2xl p-4 shadow-sm flex flex-col justify-between">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Shield className="h-4 w-4 text-[#0284C7]" />
                        <h4 className="text-sm font-bold text-[#0F172A]">
                          Per-Judge Shortlist Quota
                        </h4>
                      </div>
                      <span className="rounded-full bg-[#E0F2FE] px-2 py-0.5 text-[10px] font-bold text-[#0284C7] border border-[#0284C7]/30">
                        Judge Level
                      </span>
                    </div>
                    <p className="text-xs text-[#64748B]">
                      Maximum number of teams each assigned judge can nominate or shortlist from their pool.
                    </p>
                  </div>

                  <div className="mt-4 space-y-3">
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setPerJudgeShortlist((prev) => Math.max(1, prev - 1));
                          setLimitsDirty(true);
                        }}
                        disabled={perJudgeShortlist <= 1}
                        className="h-9 w-9 p-0 rounded-lg border-2 border-slate-200"
                      >
                        <Minus className="h-3.5 w-3.5" />
                      </Button>
                      <Input
                        type="number"
                        min="1"
                        max="50"
                        value={perJudgeShortlist}
                        onChange={(e) => {
                          const val = Math.max(1, Math.min(50, parseInt(e.target.value) || 1));
                          setPerJudgeShortlist(val);
                          setLimitsDirty(true);
                        }}
                        className="w-20 text-center font-bold text-sm bg-white border-2 border-[var(--hackhub-ink)]/20 focus:border-[#0284C7] h-9"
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
                        className="h-9 w-9 p-0 rounded-lg border-2 border-slate-200"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </Button>
                      <span className="text-xs font-semibold text-[#64748B] ml-1">
                        teams per judge
                      </span>
                    </div>

                    <div className="text-[11px] text-[#475569] bg-[#F0F9FF] p-2.5 rounded-xl border border-[#0284C7]/20 leading-relaxed">
                      💡 <strong>Judge Authority:</strong> Limits how many teams a single judge can advance to prevent any one judge from dominating the shortlist.
                    </div>
                  </div>
                </div>

                {/* Card 2: Overall Finalist Count */}
                <div className="border-2 border-[var(--hackhub-ink)]/15 hover:border-[var(--hackhub-ink)]/30 transition-colors bg-white rounded-2xl p-4 shadow-sm flex flex-col justify-between">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Layers className="h-4 w-4 text-[#0284C7]" />
                        <h4 className="text-sm font-bold text-[#0F172A]">
                          Overall Finalist Count
                        </h4>
                      </div>
                      <span className="rounded-full bg-[#E0F2FE] px-2 py-0.5 text-[10px] font-bold text-[#0284C7] border border-[#0284C7]/30">
                        Hackathon Level
                      </span>
                    </div>
                    <p className="text-xs text-[#64748B]">
                      Total number of finalists that advance across all combined pools to the final presentation round.
                    </p>
                  </div>

                  <div className="mt-4 space-y-3">
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setOverallFinalists((prev) => Math.max(1, prev - 1));
                          setLimitsDirty(true);
                        }}
                        disabled={overallFinalists <= 1}
                        className="h-9 w-9 p-0 rounded-lg border-2 border-slate-200"
                      >
                        <Minus className="h-3.5 w-3.5" />
                      </Button>
                      <Input
                        type="number"
                        min="1"
                        max="100"
                        value={overallFinalists}
                        onChange={(e) => {
                          const val = Math.max(1, Math.min(100, parseInt(e.target.value) || 1));
                          setOverallFinalists(val);
                          setLimitsDirty(true);
                        }}
                        className="w-20 text-center font-bold text-sm bg-white border-2 border-[var(--hackhub-ink)]/20 focus:border-[#0284C7] h-9"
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
                        className="h-9 w-9 p-0 rounded-lg border-2 border-slate-200"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </Button>
                      <span className="text-xs font-semibold text-[#64748B] ml-1">
                        total finalists overall
                      </span>
                    </div>

                    <div className="text-[11px] text-[#475569] bg-[#F0F9FF] p-2.5 rounded-xl border border-[#0284C7]/20 leading-relaxed">
                      🏆 <strong>Finalist Selection:</strong> Distinct from the per-judge limit. Top ranked teams across all pools up to this total are selected.
                    </div>
                  </div>
                </div>
              </div>

              {/* Save Limits Action Button */}
              <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2 border-t border-slate-100">
                <div className="text-xs text-[#64748B]">
                  {limitsDirty ? (
                    <span className="text-amber-600 font-semibold flex items-center gap-1">
                      ⚠️ You have unsaved changes for Round {currentRound?.roundNumber}.
                    </span>
                  ) : (
                    <span className="text-slate-500">
                      Configuration is up to date for Round {currentRound?.roundNumber}.
                    </span>
                  )}
                </div>

                <Button
                  onClick={handleSaveLimits}
                  disabled={updateScheduleMut.isPending || !selectedRoundId}
                  loading={updateScheduleMut.isPending}
                  className="bg-[#0284C7] hover:bg-[#0369A1] text-white font-bold gap-2 border-2 border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)] transition-colors px-5"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  {updateScheduleMut.isPending ? "Saving Limits..." : "Save Limits"}
                </Button>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {/* ========================================================= */}
      {/* MODAL: Confirm Remove Judge                               */}
      {/* ========================================================= */}
      <Dialog
        open={!!judgeToRemove}
        onClose={() => setJudgeToRemove(null)}
        title="Remove Judge from Hackathon?"
        description={`Are you sure you want to remove "${judgeToRemove?.name}" (${judgeToRemove?.email}) from this hackathon?`}
      >
        <div className="space-y-4">
          <p className="text-xs text-[#64748B] bg-slate-50 p-3 rounded-xl border border-slate-200">
            This judge will no longer have access to evaluate submissions for this hackathon. Their existing evaluation scores and feedback history will remain intact.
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

      {/* ========================================================= */}
      {/* MODAL: Message All Judges                                 */}
      {/* ========================================================= */}
      <Dialog
        open={messageAllOpen}
        onClose={() => setMessageAllOpen(false)}
        title="Message Assigned Judges"
        description={`Send a direct message to all ${
          judges.filter((j) => j.accountStatus === "active").length
        } active judge(s).`}
      >
        <div className="space-y-4">
          <Badge tone="primary">
            {judges.filter((j) => j.accountStatus === "active").length} active judge(s) will receive this message
          </Badge>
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
