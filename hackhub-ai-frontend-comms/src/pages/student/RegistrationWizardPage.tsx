// =============================================
// HackHub AI — Registration Wizard Page
// =============================================
// Implements the canonical 5-step registration flow:
//   1. Team Details
//   2. Skills & Preferences (Profile-prefilled)
//   3. Review (Roster / Summary)
//   4. Confirm (Payment / Fee review)
//   5. Complete (Confirmation celebration)
//
// The wizard resumes from wherever the student left
// off, using registration.currentStep from the backend
// as the source of truth.
// =============================================
import { useEffect, useState } from "react";
import { useParams, useNavigate, Link } from "react-router-dom";
import {
  ArrowLeft,
  Check,
  Users,
  User,
  Copy,
  Loader2,
  PartyPopper,
  Clock,
  CreditCard,
  AlertCircle,
  ShieldCheck,
  Sparkles,
  UserCheck,
  Key,
  X,
} from "lucide-react";
import { Card, CardTitle, CardDescription } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/Textarea";
import { Label } from "@/components/ui/Label";
import { Spinner } from "@/components/ui/Spinner";
import { ErrorState } from "@/components/ui/ErrorState";
import { Dialog } from "@/components/ui/Dialog";
import { cn } from "@/lib/utils";
import { useHackathon } from "@/hooks/useHackathons";
import { useAuth } from "@/hooks/useAuth";
import { useCreatePaymentOrder, useVerifyOnlinePayment } from "@/hooks/usePayments";
import { openRazorpayCheckout } from "@/lib/razorpay";
import {
  useWizardState,
  useStartWizard,
  useSetTeamChoice,
  useSetTeamDetails,
  useSetMembers,
  useValidateMember,
  useValidateCode,
  useJoinByCode,
  useSetSkills,
  useSetWizardStep,
  useInitiatePayment,
  useSubmitPayment,
  useFinalizeRegistration,
} from "@/hooks/useRegistrationWizard";
import { useToast } from "@/hooks/useToast";
import type { RegistrationStep } from "@/types";

const PREFERRED_DOMAINS = [
  "AI / Machine Learning",
  "Web Development",
  "Mobile App Development",
  "Cybersecurity",
  "FinTech",
  "Healthcare Technology",
  "Cloud Computing",
  "Data Science and Analytics",
  "Blockchain and Web3",
  "IoT and Robotics",
  "Developer Tools",
  "Education Technology",
  "Social Impact",
  "Open Source",
];

interface WizardStepItem {
  number: number;
  label: string;
}

const FIVE_STEPS: WizardStepItem[] = [
  { number: 1, label: "Team Details" },
  { number: 2, label: "Skills & Preferences" },
  { number: 3, label: "Review" },
  { number: 4, label: "Confirm" },
  { number: 5, label: "Complete" },
];

