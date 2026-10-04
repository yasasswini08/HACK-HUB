import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Sparkles, Eye, EyeOff, LogIn } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Card } from "@/components/ui/Card";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/useToast";

const schema = z.object({
  email: z.string().min(1, "Email is required").email("Enter a valid email"),
  password: z.string().min(1, "Password is required"),
  remember: z.boolean().optional(),
});
type FormData = z.infer<typeof schema>;

export function LoginPage() {
  const { login } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const [showPassword, setShowPassword] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<FormData>({ resolver: zodResolver(schema), defaultValues: { remember: true } });

  const onSubmit = async (data: FormData) => {
    setServerError(null);
    try {
      const user = await login(data.email, data.password);
      toast(`Welcome back, ${user.name.split(" ")[0]}!`, "success");
      const from = (location.state as { from?: Location })?.from?.pathname;
      navigate(from || `/${user.role}`, { replace: true });
    } catch (err) {
      setServerError(err instanceof Error ? err.message : "Login failed");
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--hackhub-cream)] px-4 py-12">
      <div className="w-full max-w-md animate-fade-in">
        <div className="mb-8 flex flex-col items-center text-center">
          <Link to="/" className="flex items-center gap-2">
            <span className="text-2xl font-bold text-[var(--hackhub-orange)] font-[var(--font-display)]">✦</span>
            <span className="text-lg font-bold tracking-tight text-[var(--hackhub-ink)] font-[var(--font-display)]">HackHub AI</span>
          </Link>
          <h1 className="mt-6 text-2xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">Welcome back</h1>
          <p className="mt-1 text-sm text-[var(--hackhub-ink)]/60">Log in to continue to your dashboard.</p>
        </div>

        <div className="border-3 border-[var(--hackhub-ink)] rounded-[24px] shadow-[0_8px_0_var(--hackhub-ink)] bg-white p-6 sm:p-8">
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
            {serverError && (
              <div className="rounded-2xl bg-[var(--hackhub-red)]/10 border-2 border-[var(--hackhub-ink)] px-3.5 py-2.5 text-sm font-medium text-[var(--hackhub-red)]">
                {serverError}
              </div>
            )}
            <div>
              <Label htmlFor="email">Email address</Label>
              <Input id="email" type="email" placeholder="you@example.com" {...register("email")} />
              {errors.email && <p className="mt-1 text-xs font-medium text-[var(--hackhub-red)]">{errors.email.message}</p>}
            </div>
            <div>
              <div className="flex items-center justify-between">
                <Label htmlFor="password">Password</Label>
                <Link to="/forgot-password" className="mb-1.5 text-xs font-bold text-[var(--hackhub-orange)] hover:underline">
                  Forgot password?
                </Link>
              </div>
              <div className="relative">
                <Input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  placeholder="••••••••"
                  {...register("password")}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--hackhub-ink)]/40"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              {errors.password && <p className="mt-1 text-xs font-medium text-[var(--hackhub-red)]">{errors.password.message}</p>}
            </div>
            <label className="flex items-center gap-2 text-sm text-[var(--hackhub-ink)]/60">
              <input type="checkbox" className="h-4 w-4 rounded border-[var(--hackhub-ink)] text-[var(--hackhub-orange)]" {...register("remember")} />
              Remember me
            </label>
            <Button type="submit" className="w-full" loading={isSubmitting}>
              <LogIn className="h-4 w-4" /> Log in
            </Button>
          </form>
        </div>

        <p className="mt-6 text-center text-sm text-[var(--hackhub-ink)]/60">
          Don't have an account?{" "}
          <Link to="/register" className="font-bold text-[var(--hackhub-orange)] hover:underline">
            Sign up as a student
          </Link>
        </p>
        <p className="mt-2 text-center text-xs text-[var(--hackhub-ink)]/40">
          Organizer, judge or admin? Your account is created by an administrator.
        </p>
      </div>
    </div>
  );
}
