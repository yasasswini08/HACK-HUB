import { useState, useEffect } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  Sparkles,
  Eye,
  EyeOff,
  UserPlus,
  GraduationCap,
  CheckCircle2,
  AlertCircle,
  ArrowRight,
  ArrowLeft,
  ExternalLink,
  ShieldCheck,
  Loader2,
  Check,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Badge } from "@/components/ui/Badge";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/useToast";
import { authApi } from "@/api/auth";

const schema = z
  .object({
    name: z.string().min(2, "Enter your full name"),
    email: z.string().min(1, "Email is required").email("Enter a valid email"),
    password: z.string().min(6, "Password must be at least 6 characters"),
    confirmPassword: z.string(),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "Passwords do not match",
    path: ["confirmPassword"],
  });

type BasicFormData = z.infer<typeof schema>;

interface VerifiedGithubUser {
  id: string;
  username: string;
  avatarUrl: string;
  profileUrl: string;
  verified: boolean;
}

export function RegisterPage() {
  const { register: registerUser } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [showPassword, setShowPassword] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  // Basic Form Data
  const [basicData, setBasicData] = useState<BasicFormData | null>(null);

  // GitHub OAuth Verification State
  const [oauthLoading, setOauthLoading] = useState(false);
  const [verificationTicket, setVerificationTicket] = useState<string>("");
  const [verifiedGithubUser, setVerifiedGithubUser] = useState<VerifiedGithubUser | null>(null);
  const [githubError, setGithubError] = useState<string | null>(null);
  const [isSubmittingFinal, setIsSubmittingFinal] = useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<BasicFormData>({ resolver: zodResolver(schema) });

  // Listen for popup OAuth messages from /github/callback
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (event.data?.type === "GITHUB_OAUTH_SUCCESS") {
        setOauthLoading(false);
        setVerificationTicket(event.data.ticket);
        setVerifiedGithubUser(event.data.githubUser);
        setGithubError(null);
        toast(`GitHub account @${event.data.githubUser.username} verified!`, "success");
      } else if (event.data?.type === "GITHUB_OAUTH_ERROR") {
        setOauthLoading(false);
        setGithubError(event.data.message || "GitHub authorization was cancelled or failed.");
      }
    };

    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [toast]);

  // Handle Step 1 submit -> Advance to Step 2
  const onStep1Submit = (data: BasicFormData) => {
    setServerError(null);
    setBasicData(data);
    setStep(2);
  };

  // Launch GitHub OAuth Flow
  const handleConnectGithub = async () => {
    setGithubError(null);
    setOauthLoading(true);

    try {
      const redirectUri = `${window.location.origin}/github/callback`;
      const res = await authApi.getGithubAuthUrl("register", redirectUri);

      // Open centered popup window
      const width = 600;
      const height = 700;
      const left = window.screenX + (window.outerWidth - width) / 2;
      const top = window.screenY + (window.outerHeight - height) / 2;

      const popup = window.open(
        res.authorizationUrl,
        "github_oauth_popup",
        `width=${width},height=${height},left=${left},top=${top},status=0,menubar=0,toolbar=0`
      );

      if (!popup || popup.closed || typeof popup.closed === "undefined") {
        // Fallback if popup blocked by browser
        window.location.href = res.authorizationUrl;
      }
    } catch (err) {
      setOauthLoading(false);
      setGithubError(err instanceof Error ? err.message : "Failed to initiate GitHub authorization.");
    }
  };

  // Simulation mode for dev/test environments without live GitHub credentials
  const handleSimulatedConnect = async () => {
    setGithubError(null);
    setOauthLoading(true);
    try {
      const simulatedUsername = (basicData?.name || "student")
        .toLowerCase()
        .replace(/[^a-z0-9]/g, "")
        .slice(0, 15) || "hacker";

      const res = await authApi.handleGithubCallback(`sim_${simulatedUsername}`, "sim_state");
      setVerificationTicket(res.verificationTicket);
      setVerifiedGithubUser(res.githubUser);
      setOauthLoading(false);
      toast(`Connected simulated account @${res.githubUser.username}`, "success");
    } catch (err) {
      setOauthLoading(false);
      setGithubError(err instanceof Error ? err.message : "Simulated connection failed.");
    }
  };

  // Final Registration Submission with Verified GitHub Identity
  const handleFinalSubmit = async () => {
    if (!basicData || !verificationTicket) {
      setGithubError("Please verify your GitHub account before completing registration.");
      return;
    }

    setServerError(null);
    setIsSubmittingFinal(true);

    try {
      await registerUser(
        basicData.name,
        basicData.email,
        basicData.password,
        verificationTicket
      );
      setStep(3);
      toast("Account created and GitHub verified successfully!", "success");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Registration failed";
      setServerError(msg);
      // If error is related to GitHub conflict, display clearly
      if (msg.toLowerCase().includes("github")) {
        setGithubError(msg);
      }
    } finally {
      setIsSubmittingFinal(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--hackhub-cream)] px-4 py-12">
      <div className="w-full max-w-lg animate-fade-in">
        {/* Brand Header */}
        <div className="mb-6 flex flex-col items-center text-center">
          <Link to="/" className="flex items-center gap-2">
            <span className="text-2xl font-bold text-[var(--hackhub-orange)] font-[var(--font-display)]">✦</span>
            <span className="text-xl font-bold tracking-tight text-[var(--hackhub-ink)] font-[var(--font-display)]">
              HackHub AI
            </span>
          </Link>
          <h1 className="mt-4 text-2xl sm:text-3xl font-extrabold text-[var(--hackhub-ink)] font-[var(--font-display)]">
            {step === 1 && "Create Your Account"}
            {step === 2 && "Verify GitHub Identity"}
            {step === 3 && "Registration Complete!"}
          </h1>
          <p className="mt-1 text-xs sm:text-sm text-[var(--hackhub-ink)]/60">
            {step === 1 && "Step 1 of 2: Enter your basic profile details."}
            {step === 2 && "Step 2 of 2: Connect and verify your official GitHub profile."}
            {step === 3 && "Your student profile is active and verified."}
          </p>

          {/* Stepper Dots */}
          <div className="mt-4 flex items-center gap-2">
            <div
              className={`flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold border-2 border-[var(--hackhub-ink)] transition-colors ${
                step >= 1 ? "bg-[var(--hackhub-orange)] text-white" : "bg-white text-[var(--hackhub-ink)]"
              }`}
            >
              {step > 1 ? <Check className="h-4 w-4" /> : "1"}
            </div>
            <div className={`h-1 w-8 rounded-full ${step >= 2 ? "bg-[var(--hackhub-ink)]" : "bg-slate-300"}`} />
            <div
              className={`flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold border-2 border-[var(--hackhub-ink)] transition-colors ${
                step >= 2 ? "bg-[var(--hackhub-orange)] text-white" : "bg-white text-[var(--hackhub-ink)]"
              }`}
            >
              {step === 3 ? <Check className="h-4 w-4" /> : "2"}
            </div>
          </div>
        </div>

        {/* Main Card Container */}
        <div className="border-3 border-[var(--hackhub-ink)] rounded-[24px] shadow-[0_8px_0_var(--hackhub-ink)] bg-white p-6 sm:p-8">
          {/* STEP 1: Basic Account Details */}
          {step === 1 && (
            <div className="space-y-5">
              <div className="flex items-center gap-2.5 rounded-2xl bg-[var(--hackhub-blue)]/10 border-2 border-[var(--hackhub-ink)] px-3.5 py-2.5 text-xs font-bold text-[var(--hackhub-ink)]">
                <GraduationCap className="h-4 w-4 shrink-0 text-[var(--hackhub-blue)]" />
                Public registration creates a Student account. GitHub verification will follow.
              </div>

              {serverError && (
                <div className="rounded-2xl bg-[var(--hackhub-red)]/10 border-2 border-[var(--hackhub-ink)] px-3.5 py-2.5 text-xs sm:text-sm font-medium text-[var(--hackhub-red)] flex items-start gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{serverError}</span>
                </div>
              )}

              <form onSubmit={handleSubmit(onStep1Submit)} className="space-y-4">
                <div>
                  <Label htmlFor="name">Full Name *</Label>
                  <Input id="name" placeholder="Alex Morgan" {...register("name")} />
                  {errors.name && (
                    <p className="mt-1 text-xs font-medium text-[var(--hackhub-red)]">{errors.name.message}</p>
                  )}
                </div>

                <div>
                  <Label htmlFor="email">Email Address *</Label>
                  <Input id="email" type="email" placeholder="alex@university.edu" {...register("email")} />
                  {errors.email && (
                    <p className="mt-1 text-xs font-medium text-[var(--hackhub-red)]">{errors.email.message}</p>
                  )}
                </div>

                <div>
                  <Label htmlFor="password">Password *</Label>
                  <div className="relative">
                    <Input
                      id="password"
                      type={showPassword ? "text" : "password"}
                      placeholder="At least 6 characters"
                      {...register("password")}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--hackhub-ink)]/40 hover:text-[var(--hackhub-ink)]"
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                  {errors.password && (
                    <p className="mt-1 text-xs font-medium text-[var(--hackhub-red)]">{errors.password.message}</p>
                  )}
                </div>

                <div>
                  <Label htmlFor="confirmPassword">Confirm Password *</Label>
                  <Input
                    id="confirmPassword"
                    type={showPassword ? "text" : "password"}
                    placeholder="Re-enter your password"
                    {...register("confirmPassword")}
                  />
                  {errors.confirmPassword && (
                    <p className="mt-1 text-xs font-medium text-[var(--hackhub-red)]">
                      {errors.confirmPassword.message}
                    </p>
                  )}
                </div>

                <Button type="submit" className="w-full gap-2 font-bold justify-center mt-2">
                  Continue with GitHub <ArrowRight className="h-4 w-4" />
                </Button>
              </form>
            </div>
          )}

          {/* STEP 2: Connect GitHub Account via OAuth */}
          {step === 2 && (
            <div className="space-y-6">
              {/* Context Callout */}
              <div className="rounded-2xl border-2 border-[var(--hackhub-ink)] bg-amber-50/70 p-4 space-y-2">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="h-5 w-5 text-[var(--hackhub-orange)] shrink-0" />
                  <h3 className="text-sm font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
                    Fair Participation Guarantee
                  </h3>
                </div>
                <p className="text-xs text-[var(--hackhub-ink)]/80 leading-relaxed font-medium">
                  HackHub AI requires mandatory GitHub OAuth verification to guarantee fair hackathon participation,
                  prevent duplicate accounts, and protect repository originality for all participants.
                </p>
              </div>

              {githubError && (
                <div className="rounded-2xl bg-[var(--hackhub-red)]/10 border-2 border-[var(--hackhub-ink)] p-3 text-xs sm:text-sm font-medium text-[var(--hackhub-red)] flex items-start gap-2 shadow-[2px_2px_0_var(--hackhub-ink)]">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  <div>
                    <span className="font-bold block">Verification Conflict</span>
                    <span>{githubError}</span>
                  </div>
                </div>
              )}

              {/* Connected / Unconnected State Cards */}
              {!verifiedGithubUser ? (
                <div className="rounded-2xl border-2.5 border-[var(--hackhub-ink)] border-dashed bg-slate-50 p-6 text-center space-y-4">
                  {/* GitHub Octocat Icon */}
                  <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border-2 border-[var(--hackhub-ink)] bg-black text-white shadow-[2px_2px_0_var(--hackhub-ink)]">
                    <svg className="h-8 w-8 fill-current" viewBox="0 0 24 24">
                      <path fillRule="evenodd" clipRule="evenodd" d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z" />
                    </svg>
                  </div>

                  <div>
                    <h3 className="font-bold text-base text-[var(--hackhub-ink)] font-[var(--font-display)]">
                      Connect Your GitHub Account
                    </h3>
                    <p className="text-xs text-[var(--hackhub-ink)]/70 mt-1 max-w-sm mx-auto">
                      Click below to authenticate with GitHub. We only request identity read permissions (read:user, user:email).
                    </p>
                  </div>

                  <div className="pt-2 flex flex-col gap-2">
                    <Button
                      onClick={handleConnectGithub}
                      disabled={oauthLoading}
                      className="w-full gap-2.5 font-bold justify-center bg-black hover:bg-slate-900 text-white border-2 border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)]"
                    >
                      {oauthLoading ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" /> Authorizing with GitHub...
                        </>
                      ) : (
                        <>
                          <svg className="h-4 w-4 fill-current" viewBox="0 0 24 24">
                            <path fillRule="evenodd" clipRule="evenodd" d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z" />
                          </svg>
                          Continue with GitHub
                        </>
                      )}
                    </Button>

                    <button
                      type="button"
                      onClick={handleSimulatedConnect}
                      className="text-[11px] font-semibold text-[var(--hackhub-ink)]/60 hover:text-[var(--hackhub-orange)] underline pt-1"
                    >
                      Instant Dev Simulation Connect (for local development)
                    </button>
                  </div>
                </div>
              ) : (
                /* Verified Account Card */
                <div className="rounded-2xl border-2.5 border-emerald-500 bg-emerald-50/60 p-5 space-y-4 shadow-[2px_2px_0_#10B981]">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold uppercase tracking-wider text-emerald-800 flex items-center gap-1.5">
                      <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                      GitHub Identity Verified
                    </span>
                    <Badge tone="success" className="text-[10px] font-bold">
                      Verified
                    </Badge>
                  </div>

                  <div className="flex items-center gap-3.5 bg-white p-3.5 rounded-xl border-2 border-[var(--hackhub-ink)]/15">
                    {verifiedGithubUser.avatarUrl ? (
                      <img
                        src={verifiedGithubUser.avatarUrl}
                        alt={verifiedGithubUser.username}
                        className="h-12 w-12 rounded-full border-2 border-[var(--hackhub-ink)] object-cover"
                      />
                    ) : (
                      <div className="flex h-12 w-12 items-center justify-center rounded-full bg-slate-900 text-white font-bold">
                        {verifiedGithubUser.username.slice(0, 2).toUpperCase()}
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="font-bold text-sm text-[var(--hackhub-ink)] font-[var(--font-display)] truncate">
                        @{verifiedGithubUser.username}
                      </p>
                      <p className="text-[11px] text-slate-500 font-mono">
                        GitHub ID: {verifiedGithubUser.id}
                      </p>
                      <a
                        href={verifiedGithubUser.profileUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--hackhub-blue)] hover:underline mt-0.5"
                      >
                        View Profile <ExternalLink className="h-3 w-3" />
                      </a>
                    </div>
                  </div>

                  <p className="text-[11px] text-emerald-900 font-medium">
                    This verified identity will be locked to your HackHub account. Changes require organizer review.
                  </p>
                </div>
              )}

              {/* Step Navigation Controls */}
              <div className="flex items-center justify-between gap-3 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setStep(1)}
                  className="gap-1.5 font-bold"
                >
                  <ArrowLeft className="h-4 w-4" /> Back
                </Button>

                <Button
                  type="button"
                  onClick={handleFinalSubmit}
                  disabled={!verifiedGithubUser || !verificationTicket || isSubmittingFinal}
                  loading={isSubmittingFinal}
                  className="gap-2 font-bold bg-[var(--hackhub-orange)] hover:bg-[#e05324] text-white"
                >
                  <UserPlus className="h-4 w-4" /> Complete Registration
                </Button>
              </div>
            </div>
          )}

          {/* STEP 3: Registration Complete & Celebration */}
          {step === 3 && (
            <div className="text-center space-y-6 py-4">
              <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-emerald-100 border-3 border-[var(--hackhub-ink)] text-emerald-600 shadow-[3px_3px_0_var(--hackhub-ink)]">
                <CheckCircle2 className="h-9 w-9" />
              </div>

              <div>
                <h2 className="text-2xl font-black text-[var(--hackhub-ink)] font-[var(--font-display)]">
                  Welcome to HackHub AI!
                </h2>
                <p className="text-sm text-[var(--hackhub-ink)]/70 mt-1 max-w-sm mx-auto">
                  Your student account has been created with a verified GitHub identity.
                </p>
              </div>

              {verifiedGithubUser && (
                <div className="rounded-2xl border-2 border-[var(--hackhub-ink)] bg-slate-50 p-4 max-w-sm mx-auto flex items-center gap-3 text-left">
                  {verifiedGithubUser.avatarUrl && (
                    <img
                      src={verifiedGithubUser.avatarUrl}
                      alt={verifiedGithubUser.username}
                      className="h-10 w-10 rounded-full border border-[var(--hackhub-ink)]"
                    />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-bold text-[var(--hackhub-ink)]">
                      @{verifiedGithubUser.username}
                    </p>
                    <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded-full mt-0.5">
                      <ShieldCheck className="h-3 w-3" /> Verified GitHub Identity
                    </span>
                  </div>
                </div>
              )}

              <Button
                onClick={() => navigate("/student", { replace: true })}
                className="w-full gap-2 font-bold justify-center bg-[var(--hackhub-orange)] hover:bg-[#e05324] text-white shadow-[3px_3px_0_var(--hackhub-ink)]"
              >
                Continue to Student Dashboard <ArrowRight className="h-4 w-4" />
              </Button>
            </div>
          )}
        </div>

        {/* Footer Link */}
        {step !== 3 && (
          <p className="mt-6 text-center text-sm text-[var(--hackhub-ink)]/60">
            Already have an account?{" "}
            <Link to="/login" className="font-bold text-[var(--hackhub-orange)] hover:underline">
              Log in
            </Link>
          </p>
        )}
      </div>
    </div>
  );
}