function RegistrationStepper({ currentStepIndex }: { currentStepIndex: number }) {
  return (
    <div className="w-full px-1 sm:px-4 py-2">
      <div className="flex items-center justify-between relative">
        {FIVE_STEPS.map((s, idx) => {
          const isCompleted = idx < currentStepIndex;
          const isActive = idx === currentStepIndex;

          return (
            <div key={s.number} className="flex-1 flex flex-col items-center relative">
              {/* Connector line between steps */}
              {idx > 0 && (
                <div
                  className={`absolute top-5 right-1/2 w-full h-[2px] -translate-y-1/2 -z-0 transition-colors duration-200 ${
                    idx <= currentStepIndex ? "bg-emerald-500" : "bg-slate-200"
                  }`}
                />
              )}
              {/* Circular Indicator */}
              <div
                className={`relative z-10 flex h-10 w-10 items-center justify-center rounded-full text-sm font-bold transition-all duration-200 shadow-sm ${
                  isCompleted
                    ? "bg-emerald-500 text-white border-2 border-emerald-600 shadow-emerald-100"
                    : isActive
                    ? "bg-[var(--hackhub-orange)] text-white border-2 border-[var(--hackhub-ink)] ring-4 ring-orange-100 shadow-orange-200 scale-105"
                    : "bg-slate-100 text-slate-400 border-2 border-slate-300"
                }`}
              >
                {isCompleted ? <Check className="h-5 w-5 stroke-[2.5]" /> : s.number}
              </div>
              {/* Step label directly beneath */}
              <div className="mt-2 text-center w-full px-0.5">
                <span
                  className={`block text-[11px] sm:text-xs font-bold leading-tight ${
                    isActive
                      ? "text-[var(--hackhub-ink)]"
                      : isCompleted
                      ? "text-emerald-700"
                      : "text-slate-400"
                  }`}
                >
                  {s.label}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function TagInput({
  value,
  onChange,
  placeholder,
}: {
  value: string[];
  onChange: (v: string[]) => void;
  placeholder: string;
}) {
  const [draft, setDraft] = useState("");
  const add = () => {
    const v = draft.trim();
    if (v && !value.includes(v)) onChange([...value, v]);
    setDraft("");
  };
  return (
    <div>
      <div className="flex gap-2">
        <Input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
          placeholder={placeholder}
        />
        <Button type="button" variant="outline" onClick={add}>
          Add
        </Button>
      </div>
      {value.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {value.map((v) => (
            <Badge key={v} tone="primary" className="cursor-pointer" onClick={() => onChange(value.filter((x) => x !== v))}>
              {v} ×
            </Badge>
          ))}
        </div>
      )}
    </div>
  );
}

export function RegistrationWizardPage() {
  const { id } = useParams<{ id: string }>();
  const hackathonId = id ?? "";
  const navigate = useNavigate();
  const { toast } = useToast();

  const { data: hData, isLoading: hLoading } = useHackathon(hackathonId);
  const { data: wState, isLoading: wLoading, refetch } = useWizardState(hackathonId);
  const { user } = useAuth();
  const startMut = useStartWizard(hackathonId);
  const teamChoiceMut = useSetTeamChoice(hackathonId);
  const teamDetailsMut = useSetTeamDetails(hackathonId);
  const membersMut = useSetMembers(hackathonId);
  const validateMemberMut = useValidateMember(hackathonId);
  const joinByCodeMut = useJoinByCode(hackathonId);
  const skillsMut = useSetSkills(hackathonId);
  const setStepMut = useSetWizardStep(hackathonId);
  const initiatePaymentMut = useInitiatePayment(hackathonId);
  const submitPaymentMut = useSubmitPayment(hackathonId);
  const finalizeMut = useFinalizeRegistration(hackathonId);
  const createOrderMut = useCreatePaymentOrder(hackathonId ?? "");
  const verifyOnlineMut = useVerifyOnlinePayment(hackathonId ?? "");

  const [started, setStarted] = useState(false);
  const [onlinePaying, setOnlinePaying] = useState(false);
  const [teamName, setTeamName] = useState("");
  const [teamDescription, setTeamDescription] = useState("");
  const [memberEmails, setMemberEmails] = useState<string[]>([]);
  const [utr, setUtr] = useState("");

  // Step 1 Join by 6-digit Code State
  const [joinCodeInput, setJoinCodeInput] = useState("");
  const [showJoinCodeModal, setShowJoinCodeModal] = useState(false);
  const [validatedTeam, setValidatedTeam] = useState<{
    id: string;
    teamName: string;
    description: string;
    leaderName: string;
    leaderEmail: string;
    memberCount: number;
    maxTeamSize: number;
    isPaid: boolean;
  } | null>(null);
  const [joinCodeError, setJoinCodeError] = useState<string | null>(null);
  const validateCodeMut = useValidateCode(hackathonId);

  // Step 3 Teammates State (Distinguishes Joined & Verified Members from Pending Invitations)
  interface VerifiedTeammate {
    email: string;
    name: string;
    id?: string;
    status: "verified" | "pending";
  }
  const [verifiedTeammates, setVerifiedTeammates] = useState<VerifiedTeammate[]>([]);
  const [newTeammateEmail, setNewTeammateEmail] = useState("");
  const [teammateValidationError, setTeammateValidationError] = useState<string | null>(null);
  const [isValidatingTeammate, setIsValidatingTeammate] = useState(false);
  const [copiedInviteCode, setCopiedInviteCode] = useState(false);

  // Requirement B: Four Profile-Backed Fields
  const [skillsText, setSkillsText] = useState("");
  const [interestsText, setInterestsText] = useState("");
  const [preferredDomain, setPreferredDomain] = useState("");
  const [experienceLevel, setExperienceLevel] = useState<"beginner" | "intermediate" | "advanced">("beginner");
  const [initializedProfile, setInitializedProfile] = useState(false);

  const registration = wState?.registration ?? null;
  const team = wState?.team ?? null;
  const payment = wState?.payment ?? null;

  // Initialize form fields once registration or user data is available
  useEffect(() => {
    if (initializedProfile) return;
    if (registration || user) {
      if (registration?.skills && registration.skills.length > 0) {
        setSkillsText(registration.skills.join(", "));
      } else if (user?.skills && user.skills.length > 0) {
        setSkillsText(user.skills.join(", "));
      }

      if (registration?.domainInterests && registration.domainInterests.length > 0) {
        setInterestsText(registration.domainInterests.join(", "));
      } else if (user?.interests && user.interests.length > 0) {
        setInterestsText(user.interests.join(", "));
      }

      if (registration?.preferredDomain) {
        setPreferredDomain(registration.preferredDomain);
      } else if (user?.preferredDomain) {
        setPreferredDomain(user.preferredDomain);
      }

      if (registration?.experienceLevel && ["beginner", "intermediate", "advanced"].includes(registration.experienceLevel)) {
        setExperienceLevel(registration.experienceLevel as any);
      } else if (user?.experienceLevel && ["beginner", "intermediate", "advanced"].includes(user.experienceLevel)) {
        setExperienceLevel(user.experienceLevel as any);
      }

      if (team?.teamName) setTeamName(team.teamName);
      if (team?.description) setTeamDescription(team.description);

      // Pre-populate teammates from existing team roster (verified members) and pending invitations
      if (team) {
        const leaderId =
          typeof team.leader === "object" && team.leader && "_id" in team.leader
            ? team.leader._id
            : typeof team.leader === "string"
            ? team.leader
            : null;
        const existingMembers: VerifiedTeammate[] = Array.isArray(team.members)
          ? team.members
              .filter((m: any) => {
                const mId = m?._id || m;
                return leaderId ? mId.toString() !== leaderId.toString() : true;
              })
              .map((m: any) => ({
                email: m?.email || "",
                name: m?.name || m?.email || "Teammate",
                id: m?._id || m,
                status: "verified" as const,
              }))
              .filter((m) => Boolean(m.email))
          : [];

        const pendingInvites: VerifiedTeammate[] = ((team as any)?.invitations || [])
          .filter((inv: any) => inv.status === "pending")
          .map((inv: any) => ({
            email: inv.recipientEmail || "",
            name: inv.recipientName || inv.recipientEmail || "Teammate",
            id: inv.recipient?._id || inv.recipient,
            status: "pending" as const,
          }))
          .filter((inv: any) => Boolean(inv.email));

        const combinedTeammates = [...existingMembers];
        for (const pi of pendingInvites) {
          if (!combinedTeammates.some((m) => m.email.toLowerCase() === pi.email.toLowerCase())) {
            combinedTeammates.push(pi);
          }
        }

        if (combinedTeammates.length > 0) {
          setVerifiedTeammates(combinedTeammates);
          setMemberEmails(combinedTeammates.map((m) => m.email));
        }
      }

      setInitializedProfile(true);
    }
  }, [registration, user, team, initializedProfile]);

  // Start (or resume) the wizard on first load
  useEffect(() => {
    if (!hackathonId || wLoading || started) return;
    if (!registration) {
      startMut.mutate(undefined, {
        onSuccess: () => {
          setStarted(true);
          refetch();
        },
        onError: (err) => toast(err instanceof Error ? err.message : "Could not start registration", "error"),
      });
    } else {
      setStarted(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hackathonId, wLoading, registration, started]);

  const h = hData?.hackathon;
  const isIndividualHackathon = h ? h.minTeamSize === 1 && h.maxTeamSize === 1 : false;
  const step = registration?.currentStep ?? "team_choice";

  // Auto-select individual mode for strictly individual hackathons
  useEffect(() => {
    if (!h || !started) return;
    if (isIndividualHackathon && step === "team_choice" && !teamChoiceMut.isPending) {
      teamChoiceMut.mutate("individual", {
        onSuccess: () => refetch(),
        onError: (err) => toast(err instanceof Error ? err.message : "Failed to save choice", "error"),
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isIndividualHackathon, step, started]);

  if (hLoading || wLoading || !started) return <Spinner label="Loading registration..." />;
  if (!h) return <ErrorState message="Hackathon not found" onRetry={() => refetch()} />;

  // Calculate current active step index (0-4)
  const isTeamPaid = Boolean(team?.isPaid || (payment && payment.status === "verified"));
  let currentStepIndex = 0;

  if (registration?.status === "registered" || step === "done") {
    currentStepIndex = 4; // Complete
  } else if (step === "confirmation") {
    // If waiting for payment verification in fee hackathons, consider confirm step
    currentStepIndex = 3; // Confirm
  } else if (step === "payment") {
    currentStepIndex = 3; // Confirm
  } else if (step === "members") {
    currentStepIndex = 2; // Review
  } else if (step === "skills") {
    currentStepIndex = 1; // Skills & Preferences
  } else {
    currentStepIndex = 0; // Team Details (team_choice or team_details)
  }

  // Action Handlers
  const handleTeamChoice = async (mode: "existing_team" | "individual") => {
    try {
      await teamChoiceMut.mutateAsync(mode);
      refetch();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to save choice", "error");
    }
  };

  const handleTeamDetails = async () => {
    if (!teamName.trim()) return toast("Team name is required", "error");
    try {
      await teamDetailsMut.mutateAsync({ teamName, description: teamDescription });
      refetch();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to save team details", "error");
    }
  };

  const handleBackToChoice = async () => {
    try {
      await setStepMut.mutateAsync("team_choice");
      refetch();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to navigate back", "error");
    }
  };

  // Requirement B: Save snapshot to registration without overwriting User profile
  const handleSkills = async () => {
    const parsedSkills = skillsText
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const parsedInterests = interestsText
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    try {
      await skillsMut.mutateAsync({
        skills: parsedSkills,
        technologyPreferences: parsedSkills,
        domainInterests: parsedInterests,
        preferredDomain: preferredDomain.trim(),
        experienceLevel,
      });
      refetch();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to save skills & preferences", "error");
    }
  };

  const isLeader = Boolean(
    team?.leader &&
    user?._id &&
    (typeof team.leader === "object" ? (team.leader as any)._id === user._id : team.leader === user._id)
  );

  const handleBackFromSkills = async () => {
    try {
      if (registration?.teamFormationMode === "existing_team" && isLeader) {
        await setStepMut.mutateAsync("team_details");
      } else {
        await setStepMut.mutateAsync("team_choice");
      }
      refetch();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to navigate back", "error");
    }
  };

  const handleValidateCode = async (codeOverride?: string) => {
    const code = (codeOverride !== undefined ? codeOverride : joinCodeInput).trim();
    setJoinCodeError(null);
    setValidatedTeam(null);
    if (!code || !/^\d{6}$/.test(code)) {
      setJoinCodeError("Please enter a valid 6-digit numeric invite code (e.g. 004812).");
      return;
    }
    try {
      const res = await validateCodeMut.mutateAsync(code);
      if (res.valid && res.team) {
        setValidatedTeam(res.team);
      } else {
        setJoinCodeError(res.message || "Invalid invite code for this hackathon.");
      }
    } catch (err: any) {
      const msg = err?.response?.data?.message || err?.message || "Failed to validate invite code.";
      setJoinCodeError(msg);
    }
  };

  const handleConfirmJoin = async () => {
    const code = joinCodeInput.trim();
    if (!code || !/^\d{6}$/.test(code)) {
      return toast("Please enter a valid 6-digit invite code", "error");
    }
    try {
      const res = await joinByCodeMut.mutateAsync(code);
      toast(res.message || `Successfully joined ${validatedTeam?.teamName || "team"}!`, "success");
      setShowJoinCodeModal(false);
      setJoinCodeInput("");
      setValidatedTeam(null);
      setJoinCodeError(null);
      refetch();
    } catch (err: any) {
      const msg = err?.response?.data?.message || err?.message || "Failed to join team";
      setValidatedTeam(null);
      setJoinCodeError(msg);
      toast(msg, "error");
    }
  };

  const handleVerifyAndAddTeammate = async () => {
    const rawEmail = newTeammateEmail.trim().toLowerCase();
    setTeammateValidationError(null);

    if (!rawEmail) {
      setTeammateValidationError("Please enter a student email address.");
      return;
    }
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(rawEmail)) {
      setTeammateValidationError("Please enter a valid email format (e.g. teammate@college.edu).");
      return;
    }

    if (user?.email && rawEmail === user.email.toLowerCase()) {
      setTeammateValidationError("You are the team leader and already included. You cannot add yourself as a teammate.");
      return;
    }

    if (verifiedTeammates.some((t) => t.email.toLowerCase() === rawEmail)) {
      setTeammateValidationError("This teammate has already been added to your team.");
      return;
    }

    const currentTotal = 1 + verifiedTeammates.length;
    if (h && currentTotal >= h.maxTeamSize) {
      setTeammateValidationError(`Your team has already reached the maximum limit of ${h.maxTeamSize} members.`);
      return;
    }

    setIsValidatingTeammate(true);
    try {
      const res = await validateMemberMut.mutateAsync(rawEmail);
      if (!res.valid) {
        setTeammateValidationError(
          res.message || "This email is not registered on HackHub. Ask your teammate to create a HackHub account before adding them."
        );
        return;
      }

      const verifiedUser = res.user;
      const newEntry: VerifiedTeammate = {
        email: verifiedUser.email,
        name: verifiedUser.name || verifiedUser.email,
        id: verifiedUser._id || verifiedUser.id,
        status: "pending",
      };

      const updated = [...verifiedTeammates, newEntry];
      setVerifiedTeammates(updated);
      setMemberEmails(updated.map((t) => t.email));
      setNewTeammateEmail("");
      setTeammateValidationError(null);
      toast(`Added ${verifiedUser.name} to invitation list!`, "success");
    } catch (err: any) {
      const msg = err?.response?.data?.message || err?.message || "Verification failed";
      setTeammateValidationError(
        msg.includes("not registered") || msg.includes("not found")
          ? "This email is not registered on HackHub. Ask your teammate to create a HackHub account before adding them."
          : msg
      );
    } finally {
      setIsValidatingTeammate(false);
    }
  };

  const handleRemoveTeammate = (emailToRemove: string) => {
    const updated = verifiedTeammates.filter((t) => t.email.toLowerCase() !== emailToRemove.toLowerCase());
    setVerifiedTeammates(updated);
    setMemberEmails(updated.map((t) => t.email));
    setTeammateValidationError(null);
  };

  const handleMembers = async () => {
    if (registration?.teamFormationMode === "existing_team" && !isLeader) {
      // Non-leader teammate reviews the roster and proceeds to confirmation
      try {
        const nextStep = (team?.isPaid || (h && h.registrationFee <= 0)) ? "confirmation" : "payment";
        await setStepMut.mutateAsync(nextStep);
        refetch();
      } catch (err: any) {
        toast(err?.response?.data?.message || err?.message || "Failed to continue", "error");
      }
      return;
    }

    const totalCount = 1 + verifiedTeammates.length;
    if (h && totalCount < h.minTeamSize) {
      return toast(
        `This hackathon requires a minimum team size of ${h.minTeamSize}. Please add at least ${h.minTeamSize - totalCount} more teammate(s).`,
        "error"
      );
    }
    try {
      const emails = verifiedTeammates.map((t) => t.email);
      await membersMut.mutateAsync(emails);
      refetch();
    } catch (err: any) {
      toast(err?.response?.data?.message || err?.message || "Failed to save members", "error");
    }
  };

  const handleBackFromReview = async () => {
    try {
      await setStepMut.mutateAsync("skills");
      refetch();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to navigate back", "error");
    }
  };

  const handleBackFromConfirm = async () => {
    try {
      if (registration?.teamFormationMode === "existing_team") {
        await setStepMut.mutateAsync("members");
      } else {
        await setStepMut.mutateAsync("skills");
      }
      refetch();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to navigate back", "error");
    }
  };

  const handleSubmitUtr = async () => {
    if (!utr.trim()) return toast("Enter your transaction / UTR number", "error");
    try {
      await submitPaymentMut.mutateAsync(utr);
      toast("Payment reference submitted. Waiting for organizer verification.", "success");
      refetch();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to submit payment reference", "error");
    }
  };

  const handlePayOnline = async () => {
    if (onlinePaying || createOrderMut.isPending || verifyOnlineMut.isPending) return;
    setOnlinePaying(true);
    try {
      if (!payment) {
        await initiatePaymentMut.mutateAsync();
      }
      const order = await createOrderMut.mutateAsync();
      if ((order as any).alreadyPaid) {
        toast((order as any).message || "Registration fee for your team has already been paid.", "success");
        try {
          await finalizeMut.mutateAsync();
          toast("Registration completed! Welcome aboard.", "success");
          navigate(`/student/hackathons/${hackathonId}`, { replace: true });
          return;
        } catch (_) {
          refetch();
          return;
        }
      }
      const rzpKey = order.keyId || order.key_id || import.meta.env.VITE_RAZORPAY_KEY_ID || "";
      if (!rzpKey) {
        throw new Error("Razorpay payment gateway is not configured. Missing public key ID (configure a test key on the server or VITE_RAZORPAY_KEY_ID).");
      }
      const orderId = order.orderId || order.order_id || "";
      if (!orderId) {
        throw new Error("Payment order could not be created by the server. Please try again.");
      }

      const amountPaise = (order as any).amountPaise ?? ((order.amount > 0 && order.amount < 100) ? Math.round(order.amount * 100) : order.amount);

      const response = await openRazorpayCheckout({
        key: rzpKey,
        amount: amountPaise,
        currency: order.currency || "INR",
        name: h?.title || "HackHub AI",
        description: `Hackathon Registration Fee: ₹${h?.registrationFee || 0}`,
        order_id: orderId,
        prefill: {
          name: user?.name || "",
          email: user?.email || "",
        },
        theme: {
          color: "#FF6B35",
        },
      });

      await verifyOnlineMut.mutateAsync({
        hackathonId: hackathonId ?? "",
        paymentId: order.paymentId,
        razorpayOrderId: response.razorpay_order_id,
        razorpayPaymentId: response.razorpay_payment_id,
        razorpaySignature: response.razorpay_signature,
      });
      toast("Payment verified successfully via Razorpay!", "success");

      try {
        await finalizeMut.mutateAsync();
        toast("Registration completed! Welcome aboard.", "success");
        navigate(`/student/hackathons/${hackathonId}`, { replace: true });
        return;
      } catch (_) {
        refetch();
      }
    } catch (err: any) {
      const msg = err instanceof Error ? err.message : "Online payment failed";
      if (msg.toLowerCase().includes("cancelled")) {
        toast("Payment cancelled by user. Your registration details remain saved.", "info");
      } else {
        toast(msg, "error");
      }
      refetch();
    } finally {
      setOnlinePaying(false);
    }
  };

  const handleFinalize = async () => {
    try {
      await finalizeMut.mutateAsync();
      toast("Registration completed! Welcome to your Hackathon Workspace.", "success");
      navigate(`/student/hackathons/${hackathonId}/workspace`, { replace: true });
    } catch (err: any) {
      toast(err?.response?.data?.message || err?.message || "Failed to finalize registration", "error");
    }
  };

  return (
    <div className="mx-auto max-w-2xl space-y-6 pb-12">
      <Link
        to={`/student/hackathons/${hackathonId}`}
        className="flex items-center gap-1.5 text-sm font-medium text-[--color-muted] hover:text-[--color-text] transition-colors"
      >
        <ArrowLeft className="h-4 w-4" /> Back to hackathon
      </Link>

      <Card className="p-6 sm:p-8 border-3 border-[var(--hackhub-ink)] shadow-[4px_4px_0_var(--hackhub-ink)]">
        <div className="mb-6">
          <p className="text-xs uppercase font-bold tracking-wider text-[var(--hackhub-orange)]">
            Student Registration Wizard
          </p>
          <h1 className="text-xl sm:text-2xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
            {h.title}
          </h1>
        </div>

        {/* REQUIREMENT A: 5-Step Stepper Component */}
        <div className="mb-8">
          <RegistrationStepper currentStepIndex={currentStepIndex} />
        </div>

        {/* ========================================================= */}
        {/* STEP 1: TEAM DETAILS (team_choice or team_details) */}
        {/* ========================================================= */}
        {step === "team_choice" && (
          <div className="space-y-5">
            {isIndividualHackathon ? (
              <div className="py-6 text-center space-y-3">
                <CardTitle>Individual Hackathon</CardTitle>
                <CardDescription>
                  This is an individual hackathon — no team formation required. Setting up your registration...
                </CardDescription>
                <Spinner label="Configuring solo registration..." />
              </div>
            ) : (
              <>
                <div>
                  <CardTitle>Step 1 — Team Details</CardTitle>
                  <CardDescription>
                    Choose how you'd like to participate in {h.title}.
                  </CardDescription>
                </div>
                <div className="grid gap-3 sm:grid-cols-3 pt-2">
                  <button
                    type="button"
                    onClick={() => handleTeamChoice("existing_team")}
                    disabled={teamChoiceMut.isPending || !h.teamFormationModes.includes("existing_team")}
                    className="flex flex-col items-start gap-2.5 rounded-xl border-2 border-[var(--hackhub-ink)] p-4 text-left transition-all hover:bg-orange-50/50 hover:shadow-[2px_2px_0_var(--hackhub-ink)] disabled:opacity-40"
                  >
                    <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-orange-100 text-[var(--hackhub-orange)]">
                      <Users className="h-5 w-5" />
                    </div>
                    <div>
                      <span className="font-bold text-[var(--hackhub-ink)] block text-sm">Create a Team</span>
                      <span className="text-xs text-[--color-muted] mt-1 block">
                        Start a new team as leader and invite collaborators ({h.minTeamSize}-{h.maxTeamSize} people).
                      </span>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setJoinCodeInput("");
                      setValidatedTeam(null);
                      setJoinCodeError(null);
                      setShowJoinCodeModal(true);
                    }}
                    disabled={joinByCodeMut.isPending || !h.teamFormationModes.includes("existing_team")}
                    className="flex flex-col items-start gap-2.5 rounded-xl border-2 border-[var(--hackhub-ink)] p-4 text-left transition-all hover:bg-emerald-50/50 hover:shadow-[2px_2px_0_var(--hackhub-ink)] disabled:opacity-40"
                  >
                    <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-100 text-emerald-600">
                      <Key className="h-5 w-5" />
                    </div>
                    <div>
                      <span className="font-bold text-[var(--hackhub-ink)] block text-sm">Join Team</span>
                      <span className="text-xs text-[--color-muted] mt-1 block">
                        Enter a 6-digit invite code provided by your team leader to join their roster.
                      </span>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleTeamChoice("individual")}
                    disabled={teamChoiceMut.isPending || !h.teamFormationModes.includes("individual_ai")}
                    className="flex flex-col items-start gap-2.5 rounded-xl border-2 border-[var(--hackhub-ink)] p-4 text-left transition-all hover:bg-blue-50/50 hover:shadow-[2px_2px_0_var(--hackhub-ink)] disabled:opacity-40"
                  >
                    <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-100 text-blue-600">
                      <User className="h-5 w-5" />
                    </div>
                    <div>
                      <span className="font-bold text-[var(--hackhub-ink)] block text-sm">Register Solo</span>
                      <span className="text-xs text-[--color-muted] mt-1 block">
                        Participate individually or let our AI match you into a balanced team later.
                      </span>
                    </div>
                  </button>
                </div>
                {teamChoiceMut.isPending && <Spinner label="Saving selection..." />}
              </>
            )}
          </div>
        )}

        {step === "team_details" && (
          <div className="space-y-5">
            <div>
              <CardTitle>Step 1 — Team Details</CardTitle>
              <CardDescription>
                Provide a name and an optional description for your hackathon team.
              </CardDescription>
            </div>
            <div className="space-y-4 pt-1">
              <div>
                <Label className="text-xs font-bold uppercase tracking-wider text-[var(--hackhub-ink)]">
                  Team Name <span className="text-red-500">*</span>
                </Label>
                <Input
                  value={teamName}
                  onChange={(e) => setTeamName(e.target.value)}
                  placeholder="e.g. The Debuggers, CodeCrafters"
                  className="mt-1"
                />
              </div>
              <div>
                <Label className="text-xs font-bold uppercase tracking-wider text-[var(--hackhub-ink)]">
                  Description (Optional)
                </Label>
                <Textarea
                  value={teamDescription}
                  onChange={(e) => setTeamDescription(e.target.value)}
                  placeholder="A short tagline or blurb about your team and what you plan to build"
                  className="mt-1"
                />
              </div>
            </div>
            <div className="flex items-center justify-between pt-4 border-t border-slate-100">
              <Button type="button" variant="outline" onClick={handleBackToChoice}>
                Back
              </Button>
              <Button onClick={handleTeamDetails} loading={teamDetailsMut.isPending}>
                Continue
              </Button>
            </div>
          </div>
        )}

        {/* ========================================================= */}
        {/* STEP 2: SKILLS & PREFERENCES (REQUIREMENT B) */}
        {/* ========================================================= */}
        {step === "skills" && (
          <div className="space-y-5">
            <div>
              <CardTitle>Step 2 — Skills & Preferences</CardTitle>
              <CardDescription>
                We've pre-filled these fields from your student profile. You can tweak them for this event without modifying your profile.
              </CardDescription>
            </div>

            <div className="rounded-xl border border-blue-200 bg-blue-50/60 p-3.5 text-xs text-blue-900 flex items-start gap-2.5">
              <Sparkles className="h-4 w-4 text-blue-600 shrink-0 mt-0.5" />
              <p>
                <strong>Profile-Synced:</strong> Initial values were loaded from your HackHub profile. Adjustments made here persist to your hackathon registration snapshot and do not overwrite your permanent profile.
              </p>
            </div>

            <div className="space-y-4 pt-1">
              {/* 1. Skills (Comma-separated) */}
              <div>
                <Label className="text-xs font-bold uppercase tracking-wider text-[var(--hackhub-ink)]">
                  Skills (Comma-separated) <span className="text-red-500">*</span>
                </Label>
                <Input
                  value={skillsText}
                  onChange={(e) => setSkillsText(e.target.value)}
                  placeholder="e.g. React, Node.js, Python, TypeScript, Docker"
                  className="mt-1 text-sm font-medium"
                />
                <p className="text-[11px] text-[--color-muted] mt-1">
                  Separate multiple skills with commas (e.g. React, Node.js, Python).
                </p>
              </div>

              {/* 2. Interests (Comma-separated) */}
              <div>
                <Label className="text-xs font-bold uppercase tracking-wider text-[var(--hackhub-ink)]">
                  Interests (Comma-separated)
                </Label>
                <Input
                  value={interestsText}
                  onChange={(e) => setInterestsText(e.target.value)}
                  placeholder="e.g. Machine Learning, Cloud Computing, FinTech, Web3"
                  className="mt-1 text-sm font-medium"
                />
                <p className="text-[11px] text-[--color-muted] mt-1">
                  Topics or industry verticals you are passionate about.
                </p>
              </div>

              {/* 3. Preferred Domain */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <Label className="text-xs font-bold uppercase tracking-wider text-[var(--hackhub-ink)]">
                    Preferred Domain
                  </Label>
                  <select
                    value={preferredDomain}
                    onChange={(e) => setPreferredDomain(e.target.value)}
                    className="mt-1 w-full rounded-xl border-2 border-[var(--hackhub-ink)]/20 p-2.5 text-xs font-medium bg-white focus:border-[var(--hackhub-orange)] focus:ring-2 focus:ring-orange-100"
                  >
                    <option value="">Select a preferred domain...</option>
                    {PREFERRED_DOMAINS.map((dom) => (
                      <option key={dom} value={dom}>
                        {dom}
                      </option>
                    ))}
                  </select>
                </div>

                {/* 4. Experience Level */}
                <div>
                  <Label className="text-xs font-bold uppercase tracking-wider text-[var(--hackhub-ink)]">
                    Experience Level
                  </Label>
                  <select
                    value={experienceLevel}
                    onChange={(e) => setExperienceLevel(e.target.value as any)}
                    className="mt-1 w-full rounded-xl border-2 border-[var(--hackhub-ink)]/20 p-2.5 text-xs font-medium bg-white focus:border-[var(--hackhub-orange)] focus:ring-2 focus:ring-orange-100"
                  >
                    <option value="beginner">Beginner — Learning the fundamentals</option>
                    <option value="intermediate">Intermediate — Built several projects</option>
                    <option value="advanced">Advanced — Veteran developer / hackathon pro</option>
                  </select>
                </div>
              </div>
            </div>

            {/* Navigation Buttons */}
            <div className="flex items-center justify-between pt-4 border-t border-slate-100">
              <Button type="button" variant="outline" onClick={handleBackFromSkills}>
                Back
              </Button>
              <Button onClick={handleSkills} loading={skillsMut.isPending}>
                Continue
              </Button>
            </div>
          </div>
        )}

        {/* ========================================================= */}
        {/* STEP 3: REVIEW (members / roster / summary) */}
        {/* ========================================================= */}
        {step === "members" && (
          <div className="space-y-5">
            <div>
              <CardTitle>Step 3 — Review Team & Teammates</CardTitle>
              <CardDescription>
                {registration?.teamFormationMode === "existing_team"
                  ? `Assemble and verify your team roster for "${team?.teamName || "your team"}" (${h.minTeamSize}-${h.maxTeamSize} members).`
                  : "Review your registration details before moving forward."}
              </CardDescription>
            </div>

            {registration?.teamFormationMode === "existing_team" ? (
              <div className="space-y-4">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2 text-xs">
                  <div className="flex justify-between items-center">
                    <span className="font-bold text-[var(--hackhub-ink)]">Team Name:</span>
                    <span className="font-semibold text-emerald-700">{team?.teamName || teamName}</span>
                  </div>
                  {teamDescription && (
                    <div className="flex justify-between items-start gap-4">
                      <span className="font-bold text-[var(--hackhub-ink)]">Description:</span>
                      <span className="text-[--color-muted] text-right">{teamDescription}</span>
                    </div>
                  )}
                  <div className="flex justify-between items-center">
                    <span className="font-bold text-[var(--hackhub-ink)]">Team Leader:</span>
                    <span className="font-semibold">
                      {isLeader
                        ? `${user?.name || "Student"} (You)`
                        : (typeof team?.leader === "object" && team.leader && "name" in team.leader
                          ? (team.leader as any).name
                          : "Team Leader")}
                    </span>
                  </div>
                  <div className="flex justify-between items-center pt-1 border-t border-slate-200/60">
                    <span className="font-bold text-[var(--hackhub-ink)]">Current Roster:</span>
                    <span className="font-semibold text-[var(--hackhub-ink)]">
                      {1 + verifiedTeammates.length} / {h.maxTeamSize} Members (Min: {h.minTeamSize})
                    </span>
                  </div>
                </div>

                {/* 6-Digit Team Invite Code Banner */}
                {(team?.inviteCode || team?.joinCode) && (
                  <div className="rounded-xl border-2 border-orange-200 bg-orange-50/70 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-1.5 font-bold text-xs text-orange-950 uppercase tracking-wider">
                        <Key className="h-3.5 w-3.5 text-[var(--hackhub-orange)]" />
                        <span>Team 6-Digit Invite Code</span>
                      </div>
                      <p className="text-[11px] text-orange-800">
                        Teammates can also join directly by entering this 6-digit code during registration.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-base font-bold bg-white px-3 py-1 rounded-lg border-2 border-[var(--hackhub-ink)] text-[var(--hackhub-ink)] tracking-widest shadow-[2px_2px_0_var(--hackhub-ink)]">
                        {team.inviteCode || team.joinCode}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          const code = team.inviteCode || team.joinCode || "";
                          navigator.clipboard.writeText(code);
                          setCopiedInviteCode(true);
                          setTimeout(() => setCopiedInviteCode(false), 2000);
                          toast("Invite code copied to clipboard!", "success");
                        }}
                        className="p-1.5 rounded-lg border border-orange-300 bg-white hover:bg-orange-100 text-orange-800 transition-colors"
                        title="Copy 6-digit code"
                      >
                        {copiedInviteCode ? <Check className="h-4 w-4 text-emerald-600" /> : <Copy className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>
                )}

                {/* Verified Email Input (Leader Only) */}
                {isLeader ? (
                  <div className="space-y-2">
                    <Label className="text-xs font-bold uppercase tracking-wider text-[var(--hackhub-ink)]">
                      Add Teammates by Registered Email
                    </Label>
                    <p className="text-xs text-[--color-muted]">
                      Enter the email address of a registered HackHub student. Every added teammate must already have a valid HackHub account.
                    </p>

                    <div className="flex gap-2">
                      <Input
                        type="email"
                        value={newTeammateEmail}
                        onChange={(e) => {
                          setNewTeammateEmail(e.target.value);
                          if (teammateValidationError) setTeammateValidationError(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            handleVerifyAndAddTeammate();
                          }
                        }}
                        placeholder="teammate@college.edu"
                        disabled={isValidatingTeammate || (1 + verifiedTeammates.length) >= h.maxTeamSize}
                      />
                      <Button
                        type="button"
                        variant="outline"
                        onClick={handleVerifyAndAddTeammate}
                        disabled={isValidatingTeammate || !newTeammateEmail.trim() || (1 + verifiedTeammates.length) >= h.maxTeamSize}
                        className="shrink-0 font-bold text-xs gap-1.5"
                      >
                        {isValidatingTeammate ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Verifying...
                          </>
                        ) : (
                          <>
                            <UserCheck className="h-3.5 w-3.5" /> Verify & Add
                          </>
                        )}
                      </Button>
                    </div>

                    {/* Actionable Error Display */}
                    {teammateValidationError && (
                      <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-900 flex items-start gap-2">
                        <AlertCircle className="h-4 w-4 text-red-600 shrink-0 mt-0.5" />
                        <div className="leading-relaxed font-medium">
                          {teammateValidationError}
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="rounded-xl border border-blue-200 bg-blue-50/70 p-3.5 text-xs text-blue-900 flex items-start gap-2.5">
                    <ShieldCheck className="h-4 w-4 text-blue-600 shrink-0 mt-0.5" />
                    <div className="space-y-0.5">
                      <p className="font-bold">Team Member Confirmed</p>
                      <p className="text-[11px] text-blue-800">
                        You have successfully joined <strong>{team?.teamName}</strong>. Review your team roster below and continue to confirm your participation.
                      </p>
                    </div>
                  </div>
                )}

                {/* Teammates List */}
                <div className="pt-2 space-y-3">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-bold uppercase tracking-wider text-[var(--hackhub-ink)]">
                      Team Roster ({verifiedTeammates.length} Teammate{verifiedTeammates.length !== 1 ? "s" : ""})
                    </p>
                    <span className="text-[11px] text-[--color-muted]">
                      {verifiedTeammates.filter((t) => t.status === "verified").length} Verified · {verifiedTeammates.filter((t) => t.status === "pending").length} Pending
                    </span>
                  </div>
                  {verifiedTeammates.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-slate-200 p-4 text-center text-xs text-[--color-muted]">
                      No teammates added yet. Add teammates above or share your 6-digit invite code.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {verifiedTeammates.map((mate) => {
                        const isVerified = mate.status === "verified";
                        return (
                          <div
                            key={mate.email}
                            className={cn(
                              "flex items-center justify-between rounded-xl p-2.5 text-xs border transition-colors",
                              isVerified
                                ? "border-emerald-200 bg-emerald-50/50"
                                : "border-amber-200 bg-amber-50/40"
                            )}
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <div
                                className={cn(
                                  "flex h-8 w-8 items-center justify-center rounded-lg font-bold shrink-0 text-xs",
                                  isVerified
                                    ? "bg-emerald-100 text-emerald-800"
                                    : "bg-amber-100 text-amber-800"
                                )}
                              >
                                {mate.name.slice(0, 2).toUpperCase()}
                              </div>
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <span className="font-bold text-slate-800 truncate">{mate.name}</span>
                                  {user?.email && mate.email.toLowerCase() === user.email.toLowerCase() ? (
                                    <Badge tone="primary" className="text-[10px] py-0 px-1.5">
                                      You
                                    </Badge>
                                  ) : isVerified ? (
                                    <Badge tone="success" className="text-[10px] py-0 px-1.5">
                                      <Check className="h-2.5 w-2.5 mr-0.5 inline" /> Verified
                                    </Badge>
                                  ) : (
                                    <Badge tone="warning" className="text-[10px] py-0 px-1.5">
                                      <Clock className="h-2.5 w-2.5 mr-0.5 inline" /> Pending Invitation
                                    </Badge>
                                  )}
                                </div>
                                <span className="text-[11px] text-slate-500 truncate block">{mate.email}</span>
                              </div>
                            </div>
                            {isLeader && (
                              <button
                                type="button"
                                onClick={() => handleRemoveTeammate(mate.email)}
                                className="text-slate-400 hover:text-red-600 p-1 rounded-lg hover:bg-red-50 transition-colors"
                                title="Remove teammate"
                              >
                                <X className="h-4 w-4" />
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2 text-xs">
                <div className="flex justify-between items-center">
                  <span className="font-bold text-[var(--hackhub-ink)]">Registration Mode:</span>
                  <span className="font-semibold text-blue-700">Solo Participant</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="font-bold text-[var(--hackhub-ink)]">Preferred Domain:</span>
                  <span>{preferredDomain || "General"}</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="font-bold text-[var(--hackhub-ink)]">Experience Level:</span>
                  <span className="capitalize">{experienceLevel}</span>
                </div>
              </div>
            )}

            <div className="flex items-center justify-between pt-4 border-t border-slate-100">
              <Button type="button" variant="outline" onClick={handleBackFromReview}>
                Back
              </Button>
              <Button onClick={handleMembers} loading={membersMut.isPending}>
                Continue
              </Button>
            </div>
          </div>
        )}

        {/* ========================================================= */}
        {/* STEP 4: CONFIRM (payment / fee checkout) */}
        {/* ========================================================= */}
        {step === "payment" && (
          <div className="space-y-5">
            <div>
              <CardTitle>Step 4 — Confirm Registration</CardTitle>
              <CardDescription>
                {h.registrationFee > 0
                  ? `This hackathon has a registration fee of ₹${h.registrationFee}.`
                  : "Review and confirm your registration."}
              </CardDescription>
            </div>

            {/* Check if Team is Already Paid (One Payment Per Team) */}
            {isTeamPaid ? (
              <div className="rounded-2xl border-2 border-emerald-500 bg-emerald-50 p-5 text-sm space-y-3">
                <div className="flex items-center gap-2 text-emerald-800 font-bold text-base">
                  <ShieldCheck className="h-5 w-5 text-emerald-600" />
                  Team Registration Fee Covered
                </div>
                <p className="text-xs text-emerald-700 leading-relaxed">
                  The registration fee for <strong>{team?.teamName || "your team"}</strong> has already been paid by your Team Leader. As a team member, you do not need to pay anything.
                </p>
                <Button
                  onClick={handleFinalize}
                  loading={finalizeMut.isPending}
                  className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-3 mt-2"
                >
                  Confirm & Complete Registration
                </Button>
              </div>
            ) : (
              <>
                {payment?.status === "failed" && (
                  <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800 flex items-start gap-2.5">
                    <AlertCircle className="h-5 w-5 text-red-600 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-semibold text-red-900">Payment Unsuccessful</p>
                      <p className="text-red-700 mt-0.5">
                        {payment.failureReason || "Your previous payment attempt was not completed. You can safely retry below."}
                      </p>
                    </div>
                  </div>
                )}

                {(!payment || payment.status === "pending" || payment.status === "failed" || payment.status === "cancelled") && (
                  <div className="space-y-5">
                    {/* Instant Online Payment Option */}
                    <div className="rounded-2xl border-3 border-[var(--hackhub-ink)] bg-gradient-to-r from-orange-50 to-amber-50 p-5 shadow-[3px_3px_0px_var(--hackhub-ink)]">
                      <div className="flex items-center justify-between mb-1.5">
                        <span className="text-xs font-bold uppercase tracking-wider text-[var(--hackhub-orange)] flex items-center gap-1.5">
                          <CreditCard className="h-4 w-4" /> Instant Online Payment (Recommended)
                        </span>
                        <Badge tone="success">Instant Verification</Badge>
                      </div>
                      <p className="text-xs text-[--color-muted] mb-3">
                        Pay securely using UPI / Card / NetBanking for instant automated verification. Covers the entire team.
                      </p>
                      <Button
                        onClick={handlePayOnline}
                        loading={onlinePaying || createOrderMut.isPending || verifyOnlineMut.isPending}
                        disabled={onlinePaying || createOrderMut.isPending || verifyOnlineMut.isPending}
                        className="w-full bg-[var(--hackhub-orange)] hover:bg-[var(--hackhub-orange)]/90 text-white font-bold py-3 text-base shadow-sm"
                      >
                        <CreditCard className="h-4 w-4 mr-1.5" /> Pay ₹{h.registrationFee} & Complete Registration
                      </Button>
                    </div>

                    <div className="relative my-2">
                      <div className="absolute inset-0 flex items-center">
                        <div className="w-full border-t border-[var(--hackhub-ink)]/20" />
                      </div>
                      <div className="relative flex justify-center text-xs uppercase font-bold text-[--color-muted]">
                        <span className="bg-white px-2">OR PAY MANUALLY VIA UPI / QR</span>
                      </div>
                    </div>

                    {/* Manual UPI Section */}
                    <div className="space-y-4 rounded-xl border border-[--color-border] p-4 bg-gray-50/50">
                      {h.paymentConfig?.qrCodeUrl && (
                        <img
                          src={h.paymentConfig.qrCodeUrl}
                          alt="Payment QR code"
                          className="mx-auto h-40 w-40 rounded-lg border border-[--color-border]"
                        />
                      )}
                      {h.paymentConfig?.upiId && (
                        <div className="flex items-center justify-center gap-2 text-sm">
                          <span className="text-[--color-muted]">UPI ID:</span>
                          <code className="rounded bg-slate-100 px-2 py-0.5">{h.paymentConfig.upiId}</code>
                          <button
                            type="button"
                            onClick={() => navigator.clipboard.writeText(h.paymentConfig?.upiId || "")}
                            className="text-[--color-primary]"
                          >
                            <Copy className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                      {h.paymentConfig?.instructions && (
                        <p className="text-center text-sm text-[--color-muted]">{h.paymentConfig.instructions}</p>
                      )}
                      <div>
                        <Label>Transaction / UTR number</Label>
                        <Input value={utr} onChange={(e) => setUtr(e.target.value)} placeholder="Enter after completing payment" />
                      </div>
                      <Button onClick={handleSubmitUtr} loading={submitPaymentMut.isPending} className="w-full">
                        Submit payment reference
                      </Button>
                    </div>
                  </div>
                )}

                {payment && payment.status === "submitted" && (
                  <div className="flex flex-col items-center gap-3 rounded-xl border border-[--color-border] p-6 text-center">
                    <Clock className="h-8 w-8 text-[--color-warning]" />
                    <p className="font-medium text-[--color-text]">Waiting for organizer verification</p>
                    <p className="text-sm text-[--color-muted]">
                      Reference submitted: <code>{payment.transactionReference}</code>. You'll be able to finalize your registration once it's verified.
                    </p>
                    <Button variant="outline" onClick={() => refetch()}>
                      Check status
                    </Button>
                  </div>
                )}

                {payment && payment.status === "rejected" && (
                  <div className="space-y-4 rounded-xl border border-[--color-danger] p-4">
                    <p className="text-sm text-[--color-danger]">Payment could not be verified: {payment.rejectionReason}</p>
                    <div>
                      <Label>Re-enter transaction / UTR number</Label>
                      <Input value={utr} onChange={(e) => setUtr(e.target.value)} />
                    </div>
                    <Button onClick={handleSubmitUtr} loading={submitPaymentMut.isPending}>
                      Resubmit
                    </Button>
                  </div>
                )}

                {payment && payment.status === "verified" && (
                  <div className="flex flex-col items-center gap-3 rounded-xl border border-[--color-success] p-6 text-center">
                    <Check className="h-8 w-8 text-[--color-success]" />
                    <p className="font-medium text-[--color-text]">Payment verified</p>
                    <Button onClick={handleFinalize} loading={finalizeMut.isPending}>
                      Finalize registration
                    </Button>
                  </div>
                )}
              </>
            )}

            <div className="flex items-center justify-between pt-4 border-t border-slate-100">
              <Button type="button" variant="outline" onClick={handleBackFromConfirm}>
                Back
              </Button>
            </div>
          </div>
        )}

        {/* ========================================================= */}
        {/* STEP 4: CONFIRMATION (review / lock in) */}
        {/* ========================================================= */}
        {step === "confirmation" && (
          <div className="space-y-5">
            <div>
              <CardTitle>Step 4 — Confirm Registration</CardTitle>
              <CardDescription>
                Review your final registration details, then lock in your spot.
              </CardDescription>
            </div>

            <div className="w-full space-y-2 rounded-xl border border-[--color-border] bg-slate-50/70 p-4 text-xs font-medium">
              <div className="flex justify-between">
                <span className="text-[--color-muted]">Participation Mode:</span>
                <span className="font-bold text-[var(--hackhub-ink)]">
                  {registration?.teamFormationMode === "individual" ? "Solo Participant" : "Existing Team"}
                </span>
              </div>
              {team && (
                <div className="flex justify-between">
                  <span className="text-[--color-muted]">Team:</span>
                  <span className="font-bold text-[var(--hackhub-ink)]">
                    {team.teamName} ({team.members.length} member{team.members.length !== 1 ? "s" : ""})
                  </span>
                </div>
              )}
              {preferredDomain && (
                <div className="flex justify-between">
                  <span className="text-[--color-muted]">Preferred Domain:</span>
                  <span className="font-bold text-[var(--hackhub-ink)]">{preferredDomain}</span>
                </div>
              )}
              {h.registrationFee > 0 && (
                <div className="flex justify-between items-center">
                  <span className="text-[--color-muted]">Payment Status:</span>
                  {isTeamPaid || payment?.status === "verified" ? (
                    <span className="text-emerald-600 font-bold flex items-center gap-1">
                      <Check className="h-3.5 w-3.5" /> Verified
                    </span>
                  ) : (
                    <span className="text-amber-600 font-bold">Pending Payment</span>
                  )}
                </div>
              )}
            </div>

            {h.registrationFee > 0 && !isTeamPaid && payment?.status !== "verified" ? (
              <div className="w-full space-y-3 mt-2">
                <Button
                  onClick={handlePayOnline}
                  loading={onlinePaying || createOrderMut.isPending || verifyOnlineMut.isPending}
                  disabled={onlinePaying || createOrderMut.isPending || verifyOnlineMut.isPending}
                  size="lg"
                  className="w-full bg-[var(--hackhub-orange)] hover:bg-[var(--hackhub-orange)]/90 text-white font-bold py-3 text-base shadow-sm"
                >
                  <CreditCard className="h-5 w-5 mr-2" />
                  Pay ₹{h.registrationFee} & Complete Registration
                </Button>
              </div>
            ) : (
              <div className="space-y-3">
                <Button onClick={handleFinalize} loading={finalizeMut.isPending} size="lg" className="w-full">
                  {finalizeMut.isPending ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
                  Complete Registration
                </Button>
              </div>
            )}

            <div className="flex items-center justify-between pt-4 border-t border-slate-100">
              <Button type="button" variant="outline" onClick={handleBackFromConfirm}>
                Back
              </Button>
            </div>
          </div>
        )}

        {/* If already finalized / done: celebration view */}
        {(step === "done" || (registration?.status === "registered" && step !== "confirmation")) && (
          <div className="flex flex-col items-center gap-4 py-6 text-center">
            <PartyPopper className="h-12 w-12 text-[var(--hackhub-orange)] animate-bounce" />
            <CardTitle className="text-2xl font-bold">Step 5 — Registration Confirmed!</CardTitle>
            <CardDescription className="max-w-md">
              You are officially registered for <strong>{h.title}</strong>. Your workspace is ready.
            </CardDescription>
            <div className="pt-2">
              <Button
                onClick={() => navigate(`/student/hackathons/${hackathonId}/workspace`, { replace: true })}
                size="lg"
                className="font-bold"
              >
                Go to Hackathon Workspace
              </Button>
            </div>
          </div>
        )}
      </Card>

      {/* Dialog for Joining with 6-Digit Code */}
      <Dialog
        open={showJoinCodeModal}
        onClose={() => !joinByCodeMut.isPending && !validateCodeMut.isPending && setShowJoinCodeModal(false)}
        title="Join Team with 6-Digit Code"
      >
        <div className="space-y-4 p-1">
          <p className="text-xs text-[--color-muted]">
            Enter the 6-digit invite code provided by your team leader to verify the team and join their roster.
          </p>

          <div>
            <Label className="text-xs font-bold uppercase tracking-wider text-[var(--hackhub-ink)]">
              6-Digit Team Invite Code
            </Label>
            <div className="mt-1 flex gap-2">
              <Input
                value={joinCodeInput}
                onChange={(e) => {
                  const val = e.target.value.replace(/\D/g, "").slice(0, 6);
                  setJoinCodeInput(val);
                  setValidatedTeam(null);
                  setJoinCodeError(null);
                  if (val.length === 6) {
                    handleValidateCode(val);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    if (joinCodeInput.length === 6) {
                      handleValidateCode();
                    }
                  }
                }}
                placeholder="e.g. 004812"
                className="text-center font-mono tracking-widest text-lg font-bold"
                maxLength={6}
                autoFocus
              />
              <Button
                type="button"
                variant="outline"
                onClick={() => handleValidateCode()}
                disabled={validateCodeMut.isPending || joinCodeInput.length !== 6}
                className="shrink-0 font-bold text-xs"
              >
                {validateCodeMut.isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  "Verify"
                )}
              </Button>
            </div>
            <p className="text-[11px] text-[--color-muted] mt-1">
              Preserves leading zeroes (e.g. 004812). Enter all 6 numeric digits.
            </p>
          </div>

          {/* Validation Error Alert */}
          {joinCodeError && (
            <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-900 flex items-start gap-2">
              <AlertCircle className="h-4 w-4 text-red-600 shrink-0 mt-0.5" />
              <div className="leading-relaxed font-medium">
                {joinCodeError}
              </div>
            </div>
          )}

          {/* Validated Team Preview Card */}
          {validatedTeam && (
            <div className="rounded-xl border-2 border-emerald-300 bg-emerald-50/70 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-emerald-800 font-bold text-xs uppercase tracking-wider">
                  <ShieldCheck className="h-4 w-4 text-emerald-600" />
                  <span>Team Found & Verified</span>
                </div>
                <Badge tone="success" className="text-[10px]">
                  Available to Join
                </Badge>
              </div>

              <div className="bg-white rounded-lg p-3 border border-emerald-200 space-y-1.5 text-xs">
                <div className="flex justify-between items-center">
                  <span className="text-[--color-muted] font-medium">Team Name:</span>
                  <span className="font-bold text-[var(--hackhub-ink)] text-sm">{validatedTeam.teamName}</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-[--color-muted] font-medium">Team Leader:</span>
                  <span className="font-semibold text-slate-800">{validatedTeam.leaderName}</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-[--color-muted] font-medium">Current Roster:</span>
                  <span className="font-bold text-emerald-700">
                    {validatedTeam.memberCount} / {validatedTeam.maxTeamSize} Members
                  </span>
                </div>
                {validatedTeam.description && (
                  <div className="pt-1 border-t border-slate-100 text-[11px] text-[--color-muted]">
                    "{validatedTeam.description}"
                  </div>
                )}
              </div>

              <p className="text-xs text-emerald-950 font-medium">
                Do you want to join <strong>{validatedTeam.teamName}</strong>? Your membership will be confirmed and you will continue to Skills & Preferences.
              </p>
            </div>
          )}

          <div className="flex justify-end gap-2.5 pt-2">
            <Button
              type="button"
              variant="outline"
              disabled={joinByCodeMut.isPending || validateCodeMut.isPending}
              onClick={() => setShowJoinCodeModal(false)}
              className="text-xs font-bold"
            >
              Cancel
            </Button>
            {validatedTeam ? (
              <Button
                type="button"
                disabled={joinByCodeMut.isPending}
                onClick={handleConfirmJoin}
                className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs gap-1.5 shadow-sm"
              >
                {joinByCodeMut.isPending ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" /> Joining...
                  </>
                ) : (
                  <>
                    <Check className="h-3.5 w-3.5" /> Confirm & Join Team
                  </>
                )}
              </Button>
            ) : (
              <Button
                type="button"
                disabled={validateCodeMut.isPending || joinCodeInput.trim().length !== 6}
                onClick={() => handleValidateCode()}
                className="bg-[var(--hackhub-orange)] hover:bg-[var(--hackhub-orange)]/90 text-white font-bold text-xs gap-1.5"
              >
                {validateCodeMut.isPending ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" /> Verifying...
                  </>
                ) : (
                  <>
                    <Key className="h-3.5 w-3.5" /> Verify Code
                  </>
                )}
              </Button>
            )}
          </div>
        </div>
      </Dialog>
    </div>
  );
}
