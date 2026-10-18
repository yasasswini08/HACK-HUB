import { useState, useEffect, useMemo } from "react";
import { Link } from "react-router-dom";
import {
  Rocket,
  Save,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  GitBranch,
  Globe,
  FileText,
  Video,
  Presentation,
  ShieldCheck,
  Bot,
  Send,
  Loader2,
  Lock,
  Layers,
  Clock,
  History,
  Sparkles,
  Users,
} from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/Textarea";
import { Label } from "@/components/ui/Label";
import { Dialog } from "@/components/ui/Dialog";
import {
  StudentRoundTabs,
  StudentRoundProgressCard,
  StudentReadinessChecklistCard,
  getRoundStatusInfoHelper,
} from "./StudentRoundTimeline";
import { useSaveDraft, useSubmitProject } from "@/hooks/useSubmissions";
import { useStudentPreCheck } from "@/hooks/useOriginality";
import { useAskAssistant, useInvalidateWorkspace } from "@/hooks/useStudentWorkspace";
import { submissionsApi } from "@/api/submissions";
import { useToast } from "@/hooks/useToast";
import { useReviewRounds } from "@/hooks/useReviewRounds";
import { cn } from "@/lib/utils";
import type { StudentWorkspaceData } from "@/api/studentWorkspace";
import type { PreCheckResult } from "@/api/originality";
import type { SubmissionVersion, ReviewRound } from "@/types";

interface HackathonBaseSectionProps {
  data: StudentWorkspaceData;
}

function useCountdownTimer(targetDeadline: string | Date | null | undefined) {
  const [timeLeft, setTimeLeft] = useState<{
    days: number;
    hours: number;
    minutes: number;
    seconds: number;
    formatted: string;
    isExpired: boolean;
  }>({
    days: 0,
    hours: 0,
    minutes: 0,
    seconds: 0,
    formatted: "Closes at Round End",
    isExpired: false,
  });

  useEffect(() => {
    if (!targetDeadline) {
      setTimeLeft({
        days: 0,
        hours: 0,
        minutes: 0,
        seconds: 0,
        formatted: "Closes at Round End",
        isExpired: false,
      });
      return;
    }

    const calc = () => {
      const now = new Date().getTime();
      const target = new Date(targetDeadline).getTime();
      const diff = target - now;

      if (diff <= 0) {
        setTimeLeft({
          days: 0,
          hours: 0,
          minutes: 0,
          seconds: 0,
          formatted: "Submission Window Closed",
          isExpired: true,
        });
        return;
      }

      const days = Math.floor(diff / (1000 * 60 * 60 * 24));
      const hours = Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
      const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
      const seconds = Math.floor((diff % (1000 * 60)) / 1000);

      const formatted =
        days > 0
          ? `Closes in ${days}d ${hours.toString().padStart(2, "0")}h ${minutes.toString().padStart(2, "0")}m`
          : `Closes in ${hours.toString().padStart(2, "0")}h ${minutes.toString().padStart(2, "0")}m ${seconds.toString().padStart(2, "0")}s`;

      setTimeLeft({ days, hours, minutes, seconds, formatted, isExpired: false });
    };

    calc();
    const interval = setInterval(calc, 1000);
    return () => clearInterval(interval);
  }, [targetDeadline]);

  return timeLeft;
}

