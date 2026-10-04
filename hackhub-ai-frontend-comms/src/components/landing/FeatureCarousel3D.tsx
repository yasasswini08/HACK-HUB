import { useState, useCallback, useRef, useEffect } from "react";
import { motion, useMotionValue, useTransform, animate, PanInfo } from "framer-motion";
import {
  Users, Brain, Gavel, BarChart3, ShieldCheck, Code2,
  MessageSquare, Zap, Target,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useMotion } from "@/components/motion/MotionConfig";

const features = [
  {
    icon: Users,
    title: "AI Team Formation",
    description: "Students register with skills and interests — AI forms perfectly balanced teams with one click.",
    accent: "bg-[var(--hackhub-blue-soft)]",
    iconColor: "text-[var(--hackhub-blue-dark)]",
  },
  {
    icon: Brain,
    title: "AI Evaluation Engine",
    description: "Every submission scored criterion-by-criterion with transparent feedback and confidence levels.",
    accent: "bg-[var(--hackhub-orange-soft)]",
    iconColor: "text-[var(--hackhub-orange)]",
  },
  {
    icon: Gavel,
    title: "Judge Decision Workflow",
    description: "Judges review AI recommendations, then finalize their own decision — every override is recorded.",
    accent: "bg-[var(--hackhub-green-soft)]",
    iconColor: "text-[var(--hackhub-green-dark)]",
  },
  {
    icon: BarChart3,
    title: "Versioned Results",
    description: "Publish ranked leaderboards per round. Every republish is versioned — nothing silently overwritten.",
    accent: "bg-[var(--hackhub-yellow-soft)]",
    iconColor: "text-[var(--hackhub-orange)]",
  },
  {
    icon: ShieldCheck,
    title: "Role-Scoped Access",
    description: "Students, organizers and judges only see what they're authorized to — enforced end-to-end.",
    accent: "bg-[var(--hackhub-red-soft)]",
    iconColor: "text-[var(--hackhub-red-dark)]",
  },
  {
    icon: Code2,
    title: "Real Submission Links",
    description: "GitHub, live demo, presentation and video links — everything a judge needs in one place.",
    accent: "bg-[var(--hackhub-cream-dark)]",
    iconColor: "text-[var(--hackhub-orange)]",
  },
  {
    icon: MessageSquare,
    title: "Communication Portal",
    description: "Built-in messaging between organizers, judges, and teams — no external tools needed.",
    accent: "bg-[var(--hackhub-blue-soft)]",
    iconColor: "text-[var(--hackhub-blue-dark)]",
  },
  {
    icon: Target,
    title: "Problem Allocation",
    description: "AI-powered matching of problems to teams based on skills, preferences, and domain expertise.",
    accent: "bg-[var(--hackhub-green-soft)]",
    iconColor: "text-[var(--hackhub-green-dark)]",
  },
];

export function FeatureCarousel3D() {
  const { reducedMotion } = useMotion();
  const [activeIndex, setActiveIndex] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const autoPlayRef = useRef<ReturnType<typeof setInterval> | undefined>(undefined);

  const total = features.length;

  const goTo = useCallback((index: number) => {
    setActiveIndex(((index % total) + total) % total);
  }, [total]);

  const next = useCallback(() => goTo(activeIndex + 1), [activeIndex, goTo]);
  const prev = useCallback(() => goTo(activeIndex - 1), [activeIndex, goTo]);

  // Auto-advance every 5s, pause on hover
  useEffect(() => {
    if (reducedMotion) return;
    autoPlayRef.current = setInterval(next, 5000);
    return () => clearInterval(autoPlayRef.current);
  }, [next, reducedMotion]);

  const pauseAutoPlay = () => clearInterval(autoPlayRef.current);
  const resumeAutoPlay = () => {
    if (reducedMotion) return;
    autoPlayRef.current = setInterval(next, 5000);
  };

  // Drag/swipe support
  const handleDragEnd = (_: any, info: PanInfo) => {
    if (info.offset.x < -50) next();
    else if (info.offset.x > 50) prev();
  };

  // Keyboard
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowRight") next();
    if (e.key === "ArrowLeft") prev();
  };

  // Calculate card position relative to active
  const getCardStyle = (index: number) => {
    let diff = index - activeIndex;
    // Wrap for infinite feel
    if (diff > total / 2) diff -= total;
    if (diff < -total / 2) diff += total;

    const absD = Math.abs(diff);
    const isCenter = diff === 0;

    return {
      x: diff * 280,
      scale: isCenter ? 1 : Math.max(0.75, 1 - absD * 0.12),
      rotateY: diff * -6,
      z: isCenter ? 0 : -absD * 80,
      opacity: absD > 2 ? 0 : isCenter ? 1 : Math.max(0.4, 1 - absD * 0.3),
      zIndex: 10 - absD,
    };
  };

  return (
    <div
      ref={containerRef}
      className="relative w-full py-16 overflow-hidden"
      onMouseEnter={pauseAutoPlay}
      onMouseLeave={resumeAutoPlay}
      onKeyDown={handleKeyDown}
      tabIndex={0}
      role="region"
      aria-label="Feature carousel"
      aria-roledescription="carousel"
    >
      {/* 3D Perspective Container */}
      <div className="relative mx-auto flex items-center justify-center" style={{ perspective: "1200px", height: "320px" }}>
        {features.map((feature, index) => {
          const style = getCardStyle(index);
          const Icon = feature.icon;

          return (
            <motion.div
              key={feature.title}
              className={cn(
                "absolute w-[300px] cursor-pointer select-none",
                "bg-[var(--hackhub-white)] border-3 border-[var(--hackhub-ink)] rounded-[24px] shadow-[0_8px_0_var(--hackhub-ink)] p-8",
              )}
              animate={{
                x: style.x,
                scale: style.scale,
                rotateY: reducedMotion ? 0 : style.rotateY,
                z: style.z,
                opacity: style.opacity,
              }}
              transition={{
                duration: reducedMotion ? 0.15 : 0.5,
                ease: [0.16, 1, 0.3, 1],
              }}
              style={{
                zIndex: style.zIndex,
                transformStyle: "preserve-3d",
              }}
              onClick={() => goTo(index)}
              drag={style.zIndex === 10 ? "x" : false}
              dragConstraints={{ left: 0, right: 0 }}
              dragElastic={0.15}
              onDragEnd={style.zIndex === 10 ? handleDragEnd : undefined}
              aria-label={`Feature: ${feature.title}`}
            >
              <div className={cn("mb-5 inline-flex rounded-2xl border-2 border-[var(--hackhub-ink)] p-3", feature.accent)}>
                <Icon className={cn("h-6 w-6", feature.iconColor)} />
              </div>
              <h3 className="text-lg font-bold text-[var(--hackhub-ink)]">{feature.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-[var(--hackhub-ink-muted)]">
                {feature.description}
              </p>
            </motion.div>
          );
        })}
      </div>

      {/* Dot indicators */}
      <div className="mt-8 flex items-center justify-center gap-2">
        {features.map((_, i) => (
          <button
            key={i}
            onClick={() => goTo(i)}
            className={cn(
              "h-2.5 rounded-full transition-all duration-300 border-2 border-[var(--hackhub-ink)]",
              i === activeIndex
                ? "w-8 bg-[var(--hackhub-orange)]"
                : "w-2.5 bg-[var(--hackhub-ink)]/20 hover:bg-[var(--hackhub-ink)]/40"
            )}
            aria-label={`Go to feature ${i + 1}`}
          />
        ))}
      </div>
    </div>
  );
}
