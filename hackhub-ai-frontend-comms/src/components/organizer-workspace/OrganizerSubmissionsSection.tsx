import { useState, useEffect, useMemo } from "react";
import { Link } from "react-router-dom";
import {
  FileCode,
  Lock,
  Unlock,
  ShieldAlert,
  Search,
  CheckCircle2,
  Clock,
  Sparkles,
  Play,
  AlertCircle,
  AlertTriangle,
  Info,
  Loader2,
  Award,
  Send,
  Cpu,
  Users,
  Layers,
  Check,
  Calendar,
  Edit3,
  Eye,
  ChevronRight,
  ExternalLink,
  Bot,
  Save,
  Trophy,
  FileText,
  Globe,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Textarea } from "@/components/ui/Textarea";
import { Spinner } from "@/components/ui/Spinner";
import { StatusBadge } from "@/components/common/StatusBadge";
import { Dialog } from "@/components/ui/Dialog";
import {
  useReviewRounds,
  useUpdateRoundSubmissionStatus,
  useActivateReviewRound,
  useResetReviewRound,
  useQualifyRound,
  usePublishRoundResults,
  useUpdateRoundSchedule,
  useUpdateRoundDeliveryMode,
} from "@/hooks/useReviewRounds";
import { useHackathonTeams } from "@/hooks/useTeams";
import { useToast } from "@/hooks/useToast";
import {
  formatDate,
  cn,
  formatDateByTimezone,
  formatTimeByTimezone,
  parseDateTimeByTimezone,
  formatDateTimeWithTz,
} from "@/lib/utils";
import { getTimezoneOptions, getTimezoneLabel } from "@/lib/timezones";
import type { Hackathon, ReviewRound } from "@/types";

const DURATION_PRESETS: { label: string; value: number; unit: "minutes" | "hours" | "days" }[] = [
  { label: "1m", value: 1, unit: "minutes" },
  { label: "5m", value: 5, unit: "minutes" },
  { label: "10m", value: 10, unit: "minutes" },
  { label: "30m", value: 30, unit: "minutes" },
  { label: "45m", value: 45, unit: "minutes" },
  { label: "1h", value: 1, unit: "hours" },
  { label: "2h", value: 2, unit: "hours" },
  { label: "12h", value: 12, unit: "hours" },
  { label: "1d", value: 1, unit: "days" },
  { label: "3d", value: 3, unit: "days" },
  { label: "7d", value: 7, unit: "days" },
];

interface OrganizerSubmissionsSectionProps {
  hackathon: Hackathon;
  onNavigateToScreening?: (teamId: string) => void;
  onNavigateToAI?: (teamId: string) => void;
}

