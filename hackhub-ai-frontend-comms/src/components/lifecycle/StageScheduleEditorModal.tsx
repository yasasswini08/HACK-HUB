import React, { useState, useEffect } from "react";
import {
  Calendar, Clock, AlertTriangle, Layers, Code2, Presentation,
  Sparkles, Gavel, ShieldCheck, Check, X, MapPin, Users, Globe
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import type { Hackathon, ReviewRound } from "@/types";
import {
  toLocalDateTimeInput,
  fromLocalDateTimeInput,
  formatDateByTimezone,
  formatTimeByTimezone,
} from "@/lib/utils";
import { getTimezoneOptions } from "@/lib/timezones";
import type { UnifiedStage } from "./LifecycleCommandCenter";

interface StageScheduleEditorModalProps {
  isOpen: boolean;
  onClose: () => void;
  stage: UnifiedStage | null;
  hackathon: Hackathon;
  rounds?: ReviewRound[];
  onSaveRoundSchedule?: (roundId: string, data: any) => Promise<void>;
  onSaveHackathonSchedule?: (dates: {
    start?: string;
    deadline?: string;
    hackathonStart?: string;
    hackathonEnd?: string;
    reason?: string;
  }) => Promise<void>;
  toast: (msg: string, tone?: "success" | "error" | "info") => void;
}

export function StageScheduleEditorModal({
  isOpen,
  onClose,
  stage,
  hackathon: h,
  rounds,
  onSaveRoundSchedule,
  onSaveHackathonSchedule,
  toast,
}: StageScheduleEditorModalProps) {
  const isRound = Boolean(stage?.rawRound || stage?.id?.startsWith("round_"));
  const rawRound: ReviewRound | undefined = stage?.rawRound;

  // Form states
  const [startInput, setStartInput] = useState("");
  const [endInput, setEndInput] = useState("");
  const [evalStartInput, setEvalStartInput] = useState("");
  const [evalEndInput, setEvalEndInput] = useState("");
  const [resultsAnnounceInput, setResultsAnnounceInput] = useState("");
  const [scheduleReason, setScheduleReason] = useState("");
  const [timezone, setTimezone] = useState("Asia/Kolkata");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [submissionType, setSubmissionType] = useState<string>("github");
  const [evaluatorType, setEvaluatorType] = useState<string>("judge");
  const [roundMode, setRoundMode] = useState<"online" | "offline">("online");
  const [venueDetails, setVenueDetails] = useState("");
  const [advancementPolicy, setAdvancementPolicy] = useState<string>("ai_recommendation_organizer_approval");
  const [finalistCount, setFinalistCount] = useState<number>(10);
  const [isSaving, setIsSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Initialize form values from authoritative stage/round state
  useEffect(() => {
    if (!isOpen || !stage) return;
    setFormError(null);

    const browserTz = typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone : "UTC";
    const initialTz = isRound && rawRound
      ? (rawRound.timezone || (h as any)?.timezone || browserTz || "Asia/Kolkata")
      : ((h as any)?.timezone || browserTz || "Asia/Kolkata");
    setTimezone(initialTz);
    setScheduleReason("");

    if (isRound && rawRound) {
      setTitle(rawRound.title || stage.name);
      setDescription(rawRound.description || rawRound.purpose || stage.description || "");
      setSubmissionType(rawRound.submissionType || "github");
      setEvaluatorType(rawRound.evaluatorType || "judge");
      setRoundMode(rawRound.roundMode || "online");
      setVenueDetails(rawRound.venueDetails || "");
      setAdvancementPolicy(rawRound.advancementPolicy || "ai_recommendation_organizer_approval");
      setFinalistCount(rawRound.finalistCount || 10);

      // Start date resolution
      let startVal = "";
      if (rawRound.startAt) {
        startVal = toLocalDateTimeInput(rawRound.startAt, initialTz);
      } else if (rawRound.startDate) {
        startVal = `${rawRound.startDate}T${rawRound.startTime || "09:00"}`;
      } else if (stage.startDate) {
        startVal = toLocalDateTimeInput(stage.startDate, initialTz);
      } else if (h.hackathonStart) {
        startVal = toLocalDateTimeInput(h.hackathonStart, initialTz);
      }
      setStartInput(startVal);

      // End date resolution
      let endVal = "";
      if (rawRound.endAt) {
        endVal = toLocalDateTimeInput(rawRound.endAt, initialTz);
      } else if (rawRound.deadline) {
        endVal = toLocalDateTimeInput(rawRound.deadline, initialTz);
      } else if (rawRound.endDate) {
        endVal = `${rawRound.endDate}T${rawRound.endTime || "18:00"}`;
      } else if (stage.endDate) {
        endVal = toLocalDateTimeInput(stage.endDate, initialTz);
      } else if (startVal) {
        // Default to startVal + 48 hours
        try {
          const s = new Date(fromLocalDateTimeInput(startVal, initialTz) || "");
          if (!isNaN(s.getTime())) {
            const e = new Date(s.getTime() + 48 * 3600 * 1000);
            endVal = toLocalDateTimeInput(e.toISOString(), initialTz);
          }
        } catch (_) {}
      }
      setEndInput(endVal);
      setEvalStartInput(
        (rawRound as any).evaluationStartAt
          ? toLocalDateTimeInput((rawRound as any).evaluationStartAt, initialTz)
          : (rawRound as any).evaluationStartDate
            ? `${(rawRound as any).evaluationStartDate}T${(rawRound as any).evaluationStartTime || "09:00"}`
            : ""
      );
      setEvalEndInput(
        (rawRound as any).evaluationEndAt
          ? toLocalDateTimeInput((rawRound as any).evaluationEndAt, initialTz)
          : (rawRound as any).evaluationEndDate
            ? `${(rawRound as any).evaluationEndDate}T${(rawRound as any).evaluationEndTime || "18:00"}`
            : ""
      );
      setResultsAnnounceInput(
        (rawRound as any).resultsAnnouncementAt
          ? toLocalDateTimeInput((rawRound as any).resultsAnnouncementAt, initialTz)
          : (rawRound as any).resultsAnnouncementDate
            ? `${(rawRound as any).resultsAnnouncementDate}T${(rawRound as any).resultsAnnouncementTime || "19:00"}`
            : ""
      );
    } else {
      // Non-round stage initialization
      setTitle(stage.name);
      setDescription(stage.description);

      if (stage.id === "registration_open" || stage.id === "registration_closed") {
        setStartInput(toLocalDateTimeInput(h.registrationStartAt, initialTz));
        setEndInput(toLocalDateTimeInput(h.registrationDeadline, initialTz));
      } else if (stage.id === "team_finalization") {
        setStartInput(toLocalDateTimeInput(h.registrationDeadline, initialTz));
        setEndInput(toLocalDateTimeInput(h.hackathonStart, initialTz));
      } else if (stage.id === "hackathon_active") {
        setStartInput(toLocalDateTimeInput(h.hackathonStart, initialTz));
        setEndInput(toLocalDateTimeInput(h.hackathonEnd, initialTz));
      } else if (stage.id === "problem_allocation") {
        setStartInput(toLocalDateTimeInput(stage.startDate || h.hackathonStart, initialTz));
        setEndInput(toLocalDateTimeInput(stage.endDate || h.hackathonEnd, initialTz));
      } else if (stage.id === "results" || stage.id === "completed") {
        setStartInput(toLocalDateTimeInput(h.hackathonEnd, initialTz));
        setEndInput(toLocalDateTimeInput(h.hackathonEnd, initialTz));
      } else {
        setStartInput(toLocalDateTimeInput(stage.startDate, initialTz));
        setEndInput(toLocalDateTimeInput(stage.endDate, initialTz));
      }
    }
  }, [isOpen, stage, rawRound, h, isRound]);

  const handleTimezoneChange = (newTz: string) => {
    const currentTz = timezone;
    setTimezone(newTz);
    if (startInput) {
      const startIso = fromLocalDateTimeInput(startInput, currentTz);
      if (startIso) setStartInput(toLocalDateTimeInput(startIso, newTz));
    }
    if (endInput) {
      const endIso = fromLocalDateTimeInput(endInput, currentTz);
      if (endIso) setEndInput(toLocalDateTimeInput(endIso, newTz));
    }
    if (evalStartInput) {
      const esIso = fromLocalDateTimeInput(evalStartInput, currentTz);
      if (esIso) setEvalStartInput(toLocalDateTimeInput(esIso, newTz));
    }
    if (evalEndInput) {
      const eeIso = fromLocalDateTimeInput(evalEndInput, currentTz);
      if (eeIso) setEvalEndInput(toLocalDateTimeInput(eeIso, newTz));
    }
    if (resultsAnnounceInput) {
      const resIso = fromLocalDateTimeInput(resultsAnnounceInput, currentTz);
      if (resIso) setResultsAnnounceInput(toLocalDateTimeInput(resIso, newTz));
    }
  };

  // Dynamic Duration Calculation
  const derivedDuration = React.useMemo(() => {
    if (!startInput || !endInput) return "—";
    try {
      const startIso = fromLocalDateTimeInput(startInput, timezone);
      const endIso = fromLocalDateTimeInput(endInput, timezone);
      if (!startIso || !endIso) return "—";
      if (stage?.id === "results" || stage?.id === "completed") {
        return "Final Milestone";
      }
      const s = new Date(startIso).getTime();
      const e = new Date(endIso).getTime();
      if (isNaN(s) || isNaN(e) || e <= s) return "Invalid range (end must be after start)";
      const totalMinutes = Math.round((e - s) / (1000 * 60));
      const hours = Math.floor(totalMinutes / 60);
      const minutes = totalMinutes % 60;
      if (hours >= 24) {
        const days = Number((hours / 24).toFixed(1));
        return `${hours} hrs (~${days} days)${minutes > 0 ? ` ${minutes}m` : ""}`;
      }
      return `${hours} hrs${minutes > 0 ? ` ${minutes}m` : ""}`;
    } catch {
      return "—";
    }
  }, [startInput, endInput, timezone, stage?.id]);

  const handleDurationPreset = (hours: number) => {
    if (!startInput) {
      toast("Please set a start date and time first", "info");
      return;
    }
    try {
      const startIso = fromLocalDateTimeInput(startInput, timezone);
      if (!startIso) return;
      const s = new Date(startIso).getTime();
      if (isNaN(s)) return;
      const end = new Date(s + hours * 3600 * 1000);
      setEndInput(toLocalDateTimeInput(end.toISOString(), timezone));
      setFormError(null);
    } catch (_) {}
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stage) return;
    setFormError(null);

    if (!startInput) {
      setFormError("Start date and time is required.");
      return;
    }
    if (!endInput && stage.id !== "results" && stage.id !== "completed") {
      setFormError("End date and time is required.");
      return;
    }

    const isoStart = fromLocalDateTimeInput(startInput, timezone);
    const isoEnd = fromLocalDateTimeInput(endInput, timezone);

    const isMilestone = stage.id === "results" || stage.id === "completed";

    if (!isoStart) {
      setFormError("Please enter a valid start date and time.");
      return;
    }

    if (!isMilestone && isoEnd && new Date(isoStart).getTime() >= new Date(isoEnd).getTime()) {
      setFormError("End date and time must be strictly after start date and time.");
      return;
    }

    if (isRound) {
      if (!title.trim()) {
        setFormError("Round title cannot be empty.");
        return;
      }
      if (roundMode === "offline" && !venueDetails.trim()) {
        setFormError("Please specify venue details for an in-person / offline round.");
        return;
      }
      const evalStartIso = evalStartInput ? fromLocalDateTimeInput(evalStartInput, timezone) : null;
      const evalEndIso = evalEndInput ? fromLocalDateTimeInput(evalEndInput, timezone) : null;
      if (evalStartIso && evalEndIso && new Date(evalEndIso).getTime() <= new Date(evalStartIso).getTime()) {
        setFormError("Evaluation end date and time must be strictly after evaluation start date and time.");
        return;
      }
    }

    setIsSaving(true);
    try {
      if (isRound && rawRound && onSaveRoundSchedule) {
        const evalStartIso = evalStartInput ? fromLocalDateTimeInput(evalStartInput, timezone) : undefined;
        const evalEndIso = evalEndInput ? fromLocalDateTimeInput(evalEndInput, timezone) : undefined;
        const resAnnounceIso = resultsAnnounceInput ? fromLocalDateTimeInput(resultsAnnounceInput, timezone) : undefined;
        const payload: any = {
          startAt: isoStart,
          endAt: isoEnd,
          startDate: formatDateByTimezone(isoStart, timezone),
          startTime: formatTimeByTimezone(isoStart, timezone),
          endDate: isoEnd ? formatDateByTimezone(isoEnd, timezone) : undefined,
          endTime: isoEnd ? formatTimeByTimezone(isoEnd, timezone) : undefined,
          ...(evalStartIso
            ? {
                evaluationStartAt: evalStartIso,
                evaluationStartDate: formatDateByTimezone(evalStartIso, timezone),
                evaluationStartTime: formatTimeByTimezone(evalStartIso, timezone),
              }
            : {}),
          ...(evalEndIso
            ? {
                evaluationEndAt: evalEndIso,
                evaluationEndDate: formatDateByTimezone(evalEndIso, timezone),
                evaluationEndTime: formatTimeByTimezone(evalEndIso, timezone),
              }
            : {}),
          ...(resAnnounceIso
            ? {
                resultsAnnouncementAt: resAnnounceIso,
                resultsAnnouncementDate: formatDateByTimezone(resAnnounceIso, timezone),
                resultsAnnouncementTime: formatTimeByTimezone(resAnnounceIso, timezone),
              }
            : {}),
          reason: scheduleReason.trim() || undefined,
          title: title.trim(),
          purpose: description.trim(),
          description: description.trim(),
          timezone,
          submissionType,
          evaluatorType,
          roundMode,
          venueDetails: roundMode === "offline" ? venueDetails.trim() : "",
          advancementPolicy,
          finalistCount: Number(finalistCount) || 10,
          lastUpdatedAt: (rawRound as any).updatedAt,
        };

        await onSaveRoundSchedule(rawRound._id, payload);
        toast(`${title.trim() || stage.name} schedule updated successfully`, "success");
        onClose();
      } else if (onSaveHackathonSchedule) {
        // Save hackathon-level stage schedule
        const payload: any = {
          reason: `Schedule for ${stage.name} updated by organizer`,
        };

        const isRegAlreadyClosed =
          h.registrationStatus === "closed" ||
          h.registrationOverride === "closed_early" ||
          !["draft", "registration_open"].includes(h.lifecycleStage);

        if (stage.id === "registration_open" || stage.id === "registration_closed") {
          payload.registrationStartAt = isoStart;
          payload.registrationDeadline = isoEnd;
        } else if (stage.id === "team_finalization") {
          if (!isRegAlreadyClosed) {
            payload.registrationDeadline = isoStart;
          }
          payload.hackathonStart = isoEnd;
        } else if (stage.id === "hackathon_active") {
          payload.hackathonStart = isoStart;
          payload.hackathonEnd = isoEnd;
        } else if (stage.id === "problem_allocation") {
          payload.hackathonStart = isoStart;
          if (isoEnd && rounds?.[0]?._id && onSaveRoundSchedule) {
            try {
              await onSaveRoundSchedule(rounds[0]._id, { startAt: isoEnd });
            } catch (_) {}
          }
        } else if (stage.id === "results" || stage.id === "completed") {
          payload.hackathonEnd = isoStart || isoEnd;
        } else {
          payload.hackathonStart = isoStart;
          payload.hackathonEnd = isoEnd;
        }

        await onSaveHackathonSchedule(payload);
        toast(`${stage.name} schedule updated successfully`, "success");
        onClose();
      } else {
        toast("No schedule saving service available", "error");
      }
    } catch (err: any) {
      const msg = err?.response?.data?.message || err?.message || "Failed to save schedule changes";
      setFormError(msg);
      toast(msg, "error");
    } finally {
      setIsSaving(false);
    }
  };

  if (!stage) return null;

  return (
    <Dialog
      open={isOpen}
      onClose={onClose}
      title={`Edit ${stage.name} Schedule`}
      description={`Update authoritative scheduling, duration, deadlines, and round parameters for ${stage.name}.`}
    >
      <form onSubmit={handleSave} className="space-y-4 max-h-[75vh] overflow-y-auto pr-1 text-xs">
        {formError && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-rose-800 flex items-start gap-2.5">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-rose-600" />
            <div>
              <p className="font-bold">Schedule Validation Error</p>
              <p className="text-[11px] mt-0.5">{formError}</p>
            </div>
          </div>
        )}

        {/* Stage Identity Banner */}
        <div className="rounded-xl border border-gray-200 bg-gray-50/70 p-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#FF4D26] text-white">
              <Calendar className="h-4 w-4" />
            </div>
            <div>
              <p className="font-bold text-gray-900">{stage.cardTitle || stage.name}</p>
              <p className="text-[11px] text-gray-500">
                {isRound ? `Configured Review Round #${rawRound?.roundNumber || ""}` : "Hackathon Lifecycle Milestone"}
              </p>
            </div>
          </div>
          <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-[10px] font-bold text-emerald-700 border border-emerald-300">
            {stage.statusBadgeText || "Upcoming"}
          </span>
        </div>

        {/* Round Title & Description (when editing a round) */}
        {isRound && (
          <div className="space-y-3 pt-1">
            <div>
              <Label className="text-[11px] font-bold text-gray-700">Round Title</Label>
              <Input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Round 2 — Technical Presentation"
                className="mt-1 text-xs"
                required
              />
            </div>

            <div>
              <Label className="text-[11px] font-bold text-gray-700">Purpose / Brief</Label>
              <textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={2}
                placeholder="Brief objective and expected outcomes for this round..."
                className="mt-1 w-full rounded-md border border-gray-200 bg-white p-2 text-xs focus:border-[#FF4D26] focus:outline-hidden"
              />
            </div>
          </div>
        )}

        {/* Timezone Selector */}
        <div>
          <Label htmlFor="stage-modal-timezone" className="text-[11px] font-bold text-gray-700 flex items-center gap-1.5">
            <Globe className="h-3.5 w-3.5 text-gray-400" /> Schedule Timezone
          </Label>
          <select
            id="stage-modal-timezone"
            value={timezone}
            onChange={(e) => handleTimezoneChange(e.target.value)}
            className="mt-1 w-full rounded-md border border-gray-200 bg-white px-2.5 py-1.5 text-xs font-medium focus:border-[#FF4D26] focus:outline-hidden"
          >
            {getTimezoneOptions().map((tz) => (
              <option key={tz.value} value={tz.value}>
                {tz.label}
              </option>
            ))}
          </select>
        </div>

        {/* Date & Time Range Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-1">
          <div>
            <Label className="text-[11px] font-bold text-gray-700 flex items-center gap-1.5">
              <Calendar className="h-3.5 w-3.5 text-gray-400" /> Start Date & Time
            </Label>
            <Input
              type="datetime-local"
              value={startInput}
              onChange={(e) => {
                setStartInput(e.target.value);
                setFormError(null);
              }}
              className="mt-1 text-xs"
              required
            />
          </div>

          <div>
            <Label className="text-[11px] font-bold text-gray-700 flex items-center gap-1.5">
              <Calendar className="h-3.5 w-3.5 text-gray-400" /> End Date & Time / Deadline
            </Label>
            <Input
              type="datetime-local"
              value={endInput}
              onChange={(e) => {
                setEndInput(e.target.value);
                setFormError(null);
              }}
              className="mt-1 text-xs"
              required={stage.id !== "results" && stage.id !== "completed"}
            />
          </div>
        </div>

        {/* Calculated Duration & Quick Duration Presets */}
        <div className="rounded-xl border border-gray-200 bg-white p-3 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-gray-600 flex items-center gap-1.5 font-mono uppercase">
              <Clock className="h-3.5 w-3.5 text-gray-400" /> Calculated Duration
            </span>
            <span className="text-xs font-bold text-[#FF4D26] bg-[#FFF5F2] px-2.5 py-0.5 rounded-full border border-[#FFD8CF]">
              {derivedDuration}
            </span>
          </div>

          {/* Quick Presets */}
          <div className="flex items-center gap-1.5 pt-1">
            <span className="text-[10px] text-gray-400 font-bold uppercase mr-1">Presets:</span>
            {[24, 36, 48, 72].map((hrs) => (
              <button
                key={hrs}
                type="button"
                onClick={() => handleDurationPreset(hrs)}
                className="px-2 py-1 text-[10px] font-bold rounded-md border border-gray-200 bg-gray-50 hover:bg-gray-100 text-gray-700 transition-colors"
              >
                {hrs} hrs ({hrs / 24}d)
              </button>
            ))}
          </div>
        </div>

        {/* Evaluation & Results Publication Schedule (for configured rounds) */}
        {isRound && (
          <div className="rounded-xl border border-gray-200 bg-slate-50/70 p-3.5 space-y-3">
            <h5 className="text-[11px] font-bold uppercase tracking-wider text-gray-500 font-mono">
              Evaluation &amp; Results Schedule
            </h5>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <Label className="text-[11px] font-bold text-gray-700">Evaluation Start</Label>
                <Input
                  type="datetime-local"
                  value={evalStartInput}
                  onChange={(e) => {
                    setEvalStartInput(e.target.value);
                    setFormError(null);
                  }}
                  className="mt-1 text-xs bg-white"
                />
              </div>
              <div>
                <Label className="text-[11px] font-bold text-gray-700">Evaluation Deadline</Label>
                <Input
                  type="datetime-local"
                  value={evalEndInput}
                  onChange={(e) => {
                    setEvalEndInput(e.target.value);
                    setFormError(null);
                  }}
                  className="mt-1 text-xs bg-white"
                />
              </div>
              <div>
                <Label className="text-[11px] font-bold text-gray-700">Results Publication</Label>
                <Input
                  type="datetime-local"
                  value={resultsAnnounceInput}
                  onChange={(e) => {
                    setResultsAnnounceInput(e.target.value);
                    setFormError(null);
                  }}
                  className="mt-1 text-xs bg-white"
                />
              </div>
            </div>
            <div>
              <Label className="text-[11px] font-bold text-gray-700">Schedule Revision Reason (Audit Log)</Label>
              <Input
                value={scheduleReason}
                onChange={(e) => setScheduleReason(e.target.value)}
                placeholder="Optional note recorded in lifecycle audit trail..."
                className="mt-1 text-xs bg-white"
              />
            </div>
          </div>
        )}

        {/* Round-Specific Settings (Submission type, evaluator type, delivery mode, eligibility) */}
        {isRound && (
          <div className="space-y-3.5 pt-1 border-t border-gray-100">
            <h5 className="text-[11px] font-bold uppercase tracking-wider text-gray-400 font-mono">
              Stage Configuration & Evaluation Settings
            </h5>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* Submission Type */}
              <div>
                <Label className="text-[11px] font-bold text-gray-700">Submission Type</Label>
                <select
                  value={submissionType}
                  onChange={(e) => setSubmissionType(e.target.value)}
                  className="mt-1 w-full rounded-md border border-gray-200 bg-white px-2.5 py-1.5 text-xs text-gray-800 focus:border-[#FF4D26] focus:outline-hidden"
                >
                  <option value="github">GitHub Repository (Source Code)</option>
                  <option value="video">Video Demonstration (Loom, YouTube)</option>
                  <option value="presentation">Slide Deck Presentation</option>
                  <option value="demo">Live Web Application Demo</option>
                  <option value="document">Technical Document / PDF Report</option>
                  <option value="zip">Source Code Archive (ZIP)</option>
                  <option value="live">Live In-Person Interview</option>
                  <option value="text">Text Abstract / Brief</option>
                </select>
              </div>

              {/* Evaluator Type */}
              <div>
                <Label className="text-[11px] font-bold text-gray-700">Evaluator Type</Label>
                <select
                  value={evaluatorType}
                  onChange={(e) => setEvaluatorType(e.target.value)}
                  className="mt-1 w-full rounded-md border border-gray-200 bg-white px-2.5 py-1.5 text-xs text-gray-800 focus:border-[#FF4D26] focus:outline-hidden"
                >
                  <option value="judge">Human Judges Panel</option>
                  <option value="ai">Autonomous AI Evaluation</option>
                  <option value="hybrid">Hybrid (AI Screening + Human Judges)</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* Round Delivery Mode */}
              <div>
                <Label className="text-[11px] font-bold text-gray-700">Delivery Mode</Label>
                <select
                  value={roundMode}
                  onChange={(e) => setRoundMode(e.target.value as "online" | "offline")}
                  className="mt-1 w-full rounded-md border border-gray-200 bg-white px-2.5 py-1.5 text-xs text-gray-800 focus:border-[#FF4D26] focus:outline-hidden"
                >
                  <option value="online">Online / Virtual Submissions</option>
                  <option value="offline">In-Person / Onsite at Venue</option>
                </select>
              </div>

              {/* Advancing Finalist Count */}
              <div>
                <Label className="text-[11px] font-bold text-gray-700 flex items-center justify-between">
                  <span>Advancing Finalists Limit</span>
                  <span className="text-[10px] text-gray-400 font-normal">Top N teams</span>
                </Label>
                <Input
                  type="number"
                  min={1}
                  max={500}
                  value={finalistCount}
                  onChange={(e) => setFinalistCount(parseInt(e.target.value) || 1)}
                  className="mt-1 text-xs"
                />
              </div>
            </div>

            {/* Offline Venue details if selected */}
            {roundMode === "offline" && (
              <div>
                <Label className="text-[11px] font-bold text-gray-700 flex items-center gap-1.5">
                  <MapPin className="h-3.5 w-3.5 text-gray-400" /> Physical Venue & Hall Details
                </Label>
                <Input
                  value={venueDetails}
                  onChange={(e) => setVenueDetails(e.target.value)}
                  placeholder="e.g. Innovation Hall A, 3rd Floor Seminar Room..."
                  className="mt-1 text-xs"
                  required
                />
              </div>
            )}

            {/* Advancement Policy */}
            <div>
              <Label className="text-[11px] font-bold text-gray-700">Advancement Policy</Label>
              <select
                value={advancementPolicy}
                onChange={(e) => setAdvancementPolicy(e.target.value)}
                className="mt-1 w-full rounded-md border border-gray-200 bg-white px-2.5 py-1.5 text-xs text-gray-800 focus:border-[#FF4D26] focus:outline-hidden"
              >
                <option value="ai_recommendation_organizer_approval">
                  AI Recommendation with Organizer Approval
                </option>
                <option value="manual_selection">
                  Manual Selection by Judges / Organizer
                </option>
                <option value="ai_recommendation">
                  Automatic AI Top-Score Advancement
                </option>
                <option value="human_decision">
                  Human Judges Panel Consensus Only
                </option>
              </select>
            </div>
          </div>
        )}

        {/* Modal Action Controls */}
        <div className="flex items-center justify-between pt-4 border-t border-gray-100">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onClose}
            disabled={isSaving}
          >
            Cancel
          </Button>

          <Button
            type="submit"
            size="sm"
            loading={isSaving}
            className="bg-[#18181B] hover:bg-black text-white px-5"
          >
            Save Changes
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
