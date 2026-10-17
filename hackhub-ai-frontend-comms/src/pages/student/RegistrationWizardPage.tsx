// =============================================
// HackHub AI — Registration Wizard Page
// =============================================
// Implements the multi-step registration flow (spec
// section 7). Replaces the old one-click "Register"
// button. Steps:
//
//   1. Team formation choice
//   2. Team details        (existing_team only)
//   3. Team members         (existing_team only)
//   4. Skills / preferences
//   5. Payment (QR + UTR)   (only if fee > 0)
//   6. Confirmation
//
// The wizard resumes from wherever the student left
// off, using registration.currentStep from the backend
// as the source of truth.
// =============================================
import { useEffect, useState } from "react";
import { useParams, useNavigate, Link } from "react-router-dom";
import { ArrowLeft, Check, Users, User, Copy, Loader2, PartyPopper, Clock, CreditCard, AlertCircle } from "lucide-react";
import { Card, CardTitle, CardDescription } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/Textarea";
import { Label } from "@/components/ui/Label";
import { Spinner } from "@/components/ui/Spinner";
import { ErrorState } from "@/components/ui/ErrorState";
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
  useSetSkills,
  useInitiatePayment,
  useSubmitPayment,
  useFinalizeRegistration,
} from "@/hooks/useRegistrationWizard";
import { useToast } from "@/hooks/useToast";
import type { RegistrationStep } from "@/types";

const STEP_ORDER: RegistrationStep[] = ["team_choice", "team_details", "members", "skills", "payment", "confirmation", "done"];

