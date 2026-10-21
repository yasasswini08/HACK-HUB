import React, { useState, useEffect } from "react";
import {
  CalendarClock,
  Calendar,
  CalendarCheck,
  AlertTriangle,
  Play,
  X,
  ArrowLeft,
  Rocket,
} from "lucide-react";
import { Button } from "@/components/ui/Button";

export interface ScheduleConfirmationModalProps {
  isOpen: boolean;
  onClose: () => void;
  hackathonStart?: string | null;
  hackathonEnd?: string | null;
  onEditSchedule: () => void;
  onConfirmEarlyStart: () => Promise<void>;
  isLoading?: boolean;
}

export function ScheduleConfirmationModal({
  isOpen,
  onClose,
  hackathonStart,
  hackathonEnd,
  onEditSchedule,
  onConfirmEarlyStart,
  isLoading = false,
}: ScheduleConfirmationModalProps) {
  const [step, setStep] = useState<"initial" | "confirm_start">("initial");

  // Reset to initial step whenever modal opens or closes
  useEffect(() => {
    if (isOpen) {
      setStep("initial");
    }
  }, [isOpen]);

  // Handle escape key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isLoading && isOpen) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose, isLoading]);

  if (!isOpen) return null;

  const formatScheduleDateTime = (dateStr?: string | null) => {
    if (!dateStr) return "—";
    try {
      const d = new Date(dateStr);
      if (isNaN(d.getTime())) return "—";
      const formatted = d.toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: true,
      });
      return `${formatted} IST`;
    } catch {
      return String(dateStr);
    }
  };

  const formattedStart = formatScheduleDateTime(hackathonStart);
  const formattedEnd = formatScheduleDateTime(hackathonEnd);

  const handleEdit = () => {
    onClose();
    onEditSchedule();
  };

  const handleConfirmEarly = async () => {
    try {
      await onConfirmEarlyStart();
    } catch {
      // Error handled by parent toast
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 transition-all duration-200 animate-in fade-in"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isLoading) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="schedule-modal-title"
        className="relative w-full max-w-[560px] bg-white rounded-[24px] shadow-2xl border border-slate-100 p-7 sm:p-9 text-center overflow-hidden animate-in zoom-in-95 duration-150"
      >
        {/* Close button */}
        <button
          type="button"
          onClick={onClose}
          disabled={isLoading}
          aria-label="Close dialog"
          className="absolute top-5 right-5 text-slate-400 hover:text-slate-600 transition-colors p-1.5 rounded-full hover:bg-slate-100 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <X className="h-5 w-5" />
        </button>

        {step === "initial" ? (
          <div>
            {/* Soft Peach Circular Badge */}
            <div className="w-16 h-16 rounded-full bg-[#FFF0EB] border border-[#FFD8CF] flex items-center justify-center mx-auto mb-5 shadow-sm">
              <CalendarClock className="h-8 w-8 text-[#FF4D26]" />
            </div>

            {/* Header */}
            <h3
              id="schedule-modal-title"
              className="text-2xl font-bold text-slate-900 tracking-tight"
            >
              Hackathon hasn't started yet
            </h3>
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 mt-1">
              Schedule confirmation required
            </p>

            {/* Explanatory copy */}
            <p className="text-sm text-slate-600 mt-3.5 leading-relaxed max-w-[460px] mx-auto">
              The hackathon is scheduled to start on{" "}
              <span className="font-semibold text-slate-900">{formattedStart}</span>.
              You're trying to activate it before its scheduled start time. Would you
              like to edit the schedule or start the hackathon now?
            </p>

            {/* Schedule Details Panel */}
            <div className="bg-slate-50/90 border border-slate-200/90 rounded-2xl p-4 sm:p-5 mt-6 text-left space-y-3">
              <div className="flex items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-2.5 text-slate-500 font-medium">
                  <Calendar className="h-4 w-4 text-slate-400 shrink-0" />
                  <span>Scheduled start</span>
                </div>
                <span className="font-semibold text-slate-900 text-right">
                  {formattedStart}
                </span>
              </div>

              <div className="h-px bg-slate-200/70" />

              <div className="flex items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-2.5 text-slate-500 font-medium">
                  <CalendarCheck className="h-4 w-4 text-slate-400 shrink-0" />
                  <span>Scheduled end</span>
                </div>
                <span className="font-semibold text-slate-900 text-right">
                  {formattedEnd}
                </span>
              </div>
            </div>

            {/* Action buttons */}
            <div className="mt-6 space-y-2.5">
              <Button
                type="button"
                onClick={handleEdit}
                className="w-full bg-[#18181B] hover:bg-black text-white font-semibold py-3.5 rounded-xl flex items-center justify-center gap-2 shadow-[2px_2px_0_var(--hackhub-ink)] text-sm transition-transform active:scale-[0.99]"
              >
                <Calendar className="h-4 w-4" />
                Edit Schedule & Dates
              </Button>

              <Button
                type="button"
                variant="outline"
                onClick={() => setStep("confirm_start")}
                className="w-full border-slate-300 hover:bg-slate-50 text-slate-800 font-semibold py-3.5 rounded-xl flex items-center justify-center gap-2 text-sm transition-colors"
              >
                <Play className="h-4 w-4 fill-current text-slate-700" />
                Start Hackathon Now
              </Button>

              <button
                type="button"
                onClick={onClose}
                className="text-xs font-semibold text-slate-400 hover:text-slate-600 transition-colors mt-3 block mx-auto py-1.5"
              >
                Cancel
              </button>
            </div>
          </div>
        ) : (
          /* Step 2: Double Confirmation Dialog */
          <div>
            {/* Warning Amber Badge */}
            <div className="w-16 h-16 rounded-full bg-amber-50 border border-amber-200 flex items-center justify-center mx-auto mb-5 shadow-sm">
              <AlertTriangle className="h-8 w-8 text-amber-600" />
            </div>

            {/* Header */}
            <h3
              id="schedule-modal-title"
              className="text-2xl font-bold text-slate-900 tracking-tight"
            >
              Start hackathon now?
            </h3>
            <p className="text-xs font-semibold uppercase tracking-wider text-amber-700 mt-1">
              Early activation confirmation
            </p>

            {/* Explanatory copy */}
            <p className="text-sm text-slate-600 mt-3.5 leading-relaxed max-w-[460px] mx-auto">
              Are you sure you want to start the hackathon before the scheduled start
              time (<span className="font-semibold text-slate-900">{formattedStart}</span>)?
            </p>

            {/* Warning Callout Box */}
            <div className="rounded-2xl bg-amber-50/80 border border-amber-200 p-4 mt-5 text-left text-xs text-amber-900 space-y-2">
              <p className="font-bold flex items-center gap-1.5 text-amber-950">
                <Rocket className="h-3.5 w-3.5 text-amber-600" />
                What happens when you start early:
              </p>
              <ul className="space-y-1.5 pl-1 text-[11px] text-amber-900/90 leading-normal">
                <li>• The hackathon building countdown timer will begin running immediately.</li>
                <li>• Team rosters and participant registration will be locked.</li>
                <li>• All registered participants and judges will see the hackathon as active.</li>
              </ul>
            </div>

            {/* Action buttons */}
            <div className="mt-6 flex flex-col-reverse sm:flex-row items-center gap-2.5">
              <Button
                type="button"
                variant="outline"
                disabled={isLoading}
                onClick={() => setStep("initial")}
                className="w-full sm:w-1/2 border-slate-300 hover:bg-slate-50 text-slate-700 font-semibold py-3 rounded-xl text-xs sm:text-sm flex items-center justify-center gap-1.5"
              >
                <ArrowLeft className="h-4 w-4" />
                Go Back
              </Button>

              <Button
                type="button"
                loading={isLoading}
                onClick={handleConfirmEarly}
                className="w-full sm:w-1/2 bg-[#FF4D26] hover:bg-[#E03D16] text-white font-semibold py-3 rounded-xl text-xs sm:text-sm flex items-center justify-center gap-2 shadow-[2px_2px_0_#992600] transition-transform active:scale-[0.99]"
              >
                <Play className="h-4 w-4 fill-current text-white" />
                Confirm & Start
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
