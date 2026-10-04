import { useRef, useEffect, useCallback } from "react";
import { cn } from "@/lib/utils";
import type { Role } from "@/types";

interface RoleBackgroundProps {
  role: Role;
  className?: string;
}

// Each role gets a warm cartoon gradient with ink-colored decorations
const roleConfig: Record<Role, {
  dotColor: string;
  bgGradient: string;
}> = {
  organizer: {
    dotColor: "rgba(255,107,53,0.15)",
    bgGradient: "linear-gradient(135deg, #FFE8DB 0%, #FFF8E7 100%)",
  },
  student: {
    dotColor: "rgba(114,214,255,0.15)",
    bgGradient: "linear-gradient(135deg, #E0F4FF 0%, #FFF8E7 100%)",
  },
  judge: {
    dotColor: "rgba(255,207,74,0.15)",
    bgGradient: "linear-gradient(135deg, #FFF5D6 0%, #FFF8E7 100%)",
  },
  admin: {
    dotColor: "rgba(184,232,193,0.15)",
    bgGradient: "linear-gradient(135deg, #E5F5E8 0%, #FFF8E7 100%)",
  },
};

export function RoleBackground({ role, className }: RoleBackgroundProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rafRef = useRef<number>(0);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    ctx.scale(dpr, dpr);

    const config = roleConfig[role];
    const time = Date.now() * 0.0003;

    ctx.clearRect(0, 0, w, h);

    // Draw warm dots grid
    ctx.globalAlpha = 0.08;
    for (let x = 30; x < w; x += 45) {
      for (let y = 20; y < h; y += 45) {
        ctx.beginPath();
        ctx.arc(x, y, 1.5, 0, Math.PI * 2);
        ctx.fillStyle = config.dotColor;
        ctx.fill();
      }
    }

    // Draw scattered star decorations (✦)
    ctx.globalAlpha = 0.06;
    ctx.font = "16px 'Fredoka', sans-serif";
    ctx.fillStyle = config.dotColor.replace(/[\d.]+\)$/, "0.4)");
    const starPositions = [
      { x: 0.15, y: 0.25 }, { x: 0.4, y: 0.15 }, { x: 0.7, y: 0.3 },
      { x: 0.85, y: 0.2 }, { x: 0.3, y: 0.7 }, { x: 0.6, y: 0.8 },
    ];
    starPositions.forEach((pos, i) => {
      const x = w * pos.x + Math.sin(time + i * 1.5) * 8;
      const y = h * pos.y + Math.cos(time + i * 2) * 6;
      ctx.fillText("✦", x, y);
    });

    ctx.globalAlpha = 1;

    // Check reduced motion preference
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (!mq.matches) {
      rafRef.current = requestAnimationFrame(draw);
    }
  }, [role]);

  useEffect(() => {
    draw();
    return () => cancelAnimationFrame(rafRef.current);
  }, [draw]);

  const config = roleConfig[role];

  return (
    <div
      className={cn("absolute inset-0 overflow-hidden", className)}
      style={{ background: config.bgGradient }}
    >
      <canvas
        ref={canvasRef}
        className="absolute inset-0 h-full w-full"
        style={{ willChange: "transform" }}
      />
    </div>
  );
}
