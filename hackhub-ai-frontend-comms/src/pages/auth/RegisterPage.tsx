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
  Search,
  Plus,
  X,
  Code2,
  Cpu,
  Layers,
  Compass,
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

const TECH_GROUPS: { category: string; technologies: string[] }[] = [
  {
    category: "Programming languages",
    technologies: ["Java", "Python", "JavaScript", "TypeScript", "C", "C++"],
  },
  {
    category: "Frontend development",
    technologies: ["HTML", "CSS", "React", "Next.js", "Angular", "Vue.js", "Tailwind CSS"],
  },
  {
    category: "Backend development",
    technologies: ["Node.js", "Express.js", "Spring Boot", "FastAPI", "Django", "Flask"],
  },
  {
    category: "Databases",
    technologies: ["MySQL", "PostgreSQL", "MongoDB", "Firebase"],
  },
  {
    category: "AI and data",
    technologies: [
      "Machine Learning",
      "Deep Learning",
      "Generative AI",
      "Data Science",
      "Natural Language Processing",
      "Computer Vision",
    ],
  },
  {
    category: "Cloud, DevOps and platforms",
    technologies: [
      "AWS",
      "Microsoft Azure",
      "Google Cloud",
      "Docker",
      "Kubernetes",
      "Git",
      "GitHub",
      "ServiceNow",
    ],
  },
];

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

const EXPERIENCE_OPTIONS = [
  {
    id: "beginner" as const,
    label: "Beginner",
    description: "Learning the fundamentals.",
  },
  {
    id: "intermediate" as const,
    label: "Intermediate",
    description: "Building projects independently.",
  },
  {
    id: "advanced" as const,
    label: "Advanced",
    description: "Confident designing and implementing solutions.",
  },
];

const PERSONALIZATION_INTERESTS = [
  "Learn new technologies",
  "Find hackathons matching my skills",
  "Build real-world projects",
  "Find teammates with complementary skills",
  "Improve my problem-solving skills",
  "Explore unfamiliar domains",
];

