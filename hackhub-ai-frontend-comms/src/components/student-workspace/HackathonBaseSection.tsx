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
  ShieldAlert,
  Bot,
  Send,
  Loader2,
  Lock,
  Crown,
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
import { useAuth } from "@/hooks/useAuth";
import { submissionsApi } from "@/api/submissions";
import { useToast } from "@/hooks/useToast";
import { useReviewRounds } from "@/hooks/useReviewRounds";
import { cn, formatDateTimeWithTz } from "@/lib/utils";
import type { StudentWorkspaceData } from "@/api/studentWorkspace";
import type { PreCheckResult } from "@/api/originality";
import type { SubmissionVersion, ReviewRound } from "@/types";

interface HackathonBaseSectionProps {
  data: StudentWorkspaceData;
}

function useCountdownTimer(
  targetDeadline: string | Date | null | undefined,
  roundStatus?: string,
  submissionStatus?: string,
  startAt?: string | Date | null
) {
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
    if (roundStatus === "completed") {
      setTimeLeft({
        days: 0,
        hours: 0,
        minutes: 0,
        seconds: 0,
        formatted: "Round Completed",
        isExpired: true,
      });
      return;
    }

    const calc = () => {
      const now = new Date().getTime();

      // Check if startAt is in the future (scheduled state)
      if (startAt) {
        const startTime = new Date(startAt).getTime();
        if (now < startTime) {
          const startDiff = startTime - now;
          const startHours = Math.floor(startDiff / (1000 * 60 * 60));
          const startMins = Math.floor((startDiff % (1000 * 60 * 60)) / (1000 * 60));
          const startSecs = Math.floor((startDiff % (1000 * 60)) / 1000);
          setTimeLeft({
            days: Math.floor(startDiff / (1000 * 60 * 60 * 24)),
            hours: startHours,
            minutes: startMins,
            seconds: startSecs,
            formatted: `Window opens in ${startHours > 0 ? `${startHours}h ` : ""}${startMins}m ${startSecs}s`,
            isExpired: false,
          });
          return;
        }
      }

      if (submissionStatus === "closed") {
        setTimeLeft({
          days: 0,
          hours: 0,
          minutes: 0,
          seconds: 0,
          formatted: "Submissions Closed",
          isExpired: true,
        });
        return;
      }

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
  }, [targetDeadline, roundStatus, submissionStatus, startAt]);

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
    let rounds: any[] = [];
    if (fetchedRoundsData) {
      if (Array.isArray(fetchedRoundsData)) rounds = fetchedRoundsData;
      else if (Array.isArray((fetchedRoundsData as any).reviewRounds)) rounds = (fetchedRoundsData as any).reviewRounds;
      else if (Array.isArray((fetchedRoundsData as any).rounds)) rounds = (fetchedRoundsData as any).rounds;
      else if (Array.isArray((fetchedRoundsData as any).data)) rounds = (fetchedRoundsData as any).data;
    }
    if (rounds.length > 0) {
      return rounds;
    }
    if (data?.reviewRounds && data.reviewRounds.length > 0) {
      return data.reviewRounds as any[];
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
  const now = Date.now();
  const roundStartMs = selectedRound?.startAt ? new Date(selectedRound.startAt).getTime() : null;
  const roundDeadline = selectedRound?.deadline || selectedRound?.endAt || hackathon?.submissionDeadline;
  const roundDeadlineMs = roundDeadline ? new Date(roundDeadline).getTime() : null;

  const isWindowNotOpenYet = Boolean(roundStartMs !== null && now < roundStartMs);
  const isWindowExpired = Boolean(roundDeadlineMs !== null && now > roundDeadlineMs);

  const isSelectedRoundActive = selectedRound?.status === "active";
  const isSelectedRoundSubmissionsOpen =
    selectedRound?.submissionStatus === "open" &&
    isSelectedRoundActive &&
    !isWindowNotOpenYet &&
    !isWindowExpired;

  let windowLockReason = "";
  if (isWindowNotOpenYet && selectedRound?.startAt) {
    const roundTz = selectedRound.timezone || (hackathon as any)?.timezone;
    const formattedDate = formatDateTimeWithTz(selectedRound.startAt, roundTz, true);
    windowLockReason = `Submissions for Round ${selectedRound.roundNumber} ("${selectedRound.title}") have not opened yet. Window opens on ${formattedDate}.`;
  } else if (isWindowExpired && roundDeadline) {
    const roundTz = selectedRound.timezone || (hackathon as any)?.timezone;
    const formattedDate = formatDateTimeWithTz(roundDeadline, roundTz, true);
    windowLockReason = `Submissions for Round ${selectedRound.roundNumber} ("${selectedRound.title}") closed on ${formattedDate}. The deadline has passed.`;
  } else if (selectedRound?.submissionStatus === "closed") {
    windowLockReason = `Submissions for Round ${selectedRound.roundNumber} are currently closed.`;
  } else if (!isSelectedRoundActive) {
    windowLockReason = `Round ${selectedRound?.roundNumber || selectedRoundNumber} is not active.`;
  }

  const isLocked = roundInfo.isLocked || !isSelectedRoundSubmissionsOpen;
  const effectiveLockReason = isSelectedRoundSubmissionsOpen
    ? ""
    : roundInfo.isLocked
    ? roundInfo.lockReason
    : windowLockReason || roundInfo.lockReason;

  // Authoritative Team Leader identification
  const { user } = useAuth();
  const leaderId = team?.leader?._id || (typeof team?.leader === "string" ? team.leader : null);
  const isLeader =
    data?.isLeader !== undefined
      ? Boolean(data.isLeader)
      : team?.isLeader !== undefined
      ? Boolean(team.isLeader)
      : Boolean(leaderId && user?._id && leaderId.toString() === user._id.toString());
  const leaderName = team?.leader?.name || "Team Leader";
  const isInputDisabled = isLocked || !isLeader;

  // Countdown timer derived from persisted deadline or end date
  const countdown = useCountdownTimer(
    roundDeadline,
    selectedRound?.status,
    selectedRound?.submissionStatus,
    selectedRound?.startAt
  );

  // Form state for project info (round-aware)
  const [form, setForm] = useState({
    title: "",
    description: "",
    githubLink: "",
    demoLink: "",
    presentationLink: "",
    videoLink: "",
    techStack: "",
    problemStatementText: "",
    proposedSolution: "",
    coreInnovation: "",
    pitchDeckUrl: "",
    ideaDocumentUrl: "",
    architectureDocumentUrl: "",
    implementationApproach: "",
  });

  // Sync form from round-specific submission or top-level submission
  useEffect(() => {
    const roundSub =
      submission?.roundSubmissions?.find((rs) => rs.roundNumber === selectedRoundNumber) ||
      (submission?.roundNumber === selectedRoundNumber ? submission : null);

    const assignedProblemFallback =
      team?.assignedProblem && typeof team.assignedProblem === "object"
        ? `${(team.assignedProblem as any).title || ""}${(team.assignedProblem as any).description ? ": " + (team.assignedProblem as any).description : ""}`
        : data.problem
        ? `${data.problem.title || ""}${data.problem.description ? ": " + data.problem.description : ""}`
        : "";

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
        presentationLink: roundSub.presentationLink || (roundSub as any).pitchDeckUrl || submission?.presentationLink || "",
        videoLink: roundSub.videoLink || submission?.videoLink || "",
        techStack: (roundSub as any).techStack
          ? Array.isArray((roundSub as any).techStack)
            ? (roundSub as any).techStack.join(", ")
            : (roundSub as any).techStack
          : (submission?.techStack || []).join(", "),
        problemStatementText:
          (roundSub as any).problemStatementText ||
          (submission as any)?.problemStatementText ||
          assignedProblemFallback ||
          "",
        proposedSolution: (roundSub as any).proposedSolution || (submission as any)?.proposedSolution || "",
        coreInnovation: (roundSub as any).coreInnovation || (submission as any)?.coreInnovation || "",
        pitchDeckUrl:
          (roundSub as any).pitchDeckUrl ||
          roundSub.presentationLink ||
          (submission as any)?.pitchDeckUrl ||
          submission?.presentationLink ||
          "",
        ideaDocumentUrl: (roundSub as any).ideaDocumentUrl || (submission as any)?.ideaDocumentUrl || "",
        architectureDocumentUrl:
          (roundSub as any).architectureDocumentUrl || (submission as any)?.architectureDocumentUrl || "",
        implementationApproach:
          (roundSub as any).implementationApproach || (submission as any)?.implementationApproach || "",
      });
    } else if (submission) {
      setForm({
        title: submission.projectTitle || (submission as any).title || "",
        description: submission.description || "",
        githubLink: submission.githubLink || "",
        demoLink: submission.demoLink || "",
        presentationLink: submission.presentationLink || (submission as any)?.pitchDeckUrl || "",
        videoLink: submission.videoLink || "",
        techStack: (submission.techStack || []).join(", "),
        problemStatementText: (submission as any)?.problemStatementText || assignedProblemFallback || "",
        proposedSolution: (submission as any)?.proposedSolution || "",
        coreInnovation: (submission as any)?.coreInnovation || "",
        pitchDeckUrl: (submission as any)?.pitchDeckUrl || submission.presentationLink || "",
        ideaDocumentUrl: (submission as any)?.ideaDocumentUrl || "",
        architectureDocumentUrl: (submission as any)?.architectureDocumentUrl || "",
        implementationApproach: (submission as any)?.implementationApproach || "",
      });
    } else {
      setForm({
        title: "",
        description: "",
        githubLink: "",
        demoLink: "",
        presentationLink: "",
        videoLink: "",
        techStack: "",
        problemStatementText: assignedProblemFallback || "",
        proposedSolution: "",
        coreInnovation: "",
        pitchDeckUrl: "",
        ideaDocumentUrl: "",
        architectureDocumentUrl: "",
        implementationApproach: "",
      });
    }
  }, [submission, selectedRoundNumber, team?.assignedProblem, data.problem]);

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
    if (!isLeader) {
      toast(`Only your Team Leader (${leaderName}) can edit or save draft deliverables for this round.`, "error");
      return;
    }
    if (isLocked) {
      toast(effectiveLockReason || "Submissions for this round are locked.", "error");
      return;
    }
    try {
      await saveDraftMut.mutateAsync({
        title: form.title,
        description: form.description,
        githubLink: form.githubLink,
        demoLink: form.demoLink,
        presentationLink: form.presentationLink || form.pitchDeckUrl,
        videoLink: form.videoLink,
        problemStatementText: form.problemStatementText,
        proposedSolution: form.proposedSolution,
        coreInnovation: form.coreInnovation,
        pitchDeckUrl: form.pitchDeckUrl || form.presentationLink,
        ideaDocumentUrl: form.ideaDocumentUrl,
        architectureDocumentUrl: form.architectureDocumentUrl,
        implementationApproach: form.implementationApproach,
        techStack: form.techStack,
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
    if (!isLeader) {
      toast(`Only your Team Leader (${leaderName}) can submit deliverables for this round.`, "error");
      return;
    }
    if (isLocked) {
      toast(effectiveLockReason || "Submissions for this round are locked.", "error");
      return;
    }

    // Client-side validations
    if (!form.title.trim()) {
      toast("Please enter a Project Title before submitting.", "error");
      return;
    }

    if (selectedRoundNumber === 1) {
      const hasProblem = !!form.problemStatementText.trim() || !!form.description.trim();
      const hasSolution = !!form.proposedSolution.trim() || !!form.description.trim();
      const hasInnovation = !!form.coreInnovation.trim() || !!form.description.trim();

      if (!hasProblem) {
        toast("Please describe the problem being solved in Section A.", "error");
        return;
      }
      if (!hasSolution) {
        toast("Please provide your proposed solution / idea summary in Section A.", "error");
        return;
      }
      if (!hasInnovation) {
        toast("Please outline your core innovation and expected impact in Section A.", "error");
        return;
      }
    } else {
      if (!form.description.trim()) {
        toast("Project description is required before submitting.", "error");
        return;
      }
    }

    try {
      await saveDraftMut.mutateAsync({
        title: form.title,
        description: form.description,
        githubLink: form.githubLink,
        demoLink: form.demoLink,
        presentationLink: form.presentationLink || form.pitchDeckUrl,
        videoLink: form.videoLink,
        problemStatementText: form.problemStatementText,
        proposedSolution: form.proposedSolution,
        coreInnovation: form.coreInnovation,
        pitchDeckUrl: form.pitchDeckUrl || form.presentationLink,
        ideaDocumentUrl: form.ideaDocumentUrl,
        architectureDocumentUrl: form.architectureDocumentUrl,
        implementationApproach: form.implementationApproach,
        techStack: form.techStack,
        roundNumber: selectedRoundNumber,
        roundId: selectedRound?._id,
      });

      await submitMut.mutateAsync({
        roundNumber: selectedRoundNumber,
        roundId: selectedRound?._id,
      });

      invalidateWorkspace(hackathon._id);
      toast(
        selectedRoundNumber === 1
          ? "Idea submitted successfully for Round 1! Good luck with evaluation."
          : `Project submitted successfully for Round ${selectedRoundNumber}!`,
        "success"
      );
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
              isSelectedRoundSubmissionsOpen
                ? "bg-[#D1E9FF] text-[#175CD3] border-blue-300"
                : isWindowNotOpenYet
                ? "bg-amber-100 text-amber-800 border-amber-300"
                : "bg-slate-100 text-slate-600 border-slate-300"
            )}
          >
            <span
              className={cn(
                "h-2 w-2 rounded-full",
                isSelectedRoundSubmissionsOpen
                  ? "bg-[#2E90FA]"
                  : isWindowNotOpenYet
                  ? "bg-amber-500"
                  : "bg-slate-400"
              )}
            />
            Submission {isSelectedRoundSubmissionsOpen ? "Open" : isWindowNotOpenYet ? "Scheduled" : "Closed"}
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

      {/* Lock banner if round is not accessible or window not open / expired */}
      {isLocked && (
        <div className="rounded-xl border-2 border-amber-300 bg-amber-50 p-4 text-xs font-medium text-amber-900 flex items-start gap-3 shadow-[2px_2px_0_#FCD34D]">
          <Lock className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
          <div>
            <p className="font-bold text-sm">
              {isWindowNotOpenYet
                ? `Round ${selectedRoundNumber} Submissions Not Open Yet`
                : isWindowExpired
                ? `Round ${selectedRoundNumber} Submissions Closed`
                : !isSelectedRoundActive
                ? `Round ${selectedRoundNumber} Upcoming`
                : roundInfo.isLocked
                ? `Round ${selectedRoundNumber} is Currently Locked`
                : `Round ${selectedRoundNumber} Submissions Closed`}
            </p>
            <p className="mt-0.5 text-amber-800">{effectiveLockReason}</p>
          </div>
        </div>
      )}

      {/* Read-Only State for Non-Leader Team Members */}
      {!isLeader && (
        <div className="rounded-xl border-2 border-amber-300 bg-amber-50 p-4 text-xs font-medium text-amber-900 flex items-start gap-3 shadow-[2px_2px_0_#FCD34D]">
          <ShieldAlert className="h-5 w-5 text-amber-700 shrink-0 mt-0.5" />
          <div className="flex-1">
            <div className="flex items-center gap-2">
              <span className="font-extrabold text-sm">Read-Only View · Team Member</span>
              <Badge tone="warning" className="text-[10px]">Non-Leader</Badge>
            </div>
            <p className="mt-1 text-amber-800 leading-relaxed">
              Only your Team Leader (<span className="font-bold text-amber-950">{leaderName}</span>) can create, edit, or submit deliverables for this round. You have live read access to review draft status, deliverables, timestamps, and evaluation feedback.
            </p>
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
                <div>
                  <h3 className="font-extrabold text-base text-[var(--hackhub-ink)] font-[var(--font-display)]">
                    {selectedRoundNumber === 1 ? "Round 1 — Idea Submission" : `Round ${selectedRoundNumber} — Deliverables`}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    {selectedRoundNumber === 1
                      ? "Propose your idea, problem formulation, and solution innovation. Source code is not required."
                      : selectedRound?.description || "Provide your implementation artifacts, code, and demos."}
                  </p>
                </div>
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

            {selectedRoundNumber === 1 ? (
              /* ========================================================
                 ROUND 1 — IDEA SUBMISSION FORM (SECTIONS A, B, C)
                 ======================================================== */
              <div className="space-y-6">
                {/* SECTION A — Project Idea */}
                <div className="space-y-4 rounded-xl border-2 border-slate-200 bg-slate-50/60 p-4">
                  <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                    <span className="font-extrabold text-xs uppercase tracking-wider text-[var(--hackhub-ink)]">
                      Section A — Project Idea
                    </span>
                    <Badge tone="primary" className="text-[10px]">
                      Required
                    </Badge>
                  </div>

                  <div>
                    <Label
                      htmlFor="title"
                      className="font-bold text-[11px] uppercase tracking-wider text-[var(--hackhub-ink)]"
                    >
                      Project Title *
                    </Label>
                    <Input
                      id="title"
                      placeholder="e.g. EcoRoute — AI Dynamic Routing for Clean Logistics"
                      value={form.title}
                      disabled={isInputDisabled}
                      onChange={(e) => setForm({ ...form, title: e.target.value })}
                      className="mt-1 border-2 border-[var(--hackhub-ink)]/20 rounded-xl text-xs sm:text-sm font-medium bg-white"
                    />
                  </div>

                  {/* Assigned Problem Statement Reference */}
                  {(Boolean(team?.assignedProblem && typeof team.assignedProblem === "object") || Boolean(data.problem)) && (
                    <div className="rounded-lg border border-blue-200 bg-blue-50/80 p-3 text-xs text-blue-900 space-y-1">
                      <div className="flex items-center justify-between font-bold">
                        <span className="flex items-center gap-1.5 text-blue-950">
                          <FileText className="h-3.5 w-3.5 text-blue-600" />
                          Assigned Problem Statement: {(team?.assignedProblem as any)?.code || (data.problem as any)?.problemId || (data.problem as any)?.code || "PS"}
                        </span>
                        {((team?.assignedProblem as any)?.domain || (data.problem as any)?.domain) && (
                          <span className="text-[10px] bg-blue-100 text-blue-800 px-2 py-0.5 rounded-full">
                            {(team?.assignedProblem as any)?.domain || (data.problem as any)?.domain}
                          </span>
                        )}
                      </div>
                      <p className="font-semibold text-blue-950">{(team?.assignedProblem as any)?.title || data.problem?.title}</p>
                      {((team?.assignedProblem as any)?.description || data.problem?.description) && (
                        <p className="text-[11px] text-blue-800/90 line-clamp-2">
                          {(team?.assignedProblem as any)?.description || data.problem?.description}
                        </p>
                      )}
                    </div>
                  )}

                  <div>
                    <Label
                      htmlFor="problemStatementText"
                      className="font-bold text-[11px] uppercase tracking-wider text-[var(--hackhub-ink)]"
                    >
                      Problem Statement & Problem Being Solved *
                    </Label>
                    <Textarea
                      id="problemStatementText"
                      rows={3}
                      placeholder="Describe the specific real-world challenge, target users, pain points, and constraints you are addressing..."
                      value={form.problemStatementText}
                      disabled={isInputDisabled}
                      onChange={(e) => setForm({ ...form, problemStatementText: e.target.value })}
                      className="mt-1 border-2 border-[var(--hackhub-ink)]/20 rounded-xl text-xs sm:text-sm font-medium bg-white"
                    />
                  </div>

                  <div>
                    <Label
                      htmlFor="proposedSolution"
                      className="font-bold text-[11px] uppercase tracking-wider text-[var(--hackhub-ink)]"
                    >
                      Idea Summary & Proposed Solution *
                    </Label>
                    <Textarea
                      id="proposedSolution"
                      rows={4}
                      placeholder="Explain your proposed solution: what it is, how it works, user flow, and how it directly solves the problem..."
                      value={form.proposedSolution}
                      disabled={isInputDisabled}
                      onChange={(e) => setForm({ ...form, proposedSolution: e.target.value })}
                      className="mt-1 border-2 border-[var(--hackhub-ink)]/20 rounded-xl text-xs sm:text-sm font-medium bg-white"
                    />
                  </div>

                  <div>
                    <Label
                      htmlFor="coreInnovation"
                      className="font-bold text-[11px] uppercase tracking-wider text-[var(--hackhub-ink)]"
                    >
                      Core Innovation & Expected Impact *
                    </Label>
                    <Textarea
                      id="coreInnovation"
                      rows={3}
                      placeholder="Highlight what makes your solution novel, differentiation from existing alternatives, and measurable expected impact..."
                      value={form.coreInnovation}
                      disabled={isInputDisabled}
                      onChange={(e) => setForm({ ...form, coreInnovation: e.target.value })}
                      className="mt-1 border-2 border-[var(--hackhub-ink)]/20 rounded-xl text-xs sm:text-sm font-medium bg-white"
                    />
                  </div>
                </div>

                {/* SECTION B — Supporting Documents (Optional) */}
                <div className="space-y-4 rounded-xl border-2 border-slate-200 bg-slate-50/60 p-4">
                  <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                    <span className="font-extrabold text-xs uppercase tracking-wider text-[var(--hackhub-ink)]">
                      Section B — Supporting Documents
                    </span>
                    <Badge tone="muted" className="text-[10px]">
                      Optional
                    </Badge>
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Supporting documents help judges review your vision. You may submit pitch decks, concept notes, or diagrams if available.
                  </p>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div>
                      <Label
                        htmlFor="pitchDeckUrl"
                        className="font-bold text-[11px] uppercase tracking-wider text-[var(--hackhub-ink)] flex items-center gap-1.5"
                      >
                        <Presentation className="h-3.5 w-3.5 text-slate-700" /> Pitch Deck / PPT URL
                      </Label>
                      <Input
                        id="pitchDeckUrl"
                        placeholder="https://docs.google.com/presentation/d/..."
                        value={form.pitchDeckUrl}
                        disabled={isInputDisabled}
                        onChange={(e) =>
                          setForm({ ...form, pitchDeckUrl: e.target.value, presentationLink: e.target.value })
                        }
                        className="mt-1 border-2 border-[var(--hackhub-ink)]/20 rounded-xl text-xs font-mono bg-white"
                      />
                    </div>

                    <div>
                      <Label
                        htmlFor="ideaDocumentUrl"
                        className="font-bold text-[11px] uppercase tracking-wider text-[var(--hackhub-ink)] flex items-center gap-1.5"
                      >
                        <FileText className="h-3.5 w-3.5 text-slate-700" /> Idea Proposal Document / PDF URL
                      </Label>
                      <Input
                        id="ideaDocumentUrl"
                        placeholder="https://drive.google.com/file/d/..."
                        value={form.ideaDocumentUrl}
                        disabled={isInputDisabled}
                        onChange={(e) => setForm({ ...form, ideaDocumentUrl: e.target.value })}
                        className="mt-1 border-2 border-[var(--hackhub-ink)]/20 rounded-xl text-xs font-mono bg-white"
                      />
                    </div>
                  </div>

                  <div>
                    <Label
                      htmlFor="architectureDocumentUrl"
                      className="font-bold text-[11px] uppercase tracking-wider text-[var(--hackhub-ink)] flex items-center gap-1.5"
                    >
                      <Layers className="h-3.5 w-3.5 text-slate-700" /> Solution Architecture Document / Diagram URL
                    </Label>
                    <Input
                      id="architectureDocumentUrl"
                      placeholder="https://miro.com/... or Figma or Drive link"
                      value={form.architectureDocumentUrl}
                      disabled={isInputDisabled}
                      onChange={(e) => setForm({ ...form, architectureDocumentUrl: e.target.value })}
                      className="mt-1 border-2 border-[var(--hackhub-ink)]/20 rounded-xl text-xs font-mono bg-white"
                    />
                  </div>
                </div>

                {/* SECTION C — Proposed Technology (Optional) */}
                <div className="space-y-4 rounded-xl border-2 border-slate-200 bg-slate-50/60 p-4">
                  <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                    <span className="font-extrabold text-xs uppercase tracking-wider text-[var(--hackhub-ink)]">
                      Section C — Proposed Technology
                    </span>
                    <Badge tone="muted" className="text-[10px]">
                      Optional
                    </Badge>
                  </div>

                  <div>
                    <Label
                      htmlFor="techStack"
                      className="font-bold text-[11px] uppercase tracking-wider text-[var(--hackhub-ink)]"
                    >
                      Proposed Tech Stack (comma-separated)
                    </Label>
                    <Input
                      id="techStack"
                      placeholder="e.g. React, Node.js, Python, PostgreSQL, Hugging Face"
                      value={form.techStack}
                      disabled={isInputDisabled}
                      onChange={(e) => setForm({ ...form, techStack: e.target.value })}
                      className="mt-1 border-2 border-[var(--hackhub-ink)]/20 rounded-xl text-xs sm:text-sm font-medium bg-white"
                    />
                  </div>

                  <div>
                    <Label
                      htmlFor="implementationApproach"
                      className="font-bold text-[11px] uppercase tracking-wider text-[var(--hackhub-ink)]"
                    >
                      Initial Implementation Approach & Notes
                    </Label>
                    <Textarea
                      id="implementationApproach"
                      rows={2}
                      placeholder="Optional notes on planned execution milestones, API architecture, or models to be trained..."
                      value={form.implementationApproach}
                      disabled={isInputDisabled}
                      onChange={(e) => setForm({ ...form, implementationApproach: e.target.value })}
                      className="mt-1 border-2 border-[var(--hackhub-ink)]/20 rounded-xl text-xs sm:text-sm font-medium bg-white"
                    />
                  </div>
                </div>

                {/* Round 1 Action Buttons */}
                {!isLeader ? (
                  <div className="flex items-center gap-2.5 rounded-2xl border-2 border-amber-300 bg-amber-50 px-5 py-3 text-xs font-bold text-amber-900 shadow-[2px_2px_0_#FCD34D]">
                    <Lock className="h-4 w-4 text-amber-700 shrink-0" />
                    <span>Only your Team Leader ({leaderName}) can edit drafts or submit Round 1.</span>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-3 pt-3">
                    <Button
                      type="button"
                      onClick={handleSaveDraft}
                      disabled={isInputDisabled || saveDraftMut.isPending}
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
                      disabled={isInputDisabled || submitMut.isPending}
                      className="bg-white hover:bg-slate-50 text-[var(--hackhub-ink)] border-2 border-[var(--hackhub-ink)] rounded-full font-bold text-xs sm:text-sm px-6 py-2.5 shadow-[2px_2px_0_var(--hackhub-ink)] flex items-center gap-2"
                    >
                      {submitMut.isPending ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Send className="h-4 w-4" />
                      )}
                      Submit Idea for Round 1
                    </Button>
                  </div>
                )}
              </div>
            ) : (
              /* ========================================================
                 ROUNDS 2 & 3 — TECHNICAL DELIVERABLES FORM
                 ======================================================== */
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
                    disabled={isInputDisabled}
                    onChange={(e) => setForm({ ...form, title: e.target.value })}
                    className="mt-1 border-2 border-[var(--hackhub-ink)]/20 rounded-xl text-xs sm:text-sm font-medium"
                  />
                </div>

                <div>
                  <Label
                    htmlFor="description"
                    className="font-bold text-[11px] uppercase tracking-wider text-[var(--hackhub-ink)]"
                  >
                    {selectedRoundNumber === 2
                      ? "Model Development & Architecture Description *"
                      : "Final Integration & System Architecture *"}
                  </Label>
                  <Textarea
                    id="description"
                    rows={4}
                    placeholder="Describe your solution architecture, technical depth, backend endpoints, data pipeline, and progress..."
                    value={form.description}
                    disabled={isInputDisabled}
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
                    disabled={isInputDisabled}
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
                      <GitBranch className="h-3.5 w-3.5 text-slate-700" /> GitHub Repository URL{" "}
                      {selectedRound?.submissionRequirements?.github ? "*" : "(Optional)"}
                    </Label>
                    <Input
                      id="githubLink"
                      placeholder="https://github.com/your-org/your-repo"
                      value={form.githubLink}
                      disabled={isInputDisabled}
                      onChange={(e) => setForm({ ...form, githubLink: e.target.value })}
                      className="mt-1 border-2 border-[var(--hackhub-ink)]/20 rounded-xl text-xs font-mono"
                    />
                  </div>

                  <div>
                    <Label
                      htmlFor="demoLink"
                      className="font-bold text-[11px] uppercase tracking-wider text-[var(--hackhub-ink)] flex items-center gap-1.5"
                    >
                      <Globe className="h-3.5 w-3.5 text-slate-700" /> Live Demo URL{" "}
                      {selectedRound?.submissionRequirements?.demo ? "*" : "(Optional)"}
                    </Label>
                    <Input
                      id="demoLink"
                      placeholder="https://your-demo.vercel.app"
                      value={form.demoLink}
                      disabled={isInputDisabled}
                      onChange={(e) => setForm({ ...form, demoLink: e.target.value })}
                      className="mt-1 border-2 border-[var(--hackhub-ink)]/20 rounded-xl text-xs font-mono"
                    />
                  </div>
                </div>

                {/* Optional Slide / Video links based on round requirements */}
                <div>
                  <Label
                    htmlFor="presentationLink"
                    className="font-bold text-[11px] uppercase tracking-wider text-[var(--hackhub-ink)] flex items-center gap-1.5"
                  >
                    <Presentation className="h-3.5 w-3.5 text-slate-700" /> Slide Deck / Technical Documentation URL
                  </Label>
                  <Input
                    id="presentationLink"
                    placeholder="https://docs.google.com/presentation/d/..."
                    value={form.presentationLink}
                    disabled={isInputDisabled}
                    onChange={(e) => setForm({ ...form, presentationLink: e.target.value })}
                    className="mt-1 border-2 border-[var(--hackhub-ink)]/20 rounded-xl text-xs font-mono"
                  />
                </div>

                <div>
                  <Label
                    htmlFor="videoLink"
                    className="font-bold text-[11px] uppercase tracking-wider text-[var(--hackhub-ink)] flex items-center gap-1.5"
                  >
                    <Video className="h-3.5 w-3.5 text-slate-700" /> Screen Recording / Walkthrough Demo URL
                  </Label>
                  <Input
                    id="videoLink"
                    placeholder="https://youtube.com/watch?v=... or loom.com"
                    value={form.videoLink}
                    disabled={isInputDisabled}
                    onChange={(e) => setForm({ ...form, videoLink: e.target.value })}
                    className="mt-1 border-2 border-[var(--hackhub-ink)]/20 rounded-xl text-xs font-mono"
                  />
                </div>

                {/* Action Buttons Row */}
                {!isLeader ? (
                  <div className="flex items-center gap-2.5 rounded-2xl border-2 border-amber-300 bg-amber-50 px-5 py-3 text-xs font-bold text-amber-900 shadow-[2px_2px_0_#FCD34D]">
                    <Lock className="h-4 w-4 text-amber-700 shrink-0" />
                    <span>Only your Team Leader ({leaderName}) can edit drafts or submit Round {selectedRoundNumber}.</span>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-3 pt-3">
                    <Button
                      type="button"
                      onClick={handleSaveDraft}
                      disabled={isInputDisabled || saveDraftMut.isPending}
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
                      disabled={isInputDisabled || submitMut.isPending}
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
                )}
              </div>
            )}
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
            selectedRoundNumber={selectedRoundNumber}
          />
        </div>
      </div>

      {/* Confirmation Submit Dialog */}
      <Dialog
        open={confirmSubmitOpen}
        onClose={() => setConfirmSubmitOpen(false)}
        title={
          selectedRoundNumber === 1
            ? "Confirm Idea Submission for Round 1"
            : `Confirm Final Submission for Round ${selectedRoundNumber}`
        }
        description={
          selectedRoundNumber === 1
            ? "Are you sure you want to officially submit your idea proposal for Round 1? Once submitted, your proposal will be locked and reviewed by the evaluation panel."
            : `Are you sure you want to lock in your submission for "${selectedRound?.title}"? Once submitted, your artifacts will be officially frozen for evaluation.`
        }
      >
        <div className="space-y-4 pt-2">
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900">
            <p className="font-bold flex items-center gap-1.5 mb-1">
              <AlertTriangle className="h-4 w-4 text-amber-600" />
              Submission Notice
            </p>
            {selectedRoundNumber === 1 ? (
              <span>
                Your Round 1 Idea Proposal (<strong>Title: "{form.title || "Untitled"}"</strong>) will be officially
                frozen and presented to judges. Source code and live demos are not required for this round.
              </span>
            ) : (
              <span>
                Your entries (Title: "{form.title || "Untitled"}", Repo: {form.githubLink || "Not provided"}) will be
                archived and presented to the assigned{" "}
                {selectedRound?.evaluatorType === "ai" ? "AI Evaluation Engine" : "Judge Panel"}.
              </span>
            )}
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
                  <Send className="h-4 w-4 mr-1.5" />{" "}
                  {selectedRoundNumber === 1 ? "Submit Idea for Round 1" : "Confirm & Lock Submission"}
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
