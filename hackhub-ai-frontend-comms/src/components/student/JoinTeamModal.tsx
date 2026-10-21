import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Key, ShieldCheck, AlertCircle, Loader2, Check, Users, ArrowLeft } from "lucide-react";
import { Dialog } from "@/components/ui/Dialog";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Badge } from "@/components/ui/Badge";
import { useValidateCode, useJoinByCode } from "@/hooks/useRegistrationWizard";
import { useToast } from "@/hooks/useToast";
import { useQueryClient } from "@tanstack/react-query";

export interface JoinTeamModalProps {
  open: boolean;
  onClose: () => void;
  hackathonId: string;
  hackathonTitle?: string;
  onSuccess?: () => void;
}

interface ValidatedTeamDetails {
  id: string;
  teamName: string;
  description?: string;
  leaderName: string;
  leaderEmail?: string;
  memberCount: number;
  maxTeamSize: number;
  isPaid?: boolean;
}

export function JoinTeamModal({
  open,
  onClose,
  hackathonId,
  hackathonTitle,
  onSuccess,
}: JoinTeamModalProps) {
  const navigate = useNavigate();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const validateCodeMut = useValidateCode(hackathonId);
  const joinByCodeMut = useJoinByCode(hackathonId);

  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [validatedTeam, setValidatedTeam] = useState<ValidatedTeamDetails | null>(null);

  const resetState = () => {
    setCode("");
    setError(null);
    setValidatedTeam(null);
  };

  const handleClose = () => {
    if (validateCodeMut.isPending || joinByCodeMut.isPending) return;
    resetState();
    onClose();
  };

  const handleVerifyCode = async (codeToVerify?: string) => {
    const rawCode = (codeToVerify !== undefined ? codeToVerify : code).trim();
    setError(null);
    setValidatedTeam(null);

    if (!rawCode || !/^\d{6}$/.test(rawCode)) {
      setError("Please enter a valid 6-digit numeric team code (e.g. 004812).");
      return;
    }

    try {
      const res = await validateCodeMut.mutateAsync(rawCode);
      if (res.valid && res.team) {
        setValidatedTeam(res.team);
      } else {
        setError(res.message || "Invalid invite code for this hackathon.");
      }
    } catch (err: any) {
      const msg = err?.response?.data?.message || err?.message || "Failed to verify team code.";
      setError(msg);
    }
  };

  const handleJoinTeam = async () => {
    const rawCode = code.trim();
    if (!rawCode || !/^\d{6}$/.test(rawCode)) {
      setError("Please enter a valid 6-digit team code.");
      return;
    }

    setError(null);
    try {
      const res = await joinByCodeMut.mutateAsync(rawCode);
      toast(res.message || `Successfully joined ${validatedTeam?.teamName || "the team"}!`, "success");
      
      // Invalidate relevant caches
      queryClient.invalidateQueries({ queryKey: ["hackathons", hackathonId] });
      queryClient.invalidateQueries({ queryKey: ["teams", "my", hackathonId] });
      queryClient.invalidateQueries({ queryKey: ["registrations", "my"] });
      queryClient.invalidateQueries({ queryKey: ["wizard-state", hackathonId] });

      handleClose();
      if (onSuccess) {
        onSuccess();
      }

      // Guide student through registration completion
      navigate(`/student/hackathons/${hackathonId}/register`);
    } catch (err: any) {
      const msg = err?.response?.data?.message || err?.message || "Failed to join team.";
      setError(msg);
      toast(msg, "error");
    }
  };

  return (
    <Dialog
      open={open}
      onClose={handleClose}
      title="Join with Team Code"
      description={
        hackathonTitle
          ? `Enter the 6-digit team code provided by your team leader for ${hackathonTitle}.`
          : "Enter the 6-digit team code provided by your team leader."
      }
      className="max-w-md p-6 bg-[var(--hackhub-white)] border-3 border-[var(--hackhub-ink)] rounded-[24px] shadow-[0_8px_0_var(--hackhub-ink)]"
    >
      <div className="space-y-5">
        {!validatedTeam ? (
          /* Step 1: Enter Team Code */
          <div className="space-y-4">
            <div>
              <Label className="text-xs font-bold uppercase tracking-wider text-[var(--hackhub-ink)]">
                6-Digit Team Invite Code
              </Label>
              <div className="mt-2">
                <Input
                  value={code}
                  onChange={(e) => {
                    const clean = e.target.value.replace(/\D/g, "").slice(0, 6);
                    setCode(clean);
                    setError(null);
                    if (clean.length === 6) {
                      handleVerifyCode(clean);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && code.trim().length === 6) {
                      e.preventDefault();
                      handleVerifyCode();
                    }
                  }}
                  placeholder="004812"
                  className="h-14 text-center font-mono tracking-widest text-2xl font-bold bg-[var(--hackhub-cream)] border-2 border-[var(--hackhub-ink)] rounded-xl focus:border-[var(--hackhub-orange)] focus:ring-[var(--hackhub-orange)]"
                  maxLength={6}
                  autoFocus
                />
              </div>
              <p className="text-[11px] text-[--color-muted] mt-1.5">
                Preserves leading zeroes (e.g. 004812). Enter all 6 numeric digits.
              </p>
            </div>

            {/* Error Message Alert */}
            {error && (
              <div className="rounded-xl border-2 border-red-300 bg-red-50 p-3.5 text-xs text-red-900 flex items-start gap-2.5 shadow-sm">
                <AlertCircle className="h-4 w-4 text-red-600 shrink-0 mt-0.5" />
                <div className="leading-relaxed font-semibold">{error}</div>
              </div>
            )}

            {/* Buttons */}
            <div className="flex items-center justify-end gap-3 pt-2">
              <Button
                type="button"
                variant="outline"
                disabled={validateCodeMut.isPending}
                onClick={handleClose}
                className="font-bold border-2 border-[var(--hackhub-ink)]/30 hover:border-[var(--hackhub-ink)] rounded-xl"
              >
                Cancel
              </Button>
              <Button
                type="button"
                disabled={validateCodeMut.isPending || code.trim().length !== 6}
                onClick={() => handleVerifyCode()}
                className="bg-[var(--hackhub-orange)] hover:bg-[#e05324] text-white font-bold gap-2 rounded-xl shadow-[2px_2px_0_var(--hackhub-ink)]"
              >
                {validateCodeMut.isPending ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" /> Verifying...
                  </>
                ) : (
                  <>
                    <Key className="h-4 w-4" /> Verify Code
                  </>
                )}
              </Button>
            </div>
          </div>
        ) : (
          /* Step 2: Review Verified Team Details */
          <div className="space-y-4">
            <div className="rounded-2xl border-2 border-emerald-400 bg-emerald-50/70 p-4 space-y-3.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-emerald-900 font-bold text-xs uppercase tracking-wider">
                  <ShieldCheck className="h-4 w-4 text-emerald-600" />
                  <span>Team Verified</span>
                </div>
                <Badge tone="success" className="text-[10px]">
                  Available to Join
                </Badge>
              </div>

              <div className="bg-white rounded-xl p-3.5 border border-emerald-200/80 space-y-2 text-xs">
                <div className="flex justify-between items-center py-0.5">
                  <span className="text-[--color-muted] font-medium">Team Name:</span>
                  <span className="font-bold text-[var(--hackhub-ink)] text-sm">{validatedTeam.teamName}</span>
                </div>
                <div className="flex justify-between items-center py-0.5">
                  <span className="text-[--color-muted] font-medium">Team Leader:</span>
                  <span className="font-semibold text-slate-800">{validatedTeam.leaderName}</span>
                </div>
                <div className="flex justify-between items-center py-0.5">
                  <span className="text-[--color-muted] font-medium">Current Roster:</span>
                  <span className="font-bold text-emerald-700">
                    {validatedTeam.memberCount} / {validatedTeam.maxTeamSize} Members
                  </span>
                </div>
                {validatedTeam.description && (
                  <div className="pt-2 border-t border-slate-100 text-[11px] text-[--color-muted] italic">
                    "{validatedTeam.description}"
                  </div>
                )}
              </div>

              <p className="text-xs text-emerald-950 font-medium">
                Do you want to join <strong>{validatedTeam.teamName}</strong>? Your membership will be confirmed and you will proceed through registration.
              </p>
            </div>

            {/* Error during Join Attempt */}
            {error && (
              <div className="rounded-xl border-2 border-red-300 bg-red-50 p-3.5 text-xs text-red-900 flex items-start gap-2.5 shadow-sm">
                <AlertCircle className="h-4 w-4 text-red-600 shrink-0 mt-0.5" />
                <div className="leading-relaxed font-semibold">{error}</div>
              </div>
            )}

            {/* Action Buttons */}
            <div className="flex items-center justify-between gap-3 pt-2">
              <Button
                type="button"
                variant="outline"
                disabled={joinByCodeMut.isPending}
                onClick={() => {
                  setValidatedTeam(null);
                  setError(null);
                }}
                className="font-bold gap-1.5 border-2 border-[var(--hackhub-ink)]/30 hover:border-[var(--hackhub-ink)] rounded-xl text-xs"
              >
                <ArrowLeft className="h-3.5 w-3.5" /> Change Code
              </Button>

              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={joinByCodeMut.isPending}
                  onClick={handleClose}
                  className="font-bold border-2 border-[var(--hackhub-ink)]/30 hover:border-[var(--hackhub-ink)] rounded-xl text-xs"
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  disabled={joinByCodeMut.isPending}
                  onClick={handleJoinTeam}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs gap-1.5 rounded-xl shadow-[2px_2px_0_var(--hackhub-ink)]"
                >
                  {joinByCodeMut.isPending ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" /> Joining...
                    </>
                  ) : (
                    <>
                      <Check className="h-3.5 w-3.5" /> Join Team
                    </>
                  )}
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>
    </Dialog>
  );
}