export function RegisterPage() {
  const { register: registerUser } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();

  // Multi-step registration: 1 = Basic, 2 = GitHub, 3 = Developer Profile, 4 = Celebration
  const [step, setStep] = useState<1 | 2 | 3 | 4>(() => {
    const savedStep = sessionStorage.getItem("hh_reg_step");
    if (savedStep === "2" || savedStep === "3" || savedStep === "4") {
      return Number(savedStep) as 2 | 3 | 4;
    }
    return 1;
  });

  const [showPassword, setShowPassword] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  // Step 1: Basic Form Data with session rehydration
  const [basicData, setBasicData] = useState<BasicFormData | null>(() => {
    const saved = sessionStorage.getItem("hh_reg_basic");
    return saved ? JSON.parse(saved) : null;
  });

  // Step 2: GitHub OAuth Verification State
  const [oauthLoading, setOauthLoading] = useState(false);
  const [verificationTicket, setVerificationTicket] = useState<string>(() => {
    return (
      sessionStorage.getItem("hh_reg_ticket") ||
      sessionStorage.getItem("github_verification_ticket") ||
      ""
    );
  });
  const [verifiedGithubUser, setVerifiedGithubUser] = useState<VerifiedGithubUser | null>(() => {
    const saved =
      sessionStorage.getItem("hh_reg_gh_user") ||
      sessionStorage.getItem("github_verified_user");
    return saved ? JSON.parse(saved) : null;
  });
  const [githubError, setGithubError] = useState<string | null>(null);

  // Step 3: Developer Profile & Preferences
  const [knownTechs, setKnownTechs] = useState<string[]>(() => {
    const saved = sessionStorage.getItem("hh_reg_known_techs");
    return saved ? JSON.parse(saved) : [];
  });
  const [customTechs, setCustomTechs] = useState<string[]>(() => {
    const saved = sessionStorage.getItem("hh_reg_custom_techs");
    return saved ? JSON.parse(saved) : [];
  });
  const [customTechInput, setCustomTechInput] = useState("");
  const [isGettingStarted, setIsGettingStarted] = useState<boolean>(() => {
    return sessionStorage.getItem("hh_reg_getting_started") === "true";
  });
  const [techSearch, setTechSearch] = useState("");

  const [experienceLevel, setExperienceLevel] = useState<"beginner" | "intermediate" | "advanced">(() => {
    const saved = sessionStorage.getItem("hh_reg_experience");
    return (saved as "beginner" | "intermediate" | "advanced") || "beginner";
  });

  const [preferredDomains, setPreferredDomains] = useState<string[]>(() => {
    const saved = sessionStorage.getItem("hh_reg_domains");
    return saved ? JSON.parse(saved) : ["Web Development"];
  });
  const [customDomains, setCustomDomains] = useState<string[]>(() => {
    const saved = sessionStorage.getItem("hh_reg_custom_domains");
    return saved ? JSON.parse(saved) : [];
  });
  const [customDomainInput, setCustomDomainInput] = useState("");

  const [interests, setInterests] = useState<string[]>(() => {
    const saved = sessionStorage.getItem("hh_reg_interests");
    return saved ? JSON.parse(saved) : [];
  });

  const [step3Error, setStep3Error] = useState<string | null>(null);
  const [isSubmittingFinal, setIsSubmittingFinal] = useState(false);

  // Sync state to sessionStorage
  useEffect(() => {
    sessionStorage.setItem("hh_reg_step", String(step));
  }, [step]);

  useEffect(() => {
    if (basicData) {
      sessionStorage.setItem("hh_reg_basic", JSON.stringify(basicData));
    }
  }, [basicData]);

  useEffect(() => {
    if (verificationTicket) {
      sessionStorage.setItem("hh_reg_ticket", verificationTicket);
    }
    if (verifiedGithubUser) {
      sessionStorage.setItem("hh_reg_gh_user", JSON.stringify(verifiedGithubUser));
    }
  }, [verificationTicket, verifiedGithubUser]);

  useEffect(() => {
    sessionStorage.setItem("hh_reg_known_techs", JSON.stringify(knownTechs));
    sessionStorage.setItem("hh_reg_custom_techs", JSON.stringify(customTechs));
    sessionStorage.setItem("hh_reg_getting_started", String(isGettingStarted));
    sessionStorage.setItem("hh_reg_experience", experienceLevel);
    sessionStorage.setItem("hh_reg_domains", JSON.stringify(preferredDomains));
    sessionStorage.setItem("hh_reg_custom_domains", JSON.stringify(customDomains));
    sessionStorage.setItem("hh_reg_interests", JSON.stringify(interests));
  }, [knownTechs, customTechs, isGettingStarted, experienceLevel, preferredDomains, customDomains, interests]);

  const {
    register,
    handleSubmit,
    setValue,
    formState: { errors },
  } = useForm<BasicFormData>({
    resolver: zodResolver(schema),
    defaultValues: basicData || undefined,
  });

  // Re-populate basic form fields if returning from later steps
  useEffect(() => {
    if (basicData) {
      setValue("name", basicData.name);
      setValue("email", basicData.email);
      setValue("password", basicData.password);
      setValue("confirmPassword", basicData.confirmPassword);
    }
  }, [basicData, setValue]);

  // Check if running in a permitted local development environment
  const isLocalDev = Boolean(
    import.meta.env.DEV ||
      window.location.hostname === "localhost" ||
      window.location.hostname === "127.0.0.1"
  );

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

      if (!res.isLiveConfigured || !res.authorizationUrl) {
        setOauthLoading(false);
        setGithubError("GitHub OAuth is not configured on this server. GITHUB_CLIENT_ID is missing.");
        return;
      }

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

  // Simulation mode for permitted dev/test environments without live GitHub credentials
  const handleSimulatedConnect = async () => {
    setGithubError(null);
    setOauthLoading(true);
    try {
      const simulatedUsername =
        (basicData?.name || "student")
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

  // Technology toggle handler
  const toggleTechnology = (tech: string) => {
    if (isGettingStarted) {
      setIsGettingStarted(false);
    }
    setKnownTechs((prev) =>
      prev.includes(tech) ? prev.filter((t) => t !== tech) : [...prev, tech]
    );
  };

  // Add custom technology handler
  const handleAddCustomTech = (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = customTechInput.trim();
    if (!trimmed) return;
    if (trimmed.length > 40) {
      toast("Technology name is too long (max 40 characters)", "error");
      return;
    }

    const lower = trimmed.toLowerCase();
    // Check if already in predefined groups
    for (const group of TECH_GROUPS) {
      for (const t of group.technologies) {
        if (t.toLowerCase() === lower) {
          if (!knownTechs.includes(t)) {
            setKnownTechs((prev) => [...prev, t]);
          }
          if (isGettingStarted) setIsGettingStarted(false);
          setCustomTechInput("");
          return;
        }
      }
    }

    // Check if already in custom list
    if (customTechs.some((t) => t.toLowerCase() === lower)) {
      toast("Technology already added", "error");
      return;
    }

    setCustomTechs((prev) => [...prev, trimmed]);
    if (isGettingStarted) setIsGettingStarted(false);
    setCustomTechInput("");
  };

  const removeCustomTech = (tech: string) => {
    setCustomTechs((prev) => prev.filter((t) => t !== tech));
  };

  // Preferred domain toggle handler
  const toggleDomain = (domain: string) => {
    setPreferredDomains((prev) =>
      prev.includes(domain) ? prev.filter((d) => d !== domain) : [...prev, domain]
    );
  };

  // Add custom domain handler
  const handleAddCustomDomain = (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = customDomainInput.trim();
    if (!trimmed) return;
    if (trimmed.length > 50) {
      toast("Domain name is too long (max 50 characters)", "error");
      return;
    }

    const lower = trimmed.toLowerCase();
    const match = PREFERRED_DOMAINS.find((d) => d.toLowerCase() === lower);
    if (match) {
      if (!preferredDomains.includes(match)) {
        setPreferredDomains((prev) => [...prev, match]);
      }
      setCustomDomainInput("");
      return;
    }

    if (customDomains.some((d) => d.toLowerCase() === lower)) {
      toast("Domain already added", "error");
      return;
    }

    setCustomDomains((prev) => [...prev, trimmed]);
    setCustomDomainInput("");
  };

  const removeCustomDomain = (domain: string) => {
    setCustomDomains((prev) => prev.filter((d) => d !== domain));
  };

  // Optional personalization toggle
  const toggleInterest = (interest: string) => {
    setInterests((prev) =>
      prev.includes(interest) ? prev.filter((i) => i !== interest) : [...prev, interest]
    );
  };

  // Final Registration Submission with Verified GitHub Identity & Developer Profile
  const handleFinalSubmit = async () => {
    if (!basicData) {
      setStep(1);
      setServerError("Please complete Step 1 first.");
      return;
    }

    if (!verificationTicket || !verifiedGithubUser) {
      setStep(2);
      setGithubError("Please verify your GitHub account before completing registration.");
      return;
    }

    const totalTechs = knownTechs.length + customTechs.length;
    if (!isGettingStarted && totalTechs === 0) {
      setStep3Error("Please select at least one technology you know, or check 'I'm just getting started'.");
      return;
    }

    const totalDomains = preferredDomains.length + customDomains.length;
    if (totalDomains === 0) {
      setStep3Error("Please select at least one preferred domain.");
      return;
    }

    setStep3Error(null);
    setServerError(null);
    setIsSubmittingFinal(true);

    try {
      await registerUser(
        basicData.name,
        basicData.email,
        basicData.password,
        verificationTicket,
        {
          knownTechnologies: knownTechs,
          customTechnologies: customTechs,
          experienceLevel,
          preferredDomains,
          customDomains,
          interests,
          isGettingStarted,
        }
      );

      // Clean up session storage draft
      sessionStorage.removeItem("hh_reg_step");
      sessionStorage.removeItem("hh_reg_basic");
      sessionStorage.removeItem("hh_reg_ticket");
      sessionStorage.removeItem("hh_reg_gh_user");
      sessionStorage.removeItem("hh_reg_known_techs");
      sessionStorage.removeItem("hh_reg_custom_techs");
      sessionStorage.removeItem("hh_reg_getting_started");
      sessionStorage.removeItem("hh_reg_experience");
      sessionStorage.removeItem("hh_reg_domains");
      sessionStorage.removeItem("hh_reg_custom_domains");
      sessionStorage.removeItem("hh_reg_interests");

      setStep(4);
      toast("Account created and developer preferences saved successfully!", "success");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Registration failed";
      setStep3Error(msg);
      if (msg.toLowerCase().includes("github")) {
        setGithubError(msg);
      }
    } finally {
      setIsSubmittingFinal(false);
    }
  };

  // Total selected tech count
  const totalSelectedTechs = knownTechs.length + customTechs.length;

  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--hackhub-cream)] px-4 py-10">
      <div className={`w-full ${step === 3 ? "max-w-2xl" : "max-w-lg"} animate-fade-in transition-all duration-300`}>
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
            {step === 3 && "Developer Profile & Preferences"}
            {step === 4 && "Registration Complete!"}
          </h1>
          <p className="mt-1 text-xs sm:text-sm text-[var(--hackhub-ink)]/70 max-w-md">
            {step === 1 && "Step 1 of 3: Enter your basic profile details."}
            {step === 2 && "Step 2 of 3: Connect and verify your official GitHub profile."}
            {step === 3 && "Tell us what you know and what you love building. We'll use your preferences to personalize your HackHub experience."}
            {step === 4 && "Your student profile is active and verified."}
          </p>

          {/* Stepper Dots (Steps 1, 2, 3) */}
          <div className="mt-4 flex items-center gap-2" role="region" aria-label="Registration Progress">
            {/* Step 1 indicator */}
            <div
              className={`flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold border-2 border-[var(--hackhub-ink)] transition-colors ${
                step >= 1 ? "bg-[var(--hackhub-orange)] text-white" : "bg-white text-[var(--hackhub-ink)]"
              }`}
            >
              {step > 1 ? <Check className="h-4 w-4" /> : "1"}
            </div>
            <div className={`h-1 w-8 rounded-full ${step >= 2 ? "bg-[var(--hackhub-ink)]" : "bg-slate-300"}`} />

            {/* Step 2 indicator */}
            <div
              className={`flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold border-2 border-[var(--hackhub-ink)] transition-colors ${
                step >= 2 ? "bg-[var(--hackhub-orange)] text-white" : "bg-white text-[var(--hackhub-ink)]"
              }`}
            >
              {step > 2 ? <Check className="h-4 w-4" /> : "2"}
            </div>
            <div className={`h-1 w-8 rounded-full ${step >= 3 ? "bg-[var(--hackhub-ink)]" : "bg-slate-300"}`} />

            {/* Step 3 indicator */}
            <div
              className={`flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold border-2 border-[var(--hackhub-ink)] transition-colors ${
                step >= 3 ? "bg-[var(--hackhub-orange)] text-white" : "bg-white text-[var(--hackhub-ink)]"
              }`}
            >
              {step >= 4 ? <Check className="h-4 w-4" /> : "3"}
            </div>
          </div>
        </div>

        {/* Main Card Container */}
        <div className="border-3 border-[var(--hackhub-ink)] rounded-[24px] shadow-[0_8px_0_var(--hackhub-ink)] bg-white p-6 sm:p-8">
          {/* STEP 1: Basic Account Details */}
          {step === 1 && (
            <div className="space-y-5">
              <div className="flex items-center gap-2.5 rounded-2xl bg-[var(--hackhub-blue)]/10 border-2 border-[var(--hackhub-ink)] px-3.5 py-2.5 text-xs font-bold text-[var(--hackhub-ink)]">
                <GraduationCap className="h-4 w-4 shrink-0 text-[var(--hackhub-blue-dark)]" />
                Public registration creates a Student account. GitHub verification and profile preferences will follow.
              </div>

              {serverError && (
                <div className="rounded-2xl bg-[var(--hackhub-red)]/10 border-2 border-[var(--hackhub-ink)] px-3.5 py-2.5 text-xs sm:text-sm font-medium text-[var(--hackhub-red-dark)] flex items-start gap-2 shadow-[2px_2px_0_var(--hackhub-ink)]">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{serverError}</span>
                </div>
              )}

              <form onSubmit={handleSubmit(onStep1Submit)} className="space-y-4">
                <div>
                  <Label htmlFor="name">Full Name *</Label>
                  <Input id="name" placeholder="Alex Morgan" {...register("name")} />
                  {errors.name && (
                    <p className="mt-1 text-xs font-medium text-[var(--hackhub-red-dark)]">{errors.name.message}</p>
                  )}
                </div>

                <div>
                  <Label htmlFor="email">Email Address *</Label>
                  <Input id="email" type="email" placeholder="alex@university.edu" {...register("email")} />
                  {errors.email && (
                    <p className="mt-1 text-xs font-medium text-[var(--hackhub-red-dark)]">{errors.email.message}</p>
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
                    <p className="mt-1 text-xs font-medium text-[var(--hackhub-red-dark)]">{errors.password.message}</p>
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
                    <p className="mt-1 text-xs font-medium text-[var(--hackhub-red-dark)]">
                      {errors.confirmPassword.message}
                    </p>
                  )}
                </div>

                <Button type="submit" className="w-full gap-2 font-bold justify-center mt-2">
                  Continue to GitHub Verification <ArrowRight className="h-4 w-4" />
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
                <div className="rounded-2xl bg-[var(--hackhub-red)]/10 border-2 border-[var(--hackhub-ink)] p-3 text-xs sm:text-sm font-medium text-[var(--hackhub-red-dark)] flex items-start gap-2 shadow-[2px_2px_0_var(--hackhub-ink)]">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  <div>
                    <span className="font-bold block">Verification Notice</span>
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
                      <path
                        fillRule="evenodd"
                        clipRule="evenodd"
                        d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z"
                      />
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
                            <path
                              fillRule="evenodd"
                              clipRule="evenodd"
                              d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z"
                            />
                          </svg>
                          Continue with GitHub
                        </>
                      )}
                    </Button>

                    {/* Simulation link only permitted in local development environment */}
                    {isLocalDev && (
                      <button
                        type="button"
                        onClick={handleSimulatedConnect}
                        className="text-[11px] font-semibold text-[var(--hackhub-ink)]/60 hover:text-[var(--hackhub-orange)] underline pt-1"
                      >
                        Instant Dev Simulation Connect (for local development)
                      </button>
                    )}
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
                      <p className="text-[11px] text-slate-500 font-mono">GitHub ID: {verifiedGithubUser.id}</p>
                      <a
                        href={verifiedGithubUser.profileUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--hackhub-blue-dark)] hover:underline mt-0.5"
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
                <Button type="button" variant="outline" onClick={() => setStep(1)} className="gap-1.5 font-bold">
                  <ArrowLeft className="h-4 w-4" /> Back
                </Button>

                <Button
                  type="button"
                  onClick={() => setStep(3)}
                  disabled={!verifiedGithubUser || !verificationTicket}
                  className="gap-2 font-bold bg-[var(--hackhub-orange)] hover:bg-[#e05324] text-white"
                >
                  Continue to Step 3 <ArrowRight className="h-4 w-4" />
                </Button>
              </div>
            </div>
          )}

          {/* STEP 3: Developer Profile & Preferences */}
          {step === 3 && (
            <div className="space-y-8">
              {step3Error && (
                <div className="rounded-2xl bg-[var(--hackhub-red)]/10 border-2 border-[var(--hackhub-ink)] p-3 text-xs sm:text-sm font-medium text-[var(--hackhub-red-dark)] flex items-start gap-2 shadow-[2px_2px_0_var(--hackhub-ink)]">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{step3Error}</span>
                </div>
              )}

              {/* Section A: Known Technologies / Tech Stack */}
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <Code2 className="h-5 w-5 text-[var(--hackhub-orange)]" />
                      <h3 className="text-base font-extrabold text-[var(--hackhub-ink)] font-[var(--font-display)]">
                        Section A — Known Technologies / Tech Stack
                      </h3>
                    </div>
                    <p className="text-xs text-[var(--hackhub-ink)]/70 mt-1">
                      Which technologies do you already know? Select all that apply across categories.
                    </p>
                  </div>
                  {totalSelectedTechs > 0 && (
                    <Badge tone="info" className="text-xs font-bold shrink-0">
                      {totalSelectedTechs} selected
                    </Badge>
                  )}
                </div>

                {/* Getting Started toggle */}
                <label className="flex items-center gap-3 p-3 rounded-xl border-2 border-[var(--hackhub-ink)]/30 bg-amber-50/50 hover:bg-amber-50 cursor-pointer transition-colors">
                  <input
                    type="checkbox"
                    checked={isGettingStarted}
                    onChange={(e) => {
                      setIsGettingStarted(e.target.checked);
                      if (e.target.checked) {
                        setKnownTechs([]);
                        setCustomTechs([]);
                      }
                    }}
                    className="h-4 w-4 rounded accent-[var(--hackhub-orange)] text-[var(--hackhub-orange)]"
                  />
                  <div className="text-xs">
                    <span className="font-bold text-[var(--hackhub-ink)]">I'm just getting started</span>
                    <span className="text-[var(--hackhub-ink)]/70 ml-1.5 block sm:inline">
                      (No prior technologies yet — explore freely)
                    </span>
                  </div>
                </label>

                {/* Search filter for technologies */}
                {!isGettingStarted && (
                  <div className="relative">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[var(--hackhub-ink)]/40" />
                    <Input
                      placeholder="Search technologies (e.g. React, Python, Docker)..."
                      value={techSearch}
                      onChange={(e) => setTechSearch(e.target.value)}
                      className="pl-9 text-xs"
                    />
                  </div>
                )}

                {/* Grouped Technology Pills */}
                {!isGettingStarted && (
                  <div className="space-y-4 pt-1">
                    {TECH_GROUPS.map((group) => {
                      const filteredTechs = techSearch
                        ? group.technologies.filter((t) => t.toLowerCase().includes(techSearch.toLowerCase()))
                        : group.technologies;

                      if (filteredTechs.length === 0) return null;

                      return (
                        <div key={group.category} className="space-y-1.5">
                          <h4 className="text-[11px] font-bold uppercase tracking-wider text-[var(--hackhub-ink)]/60">
                            {group.category}
                          </h4>
                          <div className="flex flex-wrap gap-1.5">
                            {filteredTechs.map((tech) => {
                              const isSelected = knownTechs.includes(tech);
                              return (
                                <button
                                  type="button"
                                  key={tech}
                                  onClick={() => toggleTechnology(tech)}
                                  role="checkbox"
                                  aria-checked={isSelected}
                                  tabIndex={0}
                                  className={`px-3 py-1.5 rounded-xl text-xs font-bold border-2 transition-all ${
                                    isSelected
                                      ? "bg-[var(--hackhub-orange)] text-white border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)] scale-[1.02]"
                                      : "bg-white text-[var(--hackhub-ink)] border-[var(--hackhub-ink)]/25 hover:border-[var(--hackhub-ink)] hover:bg-orange-50/40"
                                  }`}
                                >
                                  {isSelected && <Check className="inline h-3 w-3 mr-1 -mt-0.5" />}
                                  {tech}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}

                    {/* Custom Technologies / Other */}
                    <div className="pt-2 border-t border-slate-200 space-y-2">
                      <h4 className="text-[11px] font-bold uppercase tracking-wider text-[var(--hackhub-ink)]/60">
                        Other Technologies
                      </h4>

                      {/* Display custom technology chips */}
                      {customTechs.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pb-1">
                          {customTechs.map((tech) => (
                            <span
                              key={tech}
                              className="inline-flex items-center gap-1 px-3 py-1 rounded-xl text-xs font-bold bg-[var(--hackhub-blue-soft)] text-[var(--hackhub-ink)] border-2 border-[var(--hackhub-ink)] shadow-[1px_1px_0_var(--hackhub-ink)]"
                            >
                              {tech}
                              <button
                                type="button"
                                onClick={() => removeCustomTech(tech)}
                                className="text-[var(--hackhub-ink)]/60 hover:text-[var(--hackhub-red-dark)] ml-0.5"
                                aria-label={`Remove ${tech}`}
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </span>
                          ))}
                        </div>
                      )}

                      <div className="flex gap-2">
                        <Input
                          placeholder="Add custom technology (e.g. Rust, Svelte, GraphQL)..."
                          value={customTechInput}
                          onChange={(e) => setCustomTechInput(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              handleAddCustomTech();
                            }
                          }}
                          className="text-xs"
                        />
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => handleAddCustomTech()}
                          className="shrink-0 gap-1 text-xs font-bold"
                        >
                          <Plus className="h-3.5 w-3.5" /> Add
                        </Button>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Section B: Experience Level */}
              <div className="space-y-3 pt-4 border-t-2 border-slate-200">
                <div className="flex items-center gap-2">
                  <Cpu className="h-5 w-5 text-[var(--hackhub-orange)]" />
                  <h3 className="text-base font-extrabold text-[var(--hackhub-ink)] font-[var(--font-display)]">
                    Section B — Experience Level
                  </h3>
                </div>
                <p className="text-xs text-[var(--hackhub-ink)]/70">
                  What best describes your current development experience?
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                  {EXPERIENCE_OPTIONS.map((opt) => {
                    const isSelected = experienceLevel === opt.id;
                    return (
                      <button
                        type="button"
                        key={opt.id}
                        onClick={() => setExperienceLevel(opt.id)}
                        role="radio"
                        aria-checked={isSelected}
                        tabIndex={0}
                        className={`text-left p-3.5 rounded-2xl border-2 transition-all ${
                          isSelected
                            ? "border-[var(--hackhub-ink)] bg-orange-50/80 shadow-[3px_3px_0_var(--hackhub-ink)] scale-[1.02]"
                            : "border-[var(--hackhub-ink)]/25 bg-white hover:border-[var(--hackhub-ink)]/60 hover:bg-slate-50"
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-extrabold text-sm text-[var(--hackhub-ink)] font-[var(--font-display)]">
                            {opt.label}
                          </span>
                          {isSelected && <CheckCircle2 className="h-4 w-4 text-[var(--hackhub-orange)]" />}
                        </div>
                        <p className="text-xs text-[var(--hackhub-ink)]/70 mt-1 leading-snug">
                          {opt.description}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Section C: Preferred Domains */}
              <div className="space-y-3 pt-4 border-t-2 border-slate-200">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <Layers className="h-5 w-5 text-[var(--hackhub-orange)]" />
                      <h3 className="text-base font-extrabold text-[var(--hackhub-ink)] font-[var(--font-display)]">
                        Section C — Preferred Domains
                      </h3>
                    </div>
                    <p className="text-xs text-[var(--hackhub-ink)]/70 mt-1">
                      Which domains interest you the most? Select one or more areas you love building in.
                    </p>
                  </div>
                  {(preferredDomains.length + customDomains.length) > 0 && (
                    <Badge tone="info" className="text-xs font-bold shrink-0">
                      {preferredDomains.length + customDomains.length} selected
                    </Badge>
                  )}
                </div>

                <div className="flex flex-wrap gap-1.5 pt-1">
                  {PREFERRED_DOMAINS.map((domain) => {
                    const isSelected = preferredDomains.includes(domain);
                    return (
                      <button
                        type="button"
                        key={domain}
                        onClick={() => toggleDomain(domain)}
                        role="checkbox"
                        aria-checked={isSelected}
                        tabIndex={0}
                        className={`px-3 py-1.5 rounded-xl text-xs font-bold border-2 transition-all ${
                          isSelected
                            ? "bg-[var(--hackhub-ink)] text-white border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-orange)] scale-[1.02]"
                            : "bg-white text-[var(--hackhub-ink)] border-[var(--hackhub-ink)]/25 hover:border-[var(--hackhub-ink)] hover:bg-slate-50"
                        }`}
                      >
                        {isSelected && <Check className="inline h-3 w-3 mr-1 -mt-0.5" />}
                        {domain}
                      </button>
                    );
                  })}
                </div>

                {/* Custom Domains */}
                <div className="pt-2 space-y-2">
                  {customDomains.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pb-1">
                      {customDomains.map((domain) => (
                        <span
                          key={domain}
                          className="inline-flex items-center gap-1 px-3 py-1 rounded-xl text-xs font-bold bg-[var(--hackhub-green-soft)] text-[var(--hackhub-ink)] border-2 border-[var(--hackhub-ink)] shadow-[1px_1px_0_var(--hackhub-ink)]"
                        >
                          {domain}
                          <button
                            type="button"
                            onClick={() => removeCustomDomain(domain)}
                            className="text-[var(--hackhub-ink)]/60 hover:text-[var(--hackhub-red-dark)] ml-0.5"
                            aria-label={`Remove ${domain}`}
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="flex gap-2">
                    <Input
                      placeholder="Add custom domain (e.g. Aerospace, Quantum, AgTech)..."
                      value={customDomainInput}
                      onChange={(e) => setCustomDomainInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          handleAddCustomDomain();
                        }
                      }}
                      className="text-xs"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => handleAddCustomDomain()}
                      className="shrink-0 gap-1 text-xs font-bold"
                    >
                      <Plus className="h-3.5 w-3.5" /> Add
                    </Button>
                  </div>
                </div>
              </div>

              {/* Section D: Optional Personalization */}
              <div className="space-y-3 pt-4 border-t-2 border-slate-200">
                <div className="flex items-center gap-2">
                  <Compass className="h-5 w-5 text-[var(--hackhub-orange)]" />
                  <h3 className="text-base font-extrabold text-[var(--hackhub-ink)] font-[var(--font-display)]">
                    Section D — Optional Personalization
                  </h3>
                </div>
                <p className="text-xs text-[var(--hackhub-ink)]/70">
                  What would you like to improve next? (Optional goals to tailor your experience)
                </p>

                <div className="flex flex-wrap gap-2 pt-1">
                  {PERSONALIZATION_INTERESTS.map((goal) => {
                    const isSelected = interests.includes(goal);
                    return (
                      <button
                        type="button"
                        key={goal}
                        onClick={() => toggleInterest(goal)}
                        role="checkbox"
                        aria-checked={isSelected}
                        tabIndex={0}
                        className={`px-3 py-1.5 rounded-xl text-xs font-medium border-2 transition-all ${
                          isSelected
                            ? "bg-[var(--hackhub-orange)]/15 text-[var(--hackhub-ink)] font-bold border-[var(--hackhub-ink)] shadow-[2px_2px_0_var(--hackhub-ink)]"
                            : "bg-white text-[var(--hackhub-ink)]/80 border-[var(--hackhub-ink)]/20 hover:border-[var(--hackhub-ink)]/50"
                        }`}
                      >
                        {isSelected && <Check className="inline h-3 w-3 mr-1 -mt-0.5 text-[var(--hackhub-orange)]" />}
                        {goal}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Navigation and Final Submission */}
              <div className="flex items-center justify-between gap-3 pt-4 border-t-2 border-slate-200">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setStep(2)}
                  disabled={isSubmittingFinal}
                  className="gap-1.5 font-bold"
                >
                  <ArrowLeft className="h-4 w-4" /> Back to GitHub
                </Button>

                <Button
                  type="button"
                  onClick={handleFinalSubmit}
                  disabled={isSubmittingFinal}
                  className="gap-2 font-bold bg-[var(--hackhub-orange)] hover:bg-[#e05324] text-white shadow-[3px_3px_0_var(--hackhub-ink)]"
                >
                  {isSubmittingFinal ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" /> Completing Registration...
                    </>
                  ) : (
                    <>
                      <UserPlus className="h-4 w-4" /> Complete Registration
                    </>
                  )}
                </Button>
              </div>
            </div>
          )}

          {/* STEP 4: Registration Complete & Celebration */}
          {step === 4 && (
            <div className="text-center space-y-6 py-4">
              <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-emerald-100 border-3 border-[var(--hackhub-ink)] text-emerald-600 shadow-[3px_3px_0_var(--hackhub-ink)]">
                <CheckCircle2 className="h-9 w-9" />
              </div>

              <div>
                <h2 className="text-2xl font-black text-[var(--hackhub-ink)] font-[var(--font-display)]">
                  Welcome to HackHub AI!
                </h2>
                <p className="text-sm text-[var(--hackhub-ink)]/70 mt-1 max-w-sm mx-auto">
                  Your student account and developer profile are active and verified.
                </p>
              </div>

              {verifiedGithubUser && (
                <div className="rounded-2xl border-2 border-[var(--hackhub-ink)] bg-slate-50 p-4 max-w-sm mx-auto flex items-center gap-3 text-left shadow-[2px_2px_0_var(--hackhub-ink)]">
                  {verifiedGithubUser.avatarUrl && (
                    <img
                      src={verifiedGithubUser.avatarUrl}
                      alt={verifiedGithubUser.username}
                      className="h-11 w-11 rounded-full border border-[var(--hackhub-ink)]"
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
        {step !== 4 && (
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
