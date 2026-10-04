import { useState, useEffect } from "react";
import { useParams, useNavigate, Link } from "react-router-dom";
import { Shield, Eye, EyeOff } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Spinner } from "@/components/ui/Spinner";
import { authApi } from "@/api/auth";
import { TOKEN_KEY, USER_KEY } from "@/api/client";
import { useToast } from "@/hooks/useToast";

export function JudgeActivationPage() {
  const { token } = useParams<{ token: string }>();
  const navigate = useNavigate();
  const { toast } = useToast();

  const [loading, setLoading] = useState(true);
  const [invalid, setInvalid] = useState(false);
  const [judgeName, setJudgeName] = useState("");
  const [judgeEmail, setJudgeEmail] = useState("");

  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) {
      setInvalid(true);
      setLoading(false);
      return;
    }
    authApi
      .validateActivationToken(token)
      .then((res) => {
        setJudgeName(res.user.name);
        setJudgeEmail(res.user.email);
        setLoading(false);
      })
      .catch(() => {
        setInvalid(true);
        setLoading(false);
      });
  }, [token]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setServerError(null);

    if (password.length < 6) {
      setServerError("Password must be at least 6 characters.");
      return;
    }
    if (password !== confirmPassword) {
      setServerError("Passwords do not match.");
      return;
    }
    if (!token) return;

    setSubmitting(true);
    try {
      const res = await authApi.activateAccount(token, password, confirmPassword);
      // Auto-login: store token and user, then redirect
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
      toast("Account activated successfully! Welcome to HackHub AI.", "success");
      // Force full reload so AuthProvider picks up the new user
      window.location.href = "/judge";
    } catch (err) {
      setServerError(
        err instanceof Error ? err.message : "Activation failed. Please try again."
      );
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--hackhub-cream)]">
        <Spinner label="Validating activation link..." />
      </div>
    );
  }

  if (invalid) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--hackhub-cream)] px-4">
        <div className="w-full max-w-md text-center">
          <div className="border-3 border-[var(--hackhub-ink)] rounded-[24px] shadow-[0_8px_0_var(--hackhub-ink)] bg-white p-8">
            <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-[var(--hackhub-red)]/10 border-2 border-[var(--hackhub-ink)]">
              <Shield className="h-7 w-7 text-[var(--hackhub-red)]" />
            </div>
            <h1 className="text-xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">
              Invalid Activation Link
            </h1>
            <p className="mt-2 text-sm text-[var(--hackhub-ink)]/60">
              This activation link is invalid or has expired. Please contact the hackathon organizer to request a new activation link.
            </p>
            <Link to="/login">
              <Button className="mt-6 w-full">Go to Login</Button>
            </Link>
          </div>
        </div>
      </div>
    );
  }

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
            Set your password to complete account setup.
          </p>
        </div>

        <div className="border-3 border-[var(--hackhub-ink)] rounded-[24px] shadow-[0_8px_0_var(--hackhub-ink)] bg-white p-6 sm:p-8">
          {/* Judge info */}
          <div className="mb-5 rounded-2xl bg-[var(--hackhub-cream)] border-2 border-[var(--hackhub-ink)] px-4 py-3">
            <p className="text-xs font-bold uppercase tracking-wider text-[var(--hackhub-ink)]/50 mb-1">Account Details</p>
            <p className="text-sm font-bold text-[var(--hackhub-ink)]">{judgeName}</p>
            <p className="text-sm text-[var(--hackhub-ink)]/70">{judgeEmail}</p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {serverError && (
              <div className="rounded-2xl bg-[var(--hackhub-red)]/10 border-2 border-[var(--hackhub-ink)] px-3.5 py-2.5 text-sm font-medium text-[var(--hackhub-red)]">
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
                  onChange={(e) => setPassword(e.target.value)}
                />
                <button
                  type="button"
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
                onChange={(e) => setConfirmPassword(e.target.value)}
              />
            </div>

            <Button type="submit" loading={submitting} className="w-full">
              <Shield className="mr-2 h-4 w-4" />
              Activate Account
            </Button>
          </form>
        </div>
      </div>
    </div>
  );
}
