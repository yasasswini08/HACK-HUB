import { useState, useEffect } from "react";
import {
  Settings,
  FileText,
  UserPlus,
  Calendar,
  ShieldCheck,
  Upload,
  Check,
  Plus,
  Trash2,
  Lock,
  Unlock,
  Clock,
  MapPin,
  Globe,
  IndianRupee,
  Users,
  ArrowRight,
  AlertTriangle,
  History,
  Layers,
  Trophy,
  Play,
  Edit3,
  CheckCircle2,
  Flag,
} from "lucide-react";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/Textarea";
import { Label } from "@/components/ui/Label";
import { Select } from "@/components/ui/Select";
import { Badge } from "@/components/ui/Badge";
import { Dialog } from "@/components/ui/Dialog";
import { StatusBadge } from "@/components/common/StatusBadge";
import { HackathonScheduleCard } from "./HackathonScheduleCard";
import { StageScheduleEditorModal } from "@/components/lifecycle/StageScheduleEditorModal";
import { ScheduleConfirmationModal } from "@/components/lifecycle/ScheduleConfirmationModal";
import type { UnifiedStage } from "@/components/lifecycle/LifecycleCommandCenter";
import {
  useUpdateHackathon,
  useUpdateRegistrationStatus,
  useTransitionLifecycle,
  useLifecycleHistory,
} from "@/hooks/useHackathons";
import {
  useReviewRounds,
  useLifecycleTimeline,
  useUpdateRoundSchedule,
  useUpdateRoundSubmissionStatus,
  useUnlockNextRound,
} from "@/hooks/useReviewRounds";
import type { TimelineRoundNode } from "@/api/reviewRounds";
import { formatDate, cn, computeRegistrationStatus, resolveHackathonTimezone } from "@/lib/utils";
import type {
  Hackathon,
  LifecycleStage,
  ReviewRound,
  AllocationStrategy,
  ProblemEvaluationStrategy,
} from "@/types";
import type { OrganizerWorkspaceSection } from "./OrganizerWorkspaceSidebar";

export type ConfigurationSubTab =
  | "basic"
  | "registration"
  | "schedule"
  | "rules"
  | "submission";

interface HackathonConfigurationSectionProps {
  hackathon: Hackathon;
  initialTab?: string;
  toast: (msg: string, tone?: "success" | "error" | "info") => void;
  onNavigate?: (section: OrganizerWorkspaceSection, tab?: string) => void;
}

const PRE_ROUND_TRANSITIONS: Partial<Record<LifecycleStage, LifecycleStage[]>> = {
  draft: ["registration_open"],
  registration_open: ["registration_closed"],
  registration_closed: ["team_finalization"],
  team_finalization: ["hackathon_active", "registration_closed"],
  hackathon_active: ["problem_allocation", "team_finalization"],
  problem_allocation: ["evaluation", "hackathon_active"],
};

const PRE_ROUND_STAGE_ORDER: LifecycleStage[] = [
  "draft",
  "registration_open",
  "registration_closed",
  "team_finalization",
  "hackathon_active",
  "problem_allocation",
];

const PRE_ROUND_LABELS: Record<string, string> = {
  draft: "Hackathon Created",
  hackathon_created: "Hackathon Created",
  registration_open: "Registration Open",
  registration_closed: "Registration Closed",
  team_finalization: "Team Formation & Finalisation",
  hackathon_active: "Hackathon Start",
  problem_allocation: "Problem Allocation",
};

const CONFIG_TABS: Array<{ id: ConfigurationSubTab; label: string; icon: typeof FileText }> = [
  { id: "basic", label: "A. Basic Details", icon: FileText },
  { id: "registration", label: "B. Registration Settings", icon: UserPlus },
  { id: "schedule", label: "C. Schedule & Lifecycle", icon: Calendar },
  { id: "rules", label: "D. Rules & Eligibility", icon: ShieldCheck },
  { id: "submission", label: "E. Submission Settings", icon: Upload },
];

