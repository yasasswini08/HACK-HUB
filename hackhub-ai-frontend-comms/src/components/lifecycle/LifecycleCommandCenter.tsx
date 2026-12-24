import React, { useState } from "react";
import {
  Layers, Clock, ChevronRight, Users, Lock, Unlock, UserPlus,
  Rocket, Code2, Trophy, FileCheck, Calendar, Settings,
  ArrowRight, Download, BookOpen, Megaphone, UserCheck, FileText,
  AlertTriangle, X, Check, Presentation, Info, Sparkles,
  Gavel, Flag, MapPin, Eye, ExternalLink
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import type { Hackathon, LifecycleStage, ReviewRound, Team, Registration, Submission, LifecycleEvent } from "@/types";
import {
  formatDate,
  cn,
  toLocalDateTimeInput,
  fromLocalDateTimeInput,
  computeRegistrationStatus,
  resolveHackathonTimezone,
  resolveRoundTimezone,
  formatDurationCompact,
} from "@/lib/utils";
import { ScheduleConfirmationModal } from "./ScheduleConfirmationModal";
import { StageScheduleEditorModal } from "./StageScheduleEditorModal";
import {
  useUpdateRoundSchedule,
  useUpdateRoundSubmissionStatus,
  useActivateReviewRound,
  useCompleteReviewRound,
  useLifecycleTimeline,
  useUnlockNextRound,
} from "@/hooks/useReviewRounds";
import { useUpdateHackathon } from "@/hooks/useHackathons";

export interface LifecycleCommandCenterProps {
  hackathon: Hackathon;
  rounds: ReviewRound[];
  teams: Team[];
  registrations: Registration[];
  submissions: Submission[];
  historyEvents?: LifecycleEvent[];
  isTransitioning?: boolean;
  onTransition?: (targetStage: LifecycleStage, reason?: string, allowEarlyStart?: boolean) => Promise<void>;
  onNavigateSection?: (section: any) => void;
  onUpdateDates?: (dates: { start?: string; deadline?: string }) => Promise<void>;
  onOpenEditDates?: () => void;
  toast: (msg: string, tone?: "success" | "error" | "info") => void;
}

export interface UnifiedStage {
  id: string;
  stageNumber: number;
  name: string;
  cardTitle: string;
  description: string;
  longDescription: string;
  icon: React.ElementType;
  startDate?: string | null;
  endDate?: string | null;
  dateDisplay: string;
  durationDisplay: string;
  status: "completed" | "current" | "upcoming";
  statusBadgeText: string;
  rawRound?: ReviewRound;
  targetKey?: LifecycleStage;
  submissionType?: string;
  evaluatorType?: string;
  roundMode?: "online" | "offline";
  venueDetails?: string;
  eligibleTeamsPolicy?: string;
  prerequisites?: string;
  autoTransitionText?: string;
  submissionStatus?: "open" | "closed";
  isSubmissionOpen?: boolean;
  isSubmissionScheduled?: boolean;
}

export function LifecycleCommandCenter({
  hackathon: h,
  rounds = [],
  teams = [],
  registrations = [],
  submissions = [],
  historyEvents = [],
  isTransitioning = false,
  onTransition,
  onNavigateSection,
  onUpdateDates,
  onOpenEditDates,
  toast,
}: LifecycleCommandCenterProps) {
  // Modal states
  const [showAuditTrail, setShowAuditTrail] = useState(false);
  const [showGuidelines, setShowGuidelines] = useState(false);
  const [showTimelineModal, setShowTimelineModal] = useState(false);
  const [confirmAdvanceStage, setConfirmAdvanceStage] = useState<UnifiedStage | null>(null);
  const [showScheduleModal, setShowScheduleModal] = useState(false);
  const [editingStage, setEditingStage] = useState<UnifiedStage | null>(null);

  // Direct mutation hooks for schedule editing and round lifecycle
  const updateRoundScheduleMut = useUpdateRoundSchedule(h._id);
  const updateRoundSubmissionMut = useUpdateRoundSubmissionStatus(h._id);
  const activateRoundMut = useActivateReviewRound(h._id);
  const completeRoundMut = useCompleteReviewRound(h._id);
  const unlockNextMut = useUnlockNextRound(h._id);
  const { data: timelineData } = useLifecycleTimeline(h._id);
  const updateHackathonMut = useUpdateHackathon(h._id);

  // ─────────────────────────────────────────────
  // 1. DATE, DURATION & COUNTDOWN HELPERS
  // ─────────────────────────────────────────────
  const effectiveTz = resolveHackathonTimezone((h as any)?.timezone);
  const liveRegStatus = computeRegistrationStatus(h);

  const formatDateTime = (dateStr?: string | null, includeTime = true) => {
    if (!dateStr) return "Not Configured";
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return "Not Configured";
    return formatDate(dateStr, includeTime, effectiveTz);
  };

  const calculateDuration = (startStr?: string | null, endStr?: string | null) => {
    if (!startStr || !endStr) return "Flexible";
    try {
      const s = new Date(startStr).getTime();
      const e = new Date(endStr).getTime();
      if (isNaN(s) || isNaN(e) || e <= s) return "Flexible";
      const totalHours = Math.round((e - s) / (1000 * 60 * 60));
      if (totalHours < 24) return `${totalHours} hrs`;
      const days = Math.round(totalHours / 24);
      return `${days} ${days === 1 ? "day" : "days"}`;
    } catch {
      return "Flexible";
    }
  };

  const calculateCountdown = (targetStr?: string | null) => {
    if (!targetStr) return { text: "Flexible window", isPast: false };
    try {
      const target = new Date(targetStr).getTime();
      if (Number.isNaN(target)) return { text: "Scheduled", isPast: false };
      const now = Date.now();
      const diff = target - now;
      if (diff <= 0) return { text: "Expired", isPast: true };
      return { text: formatDurationCompact(diff), isPast: false };
    } catch {
      return { text: "Active", isPast: false };
    }
  };

  // ─────────────────────────────────────────────
  // 2. AUTHORITATIVE STAGE GENERATION & ORDERING
  // ─────────────────────────────────────────────
  const currentBackendStage: LifecycleStage = h.lifecycleStage || "draft";
  const sortedRounds = [...rounds].sort((a, b) => (a.roundNumber || 0) - (b.roundNumber || 0));

  const isEvalPhaseActive =
    ["evaluation", "results", "completed"].includes(currentBackendStage) ||
    currentBackendStage.startsWith("round_");

  // Determine current active review round only when in evaluation phase or a round is explicitly active
  const currentRoundId = h.currentReviewRound ? h.currentReviewRound.toString() : null;
  const activeRound =
    sortedRounds.find((r) => r.status === "active") ||
    (currentRoundId ? sortedRounds.find((r) => r._id.toString() === currentRoundId) : null) ||
    (isEvalPhaseActive ? sortedRounds.find((r) => r.status !== "completed") || sortedRounds[0] : null) ||
    null;

  const PRE_ROUND_SEQUENCE: LifecycleStage[] = [
    "draft",
    "registration_open",
    "registration_closed",
    "team_finalization",
    "hackathon_active",
    "problem_allocation",
  ];

  const getPreRoundStatus = (stageKey: LifecycleStage): "completed" | "current" | "upcoming" => {
    // If backend stage has progressed into evaluation or later
    if (isEvalPhaseActive) {
      return "completed";
    }

    // Drive registration stages directly from live computed registration window
    if (["draft", "registration_open", "registration_closed"].includes(currentBackendStage)) {
      if (stageKey === "draft") {
        return liveRegStatus === "scheduled" ? "current" : "completed";
      }
      if (stageKey === "registration_open") {
        return liveRegStatus === "open"
          ? "current"
          : liveRegStatus === "closed" || liveRegStatus === "full"
          ? "completed"
          : "upcoming";
      }
      if (stageKey === "registration_closed") {
        return liveRegStatus === "closed" || liveRegStatus === "full" ? "current" : "upcoming";
      }
      return "upcoming";
    }

    const currentIdx = PRE_ROUND_SEQUENCE.indexOf(currentBackendStage);
    const thisIdx = PRE_ROUND_SEQUENCE.indexOf(stageKey);

    if (thisIdx < currentIdx) return "completed";
    if (thisIdx === currentIdx) return "current";
    return "upcoming";
  };

  const stagesList: UnifiedStage[] = [];

  // Stage 1: Hackathon Created
  const createdStatus = getPreRoundStatus("draft");
  stagesList.push({
    id: "created",
    stageNumber: 1,
    name: "Hackathon Created",
    cardTitle: "1. Hackathon Created",
    description: "Hackathon created and configured",
    longDescription: "The hackathon details, initial settings, and basic rules have been created and configured.",
    icon: FileCheck,
    startDate: h.createdAt,
    dateDisplay: formatDateTime(h.createdAt, true),
    durationDisplay: "Milestone",
    status: createdStatus,
    statusBadgeText: createdStatus === "completed" ? "Completed" : "Current",
    targetKey: "draft",
    eligibleTeamsPolicy: "Open to all students",
    prerequisites: "Initial hackathon creation",
    autoTransitionText: "Initial stage",
  });

  // Stage 2: Registration Open
  const regOpenStatus = getPreRoundStatus("registration_open");
  stagesList.push({
    id: "registration_open",
    stageNumber: 2,
    name: "Registration Open",
    cardTitle: "2. Registration Open",
    description: "Students can register",
    longDescription: "Public registration is currently active. Participants can register individually or in teams.",
    icon: UserPlus,
    startDate: h.registrationStartAt,
    endDate: h.registrationDeadline,
    dateDisplay: h.registrationStartAt && h.registrationDeadline
      ? `${formatDate(h.registrationStartAt, false, effectiveTz)} – ${formatDate(h.registrationDeadline, false, effectiveTz)}`
      : "As scheduled",
    durationDisplay: calculateDuration(h.registrationStartAt, h.registrationDeadline),
    status: regOpenStatus,
    statusBadgeText: regOpenStatus === "completed" ? "Completed" : regOpenStatus === "current" ? "Current" : "Upcoming",
    targetKey: "registration_open",
    eligibleTeamsPolicy: "Open public registration",
    prerequisites: "Registration window begins",
    autoTransitionText: "Auto-synced by registration schedule",
  });

  // Stage 3: Registration Closed
  const regClosedStatus = getPreRoundStatus("registration_closed");
  stagesList.push({
    id: "registration_closed",
    stageNumber: 3,
    name: "Registration Closed",
    cardTitle: "3. Registration Closed",
    description: "Registration window ended",
    longDescription: "Registration has officially closed. No new participants may register without manual organizer override.",
    icon: Lock,
    startDate: h.registrationStartAt,
    endDate: h.registrationDeadline,
    dateDisplay: formatDateTime(h.registrationDeadline, true),
    durationDisplay: calculateDuration(h.registrationStartAt, h.registrationDeadline),
    status: regClosedStatus,
    statusBadgeText: regClosedStatus === "completed" ? "Completed" : regClosedStatus === "current" ? "Current" : "Upcoming",
    targetKey: "registration_closed",
    eligibleTeamsPolicy: "Registered participants only",
    prerequisites: "Registration deadline elapsed or closed early",
    autoTransitionText: "Auto-synced on deadline",
  });

  // Stage 4: Team Formation & Finalisation
  const teamFinalStatus = getPreRoundStatus("team_finalization");
  stagesList.push({
    id: "team_finalization",
    stageNumber: 4,
    name: "Team Formation & Finalisation",
    cardTitle: "4. Team Formation & Finalisation",
    description: "Teams are finalized and confirmed",
    longDescription: "Registered teams are being reviewed, locked, and finalized. Organizers approve team compositions before the event.",
    icon: Users,
    startDate: h.registrationDeadline,
    endDate: h.hackathonStart || h.registrationDeadline,
    dateDisplay: h.registrationDeadline && h.hackathonStart
      ? `${formatDate(h.registrationDeadline, false, effectiveTz)} – ${formatDate(h.hackathonStart, false, effectiveTz)}`
      : formatDateTime(h.registrationDeadline, false),
    durationDisplay: calculateDuration(h.registrationDeadline, h.hackathonStart),
    status: teamFinalStatus,
    statusBadgeText: teamFinalStatus === "completed" ? "Completed" : teamFinalStatus === "current" ? "Current" : "Upcoming",
    targetKey: "team_finalization",
    eligibleTeamsPolicy: "Registered teams under review",
    prerequisites: "Registration closed; minimum team requirements met",
    autoTransitionText: "Manual organizer confirmation required",
  });

  // Stage 5: Hackathon Start
  const hackActiveStatus = getPreRoundStatus("hackathon_active");
  stagesList.push({
    id: "hackathon_active",
    stageNumber: 5,
    name: "Hackathon Start",
    cardTitle: "5. Hackathon Start",
    description: "Event is live. Teams prepare and build.",
    longDescription: "Event is live. Finalized teams can access workspace details, preparation materials, and project requirements.",
    icon: Rocket,
    startDate: h.hackathonStart,
    endDate: h.hackathonEnd,
    dateDisplay: h.hackathonStart && h.hackathonEnd
      ? `${formatDate(h.hackathonStart, false, effectiveTz)} – ${formatDate(h.hackathonEnd, false, effectiveTz)}`
      : "As scheduled",
    durationDisplay: calculateDuration(h.hackathonStart, h.hackathonEnd),
    status: hackActiveStatus,
    statusBadgeText: hackActiveStatus === "completed" ? "Completed" : hackActiveStatus === "current" ? "Current" : "Upcoming",
    targetKey: "hackathon_active",
    eligibleTeamsPolicy: "Finalized participating teams only",
    prerequisites: "Teams finalized; start time reached or early start confirmed",
    autoTransitionText: "Manual start confirmation",
  });

  // Stage 6: Problem Allocation (completed ONLY after verified allocation to finalized eligible teams)
  const timelineProbAlloc = timelineData?.timeline?.preStages?.find((s) => s.key === "problem_allocation");
  const eligibleAllocTeams = teams.filter(
    (t) => t.status !== "eliminated" && (t.status as string) !== "disqualified"
  );
  const allocUnassignedCount = eligibleAllocTeams.filter((t) => !t.assignedProblem).length;
  const isProbAllocStageOrLater =
    currentBackendStage === "problem_allocation" ||
    isEvalPhaseActive;
  const isProbAllocVerified = timelineProbAlloc
    ? timelineProbAlloc.status === "completed"
    : Boolean(
        isProbAllocStageOrLater &&
          h.problemAllocationStatus === "confirmed" &&
          (eligibleAllocTeams.length === 0 || allocUnassignedCount === 0)
      );
  const problemAllocStatus: "completed" | "current" | "upcoming" = isProbAllocVerified
    ? "completed"
    : currentBackendStage === "problem_allocation"
      ? "current"
      : "upcoming";

  let problemAllocBadgeText: string =
    problemAllocStatus === "completed"
      ? "Completed"
      : problemAllocStatus === "current"
        ? "Current"
        : "Locked";

  if (problemAllocStatus === "current") {
    if (h.problemAllocationStatus === "confirmed") {
      problemAllocBadgeText = "Confirmed & Ready";
    } else if (h.problemAllocationStatus === "previewed") {
      problemAllocBadgeText = "Preview Ready";
    } else {
      problemAllocBadgeText = "Pending Allocation";
    }
  }

  stagesList.push({
    id: "problem_allocation",
    stageNumber: 6,
    name: "Problem Allocation",
    cardTitle: "6. Problem Allocation",
    description: "Problems assigned to teams",
    longDescription: "Problem statements allocated and confirmed for all finalized teams prior to round evaluations.",
    icon: Layers,
    startDate: h.hackathonStart,
    endDate: sortedRounds[0]?.startAt || (h.hackathonStart ? new Date(new Date(h.hackathonStart).getTime() + 86400000).toISOString() : null),
    dateDisplay: formatDateTime(h.hackathonStart, false),
    durationDisplay: calculateDuration(h.hackathonStart, sortedRounds[0]?.startAt || (h.hackathonStart ? new Date(new Date(h.hackathonStart).getTime() + 86400000).toISOString() : null)),
    status: problemAllocStatus,
    statusBadgeText: problemAllocBadgeText,
    targetKey: "problem_allocation",
    eligibleTeamsPolicy: "All finalized teams",
    prerequisites: "Teams finalized; problem statements configured",
    autoTransitionText: "Manual advancement after problems assigned",
  });

  // 7..N: Configured Dynamic Review Rounds
  const roundCount = sortedRounds.length > 0 ? sortedRounds.length : (h.numberOfRounds || 1);
  let nextStageNumber = 7;

  if (sortedRounds.length > 0) {
    const timelineRounds = timelineData?.timeline?.rounds || [];
    sortedRounds.forEach((round) => {
      const tlRound = timelineRounds.find(
        (tr) => String(tr._id) === String(round._id) || tr.roundNumber === round.roundNumber
      );
      let rStatus: "completed" | "current" | "upcoming" = "upcoming";
      let rBadge = "Upcoming";

      const isEvalPhase = currentBackendStage === "evaluation" || currentBackendStage.startsWith("round_");

      const nowMs = Date.now();
      const startAtMs = round.startAt ? new Date(round.startAt).getTime() : (round.startDate ? new Date(round.startDate).getTime() : 0);
      const deadlineMs = round.deadline ? new Date(round.deadline).getTime() : 0;
      const isScheduled = startAtMs > 0 && nowMs < startAtMs;
      const isPastDeadline = deadlineMs > 0 && nowMs >= deadlineMs;
      const isSubOpen = typeof round.isSubmissionOpen === "boolean"
        ? round.isSubmissionOpen
        : (round.submissionStatus === "open" && !isScheduled && !isPastDeadline);

      if (["results", "completed"].includes(currentBackendStage) || round.status === "completed" || tlRound?.lifecycleState === "completed") {
        rStatus = "completed";
        rBadge = "Completed";
      } else if (tlRound?.lifecycleState === "blocked") {
        rStatus = "upcoming";
        rBadge = "Blocked";
      } else if (
        isEvalPhase &&
        (round.status === "active" ||
          (h.currentReviewRound && round._id.toString() === h.currentReviewRound.toString()) ||
          round._id === activeRound?._id)
      ) {
        rStatus = "current";
        if (tlRound?.lifecycleState === "evaluating") rBadge = "Evaluating";
        else if (tlRound?.lifecycleState === "qualification_pending") rBadge = "Qualification Pending";
        else if (tlRound?.lifecycleState === "results_published") rBadge = "Results Published";
        else if (isSubOpen) rBadge = "Submissions Open";
        else if (isScheduled) rBadge = "Submissions Scheduled";
        else if (round.submissionStatus === "closed" || isPastDeadline) rBadge = "Submissions Closed";
        else rBadge = "Active";
      }

      const rIcon = round.roundType === "presentation" ? Presentation : Code2;
      const rStart = round.startAt || null;
      const rEnd = round.endAt || round.deadline || null;
      const rTz = resolveRoundTimezone((round as any).timezone, effectiveTz);
      const rDateDisplay = rStart && rEnd
        ? `${formatDate(rStart, true, rTz)} – ${formatDate(rEnd, true, rTz)}`
        : rStart
          ? `${formatDate(rStart, true, rTz)} – Not Configured`
          : rEnd
            ? `Not Configured – ${formatDate(rEnd, true, rTz)}`
            : "Not Configured";

      const submissionTypeLabel =
        round.submissionType === "github"
          ? "GitHub Repository"
          : round.submissionType === "video"
          ? "Video Demonstration"
          : round.submissionType === "presentation"
          ? "Slide Deck Presentation"
          : round.submissionType === "demo"
          ? "Live Web App Demo"
          : round.submissionType === "document"
          ? "PDF / Technical Document"
          : round.submissionType === "zip"
          ? "Source Code Archive (ZIP)"
          : round.submissionType || "Standard Submission";

      const evaluatorTypeLabel =
        tlRound?.evaluationMethod ||
        (round.roundNumber === 1 || round.evaluatorType === "ai"
          ? "AI Evaluation"
          : round.roundNumber === sortedRounds.length && sortedRounds.length >= 2
          ? "Independent Jury Evaluation"
          : round.evaluatorType === "hybrid"
          ? "AI + Judge Evaluation"
          : "Judge Evaluation");

      const roundEligibility =
        round.roundNumber === 1
          ? "All finalized participating teams"
          : `Advancing finalists from Round ${round.roundNumber - 1}`;

      const roundPrereq =
        round.roundNumber === 1
          ? "Problem statements allocated to all participating teams"
          : `Round ${round.roundNumber - 1} evaluation, qualification, and results completed`;

      stagesList.push({
        id: `round_${round.roundNumber}`,
        stageNumber: nextStageNumber,
        name: round.title ? `Round ${round.roundNumber} — ${round.title}` : `Round ${round.roundNumber}`,
        cardTitle: `${nextStageNumber}. Round ${round.roundNumber}${round.title ? ` (${round.title})` : ""}`,
        description: tlRound?.statusExplanation || round.purpose || round.description || `Round ${round.roundNumber} lifecycle`,
        longDescription: `${round.title || `Round ${round.roundNumber}`} — Submission: ${submissionTypeLabel}. Evaluator: ${evaluatorTypeLabel}. Mode: ${round.roundMode === "offline" ? `In-Person (${round.venueDetails || "Venue"})` : "Online"}.`,
        icon: rIcon,
        startDate: round.startAt || (round.startDate ? new Date(round.startDate).toISOString() : null),
        endDate: round.endAt || round.deadline || (round.endDate ? new Date(round.endDate).toISOString() : null),
        dateDisplay: rDateDisplay,
        durationDisplay: round.durationHours ? `${round.durationHours} hrs` : calculateDuration(round.startAt, round.endAt),
        status: rStatus,
        statusBadgeText: rBadge,
        rawRound: round,
        targetKey: "evaluation",
        submissionType: submissionTypeLabel,
        evaluatorType: evaluatorTypeLabel,
        roundMode: round.roundMode || "online",
        venueDetails: round.venueDetails,
        eligibleTeamsPolicy: roundEligibility,
        prerequisites: roundPrereq,
        autoTransitionText: "Closes submissions at deadline; advances after evaluation & results publish",
        submissionStatus: round.submissionStatus,
        isSubmissionOpen: isSubOpen,
        isSubmissionScheduled: isScheduled,
      });

      nextStageNumber++;
    });
  } else {
    // Dynamic generation from hackathon configuration when ReviewRound records are loading
    for (let i = 1; i <= roundCount; i++) {
      stagesList.push({
        id: `round_${i}`,
        stageNumber: nextStageNumber,
        name: `Round ${i}`,
        cardTitle: `${nextStageNumber}. Round ${i}`,
        description: "Evaluation and scoring round",
        longDescription: `Round ${i} evaluation for this hackathon.`,
        icon: Code2,
        dateDisplay: "As configured",
        durationDisplay: "48 hrs",
        status: currentBackendStage === "evaluation" && i === 1 ? "current" : "upcoming",
        statusBadgeText: currentBackendStage === "evaluation" && i === 1 ? "Current" : "Upcoming",
        targetKey: "evaluation",
        submissionType: "Presentation / Repository",
        evaluatorType: i === 1 ? "AI Evaluation" : i === roundCount && roundCount >= 2 ? "Independent Jury Evaluation" : "Judge Evaluation",
        eligibleTeamsPolicy: i === 1 ? "All finalized teams" : `Qualified teams from Round ${i - 1}`,
        prerequisites: i === 1 ? "Problem allocation complete" : `Round ${i - 1} complete`,
        autoTransitionText: "Closes submissions at deadline; advances after evaluation & results publish",
      });
      nextStageNumber++;
    }
  }

  // Stage: Completed (Terminal Stage — strictly follows Final Round Results Publication)
  const completedStatus = currentBackendStage === "completed" ? "current" : "upcoming";
  stagesList.push({
    id: "completed",
    stageNumber: nextStageNumber,
    name: "Hackathon Completed",
    cardTitle: `${nextStageNumber}. Hackathon Completed`,
    description: "Final round results published & hackathon concluded",
    longDescription: "All configured rounds, evaluations, qualifications, and round results publications are concluded.",
    icon: Flag,
    startDate: h.hackathonEnd,
    endDate: h.hackathonEnd,
    dateDisplay: formatDateTime(h.hackathonEnd, false),
    durationDisplay: "Concluded",
    status: completedStatus,
    statusBadgeText: completedStatus === "current" ? "Completed" : "Upcoming",
    targetKey: "completed",
    eligibleTeamsPolicy: "All participating teams",
    prerequisites: "Final round results published and round completed",
    autoTransitionText: "Terminal stage",
  });

  // ─────────────────────────────────────────────
  // 3. AUTHORITATIVE CURRENT & DYNAMIC NEXT STAGE
  // ─────────────────────────────────────────────
  // Find current active stage from stagesList
  const currentStageIndex = stagesList.findIndex((s) => s.status === "current");
  const currentStage = currentStageIndex >= 0 ? stagesList[currentStageIndex] : stagesList[0];
  const activeIndex = currentStageIndex >= 0 ? currentStageIndex : 0;

  // Next stage is determined dynamically from canonical stage sequence
  const isTerminalCompleted = currentBackendStage === "completed" || currentStage.id === "completed";
  const nextStage: UnifiedStage | null = (!isTerminalCompleted && activeIndex < stagesList.length - 1)
    ? stagesList[activeIndex + 1]
    : null;

  // Real Counts & Metrics
  const registeredTeamsCount = teams.length;
  const finalizedTeamsCount = h.teamsFormed
    ? teams.filter((t) => t.status === "active").length || teams.length
    : null;
  const totalSubmissionsCount = submissions.length;
  const totalRoundsCount = sortedRounds.length > 0 ? sortedRounds.length : (h.numberOfRounds || 1);
  const totalParticipantsCount = h.registrationCount || registrations.length || 0;

  // Progress Calculation: current stage fraction out of total stages
  const currentStepNum = currentStage.stageNumber;
  const totalSteps = stagesList.length;
  const progressPercent = Math.min(100, Math.round((currentStepNum / totalSteps) * 100));

  // Countdown for current stage
  const isUpcomingWindow = !!(
    currentStage.startDate &&
    new Date(currentStage.startDate).getTime() > Date.now()
  );
  const countdownTarget = isUpcomingWindow
    ? currentStage.startDate
    : (currentStage.endDate || currentStage.startDate || h.registrationDeadline);
  const countdown = calculateCountdown(countdownTarget);

  // ─────────────────────────────────────────────
  // 4. ACTION HANDLERS
  // ─────────────────────────────────────────────
  const handleDownloadTeamList = () => {
    if (teams.length === 0) {
      toast("No teams formed yet to download", "info");
      return;
    }
    const headers = ["Team Number", "Team Name", "Status", "Formation Mode", "Members Count", "Members"];
    const rows = teams.map((t) => [
      t.teamNumber,
      `"${t.teamName.replace(/"/g, '""')}"`,
      t.status,
      t.formationMode,
      t.members?.length || 0,
      `"${(t.members || []).map((m) => m.name || m.email).join(", ")}"`,
    ]);
    const csvContent = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute("download", `${h.title.replace(/\s+/g, "_")}_teams.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    toast("Team list downloaded successfully", "success");
  };

  const handleToggleSubmissions = async (round: ReviewRound) => {
    const isCurrentlyOpenAndActive =
      round.submissionStatus === "open" &&
      (!round.startAt || Date.now() >= new Date(round.startAt).getTime());
    const newStatus = isCurrentlyOpenAndActive ? "closed" : "open";
    try {
      await updateRoundSubmissionMut.mutateAsync({
        roundId: round._id,
        status: newStatus,
      });
      toast(`Submissions for "${round.title}" are now ${newStatus.toUpperCase()}`, "success");
    } catch (e: any) {
      toast(e?.message || "Failed to update submission status", "error");
    }
  };

  const handleAdvanceStage = async (target: UnifiedStage) => {
    // Schedule guard: If advancing to hackathon_active and start is in future, trigger schedule modal
    if (
      target.targetKey === "hackathon_active" &&
      h.hackathonStart &&
      Date.now() < new Date(h.hackathonStart).getTime()
    ) {
      setConfirmAdvanceStage(null);
      setShowScheduleModal(true);
      return;
    }

    // If target is a subsequent ReviewRound and current round is still active
    if (target.rawRound && currentStage.rawRound && currentStage.rawRound.status === "active") {
      toast(`Round ${currentStage.rawRound.roundNumber} is still in progress. Complete Round ${currentStage.rawRound.roundNumber} before advancing to Round ${target.rawRound.roundNumber}.`, "info");
      setConfirmAdvanceStage(null);
      return;
    }

    // Advancing into evaluation/Round 1 from a pre-round stage (e.g. problem_allocation)
    if (target.targetKey === "evaluation" && currentBackendStage !== "evaluation" && !currentBackendStage.startsWith("round_")) {
      if (!onTransition) {
        toast(`Ready to configure ${target.name}`, "info");
        setConfirmAdvanceStage(null);
        return;
      }
      try {
        await onTransition("evaluation");
        if (target.rawRound && target.rawRound.status !== "active") {
          try {
            await activateRoundMut.mutateAsync(target.rawRound._id);
          } catch (actErr: any) {
            console.warn("Round activation follow-up note:", actErr?.message);
          }
        }
        setConfirmAdvanceStage(null);
        return;
      } catch (err: any) {
        toast(err?.message || "Failed to advance to evaluation stage", "error");
        setConfirmAdvanceStage(null);
        return;
      }
    }

    // If target is a subsequent ReviewRound (e.g. Round 2) within evaluation phase and current round is completed, activate it
    if (target.rawRound && currentStage.rawRound && currentStage.rawRound.status === "completed") {
      try {
        await activateRoundMut.mutateAsync(target.rawRound._id);
        toast(`Round ${target.rawRound.roundNumber} activated successfully!`, "success");
        setConfirmAdvanceStage(null);
        return;
      } catch (err: any) {
        toast(err?.message || `Failed to activate Round ${target.rawRound.roundNumber}`, "error");
        setConfirmAdvanceStage(null);
        return;
      }
    }

    if (!onTransition || !target.targetKey) {
      toast(`Ready to configure ${target.name}`, "info");
      setConfirmAdvanceStage(null);
      return;
    }

    try {
      await onTransition(target.targetKey);
      setConfirmAdvanceStage(null);
    } catch (err: any) {
      if (
        err?.code === "EARLY_ACTIVATION_CONFIRMATION_REQUIRED" ||
        err?.message?.includes("confirmation is required")
      ) {
        setConfirmAdvanceStage(null);
        setShowScheduleModal(true);
      } else {
        toast(err?.message || "Failed to advance stage", "error");
      }
    }
  };

  // Find the boundary between completed stages and the active stage
  const lastCompletedIndex = stagesList.reduce((acc, st, i) => (st.status === "completed" ? i : acc), -1);

  return (
    <div className="space-y-6">
      {/* ═══════════════════════════════════════════════════════════
          SECTION 1: LIFECYCLE COMMAND CENTER HORIZONTAL CARD GRID
          ═══════════════════════════════════════════════════════════ */}
      <div className="rounded-2xl border-2 border-[var(--hackhub-ink)] bg-white p-5 sm:p-6 shadow-[2px_2px_0_var(--hackhub-ink)]">
        {/* Header Bar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-gray-100">
          <div className="flex items-start gap-3">
            <div className="p-2.5 rounded-xl border-2 border-[var(--hackhub-ink)] bg-[#F0F9FF] text-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)]">
              <Layers className="h-6 w-6 text-[#0284C7]" />
            </div>
            <div>
              <h2 className="text-xl sm:text-2xl font-bold text-[#1F2937] font-[var(--font-display)] flex items-center gap-2">
                Lifecycle Command Center
              </h2>
              <p className="text-xs sm:text-sm text-[#64748B]">
                Track, schedule, and authoritatively advance the complete lifecycle of this hackathon.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 self-start sm:self-auto">
            {onOpenEditDates && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onOpenEditDates}
                className="rounded-full border-2 border-[var(--hackhub-ink)] text-xs font-bold text-[#1F2937] hover:bg-[#F0F9FF] shadow-[2px_2px_0_var(--hackhub-ink)] flex items-center gap-1.5"
              >
                <Calendar className="h-3.5 w-3.5 text-[#0284C7]" /> Edit dates
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setShowAuditTrail(true)}
              className="rounded-full border-2 border-[var(--hackhub-ink)] text-xs font-bold text-[#1F2937] hover:bg-[#F0F9FF] shadow-[2px_2px_0_var(--hackhub-ink)] flex items-center gap-1.5"
            >
              <Clock className="h-3.5 w-3.5" /> View audit trail
            </Button>
          </div>
        </div>

        {/* Horizontal Cards Scrollable Grid */}
        <div className="relative pt-6">
          <div className="flex items-stretch gap-2 overflow-x-auto pb-4 pt-2 -mx-2 px-2 scrollbar-thin">
            {stagesList.map((st, idx) => {
              const Icon = st.icon;
              const isLast = idx === stagesList.length - 1;
              const isCurrent = st.status === "current";
              const isCompleted = st.status === "completed";
              const isCompletedToCurrentBoundary = idx === lastCompletedIndex && idx === activeIndex - 1;

              return (
                <React.Fragment key={st.id}>
                  {/* Stage Card */}
                  <div
                    onClick={() => {
                      if (st.id === "team_finalization" && onNavigateSection) onNavigateSection("teams");
                      else if ((st.id === "registration_open" || st.id === "registration_closed") && onNavigateSection) onNavigateSection("registrations");
                      else if (st.id === "problem_allocation" && onNavigateSection) onNavigateSection("problems");
                      else if (st.id === "hackathon_active" && onNavigateSection) onNavigateSection("submissions");
                      else if (st.id.startsWith("round_") && onNavigateSection) onNavigateSection("judges");
                      else if (st.id === "results" && onNavigateSection) onNavigateSection("results");
                      else setEditingStage(st);
                    }}
                    className={cn(
                      "flex flex-col justify-between p-3.5 rounded-xl border-2 transition-all cursor-pointer min-w-[150px] w-[150px] shrink-0 text-left select-none relative group",
                      isCurrent
                        ? "border-[#FF4D26] bg-[#FFF5F2] shadow-[2px_2px_0_#FF4D26] -translate-y-0.5"
                        : isCompleted
                        ? "border-emerald-200 bg-[#F0FDF4] hover:border-emerald-300"
                        : "border-gray-200 bg-gray-50/70 hover:bg-gray-100/70 opacity-90"
                    )}
                  >
                    <div>
                      {/* Top Icon Circle */}
                      <div className="flex justify-center mb-3">
                        <div
                          className={cn(
                            "flex h-9 w-9 items-center justify-center rounded-full text-xs transition-transform",
                            isCurrent
                              ? "bg-[#FF4D26] text-white shadow-sm ring-4 ring-[#FF4D26]/20 scale-105"
                              : isCompleted
                              ? "bg-emerald-100 text-emerald-700 border border-emerald-300"
                              : "bg-gray-200 text-gray-500"
                          )}
                        >
                          <Icon className="h-4 w-4" />
                        </div>
                      </div>

                      {/* Stage Name */}
                      <p
                        className={cn(
                          "text-xs font-bold text-center leading-tight truncate",
                          isCurrent ? "text-gray-950 font-black" : "text-gray-800"
                        )}
                        title={st.cardTitle}
                      >
                        {st.cardTitle}
                      </p>

                      {/* Short Description */}
                      <p className="mt-1 text-[10px] text-gray-500 text-center line-clamp-2 min-h-[24px] leading-tight">
                        {st.description}
                      </p>

                      {/* Date */}
                      <p className="mt-2 text-[10px] font-medium text-gray-600 text-center truncate">
                        {st.dateDisplay}
                      </p>
                    </div>

                    {/* Status Badge */}
                    <div className="mt-3 pt-2 border-t border-black/5 flex justify-center">
                      <span
                        className={cn(
                          "px-2.5 py-0.5 text-[10px] font-bold rounded-md text-center block w-full truncate",
                          isCurrent
                            ? "bg-[#FF4D26] text-white shadow-xs"
                            : isCompleted
                            ? "bg-emerald-100 text-emerald-700 border border-emerald-300"
                            : "bg-gray-200 text-gray-600"
                        )}
                      >
                        {st.statusBadgeText}
                      </span>
                    </div>
                  </div>

                  {/* Connector Between Cards */}
                  {!isLast && (
                    <div className="flex items-center justify-center shrink-0">
                      {isCompletedToCurrentBoundary ? (
                        <div className="flex items-center justify-center gap-1">
                          <div className="flex h-5 w-5 items-center justify-center rounded-full bg-emerald-100 border border-emerald-300 text-emerald-700">
                            <Check className="h-3 w-3 stroke-[3]" />
                          </div>
                          <ChevronRight className="h-4 w-4 text-gray-400" />
                        </div>
                      ) : (
                        <ChevronRight className="h-4 w-4 text-gray-400" />
                      )}
                    </div>
                  )}
                </React.Fragment>
              );
            })}
          </div>
        </div>
      </div>

      {/* ═══════════════════════════════════════════════════════════
          SECTION 2: CURRENT STAGE DETAILS, NEXT STAGE, & TIMELINE
          ═══════════════════════════════════════════════════════════ */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* PANEL 1: Current Stage Details (Col Span 5 on XL / Large) */}
        <div className="lg:col-span-12 xl:col-span-5 rounded-2xl border-2 border-[var(--hackhub-ink)] bg-white p-5 sm:p-6 shadow-[2px_2px_0_var(--hackhub-ink)] flex flex-col justify-between">
          <div>
            {/* Header */}
            <div className="flex items-center justify-between pb-3 border-b border-gray-100">
              <div className="flex items-center gap-2">
                <div className="h-7 w-7 rounded-lg bg-[#FFF5F2] border border-[#FF4D26] flex items-center justify-center text-[#FF4D26]">
                  <currentStage.icon className="h-4 w-4" />
                </div>
                <h3 className="text-sm font-bold text-gray-900 uppercase tracking-wider font-mono">
                  Current Stage Details
                </h3>
              </div>

              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setEditingStage(currentStage)}
                className="h-7 px-2.5 rounded-full border border-gray-300 text-[10px] font-bold text-gray-700 hover:bg-gray-50 flex items-center gap-1"
              >
                <Calendar className="h-3 w-3 text-[#0284C7]" /> Edit
              </Button>
            </div>

            {/* Stage Title & Status */}
            <div className="mt-4 flex items-center gap-3">
              <h4 className="text-xl font-bold text-gray-950 font-[var(--font-display)]">
                {currentStage.name}
              </h4>
              <span className="rounded-full bg-[#FF4D26] px-3 py-0.5 text-[10px] font-bold text-white uppercase tracking-wider shadow-xs">
                Current
              </span>
            </div>

            {/* Description */}
            <p className="mt-1.5 text-xs text-gray-600 leading-relaxed">
              {currentStage.longDescription}
            </p>

            {/* 2-Column Info Grid */}
            <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-4">
              {/* Left Column: Metadata */}
              <div className="space-y-3 text-xs">
                <div className="flex items-start gap-2">
                  <Calendar className="h-3.5 w-3.5 text-gray-400 mt-0.5 shrink-0" />
                  <div>
                    <p className="text-[10px] uppercase font-bold text-gray-400 font-mono">Start Date</p>
                    <p className="font-semibold text-gray-800">
                      {formatDateTime(currentStage.startDate, true)}
                    </p>
                  </div>
                </div>

                <div className="flex items-start gap-2">
                  <Calendar className="h-3.5 w-3.5 text-gray-400 mt-0.5 shrink-0" />
                  <div>
                    <p className="text-[10px] uppercase font-bold text-gray-400 font-mono">End Date / Deadline</p>
                    <p className="font-semibold text-gray-800">
                      {currentStage.endDate ? formatDateTime(currentStage.endDate, true) : "Not Configured"}
                    </p>
                  </div>
                </div>

                <div className="flex items-start gap-2">
                  <Clock className="h-3.5 w-3.5 text-gray-400 mt-0.5 shrink-0" />
                  <div>
                    <p className="text-[10px] uppercase font-bold text-gray-400 font-mono">Duration</p>
                    <p className="font-semibold text-gray-800">{currentStage.durationDisplay}</p>
                  </div>
                </div>

                {/* Stage-Specific Fields for Review Rounds */}
                {currentStage.rawRound && (
                  <>
                    <div className="flex items-start gap-2">
                      <Code2 className="h-3.5 w-3.5 text-gray-400 mt-0.5 shrink-0" />
                      <div>
                        <p className="text-[10px] uppercase font-bold text-gray-400 font-mono">Submission Type</p>
                        <p className="font-semibold text-gray-800">{currentStage.submissionType || "GitHub Repository"}</p>
                      </div>
                    </div>

                    <div className="flex items-start gap-2">
                      <Gavel className="h-3.5 w-3.5 text-gray-400 mt-0.5 shrink-0" />
                      <div>
                        <p className="text-[10px] uppercase font-bold text-gray-400 font-mono">Evaluator Type</p>
                        <p className="font-semibold text-gray-800">{currentStage.evaluatorType || "Hybrid"}</p>
                      </div>
                    </div>

                    <div className="flex items-start gap-2">
                      <Lock className="h-3.5 w-3.5 text-gray-400 mt-0.5 shrink-0" />
                      <div>
                        <p className="text-[10px] uppercase font-bold text-gray-400 font-mono">Submissions Window</p>
                        <p className={cn(
                          "font-bold",
                          currentStage.isSubmissionOpen
                            ? "text-emerald-600"
                            : currentStage.isSubmissionScheduled
                            ? "text-amber-600"
                            : "text-gray-700"
                        )}>
                          {currentStage.isSubmissionOpen
                            ? "Open for submissions"
                            : currentStage.isSubmissionScheduled
                            ? "Scheduled (Not yet open)"
                            : "Closed"}
                        </p>
                      </div>
                    </div>
                  </>
                )}

                {/* Stage-Specific Fields for Non-Round Stages */}
                {!currentStage.rawRound && (
                  <>
                    <div className="flex items-start gap-2">
                      <Users className="h-3.5 w-3.5 text-gray-400 mt-0.5 shrink-0" />
                      <div>
                        <p className="text-[10px] uppercase font-bold text-gray-400 font-mono">Eligible Population</p>
                        <p className="font-semibold text-gray-800">{currentStage.eligibleTeamsPolicy || "Registered participants"}</p>
                      </div>
                    </div>

                    <div className="flex items-start gap-2">
                      <UserCheck className="h-3.5 w-3.5 text-gray-400 mt-0.5 shrink-0" />
                      <div>
                        <p className="text-[10px] uppercase font-bold text-gray-400 font-mono">Finalized Teams</p>
                        <p className="font-semibold text-gray-800">
                          {finalizedTeamsCount !== null ? finalizedTeamsCount : "—"}
                        </p>
                      </div>
                    </div>
                  </>
                )}

                <div className="flex items-start gap-2">
                  <Settings className="h-3.5 w-3.5 text-gray-400 mt-0.5 shrink-0" />
                  <div>
                    <p className="text-[10px] uppercase font-bold text-gray-400 font-mono">Auto Transition</p>
                    <p className="font-semibold text-emerald-600">
                      {currentStage.autoTransitionText || "Enabled"}
                    </p>
                  </div>
                </div>
              </div>

              {/* Right Column: Countdown & Context Actions */}
              <div className="space-y-3">
                {/* Ends In Countdown Box */}
                <div className="rounded-xl border border-[#FFD8CF] bg-[#FFF5F3] p-3.5 flex items-center gap-3">
                  <div className="h-9 w-9 rounded-full bg-white border border-[#FFD8CF] flex items-center justify-center text-[#FF4D26] shrink-0">
                    <Clock className="h-4 w-4" />
                  </div>
                  <div>
                    <p className="text-[10px] uppercase font-bold text-gray-500 font-mono">
                      {countdown.isPast ? "Status" : isUpcomingWindow ? "Opens In" : "Ends In"}
                    </p>
                    <p className="text-lg font-black text-[#FF4D26] tracking-tight">
                      {countdown.text}
                    </p>
                    <p className="text-[9px] text-gray-500">
                      {formatDateTime(countdownTarget, true)}
                    </p>
                  </div>
                </div>

                {/* Quick Interactive Actions Stack (Preserving all existing organizer actions) */}
                <div className="space-y-1.5">
                  {/* Round Submissions & Unlock Next Controls (if active round) */}
                  {currentStage.rawRound && (
                    <>
                      <button
                        type="button"
                        disabled={updateRoundSubmissionMut.isPending}
                        onClick={() => currentStage.rawRound && handleToggleSubmissions(currentStage.rawRound)}
                        className={cn(
                          "w-full flex items-center justify-between px-3 py-2 rounded-lg border text-xs font-bold transition-colors shadow-2xs",
                          currentStage.rawRound.submissionStatus === "open" &&
                          (!currentStage.rawRound.startAt || Date.now() >= new Date(currentStage.rawRound.startAt).getTime())
                            ? "border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900"
                            : "border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-900"
                        )}
                      >
                        <span className="flex items-center gap-2">
                          {currentStage.rawRound.submissionStatus === "open" &&
                          (!currentStage.rawRound.startAt || Date.now() >= new Date(currentStage.rawRound.startAt).getTime()) ? (
                            <><Lock className="h-3.5 w-3.5 text-amber-600" /> Close Submissions</>
                          ) : (
                            <><Unlock className="h-3.5 w-3.5 text-emerald-600" /> Open Submissions</>
                          )}
                        </span>
                        <ChevronRight className="h-3.5 w-3.5 opacity-60" />
                      </button>

                      {currentStage.rawRound.roundNumber < totalRoundsCount &&
                        Boolean((currentStage.rawRound as any).resultsPublished || (currentStage.rawRound as any).isPublished) && (
                          <button
                            type="button"
                            disabled={unlockNextMut.isPending}
                            onClick={async () => {
                              try {
                                const res = await unlockNextMut.mutateAsync({ roundId: currentStage.rawRound!._id });
                                toast(res.message || "Next round unlocked cleanly!", "success");
                              } catch (err: any) {
                                toast(err?.message || "Cannot unlock next round yet", "error");
                              }
                            }}
                            className="w-full flex items-center justify-between px-3 py-2 rounded-lg border border-emerald-400 bg-emerald-600 hover:bg-emerald-700 text-xs font-bold text-white transition-colors shadow-2xs"
                          >
                            <span className="flex items-center gap-2">
                              <Unlock className="h-3.5 w-3.5" /> Unlock Round {currentStage.rawRound.roundNumber + 1}
                            </span>
                            <ChevronRight className="h-3.5 w-3.5 opacity-80" />
                          </button>
                        )}
                    </>
                  )}

                  <button
                    type="button"
                    onClick={() => onNavigateSection && onNavigateSection("teams")}
                    className="w-full flex items-center justify-between px-3 py-2 rounded-lg border border-gray-200 bg-white hover:bg-gray-50 text-xs font-semibold text-gray-800 transition-colors shadow-2xs"
                  >
                    <span className="flex items-center gap-2">
                      <Users className="h-3.5 w-3.5 text-gray-500" /> View Registered Teams ({registeredTeamsCount})
                    </span>
                    <ChevronRight className="h-3.5 w-3.5 text-gray-400" />
                  </button>

                  <button
                    type="button"
                    disabled={
                      currentBackendStage !== "team_finalization" ||
                      liveRegStatus === "open" ||
                      liveRegStatus === "scheduled"
                    }
                    title={
                      currentBackendStage === "team_finalization"
                        ? "Manage Team Formation & Finalisation"
                        : "Available only during the Team Formation & Finalisation stage after registration closes"
                    }
                    onClick={() => onNavigateSection && onNavigateSection("teams")}
                    className="w-full flex items-center justify-between px-3 py-2 rounded-lg border border-gray-200 bg-white hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed text-xs font-semibold text-gray-800 transition-colors shadow-2xs"
                  >
                    <span className="flex items-center gap-2">
                      <FileCheck className="h-3.5 w-3.5 text-gray-500" /> Finalize Teams
                      {currentBackendStage !== "team_finalization" && (
                        <span className="text-[10px] font-mono text-gray-400">(Stage Locked)</span>
                      )}
                    </span>
                    <ChevronRight className="h-3.5 w-3.5 text-gray-400" />
                  </button>

                  <button
                    type="button"
                    onClick={handleDownloadTeamList}
                    className="w-full flex items-center justify-between px-3 py-2 rounded-lg border border-gray-200 bg-white hover:bg-gray-50 text-xs font-semibold text-gray-800 transition-colors shadow-2xs"
                  >
                    <span className="flex items-center gap-2">
                      <Download className="h-3.5 w-3.5 text-gray-500" /> Download Team List
                    </span>
                    <ChevronRight className="h-3.5 w-3.5 text-gray-400" />
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowGuidelines(true)}
                    className="w-full flex items-center justify-between px-3 py-2 rounded-lg border border-gray-200 bg-white hover:bg-gray-50 text-xs font-semibold text-gray-800 transition-colors shadow-2xs"
                  >
                    <span className="flex items-center gap-2">
                      <BookOpen className="h-3.5 w-3.5 text-gray-500" /> View Guidelines
                    </span>
                    <ChevronRight className="h-3.5 w-3.5 text-gray-400" />
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      if (onNavigateSection) onNavigateSection("overview");
                      toast("Announcement broadcast available in hackathon conversations", "info");
                    }}
                    className="w-full flex items-center justify-between px-3 py-2 rounded-lg border border-gray-200 bg-white hover:bg-gray-50 text-xs font-semibold text-gray-800 transition-colors shadow-2xs"
                  >
                    <span className="flex items-center gap-2">
                      <Megaphone className="h-3.5 w-3.5 text-gray-500" /> Send Announcement
                    </span>
                    <ChevronRight className="h-3.5 w-3.5 text-gray-400" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* PANEL 2: Dynamic Next Stage Card (Primary Requirement) */}
        <div className="lg:col-span-6 xl:col-span-3 rounded-2xl border-2 border-[var(--hackhub-ink)] bg-white p-5 sm:p-6 shadow-[2px_2px_0_var(--hackhub-ink)] flex flex-col justify-between">
          <div>
            {/* Header */}
            <div className="flex items-center justify-between pb-3 border-b border-gray-100">
              <div className="flex items-center gap-2">
                <Rocket className="h-4 w-4 text-[#0284C7]" />
                <h3 className="text-sm font-bold text-gray-900 uppercase tracking-wider font-mono">
                  Next Stage
                </h3>
              </div>
              <span className="rounded-full bg-blue-50 border border-blue-200 px-2.5 py-0.5 text-[10px] font-bold text-blue-700">
                {nextStage ? nextStage.statusBadgeText : "Concluded"}
              </span>
            </div>

            {nextStage ? (
              <>
                {/* Next Stage Title */}
                <h4 className="mt-4 text-lg font-bold text-gray-950 font-[var(--font-display)] flex items-center gap-2">
                  <nextStage.icon className="h-5 w-5 text-[#0284C7] shrink-0" />
                  {nextStage.name}
                </h4>
                <p className="mt-1 text-xs text-gray-500 leading-relaxed">
                  {nextStage.description || nextStage.longDescription}
                </p>

                {/* Dynamic Details List for Actual Next Stage */}
                <div className="mt-5 space-y-2.5 text-xs">
                  <div className="flex items-start gap-2">
                    <Calendar className="h-3.5 w-3.5 text-gray-400 mt-0.5 shrink-0" />
                    <div>
                      <p className="text-[10px] uppercase font-bold text-gray-400 font-mono">Start Date</p>
                      <p className="font-semibold text-gray-800">
                        {formatDateTime(nextStage.startDate, true)}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-start gap-2">
                    <Calendar className="h-3.5 w-3.5 text-gray-400 mt-0.5 shrink-0" />
                    <div>
                      <p className="text-[10px] uppercase font-bold text-gray-400 font-mono">End Date / Deadline</p>
                      <p className="font-semibold text-gray-800">
                        {nextStage.endDate ? formatDateTime(nextStage.endDate, true) : "Not Configured"}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-start gap-2">
                    <Clock className="h-3.5 w-3.5 text-gray-400 mt-0.5 shrink-0" />
                    <div>
                      <p className="text-[10px] uppercase font-bold text-gray-400 font-mono">Duration</p>
                      <p className="font-semibold text-gray-800">{nextStage.durationDisplay}</p>
                    </div>
                  </div>

                  {/* Stage-Specific Information for Next Stage if it is a Review Round */}
                  {nextStage.rawRound && (
                    <>
                      <div className="flex items-start gap-2">
                        <Code2 className="h-3.5 w-3.5 text-gray-400 mt-0.5 shrink-0" />
                        <div>
                          <p className="text-[10px] uppercase font-bold text-gray-400 font-mono">Submission Type</p>
                          <p className="font-semibold text-gray-800">{nextStage.submissionType || "GitHub Repository"}</p>
                        </div>
                      </div>

                      <div className="flex items-start gap-2">
                        <Gavel className="h-3.5 w-3.5 text-gray-400 mt-0.5 shrink-0" />
                        <div>
                          <p className="text-[10px] uppercase font-bold text-gray-400 font-mono">Evaluator Type</p>
                          <p className="font-semibold text-gray-800">{nextStage.evaluatorType || "Hybrid"}</p>
                        </div>
                      </div>

                      <div className="flex items-start gap-2">
                        <MapPin className="h-3.5 w-3.5 text-gray-400 mt-0.5 shrink-0" />
                        <div>
                          <p className="text-[10px] uppercase font-bold text-gray-400 font-mono">Delivery Mode</p>
                          <p className="font-semibold text-gray-800">
                            {nextStage.roundMode === "offline" ? `In-Person (${nextStage.venueDetails || "Venue"})` : "Online"}
                          </p>
                        </div>
                      </div>
                    </>
                  )}

                  <div className="flex items-start gap-2">
                    <Users className="h-3.5 w-3.5 text-gray-400 mt-0.5 shrink-0" />
                    <div>
                      <p className="text-[10px] uppercase font-bold text-gray-400 font-mono">Eligible Teams</p>
                      <p className="font-semibold text-gray-800">{nextStage.eligibleTeamsPolicy || "Finalized teams"}</p>
                    </div>
                  </div>

                  <div className="flex items-start gap-2">
                    <Info className="h-3.5 w-3.5 text-gray-400 mt-0.5 shrink-0" />
                    <div>
                      <p className="text-[10px] uppercase font-bold text-gray-400 font-mono">Prerequisite</p>
                      <p className="text-[11px] text-gray-600">{nextStage.prerequisites || "Prior stage completion"}</p>
                    </div>
                  </div>
                </div>
              </>
            ) : (
              <div className="mt-8 text-center py-6 text-gray-400">
                <Trophy className="h-10 w-10 mx-auto text-amber-500 mb-2" />
                <p className="text-sm font-bold text-gray-800">Lifecycle Concluded</p>
                <p className="text-xs text-gray-500 mt-1">
                  All lifecycle stages for this hackathon are complete. Winners and certificates are published.
                </p>
              </div>
            )}
          </div>

          {/* Action buttons stack */}
          <div className="mt-6 pt-4 border-t border-gray-100 space-y-2">
            {nextStage ? (
              <>
                <Button
                  type="button"
                  disabled={isTransitioning || activateRoundMut.isPending}
                  onClick={() => {
                    if (
                      nextStage.targetKey === "hackathon_active" &&
                      h.hackathonStart &&
                      Date.now() < new Date(h.hackathonStart).getTime()
                    ) {
                      setShowScheduleModal(true);
                    } else {
                      setConfirmAdvanceStage(nextStage);
                    }
                  }}
                  className="w-full bg-[#18181B] hover:bg-black text-white py-2.5 rounded-xl font-bold text-xs flex items-center justify-center gap-2 transition-colors shadow-[2px_2px_0_var(--hackhub-ink)] disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  Advance Stage <ArrowRight className="h-3.5 w-3.5" />
                </Button>

                {/* Primary Requirement: Edit Schedule Action for Next Stage */}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setEditingStage(nextStage)}
                  className="w-full text-xs font-bold border-2 border-[var(--hackhub-ink)] hover:bg-[#F0F9FF] shadow-[2px_2px_0_var(--hackhub-ink)] flex items-center justify-center gap-1.5"
                >
                  <Calendar className="h-3.5 w-3.5 text-[#0284C7]" /> Edit {nextStage.name} Schedule
                </Button>
              </>
            ) : (
              <Button
                type="button"
                variant="outline"
                disabled
                className="w-full text-xs font-bold"
              >
                Concluded
              </Button>
            )}
          </div>
        </div>

        {/* PANEL 3: Stage Timeline (Col Span 4 on XL / Large) */}
        <div className="lg:col-span-6 xl:col-span-4 rounded-2xl border-2 border-[var(--hackhub-ink)] bg-white p-5 sm:p-6 shadow-[2px_2px_0_var(--hackhub-ink)] flex flex-col justify-between">
          <div>
            {/* Header */}
            <div className="flex items-center justify-between pb-3 border-b border-gray-100">
              <div className="flex items-center gap-2">
                <Layers className="h-4 w-4 text-[var(--hackhub-ink)]" />
                <h3 className="text-sm font-bold text-gray-900 uppercase tracking-wider font-mono">
                  Stage Timeline
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowTimelineModal(true)}
                className="rounded-full border border-gray-300 px-3 py-1 text-[10px] font-bold text-gray-700 hover:bg-gray-50"
              >
                View All
              </button>
            </div>

            {/* Vertical Timeline List */}
            <div className="relative mt-4 space-y-4">
              {/* Continuous vertical connecting line */}
              <div className="absolute left-[13px] top-2 bottom-3 w-[2px] bg-gray-200" />

              {stagesList.map((st) => {
                const isCurrent = st.status === "current";
                const isCompleted = st.status === "completed";

                return (
                  <div
                    key={st.id}
                    onClick={() => setEditingStage(st)}
                    className="relative flex items-center justify-between gap-3 text-left cursor-pointer group"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      {/* Node Indicator */}
                      <div
                        className={cn(
                          "relative z-10 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[11px] font-bold transition-transform",
                          isCurrent
                            ? "bg-[#FF4D26] text-white ring-4 ring-[#FF4D26]/20 shadow-sm"
                            : isCompleted
                            ? "bg-emerald-600 text-white"
                            : "bg-gray-300 text-gray-600"
                        )}
                      >
                        {isCompleted ? <Check className="h-3.5 w-3.5 stroke-[3]" /> : st.stageNumber}
                      </div>

                      {/* Info */}
                      <div className="min-w-0">
                        <p
                          className={cn(
                            "text-xs font-bold truncate group-hover:text-[#0284C7] transition-colors",
                            isCurrent ? "text-gray-950 font-black" : "text-gray-800"
                          )}
                        >
                          {st.name}
                        </p>
                        <p className="text-[10px] text-gray-500 truncate">
                          {st.dateDisplay}
                        </p>
                      </div>
                    </div>

                    {/* Status Pill */}
                    <span
                      className={cn(
                        "shrink-0 px-2 py-0.5 text-[10px] font-bold rounded-full",
                        isCurrent
                          ? "bg-[#FF4D26] text-white"
                          : isCompleted
                          ? "bg-emerald-100 text-emerald-700 border border-emerald-300"
                          : "bg-gray-100 text-gray-500"
                      )}
                    >
                      {st.statusBadgeText}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* ═══════════════════════════════════════════════════════════
          SECTION 3: OVERALL PROGRESS SECTION
          ═══════════════════════════════════════════════════════════ */}
      <div className="rounded-2xl border-2 border-[var(--hackhub-ink)] bg-white p-5 sm:p-6 shadow-[2px_2px_0_var(--hackhub-ink)] space-y-6">
        {/* Top Progress Gauge & Bar */}
        <div className="flex flex-col md:flex-row md:items-center gap-6 justify-between">
          {/* Left: Circular Progress Ring */}
          <div className="flex items-center gap-4">
            <div className="relative h-18 w-18 shrink-0 flex items-center justify-center">
              <svg className="h-full w-full -rotate-90" viewBox="0 0 36 36">
                <path
                  className="text-gray-200"
                  strokeWidth="3.8"
                  stroke="currentColor"
                  fill="none"
                  d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
                />
                <path
                  className="text-[#FF4D26] transition-all duration-700 ease-out"
                  strokeDasharray={`${progressPercent}, 100`}
                  strokeWidth="3.8"
                  strokeLinecap="round"
                  stroke="currentColor"
                  fill="none"
                  d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
                />
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-sm font-black text-gray-900 leading-none">
                  {currentStepNum}/{totalSteps}
                </span>
              </div>
            </div>

            <div>
              <p className="text-[10px] uppercase font-bold text-gray-400 font-mono">
                Current Stage
              </p>
              <p className="text-base sm:text-lg font-bold text-gray-900 font-[var(--font-display)]">
                {currentStage.name}
              </p>
            </div>
          </div>

          {/* Right: Horizontal Progress Bar */}
          <div className="flex-1 max-w-xl">
            <div className="flex items-center justify-between gap-4">
              <div className="h-3 w-full bg-gray-100 rounded-full overflow-hidden border border-gray-200/50">
                <div
                  className="h-full bg-[#FF4D26] rounded-full transition-all duration-700 ease-out"
                  style={{ width: `${progressPercent}%` }}
                />
              </div>
              <span className="text-2xl font-black text-gray-950 font-[var(--font-display)] shrink-0">
                {progressPercent}%
              </span>
            </div>
            <p className="mt-1 text-xs text-gray-500">
              Overall progress from creation through final results.
            </p>
          </div>
        </div>

        {/* Bottom Row of 5 Metric Boxes */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3.5 pt-2 border-t border-gray-100">
          <div className="rounded-xl border border-gray-200 bg-gray-50/70 p-3.5 flex items-center gap-3">
            <div className="h-8 w-8 rounded-lg bg-white border border-gray-200 flex items-center justify-center text-[#0284C7] shrink-0">
              <Users className="h-4 w-4" />
            </div>
            <div>
              <p className="text-[10px] uppercase font-bold text-gray-400 font-mono">Registered Teams</p>
              <p className="text-lg font-bold text-gray-900">{registeredTeamsCount}</p>
            </div>
          </div>

          <div className="rounded-xl border border-gray-200 bg-gray-50/70 p-3.5 flex items-center gap-3">
            <div className="h-8 w-8 rounded-lg bg-white border border-gray-200 flex items-center justify-center text-emerald-600 shrink-0">
              <FileText className="h-4 w-4" />
            </div>
            <div>
              <p className="text-[10px] uppercase font-bold text-gray-400 font-mono">Finalized Teams</p>
              <p className="text-lg font-bold text-gray-900">
                {finalizedTeamsCount !== null ? finalizedTeamsCount : "—"}
              </p>
            </div>
          </div>

          <div className="rounded-xl border border-gray-200 bg-gray-50/70 p-3.5 flex items-center gap-3">
            <div className="h-8 w-8 rounded-lg bg-white border border-gray-200 flex items-center justify-center text-purple-600 shrink-0">
              <Clock className="h-4 w-4" />
            </div>
            <div>
              <p className="text-[10px] uppercase font-bold text-gray-400 font-mono">Total Submissions</p>
              <p className="text-lg font-bold text-gray-900">{totalSubmissionsCount}</p>
            </div>
          </div>

          <div className="rounded-xl border border-gray-200 bg-gray-50/70 p-3.5 flex items-center gap-3">
            <div className="h-8 w-8 rounded-lg bg-white border border-gray-200 flex items-center justify-center text-amber-500 shrink-0">
              <Trophy className="h-4 w-4" />
            </div>
            <div>
              <p className="text-[10px] uppercase font-bold text-gray-400 font-mono">Total Rounds</p>
              <p className="text-lg font-bold text-gray-900">{totalRoundsCount}</p>
            </div>
          </div>

          <div className="rounded-xl border border-gray-200 bg-gray-50/70 p-3.5 flex items-center gap-3">
            <div className="h-8 w-8 rounded-lg bg-white border border-gray-200 flex items-center justify-center text-rose-500 shrink-0">
              <UserCheck className="h-4 w-4" />
            </div>
            <div>
              <p className="text-[10px] uppercase font-bold text-gray-400 font-mono">Total Participants</p>
              <p className="text-lg font-bold text-gray-900">{totalParticipantsCount}</p>
            </div>
          </div>
        </div>
      </div>

      {/* ═══════════════════════════════════════════════════════════
          MODALS & DIALOGS
          ═══════════════════════════════════════════════════════════ */}

      {/* 1. Dynamic Stage Schedule Editor Modal (Primary Requirement) */}
      <StageScheduleEditorModal
        isOpen={Boolean(editingStage)}
        onClose={() => setEditingStage(null)}
        stage={editingStage}
        hackathon={h}
        rounds={rounds}
        onSaveRoundSchedule={async (roundId, data) => {
          await updateRoundScheduleMut.mutateAsync({ roundId, data });
        }}
        onSaveHackathonSchedule={async (dates) => {
          await updateHackathonMut.mutateAsync(dates);
        }}
        toast={toast}
      />

      {/* 2. Audit Trail Dialog */}
      <Dialog
        open={showAuditTrail}
        onClose={() => setShowAuditTrail(false)}
        title="Lifecycle Audit Trail"
        description="Comprehensive audit log of all automatic and manual lifecycle stage changes and schedule updates."
      >
        <div className="space-y-4 max-h-[60vh] overflow-y-auto pr-1">
          {historyEvents.length === 0 ? (
            <div className="p-4 text-center text-xs text-gray-500 bg-gray-50 rounded-xl">
              No historical lifecycle transitions recorded yet.
            </div>
          ) : (
            <div className="divide-y divide-gray-100 rounded-xl border border-gray-200">
              {historyEvents.map((evt) => (
                <div key={evt._id} className="p-3 text-xs space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-gray-800">
                      {evt.previousStage && evt.previousStage !== evt.newStage
                        ? `${evt.previousStage.replace(/_/g, " ")} → ${evt.newStage?.replace(/_/g, " ")}`
                        : evt.eventType === "schedule_updated" || evt.eventType === "deadline_extended"
                        ? `Schedule Updated: ${evt.newStage?.replace(/_/g, " ") || evt.deadlineField || "Stage"}`
                        : evt.eventType.replace(/_/g, " ")}
                    </span>
                    <span className="text-[10px] text-gray-400">
                      {formatDate(evt.createdAt, true, effectiveTz)}
                    </span>
                  </div>
                  {evt.reason && <p className="text-gray-600">{evt.reason}</p>}
                </div>
              ))}
            </div>
          )}

          <div className="flex justify-end pt-2">
            <Button variant="outline" size="sm" onClick={() => setShowAuditTrail(false)}>
              Close
            </Button>
          </div>
        </div>
      </Dialog>

      {/* 3. Advance Stage Confirmation Dialog */}
      <Dialog
        open={!!confirmAdvanceStage}
        onClose={() => setConfirmAdvanceStage(null)}
        title="Manage Stage Progression"
        description={`Confirm lifecycle transition to "${confirmAdvanceStage?.name}".`}
      >
        <div className="space-y-4 text-xs">
          <p className="text-gray-600">
            You are advancing from <strong>{currentStage.name}</strong> to <strong>{confirmAdvanceStage?.name}</strong>.
            This action will update workspace indicators, submission portals, and participant permissions.
          </p>

          {confirmAdvanceStage?.prerequisites && (
            <div className="rounded-xl bg-[#F0F9FF] border border-[#BAE6FD] p-3 text-xs text-[#0369A1] flex items-start gap-2">
              <Info className="h-4 w-4 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">Prerequisite Check</p>
                <p className="text-[11px] text-[#0284C7] mt-0.5">
                  {confirmAdvanceStage.prerequisites}
                </p>
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" size="sm" onClick={() => setConfirmAdvanceStage(null)}>
              Cancel
            </Button>
            <Button
              size="sm"
              loading={isTransitioning || activateRoundMut.isPending}
              onClick={() => confirmAdvanceStage && handleAdvanceStage(confirmAdvanceStage)}
              className="bg-[#18181B] text-white"
            >
              Advance to {confirmAdvanceStage?.name}
            </Button>
          </div>
        </div>
      </Dialog>

      {/* 4. Guidelines Modal */}
      <Dialog
        open={showGuidelines}
        onClose={() => setShowGuidelines(false)}
        title={`${h.title} Guidelines & Rules`}
        description="Official participant rules and team requirements configured for this hackathon."
      >
        <div className="space-y-3 text-xs text-gray-700 max-h-[50vh] overflow-y-auto">
          <div>
            <p className="font-bold text-gray-900">Team Size Requirements:</p>
            <p className="mt-0.5">Min: {h.minTeamSize} member(s) · Max: {h.maxTeamSize} member(s)</p>
          </div>

          {h.rules && h.rules.length > 0 && (
            <div>
              <p className="font-bold text-gray-900">Configured Rules:</p>
              <ul className="list-disc pl-5 mt-1 space-y-1">
                {h.rules.map((rule, idx) => (
                  <li key={idx}>{rule}</li>
                ))}
              </ul>
            </div>
          )}

          <div>
            <p className="font-bold text-gray-900">Description:</p>
            <p className="mt-0.5 whitespace-pre-wrap">{h.description || "No custom description provided."}</p>
          </div>

          <div className="flex justify-end pt-2">
            <Button size="sm" onClick={() => setShowGuidelines(false)}>
              Close
            </Button>
          </div>
        </div>
      </Dialog>

      {/* 5. Complete Stage Timeline View All Modal */}
      <Dialog
        open={showTimelineModal}
        onClose={() => setShowTimelineModal(false)}
        title="Complete Lifecycle Stage Timeline"
        description="Detailed sequential view of all milestone stages, round configurations, and statuses."
      >
        <div className="space-y-4 max-h-[60vh] overflow-y-auto pr-1 text-xs">
          <div className="divide-y divide-gray-100 rounded-xl border border-gray-200">
            {stagesList.map((st) => (
              <div key={st.id} className="p-3 flex items-center justify-between gap-4 hover:bg-gray-50/70 transition-colors">
                <div className="flex items-center gap-3">
                  <div
                    className={cn(
                      "flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold",
                      st.status === "current"
                        ? "bg-[#FF4D26] text-white"
                        : st.status === "completed"
                        ? "bg-emerald-600 text-white"
                        : "bg-gray-200 text-gray-600"
                    )}
                  >
                    {st.status === "completed" ? <Check className="h-3.5 w-3.5 stroke-[3]" /> : st.stageNumber}
                  </div>
                  <div>
                    <p className="font-bold text-gray-900">{st.cardTitle}</p>
                    <p className="text-[11px] text-gray-500">{st.description}</p>
                    <p className="text-[10px] text-gray-400 mt-0.5">{st.dateDisplay} · Duration: {st.durationDisplay}</p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setShowTimelineModal(false);
                      setEditingStage(st);
                    }}
                    className="h-6 px-2 text-[10px] font-bold text-[#0284C7] hover:bg-blue-50"
                  >
                    Edit Schedule
                  </Button>
                  <span
                    className={cn(
                      "px-2.5 py-0.5 text-[10px] font-bold rounded-full shrink-0",
                      st.status === "current"
                        ? "bg-[#FF4D26] text-white"
                        : st.status === "completed"
                        ? "bg-emerald-100 text-emerald-700 border border-emerald-300"
                        : "bg-gray-100 text-gray-500"
                    )}
                  >
                    {st.statusBadgeText}
                  </span>
                </div>
              </div>
            ))}
          </div>

          <div className="flex justify-end pt-2">
            <Button size="sm" variant="outline" onClick={() => setShowTimelineModal(false)}>
              Close
            </Button>
          </div>
        </div>
      </Dialog>

      {/* 6. Schedule-Aware Hackathon Early Activation Confirmation Modal */}
      <ScheduleConfirmationModal
        isOpen={showScheduleModal}
        onClose={() => setShowScheduleModal(false)}
        hackathonStart={h.hackathonStart}
        hackathonEnd={h.hackathonEnd}
        isLoading={isTransitioning}
        onEditSchedule={() => {
          setShowScheduleModal(false);
          const hackActiveStage = stagesList.find((s) => s.id === "hackathon_active");
          if (hackActiveStage) {
            setEditingStage(hackActiveStage);
          } else if (onOpenEditDates) {
            onOpenEditDates();
          }
        }}
        onConfirmEarlyStart={async () => {
          if (!onTransition) return;
          try {
            await onTransition(
              "hackathon_active",
              "Early activation confirmed by organizer before scheduled start",
              true
            );
            setShowScheduleModal(false);
          } catch (err: any) {
            toast(err?.message || "Failed to start hackathon early", "error");
          }
        }}
      />
    </div>
  );
}
