import { useRef, useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import type { Role } from "@/types";

interface RoleBackgroundProps {
  role: Role;
  className?: string;
}

// Each role gets a warm cartoon gradient with ink-colored decorations
const roleConfig: Record<
  Role,
  {
    dotColor: string;
    starColor: string;
    bgGradient: string;
  }
> = {
  organizer: {
    dotColor: "rgba(2,132,199,0.18)",
    starColor: "rgba(2,132,199,0.4)",
    bgGradient: "linear-gradient(135deg, #E0F2FE 0%, #F0F9FF 100%)",
  },
  student: {
    dotColor: "rgba(114,214,255,0.15)",
    starColor: "rgba(114,214,255,0.4)",
    bgGradient: "linear-gradient(135deg, #E0F4FF 0%, #FFF8E7 100%)",
  },
  judge: {
    dotColor: "rgba(255,207,74,0.15)",
    starColor: "rgba(255,207,74,0.4)",
    bgGradient: "linear-gradient(135deg, #FFF5D6 0%, #FFF8E7 100%)",
  },
  admin: {
    dotColor: "rgba(184,232,193,0.15)",
    starColor: "rgba(184,232,193,0.4)",
    bgGradient: "linear-gradient(135deg, #E5F5E8 0%, #FFF8E7 100%)",
  },
};

const STAR_POSITIONS = [
  { left: "15%", top: "25%", delay: "0s" },
  { left: "40%", top: "15%", delay: "-1.5s" },
  { left: "70%", top: "30%", delay: "-3s" },
  { left: "85%", top: "20%", delay: "-4.5s" },
  { left: "30%", top: "70%", delay: "-6s" },
  { left: "60%", top: "80%", delay: "-7.5s" },
];

export function RoleBackground({ role, className }: RoleBackgroundProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const lastSizeRef = useRef<{ w: number; h: number; dpr: number; role: Role | null }>({
    w: 0,
    h: 0,
    dpr: 0,
    role: null,
  });

  const [prefersReducedMotion, setPrefersReducedMotion] = useState(() =>
    typeof window !== "undefined"
      ? window.matchMedia("(prefers-reduced-motion: reduce)").matches
      : false
  );

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = (e: MediaQueryListEvent) => setPrefersReducedMotion(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const config = roleConfig[role];

    const paintGrid = (width: number, height: number) => {
      const w = Math.max(0, Math.round(width));
      const h = Math.max(0, Math.round(height));
      if (w === 0 || h === 0) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const prev = lastSizeRef.current;
      if (prev.w === w && prev.h === h && prev.dpr === dpr && prev.role === role) {
        return;
      }

      lastSizeRef.current = { w, h, dpr, role };
      const targetWidth = Math.round(w * dpr);
      const targetHeight = Math.round(h * dpr);
      if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
        canvas.width = targetWidth;
        canvas.height = targetHeight;
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      // Draw static warm dots grid into single batched path (no per-frame reallocation)
      ctx.globalAlpha = 0.08;
      ctx.fillStyle = config.dotColor;
      ctx.beginPath();
      for (let x = 30; x < w; x += 45) {
        for (let y = 20; y < h; y += 45) {
          ctx.moveTo(x + 1.5, y);
          ctx.arc(x, y, 1.5, 0, Math.PI * 2);
        }
      }
      ctx.fill();
      ctx.globalAlpha = 1;
    };

    paintGrid(container.clientWidth, container.clientHeight);

    const observer =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver((entries) => {
            for (const entry of entries) {
              paintGrid(entry.contentRect.width, entry.contentRect.height);
            }
          })
        : null;

    observer?.observe(container);

    return () => {
      observer?.disconnect();
    };
  }, [role]);

  const config = roleConfig[role];

  return (
    <div
      ref={containerRef}
      className={cn("absolute inset-0 overflow-hidden pointer-events-none", className)}
      style={{ background: config.bgGradient }}
      aria-hidden="true"
    >
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />
      <div className="absolute inset-0 opacity-[0.06]">
        {STAR_POSITIONS.map((pos, idx) => (
          <span
            key={idx}
            className={cn(
              "absolute select-none font-['Fredoka',sans-serif] text-[16px]",
              !prefersReducedMotion && "animate-role-star"
            )}
            style={{
              left: pos.left,
              top: pos.top,
              color: config.starColor,
              animationDelay: prefersReducedMotion ? undefined : pos.delay,
            }}
          >
            ✦
          </span>
        ))}
      </div>
    </div>
  );
}
