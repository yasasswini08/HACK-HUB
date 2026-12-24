import { useState, useEffect, useMemo } from "react";
import { Link } from "react-router-dom";
import {
  Layers,
  Calendar,
  FileCode,
  Award,
  Plus,
  Edit3,
  Play,
  CheckCircle2,
  Lock,
  Unlock,
  Clock,
  Globe,
  Save,
  Loader2,
  AlertCircle,
  AlertTriangle,
  Bot,
  Users,
  FileText,
  ExternalLink,
  Search,
  History,
  Check,
  Shield,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Textarea } from "@/components/ui/Textarea";
import { Select } from "@/components/ui/Select";
import { Spinner } from "@/components/ui/Spinner";
import { Dialog } from "@/components/ui/Dialog";
import { StatusBadge } from "@/components/common/StatusBadge";
import {
  useReviewRounds,
  useCreateReviewRound,
  useUpdateRoundSubmissionStatus,
  useActivateReviewRound,
  useCompleteReviewRound,
  useResetReviewRound,
  useQualifyRound,
  useUpdateRoundSchedule,
  useUpdateRoundDeliveryMode,
  useStartRoundEvaluation,
} from "@/hooks/useReviewRounds";
import { useHackathonTeams } from "@/hooks/useTeams";
import { useHackathonSubmissions } from "@/hooks/useSubmissions";
import { submissionsApi } from "@/api/submissions";
import {
  cn,
  formatDate,
  formatDateByTimezone,
  formatTimeByTimezone,
  parseDateTimeByTimezone,
  formatDateTimeWithTz,
  resolveHackathonTimezone,
  resolveRoundTimezone,
} from "@/lib/utils";
import { getTimezoneOptions, getTimezoneLabel } from "@/lib/timezones";
import type {
  Hackathon,
  ReviewRound,
  RoundType,
  SubmissionType,
  SubmissionVersion,
} from "@/types";
import type { OrganizerWorkspaceSection } from "./OrganizerWorkspaceSidebar";

export type RoundsSubmissionsSubTab =
  | "configuration"
  | "deadlines"
  | "submissions"
  | "qualification";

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

const VALID_ROUNDS_TABS: RoundsSubmissionsSubTab[] = [
  "configuration",
  "deadlines",
  "submissions",
  "qualification",
];

interface RoundsSubmissionsSectionProps {
  hackathon: Hackathon;
  initialTab?: string;
  toast: (msg: string, tone?: "success" | "error" | "info") => void;
  onNavigate?: (section: OrganizerWorkspaceSection, tab?: string) => void;
}

