import { useEffect, useRef, useState } from "react";
import {
  GitBranch,
  Globe,
  ShieldCheck,
  ShieldAlert,
  Lock,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  Save,
  Send,
  Link2,
  KeyRound,
  FileCode2,
  Unlink,
  ExternalLink,
  Terminal,
  Presentation,
  Video,
  Info,
  Clock,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/Textarea";
import { Label } from "@/components/ui/Label";
import {
  githubRepoApi,
  type RepoValidationResult,
  type RepoAccessStatus,
} from "@/api/githubRepo";
import {
  classifyRepoVerificationError,
  type RepoVerificationErrorView,
  type RepoVerificationUiStatus,
} from "./round2RepoVerificationState";
import { useToast } from "@/hooks/useToast";
import { StudentExecutionPreviewCard } from "./StudentExecutionPreviewCard";
import { cn } from "@/lib/utils";
import type { DelegationPermissionScope, ReviewRound } from "@/types";
import type { ResolvedRoundAuthorization } from "./roundDelegationAuthorization";

export interface Round2FormState {
  title: string;
  description: string;
  githubLink: string;
  branch: string;
  commitSha: string;
  demoLink: string;
  presentationLink: string;
  videoLink: string;
  techStack: string;
  setupInstructions: string;
  envDocs: string;
}

interface Round2RepoSubmissionFormProps {
  hackathonId: string;
  submissionId?: string;
  roundNumber: number;
  selectedRound?: ReviewRound | null;
  roundSub: any | null;
  team: any | null;
  executionSummary?: any | null;
  form: Round2FormState;
  onChangeForm: (patch: Partial<Round2FormState>) => void;
  isLeader: boolean;
  isDelegated?: boolean;
  delegationStatus?: "leader" | "no_access" | "granted" | "revoked";
  permissionScope?: DelegationPermissionScope | null;
  hasSubmitPermission?: boolean;
  resolvedAuth?: ResolvedRoundAuthorization | null;
  leaderName: string;
  isLocked: boolean;
  isInputDisabled: boolean;
  effectiveLockReason: string;
  isSaving: boolean;
  isSubmitting: boolean;
  isRequestingApproval?: boolean;
  onSaveDraft: () => void;
  onRequestApproval?: () => Promise<void> | void;
  onOpenConfirmSubmit: () => void;
}

export function Round2RepoSubmissionForm({
  hackathonId,
  submissionId,
  roundNumber,
  selectedRound,
  roundSub,
  team,
  executionSummary,
  form,
  onChangeForm,
  isLeader,
  isDelegated = false,
  delegationStatus = isLeader ? "leader" : "no_access",
  permissionScope = isLeader ? "TEAM_LEADER" : null,
  hasSubmitPermission = isLeader,
  resolvedAuth = null,
  leaderName,
  isLocked,
  isInputDisabled,
  effectiveLockReason,
  isSaving,
  isSubmitting,
  isRequestingApproval = false,
  onSaveDraft,
  onRequestApproval,
  onOpenConfirmSubmit,
}: Round2RepoSubmissionFormProps) {
  const { toast } = useToast();

  const [repoAccess, setRepoAccess] = useState<RepoAccessStatus | null>(null);
  const [accessLoading, setAccessLoading] = useState(false);
  const [oauthConnecting, setOauthConnecting] = useState(false);
  const [oauthDisconnecting, setOauthDisconnecting] = useState(false);

  const [validating, setValidating] = useState(false);
  const [verificationStatus, setVerificationStatus] = useState<RepoVerificationUiStatus>("idle");
  const [validationResult, setValidationResult] = useState<RepoValidationResult | null>(null);
  const [verificationErrorView, setVerificationErrorView] = useState<RepoVerificationErrorView | null>(null);
  const oauthHandledRef = useRef(false);
  const inFlightValidateRef = useRef(false);
  const lastAutoPinnedShaRef = useRef("");

  const currentQualifiedRound = Number(team?.currentQualifiedRound || 1);
  const teamStatus = String(team?.status || "").toLowerCase();
  const isEliminated = teamStatus === "eliminated" || teamStatus === "disqualified";
  const isQualified = !isEliminated && currentQualifiedRound >= roundNumber;

  const isImmutable = Boolean(
    roundSub?.isImmutable || (roundSub?.status === "submitted" && isLocked)
  );
  const disableFields = isInputDisabled || !isQualified || isImmutable;

  const loadRepoAccessStatus = async (forceRefresh = false) => {
    setAccessLoading(true);
    try {
      const status = await githubRepoApi.getRepoAccessStatus(forceRefresh);
      setRepoAccess(status);
    } catch {
      // Non-fatal: user may not have GitHub connected yet
    } finally {
      setAccessLoading(false);
    }
  };

  useEffect(() => {
    if (oauthHandledRef.current) {
      loadRepoAccessStatus();
      return;
    }
    // Handle return from GitHub OAuth callback (?githubOAuth=connected|error)
    const params = new URLSearchParams(window.location.search);
    const oauthState = params.get("githubOAuth");
    if (oauthState === "connected") {
      oauthHandledRef.current = true;
      loadRepoAccessStatus(true);
      setVerificationErrorView(null);
      setVerificationStatus((prev) => (prev === "verified" ? prev : "idle"));
      toast(
        params.get("hasRepoAccessToken") === "true"
          ? "GitHub OAuth repository access connected (5,000 req/hr quota ready)."
          : "GitHub account verified and connected.",
        "success"
      );
      params.delete("githubOAuth");
      params.delete("intent");
      params.delete("hasRepoAccessToken");
      params.delete("username");
      const next = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ""}${window.location.hash}`;
      window.history.replaceState({}, "", next);
    } else if (oauthState === "error") {
      oauthHandledRef.current = true;
      loadRepoAccessStatus(true);
      const errMsg =
        params.get("message") ||
        params.get("error_description") ||
        params.get("error") ||
        "GitHub OAuth connection failed.";
      setVerificationStatus("auth_expired");
      setVerificationErrorView({
        status: "auth_expired",
        title: "GitHub OAuth Connection Issue",
        message: errMsg,
        showReconnectOAuth: true,
      });
      toast(errMsg, "error");
      params.delete("githubOAuth");
      params.delete("message");
      params.delete("error");
      params.delete("error_description");
      const next = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ""}${window.location.hash}`;
      window.history.replaceState({}, "", next);
    } else {
      loadRepoAccessStatus();
    }
  }, []);

  // Reset inline validation preview when switching rounds
  useEffect(() => {
    setValidationResult(null);
    setVerificationErrorView(null);
    setVerificationStatus("idle");
    lastAutoPinnedShaRef.current = "";
  }, [roundNumber]);

  const handleValidateRepo = async () => {
    if (inFlightValidateRef.current || validating) {
      return;
    }
    const url = form.githubLink.trim();
    if (!url) {
      setVerificationStatus("invalid_repository");
      setVerificationErrorView({
        status: "invalid_repository",
        title: "Repository URL Required",
        message: "Please enter a GitHub repository URL first.",
      });
      return;
    }
    inFlightValidateRef.current = true;
    setValidating(true);
    setVerificationStatus("verifying");
    setVerificationErrorView(null);
    try {
      const res = await githubRepoApi.validateRepo({
        githubUrl: url,
        branch: form.branch.trim() || undefined,
        commitSha: form.commitSha.trim() || undefined,
        hackathonId,
      });
      if (res.validation) {
        const pinnedSha = res.validation.commitSha || form.commitSha;
        lastAutoPinnedShaRef.current = res.validation.commitSha || "";
        onChangeForm({
          githubLink: res.validation.canonicalUrl || url,
          branch: res.validation.resolvedBranch || res.validation.defaultBranch || form.branch,
          commitSha: pinnedSha,
        });
        if (res.validation.ownershipVerified === false) {
          setValidationResult(null);
          setVerificationStatus("ownership_mismatch");
          setVerificationErrorView({
            status: "ownership_mismatch",
            title: "Team Repository Ownership Mismatch",
            message:
              res.validation.ownershipNote ||
              "Repository owner must match a verified member of your current team.",
          });
          toast(
            res.validation.ownershipNote || "Repository owner does not match your team.",
            "error"
          );
        } else {
          setValidationResult(res.validation);
          setVerificationStatus("verified");
          setVerificationErrorView(null);
          toast(
            `Verified ${res.validation.fullName} @ ${(res.validation.commitSha || "").slice(0, 7) || "HEAD"}`,
            "success"
          );
        }
      }
    } catch (err: any) {
      const classified = classifyRepoVerificationError(err);
      setValidationResult(null);
      setVerificationStatus(classified.status);
      setVerificationErrorView(classified);
      toast(classified.message, "error");
    } finally {
      inFlightValidateRef.current = false;
      setValidating(false);
    }
  };

  const handleConnectGithubOAuth = async () => {
    setOauthConnecting(true);
    try {
      const res = await githubRepoApi.getRepoAccessUrl(window.location.href);
      if (res.authorizationUrl && res.isLiveConfigured) {
        window.location.href = res.authorizationUrl;
      } else {
        toast(
          res.error ||
            "GitHub OAuth private repo access is not configured on this server yet. You can still submit public repositories.",
          "info"
        );
      }
    } catch (err: any) {
      toast(
        err?.response?.data?.message || err?.message || "Failed to initiate GitHub OAuth",
        "error"
      );
    } finally {
      setOauthConnecting(false);
    }
  };

  const handleDisconnectGithubOAuth = async () => {
    setOauthDisconnecting(true);
    try {
      await githubRepoApi.revokeRepoAccess();
      await loadRepoAccessStatus();
      toast("GitHub private repository access disconnected.", "success");
    } catch (err: any) {
      toast(
        err?.response?.data?.message || err?.message || "Failed to disconnect GitHub access",
        "error"
      );
    } finally {
      setOauthDisconnecting(false);
    }
  };

  const persistedVerified = Boolean(roundSub?.repoVerified);
  const persistedCommit = roundSub?.commitSha || "";
  const persistedBranch = roundSub?.branch || "";
  const persistedFiles: string[] = Array.isArray(roundSub?.detectedProjectFiles)
    ? roundSub.detectedProjectFiles
    : [];
  const githubRequired = selectedRound?.submissionRequirements?.github !== false;

  return (
    <div className="space-y-5">
      {/* Qualification Gate Banner */}
      {!isQualified && (
        <div className="rounded-xl border-2 border-rose-400 bg-rose-50 p-4 text-xs text-rose-900 flex items-start gap-3 shadow-[2px_2px_0_#FB7185]">
          <ShieldAlert className="h-5 w-5 text-rose-600 shrink-0 mt-0.5" />
          <div>
            <p className="font-extrabold text-sm">
              {isEliminated
                ? `Team ${teamStatus === "disqualified" ? "Disqualified" : "Eliminated"}`
                : `Round ${roundNumber} Requires Round ${roundNumber - 1} Qualification`}
            </p>
            <p className="mt-0.5 leading-relaxed">
              {isEliminated
                ? "Your team is no longer eligible to submit deliverables for this round."
                : `Only teams qualified from Round ${roundNumber - 1} can submit a GitHub repository for Round ${roundNumber}. Your team is currently qualified up to Round ${currentQualifiedRound}.`}
            </p>
          </div>
        </div>
      )}

      {/* Immutability / Provenance Banner for Submitted or Locked Repos */}
      {roundSub && (roundSub.githubLink || roundSub.submittedAt) && (
        <div className="rounded-xl border-2 border-[var(--hackhub-ink)] bg-[#FFF8E7] p-4 text-xs space-y-2.5 shadow-[2px_2px_0_var(--hackhub-ink)]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <GitBranch className="h-4 w-4 text-[#FF6534]" />
              <span className="font-extrabold text-[var(--hackhub-ink)]">
                Submitted Repository Provenance
              </span>
              {roundSub.version && (
                <Badge tone="muted" className="text-[10px] font-mono">
                  v{roundSub.version}
                </Badge>
              )}
              {isImmutable && (
                <Badge tone="warning" className="text-[10px] inline-flex items-center gap-1">
                  <Lock className="h-2.5 w-2.5" /> Frozen
                </Badge>
              )}
            </div>
            {persistedVerified && (
              <Badge tone="success" className="text-[10px] inline-flex items-center gap-1">
                <CheckCircle2 className="h-3 w-3" /> Verified
              </Badge>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="font-bold text-slate-600 shrink-0">Repo:</span>
              {roundSub.githubLink ? (
                <a
                  href={roundSub.githubLink}
                  target="_blank"
                  rel="noreferrer"
                  className="font-mono text-[#0284C7] hover:underline truncate inline-flex items-center gap-1"
                >
                  {roundSub.repoOwner && roundSub.repoName
                    ? `${roundSub.repoOwner}/${roundSub.repoName}`
                    : roundSub.githubLink}
                  <ExternalLink className="h-3 w-3 shrink-0" />
                </a>
              ) : (
                <span className="text-slate-400">Not set</span>
              )}
            </div>
            <div>
              <span className="font-bold text-slate-600">Visibility: </span>
              <span className="capitalize font-semibold text-slate-800">
                {roundSub.repoVisibility || "Unknown"}
              </span>
              {roundSub.repoAccessMethod && roundSub.repoAccessMethod !== "unverified" && (
                <span className="text-slate-500"> ({roundSub.repoAccessMethod})</span>
              )}
            </div>
            <div>
              <span className="font-bold text-slate-600">Branch: </span>
              <span className="font-mono font-semibold text-slate-800">
                {persistedBranch || "default"}
              </span>
            </div>
            <div className="min-w-0">
              <span className="font-bold text-slate-600">Commit SHA: </span>
              <span className="font-mono font-semibold text-slate-800 break-all">
                {persistedCommit ? persistedCommit.slice(0, 12) : "Not pinned"}
              </span>
            </div>
            {roundSub.submittedAt && (
              <div className="sm:col-span-2">
                <span className="font-bold text-slate-600">Submitted At: </span>
                <span className="text-slate-700">
                  {new Date(roundSub.submittedAt).toLocaleString()}
                </span>
              </div>
            )}
          </div>

          {persistedFiles.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <span className="text-[10px] font-bold text-slate-500 uppercase mr-1">
                Detected Files:
              </span>
              {persistedFiles.slice(0, 8).map((f) => (
                <span
                  key={f}
                  className="px-2 py-0.5 rounded-md bg-white border border-slate-300 font-mono text-[10px] text-slate-700"
                >
                  {f}
                </span>
              ))}
            </div>
          )}

            {roundSub?.repoInspection && (
            <div className="rounded-lg border border-amber-200 bg-white/80 p-2.5 text-[11px] space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-slate-700">
                  Execution Readiness Plan ({roundSub.repoInspection.framework || roundSub.repoInspection.language || "Detected Stack"})
                </span>
                {roundSub.repoInspection.confidence && (
                  <Badge tone="muted" className="text-[10px] uppercase">
                    {roundSub.repoInspection.confidence} confidence
                  </Badge>
                )}
              </div>
              {roundSub.repoInspection.commands?.startCommand && (
                <p className="font-mono text-[10px] text-slate-600 truncate">
                  Start: {roundSub.repoInspection.commands.startCommand} · Health: {(roundSub.repoInspection.healthPaths || ["/"]).join(", ")}
                </p>
              )}
            </div>
          )}

          {executionSummary && Number(executionSummary.roundNumber) === Number(roundNumber) && (
            <div className="rounded-lg border border-slate-200 bg-white p-2.5 text-[11px] space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-slate-800">
                  Latest Judge Sandbox Check · {executionSummary.framework || executionSummary.language || "Automated Verification"}
                </span>
                <Badge
                  tone={
                    executionSummary.status === "COMPLETED"
                      ? "success"
                      : [
                          "PARTIAL_SUCCESS",
                          "QUEUED",
                          "PREPARING",
                          "CLONING_SOURCE",
                          "VALIDATING_SOURCE",
                          "DETECTING_RUNTIME",
                          "INSTALLING_DEPENDENCIES",
                          "BUILDING",
                          "RUNNING_TESTS",
                          "STARTING_APPLICATION",
                          "CAPTURING_EVIDENCE",
                          "ANALYZING_RESULTS",
                        ].includes(executionSummary.status)
                        ? "warning"
                        : "danger"
                  }
                  className="text-[10px] uppercase"
                >
                  {executionSummary.status}
                  {executionSummary.errorCode ? ` · ${executionSummary.errorCode}` : ""}
                </Badge>
              </div>
              <div className="flex flex-wrap gap-3 text-[10px] text-slate-600">
                {executionSummary.installStatus && <span>Install: <strong>{executionSummary.installStatus}</strong></span>}
                {executionSummary.buildStatus && <span>Build: <strong>{executionSummary.buildStatus}</strong></span>}
                {executionSummary.testStatus && <span>Tests: <strong>{executionSummary.testStatus}</strong></span>}
                {executionSummary.runtimeStatus && <span>Runtime: <strong>{executionSummary.runtimeStatus}</strong></span>}
              </div>
              {executionSummary.failureReason && (
                <p className="text-[10px] text-rose-700">{executionSummary.failureReason}</p>
              )}
            </div>
          )}
        </div>
      )}

      {/* Interactive Student Round 2 Docker Sandbox & Live Preview */}
      <StudentExecutionPreviewCard
        submissionId={submissionId}
        roundNumber={roundNumber}
        hasSavedRepo={Boolean(roundSub?.githubLink && String(roundSub.githubLink).trim())}
        repoUrl={form.githubLink}
      />

      {/* Personal GitHub OAuth Access (shared for team leader & delegated team members, NO PAT inputs) */}
      <div className="rounded-xl border-2 border-slate-200 bg-slate-50/90 p-3.5 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <KeyRound className="h-4 w-4 text-slate-700 shrink-0 mt-0.5" />
          <div>
            <p className="font-bold text-[var(--hackhub-ink)]">
              GitHub OAuth Access (Required for Verification &amp; Private Repos)
            </p>
            {accessLoading ? (
              <p className="text-[11px] text-slate-500">Checking GitHub authorization status...</p>
            ) : repoAccess?.tokenNeedsReconnect ||
              repoAccess?.authStatus === "account_mismatch" ||
              repoAccess?.authStatus === "insufficient_scope" ||
              repoAccess?.authStatus === "needs_reconnect" ? (
              <p className="text-[11px] text-amber-800 font-medium">
                {repoAccess.authStatus === "account_mismatch"
                  ? `Stored GitHub OAuth session does not match @${repoAccess.githubUsername || "your linked account"}. Reconnect GitHub OAuth to continue verifying repositories.`
                  : repoAccess.authStatus === "insufficient_scope"
                    ? `GitHub OAuth session for @${repoAccess.githubUsername || "your account"} lacks required repository scope. Reconnect GitHub OAuth.`
                    : `Your GitHub OAuth session needs to be reconnected${repoAccess.githubUsername ? ` for @${repoAccess.githubUsername}` : ""}. Click "Reconnect GitHub OAuth" to restore verification.`}
              </p>
            ) : repoAccess?.oauthConnected ?? repoAccess?.hasPrivateRepoAccess ? (
              <p className="text-[11px] text-emerald-700 font-medium">
                OAuth connected as <strong>@{repoAccess.githubUsername}</strong>
                {repoAccess.githubId ? ` (ID #${repoAccess.githubId})` : ""} using your{" "}
                <strong>5,000 req/hr personal quota</strong> and encrypted{" "}
                <code className="bg-emerald-100 px-1 rounded">
                  {repoAccess.scope || "repo"}
                </code>{" "}
                scope. Repositories owned by any verified member of your team are eligible.
              </p>
            ) : repoAccess?.githubVerified && repoAccess?.githubUsername ? (
              <p className="text-[11px] text-amber-800 font-medium">
                Linked GitHub identity: <strong>@{repoAccess.githubUsername}</strong>
                {repoAccess.githubId ? ` (ID #${repoAccess.githubId})` : ""} —{" "}
                <strong>GitHub OAuth token is not connected yet</strong>. Connect GitHub OAuth
                before verifying so requests run with your personal 5,000 req/hr quota and private
                repository access.
              </p>
            ) : (
              <p className="text-[11px] text-slate-600">
                Connect your own GitHub OAuth account (never paste Personal Access Tokens). Either
                authorized team member can verify repositories owned by any verified member of your
                team.
              </p>
            )}
          </div>
        </div>
        {!isImmutable && (
          <div className="shrink-0 flex items-center gap-2">
            {(repoAccess?.tokenNeedsReconnect ||
              repoAccess?.authStatus === "account_mismatch" ||
              repoAccess?.authStatus === "insufficient_scope" ||
              repoAccess?.authStatus === "needs_reconnect") && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={oauthConnecting}
                onClick={handleConnectGithubOAuth}
                className="border-2 border-[var(--hackhub-ink)] bg-amber-100 text-[var(--hackhub-ink)] hover:bg-amber-200 rounded-full text-xs font-bold shadow-[1px_1px_0_var(--hackhub-ink)] flex items-center gap-1.5"
              >
                {oauthConnecting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Link2 className="h-3.5 w-3.5" />
                )}
                Reconnect GitHub OAuth
              </Button>
            )}
            {(repoAccess?.oauthConnected ?? repoAccess?.hasPrivateRepoAccess) ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={oauthDisconnecting}
                onClick={handleDisconnectGithubOAuth}
                className="border-2 border-slate-400 bg-white text-slate-700 hover:bg-slate-100 rounded-full text-xs font-bold flex items-center gap-1.5"
              >
                {oauthDisconnecting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Unlink className="h-3.5 w-3.5" />
                )}
                Disconnect
              </Button>
            ) : !(
                repoAccess?.tokenNeedsReconnect ||
                repoAccess?.authStatus === "account_mismatch" ||
                repoAccess?.authStatus === "insufficient_scope" ||
                repoAccess?.authStatus === "needs_reconnect"
              ) ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={oauthConnecting}
                onClick={handleConnectGithubOAuth}
                className="border-2 border-[var(--hackhub-ink)] bg-white text-[var(--hackhub-ink)] hover:bg-slate-100 rounded-full text-xs font-bold shadow-[1px_1px_0_var(--hackhub-ink)] flex items-center gap-1.5"
              >
                {oauthConnecting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Link2 className="h-3.5 w-3.5" />
                )}
                Connect GitHub OAuth
              </Button>
            ) : null}
          </div>
        )}
      </div>

      {/* Project Title */}
      <div>
        <Label
          htmlFor="r2-title"
          className="font-bold text-[11px] uppercase tracking-wider text-[var(--hackhub-ink)]"
        >
          Project Title *
        </Label>
        <Input
          id="r2-title"
          placeholder="e.g. AI-Powered Autonomous Fleet Coordinator"
          value={form.title}
          disabled={disableFields}
          onChange={(e) => onChangeForm({ title: e.target.value })}
          className="mt-1 border-2 border-[var(--hackhub-ink)]/20 rounded-xl text-xs sm:text-sm font-medium"
        />
      </div>

      {/* Mandatory GitHub Repository URL + Verify Button */}
      <div className="rounded-xl border-2 border-[var(--hackhub-ink)]/20 bg-white p-4 space-y-3">
        <div>
          <Label
            htmlFor="r2-githubLink"
            className="font-bold text-[11px] uppercase tracking-wider text-[var(--hackhub-ink)] flex items-center gap-1.5"
          >
            <GitBranch className="h-3.5 w-3.5 text-[#FF6534]" /> GitHub Repository URL{" "}
            {githubRequired ? "*" : "(Optional)"}
          </Label>
          <div className="mt-1.5 flex flex-col sm:flex-row gap-2">
            <Input
              id="r2-githubLink"
              placeholder="https://github.com/your-org/your-repo"
              value={form.githubLink}
              disabled={disableFields}
              onChange={(e) => {
                const nextUrl = e.target.value;
                const clearAutoPin =
                  Boolean(lastAutoPinnedShaRef.current) && form.commitSha === lastAutoPinnedShaRef.current;
                if (clearAutoPin) {
                  lastAutoPinnedShaRef.current = "";
                }
                onChangeForm({
                  githubLink: nextUrl,
                  ...(clearAutoPin ? { commitSha: "" } : {}),
                });
                if (validationResult) setValidationResult(null);
                if (verificationErrorView) setVerificationErrorView(null);
                if (verificationStatus !== "idle") setVerificationStatus("idle");
              }}
              className="border-2 border-[var(--hackhub-ink)]/20 rounded-xl text-xs font-mono flex-1"
            />
            <Button
              type="button"
              variant="outline"
              disabled={disableFields || validating || !form.githubLink.trim()}
              onClick={handleValidateRepo}
              className="border-2 border-[var(--hackhub-ink)] bg-[#FFF8E7] hover:bg-amber-100 text-[var(--hackhub-ink)] rounded-xl font-bold text-xs px-4 shadow-[2px_2px_0_var(--hackhub-ink)] shrink-0 flex items-center justify-center gap-1.5"
            >
              {validating ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-700" />
              )}
              {validating ? "Verifying..." : "Verify Repository"}
            </Button>
          </div>
        </div>

        {/* Branch & Commit Pinning */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <Label
              htmlFor="r2-branch"
              className="font-bold text-[10px] uppercase tracking-wider text-slate-600"
            >
              Branch (optional — defaults to repo default)
            </Label>
            <Input
              id="r2-branch"
              placeholder="main"
              value={form.branch}
              disabled={disableFields}
              onChange={(e) => {
                const nextBranch = e.target.value;
                const clearAutoPin =
                  Boolean(lastAutoPinnedShaRef.current) && form.commitSha === lastAutoPinnedShaRef.current;
                if (clearAutoPin) {
                  lastAutoPinnedShaRef.current = "";
                }
                onChangeForm({
                  branch: nextBranch,
                  ...(clearAutoPin ? { commitSha: "" } : {}),
                });
                if (validationResult) setValidationResult(null);
                if (verificationErrorView) setVerificationErrorView(null);
                if (verificationStatus !== "idle") setVerificationStatus("idle");
              }}
              className="mt-1 border-2 border-[var(--hackhub-ink)]/15 rounded-xl text-xs font-mono"
            />
          </div>
          <div>
            <Label
              htmlFor="r2-commitSha"
              className="font-bold text-[10px] uppercase tracking-wider text-slate-600"
            >
              Target Commit SHA (auto-pinned on verify)
            </Label>
            <Input
              id="r2-commitSha"
              placeholder="Auto-resolved from branch HEAD"
              value={form.commitSha}
              disabled={disableFields}
              onChange={(e) => {
                lastAutoPinnedShaRef.current = "";
                onChangeForm({ commitSha: e.target.value });
                if (validationResult) setValidationResult(null);
                if (verificationErrorView) setVerificationErrorView(null);
                if (verificationStatus !== "idle") setVerificationStatus("idle");
              }}
              className="mt-1 border-2 border-[var(--hackhub-ink)]/15 rounded-xl text-xs font-mono"
            />
          </div>
        </div>

        {/* Inline Verification State Feedback (9 explicit states) */}
        {verificationStatus === "verifying" && (
          <div className="rounded-lg border border-amber-300 bg-amber-50/80 px-3 py-2 text-xs text-amber-900 flex items-center gap-2">
            <Loader2 className="h-4 w-4 animate-spin text-amber-700 shrink-0" />
            <span>Verifying GitHub repository, branch, and commit SHA...</span>
          </div>
        )}

        {verificationErrorView && verificationStatus !== "verifying" && (
          <div
            data-verification-status={verificationErrorView.status}
            className={cn(
              "rounded-lg border px-3 py-2.5 text-xs flex flex-col sm:flex-row sm:items-start justify-between gap-2.5",
              verificationErrorView.status === "rate_limited" ||
                verificationErrorView.status === "temporarily_unavailable"
                ? "border-amber-300 bg-amber-50 text-amber-950"
                : "border-rose-300 bg-rose-50 text-rose-900"
            )}
          >
            <div className="flex items-start gap-2 min-w-0">
              <AlertTriangle
                className={cn(
                  "h-4 w-4 shrink-0 mt-0.5",
                  verificationErrorView.status === "rate_limited" ||
                    verificationErrorView.status === "temporarily_unavailable"
                    ? "text-amber-600"
                    : "text-rose-600"
                )}
              />
              <div className="space-y-0.5 min-w-0">
                <p className="font-bold">{verificationErrorView.title}</p>
                <p className="leading-relaxed">{verificationErrorView.message}</p>
                {verificationErrorView.retryHint && (
                  <p className="text-[11px] font-semibold opacity-90">
                    {verificationErrorView.retryHint}
                  </p>
                )}
              </div>
            </div>
            {!isImmutable &&
              (verificationErrorView.showReconnectOAuth ||
                verificationErrorView.showConnectOAuth) && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={oauthConnecting}
                  onClick={handleConnectGithubOAuth}
                  className="border-2 border-[var(--hackhub-ink)] bg-white text-[var(--hackhub-ink)] hover:bg-slate-100 rounded-full text-[11px] font-bold shrink-0 flex items-center gap-1.5"
                >
                  {oauthConnecting ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Link2 className="h-3 w-3" />
                  )}
                  {verificationErrorView.showReconnectOAuth
                    ? "Reconnect GitHub OAuth"
                    : "Connect GitHub OAuth"}
                </Button>
              )}
          </div>
        )}

        {/* Inline Validation Success Card */}
        {verificationStatus === "verified" && validationResult && (
          <div className="rounded-xl border-2 border-emerald-300 bg-emerald-50/70 p-3.5 text-xs space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-emerald-700" />
                <span className="font-extrabold text-emerald-950 font-mono">
                  {validationResult.fullName}
                </span>
                <Badge
                  tone={validationResult.visibility === "private" ? "warning" : "success"}
                  className="text-[10px] uppercase"
                >
                  {validationResult.visibility}
                </Badge>
              </div>
              <span className="font-mono text-[10px] bg-white border border-emerald-300 px-2 py-0.5 rounded-full text-emerald-900">
                {validationResult.resolvedBranch} @ {validationResult.commitSha.slice(0, 7)}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-emerald-900">
              <span>
                <strong>Default Branch:</strong> {validationResult.defaultBranch}
              </span>
              {validationResult.verifiedAt && (
                <span>
                  <strong>Verified:</strong>{" "}
                  {new Date(validationResult.verifiedAt).toLocaleTimeString([], {
                    hour: "numeric",
                    minute: "2-digit",
                  })}
                </span>
              )}
              <span>
                <strong>Language:</strong> {validationResult.language || "Mixed"}
              </span>
              <span>
                <strong>README:</strong> {validationResult.hasReadme ? "Present" : "Missing"}
              </span>
              <span>
                <strong>Ownership:</strong>{" "}
                {validationResult.ownershipVerified ? (
                  <span className="text-emerald-700 font-bold">Verified</span>
                ) : (
                  <span className="text-amber-700 font-semibold">
                    {validationResult.ownershipNote || "Unverified"}
                  </span>
                )}
              </span>
            </div>

            {validationResult.detectedProjectFiles?.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <FileCode2 className="h-3.5 w-3.5 text-emerald-700 mr-0.5" />
                {validationResult.detectedProjectFiles.slice(0, 10).map((f) => (
                  <span
                    key={f}
                    className="px-2 py-0.5 rounded bg-white border border-emerald-200 font-mono text-[10px] text-emerald-900"
                  >
                    {f}
                  </span>
                ))}
              </div>
            )}

            {validationResult.inspectionPlan && (
              <div className="rounded-lg border border-emerald-200 bg-white/90 p-3 text-[11px] space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-extrabold text-emerald-950">
                    Execution Plan: {validationResult.inspectionPlan.framework} ({validationResult.inspectionPlan.packageManager})
                  </span>
                  <Badge tone="muted" className="text-[10px] uppercase">
                    {validationResult.inspectionPlan.confidence} confidence
                  </Badge>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 text-[10px] font-mono text-slate-700">
                  {validationResult.inspectionPlan.commands?.installCommand && (
                    <div>Install: {validationResult.inspectionPlan.commands.installCommand}</div>
                  )}
                  {validationResult.inspectionPlan.commands?.buildCommand && (
                    <div>Build: {validationResult.inspectionPlan.commands.buildCommand}</div>
                  )}
                  {validationResult.inspectionPlan.commands?.testCommand && (
                    <div>Test: {validationResult.inspectionPlan.commands.testCommand}</div>
                  )}
                  {validationResult.inspectionPlan.commands?.startCommand && (
                    <div>Start: {validationResult.inspectionPlan.commands.startCommand}</div>
                  )}
                </div>
                {validationResult.inspectionPlan.envVarNames?.length > 0 && (
                  <div className="text-[10px] text-slate-600">
                    <strong>Env Keys Required (.env.example):</strong>{" "}
                    <span className="font-mono">
                      {validationResult.inspectionPlan.envVarNames.join(", ")}
                    </span>
                  </div>
                )}
                {validationResult.inspectionPlan.warnings?.length > 0 && (
                  <div className="rounded border border-amber-200 bg-amber-50 px-2 py-1 text-[10px] text-amber-900">
                    {validationResult.inspectionPlan.warnings.join(" • ")}
                  </div>
                )}
              </div>
            )}

            {validationResult.recentCommits && validationResult.recentCommits.length > 0 && (
              <div>
                <Label className="text-[10px] font-bold uppercase text-emerald-900">
                  Pin a Recent Commit
                </Label>
                <select
                  aria-label="Pin a Recent Commit"
                  disabled={disableFields}
                  value={form.commitSha}
                  onChange={(e) => {
                    onChangeForm({ commitSha: e.target.value });
                    if (verificationErrorView) setVerificationErrorView(null);
                  }}
                  className="mt-1 w-full rounded-lg border border-emerald-300 bg-white px-2.5 py-1.5 text-[11px] font-mono text-slate-800"
                >
                  {validationResult.recentCommits.map((c) => (
                    <option key={c.sha} value={c.sha}>
                      {c.shortSha} — {c.message.slice(0, 60)} ({c.author})
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Optional Project Description */}
      <div>
        <Label
          htmlFor="r2-description"
          className="font-bold text-[11px] uppercase tracking-wider text-[var(--hackhub-ink)]"
        >
          Project &amp; Architecture Description (Optional)
        </Label>
        <Textarea
          id="r2-description"
          rows={3}
          placeholder="Summarize implemented features, system architecture, APIs, models, and what changed since Round 1..."
          value={form.description}
          disabled={disableFields}
          onChange={(e) => onChangeForm({ description: e.target.value })}
          className="mt-1 border-2 border-[var(--hackhub-ink)]/20 rounded-xl text-xs sm:text-sm font-medium"
        />
      </div>

      {/* Optional Tech Stack & Live Demo */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
        <div>
          <Label
            htmlFor="r2-demoLink"
            className="font-bold text-[11px] uppercase tracking-wider text-[var(--hackhub-ink)] flex items-center gap-1.5"
          >
            <Globe className="h-3.5 w-3.5 text-slate-700" /> Deployment / Live Demo URL (Optional)
          </Label>
          <Input
            id="r2-demoLink"
            placeholder="https://your-demo.vercel.app"
            value={form.demoLink}
            disabled={disableFields}
            onChange={(e) => onChangeForm({ demoLink: e.target.value })}
            className="mt-1 border-2 border-[var(--hackhub-ink)]/20 rounded-xl text-xs font-mono"
          />
        </div>
        <div>
          <Label
            htmlFor="r2-techStack"
            className="font-bold text-[11px] uppercase tracking-wider text-[var(--hackhub-ink)]"
          >
            Tech Stack (comma-separated, optional)
          </Label>
          <Input
            id="r2-techStack"
            placeholder="React, Node.js, Express, FastAPI, MongoDB"
            value={form.techStack}
            disabled={disableFields}
            onChange={(e) => onChangeForm({ techStack: e.target.value })}
            className="mt-1 border-2 border-[var(--hackhub-ink)]/20 rounded-xl text-xs sm:text-sm font-medium"
          />
        </div>
      </div>

      {/* Optional Setup Instructions */}
      <div>
        <Label
          htmlFor="r2-setupInstructions"
          className="font-bold text-[11px] uppercase tracking-wider text-[var(--hackhub-ink)] flex items-center gap-1.5"
        >
          <Terminal className="h-3.5 w-3.5 text-slate-700" /> Setup &amp; Run Instructions (Optional)
        </Label>
        <Textarea
          id="r2-setupInstructions"
          rows={3}
          placeholder="e.g. npm install && npm run build && npm start (or frontend/ + backend/ start commands)"
          value={form.setupInstructions}
          disabled={disableFields}
          onChange={(e) => onChangeForm({ setupInstructions: e.target.value })}
          className="mt-1 border-2 border-[var(--hackhub-ink)]/20 rounded-xl text-xs font-mono"
        />
      </div>

      {/* Optional Environment Configuration Documentation (Non-Secret) */}
      <div>
        <Label
          htmlFor="r2-envDocs"
          className="font-bold text-[11px] uppercase tracking-wider text-[var(--hackhub-ink)] flex items-center gap-1.5"
        >
          <Info className="h-3.5 w-3.5 text-slate-700" /> Environment Config Docs — Names Only (Optional)
        </Label>
        <div className="mt-1 mb-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-[11px] text-amber-900 flex items-center gap-2">
          <AlertTriangle className="h-3.5 w-3.5 text-amber-600 shrink-0" />
          <span>
            <strong>Do NOT enter secret values, API keys, passwords, or tokens.</strong> List only
            variable names and purpose (e.g. <code>PORT=5000</code>,{" "}
            <code>DATABASE_URL=&lt;placeholder&gt;</code>).
          </span>
        </div>
        <Textarea
          id="r2-envDocs"
          rows={2}
          placeholder="PORT=5000 — HTTP server port&#10;MONGO_URI=<provided-via-env> — MongoDB connection string"
          value={form.envDocs}
          disabled={disableFields}
          onChange={(e) => onChangeForm({ envDocs: e.target.value })}
          className="border-2 border-[var(--hackhub-ink)]/20 rounded-xl text-xs font-mono"
        />
      </div>

      {/* Optional Slide / Video URLs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
        <div>
          <Label
            htmlFor="r2-presentationLink"
            className="font-bold text-[11px] uppercase tracking-wider text-[var(--hackhub-ink)] flex items-center gap-1.5"
          >
            <Presentation className="h-3.5 w-3.5 text-slate-700" /> Architecture Deck URL (Optional)
          </Label>
          <Input
            id="r2-presentationLink"
            placeholder="https://docs.google.com/presentation/d/..."
            value={form.presentationLink}
            disabled={disableFields}
            onChange={(e) => onChangeForm({ presentationLink: e.target.value })}
            className="mt-1 border-2 border-[var(--hackhub-ink)]/20 rounded-xl text-xs font-mono"
          />
        </div>
        <div>
          <Label
            htmlFor="r2-videoLink"
            className="font-bold text-[11px] uppercase tracking-wider text-[var(--hackhub-ink)] flex items-center gap-1.5"
          >
            <Video className="h-3.5 w-3.5 text-slate-700" /> Walkthrough Video URL (Optional)
          </Label>
          <Input
            id="r2-videoLink"
            placeholder="https://youtube.com/watch?v=... or loom.com"
            value={form.videoLink}
            disabled={disableFields}
            onChange={(e) => onChangeForm({ videoLink: e.target.value })}
            className="mt-1 border-2 border-[var(--hackhub-ink)]/20 rounded-xl text-xs font-mono"
          />
        </div>
      </div>

      {/* Action Buttons Row */}
      {!isLeader && !isDelegated ? (
        <div
          className={cn(
            "flex items-center gap-2.5 rounded-2xl border-2 px-5 py-3 text-xs font-bold shadow-[2px_2px_0_#FCD34D]",
            delegationStatus === "revoked"
              ? "border-rose-300 bg-rose-50 text-rose-900 shadow-[2px_2px_0_#FDA4AF]"
              : "border-amber-300 bg-amber-50 text-amber-900"
          )}
        >
          <Lock
            className={cn(
              "h-4 w-4 shrink-0",
              delegationStatus === "revoked" ? "text-rose-700" : "text-amber-700"
            )}
          />
          <span>
            {delegationStatus === "revoked"
              ? `Delegated Round ${roundNumber} access was revoked by ${leaderName}. Editing drafts, uploading files, and submitting are disabled.`
              : `Viewing shared team repository details. Only your Team Leader (${leaderName}) or an authorized delegated member can edit drafts or submit Round ${roundNumber}.`}
          </span>
        </div>
      ) : !isLeader && isDelegated ? (
        <div className="space-y-3 pt-2">
          {isLocked && effectiveLockReason && (
            <p className="text-[11px] font-semibold text-amber-800">{effectiveLockReason}</p>
          )}

          {resolvedAuth?.approvalStatus === "rejected" && resolvedAuth.rejectionReason && (
            <div className="rounded-xl border-2 border-rose-300 bg-rose-50 px-4 py-2.5 text-xs text-rose-900">
              <p className="font-bold">Team Leader Rejected Approval Request</p>
              <p>{resolvedAuth.rejectionReason}</p>
            </div>
          )}

          {(resolvedAuth?.approvalStatus === "invalidated" ||
            (!resolvedAuth?.isApprovedCurrent && resolvedAuth?.approvalStatus === "approved")) && (
            <div className="rounded-xl border-2 border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
              <p className="font-bold">Fresh Approval Needed</p>
              <p>{resolvedAuth.invalidationReason}</p>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              onClick={onSaveDraft}
              disabled={disableFields || isSaving}
              className="bg-[#FF6534] hover:bg-[#E55729] text-white border-2 border-[var(--hackhub-ink)] rounded-full font-bold text-xs sm:text-sm px-6 py-2.5 shadow-[2px_2px_0_var(--hackhub-ink)] flex items-center gap-2"
            >
              {isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              Save Draft
            </Button>

            {onRequestApproval &&
              !resolvedAuth?.isRoundSubmitted &&
              !resolvedAuth?.isApprovedCurrent &&
              resolvedAuth?.approvalStatus !== "awaiting_approval" && (
                <Button
                  type="button"
                  onClick={onRequestApproval}
                  disabled={disableFields || isRequestingApproval || isSaving}
                  className="bg-white hover:bg-[var(--hackhub-cream)] text-[var(--hackhub-ink)] border-2 border-[var(--hackhub-ink)] rounded-full font-bold text-xs sm:text-sm px-5 py-2.5 shadow-[2px_2px_0_var(--hackhub-ink)] flex items-center gap-2"
                >
                  {isRequestingApproval ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Clock className="h-4 w-4" />
                  )}
                  {resolvedAuth?.approvalStatus === "invalidated" ||
                  resolvedAuth?.approvalStatus === "rejected"
                    ? "Request Fresh Approval"
                    : "Request Approval"}
                </Button>
              )}

            {resolvedAuth?.approvalStatus === "awaiting_approval" && !resolvedAuth?.isRoundSubmitted && (
              <Badge tone="warning" className="text-xs px-3 py-1.5">
                Waiting for Team Leader ({leaderName}) Approval
              </Badge>
            )}

            {resolvedAuth?.canFinalSubmit && (
              <Button
                type="button"
                onClick={onOpenConfirmSubmit}
                disabled={disableFields || isSubmitting}
                className="bg-emerald-600 hover:bg-emerald-700 text-white border-2 border-[var(--hackhub-ink)] rounded-full font-bold text-xs sm:text-sm px-6 py-2.5 shadow-[2px_2px_0_var(--hackhub-ink)] flex items-center gap-2"
              >
                {isSubmitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
                Submit Round {roundNumber}
              </Button>
            )}

            {!hasSubmitPermission && !resolvedAuth?.isRoundSubmitted && (
              <div className="flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2 text-[11px] font-semibold text-amber-900">
                <Lock className="h-3.5 w-3.5 text-amber-700 shrink-0" />
                <span>
                  {permissionScope === "DRAFT_AND_UPLOAD" && resolvedAuth?.isApprovedCurrent
                    ? `Draft approved, but Draft & Upload access cannot finalize submission without SUBMIT_ROUND permission from ${leaderName}.`
                    : `Draft & Upload access only. Request approval and obtain SUBMIT_ROUND permission from ${leaderName} to finalize Round ${roundNumber}.`}
                </span>
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-2 pt-2">
          {isLocked && effectiveLockReason && (
            <p className="text-[11px] font-semibold text-amber-800">{effectiveLockReason}</p>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              onClick={onSaveDraft}
              disabled={disableFields || isSaving}
              className="bg-[#FF6534] hover:bg-[#E55729] text-white border-2 border-[var(--hackhub-ink)] rounded-full font-bold text-xs sm:text-sm px-6 py-2.5 shadow-[2px_2px_0_var(--hackhub-ink)] flex items-center gap-2"
            >
              {isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              Save Draft
            </Button>

            <Button
              type="button"
              onClick={onOpenConfirmSubmit}
              disabled={disableFields || isSubmitting}
              className="bg-white hover:bg-slate-50 text-[var(--hackhub-ink)] border-2 border-[var(--hackhub-ink)] rounded-full font-bold text-xs sm:text-sm px-6 py-2.5 shadow-[2px_2px_0_var(--hackhub-ink)] flex items-center gap-2"
            >
              {isSubmitting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Send className="h-4 w-4" />
              )}
              Submit Round {roundNumber}
            </Button>
          </div>
        </div>
      )}

      {/* Utility class sanity helper to avoid unused cn lint warnings if not used */}
      <span className={cn("hidden")} aria-hidden="true" />
    </div>
  );
}