function StepDots({ steps, current }: { steps: RegistrationStep[]; current: RegistrationStep }) {
  const currentIdx = STEP_ORDER.indexOf(current);
  return (
    <div className="flex items-center gap-2">
      {steps.map((s, i) => {
        const idx = STEP_ORDER.indexOf(s);
        const done = idx < currentIdx;
        const active = s === current;
        return (
          <div key={s} className="flex items-center gap-2">
            <div
              className={`flex h-7 w-7 items-center justify-center rounded-full text-xs font-semibold ${
                done
                  ? "bg-[--color-success] text-white"
                  : active
                  ? "bg-[--color-primary] text-white"
                  : "bg-slate-100 text-[--color-muted]"
              }`}
            >
              {done ? <Check className="h-3.5 w-3.5" /> : i + 1}
            </div>
            {i < steps.length - 1 && <div className={`h-0.5 w-6 ${done ? "bg-[--color-success]" : "bg-slate-200"}`} />}
          </div>
        );
      })}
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
  const skillsMut = useSetSkills(hackathonId);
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
  const [skills, setSkillsList] = useState<string[]>([]);
  const [techPrefs, setTechPrefs] = useState<string[]>([]);
  const [domainInterests, setDomainInterests] = useState<string[]>([]);
  const [utr, setUtr] = useState("");

  const registration = wState?.registration ?? null;
  const team = wState?.team ?? null;
  const payment = wState?.payment ?? null;

  // Start (or resume) the wizard on first load if no
  // registration exists yet for this student+hackathon.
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

  // Auto-select individual mode for individual hackathons (min=max=1).
  // MUST be placed before early returns to satisfy Rules of Hooks.
  const h = hData?.hackathon;
  const isIndividualHackathon = h ? h.minTeamSize === 1 && h.maxTeamSize === 1 : false;
  const step = registration?.currentStep ?? "team_choice";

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

  if (registration?.status === "registered") {
    navigate(`/student/hackathons/${hackathonId}`, { replace: true });
    return null;
  }

  const visibleSteps: RegistrationStep[] =
    isIndividualHackathon || registration?.teamFormationMode === "individual"
      ? ([...(isIndividualHackathon ? [] : ["team_choice" as const]), "skills", ...(h.registrationFee > 0 ? (["payment"] as const) : []), "confirmation"] as RegistrationStep[])
      : (["team_choice", "team_details", "members", "skills", ...(h.registrationFee > 0 ? (["payment"] as const) : []), "confirmation"] as RegistrationStep[]);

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

  const handleMembers = async () => {
    try {
      const result = await membersMut.mutateAsync(memberEmails);
      if (result.unresolvedInvites?.length) {
        toast(
          `These emails don't have a HackHub student account yet, so they weren't added: ${result.unresolvedInvites.join(", ")}`,
          "info"
        );
      }
      refetch();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to save members", "error");
    }
  };

  const handleSkills = async () => {
    try {
      await skillsMut.mutateAsync({ skills, technologyPreferences: techPrefs, domainInterests });
      refetch();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to save skills", "error");
    }
  };

  const handleInitiatePayment = async () => {
    try {
      await initiatePaymentMut.mutateAsync();
      refetch();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to start payment", "error");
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
      const rzpKey = order.keyId || order.key_id || import.meta.env.VITE_RAZORPAY_KEY_ID || "";
      const orderId = order.orderId || order.order_id || "";
      if (!orderId) {
        throw new Error("Payment order could not be created by the server. Please try again.");
      }

      // Ensure amount is in paise (1 INR = 100 paise)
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

      // Auto-finalize registration once payment is confirmed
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
        toast("Payment cancelled by user. Your registration details remain saved, and you can retry anytime.", "info");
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
      toast("Registration completed! Welcome aboard.", "success");
      navigate(`/student/hackathons/${hackathonId}`, { replace: true });
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to finalize registration", "error");
    }
  };

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <Link to={`/student/hackathons/${hackathonId}`} className="flex items-center gap-1.5 text-sm font-medium text-[--color-muted] hover:text-[--color-text]">
        <ArrowLeft className="h-4 w-4" /> Back to hackathon
      </Link>

      <Card className="p-6">
        <div className="mb-6">
          <p className="text-sm text-[--color-muted]">Registering for</p>
          <h1 className="text-xl font-bold text-[--color-text]">{h.title}</h1>
        </div>

        <div className="mb-8 flex justify-center">
          <StepDots steps={visibleSteps} current={step} />
        </div>

        {/* STEP 1 — Team choice */}
        {step === "team_choice" && (
          <div className="space-y-4">
            {isIndividualHackathon ? (
              <>
                <CardTitle>Individual Hackathon</CardTitle>
                <CardDescription>This is an individual hackathon — no team formation required. Setting up your registration...</CardDescription>
                <Spinner label="Configuring..." />
              </>
            ) : (
              <>
                <CardTitle>Do you already have a team?</CardTitle>
                <CardDescription>Choose how you'd like to participate in this hackathon.</CardDescription>
                <div className="grid gap-3 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => handleTeamChoice("existing_team")}
                    disabled={teamChoiceMut.isPending || !h.teamFormationModes.includes("existing_team")}
                    className="flex flex-col items-start gap-2 rounded-xl border border-[--color-border] p-4 text-left transition-colors hover:border-[--color-primary] hover:bg-[--color-primary-light] disabled:opacity-40"
                  >
                    <Users className="h-5 w-5 text-[--color-primary]" />
                    <span className="font-semibold text-[--color-text]">I already have a team</span>
                    <span className="text-sm text-[--color-muted]">Create your team and invite members ({h.minTeamSize}-{h.maxTeamSize} people).</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleTeamChoice("individual")}
                    disabled={teamChoiceMut.isPending || !h.teamFormationModes.includes("individual_ai")}
                    className="flex flex-col items-start gap-2 rounded-xl border border-[--color-border] p-4 text-left transition-colors hover:border-[--color-primary] hover:bg-[--color-primary-light] disabled:opacity-40"
                  >
                    <User className="h-5 w-5 text-[--color-primary]" />
                    <span className="font-semibold text-[--color-text]">I'm registering solo</span>
                    <span className="text-sm text-[--color-muted]">Tell us your skills — our AI will match you into a balanced team.</span>
                  </button>
                </div>
                {teamChoiceMut.isPending && <Spinner label="Saving..." />}
              </>
            )}
          </div>
        )}

        {/* STEP 2 — Team details */}
        {step === "team_details" && (
          <div className="space-y-4">
            <CardTitle>Team details</CardTitle>
            <div>
              <Label>Team name</Label>
              <Input value={teamName} onChange={(e) => setTeamName(e.target.value)} placeholder="e.g. The Debuggers" />
            </div>
            <div>
              <Label>Description (optional)</Label>
              <Textarea value={teamDescription} onChange={(e) => setTeamDescription(e.target.value)} placeholder="A short blurb about your team" />
            </div>
            <Button onClick={handleTeamDetails} loading={teamDetailsMut.isPending}>
              Continue
            </Button>
          </div>
        )}

        {/* STEP 3 — Members */}
        {step === "members" && (
          <div className="space-y-4">
            <CardTitle>Add teammates</CardTitle>
            <CardDescription>
              Add up to {h.maxTeamSize - 1} more members by email (you're already included). Each teammate needs an existing HackHub student account.
            </CardDescription>
            <TagInput value={memberEmails} onChange={setMemberEmails} placeholder="teammate@email.com" />
            <Button onClick={handleMembers} loading={membersMut.isPending}>
              Continue
            </Button>
          </div>
        )}

        {/* STEP 4 — Skills */}
        {step === "skills" && (
          <div className="space-y-4">
            <CardTitle>Skills & preferences</CardTitle>
            <CardDescription>
              {registration?.teamFormationMode === "individual"
                ? "This helps our AI match you with teammates and a well-suited problem statement."
                : "This helps with problem allocation for your team."}
            </CardDescription>
            <div>
              <Label>Skills</Label>
              <TagInput value={skills} onChange={setSkillsList} placeholder="e.g. React, Python" />
            </div>
            <div>
              <Label>Technology preferences</Label>
              <TagInput value={techPrefs} onChange={setTechPrefs} placeholder="e.g. Node.js, Flutter" />
            </div>
            <div>
              <Label>Domain interests</Label>
              <TagInput value={domainInterests} onChange={setDomainInterests} placeholder="e.g. Healthcare, FinTech" />
            </div>
            <Button onClick={handleSkills} loading={skillsMut.isPending}>
              Continue
            </Button>
          </div>
        )}

        {/* STEP 5 — Payment */}
        {step === "payment" && (
          <div className="space-y-4">
            <CardTitle>Registration fee</CardTitle>
            <CardDescription>This hackathon has a registration fee of ₹{h.registrationFee}.</CardDescription>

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
                <div className="rounded-2xl border-3 border-[var(--hackhub-ink)] bg-gradient-to-r from-orange-50 to-amber-50 p-4 shadow-[3px_3px_0px_var(--hackhub-ink)]">
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-xs font-bold uppercase tracking-wider text-[var(--hackhub-orange)] flex items-center gap-1.5">
                      <CreditCard className="h-4 w-4" /> Instant Online Payment (Recommended)
                    </span>
                    <Badge tone="success">Instant Verification</Badge>
                  </div>
                  <p className="text-xs text-[--color-muted] mb-3">
                    Pay securely using UPI / Card / NetBanking for instant automated verification without waiting for organizer approval.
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
                    <img src={h.paymentConfig.qrCodeUrl} alt="Payment QR code" className="mx-auto h-40 w-40 rounded-lg border border-[--color-border]" />
                  )}
                  {h.paymentConfig?.upiId && (
                    <div className="flex items-center justify-center gap-2 text-sm">
                      <span className="text-[--color-muted]">UPI ID:</span>
                      <code className="rounded bg-slate-100 px-2 py-0.5">{h.paymentConfig.upiId}</code>
                      <button type="button" onClick={() => navigator.clipboard.writeText(h.paymentConfig.upiId)} className="text-[--color-primary]">
                        <Copy className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                  {h.paymentConfig?.instructions && <p className="text-center text-sm text-[--color-muted]">{h.paymentConfig.instructions}</p>}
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
          </div>
        )}

        {/* STEP 6 — Confirmation */}
        {step === "confirmation" && (
          <div className="flex flex-col items-center gap-4 py-4 text-center">
            <PartyPopper className="h-10 w-10 text-[--color-primary]" />
            <CardTitle>Ready to complete your registration</CardTitle>
            <CardDescription>Review your details, then finalize to lock in your spot.</CardDescription>
            <div className="w-full space-y-1 rounded-xl border border-[--color-border] p-4 text-left text-sm">
              <p>
                <span className="text-[--color-muted]">Mode:</span>{" "}
                {registration?.teamFormationMode === "individual" ? "AI-formed team" : "Existing team"}
              </p>
              {team && (
                <p>
                  <span className="text-[--color-muted]">Team:</span> {team.teamName} ({team.members.length} member{team.members.length !== 1 ? "s" : ""})
                </p>
              )}
              {h.registrationFee > 0 && (
                <p>
                  <span className="text-[--color-muted]">Payment:</span>{" "}
                  {payment?.status === "verified" ? (
                    <span className="text-emerald-600 font-semibold">Verified</span>
                  ) : (
                    <span className="text-amber-600 font-semibold">Pending Payment</span>
                  )}
                </p>
              )}
            </div>

            {h.registrationFee > 0 && payment?.status !== "verified" ? (
              <div className="w-full space-y-3 mt-2">
                {payment?.status === "failed" && (
                  <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800 text-left flex items-start gap-2.5">
                    <AlertCircle className="h-5 w-5 text-red-600 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-semibold text-red-900">Payment Unsuccessful</p>
                      <p className="text-red-700 mt-0.5">
                        {payment.failureReason || "Your previous payment attempt was not completed. You can safely retry below."}
                      </p>
                    </div>
                  </div>
                )}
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
              <Button onClick={handleFinalize} loading={finalizeMut.isPending} size="lg" className="w-full">
                {finalizeMut.isPending ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
                Complete registration
              </Button>
            )}
          </div>
        )}
      </Card>
    </div>
  );
}