export function RoundsSubmissionsSection({
  hackathon,
  initialTab,
  toast,
  onNavigate,
}: RoundsSubmissionsSectionProps) {
  const [activeTab, setActiveTab] = useState<RoundsSubmissionsSubTab>(
    initialTab && VALID_ROUNDS_TABS.includes(initialTab as RoundsSubmissionsSubTab)
      ? (initialTab as RoundsSubmissionsSubTab)
      : "configuration"
  );

  useEffect(() => {
    if (initialTab && VALID_ROUNDS_TABS.includes(initialTab as RoundsSubmissionsSubTab)) {
      setActiveTab(initialTab as RoundsSubmissionsSubTab);
    }
  }, [initialTab]);

  const {
    data: roundsData,
    isLoading: roundsLoading,
    isError: roundsError,
    error: roundsErr,
    refetch: refetchRounds,
  } = useReviewRounds(hackathon._id);
  const { data: teamsData, isLoading: teamsLoading } = useHackathonTeams(hackathon._id);
  const { data: submissionsData, isLoading: submissionsLoading } = useHackathonSubmissions(hackathon._id);

  const createRoundMut = useCreateReviewRound(hackathon._id);
  const subMut = useUpdateRoundSubmissionStatus(hackathon._id);
  const activateMut = useActivateReviewRound(hackathon._id);
  const completeMut = useCompleteReviewRound(hackathon._id);
  const resetRoundMut = useResetReviewRound(hackathon._id);
  const qualifyMut = useQualifyRound(hackathon._id);
  const updateScheduleMut = useUpdateRoundSchedule(hackathon._id);
  const updateModeMut = useUpdateRoundDeliveryMode(hackathon._id);
  const startEvalMut = useStartRoundEvaluation(hackathon._id);

  const rounds: ReviewRound[] = useMemo(() => {
    if (!roundsData) return [];
    if (Array.isArray(roundsData)) return roundsData;
    if (Array.isArray((roundsData as any).reviewRounds)) return (roundsData as any).reviewRounds;
    if (Array.isArray((roundsData as any).rounds)) return (roundsData as any).rounds;
    if (Array.isArray((roundsData as any).data)) return (roundsData as any).data;
    return [];
  }, [roundsData]);

  const teams = teamsData?.teams || [];
  const submissions = submissionsData?.submissions || [];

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
    evaluationStartDate: "",
    evaluationStartTime: "",
    evaluationEndDate: "",
    evaluationEndTime: "",
    resultsAnnouncementDate: "",
    resultsAnnouncementTime: "",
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

    const text =
      days > 0
        ? `${days}d ${hrs}h ${mins}m ${secs}s remaining`
        : `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")} remaining`;

    return { text, isClosed: false, isExpired: false, isScheduled: false };
  }, [currentRound, now]);

  useEffect(() => {
    if (currentRound) {
      const parseSafeDate = (val: any) => {
        if (!val) return null;
        const d = new Date(val);
        return isNaN(d.getTime()) ? null : d;
      };

      const start = parseSafeDate(currentRound.startAt);
      const end = parseSafeDate(currentRound.endAt || currentRound.deadline);
      const roundTz = resolveRoundTimezone(currentRound.timezone, (hackathon as any)?.timezone);

      // Derive date/time strings strictly from authoritative persisted UTC timestamps without inventing defaults
      const startDateStr = start
        ? formatDateByTimezone(start, roundTz)
        : currentRound.startDate || "";
      const startTimeStr = start
        ? formatTimeByTimezone(start, roundTz)
        : currentRound.startTime || "";

      let totalMinutes = 2880;
      if (start && end && end.getTime() > start.getTime()) {
        totalMinutes = Math.round((end.getTime() - start.getTime()) / 60000);
      } else if (typeof currentRound.durationMinutes === "number" && currentRound.durationMinutes > 0) {
        totalMinutes = currentRound.durationMinutes;
      } else if (typeof currentRound.durationHours === "number" && currentRound.durationHours > 0) {
        totalMinutes = Math.round(currentRound.durationHours * 60);
      }

      const endDateStr = end
        ? formatDateByTimezone(end, roundTz)
        : currentRound.endDate || "";
      const endTimeStr = end
        ? formatTimeByTimezone(end, roundTz)
        : currentRound.endTime || "";

      let unit: "minutes" | "hours" | "days" = "hours";
      let val = "48";
      if (totalMinutes % 1440 === 0 && totalMinutes >= 1440) {
        unit = "days";
        val = String(totalMinutes / 1440);
      } else if (totalMinutes % 60 === 0 && totalMinutes >= 60) {
        unit = "hours";
        val = String(totalMinutes / 60);
      } else if (totalMinutes < 120) {
        unit = "minutes";
        val = String(totalMinutes);
      } else {
        unit = "hours";
        val = String(Number((totalMinutes / 60).toFixed(2)));
      }

      setDurationValue(val);
      setDurationUnit(unit);
      setDurationError(null);

      const crAny = currentRound as any;
      const evalStart = parseSafeDate(crAny.evaluationStartAt);
      const evalEnd = parseSafeDate(crAny.evaluationEndAt);
      const resAnnounce = parseSafeDate(crAny.resultsAnnouncementAt);

      setScheduleForm({
        startDate: startDateStr,
        startTime: startTimeStr,
        endDate: endDateStr,
        endTime: endTimeStr,
        evaluationStartDate: evalStart ? formatDateByTimezone(evalStart, roundTz) : crAny.evaluationStartDate || "",
        evaluationStartTime: evalStart ? formatTimeByTimezone(evalStart, roundTz) : crAny.evaluationStartTime || "",
        evaluationEndDate: evalEnd ? formatDateByTimezone(evalEnd, roundTz) : crAny.evaluationEndDate || "",
        evaluationEndTime: evalEnd ? formatTimeByTimezone(evalEnd, roundTz) : crAny.evaluationEndTime || "",
        resultsAnnouncementDate:
          resAnnounce ? formatDateByTimezone(resAnnounce, roundTz) : crAny.resultsAnnouncementDate || "",
        resultsAnnouncementTime:
          resAnnounce ? formatTimeByTimezone(resAnnounce, roundTz) : crAny.resultsAnnouncementTime || "",
        durationMinutes: totalMinutes,
        durationHours: Number((totalMinutes / 60).toFixed(2)),
        timezone: roundTz,
        purpose: currentRound.purpose || "",
        description: currentRound.description || "",
      });
    }
  }, [currentRound, (hackathon as any)?.timezone]);

  const handleTimezoneChange = (newTz: string) => {
    setScheduleForm((prev) => {
      const start = parseDateTimeByTimezone(prev.startDate, prev.startTime, prev.timezone);
      const end = parseDateTimeByTimezone(prev.endDate, prev.endTime, prev.timezone);
      const evalS = prev.evaluationStartDate
        ? parseDateTimeByTimezone(prev.evaluationStartDate, prev.evaluationStartTime || "00:00", prev.timezone)
        : null;
      const evalE = prev.evaluationEndDate
        ? parseDateTimeByTimezone(prev.evaluationEndDate, prev.evaluationEndTime || "23:59", prev.timezone)
        : null;
      const resA = prev.resultsAnnouncementDate
        ? parseDateTimeByTimezone(prev.resultsAnnouncementDate, prev.resultsAnnouncementTime || "18:00", prev.timezone)
        : null;
      if (start && end) {
        return {
          ...prev,
          timezone: newTz,
          startDate: formatDateByTimezone(start, newTz),
          startTime: formatTimeByTimezone(start, newTz),
          endDate: formatDateByTimezone(end, newTz),
          endTime: formatTimeByTimezone(end, newTz),
          ...(evalS
            ? {
                evaluationStartDate: formatDateByTimezone(evalS, newTz),
                evaluationStartTime: formatTimeByTimezone(evalS, newTz),
              }
            : {}),
          ...(evalE
            ? {
                evaluationEndDate: formatDateByTimezone(evalE, newTz),
                evaluationEndTime: formatTimeByTimezone(evalE, newTz),
              }
            : {}),
          ...(resA
            ? {
                resultsAnnouncementDate: formatDateByTimezone(resA, newTz),
                resultsAnnouncementTime: formatTimeByTimezone(resA, newTz),
              }
            : {}),
        };
      }
      return { ...prev, timezone: newTz };
    });
  };

  const handleDurationInputChange = (valStr: string, unit: "minutes" | "hours" | "days") => {
    setDurationValue(valStr);
    setDurationUnit(unit);

    if (valStr.trim() === "") {
      setDurationError("Duration is required.");
      return;
    }
    const num = Number(valStr);
    if (!Number.isFinite(num) || num <= 0) {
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

          if (totalMin % 1440 === 0 && totalMin >= 1440) {
            setDurationUnit("days");
            setDurationValue(String(totalMin / 1440));
          } else if (totalMin % 60 === 0 && totalMin >= 60) {
            setDurationUnit("hours");
            setDurationValue(String(totalMin / 60));
          } else if (totalMin < 120) {
            setDurationUnit("minutes");
            setDurationValue(String(totalMin));
          } else {
            setDurationUnit("hours");
            setDurationValue(String(Number((totalMin / 60).toFixed(2))));
          }
        }
      }
      return next;
    });
  };

  const timeWindowPreview = useMemo(() => {
    const start = parseDateTimeByTimezone(scheduleForm.startDate, scheduleForm.startTime, scheduleForm.timezone);
    const end = parseDateTimeByTimezone(scheduleForm.endDate, scheduleForm.endTime, scheduleForm.timezone);

    if (!start || !end) {
      return {
        display: "--:--:--",
        subtitle: "Awaiting valid start and end dates",
        isInvalid: false,
      };
    }

    const diffMs = end.getTime() - start.getTime();
    if (diffMs <= 0) {
      return {
        display: "00:00:00",
        subtitle: "Invalid: End time is before or equal to start time",
        isInvalid: true,
      };
    }

    const totalSeconds = Math.floor(diffMs / 1000);
    if (totalSeconds < 86400) {
      const hrs = Math.floor(totalSeconds / 3600);
      const mins = Math.floor((totalSeconds % 3600) / 60);
      const secs = totalSeconds % 60;
      const parts: string[] = [];
      if (hrs > 0) parts.push(`${hrs} hr${hrs > 1 ? "s" : ""}`);
      if (mins > 0) parts.push(`${mins} min${mins > 1 ? "s" : ""}`);
      if (secs > 0 && hrs === 0) parts.push(`${secs} sec${secs > 1 ? "s" : ""}`);
      return {
        display: `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`,
        subtitle: parts.length > 0 ? parts.join(" ") : "0s",
        isInvalid: false,
      };
    }

    const days = Math.floor(totalSeconds / 86400);
    const remSecs = totalSeconds % 86400;
    const hrs = Math.floor(remSecs / 3600);
    const mins = Math.floor((remSecs % 3600) / 60);
    const display =
      hrs === 0 && mins === 0
        ? `${days} Day${days > 1 ? "s" : ""}`
        : mins === 0
        ? `${days}d ${hrs}h`
        : `${days}d ${hrs}h ${mins}m`;
    return {
      display,
      subtitle: `${Math.floor(totalSeconds / 3600)} Total Hours (${days}d ${hrs}h)`,
      isInvalid: false,
    };
  }, [scheduleForm.startDate, scheduleForm.startTime, scheduleForm.endDate, scheduleForm.endTime, scheduleForm.timezone]);

  const parsedStart = useMemo(
    () => parseDateTimeByTimezone(scheduleForm.startDate, scheduleForm.startTime, scheduleForm.timezone),
    [scheduleForm.startDate, scheduleForm.startTime, scheduleForm.timezone]
  );
  const parsedEnd = useMemo(
    () => parseDateTimeByTimezone(scheduleForm.endDate, scheduleForm.endTime, scheduleForm.timezone),
    [scheduleForm.endDate, scheduleForm.endTime, scheduleForm.timezone]
  );

  const isScheduleValid = Boolean(
    parsedStart &&
      parsedEnd &&
      parsedEnd.getTime() > parsedStart.getTime() &&
      !timeWindowPreview.isInvalid &&
      Number(durationValue) > 0
  );
  const isDeadlinePassed = Boolean(parsedEnd && parsedEnd.getTime() <= now);

  const isRoundActive = currentRound?.status === "active" && Boolean(currentRound?.activatedAt);
  const isRoundCompleted = currentRound?.status === "completed";

  const activeOtherRound = useMemo(() => {
    if (!currentRound) return null;
    return rounds.find((r) => r._id !== currentRound._id && r.status === "active" && Boolean(r.activatedAt)) || null;
  }, [rounds, currentRound]);

  const prevRound = useMemo(() => {
    if (!currentRound || currentRound.roundNumber <= 1) return null;
    return rounds.find((r) => r.roundNumber === currentRound.roundNumber - 1) || null;
  }, [rounds, currentRound]);

  const isPrevRoundCompleted =
    !currentRound || currentRound.roundNumber <= 1 || (prevRound ? prevRound.status === "completed" : true);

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

  const startRoundHelperText = useMemo(() => {
    if (isRoundActive) return `Round ${currentRound?.roundNumber || 1} is currently active.`;
    if (isRoundCompleted) return `Round ${currentRound?.roundNumber || 1} has been completed.`;
    if (activeOtherRound) return `Round ${activeOtherRound.roundNumber} is currently active. Complete it first.`;
    if (!isPrevRoundCompleted && prevRound) return `Round ${prevRound.roundNumber} must be completed first.`;
    if (!isScheduleValid) return "Configure a valid schedule in Round Deadlines before starting.";
    if (isDeadlinePassed) return "Round end time has passed. Extend deadline in Round Deadlines first.";
    return "Activate this round and make it accessible to participants.";
  }, [isRoundActive, isRoundCompleted, activeOtherRound, isPrevRoundCompleted, prevRound, currentRound, isScheduleValid, isDeadlinePassed]);

  const [scheduleConfirmOpen, setScheduleConfirmOpen] = useState(false);

  const performSaveSchedule = async () => {
    if (!currentRound) return;
    if (!parsedStart || !parsedEnd) return;
    const parsedEvalStart = scheduleForm.evaluationStartDate
      ? parseDateTimeByTimezone(scheduleForm.evaluationStartDate, scheduleForm.evaluationStartTime || "00:00", scheduleForm.timezone)
      : null;
    const parsedEvalEnd = scheduleForm.evaluationEndDate
      ? parseDateTimeByTimezone(scheduleForm.evaluationEndDate, scheduleForm.evaluationEndTime || "23:59", scheduleForm.timezone)
      : null;
    const parsedResultsAt = scheduleForm.resultsAnnouncementDate
      ? parseDateTimeByTimezone(scheduleForm.resultsAnnouncementDate, scheduleForm.resultsAnnouncementTime || "18:00", scheduleForm.timezone)
      : null;

    try {
      const totalMinutes = Math.round((parsedEnd.getTime() - parsedStart.getTime()) / 60000);
      const res = await updateScheduleMut.mutateAsync({
        roundId: currentRound._id,
        data: {
          startAt: parsedStart.toISOString(),
          endAt: parsedEnd.toISOString(),
          startDate: scheduleForm.startDate,
          startTime: scheduleForm.startTime,
          endDate: scheduleForm.endDate,
          endTime: scheduleForm.endTime,
          ...(parsedEvalStart
            ? {
                evaluationStartAt: parsedEvalStart.toISOString(),
                evaluationStartDate: scheduleForm.evaluationStartDate,
                evaluationStartTime: scheduleForm.evaluationStartTime || "00:00",
              }
            : { evaluationStartAt: "" }),
          ...(parsedEvalEnd
            ? {
                evaluationEndAt: parsedEvalEnd.toISOString(),
                evaluationEndDate: scheduleForm.evaluationEndDate,
                evaluationEndTime: scheduleForm.evaluationEndTime || "23:59",
              }
            : { evaluationEndAt: "" }),
          ...(parsedResultsAt
            ? {
                resultsAnnouncementAt: parsedResultsAt.toISOString(),
                resultsAnnouncementDate: scheduleForm.resultsAnnouncementDate,
                resultsAnnouncementTime: scheduleForm.resultsAnnouncementTime || "18:00",
              }
            : { resultsAnnouncementAt: "" }),
          durationMinutes: totalMinutes,
          durationHours: Number((totalMinutes / 60).toFixed(4)),
          timezone: scheduleForm.timezone,
          purpose: scheduleForm.purpose,
          description: scheduleForm.description,
        },
      });
      setScheduleConfirmOpen(false);
      if (res?.warnings && res.warnings.length > 0) {
        toast(res.warnings[0], "info");
      } else {
        toast(`Schedule saved for Round ${currentRound.roundNumber}!`, "success");
      }
      await refetchRounds();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to save schedule", "error");
    }
  };

  const handleSaveSchedule = async () => {
    if (!currentRound) return;
    const durationNum = Number(durationValue);
    if (!Number.isFinite(durationNum) || durationNum <= 0) {
      return toast("Please provide a valid submission duration greater than zero.", "error");
    }
    if (!parsedStart || !parsedEnd) {
      return toast("Please provide valid start and end dates/times.", "error");
    }
    if (parsedEnd.getTime() <= parsedStart.getTime()) {
      return toast("Round end date/time must be strictly after the start date/time.", "error");
    }

    const parsedEvalStart = scheduleForm.evaluationStartDate
      ? parseDateTimeByTimezone(scheduleForm.evaluationStartDate, scheduleForm.evaluationStartTime || "00:00", scheduleForm.timezone)
      : null;
    const parsedEvalEnd = scheduleForm.evaluationEndDate
      ? parseDateTimeByTimezone(scheduleForm.evaluationEndDate, scheduleForm.evaluationEndTime || "23:59", scheduleForm.timezone)
      : null;
    const parsedResultsAt = scheduleForm.resultsAnnouncementDate
      ? parseDateTimeByTimezone(scheduleForm.resultsAnnouncementDate, scheduleForm.resultsAnnouncementTime || "18:00", scheduleForm.timezone)
      : null;

    if (parsedEvalStart && parsedEvalStart.getTime() < parsedStart.getTime()) {
      return toast("Evaluation start time cannot be earlier than submission start time.", "error");
    }
    if (parsedEvalStart && parsedEvalEnd && parsedEvalEnd.getTime() <= parsedEvalStart.getTime()) {
      return toast("Evaluation end time must be after evaluation start time.", "error");
    }
    if (parsedResultsAt && parsedEvalStart && parsedResultsAt.getTime() < parsedEvalStart.getTime()) {
      return toast("Results announcement time cannot be earlier than evaluation start time.", "error");
    }

    if (isRoundActive || currentRound.submissionStatus === "open" || currentRound.isPublished) {
      setScheduleConfirmOpen(true);
      return;
    }

    await performSaveSchedule();
  };

  const handleStartEvaluation = async (roundId: string, title: string) => {
    try {
      await startEvalMut.mutateAsync(roundId);
      toast(`Evaluation started for "${title}".`, "success");
      await refetchRounds();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to start evaluation", "error");
    }
  };

  const handleActivateRound = async (roundId: string, title: string) => {
    if (!parsedStart || !parsedEnd || parsedEnd.getTime() <= parsedStart.getTime()) {
      return toast("Configure valid round start/end dates in Round Deadlines first.", "error");
    }
    if (parsedEnd.getTime() <= Date.now()) {
      return toast("Round deadline has already passed. Update Round Deadlines first.", "error");
    }

    try {
      const nowDate = new Date();
      const effectiveStart = parsedStart.getTime() > nowDate.getTime() ? nowDate : parsedStart;
      const totalMinutes = Math.round((parsedEnd.getTime() - effectiveStart.getTime()) / 60000);
      await updateScheduleMut.mutateAsync({
        roundId,
        data: {
          startAt: effectiveStart.toISOString(),
          endAt: parsedEnd.toISOString(),
          startDate: formatDateByTimezone(effectiveStart, scheduleForm.timezone),
          startTime: formatTimeByTimezone(effectiveStart, scheduleForm.timezone),
          endDate: scheduleForm.endDate,
          endTime: scheduleForm.endTime,
          durationMinutes: Math.max(1, totalMinutes),
          durationHours: Number((Math.max(1, totalMinutes) / 60).toFixed(4)),
          timezone: scheduleForm.timezone,
          purpose: scheduleForm.purpose,
          description: scheduleForm.description,
        },
      });
      await activateMut.mutateAsync(roundId);
      toast(`Round "${title}" activated and open for submissions!`, "success");
      await refetchRounds();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to activate round", "error");
    }
  };

  const handleCompleteRound = async (roundId: string, title: string) => {
    try {
      await completeMut.mutateAsync(roundId);
      toast(`Round "${title}" marked as completed.`, "success");
      await refetchRounds();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to complete round", "error");
    }
  };

  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);
  const handleResetRound = async () => {
    if (!currentRound) return;
    try {
      await resetRoundMut.mutateAsync({ roundId: currentRound._id, force: true });
      toast(`Round ${currentRound.roundNumber} reset to upcoming.`, "success");
      setResetConfirmOpen(false);
      await refetchRounds();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to reset round", "error");
    }
  };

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

  // Hybrid Mode Toggle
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

  // Edit Round Details Dialog
  const [editDialogOpen, setEditDialogOpen] = useState(false);
  const [editDetailsForm, setEditDetailsForm] = useState({
    title: "",
    description: "",
    submissionType: "github",
    evaluatorType: "hybrid",
    venueDetails: "",
  });

  const handleOpenEditDialog = () => {
    if (!currentRound) return;
    setEditDetailsForm({
      title: currentRound.title,
      description: currentRound.description || "",
      submissionType: currentRound.submissionType || "github",
      evaluatorType: currentRound.evaluatorType || "hybrid",
      venueDetails: currentRound.venueDetails || "",
    });
    setEditDialogOpen(true);
  };

  const handleSaveRoundDetails = async () => {
    if (!currentRound) return;
    if (!editDetailsForm.title.trim()) return toast("Round title is required", "error");
    try {
      await updateScheduleMut.mutateAsync({
        roundId: currentRound._id,
        data: {
          title: editDetailsForm.title.trim(),
          description: editDetailsForm.description.trim(),
          submissionType: editDetailsForm.submissionType,
          evaluatorType: editDetailsForm.evaluatorType,
          venueDetails: editDetailsForm.venueDetails.trim(),
        },
      });
      toast("Round details updated successfully", "success");
      setEditDialogOpen(false);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to update round details", "error");
    }
  };

  // Create Round Dialog
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [createForm, setCreateForm] = useState<{
    title: string;
    roundType: RoundType;
    submissionType: SubmissionType;
    criterionName: string;
    criterionMax: number;
  }>({
    title: "",
    roundType: "code",
    submissionType: "github",
    criterionName: "Technical Implementation & Problem Alignment",
    criterionMax: 100,
  });

  const handleCreateRound = async () => {
    if (!createForm.title.trim()) return toast("Round title is required", "error");
    try {
      const res = await createRoundMut.mutateAsync({
        title: createForm.title.trim(),
        roundType: createForm.roundType,
        submissionType: createForm.submissionType,
        evaluationCriteria: [
          {
            key: createForm.criterionName.toLowerCase().replace(/[^a-z0-9]+/g, "_") || "overall_quality",
            name: createForm.criterionName.trim() || "Overall Quality",
            description: "Core evaluation criterion for this round",
            aiPrompt: `Evaluate the submission on ${createForm.criterionName}.`,
            mandatory: true,
            maxScore: Number(createForm.criterionMax) || 100,
            passingScore: Math.round((Number(createForm.criterionMax) || 100) * 0.4),
          },
        ],
      });
      toast(`Round "${res.reviewRound.title}" created!`, "success");
      setCreateDialogOpen(false);
      setCreateForm({
        title: "",
        roundType: "code",
        submissionType: "github",
        criterionName: "Technical Implementation & Problem Alignment",
        criterionMax: 100,
      });
      setSelectedRoundId(res.reviewRound._id);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to create round", "error");
    }
  };

  // Qualification State
  const [ruleType, setRuleType] = useState<"minimum_score" | "top_n" | "top_percentage" | "manual">("minimum_score");
  const [minimumScore, setMinimumScore] = useState<number>(70);
  const [topN, setTopN] = useState<number>(5);
  const [topPercentage, setTopPercentage] = useState<number>(50);

  const handleFinalizeQualify = async () => {
    if (!currentRound) return;
    try {
      const res = await qualifyMut.mutateAsync({
        roundId: currentRound._id,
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
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to finalize qualification", "error");
    }
  };

  // Submissions Explorer & History
  const [searchTerm, setSearchTerm] = useState("");
  const [historyTeam, setHistoryTeam] = useState<{ id: string; name: string } | null>(null);
  const [historyItems, setHistoryItems] = useState<SubmissionVersion[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  const handleViewHistory = async (teamId: string, teamName: string) => {
    setHistoryTeam({ id: teamId, name: teamName });
    setHistoryLoading(true);
    try {
      const res = await submissionsApi.getHistory(hackathon._id, teamId);
      setHistoryItems(res.history || []);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to load submission history", "error");
      setHistoryItems([]);
    } finally {
      setHistoryLoading(false);
    }
  };

  const filteredTeams = teams.filter(
    (t) =>
      t.teamName.toLowerCase().includes(searchTerm.toLowerCase()) ||
      String(t.teamNumber).includes(searchTerm)
  );

  const tabs: Array<{ id: RoundsSubmissionsSubTab; label: string; icon: typeof Layers }> = [
    { id: "configuration", label: "A. Round Configuration", icon: Layers },
    { id: "deadlines", label: "B. Round Deadlines", icon: Calendar },
    { id: "submissions", label: "C. Submission Management", icon: FileCode },
    { id: "qualification", label: "D. Qualification & Advancement", icon: Award },
  ];

  return (
    <div className="space-y-6">
      {/* Header & Subsection Nav */}
      <div className="rounded-2xl border-2 border-[var(--hackhub-ink)] bg-white p-5 sm:p-6 shadow-[4px_4px_0_var(--hackhub-ink)]">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl border-2 border-[var(--hackhub-ink)] bg-[#E0F2FE] text-[#0284C7] shadow-[2px_2px_0_var(--hackhub-ink)] shrink-0">
              <Layers className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-xl sm:text-2xl font-bold text-[#1F2937] font-[var(--font-display)]">
                Rounds &amp; Submissions
              </h2>
              <p className="text-xs sm:text-sm text-[#64748B]">
                Configure review rounds, manage round deadlines, control submission portals, and qualify teams.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <Badge tone="primary">
              {rounds.length} / {hackathon.numberOfRounds} Rounds
            </Badge>
            {rounds.length < hackathon.numberOfRounds && (
              <Button
                size="sm"
                onClick={() => setCreateDialogOpen(true)}
                className="bg-[#0284C7] hover:bg-[#075985] text-white font-bold text-xs border-2 border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)]"
              >
                <Plus className="h-3.5 w-3.5 mr-1" /> Create Round
              </Button>
            )}
          </div>
        </div>

        {/* Sub-navigation Tabs */}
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
              </button>
            );
          })}
        </div>
      </div>

      {/* Round Cards Selector (Shared across tabs A-D) */}
      {roundsError && (
        <div className="p-6 text-center bg-rose-50 rounded-2xl border-2 border-rose-300 space-y-2">
          <AlertCircle className="h-6 w-6 text-rose-600 mx-auto" />
          <h3 className="font-bold text-sm text-rose-900">Failed to load review rounds</h3>
          <p className="text-xs text-rose-700">{roundsErr instanceof Error ? roundsErr.message : "Server error."}</p>
          <Button onClick={() => refetchRounds()} size="sm" variant="outline">
            Retry
          </Button>
        </div>
      )}

      {roundsLoading ? (
        <div className="p-8 text-center bg-white rounded-2xl border-2 border-[var(--hackhub-ink)]">
          <Spinner label="Loading configured rounds..." />
        </div>
      ) : rounds.length === 0 ? (
        <div className="p-8 text-center bg-white rounded-2xl border-2 border-[var(--hackhub-ink)] space-y-3">
          <AlertCircle className="h-8 w-8 text-amber-500 mx-auto" />
          <h3 className="font-bold text-base text-[var(--hackhub-ink)]">No Review Rounds Configured</h3>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Create your first review round to configure deadlines, open submissions, and track qualification.
          </p>
          <Button size="sm" onClick={() => setCreateDialogOpen(true)}>
            <Plus className="h-4 w-4 mr-1" /> Create First Round
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
          {rounds.map((round) => {
            const isSelected = currentRound?._id === round._id;
            const isActive = round.status === "active" && Boolean(round.activatedAt);
            const isCompleted = round.status === "completed";
            const isAi = round.evaluatorType === "ai";

            return (
              <div
                key={round._id}
                onClick={() => setSelectedRoundId(round._id)}
                className={cn(
                  "p-4 rounded-2xl border-2 transition-all cursor-pointer text-left select-none space-y-2.5",
                  isSelected
                    ? "border-[#FF6534] bg-white shadow-[3px_3px_0_#FF6534]"
                    : "border-[var(--hackhub-ink)] bg-white shadow-[2px_2px_0_var(--hackhub-ink)] hover:border-slate-400"
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div
                      className={cn(
                        "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border-2",
                        isSelected
                          ? "border-[#FF6534] bg-orange-50 text-[#FF6534]"
                          : "border-slate-300 bg-slate-50 text-slate-700"
                      )}
                    >
                      {isCompleted ? (
                        <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                      ) : (
                        <FileText className="h-4 w-4" />
                      )}
                    </div>
                    <div>
                      <p className="text-xs font-bold text-[var(--hackhub-ink)]">Round {round.roundNumber}</p>
                      <p className="text-xs text-slate-600 font-semibold truncate max-w-[145px]">{round.title}</p>
                    </div>
                  </div>
                  <StatusBadge status={isActive ? "active" : isCompleted ? "completed" : "upcoming"} />
                </div>

                <div className="flex items-center justify-between text-[11px] text-slate-600 pt-1 border-t border-slate-100">
                  <span className="flex items-center gap-1">
                    {isAi ? <Bot className="h-3.5 w-3.5 text-purple-600" /> : <Users className="h-3.5 w-3.5 text-indigo-600" />}
                    {round.evaluatorType === "ai" ? "AI" : round.evaluatorType === "judge" ? "Human Judge" : "Hybrid"}
                  </span>
                  <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-slate-100">
                    Submissions: {round.submissionStatus}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ============================================= */}
      {/* A. ROUND CONFIGURATION                        */}
      {/* ============================================= */}
      {activeTab === "configuration" && currentRound && (
        <Card className="border-2 border-[var(--hackhub-ink)] bg-white shadow-[3px_3px_0_var(--hackhub-ink)] rounded-2xl">
          <CardHeader className="border-b border-slate-100 pb-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <CardTitle className="text-lg font-bold text-[#1F2937]">
                  Round {currentRound.roundNumber} — {currentRound.title}
                </CardTitle>
                <CardDescription className="text-xs text-[#64748B] mt-0.5">
                  {currentRound.description || "Configure round identity, delivery mode, evaluator type, and activation state."}
                </CardDescription>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button variant="outline" size="sm" onClick={handleOpenEditDialog} className="border-2 border-[var(--hackhub-ink)] text-xs font-bold">
                  <Edit3 className="h-3.5 w-3.5 mr-1" /> Edit Round Details
                </Button>
                {hackathon.deliveryMode === "hybrid" && (
                  <div className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-100 border border-slate-200">
                    <button
                      type="button"
                      onClick={() => handleToggleRoundMode(currentRound._id, "online")}
                      disabled={updateModeMut.isPending || currentRound.roundMode === "online"}
                      className={cn(
                        "px-2 py-1 text-xs font-bold rounded",
                        (currentRound.roundMode || "online") === "online" ? "bg-[#FF6534] text-white" : "text-slate-600"
                      )}
                    >
                      Online (AI)
                    </button>
                    <button
                      type="button"
                      onClick={() => handleToggleRoundMode(currentRound._id, "offline")}
                      disabled={updateModeMut.isPending || currentRound.roundMode === "offline"}
                      className={cn(
                        "px-2 py-1 text-xs font-bold rounded",
                        currentRound.roundMode === "offline" ? "bg-[#0284C7] text-white" : "text-slate-600"
                      )}
                    >
                      Offline (Judge)
                    </button>
                  </div>
                )}
              </div>
            </div>
          </CardHeader>
          <CardContent className="pt-5 space-y-5">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <span className="text-[10px] font-bold uppercase text-slate-500">Round Sequence</span>
                <p className="font-bold text-[#1F2937] mt-0.5">
                  Round {currentRound.roundNumber} of {rounds.length}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <span className="text-[10px] font-bold uppercase text-slate-500">Submission Type</span>
                <p className="font-bold text-[#1F2937] capitalize mt-0.5">{currentRound.submissionType}</p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <span className="text-[10px] font-bold uppercase text-slate-500">Evaluator Mode</span>
                <p className="font-bold text-[#1F2937] capitalize mt-0.5">{currentRound.evaluatorType || "hybrid"}</p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <span className="text-[10px] font-bold uppercase text-slate-500">Round Status</span>
                <p className="font-bold text-[#1F2937] capitalize mt-0.5">
                  {((currentRound as any).lifecycleState || (isRoundActive ? "active" : isRoundCompleted ? "completed" : "upcoming")).replace(/_/g, " ")}
                </p>
              </div>
            </div>

            {(currentRound as any).lifecycleState === "blocked" && (currentRound as any).blockedReason && (
              <div className="rounded-xl border-2 border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-900 flex items-start gap-2.5">
                <Lock className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold">Round Blocked by Prerequisite</p>
                  <p className="mt-0.5">{(currentRound as any).blockedReason}</p>
                </div>
              </div>
            )}

            {currentRound.roundMode === "offline" && (
              <div className="rounded-xl border-2 border-blue-300 bg-blue-50/70 p-4 text-xs text-blue-900 flex items-start gap-3">
                <Users className="h-5 w-5 text-blue-700 shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold text-sm">Offline Round — In-Person Judging Workflow</p>
                  <p className="mt-0.5">
                    Conducted at {currentRound.venueDetails || hackathon.venue || "venue"}. Judges inspect submissions on-site and enter criteria scores directly.
                  </p>
                </div>
              </div>
            )}

            {/* Activation & Completion Controls */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="text-xs">
                <p className="font-bold text-[#1F2937]">Round Lifecycle Control</p>
                <p className="text-[#64748B] mt-0.5">{startRoundHelperText}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {!isRoundActive && !isRoundCompleted && (
                  <Button
                    type="button"
                    onClick={() => handleActivateRound(currentRound._id, currentRound.title)}
                    disabled={!canStartRound}
                    loading={activateMut.isPending}
                    className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs border-2 border-[var(--hackhub-ink)]"
                  >
                    <Play className="h-3.5 w-3.5 mr-1" /> Activate / Start Round
                  </Button>
                )}
                {isRoundActive && (
                  <>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setResetConfirmOpen(true)}
                      className="text-xs font-bold text-rose-700 border-rose-300 hover:bg-rose-50"
                    >
                      Reset to Upcoming
                    </Button>
                    {(currentRound as any).lifecycleState !== "evaluating" &&
                      (currentRound as any).lifecycleState !== "results_published" && (
                        <Button
                          type="button"
                          variant="outline"
                          loading={startEvalMut.isPending}
                          onClick={() => handleStartEvaluation(currentRound._id, currentRound.title)}
                          className="text-xs font-bold text-[#FF6534] border-[#FF6534] bg-[#FFF5F2] hover:bg-[#FFEAD5]"
                        >
                          <Bot className="h-3.5 w-3.5 mr-1" /> Start Evaluation
                        </Button>
                      )}
                    <Button
                      type="button"
                      loading={completeMut.isPending}
                      onClick={() => handleCompleteRound(currentRound._id, currentRound.title)}
                      className="bg-[#0284C7] hover:bg-[#075985] text-white font-bold text-xs border-2 border-[var(--hackhub-ink)]"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5 mr-1" /> Complete Round
                    </Button>
                  </>
                )}
                {isRoundCompleted && (
                  <Badge tone="success" className="text-xs px-3 py-1">
                    ✓ Round Completed
                  </Badge>
                )}
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* ============================================= */}
      {/* B. ROUND DEADLINES                            */}
      {/* ============================================= */}
      {activeTab === "deadlines" && currentRound && (
        <div className="space-y-6">
          <Card className="border-2 border-[var(--hackhub-ink)] bg-white shadow-[3px_3px_0_var(--hackhub-ink)] rounded-2xl">
            <CardHeader className="border-b border-slate-100 pb-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <CardTitle className="text-base font-bold text-[#1F2937] flex items-center gap-2">
                    <Calendar className="h-4 w-4 text-[#0284C7]" />
                    Round {currentRound.roundNumber} Schedule &amp; Deadlines
                  </CardTitle>
                  <CardDescription className="text-xs text-[#64748B]">
                    Configure round start date, submission deadline, duration presets, and timezone.
                  </CardDescription>
                </div>
                <div className="flex items-center gap-2">
                  <Globe className="h-3.5 w-3.5 text-slate-500 shrink-0" />
                  <Label htmlFor="schedule-tz" className="text-[11px] font-bold text-slate-600">
                    Timezone:
                  </Label>
                  <select
                    id="schedule-tz"
                    value={scheduleForm.timezone}
                    onChange={(e) => handleTimezoneChange(e.target.value)}
                    className="text-xs font-semibold px-2.5 py-1 rounded-lg border-2 border-[var(--hackhub-ink)]/30 bg-white"
                  >
                    {getTimezoneOptions().map((tz) => (
                      <option key={tz.value} value={tz.value}>
                        {tz.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </CardHeader>
            <CardContent className="pt-4 space-y-5">
              {(isRoundActive || currentRound.isPublished) && (
                <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 flex items-start gap-2.5">
                  <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                  <div>
                    <span className="font-bold">Active / Published Schedule Notice:</span> Updating these dates notifies the lifecycle schedule without affecting or invalidating any existing team submissions.
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
                <div>
                  <Label className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Submission Start Date</Label>
                  <Input
                    type="date"
                    value={scheduleForm.startDate}
                    onChange={(e) => handleStartDateOrTimeChange(e.target.value, scheduleForm.startTime)}
                    className="text-xs mt-1"
                  />
                </div>
                <div>
                  <Label className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Submission Start Time</Label>
                  <Input
                    type="time"
                    value={scheduleForm.startTime}
                    onChange={(e) => handleStartDateOrTimeChange(scheduleForm.startDate, e.target.value)}
                    className="text-xs mt-1"
                  />
                </div>
                <div>
                  <Label className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Deadline Date</Label>
                  <Input
                    type="date"
                    value={scheduleForm.endDate}
                    onChange={(e) => handleEndDateOrTimeChange(e.target.value, scheduleForm.endTime)}
                    className="text-xs mt-1"
                  />
                </div>
                <div>
                  <Label className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Deadline Time</Label>
                  <Input
                    type="time"
                    value={scheduleForm.endTime}
                    onChange={(e) => handleEndDateOrTimeChange(scheduleForm.endDate, e.target.value)}
                    className="text-xs mt-1"
                  />
                </div>
              </div>

              {/* Evaluation & Results Schedule Windows */}
              <div className="grid grid-cols-2 md:grid-cols-6 gap-3.5 pt-2 border-t border-slate-100">
                <div>
                  <Label className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Eval Start Date</Label>
                  <Input
                    type="date"
                    value={scheduleForm.evaluationStartDate}
                    onChange={(e) => setScheduleForm((p) => ({ ...p, evaluationStartDate: e.target.value }))}
                    className="text-xs mt-1"
                  />
                </div>
                <div>
                  <Label className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Eval Start Time</Label>
                  <Input
                    type="time"
                    value={scheduleForm.evaluationStartTime}
                    onChange={(e) => setScheduleForm((p) => ({ ...p, evaluationStartTime: e.target.value }))}
                    className="text-xs mt-1"
                  />
                </div>
                <div>
                  <Label className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Eval End Date</Label>
                  <Input
                    type="date"
                    value={scheduleForm.evaluationEndDate}
                    onChange={(e) => setScheduleForm((p) => ({ ...p, evaluationEndDate: e.target.value }))}
                    className="text-xs mt-1"
                  />
                </div>
                <div>
                  <Label className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Eval End Time</Label>
                  <Input
                    type="time"
                    value={scheduleForm.evaluationEndTime}
                    onChange={(e) => setScheduleForm((p) => ({ ...p, evaluationEndTime: e.target.value }))}
                    className="text-xs mt-1"
                  />
                </div>
                <div>
                  <Label className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Results Date</Label>
                  <Input
                    type="date"
                    value={scheduleForm.resultsAnnouncementDate}
                    onChange={(e) => setScheduleForm((p) => ({ ...p, resultsAnnouncementDate: e.target.value }))}
                    className="text-xs mt-1"
                  />
                </div>
                <div>
                  <Label className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Results Time</Label>
                  <Input
                    type="time"
                    value={scheduleForm.resultsAnnouncementTime}
                    onChange={(e) => setScheduleForm((p) => ({ ...p, resultsAnnouncementTime: e.target.value }))}
                    className="text-xs mt-1"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
                <div className="space-y-2">
                  <Label className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    Extension / Duration Calculator
                  </Label>
                  <div className="flex items-center gap-2">
                    <Input
                      type="number"
                      min="1"
                      step="1"
                      value={durationValue}
                      onChange={(e) => handleDurationInputChange(e.target.value, durationUnit)}
                      className="w-28 text-xs font-semibold"
                    />
                    <select
                      value={durationUnit}
                      onChange={(e) =>
                        handleDurationInputChange(durationValue, e.target.value as "minutes" | "hours" | "days")
                      }
                      className="px-3 py-2 border-2 border-[var(--hackhub-ink)]/30 rounded-xl bg-white text-xs font-semibold"
                    >
                      <option value="minutes">Minutes</option>
                      <option value="hours">Hours</option>
                      <option value="days">Days</option>
                    </select>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mr-1">Presets:</span>
                    {DURATION_PRESETS.map((p) => {
                      const isSelected = durationValue === String(p.value) && durationUnit === p.unit;
                      return (
                        <button
                          key={`${p.value}-${p.unit}`}
                          type="button"
                          onClick={() => handleDurationInputChange(String(p.value), p.unit)}
                          className={cn(
                            "px-2 py-0.5 rounded-lg text-[10px] font-bold border",
                            isSelected
                              ? "bg-[#FF6534] text-white border-[var(--hackhub-ink)]"
                              : "bg-slate-50 hover:bg-slate-100 text-slate-600 border-slate-200"
                          )}
                        >
                          {p.label}
                        </button>
                      );
                    })}
                  </div>

                  {durationError && (
                    <p className="text-xs font-semibold text-rose-600 flex items-center gap-1">
                      <AlertCircle className="h-3.5 w-3.5" /> {durationError}
                    </p>
                  )}
                </div>

                <div
                  className={cn(
                    "rounded-xl border-2 p-3.5 flex items-center justify-between",
                    timeWindowPreview.isInvalid ? "border-rose-300 bg-rose-50/70" : "border-slate-200 bg-slate-50"
                  )}
                >
                  <div className="flex items-center gap-2">
                    <Clock className={cn("h-4 w-4", timeWindowPreview.isInvalid ? "text-rose-600" : "text-[#FF6534]")} />
                    <div>
                      <span className="text-xs font-bold text-slate-700 block">Time Window Preview</span>
                      <span className="text-[10px] text-[#0284C7] font-mono font-bold">
                        {getTimezoneLabel(scheduleForm.timezone)}
                      </span>
                    </div>
                  </div>
                  <div className="text-right">
                    <div className={cn("font-mono text-lg font-extrabold", timeWindowPreview.isInvalid ? "text-rose-600" : "text-[#1F2937]")}>
                      {timeWindowPreview.display}
                    </div>
                    <div className="text-[9px] font-bold uppercase text-slate-400">{timeWindowPreview.subtitle}</div>
                  </div>
                </div>
              </div>

              <div className="flex justify-end pt-2 border-t border-slate-100">
                <Button
                  type="button"
                  onClick={handleSaveSchedule}
                  disabled={updateScheduleMut.isPending}
                  className="bg-[#FF6534] hover:bg-[#E55729] text-white border-2 border-[var(--hackhub-ink)] font-bold text-xs shadow-[2px_2px_0_var(--hackhub-ink)]"
                >
                  {updateScheduleMut.isPending ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : <Save className="h-4 w-4 mr-1" />}
                  Save Round Deadline
                </Button>
              </div>
            </CardContent>
          </Card>

          {/* All Rounds Deadlines Overview */}
          <Card className="border-2 border-[var(--hackhub-ink)] bg-white shadow-[3px_3px_0_var(--hackhub-ink)] rounded-2xl overflow-hidden">
            <CardHeader className="border-b border-slate-100 pb-3">
              <CardTitle className="text-sm font-bold text-[#1F2937]">All Rounds Schedule Overview</CardTitle>
            </CardHeader>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase text-slate-600">
                  <tr>
                    <th className="py-2.5 px-4">Round</th>
                    <th className="py-2.5 px-4">Starts</th>
                    <th className="py-2.5 px-4">Deadline</th>
                    <th className="py-2.5 px-4">Evaluation</th>
                    <th className="py-2.5 px-4">Results</th>
                    <th className="py-2.5 px-4">Lifecycle</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rounds.map((r) => {
                    const rAny = r as any;
                    const rowTz = resolveRoundTimezone(rAny.timezone, (hackathon as any)?.timezone);
                    return (
                    <tr key={r._id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-4 font-bold text-[#1F2937]">
                        Round {r.roundNumber}: {r.title}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-slate-600">
                        {r.startAt ? formatDate(r.startAt, true, rowTz) : "Not Configured"}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-slate-600">
                        {r.endAt || r.deadline ? formatDate(r.endAt || r.deadline!, true, rowTz) : "Not Configured"}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-slate-600">
                        {rAny.evaluationStartAt ? formatDate(rAny.evaluationStartAt, true, rowTz) : "After close"}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-slate-600">
                        {rAny.resultsAnnouncementAt ? formatDate(rAny.resultsAnnouncementAt, true, rowTz) : r.isPublished ? "Published" : "TBD"}
                      </td>
                      <td className="py-2.5 px-4">
                        <StatusBadge status={rAny.lifecycleState || r.status} />
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {/* ============================================= */}
      {/* C. SUBMISSION MANAGEMENT                      */}
      {/* ============================================= */}
      {activeTab === "submissions" && currentRound && (
        <div className="space-y-6">
          {/* Submission Portal Control Card */}
          <Card className="border-2 border-[var(--hackhub-ink)] bg-white shadow-[3px_3px_0_var(--hackhub-ink)] rounded-2xl">
            <CardHeader className="border-b border-slate-100 pb-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <CardTitle className="text-base font-bold text-[#1F2937] flex items-center gap-2">
                  <Lock className="h-4 w-4 text-[#0284C7]" />
                  Round {currentRound.roundNumber} Submission Portal
                </CardTitle>
                <CardDescription className="text-xs text-[#64748B]">
                  Open or close submissions for Round {currentRound.roundNumber}. Round must be active to open submissions.
                </CardDescription>
              </div>
              {activeRoundCountdown && (
                <Badge tone={activeRoundCountdown.isClosed ? "danger" : "primary"} className="font-mono text-xs">
                  {activeRoundCountdown.text}
                </Badge>
              )}
            </CardHeader>
            <CardContent className="pt-4 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
                  <Lock className="h-3.5 w-3.5 text-red-600" /> Close Submissions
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
                  <Unlock className="h-3.5 w-3.5 text-emerald-600" />
                  {activeRoundCountdown?.isScheduled ? "Open Submissions Now" : "Open Submissions"}
                </button>
              </div>

              {activeRoundCountdown?.isScheduled && currentRound.startAt && (
                <p className="text-[11px] font-semibold text-amber-800 bg-amber-50 rounded-xl p-2.5 border border-amber-200 flex items-center gap-2">
                  <Clock className="h-4 w-4 text-amber-600 shrink-0" />
                  <span>
                    Scheduled to open on{" "}
                    <strong>{formatDateTimeWithTz(currentRound.startAt, scheduleForm.timezone, true)}</strong>.
                  </span>
                </p>
              )}

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-bold text-[#1F2937]">Mode &amp; Required Files:</span>
                  <Badge tone="primary" className="uppercase text-[10px]">
                    {currentRound.submissionType}
                  </Badge>
                  {currentRound.submissionRequirements?.github && <Badge tone="muted">GitHub Repo</Badge>}
                  {currentRound.submissionRequirements?.demo && <Badge tone="muted">Live Demo</Badge>}
                  {currentRound.submissionRequirements?.video && <Badge tone="muted">Video</Badge>}
                  {currentRound.submissionRequirements?.presentation && <Badge tone="muted">Slides / Deck</Badge>}
                </div>
                <Link
                  to={`/organizer/hackathons/${hackathon._id}/screening`}
                  className="text-xs font-bold text-[#0284C7] hover:underline flex items-center gap-1"
                >
                  Open Screening Center <ExternalLink className="h-3 w-3" />
                </Link>
              </div>
            </CardContent>
          </Card>

          {/* Submissions Explorer */}
          <Card className="border-2 border-[var(--hackhub-ink)] bg-white shadow-[3px_3px_0_var(--hackhub-ink)] rounded-2xl overflow-hidden">
            <CardHeader className="border-b border-slate-100 pb-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <CardTitle className="text-base font-bold text-[#1F2937]">
                  Team Submissions &amp; History ({submissions.length} submitted)
                </CardTitle>
                <CardDescription className="text-xs text-[#64748B]">
                  Inspect deliverables, links, and submission version history across teams.
                </CardDescription>
              </div>
              <div className="relative w-full sm:w-64">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
                <Input
                  placeholder="Search team..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="pl-8 text-xs h-9"
                />
              </div>
            </CardHeader>
            <CardContent className="p-0">
              {teamsLoading || submissionsLoading ? (
                <div className="p-6">
                  <Spinner label="Loading team submissions..." />
                </div>
              ) : filteredTeams.length === 0 ? (
                <p className="text-xs text-slate-500 text-center py-8">No teams match your search.</p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {filteredTeams.map((team) => {
                    const sub = submissions.find((s) => {
                      const subTeamId = typeof s.team === "string" ? s.team : (s.team as any)?._id;
                      return subTeamId === team._id;
                    });
                    const roundSub = sub?.roundSubmissions?.find(
                      (rs) => rs.roundNumber === currentRound.roundNumber
                    );
                    const displayTitle = roundSub?.title || sub?.title;
                    const githubLink = roundSub?.githubLink || sub?.githubLink;
                    const demoLink = roundSub?.demoLink || sub?.demoLink;
                    const presLink = roundSub?.presentationLink || sub?.presentationLink;
                    const presFile = roundSub?.presentationFile?.fileId
                      ? roundSub.presentationFile
                      : sub?.presentationFile;

                    return (
                      <div key={team._id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 text-xs">
                        <div className="space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-bold text-sm text-[#1F2937]">{team.teamName}</span>
                            <span className="text-[11px] font-mono text-slate-400">#{team.teamNumber}</span>
                            {sub ? (
                              <StatusBadge status={roundSub?.status || sub.status} />
                            ) : (
                              <Badge tone="warning">No Submission</Badge>
                            )}
                          </div>
                          {displayTitle && <p className="font-medium text-slate-700">{displayTitle}</p>}
                          <div className="flex flex-wrap items-center gap-2 pt-0.5">
                            {presFile?.fileId && (
                              <button
                                type="button"
                                onClick={async () => {
                                  const blob = await submissionsApi.fetchSubmissionFileBlob(hackathon._id, presFile.fileId, "download");
                                  const url = URL.createObjectURL(blob);
                                  const a = document.createElement("a");
                                  a.href = url;
                                  a.download = presFile.originalName;
                                  document.body.appendChild(a);
                                  a.click();
                                  a.remove();
                                  setTimeout(() => URL.revokeObjectURL(url), 1000);
                                }}
                                className="inline-flex items-center gap-1 rounded bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-200"
                              >
                                <FileText className="h-3 w-3" /> {presFile.originalName}
                              </button>
                            )}
                            {githubLink && (
                              <a href={githubLink} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-200">
                                <ExternalLink className="h-3 w-3" /> GitHub
                              </a>
                            )}
                            {demoLink && (
                              <a href={demoLink} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-200">
                                <ExternalLink className="h-3 w-3" /> Demo
                              </a>
                            )}
                            {presLink && (
                              <a href={presLink} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-200">
                                <ExternalLink className="h-3 w-3" /> Slides
                              </a>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {sub && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => handleViewHistory(team._id, team.teamName)}
                              className="text-xs font-bold"
                            >
                              <History className="h-3.5 w-3.5 mr-1" /> History (v{sub.version || 1})
                            </Button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* ============================================= */}
      {/* D. QUALIFICATION & ADVANCEMENT                */}
      {/* ============================================= */}
      {activeTab === "qualification" && currentRound && (
        <div className="space-y-6">
          <Card className="border-2 border-[var(--hackhub-ink)] bg-white shadow-[3px_3px_0_var(--hackhub-ink)] rounded-2xl">
            <CardHeader className="border-b border-slate-100 pb-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <CardTitle className="text-base font-bold text-[#1F2937] flex items-center gap-2">
                  <Award className="h-4 w-4 text-[#FF6534]" />
                  Round {currentRound.roundNumber} Qualification &amp; Advancement
                </CardTitle>
                <CardDescription className="text-xs text-[#64748B]">
                  Apply a qualification rule to promote eligible teams to the next round.
                </CardDescription>
              </div>
              {onNavigate && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => onNavigate("results-finalists", "results")}
                  className="text-xs font-bold border-2 border-[var(--hackhub-ink)]"
                >
                  Open Individual Team Decisions
                </Button>
              )}
            </CardHeader>
            <CardContent className="pt-4 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                {(
                  [
                    { id: "minimum_score", title: "Minimum Score", desc: "Teams meeting score threshold advance" },
                    { id: "top_n", title: "Top N Finalists", desc: "Highest scoring N teams advance" },
                    { id: "top_percentage", title: "Top Percentage (%)", desc: "Top percentile of teams advance" },
                    { id: "manual", title: "Manual Decisions", desc: "Use explicit per-team decisions" },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setRuleType(opt.id)}
                    className={cn(
                      "p-3 text-left rounded-xl border-2 transition-all",
                      ruleType === opt.id
                        ? "border-[#FF6534] bg-orange-50 shadow-[2px_2px_0_var(--hackhub-ink)]"
                        : "border-slate-200 bg-white hover:bg-slate-50"
                    )}
                  >
                    <div className="font-bold text-xs text-[#1F2937]">{opt.title}</div>
                    <div className="text-[11px] text-[#64748B] mt-0.5">{opt.desc}</div>
                  </button>
                ))}
              </div>

              {ruleType === "minimum_score" && (
                <div className="max-w-xs space-y-1">
                  <Label className="text-xs font-bold">Minimum Score Threshold (0 – 100)</Label>
                  <Input
                    type="number"
                    min="0"
                    max="100"
                    value={minimumScore}
                    onChange={(e) => setMinimumScore(Number(e.target.value))}
                  />
                </div>
              )}

              {ruleType === "top_n" && (
                <div className="max-w-xs space-y-1">
                  <Label className="text-xs font-bold">Top N Teams Limit</Label>
                  <Input
                    type="number"
                    min="1"
                    value={topN}
                    onChange={(e) => setTopN(Number(e.target.value))}
                  />
                </div>
              )}

              {ruleType === "top_percentage" && (
                <div className="max-w-xs space-y-1">
                  <Label className="text-xs font-bold">Top Percentage (%)</Label>
                  <Input
                    type="number"
                    min="1"
                    max="100"
                    value={topPercentage}
                    onChange={(e) => setTopPercentage(Number(e.target.value))}
                  />
                </div>
              )}

              <div className="rounded-xl bg-[#F0F9FF] border border-[#BAE6FD] p-3 text-xs text-[#0369A1] flex items-center gap-2">
                <Shield className="h-4 w-4 text-[#0284C7] shrink-0" />
                <span>
                  Organizer final approval required: non-qualified teams remain locked out of subsequent rounds.
                </span>
              </div>

              <div className="flex justify-end">
                <Button
                  type="button"
                  onClick={handleFinalizeQualify}
                  loading={qualifyMut.isPending}
                  className="bg-[#FF6534] hover:bg-[#E55729] text-white font-bold border-2 border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)]"
                >
                  <Check className="h-4 w-4 mr-1" /> Finalise Round {currentRound.roundNumber} Qualification
                </Button>
              </div>
            </CardContent>
          </Card>

          {/* Team Round Qualification Status Table */}
          <Card className="border-2 border-[var(--hackhub-ink)] bg-white shadow-[3px_3px_0_var(--hackhub-ink)] rounded-2xl overflow-hidden">
            <CardHeader className="border-b border-slate-100 pb-3">
              <CardTitle className="text-sm font-bold text-[#1F2937]">
                Team Qualification Standing — Round {currentRound.roundNumber}
              </CardTitle>
            </CardHeader>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase text-slate-600">
                  <tr>
                    <th className="py-2.5 px-4">Team</th>
                    <th className="py-2.5 px-4">Qualified Round</th>
                    <th className="py-2.5 px-4">Round Score</th>
                    <th className="py-2.5 px-4">Qualification Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {teams.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-6 text-center text-slate-500">
                        No teams available.
                      </td>
                    </tr>
                  ) : (
                    teams.map((t) => {
                      const standing = t.roundStatus?.find((rs) => rs.roundNumber === currentRound.roundNumber);
                      return (
                        <tr key={t._id} className="hover:bg-slate-50/70">
                          <td className="py-2.5 px-4 font-bold text-[#1F2937]">
                            {t.teamName} <span className="font-mono text-slate-400">#{t.teamNumber}</span>
                          </td>
                          <td className="py-2.5 px-4 font-mono">Round {t.currentQualifiedRound || 1}</td>
                          <td className="py-2.5 px-4 font-mono font-bold">
                            {standing?.score !== undefined ? `${standing.score}/100` : "—"}
                          </td>
                          <td className="py-2.5 px-4">
                            {standing?.status === "qualified" ? (
                              <Badge tone="success">Qualified</Badge>
                            ) : standing?.status === "not_qualified" ? (
                              <Badge tone="danger">Not Qualified</Badge>
                            ) : standing?.status === "disqualified" ? (
                              <Badge tone="danger">Disqualified</Badge>
                            ) : (
                              <Badge tone="warning">Pending</Badge>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {/* ============================================= */}
      {/* DIALOGS                                       */}
      {/* ============================================= */}
      <Dialog
        open={createDialogOpen}
        onClose={() => setCreateDialogOpen(false)}
        title="Create New Review Round"
        description={`Configure Round ${rounds.length + 1} of ${hackathon.numberOfRounds}.`}
      >
        <div className="space-y-4 pt-2 text-xs">
          <div>
            <Label className="text-xs font-bold">Round Title *</Label>
            <Input
              value={createForm.title}
              onChange={(e) => setCreateForm({ ...createForm, title: e.target.value })}
              placeholder="e.g. Prototype & Demo Round"
              className="mt-1"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label className="text-xs font-bold">Round Type</Label>
              <Select
                value={createForm.roundType}
                onChange={(e) => setCreateForm({ ...createForm, roundType: e.target.value as RoundType })}
                className="mt-1"
              >
                <option value="preliminary">Preliminary</option>
                <option value="code">Code</option>
                <option value="demo">Demo</option>
                <option value="presentation">Presentation</option>
                <option value="final">Final</option>
              </Select>
            </div>
            <div>
              <Label className="text-xs font-bold">Submission Format</Label>
              <Select
                value={createForm.submissionType}
                onChange={(e) => setCreateForm({ ...createForm, submissionType: e.target.value as SubmissionType })}
                className="mt-1"
              >
                <option value="github">GitHub Repository</option>
                <option value="presentation">Presentation / Slides</option>
                <option value="demo">Live Demo</option>
                <option value="video">Video Walkthrough</option>
                <option value="document">Document</option>
                <option value="zip">ZIP Archive</option>
              </Select>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2">
              <Label className="text-xs font-bold">Initial Evaluation Criterion</Label>
              <Input
                value={createForm.criterionName}
                onChange={(e) => setCreateForm({ ...createForm, criterionName: e.target.value })}
                className="mt-1"
              />
            </div>
            <div>
              <Label className="text-xs font-bold">Max Score</Label>
              <Input
                type="number"
                min={1}
                value={createForm.criterionMax}
                onChange={(e) => setCreateForm({ ...createForm, criterionMax: Number(e.target.value) || 100 })}
                className="mt-1"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setCreateDialogOpen(false)}>
              Cancel
            </Button>
            <Button loading={createRoundMut.isPending} onClick={handleCreateRound}>
              Create Round
            </Button>
          </div>
        </div>
      </Dialog>

      <Dialog
        open={editDialogOpen}
        onClose={() => setEditDialogOpen(false)}
        title={`Edit Round Details — Round ${currentRound?.roundNumber}`}
      >
        <div className="space-y-4 pt-2 text-xs">
          <div>
            <Label className="text-xs font-bold">Round Title</Label>
            <Input
              value={editDetailsForm.title}
              onChange={(e) => setEditDetailsForm({ ...editDetailsForm, title: e.target.value })}
              className="mt-1"
            />
          </div>
          <div>
            <Label className="text-xs font-bold">Description / Objective</Label>
            <Textarea
              rows={3}
              value={editDetailsForm.description}
              onChange={(e) => setEditDetailsForm({ ...editDetailsForm, description: e.target.value })}
              className="mt-1"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label className="text-xs font-bold">Submission Format</Label>
              <Select
                value={editDetailsForm.submissionType}
                onChange={(e) => setEditDetailsForm({ ...editDetailsForm, submissionType: e.target.value })}
                className="mt-1"
              >
                <option value="github">GitHub Repository</option>
                <option value="presentation">Presentation</option>
                <option value="demo">Live Demo</option>
                <option value="video">Video</option>
                <option value="document">Document</option>
                <option value="zip">ZIP Archive</option>
              </Select>
            </div>
            <div>
              <Label className="text-xs font-bold">Evaluator Type</Label>
              <Select
                value={editDetailsForm.evaluatorType}
                onChange={(e) => setEditDetailsForm({ ...editDetailsForm, evaluatorType: e.target.value })}
                className="mt-1"
              >
                <option value="hybrid">Hybrid (AI + Judge)</option>
                <option value="ai">AI Evaluation</option>
                <option value="judge">Human Judges</option>
              </Select>
            </div>
          </div>
          {currentRound?.roundMode === "offline" && (
            <div>
              <Label className="text-xs font-bold">Venue Details</Label>
              <Input
                value={editDetailsForm.venueDetails}
                onChange={(e) => setEditDetailsForm({ ...editDetailsForm, venueDetails: e.target.value })}
                className="mt-1"
              />
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setEditDialogOpen(false)}>
              Cancel
            </Button>
            <Button loading={updateScheduleMut.isPending} onClick={handleSaveRoundDetails}>
              Save Details
            </Button>
          </div>
        </div>
      </Dialog>

      <Dialog
        open={modeConfirmOpen}
        onClose={() => {
          setModeConfirmOpen(false);
          setPendingModeChange(null);
        }}
        title="Confirm Delivery Mode Transition"
      >
        <div className="space-y-4 pt-2 text-xs">
          <div className="flex items-center gap-2.5 text-amber-800 bg-amber-50 p-3 rounded-xl border border-amber-200">
            <AlertTriangle className="h-5 w-5 shrink-0" />
            <p className="font-semibold">
              {pendingModeChange?.warningMessage ||
                "This round already has recorded submissions or evaluations. Confirm changing delivery mode."}
            </p>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setModeConfirmOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={() =>
                pendingModeChange &&
                handleToggleRoundMode(pendingModeChange.roundId, pendingModeChange.targetMode, true)
              }
            >
              Confirm Transition
            </Button>
          </div>
        </div>
      </Dialog>

      <Dialog
        open={scheduleConfirmOpen}
        onClose={() => setScheduleConfirmOpen(false)}
        title={`Confirm Schedule Update — Round ${currentRound?.roundNumber}`}
      >
        <div className="space-y-4 pt-2 text-xs">
          <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-amber-900">
            <p className="font-bold">Round {currentRound?.roundNumber} is already active or published.</p>
            <p className="mt-1">
              Updating the schedule will immediately synchronize Organizer Overview, Student Dashboard countdowns, and automated timers, and notify affected teams. All existing submissions and version history remain intact.
            </p>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setScheduleConfirmOpen(false)}>
              Cancel
            </Button>
            <Button
              loading={updateScheduleMut.isPending}
              onClick={performSaveSchedule}
              className="bg-[#FF6534] hover:bg-[#E55729] text-white border-2 border-[var(--hackhub-ink)]"
            >
              Confirm Schedule Update
            </Button>
          </div>
        </div>
      </Dialog>

      <Dialog
        open={resetConfirmOpen}
        onClose={() => setResetConfirmOpen(false)}
        title={`Reset Round ${currentRound?.roundNumber} to Upcoming`}
      >
        <div className="space-y-4 pt-2 text-xs">
          <p className="text-slate-600">
            Resetting Round {currentRound?.roundNumber} will mark it as upcoming and close submissions so you can re-schedule and re-start it.
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setResetConfirmOpen(false)}>
              Cancel
            </Button>
            <Button variant="danger" loading={resetRoundMut.isPending} onClick={handleResetRound}>
              Confirm Reset
            </Button>
          </div>
        </div>
      </Dialog>

      <Dialog
        open={Boolean(historyTeam)}
        onClose={() => setHistoryTeam(null)}
        title={`Submission History — ${historyTeam?.name || ""}`}
      >
        <div className="space-y-3 pt-2 max-h-[60vh] overflow-y-auto text-xs">
          {historyLoading ? (
            <Spinner label="Loading version history..." />
          ) : historyItems.length === 0 ? (
            <p className="text-slate-500 text-center py-6">No version history recorded.</p>
          ) : (
            <div className="divide-y divide-slate-200 rounded-xl border border-slate-200">
              {historyItems.map((item) => (
                <div key={item._id} className="p-3 space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-[#1F2937]">
                      Version {item.version} — {item.title}
                    </span>
                    <span className="font-mono text-[10px] text-slate-400">
                      {formatDate(item.archivedAt, true)}
                    </span>
                  </div>
                  <p className="text-slate-600 line-clamp-2">{item.description}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </Dialog>
    </div>
  );
}
