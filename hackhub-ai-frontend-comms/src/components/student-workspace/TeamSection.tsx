import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  Users,
  Crown,
  User,
  GraduationCap,
  Sparkles,
  Key,
  MessageSquare,
  Activity,
  ShieldCheck,
  Loader2,
  UserMinus,
  RefreshCw,
  Lock,
  AlertCircle,
  Copy,
  Check,
  Mail,
  Edit2,
  Settings,
  ListTodo,
  FileText,
  Clock,
  Info,
  Send,
  ExternalLink,
  ChevronDown,
} from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Dialog } from "@/components/ui/Dialog";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { initials, cn } from "@/lib/utils";
import { useOpenThread } from "@/hooks/useConversations";
import { useToast } from "@/hooks/useToast";
import { useAuth } from "@/hooks/useAuth";
import { useInvalidateWorkspace } from "@/hooks/useStudentWorkspace";
import { teamsApi } from "@/api/teams";
import type { StudentWorkspaceData } from "@/api/studentWorkspace";
import type { WorkspaceSection } from "./WorkspaceSidebar";

interface TeamSectionProps {
  data: StudentWorkspaceData;
  onNavigateSection: (section: WorkspaceSection) => void;
}

type TeamTab = "members" | "settings" | "tasks" | "submission" | "history";

