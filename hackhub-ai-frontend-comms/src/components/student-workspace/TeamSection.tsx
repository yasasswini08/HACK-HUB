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
  UserPlus,
  UserMinus,
  RefreshCw,
  Lock,
  AlertCircle,
} from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Dialog } from "@/components/ui/Dialog";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { StatusBadge } from "@/components/common/StatusBadge";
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

export function TeamSection({ data }: TeamSectionProps) {
  const { team, hackathon, activityStream } = data;
  const navigate = useNavigate();
  const { toast } = useToast();
  const { user } = useAuth();
  const invalidateWorkspace = useInvalidateWorkspace();
  const { myOrganizerTeam: messageOrgMut } = useOpenThread();

  const [copiedCode, setCopiedCode] = useState(false);

  // Transfer Leadership State
  const [transferTarget, setTransferTarget] = useState<any | null>(null);
  const [transferring, setTransferring] = useState(false);

  // Add Member State
  const [addMemberOpen, setAddMemberOpen] = useState(false);
  const [addMemberEmail, setAddMemberEmail] = useState("");
  const [addingMember, setAddingMember] = useState(false);

  // Remove Member State
  const [removeTarget, setRemoveTarget] = useState<any | null>(null);
  const [removingMember, setRemovingMember] = useState(false);

  // Replace Member State
  const [replaceTarget, setReplaceTarget] = useState<any | null>(null);
  const [replaceEmail, setReplaceEmail] = useState("");
  const [replacingMember, setReplacingMember] = useState(false);

  // Invite code actions
  const [rotatingCode, setRotatingCode] = useState(false);
  const [revokingCode, setRevokingCode] = useState(false);

  const handleCopyCode = () => {
    const code = team?.inviteCode || team?.joinCode;
    if (code) {
      navigator.clipboard.writeText(code);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
      toast("Team invite code copied to clipboard", "success");
    }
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

  const handleAddMember = async () => {
    const rawEmail = addMemberEmail.trim();
    if (!rawEmail || !team?._id || !hackathon?._id) {
      return toast("Please enter a valid student email address", "error");
    }
    setAddingMember(true);
    try {
      const check = await teamsApi.validateMember(hackathon._id, rawEmail);
      if (!check.valid) {
        toast(
          check.message || "This email is not registered on HackHub. Ask your teammate to create a HackHub account before adding them.",
          "error"
        );
        return;
      }
      const res = await teamsApi.addMember(hackathon._id, team._id, rawEmail);
      if (res.success) {
        toast(res.message || "Teammate successfully added!", "success");
        setAddMemberOpen(false);
        setAddMemberEmail("");
        invalidateWorkspace(hackathon._id);
      }
    } catch (err: any) {
      const msg = err?.response?.data?.message || err?.message || "Failed to add member";
      toast(
        msg.includes("not registered") || msg.includes("not found")
          ? "This email is not registered on HackHub. Ask your teammate to create a HackHub account before adding them."
          : msg,
        "error"
      );
    } finally {
      setAddingMember(false);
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

  const handleReplaceMember = async () => {
    const rawEmail = replaceEmail.trim();
    if (!replaceTarget || !rawEmail || !team?._id || !hackathon?._id) {
      return toast("Please enter replacement student's email", "error");
    }
    setReplacingMember(true);
    try {
      const check = await teamsApi.validateMember(hackathon._id, rawEmail);
      if (!check.valid) {
        toast(
          check.message || "This email is not registered on HackHub. Ask your teammate to create a HackHub account before adding them.",
          "error"
        );
        return;
      }
      const res = await teamsApi.replaceMember(hackathon._id, team._id, replaceTarget._id, rawEmail);
      if (res.success) {
        toast(res.message || "Member replaced successfully.", "success");
        setReplaceTarget(null);
        setReplaceEmail("");
        invalidateWorkspace(hackathon._id);
      }
    } catch (err: any) {
      const msg = err?.response?.data?.message || err?.message || "Failed to replace member";
      toast(
        msg.includes("not registered") || msg.includes("not found")
          ? "This email is not registered on HackHub. Ask your teammate to create a HackHub account before adding them."
          : msg,
        "error"
      );
    } finally {
      setReplacingMember(false);
    }
  };

  if (!team) {
    return (
      <div className="rounded-2xl border-3 border-[var(--hackhub-ink)] bg-white p-8 text-center shadow-[4px_4px_0_var(--hackhub-ink)] max-w-2xl mx-auto space-y-4 my-8">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border-2 border-[var(--hackhub-ink)] bg-amber-50 text-amber-600 shadow-[2px_2px_0_var(--hackhub-ink)]">
          <Users className="h-7 w-7" />
        </div>
        <h3 className="text-xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
          No team has been formed yet
        </h3>
        <p className="text-sm text-[--color-muted] max-w-md mx-auto">
          You are registered as an individual participant. You can form or join a team during the team formation stage.
        </p>
        <div className="pt-2">
          <Link to={`/student/hackathons/${hackathon._id}/register`}>
            <Button className="gap-2">
              <Users className="h-4 w-4" /> Go to Team Setup
            </Button>
          </Link>
        </div>
      </div>
    );
  }

  // Authoritative team finalization lock status
  const isTeamFinalized = Boolean(team.isFinalized || team.status === "active");

  // Resolve leader and deduplicate member list
  const leaderId = team.leader?._id || (typeof team.leader === "string" ? team.leader : null);
  const isCurrentUserLeader =
    data?.isLeader !== undefined
      ? Boolean(data.isLeader)
      : team?.isLeader !== undefined
      ? Boolean(team.isLeader)
      : Boolean(leaderId && user?._id && leaderId.toString() === user._id.toString());

  const memberList = (team.members || []).map((m) => {
    const isThisLeader = leaderId ? m._id?.toString() === leaderId.toString() : false;
    return { ...m, isLeader: isThisLeader };
  });

  const hasLeaderInMembers = memberList.some((m) => m.isLeader);
  const allMembers = hasLeaderInMembers
    ? memberList
    : team.leader
    ? [{ ...team.leader, isLeader: true }, ...memberList]
    : memberList;

  const maxTeamSize = hackathon.maxTeamSize || 4;
  const canAddMoreMembers = isCurrentUserLeader && !isTeamFinalized && allMembers.length < maxTeamSize;

  return (
    <div className="space-y-6">
      {/* 1. Team Summary Header */}
      <div className="rounded-2xl border-3 border-[var(--hackhub-ink)] bg-[var(--hackhub-cream)] p-6 shadow-[4px_4px_0_var(--hackhub-ink)]">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={team.status} />
              <Badge tone="muted">Team #{team.teamNumber || "1"}</Badge>
              {team.isPaid && (
                <Badge tone="success" className="font-bold flex items-center gap-1">
                  <ShieldCheck className="h-3 w-3" /> Fee Paid
                </Badge>
              )}
              {team.formationMode && (
                <Badge tone="primary" className="capitalize">
                  Mode: {team.formationMode.replace(/_/g, " ")}
                </Badge>
              )}
            </div>
            <h2 className="text-2xl sm:text-3xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)] mt-2">
              {team.teamName}
            </h2>
            <p className="text-xs text-[--color-muted]">
              Created on {team.createdAt ? new Date(team.createdAt).toLocaleDateString([], { dateStyle: "long" }) : "Active"}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {(team.inviteCode || team.joinCode) && (
              <div className="flex items-center gap-1.5">
                <button
                  onClick={handleCopyCode}
                  className="flex items-center gap-1.5 rounded-xl border-2 border-[var(--hackhub-ink)] bg-white px-3 py-1.5 text-xs font-bold text-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)] hover:bg-[var(--hackhub-cream)] transition-all"
                  title="Click to copy team invite code"
                >
                  <Key className="h-3.5 w-3.5 text-[var(--hackhub-orange)]" />
                  <span>Invite Code: {team.inviteCode || team.joinCode}</span>
                  {team.inviteCodeStatus === "revoked" ? (
                    <span className="text-[10px] text-red-600 font-bold ml-1">(Revoked)</span>
                  ) : copiedCode ? (
                    <span className="text-[10px] text-emerald-600 font-bold ml-1">Copied!</span>
                  ) : null}
                </button>
                {isCurrentUserLeader && !isTeamFinalized && (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={handleRegenerateCode}
                      disabled={rotatingCode}
                      title="Regenerate 6-digit invite code"
                      className="p-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs transition-colors"
                    >
                      <RefreshCw className={cn("h-3.5 w-3.5", rotatingCode && "animate-spin")} />
                    </button>
                    {team.inviteCodeStatus !== "revoked" && (
                      <button
                        type="button"
                        onClick={handleRevokeCode}
                        disabled={revokingCode}
                        title="Revoke current invite code"
                        className="p-1.5 rounded-lg border border-red-200 bg-white hover:bg-red-50 text-red-600 text-xs transition-colors"
                      >
                        <Lock className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            <Button
              variant="outline"
              size="sm"
              onClick={handleMessageOrganizer}
              className="gap-1.5"
            >
              <MessageSquare className="h-4 w-4" /> Message Organizer
            </Button>
          </div>
        </div>
      </div>

      {/* 2. Team Membership Lock Indicator Banner */}
      {isTeamFinalized ? (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border-2 border-slate-300 bg-slate-50 p-4 text-xs shadow-sm">
          <div className="flex items-center gap-2.5 font-bold text-slate-800 text-sm">
            <Lock className="h-4 w-4 text-slate-600 shrink-0" />
            <span>Membership Locked · Team Finalized</span>
          </div>
          <p className="text-[11px] text-slate-500 sm:text-right">
            The organizer has finalized the teams for this hackathon. Membership is in read-only mode.
          </p>
        </div>
      ) : (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border-2 border-amber-300 bg-amber-50/70 p-4 text-xs shadow-sm">
          <div className="flex items-center gap-2.5 font-bold text-amber-900 text-sm">
            <Users className="h-4 w-4 text-amber-700 shrink-0" />
            <span>Team Formation Active</span>
          </div>
          <p className="text-[11px] text-amber-800 sm:text-right">
            {isCurrentUserLeader
              ? `You can add, remove, or replace teammates before the organizer finalizes teams (${hackathon.minTeamSize || 2} - ${maxTeamSize} members allowed).`
              : "Your Team Leader can update team members before team finalization."}
          </p>
        </div>
      )}

      {/* 3. Team Members Grid */}
      <div>
        <div className="mb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-lg font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
              Team Roster ({allMembers.length} / {maxTeamSize} Members)
            </h3>
            <p className="text-xs text-[--color-muted]">
              Collaborators registered under {team.teamName}
            </p>
          </div>

          {canAddMoreMembers && (
            <Button
              size="sm"
              onClick={() => setAddMemberOpen(true)}
              className="bg-[var(--hackhub-orange)] hover:bg-[var(--hackhub-orange)]/90 text-white font-bold text-xs gap-1.5 self-start sm:self-auto"
            >
              <UserPlus className="h-3.5 w-3.5" /> Add Member
            </Button>
          )}
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {allMembers.map((member) => (
            <Card key={member._id} className="p-5 relative overflow-hidden flex flex-col justify-between">
              {member.isLeader ? (
                <div className="absolute top-3 right-3 flex items-center gap-1 rounded-full bg-amber-100 border border-amber-300 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                  <Crown className="h-3 w-3 text-amber-600" />
                  <span>Team Leader</span>
                </div>
              ) : (
                <div className="absolute top-3 right-3 flex items-center gap-1 rounded-full bg-slate-100 border border-slate-200 px-2 py-0.5 text-[10px] font-medium text-slate-600">
                  <User className="h-3 w-3 text-slate-500" />
                  <span>Member</span>
                </div>
              )}

              <div>
                <div className="flex items-center gap-3">
                  <div className="flex h-11 w-11 items-center justify-center rounded-xl border-2 border-[var(--hackhub-ink)] bg-[var(--hackhub-cream)] font-bold text-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)]">
                    {initials(member.name)}
                  </div>
                  <div className="min-w-0 pr-16">
                    <h4 className="truncate text-base font-bold text-[var(--hackhub-ink)]">
                      {member.name}
                    </h4>
                    <p className="truncate text-xs text-[--color-muted]">
                      {member.email}
                    </p>
                  </div>
                </div>

                {member.college && (
                  <div className="mt-3 flex items-center gap-1.5 text-xs text-[--color-muted]">
                    <GraduationCap className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{member.college}</span>
                  </div>
                )}

                {member.preferredDomain && (
                  <div className="mt-1 flex items-center gap-1.5 text-xs font-semibold text-[var(--hackhub-orange)]">
                    <Sparkles className="h-3.5 w-3.5 shrink-0" />
                    <span>Domain: {member.preferredDomain}</span>
                  </div>
                )}

                {member.bio && (
                  <p className="mt-2 text-xs text-[--color-muted] line-clamp-2 italic">
                    "{member.bio}"
                  </p>
                )}
              </div>

              {/* Skill tags */}
              <div className="mt-4 pt-3 border-t border-[--color-border]">
                <div className="flex flex-wrap gap-1.5">
                  {(member.skills || []).length > 0 ? (
                    member.skills?.map((sk: string, i: number) => (
                      <span
                        key={i}
                        className="rounded-lg bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700"
                      >
                        {sk}
                      </span>
                    ))
                  ) : (
                    <span className="text-[10px] text-slate-400 italic">No skills listed</span>
                  )}
                </div>
              </div>

              {/* Leader Management Actions: Transfer, Replace, Remove */}
              {isCurrentUserLeader && !member.isLeader && (
                <div className="mt-3 pt-2.5 border-t border-slate-100 flex flex-wrap items-center justify-end gap-1.5">
                  {!isTeamFinalized && (
                    <>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setReplaceTarget(member)}
                        className="text-[11px] h-7 px-2 border-slate-300 text-slate-700 font-semibold gap-1 rounded-lg hover:bg-slate-50"
                        title="Replace teammate with another student"
                      >
                        <RefreshCw className="h-3 w-3" />
                        <span>Replace</span>
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setRemoveTarget(member)}
                        className="text-[11px] h-7 px-2 border-red-200 text-red-600 hover:bg-red-50 font-semibold gap-1 rounded-lg"
                        title="Remove member from team"
                      >
                        <UserMinus className="h-3 w-3" />
                        <span>Remove</span>
                      </Button>
                    </>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setTransferTarget(member)}
                    className="text-[11px] h-7 px-2 border-amber-300 bg-amber-50/80 hover:bg-amber-100 text-amber-900 font-bold gap-1 rounded-lg"
                    title="Transfer team leadership"
                  >
                    <Crown className="h-3 w-3 text-amber-600" />
                    <span>Make Leader</span>
                  </Button>
                </div>
              )}
            </Card>
          ))}
        </div>
      </div>

      {/* DIALOG 1: Transfer Leadership Confirmation Dialog */}
      <Dialog
        open={!!transferTarget}
        onClose={() => !transferring && setTransferTarget(null)}
        title="Transfer Team Leadership"
      >
        <div className="space-y-4 p-1">
          <div className="rounded-xl border-2 border-amber-300 bg-amber-50 p-4 text-xs text-amber-950 font-medium space-y-2 shadow-[2px_2px_0_#FCD34D]">
            <p className="font-bold text-sm text-amber-900 flex items-center gap-2">
              <Crown className="h-4 w-4 text-amber-600" />
              Transfer leadership to {transferTarget?.name}?
            </p>
            <p className="text-amber-800 leading-relaxed">
              Designating <strong>{transferTarget?.name}</strong> as the Team Leader will transfer all round submission, edit, and deliverable upload permissions to them.
            </p>
            <div className="rounded-lg bg-white/80 p-2.5 border border-amber-200 text-[11px] text-amber-900 space-y-1">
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
              className="text-xs font-bold"
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={transferring}
              onClick={handleConfirmTransfer}
              className="bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs gap-1.5"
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

      {/* DIALOG 2: Add Member Dialog */}
      <Dialog
        open={addMemberOpen}
        onClose={() => !addingMember && setAddMemberOpen(false)}
        title="Add Team Member"
      >
        <div className="space-y-4 p-1">
          <p className="text-xs text-[--color-muted]">
            Add an existing registered HackHub student to <strong>{team.teamName}</strong>. They must not be registered on another team for this hackathon.
          </p>
          <div>
            <Label className="text-xs font-bold uppercase tracking-wider text-[var(--hackhub-ink)]">
              Student Email Address
            </Label>
            <Input
              value={addMemberEmail}
              onChange={(e) => setAddMemberEmail(e.target.value)}
              placeholder="e.g. teammate@college.edu"
              className="mt-1"
            />
          </div>
          <div className="flex justify-end gap-2.5 pt-2">
            <Button
              type="button"
              variant="outline"
              disabled={addingMember}
              onClick={() => setAddMemberOpen(false)}
              className="text-xs font-bold"
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={addingMember || !addMemberEmail.trim()}
              onClick={handleAddMember}
              className="bg-[var(--hackhub-orange)] hover:bg-[var(--hackhub-orange)]/90 text-white font-bold text-xs gap-1.5"
            >
              {addingMember ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> Adding...
                </>
              ) : (
                <>
                  <UserPlus className="h-3.5 w-3.5" /> Add to Team
                </>
              )}
            </Button>
          </div>
        </div>
      </Dialog>

      {/* DIALOG 3: Remove Member Dialog */}
      <Dialog
        open={!!removeTarget}
        onClose={() => !removingMember && setRemoveTarget(null)}
        title="Remove Member from Team"
      >
        <div className="space-y-4 p-1">
          <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-900 space-y-2">
            <p className="font-bold text-sm">
              Remove {removeTarget?.name} from {team.teamName}?
            </p>
            <p className="text-red-700 leading-relaxed">
              This action will detach <strong>{removeTarget?.name}</strong> from the team roster.
            </p>
            <div className="rounded-lg bg-white/90 p-2.5 border border-red-200 text-[11px] text-red-800 space-y-1">
              <p className="font-semibold text-red-900 flex items-center gap-1.5">
                <AlertCircle className="h-3.5 w-3.5 text-red-600" /> Member Notification & Audit Trail:
              </p>
              <p>• An official notification will be emailed to <strong>{removeTarget?.email}</strong> with subject <em>"HackHub — Update to Your Team Membership"</em>.</p>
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
              className="text-xs font-bold"
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={removingMember}
              onClick={handleRemoveMember}
              className="bg-red-600 hover:bg-red-700 text-white font-bold text-xs gap-1.5"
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

      {/* DIALOG 4: Replace Member Dialog */}
      <Dialog
        open={!!replaceTarget}
        onClose={() => !replacingMember && setReplaceTarget(null)}
        title="Replace Team Member"
      >
        <div className="space-y-4 p-1">
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
            Replacing: <strong>{replaceTarget?.name}</strong> ({replaceTarget?.email})
          </div>
          <div>
            <Label className="text-xs font-bold uppercase tracking-wider text-[var(--hackhub-ink)]">
              New Student Email Address
            </Label>
            <Input
              value={replaceEmail}
              onChange={(e) => setReplaceEmail(e.target.value)}
              placeholder="e.g. newmate@college.edu"
              className="mt-1"
            />
            <p className="text-[11px] text-[--color-muted] mt-1">
              The replacement student must already have a HackHub account.
            </p>
          </div>
          <div className="flex justify-end gap-2.5 pt-2">
            <Button
              type="button"
              variant="outline"
              disabled={replacingMember}
              onClick={() => setReplaceTarget(null)}
              className="text-xs font-bold"
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={replacingMember || !replaceEmail.trim()}
              onClick={handleReplaceMember}
              className="bg-[var(--hackhub-orange)] hover:bg-[var(--hackhub-orange)]/90 text-white font-bold text-xs gap-1.5"
            >
              {replacingMember ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> Replacing...
                </>
              ) : (
                <>
                  <RefreshCw className="h-3.5 w-3.5" /> Replace Member
                </>
              )}
            </Button>
          </div>
        </div>
      </Dialog>

      {/* 4. Team Collaboration & Real Activity Stream */}
      <Card className="p-6">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="text-base font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
              Team Collaboration History
            </h3>
            <p className="text-xs text-[--color-muted]">
              Real platform activity generated by your team
            </p>
          </div>
          <Activity className="h-4 w-4 text-[--color-muted]" />
        </div>

        {activityStream.length === 0 ? (
          <div className="py-6 text-center text-xs text-[--color-muted]">
            No activity logged yet.
          </div>
        ) : (
          <div className="space-y-3">
            {activityStream.map((act) => (
              <div
                key={act.id}
                className="flex items-center justify-between rounded-xl border border-[--color-border] bg-white p-3 text-xs"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="rounded-lg bg-[var(--hackhub-cream)] border border-[var(--hackhub-ink)] p-1 text-[var(--hackhub-orange)] shrink-0">
                    <Activity className="h-3.5 w-3.5" />
                  </div>
                  <div className="min-w-0">
                    <span className="font-bold text-[var(--hackhub-ink)]">
                      {act.title}
                    </span>
                    <span className="text-[--color-muted] ml-2">
                      {act.description}
                    </span>
                  </div>
                </div>
                <span className="text-[10px] text-[--color-muted] shrink-0 ml-2 font-medium">
                  {new Date(act.timestamp).toLocaleDateString([], { month: "short", day: "numeric" })}
                </span>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