export function OrganizerSubmissionsSection({
  hackathon,
  onNavigateToScreening,
  onNavigateToAI,
}: OrganizerSubmissionsSectionProps) {
  const { toast } = useToast();
  const {
    data: roundsData,
    isLoading: roundsLoading,
    isError: roundsError,
    error: roundsErr,
    refetch: refetchRounds,
  } = useReviewRounds(hackathon._id);
  const { data: teamsData, isLoading: teamsLoading } = useHackathonTeams(hackathon._id);
  const subMut = useUpdateRoundSubmissionStatus(hackathon._id);
  const activateMut = useActivateReviewRound(hackathon._id);
  const resetRoundMut = useResetReviewRound(hackathon._id);
  const qualifyMut = useQualifyRound(hackathon._id);
  const publishRoundMut = usePublishRoundResults(hackathon._id);
  const updateScheduleMut = useUpdateRoundSchedule(hackathon._id);
  const updateModeMut = useUpdateRoundDeliveryMode(hackathon._id);

  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);

  const rounds: ReviewRound[] = useMemo(() => {
    if (!roundsData) return [];
    if (Array.isArray(roundsData)) return roundsData;
    if (Array.isArray((roundsData as any).reviewRounds)) return (roundsData as any).reviewRounds;
    if (Array.isArray((roundsData as any).rounds)) return (roundsData as any).rounds;
    if (Array.isArray((roundsData as any).data)) return (roundsData as any).data;
    return [];
  }, [roundsData]);
  const teams = teamsData?.teams || [];

  // Active or selected round state
  const [selectedRoundId, setSelectedRoundId] = useState<string>("");

  useEffect(() => {
    if (rounds.length > 0 && !selectedRoundId) {
      const active = rounds.find((r) => r.status === "active");
      setSelectedRoundId(active ? active._id : rounds[0]._id);
    }
  }, [rounds, selectedRoundId]);

  const currentRound = useMemo(() => {
    return rounds.find((r) => r._id === selectedRoundId) || rounds[0] || null;
  }, [rounds, selectedRoundId]);

  // Schedule form state
  const browserTz = typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone : "UTC";
  const [scheduleForm, setScheduleForm] = useState({
    startDate: "",
    startTime: "10:00",
    endDate: "",
    endTime: "10:00",
    durationMinutes: 2880,
    durationHours: 48,
    timezone: (hackathon as any)?.timezone || browserTz || "UTC",
    purpose: "",
    description: "",
  });

  const [durationValue, setDurationValue] = useState<string>("48");
  const [durationUnit, setDurationUnit] = useState<"minutes" | "hours" | "days">("hours");
  const [durationError, setDurationError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  // Active round live countdown string
  const activeRoundCountdown = useMemo(() => {
    if (!currentRound || currentRound.status !== "active") return null;

    const startMs = currentRound.startAt ? new Date(currentRound.startAt).getTime() : 0;
    if (startMs > now) {
      const diffStart = startMs - now;
      const totalSeconds = Math.floor(diffStart / 1000);
      const hrs = Math.floor(totalSeconds / 3600);
      const mins = Math.floor((totalSeconds % 3600) / 60);
      const secs = totalSeconds % 60;
      return {
        text: `Window opens in ${hrs > 0 ? `${hrs}h ` : ""}${mins}m ${secs}s`,
        isClosed: false,
        isExpired: false,
        isScheduled: true,
      };
    }

    if (currentRound.submissionStatus === "closed") {
      return { text: "Submissions Closed", isClosed: true, isExpired: false, isScheduled: false };
    }

    const deadline = currentRound.endAt || currentRound.deadline;
    if (!deadline) return { text: "No deadline configured", isClosed: false, isExpired: false, isScheduled: false };

    const target = new Date(deadline).getTime();
    if (isNaN(target)) return null;

    const diff = target - now;
    if (diff <= 0) {
      return { text: "Deadline Passed", isClosed: false, isExpired: true, isScheduled: false };
    }

    const totalSeconds = Math.floor(diff / 1000);
    const days = Math.floor(totalSeconds / 86400);
    const remSecs = totalSeconds % 86400;
    const hrs = Math.floor(remSecs / 3600);
    const mins = Math.floor((remSecs % 3600) / 60);
    const secs = remSecs % 60;

    let text = "";
    if (days > 0) {
      text = `${days}d ${hrs}h ${mins}m ${secs}s remaining`;
    } else {
      text = `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")} remaining`;
    }

    return { text, isClosed: false, isExpired: false, isScheduled: false };
  }, [currentRound, now]);

  // Sync schedule form when current round changes
  useEffect(() => {
    if (currentRound) {
      const parseSafeDate = (val: any) => {
        if (!val) return null;
        const d = new Date(val);
        return isNaN(d.getTime()) ? null : d;
      };

      const start = parseSafeDate(currentRound.startAt);
      const end = parseSafeDate(currentRound.endAt || currentRound.deadline);

      const currentTime = new Date();
      const defaultStart = start || currentTime;
      const detectedBrowserTz = typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone : "UTC";
      const roundTz = currentRound.timezone || (hackathon as any)?.timezone || detectedBrowserTz || "UTC";
      const startDateStr = currentRound.startDate || formatDateByTimezone(defaultStart, roundTz);
      const startTimeStr = currentRound.startTime || formatTimeByTimezone(defaultStart, roundTz);

      // Determine initial duration in minutes
      let totalMinutes = 2880; // default 48h
      if (typeof currentRound.durationMinutes === "number" && currentRound.durationMinutes > 0) {
        totalMinutes = currentRound.durationMinutes;
      } else if (typeof currentRound.durationHours === "number" && currentRound.durationHours > 0) {
        totalMinutes = Math.round(currentRound.durationHours * 60);
      } else if (start && end && end.getTime() > start.getTime()) {
        totalMinutes = Math.round((end.getTime() - start.getTime()) / 60000);
      }

      // Calculate initial end date and time
      const calculatedEnd = end || new Date(defaultStart.getTime() + totalMinutes * 60000);
      const endDateStr = currentRound.endDate || formatDateByTimezone(calculatedEnd, roundTz);
      const endTimeStr = currentRound.endTime || formatTimeByTimezone(calculatedEnd, roundTz);

      // Break totalMinutes down into value and unit
      let unit: "minutes" | "hours" | "days" = "hours";
      let val = "48";
      if (totalMinutes % 1440 === 0 && totalMinutes >= 1440) {
        unit = "days";
        val = String(totalMinutes / 1440);
      } else if (totalMinutes % 60 === 0 && totalMinutes >= 60) {
        unit = "hours";
        val = String(totalMinutes / 60);
      } else if (totalMinutes < 60) {
        unit = "minutes";
        val = String(totalMinutes);
      } else {
        if (totalMinutes < 120) {
          unit = "minutes";
          val = String(totalMinutes);
        } else {
          unit = "hours";
          val = String(Number((totalMinutes / 60).toFixed(2)));
        }
      }

      setDurationValue(val);
      setDurationUnit(unit);
      setDurationError(null);

      setScheduleForm({
        startDate: startDateStr,
        startTime: startTimeStr,
        endDate: endDateStr,
        endTime: endTimeStr,
        durationMinutes: totalMinutes,
        durationHours: Number((totalMinutes / 60).toFixed(2)),
        timezone: roundTz,
        purpose: currentRound.purpose || "",
        description: currentRound.description || "",
      });
    }
  }, [currentRound, (hackathon as any)?.timezone]);

  // Handle timezone change -> reformat dates/times for the newly selected timezone
  const handleTimezoneChange = (newTz: string) => {
    setScheduleForm((prev) => {
      const start = parseDateTimeByTimezone(prev.startDate, prev.startTime, prev.timezone);
      const end = parseDateTimeByTimezone(prev.endDate, prev.endTime, prev.timezone);
      if (start && end) {
        return {
          ...prev,
          timezone: newTz,
          startDate: formatDateByTimezone(start, newTz),
          startTime: formatTimeByTimezone(start, newTz),
          endDate: formatDateByTimezone(end, newTz),
          endTime: formatTimeByTimezone(end, newTz),
        };
      }
      return { ...prev, timezone: newTz };
    });
  };

  // Handle duration input change -> auto recalculate end date/time
  const handleDurationInputChange = (valStr: string, unit: "minutes" | "hours" | "days") => {
    setDurationValue(valStr);
    setDurationUnit(unit);

    if (valStr.trim() === "") {
      setDurationError("Duration is required.");
      return;
    }
    const num = Number(valStr);
    if (!Number.isFinite(num)) {
      setDurationError("Duration must be a valid number.");
      return;
    }
    if (num <= 0) {
      setDurationError("Duration must be greater than zero.");
      return;
    }

    setDurationError(null);

    const mult = unit === "minutes" ? 60000 : unit === "hours" ? 3600000 : 86400000;
    const durationMs = Math.round(num * mult);
    const durationMinutes = Math.round(durationMs / 60000);
    const durationHours = Number((durationMs / 3600000).toFixed(4));

    const start = parseDateTimeByTimezone(scheduleForm.startDate, scheduleForm.startTime, scheduleForm.timezone) || new Date();
    const calculatedEnd = new Date(start.getTime() + durationMs);

    setScheduleForm((prev) => ({
      ...prev,
      durationMinutes,
      durationHours,
      endDate: formatDateByTimezone(calculatedEnd, prev.timezone),
      endTime: formatTimeByTimezone(calculatedEnd, prev.timezone),
    }));
  };

  // Handle Start Date or Start Time change -> auto recalculate end date/time using current duration
  const handleStartDateOrTimeChange = (newDate: string, newTime: string) => {
    setScheduleForm((prev) => {
      const next = { ...prev, startDate: newDate, startTime: newTime };
      const start = parseDateTimeByTimezone(newDate, newTime, prev.timezone);
      const num = Number(durationValue);
      if (start && Number.isFinite(num) && num > 0) {
        const mult = durationUnit === "minutes" ? 60000 : durationUnit === "hours" ? 3600000 : 86400000;
        const durationMs = Math.round(num * mult);
        const calculatedEnd = new Date(start.getTime() + durationMs);
        next.endDate = formatDateByTimezone(calculatedEnd, prev.timezone);
        next.endTime = formatTimeByTimezone(calculatedEnd, prev.timezone);
        setDurationError(null);
      }
      return next;
    });
  };

  // Handle manual End Date or End Time change -> calculate effective duration and update input
  const handleEndDateOrTimeChange = (newEndDate: string, newEndTime: string) => {
    setScheduleForm((prev) => {
      const next = { ...prev, endDate: newEndDate, endTime: newEndTime };
      const start = parseDateTimeByTimezone(prev.startDate, prev.startTime, prev.timezone);
      const end = parseDateTimeByTimezone(newEndDate, newEndTime, prev.timezone);

      if (start && end) {
        const diffMs = end.getTime() - start.getTime();
        if (diffMs <= 0) {
          setDurationError("End date and time must be strictly after the start date and time.");
        } else {
          setDurationError(null);
          const totalMin = Math.round(diffMs / 60000);
          next.durationMinutes = totalMin;
          next.durationHours = Number((totalMin / 60).toFixed(4));

          // Sync duration input value and unit
          if (totalMin % 1440 === 0 && totalMin >= 1440) {
            setDurationUnit("days");
            setDurationValue(String(totalMin / 1440));
          } else if (totalMin % 60 === 0 && totalMin >= 60) {
            setDurationUnit("hours");
            setDurationValue(String(totalMin / 60));
          } else if (totalMin < 60) {
            setDurationUnit("minutes");
            setDurationValue(String(totalMin));
          } else {
            if (totalMin < 120) {
              setDurationUnit("minutes");
              setDurationValue(String(totalMin));
            } else {
              setDurationUnit("hours");
              setDurationValue(String(Number((totalMin / 60).toFixed(2))));
            }
          }
        }
      }
      return next;
    });
  };

  // Live Time Window Preview calculation
  const timeWindowPreview = useMemo(() => {
    const start = parseDateTimeByTimezone(scheduleForm.startDate, scheduleForm.startTime, scheduleForm.timezone);
    const end = parseDateTimeByTimezone(scheduleForm.endDate, scheduleForm.endTime, scheduleForm.timezone);

    if (!start || !end) {
      return {
        display: "--:--:--",
        subtitle: "Awaiting valid start and end dates",
        isShort: true,
        isInvalid: false,
      };
    }

    const diffMs = end.getTime() - start.getTime();
    if (diffMs <= 0) {
      return {
        display: "00:00:00",
        subtitle: "Invalid: End time is before or equal to start time",
        isShort: true,
        isInvalid: true,
      };
    }

    const totalSeconds = Math.floor(diffMs / 1000);
    const isShort = totalSeconds < 86400; // Less than 24 hours

    if (isShort) {
      const hrs = Math.floor(totalSeconds / 3600);
      const mins = Math.floor((totalSeconds % 3600) / 60);
      const secs = totalSeconds % 60;
      const display = `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;

      const parts: string[] = [];
      if (hrs > 0) parts.push(`${hrs} hr${hrs > 1 ? "s" : ""}`);
      if (mins > 0) parts.push(`${mins} min${mins > 1 ? "s" : ""}`);
      if (secs > 0 && hrs === 0) parts.push(`${secs} sec${secs > 1 ? "s" : ""}`);

      return {
        display,
        subtitle: parts.length > 0 ? parts.join(" ") : "0s",
        isShort: true,
        isInvalid: false,
      };
    } else {
      const days = Math.floor(totalSeconds / 86400);
      const remSecs = totalSeconds % 86400;
      const hrs = Math.floor(remSecs / 3600);
      const mins = Math.floor((remSecs % 3600) / 60);

      let display = "";
      if (hrs === 0 && mins === 0) {
        display = `${days} Day${days > 1 ? "s" : ""}`;
      } else if (mins === 0) {
        display = `${days}d ${hrs}h`;
      } else {
        display = `${days}d ${hrs}h ${mins}m`;
      }

      const totalHours = Math.floor(totalSeconds / 3600);
      return {
        display,
        subtitle: `${totalHours} Total Hours (${days} day${days > 1 ? "s" : ""} ${hrs}h)`,
        isShort: false,
        isInvalid: false,
      };
    }
  }, [scheduleForm.startDate, scheduleForm.startTime, scheduleForm.endDate, scheduleForm.endTime, scheduleForm.timezone]);

  // Handle Save Schedule
  const handleSaveSchedule = async () => {
    if (!currentRound) return;
    const durationNum = Number(durationValue);
    if (!Number.isFinite(durationNum) || durationNum <= 0) {
      toast("Please provide a valid submission duration greater than zero.", "error");
      return;
    }
    const start = parseDateTimeByTimezone(scheduleForm.startDate, scheduleForm.startTime, scheduleForm.timezone);
    const end = parseDateTimeByTimezone(scheduleForm.endDate, scheduleForm.endTime, scheduleForm.timezone);
    if (!start || !end) {
      toast("Please provide valid start and end dates/times.", "error");
      return;
    }
    if (end.getTime() <= start.getTime()) {
      toast("Round end date/time must be strictly after the start date/time.", "error");
      return;
    }

    try {
      const totalMinutes = Math.round((end.getTime() - start.getTime()) / 60000);
      await updateScheduleMut.mutateAsync({
        roundId: currentRound._id,
        data: {
          startAt: start.toISOString(),
          endAt: end.toISOString(),
          startDate: scheduleForm.startDate,
          startTime: scheduleForm.startTime,
          endDate: scheduleForm.endDate,
          endTime: scheduleForm.endTime,
          durationMinutes: totalMinutes,
          durationHours: Number((totalMinutes / 60).toFixed(4)),
          timezone: scheduleForm.timezone,
          purpose: scheduleForm.purpose,
          description: scheduleForm.description,
        },
      });
      toast(`Schedule saved successfully for Round ${currentRound.roundNumber}!`, "success");
      await refetchRounds();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to save schedule", "error");
    }
  };

  // Toggle Submission Status
  const handleToggleSubmission = async (roundId: string, targetStatus: "open" | "closed") => {
    try {
      await subMut.mutateAsync({ roundId, status: targetStatus });
      toast(
        targetStatus === "open"
          ? `Submissions for Round ${currentRound?.roundNumber || ""} are now OPEN!`
          : `Submissions for Round ${currentRound?.roundNumber || ""} are now CLOSED.`,
        "success"
      );
      await refetchRounds();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to update submission status", "error");
    }
  };

  // Activate Round
  const handleActivateRound = async (roundId: string, title: string) => {
    const durationNum = Number(durationValue);
    if (!Number.isFinite(durationNum) || durationNum <= 0) {
      toast("Please provide a valid submission duration greater than zero.", "error");
      return;
    }
    const start = parseDateTimeByTimezone(scheduleForm.startDate, scheduleForm.startTime, scheduleForm.timezone);
    const end = parseDateTimeByTimezone(scheduleForm.endDate, scheduleForm.endTime, scheduleForm.timezone);
    if (!start || !end) {
      toast("Please provide valid start and end dates/times.", "error");
      return;
    }
    if (end.getTime() <= start.getTime()) {
      toast("Round end date/time must be strictly after the start date/time.", "error");
      return;
    }
    if (end.getTime() <= Date.now()) {
      toast("Round deadline has already passed. Please set a future end date and time before starting.", "error");
      return;
    }

    try {
      // 1. Persist schedule configuration first — manual start opens now if scheduled in the future
      const nowDate = new Date();
      const effectiveStart = start.getTime() > nowDate.getTime() ? nowDate : start;
      const totalMinutes = Math.max(1, Math.round((end.getTime() - effectiveStart.getTime()) / 60000));
      await updateScheduleMut.mutateAsync({
        roundId,
        data: {
          startAt: effectiveStart.toISOString(),
          endAt: end.toISOString(),
          startDate: formatDateByTimezone(effectiveStart, scheduleForm.timezone),
          startTime: formatTimeByTimezone(effectiveStart, scheduleForm.timezone),
          endDate: scheduleForm.endDate,
          endTime: scheduleForm.endTime,
          durationMinutes: totalMinutes,
          durationHours: Number((totalMinutes / 60).toFixed(4)),
          timezone: scheduleForm.timezone,
          purpose: scheduleForm.purpose,
          description: scheduleForm.description,
        },
      });

      // 2. Activate round
      await activateMut.mutateAsync(roundId);
      toast(`Round "${title}" started and activated! Submissions are open.`, "success");
      await refetchRounds();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to activate round", "error");
    }
  };

  // Activation prerequisites and button state logic
  // A round is genuinely active ONLY when it has status === "active" AND a valid activatedAt timestamp
  // from an authorized Start Round action.
  const isRoundActive = currentRound?.status === "active" && Boolean(currentRound?.activatedAt);
  const isRoundCompleted = currentRound?.status === "completed";

  // Check if another round in this hackathon is currently active
  const activeOtherRound = useMemo(() => {
    if (!currentRound) return null;
    return rounds.find((r) => r._id !== currentRound._id && r.status === "active" && Boolean(r.activatedAt)) || null;
  }, [rounds, currentRound]);

  // Check sequential completion: if roundNumber > 1, roundNumber - 1 must be completed
  const prevRound = useMemo(() => {
    if (!currentRound || currentRound.roundNumber <= 1) return null;
    return rounds.find((r) => r.roundNumber === currentRound.roundNumber - 1) || null;
  }, [rounds, currentRound]);

  const isPrevRoundCompleted = !currentRound || currentRound.roundNumber <= 1 || (prevRound ? prevRound.status === "completed" : true);

  // Check valid schedule
  const parsedStart = useMemo(() => {
    return parseDateTimeByTimezone(scheduleForm.startDate, scheduleForm.startTime, scheduleForm.timezone);
  }, [scheduleForm.startDate, scheduleForm.startTime, scheduleForm.timezone]);

  const parsedEnd = useMemo(() => {
    return parseDateTimeByTimezone(scheduleForm.endDate, scheduleForm.endTime, scheduleForm.timezone);
  }, [scheduleForm.endDate, scheduleForm.endTime, scheduleForm.timezone]);

  const isScheduleValid = Boolean(
    parsedStart &&
    parsedEnd &&
    parsedEnd.getTime() > parsedStart.getTime() &&
    !timeWindowPreview.isInvalid &&
    Number(durationValue) > 0
  );

  const isDeadlinePassed = Boolean(parsedEnd && parsedEnd.getTime() <= now);

  const canStartRound = Boolean(
    currentRound &&
    !isRoundActive &&
    !isRoundCompleted &&
    !activeOtherRound &&
    isPrevRoundCompleted &&
    isScheduleValid &&
    !isDeadlinePassed &&
    !activateMut.isPending
  );

  // Explanatory helper text
  const startRoundHelperText = useMemo(() => {
    if (isRoundActive) {
      return `Round ${currentRound?.roundNumber || 1} is currently active. Use the controls above to manage submissions.`;
    }
    if (isRoundCompleted) {
      return `Round ${currentRound?.roundNumber || 1} has been completed.`;
    }
    if (activeOtherRound) {
      return `Round ${activeOtherRound.roundNumber} ("${activeOtherRound.title}") is currently active. Complete it before starting Round ${currentRound?.roundNumber || 1}.`;
    }
    if (!isPrevRoundCompleted && prevRound) {
      return `Round ${prevRound.roundNumber} ("${prevRound.title}") must be completed and finalized before starting Round ${currentRound?.roundNumber || 1}.`;
    }
    if (!isScheduleValid) {
      return "Configure a valid start date, end date, and duration, then save schedule before starting.";
    }
    if (isDeadlinePassed) {
      return "The scheduled end time has already passed. Update the schedule with a future end time.";
    }
    return "Click to activate this round and open student access.";
  }, [
    isRoundActive,
    isRoundCompleted,
    activeOtherRound,
    isPrevRoundCompleted,
    prevRound,
    currentRound,
    isScheduleValid,
    isDeadlinePassed,
  ]);

  // Safe recovery handler: Reset round to upcoming
  const handleResetRound = async () => {
    if (!currentRound) return;
    try {
      await resetRoundMut.mutateAsync({ roundId: currentRound._id, force: true });
      toast(`Round ${currentRound.roundNumber} reset to upcoming. You can now re-schedule and start.`, "success");
      setResetConfirmOpen(false);
      await refetchRounds();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to reset round", "error");
    }
  };

  // Hybrid Round Mode Toggle & Confirmation State
  const [modeConfirmOpen, setModeConfirmOpen] = useState(false);
  const [pendingModeChange, setPendingModeChange] = useState<{
    roundId: string;
    targetMode: "online" | "offline";
    warningMessage?: string;
  } | null>(null);

  const handleToggleRoundMode = async (
    roundId: string,
    targetMode: "online" | "offline",
    confirmed: boolean = false
  ) => {
    try {
      await updateModeMut.mutateAsync({
        roundId,
        data: { roundMode: targetMode, confirmTransition: confirmed },
      });
      toast(`Round mode updated to ${targetMode.toUpperCase()}`, "success");
      setModeConfirmOpen(false);
      setPendingModeChange(null);
    } catch (err: any) {
      if (err?.response?.data?.requiresConfirmation || err?.requiresConfirmation) {
        setPendingModeChange({
          roundId,
          targetMode,
          warningMessage: err?.response?.data?.message || err?.message,
        });
        setModeConfirmOpen(true);
      } else {
        toast(err instanceof Error ? err.message : "Failed to update round mode", "error");
      }
    }
  };

  // Qualification Modal State
  const [qualifyModalOpen, setQualifyModalOpen] = useState(false);
  const [qualifyTargetRound, setQualifyTargetRound] = useState<ReviewRound | null>(null);
  const [ruleType, setRuleType] = useState<"minimum_score" | "top_n" | "top_percentage" | "manual">("minimum_score");
  const [minimumScore, setMinimumScore] = useState<number>(70);
  const [topN, setTopN] = useState<number>(5);
  const [topPercentage, setTopPercentage] = useState<number>(50);

  const handleOpenQualifyModal = (round: ReviewRound) => {
    setQualifyTargetRound(round);
    setQualifyModalOpen(true);
  };

  const handleFinalizeQualify = async () => {
    if (!qualifyTargetRound) return;
    try {
      const res = await qualifyMut.mutateAsync({
        roundId: qualifyTargetRound._id,
        data: {
          ruleType,
          minimumScore: ruleType === "minimum_score" ? Number(minimumScore) : undefined,
          topN: ruleType === "top_n" ? Number(topN) : undefined,
          topPercentage: ruleType === "top_percentage" ? Number(topPercentage) : undefined,
        },
      });
      toast(
        `Round ${res.roundNumber} qualification finalized! ${res.qualifiedCount} teams qualified, ${res.eliminatedCount} eliminated.`,
        "success"
      );
      setQualifyModalOpen(false);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to finalize qualification", "error");
    }
  };

  // Edit Round Details Dialog
  const [editDialogOpen, setEditDialogOpen] = useState(false);
  const [editDetailsForm, setEditDetailsForm] = useState({
    title: "",
    description: "",
    instructions: "",
  });

  const handleOpenEditDialog = () => {
    if (!currentRound) return;
    setEditDetailsForm({
      title: currentRound.title,
      description: currentRound.description || "",
      instructions: currentRound.submissionRequirements?.instructions || "",
    });
    setEditDialogOpen(true);
  };

  const handleSaveRoundDetails = async () => {
    if (!currentRound) return;
    try {
      await updateScheduleMut.mutateAsync({
        roundId: currentRound._id,
        data: {
          description: editDetailsForm.description,
          purpose: editDetailsForm.title,
        },
      });
      toast("Round details updated successfully", "success");
      setEditDialogOpen(false);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to update round details", "error");
    }
  };

  // Submissions list modal state
  const [submissionsModalOpen, setSubmissionsModalOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");

  const filteredTeams = teams.filter((t) => {
    return (
      t.teamName.toLowerCase().includes(searchTerm.toLowerCase()) ||
      String(t.teamNumber).includes(searchTerm)
    );
  });

  return (
    <div className="space-y-6">
      {/* 1. Round Control Center Header Card */}
      <div className="rounded-2xl border-2.5 border-[var(--hackhub-ink)] bg-white p-5 sm:p-6 shadow-[3px_3px_0_var(--hackhub-ink)]">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-bold text-white bg-[#FF6534]">
              Round Control Center
            </span>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-[var(--hackhub-ink)] font-[var(--font-display)] mt-2">
              Round Management
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 mt-0.5 font-medium">
              Control round timing, submissions and qualification.
            </p>
          </div>
          <div>
            <Button
              variant="outline"
              onClick={() => setSubmissionsModalOpen(true)}
              className="border-2 border-[var(--hackhub-ink)] bg-white text-[var(--hackhub-ink)] hover:bg-slate-50 rounded-full font-bold text-xs px-4 py-2 shadow-[2px_2px_0_var(--hackhub-ink)] flex items-center gap-2"
            >
              <Eye className="h-4 w-4 text-[var(--hackhub-ink)]" />
              View All Submissions
            </Button>
          </div>
        </div>
      </div>

      {/* 2. Error and Loading States for Rounds */}
      {roundsError && (
        <div className="p-6 text-center bg-rose-50 rounded-2xl border-2 border-rose-300 shadow-[2px_2px_0_#F43F5E] space-y-2">
          <AlertCircle className="h-6 w-6 text-rose-600 mx-auto" />
          <h3 className="font-bold text-sm text-rose-900">Failed to load review rounds</h3>
          <p className="text-xs text-rose-700 max-w-md mx-auto">
            {roundsErr instanceof Error ? roundsErr.message : "Error connecting to server."}
          </p>
          <Button
            onClick={() => refetchRounds()}
            size="sm"
            className="border-2 border-[var(--hackhub-ink)] bg-white text-[var(--hackhub-ink)] text-xs font-bold"
          >
            Retry
          </Button>
        </div>
      )}

      {/* Dynamic Round Cards (Horizontal) */}
      {roundsLoading ? (
        <div className="p-8 text-center bg-white rounded-2xl border-2 border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)]">
          <Spinner label="Loading configured rounds..." />
        </div>
      ) : rounds.length === 0 && !roundsError ? (
        <div className="p-8 text-center bg-white rounded-2xl border-2 border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)] space-y-2">
          <AlertCircle className="h-8 w-8 text-amber-500 mx-auto" />
          <h3 className="font-bold text-base text-[var(--hackhub-ink)]">No Review Rounds Configured</h3>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            This hackathon does not have review rounds configured yet.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
          {rounds.map((round) => {
            const isSelected = currentRound?._id === round._id;
            const isActive = round.status === "active" && Boolean(round.activatedAt);
            const isUpcoming = round.status === "upcoming" || (round.status as string) === "pending" || (round.status === "active" && !round.activatedAt);
            const isCompleted = round.status === "completed";
            const isAi = round.evaluatorType === "ai";

            return (
              <div
                key={round._id}
                onClick={() => setSelectedRoundId(round._id)}
                className={cn(
                  "p-4 rounded-2xl border-2.5 transition-all cursor-pointer text-left select-none space-y-3.5",
                  isSelected
                    ? "border-[#FF6534] bg-white shadow-[3px_3px_0_#FF6534]"
                    : "border-[var(--hackhub-ink)] bg-white shadow-[2px_2px_0_var(--hackhub-ink)] hover:border-slate-400"
                )}
              >
                {/* Top Row: Icon, Round Num, Title, Status */}
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div
                      className={cn(
                        "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border-2 transition-colors",
                        isSelected
                          ? "border-[#FF6534] bg-orange-50 text-[#FF6534]"
                          : "border-slate-300 bg-slate-50 text-slate-700"
                      )}
                    >
                      {isCompleted ? (
                        <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                      ) : isUpcoming ? (
                        <FileText className="h-4 w-4" />
                      ) : (
                        <Lock className="h-4 w-4" />
                      )}
                    </div>
                    <div>
                      <p className="text-xs font-bold text-[var(--hackhub-ink)]">
                        Round {round.roundNumber}
                      </p>
                      <p className="text-xs text-slate-600 font-semibold truncate max-w-[140px]">
                        {round.title}
                      </p>
                    </div>
                  </div>
                  <div>
                    {isActive ? (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#D1FADF] text-[#027A48] border border-emerald-300">
                        Active
                      </span>
                    ) : isCompleted ? (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#D1E9FF] text-[#175CD3] border border-blue-300">
                        Completed
                      </span>
                    ) : (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#FFEAD5] text-[#B54708] border border-amber-300">
                        Upcoming
                      </span>
                    )}
                  </div>
                </div>

                {/* Evaluator, Delivery Mode & Artifact Info */}
                <div className="space-y-1.5 text-[11px] text-slate-600 font-medium pt-1 border-t border-slate-100">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5">
                      {isAi ? (
                        <Bot className="h-3.5 w-3.5 text-purple-600" />
                      ) : (
                        <Users className="h-3.5 w-3.5 text-indigo-600" />
                      )}
                      <span>{isAi ? "AI Evaluation" : "Human Judge Evaluation"}</span>
                    </div>
                    <span
                      className={cn(
                        "text-[10px] font-bold px-1.5 py-0.5 rounded uppercase tracking-wider",
                        (round.roundMode || "online") === "online"
                          ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                          : "bg-blue-50 text-blue-700 border border-blue-200"
                      )}
                    >
                      {round.roundMode || (hackathon.deliveryMode === "offline" ? "offline" : "online")}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 truncate">
                    <FileText className="h-3.5 w-3.5 text-slate-500" />
                    <span className="truncate">
                      {round.submissionType === "presentation"
                        ? "Approach document / explanation"
                        : round.submissionType === "github" || (round.submissionType as string) === "code" || round.submissionType === "zip"
                        ? "Project ZIP / GitHub link"
                        : round.submissionType === "demo" || round.submissionType === "video"
                        ? "Screen recording / video"
                        : "Artifact link"}
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* 3. Selected Round Details & Control Center Panel */}
      {currentRound && (
        <div className="rounded-2xl border-2.5 border-[var(--hackhub-ink)] bg-white p-6 shadow-[3px_3px_0_var(--hackhub-ink)] space-y-6">
          {/* Header: Title, Mode Badges, Hybrid Toggle, Edit Button, Status Badge */}
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[var(--hackhub-ink)]/10">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border-2 border-[var(--hackhub-ink)] bg-orange-50 text-[#FF6534]">
                <FileText className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-lg font-extrabold text-[var(--hackhub-ink)] font-[var(--font-display)]">
                  Round {currentRound.roundNumber} — {currentRound.title}
                </h2>
                <p className="text-xs text-slate-500 font-medium mt-0.5 max-w-xl">
                  {currentRound.description ||
                    currentRound.submissionRequirements?.instructions ||
                    "Students explain their problem understanding, solution approach, and technical reasoning."}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={cn(
                  "inline-flex items-center px-2.5 py-1 rounded-full text-xs font-bold uppercase tracking-wider border",
                  (currentRound.roundMode || "online") === "online"
                    ? "bg-emerald-50 text-emerald-700 border-emerald-300"
                    : "bg-blue-50 text-blue-700 border-blue-300"
                )}
              >
                {(currentRound.roundMode || (hackathon.deliveryMode === "offline" ? "offline" : "online"))} Mode
              </span>

              {/* Hybrid Mode Switcher */}
              {hackathon.deliveryMode === "hybrid" && (
                <div className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-100 border border-slate-200">
                  <button
                    type="button"
                    onClick={() => handleToggleRoundMode(currentRound._id, "online")}
                    disabled={updateModeMut.isPending || currentRound.roundMode === "online"}
                    className={cn(
                      "px-2 py-1 text-xs font-bold rounded transition-all",
                      (currentRound.roundMode || "online") === "online"
                        ? "bg-[#FF6534] text-white shadow-xs"
                        : "text-slate-600 hover:text-slate-900"
                    )}
                  >
                    Online (AI)
                  </button>
                  <button
                    type="button"
                    onClick={() => handleToggleRoundMode(currentRound._id, "offline")}
                    disabled={updateModeMut.isPending || currentRound.roundMode === "offline"}
                    className={cn(
                      "px-2 py-1 text-xs font-bold rounded transition-all",
                      currentRound.roundMode === "offline"
                        ? "bg-[#175CD3] text-white shadow-xs"
                        : "text-slate-600 hover:text-slate-900"
                    )}
                  >
                    Offline (Judge)
                  </button>
                </div>
              )}

              <Button
                variant="outline"
                onClick={handleOpenEditDialog}
                className="border-2 border-[var(--hackhub-ink)] rounded-full text-xs font-bold px-3 py-1.5 shadow-[1px_1px_0_var(--hackhub-ink)] flex items-center gap-1.5"
              >
                <Edit3 className="h-3.5 w-3.5 text-slate-600" />
                Edit Round Details
              </Button>
              <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-bold bg-[#FFEAD5] text-[#B54708] border border-amber-300">
                Round Status:{" "}
                {isRoundActive
                  ? (activeRoundCountdown?.isScheduled ? "Scheduled" : "Active")
                  : isRoundCompleted
                  ? "Completed"
                  : "Upcoming"}
              </span>
              {isRoundActive && (
                <span
                  className={cn(
                    "inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-mono font-bold border shadow-2xs",
                    activeRoundCountdown?.isScheduled
                      ? "bg-amber-50 text-amber-700 border-amber-300"
                      : activeRoundCountdown?.isClosed
                      ? "bg-rose-50 text-rose-700 border-rose-300"
                      : "bg-[#F0F9FF] text-[#0284C7] border-sky-300"
                  )}
                >
                  <Clock className="h-3.5 w-3.5 animate-pulse" />
                  {activeRoundCountdown?.text || "Active"}
                </span>
              )}
            </div>
          </div>

          {/* Offline Round Notice Banner */}
          {currentRound.roundMode === "offline" && (
            <div className="rounded-xl border-2 border-blue-300 bg-blue-50/70 p-4 text-xs font-medium text-blue-900 flex items-start gap-3 shadow-[1px_1px_0_#93C5FD]">
              <Users className="h-5 w-5 text-blue-700 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold text-sm">Offline Round — In-Person Judging Workflow</p>
                <p className="mt-0.5 text-blue-800">
                  This round is conducted at the physical venue {hackathon.venue ? `(${hackathon.venue})` : ""}.
                  Submissions are inspected on-site by judges who enter criteria scores and results directly into HackHub.
                  Automated AI scoring is not run for offline rounds.
                </p>
              </div>
            </div>
          )}

          {/* Section 1: Schedule & Submission Window */}
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <Calendar className="h-4 w-4 text-[var(--hackhub-ink)]" />
                <h3 className="font-extrabold text-sm text-[var(--hackhub-ink)] font-[var(--font-display)]">
                  Schedule & Submission Window
                </h3>
              </div>
              <div className="flex items-center gap-2">
                <Globe className="h-3.5 w-3.5 text-slate-500 shrink-0" />
                <Label htmlFor="schedule-timezone-select" className="text-[11px] font-bold text-slate-600 whitespace-nowrap">
                  Timezone:
                </Label>
                <select
                  id="schedule-timezone-select"
                  value={scheduleForm.timezone}
                  onChange={(e) => handleTimezoneChange(e.target.value)}
                  className="text-xs font-semibold px-2.5 py-1 rounded-lg border-2 border-[var(--hackhub-ink)]/30 bg-white text-slate-800 shadow-sm focus:outline-none focus:border-[#FF6534]"
                >
                  {getTimezoneOptions().map((tz) => (
                    <option key={tz.value} value={tz.value}>
                      {tz.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* 4 Inputs Grid */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
              <div>
                <Label className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  Start Date
                </Label>
                <Input
                  type="date"
                  value={scheduleForm.startDate}
                  onChange={(e) =>
                    handleStartDateOrTimeChange(e.target.value, scheduleForm.startTime)
                  }
                  className="text-xs mt-1 border-2 border-[var(--hackhub-ink)]/30 rounded-xl"
                />
              </div>
              <div>
                <Label className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  Start Time
                </Label>
                <Input
                  type="time"
                  value={scheduleForm.startTime}
                  onChange={(e) =>
                    handleStartDateOrTimeChange(scheduleForm.startDate, e.target.value)
                  }
                  className="text-xs mt-1 border-2 border-[var(--hackhub-ink)]/30 rounded-xl"
                />
              </div>
              <div>
                <Label className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  End Date
                </Label>
                <Input
                  type="date"
                  value={scheduleForm.endDate}
                  onChange={(e) =>
                    handleEndDateOrTimeChange(e.target.value, scheduleForm.endTime)
                  }
                  className="text-xs mt-1 border-2 border-[var(--hackhub-ink)]/30 rounded-xl"
                />
              </div>
              <div>
                <Label className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  End Time
                </Label>
                <Input
                  type="time"
                  value={scheduleForm.endTime}
                  onChange={(e) =>
                    handleEndDateOrTimeChange(scheduleForm.endDate, e.target.value)
                  }
                  className="text-xs mt-1 border-2 border-[var(--hackhub-ink)]/30 rounded-xl"
                />
              </div>
            </div>

            {/* Flexible Duration Controls & Time Window Preview */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start pt-1">
              <div className="space-y-2">
                <Label htmlFor="submission-duration-input" className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  Submission Duration
                </Label>
                <div className="flex items-center gap-2">
                  <Input
                    id="submission-duration-input"
                    type="number"
                    min="1"
                    step="1"
                    value={durationValue}
                    onChange={(e) => handleDurationInputChange(e.target.value, durationUnit)}
                    className="w-28 text-xs font-semibold border-2 border-[var(--hackhub-ink)]/30 rounded-xl"
                    placeholder="e.g. 10"
                  />
                  <select
                    id="submission-duration-unit"
                    value={durationUnit}
                    onChange={(e) =>
                      handleDurationInputChange(durationValue, e.target.value as "minutes" | "hours" | "days")
                    }
                    className="px-3 py-2 border-2 border-[var(--hackhub-ink)]/30 rounded-xl bg-white text-[var(--hackhub-ink)] text-xs font-semibold focus:outline-hidden"
                  >
                    <option value="minutes">Minutes</option>
                    <option value="hours">Hours</option>
                    <option value="days">Days</option>
                  </select>
                </div>

                {/* Duration Presets Shortcuts */}
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mr-1">
                    Presets:
                  </span>
                  {DURATION_PRESETS.map((p) => {
                    const isSelected =
                      durationValue === String(p.value) && durationUnit === p.unit;
                    return (
                      <button
                        key={`${p.value}-${p.unit}`}
                        type="button"
                        onClick={() => handleDurationInputChange(String(p.value), p.unit)}
                        className={cn(
                          "px-2 py-0.5 rounded-lg text-[10px] font-bold border transition-all cursor-pointer",
                          isSelected
                            ? "bg-[#FF6534] text-white border-[var(--hackhub-ink)] shadow-[1px_1px_0_var(--hackhub-ink)]"
                            : "bg-slate-50 hover:bg-slate-100 text-slate-600 border-slate-200"
                        )}
                      >
                        {p.label}
                      </button>
                    );
                  })}
                </div>

                {durationError && (
                  <p className="text-xs font-semibold text-rose-600 flex items-center gap-1 mt-1">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                    <span>{durationError}</span>
                  </p>
                )}
              </div>

              {/* Time Window Preview Card */}
              <div
                className={cn(
                  "rounded-xl border-2 p-3.5 flex items-center justify-between transition-colors",
                  timeWindowPreview.isInvalid
                    ? "border-rose-300 bg-rose-50/70"
                    : "border-[var(--hackhub-ink)]/20 bg-slate-50"
                )}
              >
                <div className="flex items-center gap-2">
                  <div
                    className={cn(
                      "flex h-8 w-8 items-center justify-center rounded-full",
                      timeWindowPreview.isInvalid
                        ? "bg-rose-100 text-rose-600"
                        : "bg-orange-100 text-[#FF6534]"
                    )}
                  >
                    <Clock className="h-4 w-4" />
                  </div>
                  <div>
                    <span className="text-xs font-bold text-slate-700 block">
                      Time Window Preview
                    </span>
                    <span className="text-[10px] text-blue-700 font-bold font-mono">
                      {getTimezoneLabel(scheduleForm.timezone)}
                    </span>
                  </div>
                </div>
                <div className="text-right">
                  <div
                    className={cn(
                      "font-mono text-lg font-extrabold tracking-wider",
                      timeWindowPreview.isInvalid
                        ? "text-rose-600"
                        : "text-[var(--hackhub-ink)]"
                    )}
                  >
                    {timeWindowPreview.display}
                  </div>
                  <div className="text-[9px] font-bold uppercase tracking-widest text-slate-400">
                    {timeWindowPreview.subtitle}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Section 2: Submission Control */}
          <div className="space-y-3 pt-4 border-t border-[var(--hackhub-ink)]/10">
            <div className="flex items-center gap-2">
              <Lock className="h-4 w-4 text-[var(--hackhub-ink)]" />
              <div>
                <h3 className="font-extrabold text-sm text-[var(--hackhub-ink)] font-[var(--font-display)]">
                  Submission Control
                </h3>
                <p className="text-xs text-slate-500">
                  Enable or disable submissions for this round.
                </p>
              </div>
            </div>

            {/* Two Status Buttons Side-by-Side */}
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                disabled={
                  (currentRound.submissionStatus === "closed" && !activeRoundCountdown?.isScheduled) ||
                  subMut.isPending
                }
                onClick={() => handleToggleSubmission(currentRound._id, "closed")}
                className={cn(
                  "flex items-center justify-center gap-2 py-2.5 rounded-xl border-2 font-bold text-xs transition-all",
                  currentRound.submissionStatus === "closed" && !activeRoundCountdown?.isScheduled
                    ? "border-red-400 bg-red-50 text-red-700 shadow-[2px_2px_0_#F87171]"
                    : "border-slate-300 bg-white text-slate-600 hover:bg-slate-50"
                )}
              >
                <Lock className="h-3.5 w-3.5 text-red-600" />
                Submissions Closed
              </button>

              <button
                type="button"
                disabled={
                  (currentRound.submissionStatus === "open" && !activeRoundCountdown?.isScheduled) ||
                  !isRoundActive ||
                  subMut.isPending
                }
                onClick={() => handleToggleSubmission(currentRound._id, "open")}
                className={cn(
                  "flex items-center justify-center gap-2 py-2.5 rounded-xl border-2 font-bold text-xs transition-all",
                  currentRound.submissionStatus === "open" && !activeRoundCountdown?.isScheduled
                    ? "border-emerald-500 bg-emerald-100 text-emerald-800 shadow-[2px_2px_0_#10B981]"
                    : "border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                )}
              >
                <Play className="h-3.5 w-3.5 text-emerald-600" />
                {activeRoundCountdown?.isScheduled ? "Open Submissions Now" : "Open Submissions"}
              </button>
            </div>

            {/* Scheduled Notice if window has not reached startAt */}
            {activeRoundCountdown?.isScheduled && currentRound.startAt && (
              <p className="text-[11px] font-semibold text-amber-800 bg-amber-50 rounded-xl p-2.5 border-2 border-amber-200 flex items-center gap-2">
                <Clock className="h-4 w-4 text-amber-600 shrink-0" />
                <span>
                  Submissions are scheduled to open on{" "}
                  <strong>{formatDateTimeWithTz(currentRound.startAt, scheduleForm.timezone, true)}</strong> ({activeRoundCountdown.text}).
                </span>
              </p>
            )}

            {/* Separate Action Buttons: Save Schedule & Start Round */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2">
              <Button
                type="button"
                onClick={handleSaveSchedule}
                disabled={updateScheduleMut.isPending}
                className="bg-[#FF6534] hover:bg-[#E55729] text-white border-2 border-[var(--hackhub-ink)] rounded-xl font-bold text-xs sm:text-sm py-2.5 shadow-[2px_2px_0_var(--hackhub-ink)] flex items-center justify-center gap-2"
              >
                {updateScheduleMut.isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Save className="h-4 w-4" />
                )}
                Save Schedule
              </Button>

              <div>
                {isRoundActive ? (
                  <div className="space-y-1.5">
                    <div className="w-full bg-emerald-600 text-white border-2 border-[var(--hackhub-ink)] rounded-xl font-bold text-xs sm:text-sm py-2.5 shadow-[2px_2px_0_var(--hackhub-ink)] flex items-center justify-center gap-2 cursor-default select-none">
                      <Check className="h-4 w-4 text-white stroke-[3]" />
                      ✓ Round {currentRound.roundNumber} Active
                    </div>
                    <div className="text-center">
                      <button
                        type="button"
                        onClick={() => setResetConfirmOpen(true)}
                        className="text-[11px] text-slate-500 hover:text-red-600 underline font-medium transition-colors"
                      >
                        Reset round to upcoming (Recovery)
                      </button>
                    </div>
                  </div>
                ) : (
                  <Button
                    type="button"
                    onClick={() => handleActivateRound(currentRound._id, currentRound.title)}
                    disabled={!canStartRound}
                    className={cn(
                      "w-full rounded-xl font-bold text-xs sm:text-sm py-2.5 flex items-center justify-center gap-2 transition-all",
                      canStartRound
                        ? "bg-[#10B981] hover:bg-[#059669] text-white border-2 border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)] cursor-pointer"
                        : "bg-slate-100 text-slate-400 border-2 border-slate-300 shadow-none cursor-not-allowed opacity-60"
                    )}
                  >
                    {activateMut.isPending ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Play className="h-4 w-4" />
                    )}
                    ▶ Start Round
                  </Button>
                )}
                <p
                  className={cn(
                    "text-[10px] text-center mt-1 leading-tight",
                    isRoundActive
                      ? "text-emerald-700 font-semibold"
                      : canStartRound
                      ? "text-slate-600"
                      : "text-amber-700 font-medium"
                  )}
                >
                  {startRoundHelperText}
                </p>
              </div>
            </div>
          </div>

          {/* Section 3: Qualification Settings */}
          <div className="space-y-3 pt-4 border-t border-[var(--hackhub-ink)]/10">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Trophy className="h-4 w-4 text-[#FF6534]" />
                <div>
                  <h3 className="font-extrabold text-sm text-[var(--hackhub-ink)] font-[var(--font-display)]">
                    Qualification Settings
                  </h3>
                  <p className="text-xs text-slate-500">
                    Configure how teams qualify for the next round.
                  </p>
                </div>
              </div>
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-300">
                <CheckCircle2 className="h-3 w-3 text-emerald-600" />
                Organizer final approval required
              </span>
            </div>

            {/* Alert / Callout Box */}
            <div
              onClick={() => handleOpenQualifyModal(currentRound)}
              className="flex items-center justify-between p-4 rounded-xl border-2 border-[var(--hackhub-ink)]/20 bg-orange-50/50 hover:bg-orange-50 cursor-pointer transition-all shadow-[1px_1px_0_var(--hackhub-ink)]"
            >
              <div className="flex items-start gap-3">
                <AlertTriangle className="h-5 w-5 text-[#FF6534] shrink-0 mt-0.5" />
                <div>
                  <p className="text-xs font-bold text-[var(--hackhub-ink)]">
                    Round{" "}
                    {currentRound.roundNumber + 1 <= rounds.length
                      ? currentRound.roundNumber + 1
                      : currentRound.roundNumber}{" "}
                    unlocks only for qualified teams
                  </p>
                  <p className="text-[11px] text-slate-600 mt-0.5">
                    Teams must meet the evaluation criteria and be approved by the organizer to access
                    Round{" "}
                    {currentRound.roundNumber + 1 <= rounds.length
                      ? currentRound.roundNumber + 1
                      : currentRound.roundNumber}
                    . Click here to finalize advancement decisions.
                  </p>
                </div>
              </div>
              <ChevronRight className="h-5 w-5 text-slate-400 shrink-0 ml-2" />
            </div>
          </div>
        </div>
      )}

      {/* Qualification Finalization Modal */}
      <Dialog
        open={qualifyModalOpen}
        onClose={() => setQualifyModalOpen(false)}
        title={`Finalize Qualification — Round ${qualifyTargetRound?.roundNumber}: ${qualifyTargetRound?.title}`}
        description="Select the qualification rule to evaluate teams and unlock the next round for eligible participants. Non-qualified teams will remain locked out."
      >
        <div className="space-y-4 pt-2">
          <div>
            <label className="block text-xs font-bold text-[#1F2937] mb-1">Qualification Rule</label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setRuleType("minimum_score")}
                className={cn(
                  "p-3 text-left rounded-xl border-2 transition-all",
                  ruleType === "minimum_score"
                    ? "border-[#FF6534] bg-orange-50 shadow-[2px_2px_0_var(--hackhub-ink)]"
                    : "border-slate-200 bg-white hover:bg-slate-50"
                )}
              >
                <div className="font-bold text-xs text-[#1F2937]">Minimum Score</div>
                <div className="text-[11px] text-[#64748B]">Teams meeting or exceeding score advance</div>
              </button>
              <button
                type="button"
                onClick={() => setRuleType("top_n")}
                className={cn(
                  "p-3 text-left rounded-xl border-2 transition-all",
                  ruleType === "top_n"
                    ? "border-[#FF6534] bg-orange-50 shadow-[2px_2px_0_var(--hackhub-ink)]"
                    : "border-slate-200 bg-white hover:bg-slate-50"
                )}
              >
                <div className="font-bold text-xs text-[#1F2937]">Top N Finalists</div>
                <div className="text-[11px] text-[#64748B]">Highest scoring N teams advance</div>
              </button>
              <button
                type="button"
                onClick={() => setRuleType("top_percentage")}
                className={cn(
                  "p-3 text-left rounded-xl border-2 transition-all",
                  ruleType === "top_percentage"
                    ? "border-[#FF6534] bg-orange-50 shadow-[2px_2px_0_var(--hackhub-ink)]"
                    : "border-slate-200 bg-white hover:bg-slate-50"
                )}
              >
                <div className="font-bold text-xs text-[#1F2937]">Top Percentage (%)</div>
                <div className="text-[11px] text-[#64748B]">Top percentile of teams advance</div>
              </button>
              <button
                type="button"
                onClick={() => setRuleType("manual")}
                className={cn(
                  "p-3 text-left rounded-xl border-2 transition-all",
                  ruleType === "manual"
                    ? "border-[#FF6534] bg-orange-50 shadow-[2px_2px_0_var(--hackhub-ink)]"
                    : "border-slate-200 bg-white hover:bg-slate-50"
                )}
              >
                <div className="font-bold text-xs text-[#1F2937]">Manual Decisions</div>
                <div className="text-[11px] text-[#64748B]">Organizer overrides per team</div>
              </button>
            </div>
          </div>

          {ruleType === "minimum_score" && (
            <div>
              <label className="block text-xs font-bold text-[#1F2937] mb-1">
                Minimum Score Threshold (0 - 100)
              </label>
              <Input
                type="number"
                min="0"
                max="100"
                value={minimumScore}
                onChange={(e) => setMinimumScore(Number(e.target.value))}
                className="text-xs border-2 border-[var(--hackhub-ink)]/20"
              />
              <p className="text-[11px] text-[#64748B] mt-1">
                Teams with evaluation score &ge; {minimumScore} will be promoted to the next round.
              </p>
            </div>
          )}

          {ruleType === "top_n" && (
            <div>
              <label className="block text-xs font-bold text-[#1F2937] mb-1">Top N Teams Limit</label>
              <Input
                type="number"
                min="1"
                value={topN}
                onChange={(e) => setTopN(Number(e.target.value))}
                className="text-xs border-2 border-[var(--hackhub-ink)]/20"
              />
              <p className="text-[11px] text-[#64748B] mt-1">
                The top {topN} ranked teams in this round will qualify for the next round.
              </p>
            </div>
          )}

          {ruleType === "top_percentage" && (
            <div>
              <label className="block text-xs font-bold text-[#1F2937] mb-1">Top Percentage (%)</label>
              <Input
                type="number"
                min="1"
                max="100"
                value={topPercentage}
                onChange={(e) => setTopPercentage(Number(e.target.value))}
                className="text-xs border-2 border-[var(--hackhub-ink)]/20"
              />
              <p className="text-[11px] text-[#64748B] mt-1">
                Top {topPercentage}% of participating teams will qualify.
              </p>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-3 border-t border-[var(--hackhub-ink)]/10">
            <Button variant="outline" onClick={() => setQualifyModalOpen(false)}>
              Cancel
            </Button>
            <Button
              className="bg-[#FF6534] hover:bg-[#E55729] text-white font-bold"
              disabled={qualifyMut.isPending}
              onClick={handleFinalizeQualify}
            >
              {qualifyMut.isPending ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin mr-1" /> Finalizing Decisions...
                </>
              ) : (
                <>
                  <Award className="h-3.5 w-3.5 mr-1" /> Finalize & Release Next Round
                </>
              )}
            </Button>
          </div>
        </div>
      </Dialog>

      {/* Edit Round Details Dialog */}
      <Dialog
        open={editDialogOpen}
        onClose={() => setEditDialogOpen(false)}
        title={`Edit Round Details — Round ${currentRound?.roundNumber}`}
        description="Update the round title, description, or instructions presented to students."
      >
        <div className="space-y-4 pt-2">
          <div>
            <Label className="text-xs font-bold">Round Title</Label>
            <Input
              value={editDetailsForm.title}
              onChange={(e) => setEditDetailsForm({ ...editDetailsForm, title: e.target.value })}
              className="text-xs mt-1 border-2 border-[var(--hackhub-ink)]/20"
            />
          </div>
          <div>
            <Label className="text-xs font-bold">Description / Objective</Label>
            <Textarea
              rows={3}
              value={editDetailsForm.description}
              onChange={(e) =>
                setEditDetailsForm({ ...editDetailsForm, description: e.target.value })
              }
              className="text-xs mt-1 border-2 border-[var(--hackhub-ink)]/20"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setEditDialogOpen(false)}>
              Cancel
            </Button>
            <Button
              className="bg-[#FF6534] hover:bg-[#E55729] text-white font-bold"
              disabled={updateScheduleMut.isPending}
              onClick={handleSaveRoundDetails}
            >
              {updateScheduleMut.isPending ? "Saving..." : "Save Details"}
            </Button>
          </div>
        </div>
      </Dialog>

      {/* View All Submissions Dialog / Panel */}
      <Dialog
        open={submissionsModalOpen}
        onClose={() => setSubmissionsModalOpen(false)}
        title="Hackathon Submissions & Team Roster"
        description="All registered teams and their submitted deliverables across configured rounds."
      >
        <div className="space-y-4 pt-2 max-h-[75vh] overflow-y-auto">
          <div className="flex items-center gap-2">
            <Input
              placeholder="Search by team name or number..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="text-xs border-2 border-[var(--hackhub-ink)]/20"
            />
          </div>

          {teamsLoading ? (
            <Spinner label="Loading teams..." />
          ) : filteredTeams.length === 0 ? (
            <p className="text-xs text-slate-500 text-center py-6">No teams match your search.</p>
          ) : (
            <div className="space-y-2">
              {filteredTeams.map((team) => {
                const standing = team.roundStatus?.find(
                  (rs) => rs.roundNumber === currentRound?.roundNumber
                );
                return (
                  <div
                    key={team._id}
                    className="p-3.5 rounded-xl border border-[var(--hackhub-ink)]/20 bg-slate-50 flex items-center justify-between text-xs"
                  >
                    <div>
                      <p className="font-bold text-[var(--hackhub-ink)]">
                        {team.teamName}{" "}
                        <span className="text-[10px] text-slate-500 font-mono">
                          (#{team.teamNumber})
                        </span>
                      </p>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        Current Qualified Round: {team.currentQualifiedRound || 1} &bull; Status:{" "}
                        {team.status}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {standing ? (
                        <span
                          className={cn(
                            "px-2 py-0.5 rounded-full text-[10px] font-bold",
                            standing.status === "qualified"
                              ? "bg-emerald-100 text-emerald-800"
                              : standing.status === "not_qualified"
                              ? "bg-rose-100 text-rose-800"
                              : "bg-amber-100 text-amber-800"
                          )}
                        >
                          Round {standing.roundNumber}: {standing.status} ({standing.score || 0} pts)
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-200 text-slate-600">
                          Pending Submission
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </Dialog>

      {/* Mode Transition Safety Confirmation Modal */}
      <Dialog
        open={modeConfirmOpen}
        onClose={() => {
          setModeConfirmOpen(false);
          setPendingModeChange(null);
        }}
        title="Confirm Delivery Mode Transition"
        description="Verify delivery mode change for this evaluation round."
      >
        <div className="space-y-4 pt-2">
          <div className="flex items-center gap-2.5 text-amber-600 bg-amber-50 p-3 rounded-xl border border-amber-200">
            <AlertTriangle className="h-5 w-5 shrink-0" />
            <p className="text-xs text-amber-900 font-semibold leading-relaxed">
              {pendingModeChange?.warningMessage ||
                "This round already has recorded submissions or evaluations. Changing delivery mode will alter the effective evaluator and result workflow."}
            </p>
          </div>
          <p className="text-xs text-slate-600">
            Are you sure you want to transition Round {currentRound?.roundNumber} from{" "}
            <span className="font-bold">{currentRound?.roundMode?.toUpperCase()}</span> to{" "}
            <span className="font-bold">{pendingModeChange?.targetMode?.toUpperCase()}</span>?
          </p>
          <div className="flex justify-end gap-2.5 pt-2">
            <Button
              variant="outline"
              onClick={() => {
                setModeConfirmOpen(false);
                setPendingModeChange(null);
              }}
              className="text-xs border-2 border-[var(--hackhub-ink)]"
            >
              Cancel
            </Button>
            <Button
              onClick={() => {
                if (pendingModeChange) {
                  handleToggleRoundMode(
                    pendingModeChange.roundId,
                    pendingModeChange.targetMode,
                    true
                  );
                }
              }}
              className="bg-[#FF6534] hover:bg-[#E55729] text-white text-xs border-2 border-[var(--hackhub-ink)] font-bold shadow-[2px_2px_0_var(--hackhub-ink)]"
            >
              Confirm Transition
            </Button>
          </div>
        </div>
      </Dialog>

      {/* Reset Round Confirmation Modal */}
      <Dialog
        open={resetConfirmOpen}
        onClose={() => setResetConfirmOpen(false)}
        title={`Reset Round ${currentRound?.roundNumber} to Upcoming`}
        description="Safe recovery option to return an active round back to upcoming state."
      >
        <div className="space-y-4 pt-2">
          <div className="flex items-center gap-2.5 text-amber-600 bg-amber-50 p-3 rounded-xl border border-amber-200">
            <AlertTriangle className="h-5 w-5 shrink-0" />
            <p className="text-xs text-amber-900 font-semibold leading-relaxed">
              Resetting this round will mark it as upcoming and close submissions. You will be able to re-schedule and re-start the round when ready.
            </p>
          </div>
          <p className="text-xs text-slate-600">
            Are you sure you want to reset <span className="font-bold">Round {currentRound?.roundNumber}: {currentRound?.title}</span>?
          </p>
          <div className="flex justify-end gap-2.5 pt-2">
            <Button
              variant="outline"
              onClick={() => setResetConfirmOpen(false)}
              className="text-xs border-2 border-[var(--hackhub-ink)]"
              disabled={resetRoundMut.isPending}
            >
              Cancel
            </Button>
            <Button
              onClick={handleResetRound}
              disabled={resetRoundMut.isPending}
              className="bg-red-600 hover:bg-red-700 text-white text-xs border-2 border-[var(--hackhub-ink)] font-bold shadow-[2px_2px_0_var(--hackhub-ink)]"
            >
              {resetRoundMut.isPending ? "Resetting..." : "Confirm Reset"}
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