export function TeamSection({ data, onNavigateSection }: TeamSectionProps) {
  const { team, hackathon, activityStream } = data;
  const navigate = useNavigate();
  const { toast } = useToast();
  const { user } = useAuth();
  const invalidateWorkspace = useInvalidateWorkspace();
  const { myOrganizerTeam: messageOrgMut } = useOpenThread();

  // Active Tab
  const [activeTab, setActiveTab] = useState<TeamTab>("members");

  // Copy code feedback
  const [copiedCode, setCopiedCode] = useState(false);

  // Email Invitation State
  const [inviteEmail, setInviteEmail] = useState("");
  const [sendingInvite, setSendingInvite] = useState(false);
  const [inviteSuccessMsg, setInviteSuccessMsg] = useState<string | null>(null);
  const [inviteErrorMsg, setInviteErrorMsg] = useState<string | null>(null);

  // Edit Team Name State
  const [editNameOpen, setEditNameOpen] = useState(false);
  const [newTeamName, setNewTeamName] = useState(team?.teamName || "");
  const [updatingName, setUpdatingName] = useState(false);

  // Transfer Leadership State
  const [transferTarget, setTransferTarget] = useState<any | null>(null);
  const [transferring, setTransferring] = useState(false);

  // Remove Member State
  const [removeTarget, setRemoveTarget] = useState<any | null>(null);
  const [removingMember, setRemovingMember] = useState(false);

  // Invite code actions
  const [rotatingCode, setRotatingCode] = useState(false);
  const [revokingCode, setRevokingCode] = useState(false);

  // Authoritative team finalization lock status
  const isTeamFinalized = Boolean(
    team?.isFinalized ||
      hackathon?.teamsFormed ||
      hackathon?.lifecycleStage === "team_finalization" ||
      ["hackathon_active", "problem_allocation", "evaluation", "results", "completed"].includes(
        hackathon?.lifecycleStage || ""
      )
  );

  // Resolve leader and deduplicate member list
  const leaderId =
    team?.leader?._id ||
    (typeof team?.leader === "string" ? team.leader : null) ||
    data?.resolvedLeaderUser?._id ||
    null;

  const isCurrentUserLeader =
    data?.isLeader !== undefined
      ? Boolean(data.isLeader)
      : team?.isLeader !== undefined
      ? Boolean(team.isLeader)
      : Boolean(leaderId && user?._id && leaderId.toString() === user._id.toString());

  const memberList = (team?.members || []).map((m: any) => {
    const isThisLeader = leaderId ? m._id?.toString() === leaderId.toString() : false;
    return { ...m, isLeader: isThisLeader };
  });

  const hasLeaderInMembers = memberList.some((m: any) => m.isLeader);
  const allMembers = hasLeaderInMembers
    ? memberList
    : team?.leader && typeof team.leader === "object"
    ? [{ ...team.leader, isLeader: true }, ...memberList]
    : data?.resolvedLeaderUser
    ? [{ ...data.resolvedLeaderUser, isLeader: true }, ...memberList]
    : memberList;

  const currentLeaderObj =
    allMembers.find((m: any) => m.isLeader) ||
    (team?.leader && typeof team.leader === "object" ? team.leader : null) ||
    data?.resolvedLeaderUser ||
    null;

  const minTeamSize = hackathon?.minTeamSize || 2;
  const maxTeamSize = hackathon?.maxTeamSize || 4;

  // Authoritative 6-digit team invite code
  const rawCode = team?.inviteCode || team?.joinCode;
  const isValidCode = Boolean(rawCode && /^\d{6}$/.test(String(rawCode).trim()));
  const sixDigitCode = isValidCode ? String(rawCode).trim() : null;

  const handleCopyCode = () => {
    if (!sixDigitCode) {
      toast("No valid invite code available for this team", "error");
      return;
    }
    navigator.clipboard.writeText(sixDigitCode);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 2500);
    toast("Team invite code copied to clipboard", "success");
  };

  const handleRegenerateCode = async () => {
    if (!team?._id || !hackathon?._id) return;
    setRotatingCode(true);
    try {
      const res = await teamsApi.regenerateInviteCode(hackathon._id, team._id);
      toast(`New 6-digit invite code generated: ${res.inviteCode}`, "success");
      invalidateWorkspace(hackathon._id);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to regenerate invite code", "error");
    } finally {
      setRotatingCode(false);
    }
  };

  const handleRevokeCode = async () => {
    if (!team?._id || !hackathon?._id) return;
    setRevokingCode(true);
    try {
      const res = await teamsApi.revokeInviteCode(hackathon._id, team._id);
      toast(res.message || "Invite code revoked.", "info");
      invalidateWorkspace(hackathon._id);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to revoke invite code", "error");
    } finally {
      setRevokingCode(false);
    }
  };

  const handleMessageOrganizer = async () => {
    try {
      const result = await messageOrgMut.mutateAsync(hackathon._id);
      navigate("/student/messages", {
        state: { conversationId: result.conversation._id },
      });
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not open message thread", "error");
    }
  };

  const handleSendEmailInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setInviteSuccessMsg(null);
    setInviteErrorMsg(null);

    const email = inviteEmail.trim().toLowerCase();
    if (!email) {
      setInviteErrorMsg("Please enter teammate's registered email address.");
      return;
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      setInviteErrorMsg("Please enter a valid email format (e.g., student@college.edu).");
      return;
    }

    if (!team?._id || !hackathon?._id) return;

    setSendingInvite(true);
    try {
      const res = await teamsApi.inviteByEmail(hackathon._id, team._id, email);
      if (res.success) {
        setInviteSuccessMsg(
          `Invitation Sent Successfully. An invitation containing the team code has been sent to ${email}.`
        );
        setInviteEmail("");
        toast(`Invitation sent to ${email}`, "success");
        invalidateWorkspace(hackathon._id);
      } else {
        setInviteErrorMsg(res.message || "Failed to send email invitation.");
      }
    } catch (err: any) {
      const msg = err?.response?.data?.message || err?.message || "Failed to send invitation";
      setInviteErrorMsg(msg);
      toast(msg, "error");
    } finally {
      setSendingInvite(false);
    }
  };

  const handleUpdateTeamName = async () => {
    const trimmed = newTeamName.trim();
    if (!trimmed || !team?._id || !hackathon?._id) {
      return toast("Please enter a valid team name (2-50 characters)", "error");
    }
    setUpdatingName(true);
    try {
      const res = await teamsApi.updateTeamName(hackathon._id, team._id, trimmed);
      if (res.success) {
        toast("Team name updated successfully", "success");
        setEditNameOpen(false);
        invalidateWorkspace(hackathon._id);
      }
    } catch (err: any) {
      const msg = err?.response?.data?.message || err?.message || "Failed to update team name";
      toast(msg, "error");
    } finally {
      setUpdatingName(false);
    }
  };

  const handleConfirmTransfer = async () => {
    if (!transferTarget || !team?._id || !hackathon?._id) return;
    setTransferring(true);
    try {
      const res = await teamsApi.changeTeamLeader(hackathon._id, team._id, transferTarget._id);
      if (res.success) {
        toast(`Team leadership transferred to ${transferTarget.name}.`, "success");
        setTransferTarget(null);
        invalidateWorkspace(hackathon._id);
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to transfer leadership", "error");
    } finally {
      setTransferring(false);
    }
  };

  const handleRemoveMember = async () => {
    if (!removeTarget || !team?._id || !hackathon?._id) return;
    setRemovingMember(true);
    try {
      const res = await teamsApi.removeMember(hackathon._id, team._id, removeTarget._id);
      if (res.success) {
        toast(res.message || "Member removed from team.", "success");
        setRemoveTarget(null);
        invalidateWorkspace(hackathon._id);
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to remove member", "error");
    } finally {
      setRemovingMember(false);
    }
  };

  if (!team) {
    return (
      <div className="rounded-3xl border-3 border-[var(--hackhub-ink)] bg-white p-8 text-center shadow-[4px_4px_0_var(--hackhub-ink)] max-w-2xl mx-auto space-y-4 my-8">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl border-2 border-[var(--hackhub-ink)] bg-amber-50 text-amber-600 shadow-[2px_2px_0_var(--hackhub-ink)]">
          <Users className="h-8 w-8" />
        </div>
        <h3 className="text-2xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
          No team has been formed yet
        </h3>
        <p className="text-sm text-[--color-muted] max-w-md mx-auto">
          You are currently registered as an individual participant. You can form or join a team during the team formation stage.
        </p>
        <div className="pt-2">
          <Link to={`/student/hackathons/${hackathon._id}/register`}>
            <Button className="gap-2 rounded-xl">
              <Users className="h-4 w-4" /> Go to Team Setup
            </Button>
          </Link>
        </div>
      </div>
    );
  }

  // Format creation date
  const createdDateStr = team.createdAt
    ? new Date(team.createdAt).toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
      })
    : "May 10, 2025";

  const formationModeLabel = team.formationMode
    ? team.formationMode.charAt(0).toUpperCase() + team.formationMode.slice(1).replace(/_/g, " ")
    : "Manual";

  return (
    <div className="space-y-6">
      {/* ─────────────────────────────────────────────────────────────
          TEAM LEADER ACTION: NAME YOUR TEAM (Requirement 16)
      ────────────────────────────────────────────────────────────── */}
      {(team.isNamePending || team.namingStatus === "pending") && (
        <div className="rounded-3xl border-3 border-amber-400 bg-gradient-to-r from-amber-50 to-orange-50/60 p-6 shadow-[4px_4px_0_var(--hackhub-ink)] space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <span className="flex items-center gap-1 rounded-full bg-amber-500 text-white px-2.5 py-0.5 text-xs font-bold shadow-xs">
                  <Crown className="h-3.5 w-3.5" /> Team Leader
                </span>
                <span className="rounded-full bg-amber-100 border border-amber-300 text-amber-900 px-2.5 py-0.5 text-xs font-bold font-mono">
                  Team Name: Pending
                </span>
              </div>
              <h3 className="text-xl font-bold text-amber-950 font-[var(--font-display)]">
                {isCurrentUserLeader
                  ? "Choose a name for your team to complete your team setup"
                  : "Team Setup in Progress"}
              </h3>
              <p className="text-xs text-amber-800 leading-relaxed max-w-2xl">
                {isCurrentUserLeader
                  ? "You have been selected as the Team Leader. Choose a name for your team to complete your team setup."
                  : `Your team was formed by AI. Your Team Leader (${currentLeaderObj?.name || "assigned leader"}) is responsible for choosing the team name.`}
              </p>
            </div>
          </div>

          {isCurrentUserLeader && (
            <div className="bg-white rounded-2xl border-2 border-amber-300 p-4 space-y-3 max-w-xl shadow-xs">
              <div className="space-y-1">
                <label className="text-xs font-bold text-gray-700 uppercase tracking-wider font-mono">
                  Enter Team Name (2–50 characters)
                </label>
                <div className="flex items-center gap-2">
                  <Input
                    value={newTeamName}
                    onChange={(e) => setNewTeamName(e.target.value)}
                    placeholder="e.g., FinTech Pioneers, Binary Architects"
                    className="h-10 text-sm font-semibold"
                  />
                  <Button
                    onClick={handleUpdateTeamName}
                    loading={updatingName}
                    disabled={!newTeamName.trim()}
                    className="bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs h-10 px-4 shrink-0 shadow-sm"
                  >
                    Save Team Name
                  </Button>
                </div>
              </div>
              <p className="text-[11px] text-gray-400">
                Team names must be unique within this hackathon.
              </p>
            </div>
          )}
        </div>
      )}

      {/* ─────────────────────────────────────────────────────────────
          1. TEAM OVERVIEW HEADER CARD (Matches approved reference)
      ────────────────────────────────────────────────────────────── */}
      <div className="rounded-3xl border-3 border-[var(--hackhub-ink)] bg-white p-6 sm:p-7 shadow-[4px_4px_0_var(--hackhub-ink)]">
        {/* Top Badges Row */}
        <div className="flex flex-wrap items-center gap-2 mb-3">
          <span className="rounded-full bg-[#10B981] text-white px-3.5 py-1 text-xs font-bold shadow-sm">
            Active
          </span>
          <span className="rounded-full border-2 border-[var(--hackhub-ink)] bg-white text-[var(--hackhub-ink)] px-3.5 py-1 text-xs font-bold shadow-[1px_1px_0_var(--hackhub-ink)]">
            Team #{team.teamNumber || "1"}
          </span>
          <span className="rounded-full bg-[#FF4D26] text-white px-3.5 py-1 text-xs font-bold shadow-sm">
            Mode: {formationModeLabel}
          </span>
          {team.isPaid && (
            <span className="rounded-full bg-emerald-100 border border-emerald-300 text-emerald-800 px-3 py-1 text-xs font-bold flex items-center gap-1">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" /> Fee Paid
            </span>
          )}
        </div>

        {/* Content Row: Team Name & Subtitle | Roster Status Banner | Message Organizer */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          {/* Left: Team Name with edit button + creation date */}
          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <h1 className="text-3xl sm:text-4xl font-extrabold text-[var(--hackhub-ink)] font-[var(--font-display)] tracking-tight truncate">
                {team.teamName}
              </h1>
              {isCurrentUserLeader && !isTeamFinalized && (
                <button
                  type="button"
                  onClick={() => {
                    setNewTeamName(team.teamName);
                    setEditNameOpen(true);
                  }}
                  title="Edit team name"
                  className="rounded-lg p-1.5 text-slate-400 hover:text-[var(--hackhub-ink)] hover:bg-slate-100 transition-colors"
                >
                  <Edit2 className="h-4 w-4" />
                </button>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-1 font-medium">
              Created on {createdDateStr}
            </p>
          </div>

          {/* Middle: Roster Status Banner */}
          <div className="flex-1 max-w-xl">
            {isTeamFinalized ? (
              <div className="flex items-start gap-3 rounded-2xl border border-rose-300 bg-[#FFF1F2] p-4 text-xs shadow-sm">
                <div className="rounded-full bg-rose-100 p-1 text-rose-600 shrink-0 mt-0.5">
                  <Lock className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <p className="font-bold text-sm text-rose-950">
                    Membership Locked · Team Finalized
                  </p>
                  <p className="text-xs text-rose-800 mt-0.5 leading-relaxed">
                    The organizer has finalized the teams for this hackathon. Membership is in read-only mode.
                  </p>
                </div>
              </div>
            ) : (
              <div className="flex items-start gap-3 rounded-2xl border border-[#A7F3D0] bg-[#ECFDF5] p-4 text-xs shadow-sm">
                <div className="rounded-full bg-emerald-100 p-1 text-emerald-600 shrink-0 mt-0.5">
                  <Info className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <p className="font-bold text-sm text-emerald-950">
                    Roster is Editable
                  </p>
                  <p className="text-xs text-emerald-800 mt-0.5 leading-relaxed">
                    The organizer has not finalized the teams yet. You can add, remove, or replace members.
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Right: Message Organizer Button */}
          <div className="shrink-0 self-start lg:self-center">
            <button
              type="button"
              onClick={handleMessageOrganizer}
              className="flex items-center gap-2 rounded-full border-2 border-[var(--hackhub-ink)] bg-white px-5 py-2.5 text-sm font-bold text-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)] hover:bg-slate-50 transition-all active:translate-y-0.5"
            >
              <MessageSquare className="h-4 w-4" />
              <span>Message Organizer</span>
            </button>
          </div>
        </div>
      </div>

      {/* ─────────────────────────────────────────────────────────────
          2. FOUR SUMMARY CARDS (Matches approved reference)
      ────────────────────────────────────────────────────────────── */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Card 1: Team Size */}
        <div className="rounded-3xl border-3 border-[var(--hackhub-ink)] bg-white p-5 shadow-[3px_3px_0_var(--hackhub-ink)] flex items-center gap-4">
          <div className="flex h-13 w-13 shrink-0 items-center justify-center rounded-2xl bg-blue-50 text-blue-600 border border-blue-200">
            <Users className="h-6 w-6" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
              Team Size
            </p>
            <p className="text-2xl sm:text-3xl font-extrabold text-[var(--hackhub-ink)] leading-tight mt-0.5 font-[var(--font-display)]">
              {allMembers.length} / {maxTeamSize}
            </p>
            <p className="text-xs text-slate-500 font-medium mt-1 truncate">
              👥 Min {minTeamSize} · Max {maxTeamSize} members
            </p>
          </div>
        </div>

        {/* Card 2: Team Invite Code */}
        <div className="rounded-3xl border-3 border-[var(--hackhub-ink)] bg-white p-5 shadow-[3px_3px_0_var(--hackhub-ink)] flex items-center gap-4">
          <div className="flex h-13 w-13 shrink-0 items-center justify-center rounded-2xl bg-pink-50 text-pink-600 border border-pink-200">
            <Key className="h-6 w-6" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
                Team Invite Code
              </p>
              {isTeamFinalized && (
                <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md bg-rose-50 text-rose-600 border border-rose-200">
                  Locked
                </span>
              )}
            </div>

            {sixDigitCode ? (
              <div className="flex items-center gap-1.5 mt-1">
                <span className="font-mono text-lg font-black tracking-widest text-[var(--hackhub-ink)] bg-slate-50 border border-slate-200 px-2.5 py-0.5 rounded-xl select-all">
                  {sixDigitCode}
                </span>
                <button
                  type="button"
                  onClick={handleCopyCode}
                  title="Copy invite code"
                  className="p-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 transition-colors shadow-sm"
                >
                  {copiedCode ? (
                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                </button>
                {isCurrentUserLeader && !isTeamFinalized && (
                  <button
                    type="button"
                    onClick={handleRegenerateCode}
                    disabled={rotatingCode}
                    title="Regenerate 6-digit code"
                    className="p-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 transition-colors shadow-sm"
                  >
                    <RefreshCw
                      className={cn("h-3.5 w-3.5", rotatingCode && "animate-spin")}
                    />
                  </button>
                )}
              </div>
            ) : (
              <div className="mt-1 flex items-center gap-2">
                {isCurrentUserLeader && !isTeamFinalized ? (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={handleRegenerateCode}
                    disabled={rotatingCode}
                    className="h-8 text-xs font-bold gap-1 rounded-xl"
                  >
                    <RefreshCw className={cn("h-3.5 w-3.5", rotatingCode && "animate-spin")} />
                    Generate Code
                  </Button>
                ) : (
                  <span className="text-xs font-medium text-slate-400 italic">
                    {isTeamFinalized ? "Joining closed" : "Code unavailable"}
                  </span>
                )}
              </div>
            )}

            <p className="text-[11px] text-slate-500 font-medium mt-1 truncate">
              {isTeamFinalized
                ? "Team is finalized · Joining is disabled"
                : "Share this code with your teammates"}
            </p>
          </div>
        </div>

        {/* Card 3: Team Status */}
        <div className="rounded-3xl border-3 border-[var(--hackhub-ink)] bg-white p-5 shadow-[3px_3px_0_var(--hackhub-ink)] flex items-center gap-4">
          <div className="flex h-13 w-13 shrink-0 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600 border border-emerald-200">
            <Sparkles className="h-6 w-6" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
              Team Status
            </p>
            <div className="flex items-center gap-1.5 mt-0.5">
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-500 animate-pulse" />
              <p className="text-xl font-extrabold text-[var(--hackhub-ink)] font-[var(--font-display)]">
                Active
              </p>
            </div>
            <p className="text-xs text-slate-500 font-medium mt-1 truncate">
              Formed ({formationModeLabel})
            </p>
          </div>
        </div>

        {/* Card 4: Team Leader */}
        <div className="rounded-3xl border-3 border-[var(--hackhub-ink)] bg-white p-5 shadow-[3px_3px_0_var(--hackhub-ink)] flex items-center gap-4">
          <div className="flex h-13 w-13 shrink-0 items-center justify-center rounded-2xl bg-amber-50 text-amber-600 border border-amber-200">
            <Crown className="h-6 w-6" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
              Team Leader
            </p>
            <p className="text-base font-extrabold text-[var(--hackhub-ink)] truncate mt-0.5">
              {currentLeaderObj?.name || "Not Assigned"}
            </p>
            <p className="text-xs text-slate-500 font-medium truncate mt-0.5">
              {currentLeaderObj?.email || "leader@hackhub.ai"}
            </p>
          </div>
        </div>
      </div>

      {/* ─────────────────────────────────────────────────────────────
          3. TEAM NAVIGATION TABS (Members, Settings, Tasks, Submission, History)
      ────────────────────────────────────────────────────────────── */}
      <div className="rounded-2xl border-3 border-[var(--hackhub-ink)] bg-white p-1.5 flex flex-wrap items-center gap-1.5 shadow-[2px_2px_0_var(--hackhub-ink)]">
        <button
          type="button"
          onClick={() => setActiveTab("members")}
          className={cn(
            "flex items-center gap-2 rounded-xl px-4 py-2 text-xs sm:text-sm font-bold transition-all",
            activeTab === "members"
              ? "bg-[#0D74FF] text-white shadow-[1px_1px_0_var(--hackhub-ink)]"
              : "text-slate-600 hover:text-[var(--hackhub-ink)] hover:bg-slate-100"
          )}
        >
          <Users className="h-4 w-4" />
          <span>Members ({allMembers.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("settings")}
          className={cn(
            "flex items-center gap-2 rounded-xl px-4 py-2 text-xs sm:text-sm font-bold transition-all",
            activeTab === "settings"
              ? "bg-[#0D74FF] text-white shadow-[1px_1px_0_var(--hackhub-ink)]"
              : "text-slate-600 hover:text-[var(--hackhub-ink)] hover:bg-slate-100"
          )}
        >
          <Settings className="h-4 w-4" />
          <span>Team Settings</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("tasks")}
          className={cn(
            "flex items-center gap-2 rounded-xl px-4 py-2 text-xs sm:text-sm font-bold transition-all",
            activeTab === "tasks"
              ? "bg-[#0D74FF] text-white shadow-[1px_1px_0_var(--hackhub-ink)]"
              : "text-slate-600 hover:text-[var(--hackhub-ink)] hover:bg-slate-100"
          )}
        >
          <ListTodo className="h-4 w-4" />
          <span>Tasks & Collaboration</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("submission")}
          className={cn(
            "flex items-center gap-2 rounded-xl px-4 py-2 text-xs sm:text-sm font-bold transition-all",
            activeTab === "submission"
              ? "bg-[#0D74FF] text-white shadow-[1px_1px_0_var(--hackhub-ink)]"
              : "text-slate-600 hover:text-[var(--hackhub-ink)] hover:bg-slate-100"
          )}
        >
          <FileText className="h-4 w-4" />
          <span>Submission</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("history")}
          className={cn(
            "flex items-center gap-2 rounded-xl px-4 py-2 text-xs sm:text-sm font-bold transition-all",
            activeTab === "history"
              ? "bg-[#0D74FF] text-white shadow-[1px_1px_0_var(--hackhub-ink)]"
              : "text-slate-600 hover:text-[var(--hackhub-ink)] hover:bg-slate-100"
          )}
        >
          <Clock className="h-4 w-4" />
          <span>Activity History</span>
        </button>
      </div>

      {/* ─────────────────────────────────────────────────────────────
          TAB 1: MEMBERS TAB (Primary panel matching reference image)
      ────────────────────────────────────────────────────────────── */}
      {activeTab === "members" && (
        <div className="rounded-3xl border-3 border-[var(--hackhub-ink)] bg-white p-6 sm:p-8 shadow-[4px_4px_0_var(--hackhub-ink)] space-y-7">
          {/* Section Header */}
          <div className="flex items-start gap-3.5">
            <div className="rounded-2xl bg-blue-50 text-blue-600 p-2.5 border border-blue-200 shrink-0">
              <Users className="h-6 w-6" />
            </div>
            <div>
              <h2 className="text-xl sm:text-2xl font-extrabold text-[var(--hackhub-ink)] font-[var(--font-display)]">
                Team Members
              </h2>
              <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                Manage your team members. You can add, remove, or replace members until the organizer finalizes the teams.
              </p>
            </div>
          </div>

          {/* Members List (Rows matching reference image) */}
          <div className="divide-y divide-slate-100 rounded-2xl border-2 border-slate-200 bg-white overflow-hidden shadow-sm">
            {allMembers.map((member: any, index: number) => {
              const isCurrentUser = Boolean(user?._id && member._id?.toString() === user._id.toString());
              const avatarBg =
                index % 2 === 0
                  ? "bg-[#FFEDD5] text-[#9A3412] border-[#FDBA74]"
                  : "bg-[#E0F2FE] text-[#0369A1] border-[#BAE6FD]";

              // Skills preview
              const skills: string[] = member.skills || [];
              const displaySkills = skills.slice(0, 6);
              const remainingSkillsCount = Math.max(0, skills.length - 6);

              return (
                <div
                  key={member._id || index}
                  className="p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 hover:bg-slate-50/60 transition-colors"
                >
                  {/* Left: Avatar + Name + Leader Badge + Email */}
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div
                      className={cn(
                        "flex h-12 w-12 shrink-0 items-center justify-center rounded-full font-bold text-base border-2 shadow-sm",
                        avatarBg
                      )}
                    >
                      {initials(member.name || "Participant")}
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-extrabold text-base text-[var(--hackhub-ink)] truncate">
                          {member.name}
                        </span>
                        {member.isLeader ? (
                          <span className="rounded-full bg-amber-100 border border-amber-300 text-amber-900 px-2.5 py-0.5 text-[11px] font-extrabold flex items-center gap-1 shadow-xs">
                            <Crown className="h-3 w-3 text-amber-600" /> Team Leader
                          </span>
                        ) : (
                          <span className="rounded-full bg-emerald-100 border border-emerald-300 text-emerald-900 px-2.5 py-0.5 text-[11px] font-extrabold flex items-center gap-1 shadow-xs">
                            <Check className="h-3 w-3 text-emerald-600" /> Verified
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-500 truncate mt-0.5">
                        {member.email}
                      </p>
                    </div>
                  </div>

                  {/* Middle: Skills Pill Tags */}
                  <div className="flex flex-wrap items-center gap-1.5 md:max-w-md">
                    {displaySkills.length > 0 ? (
                      <>
                        {displaySkills.map((sk: string, i: number) => (
                          <span
                            key={i}
                            className="rounded-lg bg-slate-100 border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-700"
                          >
                            {sk}
                          </span>
                        ))}
                        {remainingSkillsCount > 0 && (
                          <span className="rounded-lg bg-slate-100 border border-slate-200 px-2 py-1 text-[11px] font-bold text-slate-500">
                            +{remainingSkillsCount}
                          </span>
                        )}
                      </>
                    ) : (
                      <span className="text-[11px] text-slate-400 italic">
                        Participant
                      </span>
                    )}
                  </div>

                  {/* Right Actions: "You" Badge OR Role Dropdown + Remove Button */}
                  <div className="flex items-center gap-2.5 shrink-0 self-end md:self-center">
                    {isCurrentUser ? (
                      <span className="rounded-full bg-blue-100 border border-blue-200 text-blue-800 font-extrabold text-xs px-4 py-1 shadow-xs">
                        You
                      </span>
                    ) : (
                      <>
                        {/* Member Role Display / Transfer dropdown */}
                        <div className="relative group">
                          <button
                            type="button"
                            onClick={() => isCurrentUserLeader && !isTeamFinalized && setTransferTarget(member)}
                            disabled={!isCurrentUserLeader || isTeamFinalized}
                            className="flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-80 transition-colors shadow-xs"
                          >
                            <span>Member</span>
                            {isCurrentUserLeader && !isTeamFinalized && (
                              <ChevronDown className="h-3 w-3 text-slate-400" />
                            )}
                          </button>
                        </div>

                        {/* Remove Action Button (Leader only, before finalization) */}
                        {isCurrentUserLeader && !isTeamFinalized && (
                          <button
                            type="button"
                            onClick={() => setRemoveTarget(member)}
                            className="flex items-center gap-1.5 rounded-xl border-2 border-red-500 bg-white px-3.5 py-1.5 text-xs font-bold text-red-600 hover:bg-red-50 transition-colors shadow-xs"
                          >
                            <UserMinus className="h-3.5 w-3.5" />
                            <span>Remove</span>
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Pending Teammate Invitations (Invitations awaiting teammate to enter code or join) */}
          {((team as any)?.invitations || []).filter((inv: any) => inv.status === "pending").length > 0 && (
            <div className="rounded-2xl border-2 border-amber-200 bg-amber-50/50 p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="font-bold text-sm text-amber-900 flex items-center gap-2">
                  <Clock className="h-4 w-4 text-amber-600" />
                  Pending Teammate Invitations ({((team as any)?.invitations || []).filter((inv: any) => inv.status === "pending").length})
                </h4>
                <span className="text-[11px] text-amber-700 font-medium">Awaiting teammate to join via 6-digit code or link</span>
              </div>
              <div className="divide-y divide-amber-200/60 rounded-xl border border-amber-200 bg-white overflow-hidden shadow-xs">
                {((team as any)?.invitations || [])
                  .filter((inv: any) => inv.status === "pending")
                  .map((inv: any, idx: number) => {
                    const displayName =
                      inv.recipientName ||
                      (typeof inv.recipient === "object" && inv.recipient?.name) ||
                      inv.recipientEmail;
                    const displayEmail =
                      inv.recipientEmail ||
                      (typeof inv.recipient === "object" && inv.recipient?.email) ||
                      "";
                    return (
                      <div key={idx} className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                        <div className="flex items-center gap-2.5">
                          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-100 text-amber-800 font-bold text-xs shrink-0">
                            {(displayName || "T").slice(0, 2).toUpperCase()}
                          </div>
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="font-bold text-slate-800">{displayName}</span>
                              <span className="rounded-full bg-amber-100 border border-amber-300 text-amber-900 px-2 py-0.5 text-[10px] font-bold flex items-center gap-1">
                                <Clock className="h-2.5 w-2.5 text-amber-600" /> Pending
                              </span>
                            </div>
                            <span className="text-[11px] text-slate-500">{displayEmail}</span>
                          </div>
                        </div>
                        <p className="text-[11px] text-slate-400">
                          {inv.sentAt ? `Invited on ${new Date(inv.sentAt).toLocaleDateString()}` : "Pending teammate join"}
                        </p>
                      </div>
                    );
                  })}
              </div>
              <p className="text-[11px] text-amber-800 leading-relaxed">
                Invited teammates will automatically appear above as <strong>Verified</strong> once they enter the 6-digit invite code or join the team.
              </p>
            </div>
          )}

          {/* ─────────────────────────────────────────────────────────────
              DUAL INVITATION PANEL — TWO SIDE-BY-SIDE CARDS
              Card A: Invite a teammate using invite code (Blue)
              Card B: Invite a teammate through email (Purple)
          ────────────────────────────────────────────────────────────── */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 pt-2">
            {/* CARD A — BLUE ACCENTED: Invite a Teammate Using Invite Code */}
            <div className="rounded-3xl border-2 border-blue-200 bg-[#F0F6FF] p-6 sm:p-7 flex flex-col justify-between shadow-sm relative overflow-hidden">
              <div>
                <div className="flex items-start gap-3.5">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-blue-100 text-blue-700">
                    <Users className="h-5 w-5" />
                  </div>
                  <div>
                    <h3 className="text-base sm:text-lg font-bold text-slate-900">
                      Invite a teammate <span className="text-blue-600 font-extrabold">using invite code</span>
                    </h3>
                    <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                      Share this 6-digit code with your friends. They can join your team by entering this code in HackHub.
                    </p>
                  </div>
                </div>

                {/* Big 6-digit code box with Copy and Refresh buttons */}
                <div className="mt-5 rounded-2xl border-2 border-blue-200 bg-white p-4 flex items-center justify-between shadow-inner">
                  <div className="flex items-center gap-3">
                    {sixDigitCode ? (
                      <>
                        <span className="font-mono text-3xl sm:text-4xl font-black tracking-widest text-slate-900 select-all">
                          {sixDigitCode}
                        </span>
                        <button
                          type="button"
                          onClick={handleCopyCode}
                          title="Copy 6-digit code"
                          className="p-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 shadow-sm transition-colors"
                        >
                          {copiedCode ? (
                            <Check className="h-4 w-4 text-emerald-600" />
                          ) : (
                            <Copy className="h-4 w-4" />
                          )}
                        </button>
                      </>
                    ) : (
                      <div className="flex items-center gap-2">
                        {isCurrentUserLeader && !isTeamFinalized ? (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={handleRegenerateCode}
                            disabled={rotatingCode}
                            className="text-xs font-bold gap-1 rounded-xl"
                          >
                            <RefreshCw className={cn("h-3.5 w-3.5", rotatingCode && "animate-spin")} />
                            Generate 6-Digit Code
                          </Button>
                        ) : (
                          <span className="text-sm font-medium text-slate-400 italic">
                            {isTeamFinalized ? "Joining closed · Team finalized" : "Invite code not available"}
                          </span>
                        )}
                      </div>
                    )}
                    {isCurrentUserLeader && !isTeamFinalized && sixDigitCode && (
                      <button
                        type="button"
                        onClick={handleRegenerateCode}
                        disabled={rotatingCode}
                        title="Regenerate 6-digit code"
                        className="p-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 shadow-sm transition-colors"
                      >
                        <RefreshCw
                          className={cn("h-4 w-4", rotatingCode && "animate-spin")}
                        />
                      </button>
                    )}
                  </div>

                  {/* Decorative connection SVG graphic */}
                  <div className="hidden sm:flex items-center justify-center h-12 w-12 rounded-full bg-blue-50 text-blue-500">
                    <svg
                      className="h-7 w-7 text-blue-500"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                      <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
                    </svg>
                  </div>
                </div>
              </div>

              <p className="text-[11px] text-blue-700/90 font-medium mt-4">
                This code is valid until the team is finalized.
              </p>
            </div>

            {/* CARD B — PURPLE ACCENTED: Invite a Teammate Through Email */}
            <div className="rounded-3xl border-2 border-purple-200 bg-[#F8F5FF] p-6 sm:p-7 flex flex-col justify-between shadow-sm relative overflow-hidden">
              <div>
                <div className="flex items-start gap-3.5">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-purple-100 text-purple-700">
                    <Mail className="h-5 w-5" />
                  </div>
                  <div>
                    <h3 className="text-base sm:text-lg font-bold text-slate-900">
                      Invite a teammate <span className="text-purple-600 font-extrabold">through email</span>
                    </h3>
                    <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                      Invite a registered participant to join your team. They will receive an invitation email on HackHub.
                    </p>
                  </div>
                </div>

                {/* Email Input + Send Button Form */}
                <form onSubmit={handleSendEmailInvite} className="mt-5 space-y-2.5">
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                    <div className="relative flex-1">
                      <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
                        <Mail className="h-4 w-4" />
                      </div>
                      <input
                        type="email"
                        value={inviteEmail}
                        onChange={(e) => {
                          setInviteEmail(e.target.value);
                          if (inviteErrorMsg) setInviteErrorMsg(null);
                        }}
                        disabled={sendingInvite || isTeamFinalized || !isCurrentUserLeader}
                        placeholder="Enter teammate's registered email (e.g., student@college.edu)"
                        className="w-full pl-10 pr-4 py-3 rounded-2xl border-2 border-purple-200 bg-white text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-purple-500 focus:ring-2 focus:ring-purple-200 disabled:opacity-60 transition-all shadow-inner"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={
                        sendingInvite ||
                        isTeamFinalized ||
                        !isCurrentUserLeader ||
                        !inviteEmail.trim()
                      }
                      className="flex items-center justify-center gap-2 rounded-2xl bg-[#7C3AED] hover:bg-[#6D28D9] text-white px-6 py-3 text-xs sm:text-sm font-bold shadow-md transition-all disabled:opacity-50 active:translate-y-0.5 shrink-0"
                    >
                      {sendingInvite ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          <span>Sending...</span>
                        </>
                      ) : (
                        <>
                          <Send className="h-4 w-4" />
                          <span>Send Invite</span>
                        </>
                      )}
                    </button>
                  </div>

                  {/* Feedback alerts */}
                  {inviteSuccessMsg && (
                    <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-2.5 text-xs text-emerald-900 font-medium flex items-center gap-2">
                      <Check className="h-4 w-4 text-emerald-600 shrink-0" />
                      <span>{inviteSuccessMsg}</span>
                    </div>
                  )}

                  {inviteErrorMsg && (
                    <div className="rounded-xl border border-red-300 bg-red-50 p-2.5 text-xs text-red-900 font-medium flex items-center gap-2">
                      <AlertCircle className="h-4 w-4 text-red-600 shrink-0" />
                      <span>{inviteErrorMsg}</span>
                    </div>
                  )}
                </form>
              </div>

              <p className="text-[11px] text-purple-700/90 font-medium mt-4">
                Only registered HackHub users can be invited.
              </p>
            </div>
          </div>

          {/* ─────────────────────────────────────────────────────────────
              BOTTOM WARNING BANNER (Locked state explanation)
          ────────────────────────────────────────────────────────────── */}
          <div className="rounded-2xl border-2 border-red-300 bg-[#FEF2F2] p-4 flex items-start gap-3 shadow-xs">
            <div className="rounded-full bg-red-100 p-1.5 text-red-600 shrink-0 mt-0.5">
              <Lock className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h4 className="font-bold text-xs sm:text-sm text-red-900">
                Team Management Locked After Finalization
              </h4>
              <p className="text-xs text-red-800 mt-0.5 leading-relaxed">
                Once the organizer finalizes teams, you will no longer be able to add, remove, or replace members. Make sure your final team is complete before the deadline.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* ─────────────────────────────────────────────────────────────
          TAB 2: TEAM SETTINGS
      ────────────────────────────────────────────────────────────── */}
      {activeTab === "settings" && (
        <Card className="p-6 sm:p-8 space-y-6">
          <div>
            <h3 className="text-xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
              Team Settings
            </h3>
            <p className="text-xs text-[--color-muted] mt-1">
              Configure team profile, manage credentials, and review participation rules.
            </p>
          </div>

          <div className="grid gap-6 md:grid-cols-2">
            {/* Team Name Settings */}
            <div className="rounded-2xl border border-slate-200 bg-slate-50/50 p-5 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="font-bold text-sm text-[var(--hackhub-ink)]">
                    Team Name
                  </h4>
                  <p className="text-xs text-slate-500">
                    Current display name for hackathon submissions
                  </p>
                </div>
                {isCurrentUserLeader && !isTeamFinalized && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setNewTeamName(team.teamName);
                      setEditNameOpen(true);
                    }}
                    className="text-xs font-bold gap-1 rounded-xl"
                  >
                    <Edit2 className="h-3.5 w-3.5" /> Edit
                  </Button>
                )}
              </div>
              <p className="text-lg font-bold text-[var(--hackhub-ink)] font-mono">
                {team.teamName}
              </p>
            </div>

            {/* Invite Code Control */}
            <div className="rounded-2xl border border-slate-200 bg-slate-50/50 p-5 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="font-bold text-sm text-[var(--hackhub-ink)]">
                    Invite Code Control
                  </h4>
                  <p className="text-xs text-slate-500">
                    Status: <strong className="uppercase">{team.inviteCodeStatus || "active"}</strong>
                  </p>
                </div>
                {isCurrentUserLeader && !isTeamFinalized && (
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={handleRegenerateCode}
                      disabled={rotatingCode}
                      className="text-xs font-bold gap-1 rounded-xl"
                    >
                      <RefreshCw
                        className={cn("h-3.5 w-3.5", rotatingCode && "animate-spin")}
                      />{" "}
                      Rotate
                    </Button>
                    {team.inviteCodeStatus !== "revoked" && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={handleRevokeCode}
                        disabled={revokingCode}
                        className="text-xs font-bold gap-1 text-red-600 border-red-200 hover:bg-red-50 rounded-xl"
                      >
                        <Lock className="h-3.5 w-3.5" /> Revoke
                      </Button>
                    )}
                  </div>
                )}
              </div>
              <div className="flex items-center gap-3">
                {sixDigitCode ? (
                  <>
                    <p className="text-xl font-mono font-extrabold text-[var(--hackhub-ink)] tracking-widest select-all">
                      {sixDigitCode}
                    </p>
                    <button
                      type="button"
                      onClick={handleCopyCode}
                      title="Copy invite code"
                      className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 transition-colors"
                    >
                      {copiedCode ? <Check className="h-4 w-4 text-emerald-600" /> : <Copy className="h-4 w-4" />}
                    </button>
                  </>
                ) : (
                  <p className="text-sm text-slate-400 italic">
                    {isTeamFinalized ? "Membership locked" : "Code not assigned"}
                  </p>
                )}
              </div>
            </div>
          </div>
        </Card>
      )}

      {/* ─────────────────────────────────────────────────────────────
          TAB 3: TASKS & COLLABORATION
      ────────────────────────────────────────────────────────────── */}
      {activeTab === "tasks" && (
        <Card className="p-6 sm:p-8 space-y-6">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
                Tasks & Collaboration
              </h3>
              <p className="text-xs text-[--color-muted] mt-1">
                Collaborate with teammates, coordinate tasks, and track milestone execution.
              </p>
            </div>
            <ListTodo className="h-6 w-6 text-slate-400" />
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="rounded-2xl border border-slate-200 bg-white p-4 text-center space-y-1">
              <p className="text-xs text-slate-500 font-bold uppercase">Assigned Problem</p>
              <p className="text-sm font-bold text-[var(--hackhub-ink)]">
                {data.problem?.title || "Not Assigned"}
              </p>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4 text-center space-y-1">
              <p className="text-xs text-slate-500 font-bold uppercase">Current Round</p>
              <p className="text-sm font-bold text-[var(--hackhub-ink)]">
                Round {team.currentQualifiedRound || 1}
              </p>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4 text-center space-y-1">
              <p className="text-xs text-slate-500 font-bold uppercase">Roster State</p>
              <p className="text-sm font-bold text-[var(--hackhub-ink)]">
                {isTeamFinalized ? "Locked (Finalized)" : "Editable"}
              </p>
            </div>
          </div>
        </Card>
      )}

      {/* ─────────────────────────────────────────────────────────────
          TAB 4: SUBMISSION TAB
      ────────────────────────────────────────────────────────────── */}
      {activeTab === "submission" && (
        <Card className="p-6 sm:p-8 space-y-6">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
                Team Submission Overview
              </h3>
              <p className="text-xs text-[--color-muted] mt-1">
                Round deliverables submitted by your team leader.
              </p>
            </div>
            <Button
              onClick={() => onNavigateSection("base")}
              className="gap-2 rounded-xl text-xs font-bold"
            >
              Open Hackathon Base <ExternalLink className="h-3.5 w-3.5" />
            </Button>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-slate-50/50 p-6 text-center space-y-2">
            <p className="text-sm font-bold text-[var(--hackhub-ink)]">
              {data.submission ? "Deliverables Registered" : "No submission drafted yet"}
            </p>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Deliverables are managed from the Hackathon Base tab. Only the Team Leader ({currentLeaderObj?.name}) can submit or modify deliverables.
            </p>
          </div>
        </Card>
      )}

      {/* ─────────────────────────────────────────────────────────────
          TAB 5: ACTIVITY HISTORY
      ────────────────────────────────────────────────────────────── */}
      {activeTab === "history" && (
        <Card className="p-6 sm:p-8 space-y-6">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
                Team Activity History
              </h3>
              <p className="text-xs text-[--color-muted] mt-1">
                Real platform activity generated by your team and roster audit history.
              </p>
            </div>
            <Activity className="h-5 w-5 text-slate-400" />
          </div>

          {activityStream.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-400">
              No activity logged yet.
            </div>
          ) : (
            <div className="space-y-3">
              {activityStream.map((act) => (
                <div
                  key={act.id}
                  className="flex items-center justify-between rounded-2xl border border-slate-200 bg-white p-3.5 text-xs shadow-xs"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="rounded-xl bg-orange-50 border border-orange-200 p-2 text-orange-600 shrink-0">
                      <Activity className="h-4 w-4" />
                    </div>
                    <div className="min-w-0">
                      <span className="font-bold text-[var(--hackhub-ink)]">
                        {act.title}
                      </span>
                      <span className="text-slate-500 ml-2">
                        {act.description}
                      </span>
                    </div>
                  </div>
                  <span className="text-[11px] text-slate-400 shrink-0 ml-2 font-medium">
                    {new Date(act.timestamp).toLocaleDateString([], {
                      month: "short",
                      day: "numeric",
                    })}
                  </span>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {/* ─────────────────────────────────────────────────────────────
          MODAL 1: Edit Team Name Dialog
      ────────────────────────────────────────────────────────────── */}
      <Dialog
        open={editNameOpen}
        onClose={() => !updatingName && setEditNameOpen(false)}
        title="Edit Team Name"
      >
        <div className="space-y-4 p-1">
          <p className="text-xs text-slate-600">
            Choose a unique and memorable name for your team. The team name must be between 2 and 50 characters.
          </p>
          <div>
            <Label className="text-xs font-bold uppercase tracking-wider text-[var(--hackhub-ink)]">
              New Team Name
            </Label>
            <Input
              value={newTeamName}
              onChange={(e) => setNewTeamName(e.target.value)}
              placeholder="e.g. parallax"
              className="mt-1"
            />
          </div>
          <div className="flex justify-end gap-2.5 pt-2">
            <Button
              type="button"
              variant="outline"
              disabled={updatingName}
              onClick={() => setEditNameOpen(false)}
              className="text-xs font-bold rounded-xl"
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={updatingName || !newTeamName.trim()}
              onClick={handleUpdateTeamName}
              className="bg-[var(--hackhub-orange)] hover:bg-[var(--hackhub-orange)]/90 text-white font-bold text-xs gap-1.5 rounded-xl"
            >
              {updatingName ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> Saving...
                </>
              ) : (
                "Save Team Name"
              )}
            </Button>
          </div>
        </div>
      </Dialog>

      {/* ─────────────────────────────────────────────────────────────
          MODAL 2: Transfer Leadership Confirmation Dialog
      ────────────────────────────────────────────────────────────── */}
      <Dialog
        open={!!transferTarget}
        onClose={() => !transferring && setTransferTarget(null)}
        title="Transfer Team Leadership"
      >
        <div className="space-y-4 p-1">
          <div className="rounded-2xl border-2 border-amber-300 bg-amber-50 p-4 text-xs text-amber-950 font-medium space-y-2 shadow-xs">
            <p className="font-bold text-sm text-amber-900 flex items-center gap-2">
              <Crown className="h-4 w-4 text-amber-600" />
              Transfer leadership to {transferTarget?.name}?
            </p>
            <p className="text-amber-800 leading-relaxed">
              Designating <strong>{transferTarget?.name}</strong> as the Team Leader will transfer all round submission, edit, and deliverable upload permissions to them.
            </p>
            <div className="rounded-xl bg-white/80 p-2.5 border border-amber-200 text-[11px] text-amber-900 space-y-1">
              <p>• Only the new Team Leader can submit deliverables or edit drafts.</p>
              <p>• Your view will become read-only with full visibility into submissions and scores.</p>
              <p>• All submission histories, versions, and timestamps remain preserved.</p>
            </div>
          </div>

          <div className="flex justify-end gap-2.5 pt-2">
            <Button
              type="button"
              variant="outline"
              disabled={transferring}
              onClick={() => setTransferTarget(null)}
              className="text-xs font-bold rounded-xl"
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={transferring}
              onClick={handleConfirmTransfer}
              className="bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs gap-1.5 rounded-xl"
            >
              {transferring ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> Transferring...
                </>
              ) : (
                <>
                  <Crown className="h-3.5 w-3.5" /> Confirm Transfer
                </>
              )}
            </Button>
          </div>
        </div>
      </Dialog>

      {/* ─────────────────────────────────────────────────────────────
          MODAL 3: Remove Member Confirmation Dialog
      ────────────────────────────────────────────────────────────── */}
      <Dialog
        open={!!removeTarget}
        onClose={() => !removingMember && setRemoveTarget(null)}
        title="Remove Member from Team"
      >
        <div className="space-y-4 p-1">
          <div className="rounded-2xl border border-red-200 bg-red-50 p-4 text-xs text-red-900 space-y-2">
            <p className="font-bold text-sm">
              Remove {removeTarget?.name} from {team.teamName}?
            </p>
            <p className="text-red-700 leading-relaxed">
              This action will detach <strong>{removeTarget?.name}</strong> from the team roster.
            </p>
            <div className="rounded-xl bg-white/90 p-2.5 border border-red-200 text-[11px] text-red-800 space-y-1">
              <p className="font-semibold text-red-900 flex items-center gap-1.5">
                <AlertCircle className="h-3.5 w-3.5 text-red-600" /> Member Notification & Audit Trail:
              </p>
              <p>
                • An official notification will be emailed to <strong>{removeTarget?.email}</strong> with subject <em>"HackHub — Update to Your Team Membership"</em>.
              </p>
              <p>• The removal is permanently recorded in the hackathon audit history.</p>
              <p>• The student may register solo or join another team before finalization.</p>
            </div>
          </div>
          <div className="flex justify-end gap-2.5 pt-2">
            <Button
              type="button"
              variant="outline"
              disabled={removingMember}
              onClick={() => setRemoveTarget(null)}
              className="text-xs font-bold rounded-xl"
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={removingMember}
              onClick={handleRemoveMember}
              className="bg-red-600 hover:bg-red-700 text-white font-bold text-xs gap-1.5 rounded-xl"
            >
              {removingMember ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> Removing...
                </>
              ) : (
                <>
                  <UserMinus className="h-3.5 w-3.5" /> Confirm Removal
                </>
              )}
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
