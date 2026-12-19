import { useState, useEffect } from "react";
import {
  ShieldCheck,
  ShieldAlert,
  GitBranch,
  ExternalLink,
  Edit2,
  Save,
  X,
  Clock,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  Plus,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { RoleBadge } from "@/components/common/RoleBadge";
import { initials } from "@/lib/utils";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/useToast";
import { authApi } from "@/api/auth";
import { RequestGithubChangeModal } from "@/components/student/RequestGithubChangeModal";
import {
  useMyGithubChangeRequests,
  useCancelGithubChangeRequest,
} from "@/hooks/useGithubChangeRequests";

export function SettingsPage() {
  const { user, refreshUser } = useAuth();
  const { toast } = useToast();

  const [isEditingProfile, setIsEditingProfile] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [changeModalOpen, setChangeModalOpen] = useState(false);

  // Form state
  const [name, setName] = useState(user?.name || "");
  const [skills, setSkills] = useState(user?.skills?.join(", ") || "");
  const [interests, setInterests] = useState(user?.interests?.join(", ") || "");
  const [preferredDomain, setPreferredDomain] = useState(user?.preferredDomain || "");
  const [experienceLevel, setExperienceLevel] = useState<"beginner" | "intermediate" | "advanced">(
    user?.experienceLevel || "beginner"
  );

  const { data: requestData, isLoading: requestsLoading, refetch: refetchRequests } =
    useMyGithubChangeRequests(user?.role === "student");
  const cancelMut = useCancelGithubChangeRequest();

  useEffect(() => {
    if (user) {
      setName(user.name);
      setSkills((user.skills || []).join(", "));
      setInterests((user.interests || []).join(", "));
      setPreferredDomain(user.preferredDomain || "");
      setExperienceLevel(user.experienceLevel || "beginner");
    }
  }, [user]);

  if (!user) return null;

  const handleSaveProfile = async () => {
    setIsSaving(true);
    try {
      await authApi.updateProfile({
        name: name.trim(),
        skills: skills
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        interests: interests
          .split(",")
          .map((i) => i.trim())
          .filter(Boolean),
        preferredDomain: preferredDomain.trim(),
        experienceLevel,
      });

      await refreshUser();
      toast("Profile updated successfully!", "success");
      setIsEditingProfile(false);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to update profile", "error");
    } finally {
      setIsSaving(false);
    }
  };

  const handleCancelRequest = async (id: string) => {
    try {
      await cancelMut.mutateAsync(id);
      toast("Change request cancelled.", "info");
      refetchRequests();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to cancel request", "error");
    }
  };

  const myRequests = requestData?.requests || [];
  const pendingRequest = myRequests.find((r) => r.status === "pending");

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-2xl sm:text-3xl font-extrabold text-[var(--hackhub-ink)] font-[var(--font-display)]">
          Account Settings
        </h1>
        <p className="mt-1 text-xs sm:text-sm text-[var(--hackhub-ink)]/60">
          Manage your personal details and verified GitHub identity.
        </p>
      </div>

      {/* 1. Account Profile Card */}
      <Card className="border-3 border-[var(--hackhub-ink)] shadow-[0_6px_0_var(--hackhub-ink)]">
        <CardHeader className="flex-row items-center justify-between gap-4 border-b border-[var(--hackhub-ink)]/15 pb-5">
          <div className="flex items-center gap-4">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl border-2 border-[var(--hackhub-ink)] bg-[var(--hackhub-orange)] text-lg font-bold text-white shadow-[2px_2px_0_var(--hackhub-ink)]">
              {initials(user.name)}
            </div>
            <div>
              <CardTitle className="font-extrabold text-xl font-[var(--font-display)] text-[var(--hackhub-ink)]">
                {user.name}
              </CardTitle>
              <CardDescription className="text-xs text-[var(--hackhub-ink)]/60 font-medium">
                {user.email}
              </CardDescription>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <RoleBadge role={user.role} />
            {!isEditingProfile && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setIsEditingProfile(true)}
                className="gap-1.5 text-xs font-bold"
              >
                <Edit2 className="h-3.5 w-3.5" /> Edit Profile
              </Button>
            )}
          </div>
        </CardHeader>

        <CardContent className="space-y-4 pt-5">
          {!isEditingProfile ? (
            <div className="space-y-4">
              {user.role === "student" && (
                <>
                  <div>
                    <p className="text-xs font-bold uppercase tracking-wider text-[var(--hackhub-ink)]/60">
                      Technical Skills
                    </p>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {user.skills?.length ? (
                        user.skills.map((s) => (
                          <Badge key={s} className="border border-[var(--hackhub-ink)]/20">
                            {s}
                          </Badge>
                        ))
                      ) : (
                        <span className="text-xs text-slate-400">None specified</span>
                      )}
                    </div>
                  </div>

                  <div>
                    <p className="text-xs font-bold uppercase tracking-wider text-[var(--hackhub-ink)]/60">
                      Interest Areas
                    </p>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {user.interests?.length ? (
                        user.interests.map((s) => (
                          <Badge key={s} tone="primary">
                            {s}
                          </Badge>
                        ))
                      ) : (
                        <span className="text-xs text-slate-400">None specified</span>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
                    <div className="rounded-xl border border-[var(--hackhub-ink)]/15 bg-slate-50 p-3">
                      <p className="text-[10px] uppercase font-bold text-slate-500">Preferred Domain</p>
                      <p className="mt-0.5 text-xs font-bold text-[var(--hackhub-ink)]">
                        {user.preferredDomain || "General"}
                      </p>
                    </div>
                    <div className="rounded-xl border border-[var(--hackhub-ink)]/15 bg-slate-50 p-3">
                      <p className="text-[10px] uppercase font-bold text-slate-500">Experience Level</p>
                      <p className="mt-0.5 text-xs font-bold capitalize text-[var(--hackhub-ink)]">
                        {user.experienceLevel}
                      </p>
                    </div>
                  </div>
                </>
              )}
            </div>
          ) : (
            /* Inline Profile Editing Form */
            <div className="space-y-4">
              <div>
                <Label htmlFor="name" className="text-xs font-bold uppercase tracking-wider">
                  Full Name
                </Label>
                <Input
                  id="name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="mt-1 text-xs font-medium"
                />
              </div>

              {user.role === "student" && (
                <>
                  <div>
                    <Label htmlFor="skills" className="text-xs font-bold uppercase tracking-wider">
                      Skills (comma-separated)
                    </Label>
                    <Input
                      id="skills"
                      placeholder="React, Python, Node.js, TensorFlow"
                      value={skills}
                      onChange={(e) => setSkills(e.target.value)}
                      className="mt-1 text-xs font-medium"
                    />
                  </div>

                  <div>
                    <Label htmlFor="interests" className="text-xs font-bold uppercase tracking-wider">
                      Interests (comma-separated)
                    </Label>
                    <Input
                      id="interests"
                      placeholder="AI/ML, Healthcare, Web3, CleanTech"
                      value={interests}
                      onChange={(e) => setInterests(e.target.value)}
                      className="mt-1 text-xs font-medium"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <Label htmlFor="domain" className="text-xs font-bold uppercase tracking-wider">
                        Preferred Domain
                      </Label>
                      <Input
                        id="domain"
                        placeholder="e.g. AI / Machine Learning"
                        value={preferredDomain}
                        onChange={(e) => setPreferredDomain(e.target.value)}
                        className="mt-1 text-xs font-medium"
                      />
                    </div>
                    <div>
                      <Label htmlFor="level" className="text-xs font-bold uppercase tracking-wider">
                        Experience Level
                      </Label>
                      <select
                        id="level"
                        value={experienceLevel}
                        onChange={(e) => setExperienceLevel(e.target.value as any)}
                        className="mt-1 w-full rounded-xl border-2 border-[var(--hackhub-ink)]/20 p-2 text-xs font-medium bg-white"
                      >
                        <option value="beginner">Beginner</option>
                        <option value="intermediate">Intermediate</option>
                        <option value="advanced">Advanced</option>
                      </select>
                    </div>
                  </div>
                </>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-[var(--hackhub-ink)]/10">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setIsEditingProfile(false)}
                  disabled={isSaving}
                  className="text-xs font-bold"
                >
                  <X className="h-3.5 w-3.5" /> Cancel
                </Button>
                <Button
                  size="sm"
                  onClick={handleSaveProfile}
                  disabled={isSaving}
                  loading={isSaving}
                  className="text-xs font-bold bg-[var(--hackhub-orange)] hover:bg-[#e05324] text-white"
                >
                  <Save className="h-3.5 w-3.5" /> Save Changes
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* 2. PROTECTED GITHUB ACCOUNT IDENTITY CARD */}
      <Card className="border-3 border-[var(--hackhub-ink)] shadow-[0_6px_0_var(--hackhub-ink)] overflow-hidden">
        <CardHeader className="bg-[var(--hackhub-cream)]/40 border-b border-[var(--hackhub-ink)] pb-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-black text-white shadow-[2px_2px_0_var(--hackhub-ink)]">
                <svg className="h-5 w-5 fill-current" viewBox="0 0 24 24">
                  <path fillRule="evenodd" clipRule="evenodd" d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z" />
                </svg>
              </div>
              <div>
                <CardTitle className="font-extrabold text-lg font-[var(--font-display)] text-[var(--hackhub-ink)]">
                  Verified GitHub Identity
                </CardTitle>
                <CardDescription className="text-xs text-[var(--hackhub-ink)]/70">
                  Protected identity used for fair evaluation and submissions.
                </CardDescription>
              </div>
            </div>

            {user.githubVerified ? (
              <Badge tone="success" className="gap-1 font-bold">
                <ShieldCheck className="h-3.5 w-3.5" /> Verified Account
              </Badge>
            ) : (
              <Badge tone="warning" className="gap-1 font-bold">
                <AlertCircle className="h-3.5 w-3.5" /> Unverified
              </Badge>
            )}
          </div>
        </CardHeader>

        <CardContent className="space-y-5 pt-5">
          {/* Identity Info Box */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-2xl border-2 border-[var(--hackhub-ink)]/15 bg-slate-50">
            <div className="flex items-center gap-3.5">
              {user.githubAvatarUrl ? (
                <img
                  src={user.githubAvatarUrl}
                  alt={user.githubUsername || "GitHub"}
                  className="h-12 w-12 rounded-full border-2 border-[var(--hackhub-ink)] object-cover shadow-[1px_1px_0_var(--hackhub-ink)]"
                />
              ) : (
                <div className="flex h-12 w-12 items-center justify-center rounded-full bg-slate-900 text-white font-bold text-sm">
                  {user.githubUsername ? user.githubUsername.slice(0, 2).toUpperCase() : "GH"}
                </div>
              )}
              <div>
                <div className="flex items-center gap-2">
                  <p className="font-bold text-sm text-[var(--hackhub-ink)] font-[var(--font-display)]">
                    {user.githubUsername ? `@${user.githubUsername}` : "No GitHub account linked"}
                  </p>
                  {user.githubVerified && (
                    <span className="text-[10px] font-bold text-emerald-800 bg-emerald-100 px-2 py-0.5 rounded-full border border-emerald-300">
                      Active
                    </span>
                  )}
                </div>
                {user.githubId && (
                  <p className="text-[11px] text-slate-500 font-mono mt-0.5">
                    Account ID: {user.githubId}
                  </p>
                )}
                {user.githubVerifiedAt && (
                  <p className="text-[10px] text-slate-400 mt-0.5">
                    Verified on {new Date(user.githubVerifiedAt).toLocaleDateString()}
                  </p>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2">
              {user.githubUsername && (
                <a
                  href={user.githubProfileUrl || `https://github.com/${user.githubUsername}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  <Button size="sm" variant="outline" className="gap-1.5 text-xs font-bold">
                    View GitHub <ExternalLink className="h-3.5 w-3.5" />
                  </Button>
                </a>
              )}

              <Button
                size="sm"
                onClick={() => setChangeModalOpen(true)}
                disabled={!!pendingRequest}
                className="gap-1.5 text-xs font-bold bg-[var(--hackhub-orange)] hover:bg-[#e05324] text-white"
              >
                <GitBranch className="h-3.5 w-3.5" /> Request Account Change
              </Button>
            </div>
          </div>

          {/* Pending Request Notice Banner */}
          {pendingRequest && (
            <div className="rounded-2xl border-2 border-amber-300 bg-amber-50 p-4 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-bold text-amber-900 flex items-center gap-1.5">
                  <Clock className="h-4 w-4 text-amber-600" />
                  Account Change Request Pending Organizer Review
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => handleCancelRequest(pendingRequest._id)}
                  loading={cancelMut.isPending}
                  className="text-[11px] font-bold h-7 bg-white"
                >
                  Cancel Request
                </Button>
              </div>
              <p className="text-amber-800 font-medium">
                Proposed account: <strong>@{pendingRequest.proposedGithub.username}</strong>
              </p>
              <p className="text-amber-800">
                Reason: &ldquo;{pendingRequest.reason}&rdquo;
              </p>
              <p className="text-[10px] text-amber-700">
                Submitted on {new Date(pendingRequest.createdAt).toLocaleString()}. Your existing account remains active until approved.
              </p>
            </div>
          )}

          {/* History of Previous Change Requests */}
          {myRequests.length > 0 && (
            <div className="space-y-3 pt-2">
              <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--hackhub-ink)]/70">
                Account Change Request History
              </h4>
              <div className="space-y-2">
                {myRequests.map((req) => (
                  <div
                    key={req._id}
                    className="p-3 rounded-xl border border-[var(--hackhub-ink)]/15 bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-[var(--hackhub-ink)]">
                          @{req.currentGithub.username || "none"} → @{req.proposedGithub.username}
                        </span>
                        <Badge
                          tone={
                            req.status === "approved"
                              ? "success"
                              : req.status === "rejected"
                              ? "danger"
                              : req.status === "pending"
                              ? "warning"
                              : "muted"
                          }
                          className="text-[10px] font-bold uppercase"
                        >
                          {req.status}
                        </Badge>
                      </div>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        Reason: {req.reason}
                      </p>
                      {req.decisionReason && (
                        <p className="text-[11px] font-semibold text-slate-700 mt-0.5">
                          Organizer Decision: {req.decisionReason}
                        </p>
                      )}
                    </div>
                    <span className="text-[10px] text-slate-400 shrink-0">
                      {new Date(req.createdAt).toLocaleDateString()}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Request Modal */}
      <RequestGithubChangeModal
        open={changeModalOpen}
        onClose={() => {
          setChangeModalOpen(false);
          refetchRequests();
        }}
        currentUser={user}
      />
    </div>
  );
}
