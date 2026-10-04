import { Link } from "react-router-dom";
import { ArrowLeft, KeyRound } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { ComingSoon } from "@/components/common/ComingSoon";

export function ForgotPasswordPage() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--hackhub-cream)] px-4 py-12">
      <div className="w-full max-w-md animate-fade-in">
        <Link to="/login" className="mb-6 flex items-center gap-1.5 text-sm font-bold text-[var(--hackhub-ink)]/60 hover:text-[var(--hackhub-ink)] transition-colors">
          <ArrowLeft className="h-4 w-4" /> Back to login
        </Link>
        <div className="border-3 border-[var(--hackhub-ink)] rounded-[24px] shadow-[0_8px_0_var(--hackhub-ink)] bg-white p-6 sm:p-8">
          <div className="flex flex-col items-center text-center">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[var(--hackhub-orange)]/10 border-2 border-[var(--hackhub-ink)] text-[var(--hackhub-orange)]">
              <KeyRound className="h-5 w-5" />
            </div>
          </div>
          <ComingSoon
            title="Password reset isn't available yet"
            description="The backend doesn't yet expose an OTP or password-reset endpoint. Contact your organizer or admin directly to reset your password for now."
          />
        </div>
      </div>
    </div>
  );
}
