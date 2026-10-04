import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  Users,
  Crown,
  User,
  Mail,
  GraduationCap,
  Sparkles,
  Key,
  MessageSquare,
  Activity,
  ArrowRight,
  ShieldAlert,
} from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { StatusBadge } from "@/components/common/StatusBadge";
import { initials } from "@/lib/utils";
import { useOpenThread } from "@/hooks/useConversations";
import { useToast } from "@/hooks/useToast";
import type { StudentWorkspaceData } from "@/api/studentWorkspace";
import type { WorkspaceSection } from "./WorkspaceSidebar";

interface TeamSectionProps {
  data: StudentWorkspaceData;
  onNavigateSection: (section: WorkspaceSection) => void;
}

export function TeamSection({ data, onNavigateSection }: TeamSectionProps) {
  const { team, problem, submission, hackathon, activityStream } = data;
  const navigate = useNavigate();
  const { toast } = useToast();
  const { myOrganizerTeam: messageOrgMut } = useOpenThread();
  const [copiedCode, setCopiedCode] = useState(false);

  const handleCopyCode = () => {
    if (team?.joinCode) {
      navigator.clipboard.writeText(team.joinCode);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
      toast("Team join code copied to clipboard", "success");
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

  // Combine leader and members for total list
  const allMembers = [
    ...(team.leader ? [{ ...team.leader, isLeader: true }] : []),
    ...(team.members || []).map((m) => ({ ...m, isLeader: false })),
  ];

  return (
    <div className="space-y-6">
      {/* 1. Team Summary Header */}
      <div className="rounded-2xl border-3 border-[var(--hackhub-ink)] bg-[var(--hackhub-cream)] p-6 shadow-[4px_4px_0_var(--hackhub-ink)]">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={team.status} />
              <Badge tone="muted">Team #{team.teamNumber || "1"}</Badge>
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
            {team.joinCode && (
              <button
                onClick={handleCopyCode}
                className="flex items-center gap-1.5 rounded-xl border-2 border-[var(--hackhub-ink)] bg-white px-3 py-1.5 text-xs font-bold text-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)] hover:bg-[var(--hackhub-cream)] transition-all"
                title="Click to copy team join code"
              >
                <Key className="h-3.5 w-3.5 text-[var(--hackhub-orange)]" />
                <span>Join Code: {team.joinCode}</span>
                {copiedCode && <span className="text-[10px] text-emerald-600 font-bold ml-1">Copied!</span>}
              </button>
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

      {/* 2. Team Members Grid */}
      <div>
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h3 className="text-lg font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
              Team Roster ({allMembers.length} Members)
            </h3>
            <p className="text-xs text-[--color-muted]">
              Collaborators registered under {team.teamName}
            </p>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {allMembers.map((member) => (
            <Card key={member._id} className="p-5 relative overflow-hidden flex flex-col justify-between">
              {member.isLeader && (
                <div className="absolute top-3 right-3 flex items-center gap-1 rounded-full bg-amber-100 border border-amber-300 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                  <Crown className="h-3 w-3 text-amber-600" />
                  <span>Team Leader</span>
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
                    member.skills?.map((sk, i) => (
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
            </Card>
          ))}
        </div>
      </div>

      {/* 3. Team Collaboration & Real Activity Stream */}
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