export function HackathonBaseSection({ data }: HackathonBaseSectionProps) {
  const hackathon = data?.hackathon || ({} as any);
  const team = data?.team || null;
  const submission = data?.submission || null;
  const { toast } = useToast();
  const invalidateWorkspace = useInvalidateWorkspace();

  const hackathonId = hackathon?._id || "";
  const saveDraftMut = useSaveDraft(hackathonId);
  const submitMut = useSubmitProject(hackathonId);
  const preCheckMut = useStudentPreCheck(hackathonId);
  const askAssistantMut = useAskAssistant(hackathonId);
  const {
    data: fetchedRoundsData,
    isLoading: roundsLoading,
    isError: roundsError,
    error: roundsErr,
    refetch: refetchRounds,
  } = useReviewRounds(hackathonId);

  const reviewRounds: ReviewRound[] = useMemo(() => {
    if (data?.reviewRounds && data.reviewRounds.length > 0) {
      return data.reviewRounds as any[];
    }
    if (fetchedRoundsData) {
      if (Array.isArray(fetchedRoundsData)) return fetchedRoundsData;
      if (Array.isArray((fetchedRoundsData as any).reviewRounds)) return (fetchedRoundsData as any).reviewRounds;
      if (Array.isArray((fetchedRoundsData as any).rounds)) return (fetchedRoundsData as any).rounds;
      if (Array.isArray((fetchedRoundsData as any).data)) return (fetchedRoundsData as any).data;
    }
    return [];
  }, [data?.reviewRounds, fetchedRoundsData]);

  const currentQualifiedRound = team?.currentQualifiedRound || 1;
  const [selectedRoundNumber, setSelectedRoundNumber] = useState<number>(() => {
    return submission?.roundNumber || currentQualifiedRound;
  });

  // Ensure selectedRoundNumber stays synced with accessible/active rounds
  useEffect(() => {
    if (reviewRounds.length > 0) {
      const exists = reviewRounds.some((r) => r.roundNumber === selectedRoundNumber);
      if (!exists) {
        const active = reviewRounds.find((r) => r.status === "active");
        setSelectedRoundNumber(active ? active.roundNumber : reviewRounds[0].roundNumber);
      }
    }
  }, [reviewRounds, selectedRoundNumber]);

  const selectedRound =
    reviewRounds.find((r) => r.roundNumber === selectedRoundNumber) || reviewRounds[0] || null;

  const roundInfo = selectedRound
    ? getRoundStatusInfoHelper(selectedRound, reviewRounds, team as any, submission as any)
    : { isLocked: false, lockReason: "", isQualified: true, roundSub: null, currentStanding: null };

  const isTeamEliminated = team?.status === "eliminated";
  const isSelectedRoundSubmissionsOpen = selectedRound?.submissionStatus === "open";
  const isSelectedRoundActive = selectedRound?.status === "active";
  const isLocked =
    roundInfo.isLocked || !isSelectedRoundSubmissionsOpen || !isSelectedRoundActive;

  // Countdown timer derived from persisted deadline or end date
  const roundDeadline = selectedRound?.deadline || selectedRound?.endAt || hackathon?.submissionDeadline;
  const countdown = useCountdownTimer(roundDeadline);

  // Form state for project info
  const [form, setForm] = useState({
    title: "",
    description: "",
    githubLink: "",
    demoLink: "",
    presentationLink: "",
    videoLink: "",
    techStack: "",
  });

  // Sync form from round-specific submission or top-level submission
  useEffect(() => {
    const roundSub =
      submission?.roundSubmissions?.find((rs) => rs.roundNumber === selectedRoundNumber) ||
      (submission?.roundNumber === selectedRoundNumber ? submission : null);

    if (roundSub) {
      setForm({
        title:
          (roundSub as any).title ||
          (roundSub as any).projectTitle ||
          submission?.projectTitle ||
          (submission as any)?.title ||
          "",
        description: roundSub.description || submission?.description || "",
        githubLink: roundSub.githubLink || submission?.githubLink || "",
        demoLink: roundSub.demoLink || submission?.demoLink || "",
        presentationLink: roundSub.presentationLink || submission?.presentationLink || "",
        videoLink: roundSub.videoLink || submission?.videoLink || "",
        techStack: (submission?.techStack || []).join(", "),
      });
    } else if (submission) {
      setForm({
        title: submission.projectTitle || (submission as any).title || "",
        description: submission.description || "",
        githubLink: submission.githubLink || "",
        demoLink: submission.demoLink || "",
        presentationLink: submission.presentationLink || "",
        videoLink: submission.videoLink || "",
        techStack: (submission.techStack || []).join(", "),
      });
    }
  }, [submission, selectedRoundNumber]);

  const [confirmSubmitOpen, setConfirmSubmitOpen] = useState(false);
  const [historyModalOpen, setHistoryModalOpen] = useState(false);
  const [submissionHistory, setSubmissionHistory] = useState<SubmissionVersion[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  const handleOpenHistory = async () => {
    if (!hackathonId || !team?._id) return;
    setHistoryLoading(true);
    setHistoryModalOpen(true);
    try {
      const res = await submissionsApi.getHistory(hackathonId, team._id);
      if (res.success) {
        setSubmissionHistory(res.history || []);
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to load submission history", "error");
    } finally {
      setHistoryLoading(false);
    }
  };

  const handleSaveDraft = async () => {
    if (isLocked) {
      toast(roundInfo.lockReason || "Submissions for this round are locked.", "error");
      return;
    }
    try {
      await saveDraftMut.mutateAsync({
        title: form.title,
        description: form.description,
        githubLink: form.githubLink,
        demoLink: form.demoLink,
        presentationLink: form.presentationLink,
        videoLink: form.videoLink,
        roundNumber: selectedRoundNumber,
        roundId: selectedRound?._id,
      });

      invalidateWorkspace(hackathon._id);
      toast(`Draft saved successfully for Round ${selectedRoundNumber}.`, "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to save draft", "error");
    }
  };

  const handleSubmitFinal = async () => {
    if (isLocked) {
      toast(roundInfo.lockReason || "Submissions for this round are locked.", "error");
      return;
    }
    try {
      await saveDraftMut.mutateAsync({
        title: form.title,
        description: form.description,
        githubLink: form.githubLink,
        demoLink: form.demoLink,
        presentationLink: form.presentationLink,
        videoLink: form.videoLink,
        roundNumber: selectedRoundNumber,
        roundId: selectedRound?._id,
      });
      await submitMut.mutateAsync({
        roundNumber: selectedRoundNumber,
        roundId: selectedRound?._id,
      });
      invalidateWorkspace(hackathon._id);
      toast(`Project submitted successfully for Round ${selectedRoundNumber}!`, "success");
      setConfirmSubmitOpen(false);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Submission failed", "error");
    }
  };

  return (
    <div className="space-y-6">
      {/* 1. Project Command Center Header Card */}
      <div className="rounded-2xl border-2.5 border-[var(--hackhub-ink)] bg-white p-5 sm:p-6 shadow-[3px_3px_0_var(--hackhub-ink)]">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-bold text-white bg-[#FF6534]">
              Project Command Center
            </span>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-[var(--hackhub-ink)] font-[var(--font-display)] mt-2">
              Hackathon Base
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 mt-0.5 font-medium">
              Manage your project deliverables and round progress.
            </p>
          </div>
          <div className="flex items-center gap-2.5">
            <Link to={`/student/hackathons/${hackathonId}/problem`}>
              <Button
                variant="outline"
                className="border-2 border-[var(--hackhub-ink)] bg-white text-[var(--hackhub-ink)] hover:bg-slate-50 rounded-full font-bold text-xs px-4 py-2 shadow-[2px_2px_0_var(--hackhub-ink)] flex items-center gap-2"
              >
                <FileText className="h-4 w-4 text-[var(--hackhub-ink)]" />
                View Problem Statement
              </Button>
            </Link>
            {submission && (
              <Button
                variant="outline"
                size="sm"
                onClick={handleOpenHistory}
                className="border-2 border-[var(--hackhub-ink)] bg-white text-slate-700 hover:bg-slate-50 rounded-full text-xs font-bold px-3 py-1.5 shadow-[1px_1px_0_var(--hackhub-ink)] flex items-center gap-1.5"
              >
                <History className="h-3.5 w-3.5" />
                Audit v{submission.version || 1}
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* 2. Dynamic Round Tabs (Horizontal) */}
      {roundsError && reviewRounds.length === 0 && (
        <div className="p-4 rounded-2xl border-2 border-rose-500 bg-rose-50 text-rose-900 text-xs font-semibold flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 text-rose-600 shrink-0" />
            <span>Failed to load hackathon rounds: {roundsErr instanceof Error ? roundsErr.message : "Network error"}</span>
          </div>
          <Button size="sm" variant="outline" onClick={() => refetchRounds()} className="text-xs bg-white">Retry</Button>
        </div>
      )}

      <StudentRoundTabs
        rounds={reviewRounds}
        team={team as any}
        submission={submission as any}
        selectedRoundNumber={selectedRoundNumber}
        onSelectRound={(num) => setSelectedRoundNumber(num)}
        onLockedClick={(reason) => toast(reason, "info")}
        isLoading={roundsLoading && reviewRounds.length === 0}
      />

      {/* 3. Status Pill Row */}
      {selectedRound && (
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-[#D1FADF] text-[#027A48] border border-emerald-300">
            <span className="h-2 w-2 rounded-full bg-[#12B76A]" />
            Round {selectedRound.roundNumber}{" "}
            {selectedRound.status === "active"
              ? "Active"
              : selectedRound.status === "completed"
              ? "Completed"
              : "Upcoming"}
          </div>

          <div
            className={cn(
              "inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider border",
              (selectedRound.roundMode || "online") === "online"
                ? "bg-[#D1FADF] text-[#027A48] border-emerald-300"
                : "bg-[#D1E9FF] text-[#175CD3] border-blue-300"
            )}
          >
            {(selectedRound.roundMode || (hackathon?.deliveryMode === "offline" ? "offline" : "online"))} Round
          </div>

          <div
            className={cn(
              "inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold border",
              selectedRound.submissionStatus === "open"
                ? "bg-[#D1E9FF] text-[#175CD3] border-blue-300"
                : "bg-slate-100 text-slate-600 border-slate-300"
            )}
          >
            <span
              className={cn(
                "h-2 w-2 rounded-full",
                selectedRound.submissionStatus === "open" ? "bg-[#2E90FA]" : "bg-slate-400"
              )}
            />
            Submission {selectedRound.submissionStatus === "open" ? "Open" : "Closed"}
          </div>

          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-[#FEF0C7] text-[#B54708] border border-amber-300">
            <Clock className="h-3.5 w-3.5 text-[#B54708]" />
            {countdown.formatted}
          </div>
        </div>
      )}

      {/* Offline Event Participation Banner */}
      {selectedRound && selectedRound.roundMode === "offline" && (
        <div className="rounded-xl border-2 border-blue-300 bg-blue-50/70 p-4 text-xs font-medium text-blue-900 flex items-start gap-3 shadow-[1px_1px_0_#93C5FD]">
          <Users className="h-5 w-5 text-blue-700 shrink-0 mt-0.5" />
          <div>
            <p className="font-bold text-sm">Offline Round — In-Person Participation</p>
            <p className="mt-0.5 text-blue-800">
              {hackathon?.venue ? `Venue: ${hackathon.venue}. ` : ""}
              {hackathon?.physicalEventDetails?.address ? `${hackathon.physicalEventDetails.address}, ` : ""}
              {hackathon?.physicalEventDetails?.city ? `${hackathon.physicalEventDetails.city}. ` : ""}
              {hackathon?.physicalEventDetails?.instructions ||
                "Participate at the physical venue. Human judges will inspect deliverables on-site and enter evaluation scores into HackHub."}
            </p>
          </div>
        </div>
      )}

      {/* Lock banner if round is not accessible */}
      {roundInfo.isLocked && (
        <div className="rounded-xl border-2 border-amber-300 bg-amber-50 p-4 text-xs font-medium text-amber-900 flex items-start gap-3 shadow-[2px_2px_0_#FCD34D]">
          <Lock className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
          <div>
            <p className="font-bold text-sm">Round {selectedRoundNumber} is Currently Locked</p>
            <p className="mt-0.5 text-amber-800">{roundInfo.lockReason}</p>
          </div>
        </div>
      )}

      {/* 4. Main 2-Column Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Project Information Form (~60%) */}
        <div className="lg:col-span-7 space-y-6">
          <div className="rounded-2xl border-2.5 border-[var(--hackhub-ink)] bg-white p-5 sm:p-6 shadow-[3px_3px_0_var(--hackhub-ink)]">
            <div className="flex items-center justify-between mb-5">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-orange-100 text-[#FF6534]">
                  <Layers className="h-4 w-4" />
                </div>
                <h3 className="font-extrabold text-base text-[var(--hackhub-ink)] font-[var(--font-display)]">
                  Project Information
                </h3>
              </div>
              {submission?.updatedAt && (
                <span className="text-[11px] text-slate-500 font-medium">
                  Last saved:{" "}
                  {new Date(submission.updatedAt).toLocaleTimeString([], {
                    hour: "numeric",
                    minute: "2-digit",
                  })}
                </span>
              )}
            </div>

            <div className="space-y-4">
              <div>
                <Label
                  htmlFor="title"
                  className="font-bold text-[11px] uppercase tracking-wider text-[var(--hackhub-ink)]"
                >
                  Project Title *
                </Label>
                <Input
                  id="title"
                  placeholder="e.g. AI-Powered Autonomous Fleet Coordinator"
                  value={form.title}
                  disabled={isLocked}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                  className="mt-1 border-2 border-[var(--hackhub-ink)]/20 rounded-xl text-xs sm:text-sm font-medium"
                />
              </div>

              <div>
                <Label
                  htmlFor="description"
                  className="font-bold text-[11px] uppercase tracking-wider text-[var(--hackhub-ink)]"
                >
                  Project Description & Architecture *
                </Label>
                <Textarea
                  id="description"
                  rows={4}
                  placeholder="Describe your solution architecture, core innovations, problem addressed, and key features..."
                  value={form.description}
                  disabled={isLocked}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  className="mt-1 border-2 border-[var(--hackhub-ink)]/20 rounded-xl text-xs sm:text-sm font-medium"
                />
              </div>

              <div>
                <Label
                  htmlFor="techStack"
                  className="font-bold text-[11px] uppercase tracking-wider text-[var(--hackhub-ink)]"
                >
                  Tech Stack (comma-separated)
                </Label>
                <Input
                  id="techStack"
                  placeholder="React, TypeScript, Python, FastAPI, MongoDB, PyTorch"
                  value={form.techStack}
                  disabled={isLocked}
                  onChange={(e) => setForm({ ...form, techStack: e.target.value })}
                  className="mt-1 border-2 border-[var(--hackhub-ink)]/20 rounded-xl text-xs sm:text-sm font-medium"
                />
              </div>

              {/* 2-Column Links Row */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-1">
                <div>
                  <Label
                    htmlFor="githubLink"
                    className="font-bold text-[11px] uppercase tracking-wider text-[var(--hackhub-ink)] flex items-center gap-1.5"
                  >
                    <GitBranch className="h-3.5 w-3.5 text-slate-700" /> GitHub Repository URL
                  </Label>
                  <Input
                    id="githubLink"
                    placeholder="https://github.com/your-repo"
                    value={form.githubLink}
                    disabled={isLocked}
                    onChange={(e) => setForm({ ...form, githubLink: e.target.value })}
                    className="mt-1 border-2 border-[var(--hackhub-ink)]/20 rounded-xl text-xs font-mono"
                  />
                </div>

                <div>
                  <Label
                    htmlFor="demoLink"
                    className="font-bold text-[11px] uppercase tracking-wider text-[var(--hackhub-ink)] flex items-center gap-1.5"
                  >
                    <Globe className="h-3.5 w-3.5 text-slate-700" /> Live Demo URL
                  </Label>
                  <Input
                    id="demoLink"
                    placeholder="https://your-demo.vercel.app"
                    value={form.demoLink}
                    disabled={isLocked}
                    onChange={(e) => setForm({ ...form, demoLink: e.target.value })}
                    className="mt-1 border-2 border-[var(--hackhub-ink)]/20 rounded-xl text-xs font-mono"
                  />
                </div>
              </div>

              {/* Optional Slide / Video links based on round requirements */}
              {(selectedRound?.submissionType === "presentation" ||
                selectedRound?.submissionRequirements?.presentation) && (
                <div>
                  <Label
                    htmlFor="presentationLink"
                    className="font-bold text-[11px] uppercase tracking-wider text-[var(--hackhub-ink)] flex items-center gap-1.5"
                  >
                    <Presentation className="h-3.5 w-3.5 text-slate-700" /> Slide Deck / Document URL
                  </Label>
                  <Input
                    id="presentationLink"
                    placeholder="https://docs.google.com/presentation/d/..."
                    value={form.presentationLink}
                    disabled={isLocked}
                    onChange={(e) => setForm({ ...form, presentationLink: e.target.value })}
                    className="mt-1 border-2 border-[var(--hackhub-ink)]/20 rounded-xl text-xs font-mono"
                  />
                </div>
              )}

              {(selectedRound?.submissionType === "demo" ||
                selectedRound?.submissionType === "video" ||
                selectedRound?.submissionRequirements?.video) && (
                <div>
                  <Label
                    htmlFor="videoLink"
                    className="font-bold text-[11px] uppercase tracking-wider text-[var(--hackhub-ink)] flex items-center gap-1.5"
                  >
                    <Video className="h-3.5 w-3.5 text-slate-700" /> Screen Recording / Demo Video URL
                  </Label>
                  <Input
                    id="videoLink"
                    placeholder="https://youtube.com/watch?v=... or loom.com"
                    value={form.videoLink}
                    disabled={isLocked}
                    onChange={(e) => setForm({ ...form, videoLink: e.target.value })}
                    className="mt-1 border-2 border-[var(--hackhub-ink)]/20 rounded-xl text-xs font-mono"
                  />
                </div>
              )}

              {/* Action Buttons Row */}
              <div className="flex flex-wrap items-center gap-3 pt-3">
                <Button
                  type="button"
                  onClick={handleSaveDraft}
                  disabled={isLocked || saveDraftMut.isPending}
                  className="bg-[#FF6534] hover:bg-[#E55729] text-white border-2 border-[var(--hackhub-ink)] rounded-full font-bold text-xs sm:text-sm px-6 py-2.5 shadow-[2px_2px_0_var(--hackhub-ink)] flex items-center gap-2"
                >
                  {saveDraftMut.isPending ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Save className="h-4 w-4" />
                  )}
                  Save Draft
                </Button>

                <Button
                  type="button"
                  onClick={() => setConfirmSubmitOpen(true)}
                  disabled={isLocked || submitMut.isPending}
                  className="bg-white hover:bg-slate-50 text-[var(--hackhub-ink)] border-2 border-[var(--hackhub-ink)] rounded-full font-bold text-xs sm:text-sm px-6 py-2.5 shadow-[2px_2px_0_var(--hackhub-ink)] flex items-center gap-2"
                >
                  {submitMut.isPending ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Send className="h-4 w-4" />
                  )}
                  Submit Round {selectedRoundNumber}
                </Button>
              </div>
            </div>
          </div>
        </div>

        {/* Right Column: Round Progress & Readiness Checklist (~40%) */}
        <div className="lg:col-span-5 space-y-6">
          <StudentRoundProgressCard
            rounds={reviewRounds}
            team={team as any}
            submission={submission as any}
            selectedRoundNumber={selectedRoundNumber}
            isLoading={roundsLoading && reviewRounds.length === 0}
          />

          <StudentReadinessChecklistCard
            team={team as any}
            submission={submission as any}
            form={form}
          />
        </div>
      </div>

      {/* Confirmation Submit Dialog */}
      <Dialog
        open={confirmSubmitOpen}
        onClose={() => setConfirmSubmitOpen(false)}
        title={`Confirm Final Submission for Round ${selectedRoundNumber}`}
        description={`Are you sure you want to lock in your submission for "${selectedRound?.title}"? Once submitted, your artifacts will be officially frozen for evaluation.`}
      >
        <div className="space-y-4 pt-2">
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900">
            <p className="font-bold flex items-center gap-1.5 mb-1">
              <AlertTriangle className="h-4 w-4 text-amber-600" />
              Final Submission Notice
            </p>
            Your current entries (Title: "{form.title || "Untitled"}", Repo: {form.githubLink || "None"}) will be archived and presented to the assigned {selectedRound?.evaluatorType === "ai" ? "AI Evaluation Engine" : "Judge Panel"}.
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setConfirmSubmitOpen(false)}>
              Back to Editing
            </Button>
            <Button
              className="bg-[#FF6534] hover:bg-[#E55729] text-white font-bold"
              disabled={submitMut.isPending}
              onClick={handleSubmitFinal}
            >
              {submitMut.isPending ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin mr-1.5" /> Submitting...
                </>
              ) : (
                <>
                  <Send className="h-4 w-4 mr-1.5" /> Confirm & Lock Submission
                </>
              )}
            </Button>
          </div>
        </div>
      </Dialog>

      {/* Version Audit Modal */}
      <Dialog
        open={historyModalOpen}
        onClose={() => setHistoryModalOpen(false)}
        title="Submission Version Audit Trail"
        description="Every draft and submission is permanently archived with an immutable version number."
      >
        <div className="space-y-3 max-h-96 overflow-y-auto pt-2">
          {historyLoading && (
            <div className="flex justify-center p-6">
              <Loader2 className="h-6 w-6 animate-spin text-slate-500" />
            </div>
          )}
          {!historyLoading && submissionHistory.length === 0 && (
            <p className="text-xs text-slate-500 text-center py-4">No previous versions archived yet.</p>
          )}
          {!historyLoading &&
            submissionHistory.map((item) => (
              <div
                key={item._id}
                className="p-3 rounded-xl border border-[var(--hackhub-ink)]/15 bg-slate-50 text-xs space-y-1"
              >
                <div className="flex justify-between items-center font-bold">
                  <span className="text-[#FF6534]">Version v{item.version}</span>
                  <span className="text-slate-500 font-mono text-[10px]">
                    {new Date((item as any).submittedAt || (item as any).createdAt || Date.now()).toLocaleString()}
                  </span>
                </div>
                <p className="text-slate-700 font-semibold">{(item as any).projectTitle || (item as any).title || "Untitled"}</p>
                {item.githubLink && (
                  <p className="text-slate-500 font-mono text-[11px] truncate">{item.githubLink}</p>
                )}
              </div>
            ))}
        </div>
      </Dialog>
    </div>
  );
}
