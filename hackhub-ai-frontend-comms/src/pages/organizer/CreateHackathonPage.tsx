import { useState } from "react";
import { useNavigate, Link } from "react-router-dom";
import { ArrowLeft, Plus, X, Sparkles, ChevronRight, ChevronLeft, Check } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/Textarea";
import { Label } from "@/components/ui/Label";
import { useCreateHackathon } from "@/hooks/useHackathons";
import { useToast } from "@/hooks/useToast";
import { DEFAULT_TIMEZONE, fromLocalDateTimeInput, toLocalDateTimeInput } from "@/lib/utils";
import { HackathonType, HACKATHON_TYPE_CONFIGS, type AllocationStrategy } from "@/types";

function toLocalInputValue(d: Date) {
  return toLocalDateTimeInput(d, DEFAULT_TIMEZONE);
}

const STEPS = [
  "Basic Info",
  "Schedule",
  "Registration",
  "Hackathon Type",
  "Settings",
  "Review & Create"
];

export function CreateHackathonPage() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const createMut = useCreateHackathon();

  const [step, setStep] = useState(1);

  // --- Basic details ---
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [rules, setRules] = useState<string[]>([]);
  const [ruleDraft, setRuleDraft] = useState("");

  // --- Registration configuration ---
  const now = new Date();
  const [registrationStartAt, setRegistrationStartAt] = useState(toLocalInputValue(now));
  const [registrationDeadline, setRegistrationDeadline] = useState(
    toLocalInputValue(new Date(now.getTime() + 7 * 86400000))
  );
  const [maxRegistrations, setMaxRegistrations] = useState(100);
  const [registrationFee, setRegistrationFee] = useState(0);
  const [upiId, setUpiId] = useState("");
  const [paymentInstructions, setPaymentInstructions] = useState("");
  const [qrCodeUrl, setQrCodeUrl] = useState("");

  // --- Team configuration ---
  const [minTeamSize, setMinTeamSize] = useState(2);
  const [maxTeamSize, setMaxTeamSize] = useState(4);
  const [allowExistingTeam, setAllowExistingTeam] = useState(true);
  const [allowIndividualAI, setAllowIndividualAI] = useState(true);

  // --- Hackathon dates ---
  const [hackathonStart, setHackathonStart] = useState(
    toLocalInputValue(new Date(now.getTime() + 9 * 86400000))
  );
  const [hackathonEnd, setHackathonEnd] = useState(
    toLocalInputValue(new Date(now.getTime() + 11 * 86400000))
  );

  // --- Hackathon Type & Delivery Mode ---
  const [hackathonType, setHackathonType] = useState<HackathonType>("full_stack");
  const [deliveryMode, setDeliveryMode] = useState<"online" | "offline" | "hybrid">("online");
  const [evaluationStrategy, setEvaluationStrategy] = useState<"manual" | "ai_assisted" | "hybrid">("ai_assisted");

  // --- Physical Venue Configuration (for Offline & Hybrid) ---
  const [venue, setVenue] = useState("");
  const [venueAddress, setVenueAddress] = useState("");
  const [venueCity, setVenueCity] = useState("");
  const [venueInstructions, setVenueInstructions] = useState("");
  const [roundModes, setRoundModes] = useState<Record<number, "online" | "offline">>({});

  // Helper for effective mode per round
  const getRoundEffectiveMode = (roundNumber: number): "online" | "offline" => {
    if (deliveryMode === "offline") return "offline";
    if (deliveryMode === "online") return "online";
    return roundModes[roundNumber] || "online";
  };

  // --- Evaluation configuration ---
  const [problemAllocationStrategy, setProblemAllocationStrategy] = useState<AllocationStrategy>("ai_powered"); 
  const [problemEvaluationStrategy, setProblemEvaluationStrategy] = useState<'ai_only' | 'judge_only' | 'hybrid'>('hybrid');

  const addRule = () => {
    const v = ruleDraft.trim();
    if (v) setRules([...rules, v]);
    setRuleDraft("");
  };

  const handleNext = () => setStep((s) => Math.min(STEPS.length, s + 1));
  const handleBack = () => setStep((s) => Math.max(1, s - 1));

  const handleSubmit = async () => {
    if (!title.trim()) return toast("Title is required", "error");
    if (!allowExistingTeam && !allowIndividualAI) {
      return toast("Allow at least one team formation mode", "error");
    }

    if (deliveryMode === "offline" && !venue.trim()) {
      return toast("Please specify the physical venue name for offline hackathon", "error");
    }

    const teamFormationModes = [
      ...(allowExistingTeam ? (["existing_team"] as const) : []),
      ...(allowIndividualAI ? (["individual_ai"] as const) : []),
    ];

    try {
      const regStartIso = fromLocalDateTimeInput(registrationStartAt, DEFAULT_TIMEZONE);
      const regEndIso = fromLocalDateTimeInput(registrationDeadline, DEFAULT_TIMEZONE);
      if (!regStartIso || !regEndIso) {
        return toast("Please enter valid registration start and deadline dates", "error");
      }
      const hackStartIso = hackathonStart ? fromLocalDateTimeInput(hackathonStart, DEFAULT_TIMEZONE) : null;
      const hackEndIso = hackathonEnd ? fromLocalDateTimeInput(hackathonEnd, DEFAULT_TIMEZONE) : null;

      const result = await createMut.mutateAsync({
        title,
        description,
        rules,
        minTeamSize,
        maxTeamSize,
        maxRegistrations,
        registrationStartAt: regStartIso,
        registrationDeadline: regEndIso,
        hackathonStart: hackStartIso,
        hackathonEnd: hackEndIso,
        timezone: DEFAULT_TIMEZONE,
        numberOfRounds: HACKATHON_TYPE_CONFIGS[hackathonType].rounds.length,
        hackathonType,
        deliveryMode,
        evaluationStrategy,
        venue: venue.trim(),
        physicalEventDetails: (venue || venueAddress || venueCity || venueInstructions) ? {
          venueName: venue.trim(),
          address: venueAddress.trim(),
          city: venueCity.trim(),
          instructions: venueInstructions.trim(),
        } : undefined,
        roundModes: deliveryMode === "hybrid" ? roundModes : undefined,
        problemAllocationStrategy,
        problemEvaluationStrategy,
        registrationFee,
        paymentConfig: registrationFee > 0 ? { upiId, instructions: paymentInstructions, qrCodeUrl } : undefined,
        teamFormationModes,
      });
      toast("Hackathon created. Add problems to the bank next.", "success");
      navigate(`/organizer/hackathons/${result.hackathon._id}`);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to create hackathon", "error");
    }
  };

  return (
    <div className="min-h-screen bg-[var(--hackhub-cream)] pb-20">
      {/* Warm cartoon header */}
      <div className="relative overflow-hidden bg-[var(--hackhub-orange)] pb-32 pt-12 border-b-3 border-[var(--hackhub-ink)]">
        <div className="mx-auto max-w-3xl px-6 relative z-10">
          <Link to="/organizer" className="inline-flex items-center gap-1.5 text-sm font-bold text-white/80 transition-colors hover:text-white mb-6">
            <ArrowLeft className="h-4 w-4" /> Back to dashboard
          </Link>
          <h1 className="text-3xl font-bold tracking-tight text-white font-[var(--font-display)]">Create a hackathon</h1>
          <p className="mt-2 text-white/80 max-w-xl">
            Configure your event settings. You can add problem statements separately to the Problem Bank once your hackathon is created.
          </p>
        </div>
        
        {/* Decorative elements */}
        <div className="absolute right-10 top-20 text-white/15 text-8xl font-[var(--font-display)] select-none pointer-events-none">✦</div>
        <div className="absolute left-20 bottom-10 text-white/15 text-4xl select-none pointer-events-none">✦</div>
      </div>

      <div className="mx-auto -mt-24 max-w-3xl px-6 relative z-20">
        <div className="border-3 border-[var(--hackhub-ink)] rounded-[24px] shadow-[0_8px_0_var(--hackhub-ink)] bg-white overflow-hidden">
          {/* Progress Indicator */}
          <div className="flex items-center justify-between border-b-2 border-[var(--hackhub-ink)]/10 bg-[var(--hackhub-cream)] px-6 py-4">
            {STEPS.map((stepName, idx) => {
              const num = idx + 1;
              const isActive = step === num;
              const isPast = step > num;
              return (
                <div key={stepName} className="flex flex-col items-center gap-1.5">
                  <div className={`flex h-8 w-8 items-center justify-center rounded-full text-sm font-bold transition-all border-3 border-[var(--hackhub-ink)] ${isActive ? 'bg-[var(--hackhub-orange)] text-white shadow-[0_3px_0_var(--hackhub-ink)]' : isPast ? 'bg-[var(--hackhub-green)] text-[var(--hackhub-ink)]' : 'bg-white text-[var(--hackhub-ink)]/30'}`}>
                    {isPast ? <Check className="h-4 w-4" /> : num}
                  </div>
                  <span className={`text-[10px] sm:text-xs font-bold hidden sm:block ${isActive ? 'text-[var(--hackhub-orange)]' : isPast ? 'text-[var(--hackhub-ink)]/70' : 'text-[var(--hackhub-ink)]/30'}`}>
                    {stepName}
                  </span>
                </div>
              );
            })}
          </div>

          <div className="p-8">
            <AnimatePresence mode="wait">
              <motion.div
                key={step}
                initial={{ opacity: 0, x: 20 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -20 }}
                transition={{ duration: 0.2, ease: [0.16, 0.84, 0.24, 1] }}
                className="space-y-6 min-h-[320px]"
              >
                {step === 1 && (
                  <div className="space-y-5">
                    <h2 className="text-xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">Basic Info</h2>
                    <div className="space-y-4">
                      <div>
                        <Label>Title</Label>
                        <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. HackHub Winter 2026" className="mt-1.5" />
                      </div>
                      <div>
                        <Label>Description (optional)</Label>
                        <Textarea
                          value={description}
                          onChange={(e) => setDescription(e.target.value)}
                          placeholder="A general overview of the event - theme, audience, what to expect."
                          className="mt-1.5 h-32"
                        />
                      </div>
                      <div>
                        <Label>Rules</Label>
                        <div className="mt-1.5 flex gap-2">
                          <Input
                            value={ruleDraft}
                            onChange={(e) => setRuleDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                addRule();
                              }
                            }}
                            placeholder="e.g. Teams must use only listed technologies"
                          />
                          <Button type="button" variant="outline" onClick={addRule}>
                            <Plus className="h-4 w-4" />
                          </Button>
                        </div>
                        {rules.length > 0 && (
                          <ul className="mt-3 space-y-2">
                            {rules.map((r, i) => (
                              <li key={i} className="flex items-center justify-between rounded-2xl border-2 border-[var(--hackhub-ink)] bg-[var(--hackhub-cream)] px-3 py-2 text-sm font-medium">
                                {r}
                                <button type="button" onClick={() => setRules(rules.filter((_, idx) => idx !== i))} className="text-[var(--hackhub-ink)]/40 hover:text-[var(--hackhub-red)]">
                                  <X className="h-4 w-4" />
                                </button>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {step === 2 && (
                  <div className="space-y-5">
                    <h2 className="text-xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">Schedule</h2>
                    <div className="space-y-4">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                          <Label>Registration opens</Label>
                          <Input type="datetime-local" value={registrationStartAt} onChange={(e) => setRegistrationStartAt(e.target.value)} className="mt-1.5" />
                        </div>
                        <div>
                          <Label>Registration closes</Label>
                          <Input type="datetime-local" value={registrationDeadline} onChange={(e) => setRegistrationDeadline(e.target.value)} className="mt-1.5" />
                        </div>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                          <Label>Hackathon starts</Label>
                          <Input type="datetime-local" value={hackathonStart} onChange={(e) => setHackathonStart(e.target.value)} className="mt-1.5" />
                        </div>
                        <div>
                          <Label>Hackathon ends</Label>
                          <Input type="datetime-local" value={hackathonEnd} onChange={(e) => setHackathonEnd(e.target.value)} className="mt-1.5" />
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {step === 3 && (
                  <div className="space-y-5">
                    <h2 className="text-xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">Registration & Teams</h2>
                    <div className="space-y-4">
                      <div>
                        <Label>Max registrations</Label>
                        <Input type="number" min={1} value={maxRegistrations} onChange={(e) => setMaxRegistrations(Number(e.target.value))} className="mt-1.5" />
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                          <Label>Min team size</Label>
                          <Input type="number" min={1} value={minTeamSize} onChange={(e) => setMinTeamSize(Number(e.target.value))} className="mt-1.5" />
                        </div>
                        <div>
                          <Label>Max team size</Label>
                          <Input type="number" min={1} value={maxTeamSize} onChange={(e) => setMaxTeamSize(Number(e.target.value))} className="mt-1.5" />
                        </div>
                      </div>
                      
                      <div className="rounded-2xl border-2 border-[var(--hackhub-ink)] bg-[var(--hackhub-cream)] p-4 space-y-3">
                        <Label className="text-base">Team Formation Modes</Label>
                        <label className="flex items-center gap-3 text-sm text-[var(--hackhub-ink)] cursor-pointer font-medium">
                          <input type="checkbox" checked={allowExistingTeam} onChange={(e) => setAllowExistingTeam(e.target.checked)} className="h-4 w-4 rounded border-[var(--hackhub-ink)] text-[var(--hackhub-orange)] focus:ring-[var(--hackhub-orange)]" />
                          Allow students to bring their own team
                        </label>
                        <label className="flex items-center gap-3 text-sm text-[var(--hackhub-ink)] cursor-pointer font-medium">
                          <input type="checkbox" checked={allowIndividualAI} onChange={(e) => setAllowIndividualAI(e.target.checked)} className="h-4 w-4 rounded border-[var(--hackhub-ink)] text-[var(--hackhub-orange)] focus:ring-[var(--hackhub-orange)]" />
                          Allow solo registration with AI team formation
                        </label>
                      </div>

                      <div className="space-y-3 pt-2">
                        <Label>Registration fee (in rupees, 0 = free)</Label>
                        <Input type="number" min={0} value={registrationFee} onChange={(e) => setRegistrationFee(Number(e.target.value))} />
                        
                        {registrationFee > 0 && (
                          <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} className="grid grid-cols-1 sm:grid-cols-2 gap-4 rounded-2xl border-2 border-[var(--hackhub-ink)] bg-[var(--hackhub-blue)]/10 p-4">
                            <div>
                              <Label>UPI ID</Label>
                              <Input value={upiId} onChange={(e) => setUpiId(e.target.value)} placeholder="you@upi" className="mt-1.5" />
                            </div>
                            <div>
                              <Label>QR Code URL (image link)</Label>
                              <Input value={qrCodeUrl} onChange={(e) => setQrCodeUrl(e.target.value)} placeholder="https://example.com/qr.png" className="mt-1.5" />
                            </div>
                            <div>
                              <Label>Payment instructions</Label>
                              <Input value={paymentInstructions} onChange={(e) => setPaymentInstructions(e.target.value)} placeholder="Pay via UPI and enter the UTR" className="mt-1.5" />
                            </div>
                          </motion.div>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {step === 4 && (
                  <div className="space-y-5">
                    <h2 className="text-xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">Hackathon Type</h2>
                    <p className="text-sm text-[var(--hackhub-ink)]/70">Select the type of hackathon to pre-configure the evaluation structure.</p>
                    
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      {(Object.keys(HACKATHON_TYPE_CONFIGS) as HackathonType[]).map((type) => {
                        const config = HACKATHON_TYPE_CONFIGS[type];
                        const isSelected = hackathonType === type;
                        return (
                          <div 
                            key={type}
                            onClick={() => {
                              setHackathonType(type);
                            }}
                            className={`cursor-pointer p-4 rounded-2xl border-2 transition-all ${
                              isSelected ? "border-[var(--hackhub-orange)] bg-[var(--hackhub-orange)]/10 ring-2 ring-[var(--hackhub-orange)]/50" : "border-[var(--hackhub-ink)]/20 hover:border-[var(--hackhub-ink)]/50"
                            }`}
                          >
                            <h3 className="font-bold text-[var(--hackhub-ink)]">{config.label}</h3>
                            <p className="text-xs text-[var(--hackhub-ink)]/60 mt-2">{config.description}</p>
                            <div className="mt-3 inline-flex items-center rounded-full bg-black/5 px-2 py-1 text-[10px] font-medium text-black/70">
                              {config.rounds.length} {config.rounds.length === 1 ? 'Round' : 'Rounds'}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* Delivery Mode Selection */}
                    <div className="mt-6">
                      <h3 className="font-bold text-sm text-[var(--hackhub-ink)] mb-2">Delivery Mode</h3>
                      <p className="text-xs text-[var(--hackhub-ink)]/70 mb-3">
                        Choose whether this event operates online via AI evaluation, at a physical venue with manual judging, or hybrid with round-level control.
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        {[
                          { mode: "online" as const, title: "Online", desc: "Remote submissions & automated AI agent evaluation" },
                          { mode: "offline" as const, title: "Offline", desc: "On-site venue with manual judge evaluation & score entry" },
                          { mode: "hybrid" as const, title: "Hybrid", desc: "Organizer-selected Online or Offline workflow per round" },
                        ].map((item) => (
                          <div
                            key={item.mode}
                            onClick={() => setDeliveryMode(item.mode)}
                            className={`cursor-pointer p-3.5 rounded-xl border-2 transition-all ${
                              deliveryMode === item.mode
                                ? "border-[var(--hackhub-orange)] bg-[var(--hackhub-orange)]/10 ring-2 ring-[var(--hackhub-orange)]/40"
                                : "border-[var(--hackhub-ink)]/20 hover:border-[var(--hackhub-ink)]/40 bg-white"
                            }`}
                          >
                            <span className="font-bold text-xs uppercase tracking-wider text-[var(--hackhub-ink)]">{item.title}</span>
                            <p className="text-[11px] text-[var(--hackhub-ink)]/60 mt-1">{item.desc}</p>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Physical Venue Details (Required for Offline, Optional for Hybrid) */}
                    {(deliveryMode === "offline" || deliveryMode === "hybrid") && (
                      <div className="mt-5 p-4 rounded-xl border-2 border-[var(--hackhub-ink)]/15 bg-white space-y-3">
                        <div className="flex items-center justify-between">
                          <h4 className="font-bold text-xs uppercase tracking-wider text-[var(--hackhub-ink)]">
                            Physical Venue & Attendance Details {deliveryMode === "offline" && <span className="text-rose-600">*</span>}
                          </h4>
                          <span className="text-[10px] font-semibold text-slate-500">
                            {deliveryMode === "offline" ? "Required for In-Person Event" : "Optional for Hybrid In-Person Rounds"}
                          </span>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <Label htmlFor="venueName" className="text-xs">Venue / Campus Name {deliveryMode === "offline" && "*"}</Label>
                            <Input
                              id="venueName"
                              placeholder="e.g. Main Auditorium, Tech Innovation Hub"
                              value={venue}
                              onChange={(e) => setVenue(e.target.value)}
                              className="mt-1 text-xs"
                            />
                          </div>
                          <div>
                            <Label htmlFor="venueCity" className="text-xs">City</Label>
                            <Input
                              id="venueCity"
                              placeholder="e.g. San Francisco, CA"
                              value={venueCity}
                              onChange={(e) => setVenueCity(e.target.value)}
                              className="mt-1 text-xs"
                            />
                          </div>
                        </div>
                        <div>
                          <Label htmlFor="venueAddress" className="text-xs">Address</Label>
                          <Input
                            id="venueAddress"
                            placeholder="e.g. 500 Innovation Boulevard, 3rd Floor"
                            value={venueAddress}
                            onChange={(e) => setVenueAddress(e.target.value)}
                            className="mt-1 text-xs"
                          />
                        </div>
                        <div>
                          <Label htmlFor="venueInstructions" className="text-xs">Attendance & Check-in Instructions</Label>
                          <Textarea
                            id="venueInstructions"
                            placeholder="e.g. In-person registration starts at 08:30 AM. Photo ID and personal laptop required for offline inspection."
                            value={venueInstructions}
                            onChange={(e) => setVenueInstructions(e.target.value)}
                            rows={2}
                            className="mt-1 text-xs"
                          />
                        </div>
                      </div>
                    )}

                    {/* Recommended Judging Structure Preview */}
                    <div className="mt-6">
                      <div className="flex items-center justify-between mb-3">
                        <div>
                          <h3 className="font-bold text-sm text-[var(--hackhub-ink)]">
                            Recommended Judging Structure
                          </h3>
                          <p className="text-xs text-slate-500">
                            {deliveryMode === "online"
                              ? "Online hackathon: All rounds default to automated AI evaluation."
                              : deliveryMode === "offline"
                              ? "Offline hackathon: All rounds default to in-person judge evaluation and manual score entry."
                              : "Hybrid hackathon: Choose Online (AI) or Offline (Judge) for each round."}
                          </p>
                        </div>
                      </div>

                      <div className="space-y-3">
                        {HACKATHON_TYPE_CONFIGS[hackathonType].rounds.map((round) => {
                          const effectiveMode = getRoundEffectiveMode(round.roundNumber);
                          const isAiEvaluated = effectiveMode === "online";

                          return (
                            <div
                              key={round.roundNumber}
                              className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 p-4 rounded-xl border-2 border-[var(--hackhub-ink)]/10 bg-white"
                            >
                              <div className="flex items-start gap-3.5 min-w-0">
                                <div className="shrink-0">
                                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--hackhub-cream)] border-2 border-[var(--hackhub-ink)]/20 text-xs font-bold text-[var(--hackhub-ink)]">
                                    R{round.roundNumber}
                                  </div>
                                </div>
                                <div>
                                  <div className="flex flex-wrap items-center gap-2">
                                    <h4 className="font-bold text-sm text-[var(--hackhub-ink)]">
                                      {round.title}
                                    </h4>
                                    <span
                                      className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                                        isAiEvaluated
                                          ? "bg-[var(--hackhub-orange)]/10 text-[var(--hackhub-orange)] border-[var(--hackhub-orange)]/20"
                                          : "bg-[var(--hackhub-blue)]/10 text-[var(--hackhub-blue)] border-[var(--hackhub-blue)]/20"
                                      }`}
                                    >
                                      {isAiEvaluated ? "AI Evaluated" : "Judge Evaluated"}
                                    </span>
                                    {deliveryMode === "hybrid" && (
                                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded">
                                        {effectiveMode}
                                      </span>
                                    )}
                                  </div>
                                  <p className="text-xs text-[var(--hackhub-ink)]/70 mt-1 max-w-xl">
                                    {round.description}
                                  </p>
                                  <div className="mt-1.5 text-[10px] font-medium text-[var(--hackhub-ink)]/50">
                                    Submission: {round.submissionLabel}
                                  </div>
                                </div>
                              </div>

                              {/* Per-round selector for Hybrid mode */}
                              {deliveryMode === "hybrid" && (
                                <div className="shrink-0 flex items-center gap-1 p-1 rounded-xl bg-slate-100 border border-slate-200">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setRoundModes({
                                        ...roundModes,
                                        [round.roundNumber]: "online",
                                      })
                                    }
                                    className={`px-2.5 py-1 text-xs font-bold rounded-lg transition-all ${
                                      effectiveMode === "online"
                                        ? "bg-[var(--hackhub-orange)] text-white shadow-sm"
                                        : "text-slate-600 hover:text-slate-900"
                                    }`}
                                  >
                                    Online (AI)
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setRoundModes({
                                        ...roundModes,
                                        [round.roundNumber]: "offline",
                                      })
                                    }
                                    className={`px-2.5 py-1 text-xs font-bold rounded-lg transition-all ${
                                      effectiveMode === "offline"
                                        ? "bg-[var(--hackhub-blue)] text-white shadow-sm"
                                        : "text-slate-600 hover:text-slate-900"
                                    }`}
                                  >
                                    Offline (Judge)
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                )}

                {step === 5 && (
                  <div className="space-y-5">
                    <h2 className="text-xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">Evaluation Strategy & Policy</h2>
                    <div className="space-y-4">
                      <div>
                        <Label>Evaluation Strategy</Label>
                        <p className="text-xs text-[var(--hackhub-ink)]/50 mb-2">Controls whether evaluation is driven by human judges, automated AI screening, or a hybrid flow.</p>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                          {[
                            { strat: "ai_assisted" as const, title: "AI-Assisted Evaluation", desc: "AI screens with evidence & confidence; organizer approves" },
                            { strat: "hybrid" as const, title: "Hybrid (AI + Human)", desc: "AI pre-screening followed by human judge scoring" },
                            { strat: "manual" as const, title: "Manual Review", desc: "All rounds reviewed directly by assigned human judges" },
                          ].map((item) => (
                            <div
                              key={item.strat}
                              onClick={() => setEvaluationStrategy(item.strat)}
                              className={`cursor-pointer p-3.5 rounded-xl border-2 transition-all ${
                                evaluationStrategy === item.strat
                                  ? "border-[var(--hackhub-orange)] bg-[var(--hackhub-orange)]/10 ring-2 ring-[var(--hackhub-orange)]/40"
                                  : "border-[var(--hackhub-ink)]/20 hover:border-[var(--hackhub-ink)]/40 bg-white"
                              }`}
                            >
                              <span className="font-bold text-xs uppercase tracking-wider text-[var(--hackhub-ink)]">{item.title}</span>
                              <p className="text-[11px] text-[var(--hackhub-ink)]/60 mt-1">{item.desc}</p>
                            </div>
                          ))}
                        </div>
                      </div>

                      <div>
                        <Label>Problem Allocation Strategy</Label>
                        <p className="text-xs text-[var(--hackhub-ink)]/50 mb-2">How should problem statements be distributed among teams?</p>
                        <select 
                          value={problemAllocationStrategy}
                          onChange={(e) => setProblemAllocationStrategy(e.target.value as AllocationStrategy)}
                          className="mt-1.5 flex h-10 w-full rounded-2xl border-2 border-[var(--hackhub-ink)] bg-white px-3 py-2 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-[var(--hackhub-orange)] focus:ring-offset-2"
                        >
                          <option value="random">Random</option>
                          <option value="skill_based">Skill Based</option>
                          <option value="preference_based">Preference Based</option>
                          <option value="ai_powered">AI Powered</option>
                        </select>
                      </div>
                      <div>
                        <Label>Problem Evaluation Strategy</Label>
                        <select 
                          value={problemEvaluationStrategy}
                          onChange={(e) => setProblemEvaluationStrategy(e.target.value as "ai_only" | "judge_only" | "hybrid")}
                          className="mt-1.5 flex h-10 w-full rounded-2xl border-2 border-[var(--hackhub-ink)] bg-white px-3 py-2 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-[var(--hackhub-orange)] focus:ring-offset-2"
                        >
                          <option value="ai_only">AI Only</option>
                          <option value="judge_only">Judge Only</option>
                          <option value="hybrid">Hybrid — AI + Judge</option>
                        </select>
                      </div>
                    </div>
                  </div>
                )}

                {step === 6 && (
                  <div className="space-y-5">
                    <h2 className="text-xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">Review & Create</h2>
                    <div className="rounded-2xl border-3 border-[var(--hackhub-ink)] divide-y-2 divide-[var(--hackhub-ink)]/10 overflow-hidden">
                      <div className="p-4 bg-[var(--hackhub-cream)]">
                        <p className="text-sm font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">{title || "Untitled Hackathon"}</p>
                        {description && <p className="mt-1 text-xs text-[var(--hackhub-ink)]/60 line-clamp-2">{description}</p>}
                      </div>
                      <div className="p-4 grid grid-cols-2 gap-4 text-sm">
                        <div>
                          <span className="block text-[var(--hackhub-ink)]/50 text-xs font-medium">Type</span>
                          <span className="font-bold text-[var(--hackhub-ink)]">{HACKATHON_TYPE_CONFIGS[hackathonType].label}</span>
                        </div>
                        <div>
                          <span className="block text-[var(--hackhub-ink)]/50 text-xs font-medium">Registration</span>
                          <span className="font-bold text-[var(--hackhub-ink)]">{registrationFee > 0 ? `₹${registrationFee}` : "Free"}</span>
                        </div>
                        <div>
                          <span className="block text-[var(--hackhub-ink)]/50 text-xs font-medium">Capacity</span>
                          <span className="font-bold text-[var(--hackhub-ink)]">{maxRegistrations} teams</span>
                        </div>
                        <div>
                          <span className="block text-[var(--hackhub-ink)]/50 text-xs font-medium">Team Size</span>
                          <span className="font-bold text-[var(--hackhub-ink)]">{minTeamSize} - {maxTeamSize} members</span>
                        </div>
                        <div>
                          <span className="block text-[var(--hackhub-ink)]/50 text-xs font-medium">Rounds</span>
                          <span className="font-bold text-[var(--hackhub-ink)]">{HACKATHON_TYPE_CONFIGS[hackathonType].rounds.length}</span>
                        </div>
                        <div>
                          <span className="block text-[var(--hackhub-ink)]/50 text-xs font-medium">Allocation</span>
                          <span className="font-bold text-[var(--hackhub-ink)] capitalize">{problemAllocationStrategy}</span>
                        </div>
                        <div>
                          <span className="block text-[var(--hackhub-ink)]/50 text-xs font-medium">Evaluation</span>
                          <span className="font-bold text-[var(--hackhub-ink)] capitalize">{problemEvaluationStrategy.replace('_', ' ')}</span>
                        </div>
                      </div>
                    </div>
                    <div className="rounded-2xl border-2 border-[var(--hackhub-ink)] bg-[var(--hackhub-blue)]/10 p-4">
                      <div className="flex items-start gap-3 text-sm text-[var(--hackhub-ink)]">
                        <Sparkles className="h-5 w-5 shrink-0 text-[var(--hackhub-orange)] mt-0.5" />
                        <p className="font-medium">Once created, you'll be taken to the dashboard where you can add problem statements to the Problem Bank.</p>
                      </div>
                    </div>
                  </div>
                )}
              </motion.div>
            </AnimatePresence>

            {/* Navigation Buttons */}
            <div className="mt-8 flex items-center justify-between border-t-2 border-[var(--hackhub-ink)]/10 pt-6">
              <Button type="button" variant="outline" onClick={handleBack} disabled={step === 1}>
                <ChevronLeft className="mr-1.5 h-4 w-4" /> Back
              </Button>
              
              {step < STEPS.length ? (
                <Button type="button" onClick={handleNext}>
                  Next <ChevronRight className="ml-1.5 h-4 w-4" />
                </Button>
              ) : (
                <Button onClick={handleSubmit} loading={createMut.isPending}>
                  <Sparkles className="mr-1.5 h-4 w-4" /> Create Hackathon
                </Button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
