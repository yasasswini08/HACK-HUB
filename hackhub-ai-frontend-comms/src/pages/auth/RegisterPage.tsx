import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Sparkles, Eye, EyeOff, UserPlus, GraduationCap } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Card } from "@/components/ui/Card";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/useToast";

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
type FormData = z.infer<typeof schema>;

export function RegisterPage() {
  const { register: registerUser } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [showPassword, setShowPassword] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<FormData>({ resolver: zodResolver(schema) });

  const onSubmit = async (data: FormData) => {
    setServerError(null);
    try {
      const user = await registerUser(data.name, data.email, data.password);
      toast(`Welcome to HackHub AI, ${user.name.split(" ")[0]}!`, "success");
      navigate("/student", { replace: true });
    } catch (err) {
      setServerError(err instanceof Error ? err.message : "Registration failed");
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
          <h1 className="mt-6 text-2xl font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">Create your account</h1>
          <p className="mt-1 text-sm text-[var(--hackhub-ink)]/60">Join as a student and start registering for hackathons.</p>
        </div>

        <div className="border-3 border-[var(--hackhub-ink)] rounded-[24px] shadow-[0_8px_0_var(--hackhub-ink)] bg-white p-6 sm:p-8">
          <div className="mb-5 flex items-center gap-2.5 rounded-2xl bg-[var(--hackhub-blue)]/10 border-2 border-[var(--hackhub-ink)] px-3.5 py-2.5 text-xs font-bold text-[var(--hackhub-ink)]">
            <GraduationCap className="h-4 w-4 shrink-0 text-[var(--hackhub-blue)]" />
            Public sign-up always creates a Student account. Organizer, Judge and Admin accounts
            are provisioned by an administrator.
          </div>

          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
            {serverError && (
              <div className="rounded-2xl bg-[var(--hackhub-red)]/10 border-2 border-[var(--hackhub-ink)] px-3.5 py-2.5 text-sm font-medium text-[var(--hackhub-red)]">
                {serverError}
              </div>
            )}
            <div>
              <Label htmlFor="name">Full name</Label>
              <Input id="name" placeholder="Jane Doe" {...register("name")} />
              {errors.name && <p className="mt-1 text-xs font-medium text-[var(--hackhub-red)]">{errors.name.message}</p>}
            </div>
            <div>
              <Label htmlFor="email">Email address</Label>
              <Input id="email" type="email" placeholder="you@example.com" {...register("email")} />
              {errors.email && <p className="mt-1 text-xs font-medium text-[var(--hackhub-red)]">{errors.email.message}</p>}
            </div>
            <div>
              <Label htmlFor="password">Password</Label>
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
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--hackhub-ink)]/40"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              {errors.password && <p className="mt-1 text-xs font-medium text-[var(--hackhub-red)]">{errors.password.message}</p>}
            </div>
            <div>
              <Label htmlFor="confirmPassword">Confirm password</Label>
              <Input id="confirmPassword" type={showPassword ? "text" : "password"} placeholder="Re-enter your password" {...register("confirmPassword")} />
              {errors.confirmPassword && (
                <p className="mt-1 text-xs font-medium text-[var(--hackhub-red)]">{errors.confirmPassword.message}</p>
              )}
            </div>
            <Button type="submit" className="w-full" loading={isSubmitting}>
              <UserPlus className="h-4 w-4" /> Create account
            </Button>
          </form>
        </div>

        <p className="mt-6 text-center text-sm text-[var(--hackhub-ink)]/60">
          Already have an account?{" "}
          <Link to="/login" className="font-bold text-[var(--hackhub-orange)] hover:underline">
            Log in
          </Link>
        </p>
      </div>
    </div>
  );
}
