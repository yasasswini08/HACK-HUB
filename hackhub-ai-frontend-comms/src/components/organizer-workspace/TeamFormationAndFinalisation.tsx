import { useState, useMemo, Fragment } from "react";
import { useNavigate } from "react-router-dom";
import {
  Users,
  Sparkles,
  Search,
  Lock,
  Check,
  CheckCircle2,
  UserPlus2,
  RefreshCw,
  MessageSquare,
  Crown,
  Pencil,
  AlertTriangle,
  Info,
  ShieldAlert,
  ChevronUp,
  ChevronDown,
  Trash2,
  ArrowRight,
} from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/Textarea";
import { Label } from "@/components/ui/Label";
import { Spinner } from "@/components/ui/Spinner";
import { EmptyState } from "@/components/ui/EmptyState";
import { Dialog } from "@/components/ui/Dialog";
import {
  useHackathonTeams,
  useFinalizeTeam,
  useUnfinalizeTeam,
  useFinalizeTeams,
  useFinalizationStatus,
  useGenerateAiProposals,
  useRecalculateAiProposal,
  useApplyAiProposals,
  useFinalizeRoster,
  useReplaceTeamMember,
  useReassignMember,
  useDeleteEmptyTeam,
} from "@/hooks/useTeams";
import { useHackathonRegistrations } from "@/hooks/useRegistrations";
import { useOpenThread } from "@/hooks/useConversations";
import { cn, computeRegistrationStatus } from "@/lib/utils";
import type { Hackathon } from "@/types";

interface TeamPanelProps {
  hackathonId: string;
  hackathon: Hackathon;
  toast: (msg: string, tone?: "success" | "error" | "info") => void;
  onGoToFinalisation?: () => void;
}

