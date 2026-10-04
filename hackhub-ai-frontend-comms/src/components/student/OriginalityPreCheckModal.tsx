import { Dialog } from "@/components/ui/Dialog";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { ShieldCheck, AlertTriangle, CheckCircle2, Info, FileCode, GitFork, Clock } from "lucide-react";
import { PreCheckResult } from "@/api/originality";

interface OriginalityPreCheckModalProps {
  open: boolean;
  onClose: () => void;
  result: PreCheckResult | null;
  loading: boolean;
}

export function OriginalityPreCheckModal({
  open,
  onClose,
  result,
  loading,
}: OriginalityPreCheckModalProps) {
  if (!open) return null;

  const getRiskTone = (level: string) => {
    switch (level?.toLowerCase()) {
      case "low":
        return "success";
      case "medium":
        return "warning";
      case "high":
        return "danger";
      default:
        return "primary";
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Originality & Provenance Pre-Check"
      description="Advisory AI scan to verify repository integrity and original contribution before final submission."
    >
      <div className="space-y-5 max-h-[75vh] overflow-y-auto pr-1">
        {loading ? (
          <div className="py-12 text-center space-y-3">
            <div className="mx-auto h-10 w-10 animate-spin rounded-full border-4 border-[var(--hackhub-orange)] border-t-transparent" />
            <p className="font-semibold text-sm text-[var(--hackhub-ink)]">
              Analyzing repository provenance, commit timeline, and code similarity...
            </p>
            <p className="text-xs text-[--color-muted]">This may take a few seconds.</p>
          </div>
        ) : !result ? (
          <div className="p-6 text-center text-sm text-[--color-muted]">
            No analysis results available. Please run the pre-check.
          </div>
        ) : (
          <>
            {/* Risk Banner */}
            <div
              className={`rounded-2xl border-3 border-[var(--hackhub-ink)] p-4 shadow-[3px_3px_0px_var(--hackhub-ink)] ${
                result.riskLevel === "low"
                  ? "bg-green-50 text-green-900"
                  : result.riskLevel === "medium"
                  ? "bg-amber-50 text-amber-900"
                  : "bg-red-50 text-red-900"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <ShieldCheck className="h-6 w-6" />
                  <div>
                    <span className="text-xs uppercase font-bold tracking-wider opacity-75">
                      Advisory Risk Assessment
                    </span>
                    <h3 className="font-[var(--font-display)] text-lg font-bold">
                      {result.riskLevel.toUpperCase()} RISK · {result.originalityScore}% ORIGINALITY
                    </h3>
                  </div>
                </div>
                <Badge tone={getRiskTone(result.riskLevel)} className="text-xs px-3 py-1 uppercase tracking-wider font-bold">
                  {result.riskLevel} Risk
                </Badge>
              </div>

              {/* Recommended Action */}
              <div className="mt-3 border-t border-black/10 pt-3 text-xs leading-relaxed">
                <strong>Recommended Action:</strong> {result.recommendedAction}
              </div>
            </div>

            {/* Repository Signals */}
            {result.repositorySignals && result.repositorySignals.length > 0 && (
              <div className="rounded-2xl border-2 border-[var(--hackhub-ink)] bg-white p-4 shadow-[2px_2px_0px_var(--hackhub-ink)]">
                <h4 className="font-bold text-sm text-[var(--hackhub-ink)] mb-3 flex items-center gap-2">
                  <Clock className="h-4 w-4 text-[var(--hackhub-orange)]" /> Repository Signals Checklist
                </h4>
                <div className="space-y-2">
                  {result.repositorySignals.map((signal, idx) => (
                    <div
                      key={idx}
                      className="flex items-start justify-between gap-3 p-2.5 rounded-xl border border-gray-100 bg-gray-50/60 text-xs"
                    >
                      <div className="flex items-start gap-2">
                        {signal.status === "pass" ? (
                          <CheckCircle2 className="h-4 w-4 text-green-600 mt-0.5 shrink-0" />
                        ) : signal.status === "warn" ? (
                          <AlertTriangle className="h-4 w-4 text-amber-500 mt-0.5 shrink-0" />
                        ) : (
                          <Info className="h-4 w-4 text-blue-500 mt-0.5 shrink-0" />
                        )}
                        <div>
                          <p className="font-bold text-[var(--hackhub-ink)]">{signal.name}</p>
                          <p className="text-[--color-muted]">{signal.details}</p>
                        </div>
                      </div>
                      <Badge
                        tone={signal.status === "pass" ? "success" : signal.status === "warn" ? "warning" : "muted"}
                        className="text-[10px]"
                      >
                        {signal.status.toUpperCase()}
                      </Badge>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Potential Concerns */}
            {result.potentialConcerns && result.potentialConcerns.length > 0 && (
              <div className="rounded-2xl border-2 border-red-200 bg-red-50/40 p-4">
                <h4 className="font-bold text-sm text-red-900 mb-2 flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 text-red-600" /> Potential Concerns ({result.potentialConcerns.length})
                </h4>
                <div className="space-y-2">
                  {result.potentialConcerns.map((concern, idx) => (
                    <div key={idx} className="p-3 bg-white rounded-xl border border-red-100 text-xs space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-[var(--hackhub-ink)]">{concern.signal}</span>
                        <Badge tone={concern.confidence === "high" ? "danger" : "warning"} className="text-[10px]">
                          {concern.confidence} confidence
                        </Badge>
                      </div>
                      <p className="text-[--color-muted]">{concern.reason}</p>
                      <p className="text-[10px] text-gray-500">Source: {concern.source}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Advisory Disclaimer */}
            <div className="rounded-xl border border-dashed border-gray-300 p-3 bg-gray-50 text-[11px] text-[--color-muted] leading-relaxed">
              <strong>Advisory Notice:</strong> This pre-check is advisory and does not automatically penalize or disqualify you. Organizers review full provenance signals manually before making advancement decisions.
            </div>
          </>
        )}

        <div className="flex justify-end pt-2">
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
