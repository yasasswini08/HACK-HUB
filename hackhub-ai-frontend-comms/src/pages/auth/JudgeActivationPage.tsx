import { useState, useEffect } from "react";
import { useParams, useSearchParams, useNavigate, Link } from "react-router-dom";
import { Shield, Eye, EyeOff, CheckCircle2, Clock, AlertTriangle, ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Spinner } from "@/components/ui/Spinner";
import { authApi } from "@/api/auth";
import { TOKEN_KEY, USER_KEY } from "@/api/client";
import { useToast } from "@/hooks/useToast";

export function JudgeActivationPage() {
  const { token: paramToken } = useParams<{ token?: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { toast } = useToast();

  // Read activation token from URL route param or ?token= query parameter
  const token = (paramToken || searchParams.get("token") || "").trim();

  const [loading, setLoading] = useState(true);
  const [invalid, setInvalid] = useState(false);
  const [isExpired, setIsExpired] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [judgeName, setJudgeName] = useState("");
  const [judgeEmail, setJudgeEmail] = useState("");

  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [activationSuccess, setActivationSuccess] = useState(false);

  useEffect(() => {
    // 1. Missing token handling
    if (!token) {
      setInvalid(true);
      setErrorMessage("No activation token was found in the link. Please make sure you clicked or copied the complete URL from your invitation email.");
      setLoading(false);
      return;
    }

    let isMounted = true;
    setLoading(true);
    setInvalid(false);
    setErrorMessage(null);

    // 2. Validate token with backend
    authApi
      .validateActivationToken(token)
      .then((res) => {
        if (!isMounted) return;
        setJudgeName(res.user?.name || "Judge");
        setJudgeEmail(res.user?.email || "");
        setLoading(false);
      })
      .catch((err: any) => {
        if (!isMounted) return;
        const msg =
          err.response?.data?.message ||
          (err instanceof Error ? err.message : "This activation link is invalid or has expired.");
        const expired = Boolean(err.response?.data?.isExpired) || /expired/i.test(msg);
        setIsExpired(expired);
        setErrorMessage(msg);
        setInvalid(true);
        setLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [token]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return; // Prevent duplicate submissions
    setServerError(null);

    if (!token) {
      setServerError("Activation token is missing. Please reopen the link from your invitation email.");
      return;
    }
    if (!password || password.length < 6) {
      setServerError("Password must be at least 6 characters.");
      return;
    }
    if (password !== confirmPassword) {
      setServerError("Passwords do not match.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await authApi.activateAccount(token, password, confirmPassword);

      // Auto-login: store token and user credentials
      const activatedUser = {
        ...res.user,
        id: res.user.id,
        skills: [],
        interests: [],
        preferredDomain: "",
        experienceLevel: "beginner" as const,
      };
      localStorage.setItem(TOKEN_KEY, res.token);
      localStorage.setItem(USER_KEY, JSON.stringify(activatedUser));

      setActivationSuccess(true);
      toast("Account activated successfully! Redirecting to Judge Workspace...", "success");

      // Give visual confirmation before redirecting
      setTimeout(() => {
        window.location.href = "/judge";
      }, 1500);
    } catch (err: any) {
      const msg =
        err.response?.data?.message ||
        (err instanceof Error ? err.message : "Activation failed. Please check your details and try again.");
      setServerError(msg);
      setSubmitting(false);
    }
  };

  // State A: Loading / Validating Token
  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--hackhub-cream)] px-4">
        <div className="w-full max-w-md text-center p-8 border-3 border-[var(--hackhub-ink)] rounded-[24px] shadow-[0_8px_0_var(--hackhub-ink)] bg-white">
          <Spinner label="Verifying judge invitation link..." />
        </div>
      </div>
    );
  }

  // State B: Successful Activation Banner
  if (activationSuccess) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--hackhub-cream)] px-4 py-12">
        <div className="w-full max-w-md text-center border-3 border-[var(--hackhub-ink)] rounded-[24px] shadow-[0_8px_0_var(--hackhub-ink)] bg-white p-8 animate-fade-in">
          <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-emerald-100 border-2 border-emerald-600 text-emerald-600">
            <CheckCircle2 className="h-8 w-8" />
          </div>
          <h1 className="text-2xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
            Account Activated!
          </h1>
          <p className="mt-2 text-sm text-[var(--hackhub-ink)]/70">
            Welcome to HackHub AI, <strong>{judgeName}</strong>. Your password has been configured and your judge account is active.
          </p>
          <div className="mt-6 flex flex-col gap-2">
            <Button
              onClick={() => { window.location.href = "/judge"; }}
              className="w-full bg-[var(--hackhub-orange)] hover:bg-[var(--hackhub-orange)]/90 text-white font-bold"
            >
              Enter Judge Workspace <ArrowRight className="ml-2 h-4 w-4" />
            </Button>
          </div>
        </div>
      </div>
    );
  }

  // State C: Invalid, Expired, Missing, or Already Used Token
  if (invalid) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--hackhub-cream)] px-4 py-12">
        <div className="w-full max-w-md text-center">
          <div className="border-3 border-[var(--hackhub-ink)] rounded-[24px] shadow-[0_8px_0_var(--hackhub-ink)] bg-white p-8">
            <div className={`mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full border-2 border-[var(--hackhub-ink)] ${
              isExpired ? "bg-amber-100 text-amber-700" : "bg-[var(--hackhub-red)]/10 text-[var(--hackhub-red)]"
            }`}>
              {isExpired ? <Clock className="h-7 w-7" /> : <AlertTriangle className="h-7 w-7" />}
            </div>

            <h1 className="text-xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
              {isExpired ? "Activation Link Expired" : "Unable to Activate Account"}
            </h1>

            <p className="mt-3 text-sm text-[var(--hackhub-ink)]/70 leading-relaxed">
              {errorMessage || "This activation link is invalid or has already been used."}
            </p>

            <div className="mt-6 space-y-2.5">
              <Link to="/login" className="block">
                <Button className="w-full bg-[var(--hackhub-ink)] hover:bg-[var(--hackhub-ink)]/90 text-white font-bold">
                  Go to Judge Login
                </Button>
              </Link>
              <p className="text-xs text-[var(--hackhub-ink)]/50 pt-2">
                Need a new activation link? Contact the hackathon organizer who sent your invitation to resend it.
              </p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // State D: Active Password Setup Form
  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--hackhub-cream)] px-4 py-12">
      <div className="w-full max-w-md animate-fade-in">
        <div className="mb-8 flex flex-col items-center text-center">
          <Link to="/" className="flex items-center gap-2">
            <span className="text-2xl font-bold text-[var(--hackhub-orange)] font-[var(--font-display)]">✦</span>
            <span className="text-lg font-bold tracking-tight text-[var(--hackhub-ink)] font-[var(--font-display)]">HackHub AI</span>
          </Link>
          <h1 className="mt-6 text-2xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
            Activate Your Judge Account
          </h1>
          <p className="mt-1 text-sm text-[var(--hackhub-ink)]/60">
            Create a secure password to access your Judge Workspace.
          </p>
        </div>

        <div className="border-3 border-[var(--hackhub-ink)] rounded-[24px] shadow-[0_8px_0_var(--hackhub-ink)] bg-white p-6 sm:p-8">
          {/* Judge Account Details Card */}
          <div className="mb-5 rounded-2xl bg-[var(--hackhub-cream)] border-2 border-[var(--hackhub-ink)] px-4 py-3">
            <p className="text-[11px] font-bold uppercase tracking-wider text-[var(--hackhub-ink)]/50 mb-1">Invited Judge Account</p>
            <p className="text-sm font-bold text-[var(--hackhub-ink)]">{judgeName}</p>
            <p className="text-xs text-[var(--hackhub-ink)]/70">{judgeEmail}</p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {serverError && (
              <div className="rounded-2xl bg-[var(--hackhub-red)]/10 border-2 border-[var(--hackhub-ink)] px-3.5 py-2.5 text-xs font-semibold text-[var(--hackhub-red)]">
                {serverError}
              </div>
            )}

            <div>
              <Label htmlFor="password">Create Password</Label>
              <div className="relative">
                <Input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  placeholder="At least 6 characters"
                  value={password}
                  disabled={submitting}
                  onChange={(e) => setPassword(e.target.value)}
                />
                <button
                  type="button"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  disabled={submitting}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--hackhub-ink)]/40 hover:text-[var(--hackhub-ink)]"
                  onClick={() => setShowPassword(!showPassword)}
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <div>
              <Label htmlFor="confirmPassword">Confirm Password</Label>
              <Input
                id="confirmPassword"
                type={showPassword ? "text" : "password"}
                placeholder="Re-enter your password"
                value={confirmPassword}
                disabled={submitting}
                onChange={(e) => setConfirmPassword(e.target.value)}
              />
            </div>

            <Button
              type="submit"
              disabled={submitting}
              className="w-full bg-[var(--hackhub-orange)] hover:bg-[var(--hackhub-orange)]/90 text-white font-bold"
            >
              <Shield className="mr-2 h-4 w-4" />
              {submitting ? "Activating Account..." : "Activate Account & Enter"}
            </Button>
          </form>
        </div>
      </div>
    </div>
  );
}