// =============================================
// C. TEAM FORMATION PANEL
// =============================================
export function TeamFormationPanel({
  hackathonId,
  hackathon: h,
  toast,
  onGoToFinalisation,
}: TeamPanelProps) {
  const navigate = useNavigate();

  const { data: teamsData, isLoading: teamsLoading, refetch: refetchTeams } = useHackathonTeams(hackathonId);
  const { data: registrationsData, refetch: refetchRegistrations } = useHackathonRegistrations(hackathonId);
  const [includeCustomSoloTeams, setIncludeCustomSoloTeams] = useState(false);
  const { data: finalizationStatusData, refetch: refetchFinalization } = useFinalizationStatus(
    hackathonId,
    includeCustomSoloTeams
  );

  const generateProposalsMut = useGenerateAiProposals(hackathonId);
  const recalculateProposalMut = useRecalculateAiProposal(hackathonId);
  const applyProposalsMut = useApplyAiProposals(hackathonId);
  const replaceMemberMut = useReplaceTeamMember(hackathonId);
  const { organizerTeam: messageTeamMut } = useOpenThread();

  const [searchQuery, setSearchQuery] = useState("");
  const [filterMode, setFilterMode] = useState<"all" | "in_team" | "solo" | "finalized" | "pending">("all");

  // Emergency override state
  const [overrideModalOpen, setOverrideModalOpen] = useState(false);
  const [overrideTeam, setOverrideTeam] = useState<any | null>(null);
  const [overrideOldMemberId, setOverrideOldMemberId] = useState("");
  const [overrideNewEmail, setOverrideNewEmail] = useState("");
  const [overrideReason, setOverrideReason] = useState("");

  // AI proposals state
  const [aiProposals, setAiProposals] = useState<any[]>([]);
  const [acceptedProposalIndices, setAcceptedProposalIndices] = useState<Set<number>>(new Set());
  const [unmatchedParticipants, setUnmatchedParticipants] = useState<any[]>([]);
  const [proposalMeta, setProposalMeta] = useState<{
    totalEligible: number;
    matchedParticipantsCount: number;
    remainingSoloCount: number;
    matchingStrategy: string;
    message?: string;
  } | null>(null);
  const [excludedMemberIds, setExcludedMemberIds] = useState<Set<string>>(new Set());
  const [moveModalOpen, setMoveModalOpen] = useState(false);
  const [movingParticipant, setMovingParticipant] = useState<{ member: any; sourceProposalIndex: number } | null>(null);
  const [targetProposalIndex, setTargetProposalIndex] = useState<number>(0);
  const [editingTeamNameIdx, setEditingTeamNameIdx] = useState<number | null>(null);
  const [editingTeamNameVal, setEditingTeamNameVal] = useState<string>("");

  const teams = teamsData?.teams ?? [];
  const registrations = registrationsData?.registrations ?? [];
  const registeredParticipants = registrations.filter((r) => r.status === "registered");
  const finalizedTeams = teams.filter((t) => t.isFinalized === true);
  const formingTeams = teams.filter((t) => !t.isFinalized);
  const multiMemberTeams = teams.filter((t) => (t.members || []).length >= 2);
  const inMultiMemberCount = multiMemberTeams.reduce((sum, t) => sum + (t.members || []).length, 0);

  const clientEligiblePool = useMemo(() => {
    const teamById = new Map<string, any>();
    for (const t of teams) {
      teamById.set(t._id, t);
    }

    const eligible: Array<{
      _id: string;
      studentId: string;
      name: string;
      email: string;
      preferredDomain?: string;
      skills: string[];
      experienceLevel?: string;
      sourceType: string;
      currentTeamId?: string | null;
      currentTeamName?: string | null;
    }> = [];
    let customSingleCount = 0;

    for (const reg of registeredParticipants) {
      const student = typeof reg.student === "object" && reg.student ? reg.student : null;
      const studentId = student?._id || (typeof reg.student === "string" ? reg.student : "");
      if (!studentId) continue;

      const teamId = typeof reg.team === "object" && reg.team ? (reg.team as any)._id : reg.team;
      const team = teamId ? teamById.get(teamId) : null;

      if (!team) {
        eligible.push({
          _id: studentId,
          studentId,
          name: student?.name || "Participant",
          email: student?.email || "",
          preferredDomain: reg.preferredDomain || student?.preferredDomain || "",
          skills: (reg.skills?.length ? reg.skills : student?.skills) || [],
          experienceLevel: reg.experienceLevel || student?.experienceLevel || "beginner",
          sourceType: "unassigned",
          currentTeamId: null,
          currentTeamName: null,
        });
        continue;
      }

      const uniqueCount = (team.members || []).length;
      if (uniqueCount === 1 && !team.isFinalized && !["eliminated", "disqualified", "winner"].includes(team.status || "")) {
        const isAutoOrIndividual =
          reg.teamFormationMode === "individual" ||
          !reg.teamFormationMode ||
          Boolean((team as any).isSoloTeam) ||
          /\((solo|individual)\)$/i.test(team.teamName || "");

        if (isAutoOrIndividual) {
          eligible.push({
            _id: studentId,
            studentId,
            name: student?.name || "Participant",
            email: student?.email || "",
            preferredDomain: reg.preferredDomain || student?.preferredDomain || "",
            skills: (reg.skills?.length ? reg.skills : student?.skills) || [],
            experienceLevel: reg.experienceLevel || student?.experienceLevel || "beginner",
            sourceType: "solo_team",
            currentTeamId: team._id,
            currentTeamName: team.teamName,
          });
        } else {
          customSingleCount += 1;
          if (includeCustomSoloTeams) {
            eligible.push({
              _id: studentId,
              studentId,
              name: student?.name || "Participant",
              email: student?.email || "",
              preferredDomain: reg.preferredDomain || student?.preferredDomain || "",
              skills: (reg.skills?.length ? reg.skills : student?.skills) || [],
              experienceLevel: reg.experienceLevel || student?.experienceLevel || "beginner",
              sourceType: "single_member_custom_team",
              currentTeamId: team._id,
              currentTeamName: team.teamName,
            });
          }
        }
      }
    }

    return { eligible, customSingleCount };
  }, [teams, registeredParticipants, includeCustomSoloTeams]);

  const eligibleSoloParticipants =
    finalizationStatusData?.eligibleSoloParticipants ?? clientEligiblePool.eligible;
  const totalParticipantsCount =
    finalizationStatusData?.totalParticipants ?? registeredParticipants.length;
  const existingMultiMemberTeamsCount =
    finalizationStatusData?.multiMemberTeamsCount ?? multiMemberTeams.length;
  const eligibleSoloCount = eligibleSoloParticipants.length;
  const unassignedOnlyCount = eligibleSoloParticipants.filter((s) => s.sourceType === "unassigned").length;
  const soloTeamPoolCount = eligibleSoloCount - unassignedOnlyCount;
  const optionalCustomSoloCount =
    finalizationStatusData?.optionalSingleMemberCustomTeams?.length ??
    (!includeCustomSoloTeams ? clientEligiblePool.customSingleCount : 0);

  const currentStage = h.lifecycleStage || "draft";
  const liveRegStatus = computeRegistrationStatus(h);
  const isRegOpenOrScheduled = liveRegStatus === "open" || liveRegStatus === "scheduled";
  const isBeforeTeamFinalisation =
    ["draft", "registration_open", "registration_closed"].includes(currentStage) || isRegOpenOrScheduled;
  const isTeamFinalisationActive = currentStage === "team_finalization" && !isRegOpenOrScheduled;

  const isRosterFinalized = Boolean(
    (teams.length > 0 && finalizedTeams.length === teams.length) ||
      ["hackathon_active", "problem_allocation", "evaluation", "results", "completed"].includes(currentStage)
  );
  const isFormationUnlocked = isTeamFinalisationActive && !isRosterFinalized;

  const filteredTeams = teams.filter((t) => {
    if (filterMode === "finalized" && !t.isFinalized) return false;
    if (filterMode === "pending" && t.isFinalized) return false;
    if (filterMode === "in_team" && (t.members || []).length < 2) return false;
    if (filterMode === "solo") return false;

    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    const nameMatch = t.teamName.toLowerCase().includes(q);
    const codeMatch = (t.inviteCode || t.joinCode || "").toLowerCase().includes(q);
    const memberMatch = (t.members || []).some(
      (m: any) =>
        (m.name || "").toLowerCase().includes(q) || (m.email || "").toLowerCase().includes(q)
    );
    return nameMatch || codeMatch || memberMatch;
  });

  const filteredSolo = eligibleSoloParticipants.filter((s) => {
    if (filterMode === "finalized" || filterMode === "pending" || filterMode === "in_team") return false;
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    const nameMatch = (s.name || "").toLowerCase().includes(q);
    const emailMatch = (s.email || "").toLowerCase().includes(q);
    const teamMatch = (s.currentTeamName || "").toLowerCase().includes(q);
    return nameMatch || emailMatch || teamMatch;
  });

  const handleGenerateAiProposals = async (customExcluded?: string[]) => {
    try {
      const excludedList = customExcluded !== undefined ? customExcluded : Array.from(excludedMemberIds);
      const res = await generateProposalsMut.mutateAsync({
        excludedMemberIds: excludedList,
        includeSingleMemberCreatedTeams: includeCustomSoloTeams,
      });
      const proposals = res.proposals || [];
      setAiProposals(proposals);
      setUnmatchedParticipants(res.unmatched || []);
      setProposalMeta({
        totalEligible: res.eligibleSoloCount ?? res.totalUnassigned ?? 0,
        matchedParticipantsCount:
          res.matchedParticipantsCount ?? proposals.reduce((sum, p) => sum + (p.members?.length || 0), 0),
        remainingSoloCount: res.remainingSoloCount ?? (res.unmatched || []).length,
        matchingStrategy: res.matchingStrategy || res.summary?.matchingStrategy || "none",
        message: res.message,
      });
      setAcceptedProposalIndices(new Set(proposals.map((_, i) => i)));
      if (proposals.length > 0) {
        toast(
          `AI generated ${proposals.length} team proposal(s) matching ${
            res.matchedParticipantsCount ?? proposals.reduce((sum, p) => sum + (p.members?.length || 0), 0)
          } participant(s)!`,
          "success"
        );
      } else {
        toast(res.message || "No multi-member proposals could be formed with the current solo pool.", "info");
      }
    } catch (e: any) {
      toast(e?.response?.data?.message || e?.message || "Failed to generate AI proposals", "error");
    }
  };

  const handleRecalculateProposal = async (idx: number) => {
    const proposal = aiProposals[idx];
    if (!proposal || !proposal.members?.length) return;
    try {
      const memberIds = proposal.members.map((m: any) => m.studentId || m._id).filter(Boolean);
      const res = await recalculateProposalMut.mutateAsync({
        memberIds,
        teamName: proposal.proposedTeamName,
      });
      if (res?.success) {
        const updated = [...aiProposals];
        updated[idx] = {
          ...proposal,
          ...res,
          memberIds: (res.members || proposal.members || [])
            .map((m: any) => m.studentId || m._id)
            .filter(Boolean),
        };
        setAiProposals(updated);
        toast(`Recalculated compatibility for "${proposal.proposedTeamName}".`, "success");
      }
    } catch (e: any) {
      toast(e?.response?.data?.message || e?.message || "Failed to recalculate proposal", "error");
    }
  };

  const handleToggleAcceptProposal = (index: number) => {
    setAcceptedProposalIndices((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  };

  const handleApproveAllValidProposals = () => {
    const valid = aiProposals
      .map((p, idx) => ({ p, idx }))
      .filter(({ p }) => (p.members?.length || 0) >= (h.minTeamSize || 2) && (p.members?.length || 0) <= (h.maxTeamSize || 4))
      .map(({ idx }) => idx);

    setAcceptedProposalIndices(new Set(valid));
    toast(`Approved ${valid.length} valid proposed team(s)!`, "success");
  };

  const handleRemoveMemberFromProposal = (proposalIdx: number, memberIdx: number) => {
    const proposal = aiProposals[proposalIdx];
    if (!proposal || !proposal.members) return;

    const memberToRemove = proposal.members[memberIdx];
    const updatedMembers = proposal.members.filter((_: any, i: number) => i !== memberIdx);

    const updatedProposals = [...aiProposals];
    updatedProposals[proposalIdx] = {
      ...proposal,
      members: updatedMembers,
      memberIds: updatedMembers.map((m: any) => m.studentId || m._id).filter(Boolean),
      size: updatedMembers.length,
      memberCount: updatedMembers.length,
    };
    setAiProposals(updatedProposals);

    setUnmatchedParticipants((prev) => [
      ...prev,
      {
        _id: memberToRemove._id || memberToRemove.studentId,
        studentId: memberToRemove.studentId || memberToRemove._id,
        name: memberToRemove.name,
        email: memberToRemove.email,
        preferredDomain: memberToRemove.preferredDomain,
        skills: memberToRemove.skills,
        experienceLevel: memberToRemove.experienceLevel,
        reason: "Removed from proposed team by organizer.",
      },
    ]);

    setAcceptedProposalIndices((prev) => {
      const next = new Set(prev);
      next.delete(proposalIdx);
      return next;
    });

    toast(`Removed ${memberToRemove.name} from proposal. Review composition before approving.`, "info");
  };

  const handleOpenMoveModal = (member: any, sourceProposalIndex: number) => {
    setMovingParticipant({ member, sourceProposalIndex });
    const defaultTarget = sourceProposalIndex === 0 ? 1 : 0;
    setTargetProposalIndex(defaultTarget < aiProposals.length ? defaultTarget : 0);
    setMoveModalOpen(true);
  };

  const handleConfirmMoveMember = () => {
    if (!movingParticipant || targetProposalIndex === movingParticipant.sourceProposalIndex) {
      setMoveModalOpen(false);
      return;
    }

    const { member, sourceProposalIndex } = movingParticipant;
    const sourceProp = aiProposals[sourceProposalIndex];
    const targetProp = aiProposals[targetProposalIndex];

    if (!sourceProp || !targetProp) {
      setMoveModalOpen(false);
      return;
    }

    const newSourceMembers = (sourceProp.members || []).filter(
      (m: any) => (m._id || m.studentId) !== (member._id || member.studentId)
    );
    const newTargetMembers = [...(targetProp.members || []), member];

    const updated = [...aiProposals];
    updated[sourceProposalIndex] = {
      ...sourceProp,
      members: newSourceMembers,
      memberIds: newSourceMembers.map((m: any) => m.studentId || m._id).filter(Boolean),
      size: newSourceMembers.length,
      memberCount: newSourceMembers.length,
    };
    updated[targetProposalIndex] = {
      ...targetProp,
      members: newTargetMembers,
      memberIds: newTargetMembers.map((m: any) => m.studentId || m._id).filter(Boolean),
      size: newTargetMembers.length,
      memberCount: newTargetMembers.length,
    };

    setAiProposals(updated);

    setAcceptedProposalIndices((prev) => {
      const next = new Set(prev);
      next.delete(sourceProposalIndex);
      next.delete(targetProposalIndex);
      return next;
    });

    setMoveModalOpen(false);
    setMovingParticipant(null);
    toast(`Moved ${member.name} to ${targetProp.proposedTeamName}. Both teams require review before approval.`, "info");
  };

  const handleToggleExcludeParticipant = (participantId: string) => {
    setExcludedMemberIds((prev) => {
      const next = new Set(prev);
      if (next.has(participantId)) {
        next.delete(participantId);
        toast("Participant included back into matching pool.", "info");
      } else {
        next.add(participantId);
        toast("Participant will be excluded from next matching run.", "info");
      }
      return next;
    });
  };

  const handleSaveProposalName = (idx: number) => {
    if (!editingTeamNameVal.trim()) return;
    const updated = [...aiProposals];
    updated[idx] = {
      ...updated[idx],
      teamName: editingTeamNameVal.trim(),
      proposedTeamName: editingTeamNameVal.trim(),
    };
    setAiProposals(updated);
    setEditingTeamNameIdx(null);
    toast("Team name updated.", "success");
  };

  const handleApplyAiProposals = async () => {
    const accepted = aiProposals.filter((_, i) => acceptedProposalIndices.has(i));
    if (accepted.length === 0) {
      return toast("Please select at least one proposal to apply", "error");
    }

    const minSize = h.minTeamSize || 2;
    const maxSize = h.maxTeamSize || 4;
    for (const p of accepted) {
      const count = (p.members || []).length;
      if (count < minSize || count > maxSize) {
        return toast(`Cannot apply "${p.proposedTeamName}": has ${count} members (allowed: ${minSize}-${maxSize}).`, "error");
      }
    }

    try {
      const res = await applyProposalsMut.mutateAsync({
        acceptedProposals: accepted,
        includeSingleMemberCreatedTeams: includeCustomSoloTeams,
      });
      toast(res.message || `Successfully committed ${res.teams?.length || accepted.length} AI team(s)!`, "success");
      setAiProposals([]);
      setUnmatchedParticipants([]);
      setProposalMeta(null);
      refetchTeams();
      refetchFinalization();
      refetchRegistrations();
    } catch (e: any) {
      toast(e?.response?.data?.message || e?.message || "Failed to apply AI proposals", "error");
    }
  };

  const handleOpenEmergencyOverride = (t: any) => {
    setOverrideTeam(t);
    const members = t.members || [];
    setOverrideOldMemberId(members[0]?._id || "");
    setOverrideNewEmail("");
    setOverrideReason("");
    setOverrideModalOpen(true);
  };

  const handleConfirmEmergencyOverride = async () => {
    if (!overrideTeam || !overrideOldMemberId || !overrideNewEmail.trim() || !overrideReason.trim()) {
      return toast("Please select a departing member, enter replacement email, and provide an explicit reason.", "error");
    }
    try {
      const res = await replaceMemberMut.mutateAsync({
        teamId: overrideTeam._id,
        oldMemberId: overrideOldMemberId,
        newMemberEmail: overrideNewEmail.trim(),
        reason: overrideReason.trim(),
      });
      toast(res.message || "Member replaced successfully via emergency override.", "success");
      setOverrideModalOpen(false);
      setOverrideTeam(null);
      setOverrideOldMemberId("");
      setOverrideNewEmail("");
      setOverrideReason("");
      refetchTeams();
    } catch (e: any) {
      toast(e?.response?.data?.message || e?.message || "Failed to execute emergency override", "error");
    }
  };

  return (
    <div className="space-y-6">
      {/* Formation Metrics */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="rounded-xl border border-gray-200 bg-white p-3.5 shadow-sm">
          <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400 font-mono">Total Participants</p>
          <p className="text-xl font-bold text-gray-900 mt-1">{totalParticipantsCount}</p>
          <p className="text-[11px] text-gray-500 mt-0.5">
            {teams.length} teams · {finalizedTeams.length} finalized
          </p>
        </div>
        <div className="rounded-xl border border-gray-200 bg-white p-3.5 shadow-sm">
          <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400 font-mono">Multi-Member Teams</p>
          <p className="text-xl font-bold text-emerald-600 mt-1">{existingMultiMemberTeamsCount}</p>
          <p className="text-[11px] text-gray-500 mt-0.5">{inMultiMemberCount} participants in 2+ teams</p>
        </div>
        <div className="rounded-xl border border-gray-200 bg-white p-3.5 shadow-sm">
          <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400 font-mono">Eligible Solo Pool</p>
          <p className="text-xl font-bold text-amber-600 mt-1">{eligibleSoloCount}</p>
          <p className="text-[11px] text-gray-500 mt-0.5">
            {soloTeamPoolCount > 0
              ? `${soloTeamPoolCount} in 1-member solo team${soloTeamPoolCount === 1 ? "" : "s"}${
                  unassignedOnlyCount > 0 ? ` · ${unassignedOnlyCount} unassigned` : ""
                }`
              : unassignedOnlyCount > 0
              ? `${unassignedOnlyCount} unassigned awaiting match`
              : "All matched or finalized"}
          </p>
        </div>
        <div className="rounded-xl border border-gray-200 bg-white p-3.5 shadow-sm">
          <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400 font-mono">Team Size Limit</p>
          <p className="text-xl font-bold text-gray-900 mt-1">
            {h.minTeamSize || 2} – {h.maxTeamSize || 4}
          </p>
          <p className="text-[11px] text-gray-500 mt-0.5">Min / Max members</p>
        </div>
      </div>

      {/* Stage Lock Notice */}
      {!isTeamFinalisationActive && (
        <div
          className={cn(
            "flex items-start gap-2.5 rounded-xl border-2 p-3.5 text-xs sm:text-sm",
            isBeforeTeamFinalisation
              ? "border-amber-300 bg-amber-50 text-amber-900"
              : "border-slate-300 bg-slate-50 text-slate-800"
          )}
        >
          <Lock className="h-4 w-4 shrink-0 mt-0.5" />
          <span>
            {isBeforeTeamFinalisation ? (
              isRegOpenOrScheduled || ["draft", "registration_open"].includes(currentStage) ? (
                <>
                  <strong>Team Formation &amp; Finalisation is locked while registration is still open.</strong>{" "}
                  Existing student teams are shown below. AI matching and roster finalisation unlock after registration closes and you advance to the <strong>Team Formation &amp; Finalisation</strong> stage.
                </>
              ) : (
                <>
                  <strong>Team Formation &amp; Finalisation stage is not active yet.</strong>{" "}
                  Registration is closed. Transition the hackathon to <strong>Team Formation &amp; Finalisation</strong> in Hackathon Configuration → Schedule &amp; Lifecycle to activate matching and finalisation controls.
                </>
              )
            ) : (
              <>
                <strong>Team Formation &amp; Finalisation is completed for this hackathon.</strong>{" "}
                The hackathon is currently in <strong>{currentStage.replace(/_/g, " ")}</strong> stage; team formation mutations are locked.
              </>
            )}
          </span>
        </div>
      )}

      {/* AI-Assisted Team Matching */}
      <Card className="p-5 border-2 border-indigo-200 bg-gradient-to-r from-indigo-50/50 via-white to-purple-50/40 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5 max-w-3xl">
            <div className="flex flex-wrap items-center gap-2">
              <Sparkles className="h-5 w-5 text-indigo-600 shrink-0" />
              <h4 className="text-base font-bold text-gray-900 font-[var(--font-display)]">
                AI-Powered Team Matching for Solo Participants
              </h4>
              <span className="rounded-full bg-indigo-100 border border-indigo-300 text-indigo-900 text-[10px] font-bold px-2.5 py-0.5">
                Skill-Complementary + Fallback Engine
              </span>
            </div>
            <p className="text-xs text-gray-600 leading-relaxed">
              Priority 1 maximizes complementary technical skills across eligible solo participants (including participants in unfinalized 1-member solo teams). Priority 2 applies intelligent fallback grouping when skills overlap or are minimal ({h.minTeamSize || 2}–{h.maxTeamSize || 4} members).
            </p>
            <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[10px] font-medium text-gray-500 font-mono">
              <span className="font-bold text-gray-600">Priority Weights:</span>
              <span className="rounded bg-white px-2 py-0.5 border border-blue-200 text-blue-800">Complementary Skills: 45%</span>
              <span className="rounded bg-white px-2 py-0.5 border border-indigo-200 text-indigo-800">Domain Alignment: 25%</span>
              <span className="rounded bg-white px-2 py-0.5 border border-emerald-200 text-emerald-800">Collaboration Overlap: 15%</span>
              <span className="rounded bg-white px-2 py-0.5 border border-purple-200 text-purple-800">Proficiency Balance: 10%</span>
              <span className="rounded bg-white px-2 py-0.5 border border-slate-200 text-slate-700">Interests: 5%</span>
            </div>
            {(optionalCustomSoloCount > 0 || includeCustomSoloTeams) && isFormationUnlocked && (
              <label className="mt-2 inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none pt-1">
                <input
                  type="checkbox"
                  checked={includeCustomSoloTeams}
                  onChange={(e) => setIncludeCustomSoloTeams(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-gray-300 text-indigo-600"
                />
                <span>
                  Also permit reorganizing{" "}
                  <strong>{optionalCustomSoloCount || clientEligiblePool.customSingleCount}</strong>{" "}
                  unfinalized 1-member self-created team(s) without teammates
                </span>
              </label>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <Button
              onClick={() => handleGenerateAiProposals()}
              loading={generateProposalsMut.isPending}
              disabled={!isFormationUnlocked || eligibleSoloCount === 0}
              title={!isTeamFinalisationActive ? "Available only during the Team Formation & Finalisation stage" : undefined}
              className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs gap-1.5 shadow-sm px-4 py-2 disabled:opacity-50"
            >
              <Sparkles className="h-4 w-4" />
              {aiProposals.length > 0 ? "Regenerate Suggestions" : "Generate AI Proposals"}
            </Button>
          </div>
        </div>

        {isFormationUnlocked && eligibleSoloCount > 0 && (
          <div className="mt-3 rounded-lg bg-indigo-50/80 border border-indigo-200 p-2.5 text-xs text-indigo-900 flex items-center gap-2">
            <Info className="h-4 w-4 text-indigo-600 shrink-0" />
            <span>
              <strong>{eligibleSoloCount}</strong> eligible solo participant{eligibleSoloCount === 1 ? "" : "s"} available for AI matching
              {soloTeamPoolCount > 0
                ? ` (${soloTeamPoolCount} currently represented as unfinalized 1-member solo team${
                    soloTeamPoolCount === 1 ? "" : "s"
                  }${unassignedOnlyCount > 0 ? `, ${unassignedOnlyCount} unassigned` : ""}).`
                : "."}
              {eligibleSoloCount === 1 && (h.minTeamSize || 2) === 1 &&
                " Minimum team size is 1 — generating proposals will create a valid 1-member solo team if no partner is available."}
              {eligibleSoloCount === 1 && (h.minTeamSize || 2) > 1 &&
                ` At least ${h.minTeamSize || 2} eligible solo participants are needed to form a team; unmatched participants will remain pending.`}
            </span>
          </div>
        )}

        {isFormationUnlocked && eligibleSoloCount === 0 && (
          <div className="mt-3 rounded-lg bg-amber-50 border border-amber-200 p-2.5 text-xs text-amber-800 flex items-center gap-2">
            <Info className="h-4 w-4 text-amber-600 shrink-0" />
            <span>
              No eligible solo participants available for AI matching (existing teams are already multi-member or finalized).
            </span>
          </div>
        )}
      </Card>

      {/* AI Proposals Review */}
      {(aiProposals.length > 0 || unmatchedParticipants.length > 0 || proposalMeta) && (
        <div className="space-y-4 rounded-2xl border-2 border-indigo-300 bg-white p-5 shadow-sm">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-gray-100 pb-4">
            <div>
              <div className="flex items-center gap-2">
                <h4 className="text-sm font-bold text-gray-900 flex items-center gap-1.5">
                  <Sparkles className="h-4 w-4 text-indigo-600" />
                  Candidate AI Team Proposals ({aiProposals.length})
                </h4>
                {aiProposals.length > 0 && (
                  <Badge tone="primary" className="text-[10px]">
                    {acceptedProposalIndices.size} of {aiProposals.length} Accepted
                  </Badge>
                )}
              </div>
              <p className="text-xs text-gray-500 mt-1">
                Review proposed compositions, skill coverage, rename teams, move/remove participants, or recalculate scores before committing.
              </p>
              {proposalMeta && (
                <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
                  <span className="rounded bg-slate-100 px-2 py-0.5 text-slate-700 font-semibold">
                    Eligible: {proposalMeta.totalEligible}
                  </span>
                  <span className="rounded bg-indigo-50 border border-indigo-200 px-2 py-0.5 text-indigo-800 font-semibold">
                    Proposed Teams: {aiProposals.length}
                  </span>
                  <span className="rounded bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-emerald-800 font-semibold">
                    Matched: {aiProposals.reduce((sum, p) => sum + (p.members?.length || 0), 0)}
                  </span>
                  <span className="rounded bg-amber-50 border border-amber-200 px-2 py-0.5 text-amber-800 font-semibold">
                    Remaining Solo: {unmatchedParticipants.length}
                  </span>
                  <span className="rounded bg-purple-50 border border-purple-200 px-2 py-0.5 text-purple-800 font-semibold capitalize">
                    Strategy:{" "}
                    {proposalMeta.matchingStrategy === "complementary"
                      ? "Priority 1: Skill-Complementary"
                      : proposalMeta.matchingStrategy === "fallback"
                      ? "Priority 2: Intelligent Fallback"
                      : proposalMeta.matchingStrategy === "solo"
                      ? "Solo Team (Min Size 1)"
                      : proposalMeta.matchingStrategy === "hybrid"
                      ? "Hybrid (Complementary + Fallback / Solo)"
                      : "None"}
                  </span>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {aiProposals.length > 0 && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={handleApproveAllValidProposals}
                  disabled={!isFormationUnlocked}
                  className="text-xs font-semibold gap-1 text-emerald-700 border-emerald-300 hover:bg-emerald-50 disabled:opacity-50"
                >
                  <Check className="h-3.5 w-3.5" /> Approve All Valid
                </Button>
              )}
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setAiProposals([]);
                  setUnmatchedParticipants([]);
                  setProposalMeta(null);
                }}
                className="text-xs font-semibold text-gray-600 hover:bg-gray-50"
              >
                Discard Proposals
              </Button>
              {aiProposals.length > 0 && (
                <Button
                  size="sm"
                  onClick={handleApplyAiProposals}
                  loading={applyProposalsMut.isPending}
                  disabled={!isFormationUnlocked || acceptedProposalIndices.size === 0}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs gap-1.5 shadow-[2px_2px_0_var(--hackhub-ink)] border-2 border-[var(--hackhub-ink)] px-3.5 py-1.5 disabled:opacity-50"
                >
                  <Check className="h-3.5 w-3.5" /> Commit Approved Teams ({acceptedProposalIndices.size})
                </Button>
              )}
            </div>
          </div>

          {aiProposals.length === 0 && proposalMeta?.message && (
            <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-900">
              {proposalMeta.message}
            </div>
          )}

          {aiProposals.length > 0 && (
          <div className="grid gap-4 lg:grid-cols-2">
            {aiProposals.map((proposal, idx) => {
              const isAccepted = acceptedProposalIndices.has(idx);
              const memberCount = (proposal.members || []).length;
              const minAllowed = h.minTeamSize || 2;
              const maxAllowed = h.maxTeamSize || 4;
              const isSizeValid = memberCount >= minAllowed && memberCount <= maxAllowed;
              const score = proposal.compatibilityScore || proposal.matchScore || 85;

              return (
                <Card
                  key={proposal.proposalId || proposal.tempId || idx}
                  className={cn(
                    "p-4 border-2 transition-all flex flex-col justify-between",
                    isAccepted
                      ? "border-emerald-400 bg-emerald-50/20 shadow-xs"
                      : "border-gray-200 bg-white opacity-90 hover:opacity-100"
                  )}
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        {editingTeamNameIdx === idx ? (
                          <div className="flex items-center gap-1.5">
                            <Input
                              value={editingTeamNameVal}
                              onChange={(e) => setEditingTeamNameVal(e.target.value)}
                              className="h-8 text-xs font-bold font-[var(--font-display)]"
                              autoFocus
                            />
                            <Button
                              size="sm"
                              onClick={() => handleSaveProposalName(idx)}
                              className="h-8 text-xs px-2.5 bg-emerald-600 text-white"
                            >
                              Save
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => setEditingTeamNameIdx(null)}
                              className="h-8 text-xs px-2"
                            >
                              Cancel
                            </Button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-1.5 group">
                            <p className="font-bold text-sm text-gray-900 font-[var(--font-display)] truncate">
                              {proposal.proposedTeamName}
                            </p>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingTeamNameIdx(idx);
                                setEditingTeamNameVal(proposal.proposedTeamName);
                              }}
                              className="text-gray-400 hover:text-gray-700 opacity-60 hover:opacity-100 transition-opacity p-0.5"
                              title="Rename proposed team"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        )}

                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          <Badge
                            tone={score >= 80 ? "success" : score >= 65 ? "primary" : "warning"}
                            className="text-[10px] font-bold"
                          >
                            Score: {score}%
                          </Badge>
                          <Badge
                            tone={proposal.matchingStrategy === "fallback" ? "warning" : "primary"}
                            className="text-[10px] font-semibold"
                          >
                            {proposal.matchingStrategy === "fallback"
                              ? "Priority 2: Fallback"
                              : "Priority 1: Complementary"}
                          </Badge>
                          {proposal.dominantDomain && (
                            <span className="rounded bg-indigo-50 border border-indigo-200 text-indigo-800 text-[10px] px-2 py-0.5 font-semibold">
                              {proposal.dominantDomain}
                            </span>
                          )}
                          <span
                            className={cn(
                              "rounded px-2 py-0.5 text-[10px] font-mono font-bold border",
                              isSizeValid
                                ? "bg-slate-50 border-slate-200 text-slate-700"
                                : "bg-rose-50 border-rose-300 text-rose-800"
                            )}
                          >
                            {memberCount} / {maxAllowed} members {!isSizeValid && "(Invalid Size)"}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => handleRecalculateProposal(idx)}
                          loading={recalculateProposalMut.isPending}
                          className="h-8 px-2 text-[11px]"
                          title="Recalculate team compatibility"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          size="sm"
                          variant={isAccepted ? "success" : "outline"}
                          onClick={() => handleToggleAcceptProposal(idx)}
                          disabled={!isSizeValid}
                          className="text-xs font-bold shrink-0"
                        >
                          {isAccepted ? (
                            <>
                              <Check className="h-3 w-3 mr-1" /> Approved
                            </>
                          ) : (
                            "Approve Team"
                          )}
                        </Button>
                      </div>
                    </div>

                    <div className="rounded-xl bg-slate-50 border border-slate-200 p-2.5 text-xs text-slate-800 space-y-1.5">
                      {proposal.sharedDomainExplanation && (
                        <div className="flex items-start gap-1.5">
                          <span className="font-bold text-indigo-900 shrink-0">Domain:</span>
                          <span className="text-slate-700">{proposal.sharedDomainExplanation}</span>
                        </div>
                      )}
                      {proposal.complementarySkillsExplanation && (
                        <div className="flex items-start gap-1.5">
                          <span className="font-bold text-emerald-900 shrink-0">Synergy:</span>
                          <span className="text-slate-700">{proposal.complementarySkillsExplanation}</span>
                        </div>
                      )}
                      {proposal.missingCoverage && proposal.missingCoverage.length > 0 && (
                        <div className="flex items-start gap-1.5 text-[11px] text-amber-800 font-medium pt-0.5">
                          <AlertTriangle className="h-3.5 w-3.5 text-amber-600 shrink-0 mt-0.5" />
                          <span>Note: Team lacks dedicated coverage in: {proposal.missingCoverage.join(", ")}.</span>
                        </div>
                      )}
                    </div>

                    <div className="space-y-1.5 pt-1">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400 font-mono">
                        Proposed Members ({memberCount}):
                      </p>
                      <div className="space-y-1.5">
                        {proposal.members.map((m: any, mIdx: number) => (
                          <div
                            key={m.studentId || m._id || m.email || mIdx}
                            className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs rounded-xl bg-white border border-gray-200 p-2.5 shadow-2xs"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <p className="font-bold text-gray-900">{m.name}</p>
                                {m.role && (
                                  <span className="rounded bg-indigo-50 border border-indigo-200 text-indigo-800 text-[10px] px-1.5 py-0.2 font-semibold">
                                    {m.role}
                                  </span>
                                )}
                                {m.experienceLevel && (
                                  <span className="rounded bg-slate-100 text-slate-600 text-[9px] px-1 py-0.2 capitalize">
                                    {m.experienceLevel}
                                  </span>
                                )}
                                {m.currentTeamName && (
                                  <span className="rounded bg-amber-50 border border-amber-200 text-amber-800 text-[9px] px-1.5 py-0.2 font-mono">
                                    From {m.currentTeamName}
                                  </span>
                                )}
                              </div>
                              <p className="text-[11px] text-gray-400 truncate">{m.email}</p>
                              {(m.skills || []).length > 0 && (
                                <div className="mt-1 flex flex-wrap gap-1">
                                  {m.skills.slice(0, 5).map((skill: string, sIdx: number) => (
                                    <span
                                      key={sIdx}
                                      className="rounded bg-slate-50 border border-slate-200 px-1.5 py-0.2 text-[9px] text-slate-700"
                                    >
                                      {skill}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-center">
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => handleOpenMoveModal(m, idx)}
                                className="h-7 text-[10px] px-2 text-indigo-700 hover:bg-indigo-50 font-semibold"
                              >
                                Move
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => handleRemoveMemberFromProposal(idx, mIdx)}
                                className="h-7 text-[10px] px-2 text-rose-600 hover:bg-rose-50 font-semibold"
                              >
                                Remove
                              </Button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </Card>
              );
            })}
          </div>
          )}

          {unmatchedParticipants.length > 0 && (
            <div className="mt-4 pt-4 border-t border-gray-200 space-y-3">
              <div>
                <h5 className="text-xs font-bold uppercase tracking-wider text-amber-900 font-mono flex items-center gap-1.5">
                  <UserPlus2 className="h-4 w-4 text-amber-600" />
                  Unmatched Participants ({unmatchedParticipants.length})
                </h5>
                <p className="text-[11px] text-gray-500">
                  Solo participants who could not be placed under current domain, compatibility, or team-size rules.
                </p>
              </div>
              <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {unmatchedParticipants.map((unm: any) => {
                  const isExcluded = excludedMemberIds.has(unm._id || unm.studentId);
                  return (
                    <div
                      key={unm._id || unm.studentId || unm.email}
                      className="rounded-xl border border-amber-200 bg-amber-50/50 p-3 text-xs space-y-1.5 flex flex-col justify-between"
                    >
                      <div>
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-gray-900">{unm.name}</span>
                          {isExcluded ? (
                            <Badge tone="muted" className="text-[9px]">Excluded</Badge>
                          ) : (
                            <Badge tone="warning" className="text-[9px]">Unmatched</Badge>
                          )}
                        </div>
                        <p className="text-[11px] text-gray-500 truncate">{unm.email}</p>
                        <p className="text-[11px] text-amber-900/90 font-medium mt-1 leading-snug">
                          <span className="font-bold">Reason:</span> {unm.reason}
                        </p>
                      </div>
                      <div className="pt-2 border-t border-amber-200/50 flex justify-end">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => handleToggleExcludeParticipant(unm._id || unm.studentId)}
                          className="h-6 text-[10px] px-2 text-slate-700 hover:bg-white font-medium"
                        >
                          {isExcluded ? "Include in Next Run" : "Exclude from Next Run"}
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Search & Filter Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-gray-200 bg-white p-3.5 shadow-sm">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-gray-400" />
          <Input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by participant name, email, invite code, or team name..."
            className="pl-8 text-xs h-9"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: "all", label: `All Teams (${teams.length})` },
              { id: "in_team", label: `Multi-Member (${existingMultiMemberTeamsCount})` },
              { id: "solo", label: `Eligible Solo (${eligibleSoloCount})` },
              { id: "finalized", label: `Finalized (${finalizedTeams.length})` },
              { id: "pending", label: `Pending (${formingTeams.length})` },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilterMode(f.id)}
              className={cn(
                "rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors",
                filterMode === f.id
                  ? "bg-slate-900 text-white"
                  : "bg-slate-100 text-slate-600 hover:bg-slate-200"
              )}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {teamsLoading && <Spinner label="Loading teams and participants..." />}

      {/* Eligible Solo Participants */}
      {(filterMode === "solo" || filterMode === "all") && filteredSolo.length > 0 && (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-amber-900 font-mono flex items-center gap-1.5">
              <UserPlus2 className="h-4 w-4 text-amber-600" />
              Eligible Solo Participants ({filteredSolo.length})
            </h3>
            <Button
              size="sm"
              type="button"
              onClick={() => handleGenerateAiProposals()}
              loading={generateProposalsMut.isPending}
              disabled={!isFormationUnlocked || eligibleSoloCount === 0}
              className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs gap-1 shadow-sm py-1 h-7 disabled:opacity-50"
            >
              <Sparkles className="h-3 w-3" /> Match with AI
            </Button>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {filteredSolo.map((solo) => (
              <Card key={solo._id} className="p-3.5 border-amber-200 bg-amber-50/40">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-xs text-gray-900 truncate">{solo.name || "Participant"}</span>
                  <Badge tone="warning" className="text-[10px] shrink-0">
                    {solo.sourceType === "solo_team"
                      ? "Solo Team"
                      : solo.sourceType === "single_member_custom_team"
                      ? "1-Member Team"
                      : "Unassigned Solo"}
                  </Badge>
                </div>
                <p className="text-[11px] text-gray-500 truncate mt-0.5">{solo.email}</p>
                {solo.currentTeamName && (
                  <p className="text-[10px] text-amber-800 font-mono mt-1 truncate">
                    Current record: {solo.currentTeamName}
                  </p>
                )}
                <div className="mt-2 flex flex-wrap items-center gap-1 text-[10px]">
                  {solo.preferredDomain && (
                    <span className="rounded bg-white px-1.5 py-0.5 font-medium border border-amber-200 text-amber-800">
                      {solo.preferredDomain}
                    </span>
                  )}
                  {solo.experienceLevel && (
                    <span className="rounded bg-white px-1.5 py-0.5 capitalize border border-gray-200 text-gray-600">
                      {solo.experienceLevel}
                    </span>
                  )}
                </div>
                {(solo.skills || []).length > 0 && (
                  <div className="mt-2 pt-2 border-t border-amber-200/60 flex flex-wrap gap-1">
                    {solo.skills.slice(0, 5).map((s: string, i: number) => (
                      <span key={i} className="rounded bg-white px-1.5 py-0.5 text-[9px] text-slate-700 border border-slate-200">
                        {s}
                      </span>
                    ))}
                  </div>
                )}
              </Card>
            ))}
          </div>
        </div>
      )}

      {/* Formed Teams Roster */}
      {filterMode !== "solo" && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-gray-700 font-mono">
              Team Rosters ({filteredTeams.length})
            </h3>
            {onGoToFinalisation && !isRosterFinalized && teams.length > 0 && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={onGoToFinalisation}
                className="text-xs font-bold border-2 border-[var(--hackhub-ink)]"
              >
                Go to Team Finalisation <ArrowRight className="h-3.5 w-3.5 ml-1" />
              </Button>
            )}
          </div>

          {filteredTeams.length === 0 ? (
            <EmptyState
              icon={<Users className="h-5 w-5" />}
              title="No matching teams found"
              description="Adjust your search filters or check solo unassigned participants."
            />
          ) : (
            <div className="grid gap-3.5 sm:grid-cols-2">
              {filteredTeams.map((t) => {
                const isFinalized = Boolean(t.isFinalized);
                const inviteCode = t.inviteCode || t.joinCode;

                return (
                  <Card key={t._id} className="p-4 flex flex-col justify-between">
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <p className="text-sm font-bold text-gray-900 truncate">{t.teamName}</p>
                            {(t.namingStatus === "pending" || t.isNamePending) && (
                              <Badge tone="warning" className="text-[9px] font-mono font-bold">Name Pending</Badge>
                            )}
                          </div>
                          <p className="text-[11px] text-gray-400">Team #{t.teamNumber || "—"}</p>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                          <Badge tone={t.formationMode === "ai" ? "primary" : "muted"} className="capitalize text-[10px]">
                            {t.formationMode === "ai" ? "AI-formed" : "Self-formed"}
                          </Badge>
                          {t.formationMode === "ai" && (
                            <Badge
                              tone={t.namingStatus === "pending" || t.isNamePending ? "warning" : "success"}
                              className="text-[10px] font-bold"
                            >
                              Naming: {t.namingStatus === "pending" || t.isNamePending ? "Pending" : "Completed"}
                            </Badge>
                          )}
                          <Badge tone={isFinalized ? "success" : "warning"} className="text-[10px]">
                            {isFinalized ? "Finalized" : "Forming"}
                          </Badge>
                        </div>
                      </div>

                      {inviteCode && (
                        <div className="mt-2.5 flex items-center gap-2 text-xs">
                          <span className="text-[11px] text-gray-400 font-mono">Invite Code:</span>
                          <code className="rounded bg-slate-100 px-2 py-0.5 font-mono font-bold text-slate-800 text-[11px]">
                            {inviteCode}
                          </code>
                          {t.inviteCodeStatus === "revoked" && (
                            <span className="text-[10px] text-red-600 font-bold">(Revoked)</span>
                          )}
                        </div>
                      )}

                      <div className="mt-3">
                        <p className="text-[11px] font-bold text-gray-600 font-mono uppercase tracking-wider mb-1.5">
                          Roster ({t.members.length} / {h.maxTeamSize || 4} members)
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {t.members.map((m: any) => {
                            const leaderId =
                              typeof t.leader === "object" && t.leader && "_id" in t.leader
                                ? (t.leader as any)._id
                                : typeof t.leader === "string"
                                ? t.leader
                                : null;
                            const isLeader = leaderId && m._id ? m._id.toString() === leaderId.toString() : false;
                            return (
                              <span
                                key={m._id}
                                className={cn(
                                  "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] border",
                                  isLeader
                                    ? "bg-amber-50 border-amber-300 text-amber-900 font-bold shadow-xs"
                                    : "bg-slate-50 border-slate-200 text-slate-700"
                                )}
                              >
                                {isLeader && <Crown className="h-3.5 w-3.5 text-amber-600 inline shrink-0" />}
                                <span>{m.name || m.email}</span>
                                {isLeader && (
                                  <span className="text-[9px] uppercase tracking-wider bg-amber-200 text-amber-900 px-1 py-0.2 rounded font-mono font-bold">
                                    Team Leader
                                  </span>
                                )}
                              </span>
                            );
                          })}
                        </div>
                      </div>
                    </div>

                    <div className="mt-4 pt-3 border-t border-gray-100 flex items-center gap-2">
                      {isFinalized && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => handleOpenEmergencyOverride(t)}
                          className="flex-1 text-[11px] font-semibold border-amber-300 bg-amber-50/70 hover:bg-amber-100 text-amber-900 gap-1 rounded-lg"
                          title="Emergency override to replace teammate with audit log"
                        >
                          <RefreshCw className="h-3 w-3" /> Emergency Replace
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        className="text-[11px] flex-1"
                        onClick={async () => {
                          try {
                            const result = await messageTeamMut.mutateAsync({ hackathonId, teamId: t._id });
                            navigate("/organizer/messages", { state: { conversationId: result.conversation._id } });
                          } catch (err) {
                            toast(err instanceof Error ? err.message : "Could not open conversation", "error");
                          }
                        }}
                      >
                        <MessageSquare className="h-3.5 w-3.5 mr-1" /> Message Team
                      </Button>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Move Member Between AI Proposals Dialog */}
      <Dialog
        open={moveModalOpen}
        onClose={() => setMoveModalOpen(false)}
        title={`Move ${movingParticipant?.member?.name || "Participant"} to Another Proposed Team`}
      >
        <div className="space-y-4 p-2 text-xs">
          <p className="text-gray-600">
            Select which candidate AI team to transfer <strong>{movingParticipant?.member?.name}</strong> to:
          </p>
          <div className="space-y-2 max-h-60 overflow-y-auto">
            {aiProposals.map((prop, pIdx) => {
              if (pIdx === movingParticipant?.sourceProposalIndex) return null;
              const isCurrentTarget = targetProposalIndex === pIdx;
              const targetMemberCount = (prop.members || []).length;
              const isFull = targetMemberCount >= (h.maxTeamSize || 4);

              return (
                <div
                  key={pIdx}
                  onClick={() => !isFull && setTargetProposalIndex(pIdx)}
                  className={cn(
                    "rounded-xl border p-3 cursor-pointer transition-all flex items-center justify-between",
                    isCurrentTarget
                      ? "border-indigo-600 bg-indigo-50/50"
                      : isFull
                      ? "border-gray-200 bg-gray-50 opacity-50 cursor-not-allowed"
                      : "border-gray-200 hover:border-gray-300"
                  )}
                >
                  <div>
                    <p className="font-bold text-gray-900">{prop.proposedTeamName}</p>
                    <p className="text-[11px] text-gray-500">
                      {targetMemberCount} / {h.maxTeamSize || 4} members · Match Score: {prop.matchScore || 85}%
                    </p>
                  </div>
                  <Badge tone={isFull ? "danger" : isCurrentTarget ? "primary" : "muted"} className="text-[10px]">
                    {isFull ? "Full" : isCurrentTarget ? "Selected" : "Select"}
                  </Badge>
                </div>
              );
            })}
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-gray-100">
            <Button size="sm" variant="outline" onClick={() => setMoveModalOpen(false)}>
              Cancel
            </Button>
            <Button size="sm" onClick={handleConfirmMoveMember} className="bg-indigo-600 text-white font-bold">
              Confirm Move
            </Button>
          </div>
        </div>
      </Dialog>

      {/* Emergency Override Dialog */}
      <Dialog
        open={overrideModalOpen}
        onClose={() => !replaceMemberMut.isPending && setOverrideModalOpen(false)}
        title="Emergency Team Replacement (Organizer Override)"
      >
        <div className="space-y-4 p-1 text-xs">
          <div className="rounded-xl border-2 border-amber-300 bg-amber-50 p-3.5 text-amber-950 space-y-1.5">
            <p className="font-bold text-sm flex items-center gap-1.5 text-amber-900">
              <ShieldAlert className="h-4 w-4 text-amber-600" /> Authorized Organizer Override
            </p>
            <p className="text-amber-800 leading-relaxed">
              This team is finalized. Post-finalization emergency modifications bypass the lock and record an explicit justification in the official <strong>HackHub AuditLog</strong>.
            </p>
          </div>

          <div>
            <Label className="text-[11px] font-bold uppercase text-gray-700">
              Team: {overrideTeam?.teamName}
            </Label>
          </div>

          <div>
            <Label className="text-[11px] font-bold uppercase text-gray-700">
              Select Departing Member <span className="text-red-500">*</span>
            </Label>
            <select
              value={overrideOldMemberId}
              onChange={(e) => setOverrideOldMemberId(e.target.value)}
              className="mt-1 w-full rounded-xl border border-gray-300 p-2 text-xs bg-white font-medium"
            >
              {(overrideTeam?.members || []).map((m: any) => (
                <option key={m._id} value={m._id}>
                  {m.name} ({m.email})
                </option>
              ))}
            </select>
          </div>

          <div>
            <Label className="text-[11px] font-bold uppercase text-gray-700">
              Replacement Student Email <span className="text-red-500">*</span>
            </Label>
            <Input
              value={overrideNewEmail}
              onChange={(e) => setOverrideNewEmail(e.target.value)}
              placeholder="e.g. replacement@college.edu"
              className="mt-1 text-xs"
            />
          </div>

          <div>
            <Label className="text-[11px] font-bold uppercase text-gray-700">
              Explicit Justification / Reason <span className="text-red-500">*</span>
            </Label>
            <Textarea
              value={overrideReason}
              onChange={(e) => setOverrideReason(e.target.value)}
              placeholder="e.g. Student medical withdrawal approved by hackathon organizer."
              className="mt-1 text-xs"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button
              variant="outline"
              size="sm"
              disabled={replaceMemberMut.isPending}
              onClick={() => setOverrideModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              loading={replaceMemberMut.isPending}
              onClick={handleConfirmEmergencyOverride}
              className="bg-amber-600 hover:bg-amber-700 text-white font-bold"
            >
              Execute Emergency Override
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}

// =============================================
// D. TEAM FINALISATION PANEL
// =============================================
export function TeamFinalisationPanel({
  hackathonId,
  hackathon: h,
  toast,
}: TeamPanelProps) {
  const { data: teamsData, isLoading: teamsLoading, refetch: refetchTeams } = useHackathonTeams(hackathonId);
  const { refetch: refetchFinalization } = useFinalizationStatus(hackathonId);

  const finalizeTeamMut = useFinalizeTeam(hackathonId);
  const unfinalizeTeamMut = useUnfinalizeTeam(hackathonId);
  const finalizeTeamsMut = useFinalizeTeams(hackathonId);
  const finalizeRosterMut = useFinalizeRoster(hackathonId);
  const reassignMemberMut = useReassignMember(hackathonId);
  const deleteEmptyTeamMut = useDeleteEmptyTeam(hackathonId);

  const [selectedTeamIds, setSelectedTeamIds] = useState<string[]>([]);
  const [expandedTeamIds, setExpandedTeamIds] = useState<Set<string>>(new Set());
  const [finalizeConfirmOpen, setFinalizeConfirmOpen] = useState(false);
  const [finalizeError, setFinalizeError] = useState<{
    message: string;
    invalidTeams?: Array<{ _id: string; teamName: string; teamNumber?: number; memberCount: number; reason: string }>;
  } | null>(null);

  // Reassignment state
  const [reassignSourceTeam, setReassignSourceTeam] = useState<any | null>(null);
  const [reassignParticipant, setReassignParticipant] = useState<any | null>(null);
  const [reassignDestTeamId, setReassignDestTeamId] = useState<string>("");
  const [reassignStep, setReassignStep] = useState<"select_destination" | "confirm_move" | null>(null);

  const teams = teamsData?.teams ?? [];
  const minTeamSize = h.minTeamSize || 2;
  const maxTeamSize = h.maxTeamSize || 4;

  const validTeams = teams.filter((t) => {
    const count = (t.members || []).length;
    return count >= minTeamSize && count <= maxTeamSize;
  });

  const invalidTeams = teams.filter((t) => {
    const count = (t.members || []).length;
    return count < minTeamSize || count > maxTeamSize;
  });

  const finalizedTeams = teams.filter((t) => t.isFinalized === true);
  const totalAssignedParticipants = teams.reduce((acc, t) => acc + (t.members || []).length, 0);

  const currentStage = h.lifecycleStage || "draft";
  const liveRegStatus = computeRegistrationStatus(h);
  const isRegOpenOrScheduled = liveRegStatus === "open" || liveRegStatus === "scheduled";
  const isBeforeTeamFinalisation =
    ["draft", "registration_open", "registration_closed"].includes(currentStage) || isRegOpenOrScheduled;
  const isTeamFinalisationActive = currentStage === "team_finalization" && !isRegOpenOrScheduled;

  const isRosterFinalized = Boolean(
    (teams.length > 0 && finalizedTeams.length === teams.length) ||
      ["hackathon_active", "problem_allocation", "evaluation", "results", "completed"].includes(currentStage)
  );
  const canModifyOrFinalize = isTeamFinalisationActive;

  const toggleSelectTeam = (id: string) => {
    setSelectedTeamIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const toggleExpandTeam = (teamId: string) => {
    setExpandedTeamIds((prev) => {
      const next = new Set(prev);
      if (next.has(teamId)) next.delete(teamId);
      else next.add(teamId);
      return next;
    });
  };

  const handleFinalizeTeam = async (teamId: string, teamName: string) => {
    try {
      const res = await finalizeTeamMut.mutateAsync(teamId);
      toast(res.message || `Team "${teamName}" finalized!`, "success");
      setSelectedTeamIds((prev) => prev.filter((id) => id !== teamId));
      refetchTeams();
      refetchFinalization();
    } catch (e: any) {
      toast(e?.response?.data?.message || (e instanceof Error ? e.message : "Failed to finalize team"), "error");
    }
  };

  const handleUnfinalizeTeam = async (teamId: string, teamName: string) => {
    try {
      const res = await unfinalizeTeamMut.mutateAsync(teamId);
      toast(res.message || `Team "${teamName}" reopened for membership updates.`, "success");
      refetchTeams();
      refetchFinalization();
    } catch (e: any) {
      toast(e?.response?.data?.message || (e instanceof Error ? e.message : "Failed to reopen team"), "error");
    }
  };

  const handleFinalizeSelected = async () => {
    if (selectedTeamIds.length === 0) return;
    try {
      const res = await finalizeTeamsMut.mutateAsync(selectedTeamIds);
      toast(res.message || `Finalized ${selectedTeamIds.length} team(s)!`, "success");
      setSelectedTeamIds([]);
      refetchTeams();
      refetchFinalization();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to finalize selected teams", "error");
    }
  };

  const handleConfirmFinalizeAll = async () => {
    setFinalizeError(null);
    try {
      const res = await finalizeRosterMut.mutateAsync();
      toast(res.message || "All teams finalized and membership locked!", "success");
      setFinalizeConfirmOpen(false);
      refetchTeams();
      refetchFinalization();
    } catch (e: any) {
      const respData = e?.response?.data;
      const msg = respData?.message || e?.message || "Failed to finalize roster";
      setFinalizeError({
        message: msg,
        invalidTeams: respData?.invalidTeams || [],
      });
      toast(msg, "error");
      setFinalizeConfirmOpen(false);
    }
  };

  const handleStartReassign = (team: any, participant: any) => {
    setReassignSourceTeam(team);
    setReassignParticipant(participant);
    const firstEligible = teams.find(
      (t) => t._id !== team._id && (t.members || []).length < maxTeamSize
    );
    setReassignDestTeamId(firstEligible ? firstEligible._id : "");
    setReassignStep("select_destination");
  };

  const handleConfirmMoveParticipant = async () => {
    if (!reassignSourceTeam || !reassignParticipant || !reassignDestTeamId) return;
    try {
      const destTeam = teams.find((t) => t._id === reassignDestTeamId);
      const res = await reassignMemberMut.mutateAsync({
        sourceTeamId: reassignSourceTeam._id,
        destinationTeamId: reassignDestTeamId,
        participantId: reassignParticipant._id,
        reason: "Organizer reassignment during pre-finalization review",
      });
      toast(res.message || `Participant moved to ${destTeam?.teamName || "destination team"} successfully!`, "success");
      setReassignStep(null);
      setReassignParticipant(null);
      setReassignSourceTeam(null);
      setReassignDestTeamId("");
      refetchTeams();
      refetchFinalization();
    } catch (e: any) {
      toast(e?.response?.data?.message || e?.message || "Failed to reassign participant", "error");
    }
  };

  if (teamsLoading) return <Spinner label="Validating team rosters..." />;

  return (
    <div className="space-y-6">
      {/* Status & Bulk Actions Banner */}
      {!isTeamFinalisationActive && (
        <div
          className={cn(
            "flex items-start gap-2.5 rounded-xl border-2 p-3.5 text-xs sm:text-sm",
            isBeforeTeamFinalisation
              ? "border-amber-300 bg-amber-50 text-amber-900"
              : "border-slate-300 bg-slate-50 text-slate-800"
          )}
        >
          <Lock className="h-4 w-4 shrink-0 mt-0.5" />
          <span>
            {isBeforeTeamFinalisation ? (
              isRegOpenOrScheduled || ["draft", "registration_open"].includes(currentStage) ? (
                <>
                  <strong>Team Finalisation is locked until Registration closes.</strong>{" "}
                  You can preview forming teams below, while Finalise, Reassign, and Remove actions remain disabled until the <strong>Team Formation &amp; Finalisation</strong> stage begins.
                </>
              ) : (
                <>
                  <strong>Team Finalisation stage has not started yet.</strong>{" "}
                  Advance the lifecycle from <strong>Registration Closed</strong> to <strong>Team Formation &amp; Finalisation</strong> to unlock finalisation actions.
                </>
              )
            ) : (
              <>
                <strong>Team Finalisation is completed and locked.</strong>{" "}
                Because the hackathon has moved to <strong>{currentStage.replace(/_/g, " ")}</strong>, team roster finalisation changes follow post-completion lock policy.
              </>
            )}
          </span>
        </div>
      )}

      <Card className="border-2 border-[var(--hackhub-ink)] bg-white shadow-[3px_3px_0_var(--hackhub-ink)] rounded-2xl p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-lg font-bold text-[#1F2937] font-[var(--font-display)]">
                Team Roster Validation &amp; Finalisation
              </h3>
              <Badge tone={!isTeamFinalisationActive ? "warning" : isRosterFinalized ? "success" : invalidTeams.length > 0 ? "warning" : "primary"}>
                {isBeforeTeamFinalisation
                  ? "Stage Locked"
                  : isRosterFinalized
                  ? "Locked"
                  : invalidTeams.length > 0
                  ? "Needs Attention"
                  : "Ready to Finalise"}
              </Badge>
            </div>
            <p className="text-xs text-[#64748B] mt-0.5">
              Validate min/max team sizes ({minTeamSize}–{maxTeamSize} members), resolve invalid teams, reassign members, and lock final rosters.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {selectedTeamIds.length > 0 && canModifyOrFinalize && !isRosterFinalized && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                loading={finalizeTeamsMut.isPending}
                onClick={handleFinalizeSelected}
                className="border-2 border-[var(--hackhub-ink)] text-xs font-bold"
              >
                Finalise Selected ({selectedTeamIds.length})
              </Button>
            )}

            {isRosterFinalized && !isBeforeTeamFinalisation ? (
              <div className="flex items-center gap-2 rounded-xl bg-emerald-50 border-2 border-emerald-300 px-3.5 py-1.5 text-xs text-emerald-800 font-bold">
                <Lock className="h-4 w-4 text-emerald-600" />
                <span>All Teams Finalised</span>
              </div>
            ) : (
              <Button
                type="button"
                size="sm"
                onClick={() => setFinalizeConfirmOpen(true)}
                disabled={!canModifyOrFinalize || finalizeRosterMut.isPending || teams.length === 0 || invalidTeams.length > 0}
                title={!canModifyOrFinalize ? "Finalisation controls unlock in Team Formation & Finalisation stage" : undefined}
                className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs gap-1.5 shadow-[2px_2px_0_var(--hackhub-ink)] border-2 border-[var(--hackhub-ink)] disabled:opacity-50"
              >
                <Lock className="h-3.5 w-3.5" /> Finalise All Teams
              </Button>
            )}
          </div>
        </div>

        {/* 4 Summary Metric Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-4 pt-4 border-t border-slate-100">
          <div className="rounded-xl border border-gray-200 bg-slate-50 p-3">
            <p className="text-[10px] font-bold uppercase tracking-wider text-gray-500 font-mono">Total Teams</p>
            <p className="text-xl font-bold text-gray-900 mt-0.5">{teams.length}</p>
          </div>
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3">
            <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 font-mono">Valid Size Teams</p>
            <p className="text-xl font-bold text-emerald-700 mt-0.5">{validTeams.length}</p>
          </div>
          <div
            className={cn(
              "rounded-xl border p-3",
              invalidTeams.length > 0 ? "border-amber-300 bg-amber-50/70" : "border-gray-200 bg-slate-50"
            )}
          >
            <p className={cn("text-[10px] font-bold uppercase tracking-wider font-mono", invalidTeams.length > 0 ? "text-amber-800" : "text-gray-500")}>
              Invalid Teams
            </p>
            <p className={cn("text-xl font-bold mt-0.5", invalidTeams.length > 0 ? "text-amber-700" : "text-gray-900")}>
              {invalidTeams.length}
            </p>
          </div>
          <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-3">
            <p className="text-[10px] font-bold uppercase tracking-wider text-blue-700 font-mono">Finalised Teams</p>
            <p className="text-xl font-bold text-blue-800 mt-0.5">
              {finalizedTeams.length} / {teams.length}
            </p>
          </div>
        </div>
      </Card>

      {finalizeError && (
        <div className="rounded-xl border-2 border-red-300 bg-red-50 p-3.5 text-xs text-red-950 space-y-1">
          <p className="font-bold text-sm flex items-center gap-1.5 text-red-900">
            <AlertTriangle className="h-4 w-4 text-red-600 shrink-0" /> {finalizeError.message}
          </p>
          {finalizeError.invalidTeams && finalizeError.invalidTeams.length > 0 && (
            <ul className="list-disc list-inside text-red-800 space-y-0.5 pl-1">
              {finalizeError.invalidTeams.map((it) => (
                <li key={it._id}>
                  <strong>{it.teamName || `Team #${it.teamNumber}`}</strong>: {it.reason}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {invalidTeams.length > 0 && (
        <div className="rounded-xl border-2 border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950 flex items-start gap-2.5">
          <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <p className="font-bold">
              {invalidTeams.length} {invalidTeams.length === 1 ? "team does" : "teams do"} not meet the team size requirement ({minTeamSize}–{maxTeamSize} members).
            </p>
            <p className="text-amber-800 mt-0.5">
              Expand an invalid team below to reassign participants or delete empty teams before bulk finalisation.
            </p>
          </div>
        </div>
      )}

      {/* Validation & Finalisation Table */}
      <Card className="border-2 border-[var(--hackhub-ink)] bg-white shadow-[3px_3px_0_var(--hackhub-ink)] rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-[11px] uppercase tracking-wider text-slate-600 font-mono border-b-2 border-[var(--hackhub-ink)]">
              <tr>
                <th className="py-3 px-3 w-10">
                  <input
                    type="checkbox"
                    checked={teams.length > 0 && selectedTeamIds.length === teams.filter((t) => !t.isFinalized).length && teams.some((t) => !t.isFinalized)}
                    onChange={() => {
                      const unfinalized = teams.filter((t) => !t.isFinalized).map((t) => t._id);
                      setSelectedTeamIds(selectedTeamIds.length === unfinalized.length ? [] : unfinalized);
                    }}
                    className="h-4 w-4 rounded border-gray-300"
                    aria-label="Select all unfinalised teams"
                  />
                </th>
                <th className="py-3 px-3">Team</th>
                <th className="py-3 px-3">Leader</th>
                <th className="py-3 px-3">Size</th>
                <th className="py-3 px-3">Eligibility / Validation</th>
                <th className="py-3 px-3">Status</th>
                <th className="py-3 px-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {teams.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-gray-500">
                    No teams formed yet for this hackathon.
                  </td>
                </tr>
              ) : (
                teams.map((t, idx) => {
                  const count = (t.members || []).length;
                  const isUnder = count < minTeamSize;
                  const isOver = count > maxTeamSize;
                  const isValid = !isUnder && !isOver;
                  const isExpanded = expandedTeamIds.has(t._id);
                  const isFinalized = Boolean(t.isFinalized);
                  const leaderDoc = typeof t.leader === "object" && t.leader ? t.leader : null;
                  const leaderName = leaderDoc?.name || t.members?.[0]?.name || "—";

                  return (
                    <Fragment key={t._id}>
                      <tr className={cn("hover:bg-slate-50/80 transition-colors", !isValid && "bg-amber-50/30")}>
                        <td className="py-3 px-3">
                          <input
                            type="checkbox"
                            disabled={!canModifyOrFinalize || isFinalized}
                            checked={selectedTeamIds.includes(t._id)}
                            onChange={() => toggleSelectTeam(t._id)}
                            className="h-4 w-4 rounded border-gray-300 disabled:opacity-50"
                          />
                        </td>
                        <td className="py-3 px-3">
                          <div className="font-bold text-gray-900">{t.teamName}</div>
                          <div className="text-[10px] text-gray-400 font-mono">Team #{t.teamNumber || idx + 1}</div>
                        </td>
                        <td className="py-3 px-3 text-gray-700">
                          <div className="flex items-center gap-1">
                            <Crown className="h-3 w-3 text-amber-500 shrink-0" />
                            <span>{leaderName}</span>
                          </div>
                        </td>
                        <td className="py-3 px-3 font-mono font-medium text-gray-700">
                          {count} / {maxTeamSize}
                        </td>
                        <td className="py-3 px-3">
                          {isValid ? (
                            <Badge tone="success" className="text-[10px] gap-1">
                              <Check className="h-3 w-3" /> Valid
                            </Badge>
                          ) : isUnder ? (
                            <Badge tone="warning" className="text-[10px] font-bold">
                              Under Minimum ({count}/{minTeamSize})
                            </Badge>
                          ) : (
                            <Badge tone="danger" className="text-[10px] font-bold">
                              Exceeds Maximum ({count}/{maxTeamSize})
                            </Badge>
                          )}
                        </td>
                        <td className="py-3 px-3">
                          <Badge tone={isFinalized ? "success" : "muted"} className="text-[10px]">
                            {isFinalized ? "Finalised & Locked" : "Pending"}
                          </Badge>
                        </td>
                        <td className="py-3 px-3 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            {count === 0 ? (
                              <Button
                                size="sm"
                                variant="danger"
                                className="text-[10px] h-7 px-2 font-bold gap-1 disabled:opacity-50"
                                disabled={!canModifyOrFinalize}
                                loading={deleteEmptyTeamMut.isPending}
                                onClick={async () => {
                                  try {
                                    await deleteEmptyTeamMut.mutateAsync(t._id);
                                    toast(`Empty team "${t.teamName}" removed.`, "success");
                                    refetchTeams();
                                    refetchFinalization();
                                  } catch (err: any) {
                                    toast(err?.response?.data?.message || err.message || "Failed to remove empty team", "error");
                                  }
                                }}
                              >
                                <Trash2 className="h-3 w-3" /> Remove Empty
                              </Button>
                            ) : (
                              <>
                                {!isFinalized ? (
                                  <Button
                                    size="sm"
                                    variant="success"
                                    disabled={!canModifyOrFinalize || !isValid}
                                    title={!canModifyOrFinalize ? "Finalisation unlocks in Team Formation & Finalisation stage" : undefined}
                                    loading={finalizeTeamMut.isPending}
                                    onClick={() => handleFinalizeTeam(t._id, t.teamName)}
                                    className="text-[10px] h-7 px-2 font-bold disabled:opacity-50"
                                  >
                                    <Check className="h-3 w-3 mr-1" /> Finalise
                                  </Button>
                                ) : (
                                  canModifyOrFinalize && (
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      loading={unfinalizeTeamMut.isPending}
                                      onClick={() => handleUnfinalizeTeam(t._id, t.teamName)}
                                      className="text-[10px] h-7 px-2 font-bold border-amber-300 text-amber-800 hover:bg-amber-50"
                                      title="Reopen team to allow membership changes"
                                    >
                                      Reopen
                                    </Button>
                                  )
                                )}
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="text-[10px] h-7 px-2 font-medium"
                                  onClick={() => toggleExpandTeam(t._id)}
                                >
                                  {isExpanded ? (
                                    <>
                                      <ChevronUp className="h-3 w-3 mr-1" /> Hide
                                    </>
                                  ) : (
                                    <>
                                      <ChevronDown className="h-3 w-3 mr-1" /> Members ({count})
                                    </>
                                  )}
                                </Button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>

                      {isExpanded && count > 0 && (
                        <tr className="bg-slate-50/70 border-y border-slate-200">
                          <td colSpan={7} className="p-3">
                            <div className="space-y-2">
                              <p className="text-[10px] font-bold uppercase tracking-wider text-gray-500 font-mono">
                                Members in {t.teamName}:
                              </p>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                {(t.members || []).map((m: any) => {
                                  const isLeader = leaderDoc?._id === m._id || t.leader === m._id;
                                  return (
                                    <div
                                      key={m._id}
                                      className="flex items-center justify-between p-2 rounded-lg bg-white border border-gray-200 shadow-xs"
                                    >
                                      <div className="min-w-0 pr-2">
                                        <div className="flex items-center gap-1.5">
                                          {isLeader && <Crown className="h-3 w-3 text-amber-500 shrink-0" />}
                                          <span className="font-bold text-gray-900 truncate">{m.name || "Member"}</span>
                                        </div>
                                        <span className="text-[10px] text-gray-400 block truncate">{m.email}</span>
                                      </div>
                                      {canModifyOrFinalize && !isFinalized && (
                                        <Button
                                          size="sm"
                                          variant="outline"
                                          className="text-[10px] h-6 px-2 text-indigo-700 border-indigo-200 hover:bg-indigo-50 font-bold shrink-0"
                                          onClick={() => handleStartReassign(t, m)}
                                        >
                                          <UserPlus2 className="h-3 w-3 mr-1" /> Reassign
                                        </Button>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Reassign Step 1 */}
      <Dialog
        open={reassignStep === "select_destination"}
        onClose={() => setReassignStep(null)}
        title="Reassign Participant to Team"
        description="Select an eligible destination team for this participant."
      >
        <div className="space-y-4 p-1 text-xs">
          <div className="rounded-xl border border-gray-200 bg-gray-50/80 p-3 space-y-1">
            <span className="text-[10px] font-bold uppercase font-mono text-gray-400">Selected Participant</span>
            <p className="text-sm font-bold text-gray-900">{reassignParticipant?.name}</p>
            <p className="text-[11px] text-gray-500">{reassignParticipant?.email}</p>
            <div className="pt-1 text-[11px] text-gray-600">
              Current Team: <strong className="text-gray-900">{reassignSourceTeam?.teamName}</strong>
            </div>
          </div>

          <div>
            <Label className="text-[11px] font-bold uppercase text-gray-700">Destination Team *</Label>
            <select
              value={reassignDestTeamId}
              onChange={(e) => setReassignDestTeamId(e.target.value)}
              className="mt-1 w-full rounded-xl border border-gray-300 p-2.5 text-xs bg-white font-medium"
            >
              <option value="" disabled>
                -- Select destination team --
              </option>
              {teams
                .filter((t) => t._id !== reassignSourceTeam?._id && !t.isFinalized)
                .map((dest) => {
                  const mCount = (dest.members || []).length;
                  const isFull = mCount >= maxTeamSize;
                  return (
                    <option key={dest._id} value={dest._id} disabled={isFull}>
                      {dest.teamName} — {mCount} / {maxTeamSize} members{isFull ? " (Full)" : ""}
                    </option>
                  );
                })}
            </select>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-gray-100">
            <Button variant="outline" size="sm" onClick={() => setReassignStep(null)}>
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={!reassignDestTeamId}
              onClick={() => setReassignStep("confirm_move")}
              className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold"
            >
              Next: Review Move
            </Button>
          </div>
        </div>
      </Dialog>

      {/* Reassign Step 2 */}
      <Dialog
        open={reassignStep === "confirm_move"}
        onClose={() => !reassignMemberMut.isPending && setReassignStep(null)}
        title="Confirm Participant Reassignment"
      >
        <div className="space-y-4 p-1 text-xs">
          <div className="flex items-center justify-between p-4 rounded-2xl bg-indigo-50 border-2 border-indigo-200">
            <div className="text-center flex-1 min-w-0">
              <span className="text-[10px] font-bold uppercase font-mono text-gray-400">Source Team</span>
              <p className="text-sm font-bold text-gray-900 truncate">{reassignSourceTeam?.teamName}</p>
            </div>
            <ArrowRight className="h-5 w-5 text-indigo-600 mx-3 shrink-0" />
            <div className="text-center flex-1 min-w-0">
              <span className="text-[10px] font-bold uppercase font-mono text-indigo-600">Destination</span>
              <p className="text-sm font-bold text-indigo-900 truncate">
                {teams.find((t) => t._id === reassignDestTeamId)?.teamName}
              </p>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-gray-100">
            <Button
              variant="outline"
              size="sm"
              disabled={reassignMemberMut.isPending}
              onClick={() => setReassignStep("select_destination")}
            >
              Back
            </Button>
            <Button
              size="sm"
              loading={reassignMemberMut.isPending}
              onClick={handleConfirmMoveParticipant}
              className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold"
            >
              Move Participant
            </Button>
          </div>
        </div>
      </Dialog>

      {/* Finalize All Confirmation Dialog */}
      <Dialog
        open={finalizeConfirmOpen}
        onClose={() => !finalizeRosterMut.isPending && setFinalizeConfirmOpen(false)}
        title="Confirm Finalisation"
        description="Lock team membership across the entire hackathon"
      >
        <div className="space-y-4 p-1 text-xs">
          <div className="rounded-xl border-2 border-amber-300 bg-amber-50 p-3.5 text-amber-950 space-y-1.5">
            <p className="font-bold text-sm flex items-center gap-1.5 text-amber-900">
              <Lock className="h-4 w-4 text-amber-700 shrink-0" /> Permanent Membership Lock
            </p>
            <p className="text-amber-800 leading-relaxed">
              You are about to finalise all <strong>{teams.length} teams</strong> ({totalAssignedParticipants} participants). Student workspaces will lock to read-only membership mode.
            </p>
          </div>

          <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 text-emerald-900 flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
            <span>
              All <strong>{teams.length} team(s)</strong> satisfy size requirements ({minTeamSize}–{maxTeamSize} members).
            </span>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-gray-100">
            <Button
              variant="outline"
              size="sm"
              disabled={finalizeRosterMut.isPending}
              onClick={() => setFinalizeConfirmOpen(false)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              loading={finalizeRosterMut.isPending}
              onClick={handleConfirmFinalizeAll}
              className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold gap-1.5 shadow-[2px_2px_0_var(--hackhub-ink)] border-2 border-[var(--hackhub-ink)]"
            >
              <Lock className="h-3.5 w-3.5" /> Confirm &amp; Finalise All Teams
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
