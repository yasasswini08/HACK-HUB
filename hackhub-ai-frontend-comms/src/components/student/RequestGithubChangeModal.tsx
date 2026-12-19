import { useState, useEffect } from "react";
import {
  ShieldAlert,
  ShieldCheck,
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  Loader2,
  Send,
  X,
} from "lucide-react";
import { Dialog } from "@/components/ui/Dialog";
import { Button } from "@/components/ui/Button";
import { Label } from "@/components/ui/Label";
import { Textarea } from "@/components/ui/Textarea";
import { Badge } from "@/components/ui/Badge";
import { authApi } from "@/api/auth";
import { useCreateGithubChangeRequest } from "@/hooks/useGithubChangeRequests";
import { useToast } from "@/hooks/useToast";
import type { User } from "@/types";

interface RequestGithubChangeModalProps {
  open: boolean;
  onClose: () => void;
  currentUser: User;
}

export function RequestGithubChangeModal({
  open,
  onClose,
  currentUser,
}: RequestGithubChangeModalProps) {
  const { toast } = useToast();
  const isLocalDev =
    typeof window !== "undefined" &&
    !import.meta.env.PROD &&
    (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1");
  const createMut = useCreateGithubChangeRequest();

  const [oauthLoading, setOauthLoading] = useState(false);
  const [proposedTicket, setProposedTicket] = useState<string>("");
  const [proposedUser, setProposedUser] = useState<{
    id: string;
    username: string;
    avatarUrl: string;
    profileUrl: string;
  } | null>(null);
  const [reason, setReason] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Reset state when opening modal
  useEffect(() => {
    if (open) {
      setProposedTicket("");
      setProposedUser(null);
      setReason("");
      setErrorMsg(null);
    }
  }, [open]);

  // Listen for OAuth messages from /github/callback
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (event.data?.type === "GITHUB_OAUTH_SUCCESS") {
        setOauthLoading(false);
        setProposedTicket(event.data.ticket);
        setProposedUser(event.data.githubUser);
        setErrorMsg(null);
        toast(`Proposed account @${event.data.githubUser.username} verified!`, "success");
      } else if (event.data?.type === "GITHUB_OAUTH_ERROR") {
        setOauthLoading(false);
        setErrorMsg(event.data.message || "GitHub authorization failed.");
      }
    };

    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [toast]);

  const handleStartOAuth = async () => {
    setErrorMsg(null);
    setOauthLoading(true);

    try {
      const redirectUri = `${window.location.origin}/github/callback`;
      const res = await authApi.getGithubAuthUrl("change_request", redirectUri);

      if (res.isLiveConfigured === false || !res.authorizationUrl) {
        setOauthLoading(false);
        setErrorMsg("Live GitHub OAuth is not configured on the server. Please contact an administrator.");
        return;
      }

      const width = 600;
      const height = 700;
      const left = window.screenX + (window.outerWidth - width) / 2;
      const top = window.screenY + (window.outerHeight - height) / 2;

      const popup = window.open(
        res.authorizationUrl,
        "github_oauth_popup",
        `width=${width},height=${height},left=${left},top=${top},status=0,menubar=0,toolbar=0`
      );

      if (!popup || popup.closed || typeof popup.closed === "undefined") {
        window.location.href = res.authorizationUrl;
      }
    } catch (err) {
      setOauthLoading(false);
      setErrorMsg(err instanceof Error ? err.message : "Failed to initiate GitHub authorization");
    }
  };

  const handleSimulatedConnect = async () => {
    setErrorMsg(null);
    setOauthLoading(true);
    try {
      const simulatedHandle = `${(currentUser.name || "dev").toLowerCase().replace(/[^a-z0-9]/g, "")}_new`;
      const res = await authApi.handleGithubCallback(`sim_${simulatedHandle}`, "sim_state");
      setProposedTicket(res.verificationTicket);
      setProposedUser(res.githubUser);
      setOauthLoading(false);
      toast(`Simulated account @${res.githubUser.username} verified!`, "success");
    } catch (err) {
      setOauthLoading(false);
      setErrorMsg(err instanceof Error ? err.message : "Simulation failed");
    }
  };

  const handleSubmit = async () => {
    if (!proposedTicket || !proposedUser) {
      setErrorMsg("Please connect and verify the proposed new GitHub account first.");
      return;
    }
    if (!reason.trim() || reason.trim().length < 5) {
      setErrorMsg("Please provide a valid explanation for why you need to change your GitHub account.");
      return;
    }

    setErrorMsg(null);
    try {
      await createMut.mutateAsync({
        proposedTicket,
        reason: reason.trim(),
      });
      toast("Account change request submitted for organizer review!", "success");
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to submit change request");
    }
  };

  return (
    <Dialog open={open} onClose={onClose} title="Request GitHub Account Change">
      <div className="space-y-5 pt-2">
        {/* Informative Security Callout */}
        <div className="rounded-xl border-2 border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950 space-y-1.5">
          <div className="flex items-center gap-1.5 font-bold text-amber-900">
            <ShieldAlert className="h-4 w-4 text-amber-600 shrink-0" />
            Organizer Approval Required
          </div>
          <p className="text-amber-800 leading-relaxed font-medium">
            To prevent identity tampering during hackathons, linked GitHub accounts cannot be directly replaced.
            You must authenticate ownership of the new account and provide a reason for organizer review.
          </p>
        </div>

        {errorMsg && (
          <div className="rounded-xl border-2 border-red-300 bg-red-50 p-3 text-xs text-red-700 font-medium flex items-start gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-red-600" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Current Account Summary */}
        <div className="rounded-xl border-2 border-[var(--hackhub-ink)]/15 bg-slate-50 p-3 flex items-center justify-between text-xs">
          <div>
            <span className="text-[10px] uppercase font-bold text-slate-500 block">Current Linked Account</span>
            <span className="font-bold text-[var(--hackhub-ink)]">
              {currentUser.githubUsername ? `@${currentUser.githubUsername}` : "None"}
            </span>
          </div>
          <Badge tone={currentUser.githubVerified ? "success" : "muted"} className="text-[10px]">
            {currentUser.githubVerified ? "Verified" : "Unverified"}
          </Badge>
        </div>

        {/* Proposed Account Verification Box */}
        <div className="space-y-2">
          <Label className="text-xs font-bold uppercase tracking-wider text-[var(--hackhub-ink)]">
            Proposed New GitHub Account *
          </Label>

          {!proposedUser ? (
            <div className="rounded-xl border-2 border-dashed border-[var(--hackhub-ink)]/30 bg-white p-4 text-center space-y-3">
              <p className="text-xs text-[var(--hackhub-ink)]/70">
                Authenticate with the GitHub account you wish to switch to.
              </p>
              <div className="flex flex-col gap-1.5">
                <Button
                  type="button"
                  onClick={handleStartOAuth}
                  disabled={oauthLoading}
                  className="w-full gap-2 font-bold justify-center bg-black hover:bg-slate-900 text-white"
                >
                  {oauthLoading ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" /> Verifying with GitHub...
                    </>
                  ) : (
                    <>
                      <svg className="h-4 w-4 fill-current" viewBox="0 0 24 24">
                        <path fillRule="evenodd" clipRule="evenodd" d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z" />
                      </svg>
                      Authenticate Proposed Account
                    </>
                  )}
                </Button>

                {isLocalDev && (
                  <button
                    type="button"
                    onClick={handleSimulatedConnect}
                    className="text-[10px] text-slate-500 hover:text-[var(--hackhub-orange)] underline pt-1"
                  >
                    Quick Dev Simulation Connect
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="rounded-xl border-2 border-emerald-500 bg-emerald-50/50 p-3 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                {proposedUser.avatarUrl && (
                  <img
                    src={proposedUser.avatarUrl}
                    alt={proposedUser.username}
                    className="h-10 w-10 rounded-full border border-emerald-600"
                  />
                )}
                <div>
                  <div className="flex items-center gap-1.5">
                    <p className="font-bold text-xs text-[var(--hackhub-ink)]">
                      @{proposedUser.username}
                    </p>
                    <Badge tone="success" className="text-[9px]">Verified</Badge>
                  </div>
                  <p className="text-[10px] text-slate-500 font-mono">ID: {proposedUser.id}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setProposedUser(null);
                  setProposedTicket("");
                }}
                className="text-xs text-slate-400 hover:text-red-600"
              >
                Change
              </button>
            </div>
          )}
        </div>

        {/* Reason for Change */}
        <div className="space-y-1.5">
          <Label htmlFor="reason" className="text-xs font-bold uppercase tracking-wider text-[var(--hackhub-ink)]">
            Reason for Change *
          </Label>
          <Textarea
            id="reason"
            rows={3}
            placeholder="e.g. Switched to my primary academic GitHub account for university verification."
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className="text-xs font-medium"
          />
        </div>

        {/* Action Controls */}
        <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-[var(--hackhub-ink)]/10">
          <Button variant="outline" onClick={onClose} disabled={createMut.isPending} className="text-xs font-bold">
            Cancel
          </Button>
          <Button
            onClick={handleSubmit}
            disabled={!proposedTicket || !reason.trim() || createMut.isPending}
            loading={createMut.isPending}
            className="text-xs font-bold bg-[var(--hackhub-orange)] hover:bg-[#e05324] text-white"
          >
            <Send className="h-3.5 w-3.5" /> Submit Request
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