export function HackathonConfigurationSection({
  hackathon: h,
  initialTab,
  toast,
  onNavigate,
}: HackathonConfigurationSectionProps) {
  const validTab = CONFIG_TABS.some((t) => t.id === initialTab)
    ? (initialTab as ConfigurationSubTab)
    : "basic";
  const [activeTab, setActiveTab] = useState<ConfigurationSubTab>(validTab);

  useEffect(() => {
    if (initialTab && CONFIG_TABS.some((t) => t.id === initialTab)) {
      setActiveTab(initialTab as ConfigurationSubTab);
    }
  }, [initialTab]);

  const { data: cfgTimelineData } = useLifecycleTimeline(h._id);
  const cfgTimeline = cfgTimelineData?.timeline;

  return (
    <div className="space-y-6">
      {/* Section Header */}
      <div className="rounded-2xl border-2 border-[var(--hackhub-ink)] bg-white p-5 sm:p-6 shadow-[4px_4px_0_var(--hackhub-ink)]">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl border-2 border-[var(--hackhub-ink)] bg-[#E0F2FE] text-[#0284C7] shadow-[2px_2px_0_var(--hackhub-ink)] shrink-0">
              <Settings className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-xl sm:text-2xl font-bold text-[#1F2937] font-[var(--font-display)]">
                Hackathon Configuration
              </h2>
              <p className="text-xs sm:text-sm text-[#64748B]">
                Centralised settings for hackathon identity, registration, schedule & lifecycle, rules, and submissions.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <StatusBadge status={h.status} />
            <Badge tone="primary">
              {cfgTimeline?.currentStageName || PRE_ROUND_LABELS[h.lifecycleStage] || h.lifecycleStage.replace(/_/g, " ")}
            </Badge>
          </div>
        </div>

        {/* Subsection Tabs */}
        <div className="mt-5 pt-4 border-t border-slate-100 flex flex-wrap gap-2">
          {CONFIG_TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition-all border-2",
                  isActive
                    ? "bg-[#FF6534] text-white border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)]"
                    : "bg-slate-50 text-[#1F2937]/75 border-slate-200 hover:bg-[#F0F9FF] hover:border-[var(--hackhub-ink)]/40"
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {activeTab === "basic" && <BasicDetailsConfig hackathon={h} toast={toast} />}
      {activeTab === "registration" && (
        <RegistrationSettingsConfig
          hackathon={h}
          toast={toast}
          onGoToSchedule={() => setActiveTab("schedule")}
          onNavigate={onNavigate}
        />
      )}
      {activeTab === "schedule" && (
        <ScheduleLifecycleConfig hackathon={h} toast={toast} onNavigate={onNavigate} />
      )}
      {activeTab === "rules" && <RulesEligibilityConfig hackathon={h} toast={toast} />}
      {activeTab === "submission" && (
        <SubmissionSettingsConfig hackathon={h} toast={toast} onNavigate={onNavigate} />
      )}
    </div>
  );
}

// =============================================
// A. BASIC DETAILS
// =============================================
function BasicDetailsConfig({
  hackathon: h,
  toast,
}: {
  hackathon: Hackathon;
  toast: (msg: string, tone?: "success" | "error" | "info") => void;
}) {
  const updateMut = useUpdateHackathon(h._id);

  const [title, setTitle] = useState(h.title || "");
  const [description, setDescription] = useState(h.description || "");
  const [themeFocus, setThemeFocus] = useState(h.problemStatement || "");
  const [deliveryMode, setDeliveryMode] = useState<"online" | "offline" | "hybrid">(
    h.deliveryMode || "online"
  );
  const [venue, setVenue] = useState(h.venue || "");
  const [venueName, setVenueName] = useState(h.physicalEventDetails?.venueName || "");
  const [address, setAddress] = useState(h.physicalEventDetails?.address || "");
  const [city, setCity] = useState(h.physicalEventDetails?.city || "");
  const [instructions, setInstructions] = useState(h.physicalEventDetails?.instructions || "");

  useEffect(() => {
    setTitle(h.title || "");
    setDescription(h.description || "");
    setThemeFocus(h.problemStatement || "");
    setDeliveryMode(h.deliveryMode || "online");
    setVenue(h.venue || "");
    setVenueName(h.physicalEventDetails?.venueName || "");
    setAddress(h.physicalEventDetails?.address || "");
    setCity(h.physicalEventDetails?.city || "");
    setInstructions(h.physicalEventDetails?.instructions || "");
  }, [h]);

  const organizerObj = typeof h.organizer === "object" && h.organizer ? h.organizer : null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      return toast("Hackathon name is required.", "error");
    }
    if (deliveryMode === "offline" && !venue.trim() && !venueName.trim()) {
      return toast("Please specify a venue for an offline hackathon.", "error");
    }
    try {
      await updateMut.mutateAsync({
        title: title.trim(),
        description: description.trim(),
        problemStatement: themeFocus.trim(),
        deliveryMode,
        venue: venue.trim() || venueName.trim(),
        physicalEventDetails: {
          venueName: (venueName || venue).trim(),
          address: address.trim(),
          city: city.trim(),
          instructions: instructions.trim(),
        },
        reason: "Basic details updated by organizer",
      });
      toast("Hackathon basic details saved successfully.", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to save basic details", "error");
    }
  };

  return (
    <form onSubmit={handleSave} className="space-y-6">
      <Card className="border-2 border-[var(--hackhub-ink)] bg-white shadow-[3px_3px_0_var(--hackhub-ink)] rounded-2xl">
        <CardHeader className="border-b border-slate-100 pb-3">
          <CardTitle className="text-base font-bold text-[#1F2937]">Basic Details</CardTitle>
          <CardDescription className="text-xs text-[#64748B]">
            Configure hackathon name, overview description, theme, delivery mode, and venue details.
          </CardDescription>
        </CardHeader>
        <CardContent className="pt-4 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="cfg-title" className="text-xs font-bold">
                Hackathon Name <span className="text-rose-500">*</span>
              </Label>
              <Input
                id="cfg-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. National AI Innovation Hackathon"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="cfg-theme" className="text-xs font-bold">
                Theme / Track Focus (Optional)
              </Label>
              <Input
                id="cfg-theme"
                value={themeFocus}
                onChange={(e) => setThemeFocus(e.target.value)}
                placeholder="e.g. Agentic AI for Social Impact"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="cfg-desc" className="text-xs font-bold">
              Description
            </Label>
            <Textarea
              id="cfg-desc"
              rows={4}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Describe the hackathon goals, audience, and format..."
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="cfg-mode" className="text-xs font-bold flex items-center gap-1.5">
                <Globe className="h-3.5 w-3.5 text-[#0284C7]" /> Delivery Mode
              </Label>
              <Select
                id="cfg-mode"
                value={deliveryMode}
                onChange={(e) => setDeliveryMode(e.target.value as "online" | "offline" | "hybrid")}
              >
                <option value="online">Online (Virtual)</option>
                <option value="offline">Offline (In-Person)</option>
                <option value="hybrid">Hybrid (Per-round Online / Offline)</option>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-bold">Hackathon Type & Rounds</Label>
              <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-[#1F2937] flex items-center justify-between">
                <span className="capitalize font-semibold">
                  {(h.hackathonType || "full_stack").replace(/_/g, " ")}
                </span>
                <Badge tone="primary">{h.numberOfRounds} round(s)</Badge>
              </div>
            </div>
          </div>

          {(deliveryMode === "offline" || deliveryMode === "hybrid" || venue || venueName) && (
            <div className="rounded-xl border border-[#BAE6FD] bg-[#F0F9FF]/60 p-4 space-y-3">
              <div className="flex items-center gap-2 text-xs font-bold text-[#1F2937]">
                <MapPin className="h-4 w-4 text-[#0284C7]" />
                <span>Venue & Physical Event Details</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label className="text-[11px] font-bold">Venue / Campus Name</Label>
                  <Input
                    value={venue}
                    onChange={(e) => {
                      setVenue(e.target.value);
                      if (!venueName) setVenueName(e.target.value);
                    }}
                    placeholder="e.g. Innovation Auditorium"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-[11px] font-bold">City</Label>
                  <Input
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    placeholder="e.g. Bengaluru"
                  />
                </div>
                <div className="space-y-1 sm:col-span-2">
                  <Label className="text-[11px] font-bold">Address</Label>
                  <Input
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="Street address or campus block"
                  />
                </div>
                <div className="space-y-1 sm:col-span-2">
                  <Label className="text-[11px] font-bold">Check-in / Venue Instructions</Label>
                  <Textarea
                    rows={2}
                    value={instructions}
                    onChange={(e) => setInstructions(e.target.value)}
                    placeholder="Reporting time, ID requirements, Wi-Fi / seating notes..."
                  />
                </div>
              </div>
            </div>
          )}

          {/* Organiser Details */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Organiser Account
              </p>
              <p className="font-bold text-[#1F2937] mt-0.5">
                {organizerObj?.name || "Hackathon Organizer"}
              </p>
              {organizerObj?.email && (
                <p className="text-[#64748B]">{organizerObj.email}</p>
              )}
            </div>
            <Badge tone="muted">Owner Verified</Badge>
          </div>

          <div className="flex justify-end pt-2">
            <Button
              type="submit"
              loading={updateMut.isPending}
              className="bg-[#0284C7] hover:bg-[#075985] text-white font-bold border-2 border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)]"
            >
              <Check className="h-4 w-4 mr-1" /> Save Basic Details
            </Button>
          </div>
        </CardContent>
      </Card>
    </form>
  );
}

// =============================================
// B. REGISTRATION SETTINGS
// =============================================
function RegistrationSettingsConfig({
  hackathon: h,
  toast,
  onGoToSchedule,
  onNavigate,
}: {
  hackathon: Hackathon;
  toast: (msg: string, tone?: "success" | "error" | "info") => void;
  onGoToSchedule: () => void;
  onNavigate?: (section: OrganizerWorkspaceSection, tab?: string) => void;
}) {
  const updateMut = useUpdateHackathon(h._id);
  const regPortalMut = useUpdateRegistrationStatus(h._id);
  const effectiveTz = resolveHackathonTimezone((h as any)?.timezone);
  const liveRegStatus = computeRegistrationStatus(h);

  const [maxRegistrations, setMaxRegistrations] = useState<number>(h.maxRegistrations || 100);
  const [minTeamSize, setMinTeamSize] = useState<number>(h.minTeamSize || 2);
  const [maxTeamSize, setMaxTeamSize] = useState<number>(h.maxTeamSize || 4);
  const [allowExistingTeam, setAllowExistingTeam] = useState<boolean>(
    (h.teamFormationModes || ["existing_team", "individual_ai"]).includes("existing_team")
  );
  const [allowIndividualAI, setAllowIndividualAI] = useState<boolean>(
    (h.teamFormationModes || ["existing_team", "individual_ai"]).includes("individual_ai")
  );
  const [registrationFee, setRegistrationFee] = useState<number>(h.registrationFee || 0);
  const [upiId, setUpiId] = useState(h.paymentConfig?.upiId || "");
  const [qrCodeUrl, setQrCodeUrl] = useState(h.paymentConfig?.qrCodeUrl || "");
  const [accountDetails, setAccountDetails] = useState(h.paymentConfig?.accountDetails || "");
  const [paymentInstructions, setPaymentInstructions] = useState(h.paymentConfig?.instructions || "");

  useEffect(() => {
    setMaxRegistrations(h.maxRegistrations || 100);
    setMinTeamSize(h.minTeamSize || 2);
    setMaxTeamSize(h.maxTeamSize || 4);
    const modes = h.teamFormationModes || ["existing_team", "individual_ai"];
    setAllowExistingTeam(modes.includes("existing_team"));
    setAllowIndividualAI(modes.includes("individual_ai"));
    setRegistrationFee(h.registrationFee || 0);
    setUpiId(h.paymentConfig?.upiId || "");
    setQrCodeUrl(h.paymentConfig?.qrCodeUrl || "");
    setAccountDetails(h.paymentConfig?.accountDetails || "");
    setPaymentInstructions(h.paymentConfig?.instructions || "");
  }, [h]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (maxRegistrations < 1) {
      return toast("Maximum registrations must be at least 1.", "error");
    }
    if (minTeamSize < 1 || maxTeamSize < minTeamSize) {
      return toast("Maximum team size must be greater than or equal to minimum team size.", "error");
    }
    if (!allowExistingTeam && !allowIndividualAI) {
      return toast("Enable at least one team formation mode.", "error");
    }
    if (registrationFee < 0) {
      return toast("Registration fee cannot be negative.", "error");
    }

    const teamFormationModes: ("existing_team" | "individual_ai")[] = [
      ...(allowExistingTeam ? (["existing_team"] as const) : []),
      ...(allowIndividualAI ? (["individual_ai"] as const) : []),
    ];

    try {
      await updateMut.mutateAsync({
        maxRegistrations: Number(maxRegistrations),
        minTeamSize: Number(minTeamSize),
        maxTeamSize: Number(maxTeamSize),
        teamFormationModes,
        registrationFee: Number(registrationFee),
        paymentConfig: {
          upiId: upiId.trim(),
          qrCodeUrl: qrCodeUrl.trim(),
          accountDetails: accountDetails.trim(),
          instructions: paymentInstructions.trim(),
        },
        reason: "Registration settings updated by organizer",
      });
      toast("Registration settings saved successfully.", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to save registration settings", "error");
    }
  };

  return (
    <div className="space-y-6">
      {/* Registration Portal Override & Window Summary */}
      <Card className="border-2 border-[var(--hackhub-ink)] bg-white shadow-[3px_3px_0_var(--hackhub-ink)] rounded-2xl">
        <CardHeader className="border-b border-slate-100 pb-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <CardTitle className="text-base font-bold text-[#1F2937] flex items-center gap-2">
              Registration Window & Portal Override
              <StatusBadge status={liveRegStatus} />
            </CardTitle>
            <CardDescription className="text-xs text-[#64748B]">
              Portal opens and closes automatically based on schedule. Use early-close override if needed.
            </CardDescription>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={onGoToSchedule}
            className="text-xs font-bold border-2 border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)] shrink-0"
          >
            <Calendar className="h-3.5 w-3.5 mr-1 text-[#0284C7]" /> Edit Window Dates
          </Button>
        </CardHeader>
        <CardContent className="pt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 flex-1">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <p className="text-[10px] font-bold uppercase text-slate-500">Opens At</p>
              <p className="font-mono font-semibold text-[#1F2937] mt-0.5">
                {h.registrationStartAt ? formatDate(h.registrationStartAt, true, effectiveTz) : "Immediately"}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <p className="text-[10px] font-bold uppercase text-slate-500">Closes At</p>
              <p className="font-mono font-semibold text-[#1F2937] mt-0.5">
                {formatDate(h.registrationDeadline, true, effectiveTz)}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button
              type="button"
              size="sm"
              variant="outline"
              loading={regPortalMut.isPending}
              disabled={h.registrationOverride !== "closed_early"}
              onClick={async () => {
                try {
                  await regPortalMut.mutateAsync("open");
                  toast("Early-close override cleared.", "success");
                } catch (e) {
                  toast(e instanceof Error ? e.message : "Failed to reopen registration", "error");
                }
              }}
            >
              <Unlock className="h-3.5 w-3.5 mr-1" /> Reopen
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              loading={regPortalMut.isPending}
              disabled={liveRegStatus !== "open"}
              onClick={async () => {
                try {
                  await regPortalMut.mutateAsync("closed");
                  toast("Registration closed early.", "success");
                } catch (e) {
                  toast(e instanceof Error ? e.message : "Failed to close registration", "error");
                }
              }}
            >
              <Lock className="h-3.5 w-3.5 mr-1" /> Close Early
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Registration Limits, Team Size, Formation & Fee Config */}
      <form onSubmit={handleSave}>
        <Card className="border-2 border-[var(--hackhub-ink)] bg-white shadow-[3px_3px_0_var(--hackhub-ink)] rounded-2xl">
          <CardHeader className="border-b border-slate-100 pb-3">
            <CardTitle className="text-base font-bold text-[#1F2937]">
              Limits, Team Size & Fee Settings
            </CardTitle>
            <CardDescription className="text-xs text-[#64748B]">
              Configure registration capacity, team size limits, allowed registration paths, and payment details.
            </CardDescription>
          </CardHeader>
          <CardContent className="pt-4 space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="space-y-1.5">
                <Label className="text-xs font-bold">Max Registrations</Label>
                <Input
                  type="number"
                  min={1}
                  value={maxRegistrations}
                  onChange={(e) => setMaxRegistrations(Math.max(1, Number(e.target.value) || 1))}
                />
                <p className="text-[11px] text-[#64748B]">
                  Current registered: <strong>{h.registrationCount}</strong>
                </p>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-bold">Min Team Size</Label>
                <Input
                  type="number"
                  min={1}
                  max={10}
                  value={minTeamSize}
                  onChange={(e) => setMinTeamSize(Math.max(1, Number(e.target.value) || 1))}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-bold">Max Team Size</Label>
                <Input
                  type="number"
                  min={1}
                  max={10}
                  value={maxTeamSize}
                  onChange={(e) => setMaxTeamSize(Math.max(1, Number(e.target.value) || 1))}
                />
              </div>
            </div>

            {/* Registration Form / Team Formation Modes */}
            <div className="space-y-2">
              <Label className="text-xs font-bold">Allowed Registration & Team Formation Paths</Label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="flex items-start gap-2.5 rounded-xl border border-slate-200 p-3 cursor-pointer hover:bg-[#F0F9FF]/50">
                  <input
                    type="checkbox"
                    checked={allowExistingTeam}
                    onChange={(e) => setAllowExistingTeam(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300"
                  />
                  <div className="text-xs">
                    <p className="font-bold text-[#1F2937]">Existing / Self-Formed Teams</p>
                    <p className="text-[11px] text-[#64748B]">
                      Participants create teams or join teammates via invite codes during registration.
                    </p>
                  </div>
                </label>
                <label className="flex items-start gap-2.5 rounded-xl border border-slate-200 p-3 cursor-pointer hover:bg-[#F0F9FF]/50">
                  <input
                    type="checkbox"
                    checked={allowIndividualAI}
                    onChange={(e) => setAllowIndividualAI(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300"
                  />
                  <div className="text-xs">
                    <p className="font-bold text-[#1F2937]">Individual + AI Team Matching</p>
                    <p className="text-[11px] text-[#64748B]">
                      Solo participants submit skills & domain interests for AI-assisted team matching.
                    </p>
                  </div>
                </label>
              </div>
            </div>

            {/* Fee & Payment Config */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-bold text-[#1F2937]">
                  <IndianRupee className="h-4 w-4 text-[#0284C7]" />
                  <span>Registration Fee & Approval Settings</span>
                </div>
                <Badge tone={registrationFee > 0 ? "warning" : "success"}>
                  {registrationFee > 0
                    ? "Manual / Gateway Payment Verification Required"
                    : "Free Registration (Auto-Confirmed)"}
                </Badge>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label className="text-xs font-bold">Registration Fee (₹, 0 = Free)</Label>
                  <Input
                    type="number"
                    min={0}
                    value={registrationFee}
                    onChange={(e) => setRegistrationFee(Math.max(0, Number(e.target.value) || 0))}
                  />
                </div>
                {registrationFee > 0 && (
                  <div className="space-y-1.5">
                    <Label className="text-xs font-bold">UPI ID</Label>
                    <Input
                      value={upiId}
                      onChange={(e) => setUpiId(e.target.value)}
                      placeholder="e.g. hackhub@upi"
                    />
                  </div>
                )}
              </div>

              {registrationFee > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <Label className="text-xs font-bold">Payment QR Code URL</Label>
                    <Input
                      value={qrCodeUrl}
                      onChange={(e) => setQrCodeUrl(e.target.value)}
                      placeholder="https://..."
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs font-bold">Bank / Account Details</Label>
                    <Input
                      value={accountDetails}
                      onChange={(e) => setAccountDetails(e.target.value)}
                      placeholder="Optional bank details"
                    />
                  </div>
                  <div className="space-y-1.5 sm:col-span-2">
                    <Label className="text-xs font-bold">Payment Instructions</Label>
                    <Textarea
                      rows={2}
                      value={paymentInstructions}
                      onChange={(e) => setPaymentInstructions(e.target.value)}
                      placeholder="Instructions displayed to students during checkout..."
                    />
                  </div>
                </div>
              )}

              {onNavigate && (
                <div className="pt-2 border-t border-slate-200 flex items-center justify-between text-xs">
                  <span className="text-[#64748B]">
                    Looking to review submitted registrations or verify payments?
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => onNavigate("participants-teams", "registrations")}
                    className="text-xs font-bold text-[#0284C7]"
                  >
                    Go to Participants & Teams <ArrowRight className="h-3.5 w-3.5 ml-1" />
                  </Button>
                </div>
              )}
            </div>

            <div className="flex justify-end pt-1">
              <Button
                type="submit"
                loading={updateMut.isPending}
                className="bg-[#0284C7] hover:bg-[#075985] text-white font-bold border-2 border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)]"
              >
                <Check className="h-4 w-4 mr-1" /> Save Registration Settings
              </Button>
            </div>
          </CardContent>
        </Card>
      </form>
    </div>
  );
}

// =============================================
// C. SCHEDULE & LIFECYCLE (Dynamic Multi-Round)
// =============================================
function ScheduleLifecycleConfig({
  hackathon: h,
  toast,
  onNavigate,
}: {
  hackathon: Hackathon;
  toast: (msg: string, tone?: "success" | "error" | "info") => void;
  onNavigate?: (section: OrganizerWorkspaceSection, tab?: string) => void;
}) {
  const transitionMut = useTransitionLifecycle(h._id);
  const updateHackathonMut = useUpdateHackathon(h._id);
  const updateRoundScheduleMut = useUpdateRoundSchedule(h._id);
  const updateSubStatusMut = useUpdateRoundSubmissionStatus(h._id);
  const unlockNextMut = useUnlockNextRound(h._id);
  const { data: historyData } = useLifecycleHistory(h._id);
  const { data: timelineData, isLoading: timelineLoading } = useLifecycleTimeline(h._id);
  const { data: roundsData } = useReviewRounds(h._id);
  const historyEvents = historyData?.events ?? [];
  const timeline = timelineData?.timeline;
  const rawRounds: ReviewRound[] = roundsData?.reviewRounds ?? [];

  const [confirmTarget, setConfirmTarget] = useState<LifecycleStage | null>(null);
  const [backwardReason, setBackwardReason] = useState("");
  const [earlyModalOpen, setEarlyModalOpen] = useState(false);
  const [editingStage, setEditingStage] = useState<UnifiedStage | null>(null);

  const currentStage: LifecycleStage = h.lifecycleStage || "draft";
  const inPreRoundPhase = PRE_ROUND_STAGE_ORDER.includes(currentStage);
  const allowedPre = inPreRoundPhase ? PRE_ROUND_TRANSITIONS[currentStage] || [] : [];
  const currentPreIdx = PRE_ROUND_STAGE_ORDER.indexOf(currentStage);
  const firstRoundTitle =
    timeline?.rounds?.[0]?.title
      ? `Round 1 — ${timeline.rounds[0].title}`
      : rawRounds[0]?.title
        ? `Round 1 — ${rawRounds[0].title}`
        : "Round 1";

  const forwardTransitions = allowedPre.filter(
    (s) => s === "evaluation" || PRE_ROUND_STAGE_ORDER.indexOf(s) > currentPreIdx
  );
  const backwardTransitions = allowedPre.filter(
    (s) => PRE_ROUND_STAGE_ORDER.includes(s) && PRE_ROUND_STAGE_ORDER.indexOf(s) < currentPreIdx
  );

  const handleTransition = async (
    target: LifecycleStage,
    reason?: string,
    allowEarlyStart?: boolean
  ) => {
    try {
      await transitionMut.mutateAsync({
        targetStage: target,
        reason: reason || undefined,
        allowEarlyStart,
      });
      toast(
        target === "evaluation"
          ? `Lifecycle started ${firstRoundTitle}`
          : `Lifecycle moved to "${PRE_ROUND_LABELS[target] || target.replace(/_/g, " ")}"`,
        "success"
      );
      setConfirmTarget(null);
      setBackwardReason("");
      setEarlyModalOpen(false);
    } catch (err: any) {
      if (
        err?.code === "EARLY_ACTIVATION_CONFIRMATION_REQUIRED" ||
        err?.message?.includes("confirmation is required")
      ) {
        setConfirmTarget(null);
        setEarlyModalOpen(true);
      } else {
        toast(err instanceof Error ? err.message : "Lifecycle transition failed", "error");
      }
    }
  };

  const openRoundScheduleEditor = (rNode: TimelineRoundNode) => {
    const rawRound = rawRounds.find((rr) => String(rr._id) === String(rNode._id));
    if (!rawRound) {
      toast("Round details are still loading. Please try again in a moment.", "info");
      return;
    }
    setEditingStage({
      id: `round_${rNode.roundNumber}`,
      stageNumber: 6 + rNode.roundNumber,
      name: `Round ${rNode.roundNumber} — ${rNode.title}`,
      cardTitle: `Round ${rNode.roundNumber} — ${rNode.title}`,
      description: rNode.description || rNode.statusExplanation || "",
      longDescription: rNode.statusExplanation || rNode.description || "",
      icon: Layers,
      startDate: rNode.startAt || rawRound.startAt || null,
      endDate: rNode.endAt || rawRound.endAt || rawRound.deadline || null,
      dateDisplay: "",
      durationDisplay: "",
      status:
        rNode.lifecycleState === "completed"
          ? "completed"
          : ["open", "closed", "evaluating", "qualification_pending", "results_published"].includes(
                rNode.lifecycleState
              )
            ? "current"
            : "upcoming",
      statusBadgeText: rNode.lifecycleState.replace(/_/g, " "),
      rawRound,
      submissionType: rNode.submissionType,
      evaluatorType: rNode.evaluatorType,
      roundMode: rNode.roundMode,
    });
  };

  const formatStamp = (val?: string | null, tz = "Asia/Kolkata") => {
    if (!val) return null;
    const d = new Date(val);
    if (isNaN(d.getTime())) return null;
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: tz,
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    }).format(d);
  };

  const wf = timeline?.workflowSummary;
  const totalWorkflowStages =
    wf?.totalStages ?? timeline?.totalStagesCount ?? 6 + (timeline?.rounds?.length || 0) * 4 + 1;
  const completedWorkflowStages = wf?.completedStages ?? timeline?.completedStagesCount ?? 0;

  return (
    <div className="space-y-6">
      {/* 1. Pre-Round Schedule Settings */}
      <HackathonScheduleCard hackathon={h} toast={toast} />

      {/* 2. Authoritative Dynamic Multi-Round Lifecycle & Round Schedule Management */}
      <Card className="border-2 border-[var(--hackhub-ink)] bg-white shadow-[3px_3px_0_var(--hackhub-ink)] rounded-2xl">
        <CardHeader className="border-b border-slate-100 pb-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <CardTitle className="text-base font-bold text-[#1F2937] flex items-center gap-2">
              <Layers className="h-4 w-4 text-[#0284C7]" />
              Dynamic Multi-Round Lifecycle &amp; Schedule Manager
            </CardTitle>
            <CardDescription className="text-xs text-[#64748B]">
              Synced live with Overview: 6 pre-round stages, 4 workflow stages per configured round (including independent Results Publication), and Hackathon Completion.
            </CardDescription>
          </div>
          {inPreRoundPhase && (
            <div className="flex flex-wrap items-center gap-2">
              {forwardTransitions.map((target) => (
                <Button
                  key={target}
                  type="button"
                  size="sm"
                  loading={transitionMut.isPending}
                  onClick={() => {
                    if (
                      target === "hackathon_active" &&
                      h.hackathonStart &&
                      Date.now() < new Date(h.hackathonStart).getTime()
                    ) {
                      setEarlyModalOpen(true);
                    } else {
                      setConfirmTarget(target);
                    }
                  }}
                  className="bg-[#FF6534] hover:bg-[#E55729] text-white font-bold text-xs border-2 border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)]"
                >
                  {target === "evaluation"
                    ? `Start ${firstRoundTitle}`
                    : `Advance to ${PRE_ROUND_LABELS[target] || target.replace(/_/g, " ")}`}
                  <ArrowRight className="h-3.5 w-3.5 ml-1" />
                </Button>
              ))}
              {backwardTransitions.map((target) => (
                <Button
                  key={target}
                  type="button"
                  size="sm"
                  variant="outline"
                  loading={transitionMut.isPending}
                  onClick={() => setConfirmTarget(target)}
                  className="text-xs font-bold border-2 border-[var(--hackhub-ink)]"
                >
                  Revert to {PRE_ROUND_LABELS[target] || target.replace(/_/g, " ")}
                </Button>
              ))}
            </div>
          )}
        </CardHeader>

        <CardContent className="pt-5 space-y-6">
          {timelineLoading || !timeline ? (
            <div className="space-y-3 py-2">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-20 rounded-xl bg-slate-100 animate-pulse border border-slate-200" />
              ))}
            </div>
          ) : (
            <>
              {/* Overall Workflow Completion Summary */}
              <div className="rounded-xl border border-[#BAE6FD] bg-[#F0F9FF]/70 p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold">
                  <span className="text-[#1F2937]">
                    Overall Lifecycle Progress: {completedWorkflowStages} of {totalWorkflowStages} workflow stages completed ({timeline.completedRoundsCount}/{timeline.totalRounds} rounds completed)
                  </span>
                  <span className="font-mono text-[#FF6534] font-extrabold">{timeline.progressPct}%</span>
                </div>
                <div className="h-2.5 w-full rounded-full bg-white border border-[var(--hackhub-ink)]/30 overflow-hidden">
                  <div
                    className="h-full bg-[#FF6534] rounded-full transition-all duration-500"
                    style={{ width: `${timeline.progressPct}%` }}
                  />
                </div>
                <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#64748B]">
                  <span>Completed: <strong className="text-emerald-700">{wf?.completedStages ?? 0}</strong></span>
                  <span>•</span>
                  <span>Active: <strong className="text-[#C2410C]">{wf?.activeStages ?? 0}</strong></span>
                  <span>•</span>
                  <span>Upcoming: <strong className="text-[#1F2937]">{wf?.upcomingStages ?? 0}</strong></span>
                  <span>•</span>
                  <span>Blocked: <strong className="text-slate-600">{wf?.blockedStages ?? 0}</strong></span>
                  <span>•</span>
                  <span>Current: <strong className="text-[#0284C7]">{timeline.currentStageName}</strong></span>
                </div>
              </div>

              {/* A. Six Canonical Pre-Round Stages */}
              <div className="space-y-3">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Pre-Round Lifecycle ({timeline.completedPreStagesCount ?? 0}/{timeline.preStages.length} Completed)
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {timeline.preStages.map((st, idx) => {
                    const isComp = st.status === "completed";
                    const isAct = st.status === "active";
                    return (
                      <div
                        key={st.key}
                        className={cn(
                          "rounded-xl border-2 p-3.5 flex flex-col justify-between gap-2",
                          isComp
                            ? "border-emerald-300 bg-emerald-50/50"
                            : isAct
                            ? "border-[#FF6534] bg-[#FFF5F2]"
                            : "border-slate-200 bg-slate-50/70"
                        )}
                      >
                        <div className="space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[10px] font-mono font-bold text-slate-500">
                              STAGE {idx + 1}
                            </span>
                            <span
                              className={cn(
                                "px-2 py-0.5 rounded-full text-[10px] font-bold",
                                isComp
                                  ? "bg-emerald-600 text-white"
                                  : isAct
                                  ? "bg-[#FF6534] text-white"
                                  : "bg-slate-200 text-slate-600"
                              )}
                            >
                              {st.stateLabel || st.status}
                            </span>
                          </div>
                          <p className="text-sm font-bold text-[#1F2937]">{st.label}</p>
                          <p className="text-[11px] text-[#64748B]">{st.description}</p>
                        </div>
                        {(st.startAt || st.endAt || st.timestamp) && (
                          <p className="text-[10px] font-mono text-slate-600 pt-1 border-t border-slate-200/70">
                            {st.startAt
                              ? `${formatStamp(st.startAt, timeline.timezone)}${
                                  st.endAt && st.endAt !== st.startAt ? ` → ${formatStamp(st.endAt, timeline.timezone)}` : ""
                                }`
                              : formatStamp(st.endAt || st.timestamp, timeline.timezone)}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* B. Dynamic Configured Rounds & Per-Round Schedule Management */}
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Configured Rounds ({timeline.totalRounds} Round{timeline.totalRounds === 1 ? "" : "s"} · 4 Workflow Stages Each)
                  </h3>
                </div>

                {timeline.rounds.map((r) => {
                  const isCompleted = r.lifecycleState === "completed";
                  const isBlocked = r.lifecycleState === "blocked";
                  const isActive = ["open", "closed", "evaluating", "qualification_pending", "results_published"].includes(
                    r.lifecycleState
                  );
                  const roundTz = r.timezone || timeline.timezone || "Asia/Kolkata";
                  const pubStatus = r.resultsPublicationStatus || "not_ready";
                  const pubBadgeTone =
                    pubStatus === "completed" || pubStatus === "published"
                      ? "bg-emerald-100 text-emerald-800 border-emerald-300"
                      : pubStatus === "awaiting_approval"
                      ? "bg-amber-100 text-amber-900 border-amber-300"
                      : pubStatus === "preparing"
                      ? "bg-sky-100 text-sky-800 border-sky-300"
                      : "bg-slate-100 text-slate-600 border-slate-300";

                  const allowed = r.availableActions || [];

                  return (
                    <div
                      key={r._id || r.roundNumber}
                      className={cn(
                        "rounded-2xl border-2 p-4 sm:p-5 space-y-4",
                        isCompleted
                          ? "border-emerald-600 bg-[#F4FBF7]"
                          : isActive
                          ? "border-[#FF6534] bg-[#FFFAF6]"
                          : isBlocked
                          ? "border-slate-300 bg-slate-50/80"
                          : "border-[var(--hackhub-ink)] bg-white"
                      )}
                    >
                      {/* Round Header & Edit Schedule */}
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200/80">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[11px] font-mono font-bold uppercase text-[#0284C7]">
                              ROUND {r.roundNumber}
                            </span>
                            {r.evaluationMethod && (
                              <Badge tone="primary" className="text-[10px]">
                                {r.evaluationMethod}
                              </Badge>
                            )}
                            <Badge tone="muted" className="text-[10px] capitalize">
                              {r.roundMode || "online"}
                            </Badge>
                            <Badge
                              tone={isCompleted ? "success" : isBlocked ? "muted" : isActive ? "warning" : "muted"}
                              className="text-[10px] capitalize"
                            >
                              {r.lifecycleState.replace(/_/g, " ")}
                            </Badge>
                          </div>
                          <h4 className="text-base font-bold text-[#1F2937]">{r.title}</h4>
                          <p className="text-xs text-[#64748B]">{r.statusExplanation}</p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => openRoundScheduleEditor(r)}
                            className="border-2 border-[var(--hackhub-ink)] bg-white text-xs font-bold shadow-[2px_2px_0_var(--hackhub-ink)]"
                          >
                            <Edit3 className="h-3.5 w-3.5 mr-1 text-[#0284C7]" />
                            Edit Schedule
                          </Button>
                        </div>
                      </div>

                      {/* 4 Distinct Workflow Stages */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                        {r.subStages.map((sub, sIdx) => {
                          const sDone = sub.status === "completed";
                          const sAct = sub.status === "active";
                          const sBlk = sub.status === "blocked";
                          return (
                            <div
                              key={sub.key}
                              className={cn(
                                "rounded-xl border p-3 text-xs space-y-1",
                                sDone
                                  ? "border-emerald-300 bg-white"
                                  : sAct
                                  ? "border-[#FF6534] bg-white shadow-xs"
                                  : sBlk
                                  ? "border-slate-300 bg-slate-100/70"
                                  : "border-slate-200 bg-white/70"
                              )}
                            >
                              <div className="flex items-center justify-between gap-1">
                                <span className="text-[10px] font-mono font-bold text-slate-400">
                                  STEP {sIdx + 1}/4
                                </span>
                                <span
                                  className={cn(
                                    "px-2 py-0.5 rounded-full text-[10px] font-bold border",
                                    sub.key.endsWith("results_publication")
                                      ? pubBadgeTone
                                      : sDone
                                      ? "bg-emerald-50 text-emerald-700 border-emerald-300"
                                      : sAct
                                      ? "bg-[#FFF5F2] text-[#C2410C] border-[#FF6534]"
                                      : sBlk
                                      ? "bg-slate-200 text-slate-600 border-slate-300"
                                      : "bg-slate-100 text-slate-500 border-slate-200"
                                  )}
                                >
                                  {sub.stateLabel || sub.status}
                                </span>
                              </div>
                              <p className="font-bold text-[#1F2937]">{sub.label}</p>
                              {sub.publishedAt && (
                                <p className="text-[10px] font-mono text-emerald-700">
                                  Published: {formatStamp(sub.publishedAt, roundTz)}
                                </p>
                              )}
                            </div>
                          );
                        })}
                      </div>

                      {/* Persisted Schedule Windows */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-[11px] rounded-xl border border-slate-200 bg-white/90 p-3">
                        <div>
                          <span className="text-[10px] font-bold uppercase text-slate-400 block">
                            Submission Opens
                          </span>
                          <span className="font-mono font-semibold text-[#1F2937]">
                            {formatStamp(r.startAt, roundTz) || "Not scheduled"}
                          </span>
                        </div>
                        <div>
                          <span className="text-[10px] font-bold uppercase text-slate-400 block">
                            Submission Deadline
                          </span>
                          <span className="font-mono font-semibold text-[#1F2937]">
                            {formatStamp(r.endAt, roundTz) || "Not scheduled"}
                          </span>
                        </div>
                        <div>
                          <span className="text-[10px] font-bold uppercase text-slate-400 block">
                            Evaluation Schedule
                          </span>
                          <span className="font-mono font-semibold text-[#1F2937]">
                            {r.evaluationStartAt || r.evaluationEndAt
                              ? `${formatStamp(r.evaluationStartAt, roundTz) || "After close"}${
                                  r.evaluationEndAt ? ` → ${formatStamp(r.evaluationEndAt, roundTz)}` : ""
                                }`
                              : "After submissions close"}
                          </span>
                        </div>
                        <div>
                          <span className="text-[10px] font-bold uppercase text-slate-400 block">
                            Results Publication
                          </span>
                          <span className="font-mono font-semibold text-[#1F2937]">
                            {r.resultsPublishedAt
                              ? `Published: ${formatStamp(r.resultsPublishedAt, roundTz)}`
                              : formatStamp(r.resultsAnnouncementAt, roundTz) || "Organizer Approval Required"}
                          </span>
                        </div>
                      </div>

                      {/* Round Action Controls */}
                      {allowed.length > 0 && (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          {allowed.includes("open_submissions") && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              loading={updateSubStatusMut.isPending}
                              onClick={async () => {
                                try {
                                  await updateSubStatusMut.mutateAsync({ roundId: r._id, status: "open" });
                                  toast(`Opened submissions for Round ${r.roundNumber}`, "success");
                                } catch (err) {
                                  toast(err instanceof Error ? err.message : "Failed to open submissions", "error");
                                }
                              }}
                              className="h-7 px-3 text-xs font-bold bg-white"
                            >
                              <Unlock className="h-3 w-3 mr-1 text-emerald-600" />
                              Open Submissions
                            </Button>
                          )}
                          {allowed.includes("close_submissions") && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              loading={updateSubStatusMut.isPending}
                              onClick={async () => {
                                try {
                                  await updateSubStatusMut.mutateAsync({ roundId: r._id, status: "closed" });
                                  toast(`Closed submissions for Round ${r.roundNumber}`, "info");
                                } catch (err) {
                                  toast(err instanceof Error ? err.message : "Failed to close submissions", "error");
                                }
                              }}
                              className="h-7 px-3 text-xs font-bold bg-white border-amber-300 text-amber-800"
                            >
                              <Lock className="h-3 w-3 mr-1" />
                              Close Submissions
                            </Button>
                          )}
                          {allowed.includes("start_ai_evaluation") && onNavigate && (
                            <Button
                              type="button"
                              size="sm"
                              onClick={() => onNavigate("evaluation", "eval-center")}
                              className="h-7 px-3 text-xs font-bold bg-[#FF6534] hover:bg-[#e55729] text-white"
                            >
                              <Play className="h-3 w-3 mr-1" />
                              Manage AI Evaluation
                            </Button>
                          )}
                          {(allowed.includes("manage_qualification") || allowed.includes("publish_results")) &&
                            onNavigate && (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => onNavigate("results-finalists", r.isFinalRound ? "results" : "qualification")}
                                className="h-7 px-3 text-xs font-bold bg-white border-[#0284C7] text-[#0284C7]"
                              >
                                <Trophy className="h-3 w-3 mr-1" />
                                {r.resultsPublicationStatus === "awaiting_approval" || allowed.includes("publish_results")
                                  ? r.isFinalRound
                                    ? "Approve & Publish Final Results"
                                    : "Review & Publish Results"
                                  : "Qualification Preview"}
                              </Button>
                            )}
                          {allowed.includes("unlock_next_round") && (
                            <Button
                              type="button"
                              size="sm"
                              loading={unlockNextMut.isPending}
                              onClick={async () => {
                                try {
                                  const res = await unlockNextMut.mutateAsync({ roundId: r._id });
                                  toast(res.message || `Round ${r.roundNumber + 1} unlocked!`, "success");
                                } catch (err) {
                                  toast(err instanceof Error ? err.message : "Cannot unlock next round yet", "error");
                                }
                              }}
                              className="h-7 px-3 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white"
                            >
                              <Unlock className="h-3 w-3 mr-1" />
                              Unlock Round {r.roundNumber + 1}
                            </Button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* C. Final Hackathon Completion Stage */}
              {timeline.postStages.map((ps) => {
                const isHackDone = ps.status === "completed";
                return (
                  <div
                    key={ps.key}
                    className={cn(
                      "rounded-2xl border-2 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3",
                      isHackDone
                        ? "border-emerald-600 bg-emerald-50/70"
                        : "border-slate-300 bg-slate-50"
                    )}
                  >
                    <div className="flex items-start gap-3">
                      <div
                        className={cn(
                          "h-10 w-10 rounded-xl border-2 flex items-center justify-center shrink-0",
                          isHackDone
                            ? "border-emerald-700 bg-emerald-600 text-white"
                            : "border-slate-400 bg-white text-slate-500"
                        )}
                      >
                        {isHackDone ? <CheckCircle2 className="h-5 w-5" /> : <Flag className="h-5 w-5" />}
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <h4 className="text-sm font-bold text-[#1F2937]">{ps.label}</h4>
                          <Badge tone={isHackDone ? "success" : "muted"} className="text-[10px]">
                            {ps.stateLabel || ps.status}
                          </Badge>
                        </div>
                        <p className="text-xs text-[#64748B] mt-0.5">{ps.description}</p>
                      </div>
                    </div>
                    {ps.timestamp && (
                      <span className="text-xs font-mono text-emerald-800 shrink-0">
                        {formatStamp(ps.timestamp, timeline.timezone)}
                      </span>
                    )}
                  </div>
                );
              })}
            </>
          )}
        </CardContent>
      </Card>

      {/* 3. Lifecycle Audit Trail */}
      <Card className="border-2 border-[var(--hackhub-ink)] bg-white shadow-[3px_3px_0_var(--hackhub-ink)] rounded-2xl">
        <CardHeader className="border-b border-slate-100 pb-3">
          <CardTitle className="text-base font-bold text-[#1F2937] flex items-center gap-2">
            <History className="h-4 w-4 text-[#0284C7]" />
            Lifecycle &amp; Schedule Audit Trail ({historyEvents.length})
          </CardTitle>
          <CardDescription className="text-xs text-[#64748B]">
            Permanent audit log of all stage transitions, round schedule updates, and result publications.
          </CardDescription>
        </CardHeader>
        <CardContent className="pt-4">
          {historyEvents.length === 0 ? (
            <p className="text-xs text-[#64748B] py-4 text-center">
              No lifecycle transitions or schedule updates recorded yet.
            </p>
          ) : (
            <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
              {historyEvents.map((evt) => (
                <div key={evt._id} className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs">
                  <div>
                    <p className="font-bold text-[#1F2937] capitalize">
                      {evt.previousStage && evt.previousStage !== evt.newStage
                        ? `${evt.previousStage.replace(/_/g, " ")} → ${evt.newStage?.replace(/_/g, " ")}`
                        : evt.eventType === "schedule_updated" || evt.eventType === "deadline_extended"
                        ? `Schedule Updated (${evt.deadlineField || evt.newStage?.replace(/_/g, " ") || "Stage"})`
                        : evt.eventType.replace(/_/g, " ")}
                    </p>
                    {evt.reason && <p className="text-[11px] text-[#64748B]">{evt.reason}</p>}
                  </div>
                  <span className="text-[11px] font-mono text-slate-400 shrink-0 flex items-center gap-1">
                    <Clock className="h-3 w-3" /> {formatDate(evt.createdAt, true, resolveHackathonTimezone((h as any)?.timezone))}
                  </span>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Round & Stage Schedule Editor Modal */}
      <StageScheduleEditorModal
        isOpen={Boolean(editingStage)}
        onClose={() => setEditingStage(null)}
        stage={editingStage}
        hackathon={h}
        rounds={rawRounds}
        onSaveRoundSchedule={async (roundId, data) => {
          await updateRoundScheduleMut.mutateAsync({ roundId, data });
        }}
        onSaveHackathonSchedule={async (dates) => {
          await updateHackathonMut.mutateAsync(dates);
        }}
        toast={toast}
      />

      {/* Confirm Pre-Round Transition Dialog */}
      <Dialog
        open={!!confirmTarget}
        onClose={() => setConfirmTarget(null)}
        title="Confirm Lifecycle Transition"
        description={`Move from "${PRE_ROUND_LABELS[currentStage] || currentStage.replace(/_/g, " ")}" to "${
          confirmTarget === "evaluation"
            ? firstRoundTitle
            : confirmTarget
            ? PRE_ROUND_LABELS[confirmTarget] || confirmTarget.replace(/_/g, " ")
            : ""
        }"?`}
      >
        <div className="space-y-4 text-xs">
          {confirmTarget && PRE_ROUND_STAGE_ORDER.includes(confirmTarget) && PRE_ROUND_STAGE_ORDER.indexOf(confirmTarget) < currentPreIdx && (
            <div className="space-y-1.5">
              <Label className="text-xs font-bold">Reason for reverting stage</Label>
              <Input
                value={backwardReason}
                onChange={(e) => setBackwardReason(e.target.value)}
                placeholder="Optional explanation for audit log..."
              />
            </div>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setConfirmTarget(null)}>
              Cancel
            </Button>
            <Button
              loading={transitionMut.isPending}
              onClick={() => confirmTarget && handleTransition(confirmTarget, backwardReason)}
            >
              Confirm Transition
            </Button>
          </div>
        </div>
      </Dialog>

      <ScheduleConfirmationModal
        isOpen={earlyModalOpen}
        onClose={() => setEarlyModalOpen(false)}
        hackathonStart={h.hackathonStart}
        hackathonEnd={h.hackathonEnd}
        isLoading={transitionMut.isPending}
        onEditSchedule={() => setEarlyModalOpen(false)}
        onConfirmEarlyStart={() =>
          handleTransition(
            "hackathon_active",
            "Early activation confirmed by organizer before scheduled start",
            true
          )
        }
      />
    </div>
  );
}

// =============================================
// D. RULES & ELIGIBILITY
// =============================================
function RulesEligibilityConfig({
  hackathon: h,
  toast,
}: {
  hackathon: Hackathon;
  toast: (msg: string, tone?: "success" | "error" | "info") => void;
}) {
  const updateMut = useUpdateHackathon(h._id);
  const [rules, setRules] = useState<string[]>(h.rules || []);
  const [newRule, setNewRule] = useState("");

  useEffect(() => {
    setRules(h.rules || []);
  }, [h]);

  const handleAddRule = () => {
    const trimmed = newRule.trim();
    if (!trimmed) return;
    setRules((prev) => [...prev, trimmed]);
    setNewRule("");
  };

  const handleUpdateRule = (index: number, value: string) => {
    setRules((prev) => prev.map((r, i) => (i === index ? value : r)));
  };

  const handleRemoveRule = (index: number) => {
    setRules((prev) => prev.filter((_, i) => i !== index));
  };

  const handleSave = async () => {
    const cleaned = rules.map((r) => r.trim()).filter(Boolean);
    try {
      await updateMut.mutateAsync({
        rules: cleaned,
        reason: "Participation rules updated by organizer",
      });
      toast("Rules & eligibility saved successfully.", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to save rules", "error");
    }
  };

  return (
    <div className="space-y-6">
      <Card className="border-2 border-[var(--hackhub-ink)] bg-white shadow-[3px_3px_0_var(--hackhub-ink)] rounded-2xl">
        <CardHeader className="border-b border-slate-100 pb-3">
          <CardTitle className="text-base font-bold text-[#1F2937]">
            Participation Rules & Guidelines
          </CardTitle>
          <CardDescription className="text-xs text-[#64748B]">
            Define explicit hackathon rules, code of conduct, and restrictions shown to participants.
          </CardDescription>
        </CardHeader>
        <CardContent className="pt-4 space-y-4">
          <div className="flex gap-2">
            <Input
              value={newRule}
              onChange={(e) => setNewRule(e.target.value)}
              placeholder="Add a rule (e.g. All code must be authored during the hackathon window)"
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  handleAddRule();
                }
              }}
            />
            <Button type="button" variant="outline" onClick={handleAddRule}>
              <Plus className="h-4 w-4 mr-1" /> Add Rule
            </Button>
          </div>

          {rules.length === 0 ? (
            <p className="text-xs text-[#64748B] py-4 text-center rounded-xl border border-dashed border-slate-300">
              No custom rules added yet. Add rules above to display official guidelines to participants.
            </p>
          ) : (
            <div className="space-y-2">
              {rules.map((rule, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <span className="text-xs font-mono font-bold text-slate-400 w-6 text-right shrink-0">
                    {idx + 1}.
                  </span>
                  <Input
                    value={rule}
                    onChange={(e) => handleUpdateRule(idx, e.target.value)}
                    className="flex-1 text-xs"
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => handleRemoveRule(idx)}
                    className="text-rose-600 hover:bg-rose-50"
                    title="Remove rule"
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              ))}
            </div>
          )}

          {/* Eligibility & Team Constraints Summary */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2 text-xs">
            <p className="font-bold text-[#1F2937] flex items-center gap-1.5">
              <Users className="h-4 w-4 text-[#0284C7]" /> Active Eligibility & Team Formation Constraints
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
              <div>
                <span className="text-[10px] font-bold uppercase text-slate-500">Team Size Range</span>
                <p className="font-bold text-[#1F2937]">{h.minTeamSize} – {h.maxTeamSize} members</p>
              </div>
              <div>
                <span className="text-[10px] font-bold uppercase text-slate-500">Registration Cap</span>
                <p className="font-bold text-[#1F2937]">{h.maxRegistrations} participants</p>
              </div>
              <div>
                <span className="text-[10px] font-bold uppercase text-slate-500">Formation Modes</span>
                <p className="font-bold text-[#1F2937]">
                  {(h.teamFormationModes || []).map((m) => m.replace(/_/g, " ")).join(", ") || "All"}
                </p>
              </div>
            </div>
          </div>

          <div className="flex justify-end pt-1">
            <Button
              type="button"
              onClick={handleSave}
              loading={updateMut.isPending}
              className="bg-[#0284C7] hover:bg-[#075985] text-white font-bold border-2 border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)]"
            >
              <Check className="h-4 w-4 mr-1" /> Save Rules & Eligibility
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

// =============================================
// E. SUBMISSION SETTINGS (GLOBAL)
// =============================================
function SubmissionSettingsConfig({
  hackathon: h,
  toast,
  onNavigate,
}: {
  hackathon: Hackathon;
  toast: (msg: string, tone?: "success" | "error" | "info") => void;
  onNavigate?: (section: OrganizerWorkspaceSection, tab?: string) => void;
}) {
  const updateMut = useUpdateHackathon(h._id);
  const { data: roundsData } = useReviewRounds(h._id);
  const rounds = roundsData?.reviewRounds ?? [];

  const [evaluationStrategy, setEvaluationStrategy] = useState<"manual" | "ai_assisted" | "hybrid">(
    h.evaluationStrategy || "ai_assisted"
  );
  const [problemAllocationStrategy, setProblemAllocationStrategy] = useState<AllocationStrategy>(
    h.problemAllocationStrategy || "ai_powered"
  );
  const [problemEvaluationStrategy, setProblemEvaluationStrategy] = useState<ProblemEvaluationStrategy>(
    h.problemEvaluationStrategy || "hybrid"
  );
  const [maxTitleLength, setMaxTitleLength] = useState<number>(
    h.submissionConfig?.maxTitleLength || 120
  );
  const [maxFileSizeMb, setMaxFileSizeMb] = useState<number>(
    Math.min(20, h.submissionConfig?.maxFileSizeMb || 20)
  );
  const [allowedFileTypes, setAllowedFileTypes] = useState<("ppt" | "pptx" | "pdf")[]>(
    h.submissionConfig?.allowedFileTypes?.length
      ? h.submissionConfig.allowedFileTypes
      : ["ppt", "pptx", "pdf"]
  );

  useEffect(() => {
    setEvaluationStrategy(h.evaluationStrategy || "ai_assisted");
    setProblemAllocationStrategy(h.problemAllocationStrategy || "ai_powered");
    setProblemEvaluationStrategy(h.problemEvaluationStrategy || "hybrid");
    setMaxTitleLength(h.submissionConfig?.maxTitleLength || 120);
    setMaxFileSizeMb(Math.min(20, h.submissionConfig?.maxFileSizeMb || 20));
    setAllowedFileTypes(
      h.submissionConfig?.allowedFileTypes?.length
        ? h.submissionConfig.allowedFileTypes
        : ["ppt", "pptx", "pdf"]
    );
  }, [h]);

  const toggleAllowedType = (ft: "ppt" | "pptx" | "pdf") => {
    setAllowedFileTypes((prev) =>
      prev.includes(ft) ? (prev.length > 1 ? prev.filter((t) => t !== ft) : prev) : [...prev, ft]
    );
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await updateMut.mutateAsync({
        evaluationStrategy,
        problemAllocationStrategy,
        problemEvaluationStrategy,
        submissionConfig: {
          maxTitleLength,
          maxFileSizeMb,
          allowedFileTypes,
        },
        reason: "Global submission and evaluation strategies updated by organizer",
      });
      toast("Global submission & strategy settings saved.", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to save submission settings", "error");
    }
  };

  return (
    <div className="space-y-6">
      <form onSubmit={handleSave}>
        <Card className="border-2 border-[var(--hackhub-ink)] bg-white shadow-[3px_3px_0_var(--hackhub-ink)] rounded-2xl">
          <CardHeader className="border-b border-slate-100 pb-3">
            <CardTitle className="text-base font-bold text-[#1F2937]">
              Global Submission & Evaluation Defaults
            </CardTitle>
            <CardDescription className="text-xs text-[#64748B]">
              Hackathon-wide defaults for problem allocation, presentation upload limits, and evaluation workflows.
            </CardDescription>
          </CardHeader>
          <CardContent className="pt-4 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="space-y-1.5">
                <Label className="text-xs font-bold">Evaluation Strategy</Label>
                <Select
                  value={evaluationStrategy}
                  onChange={(e) => setEvaluationStrategy(e.target.value as "manual" | "ai_assisted" | "hybrid")}
                >
                  <option value="ai_assisted">AI-Assisted Evaluation</option>
                  <option value="hybrid">Hybrid (AI + Human Judges)</option>
                  <option value="manual">Manual Judge Evaluation</option>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-bold">Problem Evaluation Mode</Label>
                <Select
                  value={problemEvaluationStrategy}
                  onChange={(e) => setProblemEvaluationStrategy(e.target.value as ProblemEvaluationStrategy)}
                >
                  <option value="hybrid">Hybrid (AI + Judge Weights)</option>
                  <option value="ai_only">AI Only</option>
                  <option value="judge_only">Judge Only</option>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-bold">Default Problem Allocation</Label>
                <Select
                  value={problemAllocationStrategy}
                  onChange={(e) => setProblemAllocationStrategy(e.target.value as AllocationStrategy)}
                >
                  <option value="ai_powered">AI-Powered (Skills + Domain)</option>
                  <option value="skill_based">Skill-Based</option>
                  <option value="preference_based">Preference-Based</option>
                  <option value="random">Random</option>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
              <div className="space-y-1.5">
                <Label className="text-xs font-bold">Max Project Title Length (chars)</Label>
                <Input
                  type="number"
                  min={20}
                  max={300}
                  value={maxTitleLength}
                  onChange={(e) => setMaxTitleLength(Number(e.target.value || 120))}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-bold">Max Presentation File Size (MB)</Label>
                <Input
                  type="number"
                  min={1}
                  max={20}
                  value={maxFileSizeMb}
                  onChange={(e) => setMaxFileSizeMb(Math.min(20, Math.max(1, Number(e.target.value || 20))))}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-bold">Allowed Presentation Types</Label>
                <div className="flex flex-wrap gap-2 pt-1">
                  {(["ppt", "pptx", "pdf"] as const).map((ft) => {
                    const active = allowedFileTypes.includes(ft);
                    return (
                      <button
                        key={ft}
                        type="button"
                        onClick={() => toggleAllowedType(ft)}
                        className={cn(
                          "px-3 py-1.5 rounded-lg border-2 text-xs font-bold uppercase transition-colors",
                          active
                            ? "border-[var(--hackhub-ink)] bg-[#0284C7] text-white"
                            : "border-slate-300 bg-white text-slate-500"
                        )}
                      >
                        .{ft}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-[#BAE6FD] bg-[#F0F9FF]/60 p-3.5 text-xs text-[#0369A1] flex items-start gap-2.5">
              <AlertTriangle className="h-4 w-4 text-[#0284C7] shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">Round-Wise Submission Windows & Portal Controls</p>
                <p className="mt-0.5">
                  Per-round submission portals, deadlines, and deliverable inspections are managed directly inside{" "}
                  <strong>Rounds &amp; Submissions</strong>.
                </p>
              </div>
            </div>

            <div className="flex justify-end">
              <Button
                type="submit"
                loading={updateMut.isPending}
                className="bg-[#0284C7] hover:bg-[#075985] text-white font-bold border-2 border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)]"
              >
                <Check className="h-4 w-4 mr-1" /> Save Submission Settings
              </Button>
            </div>
          </CardContent>
        </Card>
      </form>

      {/* Read-only summary of configured Round Submission Requirements */}
      <Card className="border-2 border-[var(--hackhub-ink)] bg-white shadow-[3px_3px_0_var(--hackhub-ink)] rounded-2xl">
        <CardHeader className="border-b border-slate-100 pb-3 flex flex-row items-center justify-between gap-3">
          <div>
            <CardTitle className="text-base font-bold text-[#1F2937]">
              Configured Round Deliverable Formats
            </CardTitle>
            <CardDescription className="text-xs text-[#64748B]">
              Expected artifact formats per review round.
            </CardDescription>
          </div>
          {onNavigate && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => onNavigate("rounds-submissions", "submissions")}
              className="text-xs font-bold border-2 border-[var(--hackhub-ink)]"
            >
              Manage Round Submissions <ArrowRight className="h-3.5 w-3.5 ml-1" />
            </Button>
          )}
        </CardHeader>
        <CardContent className="pt-4">
          {rounds.length === 0 ? (
            <p className="text-xs text-[#64748B]">No review rounds configured yet.</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {rounds.map((r) => (
                <div key={r._id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                  <div>
                    <p className="font-bold text-[#1F2937]">
                      Round {r.roundNumber}: {r.title}
                    </p>
                    <p className="text-[11px] text-[#64748B]">
                      {r.submissionRequirements?.instructions || r.description || "Standard round submission."}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <Badge tone="primary" className="uppercase text-[10px]">
                      {r.submissionType}
                    </Badge>
                    {r.submissionRequirements?.github && <Badge tone="muted">GitHub</Badge>}
                    {r.submissionRequirements?.demo && <Badge tone="muted">Demo</Badge>}
                    {r.submissionRequirements?.video && <Badge tone="muted">Video</Badge>}
                    {r.submissionRequirements?.presentation && <Badge tone="muted">Slides</Badge>}
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
