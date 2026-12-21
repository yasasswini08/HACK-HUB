import { useState, useEffect } from "react";
import {
  Calendar,
  Clock,
  Check,
  X,
  AlertTriangle,
  Lock,
  RotateCcw,
  Sparkles,
} from "lucide-react";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Badge } from "@/components/ui/Badge";
import { useUpdateHackathon } from "@/hooks/useHackathons";
import {
  toLocalDateTimeInput,
  fromLocalDateTimeInput,
  formatDate,
  computeRegistrationStatus,
  resolveHackathonTimezone,
} from "@/lib/utils";
import type { Hackathon } from "@/types";

interface HackathonScheduleCardProps {
  hackathon: Hackathon;
  toast: (msg: string, tone?: "success" | "error" | "info") => void;
  className?: string;
}

export function HackathonScheduleCard({
  hackathon,
  toast,
  className = "",
}: HackathonScheduleCardProps) {
  const updateHackathonMut = useUpdateHackathon(hackathon._id);

  const [isEditing, setIsEditing] = useState(false);
  const [regStartInput, setRegStartInput] = useState("");
  const [regEndInput, setRegEndInput] = useState("");
  const [hackStartInput, setHackStartInput] = useState("");
  const [hackEndInput, setHackEndInput] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const effectiveTimezone = resolveHackathonTimezone((hackathon as any)?.timezone);
  const liveRegStatus = computeRegistrationStatus(hackathon);

  // Sync inputs whenever the hackathon changes or when toggling edit mode
  useEffect(() => {
    if (!isEditing) {
      setRegStartInput(toLocalDateTimeInput(hackathon.registrationStartAt, effectiveTimezone));
      setRegEndInput(toLocalDateTimeInput(hackathon.registrationDeadline, effectiveTimezone));
      setHackStartInput(toLocalDateTimeInput(hackathon.hackathonStart, effectiveTimezone));
      setHackEndInput(toLocalDateTimeInput(hackathon.hackathonEnd, effectiveTimezone));
      setErrorMsg(null);
    }
  }, [hackathon, isEditing, effectiveTimezone]);

  const isCompleted = hackathon.lifecycleStage === "completed";
  const isRegLocked = ["evaluation", "results"].includes(hackathon.lifecycleStage);

  const handleStartEdit = () => {
    if (isCompleted) {
      toast("Schedule cannot be edited: hackathon is already completed.", "error");
      return;
    }
    setRegStartInput(toLocalDateTimeInput(hackathon.registrationStartAt, effectiveTimezone));
    setRegEndInput(toLocalDateTimeInput(hackathon.registrationDeadline, effectiveTimezone));
    setHackStartInput(toLocalDateTimeInput(hackathon.hackathonStart, effectiveTimezone));
    setHackEndInput(toLocalDateTimeInput(hackathon.hackathonEnd, effectiveTimezone));
    setErrorMsg(null);
    setIsEditing(true);
  };

  const handleCancelEdit = () => {
    setRegStartInput(toLocalDateTimeInput(hackathon.registrationStartAt, effectiveTimezone));
    setRegEndInput(toLocalDateTimeInput(hackathon.registrationDeadline, effectiveTimezone));
    setHackStartInput(toLocalDateTimeInput(hackathon.hackathonStart, effectiveTimezone));
    setHackEndInput(toLocalDateTimeInput(hackathon.hackathonEnd, effectiveTimezone));
    setErrorMsg(null);
    setIsEditing(false);
    toast("Unsaved schedule edits discarded", "info");
  };

  const handleSaveSchedule = async () => {
    setErrorMsg(null);

    if (!regStartInput || !regEndInput || !hackStartInput || !hackEndInput) {
      const msg = "All 4 schedule dates are required (Registration Start, Deadline, Hackathon Start, End).";
      setErrorMsg(msg);
      toast(msg, "error");
      return;
    }

    const regStartIso = fromLocalDateTimeInput(regStartInput, effectiveTimezone);
    const regEndIso = fromLocalDateTimeInput(regEndInput, effectiveTimezone);
    const hackStartIso = fromLocalDateTimeInput(hackStartInput, effectiveTimezone);
    const hackEndIso = fromLocalDateTimeInput(hackEndInput, effectiveTimezone);

    if (!regStartIso || !regEndIso || !hackStartIso || !hackEndIso) {
      const msg = "Please enter valid dates and times for all schedule fields.";
      setErrorMsg(msg);
      toast(msg, "error");
      return;
    }

    const regStartDate = new Date(regStartIso);
    const regEndDate = new Date(regEndIso);
    const hackStartDate = new Date(hackStartIso);
    const hackEndDate = new Date(hackEndIso);

    if (regStartDate >= regEndDate) {
      const msg = "Registration start must precede registration deadline.";
      setErrorMsg(msg);
      toast(msg, "error");
      return;
    }

    const isRegAlreadyClosed =
      liveRegStatus === "closed" ||
      hackathon.registrationOverride === "closed_early" ||
      !["draft", "registration_open"].includes(hackathon.lifecycleStage);

    if (!isRegAlreadyClosed && regEndDate > hackStartDate) {
      const msg = "Registration deadline must be on or before hackathon start time.";
      setErrorMsg(msg);
      toast(msg, "error");
      return;
    }

    if (hackStartDate >= hackEndDate) {
      const msg = "Hackathon start must precede hackathon end.";
      setErrorMsg(msg);
      toast(msg, "error");
      return;
    }

    try {
      const effectiveRegEndIso = isRegAlreadyClosed && regEndDate > hackStartDate ? hackStartIso : regEndIso;
      await updateHackathonMut.mutateAsync({
        registrationStartAt: regStartIso,
        registrationDeadline: effectiveRegEndIso,
        hackathonStart: hackStartIso,
        hackathonEnd: hackEndIso,
        timezone: effectiveTimezone,
        reason: "Hackathon schedule dates updated by organizer",
      });
      toast("Hackathon schedule updated successfully", "success");
      setIsEditing(false);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : "Failed to save schedule changes.";
      setErrorMsg(errMsg);
      toast(errMsg, "error");
    }
  };

  return (
    <Card className={`border-2 border-[var(--hackhub-ink)] shadow-[3px_3px_0_var(--hackhub-ink)] bg-white ${className}`}>
      <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between pb-3 gap-2 border-b border-gray-100">
        <div>
          <div className="flex items-center gap-2">
            <div className="p-1.5 rounded-lg bg-[#E0F2FE] text-[#0284C7] border border-[#BAE6FD]">
              <Calendar className="h-4 w-4" />
            </div>
            <CardTitle className="text-base font-bold text-[#1F2937]">
              Hackathon Schedule &amp; Deadlines
            </CardTitle>
            {isEditing && (
              <Badge tone="warning" className="text-[10px] font-bold py-0.5 px-2">
                Editing
              </Badge>
            )}
          </div>
          <CardDescription className="text-xs text-[#64748B] mt-1">
            Configure official registration window and hackathon start/end duration.
          </CardDescription>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          {!isEditing ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={handleStartEdit}
              disabled={isCompleted}
              className="border-2 border-[var(--hackhub-ink)] text-xs font-bold text-[#1F2937] hover:bg-[#F0F9FF] shadow-[2px_2px_0_var(--hackhub-ink)] active:translate-y-0.5"
            >
              <Calendar className="h-3.5 w-3.5 text-[#0284C7] mr-1.5" />
              Edit Dates
            </Button>
          ) : (
            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={handleCancelEdit}
                disabled={updateHackathonMut.isPending}
                className="text-xs font-bold text-gray-700 border-gray-300 hover:bg-gray-100"
              >
                <X className="h-3.5 w-3.5 mr-1 text-gray-500" />
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={handleSaveSchedule}
                loading={updateHackathonMut.isPending}
                disabled={updateHackathonMut.isPending}
                className="border-2 border-[var(--hackhub-ink)] bg-[#0284C7] text-white hover:bg-[#0369A1] shadow-[2px_2px_0_var(--hackhub-ink)] text-xs font-bold active:translate-y-0.5"
              >
                <Check className="h-3.5 w-3.5 mr-1" />
                Save Changes
              </Button>
            </div>
          )}
        </div>
      </CardHeader>

      <CardContent className="pt-4 space-y-4">
        {/* Stage Warnings & Alerts */}
        {isCompleted && (
          <div className="flex items-center gap-2 p-3 rounded-xl bg-gray-50 border border-gray-200 text-xs text-gray-600">
            <Lock className="h-4 w-4 text-gray-400 shrink-0" />
            <span>This hackathon has completed. Schedule dates are permanently locked.</span>
          </div>
        )}

        {isRegLocked && !isCompleted && (
          <div className="flex items-center gap-2 p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800">
            <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
            <span>
              Hackathon is in <strong>{hackathon.lifecycleStage.replace(/_/g, " ")}</strong>. Registration dates cannot be modified.
            </span>
          </div>
        )}

        {errorMsg && (
          <div className="flex items-center gap-2 p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
            <AlertTriangle className="h-4 w-4 text-red-600 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* 4 Date / Time Fields Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* 1. Registration Start */}
          <div className={`p-3 rounded-xl border transition-all ${isEditing ? "bg-white border-[#0284C7]/40 ring-1 ring-[#0284C7]/20" : "bg-[#F8FAFC] border-gray-200"}`}>
            <div className="flex items-center justify-between mb-1.5">
              <Label className="text-xs font-bold text-[#1F2937] flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-[#0284C7]" />
                Registration Start
              </Label>
              <span className="text-[10px] font-mono font-medium text-gray-500 bg-white px-2 py-0.5 rounded border border-gray-200">
                registrationStartAt
              </span>
            </div>
            <p className="text-[11px] text-[#64748B] mb-2">When students can start registering.</p>
            {isEditing ? (
              <Input
                type="datetime-local"
                value={regStartInput}
                onChange={(e) => setRegStartInput(e.target.value)}
                disabled={isRegLocked || updateHackathonMut.isPending}
                className="font-mono text-xs border-2 border-[var(--hackhub-ink)] bg-white"
              />
            ) : (
              <div className="p-2.5 rounded-lg bg-white border border-gray-200 font-mono text-xs text-[#1F2937] flex items-center justify-between">
                <span>{hackathon.registrationStartAt ? formatDate(hackathon.registrationStartAt, true, effectiveTimezone) : "Not set"}</span>
                <Clock className="h-3.5 w-3.5 text-gray-400" />
              </div>
            )}
          </div>

          {/* 2. Registration Deadline */}
          <div className={`p-3 rounded-xl border transition-all ${isEditing ? "bg-white border-[#0284C7]/40 ring-1 ring-[#0284C7]/20" : "bg-[#F8FAFC] border-gray-200"}`}>
            <div className="flex items-center justify-between mb-1.5">
              <Label className="text-xs font-bold text-[#1F2937] flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-amber-500" />
                Registration Deadline
              </Label>
              <span className="text-[10px] font-mono font-medium text-gray-500 bg-white px-2 py-0.5 rounded border border-gray-200">
                registrationDeadline
              </span>
            </div>
            <p className="text-[11px] text-[#64748B] mb-2">Portal closes automatically at this moment.</p>
            {isEditing ? (
              <Input
                type="datetime-local"
                value={regEndInput}
                onChange={(e) => setRegEndInput(e.target.value)}
                disabled={isRegLocked || updateHackathonMut.isPending}
                className="font-mono text-xs border-2 border-[var(--hackhub-ink)] bg-white"
              />
            ) : (
              <div className="p-2.5 rounded-lg bg-white border border-gray-200 font-mono text-xs text-[#1F2937] flex items-center justify-between">
                <span>{formatDate(hackathon.registrationDeadline, true, effectiveTimezone)}</span>
                <Clock className="h-3.5 w-3.5 text-gray-400" />
              </div>
            )}
          </div>

          {/* 3. Hackathon Start */}
          <div className={`p-3 rounded-xl border transition-all ${isEditing ? "bg-white border-[#0284C7]/40 ring-1 ring-[#0284C7]/20" : "bg-[#F8FAFC] border-gray-200"}`}>
            <div className="flex items-center justify-between mb-1.5">
              <Label className="text-xs font-bold text-[#1F2937] flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-emerald-500" />
                Hackathon Start
              </Label>
              <span className="text-[10px] font-mono font-medium text-gray-500 bg-white px-2 py-0.5 rounded border border-gray-200">
                hackathonStart
              </span>
            </div>
            <p className="text-[11px] text-[#64748B] mb-2">Official start of hackathon and building.</p>
            {isEditing ? (
              <Input
                type="datetime-local"
                value={hackStartInput}
                onChange={(e) => setHackStartInput(e.target.value)}
                disabled={updateHackathonMut.isPending}
                className="font-mono text-xs border-2 border-[var(--hackhub-ink)] bg-white"
              />
            ) : (
              <div className="p-2.5 rounded-lg bg-white border border-gray-200 font-mono text-xs text-[#1F2937] flex items-center justify-between">
                <span>{hackathon.hackathonStart ? formatDate(hackathon.hackathonStart, true, effectiveTimezone) : "Not set"}</span>
                <Clock className="h-3.5 w-3.5 text-gray-400" />
              </div>
            )}
          </div>

          {/* 4. Hackathon End */}
          <div className={`p-3 rounded-xl border transition-all ${isEditing ? "bg-white border-[#0284C7]/40 ring-1 ring-[#0284C7]/20" : "bg-[#F8FAFC] border-gray-200"}`}>
            <div className="flex items-center justify-between mb-1.5">
              <Label className="text-xs font-bold text-[#1F2937] flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-purple-500" />
                Hackathon End
              </Label>
              <span className="text-[10px] font-mono font-medium text-gray-500 bg-white px-2 py-0.5 rounded border border-gray-200">
                hackathonEnd
              </span>
            </div>
            <p className="text-[11px] text-[#64748B] mb-2">Final conclusion of the hackathon event.</p>
            {isEditing ? (
              <Input
                type="datetime-local"
                value={hackEndInput}
                onChange={(e) => setHackEndInput(e.target.value)}
                disabled={updateHackathonMut.isPending}
                className="font-mono text-xs border-2 border-[var(--hackhub-ink)] bg-white"
              />
            ) : (
              <div className="p-2.5 rounded-lg bg-white border border-gray-200 font-mono text-xs text-[#1F2937] flex items-center justify-between">
                <span>{hackathon.hackathonEnd ? formatDate(hackathon.hackathonEnd, true, effectiveTimezone) : "Not set"}</span>
                <Clock className="h-3.5 w-3.5 text-gray-400" />
              </div>
            )}
          </div>
        </div>

        {/* Footer Info: Timezone & Chronology Rules */}
        <div className="pt-2 flex flex-col sm:flex-row sm:items-center sm:justify-between text-[11px] text-[#64748B] border-t border-gray-100 gap-2">
          <div className="flex items-center gap-1.5">
            <Clock className="h-3.5 w-3.5 text-[#0284C7]" />
            <span>
              Timezone: <strong className="text-[#1F2937]">{effectiveTimezone}</strong> (timestamps persist in UTC without drift)
            </span>
          </div>
          <div>
            <span>Enforced order: Reg Start &lt; Reg Deadline &le; Hack Start &lt; Hack End</span>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
