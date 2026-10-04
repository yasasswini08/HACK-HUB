import { useState, useEffect } from "react";
import { Link, useNavigate, useLocation } from "react-router-dom";
import { Menu, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useAuth } from "@/hooks/useAuth";
import { cn } from "@/lib/utils";
import { motion, AnimatePresence } from "framer-motion";

const links = [
  { to: "#features", label: "Features" },
  { to: "#how-it-works", label: "How it Works" },
  { to: "#ai", label: "AI Features" },
  { to: "#hackathons", label: "Hackathons" },
];

export function PublicNavbar() {
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const { isAuthenticated, role } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const isLanding = location.pathname === "/";

  useEffect(() => {
    const handleScroll = () => {
      setScrolled(window.scrollY > 20);
    };
    window.addEventListener("scroll", handleScroll);
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  return (
    <header className="fixed top-0 left-0 right-0 z-50 px-4 py-4">
      <div
        className={cn(
          "mx-auto max-w-7xl bg-[var(--hackhub-white)] border-3 border-[var(--hackhub-ink)] rounded-[20px] px-6 py-3 transition-all duration-300",
          scrolled
            ? "shadow-[0_6px_0_var(--hackhub-ink)]"
            : "shadow-[0_4px_0_var(--hackhub-ink)]"
        )}
      >
        <div className="flex items-center justify-between">
          {/* Logo */}
          <Link to="/" className="flex items-center gap-2">
            <span className="text-[var(--hackhub-orange)] text-xl font-bold font-[var(--font-display)]">✦</span>
            <span className="text-[15px] font-bold tracking-tight text-[var(--hackhub-ink)] font-[var(--font-display)]">
              HackHub AI
            </span>
          </Link>

          {/* Desktop Links */}
          <nav className="hidden md:flex items-center gap-8">
            {links.map((l) => (
              <a
                key={l.to}
                href={l.to}
                className="text-sm font-bold text-[var(--hackhub-ink)] transition-colors hover:text-[var(--hackhub-orange)]"
              >
                {l.label}
              </a>
            ))}
          </nav>

          {/* Desktop CTAs */}
          <div className="hidden md:flex items-center gap-3">
            {isAuthenticated ? (
              <button
                onClick={() => navigate(`/${role}`)}
                className="bg-[var(--hackhub-orange)] text-white border-2 border-[var(--hackhub-ink)] rounded-full px-5 py-2 font-bold shadow-[0_3px_0_var(--hackhub-ink)] transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_5px_0_var(--hackhub-ink)] active:translate-y-[2px] active:shadow-[0_1px_0_var(--hackhub-ink)]"
              >
                Go to Dashboard
              </button>
            ) : (
              <>
                <button
                  onClick={() => navigate("/login")}
                  className="text-[var(--hackhub-ink)] font-bold text-sm px-4 py-2 rounded-full transition-colors hover:text-[var(--hackhub-orange)] hover:bg-[var(--hackhub-orange-soft)]"
                >
                  Log in
                </button>
                <button
                  onClick={() => navigate("/register")}
                  className="bg-[var(--hackhub-orange)] text-white border-2 border-[var(--hackhub-ink)] rounded-full px-5 py-2 font-bold shadow-[0_3px_0_var(--hackhub-ink)] transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_5px_0_var(--hackhub-ink)] active:translate-y-[2px] active:shadow-[0_1px_0_var(--hackhub-ink)]"
                >
                  Get Started
                </button>
              </>
            )}
          </div>

          {/* Mobile Toggle */}
          <button
            className="text-[var(--hackhub-ink)] md:hidden transition-transform active:scale-95"
            onClick={() => setOpen((v) => !v)}
            aria-label="Toggle menu"
          >
            {open ? <X className="h-6 w-6" /> : <Menu className="h-6 w-6" />}
          </button>
        </div>
      </div>

      {/* Mobile Menu */}
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            className="overflow-hidden mx-auto max-w-7xl mt-2 bg-[var(--hackhub-white)] border-3 border-[var(--hackhub-ink)] rounded-[16px] shadow-[0_4px_0_var(--hackhub-ink)] md:hidden"
          >
            <div className="px-4 py-4 flex flex-col gap-2">
              {links.map((l) => (
                <a
                  key={l.to}
                  href={l.to}
                  onClick={() => setOpen(false)}
                  className="text-sm font-bold text-[var(--hackhub-ink)] hover:text-[var(--hackhub-orange)] p-2 rounded-2xl hover:bg-[var(--hackhub-orange-soft)] transition-colors"
                >
                  {l.label}
                </a>
              ))}
              <div className="mt-2 flex flex-col gap-2 pt-4 border-t-2 border-[var(--hackhub-ink)]/10">
                {isAuthenticated ? (
                  <button
                    onClick={() => navigate(`/${role}`)}
                    className="bg-[var(--hackhub-orange)] text-white border-2 border-[var(--hackhub-ink)] rounded-full px-5 py-2 font-bold shadow-[0_3px_0_var(--hackhub-ink)] w-full"
                  >
                    Go to Dashboard
                  </button>
                ) : (
                  <>
                    <button
                      onClick={() => {
                        setOpen(false);
                        navigate("/login");
                      }}
                      className="border-2 border-[var(--hackhub-ink)] bg-[var(--hackhub-white)] text-[var(--hackhub-ink)] font-bold rounded-full px-5 py-2 shadow-[0_3px_0_var(--hackhub-ink)] w-full transition-all duration-200 hover:bg-[var(--hackhub-cream)]"
                    >
                      Log in
                    </button>
                    <button
                      onClick={() => {
                        setOpen(false);
                        navigate("/register");
                      }}
                      className="bg-[var(--hackhub-orange)] text-white border-2 border-[var(--hackhub-ink)] rounded-full px-5 py-2 font-bold shadow-[0_3px_0_var(--hackhub-ink)] w-full"
                    >
                      Get Started
                    </button>
                  </>
                )}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </header>
  );
}
