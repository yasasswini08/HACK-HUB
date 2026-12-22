import { useState, useCallback } from "react";
import { Link } from "react-router-dom";
import { motion } from "framer-motion";
import {
  ArrowRight,
  Sparkles,
  Brain,
  CheckCircle2,
  Trophy,
  Rocket,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/Button";
import { useMotion } from "@/components/motion/MotionConfig";
import { HackathonUniverse } from "@/components/landing/HackathonUniverse";
import { IntroAnimation } from "@/components/landing/IntroAnimation";
import { FeatureCarousel3D } from "@/components/landing/FeatureCarousel3D";
import { MentorSection } from "@/components/landing/MentorSection";
import { TeamSection } from "@/components/landing/TeamSection";

/* ─── Lifecycle Steps ─── */
const INTRO_SEEN_KEY = "hackhub_intro_seen_v1";

function hasSeenIntro(): boolean {
  try {
    return typeof window !== "undefined" && sessionStorage.getItem(INTRO_SEEN_KEY) === "1";
  } catch {
    return false;
  }
}

const steps = [
  {
    number: "01",
    title: "Organizer creates a hackathon",
    description: "Set rules, deadlines, team sizes, and registration configuration.",
  },
  {
    number: "02",
    title: "Students register",
    description: "Sign up, share skills and interests, form or join a team.",
  },
  {
    number: "03",
    title: "AI forms balanced teams",
    description: "One click groups solo registrants into well-matched teams.",
  },
  {
    number: "04",
    title: "Teams build & submit",
    description: "GitHub, demo, video, and presentation links — all in one submission.",
  },
  {
    number: "05",
    title: "AI evaluates every submission",
    description: "Criterion-by-criterion scoring with feedback before human review.",
  },
  {
    number: "06",
    title: "Judges decide, organizers publish",
    description: "Finalize decisions, publish versioned leaderboards.",
  },
];

/* ─── Landing Page ─── */
export function LandingPage() {
  const { reducedMotion } = useMotion();
  const [introComplete, setIntroComplete] = useState(() => reducedMotion || hasSeenIntro());

  const handleIntroComplete = useCallback(() => {
    try {
      sessionStorage.setItem(INTRO_SEEN_KEY, "1");
    } catch {
      // ignore storage availability issues
    }
    setIntroComplete(true);
  }, []);

  // Stagger animation helper — keep hero content visible immediately without waiting on intro overlay
  const fadeUp = (delay: number = 0) =>
    reducedMotion
      ? {}
      : {
          initial: { opacity: 0, y: 12 },
          animate: { opacity: 1, y: 0 },
          transition: { duration: 0.45, delay: introComplete ? delay : 0, ease: [0.16, 0.84, 0.24, 1] as const },
        };

  return (
    <div className="relative bg-[var(--hackhub-cream)] text-[var(--hackhub-ink)] overflow-hidden">
      {/* Intro Animation */}
      {!introComplete && <IntroAnimation onComplete={handleIntroComplete} />}

      {/* ═══ HERO ═══ */}
      <section className="relative z-10 min-h-screen flex items-center justify-center">
        <div className="mx-auto max-w-7xl px-4 py-20 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-3xl text-center">
            {/* Decorative elements */}
            <motion.div
              {...fadeUp(0)}
              className="mb-8 flex items-center justify-center gap-4 text-[var(--hackhub-ink-muted)]"
            >
              <span className="text-[var(--hackhub-orange)] text-lg">✦</span>
              <span className="text-xs tracking-widest uppercase font-bold">
                AI-Powered Innovation & Hackathon Operating System
              </span>
              <span className="text-[var(--hackhub-orange)] text-lg">✦</span>
            </motion.div>

            {/* Main heading */}
            <motion.h1
              {...fadeUp(0.1)}
              className="text-5xl font-extrabold tracking-tight sm:text-6xl lg:text-7xl font-[var(--font-display)]"
            >
              <span className="block text-[var(--hackhub-orange)]">HACKHUB AI</span>
              <span className="mt-2 block text-[var(--hackhub-ink)]">
                Where Hackathons Come Alive
              </span>
            </motion.h1>

            {/* Subtitle */}
            <motion.p
              {...fadeUp(0.2)}
              className="mx-auto mt-6 max-w-xl text-lg text-[var(--hackhub-ink-muted)]"
            >
              Discover. Build. Collaborate. Compete.
            </motion.p>

            {/* CTA buttons */}
            <motion.div
              {...fadeUp(0.3)}
              className="mt-10 flex flex-col items-center justify-center gap-4 sm:flex-row"
            >
              <Link
                to="/register"
                className="inline-flex items-center gap-2 bg-[var(--hackhub-orange)] text-white border-3 border-[var(--hackhub-ink)] rounded-full px-8 py-3 font-bold text-base shadow-[0_6px_0_var(--hackhub-ink)] transition-all duration-200 hover:-translate-y-1 hover:shadow-[0_8px_0_var(--hackhub-ink)] active:translate-y-[2px] active:shadow-[0_3px_0_var(--hackhub-ink)]"
              >
                Get Started <ArrowRight className="h-4 w-4" />
              </Link>
              <a
                href="#features"
                className="inline-flex items-center gap-2 bg-[var(--hackhub-white)] text-[var(--hackhub-ink)] border-3 border-[var(--hackhub-ink)] rounded-full px-8 py-3 font-bold text-base shadow-[0_6px_0_var(--hackhub-ink)] transition-all duration-200 hover:-translate-y-1 hover:shadow-[0_8px_0_var(--hackhub-ink)] active:translate-y-[2px] active:shadow-[0_3px_0_var(--hackhub-ink)]"
              >
                Explore Features
              </a>
            </motion.div>

            {/* Decorative floating dots */}
            <motion.div
              {...fadeUp(0.4)}
              className="mt-16 flex items-center justify-center gap-6 text-sm"
            >
              <span className="h-3 w-3 rounded-full bg-[var(--hackhub-yellow)] border-2 border-[var(--hackhub-ink)]" />
              <span className="h-2 w-2 rounded-full bg-[var(--hackhub-blue)] border-2 border-[var(--hackhub-ink)]" />
              <span className="font-mono text-[var(--hackhub-ink-muted)] opacity-40">&lt;/&gt;</span>
              <span className="h-2 w-2 rounded-full bg-[var(--hackhub-red)] border-2 border-[var(--hackhub-ink)]" />
              <span className="font-mono text-[var(--hackhub-ink-muted)] opacity-40">{"{ team }"}</span>
              <span className="h-3 w-3 rounded-full bg-[var(--hackhub-orange)] border-2 border-[var(--hackhub-ink)]" />
            </motion.div>
          </div>
        </div>

        {/* Scroll indicator */}
        <motion.div
          {...fadeUp(0.5)}
          className="absolute bottom-8 left-1/2 -translate-x-1/2"
        >
          <div className="flex flex-col items-center gap-2">
            <span className="text-xs text-[var(--hackhub-ink-muted)] font-bold">Scroll</span>
            <motion.div
              animate={reducedMotion ? {} : { y: [0, 6, 0] }}
              transition={{ duration: 1.5, repeat: Infinity, ease: "easeInOut" }}
              className="h-6 w-4 rounded-full border-2 border-[var(--hackhub-ink)] flex items-start justify-center pt-1.5"
            >
              <div className="h-1.5 w-1 rounded-full bg-[var(--hackhub-orange)]" />
            </motion.div>
          </div>
        </motion.div>
      </section>

      {/* ═══ FEATURES CAROUSEL ═══ */}
      <section id="features" className="relative z-10 py-24">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-2xl text-center mb-4">
            <span className="text-sm font-bold text-[var(--hackhub-orange)] tracking-wide uppercase">
              Platform Features
            </span>
            <h2 className="mt-3 text-3xl font-bold tracking-tight text-[var(--hackhub-ink)] sm:text-4xl font-[var(--font-display)]">
              Everything the lifecycle needs
            </h2>
            <p className="mt-4 text-[var(--hackhub-ink-muted)]">
              Every feature below is wired to a real, working backend endpoint.
            </p>
          </div>
          <FeatureCarousel3D />
        </div>
      </section>

      {/* ═══ HOW IT WORKS ═══ */}
      <section id="how-it-works" className="relative z-10 py-24">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-2xl text-center mb-16">
            <span className="text-sm font-bold text-[var(--hackhub-orange)] tracking-wide uppercase">
              End-to-End Flow
            </span>
            <h2 className="mt-3 text-3xl font-bold tracking-tight text-[var(--hackhub-ink)] sm:text-4xl font-[var(--font-display)]">
              How a hackathon flows
            </h2>
          </div>

          <div className="mx-auto max-w-3xl">
            <div className="relative">
              {/* Vertical line */}
              <div className="absolute left-[23px] top-0 bottom-0 w-[3px] bg-[var(--hackhub-ink)]/10 rounded-full" />

              <div className="space-y-8">
                {steps.map((step, i) => (
                  <div key={step.number} className="relative flex gap-6 pl-2">
                    {/* Step number — cartoon circle */}
                    <div className="relative z-10 flex h-11 w-11 shrink-0 items-center justify-center rounded-full border-3 border-[var(--hackhub-ink)] bg-[var(--hackhub-white)] text-sm font-bold text-[var(--hackhub-orange)] shadow-[0_3px_0_var(--hackhub-ink)]">
                      {step.number}
                    </div>

                    {/* Content */}
                    <div className="pb-2 pt-2.5">
                      <h3 className="text-base font-bold text-[var(--hackhub-ink)]">
                        {step.title}
                      </h3>
                      <p className="mt-1 text-sm text-[var(--hackhub-ink-muted)] leading-relaxed">
                        {step.description}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ═══ AI EVALUATION ENGINE ═══ */}
      <section id="ai" className="relative z-10 py-24">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="grid items-center gap-16 lg:grid-cols-2">
            <div>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--hackhub-blue-soft)] border-2 border-[var(--hackhub-ink)] px-3 py-1 text-xs font-bold text-[var(--hackhub-ink)]">
                <Brain className="h-3.5 w-3.5 text-[var(--hackhub-blue)]" /> AI Evaluation Engine
              </span>
              <h2 className="mt-5 text-3xl font-bold tracking-tight text-[var(--hackhub-ink)] sm:text-4xl font-[var(--font-display)]">
                Consistent, explainable scoring
              </h2>
              <p className="mt-4 text-[var(--hackhub-ink-muted)] leading-relaxed">
                Judges define the exact rubric — including which criteria are mandatory —
                and the AI engine scores every team the same way, with a written
                justification for every point awarded.
              </p>
              <ul className="mt-8 space-y-3">
                {[
                  "Per-criterion scores with feedback and confidence",
                  "Advance / hold / eliminate recommendations",
                  "Full audit trail of prompts and provider responses",
                  "One-click regeneration when a rubric improves",
                ].map((item) => (
                  <li key={item} className="flex items-start gap-2.5 text-sm text-[var(--hackhub-ink-muted)]">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[var(--hackhub-blue)]" />
                    {item}
                  </li>
                ))}
              </ul>
            </div>

            {/* AI Preview Card — cartoon style */}
            <div className="bg-[var(--hackhub-white)] border-3 border-[var(--hackhub-ink)] rounded-[24px] shadow-[0_8px_0_var(--hackhub-ink)] p-8">
              <div className="flex items-center justify-between">
                <p className="text-sm font-bold text-[var(--hackhub-ink)]">Team EcoTrack — Round 2</p>
                <span className="rounded-full bg-[var(--hackhub-green-soft)] border-2 border-[var(--hackhub-ink)] px-2.5 py-0.5 text-xs font-bold text-[var(--hackhub-green-dark)]">
                  advance
                </span>
              </div>
              <div className="mt-6 space-y-4">
                {[
                  { name: "Innovation", score: 18, max: 20 },
                  { name: "Technical Depth", score: 26, max: 30 },
                  { name: "Feasibility", score: 21, max: 25 },
                  { name: "Presentation", score: 14, max: 15 },
                ].map((c) => (
                  <div key={c.name}>
                    <div className="flex justify-between text-xs text-[var(--hackhub-ink-muted)]">
                      <span className="font-bold">{c.name}</span>
                      <span className="font-mono font-bold">
                        {c.score}/{c.max}
                      </span>
                    </div>
                    <div className="mt-1.5 h-3 w-full overflow-hidden rounded-full bg-[var(--hackhub-cream)] border-2 border-[var(--hackhub-ink)]">
                      <div
                        className="h-full rounded-full bg-[var(--hackhub-blue)] transition-all duration-700"
                        style={{ width: `${(c.score / c.max) * 100}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
              <div className="mt-6 flex items-center justify-between border-t-2 border-[var(--hackhub-ink)]/10 pt-4">
                <span className="text-xs text-[var(--hackhub-ink-muted)] font-bold">Total Score</span>
                <span className="text-lg font-bold text-[var(--hackhub-ink)]">79<span className="text-sm text-[var(--hackhub-ink-muted)]">/90</span></span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ═══ MENTORS ═══ */}
      <MentorSection />

      {/* ═══ TEAM ═══ */}
      <TeamSection />

      {/* ═══ FINAL CTA ═══ */}
      <section className="relative z-10 py-24">
        <div className="mx-auto max-w-4xl px-4 text-center sm:px-6 lg:px-8">
          <div className="flex items-center justify-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-full bg-[var(--hackhub-orange-soft)] border-3 border-[var(--hackhub-ink)] shadow-[0_4px_0_var(--hackhub-ink)]">
              <Rocket className="h-7 w-7 text-[var(--hackhub-orange)]" />
            </div>
          </div>
          <h2 className="mt-6 text-3xl font-bold tracking-tight text-[var(--hackhub-ink)] sm:text-4xl font-[var(--font-display)]">
            Ready to run your next hackathon?
          </h2>
          <p className="mt-4 text-[var(--hackhub-ink-muted)]">
            Register as a student to join one, or log in as an organizer to create your own.
          </p>
          <div className="mt-10 flex flex-col items-center justify-center gap-4 sm:flex-row">
            <Link
              to="/register"
              className="inline-flex items-center gap-2 bg-[var(--hackhub-orange)] text-white border-3 border-[var(--hackhub-ink)] rounded-full px-8 py-3 font-bold text-base shadow-[0_6px_0_var(--hackhub-ink)] transition-all duration-200 hover:-translate-y-1 hover:shadow-[0_8px_0_var(--hackhub-ink)] active:translate-y-[2px] active:shadow-[0_3px_0_var(--hackhub-ink)]"
            >
              <Trophy className="h-4 w-4" /> Create your free account
            </Link>
          </div>

          {/* Decorative */}
          <div className="mt-12 flex items-center justify-center gap-3 text-[var(--hackhub-ink-muted)]">
            <span className="text-[var(--hackhub-orange)]">✦</span>
            <span className="text-xs font-bold">Built for builders, by builders</span>
            <span className="text-[var(--hackhub-orange)]">✦</span>
          </div>
        </div>
      </section>
    </div>
  );
}
